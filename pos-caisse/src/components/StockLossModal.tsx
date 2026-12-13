import { useMemo, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import { lookupScan } from '../lib/scan';
import { formatQuantity } from '../lib/units';
import { uuidv4 } from '../lib/uuid';
import { cannotLose, LOSS_REASONS, lossBody, lossConfirmText, lossDoneText, parseLoss, type LossReason } from '../state/stockLoss';
import { attachCandidates } from '../state/unknownCode';
import type { BarcodeRule, Product } from '../types';
import { Modal } from './Modal';
import { RightMark } from './rights';
import { Icon } from './ui';

/**
 * Accord d'un responsable (PIN) : demandé quand le droit stock.loss est « avec accord », ou d'office (`force`) quand la
 * quantité dépasse la limite de l'utilisateur. null : pas d'accord.
 */
export type LossApproval = (detail: string, force: boolean) => Promise<{ approvedBy: string | null } | null>;

// « Perte » (contrat 0.20) : un article cassé, périmé, abîmé ou volé sort du stock avec son motif. Une quantité
// inhabituelle demande une confirmation. En ligne seulement : la perte se compare au stock du moment.
export function StockLossModal({ storeId, products, barcodeRules, online, limit, approve, onSaved, onClose }: {
  storeId: string;
  products: Product[];
  barcodeRules: BarcodeRule[];
  online: boolean;
  /** Limite de quantité de l'utilisateur (max_quantity), au-delà de laquelle un responsable autorise ; null : aucune. */
  limit: number | null;
  approve: LossApproval;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [product, setProduct] = useState<Product | null>(null);
  const [query, setQuery] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [reason, setReason] = useState<LossReason | null>(null);
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string[]>([]);
  // Un id par perte, gardé jusqu'à l'enregistrement : un renvoi après une coupure ne sort pas le stock deux fois.
  const id = useRef(uuidv4());
  const approvedBy = useRef<string | null | undefined>(undefined);
  const quantityRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => (query.trim().length >= 2 ? attachCandidates(products, query, { withoutBarcodeFirst: false }).slice(0, 6) : []), [products, query]);

  function reset(p: Product | null) {
    setProduct(p);
    setQuery('');
    setScanError(null);
    setText('');
    setReason(null);
    setNote('');
    setConfirm(null);
    setFailure(null);
    id.current = uuidv4();
    approvedBy.current = undefined;
  }

  function choose(p: Product) {
    const problem = cannotLose(p);
    if (problem) { setScanError(problem); return; }
    reset(p);
    setTimeout(() => quantityRef.current?.focus(), 0);
  }

  function scan(e: FormEvent) {
    e.preventDefault();
    const found = lookupScan(query, products, barcodeRules);
    if (!found) return;
    if (found.kind === 'error') { setScanError(found.message); return; }
    choose(found.product);
  }

  async function save(e: FormEvent, confirmed = confirm !== null) {
    e.preventDefault();
    if (!product) return;
    const parsed = parseLoss(text, product.unit);
    if ('error' in parsed) { setFailure(parsed.error); return; }
    if (!reason) { setFailure('Choisissez le motif de la perte'); return; }
    if (reason === 'other' && note.trim() === '') { setFailure('Motif « Autre » : dites ce qui s’est passé'); return; }
    // Garde-fou : quantité inhabituelle, confirmée par un second clic.
    const ask = lossConfirmText(product, parsed.value);
    if (ask && !confirmed) { setConfirm(ask); setFailure(null); return; }
    if (approvedBy.current === undefined) {
      const overLimit = limit !== null && parsed.value > limit;
      const ok = await approve(`${product.name} : ${formatQuantity(parsed.value, product.unit)} sorti du stock`, overLimit);
      if (!ok) { setFailure('Perte non autorisée : rien n’est enregistré.'); return; }
      approvedBy.current = ok.approvedBy;
    }
    setSaving(true);
    setFailure(null);
    try {
      const res = await api.loseStock(lossBody(id.current, storeId, product.id, parsed.value, reason, note, approvedBy.current, confirmed));
      setDone((d) => [lossDoneText(res), ...d].slice(0, 5));
      onSaved();
      reset(null);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFIRM_NEEDED') {
        // Le stock du moment diffère de celui affiché : le serveur demande la confirmation.
        setConfirm(`${err.message}. C’est bien ça ?`);
      } else {
        setFailure(err instanceof ApiError ? err.message : 'Serveur injoignable : réessayez (la perte ne sera pas enregistrée deux fois).');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Perte, casse, périmé" className="reception stock-loss" onClose={onClose}>
      <ul className="tip-chips">
        <li><Icon name="barcode" size={16} />Scannez</li><li><Icon name="loss" size={16} />Motif</li><li><Icon name="check" size={16} />Sorti du stock</li>
        <li className="plain"><RightMark code="stock.loss" /></li>
      </ul>
      {!online && <p className="alert" role="status"><Icon name="alert" size={18} />Disponible une fois en ligne</p>}

      {product === null ? (
        <>
          <form className="reception-search" onSubmit={scan}>
            <label>
              <span>Article perdu : code-barres, code ou nom</span>
              <input data-autofocus data-scan="search" autoComplete="off" value={query} placeholder="Scannez ou tapez"
                onChange={(e) => { setQuery(e.target.value); setScanError(null); }} />
            </label>
          </form>
          {scanError && <p className="field-error" role="alert">{scanError}</p>}
          {matches.length > 0 && (
            <div className="choices reception-matches">
              {matches.map((p) => (
                <button key={p.id} type="button" className="choice" onClick={() => choose(p)}>
                  <span className="choice-text"><strong>{p.name}</strong><span className="muted">{p.code}</span></span>
                  <Icon name="check" size={18} />
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <form className="count-form" onSubmit={(e) => void save(e)}>
          <p className="count-product">
            <strong>{product.name}</strong>
            <span className="muted"> · {product.code} · en stock : {formatQuantity(product.stock, product.unit)}</span>
          </p>
          <label>
            <span>{product.unit === 'kg' ? 'Poids perdu (kg)' : 'Nombre de pièces perdues'}</span>
            <input ref={quantityRef} data-autofocus inputMode="decimal" autoComplete="off" value={text}
              placeholder={product.unit === 'kg' ? 'Ex. : 0,450' : 'Ex. : 2'}
              onChange={(e) => { setText(e.target.value); setFailure(null); setConfirm(null); }} />
          </label>
          {limit !== null && <p className="muted small"><Icon name="lock" size={14} /> Au-delà de {limit} : PIN d’un responsable</p>}
          <fieldset className="reasons">
            <legend>Motif de la perte</legend>
            <div className="reason-chips">
              {LOSS_REASONS.map((r) => (
                <button key={r.code} type="button" className={`chip${reason === r.code ? ' on' : ''}`} aria-pressed={reason === r.code}
                  onClick={() => { setReason(r.code); setFailure(null); }}>{r.label}</button>
              ))}
            </div>
          </fieldset>
          <label>
            <span>Précision {reason === 'other' ? '(obligatoire)' : '(facultatif)'}</span>
            <input autoComplete="off" value={note} maxLength={200} placeholder="Ex. : carton tombé à la livraison"
              onChange={(e) => { setNote(e.target.value); setFailure(null); }} />
          </label>
          {confirm && <p className="alert warn" role="alert"><Icon name="alert" size={18} />{confirm}</p>}
          {failure && <p className="alert" role="alert"><Icon name="alert" size={18} />{failure}</p>}
          <div className="modal-actions">
            <button type="button" className="btn secondary" onClick={() => reset(null)}>Autre article</button>
            <button type="submit" className="btn primary" disabled={!online || saving}>
              <Icon name="check" size={18} />{saving ? 'Enregistrement…' : confirm ? 'Oui, sortir du stock' : 'Sortir du stock'}
            </button>
          </div>
        </form>
      )}

      {done.length > 0 && (
        <ul className="count-done" role="status">
          {done.map((d, i) => <li key={i}><Icon name="check" size={16} />{d}</li>)}
        </ul>
      )}
      {product === null && (
        <div className="modal-actions">
          <button type="button" className="btn secondary" onClick={onClose}>Fermer</button>
        </div>
      )}
    </Modal>
  );
}
