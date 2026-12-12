import { describe, expect, it } from 'vitest'
import { matchPages, moveIndex, normalize } from './quickSearch'

const pages = [{ label: 'Tableau de bord' }, { label: 'Factures d’achat' }, { label: 'Réglages' }, { label: 'Ventes par article' }, { label: 'Ventes' }]

describe('recherche rapide', () => {
  it('sans accents ni majuscules', () => {
    expect(normalize('  Réglages ')).toBe('reglages')
    expect(normalize('À vérifier')).toBe('a verifier')
  })
  it('pages : chaque mot tapé doit être dans le nom', () => {
    expect(matchPages(pages, 'regl')).toEqual([{ label: 'Réglages' }])
    expect(matchPages(pages, 'fac ach')).toEqual([{ label: 'Factures d’achat' }])
    expect(matchPages(pages, 'ventes').map((p) => p.label)).toEqual(['Ventes par article', 'Ventes'])
    expect(matchPages(pages, '')).toEqual([])
    expect(matchPages(pages, 'zzz')).toEqual([])
  })
  it('flèches : en boucle, -1 sans résultat', () => {
    expect(moveIndex(-1, 1, 3)).toBe(0)
    expect(moveIndex(-1, -1, 3)).toBe(2)
    expect(moveIndex(2, 1, 3)).toBe(0)
    expect(moveIndex(0, -1, 3)).toBe(2)
    expect(moveIndex(1, 1, 3)).toBe(2)
    expect(moveIndex(0, 1, 0)).toBe(-1)
  })
})
