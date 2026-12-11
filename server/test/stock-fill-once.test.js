// Modification ponctuelle de la base : stocks à 0 ou négatifs mis à 1000, une seule fois (src/stockFillOnce.js).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fillStockOnce, STOCK_FILL_KEY, STOCK_FILL_NOTE } from '../src/stockFillOnce.js';
import { startServer } from './helpers.js';

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.close());

const q = (sql, ...p) => srv.db.prepare(sql).get(...p);
const stockOf = (productId, storeId) => q('SELECT quantity FROM stock WHERE product_id = ? AND store_id = ?', productId, storeId)?.quantity ?? null;

test('0, négatif ou absent passent à 1000 ; le reste ne bouge pas ; une seule fois', () => {
  const db = srv.db;
  db.prepare("DELETE FROM settings WHERE key = ?").run(STOCK_FILL_KEY);
  const tracked = db.prepare("SELECT id FROM products WHERE active = 1 AND stock_tracked = 1 ORDER BY id LIMIT 4").all().map((r) => r.id);
  const [zero, negative, missing, full] = tracked;
  const set = (id, quantity) => db.prepare(`INSERT INTO stock (product_id, store_id, quantity) VALUES (?, 'st_2', ?)
    ON CONFLICT(product_id, store_id) DO UPDATE SET quantity = excluded.quantity`).run(id, quantity);
  set(zero, 0); set(negative, -3000); set(full, 12_500);
  db.prepare("DELETE FROM stock WHERE product_id = ? AND store_id = 'st_2'").run(missing);
  db.prepare(`INSERT INTO out_of_stock_lines (id, sale_id, line_index, product_id, store_id, quantity, cashier_id, created_at)
    VALUES ('oos_fill', 'sale_fill', 0, ?, 'st_2', 1000, 'u_2', '2026-01-01T10:00:00Z')`).run(negative);
  const untracked = q('SELECT id FROM products WHERE stock_tracked = 0 LIMIT 1')?.id;

  let backups = 0;
  const count = fillStockOnce(db, { backup: () => { backups++; } });
  assert.ok(count >= 3);
  assert.equal(backups, 1);
  assert.equal(stockOf(zero, 'st_2'), 1_000_000);
  assert.equal(stockOf(negative, 'st_2'), 1_000_000);
  assert.equal(stockOf(missing, 'st_2'), 1_000_000);
  assert.equal(stockOf(full, 'st_2'), 12_500);
  if (untracked) assert.notEqual(stockOf(untracked, 'st_2'), 1_000_000);
  const move = q("SELECT delta, kind FROM stock_moves WHERE product_id = ? AND store_id = 'st_2' AND note = ?", negative, STOCK_FILL_NOTE);
  assert.deepEqual({ ...move }, { delta: 1_003_000, kind: 'adjustment' });
  assert.ok(q("SELECT resolved_at FROM out_of_stock_lines WHERE id = 'oos_fill'").resolved_at);

  set(zero, 0);
  assert.equal(fillStockOnce(db, { backup: () => { backups++; } }), null); // déjà faite : rien
  assert.equal(stockOf(zero, 'st_2'), 0);
  assert.equal(backups, 1);
});

test('base neuve ou de démonstration : seulement marquée comme faite', () => {
  const db = srv.db;
  db.prepare("DELETE FROM settings WHERE key = ?").run(STOCK_FILL_KEY);
  const id = q('SELECT id FROM products WHERE active = 1 AND stock_tracked = 1 ORDER BY id LIMIT 1').id;
  db.prepare("UPDATE stock SET quantity = 0 WHERE product_id = ? AND store_id = 'st_2'").run(id);
  assert.equal(fillStockOnce(db, { skip: true }), 0);
  assert.equal(stockOf(id, 'st_2'), 0);
  assert.equal(fillStockOnce(db), null);
});
