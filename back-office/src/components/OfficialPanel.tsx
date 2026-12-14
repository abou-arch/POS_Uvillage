// Fiche officielle d'un article (Open Food Facts, Open Beauty Facts, Open Products Facts, via BreakLine), à côté de la
// fiche : nom, photo, catégorie, description, ingrédients, Nutri-Score, prix vus ailleurs. Rien n'est remplacé tout
// seul : chaque information a son bouton « Utiliser ». Les prix ne sont qu'une information.
// Le serveur garde la valeur d'avant chaque « Utiliser » : « ↩ Annuler » tout de suite, puis « ↩ « ancienne valeur » »
// plus tard (même après rechargement), tant que la valeur reprise n'a pas été changée à la main entre-temps.
import { useState } from 'react'
import { api, ApiError } from '../api/client'
import type { Category, OfficialField, OfficialResult, OfficialUses, Product } from '../api/types'
import { useApp, useLoad } from '../lib/hooks'
import { matchingCategory, priceLabel, sameText, shortText } from '../lib/official'
import { Button, Icon, Panel } from './ui'

const LABELS: Record<OfficialField, string> = { name: 'Nom repris', category: 'Catégorie reprise', photo: 'Photo reprise' }

interface Changed { uses: OfficialUses }

/** « ↩ « ancienne valeur » » : revenir à ce qu'il y avait avant le « Utiliser ». */
function BackButton({ title, onBack, children }: { title: string; onBack: Action; children: React.ReactNode }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button small icon="undo" title={title} busy={busy}
      onClick={() => { setBusy(true); void onBack().finally(() => setBusy(false)) }}>{children}</Button>
  )
}

type Action = () => Promise<unknown>

function UseButton({ same, onUse, title, disabled }: { same: boolean; onUse: Action; title: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false)
  if (same) return <span className="official-same"><Icon name="check" size={14} />Pareil</span>
  return (
    <Button small variant="primary" icon="arrowLeft" title={title} busy={busy} disabled={disabled}
      onClick={() => { setBusy(true); void onUse().finally(() => setBusy(false)) }}>Utiliser</Button>
  )
}

