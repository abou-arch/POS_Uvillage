// Permissions du POS : ce que chaque utilisateur peut faire, réglé en base au lieu d'être codé en dur par rôle.
//
// - Catalogue : codes stables (« stock.reception », « sale.cancel »…), chacun avec un libellé, un domaine et les
//   limites qu'il accepte (max_percent, max_quantity, max_amount).
// - Niveaux : deny (refusé) · approval (avec l'accord d'un responsable, §11 du contrat : approved_by) · allow (permis)
//   · allow_review (permis, mais « à vérifier » au back-office ; la file viendra plus tard, il se comporte comme allow).
// - Rôles (table roles) avec leurs permissions (role_permissions) ; exceptions par personne (user_permissions), pour
//   tous ses magasins ou pour un seul. Ordre : exception personne + magasin > exception personne > rôle > refusé.
// - Rôles système Administrateur, Responsable et Caissier : créés au démarrage, ils reproduisent les règles d'avant
//   (admin : tout, partout ; manager : ses magasins, sans utilisateurs ni réglages ; cashier : la caisse).
// - Codes non délégables (utilisateurs, permissions, remise à zéro, tous les magasins) : réservés à l'administrateur,
//   jamais modifiables, ni par rôle ni par exception.
// Une opération faite hors ligne par la caisse n'est jamais refusée après coup : elle est acceptée et signalée.
import { randomUUID } from 'node:crypto';
import { all, get, getSetting, nowIso, run, setSetting } from './db.js';
import { fail } from './validate.js';

export const LEVELS = ['deny', 'approval', 'allow', 'allow_review'];
export const LIMIT_KEYS = ['max_percent', 'max_quantity', 'max_amount'];

/** Niveau qui laisse faire seul (allow_review : permis, « à vérifier » plus tard). */
export const isAllowed = (level) => level === 'allow' || level === 'allow_review';

export const SYSTEM_ROLES = [
  { id: 'admin', name: 'Administrateur' },
  { id: 'manager', name: 'Responsable' },
  { id: 'cashier', name: 'Caissier' },
];

const A = 'allow';
const D = 'deny';
const P = 'approval';

/**
 * Catalogue. `defaults` : niveau de chaque rôle système (admin, manager, cashier), tel qu'avant les permissions.
 * `limits` : limites que ce code accepte. `delegable: false` : réservé à l'administrateur, non modifiable.
 */
/**
 * Où chaque permission agit à la caisse (contrat 0.19) : même texte que la caisse (pos-caisse/src/state/rights.ts,
 * vérifié par les tests) et que la page Permissions du back-office. Absent : la permission ne change rien à la caisse.
 */
export const POS_WHERE = {
  'sale.discount': 'Champ « Remise » du panier, au-delà du plafond du magasin',
  'sale.out_of_stock': 'Article en rupture ajouté au panier',
  'sale.cancel': 'Bouton « Tickets », puis « Annuler » sur la vente',
  'sale.refund': 'Bouton « Retour » en haut de l’écran',
  'sale.delete_held': 'Bouton « Liste d’attente », puis la corbeille',
  'breakline.pickup': 'Code de la précommande tapé ou scanné dans le champ de scan',
  'cash.movement': 'Bouton « Session », puis « Entrée / sortie d’espèces »',
  'cash.close_gap': 'Bouton « Session », puis « Fermer la caisse »',
  'approval.grant': 'Fenêtre « Autorisation responsable » : votre nom et votre PIN',
  'stock.reception': 'Bouton « Arrivage » en haut de l’écran',
  'stock.inventory': 'Bouton « Recompter » en haut de l’écran, ou « Recompter maintenant » après une vente hors stock',
  'catalog.create': 'Bouton « Nouvel article », ou code-barres inconnu scanné',
  'stock.loss': 'Bouton « Perte » en haut de l’écran',
  'catalog.barcode': 'Code-barres inconnu scanné : « Associer à un article »',
  'catalog.pin': 'Bouton « Épingler » au-dessus de la grille des articles',
  'catalog.online': 'Fenêtre « Nouvel article » : case « Proposer aussi en précommande »',
  'customer.create': 'Bouton « + » à côté du client',
  'customer.special': 'Bouton étiquette à côté du client',
  'customer.credit': 'Bouton « Paiement mixte », moyen « Crédit »',
  'customer.payment': 'Bouton « Règlement » en haut de l’écran',
  'backoffice.reports': 'Bouton « Gestion » : tableau de bord et rapports',
  'backoffice.sales': 'Bouton « Gestion » : sessions de caisse',
  'backoffice.access': 'Back-office, à l’adresse /admin : même identifiant et mot de passe',
};

