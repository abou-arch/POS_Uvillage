import { describe, expect, it } from 'vitest';
import type { BreaklineOrderSummary } from '../types';
import { filterOrders, readOrders, slotLabel } from './breaklineOrders';

const order = (o: Partial<BreaklineOrderSummary>): BreaklineOrderSummary => ({
  code: 'K7M3QP', status: 'confirmed', customer: 'Awa Diop', phone: '+212612345678',
  slot: { date: '2026-12-12', start: '12:00', end: '12:30' }, fulfillment: 'pickup', total: 1550, items: 3, ...o,
});

describe('commandes BreakLine à retirer', () => {
  it('lit prudemment la liste gardée sur la caisse', () => {
    expect(readOrders(undefined)).toEqual([]);
    expect(readOrders({ orders: 'non' })).toEqual([]);
    expect(readOrders({ orders: [order({}), { code: 1 }, order({ status: 'completed' as never })] })).toHaveLength(1);
  });

  it('cherche par code, nom sans accents ou chiffres du téléphone ; les prêtes passent devant', () => {
    const list = [
      order({ code: 'AAAAAA', customer: 'Hélène Martin', phone: '+212600000001', slot: { date: '2026-12-12', start: '09:00', end: '09:30' } }),
      order({ code: 'BBBBBB', status: 'ready', customer: 'Youssef', phone: '', slot: { date: '2026-12-12', start: '15:00', end: '15:30' } }),
      order({ code: 'CCCCCC', customer: 'Awa Diop' }),
    ];
    expect(filterOrders(list, '').map((o) => o.code)).toEqual(['BBBBBB', 'AAAAAA', 'CCCCCC']);
    expect(filterOrders(list, 'helene').map((o) => o.code)).toEqual(['AAAAAA']);
    expect(filterOrders(list, '#cc').map((o) => o.code)).toEqual(['CCCCCC']);
    expect(filterOrders(list, '0612 34').map((o) => o.code)).toEqual(['CCCCCC']); // 06… trouve +2126…
    expect(filterOrders(list, '12')).toEqual([]); // trop peu de chiffres pour un téléphone, aucun nom ni code
  });

  it('créneau : heures seules aujourd’hui, avec le jour sinon', () => {
    expect(slotLabel({ date: '2026-12-12', start: '12:00', end: '12:30' }, '2026-12-12')).toBe('12:00–12:30');
    expect(slotLabel({ date: '2026-12-13', start: '12:00', end: '12:30' }, '2026-12-12')).toBe('13/12 12:00–12:30');
    expect(slotLabel(null, '2026-12-12')).toBe('');
  });
});
