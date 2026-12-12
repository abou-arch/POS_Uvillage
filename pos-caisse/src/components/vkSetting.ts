// Réglage du poste « Clavier à l'écran » (désactivé par défaut) : lu par le clavier, changé dans « Mes droits » ou par
// le bouton « Ne plus afficher » du clavier ; les deux se tiennent à jour sans recharger la page.
import { useSyncExternalStore } from 'react';
import { VK_ENABLED_KEY, vkEnabled, vkEnabledValue } from '../lib/vkeyboard';
import { browserStorage, readText } from '../lib/storage';

const listeners = new Set<() => void>();
let current = vkEnabled(readText(VK_ENABLED_KEY));

export function setKeyboardEnabled(on: boolean): void {
  current = on;
  try { browserStorage()?.setItem(VK_ENABLED_KEY, vkEnabledValue(on)); } catch { /* stockage indisponible : vaut pour la session */ }
  listeners.forEach((l) => l());
}

export function useKeyboardEnabled(): boolean {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => current,
  );
}
