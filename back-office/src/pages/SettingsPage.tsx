// Réglages : vente hors stock par magasin (responsables et administrateur) ; taux de TVA proposés pour les articles,
// fuseau horaire des rapports, connexion BreakLine (administrateur seulement).
import { useState, type FormEvent } from 'react'
import { api, ApiError } from '../api/client'
import type { Settings, Store } from '../api/types'
import { BreaklinePanel } from '../components/BreaklinePanel'
import { Badge, Button, Field, Icon, PageHeader, Panel } from '../components/ui'
import { useApp, useLoad } from '../lib/hooks'

export function SettingsPage() {
  const { me, reloadMe, notify, isAdmin } = useApp()
  const [rates, setRates] = useState(me.settings.tva_rates)
  const [newRate, setNewRate] = useState('')
  const [timeZone, setTimeZone] = useState(me.settings.timezone)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rate = /^\d{1,3}$/.test(newRate) && Number(newRate) <= 100 ? Number(newRate) : null

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.put<Settings>('/admin/settings', { tva_rates: rates, timezone: timeZone.trim() })
      await reloadMe()
      notify('Réglages enregistrés.')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Enregistrement impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title="Réglages" />
      <StockPolicyPanel />
      <TestResetPanel />
      {isAdmin && <>
      <form onSubmit={submit} className="grid">
        <Panel title="Taux de TVA">
          <div className="panel-body" style={{ display: 'grid', gap: 'var(--sp-3)' }}>
            <p className="notice"><Icon name="info" />Liste provisoire (20, 14, 10, 7, 0 %) : faites-la valider par votre comptable.</p>
            <div className="checks">
              {rates.map((r) => (
                <Badge key={r} tone="blue">{r} %
                  <button type="button" className="link" aria-label={`Retirer ${r} %`} onClick={() => setRates((x) => x.filter((y) => y !== r))}><Icon name="x" size={12} /></button>
                </Badge>
              ))}
            </div>
            <div className="toolbar">
              <input inputMode="numeric" value={newRate} placeholder="Taux en %" aria-label="Nouveau taux" style={{ width: 120 }} onChange={(e) => setNewRate(e.target.value)} />
              <Button small icon="plus" disabled={rate === null || rates.includes(rate)} onClick={() => { if (rate !== null) setRates((x) => [...x, rate].sort((a, b) => b - a)); setNewRate('') }}>Ajouter</Button>
            </div>
            <p className="muted small">Un taux encore porté par un article ne peut pas être retiré : changez d’abord ces articles.</p>
          </div>
        </Panel>
        <Panel title="Fuseau horaire">
          <div className="panel-body form">
            <Field label="Fuseau des rapports et des listes" hint="Une vente à 23h30 UTC compte le lendemain à Casablanca." wide>
              <input value={timeZone} onChange={(e) => setTimeZone(e.target.value)} placeholder="Africa/Casablanca" />
            </Field>
          </div>
        </Panel>
        <div className="form-actions">
          {error && <p className="alert"><Icon name="alert" />{error}</p>}
          <Button type="submit" variant="primary" icon="check" busy={busy} disabled={rates.length === 0 || !timeZone.trim()}>Enregistrer</Button>
        </div>
      </form>
      <BreaklinePanel />
      </>}
    </>
  )
}

/**
 * Vente hors stock (contrat 0.11), magasin par magasin. Désactivée : la caisse refuse un article au-delà du
 * stock qu'elle connaît. Activée : la vente passe et la ligne apparaît dans « Ventes hors stock à régulariser » (Stock).
 */
