// Donner un droit depuis la caisse (contrat 0.21, POST /api/permission-requests) : sur la fenêtre du PIN, le
// responsable coche « Laisser [Prénom] le faire seul à l'avenir ». Le serveur revérifie le PIN ; le PIN de
// l'administrateur donne le droit tout de suite, celui d'un autre responsable envoie une demande à l'administrateur.
// Fonctions pures : tout est testé.
import { ACTION_CODES, type GuardedAction } from './permissions';
import { caisseRight, rightState, type Rights } from './rights';

/** Droits donnables depuis la fenêtre du PIN, les mêmes que le serveur (server/src/routes/permissionRequests.js). */
export const GRANTABLE_AT_POS = [
  'sale.discount', 'sale.cancel', 'sale.refund', 'sale.delete_held', 'sale.out_of_stock', 'cash.movement', 'cash.close_gap',
  'customer.credit', 'customer.payment', 'stock.inventory', 'stock.loss',
];

export interface PermissionRequestBody {
  id: string;
  store_id: string;
  code: string;
  approver_id: string;
  pin: string;
}

export interface PermissionRequestResult {
  id: string;
  code: string;
  label: string;
  status: 'pending' | 'granted' | 'refused';
  requested_by_name: string | null;
}

/** Prénom affiché sur la case : « Nadia » pour « Nadia Benali ». */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/**
 * Le droit à proposer sur la fenêtre du PIN, ou null. Seulement si l'utilisateur demande le PIN parce que son droit
 * est « avec accord » ou refusé (pas pour une limite de montant dépassée), et en ligne : le serveur revérifie le PIN.
 */
export function grantOffer(rights: Rights, action: GuardedAction, online: boolean): string | null {
  if (!online || rights.role === 'admin' || !rights.permissions) return null;
  const code = ACTION_CODES[action];
  if (!GRANTABLE_AT_POS.includes(code)) return null;
  return rightState(rights, code) === 'pin' ? code : null;
}

/** Ce que la case dit à l'écran, selon le responsable choisi. */
export function grantHint(grantsDirectly: boolean): string {
  return grantsDirectly
    ? 'Le droit est donné tout de suite ; l’administrateur peut le retirer dans Permissions.'
    : 'Une demande part à l’administrateur, qui l’accepte en un clic au back-office.';
}

/** Phrase du bandeau après l'envoi. */
export function grantDoneText(r: PermissionRequestResult, who: string): string {
  const label = caisseRight(r.code)?.label ?? r.label;
  if (r.status === 'granted') return `Droit donné : ${who} n’a plus besoin de PIN pour « ${label} ».`;
  if (r.status === 'refused') return `Demande refusée par l’administrateur : ${label}.`;
  return `Demande envoyée à l’administrateur : ${who} n’aura plus besoin de PIN pour « ${label} » dès qu’elle sera acceptée.`;
}
