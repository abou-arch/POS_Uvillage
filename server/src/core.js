// Fonctions partagées par les routes de la caisse et du back-office : magasins d'un utilisateur, stock, documents.
import { randomUUID } from 'node:crypto';
import { all, fromMilli, get, nowIso, run, stampNow } from './db.js';
import { allows } from './permissions.js';
import { fail } from './validate.js';

/** Magasins (actifs) d'un utilisateur : tous avec la permission store.all (admin), ceux auxquels il est rattaché sinon. */
export function storeIdsOf(db, user) {
  const rows = allows(db, user, 'store.all')
    ? all(db, 'SELECT id FROM stores WHERE active = 1 ORDER BY id')
    : all(db, `SELECT s.id FROM stores s JOIN user_stores us ON us.store_id = s.id
      WHERE us.user_id = ? AND s.active = 1 ORDER BY s.id`, user.id);
  return rows.map((r) => r.id);
}

/** Magasin hors de ceux de l'utilisateur → 403 (docs/SECURITE.md, proposition 1). */
export function requireStore(req, storeId) {
  if (!req.user.store_ids.includes(storeId)) fail(403, 'FORBIDDEN', 'Magasin non autorisé');
}

/** Magasin tel que la caisse le reçoit à la connexion (§2), avec ses caisses actives. */
export function publicStore(db, s) {
  return {
    id: s.id,
    name: s.name,
    closing_difference_threshold: s.closing_difference_threshold,
    cashier_max_discount_percent: s.cashier_max_discount_percent,
    cashier_max_discount: s.cashier_max_discount,
    allow_out_of_stock: s.allow_out_of_stock === 1, // contrat 0.11
    registers: all(db, 'SELECT id, name FROM registers WHERE store_id = ? AND active = 1 ORDER BY name, id', s.id),
  };
}

let stockHook = null;
/** Fonction appelée dans la foulée de chaque mouvement de stock (même transaction) : sert à la connexion BreakLine. */
export const setStockHook = (fn) => { stockHook = fn; };

let productHook = null;
/** Fonction appelée après la création d'un article (caisse ou back-office) : sert à l'envoyer à BreakLine. */
export const setProductHook = (fn) => { productHook = fn; };
/** À appeler juste après l'INSERT d'un article. `online` : proposé en précommande sur BreakLine. */
export const productCreated = (db, productId, { online = true } = {}) => productHook?.(db, productId, { online });

/**
 * Mouvement de stock : la quantité du magasin change de `delta` millièmes, le mouvement est tracé, et l'article est
 * marqué modifié (la caisse reçoit le nouveau stock à sa prochaine synchro, `updated_since`). Renvoie le nouveau stock.
 * `external` : le mouvement vient d'une synchro (BreakLine), il ne doit pas être renvoyé à son origine.
 */
