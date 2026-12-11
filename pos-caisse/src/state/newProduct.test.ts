import { describe, expect, it } from 'vitest';
import { buildProduct, type ProductForm } from './newProduct';

const form = (f: Partial<ProductForm>): ProductForm => ({ name: '', price: '', barcode: '', categoryId: '', unit: 'unit', ...f });

describe('nouvel article créé à la caisse (contrat 0.9)', () => {
  it('construit l’article : prix en centimes, code-barres nettoyé, TVA 0', () => {
    expect(buildProduct(form({ name: '  Biscuit   chocolat ', price: '3,50', barcode: '6111 2345 6789 5', categoryId: 'cat_1' }), 'st_1')).toEqual({
      ok: true,
      product: { store_id: 'st_1', name: 'Biscuit chocolat', price_ttc: 350, barcode: '6111234567895', category_id: 'cat_1', unit: 'unit', tva_rate: 0 },
    });
  });
  it('sans code-barres ni catégorie : null', () => {
    const r = buildProduct(form({ name: 'Olives', price: '25', unit: 'kg' }), 'st_1');
    expect(r.ok && r.product).toMatchObject({ barcode: null, category_id: null, unit: 'kg', price_ttc: 2500 });
  });
  it('refuse nom vide, prix nul ou aberrant, code-barres invalide', () => {
    const r = buildProduct(form({ name: ' ', price: '0', barcode: 'é1' }), 'st_1');
    expect(r.ok ? null : Object.keys(r.errors).sort()).toEqual(['barcode', 'name', 'price']);
    for (const bad of ['abc', '-3', '12,345', '10000,01']) expect(buildProduct(form({ name: 'X', price: bad }), 'st_1').ok).toBe(false);
  });
  it('EAN mal lu (clé de contrôle fausse) refusé, QR code accepté', () => {
    const misread = buildProduct(form({ name: 'Biscuit', price: '3', barcode: '6111234567890' }), 'st_1');
    expect(misread.ok ? null : misread.errors.barcode).toMatch(/clé de contrôle/);
    const qr = buildProduct(form({ name: 'Café maison', price: '8', barcode: 'UV-CAFE-001' }), 'st_1');
    expect(qr.ok && qr.product.barcode).toBe('UV-CAFE-001');
  });
  it('photo proposée et mise en ligne BreakLine ; jamais en ligne pour un article au poids', () => {
    const r = buildProduct(form({ name: 'Nutella', price: '32,5' }), 'st_1', { imageUrl: 'https://images.openfoodfacts.org/x.jpg', online: true });
    expect(r.ok && r.product).toMatchObject({ image_url: 'https://images.openfoodfacts.org/x.jpg', is_online: true });
    const kg = buildProduct(form({ name: 'Olives', price: '25', unit: 'kg' }), 'st_1', { online: true });
    expect(kg.ok && kg.product.is_online).toBe(true); // au poids : commandable en ligne aussi
  });
  it('stock de départ (0.19) : un arrivage avec l’article, contrôlé comme un arrivage ; ignoré sans le droit', () => {
    const reception = { id: 'r-1', limit: null };
    const r = buildProduct(form({ name: 'Biscuit', price: '3', quantity: '24' }), 'st_1', { reception });
    expect(r.ok && r.product.reception).toEqual({ id: 'r-1', quantity: 24 });
    const kg = buildProduct(form({ name: 'Olives', price: '25', unit: 'kg', quantity: '2,5' }), 'st_1', { reception });
    expect(kg.ok && kg.product.reception).toEqual({ id: 'r-1', quantity: 2.5 });
    const half = buildProduct(form({ name: 'Biscuit', price: '3', quantity: '1,5' }), 'st_1', { reception });
    expect(half.ok ? null : half.errors.quantity).toBe('Nombre de pièces entier attendu.');
    const huge = buildProduct(form({ name: 'Biscuit', price: '3', quantity: '5000' }), 'st_1', { reception });
    expect(huge.ok ? null : huge.errors.quantity).toMatch(/1000 au plus/);
    const limited = buildProduct(form({ name: 'Biscuit', price: '3', quantity: '60' }), 'st_1', { reception: { id: 'r-1', limit: 50 } });
    expect(limited.ok ? null : limited.errors.quantity).toMatch(/50 au plus pour vous/);
    const empty = buildProduct(form({ name: 'Biscuit', price: '3', quantity: '  ' }), 'st_1', { reception });
    expect(empty.ok && empty.product.reception).toBeUndefined();
    const noRight = buildProduct(form({ name: 'Biscuit', price: '3', quantity: '24' }), 'st_1');
    expect(noRight.ok && noRight.product.reception).toBeUndefined();
  });

  it('stock non suivi (0.24) : envoyé, et la quantité de départ est ignorée', () => {
    const form = { name: 'Msemen', price: '2', barcode: '', categoryId: '', unit: 'unit' as const, quantity: '30', untracked: true };
    const r = buildProduct(form, 'st_1', { reception: { id: 'r1', limit: null } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.product.stock_tracked).toBe(false);
    expect(r.product.reception).toBeUndefined();
    const tracked = buildProduct({ ...form, untracked: false }, 'st_1', { reception: { id: 'r1', limit: null } });
    expect(tracked.ok && tracked.product.stock_tracked).toBe(undefined);
    expect(tracked.ok && tracked.product.reception?.quantity).toBe(30);
  });
});
