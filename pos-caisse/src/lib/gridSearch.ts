// Barre « Rechercher… » au-dessus de la grille d'articles.
//
// Elle cherche dans le nom, le code interne ET le code-barres : un article scanné ou tapé par son code-barres apparaît.
// Une douchette tape le code puis « Entrée » : un code (chiffres seulement) validé ici est traité comme au champ de scan
// du panier (article ajouté, étiquette de balance, code inconnu à créer), et la recherche est vidée.
import type { Product } from '../types';

/** Article affiché pour cette recherche (déjà en minuscules et sans espaces autour). */
export function matchesSearch(p: Pick<Product, 'name' | 'code' | 'barcode'>, q: string): boolean {
  if (!q) return true;
  return p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q) || (p.barcode ?? '').includes(q);
}

/** Texte validé par « Entrée » à envoyer au scan du panier : un code de 4 chiffres ou plus. Sinon null (un nom). */
export function scannedCode(query: string): string | null {
  const t = query.replace(/\s+/g, '');
  return /^\d{4,}$/.test(t) ? t : null;
}
