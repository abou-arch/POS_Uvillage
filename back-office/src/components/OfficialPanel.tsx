// Fiche officielle d'un article (Open Food Facts, Open Beauty Facts, Open Products Facts, via BreakLine), à côté de la
// fiche : nom, photo, catégorie, description, ingrédients, Nutri-Score, prix vus ailleurs. Rien n'est remplacé tout
// seul : chaque information a son bouton « Utiliser ». Les prix ne sont qu'une information.
import { useState } from 'react'
import { api } from '../api/client'
import type { Category, OfficialResult, Product } from '../api/types'
import { useLoad } from '../lib/hooks'
import { matchingCategory, priceLabel, sameText } from '../lib/official'
import { Button, Icon, Panel } from './ui'

type Action = () => Promise<unknown>

function UseButton({ same, onUse, title, disabled }: { same: boolean; onUse: Action; title: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false)
  if (same) return <span className="official-same"><Icon name="check" size={14} />Pareil</span>
  return (
    <Button small variant="primary" icon="arrowLeft" title={title} busy={busy} disabled={disabled}
      onClick={() => { setBusy(true); void onUse().finally(() => setBusy(false)) }}>Utiliser</Button>
  )
}

export function OfficialPanel({ p, categories, canName, canCategory, canPhoto, onName, onCategory, onPhoto }: {
  p: Product; categories: Category[]
  canName: boolean; canCategory: boolean; canPhoto: boolean
  onName: (name: string) => Promise<unknown>; onCategory: (id: string) => Promise<unknown>; onPhoto: Action
}) {
  const [refresh, setRefresh] = useState(0)
  const { data, loading } = useLoad(
    () => api.get<OfficialResult>(`/admin/products/${encodeURIComponent(p.id)}/official${refresh ? '?refresh=1' : ''}`),
    `${p.id}:${p.barcode}:${refresh}`,
  )
  const [photoDone, setPhotoDone] = useState(false)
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
      <div className="official-grid">
        {s.image_url && (
          <div className="official-photo">
            <img src={s.image_url} alt={s.name} loading="lazy" />
            {canPhoto && <UseButton same={photoDone} title="Mettre cette photo sur l’article" onUse={async () => { await onPhoto(); setPhotoDone(true) }} />}
          </div>
        )}
        <dl className="official-rows">
          <div><dt><Icon name="edit" size={16} /></dt><dd><b>{s.name}</b><small>votre nom : {p.name}</small></dd>
            {canName && <UseButton same={sameText(s.name, p.name)} title="Prendre ce nom" onUse={() => onName(s.name)} />}</div>
          {s.category_hint && (
            <div><dt><Icon name="tag" size={16} /></dt><dd>{s.category_hint}<small>{category ? `votre catégorie « ${category.name} »` : 'pas de catégorie de ce nom chez vous'}</small></dd>
              {canCategory && category && <UseButton same={category.id === p.category_id} title="Ranger dans cette catégorie" onUse={() => onCategory(category.id)} />}</div>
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
