// Permissions configurables (src/permissions.js) : les rôles système reproduisent exactement les règles d'avant, les
// exceptions par personne et par magasin passent avant le rôle, la migration se relance sans rien abîmer, les routes
// d'administration sont réservées à l'administrateur et validées strictement.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { openDb } from '../src/db.js';
import { can, CATALOG, permissionsOf, POS_WHERE, SYSTEM_ROLES } from '../src/permissions.js';
import { line, P1, P6, sale, sessionBody, startServer } from './helpers.js';

let srv;
let admin;
let manager;
let cashier;
let otherStore;
before(async () => {
  srv = await startServer();
  admin = await srv.login('admin');
  manager = await srv.login('responsable');
  cashier = await srv.login('caissier');
  // Magasin auquel ni le responsable ni le caissier ne sont rattachés.
  otherStore = (await admin.post('/admin/stores', { name: 'Autre magasin', closing_difference_threshold: 2000 })).body.id;
});
after(() => srv.close());

const setExceptions = (userId, exceptions) => admin.put(`/admin/users/${userId}/permissions`, { exceptions });

describe('rôles système : mêmes droits qu’avant', () => {
  test('caissier : 403 partout au back-office, photos comprises', async () => {
    for (const path of ['/admin/me', '/admin/dashboard', '/admin/products', '/admin/sales', '/admin/users', '/admin/stores',
      '/admin/settings', '/admin/permissions/catalog', '/admin/test-reset', '/admin/inventories', '/admin/breakline/status']) {
      const res = await cashier.get(path);
      assert.equal(res.status, 403, path);
      assert.equal(res.body.error.message, 'Back-office réservé aux responsables', path);
    }
    assert.equal((await cashier.del('/admin/products/p_1/photo')).status, 403);
  });

  test('responsable : back-office ouvert, sauf utilisateurs, réglages, magasins, remise à zéro et permissions', async () => {
    for (const path of ['/admin/me', '/admin/dashboard', '/admin/products', '/admin/sales', '/admin/stock-moves', '/admin/inventories',
      '/admin/customers', '/admin/suppliers', '/admin/receptions', '/admin/out-of-stock', '/admin/breakline/status', '/admin/settings']) {
      assert.equal((await manager.get(path)).status, 200, path);
    }
    const refused = [
      ['post', '/admin/users', { username: 'x1x', name: 'X', role: 'cashier', password: 'Bonjour2026!', store_ids: ['st_2'] }],
      ['put', '/admin/users/u_2', { name: 'Autre' }],
      ['post', '/admin/users/u_2/approve', { role: 'cashier', store_ids: ['st_2'] }],
      ['del', '/admin/users/u_2'],
      ['put', '/admin/settings', { timezone: 'UTC' }],
      ['post', '/admin/stores', { name: 'Nouveau' }],
      ['put', '/admin/stores/st_2', { name: 'Renommé' }],
      ['post', '/admin/stores/st_2/registers', { name: 'Caisse 9' }],
      ['put', '/admin/registers/reg_1', { name: 'Caisse X' }],
      ['put', '/admin/stores/st_2/barcode-rules', { rules: [] }],
      ['get', '/admin/test-reset'],
      ['post', '/admin/test-reset', { confirm: 'EFFACER' }],
      ['get', '/admin/permissions/catalog'],
      ['get', '/admin/roles'],
      ['put', '/admin/roles/cashier/permissions', { permissions: { 'stock.adjust': { level: 'allow' } } }],
      ['get', '/admin/users/u_2/permissions'],
      ['put', '/admin/users/u_2/permissions', { exceptions: [] }],
    ];
    for (const [method, path, body] of refused) {
      const res = await manager[method](path, body);
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(res.body.error.message, 'Réservé à l’administrateur', `${method} ${path}`);
    }
  });

  test('responsable limité à ses magasins ; administrateur partout', async () => {
    assert.equal((await manager.get(`/admin/sales?store_id=${otherStore}`)).status, 403);
    assert.equal((await manager.put(`/admin/stores/${otherStore}/stock-policy`, { allow_out_of_stock: true })).status, 403);
    assert.equal((await manager.get(`/stores/${otherStore}/approvers`)).status, 403);
    assert.ok(!(await manager.get('/admin/stores')).body.some((s) => s.id === otherStore));
    assert.ok((await admin.get('/admin/stores')).body.some((s) => s.id === otherStore));
    assert.equal((await admin.get(`/admin/sales?store_id=${otherStore}`)).status, 200);
    assert.equal((await manager.put('/admin/stores/st_2/stock-policy', { allow_out_of_stock: false })).status, 200);
  });

  test('code de mot de passe oublié : responsable pour ses caissiers seulement', async () => {
    assert.equal((await manager.post('/admin/users/u_2/reset-code')).status, 200);
    assert.equal((await manager.post('/admin/users/u_1/reset-code')).status, 403);
    assert.equal((await cashier.post('/admin/users/u_2/reset-code')).status, 403);
  });

  test('responsables qui autorisent (§11) : admin et responsables du magasin avec un PIN', async () => {
    const ids = (await cashier.get('/stores/st_2/approvers')).body.approvers.map((a) => a.user_id).sort();
    assert.deepEqual(ids, ['u_1', 'u_3']);
    const elsewhere = (await admin.get(`/stores/${otherStore}/approvers`)).body.approvers.map((a) => a.user_id);
    assert.deepEqual(elsewhere, ['u_1']);
  });

  test('client spécial : refusé au caissier, permis au responsable', async () => {
    const res = await cashier.post('/customers', { name: 'Prof. Spécial', discount_percent: 10 });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.message, 'Seul un responsable crée un client spécial');
    assert.equal((await cashier.post('/customers', { name: 'Client normal' })).status, 201);
    assert.equal((await manager.post('/customers', { name: 'Prof. Spécial', discount_percent: 10 })).status, 201);
  });

  test('table des rôles système = catalogue : admin tout ; responsable sans les codes réservés ; caissier la caisse', () => {
    for (const role of ['admin', 'manager', 'cashier']) {
      const p = permissionsOf(srv.db, { id: 'x', role });
      assert.equal(Object.keys(p).length, CATALOG.length);
    }
    const m = permissionsOf(srv.db, { id: 'x', role: 'manager' });
    const denied = Object.entries(m).filter(([, v]) => v.level !== 'allow').map(([k]) => k).sort();
    assert.deepEqual(denied, ['backoffice.permissions', 'backoffice.settings', 'backoffice.test_reset', 'backoffice.users', 'sale.out_of_stock', 'store.all']);
    const c = permissionsOf(srv.db, { id: 'x', role: 'cashier' });
    const approval = Object.entries(c).filter(([, v]) => v.level === 'approval').map(([k]) => k).sort();
    assert.deepEqual(approval, ['cash.close_gap', 'cash.movement', 'sale.cancel', 'sale.delete_held', 'sale.discount', 'sale.refund']);
    assert.equal(c['backoffice.access'].level, 'deny');
    assert.equal(c['stock.reception'].level, 'allow');
    assert.ok(Object.values(permissionsOf(srv.db, { id: 'x', role: 'admin' })).every((v) => v.level === 'allow'));
  });
});

