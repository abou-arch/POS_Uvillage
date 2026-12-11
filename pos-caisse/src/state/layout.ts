// Partage de l'écran de caisse entre l'encaissement (panier, à gauche) et les articles (grille, à droite) : la barre
// entre les deux se tire à la souris ou au doigt, ou se règle au clavier. La largeur choisie est gardée sur le poste.
// Fonctions pures (le stockage est passé en paramètre) : tout est testé.
import { browserStorage, readJson, writeJson } from '../lib/storage';

/** Largeur du panier au moins, et largeur de la grille au moins (px). */
export const MIN_CART = 320;
export const MIN_GRID = 360;
/** Largeur de la barre à tirer (px), pas d'un appui sur une flèche (px). */
export const SPLITTER = 14;
export const KEY_STEP = 24;

const KEY = 'pos.cartWidth';

/** Largeur du panier la plus grande possible pour une zone de `total` px. */
export const maxCartWidth = (total: number) => Math.max(MIN_CART, total - MIN_GRID - SPLITTER);

/** Largeur du panier ramenée entre ses bornes, arrondie au pixel. */
export function clampCartWidth(width: number, total: number): number {
  return Math.round(Math.min(Math.max(width, MIN_CART), maxCartWidth(total)));
}

/** Largeur au clavier : flèches gauche / droite, Début, Fin ; null pour une autre touche. */
export function keyCartWidth(key: string, width: number, total: number): number | null {
  if (key === 'ArrowLeft') return clampCartWidth(width - KEY_STEP, total);
  if (key === 'ArrowRight') return clampCartWidth(width + KEY_STEP, total);
  if (key === 'Home') return MIN_CART;
  if (key === 'End') return maxCartWidth(total);
  return null;
}

/** Largeur gardée sur ce poste, ou null (partage d'origine). */
export function loadCartWidth(storage = browserStorage()): number | null {
  const v = readJson(KEY, storage);
  return typeof v === 'number' && Number.isFinite(v) && v >= MIN_CART && v <= 5000 ? Math.round(v) : null;
}

/** Garde la largeur choisie ; null revient au partage d'origine. */
export function saveCartWidth(width: number | null, storage = browserStorage()): void {
  writeJson(KEY, width, storage);
}
