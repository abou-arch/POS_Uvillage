// Échange B2B (contrat 0.12, BREAKLINE_MODE=mirror) : le POS envoie à BreakLine ses articles, son stock réel et ses
// clients à remise. La file des changements est tenue par des déclencheurs SQLite : rien n'est perdu ni sauté.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createBreakline } from '../src/breakline.js';
import { CATEGORIES_RESEND_MS, mirrorBatch } from '../src/breaklineMirror.js';
import { get, run } from '../src/db.js';
import { startServer } from './helpers.js';

const KEY = 'blpos_0123456789ab.abcdefghijklmnopqrstuvwxyz012345';
const quiet = { info() {}, warn() {} };

describe('Échange B2B POS → BreakLine (mirror)', () => {
  let srv;
  let bridge;
  const posts = [];
  let down = false;
  const fetchImpl = async (url, { method = 'GET', body } = {}) => {
    if (down) throw new TypeError('fetch failed');
    const path = new URL(url).pathname;
    if (path === '/api/pos/mirror/' && method === 'POST') {
      posts.push(JSON.parse(body));
      return new Response(JSON.stringify({ products: 0, changed: 0, errors: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ detail: 'introuvable' }), { status: 404 });
  };
  const sentProducts = () => posts.flatMap((p) => p.products);
  const pending = () => get(srv.db, "SELECT COUNT(*) AS n FROM breakline_mirror_dirty").n;

  before(async () => {
    srv = await startServer();
    bridge = createBreakline({ db: srv.db, url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', fetchImpl, log: quiet, mirror: true });
  });
  after(async () => {
    await bridge.idle();
    bridge.stop();
    await srv.close();
  });

  test('premier envoi : tout le catalogue, les catégories et les clients, puis la file est vide', async () => {
    await bridge.sync();
    const total = get(srv.db, 'SELECT COUNT(*) AS n FROM products').n;
    assert.equal(new Set(sentProducts().map((p) => p.pos_ref)).size, total);
    assert.ok(posts[0].categories.length > 0);
    assert.ok(posts.some((p) => p.customers.length > 0));
    assert.equal(pending(), 0);
    assert.equal(bridge.status().mode, 'mirror');
  });

  test('photo d’une catégorie (0.29) : les catégories repartent avec son adresse https', async () => {
    posts.length = 0;
    run(srv.db, "UPDATE categories SET image_url = 'https://pos.exemple.ma/photos/cat_1.jpg' WHERE id = 'cat_1'");
    await bridge.sync();
    const sent = posts.find((p) => p.categories)?.categories ?? [];
    assert.equal(sent.find((c) => c.pos_id === 'cat_1')?.image_url, 'https://pos.exemple.ma/photos/cat_1.jpg');
    assert.ok(sent.filter((c) => c.pos_id !== 'cat_1').every((c) => c.image_url === null));
    posts.length = 0;
    await bridge.sync(); // empreinte inchangée : les catégories ne repartent pas
    assert.ok(posts.every((p) => !p.categories));
  });

  test('photo de catégorie posée au back-office : partie vers BreakLine sans attendre la synchro', async () => {
    const manager = await srv.login('responsable');
    posts.length = 0;
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
    const res = await fetch(`${srv.base}/admin/categories/cat_2/photo`, {
      method: 'PUT', headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${manager.token}` }, body: jpeg,
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).status, 'saved');
    for (let i = 0; i < 40 && !posts.some((p) => p.categories); i++) await new Promise((r) => setTimeout(r, 50));
    const sent = posts.find((p) => p.categories)?.categories ?? [];
    assert.ok(sent.some((c) => c.pos_id === 'cat_2')); // adresse en http dans les tests : envoyée vide (https exigé)
  });

  test('catégories inchangées : renvoyées toutes les heures (BreakLine mis à jour après le POS, photo pas encore reçue)', () => {
    const t0 = Date.now() + 1000;
    const first = mirrorBatch(srv.db, 'st_1', 200, t0);
    if (first.body.categories) first.commit([]);
    assert.equal(mirrorBatch(srv.db, 'st_1', 200, t0 + 60_000).body.categories, undefined);
    const later = mirrorBatch(srv.db, 'st_1', 200, t0 + CATEGORIES_RESEND_MS);
    assert.ok(later.body.categories.length > 0);
    later.commit([]);
    assert.equal(mirrorBatch(srv.db, 'st_1', 200, t0 + CATEGORIES_RESEND_MS + 60_000).body.categories, undefined);
  });

  test('un prix et un stock changés repartent seuls, même modifiés dans la même seconde', async () => {
    posts.length = 0;
    const stamp = '2030-01-01T00:00:00Z';
    run(srv.db, "UPDATE products SET price_ttc = 999, updated_at = ? WHERE id = 'p_6'", stamp);
    run(srv.db, "UPDATE products SET price_ttc = 888, updated_at = ? WHERE id = 'p_1'", stamp); // même horodatage
    run(srv.db, "UPDATE stock SET quantity = quantity + 5000 WHERE product_id = 'p_20' AND store_id = 'st_1'");
    await bridge.sync();
    const sent = new Map(sentProducts().map((p) => [p.pos_ref, p]));
    assert.deepEqual([...sent.keys()].sort(), ['p_1', 'p_20', 'p_6']);
    assert.equal(sent.get('p_6').price, '9.99');
    assert.equal(sent.get('p_1').price, '8.88');
    assert.equal(pending(), 0);
  });

  test('BreakLine injoignable : rien ne sort de la file, tout part au retour', async () => {
    posts.length = 0;
    down = true;
    run(srv.db, "UPDATE products SET name = 'PAIN COMPLET' WHERE id = 'p_1'");
    await bridge.sync();
    assert.equal(pending(), 1);
    down = false;
    await bridge.sync();
    assert.deepEqual(sentProducts().map((p) => p.name), ['PAIN COMPLET']);
    assert.equal(pending(), 0);
  });
});

describe('Contrôle de concordance en échange B2B', () => {
  test('même prix et même stock : aucun écart ; prix différent et article absent : signalés', async () => {
    const { analyzeSync } = await import('../src/syncCheck.js');
    const srv = await startServer();
    try {
      const products = srv.db.prepare("SELECT p.id, p.price_ttc, p.unit, COALESCE(s.quantity, 0) AS stock FROM products p LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = 'st_1' WHERE p.active = 1").all();
      const items = products.map((p) => ({
        id: `bl-${p.id}`, product_id: `bl-${p.id}`, pos_ref: p.id, name: p.id, category: 'c1',
        price: (p.price_ttc / 100).toFixed(2), stock_quantity: 0, unit: p.unit,
        pos_stock: p.unit === 'kg' ? String(Math.max(0, p.stock) / 1000) : String(Math.max(0, Math.floor(p.stock / 1000))),
      }));
      const ok = analyzeSync(srv.db, { storeId: 'st_1', remote: { categories: [], items }, mirror: true });
      assert.equal(ok.stock.mismatches.length, 0);
      assert.equal(ok.products.price_gaps.length, 0);
      assert.equal(ok.products.missing_remotely.length, 0);
      items[0].price = '0.01';
      const gone = items.pop();
      const bad = analyzeSync(srv.db, { storeId: 'st_1', remote: { categories: [], items }, mirror: true });
      assert.equal(bad.products.price_gaps.length, 1);
      assert.deepEqual(bad.products.missing_remotely.map((p) => p.id), [gone.pos_ref]);
    } finally {
      await srv.close();
    }
  });
});

describe('Articles refusés par BreakLine', () => {
  test('notés avec leur motif, effacés quand ils passent, et resend remet tout en file', async () => {
    const { resetMirror, mirrorRejected } = await import('../src/breaklineMirror.js');
    const srv = await startServer();
    let refuse = true;
    const fetchImpl = async (url, { body } = {}) => {
      const sent = JSON.parse(body).products.map((p) => p.pos_ref);
      const errors = refuse && sent.includes('p_1') ? [{ pos_ref: 'p_1', error: 'nom invalide' }] : [];
      return new Response(JSON.stringify({ errors }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const bridge = createBreakline({ db: srv.db, url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', fetchImpl, log: quiet, mirror: true });
    try {
      await bridge.sync();
      assert.deepEqual(Object.keys(mirrorRejected(srv.db)), ['p_1']);
      assert.equal(bridge.status().mirror_pending.rejected, 1);
      refuse = false;
      resetMirror(srv.db);
      assert.ok(get(srv.db, 'SELECT COUNT(*) AS n FROM breakline_mirror_dirty').n > 0);
      await bridge.sync();
      assert.deepEqual(mirrorRejected(srv.db), {});
    } finally {
      await bridge.idle();
      bridge.stop();
      await srv.close();
    }
  });
});
