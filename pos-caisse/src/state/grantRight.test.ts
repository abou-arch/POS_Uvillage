import { describe, expect, it } from 'vitest';
import { firstName, grantDoneText, grantHint, grantOffer } from './grantRight';
import type { Rights } from './rights';

const cashier = (permissions: Rights['permissions']): Rights => ({ role: 'cashier', permissions });

describe('donner un droit depuis la caisse (0.21)', () => {
  it('proposé seulement en ligne, pour un droit « avec accord » donnable à la caisse', () => {
    const r = cashier({ 'sale.refund': { level: 'approval', limits: {} }, 'stock.loss': { level: 'deny', limits: {} }, 'sale.cancel': { level: 'allow', limits: { max_amount: 100 } } });
    expect(grantOffer(r, 'refund', true)).toBe('sale.refund');
    expect(grantOffer(r, 'refund', false)).toBeNull();
    // Refusé pour un droit « strict » : le bouton n'est pas affiché, rien à proposer.
    expect(grantOffer(r, 'stock_loss', true)).toBeNull();
    // Déjà permis seul (PIN demandé pour une limite dépassée) : rien à proposer.
    expect(grantOffer(r, 'cancel_sale', true)).toBeNull();
    // Administrateur, ou API sans permissions : rien.
    expect(grantOffer({ role: 'admin', permissions: {} }, 'refund', true)).toBeNull();
    expect(grantOffer({ role: 'cashier' }, 'refund', true)).toBeNull();
  });

  it('prénom, aide de la case et bandeau après l’envoi', () => {
    expect(firstName(' Nadia  Benali ')).toBe('Nadia');
    expect(grantHint(true)).toMatch(/tout de suite/);
    expect(grantHint(false)).toMatch(/demande part à l’administrateur/);
    const base = { id: 'x', code: 'sale.refund', label: 'Faire un retour et rembourser', requested_by_name: 'Karim' };
    expect(grantDoneText({ ...base, status: 'granted' }, 'Nadia')).toBe('Droit donné : Nadia n’a plus besoin de PIN pour « Faire un retour et rembourser ».');
    expect(grantDoneText({ ...base, status: 'pending' }, 'Nadia')).toMatch(/^Demande envoyée à l’administrateur : Nadia n’aura plus besoin de PIN/);
  });
});
