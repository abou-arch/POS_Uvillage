// Commandes à retirer (contrat 0.30) : le POS relit la liste de BreakLine à chaque synchro, la caisse l'affiche
// derrière son bouton « Commandes » ; une valeur aberrante est écartée.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { cleanOrders, createBreakline } from '../src/breakline.js';
import { startServer } from './helpers.js';

const KEY = 'blpos_0123456789ab.abcdefghijklmnopqrstuvwxyz012345';
const quiet = { info() {}, warn() {} };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const ORDER = { code: 'K7M3QP', status: 'ready', customer: 'Awa Diop', phone: '+212600000000',
  slot: { date: '2026-12-12', start: '12:00', end: '12:30' }, fulfillment: 'pickup', total: '15.50', items: 3 };

test('commandes nettoyées : code, statut, montants et créneau vérifiés', () => {
  const rows = cleanOrders([
    ORDER,
    { ...ORDER, code: 'k7m3qa' }, // minuscules : reprises
    { ...ORDER, code: 'BAD!!!' },
    { ...ORDER, code: 'K7M3QB', status: 'completed' },
    { ...ORDER, code: 'K7M3QC', total: '-4', items: 'beaucoup', slot: { date: 'demain' }, customer: '' },
  ]);
  assert.deepEqual(rows.map((o) => o.code), ['K7M3QP', 'K7M3QA', 'K7M3QC']);
  assert.deepEqual(rows[0], { code: 'K7M3QP', status: 'ready', customer: 'Awa Diop', phone: '+212600000000',
    slot: { date: '2026-12-12', start: '12:00', end: '12:30' }, fulfillment: 'pickup', total: 1550, items: 3 });
  assert.deepEqual([rows[2].total, rows[2].items, rows[2].slot, rows[2].customer], [null, null, null, 'Client BreakLine']);
  assert.equal(cleanOrders(Array.from({ length: 300 }, (_, i) => ({ ...ORDER, code: `K7M${'ABCDEFGHJKMNPQRSTUVWXYZ'[i % 23]}${'23456789'[i % 8]}${'ABCDEFGH'[i % 8]}` }))).length, 200);
  assert.deepEqual(cleanOrders(null), []);
});

describe('liste des commandes vue par la caisse', () => {
  let srv;
  let bridge;
  let admin;
  let orders = [ORDER];
  let missingRoute = false;
  const fetchImpl = async (url, { method = 'GET' } = {}) => {
    const path = new URL(url).pathname;
    if (path === '/api/pos/mirror/' && method === 'POST') return json({ products: 0, changed: 0, errors: [] });
    if (path === '/api/pos/drafts/') return json([]);
    if (path === '/api/pos/reservations/') return json({ at: '2026-12-10T12:00:00Z', reservations: [] });
    if (path === '/api/pos/orders/') return missingRoute ? json({ detail: 'introuvable' }, 404) : json({ orders });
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

  test('relue à chaque synchro, elle remplace la précédente ; autre magasin : liste vide', async () => {
    await bridge.sync();
    let res = await admin.get('/breakline/orders?store_id=st_1');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.orders.map((o) => o.code), ['K7M3QP']);
    assert.ok(res.body.at);
    orders = [];
    await bridge.sync();
    res = await admin.get('/breakline/orders?store_id=st_1');
    assert.deepEqual(res.body.orders, []);
    assert.equal((await admin.get('/breakline/orders')).status, 400);
  });

  test('BreakLine plus ancien (route absente) : la dernière liste est gardée, rien ne casse', async () => {
    orders = [ORDER];
    await bridge.sync();
    missingRoute = true;
    await bridge.sync();
    assert.deepEqual((await admin.get('/breakline/orders?store_id=st_1')).body.orders.map((o) => o.code), ['K7M3QP']);
    missingRoute = false;
  });
});
