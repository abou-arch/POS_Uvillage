// Éléments à régulariser en retard (contrat 0.14) : en haut de chaque page tant qu'ils ne sont pas traités. Sans eux,
// les listes « à régulariser » ne sont que des signalements, et la cohérence du stock dépend de la mémoire de chacun.
import { api, qs } from '../api/client'
import { formatDateTime, plural } from '../lib/format'
import { useApp, useLoad, useRoute } from '../lib/hooks'
import { Icon } from './ui'

interface Overdue {
  hours: number
  out_of_stock: { count: number; oldest: string | null }
  receptions: { count: number; oldest: string | null }
}

export function OverdueBanner() {
  const { storeId, timeZone } = useApp()
  const route = useRoute()
  // Relu à chaque changement de page : un élément traité disparaît dès la page suivante.
  const { data } = useLoad(() => api.get<Overdue>(`/admin/overdue${qs({ store_id: storeId })}`), `${storeId}|${route.join('/')}`)
  if (!data || (data.out_of_stock.count === 0 && data.receptions.count === 0)) return null
  return (
    <div className="alert overdue" role="alert">
      <Icon name="alert" />
      <span className="grow">
        <strong>À traiter, en attente depuis plus de {data.hours} h : </strong>
        {data.out_of_stock.count > 0 && (
          <a href="#/stock">{plural(data.out_of_stock.count, 'vente hors stock', 'ventes hors stock')} à régulariser
            {data.out_of_stock.oldest ? ` (depuis le ${formatDateTime(data.out_of_stock.oldest, timeZone)})` : ''}</a>
        )}
        {data.out_of_stock.count > 0 && data.receptions.count > 0 && ' · '}
        {data.receptions.count > 0 && (
          <a href="#/achats">{plural(data.receptions.count, 'arrivage')} de la caisse à rattacher
            {data.receptions.oldest ? ` (depuis le ${formatDateTime(data.receptions.oldest, timeZone)})` : ''}</a>
        )}
        . Le stock de la caisse et de BreakLine reste faux tant qu’ils ne sont pas traités.
      </span>
    </div>
  )
}
