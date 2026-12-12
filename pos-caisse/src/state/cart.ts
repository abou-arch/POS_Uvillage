// État du panier (useReducer). Les règles de validation vivent ici, pas dans les composants.
import { promoActive, salePrice } from '../lib/promo';
import { fitsUnit, formatQuantity, lineUnit } from '../lib/units';
import type { BreaklineOrder, CartLine, CartPickup, Customer, Product, Unit } from '../types';

export interface CartState {
  lines: CartLine[];
  customer: Customer | null; // null = client de passage
  otherCharges: number;
  globalDiscount: number;
  sendSms: boolean;
  /** Retrait d'une précommande BreakLine en cours : ses lignes sont au prix payé par le client. */
  pickup?: CartPickup | null;
}

export const emptyCart: CartState = { lines: [], customer: null, otherCharges: 0, globalDiscount: 0, sendSms: false, pickup: null };

/** Code de retrait d'une précommande BreakLine (« K7M2QX ») : 6 caractères, sans 0/O/1/I/L. null sinon. */
export function orderCode(text: string): string | null {
  const t = text.trim().toUpperCase().replace(/^#/, '');
  return /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/.test(t) ? t : null;
}

/** Pourquoi cette commande ne peut pas entrer dans le panier (null : elle peut). */
export function pickupError(state: CartState, order: BreaklineOrder): string | null {
  if (state.pickup && state.pickup.code !== order.code) {
    return `Retrait ${state.pickup.code} déjà en cours : encaissez-le (ou annulez-le) avant la commande ${order.code}.`;
  }
  if (state.pickup) return `La commande ${order.code} est déjà dans le panier.`;
  if (order.lines.length === 0) return `La commande ${order.code} est vide.`;
  return null;
}

export const MAX_QUANTITY = 9999; // garde-fou contre les saisies aberrantes du POS actuel
export const MAX_WEIGHT_KG = 50; // un article pesé à la caisse (légumes, fruits) : au-delà, c'est une erreur de saisie
/** Frais au-delà desquels la caisse rappelle que fruits et légumes se vendent au kg (beta : plus de légumes en frais). */
export const CHARGES_PRODUCE_HINT = 20_00;
export const MAX_OTHER_CHARGES = 1000_00; // frais supplémentaires d'un ticket : 1 000 DH au plus
/** Frais d'un toucher sous le panier (sachet, livraison…) : 1, 2, 5, 10 DH, cumulés. */
export const QUICK_CHARGES = [100, 200, 500, 1000];

/** Frais supplémentaires tapés (livraison, sachet…) : null s'ils conviennent (0 les retire). */
export function chargesError(cents: number | null): string | null {
  if (cents === null) return 'Montant invalide (ex. 5,00).';
  if (cents > MAX_OTHER_CHARGES) return '1 000,00 DH au plus : vérifiez la saisie.';
  return null;
}

/**
 * Rappel (non bloquant) pour des frais élevés : les frais servent au sachet ou à la livraison ; fruits et légumes sont des
 * articles au kg, avec un stock et des statistiques. null s'il n'y a rien à rappeler.
 */
export function chargesHint(cents: number | null): string | null {
  return cents !== null && cents > CHARGES_PRODUCE_HINT
    ? 'Plus de 20 DH de frais : si ce sont des fruits ou des légumes, vendez plutôt l’article au kg (stock et statistiques justes).'
    : null;
}

export type CartAction =
  | { type: 'add'; product: Product; quantity?: number } // quantity : le poids en kg d'un article au poids (1 par défaut)
  | { type: 'setQuantity'; productId: string; quantity: number }
  | { type: 'markReserved'; productId: string } // pièces réservées en ligne vendues après confirmation (contrat 0.14)
  | { type: 'setDiscount'; productId: string; discount: number }
  | { type: 'remove'; productId: string }
  | { type: 'putBack'; line: CartLine; index: number } // « Annuler » juste après la poubelle : la ligne revient à sa place
  | { type: 'setCustomer'; customer: Customer | null }
  | { type: 'setOtherCharges'; amount: number }
  | { type: 'addOtherCharges'; amount: number } // touche rapide : s'ajoute aux frais déjà là
  | { type: 'setGlobalDiscount'; amount: number }
  | { type: 'toggleSms' }
  | { type: 'pickup'; order: BreaklineOrder } // précommande BreakLine retirée : ses lignes entrent au panier en un geste
  | { type: 'cancelPickup' }
  | { type: 'clear' }
  | { type: 'restore'; state: CartState };

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(Number.isFinite(n) ? n : min, min), max);
export const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Quantité refusée (§1, contrat 0.7) : un article à la pièce se vend à l'unité (pas 1,5), un article au poids en kg
 * au gramme près. null si elle convient.
 */
