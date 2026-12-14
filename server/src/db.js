// Base de données du serveur : SQLite, intégré à Node 24 (node:sqlite), un seul fichier (data/pos.db par défaut).
// Montants en centimes (entiers). Quantités de stock en millièmes (entiers) : 1 pièce = 1000, 0,750 kg = 750.
// Ventes et retours sont gardés tels que la caisse les envoie (colonne doc, JSON, format du contrat §5 et §10), avec
// à côté les colonnes qui servent aux recherches et aux rapports.
import { DatabaseSync } from 'node:sqlite';
import { migratePermissions } from './permissions.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  closing_difference_threshold INTEGER NOT NULL DEFAULT 2000,
  cashier_max_discount_percent INTEGER,
  cashier_max_discount INTEGER,
  address TEXT NOT NULL DEFAULT '',
  ice TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS registers (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'cashier')),
  password_hash TEXT NOT NULL,
  pin_hash TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_stores (
  user_id TEXT NOT NULL REFERENCES users(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  PRIMARY KEY (user_id, store_id)
);
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS login_failures (
  username TEXT PRIMARY KEY COLLATE NOCASE,
  failures INTEGER NOT NULL,
  locked_until TEXT
);
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_ar TEXT
);
CREATE TABLE IF NOT EXISTS brands (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  barcode TEXT,
  name TEXT NOT NULL,
  name_ar TEXT,
  category_id TEXT REFERENCES categories(id),
  brand_id TEXT REFERENCES brands(id),
  price_ttc INTEGER NOT NULL,
  cost_price INTEGER,
  tva_rate INTEGER NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('unit', 'kg')),
  image_url TEXT,
  stock_alert INTEGER NOT NULL DEFAULT 0,
  expiry_date TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS products_updated ON products(updated_at);
CREATE INDEX IF NOT EXISTS products_barcode ON products(barcode);
CREATE TABLE IF NOT EXISTS stock (
  product_id TEXT NOT NULL REFERENCES products(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  quantity INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, store_id)
);
CREATE TABLE IF NOT EXISTS stock_moves (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  delta INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('sale', 'refund', 'cancel', 'receipt', 'adjustment', 'inventory')),
  ref_id TEXT,
  note TEXT,
  user_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stock_moves_product ON stock_moves(product_id, store_id, created_at);
CREATE TABLE IF NOT EXISTS barcode_rules (
  store_id TEXT NOT NULL REFERENCES stores(id),
  prefix TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('weight', 'price')),
  integer_digits INTEGER NOT NULL,
  decimal_digits INTEGER NOT NULL,
  PRIMARY KEY (store_id, prefix)
);
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  matricule TEXT,
  discount_percent INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS customer_payments (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  store_id TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('cash', 'card', 'mobile', 'qr')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  note TEXT,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cash_sessions (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  register_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
  opened_by TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  opening_cash INTEGER NOT NULL,
  opening_note TEXT,
  closed_by TEXT,
  approved_by TEXT,
  closed_at TEXT,
  counts TEXT,
  cash_count TEXT,
  closing_note TEXT,
  expected_mismatch INTEGER NOT NULL DEFAULT 0,
  api_expected TEXT,
  approval_warning INTEGER NOT NULL DEFAULT 0,
  forced INTEGER NOT NULL DEFAULT 0,
  received_at TEXT NOT NULL,
  released_at TEXT
);
CREATE INDEX IF NOT EXISTS cash_sessions_register ON cash_sessions(register_id, status);
CREATE TABLE IF NOT EXISTS cash_movements (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('in', 'out')),
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  approved_by TEXT,
  created_at TEXT NOT NULL,
  session_closed INTEGER NOT NULL DEFAULT 0,
  approval_warning INTEGER NOT NULL DEFAULT 0,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cash_movements_session ON cash_movements(session_id);
CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  store_id TEXT NOT NULL,
  register_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  cashier_id TEXT NOT NULL,
  customer_id TEXT,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('completed', 'cancelled')),
  total_ttc INTEGER NOT NULL,
  credit INTEGER NOT NULL DEFAULT 0,
  doc TEXT NOT NULL,
  session_closed INTEGER NOT NULL DEFAULT 0,
  approval_warning INTEGER NOT NULL DEFAULT 0,
  price_warning INTEGER NOT NULL DEFAULT 0,
  cancelled_at TEXT,
  cancelled_by TEXT,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sales_number ON sales(number);
