// Ventes par article (contrat 0.11) : sur la période choisie, quantités vendues (pièces et kg séparés),
// CA TTC, tickets, part du CA et évolution par rapport à la période précédente de même durée. Retours déduits (le jour
// du retour), ventes annulées exclues. Un clic sur un article affiche ses quantités jour par jour.
import { useState } from 'react'
import { api, qs } from '../api/client'
import type { Category, ProductSales, ProductSalesRow } from '../api/types'
import { AreaLine } from '../components/charts'
import { PeriodPicker } from '../components/PeriodPicker'
import { Button, Empty, ErrorBox, Icon, Loading, PageHeader, Panel, Stat } from '../components/ui'
import { downloadCsv, toCsv } from '../lib/csv'
import { formatDay, formatMad, formatQuantity, plural } from '../lib/format'
import { useApp, useLoad } from '../lib/hooks'
import { periodRange } from '../lib/period'
import { trend } from '../lib/trend'
import { CSV_HEAD, csvRows, rankRows, shareLabel, type Ranking } from '../lib/productSales'

export function ProductSalesPage() {
  const { storeId, period, timeZone } = useApp()
  const range = periodRange(period, timeZone)
  const [category, setCategory] = useState('')
  const [ranking, setRanking] = useState<Ranking>('best')
  const [selected, setSelected] = useState<string | null>(null)
  const { data, error, loading, reload } = useLoad(
    () => api.get<ProductSales>(`/admin/reports/products${qs({ store_id: storeId, ...range, category_id: category, product_id: selected ?? '' })}`),
    JSON.stringify([storeId, range.from, range.to, category, selected]),
  )
  const categories = useLoad(() => api.get<Category[]>('/admin/categories'), 'categories')
  const rows = data ? rankRows(data.rows, ranking) : []
  const chosen = selected ? data?.rows.find((r) => r.product_id === selected) ?? null : null

  return (
    <>
      <PageHeader title="Ventes par article"
        actions={<Button icon="download" disabled={!rows.length}
          onClick={() => downloadCsv(`ventes-par-article-${period.start}-${period.end}.csv`, toCsv(CSV_HEAD, csvRows(rows)))}>CSV</Button>} />
      <PeriodPicker />
      <div className="toolbar">
        <select value={category} onChange={(e) => { setCategory(e.target.value); setSelected(null) }} aria-label="Catégorie">
          <option value="">Toutes les catégories</option>
          {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="chips icon-chips" role="group" aria-label="Classement">
          {([['best', 'arrowUp', 'Meilleures ventes'], ['worst', 'arrowDown', 'Moins bonnes ventes']] as const).map(([k, icon, label]) => (
            <button key={k} type="button" className={`chip${ranking === k ? ' on' : ''}`} aria-pressed={ranking === k} onClick={() => setRanking(k)}><Icon name={icon} size={14} />{label}</button>
          ))}
        </div>
      </div>
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      {!data ? loading && <Loading /> : (
        <>
          <div className="stats">
            <Stat label="Ventes" value={formatMad(data.totals.ttc)} trend={trend(data.totals.ttc, data.previous.totals.ttc)}
              hint={plural(data.totals.tickets, 'ticket')} />
            <Stat label="Pièces vendues" value={formatQuantity(data.totals.quantity_unit)} hint={`avant : ${formatQuantity(data.previous.totals.quantity_unit)}`} />
            <Stat label="Vendu au kg" value={formatQuantity(data.totals.quantity_kg, 'kg')} hint={`avant : ${formatQuantity(data.previous.totals.quantity_kg, 'kg')}`} />
            <Stat label="Articles vendus" value={data.totals.products} />
          </div>
          {chosen && data.daily && <Daily row={chosen} daily={data.daily} onClose={() => setSelected(null)} />}
          <Panel title={ranking === 'best' ? 'Classement : meilleures ventes' : 'Classement : moins bonnes ventes'}>
            {rows.length === 0 ? <Empty>Aucune vente sur la période.</Empty> : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Article</th><th>Catégorie</th><th className="num">Pièces</th><th className="num">Kg</th><th className="num">Ventes</th>
                      <th className="num">Tickets</th><th>Part des ventes</th><th>Tendance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => <Line key={r.product_id} r={r} on={r.product_id === selected}
                      onPick={() => setSelected(r.product_id === selected ? null : r.product_id)} />)}
                  </tbody>
                </table>
              </div>
            )}
            <ul className="tip-chips panel-body"><li><Icon name="chart" size={16} />Touchez un article : ses ventes jour par jour</li><li><Icon name="undo" size={16} />Retours déduits</li></ul>
          </Panel>
        </>
      )}
    </>
  )
}

function Line({ r, on, onPick }: { r: ProductSalesRow; on: boolean; onPick: () => void }) {
  const ev = trend(r.ttc, r.previous_ttc)
  const qty = formatQuantity(r.quantity, r.unit)
  return (
    <tr className={`clickable${on ? ' on' : ''}`} onClick={onPick} aria-selected={on}>
      <td><strong>{r.name}</strong><span className="sub">{r.code}</span></td>
      <td>{r.category_name ?? '—'}</td>
      <td className="num">{r.unit === 'kg' ? '' : qty}</td>
      <td className="num">{r.unit === 'kg' ? qty : ''}</td>
      <td className="num">{formatMad(r.ttc)}</td>
      <td className="num">{r.tickets}</td>
      <td><span className="share-bar" title={`${shareLabel(r.share)} des ventes`}><span style={{ width: `${Math.min(100, r.share / 10)}%` }} /></span></td>
      <td className="nowrap">{ev ? <span className={`trend ${ev.tone}`}><Icon name={ev.tone === 'up' ? 'arrowUp' : ev.tone === 'down' ? 'arrowDown' : ev.tone === 'new' ? 'plus' : 'equal'} size={14} />{ev.text}</span> : <span className="muted">—</span>}</td>
    </tr>
  )
}

function Daily({ row, daily, onClose }: { row: ProductSalesRow; daily: { day: string; quantity: number; ttc: number }[]; onClose: () => void }) {
  const fmt = (q: number) => formatQuantity(q, row.unit)
  return (
    <Panel title={`${row.name} : quantités vendues par jour`} actions={<Button small icon="x" onClick={onClose}>Fermer</Button>}>
      <AreaLine label={`Quantités de ${row.name} vendues par jour`} seriesLabel={row.unit === 'kg' ? 'Kg vendus' : 'Pièces vendues'}
        format={fmt} axisFormat={fmt}
        labels={daily.map((d) => formatDay(d.day).slice(0, 5))}
        titles={daily.map((d) => `${formatDay(d.day)} · ${formatMad(d.ttc)}${d.quantity < 0 ? ' · retours supérieurs aux ventes' : ''}`)}
        values={daily.map((d) => Math.max(0, d.quantity))} />
    </Panel>
  )
}
