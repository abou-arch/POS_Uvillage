import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { clockMismatch } from '../lib/clock';

const EVERY_MS = 30 * 60_000;

/**
 * Ce poste calcule-t-il l'heure du magasin comme le serveur ? Vérifié à l'ouverture puis toutes les 30 minutes ;
 * hors ligne, rien n'est signalé. true : navigateur à mettre à jour (heures des tickets décalées).
 */
export function useClockCheck(timeZone: string): boolean {
  const [wrong, setWrong] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = () => {
      api.health()
        .then((h) => { if (alive) setWrong(clockMismatch(h?.clock, timeZone) === true); })
        .catch(() => { /* hors ligne : on garde le dernier constat */ });
    };
    check();
    const id = setInterval(check, EVERY_MS);
    return () => { alive = false; clearInterval(id); };
  }, [timeZone]);
  return wrong;
}
