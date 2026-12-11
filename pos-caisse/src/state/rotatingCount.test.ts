import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import { markRotatingDone, rotatingDone, rotatingQueue, rotatingText, type RotatingSuggestion } from './rotatingCount';

const product = (p: Partial<Product>): Product => ({
  id: 'p_1', code: 'IT0001', barcode: null, name: 'Article', name_ar: null, category_id: null, brand_id: null, price_ttc: 100,
  tva_rate: 0, unit: 'unit', image_url: null, stock: 0, stock_alert: 0, expiry_date: null, active: true, updated_at: '', ...p,
});
const s = (product_id: string, reason: RotatingSuggestion['reason']): RotatingSuggestion => ({ product_id, name: product_id, reason });

function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
}

describe('comptage tournant (0.22)', () => {
  it('file des articles dans l’ordre du serveur, sans ceux inconnus ou sans suivi de stock', () => {
    const products = [product({ id: 'a' }), product({ id: 'b', stock_tracked: false }), product({ id: 'c' })];
    expect(rotatingQueue([s('c', 'negative'), s('x', 'often_sold'), s('b', 'often_sold'), s('a', 'often_sold')], products).map((p) => p.id))
      .toEqual(['c', 'a']);
  });

  it('bandeau : nombre, raison et durée', () => {
    expect(rotatingText([s('a', 'out_of_stock'), s('b', 'often_sold'), s('c', 'often_sold'), s('d', 'often_sold')]))
      .toBe('Comptage du jour : 4 articles à recompter en rayon, dont 1 au stock sûrement faux (vendu hors stock ou négatif). Environ 2 min.');
    expect(rotatingText([s('a', 'long_ago'), s('b', 'long_ago')])).toMatch(/pas recomptés depuis longtemps/);
    expect(rotatingText([s('a', 'often_sold')])).toBe('Comptage du jour : 1 article à recompter en rayon, parmi les plus vendus, pas recomptés depuis 2 semaines. Environ 1 min.');
  });

  it('proposé une fois par session de caisse', () => {
    const storage = memoryStorage();
    expect(rotatingDone('cs_1', storage)).toBe(false);
    markRotatingDone('cs_1', storage);
    expect(rotatingDone('cs_1', storage)).toBe(true);
    expect(rotatingDone('cs_2', storage)).toBe(false);
  });
});
