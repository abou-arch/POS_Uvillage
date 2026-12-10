// Fréquence de vente : tickets des 30 derniers jours contenant l'article, servie à la caisse et envoyée à BreakLine.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { get } from '../src/db.js';
import { ensureMirrorSchema, mirrorBatch } from '../src/breaklineMirror.js';
import { refreshPopularity, salesFrequency } from '../src/popularity.js';
import { line, OLIVES, P1, P6, sale, sessionBody, startServer } from './helpers.js';

describe('fréquence de vente des articles', () => {
  let srv;
  let admin;
  let ctx;
  const freq = (id) => get(srv.db, 'SELECT sales_30d FROM products WHERE id = ?', id).sales_30d;

  before(async () => {
    srv = await startServer();
    admin = await srv.login('admin');
    const session = sessionBody('st_1', 'reg_1');
    assert.equal((await admin.post('/cash-sessions', session)).status, 201);
    ctx = { id: session.id, store_id: 'st_1', register_id: 'reg_1' };
  });
  after(() => srv.close());

  test('un ticket compte une fois par article, même avec deux lignes ; ventes de plus de 30 jours ignorées', async () => {
    const old = new Date(Date.now() - 31 * 86_400_000).toISOString();
    for (const body of [
      sale({ session: ctx, lines: [line(P1, 2), line(P1, 1)] }),
      sale({ session: ctx, lines: [line(P1, 1), line(P6, 1)] }),
      sale({ session: ctx, lines: [line(P6, 1)], created_at: old }),
    ]) assert.equal((await admin.post('/sales', body)).status, 201);
    const counts = salesFrequency(srv.db);
    assert.equal(counts.get('p_1'), 2);
    assert.equal(counts.get('p_6'), 1);
    assert.equal(counts.has('p_20'), false);
  });

  test('products.sales_30d mis à jour (seulement si le chiffre change), servi à la caisse et envoyé à BreakLine', async () => {
    assert.ok(refreshPopularity(srv.db) >= 2);
    assert.equal(freq('p_1'), 2);
    assert.equal(freq('p_6'), 1);
    assert.equal(freq(OLIVES.id), 0);
    assert.equal(refreshPopularity(srv.db), 0);

    const caisse = await admin.get('/products?store_id=st_1');
    assert.equal(caisse.body.find((p) => p.id === 'p_1').sales_30d, 2);

    ensureMirrorSchema(srv.db);
    const { body } = mirrorBatch(srv.db, 'st_1', 5000);
    assert.equal(body.products.find((p) => p.pos_ref === 'p_1').sales_30d, 2);
  });

  test('vente annulée : ne compte plus au calcul suivant', async () => {
    const s = sale({ session: ctx, lines: [line(OLIVES, 1)] });
    assert.equal((await admin.post('/sales', s)).status, 201);
    refreshPopularity(srv.db);
    assert.equal(freq(OLIVES.id), 1);
    srv.db.prepare("UPDATE sales SET status = 'cancelled' WHERE id = ?").run(s.id);
    refreshPopularity(srv.db);
    assert.equal(freq(OLIVES.id), 0);
  });
});