describe('exposition des permissions (ajout seulement)', () => {
  test('connexion : permissions et permission_overrides en plus des champs d’avant', async () => {
    const res = await srv.call('POST', '/auth/login', { body: { username: 'caissier', password: 'caissier' } });
    assert.deepEqual(Object.keys(res.body).sort(), ['permissions', 'stores', 'token', 'user']);
    assert.deepEqual(res.body.user, { id: 'u_2', name: 'Caissier 1', role: 'cashier' });
    assert.deepEqual(res.body.permissions['sale.cancel'], { level: 'approval', limits: {} });
    assert.deepEqual(res.body.stores[0].permission_overrides, {});
    assert.ok('cashier_max_discount_percent' in res.body.stores[0] && 'registers' in res.body.stores[0]);
  });

  test('GET /api/admin/me : permissions', async () => {
    const me = (await manager.get('/admin/me')).body;
    assert.equal(me.permissions['backoffice.users'].level, 'deny');
    assert.equal(me.permissions['catalog.edit'].level, 'allow');
  });
});

describe('exceptions par personne et par magasin', () => {
  test('précédence : personne + magasin > personne > rôle', () => {
    const db = srv.db;
    const user = { id: 'u_2', role: 'cashier' };
    assert.equal(can(db, user, 'stock.adjust', { storeId: 'st_2' }).level, 'deny'); // rôle
    db.prepare(`INSERT INTO user_permissions (user_id, store_id, code, level, limits) VALUES ('u_2', NULL, 'stock.adjust', 'approval', '{"max_quantity":5}')`).run();
    assert.deepEqual(can(db, user, 'stock.adjust', { storeId: 'st_2' }), { level: 'approval', limits: { max_quantity: 5 } });
    assert.equal(can(db, user, 'stock.adjust').level, 'approval');
    db.prepare(`INSERT INTO user_permissions (user_id, store_id, code, level, limits) VALUES ('u_2', 'st_2', 'stock.adjust', 'allow_review', NULL)`).run();
    assert.equal(can(db, user, 'stock.adjust', { storeId: 'st_2' }).level, 'allow_review');
    assert.equal(can(db, user, 'stock.adjust', { storeId: 'st_1' }).level, 'approval'); // autre magasin : exception sans magasin
    assert.equal(can(db, user, 'stock.adjust').level, 'approval');
    // Un autre caissier garde le rôle.
    assert.equal(can(db, { id: 'u_autre', role: 'cashier' }, 'stock.adjust').level, 'deny');
    db.prepare(`DELETE FROM user_permissions WHERE user_id = 'u_2'`).run();
  });

  test('non délégable : jamais accordé hors administrateur, même écrit en base', () => {
    const db = srv.db;
    db.prepare(`INSERT INTO user_permissions (user_id, store_id, code, level) VALUES ('u_3', NULL, 'backoffice.users', 'allow')`).run();
    assert.equal(can(db, { id: 'u_3', role: 'manager' }, 'backoffice.users').level, 'deny');
    db.prepare(`DELETE FROM user_permissions WHERE user_id = 'u_3'`).run();
  });

  test('par l’API : un caissier reçoit le stock du back-office, dans un magasin seulement', async () => {
    const res = await setExceptions('u_2', [
      { code: 'backoffice.access', store_id: null, level: 'allow' },
      { code: 'backoffice.stock', store_id: null, level: 'allow' },
      { code: 'stock.adjust', store_id: 'st_2', level: 'allow', limits: { max_quantity: 10 } },
    ]);
    assert.equal(res.status, 200);
    assert.equal(res.body.exceptions.length, 3);
    assert.deepEqual(res.body.store_overrides.st_2['stock.adjust'], { level: 'allow', limits: { max_quantity: 10 } });
    assert.equal((await cashier.get('/admin/stock-moves')).status, 200);
    assert.equal((await cashier.get('/admin/sales')).status, 403); // pas backoffice.sales
    assert.equal((await cashier.get('/admin/users')).status, 403);
    const adjust = (store) => cashier.post('/admin/stock-moves', { kind: 'adjustment', store_id: store, note: 'Recompte', lines: [{ product_id: 'p_6', quantity: 1 }] });
    assert.equal((await adjust('st_2')).status, 201);
    const login = await srv.call('POST', '/auth/login', { body: { username: 'caissier', password: 'caissier' } });
    assert.equal(login.body.permissions['backoffice.access'].level, 'allow');
    assert.deepEqual(login.body.stores.find((s) => s.id === 'st_2').permission_overrides['stock.adjust'], { level: 'allow', limits: { max_quantity: 10 } });
    // Perte (quantité négative) : permission à part, refusée au caissier.
    const loss = await cashier.post('/admin/stock-moves', { kind: 'adjustment', store_id: 'st_2', note: 'Cassé', lines: [{ product_id: 'p_6', quantity: -1 }] });
    assert.equal(loss.status, 403);
    // Exceptions retirées : retour au rôle.
    assert.equal((await setExceptions('u_2', [])).status, 200);
    assert.equal((await cashier.get('/admin/stock-moves')).status, 403);
  });

  test('annulation permise seule dans un magasin : sans accord, tracée', async () => {
    const opened = await cashier.post('/cash-sessions', sessionBody('st_2', 'reg_3', 'u_2'));
    assert.equal(opened.status, 201);
    const sessionId = opened.body.id;
    const s = sale({ session: { id: sessionId, store_id: 'st_2', register_id: 'reg_3' }, lines: [line(P1, 1)], cashier_id: 'u_2' });
    assert.equal((await cashier.post('/sales', s)).status, 201);
    assert.equal((await cashier.post(`/sales/${s.id}/cancel`)).status, 403);
    await setExceptions('u_2', [{ code: 'sale.cancel', store_id: 'st_2', level: 'allow' }]);
    assert.deepEqual((await cashier.post(`/sales/${s.id}/cancel`)).body, { id: s.id, status: 'cancelled' });
    const trace = srv.db.prepare(`SELECT * FROM permission_audit WHERE code = 'sale.cancel' AND ref = ?`).get(s.id);
    assert.equal(trace.user_id, 'u_2');
    assert.equal(trace.level, 'allow');
    await setExceptions('u_2', []);
  });

  test('hors ligne jamais refusé après coup : vente à crédit acceptée même si customer.credit est refusé', async () => {
    await setExceptions('u_2', [{ code: 'customer.credit', store_id: null, level: 'deny' }]);
    const sessionId = srv.db.prepare(`SELECT id FROM cash_sessions WHERE register_id = 'reg_3' AND status = 'open'`).get().id;
    const customer = (await cashier.post('/customers', { name: 'Client crédit' })).body;
    const lines = [line(P1, 2)];
    const s = sale({ session: { id: sessionId, store_id: 'st_2', register_id: 'reg_3' }, lines, cashier_id: 'u_2', customer_id: customer.id,
      payments: [{ method: 'credit', amount: 300 }] });
    assert.equal((await cashier.post('/sales', s)).status, 201);
    await setExceptions('u_2', []);
  });
});

