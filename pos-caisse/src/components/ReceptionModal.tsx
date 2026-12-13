import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import { TIME_ZONE } from '../config/store';
import { lookupScan } from '../lib/scan';
import { formatQuantity } from '../lib/units';
import { uuidv4 } from '../lib/uuid';
import { receiptDate } from '../lib/receipt';
import {
  addProduct, cannotReceive, receptionBody, receptionError, receptionSummary, removeLine, setQuantityText, type ReceptionLine,
} from '../state/reception';
import { attachCandidates } from '../state/unknownCode';
import type { BarcodeRule, Category, Product, Reception } from '../types';
import { Modal } from './Modal';
import { NewProductModal } from './NewProductModal';
import { useRight, useRightsValue } from './rightsContext';
import { quantityLimit } from '../state/rights';
import { scannedCode } from '../lib/gridSearch';
import { Icon } from './ui';

const MAX_TEXT_LENGTH = 100;

// Arrivage d'un fournisseur en l'absence du responsable du stock (contrat 0.14) : le caissier scanne ce qu'il range,
// le stock monte tout de suite à la caisse et sur BreakLine. Un responsable le rattache ensuite à la facture au
// back-office. En ligne seulement : c'est le serveur qui compte le stock et le transmet à BreakLine.
export function ReceptionModal({ storeId, products, categories, barcodeRules, online, onSaved, onClose }: {
  storeId: string;
  products: Product[];
  categories: Category[];
  barcodeRules: BarcodeRule[];
  online: boolean;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [lines, setLines] = useState<ReceptionLine[]>([]);
  const [query, setQuery] = useState('');
  const [supplier, setSupplier] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [recent, setRecent] = useState<Reception[] | null>(null);
  // Un id par arrivage, gardé tant qu'il n'est pas enregistré : un renvoi après une coupure ne compte pas deux fois.
  const id = useRef(uuidv4());
  // Code inconnu (0.19) : l'article se crée ici même, puis s'ajoute à la liste ; la quantité se tape dans la liste.
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const canCreate = useRight('catalog.create').visible;
  const { rights } = useRightsValue();
  const limit = quantityLimit(rights, 'stock.reception');
  const searchRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => (query.trim().length >= 2 ? attachCandidates(products, query, { withoutBarcodeFirst: false }).slice(0, 6) : []), [products, query]);
  const summary = receptionSummary(lines);

  useEffect(() => {
    if (!online) return;
    let live = true;
    api.receptions(storeId).then((list) => { if (live) setRecent(list); }).catch(() => {});
    return () => { live = false; };
  }, [storeId, online, done]);

  function add(product: Product, quantity?: number) {
    const problem = cannotReceive(product);
    if (problem) { setScanError(problem); return; }
    setLines((l) => addProduct(l, product, quantity));
    setQuery('');
    setScanError(null);
    setDone(null);
    searchRef.current?.focus();
  }

  // Entrée dans le champ de recherche (douchette ou clavier) : code-barres, code IT, étiquette de la balance, nom.
  function scan(e: FormEvent) {
    e.preventDefault();
    const found = lookupScan(query, products, barcodeRules);
    if (!found) return;
    if (found.kind === 'error') {
      setScanError(canCreate ? `${found.message} : créez-le, il s’ajoute à l’arrivage.` : `${found.message} : un responsable doit d’abord le créer.`);
      setUnknownCode(canCreate ? (scannedCode(query) ?? '') : null); // nom tapé : article créé sans code-barres
      return;
    }
    setUnknownCode(null);
    add(found.product, found.kind === 'weighed' ? found.quantity : undefined);
  }

  async function save() {
    const error = receptionError(lines, limit);
    if (error) { setFailure(error); return; }
    setSaving(true);
    setFailure(null);
    try {
      const res = await api.createReception(receptionBody(id.current, storeId, lines, supplier, ''));
      setDone(res.status === 'duplicate'
        ? `Arrivage ${res.reception.number} déjà enregistré : rien n’a été compté deux fois.`
        : `Arrivage ${res.reception.number} enregistré : le stock est à jour, et BreakLine le reçoit dans la minute.`);
      id.current = uuidv4();
      setLines([]);
      setSupplier('');
      onSaved();
    } catch (err) {
      setFailure(err instanceof ApiError
        ? err.message
        : 'Serveur injoignable : rien n’est perdu, réessayez (l’arrivage ne sera pas compté deux fois).');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Arrivage d’un fournisseur" className="reception" onClose={onClose}>
      <ul className="tip-chips">
        <li><Icon name="barcode" size={16} />1 scan = 1 pièce</li><li><Icon name="edit" size={16} />ou tapez la quantité</li><li><Icon name="truck" size={16} />En stock tout de suite</li>
      </ul>
      {!online && <p className="alert" role="status"><Icon name="alert" size={18} />Disponible une fois en ligne.</p>}
      <form className="reception-search" onSubmit={scan}>
        <label>
          <span>Code-barres, code ou nom de l’article</span>
          <input ref={searchRef} data-autofocus data-scan="search" autoComplete="off" value={query} placeholder="Scannez ou tapez"
            onChange={(e) => { setQuery(e.target.value); setScanError(null); setUnknownCode(null); }} />
        </label>
      </form>
      {scanError && <p className="field-error" role="alert">{scanError}</p>}
      {unknownCode !== null && (
        <div className="scan-unknown">
          <button type="button" className="btn primary" onClick={() => setCreating(unknownCode)}>
            <Icon name="plus" size={16} />Créer l’article{unknownCode ? ` ${unknownCode}` : ''}
          </button>
        </div>
      )}
      {limit !== null && <p className="muted small"><Icon name="lock" size={14} /> {limit} au plus par article ; au-delà : un responsable</p>}
      {matches.length > 0 && (
        <div className="choices reception-matches">
          {matches.map((p) => (
            <button key={p.id} type="button" className="choice" onClick={() => add(p)}>
              <span className="choice-text">
                <strong>{p.name}</strong>
                <span className="muted">{p.code} · en stock : {formatQuantity(p.stock, p.unit)}</span>
              </span>
              <Icon name="plus" size={18} />
            </button>
          ))}
        </div>
      )}

      {lines.length > 0 && (
        <ul className="reception-lines">
          {lines.map((l) => (
            <li key={l.product_id}>
              <span className="choice-text"><strong>{l.name}</strong><span className="muted">{l.code}</span></span>
              <span className={`stepper${l.unit === 'kg' ? ' weight' : ''}`}>
                <input inputMode="decimal" autoComplete="off" aria-label={`Quantité de ${l.name}`} value={l.text}
                  onChange={(e) => setLines((all) => setQuantityText(all, l.product_id, e.target.value))} />
              </span>
              <span className="muted small">{l.unit === 'kg' ? 'kg' : 'pièce(s)'}</span>
              <button type="button" className="btn ghost" aria-label={`Retirer ${l.name}`}
                onClick={() => setLines((all) => removeLine(all, l.product_id))}><Icon name="trash" size={18} /></button>
            </li>
          ))}
        </ul>
      )}

      <label>
        <span>Fournisseur <small>(facultatif)</small></span>
        <input value={supplier} maxLength={MAX_TEXT_LENGTH} autoComplete="off" placeholder="Ex. : Centrale Laitière"
          onChange={(e) => setSupplier(e.target.value)} />
      </label>

      {failure && <p className="alert" role="alert"><Icon name="alert" size={18} />{failure}</p>}
      {done && <p className="success" role="status"><Icon name="check" size={18} />{done}</p>}

      <div className="modal-actions">
        <span className="muted small">
          {summary.articles} article{summary.articles > 1 ? 's' : ''}
          {summary.pieces > 0 && ` · ${summary.pieces} pièce${summary.pieces > 1 ? 's' : ''}`}
          {summary.kg > 0 && ` · ${formatQuantity(summary.kg, 'kg')}`}
        </span>
        <button type="button" className="btn secondary" onClick={onClose}>Fermer</button>
        <button type="button" className="btn primary" disabled={!online || saving || lines.length === 0} onClick={() => void save()}>
          <Icon name="check" size={18} />{saving ? 'Enregistrement…' : 'Enregistrer l’arrivage'}
        </button>
      </div>

      {recent && recent.length > 0 && (
        <details className="reception-recent">
          <summary>Arrivages des dernières 24 h ({recent.length})</summary>
          <ul>
            {recent.map((r) => (
              <li key={r.id}>
                <strong>{r.number}</strong> · {receiptDate(r.created_at, TIME_ZONE)} · {r.created_by_name}
                {r.supplier_name ? ` · ${r.supplier_name}` : ''} · {r.lines_count} article{r.lines_count > 1 ? 's' : ''}
                {r.status !== 'open' && <span className="muted"> · rattaché</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {creating !== null && (
        <NewProductModal storeId={storeId} categories={categories} initialBarcode={creating} online={online} withQuantity={false}
          onCreated={(product) => { setCreating(null); setUnknownCode(null); setScanError(null); add(product); }}
          onClose={() => { setCreating(null); searchRef.current?.focus(); }} />
      )}
    </Modal>
  );
}
