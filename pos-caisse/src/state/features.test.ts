import { describe, expect, it } from 'vitest';
import { cleanFeatures } from './features';

describe('fonctionnalités du magasin (0.36)', () => {
  it('toutes allumées par défaut ; seul false éteint', () => {
    expect(Object.values(cleanFeatures(undefined)).every(Boolean)).toBe(true);
    expect(Object.values(cleanFeatures('abîmé')).every(Boolean)).toBe(true);
    const f = cleanFeatures({ credit: false, qr: 0, inconnue: false });
    expect(f.credit).toBe(false);
    expect(f.qr).toBe(true);
    expect(f.breakline).toBe(true);
  });
});
