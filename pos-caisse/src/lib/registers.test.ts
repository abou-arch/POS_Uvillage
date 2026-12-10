import { describe, expect, it } from 'vitest';
import type { CashSession } from '../types';
import { registerStatuses, releaseNotice } from './registers';

const open = (register_id: string, opened_at: string) => ({ id: `s_${register_id}`, register_id, status: 'open', opened_at }) as CashSession;

describe('occupation des caisses', () => {
  it('libre, occupée par un autre poste (avec la date), ou inconnue hors ligne', async () => {
    const statuses = await registerStatuses(['reg_1', 'reg_2', 'reg_3'], async (id) => {
      if (id === 'reg_2') return open(id, '2026-11-27T00:33:19Z');
      if (id === 'reg_3') throw new Error('réseau');
      return null;
    });
    expect(statuses).toEqual({
      reg_1: { kind: 'free' },
      reg_2: { kind: 'busy', openedAt: '2026-11-27T00:33:19Z' },
      reg_3: { kind: 'unknown' },
    });
  });
  it('la caisse où ce poste a sa propre session ouverte reste accessible, même si le serveur en connaît une autre', async () => {
    const statuses = await registerStatuses(['reg_1', 'reg_2'], async (id) => open(id, '2026-11-25T19:46:48Z'), async (id) => id === 'reg_1');
    expect(statuses).toEqual({ reg_1: { kind: 'free' }, reg_2: { kind: 'busy', openedAt: '2026-11-25T19:46:48Z' } });
  });
  it('aucune caisse : rien à vérifier', async () => {
    expect(await registerStatuses([], async () => { throw new Error('jamais appelé'); })).toEqual({});
  });
  it('session libérée à la déconnexion de son poste (contrat 0.15) : à reprendre, pas occupée', async () => {
    const released = { ...open('reg_1', '2026-12-10T08:00:00Z'), released_at: '2026-12-10T14:00:00Z' };
    expect(await registerStatuses(['reg_1'], async () => released)).toEqual({ reg_1: { kind: 'released', openedAt: '2026-12-10T08:00:00Z' } });
  });
});

describe('déconnexion sans libération (contrat 0.15)', () => {
  it('dit pourquoi la caisse reste réservée à ce poste', () => {
    expect(releaseNotice('pending')).toContain('pas encore reçues');
    expect(releaseNotice('held')).toContain('ventes y sont en attente');
    expect(releaseNotice('offline')).toContain('serveur n’a pas répondu');
  });
});
