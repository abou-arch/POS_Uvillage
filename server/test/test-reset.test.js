// Remise à zéro avant ouverture : ventes et sessions de test effacées, stock remis comme avant, sauvegarde d'abord.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { get, run } from '../src/db.js';
import { line, P1, sale, sessionBody, startServer } from './helpers.js';

let srv;
let admin;
let manager;
before(async () => {
  srv = await startServer();
  admin = await srv.login('admin');
  manager = await srv.login('responsable');
});
after(() => srv.close());

const stockOf = () => get(srv.db, "SELECT quantity FROM stock WHERE product_id = 'p_1' AND store_id = 'st_1'").quantity;

test('remise à zéro : aperçu, confirmation, effacement, stock remis, sauvegarde, caisses prévenues', async () => {
  const before0 = stockOf();
  const session = sessionBody('st_1', 'reg_1', 'u_1');
  assert.equal((await admin.post('/cash-sessions', session)).status, 201);
  assert.equal((await admin.post('/sales', sale({ session, lines: [line(P1, 2)] }))).status, 201);
  assert.equal(stockOf(), before0 - 2000);

  assert.equal((await manager.get('/admin/test-reset')).status, 403); // administrateur seulement
  const preview = (await admin.get('/admin/test-reset')).body;
  assert.equal(preview.sales, 1);
  assert.equal(preview.cash_sessions, 1);
  assert.equal(preview.stock_products, 1);
  assert.equal(preview.locked, null);
  assert.equal((await admin.get('/stores/st_1/settings')).body.data_generation, 0);

  assert.equal((await admin.post('/admin/test-reset', { stock: 'restore' })).body.error.code, 'CONFIRMATION_REQUIRED');
  const res = await admin.post('/admin/test-reset', { confirm: 'EFFACER', stock: 'restore' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(existsSync(res.body.backup));
  assert.equal(get(srv.db, 'SELECT COUNT(*) AS n FROM sales').n, 0);
  assert.equal(get(srv.db, 'SELECT COUNT(*) AS n FROM cash_sessions').n, 0);
  assert.equal(stockOf(), before0); // comme avant la vente de test
  assert.equal(get(srv.db, "SELECT COUNT(*) AS n FROM stock_moves WHERE kind = 'sale'").n, 0);
  assert.equal((await admin.get('/stores/st_1/settings')).body.data_generation, 1); // les caisses effacent leurs copies

  // Caisse hors ligne qui renvoie ses données de test : session refusée, vente refusée.
  assert.equal((await admin.post('/cash-sessions', session)).body.error.code, 'TEST_DATA_ERASED');
  assert.equal((await admin.post('/sales', sale({ session, lines: [line(P1, 1)] }))).body.error.code, 'SESSION_UNKNOWN');
  assert.equal(stockOf(), before0);
});

test('stock « laissé tel quel » : seules les ventes sont effacées ; verrouillée après une journée clôturée', async () => {
  const session = sessionBody('st_1', 'reg_2', 'u_1');
  assert.equal((await admin.post('/cash-sessions', session)).status, 201);
  assert.equal((await admin.post('/sales', sale({ session, register_id: 'reg_2', lines: [line(P1, 1)] }))).status, 201);
  const after1 = stockOf();
  assert.equal((await admin.post('/admin/test-reset', { confirm: 'EFFACER', stock: 'keep' })).status, 200);
  assert.equal(stockOf(), after1);
  assert.equal(get(srv.db, 'SELECT COUNT(*) AS n FROM sales').n, 0);

  srv.db.exec('CREATE TABLE IF NOT EXISTS store_days (store_id TEXT, day TEXT, closed_at TEXT, closed_by TEXT, summary TEXT)');
  run(srv.db, "INSERT INTO store_days VALUES ('st_1', '2026-12-12', '2026-12-12T22:00:00Z', 'u_1', '{}')");
  assert.ok((await admin.get('/admin/test-reset')).body.locked);
  assert.equal((await admin.post('/admin/test-reset', { confirm: 'EFFACER', stock: 'keep' })).body.error.code, 'RESET_LOCKED');
});
