// Comptage à l'aveugle d'un article, « Recompter » (contrat 0.19, POST /api/stock-counts).
//
// Le caissier compte ce qu'il voit en rayon sans voir le stock enregistré : la fenêtre ne l'affiche jamais avant
// l'enregistrement. Si le comptage s'écarte beaucoup du stock enregistré, le serveur demande un second comptage
// (409 RECOUNT_NEEDED) sans dire de combien ; le second est envoyé avec le premier (previous_count), et deux comptages
// identiques sont enregistrés. En ligne seulement.
import type { Product, Unit } from '../types';
import { formatQuantity } from '../lib/units';

/** Quantité comptée au plus (pièces ou kg), comme le serveur : au-delà, faute de frappe probable. */
export const MAX_COUNTED = 100_000;

export interface StockCountBody {
  id: string;
  store_id: string;
  product_id: string;
  counted: number;
  previous_count: number | null;
  approved_by: string | null;
}

export interface StockCountResult {
  id: string;
  product_id: string;
  name: string;
  unit: Unit;
  counted: number;
  expected: number;
  delta: number;
  stock: number;
  recounted: boolean;
  flagged: boolean;
  resolved_out_of_stock: number;
  status: 'created' | 'duplicate';
}

/** Pourquoi l'article ne se compte pas ici, ou null. */
export function cannotCount(p: Product): string | null {
  if (!p.active) return `${p.name} est désactivé`;
  if (p.stock_tracked === false) return `${p.name} n’a pas de suivi de stock : rien à compter`;
  return null;
}

/** « 12 », « 0 », « 1,250 » → quantité comptée (0 permis : rayon vide), ou un message. */
export function parseCount(text: string, unit: Unit): { value: number } | { error: string } {
  const t = text.trim().replace(',', '.');
  if (t === '') return { error: unit === 'kg' ? 'Tapez le poids compté, en kg' : 'Tapez le nombre de pièces comptées (0 si le rayon est vide)' };
  if (!/^\d+(\.\d{0,3})?$/.test(t)) return { error: 'Quantité invalide' };
  const value = Math.round(Number(t) * 1000) / 1000;
  if (unit === 'unit' && !Number.isInteger(value)) return { error: 'Nombre de pièces entier attendu' };
  if (value > MAX_COUNTED) return { error: `${MAX_COUNTED} au plus : vérifiez la quantité` };
  return { value };
}

export function countBody(id: string, storeId: string, productId: string, counted: number, previous: number | null,
  approvedBy: string | null): StockCountBody {
  return { id, store_id: storeId, product_id: productId, counted, previous_count: previous, approved_by: approvedBy };
}

/** Ce que la fenêtre dit quand le serveur demande un second comptage. `first` : c'était le premier. */
export function recountText(first: boolean): string {
  return first
    ? 'Ce chiffre s’écarte du stock enregistré. Recomptez l’article en entier, sans repartir du premier chiffre, puis tapez le résultat.'
    : 'Les deux comptages ne concordent pas. Recomptez une dernière fois, calmement : deux comptages identiques sont enregistrés.';
}

/** Phrase après l'enregistrement : le stock, l'écart (révélé seulement maintenant), et ce qui suit. */
export function countDoneText(r: StockCountResult): string {
  const q = (n: number) => formatQuantity(n, r.unit);
  if (r.status === 'duplicate') return `Comptage de ${r.name} déjà enregistré : rien n’a été compté deux fois.`;
  const parts = [r.delta === 0
    ? `${r.name} : ${q(r.counted)}, le stock enregistré était juste.`
    : `${r.name} : stock mis à ${q(r.counted)} (il en était enregistré ${q(r.expected)}, écart ${r.delta > 0 ? '+' : '−'}${q(Math.abs(r.delta))}).`];
  if (r.resolved_out_of_stock > 0) {
    parts.push(`${r.resolved_out_of_stock} vente${r.resolved_out_of_stock > 1 ? 's' : ''} hors stock régularisée${r.resolved_out_of_stock > 1 ? 's' : ''}.`);
  }
  if (r.flagged) parts.push('Le responsable vérifiera cet écart.');
  return parts.join(' ');
}

/**
 * Articles vendus au-delà du stock dans le panier encaissé : à recompter tout de suite (le stock affiché est négatif ou
 * faux). Sans doublon, articles sans suivi de stock exclus.
 */
export function soldBeyondStock(lines: { product_id: string; quantity: number; stock: number }[], products: Product[]): Product[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  const out: Product[] = [];
  for (const l of lines) {
    const p = byId.get(l.product_id);
    if (!p || p.stock_tracked === false || l.quantity <= l.stock || out.includes(p)) continue;
    out.push(p);
  }
  return out;
}
