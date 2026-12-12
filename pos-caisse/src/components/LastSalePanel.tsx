import { formatMad } from '../lib/totals.js';
import type { LastSale } from '../state/sales';
import { ChangePieces } from './Money';
import { Icon } from './ui';

const SYNC: Record<LastSale['status'], string> = {
  sending: 'Envoi au serveur…',
  sent: 'Reçue par le serveur.',
  offline: 'Pas de connexion : la vente est gardée sur la caisse et sera envoyée plus tard.',
  rejected: 'Refusée par le serveur',
};

// Vente qui vient d'être encaissée, affichée à la place du panier vide : le rendu à donner saute aux yeux,
// et la douchette reste prête pour le client suivant.
// onPrint : ticket pas imprimé (sous le seuil) : un grand bouton l'imprime si le client le demande.
// smallest : plus petite pièce rendue (½ DH, ou 0,10 DH selon le réglage d'arrondi).
export function LastSalePanel({ last, onPrint, smallest = 50 }: { last: LastSale; onPrint?: (() => void) | null; smallest?: number }) {
  const { sale } = last;
  return (
    <div className={`last-sale ${last.status}`} role="status">
      <span className="burst"><Icon name="check" size={40} /></span>
      <strong className="title">Vente encaissée</strong>
      <span className="ticket">Ticket {sale.number}</span>
      {sale.change_given > 0 && (
        <div className="change-due"><span>Rendu à donner</span><strong>{formatMad(sale.change_given)}</strong>
          <ChangePieces amount={sale.change_given} smallest={smallest} height={52} /></div>
      )}
      <span className="muted">
        Total {formatMad(sale.totals.ttc + (sale.rounding ?? 0))}{sale.amount_received > 0 ? ` · Reçu ${formatMad(sale.amount_received)}` : ''}
      </span>
      <p className="sync">
        {SYNC[last.status]}
        {last.status === 'rejected' && ` : ${last.message}. Elle reste dans les ventes à envoyer, à faire vérifier.`}
      </p>
      {onPrint && (
        <button type="button" className="print-ticket" onClick={onPrint} aria-label="Imprimer le ticket pour le client">
          <Icon name="printer" size={26} /><span>Ticket</span>
        </button>
      )}
      <span className="muted">Scannez l’article suivant pour commencer une nouvelle vente.</span>
    </div>
  );
}

