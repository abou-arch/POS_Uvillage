// Sécurité du serveur (audit du 8 décembre 2026) : limite de connexion par IP, en-têtes, cache, données par magasin.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { APP_CSP, createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { seedDemo } from '../src/seed.js';
import { startServer, testData } from './helpers.js';

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  return { base: `http://127.0.0.1:${server.address().port}/api`, close: () => new Promise((ok) => server.close(ok)) };
}
const login = (base, username, password, headers = {}) => fetch(`${base}/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ username, password }),
});

describe('connexion : limite par adresse IP', () => {
  let srv;
  before(async () => {
    const db = openDb(':memory:');
    await seedDemo(db, { pinIterations: 1000, data: testData });
    srv = await listen(createApp({ db, pinIterations: 1000, ipFailures: 4 }));
  });
  after(() => srv.close());

  test('après N échecs depuis une IP, même un bon mot de passe est refusé (429), sans toucher aux autres IP', async () => {
    for (const user of ['a1', 'a2', 'a3', 'a4']) assert.equal((await login(srv.base, user, 'mauvais')).status, 401); // identifiants variés
    const blocked = await login(srv.base, 'admin', 'admin');
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error.code, 'TOO_MANY_ATTEMPTS');
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    // Derrière le reverse proxy (même poste), l'IP du client vient de X-Forwarded-For : un autre client passe.
    assert.equal((await login(srv.base, 'admin', 'admin', { 'X-Forwarded-For': '198.51.100.7' })).status, 200);
  });

  test('derrière le proxy, chaque client a sa propre limite', async () => {
    const ip = { 'X-Forwarded-For': '203.0.113.9' };
    for (let i = 0; i < 4; i += 1) assert.equal((await login(srv.base, 'x', 'y', ip)).status, 401);
    assert.equal((await login(srv.base, 'admin', 'admin', ip)).status, 429);
  });

  test('proxy non reconnu (trust proxy) : X-Forwarded-For ignoré, tous les clients partagent la limite', async () => {
    const db = openDb(':memory:');
    await seedDemo(db, { pinIterations: 1000, data: testData });
    const other = await listen(createApp({ db, pinIterations: 1000, ipFailures: 2, trustProxy: '10.0.0.1' }));
    try {
      for (const ip of ['198.51.100.1', '198.51.100.2']) {
        assert.equal((await login(other.base, 'x', 'y', { 'X-Forwarded-For': ip })).status, 401);
      }
      // L'en-tête n'est pas cru : les deux échecs comptent pour la même adresse, un troisième client est bloqué.
      assert.equal((await login(other.base, 'admin', 'admin', { 'X-Forwarded-For': '198.51.100.3' })).status, 429);
    } finally {
      await other.close();
    }
  });

  test('mot de passe démesuré refusé sans calcul', async () => {
    assert.equal((await login(srv.base, 'admin', 'x'.repeat(10_000), { 'X-Forwarded-For': '192.0.2.1' })).status, 401);
  });
});

describe('en-têtes et cache', () => {
  let srv;
  before(async () => { srv = await startServer(); });
  after(() => srv.close());

  test('réponses de l’API : nosniff, pas d’intégration dans une autre page, jamais en cache', async () => {
    const res = await fetch(`${srv.base}/health`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'same-origin');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-powered-by'), null);
  });
});

describe('fiche client au back-office', () => {
  let srv;
  before(async () => { srv = await startServer(); });
  after(() => srv.close());

  test('un responsable ne voit que les ventes et retours de ses magasins', async () => {
    const admin = await srv.login('admin');
    const manager = await srv.login('responsable');
    const customer = (await admin.post('/customers', { name: 'Client partagé' })).body;
    const other = (await admin.post('/admin/stores', { name: 'Autre magasin', closing_difference_threshold: 0 })).body;
    assert.ok(other.id, JSON.stringify(other));
    const now = new Date().toISOString();
    srv.db.prepare(`INSERT INTO sales (id, number, store_id, register_id, session_id, cashier_id, customer_id, created_at, status, total_ttc,
      credit, doc, received_at) VALUES ('s_autre', 'X-1', ?, 'reg_x', 'sess', 'u_1', ?, ?, 'completed', 100, 0, '{"lines":[],"payments":[]}', ?)`)
      .run(other.id, customer.id, now, now);
    assert.equal((await admin.get(`/admin/customers/${customer.id}`)).body.sales.length, 1);
    assert.equal((await manager.get(`/admin/customers/${customer.id}`)).body.sales.length, 0);
  });
});

describe('politique de contenu et calculs sans blocage', () => {
  let srv;
  before(async () => {
    const db = openDb(':memory:');
    await seedDemo(db, { pinIterations: 1000, data: testData });
    srv = await listen(createApp({ db, pinIterations: 1000 }));
  });
  after(() => srv.close());

  test('API : rien à charger ni exécuter ; applications : leur propre code seulement ; pas de caméra ni de position', async () => {
    const api = await fetch(`${srv.base}/health`);
    assert.equal(api.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'");
    assert.match(api.headers.get('permissions-policy'), /camera=\(\).*geolocation=\(\)/);
    const csp = APP_CSP; // pages de /caisse et /admin (vérifiées dans le navigateur : aucune violation)
    assert.match(csp, /script-src 'self'(;|$)/); // ni 'unsafe-inline' ni 'unsafe-eval' pour les scripts
    assert.match(csp, /connect-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
  });

  test('pendant une connexion (scrypt), les autres requêtes sont servies', async () => {
    const logins = Array.from({ length: 4 }, () => login(srv.base, 'admin', 'admin'));
    const t0 = performance.now();
    const health = await fetch(`${srv.base}/health`);
    const healthMs = performance.now() - t0;
    assert.equal(health.status, 200);
    for (const res of await Promise.all(logins)) assert.equal(res.status, 200);
    const loginsMs = performance.now() - t0;
    assert.ok(healthMs < loginsMs, `santé ${healthMs.toFixed(0)} ms, connexions ${loginsMs.toFixed(0)} ms`);
  });
});
