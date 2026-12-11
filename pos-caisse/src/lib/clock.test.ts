import { describe, expect, test } from 'vitest'
import { clockMismatch, offsetMinutes } from './clock'

describe('heure du magasin : navigateur et serveur', () => {
  test('décalage d’un fuseau fixe', () => {
    expect(offsetMinutes('UTC')).toBe(0)
    expect(offsetMinutes('Etc/GMT-1')).toBe(60) // signe inversé dans les noms Etc/GMT
    expect(offsetMinutes('Asia/Kolkata')).toBe(330)
    expect(offsetMinutes('Pas/Un_Fuseau')).toBeNull()
  })

  test('même décalage : rien à signaler ; décalage différent : navigateur à mettre à jour', () => {
    expect(clockMismatch({ time_zone: 'Etc/GMT-1', utc_offset_minutes: 60 }, 'Etc/GMT-1')).toBe(false)
    expect(clockMismatch({ time_zone: 'Africa/Casablanca', utc_offset_minutes: 0 }, 'Etc/GMT-1')).toBe(true)
  })

  test('réponse sans horloge ou illisible : on ne sait pas', () => {
    expect(clockMismatch(undefined, 'UTC')).toBeNull()
    expect(clockMismatch({ time_zone: 'UTC', utc_offset_minutes: 'x' }, 'UTC')).toBeNull()
    expect(clockMismatch({ time_zone: 'UTC', utc_offset_minutes: 0 }, 'Pas/Un_Fuseau')).toBeNull()
  })
})
