import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import { allowsAlone, cleanPermissions, outOfStockAllowed } from './grants';
import { allowedPage, closingNeedsApproval, hasRight, managementPages, needsApproval } from './permissions';
import { loginPermission } from './session';

const store = (id: string, extra = {}) => ({
  id, name: id, closing_difference_threshold: 0, cashier_max_discount_percent: null, cashier_max_discount: null, registers: [], ...extra,
});

describe('permissions reçues de l’API (0.18)', () => {
  it('garde les permissions bien formées, ignore le reste', () => {
    expect(cleanPermissions(undefined)).toBeUndefined();
    expect(cleanPermissions('tout')).toBeUndefined();
    expect(cleanPermissions({ a: { level: 'peut-être' }, b: { level: 'allow', limits: { max_quantity: -1 } } })).toBeUndefined();
    expect(cleanPermissions({ a: { level: 'allow' }, b: { level: 'deny', limits: { max_quantity: 5 } }, c: null }))
      .toEqual({ a: { level: 'allow', limits: {} }, b: { level: 'deny', limits: { max_quantity: 5 } } });
  });

  it('permis seul : allow et allow_review ; pas approval ni deny', () => {
    expect(allowsAlone({ level: 'allow', limits: {} })).toBe(true);
    expect(allowsAlone({ level: 'allow_review', limits: {} })).toBe(true);
    expect(allowsAlone({ level: 'approval', limits: {} })).toBe(false);
    expect(allowsAlone({ level: 'deny', limits: {} })).toBe(false);
    expect(allowsAlone(undefined)).toBe(false);
  });

  it('vente hors stock : réglage du magasin, ou permission de la personne', () => {
    expect(outOfStockAllowed(true, undefined)).toBe(true);
    expect(outOfStockAllowed(false, undefined)).toBe(false); // API ancienne : comme avant
    expect(outOfStockAllowed(false, { level: 'deny', limits: {} })).toBe(false);
    expect(outOfStockAllowed(false, { level: 'allow', limits: {} })).toBe(true);
    expect(outOfStockAllowed(false, { level: 'allow_review', limits: {} })).toBe(true);
  });

  it('connexion : la permission propre au magasin choisi passe avant la générale', () => {
    const session: Session = {
      token: 't', user: { id: 'u_2', name: 'C', role: 'cashier' }, storeId: 'st_1', registerId: 'reg_1',
      permissions: { 'sale.out_of_stock': { level: 'deny', limits: {} } },
      stores: [store('st_1', { permission_overrides: { 'sale.out_of_stock': { level: 'allow', limits: {} } } }), store('st_2')],
    };
    expect(loginPermission(session, 'sale.out_of_stock')?.level).toBe('allow');
    expect(loginPermission({ ...session, storeId: 'st_2' }, 'sale.out_of_stock')?.level).toBe('deny');
    expect(loginPermission({ ...session, permissions: undefined, storeId: 'st_2' }, 'sale.out_of_stock')).toBeUndefined();
  });
});

describe('droits du caissier selon les permissions (0.18)', () => {
  const g = (level: 'deny' | 'approval' | 'allow' | 'allow_review') => ({ level, limits: {} });

  it('sans permissions (API ancienne) : la règle du rôle, comme avant', () => {
    expect(needsApproval({ role: 'cashier' }, 'refund')).toBe(true);
    expect(needsApproval({ role: 'manager' }, 'refund')).toBe(false);
    expect(needsApproval('cashier')).toBe(true);
    expect(managementPages({ role: 'cashier' })).toEqual(['sales', 'products', 'customers']);
  });

  it('permis seul : plus de PIN ; avec accord ou refusé : PIN d’un responsable', () => {
    const rights = { role: 'cashier' as const, permissions: { 'sale.refund': g('allow'), 'cash.movement': g('allow_review'), 'sale.cancel': g('deny') } };
    expect(needsApproval(rights, 'refund')).toBe(false);
    expect(needsApproval(rights, 'cash_out')).toBe(false);
    expect(needsApproval(rights, 'cancel_sale')).toBe(true);
    expect(needsApproval(rights, 'closing')).toBe(true); // code absent : règle du rôle
    // Un responsable à qui on retire un droit fait autoriser.
    expect(needsApproval({ role: 'manager', permissions: { 'sale.refund': g('approval') } }, 'refund')).toBe(true);
  });

  it('remise et clôture au-delà du seuil suivent leur permission', () => {
    const counts = [{ method: 'cash' as const, expected: 0, counted: 5000, difference: 5000 }];
    expect(closingNeedsApproval({ role: 'cashier', permissions: { 'cash.close_gap': g('allow') } }, counts, 2000)).toBe(false);
    expect(closingNeedsApproval({ role: 'cashier', permissions: { 'cash.close_gap': g('approval') } }, counts, 2000)).toBe(true);
  });

  it('client spécial et pages de gestion : la permission, sinon le rôle', () => {
    expect(hasRight({ role: 'cashier', permissions: { 'customer.special': g('allow') } }, 'customer.special', (r) => r !== 'cashier')).toBe(true);
    expect(hasRight({ role: 'cashier' }, 'customer.special', (r) => r !== 'cashier')).toBe(false);
    expect(managementPages({ role: 'cashier', permissions: { 'backoffice.reports': g('allow'), 'backoffice.sales': g('deny') } }))
      .toEqual(['dashboard', 'sales', 'products', 'customers', 'reports']);
    expect(allowedPage({ role: 'manager', permissions: { 'backoffice.reports': g('deny') } }, 'reports')).toBe('sales');
  });
});