describe('routes d’administration des permissions', () => {
  test('catalogue et rôles', async () => {
    const cat = (await admin.get('/admin/permissions/catalog')).body;
    assert.deepEqual(cat.levels, ['deny', 'approval', 'allow', 'allow_review']);
    const codes = cat.permissions.map((p) => p.code);
    for (const code of ['stock.reception', 'stock.adjust', 'stock.loss', 'stock.inventory', 'catalog.create', 'catalog.barcode', 'catalog.photo',
      'catalog.price', 'catalog.online', 'sale.discount', 'sale.free_price', 'sale.out_of_stock', 'sale.cancel', 'sale.refund', 'cash.movement',
      'cash.close_gap', 'customer.create', 'customer.special', 'customer.credit', 'customer.payment', 'breakline.pickup', 'backoffice.stock',
      'backoffice.sales_own', 'backoffice.reports', 'backoffice.purchases', 'backoffice.users', 'backoffice.settings']) {
      assert.ok(codes.includes(code), code);
    }
    assert.ok(cat.permissions.every((p) => p.label && p.domain && Array.isArray(p.limits)));
    const roles = (await admin.get('/admin/roles')).body;
    assert.deepEqual(roles.map((x) => x.id).sort(), ['admin', 'cashier', 'manager']);
    assert.ok(roles.every((x) => x.system));
  });

  test('modifier un rôle : partiel, validé strictement', async () => {
    const put = (role, permissions) => admin.put(`/admin/roles/${role}/permissions`, { permissions });
    const res = await put('cashier', { 'stock.loss': { level: 'approval', limits: { max_quantity: 3 } } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.permissions['stock.loss'], { level: 'approval', limits: { max_quantity: 3 } });
    assert.equal(res.body.permissions['stock.adjust'].level, 'deny'); // gardé
    assert.equal(can(srv.db, { id: 'u_2', role: 'cashier' }, 'stock.loss').level, 'approval');
    assert.equal((await put('cashier', { 'backoffice.users': { level: 'allow' } })).body.error.code, 'NOT_DELEGABLE');
    assert.equal((await put('cashier', { 'store.all': { level: 'allow' } })).body.error.code, 'NOT_DELEGABLE');
    assert.equal((await put('cashier', { 'inconnu.code': { level: 'allow' } })).body.error.code, 'UNKNOWN_PERMISSION');
    assert.equal((await put('cashier', { 'stock.loss': { level: 'peut-être' } })).body.error.code, 'INVALID_LEVEL');
    assert.equal((await put('cashier', { 'stock.loss': { level: 'allow', limits: { max_percent: 5 } } })).body.error.code, 'INVALID_LIMITS');
    assert.equal((await put('cashier', { 'sale.discount': { level: 'allow', limits: { max_percent: 120 } } })).body.error.code, 'INVALID_LIMITS');
    assert.equal((await put('cashier', { 'sale.discount': { level: 'allow', limits: { max_amount: 1.5 } } })).body.error.code, 'INVALID_LIMITS');
    assert.equal((await put('cashier', { 'stock.loss': { level: 'allow', extra: 1 } })).body.error.code, 'INVALID_DATA');
    assert.equal((await put('cashier', {})).status, 400);
    assert.equal((await put('admin', { 'stock.loss': { level: 'deny' } })).body.error.code, 'ROLE_LOCKED');
    assert.equal((await put('inconnu', { 'stock.loss': { level: 'deny' } })).status, 404);
    // Rien d'écrit par un appel refusé.
    assert.deepEqual((await admin.get('/admin/roles/cashier/permissions')).body.permissions['sale.discount'], { level: 'approval', limits: {} });
    await put('cashier', { 'stock.loss': { level: 'deny' } }); // remis comme avant
  });

  test('exceptions d’un utilisateur : validées, administrateur exclu', async () => {
    const bad = async (exceptions) => (await setExceptions('u_2', exceptions)).body.error.code;
    assert.equal(await bad([{ code: 'stock.adjust', store_id: 'st_inconnu', level: 'allow' }]), 'UNKNOWN_REFERENCE');
    assert.equal(await bad([{ code: 'stock.adjust', level: 'allow' }, { code: 'stock.adjust', store_id: null, level: 'deny' }]), 'DUPLICATE');
    assert.equal(await bad([{ code: 'backoffice.permissions', level: 'allow' }]), 'NOT_DELEGABLE');
    assert.equal(await bad([{ code: 'stock.adjust', level: 'allow', who: 'x' }]), 'INVALID_DATA');
    assert.equal(await bad('tout'), 'INVALID_DATA');
    assert.equal((await admin.put('/admin/users/u_1/permissions', { exceptions: [] })).body.error.code, 'ROLE_LOCKED');
    assert.equal((await admin.get('/admin/users/u_inconnu/permissions')).status, 404);
    const read = (await admin.get('/admin/users/u_3/permissions')).body;
    assert.equal(read.role_id, 'manager');
    assert.deepEqual(read.exceptions, []);
  });
});

describe('migration', () => {
  test('lancée deux fois sur une base existante (d’avant les permissions) : rien d’abîmé, réglages gardés', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'pos-perm-')), 'pos.db');
    // Base « d'avant » : schéma ouvert puis tables et colonne des permissions retirées.
    let db = openDb(file);
    db.prepare(`INSERT INTO users (id, username, name, role, password_hash, created_at) VALUES
      ('u_a', 'chef', 'Chef', 'manager', 'x', '2026-01-01T00:00:00Z'), ('u_b', 'cais', 'Cais', 'cashier', 'x', '2026-01-01T00:00:00Z')`).run();
    db.exec(`DROP TABLE role_permissions; DROP TABLE user_permissions; DROP TABLE permission_audit; DROP TABLE roles;
      ALTER TABLE users DROP COLUMN role_id;`);
    db.close();

    db = openDb(file);
    const count = () => db.prepare('SELECT COUNT(*) AS n FROM role_permissions').get().n;
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM roles WHERE system = 1').get().n, SYSTEM_ROLES.length);
    assert.equal(count(), SYSTEM_ROLES.length * CATALOG.length);
    assert.equal(can(db, { id: 'u_a' }, 'backoffice.access').level, 'allow'); // rôle lu en base (colonne role)
    assert.equal(can(db, { id: 'u_b' }, 'backoffice.access').level, 'deny');
    // Réglage fait par l'administrateur, et un code non délégable abîmé à la main.
    db.prepare(`UPDATE role_permissions SET level = 'allow' WHERE role_id = 'cashier' AND code = 'stock.adjust'`).run();
    db.prepare(`UPDATE role_permissions SET level = 'allow' WHERE role_id = 'manager' AND code = 'backoffice.users'`).run();
    db.close();

    db = openDb(file);
    assert.equal(count(), SYSTEM_ROLES.length * CATALOG.length);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM roles').get().n, SYSTEM_ROLES.length);
    assert.equal(db.prepare(`SELECT level FROM role_permissions WHERE role_id = 'cashier' AND code = 'stock.adjust'`).get().level, 'allow');
    assert.equal(db.prepare(`SELECT level FROM role_permissions WHERE role_id = 'manager' AND code = 'backoffice.users'`).get().level, 'deny');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 2);
    db.close();
    // Et une troisième fois, sans erreur.
    openDb(file).close();
  });

  test('rôle changé au back-office : le rôle personnalisé éventuel est retiré', async () => {
    const created = (await admin.post('/admin/users', { username: 'temp.chef', name: 'Temp', role: 'cashier', password: 'Bonjour2026!', store_ids: ['st_2'] })).body;
    srv.db.prepare(`UPDATE users SET role_id = 'cashier' WHERE id = ?`).run(created.id);
    assert.equal((await admin.put(`/admin/users/${created.id}`, { role: 'manager' })).status, 200);
    assert.equal(srv.db.prepare('SELECT role_id FROM users WHERE id = ?').get(created.id).role_id, null);
    assert.equal(can(srv.db, { id: created.id }, 'backoffice.access').level, 'allow');
  });
});

