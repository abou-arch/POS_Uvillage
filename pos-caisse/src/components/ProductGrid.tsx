import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ApiError, api } from '../api/client';
import { db } from '../db/db';
import { categoryHue, categoryPictogram } from '../lib/categoryLook';
import { hasNoBarcode, inSection, NO_BARCODE_SECTION, scannedCode, sortForGrid } from '../lib/gridSearch';
import { promoActive, promoPercent } from '../lib/promo';
import { canSellOut, soldOutBadge, soldOutLeft } from '../lib/soldOut';
import { formatQuantity, unitPrice } from '../lib/units';
import { categoryPinDoneText, MAX_CATEGORY_PINS, movePinId, orderCategories, pinDoneText, pinModeText, shownPinIds, togglePinId, withPersonalPins } from '../state/pins';
import { usePersonalPins } from '../state/usePersonalPins';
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
  userId: string; // épingles personnelles (0.32) : celles du caissier connecté
  online: boolean;
}

/** Tuiles affichées d'un coup ; la suite vient au défilement. */
const GRID_PAGE = 60;

// Une teinte par catégorie (variable CSS --hue) : les familles d'articles se repèrent d'un coup d'œil.
const hueStyle = (categoryId: string | null) => {
  const hue = categoryHue(categoryId);
  return hue === null ? undefined : ({ '--hue': hue } as CSSProperties);
};