export const CATALOG = [
  // Stock
  { code: 'stock.reception', domain: 'stock', label: 'Saisir un arrivage de marchandise', limits: ['max_quantity'], defaults: [A, A, A] },
  { code: 'stock.adjust', domain: 'stock', label: 'Corriger le stock (ajustement avec motif)', limits: ['max_quantity'], defaults: [A, A, D] },
  { code: 'stock.loss', domain: 'stock', label: 'Sortir du stock (perte, casse, périmé)', limits: ['max_quantity'], defaults: [A, A, D] },
  { code: 'stock.inventory', domain: 'stock', label: 'Faire un inventaire', limits: [], defaults: [A, A, D] },
  // Catalogue
  { code: 'catalog.create', domain: 'catalog', label: 'Créer un article', limits: [], defaults: [A, A, A] },
  { code: 'catalog.edit', domain: 'catalog', label: 'Modifier les articles, catégories et marques', limits: [], defaults: [A, A, D] },
  { code: 'catalog.barcode', domain: 'catalog', label: 'Associer un code-barres à un article qui n’en a pas', limits: [], defaults: [A, A, A] },
  { code: 'catalog.pin', domain: 'catalog', label: 'Épingler des articles en tête de la grille de la caisse', limits: [], defaults: [A, A, D] },
  { code: 'catalog.photo', domain: 'catalog', label: 'Ajouter ou retirer la photo d’un article', limits: [], defaults: [A, A, D] },
  { code: 'catalog.price', domain: 'catalog', label: 'Changer le prix ou la promotion d’un article', limits: ['max_percent'], defaults: [A, A, D] },
  // La caisse envoie « is_online » à la création d'un article, caissier compris : permis à tous, comme avant.
  { code: 'catalog.cost', domain: 'catalog', label: 'Voir et saisir les prix d’achat', limits: [], defaults: [A, A, D] },
  { code: 'catalog.online', domain: 'catalog', label: 'Proposer un article en précommande sur BreakLine', limits: [], defaults: [A, A, A] },
  // Vente (contrôles faits par la caisse, §11 ; le serveur enregistre approved_by et signale)
  { code: 'sale.discount', domain: 'sale', label: 'Remise au-delà du plafond du magasin', limits: ['max_percent', 'max_amount'], defaults: [A, A, P] },
  { code: 'sale.free_price', domain: 'sale', label: 'Vendre à un autre prix que celui du catalogue', limits: ['max_percent'], defaults: [A, A, A] },
  // Vente hors stock : permise à tous quand le magasin l'autorise (réglage du magasin) ; sinon, à ceux qui ont ce droit.
  { code: 'sale.out_of_stock', domain: 'sale', label: 'Vendre un article hors stock, même si le magasin ne l’autorise pas', limits: ['max_quantity'], defaults: [A, D, D] },
  { code: 'sale.cancel', domain: 'sale', label: 'Annuler une vente', limits: ['max_amount'], defaults: [A, A, P] },
  { code: 'sale.refund', domain: 'sale', label: 'Faire un retour et rembourser', limits: ['max_amount'], defaults: [A, A, P] },
  { code: 'sale.delete_held', domain: 'sale', label: 'Supprimer une vente en attente', limits: [], defaults: [A, A, P] },
  // Caisse
  { code: 'cash.movement', domain: 'cash', label: 'Sortie d’espèces', limits: ['max_amount'], defaults: [A, A, P] },
  { code: 'cash.close_gap', domain: 'cash', label: 'Clôturer avec un écart au-delà du seuil du magasin', limits: ['max_amount'], defaults: [A, A, P] },
  { code: 'cash.force_close', domain: 'cash', label: 'Clôturer une session depuis le back-office', limits: [], defaults: [A, A, D] },
  { code: 'approval.grant', domain: 'cash', label: 'Donner son accord avec son PIN (responsable du magasin)', limits: [], defaults: [A, A, D] },
  // Clients
  { code: 'customer.create', domain: 'customer', label: 'Créer un client', limits: [], defaults: [A, A, A] },
  { code: 'customer.special', domain: 'customer', label: 'Créer ou modifier un client spécial (remise)', limits: ['max_percent'], defaults: [A, A, D] },
  { code: 'customer.credit', domain: 'customer', label: 'Vendre à crédit', limits: ['max_amount'], defaults: [A, A, A] },
  { code: 'customer.payment', domain: 'customer', label: 'Encaisser le règlement d’une dette', limits: ['max_amount'], defaults: [A, A, A] },
  // BreakLine
  { code: 'breakline.pickup', domain: 'breakline', label: 'Encaisser le retrait d’une précommande BreakLine', limits: [], defaults: [A, A, A] },
  // Back-office
  { code: 'backoffice.access', domain: 'backoffice', label: 'Ouvrir le back-office', limits: [], defaults: [A, A, D] },
  { code: 'backoffice.stock', domain: 'backoffice', label: 'Back-office : stock, arrivages, ventes hors stock', limits: [], defaults: [A, A, D] },
  { code: 'backoffice.sales', domain: 'backoffice', label: 'Back-office : ventes, retours et sessions de ses magasins', limits: [], defaults: [A, A, D] },
  { code: 'backoffice.sales_own', domain: 'backoffice', label: 'Back-office : ses propres ventes', limits: [], defaults: [A, A, D] },
  { code: 'backoffice.customers', domain: 'backoffice', label: 'Back-office : clients et règlements', limits: [], defaults: [A, A, D] },
  { code: 'backoffice.review', domain: 'backoffice', label: 'Contrôler les opérations « à vérifier »', limits: [], defaults: [A, A, D] },
  { code: 'backoffice.reports', domain: 'backoffice', label: 'Back-office : tableau de bord et rapports', limits: [], defaults: [A, A, D] },
  { code: 'backoffice.purchases', domain: 'backoffice', label: 'Back-office : fournisseurs, achats et dépenses', limits: [], defaults: [A, A, D] },
  { code: 'backoffice.breakline', domain: 'backoffice', label: 'Back-office : connexion BreakLine (état, relance, contrôle)', limits: [], defaults: [A, A, D] },
  { code: 'backoffice.store_policy', domain: 'backoffice', label: 'Régler la vente hors stock de ses magasins', limits: [], defaults: [A, A, D] },
  { code: 'backoffice.reset_code', domain: 'backoffice', label: 'Donner un code de mot de passe oublié aux caissiers de ses magasins', limits: [], defaults: [A, A, D] },
  { code: 'backoffice.settings', domain: 'backoffice', label: 'Réglages : magasins, caisses, balance, TVA, fuseau', limits: [], defaults: [A, D, D] },
  { code: 'backoffice.users', domain: 'backoffice', label: 'Gérer les utilisateurs', limits: [], defaults: [A, D, D], delegable: false },
  { code: 'backoffice.permissions', domain: 'backoffice', label: 'Gérer les rôles et les permissions', limits: [], defaults: [A, D, D], delegable: false },
  { code: 'backoffice.test_reset', domain: 'backoffice', label: 'Remise à zéro avant ouverture', limits: [], defaults: [A, D, D], delegable: false },
  { code: 'store.all', domain: 'backoffice', label: 'Accès à tous les magasins', limits: [], defaults: [A, D, D], delegable: false },
].map((p) => ({ ...p, delegable: p.delegable !== false, pos: POS_WHERE[p.code] ?? null }));


