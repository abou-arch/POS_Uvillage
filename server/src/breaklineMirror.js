// Échange POS → BreakLine (contrat 0.12, BREAKLINE_MODE=mirror, voir BreakLine docs/CONCORDANCE_POS.md) : relation B2B.
// Le POS fournit la réalité du magasin (stock, prix, kg, actif, clients à remise) ; BreakLine garde sa vitrine.
//
// File des changements tenue par la base elle-même : des déclencheurs SQLite notent chaque article, stock ou client
// modifié dans breakline_mirror_dirty, avec un numéro d'ordre croissant. Rien ne peut être sauté, quel que soit l'outil
// qui a écrit (caisse, back-office, inventaire, import, script) ni l'horodatage utilisé.
// Un lot de 200 part ; après une réponse 2xx, chaque ligne envoyée sort de la file seulement si elle n'a pas changé
// pendant l'envoi (même numéro). Une ligne modifiée entre-temps repart au lot suivant.
// Les catégories (peu nombreuses) partent toutes quand leur liste change (empreinte : nom et photo, contrat 0.29).
import { createHash } from "node:crypto";
import { normalizeBarcode } from "../../pos-caisse/src/lib/barcode.js";
import { all, get, run } from "./db.js";
import { VERIFIED_SQL } from "./stockVerification.js";
import { activeUntil } from "./core.js";

export const MIRROR_BATCH = 200;
export const CATEGORIES_RESEND_MS = 3600 * 1000;
// Entre dans l'empreinte des catégories : la changer (nouveau champ envoyé) les fait repartir dès la mise en service,
// sans attendre le renvoi quotidien.
export const CATEGORIES_FORMAT = '0.29d';
// Champs envoyés pour chaque article : le changer fait repartir tous les articles une fois (stock_verified 0.31,
// sold_out_until 0.37).
export const PRODUCTS_FORMAT = '0.37';

const DIRTY = (kind, id) =>
  `INSERT INTO breakline_mirror_dirty (kind, id, seq)
   VALUES ('${kind}', ${id}, (SELECT COALESCE(MAX(seq), 0) + 1 FROM breakline_mirror_dirty))
   ON CONFLICT (kind, id) DO UPDATE SET seq = excluded.seq;`;

export function ensureMirrorSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS breakline_mirror_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const fresh = !get(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'breakline_mirror_dirty'");
  db.exec(`
    CREATE TABLE IF NOT EXISTS breakline_mirror_dirty (
      kind TEXT NOT NULL CHECK (kind IN ('p', 'c')),
      id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      PRIMARY KEY (kind, id)
    );
    CREATE INDEX IF NOT EXISTS breakline_mirror_dirty_seq ON breakline_mirror_dirty (kind, seq);
    DROP TRIGGER IF EXISTS bl_mirror_product_ins;
    DROP TRIGGER IF EXISTS bl_mirror_product_upd;
    DROP TRIGGER IF EXISTS bl_mirror_stock_ins;
    DROP TRIGGER IF EXISTS bl_mirror_stock_upd;
    DROP TRIGGER IF EXISTS bl_mirror_count_ins;
    DROP TRIGGER IF EXISTS bl_mirror_inventory_validated;
    DROP TRIGGER IF EXISTS bl_mirror_customer_ins;
    DROP TRIGGER IF EXISTS bl_mirror_customer_upd;
    CREATE TRIGGER bl_mirror_product_ins AFTER INSERT ON products BEGIN ${DIRTY("p", "NEW.id")} END;
    CREATE TRIGGER bl_mirror_product_upd AFTER UPDATE ON products BEGIN ${DIRTY("p", "NEW.id")} END;
    CREATE TRIGGER bl_mirror_stock_ins AFTER INSERT ON stock BEGIN ${DIRTY("p", "NEW.product_id")} END;
    CREATE TRIGGER bl_mirror_stock_upd AFTER UPDATE ON stock BEGIN ${DIRTY("p", "NEW.product_id")} END;
    -- Article compté (stock provisoire vérifié) : renvoyé, même si le comptage n'a rien changé au stock.
    CREATE TRIGGER bl_mirror_count_ins AFTER INSERT ON stock_counts BEGIN ${DIRTY("p", "NEW.product_id")} END;
    CREATE TRIGGER bl_mirror_inventory_validated AFTER UPDATE OF status ON inventories WHEN NEW.status = 'validated' BEGIN
      INSERT INTO breakline_mirror_dirty (kind, id, seq)
        SELECT 'p', ic.product_id, (SELECT COALESCE(MAX(seq), 0) FROM breakline_mirror_dirty) + ROW_NUMBER() OVER (ORDER BY ic.product_id)
        FROM inventory_counts ic WHERE ic.inventory_id = NEW.id
        ON CONFLICT (kind, id) DO UPDATE SET seq = excluded.seq;
    END;
    CREATE TRIGGER bl_mirror_customer_ins AFTER INSERT ON customers BEGIN ${DIRTY("c", "NEW.id")} END;
    CREATE TRIGGER bl_mirror_customer_upd AFTER UPDATE ON customers BEGIN ${DIRTY("c", "NEW.id")} END;
  `);
  if (fresh) resetMirror(db); // première fois (ou passage depuis l'ancien curseur par date) : tout repart une fois
  else if (readState(db, "products_format", null) !== PRODUCTS_FORMAT) {
    // Nouveau champ par article : tous les articles repartent une fois (les clients et l'état restent).
    run(db, `INSERT INTO breakline_mirror_dirty (kind, id, seq)
      SELECT 'p', id, (SELECT COALESCE(MAX(seq), 0) FROM breakline_mirror_dirty) + ROW_NUMBER() OVER (ORDER BY id) FROM products
      WHERE true ON CONFLICT (kind, id) DO UPDATE SET seq = excluded.seq`);
  }
  writeState(db, "products_format", PRODUCTS_FORMAT);
}

