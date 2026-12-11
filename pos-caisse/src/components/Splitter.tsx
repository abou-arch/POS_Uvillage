import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { clampCartWidth, keyCartWidth, MIN_CART } from '../state/layout';

// Barre entre l'encaissement et les articles : on la tire (souris, doigt) pour élargir ou rétrécir l'un ou l'autre ;
// flèches gauche / droite au clavier ; double-clic : partage d'origine. `main` est la zone partagée.
export function Splitter({ main, width, onChange, onReset }: {
  main: React.RefObject<HTMLElement | null>;
  width: number | null; // largeur du panier (px), null : partage d'origine
  onChange: (width: number, done: boolean) => void;
  onReset: () => void;
}) {
  const dragging = useRef(false);

  /** Largeur utile de la zone partagée (sans ses marges intérieures), et son bord gauche. */
  function area() {
    const el = main.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const left = rect.left + parseFloat(style.paddingLeft);
    const total = rect.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return { left, total };
  }

  /** Largeur actuelle du panier, lue à l'écran quand elle n'est pas encore choisie. */
  function current(): number {
    if (width !== null) return width;
    const cart = main.current?.firstElementChild;
    return cart ? cart.getBoundingClientRect().width : MIN_CART;
  }

  function move(e: PointerEvent<HTMLDivElement>, done: boolean) {
    const a = area();
    if (!a) return;
    onChange(clampCartWidth(e.clientX - a.left - 7, a.total), done);
  }

  function key(e: KeyboardEvent<HTMLDivElement>) {
    const a = area();
    if (!a) return;
    const next = keyCartWidth(e.key, current(), a.total);
    if (next === null) return;
    e.preventDefault();
    onChange(next, true);
  }

  return (
    <div className="splitter" role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="Partage entre l’encaissement et les articles : tirez, ou flèches gauche et droite"
      title="Tirez pour élargir l’encaissement ou les articles · double-clic : partage d’origine"
      aria-valuemin={MIN_CART} aria-valuenow={width ?? undefined}
      onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
      onPointerMove={(e) => { if (dragging.current) move(e, false); }}
      onPointerUp={(e) => { if (!dragging.current) return; dragging.current = false; move(e, true); }}
      onPointerCancel={() => { dragging.current = false; }}
      onDoubleClick={onReset} onKeyDown={key}>
      <span className="splitter-grip" aria-hidden="true" />
    </div>
  );
}
