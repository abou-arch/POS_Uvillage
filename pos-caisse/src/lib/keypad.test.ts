import { describe, expect, it } from 'vitest';
import { readQuantity } from '../state/cart';
import { MONEY_FORMAT, pressKey, type KeypadKey } from './keypad';

const type = (...keys: KeypadKey[]) => keys.reduce((t, k) => pressKey(t, k), '');

describe('pavé numérique du poids', () => {
  it('1,250 tapé au pavé : lu comme 1,25 kg', () => {
    expect(type('1', ',', '2', '5', '0')).toBe('1,250');
    expect(readQuantity(type('1', ',', '2', '5', '0'), 'kg')).toEqual({ quantity: 1.25, error: null });
  });
  it('virgule au début, zéro initial, 3 décimales et 3 chiffres entiers au plus', () => {
    expect(type(',', '7', '5')).toBe('0,75');
    expect(type('0', '7')).toBe('7');
    expect(type('1', ',', '2', '3', '4', '5')).toBe('1,234');
    expect(type('1', '2', '3', '4')).toBe('123');
    expect(type('1', ',', ',', '5')).toBe('1,5');
  });
  it('point accepté (clavier), effacement', () => {
    expect(pressKey('1.2', '5')).toBe('1,25');
    expect(type('1', ',', '5', 'back')).toBe('1,');
    expect(type('1', ',', '5', 'clear')).toBe('');
  });
});

describe('pavé numérique des montants', () => {
  const money = (...keys: KeypadKey[]) => keys.reduce((t, k) => pressKey(t, k, MONEY_FORMAT), '');
  it('jusqu’à 99 999 DH, au centime', () => {
    expect(money('2', '5', '0')).toBe('250');
    expect(money('1', '2', '3', '4', '5', '6')).toBe('12345');
    expect(money('3', '7', ',', '5', '0', '9')).toBe('37,50');
    expect(money(',', '5')).toBe('0,5');
  });
});
