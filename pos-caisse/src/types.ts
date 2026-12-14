// Types alignés sur docs/API_CONTRACT.md. Montants en centimes.
import type { PrintingSettings } from './lib/printing';
import type { RoundingRule } from './lib/totals.js';

export type Role = 'admin' | 'manager' | 'cashier';

export interface User { id: string; name: string; role: Role }
export interface Register { id: string; name: string }
/**
 * closing_difference_threshold : écart de clôture autorisé dans ce magasin, en centimes (§2, §9).
 * cashier_max_discount_percent (0 à 100) et cashier_max_discount (centimes) : remise qu'un caissier fait seul (§2, §11) ;
 * null = pas de plafond de ce type.
 */
export interface Store {
  id: string;
  name: string;
  closing_difference_threshold: number;
  cashier_max_discount_percent: number | null;
  cashier_max_discount: number | null;
  /** Vente d'un article hors stock autorisée dans ce magasin (contrat 0.11) ; absent d'une API plus ancienne : non. */
  allow_out_of_stock?: boolean;
  registers: Register[];
  /** Permissions qui changent dans ce magasin (contrat 0.18) ; absent d'une API plus ancienne. */
  permission_overrides?: Permissions;
}

/** Niveau d'une permission (contrat 0.18, §2). */
export type PermissionLevel = 'deny' | 'approval' | 'allow' | 'allow_review';
/** Permission d'un utilisateur : niveau et limites (max_percent, max_quantity, max_amount). */
export interface Grant { level: PermissionLevel; limits: Record<string, number> }
/** Code de permission (« sale.out_of_stock »…) → niveau et limites. */
export type Permissions = Record<string, Grant>;

/**
 * Réglages du magasin relus à chaque synchro (GET /api/stores/{id}/settings, contrat 0.11) ; permissions de
 * l'utilisateur dans ce magasin (0.18), absentes d'une API plus ancienne.
 */
/** printing (0.25) : impression automatique du ticket ; absent (serveur plus ancien) : réglage par défaut. */
/** rounding (0.26) : arrondi des espèces ; absent : 0,50 DH, égalité pour le client. */
export interface StoreSettings {
  allow_out_of_stock: boolean; permissions?: Permissions; printing?: PrintingSettings; rounding?: RoundingRule
  /** Fonctionnalités allumées ou éteintes (0.36) : voir state/features.ts. */
  features?: Partial<Record<string, boolean>>;
  /** Durée d'un article « épuisé » avant son retour automatique, en minutes (0.37) ; absente : 20. */
  sold_out_minutes?: number;
}

/** Empreinte du PIN d'un responsable (§11) : PBKDF2 HMAC-SHA-256, sel et résultat en base64. */
export interface PinHash { algorithm: 'PBKDF2-SHA256'; iterations: number; salt: string; hash: string }

/** Responsable qui peut autoriser une opération dans un magasin (GET /api/stores/{id}/approvers, §11). */
export interface Approver { user_id: string; name: string; pin: PinHash; grants_directly?: boolean }

// Réponse de POST /auth/login : connecté, magasin et caisse pas encore choisis.
export interface Auth { token: string; user: User; stores: Store[]; permissions?: Permissions }

export interface Session extends Auth {
  storeId: string;
  registerId: string;
}

/** Unité de vente (§3) : à la pièce (quantité entière) ou au poids (quantité en kg, 3 décimales, prix d'un kg). */
export type Unit = 'unit' | 'kg';

/**
 * Règle d'un code-barres de balance (GET /api/stores/{id}/barcode-rules, §3) : EAN-13 = préfixe, code article,
 * valeur (integer_digits + decimal_digits chiffres), chiffre de contrôle. weight : poids en kg ; price : prix TTC en DH.
 */
export interface BarcodeRule { prefix: string; type: 'weight' | 'price'; integer_digits: number; decimal_digits: number }

/** image_url (0.27) : photo de la catégorie, grande tuile de la caisse ; absente : pictogramme deviné du nom. */
export interface Category { id: string; name: string; name_ar: string | null; image_url?: string | null }
export interface Brand { id: string; name: string }

