// Session de la caisse : connexion, magasin et caisse choisis, conservés dans localStorage pour survivre à un F5.
import { browserStorage, isId, isRecord } from '../lib/storage';
import type { Auth, Grant, Permissions, Register, Session, Store, User } from '../types';
import { cleanPermissions } from './grants';

export const SESSION_KEY = 'pos.session';

/** Magasin proposé d'office : seulement s'il n'y en a qu'un. */
export const initialStore = (stores: Store[]): Store | null => (stores.length === 1 ? stores[0] : null);

/** Caisse prise d'office : seulement si le magasin n'en a qu'une. */
export const onlyRegister = (store: Store): Register | null => (store.registers.length === 1 ? store.registers[0] : null);

/** Pas d'écran de choix s'il n'y a qu'un magasin avec une seule caisse. */
export function autoSelection(stores: Store[]): { storeId: string; registerId: string } | null {
  const store = initialStore(stores);
  const register = store && onlyRegister(store);
  return store && register ? { storeId: store.id, registerId: register.id } : null;
}

export const isSession = (s: Auth | Session): s is Session => 'storeId' in s;

/**
 * Complète la connexion avec le magasin et la caisse demandés s'ils existent,
 * sinon avec le choix automatique. À défaut, il reste à passer par l'écran de choix.
 */
export function selectRegister(auth: Auth, storeId?: string, registerId?: string): Auth | Session {
  const base: Auth = { token: auth.token, user: auth.user, stores: auth.stores };
  const store = auth.stores.find((s) => s.id === storeId);
  const register = store?.registers.find((r) => r.id === registerId);
  const chosen = store && register ? { storeId: store.id, registerId: register.id } : autoSelection(auth.stores);
  return chosen ? { ...base, ...chosen } : base;
}

/** Retour au choix de la caisse (caisse occupée par un autre poste) : on garde la connexion, pas la caisse. */
export const leaveRegister = (session: Session): Auth => ({ token: session.token, user: session.user, stores: session.stores });

/** Le magasin choisi a-t-il d'autres caisses ? Sinon, pas de « Choisir une autre caisse ». */
export const hasOtherRegisters = (session: Session): boolean =>
  (session.stores.find((s) => s.id === session.storeId)?.registers.length ?? 0) > 1;

export function saveSession(session: Auth | Session, storage = browserStorage()) {
  try {
    storage?.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Stockage plein ou bloqué : la session marche quand même, mais ne survivra pas à un F5.
  }
}

/** N'efface que la session : les ventes en attente ou à envoyer ne doivent jamais partir avec la déconnexion. */
export function clearSession(storage = browserStorage()) {
  try {
    storage?.removeItem(SESSION_KEY);
  } catch {
    // Stockage bloqué : rien à effacer.
  }
}

const isUser = (v: unknown): v is User =>
  isRecord(v) && isId(v.id) && typeof v.name === 'string' && ['admin', 'manager', 'cashier'].includes(v.role as string);
const isRegister = (v: unknown): v is Register => isRecord(v) && isId(v.id) && typeof v.name === 'string';
const isThreshold = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
const isPercent = (v: unknown) => v === null || (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100);
const isStore = (v: unknown): v is Store =>
  isRecord(v) && isId(v.id) && typeof v.name === 'string' && isThreshold(v.closing_difference_threshold)
  && isPercent(v.cashier_max_discount_percent) && (v.cashier_max_discount === null || isThreshold(v.cashier_max_discount))
  && (v.allow_out_of_stock === undefined || typeof v.allow_out_of_stock === 'boolean')
  && Array.isArray(v.registers) && v.registers.every(isRegister);
/** Réponse du login (§2) complète et utilisable : vérifiée à la connexion et à chaque relecture. */
export const isAuth = (v: unknown): v is Auth =>
  isRecord(v) && isId(v.token) && isUser(v.user) && Array.isArray(v.stores) && v.stores.every(isStore);

/** Session sauvegardée, vérifiée champ par champ : rien d'utilisable → null (retour au login). */
export function loadSession(storage = browserStorage()): Auth | Session | null {
  let saved: unknown;
  try {
    saved = JSON.parse(storage?.getItem(SESSION_KEY) ?? 'null');
  } catch {
    return null;
  }
  if (!isAuth(saved)) return null;
  const { storeId, registerId } = saved as Partial<Session>;
  return selectRegister(saved, storeId, registerId);
}

/** Noms du magasin et de la caisse choisis (l'identifiant de la caisse si son nom manque). */
export function placeOf(session: Session): { storeName: string; registerName: string } {
  const store = session.stores.find((s) => s.id === session.storeId);
  const register = store?.registers.find((r) => r.id === session.registerId);
  return { storeName: store?.name ?? '', registerName: register?.name ?? session.registerId };
}

/** Écart de clôture autorisé dans le magasin choisi (§2) : au-delà, un caissier ne clôture pas seul. */
export function closingThreshold(session: Session): number {
  return session.stores.find((s) => s.id === session.storeId)?.closing_difference_threshold ?? 0;
}

/** Plafond de remise d'un caissier dans le magasin choisi (§2) ; null = pas de plafond de ce type. */
export function discountLimits(session: Session): { percent: number | null; amount: number | null } {
  const store = session.stores.find((s) => s.id === session.storeId);
  // Magasin introuvable (ne devrait pas arriver) : aucune remise sans autorisation.
  if (!store) return { percent: 0, amount: 0 };
  return { percent: store.cashier_max_discount_percent, amount: store.cashier_max_discount };
}

/**
 * Vente hors stock autorisée dans le magasin choisi, d'après la connexion (§2, contrat 0.11). La caisse
 * préfère la valeur relue à chaque synchro (useStoreSettings) ; celle-ci sert tant qu'il n'y en a pas.
 */
export function loginAllowsOutOfStock(session: Session): boolean {
  return session.stores.find((s) => s.id === session.storeId)?.allow_out_of_stock === true;
}

/**
 * Permission reçue à la connexion pour le magasin choisi (contrat 0.18) : celle propre au magasin, sinon la générale.
 * undefined si l'API ne l'a pas envoyée. La caisse préfère celle relue à chaque synchro (useStoreSettings).
 */
export function loginPermission(session: Session, code: string): Grant | undefined {
  const store = session.stores.find((s) => s.id === session.storeId);
  return cleanPermissions(store?.permission_overrides)?.[code] ?? cleanPermissions(session.permissions)?.[code];
}

/** Permissions reçues à la connexion pour le magasin choisi (celles du magasin passent avant) ; undefined sans API 0.18. */
export function loginPermissions(session: Session): Permissions | undefined {
  const base = cleanPermissions(session.permissions);
  const store = cleanPermissions(session.stores.find((s) => s.id === session.storeId)?.permission_overrides);
  return base || store ? { ...base, ...store } : undefined;
}
