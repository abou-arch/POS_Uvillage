// Article « épuisé » pour l'instant (contrat 0.37) : pain du jour et autres articles à stock non suivi.
// Le vendeur le signale d'un toucher ; il revient tout seul à l'heure donnée par le serveur (20 min par défaut).
import type { Product } from '../types';

/** Ce geste ne sert qu'aux articles non comptés : un article compté passe en rupture de lui-même à 0. */
export const canSellOut = (p: Pick<Product, 'stock_tracked'>): boolean => p.stock_tracked === false;

/** Minutes restantes (arrondies au-dessus, 1 au moins) avant le retour automatique, ou null si l'article est là. */
export function soldOutLeft(p: Pick<Product, 'sold_out_until'>, now: number): number | null {
  const until = p.sold_out_until ? Date.parse(p.sold_out_until) : NaN;
  if (!Number.isFinite(until) || until <= now) return null;
  return Math.max(1, Math.ceil((until - now) / 60_000));
}

/** Badge de la tuile : « 12 min » (moins d'une heure), sinon « 1 h 05 ». */
export function soldOutBadge(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}
