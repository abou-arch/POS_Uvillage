// Articles : liste (code, unité, stock, prix d'achat et de vente, TVA, statut), fiche, création et modification.
// Toute modification part vers les caisses à leur synchronisation suivante (updated_at, contrat §3).
import { useRef, useState, type FormEvent } from 'react'
import { api, ApiError, putPhoto, qs } from '../api/client'
import { type Category, type Product, type StockMove, type Unit } from '../api/types'
import { Explain } from '../components/Explain'
import { MoveList } from '../components/MoveList'
import { PAGE_SIZE, Pager } from '../components/Pager'
import { Badge, Button, Empty, ErrorBox, Field, Icon, Loading, Modal, PageHeader, Panel, SearchInput } from '../components/ui'
import { PhotoImport } from '../components/PhotoImport'
import { OfficialPanel } from '../components/OfficialPanel'
import { shrinkPhoto } from '../lib/photos'
import { csvMad, downloadCsv, toCsv } from '../lib/csv'
import { autoCodeHint, codeMissing, codeToSend } from '../lib/productCode'
import { centsToInput, formatDateTime, formatMad, formatQuantity, parseMad, plural } from '../lib/format'
import { go, leaveNewLink, newFromLink, useApp, useDebounced, useLoad, useRight } from '../lib/hooks'
import { bigChange, priceEdit } from '../lib/priceEdit'
import { gainOf, stockTone } from '../lib/productView'

type Status = 'all' | 'active' | 'inactive' | 'low' | 'noprice' | 'kg' | 'nophoto' | 'official'

/** Code-barres accepté (EAN, QR code, code maison) ; la clé de contrôle d'un EAN est vérifiée par le serveur. */
const barcodeShape = (v: string) => /^[\x21-\x7E]{3,128}$/.test(v.replace(/\s+/g, ''))

/** Origine de l'article par rapport à BreakLine (site de précommande). */
function SourceBadge({ p, quiet = false }: { p: Product; quiet?: boolean }) {
  if (p.source === 'breakline') return <Badge tone="blue">BreakLine</Badge>
  if (p.source === 'linked') return <Badge tone="blue">Relié</Badge>
  return quiet ? null : <Badge>Caisse seulement</Badge> // dans la liste : le cas courant ne s'affiche pas
}

/** Corps complet attendu par PUT /admin/products/:id, à partir d'un article déjà chargé. */
const productBody = (p: Product, set: Partial<Product> = {}) => {
  const x = { ...p, ...set }
  return {
    code: x.code, barcode: x.barcode, name: x.name, name_ar: x.name_ar, category_id: x.category_id, brand_id: x.brand_id, price_ttc: x.price_ttc,
    cost_price: x.cost_price, tva_rate: x.tva_rate, unit: x.unit, stock_alert: x.stock_alert, expiry_date: x.expiry_date, image_url: x.image_url, active: x.active,
    stock_tracked: x.stock_tracked,
  }
}

