// Fiche officielle d'un article (back-office) : ce que les bases publiques Open Food Facts, Open Beauty Facts et Open
// Products Facts savent de son code-barres, et les prix relevés par Open Prices, demandés à BreakLine (le POS ne parle
// jamais directement à ces bases). Montrée À CÔTÉ de la fiche de l'article : rien n'est remplacé tout seul, chaque
// information a son bouton « Utiliser » dans le back-office. Les prix sont pour information : jamais appliqués.
//
//   GET  /api/admin/products/:id/official        fiche officielle de l'article (code-barres réel requis)
//   POST /api/admin/products/:id/official-photo  la photo officielle devient la photo de l'article (catalog.photo)
//   GET  /api/admin/official-names               { product_id: nom officiel } quand il diffère du nom de l'article
//   POST /api/admin/products/:id/official-use    { field: "name" | "category" } : reprend le nom ou la catégorie
//   POST /api/admin/products/:id/official-revert { field: "name" | "category" | "photo" } : revient à la valeur d'avant
//
// Chaque « Utiliser » garde la valeur d'avant (table official_uses) : « Annuler » tout de suite, ou « Revenir » plus
// tard, tant que l'article porte encore la valeur reprise (jamais d'écrasement silencieux d'une modification à la main).
//
// Les fiches sont gardées (table official_sheets) : 30 jours si trouvée, 7 jours sinon ; une panne n'est pas gardée.
// Un remplissage lent en arrière-plan (un code toutes les 30 s) prépare le repère ✨ de la liste des articles.
// BreakLine plus ancien (sans /pos/official/) : la fiche courte de /pos/barcode/ (nom, marque, quantité, photo, catégorie).
import { Router } from 'express';
import { isStoreInternal, isValidGtin } from '../../pos-caisse/src/lib/barcode.js';
import { currentBreakline } from './breakline.js';
import { all, get, nowIso, run, stampNow, tx } from './db.js';
import { requireCan, requirePermission } from './permissions.js';
import { removeOwnPhoto, savePhoto } from './photos.js';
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


/** Champs qu'un « Utiliser » peut changer : nom d'API → colonne de l'article. */
export const USE_FIELDS = { name: 'name', category: 'category_id', photo: 'image_url' };
const FIELD_OF_COLUMN = Object.fromEntries(Object.entries(USE_FIELDS).map(([k, v]) => [v, k]));

const fold = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Catégorie du magasin qui porte le nom proposé par la fiche (« Pâtes à tartiner » = « PATES A TARTINER »), ou null. */
export function matchingCategory(db, hint) {
  if (!hint) return null;
  return all(db, 'SELECT id, name FROM categories').find((c) => fold(c.name) === fold(hint)) ?? null;
}

/**
 * Retours possibles d'un article : { name|category|photo: { previous, previous_label, applied, at, revertible } }.
 * revertible : l'article porte encore la valeur reprise (sinon modifié depuis, on ne propose plus le retour).
 */
export function usesOf(db, product) {
  const out = {};
  for (const u of all(db, 'SELECT field, previous, applied, at FROM official_uses WHERE product_id = ?', product.id)) {
    const field = FIELD_OF_COLUMN[u.field];
    if (!field) continue;
    const label = field === 'category'
      ? (u.previous ? get(db, 'SELECT name FROM categories WHERE id = ?', u.previous)?.name ?? null : null)
      : u.previous;
    out[field] = { previous: u.previous, previous_label: label, applied: u.applied, at: u.at,
      revertible: (product[u.field] ?? null) === (u.applied ?? null) };
  }
  return out;
}

/**
 * Note un « Utiliser » : garde la valeur d'avant. Un deuxième « Utiliser » du même champ, alors que la valeur reprise
 * est toujours là, garde la toute première valeur d'avant (on revient à ce que le responsable avait).
 */