export function quantityError(unit: Unit, quantity: number): string | null {
  if (!Number.isFinite(quantity) || quantity <= 0) return unit === 'kg' ? 'Poids invalide.' : 'Quantité invalide.';
  if (unit === 'kg' && quantity > MAX_WEIGHT_KG) return `Poids aberrant : ${MAX_WEIGHT_KG} kg au plus, vérifiez la balance.`;
  if (quantity > MAX_QUANTITY) return `${MAX_QUANTITY.toLocaleString('fr-FR')} au plus.`;
  if (!fitsUnit(unit, quantity)) {
    return unit === 'unit' ? 'Article vendu à la pièce : quantité entière (pas de 1,5).' : 'Poids : 3 décimales au plus (au gramme près).';
  }
  return null;
}

/** Quantité tapée par le caissier (« 2 », « 0,750 ») : la quantité, ou pourquoi elle est refusée. */
export function readQuantity(text: string, unit: Unit): { quantity: number; error: null } | { quantity: null; error: string } {
  const t = text.trim().replace(',', '.');
  const error = /^\d+(\.\d+)?$/.test(t)
    ? quantityError(unit, Number(t))
    : unit === 'kg' ? 'Poids invalide : en kg, par exemple 0,750.' : 'Quantité invalide.';
  return error ? { quantity: null, error } : { quantity: unit === 'kg' ? round3(Number(t)) : Number(t), error: null };
}

// --- Vente hors stock (contrat 0.11) -------------------------------------------------------------------
// Réglage du magasin : désactivé, la caisse refuse une quantité au-delà du stock qu'elle connaît ; activé, la vente passe
// et la ligne est marquée sold_without_stock pour être régularisée au back-office.

/** Stock vu par le panier d'un article à stock non suivi : assez grand pour ne jamais bloquer ni signaler la vente. */
export const UNTRACKED_STOCK = 1_000_000_000;

/** Stock disponible d'un article pour le panier. */
export const availableStock = (p: Pick<Product, 'stock' | 'stock_tracked'>) => (p.stock_tracked === false ? UNTRACKED_STOCK : p.stock);

/** Dépasse le stock connu (au gramme près pour un article au poids). */
export const beyondStock = (quantity: number, stock: number) => round3(quantity) > round3(stock);

/** Une ligne du panier vendue au-delà du stock connu de la caisse. */
export const soldWithoutStock = (l: Pick<CartLine, 'quantity' | 'stock'>) => beyondStock(l.quantity, l.stock);

/** « Stock insuffisant : 2 restants. » ; null si la quantité est dans le stock ou si la vente hors stock est autorisée. */
export function stockError(unit: Unit, quantity: number, stock: number, allowOutOfStock: boolean): string | null {
  if (allowOutOfStock || !beyondStock(quantity, stock)) return null;
  const left = Math.max(0, round3(stock));
  if (left === 0) return 'Stock insuffisant : aucun restant.';
  return `Stock insuffisant : ${formatQuantity(left, unit)} restant${left >= 2 ? 's' : ''}.`;
}

/**
 * Ce que l'action ferait dépasser le stock connu, avec le nom de l'article ; null si elle passe. Un retrait de
 * précommande n'est jamais bloqué : ses pièces sont déjà réservées.
 */
export function actionStockError(state: CartState, action: CartAction, allowOutOfStock: boolean): string | null {
  if (allowOutOfStock) return null;
  if (action.type === 'add') {
    const p = action.product;
    const existing = state.lines.find((l) => l.product_id === p.id);
    const quantity = round3((existing?.quantity ?? 0) + (action.quantity ?? 1));
    // Le stock du catalogue est le plus récent ; une ligne de précommande y ajoute les pièces réservées.
    const stock = existing ? Math.max(existing.stock, availableStock(p)) : availableStock(p);
    const error = stockError(p.unit === 'kg' ? 'kg' : 'unit', quantity, stock, false);
    return error && `${p.name} : ${error}`;
  }
  if (action.type === 'setQuantity') {
    const l = state.lines.find((x) => x.product_id === action.productId);
    if (!l || action.quantity <= l.quantity) return null; // baisser une quantité est toujours possible
    const error = stockError(lineUnit(l), action.quantity, l.stock, false);
    return error && `${l.name} : ${error}`;
  }
  return null;
}

/** Première ligne du panier au-delà du stock connu (panier repris de la liste d'attente) ; null si tout passe. */
export function cartStockError(lines: CartLine[], allowOutOfStock: boolean): string | null {
  for (const l of lines) {
    const error = stockError(lineUnit(l), l.quantity, l.stock, allowOutOfStock);
    if (error) return `${l.name} : ${error}`;
  }
  return null;
}

