// Fonctionnalités allumées ou éteintes par magasin (contrat 0.36), depuis la page « Fonctionnalités » du back-office.
// Toutes allumées par défaut (comportement d'avant). Éteinte, une fonctionnalité disparaît des écrans de la caisse et
// des menus du back-office ; les permissions restent vérifiées comme avant (ce n'est pas un droit de plus).

export const FEATURES = ['breakline', 'credit', 'qr', 'charges', 'reception', 'loss', 'count'];

/** Fonctionnalités d'un magasin (colonne stores.features, JSON) : celles absentes ou illisibles valent « allumée ». */
export function featuresOf(store) {
  let saved = {};
  try { saved = JSON.parse(store?.features ?? '{}') ?? {}; } catch { saved = {}; }
  return Object.fromEntries(FEATURES.map((k) => [k, saved[k] !== false]));
}

/**
 * Changement demandé ({ credit: false, … }) appliqué aux fonctionnalités enregistrées. null si le corps est illisible :
 * une clé inconnue ou une valeur qui n'est pas un booléen.
 */
export function featuresChange(body, current) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (!keys.length || keys.some((k) => !FEATURES.includes(k) || typeof body[k] !== 'boolean')) return null;
  return { ...current, ...body };
}
