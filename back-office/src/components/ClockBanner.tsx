// Données de fuseau du navigateur dépassées (lib/clock.ts) : les heures affichées et les périodes des rapports seraient
// décalées d'une heure. Vérifié une fois à l'ouverture du back-office.
import { api } from '../api/client'
import { clockMismatch } from '../lib/clock'
import { useApp, useLoad } from '../lib/hooks'
import { Icon } from './ui'

export function ClockBanner() {
  const { timeZone } = useApp()
  const { data } = useLoad(() => api.get<{ status: string; clock?: unknown }>('/health'), 'clock')
  if (!data || clockMismatch(data.clock, timeZone) !== true) return null
  return (
    <div className="alert overdue" role="alert">
      <Icon name="alert" />
      <span className="grow">
        <strong>Heure du Maroc fausse sur ce poste : </strong>
        le navigateur n’est pas à jour, les heures et les périodes des rapports seraient décalées d’une heure.
        Mettez Chrome (ou Edge) à jour, puis relancez-le.
      </span>
    </div>
  )
}
