import { describe, expect, test } from 'vitest'
import type { ProductSalesRow } from '../api/types'
import { csvRows, evolution, rankRows, shareLabel } from './productSales'

const row = (code: string, ttc: number, extra: Partial<ProductSalesRow> = {}): ProductSalesRow => ({
  product_id: `p_${code}`, code, name: code, category_id: null, category_name: null, unit: 'unit', quantity: 1, sold_quantity: 1,
  refunded_quantity: 0, ttc, tickets: 1, share: 0, previous_quantity: 0, previous_ttc: 0, ...extra,
})

describe('ventes par article', () => {
  const rows = [row('B', 500), row('A', 500), row('C', 0, { quantity: 0, previous_ttc: 900 }), row('D', 1200)]

  test('classement : meilleures et moins bonnes ventes, puis code', () => {
    expect(rankRows(rows, 'best').map((r) => r.code)).toEqual(['D', 'A', 'B', 'C'])
    expect(rankRows(rows, 'worst').map((r) => r.code)).toEqual(['C', 'A', 'B', 'D'])
  })

  test('évolution par rapport à la période précédente', () => {
    expect(evolution(row('X', 1500, { previous_ttc: 1000 }))).toBe(50)
    expect(evolution(row('X', 0, { previous_ttc: 900 }))).toBe(-100)
    expect(evolution(row('X', 700))).toBeNull() // rien avant : pas de pourcentage
  })

  test('part du CA en pour mille', () => {
    expect(shareLabel(125)).toBe('12,5 %')
    expect(shareLabel(1000)).toBe('100 %')
  })

  test('CSV : pièces et kg dans deux colonnes, jamais additionnés', () => {
    const csv = csvRows([
      row('PAIN', 600, { quantity: 4, share: 250, previous_ttc: 300 }),
      row('TOM', 1200, { unit: 'kg', quantity: 1.5, share: 500, category_name: 'Légumes' }),
    ])
    expect(csv[0]).toEqual(['PAIN', 'PAIN', '', '4', '', '6,00', 1, '25', '3,00', '100'])
    expect(csv[1]).toEqual(['TOM', 'TOM', 'Légumes', '', '1,5', '12,00', 1, '50', '0,00', ''])
  })
})
