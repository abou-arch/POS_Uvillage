// Impression automatique du ticket (contrat 0.25) : réglage par magasin, par l'administrateur, relu par les caisses.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DEFAULT_PRINT_THRESHOLD, printingFields, printingOf } from '../src/printing.js';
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

test('par défaut : à partir de 50 DH, preuves toujours imprimées', async () => {
  const settings = (await cashier.get('/stores/st_2/settings')).body;
  assert.deepEqual(settings.printing, { mode: 'threshold', threshold: DEFAULT_PRINT_THRESHOLD, documents: true });
  assert.equal(DEFAULT_PRINT_THRESHOLD, 5000);
});

test('l’administrateur change le réglage ; la caisse le reçoit à sa synchro', async () => {
  const res = await admin.put('/admin/stores/st_2/printing', { threshold: 10000 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.printing, { mode: 'threshold', threshold: 10000, documents: true }); // le reste ne bouge pas
  await admin.put('/admin/stores/st_2/printing', { mode: 'never', documents: false });
  assert.deepEqual((await cashier.get('/stores/st_2/settings')).body.printing, { mode: 'never', threshold: 10000, documents: false });
  // Le réglage d'un magasin ne touche pas les autres.
  assert.equal((await admin.get('/admin/stores')).body.find((s) => s.id === 'st_1').printing.mode, 'threshold');
  await admin.put('/admin/stores/st_2/printing', { mode: 'threshold', threshold: 5000, documents: true });
});

test('valeurs invalides et droits', async () => {
  for (const body of [{ mode: 'parfois' }, { threshold: -1 }, { threshold: 12.5 }, { threshold: '5000' }, { documents: 'oui' }]) {
    assert.equal((await admin.put('/admin/stores/st_2/printing', body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await admin.put('/admin/stores/st_x/printing', { mode: 'always' })).status, 404);
  assert.equal((await manager.put('/admin/stores/st_2/printing', { mode: 'always' })).status, 403);
  assert.equal((await cashier.put('/admin/stores/st_2/printing', { mode: 'always' })).status, 403);
});

test('lecture tolérante d’une ligne ancienne ou abîmée', () => {
  assert.deepEqual(printingOf({}), { mode: 'threshold', threshold: 5000, documents: true });
  assert.deepEqual(printingOf({ receipt_print_mode: 'always', receipt_print_threshold: 0, print_documents: 0 }),
    { mode: 'always', threshold: 0, documents: false });
  assert.deepEqual(printingFields({ mode: 'always' }, printingOf({})), { mode: 'always', threshold: 5000, documents: true });
});