/** Fiche proposée pour un code inconnu (Open Food Facts, via BreakLine) : tout est facultatif sauf le nom. */
export interface BarcodeSuggestion {
  name: string; image_url: string | null; category_hint: string | null; brand: string | null; quantity: string | null;
}

/**
 * GET /api/products/lookup : ce que le serveur sait d'un code absent du catalogue de la caisse. item : l'article existe
 * (catalogue de la caisse en retard) ; breakline_item : article BreakLine qui arrive à la prochaine synchro ;
 * suggestion : fiche proposée pour le créer ; breakline_enabled : le serveur est relié à BreakLine.
 */
export interface BarcodeLookup {
  code: string;
  item: Product | null;
  breakline_item: { name: string; price: string } | null;
  suggestion: BarcodeSuggestion | null;
  breakline_enabled: boolean;
}

export interface Product {
  id: string;
  code: string;
  barcode: string | null;
  name: string;
  name_ar: string | null;
  category_id: string | null;
  brand_id: string | null;
  price_ttc: number; // prix d'un kg pour un article au poids
  tva_rate: number;
  unit: Unit;
  image_url: string | null;
  stock: number;
  stock_alert: number;
  expiry_date: string | null;
  active: boolean;
  updated_at: string;
  /** false : stock non suivi (pain du jour, fait sur place), jamais en rupture. Absent d'un serveur plus ancien : suivi. */
  stock_tracked?: boolean;
  /** Contrat 0.15 : tickets des 30 derniers jours contenant l'article (tri de la grille). Absent d'un serveur plus ancien. */
  sales_30d?: number;
  /** Contrat 0.17 : promotion (prix promo en centimes, début et fin ISO, vides : sans limite). Absente d'un serveur plus ancien. */
  promo_price?: number | null;
  promo_start?: string | null;
  promo_end?: string | null;
  /** Contrat 0.23 : épinglé en tête de la grille dans ce magasin, depuis cette date ; null : non épinglé. */
  pinned_at?: string | null;
  /** Contrat 0.37 : épuisé pour l'instant dans ce magasin (pain), jusqu'à cette heure ; null : disponible. */
  sold_out_until?: string | null;
}

// matricule : identifiant universitaire du client (chiffres seulement).
/** balance (contrat 0.8, §4) : reste dû d'après l'API, en centimes ; absent d'une API d'avant 0.8 et hors ligne. */
/** discount_percent (contrat 0.9) : client spécial, remise en % sur tous ses tickets, fixée par un responsable ; null sinon. */
export interface Customer {
  id: string; name: string; phone: string | null; matricule: string | null; balance?: number; discount_percent?: number | null;
}

export interface CartLine {
  product_id: string;
  name: string;
  unit: Unit;
  quantity: number; // en kg pour un article au poids
  unit_price_ttc: number;
  discount: number;
  tva_rate: number;
  stock: number;
  /** Le caissier a confirmé vendre des pièces réservées par des précommandes BreakLine (contrat 0.14). */
  sold_reserved?: boolean;
  /** Vendu au prix promo (contrat 0.17) : le prix normal de l'article, imprimé « au lieu de » sur le ticket. */
  regular_price?: number;
}

export type PaymentMethod = 'cash' | 'card' | 'mobile' | 'qr' | 'credit';
export interface Payment { method: PaymentMethod; amount: number }

export interface SaleLine extends Omit<CartLine, 'stock' | 'unit'> {
  /** UUID v4 de la ligne (contrat 0.5). Absent des ventes plus anciennes : leurs lignes se repèrent par leur position. */
  id?: string;
  /** Unité de l'article au moment de la vente (contrat 0.7). Absente des ventes plus anciennes. */
  unit?: Unit;
  /** Vendue au-delà du stock connu de la caisse (contrat 0.11) : le back-office la signale à régulariser. */
  sold_without_stock?: boolean;
  /** Pièces réservées en ligne vendues au comptoir après confirmation du caissier (contrat 0.14). */
  sold_reserved?: boolean;
  total_ht: number;
  total_tva: number;
  total_ttc: number;
}

