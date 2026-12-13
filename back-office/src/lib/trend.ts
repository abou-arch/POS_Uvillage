// Évolution entre deux périodes, dite simplement : « ×23 » plutôt que « +2 234 % », « Nouveau » quand il n'y avait
// rien avant, « Pareil » pour un petit écart. Les pourcentages ne restent que pour les écarts modérés (−50 % à +100 %).

export type TrendTone = 'up' | 'down' | 'same' | 'new'
export interface Trend { tone: TrendTone; text: string }

const fr = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })

/** null : rien à comparer (les deux périodes sont vides). */
export function trend(current: number, previous: number): Trend | null {
  if (previous <= 0 && current <= 0) return null
  if (previous <= 0) return { tone: 'new', text: 'Nouveau' }
  if (current <= 0) return { tone: 'down', text: 'Aucun' }
  const ratio = current / previous
  if (Math.abs(ratio - 1) < 0.03) return { tone: 'same', text: 'Pareil' }
  if (ratio >= 2) return { tone: 'up', text: `×${fr(ratio < 10 ? Math.round(ratio * 10) / 10 : Math.round(ratio))}` }
  if (ratio <= 0.5) return { tone: 'down', text: `${fr(ratio > 0.1 ? Math.round(10 / ratio) / 10 : Math.round(1 / ratio))} fois moins` }
  const pct = Math.round((ratio - 1) * 100)
  return { tone: pct > 0 ? 'up' : 'down', text: `${pct > 0 ? '+' : '−'}${Math.abs(pct)} %` }
}

/** Avec quoi on compare, en mots : « hier », « la semaine d'avant »… selon la période choisie. */
export function comparedTo(period: string): string {
  switch (period) {
    case 'today': return 'hier'
    case 'yesterday': return 'avant-hier'
    case '7d': return 'les 7 jours d’avant'
    case '30d': return 'les 30 jours d’avant'
    case 'last-month': return 'le mois d’avant'
    default: return 'la période d’avant'
  }
}
