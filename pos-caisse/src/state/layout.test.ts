import { describe, expect, it } from 'vitest';
import { clampCartWidth, keyCartWidth, loadCartWidth, maxCartWidth, MIN_CART, saveCartWidth } from './layout';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
}

describe('partage encaissement / articles', () => {
  it('largeur du panier gardée entre 320 px et ce qui laisse 360 px à la grille', () => {
    expect(clampCartWidth(500, 1400)).toBe(500);
    expect(clampCartWidth(100, 1400)).toBe(MIN_CART);
    expect(clampCartWidth(1300, 1400)).toBe(1400 - 360 - 14);
    expect(maxCartWidth(600)).toBe(MIN_CART); // écran trop étroit : le panier garde son minimum
    expect(clampCartWidth(480.4, 1400)).toBe(480);
  });

  it('au clavier : flèches de 24 px, Début et Fin aux bornes', () => {
    expect(keyCartWidth('ArrowRight', 500, 1400)).toBe(524);
    expect(keyCartWidth('ArrowLeft', 330, 1400)).toBe(MIN_CART);
    expect(keyCartWidth('Home', 700, 1400)).toBe(MIN_CART);
    expect(keyCartWidth('End', 500, 1400)).toBe(1026);
    expect(keyCartWidth('a', 500, 1400)).toBeNull();
  });

  it('gardée sur le poste ; valeur abîmée ou absente : partage d’origine', () => {
    const storage = memoryStorage();
    expect(loadCartWidth(storage)).toBeNull();
    saveCartWidth(512, storage);
    expect(loadCartWidth(storage)).toBe(512);
    saveCartWidth(null, storage);
    expect(loadCartWidth(storage)).toBeNull();
    expect(loadCartWidth(memoryStorage({ 'pos.cartWidth': '"large"' }))).toBeNull();
    expect(loadCartWidth(memoryStorage({ 'pos.cartWidth': '12' }))).toBeNull();
  });
});
