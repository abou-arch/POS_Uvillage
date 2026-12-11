// Nouvel article créé à la caisse (contrat 0.9) : on refuse les saisies aberrantes avant de l'envoyer à l'API.
import { normalizeBarcode } from '../lib/barcode.js';
import { parseMad } from '../lib/money';
import { parseQuantity } from '../lib/buildRefund';
import type { Unit } from '../types';
import { receivedQuantityError } from './reception';

/** quantity (0.19) : quantité reçue tout de suite (stock de départ), vide = l'article arrive plus tard. */
/** untracked (0.24) : stock non suivi (pain du jour, fait sur place) : jamais en rupture, aucun décompte. */
export interface ProductForm { name: string; price: string; barcode: string; categoryId: string; unit: Unit; quantity?: string; untracked?: boolean }
export type ProductErrors = Partial<Record<keyof ProductForm, string>>;

/** Ce que la caisse envoie (POST /api/products) ; le code article (IT…) est donné par l'API. */
export interface NewProduct {
  store_id: string; name: string; price_ttc: number; barcode: string | null; category_id: string | null; unit: Unit; tva_rate: number;
  /** Photo proposée par la recherche du code (Open Food Facts), si le caissier la garde. */
  image_url?: string | null;
  /** Proposé aussi en précommande sur BreakLine (sans effet si le serveur n'est pas relié à BreakLine). */
  is_online?: boolean;
  /** Stock de départ (0.19) : un arrivage « à rattacher », enregistré avec l'article. */
  reception?: { id: string; quantity: number };
  /** false (0.24) : stock non suivi. Absent : suivi. */
  stock_tracked?: boolean;
}

/**
 * Choix faits dans la fenêtre en plus du formulaire : photo proposée, mise en ligne sur BreakLine, et l'arrivage du
 * stock de départ (id généré par la caisse, limite de quantité de la permission stock.reception) si le droit est donné.
 */
export interface ProductExtras { imageUrl?: string | null; online?: boolean; reception?: { id: string; limit: number | null } }

export const MAX_PRODUCT_NAME = 120;
export const MAX_PRICE = 10_000_00; // 10 000 DH : au-delà, c'est une erreur de frappe dans une supérette

/** TVA désactivée dans la boutique (comme dans Falcon POS) : un article créé à la caisse est à 0 %. */
export const NEW_PRODUCT_TVA = 0;

export function buildProduct(
  form: ProductForm, storeId: string, extras: ProductExtras = {},
): { ok: true; product: NewProduct } | { ok: false; errors: ProductErrors } {
  const errors: ProductErrors = {};
  const name = form.name.trim().replace(/\s+/g, ' ');
  if (!name) errors.name = 'Le nom est obligatoire.';
  else if (name.length > MAX_PRODUCT_NAME) errors.name = `${MAX_PRODUCT_NAME} caractères au maximum.`;

  const price = parseMad(form.price);
  if (price === null || price <= 0) errors.price = form.unit === 'kg' ? 'Prix d’un kg invalide (ex. 25,00).' : 'Prix invalide (ex. 12,50).';
  else if (price > MAX_PRICE) errors.price = 'Prix trop élevé : vérifiez la saisie.';

  // Mêmes règles que le serveur et BreakLine : QR code et code maison acceptés, EAN mal lu refusé.
  const scanned = normalizeBarcode(form.barcode);
  if (!scanned.ok) errors.barcode = scanned.error;

  // Stock de départ : seulement si le droit d'arrivage est donné ; mêmes contrôles qu'un arrivage.
  // Stock non suivi : pas de quantité de départ (il n'y a pas de stock à compter).
  const quantityText = form.untracked ? '' : (form.quantity ?? '').trim();
  if (quantityText && extras.reception) {
    const error = receivedQuantityError('Quantité', form.unit, quantityText, extras.reception.limit);
    if (error) errors.quantity = `${error.replace(/^Quantité : /, '')}.`.replace(/^./, (c) => c.toUpperCase());
  }

  if (Object.keys(errors).length > 0 || price === null || !scanned.ok) return { ok: false, errors };
  const product: NewProduct = {
    store_id: storeId, name, price_ttc: price, barcode: scanned.code, category_id: form.categoryId || null, unit: form.unit, tva_rate: NEW_PRODUCT_TVA,
  };
  if (form.untracked) product.stock_tracked = false;
  if (extras.imageUrl) product.image_url = extras.imageUrl;
  // Article au poids compris : il reste commandable en ligne, le prix final est fixé à la pesée (décision du 9/12/2026).
  if (extras.online !== undefined) product.is_online = extras.online;
  if (quantityText && extras.reception) product.reception = { id: extras.reception.id, quantity: parseQuantity(quantityText) as number };
  return { ok: true, product };
}
