import { useMemo, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import { lookupScan } from '../lib/scan';
import { uuidv4 } from '../lib/uuid';
import { cannotCount, countBody, countDoneText, parseCount, recountText } from '../state/stockCount';
import { attachCandidates } from '../state/unknownCode';
import type { BarcodeRule, Product } from '../types';
import { Modal } from './Modal';
import { RightMark } from './rights';
import { Icon } from './ui';

/** Accord d'un responsable (PIN) quand le droit stock.inventory est « avec accord » ; null si refusé. */
export type CountApproval = (detail: string) => Promise<{ approvedBy: string | null } | null>;

// « Recompter » (contrat 0.19) : comptage à l'aveugle d'un article en rayon. Le stock enregistré n'est jamais affiché
// avant l'enregistrement, pour que le chiffre tapé soit bien celui du rayon. Un écart important demande un second
// comptage. En ligne seulement : le serveur compare au stock du moment.
export function StockCountModal({ storeId, products, barcodeRules, online, queue: initialQueue, approve, onSaved, onClose }: {
  storeId: string;
  products: Product[];
  barcodeRules: BarcodeRule[];
  online: boolean;
  /** Articles à recompter d'office (vendus au-delà du stock) ; vide : le caissier choisit. */
  queue: Product[];
  approve: CountApproval;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [queue, setQueue] = useState<Product[]>(initialQueue.slice(1));
  const [product, setProduct] = useState<Product | null>(initialQueue[0] ?? null);
  const [query, setQuery] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [previous, setPrevious] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string[]>([]);
  // Un id par comptage, gardé jusqu'à l'enregistrement : un renvoi après une coupure ne compte pas deux fois.
  const id = useRef(uuidv4());
  // Accord du responsable gardé pour le second comptage du même article.
  const approvedBy = useRef<string | null | undefined>(undefined);
  const countRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => (query.trim().length >= 2 ? attachCandidates(products, query, { withoutBarcodeFirst: false }).slice(0, 6) : []), [products, query]);

  function choose(p: Product) {
    const problem = cannotCount(p);
    if (problem) { setScanError(problem); return; }
    setProduct(p);
    setQuery('');
    setScanError(null);
    setText('');
    setPrevious(null);
    setNotice(null);
    setFailure(null);
    id.current = uuidv4();
    approvedBy.current = undefined;
    setTimeout(() => countRef.current?.focus(), 0);
  }

  function scan(e: FormEvent) {
    e.preventDefault();
    const found = lookupScan(query, products, barcodeRules);
    if (!found) return;
    if (found.kind === 'error') { setScanError(found.message); return; }
    choose(found.product);
  }

  function next() {
    const [head, ...rest] = queue;
    setQueue(rest);
    if (head) choose(head);
    else { setProduct(null); setText(''); setPrevious(null); setNotice(null); }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!product) return;
    const parsed = parseCount(text, product.unit);
    if ('error' in parsed) { setFailure(parsed.error); return; }
    if (approvedBy.current === undefined) {
      const ok = await approve(`${product.name} : comptage en rayon`);
      if (!ok) { setFailure('Comptage non autorisé : rien n’est enregistré.'); return; }
      approvedBy.current = ok.approvedBy;
    }
    setSaving(true);
    setFailure(null);
    try {
      const res = await api.countStock(countBody(id.current, storeId, product.id, parsed.value, previous, approvedBy.current));
      setDone((d) => [countDoneText(res), ...d].slice(0, 5));
      onSaved();
      next();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'RECOUNT_NEEDED') {
        setNotice(recountText(previous === null));
        setPrevious(parsed.value);
        setText('');
        countRef.current?.focus();
      } else {
        setFailure(err instanceof ApiError ? err.message : 'Serveur injoignable : réessayez (le comptage ne sera pas enregistré deux fois).');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Recompter un article" className="reception stock-count" onClose={onClose}>
      <ul className="tip-chips">
        <li><Icon name="barcode" size={16} />Scannez</li><li><Icon name="box" size={16} />Comptez rayon + réserve</li><li><Icon name="eyeOff" size={16} />Stock caché jusqu’au comptage</li>
        <li className="plain"><RightMark code="stock.inventory" /></li>
      </ul>
      {!online && <p className="alert" role="status"><Icon name="alert" size={18} />Disponible une fois en ligne</p>}

      {product === null ? (
        <>
          <form className="reception-search" onSubmit={scan}>
            <label>
              <span>Article à recompter : code-barres, code ou nom</span>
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
            <span className="muted"> · {product.code}{queue.length > 0 ? ` · encore ${queue.length} article${queue.length > 1 ? 's' : ''} à recompter` : ''}</span>
          </p>
          {notice && <p className="alert warn" role="status"><Icon name="alert" size={18} />{notice}</p>}
          <label>
            <span>{product.unit === 'kg' ? 'Poids compté (kg)' : 'Nombre de pièces comptées'} {previous !== null && <small>(second comptage)</small>}</span>
            <input ref={countRef} data-autofocus inputMode="decimal" autoComplete="off" value={text}
              placeholder={product.unit === 'kg' ? 'Ex. : 2,350' : 'Ex. : 12 (0 si le rayon est vide)'}
              onChange={(e) => { setText(e.target.value); setFailure(null); }} />
          </label>
          {failure && <p className="alert" role="alert"><Icon name="alert" size={18} />{failure}</p>}
          <div className="modal-actions">
            <button type="button" className="btn secondary" onClick={() => (queue.length > 0 ? next() : setProduct(null))}>
              {queue.length > 0 ? 'Passer cet article' : 'Autre article'}
            </button>
            <button type="submit" className="btn primary" disabled={!online || saving}>
              <Icon name="check" size={18} />{saving ? 'Enregistrement…' : 'Valider le comptage'}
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