CREATE INDEX IF NOT EXISTS sales_created ON sales(store_id, created_at);
CREATE INDEX IF NOT EXISTS sales_session ON sales(session_id);
CREATE INDEX IF NOT EXISTS sales_customer ON sales(customer_id);
CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  original_sale_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  register_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  customer_id TEXT,
  created_at TEXT NOT NULL,
  total_ttc INTEGER NOT NULL,
  credit INTEGER NOT NULL DEFAULT 0,
  doc TEXT NOT NULL,
  session_closed INTEGER NOT NULL DEFAULT 0,
  approval_warning INTEGER NOT NULL DEFAULT 0,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS refunds_sale ON refunds(original_sale_id);
CREATE INDEX IF NOT EXISTS refunds_created ON refunds(store_id, created_at);
CREATE INDEX IF NOT EXISTS refunds_session ON refunds(session_id);
CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  address TEXT,
  ice TEXT,
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  invoice_ref TEXT,
  invoice_date TEXT NOT NULL,
  total INTEGER NOT NULL CHECK (total >= 0),
  note TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS purchases_date ON purchases(store_id, invoice_date);
CREATE INDEX IF NOT EXISTS purchases_supplier ON purchases(supplier_id);
CREATE TABLE IF NOT EXISTS purchase_lines (
  purchase_id TEXT NOT NULL REFERENCES purchases(id),
  line INTEGER NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  total INTEGER NOT NULL,
  PRIMARY KEY (purchase_id, line)
);
CREATE TABLE IF NOT EXISTS supplier_payments (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases(id),
  store_id TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('cash', 'card', 'transfer', 'cheque')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  paid_on TEXT NOT NULL,
  note TEXT,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS supplier_payments_purchase ON supplier_payments(purchase_id);
CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  category TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('cash', 'card', 'transfer', 'cheque')),
  spent_on TEXT NOT NULL,
  note TEXT,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS expenses_date ON expenses(store_id, spent_on);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Inventaire : une feuille de comptage par magasin, remplie au fil du comptage, appliquée au stock à la validation.
