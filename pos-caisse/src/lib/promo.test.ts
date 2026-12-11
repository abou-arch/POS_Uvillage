import { describe, expect, it } from 'vitest';
import { cartReducer, emptyCart, type CartAction, type CartState } from '../state/cart';
import type { Customer, Product } from '../types';
import { promoActive, promoPercent, salePrice } from './promo';

const product = (promo: Partial<Product> = {}): Product => ({
  id: 'p1', code: 'p1', barcode: null, name: 'Café', name_ar: null, category_id: null, brand_id: null,
  price_ttc: 1000, tva_rate: 0, unit: 'unit', image_url: null, stock: 50, stock_alert: 5, expiry_date: null, active: true, updated_at: '',
  ...promo,
});
const run = (...actions: CartAction[]): CartState => actions.reduce(cartReducer, emptyCart);
const now = new Date('2026-12-11T12:00:00Z');

describe('promotions (contrat 0.17)', () => {
  it('active entre ses dates, sous le prix normal seulement', () => {
    expect(promoActive(product({ promo_price: 800 }), now)).toBe(true);
    expect(promoActive(product({ promo_price: 800, promo_start: '2026-12-12T00:00:00Z' }), now)).toBe(false);
    expect(promoActive(product({ promo_price: 800, promo_end: '2026-12-11T11:00:00Z' }), now)).toBe(false);
    expect(promoActive(product({ promo_price: 1000 }), now)).toBe(false);
    expect(promoActive(product(), now)).toBe(false); // serveur plus ancien : pas de champ
    expect(salePrice(product({ promo_price: 800 }), now)).toBe(800);
    expect(promoPercent(product({ promo_price: 800 }))).toBe(20);
  });

  it('ajouté au panier au prix promo, prix normal gardé pour le ticket', () => {
    const line = run({ type: 'add', product: product({ promo_price: 800 }) }).lines[0];
    expect(line.unit_price_ttc).toBe(800);
    expect(line.regular_price).toBe(1000);
    expect(run({ type: 'add', product: product() }).lines[0].regular_price).toBeUndefined();
  });

  it('client spécial : remise et promotion ne s’additionnent pas, le meilleur prix des deux', () => {
    const client = (discount_percent: number): Customer => ({ id: 'c1', name: 'A', phone: null, matricule: null, discount_percent });
    // Promo -20 %, client -10 % : la promo seule (pas de remise en plus).
    expect(run({ type: 'setCustomer', customer: client(10) }, { type: 'add', product: product({ promo_price: 800 }) }).globalDiscount).toBe(0);
    // Promo -20 %, client -30 % : le client paie 7,00 DH, soit 1,00 DH de remise sur le prix promo.
    expect(run({ type: 'setCustomer', customer: client(30) }, { type: 'add', product: product({ promo_price: 800 }) }).globalDiscount).toBe(100);
    // Sans promotion : son pourcentage, comme avant.
    expect(run({ type: 'setCustomer', customer: client(30) }, { type: 'add', product: product() }).globalDiscount).toBe(300);
  });
});
