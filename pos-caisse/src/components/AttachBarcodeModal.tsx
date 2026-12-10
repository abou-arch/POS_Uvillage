import { useMemo, useState } from 'react';
import { api, ApiError } from '../api/client';
import { db } from '../db/db';
import { formatMad } from '../lib/totals.js';
import { attachCandidates } from '../state/unknownCode';
import type { Product } from '../types';
import { Modal } from './Modal';
import { Icon } from './ui';

// Code scanné inconnu, mais l'article existe dans le catalogue sans code-barres (articles repris de Falcon) : le
// caissier le retrouve par son nom et lui donne ce code. Le scan suivant le trouve directement. En ligne seulement :
// le serveur vérifie que le code n'est pas déjà pris.
export function AttachBarcodeModal({ code, storeId, products, online, onAttached, onClose }: {
  code: string;
  storeId: string;
  products: Product[];
  online: boolean;
  onAttached: (product: Product) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const list = useMemo(() => attachCandidates(products, query), [products, query]);

  async function attach(p: Product) {
    setSaving(p.id);
    setFailure(null);
    try {
      const updated = await api.setBarcode(p.id, storeId, code);
      const product = { ...p, ...updated, barcode: updated.barcode ?? code };
      await db.products.put({ ...product, store_id: storeId }).catch(() => {}); // le prochain scan le trouve sur la caisse
      onAttached(product);
    } catch (err) {
      setFailure(err instanceof ApiError ? err.message : 'Serveur injoignable : le code n’est pas enregistré. Réessayez une fois en ligne.');
      setSaving(null);
    }
  }

  return (
    <Modal title={`Associer le code ${code}`} className="picker" onClose={onClose}>
      <p className="muted">Choisissez l’article qui porte ce code. Les articles sans code-barres sont en premier.</p>
      <label>
        <span>Nom ou code de l’article</span>
        <input data-autofocus data-scan="search" autoComplete="off" value={query} placeholder="ex. pain, IT0042" onChange={(e) => setQuery(e.target.value)} />
      </label>
      {!online && <p className="alert" role="status"><Icon name="alert" size={18} />Disponible une fois en ligne.</p>}
      {failure && <p className="alert" role="alert"><Icon name="alert" size={18} />{failure}</p>}
      <div className="choices attach-list">
        {list.length === 0 && <p className="muted">Aucun article trouvé.</p>}
        {list.map((p) => (
          <button key={p.id} type="button" className="choice" disabled={!online || saving !== null || p.barcode !== null} onClick={() => void attach(p)}>
            <span className="choice-text">
              <strong>{p.name}</strong>
              <span className="muted">
                {p.code} · {formatMad(p.price_ttc)}{p.barcode ? ` · a déjà le code ${p.barcode}` : ' · sans code-barres'}
              </span>
            </span>
            {saving === p.id ? <span className="muted">Enregistrement…</span> : <Icon name="check" size={18} />}
          </button>
        ))}
      </div>
    </Modal>
  );
}
