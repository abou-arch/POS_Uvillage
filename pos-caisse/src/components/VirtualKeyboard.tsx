import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { VK_DIGITS, vkBackspace, vkInsert, vkLayout, vkNextLayout, vkNextShift, vkShiftAfterKey, wantsKeyboard, type VkLayoutId, type VkShift } from '../lib/vkeyboard';
import { Icon } from './ui';
import { setKeyboardEnabled, useKeyboardEnabled } from './vkSetting';

type Field = HTMLInputElement | HTMLTextAreaElement;
const LAYOUT_KEY = 'pos.vkb.layout'; // disposition choisie par le caissier, gardée sur le poste
// Le clavier s'ouvre seulement quand on touche le champ lui-même : jamais quand la caisse y met le curseur (champ de
// scan après chaque action, fenêtre qui s'ouvre, champ Client…), pour ne pas cacher l'écran sans qu'on l'ait demandé.
const TAP_MS = 1000;

/** Valeur posée comme si elle avait été tapée : React voit l'événement « input » et met son état à jour. */
function setNative(el: Field, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Sélection lisible (null pour un champ nombre, qui n'en a pas). */
function selection(el: Field): [number | null, number | null] {
  try { return [el.selectionStart, el.selectionEnd]; } catch { return [null, null]; }
}

function readLayout(): VkLayoutId {
  try { return vkLayout(localStorage.getItem(LAYOUT_KEY)).id; } catch { return vkLayout(null).id; }
}

/**
 * Clavier à l'écran (écran tactile) : s'ouvre quand un champ de texte est touché, en bas de l'écran ; dans une fenêtre
 * (<dialog> modale, qui rend le reste de la page inactif), il s'affiche dans la fenêtre elle-même. Les touches ne
 * prennent pas le focus : le champ le garde, et le clavier physique ou la douchette marchent toujours.
 */
export function VirtualKeyboard() {
  // Désactivé sur ce poste (par défaut) : aucun écouteur, rien ne s'ouvre.
  return useKeyboardEnabled() ? <OnScreenKeyboard /> : null;
}

function OnScreenKeyboard() {
  const [field, setField] = useState<Field | null>(null);
  const [shift, setShift] = useState<VkShift>('off');
  const [layoutId, setLayoutId] = useState<VkLayoutId>(readLayout);
  const tap = useRef<{ el: EventTarget | null; at: number }>({ el: null, at: 0 });
  const box = useRef<HTMLDivElement>(null);
  const layout = vkLayout(layoutId);

  const close = useCallback(() => { setField(null); setShift((s) => (s === 'once' ? 'off' : s)); }, []); // le verrouillage reste

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      tap.current = { el: e.target, at: e.timeStamp };
      const t = e.target as HTMLElement | null;
      // Toucher ailleurs (ni le clavier, ni un champ de texte) : le clavier se range.
      if (field && t && !box.current?.contains(t) && !(t instanceof HTMLElement && wantsKeyboard(t as Field))) close();
    };
    const onFocus = (e: FocusEvent) => {
      const t = e.target;
      if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) return;
      const tapped = e.timeStamp - tap.current.at < TAP_MS && tap.current.el === t;
      if (tapped && wantsKeyboard(t)) setField(t);
      else if (field && t !== field) close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && field) close(); };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('focusin', onFocus, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [field, close]);

  // Un champ déjà focalisé, touché à nouveau (après une fermeture) : pas de nouveau focus, on l'ouvre quand même.
  useEffect(() => {
    const onUp = (e: PointerEvent) => {
      const t = e.target;
      if ((t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) && t === document.activeElement && wantsKeyboard(t)) setField(t);
    };
    document.addEventListener('pointerup', onUp, true);
    return () => document.removeEventListener('pointerup', onUp, true);
  }, []);

  // Fenêtre fermée ou champ retiré de l'écran : le clavier part avec lui. La fenêtre qui l'accueille se range en haut.
  useEffect(() => {
    if (!field) return;
    const dialog = field.closest('dialog');
    dialog?.classList.add('vkb-open');
    document.body.classList.add('vkb-open');
    const watch = new MutationObserver(() => { if (!field.isConnected) close(); });
    watch.observe(document.body, { childList: true, subtree: true });
    return () => { watch.disconnect(); dialog?.classList.remove('vkb-open'); document.body.classList.remove('vkb-open'); };
  }, [field, close]);

  // Hauteur du clavier (--vkb-h) : l'écran d'ouverture et de connexion laisse cette place en bas pour son bouton.
  useLayoutEffect(() => {
    const el = box.current;
    if (!field || !el) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty('--vkb-h', `${el.offsetHeight}px`);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    field.scrollIntoView({ block: 'nearest' });
    return () => { ro.disconnect(); root.style.removeProperty('--vkb-h'); };
  }, [field]);

  if (!field) return null;

  const type = (text: string) => {
    if (!field.isConnected) return close();
    const [a, b] = selection(field);
    const edit = vkInsert(field.value, a, b, text, field.maxLength);
    setNative(field, edit.value);
    try { field.setSelectionRange(edit.caret, edit.caret); } catch { /* champ nombre */ }
    field.focus({ preventScroll: true }); // au cas où une touche aurait pris le focus
    setShift(vkShiftAfterKey);
  };
  const back = () => {
    if (!field.isConnected) return close();
    const [a, b] = selection(field);
    const edit = vkBackspace(field.value, a, b);
    setNative(field, edit.value);
    try { field.setSelectionRange(edit.caret, edit.caret); } catch { /* champ nombre */ }
    field.focus({ preventScroll: true });
  };
  const enter = () => {
    const el = field;
    close();
    if (!el.isConnected) return;
    // Comme la touche Entrée : le champ la reçoit d'abord (scan, recherche), puis son formulaire est validé.
    const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true });
    const go = el.dispatchEvent(ev);
    if (go && el instanceof HTMLInputElement && el.form) el.form.requestSubmit();
  };
  const switchLayout = () => {
    const next = vkNextLayout(layoutId);
    setLayoutId(next);
    try { localStorage.setItem(LAYOUT_KEY, next); } catch { /* stockage indisponible : le choix vaut pour la session */ }
  };
  const key = (k: string) => (shift !== 'off' && !layout.rtl ? k.toLocaleUpperCase('fr') : k);
  // Les touches ne prennent jamais le focus : le champ garde son curseur.
  const keep = (e: React.PointerEvent | React.MouseEvent) => e.preventDefault();

  const keyboard = (
    <div className="vkb" ref={box} role="group" aria-label="Clavier à l’écran" onPointerDown={keep} onMouseDown={keep}>
      <div className="vkb-row">
        {VK_DIGITS.map((d) => <button key={d} type="button" tabIndex={-1} onClick={() => type(d)}>{d}</button>)}
        <button type="button" tabIndex={-1} className="vkb-wide" onClick={back} aria-label="Effacer"><Icon name="chevronLeft" size={20} />Effacer</button>
      </div>
      {layout.rows.map((row, i) => (
        <div className="vkb-row" key={i} dir={layout.rtl ? 'rtl' : undefined}>
          {i === layout.rows.length - 1 && !layout.rtl && (
            <button type="button" tabIndex={-1} className={`vkb-wide vkb-shift ${shift}`} onClick={() => setShift(vkNextShift)} aria-pressed={shift !== 'off'}
              aria-label={shift === 'lock' ? 'Majuscules verrouillées : toucher pour les couper' : shift === 'once' ? 'Une majuscule : toucher encore pour verrouiller' : 'Majuscule'}>
              {shift === 'lock' ? '⇪ MAJ' : 'Maj'}
            </button>
          )}
          {row.map((k) => <button key={k} type="button" tabIndex={-1} onClick={() => type(key(k))}>{key(k)}</button>)}
        </div>
      ))}
      <div className="vkb-row">
        <button type="button" tabIndex={-1} className="vkb-wide vkb-layout" onClick={switchLayout} title="Changer la disposition du clavier">
          {layout.name}
        </button>
        {layout.extra.map((k) => <button key={k} type="button" tabIndex={-1} onClick={() => type(key(k))}>{key(k)}</button>)}
        <button type="button" tabIndex={-1} className="vkb-space" onClick={() => type(' ')} aria-label="Espace">Espace</button>
        <button type="button" tabIndex={-1} className="vkb-wide vkb-enter" onClick={enter}><Icon name="check" size={18} />Entrée</button>
        <button type="button" tabIndex={-1} className="vkb-wide vkb-off" onClick={() => { close(); setKeyboardEnabled(false); }}
          title="Ne plus afficher le clavier à l’écran sur ce poste (à remettre dans « Mes droits »)">Ne plus afficher</button>
        <button type="button" tabIndex={-1} className="vkb-wide" onClick={close} aria-label="Fermer le clavier"><Icon name="x" size={18} /></button>
      </div>
    </div>
  );
  return createPortal(keyboard, field.closest('dialog') ?? document.body);
}
