// Arrivages saisis à la caisse (contrat 0.14 proposé, §3 et §12).
//
// Le fournisseur livre quand le responsable du stock n'est pas là : la marchandise part sur l'étagère, mais sans entrée
// de stock l'article reste en rupture à la caisse et sur BreakLine. Le caissier enregistre donc ce qu'il range (article,
// quantité) : le stock monte tout de suite, et le miroir BreakLine l'envoie à son passage suivant.
//
// Un arrivage reste « à rattacher » jusqu'à ce qu'un responsable, au back-office, le rattache à la facture du
// fournisseur (POST /api/admin/purchases avec reception_ids) ou le clôture sans facture. Le stock n'est jamais compté
// deux fois : la facture rattachée ne bouge que les écarts entre ses quantités et celles de l'arrivage.
import { moveStock, requireStore } from '../core.js';
import { all, fromMilli, get, nowIso, run, toMilli, tx } from '../db.js';
import { clean, fail, fitsUnit, isQuantity, isUuid } from '../validate.js';
import { flagForReview, requireCan } from '../permissions.js';
import { inList, pageOf, periodOf, storesOf } from './common.js';

/** Lignes d'un arrivage au plus (une livraison de grossiste tient largement dedans). */
export const MAX_RECEPTION_LINES = 200;
/** Quantité d'une ligne au plus (pièces ou kg) : au-delà, faute de frappe probable (« 1200 » pour « 12 »). */
export const MAX_RECEPTION_QUANTITY = 1000;
/** Arrivages rattachés à une même facture au plus. */
export const MAX_LINKED_RECEPTIONS = 20;

const SELECT = `SELECT r.*, st.name AS store_name, u.name AS created_by_name, cu.name AS closed_by_name, p.number AS purchase_number,
  (SELECT COUNT(*) FROM reception_lines rl WHERE rl.reception_id = r.id) AS lines_count
  FROM receptions r LEFT JOIN stores st ON st.id = r.store_id LEFT JOIN users u ON u.id = r.created_by
  LEFT JOIN users cu ON cu.id = r.closed_by LEFT JOIN purchases p ON p.id = r.purchase_id`;

/** État lisible : à rattacher, rattaché à une facture, clôturé sans facture. */
const statusOf = (r) => (r.purchase_id ? 'linked' : r.closed_at ? 'closed' : 'open');

function receptionRow(r) {
  return {
    id: r.id, number: r.number, store_id: r.store_id, store_name: r.store_name ?? r.store_id, supplier_name: r.supplier_name,
    note: r.note, created_by: r.created_by, created_by_name: r.created_by_name ?? r.created_by, created_at: r.created_at,
    status: statusOf(r), purchase_id: r.purchase_id, purchase_number: r.purchase_number ?? null, closed_at: r.closed_at,
    closed_by_name: r.closed_by_name ?? null, closed_note: r.closed_note, lines_count: r.lines_count,
  };
}

function receptionLines(db, id) {
  return all(db, `SELECT rl.line, rl.product_id, rl.quantity, p.code, p.barcode, p.name, p.unit, p.cost_price
    FROM reception_lines rl LEFT JOIN products p ON p.id = rl.product_id WHERE rl.reception_id = ? ORDER BY rl.line`, id)
    .map((l) => ({ ...l, code: l.code ?? '', name: l.name ?? '', unit: l.unit ?? 'unit', quantity: fromMilli(l.quantity) }));
}

export function receptionDetail(db, id) {
  const r = get(db, `${SELECT} WHERE r.id = ?`, id);
  return r ? { reception: receptionRow(r), lines: receptionLines(db, id) } : null;
}

/** Lignes envoyées par la caisse : article connu et suivi en stock, quantité conforme à son unité et vraisemblable. */
function lineFields(db, lines) {
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > MAX_RECEPTION_LINES) {
    fail(400, 'INVALID_DATA', `Entre 1 et ${MAX_RECEPTION_LINES} lignes`);
  }
  if (new Set(lines.map((l) => l?.product_id)).size !== lines.length) fail(400, 'INVALID_DATA', 'Un article apparaît deux fois');
  return lines.map((l, index) => {
    const p = l && typeof l.product_id === 'string' && get(db, 'SELECT id, unit, active, stock_tracked FROM products WHERE id = ?', l.product_id);
    if (!p || p.active !== 1) fail(422, 'PRODUCT_UNKNOWN', 'Article inconnu ou désactivé', { line_index: index });
    if (p.stock_tracked === 0) fail(422, 'STOCK_NOT_TRACKED', 'Article sans suivi de stock : rien à recevoir', { line_index: index });
    if (!isQuantity(l.quantity) || l.quantity > MAX_RECEPTION_QUANTITY || !fitsUnit(p.unit, l.quantity)) {
      fail(400, 'INVALID_QUANTITY', p.unit === 'unit' ? `Quantité entière de 1 à ${MAX_RECEPTION_QUANTITY}` : 'Quantité invalide (3 décimales au plus)',
        { line_index: index });
    }
    return { product_id: p.id, quantity: l.quantity };
  });
}

