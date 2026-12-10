// Import du catalogue de départ (feuille « Catalogue » du fichier préparé et vérifié avant la mise en production).
// Contrairement à la reprise Falcon, il garde les codes-barres : c'est eux qui relient la caisse, la douchette et BreakLine.
// Relancer l'import ne crée pas de doublon : un article déjà présent (même code) est ignoré, ou mis à jour avec --update.
// Un code-barres déjà porté par un autre article est refusé (un code-barres = un article) et figure dans le rapport.
import { randomUUID } from 'node:crypto';
import { nextInternalBarcode } from './core.js';
import { get, nowIso, run, stampNow, toMilli, tx } from './db.js';
import { normalizeBarcode } from '../../pos-caisse/src/lib/barcode.js';

export const CATALOGUE_SHEET = 'Catalogue';
const HEADERS = {
  code: 'Code', name: 'Nom', name_ar: 'Nom arabe', barcode: 'Code-barres', category: 'Catégorie', unit: 'Unité',
  cost: "Prix d'achat", price: 'Prix de vente', stock: 'Stock initial', tracked: 'Stock suivi', active: 'Actif',
};
const UNITS = { 'pièce': 'unit', piece: 'unit', unit: 'unit', kg: 'kg' };
const yes = (v) => ['oui', 'yes', 'true', '1'].includes(String(v ?? '').trim().toLowerCase());

/** « 1.5 », « 14 » → centimes ; null si vide ou illisible. */
const cents = (v) => {
  const t = String(v ?? '').trim().replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? Math.round(Number(t) * 100) : null;
};

/** Lignes de la feuille → articles à enregistrer, et les lignes refusées avec leur raison. */
export function parseCatalogue(rows) {
  const header = (rows[0] ?? []).map((h) => String(h).trim());
  const col = Object.fromEntries(Object.entries(HEADERS).map(([k, label]) => {
    const i = header.findIndex((h) => h.startsWith(label));
    if (i < 0) throw new Error(`Colonne « ${label} » introuvable dans la feuille ${CATALOGUE_SHEET}`);
    return [k, i];
  }));
  const products = [];
  const rejected = [];
  const seenCodes = new Set();
  const seenBarcodes = new Set();
  for (const r of rows.slice(1)) {
    const code = String(r[col.code] ?? '').trim();
    if (!code) continue;
    const name = String(r[col.name] ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
    const price = cents(r[col.price]);
    const unit = UNITS[String(r[col.unit] ?? '').trim().toLowerCase()] ?? 'unit';
    const scanned = normalizeBarcode(r[col.barcode]);
    const reason = !name ? 'nom vide'
      : price === null ? 'prix de vente illisible'
        : seenCodes.has(code) ? 'code en double dans le fichier'
          : !scanned.ok ? `code-barres refusé (${scanned.error})`
            : scanned.code && seenBarcodes.has(scanned.code) ? 'code-barres en double dans le fichier' : null;
    if (reason) { rejected.push({ code, name, reason }); continue; }
    seenCodes.add(code);
    if (scanned.code) seenBarcodes.add(scanned.code);
    const stock = Number(String(r[col.stock] ?? '0').trim() || 0);
    const tracked = String(r[col.tracked] ?? '').trim() === '' ? true : yes(r[col.tracked]);
    const cost = cents(r[col.cost]);
    products.push({
      code, name, name_ar: String(r[col.name_ar] ?? '').trim() || null, barcode: scanned.code,
      category: String(r[col.category] ?? '').trim() || null, unit, price_ttc: price, cost_price: cost && cost > 0 ? cost : null,
      stock: tracked && Number.isFinite(stock) && stock > 0 ? stock : 0, stock_tracked: tracked,
      active: yes(r[col.active]) && price > 0,
    });
  }
  return { products, rejected };
}

/** Enregistre les articles dans la base, stock de départ dans le magasin `storeId`. Tout ou rien. */
export function importCatalogue(db, { products, storeId, userId, update = false }) {
  const result = { created: 0, updated: 0, skipped: 0, categories: 0, stockLines: 0, barcodeTaken: [] };
  const categories = new Map();
  const categoryId = (name) => {
    if (!name) return null;
    const key = name.toLocaleLowerCase('fr');
    if (categories.has(key)) return categories.get(key);
    let id = get(db, 'SELECT id FROM categories WHERE lower(name) = lower(?)', name)?.id;
    if (!id) {
      id = `cat_${randomUUID().slice(0, 8)}`;
      run(db, 'INSERT INTO categories (id, name) VALUES (?, ?)', id, name);
      result.categories += 1;
    }
    categories.set(key, id);
    return id;
  };
  tx(db, () => {
    for (const p of products) {
      const existing = get(db, 'SELECT id FROM products WHERE code = ?', p.code);
      if (existing && !update) { result.skipped += 1; continue; }
      const owner = p.barcode && get(db, 'SELECT code FROM products WHERE barcode = ? AND code <> ?', p.barcode, p.code);
      if (owner) { result.barcodeTaken.push({ code: p.code, barcode: p.barcode, owner: owner.code }); continue; }
      const barcode = p.barcode ?? (existing ? get(db, 'SELECT barcode FROM products WHERE id = ?', existing.id).barcode : null)
        ?? nextInternalBarcode(db);
      const values = [barcode, p.name, p.name_ar, categoryId(p.category), p.price_ttc, p.cost_price, p.unit,
        p.active ? 1 : 0, p.stock_tracked ? 1 : 0, stampNow()];
      if (existing) {
        run(db, `UPDATE products SET barcode = ?, name = ?, name_ar = ?, category_id = ?, price_ttc = ?, cost_price = ?, unit = ?,
          active = ?, stock_tracked = ?, updated_at = ? WHERE id = ?`, ...values, existing.id);
        result.updated += 1;
        continue;
      }
      const id = `p_${randomUUID().slice(0, 8)}`;
      const now = nowIso();
      run(db, `INSERT INTO products (id, code, barcode, name, name_ar, category_id, price_ttc, cost_price, tva_rate, unit, active,
        stock_tracked, updated_at, created_at, stock_alert) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 0)`,
      id, p.code, ...values.slice(0, 6), ...values.slice(6), now);
      result.created += 1;
      if (p.stock > 0) {
        run(db, 'INSERT INTO stock (product_id, store_id, quantity) VALUES (?, ?, ?)', id, storeId, toMilli(p.stock));
        run(db, `INSERT INTO stock_moves (id, product_id, store_id, delta, kind, note, user_id, created_at) VALUES (?, ?, ?, ?, 'inventory', ?, ?, ?)`,
          randomUUID(), id, storeId, toMilli(p.stock), 'Stock de départ (catalogue importé)', userId, now);
        result.stockLines += 1;
      }
    }
  });
  return result;
}
