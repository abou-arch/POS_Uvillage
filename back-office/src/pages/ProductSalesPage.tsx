// Ventes par article (contrat 0.11, proposé) : sur la période choisie, quantités vendues (pièces et kg séparés),
// CA TTC, tickets, part du CA et évolution par rapport à la période précédente de même durée. Retours déduits (le jour
// du retour), ventes annulées exclues. Un clic sur un article affiche ses quantités jour par jour.
import { useState } from 'react'
import { api, qs } from '../api/client'
import type { Category, ProductSales, ProductSalesRow } from '../api/types'
import { AreaLine } from '../components/charts'
import { PeriodPicker } from '../components/PeriodPicker'
import { Button, Empty, ErrorBox, Loading, PageHeader, Panel, Stat } from '../components/ui'
import { downloadCsv, toCsv } from '../lib/csv'
import { formatDay, formatMad, formatQuantity, percent, plural, variation } from '../lib/format'
import { useApp, useLoad } from '../lib/hooks'
import { periodLabel, periodRange } from '../lib/period'
import { CSV_HEAD, csvRows, evolution, rankRows, shareLabel, type Ranking } from '../lib/productSales'

export function ProductSalesPage() {
  const { storeId, period, timeZone, me } = useApp()
  const range = periodRange(period, timeZone)
  const [category, setCategory] = useState('')
  const [ranking, setRanking] = useState<Ranking>('best')
  const [selected, setSelected] = useState<string | null>(null)
  const { data, error, loading, reload } = useLoad(
    () => api.get<ProductSales>(`/admin/reports/products${qs({ store_id: storeId, ...range, category_id: category, product_id: selected ?? '' })}`),
    JSON.stringify([storeId, range.from, range.to, category, selected]),
  )
  const categories = useLoad(() => api.get<Category[]>('/admin/categories'), 'categories')
  const storeName = storeId ? me.stores.find((s) => s.id === storeId)?.name : me.stores.length === 1 ? me.stores[0].name : 'Tous les magasins'
  const rows = data ? rankRows(data.rows, ranking) : []
  const chosen = selected ? data?.rows.find((r) => r.product_id === selected) ?? null : null

  return (
    <>
      <PageHeader title="Ventes par article"
        subtitle={`${storeName} · ${periodLabel(period)} · retours déduits le jour du retour, ventes annulées exclues`}
        actions={<Button icon="download" disabled={!rows.length}
          onClick={() => downloadCsv(`ventes-par-article-${period.start}-${period.end}.csv`, toCsv(CSV_HEAD, csvRows(rows)))}>CSV</Button>} />
      <PeriodPicker />
      <div className="toolbar">
        <select value={category} onChange={(e) => { setCategory(e.target.value); setSelected(null) }} aria-label="Catégorie">
          <option value="">Toutes les catégories</option>
          {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="chips" role="group" aria-label="Classement">
          {([['best', 'Meilleures ventes'], ['worst', 'Moins bonnes ventes']] as const).map(([k, label]) => (
            <button key={k} type="button" className={`chip${ranking === k ? ' on' : ''}`} aria-pressed={ranking === k} onClick={() => setRanking(k)}>{label}</button>
          ))}
        </div>
      </div>
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      {!data ? loading && <Loading /> : (
        <>
          <div className="stats">
            <Stat label="CA TTC" value={formatMad(data.totals.ttc)} delta={variation(data.totals.ttc, data.previous.totals.ttc)}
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
                      <th>Article</th><th>Catégorie</th><th className="num">Pièces</th><th className="num">Kg</th><th className="num">CA TTC</th>
                      <th className="num">Tickets</th><th className="num">Part du CA</th><th className="num">Évolution</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => <Line key={r.product_id} r={r} on={r.product_id === selected}
                      onPick={() => setSelected(r.product_id === selected ? null : r.product_id)} />)}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted small">Articles vendus sur la période ou la période précédente de même durée. Cliquez un article pour voir ses ventes jour par jour.</p>
          </Panel>
        </>
      )}
    </>
  )
}

function Line({ r, on, onPick }: { r: ProductSalesRow; on: boolean; onPick: () => void }) {
  const ev = evolution(r)
  const qty = formatQuantity(r.quantity, r.unit)
  return (
    <tr className={`clickable${on ? ' on' : ''}`} onClick={onPick} aria-selected={on}>
      <td><strong>{r.name}</strong><span className="sub">{r.code}</span></td>
      <td>{r.category_name ?? '—'}</td>
      <td className="num">{r.unit === 'kg' ? '' : qty}</td>
      <td className="num">{r.unit === 'kg' ? qty : ''}</td>
      <td className="num">{formatMad(r.ttc)}</td>
      <td className="num">{r.tickets}</td>
      <td className="num">{shareLabel(r.share)}</td>
      <td className="num">{ev === null ? <span className="muted">nouveau</span> : <span className={`delta ${ev >= 0 ? 'up' : 'down'}`}>{percent(ev)}</span>}</td>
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
