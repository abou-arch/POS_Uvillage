// Caisse et back-office servis par le serveur lui-même (SERVE_APPS=1) : une seule adresse pour tout
// (tunnel trycloudflare provisoire, puis Hostinger), sans CORS. Les deux sont construits avec
// `npm run build:tunnel` (API relative /api, voir pos-caisse/.env.tunnel et back-office/.env.tunnel).
//   /caisse/  pos-caisse/dist      /admin/  back-office/dist      /  renvoie vers /caisse/
import { existsSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';

// index.html et le service worker toujours revérifiés : une nouvelle version est vue au rechargement suivant.
// Fichiers construits (assets/nom-empreinte.js) : leur nom change à chaque version, ils ne changent jamais.
// Gardés un an : le navigateur ne redemande plus rien au serveur pour eux.
function cacheControl(file) {
  if (/(index\.html|sw\.js|manifest\.webmanifest)$/.test(file)) return 'no-cache';
  if (/[\\/]assets[\\/]/.test(file)) return 'public, max-age=31536000, immutable';
  return null;
}

/** Encodage accepté par le navigateur, du meilleur au moins bon (« br;q=0 » vaut refus). */
export function acceptedEncodings(header = '') {
  const ok = (name) => new RegExp(`(^|,)\\s*${name}\\s*(;\\s*q=(?!0(\\.0*)?\\s*(,|$))[\\d.]+)?\\s*(,|$)`, 'i').test(header);
  return [['br', '.br'], ['gzip', '.gz']].filter(([name]) => ok(name));
}

/**
 * Version précompressée du fichier (src/precompress.js, faite à la construction), si le navigateur l'accepte.
 * Traefik ne recompresse pas une réponse qui a déjà son Content-Encoding.
 */
function sendFile(req, res, next, file) {
  const control = cacheControl(file);
  if (control) res.setHeader('Cache-Control', control);
  res.vary('Accept-Encoding');
  for (const [encoding, suffix] of acceptedEncodings(req.headers['accept-encoding'])) {
    if (!existsSync(file + suffix)) continue;
    res.type(extname(file)); // le type du fichier d'origine, pas celui du .br
    res.setHeader('Content-Encoding', encoding);
    return res.sendFile(file + suffix, { dotfiles: 'deny' }, (err) => err && next(err));
  }
  res.sendFile(file, { dotfiles: 'deny' }, (err) => err && next(err));
}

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
    app.use(path, (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.originalUrl.split('?')[0] === path) return res.redirect(301, `${path}/`);
      let rel;
      try { rel = decodeURIComponent(req.path); } catch { return next(); }
      if (rel.endsWith('/')) rel += 'index.html';
      const file = resolve(root, `.${rel}`);
      if (!file.startsWith(root + sep) || /\.(br|gz)$/.test(file)) return next(); // hors du dossier, ou version compressée demandée seule
      let isFile = false;
      try { isFile = statSync(file).isFile(); } catch { /* absent */ }
      // Fichier présent : lui. Toute autre page de l'application : index.html (application d'une seule page).
      if (isFile) return sendFile(req, res, next, file);
      if (extname(rel) && !rel.endsWith('.html')) return next(); // fichier absent (ex. un ancien .js) : 404, pas la page
      return sendFile(req, res, next, index);
    });
    served.push(`${path}/`);
  }
  app.get('/', (_req, res) => res.redirect('/caisse/'));
  return served;
}
