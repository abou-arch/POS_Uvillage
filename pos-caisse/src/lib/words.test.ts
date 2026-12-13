import { describe, expect, it } from 'vitest';
import { gapWords, trendWords } from './words';

describe('chiffres en mots', () => {
  it('évolution : multiplication, fois moins, pourcentage modéré, pareil, nouveau', () => {
    expect(trendWords(2334, 100)?.text).toBe('×23');
    expect(trendWords(300, 100)?.text).toBe('×3');
    expect(trendWords(25, 100)?.text).toBe('4 fois moins');
    expect(trendWords(120, 100)).toEqual({ tone: 'up', text: '+20 %' });
    expect(trendWords(80, 100)).toEqual({ tone: 'down', text: '−20 %' });
    expect(trendWords(101, 100)?.text).toBe('Pareil');
    expect(trendWords(50, 0)?.text).toBe('Nouveau');
    expect(trendWords(0, 50)?.text).toBe('Aucun');
    expect(trendWords(0, 0)).toBeNull();
  });
  it('écart de caisse', () => {
    expect(gapWords(0)).toBe('Juste');
    expect(gapWords(-2000)).toMatch(/^Manque 20,00/);
    expect(gapWords(500)).toMatch(/^En trop 5,00/);
  });
});
