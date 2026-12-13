// Retours reçus de toutes les caisses, avec le ticket d'origine et le motif.
import { useState } from 'react'
import { api, qs } from '../api/client'
import { METHOD_LABELS, REASON_LABELS, type RefundRow } from '../api/types'
import { PAGE_SIZE, Pager } from '../components/Pager'
import { PeriodPicker } from '../components/PeriodPicker'
import { Empty, ErrorBox, Icon, Loading, PageHeader, Panel } from '../components/ui'
import { formatDateTime, formatMad } from '../lib/format'
import { useApp, useLoad } from '../lib/hooks'
import { periodRange } from '../lib/period'
import { METHOD_ICONS, REASON_ICONS } from '../lib/sales'

export function RefundsPage() {
  const { storeId, period, timeZone, me } = useApp()
  const multiStore = me.stores.length > 1 && !storeId
  const [offset, setOffset] = useState(0)
  const range = periodRange(period, timeZone)
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ total: number; sums: { ttc: number }; rows: RefundRow[] }>(`/admin/refunds${qs({ store_id: storeId, ...range, limit: PAGE_SIZE, offset })}`),
    JSON.stringify([storeId, range, offset]),
  )
  return (
    <>
      <PageHeader title="Retours" />
      <PeriodPicker />
      {data && (
        <div className="sale-sums">
          <div><Icon name="undo" size={20} /><b>{data.total.toLocaleString('fr-FR')}</b><span>{data.total > 1 ? 'retours' : 'retour'}</span></div>
          <div className="warn"><Icon name="coins" size={20} /><b>{formatMad(data.sums.ttc)}</b><span>rendu aux clients</span></div>
        </div>
      )}
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      <Panel>
        {!data ? loading && <Loading /> : data.rows.length === 0 ? <Empty>Aucun retour sur la période.</Empty> : (
          <>
            <ul className="moves">
              {data.rows.map((r) => (
                <li key={r.id}>
                  <span className="move-icon k-refund" title={REASON_LABELS[r.reason] ?? r.reason}><Icon name={REASON_ICONS[r.reason] ?? 'undo'} size={18} /></span>
                  <span className="move-text">
                    <span>{REASON_LABELS[r.reason] ?? r.reason}{r.reason_text && <span className="muted"> · {r.reason_text}</span>}
                      {r.approval_warning && <span className="flag" title="Autorisation à vérifier"><Icon name="alert" size={14} /></span>}</span>
                    <small>{r.number} · ticket <a href={`#/ventes/${r.sale_id}`}>{r.sale_number}</a>{r.customer_name ? ` · ${r.customer_name}` : ''}
                      {multiStore ? ` · ${r.store_name}` : ''}</small>
                  </span>
                  <span className="pay-methods">{r.payments.map((p, i) => (
                    <span key={i} className={`pay-dot m-${p.method}`} title={METHOD_LABELS[p.method]}><Icon name={METHOD_ICONS[p.method]} size={14} /></span>
                  ))}</span>
                  <span className="move-qty down">− {formatMad(r.total_ttc)}</span>
                  <span className="move-when">{formatDateTime(r.created_at, timeZone)}<small>{r.cashier_name ?? ''}</small></span>
                </li>
              ))}
            </ul>
            <Pager offset={offset} total={data.total} onChange={setOffset} />
          </>
        )}
      </Panel>
    </>
  )
}
