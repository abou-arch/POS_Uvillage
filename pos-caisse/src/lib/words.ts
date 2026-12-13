// Chiffres dits en mots pour l'écran de gestion : « ×3 » plutôt que « +200 % », « Manque 20,00 DH » plutôt que « -20,00 ».
import { formatMad } from './totals.js';

export interface Words { tone: 'up' | 'down' | 'same' | 'new'; text: string }

const fr = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });

/** Évolution entre deux périodes ; null quand les deux sont vides. */
export function trendWords(current: number, previous: number): Words | null {
  if (previous <= 0 && current <= 0) return null;
  if (previous <= 0) return { tone: 'new', text: 'Nouveau' };
  if (current <= 0) return { tone: 'down', text: 'Aucun' };
  const ratio = current / previous;
  if (Math.abs(ratio - 1) < 0.03) return { tone: 'same', text: 'Pareil' };
  if (ratio >= 2) return { tone: 'up', text: `×${fr(ratio < 10 ? Math.round(ratio * 10) / 10 : Math.round(ratio))}` };
  if (ratio <= 0.5) return { tone: 'down', text: `${fr(ratio > 0.1 ? Math.round(10 / ratio) / 10 : Math.round(1 / ratio))} fois moins` };
  const pct = Math.round((ratio - 1) * 100);
  return { tone: pct > 0 ? 'up' : 'down', text: `${pct > 0 ? '+' : '−'}${Math.abs(pct)} %` };
}

/** Écart de caisse : « Juste », « Manque 20,00 DH », « En trop 5,00 DH ». */
export function gapWords(value: number): string {
  if (value === 0) return 'Juste';
  return value < 0 ? `Manque ${formatMad(-value)}` : `En trop ${formatMad(value)}`;
}
