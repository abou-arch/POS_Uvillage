// Articles épinglés en tête de la grille de la caisse (contrat 0.23).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MAX_PINS } from '../src/routes/pins.js';
import { startServer } from './helpers.js';

let srv;
let manager;
let cashier;
before(async () => {
  srv = await startServer();
  manager = await srv.login('responsable');
  cashier = await srv.login('caissier');
});
after(() => srv.close());

const products = (who, since) => who.get(`/products?store_id=st_2${since ? `&updated_since=${encodeURIComponent(since)}` : ''}`);
const pin = (who, id, pinned, store_id = 'st_2') => who.put(`/products/${id}/pin`, { store_id, pinned });
const activeIds = () => srv.db.prepare('SELECT id FROM products WHERE active = 1 ORDER BY id').all().map((r) => r.id);

test('le responsable épingle et détache ; les caisses le reçoivent par la synchronisation', async () => {
  const [id] = activeIds();
  const before = (await products(cashier)).body;
  assert.equal(before.find((p) => p.id === id).pinned_at, null);
  const since = new Date(Date.now() - 1000).toISOString();

  const res = await pin(manager, id, true);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.pinned_at);
  const changed = (await products(cashier, since)).body;
  assert.ok(changed.find((p) => p.id === id)?.pinned_at, 'changement envoyé aux caisses');

  assert.equal((await pin(manager, id, true)).body.pinned_at, res.body.pinned_at); // déjà épinglé : rien ne bouge
  // Épinglé dans ce magasin seulement.
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM product_pins WHERE product_id = ? AND store_id <> 'st_2'").get(id).n, 0);

  const off = await pin(manager, id, false);
  assert.equal(off.status, 200);
  assert.equal(off.body.pinned_at, null);
});

test('caissier : refusé par défaut ; données invalides et article inconnu', async () => {
  const [id] = activeIds();
  assert.equal((await pin(cashier, id, true)).status, 403);
  assert.equal((await manager.put(`/products/${id}/pin`, { store_id: 'st_2', pinned: 'oui' })).status, 400);
  assert.equal((await manager.put(`/products/${id}/pin`, { pinned: true })).status, 400);
  assert.equal((await pin(manager, 'p_inconnu', true)).status, 404);
});

test(`${MAX_PINS} articles épinglés au plus par magasin`, async () => {
  const db = srv.db;
  db.prepare('DELETE FROM product_pins').run();
  // La démo n'a pas assez d'articles : copies d'un article existant, avec un id, un code et un code-barres neufs.
  const cols = db.prepare('PRAGMA table_info(products)').all().map((c) => c.name);
  const model = activeIds()[0];
  for (let i = activeIds().length; i <= MAX_PINS; i++) {
    const values = cols.map((c) => (c === 'id' ? `'p_pin${i}'` : c === 'code' ? `'PIN${i}'` : c === 'barcode' ? 'NULL' : c));
    db.prepare(`INSERT INTO products (${cols.join(', ')}) SELECT ${values.join(', ')} FROM products WHERE id = ?`).run(model);
  }
  const ids = activeIds();
  const insert = db.prepare("INSERT INTO product_pins (product_id, store_id, pinned_at, pinned_by) VALUES (?, 'st_2', ?, 'u_1')");
  for (const [i, id] of ids.slice(0, MAX_PINS).entries()) insert.run(id, `2026-01-01T00:00:${String(i).padStart(2, '0')}Z`);
  const full = await pin(manager, ids[MAX_PINS], true);
  assert.equal(full.status, 409);
  assert.equal(full.body.error.code, 'PIN_LIMIT');
  assert.equal((await pin(manager, ids[0], false)).status, 200); // en détacher un libère une place
  assert.equal((await pin(manager, ids[MAX_PINS], true)).status, 200);
  db.prepare('DELETE FROM product_pins').run();
});

// Épingles personnelles (contrat 0.32) : chaque caissier range les siennes, sans droit particulier.
test('épingles personnelles : chacun les siennes, dans son ordre, par magasin', async () => {
  const ids = activeIds();
  const empty = await cashier.get('/pins?store_id=st_2');
  assert.equal(empty.status, 200);
  assert.equal(empty.body.product_ids, null, 'rien choisi : la caisse montre les épingles du magasin');

  const mine = [ids[2], ids[0], ids[1]];
  const saved = await cashier.put('/pins', { store_id: 'st_2', product_ids: mine });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.product_ids, mine, 'ordre gardé');
  assert.deepEqual((await cashier.get('/pins?store_id=st_2')).body.product_ids, mine);

  // Les autres comptes et les autres magasins ne sont pas touchés.
  assert.equal((await manager.get('/pins?store_id=st_2')).body.product_ids, null);
  // Liste vide : choix fait (aucune épingle), différent de « rien choisi ».
  assert.deepEqual((await manager.put('/pins', { store_id: 'st_2', product_ids: [] })).body.product_ids, []);
  assert.deepEqual((await cashier.get('/pins?store_id=st_2')).body.product_ids, mine);
});

