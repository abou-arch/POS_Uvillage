// Vente d'un article hors stock (contrat 0.11, proposé) : réglage par magasin, vente jamais refusée par le serveur,
// lignes signalées au back-office jusqu'à leur régularisation.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { line, P1, P6, sale, sessionBody, startServer } from './helpers.js';

let srv;
let admin;
let session;
before(async () => {
  srv = await startServer();
  admin = await srv.login('admin');
  session = sessionBody();
  assert.equal((await admin.post('/cash-sessions', session)).status, 201);
});
after(() => srv.close());

const stockOf = async (storeId, productId) => (await admin.get(`/products?store_id=${storeId}`)).body.find((p) => p.id === productId).stock;
const openRows = async () => (await admin.get('/admin/out-of-stock?store_id=st_1')).body;

describe('réglage « vendre hors stock »', () => {
  test('désactivé par défaut : dans la connexion et dans les réglages relus par la caisse', async () => {
    assert.equal(admin.stores.find((s) => s.id === 'st_1').allow_out_of_stock, false);
    assert.deepEqual((await admin.get('/stores/st_1/settings')).body, { allow_out_of_stock: false });
    const cashier = await srv.login('caissier'); // rattaché au seul magasin st_2
    assert.equal((await cashier.get('/stores/st_1/settings')).status, 403);
  });

  test('un responsable du magasin le change ; un caissier ne peut pas ; valeur invalide refusée', async () => {
    const manager = await srv.login('responsable');
    const res = await manager.put('/admin/stores/st_1/stock-policy', { allow_out_of_stock: true });
    assert.equal(res.status, 200);
    assert.equal(res.body.allow_out_of_stock, true);
    assert.deepEqual((await admin.get('/stores/st_1/settings')).body, { allow_out_of_stock: true });
    assert.equal((await srv.login('admin')).stores.find((s) => s.id === 'st_1').allow_out_of_stock, true);
    assert.equal((await manager.put('/admin/stores/st_1/stock-policy', { allow_out_of_stock: 'oui' })).status, 400);
    const cashier = await srv.login('caissier');
    assert.equal((await cashier.put('/admin/stores/st_2/stock-policy', { allow_out_of_stock: true })).status, 403);
    assert.equal((await manager.put('/admin/stores/st_1/stock-policy', { allow_out_of_stock: false })).status, 200);
  });
});

describe('ventes hors stock', () => {
  test('vente faite hors ligne qui rend le stock négatif : acceptée, stock négatif, ligne signalée', async () => {
    const stock = await stockOf('st_1', 'p_6');
    const s = sale({ session, lines: [line(P1, 1), { ...line(P6, stock + 2), sold_without_stock: true }] });
    const res = await admin.post('/sales/batch', { sales: [s] }); // même chemin que la file d'envoi de la caisse
    assert.equal(res.body.results[0].status, 'created');
    assert.equal(res.body.results[0].stock_warning, true);
    assert.equal(await stockOf('st_1', 'p_6'), -2);
    const { total, rows } = await openRows();
    assert.equal(total, 1);
    assert.deepEqual(
      { ...rows[0], created_at: undefined, id: undefined, cashier_name: undefined },
      {
        id: undefined, sale_id: s.id, sale_number: s.number, line_index: 1, product_id: 'p_6', code: rows[0].code, name: 'MILLE FEUILLE',
        unit: 'unit', store_id: 'st_1', store_name: 'Magasin test', quantity: stock + 2, stock_after: -2, stock_now: -2,
        flagged_by_pos: true, cashier_id: 'u_1', cashier_name: undefined, created_at: undefined, resolved_at: null, resolved_by_name: null,
        resolved_note: null,
      },
    );
    assert.equal(rows[0].created_at, s.created_at);

    // Le même lot renvoyé (réseau coupé avant la réponse) : doublon, rien n'est compté deux fois.
    const again = await admin.post('/sales/batch', { sales: [s] });
    assert.equal(again.body.results[0].status, 'duplicate');
    assert.equal(await stockOf('st_1', 'p_6'), -2);
    assert.equal((await openRows()).total, 1);
  });

  test('stock déjà négatif sans marque de la caisse (catalogue en retard) : signalé par le serveur', async () => {
    const s = sale({ session, lines: [line(P6, 1)] });
    assert.equal((await admin.post('/sales', s)).status, 201);
    const row = (await openRows()).rows.find((r) => r.sale_id === s.id);
    assert.equal(row.flagged_by_pos, false);
    assert.equal(row.stock_after, -3);
    assert.equal((await admin.get('/admin/dashboard?store_id=st_1')).body.warnings.out_of_stock, 2);
  });

  test('régularisée par un responsable ou par l’annulation de la vente : sort de la liste', async () => {
    const { rows } = await openRows();
    const [first, second] = rows;
    assert.deepEqual((await admin.post(`/admin/out-of-stock/${encodeURIComponent(first.id)}/resolve`, { note: 'Inventaire du rayon' })).body,
      { id: first.id, status: 'resolved' });
    assert.equal((await admin.post(`/admin/out-of-stock/${encodeURIComponent(first.id)}/resolve`, {})).status, 200); // idempotent
    assert.deepEqual((await admin.post(`/sales/${second.sale_id}/cancel`, {})).body, { id: second.sale_id, status: 'cancelled' });
    assert.equal((await openRows()).total, 0);
    const resolved = (await admin.get('/admin/out-of-stock?store_id=st_1&status=resolved')).body.rows;
    assert.deepEqual(resolved.map((r) => r.resolved_note).sort(), ['Inventaire du rayon', 'Vente annulée']);
    const cashier = await srv.login('caissier');
    assert.equal((await cashier.post(`/admin/out-of-stock/${encodeURIComponent(first.id)}/resolve`, {})).status, 403);
  });

  test('vente dans le stock : rien à régulariser', async () => {
    const s = sale({ session, lines: [line(P1, 1)] });
    assert.equal((await admin.post('/sales', s)).body.stock_warning, false);
    assert.equal((await openRows()).total, 0);
  });
});
