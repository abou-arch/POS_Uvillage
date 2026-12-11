import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import { db } from '../db/db';
import { normalizeBarcode } from '../lib/barcode.js';
import { buildProduct, MAX_PRODUCT_NAME, type ProductErrors, type ProductForm } from '../state/newProduct';
import { matchCategory } from '../state/unknownCode';
import type { BarcodeLookup, Category, CreatedProduct, Product } from '../types';
import { Modal } from './Modal';
import { useRight, useRightsValue } from './rightsContext';
import { quantityLimit } from '../state/rights';
import { uuidv4 } from '../lib/uuid';
import { Icon } from './ui';

const LOOKUP_TIMEOUT_MS = 7_000; // le serveur répond en 6 s au plus ; la saisie reste libre pendant ce temps

// Nouvel article créé à la caisse, caissier compris (contrat 0.9). En ligne seulement : l'API donne le code IT… et
// vérifie que le code-barres n'est pas déjà pris. L'article est gardé dans le catalogue de la caisse puis ajouté au panier.
// Avec un code-barres, le serveur est interrogé : article déjà connu (pas de doublon), ou fiche proposée (nom, photo,
// catégorie) ; relié à BreakLine, l'article peut aussi être proposé en précommande.
// Stock de départ (0.19) : avec le droit d'arrivage, la quantité rangée en rayon est enregistrée avec l'article (un
// arrivage « à rattacher » pour le responsable), sans passer ensuite par le bouton « Arrivage ».
export function NewProductModal({ storeId, categories, initialBarcode = '', online = true, withQuantity = true, onCreated, onClose }: {
  storeId: string;
  categories: Category[];
  initialBarcode?: string;
  online?: boolean;
  withQuantity?: boolean; // false depuis l'arrivage : la quantité se tape dans sa liste
  onCreated: (product: CreatedProduct) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<ProductForm>({ name: '', price: '', barcode: initialBarcode, categoryId: '', unit: 'unit', quantity: '', untracked: false });
  const { rights } = useRightsValue();
  const receptionRight = useRight('stock.reception');
  const canReceive = withQuantity && receptionRight.visible;
  const receptionId = useRef(uuidv4()); // gardé pour un nouvel essai : l'arrivage n'est jamais compté deux fois
  const [errors, setErrors] = useState<ProductErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [lookup, setLookup] = useState<BarcodeLookup | null>(null);
  const [useImage, setUseImage] = useState(true);
  const [publish, setPublish] = useState(true); // proposé en précommande sur BreakLine
  const asked = useRef<string | null>(null); // dernier code demandé : pas deux fois la même recherche
  const pending = useRef<AbortController | null>(null);

  const set = (key: keyof ProductForm, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  // Recherche du code : jamais bloquante, et silencieuse en cas d'échec (hors ligne, serveur lent) : on saisit à la main.
  async function lookUp(value: string) {
    const scanned = normalizeBarcode(value);
    if (!online || !scanned.ok || !scanned.code || scanned.code === asked.current) return;
    const code = scanned.code;
    asked.current = code;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
    try {
      const found = await api.lookupBarcode(storeId, code, controller.signal);
      if (controller.signal.aborted) return;
      setLookup(found);
      const s = found.suggestion;
      if (s) {
        setForm((f) => ({
          ...f,
          name: f.name.trim() ? f.name : s.name,
          categoryId: f.categoryId || matchCategory(categories, s.category_hint) || '',
        }));
      }
    } catch {
      if (asked.current === code) asked.current = null; // réessayé au prochain « Entrée »
    } finally {
      clearTimeout(timer);
    }
  }

  useEffect(() => {
    if (initialBarcode) void lookUp(initialBarcode);
    return () => pending.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une seule recherche à l'ouverture
  }, []);

  // La fiche ne vaut que pour le code encore dans le champ.
  const current = normalizeBarcode(form.barcode);
  const fiche = lookup && current.ok && current.code === lookup.code ? lookup : null;
  const existing = fiche?.item ?? null;
  const photo = fiche?.suggestion?.image_url ?? null;
  const breaklineEnabled = lookup?.breakline_enabled ?? false;
  const canPublish = useRight('catalog.online').visible; // précommande BreakLine : permission catalog.online (0.18)

  async function addExisting(item: Product) {
    await db.products.put({ ...item, store_id: storeId }).catch(() => {}); // catalogue de la caisse en retard
    onCreated(item);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const result = buildProduct(form, storeId, {
      imageUrl: photo && useImage ? photo : null,
      ...(breaklineEnabled ? { online: canPublish && publish } : {}),
      ...(canReceive ? { reception: { id: receptionId.current, limit: quantityLimit(rights, 'stock.reception') } } : {}),
    });
    if (!result.ok) return setErrors(result.errors);
    setSaving(true);
    setFailure(null);
    try {
      const created = await api.createProduct(result.product);
      await db.products.put({ ...created, store_id: storeId }).catch(() => {}); // visible tout de suite dans la grille
      onCreated(created);
    } catch (err) {
      setFailure(err instanceof ApiError ? err.message : 'Serveur injoignable : l’article n’est pas créé. Réessayez une fois en ligne.');
      setSaving(false);
    }
  }

  return (
    <Modal title="Nouvel article" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        {existing && (
          <div className="notice" role="status">
            <Icon name="check" size={18} />
            <span>Cet article existe déjà : <strong>{existing.name}</strong>.</span>
            <button type="button" className="btn primary" onClick={() => void addExisting(existing)}>Ajouter au panier</button>
          </div>
        )}
        {fiche?.breakline_item && (
          <p className="notice" role="status">
            <Icon name="alert" size={18} />
            Article déjà dans BreakLine : {fiche.breakline_item.name} ({fiche.breakline_item.price} DH). Il arrive à la caisse
            dans un instant : rescannez-le plutôt que de le recréer.
          </p>
        )}
        <label>
          <span>Nom de l’article</span>
          <input data-autofocus maxLength={MAX_PRODUCT_NAME} autoComplete="off" value={form.name} aria-invalid={!!errors.name}
            onChange={(e) => set('name', e.target.value)} />
          {errors.name && <span className="field-error">{errors.name}</span>}
        </label>
        <label>
          <span>Vendu</span>
          <select value={form.unit} onChange={(e) => set('unit', e.target.value)}>
            <option value="unit">À la pièce</option>
            <option value="kg">Au poids (kg)</option>
          </select>
        </label>
        <label>
          <span>{form.unit === 'kg' ? 'Prix d’un kg' : 'Prix de vente'}</span>
          <span className="money">
            <input inputMode="decimal" placeholder="0,00" autoComplete="off" value={form.price} aria-invalid={!!errors.price}
              onChange={(e) => set('price', e.target.value)} />
            DH
          </span>
          {errors.price && <span className="field-error">{errors.price}</span>}
        </label>
        <label className="check">
          <input type="checkbox" checked={!!form.untracked}
            onChange={(e) => { const untracked = e.target.checked; setForm((f) => ({ ...f, untracked })); setErrors((x) => ({ ...x, quantity: undefined })); }} />
          Stock non suivi <small>(pain du jour, fait sur place) : jamais en rupture, aucun décompte</small>
        </label>
        {canReceive && !form.untracked && (
          <label>
            <span>Quantité reçue maintenant <small>facultatif : {form.unit === 'kg' ? 'le poids rangé, en kg' : 'le nombre de pièces rangées en rayon'}</small></span>
            <input inputMode="decimal" autoComplete="off" placeholder={form.unit === 'kg' ? 'Ex. : 2,5' : 'Ex. : 24'} value={form.quantity ?? ''}
              aria-invalid={!!errors.quantity} onChange={(e) => set('quantity', e.target.value)} />
            {errors.quantity
              ? <span className="field-error">{errors.quantity}</span>
              : <small>Devient le stock de l’article (un arrivage à rattacher par le responsable). Vide : l’article arrive plus tard.</small>}
          </label>
        )}
        <label>
          <span>Code-barres <small>facultatif : scannez l’article</small></span>
          <input inputMode="text" data-scan="code" autoComplete="off" value={form.barcode} aria-invalid={!!errors.barcode}
            onChange={(e) => set('barcode', e.target.value)}
            onBlur={(e) => void lookUp(e.target.value)}
            onKeyDown={(e) => {
              // La douchette termine par « Entrée » : on cherche le code au lieu d'envoyer la fiche à moitié remplie.
              if (e.key === 'Enter') { e.preventDefault(); void lookUp(e.currentTarget.value); }
            }} />
          {errors.barcode && <span className="field-error">{errors.barcode}</span>}
        </label>
        <label>
          <span>Catégorie <small>facultative</small></span>
          <select value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
            <option value="">Sans catégorie</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        {photo && (
          <label className="check suggested-photo">
            <input type="checkbox" checked={useImage} onChange={(e) => setUseImage(e.target.checked)} />
            <img src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" />
            Utiliser cette photo
          </label>
        )}
        {breaklineEnabled && canPublish && (
          <label className="check">
            <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} />
            Proposer aussi en précommande (BreakLine)
            {form.unit === 'kg' && <small>(au poids : le client commande, le prix final est fixé à la pesée)</small>}
          </label>
        )}
        {failure && <p className="alert" role="alert"><Icon name="alert" size={18} />{failure}</p>}
        <div className="modal-actions">
          <button type="button" className="btn secondary" onClick={onClose}>Annuler</button>
          <button className="btn primary" disabled={saving}>{saving ? 'Enregistrement…' : 'Créer et ajouter au panier'}</button>
        </div>
      </form>
    </Modal>
  );
}
