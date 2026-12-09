// Occupation des caisses au moment du choix : une caisse dont la session a été ouverte sur un AUTRE poste
// ne peut pas être ouverte ici (§9). La session ouverte par ce poste-ci n'occupe rien : on la reprend.
import type { CashSession } from '../types';

export type RegisterStatus =
  | { kind: 'free' }
  | { kind: 'busy'; openedAt: string } // session ouverte ailleurs : à clôturer d'abord (back-office)
  | { kind: 'unknown' }; // serveur injoignable : on laisse choisir, l'écran d'ouverture revérifiera

/**
 * Statut de chaque caisse. `check` renvoie la session ouverte sur le serveur que ce poste ne connaît pas
 * (unknownServerSession), ou null ; une erreur (hors ligne) donne « unknown ». `ownOpen` : ce poste a sa propre session
 * ouverte sur la caisse (elle reste toujours accessible).
 */
export async function registerStatuses(
  registerIds: string[],
  check: (registerId: string) => Promise<CashSession | null>,
  ownOpen: (registerId: string) => Promise<boolean> = async () => false,
): Promise<Record<string, RegisterStatus>> {
  const entries = await Promise.all(registerIds.map(async (id): Promise<[string, RegisterStatus]> => {
    try {
      if (await ownOpen(id)) return [id, { kind: 'free' }]; // session de ce poste : on la reprend
      const session = await check(id);
      return [id, session ? { kind: 'busy', openedAt: session.opened_at } : { kind: 'free' }];
    } catch {
      return [id, { kind: 'unknown' }];
    }
  }));
  return Object.fromEntries(entries);
}
