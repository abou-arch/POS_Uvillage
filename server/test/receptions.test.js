// Arrivages saisis à la caisse en l'absence du responsable du stock (contrat 0.14 proposé) : stock monté tout de suite,
// rattachement à la facture d'achat sans double comptage, clôture sans facture.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { MAX_RECEPTION_QUANTITY, purchaseStockMoves } from '../src/routes/receptions.js';
import { todayIn } from '../src/routes/purchases.js';
import { startServer } from './helpers.js';

let srv;
let cashier;
let manager;
let supplierId;
const stockOf = (productId, storeId = 'st_2') =>
  srv.db.prepare('SELECT quantity FROM stock WHERE product_id = ? AND store_id = ?').get(productId, storeId)?.quantity ?? 0;
const today = () => todayIn('Africa/Casablanca');

before(async () => {
  srv = await startServer();
  cashier = await srv.login('caissier');
  manager = await srv.login('responsable');
  supplierId = (await manager.post('/admin/suppliers', { name: 'Grossiste Derb Omar' })).body.id;
});
after(() => srv.close());

describe('mouvements de stock d’une facture d’achat', () => {
  test('sans arrivage : chaque ligne entre en stock', () => {
    assert.deepEqual(purchaseStockMoves([{ product_id: 'a', quantity: 5000 }], new Map()),
      [{ productId: 'a', delta: 5000, kind: 'receipt', gap: false }]);
  });

  test('avec arrivage : seuls les écarts bougent, un article absent de la facture est retiré', () => {
    const received = new Map([['a', 5000], ['b', 2000], ['c', 1000]]);
    const moves = purchaseStockMoves([
      { product_id: 'a', quantity: 5000 }, // même quantité : rien
      { product_id: 'b', quantity: 3000 }, // facture +1
      { product_id: 'd', quantity: 4000 }, // pas reçu à la caisse : entrée normale
    ], received);
    assert.deepEqual(moves, [
      { productId: 'b', delta: 1000, kind: 'adjustment', gap: true },
      { productId: 'd', delta: 4000, kind: 'receipt', gap: false },
      { productId: 'c', delta: -1000, kind: 'adjustment', gap: true },
    ]);
  });
});

