// Construction de la vente envoyée à l'API, exactement selon le §5 du contrat. Fonction pure : tout est testé.
import type { CartState } from '../state/cart';
import { cashError, paymentsError } from '../state/payment';
import { cartStockError, quantityError, soldWithoutStock } from '../state/cart';
import type { Payment, Product, Sale, SaleLine } from '../types';
import { lineUnit } from './units';
import { cashRounding, lineTotals, saleTotals, type RoundingRule } from './totals.js';

export interface SaleInput {
  cart: CartState;
  storeId: string;
  registerId: string;
  sessionId: string; // session de caisse ouverte (§9)
  cashierId: string;
  approvedBy?: string | null; // responsable qui a autorisé une remise au-delà du plafond (§11)
  payments: Payment[];
  /** Vente hors stock autorisée dans le magasin (contrat 0.11) : sinon une ligne au-delà du stock est refusée. */
  allowOutOfStock: boolean;
  amountReceived: number; // espèces remises par le client ; le rendu en découle
  rounding?: RoundingRule | null; // arrondi des espèces du magasin (0.26) ; absent : aucun
  id: string; // UUID v4 généré par la caisse
  lineIds: string[]; // un UUID v4 par ligne du panier, dans l'ordre (§5) : un retour vise ainsi une ligne précise
  counter: number; // compteur de tickets de cette caisse
  now: Date;
}

/** Numéro de ticket lisible : « ST1-REG1-000123 » pour le magasin st_1, la caisse reg_1, 123e ticket. */
export function ticketNumber(storeId: string, registerId: string, counter: number): string {
  const code = (id: string) => id.replace(/[^a-z0-9]/gi, '').toUpperCase();
  return `${code(storeId)}-${code(registerId)}-${String(counter).padStart(6, '0')}`;
}

/** Construit la vente ; lève une erreur si le panier ou les paiements ne respectent pas le contrat. */
export function buildSale(input: SaleInput): Sale {
  const { cart, payments, amountReceived } = input;
  if (cart.lines.length === 0) throw new Error('Le panier est vide.');
  if (!input.sessionId) throw new Error('Aucune session de caisse ouverte.');
  if (input.lineIds.length !== cart.lines.length || new Set(input.lineIds).size !== cart.lines.length) {
    throw new Error('Identifiants de lignes invalides.');
  }
  for (const l of cart.lines) {
    const quantity = quantityError(lineUnit(l), l.quantity);
    if (quantity) throw new Error(`${l.name} : ${quantity}`);
  }
  const stock = cartStockError(cart.lines, input.allowOutOfStock);
  if (stock) throw new Error(stock);
  const totals = saleTotals(cart.lines, cart.otherCharges, cart.globalDiscount);
  const cashPaid = payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0);
  const rule = input.rounding ?? null;
  const rounding = cashRounding(totals.ttc, payments, rule);
  const error = paymentsError(totals.ttc, payments, cart.customer !== null, rule)
    ?? (cashPaid > 0 ? cashError(cashPaid, amountReceived) : null);
  if (error) throw new Error(error);

  const lines: SaleLine[] = cart.lines.map((l, i) => {
    const t = lineTotals(l.quantity, l.unit_price_ttc, l.discount, l.tva_rate);
    return {
      id: input.lineIds[i], product_id: l.product_id, name: l.name, unit: lineUnit(l), quantity: l.quantity, unit_price_ttc: l.unit_price_ttc,
      discount: l.discount, tva_rate: l.tva_rate, total_ht: t.ht, total_tva: t.tva, total_ttc: t.ttc,
      ...(soldWithoutStock(l) ? { sold_without_stock: true } : {}),
      ...(l.sold_reserved ? { sold_reserved: true } : {}),
      ...(l.regular_price ? { regular_price: l.regular_price } : {}),
    };
  });

  return {
    id: input.id,
    number: ticketNumber(input.storeId, input.registerId, input.counter),
    store_id: input.storeId,
    register_id: input.registerId,
    session_id: input.sessionId,
    cashier_id: input.cashierId,
    approved_by: input.approvedBy ?? null,
    customer_id: cart.customer?.id ?? null,
    created_at: input.now.toISOString().replace(/\.\d{3}Z$/, 'Z'), // « 2026-10-05T14:32:10Z » comme le contrat
    lines,
    other_charges: cart.otherCharges,
    global_discount: cart.globalDiscount,
    totals,
    payments,
    ...(rounding !== 0 ? { rounding } : {}),
    amount_received: cashPaid > 0 ? amountReceived : 0,
    change_given: cashPaid > 0 ? amountReceived - cashPaid : 0,
    send_sms: cart.sendSms,
    status: 'completed',
    // Retrait d'une précommande : le serveur ne décompte pas son stock (réservé chez BreakLine) et termine la commande.
    ...(cart.pickup ? { breakline_order: {
      code: cart.pickup.code, lines: cart.pickup.lines,
      // Frais de livraison encaissés, gardés à part pour le rapport « Apport de BreakLine » (contrat 0.14).
      ...(cart.pickup.delivery_fee_ttc ? { delivery_fee_ttc: cart.pickup.delivery_fee_ttc } : {}),
    } } : {}),
  };
}

/**
 * Quantités qui sortent du stock disponible : celles de la vente, moins ce qu'une précommande retirée avait déjà réservé
 * (ces pièces n'étaient plus dans le stock affiché). Même règle que le serveur (reservePickup).
 */
export function soldOutOfStock(sale: Pick<Sale, 'lines' | 'breakline_order'>): Pick<SaleLine, 'product_id' | 'quantity'>[] {
  const reserved = new Map<string, number>();
  for (const l of sale.breakline_order?.lines ?? []) reserved.set(l.product_id, (reserved.get(l.product_id) ?? 0) + l.quantity);
  return sale.lines.map((l) => {
    const covered = Math.min(reserved.get(l.product_id) ?? 0, Math.floor(l.quantity));
    if (covered) reserved.set(l.product_id, (reserved.get(l.product_id) ?? 0) - covered);
    return { product_id: l.product_id, quantity: Math.round((l.quantity - covered) * 1000) / 1000 };
  });
}

/** Stock affiché après une vente : chaque article perd la quantité vendue (3 décimales pour le poids). */
export function decrementStock<P extends Product>(products: P[], lines: Pick<SaleLine, 'product_id' | 'quantity'>[]): P[] {
  const sold = new Map<string, number>();
  for (const l of lines) sold.set(l.product_id, (sold.get(l.product_id) ?? 0) + l.quantity);
  return products.map((p) => {
    const quantity = sold.get(p.id);
    return quantity === undefined ? p : { ...p, stock: Math.round((p.stock - quantity) * 1000) / 1000 };
  });
}