export function OfficialPanel({ p, categories, canName, canCategory, canPhoto, onChanged }: {
  p: Product; categories: Category[]
  canName: boolean; canCategory: boolean; canPhoto: boolean
  /** Après un « Utiliser » ou un retour : la page relit l'article. */
  onChanged: () => void
}) {
  const { notify } = useApp()
  const [refresh, setRefresh] = useState(0)
  const { data, loading } = useLoad(
    () => api.get<OfficialResult>(`/admin/products/${encodeURIComponent(p.id)}/official${refresh ? '?refresh=1' : ''}`),
    `${p.id}:${p.barcode}:${refresh}`,
  )
  const [fresh, setFresh] = useState<{ id: string; uses: OfficialUses } | null>(null) // retours connus après une action
  const [last, setLast] = useState<OfficialField | null>(null) // dernier « Utiliser » : bandeau « Annuler »
  const path = `/admin/products/${encodeURIComponent(p.id)}`
  const uses: OfficialUses = (fresh?.id === p.id ? fresh.uses : data?.uses) ?? {}

  async function act(call: () => Promise<Changed>, after: () => void, fallback: string) {
    try {
      const r = await call()
      setFresh({ id: p.id, uses: r.uses })
      after()
      onChanged()
    } catch (e) {
      notify(e instanceof ApiError ? e.message : fallback, 'error')
    }
  }
  const use = (field: OfficialField) => act(
    () => (field === 'photo' ? api.post<Changed>(`${path}/official-photo`, {}) : api.post<Changed>(`${path}/official-use`, { field })),
    () => setLast(field), 'Non enregistré.')
  const back = (field: OfficialField) => act(
    () => api.post<Changed>(`${path}/official-revert`, { field }), () => setLast(null), 'Retour impossible.')
  const backOf = (field: OfficialField) => (uses[field]?.revertible && last !== field ? uses[field] : undefined)

  if (!p.barcode) return null
  const again = <Button small icon="refresh" title="Redemander la fiche" onClick={() => setRefresh((n) => n + 1)} />
  const head = <><Icon name="sparkle" size={18} />Fiche officielle</>
  if (!data) return loading ? <Panel className="official"><p className="panel-body muted small">{head} …</p></Panel> : null
  if (!data.lookable) return null // code maison, étiquette de balance : absent des bases publiques
  const s = data.sheet
  if (!s) {
    return (
      <Panel className="official">
        <p className="official-empty panel-body muted small"><Icon name="info" size={16} />
          {data.available ? 'Aucune fiche officielle pour ce code-barres.' : 'Fiche officielle indisponible (BreakLine non joignable).'}{again}</p>
      </Panel>
    )
  }
  const category = matchingCategory(s.category_hint, categories)
  return (
    <Panel className="official" title="✨ Fiche officielle" actions={<><span className="muted small">{s.source}</span>{again}</>}>
      <div className="panel-body">
      {last && uses[last]?.revertible && (
        <p className="official-undo" role="status"><Icon name="check" size={16} />{LABELS[last]}
          <BackButton title="Annuler : remettre comme avant" onBack={() => back(last)}>Annuler</BackButton></p>
      )}
      <div className="official-grid">
        {s.image_url && (
          <div className="official-photo">
            <img src={s.image_url} alt={s.name} loading="lazy" />
            {canPhoto && <UseButton same={Boolean(uses.photo?.revertible)} title="Mettre cette photo sur l’article" onUse={() => use('photo')} />}
            {canPhoto && backOf('photo') && (
              <BackButton title="Revenir à la photo d’avant" onBack={() => back('photo')}>
                {uses.photo?.previous ? <img className="official-back-thumb" src={uses.photo.previous} alt="photo d’avant" /> : 'sans photo'}
              </BackButton>
            )}
          </div>
        )}
        <dl className="official-rows">
          <div><dt><Icon name="edit" size={16} /></dt><dd><b>{s.name}</b><small>votre nom : {p.name}</small>
            {canName && backOf('name') && (
              <BackButton title={`Revenir au nom « ${uses.name?.previous ?? ''} »`} onBack={() => back('name')}>« {shortText(uses.name?.previous)} »</BackButton>
            )}</dd>
            {canName && <UseButton same={sameText(s.name, p.name)} title="Prendre ce nom" onUse={() => use('name')} />}</div>
          {s.category_hint && (
            <div><dt><Icon name="tag" size={16} /></dt><dd>{s.category_hint}<small>{category ? `votre catégorie « ${category.name} »` : 'pas de catégorie de ce nom chez vous'}</small>
              {canCategory && backOf('category') && (
                <BackButton title={`Revenir à la catégorie « ${uses.category?.previous_label ?? 'aucune'} »`} onBack={() => back('category')}>
                  « {uses.category?.previous_label ?? 'aucune'} »</BackButton>
              )}</dd>
              {canCategory && category && <UseButton same={category.id === p.category_id} title="Ranger dans cette catégorie" onUse={() => use('category')} />}</div>
          )}
          {s.description && <div><dt><Icon name="clipboard" size={16} /></dt><dd>{s.description}<small>description en ligne : à reprendre dans BreakLine</small></dd></div>}
        </dl>
      </div>
      <ul className="product-facts official-facts">
        {s.nutriscore && <li className={`nutri n-${s.nutriscore}`}>Nutri-Score {s.nutriscore.toUpperCase()}</li>}
        {s.origins && <li><Icon name="pin" size={14} />{s.origins}</li>}
        {s.allergens.map((a) => <li key={a} className="off"><Icon name="alert" size={14} />{a}</li>)}
        {s.labels.map((l) => <li key={l}><Icon name="check" size={14} />{l}</li>)}
      </ul>
      {s.ingredients && <details className="official-more"><summary>Ingrédients</summary><p>{s.ingredients}</p></details>}
      {data.prices.length > 0 && (
        <div className="official-prices">
          <p className="muted small"><Icon name="coins" size={14} />Prix vus ailleurs · pour info, jamais appliqués</p>
          <ul>
            {data.prices.map((x, i) => (
              <li key={i}><b>{priceLabel(x.amount_cents, x.currency)}</b>
                {x.place && <span>{x.place}</span>}{x.date && <span className="muted">{x.date.split('-').reverse().join('/')}</span>}</li>
            ))}
          </ul>
        </div>
      )}
      </div>
    </Panel>
  )
}
