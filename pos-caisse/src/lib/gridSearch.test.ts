import { describe, expect, it } from 'vitest';
import { byPopularity, hasNoBarcode, inSection, matchesSearch, NO_BARCODE_SECTION, scannedCode, searchRank, sortForGrid } from './gridSearch';

describe('ordre de la grille', () => {
  it('plus vendu d’abord, puis par nom ; fréquence absente = 0', () => {
    const list = [
      { name: 'Olives', sales_30d: 2 },
      { name: 'baguette', sales_30d: 40 },
      { name: 'Ail' },
      { name: 'Pain', sales_30d: 40 },
      { name: 'Beurre', sales_30d: 0 },
    ];
    expect([...list].sort(byPopularity).map((p) => p.name)).toEqual(['baguette', 'Pain', 'Olives', 'Ail', 'Beurre']);
  });
});

const coca = { name: 'Coca-Cola 33 cl', code: 'IT0042', barcode: '5449000000996' };

describe('recherche de la grille', () => {
  it('trouve par nom, code interne ou code-barres (complet ou partiel)', () => {
    expect(matchesSearch(coca, 'coca')).toBe(true);
    expect(matchesSearch(coca, 'it0042')).toBe(true);
    expect(matchesSearch(coca, '5449000000996')).toBe(true);
    expect(matchesSearch(coca, '544900')).toBe(true);
    expect(matchesSearch(coca, '3017620422003')).toBe(false);
    expect(matchesSearch({ ...coca, barcode: null }, '5449000000996')).toBe(false);
    expect(matchesSearch(coca, '')).toBe(true);
  });

  it('Entrée sur un code de chiffres : envoyé au scan ; un nom ou un code trop court : non', () => {
    expect(scannedCode('5449000000996')).toBe('5449000000996');
    expect(scannedCode(' 5449 0000 00996 ')).toBe('5449000000996');
    expect(scannedCode('2900123012345')).toBe('2900123012345'); // étiquette de balance
    expect(scannedCode('coca')).toBeNull();
    expect(scannedCode('123')).toBeNull();
    expect(scannedCode('')).toBeNull();
  });
});

const item = (name: string, sales_30d = 0, barcode: string | null = '6111000000000', code = 'IT0000') => ({ name, sales_30d, barcode, code });

describe('ordre de la grille sans recherche', () => {
  it('articles sans code-barres d’abord (ils ne se scannent pas), puis les plus vendus', () => {
    const list = [item('Coca 33 cl', 90), item('Pain normal', 50, null), item('Tomates', 5, null), item('Eau 1,5 L', 70)];
    expect(sortForGrid(list, '').map((p) => p.name)).toEqual(['Pain normal', 'Tomates', 'Coca 33 cl', 'Eau 1,5 L']);
  });
});

describe('recherche dans l’ordre des lettres tapées', () => {
  it('« pain » : le nom qui commence par pain, puis un mot qui commence par pain, puis le reste', () => {
    const list = [
      item('Copain biscuit', 99), item('Petit pain', 40), item('PAIN NORMAL', 10), item('Pain au chocolat', 30),
      item('Baguette', 80), item('Pain', 1),
    ];
    expect(sortForGrid(list, 'pain').map((p) => p.name))
      .toEqual(['Pain', 'Pain au chocolat', 'PAIN NORMAL', 'Petit pain', 'Copain biscuit']);
  });

  it('sans casse ni accents ; à pertinence égale, les plus vendus d’abord, puis par nom', () => {
    const list = [item('Crème fraîche', 3), item('Crème dessert', 12), item('Crêpes', 50)];
    expect(sortForGrid(list, 'creme').map((p) => p.name)).toEqual(['Crème dessert', 'Crème fraîche']);
    expect(sortForGrid(list, 'CRÈ').map((p) => p.name)).toEqual(['Crêpes', 'Crème dessert', 'Crème fraîche']);
  });

  it('pertinence : nom exact, début du nom, début d’un mot, début d’un code, ailleurs', () => {
    expect(searchRank(item('Pain'), 'pain')).toBe(0);
    expect(searchRank(item('Pain de mie'), 'pain')).toBe(1);
    expect(searchRank(item('Petit-pain'), 'pain')).toBe(2);
    expect(searchRank(item('Coca', 0, '5449000000996', 'IT0042'), 'it00')).toBe(3);
    expect(searchRank(item('Coca', 0, '5449000000996'), '5449')).toBe(3);
    expect(searchRank(item('Copain'), 'pain')).toBe(4);
    expect(searchRank(item('Lait'), 'pain')).toBeNull();
  });
});

