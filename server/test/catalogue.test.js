// Catalogue de départ et règles qui empêchent les doublons : un code-barres = un article, code interne « 29… » pour un
// article sans code fabricant, stock non suivi pour le pain du jour.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { internalBarcode, nextInternalBarcode } from '../src/core.js';
import { get, openDb, run } from '../src/db.js';
import { importCatalogue, parseCatalogue } from '../src/importCatalogue.js';
import { isValidGtin } from '../../pos-caisse/src/lib/barcode.js';
import { line, P1, sale, sessionBody, startServer } from './helpers.js';

const HEADER = ['Code', 'Nom', 'Nom arabe', 'Code-barres', 'Type de code', 'Ancienne référence', 'Catégorie', 'Unité',
  "Prix d'achat (DH)", 'Prix de vente (DH)', 'Stock initial', 'Stock suivi', 'Actif', 'En ligne', 'À vérifier'];
const ROWS = [
  HEADER,
  ['IT0001', 'Pain normal', 'خبز عادي', '2900000000018', 'interne', '', 'Boulangerie & Viennoiserie', 'pièce', '0.65', '1.5', '0', 'non', 'oui', 'oui', ''],
  ['IT0022', 'NatiCrem 200ml', '', '6111024001523', 'fabricant', '', 'Produits laitiers', 'pièce', '', '0', '63', 'oui', 'non', 'non', 'Prix à 0'],
  ['IT0681', 'Knopper 25g', '', '40144559', 'fabricant', '', 'Épicerie sucrée', 'pièce', '4', '5', '12', 'oui', 'oui', 'oui', ''],
  ['IT0681', 'Jnane fraise', '', '6111126001698', 'fabricant', '', 'Épicerie sucrée', 'pièce', '2', '2.5', '3', 'oui', 'oui', 'oui', ''],
  ['IT0900', 'Mauvais code', '', '6111126001690', 'fabricant', '', 'Boissons', 'pièce', '', '3', '1', 'oui', 'oui', 'oui', ''],
];

function freshDb() {
  const db = openDb(':memory:');
  run(db, "INSERT INTO stores (id, name) VALUES ('st_1', 'Supérette')");
  run(db, "INSERT INTO users (id, username, name, role, password_hash, created_at) VALUES ('u_1', 'admin', 'Admin', 'admin', 'x', '2026-01-01T00:00:00Z')");
  return db;
}

describe('code-barres interne', () => {
  test('EAN-13 « 29… » valide, suivant le plus grand déjà attribué', () => {
    assert.equal(internalBarcode(1), '2900000000018');
    assert.ok(isValidGtin(internalBarcode(1)) && isValidGtin(internalBarcode(4242)));
    const db = freshDb();
    assert.equal(nextInternalBarcode(db), internalBarcode(1));
    run(db, `INSERT INTO products (id, code, barcode, name, price_ttc, tva_rate, unit, updated_at) VALUES ('p', 'IT1', ?, 'x', 1, 0, 'unit', '')`, internalBarcode(7));
    assert.equal(nextInternalBarcode(db), internalBarcode(8));
  });

  test('la base refuse deux articles avec le même code-barres', () => {
    const db = freshDb();
    const insert = (id, code) => run(db, `INSERT INTO products (id, code, barcode, name, price_ttc, tva_rate, unit, updated_at)
      VALUES (?, ?, '6111024001523', 'x', 1, 0, 'unit', '')`, id, code);
    insert('a', 'IT1');
    assert.throws(() => insert('b', 'IT2'), /UNIQUE/);
  });
});

describe('import du catalogue de départ', () => {
  test('lecture : code en double et code-barres faux refusés, prix à 0 inactif, pain à stock non suivi', () => {
    const { products, rejected } = parseCatalogue(ROWS);
    assert.deepEqual(products.map((p) => p.code), ['IT0001', 'IT0022', 'IT0681']);
    assert.deepEqual(rejected.map((r) => [r.code, r.reason.split(' (')[0]]), [['IT0681', 'code en double dans le fichier'], ['IT0900', 'code-barres refusé']]);
    const [bread, cream] = products;
    assert.deepEqual([bread.stock_tracked, bread.stock, bread.name_ar, bread.price_ttc], [false, 0, 'خبز عادي', 150]);
    assert.equal(cream.active, false);
  });

  test('import : articles, catégories, stock de départ ; relancé, rien en double ; code-barres déjà pris refusé', () => {
    const db = freshDb();
    const { products } = parseCatalogue(ROWS);
    const first = importCatalogue(db, { products, storeId: 'st_1', userId: 'u_1' });
    assert.deepEqual([first.created, first.categories, first.stockLines], [3, 3, 2]);
    assert.equal(get(db, "SELECT quantity FROM stock s JOIN products p ON p.id = s.product_id WHERE p.code = 'IT0681'").quantity, 12000);
    assert.equal(get(db, "SELECT stock_tracked FROM products WHERE code = 'IT0001'").stock_tracked, 0);
    const again = importCatalogue(db, { products, storeId: 'st_1', userId: 'u_1' });
    assert.deepEqual([again.created, again.skipped], [0, 3]);
    const clash = importCatalogue(db, { products: [{ ...products[2], code: 'IT9999' }], storeId: 'st_1', userId: 'u_1' });
    assert.deepEqual(clash.barcodeTaken, [{ code: 'IT9999', barcode: '40144559', owner: 'IT0681' }]);
  });
});

describe('back-office, caisse et ventes', () => {
  let srv;
  let admin;
  before(async () => {
    srv = await startServer();
    admin = await srv.login('admin');
  });
  after(() => srv.close());

  const body = (extra) => ({ name: 'Msemen maison', price_ttc: 300, tva_rate: 0, unit: 'unit', stock_alert: 0, ...extra });

  test('article créé sans code-barres : code interne attribué ; même code-barres refusé avec l’article qui le porte', async () => {
    const created = await admin.post('/admin/products', body({ code: 'IT7001' }));
    assert.equal(created.status, 201);
    assert.match(created.body.barcode, /^29\d{11}$/);
    const clash = await admin.post('/admin/products', body({ code: 'IT7002', barcode: created.body.barcode }));
    assert.equal(clash.status, 409);
    assert.equal(clash.body.error.code, 'BARCODE_TAKEN');
    assert.match(clash.body.error.message, /IT7001/);
    const atRegister = await admin.post('/products', body({ store_id: 'st_1', barcode: created.body.barcode }));
    assert.equal(atRegister.status, 409);
  });

  test('stock non suivi : vente sans mouvement ni signalement de rupture', async () => {
    const created = await admin.post('/admin/products', body({ code: 'IT7003', stock_tracked: false }));
    assert.equal(created.status, 201);
    assert.equal(created.body.stock_tracked, false);
    const session = sessionBody();
    assert.equal((await admin.post('/cash-sessions', session)).status, 201);
    const bread = { ...P1, id: created.body.id, name: 'Msemen maison', price_ttc: 300 };
    const res = await admin.post('/sales', sale({ session, lines: [line(bread, 25)], payments: [{ method: 'cash', amount: 7500 }] }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.stock_warning, false);
    assert.equal(get(srv.db, 'SELECT COUNT(*) AS n FROM stock_moves WHERE product_id = ?', created.body.id).n, 0);
    assert.equal(get(srv.db, 'SELECT COUNT(*) AS n FROM out_of_stock_lines WHERE product_id = ?', created.body.id).n, 0);
    const listed = (await admin.get('/products?store_id=st_1')).body.find((p) => p.id === created.body.id);
    assert.equal(listed.stock_tracked, false);
  });
});
