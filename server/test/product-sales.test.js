// Ventes par article (contrat 0.11, proposé) : agrégation, retours et annulations, pièces et kg, jours locaux.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { lineTotals, saleTotals } from '../../pos-caisse/src/lib/totals.js';
import { daysOf, productSales } from '../src/reports.js';
import { line, sale, sessionBody, startServer } from './helpers.js';

const lookup = {
  products: new Map([
    ['p_pain', { code: 'PAIN', name: 'Pain', category_id: 'cat_b', unit: 'unit' }],
    ['p_tom', { code: 'TOM', name: 'Tomates', category_id: 'cat_l', unit: 'kg' }],
    ['p_oig', { code: 'OIG', name: 'Oignons', category_id: 'cat_l', unit: 'kg' }],
  ]),
  categories: new Map([['cat_b', 'Boulangerie'], ['cat_l', 'Légumes']]),
  users: new Map(), stores: new Map(),
};
const PAIN = { id: 'p_pain', name: 'Pain', price_ttc: 150, tva_rate: 0 };
const TOM = { id: 'p_tom', name: 'Tomates', price_ttc: 800, tva_rate: 0 };
const OIG = { id: 'p_oig', name: 'Oignons', price_ttc: 600, tva_rate: 0 };

let n = 0;
function doc(created_at, lines, status = 'completed') {
  n += 1;
  const l = lines.map(([p, q, unit = 'unit']) => {
    const t = lineTotals(q, p.price_ttc, 0, p.tva_rate);
    return { product_id: p.id, name: p.name, unit, quantity: q, unit_price_ttc: p.price_ttc, discount: 0, tva_rate: 0, total_ht: t.ht, total_tva: t.tva, total_ttc: t.ttc };
  });
  return { id: `s${n}`, created_at, status, lines: l, other_charges: 0, global_discount: 0, totals: saleTotals(l, 0, 0) };
}
function refundOf(sale, created_at, lineIndex, quantity) {
  const o = sale.lines[lineIndex];
  const t = lineTotals(quantity, o.unit_price_ttc, 0, 0);
  return { refund: { created_at, lines: [{ line_index: lineIndex, quantity, total_ttc: t.ttc }] }, sale };
}

const TZ = 'Etc/GMT-1'; // UTC+1 sans changement d'heure (heure du Maroc hors Ramadan)

describe('agrégation par article', () => {
  const s1 = doc('2026-12-01T09:00:00Z', [[PAIN, 3], [TOM, 1.25, 'kg']]);
  const s2 = doc('2026-12-01T10:00:00Z', [[PAIN, 2], [TOM, 0.5, 'kg'], [OIG, 2, 'kg']]);
  const cancelled = doc('2026-12-01T11:00:00Z', [[PAIN, 10], [OIG, 5, 'kg']], 'cancelled');
  const data = { sales: [s1, s2, cancelled], refunds: [refundOf(s2, '2026-12-02T08:00:00Z', 0, 1), refundOf(s1, '2026-12-02T08:00:00Z', 1, 0.25)] };

  test('ventes, retours et annulations mélangés : quantités et CA nets, tickets, part du CA', () => {
    const r = productSales(data, lookup, TZ);
    const by = Object.fromEntries(r.rows.map((x) => [x.product_id, x]));
    assert.deepEqual(
      [by.p_pain.quantity, by.p_pain.sold_quantity, by.p_pain.refunded_quantity, by.p_pain.ttc, by.p_pain.tickets],
      [4, 5, 1, 600, 2], // 3 + 2 vendus, 1 rendu ; l'annulée (10) ne compte pas
    );
    assert.deepEqual([by.p_tom.quantity, by.p_tom.ttc, by.p_tom.tickets], [1.5, 1200, 2]); // 1,25 + 0,5 − 0,25 kg
    assert.deepEqual([by.p_oig.quantity, by.p_oig.ttc, by.p_oig.tickets], [2, 1200, 1]);
    assert.equal(r.totals.ttc, 3000);
    assert.equal(r.totals.tickets, 2);
    assert.deepEqual(r.rows.map((x) => x.share), [400, 400, 200]); // pour mille
    assert.deepEqual(r.rows.map((x) => x.product_id), ['p_oig', 'p_tom', 'p_pain']); // CA décroissant, puis code
  });

  test('pièces et kg séparés, jamais additionnés', () => {
    const r = productSales(data, lookup, TZ);
    assert.equal(r.totals.quantity_unit, 4);
    assert.equal(r.totals.quantity_kg, 3.5);
    assert.deepEqual(Object.fromEntries(r.rows.map((x) => [x.product_id, x.unit])), { p_pain: 'unit', p_tom: 'kg', p_oig: 'kg' });
  });

  test('filtre par catégorie', () => {
    const r = productSales(data, lookup, TZ, { categoryId: 'cat_l' });
    assert.deepEqual(r.rows.map((x) => x.product_id).sort(), ['p_oig', 'p_tom']);
    assert.equal(r.totals.quantity_unit, 0);
    assert.equal(r.totals.ttc, 2400);
  });
});

