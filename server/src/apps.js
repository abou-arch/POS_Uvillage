// Caisse et back-office servis par le serveur lui-même (SERVE_APPS=1) : une seule adresse pour tout
// (tunnel trycloudflare provisoire, puis Hostinger), sans CORS. Les deux sont construits avec
// `npm run build:tunnel` (API relative /api, voir pos-caisse/.env.tunnel et back-office/.env.tunnel).
//   /caisse/  pos-caisse/dist      /admin/  back-office/dist      /  renvoie vers /caisse/
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';

/**
 * @param {import('express').Express} app
 * @param {string} repoRoot dossier qui contient pos-caisse/ et back-office/
 * @returns {string[]} les applications servies
 */
export function serveApps(app, repoRoot) {
  const served = [];
  for (const [path, dir] of [['/caisse', 'pos-caisse/dist'], ['/admin', 'back-office/dist']]) {
    const root = resolve(repoRoot, dir);
    const index = resolve(root, 'index.html');
    if (!existsSync(index)) {
      console.warn(`${path}/ non servi : ${dir}/index.html absent (npm run build:tunnel dans ${dir.split('/')[0]}/).`);
      continue;
    }
    app.use(path, express.static(root, {
      index: 'index.html',
      // index.html et le service worker toujours revérifiés : une nouvelle version est vue au rechargement suivant.
      setHeaders: (res, file) => {
        if (/(index\.html|sw\.js|manifest\.webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
        // Fichiers construits (assets/nom-empreinte.js) : leur nom change à chaque version, ils ne changent jamais.
        // Gardés un an : le navigateur ne redemande plus rien au serveur pour eux.
        else if (/[\\/]assets[\\/]/.test(file)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    // Toute autre page de l'application : index.html (applications d'une seule page).
    app.get(`${path}/*rest`, (_req, res) => res.setHeader('Cache-Control', 'no-cache').sendFile(index));
    served.push(`${path}/`);
  }
  app.get('/', (_req, res) => res.redirect('/caisse/'));
  return served;
}
