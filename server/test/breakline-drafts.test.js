// Propositions d'articles faites dans BreakLine (contrat 0.13) : la caisse les crée, ou les relie à l'article qui porte
// déjà le code-barres, puis les confirme ; l'article part ensuite par le miroir. Rien n'est créé deux fois.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createBreakline } from '../src/breakline.js';
import { applyDraft } from '../src/breaklineDrafts.js';
import { get, run } from '../src/db.js';
import { startServer } from './helpers.js';

const KEY = 'blpos_0123456789ab.abcdefghijklmnopqrstuvwxyz012345';
const quiet = { info() {}, warn() {} };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const MILK = '6111024001523';

describe('propositions d’articles venues de BreakLine', () => {
  let srv;
  let bridge;
  let drafts = [];
  const acks = [];
  const mirrored = [];
  let ackDown = false;
  const fetchImpl = async (url, { method = 'GET', body } = {}) => {
    const path = new URL(url).pathname;
    if (path === '/api/pos/drafts/') return json(drafts);
    const ack = path.match(/^\/api\/pos\/drafts\/(\d+)\/ack\/$/);
    if (ack && method === 'POST') {
      if (ackDown) throw new TypeError('fetch failed');
      acks.push({ id: Number(ack[1]), ...JSON.parse(body) });
      drafts = drafts.filter((d) => d.id !== Number(ack[1]));
      return json({ id: Number(ack[1]), status: JSON.parse(body).status });
    }
    if (path === '/api/pos/mirror/' && method === 'POST') {
      mirrored.push(...JSON.parse(body).products);
      return json({ products: 0, changed: 0, errors: [] });
    }
    return json({ detail: 'introuvable' }, 404);
  };

  before(async () => {
    srv = await startServer();
    bridge = createBreakline({ db: srv.db, url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', fetchImpl, log: quiet, mirror: true });
    await bridge.sync(); // premier envoi du catalogue de démonstration
  });
  after(async () => {
    await bridge.idle();
    bridge.stop();
    await srv.close();
  });

  test('créée à la caisse, confirmée, puis envoyée par le miroir dans la même synchronisation', async () => {
    mirrored.length = 0;
    drafts = [{ id: 7, barcode: MILK, name: '  Lait  Jaouda 1 L ', category: { pos_id: null, name: 'Produits laitiers' },
      price: '7.50', unit: 'unit', image_url: 'https://cdn.exemple.ma/lait.webp' }];
    await bridge.sync();
    const p = get(srv.db, 'SELECT * FROM products WHERE barcode = ?', MILK);
    assert.equal(p.name, 'Lait Jaouda 1 L');
    assert.deepEqual([p.price_ttc, p.unit, p.active, p.stock_tracked, p.image_url], [750, 'unit', 1, 1, 'https://cdn.exemple.ma/lait.webp']);
    assert.match(p.code, /^IT\d{4,}$/);
    assert.equal(get(srv.db, 'SELECT name FROM categories WHERE id = ?', p.category_id).name, 'Produits laitiers');
    assert.deepEqual(acks.at(-1), { id: 7, status: 'created', pos_ref: p.id });
    assert.ok(mirrored.some((m) => m.pos_ref === p.id && m.barcode === MILK));
  });

  test('confirmation perdue : la proposition revient, l’article est relié, jamais recréé', async () => {
    drafts = [{ id: 8, barcode: '3017620422003', name: 'Nutella 350 g', category: { name: 'Épicerie' }, price: '40', unit: 'unit' }];
    ackDown = true;
    await bridge.sync();
    ackDown = false;
    const created = get(srv.db, "SELECT id FROM products WHERE barcode = '3017620422003'").id;
    await bridge.sync();
    assert.equal(get(srv.db, "SELECT COUNT(*) AS n FROM products WHERE barcode = '3017620422003'").n, 1);
    assert.deepEqual(acks.at(-1), { id: 8, status: 'linked', pos_ref: created });
  });

  test('règles : code-barres faux ou prix nul refusés, code déjà porté relié', () => {
    run(srv.db, "UPDATE products SET barcode = '6111252420301' WHERE id = 'p_6'");
    assert.deepEqual(applyDraft(srv.db, { barcode: '6111252420301', name: 'Doublon', price: '2' }), { status: 'linked', pos_ref: 'p_6' });
    assert.equal(applyDraft(srv.db, { barcode: '6111024001524', name: 'X', price: '2' }).status, 'rejected');
    assert.equal(applyDraft(srv.db, { barcode: '40144559', name: 'Knopper', price: '0' }).status, 'rejected');
    assert.equal(applyDraft(srv.db, { barcode: '40144559', name: 'Knopper', price: '5', image_url: 'http://x/y.png' }).status, 'created');
    assert.equal(get(srv.db, "SELECT image_url FROM products WHERE barcode = '40144559'").image_url, null); // https seulement
  });
});
