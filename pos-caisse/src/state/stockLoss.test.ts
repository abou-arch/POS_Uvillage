import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import { cannotLose, lossBody, lossConfirmText, lossDoneText, parseLoss, type StockLossResult } from './stockLoss';

const product = (p: Partial<Product>): Product => ({
  id: 'p_1', code: 'IT0001', barcode: null, name: 'Yaourt', name_ar: null, category_id: null, brand_id: null, price_ttc: 100,
  tva_rate: 0, unit: 'unit', image_url: null, stock: 10, stock_alert: 0, expiry_date: null, active: true, updated_at: '', ...p,
});
const result = (r: Partial<StockLossResult>): StockLossResult => ({
  id: 'l', product_id: 'p_1', name: 'Yaourt', unit: 'unit', quantity: 2, reason: 'expired', note: null, stock_before: 10, stock: 8,
  flagged: false, approved_by: null, status: 'created', ...r,
});

describe('perte à la caisse (0.20)', () => {
  it('quantité perdue : plus de 0, pièce entière, kg à 3 décimales, valeurs absurdes refusées', () => {
    expect(parseLoss(' 2 ', 'unit')).toEqual({ value: 2 });
    expect(parseLoss('0,450', 'kg')).toEqual({ value: 0.45 });
    expect(parseLoss('0', 'unit')).toEqual({ error: 'Quantité supérieure à 0 attendue' });
    expect(parseLoss('1,5', 'unit')).toEqual({ error: 'Nombre de pièces entier attendu' });
    expect(parseLoss('-1', 'unit')).toEqual({ error: 'Quantité invalide' });
    expect(parseLoss('5000', 'unit')).toHaveProperty('error');
    expect(parseLoss('', 'kg')).toEqual({ error: 'Tapez le poids perdu, en kg' });
  });

  it('confirmation : plus que le stock affiché, ou plus de 20 pièces (10 kg) d’un coup', () => {
    expect(lossConfirmText(product({ stock: 10 }), 2)).toBeNull();
    expect(lossConfirmText(product({ stock: 3 }), 5)).toMatch(/plus que le stock enregistré \(3\)/);
    expect(lossConfirmText(product({ stock: -2 }), 1)).toMatch(/\(0\)/);
    expect(lossConfirmText(product({ stock: 100 }), 21)).toMatch(/21 de Yaourt d’un coup/);
    expect(lossConfirmText(product({ stock: 50, unit: 'kg' }), 9.5)).toBeNull();
  });

  it('article sans suivi de stock ou désactivé : refusé avec la raison', () => {
    expect(cannotLose(product({ stock_tracked: false }))).toMatch(/pas de suivi de stock/);
    expect(cannotLose(product({ active: false }))).toMatch(/désactivé/);
    expect(cannotLose(product({}))).toBeNull();
  });

  it('corps envoyé et phrase après l’enregistrement', () => {
    expect(lossBody('l', 'st_1', 'p_1', 2, 'other', '  rat ', null, true)).toEqual({
      id: 'l', store_id: 'st_1', product_id: 'p_1', quantity: 2, reason: 'other', note: 'rat', approved_by: null, confirmed: true,
    });
    expect(lossBody('l', 'st_1', 'p_1', 2, 'broken', ' ', 'u_1', false).note).toBeNull();
    expect(lossDoneText(result({}))).toBe('Yaourt : 2 sortis du stock (périmé), il en reste 8.');
    expect(lossDoneText(result({ quantity: 1, stock: -2, flagged: true, reason: 'stolen' })))
      .toBe('Yaourt : 1 sorti du stock (volé ou disparu), il en reste -2. Le responsable vérifiera cette perte.');
    expect(lossDoneText(result({ status: 'duplicate' }))).toMatch(/déjà enregistrée/);
  });
});
