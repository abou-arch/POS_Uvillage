// Occupation des caisses au moment du choix : une caisse dont la session a été ouverte sur un AUTRE poste
// ne peut pas être ouverte ici (§9). La session ouverte par ce poste-ci n'occupe rien : on la reprend. Une session libérée
// par la déconnexion de son poste (contrat 0.15) se reprend depuis n'importe quel poste.
import type { CashSession } from '../types';

export type RegisterStatus =
  | { kind: 'free' }
  | { kind: 'busy'; openedAt: string } // session tenue par un autre poste : à clôturer d'abord (back-office)
  | { kind: 'released'; openedAt: string } // session libérée à la déconnexion d'un autre poste : à reprendre (0.15)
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
      if (!session) return [id, { kind: 'free' }];
      return [id, { kind: session.released_at ? 'released' : 'busy', openedAt: session.opened_at }];
    } catch {
      return [id, { kind: 'unknown' }];
    }
  }));
  return Object.fromEntries(entries);
}

/** Pourquoi la déconnexion n'a pas libéré la caisse (contrat 0.15). Voir releaseOpenSession (db/cashSessions.ts). */
export type ReleaseBlock = 'pending' | 'held' | 'offline';

/** Message affiché sur l'écran de connexion quand la caisse reste réservée à ce poste. */
export function releaseNotice(block: ReleaseBlock): string {
  switch (block) {
    case 'pending':
      return 'Vous êtes déconnecté, mais la caisse reste réservée à ce poste : des opérations ne sont pas encore reçues par le '
        + 'serveur. Reconnectez-vous ici quand le réseau revient, puis déconnectez-vous à nouveau pour la libérer.';
    case 'held':
      return 'Vous êtes déconnecté, mais la caisse reste réservée à ce poste : des ventes y sont en attente. Reprenez-les ou '
        + 'supprimez-les, puis déconnectez-vous à nouveau pour libérer la caisse.';
    case 'offline':
      return 'Vous êtes déconnecté, mais le serveur n’a pas répondu : la caisse reste réservée à ce poste. Reconnectez-vous '
        + 'ici quand le réseau revient, puis déconnectez-vous à nouveau pour la libérer.';
  }
}
