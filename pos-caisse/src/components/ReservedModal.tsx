import { reservedMessage, type ReservedConflict } from '../state/reserved';
import { Modal } from './Modal';
import { Icon } from './ui';

// Pièce réservée par une précommande BreakLine demandée au comptoir (contrat 0.14) : le caissier décide. Confirmée, la
// vente passe et la ligne est signalée au back-office ; BreakLine prévient l'équipe que la précommande n'est plus couverte.
export function ReservedModal({ conflict, onConfirm, onClose }: { conflict: ReservedConflict; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal title="Pièce réservée en ligne" onClose={onClose}>
      <p className="alert column" role="alert">
        <span><Icon name="alert" size={18} /> {reservedMessage(conflict)}</span>
      </p>
      <p className="muted small">
        Vendre quand même prive un client BreakLine de sa commande : l’équipe sera prévenue pour le rappeler ou
        réapprovisionner.
      </p>
      <div className="modal-actions">
        <button type="button" className="btn secondary" data-autofocus onClick={onClose}>Ne pas vendre</button>
        <button type="button" className="btn primary" onClick={onConfirm}><Icon name="check" size={18} />Vendre quand même</button>
      </div>
    </Modal>
  );
}
