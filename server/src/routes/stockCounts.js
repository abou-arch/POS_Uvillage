// Comptage à l'aveugle d'un article à la caisse, « Recompter » (contrat 0.19).
//
// Le caissier compte ce qu'il voit en rayon sans connaître le stock enregistré : il ne peut donc pas « tomber juste »
// en recopiant le chiffre. Si son comptage s'écarte beaucoup du stock enregistré, le serveur ne dit pas de combien ; il
// demande un second comptage (409 RECOUNT_NEEDED). Deux comptages identiques sont enregistrés, et l'écart important part
// dans la file « à vérifier » du responsable. Un comptage proche du stock enregistré passe du premier coup.
//
// En ligne seulement : le stock enregistré bouge à chaque vente, un comptage n'a de sens que comparé au stock du moment.
// Le comptage régularise les ventes hors stock encore ouvertes de l'article dans ce magasin.
import { canApprove, moveStock, requireStore } from '../core.js';
import { fromMilli, get, nowIso, run, toMilli, tx } from '../db.js';
import { can, flagForReview, isAllowed } from '../permissions.js';
import { fail, fitsUnit, isOptId, isUuid } from '../validate.js';

/** Quantité comptée au plus (pièces ou kg) : au-delà, faute de frappe probable. */
export const MAX_COUNTED = 100_000;

/**
 * Écart toléré sans second comptage, en millièmes : 5 % du stock enregistré, au moins 1 pièce (ou 100 g au kg).
 * Au-delà, le caissier recompte avant que le stock ne change.
 */
export function countTolerance(unit, expected) {
  return Math.max(unit === 'kg' ? 100 : 1000, Math.round(Math.abs(expected) * 0.05));
}

/** Second comptage nécessaire ? `previous` : premier comptage (millièmes) ou null. */
export function needsRecount({ unit, expected, counted, previous = null }) {
  if (Math.abs(counted - expected) <= countTolerance(unit, expected)) return false;
  return previous !== counted;
}

const isCount = (v) => typeof v === 'number' && v >= 0 && v <= MAX_COUNTED && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6;

function countResult(db, row) {
  const p = get(db, 'SELECT name, unit FROM products WHERE id = ?', row.product_id);
  const stock = get(db, 'SELECT quantity FROM stock WHERE product_id = ? AND store_id = ?', row.product_id, row.store_id)?.quantity ?? 0;
  return {
    id: row.id, store_id: row.store_id, product_id: row.product_id, name: p?.name ?? '', unit: p?.unit ?? 'unit',
    counted: fromMilli(row.counted), expected: fromMilli(row.expected), delta: fromMilli(row.counted - row.expected),
    stock: fromMilli(stock), recounted: row.recounted === 1, flagged: row.flagged === 1,
    resolved_out_of_stock: row.resolved_out_of_stock, approved_by: row.approved_by, created_at: row.created_at,
  };
}

