// Code article à la création (« Nouvel article ») : on ne le tape pas, le serveur donne le suivant (IT0001, IT0002…).
// On peut le changer avec « Modifier » ; à la modification d'un article existant, le code reste un champ normal.

/** Code à envoyer au serveur : undefined (le suivant est attribué à l'enregistrement) ou le code choisi. */
export function codeToSend(editing: boolean, typed: string): string | undefined {
  return editing ? typed.trim() : undefined
}

/** Code manquant : seulement quand on a choisi de le saisir (ou pour un article existant). */
export const codeMissing = (editing: boolean, typed: string) => editing && !typed.trim()

/** Texte sous le code proposé. */
export const autoCodeHint = (next: string | null) =>
  next ? 'Attribué automatiquement à l’enregistrement.' : 'Le code suivant sera attribué à l’enregistrement.'
