// Connexion BreakLine, suite : clé d'API, articles créés dans le POS envoyés et reliés (sans doublon), code inconnu
// (recherche et association), export du catalogue, back-office. Contre un faux BreakLine en mémoire (aucun réseau).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createBreakline, toProduct } from '../src/breakline.js';
import { exportCatalog } from '../src/breaklineExport.js';
import { moveStock } from '../src/core.js';
import { get, run } from '../src/db.js';
import { line, sale, sessionBody, startServer } from './helpers.js';

const KEY = 'blpos_0123456789ab.abcdefghijklmnopqrstuvwxyz012345';
const NUTELLA = '3017620422003';
const EAU = '6111234567895';
const quiet = { info() {}, warn() {} };

/** Faux BreakLine : articles (id, pos_ref, code-barres, stock), mouvements comptés une fois, création et liaison d'articles. */
function fakeBreakline({ key = null } = {}) {
  const state = {
    items: new Map(), keys: new Set(), down: false, lookupDown: false, logins: 0, auths: [], conflicts: new Set(),
    suggestions: new Map(), onProducts: null, productCalls: 0,
  };
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const add = (item) => {
    const full = { sku: null, barcode: null, pos_ref: null, image_url: null, category: 'c1', stock: 0, price: '10.00', ...item };
    state.items.set(full.id, full);
    return full;
  };
  const find = (id) => state.items.get(id) ?? [...state.items.values()].find((i) => i.pos_ref === id);
  const fetchImpl = async (url, { method = 'GET', body, headers = {} } = {}) => {
    if (state.down) return new Response('<html>offline</html>', { status: 404, headers: { 'ngrok-error-code': 'ERR_NGROK_3200' } });
    const u = new URL(url);
    const path = u.pathname;
    state.auths.push(headers.Authorization ?? null);
    if (path === '/api/auth/login/') { state.logins += 1; return json({ access: 'jeton' }); }
    if (key && headers.Authorization !== `PosKey ${key}`) return json({ detail: 'Clé d’API de la caisse invalide.' }, 401);
    if (path === '/api/categories/') return json({ results: [{ id: 'c1', name: 'Épicerie BreakLine' }], next: null });
    if (path === '/api/pos/items/') {
      return json({ results: [...state.items.values()].map(({ stock, ...i }) => ({ ...i, stock_quantity: stock })), next: null });
    }
    if (path === '/api/pos/stock-movements/' && method === 'POST') {
      const results = JSON.parse(body).movements.map((m) => {
        if (state.keys.has(m.key)) return { key: m.key, status: 'duplicate' };
        const item = find(m.item_id);
        if (!item) return { key: m.key, status: 'unknown_item' };
        state.keys.add(m.key);
        item.stock = Math.max(0, item.stock + m.delta);
        return { key: m.key, status: 'applied' };
      });
      return json({ results });
    }
    if (path === '/api/pos/products/' && method === 'POST') {
      state.productCalls += 1;
      await state.onProducts?.();
      const results = JSON.parse(body).products.map((p) => {
        const mine = [...state.items.values()].find((i) => i.pos_ref === p.pos_ref);
        if (mine) return { pos_ref: p.pos_ref, status: 'exists', item: { id: mine.id } };
        if (p.barcode && state.conflicts.has(p.barcode)) return { pos_ref: p.pos_ref, status: 'conflict', detail: 'code déjà relié' };
        const owner = p.barcode && [...state.items.values()].find((i) => i.barcode === p.barcode);
        if (owner) {
          if (owner.pos_ref) return { pos_ref: p.pos_ref, status: 'conflict', detail: 'code déjà relié' };
          owner.pos_ref = p.pos_ref;
          return { pos_ref: p.pos_ref, status: 'linked', item: { id: owner.id } };
        }
        const item = add({ id: randomUUID(), name: p.name, price: p.price, stock: p.stock_quantity, barcode: p.barcode, pos_ref: p.pos_ref,
          image_url: p.image_url ?? null, is_online: p.is_online });
        return { pos_ref: p.pos_ref, status: 'created', item: { id: item.id } };
      });
      return json({ results });
    }
    if (path === '/api/pos/barcode/') {
      if (state.lookupDown) throw new TypeError('fetch failed');
      const code = u.searchParams.get('code');
      const item = [...state.items.values()].find((i) => i.barcode === code);
      return json({ code, valid_gtin: true, item: item ? { id: item.id, name: item.name, price: item.price } : null,
        suggestion: item ? null : state.suggestions.get(code) ?? null });
    }
    return json({ detail: 'introuvable' }, 404);
  };
  return { state, fetchImpl, add };
}

