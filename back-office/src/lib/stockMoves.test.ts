import { describe, expect, test } from 'vitest'
import { outNote } from './stockMoves'

describe('sortie de stock : motif', () => {
  test('un toucher donne la note ; « Autre » demande des mots ; sans motif : rien', () => {
    expect(outNote('broken', '')).toBe('Cassé')
    expect(outNote('other', '  ')).toBeNull()
    expect(outNote('other', ' Donné à une association ')).toBe('Donné à une association')
    expect(outNote('', '')).toBeNull()
  })
})
