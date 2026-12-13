// Fiche article en images : ce que rapporte un article vendu et la couleur de son stock.

/** Gagné sur un article vendu (prix de vente − prix d'achat, en centimes) ; null sans prix d'achat. */
export function gainOf(price: number, cost: number | null): number | null {
  return cost === null ? null : price - cost
}

/** Couleur du stock : rouge à 0 ou moins, orange au seuil d'alerte, vert au-dessus, gris s'il n'est pas suivi. */
export function stockTone(qty: number, alert: number, tracked = true): 'red' | 'amber' | 'green' | 'neutral' {
  if (!tracked) return 'neutral'
  return qty <= 0 ? 'red' : qty <= alert ? 'amber' : 'green'
}
