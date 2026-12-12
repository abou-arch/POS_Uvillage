// Pavé numérique tactile (poids en kg, montants en DH) : chaque touche modifie le texte tapé. Fonction pure, testée ; la validation du
// poids reste celle du panier (readQuantity, src/state/cart.ts).

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | ',' | 'back' | 'clear';

export const KEYPAD_KEYS: KeypadKey[] = ['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', 'back'];

/** Réglage d'un pavé : chiffres après la virgule, chiffres avant au plus. */
export interface KeypadFormat { decimals: number; digits: number }
export const WEIGHT_FORMAT: KeypadFormat = { decimals: 3, digits: 3 }; // 1,250 kg ; 999 kg au plus (50 kg refusés ensuite)
export const MONEY_FORMAT: KeypadFormat = { decimals: 2, digits: 5 }; // 37,50 DH ; 99 999 DH au plus

/** Texte après l'appui sur une touche, dans les limites du format ; « , » au début → « 0, ». */
export function pressKey(text: string, key: KeypadKey, format: KeypadFormat = WEIGHT_FORMAT): string {
  const { decimals, digits } = format;
  if (key === 'clear') return '';
  if (key === 'back') return text.slice(0, -1);
  const t = text.replace('.', ',');
  const [int, dec] = t.split(',');
  if (key === ',') return dec !== undefined ? t : `${int || '0'},`;
  if (dec !== undefined) return dec.length >= decimals ? t : t + key;
  if (int === '0') return key; // « 0 » puis « 7 » : 7, pas 07
  return int.length >= digits ? t : t + key;
}
