// Stock : trois gestes (Entrée de marchandise, Sortie avec son motif, Recompter), l'inventaire complet à côté, et le
// journal des mouvements en icônes. Pas de signe « moins » à taper : c'est le geste choisi qui dit le sens.
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { api, ApiError, qs } from '../api/client'
import { MOVE_LABELS, type MoveKind, type Product, type StockMove } from '../api/types'
import { PAGE_SIZE } from '../components/Pager'
import { OutOfStockPanel } from '../components/OutOfStockPanel'
import { PeriodPicker } from '../components/PeriodPicker'
import { Button, Empty, ErrorBox, Icon, Loading, Modal, PageHeader, Panel, SearchInput, type IconName } from '../components/ui'
import { formatDateTime, formatQuantity, parseMad, parseQuantity, plural } from '../lib/format'
import { go, leaveNewLink, newFromLink, useApp, useLoad, useRight } from '../lib/hooks'
import { periodRange } from '../lib/period'
import { OUT_REASONS, outNote } from '../lib/stockMoves'

/** Geste choisi : entrée (réception), sortie (ajustement négatif, motif obligatoire), recomptage (inventaire d'articles). */
type Gesture = 'in' | 'out' | 'count'
const GESTURES: { id: Gesture; icon: IconName; label: string; color: string; kind: 'receipt' | 'adjustment' | 'inventory' }[] = [
  { id: 'in', icon: 'truck', label: 'Entrée', color: 'var(--s3)', kind: 'receipt' },
  { id: 'out', icon: 'trash', label: 'Sortie', color: 'var(--s8)', kind: 'adjustment' },
  { id: 'count', icon: 'check', label: 'Recompter', color: 'var(--s1)', kind: 'inventory' },
]

const MOVE_ICONS: Record<MoveKind, IconName> = { sale: 'cart', refund: 'undo', cancel: 'x', receipt: 'truck', adjustment: 'edit', inventory: 'clipboard' }

