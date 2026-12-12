import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ApiError, api } from '../api/client';
import { db } from '../db/db';
import { categoryHue, categoryPictogram } from '../lib/categoryLook';
import { hasNoBarcode, inSection, NO_BARCODE_SECTION, scannedCode, sortForGrid } from '../lib/gridSearch';
import { promoActive, promoPercent } from '../lib/promo';
import { formatQuantity, unitPrice } from '../lib/units';
import { cannotPin, pinDoneText, pinModeText, pinnedCount } from '../state/pins';
import type { Brand, Category, Product } from '../types';
import { RightMark } from './rights';
import { useRight } from './rightsContext';
import { Icon } from './ui';

interface Props {
  products: Product[];
  categories: Category[];
  brands: Brand[];
  onAdd: (p: Product) => void;
  onNewProduct: () => void; // article absent du catalogue : le créer depuis la caisse
  onScanCode: (code: string) => void; // code scanné dans la recherche + Entrée : traité comme au champ de scan
  storeId: string;
  online: boolean;
}

/** Tuiles affichées d'un coup ; la suite vient au défilement. */
const GRID_PAGE = 60;

// Une teinte par catégorie (variable CSS --hue) : les familles d'articles se repèrent d'un coup d'œil.
const hueStyle = (categoryId: string | null) => {
  const hue = categoryHue(categoryId);
  return hue === null ? undefined : ({ '--hue': hue } as CSSProperties);
};

