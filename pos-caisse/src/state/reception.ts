// Arrivage saisi à la caisse (contrat 0.14 proposé) : le fournisseur livre en l'absence du responsable du stock, le
// caissier enregistre ce qu'il range. Règles de la liste, hors des composants : tout est testé.
import { parseQuantity } from '../lib/buildRefund';
import type { Product, Unit } from '../types';

/** Bornes reprises du serveur : au-delà, faute de frappe probable (« 1200 » pour « 12 »). */
export const MAX_RECEPTION_LINES = 200;
export const MAX_RECEPTION_QUANTITY = 1000;

export interface ReceptionLine {
  product_id: string;
  code: string;
  name: string;
  unit: Unit;
  /** Ce que le caissier a tapé (« 24 », « 2,5 ») : contrôlé à l'envoi, pas à chaque touche. */
  text: string;
}

/** Corps de POST /api/receptions. */
export interface ReceptionBody {
  id: string;
  store_id: string;
  supplier_name: string | null;
  note: string | null;
  lines: { product_id: string; quantity: number }[];
}

const toLine = (p: Product, quantity: number): ReceptionLine =>
  ({ product_id: p.id, code: p.code, name: p.name, unit: p.unit, text: String(quantity).replace('.', ',') });

/**
 * Article scanné ou choisi : une pièce de plus s'il est déjà dans la liste (on scanne chaque carton), sinon une
 * nouvelle ligne en tête. `quantity` : poids lu sur une étiquette de la balance.
 */
export function addProduct(lines: ReceptionLine[], product: Product, quantity = 1): ReceptionLine[] {
  const i = lines.findIndex((l) => l.product_id === product.id);
  if (i === -1) return [toLine(product, quantity), ...lines];
  const current = parseQuantity(lines[i].text) ?? 0;
  const next = Math.round((current + quantity) * 1000) / 1000;
  return lines.map((l, j) => (j === i ? { ...l, text: String(next).replace('.', ',') } : l));
}

export const setQuantityText = (lines: ReceptionLine[], productId: string, text: string) =>
  lines.map((l) => (l.product_id === productId ? { ...l, text } : l));

export const removeLine = (lines: ReceptionLine[], productId: string) => lines.filter((l) => l.product_id !== productId);

/** Article qu'on ne reçoit pas : désactivé, ou sans suivi de stock (pain du jour). null : il peut être reçu. */
export function cannotReceive(p: Product): string | null {
  if (!p.active) return `${p.name} est désactivé`;
  if (p.stock_tracked === false) return `${p.name} n’a pas de suivi de stock : rien à recevoir`;
  return null;
}

/**
 * Quantité reçue d'un article, ou null si elle passe : illisible, non entière pour une pièce, aberrante, ou au-delà de
 * la limite donnée par l'administrateur (permission stock.reception, max_quantity ; même contrôle que le serveur).
 */
export function receivedQuantityError(name: string, unit: Unit, text: string, limit: number | null = null): string | null {
  const q = parseQuantity(text);
  if (q === null) return `${name} : quantité invalide`;
  if (unit === 'unit' && !Number.isInteger(q)) return `${name} : nombre de pièces entier attendu`;
  if (q > MAX_RECEPTION_QUANTITY) return `${name} : ${MAX_RECEPTION_QUANTITY} au plus (vérifiez la quantité)`;
  if (limit !== null && q > limit) return `${name} : ${limit} au plus pour vous ; au-delà, un responsable saisit l’arrivage`;
  return null;
}

/** Problème de la liste, ou null : vide, trop longue, ou une quantité refusée (voir receivedQuantityError). */
export function receptionError(lines: ReceptionLine[], limit: number | null = null): string | null {
  if (lines.length === 0) return 'Scannez ou choisissez au moins un article';
  if (lines.length > MAX_RECEPTION_LINES) return `${MAX_RECEPTION_LINES} articles au plus par arrivage`;
  for (const l of lines) {
    const error = receivedQuantityError(l.name, l.unit, l.text, limit);
    if (error) return error;
  }
  return null;
}

/** Corps à envoyer ; à n'appeler qu'une fois receptionError() à null. */
export function receptionBody(id: string, storeId: string, lines: ReceptionLine[], supplierName: string, note: string): ReceptionBody {
  const text = (v: string) => v.replace(/\s+/g, ' ').trim() || null;
  return {
    id, store_id: storeId, supplier_name: text(supplierName), note: text(note),
    lines: lines.map((l) => ({ product_id: l.product_id, quantity: parseQuantity(l.text) as number })),
  };
}

/** Total des pièces (articles au kg comptés à part) : ce que le caissier relit avant d'enregistrer. */
export function receptionSummary(lines: ReceptionLine[]): { articles: number; pieces: number; kg: number } {
  let pieces = 0;
  let kg = 0;
  for (const l of lines) {
    const q = parseQuantity(l.text) ?? 0;
    if (l.unit === 'kg') kg += q; else pieces += q;
  }
  return { articles: lines.length, pieces, kg: Math.round(kg * 1000) / 1000 };
}
