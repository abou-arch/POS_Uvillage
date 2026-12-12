// Articles épinglés en tête de la grille.
//
// Épingles personnelles (contrat 0.32) : chaque caissier choisit et range SES articles en tête de sa grille, magasin
// par magasin, sans droit particulier. La liste est gardée sur le poste (elle marche hors ligne) et envoyée au serveur
// (GET / PUT /api/pins) : le caissier la retrouve sur l'autre caisse.
// Tant qu'il n'a rien choisi (liste null), sa grille montre les épingles du magasin (contrat 0.23, `pinned_at`), que
// le responsable (droit catalog.pin) peut proposer à tous depuis ses propres épingles.
// Catégories (0.33) : même principe, les catégories épinglées passent en tête de la rangée de tuiles.
// Fonctions pures (le stockage est passé en paramètre) : tout est testé.
import { browserStorage, isId, isRecord, readJson, writeJson, type StorageLike } from '../lib/storage';
import type { Product } from '../types';

/** Articles et catégories épinglés au plus, comme le serveur (server/src/routes/pins.js). */
export const MAX_PINS = 24;
export const MAX_CATEGORY_PINS = 12;

/**
 * Épingles d'un caissier dans un magasin : articles (`ids`) et catégories (`cats`), null tant que rien n'est choisi.
 * `dirty` : changement pas encore reçu par le serveur.
 */
export interface PersonalPins { ids: string[] | null; cats: string[] | null; dirty: boolean }

const NONE: PersonalPins = { ids: null, cats: null, dirty: false };
const key = (userId: string, storeId: string) => `pos.pins.${userId}.${storeId}`;

/** Liste propre : identifiants non vides, sans doublon, `max` au plus ; null si ce n'est pas une liste. */
export function cleanIds(v: unknown, max = MAX_PINS): string[] | null {
  if (!Array.isArray(v)) return null;
  return [...new Set(v.filter(isId))].slice(0, max);
}

/** Épingles gardées sur ce poste pour ce caissier et ce magasin. */
export function loadPins(userId: string, storeId: string, storage: StorageLike | null = browserStorage()): PersonalPins {
  const v = readJson(key(userId, storeId), storage);
  if (!isRecord(v)) return NONE;
  return { ids: cleanIds(v.ids), cats: cleanIds(v.cats, MAX_CATEGORY_PINS), dirty: v.dirty === true };
}

export function savePins(userId: string, storeId: string, pins: PersonalPins, storage: StorageLike | null = browserStorage()): void {
  writeJson(key(userId, storeId), pins, storage);
}

/** Épingles du magasin (0.23), dans l'ordre où elles ont été posées : point de départ d'un caissier qui n'a rien choisi. */
export function storePinIds(products: Pick<Product, 'id' | 'active' | 'pinned_at'>[]): string[] {
  return products.filter((p) => p.active && p.pinned_at)
    .sort((a, b) => (a.pinned_at as string).localeCompare(b.pinned_at as string))
    .map((p) => p.id).slice(0, MAX_PINS);
}

/** Épingles affichées : celles du caissier, sinon celles du magasin. */
export const shownPinIds = (ids: string[] | null, products: Pick<Product, 'id' | 'active' | 'pinned_at'>[]) =>
  ids ?? storePinIds(products);

/** Épingler ou détacher `id` (ajouté en dernier). Au-delà de `max` : la raison du refus, la liste ne change pas. */
export function togglePinId(ids: string[], id: string, max = MAX_PINS, what = 'articles épinglés', one = 'un'): { ids: string[]; error: string | null } {
  if (ids.includes(id)) return { ids: ids.filter((x) => x !== id), error: null };
  if (ids.length >= max) return { ids, error: `${max} ${what} au plus : détachez-en ${one} d’abord.` };
  return { ids: [...ids, id], error: null };
}

/** Catégories dans l'ordre de la rangée : les épinglées d'abord, dans l'ordre choisi, puis les autres comme avant. */
export function orderCategories<T extends { id: string }>(categories: T[], cats: string[] | null): T[] {
  if (!cats?.length) return categories;
  const rank = new Map(cats.map((id, i) => [id, i]));
  const pinned = categories.filter((c) => rank.has(c.id)).sort((a, b) => (rank.get(a.id) as number) - (rank.get(b.id) as number));
  return [...pinned, ...categories.filter((c) => !rank.has(c.id))];
}

/** Avancer (-1) ou reculer (+1) une épingle d'une place ; aux bords, rien ne bouge. */
export function movePinId(ids: string[], id: string, delta: -1 | 1): string[] {
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return ids;
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/**
 * Articles de la grille avec les épingles du caissier : `pinned_at` devient une clé d'ordre (« 00 », « 01 »…), que le
 * tri de la grille (lib/gridSearch.ts, pinnedFirst) suit tel quel. `ids` null : les articles tels quels (épingles du
 * magasin).
 */
export function withPersonalPins<T extends Pick<Product, 'id' | 'pinned_at'>>(products: T[], ids: string[] | null): T[] {
  if (!ids) return products;
  const rank = new Map(ids.map((id, i) => [id, String(i).padStart(2, '0')]));
  return products.map((p) => {
    const pinned_at = rank.get(p.id) ?? null;
    return pinned_at === (p.pinned_at ?? null) ? p : { ...p, pinned_at };
  });
}

/** Bandeau du mode « Épingler ». */
export function pinModeText(count: number): string {
  if (count === 0) return 'Touchez les articles et les catégories à mettre en tête de votre écran.';
  const left = MAX_PINS - count;
  return `${count} article${count > 1 ? 's' : ''} épinglé${count > 1 ? 's' : ''} : touchez un article pour l’épingler ou le détacher`
    + (left > 0 ? ` (encore ${left} possible${left > 1 ? 's' : ''}).` : ' (maximum atteint : détachez-en un d’abord).');
}

/** Message après le changement. */
export const pinDoneText = (name: string, pinned: boolean) =>
  pinned ? `« ${name} » épinglé : il passe en tête de votre grille.` : `« ${name} » détaché.`;
export const categoryPinDoneText = (name: string, pinned: boolean) =>
  pinned ? `Catégorie « ${name} » épinglée : elle passe en tête des catégories.` : `Catégorie « ${name} » détachée.`;
