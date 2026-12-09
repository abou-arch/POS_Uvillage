// Inventaire à la douchette (POST /admin/inventories/:id/scan) : chaque scan compte une pièce, un code inconnu est associé
// à un article sans code (articles repris de Falcon), les étiquettes de balance et les articles au kg sont refusés.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { line, P1, sale, sessionBody, startServer } from './helpers.js';

const NUTELLA = '3017620422003'; // EAN-13 valide, porté par aucun article de la démonstration
let srv;
let manager;
let cashier;
let inv;

before(async () => {
  srv = await startServer();
  manager = await srv.login('responsable');
  cashier = await srv.login('caissier');
  // p_2 (BAGUETTE) simule un article repris de Falcon : sans code-barres.
  srv.db.prepare("UPDATE products SET barcode = NULL WHERE id = 'p_2'").run();
  inv = (await manager.post('/admin/inventories', { store_id: 'st_1', name: 'Inventaire à la douchette' })).body;
});
after(() => srv.close());

const scan = (body) => manager.post(`/admin/inventories/${inv.id}/scan`, body);
const stockOf = async (productId) => (await manager.get(`/admin/products/${productId}`)).body.product.stock_by_store.st_1 ?? 0;

describe('inventaire à la douchette', () => {
  test('chaque scan ajoute une pièce ; une quantité par scan ; −1 corrige ; jamais sous 0', async () => {
    const barcode = '6110000000011'; // PAIN NORMAL (p_1)
    const first = await scan({ barcode });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.row.product_id, P1.id);
    assert.equal(first.body.row.counted, 1);
    assert.equal(first.body.row.barcode, barcode);
    assert.equal((await scan({ barcode, quantity: 12 })).body.row.counted, 13); // un carton de 12
    assert.equal((await scan({ barcode, quantity: -1 })).body.row.counted, 12);
    assert.equal((await scan({ barcode, quantity: -99 })).status, 400);
    assert.equal((await scan({ barcode, quantity: 1.5 })).status, 400);
    assert.equal((await scan({ barcode, quantity: 0 })).status, 400);
    assert.equal((await scan({ barcode: ` ${barcode.slice(0, 6)} ${barcode.slice(6)} ` })).body.row.counted, 13); // espaces de la douchette
  });

  test('le stock théorique est celui du premier scan : une vente pendant le comptage ne crée pas de faux écart', async () => {
    const before = await stockOf(P1.id);
    const expected = (await manager.get(`/admin/inventories/${inv.id}`)).body.rows.find((r) => r.product_id === P1.id).expected;
    // Un client achète un pain pendant qu'on compte le rayon (le responsable tient la caisse 2 du magasin test).
    const session = sessionBody('st_1', 'reg_2', 'u_3');
    assert.equal((await manager.post('/cash-sessions', session)).status, 201);
    const sold = await manager.post('/sales', sale({ session, cashier_id: 'u_3', lines: [line(P1, 1)], payments: [{ method: 'cash', amount: 150 }] }));
    assert.equal(sold.status, 201, JSON.stringify(sold.body));
    const row = (await scan({ barcode: '6110000000011' })).body.row;
    assert.equal(row.expected, expected); // inchangé
    assert.equal(await stockOf(P1.id), before - 1);
  });

  test('code inconnu : 404 avec le code, puis associé à un article sans code et compté en une fois', async () => {
    const unknown = await scan({ barcode: NUTELLA });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error.code, 'UNKNOWN_BARCODE');
    assert.equal(unknown.body.error.details.barcode, NUTELLA);
    const done = await scan({ barcode: NUTELLA, product_id: 'p_2' });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.associated, true);
    assert.equal(done.body.row.barcode, NUTELLA);
    assert.equal(done.body.row.counted, 1);
    // Le code est désormais celui de l'article : le scan suivant le reconnaît, la caisse aussi.
    assert.equal((await scan({ barcode: NUTELLA })).body.row.counted, 2);
    assert.equal((await manager.get('/admin/products/p_2')).body.product.barcode, NUTELLA);
  });

  test('association refusée : article qui a déjà un code, code déjà pris, article inconnu', async () => {
    const other = '96385074'; // EAN-8 valide
    const taken = await scan({ barcode: other, product_id: P1.id });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, 'BARCODE_ALREADY_SET');
    const clash = await scan({ barcode: '6110000000011', product_id: 'p_2' });
    assert.equal(clash.status, 409);
    assert.equal(clash.body.error.code, 'BARCODE_TAKEN');
    assert.equal((await scan({ barcode: other, product_id: 'p_inconnu' })).status, 404);
    // Rien n'a été associé ni compté par ces refus.
    assert.equal((await manager.get(`/admin/products/${P1.id}`)).body.product.barcode, '6110000000011');
  });

  test('étiquette de balance et article au kg refusés, code mal lu refusé', async () => {
    const label = await scan({ barcode: '2100100000004' });
    assert.equal(label.status, 422);
    assert.equal(label.body.error.code, 'SCALE_LABEL');
    srv.db.prepare("UPDATE products SET barcode = '96385074' WHERE id = 'p_20'").run(); // OLIVES NOIRES, au kg
    const weighed = await scan({ barcode: '96385074' });
    assert.equal(weighed.status, 422);
    assert.equal(weighed.body.error.code, 'WEIGHED_ITEM');
    assert.equal((await scan({ barcode: '3017620422004' })).status, 400); // clé de contrôle fausse
  });

  test('la validation applique les comptages faits à la douchette', async () => {
    const before = await stockOf(P1.id);
    const row = (await manager.get(`/admin/inventories/${inv.id}`)).body.rows.find((r) => r.product_id === P1.id);
    const res = await manager.post(`/admin/inventories/${inv.id}/validate`, {});
    assert.equal(res.status, 200);
    assert.equal(await stockOf(P1.id), before + (row.counted - row.expected));
    assert.equal((await scan({ barcode: '6110000000011' })).status, 409); // inventaire terminé
  });

  test('réservé au back-office', async () => {
    const res = await cashier.post(`/admin/inventories/${inv.id}/scan`, { barcode: '6110000000011' });
    assert.equal(res.status, 403);
  });
});
