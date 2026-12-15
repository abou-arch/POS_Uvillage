import { describe, expect, it } from "vitest";
import {
  azertyDigits,
  strokeChar,
  isBurst,
  readScan,
  recordStroke,
  strayScanTarget,
  returnsToScan,
  redirectEnter,
  redirectKey,
  type Redirected,
  usChar,
  type Stroke,
} from "./scanKeys";

type Ev = Parameters<typeof recordStroke>[1];
const ev = (key: string, code: string, shiftKey = false): Ev => ({
  key,
  code,
  shiftKey,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
});

// Ce que le navigateur reçoit quand une douchette (clavier US) « tape » sur un poste AZERTY SANS Verr. Maj.
const AZERTY_NO_CAPS: Record<string, Ev> = {
  "6": ev("è", "Digit6"),
  "1": ev("&", "Digit1"),
  "0": ev("à", "Digit0"),
  "3": ev('"', "Digit3"),
  A: ev("Q", "KeyA", true),
  B: ev("B", "KeyB", true),
  I: ev("I", "KeyI", true),
  T: ev("T", "KeyT", true),
};
const scan = (text: string, table: Record<string, Ev>, gap = 10): Stroke[] => {
  const strokes: Stroke[] = [];
  [...text].forEach((c, i) => recordStroke(strokes, table[c], i * gap));
  return strokes;
};
const never = () => false;

describe("touche physique → caractère américain", () => {
  it("lettres, chiffres, symboles", () => {
    expect(usChar("KeyA", false)).toBe("a");
    expect(usChar("KeyA", true)).toBe("A");
    expect(usChar("Digit1", false)).toBe("1");
    expect(usChar("Digit1", true)).toBe("!");
    expect(usChar("Numpad7", false)).toBe("7");
    expect(usChar("Minus", true)).toBe("_");
    expect(usChar("Slash", false)).toBe("/");
    expect(usChar("ShiftLeft", false)).toBeNull();
    expect(usChar("IntlBackslash", false)).toBeNull();
  });
});

describe("douchette sur clavier AZERTY", () => {
  it('sans Verr. Maj : les chiffres sont bien lus (le champ, lui, a reçu « è&à" … »)', () => {
    const strokes = scan("6103", AZERTY_NO_CAPS);
    expect(isBurst(strokes)).toBe(true);
    expect(readScan(strokes, 'è&à"', never)).toBe("6103");
  });

  it("les lettres aussi : A reste A (le clavier AZERTY aurait donné Q)", () => {
    expect(readScan(scan("ABIT", AZERTY_NO_CAPS), "QBIT", never)).toBe("ABIT");
  });

  it("douchette réglée en AZERTY : la lecture du clavier est retenue si elle retrouve un article", () => {
    const strokes: Stroke[] = [];
    ["1", "1", "1"].forEach((c, i) =>
      recordStroke(strokes, ev(c, "Digit1", true), i * 10),
    );
    expect(readScan(strokes, "111", (t) => t === "111")).toBe("111");
  });

  it("saisie manuelle lente : le champ est gardé tel quel", () => {
    const strokes: Stroke[] = [];
    [..."olives"].forEach((c, i) =>
      recordStroke(strokes, ev(c, "KeyX"), i * 200),
    );
    expect(isBurst(strokes)).toBe(false);
    expect(readScan(strokes, "olives", never)).toBe("olives");
  });

  it("une touche Maj / Verr. Maj / Entrée au milieu de la rafale ne casse rien", () => {
    const strokes: Stroke[] = [];
    recordStroke(strokes, ev("CapsLock", "CapsLock"), 0);
    recordStroke(strokes, ev("Shift", "ShiftLeft", true), 5);
    ["1", "2", "3"].forEach((c, i) =>
      recordStroke(strokes, ev(c, `Digit${c}`), 10 + i * 10),
    );
    recordStroke(strokes, ev("Enter", "Enter"), 50);
    expect(strokes).toHaveLength(3);
    expect(readScan(strokes, "", never)).toBe("123");
  });

  it("une pause recommence la série : le début tapé à la main n’est pas mélangé au scan", () => {
    const strokes: Stroke[] = [];
    recordStroke(strokes, ev("x", "KeyX"), 0);
    ["1", "2", "3"].forEach((c, i) =>
      recordStroke(strokes, ev(c, `Digit${c}`), 1000 + i * 10),
    );
    expect(readScan(strokes, 'x&é"', never)).toBe("123");
  });

  it("les raccourcis Ctrl+Maj+S ne sont pas comptés", () => {
    const strokes: Stroke[] = [];
    recordStroke(strokes, { ...ev("S", "KeyS", true), ctrlKey: true }, 0);
    expect(strokes).toHaveLength(0);
  });
});

