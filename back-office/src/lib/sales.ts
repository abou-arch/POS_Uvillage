// Ventes en images : une icône par moyen de paiement et par motif de retour, l'état d'un ticket en une pastille.
import type { Method } from '../api/types'
import type { IconName } from '../components/ui'

export const METHOD_ICONS: Record<Method, IconName> = { cash: 'coins', card: 'wallet', mobile: 'register', qr: 'scan', credit: 'user' }

export const REASON_ICONS: Record<string, IconName> = { defective: 'alert', cashier_error: 'edit', changed_mind: 'undo', other: 'info' }

export interface SaleState { tone: 'green' | 'amber' | 'red'; icon: IconName; label: string }

/** Annulée (rouge), reste à payer (orange, montant dû), sinon payée (vert). */
export function saleState(s: { status: 'completed' | 'cancelled'; due: number }, formatMad: (c: number) => string): SaleState {
  if (s.status === 'cancelled') return { tone: 'red', icon: 'x', label: 'Annulée' }
  if (s.due > 0) return { tone: 'amber', icon: 'user', label: `Reste ${formatMad(s.due)}` }
  return { tone: 'green', icon: 'check', label: 'Payée' }
}

/** Moyens de paiement distincts, dans l'ordre d'apparition. */
export const distinctMethods = (methods: Method[]): Method[] => [...new Set(methods)]

/** Écart de caisse en mots : « Juste », « Manque 20,00 DH » (moins que prévu), « En trop 5,00 DH ». */
export function cashGap(value: number, formatMad: (c: number) => string): SaleState {
  if (value === 0) return { tone: 'green', icon: 'check', label: 'Juste' }
  if (value < 0) return { tone: 'red', icon: 'arrowDown', label: `Manque ${formatMad(-value)}` }
  return { tone: 'amber', icon: 'arrowUp', label: `En trop ${formatMad(value)}` }
}

/** Un taux dit en dirhams plutôt qu'en % : 22,4 → « 22 DH sur 100 DH ». */
export const per100 = (rate: number) => `${Math.round(rate).toLocaleString('fr-FR')} DH sur 100 DH`
