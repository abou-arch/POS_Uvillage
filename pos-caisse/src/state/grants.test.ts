import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import { allowsAlone, cleanPermissions, outOfStockAllowed } from './grants';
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
