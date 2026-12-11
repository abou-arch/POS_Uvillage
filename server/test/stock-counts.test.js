// Comptage à l'aveugle d'un article à la caisse, « Recompter » (contrat 0.19).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { countTolerance, needsRecount } from '../src/routes/stockCounts.js';
import { startServer } from './helpers.js';

let srv;
let admin;
let cashier;
let manager;
const setStock = (productId, quantity, storeId = 'st_2') => srv.db.prepare(`INSERT INTO stock (product_id, store_id, quantity) VALUES (?, ?, ?)
  ON CONFLICT(product_id, store_id) DO UPDATE SET quantity = excluded.quantity`).run(productId, storeId, quantity);
const stockOf = (productId, storeId = 'st_2') =>
  srv.db.prepare('SELECT quantity FROM stock WHERE product_id = ? AND store_id = ?').get(productId, storeId)?.quantity ?? 0;
const unitProduct = () => srv.db.prepare("SELECT id FROM products WHERE unit = 'unit' AND active = 1 AND stock_tracked = 1 ORDER BY id LIMIT 1").get().id;
const count = (who, body) => who.post('/stock-counts', { id: randomUUID(), store_id: 'st_2', ...body });
const allowCashier = (level = 'allow') => admin.put('/admin/users/u_2/permissions', { exceptions: [{ code: 'stock.inventory', level }] });
const reviews = () => srv.db.prepare("SELECT summary FROM review_items WHERE ref LIKE 'stock-count:%'").all().map((r) => r.summary);

before(async () => {
  srv = await startServer();
  admin = await srv.login('admin');
  cashier = await srv.login('caissier');
  manager = await srv.login('responsable');
});
after(() => srv.close());

describe('règles du comptage à l’aveugle', () => {
  test('tolérance : 5 % du stock enregistré, au moins une pièce (100 g au kg)', () => {
    assert.equal(countTolerance('unit', 0), 1000);
    assert.equal(countTolerance('unit', 80_000), 4000);
    assert.equal(countTolerance('kg', 500), 100);
  });

  test('écart faible : accepté du premier coup ; écart important : deux comptages identiques', () => {
    assert.equal(needsRecount({ unit: 'unit', expected: 20_000, counted: 19_000 }), false);
    assert.equal(needsRecount({ unit: 'unit', expected: 20_000, counted: 12_000 }), true);
    assert.equal(needsRecount({ unit: 'unit', expected: 20_000, counted: 12_000, previous: 13_000 }), true);
    assert.equal(needsRecount({ unit: 'unit', expected: 20_000, counted: 12_000, previous: 12_000 }), false);
  });
});

describe('POST /api/stock-counts (0.19)', () => {
  test('caissier sans le droit : refusé (comptage réservé au responsable par défaut)', async () => {
    const res = await count(cashier, { product_id: unitProduct(), counted: 3 });
    assert.equal(res.status, 403);
  });

  test('écart faible : le stock prend la valeur comptée, la réponse dit ensuite l’écart', async () => {
    const id = unitProduct();
    setStock(id, 20_000);
    const res = await count(manager, { product_id: id, counted: 19 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.expected, 20);
    assert.equal(res.body.delta, -1);
    assert.equal(res.body.stock, 19);
    assert.equal(res.body.flagged, false);
    assert.equal(stockOf(id), 19_000);
    const move = srv.db.prepare("SELECT kind, delta, note FROM stock_moves WHERE ref_id = ?").get(res.body.id);
    assert.deepEqual({ kind: move.kind, delta: move.delta }, { kind: 'inventory', delta: -1000 });
    // Renvoyé (réponse perdue) : rien n'est compté deux fois.
    const again = await manager.post('/stock-counts', { id: res.body.id, store_id: 'st_2', product_id: id, counted: 19 });
    assert.equal(again.body.status, 'duplicate');
    assert.equal(stockOf(id), 19_000);
  });

  test('écart important : second comptage demandé sans révéler le stock, puis enregistré et mis « à vérifier »', async () => {
    await allowCashier();
    const id = unitProduct();
    setStock(id, 20_000);
    const first = await count(cashier, { product_id: id, counted: 12 });
    assert.equal(first.status, 409);
    assert.equal(first.body.error.code, 'RECOUNT_NEEDED');
    assert.doesNotMatch(JSON.stringify(first.body), /20/);
    assert.equal(stockOf(id), 20_000);
    const differ = await count(cashier, { product_id: id, counted: 13, previous_count: 12 });
    assert.equal(differ.status, 409);
    const ok = await count(cashier, { product_id: id, counted: 13, previous_count: 13 });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.recounted, true);
    assert.equal(ok.body.flagged, true);
    assert.equal(stockOf(id), 13_000);
    assert.ok(reviews().some((s) => /13 au lieu de 20 \(écart -7\)/.test(s)));
    await admin.put('/admin/users/u_2/permissions', { exceptions: [] });
  });

  test('avec accord : le PIN d’un responsable du magasin suffit, et rien n’est mis à vérifier', async () => {
    await allowCashier('approval');
    const id = unitProduct();
    setStock(id, 10_000);
    assert.equal((await count(cashier, { product_id: id, counted: 10 })).status, 403);
    const before = reviews().length;
    const res = await count(cashier, { product_id: id, counted: 4, previous_count: 4, approved_by: manager.user.id });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.approved_by, manager.user.id);
    assert.equal(res.body.flagged, false);
    assert.equal(reviews().length, before);
    // Un autre caissier ne vaut pas accord.
    assert.equal((await count(cashier, { product_id: id, counted: 4, approved_by: 'u_2' })).status, 403);
    await admin.put('/admin/users/u_2/permissions', { exceptions: [] });
  });

  test('régularise les ventes hors stock ouvertes de l’article dans ce magasin', async () => {
    const id = unitProduct();
    setStock(id, -2000);
    srv.db.prepare(`INSERT INTO out_of_stock_lines (id, sale_id, line_index, product_id, store_id, quantity, stock_after, cashier_id, created_at)
      VALUES (?, 'vente-x', 0, ?, 'st_2', 3000, -2000, 'u_2', '2026-01-01T00:00:00Z')`).run(randomUUID(), id);
    const res = await count(manager, { product_id: id, counted: 0, previous_count: 0 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.resolved_out_of_stock, 1);
    assert.equal(stockOf(id), 0);
    const open = srv.db.prepare('SELECT COUNT(*) AS n FROM out_of_stock_lines WHERE product_id = ? AND resolved_at IS NULL').get(id).n;
    assert.equal(open, 0);
  });

  test('saisies refusées : quantité absurde, demi-pièce, inventaire en cours au back-office', async () => {
    const id = unitProduct();
    assert.equal((await count(manager, { product_id: id, counted: 1.5 })).status, 400);
    assert.equal((await count(manager, { product_id: id, counted: -1 })).status, 400);
    assert.equal((await count(manager, { product_id: id, counted: 1e6 })).status, 400);
    assert.equal((await count(manager, { product_id: 'inconnu', counted: 1 })).status, 422);
    const inv = await manager.post('/admin/inventories', { store_id: 'st_2', name: 'Inventaire test' });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    const res = await count(manager, { product_id: id, counted: 1 });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'INVENTORY_OPEN');
    await manager.post(`/admin/inventories/${inv.body.id}/cancel`, {});
  });
});
