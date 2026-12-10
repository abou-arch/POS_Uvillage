// Propositions d'articles faites dans BreakLine (contrat 0.13) : le POS reste le seul à créer les articles.
// À chaque synchronisation en miroir, la caisse lit les propositions en attente (GET /api/pos/drafts/), crée l'article
// (ou le relie à celui qui porte déjà ce code-barres : un code-barres = un article) et le confirme
// (POST /api/pos/drafts/<id>/ack/). L'article part ensuite vers BreakLine par le miroir, comme tout autre article.
// Rejouer une proposition déjà traitée ne crée rien : le code-barres est retrouvé et la proposition est « reliée ».
import { randomUUID } from 'node:crypto';
import { normalizeBarcode } from '../../pos-caisse/src/lib/barcode.js';
import { get, nowIso, run, stampNow } from './db.js';

const MAX_NAME = 120;

const nextCode = (db) => {
  const max = get(db, "SELECT MAX(CAST(substr(code, 3) AS INTEGER)) AS n FROM products WHERE code GLOB 'IT[0-9]*'").n ?? 0;
  return 'IT' + String(max + 1).padStart(4, '0');
};

/** « 7.50 » → 750 centimes ; null si ce n'est pas un prix positif. */
const cents = (v) => (/^\d{1,7}(\.\d{1,2})?$/.test(String(v ?? '')) ? Math.round(Number(v) * 100) || null : null);

function categoryOf(db, category) {
  if (category?.pos_id && get(db, 'SELECT id FROM categories WHERE id = ?', category.pos_id)) return category.pos_id;
  const name = String(category?.name ?? '').trim().slice(0, 80);
  if (!name) return null;
  const known = get(db, 'SELECT id FROM categories WHERE lower(name) = lower(?)', name);
  if (known) return known.id;
  const id = `cat_${randomUUID().slice(0, 8)}`;
  run(db, 'INSERT INTO categories (id, name) VALUES (?, ?)', id, name);
  return id;
}

/**
 * Proposition → article du POS. Renvoie ce que BreakLine doit savoir :
 * { status: 'created' | 'linked', pos_ref } ou { status: 'rejected', reason }. À appeler dans une transaction.
 */
export function applyDraft(db, draft) {
  const scanned = normalizeBarcode(draft?.barcode);
  if (!scanned.ok || !scanned.code) return { status: 'rejected', reason: 'Code-barres illisible' };
  const existing = get(db, 'SELECT id FROM products WHERE barcode = ?', scanned.code);
  if (existing) return { status: 'linked', pos_ref: existing.id };
  const name = String(draft.name ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_NAME);
  const price = cents(draft.price);
  if (!name || price === null) return { status: 'rejected', reason: 'Nom ou prix invalide' };
  const unit = draft.unit === 'kg' ? 'kg' : 'unit';
  const image = typeof draft.image_url === 'string' && /^https:\/\/\S{1,490}$/.test(draft.image_url) ? draft.image_url : null;
  const id = `p_${randomUUID().slice(0, 8)}`;
  run(db, `INSERT INTO products (id, code, barcode, name, category_id, price_ttc, tva_rate, unit, image_url, stock_alert, active,
    stock_tracked, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 1, 1, ?, ?)`,
  id, nextCode(db), scanned.code, name, categoryOf(db, draft.category), price, unit, image, stampNow(), nowIso());
  return { status: 'created', pos_ref: id };
}
