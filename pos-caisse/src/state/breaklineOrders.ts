// Commandes BreakLine à retirer (contrat 0.30) : la liste du bouton « Commandes ». Lecture prudente de ce qui est gardé
// sur la caisse, recherche par code, nom ou téléphone, libellés du statut et du créneau.
import type { BreaklineOrderSummary } from '../types';

const STATUSES = new Set(['pending', 'confirmed', 'ready']);

/** Liste gardée sur la caisse (meta) ; une valeur illisible donne une liste vide, jamais une erreur. */
export function readOrders(value: unknown): BreaklineOrderSummary[] {
  const list = (value as { orders?: unknown } | null | undefined)?.orders;
  if (!Array.isArray(list)) return [];
  return list.filter((o): o is BreaklineOrderSummary =>
    !!o && typeof o.code === 'string' && STATUSES.has(o.status) && typeof o.customer === 'string');
}

/** Sans accents ni casse : « Hélène » se trouve en tapant « helene ». */
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Recherche : le code (au début), le nom (n'importe où) ou les chiffres du téléphone (4 au moins, « 0612 » trouve
 * « +212612… »). Les commandes prêtes passent devant, puis par créneau.
 */
export function filterOrders(orders: BreaklineOrderSummary[], query: string): BreaklineOrderSummary[] {
  const q = fold(query.trim().replace(/^#/, ''));
  const digits = q.replace(/\D/g, '').replace(/^0/, '');
  const hit = (o: BreaklineOrderSummary) => !q
    || o.code.toLowerCase().startsWith(q)
    || fold(o.customer).includes(q)
    || (digits.length >= 4 && o.phone.replace(/\D/g, '').includes(digits));
  const rank = (o: BreaklineOrderSummary) => (o.status === 'ready' ? 0 : 1);
  const when = (o: BreaklineOrderSummary) => `${o.slot?.date ?? '9999'} ${o.slot?.start ?? ''}`;
  return orders.filter(hit).sort((a, b) => rank(a) - rank(b) || when(a).localeCompare(when(b)));
}

export const ORDER_STATUS_LABELS: Record<BreaklineOrderSummary['status'], string> = {
  ready: 'Prête', confirmed: 'En préparation', pending: 'Reçue',
};

/** Créneau lisible : « 12:00–12:30 », précédé du jour s'il n'est pas aujourd'hui (« 13/12 12:00–12:30 »). */
export function slotLabel(slot: BreaklineOrderSummary['slot'], today: string): string {
  if (!slot) return '';
  const hours = slot.start ? `${slot.start}${slot.end ? `–${slot.end}` : ''}` : '';
  if (slot.date === today) return hours;
  const [, m, d] = slot.date.split('-');
  return `${d}/${m}${hours ? ` ${hours}` : ''}`;
}