export function moveStock(db, { productId, storeId, delta, kind, refId = null, note = null, userId = null, at = nowIso(), external = false }) {
  if (delta === 0) return null;
  const product = get(db, 'SELECT id, stock_tracked FROM products WHERE id = ?', productId);
  if (!product) return null; // article inconnu (supprimé depuis une vente hors ligne) : rien à bouger
  if (product.stock_tracked === 0) return null; // stock non suivi (pain du jour) : ni mouvement ni rupture
  const moveId = randomUUID();
  run(db, `INSERT INTO stock (product_id, store_id, quantity) VALUES (?, ?, ?)
    ON CONFLICT(product_id, store_id) DO UPDATE SET quantity = quantity + excluded.quantity`, productId, storeId, delta);
  run(db, `INSERT INTO stock_moves (id, product_id, store_id, delta, kind, ref_id, note, user_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, moveId, productId, storeId, delta, kind, refId, note, userId, at);
  run(db, 'UPDATE products SET updated_at = ? WHERE id = ?', stampNow(), productId);
  if (!external) stockHook?.(db, { moveId, productId, storeId, delta, kind });
  const left = get(db, 'SELECT quantity FROM stock WHERE product_id = ? AND store_id = ?', productId, storeId).quantity;
  // Arrivage qui ramène le stock à zéro ou plus : les ventes hors stock de cet article sont couvertes, régularisées
  // sans passer par le back-office.
  if (kind === 'receipt' && delta > 0 && left >= 0) {
    run(db, `UPDATE out_of_stock_lines SET resolved_at = ?, resolved_by = ?, resolved_note = ?
      WHERE product_id = ? AND store_id = ? AND resolved_at IS NULL AND created_at <= ?`,
    at, userId ?? 'system', `Arrivage reçu : stock revenu à ${fromMilli(left)}`, productId, storeId, at);
  }
  return left;
}

/** Préfixe des codes-barres générés pour les articles du magasin sans code fabricant (EAN-13 « 29… », usage interne GS1). */
export const INTERNAL_BARCODE_PREFIX = '29';

/** EAN-13 interne suivant (« 29 » + 10 chiffres + clé), jamais déjà porté par un article. */
export function nextInternalBarcode(db) {
  const last = get(db, `SELECT MAX(CAST(substr(barcode, 3, 10) AS INTEGER)) AS n FROM products
    WHERE barcode GLOB '${INTERNAL_BARCODE_PREFIX}[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'`).n ?? 0;
  return internalBarcode(last + 1);
}

/** n-ième code interne : « 29 » + n sur 10 chiffres + clé de contrôle EAN-13. */
export function internalBarcode(n) {
  const body = INTERNAL_BARCODE_PREFIX + String(n).padStart(10, '0');
  const sum = [...body].reduce((t, d, i) => t + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return body + ((10 - (sum % 10)) % 10);
}

/** Heure de retour d'un article épuisé (0.37) encore à venir à l'instant `now`, sinon null. */
export function activeUntil(until, now = Date.now()) {
  if (typeof until !== 'string') return null;
  const t = Date.parse(until);
  return Number.isFinite(t) && t > now ? until : null;
}

/** Article tel que la caisse le reçoit (§3), avec le stock du magasin demandé. */
export function publicProduct(p) {
  return {
    id: p.id, code: p.code, barcode: p.barcode, name: p.name, name_ar: p.name_ar, category_id: p.category_id, brand_id: p.brand_id,
    price_ttc: p.price_ttc, tva_rate: p.tva_rate, unit: p.unit, image_url: p.image_url, stock: fromMilli(p.stock ?? 0),
    stock_alert: p.stock_alert, expiry_date: p.expiry_date, active: p.active === 1, updated_at: p.updated_at,
    stock_tracked: p.stock_tracked !== 0, sales_30d: p.sales_30d ?? 0,
    promo_price: p.promo_price ?? null, promo_start: p.promo_start ?? null, promo_end: p.promo_end ?? null,
    // Épinglé dans le magasin demandé (0.23) : seulement quand la requête l'a lu, pour ne pas effacer l'épingle ailleurs.
    ...('pinned_at' in p ? { pinned_at: p.pinned_at ?? null } : {}),
    // Épuisé pour l'instant dans ce magasin (0.37) : heure de retour encore à venir, sinon null (soldOut.js).
    ...('sold_out_until' in p ? { sold_out_until: activeUntil(p.sold_out_until) } : {}),
  };
}

/** Promotion en cours à l'instant `at` (contrat 0.17) : prix promo sous le prix, entre ses dates (vides : sans limite). */
export function promoActive(p, at = new Date()) {
  if (!Number.isInteger(p.promo_price) || p.promo_price <= 0 || p.promo_price >= p.price_ttc) return false;
  const t = at.getTime();
  return (!p.promo_start || Date.parse(p.promo_start) <= t) && (!p.promo_end || t < Date.parse(p.promo_end));
}

export const parseDoc = (row) => (row ? JSON.parse(row.doc) : null);

/**
 * Peut donner son accord dans ce magasin (§11) : permission approval.grant, et rattaché au magasin (ou tous les
 * magasins, store.all). `user` : { id, role, role_id }.
 */
export function canApprove(db, user, storeId) {
  if (!allows(db, user, 'approval.grant', { storeId })) return false;
  if (allows(db, user, 'store.all')) return true;
  return Boolean(get(db, 'SELECT 1 AS ok FROM user_stores WHERE user_id = ? AND store_id = ?', user.id, storeId));
}

/** Responsable du magasin ? Sinon l'opération est acceptée (elle a eu lieu) et signalée au back-office (§11). */
export function approvalWarning(db, approvedBy, storeId) {
  if (approvedBy === undefined || approvedBy === null) return 0;
  const user = get(db, 'SELECT id, role, role_id FROM users WHERE id = ?', approvedBy);
  return user && canApprove(db, user, storeId) ? 0 : 1;
}

/**
 * Reste dû d'un client : crédit des ventes encaissées − crédit rendu par les retours − règlements reçus.
 * Négatif : le client a trop payé (avoir).
 */
export function customerBalance(db, customerId) {
  const sold = get(db, `SELECT COALESCE(SUM(credit), 0) AS n FROM sales WHERE customer_id = ? AND status = 'completed'`, customerId).n;
  const refunded = get(db, 'SELECT COALESCE(SUM(credit), 0) AS n FROM refunds WHERE customer_id = ?', customerId).n;
  const paid = get(db, 'SELECT COALESCE(SUM(amount), 0) AS n FROM customer_payments WHERE customer_id = ?', customerId).n;
  return sold - refunded - paid;
}
