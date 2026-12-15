import { describe, expect, it } from 'vitest';
import { installScanKeyboard, scanMode } from './scanKeyboard';

// Champ minimal : ce que le module utilise d'un <input> (valeur, curseur, setRangeText, événement « input »).
function field(attrs: { type?: string; inputMode?: string; scan?: string } = {}) {
  const el = {
    tagName: 'INPUT', type: attrs.type ?? 'text', inputMode: attrs.inputMode ?? '', dataset: { scan: attrs.scan },
    readOnly: false, disabled: false, value: '', selectionStart: 0, selectionEnd: 0, inputs: 0,
    setRangeText(text: string, start: number, end: number) {
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
      this.selectionStart = this.selectionEnd = start + text.length;
    },
    dispatchEvent() { this.inputs += 1; return true; },
  };
  return el;
}

// Disposition AZERTY sans Verr. Maj : ce que donne chaque touche physique de la rangée des chiffres.
const AZERTY: Record<string, string> = { Digit1: '&', Digit2: 'é', Digit3: '"', Digit4: "'", Digit5: '(', Digit6: '-', Digit7: 'è', Digit8: '_', Digit9: 'ç', Digit0: 'à', KeyQ: 'a', KeyA: 'q', KeyB: 'b' };

function harness() {
  let handler: (e: KeyboardEvent) => void = () => {};
  const doc = { addEventListener: (_: string, h: (e: KeyboardEvent) => void) => { handler = h; }, removeEventListener() {} } as unknown as Document;
  installScanKeyboard(doc);
  let clock = 0;
  const press = (el: ReturnType<typeof field>, code: string, gap: number, over: { key?: string; shift?: boolean } = {}) => {
    clock += gap;
    let prevented = false;
    const e = { target: el, code, key: over.key ?? AZERTY[code] ?? code, shiftKey: over.shift ?? false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false,
      preventDefault: () => { prevented = true; } } as unknown as KeyboardEvent;
    const realNow = performance.now;
    performance.now = () => clock;
    handler(e);
    performance.now = realNow;
    if (!prevented) el.setRangeText(e.key, el.selectionStart, el.selectionEnd); // ce que ferait le navigateur
  };
  return { press, shifted: (el: ReturnType<typeof field>, digits: string, gap: number) =>
    [...digits].forEach((d) => press(el, `Digit${d}`, gap, { key: d, shift: true })), type: (el: ReturnType<typeof field>, codes: string[], gap: number) => codes.forEach((c) => press(el, c, gap)) };
}

describe('douchette et clavier AZERTY dans tous les champs de code', () => {
  it('quels champs sont concernés', () => {
    expect(scanMode(field({ scan: 'code' }) as unknown as EventTarget)).toBe('code');
    expect(scanMode(field({ inputMode: 'numeric' }) as unknown as EventTarget)).toBe('code');
    expect(scanMode(field({ type: 'search' }) as unknown as EventTarget)).toBe('search');
    expect(scanMode(field() as unknown as EventTarget)).toBeNull(); // nom, note… : jamais touchés
    expect(scanMode(field({ type: 'password', scan: 'code' }) as unknown as EventTarget)).toBeNull();
    expect(scanMode(field({ scan: 'manual' }) as unknown as EventTarget)).toBeNull();
  });

  it('champ de code : les chiffres sortent sans Verr. Maj, à la douchette comme à la main', () => {
    const { type } = harness();
    const scanner = field({ scan: 'code' });
    type(scanner, ['Digit6', 'Digit1', 'Digit1', 'Digit1', 'Digit0'], 5);
    expect(scanner.value).toBe('61110');
    const hand = field({ inputMode: 'numeric' });
    type(hand, ['Digit2', 'Digit4', 'Digit6'], 400);
    expect(hand.value).toBe('246');
  });

  it('douchette réglée en AZERTY (Maj + touche pour chaque chiffre) : les chiffres restent des chiffres', () => {
    const { shifted } = harness();
    const scanner = field({ scan: 'code' });
    shifted(scanner, '8007290330819', 5);
    expect(scanner.value).toBe('8007290330819');
    const search = field({ type: 'search' });
    shifted(search, '6111', 5);
    expect(search.value).toBe('6111');
  });

  it('Verr. Maj allumé (Maj + touche, le clavier donne « _ » ou « à ») : toujours des chiffres', () => {
    const { press } = harness();
    const code = field({ scan: 'code' });
    [['8', '_'], ['0', 'à'], ['0', 'à'], ['7', 'è']].forEach(([d, k]) => press(code, `Digit${d}`, 5, { key: k, shift: true }));
    expect(code.value).toBe('8007');
    const search = field({ type: 'search' });
    [['8', '_'], ['0', 'à'], ['0', 'à'], ['7', 'è']].forEach(([d, k]) => press(search, `Digit${d}`, 5, { key: k, shift: true }));
    expect(search.value).toBe('8007');
  });

  it('champ de code : lettres d’un QR code relues par touche physique pendant une rafale', () => {
    const { type } = harness();
    const el = field({ scan: 'code' });
    type(el, ['KeyQ', 'KeyB', 'KeyA', 'Digit1'], 5); // la douchette tape « qba1 »
    expect(el.value).toBe('qba1');
  });

  it('recherche : rafale de douchette corrigée depuis son début, saisie à la main jamais touchée', () => {
    const { type } = harness();
    const scanned = field({ type: 'search' });
    type(scanned, ['Digit6', 'Digit1', 'Digit1', 'Digit1', 'Digit2'], 5);
    expect(scanned.value).toBe('61112');
    const typed = field({ type: 'search' });
    type(typed, ['KeyB', 'Digit2'], 300); // « bé » tapé à la main
    expect(typed.value).toBe('bé');
  });
});
