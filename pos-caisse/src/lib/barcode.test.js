import { describe, expect, it } from 'vitest';
import { isStoreInternal, isValidGtin, normalizeBarcode } from './barcode.js';

describe('code-barres (mêmes règles que BreakLine)', () => {
  it('clé de contrôle des EAN / UPC', () => {
    expect(isValidGtin('3017620422003')).toBe(true); // EAN-13
    expect(isValidGtin('3017620422004')).toBe(false);
    expect(isValidGtin('96385074')).toBe(true); // EAN-8
    expect(isValidGtin('036000291452')).toBe(true); // UPC-A
    expect(isValidGtin('12ab')).toBe(false);
  });

  it('espaces retirés, vide → null', () => {
    expect(normalizeBarcode(' 3017620 422003 ')).toEqual({ ok: true, code: '3017620422003' });
    expect(normalizeBarcode('')).toEqual({ ok: true, code: null });
    expect(normalizeBarcode(null)).toEqual({ ok: true, code: null });
  });

  it('QR code ou code maison alphanumérique accepté, codes courts acceptés', () => {
    expect(normalizeBarcode('UV-CAFE-001')).toEqual({ ok: true, code: 'UV-CAFE-001' });
    expect(normalizeBarcode('4567')).toEqual({ ok: true, code: '4567' });
  });

  it('EAN mal lu, caractères interdits ou trop court : refusé', () => {
    expect(normalizeBarcode('3017620422004').ok).toBe(false);
    expect(normalizeBarcode('café').ok).toBe(false);
    expect(normalizeBarcode('ab').ok).toBe(false);
    expect(normalizeBarcode('x'.repeat(129)).ok).toBe(false);
  });

  it('codes internes (balance, codes maison) : jamais cherchés en ligne', () => {
    expect(isStoreInternal('2100123000005')).toBe(true);
    expect(isStoreInternal('0212345678903')).toBe(true);
    expect(isStoreInternal('UV-CAFE-001')).toBe(true);
    expect(isStoreInternal('3017620422003')).toBe(false);
    expect(isStoreInternal('036000291452')).toBe(false);
  });
});
