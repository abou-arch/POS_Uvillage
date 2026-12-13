// Sessions de caisse : ouvertures, comptages et écarts de clôture ; clôture depuis le back-office d'un poste en panne.
import { useState } from 'react'
import { api, ApiError, qs } from '../api/client'
import { METHOD_LABELS, type SaleList, type Session, type SessionDetail } from '../api/types'
import { Explain } from '../components/Explain'
import { PeriodPicker } from '../components/PeriodPicker'
import { Badge, Button, Empty, ErrorBox, Field, Icon, Loading, Modal, PageHeader, Panel } from '../components/ui'
import { formatDateTime, formatMad } from '../lib/format'
import { go, useApp, useLoad } from '../lib/hooks'
import { periodRange } from '../lib/period'
import { cashGap, METHOD_ICONS } from '../lib/sales'
import { SaleHead, SaleTr } from './SalesPage'

export function SessionsPage() {
  const { storeId, period, timeZone } = useApp()
  const [status, setStatus] = useState<'' | 'open' | 'closed'>('')
  const range = periodRange(period, timeZone)
  const { data, error, loading, reload } = useLoad(
    () => api.get<Session[]>(`/admin/cash-sessions${qs({ store_id: storeId, ...range, status, limit: 500 })}`),
    JSON.stringify([storeId, range, status]),
  )
  return (
    <>
      <PageHeader title="Sessions de caisse" actions={<Explain term="ecart_caisse" />} />
      <PeriodPicker />
      <div className="chips icon-chips">
        {([['', 'layers', 'Toutes'], ['open', 'register', 'Ouvertes'], ['closed', 'lock', 'Clôturées']] as const).map(([s, icon, label]) => (
          <button key={s} type="button" className={`chip${status === s ? ' on' : ''}`} onClick={() => setStatus(s)}><Icon name={icon} size={14} />{label}</button>
        ))}
      </div>
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      <Panel>
        {!data ? loading && <Loading /> : data.length === 0 ? <Empty>Aucune session sur la période.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Caisse</th><th>Ouverte</th><th>Par</th><th>Clôturée</th><th className="num">Fond</th><th className="num">Espèces prévues</th><th>Écart</th><th>État</th></tr></thead>
              <tbody>
                {data.map((s) => (
                  <tr key={s.id} className="clickable" onClick={() => go(`/sessions/${s.id}`)}>
                    <td><a href={`#/sessions/${s.id}`} onClick={(e) => e.stopPropagation()}>{s.register_name}</a><span className="sub">{s.store_name}</span></td>
                    <td className="nowrap">{formatDateTime(s.opened_at, timeZone)}</td>
                    <td>{s.opened_by_name}</td>
                    <td className="nowrap">{s.closed_at ? formatDateTime(s.closed_at, timeZone) : '—'}</td>
                    <td className="num">{formatMad(s.opening_cash)}</td>
                    <td className="num">{s.api_expected ? formatMad(s.api_expected.cash) : '—'}</td>
                    <td className="nowrap"><Difference value={s.difference} /></td>
                    <td><SessionBadge s={s} /></td>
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

function Difference({ value }: { value: number | null }) {
  if (value === null) return <span className="muted">—</span>
  const g = cashGap(value, formatMad)
  return <Badge tone={g.tone}><Icon name={g.icon} size={12} /> {g.label}</Badge>
}

function SessionBadge({ s }: { s: Session }) {
  if (s.status === 'open') return <Badge tone="blue"><Icon name="register" size={12} /> Ouverte</Badge>
  if (s.forced) return <Badge tone="amber"><Icon name="alert" size={12} /> Fermée d’ici</Badge>
  if (s.expected_mismatch) return <Badge tone="amber"><Icon name="alert" size={12} /> À vérifier</Badge>
  return <Badge tone="green"><Icon name="lock" size={12} /> Clôturée</Badge>
}

export function SessionPage({ id }: { id: string }) {
  const { timeZone, notify } = useApp()
  const { data, error, loading, reload } = useLoad(() => api.get<SessionDetail>(`/admin/cash-sessions/${encodeURIComponent(id)}`), id)
  const [closing, setClosing] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [closeError, setCloseError] = useState<string | null>(null)

  async function forceClose() {
    setBusy(true)
    setCloseError(null)
    try {
      await api.post(`/admin/cash-sessions/${encodeURIComponent(id)}/force-close`, { note })
      setClosing(false)
      notify('Session clôturée.')
      reload()
    } catch (e) {
      setCloseError(e instanceof ApiError ? e.message : 'Clôture impossible.')
    } finally {
      setBusy(false)
    }
  }

  if (error) return <><PageHeader title="Session" back="#/sessions" /><ErrorBox error={error} onRetry={reload} /></>
  if (!data) return loading ? <Loading /> : null
  const expected = data.api_expected
  return (
    <>
      <PageHeader title={`${data.register_name} · ${data.store_name}`} back="#/sessions"
        actions={data.status === 'open' && <Button icon="lock" variant="danger" onClick={() => setClosing(true)}>Clôturer d’ici</Button>} />
      <ul className="product-facts sale-facts">
        <li className={data.status === 'open' ? 't-amber' : 't-green'}><Icon name={data.status === 'open' ? 'register' : 'lock'} size={16} />{data.status === 'open' ? 'Ouverte' : 'Clôturée'}</li>
        <li><Icon name="arrowRight" size={16} />{formatDateTime(data.opened_at, timeZone)} · {data.opened_by_name}</li>
        {data.closed_at && <li><Icon name="lock" size={16} />{formatDateTime(data.closed_at, timeZone)} · {data.closed_by_name}</li>}
      </ul>
      {(data.forced || data.expected_mismatch || data.approval_warning) && (
        <ul className="tip-chips warn-chips">
          {data.forced && <li><Icon name="alert" size={16} />Fermée d’ici, sans comptage{data.closing_note ? ` : ${data.closing_note}` : ''}</li>}
          {data.expected_mismatch && <li><Icon name="register" size={16} />La caisse et le serveur ne prévoyaient pas la même somme</li>}
          {data.approval_warning && <li><Icon name="lock" size={16} />Écart validé hors de ce magasin</li>}
        </ul>
      )}
      <div className="sale-sums">
        <div><Icon name="cart" size={20} /><b>{formatMad(data.sales.ttc)}</b><span>{data.sales.count} vente{data.sales.count > 1 ? 's' : ''}{data.sales.cancelled ? ` · ${data.sales.cancelled} annulée${data.sales.cancelled > 1 ? 's' : ''}` : ''}</span></div>
        <div className={data.refunds.count ? 'warn' : undefined}><Icon name="undo" size={20} /><b>{formatMad(data.refunds.ttc)}</b><span>{data.refunds.count} retour{data.refunds.count > 1 ? 's' : ''}</span></div>
        <div><Icon name="coins" size={20} /><b>{formatMad(data.opening_cash)}</b><span>fond de caisse <Explain term="fond" /></span></div>
      </div>
      <div className="grid">
        <Panel title="Comptage">
          <div className="table-wrap">
            <table>
              <thead><tr><th>Moyen</th><th className="num">Prévu</th>{data.counts && <><th className="num">Compté</th><th>Écart</th></>}</tr></thead>
              <tbody>
                {(['cash', 'card', 'mobile', 'qr'] as const).map((m) => {
                  const c = data.counts?.find((x) => x.method === m)
                  return (
                    <tr key={m}>
                      <td><span className="method-cell"><span className={`pay-dot m-${m}`}><Icon name={METHOD_ICONS[m]} size={14} /></span>{METHOD_LABELS[m]}</span></td>
                      <td className="num">{c ? formatMad(c.expected) : expected ? formatMad(expected[m]) : '—'}
                        {c && expected && expected[m] !== c.expected && <span className="sub" title="Prévu par le serveur">serveur {formatMad(expected[m])}</span>}</td>
                      {data.counts && <><td className="num">{c ? formatMad(c.counted) : '—'}</td>
                        <td className="nowrap"><Difference value={c?.difference ?? null} /></td></>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {data.closing_note && !data.forced && <p className="panel-body muted">Note : {data.closing_note}</p>}
        </Panel>
        <Panel title="Entrées et sorties d’espèces">
          {data.movements.length === 0 ? <Empty>Aucun mouvement.</Empty> : (
            <ul className="moves">
              {data.movements.map((m) => (
                <li key={m.id}>
                  <span className={`move-icon ${m.type === 'in' ? 'k-receipt' : 'k-adjustment'}`}><Icon name={m.type === 'in' ? 'arrowDown' : 'arrowUp'} size={18} /></span>
                  <span className="move-text"><span>{m.reason}</span><small>{m.created_by_name}</small></span>
                  <span className={`move-qty ${m.type === 'in' ? 'up' : 'down'}`}>{m.type === 'in' ? '+' : '−'} {formatMad(m.amount)}</span>
                  <span className="move-when">{formatDateTime(m.created_at, timeZone)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <SessionSales id={data.id} />
      {closing && (
        <Modal title="Clôturer cette session ?" onClose={() => setClosing(false)} footer={<>
          <Button onClick={() => setClosing(false)}>Annuler</Button>
          <Button variant="danger" icon="lock" busy={busy} disabled={!note.trim()} onClick={forceClose}>Clôturer</Button>
        </>}>
          <ul className="tip-chips">
            <li><Icon name="alert" size={16} />Seulement si le poste est en panne</li>
            <li><Icon name="coins" size={16} />Comptez le tiroir et notez la somme</li>
          </ul>
          <Field label="Motif (obligatoire)">
            <textarea rows={3} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Poste en panne, tiroir compté : 540 DH" />
          </Field>
          {closeError && <p className="alert"><Icon name="alert" />{closeError}</p>}
        </Modal>
      )}
    </>
  )
}

function SessionSales({ id }: { id: string }) {
  const { timeZone } = useApp()
  const { data, error, loading, reload } = useLoad(() => api.get<SaleList>(`/admin/sales${qs({ session_id: id, limit: 500 })}`), id)
  return (
    <Panel title={data ? `Ventes de la session (${data.total})` : 'Ventes de la session'}>
      {error ? <ErrorBox error={error} onRetry={reload} /> : !data ? loading && <Loading /> : data.rows.length === 0 ? <Empty>Aucune vente.</Empty> : (
        <div className="table-wrap">
          <table>
            <SaleHead showStore={false} />
            <tbody>{data.rows.map((s) => <SaleTr key={s.id} s={s} timeZone={timeZone} showStore={false} />)}</tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}
