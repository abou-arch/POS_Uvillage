// Article épuisé pour l'instant (contrat 0.37) : pain du jour, retour automatique après la durée du magasin.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ensureMirrorSchema, mirrorBatch } from '../src/breaklineMirror.js';
import { activeUntil, soldOutMinutesField, soldOutMinutesOf } from '../src/soldOut.js';
import { startServer } from './helpers.js';

let srv;
let admin;
let cashier;
let bread;
let tracked;
before(async () => {
  srv = await startServer();
  admin = await srv.login('admin');
  cashier = await srv.login('caissier');
  bread = srv.db.prepare('SELECT id FROM products WHERE active = 1 ORDER BY id LIMIT 1').get().id;
  tracked = srv.db.prepare('SELECT id FROM products WHERE active = 1 AND id <> ? ORDER BY id LIMIT 1').get(bread).id;
  srv.db.prepare('UPDATE products SET stock_tracked = 0 WHERE id = ?').run(bread);
  srv.db.prepare('UPDATE products SET stock_tracked = 1 WHERE id = ?').run(tracked);
});
after(() => srv.close());

const soldOut = (who, id, sold_out, store_id = 'st_2') => who.put(`/products/${id}/sold-out`, { store_id, sold_out });
const productIn = async (who, id, store = 'st_2') => (await who.get(`/products?store_id=${store}`)).body.find((p) => p.id === id);

test('règles : durée lue, durée reçue, heure encore à venir', () => {
  assert.equal(soldOutMinutesOf({ sold_out_minutes: 30 }), 30);
  assert.equal(soldOutMinutesOf({ sold_out_minutes: 1 }), 20);
  assert.equal(soldOutMinutesOf({}), 20);
  assert.equal(soldOutMinutesField(5), 5);
  assert.equal(soldOutMinutesField(240), 240);
  for (const bad of [4, 241, 10.5, '20', null]) assert.equal(soldOutMinutesField(bad), null);
  const now = Date.parse('2026-12-14T10:00:00Z');
  assert.equal(activeUntil('2026-12-14T10:20:00Z', now), '2026-12-14T10:20:00Z');
  assert.equal(activeUntil('2026-12-14T09:59:00Z', now), null);
  assert.equal(activeUntil(null, now), null);
  assert.equal(activeUntil('n’importe quoi', now), null);
});

test('un caissier signale le pain épuisé : 20 min, les caisses le reçoivent, un nouveau toucher prolonge', async () => {
  assert.equal((await productIn(cashier, bread)).sold_out_until, null);
  const since = new Date(Date.now() - 1000).toISOString();
  const t0 = Date.now();
  const res = await soldOut(cashier, bread, true);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const until = Date.parse(res.body.sold_out_until);
  assert.ok(Math.abs(until - (t0 + 20 * 60_000)) < 5000, 'retour dans 20 minutes');
  const changed = (await cashier.get(`/products?store_id=st_2&updated_since=${encodeURIComponent(since)}`)).body;
  assert.ok(changed.find((p) => p.id === bread)?.sold_out_until, 'changement envoyé aux caisses');
  // Dans ce magasin seulement.
  assert.equal((await productIn(admin, bread, 'st_1')).sold_out_until, null);

  // Heure déjà passée : l'article est revenu tout seul.
  srv.db.prepare("UPDATE product_sold_out SET until = '2020-01-01T00:00:00.000Z' WHERE product_id = ?").run(bread);
  assert.equal((await productIn(cashier, bread)).sold_out_until, null);
  // Nouveau toucher : de nouveau 20 min à partir de maintenant.
  assert.ok(Date.parse((await soldOut(cashier, bread, true)).body.sold_out_until) > Date.now() + 19 * 60_000);

  const back = await soldOut(cashier, bread, false);
  assert.equal(back.status, 200);
  assert.equal(back.body.sold_out_until, null);
});

test('refus : article compté, données invalides, article inconnu', async () => {
  assert.equal((await soldOut(cashier, tracked, true)).status, 422);
  assert.equal((await cashier.put(`/products/${bread}/sold-out`, { store_id: 'st_2', sold_out: 'oui' })).status, 400);
  assert.equal((await cashier.put(`/products/${bread}/sold-out`, { sold_out: true })).status, 400);
  assert.equal((await soldOut(cashier, 'p_inconnu', true)).status, 404);
});

test('durée réglée par l’administrateur, relue par les caisses', async () => {
  assert.equal((await cashier.get('/stores/st_2/settings')).body.sold_out_minutes, 20);
  assert.equal((await admin.put('/admin/stores/st_2/sold-out', { minutes: 3 })).status, 400);
  assert.equal((await cashier.put('/admin/stores/st_2/sold-out', { minutes: 30 })).status, 403);
  const ok = await admin.put('/admin/stores/st_2/sold-out', { minutes: 30 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.sold_out_minutes, 30);
  assert.equal((await cashier.get('/stores/st_2/settings')).body.sold_out_minutes, 30);
  const t0 = Date.now();
  const until = Date.parse((await soldOut(cashier, bread, true)).body.sold_out_until);
  assert.ok(Math.abs(until - (t0 + 30 * 60_000)) < 5000);
  await soldOut(cashier, bread, false);
});

test('BreakLine reçoit l’heure de retour par le miroir', async () => {
  ensureMirrorSchema(srv.db);
  await soldOut(admin, bread, true, 'st_1');
  const row = mirrorBatch(srv.db, 'st_1').body.products.find((p) => p.pos_ref === bread);
  assert.ok(row?.sold_out_until, JSON.stringify(row));
  await soldOut(admin, bread, false, 'st_1');
  const again = mirrorBatch(srv.db, 'st_1').body.products.find((p) => p.pos_ref === bread);
  assert.equal(again.sold_out_until, null);
});