describe('vente hors stock sans passer par l’administrateur', () => {
  test('droit donné à un caissier : relu par la caisse à la synchro, magasin par magasin', async () => {
    const level = async () => (await cashier.get('/stores/st_2/settings')).body.permissions['sale.out_of_stock'].level;
    assert.equal(await level(), 'deny'); // par défaut : le réglage du magasin décide
    assert.equal((await setExceptions('u_2', [{ code: 'sale.out_of_stock', store_id: 'st_2', level: 'allow' }])).status, 200);
    assert.equal(await level(), 'allow');
    assert.equal((await admin.get('/stores/st_1/settings')).body.permissions['sale.out_of_stock'].level, 'allow'); // admin : tout
    await setExceptions('u_2', []);
  });

  test('un arrivage qui ramène le stock à zéro ou plus régularise les ventes hors stock de l’article', async () => {
    const sessionId = srv.db.prepare(`SELECT id FROM cash_sessions WHERE register_id = 'reg_3' AND status = 'open'`).get().id;
    const stock = () => srv.db.prepare(`SELECT quantity FROM stock WHERE product_id = 'p_1' AND store_id = 'st_2'`).get().quantity / 1000;
    const open = () => srv.db.prepare(`SELECT COUNT(*) AS n FROM out_of_stock_lines WHERE product_id = 'p_1' AND store_id = 'st_2'
      AND resolved_at IS NULL`).get().n;
    const s = sale({ session: { id: sessionId, store_id: 'st_2', register_id: 'reg_3' }, lines: [{ ...line(P1, stock() + 3), sold_without_stock: true }],
      cashier_id: 'u_2' });
    assert.equal((await cashier.post('/sales', s)).status, 201);
    assert.equal(stock(), -3);
    assert.equal(open(), 1);
    // Arrivage trop petit : le stock reste négatif, la ligne aussi.
    const receive = (quantity) => cashier.post('/receptions', { id: crypto.randomUUID(), store_id: 'st_2', lines: [{ product_id: 'p_1', quantity }] });
    assert.equal((await receive(2)).status, 201);
    assert.equal(open(), 1);
    assert.equal((await receive(10)).status, 201);
    assert.equal(stock(), 9);
    assert.equal(open(), 0);
    const row = srv.db.prepare(`SELECT resolved_by, resolved_note FROM out_of_stock_lines WHERE sale_id = ?`).get(s.id);
    assert.deepEqual({ ...row }, { resolved_by: 'u_2', resolved_note: 'Arrivage reçu : stock revenu à 9' });
  });

  test('base de la version 1 : sale.out_of_stock remis à « refusé » une seule fois, réglage fait ensuite gardé', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'pos-perm-')), 'pos.db');
    let db = openDb(file);
    db.prepare(`UPDATE role_permissions SET level = 'allow' WHERE code = 'sale.out_of_stock'`).run();
    db.prepare(`DELETE FROM settings WHERE key = 'permissions_version'`).run();
    db.close();
    db = openDb(file);
    const level = (role) => db.prepare(`SELECT level FROM role_permissions WHERE role_id = ? AND code = 'sale.out_of_stock'`).get(role).level;
    assert.equal(level('cashier'), 'deny');
    assert.equal(level('manager'), 'deny');
    db.prepare(`UPDATE role_permissions SET level = 'allow' WHERE role_id = 'cashier' AND code = 'sale.out_of_stock'`).run();
    db.close();
    db = openDb(file);
    assert.equal(level('cashier'), 'allow');
    db.close();
  });
});

