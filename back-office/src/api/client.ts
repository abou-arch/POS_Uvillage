// Tous les appels réseau du back-office passent par ici (contrat §2, §5, §12).
// Le token est gardé pour l'onglet seulement (sessionStorage) : fermer l'onglet déconnecte.

export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:4100/api'

/**
 * Adresse de l'API refusée : https obligatoire hors du poste de développement.
 * Une adresse commençant par « / » (ex. /api) vise le serveur qui sert la page : jugée avec l'origine de la page.
 */
export function apiUrlProblem(url = API_URL, pageOrigin = globalThis.location?.origin): string | null {
  try {
    const u = url.startsWith('/') ? new URL(url, pageOrigin ?? 'http://localhost') : new URL(url)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
    if (u.protocol !== 'https:' && !local) return 'L’adresse de l’API doit être en https.'
    return null
  } catch {
    return 'Adresse de l’API invalide (VITE_API_URL).'
  }
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: Record<string, unknown>
  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

const TOKEN_KEY = 'back-office-token'
let token: string | null = (() => {
  try { return sessionStorage.getItem(TOKEN_KEY) } catch { return null }
})()
let onUnauthorized: (() => void) | null = null

export const hasToken = () => token !== null
export function setToken(t: string | null) {
  token = t
  try {
    if (t) sessionStorage.setItem(TOKEN_KEY, t)
    else sessionStorage.removeItem(TOKEN_KEY)
  } catch {
    // stockage indisponible (navigation privée stricte) : la connexion dure tant que la page est ouverte
  }
}
export const setUnauthorizedHandler = (fn: (() => void) | null) => { onUnauthorized = fn }

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(API_URL + path, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  } catch {
    throw new ApiError(0, 'NETWORK', 'Serveur injoignable. Vérifiez la connexion et que le serveur est lancé.')
  }
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const e = data?.error
    if (res.status === 401 && path !== '/auth/login') onUnauthorized?.()
    throw new ApiError(res.status, e?.code ?? 'HTTP', e?.message ?? `Erreur ${res.status}`, e?.details ?? {})
  }
  return data as T
}

/** Photo d'un article (contrat 0.15) : envoyée telle quelle (JPEG), l'article est désigné par code-barres ou code. */
export function putPhoto(key: string, photo: Blob, keep = false): Promise<{ product_id: string; code: string; name: string; status: 'saved' | 'unchanged' | 'kept'; image_url: string }> {
  return putImage(`/admin/photos/${encodeURIComponent(key)}${keep ? '?keep=1' : ''}`, photo)
}

/** Photo d'une catégorie (contrat 0.27) : grande tuile de la caisse. */
export function putCategoryPhoto(id: string, photo: Blob): Promise<{ category_id: string; status: 'saved' | 'unchanged'; image_url: string }> {
  return putImage(`/admin/categories/${encodeURIComponent(id)}/photo`, photo)
}

async function putImage<T>(path: string, photo: Blob): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: 'PUT',
      headers: { 'Content-Type': photo.type || 'image/jpeg', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: photo,
    })
  } catch {
    throw new ApiError(0, 'NETWORK', 'Serveur injoignable. Vérifiez la connexion et que le serveur est lancé.')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401) onUnauthorized?.()
    const e = data?.error
    throw new ApiError(res.status, e?.code ?? 'HTTP', e?.message ?? `Erreur ${res.status}`, e?.details ?? {})
  }
  return data
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: (path: string) => request<void>('DELETE', path),
}

/** Paramètres d'URL sans les valeurs vides. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v === true ? '1' : String(v))}`)
  return parts.length ? `?${parts.join('&')}` : ''
}