export function ProductGrid({ products, categories, brands, onAdd, onNewProduct, onScanCode, storeId, online }: Props) {
  // null : section par défaut, « Sans code-barres » s'il y en a (on scanne le reste, on touche ceux-là), sinon « Tout ».
  const [chosen, setCategoryId] = useState<string | null>(null);
  const [brandId, setBrandId] = useState('');
  const [query, setQuery] = useState('');
  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  // Droits visibles (0.18) : création d'article, et vente d'un article en rupture (seul, avec PIN, ou non).
  const createRight = useRight('catalog.create');
  // Épingler (0.23) : mode où toucher un article l'épingle en tête de la grille, ou le détache, au lieu de l'ajouter.
  const pinRight = useRight('catalog.pin');
  const [pinMode, setPinMode] = useState(false);
  const [pinBusy, setPinBusy] = useState<string | null>(null);
  const [pinNote, setPinNote] = useState<{ text: string; bad: boolean } | null>(null);
  const pins = useMemo(() => pinnedCount(products), [products]);

  async function togglePin(p: Product) {
    const blocked = cannotPin(p, pins, online);
    if (blocked) { setPinNote({ text: blocked, bad: true }); return; }
    setPinBusy(p.id);
    try {
      const updated = await api.pinProduct(p.id, storeId, !p.pinned_at);
      const product = { ...p, ...updated, pinned_at: updated.pinned_at ?? null };
      await db.products.put({ ...product, store_id: storeId }).catch(() => {}); // la grille suit tout de suite
      setPinNote({ text: pinDoneText(product), bad: false });
    } catch (err) {
      setPinNote({ text: err instanceof ApiError ? err.message : 'Serveur injoignable : réessayez une fois en ligne.', bad: true });
    } finally {
      setPinBusy(null);
    }
  }
  const stockRight = useRight('sale.out_of_stock');
  const outLabel = stockRight.state === 'off' ? 'Rupture' : stockRight.state === 'pin' ? 'Rupture · vente avec PIN' : 'Rupture · vente permise';

  // Section « Sans code-barres » : les articles qu'on ne peut pas scanner, très vendus (pain, vrac…), à portée d'un clic.
  const noBarcodeCount = useMemo(() => products.filter((p) => p.active && hasNoBarcode(p)).length, [products]);
  const categoryId = chosen ?? (noBarcodeCount > 0 ? NO_BARCODE_SECTION : '');
  // Une recherche dans « Sans code-barres » cherche dans tout le catalogue : on n'y trouverait pas un article scanné.
  const section = categoryId === NO_BARCODE_SECTION && query.trim() ? '' : categoryId;

  const visible = useMemo(() => {
    // Sans recherche : sans code-barres puis les plus vendus ; avec : dans l'ordre des lettres tapées (« pain » → PAIN…).
    return sortForGrid(products.filter((p) =>
      p.active &&
      inSection(p, section) &&
      (!brandId || p.brand_id === brandId)), query);
  }, [products, section, brandId, query]);

  // Grille par paquets (lot 4) : 60 tuiles d'abord, la suite quand on approche du bas. Un changement de catégorie,
  // de marque ou de recherche repart du début, sans recréer les tuiles déjà là (plus de clignotement ni de lenteur).
  const filterKey = `${section}|${brandId}|${query}`;
  const [paging, setPaging] = useState({ key: filterKey, limit: GRID_PAGE });
  const limit = paging.key === filterKey ? paging.limit : GRID_PAGE;
  if (paging.key !== filterKey) setPaging({ key: filterKey, limit: GRID_PAGE });
  const gridRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => { gridRef.current?.scrollTo?.({ top: 0 }); }, [filterKey]);
  const hasMore = visible.length > limit;
  useEffect(() => {
    const sentinel = moreRef.current;
    if (!hasMore || !sentinel || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setPaging((p) => ({ ...p, limit: p.limit + GRID_PAGE }));
    }, { root: gridRef.current, rootMargin: '400px' });
    watch.observe(sentinel);
    return () => watch.disconnect();
  }, [hasMore, limit]);

  return (
    <section className="panel grid-panel">
      <div className="toolbar">
        <form className="field" role="search" onSubmit={(e) => {
          e.preventDefault();
          const code = scannedCode(query);
          if (!code) return;
          setQuery('');
          onScanCode(code);
        }}>
          <Icon name="search" />
          <input type="search" placeholder="Rechercher ou scanner…" aria-label="Rechercher un article par nom, code ou code-barres"
            value={query} onChange={(e) => setQuery(e.target.value)} />
        </form>
        {brands.length > 0 && <select className="brand-filter" value={brandId} onChange={(e) => setBrandId(e.target.value)} aria-label="Marque">
          <option value="">Marque</option>
          {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>}
        {pinRight.visible && (
          <button type="button" className={`btn secondary pin-mode ${pinMode ? 'on' : ''}`} aria-pressed={pinMode}
            onClick={() => { setPinMode((v) => !v); setPinNote(null); }}
            title="Épingler : choisir les articles affichés en tête de la grille, sur toutes les caisses du magasin"
            aria-label={pinMode ? 'Terminer l’épinglage' : 'Épingler des articles'}>
            <Icon name="pin" size={16} />{pinMode && 'Terminer'}<RightMark code="catalog.pin" />
          </button>
        )}
        {createRight.visible && (
          <button type="button" className="btn secondary new-product" onClick={onNewProduct} title="Créer un article absent du catalogue">
            <Icon name="plus" size={16} />Nouvel article<RightMark code="catalog.create" />
          </button>
        )}
      </div>
      {pinMode && (
        <p className={`pin-banner ${pinNote?.bad ? 'bad' : ''}`} role="status">
          <Icon name="pin" size={16} />{pinNote?.text ?? pinModeText(pins)}
        </p>
      )}
      {/* Grandes tuiles (interface en images) : la photo de la catégorie, sinon son pictogramme en couleur ; le nom
          en dessous pour qui sait lire. Une seule rangée qui défile au doigt. */}
      <div className="chips cat-tiles" role="group" aria-label="Catégories">
        <button type="button" className={`chip cat-tile no-barcode ${categoryId === NO_BARCODE_SECTION ? 'active' : ''}`}
          aria-pressed={categoryId === NO_BARCODE_SECTION} onClick={() => setCategoryId(NO_BARCODE_SECTION)}
          title="Articles sans code-barres : ils ne se scannent pas, on les touche ici">
          <span className="cat-pic"><Icon name="barcode" size={28} /></span>
          <span className="cat-name">Sans code-barres</span><span className="chip-count">{noBarcodeCount}</span>
        </button>
        <button type="button" className={`chip cat-tile ${categoryId === '' ? 'active' : ''}`}
          aria-pressed={categoryId === ''} onClick={() => setCategoryId('')}>
          <span className="cat-pic"><Icon name="grid" size={28} /></span><span className="cat-name">Tout</span>
        </button>
        {categories.map((c) => (
          <button key={c.id} type="button" className={`chip cat-tile ${c.image_url ? 'has-photo' : ''} ${categoryId === c.id ? 'active' : ''}`} style={hueStyle(c.id)}
            aria-pressed={categoryId === c.id} onClick={() => setCategoryId(c.id)} title={c.name}>
            {/* Photo : fond de toute la tuile, recadrée (cover) ; sans photo : pictogramme en couleur. */}
            {c.image_url ? <img className="cat-cover" src={c.image_url} alt="" loading="lazy" decoding="async" />
              : <span className="cat-pic"><Icon name={categoryPictogram(c.name)} size={28} /></span>}
            <span className="cat-name">{c.name}</span>
          </button>
        ))}
      </div>
      <div className="grid" ref={gridRef}>
        {visible.slice(0, limit).map((p) => {
          const tracked = p.stock_tracked !== false;
          const level = !tracked ? '' : p.stock <= 0 ? 'out' : p.stock <= p.stock_alert ? 'low' : '';
          const stock = tracked ? formatQuantity(p.stock, p.unit) : 'Sans stock'; // au poids : en kg
          const category = p.category_id ? categoryById.get(p.category_id) : undefined;
          return (
            <button key={p.id} type="button" className={`tile ${level} ${p.pinned_at ? 'pinned' : ''} ${pinMode ? 'pinning' : ''}`}
              title={pinMode ? (p.pinned_at ? 'Toucher pour détacher' : 'Toucher pour épingler') : `${p.code}${tracked ? ` · stock ${stock}` : ''}`}
              aria-pressed={pinMode ? Boolean(p.pinned_at) : undefined} disabled={pinBusy === p.id}
              onClick={() => (pinMode ? void togglePin(p) : onAdd(p))}>
              <span className={`thumb ${p.image_url ? 'photo' : p.category_id ? '' : 'plain'}`} style={hueStyle(p.category_id)}>
                {p.image_url ? <img src={p.image_url} alt="" loading="lazy" decoding="async" /> : <Icon name={categoryPictogram(category?.name)} size={30} />}
                {p.unit === 'kg' && <span className="thumb-tag">kg</span>}
                {promoActive(p) && <span className="promo-tag">-{promoPercent(p)} %</span>}
                {p.pinned_at && <span className="pin-tag" title="Épinglé en tête de la grille"><Icon name="pin" size={14} /></span>}
              </span>
              {!pinMode && <span className="add-hint" aria-hidden="true"><Icon name="plus" size={16} /></span>}
              <span className="name">{p.name}</span>
              {p.name_ar && <span className="name-ar" dir="rtl" lang="ar">{p.name_ar}</span>}
              <span className="tile-foot">
                {promoActive(p) ? (
                  <strong className="price promo" title={`Promotion -${promoPercent(p)} %`}>
                    <s className="was">{unitPrice(p.price_ttc, p.unit)}</s>{unitPrice(p.promo_price as number, p.unit)}
                  </strong>
                ) : <strong className="price">{unitPrice(p.price_ttc, p.unit)}</strong>}
                {/* Tuile épurée : le stock ne s'affiche que s'il faut y faire attention (bas ou en rupture). */}
                {level && (
                  <span className={`stock ${level}`} title={tracked ? `Stock ${stock}` : undefined}>
                    {level === 'out' ? outLabel : `Stock bas : ${stock}`}
                  </span>
                )}
              </span>
            </button>
          );
        })}
        {hasMore && <div className="grid-more" ref={moreRef} aria-hidden="true" />}
        {visible.length === 0 && (
          <p className="muted grid-empty">
            {section === NO_BARCODE_SECTION
              ? 'Aucun article sans code-barres pour l’instant. Un article créé sans code-barres, ou vendu au poids, apparaîtra ici.'
              : 'Aucun article ne correspond.'}
          </p>
        )}
      </div>
    </section>
  );
}
