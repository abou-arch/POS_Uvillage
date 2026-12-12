// Notification qui disparaît seule : la valeur est effacée après `ms`, recomptées à chaque nouvelle valeur.
import { useEffect, useRef } from 'react';

/** Durées des notifications de la caisse, en millisecondes. */
export const TOAST_MS = { done: 8000, error: 10000, notice: 15000 } as const;

export function useAutoDismiss(value: unknown, clear: () => void, ms: number) {
  const clearRef = useRef(clear);
  useEffect(() => { clearRef.current = clear; });
  useEffect(() => {
    if (!value) return;
    const t = setTimeout(() => clearRef.current(), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
}
