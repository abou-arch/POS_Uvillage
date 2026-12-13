// Réglages du magasin (contrat 0.11) relus à chaque synchro et gardés sur la caisse : un changement fait au
// back-office arrive sans reconnexion, et la caisse s'en sert hors ligne.
import { useMemo } from 'react';
import { api } from '../api/client';
import type { Session, StoreSettings } from '../types';
import type { Rights } from '../state/permissions';
import { loginPermissions } from '../state/session';
import { cleanPermissions } from '../state/grants';
import { cleanPrinting } from '../lib/printing';
import { cleanRounding } from '../lib/roundingRule';
import { cleanFeatures } from '../state/features';
import { db, storeSettingsKey } from './db';
import { useLiveQuery } from './useLiveQuery';

const isSettings = (v: unknown): v is StoreSettings =>
  typeof v === 'object' && v !== null && typeof (v as StoreSettings).allow_out_of_stock === 'boolean';

/** Remplace les réglages gardés par ceux de l'API. Lève une erreur si l'API ne répond pas : les anciens restent. */
export async function syncStoreSettings(storeId: string, prefetched?: unknown): Promise<void> {
  // prefetched : réglages déjà lus au début de la synchro, pas redemandés.
  const settings = prefetched !== undefined ? prefetched : await api.storeSettings(storeId);
  if (!isSettings(settings)) throw new Error('Réglages du magasin illisibles.');
  // Permissions (0.18) : un droit donné au back-office arrive à la caisse sans reconnexion.
  const permissions = cleanPermissions(settings.permissions);
  await db.meta.put({ key: storeSettingsKey(storeId), value: {
    allow_out_of_stock: settings.allow_out_of_stock, printing: cleanPrinting(settings.printing), rounding: cleanRounding(settings.rounding), ...(permissions ? { permissions } : {}),
    features: cleanFeatures(settings.features), // fonctionnalités allumées ou éteintes (0.36)
  } });
}

/** Réglages gardés sur la caisse ; null tant que la première synchro n'a pas eu lieu (la connexion sert alors). */
export function useStoreSettings(storeId: string): StoreSettings | null {
  return useLiveQuery(
    async () => {
      const value = (await db.meta.get(storeSettingsKey(storeId)))?.value;
      return isSettings(value) ? value : null;
    },
    [storeId],
    null as StoreSettings | null,
  ).value;
}

/**
 * Droits de l'utilisateur dans le magasin choisi (contrat 0.18) : permissions relues à chaque synchro, sinon celles de
 * la connexion ; sans permissions (API plus ancienne), les règles du rôle s'appliquent.
 */
export function useRights(session: Session): Rights {
  const settings = useStoreSettings(session.storeId);
  return useMemo(() => ({ role: session.user.role, permissions: cleanPermissions(settings?.permissions) ?? loginPermissions(session) }),
    [session, settings]);
}
