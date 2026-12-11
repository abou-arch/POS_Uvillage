// Arrondi des espèces (contrat 0.26) : réglage par magasin, ventes et retours avec leur écart d'arrondi.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { cashRounding, DEFAULT_ROUNDING, roundCash } from '../../pos-caisse/src/lib/totals.js';
import { expectedByMethod } from '../src/routes/pos.js';
import { roundingFields, roundingOf, roundingOfDoc } from '../src/rounding.js';
import { line, OLIVES, refundBody, sale, sessionBody, startServer } from './helpers.js';

let srv;
let admin;
let manager;
let session;
before(async () => {
  srv = await startServer();
  admin = await srv.login('admin');
  manager = await srv.login('responsable');
  session = sessionBody();
  assert.equal((await admin.post('/cash-sessions', session)).status, 201);
});
after(() => srv.close());

// 0,129 kg d'olives à 25 DH/kg : 3,23 DH (TTC au centime) → 3,00 DH en espèces.
const olives = () => [line(OLIVES, 0.129, { unit: 'kg' })];

test('réglage par défaut : 0,50 DH, égalité pour le client ; l’administrateur le change', async () => {
  assert.deepEqual((await admin.get('/stores/st_1/settings')).body.rounding, { step: 50, tie: 'customer' });
  const res = await admin.put('/admin/stores/st_1/rounding', { step: 100 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.rounding, { step: 100, tie: 'customer' });
  assert.deepEqual((await admin.put('/admin/stores/st_1/rounding', { step: 0, tie: 'store' })).body.rounding, { step: 0, tie: 'store' });
  for (const body of [{ step: 25 }, { step: '50' }, { tie: 'caissier' }]) {
    assert.equal((await admin.put('/admin/stores/st_1/rounding', body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await manager.put('/admin/stores/st_2/rounding', { step: 0 })).status, 403);
  await admin.put('/admin/stores/st_1/rounding', DEFAULT_ROUNDING);
});

test('vente en espèces arrondie : acceptée, et le tiroir attend les espèces vraiment reçues', async () => {
  const s = sale({ session, lines: olives() });
  const ttc = s.totals.ttc;
  assert.equal(ttc, 323);
  const rounding = cashRounding(ttc, [{ method: 'cash', amount: 0 }], DEFAULT_ROUNDING);
  assert.equal(rounding, -23);
  const cashBefore = expectedByMethod(srv.db, srv.db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(session.id)).cash;
  Object.assign(s, { rounding, payments: [{ method: 'cash', amount: ttc + rounding }], amount_received: 500, change_given: 200 });
  const res = await admin.post('/sales', s);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const row = srv.db.prepare('SELECT total_ttc, credit FROM sales WHERE id = ?').get(s.id);
  assert.deepEqual({ ...row }, { total_ttc: 323, credit: 0 }); // le CA reste au centime, rien à crédit
  const cashAfter = expectedByMethod(srv.db, srv.db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(session.id)).cash;
  assert.equal(cashAfter - cashBefore, 300);
});

test('écart d’arrondi refusé : sans espèces, trop grand, ou paiement qui ne tombe pas juste', async () => {
  const card = sale({ session, lines: olives(), payments: [{ method: 'card', amount: 300 }] });
  card.rounding = -23;
  assert.equal((await admin.post('/sales', card)).status, 400);
  const big = sale({ session, lines: olives() });
  Object.assign(big, { rounding: 177, payments: [{ method: 'cash', amount: 500 }] });
  assert.equal((await admin.post('/sales', big)).status, 400);
  const off = sale({ session, lines: olives() });
  Object.assign(off, { rounding: -23, payments: [{ method: 'cash', amount: 350 }] });
  assert.equal((await admin.post('/sales', off)).body.error.code, 'PAYMENTS_MISMATCH');
  // Arrondi vers le bas sans client : pas un crédit déguisé, accepté seulement s'il est déclaré.
  const undeclared = sale({ session, lines: olives(), payments: [{ method: 'cash', amount: 300 }] });
  assert.equal((await admin.post('/sales', undeclared)).body.error.code, 'PAYMENTS_MISMATCH');
});

test('retour en espèces arrondi en faveur du client', async () => {
  const s = sale({ session, lines: olives() });
  Object.assign(s, { rounding: -23, payments: [{ method: 'cash', amount: 300 }] });
  assert.equal((await admin.post('/sales', s)).status, 201);
  const r = refundBody(session, s, 0, 0.129);
  assert.equal(r.totals.ttc, 323);
  const rounding = cashRounding(323, r.payments, DEFAULT_ROUNDING, 'refund');
  assert.equal(rounding, -23); // 3,23 → 3,00 (le plus proche ; l'égalité seule va au client)
  Object.assign(r, { rounding, payments: [{ method: 'cash', amount: 300 }] });
  const res = await admin.post('/refunds', r);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const wrong = refundBody(session, s, 0, 0.129);
  Object.assign(wrong, { rounding: -23, payments: [{ method: 'card', amount: 300 }] });
  assert.equal((await admin.post('/refunds', wrong)).status, 400);
});

test('lecture tolérante et contrôles unitaires', () => {
  assert.deepEqual(roundingOf({}), { step: 50, tie: 'customer' });
  assert.deepEqual(roundingOf({ cash_rounding_step: 30, cash_rounding_tie: 'x' }), { step: 50, tie: 'customer' });
  assert.deepEqual(roundingFields({ tie: 'store' }, roundingOf({})), { step: 50, tie: 'store' });
  assert.equal(roundingOfDoc({ payments: [] }), 0);
  assert.equal(roundingOfDoc({ rounding: 1.5, payments: [{ method: 'cash' }] }), null);
  assert.equal(roundingOfDoc({ rounding: 99, payments: [{ method: 'cash' }] }), 99);
  assert.equal(roundingOfDoc({ rounding: 100, payments: [{ method: 'cash' }] }), null);
  assert.equal(roundCash(3725, DEFAULT_ROUNDING), 3700);
});
