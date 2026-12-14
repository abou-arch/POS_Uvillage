// Fiche officielle d'un article (Open Food Facts via BreakLine) : nettoyage, cache, remplissage en arrière-plan, repère
// ✨ de la liste, photo officielle reprise. Rien n'est appliqué tout seul ; les prix sont pour information.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { seedDemo } from '../src/seed.js';
import { savePhoto } from '../src/photos.js';
import {
  cachedSheet, cleanPrices, cleanSheet, downloadImage, fillOne, nextToFill, officialFor, officialImage, officialNames,
} from '../src/official.js';
import { testData } from './helpers.js';

const NUTELLA = '3017620422003';
const COLA = '5449000000996';
const IMG = 'https://images.openfoodfacts.org/images/products/301/762/042/2003/front_fr.jpg';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a6e00000000049454e44ae426082', 'hex');

const SHEET = {
  name: 'Ferrero Nutella 400 g', brand: 'Ferrero', quantity: '400 g', image_url: IMG, category_hint: 'Pâtes à tartiner',
  source: 'openfoodfacts', description: 'Pâte à tartiner aux noisettes', ingredients: 'Sucre, huile de palme',
  allergens: ['Milk', 'Nuts', 'Milk'], nutriscore: 'E', origins: 'Italie', labels: ['Green dot'],
};

