import { describe, expect, it } from 'vitest'
import { matchingCategory, priceLabel, sameText, shortText } from './official'

describe('fiche officielle', () => {
  it('même nom aux majuscules, accents et espaces près', () => {
    expect(sameText('FERRERO NUTELLA  400 G', 'Ferrero Nutella 400 g')).toBe(true)
    expect(sameText('Pâte', 'pate')).toBe(true)
    expect(sameText('NUTELLA 400', 'Ferrero Nutella 400 g')).toBe(false)
    expect(sameText(null, '')).toBe(true)
  })
  it('catégorie correspondante, sinon rien', () => {
    const cats = [{ id: 'c1', name: 'PATES A TARTINER' }, { id: 'c2', name: 'Boissons' }]
    expect(matchingCategory('Pâtes à tartiner', cats)?.id).toBe('c1')
    expect(matchingCategory('Biscuits', cats)).toBeNull()
    expect(matchingCategory(null, cats)).toBeNull()
  })
  it('prix relevés : dirham comme ailleurs dans le back-office, sinon la devise', () => {
    expect(priceLabel(3850, 'MAD')).toMatch(/^38,50\sDH$/)
    expect(priceLabel(349, 'EUR')).toMatch(/3,49\s€/)
    expect(priceLabel(100, 'ZZZ')).toMatch(/1,00\sZZZ|ZZZ\s1,00|1,00 ZZZ/)
  })
})

describe('ancienne valeur du bouton « Revenir »', () => {
  it('raccourcie, ou « vide »', () => {
    expect(shortText('NUTELLA 400')).toBe('NUTELLA 400')
    expect(shortText('Pâte à tartiner aux noisettes et au cacao', 12)).toBe('Pâte à tart…')
    expect(shortText('  ')).toBe('vide')
    expect(shortText(null)).toBe('vide')
  })
})
