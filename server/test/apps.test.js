// Caisse et back-office servis par le serveur (src/apps.js) : en-têtes de cache.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';
import { serveApps } from '../src/apps.js';

let server;
let base;
before(async () => {
  const root = mkdtempSync(join(tmpdir(), 'pos-apps-'));
  mkdirSync(join(root, 'pos-caisse/dist/assets'), { recursive: true });
  writeFileSync(join(root, 'pos-caisse/dist/index.html'), '<!doctype html><title>Caisse</title>');
  writeFileSync(join(root, 'pos-caisse/dist/sw.js'), 'self.x = 1;');
  writeFileSync(join(root, 'pos-caisse/dist/assets/index-AbC123.js'), 'console.log(1);');
  const app = express();
  serveApps(app, root);
  server = app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('fichiers construits gardés un an ; page et service worker toujours revérifiés', async () => {
  const asset = await fetch(`${base}/caisse/assets/index-AbC123.js`);
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  for (const path of ['/caisse/', '/caisse/sw.js', '/caisse/une-page']) {
    const res = await fetch(base + path);
    assert.equal(res.headers.get('cache-control'), 'no-cache', path);
  }
});

test('le VPS compresse les réponses (Traefik, deploy/compose.yaml)', () => {
  const compose = readFileSync(new URL('../deploy/compose.yaml', import.meta.url), 'utf8');
  assert.match(compose, /traefik\.http\.middlewares\.pos-compress\.compress=true/);
  assert.match(compose, /traefik\.http\.routers\.pos\.middlewares=pos-compress/);
});

test('versions précompressées : brotli, sinon gzip, sinon le fichier ; toujours le bon type', async () => {
  const { precompress } = await import('../src/precompress.js');
  const { serveApps: serve } = await import('../src/apps.js');
  const root = mkdtempSync(join(tmpdir(), 'pos-apps-br-'));
  mkdirSync(join(root, 'pos-caisse/dist/assets'), { recursive: true });
  const js = `const produits = ${JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ id: i, nom: `Article ${i}` })))};`;
  writeFileSync(join(root, 'pos-caisse/dist/index.html'), `<!doctype html><title>Caisse</title>${'<p>x</p>'.repeat(300)}`);
  writeFileSync(join(root, 'pos-caisse/dist/assets/app-X1.js'), js);
  writeFileSync(join(root, 'pos-caisse/dist/assets/petit-X2.js'), 'console.log(1);');
  const stats = precompress(join(root, 'pos-caisse/dist'));
  assert.equal(stats.files, 2); // le petit fichier n'est pas compressé
  assert.ok(stats.brotli < stats.before / 5);
  const app = express();
  serve(app, root);
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((ok) => srv.once('listening', ok));
  const url = `http://127.0.0.1:${srv.address().port}/caisse`;
  try {
    for (const [accept, encoding] of [['br, gzip', 'br'], ['gzip, deflate', 'gzip'], ['gzip, br;q=0', 'gzip'], ['identity', null]]) {
      const res = await fetch(`${url}/assets/app-X1.js`, { headers: { 'accept-encoding': accept } });
      assert.equal(res.headers.get('content-encoding'), encoding, accept);
      assert.match(res.headers.get('content-type'), /javascript/);
      assert.match(res.headers.get('vary'), /Accept-Encoding/);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
      assert.equal(await res.text(), js); // fetch décompresse : le contenu est bien celui d'origine
    }
    const page = await fetch(`${url}/une-page`, { headers: { 'accept-encoding': 'br' } });
    assert.equal(page.headers.get('content-encoding'), 'br');
    assert.match(page.headers.get('content-type'), /html/);
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    const small = await fetch(`${url}/assets/petit-X2.js`, { headers: { 'accept-encoding': 'br' } });
    assert.equal(small.headers.get('content-encoding'), null);
    assert.equal((await fetch(`${url}/assets/ancien-Z9.js`)).status, 404); // pas la page à la place d'un script
    assert.equal((await fetch(`${url}/assets/app-X1.js.br`)).status, 404);
    assert.equal((await fetch(`${url}/..%2f..%2fpackage.json`)).status, 404);
    const bare = await fetch(url, { redirect: 'manual' });
    assert.equal(bare.status, 301);
    assert.equal(bare.headers.get('location'), '/caisse/');
  } finally {
    srv.close();
  }
});