let db;
let server;
let base;
let token;
let fetched = [];
let photos;
before(async () => {
  db = openDb(':memory:');
  await seedDemo(db, { pinIterations: 1000, data: testData });
  photos = { dir: mkdtempSync(join(tmpdir(), 'pos-official-')), publicUrl: 'http://pos.test' };
  const fakeFetch = async (url) => {
    fetched.push(url);
    return new Response(PNG, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': String(PNG.length) } });
  };
  server = createApp({ db, pinIterations: 1000, photos, officialFetch: fakeFetch }).listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  base = `http://127.0.0.1:${server.address().port}/api`;
  token = (await (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' }) })).json()).token;
});
after(() => new Promise((ok) => server.close(ok)));

const call = async (method, path) => {
  const res = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: await res.json() };
};
const send = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const fileOf = (url) => join(photos.dir, url.slice(url.lastIndexOf('/') + 1));
const products = () => db.prepare('SELECT id, name FROM products WHERE active = 1 ORDER BY id LIMIT 3').all();

test('nettoyage : fiche, adresses de photo, prix en centimes', () => {
  const s = cleanSheet(SHEET);
  assert.equal(s.name, 'Ferrero Nutella 400 g');
  assert.deepEqual(s.allergens, ['Milk', 'Nuts']);
  assert.equal(s.nutriscore, 'e');
  assert.equal(cleanSheet({ ...SHEET, image_url: 'https://evil.example.com/x.jpg' }).image_url, null);
  assert.equal(cleanSheet({ name: '  ' }), null);
  assert.equal(officialImage('http://images.openfoodfacts.org/x.jpg'), null);
  assert.equal(officialImage('https://images.openfoodfacts.org:8443/x.jpg'), null);
  assert.deepEqual(cleanPrices([
    { amount_cents: 3850, currency: 'mad', date: '2026-10-01', place: 'Rabat' },
    { amount_cents: 3.5, currency: 'EUR' }, { amount_cents: 100, currency: 'EURO' }, { amount_cents: -1, currency: 'EUR' },
  ]), [{ amount_cents: 3850, currency: 'MAD', date: '2026-10-01', place: 'Rabat' }]);
});

test('fiche demandée une fois puis gardée ; panne non gardée ; BreakLine ancien : fiche courte', async () => {
  let calls = 0;
  const bridge = { official: async () => { calls += 1; return { sheet: SHEET, prices: [{ amount_cents: 3850, currency: 'MAD' }] }; } };
  const now = new Date('2026-12-14T10:00:00Z');
  const first = await officialFor(db, bridge, NUTELLA, { now });
  assert.equal(first.sheet.name, 'Ferrero Nutella 400 g');
  assert.equal(first.prices[0].amount_cents, 3850);
  await officialFor(db, bridge, NUTELLA, { now });
  assert.equal(calls, 1);
  assert.equal(cachedSheet(db, NUTELLA, new Date('2027-02-01T00:00:00Z')), undefined); // plus de 30 jours : redemandée

  const down = { official: async () => { throw Object.assign(new Error('réseau'), { status: 0 }); } };
  assert.equal(await officialFor(db, down, COLA, { now }), null);
  assert.equal(cachedSheet(db, COLA, now), undefined);

  const old = {
    official: async () => { throw Object.assign(new Error('introuvable'), { status: 404 }); },
    lookup: async () => ({ suggestion: { name: 'Coca-Cola 33 cl', image_url: IMG, source: 'openfoodfacts' } }),
  };
  const short = await officialFor(db, old, COLA, { now });
  assert.equal(short.sheet.name, 'Coca-Cola 33 cl');
  assert.equal(short.sheet.description, null);
  assert.deepEqual(short.prices, []);
});

test('remplissage en arrière-plan : vrais codes-barres seulement, et le repère ✨ quand le nom diffère', async () => {
  const [a, b, c] = products();
  db.prepare('UPDATE products SET barcode = ? WHERE id = ?').run(NUTELLA, a.id);
  db.prepare('UPDATE products SET barcode = ? WHERE id = ?').run('2100123004508', b.id); // étiquette de balance : jamais
  db.prepare("UPDATE products SET barcode = ?, name = 'Ferrero Nutella 400 g' WHERE id = ?").run(null, c.id);
  db.exec('DELETE FROM official_sheets');
  const asked = [];
  const bridge = { official: async (code) => { asked.push(code); return { sheet: SHEET, prices: [] }; } };
  const now = new Date('2026-12-14T10:00:00Z');
  assert.equal(await fillOne(db, bridge, now), NUTELLA);
  assert.equal(nextToFill(db, now), null); // rien d'autre à chercher (balance ignorée, fiche récente)
  assert.equal(await fillOne(db, bridge, now), null);
  assert.deepEqual(asked, [NUTELLA]);
  assert.deepEqual(officialNames(db), { [a.id]: 'Ferrero Nutella 400 g' });
  db.prepare("UPDATE products SET name = 'FERRERO NUTELLA 400 G' WHERE id = ?").run(a.id);
  assert.deepEqual(officialNames(db), {}); // même nom (majuscules près) : pas de repère
  assert.equal(await fillOne(null, null), null); // BreakLine non relié : rien
});

test('routes : fiche d’un article, code non cherchable, repères, photo officielle reprise', async () => {
  const [a, b] = products();
  db.prepare("UPDATE products SET name = 'NUTELLA 400' WHERE id = ?").run(a.id);
  const sheet = await call('GET', `/admin/products/${a.id}/official`);
  assert.equal(sheet.status, 200);
  assert.equal(sheet.body.sheet.name, 'Ferrero Nutella 400 g'); // depuis la fiche gardée (BreakLine non relié ici)
  assert.equal((await call('GET', `/admin/products/${b.id}/official`)).body.lookable, false);
  assert.equal((await call('GET', '/admin/official-names')).body[a.id], 'Ferrero Nutella 400 g');
  assert.equal((await call('GET', '/admin/products/nope/official')).status, 404);

  const photo = await call('POST', `/admin/products/${a.id}/official-photo`);
  assert.equal(photo.status, 200, JSON.stringify(photo.body));
  assert.equal(photo.body.status, 'saved');
  assert.deepEqual(fetched, [IMG]);
  assert.match(db.prepare('SELECT image_url FROM products WHERE id = ?').get(a.id).image_url, /^http:\/\/pos\.test\/photos\//);
  assert.equal(db.prepare('SELECT name FROM products WHERE id = ?').get(a.id).name, 'NUTELLA 400'); // le nom ne bouge pas
  assert.equal((await call('POST', `/admin/products/${b.id}/official-photo`)).status, 404);
});

test('téléchargement : hôte refusé, réponse en erreur, photo trop lourde', async () => {
  await assert.rejects(downloadImage('https://evil.example.com/x.jpg', async () => assert.fail('jamais appelé')), /non autorisée/);
  await assert.rejects(downloadImage(IMG, async () => new Response('x', { status: 404 })), /HTTP 404/);
  await assert.rejects(downloadImage(IMG, async () => new Response('x', { headers: { 'Content-Length': String(9e6) } })), /trop lourde/);
});

test('« Utiliser » le nom puis y revenir, même plus tard ; jamais d’écrasement d’une modification à la main', async () => {
  const [a] = products();
  db.prepare("UPDATE products SET name = 'NUTELLA 400', source = NULL WHERE id = ?").run(a.id);
  const used = await send('POST', `/admin/products/${a.id}/official-use`, { field: 'name' });
  assert.equal(used.status, 200, JSON.stringify(used.body));
  assert.equal(used.body.name, 'Ferrero Nutella 400 g');
  assert.equal(used.body.uses.name.previous, 'NUTELLA 400');
  assert.equal(used.body.uses.name.revertible, true);
  await send('POST', `/admin/products/${a.id}/official-use`, { field: 'name' }); // déjà pareil : la valeur d'avant reste
  const later = await call('GET', `/admin/products/${a.id}/official`); // « plus tard », après rechargement
  assert.equal(later.body.uses.name.previous, 'NUTELLA 400');
  const back = await send('POST', `/admin/products/${a.id}/official-revert`, { field: 'name' });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.name, 'NUTELLA 400');
  assert.equal(back.body.uses.name, undefined);
  assert.equal((await send('POST', `/admin/products/${a.id}/official-revert`, { field: 'name' })).status, 404);

  await send('POST', `/admin/products/${a.id}/official-use`, { field: 'name' });
  db.prepare("UPDATE products SET name = 'Nutella pot' WHERE id = ?").run(a.id); // changé à la main ensuite
  assert.equal((await call('GET', `/admin/products/${a.id}/official`)).body.uses.name.revertible, false);
  const refused = await send('POST', `/admin/products/${a.id}/official-revert`, { field: 'name' });
  assert.equal(refused.status, 409);
  assert.equal(db.prepare('SELECT name FROM products WHERE id = ?').get(a.id).name, 'Nutella pot');
  assert.equal((await send('POST', `/admin/products/${a.id}/official-use`, { field: 'photo' })).status, 400);
});

test('« Utiliser » la catégorie (même nom chez vous) puis y revenir', async () => {
  const [a] = products();
  const before = db.prepare('SELECT category_id FROM products WHERE id = ?').get(a.id).category_id;
  assert.equal((await send('POST', `/admin/products/${a.id}/official-use`, { field: 'category' })).status, 404); // pas de catégorie de ce nom
  db.prepare("INSERT INTO categories (id, name) VALUES ('cat_tartiner', 'PATES A TARTINER')").run();
  const used = await send('POST', `/admin/products/${a.id}/official-use`, { field: 'category' });
  assert.equal(used.status, 200, JSON.stringify(used.body));
  assert.equal(used.body.category_id, 'cat_tartiner');
  assert.equal(used.body.uses.category.previous, before);
  const back = await send('POST', `/admin/products/${a.id}/official-revert`, { field: 'category' });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.category_id, before);
});

test('photo officielle : l’ancienne est gardée (fichier compris) et revient ; changée à la main : le fichier gardé part', async () => {
  const [c] = products(); // code-barres NUTELLA (tests précédents)
  const product = db.prepare('SELECT id, code, name, barcode, image_url FROM products WHERE id = ?').get(c.id);
  const mine = savePhoto(db, photos, product, Buffer.concat([PNG, Buffer.from('mienne')])).image_url;
  const used = await call('POST', `/admin/products/${c.id}/official-photo`);
  assert.equal(used.status, 200, JSON.stringify(used.body));
  assert.equal(used.body.uses.photo.previous, mine);
  const official = used.body.image_url;
  assert.notEqual(official, mine);
  assert.ok(existsSync(fileOf(mine)), 'ancienne photo gardée');
  const back = await send('POST', `/admin/products/${c.id}/official-revert`, { field: 'photo' });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.image_url, mine);
  assert.ok(existsSync(fileOf(mine)));
  assert.ok(!existsSync(fileOf(official)), 'la photo officielle part au retour');
  assert.ok(db.prepare('SELECT image_updated_at FROM products WHERE id = ?').get(c.id).image_updated_at); // datée : BreakLine la reprend

  await call('POST', `/admin/products/${c.id}/official-photo`);
  const now = db.prepare('SELECT id, code, name, barcode, image_url FROM products WHERE id = ?').get(c.id);
  savePhoto(db, photos, now, Buffer.concat([PNG, Buffer.from('nouvelle')])); // envoyée à la main
  assert.ok(!existsSync(fileOf(mine)), 'plus de retour possible : le fichier gardé part');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM official_uses WHERE product_id = ? AND field = 'image_url'").get(c.id).n, 0);
});
