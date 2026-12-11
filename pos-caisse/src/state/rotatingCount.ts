// Comptage tournant (contrat 0.22, GET /api/stock-counts/suggestions) : à l'ouverture, la caisse propose quelques
// articles à recompter (« Recompter », à l'aveugle). Proposé une fois par session de caisse ; « Plus tard » le range
// jusqu'à la session suivante. Fonctions pures (le stockage est passé en paramètre) : tout est testé.
import { browserStorage, readJson, writeJson } from '../lib/storage';
import type { Product } from '../types';

export type RotatingReason = 'out_of_stock' | 'negative' | 'often_sold' | 'long_ago';
export interface RotatingSuggestion { product_id: string; name: string; reason: RotatingReason }

const key = (sessionId: string) => `pos.rotatingCount.${sessionId}`;

/** Déjà proposé (fait ou remis à plus tard) dans cette session de caisse ? */
export const rotatingDone = (sessionId: string, storage = browserStorage()) => readJson(key(sessionId), storage) === true;
export const markRotatingDone = (sessionId: string, storage = browserStorage()) => { writeJson(key(sessionId), true, storage); };

/** Articles de la caisse à recompter, dans l'ordre proposé ; ceux inconnus du poste ou sans suivi de stock sont écartés. */
export function rotatingQueue(items: RotatingSuggestion[], products: Product[]): Product[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  return items.map((i) => byId.get(i.product_id)).filter((p): p is Product => !!p && p.active && p.stock_tracked !== false);
}

/** Texte du bandeau d'ouverture. */
export function rotatingText(items: RotatingSuggestion[]): string {
  const n = items.length;
  const urgent = items.filter((i) => i.reason === 'out_of_stock' || i.reason === 'negative').length;
  const why = urgent > 0
    ? `${urgent === 1 ? 'dont 1 au stock sûrement faux' : `dont ${urgent} au stock sûrement faux`} (vendu hors stock ou négatif)`
    : items.some((i) => i.reason === 'often_sold') ? 'parmi les plus vendus, pas recomptés depuis 2 semaines'
      : 'pas recomptés depuis longtemps';
  return `Comptage du jour : ${n} article${n > 1 ? 's' : ''} à recompter en rayon, ${why}. Environ ${Math.max(1, Math.round(n / 2))} min.`;
}
