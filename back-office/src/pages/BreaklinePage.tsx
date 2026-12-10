// Apport de BreakLine au magasin (contrat 0.14) : précommandes encaissées à la caisse comparées aux ventes du comptoir,
// sur la période choisie. Argent réellement encaissé et marge sur les prix d'achat du POS : chiffres que BreakLine ne
// peut pas connaître seul.
import { api, qs } from '../api/client'
import { Donut, GroupedBars } from '../components/charts'
import { PeriodPicker } from '../components/PeriodPicker'
import { Button, Empty, ErrorBox, Loading, PageHeader, Panel, Stat } from '../components/ui'
import { compactMad } from '../lib/charts'
import { csvMad, downloadCsv, toCsv } from '../lib/csv'
import { formatDay, formatMad, formatQuantity, plural } from '../lib/format'
import { useApp, useLoad } from '../lib/hooks'
import { periodLabel, periodRange } from '../lib/period'

interface Channel { net_ttc: number; margin: number; margin_rate: number; cost_coverage: number }
export interface BreaklineContribution {
  total: { net_ttc: number; sales_count: number }
  breakline: Channel & {
    orders: number; share: number; average_per_order: number; ordered_ttc: number; extra_ttc: number
    orders_with_extra: number; fees_ttc: number; refunds_ttc: number; discounts: number
  }
  counter: Channel & { sales_count: number; average_basket: number }
  by_day: { day: string; breakline_ttc: number; breakline_orders: number; counter_ttc: number; counter_count: number }[]
  top_products: { product_id: string; code: string; name: string; unit: 'unit' | 'kg'; quantity: number; ttc: number; margin: number | null }[]
}

const BL_COLOR = 'var(--s1)'
const COUNTER_COLOR = 'var(--s2)'

export function BreaklinePage() {
  const { storeId, period, timeZone, me } = useApp()
  const range = periodRange(period, timeZone)
  const { data, error, loading, reload } = useLoad(
    () => api.get<BreaklineContribution>(`/admin/reports/breakline${qs({ store_id: storeId, ...range })}`),
    `${storeId}|${range.from}|${range.to}`,
  )
  const storeName = storeId ? me.stores.find((s) => s.id === storeId)?.name : 'Tous les magasins'
  return (
    <>
      <PageHeader title="Apport de BreakLine" subtitle={`${storeName} · ${periodLabel(period)} · précommandes encaissées à la caisse, retours déduits`}
        actions={data && data.breakline.orders > 0 && <Button icon="download" onClick={() => exportCsv(data, period.start, period.end)}>Exporter</Button>} />
      <PeriodPicker />
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      {!data ? loading && <Loading /> : <Body d={data} />}
    </>
  )
}

/** Marge affichée honnêtement : exacte, partielle (articles sans prix d'achat) ou inconnue. */
function marginHint(c: Channel) {
  if (c.cost_coverage === 0) return 'Prix d’achat manquants : marge inconnue'
  const rate = `${c.margin_rate.toLocaleString('fr-FR')} % des articles`
  return c.cost_coverage >= 100 ? rate : `${rate} · calculée sur ${c.cost_coverage.toLocaleString('fr-FR')} % du CA (prix d’achat manquants)`
}

