import { describe, expect, it } from 'vitest';
import { autoPrintsDocuments, autoPrintsSale, cleanPrinting, DEFAULT_PRINTING, printingRule } from './printing';

const sale = (ttc: number, method = 'cash') => ({ totals: { ttc }, payments: [{ method, amount: ttc }] });
const mad = (c: number) => `${(c / 100).toFixed(2).replace('.', ',')} DH`;

describe('impression automatique du ticket (0.25)', () => {
  it('par défaut : à partir de 50 DH, seuil compris', () => {
    expect(DEFAULT_PRINTING).toEqual({ mode: 'threshold', threshold: 5000, documents: true });
    expect(autoPrintsSale(DEFAULT_PRINTING, sale(4999))).toBe(false);
    expect(autoPrintsSale(DEFAULT_PRINTING, sale(5000))).toBe(true);
    expect(autoPrintsSale(DEFAULT_PRINTING, sale(12000, 'card'))).toBe(true);
  });

  it('toujours, jamais, seuil à 0', () => {
    expect(autoPrintsSale({ ...DEFAULT_PRINTING, mode: 'always' }, sale(100))).toBe(true);
    expect(autoPrintsSale({ ...DEFAULT_PRINTING, mode: 'never' }, sale(900000))).toBe(false);
    expect(autoPrintsSale({ ...DEFAULT_PRINTING, threshold: 0 }, sale(10))).toBe(true);
  });

  it('vente à crédit : imprimée comme preuve, sauf si l’administrateur l’a désactivé', () => {
    const credit = { totals: { ttc: 1000 }, payments: [{ method: 'cash', amount: 500 }, { method: 'credit', amount: 500 }] };
    expect(autoPrintsSale({ ...DEFAULT_PRINTING, mode: 'never' }, credit)).toBe(true);
    expect(autoPrintsSale({ ...DEFAULT_PRINTING, documents: false }, credit)).toBe(false);
    expect(autoPrintsDocuments(DEFAULT_PRINTING)).toBe(true);
    expect(autoPrintsDocuments({ ...DEFAULT_PRINTING, documents: false })).toBe(false);
  });

  it('réglage absent ou abîmé : le défaut, valeur par valeur', () => {
    expect(cleanPrinting(undefined)).toEqual(DEFAULT_PRINTING);
    expect(cleanPrinting({ mode: 'parfois', threshold: -5, documents: 'oui' })).toEqual(DEFAULT_PRINTING);
    expect(cleanPrinting({ mode: 'never', threshold: 2000, documents: false })).toEqual({ mode: 'never', threshold: 2000, documents: false });
  });

  it('règle lisible', () => {
    expect(printingRule(DEFAULT_PRINTING, mad)).toBe('Ticket imprimé à partir de 50,00 DH');
    expect(printingRule({ ...DEFAULT_PRINTING, threshold: 0 }, mad)).toBe('Ticket imprimé à chaque vente');
    expect(printingRule({ ...DEFAULT_PRINTING, mode: 'never' }, mad)).toBe('Ticket imprimé seulement à la demande');
  });
});
