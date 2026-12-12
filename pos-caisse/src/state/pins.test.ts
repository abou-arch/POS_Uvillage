import { describe, expect, it } from 'vitest';
import { pinnedFirst, sortForGrid } from '../lib/gridSearch';
import { categoryPinDoneText, cleanIds, MAX_CATEGORY_PINS, orderCategories, loadPins, MAX_PINS, movePinId, pinDoneText, pinModeText, pinsChanged, pinsFromServer, pinsToSend, savePins, shownPinIds, storePinIds, togglePinId, withPersonalPins } from './pins';

const item = (name: string, sales_30d: number, pinned_at: string | null = null, barcode: string | null = '6111234567890') =>
  ({ name, code: name, barcode, sales_30d, pinned_at, active: true });

describe('articles épinglés', () => {

  it('en tête de la grille, dans l’ordre où on les a épinglés, avant les sans code-barres et les plus vendus', () => {
    const list = [
      item('COCA', 200), item('PAIN', 90, null, null),
      item('THÉ', 3, '2026-12-11T10:00:00Z'), item('LAIT', 5, '2026-12-11T09:00:00Z'),
    ];
    expect(sortForGrid(list, '').map((p) => p.name)).toEqual(['LAIT', 'THÉ', 'PAIN', 'COCA']);
  });

  it('avec une recherche, la pertinence d’abord, puis les épinglés à pertinence égale', () => {
    const list = [item('PAIN NORMAL', 90), item('PAIN COMPLET', 1, '2026-12-11T09:00:00Z'), item('COPAIN', 5, '2026-12-11T08:00:00Z')];
    expect(sortForGrid(list, 'pain').map((p) => p.name)).toEqual(['PAIN COMPLET', 'PAIN NORMAL', 'COPAIN']);
  });

  it('comparaison : épinglé avant non épinglé, sinon égalité', () => {
    expect(pinnedFirst({ pinned_at: 'x' }, {})).toBeLessThan(0);
    expect(pinnedFirst({}, { pinned_at: null })).toBe(0);
  });

  it('textes du mode « Mes épingles »', () => {
    expect(pinModeText(0)).toMatch(/Touchez les articles/);
    expect(pinModeText(2)).toBe('2 articles épinglés : touchez un article pour l’épingler ou le détacher (encore 22 possibles).');
    expect(pinModeText(MAX_PINS)).toMatch(/maximum atteint/);
    expect(pinDoneText('PAIN', true)).toBe('« PAIN » épinglé : il passe en tête de votre grille.');
    expect(pinDoneText('PAIN', false)).toBe('« PAIN » détaché.');
  });;
});

