import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import { cartReducer, emptyCart, type CartState } from './cart';
import { readReservations, reservedConflict, reservedMessage } from './reserved';

const product = (p: Partial<Product>): Product => ({
  id: 'p_1', code: 'IT0001', barcode: null, name: 'Nutella', name_ar: null, category_id: null, brand_id: null, price_ttc: 4000,
  tva_rate: 20, unit: 'unit', image_url: null, stock: 3, stock_alert: 0, expiry_date: null, active: true, updated_at: '', ...p,
});
const nutella = product({});
const reserved = new Map([['p_1', 2]]);

describe('pièces réservées en ligne (contrat 0.14)', () => {
  it('3 en rayon, 2 réservées : la première pièce passe, la deuxième demande confirmation', () => {
    let cart: CartState = emptyCart;
    expect(reservedConflict(cart, { type: 'add', product: nutella }, reserved)).toBeNull();
    cart = cartReducer(cart, { type: 'add', product: nutella });
    const c = reservedConflict(cart, { type: 'add', product: nutella }, reserved);
    expect(c).toMatchObject({ productId: 'p_1', reserved: 2, free: 1, quantity: 2 });
    expect(reservedMessage(c!)).toMatch(/2 pièces réservées.*vendre 1/);
  });

  it('quantité tapée au-delà des pièces libres ; une baisse ne demande rien', () => {
    const cart = cartReducer(emptyCart, { type: 'add', product: nutella });
    expect(reservedConflict(cart, { type: 'setQuantity', productId: 'p_1', quantity: 3 }, reserved)).not.toBeNull();
    expect(reservedConflict(cart, { type: 'setQuantity', productId: 'p_1', quantity: 1 }, reserved)).toBeNull();
  });

  it('une fois confirmé, la ligne ne redemande plus ; le drapeau part avec la vente', () => {
    let cart = cartReducer(emptyCart, { type: 'add', product: nutella, quantity: 2 });
    cart = cartReducer(cart, { type: 'markReserved', productId: 'p_1' });
    expect(cart.lines[0].sold_reserved).toBe(true);
    expect(reservedConflict(cart, { type: 'add', product: nutella }, reserved)).toBeNull();
  });

  it('les pièces de la précommande retirée ne comptent pas contre elle', () => {
    const cart: CartState = { ...emptyCart, pickup: { code: 'K7M2QX', customer: null, slot: null, warning: null, lines: [
      { product_id: 'p_1', quantity: 2, unit_price_ttc: 4000 }] } };
    expect(reservedConflict(cart, { type: 'add', product: nutella, quantity: 3 }, reserved)).toBeNull();
  });

  it('article sans suivi de stock ou sans réservation : rien à demander', () => {
    expect(reservedConflict(emptyCart, { type: 'add', product: { ...nutella, stock_tracked: false }, quantity: 9 }, reserved)).toBeNull();
    expect(reservedConflict(emptyCart, { type: 'add', product: nutella, quantity: 3 }, new Map())).toBeNull();
  });

  it('lecture de la réponse de l’API sans confiance', () => {
    expect([...readReservations({ items: [{ product_id: 'p_1', reserved: 2 }, { product_id: 'p_2', reserved: -1 },
      { product_id: 3, reserved: 1 }, { product_id: 'p_4', reserved: 1.5 }] })]).toEqual([['p_1', 2]]);
    expect(readReservations(null).size).toBe(0);
  });
});