/**
 * Ligne qui vient d'entrer au panier ou dont la quantité a augmenté (article scanné, touché, « + ») : la liste défile
 * jusqu'à elle et l'éclaire. La dernière si plusieurs (précommande) ; null si rien n'a été ajouté.
 */
export function changedLine(before: CartLine[], after: CartLine[]): string | null {
  const was = new Map(before.map((l) => [l.product_id, l.quantity]));
  let found: string | null = null;
  for (const l of after) {
    const q = was.get(l.product_id);
    if (q === undefined || l.quantity > q) found = l.product_id;
  }
  return found;
}

/** Nombre d'articles du panier : les pièces, plus une par article au poids (0,750 kg d'olives = 1 article). */
export const articleCount = (lines: CartLine[]) => lines.reduce((n, l) => n + (lineUnit(l) === 'kg' ? 1 : l.quantity), 0);

/** Un SMS n'est possible que si le client a un téléphone (le client de passage n'en a pas). */
export const canSendSms = (state: CartState) => !!state.customer?.phone;

/** Client spécial (contrat 0.9) : il a une remise en % sur tous ses tickets. */
export const isSpecialCustomer = (customer: Customer | null) => (customer?.discount_percent ?? 0) > 0;

/**
 * Remise d'un client spécial : son pourcentage des articles (après leurs remises de ligne), hors frais
 * supplémentaires, arrondi au centime. 0 sans client spécial.
 * Article en promotion : remise et promotion ne s'additionnent pas, le client paie le meilleur des deux prix (même
 * règle que BreakLine) ; la remise ne porte que sur ce qui reste au-dessus de son pourcentage du prix normal.
 */
export function specialDiscount(state: Pick<CartState, 'lines' | 'customer'>): number {
  const percent = state.customer?.discount_percent ?? 0;
  if (percent <= 0) return 0;
  const off = state.lines.reduce((s, l) => {
    const net = lineGross(l) - l.discount;
    if (!l.regular_price) return s + (net * percent) / 100;
    const withPercent = (l.quantity * l.regular_price * (100 - percent)) / 100;
    return s + Math.max(0, net - withPercent);
  }, 0);
  return Math.round(off);
}

/** Montant d'une ligne avant sa remise : la base de la remise de ligne. */
export const lineGross = (l: CartLine) => Math.round(l.quantity * l.unit_price_ttc);

/**
 * Une remise ne dépasse jamais ce qu'elle réduit, sinon le total deviendrait négatif :
 * remise de ligne ≤ montant de la ligne (même après une baisse de quantité),
 * remise globale ≤ total des lignes + autres charges (même après le retrait d'un article).
 */
function withinLimits(state: CartState): CartState {
  const lines = state.lines.map((l) => (l.discount > lineGross(l) ? { ...l, discount: lineGross(l) } : l));
  // Client spécial : la remise globale est toujours son pourcentage du panier, recalculée à chaque changement.
  if (isSpecialCustomer(state.customer)) return { ...state, lines, globalDiscount: specialDiscount({ lines, customer: state.customer }) };
  const maxGlobal = lines.reduce((s, l) => s + lineGross(l) - l.discount, 0) + state.otherCharges;
  return { ...state, lines, globalDiscount: Math.min(state.globalDiscount, maxGlobal) };
}

export function cartReducer(state: CartState, action: CartAction): CartState {
  return withinLimits(apply(state, action));
}

