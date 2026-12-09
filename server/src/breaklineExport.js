// Export unique du catalogue du POS vers BreakLine (npm run breakline:export) : met en file d'envoi tous les articles
// actifs, à la pièce, pas encore reliés. Le serveur en marche les envoie ensuite (src/breakline.js). Relançable : un
// article déjà en file n'est pas ajouté deux fois.
import { all, tx } from './db.js';
import { ensureSchema, queueProduct } from './breakline.js';

/** Nom comparable : sans casse, sans accents, espaces réduits. */
const comparable = (name) => name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ online?: boolean, dryRun?: boolean }} options online : proposés en précommande (non par défaut)
 */
export function exportCatalog(db, { online = false, dryRun = false } = {}) {
  ensureSchema(db);
  const local = all(db, `SELECT id, code, name, unit FROM products
    WHERE active = 1 AND source IS NULL AND price_ttc > 0 ORDER BY code`);
  const queued = new Set(all(db, "SELECT product_id FROM breakline_product_outbox WHERE status = 'pending'").map((r) => r.product_id));
  const toQueue = local.filter((p) => p.unit === 'unit' && !queued.has(p.id));
  // Articles saisis à la main dans BreakLine qui ont le même nom qu'un article du POS : BreakLine ne les relie que par le
  // code-barres, ils seraient en double sur le site de précommande. À vérifier (ou supprimer côté BreakLine) avant.
  const remote = new Map(all(db, "SELECT name FROM products WHERE source = 'breakline' AND active = 1").map((p) => [comparable(p.name), p.name]));
  const sameNames = toQueue.filter((p) => remote.has(comparable(p.name))).map((p) => ({ code: p.code, name: p.name }));
  const report = {
    candidates: toQueue.length,
    weighed: local.filter((p) => p.unit !== 'unit').length,
    already_queued: local.filter((p) => queued.has(p.id)).length,
    same_names: sameNames,
    queued: 0,
  };
  if (dryRun) return report;
  tx(db, () => {
    for (const p of toQueue) if (queueProduct(db, p.id, { online }).ok) report.queued += 1;
  });
  return report;
}
