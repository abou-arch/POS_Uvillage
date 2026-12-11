// Impression automatique du ticket (contrat 0.25), réglée par magasin par l'administrateur au back-office.
//   threshold (défaut) : le ticket de vente sort seul à partir du seuil (50 DH par défaut), sinon rien ne s'imprime ;
//   always : chaque ticket ; never : seulement à la demande (bouton « Imprimer le ticket »).
//   documents : ventes à crédit, retours, mouvements d'espèces, règlements et rapports imprimés quel que soit le
//   montant : ce sont des preuves.
import { isRecord } from './storage';

export type PrintMode = 'threshold' | 'always' | 'never';
export interface PrintingSettings { mode: PrintMode; threshold: number; documents: boolean }

export const DEFAULT_PRINTING: PrintingSettings = { mode: 'threshold', threshold: 5000, documents: true };

const MODES: PrintMode[] = ['threshold', 'always', 'never'];

/** Réglage lu de l'API ou de la caisse ; absent ou illisible (serveur plus ancien) : le réglage par défaut. */
export function cleanPrinting(v: unknown): PrintingSettings {
  if (!isRecord(v)) return DEFAULT_PRINTING;
  return {
    mode: MODES.includes(v.mode as PrintMode) ? v.mode as PrintMode : DEFAULT_PRINTING.mode,
    threshold: Number.isInteger(v.threshold) && (v.threshold as number) >= 0 ? v.threshold as number : DEFAULT_PRINTING.threshold,
    documents: typeof v.documents === 'boolean' ? v.documents : DEFAULT_PRINTING.documents,
  };
}

interface SaleToPrint { totals: { ttc: number }; payments: { method: string; amount: number }[] }

/** Le ticket de cette vente s'imprime-t-il tout seul, dès le paiement validé ? */
export function autoPrintsSale(p: PrintingSettings, sale: SaleToPrint): boolean {
  if (p.documents && sale.payments.some((x) => x.method === 'credit')) return true; // la preuve de la dette
  if (p.mode === 'always') return true;
  if (p.mode === 'never') return false;
  return sale.totals.ttc >= p.threshold;
}

/** Retours, mouvements d'espèces, règlements, rapports de caisse : imprimés tout seuls ? */
export const autoPrintsDocuments = (p: PrintingSettings) => p.documents;

/** Règle lisible, pour l'écran : « Ticket imprimé à partir de 50,00 DH ». */
export function printingRule(p: PrintingSettings, formatMad: (cents: number) => string): string {
  if (p.mode === 'always' || (p.mode === 'threshold' && p.threshold === 0)) return 'Ticket imprimé à chaque vente';
  if (p.mode === 'never') return 'Ticket imprimé seulement à la demande';
  return `Ticket imprimé à partir de ${formatMad(p.threshold)}`;
}
