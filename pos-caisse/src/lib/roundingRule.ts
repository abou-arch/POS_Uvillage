// Règle d'arrondi des espèces du magasin (contrat 0.26), lue des réglages relus à chaque synchro.
import { isRecord } from './storage';
import { DEFAULT_ROUNDING, formatMad, ROUNDING_STEPS, type RoundingRule } from './totals.js';

/** Règle lue de l'API ou de la caisse ; absente ou illisible (serveur plus ancien) : 0,50 DH, égalité pour le client. */
export function cleanRounding(v: unknown): RoundingRule {
  if (!isRecord(v)) return DEFAULT_ROUNDING;
  return {
    step: ROUNDING_STEPS.includes(v.step as number) ? v.step as number : DEFAULT_ROUNDING.step,
    tie: v.tie === 'store' || v.tie === 'customer' ? v.tie : DEFAULT_ROUNDING.tie,
  };
}

/** Écart d'arrondi lisible : « arrondi −0,20 DH », « arrondi +0,30 DH ». */
export const roundingLabel = (cents: number) => `arrondi ${cents < 0 ? '−' : '+'}${formatMad(Math.abs(cents))}`;
