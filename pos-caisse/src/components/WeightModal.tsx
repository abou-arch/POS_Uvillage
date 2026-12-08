import { useState, type FormEvent } from 'react';
import { quantityDetail, unitPrice } from '../lib/units';
import { formatMad, lineTotals } from '../lib/totals.js';
import { MAX_WEIGHT_KG, readQuantity } from '../state/cart';
import type { Product } from '../types';
import { Keypad } from './Keypad';
import { Modal } from './Modal';
import { Icon } from './ui';

// Article au poids choisi sans étiquette de balance (tuile, code de base, nom) : le caissier tape le poids lu sur la
// balance, au clavier ou au pavé tactile (virgule ou point). Poids nul ou au-delà de 50 kg refusé.
const QUICK_WEIGHTS = ['0,250', '0,500', '1', '2'];
export function WeightModal({ product, onAdd, onClose }: {
  product: Product;
  onAdd: (kg: number) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  const read = readQuantity(text, 'kg');

  function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (read.quantity !== null) onAdd(read.quantity);
  }

  return (
    <Modal title={`Poids : ${product.name}`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <div className="pay-due"><span>Prix au kg</span><strong>{unitPrice(product.price_ttc, 'kg')}</strong></div>
        <label>Poids (kg)
          <input className="weight-input" data-autofocus inputMode="none" autoComplete="off" placeholder="Ex. : 1,250" value={text}
            aria-invalid={tried && read.error !== null} onChange={(e) => { setText(e.target.value); setTried(false); }} />
        </label>
        <div className="bills">
          {QUICK_WEIGHTS.map((w) => (
            <button type="button" key={w} onClick={() => { setText(w); setTried(false); }}>{w} kg</button>
          ))}
        </div>
        <Keypad value={text} label="Pavé numérique du poids" onChange={(t) => { setText(t); setTried(false); }} />
        <p className="muted small">Poids lu sur la balance, en kg (ex. 1,250 pour 1 kg 250 g) ; {MAX_WEIGHT_KG} kg au plus.</p>
        {tried && read.error && <p className="field-error" role="alert">{read.error}</p>}
        {read.quantity !== null && (
          <p className="muted small">
            {quantityDetail(read.quantity, product.price_ttc, 'kg')} = <strong>{formatMad(lineTotals(read.quantity, product.price_ttc, 0, product.tva_rate).ttc)}</strong>
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn secondary" onClick={onClose}>Annuler</button>
          <button className="btn primary"><Icon name="plus" size={18} />Ajouter au panier</button>
        </div>
      </form>
    </Modal>
  );
}
