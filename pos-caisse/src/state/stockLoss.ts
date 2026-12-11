// Perte, casse, périmé à la caisse, bouton « Perte » (contrat 0.20, POST /api/stock-losses).
//
// Un article cassé, périmé, abîmé ou volé sort du stock avec son motif. Une quantité inhabituelle (plus que le stock
// enregistré, ou beaucoup d'un coup) demande une confirmation, comme le serveur. En ligne seulement.
import type { Product, Unit } from '../types';
import { formatQuantity } from '../lib/units';

export type LossReason = 'broken' | 'expired' | 'damaged' | 'stolen' | 'other';

/** Motifs et libellés, les mêmes que le serveur (server/src/routes/stockLosses.js). */
export const LOSS_REASONS: { code: LossReason; label: string }[] = [
  { code: 'broken', label: 'Cassé' },
  { code: 'expired', label: 'Périmé' },
  { code: 'damaged', label: 'Abîmé, invendable' },
  { code: 'stolen', label: 'Volé ou disparu' },
  { code: 'other', label: 'Autre' },
];
export const lossLabel = (code: LossReason) => LOSS_REASONS.find((r) => r.code === code)?.label ?? code;

/** Quantité d'une perte au plus, comme le serveur : au-delà, faute de frappe probable. */
export const MAX_LOSS_QUANTITY = 1000;
/** Au-delà de cette quantité d'un coup, la perte demande une confirmation (comme le serveur). */
export const LOSS_CONFIRM_ABOVE: Record<Unit, number> = { unit: 20, kg: 10 };

export interface StockLossBody {
  id: string;
  store_id: string;
  product_id: string;
  quantity: number;
  reason: LossReason;
  note: string | null;
  approved_by: string | null;
  confirmed: boolean;
}

export interface StockLossResult {
  id: string;
  product_id: string;
  name: string;
  unit: Unit;
  quantity: number;
  reason: LossReason;
  note: string | null;
  stock_before: number;
  stock: number;
  flagged: boolean;
  approved_by: string | null;
  status: 'created' | 'duplicate';
}

/** Pourquoi l'article ne sort pas du stock ici, ou null. */
export function cannotLose(p: Product): string | null {
  if (!p.active) return `${p.name} est désactivé`;
  if (p.stock_tracked === false) return `${p.name} n’a pas de suivi de stock : rien à sortir`;
  return null;
}

/** « 2 », « 0,450 » → quantité perdue (plus de 0), ou un message. */
export function parseLoss(text: string, unit: Unit): { value: number } | { error: string } {
  const t = text.trim().replace(',', '.');
  if (t === '') return { error: unit === 'kg' ? 'Tapez le poids perdu, en kg' : 'Tapez le nombre de pièces perdues' };
  if (!/^\d+(\.\d{0,3})?$/.test(t)) return { error: 'Quantité invalide' };
  const value = Math.round(Number(t) * 1000) / 1000;
  if (value <= 0) return { error: 'Quantité supérieure à 0 attendue' };
  if (unit === 'unit' && !Number.isInteger(value)) return { error: 'Nombre de pièces entier attendu' };
  if (value > MAX_LOSS_QUANTITY) return { error: `${MAX_LOSS_QUANTITY} au plus : vérifiez la quantité` };
  return { value };
}

/**
 * Confirmation à demander avant d'envoyer, ou null : plus que le stock affiché, ou beaucoup d'un coup. Le serveur fait
 * le même contrôle avec le stock du moment (409 CONFIRM_NEEDED).
 */
export function lossConfirmText(p: Pick<Product, 'name' | 'unit' | 'stock'>, quantity: number): string | null {
  const q = (n: number) => formatQuantity(n, p.unit);
  if (quantity > Math.max(p.stock, 0)) {
    return `Vous sortez ${q(quantity)} de ${p.name}, plus que le stock enregistré (${q(Math.max(p.stock, 0))}). C’est bien ça ? `
      + 'Le responsable vérifiera, et un recomptage remettra le stock juste.';
  }
  if (quantity > LOSS_CONFIRM_ABOVE[p.unit]) return `Vous sortez ${q(quantity)} de ${p.name} d’un coup. C’est bien ça ?`;
  return null;
}

export function lossBody(id: string, storeId: string, productId: string, quantity: number, reason: LossReason, note: string,
  approvedBy: string | null, confirmed: boolean): StockLossBody {
  const n = note.trim();
  return { id, store_id: storeId, product_id: productId, quantity, reason, note: n === '' ? null : n, approved_by: approvedBy, confirmed };
}

/** Phrase après l'enregistrement. */
export function lossDoneText(r: StockLossResult): string {
  const q = (n: number) => formatQuantity(n, r.unit);
  if (r.status === 'duplicate') return `Perte de ${r.name} déjà enregistrée : rien n’a été sorti deux fois.`;
  const text = `${r.name} : ${q(r.quantity)} sorti${r.quantity > 1 ? 's' : ''} du stock (${lossLabel(r.reason).toLowerCase()}), il en reste ${q(r.stock)}.`;
  return r.flagged ? `${text} Le responsable vérifiera cette perte.` : text;
}
