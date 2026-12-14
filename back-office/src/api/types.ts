// Formes renvoyées par l'API (contrat §2 à §12). Montants en centimes.

export type Role = 'admin' | 'manager' | 'cashier'
export type Unit = 'unit' | 'kg'
export type Method = 'cash' | 'card' | 'mobile' | 'qr' | 'credit'

export interface User { id: string; name: string; role: Role; username?: string }

export interface Register { id: string; name: string; active: boolean }
export interface BarcodeRule { prefix: string; type: 'weight' | 'price'; integer_digits: number; decimal_digits: number }
/** Fonctionnalités qu'on allume ou éteint par magasin (page « Fonctionnalités », contrat 0.36). */
export type FeatureKey = 'breakline' | 'credit' | 'qr' | 'charges' | 'reception' | 'loss' | 'count'

export interface Store {
  id: string; name: string; address: string; ice: string; active: boolean
  closing_difference_threshold: number; cashier_max_discount_percent: number | null; cashier_max_discount: number | null
  /** Vente d'un article hors stock autorisée à la caisse (contrat 0.11). */
  allow_out_of_stock: boolean
  /** Impression automatique du ticket (contrat 0.25). */
  printing?: Printing
  /** Arrondi des espèces (contrat 0.26). */
  rounding?: Rounding
  /** Compte dont les épingles s'affichent aux caissiers qui n'ont rien choisi (contrat 0.34). */
  pins_model?: { user_id: string; name: string | null } | null
  /** Fonctionnalités allumées ou éteintes (contrat 0.36) ; absente : allumée. */
  features?: Partial<Record<FeatureKey, boolean>>
  /** Pain « épuisé » à la caisse : minutes avant son retour automatique (contrat 0.37) ; absente : 20. */
  sold_out_minutes?: number
  registers: Register[]; barcode_rules?: BarcodeRule[]
}

/** Ligne vendue au-delà du stock, à régulariser (GET /api/admin/out-of-stock, contrat 0.11). Quantités en kg ou pièces. */
export interface OutOfStockRow {
  id: string; sale_id: string; sale_number: string; line_index: number; product_id: string; code: string; name: string; unit: Unit
  store_id: string; store_name: string; quantity: number; stock_after: number | null; stock_now: number; flagged_by_pos: boolean
  cashier_id: string; cashier_name: string; created_at: string; resolved_at: string | null; resolved_by_name: string | null
  resolved_note: string | null
}
export interface OutOfStockList { total: number; rows: OutOfStockRow[] }
/** Ticket imprimé tout seul : à partir de threshold (centimes), toujours ou jamais ; documents : preuves toujours. */
export interface Printing { mode: 'threshold' | 'always' | 'never'; threshold: number; documents: boolean }
/** Arrondi des espèces : pas en centimes (0 : aucun), égalité en faveur du client ou du magasin. */
export interface Rounding { step: number; tie: 'customer' | 'store' }
export interface Settings { tva_rates: number[]; timezone: string }
/** Niveau d'une permission (contrat 0.18) : refusé, avec l'accord d'un responsable, permis, permis « à vérifier ». */
export type PermissionLevel = 'deny' | 'approval' | 'allow' | 'allow_review'
export type LimitKey = 'max_percent' | 'max_quantity' | 'max_amount'
export interface Grant { level: PermissionLevel; limits: Partial<Record<LimitKey, number>> }
/** Code (« stock.adjust »…) → niveau et limites. */
export type Permissions = Record<string, Grant>
/** pos (0.19) : où la permission agit à la caisse, même texte que la fenêtre « Mes droits » ; null : rien à la caisse. */
export interface PermissionInfo { code: string; label: string; domain: string; limits: LimitKey[]; delegable: boolean; pos?: string | null }
export interface PermissionCatalog { levels: PermissionLevel[]; domains: Record<string, string>; permissions: PermissionInfo[] }
export interface RoleInfo { id: string; name: string; system: boolean; permissions: Permissions }
export interface UserException { code: string; store_id: string | null; level: PermissionLevel; limits: Grant['limits'] }
export interface UserPermissions {
  user_id: string; role_id: string; exceptions: UserException[]; permissions: Permissions; store_overrides: Record<string, Permissions>
}

/** permissions (0.18) : absentes d'une API plus ancienne (les règles par rôle s'appliquent alors). */
export interface Me { user: User; stores: Store[]; settings: Settings; permissions?: Permissions }