export function ProductGrid({ products: catalog, categories: allCategories, brands, onAdd, onNewProduct, onScanCode, storeId, userId, online }: Props) {
  // null : section par défaut, « Sans code-barres » s'il y en a (on scanne le reste, on touche ceux-là), sinon « Tout ».
  const [chosen, setCategoryId] = useState<string | null>(null);
  const [brandId, setBrandId] = useState('');
  const [query, setQuery] = useState('');
  const categoryById = useMemo(() => new Map(allCategories.map((c) => [c.id, c])), [allCategories]);
  // Droits visibles (0.18) : création d'article, et vente d'un article en rupture (seul, avec PIN, ou non).
  const createRight = useRight('catalog.create');
  // Épingles personnelles (0.32) : chaque caissier choisit et range les siennes, sans droit particulier. Tant qu'il
  // n'a rien choisi, sa grille montre celles du magasin (0.23), que le responsable (catalog.pin) peut proposer à tous.
  const personal = usePersonalPins(userId, storeId, online);
  const products = useMemo(() => withPersonalPins(catalog, personal.ids), [catalog, personal.ids]);
  const byId = useMemo(() => new Map(catalog.map((p) => [p.id, p])), [catalog]);
  const pinIds = useMemo(() => shownPinIds(personal.ids, catalog).filter((id) => byId.get(id)?.active), [personal.ids, catalog, byId]);
  const pinRight = useRight('catalog.pin');
  const [pinMode, setPinMode] = useState(false);
  const [pinNote, setPinNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [sharing, setSharing] = useState(false);

  function togglePin(p: Product) {
    const { ids, error } = togglePinId(pinIds, p.id);
    if (error) { setPinNote({ text: error, bad: true }); return; }
    personal.change(ids);
    setPinNote({ text: pinDoneText(p.name, ids.includes(p.id)), bad: false });
  }
  const movePin = (id: string, delta: -1 | 1) => { personal.change(movePinId(pinIds, id, delta)); setPinNote(null); };

  // Catégories épinglées (0.33) : en tête de la rangée de tuiles, dans l'ordre du caissier ; en mode « Mes épingles »,
  // toucher une catégorie l'épingle ou la détache au lieu de l'ouvrir.
  const categories = useMemo(() => orderCategories(allCategories, personal.cats), [allCategories, personal.cats]);
  const catById = categoryById;
  const catPins = useMemo(() => (personal.cats ?? []).filter((id) => catById.has(id)), [personal.cats, catById]);
  function toggleCategoryPin(c: Category) {
    const { ids, error } = togglePinId(catPins, c.id, MAX_CATEGORY_PINS, 'catégories épinglées', 'une');
    if (error) { setPinNote({ text: error, bad: true }); return; }
    personal.changeCategories(ids);
    setPinNote({ text: categoryPinDoneText(c.name, ids.includes(c.id)), bad: false });
  }
  const moveCategoryPin = (id: string, delta: -1 | 1) => { personal.changeCategories(movePinId(catPins, id, delta)); setPinNote(null); };

  // Responsable : ses épingles deviennent celles du magasin, montrées aux caissiers qui n'ont rien choisi. Toutes
  // détachées puis épinglées dans l'ordre, pour que l'ordre du magasin (date d'épinglage) soit le sien.
  async function shareWithStore() {
    if (!online) { setPinNote({ text: 'Proposer au magasin demande la connexion au serveur.', bad: true }); return; }
    setSharing(true);
    try {
      const steps: [string, boolean][] = [
        ...catalog.filter((p) => p.pinned_at).map((p) => [p.id, false] as [string, boolean]),
        ...pinIds.map((id) => [id, true] as [string, boolean]),
      ];
      for (const [id, pinned] of steps) {
        const updated = await api.pinProduct(id, storeId, pinned);
        const before = byId.get(id);
        if (before) await db.products.put({ ...before, ...updated, pinned_at: updated.pinned_at ?? null, store_id: storeId }).catch(() => {});
      }
      setPinNote({ text: 'Épingles proposées à tout le magasin : les caissiers qui n’ont pas choisi les leurs les voient.', bad: false });
    } catch (err) {
      setPinNote({ text: err instanceof ApiError ? err.message : 'Serveur injoignable : réessayez une fois en ligne.', bad: true });
    } finally {
      setSharing(false);
    }
  }
  // Pain épuisé pour l'instant (0.37) : un toucher sur la tuile, retour automatique à l'heure donnée par le serveur.
  // L'horloge avance toutes les 30 s pour le compte à rebours et le retour de la tuile.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const [soldBusy, setSoldBusy] = useState<string | null>(null);
  const [soldNote, setSoldNote] = useState<string | null>(null);
  async function markSoldOut(p: Product, soldOut: boolean) {
    if (!online) { setSoldNote('Hors ligne : réessayez une fois la connexion revenue.'); return; }
    setSoldBusy(p.id);
    setSoldNote(null);
    try {
      const updated = await api.setSoldOut(p.id, storeId, soldOut);
      await db.products.put({ ...p, ...updated, sold_out_until: updated.sold_out_until ?? null, store_id: storeId });
      setNow(Date.now());
    } catch (err) {
      setSoldNote(err instanceof ApiError ? err.message : 'Serveur injoignable : réessayez.');
    } finally {
      setSoldBusy(null);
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
          <input type="search" inputMode="none" data-vkb-tap placeholder="Rechercher ou scanner…" aria-label="Rechercher un article par nom, code ou code-barres"
            value={query} onChange={(e) => setQuery(e.target.value)} />
        </form>
        {brands.length > 0 && <select className="brand-filter" value={brandId} onChange={(e) => { setBrandId(e.target.value); document.getElementById('scan')?.focus(); }} aria-label="Marque">
          <option value="">Marque</option>
          {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>}
        <button type="button" className={`btn secondary pin-mode ${pinMode ? 'on' : ''}`} aria-pressed={pinMode}
          onClick={() => { setPinMode((v) => !v); setPinNote(null); }}
          title="Mes épingles : choisir et ranger les articles affichés en tête de votre grille"
          aria-label={pinMode ? 'Terminer l’épinglage' : 'Mes épingles'}>
          <Icon name="pin" size={16} />{pinMode && 'Terminer'}
        </button>
        {createRight.visible && (
          <button type="button" className="btn secondary new-product" onClick={onNewProduct} title="Créer un article absent du catalogue">
            <Icon name="plus" size={16} />Nouvel article<RightMark code="catalog.create" />
          </button>
        )}
      </div>
      {pinMode && (
        <div className="pin-editor">
          <p className={`pin-banner ${pinNote?.bad ? 'bad' : ''}`} role="status">
            <Icon name="pin" size={16} />{pinNote?.text ?? pinModeText(pinIds.length)}
          </p>
          {catPins.length > 0 && (
            <ol className="pin-order categories" aria-label="Ordre de mes catégories épinglées">
              {catPins.map((id, i) => (
                <li key={id}>
                  <button type="button" disabled={i === 0} onClick={() => moveCategoryPin(id, -1)}
                    aria-label={`Avancer la catégorie ${catById.get(id)?.name ?? ''}`} title="Avancer"><Icon name="chevronLeft" size={16} /></button>
                  <span><Icon name="grid" size={13} />{catById.get(id)?.name}</span>
                  <button type="button" disabled={i === catPins.length - 1} onClick={() => moveCategoryPin(id, 1)}
                    aria-label={`Reculer la catégorie ${catById.get(id)?.name ?? ''}`} title="Reculer"><Icon name="chevronRight" size={16} /></button>
                  <button type="button" onClick={() => toggleCategoryPin(catById.get(id) as Category)}
                    aria-label={`Détacher la catégorie ${catById.get(id)?.name ?? ''}`} title="Détacher"><Icon name="x" size={16} /></button>
                </li>
              ))}
            </ol>
          )}
          {pinIds.length > 0 && (
            <ol className="pin-order" aria-label="Ordre de mes épingles">
              {pinIds.map((id, i) => (
                <li key={id}>
                  <button type="button" disabled={i === 0} onClick={() => movePin(id, -1)}
                    aria-label={`Avancer ${byId.get(id)?.name ?? ''}`} title="Avancer"><Icon name="chevronLeft" size={16} /></button>
                  <span>{byId.get(id)?.name}</span>
                  <button type="button" disabled={i === pinIds.length - 1} onClick={() => movePin(id, 1)}
                    aria-label={`Reculer ${byId.get(id)?.name ?? ''}`} title="Reculer"><Icon name="chevronRight" size={16} /></button>
                  <button type="button" onClick={() => togglePin(byId.get(id) as Product)}
                    aria-label={`Détacher ${byId.get(id)?.name ?? ''}`} title="Détacher"><Icon name="x" size={16} /></button>
                </li>
              ))}
            </ol>
          )}
          {pinRight.visible && (
            <button type="button" className="btn secondary pin-share" disabled={sharing} onClick={() => void shareWithStore()}
              title="Montrer ces épingles aux caissiers qui n’ont pas encore choisi les leurs">
              {sharing ? 'Envoi…' : 'Proposer à tout le magasin'}<RightMark code="catalog.pin" />
            </button>
          )}
        </div>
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
          <button key={c.id} type="button" style={hueStyle(c.id)} title={pinMode ? (catPins.includes(c.id) ? 'Toucher pour détacher' : 'Toucher pour épingler') : c.name}
            className={`chip cat-tile ${c.image_url ? 'has-photo' : ''} ${categoryId === c.id && !pinMode ? 'active' : ''} ${catPins.includes(c.id) ? 'pinned' : ''} ${pinMode ? 'pinning' : ''}`}
            aria-pressed={pinMode ? catPins.includes(c.id) : categoryId === c.id}
            onClick={() => (pinMode ? toggleCategoryPin(c) : setCategoryId(c.id))}>
            {catPins.includes(c.id) && <span className="pin-tag" title="Catégorie épinglée"><Icon name="pin" size={12} /></span>}
            {/* Photo : fond de toute la tuile, recadrée (cover) ; sans photo : pictogramme en couleur. */}
            {c.image_url ? <img className="cat-cover" src={c.image_url} alt="" loading="lazy" decoding="async" />
              : <span className="cat-pic"><Icon name={categoryPictogram(c.name)} size={28} /></span>}
            <span className="cat-name">{c.name}</span>
          </button>
        ))}
      </div>
      {soldNote && <p className="pin-banner bad" role="status"><Icon name="clock" size={16} />{soldNote}</p>}
      <div className="grid" ref={gridRef}>
        {visible.slice(0, limit).map((p) => {
          const tracked = p.stock_tracked !== false;
          const level = !tracked ? '' : p.stock <= 0 ? 'out' : p.stock <= p.stock_alert ? 'low' : '';
          const stock = tracked ? formatQuantity(p.stock, p.unit) : 'Sans stock'; // au poids : en kg
          const category = p.category_id ? categoryById.get(p.category_id) : undefined;
          const left = canSellOut(p) ? soldOutLeft(p, now) : null;
          const tile = (
            <button key={p.id} type="button" className={`tile ${level} ${p.pinned_at ? 'pinned' : ''} ${pinMode ? 'pinning' : ''} ${left !== null ? 'sold-out' : ''}`}
              title={pinMode ? (p.pinned_at ? 'Toucher pour détacher' : 'Toucher pour épingler') : `${p.code}${tracked ? ` · stock ${stock}` : ''}`}
              aria-pressed={pinMode ? Boolean(p.pinned_at) : undefined}
              onClick={() => {
                if (pinMode) { togglePin(p); return; }
                onAdd(p);
                setQuery(''); // article trouvé et ajouté : la recherche repart de zéro pour le suivant
              }}>
              <span className={`thumb ${p.image_url ? 'photo' : p.category_id ? '' : 'plain'}`} style={hueStyle(p.category_id)}>
                {p.image_url ? <img src={p.image_url} alt="" loading="lazy" decoding="async" /> : <Icon name={categoryPictogram(category?.name)} size={30} />}
                {p.unit === 'kg' && <span className="thumb-tag">kg</span>}
                {promoActive(p) && <span className="promo-tag">-{promoPercent(p)} %</span>}
                {p.pinned_at && <span className="pin-tag" title="Épinglé en tête de votre grille"><Icon name="pin" size={14} /></span>}
                {left !== null && (
                  <span className="sold-out-tag" title="Épuisé : revient tout seul">
                    <Icon name="clock" size={12} />{soldOutBadge(left)}
                  </span>
                )}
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
          if (!canSellOut(p) || pinMode) return tile;
          // Article non compté (pain) : « Épuisé » d'un toucher ; épuisé, « + » prolonge et « De retour » l'efface.
          const busy = soldBusy === p.id;
          return (
            <div key={p.id} className={`tile-wrap ${left !== null ? 'sold-out' : ''}`}>
              {tile}
              <div className="sold-out-tools">
                {left === null ? (
                  <button type="button" className="sold-out-btn" disabled={busy} onClick={() => void markSoldOut(p, true)}
                    title="Plus rien : épuisé pour l’instant, revient tout seul" aria-label={`${p.name} : épuisé`}>
                    <Icon name="x" size={14} />Épuisé
                  </button>
                ) : (
                  <>
                    <button type="button" className="sold-out-btn" disabled={busy} onClick={() => void markSoldOut(p, true)}
                      title="Toujours pas arrivé : prolonger" aria-label={`${p.name} : prolonger`}>
                      <Icon name="clock" size={14} />+
                    </button>
                    <button type="button" className="sold-out-btn back" disabled={busy} onClick={() => void markSoldOut(p, false)}
                      title="C’est arrivé : de nouveau en vente en ligne" aria-label={`${p.name} : de retour`}>
                      <Icon name="check" size={14} />De retour
                    </button>
                  </>
                )}
              </div>
            </div>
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
