// Ventes par article (contrat 0.11, proposé) : classement, évolution et export CSV. Pièces et kg restent dans deux
// colonnes séparées : on n'additionne jamais des pièces et des kilos.
import type { ProductSalesRow } from '../api/types'
import { csvMad, type Cell } from './csv'
import { variation } from './format'

export type Ranking = 'best' | 'worst'

/** Meilleures ventes : CA décroissant ; moins bonnes : CA croissant (les articles tombés à 0 en premier). */
export function rankRows(rows: ProductSalesRow[], ranking: Ranking): ProductSalesRow[] {
  const sign = ranking === 'best' ? -1 : 1
  return [...rows].sort((a, b) => sign * (a.ttc - b.ttc) || sign * (a.quantity - b.quantity) || a.code.localeCompare(b.code))
}

/** Évolution du CA en % par rapport à la période précédente de même durée ; null si rien avant. */
export const evolution = (r: ProductSalesRow): number | null => variation(r.ttc, r.previous_ttc)

/** Part du CA (pour mille) → « 12,5 % ». */
export const shareLabel = (perMille: number) => `${(perMille / 10).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`

const num3 = (q: number) => String(Math.round(q * 1000) / 1000).replace('.', ',')

export const CSV_HEAD = ['Code', 'Article', 'Catégorie', 'Pièces', 'Kg', 'CA TTC', 'Tickets', 'Part du CA (%)', 'CA période précédente', 'Évolution (%)']

export function csvRows(rows: ProductSalesRow[]): Cell[][] {
  return rows.map((r) => {
    const ev = evolution(r)
    return [
      r.code, r.name, r.category_name ?? '',
      r.unit === 'kg' ? '' : num3(r.quantity), r.unit === 'kg' ? num3(r.quantity) : '',
      csvMad(r.ttc), r.tickets, num3(r.share / 10), csvMad(r.previous_ttc), ev === null ? '' : num3(ev),
    ]
  })
}
