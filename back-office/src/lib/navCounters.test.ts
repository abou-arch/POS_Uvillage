import { describe, expect, it } from 'vitest'
import type { Counters } from '../api/types'
import { badgeText, navBadges } from './navCounters'

const none: Counters = { review: 0, stock_alerts: 0, out_of_stock: 0, receptions_open: 0, permission_requests: 0, account_requests: 0 }

describe('navBadges', () => {
  it('rien en attente : aucune pastille', () => {
    expect(navBadges(null)).toEqual({})
    expect(navBadges(none)).toEqual({})
  })
  it('chaque compteur sur sa page, avec son infobulle', () => {
    const b = navBadges({ ...none, review: 3, receptions_open: 2, permission_requests: 1, account_requests: 1 })
    expect(b['a-verifier']).toEqual({ n: 3, tone: 'amber', title: '3 opérations à vérifier' })
    expect(b.achats).toEqual({ n: 2, tone: 'amber', title: '2 arrivages saisis à la caisse, à rattacher à une facture' })
    expect(b.permissions).toEqual({ n: 1, tone: 'red', title: '1 droit demandé depuis la caisse' })
    expect(b.utilisateurs.n).toBe(1)
    expect(b.stock).toBeUndefined()
  })
  it('stock : la vente hors stock passe avant le stock bas', () => {
    expect(navBadges({ ...none, stock_alerts: 12 }).stock).toEqual({ n: 12, tone: 'amber', title: '12 articles en stock bas' })
    expect(navBadges({ ...none, stock_alerts: 12, out_of_stock: 2 }).stock)
      .toEqual({ n: 2, tone: 'red', title: '2 ventes hors stock à régulariser · 12 articles en stock bas' })
  })
  it('au-delà de 99 : « 99+ »', () => {
    expect(badgeText(7)).toBe('7')
    expect(badgeText(99)).toBe('99')
    expect(badgeText(1500)).toBe('99+')
  })
})