describe('douchette hors des champs', () => {
  const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, isContentEditable: false, ...extra }) as unknown as EventTarget;
  it('fond de l’écran, bouton, case : relu comme au champ de scan', () => {
    expect(strayScanTarget(null)).toBe(true);
    expect(strayScanTarget(el('BODY'))).toBe(true);
    expect(strayScanTarget(el('BUTTON'))).toBe(true);
    expect(strayScanTarget(el('INPUT', { type: 'checkbox' }))).toBe(true);
  });
  it('champ de texte, liste, zone éditable : laissé à ce champ', () => {
    expect(strayScanTarget(el('INPUT', { type: 'text' }))).toBe(false);
    expect(strayScanTarget(el('INPUT', { type: 'search' }))).toBe(false);
    expect(strayScanTarget(el('INPUT', { type: 'password' }))).toBe(false);
    expect(strayScanTarget(el('TEXTAREA'))).toBe(false);
    expect(strayScanTarget(el('SELECT'))).toBe(false);
    expect(strayScanTarget(el('DIV', { isContentEditable: true }))).toBe(false);
  });
});

describe('douchette dans un champ quantité ou remise', () => {
  const key = (d: string, code = `Digit${d}`) => ({ key: d, code, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false });
  const known = () => false;
  const type = (value: string, digits: string, start: number, gap: number) => {
    let r: Redirected<string> | null = null;
    [...digits].forEach((d, i) => { r = redirectKey(r, 'qty', value, key(d), start + i * gap); value += d; });
    return r as Redirected<string> | null;
  };

  it('rafale + Entrée : le code lu, et la valeur d’avant pour remettre le champ', () => {
    const r = type('2', '6110000000028', 1000, 8);
    expect(r?.before).toBe('2');
    expect(redirectEnter(r, 'qty', 1000 + 13 * 8, known)).toBe('6110000000028');
  });

  it('AZERTY : relu d’après les touches physiques', () => {
    let r: Redirected<string> | null = null;
    [['&', 'Digit1'], ['é', 'Digit2'], ['"', 'Digit3'], ["'", 'Digit4']].forEach(([k, code], i) => {
      r = redirectKey(r, 'qty', '1', { ...key(k), code }, 500 + i * 5);
    });
    expect(redirectEnter(r, 'qty', 520, known)).toBe('1234');
  });

  it('frappe à la main : l’Entrée valide la quantité, rien n’est détourné', () => {
    const r = type('', '12', 1000, 300);
    expect(redirectEnter(r, 'qty', 1700, known)).toBeNull();
    expect(redirectEnter(null, 'qty', 0, known)).toBeNull();
    // Rafale finie depuis longtemps, ou Entrée dans un autre champ : non plus.
    const burst = type('1', '611000', 0, 5);
    expect(redirectEnter(burst, 'qty', 5000, known)).toBeNull();
    expect(redirectEnter(burst, 'remise', 30, known)).toBeNull();
  });

  it('après une pause, une nouvelle série retient la valeur tapée à la main', () => {
    let r = type('', '3', 0, 0);
    r = redirectKey(r, 'qty', '3', key('6'), 2000);
    expect(r.before).toBe('3');
    expect(r.strokes).toHaveLength(1);
  });
});