export function StockPage() {
  const { storeId, period, timeZone, me } = useApp()
  const [kind, setKind] = useState<'' | MoveKind>('')
  const [form, setForm] = useState<Gesture | null>(() => (newFromLink('stock') ? 'in' : null)) // raccourci : entrée
  const range = periodRange(period, timeZone)
  const { data, error, loading, reload } = useLoad(
    () => api.get<StockMove[]>(`/admin/stock-moves${qs({ store_id: storeId, kind, ...range, limit: PAGE_SIZE * 4 })}`),
    JSON.stringify([storeId, kind, range]),
  )
  const multiStore = !storeId && me.stores.length > 1
  return (
    <>
      <PageHeader title="Stock" />
      <div className="gesture-row">
        {GESTURES.map((g) => (
          <button key={g.id} type="button" className="gesture" style={{ '--c': g.color } as React.CSSProperties} onClick={() => setForm(g.id)}>
            <span className="gesture-icon"><Icon name={g.icon} size={28} /></span>{g.label}
          </button>
        ))}
        <button type="button" className="gesture" style={{ '--c': 'var(--s7)' } as React.CSSProperties} onClick={() => go('/inventaires')}>
          <span className="gesture-icon"><Icon name="clipboard" size={28} /></span>Inventaire
        </button>
      </div>
      <OutOfStockPanel />
      <PeriodPicker />
      <div className="chips icon-chips">
        {([['', 'Tout'], ['receipt', 'Entrées'], ['adjustment', 'Sorties'], ['inventory', 'Comptages'], ['sale', 'Ventes'], ['refund', 'Retours'], ['cancel', 'Annulations']] as const).map(([k, label]) => (
          <button key={k} type="button" className={`chip${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}>
            {k && <Icon name={MOVE_ICONS[k]} size={14} />}{label}
          </button>
        ))}
      </div>
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      <Panel>
        {!data ? loading && <Loading /> : data.length === 0 ? <Empty icon="box">Aucun mouvement.</Empty> : (
          <ul className="moves">
            {data.map((m) => (
              <li key={m.id}>
                <span className={`move-icon k-${m.kind}`} title={MOVE_LABELS[m.kind]}><Icon name={MOVE_ICONS[m.kind]} size={18} /></span>
                <span className="move-text">
                  <a href={`#/articles/${m.product_id}`}>{m.name}</a>
                  <small>{MOVE_LABELS[m.kind]}{m.note ? ` · ${m.note}` : ''}{multiStore ? ` · ${m.store_name}` : ''}
                    {m.kind === 'sale' && m.ref_id && <> · <a href={`#/ventes/${m.ref_id}`}>ticket</a></>}</small>
                </span>
                <span className={`move-qty ${m.delta > 0 ? 'up' : m.delta < 0 ? 'down' : ''}`}>{m.delta > 0 ? '+' : ''}{formatQuantity(m.delta, m.unit)}</span>
                <span className="move-when">{formatDateTime(m.created_at, timeZone)}<small>{m.user_name ?? ''}</small></span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {form && <MoveForm gesture={form} onClose={() => { setForm(null); leaveNewLink('stock') }} onSaved={() => { setForm(null); leaveNewLink('stock'); reload() }} />}
    </>
  )
}

interface Line { product: Product; quantity: string; cost: string }

function MoveForm({ gesture, onClose, onSaved }: { gesture: Gesture; onClose: () => void; onSaved: () => void }) {
  const { me, storeId, notify } = useApp()
  const costs = useRight('catalog.cost') // prix d'achat à l'entrée : permission catalog.cost
  const g = GESTURES.find((x) => x.id === gesture)!
  const kind = g.kind
  const [store, setStore] = useState(storeId || me.stores[0]?.id || '')
  const [reason, setReason] = useState<string>('')
  const [other, setOther] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const searchBox = useRef<HTMLDivElement>(null)
  const products = useLoad(() => api.get<Product[]>('/admin/products?status=active'), 'products-active')
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (q.length < 1 || !products.data) return []
    return products.data.filter((p) => !lines.some((l) => l.product.id === p.id)
      && (p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q) || (p.barcode ?? '') === q)).slice(0, 8)
  }, [search, products.data, lines])

  const parsed = lines.map((l) => ({
    quantity: parseQuantity(l.quantity, l.product.unit, { allowZero: kind === 'inventory' }),
    cost: l.cost.trim() ? parseMad(l.cost) : null,
  }))
  const note = gesture === 'out' ? outNote(reason, other) : null
  const invalid = !store || lines.length === 0 || parsed.some((p, i) => p.quantity === null || (lines[i].cost.trim() !== '' && p.cost === null))
    || (gesture === 'out' && !note)

  function add(p: Product) {
    const stock = p.stock_by_store[store] ?? 0
    setLines((ls) => {
      // Même article scanné encore : +1 (entrée, sortie) au lieu d'une ligne de plus.
      const i = ls.findIndex((l) => l.product.id === p.id)
      if (i >= 0 && kind !== 'inventory') {
        return ls.map((l, j) => (j === i ? { ...l, quantity: String((parseQuantity(l.quantity, p.unit) ?? 0) + 1) } : l))
      }
      if (i >= 0) return ls
      return [...ls, { product: p, quantity: kind === 'inventory' ? String(stock).replace('.', ',') : p.unit === 'kg' ? '' : '1', cost: '' }]
    })
    setSearch('')
  }
  /** Entrée dans la recherche : code-barres ou code exact (douchette) ajouté tout de suite, sinon le seul résultat. */
  function onSearchKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Enter' || !products.data) return
    const q = search.trim().toLowerCase()
    const exact = products.data.find((p) => (p.barcode ?? '') === q || p.code.toLowerCase() === q)
    const pick = exact ?? (matches.length === 1 ? matches[0] : null)
    if (pick) { e.preventDefault(); add(pick) }
  }
  const update = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const step = (i: number, by: number) => {
    const l = lines[i]
    const q = parseQuantity(l.quantity, l.product.unit, { allowZero: true }) ?? 0
    update(i, { quantity: String(Math.max(kind === 'inventory' ? 0 : 1, q + by)).replace('.', ',') })
  }

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await api.post('/admin/stock-moves', {
        store_id: store, kind, note,
        lines: lines.map((l, i) => ({
          product_id: l.product.id, quantity: gesture === 'out' ? -(parsed[i].quantity ?? 0) : parsed[i].quantity,
          ...(kind === 'receipt' && costs && parsed[i].cost !== null ? { unit_cost: parsed[i].cost } : {}),
        })),
      })
      notify(`${g.label} : ${plural(lines.length, 'article')}.`)
      onSaved()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Enregistrement impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal wide title={g.label} onClose={onClose} footer={<>
      <Button onClick={onClose}>Annuler</Button>
      <Button variant="primary" icon="check" busy={busy} disabled={invalid} onClick={submit}>Enregistrer</Button>
    </>}>
      {me.stores.length > 1 && (
        <div className="chips" role="radiogroup" aria-label="Magasin">
          {me.stores.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={s.id === store} className={`chip${s.id === store ? ' on' : ''}`}
              disabled={lines.length > 0 && kind === 'inventory'} onClick={() => setStore(s.id)}><Icon name="store" size={14} />{s.name}</button>
          ))}
        </div>
      )}
      {gesture === 'out' && (
        <div className="reasons" role="radiogroup" aria-label="Motif">
          {OUT_REASONS.map((r) => (
            <button key={r.id} type="button" role="radio" aria-checked={reason === r.id} className={`reason${reason === r.id ? ' on' : ''}`}
              onClick={() => setReason(r.id)}><Icon name={r.icon} size={22} />{r.label}</button>
          ))}
          {reason === 'other' && <input autoFocus value={other} maxLength={200} placeholder="Motif" aria-label="Motif" onChange={(e) => setOther(e.target.value)} />}
        </div>
      )}
      <div className="toolbar" ref={searchBox} onKeyDown={onSearchKey}>
        <SearchInput value={search} onChange={setSearch} placeholder="Scanner ou chercher un article" />
      </div>
      {matches.length > 0 && (
        <ul className="pick-list">
          {matches.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => add(p)}>
                <span className="thumb small" aria-hidden="true">{p.image_url ? <img src={p.image_url} alt="" loading="lazy" /> : <Icon name="image" size={16} />}</span>
                <span className="grow">{p.name}<small>{p.code}</small></span>
                <span className="stock-pill">{formatQuantity(p.stock_by_store[store] ?? 0, p.unit)}</span>
                <Icon name="plus" size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {lines.length === 0 ? <Empty icon="scan">Scannez un article.</Empty> : (
        <ul className="move-lines">
          {lines.map((l, i) => (
            <li key={l.product.id}>
              <span className="thumb" aria-hidden="true">{l.product.image_url ? <img src={l.product.image_url} alt="" loading="lazy" /> : <Icon name="image" size={18} />}</span>
              <span className="grow">{l.product.name}<small>stock {formatQuantity(l.product.stock_by_store[store] ?? 0, l.product.unit)}</small></span>
              <span className={`stepper${gesture === 'out' ? ' out' : gesture === 'in' ? ' in' : ''}`}>
                <button type="button" aria-label="Moins" onClick={() => step(i, -1)}><Icon name="minus" size={18} /></button>
                <input value={l.quantity} inputMode="decimal" aria-label={kind === 'inventory' ? 'Quantité comptée' : 'Quantité'} aria-invalid={parsed[i].quantity === null}
                  placeholder={l.product.unit === 'kg' ? 'kg' : ''} onChange={(e) => update(i, { quantity: e.target.value })} />
                <button type="button" aria-label="Plus" onClick={() => step(i, 1)}><Icon name="plus" size={18} /></button>
              </span>
              {kind === 'receipt' && costs && (
                <input className="cost" value={l.cost} inputMode="decimal" aria-label="Prix d’achat" placeholder="Prix d’achat"
                  onChange={(e) => update(i, { cost: e.target.value })} />
              )}
              <Button small variant="ghost" icon="x" title="Retirer" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} />
            </li>
          ))}
        </ul>
      )}
      {error && <p className="alert"><Icon name="alert" />{error}</p>}
    </Modal>
  )
}
