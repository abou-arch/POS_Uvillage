import { useState } from 'react';
import { TIME_ZONE } from '../config/store';
import { localDateTime } from '../lib/receipt';
import { formatMad } from '../lib/totals.js';
import { filterOrders, ORDER_STATUS_LABELS, slotLabel } from '../state/breaklineOrders';
import type { BreaklineOrderSummary } from '../types';
import { Modal } from './Modal';
import { Icon } from './ui';

// Commandes BreakLine à retirer : le caissier touche la commande du client (ou la cherche par nom, téléphone, code)
// et le panier se remplit, sans rien taper. Le code scanné (QR ou code-barres) reste l'autre chemin.
export function OrdersModal({ orders, online, onTake, onClose }: {
  orders: BreaklineOrderSummary[];
  online: boolean;
  onTake: (code: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [today] = useState(() => {
    const [d, m, y] = localDateTime(new Date().toISOString(), TIME_ZONE).date.split('/');
    return `${y}-${m}-${d}`;
  });
  const shown = filterOrders(orders, query);

  return (
    <Modal title="Commandes BreakLine à retirer" className="wide" onClose={onClose}>
      <div className="orders">
        <input className="orders-search" data-autofocus autoComplete="off" value={query} aria-label="Chercher une commande"
          placeholder="Nom, téléphone ou code" onChange={(e) => setQuery(e.target.value)} />
        {!online && <p className="muted">Hors ligne : dernière liste connue. Le retrait demande la connexion au serveur.</p>}
        {shown.length === 0 ? (
          <p className="muted center">{orders.length === 0 ? 'Aucune commande à retirer.' : 'Aucune commande ne correspond.'}</p>
        ) : (
          <ul>
            {shown.map((o) => (
              <li key={o.code}>
                <button type="button" className={`order-row ${o.status}`} disabled={!online} onClick={() => onTake(o.code)}>
                  <span className="order-code">{o.code}</span>
                  <span className="order-info">
                    <strong>{o.customer || 'Client'}</strong>
                    <span className="muted">
                      {[slotLabel(o.slot, today), o.fulfillment === 'delivery' ? 'Livraison' : '',
                        o.items != null ? `${o.items} article${o.items > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className={`order-status ${o.status}`}>{ORDER_STATUS_LABELS[o.status]}</span>
                  <strong className="held-total">{o.total != null ? formatMad(o.total) : ''}</strong>
                  <Icon name="chevronRight" size={20} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