describe('section « Sans code-barres »', () => {
  const base = { category_id: 'c_pain' };
  it('garde les articles sans code-barres (absent, vide ou espaces), pas les autres', () => {
    expect(inSection({ ...base, barcode: null }, NO_BARCODE_SECTION)).toBe(true);
    expect(inSection({ ...base, barcode: '' }, NO_BARCODE_SECTION)).toBe(true);
    expect(inSection({ ...base, barcode: '  ' }, NO_BARCODE_SECTION)).toBe(true);
    expect(inSection({ ...base }, NO_BARCODE_SECTION)).toBe(true);
    expect(inSection({ ...base, barcode: '6111234567890' }, NO_BARCODE_SECTION)).toBe(false);
  });
  it('code interne « 29… » attribué par le serveur (rien sur l’emballage) : sans code-barres', () => {
    expect(inSection({ ...base, barcode: '2900000000015' }, NO_BARCODE_SECTION)).toBe(true);
    expect(inSection({ ...base, barcode: '2912345678901' }, NO_BARCODE_SECTION)).toBe(true);
    expect(inSection({ ...base, barcode: '2012345678901' }, NO_BARCODE_SECTION)).toBe(false); // étiquette de balance
    expect(inSection({ ...base, barcode: '29123' }, NO_BARCODE_SECTION)).toBe(false);
  });
  it('vendu au poids, ou code article recopié comme code-barres : sans code-barres', () => {
    expect(hasNoBarcode({ barcode: '6111234567890', unit: 'kg' })).toBe(true);
    expect(hasNoBarcode({ barcode: 'IT0083', code: 'IT0083', unit: 'unit' })).toBe(true);
    expect(hasNoBarcode({ barcode: '6111234567890', code: 'IT0083', unit: 'unit' })).toBe(false);
  });
  it('dans « Tout », les codes internes « 29… » passent aussi en tête', () => {
    const items = [
      { name: 'COCA', code: 'IT3', barcode: '5449000000996', sales_30d: 200 },
      { name: 'MSEMEN', code: 'IT9', barcode: '2900000000015', sales_30d: 5 },
    ];
    expect(sortForGrid(items, '').map((p) => p.name)).toEqual(['MSEMEN', 'COCA']);
  });
  it('Tout montre tout ; une catégorie montre ses articles, avec ou sans code-barres', () => {
    expect(inSection({ ...base, barcode: '6111234567890' }, '')).toBe(true);
    expect(inSection({ ...base, barcode: null }, 'c_pain')).toBe(true);
    expect(inSection({ ...base, barcode: '6111234567890' }, 'c_pain')).toBe(true);
    expect(inSection({ ...base, barcode: null }, 'c_lait')).toBe(false);
  });
  it('dans la section, les plus vendus d’abord', () => {
    const items = [
      { name: 'PAIN NORMAL', code: 'IT1', barcode: null, sales_30d: 40, category_id: null },
      { name: 'BAGUETTE', code: 'IT2', barcode: null, sales_30d: 90, category_id: null },
      { name: 'COCA', code: 'IT3', barcode: '5449000000996', sales_30d: 200, category_id: null },
    ];
    expect(sortForGrid(items.filter((p) => inSection(p, NO_BARCODE_SECTION)), '').map((p) => p.name)).toEqual(['BAGUETTE', 'PAIN NORMAL']);
  });
});