export interface Product {
  id: string; code: string; barcode: string | null; name: string; name_ar: string | null
  category_id: string | null; category_name: string | null; brand_id: string | null; brand_name: string | null
  price_ttc: number; cost_price: number | null; tva_rate: number; unit: Unit; image_url: string | null
  stock_alert: number; expiry_date: string | null; active: boolean; updated_at: string
  /** false : stock non suivi (pain du jour), jamais en rupture ni décompté. */
  stock_tracked: boolean
  stock_by_store: Record<string, number>; stock_total: number
  /** BreakLine : 'breakline' (venu de BreakLine), 'linked' (créé au POS et relié), null (caisse seulement). */
  source?: 'breakline' | 'linked' | null; breakline_id?: string | null
  /** Promotion (contrat 0.17) : prix promo en centimes, début et fin ISO (vides : sans limite). Partagée avec BreakLine. */
  promo_price?: number | null; promo_start?: string | null; promo_end?: string | null
}

/** GET /admin/breakline/status : enabled false quand le serveur n'est pas relié à BreakLine (pas de BREAKLINE_URL). */
export interface BreaklineStatus {
  enabled: boolean; auth?: 'api_key' | 'account'; pending?: number; dropped?: number; products_pending?: number
  products_dropped?: number; problem?: string | null; last_sync_at?: string | null
}
export interface BreaklineDropped {
  products: { product_id: string; code: string | null; name: string | null; last_error: string | null; created_at: string }[]
  movements: { key: string; item_id: string; name: string | null; delta: number; kind: string; last_error: string | null; created_at: string }[]
}
/** image_url (0.27) : photo de la catégorie, montrée en grande tuile à la caisse (catégories seulement). */
export interface Category { id: string; name: string; name_ar?: string | null; product_count: number; image_url?: string | null }

export type MoveKind = 'sale' | 'refund' | 'cancel' | 'receipt' | 'adjustment' | 'inventory'
export interface StockMove {
  id: string; product_id: string; code: string; name: string; unit: Unit; store_id: string; store_name: string
  delta: number; kind: MoveKind; ref_id: string | null; note: string | null; user_name: string | null; created_at: string
}

export interface SaleLine {
  id?: string; product_id: string; name: string; quantity: number; unit?: Unit; unit_price_ttc: number; discount: number
  tva_rate: number; total_ht: number; total_tva: number; total_ttc: number
}
export interface Payment { method: Method; amount: number }
export interface SaleDoc {
  id: string; number: string; store_id: string; register_id: string; session_id: string; cashier_id: string
  approved_by?: string | null; customer_id: string | null; created_at: string; lines: SaleLine[]; other_charges: number
  global_discount: number; totals: { ht: number; tva: number; ttc: number }; payments: Payment[]; amount_received: number
  change_given: number; status: 'completed' | 'cancelled'
}
export interface RefundDoc {
  id: string; number: string; created_at: string; reason: string; reason_text: string | null
  lines: { line_index: number; name: string; quantity: number; unit?: Unit; total_ttc: number }[]
  totals: { ht: number; tva: number; ttc: number }; payments: Payment[]
}
export interface Warnings { price: boolean; approval: boolean; session_closed: boolean }
export interface SaleRow {
  id: string; number: string; created_at: string; store_id: string; store_name: string | null; register_name: string | null
  session_id: string; cashier_name: string | null; customer_id: string | null; customer_name: string | null
  status: 'completed' | 'cancelled'; items: number; total_ttc: number; paid: number; due: number; refunded_ttc: number
  methods: Method[]; warnings: Warnings
}
export interface SaleList { total: number; sums: { ttc: number; paid: number; due: number }; rows: SaleRow[] }
export interface SaleDetail {
  sale: SaleDoc; store: { id: string; name: string; address: string; ice: string } | null; register: { id: string; name: string } | null
  customer: { id: string; name: string; phone: string | null; matricule: string | null } | null
  cashier_name: string | null; approved_by_name: string | null; cancelled_at: string | null; cancelled_by_name: string | null
  received_at: string; warnings: Warnings; refunds: RefundDoc[]
}
export interface RefundRow {
  id: string; number: string; created_at: string; store_name: string | null; sale_id: string; sale_number: string
  customer_name: string | null; cashier_name: string | null; reason: string; reason_text: string | null; total_ttc: number
  payments: Payment[]; approval_warning: boolean
}