/** Routes de la caisse (/api/stock-counts). */
export function stockCountPosRoutes(r, db) {
  r.post('/stock-counts', (req, res) => {
    const b = req.body ?? {};
    if (!isUuid(b.id)) fail(400, 'INVALID_DATA', 'id : UUID généré par la caisse');
    const known = get(db, 'SELECT * FROM stock_counts WHERE id = ?', b.id);
    if (known) {
      requireStore(req, known.store_id);
      return res.json({ ...countResult(db, known), status: 'duplicate' });
    }
    const storeId = String(b.store_id ?? '');
    requireStore(req, storeId);
    if (!isOptId(b.approved_by)) fail(400, 'INVALID_DATA', 'approved_by invalide');

    // Permission stock.inventory : seul, ou avec le PIN d'un responsable du magasin (approved_by).
    const granted = can(db, req.user, 'stock.inventory', { storeId });
    const approver = b.approved_by ? get(db, 'SELECT id, role, role_id FROM users WHERE id = ?', b.approved_by) : null;
    const approved = granted.level === 'approval' && approver !== null && canApprove(db, approver, storeId);
    if (!isAllowed(granted.level) && !approved) {
      fail(403, 'FORBIDDEN', granted.level === 'approval' ? 'Comptage : PIN d’un responsable du magasin nécessaire'
        : 'Comptage non autorisé : demandez à un responsable');
    }

    const p = typeof b.product_id === 'string' && get(db, 'SELECT id, name, unit, active, stock_tracked FROM products WHERE id = ?', b.product_id);
    if (!p || p.active !== 1) fail(422, 'PRODUCT_UNKNOWN', 'Article inconnu ou désactivé');
    if (p.stock_tracked === 0) fail(422, 'STOCK_NOT_TRACKED', 'Article sans suivi de stock : rien à compter');
    const unitText = p.unit === 'kg' ? 'Poids en kg (3 décimales au plus)' : 'Nombre de pièces entier';
    if (!isCount(b.counted) || !fitsUnit(p.unit, b.counted)) fail(400, 'INVALID_QUANTITY', `${unitText}, de 0 à ${MAX_COUNTED}`);
    if (b.previous_count !== undefined && b.previous_count !== null && (!isCount(b.previous_count) || !fitsUnit(p.unit, b.previous_count))) {
      fail(400, 'INVALID_QUANTITY', 'previous_count invalide');
    }
    if (get(db, "SELECT id FROM inventories WHERE store_id = ? AND status = 'open'", storeId)) {
      fail(409, 'INVENTORY_OPEN', 'Un inventaire est en cours au back-office : le comptage se fait sur sa feuille');
    }

    const counted = toMilli(b.counted);
    const previous = b.previous_count === undefined || b.previous_count === null ? null : toMilli(b.previous_count);
    const row = tx(db, () => {
      const expected = get(db, 'SELECT quantity FROM stock WHERE product_id = ? AND store_id = ?', p.id, storeId)?.quantity ?? 0;
      if (needsRecount({ unit: p.unit, expected, counted, previous })) {
        fail(409, 'RECOUNT_NEEDED', previous === null
          ? 'Écart important avec le stock enregistré : recomptez l’article avant de valider'
          : 'Les deux comptages ne concordent pas : recomptez une dernière fois', { first: previous === null });
      }
      const at = nowIso();
      const gap = counted - expected;
      const big = Math.abs(gap) > countTolerance(p.unit, expected);
      const sign = gap > 0 ? '+' : '';
      moveStock(db, { productId: p.id, storeId, delta: gap, kind: 'inventory', refId: b.id, userId: req.user.id, at,
        note: `Recompté à la caisse : ${fromMilli(counted)} (écart ${sign}${fromMilli(gap)})${approved ? ', accord d’un responsable' : ''}` });
      const resolved = run(db, `UPDATE out_of_stock_lines SET resolved_at = ?, resolved_by = ?, resolved_note = ?
        WHERE product_id = ? AND store_id = ? AND resolved_at IS NULL AND created_at <= ?`,
      at, req.user.id, `Recompté à la caisse : stock mis à ${fromMilli(counted)}`, p.id, storeId, at).changes;
      const summary = `Comptage de ${p.name} à la caisse : ${fromMilli(counted)} au lieu de ${fromMilli(expected)} (écart ${sign}${fromMilli(gap)})`;
      // Écart important (deux comptages concordants) : toujours à vérifier, sauf accord d'un responsable sur place.
      const flagged = approved ? false
        : flagForReview(db, req.user, 'stock.inventory', { storeId, ref: `stock-count:${b.id}`, summary, level: big ? 'allow_review' : granted.level });
      run(db, `INSERT INTO stock_counts (id, store_id, product_id, counted, expected, recounted, flagged, resolved_out_of_stock,
        user_id, approved_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      b.id, storeId, p.id, counted, expected, previous === null ? 0 : 1, flagged ? 1 : 0, Number(resolved), req.user.id,
      approved ? approver.id : null, at);
      return get(db, 'SELECT * FROM stock_counts WHERE id = ?', b.id);
    });
    res.status(201).json({ ...countResult(db, row), status: 'created' });
  });
}
