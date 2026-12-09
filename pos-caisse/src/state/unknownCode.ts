// Code scanné absent du catalogue : l'associer à un article existant (articles repris de Falcon, sans code-barres)
// ou créer l'article avec la fiche proposée par le serveur.
import { normalizeBarcode } from '../lib/barcode.js';
import type { Category, Product } from '../types';

/**
 * Le texte du scan ressemble à un code (et pas à un nom tapé, comme « pain ») : 4 caractères au moins, sans espace,
 * au moins un chiffre, et valide (EAN avec la bonne clé, ou QR code / code maison).
 */
export function scannedCode(text: string): string | null {
  const t = text.trim();
  if (t.length < 4 || /\s/.test(t) || !/\d/.test(t)) return null;
  const r = normalizeBarcode(t);
  return r.ok ? r.code : null;
}

/** Comparable : sans casse ni accents, espaces réduits. */
const comparable = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

export const MAX_ATTACH_RESULTS = 20;

/**
 * Articles à qui donner le code scanné : recherche par nom ou code IT…, articles sans code-barres en premier
 * (ce sont eux qu'on cherche au démarrage avec le catalogue Falcon), puis par nom.
 */
export function attachCandidates(products: Product[], query: string): Product[] {
  const q = comparable(query);
  return products
    .filter((p) => p.active && (!q || comparable(p.name).includes(q) || p.code.toLowerCase().includes(q)))
    .sort((a, b) => Number(a.barcode !== null) - Number(b.barcode !== null) || a.name.localeCompare(b.name, 'fr'))
    .slice(0, MAX_ATTACH_RESULTS);
}

/** Il reste des articles sans code-barres : « Associer à un article » passe alors en premier. */
export const hasProductsWithoutBarcode = (products: Product[]) => products.some((p) => p.active && !p.barcode);

/**
 * Catégorie de la caisse qui correspond à l'indication de la fiche proposée (« Pâtes à tartiner », « Boissons »…) :
 * nom identique d'abord, sinon l'un contient l'autre. null : aucune.
 */
export function matchCategory(categories: Category[], hint: string | null | undefined): string | null {
  if (!hint) return null;
  const h = comparable(hint);
  if (!h) return null;
  const named = categories.map((c) => ({ id: c.id, name: comparable(c.name) })).filter((c) => c.name);
  return (named.find((c) => c.name === h) ?? named.find((c) => h.includes(c.name) || c.name.includes(h)))?.id ?? null;
}
