// Stock provisoire : tant que des articles n'ont jamais été comptés, leur stock est une estimation. Le tableau de bord
// montre l'avancement (articles comptés, part des ventes couverte) et les articles à compter en premier.
import { api, qs } from '../api/client'
import { useApp, useLoad } from '../lib/hooks'
import { plural } from '../lib/format'
import { Panel } from './ui'

interface Verification {
  stores: { store_id: string; store_name: string; tracked: number; verified: number; sales_share: number;
    to_count: { product_id: string; name: string; sales_30d: number }[] }[]
}

export function StockVerificationPanel() {
  const { storeId } = useApp()
  const { data } = useLoad(() => api.get<Verification>(`/admin/stock-verification${qs({ store_id: storeId || undefined })}`), storeId)
  const stores = (data?.stores ?? []).filter((s) => s.verified < s.tracked)
  if (stores.length === 0) return null // tout est compté (ou pas le droit) : rien à montrer
  return (
    <>
      {stores.map((s) => {
        const pct = s.tracked ? Math.round((s.verified * 100) / s.tracked) : 100
        return (
          <Panel key={s.store_id} title={`Stock à vérifier${stores.length > 1 || !storeId ? ` · ${s.store_name}` : ''}`} className="stock-verification">
            <div className="panel-body">
            <p>
              <strong>{plural(s.verified, 'article compté', 'articles comptés')}</strong> sur{' '}
              {s.tracked.toLocaleString('fr-FR')} ({pct} %) · <strong>{s.sales_share} %</strong> des ventes sur un stock vérifié.
            </p>
            <div className="sv-bar" role="progressbar" aria-valuenow={s.sales_share} aria-valuemin={0} aria-valuemax={100}
              aria-label="Part des ventes sur un stock vérifié"><span style={{ width: `${s.sales_share}%` }} /></div>
            <p className="muted">
              Les autres stocks sont estimés : BreakLine limite leur quantité par commande. À la caisse, « Recompter » propose
              d’abord ces articles ; un comptage, même sans écart, les rend vérifiés.
            </p>
            {s.to_count.length > 0 && (
              <>
                <h3>À compter en premier (les plus vendus)</h3>
                <ol className="sv-list">
                  {s.to_count.slice(0, 15).map((p) => (
                    <li key={p.product_id}><a href={`#/articles/${p.product_id}`}>{p.name}</a>
                      {p.sales_30d > 0 && <span className="muted"> · {plural(p.sales_30d, 'ticket')} / 30 j</span>}</li>
                  ))}
                </ol>
              </>
            )}
            </div>
          </Panel>
        )
      })}
    </>
  )
}
