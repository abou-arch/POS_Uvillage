// Articles épinglés en tête de la grille (contrat 0.23) : textes du mode « Épingler » et réponses du serveur.
// Le responsable touche les articles à épingler ; les caisses du magasin les reçoivent à la synchronisation.
import type { Product } from '../types';

/** Articles épinglés au plus par magasin, comme le serveur (server/src/routes/pins.js). */
export const MAX_PINS = 24;

/** Nombre d'articles épinglés parmi les actifs. */
export const pinnedCount = (products: Pick<Product, 'active' | 'pinned_at'>[]) =>
  products.filter((p) => p.active && p.pinned_at).length;

/** Bandeau du mode « Épingler ». */
export function pinModeText(count: number): string {
  if (count === 0) return 'Touchez les articles à mettre en tête de la grille, sur toutes les caisses du magasin.';
  const left = MAX_PINS - count;
  return `${count} article${count > 1 ? 's' : ''} épinglé${count > 1 ? 's' : ''} : touchez un article pour l’épingler ou le détacher`
    + (left > 0 ? ` (encore ${left} possible${left > 1 ? 's' : ''}).` : ' (maximum atteint : détachez-en un d’abord).');
}

/** Peut-on épingler cet article maintenant ? null si oui, sinon la raison (détacher est toujours possible). */
export function cannotPin(p: Pick<Product, 'pinned_at'>, count: number, online: boolean): string | null {
  if (!online) return 'Épingler demande la connexion au serveur.';
  if (!p.pinned_at && count >= MAX_PINS) return `${MAX_PINS} articles épinglés au plus : détachez-en un d’abord.`;
  return null;
}

/** Message après le changement. */
export const pinDoneText = (p: Pick<Product, 'name' | 'pinned_at'>) =>
  p.pinned_at ? `« ${p.name} » épinglé : il passe en tête de la grille.` : `« ${p.name} » détaché.`;
