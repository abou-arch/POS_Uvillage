// Rendu de monnaie en billets et pièces (interface en images) : la caissière voit quoi rendre, sans calcul.
import { DENOMINATIONS } from '../config/cash';

export interface ChangePart { value: number; count: number; kind: 'billet' | 'pièce' }

/**
 * Plus petite pièce rendue : le pas d'arrondi des espèces (0.26) s'il y en a un, sinon ½ DH ; au pas de 0,10 DH ou
 * sans arrondi, les pièces de 20 et 10 centimes servent aussi.
 */
export const smallestCoin = (roundingStep: number) => (roundingStep === 10 || roundingStep === 0 ? 10 : 50);

/**
 * Rendu en billets et pièces, des plus grands aux plus petits (le moins de pièces possible avec la monnaie
 * marocaine). rest : centimes qu'aucune pièce ne permet de rendre (montant pas arrondi), sinon 0.
 */
export function changeBreakdown(amount: number, smallest = 50): { parts: ChangePart[]; rest: number } {
  const parts: ChangePart[] = [];
  let left = Number.isInteger(amount) && amount > 0 ? amount : 0;
  for (const d of DENOMINATIONS) {
    if (d.value < smallest) continue;
    const count = Math.floor(left / d.value);
    if (count > 0) {
      parts.push({ value: d.value, count, kind: d.kind });
      left -= count * d.value;
    }
  }
  return { parts, rest: left };
}

/** Nom lu par les lecteurs d'écran : « billet de 20 DH », « pièce de ½ DH ». */
export const moneyName = (value: number) => (value >= 2000 ? `billet de ${value / 100} DH` : `pièce de ${value === 50 ? '½' : (value / 100).toString().replace('.', ',')} DH`);
