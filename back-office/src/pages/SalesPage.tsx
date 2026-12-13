// Ventes de tous les postes (reçues par le serveur) : liste filtrable avec payé / dû, et détail d'un ticket.
import { useState } from 'react'
import { api, ApiError, qs } from '../api/client'
import { METHOD_LABELS, REASON_LABELS, type SaleDetail, type SaleList, type SaleRow } from '../api/types'
import { PAGE_SIZE, Pager } from '../components/Pager'
import { PeriodPicker } from '../components/PeriodPicker'
import { Badge, Button, Empty, ErrorBox, Icon, Loading, Modal, PageHeader, Panel, SearchInput, type IconName } from '../components/ui'
import { csvMad, downloadCsv, toCsv } from '../lib/csv'
import { dateTimeParts, formatDateTime, formatMad, formatQuantity } from '../lib/format'
import { go, useApp, useDebounced, useLoad } from '../lib/hooks'
import { periodRange } from '../lib/period'
import { distinctMethods, METHOD_ICONS, REASON_ICONS, saleState } from '../lib/sales'

type Filter = '' | 'due' | 'cancelled' | 'warning'
const FILTERS: [Filter, IconName, string][] = [['', 'receipt', 'Toutes'], ['due', 'user', 'À crédit'], ['cancelled', 'x', 'Annulées'], ['warning', 'alert', 'À vérifier']]

export function SalesPage() {
  const { storeId, period, timeZone } = useApp()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('')
  const [offset, setOffset] = useState(0)
  const q = useDebounced(search)
  const range = periodRange(period, timeZone)
  const params = { store_id: storeId, ...range, search: q, due: filter === 'due', warning: filter === 'warning', status: filter === 'cancelled' ? 'cancelled' : '' }
  const { data, error, loading, reload } = useLoad(
    () => api.get<SaleList>(`/admin/sales${qs({ ...params, limit: PAGE_SIZE, offset })}`),
    JSON.stringify([params, offset]),
  )
  const [exporting, setExporting] = useState(false)

  async function exportCsv() {
    setExporting(true)
    try {
      const all = await api.get<SaleList>(`/admin/sales${qs({ ...params, limit: 500 })}`)
      downloadCsv(`ventes-${period.start}-${period.end}.csv`, toCsv(
        ['Numéro', 'Date', 'Heure', 'Magasin', 'Caisse', 'Caissier', 'Client', 'Statut', 'Total TTC', 'Payé', 'Dû', 'Remboursé', 'Paiements'],
        all.rows.map((s) => [s.number, dateTimeParts(s.created_at, timeZone).date, dateTimeParts(s.created_at, timeZone).time, s.store_name, s.register_name, s.cashier_name, s.customer_name,
          s.status === 'cancelled' ? 'Annulée' : 'Encaissée', csvMad(s.total_ttc), csvMad(s.paid), csvMad(s.due), csvMad(s.refunded_ttc),
          s.methods.map((m) => METHOD_LABELS[m]).join(' + ')]),
      ))
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <PageHeader title="Ventes" actions={
        <Button icon="download" busy={exporting} disabled={!data?.total} onClick={exportCsv}>Exporter</Button>
      } />
      <PeriodPicker />
      {data && (
        <div className="sale-sums">
          <div><Icon name="receipt" size={20} /><b>{data.total.toLocaleString('fr-FR')}</b><span>{data.total > 1 ? 'tickets' : 'ticket'}</span></div>
          <div><Icon name="cart" size={20} /><b>{formatMad(data.sums.ttc)}</b><span>vendu</span></div>
          <div className="ok"><Icon name="coins" size={20} /><b>{formatMad(data.sums.paid)}</b><span>encaissé</span></div>
          {data.sums.due > 0 && <div className="warn"><Icon name="user" size={20} /><b>{formatMad(data.sums.due)}</b><span>à crédit</span></div>}
        </div>
      )}
      <div className="toolbar">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setOffset(0) }} placeholder="Numéro de ticket ou client" />
        <div className="chips icon-chips">
          {FILTERS.map(([f, icon, label]) => (
            <button key={f} type="button" className={`chip${filter === f ? ' on' : ''}`} onClick={() => { setFilter(f); setOffset(0) }}><Icon name={icon} size={14} />{label}</button>
          ))}
        </div>
      </div>
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      <Panel>
        {!data ? loading && <Loading /> : data.rows.length === 0 ? <Empty>Aucune vente pour ces critères.</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <SaleHead />
                <tbody>
                  {data.rows.map((s) => <SaleTr key={s.id} s={s} timeZone={timeZone} />)}
                </tbody>
              </table>
            </div>
            <Pager offset={offset} total={data.total} onChange={setOffset} />
          </>
        )}
      </Panel>
    </>
  )
}

