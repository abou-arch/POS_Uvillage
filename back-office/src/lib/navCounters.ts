// Pastilles du menu de gauche : quelle page attend une action, combien, et pourquoi (infobulle). Fonction pure, testée.
import type { Counters } from '../api/types'
import { plural } from './format'

export interface NavBadge { n: number; tone: 'amber' | 'red'; title: string }

export function navBadges(c: Counters | null): Record<string, NavBadge> {
  const out: Record<string, NavBadge> = {}
  if (!c) return out
  const put = (page: string, n: number, tone: NavBadge['tone'], title: string) => { if (n > 0) out[page] = { n, tone, title } }
  put('a-verifier', c.review, 'amber', `${plural(c.review, 'opération')} à vérifier`)
  // Stock : une vente hors stock à régulariser passe avant les alertes de stock bas (plus urgent).
  const stockTitle = [c.out_of_stock && `${plural(c.out_of_stock, 'vente')} hors stock à régulariser`,
    c.stock_alerts && `${plural(c.stock_alerts, 'article')} en stock bas`].filter(Boolean).join(' · ')
  if (c.out_of_stock > 0) put('stock', c.out_of_stock, 'red', stockTitle)
  else put('stock', c.stock_alerts, 'amber', stockTitle)
  put('achats', c.receptions_open, 'amber', `${plural(c.receptions_open, 'arrivage saisi', 'arrivages saisis')} à la caisse, à rattacher à une facture`)
  put('permissions', c.permission_requests, 'red', `${plural(c.permission_requests, 'droit demandé', 'droits demandés')} depuis la caisse`)
  put('utilisateurs', c.account_requests, 'red', `${plural(c.account_requests, 'demande')} de compte`)
  return out
}

/** Nombre affiché : au-delà de 99, « 99+ » (la pastille garde sa taille). */
export const badgeText = (n: number) => (n > 99 ? '99+' : String(n))
