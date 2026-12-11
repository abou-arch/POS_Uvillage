// Opérations à vérifier (contrat 0.18) : actions faites seul avec un droit « permis, à vérifier ».
// Rien n'est bloqué : le contrôleur parcourt la liste et marque « Vu ».
import { useState } from 'react'
import { api, ApiError, qs } from '../api/client'
import type { ReviewItem, ReviewList } from '../api/types'
import { Badge, Button, Empty, ErrorBox, Icon, Loading, PageHeader, Panel } from '../components/ui'
import { formatDateTime, plural } from '../lib/format'
import { useApp, useLoad } from '../lib/hooks'

type Status = 'open' | 'done'

export function ReviewPage() {
  const { storeId, timeZone, notify, me } = useApp()
  const [status, setStatus] = useState<Status>('open')
  const { data, error, loading, reload } = useLoad(
    () => api.get<ReviewList>(`/admin/reviews${qs({ status, store_id: storeId })}`),
    JSON.stringify([status, storeId]),
  )
  const [busy, setBusy] = useState<string | null>(null)
  const multiStore = me.stores.length > 1

  async function markDone(rows: ReviewItem[], key: string) {
    if (rows.length === 0) return
    setBusy(key)
    try {
      // Le serveur accepte au plus 500 identifiants par appel.
      let done = 0
      for (let i = 0; i < rows.length; i += 500) {
        const res = await api.post<{ done: number }>('/admin/reviews/done', { ids: rows.slice(i, i + 500).map((r) => r.id) })
        done += res.done
      }
      notify(`${plural(done, 'opération')} marquée${done > 1 ? 's' : ''} vue${done > 1 ? 's' : ''}.`)
      reload()
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Enregistrement impossible.', 'error')
    } finally {
      setBusy(null)
    }
  }

  const rows = data?.rows ?? []
  return (
    <>
      <PageHeader title="À vérifier"
        subtitle={data ? (status === 'open' ? plural(data.total, 'opération') + ' à vérifier' : plural(data.total, 'opération') + ' contrôlée' + (data.total > 1 ? 's' : '')) : undefined}
        actions={status === 'open' && <Button icon="check" variant="primary" disabled={rows.length === 0} busy={busy === 'all'}
          onClick={() => void markDone(rows, 'all')}>Tout marquer vu</Button>} />
      <div className="toolbar">
        <div className="chips">
          <button type="button" className={`chip${status === 'open' ? ' on' : ''}`} onClick={() => setStatus('open')}>À vérifier</button>
          <button type="button" className={`chip${status === 'done' ? ' on' : ''}`} onClick={() => setStatus('done')}>Déjà vues</button>
        </div>
      </div>
      <p className="notice"><Icon name="info" />Opérations faites seul par une personne dont la permission est « permis, à vérifier ». Elles sont déjà enregistrées : il suffit de les regarder.</p>
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      <Panel>
        {!data ? loading && <Loading /> : rows.length === 0 ? <Empty>{status === 'open' ? 'Rien à vérifier.' : 'Aucune opération contrôlée.'}</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr>
                <th>Date et heure</th><th>Permission</th>{multiStore && <th>Magasin</th>}<th>Personne</th><th>Détail</th>
                {status === 'done' ? <th>Vu par</th> : <th />}
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{formatDateTime(r.created_at, timeZone)}</td>
                    <td><Badge tone="amber">{r.label}</Badge></td>
                    {multiStore && <td>{r.store_name ?? '—'}</td>}
                    <td>{r.user_name}</td>
                    <td>{r.summary}</td>
                    {status === 'done'
                      ? <td>{r.reviewed_by_name ?? '—'}<span className="sub">{r.reviewed_at ? formatDateTime(r.reviewed_at, timeZone) : ''}</span></td>
                      : <td className="nowrap"><Button small icon="check" busy={busy === r.id} onClick={() => void markDone([r], r.id)}>Vu</Button></td>}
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