describe('jours découpés à minuit heure locale', () => {
  test('une vente à 23:30 UTC compte le lendemain (UTC+1) ; le retour compte le jour du retour', () => {
    const late = doc('2026-12-01T23:30:00Z', [[TOM, 1, 'kg']]); // 2 décembre, 00:30 au magasin
    const early = doc('2026-12-01T22:30:00Z', [[TOM, 2, 'kg']]); // 1er décembre, 23:30 au magasin
    const days = daysOf('2026-11-30T23:00:00Z', '2026-12-03T23:00:00Z', TZ);
    assert.deepEqual(days, ['2026-12-01', '2026-12-02', '2026-12-03']);
    const r = productSales({ sales: [late, early], refunds: [refundOf(late, '2026-12-03T10:00:00Z', 0, 0.5)] }, lookup, TZ, { productId: 'p_tom', days });
    assert.deepEqual(r.daily, [
      { day: '2026-12-01', quantity: 2, ttc: 1600 },
      { day: '2026-12-02', quantity: 1, ttc: 800 },
      { day: '2026-12-03', quantity: -0.5, ttc: -400 },
    ]);
    assert.equal(productSales({ sales: [late], refunds: [] }, lookup, TZ).daily, null); // pas d'article choisi : pas de série
  });
});

describe('GET /api/admin/reports/products', () => {
  let srv;
  let manager;
  before(async () => {
    srv = await startServer();
    manager = await srv.login('responsable');
  });
  after(() => srv.close());

  test('période, période précédente de même durée, série du jour de l’article choisi', async () => {
    const session = sessionBody('st_1', 'reg_2', 'u_3');
    assert.equal((await manager.post('/cash-sessions', session)).status, 201);
    const P1 = { id: 'p_1', name: 'PAIN NORMAL', price_ttc: 150, tva_rate: 0 };
    const now = Date.now();
    const at = (daysAgo) => new Date(now - daysAgo * 86_400_000).toISOString();
    for (const [daysAgo, q] of [[1, 3], [2, 2], [9, 4]]) {
      assert.equal((await manager.post('/sales', sale({ session, cashier_id: 'u_3', lines: [line(P1, q)], created_at: at(daysAgo) }))).status, 201);
    }
    const from = at(7);
    const to = at(0);
    const res = await manager.get(`/admin/reports/products?store_id=st_1&from=${from}&to=${to}&product_id=p_1`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const pain = res.body.rows.find((r) => r.product_id === 'p_1');
    assert.equal(pain.quantity, 5);
    assert.equal(pain.previous_quantity, 4);
    assert.equal(pain.tickets, 2);
    assert.equal(res.body.daily.reduce((s, d) => s + d.quantity, 0), 5);
    assert.ok(res.body.daily.length >= 7 && res.body.daily.length <= 9);
    assert.equal((await manager.get(`/admin/reports/products?category_id=${'x'.repeat(101)}`)).status, 400);
  });
});
