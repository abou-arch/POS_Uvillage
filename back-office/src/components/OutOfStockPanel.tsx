// Ventes hors stock à régulariser (contrat 0.11, proposé) : lignes vendues au-delà du stock, marquées par la caisse ou
// constatées par le serveur. Un responsable recompte ou corrige le stock, puis marque la ligne régularisée.
import { useState } from 'react'
import { api, ApiError, qs } from '../api/client'
import type { OutOfStockList, OutOfStockRow } from '../api/types'
import { formatDateTime, formatQuantity, plural } from '../lib/format'
import { useApp, useLoad } from '../lib/hooks'
import { Badge, Button, ErrorBox, Icon, Panel } from './ui'

export function OutOfStockPanel() {
  const { storeId, timeZone, notify, me } = useApp()
  const { data, error, reload } = useLoad(
    () => api.get<OutOfStockList>(`/admin/out-of-stock${qs({ store_id: storeId, limit: 200 })}`),
    JSON.stringify([storeId]),
  )
  const [busy, setBusy] = useState<string | null>(null)
  const multiStore = me.stores.length > 1

  async function resolve(row: OutOfStockRow) {
    setBusy(row.id)
    try {
      await api.post(`/admin/out-of-stock/${encodeURIComponent(row.id)}/resolve`, {})
      notify(`${row.name} : vente hors stock régularisée.`)
      reload()
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Régularisation impossible.', 'error')
    } finally {
      setBusy(null)
    }
  }

  if (error) return <ErrorBox error={error} onRetry={reload} />
  if (!data || data.total === 0) return null
  return (
    <Panel title="Ventes hors stock à régulariser" className="out-of-stock"
      actions={<Badge tone="amber">{plural(data.total, 'ligne')}</Badge>}>
      <p className="notice"><Icon name="info" />Vendues au-delà du stock connu. Recomptez l’article (Stock → Recompter un article), puis marquez la ligne régularisée.</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date et heure</th><th>Article</th>{multiStore && <th>Magasin</th>}<th className="num">Quantité vendue</th>
              <th className="num">Stock après la vente</th><th className="num">Stock actuel</th><th>Caissier</th><th>Ticket</th><th />
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id}>
                <td className="nowrap">{formatDateTime(r.created_at, timeZone)}</td>
                <td><a href={`#/articles/${r.product_id}`}>{r.name}</a><span className="sub">{r.code}</span></td>
                {multiStore && <td>{r.store_name}</td>}
                <td className="num">{formatQuantity(r.quantity, r.unit)}</td>
                <td className="num">{r.stock_after === null ? '—' : formatQuantity(r.stock_after, r.unit)}</td>
                <td className="num">{formatQuantity(r.stock_now, r.unit)}</td>
                <td>{r.cashier_name}</td>
                <td><a href={`#/ventes/${r.sale_id}`}>{r.sale_number}</a></td>
                <td><Button small icon="check" busy={busy === r.id} onClick={() => void resolve(r)}>Régularisée</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}
