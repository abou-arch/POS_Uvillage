// Retrait d'une précommande BreakLine : code reconnu, panier rempli au prix de la commande, vente marquée, stock affiché.
import { describe, expect, it } from 'vitest';
import { buildSale, soldOutOfStock } from '../lib/buildSale';
import { refreshFromCatalog } from './held';
import type { BreaklineOrder, Product } from '../types';
import { cartReducer, emptyCart, orderCode, pickupError, type CartAction, type CartState } from './cart';

const product = (id: string, price_ttc: number, stock = 7): Product => ({
  id, code: `IT${id}`, barcode: null, name: id.toUpperCase(), name_ar: null, category_id: null, brand_id: null,
  price_ttc, tva_rate: 0, unit: 'unit', image_url: null, stock, stock_alert: 5, expiry_date: null, active: true, updated_at: '',
});
const water = product('eau', 500);
const order = (code = 'K7M2QX', quantity = 3): BreaklineOrder => ({
  code, status: 'confirmed', customer: 'Awa Diop', slot: { date: '2030-01-06', start: '12:00', end: '12:30' }, total_ttc: 1350,
  warning: null, lines: [{ product: water, quantity, unit_price_ttc: 450 }],
});
const run = (...actions: CartAction[]): CartState => actions.reduce(cartReducer, emptyCart);
const sale = (cart: CartState) => buildSale({ allowOutOfStock: true,
  cart, storeId: 'st_2', registerId: 'reg_1', sessionId: 's1', cashierId: 'u_2',
  payments: [{ method: 'cash', amount: cart.lines.reduce((s, l) => s + l.quantity * l.unit_price_ttc, 0) }],
  amountReceived: cart.lines.reduce((s, l) => s + l.quantity * l.unit_price_ttc, 0),
  id: '0b8f8a4e-8a3c-4a5e-9d7b-2f1e6c3a9b10', lineIds: cart.lines.map((_, i) => `0b8f8a4e-8a3c-4a5e-9d7b-2f1e6c3a9b1${i + 1}`),
  counter: 1, now: new Date('2030-01-06T12:05:00Z'),
});

describe('code de retrait', () => {
  it('reconnaît un code BreakLine tapé en minuscules ou avec #', () => {
    expect(orderCode('k7m2qx')).toBe('K7M2QX');
    expect(orderCode(' #K7M2QX ')).toBe('K7M2QX');
  });
  it('refuse ce qui n’en est pas un (longueur, 0/O/1/I/L)', () => {
    for (const t of ['K7M2Q', 'K7M2QXX', 'K7M2Q0', 'KOM2QX', 'K1M2QX', 'pain', '6111234567895']) expect(orderCode(t)).toBeNull();
  });
});

describe('panier d’un retrait', () => {
  it('la commande entre au panier en un geste, au prix payé par le client', () => {
    const cart = run({ type: 'pickup', order: order() });
    expect(cart.lines).toEqual([expect.objectContaining({ product_id: 'eau', quantity: 3, unit_price_ttc: 450, stock: 10 })]);
    expect(cart.pickup?.code).toBe('K7M2QX');
    expect(cart.pickup?.lines).toEqual([{ product_id: 'eau', quantity: 3, unit_price_ttc: 450 }]);
  });
  it('une seconde commande, ou la même deux fois, est refusée', () => {
    const cart = run({ type: 'pickup', order: order() });
    expect(pickupError(cart, order('ABCDEF'))).toMatch(/déjà en cours/);
    expect(pickupError(cart, order())).toMatch(/déjà dans le panier/);
    expect(cartReducer(cart, { type: 'pickup', order: order('ABCDEF') })).toStrictEqual(cart);
  });
  it('annuler le retrait retire la commande et garde ce qui avait été ajouté à côté', () => {
    const bread = product('pain', 200);
    const cart = run({ type: 'add', product: bread }, { type: 'pickup', order: order() }, { type: 'cancelPickup' });
    expect(cart.lines.map((l) => l.product_id)).toEqual(['pain']);
    expect(cart.pickup).toBeNull();
  });
  it('la vente porte la commande ; vider le panier l’oublie', () => {
    const cart = run({ type: 'pickup', order: order() });
    expect(sale(cart).breakline_order).toEqual({ code: 'K7M2QX', lines: [{ product_id: 'eau', quantity: 3, unit_price_ttc: 450 }] });
    expect(run({ type: 'pickup', order: order() }, { type: 'clear' }).pickup).toBeNull();
    expect(sale(run({ type: 'add', product: water })).breakline_order).toBeUndefined();
  });
  it('reprise d’une vente en attente : le prix de la commande est gardé', () => {
    const cart = run({ type: 'pickup', order: order() });
    const { cart: resumed, changes } = refreshFromCatalog(cart, [water]);
    expect(resumed.lines[0].unit_price_ttc).toBe(450);
    expect(changes).toEqual([]);
  });
});

describe('stock affiché après un retrait', () => {
  it('seules les pièces prises en plus de la commande sortent du stock disponible', () => {
    const cart = run({ type: 'pickup', order: order() }, { type: 'setQuantity', productId: 'eau', quantity: 4 });
    expect(soldOutOfStock(sale(cart))).toEqual([{ product_id: 'eau', quantity: 1 }]);
    expect(soldOutOfStock(sale(run({ type: 'add', product: water })))).toEqual([{ product_id: 'eau', quantity: 1 }]);
  });
});

describe('livraison en chambre (0.12)', () => {
  it('les frais de livraison entrent dans les frais du ticket et en sortent si le retrait est annulé', () => {
    const delivered = { ...order(), delivery_fee_ttc: 500 };
    const cart = run({ type: 'pickup', order: delivered });
    expect(cart.otherCharges).toBe(500);
    expect(cart.pickup?.delivery_fee_ttc).toBe(500);
    expect(cartReducer(cart, { type: 'cancelPickup' }).otherCharges).toBe(0);
    expect(run({ type: 'pickup', order: order() }).otherCharges).toBe(0);
  });
});
