// Perte, casse, périmé à la caisse, bouton « Perte » (contrat 0.20).
//
// Un article cassé, périmé, abîmé ou volé sort du stock avec son motif, au lieu de finir en écart d'inventaire
// inexpliqué. Permission stock.loss : seul, ou avec le PIN d'un responsable (niveau « avec accord », ou quantité
// au-delà de la limite max_quantity). Une quantité inhabituelle (plus que le stock enregistré, ou beaucoup d'un coup)
// demande une confirmation explicite, puis part dans la file « à vérifier ».
//
// En ligne seulement : la perte se compare au stock du moment.
import { canApprove, moveStock, requireStore } from '../core.js';
import { fromMilli, get, nowIso, run, toMilli, tx } from '../db.js';
import { can, flagForReview, isAllowed } from '../permissions.js';
import { clean, fail, fitsUnit, isOptId, isQuantity, isUuid } from '../validate.js';

/** Motifs d'une perte, et leur libellé (le même à la caisse). */
export const LOSS_REASONS = {
  broken: 'Cassé',
  expired: 'Périmé',
  damaged: 'Abîmé, invendable',
  stolen: 'Volé ou disparu',
  other: 'Autre',
};

/** Quantité d'une perte au plus (pièces ou kg) : au-delà, faute de frappe probable. */
export const MAX_LOSS_QUANTITY = 1000;
/** Au-delà de cette quantité d'un coup (pièces, ou kg), la perte demande une confirmation. */
export const LOSS_CONFIRM_ABOVE = { unit: 20, kg: 10 };

/**
 * Perte inhabituelle, à confirmer ? Plus que le stock enregistré, ou beaucoup d'un coup. Quantités en millièmes.
 * Renvoie la raison, ou null.
 */
export function unusualLoss({ unit, quantity, stock }) {
  if (quantity > Math.max(stock, 0)) return 'more_than_stock';
  if (quantity > (unit === 'kg' ? LOSS_CONFIRM_ABOVE.kg : LOSS_CONFIRM_ABOVE.unit) * 1000) return 'large';
  return null;
}

function lossResult(db, row) {
  const p = get(db, 'SELECT name, unit FROM products WHERE id = ?', row.product_id);
  const stock = get(db, 'SELECT quantity FROM stock WHERE product_id = ? AND store_id = ?', row.product_id, row.store_id)?.quantity ?? 0;
  return {
    id: row.id, store_id: row.store_id, product_id: row.product_id, name: p?.name ?? '', unit: p?.unit ?? 'unit',
    quantity: fromMilli(row.quantity), reason: row.reason, note: row.note, stock_before: fromMilli(row.stock_before),
    stock: fromMilli(stock), flagged: row.flagged === 1, approved_by: row.approved_by, created_at: row.created_at,
  };
}