export interface Sale {
  id: string;
  number: string;
  store_id: string;
  register_id: string;
  session_id: string; // session de caisse ouverte au moment de la vente (§9)
  cashier_id: string;
  /** Responsable qui a autorisé une remise au-delà du plafond (§11). Absent des ventes d'avant le contrat 0.6. */
  approved_by?: string | null;
  customer_id: string | null;
  created_at: string;
  lines: SaleLine[];
  other_charges: number;
  global_discount: number;
  totals: { ht: number; tva: number; ttc: number };
  payments: Payment[];
  /** Arrondi des espèces (0.26) : payé − TTC (négatif : en faveur du client). Absent : 0. */
  rounding?: number;
  amount_received: number;
  change_given: number;
  send_sms: boolean;
  status: 'completed' | 'cancelled';
  /** Retrait d'une précommande BreakLine encaissé par cette vente : son stock était déjà réservé chez BreakLine. */
  breakline_order?: PickupOrderRef | null;
}

/** Ce que la vente garde d'une précommande retirée : le code et les lignes commandées (prix payé par le client). */
export interface PickupOrderRef {
  code: string;
  lines: { product_id: string; quantity: number; unit_price_ttc: number }[];
  /** Frais de livraison encaissés avec le retrait (contrat 0.14). */
  delivery_fee_ttc?: number;
}

/** Précommande BreakLine à retirer, telle que le serveur la renvoie (GET /breakline/orders/:code). */
export interface BreaklineOrder {
  code: string;
  status: 'pending' | 'confirmed' | 'ready' | 'cancelled';
  customer: string | null;
  slot: { date: string; start: string; end: string } | null;
  total_ttc: number | null;
  warning: string | null;
  /** Livraison en chambre (contrat 0.12) : frais en centimes, ajoutés aux frais supplémentaires du ticket. 0 : retrait. */
  delivery_fee_ttc?: number;
  lines: { product: Product; quantity: number; unit_price_ttc: number }[];
}

/** Commande BreakLine à retirer, dans la liste du bouton « Commandes » (contrat 0.30). */
export interface BreaklineOrderSummary {
  code: string;
  status: 'pending' | 'confirmed' | 'ready';
  customer: string;
  phone: string;
  slot: { date: string; start: string | null; end: string | null } | null;
  fulfillment: 'pickup' | 'delivery';
  total: number | null;
  items: number | null;
}

/** Retrait en cours dans le panier. */
export interface CartPickup extends PickupOrderRef {
  customer: string | null;
  slot: BreaklineOrder['slot'];
  warning: string | null;
  delivery_fee_ttc?: number;
}

// Session de caisse (§9) : ouverte avec un fond de caisse, clôturée en comptant chaque moyen de paiement.

/** Ce que la caisse envoie à l'ouverture (POST /api/cash-sessions). */
export interface CashSessionOpening {
  id: string;
  store_id: string;
  register_id: string;
  opened_by: string;
  opened_at: string;
  opening_cash: number;
  opening_note: string | null;
}

/** Moyens de paiement comptés à la clôture : le crédit n'est pas de l'argent reçu. */
export type CountedMethod = Exclude<PaymentMethod, 'credit'>;

/** Attendu, compté et écart d'un moyen de paiement. difference = compté − attendu : négatif = il manque de l'argent. */
export interface MethodCount { method: CountedMethod; expected: number; counted: number; difference: number }

/** Une ligne du comptage des espèces : valeur du billet ou de la pièce (centimes) et nombre compté. */
export interface CashCountLine { value: number; quantity: number }

/** Ce que la caisse envoie à la clôture (POST /api/cash-sessions/{id}/close). */
export interface CashSessionClosing {
  closed_by: string;
  /** Responsable qui a autorisé la clôture d'un caissier au-delà du seuil (§11). Absent avant le contrat 0.6. */
  approved_by?: string | null;
  closed_at: string;
  counts: MethodCount[]; // cash, card, mobile, qr : une fois chacun (qr absent des clôtures faites avant le paiement QR)
  cash_count: CashCountLine[] | null; // null : total des espèces saisi directement
  closing_note: string | null;
}

