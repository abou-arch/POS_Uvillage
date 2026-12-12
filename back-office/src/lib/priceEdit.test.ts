import { describe, expect, it } from 'vitest'
import { bigChange, priceEdit } from './priceEdit'

describe('priceEdit', () => {
  it('rien tapé ou même prix : rien à envoyer', () => {
    expect(priceEdit('', 1200)).toEqual({ kind: 'none' })
    expect(priceEdit('  ', 1200)).toEqual({ kind: 'none' })
    expect(priceEdit('12,00', 1200)).toEqual({ kind: 'none' })
    expect(priceEdit('12', 1200)).toEqual({ kind: 'none' })
  })
  it('saisie invalide ou 0 DH refusée', () => {
    expect(priceEdit('abc', 1200)).toEqual({ kind: 'invalid' })
    expect(priceEdit('0', 1200)).toEqual({ kind: 'invalid' })
    expect(priceEdit('1,234', 1200)).toEqual({ kind: 'invalid' })
  })
  it('nouveau prix en centimes avec l’écart en %', () => {
    expect(priceEdit('13,5', 1200)).toEqual({ kind: 'save', price: 1350, change: 13 })
    expect(priceEdit('9 DH', 1200)).toEqual({ kind: 'save', price: 900, change: -25 })
    expect(priceEdit('5', 0)).toEqual({ kind: 'save', price: 500, change: 0 }) // article sans prix
  })
  it('grand écart : à confirmer', () => {
    expect(bigChange(priceEdit('120', 1200))).toBe(true)
    expect(bigChange(priceEdit('6', 1200))).toBe(true)
    expect(bigChange(priceEdit('15', 1200))).toBe(false)
    expect(bigChange(priceEdit('5', 0))).toBe(false)
    expect(bigChange({ kind: 'none' })).toBe(false)
  })
})
