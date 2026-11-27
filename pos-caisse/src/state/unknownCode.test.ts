import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import { attachCandidates, hasProductsWithoutBarcode, matchCategory, MAX_ATTACH_RESULTS, scannedCode } from './unknownCode';

const product = (p: Partial<Product>): Product => ({
  id: p.code ?? 'x', code: 'IT0001', barcode: null, name: 'Article', name_ar: null, category_id: null, brand_id: null, price_ttc: 100,
  tva_rate: 0, unit: 'unit', image_url: null, stock: 0, stock_alert: 0, expiry_date: null, active: true, updated_at: '', ...p,
});

describe('code scanné inconnu', () => {
  it('reconnaît un code (EAN valide, QR code, code maison), pas un nom tapé ni un EAN mal lu', () => {
    expect(scannedCode(' 3017620422003 ')).toBe('3017620422003');
    expect(scannedCode('UV-CAFE-001')).toBe('UV-CAFE-001');
    for (const notCode of ['pain', 'lait 1l', '12', '3017620422004', '']) expect(scannedCode(notCode)).toBeNull();
  });

  it('articles à associer : par nom (sans accents) ou code IT, sans code-barres en premier, 20 au plus', () => {
    const list = [
      product({ code: 'IT0003', name: 'Pain complet', barcode: '6111234567895' }),
      product({ code: 'IT0002', name: 'Pain de mie' }),
      product({ code: 'IT0001', name: 'Pâté', active: false }),
      product({ code: 'IT0004', name: 'Lait' }),
    ];
    expect(attachCandidates(list, 'pain').map((p) => p.code)).toEqual(['IT0002', 'IT0003']);
    expect(attachCandidates(list, 'it0004').map((p) => p.name)).toEqual(['Lait']);
    expect(attachCandidates(list, 'pate')).toEqual([]); // inactif
    const many = Array.from({ length: 30 }, (_, i) => product({ code: `IT${100 + i}`, name: `Biscuit ${i}` }));
    expect(attachCandidates(many, 'biscuit')).toHaveLength(MAX_ATTACH_RESULTS);
    expect(hasProductsWithoutBarcode(list)).toBe(true);
    expect(hasProductsWithoutBarcode([list[0]])).toBe(false);
  });

  it('catégorie proposée : même nom sans accents ni casse, sinon l’un contient l’autre', () => {
    const cats = [{ id: 'c1', name: 'Épicerie sucrée', name_ar: null }, { id: 'c2', name: 'Boissons', name_ar: null }];
    expect(matchCategory(cats, 'epicerie SUCREE')).toBe('c1');
    expect(matchCategory(cats, 'Boissons gazeuses')).toBe('c2');
    expect(matchCategory(cats, 'Fromages')).toBeNull();
    expect(matchCategory(cats, null)).toBeNull();
  });
});
