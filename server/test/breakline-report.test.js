// Apport de BreakLine (contrat 0.14) : précommandes encaissées à la caisse comparées au comptoir, sur la même période.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { line, sale, sessionBody, startServer } from './helpers.js';

const P4 = { id: 'p_4', name: 'OEUF', price_ttc: 150, tva_rate: 0 };
const P9 = { id: 'p_9', name: 'THON ISABEL TOMATE', price_ttc: 1000, tva_rate: 20 };

describe('apport de BreakLine', () => {
  let srv;
  let admin;
  let ctx;
  before(async () => {
    srv = await startServer();
    admin = await srv.login('admin');
    const session = sessionBody('st_1', 'reg_1');
    assert.equal((await admin.post('/cash-sessions', session)).status, 201);
    ctx = { id: session.id, store_id: 'st_1', register_id: 'reg_1' };
    // Prix d'achat : le thon en a un (700), les œufs non.
    srv.db.prepare("UPDATE products SET cost_price = 700 WHERE id = 'p_9'").run();
    srv.db.prepare("UPDATE products SET cost_price = NULL WHERE id = 'p_4'").run();
  });
  after(() => srv.close());

  const post = async (s) => assert.equal((await admin.post('/sales', s)).status, 201);

  test('précommande, ajout au retrait, frais de livraison, comptoir : chaque montant à sa place', async () => {
    // Retrait : 2 thons commandés en ligne, + 1 thon et 4 œufs pris au comptoir, + 10 DH de livraison.
    const pickup = sale({ session: ctx, lines: [line(P9, 3), line(P4, 4)], other_charges: 1000 });
    pickup.breakline_order = { code: 'K7M2QX', lines: [{ product_id: 'p_9', quantity: 2, unit_price_ttc: 1000 }], delivery_fee_ttc: 1000 };
    await post(pickup);
    await post(sale({ session: ctx, lines: [line(P9, 1)] })); // comptoir
    await post(sale({ session: ctx, lines: [line(P4, 2)] })); // comptoir, sans prix d'achat

    const r = (await admin.get('/admin/reports/breakline?store_id=st_1')).body;
    assert.equal(r.breakline.orders, 1);
    assert.equal(r.breakline.net_ttc, 3000 + 600 + 1000);
    assert.equal(r.breakline.ordered_ttc, 2000);
    assert.equal(r.breakline.extra_ttc, 1000 + 600);
    assert.equal(r.breakline.orders_with_extra, 1);
    assert.equal(r.breakline.fees_ttc, 1000);
    assert.equal(r.counter.sales_count, 2);
    assert.equal(r.counter.net_ttc, 1000 + 300);
    assert.equal(r.total.net_ttc, 4600 + 1300);
    assert.equal(r.breakline.share, Math.round((4600 / 5900) * 1000) / 10);
    // Marge du thon : (1000 − 700) × 3 ; les œufs n'ont pas de prix d'achat : couverture partielle.
    assert.equal(r.breakline.margin, 900);
    assert.ok(r.breakline.cost_coverage < 100);
    assert.equal(r.counter.margin, 300);
    assert.equal(r.by_day.length, 1);
    assert.equal(r.by_day[0].breakline_orders, 1);
    assert.equal(r.by_day[0].counter_count, 2);
    const tuna = r.top_products.find((p) => p.product_id === 'p_9');
    assert.equal(tuna.margin, 900);
    assert.equal(r.top_products.find((p) => p.product_id === 'p_4').margin, null);
  });

  test('frais de livraison aberrants refusés ; période et magasin contrôlés', async () => {
    const bad = sale({ session: ctx, lines: [line(P9, 1)] });
    bad.breakline_order = { code: 'K7M2QY', lines: [], delivery_fee_ttc: -5 };
    assert.equal((await admin.post('/sales', { ...bad, id: randomUUID() })).status, 400);
    assert.equal((await admin.get('/admin/reports/breakline?from=2026-12-10T00:00:00Z&to=2026-12-01T00:00:00Z')).status, 400);
    const cashier = await srv.login('caissier');
    assert.equal((await cashier.get('/admin/reports/breakline')).status, 403);
  });
});
