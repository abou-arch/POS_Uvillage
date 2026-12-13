// Les mots du métier expliqués par un exemple chiffré, montré dans la bulle « ? » (components/Explain.tsx) : un seul
// endroit pour toutes les explications, jamais de paragraphe sur la page.
import type { IconName } from '../components/ui'

export interface Term { title: string; steps: { icon: IconName; text: string }[]; note?: string }

export const GLOSSARY = {
  ventes: {
    title: 'Ventes',
    steps: [{ icon: 'cart', text: 'Ce que les clients ont payé' }, { icon: 'undo', text: 'moins les retours' }],
  },
  clients: {
    title: 'Clients servis',
    steps: [{ icon: 'receipt', text: '1 ticket = 1 client passé en caisse' }],
  },
  moyenne: {
    title: 'Par client',
    steps: [{ icon: 'cart', text: '1 000 DH vendus' }, { icon: 'users', text: '÷ 50 clients' }, { icon: 'bag', text: '= 20 DH par client' }],
  },
  gagne: {
    title: 'Gagné',
    steps: [{ icon: 'truck', text: 'Acheté 7 DH' }, { icon: 'cart', text: 'Vendu 10 DH' }, { icon: 'coins', text: 'Gagné 3 DH' }],
    note: 'Seulement les articles qui ont un prix d’achat.',
  },
  resultat: {
    title: 'Reste en poche',
    steps: [{ icon: 'cart', text: 'Ventes' }, { icon: 'truck', text: '− achats' }, { icon: 'minus', text: '− dépenses' }, { icon: 'wallet', text: '= reste' }],
    note: 'Les achats comptent en entier, même pas encore vendus.',
  },
  evolution: {
    title: 'Comparaison',
    steps: [{ icon: 'chart', text: '×3 = trois fois plus' }, { icon: 'minus', text: '−20 % = un peu moins' }, { icon: 'plus', text: 'Nouveau = rien avant' }],
  },
  verifie: {
    title: 'Stock vérifié',
    steps: [{ icon: 'scan', text: 'Article recompté' }, { icon: 'check', text: 'Son stock est sûr' }],
    note: 'Les plus vendus d’abord : la caisse les propose au comptage.',
  },
  f_breakline: {
    title: 'Commandes en ligne',
    steps: [{ icon: 'merge', text: 'Le client commande sur BreakLine' }, { icon: 'register', text: 'Bouton « Commandes » à la caisse' }, { icon: 'check', text: 'Retirée en un toucher' }],
  },
  f_credit: {
    title: 'Vente à crédit',
    steps: [{ icon: 'user', text: 'Le client paie plus tard' }, { icon: 'wallet', text: 'Il règle à la caisse (« Règlement »)' }],
  },
  f_qr: {
    title: 'Paiement QR',
    steps: [{ icon: 'scan', text: 'Le client scanne le code' }, { icon: 'check', text: 'Il paie avec son téléphone' }],
  },
  f_charges: {
    title: 'Frais rapides',
    steps: [{ icon: 'plus', text: '+1, +2, +5 DH d’un toucher' }, { icon: 'bag', text: 'Sachet, livraison…' }],
  },
  f_reception: {
    title: 'Arrivage à la caisse',
    steps: [{ icon: 'truck', text: 'Le fournisseur livre' }, { icon: 'scan', text: 'Le caissier scanne' }, { icon: 'box', text: 'Le stock monte' }],
  },
  f_loss: {
    title: 'Pertes à la caisse',
    steps: [{ icon: 'trash', text: 'Cassé, périmé, volé' }, { icon: 'box', text: 'Le stock baisse, avec le motif' }],
  },
  f_count: {
    title: 'Comptage à la caisse',
    steps: [{ icon: 'clipboard', text: 'Quelques articles à recompter' }, { icon: 'check', text: 'Proposés à l’ouverture' }],
  },
  f_out_of_stock: {
    title: 'Vente hors stock',
    steps: [{ icon: 'box', text: 'Stock à 0 dans le logiciel' }, { icon: 'cart', text: 'On peut vendre quand même' }, { icon: 'alert', text: 'Signalé pour régulariser' }],
  },
  f_printing: {
    title: 'Ticket automatique',
    steps: [{ icon: 'print', text: 'Le ticket sort tout seul' }, { icon: 'coins', text: 'à partir du montant choisi' }],
  },
  f_rounding: {
    title: 'Arrondi des espèces',
    steps: [{ icon: 'coins', text: '37,20 DH en espèces' }, { icon: 'check', text: '→ 37,00 DH' }],
    note: 'Carte et QR restent au centime.',
  },
  f_pins: {
    title: 'Épingles par défaut',
    steps: [{ icon: 'pin', text: 'Vos articles en tête de grille' }, { icon: 'users', text: 'pour les caissiers qui n’ont rien rangé' }],
  },
  inventaire: {
    title: 'Inventaire',
    steps: [{ icon: 'scan', text: 'On compte ce qui est en rayon' }, { icon: 'check', text: 'on valide' }, { icon: 'box', text: 'le stock prend le compte réel' }],
  },
  perimetre: {
    title: 'Que compter ?',
    steps: [{ icon: 'tag', text: 'Un rayon : vite fait, sans fermer' }, { icon: 'store', text: 'Tout le magasin : l’inventaire de l’année' }],
  },
  ecart: {
    title: 'Écarts',
    steps: [{ icon: 'box', text: 'Stock prévu 10' }, { icon: 'scan', text: 'compté 8' }, { icon: 'arrowDown', text: '2 manquants × 5 DH = −10 DH' }],
    note: 'Au prix d’achat.',
  },
  fond: {
    title: 'Fond de caisse',
    steps: [{ icon: 'coins', text: 'La monnaie mise dans le tiroir à l’ouverture' }, { icon: 'undo', text: 'pour rendre la monnaie aux clients' }],
  },
  ecart_caisse: {
    title: 'Écart de caisse',
    steps: [{ icon: 'register', text: 'Prévu : 500 DH' }, { icon: 'coins', text: 'Compté : 480 DH' }, { icon: 'arrowDown', text: 'Manque 20 DH' }],
  },
  preuves: {
    title: 'Preuves',
    steps: [{ icon: 'user', text: 'Ventes à crédit, règlements' }, { icon: 'undo', text: 'Retours' }, { icon: 'coins', text: 'Entrées et sorties d’espèces' }, { icon: 'register', text: 'Rapports de caisse' }],
    note: 'Imprimées même si le ticket automatique est coupé.',
  },
} satisfies Record<string, Term>

export type TermKey = keyof typeof GLOSSARY
