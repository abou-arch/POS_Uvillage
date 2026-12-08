// Réglages du magasin (contrat 0.11, proposé) relus à chaque synchro et gardés sur la caisse : un changement fait au
// back-office arrive sans reconnexion, et la caisse s'en sert hors ligne.
import { api } from '../api/client';
import type { StoreSettings } from '../types';
import { db, storeSettingsKey } from './db';
import { useLiveQuery } from './useLiveQuery';

const isSettings = (v: unknown): v is StoreSettings =>
  typeof v === 'object' && v !== null && typeof (v as StoreSettings).allow_out_of_stock === 'boolean';

/** Remplace les réglages gardés par ceux de l'API. Lève une erreur si l'API ne répond pas : les anciens restent. */
export async function syncStoreSettings(storeId: string): Promise<void> {
  const settings = await api.storeSettings(storeId);
  if (!isSettings(settings)) throw new Error('Réglages du magasin illisibles.');
  await db.meta.put({ key: storeSettingsKey(storeId), value: { allow_out_of_stock: settings.allow_out_of_stock } });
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
