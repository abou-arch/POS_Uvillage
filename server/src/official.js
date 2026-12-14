// Fiche officielle d'un article (back-office) : ce que les bases publiques Open Food Facts, Open Beauty Facts et Open
// Products Facts savent de son code-barres, et les prix relevés par Open Prices, demandés à BreakLine (le POS ne parle
// jamais directement à ces bases). Montrée À CÔTÉ de la fiche de l'article : rien n'est remplacé tout seul, chaque
// information a son bouton « Utiliser » dans le back-office. Les prix sont pour information : jamais appliqués.
//
//   GET  /api/admin/products/:id/official        fiche officielle de l'article (code-barres réel requis)
//   POST /api/admin/products/:id/official-photo  la photo officielle devient la photo de l'article (catalog.photo)
//   GET  /api/admin/official-names               { product_id: nom officiel } quand il diffère du nom de l'article
//
// Les fiches sont gardées (table official_sheets) : 30 jours si trouvée, 7 jours sinon ; une panne n'est pas gardée.
// Un remplissage lent en arrière-plan (un code toutes les 30 s) prépare le repère ✨ de la liste des articles.
// BreakLine plus ancien (sans /pos/official/) : la fiche courte de /pos/barcode/ (nom, marque, quantité, photo, catégorie).
import { Router } from 'express';
import { isStoreInternal, isValidGtin } from '../../pos-caisse/src/lib/barcode.js';
import { currentBreakline } from './breakline.js';
import { all, get, nowIso, run } from './db.js';
import { requirePermission } from './permissions.js';
import { savePhoto } from './photos.js';
import { fail } from './validate.js';

export const FOUND_DAYS = 30;
export const MISSING_DAYS = 7;
const FILL_EVERY_MS = 30_000;
const TIMEOUT_MS = 8_000;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
/** Seules adresses d'où une photo officielle est téléchargée (https). */
export const IMAGE_HOSTS = new Set([
  'images.openfoodfacts.org', 'static.openfoodfacts.org',
  'images.openbeautyfacts.org', 'static.openbeautyfacts.org',
  'images.openproductsfacts.org', 'static.openproductsfacts.org',
]);

const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : null);
const words = (v, max = 8) => (Array.isArray(v) ? [...new Set(v.map((x) => text(x, 60)).filter(Boolean))].slice(0, max) : []);

/** Adresse de photo officielle acceptée : https, hôte de la liste, port normal. */
export function officialImage(url) {
  if (typeof url !== 'string' || url.length > 500) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && IMAGE_HOSTS.has(u.hostname) && (u.port === '' || u.port === '443') ? u.href : null;
  } catch {
    return null;
  }
}

/** Code qu'on peut chercher dans les bases publiques : EAN/UPC valide, pas un code maison ni une étiquette de balance. */
export const lookable = (code) => typeof code === 'string' && isValidGtin(code) && !isStoreInternal(code);

/** Réponse de BreakLine (/pos/official/ ou, à défaut, la suggestion de /pos/barcode/) → fiche nettoyée, ou null. */
export function cleanSheet(s) {
  if (!s || typeof s !== 'object' || !text(s.name, 255)) return null;
  const grade = typeof s.nutriscore === 'string' ? s.nutriscore.trim().toLowerCase() : '';
  return {
    name: text(s.name, 120), // longueur d'un nom d'article du POS
    brand: text(s.brand, 100),
    quantity: text(s.quantity, 50),
    image_url: officialImage(s.image_url),
    category_hint: text(s.category_hint, 100),
    source: text(s.source, 40),
    description: text(s.description, 500),
    ingredients: text(s.ingredients, 2000),
    allergens: words(s.allergens),
    nutriscore: ['a', 'b', 'c', 'd', 'e'].includes(grade) ? grade : null,
    origins: text(s.origins, 200),
    labels: words(s.labels),
  };
}

