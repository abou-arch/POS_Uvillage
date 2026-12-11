import { describe, expect, it } from 'vitest';
import { cleanRounding, roundingLabel } from './roundingRule';

describe('règle d’arrondi du magasin (0.26)', () => {
  it('absente ou abîmée : 0,50 DH, égalité pour le client', () => {
    expect(cleanRounding(undefined)).toEqual({ step: 50, tie: 'customer' });
    expect(cleanRounding({ step: 30, tie: 'x' })).toEqual({ step: 50, tie: 'customer' });
    expect(cleanRounding({ step: 0, tie: 'store' })).toEqual({ step: 0, tie: 'store' });
    expect(cleanRounding({ step: 100 })).toEqual({ step: 100, tie: 'customer' });
  });
  it('écart lisible', () => {
    expect(roundingLabel(-20).replace(/\s/g, ' ')).toBe('arrondi −0,20 DH');
    expect(roundingLabel(30).replace(/\s/g, ' ')).toBe('arrondi +0,30 DH');
  });
});
