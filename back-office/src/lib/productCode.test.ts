import { describe, expect, it } from 'vitest'
import { autoCodeHint, codeMissing, codeToSend } from './productCode'

describe('code article à la création', () => {
  it('non modifié : rien envoyé, le serveur attribue le suivant', () => {
    expect(codeToSend(false, '')).toBeUndefined()
    expect(codeToSend(false, 'IT0042')).toBeUndefined()
    expect(codeMissing(false, '')).toBe(false)
  })
  it('modifié : le code choisi est envoyé, et il ne peut pas être vide', () => {
    expect(codeToSend(true, '  PAT01 ')).toBe('PAT01')
    expect(codeMissing(true, '  ')).toBe(true)
    expect(codeMissing(true, 'PAT01')).toBe(false)
  })
  it('texte d’aide', () => {
    expect(autoCodeHint('IT0124')).toMatch(/automatiquement/)
    expect(autoCodeHint(null)).toMatch(/sera attribué/)
  })
})
