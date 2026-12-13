import { describe, expect, it } from 'vitest'
import type { InventoryRow } from '../api/types'
import { associationCandidates, barcodeCoverage, filterSheet, gapValue, inventoryName, sheetSummary } from './inventory'

const row = (code: string, name: string, counted: number | null, stock: number, cost: number | null = 100, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  product_id: code, code, name, name_ar: null, unit: 'unit', cost_price: cost, category_name: 'Boulangerie', active: true, stock,
  barcode: null, breakline: false,
  counted, expected: counted === null ? null : stock, delta: counted === null ? null : counted - stock, counted_at: null, counted_by_name: null, ...extra,
})

const ROWS = [
  row('IT0001', 'Pain normal', null, 10),
  row('IT0002', 'Baguette', 8, 10),
  row('IT0003', 'Œuf', 30, 30, null, { name_ar: 'بيض', category_name: 'Crèmerie' }),
  row('IT0004', 'Fromage', 5, 2, null),
]

describe('feuille d’inventaire', () => {
  it('filtre à compter, comptés, écarts ; recherche sans accents et en arabe', () => {
    expect(filterSheet(ROWS, '', 'todo').map((r) => r.code)).toEqual(['IT0001'])
    expect(filterSheet(ROWS, '', 'counted').map((r) => r.code)).toEqual(['IT0002', 'IT0003', 'IT0004'])
    expect(filterSheet(ROWS, '', 'gaps').map((r) => r.code)).toEqual(['IT0002', 'IT0004'])
    expect(filterSheet(ROWS, 'oeuf', 'all').map((r) => r.code)).toEqual(['IT0003'])
    expect(filterSheet(ROWS, 'بيض', 'all').map((r) => r.code)).toEqual(['IT0003'])
    expect(filterSheet(ROWS, '', 'all', 'Crèmerie').map((r) => r.code)).toEqual(['IT0003'])
  })
  it('résumé : manques, surplus et valeur au prix d’achat (sans prix d’achat : non chiffré)', () => {
    expect(gapValue(ROWS[1])).toBe(-200)
    expect(gapValue(ROWS[3])).toBeNull()
    expect(sheetSummary(ROWS)).toEqual({ total: 4, counted: 3, missing: 1, surplus: 1, value: -200 })
  })
})

describe('codes-barres pendant l’inventaire', () => {
  const SCAN = [
    row('IT0010', 'Lait Centrale 1 L', 4, 4, 100, { barcode: '6111245590011' }),
    row('IT0011', 'Lait Jaouda 1 L', 2, 2),
    row('IT0012', 'Lait Jaouda 50 cl', null, 6),
    row('IT0013', 'Lait en vrac', null, 3, 100, { unit: 'kg' }),
    row('IT0014', 'Lait ancien', null, 0, 100, { active: false }),
  ]
  it('filtre « sans code-barres » : à la pièce seulement', () => {
    expect(filterSheet(SCAN, '', 'nobarcode').map((r) => r.code)).toEqual(['IT0011', 'IT0012', 'IT0014'])
  })
  it('candidats à l’association : sans code, à la pièce, actifs, pas encore comptés d’abord', () => {
    expect(associationCandidates(SCAN, 'jaouda').map((r) => r.code)).toEqual(['IT0012', 'IT0011'])
    expect(associationCandidates(SCAN, 'lait').map((r) => r.code)).toEqual(['IT0012', 'IT0011'])
    expect(associationCandidates(SCAN, '  ')).toEqual([])
    expect(associationCandidates(SCAN, 'lait', 1)).toHaveLength(1)
  })
  it('couverture : articles à la pièce qui ont un code', () => {
    expect(barcodeCoverage(SCAN)).toEqual({ pieces: 4, withBarcode: 1 })
  })
  it('nom proposé : périmètre et date', () => {
    expect(inventoryName('Boissons', new Date(2026, 11, 3))).toBe('Boissons 03/12/2026')
    expect(inventoryName(null, new Date(2026, 0, 15))).toBe('Tout le magasin 15/01/2026')
  })
})