export function ProductsPage() {
  const { storeId, me, notify } = useApp()
  const seesCost = useRight('catalog.cost') // prix d'achat : permission catalog.cost
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<Status>('active')
  const [category, setCategory] = useState('')
  const [creating, setCreating] = useState(() => newFromLink('articles')) // raccourci du tableau de bord
  const [importingPhotos, setImportingPhotos] = useState(false)
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulk, setBulk] = useState(false)
  const canPrice = useRight('catalog.price') // prix modifiable dans la liste : permission catalog.price
  const [editingPrice, setEditingPrice] = useState<string | null>(null)
  const q = useDebounced(search)
  const apiStatus = status === 'low' || status === 'kg' || status === 'nophoto' || status === 'official' ? 'active' : status === 'noprice' ? 'all' : status
  const { data, error, loading, reload } = useLoad(
    () => api.get<Product[]>(`/admin/products${qs({ search: q, status: apiStatus, category_id: category })}`),
    JSON.stringify([q, apiStatus, category]),
  )
  const categories = useLoad(() => api.get<Category[]>('/admin/categories'), 'categories')
  // Nom officiel (Open Food Facts) différent du nom de l'article : repère ✨, d'après les fiches déjà gardées par le serveur.
  const officialNames = useLoad(() => api.get<Record<string, string>>('/admin/official-names'), 'official-names').data ?? {}
  const stockOf = (p: Product) => (storeId ? p.stock_by_store[storeId] ?? 0 : p.stock_total)
  const alertOf = (p: Product) => (storeId ? p.stock_alert : p.stock_alert * me.stores.length)
  const rows = (data ?? []).filter((p) => (status !== 'low' || stockOf(p) <= alertOf(p)) && (status !== 'noprice' || p.price_ttc === 0)
    && (status !== 'kg' || p.unit === 'kg') && (status !== 'nophoto' || !p.image_url) && (status !== 'official' || p.id in officialNames))
  const page = rows.slice(offset, offset + PAGE_SIZE)
  const allOnPage = page.length > 0 && page.every((p) => selected.has(p.id))
  const filterBy = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setOffset(0); setSelected(new Set()) }

  function toggle(id: string) {
    setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }
  function togglePage() {
    setSelected((s) => { const n = new Set(s); page.forEach((p) => (allOnPage ? n.delete(p.id) : n.add(p.id))); return n })
  }

  // Prix modifié dans la liste : Entrée enregistre (et passe à la ligne suivante), Échap annule.
  // « Sans prix » : le champ est ouvert sur chaque ligne et l'article devient actif (proposé aux caisses).
  async function savePrice(p: Product, text: string): Promise<boolean> {
    const edit = priceEdit(text, p.price_ttc)
    if (edit.kind === 'none') return true
    if (edit.kind === 'invalid') { notify('Prix invalide : un montant en DH supérieur à 0, 2 décimales au plus.', 'error'); return false }
    if (bigChange(edit) && !window.confirm(`${p.name} : passer de ${formatMad(p.price_ttc)} à ${formatMad(edit.price)} (${edit.change > 0 ? '+' : ''}${edit.change} %) ?`)) return false
    const activate = status === 'noprice'
    try {
      await api.put<Product>(`/admin/products/${p.id}`, productBody(p, { price_ttc: edit.price, ...(activate ? { active: true } : {}) }))
      notify(`${p.code} : ${formatMad(edit.price)}${activate ? ', article actif.' : '. Les caisses le recevront à leur prochaine synchronisation.'}`)
      reload()
      return true
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Prix non enregistré.', 'error')
      return false
    }
  }
  function priceDone(p: Product, how: PriceDone) {
    if (how !== 'next') { setEditingPrice(null); return }
    const i = page.findIndex((x) => x.id === p.id)
    setEditingPrice(page[i + 1]?.id ?? null)
  }

  function exportCsv() {
    downloadCsv('articles.csv', toCsv(
      ['Code', 'Code-barres', 'Nom', 'Nom arabe', 'Catégorie', 'Marque', 'Unité', 'Stock', ...(seesCost ? ['Prix d’achat'] : []), 'Prix de vente TTC', 'TVA %', 'Statut'],
      rows.map((p) => [p.code, p.barcode, p.name, p.name_ar, p.category_name, p.brand_name, p.unit === 'kg' ? 'kg' : 'pièce',
        String(stockOf(p)).replace('.', ','), ...(seesCost ? [p.cost_price === null ? '' : csvMad(p.cost_price)] : []), csvMad(p.price_ttc), p.tva_rate,
        p.active ? 'Actif' : 'Inactif']),
    ))
  }

  return (
    <>
      <PageHeader title="Articles"
        actions={<>
          <Button icon="image" onClick={() => setImportingPhotos(true)}>Photos</Button>
          <Button icon="download" disabled={!rows.length} onClick={exportCsv} title="Exporter la liste (tableur)">Exporter</Button>
          <Button icon="plus" variant="primary" onClick={() => setCreating(true)}>Nouvel article</Button>
        </>} />
      <div className="toolbar">
        <SearchInput value={search} onChange={filterBy(setSearch)} placeholder="Code, nom ou code-barres" />
        <select value={category} onChange={(e) => filterBy(setCategory)(e.target.value)} aria-label="Catégorie">
          <option value="">Toutes les catégories</option>
          {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="chips icon-chips">
          {([['active', 'eye', 'En caisse'], ['low', 'alert', 'Stock bas'], ['noprice', 'coins', 'Sans prix'], ['nophoto', 'image', 'Sans photo'], ['kg', 'scale', 'Au poids'],
            ...(Object.keys(officialNames).length ? [['official', 'sparkle', 'Nom officiel'] as const] : []),
            ['inactive', 'eyeOff', 'Cachés'], ['all', 'layers', 'Tous']] as const).map(([s, icon, label]) => (
            <button key={s} type="button" className={`chip${status === s ? ' on' : ''}`} onClick={() => filterBy(setStatus)(s)}><Icon name={icon} size={14} />{label}</button>
          ))}
        </div>
        <span className="muted small">{plural(rows.length, 'article')}</span>
      </div>
      {status === 'official' && rows.length > 0 && <ul className="tip-chips">
        <li><Icon name="sparkle" size={16} />nom officiel en dessous</li><li><Icon name="arrowRight" size={16} />ouvrir l’article</li><li><Icon name="check" size={16} />Utiliser</li>
      </ul>}
      {status === 'noprice' && rows.length > 0 && <ul className="tip-chips">
        <li><Icon name="edit" size={16} />Prix + Entrée</li><li><Icon name="eye" size={16} />l’article apparaît en caisse</li>
      </ul>}
      {selected.size > 0 && (
        <div className="bulk-bar">
          <strong>{plural(selected.size, 'article')} sélectionné{selected.size > 1 ? 's' : ''}</strong>
          <Button small icon="edit" variant="primary" onClick={() => setBulk(true)}>Modifier la sélection</Button>
          {/* Une catégorie entière (ex. « Légumes ») : filtrer la liste, puis tout sélectionner. */}
          {selected.size < rows.length && (
            <Button small onClick={() => setSelected(new Set(rows.map((p) => p.id)))}>Sélectionner les {rows.length} articles de la liste</Button>
          )}
          <Button small onClick={() => setSelected(new Set())}>Désélectionner</Button>
        </div>
      )}
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      <Panel>
        {!data ? loading && <Loading /> : rows.length === 0 ? <Empty>{status === 'noprice' ? 'Tous les articles ont un prix.' : 'Aucun article trouvé.'}</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr>
                <th className="pick"><input type="checkbox" checked={allOnPage} onChange={togglePage} aria-label="Sélectionner la page" /></th>
                <th>Code</th><th>Nom</th><th>Catégorie</th><th className="num">Stock</th>{seesCost && <th className="num">Prix d’achat</th>}
                <th className="num">Prix de vente</th><th className="num">TVA</th><th></th>
              </tr></thead>
              <tbody>
                {page.map((p) => {
                  const stock = stockOf(p)
                  return (
                    <tr key={p.id} className={`clickable${p.active ? '' : ' inactive'}`} onClick={() => go(`/articles/${p.id}`)}>
                      <td className="pick" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Sélectionner ${p.code}`} />
                      </td>
                      <td className="nowrap"><a href={`#/articles/${p.id}`} onClick={(e) => e.stopPropagation()}>{p.code}</a><span className="sub">{p.barcode}</span></td>
                      <td>
                        <span className="product-cell">
                          <span className="product-thumb" aria-hidden="true">{p.image_url ? <img src={p.image_url} alt="" loading="lazy" /> : <Icon name="image" size={16} />}</span>
                          <span>{p.name}
                            {officialNames[p.id] && <span className="official-hint" title={`Nom officiel : ${officialNames[p.id]}`}><Icon name="sparkle" size={14} /></span>}
                            {p.name_ar && <span className="sub" dir="rtl">{p.name_ar}</span>}
                            {status === 'official' && officialNames[p.id] && <span className="sub official-name">{officialNames[p.id]}</span>}</span>
                        </span>
                      </td>
                      <td>{p.category_name ?? <span className="muted">—</span>}</td>
                      <td className="num">{stock <= 0 ? <Badge tone="red">{formatQuantity(stock, p.unit)}</Badge>
                        : stock <= alertOf(p) ? <Badge tone="amber">{formatQuantity(stock, p.unit)}</Badge> : formatQuantity(stock, p.unit)}</td>
                      {seesCost && <td className="num">{p.cost_price == null ? <span className="muted">—</span> : formatMad(p.cost_price)}</td>}
                      <td className="num" onClick={canPrice ? (e) => e.stopPropagation() : undefined}>
                        {canPrice && status === 'noprice' ? <PriceInput p={p} save={savePrice} />
                          : canPrice && editingPrice === p.id ? <PriceInput p={p} initial={centsToInput(p.price_ttc)} save={savePrice} onDone={(how) => priceDone(p, how)} />
                          : canPrice ? (
                            <button type="button" className="price-edit" title="Modifier le prix" aria-label={`Modifier le prix : ${p.name}`} onClick={() => setEditingPrice(p.id)}>
                              {formatMad(p.price_ttc)}<Icon name="edit" size={14} />
                            </button>
                          ) : formatMad(p.price_ttc)}
                        {p.unit === 'kg' && <span className="sub">le kg</span>}
                      </td>
                      <td className="num">{p.tva_rate} %</td>
                      {/* Liste épurée : seuls les cas à remarquer (inactif, relié à BreakLine) ont une pastille. */}
                      <td className="nowrap">{!p.active && <Badge>Caché</Badge>} <SourceBadge p={p} quiet /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager offset={offset} total={rows.length} onChange={setOffset} />
      </Panel>
      {creating && <ProductForm onClose={() => { setCreating(false); leaveNewLink('articles') }} onSaved={(p) => { setCreating(false); go(`/articles/${p.id}`) }} />}
      {importingPhotos && <PhotoImport onClose={() => setImportingPhotos(false)} onDone={reload} />}
      {bulk && <BulkEdit ids={[...selected]} onClose={() => setBulk(false)} onDone={() => { setBulk(false); setSelected(new Set()); reload() }} />}
    </>
  )
}

type PriceDone = 'saved' | 'next' | 'cancel'

/** Champ de prix dans la liste : prix actuel sélectionné, Entrée enregistre, Échap ou sortie sans changement referme. */
function PriceInput({ p, initial = '', save, onDone }: {
  p: Product; initial?: string; save: (p: Product, text: string) => Promise<boolean>; onDone?: (how: PriceDone) => void
}) {
  const [text, setText] = useState(initial)
  const busy = useRef(false) // Entrée puis perte du focus (fenêtre de confirmation) : un seul envoi
  async function commit(how: PriceDone) {
    if (busy.current) return
    busy.current = true
    const ok = await save(p, text)
    busy.current = false
    if (ok) onDone?.(how)
    else if (how === 'saved' && onDone) { setText(initial); onDone('cancel') } // sortie du champ sur une erreur : on referme
  }
  return (
    <input className="price-input" value={text} inputMode="decimal" placeholder="DH TTC" aria-label={`Prix de vente : ${p.name}`} autoFocus={!!onDone}
      onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={() => void commit('saved')}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); void commit('next') }
        if (e.key === 'Escape' && onDone) { busy.current = true; onDone('cancel') }
      }} />
  )
}

const KEEP = '__keep'

/** Modification groupée : seuls les champs changés (« ne pas changer » sinon) sont envoyés à POST /admin/products/bulk. */
function BulkEdit({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const { me, notify } = useApp()
  const categories = useLoad(() => api.get<Category[]>('/admin/categories'), 'categories')
  const brands = useLoad(() => api.get<Category[]>('/admin/brands'), 'brands')
  const [f, setF] = useState({ category_id: KEEP, brand_id: KEEP, tva_rate: KEEP, active: KEEP, unit: KEEP })
  const [kgConfirmed, setKgConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set: Record<string, unknown> = {}
  if (f.category_id !== KEEP) set.category_id = f.category_id || null
  if (f.brand_id !== KEEP) set.brand_id = f.brand_id || null
  if (f.tva_rate !== KEEP) set.tva_rate = Number(f.tva_rate)
  if (f.active !== KEEP) set.active = f.active === 'yes'
  if (f.unit === 'kg') set.unit = 'kg'
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value })) })

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      const res = await api.post<{ updated: number }>('/admin/products/bulk', { ids, set })
      notify(`${plural(res.updated, 'article')} modifié${res.updated > 1 ? 's' : ''}. Les caisses les recevront à leur prochaine synchronisation.`)
      onDone()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Modification impossible.')
      setBusy(false)
    }
  }
  return (
    <Modal title={`Modifier ${plural(ids.length, 'article')}`} onClose={onClose} footer={<>
      <Button onClick={onClose}>Annuler</Button>
      <Button variant="primary" icon="check" busy={busy} disabled={Object.keys(set).length === 0 || (f.unit === 'kg' && !kgConfirmed)} onClick={submit}>Appliquer</Button>
    </>}>
      <div className="form">
        <Field label="Catégorie">
          <select {...field('category_id')}><option value={KEEP}>Ne pas changer</option><option value="">Aucune</option>
            {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </Field>
        <Field label="Marque">
          <select {...field('brand_id')}><option value={KEEP}>Ne pas changer</option><option value="">Aucune</option>
            {brands.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </Field>
        <Field label="TVA">
          <select {...field('tva_rate')}><option value={KEEP}>Ne pas changer</option>
            {me.settings.tva_rates.map((r) => <option key={r} value={r}>{r} %</option>)}</select>
        </Field>
        <Field label="En caisse" hint="Un article à 0 DH reste caché.">
          <select {...field('active')}><option value={KEEP}>Ne pas changer</option><option value="yes">Visible en caisse</option>
            <option value="no">Caché des caisses</option></select>
        </Field>
        <Field label="Vente" hint="Fruits, légumes, olives…">
          <select {...field('unit')}><option value={KEEP}>Ne pas changer</option><option value="kg">Passer en vente au kg</option></select>
        </Field>
        {f.unit === 'kg' && (
          <label className="check form-field wide">
            <input type="checkbox" checked={kgConfirmed} onChange={(e) => setKgConfirmed(e.target.checked)} />
            Prix et stock passent au kg. Refusé si l’article a déjà été vendu à la pièce, a du stock ou vient de BreakLine.
          </label>
        )}
        {error && <p className="alert form-field wide"><Icon name="alert" />{error}</p>}
      </div>
    </Modal>
  )
}

export function ProductPage({ id }: { id: string }) {
  const { me, timeZone, notify } = useApp()
  const [sending, setSending] = useState(false)
  const { data, error, loading, reload } = useLoad(() => api.get<{ product: Product; moves: StockMove[] }>(`/admin/products/${encodeURIComponent(id)}`), id)
  const [editing, setEditing] = useState(false)
  const seesCost = useRight('catalog.cost') // prix d'achat et gagné : permission catalog.cost
  const canEdit = useRight('catalog.edit')
  const canPhoto = useRight('catalog.photo')
  const categories = useLoad(() => api.get<Category[]>('/admin/categories'), 'categories')
  if (error) return <><PageHeader title="Article" back="#/articles" /><ErrorBox error={error} onRetry={reload} /></>
  if (!data) return loading ? <Loading /> : null
  const p = data.product
  // Article du POS, à la pièce : il peut partir vers BreakLine (proposé en précommande).
  const sendable = !p.source && p.unit === 'unit' && p.active
  async function sendToBreakline() {
    setSending(true)
    try {
      await api.post(`/admin/products/${encodeURIComponent(p.id)}/breakline`, { is_online: true })
      notify('Article en file : il apparaîtra dans BreakLine à la prochaine synchronisation.')
      reload()
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Envoi impossible.', 'error')
    } finally {
      setSending(false)
    }
  }
  // Fiche officielle : chaque « Utiliser » enregistre tout de suite ce seul champ (comme une modification de la fiche).
  async function saveOfficial(set: Partial<Product>, message: string) {
    try {
      await api.put<Product>(`/admin/products/${encodeURIComponent(p.id)}`, productBody(p, set))
      notify(message)
      reload()
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Non enregistré.', 'error')
    }
  }
  async function officialPhoto() {
    try {
      await api.post(`/admin/products/${encodeURIComponent(p.id)}/official-photo`, {})
      notify('Photo officielle enregistrée : BreakLine la reçoit à la prochaine synchronisation.')
      reload()
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Photo non reprise.', 'error')
      throw e
    }
  }
  const gain = seesCost ? gainOf(p.price_ttc, p.cost_price) : null
  const promo = promoState(p)
  return (
    <>
      <PageHeader title={p.name} back="#/articles"
        actions={<>
          {sendable && <Button icon="merge" busy={sending} onClick={sendToBreakline}>Envoyer vers BreakLine</Button>}
          <a className="btn" href={`#/stock`}><Icon name="box" />Stock</a>
          <Button icon="edit" variant="primary" onClick={() => setEditing(true)}>Modifier</Button>
        </>} />
      <section className={`product-hero${p.active ? '' : ' off'}`}>
        <ProductPhoto p={p} onChanged={reload} />
        <div className="product-hero-info">
          <div className="product-price">
            {promo === 'active' ? <><b>{formatMad(p.promo_price ?? 0)}</b><s>{formatMad(p.price_ttc)}</s><Badge tone="red">Promo</Badge></>
              : <b>{formatMad(p.price_ttc)}</b>}
            {p.unit === 'kg' && <span className="muted">le kg</span>}
          </div>
          {seesCost && (
            <div className={`product-gain${gain !== null && gain < 0 ? ' bad' : ''}`}>
              <Icon name="coins" size={18} />
              {gain === null ? <span className="muted">Prix d’achat inconnu</span>
                : <span><b>{formatMad(gain)}</b> gagné{p.unit === 'kg' ? ' par kg' : ' par article'}</span>}
              <Explain term="gagne" />
            </div>
          )}
          <ul className="product-facts">
            <li><Icon name={p.unit === 'kg' ? 'scale' : 'box'} size={16} />{p.unit === 'kg' ? 'Au poids' : 'À la pièce'}</li>
            {p.category_name && <li><Icon name="tag" size={16} />{p.category_name}</li>}
            {p.brand_name && <li><Icon name="layers" size={16} />{p.brand_name}</li>}
            {p.expiry_date && <li><Icon name="calendar" size={16} />{p.expiry_date.split('-').reverse().join('/')}</li>}
            {!p.active && <li className="off"><Icon name="eyeOff" size={16} />Caché des caisses</li>}
            {p.source && <li className="blue"><Icon name="merge" size={16} />{p.source === 'linked' ? 'Relié à BreakLine' : 'Vient de BreakLine'}</li>}
          </ul>
          <p className="product-codes muted small">
            <span>{p.code}</span>{p.barcode && <span><Icon name="scan" size={14} />{p.barcode}</span>}
            {p.name_ar && <span dir="rtl">{p.name_ar}</span>}<span>TVA {p.tva_rate} %</span>
          </p>
          {p.source && <p className="muted small"><Icon name="lock" size={14} /> Nom, prix, catégorie et photo : à changer dans BreakLine.</p>}
        </div>
      </section>
      <OfficialPanel p={p} categories={categories.data ?? []} canName={canEdit && !p.source} canCategory={canEdit && !p.source}
        canPhoto={canPhoto && !p.source}
        onName={(name) => saveOfficial({ name }, `Nom changé : ${name}.`)}
        onCategory={(category_id) => saveOfficial({ category_id }, 'Catégorie changée.')}
        onPhoto={officialPhoto} />
      <div className="store-stocks">
        {me.stores.map((s) => {
          const q = p.stock_by_store[s.id] ?? 0
          return (
            <div key={s.id} className={`store-stock t-${stockTone(q, p.stock_alert, p.stock_tracked)}`}>
              <span className="store-stock-name"><Icon name="store" size={16} />{s.name}</span>
              <b>{p.stock_tracked ? formatQuantity(q, p.unit) : '∞'}</b>
              <small>{p.stock_tracked ? <>alerte à {formatQuantity(p.stock_alert, p.unit)}</> : 'stock non suivi'}</small>
            </div>
          )
        })}
      </div>
      <ProductPromo p={p} timeZone={timeZone} onChanged={reload} />
      <Panel title="Derniers mouvements">
        {data.moves.length === 0 ? <Empty icon="box">Aucun mouvement.</Empty>
          : <MoveList moves={data.moves.map((m) => ({ ...m, unit: p.unit }))} timeZone={timeZone} showName={false} showStore={me.stores.length > 1} />}
      </Panel>
      {editing && <ProductForm product={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload() }} />}
    </>
  )
}

