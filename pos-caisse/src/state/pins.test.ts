import { describe, expect, it } from 'vitest';
import { pinnedFirst, sortForGrid } from '../lib/gridSearch';
import { cannotPin, MAX_PINS, pinDoneText, pinModeText, pinnedCount } from './pins';

describe('articles épinglés', () => {
  const item = (name: string, sales_30d: number, pinned_at: string | null = null, barcode: string | null = '6111234567890') =>
    ({ name, code: name, barcode, sales_30d, pinned_at, active: true });

  it('en tête de la grille, dans l’ordre où on les a épinglés, avant les sans code-barres et les plus vendus', () => {
    const list = [
      item('COCA', 200), item('PAIN', 90, null, null),
      item('THÉ', 3, '2026-12-11T10:00:00Z'), item('LAIT', 5, '2026-12-11T09:00:00Z'),
    ];
    expect(sortForGrid(list, '').map((p) => p.name)).toEqual(['LAIT', 'THÉ', 'PAIN', 'COCA']);
  });

  it('avec une recherche, la pertinence d’abord, puis les épinglés à pertinence égale', () => {
    const list = [item('PAIN NORMAL', 90), item('PAIN COMPLET', 1, '2026-12-11T09:00:00Z'), item('COPAIN', 5, '2026-12-11T08:00:00Z')];
    expect(sortForGrid(list, 'pain').map((p) => p.name)).toEqual(['PAIN COMPLET', 'PAIN NORMAL', 'COPAIN']);
  });

  it('comparaison : épinglé avant non épinglé, sinon égalité', () => {
    expect(pinnedFirst({ pinned_at: 'x' }, {})).toBeLessThan(0);
    expect(pinnedFirst({}, { pinned_at: null })).toBe(0);
  });

  it('compte, textes, et limite de 24 (détacher reste possible) ; hors ligne : non', () => {
    expect(pinnedCount([item('A', 0, 'x'), { ...item('B', 0, 'y'), active: false }, item('C', 0)])).toBe(1);
    expect(pinModeText(0)).toMatch(/Touchez les articles/);
    expect(pinModeText(2)).toBe('2 articles épinglés : touchez un article pour l’épingler ou le détacher (encore 22 possibles).');
    expect(pinModeText(MAX_PINS)).toMatch(/maximum atteint/);
    expect(cannotPin({ pinned_at: null }, 3, true)).toBeNull();
    expect(cannotPin({ pinned_at: null }, MAX_PINS, true)).toMatch(/24 articles/);
    expect(cannotPin({ pinned_at: 'x' }, MAX_PINS, true)).toBeNull();
    expect(cannotPin({ pinned_at: null }, 0, false)).toMatch(/connexion/);
    expect(pinDoneText({ name: 'PAIN', pinned_at: 'x' })).toBe('« PAIN » épinglé : il passe en tête de la grille.');
    expect(pinDoneText({ name: 'PAIN', pinned_at: null })).toBe('« PAIN » détaché.');
  });
});
