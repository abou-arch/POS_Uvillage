// Contrôle de concordance de la nuit (contrat 0.14) : un écart de stock ou de prix chez BreakLine remet l'article dans
// la file du miroir (valeurs absolues : sans risque), le rapport est gardé et affiché au tableau de bord.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createBreakline } from '../src/breakline.js';
import { all, get, run } from '../src/db.js';
import { isDue, runCheck } from '../src/nightlyCheck.js';
import { startServer } from './helpers.js';

const KEY = 'blpos_0123456789ab.abcdefghijklmnopqrstuvwxyz012345';
const quiet = { info() {}, warn() {} };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

describe('heure du contrôle', () => {
  const tz = 'Africa/Casablanca';
  test('à partir de 3 h, une fois par nuit ; un contrôle manuel ne compte pas pour la nuit', () => {
    assert.equal(isDue(null, new Date('2026-12-10T02:30:00Z'), tz), false);
    assert.equal(isDue(null, new Date('2026-12-10T03:05:00Z'), tz), true);
    const night = { at: '2026-12-10T03:05:00Z', trigger: 'nuit' };
    assert.equal(isDue(night, new Date('2026-12-10T15:00:00Z'), tz), false);
    assert.equal(isDue(night, new Date('2026-12-11T03:01:00Z'), tz), true);
    assert.equal(isDue({ at: '2026-12-10T10:00:00Z', trigger: 'manuel' }, new Date('2026-12-10T11:00:00Z'), tz), true);
  });
});

describe('contrôle et correction', () => {
  let srv;
  let bridge;
  let admin;
  let remoteItems = [];
  let down = false;
  const fetchImpl = async (url) => {
    if (down) throw new TypeError('fetch failed');
    const path = new URL(url).pathname;
    if (path === '/api/pos/mirror/') return json({ products: 0, changed: 0, errors: [] });
    if (path === '/api/categories/') return json({ results: [], next: null });
    if (path === '/api/pos/items/') return json({ results: remoteItems, next: null });
    return json({ detail: 'introuvable' }, 404);
  };

  before(async () => {
    srv = await startServer();
    admin = await srv.login('admin');
    bridge = createBreakline({ db: srv.db, url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', fetchImpl, log: quiet, mirror: true });
    await bridge.sync(); // file du miroir vide
    // BreakLine à jour : chaque article actif, avec le stock et le prix du POS…
    remoteItems = all(srv.db, `SELECT p.id, p.price_ttc, p.unit, COALESCE(s.quantity, 0) AS q FROM products p
      LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = 'st_1' WHERE p.active = 1`).map((p) => ({
      id: p.id, product_id: p.id, pos_ref: p.id, name: p.id, price: (p.price_ttc / 100).toFixed(2),
      pos_stock: p.unit === 'kg' ? p.q / 1000 : Math.max(0, Math.floor(p.q / 1000)),
    }));
    // … sauf un stock resté en arrière (message perdu, correction faite à la main chez BreakLine).
    remoteItems.find((i) => i.pos_ref === 'p_9').pos_stock += 5;
  });
  after(async () => {
    await bridge.idle();
    bridge.stop();
    await srv.close();
  });

  test('écart de stock : l’article repart par le miroir, rapport gardé', async () => {
    const report = await runCheck(srv.db, { url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', bridge, fetchImpl });
    assert.equal(report.ok, true, report.error);
    assert.equal(report.stock_mismatches, 1);
    assert.equal(report.requeued, 1);
    assert.equal(report.samples[0].code, 'IT0009');
    assert.ok(get(srv.db, "SELECT 1 AS ok FROM breakline_mirror_dirty WHERE kind = 'p' AND id = 'p_9'"));
    const dash = (await admin.get('/admin/dashboard?store_id=st_1')).body;
    assert.equal(dash.breakline_check.requeued, 1);
    assert.equal((await admin.get('/admin/breakline/check')).body.last.trigger, 'nuit');
  });

  test('BreakLine injoignable : rapport en échec, rien de cassé', async () => {
    down = true;
    const report = await runCheck(srv.db, { url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', bridge, fetchImpl });
    down = false;
    assert.equal(report.ok, false);
    assert.match(report.error, /injoignable/);
  });

  test('tout concorde : rien à renvoyer', async () => {
    run(srv.db, "DELETE FROM breakline_mirror_dirty");
    remoteItems.find((i) => i.pos_ref === 'p_9').pos_stock -= 5;
    const report = await runCheck(srv.db, { url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', bridge, fetchImpl, trigger: 'manuel' });
    assert.equal(report.stock_mismatches, 0);
    assert.equal(report.requeued, 0);
  });
});
