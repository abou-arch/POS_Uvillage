// Pièces réservées par les précommandes BreakLine (contrat 0.14) : la caisse prévient avant de vendre au comptoir une
// pièce promise à un client en ligne. Le caissier peut confirmer (le client est devant lui) : la ligne est alors
// marquée sold_reserved et comptée au back-office ; BreakLine prévient l'équipe que la précommande n'est plus couverte.
import { availableStock, round3, type CartAction, type CartState } from './cart';

/** Réservations par article (pièces). */
export type Reservations = Map<string, number>;

export interface ReservedConflict {
  productId: string;
  name: string;
  /** Pièces réservées en ligne, hors celles de la précommande en cours de retrait. */
  reserved: number;
  /** Pièces que le comptoir peut vendre sans toucher aux réservations. */
  free: number;
  quantity: number;
}

/**
 * L'action ferait vendre une pièce réservée en ligne ? null sinon. Pas de question pour un article sans suivi de stock,
 * une baisse de quantité, une ligne déjà confirmée, ni pour les pièces de la précommande que le client vient retirer.
 */
export function reservedConflict(state: CartState, action: CartAction, reservations: Reservations): ReservedConflict | null {
  let productId: string;
  let name: string;
  let quantity: number;
  let stock: number;
  if (action.type === 'add') {
    const p = action.product;
    if (p.stock_tracked === false) return null;
    const existing = state.lines.find((l) => l.product_id === p.id);
    if (existing?.sold_reserved) return null;
    productId = p.id;
    name = p.name;
    quantity = round3((existing?.quantity ?? 0) + (action.quantity ?? 1));
    stock = existing ? Math.max(existing.stock, availableStock(p)) : availableStock(p);
  } else if (action.type === 'setQuantity') {
    const l = state.lines.find((x) => x.product_id === action.productId);
    if (!l || l.sold_reserved || action.quantity <= l.quantity) return null;
    productId = l.product_id;
    name = l.name;
    quantity = action.quantity;
    stock = l.stock;
  } else {
    return null;
  }
  const ownPickup = state.pickup?.lines.find((l) => l.product_id === productId)?.quantity ?? 0;
  const reserved = Math.max((reservations.get(productId) ?? 0) - ownPickup, 0);
  if (reserved === 0) return null;
  const free = Math.max(round3(stock - reserved), 0);
  return quantity > free ? { productId, name, reserved, free, quantity } : null;
}

/** Message de la fenêtre de confirmation. */
export function reservedMessage(c: ReservedConflict): string {
  const pieces = (n: number) => `${n} pièce${n > 1 ? 's' : ''}`;
  return `${c.name} : ${pieces(c.reserved)} réservée${c.reserved > 1 ? 's' : ''} par des précommandes BreakLine. `
    + (c.free > 0 ? `Le comptoir peut en vendre ${c.free} sans y toucher.` : 'Aucune pièce libre pour le comptoir.');
}

/** Réponse de l'API lue sans confiance : seules les quantités entières positives sont gardées. */
export function readReservations(value: unknown): Reservations {
  const map: Reservations = new Map();
  const items = (value as { items?: unknown })?.items;
  if (!Array.isArray(items)) return map;
  for (const it of items) {
    const { product_id: id, reserved } = (it ?? {}) as { product_id?: unknown; reserved?: unknown };
    if (typeof id === 'string' && typeof reserved === 'number' && Number.isInteger(reserved) && reserved > 0) map.set(id, reserved);
  }
  return map;
}

