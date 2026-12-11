// Impression automatique des tickets (contrat 0.25), réglée par magasin par l'administrateur.
//   mode « threshold » (défaut) : le ticket de vente s'imprime seul à partir du seuil (50 DH par défaut) ;
//   mode « always » : chaque ticket ; mode « never » : jamais seul, seulement à la demande (bouton de la caisse).
//   documents : ventes à crédit, retours, mouvements d'espèces, règlements et rapports de caisse imprimés quel que
//   soit le montant (ce sont des preuves). Le bouton « Imprimer le ticket » de la caisse marche dans tous les cas.
import { fail } from './validate.js';

export const PRINT_MODES = ['threshold', 'always', 'never'];
export const DEFAULT_PRINT_THRESHOLD = 5000; // centimes : 50 DH
export const MAX_PRINT_THRESHOLD = 10_000_000; // 100 000 DH

/** Réglage d'impression d'un magasin (ligne de la table stores) au format du contrat. */
export const printingOf = (store) => ({
  mode: PRINT_MODES.includes(store.receipt_print_mode) ? store.receipt_print_mode : 'threshold',
  threshold: Number.isInteger(store.receipt_print_threshold) ? store.receipt_print_threshold : DEFAULT_PRINT_THRESHOLD,
  documents: store.print_documents !== 0,
});

/** Réglage reçu du back-office, complété par l'actuel ; erreur 400 si une valeur est invalide. */
export function printingFields(body, current) {
  const next = { ...current, ...(body ?? {}) };
  if (!PRINT_MODES.includes(next.mode)) fail(400, 'INVALID_DATA', 'Impression : toujours, à partir d’un montant, ou jamais');
  if (!Number.isInteger(next.threshold) || next.threshold < 0 || next.threshold > MAX_PRINT_THRESHOLD) {
    fail(400, 'INVALID_DATA', 'Seuil d’impression invalide (centimes, de 0 à 100 000 DH)');
  }
  if (typeof next.documents !== 'boolean') fail(400, 'INVALID_DATA', 'documents : vrai ou faux');
  return { mode: next.mode, threshold: next.threshold, documents: next.documents };
}
