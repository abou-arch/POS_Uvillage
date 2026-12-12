// Épingles personnelles du caissier (contrat 0.32, catégories 0.33) : gardées sur le poste, envoyées au serveur dès
// qu'il répond. Un changement fait hors ligne reste marqué « à envoyer » et part au retour du réseau ; sinon, les listes
// du serveur (faites peut-être sur l'autre caisse) remplacent celles du poste. Tant que le caissier n'a rien choisi, le
// serveur donne les listes du compte modèle du magasin (0.34) : elles ne sont pas renvoyées, pour suivre le modèle.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { loadPins, pinsChanged, pinsFromServer, pinsToSend, savePins, type PersonalPins } from './pins';

export function usePersonalPins(userId: string, storeId: string, online: boolean) {
  const [pins, setPins] = useState<PersonalPins>(() => loadPins(userId, storeId));
  const current = useRef(pins);
  // Autre caissier ou autre magasin sur ce poste : ses épingles à lui.
  const [owner, setOwner] = useState(`${userId}|${storeId}`);
  if (owner !== `${userId}|${storeId}`) {
    setOwner(`${userId}|${storeId}`);
    setPins(loadPins(userId, storeId));
  }
  useEffect(() => { current.current = pins; }, [pins]);

  const keep = useCallback((next: PersonalPins) => {
    current.current = next;
    setPins(next);
    savePins(userId, storeId, next);
  }, [userId, storeId]);

  const push = useCallback(async (sent: PersonalPins) => {
    try {
      const { ids, cats } = pinsToSend(sent);
      const res = await api.savePins(storeId, ids, cats);
      // Reçu : les listes du serveur (articles désactivés retirés), sauf si le caissier a encore changé entre-temps.
      if (current.current === sent) {
        keep(pinsFromServer(res));
      }
    } catch {
      // Hors ligne ou serveur injoignable : reste « à envoyer », repart au retour du réseau.
    }
  }, [storeId, keep]);

  useEffect(() => {
    if (!online) return;
    let stale = false;
    const local = current.current; // à jour : l'effet qui le recopie passe avant celui-ci
    if (local.dirty) {
      void Promise.resolve().then(() => push(local));
      return;
    }
    api.pins(storeId).then((res) => {
      if (stale || current.current.dirty) return;
      keep(pinsFromServer(res));
    }).catch(() => {});
    return () => { stale = true; };
  }, [online, userId, storeId, push, keep]);

  /** Nouvelle liste choisie par le caissier (articles, ou catégories) : affichée tout de suite, envoyée au serveur. */
  const update = useCallback((change: Partial<Pick<PersonalPins, 'ids' | 'cats'>>) => {
    const next = pinsChanged(current.current, change);
    keep(next);
    if (online) void push(next);
  }, [keep, push, online]);
  const change = useCallback((ids: string[]) => update({ ids }), [update]);
  const changeCategories = useCallback((cats: string[]) => update({ cats }), [update]);

  return { ids: pins.ids, cats: pins.cats, pending: pins.dirty, change, changeCategories };
}