/** Objet session renvoyé par l'API (GET /api/cash-sessions/current) : champs de clôture à null tant qu'elle est ouverte. */
export interface CashSession extends CashSessionOpening {
  status: 'open' | 'closed';
  closed_by: string | null;
  closed_at: string | null;
  counts: MethodCount[] | null;
  cash_count: CashCountLine[] | null;
  closing_note: string | null;
  /** Contrat 0.15 : date de la libération par le poste qui la tenait (déconnexion), null s'il la tient encore. */
  released_at?: string | null;
}

export type CashMovementType = 'in' | 'out';

/** Entrée ou sortie d'espèces hors vente (POST /api/cash-movements). */
export interface CashMovement {
  id: string;
  session_id: string;
  type: CashMovementType;
  amount: number;
  reason: string;
  created_by: string;
  /** Responsable qui a autorisé la sortie d'un caissier (§11). Absent des mouvements d'avant le contrat 0.6. */
  approved_by?: string | null;
  created_at: string;
}

// Retours et remboursements (§10) : un document à part, la vente d'origine n'est pas modifiée.

export type RefundReason = 'defective' | 'cashier_error' | 'changed_mind' | 'other';

/** Une ligne retournée : la ligne d'origine (position et id), la quantité et le montant rendu (§7). */
export interface RefundLine {
  original_line_id: string | null; // null pour une vente d'avant le contrat 0.5
  line_index: number;
  product_id: string;
  name: string;
  unit?: Unit; // celle de la ligne d'origine ; absente si elle n'en a pas (vente d'avant le contrat 0.7)
  quantity: number;
  unit_price_ttc: number;
  tva_rate: number;
  total_ht: number;
  total_tva: number;
  total_ttc: number;
}

/** Ce que la caisse envoie (POST /api/refunds). */
export interface Refund {
  id: string;
  number: string;
  store_id: string;
  register_id: string;
  session_id: string;
  original_sale_id: string;
  cashier_id: string;
  /** Responsable qui a autorisé le retour d'un caissier (§11). Absent des retours d'avant le contrat 0.6. */
  approved_by?: string | null;
  customer_id: string | null;
  created_at: string;
  reason: RefundReason;
  reason_text: string | null;
  lines: RefundLine[];
  totals: { ht: number; tva: number; ttc: number };
  payments: Payment[];
  /** Arrondi des espèces rendues (0.26) : remboursé − TTC. Absent : 0. */
  rounding?: number;
}

/** Réponse de GET /api/sales/by-number/{number} (§5). */
/** Règlement d'une dette encaissé à la caisse (POST /api/customer-payments, contrat 0.8, §4). */
export interface CustomerPayment {
  id: string; // UUID v4 généré par la caisse
  store_id: string;
  register_id: string;
  session_id: string;
  customer_id: string;
  method: CountedMethod;
  amount: number; // centimes, > 0
  note: string | null;
  created_by: string;
  approved_by?: string | null; // 0.19 : responsable qui a autorisé (permission customer.payment « avec accord »)
  created_at: string;
}

export interface SaleLookup {
  sale: Sale;
  customer: { id: string; name: string } | null;
  refunds: Refund[];
}

/** Ligne d'un arrivage enregistré (contrat 0.14). */
export interface ReceptionLineSaved {
  line: number;
  product_id: string;
  code: string;
  name: string;
  unit: Unit;
  quantity: number;
}

/** Arrivage saisi à la caisse (contrat 0.14) : à rattacher par un responsable à la facture du fournisseur. */
export interface Reception {
  id: string;
  number: string;
  store_id: string;
  supplier_name: string | null;
  note: string | null;
  created_by_name: string;
  created_at: string;
  status: 'open' | 'linked' | 'closed';
  lines_count: number;
  lines?: ReceptionLineSaved[];
}

/** Réponse de POST /api/products (0.9) ; `reception` (0.19) : l'arrivage du stock de départ, s'il y en a un. */
export type CreatedProduct = Product & { reception?: { id: string; number: string } };
