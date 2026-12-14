// Réglages : vente hors stock par magasin (responsables et administrateur) ; impression du ticket par magasin, taux de TVA proposés pour les articles,
// fuseau horaire des rapports, connexion BreakLine (administrateur seulement).
import { useState, type FormEvent } from 'react'
import { api, ApiError } from '../api/client'
import type { AdminUser, Printing, Rounding, Settings, Store } from '../api/types'
import { BreaklinePanel } from '../components/BreaklinePanel'
import { Explain } from '../components/Explain'
import { Badge, Button, Field, Icon, PageHeader, Panel, type IconName } from '../components/ui'
import { centsToInput, formatMad, parseMad } from '../lib/format'
import { useApp, useLoad } from '../lib/hooks'
import { roundCash, ROUNDING_STEPS } from '../lib/rounding'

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
      {/* Sommaire : chaque réglage à une touche (l'adresse #/… sert à la navigation, on fait défiler sans la changer). */}
      {isAdmin && (
        <nav className="settings-index" aria-label="Sommaire des réglages">
          {SECTIONS.map((x) => (
            <button key={x.id} type="button" className={`chip${x.id === 'reglage-danger' ? ' danger' : ''}`}
              onClick={() => document.getElementById(x.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
              <Icon name={x.icon} size={14} />{x.label}
            </button>
          ))}
        </nav>
      )}
      {isAdmin && <>
      <div id="reglage-impression" className="settings-anchor"><PrintingPanel /></div>
      <div id="reglage-arrondi" className="settings-anchor"><RoundingPanel /></div>
      <div id="reglage-epingles" className="settings-anchor"><PinsModelPanel /></div>
      <div id="reglage-epuise" className="settings-anchor"><SoldOutPanel /></div>
      </>}
      <div id="reglage-stock" className="settings-anchor"><StockPolicyPanel /></div>
      {isAdmin && <>
      <form id="reglage-general" onSubmit={submit} className="grid settings-anchor">
        <Panel title="Taux de TVA">
          <div className="panel-body" style={{ display: 'grid', gap: 'var(--sp-3)' }}>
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
            <ul className="tip-chips"><li><Icon name="users" size={16} />À valider avec votre comptable</li><li><Icon name="lock" size={16} />Un taux utilisé par un article reste</li></ul>
          </div>
        </Panel>
        <Panel title="Fuseau horaire">
          <div className="panel-body form">
            <Field label="Fuseau des rapports" hint="Maroc : Africa/Casablanca" wide>
              <input value={timeZone} onChange={(e) => setTimeZone(e.target.value)} placeholder="Africa/Casablanca" />
            </Field>
          </div>
        </Panel>
        <div className="form-actions">
          {error && <p className="alert"><Icon name="alert" />{error}</p>}
          <Button type="submit" variant="primary" icon="check" busy={busy} disabled={rates.length === 0 || !timeZone.trim()}>Enregistrer</Button>
        </div>
      </form>
      <div id="reglage-breakline" className="settings-anchor"><BreaklinePanel /></div>
      </>}
      {/* Tout en bas, à part : l'action qui efface. */}
      <div id="reglage-danger" className="settings-anchor danger-zone"><TestResetPanel /></div>
    </>
  )
}

const SECTIONS: { id: string; label: string; icon: IconName }[] = [
  { id: 'reglage-impression', label: 'Impression du ticket', icon: 'print' },
  { id: 'reglage-arrondi', label: 'Arrondi des espèces', icon: 'coins' },
  { id: 'reglage-epingles', label: 'Épingles par défaut', icon: 'pin' },
  { id: 'reglage-epuise', label: 'Pain épuisé', icon: 'clock' },
  { id: 'reglage-stock', label: 'Vente hors stock', icon: 'box' },
  { id: 'reglage-general', label: 'TVA et fuseau horaire', icon: 'settings' },
  { id: 'reglage-breakline', label: 'BreakLine', icon: 'merge' },
  { id: 'reglage-danger', label: 'Remise à zéro', icon: 'trash' },
]

/**
 * Épingles par défaut des caisses (contrat 0.34), magasin par magasin (administrateur) : un caissier qui n'a pas encore
 * rangé ses épingles voit celles du compte choisi ici (un administrateur ou un responsable).
 */
