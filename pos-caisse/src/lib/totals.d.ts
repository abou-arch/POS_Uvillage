export interface Totals { ht: number; tva: number; ttc: number }
export interface VatGroup extends Totals { rate: number }
export interface TotalsLine { quantity: number; unit_price_ttc: number; discount?: number; tva_rate: number }
export function lineTotals(quantity: number, unitPriceTtc: number, discount: number, tvaRate: number): Totals;
export function allocate(amount: number, weights: number[]): number[];
export function vatBreakdown(lines: TotalsLine[], otherCharges?: number, globalDiscount?: number): VatGroup[];
export function vatBreakdownOfLines(lines: { tva_rate: number; total_ttc: number }[], otherCharges?: number, globalDiscount?: number): VatGroup[];
export function saleTotals(lines: TotalsLine[], otherCharges?: number, globalDiscount?: number): Totals;
export function paidByLine(lines: { tva_rate: number; total_ttc: number }[], otherCharges?: number, globalDiscount?: number): number[];
export function refundLine(paid: number, tvaRate: number, sold: number, returnedBefore: number, quantity: number): Totals;
export function formatMad(cents: number): string;
/** Arrondi des espèces (contrat 0.26) : pas en centimes (0 : aucun), égalité en faveur du client ou du magasin. */
export interface RoundingRule { step: number; tie: 'customer' | 'store' }
export const ROUNDING_STEPS: number[];
export const DEFAULT_ROUNDING: RoundingRule;
export const MAX_ROUNDING: number;
export function roundCash(amount: number, rule: RoundingRule | null | undefined, direction?: 'pay' | 'refund'): number;
export function cashRounding(total: number, payments: { method: string; amount: number }[], rule: RoundingRule | null | undefined, direction?: 'pay' | 'refund'): number;
