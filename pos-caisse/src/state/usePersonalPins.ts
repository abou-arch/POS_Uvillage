// Épingles personnelles du caissier (contrat 0.32) : gardées sur le poste, envoyées au serveur dès qu'il répond.
// Un changement fait hors ligne reste marqué « à envoyer » et part au retour du réseau ; sinon, la liste du serveur
// (faite peut-être sur l'autre caisse) remplace celle du poste.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { cleanIds, loadPins, savePins, type PersonalPins } from './pins';

export function usePersonalPins(userId: string, storeId: string, online: boolean) {
  const [pins, setPins] = useState<PersonalPins>(() => loadPins(userId, storeId));
  const current = useRef(pins);
  // Autre caissier ou autre magasin sur ce poste : ses épingles à lui.
  const [owner, setOwner] = useState(`${userId}|${storeId}`);
  if (owner !== `${userId}|${storeId}`) {
    const mine = loadPins(userId, storeId);
    setOwner(`${userId}|${storeId}`);
    setPins(mine);
  }
  useEffect(() => { current.current = pins; }, [pins]);

  const keep = useCallback((next: PersonalPins) => {
    current.current = next;
    setPins(next);
    savePins(userId, storeId, next);
  }, [userId, storeId]);

  const push = useCallback(async (ids: string[]) => {
    try {
      const res = await api.savePins(storeId, ids);
      // Reçu : la liste du serveur (articles désactivés retirés), sauf si le caissier a encore changé entre-temps.
      if (current.current.ids === ids) keep({ ids: cleanIds(res.product_ids) ?? ids, dirty: false });
    } catch {
      // Hors ligne ou serveur injoignable : reste « à envoyer », repart au retour du réseau.
    }
  }, [storeId, keep]);

  useEffect(() => {
    if (!online) return;
    let stale = false;
    const local = current.current; // à jour : l'effet qui le recopie passe avant celui-ci
    if (local.dirty && local.ids) {
      const ids = local.ids;
      void Promise.resolve().then(() => push(ids));
      return;
    }
    api.pins(storeId).then((res) => {
      if (stale || current.current.dirty) return;
      keep({ ids: cleanIds(res.product_ids), dirty: false });
    }).catch(() => {});
    return () => { stale = true; };
  }, [online, userId, storeId, push, keep]);

  /** Nouvelle liste choisie par le caissier : affichée tout de suite, envoyée au serveur. */
  const change = useCallback((ids: string[]) => {
    keep({ ids, dirty: true });
    if (online) void push(ids);
  }, [keep, push, online]);

  return { ids: pins.ids, pending: pins.dirty, change };
}
