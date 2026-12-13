// Fonctionnalités allumées ou éteintes par magasin (contrat 0.36).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { FEATURES, featuresChange, featuresOf } from '../src/features.js';
import { startServer } from './helpers.js';

let srv;
let admin;
let manager;
let cashier;
before(async () => {
  srv = await startServer();
  admin = await srv.login('admin');
  manager = await srv.login('responsable');
  cashier = await srv.login('caissier');
});
after(() => srv.close());

test('tout allumé par défaut ; JSON abîmé ou clé absente : allumée', () => {
  const all = Object.fromEntries(FEATURES.map((k) => [k, true]));
  assert.deepEqual(featuresOf({ features: null }), all);
  assert.deepEqual(featuresOf({ features: '{abîmé' }), all);
  assert.deepEqual(featuresOf({ features: '{"credit":false}' }), { ...all, credit: false });
  assert.equal(featuresChange({ inconnue: true }, all), null);
  assert.equal(featuresChange({ credit: 'non' }, all), null);
  assert.equal(featuresChange({}, all), null);
  assert.deepEqual(featuresChange({ qr: false }, all), { ...all, qr: false });
});

test('l’administrateur éteint une fonctionnalité ; la caisse le lit à sa synchro', async () => {
  assert.equal((await cashier.get('/stores/st_2/settings')).body.features.credit, true);
  assert.equal((await manager.put('/admin/stores/st_2/features', { credit: false })).status, 403);
  assert.equal((await admin.put('/admin/stores/st_2/features', { credit: 'non' })).status, 400);
  assert.equal((await admin.put('/admin/stores/st_x/features', { credit: false })).status, 404);

  const res = await admin.put('/admin/stores/st_2/features', { credit: false, qr: false });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.features.credit, false);
  assert.equal(res.body.features.breakline, true);
  const seen = (await cashier.get('/stores/st_2/settings')).body.features;
  assert.equal(seen.credit, false);
  assert.equal(seen.qr, false);

  await admin.put('/admin/stores/st_2/features', { credit: true });
  const back = (await cashier.get('/stores/st_2/settings')).body.features;
  assert.equal(back.credit, true);
  assert.equal(back.qr, false); // les autres restent comme elles étaient
});