/** Prix relevés (Open Prices) : montants en centimes entiers, devise de 3 lettres ; 5 au plus. Information seulement. */
export function cleanPrices(list) {
  if (!Array.isArray(list)) return [];
  return list.map((p) => ({
    amount_cents: p?.amount_cents,
    currency: typeof p?.currency === 'string' ? p.currency.trim().toUpperCase() : '',
    date: typeof p?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : null,
    place: text(p?.place, 200),
  })).filter((p) => Number.isInteger(p.amount_cents) && p.amount_cents > 0 && p.amount_cents <= 100_000_000
    && /^[A-Z]{3}$/.test(p.currency)).slice(0, 5);
}

const daysAgo = (iso, now) => (now.getTime() - Date.parse(iso)) / 86_400_000;

/** Fiche gardée encore valable : { sheet, prices, fetched_at } ; undefined si absente ou trop vieille. */
export function cachedSheet(db, code, now = new Date()) {
  const row = get(db, 'SELECT name, data, fetched_at FROM official_sheets WHERE barcode = ?', code);
  if (!row || daysAgo(row.fetched_at, now) > (row.name ? FOUND_DAYS : MISSING_DAYS)) return undefined;
  let data = null;
  try {
    data = row.data ? JSON.parse(row.data) : null;
  } catch {
    data = null;
  }
  return { sheet: data?.sheet ?? null, prices: data?.prices ?? [], fetched_at: row.fetched_at };
}

const withTimeout = (promise) => Promise.race([
  promise,
  new Promise((_, reject) => { setTimeout(() => reject(new Error('délai dépassé')), TIMEOUT_MS).unref?.(); }),
]);

/**
 * Fiche officielle d'un code : depuis la table si elle est récente, sinon demandée à BreakLine puis gardée.
 * Renvoie { sheet, prices, fetched_at } ; null si BreakLine n'a pas pu répondre (rien n'est gardé).
 */
export async function officialFor(db, bridge, code, { now = new Date(), refresh = false } = {}) {
  if (!refresh) {
    const cached = cachedSheet(db, code, now);
    if (cached) return cached;
  }
  if (!bridge) return null;
  let sheet;
  let prices = [];
  try {
    const data = await withTimeout(bridge.official(code));
    sheet = cleanSheet(data?.sheet);
    prices = sheet ? cleanPrices(data?.prices) : [];
  } catch (e) {
    if (e?.status !== 404 && e?.status !== 405) return null; // panne : on redemandera
    try { // BreakLine plus ancien : la fiche courte du code scanné
      const data = await withTimeout(bridge.lookup(code));
      sheet = cleanSheet(data?.suggestion);
    } catch {
      return null;
    }
  }
  const at = now.toISOString();
  run(db, `INSERT INTO official_sheets (barcode, name, data, fetched_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(barcode) DO UPDATE SET name = excluded.name, data = excluded.data, fetched_at = excluded.fetched_at`,
  code, sheet?.name ?? null, JSON.stringify({ sheet: sheet ?? null, prices }), at);
  return { sheet: sheet ?? null, prices, fetched_at: at };
}

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** Articles actifs dont le nom officiel (déjà gardé) diffère du leur : { product_id: nom officiel }. */
export function officialNames(db) {
  const out = {};
  for (const r of all(db, `SELECT p.id, p.name, o.name AS official FROM products p
    JOIN official_sheets o ON o.barcode = p.barcode WHERE p.active = 1 AND o.name IS NOT NULL`)) {
    if (!same(r.name, r.official)) out[r.id] = r.official;
  }
  return out;
}

/** Prochain code à chercher en arrière-plan : article actif au vrai code-barres, jamais cherché ou fiche périmée. */
export function nextToFill(db, now = new Date()) {
  const found = new Date(now.getTime() - FOUND_DAYS * 86_400_000).toISOString();
  const missing = new Date(now.getTime() - MISSING_DAYS * 86_400_000).toISOString();
  const rows = all(db, `SELECT p.barcode FROM products p LEFT JOIN official_sheets o ON o.barcode = p.barcode
    WHERE p.active = 1 AND p.barcode IS NOT NULL
      AND (o.barcode IS NULL OR (o.name IS NOT NULL AND o.fetched_at < ?) OR (o.name IS NULL AND o.fetched_at < ?))
    ORDER BY o.fetched_at IS NOT NULL, p.sales_30d DESC, p.code LIMIT 200`, found, missing);
  return rows.map((r) => r.barcode).find(lookable) ?? null;
}