function noteUse(db, product, column, applied, userId, previousAt = null) {
  const before = get(db, 'SELECT previous, previous_at, applied FROM official_uses WHERE product_id = ? AND field = ?', product.id, column);
  const keepFirst = before && (product[column] ?? null) === (before.applied ?? null);
  run(db, `INSERT INTO official_uses (product_id, field, previous, previous_at, applied, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(product_id, field) DO UPDATE SET previous = excluded.previous, previous_at = excluded.previous_at,
      applied = excluded.applied, user_id = excluded.user_id, at = excluded.at`,
  product.id, column, keepFirst ? before.previous : product[column] ?? null, keepFirst ? before.previous_at : previousAt,
  applied, userId ?? null, nowIso());
  return keepFirst ? null : before; // ancienne note remplacée (photo : son fichier gardé n'a plus d'usage)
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
  r.use(['/products/:id/official-use', '/products/:id/official-revert'],
    requirePermission(db, 'backoffice.access', { message: 'Back-office réservé aux responsables' }));
  r.use('/products/:id/official-photo', requirePermission(db, 'catalog.photo', { message: 'Photos des articles non autorisées' }));

  const productOf = (id) => {
    const p = get(db, 'SELECT id, code, name, barcode, image_url, image_updated_at, category_id, source FROM products WHERE id = ?', id);
    if (!p) fail(404, 'NOT_FOUND', 'Article introuvable');
    return p;
  };
  const allow = (req, field) => requireCan(db, req, field === 'photo' ? 'catalog.photo' : 'catalog.edit',
    { message: field === 'photo' ? 'Photos des articles non autorisées' : 'Modification des articles non autorisée' });
  // Article géré par BreakLine (sans miroir) : nom et catégorie s'y modifient, comme pour la fiche (admin.js).
  const managed = (p) => {
    if (p.source && currentBreakline()?.mode !== 'mirror') fail(409, 'BREAKLINE_MANAGED', 'Cet article se modifie dans BreakLine (nom, prix, catégorie, photo)');
  };
  const answer = (res, id) => {
    const p = productOf(id);
    res.json({ product_id: p.id, name: p.name, category_id: p.category_id, image_url: p.image_url, uses: usesOf(db, p) });
  };

  r.post('/products/:id/official-use', async (req, res) => {
    const field = req.body?.field;
    if (field !== 'name' && field !== 'category') fail(400, 'INVALID_FIELD', 'Nom ou catégorie seulement (la photo a sa route)');
    allow(req, field);
    const p = productOf(req.params.id);
    managed(p);
    const found = lookable(p.barcode) ? await officialFor(db, currentBreakline(), p.barcode) : null;
    const sheet = found?.sheet;
    if (!sheet) fail(404, 'NO_OFFICIAL_SHEET', 'Pas de fiche officielle pour ce code-barres');
    let value;
    if (field === 'name') {
      value = sheet.name;
    } else {
      value = matchingCategory(db, sheet.category_hint)?.id;
      if (!value) fail(404, 'NO_MATCHING_CATEGORY', 'Pas de catégorie de ce nom chez vous');
    }
    const column = USE_FIELDS[field];
    tx(db, () => {
      const now = productOf(p.id); // relu dans la transaction
      if ((now[column] ?? null) === value) return; // déjà pareil : rien à noter
      noteUse(db, now, column, value, req.user?.id);
      run(db, `UPDATE products SET ${column} = ?, updated_at = ? WHERE id = ?`, value, stampNow(), p.id);
    });
    answer(res, p.id);
  });

  r.post('/products/:id/official-revert', (req, res) => {
    const field = req.body?.field;
    const column = USE_FIELDS[field];
    if (!column) fail(400, 'INVALID_FIELD', 'Nom, catégorie ou photo');
    allow(req, field);
    const p = productOf(req.params.id);
    if (field !== 'photo') managed(p);
    const use = get(db, 'SELECT previous, previous_at, applied FROM official_uses WHERE product_id = ? AND field = ?', p.id, column);
    if (!use) fail(404, 'NOTHING_TO_UNDO', 'Rien à annuler');
    if ((p[column] ?? null) !== (use.applied ?? null)) fail(409, 'CHANGED_SINCE', 'Modifié depuis : le retour n’est plus possible');
    if (field === 'category' && use.previous && !get(db, 'SELECT 1 AS x FROM categories WHERE id = ?', use.previous)) {
      fail(409, 'CATEGORY_GONE', 'La catégorie d’avant n’existe plus');
    }
    if (field === 'name' && !use.previous) fail(409, 'CHANGED_SINCE', 'Nom d’avant inconnu');
    tx(db, () => {
      if (field === 'photo') {
        // La photo d'avant revient, datée de maintenant : BreakLine la reprend (la plus récente gagne).
        run(db, 'UPDATE products SET image_url = ?, image_updated_at = ?, updated_at = ? WHERE id = ?',
          use.previous, use.previous ? nowIso() : null, stampNow(), p.id);
      } else {
        run(db, `UPDATE products SET ${column} = ?, updated_at = ? WHERE id = ?`, use.previous, stampNow(), p.id);
      }
      run(db, 'DELETE FROM official_uses WHERE product_id = ? AND field = ?', p.id, column);
    });
    if (field === 'photo' && photos && use.applied !== use.previous) removeOwnPhoto(photos.dir, use.applied);
    answer(res, p.id);
  });

  r.get('/official-names', (_req, res) => res.json(officialNames(db)));

  r.get('/products/:id/official', async (req, res) => {
    const p = productOf(req.params.id);
    const bridge = currentBreakline();
    const uses = usesOf(db, p);
    if (!lookable(p.barcode)) return res.json({ code: p.barcode, lookable: false, available: Boolean(bridge), sheet: null, prices: [], uses });
    const found = await officialFor(db, bridge, p.barcode, { refresh: req.query.refresh === '1' });
    res.json({ code: p.barcode, lookable: true, available: Boolean(bridge) && found !== null, sheet: found?.sheet ?? null,
      prices: found?.prices ?? [], fetched_at: found?.fetched_at ?? null, uses });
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
    let saved;
    try {
      saved = savePhoto(db, photos, p, buf, { official: true });
    } catch (e) {
      if (e.code === 'NOT_AN_IMAGE' || e.code === 'TOO_LARGE') fail(422, e.code, e.message);
      throw e;
    }
    if (saved.status === 'saved') {
      // L'ancienne photo est GARDÉE (fichier compris) pour pouvoir y revenir. Si la photo remplacée était déjà une
      // photo officielle, c'est elle qui part, et la toute première reste celle d'avant.
      const replaced = noteUse(db, p, 'image_url', saved.image_url, req.user?.id, p.image_updated_at ?? null);
      const first = get(db, "SELECT previous FROM official_uses WHERE product_id = ? AND field = 'image_url'", p.id)?.previous ?? null;
      if (p.image_url && p.image_url !== first && p.image_url !== saved.image_url) removeOwnPhoto(photos.dir, p.image_url);
      if (replaced?.previous && replaced.previous !== first && replaced.previous !== saved.image_url) removeOwnPhoto(photos.dir, replaced.previous);
    }
    res.json({ product_id: p.id, status: saved.status, image_url: saved.image_url, at: nowIso(), uses: usesOf(db, productOf(p.id)) });
  });

  return r;
}
