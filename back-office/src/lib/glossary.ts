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
} satisfies Record<string, Term>

export type TermKey = keyof typeof GLOSSARY
