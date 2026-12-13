import { describe, expect, it } from 'vitest'
import { gainOf, stockTone } from './productView'

describe('fiche article', () => {
  it('gagné par article : vente − achat, rien sans prix d’achat', () => {
    expect(gainOf(1000, 700)).toBe(300)
    expect(gainOf(1000, 1200)).toBe(-200)
    expect(gainOf(1000, null)).toBeNull()
  })
  it('couleur du stock', () => {
    expect(stockTone(0, 5)).toBe('red')
    expect(stockTone(-2, 5)).toBe('red')
    expect(stockTone(5, 5)).toBe('amber')
    expect(stockTone(6, 5)).toBe('green')
    expect(stockTone(0, 5, false)).toBe('neutral')
  })
})
