// Photos des articles (mode miroir) : la photo appartient à BreakLine ; le POS la relit (/pos/items/) et la recopie sur
// l'article relié par pos_ref, pour que la caisse l'affiche. Une photo saisie à la main dans le POS n'est pas effacée.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createBreakline } from '../src/breakline.js';
import { get, run } from '../src/db.js';
import { startServer } from './helpers.js';

const KEY = 'blpos_0123456789ab.abcdefghijklmnopqrstuvwxyz012345';
const quiet = { info() {}, warn() {} };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const BL = 'https://bl.exemple.ma';
const item = (pos_ref, image_url) => ({ id: '00000000-0000-0000-0000-000000000000', pos_ref, name: 'x', image_url });

describe('photos BreakLine recopiées dans le POS', () => {
  let srv;
  let bridge;
  let items = [];
  let itemsDown = false;
  const fetchImpl = async (url, { method = 'GET' } = {}) => {
    const u = new URL(url);
    if (u.pathname === '/api/pos/mirror/' && method === 'POST') return json({ products: 0, changed: 0, errors: [] });
    if (u.pathname === '/api/pos/drafts/') return json([]);
    if (u.pathname === '/api/pos/reservations/') return json({ at: '2026-12-10T12:00:00Z', reservations: [] });
    if (u.pathname === '/api/pos/items/') {
      if (itemsDown) return json({ detail: 'panne' }, 500);
      const page = Number(u.searchParams.get('page'));
      const size = Number(u.searchParams.get('page_size'));
      const slice = items.slice((page - 1) * size, page * size);
      return json({ results: slice, next: page * size < items.length ? `${BL}/api/pos/items/?page=${page + 1}` : null });
    }
    return json({ detail: 'introuvable' }, 404);
  };
  const image = (id) => get(srv.db, 'SELECT image_url FROM products WHERE id = ?', id).image_url;

  before(async () => {
    srv = await startServer();
    bridge = createBreakline({ db: srv.db, url: BL, apiKey: KEY, storeId: 'st_1', fetchImpl, log: quiet, mirror: true });
  });
  after(async () => {
    await bridge.idle();
    bridge.stop();
    await srv.close();
  });

  test('photo BreakLine posée sur l’article relié ; http, pos_ref inconnu et article sans photo ignorés', async () => {
    run(srv.db, 'UPDATE products SET image_url = NULL');
    items = [
      item('p_1', `${BL}/media/product_images/a.webp`),
      item('p_2', 'http://ailleurs.ma/b.jpg'),
      item('p_inconnu', `${BL}/media/product_images/c.webp`),
      item('p_3', null),
    ];
    assert.equal(await bridge.photos(), 1);
    assert.equal(image('p_1'), `${BL}/media/product_images/a.webp`);
    assert.equal(image('p_2'), null);
    assert.equal(image('p_3'), null);
    // La caisse le reçoit dans sa mise à jour par date (updated_at avancé).
    const caisse = await (await srv.login('admin')).get('/products?store_id=st_1&updated_since=2000-01-01T00:00:00Z');
    assert.equal(caisse.body.find((p) => p.id === 'p_1')?.image_url, `${BL}/media/product_images/a.webp`);
  });

  test('photo retirée dans BreakLine : retirée au POS ; photo saisie au POS (autre site) : gardée', async () => {
    run(srv.db, 'UPDATE products SET image_url = ? WHERE id = ?', 'https://cdn.magasin.ma/p2.jpg', 'p_2');
    items = [item('p_1', null), item('p_2', null)];
    assert.equal(await bridge.photos(), 1);
    assert.equal(image('p_1'), null);
    assert.equal(image('p_2'), 'https://cdn.magasin.ma/p2.jpg');
  });

  test('photo changée dans BreakLine : remplacée ; pas de changement : rien d’écrit', async () => {
    items = [item('p_2', `${BL}/media/product_images/nouvelle.webp`)];
    assert.equal(await bridge.photos(), 1);
    assert.equal(image('p_2'), `${BL}/media/product_images/nouvelle.webp`);
    assert.equal(await bridge.photos(), 0);
  });

  test('BreakLine en panne : les photos restent, la synchro continue', async () => {
    itemsDown = true;
    assert.equal(await bridge.photos(), undefined);
    assert.equal(image('p_2'), `${BL}/media/product_images/nouvelle.webp`);
    await bridge.sync();
    assert.equal(bridge.status().problem, null);
    itemsDown = false;
  });
});
