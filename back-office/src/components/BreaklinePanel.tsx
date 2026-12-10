// Encadré « Connexion BreakLine » : état de la synchronisation avec le site de précommande, articles et mouvements
// refusés (avec la raison), et « Réessayer » qui les remet en file.
import { useState } from 'react'
import { api, ApiError } from '../api/client'
import type { BreaklineCheck, BreaklineDropped, BreaklineStatus } from '../api/types'
import { formatDateTime, plural } from '../lib/format'
import { useApp, useLoad } from '../lib/hooks'
import { Badge, Button, ErrorBox, Icon, Loading, Panel } from './ui'

export function BreaklinePanel() {
  const { notify, timeZone } = useApp()
  const status = useLoad(() => api.get<BreaklineStatus>('/admin/breakline/status'), 'breakline-status')
  const s = status.data
  const hasDropped = !!s && ((s.dropped ?? 0) + (s.products_dropped ?? 0)) > 0
  const dropped = useLoad(
    () => (hasDropped ? api.get<BreaklineDropped>('/admin/breakline/dropped') : Promise.resolve(null)),
    `breakline-dropped-${hasDropped}-${s?.dropped}-${s?.products_dropped}`,
  )
  const [busy, setBusy] = useState(false)
  const check = useLoad(() => api.get<{ last: BreaklineCheck | null }>('/admin/breakline/check'), 'breakline-check')
  const [checking, setChecking] = useState(false)

  // Contrôle de concordance à la demande (contrat 0.14) : le même que celui de 3 h du matin.
  async function runCheck() {
    setChecking(true)
    try {
      const r = await api.post<{ last: BreaklineCheck }>('/admin/breakline/check')
      notify(r.last.ok ? `Contrôle terminé : ${plural(r.last.requeued ?? 0, 'article renvoyé', 'articles renvoyés')} pour correction.` : `Contrôle en échec : ${r.last.error}`,
        r.last.ok ? 'ok' : 'error')
      check.reload()
      status.reload()
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Contrôle impossible.', 'error')
    } finally {
      setChecking(false)
    }
  }

  async function retry() {
    setBusy(true)
    try {
      const r = await api.post<{ products: number; movements: number }>('/admin/breakline/retry')
      notify(`${plural(r.products, 'article')} et ${plural(r.movements, 'mouvement')} remis en file.`)
      status.reload()
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Relance impossible.', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel title="Connexion BreakLine" actions={s?.enabled && <Button small icon="refresh" busy={busy} onClick={retry}>Réessayer</Button>}>
      <div className="panel-body" style={{ display: 'grid', gap: 'var(--sp-3)' }}>
        {status.error ? <ErrorBox error={status.error} onRetry={status.reload} /> : !s ? <Loading /> : !s.enabled ? (
          <p className="muted">Non reliée : le POS fonctionne seul. Pour la relier, renseignez BREAKLINE_URL et BREAKLINE_API_KEY dans
            server/.env, puis redémarrez le serveur.</p>
        ) : (
          <>
            <p>
              {s.problem ? <Badge tone="red">Problème</Badge> : <Badge tone="green">Synchronisée</Badge>}
              {' '}{s.auth === 'api_key' ? 'Clé d’API de la caisse' : 'Compte gérant (préférez une clé d’API)'}
              {s.last_sync_at && <span className="muted"> · dernière synchro {formatDateTime(s.last_sync_at, timeZone)}</span>}
            </p>
            {s.problem && <p className="alert"><Icon name="alert" />{s.problem}</p>}
            <p className="muted small">
              En attente : {plural(s.products_pending ?? 0, 'article')}, {plural(s.pending ?? 0, 'mouvement')} de stock.
              {hasDropped && ` Refusés : ${plural(s.products_dropped ?? 0, 'article')}, ${plural(s.dropped ?? 0, 'mouvement')}.`}
            </p>
            <CheckReport last={check.data?.last ?? null} timeZone={timeZone} busy={checking} onRun={runCheck} />
            {dropped.data && (
              <ul className="list">
                {dropped.data.products.map((p) => (
                  <li key={p.product_id}><Icon name="alert" /><span className="grow">{p.code} {p.name ?? 'article supprimé'}</span>
                    <span className="muted small">{p.last_error}</span></li>
                ))}
                {dropped.data.movements.map((m) => (
                  <li key={m.key}><Icon name="alert" /><span className="grow">{m.name ?? m.item_id} ({m.delta > 0 ? '+' : ''}{m.delta})</span>
                    <span className="muted small">{m.last_error}</span></li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Panel>
  )
}

/** Dernier contrôle de concordance : chaque nuit à 3 h (heure du magasin), ou lancé ici. */
function CheckReport({ last, timeZone, busy, onRun }: { last: BreaklineCheck | null; timeZone: string; busy: boolean; onRun: () => void }) {
  return (
    <div style={{ display: 'grid', gap: 'var(--sp-2)' }}>
      <p className="small" style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)', margin: 0 }}>
        <strong className="grow">Contrôle de concordance</strong>
        <Button small icon="refresh" busy={busy} onClick={onRun}>Contrôler maintenant</Button>
      </p>
      {!last ? <p className="muted small">Pas encore lancé : il tourne chaque nuit à 3 h.</p> : !last.ok ? (
        <p className="alert"><Icon name="alert" />{formatDateTime(last.at, timeZone)} ({last.trigger}) : {last.error}</p>
      ) : (
        <>
          <p className="muted small">
            {formatDateTime(last.at, timeZone)} ({last.trigger}) : {plural(last.checked ?? 0, 'article contrôlé', 'articles contrôlés')},{' '}
            {plural(last.stock_mismatches ?? 0, 'écart de stock', 'écarts de stock')}, {plural(last.price_gaps ?? 0, 'écart de prix', 'écarts de prix')},{' '}
            {plural(last.requeued ?? 0, 'article renvoyé', 'articles renvoyés')} pour correction.
          </p>
          {(last.samples ?? []).length > 0 && (
            <ul className="list">
              {(last.samples ?? []).map((m) => (
                <li key={m.code}><Icon name="alert" /><span className="grow">{m.code} {m.name}</span>
                  <span className="muted small">POS {m.pos} · BreakLine {m.breakline}</span></li>
              ))}
            </ul>
          )}
          {(last.findings ?? []).filter((f) => f.level !== 'info').map((f, i) => (
            <p key={i} className="notice small"><Icon name="info" />{f.text}</p>
          ))}
        </>
      )}
    </div>
  )
}
