// Fiche officielle (Open Food Facts via BreakLine) à côté de la fiche de l'article : comparaisons et libellés.
import { formatMad } from './format'

const fold = (s: string | null | undefined) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** Même nom, aux majuscules, accents et espaces près : le bouton « Utiliser » n'a alors rien à faire. */
export const sameText = (a: string | null | undefined, b: string | null | undefined) => fold(a) === fold(b)

/** Catégorie du back-office qui correspond à la catégorie proposée (« Pâtes à tartiner » = « PATES A TARTINER »), ou null. */
export function matchingCategory<C extends { id: string; name: string }>(hint: string | null, categories: C[]): C | null {
  if (!hint) return null
  return categories.find((c) => sameText(c.name, hint)) ?? null
}

/** Prix relevé : « 38,50 DH » pour le dirham, sinon la devise (« 3,49 € »). */
export function priceLabel(cents: number, currency: string): string {
  if (currency === 'MAD') return formatMad(cents)
  try {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(cents / 100)
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`
  }
}

/** Ancienne valeur raccourcie pour le bouton « Revenir » (« vide » si rien). */
export function shortText(text: string | null | undefined, max = 28): string {
  const t = (text ?? '').trim()
  if (!t) return 'vide'
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}