describe('BreakLine : lecture des nouveaux champs', () => {
  test('code-barres, photo https et pos_ref lus ; valeurs aberrantes ignorées sans rejeter l’article', () => {
    const base = { id: randomUUID(), name: 'Nutella', price: '32.50', stock_quantity: 3 };
    const p = toProduct({ ...base, barcode: NUTELLA, image_url: 'https://cdn.exemple.ma/n.webp', pos_ref: 'p_1a2b3c4d' }, 0);
    assert.deepEqual([p.barcode, p.image_url, p.pos_ref], [NUTELLA, 'https://cdn.exemple.ma/n.webp', 'p_1a2b3c4d']);
    const q = toProduct({ ...base, barcode: '3017620422004', image_url: 'http://x/n.png', pos_ref: 'pas valide !' }, 0);
    assert.deepEqual([q.barcode, q.image_url, q.pos_ref], [null, null, null]);
  });
});

describe('BreakLine : clé d’API', () => {
  let srv;
  before(async () => { srv = await startServer(); });
  after(async () => { await srv.close(); });

  test('la clé part dans l’en-tête PosKey, aucune connexion par e-mail', async () => {
    const fake = fakeBreakline({ key: KEY });
    const bridge = createBreakline({ db: srv.db, url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', fetchImpl: fake.fetchImpl, log: quiet });
    await bridge.sync();
    bridge.stop();
    assert.equal(bridge.status().problem, null);
    assert.equal(fake.state.logins, 0);
    assert.ok(fake.state.auths.every((a) => a === `PosKey ${KEY}`));
    assert.equal(bridge.status().auth, 'api_key');
  });

  test('clé refusée : message clair, sans la clé, sans tentative de connexion par compte', async () => {
    const fake = fakeBreakline({ key: KEY });
    const other = 'blpos_ffffffffffff.zzzzzzzzzzzzzzzzzzzzzzzzzzzzzz';
    const bridge = createBreakline({ db: srv.db, url: 'https://bl.exemple.ma', apiKey: other, storeId: 'st_1', fetchImpl: fake.fetchImpl, log: quiet });
    await bridge.sync();
    bridge.stop();
    assert.match(bridge.status().problem, /clé d’API refusée/);
    assert.doesNotMatch(bridge.status().problem, /zzzz/);
    assert.equal(fake.state.logins, 0);
  });
});

describe('BreakLine : articles créés dans le POS', () => {
  let srv;
  let manager;
  let bridge;
  let fake;
  let session;
  before(async () => {
    srv = await startServer();
    manager = await srv.login('responsable');
    fake = fakeBreakline({ key: KEY });
    bridge = createBreakline({ db: srv.db, url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', fetchImpl: fake.fetchImpl, log: quiet });
    session = sessionBody('st_1', 'reg_2', 'u_3');
    assert.equal((await manager.post('/cash-sessions', session)).status, 201);
    await bridge.sync();
  });
  after(async () => {
    await new Promise((ok) => setTimeout(ok, 600));
    await bridge.idle();
    bridge.stop();
    await srv.close();
  });

  const product = (id) => get(srv.db, 'SELECT * FROM products WHERE id = ?', id);
  const localStock = (id) => (get(srv.db, "SELECT quantity FROM stock WHERE product_id = ? AND store_id = 'st_1'", id)?.quantity ?? 0) / 1000;
  const remote = (posRef) => [...fake.state.items.values()].find((i) => i.pos_ref === posRef);
  const create = async (body) => {
    const res = await manager.post('/products', { store_id: 'st_1', tva_rate: 0, unit: 'unit', ...body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body;
  };
  const sell = async (p, quantity) => {
    const res = await manager.post('/sales', sale({ session, cashier_id: 'u_3', lines: [line(p, quantity)] }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
  };
  const receive = (id, pieces) => moveStock(srv.db, { productId: id, storeId: 'st_1', delta: pieces * 1000, kind: 'receipt' });

  test('un article créé à la caisse part une fois, devient « relié », puis ses ventes suivent', async () => {
    const p = await create({ name: 'Nutella 400 g', price_ttc: 3250, barcode: NUTELLA, image_url: 'https://images.openfoodfacts.org/n.jpg' });
    receive(p.id, 10);
    await bridge.sync();
    const r = remote(p.id);
    assert.ok(r, 'créé dans BreakLine');
    assert.equal(r.price, '32.50');
    assert.equal(r.image_url, 'https://images.openfoodfacts.org/n.jpg');
    assert.equal(product(p.id).source, 'linked');
    assert.equal(product(p.id).breakline_id, r.id);
    await sell(p, 3);
    await bridge.sync();
    assert.equal(r.stock, 7);
    assert.equal(localStock(p.id), 7);
    await bridge.sync();
    assert.equal(fake.state.productCalls, 1, 'envoyé une seule fois');
  });

  test('BreakLine coupé : l’article attend, puis part avec ses ventes, rien de perdu ni de compté deux fois', async () => {
    fake.state.down = true;
    const p = await create({ name: 'Eau 1,5 L', price_ttc: 500, barcode: EAU });
    receive(p.id, 20);
    await sell(p, 2);
    await bridge.sync();
    assert.equal(bridge.status().products_pending, 1);
    assert.match(bridge.status().problem, /1 article\(s\) en attente/);
    fake.state.down = false;
    await bridge.sync();
    assert.equal(bridge.status().products_pending, 0);
    assert.equal(remote(p.id).stock, 18);
    assert.equal(localStock(p.id), 18);
  });

  test('vente pendant l’envoi de l’article : rattrapée par un mouvement de correction', async () => {
    const p = await create({ name: 'Biscuit', price_ttc: 300 });
    receive(p.id, 10);
    fake.state.onProducts = () => { receive(p.id, -4); fake.state.onProducts = null; }; // vente pendant l'appel réseau
    await bridge.sync();
    await bridge.sync();
    assert.equal(remote(p.id).stock, 6);
    assert.equal(localStock(p.id), 6);
  });

  test('même produit des deux côtés : relié sans doublon, l’ancien article BreakLine sort de la vente', async () => {
    const twinId = randomUUID();
    fake.add({ id: twinId, name: 'Lait 1 L (BreakLine)', price: '9.00', stock: 12, barcode: '6111000000021' });
    await bridge.sync(); // l'article BreakLine arrive ; un article du POS a déjà ce code ? pas encore
    assert.equal(product(twinId).source, 'breakline');
    // Article du POS (repris de Falcon) qui reçoit ensuite le même code : la synchro demande la liaison.
    const p = await create({ name: 'Lait 1 L', price_ttc: 900 });
    fake.state.productCalls = 0;
    run(srv.db, "UPDATE products SET source = NULL WHERE id = ?", p.id); // la création l'avait déjà relié : on simule un article ancien
    run(srv.db, 'DELETE FROM breakline_product_outbox WHERE product_id = ?', p.id);
    const created = remote(p.id);
    if (created) fake.state.items.delete(created.id);
    run(srv.db, "UPDATE products SET barcode = NULL WHERE id = ?", twinId);
    run(srv.db, "UPDATE products SET barcode = '6111000000021' WHERE id = ?", p.id);
    await bridge.sync(); // BreakLine envoie ce code pour son article : il est déjà porté par l'article du POS → liaison demandée
    await bridge.sync(); // envoi : « linked »
    await bridge.sync(); // lecture : fusion
    assert.equal(product(p.id).source, 'linked');
    assert.equal(product(p.id).breakline_id, twinId);
    assert.equal(product(twinId).active, 0, 'doublon retiré');
    assert.equal(localStock(p.id), 12, 'le stock BreakLine fait foi pour un article relié');
  });

  test('conflit : abandonné avec la raison, puis remis en file', async () => {
    fake.state.conflicts.add('6111000000038');
    const p = await create({ name: 'Yaourt', price_ttc: 400, barcode: '6111000000038' });
    await bridge.sync();
    assert.equal(bridge.status().products_dropped, 1);
    assert.match(bridge.dropped().products[0].last_error, /conflict/);
    fake.state.conflicts.clear();
    bridge.retry();
    await bridge.idle();
    assert.equal(bridge.status().products_dropped, 0);
    assert.equal(product(p.id).source, 'linked');
  });

  test('article au poids : jamais envoyé', async () => {
    const before_ = fake.state.items.size;
    const p = await create({ name: 'Olives vrac', price_ttc: 2500, unit: 'kg' });
    await bridge.sync();
    assert.equal(fake.state.items.size, before_);
    assert.equal(product(p.id).source, null);
  });

  test('article relié supprimé dans BreakLine : il reste vendable à la caisse', async () => {
    const p = await create({ name: 'Chips', price_ttc: 600 });
    await bridge.sync();
    fake.state.items.delete(remote(p.id).id);
    await bridge.sync();
    assert.equal(product(p.id).source, null);
    assert.equal(product(p.id).active, 1);
  });

  test('un code vide reçu de BreakLine n’efface pas le code du POS', async () => {
    const p = await create({ name: 'Thé 200 g', price_ttc: 1500 });
    await bridge.sync();
    remote(p.id).barcode = ''; // le POS attribue toujours un code (interne « 29… ») : BreakLine l'a vidé de son côté
    run(srv.db, "UPDATE products SET barcode = '6111000000045' WHERE id = ?", p.id);
    await bridge.sync();
    assert.equal(product(p.id).barcode, '6111000000045');
  });

  test('back-office : article relié non modifiable ici (sauf le code-barres), état de la connexion', async () => {
    const admin = await srv.login('admin');
    const p = get(srv.db, "SELECT id FROM products WHERE source = 'linked' AND active = 1 LIMIT 1");
    const refused = await admin.put(`/admin/products/${p.id}`, { price_ttc: 1 });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'BREAKLINE_MANAGED');
    assert.equal((await admin.put(`/admin/products/${p.id}`, { stock_alert: 3 })).status, 200);
    const status = (await admin.get('/admin/breakline/status')).body;
    assert.equal(status.enabled, true);
    assert.equal(status.auth, 'api_key');
    assert.equal((await admin.get(`/admin/products/${p.id}`)).body.product.source, 'linked');
  });

  test('back-office : envoyer un article local, refus clair pour un article au poids', async () => {
    const admin = await srv.login('admin');
    const local = get(srv.db, "SELECT id FROM products WHERE source IS NULL AND unit = 'unit' AND active = 1 LIMIT 1");
    assert.equal((await admin.post(`/admin/products/${local.id}/breakline`, { is_online: false })).status, 202);
    const kg = get(srv.db, "SELECT id FROM products WHERE unit = 'kg' AND active = 1 LIMIT 1");
    const refused = await admin.post(`/admin/products/${kg.id}/breakline`, {});
    assert.equal(refused.status, 422);
    assert.match(refused.body.error.message, /poids/);
    await bridge.sync();
    assert.equal(remote(local.id).is_online, false);
  });

  test('recherche d’un code : article local, article BreakLine, fiche proposée, BreakLine injoignable', async () => {
    const cashier = manager;
    const local = await cashier.get(`/products/lookup?store_id=st_1&barcode=${NUTELLA}`);
    assert.equal(local.status, 200);
    assert.equal(local.body.item.barcode, NUTELLA);
    fake.state.suggestions.set('3046920022606', { name: 'Lindt Excellence 100 g', image_url: 'https://images.openfoodfacts.org/l.jpg',
      category_hint: 'Chocolats', brand: 'Lindt', quantity: '100 g', source: 'openfoodfacts' });
    const proposed = await cashier.get('/products/lookup?store_id=st_1&barcode=3046920022606');
    assert.equal(proposed.body.item, null);
    assert.equal(proposed.body.suggestion.name, 'Lindt Excellence 100 g');
    assert.equal(proposed.body.breakline_enabled, true);
    fake.state.lookupDown = true;
    const down = await cashier.get('/products/lookup?store_id=st_1&barcode=5449000000996');
    assert.equal(down.status, 200);
    assert.equal(down.body.suggestion, null);
    fake.state.lookupDown = false;
    assert.equal((await cashier.get('/products/lookup?store_id=st_1&barcode=3017620422004')).status, 400);
  });
});

describe('Code scanné : association à un article existant', () => {
  let srv;
  let cashier;
  before(async () => { srv = await startServer(); cashier = await srv.login('caissier'); });
  after(async () => { await srv.close(); });

  test('code posé sur un article sans code ; refusé s’il en a déjà un, s’il est pris, ou hors du magasin', async () => {
    // Deux articles repris sans code-barres (comme après l'import Falcon).
    run(srv.db, `UPDATE products SET barcode = NULL WHERE id IN
      (SELECT id FROM products WHERE barcode IS NOT NULL AND active = 1 ORDER BY code DESC LIMIT 2)`);
    const noCode = get(srv.db, 'SELECT id FROM products WHERE barcode IS NULL AND active = 1 LIMIT 1');
    const withCode = get(srv.db, 'SELECT id, barcode FROM products WHERE barcode IS NOT NULL AND active = 1 LIMIT 1');
    const ok = await cashier.put(`/products/${noCode.id}/barcode`, { store_id: 'st_2', barcode: '6111000000052' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.barcode, '6111000000052');
    assert.equal((await cashier.put(`/products/${withCode.id}/barcode`, { store_id: 'st_2', barcode: '6111000000069' })).body.error.code,
      'BARCODE_ALREADY_SET');
    const other = get(srv.db, 'SELECT id FROM products WHERE barcode IS NULL AND active = 1 LIMIT 1');
    assert.equal((await cashier.put(`/products/${other.id}/barcode`, { store_id: 'st_2', barcode: '6111000000052' })).body.error.code,
      'BARCODE_TAKEN');
    assert.equal((await cashier.put(`/products/${other.id}/barcode`, { store_id: 'st_1', barcode: '6111000000076' })).status, 403);
    assert.equal((await cashier.put(`/products/${other.id}/barcode`, { store_id: 'st_2', barcode: '3017620422004' })).status, 400);
  });

  test('sans connexion BreakLine : la recherche répond tout de suite, sans suggestion', async () => {
    const res = await cashier.get('/products/lookup?store_id=st_2&barcode=3046920022606');
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.item, res.body.suggestion, res.body.breakline_enabled], [null, null, false]);
  });
});

describe('Export du catalogue vers BreakLine', () => {
  test('--dry-run ne change rien ; l’export met en file, hors ligne, sans doublon ni article au poids', async () => {
    const srv = await startServer();
    try {
      const dry = exportCatalog(srv.db, { dryRun: true });
      assert.ok(dry.candidates > 0);
      assert.ok(dry.weighed > 0);
      assert.equal(get(srv.db, 'SELECT COUNT(*) AS n FROM breakline_product_outbox').n, 0);
      const done = exportCatalog(srv.db);
      assert.equal(done.queued, dry.candidates);
      assert.equal(get(srv.db, 'SELECT COUNT(*) AS n FROM breakline_product_outbox WHERE is_online = 1').n, 0);
      assert.equal(exportCatalog(srv.db).queued, 0, 'relancer n’ajoute rien');
      const kg = get(srv.db, `SELECT COUNT(*) AS n FROM breakline_product_outbox o JOIN products p ON p.id = o.product_id WHERE p.unit = 'kg'`).n;
      assert.equal(kg, 0);
    } finally {
      await srv.close();
    }
  });
});
