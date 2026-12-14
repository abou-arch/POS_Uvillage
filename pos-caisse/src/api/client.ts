// Client HTTP de la caisse. Seul fichier à modifier pour pointer vers la vraie API (VITE_API_URL).
import type {
  Auth, BarcodeLookup, Brand, BreaklineOrder, BreaklineOrderSummary, CashMovement, CashSession, CashSessionClosing, CashSessionOpening, Category, CountedMethod, CreatedProduct, Customer,
  CustomerPayment, Product, Reception, ReceptionLineSaved, Refund, Sale, SaleLookup, StoreSettings,
} from '../types';
import type { NewProduct } from '../state/newProduct';
import type { ReceptionBody } from '../state/reception';
import type { StockCountBody, StockCountResult } from '../state/stockCount';
import type { StockLossBody, StockLossResult } from '../state/stockLoss';
import type { PermissionRequestBody, PermissionRequestResult } from '../state/grantRight';
import type { RotatingSuggestion } from '../state/rotatingCount';

const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api';
const TIMEOUT_MS = 10_000; // la caisse ne doit pas rester bloquée quand le réseau ne répond plus

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * En production, mot de passe et token ne circulent qu'en HTTPS : sur le Wi-Fi d'un magasin, du HTTP se lit
 * en clair. Seule exception : une API sur le poste lui-même (essais avec la fausse API). Renvoie le problème, ou null.
 * Une adresse commençant par « / » (ex. /api) vise le serveur qui sert la page : elle est jugée avec l'origine de la page.
 */
export function apiUrlProblem(base: string, production: boolean, pageOrigin = globalThis.location?.origin): string | null {
  let url: URL;
  try {
    url = base.startsWith('/') ? new URL(base, pageOrigin ?? 'http://localhost') : new URL(base);
  } catch {
    return `Adresse de l’API invalide (VITE_API_URL = « ${base} »).`;
  }
  if (production && url.protocol !== 'https:' && !LOCAL_HOSTS.includes(url.hostname)) {
    return `Adresse de l’API non sécurisée (${url.origin}) : configurez une adresse en https dans VITE_API_URL.`;
  }
  return null;
}

/** Problème de configuration qui interdit tout appel à l'API (affiché à la place de la caisse). */
/** Réponse de GET/PUT /api/pins (contrat 0.32 à 0.34). */
interface PinsResponse {
  store_id: string;
  product_ids: string[] | null;
  category_ids?: string[] | null;
  defaults?: { product_ids: boolean; category_ids: boolean };
}

export const apiConfigError = apiUrlProblem(BASE, import.meta.env.PROD);

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let token: string | null = null;
export const setToken = (t: string | null) => { token = t; };

// Prévenu quand l'API refuse le token (401) : session expirée, ou fausse API relancée qui a oublié ses tokens.
let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: (() => void) | null) => { onUnauthorized = fn; };

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  // Erreur simple (pas ApiError) : pour la synchro, c'est « pas de réseau », les ventes restent sur la caisse.
  if (apiConfigError) throw new Error(apiConfigError);
  const sentToken = token;
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      ...(sentToken ? { Authorization: `Bearer ${sentToken}` } : {}),
      ...init.headers,
    },
  });
  const body = await res.json().catch(() => null);
  // Un 401 sans token (mauvais identifiants) ou sur un ancien token (reconnexion entre-temps) ne déconnecte pas.
  if (res.status === 401 && sentToken && sentToken === token) onUnauthorized?.();
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'UNKNOWN', body?.error?.message ?? res.statusText);
  return body as T;
}