/** En-tête des listes de tickets (ventes, client, session) : mêmes colonnes que SaleTr. */
export function SaleHead({ showStore = true }: { showStore?: boolean }) {
  return (
    <thead><tr>
      <th>Ticket</th><th>Date</th>{showStore && <th>Magasin</th>}<th>Caissier</th><th>Client</th><th>Payé en</th>
      <th className="num">Total</th><th>État</th>
    </tr></thead>
  )
}

export function SaleTr({ s, timeZone, showStore = true }: { s: SaleRow; timeZone: string; showStore?: boolean }) {
  const flagged = s.warnings.price || s.warnings.approval || s.warnings.session_closed
  const state = saleState(s, formatMad)
  return (
    <tr className={`clickable${s.status === 'cancelled' ? ' inactive' : ''}`} onClick={() => go(`/ventes/${s.id}`)}>
      <td className="nowrap"><a href={`#/ventes/${s.id}`} onClick={(e) => e.stopPropagation()}>{s.number}</a>
        {flagged && <span className="flag" title="À vérifier"><Icon name="alert" size={14} /></span>}</td>
      <td className="nowrap">{formatDateTime(s.created_at, timeZone)}</td>
      {showStore && <td>{s.store_name}<span className="sub">{s.register_name}</span></td>}
      <td>{s.cashier_name}</td>
      <td>{s.customer_name ?? <span className="muted">—</span>}</td>
      <td><span className="pay-methods">{distinctMethods(s.methods).map((m) => (
        <span key={m} className={`pay-dot m-${m}`} title={METHOD_LABELS[m]}><Icon name={METHOD_ICONS[m]} size={14} /></span>
      ))}</span></td>
      <td className="num"><strong>{formatMad(s.total_ttc)}</strong>{s.refunded_ttc > 0 && <span className="sub"><Icon name="undo" size={12} /> {formatMad(s.refunded_ttc)}</span>}</td>
      <td className="nowrap"><Badge tone={state.tone}><Icon name={state.icon} size={12} /> {state.label}</Badge></td>
    </tr>
  )
}

