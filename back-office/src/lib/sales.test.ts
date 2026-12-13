import { describe, expect, it } from 'vitest'
import { cashGap, distinctMethods, per100, saleState } from './sales'

const mad = (c: number) => `${(c / 100).toFixed(2)} DH`

describe('ventes en images', () => {
  it('état du ticket', () => {
    expect(saleState({ status: 'cancelled', due: 500 }, mad)).toMatchObject({ tone: 'red', label: 'Annulée' })
    expect(saleState({ status: 'completed', due: 1250 }, mad)).toMatchObject({ tone: 'amber', label: 'Reste 12.50 DH' })
    expect(saleState({ status: 'completed', due: 0 }, mad)).toMatchObject({ tone: 'green', label: 'Payée' })
  })
  it('moyens distincts', () => {
    expect(distinctMethods(['cash', 'card', 'cash'])).toEqual(['cash', 'card'])
  })
  it('écart de caisse en mots', () => {
    expect(cashGap(0, mad).label).toBe('Juste')
    expect(cashGap(-2000, mad)).toMatchObject({ tone: 'red', label: 'Manque 20.00 DH' })
    expect(cashGap(500, mad)).toMatchObject({ tone: 'amber', label: 'En trop 5.00 DH' })
  })
  it('taux en dirhams', () => {
    expect(per100(22.4)).toBe('22 DH sur 100 DH')
    expect(per100(0)).toBe('0 DH sur 100 DH')
  })
})
