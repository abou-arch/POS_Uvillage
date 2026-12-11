// Promotions (contrat 0.17) : posées au back-office ou sur BreakLine. Le prix promo s'applique en caisse entre ses dates.
import type { Product } from '../types';

type PromoFields = Pick<Product, 'price_ttc' | 'promo_price' | 'promo_start' | 'promo_end'>;

/** Promotion en cours à l'instant `at` : prix promo sous le prix normal, entre ses dates (vides : sans limite). */
export function promoActive(p: PromoFields, at: Date = new Date()): boolean {
  const promo = p.promo_price;
  if (typeof promo !== 'number' || !Number.isInteger(promo) || promo <= 0 || promo >= p.price_ttc) return false;
  const t = at.getTime();
  return (!p.promo_start || Date.parse(p.promo_start) <= t) && (!p.promo_end || t < Date.parse(p.promo_end));
}

/** Prix de vente à l'instant `at` : le prix promo pendant la promotion, sinon le prix normal. */
export const salePrice = (p: PromoFields, at: Date = new Date()): number =>
  (promoActive(p, at) ? (p.promo_price as number) : p.price_ttc);

/** Réduction affichée, en % arrondi (« -20 % »). */
export const promoPercent = (p: PromoFields): number =>
  Math.round((1 - (p.promo_price as number) / p.price_ttc) * 100);