describe('épingles personnelles (0.32)', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  const prod = (id: string, pinned_at: string | null = null, active = true) => ({ id, pinned_at, active });

  it('rien choisi : les épingles du magasin, dans l’ordre où elles ont été posées, articles actifs seulement', () => {
    const list = [prod('a', '2026-12-11T10:00:00Z'), prod('b'), prod('c', '2026-12-11T09:00:00Z'), prod('d', '2026-12-11T08:00:00Z', false)];
    expect(storePinIds(list)).toEqual(['c', 'a']);
    expect(shownPinIds(null, list)).toEqual(['c', 'a']);
    expect(shownPinIds([], list)).toEqual([]); // liste vide choisie : aucune épingle
    expect(shownPinIds(['b'], list)).toEqual(['b']);
  });

  it('épingler ajoute en dernier, détacher retire ; 24 au plus', () => {
    expect(togglePinId(['a'], 'b')).toEqual({ ids: ['a', 'b'], error: null });
    expect(togglePinId(['a', 'b'], 'a')).toEqual({ ids: ['b'], error: null });
    const full = Array.from({ length: MAX_PINS }, (_, i) => `p${i}`);
    expect(togglePinId(full, 'x').error).toMatch(/24 articles/);
    expect(togglePinId(full, 'p3').ids).toHaveLength(MAX_PINS - 1);
  });

  it('ranger : avancer et reculer d’une place, rien aux bords', () => {
    expect(movePinId(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(movePinId(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c']);
    expect(movePinId(['a', 'b'], 'a', -1)).toEqual(['a', 'b']);
    expect(movePinId(['a', 'b'], 'b', 1)).toEqual(['a', 'b']);
    expect(movePinId(['a'], 'z', 1)).toEqual(['a']);
  });

  it('la grille suit l’ordre du caissier, avant les épingles du magasin qui disparaissent', () => {
    const list = [
      { ...item('COCA', 200), id: 'coca' }, { ...item('PAIN', 90, '2026-12-11T09:00:00Z'), id: 'pain' },
      { ...item('THÉ', 3), id: 'the' }, { ...item('LAIT', 5), id: 'lait' },
    ];
    expect(sortForGrid(withPersonalPins(list, ['lait', 'the']), '').map((p) => p.name)).toEqual(['LAIT', 'THÉ', 'COCA', 'PAIN']);
    expect(withPersonalPins(list, null)).toBe(list); // rien choisi : tel quel
  });

  it('gardées sur le poste par caissier et par magasin ; stockage abîmé : rien choisi', () => {
    const storage = memory();
    const none = { ids: null, cats: null, dirty: false, idsDefault: false, catsDefault: false };
    const mine = { ids: ['a', 'b'], cats: ['c1'], dirty: true, idsDefault: false, catsDefault: true };
    savePins('u1', 'st_1', mine, storage);
    expect(loadPins('u1', 'st_1', storage)).toEqual(mine);
    expect(loadPins('u2', 'st_1', storage)).toEqual(none);
    expect(loadPins('u1', 'st_2', storage)).toEqual(none);
    storage.setItem('pos.pins.u1.st_1', '{abîmé');
    expect(loadPins('u1', 'st_1', storage)).toEqual(none);
    expect(cleanIds(['a', '', 'a', 3, 'b'])).toEqual(['a', 'b']);
    expect(cleanIds('a')).toBeNull();
  });
});

describe('épingles du compte modèle (0.34)', () => {
  it('reprises tant que le caissier n’a rien choisi, jamais renvoyées ; une liste touchée devient la sienne', () => {
    const p = pinsFromServer({
      product_ids: ['a', 'b'], category_ids: ['c1'], defaults: { product_ids: true, category_ids: false },
    });
    expect(p).toEqual({ ids: ['a', 'b'], cats: ['c1'], dirty: false, idsDefault: true, catsDefault: false });
    expect(pinsToSend(p)).toEqual({ ids: undefined, cats: ['c1'] });

    const cats = pinsChanged(p, { cats: ['c2'] });
    expect(cats).toMatchObject({ ids: ['a', 'b'], dirty: true, idsDefault: true, catsDefault: false });
    expect(pinsToSend(cats)).toEqual({ ids: undefined, cats: ['c2'] }); // les articles suivent encore le modèle

    const ids = pinsChanged(p, { ids: ['b'] });
    expect(ids).toMatchObject({ ids: ['b'], idsDefault: false });
    expect(pinsToSend(ids)).toEqual({ ids: ['b'], cats: ['c1'] });

    // Ancien serveur (sans `defaults`) : listes du caissier.
    expect(pinsFromServer({ product_ids: null, category_ids: null })).toEqual({
      ids: null, cats: null, dirty: false, idsDefault: false, catsDefault: false,
    });
  });
});

describe('catégories épinglées (0.33)', () => {
  const cats = [{ id: 'boul', name: 'Boulangerie' }, { id: 'lait', name: 'Crèmerie' }, { id: 'bois', name: 'Boissons' }, { id: 'chips', name: 'Chips' }];
  it('les épinglées en tête dans l’ordre choisi, les autres ensuite comme avant', () => {
    expect(orderCategories(cats, ['chips', 'lait']).map((c) => c.id)).toEqual(['chips', 'lait', 'boul', 'bois']);
    expect(orderCategories(cats, null)).toBe(cats);
    expect(orderCategories(cats, []).map((c) => c.id)).toEqual(['boul', 'lait', 'bois', 'chips']);
    expect(orderCategories(cats, ['inconnue', 'bois']).map((c) => c.id)).toEqual(['bois', 'boul', 'lait', 'chips']);
  });
  it('12 au plus, avec la bonne phrase ; textes', () => {
    const full = Array.from({ length: MAX_CATEGORY_PINS }, (_, i) => `c${i}`);
    expect(togglePinId(full, 'x', MAX_CATEGORY_PINS, 'catégories épinglées', 'une').error).toBe('12 catégories épinglées au plus : détachez-en une d’abord.');
    expect(togglePinId(Array.from({ length: MAX_PINS }, (_, i) => `p${i}`), 'x').error).toBe('24 articles épinglés au plus : détachez-en un d’abord.');
    expect(categoryPinDoneText('Boissons', true)).toMatch(/en tête des catégories/);
    expect(categoryPinDoneText('Boissons', false)).toBe('Catégorie « Boissons » détachée.');
  });
});
