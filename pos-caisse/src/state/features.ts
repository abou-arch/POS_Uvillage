// Fonctionnalités allumées ou éteintes par l'administrateur, magasin par magasin (contrat 0.36, page « Fonctionnalités »
// du back-office). Toutes allumées par défaut et pour un serveur plus ancien : la caisse garde alors ses boutons.

export const FEATURE_KEYS = ['breakline', 'credit', 'qr', 'charges', 'reception', 'loss', 'count'] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
export type Features = Record<FeatureKey, boolean>;

/** Seul `false` éteint : clé absente, valeur illisible ou réglages pas encore reçus = allumée. */
export function cleanFeatures(v: unknown): Features {
  const saved = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, saved[k] !== false])) as Features;
}
