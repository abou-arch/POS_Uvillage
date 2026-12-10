import { describe, expect, it } from 'vitest';
import { matchesSearch, scannedCode } from './gridSearch';

const coca = { name: 'Coca-Cola 33 cl', code: 'IT0042', barcode: '5449000000996' };

describe('recherche de la grille', () => {
  it('trouve par nom, code interne ou code-barres (complet ou partiel)', () => {
    expect(matchesSearch(coca, 'coca')).toBe(true);
    expect(matchesSearch(coca, 'it0042')).toBe(true);
    expect(matchesSearch(coca, '5449000000996')).toBe(true);
    expect(matchesSearch(coca, '544900')).toBe(true);
    expect(matchesSearch(coca, '3017620422003')).toBe(false);
    expect(matchesSearch({ ...coca, barcode: null }, '5449000000996')).toBe(false);
    expect(matchesSearch(coca, '')).toBe(true);
  });

  it('Entrée sur un code de chiffres : envoyé au scan ; un nom ou un code trop court : non', () => {
    expect(scannedCode('5449000000996')).toBe('5449000000996');
    expect(scannedCode(' 5449 0000 00996 ')).toBe('5449000000996');
    expect(scannedCode('2900123012345')).toBe('2900123012345'); // étiquette de balance
    expect(scannedCode('coca')).toBeNull();
    expect(scannedCode('123')).toBeNull();
    expect(scannedCode('')).toBeNull();
  });
});