test('épingles personnelles : doublons et articles inconnus retirés, liste invalide refusée', async () => {
  const ids = activeIds();
  const res = await cashier.put('/pins', { store_id: 'st_2', product_ids: [ids[0], 'p_inconnu', ids[0], ids[3]] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.product_ids, [ids[0], ids[3]]);
  assert.equal((await cashier.put('/pins', { store_id: 'st_2', product_ids: 'tout' })).status, 400);
  assert.equal((await cashier.put('/pins', { store_id: 'st_2', product_ids: Array.from({ length: MAX_PINS + 1 }, (_, i) => `p${i}`) })).status, 400);
  assert.equal((await cashier.put('/pins', { product_ids: [] })).status, 400);
  assert.equal((await cashier.get('/pins')).status, 400);
});

// Catégories épinglées (contrat 0.33) : même principe, liste à part, 12 au plus.
test('catégories épinglées : chacun les siennes, dans son ordre, sans toucher aux articles', async () => {
  const cats = srv.db.prepare('SELECT id FROM categories ORDER BY id').all().map((r) => r.id);
  const who = await srv.login('admin');
  assert.equal((await who.get('/pins?store_id=st_2')).body.category_ids, null);
  const products = (await who.put('/pins', { store_id: 'st_2', product_ids: [activeIds()[0]] })).body.product_ids;

  const mine = [cats[1], cats[0]];
  const res = await who.put('/pins', { store_id: 'st_2', category_ids: [...mine, 'cat_inconnue', cats[1]] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.category_ids, mine, 'ordre gardé, doublon et inconnue retirés');
  assert.deepEqual(res.body.product_ids, products, 'articles inchangés quand la liste est absente');

  // Les articles changent, les catégories restent ; null : retour à « rien choisi ».
  const again = await who.put('/pins', { store_id: 'st_2', product_ids: null });
  assert.equal(again.body.product_ids, null);
  assert.deepEqual(again.body.category_ids, mine);
  assert.equal((await who.put('/pins', { store_id: 'st_2', category_ids: Array.from({ length: 13 }, (_, i) => `c${i}`) })).status, 400);
});

// Épingles modèles (contrat 0.34) : un caissier qui n'a rien choisi voit celles du compte choisi par l'administrateur.
test('épingles modèles : celles du compte choisi, tant que le caissier n’a pas choisi les siennes', async () => {
  const admin = await srv.login('admin');
  const ids = activeIds();
  const cats = srv.db.prepare('SELECT id FROM categories ORDER BY id').all().map((r) => r.id);
  const adminId = srv.db.prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
  const cashierId = srv.db.prepare("SELECT id FROM users WHERE username = 'caissier'").get().id;
  await admin.put('/pins', { store_id: 'st_2', product_ids: [ids[4], ids[5]], category_ids: [cats[2]] });

  // Réglage réservé à l'administrateur ; un caissier ne peut pas être le modèle.
  assert.equal((await cashier.put('/admin/stores/st_2/pins-model', { user_id: adminId })).status, 403);
  assert.equal((await admin.put('/admin/stores/st_2/pins-model', { user_id: cashierId })).status, 400);
  assert.equal((await admin.put('/admin/stores/st_2/pins-model', { user_id: 'u_inconnu' })).status, 400);
  const set = await admin.put('/admin/stores/st_2/pins-model', { user_id: adminId });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.pins_model.user_id, adminId);

  // Le responsable a choisi ses articles (liste vide plus haut) mais pas ses catégories : celles du modèle.
  const mgr = (await manager.get('/pins?store_id=st_2')).body;
  assert.deepEqual(mgr.product_ids, []);
  assert.deepEqual(mgr.category_ids, [cats[2]]);
  assert.deepEqual(mgr.defaults, { product_ids: false, category_ids: true });

  // Le caissier a ses articles à lui ; ses catégories viennent du modèle jusqu'à ce qu'il les choisisse.
  const before = (await cashier.get('/pins?store_id=st_2')).body;
  assert.equal(before.defaults.product_ids, false);
  assert.deepEqual(before.category_ids, [cats[2]]);
  await cashier.put('/pins', { store_id: 'st_2', category_ids: [cats[0]] });
  const after = (await cashier.get('/pins?store_id=st_2')).body;
  assert.deepEqual(after.category_ids, [cats[0]]);
  assert.equal(after.defaults.category_ids, false);

  // Le modèle lui-même voit ses listes ; sans modèle, retour à null.
  assert.equal((await admin.get('/pins?store_id=st_2')).body.defaults.product_ids, false);
  await admin.put('/admin/stores/st_2/pins-model', { user_id: null });
  assert.deepEqual((await manager.get('/pins?store_id=st_2')).body.category_ids, null);
});