export const DOMAINS = {
  stock: 'Stock', catalog: 'Catalogue', sale: 'Vente', cash: 'Caisse', customer: 'Clients', breakline: 'BreakLine', backoffice: 'Back-office',
};

const BY_CODE = new Map(CATALOG.map((p) => [p.code, p]));
export const permissionOf = (code) => BY_CODE.get(code) ?? null;

/** Tables et rôles système. Idempotent : lancé à chaque ouverture de la base (db.js). */
export function migratePermissions(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    system INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS role_permissions (
    role_id TEXT NOT NULL REFERENCES roles(id),
    code TEXT NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('deny', 'approval', 'allow', 'allow_review')),
    limits TEXT,
    PRIMARY KEY (role_id, code)
  );
  CREATE TABLE IF NOT EXISTS user_permissions (
    user_id TEXT NOT NULL REFERENCES users(id),
    store_id TEXT REFERENCES stores(id),
    code TEXT NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('deny', 'approval', 'allow', 'allow_review')),
    limits TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS user_permissions_key ON user_permissions(user_id, COALESCE(store_id, ''), code);
  CREATE TABLE IF NOT EXISTS permission_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    at TEXT NOT NULL,
    code TEXT NOT NULL,
    store_id TEXT,
    ref TEXT,
    level TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS permission_audit_at ON permission_audit(at);
  -- File « à vérifier » : opérations faites avec le niveau allow_review, contrôlées ensuite au back-office.
  CREATE TABLE IF NOT EXISTS review_items (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    store_id TEXT,
    user_id TEXT NOT NULL,
    ref TEXT,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL,
    reviewed_at TEXT,
    reviewed_by TEXT
  );
  CREATE INDEX IF NOT EXISTS review_items_open ON review_items(store_id, reviewed_at, created_at);`);
  // Rôle d'un utilisateur : role_id (rôle personnalisé, plus tard) sinon sa colonne role (admin, manager, cashier),
  // gardée avec sa contrainte pour la compatibilité.
  const columns = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!columns.has('role_id')) db.exec('ALTER TABLE users ADD COLUMN role_id TEXT');
  SYSTEM_ROLES.forEach((role, index) => {
    run(db, 'INSERT INTO roles (id, name, system) VALUES (?, ?, 1) ON CONFLICT(id) DO UPDATE SET system = 1', role.id, role.name);
    // Code manquant (base existante, nouveau code) : valeur d'origine. Un réglage déjà fait n'est jamais écrasé.
    for (const p of CATALOG) {
      run(db, 'INSERT OR IGNORE INTO role_permissions (role_id, code, level, limits) VALUES (?, ?, ?, NULL)', role.id, p.code, p.defaults[index]);
    }
  });
  // Version 2 : sale.out_of_stock devient un droit en plus du réglage du magasin (refusé par défaut au responsable et
  // au caissier). Les bases créées en version 1 l'avaient à « allow » sans effet : remis à la valeur d'origine, une fois.
  if (getSetting(db, 'permissions_version', 1) < 2) {
    run(db, `UPDATE role_permissions SET level = 'deny' WHERE code = 'sale.out_of_stock' AND role_id IN ('manager', 'cashier')
      AND level = 'allow' AND limits IS NULL`);
    setSetting(db, 'permissions_version', 2);
  }
  // Codes non délégables : toujours ceux d'origine, quoi qu'il y ait en base.
  for (const p of CATALOG.filter((x) => !x.delegable)) {
    SYSTEM_ROLES.forEach((role, index) => {
      run(db, 'UPDATE role_permissions SET level = ?, limits = NULL WHERE role_id = ? AND code = ?', p.defaults[index], role.id, p.code);
    });
  }
}

/** Rôle effectif : role_id s'il y en a un, sinon la colonne role. Lu en base si l'objet ne le porte pas. */
export function roleOf(db, user) {
  if (user.role_id !== undefined || user.role !== undefined) return user.role_id ?? user.role;
  const row = get(db, 'SELECT role, role_id FROM users WHERE id = ?', user.id);
  return row ? row.role_id ?? row.role : null;
}

const parseLimits = (text) => (text ? JSON.parse(text) : {});
const result = (level, limits) => ({ level, limits: limits ?? {} });

/**
 * Niveau et limites d'un code pour un utilisateur : exception personne + magasin > exception personne > rôle > refusé.
 * L'administrateur (rôle système) a tout ; un code non délégable n'est permis qu'à lui.
 */
export function can(db, user, code, { storeId = null } = {}) {
  const p = permissionOf(code);
  if (!p) throw new Error(`Permission inconnue : ${code}`);
  const role = roleOf(db, user);
  if (role === 'admin') return result('allow');
  if (!p.delegable) return result('deny');
  const exceptions = all(db, `SELECT store_id, level, limits FROM user_permissions WHERE user_id = ? AND code = ?
    AND (store_id IS NULL OR store_id = ?)`, user.id, code, storeId);
  const hit = exceptions.find((e) => storeId !== null && e.store_id === storeId) ?? exceptions.find((e) => e.store_id === null);
  if (hit) return result(hit.level, parseLimits(hit.limits));
  const row = role ? get(db, 'SELECT level, limits FROM role_permissions WHERE role_id = ? AND code = ?', role, code) : null;
  return row ? result(row.level, parseLimits(row.limits)) : result('deny');
}

/** Permis seul (allow ou allow_review) ? */
export const allows = (db, user, code, opts) => isAllowed(can(db, user, code, opts).level);

/** 403 si l'utilisateur de la requête n'a pas le droit de faire seul. Renvoie le niveau appliqué. */
export function requireCan(db, req, code, { storeId = null, message = 'Action non autorisée' } = {}) {
  const granted = can(db, req.user, code, { storeId });
  if (!isAllowed(granted.level)) fail(403, 'FORBIDDEN', message);
  return granted;
}

/** Middleware Express de requireCan. `storeId(req)` : magasin visé, si la permission en dépend. */
export const requirePermission = (db, code, { message, storeId } = {}) => (req, _res, next) => {
  requireCan(db, req, code, { storeId: storeId ? storeId(req) : null, message });
  next();
};

/** Toutes les permissions d'un utilisateur (code → { level, limits }), pour un magasin ou sans magasin. */
export function permissionsOf(db, user, { storeId = null } = {}) {
  return Object.fromEntries(CATALOG.map((p) => [p.code, can(db, user, p.code, { storeId })]));
}

/** Ce qui change dans un magasin par rapport aux permissions sans magasin (exceptions de ce magasin). */
export function storeOverrides(db, user, storeId, base = permissionsOf(db, user)) {
  const codes = all(db, 'SELECT DISTINCT code FROM user_permissions WHERE user_id = ? AND store_id = ?', user.id, storeId).map((r) => r.code);
  const out = {};
  for (const code of codes) {
    if (!permissionOf(code)) continue;
    const here = can(db, user, code, { storeId });
    if (JSON.stringify(here) !== JSON.stringify(base[code])) out[code] = here;
  }
  return out;
}

/** Trace d'une opération soumise à permission : qui, quand, quoi, où, sur quoi, avec quel niveau. */
export function audit(db, { userId, code, storeId = null, ref = null, level }) {
  run(db, 'INSERT INTO permission_audit (user_id, at, code, store_id, ref, level) VALUES (?, ?, ?, ?, ?, ?)',
    userId, nowIso(), code, storeId, ref, level);
}

// --- Validation des modifications (routes d'administration) ---------------------------------------------------

/** { level, limits } saisi pour un code : contrôlé strictement. Renvoie { level, limits } propre. */
export function cleanGrant(code, value, where = {}) {
  const p = permissionOf(code);
  if (!p) fail(400, 'UNKNOWN_PERMISSION', `Permission inconnue : ${String(code).slice(0, 60)}`, where);
  if (!p.delegable) fail(422, 'NOT_DELEGABLE', 'Réservé à l’administrateur : cette permission ne se délègue pas', { code, ...where });
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'INVALID_DATA', 'Permission : { level, limits }', { code, ...where });
  const extra = Object.keys(value).filter((k) => !['level', 'limits'].includes(k));
  if (extra.length) fail(400, 'INVALID_DATA', `Champ inconnu : ${extra[0]}`, { code, ...where });
  if (!LEVELS.includes(value.level)) fail(400, 'INVALID_LEVEL', 'Niveau : deny, approval, allow ou allow_review', { code, ...where });
  const limits = value.limits ?? {};
  if (typeof limits !== 'object' || Array.isArray(limits)) fail(400, 'INVALID_LIMITS', 'Limites invalides', { code, ...where });
  const out = {};
  for (const [k, v] of Object.entries(limits)) {
    if (!p.limits.includes(k)) fail(400, 'INVALID_LIMITS', `Limite « ${k} » non prévue pour ${code}`, { code, ...where });
    if (v === null) continue;
    const max = k === 'max_percent' ? 100 : 1e10;
    if (!Number.isSafeInteger(v) || v < 0 || v > max) {
      fail(400, 'INVALID_LIMITS', k === 'max_percent' ? 'max_percent : entier de 0 à 100' : `${k} : entier positif`, { code, ...where });
    }
    out[k] = v;
  }
  return { level: value.level, limits: out };
}

export const limitsText = (limits) => (Object.keys(limits).length ? JSON.stringify(limits) : null);

/** Montant en centimes pour un libellé : « 12,50 DH ». */
export const dh = (cents) => `${Math.trunc(cents / 100)},${String(Math.abs(cents) % 100).padStart(2, '0')} DH`;

/**
 * File « à vérifier » : si l'opération a été faite avec le niveau allow_review, elle y est ajoutée pour qu'un
 * responsable la contrôle (elle n'est jamais refusée). `user` : { id } ou l'utilisateur de la requête. Renvoie vrai si
 * elle a été ajoutée.
 */
export function flagForReview(db, user, code, { storeId = null, ref = null, summary, level } = {}) {
  if (!user?.id) return false;
  const applied = level ?? can(db, user, code, { storeId }).level;
  if (applied !== 'allow_review') return false;
  run(db, `INSERT INTO review_items (id, code, store_id, user_id, ref, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    randomUUID(), code, storeId, user.id, ref, String(summary ?? permissionOf(code)?.label ?? code).slice(0, 300), nowIso());
  return true;
}

/**
 * Remise au-delà du plafond du magasin (§11, même règle que la caisse) : une ligne au-delà de `percent` % de
 * round(quantité × prix) ou de `amount`, ou la remise globale rapportée aux lignes après remises plus les autres charges.
 */
export function discountOverLimit(sale, store) {
  const over = (discount, base) => discount > 0 && ((store.cashier_max_discount_percent !== null
    && discount * 100 > store.cashier_max_discount_percent * base) || (store.cashier_max_discount !== null && discount > store.cashier_max_discount));
  const gross = (l) => Math.round(l.quantity * l.unit_price_ttc);
  if (sale.lines.some((l) => over(l.discount, gross(l)))) return true;
  const base = sale.lines.reduce((n, l) => n + gross(l) - l.discount, 0) + (sale.other_charges ?? 0);
  // Remise d'un client spécial : fixée par le propriétaire, jamais au-delà du plafond (comme la caisse).
  return !sale.customer_discount && over(sale.global_discount ?? 0, base);
}
