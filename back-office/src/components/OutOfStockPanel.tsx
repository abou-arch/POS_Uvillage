// Ventes hors stock à régulariser (contrat 0.11) : lignes vendues au-delà du stock, marquées par la caisse ou
// constatées par le serveur. Un responsable recompte ou corrige le stock, puis marque la ligne régularisée.
import { useState } from 'react'
import { api, ApiError, qs } from '../api/client'
import type { OutOfStockList, OutOfStockRow } from '../api/types'
import { formatDateTime, formatQuantity, parseQuantity, plural } from '../lib/format'
import { useApp, useLoad } from '../lib/hooks'
import { Badge, Button, ErrorBox, Field, Icon, Modal, Panel } from './ui'

export function OutOfStockPanel() {
  const { storeId, timeZone, notify, me } = useApp()
  const { data, error, reload } = useLoad(
    () => api.get<OutOfStockList>(`/admin/out-of-stock${qs({ store_id: storeId, limit: 200 })}`),
    JSON.stringify([storeId]),
  )
  const [busy, setBusy] = useState<string | null>(null)
  const [recounting, setRecounting] = useState<OutOfStockRow | null>(null)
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
      <ol className="steps-row panel-body"><li><Icon name="cart" size={16} />Vendu à 0 en stock</li><li><Icon name="check" size={16} />« Recompter » l’étagère</li><li><Icon name="box" size={16} />Stock corrigé</li></ol>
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
                <td className="nowrap">
                  <Button small variant="primary" icon="check" onClick={() => setRecounting(r)}>Recompter</Button>{' '}
                  <Button small busy={busy === r.id} title="Le stock a déjà été corrigé autrement" onClick={() => void resolve(r)}>Déjà corrigé</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {recounting && <RecountForm row={recounting} onClose={() => setRecounting(null)} onSaved={() => { setRecounting(null); reload() }} />}
    </Panel>
  )
}

/** Recomptage de l'étagère (contrat 0.14) : le stock devient la quantité comptée, mouvement tracé « inventaire ». */
function RecountForm({ row, onClose, onSaved }: { row: OutOfStockRow; onClose: () => void; onSaved: () => void }) {
  const { notify } = useApp()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const counted = parseQuantity(text, row.unit, { allowZero: true })
  async function submit() {
    if (counted === null) return
    setBusy(true)
    setError(null)
    try {
      const res = await api.post<{ resolved: number; before: number }>(`/admin/out-of-stock/${encodeURIComponent(row.id)}/resolve`, { counted })
      notify(`${row.name} : stock ${formatQuantity(res.before, row.unit)} → ${formatQuantity(counted, row.unit)}, ${plural(res.resolved, 'ligne régularisée', 'lignes régularisées')}.`)
      onSaved()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Enregistrement impossible.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={`Recompter ${row.name}`} onClose={onClose} footer={<>
      <Button onClick={onClose}>Annuler</Button>
      <Button variant="primary" icon="check" busy={busy} disabled={counted === null} onClick={submit}>Enregistrer le comptage</Button>
    </>}>
      <p className="muted small">Stock actuel dans le système : {formatQuantity(row.stock_now, row.unit)}. Comptez ce qui est vraiment en rayon et en réserve.</p>
      <Field label={row.unit === 'kg' ? 'Quantité comptée (kg)' : 'Pièces comptées'} error={text && counted === null ? 'Quantité invalide' : null}>
        <input autoFocus inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder="0" />
      </Field>
      {error && <p className="alert"><Icon name="alert" />{error}</p>}
    </Modal>
  )
}
