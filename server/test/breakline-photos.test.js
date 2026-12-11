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

// Contrat 0.16 : la photo envoyée en dernier gagne, au POS comme sur BreakLine (dates image_updated_at).
describe('photos : la plus récente gagne entre le POS et BreakLine', () => {
  const { mkdtempSync, rmSync } = process.getBuiltinModule('node:fs');
  const { tmpdir } = process.getBuiltinModule('node:os');
  const { join } = process.getBuiltinModule('node:path');
  let srv;
  let bridge;
  let items = [];
  const asked = [];
  const dir = mkdtempSync(join(tmpdir(), 'pos-photos-'));
  const fetchImpl = async (url, { method = 'GET' } = {}) => {
    const u = new URL(url);
    if (u.pathname === '/api/pos/mirror/' && method === 'POST') return json({ products: 0, changed: 0, errors: [] });
    if (u.pathname === '/api/pos/drafts/') return json([]);
    if (u.pathname === '/api/pos/reservations/') return json({ at: '2026-12-10T12:00:00Z', reservations: [] });
    if (u.pathname === '/api/pos/items/') {
      asked.push(u.search);
      const since = u.searchParams.get('image_since');
      const rows = since ? items.filter((i) => i.image_updated_at && Date.parse(i.image_updated_at) > Date.parse(since)) : items;
      return json({ results: rows, next: null });
    }
    return json({ detail: 'introuvable' }, 404);
  };
  const row = (id) => ({ ...get(srv.db, 'SELECT image_url, image_updated_at FROM products WHERE id = ?', id) });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

  before(async () => {
    srv = await startServer();
    bridge = createBreakline({ db: srv.db, url: BL, apiKey: KEY, storeId: 'st_1', fetchImpl, log: quiet, mirror: true });
  });
  after(async () => {
    await bridge.idle();
    bridge.stop();
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test('photo du POS plus récente que celle de BreakLine : gardée, et envoyée avec sa date', async () => {
    const { savePhoto } = await import('../src/photos.js');
    const { mirrorBatch } = await import('../src/breaklineMirror.js');
    const product = get(srv.db, 'SELECT id, image_url FROM products WHERE id = ?', 'p_1');
    const saved = savePhoto(srv.db, { dir, publicUrl: 'https://pos.exemple.ma' }, product, png);
    const mine = row('p_1');
    assert.equal(mine.image_url, saved.image_url);
    assert.ok(Date.parse(mine.image_updated_at) > Date.now() - 60_000);
    items = [{ ...item('p_1', `${BL}/media/product_images/ancienne.webp`), image_updated_at: '2026-01-01T00:00:00+00:00' }];
    await bridge.photos();
    assert.deepEqual(row('p_1'), mine);
    const sent = mirrorBatch(srv.db, 'st_1', 500).body.products.find((p) => p.pos_ref === 'p_1');
    assert.equal(sent.image_url, saved.image_url);
    assert.equal(sent.image_updated_at, mine.image_updated_at);
  });

  test('photo changée ensuite sur BreakLine : reprise par le POS, avec la date de BreakLine', async () => {
    const later = new Date(Date.now() + 60_000).toISOString().replace('Z', '+00:00');
    items = [{ ...item('p_1', `${BL}/media/product_images/vitrine.webp`), image_updated_at: later }];
    await bridge.photos();
    assert.deepEqual(row('p_1'), { image_url: `${BL}/media/product_images/vitrine.webp`, image_updated_at: new Date(later).toISOString() });
  });

  test('à chaque synchro, seules les photos changées depuis la dernière lue sont demandées', async () => {
    asked.length = 0;
    const next = new Date(Date.now() + 120_000).toISOString();
    items = [
      ...items,
      { ...item('p_2', `${BL}/media/product_images/p2.webp`), image_updated_at: next },
    ];
    await bridge.sync();
    assert.equal(asked.length, 1);
    assert.match(asked[0], /image_since=/);
    assert.equal(row('p_2').image_url, `${BL}/media/product_images/p2.webp`);
    // Une nouvelle photo au POS ensuite : plus récente, elle n'est plus remplacée par celle de BreakLine.
    const { savePhoto } = await import('../src/photos.js');
    const p2 = get(srv.db, 'SELECT id, image_url FROM products WHERE id = ?', 'p_2');
    run(srv.db, 'UPDATE products SET image_updated_at = ? WHERE id = ?', new Date(Date.now() + 180_000).toISOString(), 'p_2');
    const own = savePhoto(srv.db, { dir, publicUrl: 'https://pos.exemple.ma' }, p2, Buffer.concat([png, Buffer.alloc(4, 2)]));
    run(srv.db, 'UPDATE products SET image_updated_at = ? WHERE id = ?', new Date(Date.now() + 180_000).toISOString(), 'p_2');
    await bridge.photos();
    assert.equal(row('p_2').image_url, own.image_url);
  });
});

describe('photos : la toute première photo datée arrive à la synchro suivante', () => {
  let srv;
  let bridge;
  let items = [];
  const asked = [];
  const fetchImpl = async (url, { method = 'GET' } = {}) => {
    const u = new URL(url);
    if (u.pathname === '/api/pos/mirror/' && method === 'POST') return json({ products: 0, changed: 0, errors: [] });
    if (u.pathname === '/api/pos/drafts/') return json([]);
    if (u.pathname === '/api/pos/reservations/') return json({ at: '2026-12-10T12:00:00Z', reservations: [] });
    if (u.pathname === '/api/pos/items/') {
      asked.push(u.search);
      const since = u.searchParams.get('image_since');
      return json({ results: since ? items.filter((i) => i.image_updated_at && Date.parse(i.image_updated_at) > Date.parse(since)) : items, next: null });
    }
    return json({ detail: 'introuvable' }, 404);
  };
  before(async () => {
    srv = await startServer();
    bridge = createBreakline({ db: srv.db, url: BL, apiKey: KEY, storeId: 'st_1', fetchImpl, log: quiet, mirror: true });
  });
  after(async () => {
    await bridge.idle();
    bridge.stop();
    await srv.close();
  });

  test('aucune photo datée au départ : la première envoyée sur BreakLine est reprise sans attendre 10 minutes', async () => {
    items = [item('p_3', `${BL}/media/product_images/ancienne.webp`)]; // photo d'avant, sans date
    await bridge.photos();
    items = [{ ...item('p_3', `${BL}/media/product_images/neuve.webp`), image_updated_at: new Date().toISOString() }];
    asked.length = 0;
    await bridge.sync();
    assert.match(asked[0] ?? '', /image_since=/);
    assert.equal(get(srv.db, 'SELECT image_url FROM products WHERE id = ?', 'p_3').image_url, `${BL}/media/product_images/neuve.webp`);
  });
});