export interface Count { method: 'cash' | 'card' | 'mobile' | 'qr'; expected: number; counted: number; difference: number }
export interface Session {
  id: string; store_id: string; register_id: string; status: 'open' | 'closed'; opened_by: string; opened_at: string
  opening_cash: number; opening_note: string | null; closed_by: string | null; closed_at: string | null
  counts: Count[] | null; closing_note: string | null; store_name: string | null; register_name: string | null
  opened_by_name: string | null; closed_by_name: string | null; forced: boolean; expected_mismatch: boolean
  approval_warning: boolean; api_expected: Record<'cash' | 'card' | 'mobile' | 'qr', number> | null; difference: number | null
}
export interface CashMovement {
  id: string; type: 'in' | 'out'; amount: number; reason: string; created_by_name: string | null; created_at: string
  session_closed: boolean; approval_warning: boolean
}
export interface SessionDetail extends Session {
  movements: CashMovement[]; sales: { count: number; ttc: number; cancelled: number }; refunds: { count: number; ttc: number }
}

export interface Customer {
  id: string; name: string; phone: string | null; matricule: string | null; created_at: string
  discount_percent: number | null // client spécial : remise en % sur tous ses tickets
  balance: number; sales_count: number; sales_ttc: number; last_sale_at: string | null
}
export interface CustomerPayment {
  id: string; method: 'cash' | 'card' | 'mobile' | 'qr'; amount: number; note: string | null; user_name: string | null
  store_name: string | null; created_at: string
}
export interface CustomerDetail {
  customer: Omit<Customer, 'balance' | 'sales_count' | 'sales_ttc' | 'last_sale_at'>; balance: number; sales: SaleRow[]
  refunds: { id: string; number: string; created_at: string; total_ttc: number; credit: number }[]; payments: CustomerPayment[]
}

export interface AdminUser {
  id: string; username: string; name: string; role: Role; active: boolean; has_pin: boolean; store_ids: string[]; created_at: string
  /** Demande de compte faite depuis l'écran de connexion, pas encore approuvée (0.13). */
  pending: boolean
}

export interface Summary {
  sales_count: number; sales_ttc: number; sales_ht: number; sales_tva: number; refunds_count: number; refunds_ttc: number
  net_ttc: number; net_ht: number; net_tva: number; average_basket: number; cancelled_count: number; cancelled_ttc: number
  discounts: number; credit_given: number; margin: number | null
}
export interface Report {
  summary: Summary
  by_day: { day: string; sales_count: number; sales_ttc: number; refunds_ttc: number }[]
  by_hour: { hour: number; sales_count: number; sales_ttc: number }[]
  by_method: { method: Method; sales: number; refunds: number; net: number }[]
  by_product: { product_id: string; code: string; name: string; category_id: string | null; unit: Unit; quantity: number; ttc: number; cost: number; margin: number }[]
  /** Pièces et kg comptés à part, jamais additionnés (0.11). */
  by_category: { category_id: string | null; name: string; quantity_unit: number; quantity_kg: number; ttc: number }[]
  by_cashier: { user_id: string; name: string; sales_count: number; sales_ttc: number }[]
  by_store: { store_id: string; name: string; sales_count: number; sales_ttc: number; refunds_ttc: number }[]
  vat: { rate: number; ht: number; tva: number; ttc: number }[]
}
/** Ventes par article (GET /api/admin/reports/products, contrat 0.11). Quantités nettes des retours. */
export interface ProductSalesTotals { ttc: number; quantity_unit: number; quantity_kg: number; tickets: number; products: number }
export interface ProductSalesRow {
  product_id: string; code: string; name: string; category_id: string | null; category_name: string | null; unit: Unit
  quantity: number; sold_quantity: number; refunded_quantity: number; ttc: number; tickets: number
  /** Part du CA de la période, pour mille. */
  share: number
  previous_quantity: number; previous_ttc: number
}
export interface ProductSales {
  period: { from: string; to: string }
  previous: { from: string; to: string; totals: ProductSalesTotals }
  totals: ProductSalesTotals
  rows: ProductSalesRow[]
  /** Série par jour local de l'article choisi (product_id), sinon null. */
  daily: { day: string; quantity: number; ttc: number }[] | null
}
export interface StockAlert {
  product_id: string; code: string; name: string; unit: Unit; stock_alert: number; store_id: string; store_name: string; stock: number
}
/** Compteurs du menu (contrat 0.28) : ce qui attend une action, sans période. */
export interface Counters {
  review: number; stock_alerts: number; out_of_stock: number; receptions_open: number; permission_requests: number; account_requests: number
}