/** Routes de la caisse (/api/stock-losses). */
export function stockLossPosRoutes(r, db) {
  r.post('/stock-losses', (req, res) => {
    const b = req.body ?? {};
    if (!isUuid(b.id)) fail(400, 'INVALID_DATA', 'id : UUID généré par la caisse');
    const known = get(db, 'SELECT * FROM stock_losses WHERE id = ?', b.id);
    if (known) {
      requireStore(req, known.store_id);
      return res.json({ ...lossResult(db, known), status: 'duplicate' });
    }
    const storeId = String(b.store_id ?? '');
    requireStore(req, storeId);
    if (!isOptId(b.approved_by)) fail(400, 'INVALID_DATA', 'approved_by invalide');

    const p = typeof b.product_id === 'string' && get(db, 'SELECT id, name, unit, active, stock_tracked FROM products WHERE id = ?', b.product_id);
    if (!p || p.active !== 1) fail(422, 'PRODUCT_UNKNOWN', 'Article inconnu ou désactivé');
    if (p.stock_tracked === 0) fail(422, 'STOCK_NOT_TRACKED', 'Article sans suivi de stock : rien à sortir');
    if (!isQuantity(b.quantity) || b.quantity > MAX_LOSS_QUANTITY || !fitsUnit(p.unit, b.quantity)) {
      fail(400, 'INVALID_QUANTITY', p.unit === 'kg' ? `Poids en kg (3 décimales au plus), ${MAX_LOSS_QUANTITY} au plus`
        : `Nombre de pièces entier, de 1 à ${MAX_LOSS_QUANTITY}`);
    }
    if (!Object.hasOwn(LOSS_REASONS, b.reason)) fail(400, 'INVALID_DATA', `Motif : ${Object.keys(LOSS_REASONS).join(', ')}`);
    const note = clean(b.note ?? '', 200);
    if (b.reason === 'other' && !note) fail(400, 'NOTE_REQUIRED', 'Motif « Autre » : dites ce qui s’est passé');

    // Permission stock.loss : seul dans sa limite, sinon avec le PIN d'un responsable du magasin (approved_by).
    const granted = can(db, req.user, 'stock.loss', { storeId });
    const limit = granted.limits?.max_quantity;
    const overLimit = Number.isSafeInteger(limit) && b.quantity > limit;
    const approver = b.approved_by ? get(db, 'SELECT id, role, role_id FROM users WHERE id = ?', b.approved_by) : null;
    const approvable = granted.level === 'approval' || (isAllowed(granted.level) && overLimit);
    const approved = approvable && approver !== null && canApprove(db, approver, storeId);
    if (!approved) {
      if (granted.level === 'deny') fail(403, 'FORBIDDEN', 'Perte non autorisée : demandez à un responsable');
      if (granted.level === 'approval') fail(403, 'FORBIDDEN', 'Perte : PIN d’un responsable du magasin nécessaire');
      if (overLimit) fail(403, 'LIMIT_EXCEEDED', `Quantité au-delà de votre limite (${limit}) : PIN d’un responsable nécessaire`);
    }
    if (get(db, "SELECT id FROM inventories WHERE store_id = ? AND status = 'open'", storeId)) {
      fail(409, 'INVENTORY_OPEN', 'Un inventaire est en cours au back-office : la perte se compte sur sa feuille');
    }

    const quantity = toMilli(b.quantity);
    const row = tx(db, () => {
      const before = get(db, 'SELECT quantity FROM stock WHERE product_id = ? AND store_id = ?', p.id, storeId)?.quantity ?? 0;
      const unusual = unusualLoss({ unit: p.unit, quantity, stock: before });
      if (unusual && b.confirmed !== true) {
        fail(409, 'CONFIRM_NEEDED', unusual === 'more_than_stock'
          ? `Plus que le stock enregistré (${fromMilli(before)}) : confirmez la quantité`
          : `${b.quantity} d’un coup : confirmez la quantité`, { reason: unusual, stock: fromMilli(before) });
      }
      const at = nowIso();
      const label = LOSS_REASONS[b.reason];
      moveStock(db, { productId: p.id, storeId, delta: -quantity, kind: 'adjustment', refId: b.id, userId: req.user.id, at,
        note: `Perte (${label}) à la caisse${note ? ` : ${note}` : ''}${approved ? ', accord d’un responsable' : ''}` });
      const summary = `Perte de ${p.name} à la caisse : ${fromMilli(quantity)} (${label}${note ? `, ${note}` : ''})`;
      // Perte inhabituelle confirmée : toujours à vérifier, sauf accord d'un responsable sur place.
      const flagged = approved ? false
        : flagForReview(db, req.user, 'stock.loss', { storeId, ref: `stock-loss:${b.id}`, summary, level: unusual ? 'allow_review' : granted.level });
      run(db, `INSERT INTO stock_losses (id, store_id, product_id, quantity, reason, note, stock_before, flagged, user_id,
        approved_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      b.id, storeId, p.id, quantity, b.reason, note || null, before, flagged ? 1 : 0, req.user.id, approved ? approver.id : null, at);
      return get(db, 'SELECT * FROM stock_losses WHERE id = ?', b.id);
    });
    res.status(201).json({ ...lossResult(db, row), status: 'created' });
  });
}