CREATE TABLE IF NOT EXISTS inventories (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  name TEXT NOT NULL,
  category_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('open', 'validated', 'cancelled')),
  zero_uncounted INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  closed_by TEXT,
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS inventories_store ON inventories(store_id, status);
-- counted et expected en millièmes ; expected = stock au moment du comptage (les ventes faites ensuite sont gardées) ;
-- delta = ce qui a été appliqué au stock à la validation.
CREATE TABLE IF NOT EXISTS inventory_counts (
  inventory_id TEXT NOT NULL REFERENCES inventories(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  counted INTEGER NOT NULL CHECK (counted >= 0),
  expected INTEGER NOT NULL,
  delta INTEGER,
  counted_by TEXT NOT NULL,
  counted_at TEXT NOT NULL,
  PRIMARY KEY (inventory_id, product_id)
);
`;

/** Ouvre (ou crée) la base. ':memory:' pour les tests. */
export function openDb(path) {
  const db = new DatabaseSync(path);
  // Rapidité : 32 Mo de pages gardées en mémoire (le catalogue et les ventes du jour ne relisent pas le disque), tables
  // temporaires des rapports en mémoire. synchronous reste FULL : une vente confirmée à la caisse est sur le disque,
  // même si le VPS s'éteint d'un coup (la caisse l'a alors retirée de sa file d'envoi).
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -32000; PRAGMA temp_store = MEMORY;');
  db.exec(SCHEMA);
  migrate(db);
  // Statistiques des index tenues à jour (plans de requête choisis sur des chiffres récents), sans parcours long.
  db.exec('PRAGMA analysis_limit = 400; PRAGMA optimize = 0x10002;');
  return db;
}

/** Colonnes ajoutées après la création d'une base : ajoutées aussi aux bases existantes (data/pos.db). */
function migrate(db) {
  const columns = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  const add = (table, column, type) => { if (!columns(table).has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`); };
  // Contrat 0.8 : règlement d'une dette fait à la caisse, compté dans les attendus de sa session (§4, §9).
  add('customer_payments', 'register_id', 'TEXT');
  add('customer_payments', 'session_id', 'TEXT');
  add('customer_payments', 'session_closed', 'INTEGER NOT NULL DEFAULT 0');
  add('customer_payments', 'balance_exceeded', 'INTEGER NOT NULL DEFAULT 0');
  add('customer_payments', 'approved_by', 'TEXT'); // 0.19 : responsable qui a autorisé le règlement (permission customer.payment)
  db.exec('CREATE INDEX IF NOT EXISTS customer_payments_session ON customer_payments(session_id)');
  // Contrat 0.15 : session lâchée par son poste à la déconnexion, reprise par un autre (§9).
  add('cash_sessions', 'released_at', 'TEXT');
  // Client spécial : remise en % appliquée à tous ses tickets, fixée par un responsable.
  add('customers', 'discount_percent', 'INTEGER');
  // Paiement par QR code : la contrainte CHECK de customer_payments doit accepter 'qr' (table recréée).
  const cp = get(db, "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'customer_payments'");
  if (cp && !cp.sql.includes("'qr'")) {
    db.exec('PRAGMA foreign_keys = OFF');
    tx(db, () => {
      db.exec(cp.sql.replace('CREATE TABLE customer_payments', 'CREATE TABLE customer_payments_new').replace("'mobile')", "'mobile', 'qr')"));
      db.exec('INSERT INTO customer_payments_new SELECT * FROM customer_payments; DROP TABLE customer_payments; ALTER TABLE customer_payments_new RENAME TO customer_payments');
      db.exec('CREATE INDEX IF NOT EXISTS customer_payments_session ON customer_payments(session_id)');
    });
    db.exec('PRAGMA foreign_keys = ON');
  }
  // Contrat 0.8 : annulation demandée par un caissier, autorisée par un responsable (§5, §11).
  add('sales', 'cancel_approved_by', 'TEXT');
  // Contrat 0.11 : vente d'un article hors stock, autorisée ou non par magasin (désactivée par défaut).
  add('stores', 'allow_out_of_stock', 'INTEGER NOT NULL DEFAULT 0');
  // Lignes vendues sans stock suffisant, à régulariser au back-office : marquées par la caisse (sold_without_stock)
  // ou constatées par le serveur (stock du magasin négatif après la vente). Quantité et stock en millièmes.
  db.exec(`CREATE TABLE IF NOT EXISTS out_of_stock_lines (
    id TEXT PRIMARY KEY,
    sale_id TEXT NOT NULL,
    line_index INTEGER NOT NULL,
    product_id TEXT NOT NULL,
    store_id TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    stock_after INTEGER,
    flagged_by_pos INTEGER NOT NULL DEFAULT 0,
    cashier_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    resolved_by TEXT,
    resolved_note TEXT
  );
  CREATE INDEX IF NOT EXISTS out_of_stock_open ON out_of_stock_lines(store_id, resolved_at, created_at);
  CREATE INDEX IF NOT EXISTS out_of_stock_sale ON out_of_stock_lines(sale_id);`);
  // Back-office : date de création d'un article (« articles ajoutés récemment » du tableau de bord).
  if (!columns('products').has('created_at')) {
    add('products', 'created_at', 'TEXT');
    // Date inconnue pour les articles existants : leur premier mouvement de stock, sinon leur dernière modification.
    db.exec(`UPDATE products SET created_at = COALESCE((SELECT MIN(created_at) FROM stock_moves m WHERE m.product_id = products.id), updated_at)`);
  }
  // Demande de compte faite depuis l'écran de connexion : compte inactif jusqu'à l'accord d'un administrateur.
  add('users', 'pending', 'INTEGER NOT NULL DEFAULT 0');
  // Mot de passe oublié : code à 6 chiffres donné par un responsable, valable 15 minutes, gardé en empreinte.
  db.exec(`CREATE TABLE IF NOT EXISTS password_resets (
    user_id TEXT PRIMARY KEY REFERENCES users(id),
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`);
  // Stock non suivi (pain du jour, produits faits sur place) : jamais en rupture, aucun mouvement de stock.
  add('products', 'stock_tracked', 'INTEGER NOT NULL DEFAULT 1');
  // Fréquence de vente : tickets des 30 derniers jours contenant l'article (popularity.js). Tri de la caisse et de BreakLine.
  add('products', 'sales_30d', 'INTEGER NOT NULL DEFAULT 0');
  // Date de la photo de l'article (contrat 0.16) : la photo la plus récente gagne entre le POS et BreakLine. NULL : photo
  // d'avant, sans date (l'ancienne règle s'applique).
  add('products', 'image_updated_at', 'TEXT');
  // Promotion (contrat 0.17) : prix promo en centimes, dates de début et de fin (vides : sans limite), date de la
  // dernière modification ; entre le POS et BreakLine, la promotion modifiée en dernier gagne.
  add('products', 'promo_price', 'INTEGER');
  add('products', 'promo_start', 'TEXT');
  add('products', 'promo_end', 'TEXT');
  add('products', 'promo_updated_at', 'TEXT');
  // Contrat 0.25 : impression automatique du ticket, réglée par magasin (src/printing.js).
  add('stores', 'receipt_print_mode', "TEXT NOT NULL DEFAULT 'threshold'");
  add('stores', 'receipt_print_threshold', 'INTEGER NOT NULL DEFAULT 5000');
  add('stores', 'print_documents', 'INTEGER NOT NULL DEFAULT 1');
  // Contrat 0.26 : arrondi des espèces, réglé par magasin (src/rounding.js) : 0,50 DH, égalité pour le client.
  add('stores', 'cash_rounding_step', 'INTEGER NOT NULL DEFAULT 50');
  add('stores', 'cash_rounding_tie', "TEXT NOT NULL DEFAULT 'customer'");
  // Contrat 0.27 : photo d'une catégorie, montrée en grande tuile à la caisse (interface en images).
  add('categories', 'image_url', 'TEXT');
  // Contrat 0.14 : arrivage saisi à la caisse en l'absence du responsable du stock, rattaché ensuite à la facture
  // d'achat (purchase_id) ou clôturé sans facture (closed_at). Quantités en millièmes.
  db.exec(`CREATE TABLE IF NOT EXISTS receptions (
    id TEXT PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    store_id TEXT NOT NULL REFERENCES stores(id),
    supplier_name TEXT,
    note TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    purchase_id TEXT REFERENCES purchases(id),
    closed_at TEXT,
    closed_by TEXT,
    closed_note TEXT
  );
  CREATE INDEX IF NOT EXISTS receptions_open ON receptions(store_id, purchase_id, closed_at, created_at);
  CREATE TABLE IF NOT EXISTS reception_lines (
    reception_id TEXT NOT NULL REFERENCES receptions(id),
    line INTEGER NOT NULL,
    product_id TEXT NOT NULL REFERENCES products(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (reception_id, line)
  );`);
  // Contrat 0.19 : comptage à l'aveugle d'un article à la caisse (« Recompter »). Quantités en millièmes ; `expected` :
  // stock du serveur au moment du comptage, jamais montré à la caisse avant l'enregistrement.
  db.exec(`CREATE TABLE IF NOT EXISTS stock_counts (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    counted INTEGER NOT NULL,
    expected INTEGER NOT NULL,
    recounted INTEGER NOT NULL DEFAULT 0,
    flagged INTEGER NOT NULL DEFAULT 0,
    resolved_out_of_stock INTEGER NOT NULL DEFAULT 0,
    user_id TEXT NOT NULL,
    approved_by TEXT,
    created_at TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS permission_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    store_id TEXT NOT NULL,
    code TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'granted', 'refused')),
    requested_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    decided_by TEXT,
    decided_at TEXT
  );`);
  // Articles épinglés en tête de la grille de la caisse, par magasin (contrat 0.23).
  db.exec(`CREATE TABLE IF NOT EXISTS product_pins (
    product_id TEXT NOT NULL REFERENCES products(id),
    store_id TEXT NOT NULL REFERENCES stores(id),
    pinned_at TEXT NOT NULL,
    pinned_by TEXT NOT NULL,
    PRIMARY KEY (product_id, store_id)
  );`);
  // Épingles personnelles de chaque caissier, par magasin, dans son ordre à lui (contrat 0.32) : articles, et
  // catégories (0.33). Listes en JSON ; « null » : rien choisi.
  db.exec(`CREATE TABLE IF NOT EXISTS user_pins (
    user_id TEXT NOT NULL REFERENCES users(id),
    store_id TEXT NOT NULL REFERENCES stores(id),
    product_ids TEXT NOT NULL,
    category_ids TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, store_id)
  );`);
  add('user_pins', 'category_ids', 'TEXT');
  // Contrat 0.34 : compte dont les épingles servent de modèle, dans ce magasin, aux caissiers qui n'ont rien choisi.
  add('stores', 'pins_model_user', 'TEXT');
  add('stores', 'features', 'TEXT'); // fonctionnalités allumées ou éteintes (0.36), JSON ; absent : tout allumé
  // Contrat 0.37 : article à stock non suivi épuisé pour l'instant (pain), jusqu'à `until` ; durée par magasin.
  db.exec(`CREATE TABLE IF NOT EXISTS product_sold_out (
    product_id TEXT NOT NULL REFERENCES products(id),
    store_id TEXT NOT NULL REFERENCES stores(id),
    until TEXT NOT NULL,
    set_by TEXT NOT NULL,
    set_at TEXT NOT NULL,
    PRIMARY KEY (product_id, store_id)
  );`);
  add('stores', 'sold_out_minutes', 'INTEGER NOT NULL DEFAULT 20');
  // Fiche officielle d'un code-barres (Open Food Facts via BreakLine), gardée pour ne pas redemander : name NULL = rien
  // trouvé. Sert au repère ✨ de la liste des articles (nom officiel différent) sans interroger les bases à chaque page.
  db.exec(`CREATE TABLE IF NOT EXISTS official_sheets (
    barcode TEXT PRIMARY KEY,
    name TEXT,
    data TEXT,
    fetched_at TEXT NOT NULL
  );`);
  // Dernier « Utiliser » de la fiche officielle par article et par champ (name, category_id, image_url) : la valeur
  // d'avant, pour pouvoir y revenir, et celle reprise. Le retour n'est proposé que tant que l'article porte encore la
  // valeur reprise. Photo : l'ancien fichier gardé par le POS n'est pas effacé tant que le retour est possible.
  db.exec(`CREATE TABLE IF NOT EXISTS official_uses (
    product_id TEXT NOT NULL REFERENCES products(id),
    field TEXT NOT NULL,
    previous TEXT,
    previous_at TEXT,
    applied TEXT,
    user_id TEXT,
    at TEXT NOT NULL,
    PRIMARY KEY (product_id, field)
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS stock_losses (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    reason TEXT NOT NULL,
    note TEXT,
    stock_before INTEGER NOT NULL,
    flagged INTEGER NOT NULL DEFAULT 0,
    user_id TEXT NOT NULL,
    approved_by TEXT,
    created_at TEXT NOT NULL
  );`);
  // Un code-barres = un article : c'est ce qui empêche les doublons entre la caisse, le back-office et BreakLine.
  // Une base qui contient déjà des doublons garde l'ancien index ; ils sont listés pour être corrigés au back-office.
  db.exec("UPDATE products SET barcode = NULL WHERE barcode = ''");
  try {
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS products_barcode_unique ON products(barcode) WHERE barcode IS NOT NULL");
  } catch {
    const dup = db.prepare(`SELECT barcode, group_concat(code, ', ') AS codes FROM products WHERE barcode IS NOT NULL
      GROUP BY barcode HAVING COUNT(*) > 1 ORDER BY barcode`).all();
    console.warn(`Codes-barres en double (${dup.length}) : l'unicité n'est pas encore garantie. À corriger :\n`
      + dup.slice(0, 20).map((d) => `  ${d.barcode} : ${d.codes}`).join('\n'));
  }
  // Permissions configurables (rôles, exceptions par personne, trace) : src/permissions.js.
  migratePermissions(db);
}

/** Exécute fn dans une transaction : tout ou rien. */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const all = (db, sql, ...params) => db.prepare(sql).all(...params);
export const get = (db, sql, ...params) => db.prepare(sql).get(...params);
export const run = (db, sql, ...params) => db.prepare(sql).run(...params);

/** Date au format du contrat, à la seconde : « 2026-11-12T08:02:00Z ». */
export const nowIso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

/**
 * Horodatage des articles (`updated_at`, §3), à la milliseconde : la caisse redemande les articles modifiés après le
 * plus récent qu'elle a reçu ; à la seconde, un article modifié dans la même seconde que sa synchro serait manqué.
 */
export const stampNow = () => new Date().toISOString();

/** Millièmes ↔ quantité affichée (3 décimales). */
export const toMilli = (q) => Math.round(q * 1000);
export const fromMilli = (m) => m / 1000;

export function getSetting(db, key, fallback) {
  const row = get(db, 'SELECT value FROM settings WHERE key = ?', key);
  return row ? JSON.parse(row.value) : fallback;
}
export const setSetting = (db, key, value) =>
  run(db, 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