function apply(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case 'add': {
      // Le même article ajouté deux fois s'additionne sur sa ligne : deux sachets pesés font un seul poids.
      const p = action.product;
      const unit: Unit = p.unit === 'kg' ? 'kg' : 'unit';
      const quantity = action.quantity ?? 1;
      if (quantityError(unit, quantity)) return state;
      const existing = state.lines.find((l) => l.product_id === p.id);
      if (existing) {
        return apply(state, { type: 'setQuantity', productId: p.id, quantity: round3(existing.quantity + quantity) });
      }
      // Promotion en cours (contrat 0.17) : vendu au prix promo, le prix normal gardé pour le ticket.
      const onPromo = promoActive(p);
      const line: CartLine = {
        product_id: p.id, name: p.name, unit, quantity, unit_price_ttc: salePrice(p),
        discount: 0, tva_rate: p.tva_rate, stock: availableStock(p), ...(onPromo ? { regular_price: p.price_ttc } : {}),
      };
      return { ...state, lines: [...state.lines, line] };
    }
    case 'markReserved':
      return { ...state, lines: state.lines.map((l) => (l.product_id === action.productId ? { ...l, sold_reserved: true } : l)) };
    case 'setQuantity':
      // Quantité refusée (1,5 pour un article à la pièce, poids au dixième de gramme…) : le panier ne change pas.
      return {
        ...state,
        lines: state.lines.map((l) =>
          l.product_id === action.productId && !quantityError(lineUnit(l), action.quantity) ? { ...l, quantity: action.quantity } : l),
      };
    case 'setDiscount':
      return {
        ...state,
        lines: state.lines.map((l) =>
          l.product_id === action.productId
            ? { ...l, discount: clamp(Math.round(action.discount), 0, Math.round(l.quantity * l.unit_price_ttc)) }
            : l),
      };
    case 'remove':
      return { ...state, lines: state.lines.filter((l) => l.product_id !== action.productId) };
    case 'putBack': {
      // L'article a été rescanné entre-temps : sa ligne reprend la quantité retirée en plus ; sinon elle revient à sa place.
      const back = action.line;
      const existing = state.lines.find((l) => l.product_id === back.product_id);
      if (existing) {
        const quantity = round3(existing.quantity + back.quantity);
        if (quantityError(lineUnit(existing), quantity)) return state;
        return { ...state, lines: state.lines.map((l) => (l === existing ? { ...l, quantity } : l)) };
      }
      const at = Math.min(Math.max(0, Math.trunc(action.index)), state.lines.length);
      return { ...state, lines: [...state.lines.slice(0, at), back, ...state.lines.slice(at)] };
    }
    case 'setCustomer': {
      const next = { ...state, customer: action.customer };
      // Le client spécial retiré emporte sa remise ; une remise tapée à la main pour un autre client reste.
      const globalDiscount = isSpecialCustomer(state.customer) && !isSpecialCustomer(action.customer) ? 0 : state.globalDiscount;
      return { ...next, globalDiscount, sendSms: next.sendSms && canSendSms(next) };
    }
    case 'setOtherCharges':
      return { ...state, otherCharges: clamp(Math.round(action.amount), 0, MAX_OTHER_CHARGES) };
    case 'addOtherCharges':
      return { ...state, otherCharges: clamp(state.otherCharges + Math.round(action.amount), 0, MAX_OTHER_CHARGES) };
    case 'setGlobalDiscount':
      return { ...state, globalDiscount: clamp(Math.round(action.amount), 0, 10_000_000) };
    case 'toggleSms':
      return canSendSms(state) ? { ...state, sendSms: !state.sendSms } : state;
    case 'pickup': {
      const order = action.order;
      if (pickupError(state, order)) return state;
      let lines = state.lines;
      for (const l of order.lines) {
        const p = l.product;
        const existing = lines.find((x) => x.product_id === p.id);
        lines = existing
          // Déjà au panier : la ligne prend la quantité commandée en plus, au prix de la commande.
          ? lines.map((x) => (x.product_id === p.id
            ? { ...x, quantity: x.quantity + l.quantity, unit_price_ttc: l.unit_price_ttc, stock: x.stock + l.quantity } : x))
          // stock + quantité : les pièces réservées pour ce client sont bien là, pas d'alerte de rupture.
          : [...lines, { product_id: p.id, name: p.name, unit: p.unit, quantity: l.quantity, unit_price_ttc: l.unit_price_ttc,
            discount: 0, tva_rate: p.tva_rate, stock: availableStock(p) + l.quantity }];
      }
      // Frais de livraison de la commande : dans les frais supplémentaires du ticket (aucun stock, TVA du ticket).
      const fee = Math.max(0, Math.round(order.delivery_fee_ttc ?? 0));
      return {
        ...state, lines,
        otherCharges: clamp(state.otherCharges + fee, 0, MAX_OTHER_CHARGES),
        pickup: {
          code: order.code, customer: order.customer, slot: order.slot, warning: order.warning, delivery_fee_ttc: fee,
          lines: order.lines.map((l) => ({ product_id: l.product.id, quantity: l.quantity, unit_price_ttc: l.unit_price_ttc })),
        },
      };
    }
    case 'cancelPickup': {
      // Retire du panier ce que la commande y avait mis ; ce qui avait été ajouté à côté reste.
      if (!state.pickup) return state;
      const ordered = new Map(state.pickup.lines.map((l) => [l.product_id, l.quantity]));
      const lines = state.lines
        .map((l) => (ordered.has(l.product_id) ? { ...l, quantity: l.quantity - (ordered.get(l.product_id) ?? 0) } : l))
        .filter((l) => l.quantity > 0);
      const otherCharges = Math.max(0, state.otherCharges - (state.pickup.delivery_fee_ttc ?? 0));
      return { ...state, lines, otherCharges, pickup: null };
    }
    case 'clear':
      return emptyCart;
    case 'restore':
      return action.state;
  }
}
