// Prix modifié directement dans la liste des articles : que faire de la saisie ? Fonction pure, testée.
import { parseMad } from './format'

export type PriceEdit =
  | { kind: 'none' } // rien tapé, ou le même prix : on n'envoie rien
  | { kind: 'invalid' } // pas un montant, ou 0 DH (un article à 0 DH n'est pas vendable)
  | { kind: 'save'; price: number; change: number } // nouveau prix en centimes, écart en % (arrondi, signé)

export function priceEdit(text: string, current: number): PriceEdit {
  if (!text.trim()) return { kind: 'none' }
  const price = parseMad(text)
  if (price === null || price <= 0) return { kind: 'invalid' }
  if (price === current) return { kind: 'none' }
  const change = current > 0 ? Math.round(((price - current) / current) * 100) : 0
  return { kind: 'save', price, change }
}

/** Écart au-delà duquel on redemande (faute de frappe probable : 120 DH au lieu de 12). */
export const BIG_CHANGE_PERCENT = 50
export const bigChange = (e: PriceEdit) => e.kind === 'save' && Math.abs(e.change) >= BIG_CHANGE_PERCENT
