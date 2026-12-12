import { describe, expect, it } from 'vitest';
import { changeBreakdown, moneyName, smallestCoin } from './change';

const short = (amount: number, smallest?: number) => {
  const { parts, rest } = changeBreakdown(amount, smallest);
  return { parts: parts.map((p) => `${p.count}×${p.value / 100}`), rest };
};

describe('rendu de monnaie en billets et pièces', () => {
  it('le moins de pièces possible, du plus grand au plus petit', () => {
    expect(short(2750)).toEqual({ parts: ['1×20', '1×5', '1×2', '1×0.5'], rest: 0 });
    expect(short(47000)).toEqual({ parts: ['2×200', '1×50', '1×20'], rest: 0 });
    expect(short(1850)).toEqual({ parts: ['1×10', '1×5', '1×2', '1×1', '1×0.5'], rest: 0 });
    expect(short(400)).toEqual({ parts: ['2×2'], rest: 0 });
  });
  it('rien à rendre ou montant invalide', () => {
    expect(short(0)).toEqual({ parts: [], rest: 0 });
    expect(short(-50)).toEqual({ parts: [], rest: 0 });
    expect(short(12.5)).toEqual({ parts: [], rest: 0 });
  });
  it('sans arrondi : les centimes qu’aucune pièce ne rend restent à part', () => {
    expect(short(273)).toEqual({ parts: ['1×2', '1×0.5'], rest: 23 });
    expect(short(273, 10)).toEqual({ parts: ['1×2', '1×0.5', '1×0.2'], rest: 3 });
  });
  it('plus petite pièce selon le pas d’arrondi', () => {
    expect(smallestCoin(50)).toBe(50);
    expect(smallestCoin(100)).toBe(50);
    expect(smallestCoin(10)).toBe(10);
    expect(smallestCoin(0)).toBe(10);
  });
  it('nom lu à voix haute', () => {
    expect([20000, 2000, 1000, 50, 20].map(moneyName)).toEqual(['billet de 200 DH', 'billet de 20 DH', 'pièce de 10 DH', 'pièce de ½ DH', 'pièce de 0,2 DH']);
  });
});
