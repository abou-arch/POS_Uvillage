import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import { cannotCount, countBody, countDoneText, parseCount, soldBeyondStock, type StockCountResult } from './stockCount';

const product = (p: Partial<Product>): Product => ({
  id: 'p_1', code: 'IT0001', barcode: null, name: 'Article', name_ar: null, category_id: null, brand_id: null, price_ttc: 100,
  tva_rate: 0, unit: 'unit', image_url: null, stock: 0, stock_alert: 0, expiry_date: null, active: true, updated_at: '', ...p,
});
const result = (r: Partial<StockCountResult>): StockCountResult => ({
  id: 'c', product_id: 'p_1', name: 'CHEETOS', unit: 'unit', counted: 13, expected: 20, delta: -7, stock: 13, recounted: true,
  flagged: false, resolved_out_of_stock: 0, status: 'created', ...r,
});

describe('comptage à l’aveugle (0.19)', () => {
  it('quantité comptée : 0 permis (rayon vide), pièce entière, kg à 3 décimales, valeurs absurdes refusées', () => {
    expect(parseCount('0', 'unit')).toEqual({ value: 0 });
    expect(parseCount(' 12 ', 'unit')).toEqual({ value: 12 });
    expect(parseCount('1,250', 'kg')).toEqual({ value: 1.25 });
    expect(parseCount('1,5', 'unit')).toEqual({ error: 'Nombre de pièces entier attendu' });
    expect(parseCount('', 'unit')).toHaveProperty('error');
    expect(parseCount('-3', 'unit')).toHaveProperty('error');
    expect(parseCount('1.2345', 'kg')).toHaveProperty('error');
    expect(parseCount('200000', 'unit')).toHaveProperty('error');
  });

  it('articles désactivés ou sans suivi de stock : pas de comptage', () => {
    expect(cannotCount(product({}))).toBeNull();
    expect(cannotCount(product({ active: false }))).toMatch(/désactivé/);
    expect(cannotCount(product({ stock_tracked: false }))).toMatch(/suivi de stock/);
  });

  it('corps envoyé : le premier comptage accompagne le second', () => {
    expect(countBody('id', 'st_1', 'p_1', 13, 13, null)).toEqual({
      id: 'id', store_id: 'st_1', product_id: 'p_1', counted: 13, previous_count: 13, approved_by: null,
    });
  });

  it('après l’enregistrement : l’écart est enfin montré, avec ce qui suit', () => {
    expect(countDoneText(result({ flagged: true }))).toBe(
      'CHEETOS : stock mis à 13 (il en était enregistré 20, écart −7). Le responsable vérifiera cet écart.');
    expect(countDoneText(result({ counted: 20, delta: 0, expected: 20 }))).toBe('CHEETOS : 20, le stock enregistré était juste.');
    expect(countDoneText(result({ counted: 0, expected: -2, delta: 2, resolved_out_of_stock: 2 })))
      .toBe('CHEETOS : stock mis à 0 (il en était enregistré -2, écart +2). 2 ventes hors stock régularisées.');
    expect(countDoneText(result({ status: 'duplicate' }))).toMatch(/déjà enregistré/);
  });

  it('articles vendus au-delà du stock : une fois chacun, sans les articles sans suivi', () => {
    const chips = product({ id: 'a', name: 'CHEETOS' });
    const pain = product({ id: 'b', name: 'PAIN', stock_tracked: false });
    const eau = product({ id: 'c', name: 'EAU' });
    const lines = [
      { product_id: 'a', quantity: 3, stock: 1 }, { product_id: 'a', quantity: 2, stock: 1 },
      { product_id: 'b', quantity: 5, stock: 0 }, { product_id: 'c', quantity: 1, stock: 4 },
    ];
    expect(soldBeyondStock(lines, [chips, pain, eau])).toEqual([chips]);
  });
});
