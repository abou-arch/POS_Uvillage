// Photos des articles gardées par le POS (contrat 0.15, §12) : envoyées une à une par le back-office (import d'un ZIP ou
// de fichiers nommés par code-barres) ou par le script d'import en lot, rangées dans data/photos (gardé quand le
// conteneur est reconstruit), servies sous /photos/ et mises dans image_url de l'article. BreakLine la reçoit par le
// miroir (image_url) et la télécharge.
//
// Le nom du fichier porte une empreinte du contenu : une nouvelle photo a une nouvelle adresse (BreakLine la voit
// changer, les navigateurs ne gardent pas l'ancienne en cache), la même photo renvoyée ne change rien.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { normalizeBarcode } from '../../pos-caisse/src/lib/barcode.js';
import { get, nowIso, run, stampNow } from './db.js';

export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

/** Adresse d'une photo gardée par le POS : …/photos/<article>-<empreinte>.<ext> (sert aussi à la reconnaître). */
export const OWN_PHOTO = /\/photos\/[\w-]{1,60}-[0-9a-f]{12}\.(?:jpg|png|webp)$/;

/** Format d'après les premiers octets (on ne se fie ni au nom ni au type annoncé). */
export function photoType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/**
 * Article désigné par un nom de fichier ou une clé : code-barres (forme normalisée, comme à la caisse), sinon code
 * article (IT0001). « 6111245001234.jpg », « 6111245001234 (2).png » et « IT0001.webp » sont reconnus.
 */
export function findProduct(db, key) {
  const stem = basename(String(key)).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/\s*\(\d+\)$/, '').trim();
  if (!stem) return null;
  const scanned = normalizeBarcode(stem);
  if (scanned.ok) {
    const byBarcode = get(db, 'SELECT id, code, name, barcode, image_url FROM products WHERE barcode = ?', scanned.code);
    if (byBarcode) return byBarcode;
  }
  return get(db, 'SELECT id, code, name, barcode, image_url FROM products WHERE barcode = ? OR code = ? COLLATE NOCASE', stem, stem) ?? null;
}

/**
 * Enregistre la photo d'un article. Renvoie { status: 'saved' | 'unchanged', image_url }. L'ancienne photo gardée par le
 * POS est effacée ; une adresse venue d'ailleurs (BreakLine, saisie à la main) est simplement remplacée.
 */
export function savePhoto(db, { dir, publicUrl }, product, buf, { official = false } = {}) {
  const type = photoType(buf);
  if (!type) throw Object.assign(new Error('Ce fichier n’est pas une photo JPEG, PNG ou WEBP'), { code: 'NOT_AN_IMAGE' });
  if (buf.length > MAX_PHOTO_BYTES) throw Object.assign(new Error('Photo trop lourde (3 Mo au plus)'), { code: 'TOO_LARGE' });
  const hash = createHash('sha256').update(buf).digest('hex').slice(0, 12);
  const file = `${product.id}-${hash}.${type}`;
  const url = `${publicUrl.replace(/\/$/, '')}/photos/${file}`;
  if (product.image_url === url && existsSync(join(dir, file))) return { status: 'unchanged', image_url: url };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), buf);
  // Date de la photo (contrat 0.16) : envoyée à BreakLine, elle y remplace une photo plus ancienne.
  run(db, 'UPDATE products SET image_url = ?, image_updated_at = ?, updated_at = ? WHERE id = ?', url, nowIso(), stampNow(), product.id);
  // Photo officielle (fiche officielle) : l'ancienne est gardée pour pouvoir y revenir, official.js décide. Sinon la
  // photo change pour de bon : plus de retour à la photo d'avant une photo officielle, son fichier gardé part aussi.
  if (official) return { status: 'saved', image_url: url, previous: product.image_url ?? null };
  forgetPhotoUse(db, dir, product.id, url);
  removeOwn(dir, product.image_url, file);
  return { status: 'saved', image_url: url };
}

/**
 * Photo d'une catégorie (contrat 0.27), montrée en grande tuile à la caisse. Même rangement que celle d'un article.
 * Renvoie { status: 'saved' | 'unchanged', image_url }.
 */
export function saveCategoryPhoto(db, { dir, publicUrl }, category, buf) {
  const type = photoType(buf);
  if (!type) throw Object.assign(new Error('Ce fichier n’est pas une photo JPEG, PNG ou WEBP'), { code: 'NOT_AN_IMAGE' });
  if (buf.length > MAX_PHOTO_BYTES) throw Object.assign(new Error('Photo trop lourde (3 Mo au plus)'), { code: 'TOO_LARGE' });
  const file = `${category.id}-${createHash('sha256').update(buf).digest('hex').slice(0, 12)}.${type}`;
  const url = `${publicUrl.replace(/\/$/, '')}/photos/${file}`;
  if (category.image_url === url && existsSync(join(dir, file))) return { status: 'unchanged', image_url: url };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), buf);
  run(db, 'UPDATE categories SET image_url = ? WHERE id = ?', url, category.id);
  removeOwn(dir, category.image_url, file);
  return { status: 'saved', image_url: url };
}

/** Retire la photo d'une catégorie (et son fichier s'il est gardé par le POS). */
export function removeCategoryPhoto(db, { dir }, category) {
  run(db, 'UPDATE categories SET image_url = NULL WHERE id = ?', category.id);
  removeOwn(dir, category.image_url, null);
}

/** Retire la photo d'un article (et son fichier s'il est gardé par le POS). */
export function removePhoto(db, { dir }, product) {
  run(db, 'UPDATE products SET image_url = NULL, image_updated_at = NULL, updated_at = ? WHERE id = ?', stampNow(), product.id);
  forgetPhotoUse(db, dir, product.id, null);
  removeOwn(dir, product.image_url, null);
}

/**
 * Oublie le retour possible à la photo d'avant une photo officielle (table official_uses) et efface le fichier gardé
 * pour lui (s'il est au POS et n'est pas `keepUrl`). Appelé quand la photo de l'article change autrement.
 */
export function forgetPhotoUse(db, dir, productId, keepUrl) {
  const use = get(db, "SELECT previous FROM official_uses WHERE product_id = ? AND field = 'image_url'", productId);
  if (!use) return;
  run(db, "DELETE FROM official_uses WHERE product_id = ? AND field = 'image_url'", productId);
  if (dir && use.previous && use.previous !== keepUrl) removeOwn(dir, use.previous, null);
}

/** Efface un fichier de photo gardé par le POS (adresse /photos/…), sauf `keepFile`. */
export function removeOwnPhoto(dir, url, keepFile = null) {
  removeOwn(dir, url, keepFile);
}

function removeOwn(dir, previous, keep) {
  if (!previous || !OWN_PHOTO.test(previous)) return;
  const old = previous.slice(previous.lastIndexOf('/') + 1);
  if (old === keep) return;
  try { unlinkSync(join(dir, old)); } catch { /* déjà absent */ }
}
