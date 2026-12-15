// Douchette sur un clavier AZERTY (ou tout autre clavier) : lecture par TOUCHE PHYSIQUE.
//
// Une douchette USB se comporte comme un clavier QWERTY américain : elle « appuie » sur les touches physiques du
// code (Digit1, KeyA…). Sur un poste AZERTY, le système traduit ces touches avec SA disposition : sans Verr. Maj
// le « 1 » devient « & », le « A » devient « Q »… `KeyboardEvent.code` désigne la touche physique, quelle que
// soit la disposition : on reconstruit donc le code lu par la douchette à partir de `code`, pas de `key`.
//
// Si une douchette est au contraire réglée sur la disposition du poste (AZERTY), `key` est juste et `code` ne l'est
// pas : les deux lectures sont gardées, et celle qui retrouve un article de la base est retenue.

export interface Stroke {
  key: string; // caractère produit par la disposition du poste
  code: string; // touche physique (« Digit1 », « KeyA »…)
  shift: boolean;
  time: number; // ms
}

/** Entre deux caractères d'une douchette : quelques ms. Un humain qui tape met bien plus de temps. */
export const MAX_GAP_MS = 50;
/** En dessous, ce n'est pas une rafale : on garde ce que le champ contient. */
export const MIN_BURST = 3;

const DIGITS_SHIFT = ")!@#$%^&*(";
const SYMBOLS: Record<string, [string, string]> = {
  Minus: ["-", "_"],
  Equal: ["=", "+"],
  BracketLeft: ["[", "{"],
  BracketRight: ["]", "}"],
  Backslash: ["\\", "|"],
  Semicolon: [";", ":"],
  Quote: ["'", '"'],
  Backquote: ["`", "~"],
  Comma: [",", "<"],
  Period: [".", ">"],
  Slash: ["/", "?"],
  Space: [" ", " "],
  NumpadDecimal: [".", "."],
  NumpadSubtract: ["-", "-"],
  NumpadAdd: ["+", "+"],
  NumpadMultiply: ["*", "*"],
  NumpadDivide: ["/", "/"],
};

/** Caractère de la touche physique `code` sur un clavier américain, ou null si la touche n'est pas imprimable. */
export function usChar(code: string, shift: boolean): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return shift ? letter[1] : letter[1].toLowerCase();
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return shift ? DIGITS_SHIFT[Number(digit[1])] : digit[1];
  const pad = /^Numpad([0-9])$/.exec(code);
  if (pad) return pad[1];
  const symbol = SYMBOLS[code];
  return symbol ? symbol[shift ? 1 : 0] : null;
}

/**
 * Caractère réellement lu pour une touche : celui de la touche physique sur un clavier américain, SAUF quand la
 * disposition du poste donne déjà le chiffre de cette touche (« 8 » sur Digit8 ou Numpad8). C'est le cas d'une douchette
 * réglée en AZERTY : elle appuie sur Maj + touche 8 pour écrire « 8 », que la lecture américaine prendrait pour « * ».
 */
export function strokeChar(key: string, code: string, shift: boolean): string | null {
  if (/^\d$/.test(key) && (code === `Digit${key}` || code === `Numpad${key}`)) return key;
  return usChar(code, shift);
}

/**
 * À appeler à chaque touche pressée dans le champ de scan. Les touches non imprimables (Maj, Verr. Maj, Entrée…) et
 * les raccourcis (Ctrl, Alt) ne comptent pas. Une pause plus longue que MAX_GAP_MS recommence la série.
 */
export function recordStroke(
  strokes: Stroke[],
  e: Pick<
    KeyboardEvent,
    "key" | "code" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey"
  >,
  now: number,
): void {
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (usChar(e.code, e.shiftKey) === null && e.key.length !== 1) return;
  const last = strokes[strokes.length - 1];
  if (last && now - last.time > MAX_GAP_MS) strokes.length = 0;
  strokes.push({ key: e.key, code: e.code, shift: e.shiftKey, time: now });
}

/** Rafale de touches assez rapide et assez longue pour venir d'une douchette. */
export const isBurst = (strokes: Stroke[]): boolean =>
  strokes.length >= MIN_BURST;

/** Rangée des chiffres d'un clavier AZERTY français sans Verr. Maj : « & » pour 1, « é » pour 2… « à » pour 0. */
const AZERTY_DIGITS = '&é"\'(-è_çà';

/**
 * Code tapé sur la rangée des chiffres d'un poste AZERTY (douchette trop lente pour être vue comme une rafale, PC
 * chargé…) : « &é"'(-è » redevient « 1234567 ». Seulement si TOUT le texte (3 caractères ou plus) est fait de ces
 * signes : aucun nom d'article ne s'écrit ainsi. Sinon le texte est rendu tel quel.
 */
