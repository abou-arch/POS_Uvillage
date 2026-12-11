// Remise à zéro avant ouverture : efface les ventes et les sessions de caisse faites pendant les essais, en production,
// depuis le back-office (administrateur seul). Articles, prix, catégories, photos, clients, utilisateurs et réglages
// restent. Une sauvegarde vérifiée est faite d'abord. Les caisses voient la nouvelle « génération » de données à leur
// synchro suivante et effacent aussi leurs copies (ventes, sessions, file d'envoi, compteurs de tickets).
//
// Verrouillée dès qu'une journée du magasin est clôturée : les tickets d'un magasin ouvert sont des pièces comptables.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkBackup } from './backup.js';
import { all, get, getSetting, nowIso, run, setSetting, stampNow, tx } from './db.js';

/** Mouvements de stock créés par les ventes, retours et annulations : défaits quand le stock est remis comme avant. */
const SALE_KINDS_SQL = "'sale', 'refund', 'cancel'";

/** Tables effacées, dans l'ordre (les lignes qui renvoient à une vente avant la vente). */
const TABLES = ['out_of_stock_lines', 'breakline_order_outbox', 'customer_payments', 'refunds', 'cash_movements', 'sales', 'cash_sessions'];

export const ERASED_SCHEMA = 'CREATE TABLE IF NOT EXISTS erased_sessions (id TEXT PRIMARY KEY, erased_at TEXT NOT NULL)';

const exists = (db, table) => !!get(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", table);
const count = (db, table) => (exists(db, table) ? get(db, `SELECT COUNT(*) AS n FROM ${table}`).n : 0);

/** Génération des données : augmente à chaque remise à zéro (les caisses comparent avec la leur). */
export const dataGeneration = (db) => getSetting(db, 'data_generation', 0);

/** Raison du verrou, ou null si la remise à zéro est possible. */
export function resetLock(db) {
  if (exists(db, 'store_days') && count(db, 'store_days') > 0) {
    return 'Une journée du magasin a déjà été clôturée : les ventes sont des pièces comptables, elles ne s’effacent plus.';
  }
  return null;
}

const saleStockMoves = (db) => all(db, `SELECT product_id, store_id, SUM(delta) AS delta FROM stock_moves
  WHERE kind IN (${SALE_KINDS_SQL}) GROUP BY product_id, store_id HAVING SUM(delta) <> 0`);

/** Ce qui serait effacé, et l'effet sur le stock. */
export function resetPreview(db) {
  return {
    sales: count(db, 'sales'),
    refunds: count(db, 'refunds'),
    cash_sessions: count(db, 'cash_sessions'),
    cash_movements: count(db, 'cash_movements'),
    customer_payments: count(db, 'customer_payments'),
    out_of_stock_lines: count(db, 'out_of_stock_lines'),
    stock_products: saleStockMoves(db).length,
    generation: dataGeneration(db),
    last_reset_at: getSetting(db, 'test_reset_at', null),
    locked: resetLock(db),
  };
}

/**
 * Efface les données de vente. stock : 'restore' (le stock redevient celui d'avant les ventes de test : leurs
 * mouvements sont défaits et effacés) ou 'keep' (stock et mouvements laissés tels quels, pour un inventaire juste après).
 * backupDir : dossier de la sauvegarde faite d'abord, et vérifiée. Renvoie ce qui a été effacé et la sauvegarde.
 */
export function testReset(db, { stock, userId, backupDir, now = new Date() }) {
  if (!['restore', 'keep'].includes(stock)) throw Object.assign(new Error('Choix du stock invalide'), { code: 'INVALID_DATA' });
  const locked = resetLock(db);
  if (locked) throw Object.assign(new Error(locked), { code: 'RESET_LOCKED' });

  mkdirSync(backupDir, { recursive: true });
  // Nom à la milliseconde (pruneBackups lit la date au début du nom) : deux remises de suite ne se marchent pas dessus.
  const backup = join(backupDir, `pos-${now.toISOString().replace(/:/g, '-')}-avant-remise-a-zero.db`);
  db.prepare('VACUUM INTO ?').run(backup);
  checkBackup(backup); // copie illisible : on n'efface rien

  const erased = resetPreview(db);
  tx(db, () => {
    db.exec(ERASED_SCHEMA);
    const at = nowIso(now);
    // Une caisse hors ligne pourrait renvoyer l'ouverture d'une session effacée : elle sera refusée (routes/pos.js).
    run(db, 'INSERT OR IGNORE INTO erased_sessions (id, erased_at) SELECT id, ? FROM cash_sessions', at);
    if (stock === 'restore') {
      const stamp = stampNow();
      for (const m of saleStockMoves(db)) {
        run(db, 'UPDATE stock SET quantity = quantity - ? WHERE product_id = ? AND store_id = ?', m.delta, m.product_id, m.store_id);
        run(db, 'UPDATE products SET updated_at = ? WHERE id = ?', stamp, m.product_id); // caisses et BreakLine suivent
      }
      run(db, `DELETE FROM stock_moves WHERE kind IN (${SALE_KINDS_SQL})`);
    }
    for (const table of TABLES) if (exists(db, table)) run(db, `DELETE FROM ${table}`);
    run(db, 'UPDATE products SET sales_30d = 0 WHERE sales_30d <> 0'); // fréquence de vente : recalculée sur les vraies ventes
    setSetting(db, 'data_generation', dataGeneration(db) + 1);
    setSetting(db, 'test_reset_at', at);
    setSetting(db, 'test_reset_by', userId);
  });
  return { erased, stock, backup, generation: dataGeneration(db) };
}

/** Session effacée par une remise à zéro : son ouverture renvoyée par une caisse est refusée. */
export const erasedSession = (db, id) => exists(db, 'erased_sessions') && !!get(db, 'SELECT id FROM erased_sessions WHERE id = ?', id);
