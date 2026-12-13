// Sortie de stock (ajustement négatif) : le motif choisi d'un toucher devient la note du mouvement.
import type { MoveKind } from '../api/types'
import type { IconName } from '../components/ui'

export const MOVE_ICONS: Record<MoveKind, IconName> = { sale: 'cart', refund: 'undo', cancel: 'x', receipt: 'truck', adjustment: 'edit', inventory: 'clipboard' }

export const OUT_REASONS: { id: string; label: string; icon: IconName }[] = [
  { id: 'broken', label: 'Cassé', icon: 'trash' },
  { id: 'expired', label: 'Périmé', icon: 'calendar' },
  { id: 'stolen', label: 'Volé', icon: 'alert' },
  { id: 'used', label: 'Consommé', icon: 'bag' },
  { id: 'other', label: 'Autre', icon: 'edit' },
]

/** Note envoyée avec la sortie ; null tant que le motif manque (« Autre » demande quelques mots). */
export function outNote(reason: string, other: string): string | null {
  if (reason === 'other') return other.trim() || null
  return OUT_REASONS.find((r) => r.id === reason)?.label ?? null
}