/** Création ou modification d'un article. Prix saisis en DH, envoyés en centimes. */
export function ProductForm({ product, onClose, onSaved }: { product?: Product; onClose: () => void; onSaved: (p: Product) => void }) {
  const { me, notify } = useApp()
  const seesCost = useRight('catalog.cost')
  const categories = useLoad(() => api.get<Category[]>('/admin/categories'), 'categories')
  const brands = useLoad(() => api.get<Category[]>('/admin/brands'), 'brands')
  const rates = me.settings.tva_rates
  const [f, setF] = useState({
    code: product?.code ?? '', barcode: product?.barcode ?? '', name: product?.name ?? '', name_ar: product?.name_ar ?? '',
    category_id: product?.category_id ?? '', brand_id: product?.brand_id ?? '', price: centsToInput(product?.price_ttc),
    cost: centsToInput(product?.cost_price), tva_rate: String(product?.tva_rate ?? rates[0] ?? 20), unit: (product?.unit ?? 'unit') as Unit,
    stock_alert: String(product?.stock_alert ?? 5), expiry_date: product?.expiry_date ?? '', image_url: product?.image_url ?? '',
    active: product?.active ?? true, stock_tracked: product?.stock_tracked ?? true,
  })
  // Nouvel article : le code n'est pas saisi, le serveur donne le suivant ; « Modifier » permet d'en choisir un.
  const [codeEditing, setCodeEditing] = useState(!!product)
  const nextCode = useLoad(() => (product ? Promise.resolve(null) : api.get<{ code: string }>('/admin/products/next-code')), `next-code-${product?.id ?? 'new'}`)
  const proposed = nextCode.data?.code ?? null
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Article existant vendu à la pièce qui passe au kg : confirmation demandée (le serveur vérifie ventes et stock).
  const [kgConfirmed, setKgConfirmed] = useState(false)
  const toKg = product?.unit === 'unit' && f.unit === 'kg'
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }))
  const managed = !!product?.source // nom, prix, catégorie et photo viennent de BreakLine
  const managedHint = managed ? 'Modifiable dans BreakLine.' : undefined
  const price = parseMad(f.price)
  const cost = f.cost.trim() ? parseMad(f.cost) : null
  const alert = /^\d{1,7}$/.test(f.stock_alert) ? Number(f.stock_alert) : null
  const invalid = codeMissing(codeEditing, f.code) || !f.name.trim() || price === null || (f.cost.trim() !== '' && cost === null) || alert === null
    || (f.barcode.trim() !== '' && !barcodeShape(f.barcode)) || (toKg && !kgConfirmed)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (invalid) return
    setBusy(true)
    setError(null)
    const body = {
      code: codeToSend(codeEditing, f.code), barcode: f.barcode.trim() || null, name: f.name.trim(), name_ar: f.name_ar.trim() || null,
      category_id: f.category_id || null, brand_id: f.brand_id || null, price_ttc: price, ...(seesCost ? { cost_price: cost } : {}), tva_rate: Number(f.tva_rate),
      unit: f.unit, stock_alert: alert, expiry_date: f.expiry_date || null, image_url: f.image_url.trim() || null, active: f.active,
      stock_tracked: f.stock_tracked,
    }
    try {
      const saved = product ? await api.put<Product>(`/admin/products/${product.id}`, body) : await api.post<Product>('/admin/products', body)
      notify(product ? 'Article enregistré. Les caisses le recevront à leur prochaine synchronisation.' : `Article ${saved.code} créé.`)
      onSaved(saved)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Enregistrement impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal wide title={product ? `Modifier ${product.code}` : 'Nouvel article'} onClose={onClose} footer={<>
      <Button onClick={onClose}>Annuler</Button>
      <Button type="submit" form="product-form" variant="primary" icon="check" busy={busy} disabled={invalid}>Enregistrer</Button>
    </>}>
      <form id="product-form" className="form" onSubmit={submit}>
        <div className="form-field wide">
          <div className="segmented" role="radiogroup" aria-label="Vente">
            {([['unit', 'box', 'À la pièce'], ['kg', 'scale', 'Au poids (kg)']] as const).map(([u, icon, label]) => (
              <button key={u} type="button" role="radio" aria-checked={f.unit === u} className={f.unit === u ? 'on' : undefined} onClick={() => set('unit')(u)}>
                <Icon name={icon} size={20} />{label}</button>
            ))}
          </div>
        </div>
        {toKg && (
          <label className="check form-field wide zero-warning">
            <input type="checkbox" checked={kgConfirmed} onChange={(e) => setKgConfirmed(e.target.checked)} />
            <span>Prix et stock passent au kg. Refusé si l’article a déjà été vendu à la pièce ou a du stock.</span>
          </label>
        )}
        <Field label="Nom" hint={managedHint} wide><input value={f.name} maxLength={120} required autoFocus={!product} disabled={managed} onChange={(e) => set('name')(e.target.value)} /></Field>
        <Field label={f.unit === 'kg' ? 'Prix de vente (DH le kg)' : 'Prix de vente (DH)'} hint={managedHint} error={f.price && price === null ? 'Montant invalide' : null}>
          <input className="big-input" value={f.price} inputMode="decimal" required disabled={managed} onChange={(e) => set('price')(e.target.value)} placeholder="0,00" />
        </Field>
        {seesCost && <Field label="Prix d’achat (DH)" error={f.cost.trim() && cost === null ? 'Montant invalide' : null}
          hint={price !== null && cost !== null ? `Gagné : ${formatMad(price - cost)}${f.unit === 'kg' ? ' par kg' : ' par article'}` : 'Facultatif'}>
          <input className="big-input" value={f.cost} inputMode="decimal" onChange={(e) => set('cost')(e.target.value)} placeholder="0,00" />
        </Field>}
        <Field label="Catégorie" hint={managedHint}>
          <select value={f.category_id} disabled={managed} onChange={(e) => set('category_id')(e.target.value)}>
            <option value="">—</option>{categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Code-barres" hint={f.unit === 'kg' ? 'Code de la balance' : 'Vide : un code est créé'}
          error={f.barcode.trim() && !barcodeShape(f.barcode) ? 'Code invalide' : null}>
          <input data-scan="code" value={f.barcode} maxLength={140} placeholder="Scannez" onChange={(e) => set('barcode')(e.target.value)} />
        </Field>
        <div className="form-field wide switches">
          <label className="switch-row">
            <button type="button" role="switch" aria-checked={f.active} className="switch" onClick={() => set('active')(!f.active)}><span /></button>
            <Icon name={f.active ? 'eye' : 'eyeOff'} size={18} /><span>{f.active ? 'Visible en caisse' : 'Caché des caisses'}</span>
          </label>
          <label className="switch-row">
            <button type="button" role="switch" aria-checked={f.stock_tracked} className="switch" onClick={() => set('stock_tracked')(!f.stock_tracked)}><span /></button>
            <Icon name="box" size={18} /><span>{f.stock_tracked ? 'Stock compté' : 'Stock non compté (pain du jour…)'}</span>
          </label>
        </div>
        <details className="more form-field wide">
          <summary><Icon name="chevronRight" size={16} />Plus d’options{alert === null && <span className="field-error small"> · à corriger</span>}</summary>
          <div className="form">
            {codeEditing ? (
              <Field label="Code article" hint={product ? undefined : 'Doit être unique.'}>
                <input data-scan="code" value={f.code} maxLength={30} required onChange={(e) => set('code')(e.target.value)} placeholder="IT0001" />
              </Field>
            ) : (
              <div className="form-field auto-code">
                <span className="label">Code article</span>
                <span className="auto-code-value">
                  <strong>{proposed ?? 'Automatique'}</strong>
                  <button type="button" className="link" onClick={() => { set('code')(proposed ?? ''); setCodeEditing(true) }}>Modifier</button>
                </span>
                <span className="hint">{autoCodeHint(proposed)}</span>
              </div>
            )}
            <Field label="Nom en arabe"><input dir="rtl" value={f.name_ar} maxLength={120} onChange={(e) => set('name_ar')(e.target.value)} /></Field>
            <Field label="Marque">
              <select value={f.brand_id} onChange={(e) => set('brand_id')(e.target.value)}>
                <option value="">—</option>{brands.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="TVA">
              <select value={f.tva_rate} onChange={(e) => set('tva_rate')(e.target.value)}>
                {rates.map((r) => <option key={r} value={r}>{r} %</option>)}
              </select>
            </Field>
            <Field label="Alerte de stock à" error={alert === null ? 'Nombre entier' : null}>
              <input value={f.stock_alert} inputMode="numeric" onChange={(e) => set('stock_alert')(e.target.value)} />
            </Field>
            <Field label="Péremption"><input type="date" value={f.expiry_date} onChange={(e) => set('expiry_date')(e.target.value)} /></Field>
            <Field label="Photo (lien https)" hint={managedHint} wide><input type="url" value={f.image_url} maxLength={500} disabled={managed} onChange={(e) => set('image_url')(e.target.value)} placeholder="https://…" /></Field>
          </div>
        </details>
        {error && <p className="alert form-field wide"><Icon name="alert" />{error}</p>}
      </form>
    </Modal>
  )
}

/** Date ISO → valeur d'un champ « date et heure » (heure locale du navigateur). */
const toLocalInput = (iso: string | null | undefined) => {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

/** État d'une promotion à l'instant présent. */
function promoState(p: Product): 'none' | 'active' | 'planned' | 'over' {
  if (!p.promo_price || p.promo_price >= p.price_ttc) return 'none'
  const now = Date.now()
  if (p.promo_end && Date.parse(p.promo_end) <= now) return 'over'
  if (p.promo_start && Date.parse(p.promo_start) > now) return 'planned'
  return 'active'
}

/**
 * Promotion de l'article (contrat 0.17) : prix promo, début et fin facultatifs. Les caisses vendent au prix promo entre
 * ces dates ; BreakLine la reçoit. Modifiée des deux côtés : la dernière modification gagne.
 */
function ProductPromo({ p, timeZone, onChanged }: { p: Product; timeZone: string; onChanged: () => void }) {
  const { notify } = useApp()
  const [f, setF] = useState({ price: centsToInput(p.promo_price ?? null), start: toLocalInput(p.promo_start), end: toLocalInput(p.promo_end) })
  const [busy, setBusy] = useState(false)
  const price = f.price.trim() ? parseMad(f.price) : null
  const priceError = f.price.trim() && (price === null || price <= 0 || price >= p.price_ttc)
    ? `Montant en DH, inférieur au prix normal (${formatMad(p.price_ttc)})` : null
  const state = promoState(p)
  async function save(stop: boolean) {
    setBusy(true)
    try {
      await api.put(`/admin/products/${encodeURIComponent(p.id)}/promo`, stop || price === null ? { promo_price: null } : {
        promo_price: price,
        promo_start: f.start ? new Date(f.start).toISOString() : null,
        promo_end: f.end ? new Date(f.end).toISOString() : null,
      })
      if (stop || price === null) setF({ price: '', start: '', end: '' })
      notify(stop || price === null ? 'Promotion arrêtée : caisses et BreakLine suivent à la prochaine synchronisation.'
        : 'Promotion enregistrée : caisses et BreakLine la reçoivent à la prochaine synchronisation.')
      onChanged()
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Promotion non enregistrée.', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Panel title="Promotion" actions={state === 'active' ? <Badge tone="red">En cours</Badge> : state === 'planned' ? <Badge tone="blue">Programmée</Badge>
      : state === 'over' ? <Badge>Terminée</Badge> : null}>
      <div className="panel-body form">
        {state !== 'none' && (
          <p className="muted small form-field wide">
            {formatMad(p.promo_price ?? 0)} au lieu de {formatMad(p.price_ttc)} : {formatMad(p.price_ttc - (p.promo_price ?? 0))} de moins
            {p.promo_start && <>, du {formatDateTime(p.promo_start, timeZone)}</>}
            {p.promo_end && <>, jusqu’au {formatDateTime(p.promo_end, timeZone)}</>}
          </p>
        )}
        <Field label="Prix promo (DH)" error={priceError}>
          <input value={f.price} inputMode="decimal" onChange={(e) => setF({ ...f, price: e.target.value })} placeholder="ex. 8,50" />
        </Field>
        <Field label="Du"><input type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
        <Field label="Au"><input type="datetime-local" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field>
        <div className="form-field wide" style={{ display: 'flex', gap: 'var(--sp-2)' }}>
          <Button icon="check" small busy={busy} disabled={!!priceError || price === null} onClick={() => void save(false)}>Enregistrer la promotion</Button>
          {state !== 'none' && <Button small variant="danger" busy={busy} onClick={() => void save(true)}>Arrêter</Button>}
        </div>
      </div>
    </Panel>
  )
}

/** Photo de l'article (contrat 0.15) : changée ici une par une, ou en lot avec « Importer des photos ». */
function ProductPhoto({ p, onChanged }: { p: Product; onChanged: () => void }) {
  const { notify } = useApp()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  async function change(file: File) {
    setBusy(true)
    try {
      await putPhoto(p.code, await shrinkPhoto(file))
      notify('Photo enregistrée : BreakLine la reçoit à la prochaine synchronisation.')
      onChanged()
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Photo refusée.', 'error')
    } finally {
      setBusy(false)
    }
  }
  async function remove() {
    setBusy(true)
    try {
      await api.del(`/admin/products/${encodeURIComponent(p.id)}/photo`)
      onChanged()
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Photo non retirée.', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="product-hero-photo">
      <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void change(f) }} />
      {p.image_url
        ? <img src={p.image_url} alt={p.name} />
        : <button type="button" className="photo-add" disabled={busy} onClick={() => input.current?.click()}><Icon name="image" size={36} /><span>Ajouter une photo</span></button>}
      {p.image_url && (
        <span className="photo-tools">
          <Button icon="image" small busy={busy} title="Changer la photo" onClick={() => input.current?.click()} />
          <Button icon="trash" small title="Retirer la photo" disabled={busy} onClick={() => void remove()} />
        </span>
      )}
    </div>
  )
}
