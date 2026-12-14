// Routes de la caisse, conformes à pos-caisse/docs/API_CONTRACT.md (contrat 0.7, plus 0.8 proposé) : catalogue, clients,
// règlements, ventes, retours, sessions de caisse, responsables, règles de la balance. Toutes demandent un token (voir app.js).
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { paidByLine, refundLine, saleTotals } from '../../../pos-caisse/src/lib/totals.js';
import { normalizeBarcode } from '../../../pos-caisse/src/lib/barcode.js';
import { currentBreakline, ORDER_CODE, pickupSale, priceToCents, reservePickup } from '../breakline.js';
import { featuresOf } from '../features.js';
import { printingOf } from '../printing.js';
import { soldOutMinutesOf, soldOutPosRoutes } from '../soldOut.js';
import { roundingOf, roundingOfDoc } from '../rounding.js';
import {
  approvalWarning, canApprove, customerBalance, moveStock, parseDoc, productCreated, publicProduct, requireStore,
} from '../core.js';
import {
  allows, audit, can, dh, discountOverLimit, flagForReview, isAllowed, permissionsOf, requireCan,
} from '../permissions.js';
import { dataGeneration, erasedSession } from '../testReset.js';
import { all, get, nowIso, run, stampNow, toMilli, tx } from '../db.js';
import { nextProductCode, productFields } from './admin.js';
import { createReception, receptionDetail, receptionPosRoutes } from './receptions.js';
import { stockCountPosRoutes } from './stockCounts.js';
import { pinPosRoutes } from './pins.js';
import { stockLossPosRoutes } from './stockLosses.js';
import { permissionRequestPosRoutes } from './permissionRequests.js';
import { newId } from './common.js';
import {
  body, clean, creditOf, fail, fitsUnit, isDate, isId, isInt, isNote, isOptId, isQuantity, isText, isUuid, METHODS, REASONS,
  round3, sumOf,
} from '../validate.js';

const LOOKUP_TIMEOUT_MS = 6_000;
const LOOKUP_TTL_MS = 3_600_000;
const LOOKUP_CACHE_SIZE = 500;
const lookupCache = new Map(); // code → { at, value } : un même code n'est demandé à BreakLine qu'une fois par heure

const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const httpsUrl = (v) => (typeof v === 'string' && v.length <= 500 && /^https:\/\/\S+$/.test(v) ? v : null);

/** Ce que BreakLine sait d'un code : { breakline_item, suggestion }, valeurs nettoyées. null partout si pas de réponse. */
async function remoteLookup(bridge, code) {
  const cached = lookupCache.get(code);
  if (cached && Date.now() - cached.at < LOOKUP_TTL_MS) return cached.value;
  let data;
  try {
    data = await Promise.race([
      bridge.lookup(code),
      new Promise((_, reject) => { setTimeout(() => reject(new Error('délai dépassé')), LOOKUP_TIMEOUT_MS).unref?.(); }),
    ]);
  } catch {
    return { breakline_item: null, suggestion: null }; // BreakLine lent ou injoignable : pas de suggestion, c'est tout
  }
  const item = data?.item;
  const s = data?.suggestion;
  const value = {
    breakline_item: item && text(item.name, 255) ? { name: text(item.name, 255), price: text(String(item.price ?? ''), 20) } : null,
    suggestion: s && text(s.name, 255) ? {
      name: text(s.name, 120), // longueur d'un nom d'article du POS
      brand: text(s.brand, 100),
      quantity: text(s.quantity, 50),
      image_url: httpsUrl(s.image_url),
      category_hint: text(s.category_hint, 100),
      source: text(s.source, 40),
    } : null,
  };
  if (value.breakline_item) bridge.sync(); // l'article BreakLine arrive à la caisse sans attendre la synchro suivante
  lookupCache.set(code, { at: Date.now(), value });
  if (lookupCache.size > LOOKUP_CACHE_SIZE) lookupCache.delete(lookupCache.keys().next().value);
  return value;
}

const COUNTED_METHODS = ['cash', 'card', 'mobile', 'qr'];
// Une caisse pas encore mise à jour (ou une clôture en attente hors ligne) n'envoie pas de comptage QR.
const REQUIRED_COUNTS = ['cash', 'card', 'mobile']; // le crédit n'est pas de l'argent reçu (§9)

