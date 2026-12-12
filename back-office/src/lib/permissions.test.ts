import { describe, expect, it } from 'vitest'
import type { UserException } from '../api/types'
import { backofficeAllowed, matrixChanges, mergeExceptions, pageAllowed, roleChanges } from './permissions'

const g = (level: 'deny' | 'approval' | 'allow' | 'allow_review', limits = {}) => ({ level, limits })

describe('pages ouvertes', () => {
  it('sans permissions (API ancienne) : comme avant, par rôle', () => {
    expect(backofficeAllowed(undefined, 'cashier')).toBe(false)
    expect(backofficeAllowed(undefined, 'manager')).toBe(true)
    expect(pageAllowed(undefined, 'manager', 'magasins')).toBe(false)
    expect(pageAllowed(undefined, 'admin', 'magasins')).toBe(true)
    expect(pageAllowed(undefined, 'manager', 'permissions')).toBe(false)
    expect(pageAllowed(undefined, 'manager', 'stock')).toBe(true)
    expect(pageAllowed(undefined, 'admin', 'inconnue')).toBe(false)
  })

  it('caissier à qui l’administrateur ouvre le stock : back-office et pages du stock seulement', () => {
    const perms = { 'backoffice.access': g('allow'), 'backoffice.stock': g('allow_review'), 'backoffice.sales': g('deny'), 'backoffice.reports': g('deny') }
    expect(backofficeAllowed(perms, 'cashier')).toBe(true)
    expect(pageAllowed(perms, 'cashier', 'stock')).toBe(true)
    expect(pageAllowed(perms, 'cashier', 'ventes')).toBe(false)
    expect(pageAllowed(perms, 'cashier', 'tableau-de-bord')).toBe(false)
    expect(pageAllowed(perms, 'cashier', 'articles')).toBe(true)
  })

  it('utilisateurs : backoffice.users ou backoffice.reset_code', () => {
    expect(pageAllowed({ 'backoffice.users': g('deny'), 'backoffice.reset_code': g('allow') }, 'manager', 'utilisateurs')).toBe(true)
    expect(pageAllowed({ 'backoffice.users': g('deny'), 'backoffice.reset_code': g('deny') }, 'manager', 'utilisateurs')).toBe(false)
  })

  it('à vérifier : backoffice.review, sinon les responsables', () => {
    expect(pageAllowed(undefined, 'manager', 'a-verifier')).toBe(true)
    expect(pageAllowed(undefined, 'cashier', 'a-verifier')).toBe(false)
    expect(pageAllowed({ 'backoffice.review': g('allow') }, 'cashier', 'a-verifier')).toBe(true)
    expect(pageAllowed({ 'backoffice.review': g('deny') }, 'manager', 'a-verifier')).toBe(false)
  })
})

describe('modifications de la page Permissions', () => {
  it('rôle : seulement les niveaux changés, limites gardées', () => {
    const current = { 'stock.adjust': g('deny'), 'sale.cancel': g('approval', { max_amount: 5000 }) }
    expect(roleChanges(current, { 'stock.adjust': 'deny', 'sale.cancel': 'allow' }))
      .toEqual({ 'sale.cancel': { level: 'allow', limits: { max_amount: 5000 } } })
    expect(roleChanges(current, { 'stock.adjust': 'deny' })).toEqual({})
  })

  it('tableau rôle × droit : seulement les rôles et les codes changés, limites gardées', () => {
    const roles = [
      { id: 'cashier', permissions: { 'sale.cancel': g('approval', { max_amount: 5000 }), 'stock.adjust': g('deny') } },
      { id: 'manager', permissions: { 'sale.cancel': g('allow'), 'stock.adjust': g('allow') } },
    ]
    expect(matrixChanges(roles, {})).toEqual([])
    expect(matrixChanges(roles, { cashier: { 'stock.adjust': 'deny' }, manager: { 'stock.adjust': 'allow' } })).toEqual([])
    expect(matrixChanges(roles, { manager: { 'stock.adjust': 'allow_review' }, cashier: { 'sale.cancel': 'allow' } })).toEqual([
      { roleId: 'cashier', permissions: { 'sale.cancel': { level: 'allow', limits: { max_amount: 5000 } } } },
      { roleId: 'manager', permissions: { 'stock.adjust': { level: 'allow_review', limits: {} } } },
    ])
  })

  it('exceptions : la portée modifiée seulement ; vide retire ; limites gardées si le niveau ne change pas', () => {
    const existing: UserException[] = [
      { code: 'stock.adjust', store_id: null, level: 'allow', limits: { max_quantity: 10 } },
      { code: 'sale.cancel', store_id: null, level: 'allow', limits: {} },
      { code: 'stock.adjust', store_id: 'st_2', level: 'deny', limits: {} },
    ]
    expect(mergeExceptions(existing, null, { 'sale.cancel': '', 'sale.refund': 'allow', 'stock.adjust': 'allow' })).toEqual([
      { code: 'stock.adjust', store_id: 'st_2', level: 'deny', limits: {} },
      { code: 'sale.refund', store_id: null, level: 'allow', limits: {} },
      { code: 'stock.adjust', store_id: null, level: 'allow', limits: { max_quantity: 10 } },
    ])
    expect(mergeExceptions(existing, 'st_2', { 'stock.adjust': '' })).toEqual(existing.slice(0, 2))
    expect(mergeExceptions(existing, 'st_2', {})).toEqual(existing.slice(0, 2).concat(existing[2]))
  })
})
