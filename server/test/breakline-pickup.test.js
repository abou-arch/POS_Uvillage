// Retrait d'une précommande BreakLine encaissé à la caisse : le stock réservé n'est jamais décompté deux fois, la commande
// est terminée chez BreakLine (même après une coupure), ce que le client n'a pas pris revient en vente.
// Contre un faux BreakLine en mémoire (aucun réseau), qui applique les mêmes règles que ordering/pos_views.py.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createBreakline } from '../src/breakline.js';
import { get } from '../src/db.js';
import { line, sale, sessionBody, startServer } from './helpers.js';

const KEY = 'blpos_0123456789ab.abcdefghijklmnopqrstuvwxyz012345';
const quiet = { info() {}, warn() {} };

function fakeBreakline() {
  const state = { items: new Map(), orders: new Map(), keys: new Set(), down: false, collects: [] };
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url, { method = 'GET', body } = {}) => {
    if (state.down) throw new TypeError('fetch failed');
    const path = new URL(url).pathname;
    if (path === '/api/categories/') return json({ results: [{ id: 'c1', name: 'Épicerie' }], next: null });
    if (path === '/api/pos/items/') {
      return json({ results: [...state.items.values()].map(({ stock, ...i }) => ({ ...i, stock_quantity: stock })), next: null });
    }
    if (path === '/api/pos/stock-movements/' && method === 'POST') {
      const results = JSON.parse(body).movements.map((m) => {
        if (state.keys.has(m.key)) return { key: m.key, status: 'duplicate' };
        const item = state.items.get(m.item_id);
        if (!item) return { key: m.key, status: 'unknown_item' };
        state.keys.add(m.key);
        item.stock = Math.max(0, item.stock + m.delta);
        return { key: m.key, status: 'applied' };
      });
      return json({ results });
    }
    const m = /^\/api\/pos\/orders\/([A-Z0-9]+)\/(collect\/)?$/.exec(path);
    if (m) {
      const order = state.orders.get(m[1]);
      if (!order) return json({ detail: 'Commande introuvable.' }, 404);
      if (!m[2]) return json(order);
      if (order.status === 'completed') return json({ status: 'duplicate', order });
      const payload = JSON.parse(body);
      state.collects.push({ code: m[1], ...payload });
      const taken = new Map(payload.lines.map((l) => [l.item_id, l.quantity]));
      for (const l of order.lines) {
        const part = Math.min(l.quantity, taken.get(l.item_id) ?? 0);
        state.items.get(l.item_id).stock += order.status === 'cancelled' ? -part : l.quantity - part;
      }
      order.status = 'completed';
      return json({ status: 'collected', order });
    }
    return json({ detail: 'introuvable' }, 404);
  };
  const item = (fields) => {
    const full = { sku: null, barcode: null, pos_ref: null, image_url: null, category: 'c1', price: '5.00', stock: 0, ...fields };
    state.items.set(full.id, full);
    return full;
  };
  /** Commande déjà passée : son stock est réservé (retiré du stock disponible). */
  const order = (code, lines, status = 'confirmed') => {
    for (const l of lines) state.items.get(l.item_id).stock -= l.quantity;
    state.orders.set(code, {
      id: randomUUID(), code, status, customer: 'Awa Diop', slot: { date: '2030-01-06', start: '12:00', end: '12:30' },
      total: '0.00', lines: lines.map((l) => ({ name: state.items.get(l.item_id).name, unit_price: '4.50', ...l })),
    });
  };
  return { state, fetchImpl, item, order };
}

