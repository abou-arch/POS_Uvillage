// Commandes BreakLine à retirer (contrat 0.30), relues à chaque synchro et gardées sur la caisse : hors ligne, la
// dernière liste connue reste visible (le retrait lui-même demande la connexion).
import { api } from '../api/client';
import { readOrders } from '../state/breaklineOrders';
import type { BreaklineOrderSummary } from '../types';
import { db } from './db';
import { useLiveQuery } from './useLiveQuery';

const ordersKey = (storeId: string) => `breaklineOrders.${storeId}`;

/** Remplace la liste gardée par celle de l'API. Lève une erreur si l'API ne répond pas (ou droit absent) : l'ancienne reste. */
export async function syncBreaklineOrders(storeId: string): Promise<void> {
  const value = await api.breaklineOrders(storeId);
  await db.meta.put({ key: ordersKey(storeId), value });
}

export function useBreaklineOrders(storeId: string): BreaklineOrderSummary[] {
  return useLiveQuery(
    async () => readOrders((await db.meta.get(ordersKey(storeId)))?.value),
    [storeId],
    [] as BreaklineOrderSummary[],
  ).value;
}