/**
 * Contrôle d'un arrivage saisi à la caisse : permission stock.reception (seul) et sa limite de quantité par ligne
 * (max_quantity, 0.19). Renvoie les lignes propres. À appeler avant d'écrire quoi que ce soit.
 */
export function checkReception(db, req, storeId, rawLines) {
  const granted = requireCan(db, req, 'stock.reception', { storeId, message: 'Saisie d’arrivage non autorisée' });
  const lines = lineFields(db, rawLines);
  const limit = granted.limits?.max_quantity;
  if (Number.isSafeInteger(limit)) {
    const index = lines.findIndex((l) => l.quantity > limit);
    if (index !== -1) {
      fail(403, 'LIMIT_EXCEEDED', `Quantité au-delà de votre limite (${limit}) : un responsable saisit cet arrivage`, { line_index: index });
    }
  }
  return lines;
}

/**
 * Enregistre un arrivage de la caisse (dans la transaction de l'appelant) : le stock monte tout de suite (mouvement
 * « receipt »), l'arrivage reste « à rattacher » à la facture du fournisseur. `lines` déjà contrôlées ou brutes.
 */
export function createReception(db, req, { id, storeId, lines: rawLines, supplierName = null, note = null, checked = false }) {
  const lines = checked ? rawLines : checkReception(db, req, storeId, rawLines);
  const seq = get(db, 'SELECT COALESCE(MAX(CAST(substr(number, 5) AS INTEGER)), 0) + 1 AS n FROM receptions').n;
  const number = `ARR-${String(seq).padStart(6, '0')}`;
  const at = nowIso();
  run(db, `INSERT INTO receptions (id, number, store_id, supplier_name, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id, number, storeId, clean(supplierName, 100), clean(note), req.user.id, at);
  lines.forEach((l, i) => {
    run(db, 'INSERT INTO reception_lines (reception_id, line, product_id, quantity) VALUES (?, ?, ?, ?)',
      id, i + 1, l.product_id, toMilli(l.quantity));
    moveStock(db, { productId: l.product_id, storeId, delta: toMilli(l.quantity), kind: 'receipt', refId: id,
      note: `Arrivage ${number} (caisse, à rattacher)`, userId: req.user.id, at });
  });
  flagForReview(db, req.user, 'stock.reception', { storeId, ref: `reception:${id}`,
    summary: `Arrivage ${number} saisi à la caisse (${lines.length} article${lines.length > 1 ? 's' : ''})` });
  return number;
}

/** Routes de la caisse (/api/receptions) : tout utilisateur du magasin, caissier compris. */
export function receptionPosRoutes(r, db) {
  // Arrivages du jour du magasin (les 24 dernières heures) : la caisse les montre pour éviter de saisir deux fois la
  // même livraison.
  r.get('/receptions', (req, res) => {
    const storeId = String(req.query.store_id ?? '');
    requireStore(req, storeId);
    const since = nowIso(new Date(Date.now() - 86_400_000));
    const rows = all(db, `${SELECT} WHERE r.store_id = ? AND r.created_at >= ? ORDER BY r.created_at DESC LIMIT 50`, storeId, since);
    res.json(rows.map((row) => ({ ...receptionRow(row), lines: receptionLines(db, row.id) })));
  });

  // Enregistrement : le stock monte tout de suite (mouvement « receipt »). Idempotent par id : un double clic ou une
  // réponse perdue renvoient l'arrivage déjà enregistré, sans recompter le stock.
  r.post('/receptions', (req, res) => {
    const b = req.body ?? {};
    if (!isUuid(b.id)) fail(400, 'INVALID_DATA', 'id : UUID généré par la caisse');
    const known = receptionDetail(db, b.id);
    if (known) {
      requireStore(req, known.reception.store_id);
      return res.json({ ...known, status: 'duplicate' });
    }
    requireStore(req, String(b.store_id ?? ''));
    tx(db, () => createReception(db, req, { id: b.id, storeId: b.store_id, lines: b.lines, supplierName: b.supplier_name, note: b.note }));
    res.status(201).json({ ...receptionDetail(db, b.id), status: 'created' });
  });
}

/** Routes du back-office (/api/admin/receptions), déjà réservées aux responsables. */
export function receptionAdminRoutes(r, db) {
  // status=open (défaut) : tous les arrivages à rattacher, sans limite de date ; linked, closed ou all : sur la période.
  r.get('/receptions', (req, res) => {
    const storeIds = storesOf(req);
    const status = String(req.query.status ?? 'open');
    if (!['open', 'linked', 'closed', 'all'].includes(status)) fail(400, 'INVALID_DATA', 'status : open, linked, closed ou all');
    const where = [`r.store_id IN (${inList(storeIds)})`];
    const params = [...storeIds];
    if (status === 'open') where.push('r.purchase_id IS NULL AND r.closed_at IS NULL');
    else {
      const { from, to } = periodOf(req);
      where.push('r.created_at >= ? AND r.created_at < ?');
      params.push(from, to);
      if (status === 'linked') where.push('r.purchase_id IS NOT NULL');
      if (status === 'closed') where.push('r.purchase_id IS NULL AND r.closed_at IS NOT NULL');
    }
    const { limit, offset } = pageOf(req);
    const total = get(db, `SELECT COUNT(*) AS n FROM receptions r WHERE ${where.join(' AND ')}`, ...params).n;
    const rows = all(db, `${SELECT} WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
    res.json({ total, rows: rows.map((row) => ({ ...receptionRow(row), lines: receptionLines(db, row.id) })) });
  });

  r.get('/receptions/:id', (req, res) => {
    const detail = receptionDetail(db, req.params.id);
    if (!detail || !req.user.store_ids.includes(detail.reception.store_id)) fail(404, 'NOT_FOUND', 'Arrivage introuvable');
    res.json(detail);
  });

  // Clôture sans facture (livraison sans facture, bon de livraison seul…) : motif obligatoire, le stock ne bouge pas.
  // Une erreur de quantité se corrige à part, par un ajustement motivé.
  r.post('/receptions/:id/close', (req, res) => {
    const detail = receptionDetail(db, req.params.id);
    if (!detail || !req.user.store_ids.includes(detail.reception.store_id)) fail(404, 'NOT_FOUND', 'Arrivage introuvable');
    const note = clean(req.body?.note ?? '', 200);
    if (!note) fail(400, 'NOTE_REQUIRED', 'Motif obligatoire');
    if (detail.reception.status !== 'open') fail(409, 'RECEPTION_NOT_OPEN', 'Arrivage déjà rattaché ou clôturé');
    run(db, 'UPDATE receptions SET closed_at = ?, closed_by = ?, closed_note = ? WHERE id = ? AND purchase_id IS NULL AND closed_at IS NULL',
      nowIso(), req.user.id, note, detail.reception.id);
    res.json(receptionDetail(db, detail.reception.id));
  });
}