describe('file « à vérifier » (allow_review)', () => {
  const sessionId = () => srv.db.prepare(`SELECT id FROM cash_sessions WHERE register_id = 'reg_3' AND status = 'open'`).get().id;

  test('opérations de la caisse faites « à vérifier » : listées, sans rien refuser ; contrôlées par un responsable', async () => {
    await setExceptions('u_2', [
      { code: 'sale.refund', level: 'allow_review' }, { code: 'cash.movement', level: 'allow_review' },
      { code: 'customer.create', level: 'allow_review' }, { code: 'stock.reception', level: 'allow' },
    ]);
    const s = sale({ session: { id: sessionId(), store_id: 'st_2', register_id: 'reg_3' }, lines: [line(P1, 2)], cashier_id: 'u_2' });
    assert.equal((await cashier.post('/sales', s)).status, 201);
    const refund = {
      id: crypto.randomUUID(), number: 'R-ST2-0001', original_sale_id: s.id, store_id: 'st_2', register_id: 'reg_3', session_id: sessionId(),
      cashier_id: 'u_2', approved_by: null, customer_id: null, created_at: new Date().toISOString(), reason: 'changed_mind',
      lines: [{ line_index: 0, original_line_id: s.lines[0].id, product_id: 'p_1', name: P1.name, unit: 'unit', quantity: 1, unit_price_ttc: 150,
        tva_rate: 0, total_ht: 150, total_tva: 0, total_ttc: 150 }],
      totals: { ht: 150, tva: 0, ttc: 150 }, payments: [{ method: 'cash', amount: 150 }],
    };
    const created = await cashier.post('/refunds', refund);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal((await cashier.post('/cash-movements', { id: crypto.randomUUID(), session_id: sessionId(), type: 'out', amount: 2000,
      reason: 'Achat de sacs', created_by: 'u_2', approved_by: null, created_at: new Date().toISOString() })).status, 201);
    assert.equal((await cashier.post('/cash-movements', { id: crypto.randomUUID(), session_id: sessionId(), type: 'in', amount: 1000,
      reason: 'Monnaie', created_by: 'u_2', approved_by: null, created_at: new Date().toISOString() })).status, 201); // entrée : rien
    assert.equal((await cashier.post('/customers', { name: 'Nouveau client' })).status, 201);
    assert.equal((await cashier.post('/receptions', { id: crypto.randomUUID(), store_id: 'st_2', lines: [{ product_id: 'p_1', quantity: 5 }] })).status, 201);

    const list = (await manager.get('/admin/reviews')).body;
    const codes = list.rows.map((r) => r.code).sort();
    assert.deepEqual(codes, ['cash.movement', 'customer.create', 'sale.refund']); // pas l'arrivage (permis), pas l'entrée
    assert.ok(list.rows.every((r) => r.user_name === 'Caissier 1' && r.summary));
    assert.match(list.rows.find((r) => r.code === 'cash.movement').summary, /20,00 DH/);
    assert.equal((await manager.get('/admin/dashboard')).body.warnings.review, 3);
    // Le caissier n'y a pas accès ; le responsable contrôle.
    assert.equal((await cashier.get('/admin/reviews')).status, 403);
    const done = await manager.post('/admin/reviews/done', { ids: list.rows.map((r) => r.id) });
    assert.equal(done.body.done, 3);
    assert.equal((await manager.post('/admin/reviews/done', { ids: [list.rows[0].id] })).body.done, 0); // déjà fait
    assert.equal((await manager.get('/admin/reviews')).body.total, 0);
    assert.equal((await manager.get('/admin/reviews?status=done')).body.rows[0].reviewed_by_name, 'Responsable');
    assert.equal((await manager.post('/admin/reviews/done', { ids: ['pas-un-id'] })).status, 400);
    await setExceptions('u_2', []);
  });

  test('vente hors stock et remise au-delà du plafond, à vérifier', async () => {
    await setExceptions('u_2', [{ code: 'sale.out_of_stock', level: 'allow_review' }, { code: 'sale.discount', level: 'allow_review' }]);
    const stock = srv.db.prepare(`SELECT quantity FROM stock WHERE product_id = 'p_1' AND store_id = 'st_2'`).get().quantity / 1000;
    const big = { ...line(P1, stock + 1), sold_without_stock: true };
    const s1 = sale({ session: { id: sessionId(), store_id: 'st_2', register_id: 'reg_3' }, lines: [big], cashier_id: 'u_2' });
    assert.equal((await cashier.post('/sales', s1)).status, 201);
    const s2 = sale({ session: { id: sessionId(), store_id: 'st_2', register_id: 'reg_3' }, lines: [line(P6, 10, { discount: 500 })], cashier_id: 'u_2' });
    assert.equal((await cashier.post('/sales', s2)).status, 201); // 5 DH sur 10 DH : au-delà des 10 % du magasin
    const s3 = sale({ session: { id: sessionId(), store_id: 'st_2', register_id: 'reg_3' }, lines: [line(P6, 10, { discount: 100 })], cashier_id: 'u_2' });
    assert.equal((await cashier.post('/sales', s3)).status, 201); // 1 DH sur 10 DH : le plafond, rien à vérifier
    const rows = (await manager.get('/admin/reviews')).body.rows;
    assert.deepEqual(rows.map((r) => `${r.code} ${r.ref}`).sort(), [`sale.discount sale:${s2.id}`, `sale.out_of_stock sale:${s1.id}`]);
    await manager.post('/admin/reviews/done', { ids: rows.map((r) => r.id) });
    await setExceptions('u_2', []);
  });

  test('back-office : action « à vérifier » listée une fois réussie, pas si elle échoue', async () => {
    await setExceptions('u_2', [{ code: 'backoffice.access', level: 'allow' }, { code: 'backoffice.stock', level: 'allow' },
      { code: 'stock.adjust', level: 'allow_review' }]);
    const move = (lines) => cashier.post('/admin/stock-moves', { kind: 'adjustment', store_id: 'st_2', note: 'Recompte', lines });
    assert.equal((await move([{ product_id: 'p_6', quantity: 2 }])).status, 201);
    assert.equal((await move([{ product_id: 'inconnu', quantity: 2 }])).status, 422);
    const rows = (await manager.get('/admin/reviews')).body.rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].code, 'stock.adjust');
    assert.equal(rows[0].store_id, 'st_2');
    await manager.post('/admin/reviews/done', { ids: rows.map((r) => r.id) });
    await setExceptions('u_2', []);
  });
});