export function posRoutes(db) {
  const r = Router();

  // --- Catalogue (§3) ----------------------------------------------------------------------------------------

  // image_url (0.27) : photo de la catégorie, grande tuile de la caisse ; null : pictogramme deviné du nom.
  r.get('/categories', (_req, res) => res.json(all(db, 'SELECT id, name, name_ar, image_url FROM categories ORDER BY name')));
  r.get('/brands', (_req, res) => res.json(all(db, 'SELECT id, name FROM brands ORDER BY name')));

  r.get('/products', (req, res) => {
    const storeId = String(req.query.store_id ?? '');
    if (!storeId) fail(400, 'STORE_REQUIRED', 'store_id est obligatoire');
    requireStore(req, storeId);
    const raw = req.query.updated_since ? String(req.query.updated_since) : null;
    if (raw && !isDate(raw)) fail(400, 'INVALID_DATA', 'updated_since invalide');
    const since = raw ? new Date(raw).toISOString() : null; // même format que updated_at : comparaison de textes juste
    const rows = all(db, `SELECT p.*, s.quantity AS stock, pin.pinned_at, so.until AS sold_out_until FROM products p
      LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = ?
      LEFT JOIN product_pins pin ON pin.product_id = p.id AND pin.store_id = ?
      LEFT JOIN product_sold_out so ON so.product_id = p.id AND so.store_id = ?
      WHERE (? IS NULL OR p.updated_at > ?) ORDER BY p.code`, storeId, storeId, storeId, since, since);
    res.json(rows.map(publicProduct));
  });

  // Nouvel article créé à la caisse (caissier compris) : même contrôle que le back-office, code IT suivant si absent.
  r.post('/products', (req, res) => {
    const b = req.body ?? {};
    const storeId = String(b.store_id ?? '');
    if (!storeId) fail(400, 'STORE_REQUIRED', 'store_id est obligatoire');
    requireStore(req, storeId);
    requireCan(db, req, 'catalog.create', { storeId, message: 'Création d’article non autorisée' });
    // Prix d'achat : seulement avec la permission catalog.cost (sinon ignoré).
    const fields = productFields(db, { ...b, code: b.code || nextProductCode(db),
      ...(isAllowed(can(db, req.user, 'catalog.cost', { storeId }).level) ? {} : { cost_price: null }) });
    if (b.is_online !== undefined && typeof b.is_online !== 'boolean') fail(400, 'INVALID_DATA', 'is_online : vrai ou faux');
    // Quantité reçue dès la création (0.19) : un arrivage « à rattacher », enregistré avec l'article, ou rien du tout.
    const reception = b.reception ?? null;
    if (reception !== null) {
      if (typeof reception !== 'object' || !isUuid(reception.id)) fail(400, 'INVALID_DATA', 'reception : { id (UUID), quantity }');
      // Stock non suivi (pain du jour, fait sur place, 0.24) : aucun stock, donc pas de quantité de départ.
      if (!fields.stock_tracked) fail(400, 'INVALID_DATA', 'Stock non suivi : pas de quantité reçue');
      if (receptionDetail(db, reception.id)) fail(409, 'DUPLICATE', 'Arrivage déjà enregistré');
      requireCan(db, req, 'stock.reception', { storeId, message: 'Saisie d’arrivage non autorisée : créez l’article sans quantité' });
    }
    const id = newId('p');
    let receptionNumber = null;
    tx(db, () => {
      run(db, `INSERT INTO products (id, code, barcode, name, name_ar, category_id, brand_id, price_ttc, cost_price, tva_rate, unit, image_url,
        stock_alert, expiry_date, active, stock_tracked, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, fields.code, fields.barcode, fields.name, fields.name_ar, fields.category_id, fields.brand_id, fields.price_ttc, fields.cost_price,
      fields.tva_rate, fields.unit, fields.image_url, fields.stock_alert, fields.expiry_date, 1, fields.stock_tracked ? 1 : 0, stampNow(), nowIso());
      // Envoyé à BreakLine si la connexion est en marche, et seulement avec la permission catalog.online (sinon ignoré).
      productCreated(db, id, { online: b.is_online !== false && isAllowed(can(db, req.user, 'catalog.online', { storeId }).level) });
      flagForReview(db, req.user, 'catalog.create', { storeId, ref: `product:${id}`, summary: `Article créé à la caisse : ${fields.name} (${dh(fields.price_ttc)})` });
      if (reception) {
        receptionNumber = createReception(db, req, { id: reception.id, storeId, lines: [{ product_id: id, quantity: reception.quantity }],
          note: 'Stock de départ, saisi à la création de l’article' });
      }
    });
    const stock = reception ? toMilli(reception.quantity) : 0; // en millièmes, comme la table stock
    res.status(201).json({ ...publicProduct({ ...get(db, 'SELECT * FROM products WHERE id = ?', id), stock }),
      ...(reception ? { reception: { id: reception.id, number: receptionNumber } } : {}) });
  });

  // Code scanné inconnu de la caisse (contrat 0.10) : l'article actif qui le porte (catalogue de la caisse en retard),
  // sinon ce que BreakLine en sait (article BreakLine pas encore reçu, fiche proposée : nom, photo, catégorie).
  // BreakLine lent ou injoignable : réponse sans suggestion, jamais d'erreur ni d'attente de plus de 6 s.
  r.get('/products/lookup', async (req, res) => {
    const storeId = String(req.query.store_id ?? '');
    if (!storeId) fail(400, 'STORE_REQUIRED', 'store_id est obligatoire');
    requireStore(req, storeId);
    const scanned = normalizeBarcode(req.query.barcode);
    if (!scanned.ok) fail(400, 'INVALID_BARCODE', scanned.error);
    if (!scanned.code) fail(400, 'INVALID_BARCODE', 'Code-barres obligatoire');
    const code = scanned.code;
    const local = get(db, `SELECT p.*, s.quantity AS stock FROM products p
      LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = ?
      WHERE lower(p.barcode) = lower(?) AND p.active = 1`, storeId, code);
    const bridge = currentBreakline();
    const body = { code, item: local ? publicProduct(local) : null, breakline_item: null, suggestion: null, breakline_enabled: Boolean(bridge) };
    if (local || !bridge) return res.json(body);
    const remote = await remoteLookup(bridge, code);
    res.json({ ...body, ...remote });
  });

  // Retrait d'une précommande BreakLine : le caissier saisit (ou scanne) le code du client, la commande arrive prête à
  // encaisser, au prix payé par le client. À l'encaissement, le stock réservé n'est pas décompté une seconde fois et
  // Pièces réservées par les précommandes BreakLine pas encore retirées (contrat 0.14) : la caisse prévient avant de
  // vendre au comptoir une pièce réservée. Magasin non relié à BreakLine : rien n'est réservé.
  r.get('/breakline/reservations', (req, res) => {
    const storeId = String(req.query.store_id ?? '');
    if (!storeId) fail(400, 'STORE_REQUIRED', 'store_id est obligatoire');
    requireStore(req, storeId);
    const bridge = currentBreakline();
    if (!bridge?.reservations || bridge.storeId !== storeId) return res.json({ at: null, items: [] });
    res.json(bridge.reservations());
  });

  // BreakLine termine la commande (voir reservePickup dans breakline.js).
  // Commandes à retirer (contrat 0.30) : la liste du bouton « Commandes » de la caisse, relue à chaque synchro.
  r.get('/breakline/orders', (req, res) => {
    const storeId = String(req.query.store_id ?? '');
    if (!storeId) fail(400, 'STORE_REQUIRED', 'store_id est obligatoire');
    requireStore(req, storeId);
    requireCan(db, req, 'breakline.pickup', { storeId, message: 'Retrait des précommandes non autorisé' });
    const bridge = currentBreakline();
    if (!bridge?.pendingOrders || bridge.storeId !== storeId) return res.json({ at: null, orders: [] });
    res.json(bridge.pendingOrders());
  });

  r.get('/breakline/orders/:code', async (req, res) => {
    const storeId = String(req.query.store_id ?? '');
    if (!storeId) fail(400, 'STORE_REQUIRED', 'store_id est obligatoire');
    requireStore(req, storeId);
    requireCan(db, req, 'breakline.pickup', { storeId, message: 'Retrait des précommandes non autorisé' });
    const code = String(req.params.code ?? '').trim().toUpperCase().replace(/^#/, '');
    if (!ORDER_CODE.test(code)) fail(400, 'INVALID_ORDER_CODE', 'Code de commande invalide (6 caractères)');
    const bridge = currentBreakline();
    if (!bridge) fail(503, 'BREAKLINE_DISABLED', 'Ce serveur n’est pas relié à BreakLine');
    if (storeId !== bridge.storeId) fail(422, 'BREAKLINE_OTHER_STORE', 'Les précommandes BreakLine se retirent au magasin relié');
    const already = pickupSale(db, code);
    if (already) fail(409, 'ORDER_ALREADY_COLLECTED', `Commande ${code} déjà encaissée (ticket ${already})`, { sale_number: already });
    let order;
    try {
      order = await bridge.order(code);
    } catch (e) {
      if (e?.status === 404) fail(404, 'ORDER_NOT_FOUND', `Aucune commande ${code} sur BreakLine`);
      fail(503, 'BREAKLINE_UNREACHABLE', 'BreakLine ne répond pas : réessayez dans un instant');
    }
    if (order?.status === 'completed') fail(409, 'ORDER_COMPLETED', `Commande ${code} déjà retirée (terminée sur BreakLine)`);
    const lines = [];
    const missing = [];
    for (const l of Array.isArray(order?.lines) ? order.lines : []) {
      // Échange B2B (0.12) : l'item_id est l'id de l'article au POS (pos_ref chez BreakLine), quelle que soit son origine.
      const local = typeof l?.item_id === 'string' ? get(db, `SELECT p.*, s.quantity AS stock FROM products p
        LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = ?
        WHERE p.id = ? AND (? = 1 OR p.source IN ('breakline', 'linked'))`, storeId, l.item_id, bridge.mode === 'mirror' ? 1 : 0) : null;
      const price = priceToCents(l?.unit_price);
      if (!local || price === null || !Number.isInteger(l.quantity) || l.quantity < 1) {
        missing.push(text(l?.name, 120) ?? '?');
        continue;
      }
      lines.push({ product: publicProduct(local), quantity: l.quantity, unit_price_ttc: price });
    }
    if (missing.length || lines.length === 0) {
      bridge.sync(); // l'article vient d'être créé sur BreakLine : il arrive à la caisse sans attendre la synchro suivante
      fail(409, 'ORDER_ITEMS_NOT_SYNCED', `Articles pas encore reçus de BreakLine (${missing.join(', ')}) : réessayez dans quelques secondes`,
        { missing });
    }
    // Livraison en chambre (0.12) : frais ajoutés aux frais du ticket ; la caisse encaisse sur le compte du livreur,
    // réglé quand il revient avec l'argent (paiement de compte client).
    const deliveryFee = order.fulfillment === 'delivery' ? (priceToCents(order.delivery_fee) ?? 0) : 0;
    const d = order.delivery && typeof order.delivery === 'object' ? order.delivery : null;
    const notes = [];
    if (order.status === 'cancelled') notes.push('Commande annulée ou expirée sur BreakLine : elle sera quand même terminée et son stock repris.');
    if (order.fulfillment === 'delivery') {
      const where = [text(d?.building, 60), d?.room ? `ch. ${text(d.room, 20)}` : null].filter(Boolean).join(', ');
      const courier = text(d?.courier, 120);
      notes.push(`Livraison${where ? ` ${where}` : ''}${courier ? ` par ${courier}` : ''} : frais ${(deliveryFee / 100).toFixed(2)} DH inclus.`
        + ' Encaissez sur le compte client du livreur (il règle au retour).');
    }
    res.json({
      code,
      status: order.status,
      customer: text(order.customer, 120),
      slot: order.slot ?? null,
      total_ttc: priceToCents(order.total),
      warning: notes.length ? notes.join(' ') : null,
      delivery_fee_ttc: deliveryFee,
      lines,
    });
  });

  // Associer un code scanné à un article qui n'en a pas encore (articles repris de Falcon : importés sans code-barres).
  // Un caissier ne remplace jamais un code existant : cela se fait au back-office.
  r.put('/products/:id/barcode', (req, res) => {
    const b = req.body ?? {};
    const storeId = String(b.store_id ?? '');
    if (!storeId) fail(400, 'STORE_REQUIRED', 'store_id est obligatoire');
    requireStore(req, storeId);
    requireCan(db, req, 'catalog.barcode', { storeId, message: 'Association de code-barres non autorisée' });
    const scanned = normalizeBarcode(b.barcode);
    if (!scanned.ok) fail(400, 'INVALID_BARCODE', scanned.error);
    if (!scanned.code) fail(400, 'INVALID_BARCODE', 'Code-barres obligatoire');
    const p = get(db, 'SELECT * FROM products WHERE id = ? AND active = 1', req.params.id);
    if (!p) fail(404, 'NOT_FOUND', 'Article introuvable');
    if (p.barcode) fail(409, 'BARCODE_ALREADY_SET', 'Cet article a déjà un code-barres : modifiez-le au back-office');
    const other = get(db, 'SELECT name FROM products WHERE lower(barcode) = lower(?) AND id <> ? AND active = 1', scanned.code, p.id);
    if (other) fail(409, 'BARCODE_TAKEN', `Code-barres déjà utilisé par « ${other.name} »`);
    run(db, 'UPDATE products SET barcode = ?, updated_at = ? WHERE id = ?', scanned.code, stampNow(), p.id);
    flagForReview(db, req.user, 'catalog.barcode', { storeId, ref: `product:${p.id}`, summary: `Code-barres ${scanned.code} associé à ${p.name}` });
    console.info(`Code-barres ${scanned.code} associé à ${p.code} (${p.name}) par ${req.user.username}.`);
    const row = get(db, `SELECT p.*, s.quantity AS stock FROM products p
      LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = ? WHERE p.id = ?`, storeId, p.id);
    res.json({
      ...publicProduct(row),
      // BreakLine n'a pas de route pour changer le code d'un article existant : il le garde de son côté (voir README).
      ...(p.source ? { breakline_note: 'Code enregistré à la caisse seulement : ajoutez-le aussi dans BreakLine.' } : {}),
    });
  });

  r.get('/stores/:id/approvers', (req, res) => {
    requireStore(req, req.params.id);
    // Ceux qui ont la permission approval.grant dans ce magasin (admin et responsables du magasin) et un PIN.
    const rows = all(db, `SELECT u.id, u.name, u.role, u.role_id, u.pin_hash FROM users u
      WHERE u.active = 1 AND u.pin_hash IS NOT NULL ORDER BY u.name`).filter((u) => canApprove(db, u, req.params.id));
    // grants_directly (0.21) : son PIN donne un droit tout de suite (« Laisser … le faire seul à l'avenir ») ; sinon la
    // demande part à l'administrateur.
    res.json({ approvers: rows.map((u) => ({ user_id: u.id, name: u.name, pin: JSON.parse(u.pin_hash),
      grants_directly: allows(db, u, 'backoffice.permissions') })) });
  });

  // Réglages du magasin relus à chaque synchro (contrat 0.11) : un changement fait au back-office arrive à la
  // caisse sans reconnexion.
  r.get('/stores/:id/settings', (req, res) => {
    requireStore(req, req.params.id);
    const store = get(db, 'SELECT * FROM stores WHERE id = ?', req.params.id);
    if (!store) fail(404, 'NOT_FOUND', 'Magasin introuvable');
    // data_generation : augmente à chaque remise à zéro ; la caisse efface alors ses ventes de test.
    // permissions (0.18) : celles de l'utilisateur dans ce magasin, relues à chaque synchro : un droit donné par
    // l'administrateur arrive à la caisse sans reconnexion.
    // printing (0.25) : impression automatique du ticket de vente, réglée par l'administrateur.
    // rounding (0.26) : arrondi des espèces.
    // features (0.36) : fonctionnalités allumées ou éteintes par l'administrateur (boutons montrés ou non).
    // sold_out_minutes (0.37) : durée d'un article « épuisé » avant son retour automatique.
    res.json({ allow_out_of_stock: store.allow_out_of_stock === 1, printing: printingOf(store), rounding: roundingOf(store),
      features: featuresOf(store), sold_out_minutes: soldOutMinutesOf(store),
      data_generation: dataGeneration(db),
      permissions: permissionsOf(db, req.user, { storeId: req.params.id }) });
  });

  r.get('/stores/:id/barcode-rules', (req, res) => {
    requireStore(req, req.params.id);
    res.json({ rules: all(db, 'SELECT prefix, type, integer_digits, decimal_digits FROM barcode_rules WHERE store_id = ? ORDER BY prefix', req.params.id) });
  });

  // --- Clients (§4) ------------------------------------------------------------------------------------------

  // Recherche bornée (docs/SECURITE.md, proposition 7) : 2 caractères au moins, 20 résultats au plus.
  r.get('/customers', (req, res) => {
    const q = String(req.query.search ?? '').trim().toLowerCase();
    if (q.length < 2) return res.json([]);
    const like = `%${q.replace(/[%_]/g, '')}%`;
    const digits = q.replace(/\D/g, '');
    const local = /^0[5-7]/.test(digits) ? `212${digits.slice(1)}` : digits; // 06… retrouve +2126…
    const rows = all(db, `SELECT id, name, phone, matricule, discount_percent FROM customers
      WHERE lower(name) LIKE ? OR (? <> '' AND (replace(phone, '+', '') LIKE ? OR replace(phone, '+', '') LIKE ? OR matricule LIKE ?))
      ORDER BY name LIMIT 20`, like, digits, `%${digits}%`, `%${local}%`, `%${digits}%`);
    res.json(rows.map((c) => ({ ...c, balance: customerBalance(db, c.id) }))); // 0.8 : reste dû (§4)
  });

  r.post('/customers', (req, res) => {
    const b = req.body ?? {};
    if (b.id !== undefined && !isUuid(b.id)) fail(400, 'INVALID_DATA', 'id invalide');
    const known = b.id ? get(db, 'SELECT id, name, phone, matricule, discount_percent FROM customers WHERE id = ?', b.id) : null;
    if (known) return res.status(200).json({ ...known, balance: customerBalance(db, known.id) });
    const customer = customerFields(b);
    requireCan(db, req, 'customer.create', { message: 'Création de client non autorisée' });
    // Client spécial : seul un responsable (le propriétaire) fixe une remise (permission customer.special).
    if (customer.discount_percent !== null) {
      const granted = requireCan(db, req, 'customer.special', { message: 'Seul un responsable crée un client spécial' });
      const max = granted.limits.max_percent;
      if (Number.isInteger(max) && customer.discount_percent > max) fail(403, 'FORBIDDEN', `Remise du client : ${max} % au plus`);
    }
    const id = b.id ?? randomUUID();
    const now = nowIso();
    run(db, 'INSERT INTO customers (id, name, phone, matricule, discount_percent, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, customer.name, customer.phone, customer.matricule, customer.discount_percent, now, now);
    if (customer.discount_percent !== null) {
      flagForReview(db, req.user, 'customer.special', { ref: `customer:${id}`, summary: `Client spécial créé : ${customer.name} (${customer.discount_percent} %)` });
    } else {
      flagForReview(db, req.user, 'customer.create', { ref: `customer:${id}`, summary: `Client créé : ${customer.name}` });
    }
    res.status(201).json({ id, ...customer, balance: 0 });
  });

  // Règlement d'une dette à la caisse (0.8, §4) : idempotent par id ; compté dans les attendus de sa session (§9). Fait
  // hors ligne, il est accepté même si la session est clôturée ou s'il dépasse le reste dû : signalé au back-office.
  r.post('/customer-payments', (req, res) => {
    const b = req.body ?? {};
    const known = get(db, 'SELECT * FROM customer_payments WHERE id = ?', typeof b.id === 'string' ? b.id : '');
    if (known) {
      return res.json({ id: known.id, status: 'duplicate', balance: customerBalance(db, known.customer_id),
        session_closed: known.session_closed === 1, balance_exceeded: known.balance_exceeded === 1 });
    }
    if (!isUuid(b.id) || !isId(b.store_id) || !isId(b.register_id) || !isId(b.session_id) || !isId(b.customer_id)
      || !COUNTED_METHODS.includes(b.method) || !isInt(b.amount, 1, 1e10) || !isNote(b.note) || !isId(b.created_by) || !isOptId(b.approved_by) || !isDate(b.created_at)) {
      fail(400, 'INVALID_DATA', 'Règlement invalide');
    }
    requireStore(req, b.store_id);
    if (!get(db, 'SELECT 1 AS x FROM customers WHERE id = ?', b.customer_id)) fail(404, 'NOT_FOUND', 'Client introuvable');
    const { session, refused } = sessionOf(b);
    if (!session) return res.status(refused.status).json(refused.body);
    const sessionClosed = session.status === 'closed' ? 1 : 0;
    const exceeded = b.amount > customerBalance(db, b.customer_id) ? 1 : 0;
    run(db, `INSERT INTO customer_payments (id, customer_id, store_id, register_id, session_id, method, amount, note, user_id, created_at,
      session_closed, balance_exceeded, approved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    b.id, b.customer_id, b.store_id, b.register_id, b.session_id, b.method, b.amount, clean(b.note), b.created_by, b.created_at,
    sessionClosed, exceeded, b.approved_by ?? null);
    // Autorisé par un responsable (0.19) : rien à contrôler ensuite.
    if (!b.approved_by) flagForReview(db, { id: b.created_by }, 'customer.payment', { storeId: b.store_id, ref: `customer-payment:${b.id}`,
      summary: `Règlement d’une dette : ${dh(b.amount)}` });
    res.status(201).json({ id: b.id, status: 'created', balance: customerBalance(db, b.customer_id),
      session_closed: sessionClosed === 1, balance_exceeded: exceeded === 1 });
  });

  // --- Ventes (§5) -------------------------------------------------------------------------------------------

  /** §5 et §10 : la session ouverte de sa caisse. Une session clôturée n'empêche pas l'enregistrement. */
  function sessionOf(doc) {
    const session = get(db, 'SELECT * FROM cash_sessions WHERE id = ?', doc.session_id);
    if (!session) return { refused: body(422, 'SESSION_UNKNOWN', 'Session de caisse inconnue') };
    if (session.store_id !== doc.store_id || session.register_id !== doc.register_id) {
      return { refused: body(422, 'SESSION_MISMATCH', 'Session d’un autre magasin ou d’une autre caisse') };
    }
    return { session };
  }

  const validLine = (l) => l && isId(l.product_id) && isText(l.name) && isQuantity(l.quantity) && fitsUnit(l.unit, l.quantity)
    && isInt(l.unit_price_ttc, 0, 1e9) && isInt(l.discount, 0) && isInt(l.tva_rate, 0, 100)
    && ['total_ht', 'total_tva', 'total_ttc'].every((k) => isInt(l[k], 0)) && (l.id === undefined || isUuid(l.id));

  function validSale(s) {
    return isUuid(s.id) && isId(s.number) && isId(s.store_id) && isId(s.register_id) && isId(s.session_id) && isId(s.cashier_id)
      && isOptId(s.approved_by) && (s.customer_id === null || isId(s.customer_id)) && isDate(s.created_at)
      && Array.isArray(s.lines) && s.lines.length > 0 && s.lines.length <= 500 && s.lines.every(validLine)
      && isInt(s.other_charges, 0) && isInt(s.global_discount, 0)
      && s.totals && ['ht', 'tva', 'ttc'].every((k) => isInt(s.totals[k], 0))
      && Array.isArray(s.payments) && s.payments.every((p) => p && METHODS.includes(p.method) && isInt(p.amount, 1))
      && isInt(s.amount_received, 0) && isInt(s.change_given, 0) && typeof s.send_sms === 'boolean' && roundingOfDoc(s) !== null
      && (s.status === undefined || s.status === 'completed')
      && (s.breakline_order === undefined || s.breakline_order === null || validPickup(s.breakline_order));
  }

  /** Retrait d'une précommande BreakLine encaissé par cette vente : le code et les lignes de la commande. */
  const validPickup = (o) => typeof o === 'object' && ORDER_CODE.test(o.code ?? '')
    && Array.isArray(o.lines) && o.lines.length <= 500
    && o.lines.every((l) => l && isId(l.product_id) && isInt(l.quantity, 1, 100_000) && isInt(l.unit_price_ttc, 0, 1e9))
    && (o.delivery_fee_ttc === undefined || isInt(o.delivery_fee_ttc, 0, 1_000_000)); // frais de livraison (0.14) : 10 000 DH au plus

  /** Une vente (création idempotente). Renvoie { status, body } au format du contrat. */
  function createSale(req, s) {
    const known = get(db, 'SELECT session_closed FROM sales WHERE id = ?', s?.id ?? '');
    if (known) return { status: 200, body: { id: s.id, status: 'duplicate', stock_warning: false, session_closed: known.session_closed === 1 } };
    if (!validSale(s)) {
      const badLine = Array.isArray(s?.lines) ? s.lines.findIndex((l) => !validLine(l)) : -1;
      return body(400, 'INVALID_DATA', badLine >= 0 ? 'Ligne de vente invalide' : 'Vente invalide', badLine >= 0 ? { line_index: badLine } : {});
    }
    if (!req.user.store_ids.includes(s.store_id)) return body(403, 'FORBIDDEN', 'Magasin non autorisé');
    const { session, refused } = sessionOf(s);
    if (!session) return refused;
    const expected = saleTotals(s.lines, s.other_charges, s.global_discount);
    if (!['ht', 'tva', 'ttc'].every((k) => Math.abs(expected[k] - s.totals[k]) <= 1)) {
      return body(422, 'TOTALS_MISMATCH', 'Totaux incohérents', { expected });
    }
    const paid = sumOf(s.payments, (p) => p.amount);
    // Arrondi des espèces (0.26) : le client doit le TTC plus l'écart d'arrondi (négatif : en sa faveur).
    const owed = s.totals.ttc + roundingOfDoc(s);
    const credit = paid < owed || s.payments.some((p) => p.method === 'credit');
    if (paid > owed || (credit && !s.customer_id)) return body(422, 'PAYMENTS_MISMATCH', 'Paiements incohérents', { paid });
    // Prix contrôlés (proposition 2) : un prix différent du catalogue est accepté (prix changé pendant une coupure,
    // vente en attente) mais signalé au back-office.
    // Retrait d'une précommande : le prix payé est celui de la commande (figé chez BreakLine), pas un écart.
    const orderPrice = new Map((s.breakline_order?.lines ?? []).map((l) => [l.product_id, l.unit_price_ttc]));
    const priceWarning = s.lines.some((l) => {
      const p = get(db, 'SELECT price_ttc, promo_price FROM products WHERE id = ?', l.product_id);
      // Prix promo (contrat 0.17) : normal, pas un écart (vente faite pendant la promotion, même envoyée après sa fin).
      return !p || (p.price_ttc !== l.unit_price_ttc && p.promo_price !== l.unit_price_ttc
        && orderPrice.get(l.product_id) !== l.unit_price_ttc);
    }) ? 1 : 0;
    const sessionClosed = session.status === 'closed' ? 1 : 0;
    const bridge = currentBreakline();
    const pickup = Boolean(s.breakline_order && bridge && s.store_id === bridge.storeId);
    let stockWarning = false;
    tx(db, () => {
      // Le reste dû du client = paiements à crédit + ce qui n'est pas payé.
      const due = creditOf(s.payments) + (owed - paid);
      run(db, `INSERT INTO sales (id, number, store_id, register_id, session_id, cashier_id, customer_id, created_at, status,
        total_ttc, credit, doc, session_closed, approval_warning, price_warning, received_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?)`,
      s.id, s.number, s.store_id, s.register_id, s.session_id, s.cashier_id, s.customer_id, s.created_at, s.totals.ttc, due,
      JSON.stringify({ ...s, status: 'completed' }), sessionClosed, approvalWarning(db, s.approved_by, s.store_id), priceWarning, nowIso());
      // Ancien mode : pièces déjà réservées par la précommande chez BreakLine, jamais décomptées une seconde fois.
      // Miroir (0.12) : le stock du POS est celui de l'étagère, les articles retirés en sortent comme toute vente
      // (BreakLine retire la commande de ses réservations au « collect »).
      const reservedByOrder = pickup ? reservePickup(db, s, { mirror: bridge?.mode === 'mirror' }) : new Map();
      const reserved = bridge?.mode === 'mirror' ? new Map() : reservedByOrder;
      s.lines.forEach((l, index) => {
        const covered = Math.min(reserved.get(l.product_id) ?? 0, toMilli(l.quantity));
        if (covered) reserved.set(l.product_id, reserved.get(l.product_id) - covered);
        const left = moveStock(db, { productId: l.product_id, storeId: s.store_id, delta: covered - toMilli(l.quantity), kind: 'sale', refId: s.id, userId: s.cashier_id });
        const negative = left !== null && left < 0;
        if (negative) stockWarning = true;
        // Vente hors stock (contrat 0.11) : jamais refusée, elle a eu lieu ; signalée pour être régularisée.
        if (negative || l.sold_without_stock === true) {
          run(db, `INSERT OR IGNORE INTO out_of_stock_lines (id, sale_id, line_index, product_id, store_id, quantity, stock_after,
            flagged_by_pos, cashier_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          `${s.id}:${index}`, s.id, index, l.product_id, s.store_id, toMilli(l.quantity), left, l.sold_without_stock === true ? 1 : 0,
          s.cashier_id, s.created_at);
        }
      });
    });
    if (pickup) bridge.schedule(); // BreakLine termine la commande tout de suite (ou dès qu'il est joignable)
    reviewSale(s, stockWarning, paid, owed);
    return { status: 201, body: { id: s.id, status: 'created', stock_warning: stockWarning, session_closed: sessionClosed === 1 } };
  }

  /**
   * Vente faite avec un droit « à vérifier » (allow_review) : remise au-delà du plafond sans accord, vente hors stock
   * dans un magasin qui ne l'autorise pas à tous, vente à crédit. Ajoutée à la file du back-office, jamais refusée.
   */
  function reviewSale(s, stockWarning, paid, owed) {
    const who = { id: s.cashier_id };
    const opts = (summary) => ({ storeId: s.store_id, ref: `sale:${s.id}`, summary: `Ticket ${s.number} : ${summary}` });
    const store = get(db, 'SELECT * FROM stores WHERE id = ?', s.store_id);
    const special = s.customer_id ? get(db, 'SELECT discount_percent FROM customers WHERE id = ?', s.customer_id)?.discount_percent : null;
    if (store && !s.approved_by && discountOverLimit({ ...s, customer_discount: Boolean(special) }, store)) {
      flagForReview(db, who, 'sale.discount', opts(`remise au-delà du plafond (${dh(s.totals.ttc)})`));
    }
    const beyond = stockWarning || s.lines.some((l) => l.sold_without_stock === true);
    if (store && store.allow_out_of_stock !== 1 && beyond) flagForReview(db, who, 'sale.out_of_stock', opts('vente hors stock'));
    const due = creditOf(s.payments) + (owed - paid);
    if (due > 0) flagForReview(db, who, 'customer.credit', opts(`${dh(due)} à crédit`));
  }

  r.post('/sales', (req, res) => {
    const { status, body: b } = createSale(req, req.body);
    res.status(status).json(b);
  });

  r.post('/sales/batch', (req, res) => {
    const list = req.body?.sales;
    if (!Array.isArray(list) || list.length > 200) fail(400, 'INVALID_DATA', 'Lot de ventes invalide (200 au plus)');
    const results = list.map((s) => {
      const { status, body: b } = createSale(req, s ?? {});
      return status >= 400 ? { id: s?.id, status: 'error', error: b.error } : b;
    });
    res.json({ results });
  });

  // Annulation (§5) : un responsable, ou un caissier avec l'accord d'un responsable du magasin (approved_by, 0.8, §11).
  r.post('/sales/:id/cancel', (req, res) => {
    const approvedBy = req.body?.approved_by ?? null;
    if (!isOptId(approvedBy)) fail(400, 'INVALID_DATA', 'approved_by invalide');
    const row = get(db, 'SELECT * FROM sales WHERE id = ?', req.params.id);
    if (!row || !req.user.store_ids.includes(row.store_id)) fail(404, 'NOT_FOUND', 'Vente introuvable');
    // Permission sale.cancel : permis seul, ou avec l'accord (approved_by) d'un responsable du magasin. En ligne
    // seulement : la caisse demande l'annulation au serveur, qui peut la refuser.
    const granted = can(db, req.user, 'sale.cancel', { storeId: row.store_id });
    const approved = granted.level === 'approval' && approvedBy !== null && approvalWarning(db, approvedBy, row.store_id) === 0;
    if (!isAllowed(granted.level) && !approved) fail(403, 'FORBIDDEN', 'Annulation réservée à un responsable du magasin');
    if (Number.isInteger(granted.limits.max_amount) && row.total_ttc > granted.limits.max_amount && !approved) {
      fail(403, 'FORBIDDEN', 'Annulation au-delà de votre plafond : accord d’un responsable nécessaire');
    }
    if (row.status === 'cancelled') return res.json({ id: row.id, status: 'cancelled' });
    if (get(db, 'SELECT 1 AS x FROM refunds WHERE original_sale_id = ?', row.id)) {
      fail(422, 'SALE_REFUNDED', 'Cette vente a déjà des retours : elle ne peut plus être annulée');
    }
    const sale = parseDoc(row);
    tx(db, () => {
      run(db, `UPDATE sales SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?, cancel_approved_by = ?, doc = ? WHERE id = ?`,
        nowIso(), req.user.id, approvedBy, JSON.stringify({ ...sale, status: 'cancelled' }), row.id);
      for (const l of sale.lines) moveStock(db, { productId: l.product_id, storeId: row.store_id, delta: toMilli(l.quantity), kind: 'cancel', refId: row.id, userId: req.user.id });
      // Vente annulée : ses lignes hors stock n'ont plus rien à régulariser (le stock est remis).
      run(db, `UPDATE out_of_stock_lines SET resolved_at = ?, resolved_by = ?, resolved_note = 'Vente annulée'
        WHERE sale_id = ? AND resolved_at IS NULL`, nowIso(), req.user.id, row.id);
      audit(db, { userId: req.user.id, code: 'sale.cancel', storeId: row.store_id, ref: row.id, level: approved ? 'approval' : granted.level });
      if (!approved) {
        flagForReview(db, req.user, 'sale.cancel', { storeId: row.store_id, ref: `sale:${row.id}`, level: granted.level,
          summary: `Ticket ${row.number} annulé (${dh(row.total_ttc)})` });
      }
    });
    res.json({ id: row.id, status: 'cancelled' });
  });

  r.get('/sales/by-number/:number', (req, res) => {
    const row = all(db, 'SELECT * FROM sales WHERE number = ? ORDER BY received_at', req.params.number)
      .find((s) => req.user.store_ids.includes(s.store_id));
    if (!row) fail(404, 'NOT_FOUND', 'Vente introuvable');
    const customer = row.customer_id ? get(db, 'SELECT id, name FROM customers WHERE id = ?', row.customer_id) : null;
    res.json({
      sale: parseDoc(row),
      customer: customer ?? null,
      refunds: all(db, 'SELECT doc FROM refunds WHERE original_sale_id = ? ORDER BY created_at', row.id).map(parseDoc),
    });
  });

  // --- Retours (§10) -----------------------------------------------------------------------------------------

  const validRefund = (b) => isUuid(b.id) && isId(b.number) && isId(b.store_id) && isId(b.register_id) && isId(b.session_id)
    && isId(b.original_sale_id) && isId(b.cashier_id) && isOptId(b.approved_by)
    && (b.customer_id === null || isId(b.customer_id)) && isDate(b.created_at)
    && REASONS.includes(b.reason) && isNote(b.reason_text) && (b.reason !== 'other' || isText(b.reason_text))
    && Array.isArray(b.lines) && b.lines.length > 0
    && b.lines.every((l) => l && isInt(l.line_index, 0) && isQuantity(l.quantity) && fitsUnit(l.unit, l.quantity)
      && ['total_ht', 'total_tva', 'total_ttc'].every((k) => isInt(l[k], 0)))
    && new Set(b.lines.map((l) => l.line_index)).size === b.lines.length
    && b.totals && ['ht', 'tva', 'ttc'].every((k) => isInt(b.totals[k], 0))
    && Array.isArray(b.payments) && b.payments.length > 0 && b.payments.every((p) => p && METHODS.includes(p.method) && isInt(p.amount, 1))
    // Arrondi des espèces (0.26) : remboursé = TTC + écart d'arrondi de la part en espèces.
    && roundingOfDoc(b) !== null && sumOf(b.payments, (p) => p.amount) === b.totals.ttc + roundingOfDoc(b);

  r.post('/refunds', (req, res) => {
    const b = req.body ?? {};
    const known = get(db, 'SELECT session_closed FROM refunds WHERE id = ?', b.id ?? '');
    if (known) return res.json({ id: b.id, status: 'duplicate', session_closed: known.session_closed === 1 });
    if (!validRefund(b)) fail(400, 'INVALID_DATA', 'Retour invalide');
    requireStore(req, b.store_id);
    const row = get(db, 'SELECT * FROM sales WHERE id = ?', b.original_sale_id);
    if (!row) fail(422, 'SALE_UNKNOWN', 'Vente d’origine inconnue');
    const sale = parseDoc(row);
    if (row.status === 'cancelled') fail(422, 'SALE_CANCELLED', 'Vente d’origine annulée');
    if (row.store_id !== b.store_id) fail(422, 'STORE_MISMATCH', 'Le retour se fait dans le magasin de la vente');
    const { session, refused } = sessionOf(b);
    if (!session) fail(refused.status, refused.body.error.code, refused.body.error.message);
    if (b.customer_id !== (sale.customer_id ?? null)) fail(422, 'CUSTOMER_MISMATCH', 'Le client n’est pas celui de la vente');

    // §7 : chaque ligne est recalculée à partir des retours déjà reçus, à 1 centime près ; jamais plus que son payé.
    const previous = all(db, 'SELECT doc FROM refunds WHERE original_sale_id = ?', sale.id).map(parseDoc);
    const paid = paidByLine(sale.lines, sale.other_charges, sale.global_discount);
    for (const l of b.lines) {
      const original = sale.lines[l.line_index];
      if (!original || (original.id ?? null) !== (l.original_line_id ?? null) || (original.unit ?? null) !== (l.unit ?? null)) {
        fail(422, 'LINE_MISMATCH', 'Ligne de vente introuvable', { line_index: l.line_index });
      }
      const before = previous.flatMap((x) => x.lines).filter((x) => x.line_index === l.line_index);
      const returned = round3(sumOf(before, (x) => x.quantity));
      const remaining = round3(original.quantity - returned);
      if (l.quantity > remaining) fail(422, 'RETURN_EXCEEDS', 'Plus que ce qui reste à retourner', { line_index: l.line_index, remaining });
      const expected = refundLine(paid[l.line_index], original.tva_rate, original.quantity, returned, l.quantity);
      const off = ['ht', 'tva', 'ttc'].some((k) => Math.abs(expected[k] - l[`total_${k}`]) > 1);
      if (off || sumOf(before, (x) => x.total_ttc) + l.total_ttc > paid[l.line_index]) {
        fail(422, 'TOTALS_MISMATCH', 'Montant remboursé incohérent', { line_index: l.line_index, expected });
      }
    }
    const lineSum = (k) => sumOf(b.lines, (l) => l[`total_${k}`]);
    if (['ht', 'tva', 'ttc'].some((k) => Math.abs(lineSum(k) - b.totals[k]) > 1)) fail(422, 'TOTALS_MISMATCH', 'Totaux incohérents');
    const creditLeft = creditOf(sale.payments) - sumOf(previous, (x) => creditOf(x.payments));
    if (creditOf(b.payments) > creditLeft) fail(422, 'CREDIT_EXCEEDED', 'Crédit remboursé supérieur au crédit de la vente', { available: creditLeft });

    const sessionClosed = session.status === 'closed' ? 1 : 0;
    tx(db, () => {
      run(db, `INSERT INTO refunds (id, number, original_sale_id, store_id, register_id, session_id, customer_id, created_at, total_ttc,
        credit, doc, session_closed, approval_warning, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      b.id, b.number, b.original_sale_id, b.store_id, b.register_id, b.session_id, b.customer_id, b.created_at, b.totals.ttc,
      creditOf(b.payments), JSON.stringify(b), sessionClosed, approvalWarning(db, b.approved_by, b.store_id), nowIso());
      if (!b.approved_by) {
        flagForReview(db, { id: b.cashier_id }, 'sale.refund', { storeId: b.store_id, ref: `refund:${b.id}`,
          summary: `Retour ${b.number} sur le ticket ${row.number} : ${dh(b.totals.ttc)}` });
      }
      // §8 point 8 (à trancher) : tout article retourné revient en stock, même défectueux.
      for (const l of b.lines) {
        moveStock(db, { productId: sale.lines[l.line_index].product_id, storeId: b.store_id, delta: toMilli(l.quantity), kind: 'refund', refId: b.id, userId: b.cashier_id });
      }
    });
    res.status(201).json({ id: b.id, status: 'created', session_closed: sessionClosed === 1 });
  });

  // --- Sessions de caisse (§9) -------------------------------------------------------------------------------

  r.get('/cash-sessions/current', (req, res) => {
    const registerId = String(req.query.register_id ?? '');
    if (!registerId) fail(400, 'REGISTER_REQUIRED', 'register_id est obligatoire');
    const register = get(db, 'SELECT store_id FROM registers WHERE id = ?', registerId);
    if (register) requireStore(req, register.store_id);
    const open = get(db, `SELECT * FROM cash_sessions WHERE register_id = ? AND status = 'open'`, registerId);
    res.json({ session: open ? publicSession(open) : null });
  });

  r.post('/cash-sessions', (req, res) => {
    const b = req.body ?? {};
    if (get(db, 'SELECT id FROM cash_sessions WHERE id = ?', b.id ?? '')) return res.json({ id: b.id, status: 'duplicate' });
    // Session effacée par une remise à zéro, renvoyée par une caisse hors ligne : jamais recréée.
    if (erasedSession(db, b.id ?? '')) fail(410, 'TEST_DATA_ERASED', 'Données de test effacées : cette session n’existe plus');
    if (!isUuid(b.id) || !isId(b.store_id) || !isId(b.register_id) || !isId(b.opened_by) || !isDate(b.opened_at)
      || !isInt(b.opening_cash, 0) || !isNote(b.opening_note)) fail(400, 'INVALID_DATA', 'Ouverture de caisse invalide');
    requireStore(req, b.store_id);
    if (!get(db, 'SELECT id FROM registers WHERE id = ? AND store_id = ?', b.register_id, b.store_id)) {
      fail(422, 'REGISTER_MISMATCH', 'Cette caisse n’appartient pas à ce magasin');
    }
    const open = get(db, `SELECT id FROM cash_sessions WHERE register_id = ? AND status = 'open'`, b.register_id);
    if (open) fail(409, 'SESSION_ALREADY_OPEN', 'Une autre session est déjà ouverte sur cette caisse', { session_id: open.id });
    run(db, `INSERT INTO cash_sessions (id, store_id, register_id, status, opened_by, opened_at, opening_cash, opening_note, received_at)
      VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?)`, b.id, b.store_id, b.register_id, b.opened_by, b.opened_at, b.opening_cash,
    clean(b.opening_note), nowIso());
    res.status(201).json({ id: b.id, status: 'created' });
  });

  r.post('/cash-movements', (req, res) => {
    const b = req.body ?? {};
    const known = get(db, 'SELECT session_closed FROM cash_movements WHERE id = ?', b.id ?? '');
    if (known) return res.json({ id: b.id, status: 'duplicate', session_closed: known.session_closed === 1 });
    if (!isUuid(b.id) || !isId(b.session_id) || !['in', 'out'].includes(b.type) || !isInt(b.amount, 1) || !isText(b.reason)
      || !isId(b.created_by) || !isOptId(b.approved_by) || !isDate(b.created_at)) fail(400, 'INVALID_DATA', 'Mouvement d’espèces invalide');
    const session = get(db, 'SELECT * FROM cash_sessions WHERE id = ?', b.session_id);
    if (!session) fail(422, 'SESSION_UNKNOWN', 'Session de caisse inconnue');
    requireStore(req, session.store_id);
    const sessionClosed = session.status === 'closed' ? 1 : 0;
    run(db, `INSERT INTO cash_movements (id, session_id, type, amount, reason, created_by, approved_by, created_at, session_closed,
      approval_warning, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, b.id, b.session_id, b.type, b.amount, clean(b.reason),
    b.created_by, b.approved_by ?? null, b.created_at, sessionClosed, approvalWarning(db, b.approved_by, session.store_id), nowIso());
    if (b.type === 'out' && !b.approved_by) {
      flagForReview(db, { id: b.created_by }, 'cash.movement', { storeId: session.store_id, ref: `cash-movement:${b.id}`,
        summary: `Sortie d’espèces : ${dh(b.amount)} (${clean(b.reason)})` });
    }
    res.status(201).json({ id: b.id, status: 'created', session_closed: sessionClosed === 1 });
  });

  const isAmount = (method, v) => (method === 'cash' ? isInt(v, 0) : Number.isSafeInteger(v));
  const validCounts = (counts) => Array.isArray(counts) && new Set(counts.map((c) => c?.method)).size === counts.length
    && counts.every((c) => c && COUNTED_METHODS.includes(c.method) && isAmount(c.method, c.expected) && isAmount(c.method, c.counted)
      && Number.isInteger(c.difference))
    && REQUIRED_COUNTS.every((m) => counts.some((c) => c.method === m));
  const validCashCount = (lines) => lines === null || lines === undefined || (Array.isArray(lines)
    && lines.every((l) => l && isInt(l.value, 1) && isInt(l.quantity, 0)) && new Set(lines.map((l) => l.value)).size === lines.length);

  r.post('/cash-sessions/:id/close', (req, res) => {
    const session = get(db, 'SELECT * FROM cash_sessions WHERE id = ?', req.params.id);
    if (!session) fail(404, 'NOT_FOUND', 'Session de caisse introuvable');
    requireStore(req, session.store_id);
    if (session.status === 'closed') return res.json({ id: session.id, status: 'duplicate', expected_mismatch: session.expected_mismatch === 1 });
    const b = req.body ?? {};
    if (!isId(b.closed_by) || !isOptId(b.approved_by) || !isDate(b.closed_at) || !validCounts(b.counts) || !validCashCount(b.cash_count)
      || !isNote(b.closing_note)) fail(400, 'INVALID_DATA', 'Clôture invalide');
    if (b.counts.some((c) => c.difference !== c.counted - c.expected)) fail(422, 'DIFFERENCE_MISMATCH', 'Écart incohérent');
    const cash = b.counts.find((c) => c.method === 'cash');
    if (b.cash_count && b.cash_count.reduce((n, l) => n + l.value * l.quantity, 0) !== cash.counted) {
      fail(422, 'CASH_COUNT_MISMATCH', 'Le détail du comptage ne donne pas les espèces comptées');
    }
    if (b.counts.some((c) => c.difference !== 0) && !b.closing_note) fail(422, 'CLOSING_NOTE_REQUIRED', 'Note obligatoire quand il y a un écart');
    // Acceptée même si le serveur n'arrive pas aux mêmes attendus (ventes encore en route) : signalée au back-office.
    const recomputed = expectedByMethod(db, session);
    const mismatch = b.counts.some((c) => c.expected !== recomputed[c.method]) ? 1 : 0;
    run(db, `UPDATE cash_sessions SET status = 'closed', closed_by = ?, approved_by = ?, closed_at = ?, counts = ?, cash_count = ?,
      closing_note = ?, expected_mismatch = ?, api_expected = ?, approval_warning = ? WHERE id = ?`,
    b.closed_by, b.approved_by ?? null, b.closed_at, JSON.stringify(b.counts), b.cash_count ? JSON.stringify(b.cash_count) : null,
    clean(b.closing_note), mismatch, JSON.stringify(recomputed), approvalWarning(db, b.approved_by, session.store_id), session.id);
    const threshold = get(db, 'SELECT closing_difference_threshold AS t FROM stores WHERE id = ?', session.store_id)?.t ?? 0;
    const gap = b.counts.reduce((m, c) => Math.max(m, Math.abs(c.difference)), 0);
    if (gap > threshold && !b.approved_by) {
      flagForReview(db, { id: b.closed_by }, 'cash.close_gap', { storeId: session.store_id, ref: `cash-session:${session.id}`,
        summary: `Clôture avec un écart de ${dh(gap)} (seuil ${dh(threshold)})` });
    }
    res.json({ id: session.id, status: 'closed', expected_mismatch: mismatch === 1 });
  });

  // Libération et reprise (0.15) : à la déconnexion, le poste lâche sa session ouverte ; un autre poste la reprend et
  // reçoit les attendus calculés ici, puisqu'il n'a pas les ventes faites avant lui.
  function openSessionOf(req) {
    const session = get(db, 'SELECT * FROM cash_sessions WHERE id = ?', req.params.id);
    if (!session) fail(404, 'NOT_FOUND', 'Session de caisse introuvable');
    requireStore(req, session.store_id);
    if (session.status === 'closed') fail(409, 'SESSION_CLOSED', 'Cette session de caisse est déjà clôturée');
    return session;
  }

  r.post('/cash-sessions/:id/release', (req, res) => {
    const session = openSessionOf(req);
    if (session.released_at) return res.json({ id: session.id, status: 'duplicate', released_at: session.released_at });
    const releasedAt = nowIso();
    run(db, 'UPDATE cash_sessions SET released_at = ? WHERE id = ?', releasedAt, session.id);
    res.json({ id: session.id, status: 'released', released_at: releasedAt });
  });

  r.post('/cash-sessions/:id/claim', (req, res) => {
    const session = openSessionOf(req);
    // Une seule reprise gagne : la mise à jour ne touche que la session encore libérée.
    const { changes } = run(db, `UPDATE cash_sessions SET released_at = NULL WHERE id = ? AND status = 'open' AND released_at IS NOT NULL`, session.id);
    if (changes === 0) fail(409, 'SESSION_HELD', 'Cette session est tenue par un autre poste');
    res.json({ session: publicSession({ ...session, released_at: null }), expected: expectedByMethod(db, session) });
  });

  // --- Arrivages saisis à la caisse (0.14) ----------------------------------------------------------------------
  receptionPosRoutes(r, db);
  stockCountPosRoutes(r, db);
  stockLossPosRoutes(r, db);
  pinPosRoutes(r, db);
  soldOutPosRoutes(r, db);
  permissionRequestPosRoutes(r, db);

  return r;
}

/** Champs d'un client saisis (caisse ou back-office), contrôlés (§4). */
export function customerFields(b) {
  const name = clean(b.name, 100);
  if (!name) fail(400, 'NAME_REQUIRED', 'Le nom est obligatoire');
  const phone = b.phone === null || b.phone === undefined || b.phone === '' ? null : String(b.phone).replace(/[\s.-]/g, '');
  if (phone !== null && !/^\+?\d{6,15}$/.test(phone)) fail(400, 'INVALID_DATA', 'Téléphone invalide');
  const matricule = b.matricule === null || b.matricule === undefined || b.matricule === '' ? null : String(b.matricule).trim();
  if (matricule !== null && !/^\d{1,15}$/.test(matricule)) fail(400, 'INVALID_DATA', 'Matricule invalide : chiffres seulement, 15 au plus');
  const d = b.discount_percent;
  const discount_percent = d === null || d === undefined || d === '' || d === 0 ? null : d;
  if (discount_percent !== null && !isInt(discount_percent, 1, 100)) fail(400, 'INVALID_DATA', 'Remise du client : 1 à 100 %');
  return { name, phone, matricule, discount_percent };
}

const SESSION_FIELDS = ['id', 'store_id', 'register_id', 'status', 'opened_by', 'opened_at', 'opening_cash', 'opening_note',
  'closed_by', 'approved_by', 'closed_at', 'counts', 'cash_count', 'closing_note', 'released_at'];
const JSON_FIELDS = new Set(['counts', 'cash_count']);

export function publicSession(s) {
  return Object.fromEntries(SESSION_FIELDS.map((k) => [k, JSON_FIELDS.has(k) && s[k] ? JSON.parse(s[k]) : s[k] ?? null]));
}

/**
 * Attendus d'après ce que le serveur a reçu (§9) : espèces = fond + ventes non annulées − remboursements
 * + règlements de dettes + entrées − sorties ; carte et mobile de même, sans les mouvements.
 */
export function expectedByMethod(db, session) {
  const expected = { cash: session.opening_cash, card: 0, mobile: 0, qr: 0 };
  for (const row of all(db, `SELECT doc FROM sales WHERE session_id = ? AND status = 'completed'`, session.id)) {
    for (const p of parseDoc(row).payments) if (p.method in expected) expected[p.method] += p.amount;
  }
  for (const row of all(db, 'SELECT doc FROM refunds WHERE session_id = ?', session.id)) {
    for (const p of parseDoc(row).payments) if (p.method in expected) expected[p.method] -= p.amount;
  }
  for (const p of all(db, 'SELECT method, amount FROM customer_payments WHERE session_id = ?', session.id)) {
    if (p.method in expected) expected[p.method] += p.amount;
  }
  for (const m of all(db, 'SELECT type, amount FROM cash_movements WHERE session_id = ?', session.id)) {
    expected.cash += m.type === 'in' ? m.amount : -m.amount;
  }
  return expected;
}
