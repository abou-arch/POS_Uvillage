// Fausse API conforme à docs/API_CONTRACT.md — à remplacer par la vraie API de l'équipe web.
// Lancement : npm run mock  (http://localhost:4000/api)
// En passerelle vers BreakLine (npm run passerelle) : catalogue et stock viennent de BreakLine, voir breakline.js.
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import {
  users, stores, categories, brands, products, customers, sales, cashSessions, cashMovements, refunds, customerPayments, barcodeRules,
} from './data.js';
import { loadState, saveState } from './state.js';
import { startBreakline } from './breakline.js';
import { paidByLine, refundLine, saleTotals } from '../src/lib/totals.js';

// Ventes, retours, sessions et stocks sont gardés dans mock-api/state.json : relancer la fausse API ne perd rien.
const state = { sales, cashSessions, cashMovements, refunds, customerPayments, customers, products };
loadState(state);
const save = () => saveState(state);

// Passerelle BreakLine, seulement si BREAKLINE_URL est défini (mock-api/breakline.env) : sinon, rien ne change.
const breakline = process.env.BREAKLINE_URL ? startBreakline({ categories, brands, products, stores }) : null;

const app = express();
app.use(cors());
app.use(express.json());

// Tokens « tok.<id utilisateur>.<aléatoire> » : ils restent valables quand on relance la fausse API,
// pratique pour tester les ventes faites pendant une coupure. Une vraie API signerait ses tokens.
const userFromToken = (token) => (token?.startsWith('tok.') ? users.find((u) => u.id === token.split('.')[1]) : undefined);
const err =(res, status, code, message, details = {}) => res.status(status).json({ error: { code, message, details } });
const error = (code, message, details = {}) => ({ error: { code, message, details } });

// Contrôles de format (§9) : UUID, entiers en centimes, dates ISO, textes de 200 caractères au plus.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isInt = (v, min, max = Infinity) => Number.isInteger(v) && v >= min && v <= max;
const isDate = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isId = (v) => typeof v === 'string' && v.length > 0;
const isText = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= 200;
const isNote = (v) => v === null || v === undefined || isText(v);
const isApproval = (v) => v === undefined || v === null || isId(v); // approved_by (§11) ; absent avant le contrat 0.6

// --- Autorisation d'un responsable (§11) ------------------------------------------------------------------

// Empreinte PBKDF2-SHA256 du PIN de chaque responsable, calculée au démarrage avec un sel aléatoire.
const PIN_ITERATIONS = 600_000;
const pinHashes = new Map(users.filter((u) => u.pin && ['manager', 'admin'].includes(u.role)).map((u) => {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(u.pin, salt, PIN_ITERATIONS, 32, 'sha256');
  return [u.id, { algorithm: 'PBKDF2-SHA256', iterations: PIN_ITERATIONS, salt: salt.toString('base64'), hash: hash.toString('base64') }];
}));

/** approved_by qui n'est pas un responsable du magasin : l'opération est acceptée (elle a eu lieu) et signalée (§11). */
function approvalWarning(approvedBy, storeId) {
  if (approvedBy === undefined || approvedBy === null) return false;
  const user = users.find((u) => u.id === approvedBy);
  const ok = user && ['manager', 'admin'].includes(user.role) && user.store_ids.includes(storeId);
  if (!ok) console.warn(`Autorisation à vérifier au back-office : ${approvedBy} n'est pas responsable du magasin ${storeId}`);
  return !ok;
}

// Latence simulée pour tester les états de chargement.
app.use((_req, _res, next) => setTimeout(next, 150));

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body ?? {};
  const user = users.find((u) => u.username === username && u.password === password);
  if (!user) return err(res, 401, 'BAD_CREDENTIALS', 'Identifiants incorrects');
  const token = `tok.${user.id}.${crypto.randomUUID()}`;
  res.json({
    token,
    user: { id: user.id, name: user.name, role: user.role },
    stores: stores.filter((s) => user.store_ids.includes(s.id)),
  });
});

// Comptes (0.13) : la fausse API accepte la demande et refuse tout code (pas de back-office pour en donner un).
app.post('/api/auth/register', (req, res) => {
  const { name, username, password } = req.body ?? {};
  if (!name || !/^[A-Za-z0-9._-]{3,40}$/.test(username ?? '')) return err(res, 400, 'INVALID_USERNAME', 'Identifiant invalide');
  if (typeof password !== 'string' || password.length < 8) return err(res, 400, 'WEAK_PASSWORD', 'Le mot de passe doit faire au moins 8 caractères.');
  if (users.some((u) => u.username === username)) return err(res, 409, 'USERNAME_TAKEN', 'Cet identifiant est déjà pris : choisissez-en un autre.');
  res.status(201).json({ status: 'pending', message: 'Demande envoyée. Un administrateur doit l’approuver avant votre première connexion.' });
});
app.post('/api/auth/reset-password', (_req, res) =>
  err(res, 400, 'INVALID_CODE', 'Code invalide ou expiré : demandez-en un nouveau à votre responsable.'));

app.use('/api', (req, res, next) => {
  const user = userFromToken(req.headers.authorization?.replace('Bearer ', ''));
  if (!user) return err(res, 401, 'UNAUTHENTICATED', 'Connexion requise');
  req.user = user;
  next();
});

app.post('/api/auth/password', (req, res) => {
  const { current_password, new_password } = req.body ?? {};
  const user = users.find((u) => u.id === req.user.id);
  if (!user || user.password !== current_password) return err(res, 400, 'BAD_PASSWORD', 'Mot de passe actuel incorrect.');
  if (typeof new_password !== 'string' || new_password.length < 8) return err(res, 400, 'WEAK_PASSWORD', 'Le mot de passe doit faire au moins 8 caractères.');
  user.password = new_password;
  res.json({ status: 'ok' });
});

app.get('/api/categories', (_req, res) => res.json(categories));
app.get('/api/brands', (_req, res) => res.json(brands));

app.get('/api/products', (req, res) => {
  const { store_id, updated_since } = req.query;
  if (!store_id) return err(res, 400, 'STORE_REQUIRED', 'store_id est obligatoire');
  const list = products
    .filter((p) => !updated_since || p.updated_at > updated_since)
    .map(({ stock_by_store, pins_by_store, sold_out_by_store, created_here: _c, ...p }) => ({
      ...p, stock: stock_by_store[store_id] ?? 0, pinned_at: pins_by_store?.[store_id] ?? null,
      sold_out_until: soldOutUntil(sold_out_by_store?.[store_id]),
    }));
  res.json(list);
});

