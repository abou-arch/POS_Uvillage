// Donner un droit depuis la caisse (contrat 0.21) : « Laisser [Prénom] le faire seul à l'avenir ».
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { can } from '../src/permissions.js';
import { startServer } from './helpers.js';

let srv;
let admin;
let cashier;
let manager;
const ADMIN_PIN = '135790';
const MANAGER_PIN = '246810';
const ask = (body) => cashier.post('/permission-requests', { id: randomUUID(), store_id: 'st_2', code: 'sale.refund', ...body });
const levelOf = (code) => can(srv.db, srv.db.prepare('SELECT * FROM users WHERE id = ?').get('u_2'), code, { storeId: 'st_2' }).level;
const reset = () => admin.put('/admin/users/u_2/permissions', { exceptions: [] });

before(async () => {
  srv = await startServer();
  admin = await srv.login('admin');
  cashier = await srv.login('caissier');
  manager = await srv.login('responsable');
});
after(() => srv.close());

describe('POST /api/permission-requests (0.21)', () => {
  test('PIN de l’administrateur : droit donné tout de suite pour ce magasin, limites gardées', async () => {
    await admin.put('/admin/users/u_2/permissions', { exceptions: [{ code: 'sale.refund', level: 'approval', limits: { max_amount: 5000 } }] });
    assert.equal(levelOf('sale.refund'), 'approval');
    const res = await ask({ approver_id: 'u_1', pin: ADMIN_PIN });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.status, 'granted');
    assert.equal(levelOf('sale.refund'), 'allow');
    const row = srv.db.prepare("SELECT level, limits FROM user_permissions WHERE user_id = 'u_2' AND code = 'sale.refund' AND store_id = 'st_2'").get();
    assert.deepEqual(JSON.parse(row.limits), { max_amount: 5000 });
    // La caisse le reçoit à sa synchro (réglages du magasin).
    const settings = await cashier.get('/stores/st_2/settings');
    assert.equal(settings.body.permissions['sale.refund'].level, 'allow');
    // Déjà permis : rien à demander.
    assert.equal((await ask({ approver_id: 'u_1', pin: ADMIN_PIN })).body.error.code, 'ALREADY_ALLOWED');
    // Renvoyée (réponse perdue) : la même demande.
    const again = await cashier.post('/permission-requests', { id: res.body.id, store_id: 'st_2', code: 'sale.refund', approver_id: 'u_1', pin: ADMIN_PIN });
    assert.equal(again.body.duplicate, true);
    await reset();
  });

  test('PIN d’un responsable : demande à l’administrateur, acceptée en un clic au back-office', async () => {
    const first = await ask({ code: 'cash.movement', approver_id: 'u_3', pin: MANAGER_PIN });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.status, 'pending');
    assert.equal(levelOf('cash.movement'), 'approval');
    // Même droit redemandé : la même demande, pas une seconde ligne.
    const second = await ask({ code: 'cash.movement', approver_id: 'u_3', pin: MANAGER_PIN });
    assert.equal(second.body.id, first.body.id);
    const dash = await admin.get('/admin/dashboard');
    assert.equal(dash.body.warnings.permission_requests, 1);
    const list = await admin.get('/admin/permission-requests');
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].user_name, 'Caissier 1');
    assert.equal(list.body[0].requested_by_name, 'Responsable');
    // Le responsable ne décide pas lui-même.
    assert.equal((await manager.post(`/admin/permission-requests/${first.body.id}/accept`, {})).status, 403);
    const ok = await admin.post(`/admin/permission-requests/${first.body.id}/accept`, {});
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.status, 'granted');
    assert.equal(levelOf('cash.movement'), 'allow');
    assert.equal((await admin.post(`/admin/permission-requests/${first.body.id}/refuse`, {})).body.error.code, 'ALREADY_DECIDED');
    await reset();
  });

  test('refusée : rien ne change', async () => {
    const req = await ask({ code: 'sale.cancel', approver_id: 'u_3', pin: MANAGER_PIN });
    const no = await admin.post(`/admin/permission-requests/${req.body.id}/refuse`, {});
    assert.equal(no.body.status, 'refused');
    assert.equal(levelOf('sale.cancel'), 'approval');
    assert.equal((await admin.get('/admin/permission-requests')).body.length, 0);
  });

  test('PIN revérifié par le serveur : faux refusé, 3 faux de suite bloquent une minute', async () => {
    const wrong = await ask({ code: 'sale.delete_held', approver_id: 'u_3', pin: '000000' });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.body.error.code, 'PIN_INVALID');
    await ask({ code: 'sale.delete_held', approver_id: 'u_3', pin: '000001' });
    await ask({ code: 'sale.delete_held', approver_id: 'u_3', pin: '000002' });
    const locked = await ask({ code: 'sale.delete_held', approver_id: 'u_3', pin: MANAGER_PIN });
    assert.equal(locked.status, 429);
    assert.equal(levelOf('sale.delete_held'), 'approval');
  });

  test('refusé : droit non donnable depuis la caisse, soi-même comme responsable, caissier comme responsable', async () => {
    assert.equal((await ask({ code: 'backoffice.access', approver_id: 'u_1', pin: ADMIN_PIN })).status, 400);
    assert.equal((await ask({ code: 'approval.grant', approver_id: 'u_1', pin: ADMIN_PIN })).status, 400);
    assert.equal((await ask({ code: 'sale.discount', approver_id: 'u_2', pin: '123456' })).status, 403);
    assert.equal((await manager.post('/permission-requests', { id: randomUUID(), store_id: 'st_2', code: 'sale.discount', approver_id: 'u_3', pin: MANAGER_PIN })).status, 409);
  });
});
