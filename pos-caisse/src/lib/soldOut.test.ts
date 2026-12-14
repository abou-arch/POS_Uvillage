import { describe, expect, it } from 'vitest';
import { canSellOut, soldOutBadge, soldOutLeft } from './soldOut';

const now = Date.parse('2026-12-14T10:00:00Z');

describe('article épuisé pour l’instant', () => {
  it('seuls les articles non comptés se signalent épuisés', () => {
    expect(canSellOut({ stock_tracked: false })).toBe(true);
    expect(canSellOut({ stock_tracked: true })).toBe(false);
    expect(canSellOut({})).toBe(false); // serveur plus ancien : stock suivi
  });

  it('minutes restantes, arrondies au-dessus ; revenu tout seul à l’heure dite', () => {
    expect(soldOutLeft({ sold_out_until: '2026-12-14T10:20:00Z' }, now)).toBe(20);
    expect(soldOutLeft({ sold_out_until: '2026-12-14T10:00:10Z' }, now)).toBe(1);
    expect(soldOutLeft({ sold_out_until: '2026-12-14T10:00:00Z' }, now)).toBeNull();
    expect(soldOutLeft({ sold_out_until: '2026-12-14T09:00:00Z' }, now)).toBeNull();
    expect(soldOutLeft({ sold_out_until: null }, now)).toBeNull();
    expect(soldOutLeft({}, now)).toBeNull();
    expect(soldOutLeft({ sold_out_until: 'illisible' }, now)).toBeNull();
  });

  it('badge court', () => {
    expect(soldOutBadge(12)).toBe('12 min');
    expect(soldOutBadge(65)).toBe('1 h 05');
  });
});