const readState = (db, key, fallback) => {
  const row = get(db, "SELECT value FROM breakline_mirror_state WHERE key = ?", key);
  return row ? JSON.parse(row.value) : fallback;
};
const writeState = (db, key, value) =>
  run(db, `INSERT INTO breakline_mirror_state (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, JSON.stringify(value));

const decimal = (cents) => (cents / 100).toFixed(2);
const https = (v) => (typeof v === "string" && /^https:\/\//i.test(v) ? v : null);

/** Stock du magasin en unités : pièces entières, kg avec 3 décimales (stockés en millièmes). */
export const stockUnits = (milli, unit) =>
  unit === "kg" ? Math.max(0, milli) / 1000 : Math.max(0, Math.floor(milli / 1000));

function productRow(r) {
  const scanned = normalizeBarcode(r.barcode);
  return {
    pos_ref: r.id,
    code: r.code,
    barcode: scanned.ok ? scanned.code : null,
    name: r.name.slice(0, 255),
    name_ar: r.name_ar ?? "",
    category_pos_id: r.category_id ?? null,
    price: decimal(r.price_ttc),
    unit: r.unit,
    stock: stockUnits(r.stock, r.unit),
    active: r.active === 1,
    stock_tracked: r.stock_tracked !== 0,
    // Compté au moins une fois dans ce magasin (0.31) : sinon stock estimé, BreakLine limite la quantité par commande.
    stock_verified: r.stock_verified === 1,
    image_url: https(r.image_url),
    image_updated_at: r.image_updated_at ?? null, // contrat 0.16 : la photo la plus récente gagne
    // Contrat 0.17 : promotion et sa date ; la plus récente gagne. Sans date : jamais posée au POS, BreakLine garde la sienne.
    ...(r.promo_updated_at ? {
      promo_price: r.promo_price ? decimal(r.promo_price) : null, promo_start: r.promo_start ?? null,
      promo_end: r.promo_end ?? null, promo_updated_at: r.promo_updated_at,
    } : {}),
    // Épuisé pour l'instant (0.37, pain) : heure de retour, ou null. BreakLine refuse la commande jusque-là ; le retour
    // est automatique, sans nouvel envoi.
    sold_out_until: activeUntil(r.sold_out_until),
    sales_30d: r.sales_30d ?? 0, // fréquence de vente (tickets sur 30 jours) : tri du catalogue BreakLine
    updated_at: r.updated_at,
  };
}

/** Lot à envoyer : catégories si leur liste a changé, puis les articles et clients notés dans la file. */
export function mirrorBatch(db, storeId, limit = MIRROR_BATCH, now = Date.now()) {
  const categories = all(db, "SELECT id, name, image_url FROM categories ORDER BY id"); // photo (0.29) : dans l'empreinte
  const hash = createHash("sha256").update(CATEGORIES_FORMAT + JSON.stringify(categories)).digest("hex");
  // Renvoyées aussi toutes les heures, même inchangées (une vingtaine de lignes) : un BreakLine mis à jour après le
  // POS reçoit ainsi ce qu'il ignorait encore (photos 0.29), et un envoi perdu se rattrape seul.
  const sentAt = readState(db, "categories_sent_at", 0);
  const sentHash = now - sentAt >= CATEGORIES_RESEND_MS ? null : readState(db, "categories_hash", null);
  const dirtyProducts = all(db, "SELECT id, seq FROM breakline_mirror_dirty WHERE kind = 'p' ORDER BY seq LIMIT ?", limit);
  const dirtyCustomers = all(db, "SELECT id, seq FROM breakline_mirror_dirty WHERE kind = 'c' ORDER BY seq LIMIT ?", limit);
  const products = dirtyProducts
    .map((d) => get(db, `SELECT p.*, COALESCE(s.quantity, 0) AS stock, ${VERIFIED_SQL} AS stock_verified, so.until AS sold_out_until
      FROM products p LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = ?
      LEFT JOIN product_sold_out so ON so.product_id = p.id AND so.store_id = ? WHERE p.id = ?`, storeId, storeId, storeId, storeId, d.id))
    .filter(Boolean); // article supprimé depuis : rien à envoyer
  const customers = dirtyCustomers
    .map((d) => get(db, "SELECT id, name, phone, discount_percent FROM customers WHERE id = ?", d.id))
    .filter(Boolean);
  const empty = hash === sentHash && dirtyProducts.length === 0 && dirtyCustomers.length === 0;
  return {
    body: {
      store_id: storeId,
      ...(hash !== sentHash ? { categories: categories.map((c) => ({ pos_id: c.id, name: c.name, image_url: https(c.image_url) })) } : {}),
      products: products.map(productRow),
      customers: customers.map((c) => ({
        pos_id: c.id,
        name: c.name,
        phone: c.phone ?? "",
        discount_percent: Math.min(Math.max(c.discount_percent ?? 0, 0), 100),
      })),
    },
    empty,
    full: dirtyProducts.length === limit || dirtyCustomers.length === limit,
    /**
     * Après une réponse 2xx : retire de la file ce qui n'a pas changé pendant l'envoi. Les articles que BreakLine a
     * refusés (`errors` de la réponse) sont notés à part avec leur motif (back-office, contrôle de concordance) : ils
     * repartent à leur prochaine modification, ou avec `npm run breakline:resend`.
     */
    commit: (errors = []) => {
      if (hash !== sentHash) {
        writeState(db, "categories_hash", hash);
        writeState(db, "categories_sent_at", now);
      }
      const rejected = readState(db, "rejected", {});
      const refused = new Map((Array.isArray(errors) ? errors : [])
        .filter((e) => e && typeof e.pos_ref === "string").map((e) => [e.pos_ref, String(e.error ?? "refusé")]));
      for (const p of products) {
        if (refused.has(p.id)) rejected[p.id] = { name: p.name, error: refused.get(p.id) };
        else delete rejected[p.id];
      }
      writeState(db, "rejected", rejected);
      for (const [kind, rows] of [["p", dirtyProducts], ["c", dirtyCustomers]])
        for (const d of rows)
          run(db, "DELETE FROM breakline_mirror_dirty WHERE kind = ? AND id = ? AND seq = ?", kind, d.id, d.seq);
    },
  };
}

/** Ce qui reste à envoyer (affiché au back-office). */
export function mirrorPending(db) {
  const count = (kind) => get(db, "SELECT COUNT(*) AS n FROM breakline_mirror_dirty WHERE kind = ?", kind).n;
  return { products: count("p"), customers: count("c"), rejected: Object.keys(readState(db, "rejected", {})).length };
}

/** Articles refusés par BreakLine au dernier envoi : { pos_ref: { name, error } }. */
export const mirrorRejected = (db) => readState(db, "rejected", {});

/** Tout renvoyer (première mise en route, remise à zéro de BreakLine, contrôle complet). Idempotent chez BreakLine. */
export function resetMirror(db) {
  run(db, "DELETE FROM breakline_mirror_state");
  run(db, "DELETE FROM breakline_mirror_dirty");
  run(db, `INSERT INTO breakline_mirror_dirty (kind, id, seq)
    SELECT 'p', id, ROW_NUMBER() OVER (ORDER BY id) FROM products`);
  run(db, `INSERT INTO breakline_mirror_dirty (kind, id, seq)
    SELECT 'c', id, (SELECT COUNT(*) FROM products) + ROW_NUMBER() OVER (ORDER BY id) FROM customers`);
}
