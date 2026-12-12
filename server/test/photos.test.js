// Photos des articles (contrat 0.15) : envoi par code-barres ou code article, adresse publique, remplacement, retrait.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { get } from '../src/db.js';
import { findProduct, OWN_PHOTO, photoType } from '../src/photos.js';
import { startServer } from './helpers.js';

let srv;
let manager;
before(async () => {
  srv = await startServer();
  manager = await srv.login('responsable');
});
after(() => srv.close());

const jpeg = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, n)]);
const put = (key, body, { token = manager.token, type = 'image/jpeg' } = {}) => fetch(`${srv.base}/admin/photos/${encodeURIComponent(key)}`, {
  method: 'PUT', headers: { 'Content-Type': type, Authorization: `Bearer ${token}` }, body,
});

test('photo envoyée par code-barres : enregistrée, servie, dans image_url ; la même photo ne change rien', async () => {
  const res = await put('6110000000011.jpg', jpeg(1));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.product_id, 'p_1');
  assert.equal(body.status, 'saved');
  assert.match(body.image_url, OWN_PHOTO);
  assert.equal(get(srv.db, 'SELECT image_url FROM products WHERE id = ?', 'p_1').image_url, body.image_url);
  const served = await fetch(body.image_url);
  assert.equal(served.status, 200);
  assert.match(served.headers.get('cache-control') ?? '', /immutable/);
  assert.equal(Buffer.from(await served.arrayBuffer()).length, jpeg(1).length);
  assert.equal((await (await put('6110000000011', jpeg(1))).json()).status, 'unchanged');
  assert.equal((await fetch(body.image_url.replace(/-[0-9a-f]{12}/, '-000000000000'))).status, 404);
  // ?keep=1 : la photo déjà là est gardée
  const kept = await fetch(`${srv.base}/admin/photos/6110000000011?keep=1`, {
    method: 'PUT', headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${manager.token}` }, body: jpeg(9),
  });
  assert.deepEqual([(await kept.json()).status, get(srv.db, 'SELECT image_url FROM products WHERE id = ?', 'p_1').image_url], ['kept', body.image_url]);
});

test('nouvelle photo : nouvelle adresse, l’ancienne est effacée ; code article accepté ; retrait', async () => {
  const first = (await (await put('IT0001', jpeg(2))).json()).image_url;
  const second = (await (await put('IT0001.jpg', jpeg(3))).json()).image_url;
  assert.notEqual(first, second);
  const files = readdirSync(srv.photos.dir).filter((f) => f.startsWith('p_1-'));
  assert.deepEqual(files, [second.split('/').pop()]);
  const removed = await fetch(`${srv.base}/admin/products/p_1/photo`, { method: 'DELETE', headers: { Authorization: `Bearer ${manager.token}` } });
  assert.equal(removed.status, 204);
  assert.equal(get(srv.db, 'SELECT image_url FROM products WHERE id = ?', 'p_1').image_url, null);
  assert.equal(existsSync(join(srv.photos.dir, second.split('/').pop())), false);
});

test('refus : article inconnu, fichier qui n’est pas une photo, caissier', async () => {
  const unknown = await put('9999999999994.jpg', jpeg(4));
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, 'PRODUCT_UNKNOWN');
  const fake = await put('6110000000011', Buffer.from('<html>pas une photo</html>'));
  assert.equal((await fake.json()).error.code, 'NOT_AN_IMAGE');
  const cashier = await srv.login('caissier');
  assert.equal((await put('6110000000011', jpeg(5), { token: cashier.token })).status, 403);
});

test('reconnaissance du fichier et du format', () => {
  assert.equal(findProduct(srv.db, '6110000000011 (2).JPG')?.id, 'p_1');
  assert.equal(findProduct(srv.db, 'it0001.webp')?.id, 'p_1');
  assert.equal(findProduct(srv.db, 'inconnu.jpg'), null);
  assert.equal(photoType(Buffer.from('RIFF0000WEBPVP8 ', 'latin1')), 'webp');
  assert.equal(photoType(Buffer.from('GIF89a')), null);
});

test('photo d’une catégorie (0.27) : enregistrée, envoyée aux caisses, remplacée puis retirée', async () => {
  const cat = srv.db.prepare('SELECT id FROM categories ORDER BY id LIMIT 1').get().id;
  const putCat = (body, token = manager.token) => fetch(`${srv.base}/admin/categories/${cat}/photo`, {
    method: 'PUT', headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${token}` }, body,
  });
  const first = await putCat(jpeg(11));
  assert.equal(first.status, 200);
  const url = (await first.json()).image_url;
  assert.match(url, OWN_PHOTO);
  const cashier = await srv.login('caissier');
  assert.equal((await cashier.get('/categories')).body.find((c) => c.id === cat).image_url, url);
  assert.equal((await (await fetch(url)).arrayBuffer()).byteLength, jpeg(11).length);
  const second = (await (await putCat(jpeg(12))).json()).image_url;
  assert.notEqual(second, url);
  assert.equal(existsSync(join(srv.photos.dir, url.split('/').pop())), false); // l'ancienne photo est effacée
  assert.equal(existsSync(join(srv.photos.dir, second.split('/').pop())), true);
  assert.equal((await putCat(jpeg(13), cashier.token)).status, 403);
  assert.equal((await putCat(Buffer.from('<html>'))).status, 422);
  const removed = await fetch(`${srv.base}/admin/categories/${cat}/photo`, { method: 'DELETE', headers: { Authorization: `Bearer ${manager.token}` } });
  assert.equal(removed.status, 204);
  assert.equal(get(srv.db, 'SELECT image_url FROM categories WHERE id = ?', cat).image_url, null);
  assert.equal((await fetch(`${srv.base}/admin/categories/cat_inconnue/photo`, {
    method: 'PUT', headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${manager.token}` }, body: jpeg(1),
  })).status, 404);
});