describe('arrivage saisi par un caissier', () => {
  let reception;

  test('le stock monte tout de suite, l’article sort de la rupture', async () => {
    assert.equal(stockOf('p_14'), 0); // CHEETOS en rupture
    const before5 = stockOf('p_5');
    const body = { id: randomUUID(), store_id: 'st_2', supplier_name: 'Grossiste Derb Omar',
      lines: [{ product_id: 'p_14', quantity: 24 }, { product_id: 'p_5', quantity: 6 }, { product_id: 'p_20', quantity: 2.5 }] };
    const res = await cashier.post('/receptions', body);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.status, 'created');
    reception = res.body.reception;
    assert.match(reception.number, /^ARR-\d{6}$/);
    assert.equal(reception.status, 'open');
    assert.equal(reception.created_by_name, 'Caissier 1');
    assert.equal(stockOf('p_14'), 24_000);
    assert.equal(stockOf('p_5'), before5 + 6000);
    const move = srv.db.prepare("SELECT kind, user_id, delta FROM stock_moves WHERE product_id = 'p_14' AND ref_id = ?").get(body.id);
    assert.deepEqual({ ...move }, { kind: 'receipt', user_id: 'u_2', delta: 24_000 });
    // La caisse reçoit le nouveau stock à sa synchro suivante.
    const products = (await cashier.get('/products?store_id=st_2')).body;
    assert.equal(products.find((p) => p.id === 'p_14').stock, 24);
  });

  test('renvoyé (double clic, réponse perdue) : rien n’est compté deux fois', async () => {
    const res = await cashier.post('/receptions', { id: reception.id, store_id: 'st_2', lines: [{ product_id: 'p_14', quantity: 24 }] });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'duplicate');
    assert.equal(stockOf('p_14'), 24_000);
  });

  test('arrivages des dernières 24 h, pour ne pas saisir deux fois la même livraison', async () => {
    const list = (await cashier.get('/receptions?store_id=st_2')).body;
    assert.equal(list[0].id, reception.id);
    assert.equal(list[0].lines.length, 3);
    assert.equal(list[0].lines.find((l) => l.product_id === 'p_20').quantity, 2.5);
  });

  test('saisies refusées : aberrantes, article inconnu, magasin d’un autre', async () => {
    const send = (lines, store_id = 'st_2') => cashier.post('/receptions', { id: randomUUID(), store_id, lines });
    assert.equal((await send([])).status, 400);
    assert.equal((await send([{ product_id: 'p_14', quantity: 1.5 }])).body.error.code, 'INVALID_QUANTITY'); // pièce
    assert.equal((await send([{ product_id: 'p_14', quantity: MAX_RECEPTION_QUANTITY + 1 }])).body.error.code, 'INVALID_QUANTITY');
    assert.equal((await send([{ product_id: 'p_14', quantity: -3 }])).body.error.code, 'INVALID_QUANTITY');
    assert.equal((await send([{ product_id: 'p_14', quantity: 1 }, { product_id: 'p_14', quantity: 2 }])).status, 400);
    assert.equal((await send([{ product_id: 'p_nope', quantity: 1 }])).body.error.code, 'PRODUCT_UNKNOWN');
    assert.equal((await send([{ product_id: 'p_14', quantity: 1 }], 'st_1')).status, 403);
    assert.equal((await cashier.post('/receptions', { id: 'pas-un-uuid', store_id: 'st_2', lines: [{ product_id: 'p_14', quantity: 1 }] })).status, 400);
    assert.equal(stockOf('p_14'), 24_000);
  });

  test('article sans suivi de stock : refusé', async () => {
    srv.db.prepare("UPDATE products SET stock_tracked = 0 WHERE id = 'p_2'").run();
    const res = await cashier.post('/receptions', { id: randomUUID(), store_id: 'st_2', lines: [{ product_id: 'p_2', quantity: 10 }] });
    assert.equal(res.body.error.code, 'STOCK_NOT_TRACKED');
    srv.db.prepare("UPDATE products SET stock_tracked = 1 WHERE id = 'p_2'").run();
  });

  test('le back-office est toujours fermé au caissier', async () => {
    assert.equal((await cashier.get('/admin/receptions')).status, 403);
  });

  test('back-office : à rattacher, compté dans le tableau de bord', async () => {
    const open = (await manager.get('/admin/receptions?store_id=st_2')).body;
    assert.equal(open.total, 1);
    assert.equal(open.rows[0].lines.find((l) => l.product_id === 'p_14').code, 'IT0014');
    assert.equal((await manager.get('/admin/dashboard?store_id=st_2')).body.warnings.receptions_open, 1);
  });

  test('facture rattachée : le stock ne bouge que de l’écart, l’arrivage est fermé', async () => {
    const before5 = stockOf('p_5');
    const before4 = stockOf('p_4');
    const res = await manager.post('/admin/purchases', {
      id: randomUUID(), supplier_id: supplierId, store_id: 'st_2', invoice_date: today(), reception_ids: [reception.id],
      lines: [
        { product_id: 'p_14', quantity: 24, unit_cost: 700 }, // comme l'arrivage
        { product_id: 'p_5', quantity: 8, unit_cost: 70 }, // la facture en compte 2 de plus
        { product_id: 'p_4', quantity: 30, unit_cost: 110 }, // pas saisi à la caisse
        // p_20 (olives) absent de la facture : retiré
      ],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(res.body.receptions.map((r) => r.id), [reception.id]);
    assert.equal(stockOf('p_14'), 24_000);
    assert.equal(stockOf('p_5'), before5 + 2000);
    assert.equal(stockOf('p_4'), before4 + 30_000);
    const detail = (await manager.get(`/admin/receptions/${reception.id}`)).body.reception;
    assert.equal(detail.status, 'linked');
    assert.equal(detail.purchase_number, res.body.purchase.number);
    assert.equal((await manager.get('/admin/receptions?store_id=st_2')).body.total, 0);
  });

  test('un arrivage ne se rattache qu’une fois, et seulement dans son magasin', async () => {
    const again = await manager.post('/admin/purchases', {
      id: randomUUID(), supplier_id: supplierId, store_id: 'st_2', invoice_date: today(), reception_ids: [reception.id],
      lines: [{ product_id: 'p_14', quantity: 24, unit_cost: 700 }],
    });
    assert.equal(again.body.error.code, 'RECEPTION_NOT_OPEN');
    const other = (await cashier.post('/receptions', { id: randomUUID(), store_id: 'st_2', lines: [{ product_id: 'p_9', quantity: 12 }] })).body.reception;
    const wrongStore = await manager.post('/admin/purchases', {
      id: randomUUID(), supplier_id: supplierId, store_id: 'st_1', invoice_date: today(), reception_ids: [other.id],
      lines: [{ product_id: 'p_9', quantity: 12, unit_cost: 800 }],
    });
    assert.equal(wrongStore.body.error.code, 'RECEPTION_UNKNOWN');
    assert.equal(stockOf('p_9', 'st_1'), (await manager.get('/admin/products/p_9')).body.product.stock_by_store.st_1 * 1000); // rien n'a bougé
  });

  test('clôture sans facture : motif obligatoire, stock inchangé', async () => {
    const r = (await manager.get('/admin/receptions?store_id=st_2')).body.rows[0];
    const stock = stockOf('p_9');
    assert.equal((await manager.post(`/admin/receptions/${r.id}/close`, {})).body.error.code, 'NOTE_REQUIRED');
    const closed = await manager.post(`/admin/receptions/${r.id}/close`, { note: 'Bon de livraison seul, facture en fin de mois' });
    assert.equal(closed.body.reception.status, 'closed');
    assert.equal(stockOf('p_9'), stock);
    assert.equal((await manager.post(`/admin/receptions/${r.id}/close`, { note: 'encore' })).body.error.code, 'RECEPTION_NOT_OPEN');
    const done = (await manager.get('/admin/receptions?store_id=st_2&status=all')).body;
    assert.equal(done.total, 2);
  });
});

