import { describe, expect, it } from 'vitest'
import { roundCash } from './rounding'

describe('aperçu de l’arrondi des espèces (0.26), même règle que la caisse', () => {
  it('0,50 DH, égalité pour le client ou pour le magasin', () => {
    const client = { step: 50, tie: 'customer' as const }
    expect([3720, 3730, 3725, 3700, 20].map((a) => roundCash(a, client))).toEqual([3700, 3750, 3700, 3700, 50])
    expect(roundCash(3725, { step: 50, tie: 'store' })).toBe(3750)
  })
  it('1 DH, 0,10 DH, aucun', () => {
    expect(roundCash(3760, { step: 100, tie: 'customer' })).toBe(3800)
    expect(roundCash(3724, { step: 10, tie: 'customer' })).toBe(3720)
    expect(roundCash(3723, { step: 0, tie: 'customer' })).toBe(3723)
  })
})
