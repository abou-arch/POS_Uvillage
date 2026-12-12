import { describe, expect, it } from 'vitest';
import { setSoundOn, soundOn, TONES } from './sound';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe('sons de la caisse', () => {
  it('activés par défaut ; coupés puis remis, réglage gardé sur le poste', () => {
    const s = memory();
    expect(soundOn(s)).toBe(true);
    setSoundOn(false, s);
    expect(soundOn(s)).toBe(false);
    setSoundOn(true, s);
    expect(soundOn(s)).toBe(true);
    expect(soundOn(null)).toBe(true);
  });
  it('trois sons distincts, courts', () => {
    expect(Object.keys(TONES)).toEqual(['add', 'error', 'done']);
    for (const notes of Object.values(TONES)) expect(notes.reduce((t, [, d]) => t + d, 0)).toBeLessThan(0.5);
    expect(TONES.error[0][0]).toBeLessThan(TONES.add[0][0]); // l'erreur est grave, l'ajout aigu
  });
});