export function SalePage({ id }: { id: string }) {
  const { timeZone, notify } = useApp()
  const { data, error, loading, reload } = useLoad(() => api.get<SaleDetail>(`/admin/sales/${encodeURIComponent(id)}`), id)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)

  async function cancel() {
    setBusy(true)
    setCancelError(null)
    try {
      await api.post(`/sales/${encodeURIComponent(id)}/cancel`)
      setConfirm(false)
      notify('Vente annulée, stock remis.')
      reload()
    } catch (e) {
      setCancelError(e instanceof ApiError ? e.message : 'Annulation impossible.')
    } finally {
      setBusy(false)
    }
  }

  if (error) return <><PageHeader title="Vente" back="#/ventes" /><ErrorBox error={error} onRetry={reload} /></>
  if (!data) return loading ? <Loading /> : null
  const s = data.sale
  const paid = s.payments.reduce((n, p) => n + p.amount, 0)
  const refunded = data.refunds.reduce((n, r) => n + r.totals.ttc, 0)
  const canCancel = s.status === 'completed' && data.refunds.length === 0
  const state = saleState({ status: s.status, due: Math.max(0, s.totals.ttc - paid) }, formatMad)

  return (
    <>
      <PageHeader title={`Ticket ${s.number}`} back="#/ventes"
        actions={<>
          <Button icon="print" onClick={() => window.print()}>Imprimer</Button>
          {canCancel && <Button icon="x" variant="danger" onClick={() => setConfirm(true)}>Annuler la vente</Button>}
        </>} />
      <ul className="product-facts sale-facts">
        <li className={`t-${state.tone}`}><Icon name={state.icon} size={16} />{state.label}</li>
        <li><Icon name="calendar" size={16} />{formatDateTime(s.created_at, timeZone)}</li>
        <li><Icon name="store" size={16} />{data.store?.name}{data.register && ` · ${data.register.name}`}</li>
        <li><Icon name="user" size={16} />{data.cashier_name}</li>
        {data.approved_by_name && <li><Icon name="lock" size={16} />Autorisé par {data.approved_by_name}</li>}
        {data.customer && <li><Icon name="users" size={16} /><a href={`#/clients/${data.customer.id}`}>{data.customer.name}</a></li>}
      </ul>
      {s.status === 'cancelled' && <p className="zero-warning"><Icon name="x" size={20} /><b>Annulée</b>
        <span>le {formatDateTime(data.cancelled_at, timeZone)} par {data.cancelled_by_name} · stock remis</span></p>}
      {(data.warnings.price || data.warnings.approval || data.warnings.session_closed) && (
        <ul className="tip-chips warn-chips">
          {data.warnings.price && <li><Icon name="tag" size={16} />Prix différent du catalogue</li>}
          {data.warnings.approval && <li><Icon name="lock" size={16} />Autorisé hors de ce magasin</li>}
          {data.warnings.session_closed && <li><Icon name="register" size={16} />Reçue après la clôture</li>}
        </ul>
      )}
      <div className="sale-view">
        <div className="paper-ticket">
          <ul>
            {s.lines.map((l, i) => (
              <li key={l.id ?? i}>
                <span className="qty">{formatQuantity(l.quantity, l.unit)} ×</span>
                <span className="name">{l.name}<small>{formatMad(l.unit_price_ttc)}{l.unit === 'kg' ? ' le kg' : ''}{l.discount ? ` · remise ${formatMad(l.discount)}` : ''}</small></span>
                <b>{formatMad(l.total_ttc)}</b>
              </li>
            ))}
          </ul>
          {s.global_discount > 0 && <p className="paper-row"><span>Remise</span><span>− {formatMad(s.global_discount)}</span></p>}
          {s.other_charges > 0 && <p className="paper-row"><span>Frais</span><span>{formatMad(s.other_charges)}</span></p>}
          <p className="paper-total"><span>Total</span><b>{formatMad(s.totals.ttc)}</b></p>
          <p className="paper-row muted small"><span>dont TVA</span><span>{formatMad(s.totals.tva)}</span></p>
        </div>
        <div className="sale-pay">
          {s.payments.map((p, i) => (
            <div key={i} className={`pay-tile m-${p.method}`}><Icon name={METHOD_ICONS[p.method]} size={24} /><span>{METHOD_LABELS[p.method]}</span><b>{formatMad(p.amount)}</b></div>
          ))}
          {paid < s.totals.ttc && <div className="pay-tile due"><Icon name="user" size={24} /><span>Reste à payer</span><b>{formatMad(s.totals.ttc - paid)}</b></div>}
          {s.amount_received > 0 && (
            <p className="change-line"><Icon name="coins" size={18} />Reçu <b>{formatMad(s.amount_received)}</b><Icon name="arrowRight" size={16} />rendu <b>{formatMad(s.change_given)}</b></p>
          )}
          <p className="muted small">Reçue par le serveur le {formatDateTime(data.received_at, timeZone)}</p>
        </div>
      </div>
      {data.refunds.length > 0 && (
        <Panel title={`Retours · ${formatMad(refunded)}`}>
          <ul className="moves">
            {data.refunds.map((r) => (
              <li key={r.id}>
                <span className="move-icon k-refund" title={REASON_LABELS[r.reason] ?? r.reason}><Icon name={REASON_ICONS[r.reason] ?? 'undo'} size={18} /></span>
                <span className="move-text">
                  <span>{r.lines.map((l) => `${formatQuantity(l.quantity, l.unit)} × ${l.name}`).join(', ')}</span>
                  <small>{REASON_LABELS[r.reason] ?? r.reason}{r.reason_text ? ` · ${r.reason_text}` : ''} · {r.payments.map((p) => METHOD_LABELS[p.method]).join(' + ')} · {r.number}</small>
                </span>
                <span className="move-qty down">− {formatMad(r.totals.ttc)}</span>
                <span className="move-when">{formatDateTime(r.created_at, timeZone)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {confirm && (
        <Modal title="Annuler cette vente ?" onClose={() => setConfirm(false)} footer={<>
          <Button onClick={() => setConfirm(false)}>Garder</Button>
          <Button variant="danger" icon="x" busy={busy} onClick={cancel}>Annuler la vente</Button>
        </>}>
          <div className="close-summary cancel-summary">
            <div className="bad"><Icon name="receipt" size={20} /><b>{formatMad(s.totals.ttc)}</b><span>ticket annulé</span></div>
            <div><Icon name="box" size={20} /><b>{s.lines.length}</b><span>{s.lines.length > 1 ? 'articles remis en stock' : 'article remis en stock'}</span></div>
          </div>
          <p className="zero-warning"><Icon name="coins" size={20} /><span>L’argent encaissé n’est pas rendu tout seul : rendez-le à la caisse. Annulation définitive.</span></p>
          {cancelError && <p className="alert"><Icon name="alert" />{cancelError}</p>}
        </Modal>
      )}
    </>
  )
}