describe('retour au champ de scan après un toucher', () => {
  const body = { tagName: 'BODY' };
  it('bouton, lien, ou nulle part : oui', () => {
    expect(returnsToScan(null, body)).toBe(true);
    expect(returnsToScan(body, body)).toBe(true);
    expect(returnsToScan({ tagName: 'BUTTON' }, body)).toBe(true);
    expect(returnsToScan({ tagName: 'a' }, body)).toBe(true);
  });
  it('champ que le caissier vient de toucher : non', () => {
    expect(returnsToScan({ tagName: 'INPUT' }, body)).toBe(false);
    expect(returnsToScan({ tagName: 'SELECT' }, body)).toBe(false);
    expect(returnsToScan({ tagName: 'TEXTAREA' }, body)).toBe(false);
  });
});

describe("code tapé sur la rangée des chiffres AZERTY, hors rafale", () => {
  it("« &é\"'(-è_çà » redevient des chiffres", () => {
    expect(azertyDigits('&é"\'(-è_çà')).toBe("1234567890");
    expect(azertyDigits(" èàç\"&é ")).toBe("709312");
  });

  it("douchette lente (pas de rafale) : le code est quand même relu en chiffres", () => {
    const strokes: Stroke[] = [];
    [..."611"].forEach((c, i) => recordStroke(strokes, ev("x", `Digit${c}`), i * 200));
    expect(isBurst(strokes)).toBe(false);
    expect(readScan(strokes, "-&&", never)).toBe("611");
  });

  it("un vrai mot ou un code mêlé de lettres n’est pas touché", () => {
    expect(azertyDigits("pâté")).toBe("pâté");
    expect(azertyDigits("é&a")).toBe("é&a");
    expect(azertyDigits("&é")).toBe("&é");
    expect(azertyDigits("6111234")).toBe("6111234");
  });
});

describe("douchette réglée en AZERTY : Maj + touche pour chaque chiffre", () => {
  it("article inconnu : le code reste en chiffres (pas « *))&@()##)*!( »), pour pouvoir le créer", () => {
    const strokes: Stroke[] = [];
    [..."8007290330819"].forEach((d, i) => recordStroke(strokes, ev(d, `Digit${d}`, true), i * 10));
    expect(readScan(strokes, "8007290330819", never)).toBe("8007290330819");
  });

  it("un vrai symbole tapé avec Maj reste lu d'après la touche physique", () => {
    expect(strokeChar("*", "Digit8", true)).toBe("*");
    expect(strokeChar("_", "Digit8", false)).toBe("8");
    expect(strokeChar("8", "Digit8", true)).toBe("8");
    expect(strokeChar("8", "Numpad8", false)).toBe("8");
  });
});

describe("Verr. Maj allumé : la douchette envoie Maj + chiffre", () => {
  // AZERTY + Verr. Maj + Maj : la touche 8 donne « _ », la touche 0 « à »… ; la lecture américaine donnerait « *)) ».
  const AZ: Record<string, string> = { "1": "&", "2": "é", "3": '"', "7": "è", "8": "_", "9": "ç", "0": "à" };
  it("le code reste « 8007290330819 », quel que soit ce que le clavier a produit", () => {
    const shiftedAzerty: Stroke[] = [];
    [..."8007290330819"].forEach((d, i) => recordStroke(shiftedAzerty, ev(AZ[d], `Digit${d}`, true), i * 10));
    expect(readScan(shiftedAzerty, "_àà", never)).toBe("8007290330819");
    const usSymbols: Stroke[] = [];
    [..."8007"].forEach((d, i) => recordStroke(usSymbols, ev("*)) ".charAt(i) || "&", `Digit${d}`, true), i * 10));
    expect(readScan(usSymbols, "", never)).toBe("8007");
  });

  it("un code mêlé de lettres garde la lecture habituelle", () => {
    expect(readScan(scan("ABIT", AZERTY_NO_CAPS), "QBIT", never)).toBe("ABIT");
  });
});
