// Douchette et clavier AZERTY dans TOUS les champs qui reçoivent un code (code-barres, QR code, numéro de ticket, code
// de réinitialisation, montant…), et pas seulement dans le champ de scan du panier.
//
// Une douchette USB tape comme un clavier QWERTY américain (touches physiques Digit1, KeyA…). Sur un poste AZERTY sans
// Verr. Maj, ces touches donnent « & é " ' ( » au lieu de « 1 2 3 4 5 ». On écrit donc dans le champ le caractère de la
// TOUCHE PHYSIQUE (event.code), lu comme sur un clavier américain (même règle que lib/scanKeys.ts) :
//
//  - champ de chiffres ou de code (inputMode numeric/decimal, ou data-scan="code") : la rangée des chiffres donne
//    toujours des chiffres, à la douchette comme à la main (personne ne tape « é » dans un code-barres) ;
//  - champ de recherche (type="search" ou data-scan="search") : seulement pendant une rafale de douchette (3 touches
//    ou plus à moins de 50 ms d'écart) ; le début de la rafale, déjà écrit avec la disposition du poste, est corrigé.
//    Un humain qui cherche « pâté » à la main n'est jamais touché.
//
// Ignorés : mots de passe, champs sans ces marques (noms, notes…), champ data-scan="manual" (le panier, qui relit déjà
// les touches physiques lui-même), raccourcis Ctrl / Alt / Cmd. Installé une fois au démarrage de l'application.
import { strokeChar } from './scanKeys';

/** Entre deux caractères d'une douchette : quelques ms. Un humain met bien plus de temps. */
const BURST_GAP_MS = 50;
const BURST_MIN = 3;

type Mode = 'code' | 'search' | null;

const isInput = (el: EventTarget | null): el is HTMLInputElement =>
  !!el && (el as HTMLElement).tagName === 'INPUT' && typeof (el as HTMLInputElement).setRangeText === 'function';

export function scanMode(el: EventTarget | null): Mode {
  if (!isInput(el) || el.readOnly || el.disabled) return null;
  const scan = el.dataset.scan;
  if (scan === 'manual' || el.type === 'password') return null;
  if (!['text', 'search', 'tel', ''].includes(el.type)) return null; // number, date… : le navigateur filtre déjà
  if (scan === 'code' || el.inputMode === 'numeric' || el.inputMode === 'decimal') return 'code';
  if (scan === 'search' || el.type === 'search') return 'search';
  return null;
}

/** Remplace la sélection [start, end) par `text` et prévient React (événement « input »), comme une vraie frappe. */
function replace(el: HTMLInputElement, start: number, end: number, text: string) {
  el.setRangeText(text, start, end, 'end');
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

interface Burst { last: number; start: number; typed: string[]; physical: string[]; codes: string[] }

export function installScanKeyboard(target: Document = document): () => void {
  const bursts = new WeakMap<HTMLInputElement, Burst>();

  const onKeyDown = (e: KeyboardEvent) => {
    const mode = scanMode(e.target);
    if (!mode) return;
    const el = e.target as HTMLInputElement;
    if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) { bursts.delete(el); return; }
    const digitKey = /^(Digit|Numpad)\d$/.test(e.code);
    // Champ de code : une touche de chiffre donne toujours son chiffre, avec ou sans Maj / Verr. Maj.
    const physical = mode === 'code' && digitKey ? e.code.slice(-1) : strokeChar(e.key, e.code, e.shiftKey);
    if (physical === null || e.key.length !== 1) { bursts.delete(el); return; } // Entrée, Effacer, flèches…
    const now = performance.now();
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const prev = bursts.get(el);
    const burst: Burst = prev && now - prev.last <= BURST_GAP_MS && prev.start + prev.typed.length === start
      ? prev : { last: now, start, typed: [], physical: [], codes: [] };
    burst.last = now;
    burst.typed.push(e.key);
    burst.physical.push(physical);
    burst.codes.push(e.code);
    // Rafale faite uniquement de touches de chiffres : un code-barres, lu en chiffres quels que soient Maj et Verr. Maj.
    if (burst.codes.every((c) => /^(Digit|Numpad)\d$/.test(c))) burst.physical = burst.codes.map((c) => c.slice(-1));
    bursts.set(el, burst);

    const digitRow = /^Digit\d$/.test(e.code) && !/^\d$/.test(e.key);
    const burstWrong = burst.physical.length >= BURST_MIN && burst.typed.some((k, i) => k !== burst.physical[i]);
    if (burstWrong) {
      // Rafale de douchette : tout ce qui a été écrit depuis son début est réécrit avec les touches physiques.
      e.preventDefault();
      const written = burst.typed.length - 1;
      replace(el, burst.start, burst.start + written + (end - start), burst.physical.join(''));
      burst.typed = [...burst.physical];
      return;
    }
    if (mode === 'code' && digitRow) {
      e.preventDefault();
      replace(el, start, end, physical);
      burst.typed[burst.typed.length - 1] = physical; // déjà écrit correctement
    }
  };

  target.addEventListener('keydown', onKeyDown, true);
  return () => target.removeEventListener('keydown', onKeyDown, true);
}
