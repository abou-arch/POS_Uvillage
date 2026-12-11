// Arrondi des espèces (contrat 0.26) : aperçu de la règle dans les Réglages. La règle qui s'applique aux ventes est
// celle de la caisse et du serveur (pos-caisse/src/lib/totals.js, roundCash) ; celle-ci la recopie pour l'exemple.
import type { Rounding } from '../api/types'

export const ROUNDING_STEPS: { step: number; label: string }[] = [
  { step: 50, label: '0,50 DH (pièce de ½ DH)' },
  { step: 100, label: '1 DH' },
  { step: 10, label: '0,10 DH' },
  { step: 0, label: 'Pas d’arrondi (au centime)' },
]

/** Montant payé en espèces arrondi : au plus proche, égalité selon tie ; jamais 0 pour un montant positif. */
export function roundCash(amount: number, rule: Rounding): number {
  if (!rule.step || amount <= 0) return amount
  const rest = amount % rule.step
  if (rest === 0) return amount
  const down = amount - rest
  const goDown = 2 * rest < rule.step || (2 * rest === rule.step && rule.tie === 'customer')
  return goDown && down > 0 ? down : down + rule.step
}
