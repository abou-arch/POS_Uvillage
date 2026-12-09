// Caisses occupées : une session oubliée depuis longtemps doit rester visible (et clôturable) au back-office.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { sessionBody, startServer } from './helpers.js';

let srv;
let manager;
before(async () => {
  srv = await startServer();
  manager = await srv.login('responsable');
});
after(() => srv.close());

test('session ouverte il y a 45 jours : listée avec « Ouvertes », hors période sinon, puis clôturée depuis le back-office', async () => {
  const old = { ...sessionBody('st_1', 'reg_2', 'u_3'), opened_at: new Date(Date.now() - 45 * 86_400_000).toISOString() };
  assert.equal((await manager.post('/cash-sessions', old)).status, 201);
  const open = (await manager.get('/admin/cash-sessions?status=open')).body;
  assert.ok(open.some((s) => s.id === old.id && s.register_id === 'reg_2'));
  const lastMonth = (await manager.get('/admin/cash-sessions')).body;
  assert.ok(!lastMonth.some((s) => s.id === old.id)); // la liste par période (30 jours) ne la montre pas
  assert.equal((await manager.post(`/admin/cash-sessions/${old.id}/force-close`, { note: 'Caisse oubliée' })).status, 200);
  assert.ok(!(await manager.get('/admin/cash-sessions?status=open')).body.some((s) => s.id === old.id));
  assert.equal((await manager.get('/cash-sessions/current?register_id=reg_2')).body.session, null); // la caisse est libre
});
