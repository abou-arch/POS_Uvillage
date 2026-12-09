// Échange POS → BreakLine (contrat 0.12, BREAKLINE_MODE=mirror, voir BreakLine docs/CONCORDANCE_POS.md) : relation B2B.
// Le POS fournit la réalité du magasin (stock, prix, kg, actif, clients à remise) ; BreakLine garde sa vitrine.
//
// Le POS envoie à BreakLine, par lots, tout ce qui a changé depuis le dernier envoi accepté :
//   - les catégories (toutes, si la liste a changé) ;
//   - les articles : nom, prix, catégorie, unité (pièce ou kg), actif, code-barres, photo, et le STOCK RÉEL du magasin ;
//   - les clients avec une remise (nom, téléphone, remise en %).
// BreakLine applique tel quel : disponible en ligne = stock du POS − précommandes réservées non encore retirées.
// Un curseur (updated_at, id) par table avance seulement quand BreakLine a répondu 2xx : rien n'est perdu ni sauté,
// même quand des milliers d'articles portent la même date (reprise Falcon). Tout changement d'article ou de son stock
// change son updated_at (core.js), donc il repart au lot suivant.
import { createHash } from "node:crypto";
import { normalizeBarcode } from "../../pos-caisse/src/lib/barcode.js";
import { all, get, run } from "./db.js";

export const MIRROR_BATCH = 200;
const START = { at: "", id: "" };

export function ensureMirrorSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS breakline_mirror_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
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
    image_url: https(r.image_url),
    updated_at: r.updated_at,
  };
}

/** Lot à envoyer : catégories si elles ont changé, articles et clients après leur curseur. */
export function mirrorBatch(db, storeId, limit = MIRROR_BATCH) {
  const categories = all(db, "SELECT id, name FROM categories ORDER BY id");
  const hash = createHash("sha256").update(JSON.stringify(categories)).digest("hex");
  const sentHash = readState(db, "categories_hash", null);
  const pc = readState(db, "products_cursor", START);
  const cc = readState(db, "customers_cursor", START);
  const products = all(db, `SELECT p.*, COALESCE(s.quantity, 0) AS stock FROM products p
    LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = ?
    WHERE p.updated_at > ? OR (p.updated_at = ? AND p.id > ?)
    ORDER BY p.updated_at, p.id LIMIT ?`, storeId, pc.at, pc.at, pc.id, limit);
  const customers = all(db, `SELECT id, name, phone, discount_percent, updated_at FROM customers
    WHERE updated_at > ? OR (updated_at = ? AND id > ?) ORDER BY updated_at, id LIMIT ?`, cc.at, cc.at, cc.id, limit);
  const last = (rows) => (rows.length ? { at: rows.at(-1).updated_at, id: rows.at(-1).id } : null);
  return {
    body: {
      store_id: storeId,
      ...(hash !== sentHash ? { categories: categories.map((c) => ({ pos_id: c.id, name: c.name })) } : {}),
      products: products.map(productRow),
      customers: customers.map((c) => ({
        pos_id: c.id,
        name: c.name,
        phone: c.phone ?? "",
        discount_percent: Math.min(Math.max(c.discount_percent ?? 0, 0), 100),
      })),
    },
    empty: hash === sentHash && products.length === 0 && customers.length === 0,
    full: products.length === limit || customers.length === limit,
    commit: () => {
      if (hash !== sentHash) writeState(db, "categories_hash", hash);
      if (last(products)) writeState(db, "products_cursor", last(products));
      if (last(customers)) writeState(db, "customers_cursor", last(customers));
    },
  };
}

/** Ce qui reste à envoyer (affiché au back-office). */
export function mirrorPending(db) {
  const pc = readState(db, "products_cursor", START);
  const cc = readState(db, "customers_cursor", START);
  return {
    products: get(db, "SELECT COUNT(*) AS n FROM products WHERE updated_at > ? OR (updated_at = ? AND id > ?)",
      pc.at, pc.at, pc.id).n,
    customers: get(db, "SELECT COUNT(*) AS n FROM customers WHERE updated_at > ? OR (updated_at = ? AND id > ?)",
      cc.at, cc.at, cc.id).n,
  };
}

/** Tout renvoyer (après une remise à zéro de BreakLine, ou pour un contrôle complet). */
export function resetMirror(db) {
  run(db, "DELETE FROM breakline_mirror_state");
}
