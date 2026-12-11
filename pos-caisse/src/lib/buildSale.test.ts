import { describe, expect, it } from 'vitest';
import { emptyCart, type CartState } from '../state/cart';
import type { CartLine, Customer, Payment, Product } from '../types';
import { buildSale, decrementStock, ticketNumber, type SaleInput } from './buildSale';

const pain: CartLine = { product_id: 'p_1', name: 'PAIN NORMAL', unit: 'unit', quantity: 2, unit_price_ttc: 150, discount: 0, tva_rate: 0, stock: 60 };
const thon: CartLine = { product_id: 'p_9', name: 'THON ISABEL TOMATE', unit: 'unit', quantity: 1, unit_price_ttc: 1000, discount: 0, tva_rate: 20, stock: 20 };
const ahmed: Customer = { id: 'c_1', name: 'Ahmed', phone: '+212600000001', matricule: '2023001542' };
const cash = (amount: number): Payment => ({ method: 'cash', amount });
const LINE_IDS = ['5d2e8f1a-7b3c-4e9d-8a6f-1c2b3d4e5f60', 'a3c5e7f9-1b2d-4f6a-8c0e-2d4f6a8c0e1b', 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f'];

function input(cart: Partial<CartState>, payments: Payment[], amountReceived: number): SaleInput {
  return {
    cart: { ...emptyCart, ...cart }, storeId: 'st_2', registerId: 'reg_3', sessionId: '3b9d6c1e-8f2a-4d5b-9c7e-1a2b3c4d5e6f', cashierId: 'u_2', payments, amountReceived, allowOutOfStock: true,
    id: '0f8b7c2e-5c1d-4c6e-9a4b-2f1e3d4c5b6a', lineIds: (cart.lines ?? []).map((_, i) => LINE_IDS[i]), counter: 7, now: new Date('2026-10-05T14:32:10.123Z'),
  };
}

describe('construction de la vente (§5 du contrat)', () => {
  it('vente en espèces avec TVA mixte 0 % et 20 %', () => {
    const sale = buildSale(input({ lines: [pain, thon] }, [cash(1300)], 2000));
    expect(sale).toMatchObject({
      id: '0f8b7c2e-5c1d-4c6e-9a4b-2f1e3d4c5b6a', number: 'ST2-REG3-000007', store_id: 'st_2', register_id: 'reg_3',
      session_id: '3b9d6c1e-8f2a-4d5b-9c7e-1a2b3c4d5e6f', cashier_id: 'u_2', customer_id: null, created_at: '2026-10-05T14:32:10Z', other_charges: 0, global_discount: 0,
      totals: { ht: 1133, tva: 167, ttc: 1300 }, payments: [cash(1300)], amount_received: 2000, change_given: 700,
      send_sms: false, status: 'completed',
    });
    expect(sale.lines).toEqual([
      { id: LINE_IDS[0], product_id: 'p_1', name: 'PAIN NORMAL', unit: 'unit', quantity: 2, unit_price_ttc: 150, discount: 0, tva_rate: 0, total_ht: 300, total_tva: 0, total_ttc: 300 },
      { id: LINE_IDS[1], product_id: 'p_9', name: 'THON ISABEL TOMATE', unit: 'unit', quantity: 1, unit_price_ttc: 1000, discount: 0, tva_rate: 20, total_ht: 833, total_tva: 167, total_ttc: 1000 },
    ]);
    expect(sale.lines[0]).not.toHaveProperty('stock');
  });
  it('chaque ligne a son propre id, même pour le même article (contrat 0.5)', () => {
    const sale = buildSale(input({ lines: [pain, { ...pain, discount: 50 }] }, [cash(550)], 550));
    expect(sale.lines.map((l) => l.id)).toEqual([LINE_IDS[0], LINE_IDS[1]]);
    expect(() => buildSale({ ...input({ lines: [pain, thon] }, [cash(1300)], 1300), lineIds: [LINE_IDS[0]] })).toThrow('Identifiants de lignes');
    expect(() => buildSale({ ...input({ lines: [pain, thon] }, [cash(1300)], 1300), lineIds: [LINE_IDS[0], LINE_IDS[0]] }))
      .toThrow('Identifiants de lignes');
  });
  it('remise de ligne', () => {
    const sale = buildSale(input({ lines: [{ ...thon, discount: 100 }] }, [cash(900)], 900));
    expect(sale.lines[0]).toMatchObject({ discount: 100, total_ht: 750, total_tva: 150, total_ttc: 900 });
    expect(sale.totals).toEqual({ ht: 750, tva: 150, ttc: 900 });
  });
  it('autres charges et remise globale réparties sur les taux', () => {
    const sale = buildSale(input({ lines: [pain, thon], otherCharges: 200, globalDiscount: 50 }, [cash(1450)], 1450));
    // +150 réparti au prorata (1000 / 300) : 115 sur le 20 %, 35 sur le 0 %.
    expect(sale).toMatchObject({ other_charges: 200, global_discount: 50, totals: { ht: 1264, tva: 186, ttc: 1450 } });
    expect(sale.totals.ht + sale.totals.tva).toBe(sale.totals.ttc);
  });
  it('paiement mixte : espèces + carte + crédit pour un client', () => {
    const payments: Payment[] = [cash(300), { method: 'card', amount: 500 }, { method: 'credit', amount: 500 }];
    const sale = buildSale(input({ lines: [pain, thon], customer: ahmed, sendSms: true }, payments, 300));
    expect(sale).toMatchObject({ customer_id: 'c_1', payments, amount_received: 300, change_given: 0, send_sms: true });
  });
  it('paiement par carte seule : aucune espèce reçue', () => {
    const sale = buildSale(input({ lines: [thon] }, [{ method: 'card', amount: 1000 }], 0));
    expect(sale).toMatchObject({ amount_received: 0, change_given: 0 });
  });
  it('refuse une vente qui ne respecte pas le contrat', () => {
    expect(() => buildSale(input({ lines: [] }, [cash(0)], 0))).toThrow('Le panier est vide.');
    expect(() => buildSale(input({ lines: [thon] }, [cash(1000)], 500))).toThrow(/Il manque/);
    expect(() => buildSale(input({ lines: [thon] }, [cash(800)], 800))).toThrow(/Reste à payer/);
    expect(() => buildSale(input({ lines: [thon] }, [{ method: 'credit', amount: 1000 }], 0))).toThrow(/demande un client/);
  });
  it('article au poids : unité et poids recopiés sur la ligne ; quantité contraire à l’unité refusée (contrat 0.7)', () => {
    const olives: CartLine = { product_id: 'p_20', name: 'OLIVES NOIRES', unit: 'kg', quantity: 0.75, unit_price_ttc: 2500, discount: 0, tva_rate: 0, stock: 40 };
    const sale = buildSale(input({ lines: [olives] }, [cash(1875)], 1875));
    expect(sale.lines[0]).toMatchObject({ unit: 'kg', quantity: 0.75, unit_price_ttc: 2500, total_ttc: 1875 });
    expect(() => buildSale(input({ lines: [{ ...pain, quantity: 1.5 }] }, [cash(225)], 225)))
      .toThrow('PAIN NORMAL : Article vendu à la pièce : quantité entière (pas de 1,5).');
  });
  it('refuse une vente hors session de caisse (§9)', () => {
    expect(() => buildSale({ ...input({ lines: [thon] }, [cash(1000)], 1000), sessionId: '' })).toThrow('Aucune session de caisse ouverte.');
  });
  it('remise au-delà du plafond autorisée par un responsable : approved_by (§11, contrat 0.6)', () => {
    const remise = { ...thon, discount: 300 }; // 30 %
    expect(buildSale(input({ lines: [remise] }, [cash(700)], 700)).approved_by).toBeNull();
    expect(buildSale({ ...input({ lines: [remise] }, [cash(700)], 700), approvedBy: 'u_3' }).approved_by).toBe('u_3');
  });
});

describe('numéro de ticket', () => {
  it('suit le format magasin-caisse-compteur sur 6 chiffres', () => {
    expect(ticketNumber('st_1', 'reg_1', 123)).toBe('ST1-REG1-000123');
    expect(ticketNumber('st_2', 'reg_3', 1)).toBe('ST2-REG3-000001');
  });
});

describe('stock après la vente', () => {
  it('retire les quantités vendues, articles au poids compris', () => {
    const products = [{ id: 'p_1', stock: 60 }, { id: 'p_5', stock: 1.5 }, { id: 'p_9', stock: 20 }] as Product[];
    const after = decrementStock(products, [{ product_id: 'p_1', quantity: 2 }, { product_id: 'p_5', quantity: 0.3 }]);
    expect(after.map((p) => p.stock)).toEqual([58, 1.2, 20]);
    expect(after[2]).toBe(products[2]);
  });
});

describe('vente hors stock (contrat 0.11)', () => {
  const short: CartLine = { ...thon, quantity: 3, stock: 1 };
  it('réglage activé : la ligne au-delà du stock est marquée sold_without_stock, les autres non', () => {
    const sale = buildSale(input({ lines: [pain, short] }, [cash(3300)], 3300));
    expect(sale.lines[0]).not.toHaveProperty('sold_without_stock');
    expect(sale.lines[1].sold_without_stock).toBe(true);
  });
  it('réglage désactivé : vente refusée avant tout enregistrement (panier repris de la liste d’attente)', () => {
    expect(() => buildSale({ ...input({ lines: [pain, short] }, [cash(3300)], 3300), allowOutOfStock: false }))
      .toThrow('THON ISABEL TOMATE : Stock insuffisant : 1 restant.');
    expect(buildSale({ ...input({ lines: [pain] }, [cash(300)], 300), allowOutOfStock: false }).lines).toHaveLength(1);
  });
});

describe('ligne au kg (beta)', () => {
  const tomates: CartLine = { product_id: 'p_30', name: 'TOMATES', unit: 'kg', quantity: 0.333, unit_price_ttc: 799, discount: 0, tva_rate: 0, stock: 10 };
  it('0,333 kg × 7,99 DH/kg = 2,66 DH (arrondi au centime) ; 1,250 kg × 8,00 DH/kg = 10,00 DH', () => {
    const sale = buildSale(input({ lines: [tomates, { ...tomates, product_id: 'p_31', name: 'OIGNONS', quantity: 1.25, unit_price_ttc: 800 }] }, [cash(1266)], 1266));
    expect(sale.lines.map((l) => [l.unit, l.quantity, l.total_ttc])).toEqual([['kg', 0.333, 266], ['kg', 1.25, 1000]]);
    expect(sale.totals.ttc).toBe(1266);
  });
  it('stock décompté au gramme près', () => {
    const p = { id: 'p_30', code: 'LEG1', barcode: null, name: 'TOMATES', name_ar: null, category_id: null, brand_id: null, price_ttc: 799,
      tva_rate: 0, unit: 'kg' as const, image_url: null, stock: 10.5, stock_alert: 1, expiry_date: null, active: true, updated_at: '' };
    expect(decrementStock([p], [{ product_id: 'p_30', quantity: 0.333 }, { product_id: 'p_30', quantity: 1.25 }])[0].stock).toBe(8.917);
  });
});

describe('arrondi des espèces au ½ DH (0.26)', () => {
  // 0,333 kg × 7,99 DH/kg = 2,66 DH : 2,50 DH en espèces (écart −0,16).
  const vrac: CartLine = { product_id: 'p_30', name: 'LENTILLES', unit: 'kg', quantity: 0.333, unit_price_ttc: 799, discount: 0, tva_rate: 0, stock: 10 };
  const rule = { step: 50, tie: 'customer' as const };
  it('payé en espèces : écart gardé dans la vente, TTC inchangé', () => {
    const sale = buildSale({ ...input({ lines: [vrac] }, [cash(250)], 500), rounding: rule });
    expect(sale.totals.ttc).toBe(266);
    expect(sale).toMatchObject({ rounding: -16, payments: [cash(250)], amount_received: 500, change_given: 250 });
  });
  it('carte : au centime, pas d’arrondi ; règle absente ou désactivée : comme avant', () => {
    expect(buildSale({ ...input({ lines: [vrac] }, [{ method: 'card', amount: 266 }], 0), rounding: rule }).rounding).toBeUndefined();
    expect(buildSale(input({ lines: [vrac] }, [cash(266)], 266)).rounding).toBeUndefined();
    expect(() => buildSale(input({ lines: [vrac] }, [cash(250)], 250))).toThrow(/Reste à payer/);
    expect(() => buildSale({ ...input({ lines: [vrac] }, [cash(266)], 266), rounding: rule })).toThrow(/Trop perçu/);
  });
  it('paiement mixte : seule la part en espèces s’arrondit', () => {
    const sale = buildSale({ ...input({ lines: [vrac, thon] }, [{ method: 'card', amount: 1000 }, cash(250)], 250), rounding: rule });
    expect(sale.rounding).toBe(-16);
  });
});

