import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './ui';

export interface MenuItem {
  key: string;
  icon: IconName;
  label: string;
  hint?: string;
  tone?: 'money' | 'stock' | 'neutral'; // couleur de la pastille : une famille d'actions, une couleur
  mark?: ReactNode; // cadenas des droits (RightMark)
  disabled?: boolean;
  onClick: () => void;
}

// Bouton de la barre du haut qui ouvre une liste de grandes actions (icône en couleur + libellé) : la barre reste
// courte, les actions rares restent à deux touches. Se ferme au choix, à Échap ou en touchant ailleurs.
export function MenuButton({ icon, label, items }: { icon: IconName; label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  if (items.length === 0) return null;
  return (
    <div className="menu-button" ref={box}>
      <button type="button" className={`held-button ${open ? 'on' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Icon name={icon} size={18} /><span className="label">{label}</span><Icon name="chevron" size={14} />
      </button>
      {open && (
        <div className="menu-list" role="menu">
          {items.map((it) => (
            <button key={it.key} type="button" role="menuitem" disabled={it.disabled} title={it.hint}
              onClick={() => { setOpen(false); it.onClick(); }}>
              <span className={`menu-icon ${it.tone ?? 'neutral'}`}><Icon name={it.icon} size={20} /></span>
              <span className="menu-text"><strong>{it.label}</strong>{it.hint && <small>{it.hint}</small>}</span>
              {it.mark}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
