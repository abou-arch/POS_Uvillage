// Pièces réservées en ligne (contrat 0.14) : le POS lit la photo des réservations de BreakLine, la caisse la reçoit pour
// prévenir avant de vendre au comptoir une pièce réservée ; la vente confirmée est comptée au tableau de bord.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createBreakline } from '../src/breakline.js';
import { line, P1, sale, sessionBody, startServer } from './helpers.js';

const KEY = 'blpos_0123456789ab.abcdefghijklmnopqrstuvwxyz012345';
const quiet = { info() {}, warn() {} };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

describe('réservations BreakLine vues par la caisse', () => {
  let srv;
  let bridge;
  let admin;
  let reservations = [];
  let missingRoute = false;
  const fetchImpl = async (url, { method = 'GET' } = {}) => {
    const path = new URL(url).pathname;
    if (path === '/api/pos/mirror/' && method === 'POST') return json({ products: 0, changed: 0, errors: [] });
    if (path === '/api/pos/drafts/') return json([]);
    if (path === '/api/pos/reservations/') {
      return missingRoute ? json({ detail: 'introuvable' }, 404) : json({ at: '2026-12-10T12:00:00Z', reservations });
    }
    return json({ detail: 'introuvable' }, 404);
  };

  before(async () => {
    srv = await startServer();
    admin = await srv.login('admin');
    bridge = createBreakline({ db: srv.db, url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', fetchImpl, log: quiet, mirror: true });
  });
  after(async () => {
    await bridge.idle();
    bridge.stop();
    await srv.close();
  });

  test('photo complète : elle remplace la précédente, articles inconnus et valeurs aberrantes ignorés', async () => {
    reservations = [{ pos_ref: 'p_1', reserved: 3 }, { pos_ref: 'p_6', reserved: 1 }, { pos_ref: 'p_inconnu', reserved: 2 },
      { pos_ref: 'p_9', reserved: -4 }, { pos_ref: 'p_10', reserved: 'beaucoup' }];
    await bridge.sync();
    let res = await admin.get('/breakline/reservations?store_id=st_1');
    assert.equal(res.status, 200);
    assert.equal(res.body.at, '2026-12-10T12:00:00Z');
    assert.deepEqual(res.body.items, [{ product_id: 'p_1', reserved: 3 }, { product_id: 'p_6', reserved: 1 }]);

    reservations = [{ pos_ref: 'p_6', reserved: 2 }]; // p_1 retiré au magasin : plus réservé
    await bridge.sync();
    res = await admin.get('/breakline/reservations?store_id=st_1');
    assert.deepEqual(res.body.items, [{ product_id: 'p_6', reserved: 2 }]);
  });

  test('BreakLine plus ancien (route absente) : la dernière photo est gardée, rien ne casse', async () => {
    missingRoute = true;
    await bridge.sync();
    assert.deepEqual((await admin.get('/breakline/reservations?store_id=st_1')).body.items, [{ product_id: 'p_6', reserved: 2 }]);
    missingRoute = false;
  });

  test('magasin non relié à BreakLine : rien de réservé ; magasin non autorisé : 403', async () => {
    assert.deepEqual((await admin.get('/breakline/reservations?store_id=st_2')).body, { at: null, items: [] });
    const cashier = await srv.login('caissier'); // magasin st_2 seulement
    assert.equal((await cashier.get('/breakline/reservations?store_id=st_1')).status, 403);
  });

  test('pièce réservée vendue après confirmation : comptée au tableau de bord', async () => {
    const session = sessionBody('st_1', 'reg_1');
    assert.equal((await admin.post('/cash-sessions', session)).status, 201);
    const ctx = { id: session.id, store_id: 'st_1', register_id: 'reg_1' };
    const reservedLine = { ...line(P1, 1), sold_reserved: true };
    assert.equal((await admin.post('/sales', sale({ session: ctx, lines: [reservedLine, line(P1, 2)] }))).status, 201);
    const dash = await admin.get('/admin/dashboard?store_id=st_1');
    assert.equal(dash.body.warnings.reserved_sold, 1);
  });
});
