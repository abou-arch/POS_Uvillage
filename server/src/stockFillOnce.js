// Modification ponctuelle de la base, demandée par le propriétaire : chaque stock à 0 ou négatif passe à 1000.
// Faite une seule fois, au premier démarrage du serveur qui contient ce fichier (réglage « once.stock_fill_1000 »),
// après une sauvegarde de la base. Ce n'est pas une fonctionnalité : on pourra retirer ce fichier une fois passé.
// Chaque article modifié garde un mouvement « ajustement » avec sa note, et BreakLine suit comme pour tout mouvement.
import { moveStock } from './core.js';
import { all, getSetting, nowIso, run, setSetting, toMilli, tx } from './db.js';

export const STOCK_FILL_KEY = 'once.stock_fill_1000';
export const STOCK_FILL_TARGET = toMilli(1000);
export const STOCK_FILL_NOTE = 'Stock à 0 ou négatif mis à 1000 (modification ponctuelle de la base)';

/** Stocks à remplir : articles actifs suivis, dans chaque magasin actif, à 0, négatifs ou jamais créés. */
export const stocksToFill = (db) => all(db, `SELECT p.id AS product_id, s.id AS store_id, COALESCE(k.quantity, 0) AS quantity
  FROM products p CROSS JOIN stores s LEFT JOIN stock k ON k.product_id = p.id AND k.store_id = s.id
  WHERE p.active = 1 AND p.stock_tracked = 1 AND s.active = 1 AND COALESCE(k.quantity, 0) <= 0
  ORDER BY s.id, p.id`);

/**
 * Fait la modification si elle n'a jamais été faite. `skip` : base neuve ou de démonstration, rien à remplir, seulement
 * marquée comme faite. `backup` : appelée avant d'écrire (une erreur arrête tout, rien n'est modifié).
 * Renvoie le nombre de stocks modifiés, ou null si c'était déjà fait.
 */
export function fillStockOnce(db, { skip = false, backup = null, at = nowIso() } = {}) {
  if (getSetting(db, STOCK_FILL_KEY, null)) return null;
  if (skip) {
    setSetting(db, STOCK_FILL_KEY, { at, count: 0, skipped: true });
    return 0;
  }
  backup?.();
  return tx(db, () => {
    const rows = stocksToFill(db);
    for (const r of rows) {
      moveStock(db, { productId: r.product_id, storeId: r.store_id, delta: STOCK_FILL_TARGET - r.quantity, kind: 'adjustment', note: STOCK_FILL_NOTE, at });
      run(db, `UPDATE out_of_stock_lines SET resolved_at = ?, resolved_by = 'system', resolved_note = ?
        WHERE product_id = ? AND store_id = ? AND resolved_at IS NULL`, at, STOCK_FILL_NOTE, r.product_id, r.store_id);
    }
    setSetting(db, STOCK_FILL_KEY, { at, count: rows.length });
    return rows.length;
  });
}
