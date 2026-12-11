// Barre « Rechercher… » au-dessus de la grille d'articles, et ordre de la grille.
//
// Elle cherche dans le nom, le code interne ET le code-barres : un article scanné ou tapé par son code-barres apparaît.
// Une douchette tape le code puis « Entrée » : un code (chiffres seulement) validé ici est traité comme au champ de scan
// du panier (article ajouté, étiquette de balance, code inconnu à créer), et la recherche est vidée.
import type { Product } from '../types';

/** Texte comparable : sans casse ni accents, espaces réduits (« Crème » = « creme »). */
export const comparable = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

type Searchable = Pick<Product, 'name' | 'code' | 'barcode'>;

/**
 * Pertinence d'un article pour une recherche, dans l'ordre où l'on tape les lettres (« pain ») :
 * 0 nom identique, 1 nom qui commence par « pain » (PAIN NORMAL), 2 un mot du nom qui commence par « pain »
 * (PETIT PAIN), 3 code ou code-barres qui commence par la recherche, 4 la recherche ailleurs dans le nom ou les codes
 * (COPAIN). null : l'article ne correspond pas. Recherche vide : 0 pour tous.
 */
export function searchRank(p: Searchable, query: string): number | null {
  const q = comparable(query);
  if (!q) return 0;
  const name = comparable(p.name);
  const code = p.code.toLowerCase();
  const barcode = p.barcode ?? '';
  if (name === q) return 0;
  if (name.startsWith(q)) return 1;
  if (name.split(/[\s\-'’/(.,]+/).some((w, i) => i > 0 && w.startsWith(q))) return 2;
  if (code.startsWith(q) || barcode.startsWith(q)) return 3;
  if (name.includes(q) || code.includes(q) || barcode.includes(q)) return 4;
  return null;
}

/** Article affiché pour cette recherche. */
export const matchesSearch = (p: Searchable, query: string) => searchRank(p, query) !== null;

type Sortable = Pick<Product, 'name' | 'sales_30d'> & BarcodeInfo & Partial<Pick<Product, 'pinned_at'>>;

/** Ce qui dit si un article se scanne : son code-barres, et au besoin son unité et son code interne. */
type BarcodeInfo = Partial<Pick<Product, 'barcode' | 'unit' | 'code'>>;

/**
 * Les articles les plus vendus d'abord (tickets des 30 derniers jours, contrat 0.15), puis par nom.
 * Un serveur plus ancien n'envoie pas la fréquence : ordre alphabétique.
 */
export function byPopularity(a: Sortable, b: Sortable): number {
  return (b.sales_30d ?? 0) - (a.sales_30d ?? 0) || a.name.localeCompare(b.name, 'fr', { sensitivity: 'base', numeric: true });
}

/**
 * Code interne attribué par le serveur à un article sans code fabricant (EAN-13 « 29… », import du catalogue ou
 * back-office) : rien n'est imprimé sur l'emballage, l'article ne se scanne pas.
 */
export const isInternalBarcode = (barcode: string) => /^29\d{11}$/.test(barcode);

/**
 * Article qui ne se scanne pas, qu'on touche dans la grille : sans code-barres, avec un code interne « 29… » donné par
 * le serveur, avec son code article recopié comme code-barres (IT0083), ou vendu au poids (pain, fruits et légumes,
 * vrac : la balance les pèse au comptoir).
 */
export function hasNoBarcode(p: BarcodeInfo): boolean {
  const code = p.barcode?.trim() ?? '';
  return code === '' || isInternalBarcode(code) || (!!p.code && code === p.code) || p.unit === 'kg';
}

/** Section « Sans code-barres » de la grille, à côté de « Tout » et des catégories. */
export const NO_BARCODE_SECTION = 'sans-code-barres';

/** Article montré dans la section choisie : '' (Tout), « Sans code-barres », ou l'id d'une catégorie. */
export function inSection(p: Pick<Product, 'category_id'> & BarcodeInfo, section: string): boolean {
  if (!section) return true;
  if (section === NO_BARCODE_SECTION) return hasNoBarcode(p);
  return p.category_id === section;
}

/** Sans code-barres d'abord : ce sont les articles qu'on ne peut pas scanner, donc qu'on touche dans la grille. */
const withoutBarcodeFirst = (a: Sortable, b: Sortable) => Number(!hasNoBarcode(a)) - Number(!hasNoBarcode(b));

/**
 * Épinglés d'abord (contrat 0.23), dans l'ordre où on les a épinglés : le responsable choisit ce qui passe en tête.
 */
export function pinnedFirst(a: Partial<Pick<Product, 'pinned_at'>>, b: Partial<Pick<Product, 'pinned_at'>>): number {
  if (a.pinned_at && b.pinned_at) return a.pinned_at < b.pinned_at ? -1 : a.pinned_at > b.pinned_at ? 1 : 0;
  return Number(!a.pinned_at) - Number(!b.pinned_at);
}

/**
 * Grille d'articles filtrée et triée.
 * - Sans recherche : épinglés d'abord, puis sans code-barres (pain, fruits et légumes, vrac…), puis les plus vendus.
 * - Avec recherche : dans l'ordre des lettres tapées (voir searchRank), à pertinence égale les épinglés, puis les plus
 *   vendus, puis par nom.
 */
export function sortForGrid<T extends Searchable & Sortable>(products: T[], query: string): T[] {
  if (!comparable(query)) return [...products].sort((a, b) => pinnedFirst(a, b) || withoutBarcodeFirst(a, b) || byPopularity(a, b));
  return products
    .map((p) => ({ p, rank: searchRank(p, query) }))
    .filter((r): r is { p: T; rank: number } => r.rank !== null)
    .sort((a, b) => a.rank - b.rank || pinnedFirst(a.p, b.p) || byPopularity(a.p, b.p))
    .map((r) => r.p);
}

/** Texte validé par « Entrée » à envoyer au scan du panier : un code de 4 chiffres ou plus. Sinon null (un nom). */
export function scannedCode(query: string): string | null {
  const t = query.replace(/\s+/g, '');
  return /^\d{4,}$/.test(t) ? t : null;
}
