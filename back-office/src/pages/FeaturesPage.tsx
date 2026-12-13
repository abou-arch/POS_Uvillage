// Fonctionnalités (contrat 0.36) : un interrupteur par fonctionnalité, magasin par magasin. Éteinte, elle disparaît de
// la caisse (à sa synchro suivante) et des menus ; les réglages détaillés restent dans « Réglages ».
import { useState } from 'react'
import { api, ApiError } from '../api/client'
import type { FeatureKey, Store } from '../api/types'
import { Explain } from '../components/Explain'
import { Icon, PageHeader, type IconName } from '../components/ui'
import type { TermKey } from '../lib/glossary'
import { useApp } from '../lib/hooks'

interface Tile {
  id: string; icon: IconName; label: string; term: TermKey; color: string
  on: (s: Store) => boolean
  set: (s: Store, on: boolean, userId: string) => Promise<unknown>
  detail?: boolean // réglage détaillé dans « Réglages »
}

const put = (s: Store, path: string, body: unknown) => api.put<Store>(`/admin/stores/${encodeURIComponent(s.id)}/${path}`, body)
const feature = (key: FeatureKey, icon: IconName, label: string, color: string): Tile => ({
  id: key, icon, label, term: `f_${key}` as TermKey, color,
  on: (s) => s.features?.[key] !== false,
  set: (s, on) => put(s, 'features', { [key]: on }),
})

const AT_REGISTER: Tile[] = [
  feature('breakline', 'merge', 'Commandes en ligne', 'var(--s7)'),
  feature('credit', 'user', 'Vente à crédit', 'var(--s4)'),
  feature('qr', 'scan', 'Paiement QR', 'var(--ink)'),
  feature('charges', 'plus', 'Frais rapides', 'var(--s5)'),
  feature('reception', 'truck', 'Arrivage', 'var(--s1)'),
  feature('loss', 'trash', 'Pertes', 'var(--s8)'),
  feature('count', 'clipboard', 'Comptage', 'var(--s3)'),
]

const STORE_RULES: Tile[] = [
  { id: 'out_of_stock', icon: 'box', label: 'Vente hors stock', term: 'f_out_of_stock', color: 'var(--s2)',
    on: (s) => s.allow_out_of_stock, set: (s, on) => put(s, 'stock-policy', { allow_out_of_stock: on }) },
  { id: 'printing', icon: 'print', label: 'Ticket automatique', term: 'f_printing', color: 'var(--s6)', detail: true,
    on: (s) => (s.printing?.mode ?? 'threshold') !== 'never', set: (s, on) => put(s, 'printing', { mode: on ? 'threshold' : 'never' }) },
  { id: 'rounding', icon: 'coins', label: 'Arrondi des espèces', term: 'f_rounding', color: 'var(--s4)', detail: true,
    on: (s) => (s.rounding?.step ?? 50) > 0, set: (s, on) => put(s, 'rounding', { step: on ? 50 : 0 }) },
  { id: 'pins', icon: 'pin', label: 'Épingles par défaut', term: 'f_pins', color: 'var(--s7)', detail: true,
    on: (s) => !!s.pins_model, set: (s, on, userId) => put(s, 'pins-model', { user_id: on ? userId : null }) },
]

export function FeaturesPage() {
  const { me, storeId } = useApp()
  const [chosen, setChosen] = useState(storeId || me.stores[0]?.id || '')
  const store = me.stores.find((s) => s.id === chosen) ?? me.stores[0]
  if (!store) return <PageHeader title="Fonctionnalités" />
  return (
    <>
      <PageHeader title="Fonctionnalités" />
      {me.stores.length > 1 && (
        <div className="chips" role="tablist" aria-label="Magasin">
          {me.stores.map((s) => (
            <button key={s.id} type="button" role="tab" aria-selected={s.id === store.id} className={`chip${s.id === store.id ? ' on' : ''}`}
              onClick={() => setChosen(s.id)}><Icon name="store" size={14} />{s.name}</button>
          ))}
        </div>
      )}
      <h2 className="section-title"><Icon name="register" size={16} />À la caisse</h2>
      <div className="feature-grid">{AT_REGISTER.map((t) => <FeatureTile key={t.id} tile={t} store={store} />)}</div>
      <h2 className="section-title"><Icon name="settings" size={16} />Règles du magasin</h2>
      <div className="feature-grid">{STORE_RULES.map((t) => <FeatureTile key={t.id} tile={t} store={store} />)}</div>
    </>
  )
}

function FeatureTile({ tile, store }: { tile: Tile; store: Store }) {
  const { me, reloadMe, notify } = useApp()
  const [busy, setBusy] = useState(false)
  const on = tile.on(store)
  async function toggle() {
    setBusy(true)
    try {
      await tile.set(store, !on, me.user.id)
      await reloadMe()
      notify(`${tile.label} : ${on ? 'éteint' : 'allumé'}.`)
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Changement impossible.', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={`feature-tile${on ? ' on' : ''}`} style={{ '--c': tile.color } as React.CSSProperties}>
      <span className="feature-icon"><Icon name={tile.icon} size={26} /></span>
      <span className="feature-name">{tile.label}<Explain term={tile.term} /></span>
      <span className="feature-foot">
        <button type="button" role="switch" aria-checked={on} aria-label={`${tile.label} : ${on ? 'allumé' : 'éteint'}`}
          className="switch" disabled={busy} onClick={() => void toggle()}><span /></button>
        <span className="feature-state">{on ? 'Allumé' : 'Éteint'}</span>
        {tile.detail && on && <a className="feature-detail" href="#/reglages" title="Régler" aria-label={`Régler : ${tile.label}`}><Icon name="settings" size={16} /></a>}
      </span>
    </div>
  )
}
