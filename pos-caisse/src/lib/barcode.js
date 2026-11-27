// Code-barres d'un article : la valeur lue par la douchette (EAN, code maison ou contenu d'un QR code), jamais l'image.
// Mêmes règles que BreakLine (catalog/barcodes.py) : un code accepté ici doit l'être là-bas, et inversement.
// En JavaScript (comme totals.js) : importé tel quel par le serveur et par la caisse.
const PRINTABLE = /^[\x21-\x7E]{3,128}$/; // ASCII imprimable, sans espace
const DIGITS = /^\d+$/;
const GTIN_LENGTHS = [8, 12, 13, 14];

/** Clé de contrôle EAN-8, UPC-A (12), EAN-13, GTIN-14 (modulo 10). */
export function isValidGtin(code) {
  if (typeof code !== 'string' || !DIGITS.test(code) || !GTIN_LENGTHS.includes(code.length)) return false;
  const digits = [...code].map(Number);
  const check = digits.pop();
  const total = digits.reverse().reduce((n, d, i) => n + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (total % 10)) % 10 === check;
}

/**
 * Valeur saisie ou scannée → valeur rangée en base.
 * { ok: true, code: string | null } (null : pas de code) ou { ok: false, error: message pour le caissier }.
 */
export function normalizeBarcode(value) {
  if (value === null || value === undefined) return { ok: true, code: null };
  const code = String(value).replace(/\s+/g, ''); // la douchette ou une saisie peut ajouter des espaces
  if (!code) return { ok: true, code: null };
  if (!PRINTABLE.test(code)) return { ok: false, error: 'Code-barres : 3 à 128 caractères, lettres, chiffres ou ponctuation, sans espace.' };
  if (DIGITS.test(code) && GTIN_LENGTHS.includes(code.length) && !isValidGtin(code)) {
    return { ok: false, error: 'Code-barres mal lu (clé de contrôle fausse) : rescannez l’article.' };
  }
  return { ok: true, code };
}

/**
 * Code à usage interne du magasin (préfixes GS1 02 et 20-29 : étiquettes de la balance, codes maison) ou code qui
 * n'est pas un GTIN : il ne désigne pas un produit du commerce, inutile de le chercher dans une base publique.
 */
export function isStoreInternal(code) {
  if (typeof code !== 'string' || !DIGITS.test(code)) return true;
  if (code.length === 13) return code[0] === '2' || code.startsWith('02');
  if (code.length === 8) return code[0] === '0' || code[0] === '2';
  return code.length !== 12 && code.length !== 14;
}