function PinsModelPanel() {
  const { me } = useApp()
  const { data } = useLoad(() => api.get<AdminUser[]>('/admin/users'), 'users')
  const models = (data ?? []).filter((u) => u.active && !u.pending && u.role !== 'cashier')
  return (
    <Panel title="Épingles par défaut des caisses" actions={<Explain term="f_pins" />}>
      <div className="panel-body" style={{ display: 'grid', gap: 'var(--sp-4)' }}>
        <ol className="steps-row">
          <li><Icon name="register" size={18} />Ouvrez la caisse avec ce compte</li>
          <li><Icon name="pin" size={18} />Rangez « Mes épingles »</li>
          <li><Icon name="users" size={18} />Les caissiers les voient</li>
        </ol>
        {me.stores.map((s) => <PinsModelForm key={s.id} store={s} models={models} />)}
      </div>
    </Panel>
  )
}

function PinsModelForm({ store, models }: { store: Store; models: AdminUser[] }) {
  const { reloadMe, notify } = useApp()
  const saved = store.pins_model?.user_id ?? ''
  const [userId, setUserId] = useState(saved)
  const [busy, setBusy] = useState(false)
  const shown = models.filter((u) => u.role === 'admin' || u.store_ids.includes(store.id))
  // Compte choisi qui n'est plus proposé (désactivé, changé de rôle) : gardé dans la liste pour qu'on le voie.
  const missing = saved && !shown.some((u) => u.id === saved)

  async function save() {
    setBusy(true)
    try {
      await api.put<Store>(`/admin/stores/${encodeURIComponent(store.id)}/pins-model`, { user_id: userId || null })
      await reloadMe()
      const name = models.find((u) => u.id === userId)?.name
      notify(`${store.name} : ${name ? `épingles de ${name} par défaut` : 'épingles du magasin par défaut'}.`)
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Enregistrement impossible.', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <fieldset style={{ display: 'grid', gap: 'var(--sp-2)', border: 0, padding: 0, margin: 0 }}>
      <legend><strong>{store.name}</strong></legend>
      <Field label="Montrer les épingles de">
        <select value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">Personne (épingles du magasin)</option>
          {missing && <option value={saved}>{store.pins_model?.name ?? 'Compte retiré'} (plus disponible)</option>}
          {shown.map((u) => (
            <option key={u.id} value={u.id}>{u.name} — {u.role === 'admin' ? 'administrateur' : 'responsable'}</option>
          ))}
        </select>
      </Field>
      <div><Button small variant="primary" icon="check" busy={busy} disabled={userId === saved} onClick={() => void save()}>Enregistrer</Button></div>
    </fieldset>
  )
}

/** Durées proposées pour le retour automatique d'un article épuisé (contrat 0.37), en minutes. */
const SOLD_OUT_CHOICES = [10, 15, 20, 30, 45, 60]

/**
 * Pain épuisé (contrat 0.37), magasin par magasin (administrateur) : à la caisse, un toucher « Épuisé » sur un article
 * non compté le retire de BreakLine ; il revient tout seul après cette durée.
 */
function SoldOutPanel() {
  const { me } = useApp()
  return (
    <Panel title="Pain épuisé : retour automatique">
      <div className="panel-body" style={{ display: 'grid', gap: 'var(--sp-4)' }}>
        <ul className="tip-chips">
          <li><Icon name="x" size={16} />« Épuisé » d’un toucher à la caisse</li>
          <li><Icon name="clock" size={16} />Revient tout seul</li>
          <li><Icon name="merge" size={16} />BreakLine : « Bientôt de retour »</li>
        </ul>
        {me.stores.map((s) => <SoldOutForm key={s.id} store={s} />)}
      </div>
    </Panel>
  )
}

function SoldOutForm({ store }: { store: Store }) {
  const { reloadMe, notify } = useApp()
  const saved = store.sold_out_minutes ?? 20
  const [minutes, setMinutes] = useState(saved)
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    try {
      await api.put<Store>(`/admin/stores/${encodeURIComponent(store.id)}/sold-out`, { minutes })
      await reloadMe()
      notify(`${store.name} : un article épuisé revient tout seul après ${minutes} min.`)
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Enregistrement impossible.', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <fieldset style={{ display: 'grid', gap: 'var(--sp-2)', border: 0, padding: 0, margin: 0 }}>
      <legend><strong>{store.name}</strong></legend>
      <div className="segmented" role="group" aria-label="Retour automatique après" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))' }}>
        {[...new Set([...SOLD_OUT_CHOICES, saved])].sort((a, b) => a - b).map((m) => (
          <button key={m} type="button" aria-pressed={minutes === m} className={minutes === m ? 'on' : ''} onClick={() => setMinutes(m)}>
            {m} min
          </button>
        ))}
      </div>
      <div><Button small variant="primary" icon="check" busy={busy} disabled={minutes === saved} onClick={() => void save()}>Enregistrer</Button></div>
    </fieldset>
  )
}