// Article non compté (pain) épuisé pour l'instant (contrat 0.37) : tout vendeur connecté, retour après 20 min.
const soldOutUntil = (until) => (until && Date.parse(until) > Date.now() ? until : null);
app.put('/api/products/:id/sold-out', (req, res) => {
  const { store_id, sold_out } = req.body ?? {};
  if (!store_id) return err(res, 400, 'STORE_REQUIRED', 'store_id est obligatoire');
  if (typeof sold_out !== 'boolean') return err(res, 400, 'INVALID_DATA', 'sold_out : true ou false');
  if (!req.user.store_ids.includes(store_id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  const product = products.find((p) => p.id === req.params.id && p.active);
  if (!product) return err(res, 404, 'NOT_FOUND', 'Article introuvable');
  if (product.stock_tracked !== false) return err(res, 422, 'STOCK_TRACKED', 'Article au stock compté : sa rupture se voit toute seule');
  product.sold_out_by_store ??= {};
  if (sold_out) product.sold_out_by_store[store_id] = new Date(Date.now() + 20 * 60_000).toISOString();
  else delete product.sold_out_by_store[store_id];
  product.updated_at = new Date().toISOString();
  const { stock_by_store, pins_by_store, sold_out_by_store, created_here: _c, ...rest } = product;
  res.json({ ...rest, stock: stock_by_store[store_id] ?? 0, pinned_at: pins_by_store?.[store_id] ?? null,
    sold_out_until: soldOutUntil(sold_out_by_store[store_id]) });
});

// Articles épinglés en tête de la grille (contrat 0.23) : responsable et administrateur, 24 au plus par magasin.
app.put('/api/products/:id/pin', (req, res) => {
  const { store_id, pinned } = req.body ?? {};
  if (!store_id) return err(res, 400, 'STORE_REQUIRED', 'store_id est obligatoire');
  if (typeof pinned !== 'boolean') return err(res, 400, 'INVALID_DATA', 'pinned : true ou false');
  if (!req.user.store_ids.includes(store_id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  if (!['manager', 'admin'].includes(req.user.role)) return err(res, 403, 'FORBIDDEN', 'Épinglage des articles non autorisé');
  const product = products.find((p) => p.id === req.params.id && p.active);
  if (!product) return err(res, 404, 'NOT_FOUND', 'Article introuvable');
  product.pins_by_store ??= {};
  const was = product.pins_by_store[store_id] ?? null;
  if (pinned && !was) {
    const count = products.filter((p) => p.active && p.pins_by_store?.[store_id]).length;
    if (count >= 24) return err(res, 409, 'PIN_LIMIT', '24 articles épinglés au plus : détachez-en un d’abord');
    product.pins_by_store[store_id] = new Date().toISOString();
    product.updated_at = new Date().toISOString();
  } else if (!pinned && was) {
    delete product.pins_by_store[store_id];
    product.updated_at = new Date().toISOString();
  }
  const { stock_by_store, pins_by_store, sold_out_by_store: _s, created_here: _c, ...rest } = product;
  res.json({ ...rest, stock: stock_by_store[store_id] ?? 0, pinned_at: pins_by_store[store_id] ?? null });
});

// Épingles personnelles (contrat 0.32 ; catégories 0.33) : chaque compte les siennes, par magasin ; null tant que
// rien n'est choisi. Chaque liste est facultative au PUT : absente, l'ancienne reste.
const userPins = new Map();
// Pas de compte modèle (0.34) dans la fausse API : `defaults` toujours faux.
const pinsOf = (key, store_id) => ({
  store_id, product_ids: null, category_ids: null, ...userPins.get(key),
  defaults: { product_ids: false, category_ids: false },
});
app.get('/api/pins', (req, res) => {
  const { store_id } = req.query;
  if (!store_id) return err(res, 400, 'STORE_REQUIRED', 'store_id est obligatoire');
  if (!req.user.store_ids.includes(store_id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  res.json(pinsOf(`${req.user.id}|${store_id}`, store_id));
});
app.put('/api/pins', (req, res) => {
  const { store_id, product_ids } = req.body ?? {};
  if (!store_id) return err(res, 400, 'STORE_REQUIRED', 'store_id est obligatoire');
  if (!req.user.store_ids.includes(store_id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  const { category_ids } = req.body;
  const bad = (list, max) => list !== undefined && list !== null
    && (!Array.isArray(list) || list.length > max || !list.every((id) => typeof id === 'string' && id));
  if (bad(product_ids, 24) || bad(category_ids, 12)) {
    return err(res, 400, 'INVALID_DATA', 'product_ids (24 au plus) et category_ids (12 au plus) : listes d’identifiants, ou null');
  }
  const key = `${req.user.id}|${store_id}`;
  const saved = pinsOf(key, store_id);
  if (product_ids !== undefined) {
    saved.product_ids = product_ids && [...new Set(product_ids)].filter((id) => products.some((p) => p.id === id && p.active));
  }
  if (category_ids !== undefined) {
    saved.category_ids = category_ids && [...new Set(category_ids)].filter((id) => categories.some((c) => c.id === id));
  }
  userPins.set(key, { product_ids: saved.product_ids, category_ids: saved.category_ids });
  res.json(saved);
});

// Nouvel article créé à la caisse, caissier compris (contrat 0.9) : code IT suivant, stock 0.
app.post('/api/products', (req, res) => {
  const b = req.body ?? {};
  if (!b.store_id) return err(res, 400, 'STORE_REQUIRED', 'store_id est obligatoire');
  if (!req.user.store_ids.includes(b.store_id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name) return err(res, 400, 'NAME_REQUIRED', 'Le nom est obligatoire');
  if (!isInt(b.price_ttc, 0, 1e9)) return err(res, 400, 'INVALID_PRICE', 'Prix de vente invalide (centimes)');
  if (!isInt(b.tva_rate, 0, 100)) return err(res, 400, 'INVALID_TVA', 'Taux de TVA invalide');
  if (!['unit', 'kg'].includes(b.unit)) return err(res, 400, 'INVALID_UNIT', 'Unité : pièce ou kg');
  const barcode = b.barcode ? String(b.barcode).trim() : null;
  if (barcode !== null && !/^\d{4,20}$/.test(barcode)) return err(res, 400, 'INVALID_BARCODE', 'Code-barres : 4 à 20 chiffres');
  if (barcode && products.some((p) => p.barcode === barcode)) return err(res, 409, 'BARCODE_TAKEN', 'Code-barres déjà utilisé');
  if (b.category_id && !categories.some((c) => c.id === b.category_id)) return err(res, 422, 'UNKNOWN_REFERENCE', 'Catégorie inconnue');
  if (b.stock_tracked !== undefined && typeof b.stock_tracked !== 'boolean') return err(res, 400, 'INVALID_DATA', 'stock_tracked : vrai ou faux');
  if (b.stock_tracked === false && b.reception) return err(res, 400, 'INVALID_DATA', 'Stock non suivi : pas de quantité reçue');
  // Stock de départ (0.19) : un arrivage enregistré avec l'article.
  const start = b.reception ?? null;
  if (start !== null && (!UUID.test(start.id ?? '') || typeof start.quantity !== 'number' || start.quantity <= 0 || start.quantity > 1000
    || (b.unit === 'unit' && !Number.isInteger(start.quantity)))) return err(res, 400, 'INVALID_DATA', 'reception : { id (UUID), quantity }');
  if (start && receptions.has(start.id)) return err(res, 409, 'DUPLICATE', 'Arrivage déjà enregistré');
  const max = Math.max(0, ...products.map((p) => (/^IT\d+$/.test(p.code) ? Number(p.code.slice(2)) : 0)));
  const product = {
    id: `p_${crypto.randomUUID().slice(0, 8)}`, code: `IT${String(max + 1).padStart(4, '0')}`, barcode, name, name_ar: null,
    category_id: b.category_id || null, brand_id: null, price_ttc: b.price_ttc, tva_rate: b.tva_rate, unit: b.unit, image_url: null,
    stock_alert: 0, expiry_date: null, active: true, updated_at: new Date().toISOString(), stock_by_store: {}, created_here: true,
    stock_tracked: b.stock_tracked !== false,
  };
  products.push(product);
  let reception = null;
  if (start) {
    product.stock_by_store[b.store_id] = start.quantity;
    reception = {
      id: start.id, number: `ARR-${String(receptions.size + 1).padStart(6, '0')}`, store_id: b.store_id, supplier_name: null,
      note: 'Stock de départ, saisi à la création de l’article', created_by_name: users.find((u) => u.id === req.user.id)?.name ?? req.user.id,
      created_at: new Date().toISOString(), status: 'open',
      lines: [{ line: 1, product_id: product.id, code: product.code, name: product.name, unit: product.unit, quantity: start.quantity }],
    };
    receptions.set(start.id, reception);
  }
  save();
  const { stock_by_store: _s, created_here: _c, ...rest } = product;
  res.status(201).json({ ...rest, stock: start ? start.quantity : 0, ...(reception ? { reception: { id: reception.id, number: reception.number } } : {}) });
});

app.get('/api/stores/:id/approvers', (req, res) => {
  if (!req.user.store_ids.includes(req.params.id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  const approvers = users
    .filter((u) => ['manager', 'admin'].includes(u.role) && u.store_ids.includes(req.params.id) && pinHashes.has(u.id))
    .map((u) => ({ user_id: u.id, name: u.name, pin: pinHashes.get(u.id), grants_directly: u.role === 'admin' }));
  res.json({ approvers });
});

// Réglages du magasin relus à chaque synchro (contrat 0.11).
app.get('/api/stores/:id/settings', (req, res) => {
  if (!req.user.store_ids.includes(req.params.id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  const store = stores.find((s) => s.id === req.params.id);
  if (!store) return err(res, 404, 'NOT_FOUND', 'Magasin introuvable');
  // printing (0.25) : impression automatique du ticket de vente, à partir de 50 DH par défaut.
  res.json({ allow_out_of_stock: store.allow_out_of_stock === true,
    printing: store.printing ?? { mode: 'threshold', threshold: 5000, documents: true },
    rounding: store.rounding ?? { step: 50, tie: 'customer' } }); // arrondi des espèces (0.26)
});

// Règles des codes-barres de la balance du magasin (§3, contrat 0.7).
app.get('/api/stores/:id/barcode-rules', (req, res) => {
  if (!req.user.store_ids.includes(req.params.id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  res.json({ rules: barcodeRules[req.params.id] ?? [] });
});

/**
 * Reste dû d'un client (§4, contrat 0.8) : crédit des ventes non annulées (paiements « credit » et partie non payée)
 * − crédit rendu par les retours − règlements reçus.
 */
function customerBalance(customerId) {
  const creditOf = (payments) => payments.filter((p) => p.method === 'credit').reduce((n, p) => n + p.amount, 0);
  let balance = 0;
  for (const s of sales.values()) {
    if (s.customer_id !== customerId || s.status === 'cancelled') continue;
    balance += creditOf(s.payments ?? []) + s.totals.ttc + (s.rounding ?? 0) - (s.payments ?? []).reduce((n, p) => n + p.amount, 0);
  }
  for (const r of refunds.values()) if (r.customer_id === customerId) balance -= creditOf(r.payments ?? []);
  for (const p of customerPayments.values()) if (p.customer_id === customerId) balance -= p.amount;
  return balance;
}
const withBalance = (c) => ({ ...c, balance: customerBalance(c.id) });

app.get('/api/customers', (req, res) => {
  const q = String(req.query.search ?? '').toLowerCase();
  res.json(customers.filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone?.includes(q) || c.matricule?.includes(q)).map(withBalance));
});

app.post('/api/customers', (req, res) => {
  const { id, name, phone = null, matricule = null, discount_percent = null } = req.body ?? {};
  if (!name) return err(res, 400, 'NAME_REQUIRED', 'Le nom est obligatoire');
  const existing = customers.find((c) => c.id === id);
  if (existing) return res.status(200).json(withBalance(existing));
  // Client spécial (contrat 0.9) : remise de 1 à 100 %, fixée par un responsable seulement.
  const discount = discount_percent === 0 ? null : discount_percent;
  if (discount !== null && !isInt(discount, 1, 100)) return err(res, 400, 'INVALID_DATA', 'Remise du client : 1 à 100 %');
  if (discount !== null && !['manager', 'admin'].includes(req.user.role)) return err(res, 403, 'FORBIDDEN', 'Seul un responsable crée un client spécial');
  const customer = { id: id ?? `c_${crypto.randomUUID()}`, name, phone, matricule, discount_percent: discount };
  customers.push(customer);
  save();
  res.status(201).json(withBalance(customer));
});

// Règlement d'une dette à la caisse (§4, contrat 0.8) : idempotent ; accepté même si la session est clôturée ou si le
// montant dépasse le reste dû (fait hors ligne) : signalé.
app.post('/api/customer-payments', (req, res) => {
  const b = req.body ?? {};
  const known = customerPayments.get(b.id);
  if (known) {
    return res.json({ id: b.id, status: 'duplicate', balance: customerBalance(known.customer_id),
      session_closed: known.session_closed, balance_exceeded: known.balance_exceeded });
  }
  if (!UUID.test(b.id ?? '') || !isId(b.store_id) || !isId(b.register_id) || !isId(b.session_id) || !isId(b.customer_id)
    || !COUNTED_METHODS.includes(b.method) || !isInt(b.amount, 1) || !isNote(b.note) || !isId(b.created_by) || !isDate(b.created_at)) {
    return err(res, 400, 'INVALID_DATA', 'Règlement invalide');
  }
  if (!req.user.store_ids.includes(b.store_id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  if (!customers.some((c) => c.id === b.customer_id)) return err(res, 404, 'NOT_FOUND', 'Client introuvable');
  const { session, ...refused } = sessionOf(b);
  if (!session) return res.status(refused.status).json(refused.body);
  const session_closed = session.status === 'closed';
  const balance_exceeded = b.amount > customerBalance(b.customer_id);
  if (balance_exceeded) console.warn(`Règlement ${b.id} supérieur au reste dû du client ${b.customer_id} : à vérifier au back-office`);
  customerPayments.set(b.id, {
    id: b.id, store_id: b.store_id, register_id: b.register_id, session_id: b.session_id, customer_id: b.customer_id, method: b.method,
    amount: b.amount, note: b.note ?? null, created_by: b.created_by, created_at: b.created_at, session_closed, balance_exceeded,
    received_at: new Date().toISOString(),
  });
  save();
  res.status(201).json({ id: b.id, status: 'created', balance: customerBalance(b.customer_id), session_closed, balance_exceeded });
});

/** §5 et §10 : une vente ou un retour porte la session ouverte de sa caisse. Renvoie l'erreur, ou la session. */
function sessionOf(doc) {
  const session = cashSessions.get(doc.session_id);
  if (!session) return { status: 422, body: error('SESSION_UNKNOWN', 'Session de caisse inconnue') };
  if (session.store_id !== doc.store_id || session.register_id !== doc.register_id) {
    return { status: 422, body: error('SESSION_MISMATCH', 'Session d’un autre magasin ou d’une autre caisse') };
  }
  return { session };
}

// §5 et §10 (contrat 0.7) : quantité entière sur une ligne « unit », 3 décimales au plus sur une ligne « kg ».
// Une ligne sans unit vient d'une caisse d'avant 0.7 : acceptée telle quelle.
const fitsUnit = (unit, q) => unit === undefined
  || (unit === 'unit' && Number.isInteger(q)) || (unit === 'kg' && Math.abs(q * 1000 - Math.round(q * 1000)) < 1e-6);

function createSale(sale) {
  const known = sales.get(sale.id);
  if (known) return { status: 200, body: { id: sale.id, status: 'duplicate', stock_warning: false, session_closed: known.session_closed ?? false } };
  if (!isApproval(sale.approved_by)) return { status: 400, body: error('INVALID_DATA', 'approved_by invalide') };
  const badLine = (sale.lines ?? []).findIndex((l) => !l || !(typeof l.quantity === 'number' && l.quantity > 0) || !fitsUnit(l.unit, l.quantity));
  if (badLine >= 0) return { status: 400, body: error('INVALID_DATA', 'Quantité ou unité invalide', { line_index: badLine }) };
  // §5 : une session déjà clôturée n'empêche pas d'enregistrer la vente : elle a eu lieu.
  const { session, ...refused } = sessionOf(sale);
  if (!session) return refused;
  const session_closed = session.status === 'closed';
  const expected = saleTotals(sale.lines ?? [], sale.other_charges, sale.global_discount);
  if (!['ht', 'tva', 'ttc'].every((k) => Math.abs(expected[k] - sale.totals?.[k]) <= 1)) {
    return { status: 422, body: error('TOTALS_MISMATCH', 'Totaux incohérents', { expected }) };
  }
  // §5 : la somme des paiements ne dépasse pas le total ; moins que le total, ou du crédit, seulement pour un client.
  const payments = sale.payments ?? [];
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  // Arrondi des espèces (0.26) : dû = TTC + écart, écart entier < 1 DH et seulement avec des espèces.
  const rounding = sale.rounding ?? 0;
  if (!Number.isInteger(rounding) || Math.abs(rounding) > 99 || (rounding !== 0 && !payments.some((p) => p.method === 'cash'))) {
    return { status: 400, body: error('INVALID_DATA', 'Arrondi invalide') };
  }
  const owed = sale.totals.ttc + rounding;
  const credit = paid < owed || payments.some((p) => p.method === 'credit');
  if (paid > owed || (credit && !sale.customer_id)) {
    return { status: 422, body: error('PAYMENTS_MISMATCH', 'Paiements incohérents', { paid }) };
  }
  let stock_warning = false;
  for (const line of sale.lines) {
    const product = products.find((p) => p.id === line.product_id);
    if (!product) continue;
    product.stock_by_store[sale.store_id] = round3((product.stock_by_store[sale.store_id] ?? 0) - line.quantity); // kg : 3 décimales
    product.updated_at = new Date().toISOString();
    if (product.stock_by_store[sale.store_id] < 0) stock_warning = true;
  }
  const approval_warning = approvalWarning(sale.approved_by, sale.store_id);
  sales.set(sale.id, { ...sale, session_closed, approval_warning, received_at: new Date().toISOString() });
  breakline?.adjust(`sale:${sale.id}`, sale.lines.map((l) => [l.product_id, -l.quantity]));
  return { status: 201, body: { id: sale.id, status: 'created', stock_warning, session_closed } };
}

app.post('/api/sales', (req, res) => {
  const { status, body } = createSale(req.body ?? {});
  if (status === 201) save();
  res.status(status).json(body);
});

app.post('/api/sales/batch', (req, res) => {
  const results = (req.body?.sales ?? []).map((s) => {
    const { status, body } = createSale(s ?? {});
    return status >= 400 ? { id: s?.id, status: 'error', error: body.error } : body;
  });
  if (results.some((r) => r.status === 'created')) save();
  res.json({ results });
});

// Annulation (§5) : un responsable, ou un caissier avec l'accord d'un responsable du magasin (approved_by, contrat 0.8).
app.post('/api/sales/:id/cancel', (req, res) => {
  const approvedBy = req.body?.approved_by ?? null;
  if (!isApproval(approvedBy)) return err(res, 400, 'INVALID_DATA', 'approved_by invalide');
  const sale = sales.get(req.params.id);
  if (!sale || !req.user.store_ids.includes(sale.store_id)) return err(res, 404, 'NOT_FOUND', 'Vente introuvable');
  const responsible = (u) => u && ['admin', 'manager'].includes(u.role) && u.store_ids.includes(sale.store_id);
  if (!['admin', 'manager'].includes(req.user.role) && !responsible(users.find((u) => u.id === approvedBy))) {
    return err(res, 403, 'FORBIDDEN', 'Annulation réservée à un responsable du magasin');
  }
  if (sale.status === 'cancelled') return res.json({ id: sale.id, status: 'cancelled' });
  if ([...refunds.values()].some((r) => r.original_sale_id === sale.id)) {
    return err(res, 422, 'SALE_REFUNDED', 'Cette vente a déjà des retours : elle ne peut plus être annulée');
  }
  for (const line of sale.lines) {
    const product = products.find((p) => p.id === line.product_id);
    if (product) product.stock_by_store[sale.store_id] = round3(product.stock_by_store[sale.store_id] + line.quantity);
  }
  breakline?.adjust(`cancel:${sale.id}`, sale.lines.map((l) => [l.product_id, l.quantity]));
  sale.status = 'cancelled';
  sale.cancel_approved_by = approvedBy;
  save();
  res.json({ id: sale.id, status: 'cancelled' });
});

app.get('/api/sales', (_req, res) => res.json([...sales.values()])); // pratique pour vérifier pendant le dev

// --- Retours (§5, §10) ------------------------------------------------------------------------------------

const withoutMeta = ({ session_closed: _c, received_at: _r, approval_warning: _a, ...doc }) => doc; // champs internes de la fausse API
const refundsOf = (saleId) => [...refunds.values()].filter((r) => r.original_sale_id === saleId);

app.get('/api/sales/by-number/:number', (req, res) => {
  const sale = [...sales.values()].find((s) => s.number === req.params.number);
  if (!sale || !req.user.store_ids.includes(sale.store_id)) return err(res, 404, 'NOT_FOUND', 'Vente introuvable');
  const customer = customers.find((c) => c.id === sale.customer_id);
  res.json({
    sale: withoutMeta(sale),
    customer: customer ? { id: customer.id, name: customer.name } : null,
    refunds: refundsOf(sale.id).map(withoutMeta),
  });
});

const REASONS = ['defective', 'cashier_error', 'changed_mind', 'other'];
const METHODS = ['cash', 'card', 'mobile', 'qr', 'credit'];
const round3 = (n) => Math.round(n * 1000) / 1000;
const isQuantity = (v) => typeof v === 'number' && v > 0 && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6; // 3 décimales
const sumOf = (list, fn) => list.reduce((n, x) => n + fn(x), 0);
const creditOf = (payments) => sumOf(payments.filter((p) => p.method === 'credit'), (p) => p.amount);

function validRefund(b) {
  return UUID.test(b.id ?? '') && isId(b.number) && isId(b.store_id) && isId(b.register_id) && isId(b.session_id)
    && isId(b.original_sale_id) && isId(b.cashier_id) && isApproval(b.approved_by)
    && (b.customer_id === null || isId(b.customer_id)) && isDate(b.created_at)
    && REASONS.includes(b.reason) && isNote(b.reason_text) && (b.reason !== 'other' || isText(b.reason_text))
    && Array.isArray(b.lines) && b.lines.length > 0
    && b.lines.every((l) => l && Number.isInteger(l.line_index) && l.line_index >= 0 && isQuantity(l.quantity) && fitsUnit(l.unit, l.quantity)
      && ['total_ht', 'total_tva', 'total_ttc'].every((k) => isInt(l[k], 0)))
    && new Set(b.lines.map((l) => l.line_index)).size === b.lines.length
    && b.totals && ['ht', 'tva', 'ttc'].every((k) => isInt(b.totals[k], 0))
    && Array.isArray(b.payments) && b.payments.length > 0 && b.payments.every((p) => p && METHODS.includes(p.method) && isInt(p.amount, 1))
    && Number.isInteger(b.rounding ?? 0) && Math.abs(b.rounding ?? 0) <= 99
    && sumOf(b.payments, (p) => p.amount) === b.totals.ttc + (b.rounding ?? 0); // arrondi des espèces (0.26)
}

app.post('/api/refunds', (req, res) => {
  const b = req.body ?? {};
  const known = refunds.get(b.id);
  if (known) return res.json({ id: b.id, status: 'duplicate', session_closed: known.session_closed });
  if (!validRefund(b)) return err(res, 400, 'INVALID_DATA', 'Retour invalide');
  const sale = sales.get(b.original_sale_id);
  if (!sale) return err(res, 422, 'SALE_UNKNOWN', 'Vente d’origine inconnue');
  if (sale.status === 'cancelled') return err(res, 422, 'SALE_CANCELLED', 'Vente d’origine annulée');
  if (sale.store_id !== b.store_id) return err(res, 422, 'STORE_MISMATCH', 'Le retour se fait dans le magasin de la vente');
  const { session, ...refused } = sessionOf(b);
  if (!session) return res.status(refused.status).json(refused.body);
  if (b.customer_id !== (sale.customer_id ?? null)) return err(res, 422, 'CUSTOMER_MISMATCH', 'Le client n’est pas celui de la vente');

  // §7 : chaque ligne est recalculée à partir des retours déjà reçus, à 1 centime près ; jamais plus que son payé.
  const previous = refundsOf(sale.id);
  const paid = paidByLine(sale.lines, sale.other_charges, sale.global_discount);
  for (const l of b.lines) {
    const original = sale.lines[l.line_index];
    if (!original || (original.id ?? null) !== (l.original_line_id ?? null) || (original.unit ?? null) !== (l.unit ?? null)) {
      return err(res, 422, 'LINE_MISMATCH', 'Ligne de vente introuvable', { line_index: l.line_index });
    }
    const before = previous.flatMap((r) => r.lines).filter((x) => x.line_index === l.line_index);
    const returned = round3(sumOf(before, (x) => x.quantity));
    const remaining = round3(original.quantity - returned);
    if (l.quantity > remaining) return err(res, 422, 'RETURN_EXCEEDS', 'Plus que ce qui reste à retourner', { line_index: l.line_index, remaining });
    const expected = refundLine(paid[l.line_index], original.tva_rate, original.quantity, returned, l.quantity);
    const off = ['ht', 'tva', 'ttc'].some((k) => Math.abs(expected[k] - l[`total_${k}`]) > 1);
    if (off || sumOf(before, (x) => x.total_ttc) + l.total_ttc > paid[l.line_index]) {
      return err(res, 422, 'TOTALS_MISMATCH', 'Montant remboursé incohérent', { line_index: l.line_index, expected });
    }
  }
  const lineSum = (k) => sumOf(b.lines, (l) => l[`total_${k}`]);
  if (['ht', 'tva', 'ttc'].some((k) => Math.abs(lineSum(k) - b.totals[k]) > 1)) return err(res, 422, 'TOTALS_MISMATCH', 'Totaux incohérents');
  // Le crédit réduit la dette du client : pas plus que le crédit de la vente pas encore remboursé.
  const creditLeft = creditOf(sale.payments ?? []) - sumOf(previous, (r) => creditOf(r.payments));
  if (creditOf(b.payments) > creditLeft) return err(res, 422, 'CREDIT_EXCEEDED', 'Crédit remboursé supérieur au crédit de la vente', { available: creditLeft });

  for (const l of b.lines) { // les articles reviennent en stock dans le magasin
    const product = products.find((p) => p.id === sale.lines[l.line_index].product_id);
    if (!product) continue;
    product.stock_by_store[b.store_id] = round3((product.stock_by_store[b.store_id] ?? 0) + l.quantity);
    product.updated_at = new Date().toISOString();
  }
  breakline?.adjust(`refund:${b.id}`, b.lines.map((l) => [sale.lines[l.line_index].product_id, l.quantity]));
  const session_closed = session.status === 'closed';
  const approval_warning = approvalWarning(b.approved_by, b.store_id);
  refunds.set(b.id, { ...b, session_closed, approval_warning, received_at: new Date().toISOString() });
  save();
  res.status(201).json({ id: b.id, status: 'created', session_closed });
});

// --- Sessions de caisse (§9) ------------------------------------------------------------------------------

const SESSION_FIELDS = ['id', 'store_id', 'register_id', 'status', 'opened_by', 'opened_at', 'opening_cash', 'opening_note',
  'closed_by', 'approved_by', 'closed_at', 'counts', 'cash_count', 'closing_note', 'released_at'];
const publicSession = (s) => Object.fromEntries(SESSION_FIELDS.map((k) => [k, s[k] ?? null]));

const COUNTED_METHODS = ['cash', 'card', 'mobile', 'qr'];
// Une caisse pas encore mise à jour (ou une clôture en attente hors ligne) n'envoie pas de comptage QR.
const REQUIRED_COUNTS = ['cash', 'card', 'mobile']; // le crédit n'est pas de l'argent reçu

/**
 * Montants attendus d'après ce que l'API a reçu (§9) : espèces = fond + ventes non annulées − remboursements
 * + règlements de dettes + entrées − sorties ; carte, mobile = ventes − remboursements + règlements de la session.
 */
function expectedByMethod(session) {
  const expected = { cash: session.opening_cash, card: 0, mobile: 0, qr: 0 };
  for (const sale of sales.values()) {
    if (sale.session_id !== session.id || sale.status === 'cancelled') continue;
    for (const p of sale.payments ?? []) if (p.method in expected) expected[p.method] += p.amount;
  }
  for (const refund of refunds.values()) {
    if (refund.session_id !== session.id) continue;
    for (const p of refund.payments) if (p.method in expected) expected[p.method] -= p.amount;
  }
  for (const p of customerPayments.values()) if (p.session_id === session.id && p.method in expected) expected[p.method] += p.amount;
  for (const m of cashMovements.values()) if (m.session_id === session.id) expected.cash += m.type === 'in' ? m.amount : -m.amount;
  return expected;
}

// Espèces ≥ 0 ; carte et mobile peuvent être négatifs quand les retours de la session dépassent les ventes (§9).
const isAmount = (method, v) => (method === 'cash' ? isInt(v, 0) : Number.isSafeInteger(v));
const isCount = (c) => c && COUNTED_METHODS.includes(c.method) && isAmount(c.method, c.expected) && isAmount(c.method, c.counted)
  && Number.isInteger(c.difference);
const validCounts = (counts) => Array.isArray(counts) && new Set(counts.map((c) => c?.method)).size === counts.length && counts.every(isCount)
  && REQUIRED_COUNTS.every((m) => counts.some((c) => c.method === m));
const validCashCount = (lines) => lines === null || lines === undefined || (Array.isArray(lines)
  && lines.every((l) => l && isInt(l.value, 1) && isInt(l.quantity, 0))
  && new Set(lines.map((l) => l.value)).size === lines.length);

app.get('/api/cash-sessions/current', (req, res) => {
  const registerId = req.query.register_id;
  if (!registerId) return err(res, 400, 'REGISTER_REQUIRED', 'register_id est obligatoire');
  const open = [...cashSessions.values()].find((s) => s.register_id === registerId && s.status === 'open');
  res.json({ session: open ? publicSession(open) : null });
});

app.post('/api/cash-sessions', (req, res) => {
  const b = req.body ?? {};
  if (cashSessions.has(b.id)) return res.json({ id: b.id, status: 'duplicate' });
  if (!UUID.test(b.id ?? '') || !isId(b.store_id) || !isId(b.register_id) || !isId(b.opened_by) || !isDate(b.opened_at)
    || !isInt(b.opening_cash, 0) || !isNote(b.opening_note)) {
    return err(res, 400, 'INVALID_DATA', 'Ouverture de caisse invalide');
  }
  const store = stores.find((s) => s.id === b.store_id);
  if (!store?.registers.some((r) => r.id === b.register_id)) return err(res, 422, 'REGISTER_MISMATCH', 'Cette caisse n’appartient pas à ce magasin');
  const open = [...cashSessions.values()].find((s) => s.register_id === b.register_id && s.status === 'open');
  if (open) return err(res, 409, 'SESSION_ALREADY_OPEN', 'Une autre session est déjà ouverte sur cette caisse', { session_id: open.id });
  cashSessions.set(b.id, {
    id: b.id, store_id: b.store_id, register_id: b.register_id, status: 'open',
    opened_by: b.opened_by, opened_at: b.opened_at, opening_cash: b.opening_cash, opening_note: b.opening_note ?? null,
    closed_by: null, closed_at: null, counts: null, cash_count: null, closing_note: null,
    received_at: new Date().toISOString(),
  });
  save();
  res.status(201).json({ id: b.id, status: 'created' });
});

app.post('/api/cash-movements', (req, res) => {
  const b = req.body ?? {};
  const known = cashMovements.get(b.id);
  if (known) return res.json({ id: b.id, status: 'duplicate', session_closed: known.session_closed });
  if (!UUID.test(b.id ?? '') || !isId(b.session_id) || !['in', 'out'].includes(b.type) || !isInt(b.amount, 1) || !isText(b.reason)
    || !isId(b.created_by) || !isApproval(b.approved_by) || !isDate(b.created_at)) {
    return err(res, 400, 'INVALID_DATA', 'Mouvement d’espèces invalide');
  }
  const session = cashSessions.get(b.session_id);
  if (!session) return err(res, 422, 'SESSION_UNKNOWN', 'Session de caisse inconnue');
  const session_closed = session.status === 'closed';
  cashMovements.set(b.id, {
    id: b.id, session_id: b.session_id, type: b.type, amount: b.amount, reason: b.reason, created_by: b.created_by,
    approved_by: b.approved_by ?? null, created_at: b.created_at, session_closed,
    approval_warning: approvalWarning(b.approved_by, session.store_id), received_at: new Date().toISOString(),
  });
  save();
  res.status(201).json({ id: b.id, status: 'created', session_closed });
});

app.post('/api/cash-sessions/:id/close', (req, res) => {
  const session = cashSessions.get(req.params.id);
  if (!session) return err(res, 404, 'NOT_FOUND', 'Session de caisse introuvable');
  if (session.status === 'closed') return res.json({ id: session.id, status: 'duplicate', expected_mismatch: session.expected_mismatch });
  const b = req.body ?? {};
  if (!isId(b.closed_by) || !isApproval(b.approved_by) || !isDate(b.closed_at) || !validCounts(b.counts) || !validCashCount(b.cash_count)
    || !isNote(b.closing_note)) {
    return err(res, 400, 'INVALID_DATA', 'Clôture invalide');
  }
  if (b.counts.some((c) => c.difference !== c.counted - c.expected)) return err(res, 422, 'DIFFERENCE_MISMATCH', 'Écart incohérent');
  const cash = b.counts.find((c) => c.method === 'cash');
  if (b.cash_count && b.cash_count.reduce((n, l) => n + l.value * l.quantity, 0) !== cash.counted) {
    return err(res, 422, 'CASH_COUNT_MISMATCH', 'Le détail du comptage ne donne pas les espèces comptées');
  }
  if (b.counts.some((c) => c.difference !== 0) && !b.closing_note) {
    return err(res, 422, 'CLOSING_NOTE_REQUIRED', 'Note obligatoire quand il y a un écart');
  }
  // La clôture a eu lieu : elle est acceptée même si l'API n'arrive pas aux mêmes attendus, et signalée.
  // Le seuil d'écart n'est pas recontrôlé ici : la caisse l'a appliqué au moment de la clôture (§9, §11).
  const recomputed = expectedByMethod(session);
  const expected_mismatch = b.counts.some((c) => c.expected !== recomputed[c.method]);
  Object.assign(session, {
    status: 'closed', closed_by: b.closed_by, approved_by: b.approved_by ?? null, closed_at: b.closed_at, counts: b.counts,
    cash_count: b.cash_count ?? null, closing_note: b.closing_note ?? null, expected_mismatch, api_expected: recomputed,
    approval_warning: approvalWarning(b.approved_by, session.store_id),
  });
  save();
  res.json({ id: session.id, status: 'closed', expected_mismatch });
});

// Libération à la déconnexion et reprise par un autre poste (contrat 0.15, §9).
function openSessionOr(res, id) {
  const session = cashSessions.get(id);
  if (!session) return err(res, 404, 'NOT_FOUND', 'Session de caisse introuvable'), null;
  if (session.status === 'closed') return err(res, 409, 'SESSION_CLOSED', 'Cette session de caisse est déjà clôturée'), null;
  return session;
}

app.post('/api/cash-sessions/:id/release', (req, res) => {
  const session = openSessionOr(res, req.params.id);
  if (!session) return;
  if (session.released_at) return res.json({ id: session.id, status: 'duplicate', released_at: session.released_at });
  session.released_at = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  save();
  res.json({ id: session.id, status: 'released', released_at: session.released_at });
});

app.post('/api/cash-sessions/:id/claim', (req, res) => {
  const session = openSessionOr(res, req.params.id);
  if (!session) return;
  if (!session.released_at) return err(res, 409, 'SESSION_HELD', 'Cette session est tenue par un autre poste');
  session.released_at = null;
  save();
  res.json({ session: publicSession(session), expected: expectedByMethod(session) });
});

// Pratique pour vérifier pendant le dev, hors contrat (comme GET /api/sales).
app.get('/api/cash-sessions', (_req, res) => res.json([...cashSessions.values()]));
app.get('/api/cash-movements', (_req, res) => res.json([...cashMovements.values()]));
// Pièces réservées en ligne (contrat 0.14) : la fausse API n'a pas de précommandes, rien n'est réservé.
app.get('/api/breakline/reservations', (req, res) => {
  if (!req.user.store_ids.includes(String(req.query.store_id ?? ''))) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  res.json({ at: null, items: [] });
});

// Arrivage saisi à la caisse (contrat 0.14) : le stock monte tout de suite ; idempotent par id.
const receptions = new Map();
const receptionOut = (r) => ({ ...r, lines_count: r.lines.length });
app.get('/api/receptions', (req, res) => {
  const storeId = String(req.query.store_id ?? '');
  if (!req.user.store_ids.includes(storeId)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  const since = Date.now() - 86_400_000;
  res.json([...receptions.values()].filter((r) => r.store_id === storeId && Date.parse(r.created_at) >= since).reverse().map(receptionOut));
});
app.post('/api/receptions', (req, res) => {
  const b = req.body ?? {};
  const known = receptions.get(b.id);
  if (known) return res.json({ reception: receptionOut(known), lines: known.lines, status: 'duplicate' });
  if (!UUID.test(b.id ?? '')) return err(res, 400, 'INVALID_DATA', 'id : UUID généré par la caisse');
  if (!req.user.store_ids.includes(b.store_id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  if (!Array.isArray(b.lines) || b.lines.length === 0 || b.lines.length > 200) return err(res, 400, 'INVALID_DATA', 'Entre 1 et 200 lignes');
  const lines = [];
  for (const [i, l] of b.lines.entries()) {
    const product = products.find((p) => p.id === l?.product_id && p.active);
    if (!product) return err(res, 422, 'PRODUCT_UNKNOWN', 'Article inconnu ou désactivé');
    const q = l.quantity;
    if (typeof q !== 'number' || q <= 0 || q > 1000 || (product.unit === 'unit' && !Number.isInteger(q))) {
      return err(res, 400, 'INVALID_QUANTITY', 'Quantité invalide');
    }
    lines.push({ line: i + 1, product_id: product.id, code: product.code, name: product.name, unit: product.unit, quantity: q, product });
  }
  for (const { product, quantity } of lines) {
    product.stock_by_store[b.store_id] = round3((product.stock_by_store[b.store_id] ?? 0) + quantity);
    product.updated_at = new Date().toISOString();
  }
  const reception = {
    id: b.id, number: `ARR-${String(receptions.size + 1).padStart(6, '0')}`, store_id: b.store_id, supplier_name: b.supplier_name ?? null,
    note: b.note ?? null, created_by_name: users.find((u) => u.id === req.user.id)?.name ?? req.user.id, created_at: new Date().toISOString(),
    status: 'open', lines: lines.map(({ product: _p, ...l }) => l),
  };
  receptions.set(b.id, reception);
  res.status(201).json({ reception: receptionOut(reception), lines: reception.lines, status: 'created' });
});

// « Recompter » (0.19) : comptage à l'aveugle. Écart au-delà de 5 % du stock (1 pièce, 100 g au moins) : second
// comptage demandé, sans dire de combien ; deux comptages identiques sont enregistrés. Permissions non simulées.
const stockCounts = new Map();
const stockLosses = new Map();
// Comptage tournant (contrat 0.22) : la fausse API propose les articles au stock nul ou négatif, puis les premiers du
// catalogue (elle ne connaît pas la fréquence de vente). Jamais le stock : le comptage reste à l'aveugle.
app.get('/api/stock-counts/suggestions', (req, res) => {
  const storeId = String(req.query.store_id ?? '');
  if (!req.user.store_ids.includes(storeId)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  const counted = new Set([...stockCounts.values()].filter((c) => Date.now() - Date.parse(c.created_at) < 86_400_000).map((c) => c.product_id));
  const tracked = products.filter((p) => p.active && p.stock_tracked !== false && !counted.has(p.id));
  const urgent = tracked.filter((p) => (p.stock_by_store[storeId] ?? 0) < 0).map((p) => ({ product_id: p.id, name: p.name, reason: 'negative' }));
  const others = tracked.filter((p) => (p.stock_by_store[storeId] ?? 0) >= 0).map((p) => ({ product_id: p.id, name: p.name, reason: 'long_ago' }));
  res.json({ items: [...urgent, ...others].slice(0, 3) });
});

app.post('/api/stock-counts', (req, res) => {
  const b = req.body ?? {};
  const known = stockCounts.get(b.id);
  if (known) return res.json({ ...known, status: 'duplicate' });
  if (!UUID.test(b.id ?? '')) return err(res, 400, 'INVALID_DATA', 'id : UUID généré par la caisse');
  if (!req.user.store_ids.includes(b.store_id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  const product = products.find((p) => p.id === b.product_id && p.active);
  if (!product) return err(res, 422, 'PRODUCT_UNKNOWN', 'Article inconnu ou désactivé');
  const q = b.counted;
  if (typeof q !== 'number' || q < 0 || q > 100000 || (product.unit === 'unit' && !Number.isInteger(q))) {
    return err(res, 400, 'INVALID_QUANTITY', 'Quantité invalide');
  }
  const expected = product.stock_by_store[b.store_id] ?? 0;
  const tolerance = Math.max(product.unit === 'kg' ? 0.1 : 1, Math.abs(expected) * 0.05);
  const big = Math.abs(q - expected) > tolerance;
  if (big && b.previous_count !== q) {
    return err(res, 409, 'RECOUNT_NEEDED', b.previous_count == null
      ? 'Écart important avec le stock enregistré : recomptez l’article avant de valider'
      : 'Les deux comptages ne concordent pas : recomptez une dernière fois');
  }
  product.stock_by_store[b.store_id] = q;
  product.updated_at = new Date().toISOString();
  const out = {
    id: b.id, store_id: b.store_id, product_id: product.id, name: product.name, unit: product.unit, counted: q, expected,
    delta: round3(q - expected), stock: q, recounted: b.previous_count != null, flagged: big && !b.approved_by,
    resolved_out_of_stock: 0, approved_by: b.approved_by ?? null, created_at: new Date().toISOString(),
  };
  stockCounts.set(b.id, out);
  res.status(201).json({ ...out, status: 'created' });
});

// Perte, casse, périmé (contrat 0.20) : l'article sort du stock avec son motif ; quantité inhabituelle à confirmer.
const LOSS_REASONS = { broken: 'Cassé', expired: 'Périmé', damaged: 'Abîmé, invendable', stolen: 'Volé ou disparu', other: 'Autre' };
app.post('/api/stock-losses', (req, res) => {
  const b = req.body ?? {};
  const known = stockLosses.get(b.id);
  if (known) return res.json({ ...known, status: 'duplicate' });
  if (!UUID.test(b.id ?? '')) return err(res, 400, 'INVALID_DATA', 'id : UUID généré par la caisse');
  if (!req.user.store_ids.includes(b.store_id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  const product = products.find((p) => p.id === b.product_id && p.active);
  if (!product) return err(res, 422, 'PRODUCT_UNKNOWN', 'Article inconnu ou désactivé');
  const q = b.quantity;
  if (typeof q !== 'number' || q <= 0 || q > 1000 || (product.unit === 'unit' && !Number.isInteger(q))) {
    return err(res, 400, 'INVALID_QUANTITY', 'Quantité invalide');
  }
  if (!Object.hasOwn(LOSS_REASONS, b.reason)) return err(res, 400, 'INVALID_DATA', 'Motif inconnu');
  if (b.reason === 'other' && !String(b.note ?? '').trim()) return err(res, 400, 'NOTE_REQUIRED', 'Motif « Autre » : dites ce qui s’est passé');
  const before = product.stock_by_store[b.store_id] ?? 0;
  const unusual = q > Math.max(before, 0) || q > (product.unit === 'kg' ? 10 : 20);
  if (unusual && b.confirmed !== true) {
    return err(res, 409, 'CONFIRM_NEEDED', q > Math.max(before, 0) ? `Plus que le stock enregistré (${before}) : confirmez la quantité` : `${q} d’un coup : confirmez la quantité`);
  }
  product.stock_by_store[b.store_id] = round3(before - q);
  product.updated_at = new Date().toISOString();
  const out = {
    id: b.id, store_id: b.store_id, product_id: product.id, name: product.name, unit: product.unit, quantity: q, reason: b.reason,
    note: b.note ?? null, stock_before: before, stock: product.stock_by_store[b.store_id], flagged: unusual && !b.approved_by,
    approved_by: b.approved_by ?? null, created_at: new Date().toISOString(),
  };
  stockLosses.set(b.id, out);
  res.status(201).json({ ...out, status: 'created' });
});

// Donner un droit depuis la caisse (contrat 0.21). La fausse API n'envoie pas de permissions : la caisse ne propose
// donc pas la case ; la route répond comme le serveur pour les essais à la main.
const permissionRequests = new Map();
app.post('/api/permission-requests', (req, res) => {
  const b = req.body ?? {};
  const known = permissionRequests.get(b.id);
  if (known) return res.json({ ...known, duplicate: true });
  if (!UUID.test(b.id ?? '')) return err(res, 400, 'INVALID_DATA', 'id : UUID généré par la caisse');
  if (!req.user.store_ids.includes(b.store_id)) return err(res, 403, 'FORBIDDEN', 'Magasin non autorisé');
  const approver = users.find((u) => u.id === b.approver_id && ['manager', 'admin'].includes(u.role) && u.store_ids.includes(b.store_id));
  if (!approver || approver.id === req.user.id) return err(res, 403, 'FORBIDDEN', 'Responsable inconnu, ou pas responsable de ce magasin');
  if (String(b.pin ?? '') !== approver.pin) return err(res, 403, 'PIN_INVALID', 'PIN incorrect : rien n’est donné');
  const out = { id: b.id, user_id: req.user.id, store_id: b.store_id, code: String(b.code ?? ''), label: String(b.code ?? ''),
    status: approver.role === 'admin' ? 'granted' : 'pending', requested_by: approver.id, requested_by_name: approver.name, created_at: new Date().toISOString() };
  permissionRequests.set(b.id, out);
  res.status(201).json(out);
});

app.get('/api/refunds', (_req, res) => res.json([...refunds.values()]));

// Sur ce poste seulement : ses tokens se fabriquent à la main (tok.u_1.x = administrateur) et elle sert les clients
// en clair. Ouverte au réseau (HOST=0.0.0.0, pour un essai sur tablette), n'importe qui sur le Wi-Fi y aurait accès.
// Ne jamais la déployer.
const PORT = process.env.PORT ?? 4000;
const HOST = process.env.HOST ?? '127.0.0.1';
app.listen(PORT, HOST, () => console.log(`Fausse API sur http://${HOST}:${PORT}/api`));
