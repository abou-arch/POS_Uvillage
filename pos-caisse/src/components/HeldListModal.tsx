import { useState } from 'react';
import { TIME_ZONE } from '../config/store';
import { shortDateTime } from '../lib/receipt';
import { formatMad, saleTotals } from '../lib/totals.js';
import { MAX_NOTE_LENGTH, type HeldSale } from '../state/held';
import { articleCount } from '../state/cart';
import { Modal } from './Modal';
import { RightMark } from './rights';
import { Icon } from './ui';


// Liste d'attente : reprendre un panier (confirmation si le panier en cours n'est pas vide), noter de qui il est, ou le
// supprimer. La mise en attente se fait en une touche : la note (« client parti chercher sa carte ») s'ajoute ici.
export function HeldListModal({ list, cartEmpty, onResume, onDelete, onNote, onClose }: {
  list: HeldSale[];
  cartEmpty: boolean;
  onResume: (id: string, holdCurrent: boolean) => void;
  onDelete: (id: string) => void;
  onNote: (sale: HeldSale, note: string) => void;
  onClose: () => void;
}) {
  const [confirm, setConfirm] = useState<{ id: string; kind: 'resume' | 'delete' } | null>(null);
  const [noting, setNoting] = useState<{ id: string; text: string } | null>(null);

  function resume(id: string) {
    if (cartEmpty) onResume(id, false);
    else setConfirm({ id, kind: 'resume' });
  }

  return (
    <Modal title="Liste d’attente" className="wide" onClose={onClose}>
      <div className="held">
        {list.length === 0 ? (
          <p className="muted center">Aucune vente en attente sur cette caisse.</p>
        ) : (
          <ul>
            {list.map((h, i) => {
              const articles = articleCount(h.cart.lines); // une ligne au poids compte pour un article
              const total = saleTotals(h.cart.lines, h.cart.otherCharges, h.cart.globalDiscount).ttc;
              const asking = confirm?.id === h.id ? confirm.kind : null;
              return (
                <li key={h.id}>
                  <div className="held-info">
                    <strong>{shortDateTime(h.held_at, TIME_ZONE)} · {h.cart.customer?.name ?? 'Client de passage'}</strong>
                    <span className="muted">
                      {articles.toLocaleString('fr-FR', { maximumFractionDigits: 3 })} article{articles > 1 ? 's' : ''}
                      {h.note && <> · « {h.note} »</>}
                    </span>
                    {noting?.id === h.id && (
                      <form className="held-note" onSubmit={(e) => { e.preventDefault(); onNote(h, noting.text); setNoting(null); }}>
                        <input data-autofocus autoComplete="off" maxLength={MAX_NOTE_LENGTH} value={noting.text} aria-label="Note de la vente en attente"
                          placeholder="Ex. : client parti chercher sa carte" onChange={(e) => setNoting({ id: h.id, text: e.target.value })} />
                        <button className="btn primary"><Icon name="check" size={16} />OK</button>
                      </form>
                    )}
                  </div>
                  <strong className="held-total">{formatMad(total)}</strong>
                  {asking === 'resume' ? (
                    <div className="held-confirm" role="alert">
                      <span>Le panier en cours n’est pas vide.</span>
                      <button type="button" className="btn primary" data-autofocus={i === 0 || undefined}
                        onClick={() => onResume(h.id, true)}>Mettre l’actuel en attente</button>
                      <button type="button" className="btn danger" onClick={() => onResume(h.id, false)}>Remplacer</button>
                      <button type="button" className="btn secondary" onClick={() => setConfirm(null)}>Annuler</button>
                    </div>
                  ) : asking === 'delete' ? (
                    <div className="held-confirm" role="alert">
                      <span>Supprimer cette vente en attente ?</span>
                      <button type="button" className="btn danger" onClick={() => { setConfirm(null); onDelete(h.id); }}>Supprimer</button>
                      <button type="button" className="btn secondary" onClick={() => setConfirm(null)}>Annuler</button>
                    </div>
                  ) : (
                    <div className="held-actions">
                      <button type="button" className="btn primary" data-autofocus={i === 0 || undefined}
                        onClick={() => resume(h.id)}>Reprendre</button>
                      <button type="button" className="remove note" aria-label={h.note ? 'Changer la note' : 'Ajouter une note'} title={h.note ? 'Changer la note' : 'Ajouter une note'}
                        onClick={() => setNoting(noting?.id === h.id ? null : { id: h.id, text: h.note })}><Icon name="edit" size={18} /></button>
                      <button type="button" className="remove" aria-label="Supprimer la vente en attente" title="Supprimer"
                        onClick={() => setConfirm({ id: h.id, kind: 'delete' })}><Icon name="trash" size={18} /><RightMark code="sale.delete_held" /></button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
