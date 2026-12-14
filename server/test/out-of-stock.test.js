// Vente d'un article hors stock (contrat 0.11) : réglage par magasin, vente jamais refusée par le serveur,
// lignes signalées au back-office jusqu'à leur régularisation.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { line, P1, P6, sale, sessionBody, startServer } from './helpers.js';

/** Réglages relus par la caisse, sans les permissions (0.18, vérifiées dans permissions.test.js). */
const settingsOf = ({ permissions, printing, rounding, features, sold_out_minutes, ...rest }) => {
  assert.equal(typeof permissions, 'object');
  assert.equal(features.credit, true); // fonctionnalités (0.36) : vérifiées dans features.test.js
  assert.equal(printing.mode, 'threshold'); // impression (0.25) : vérifiée dans printing.test.js
  assert.equal(rounding.step, 50); // arrondi (0.26) : vérifié dans rounding.test.js
  assert.equal(sold_out_minutes, 20); // article épuisé (0.37) : vérifié dans sold-out.test.js
  return rest;
};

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
    assert.deepEqual(settingsOf((await admin.get('/stores/st_1/settings')).body), { allow_out_of_stock: false, data_generation: 0 });
    const cashier = await srv.login('caissier'); // rattaché au seul magasin st_2
    assert.equal((await cashier.get('/stores/st_1/settings')).status, 403);
  });

  test('un responsable du magasin le change ; un caissier ne peut pas ; valeur invalide refusée', async () => {
    const manager = await srv.login('responsable');
    const res = await manager.put('/admin/stores/st_1/stock-policy', { allow_out_of_stock: true, data_generation: 0 });
    assert.equal(res.status, 200);
    assert.equal(res.body.allow_out_of_stock, true);
    assert.deepEqual(settingsOf((await admin.get('/stores/st_1/settings')).body), { allow_out_of_stock: true, data_generation: 0 });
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

describe('régularisation par recomptage et retards (contrat 0.14)', () => {
  const P9 = { id: 'p_9', name: 'THON ISABEL TOMATE', price_ttc: 1000, tva_rate: 20 };
  const oversell = async (extra) => {
    const stock = await stockOf('st_1', 'p_9');
    const s = sale({ session, lines: [{ ...line(P9, Math.max(stock, 0) + extra), sold_without_stock: true }] });
    const r = (await admin.post('/sales/batch', { sales: [s] })).body.results[0];
    assert.equal(r.status, 'created', JSON.stringify(r));
  };
  const openFor = async (productId) => (await openRows()).rows.filter((r) => r.product_id === productId);

  test('étagère recomptée depuis la ligne : stock = compté, toutes les lignes de l’article régularisées', async () => {
    await oversell(2);
    await oversell(1);
    const rows = await openFor('p_9');
    assert.equal(rows.length, 2);
    assert.equal((await admin.post(`/admin/out-of-stock/${rows[0].id}/resolve`, { counted: 1.5 })).body.error.code, 'INVALID_QUANTITY');
    const res = await admin.post(`/admin/out-of-stock/${rows[0].id}/resolve`, { counted: 7 });
    assert.equal(res.status, 200);
    assert.equal(res.body.resolved, 2);
    assert.equal(res.body.stock, 7);
    assert.equal(await stockOf('st_1', 'p_9'), 7);
    assert.equal((await openFor('p_9')).length, 0);
    const move = srv.db.prepare("SELECT kind, note FROM stock_moves WHERE ref_id = ?").get(rows[0].id);
    assert.equal(move.kind, 'inventory');
  });

  test('un inventaire régularise les ventes hors stock faites avant le comptage de l’article', async () => {
    await oversell(3);
    assert.equal((await openFor('p_9')).length, 1);
    const inv = (await admin.post('/admin/inventories', { store_id: 'st_1', name: 'Conserves' })).body;
    assert.equal((await admin.put(`/admin/inventories/${inv.id}/counts/p_9`, { counted: 4 })).status, 200);
    assert.equal((await admin.post(`/admin/inventories/${inv.id}/validate`, {})).status, 200);
    assert.equal((await openFor('p_9')).length, 0);
  });

  test('en retard après 48 h : compté pour le bandeau du back-office', async () => {
    await oversell(1);
    assert.equal((await admin.get('/admin/overdue?store_id=st_1')).body.out_of_stock.count, 0);
    srv.db.prepare("UPDATE out_of_stock_lines SET created_at = '2020-01-01T00:00:00Z' WHERE product_id = 'p_9' AND resolved_at IS NULL").run();
    const res = (await admin.get('/admin/overdue?store_id=st_1')).body;
    assert.equal(res.hours, 48);
    assert.equal(res.out_of_stock.count, 1);
    assert.equal(res.out_of_stock.oldest, '2020-01-01T00:00:00Z');
    assert.equal(res.receptions.count, 0);
  });
});
