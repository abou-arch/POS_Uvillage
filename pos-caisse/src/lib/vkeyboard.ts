// Clavier à l'écran (écran tactile de la caisse) : disposition AZERTY et règles de saisie, sans DOM.

/** Rangée des chiffres, toujours affichée au-dessus des lettres (codes, quantités, prix). */
export const VK_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

export type VkLayoutId = 'azerty' | 'qwerty' | 'abc' | 'arabe';
export interface VkLayout { id: VkLayoutId; name: string; rows: string[][]; extra: string[]; rtl?: boolean }

/** Dispositions au choix du caissier (AZERTY par défaut) ; la dernière rangée a les accents et la ponctuation. */
export const VK_LAYOUTS: VkLayout[] = [
  { id: 'azerty', name: 'AZERTY', rows: [
    ['a', 'z', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['q', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm'],
    ['w', 'x', 'c', 'v', 'b', 'n', '\'', '-'],
  ], extra: ['é', 'è', 'à', 'ç', '.', ','] },
  { id: 'qwerty', name: 'QWERTY', rows: [
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', '\''],
    ['z', 'x', 'c', 'v', 'b', 'n', 'm', '-'],
  ], extra: ['é', 'è', 'à', 'ç', '.', ','] },
  { id: 'abc', name: 'ABC', rows: [
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
    ['k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't'],
    ['u', 'v', 'w', 'x', 'y', 'z', '\'', '-'],
  ], extra: ['é', 'è', 'à', 'ç', '.', ','] },
  { id: 'arabe', name: 'عربي', rtl: true, rows: [
    ['ض', 'ص', 'ث', 'ق', 'ف', 'غ', 'ع', 'ه', 'خ', 'ح', 'ج'],
    ['ش', 'س', 'ي', 'ب', 'ل', 'ا', 'ت', 'ن', 'م', 'ك', 'ط'],
    ['ئ', 'ء', 'ؤ', 'ر', 'ى', 'ة', 'و', 'ز', 'ظ', 'د', 'ذ'],
  ], extra: ['أ', 'إ', 'آ', '-', '.', '،'] },
];
export const VK_DEFAULT: VkLayoutId = 'azerty';

/** Disposition enregistrée sur le poste ; une valeur inconnue ou absente donne l'AZERTY. */
export function vkLayout(saved: string | null | undefined): VkLayout {
  return VK_LAYOUTS.find((l) => l.id === saved) ?? VK_LAYOUTS.find((l) => l.id === VK_DEFAULT)!;
}

/** Touche « disposition » : la suivante, en boucle. */
export function vkNextLayout(id: VkLayoutId): VkLayoutId {
  const i = VK_LAYOUTS.findIndex((l) => l.id === id);
  return VK_LAYOUTS[(i + 1) % VK_LAYOUTS.length].id;
}

/** Touche Maj, comme sur un téléphone : un toucher = une majuscule, un deuxième = verrouillées, un troisième = coupées. */
export type VkShift = 'off' | 'once' | 'lock';
export const vkNextShift = (s: VkShift): VkShift => (s === 'off' ? 'once' : s === 'once' ? 'lock' : 'off');
/** Après une lettre tapée : la majuscule unique retombe, le verrouillage reste. */
export const vkShiftAfterKey = (s: VkShift): VkShift => (s === 'once' ? 'off' : s);

export interface Edit { value: string; caret: number }

/** Bornes de la sélection ; sans sélection lisible (champ nombre), la fin du texte. */
function bounds(value: string, start: number | null, end: number | null): [number, number] {
  if (start === null || end === null) return [value.length, value.length];
  const a = Math.max(0, Math.min(start, value.length));
  const b = Math.max(a, Math.min(end, value.length));
  return [a, b];
}

/** Texte tapé : remplace la sélection, le curseur se place après. */
export function vkInsert(value: string, start: number | null, end: number | null, text: string, maxLength = -1): Edit {
  const [a, b] = bounds(value, start, end);
  const room = maxLength >= 0 ? Math.max(0, maxLength - (value.length - (b - a))) : text.length;
  const typed = text.slice(0, room);
  return { value: value.slice(0, a) + typed + value.slice(b), caret: a + typed.length };
}

/** Effacement : la sélection, sinon le caractère avant le curseur. */
export function vkBackspace(value: string, start: number | null, end: number | null): Edit {
  const [a, b] = bounds(value, start, end);
  if (a !== b) return { value: value.slice(0, a) + value.slice(b), caret: a };
  if (a === 0) return { value, caret: 0 };
  const cut = Array.from(value.slice(0, a)).slice(0, -1).join(''); // un caractère entier, même hors du plan de base
  return { value: cut + value.slice(a), caret: cut.length };
}

/** Champs servis par le clavier à l'écran : ceux qui ont déjà un pavé (inputMode « none ») sont laissés. */
const TEXT_TYPES = new Set(['', 'text', 'search', 'tel', 'email', 'password', 'number', 'url']);
export function wantsKeyboard(el: { tagName: string; type?: string; inputMode?: string; readOnly?: boolean; disabled?: boolean; dataset?: Record<string, string | undefined> }): boolean {
  if (el.disabled || el.readOnly || el.dataset?.noVkb !== undefined) return false;
  // inputMode « none » : pas de clavier du système ; celui de la caisse seulement si le champ le demande (data-vkb-tap).
  if (el.inputMode === 'none' && el.dataset?.vkbTap === undefined) return false;
  if (el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && TEXT_TYPES.has((el.type ?? '').toLowerCase());
}

/**
 * Clavier à l'écran activé sur ce poste ? Désactivé par défaut (les caisses ont un clavier physique) : seul « 1 »
 * l'active. Réglé par la case « Clavier à l'écran » de la fenêtre « Mes droits ».
 */
export const VK_ENABLED_KEY = 'pos.vkb.enabled';
export const vkEnabled = (saved: string | null | undefined): boolean => saved === '1';
export const vkEnabledValue = (on: boolean): string => (on ? '1' : '0');
