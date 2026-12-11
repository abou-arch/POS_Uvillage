// Permissions reçues de l'API (contrat 0.18) : à la connexion, et dans les réglages du magasin relus à chaque synchro.
// Absentes (API plus ancienne) ou abîmées : la caisse garde ses règles d'avant. Fonctions pures, testées.
import { isRecord } from '../lib/storage';
import type { Grant, PermissionLevel, Permissions } from '../types';

const LEVELS: PermissionLevel[] = ['deny', 'approval', 'allow', 'allow_review'];

const isGrant = (v: unknown): v is Grant =>
  isRecord(v) && LEVELS.includes(v.level as PermissionLevel)
  && (v.limits === undefined || (isRecord(v.limits) && Object.values(v.limits).every((n) => Number.isSafeInteger(n) && (n as number) >= 0)));

/** Garde les permissions bien formées ; undefined s'il n'y a rien d'utilisable. */
export function cleanPermissions(v: unknown): Permissions | undefined {
  if (!isRecord(v)) return undefined;
  const entries = Object.entries(v).filter(([, g]) => isGrant(g)).map(([code, g]) => [code, { level: (g as Grant).level, limits: (g as Grant).limits ?? {} }]);
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/** Permis seul : allow, ou allow_review (permis, « à vérifier » au back-office). */
export const allowsAlone = (grant: Grant | undefined) => grant?.level === 'allow' || grant?.level === 'allow_review';

/**
 * Vente au-delà du stock connu : permise à tous si le magasin l'autorise (réglage du magasin, 0.11), sinon à qui a la
 * permission sale.out_of_stock (0.18), donnée par l'administrateur. La ligne est toujours marquée pour le back-office.
 */
export const outOfStockAllowed = (storeAllows: boolean, grant: Grant | undefined) => storeAllows || allowsAlone(grant);
