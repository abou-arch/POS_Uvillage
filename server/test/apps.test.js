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
