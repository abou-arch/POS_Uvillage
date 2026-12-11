// Contexte des droits visibles (contrat 0.18) : partagé par tous les écrans de la caisse (voir rights.tsx).
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  loadSnapshot, rightsChanges, rightState, saveSnapshot, snapshotOf, type RightChange, type Rights, type RightsContextData, type RightState,
} from '../state/rights';

export interface RightsValue {
  rights: Rights;
  context: RightsContextData;
  discountLimit: string | null; // « 10 % et 50,00 DH » : plafond de remise du magasin
  fresh: ReadonlySet<string>; // droits donnés depuis la dernière visite, pas encore « compris »
  gained: RightChange[];
  lost: RightChange[];
  acknowledge: () => void;
  openMyRights: () => void;
}

// Sans fournisseur (tests, écrans hors caisse) : droits d'un administrateur, aucun repère.
const FALLBACK: RightsValue = {
  rights: { role: 'admin' }, context: {}, discountLimit: null, fresh: new Set(), gained: [], lost: [], acknowledge: () => {}, openMyRights: () => {},
};
export const RightsContext = createContext<RightsValue>(FALLBACK);

export const useRightsValue = () => useContext(RightsContext);

/** État d'un droit à l'écran : seul, contrôlé, PIN, ou retiré ; `fresh` s'il vient d'être donné. */
export function useRight(code: string): { state: RightState; visible: boolean; fresh: boolean } {
  const { rights, context, fresh } = useContext(RightsContext);
  const state = rightState(rights, code, context);
  return { state, visible: state !== 'off', fresh: fresh.has(code) };
}

/**
 * Droits qui ont changé depuis la dernière fois que la personne les a vus sur ce poste, dans ce magasin. La première
 * fois, rien n'est annoncé : la photo du moment sert de point de départ.
 */
export function useRightsNews(userId: string, storeId: string, rights: Rights) {
  const current = useMemo(() => (rights.permissions ? snapshotOf(rights) : null), [rights]);
  const [seen, setSeen] = useState(() => loadSnapshot(userId, storeId));
  const baseline = seen ?? current;
  // Première connexion sur ce poste : les droits du moment deviennent la référence, gardée aussi pour cette session
  // (sinon un droit reçu ensuite ne serait annoncé qu'à la connexion suivante). Mise à jour pendant le rendu, une fois.
  if (current && !seen) setSeen(loadSnapshot(userId, storeId) ?? current);
  useEffect(() => {
    if (current && !loadSnapshot(userId, storeId)) saveSnapshot(userId, storeId, current);
  }, [current, userId, storeId]);
  const changes = useMemo(() => (baseline && current ? rightsChanges(baseline, current) : { gained: [], lost: [] }), [baseline, current]);
  const acknowledge = useCallback(() => {
    if (!current) return;
    saveSnapshot(userId, storeId, current);
    setSeen(current);
  }, [current, userId, storeId]);
  return { ...changes, acknowledge };
}