const DEFAULT_ROUNDING: Rounding = { step: 50, tie: 'customer' }

/**
 * Arrondi des espèces (contrat 0.26), magasin par magasin (administrateur) : seule la part payée ou rendue en espèces
 * s'arrondit ; le TTC, la TVA et les paiements par carte restent au centime.
 */
function RoundingPanel() {
  const { me } = useApp()
  return (
    <Panel title="Arrondi des espèces" actions={<Explain term="f_rounding" />}>
      <div className="panel-body" style={{ display: 'grid', gap: 'var(--sp-4)' }}>
        {me.stores.map((s) => <RoundingForm key={s.id} store={s} />)}
      </div>
    </Panel>
  )
}

function RoundingForm({ store }: { store: Store }) {
  const { reloadMe, notify } = useApp()
  const saved = store.rounding ?? DEFAULT_ROUNDING
  const [rule, setRule] = useState(saved)
  const [busy, setBusy] = useState(false)
  const changed = rule.step !== saved.step || rule.tie !== saved.tie
  const example = (cents: number) => `${formatMad(cents)} → ${formatMad(roundCash(cents, rule))}`
  const middle = 3700 + rule.step / 2 // pile entre deux pièces : 37,25 DH au pas de 0,50

  async function save() {
    setBusy(true)
    try {
      await api.put<Store>(`/admin/stores/${encodeURIComponent(store.id)}/rounding`, rule)
      await reloadMe()
      notify(`${store.name} : ${rule.step === 0 ? 'espèces au centime, sans arrondi' : `espèces arrondies à ${formatMad(rule.step)}`}.`)
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Enregistrement impossible.', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <fieldset style={{ display: 'grid', gap: 'var(--sp-2)', border: 0, padding: 0, margin: 0 }}>
      <legend><strong>{store.name}</strong></legend>
      <Field label="Arrondir les espèces à">
        <select value={rule.step} onChange={(e) => setRule({ ...rule, step: Number(e.target.value) })}>
          {ROUNDING_STEPS.map((x) => <option key={x.step} value={x.step}>{x.label}</option>)}
        </select>
      </Field>
      {rule.step > 0 && <>
        <span className="label">Pile au milieu ({formatMad(middle)}), on avantage :</span>
        <div className="choice-tiles two">
          <ChoiceTile on={rule.tie === 'customer'} icon="user" label="Le client" onClick={() => setRule({ ...rule, tie: 'customer' })} />
          <ChoiceTile on={rule.tie === 'store'} icon="store" label="Le magasin" onClick={() => setRule({ ...rule, tie: 'store' })} />
        </div>
        <ul className="tip-chips">{[3700 + Math.floor(rule.step * 0.4), 3700 + Math.ceil(rule.step * 0.6), middle].map((c) => <li key={c}><Icon name="coins" size={16} />{example(c)}</li>)}</ul>
      </>}
      <div><Button small variant="primary" icon="check" busy={busy} disabled={!changed} onClick={() => void save()}>Enregistrer</Button></div>
    </fieldset>
  )
}

const DEFAULT_PRINTING: Printing = { mode: 'threshold', threshold: 5000, documents: true }

/**
 * Impression automatique du ticket (contrat 0.25), magasin par magasin (administrateur). Les caisses prennent le
 * changement à leur synchro suivante.
 */
function PrintingPanel() {
  const { me } = useApp()
  return (
    <Panel title="Impression du ticket de caisse" actions={<Explain term="f_printing" />}>
      <div className="panel-body" style={{ display: 'grid', gap: 'var(--sp-4)' }}>
        {me.stores.map((s) => <PrintingForm key={s.id} store={s} />)}
      </div>
    </Panel>
  )
}

function PrintingForm({ store }: { store: Store }) {
  const { reloadMe, notify } = useApp()
  const saved = store.printing ?? DEFAULT_PRINTING
  const [mode, setMode] = useState(saved.mode)
  const [amount, setAmount] = useState(centsToInput(saved.threshold))
  const [documents, setDocuments] = useState(saved.documents)
  const [busy, setBusy] = useState(false)
  const threshold = parseMad(amount)
  const invalid = mode === 'threshold' && threshold === null
  const changed = mode !== saved.mode || documents !== saved.documents || (mode === 'threshold' && threshold !== saved.threshold)

  async function save() {
    if (invalid) return
    setBusy(true)
    try {
      const body: Partial<Printing> = { mode, documents, ...(mode === 'threshold' && threshold !== null ? { threshold } : {}) }
      await api.put<Store>(`/admin/stores/${encodeURIComponent(store.id)}/printing`, body)
      await reloadMe()
      notify(`${store.name} : ${mode === 'always' ? 'ticket imprimé à chaque vente' : mode === 'never' ? 'ticket imprimé seulement à la demande'
        : `ticket imprimé à partir de ${formatMad(threshold ?? 0)}`}.`)
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Enregistrement impossible.', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <fieldset className="printing-form" style={{ display: 'grid', gap: 'var(--sp-2)', border: 0, padding: 0, margin: 0 }}>
      <legend><strong>{store.name}</strong></legend>
      <div className="choice-tiles">
        <ChoiceTile on={mode === 'threshold'} icon="coins" label="À partir d’un montant" onClick={() => setMode('threshold')} />
        <ChoiceTile on={mode === 'always'} icon="print" label="À chaque vente" onClick={() => setMode('always')} />
        <ChoiceTile on={mode === 'never'} icon="x" label="Sur demande" onClick={() => setMode('never')} />
      </div>
      {mode === 'threshold' && (
        <label className="check">Ticket tout seul dès
          <input className="big-input" inputMode="decimal" value={amount} aria-label="Montant minimum en DH" aria-invalid={invalid} style={{ width: 110 }}
            onChange={(e) => setAmount(e.target.value)} /> DH</label>
      )}
      <label className="switch-row">
        <button type="button" role="switch" aria-checked={documents} className="switch" onClick={() => setDocuments(!documents)}><span /></button>
        <Icon name="receipt" size={18} /><span>Toujours imprimer les preuves</span><Explain term="preuves" />
      </label>
      {invalid && <p className="alert"><Icon name="alert" />Montant invalide (ex. 50)</p>}
      <div><Button small variant="primary" icon="check" busy={busy} disabled={!changed || invalid} onClick={() => void save()}>Enregistrer</Button></div>
    </fieldset>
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
    <Panel title="Vendre un article à 0 en stock" actions={<Explain term="f_out_of_stock" />}>
      <div className="panel-body" style={{ display: 'grid', gap: 'var(--sp-3)' }}>
        <ul className="list">
          {me.stores.map((s) => (
            <li key={s.id}>
              <Icon name="store" /><span className="grow"><strong>{s.name}</strong></span>
              <span className="muted small">{s.allow_out_of_stock ? 'Autorisé, signalé dans Stock' : 'Refusé'}</span>
              <button type="button" role="switch" aria-checked={s.allow_out_of_stock} aria-label={`${s.name} : vente hors stock`} className="switch"
                disabled={busy === s.id} onClick={() => void toggle(s)}><span /></button>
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
        <ul className="tip-chips">
          <li><Icon name="tag" size={16} />Articles, clients, réglages : gardés</li>
          <li><Icon name="download" size={16} />Sauvegarde faite avant</li>
          <li><Icon name="register" size={16} />Caisses connectées, sans vente en cours</li>
        </ul>
        {data.locked ? <p className="notice"><Icon name="lock" />{data.locked}</p> : (
          <>
            <div className="close-summary erase-summary">
              <div className="bad"><Icon name="receipt" size={20} /><b>{data.sales}</b><span>ventes</span></div>
              <div className="bad"><Icon name="undo" size={20} /><b>{data.refunds}</b><span>retours</span></div>
              <div className="bad"><Icon name="register" size={20} /><b>{data.cash_sessions}</b><span>sessions</span></div>
              <div className="bad"><Icon name="coins" size={20} /><b>{data.cash_movements + data.customer_payments}</b><span>mouvements d’argent</span></div>
            </div>
            <span className="label">Le stock :</span>
            <div className="choice-tiles two">
              <ChoiceTile on={stock === 'restore'} icon="undo" label={`Remettre comme avant (${data.stock_products} articles)`} onClick={() => setStock('restore')} />
              <ChoiceTile on={stock === 'keep'} icon="box" label="Laisser tel quel" onClick={() => setStock('keep')} />
            </div>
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

/** Choix en tuile : une icône, quelques mots, un toucher. */
function ChoiceTile({ on, icon, label, onClick }: { on: boolean; icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={`scope-tile${on ? ' on' : ''}`} onClick={onClick}>
      <Icon name={icon} size={22} /><span>{label}</span>
    </button>
  )
}
