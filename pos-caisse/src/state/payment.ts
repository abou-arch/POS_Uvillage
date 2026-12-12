// Règles de paiement (§5 du contrat), partagées par les fenêtres de paiement et buildSale.
import { cashRounding, formatMad, type RoundingRule } from '../lib/totals.js';
import type { Payment, PaymentMethod } from '../types';

export const QUICK_CASH = [1000, 2000, 5000, 10000, 20000]; // billets de 20 à 200 DH et pièce de 10 DH
export const QUICK_COINS = [50, 100, 200, 500]; // pièces de ½ à 5 DH (le client complète souvent avec la monnaie)
export const MAX_CHANGE = 100_000; // 1 000 DH à rendre : au-delà, c'est une faute de frappe

export const METHOD_LABELS: Record<PaymentMethod, string> = { cash: 'Espèces', card: 'Carte', mobile: 'Mobile', qr: 'QR code', credit: 'Crédit' };

/** Espèces : le client donne au moins ce qu'il doit, et le rendu reste plausible. */
export function cashError(due: number, received: number | null): string | null {
  if (received === null) return 'Montant reçu invalide.';
  if (received < due) return `Il manque ${formatMad(due - received)}.`;
  if (received - due > MAX_CHANGE) return `Plus de ${formatMad(MAX_CHANGE)} à rendre : vérifiez le montant reçu.`;
  return null;
}

/**
 * Paiements d'une vente : montants positifs, somme égale au total, crédit seulement pour un client. Avec une règle
 * d'arrondi (0.26), la part en espèces est due arrondie : 37,20 DH se paient 37,00 DH en espèces.
 */
export function paymentsError(total: number, payments: Payment[], hasCustomer: boolean, rounding: RoundingRule | null = null): string | null {
  if (total <= 0) return 'Rien à payer.';
  if (payments.length === 0) return 'Ajoutez un paiement.';
  if (payments.some((p) => !Number.isInteger(p.amount) || p.amount <= 0)) return 'Chaque paiement doit avoir un montant.';
  if (!hasCustomer && payments.some((p) => p.method === 'credit')) return 'Le crédit demande un client : choisissez-le d’abord.';
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  const due = total + cashRounding(total, payments, rounding);
  if (paid < due) return `Reste à payer : ${formatMad(due - paid)}.`;
  if (paid > due) return `Trop perçu : ${formatMad(paid - due)}.`;
  return null;
}