function Body({ d }: { d: BreaklineContribution }) {
  const b = d.breakline
  const c = d.counter
  if (d.total.sales_count === 0) return <Empty>Aucune vente sur la période.</Empty>
  const days = d.by_day
  return (
    <>
      <div className="stats">
        <Stat label="Encaissé grâce à BreakLine" value={formatMad(b.net_ttc)} hint={`${b.share.toLocaleString('fr-FR')} % du chiffre d’affaires du magasin`} />
        <Stat label="Commandes retirées" value={b.orders} hint={`${formatMad(b.average_per_order)} en moyenne par commande`} />
        <Stat label="Marge sur les commandes" value={b.cost_coverage ? formatMad(b.margin) : '—'} tone={b.cost_coverage ? 'green' : undefined} hint={marginHint(b)} />
        <Stat label="Achats ajoutés au retrait" value={formatMad(b.extra_ttc)}
          hint={`${plural(b.orders_with_extra, 'client')} sur ${b.orders} ont acheté en plus au comptoir`} />
        <Stat label="Frais de livraison encaissés" value={formatMad(b.fees_ttc)} />
        {b.refunds_ttc > 0 && <Stat label="Retours sur les commandes" value={formatMad(b.refunds_ttc)} tone="red" />}
      </div>

      <div className="grid split">
        <Panel title="BreakLine et comptoir, par jour">
          {days.length === 0 ? <Empty>Aucune vente.</Empty> : (
            <GroupedBars label="Encaissé par jour : BreakLine et comptoir" format={formatMad} axisFormat={compactMad} height={280}
              labels={days.map((x) => x.day.slice(8))} titles={days.map((x) => `${formatDay(x.day)} · ${plural(x.breakline_orders, 'commande')} BreakLine`)}
              series={[
                { key: 'bl', label: 'BreakLine', color: BL_COLOR, values: days.map((x) => x.breakline_ttc) },
                { key: 'counter', label: 'Comptoir', color: COUNTER_COLOR, values: days.map((x) => x.counter_ttc) },
              ]} />
          )}
        </Panel>
        <Panel title="D’où vient l’argent des commandes">
          <Donut label="Composition de l’encaissé BreakLine" format={formatMad} centerLabel="BreakLine"
            colors={{ ordered: BL_COLOR, extra: COUNTER_COLOR, fees: 'var(--s3)' }}
            slices={[
              { key: 'ordered', label: 'Articles commandés en ligne', value: b.ordered_ttc },
              { key: 'extra', label: 'Ajoutés au retrait', value: b.extra_ttc },
              { key: 'fees', label: 'Frais de livraison', value: b.fees_ttc },
            ].filter((s) => s.value > 0)} />
        </Panel>
      </div>

      <Panel title="Comparaison avec le comptoir">
        <div className="table-wrap">
          <table>
            <thead><tr><th /><th className="num">Encaissé</th><th className="num">Ventes</th><th className="num">Moyenne</th><th className="num">Marge</th><th className="num">Taux de marge</th></tr></thead>
            <tbody>
              <tr><td>BreakLine (retraits)</td><td className="num">{formatMad(b.net_ttc)}</td><td className="num">{b.orders}</td>
                <td className="num">{formatMad(b.average_per_order)}</td><td className="num">{b.cost_coverage ? formatMad(b.margin) : '—'}</td>
                <td className="num">{b.cost_coverage ? `${b.margin_rate.toLocaleString('fr-FR')} %` : '—'}</td></tr>
              <tr><td>Comptoir</td><td className="num">{formatMad(c.net_ttc)}</td><td className="num">{c.sales_count}</td>
                <td className="num">{formatMad(c.average_basket)}</td><td className="num">{c.cost_coverage ? formatMad(c.margin) : '—'}</td>
                <td className="num">{c.cost_coverage ? `${c.margin_rate.toLocaleString('fr-FR')} %` : '—'}</td></tr>
            </tbody>
          </table>
        </div>
        {(b.cost_coverage < 100 || c.cost_coverage < 100) && (
          <p className="muted small">Marges calculées sur les seuls articles qui ont un prix d’achat (fiche article, ou facture d’achat).</p>
        )}
      </Panel>

      <Panel title="Articles les plus vendus par BreakLine">
        {d.top_products.length === 0 ? <Empty>Aucune commande retirée sur la période.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Article</th><th className="num">Quantité</th><th className="num">Encaissé</th><th className="num">Marge</th></tr></thead>
              <tbody>
                {d.top_products.map((p) => (
                  <tr key={p.product_id}>
                    <td><a href={`#/articles/${p.product_id}`}>{p.name}</a><span className="sub">{p.code}</span></td>
                    <td className="num">{formatQuantity(p.quantity, p.unit)}</td>
                    <td className="num">{formatMad(p.ttc)}</td>
                    <td className="num">{p.margin === null ? '—' : formatMad(p.margin)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  )
}

function exportCsv(d: BreaklineContribution, start: string, end: string) {
  downloadCsv(`apport-breakline-${start}-${end}.csv`, toCsv(
    ['Jour', 'Commandes BreakLine', 'Encaissé BreakLine', 'Ventes comptoir', 'Encaissé comptoir'],
    d.by_day.map((x) => [formatDay(x.day), String(x.breakline_orders), csvMad(x.breakline_ttc), String(x.counter_count), csvMad(x.counter_ttc)]),
  ))
}
