import { describe, expect, test } from 'vitest'
import { comparedTo, trend } from './trend'

describe('évolution dite simplement', () => {
  test('grands écarts en « fois », petits en %, rien avant = Nouveau', () => {
    expect(trend(0, 0)).toBeNull()
    expect(trend(500, 0)).toEqual({ tone: 'new', text: 'Nouveau' })
    expect(trend(0, 500)).toEqual({ tone: 'down', text: 'Aucun' })
    expect(trend(2334, 100)).toEqual({ tone: 'up', text: '×23' })
    expect(trend(250, 100)).toEqual({ tone: 'up', text: '×2,5' })
    expect(trend(135, 100)).toEqual({ tone: 'up', text: '+35 %' })
    expect(trend(101, 100)).toEqual({ tone: 'same', text: 'Pareil' })
    expect(trend(80, 100)).toEqual({ tone: 'down', text: '−20 %' })
    expect(trend(25, 100)).toEqual({ tone: 'down', text: '4 fois moins' })
    expect(trend(3, 100)).toEqual({ tone: 'down', text: '33 fois moins' })
  })
  test('comparé à quoi, en mots', () => {
    expect(comparedTo('today')).toBe('hier')
    expect(comparedTo('custom')).toBe('la période d’avant')
  })
})
