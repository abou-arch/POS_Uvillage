import { describe, expect, test } from 'vitest'
import { csvMad, toCsv } from './csv'
import { centsToInput, dateTimeParts, formatDateTime, formatMad, parseMad, parseQuantity, plural, variation } from './format'
import { addDays, customPeriod, dayIn, dayStart, periodQuery, presetPeriod } from './period'

describe('plural', () => {
  test('0 et 1 au singulier, sinon le pluriel', () => {
    expect(plural(0, 'article')).toBe('0 article')
    expect(plural(1, 'retour')).toBe('1 retour')
    expect(plural(2, 'vente')).toBe('2 ventes')
    expect(plural(1200, 'ticket')).toBe('1 200 tickets')
    expect(plural(3, 'chiffre', 'chiffres')).toBe('3 chiffres')
  })
})

describe('montants', () => {
  test('saisie lue comme du texte, jamais par calcul flottant', () => {
    expect(parseMad('12,5')).toBe(1250)
    expect(parseMad('0.1')).toBe(10)
    expect(parseMad('1 200,05 DH')).toBe(120005)
    expect(parseMad('19,99')).toBe(1999)
    expect(parseMad('12,505')).toBeNull()
    expect(parseMad('-3')).toBeNull()
    expect(parseMad('abc')).toBeNull()
    expect(parseMad('')).toBeNull()
  })

  test('affichage', () => {
    expect(centsToInput(1250)).toBe('12,50')
    expect(centsToInput(5)).toBe('0,05')
    expect(centsToInput(null)).toBe('')
    expect(formatMad(123456)).toBe('1.234,56 DH') // comme le ticket de la caisse (fr-MA)
  })

  test('quantités : entières à la pièce, 3 décimales au kg', () => {
    expect(parseQuantity('3', 'unit')).toBe(3)
    expect(parseQuantity('1,5', 'unit')).toBeNull()
    expect(parseQuantity('0,750', 'kg')).toBe(0.75)
    expect(parseQuantity('0,7505', 'kg')).toBeNull()
    expect(parseQuantity('-2', 'unit')).toBeNull()
    expect(parseQuantity('-2', 'unit', { allowNegative: true })).toBe(-2)
    expect(parseQuantity('0', 'unit')).toBeNull()
    expect(parseQuantity('0', 'unit', { allowZero: true })).toBe(0)
  })

  test('variation', () => {
    expect(variation(150, 100)).toBe(50)
    expect(variation(50, 100)).toBe(-50)
    expect(variation(10, 0)).toBeNull()
  })
})

describe('date et heure des ventes', () => {
  // Vente à 23:30 UTC : le lendemain à 00:30 au Maroc (UTC+1), le jour même à 23:30 pendant le Ramadan (UTC+0).
  test('vente à 23:30 UTC : bonne date et bonne heure locales', () => {
    expect(formatDateTime('2026-12-08T23:30:00Z', 'Etc/GMT-1')).toBe('09/12/2026 00:30')
    expect(dateTimeParts('2027-02-20T23:30:00Z', 'UTC')).toEqual({ date: '20/02/2027', time: '23:30' })
    expect(formatDateTime(null, 'UTC')).toBe('—')
  })

  test('Africa/Casablanca suit le décalage du fuseau, pas un « +1 » fixe', () => {
    for (const iso of ['2026-12-08T23:30:00Z', '2027-02-20T23:30:00Z']) {
      const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Casablanca', timeZoneName: 'longOffset' })
        .formatToParts(new Date(iso)).find((x) => x.type === 'timeZoneName')?.value ?? 'GMT'
      const m = /GMT(?:([+-])(\d{2}):(\d{2}))?/.exec(name)
      const offset = m?.[1] ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0
      const local = new Date(Date.parse(iso) + offset * 60_000).toISOString()
      expect(dateTimeParts(iso, 'Africa/Casablanca')).toEqual({
        date: `${local.slice(8, 10)}/${local.slice(5, 7)}/${local.slice(0, 4)}`, time: local.slice(11, 16),
      })
    }
  })
})

