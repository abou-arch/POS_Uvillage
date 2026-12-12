import type { ReactNode } from 'react';
import { Icon, type IconName } from './ui';

export interface MenuItem {
  key: string;
  icon: IconName;
  label: string;
  hint?: string;
  tone?: 'money' | 'stock' | 'neutral'; // couleur de la pastille : une famille d'actions, une couleur
  mark?: ReactNode; // cadenas des droits (RightMark)
  disabled?: boolean;
  iconOnly?: boolean; // libellé jamais affiché (sons) : bulle et lecteur d'écran seulement
  onClick: () => void;
}

// Actions de la barre du haut à une touche (arrivage, recompter, perte, session…) : une icône en couleur par famille ;
// le libellé s'affiche quand l'écran est assez large, sinon en bulle (et toujours lu par le lecteur d'écran).
export function TopActions({ items }: { items: MenuItem[] }) {
  if (items.length === 0) return null;
  return (
    <span className="top-actions">
      {items.map((it) => (
        <button key={it.key} type="button" className="held-button top-action" disabled={it.disabled} onClick={it.onClick}
          aria-label={it.hint ? `${it.label} : ${it.hint}` : it.label} title={it.hint ? `${it.label} — ${it.hint}` : it.label}>
          <span className={`menu-icon ${it.tone ?? 'neutral'}`}><Icon name={it.icon} size={16} /></span>
          {!it.iconOnly && <span className="label">{it.label}</span>}
          {it.mark}
        </button>
      ))}
    </span>
  );
}
