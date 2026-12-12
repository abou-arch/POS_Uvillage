// Recherche rapide (Ctrl+K) : pages du menu trouvées par leur nom, sans tenir compte des accents ni des majuscules,
// et déplacement au clavier dans la liste des résultats. Fonctions pures, testées.

/** « Réglages » → « reglages » : comparaison sans accents ni majuscules. */
export const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

/** Pages dont le nom contient chaque mot tapé (« fac ach » trouve « Factures d'achat »), dans l'ordre du menu. */
export function matchPages<T extends { label: string }>(pages: T[], query: string): T[] {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return pages.filter((p) => { const label = normalize(p.label); return words.every((w) => label.includes(w)) })
}

/** Flèche haut/bas dans les résultats : on tourne en boucle ; liste vide : -1. */
export function moveIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return -1
  if (current < 0) return delta > 0 ? 0 : length - 1
  return (current + delta + length) % length
}

/** Recherche lancée au serveur à partir de 2 caractères (un code-barres, un nom, un numéro de ticket). */
export const MIN_QUERY = 2