/** Décalage d'un fuseau à un instant, en minutes, d'après les données de fuseau de ce Node (jamais un « +1 » écrit en dur). */
function offsetMinutes(timeZone: string, iso: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(new Date(iso)).find((x) => x.type === 'timeZoneName')?.value ?? 'GMT'
  const m = /GMT(?:([+-])(\d{2}):(\d{2}))?/.exec(name)
  return m?.[1] ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0
}

describe('périodes dans le fuseau du magasin', () => {
  // Calculs vérifiés sur un fuseau fixe à UTC+1 (Etc/GMT-1 : le signe est inversé dans ces noms), qui ne change jamais.
  // Le Maroc est revenu à GMT le 20 septembre 2026 : Africa/Casablanca est vérifié avec son décalage réel.
  const tz = 'Etc/GMT-1'

  test('minuit dans un fuseau à UTC+1 = 23h UTC la veille', () => {
    expect(dayStart('2026-11-12', tz).toISOString()).toBe('2026-11-11T23:00:00.000Z')
    expect(dayStart('2026-11-12', 'UTC').toISOString()).toBe('2026-11-12T00:00:00.000Z')
  })

  test('minuit à Casablanca suit le décalage du fuseau', () => {
    for (const day of ['2026-07-15', '2026-11-12', '2027-02-20']) {
      const offset = offsetMinutes('Africa/Casablanca', `${day}T12:00:00Z`)
      expect(dayStart(day, 'Africa/Casablanca').getTime()).toBe(Date.parse(`${day}T00:00:00Z`) - offset * 60_000)
    }
  })

  test('jour local d’un instant', () => {
    expect(dayIn(new Date('2026-11-12T23:30:00Z'), tz)).toBe('2026-11-13')
    expect(dayIn(new Date('2026-11-12T22:30:00Z'), tz)).toBe('2026-11-12')
  })

  test('préréglages', () => {
    const now = new Date('2026-11-19T10:00:00Z')
    expect(presetPeriod('today', now, tz)).toMatchObject({ start: '2026-11-19', end: '2026-11-19' })
    expect(presetPeriod('7d', now, tz)).toMatchObject({ start: '2026-11-13', end: '2026-11-19' })
    expect(presetPeriod('month', now, tz)).toMatchObject({ start: '2026-11-01' })
    expect(presetPeriod('last-month', now, tz)).toMatchObject({ start: '2026-10-01', end: '2026-10-31' })
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01')
  })

  test('paramètres de l’API : to exclu, lendemain du dernier jour', () => {
    const q = periodQuery({ preset: 'custom', start: '2026-11-01', end: '2026-11-01' }, tz)
    expect(decodeURIComponent(q)).toBe('from=2026-10-31T23:00:00.000Z&to=2026-11-01T23:00:00.000Z')
  })

  test('période personnalisée : dans l’ordre, 366 jours au plus', () => {
    expect(customPeriod('2026-11-02', '2026-11-01')).toBeNull()
    expect(customPeriod('2025-01-01', '2026-01-02')).toBeNull()
    expect(customPeriod('2026-01-01', '2026-12-31')).not.toBeNull()
  })
})

describe('CSV', () => {
  test('séparateur ; guillemets, formules neutralisées', () => {
    expect(toCsv(['a', 'b'], [['x;y', '=SOMME(A1)'], [1, null]])).toBe('a;b\r\n"x;y";\'=SOMME(A1)\r\n1;')
    expect(csvMad(1250)).toBe('12,50')
    expect(csvMad(-5)).toBe('-0,05')
  })

  test('nombre négatif gardé, formule qui commence par « - » neutralisée', () => {
    expect(toCsv(['a', 'b', 'c'], [[csvMad(-1500), "-2+3+cmd|' /C calc'!A0", '-x']]))
      .toBe("a;b;c\r\n-15,00;'-2+3+cmd|' /C calc'!A0;'-x")
  })
})
