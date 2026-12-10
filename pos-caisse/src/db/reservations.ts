// Pièces réservées par les précommandes BreakLine (contrat 0.14), relues à chaque synchro et gardées sur la caisse :
// hors ligne, la dernière photo connue sert encore.
import { api } from '../api/client';
import { readReservations, type Reservations } from '../state/reserved';
import { db } from './db';
import { useLiveQuery } from './useLiveQuery';

export const reservationsKey = (storeId: string) => `reservations.${storeId}`;

/** Remplace la photo gardée par celle de l'API. Lève une erreur si l'API ne répond pas : l'ancienne reste. */
export async function syncReservations(storeId: string): Promise<void> {
  const value = await api.reservations(storeId);
  await db.meta.put({ key: reservationsKey(storeId), value });
}

export function useReservations(storeId: string): Reservations {
  return useLiveQuery(
    async () => readReservations((await db.meta.get(reservationsKey(storeId)))?.value),
    [storeId],
    new Map() as Reservations,
  ).value;
}