export interface Dashboard {
  period: { from: string; to: string }; report: Report; previous: { from: string; to: string; summary: Summary }
  stock_alerts: { count: number; items: StockAlert[] }
  /** Photos des meilleurs articles et du stock bas, par id d'article. */
  images?: Record<string, string>
  open_sessions: (Session & { expected: Record<'cash' | 'card' | 'mobile' | 'qr', number> })[]
  warnings: { price: number; approval: number; session_closed: number; expected_mismatch: number; out_of_stock?: number; receptions_open?: number; reserved_sold?: number; review?: number; permission_requests?: number }
  customers_due: { count: number; total: number; top: Customer[] }
  /** Dernier contrôle de concordance POS ↔ BreakLine (contrat 0.14) ; null : jamais lancé. */
  breakline_check?: BreaklineCheck | null
  overview: Overview
}

export const METHOD_LABELS: Record<Method, string> = { cash: 'Espèces', card: 'Carte', mobile: 'Mobile', qr: 'QR code', credit: 'Crédit' }
export const ROLE_LABELS: Record<Role, string> = { admin: 'Administrateur', manager: 'Responsable', cashier: 'Caissier' }
export const REASON_LABELS: Record<string, string> = {
  defective: 'Défectueux', cashier_error: 'Erreur de caisse', changed_mind: 'Changement d’avis', other: 'Autre',
}
export const MOVE_LABELS: Record<MoveKind, string> = {
  sale: 'Vente', refund: 'Retour', cancel: 'Annulation', receipt: 'Réception', adjustment: 'Ajustement', inventory: 'Inventaire',
}

// --- Achats et dépenses (contrat §12 proposé) ---------------------------------------------------------------------

export type PayMethod = 'cash' | 'card' | 'transfer' | 'cheque'
export const PAY_METHOD_LABELS: Record<PayMethod, string> = { cash: 'Espèces', card: 'Carte', transfer: 'Virement', cheque: 'Chèque' }

export type ExpenseCategory = 'rent' | 'electricity' | 'water' | 'salaries' | 'transport' | 'supplies' | 'maintenance' | 'taxes' | 'other'
export const EXPENSE_LABELS: Record<ExpenseCategory, string> = {
  rent: 'Loyer', electricity: 'Électricité', water: 'Eau', salaries: 'Salaires', transport: 'Transport', supplies: 'Fournitures',
  maintenance: 'Entretien', taxes: 'Impôts et taxes', other: 'Autre',
}

export interface Supplier {
  id: string; name: string; phone: string | null; email: string | null; address: string | null; ice: string | null; note: string | null
  active: boolean; created_at: string; updated_at: string
  purchases_count: number; purchases_total: number; paid: number; due: number; last_purchase_on: string | null
}
export interface Purchase {
  id: string; number: string; supplier_id: string; supplier_name: string; store_id: string; store_name: string
  invoice_ref: string | null; invoice_date: string; total: number; paid: number; due: number; note: string | null
  created_by: string; created_by_name: string | null; created_at: string; lines_count: number
}
export interface PurchaseLine { line: number; product_id: string; code: string; name: string; unit: Unit; quantity: number; unit_cost: number; total: number }
export interface SupplierPayment {
  id: string; purchase_id: string; method: PayMethod; amount: number; paid_on: string; note: string | null; user_name: string | null; created_at: string
}
export interface PurchaseDetail {
  purchase: Purchase; lines: PurchaseLine[]; payments: SupplierPayment[]
  /** Arrivages saisis à la caisse rattachés à cette facture (contrat 0.14). */
  receptions?: { id: string; number: string; created_at: string }[]
}

/** Arrivage saisi à la caisse en l'absence du responsable du stock (contrat 0.14) : déjà entré en stock. */
export interface Reception {
  id: string; number: string; store_id: string; store_name: string; supplier_name: string | null; note: string | null
  created_by_name: string; created_at: string; status: 'open' | 'linked' | 'closed'; purchase_id: string | null
  purchase_number: string | null; closed_at: string | null; closed_by_name: string | null; closed_note: string | null
  lines_count: number
  lines: { line: number; product_id: string; code: string; name: string; unit: 'unit' | 'kg'; quantity: number; cost_price: number | null }[]
}
export interface ReceptionList { total: number; rows: Reception[] }
export interface PurchaseList { count: number; total: number; paid: number; due: number; items: Purchase[] }
export interface SupplierDetail { supplier: Supplier; purchases: Purchase[] }

export interface Expense {
  id: string; store_id: string; store_name: string; category: ExpenseCategory; amount: number; method: PayMethod; spent_on: string
  note: string | null; user_name: string | null; created_at: string
}
export interface ExpenseList { total: number; by_category: { category: ExpenseCategory; amount: number; count: number }[]; items: Expense[] }