/**
 * Arrivages à rattacher à une facture d'achat : ouverts, du même magasin. Renvoie les quantités déjà entrées en stock,
 * par article, en millièmes. À appeler dans la transaction de la facture.
 */
export function openReceptions(db, ids, storeId) {
  if (ids === undefined || ids === null) return { ids: [], received: new Map() };
  if (!Array.isArray(ids) || ids.length > MAX_LINKED_RECEPTIONS || new Set(ids).size !== ids.length || !ids.every(isUuid)) {
    fail(400, 'INVALID_DATA', `reception_ids : ${MAX_LINKED_RECEPTIONS} arrivages au plus, sans doublon`);
  }
  const received = new Map();
  for (const id of ids) {
    const r = get(db, 'SELECT id, store_id, purchase_id, closed_at FROM receptions WHERE id = ?', id);
    if (!r || r.store_id !== storeId) fail(422, 'RECEPTION_UNKNOWN', 'Arrivage introuvable dans ce magasin');
    if (r.purchase_id || r.closed_at) fail(409, 'RECEPTION_NOT_OPEN', 'Arrivage déjà rattaché ou clôturé');
    for (const l of all(db, 'SELECT product_id, quantity FROM reception_lines WHERE reception_id = ?', id)) {
      received.set(l.product_id, (received.get(l.product_id) ?? 0) + l.quantity);
    }
  }
  return { ids, received };
}

/**
 * Mouvements de stock d'une facture d'achat (quantités en millièmes). Sans arrivage : chaque ligne entre en stock.
 * Avec arrivages : la marchandise est déjà en stock ; seul l'écart facture − arrivage bouge (ajustement motivé), et un
 * article reçu à la caisse mais absent de la facture est retiré (la facture validée par le responsable fait foi).
 */
export function purchaseStockMoves(invoiceLines, received) {
  const moves = [];
  const invoiced = new Map(invoiceLines.map((l) => [l.product_id, l.quantity]));
  for (const [productId, quantity] of invoiced) {
    const already = received.get(productId);
    if (already === undefined) moves.push({ productId, delta: quantity, kind: 'receipt', gap: false });
    else if (quantity !== already) moves.push({ productId, delta: quantity - already, kind: 'adjustment', gap: true });
  }
  for (const [productId, already] of received) {
    if (!invoiced.has(productId)) moves.push({ productId, delta: -already, kind: 'adjustment', gap: true });
  }
  return moves;
}

/** Arrivages rattachés : marqués avec la facture. */
export function linkReceptions(db, ids, purchaseId) {
  for (const id of ids) run(db, 'UPDATE receptions SET purchase_id = ? WHERE id = ?', purchaseId, id);
}