/** Une recherche en arrière-plan ; ne lève jamais. Renvoie le code cherché, ou null s'il n'y avait rien à faire. */
export async function fillOne(db, bridge, now = new Date()) {
  if (!bridge?.official) return null;
  const code = nextToFill(db, now);
  if (!code) return null;
  try {
    await officialFor(db, bridge, code, { now, refresh: true });
  } catch { /* une erreur ne doit jamais arrêter le remplissage */ }
  return code;
}

/** Remplissage lent : un code toutes les 30 s, seulement quand BreakLine est relié. */
export function startOfficialFill(db, log = console) {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    fillOne(db, currentBreakline())
      .catch((e) => log.warn(`Fiche officielle : ${e?.message ?? e}`))
      .finally(() => { busy = false; });
  }, FILL_EVERY_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** Télécharge une photo officielle (hôtes fixes, 3 Mo au plus, sans suivre de redirection). */
export async function downloadImage(url, fetchImpl = fetch) {
  const safe = officialImage(url);
  if (!safe) throw Object.assign(new Error('Adresse de photo non autorisée'), { code: 'BAD_URL' });
  const res = await fetchImpl(safe, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'image/*' } });
  if (!res.ok) throw Object.assign(new Error(`Photo indisponible (HTTP ${res.status})`), { code: 'UNAVAILABLE' });
  const size = Number(res.headers.get('content-length'));
  if (size > MAX_PHOTO_BYTES) throw Object.assign(new Error('Photo trop lourde'), { code: 'TOO_LARGE' });
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_PHOTO_BYTES) throw Object.assign(new Error('Photo trop lourde'), { code: 'TOO_LARGE' });
  return buf;
}

export function officialRoutes(db, { photos = null, fetchImpl = fetch } = {}) {
  const r = Router();
  r.use(['/products/:id/official', '/products/:id/official-photo', '/official-names'],
    requirePermission(db, 'backoffice.access', { message: 'Back-office réservé aux responsables' }));
  r.use('/products/:id/official-photo', requirePermission(db, 'catalog.photo', { message: 'Photos des articles non autorisées' }));

  const productOf = (id) => {
    const p = get(db, 'SELECT id, code, name, barcode, image_url FROM products WHERE id = ?', id);
    if (!p) fail(404, 'NOT_FOUND', 'Article introuvable');
    return p;
  };

  r.get('/official-names', (_req, res) => res.json(officialNames(db)));

  r.get('/products/:id/official', async (req, res) => {
    const p = productOf(req.params.id);
    const bridge = currentBreakline();
    if (!lookable(p.barcode)) return res.json({ code: p.barcode, lookable: false, available: Boolean(bridge), sheet: null, prices: [] });
    const found = await officialFor(db, bridge, p.barcode, { refresh: req.query.refresh === '1' });
    res.json({ code: p.barcode, lookable: true, available: Boolean(bridge) && found !== null, sheet: found?.sheet ?? null,
      prices: found?.prices ?? [], fetched_at: found?.fetched_at ?? null });
  });

  r.post('/products/:id/official-photo', async (req, res) => {
    if (!photos) fail(503, 'PHOTOS_OFF', 'Photos non configurées sur ce serveur');
    const p = productOf(req.params.id);
    const found = lookable(p.barcode) ? await officialFor(db, currentBreakline(), p.barcode) : null;
    const url = found?.sheet?.image_url;
    if (!url) fail(404, 'NO_OFFICIAL_PHOTO', 'Pas de photo officielle pour ce code-barres');
    let buf;
    try {
      buf = await downloadImage(url, fetchImpl);
    } catch (e) {
      fail(502, 'OFFICIAL_PHOTO_FAILED', `Photo officielle non téléchargée : ${e.message}`);
    }
    try {
      const saved = savePhoto(db, photos, p, buf);
      res.json({ product_id: p.id, ...saved, at: nowIso() });
    } catch (e) {
      if (e.code === 'NOT_AN_IMAGE' || e.code === 'TOO_LARGE') fail(422, e.code, e.message);
      throw e;
    }
  });

  return r;
}