/** Chiffres du tableau de bord : totaux, journée, effectifs, année mois par mois, dépenses de la période, articles récents. */
export interface Overview {
  today: string
  totals: { purchases_due: number; sales_due: number; sales: number; expenses: number }
  today_totals: { purchases: number; received: number; sales: number; expenses: number }
  counts: { customers: number; suppliers: number; purchases: number; sales: number }
  monthly: { year: number; months: { month: string; sales: number; purchases: number; expenses: number }[] }
  period: { purchases: number; expenses: number; expenses_by_category: { category: ExpenseCategory; amount: number; count: number }[] }
  recent_products: { id: string; code: string; name: string; price_ttc: number; unit: Unit; added_at: string }[]
}

// --- Inventaire (feuille de comptage) ------------------------------------------------------------------------------

export type InventoryStatus = 'open' | 'validated' | 'cancelled'
export interface Inventory {
  id: string; store_id: string; store_name: string; name: string; category_id: string | null; category_name: string | null
  status: InventoryStatus; zero_uncounted: boolean; created_by_name: string | null; created_at: string
  closed_by_name: string | null; closed_at: string | null
  /** Articles comptés, écarts, valeur des écarts au prix d'achat (centimes), écarts sans prix d'achat. */
  counted: number; gaps: number; gap_value: number; missing_cost: number
}
export interface InventoryRow {
  product_id: string; code: string; name: string; name_ar: string | null; unit: Unit; cost_price: number | null
  /** Code-barres (null : article sans code, à associer pendant l'inventaire) ; breakline : article relié à BreakLine. */
  barcode: string | null; breakline: boolean
  category_name: string | null; active: boolean; stock: number
  counted: number | null; expected: number | null; delta: number | null; counted_at: string | null; counted_by_name: string | null
}
export const INVENTORY_STATUS: Record<InventoryStatus, string> = { open: 'En cours', validated: 'Validé', cancelled: 'Annulé' }

/** Rapport du contrôle de concordance POS ↔ BreakLine (nuit ou manuel, contrat 0.14). */
export interface BreaklineCheck {
  at: string; trigger: 'nuit' | 'manuel'; ok: boolean; error?: string
  checked?: number; stock_mismatches?: number; price_gaps?: number; missing_remotely?: number; requeued?: number
  samples?: { code: string; name: string; pos: number; breakline: number }[]
  findings?: { level: string; text: string }[]
}

/** Opération faite avec un droit « permis, à vérifier » (contrat 0.18), contrôlée au back-office. */
export interface ReviewItem {
  id: string; code: string; label: string; store_id: string | null; store_name: string | null; user_id: string; user_name: string
  ref: string | null; summary: string; created_at: string; reviewed_at: string | null; reviewed_by_name: string | null
}
export interface ReviewList { total: number; rows: ReviewItem[] }
/** Droit demandé depuis la caisse (« Laisser … le faire seul à l'avenir », contrat 0.21). */
export interface PermissionRequest {
  id: string; user_id: string; user_name: string; store_id: string; store_name: string | null; code: string; label: string
  status: 'pending' | 'granted' | 'refused'; requested_by: string; requested_by_name: string | null; created_at: string
  decided_by: string | null; decided_by_name: string | null; decided_at: string | null
}

/** Fiche officielle d'un code-barres (GET /admin/products/:id/official) : bases publiques Open Food Facts…, via BreakLine.
 * Rien n'y est appliqué tout seul ; les prix sont relevés par des bénévoles (Open Prices), pour information. */
export interface OfficialSheet {
  name: string; brand: string | null; quantity: string | null; image_url: string | null; category_hint: string | null
  source: string | null; description: string | null; ingredients: string | null; allergens: string[]
  nutriscore: 'a' | 'b' | 'c' | 'd' | 'e' | null; origins: string | null; labels: string[]
}
export interface OfficialPrice { amount_cents: number; currency: string; date: string | null; place: string | null }
/** Retour possible après un « Utiliser » : valeur d'avant gardée par le serveur ; revertible tant qu'elle n'a pas bougé. */
export interface OfficialUse { previous: string | null; previous_label: string | null; applied: string | null; at: string; revertible: boolean }
export type OfficialField = 'name' | 'category' | 'photo'
export type OfficialUses = Partial<Record<OfficialField, OfficialUse>>
export interface OfficialResult {
  code: string | null; lookable: boolean; available: boolean; sheet: OfficialSheet | null; prices: OfficialPrice[]; fetched_at?: string | null
  uses?: OfficialUses
}
