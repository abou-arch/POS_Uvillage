// Stock provisoire : un article est « vérifié » une fois compté (Recompter ou inventaire validé) ; BreakLine le sait
// (stock_verified, contrat 0.31) et le back-office montre ce qu'il reste à compter, les plus vendus d'abord.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createBreakline } from '../src/breakline.js';
import { ensureMirrorSchema, PRODUCTS_FORMAT } from '../src/breaklineMirror.js';
import { get, nowIso, run } from '../src/db.js';
import { verificationSummary } from '../src/stockVerification.js';
import { startServer } from './helpers.js';

const KEY = 'blpos_0123456789ab.abcdefghijklmnopqrstuvwxyz012345';
const quiet = { info() {}, warn() {} };

describe('stock provisoire : articles vérifiés', () => {
  let srv;
  let bridge;
  const posts = [];
  const fetchImpl = async (url, { method = 'GET', body } = {}) => {
    if (new URL(url).pathname === '/api/pos/mirror/' && method === 'POST') {
      posts.push(JSON.parse(body));
      return new Response(JSON.stringify({ products: 0, changed: 0, errors: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('{}', { status: 404 });
  };
  const sent = (ref) => posts.flatMap((p) => p.products).filter((p) => p.pos_ref === ref).at(-1);
  const count = (productId) => run(srv.db, `INSERT INTO stock_counts (id, store_id, product_id, counted, expected, user_id, created_at)
    VALUES (?, 'st_1', ?, 5000, 5000, 'u_1', ?)`, randomUUID(), productId, nowIso());

  before(async () => {
    srv = await startServer();
    bridge = createBreakline({ db: srv.db, url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', fetchImpl, log: quiet, mirror: true });
  });
  after(async () => {
    await bridge.idle();
    bridge.stop();
    await srv.close();
  });

  test('jamais compté : stock_verified false ; un comptage, même sans écart, le renvoie vérifié', async () => {
    await bridge.sync();
    assert.equal(sent('p_1').stock_verified, false);
    posts.length = 0;
    count('p_1');
    await bridge.sync();
    assert.equal(sent('p_1').stock_verified, true);
    assert.equal(posts.flatMap((p) => p.products).length, 1); // seul l'article compté repart
  });

  test('inventaire validé : ses articles repartent vérifiés', async () => {
    posts.length = 0;
    run(srv.db, `INSERT INTO inventories (id, store_id, name, status, created_by, created_at) VALUES ('inv_t', 'st_1', 'Rayon', 'open', 'u_1', ?)`, nowIso());
    run(srv.db, `INSERT INTO inventory_counts (inventory_id, product_id, counted, expected, counted_by, counted_at) VALUES ('inv_t', 'p_6', 2000, 2000, 'u_1', ?)`, nowIso());
    await bridge.sync();
    assert.equal(sent('p_6'), undefined); // inventaire ouvert : rien ne change
    run(srv.db, "UPDATE inventories SET status = 'validated' WHERE id = 'inv_t'");
    await bridge.sync();
    assert.equal(sent('p_6').stock_verified, true);
  });

  test('nouveau format des articles : tous repartent une fois au démarrage', () => {
    run(srv.db, "DELETE FROM breakline_mirror_dirty");
    run(srv.db, "UPDATE breakline_mirror_state SET value = '\"ancien\"' WHERE key = 'products_format'");
    ensureMirrorSchema(srv.db);
    const products = get(srv.db, 'SELECT COUNT(*) AS n FROM products').n;
    assert.equal(get(srv.db, "SELECT COUNT(*) AS n FROM breakline_mirror_dirty WHERE kind = 'p'").n, products);
    assert.equal(JSON.parse(get(srv.db, "SELECT value FROM breakline_mirror_state WHERE key = 'products_format'").value), PRODUCTS_FORMAT);
    run(srv.db, "DELETE FROM breakline_mirror_dirty");
    ensureMirrorSchema(srv.db); // même format : rien ne repart
    assert.equal(get(srv.db, "SELECT COUNT(*) AS n FROM breakline_mirror_dirty").n, 0);
  });

  test('résumé : vérifiés, part des ventes, à compter (les plus vendus d’abord) ; route du back-office', async () => {
    run(srv.db, 'UPDATE products SET sales_30d = 0');
    run(srv.db, "UPDATE products SET sales_30d = 90 WHERE id = 'p_1'");
    run(srv.db, "UPDATE products SET sales_30d = 10 WHERE id = 'p_20'");
    const s = verificationSummary(srv.db, 'st_1');
    const tracked = get(srv.db, 'SELECT COUNT(*) AS n FROM products WHERE active = 1 AND stock_tracked = 1').n;
    assert.equal(s.tracked, tracked);
    assert.equal(s.verified, 2); // p_1 (Recompter) et p_6 (inventaire)
    assert.equal(s.sales_share, 90);
    assert.equal(s.to_count[0].product_id, 'p_20');
    assert.ok(!s.to_count.some((r) => ['p_1', 'p_6'].includes(r.product_id)));
    const admin = await srv.login('admin');
    const res = await admin.get('/admin/stock-verification?store_id=st_1');
    assert.equal(res.status, 200);
    assert.equal(res.body.stores[0].verified, 2);
    const cashier = await srv.login('caissier');
    assert.equal((await cashier.get('/admin/stock-verification?store_id=st_1')).status, 403);
  });
});