describe('Retrait d’une précommande BreakLine à la caisse', () => {
  let srv;
  let cashier;
  let bridge;
  let fake;
  let session;
  let water;
  before(async () => {
    srv = await startServer();
    cashier = await srv.login('responsable');
    fake = fakeBreakline();
    water = fake.item({ id: randomUUID(), name: 'Eau 1,5 L', stock: 10 });
    fake.order('K7M2QX', [{ item_id: water.id, quantity: 3 }]);   // 10 en rayon, 3 réservés : 7 disponibles
    bridge = createBreakline({ db: srv.db, url: 'https://bl.exemple.ma', apiKey: KEY, storeId: 'st_1', fetchImpl: fake.fetchImpl, log: quiet });
    session = sessionBody('st_1', 'reg_2', 'u_3');
    assert.equal((await cashier.post('/cash-sessions', session)).status, 201);
    await bridge.sync();
  });
  after(async () => {
    await bridge.idle();
    bridge.stop();
    await srv.close();
  });

  const localStock = (id) => (get(srv.db, "SELECT quantity FROM stock WHERE product_id = ? AND store_id = 'st_1'", id)?.quantity ?? 0) / 1000;
  const settle = async () => { await new Promise((ok) => setTimeout(ok, 600)); await bridge.idle(); };
  const fetchOrder = (code) => cashier.get(`/breakline/orders/${code}?store_id=st_1`);
  /** Vente du retrait telle que la caisse l'envoie : lignes de la commande (prix de la commande) + éventuels extras. */
  async function collect(order, extra = 0, taken = null) {
    const product = order.lines[0].product;
    const quantity = taken ?? order.lines[0].quantity;
    const lines = [line({ ...product, price_ttc: order.lines[0].unit_price_ttc }, quantity)];
    if (extra) lines.push(line(product, extra));
    const doc = sale({ session, cashier_id: 'u_3', lines });
    doc.breakline_order = {
      code: order.code,
      lines: order.lines.map((l) => ({ product_id: l.product.id, quantity: l.quantity, unit_price_ttc: l.unit_price_ttc })),
    };
    const res = await cashier.post('/sales', doc);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return doc;
  }

  test('la commande arrive prête à encaisser, au prix payé par le client', async () => {
    assert.equal(localStock(water.id), 7);
    const res = await fetchOrder('k7m2qx');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.code, 'K7M2QX');
    assert.equal(res.body.customer, 'Awa Diop');
    assert.equal(res.body.lines.length, 1);
    assert.equal(res.body.lines[0].product.id, water.id);
    assert.equal(res.body.lines[0].quantity, 3);
    assert.equal(res.body.lines[0].unit_price_ttc, 450);
    assert.equal((await fetchOrder('ZZZZZZ')).body.error.code, 'ORDER_NOT_FOUND');
    assert.equal((await fetchOrder('AB1')).body.error.code, 'INVALID_ORDER_CODE');
  });

  test('encaisser le retrait : le réservé n’est pas décompté, l’extra l’est, BreakLine termine la commande', async () => {
    const order = (await fetchOrder('K7M2QX')).body;
    const doc = await collect(order, 1);                       // 3 de la commande + 1 pris en plus
    assert.equal(localStock(water.id), 6);                       // seul l’extra sort du stock disponible
    assert.equal(get(srv.db, 'SELECT price_warning FROM sales WHERE id = ?', doc.id).price_warning, 0);
    await settle();
    assert.equal(fake.state.orders.get('K7M2QX').status, 'completed');
    assert.deepEqual(fake.state.collects.at(-1).lines, [{ item_id: water.id, quantity: 3 }]);
    // Montant encaissé pour la commande (contrat 0.14) : les 3 de la commande à 4,50 DH, pas l'extra.
    assert.equal(fake.state.collects.at(-1).amount, '13.50');
    assert.equal(fake.state.items.get(water.id).stock, 6);      // 10 − 3 remis au client − 1 extra
    assert.equal(bridge.status().pickups_pending, 0);
    await bridge.sync();
    assert.equal(localStock(water.id), 6);
  });

  test('une commande déjà encaissée ou terminée est refusée (pas de double encaissement)', async () => {
    const res = await fetchOrder('K7M2QX');
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'ORDER_ALREADY_COLLECTED');
    fake.order('DXNE22', [{ item_id: water.id, quantity: 1 }], 'completed');
    assert.equal((await fetchOrder('DXNE22')).body.error.code, 'ORDER_COMPLETED');
  });

  test('livraison en chambre (0.12) : frais de la commande et consigne du compte livreur', async () => {
    fake.order('DMVRY2', [{ item_id: water.id, quantity: 1 }]);
    Object.assign(fake.state.orders.get('DMVRY2'), {
      fulfillment: 'delivery', delivery_fee: '5.00', delivery: { building: 'Bâtiment A', room: '214', courier: 'Yassine' },
    });
    await bridge.sync();
    const res = await fetchOrder('DMVRY2');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.delivery_fee_ttc, 500);
    assert.match(res.body.warning, /Bâtiment A, ch. 214 par Yassine.*5.00 DH.*compte client du livreur/);
  });

  test('retrait partiel : ce que le client ne prend pas revient en vente des deux côtés', async () => {
    fake.order('PART22', [{ item_id: water.id, quantity: 2 }]);
    await bridge.sync();
    const before_ = localStock(water.id);
    const order = (await fetchOrder('PART22')).body;
    await collect(order, 0, 1);                                  // 2 commandés, 1 pris
    assert.equal(localStock(water.id), before_);                  // le pris était réservé
    await settle();
    assert.equal(fake.state.collects.at(-1).amount, '4.50');      // une seule bouteille encaissée
    await bridge.sync();
    assert.equal(localStock(water.id), before_ + 1);              // le non pris est de nouveau disponible
    assert.equal(fake.state.items.get(water.id).stock, before_ + 1);
  });

  test('BreakLine coupé au moment du retrait : la vente passe, la commande est terminée au retour', async () => {
    fake.order('FFX222', [{ item_id: water.id, quantity: 1 }]);
    await bridge.sync();
    const order = (await fetchOrder('FFX222')).body;
    fake.state.down = true;
    await collect(order);
    await settle();
    assert.equal(bridge.status().pickups_pending, 1);
    assert.equal(fake.state.orders.get('FFX222').status, 'confirmed');
    fake.state.down = false;
    await bridge.sync();
    assert.equal(bridge.status().pickups_pending, 0);
    assert.equal(fake.state.orders.get('FFX222').status, 'completed');
  });
});
