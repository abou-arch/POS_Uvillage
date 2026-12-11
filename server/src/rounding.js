// Arrondi des espèces (contrat 0.26), réglé par magasin par l'administrateur. La règle elle-même (roundCash,
// cashRounding) est partagée avec la caisse : pos-caisse/src/lib/totals.js.
import { DEFAULT_ROUNDING, MAX_ROUNDING, ROUNDING_STEPS } from '../../pos-caisse/src/lib/totals.js';
import { fail } from './validate.js';

const TIES = ['customer', 'store'];

/** Règle d'arrondi d'un magasin (ligne de la table stores) au format du contrat. */
export const roundingOf = (store) => ({
  step: ROUNDING_STEPS.includes(store.cash_rounding_step) ? store.cash_rounding_step : DEFAULT_ROUNDING.step,
  tie: TIES.includes(store.cash_rounding_tie) ? store.cash_rounding_tie : DEFAULT_ROUNDING.tie,
});

/** Règle reçue du back-office, complétée par l'actuelle ; erreur 400 si une valeur est invalide. */
export function roundingFields(body, current) {
  const next = { ...current, ...(body ?? {}) };
  if (!ROUNDING_STEPS.includes(next.step)) fail(400, 'INVALID_DATA', 'Pas d’arrondi : 0 (aucun), 10, 50 ou 100 centimes');
  if (!TIES.includes(next.tie)) fail(400, 'INVALID_DATA', 'À égalité : en faveur du client ou du magasin');
  return { step: next.step, tie: next.tie };
}

/**
 * Écart d'arrondi d'une vente ou d'un retour envoyé par une caisse : absent → 0 (caisse plus ancienne). Il est
 * accepté s'il est entier, plus petit que le plus grand pas, et seulement avec des espèces. Le pas exact n'est pas
 * imposé : une caisse hors ligne a pu garder l'ancien réglage. null : invalide.
 */
export function roundingOfDoc(doc) {
  const r = doc.rounding ?? 0;
  if (!Number.isInteger(r) || Math.abs(r) > MAX_ROUNDING) return null;
  if (r !== 0 && !doc.payments?.some((p) => p?.method === 'cash')) return null;
  return r;
}
