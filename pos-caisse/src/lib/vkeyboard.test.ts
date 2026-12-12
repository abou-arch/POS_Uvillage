import { describe, expect, it } from 'vitest';
import { vkBackspace, vkInsert, vkLayout, vkNextLayout, vkNextShift, vkShiftAfterKey, vkEnabled, vkEnabledValue, wantsKeyboard } from './vkeyboard';

describe('clavier à l’écran', () => {
  it('tape au curseur, remplace la sélection, respecte la longueur maximale', () => {
    expect(vkInsert('pan', 3, 3, 'i')).toEqual({ value: 'pani', caret: 4 });
    expect(vkInsert('pain', 0, 0, 'b')).toEqual({ value: 'bpain', caret: 1 });
    expect(vkInsert('fromage', 0, 7, 'lait')).toEqual({ value: 'lait', caret: 4 });
    expect(vkInsert('12', null, null, '3')).toEqual({ value: '123', caret: 3 }); // champ nombre : à la fin
    expect(vkInsert('abc', 3, 3, 'd', 3)).toEqual({ value: 'abc', caret: 3 });
    expect(vkInsert('abc', 99, 99, 'd')).toEqual({ value: 'abcd', caret: 4 });
  });

  it('efface la sélection ou le caractère avant le curseur', () => {
    expect(vkBackspace('pain', 4, 4)).toEqual({ value: 'pai', caret: 3 });
    expect(vkBackspace('pain', 1, 3)).toEqual({ value: 'pn', caret: 1 });
    expect(vkBackspace('pain', 0, 0)).toEqual({ value: 'pain', caret: 0 });
    expect(vkBackspace('thé', null, null)).toEqual({ value: 'th', caret: 2 });
  });

  it('sert les champs texte, pas ceux qui ont déjà leur pavé ni les cases à cocher', () => {
    expect(wantsKeyboard({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(wantsKeyboard({ tagName: 'INPUT', type: 'search' })).toBe(true);
    expect(wantsKeyboard({ tagName: 'INPUT', type: 'number' })).toBe(true);
    expect(wantsKeyboard({ tagName: 'TEXTAREA' })).toBe(true);
    expect(wantsKeyboard({ tagName: 'INPUT', type: 'text', inputMode: 'none' })).toBe(false);
    // Champ de scan et recherche : pas de clavier du système, celui de la caisse quand on les touche.
    expect(wantsKeyboard({ tagName: 'INPUT', type: 'search', inputMode: 'none', dataset: { vkbTap: '' } })).toBe(true);
    expect(wantsKeyboard({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(wantsKeyboard({ tagName: 'INPUT', type: 'text', readOnly: true })).toBe(false);
    expect(wantsKeyboard({ tagName: 'INPUT', type: 'text', dataset: { noVkb: '' } })).toBe(false);
    expect(wantsKeyboard({ tagName: 'SELECT' })).toBe(false);
  });

  it('AZERTY par défaut ; la touche de disposition passe à la suivante, en boucle', () => {
    expect(vkLayout(null).id).toBe('azerty');
    expect(vkLayout('n’importe quoi').id).toBe('azerty');
    expect(vkLayout('qwerty').rows[0].slice(0, 6).join('')).toBe('qwerty');
    expect(vkLayout('azerty').rows[0].slice(0, 6).join('')).toBe('azerty');
    expect(vkNextLayout('azerty')).toBe('qwerty');
    expect(vkNextLayout('arabe')).toBe('azerty');
  });

  it('Maj : une majuscule, puis verrouillage, puis coupé ; le verrouillage reste après une lettre', () => {
    expect(vkNextShift('off')).toBe('once');
    expect(vkNextShift('once')).toBe('lock');
    expect(vkNextShift('lock')).toBe('off');
    expect(vkShiftAfterKey('once')).toBe('off');
    expect(vkShiftAfterKey('lock')).toBe('lock');
    expect(vkShiftAfterKey('off')).toBe('off');
  });
});

describe('clavier à l’écran : réglage du poste', () => {
  it('désactivé par défaut (rien d’enregistré, valeur inconnue) ; activé seulement par la case', () => {
    expect(vkEnabled(null)).toBe(false);
    expect(vkEnabled(undefined)).toBe(false);
    expect(vkEnabled('oui')).toBe(false);
    expect(vkEnabled(vkEnabledValue(true))).toBe(true);
    expect(vkEnabled(vkEnabledValue(false))).toBe(false);
  });
});
