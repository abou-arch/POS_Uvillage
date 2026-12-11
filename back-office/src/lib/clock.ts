// Heure du magasin calculée par le navigateur : comparée à celle du serveur (GET /api/health, `clock`). Le navigateur
// prend ses données de fuseau dans sa propre version : un Chrome pas à jour croit le Maroc encore à UTC+1 (il est
// revenu à GMT le 20 septembre 2026) ; les heures des tickets et le découpage des journées seraient alors faux.

export interface ServerClock { time_zone: string; utc_offset_minutes: number }

export const isServerClock = (v: unknown): v is ServerClock =>
  typeof v === 'object' && v !== null && typeof (v as ServerClock).time_zone === 'string'
  && Number.isInteger((v as ServerClock).utc_offset_minutes)

/** Décalage d'un fuseau à un instant, en minutes (heure locale − UTC) ; null si ce navigateur ne connaît pas le fuseau. */
export function offsetMinutes(timeZone: string, at: Date = new Date()): number | null {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
    const m = /GMT(?:([+-])(\d{2}):(\d{2}))?/.exec(name)
    return m?.[1] ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0
  } catch {
    return null
  }
}

/**
 * Le poste se trompe-t-il sur l'heure du magasin ? true : son décalage pour `timeZone` diffère de celui du serveur.
 * null : impossible à dire (réponse sans `clock`, fuseau inconnu du navigateur).
 */
export function clockMismatch(server: unknown, timeZone: string, at: Date = new Date()): boolean | null {
  if (!isServerClock(server)) return null
  const local = offsetMinutes(timeZone, at)
  return local === null ? null : local !== server.utc_offset_minutes
}