describe('stock de départ saisi à la création de l’article (0.19)', () => {
  let admin;
  before(async () => { admin = await srv.login('admin'); });
  const create = (who, extra = {}) => who.post('/products', {
    store_id: 'st_2', name: `Biscuit ${randomUUID().slice(0, 6)}`, price_ttc: 500, tva_rate: 0, unit: 'unit', ...extra,
  });

  test('article et arrivage enregistrés ensemble : stock à jour, arrivage « à rattacher » au back-office', async () => {
    const receptionId = randomUUID();
    const res = await create(cashier, { reception: { id: receptionId, quantity: 24 } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.stock, 24);
    assert.match(res.body.reception.number, /^ARR-\d{6}$/);
    assert.equal(stockOf(res.body.id), 24000);
    const open = (await manager.get('/admin/receptions')).body.rows.find((r) => r.id === receptionId);
    assert.equal(open.status, 'open');
    assert.equal(open.note, 'Stock de départ, saisi à la création de l’article');
    // Le même arrivage renvoyé : refusé, rien n'est compté deux fois.
    assert.equal((await create(cashier, { reception: { id: receptionId, quantity: 24 } })).status, 409);
  });

  test('refusé ou quantité invalide : ni article ni stock', async () => {
    const count = () => srv.db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
    const before = count();
    assert.equal((await create(cashier, { reception: { id: randomUUID(), quantity: 1.5 } })).status, 400);
    assert.equal((await create(cashier, { reception: { id: randomUUID(), quantity: MAX_RECEPTION_QUANTITY + 1 } })).status, 400);
    assert.equal((await create(cashier, { reception: { id: 'pas-un-uuid', quantity: 2 } })).status, 400);
    assert.equal((await create(cashier, { stock_tracked: false, reception: { id: randomUUID(), quantity: 2 } })).status, 400);
    await admin.put('/admin/users/u_2/permissions', { exceptions: [{ code: 'stock.reception', level: 'deny' }] });
    assert.equal((await create(cashier, { reception: { id: randomUUID(), quantity: 2 } })).status, 403);
    assert.equal(count(), before);
    assert.equal((await create(cashier)).status, 201); // sans quantité : toujours possible
    await admin.put('/admin/users/u_2/permissions', { exceptions: [] });
  });

  test('limite de quantité de la permission : au-delà, refusé (arrivage comme création)', async () => {
    await admin.put('/admin/users/u_2/permissions', { exceptions: [{ code: 'stock.reception', level: 'allow', limits: { max_quantity: 50 } }] });
    const big = await create(cashier, { reception: { id: randomUUID(), quantity: 60 } });
    assert.equal(big.status, 403);
    assert.equal(big.body.error.code, 'LIMIT_EXCEEDED');
    const reception = (quantity) => cashier.post('/receptions', { id: randomUUID(), store_id: 'st_2', lines: [{ product_id: 'p_1', quantity }] });
    assert.equal((await reception(60)).status, 403);
    assert.equal((await reception(50)).status, 201);
    await admin.put('/admin/users/u_2/permissions', { exceptions: [] });
  });

  test('stock non suivi (0.24) : créé à la caisse, jamais en rupture', async () => {
    const res = await create(cashier, { stock_tracked: false });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.stock_tracked, false);
    assert.equal(srv.db.prepare('SELECT stock_tracked FROM products WHERE id = ?').get(res.body.id).stock_tracked, 0);
  });
});