function StockPolicyPanel() {
  const { me, reloadMe, notify } = useApp()
  const [busy, setBusy] = useState<string | null>(null)

  async function toggle(store: Store) {
    setBusy(store.id)
    try {
      await api.put<Store>(`/admin/stores/${encodeURIComponent(store.id)}/stock-policy`, { allow_out_of_stock: !store.allow_out_of_stock })
      await reloadMe()
      notify(store.allow_out_of_stock ? `${store.name} : vente hors stock refusée.` : `${store.name} : vente hors stock autorisée et signalée.`)
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Enregistrement impossible.', 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Panel title="Vente d’un article hors stock">
      <div className="panel-body" style={{ display: 'grid', gap: 'var(--sp-3)' }}>
        <p className="muted small">
          Désactivée : la caisse refuse une quantité supérieure au stock qu’elle connaît (« Stock insuffisant : 2 restants »).
          Activée : la vente passe, le stock peut devenir négatif, et la ligne est listée dans Stock → « Ventes hors stock à régulariser ».
          Un arrivage qui ramène le stock de l’article à zéro ou plus la régularise tout seul.
          Les caisses prennent le changement à leur synchronisation suivante (30 s au plus en ligne).
        </p>
        <ul className="list">
          {me.stores.map((s) => (
            <li key={s.id}>
              <span className="grow"><strong>{s.name}</strong></span>
              <Badge tone={s.allow_out_of_stock ? 'amber' : 'neutral'}>{s.allow_out_of_stock ? 'Autorisée' : 'Refusée'}</Badge>
              <Button small busy={busy === s.id} onClick={() => void toggle(s)}>{s.allow_out_of_stock ? 'Refuser' : 'Autoriser'}</Button>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  )
}

interface ResetPreview {
  sales: number; refunds: number; cash_sessions: number; cash_movements: number; customer_payments: number
  out_of_stock_lines: number; stock_products: number; last_reset_at: string | null; locked: string | null
}

/**
 * Remise à zéro avant ouverture (administrateur) : efface les ventes et sessions de test, en production. Sauvegarde
 * d'abord ; les caisses effacent leurs copies à leur synchro suivante. Verrouillée après la première journée clôturée.
 */
function TestResetPanel() {
  const { me, notify } = useApp()
  const isAdmin = me.user.role === 'admin'
  const { data, reload } = useLoad(() => (isAdmin ? api.get<ResetPreview>('/admin/test-reset') : Promise.resolve(null)), 'test-reset')
  const [stock, setStock] = useState<'restore' | 'keep'>('restore')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  if (!isAdmin || !data) return null
  const nothing = data.sales + data.refunds + data.cash_sessions + data.cash_movements + data.customer_payments === 0

  async function erase() {
    setBusy(true)
    try {
      const res = await api.post<{ backup: string }>('/admin/test-reset', { confirm, stock })
      notify(`Données de test effacées. Sauvegarde faite avant : ${res.backup}. Les caisses se remettent à zéro à leur prochaine synchro.`)
      setConfirm('')
      reload()
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Remise à zéro impossible : rien n’a été effacé.', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel title="Remise à zéro avant ouverture">
      <div className="panel-body" style={{ display: 'grid', gap: 'var(--sp-3)' }}>
        <p className="muted small">
          Efface les ventes, retours, sessions de caisse, mouvements d’espèces, règlements clients et ventes hors stock à
          régulariser faits pendant les essais. Articles, prix, photos, clients, utilisateurs et réglages restent. Une
          sauvegarde de la base est faite juste avant. Chaque caisse efface aussi ses copies à sa synchro suivante :
          faites-le caisses ouvertes et connectées, sans vente en cours.
        </p>
        {data.locked ? <p className="notice"><Icon name="lock" />{data.locked}</p> : (
          <>
            <p><strong>Sera effacé :</strong> {data.sales} vente(s), {data.refunds} retour(s), {data.cash_sessions} session(s) de caisse,
              {' '}{data.cash_movements} mouvement(s) d’espèces, {data.customer_payments} règlement(s), {data.out_of_stock_lines} vente(s) hors stock.</p>
            <label className="check"><input type="radio" checked={stock === 'restore'} onChange={() => setStock('restore')} />
              Remettre le stock comme avant les ventes de test ({data.stock_products} article(s) concerné(s))</label>
            <label className="check"><input type="radio" checked={stock === 'keep'} onChange={() => setStock('keep')} />
              Laisser le stock tel quel (un inventaire suit)</label>
            <Field label="Tapez EFFACER pour confirmer">
              <input value={confirm} autoComplete="off" onChange={(e) => setConfirm(e.target.value)} />
            </Field>
            <div><Button variant="danger" icon="trash" busy={busy} disabled={confirm !== 'EFFACER' || nothing} onClick={() => void erase()}>
              Effacer les données de test</Button></div>
          </>
        )}
        {data.last_reset_at && <p className="muted small">Dernière remise à zéro : {new Date(data.last_reset_at).toLocaleString('fr-FR')}</p>}
      </div>
    </Panel>
  )
}
