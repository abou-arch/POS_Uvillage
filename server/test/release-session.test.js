// Contrat 0.15 : la déconnexion libère la session de caisse ; un autre poste la reprend avec les attendus du serveur.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { line, P1, sale, sessionBody, startServer } from './helpers.js';

let srv;
let cashier;
before(async () => {
  srv = await startServer();
  cashier = await srv.login('responsable'); // rattaché au magasin de test st_1
});
after(() => srv.close());

test('libérée à la déconnexion, reprise par un seul poste avec les attendus de la session', async () => {
  const session = sessionBody('st_1', 'reg_2', 'u_1', 20000);
  assert.equal((await cashier.post('/cash-sessions', session)).status, 201);
  assert.equal((await cashier.get('/cash-sessions/current?register_id=reg_2')).body.session.released_at, null);
  assert.equal((await cashier.post('/sales', sale({ session, lines: [line(P1, 2)] }))).status, 201);

  // Tenue par son poste : personne ne la reprend.
  assert.equal((await cashier.post(`/cash-sessions/${session.id}/claim`)).body.error.code, 'SESSION_HELD');

  const released = await cashier.post(`/cash-sessions/${session.id}/release`);
  assert.equal(released.status, 200);
  assert.equal(released.body.status, 'released');
  assert.equal((await cashier.post(`/cash-sessions/${session.id}/release`)).body.status, 'duplicate');
  const current = (await cashier.get('/cash-sessions/current?register_id=reg_2')).body.session;
  assert.equal(current.status, 'open'); // toujours ouverte
  assert.equal(current.released_at, released.body.released_at);

  const claimed = await cashier.post(`/cash-sessions/${session.id}/claim`);
  assert.equal(claimed.status, 200);
  assert.equal(claimed.body.session.released_at, null);
  assert.deepEqual(claimed.body.expected, { cash: 20300, card: 0, mobile: 0, qr: 0 });
  // Le second poste arrive trop tard.
  assert.equal((await cashier.post(`/cash-sessions/${session.id}/claim`)).status, 409);
  assert.equal((await cashier.get('/cash-sessions/current?register_id=reg_2')).body.session.released_at, null);
});

test('session inconnue ou clôturée : ni libérée ni reprise', async () => {
  assert.equal((await cashier.post(`/cash-sessions/${randomUUID()}/release`)).status, 404);
  assert.equal((await cashier.post(`/cash-sessions/${randomUUID()}/claim`)).status, 404);
  const session = sessionBody('st_1', 'reg_1', 'u_1', 0);
  assert.equal((await cashier.post('/cash-sessions', session)).status, 201);
  const counts = ['cash', 'card', 'mobile', 'qr'].map((method) => ({ method, expected: 0, counted: 0, difference: 0 }));
  const close = { closed_by: 'u_1', approved_by: null, closed_at: new Date().toISOString(), counts, cash_count: null, closing_note: null };
  assert.equal((await cashier.post(`/cash-sessions/${session.id}/close`, close)).status, 200);
  assert.equal((await cashier.post(`/cash-sessions/${session.id}/release`)).body.error.code, 'SESSION_CLOSED');
  assert.equal((await cashier.post(`/cash-sessions/${session.id}/claim`)).body.error.code, 'SESSION_CLOSED');
});
