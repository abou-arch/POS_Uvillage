// Pavé numérique tactile (poids en kg) : chaque touche modifie le texte tapé. Fonction pure, testée ; la validation du
// poids reste celle du panier (readQuantity, src/state/cart.ts).

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | ',' | 'back' | 'clear';

export const KEYPAD_KEYS: KeypadKey[] = ['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', 'back'];

/** Texte après l'appui sur une touche : 3 chiffres avant la virgule et `decimals` après, au plus ; « , » au début → « 0, ». */
export function pressKey(text: string, key: KeypadKey, decimals = 3): string {
  if (key === 'clear') return '';
  if (key === 'back') return text.slice(0, -1);
  const t = text.replace('.', ',');
  const [int, dec] = t.split(',');
  if (key === ',') return dec !== undefined ? t : `${int || '0'},`;
  if (dec !== undefined) return dec.length >= decimals ? t : t + key;
  if (int === '0') return key; // « 0 » puis « 7 » : 7, pas 07
  return int.length >= 3 ? t : t + key;
}
