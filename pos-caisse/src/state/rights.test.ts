import { describe, expect, it } from 'vitest';
import type { Grant, PermissionLevel } from '../types';
import { closingNeedsApproval, needsApproval } from './permissions';
import {
  CAISSE_RIGHTS, caisseRight, loadSnapshot, rightLine, rightsChanges, rightsSummary, rightState, saveSnapshot, snapshotOf, type Rights,
} from './rights';

const g = (level: PermissionLevel, limits: Grant['limits'] = {}): Grant => ({ level, limits });
const cashier: Rights = { role: 'cashier' };

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
}

describe('état d’un droit à l’écran', () => {
  it('sans permissions (API plus ancienne) : les valeurs d’origine du rôle, comme avant', () => {
    expect(rightState(cashier, 'sale.refund')).toBe('pin');
    expect(rightState(cashier, 'stock.reception')).toBe('alone');
    expect(rightState(cashier, 'customer.special')).toBe('off');
    expect(rightState(cashier, 'sale.out_of_stock')).toBe('off');
    expect(rightState({ role: 'manager' }, 'sale.refund')).toBe('alone');
    expect(rightState({ role: 'admin', permissions: { 'sale.refund': g('deny') } }, 'sale.refund')).toBe('alone'); // l'admin a tout
  });

  it('niveaux : seul, contrôlé ensuite, PIN, retiré selon le genre de l’action', () => {
    const rights: Rights = { role: 'cashier', permissions: {
      'sale.refund': g('allow_review'), 'sale.cancel': g('deny'), 'customer.credit': g('approval'), 'customer.payment': g('deny'),
      'stock.reception': g('approval'), 'catalog.create': g('allow'),
    } };
    expect(rightState(rights, 'sale.refund')).toBe('review');
    expect(rightState(rights, 'sale.cancel')).toBe('pin'); // §11 : refusé = avec un responsable, jamais bloqué hors ligne
    expect(rightState(rights, 'customer.credit')).toBe('pin');
    expect(rightState(rights, 'customer.payment')).toBe('off');
    expect(rightState(rights, 'stock.reception')).toBe('off'); // fait en ligne : sans le droit, le bouton disparaît
    expect(rightState(rights, 'catalog.create')).toBe('alone');
  });

  it('vente hors stock : permise à tous quand le magasin l’autorise', () => {
    expect(rightState(cashier, 'sale.out_of_stock', { storeAllowsOutOfStock: true })).toBe('alone');
    expect(rightState({ role: 'cashier', permissions: { 'sale.out_of_stock': g('approval') } }, 'sale.out_of_stock')).toBe('pin');
  });

  it('limite de montant : permis seul en dessous, PIN au-delà (comme le serveur)', () => {
    const rights: Rights = { role: 'cashier', permissions: { 'sale.refund': g('allow', { max_amount: 20000 }), 'cash.close_gap': g('allow', { max_amount: 5000 }) } };
    expect(needsApproval(rights, 'refund', 20000)).toBe(false);
    expect(needsApproval(rights, 'refund', 20001)).toBe(true);
    expect(needsApproval(rights, 'refund')).toBe(false);
    const counts = (difference: number) => [{ method: 'cash' as const, expected: 0, counted: difference, difference }];
    expect(closingNeedsApproval(rights, counts(-4000), 2000)).toBe(false);
    expect(closingNeedsApproval(rights, counts(-6000), 2000)).toBe(true);
    expect(closingNeedsApproval(rights, counts(-1000), 2000)).toBe(false); // sous le seuil du magasin
    expect(needsApproval({ role: 'admin' }, 'refund', 1e9)).toBe(false);
  });

  it('nouvelles opérations gardées : hors stock, crédit, règlement', () => {
    expect(needsApproval(cashier, 'credit', 5000)).toBe(false); // permis à tous à l'origine
    expect(needsApproval({ role: 'cashier', permissions: { 'customer.credit': g('approval') } }, 'credit', 5000)).toBe(true);
    expect(needsApproval({ role: 'cashier', permissions: { 'customer.payment': g('allow', { max_amount: 10000 }) } }, 'customer_payment', 20000)).toBe(true);
  });
});

describe('« Mes droits » en clair', () => {
  it('une ligne par droit de la caisse, avec où le trouver', () => {
    const lines = rightsSummary(cashier, {}, '10 % et 50,00 DH');
    expect(lines).toHaveLength(CAISSE_RIGHTS.length);
    const discount = lines.find((l) => l.code === 'sale.discount')!;
    expect(discount.text).toBe('Seul jusqu’au plafond du magasin (10 % et 50,00 DH) ; au-delà, avec le PIN d’un responsable');
    expect(lines.find((l) => l.code === 'stock.reception')!.where).toBe('Bouton « Arrivage » en haut de l’écran');
    expect(lines.find((l) => l.code === 'backoffice.reports')!.text).toBe('Non ouvert');
  });

  it('limites et réglage du magasin dits en clair', () => {
    const rights: Rights = { role: 'cashier', permissions: { 'sale.refund': g('allow', { max_amount: 20000 }) } };
    expect(rightLine(rights, caisseRight('sale.refund')!).text)
      .toBe('Vous le faites seul jusqu’à 200,00 DH ; au-delà, avec le PIN d’un responsable');
    expect(rightLine(cashier, caisseRight('sale.out_of_stock')!, { storeAllowsOutOfStock: true }).text)
      .toBe('Vous le faites seul : le magasin le permet à tous');
    expect(rightLine(cashier, caisseRight('approval.grant')!).text).toBe('Non : vous ne donnez pas d’accord');
  });
});

describe('droits qui viennent de changer', () => {
  it('donnés et retirés depuis la dernière photo', () => {
    const before = snapshotOf({ role: 'cashier', permissions: {} });
    const after = snapshotOf({ role: 'cashier', permissions: { 'sale.refund': g('allow'), 'stock.reception': g('deny') } });
    const { gained, lost } = rightsChanges(before, after);
    expect(gained.map((c) => [c.code, c.before, c.after])).toEqual([['sale.refund', 'pin', 'alone']]);
    expect(lost.map((c) => [c.code, c.before, c.after])).toEqual([['stock.reception', 'alone', 'off']]);
    expect(rightsChanges(after, after)).toEqual({ gained: [], lost: [] });
    // Seul → seul et contrôlé ensuite : moins de liberté, annoncé.
    const review = snapshotOf({ role: 'cashier', permissions: { 'sale.refund': g('allow_review') } });
    expect(rightsChanges(after, review).lost.map((c) => c.code)).toContain('sale.refund');
  });

  it('photo gardée par personne et par magasin ; abîmée : ignorée', () => {
    const storage = memoryStorage({ 'pos.rights.u_9.st_1': '{"sale.refund":"n’importe quoi"}' });
    expect(loadSnapshot('u_9', 'st_1', storage)).toBeNull();
    expect(loadSnapshot('u_1', 'st_1', storage)).toBeNull();
    const snap = snapshotOf(cashier);
    saveSnapshot('u_1', 'st_1', snap, storage);
    expect(loadSnapshot('u_1', 'st_1', storage)).toEqual(snap);
    expect(loadSnapshot('u_1', 'st_2', storage)).toBeNull();
  });
});
