// Stock provisoire (lancement sans inventaire) : un article est « vérifié » dans un magasin dès qu'il y a été compté
// une fois, par « Recompter » à la caisse (stock_counts) ou dans un inventaire validé du back-office. Avant, son stock
// est une estimation : BreakLine en limite la quantité par commande, le back-office montre ce qu'il reste à compter.
import { all, get } from './db.js';

/** Condition SQL « article p vérifié dans le magasin ? » (paramètres : magasin, magasin). */
export const VERIFIED_SQL = `(EXISTS (SELECT 1 FROM stock_counts sc WHERE sc.product_id = p.id AND sc.store_id = ?)
  OR EXISTS (SELECT 1 FROM inventory_counts ic JOIN inventories i ON i.id = ic.inventory_id
    WHERE ic.product_id = p.id AND i.store_id = ? AND i.status = 'validated'))`;

/**
 * Où en est la vérification : articles suivis, vérifiés, et part des ventes (tickets sur 30 jours) qu'ils représentent,
 * plus les articles à compter en premier (les plus vendus).
 */
export function verificationSummary(db, storeId, limit = 30) {
  const totals = get(db, `SELECT COUNT(*) AS tracked, COALESCE(SUM(${VERIFIED_SQL}), 0) AS verified,
      COALESCE(SUM(p.sales_30d), 0) AS sales, COALESCE(SUM(CASE WHEN ${VERIFIED_SQL} THEN p.sales_30d ELSE 0 END), 0) AS verified_sales
    FROM products p WHERE p.active = 1 AND p.stock_tracked = 1`, storeId, storeId, storeId, storeId);
  const toCount = all(db, `SELECT p.id, p.name, p.sales_30d FROM products p
    WHERE p.active = 1 AND p.stock_tracked = 1 AND NOT ${VERIFIED_SQL}
    ORDER BY p.sales_30d DESC, p.name LIMIT ?`, storeId, storeId, limit);
  return {
    tracked: totals.tracked,
    verified: totals.verified,
    // Part des ventes couverte par un stock vérifié (100 % si rien ne s'est vendu : rien d'urgent).
    sales_share: totals.sales > 0 ? Math.round((totals.verified_sales * 100) / totals.sales) : (totals.tracked === totals.verified ? 100 : 0),
    to_count: toCount.map((r) => ({ product_id: r.id, name: r.name, sales_30d: r.sales_30d ?? 0 })),
  };
}
