// Perte, casse, périmé à la caisse, bouton « Perte » (contrat 0.20).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { unusualLoss } from '../src/routes/stockLosses.js';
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
const loss = (who, body) => who.post('/stock-losses', { id: randomUUID(), store_id: 'st_2', reason: 'broken', ...body });
const setCashier = (level, limits) => admin.put('/admin/users/u_2/permissions', { exceptions: [{ code: 'stock.loss', level, ...(limits ? { limits } : {}) }] });
const resetCashier = () => admin.put('/admin/users/u_2/permissions', { exceptions: [] });
const reviews = () => srv.db.prepare("SELECT summary FROM review_items WHERE ref LIKE 'stock-loss:%'").all().map((r) => r.summary);

before(async () => {
  srv = await startServer();
  admin = await srv.login('admin');
  cashier = await srv.login('caissier');
  manager = await srv.login('responsable');
});
after(() => srv.close());

describe('règles de la perte', () => {
  test('inhabituelle : plus que le stock enregistré, ou plus de 20 pièces (10 kg) d’un coup', () => {
    assert.equal(unusualLoss({ unit: 'unit', quantity: 2000, stock: 10_000 }), null);
    assert.equal(unusualLoss({ unit: 'unit', quantity: 11_000, stock: 10_000 }), 'more_than_stock');
    assert.equal(unusualLoss({ unit: 'unit', quantity: 1000, stock: -3000 }), 'more_than_stock');
    assert.equal(unusualLoss({ unit: 'unit', quantity: 21_000, stock: 100_000 }), 'large');
    assert.equal(unusualLoss({ unit: 'kg', quantity: 12_000, stock: 50_000 }), 'large');
    assert.equal(unusualLoss({ unit: 'kg', quantity: 9_500, stock: 50_000 }), null);
  });
});

describe('POST /api/stock-losses (0.20)', () => {
  test('caissier sans le droit : refusé ; responsable : le stock baisse, mouvement motivé', async () => {
    const id = unitProduct();
    setStock(id, 10_000);
    assert.equal((await loss(cashier, { product_id: id, quantity: 1 })).status, 403);
    const res = await loss(manager, { product_id: id, quantity: 2, reason: 'expired' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.stock_before, 10);
    assert.equal(res.body.stock, 8);
    assert.equal(res.body.flagged, false);
    assert.equal(stockOf(id), 8000);
    const move = srv.db.prepare('SELECT kind, delta, note FROM stock_moves WHERE ref_id = ?').get(res.body.id);
    assert.equal(move.kind, 'adjustment');
    assert.equal(move.delta, -2000);
    assert.match(move.note, /Perte \(Périmé\)/);
    // Renvoyée (réponse perdue) : rien n'est sorti deux fois.
    const again = await manager.post('/stock-losses', { id: res.body.id, store_id: 'st_2', product_id: id, quantity: 2, reason: 'expired' });
    assert.equal(again.body.status, 'duplicate');
    assert.equal(stockOf(id), 8000);
  });

  test('quantité inhabituelle : confirmation demandée, puis enregistrée et mise « à vérifier »', async () => {
    await setCashier('allow');
    const id = unitProduct();
    setStock(id, 3000);
    const ask = await loss(cashier, { product_id: id, quantity: 5 });
    assert.equal(ask.status, 409);
    assert.equal(ask.body.error.code, 'CONFIRM_NEEDED');
    assert.equal(stockOf(id), 3000);
    const ok = await loss(cashier, { product_id: id, quantity: 5, confirmed: true });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.flagged, true);
    assert.equal(stockOf(id), -2000);
    assert.ok(reviews().some((s) => /: 5 \(Cassé\)/.test(s)));
    // Perte ordinaire au niveau « permis » : pas mise à vérifier.
    setStock(id, 10_000);
    const before = reviews().length;
    assert.equal((await loss(cashier, { product_id: id, quantity: 1 })).body.flagged, false);
    assert.equal(reviews().length, before);
    await resetCashier();
  });

  test('avec accord ou au-delà de la limite : le PIN d’un responsable du magasin', async () => {
    await setCashier('approval');
    const id = unitProduct();
    setStock(id, 10_000);
    assert.equal((await loss(cashier, { product_id: id, quantity: 1 })).status, 403);
    assert.equal((await loss(cashier, { product_id: id, quantity: 1, approved_by: 'u_2' })).status, 403);
    const ok = await loss(cashier, { product_id: id, quantity: 1, approved_by: manager.user.id });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.approved_by, manager.user.id);

    await setCashier('allow', { max_quantity: 3 });
    const over = await loss(cashier, { product_id: id, quantity: 4 });
    assert.equal(over.status, 403);
    assert.equal(over.body.error.code, 'LIMIT_EXCEEDED');
    assert.equal((await loss(cashier, { product_id: id, quantity: 4, approved_by: manager.user.id })).status, 201);
    assert.equal((await loss(cashier, { product_id: id, quantity: 3 })).status, 201);
    await resetCashier();
  });

  test('saisies refusées : quantité absurde ou nulle, demi-pièce, motif inconnu, « Autre » sans explication, inventaire en cours', async () => {
    const id = unitProduct();
    setStock(id, 10_000);
    assert.equal((await loss(manager, { product_id: id, quantity: 0 })).status, 400);
    assert.equal((await loss(manager, { product_id: id, quantity: 1.5 })).status, 400);
    assert.equal((await loss(manager, { product_id: id, quantity: 5000 })).status, 400);
    assert.equal((await loss(manager, { product_id: id, quantity: 1, reason: 'oups' })).status, 400);
    const other = await loss(manager, { product_id: id, quantity: 1, reason: 'other' });
    assert.equal(other.body.error.code, 'NOTE_REQUIRED');
    assert.equal((await loss(manager, { product_id: id, quantity: 1, reason: 'other', note: 'Mangé par un rat' })).status, 201);
    assert.equal((await loss(manager, { product_id: 'inconnu', quantity: 1 })).status, 422);
    const inv = await manager.post('/admin/inventories', { store_id: 'st_2', name: 'Inventaire test' });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    assert.equal((await loss(manager, { product_id: id, quantity: 1 })).body.error.code, 'INVENTORY_OPEN');
    await manager.post(`/admin/inventories/${inv.body.id}/cancel`, {});
  });
});