export const api = {
  /** Santé du serveur, avec son fuseau et son décalage (`clock`) : sans connexion. */
  health: () => request<{ status: string; clock?: unknown }>('/health'),
  login: (username: string, password: string) =>
    request<Auth>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  /** Demande de compte (0.13) : inactif jusqu'à l'accord d'un administrateur. */
  register: (body: { name: string; username: string; password: string }) =>
    request<{ status: 'pending'; message: string }>('/auth/register', { method: 'POST', body: JSON.stringify(body) }),
  /** Mot de passe oublié (0.13) : code de 6 chiffres donné par un responsable. */
  resetPassword: (body: { username: string; code: string; password: string }) =>
    request<{ status: 'ok'; message: string }>('/auth/reset-password', { method: 'POST', body: JSON.stringify(body) }),
  /** Changer son mot de passe (0.13). */
  changePassword: (current_password: string, new_password: string) =>
    request<{ status: 'ok' }>('/auth/password', { method: 'POST', body: JSON.stringify({ current_password, new_password }) }),
  categories: () => request<Category[]>('/categories'),
  brands: () => request<Brand[]>('/brands'),
  products: (storeId: string, updatedSince?: string) =>
    request<Product[]>(`/products?store_id=${encodeURIComponent(storeId)}${updatedSince ? `&updated_since=${encodeURIComponent(updatedSince)}` : ''}`),
  /** Nouvel article créé à la caisse (contrat 0.9) : l'API donne le code IT suivant ; stock 0. */
  createProduct: (p: NewProduct) => request<CreatedProduct>('/products', { method: 'POST', body: JSON.stringify(p) }),
  /** Code scanné absent du catalogue de la caisse : article du serveur, article BreakLine ou fiche proposée. */
  lookupBarcode: (storeId: string, code: string, signal?: AbortSignal) =>
    request<BarcodeLookup>(`/products/lookup?store_id=${encodeURIComponent(storeId)}&barcode=${encodeURIComponent(code)}`, { signal }),
  /** Associe un code scanné à un article qui n'en a pas encore (articles repris de Falcon). */
  setBarcode: (productId: string, storeId: string, barcode: string) =>
    request<Product>(`/products/${encodeURIComponent(productId)}/barcode`, {
      method: 'PUT', body: JSON.stringify({ store_id: storeId, barcode }),
    }),
  /** Épingle ou détache un article en tête de la grille du magasin (contrat 0.23, permission catalog.pin). */
  pinProduct: (productId: string, storeId: string, pinned: boolean) =>
    request<Product>(`/products/${encodeURIComponent(productId)}/pin`, {
      method: 'PUT', body: JSON.stringify({ store_id: storeId, pinned }),
    }),
  /** Article non compté (pain) épuisé pour l'instant, ou de retour (contrat 0.37, tout vendeur connecté). */
  setSoldOut: (productId: string, storeId: string, soldOut: boolean) =>
    request<Product>(`/products/${encodeURIComponent(productId)}/sold-out`, {
      method: 'PUT', body: JSON.stringify({ store_id: storeId, sold_out: soldOut }),
    }),
  /** Épingles personnelles du caissier connecté dans ce magasin (contrat 0.32) ; `product_ids` null : rien choisi. */
  // Catégories épinglées (0.33) : `category_ids`, null tant que rien n'est choisi. Listes du compte modèle (0.34) :
  // `defaults` dit lesquelles en viennent.
  pins: (storeId: string) =>
    request<PinsResponse>(`/pins?store_id=${encodeURIComponent(storeId)}`),
  /** Une liste `undefined` n'est pas envoyée : le serveur la garde telle quelle (0.33). */
  savePins: (storeId: string, productIds: string[] | null | undefined, categoryIds: string[] | null | undefined) =>
    request<PinsResponse>('/pins', {
      method: 'PUT', body: JSON.stringify({ store_id: storeId, product_ids: productIds, category_ids: categoryIds }),
    }),
  /** Précommande BreakLine à retirer (code donné par le client) : ses lignes, prêtes à mettre au panier. */
  breaklineOrder: (storeId: string, code: string) =>
    request<BreaklineOrder>(`/breakline/orders/${encodeURIComponent(code)}?store_id=${encodeURIComponent(storeId)}`),
  /** Commandes BreakLine à retirer (contrat 0.30) : la liste du bouton « Commandes », relue à chaque synchro. */
  breaklineOrders: (storeId: string) =>
    request<{ at: string | null; orders: BreaklineOrderSummary[] }>(`/breakline/orders?store_id=${encodeURIComponent(storeId)}`),
  /** Réglages du magasin relus à chaque synchro (contrat 0.11) : vente hors stock autorisée ou non. */
  storeSettings: (storeId: string) => request<StoreSettings>(`/stores/${encodeURIComponent(storeId)}/settings`),
  /** Pièces réservées par les précommandes BreakLine pas encore retirées (contrat 0.14). */
  reservations: (storeId: string) =>
    request<{ at: string | null; items: { product_id: string; reserved: number }[] }>(
      `/breakline/reservations?store_id=${encodeURIComponent(storeId)}`,
    ),
  /** Arrivages du magasin des dernières 24 h (contrat 0.14) : montrés pour ne pas saisir deux fois une livraison. */
  receptions: (storeId: string) => request<Reception[]>(`/receptions?store_id=${encodeURIComponent(storeId)}`),
  /** Arrivage saisi à la caisse (0.14) : le stock monte tout de suite. Idempotent par id. */
  createReception: (body: ReceptionBody) =>
    request<{ reception: Reception; lines: ReceptionLineSaved[]; status: 'created' | 'duplicate' }>(
      '/receptions', { method: 'POST', body: JSON.stringify(body) },
    ),
  requestPermission: (body: PermissionRequestBody) =>
    request<PermissionRequestResult>('/permission-requests', { method: 'POST', body: JSON.stringify(body) }),
  loseStock: (body: StockLossBody) =>
    request<StockLossResult>('/stock-losses', { method: 'POST', body: JSON.stringify(body) }),
  stockCountSuggestions: (storeId: string) =>
    request<{ items: RotatingSuggestion[] }>(`/stock-counts/suggestions?store_id=${encodeURIComponent(storeId)}`),
  countStock: (body: StockCountBody) =>
    request<StockCountResult>('/stock-counts', { method: 'POST', body: JSON.stringify(body) }),
  customers: (search = '') => request<Customer[]>(`/customers?search=${encodeURIComponent(search)}`),
  createCustomer: (c: Omit<Customer, 'matricule'> & { matricule?: string | null }) =>
    request<Customer>('/customers', { method: 'POST', body: JSON.stringify(c) }),
  createSale: (sale: Sale) =>
    request<{ id: string; status: string; stock_warning: boolean }>('/sales', { method: 'POST', body: JSON.stringify(sale) }),
  syncSales: (sales: Sale[]) =>
    request<{ results: { id: string; status: string }[] }>('/sales/batch', { method: 'POST', body: JSON.stringify({ sales }) }),
  // Annulation d'une vente (§5) ; approved_by : le responsable qui l'a autorisée pour un caissier (§11, contrat 0.8).
  cancelSale: (saleId: string, approvedBy: string | null) =>
    request<{ id: string; status: string }>(`/sales/${encodeURIComponent(saleId)}/cancel`, {
      method: 'POST', body: JSON.stringify({ approved_by: approvedBy }),
    }),
  // Règlement d'une dette (§4, contrat 0.8)
  createCustomerPayment: (payment: CustomerPayment) =>
    request<{ id: string; status: string; balance?: number; session_closed?: boolean; balance_exceeded?: boolean }>(
      '/customer-payments', { method: 'POST', body: JSON.stringify(payment) },
    ),
  // Retours (§5 et §10)
  saleByNumber: (number: string) => request<SaleLookup>(`/sales/by-number/${encodeURIComponent(number)}`),
  createRefund: (refund: Refund) =>
    request<{ id: string; status: string; session_closed?: boolean }>('/refunds', { method: 'POST', body: JSON.stringify(refund) }),
  // Responsables qui autorisent les opérations d'un caissier, avec l'empreinte de leur PIN (§11) : vérifiés par la caisse.
  approvers: (storeId: string) => request<{ approvers: unknown[] }>(`/stores/${encodeURIComponent(storeId)}/approvers`),
  // Règles des codes-barres de la balance (§3, contrat 0.7) : contrôlées par la caisse avant usage.
  barcodeRules: (storeId: string) => request<{ rules: unknown[] }>(`/stores/${encodeURIComponent(storeId)}/barcode-rules`),
  // Sessions de caisse (§9)
  currentCashSession: (registerId: string) =>
    request<{ session: CashSession | null }>(`/cash-sessions/current?register_id=${encodeURIComponent(registerId)}`),
  openCashSession: (opening: CashSessionOpening) =>
    request<{ id: string; status: string }>('/cash-sessions', { method: 'POST', body: JSON.stringify(opening) }),
  addCashMovement: (movement: CashMovement) =>
    request<{ id: string; status: string; session_closed?: boolean }>('/cash-movements', { method: 'POST', body: JSON.stringify(movement) }),
  /** Contrat 0.15 : le poste lâche sa session ouverte à la déconnexion. */
  releaseCashSession: (sessionId: string) =>
    request<{ id: string; status: string; released_at: string }>(`/cash-sessions/${encodeURIComponent(sessionId)}/release`, { method: 'POST' }),
  /** Contrat 0.15 : reprise d'une session libérée, avec les attendus calculés par l'API jusque-là. */
  claimCashSession: (sessionId: string) =>
    request<{ session: CashSession; expected: Record<CountedMethod, number> }>(
      `/cash-sessions/${encodeURIComponent(sessionId)}/claim`, { method: 'POST' },
    ),
  closeCashSession: (sessionId: string, closing: CashSessionClosing) =>
    request<{ id: string; status: string; expected_mismatch?: boolean }>(
      `/cash-sessions/${encodeURIComponent(sessionId)}/close`, { method: 'POST', body: JSON.stringify(closing) },
    ),
};