export function azertyDigits(text: string): string {
  const t = text.trim();
  if (t.length < MIN_BURST || ![...t].every((c) => AZERTY_DIGITS.includes(c))) return text;
  return [...t].map((c) => String((AZERTY_DIGITS.indexOf(c) + 1) % 10)).join("");
}

/**
 * Texte réellement lu par la douchette. `typed` : ce que contient le champ (saisie manuelle, gardée telle quelle
 * si ce n'est pas une rafale). `isKnown` : le texte correspond-il à un article ? Priorité : lecture physique,
 * puis lecture du clavier, puis (rien de connu) lecture physique, la plus probable pour une douchette USB.
 */
export function readScan(
  strokes: Stroke[],
  typed: string,
  isKnown: (text: string) => boolean,
): string {
  if (!isBurst(strokes)) return azertyDigits(typed);
  // Rafale faite UNIQUEMENT de touches de chiffres (rangée du haut ou pavé) : c'est un code-barres, lu en chiffres,
  // quels que soient Maj, Verr. Maj et le réglage de la douchette (« *))& », « _àà… » ou « &é" » deviennent « 8007 »).
  if (strokes.every((s) => /^(Digit|Numpad)\d$/.test(s.code))) return strokes.map((s) => s.code.slice(-1)).join("");
  const physical = strokes.map((s) => strokeChar(s.key, s.code, s.shift));
  const keys = strokes.map((s) => (s.key.length === 1 ? s.key : null));
  const fromPhysical = physical.every((c): c is string => c !== null)
    ? physical.join("")
    : null;
  const fromKeys = keys.every((c): c is string => c !== null)
    ? keys.join("")
    : null;
  const candidates = [fromPhysical, fromKeys].filter(
    (c): c is string => c !== null,
  );
  if (candidates.length === 0) return azertyDigits(typed);
  // Rien de connu : un code fait de chiffres (code-barres à créer) plutôt qu'une suite de signes.
  return candidates.find(isKnown) ?? candidates.find((c) => /^\d{4,}$/.test(c)) ?? candidates[0];
}

/**
 * La touche part-elle « dans le vide », hors de tout champ de saisie (fond de l'écran, bouton, tuile…) ? Une rafale de
 * douchette y est alors relue comme au champ de scan. Dans un champ (texte, liste, zone éditable), elle n'est pas
 * détournée : ce champ la reçoit.
 */
export function strayScanTarget(target: EventTarget | null): boolean {
  const el = target as (HTMLElement & { type?: string }) | null;
  if (!el || typeof el.tagName !== 'string') return true;
  if (el.isContentEditable) return false;
  const tag = el.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return false;
  if (tag !== 'INPUT') return true;
  return ['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image'].includes(String(el.type).toLowerCase());
}

/** Rafale en cours dans un champ du panier qui n'attend pas de code (quantité, remise, client) : sa valeur d'avant. */
export interface Redirected<F> { field: F; before: string; strokes: Stroke[] }

/**
 * Touche tapée dans un tel champ : une pause plus longue que MAX_GAP_MS (ou un autre champ) commence une nouvelle
 * série, qui retient la valeur du champ à cet instant. Renvoie la série à jour.
 */
export function redirectKey<F>(
  current: Redirected<F> | null, field: F, value: string,
  e: Pick<KeyboardEvent, "key" | "code" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey">, now: number,
): Redirected<F> {
  const last = current?.field === field ? current.strokes[current.strokes.length - 1] : undefined;
  const next = last && now - last.time <= MAX_GAP_MS ? current! : { field, before: value, strokes: [] };
  recordStroke(next.strokes, e, now);
  return next;
}

/**
 * Entrée dans ce champ : si elle termine une rafale de douchette, le code lu (le champ reprend alors `before`) ; sinon
 * null, et l'Entrée garde son sens habituel (valider la quantité tapée à la main).
 */
export function redirectEnter<F>(
  current: Redirected<F> | null, field: F, now: number, isKnown: (text: string) => boolean,
): string | null {
  if (!current || current.field !== field || !isBurst(current.strokes)) return null;
  if (now - current.strokes[current.strokes.length - 1].time > MAX_GAP_MS * 2) return null;
  return readScan(current.strokes, "", isKnown);
}

/**
 * Après un toucher sur l'écran de caisse, le curseur retourne-t-il au champ de scan ? Oui s'il est resté sur un bouton
 * (− / +, catégorie, frais…) ou nulle part : sinon l'« Entrée » de la douchette réappuierait ce bouton (quantité +1).
 * Non s'il est dans un champ que le caissier vient de toucher pour y écrire.
 */
export function returnsToScan(active: { tagName: string } | null, body: unknown): boolean {
  if (!active || active === body) return true;
  return ["BUTTON", "A", "SUMMARY", "LABEL"].includes(active.tagName.toUpperCase());
}
