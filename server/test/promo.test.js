// Promotions (contrat 0.17) : posées au back-office ou sur BreakLine, la plus récente gagne ; la caisse vend au prix
// promo sans que ce soit signalé comme un écart de prix.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createBreakline } from '../src/breakline.js';
import { mirrorBatch } from '../src/breaklineMirror.js';
import { promoActive } from '../src/core.js';
import { get } from '../src/db.js';
import { line, P1, sale, sessionBody, startServer } from './helpers.js';

const KEY = 'blpos_0123456789ab.abcdefghijklmnopqrstuvwxyz012345';
const quiet = { info() {}, warn() {} };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const BL = 'https://bl.exemple.ma';

describe('promotions POS ↔ BreakLine', () => {
  let srv;
  let admin;
  let bridge;
  let items = [];
  const fetchImpl = async (url, { method = 'GET' } = {}) => {
    const u = new URL(url);
    if (u.pathname === '/api/pos/mirror/' && method === 'POST') return json({ products: 0, changed: 0, errors: [] });
    if (u.pathname === '/api/pos/drafts/') return json([]);
    if (u.pathname === '/api/pos/reservations/') return json({ at: '2026-12-10T12:00:00Z', reservations: [] });
    if (u.pathname === '/api/pos/items/') return json({ results: items, next: null });
    return json({ detail: 'introuvable' }, 404);
  };
  const promo = () => get(srv.db, "SELECT price_ttc, promo_price, promo_start, promo_end, promo_updated_at FROM products WHERE id = 'p_1'");

  before(async () => {
    srv = await startServer();
    admin = await srv.login('admin');
    bridge = createBreakline({ db: srv.db, url: BL, apiKey: KEY, storeId: 'st_1', fetchImpl, log: quiet, mirror: true });
  });
  after(async () => {
    await bridge.idle();
    bridge.stop();
    await srv.close();
  });

  test('back-office : promo posée, contrôlée, envoyée aux caisses et à BreakLine, puis arrêtée', async () => {
    const price = promo().price_ttc;
    assert.equal((await admin.put('/admin/products/p_1/promo', { promo_price: price })).body.error.code, 'INVALID_PRICE');
    const end = new Date(Date.now() + 86_400_000).toISOString();
    const res = await admin.put('/admin/products/p_1/promo', { promo_price: price - 100, promo_end: end });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.promo_price, price - 100);
    assert.ok(promoActive(promo()));
    const caisse = await admin.get('/products?store_id=st_1&updated_since=2000-01-01T00:00:00Z');
    assert.equal(caisse.body.find((p) => p.id === 'p_1').promo_end, end);
    const row = mirrorBatch(srv.db, 'st_1').body.products.find((p) => p.pos_ref === 'p_1');
    assert.equal(row.promo_price, ((price - 100) / 100).toFixed(2));
    assert.equal(row.promo_updated_at, promo().promo_updated_at);

    // Vente au prix promo : pas d'écart de prix signalé.
    const session = sessionBody('st_1', 'reg_1', 'u_1');
    await admin.post('/cash-sessions', session);
    const l = { ...line(P1, 1), unit_price_ttc: price - 100, total_ttc: price - 100, total_ht: price - 100, total_tva: 0 };
    const s = sale({ session, lines: [l] });
    assert.equal((await admin.post('/sales', s)).status, 201);
    assert.equal(get(srv.db, 'SELECT price_warning FROM sales WHERE id = ?', s.id).price_warning, 0);

    assert.equal((await admin.put('/admin/products/p_1/promo', { promo_price: null })).body.promo_price, null);
    assert.equal(promoActive(promo()), false);
  });

  test('BreakLine : promo plus récente reprise ; plus ancienne ou au-dessus du prix ignorée', async () => {
    const price = promo().price_ttc;
    const newer = new Date(Date.parse(promo().promo_updated_at) + 60_000).toISOString();
    const item = (at, value) => ({ id: '00000000-0000-0000-0000-000000000000', pos_ref: 'p_1', name: 'x', image_url: null,
      promo_price: value, promo_start: null, promo_end: null, promo_updated_at: at });
    items = [item('2020-01-01T00:00:00Z', ((price - 50) / 100).toFixed(2))];
    await bridge.photos();
    assert.equal(promo().promo_price, null); // plus ancienne que l'arrêt fait au POS
    items = [item(newer, ((price - 50) / 100).toFixed(2))];
    await bridge.photos();
    assert.equal(promo().promo_price, price - 50);
    assert.equal(promo().promo_updated_at, newer);
    items = [item(new Date(Date.parse(newer) + 1000).toISOString(), ((price + 50) / 100).toFixed(2))];
    await bridge.photos();
    assert.equal(promo().promo_price, null); // pas sous le prix : pas de promotion
  });
});
