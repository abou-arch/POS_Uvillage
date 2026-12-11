import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import {
  addProduct, cannotReceive, MAX_RECEPTION_QUANTITY, receptionBody, receptionError, receptionSummary, removeLine, setQuantityText,
} from './reception';

const product = (p: Partial<Product>): Product => ({
  id: 'p_1', code: 'IT0001', barcode: null, name: 'Article', name_ar: null, category_id: null, brand_id: null, price_ttc: 100,
  tva_rate: 0, unit: 'unit', image_url: null, stock: 0, stock_alert: 0, expiry_date: null, active: true, updated_at: '', ...p,
});
const chips = product({ id: 'p_14', code: 'IT0014', name: 'CHEETOS' });
const olives = product({ id: 'p_20', code: 'IT0100', name: 'OLIVES NOIRES', unit: 'kg' });

describe('arrivage saisi à la caisse', () => {
  it('chaque scan ajoute une pièce ; un nouvel article arrive en tête', () => {
    let lines = addProduct([], chips);
    lines = addProduct(lines, chips);
    lines = addProduct(lines, olives, 2.5);
    expect(lines.map((l) => [l.product_id, l.text])).toEqual([['p_20', '2,5'], ['p_14', '2']]);
    expect(addProduct(lines, olives, 0.75)[0].text).toBe('3,25');
  });

  it('quantité tapée, ligne retirée', () => {
    let lines = addProduct([], chips);
    lines = setQuantityText(lines, 'p_14', '24');
    expect(lines[0].text).toBe('24');
    expect(removeLine(lines, 'p_14')).toEqual([]);
  });

  it('refuse une liste vide, une quantité illisible, des pièces non entières, une quantité aberrante', () => {
    expect(receptionError([])).toMatch(/au moins un article/);
    const one = (text: string, p = chips) => setQuantityText(addProduct([], p), p.id, text);
    expect(receptionError(one('abc'))).toMatch(/quantité invalide/);
    expect(receptionError(one('0'))).toMatch(/quantité invalide/);
    expect(receptionError(one('1,5'))).toMatch(/entier/);
    expect(receptionError(one(String(MAX_RECEPTION_QUANTITY + 1)))).toMatch(/au plus/);
    expect(receptionError(one('1,5', olives))).toBeNull();
    expect(receptionError(one('24'))).toBeNull();
  });

  it('article désactivé ou sans suivi de stock : pas reçu', () => {
    expect(cannotReceive(chips)).toBeNull();
    expect(cannotReceive({ ...chips, active: false })).toMatch(/désactivé/);
    expect(cannotReceive({ ...chips, stock_tracked: false })).toMatch(/suivi de stock/);
  });

  it('corps envoyé et récapitulatif', () => {
    const lines = setQuantityText(addProduct(addProduct([], chips), olives, 1.25), 'p_14', '24');
    expect(receptionBody('id-1', 'st_2', lines, '  Grossiste   Derb Omar ', ' ')).toEqual({
      id: 'id-1', store_id: 'st_2', supplier_name: 'Grossiste Derb Omar', note: null,
      lines: [{ product_id: 'p_20', quantity: 1.25 }, { product_id: 'p_14', quantity: 24 }],
    });
    expect(receptionSummary(lines)).toEqual({ articles: 2, pieces: 24, kg: 1.25 });
  });
  it('limite de quantité donnée par l’administrateur (stock.reception, max_quantity) : refusée au-delà', () => {
    const line = (text: string) => [{ product_id: 'p_1', code: 'IT1', name: 'PAIN', unit: 'unit' as const, text }];
    expect(receptionError(line('50'), 50)).toBeNull();
    expect(receptionError(line('51'), 50)).toBe('PAIN : 50 au plus pour vous ; au-delà, un responsable saisit l’arrivage');
    expect(receptionError(line('51'))).toBeNull();
  });
});
