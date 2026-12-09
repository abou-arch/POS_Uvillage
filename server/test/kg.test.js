// Fruits et légumes au kg (beta) : passage d'un article à la vente au poids, seul ou par lot, et stock au gramme près.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { line, sale, sessionBody, startServer } from './helpers.js';

let srv;
let manager;
before(async () => {
  srv = await startServer();
  manager = await srv.login('responsable');
});
after(() => srv.close());

let n = 0;
async function product(extra = {}) {
  n += 1;
  const res = await manager.post('/admin/products', {
    code: `LEG${String(n).padStart(3, '0')}`, barcode: null, name: `Légume ${n}`, category_id: 'cat_1', price_ttc: 800, tva_rate: 0,
    unit: 'unit', stock_alert: 0, ...extra,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}
const toKg = (p) => manager.put(`/admin/products/${p.id}`, { unit: 'kg' });

describe('passage d’un article à la vente au kg', () => {
  test('article neuf, sans vente ni stock : il passe au kg', async () => {
    const p = await product();
    const res = await toKg(p);
    assert.equal(res.status, 200);
    assert.equal(res.body.unit, 'kg');
  });

  test('stock en pièces non nul : refusé avec la marche à suivre', async () => {
    const p = await product();
    assert.equal((await manager.post('/admin/stock-moves', { store_id: 'st_1', kind: 'receipt', lines: [{ product_id: p.id, quantity: 5 }] })).status, 201);
    const res = await toKg(p);
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'UNIT_CHANGE_REFUSED');
    assert.match(res.body.error.message, /recomptez-le à 0/);
  });

  test('déjà vendu à la pièce : refusé, il faut un nouvel article', async () => {
    const p = await product();
    const session = sessionBody('st_1', 'reg_2', 'u_3');
    assert.equal((await manager.post('/cash-sessions', session)).status, 201);
    assert.equal((await manager.post('/sales', sale({ session, cashier_id: 'u_3', lines: [line(p, 1)] }))).status, 201);
    await manager.post('/admin/stock-moves', { store_id: 'st_1', kind: 'inventory', lines: [{ product_id: p.id, quantity: 0 }] });
    const res = await toKg(p);
    assert.equal(res.status, 422);
    assert.match(res.body.error.message, /déjà vendu à la pièce : créez un nouvel article au kg/);
  });

  test('action groupée : tout passe au kg, ou rien si un article est refusé', async () => {
    const a = await product();
    const b = await product();
    const sold = await product();
    await manager.post('/admin/stock-moves', { store_id: 'st_1', kind: 'receipt', lines: [{ product_id: sold.id, quantity: 2 }] });
    const refused = await manager.post('/admin/products/bulk', { ids: [a.id, b.id, sold.id], set: { unit: 'kg' } });
    assert.equal(refused.status, 422);
    assert.deepEqual(refused.body.error.details.refused.map((r) => r.id), [sold.id]);
    assert.equal((await manager.get(`/admin/products/${a.id}`)).body.product.unit, 'unit'); // tout ou rien

    const ok = await manager.post('/admin/products/bulk', { ids: [a.id, b.id], set: { unit: 'kg' } });
    assert.deepEqual(ok.body, { updated: 2 });
    assert.equal((await manager.get(`/admin/products/${b.id}`)).body.product.unit, 'kg');
    assert.equal((await manager.post('/admin/products/bulk', { ids: [a.id], set: { unit: 'unit' } })).body.error.code, 'INVALID_UNIT');
  });
});

describe('vente au kg', () => {
  test('0,333 kg × 7,99 DH/kg : 2,66 DH ; stock décompté au gramme près', async () => {
    const p = await product({ unit: 'kg', price_ttc: 799 });
    await manager.post('/admin/stock-moves', { store_id: 'st_1', kind: 'receipt', lines: [{ product_id: p.id, quantity: 10.5 }] });
    const session = (await manager.get('/cash-sessions/current?register_id=reg_2')).body.session;
    const l = line(p, 0.333, { unit: 'kg' });
    assert.equal(l.total_ttc, 266);
    assert.equal((await manager.post('/sales', sale({ session, cashier_id: 'u_3', lines: [l, line(p, 1.25, { unit: 'kg' })] }))).status, 201);
    const stock = (await manager.get('/products?store_id=st_1')).body.find((x) => x.id === p.id).stock;
    assert.equal(stock, 8.917); // 10,5 − 0,333 − 1,25
    assert.equal(srv.db.prepare("SELECT SUM(delta) AS d FROM stock_moves WHERE product_id = ? AND kind = 'sale'").get(p.id).d, -1583);
    const bad = sale({ session, cashier_id: 'u_3', lines: [line(p, 0.3335, { unit: 'kg' })] });
    assert.equal((await manager.post('/sales', bad)).status, 400); // 4 décimales : refusé
  });
});