describe('prix d’achat (catalog.cost)', () => {
  test('masqués à qui n’a pas le droit, et non modifiables par lui', async () => {
    assert.equal(typeof (await manager.get('/admin/products/p_1')).body.product.cost_price, 'number');
    await setExceptions('u_2', [{ code: 'backoffice.access', level: 'allow' }, { code: 'catalog.edit', level: 'allow' }]);
    const list = (await cashier.get('/admin/products')).body;
    assert.ok(list.length > 0 && list.every((p) => !('cost_price' in p)));
    assert.ok(!('cost_price' in (await cashier.get('/admin/products/p_1')).body.product));
    const before = srv.db.prepare(`SELECT cost_price FROM products WHERE id = 'p_1'`).get().cost_price;
    const res = await cashier.put('/admin/products/p_1', { cost_price: 1, name: 'PAIN NORMAL' });
    assert.equal(res.status, 200);
    assert.ok(!('cost_price' in res.body));
    assert.equal(srv.db.prepare(`SELECT cost_price FROM products WHERE id = 'p_1'`).get().cost_price, before);
    await setExceptions('u_2', []);
  });
});

describe('caisse et back-office disent la même chose (0.19)', () => {
  test('droits de la caisse : codes, libellés, emplacements et valeurs d’origine identiques à ceux du serveur', () => {
    const src = readFileSync(new URL('../../pos-caisse/src/state/rights.ts', import.meta.url), 'utf8');
    const rows = [...src.matchAll(/\{ code: '([^']+)', label: '([^']+)', where: '([^']+)', kind: '(\w+)', group: '[^']+', defaults: \[(\w), (\w), (\w)\] \}/g)];
    assert.ok(rows.length >= 15, 'droits de la caisse lus');
    const LETTER = { A: 'allow', P: 'approval', D: 'deny' };
    for (const [, code, label, where, , a, m, c] of rows) {
      const p = CATALOG.find((x) => x.code === code);
      assert.ok(p, `${code} : inconnu du serveur`);
      assert.equal(label, p.label, `${code} : libellé`);
      assert.equal(where, POS_WHERE[code], `${code} : emplacement`);
      assert.deepEqual([LETTER[a], LETTER[m], LETTER[c]], p.defaults, `${code} : valeurs d’origine`);
    }
    // Et dans l'autre sens : toute permission qui agit à la caisse y est montrée.
    assert.deepEqual(Object.keys(POS_WHERE).sort(), rows.map((r) => r[1]).sort());
  });

  test('page Permissions : chaque permission dit où elle agit à la caisse', async () => {
    const { permissions } = (await admin.get('/admin/permissions/catalog')).body;
    assert.equal(permissions.find((p) => p.code === 'stock.reception').pos, 'Bouton « Arrivage » en haut de l’écran');
    assert.equal(permissions.find((p) => p.code === 'backoffice.users').pos, null);
  });

  test('règlement d’une dette autorisé par un responsable : enregistré avec approved_by, rien à vérifier', async () => {
    const sessionId = srv.db.prepare(`SELECT id FROM cash_sessions WHERE register_id = 'reg_3' AND status = 'open'`).get().id;
    await setExceptions('u_2', [{ code: 'customer.payment', level: 'allow_review' }]);
    const customer = (await cashier.post('/customers', { name: 'Client à crédit' })).body;
    const pay = (approved_by) => cashier.post('/customer-payments', {
      id: crypto.randomUUID(), store_id: 'st_2', register_id: 'reg_3', session_id: sessionId, customer_id: customer.id, method: 'cash',
      amount: 500, note: null, created_by: 'u_2', ...(approved_by === undefined ? {} : { approved_by }), created_at: new Date().toISOString(),
    });
    const approved = await pay('u_3');
    assert.equal(approved.status, 201, JSON.stringify(approved.body));
    assert.equal(srv.db.prepare('SELECT approved_by FROM customer_payments WHERE id = ?').get(approved.body.id).approved_by, 'u_3');
    assert.equal((await pay(undefined)).status, 201); // caisse plus ancienne : sans le champ
    assert.equal((await pay(42)).status, 400);
    const rows = (await manager.get('/admin/reviews')).body.rows.filter((r) => r.code === 'customer.payment');
    assert.equal(rows.length, 1); // seulement celui fait sans accord
    await manager.post('/admin/reviews/done', { ids: rows.map((r) => r.id) });
    await setExceptions('u_2', []);
  });
});
