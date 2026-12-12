// Comptes : demande de compte approuvée par un administrateur, mot de passe oublié avec le code d'un responsable,
// changement de son mot de passe. Une caisse tient de l'argent : personne ne s'ouvre seul un accès.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { passwordProblem } from '../src/security.js';
import { startServer } from './helpers.js';

let srv;
let admin;
let manager;
before(async () => {
  srv = await startServer();
  admin = await srv.login('admin');
  manager = await srv.login('responsable');
});
after(() => srv.close());

const login = (username, password) => srv.call('POST', '/auth/login', { body: { username, password } });

describe('règles du mot de passe', () => {
  test('8 caractères, pas courant, pas l’identifiant', () => {
    assert.match(passwordProblem('court'), /8 caractères/);
    assert.match(passwordProblem('azertyuiop'), /facile/);
    assert.match(passwordProblem('aaaaaaaaaa'), /facile/);
    assert.match(passwordProblem('yassine2026', 'yassine'), /identifiant/);
    assert.equal(passwordProblem('Thé-à-la-menthe7', 'yassine'), null);
  });
});

describe('demande de compte', () => {
  test('demande : compte inactif, connexion refusée, visible par l’administrateur seulement', async () => {
    const res = await srv.call('POST', '/auth/register', { body: { name: 'Yassine Amrani', username: 'yassine', password: 'Thé-à-la-menthe7' } });
    assert.equal(res.status, 201);
    assert.equal(res.body.status, 'pending');
    assert.equal((await login('yassine', 'Thé-à-la-menthe7')).status, 401);
    const pending = (await admin.get('/admin/users')).body.find((u) => u.username === 'yassine');
    assert.deepEqual([pending.pending, pending.active, pending.store_ids], [true, false, []]);
    assert.ok(!(await manager.get('/admin/users')).body.some((u) => u.username === 'yassine'));
    // Compteur du menu (0.28) : la demande attend l'administrateur, le responsable ne la voit pas.
    assert.equal((await admin.get('/admin/counters')).body.account_requests, 1);
    assert.equal((await manager.get('/admin/counters')).body.account_requests, 0);
  });

  test('identifiant pris, mot de passe faible ou identifiant invalide : refusés', async () => {
    const reg = (body) => srv.call('POST', '/auth/register', { body: { name: 'X Y', ...body } });
    assert.equal((await reg({ username: 'yassine', password: 'Autre-mot-2026' })).status, 409);
    assert.equal((await reg({ username: 'karim', password: '12345678' })).body.error.code, 'WEAK_PASSWORD');
    assert.equal((await reg({ username: 'k a', password: 'Autre-mot-2026' })).body.error.code, 'INVALID_USERNAME');
  });

  test('approuvée par l’administrateur (rôle, magasin) : la connexion marche ; un responsable ne peut pas approuver', async () => {
    const id = (await admin.get('/admin/users')).body.find((u) => u.username === 'yassine').id;
    assert.equal((await manager.post(`/admin/users/${id}/approve`, { role: 'cashier', store_ids: ['st_1'] })).status, 403);
    assert.equal((await admin.post(`/admin/users/${id}/approve`, { role: 'cashier', store_ids: [] })).status, 422);
    const ok = await admin.post(`/admin/users/${id}/approve`, { role: 'cashier', store_ids: ['st_1'] });
    assert.equal(ok.status, 200);
    assert.deepEqual([ok.body.active, ok.body.pending, ok.body.store_ids], [true, false, ['st_1']]);
    assert.equal((await login('yassine', 'Thé-à-la-menthe7')).status, 200);
    assert.equal((await admin.del(`/admin/users/${id}`)).status, 409); // un vrai compte se désactive, ne se supprime pas
  });

  test('demande refusée : supprimée', async () => {
    await srv.call('POST', '/auth/register', { body: { name: 'Inconnu', username: 'inconnu', password: 'Rien-a-voir-99' } });
    const id = (await admin.get('/admin/users')).body.find((u) => u.username === 'inconnu').id;
    assert.equal((await admin.del(`/admin/users/${id}`)).status, 204);
    assert.ok(!(await admin.get('/admin/users')).body.some((u) => u.username === 'inconnu'));
  });
});

describe('mot de passe oublié et changement de mot de passe', () => {
  const caissierId = async () => (await admin.get('/admin/users')).body.find((u) => u.username === 'yassine').id;

  test('code du responsable : nouveau mot de passe, anciennes connexions coupées, code à usage unique', async () => {
    const session = (await login('yassine', 'Thé-à-la-menthe7')).body.token;
    const { body } = await manager.post(`/admin/users/${await caissierId()}/reset-code`);
    assert.match(body.code, /^\d{6}$/);
    const reset = (code, password = 'Nouveau-depart-26') => srv.call('POST', '/auth/reset-password', { body: { username: 'yassine', code, password } });
    assert.equal((await reset(body.code, 'court')).body.error.code, 'WEAK_PASSWORD');
    assert.equal((await reset(body.code)).status, 200);
    assert.equal((await reset(body.code)).status, 400); // déjà utilisé
    assert.equal((await srv.call('GET', '/categories', { token: session })).status, 401);
    assert.equal((await login('yassine', 'Nouveau-depart-26')).status, 200);
  });

  test('5 mauvais codes : le code ne marche plus ; un responsable ne donne pas de code à un admin', async () => {
    const { body } = await admin.post(`/admin/users/${await caissierId()}/reset-code`);
    const wrong = body.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) {
      await srv.call('POST', '/auth/reset-password', { body: { username: 'yassine', code: wrong, password: 'Encore-autre-27' } });
    }
    const late = await srv.call('POST', '/auth/reset-password', { body: { username: 'yassine', code: body.code, password: 'Encore-autre-27' } });
    assert.equal(late.status, 400);
    const adminId = (await admin.get('/admin/users')).body.find((u) => u.role === 'admin').id;
    assert.equal((await manager.post(`/admin/users/${adminId}/reset-code`)).status, 403);
  });

  test('changer son mot de passe : l’actuel est vérifié', async () => {
    const token = (await login('yassine', 'Nouveau-depart-26')).body.token;
    const change = (body) => srv.call('POST', '/auth/password', { token, body });
    assert.equal((await change({ current_password: 'faux-faux-faux', new_password: 'Bien-mieux-28' })).body.error.code, 'BAD_PASSWORD');
    assert.equal((await change({ current_password: 'Nouveau-depart-26', new_password: 'Bien-mieux-28' })).status, 200);
    assert.equal((await login('yassine', 'Bien-mieux-28')).status, 200);
  });
});
