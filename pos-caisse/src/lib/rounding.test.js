import { describe, expect, it } from 'vitest';
import { cashRounding, DEFAULT_ROUNDING, roundCash } from './totals.js';

const half = DEFAULT_ROUNDING; // 0,50 DH, égalité en faveur du client
const store = { step: 50, tie: 'store' };

describe('arrondi des espèces au ½ DH (0.26)', () => {
  it('au plus proche, en faveur des deux, égalité pour le client', () => {
    expect(roundCash(3720, half)).toBe(3700);
    expect(roundCash(3730, half)).toBe(3750);
    expect(roundCash(3725, half)).toBe(3700);
    expect(roundCash(3775, half)).toBe(3750);
    expect(roundCash(3776, half)).toBe(3800);
    expect(roundCash(3700, half)).toBe(3700);
    expect(roundCash(3750, half)).toBe(3750);
  });

  it('égalité en faveur du magasin, si l’administrateur le choisit', () => {
    expect(roundCash(3725, store)).toBe(3750);
    expect(roundCash(3720, store)).toBe(3700);
  });

  it('remboursement : la faveur du client va vers le haut', () => {
    expect(roundCash(3725, half, 'refund')).toBe(3750);
    expect(roundCash(3725, store, 'refund')).toBe(3700);
    expect(roundCash(3720, half, 'refund')).toBe(3700);
  });

  it('autres pas : 0,10 DH, 1 DH, et pas d’arrondi', () => {
    expect(roundCash(3724, { step: 10, tie: 'customer' })).toBe(3720);
    expect(roundCash(3760, { step: 100, tie: 'customer' })).toBe(3800);
    expect(roundCash(3750, { step: 100, tie: 'customer' })).toBe(3700);
    expect(roundCash(3723, { step: 0, tie: 'customer' })).toBe(3723);
    expect(roundCash(3723, null)).toBe(3723);
  });

  it('un petit montant ne devient jamais gratuit', () => {
    expect(roundCash(20, half)).toBe(50);
    expect(roundCash(25, half)).toBe(50);
    expect(roundCash(40, { step: 100, tie: 'customer' })).toBe(100);
  });

  it('seule la part en espèces s’arrondit', () => {
    expect(cashRounding(3720, [{ method: 'cash', amount: 3700 }], half)).toBe(-20);
    expect(cashRounding(3720, [{ method: 'card', amount: 3720 }], half)).toBe(0);
    // Carte 20,35 + espèces : reste 16,85 → 17,00 (+0,15).
    expect(cashRounding(3720, [{ method: 'card', amount: 2035 }, { method: 'cash', amount: 1700 }], half)).toBe(15);
    // Crédit 10 + espèces : reste 27,20 → 27,00.
    expect(cashRounding(3720, [{ method: 'credit', amount: 1000 }, { method: 'cash', amount: 2700 }], half)).toBe(-20);
    expect(cashRounding(3720, [{ method: 'card', amount: 3720 }, { method: 'cash', amount: 1 }], half)).toBe(0);
    expect(cashRounding(3720, [{ method: 'cash', amount: 3720 }], { step: 0, tie: 'customer' })).toBe(0);
  });
});
