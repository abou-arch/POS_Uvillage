// Application Express : connexion (§2), contrôle du token, routes de la caisse et du back-office, erreurs au format
// du contrat ({ error: { code, message, details } }).
import cors from 'cors';
import express from 'express';
import { ensureSchema } from './breakline.js';
import { publicStore, storeIdsOf } from './core.js';
import { all, get, nowIso, run } from './db.js';
import { permissionsOf, storeOverrides } from './permissions.js';
import { adminRoutes } from './routes/admin.js';
import { photoRoutes } from './routes/photos.js';
import { officialRoutes } from './official.js';
import { posRoutes } from './routes/pos.js';
import { timezoneOf, utcOffsetMinutes } from './reports.js';
import { accountRoutes, publicAccountRoutes } from './routes/accounts.js';
import { newToken, tokenHash, verifyPasswordAsync } from './security.js';
import { fail, HttpError } from './validate.js';

// Connexion : 5 essais ratés de suite bloquent le compte 15 minutes (docs/SECURITE.md, proposition 4).
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const BAD_CREDENTIALS = 'Identifiants incorrects';
// Par adresse IP : au-delà de 30 échecs en 15 minutes, la connexion est refusée (429) AVANT de calculer le hachage.
// Le blocage par compte ne suffit pas : on peut essayer tous les identifiants, et chaque essai coûte du calcul (scrypt).
const IP_FAILURES = 30;
const IP_WINDOW_MS = 15 * 60_000;
const IP_TRACKED_MAX = 10_000;

// Politique de contenu de la caisse et du back-office : leur code ne vient que de ce serveur (aucun script en ligne,
// aucun service tiers). Une faille qui glisserait du HTML dans une page ne pourrait ni lancer de script ni envoyer de
// données ailleurs. Images : aussi https (photos d'articles d'adresse externe), data: et blob: (aperçu d'une photo).
export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
// Réponses de l'API (JSON) : rien à charger, rien à exécuter.
export const API_CSP = "default-src 'none'; frame-ancestors 'none'";
// Ni caméra, ni micro, ni position, ni paiement du navigateur : la caisse n'en a pas besoin.
export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()';

/** En-têtes de sécurité de toutes les réponses : le serveur peut être exposé sans Caddy (tunnel de test). */
function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', req.path.startsWith('/api/') ? API_CSP : APP_CSP);
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  // Données du magasin (clients, ventes, tokens) : jamais gardées par un navigateur ou un proxy.
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
}

/**
 * @param {object} options
 * @param {import('node:sqlite').DatabaseSync} options.db
 * @param {number} [options.tokenTtlHours] durée de vie d'un token (7 jours par défaut : la caisse travaille hors ligne)
 * @param {string[]|null} [options.corsOrigins] origines autorisées ; null = toutes (développement)
 * @param {number} [options.pinIterations] itérations PBKDF2 des PIN (600 000 ; moins dans les tests)
 * @param {number} [options.ipFailures] échecs de connexion permis par IP en 15 minutes (30)
 * @param {{ dir: string, publicUrl: string }} [options.photos] photos des articles : dossier et adresse publique du serveur
 * @param {string} [options.trustProxy] proxys dont on croit X-Forwarded-For (réglage « trust proxy » d'Express) ;
 *   « loopback » par défaut (proxy sur le même poste). Docker derrière Traefik : « loopback, uniquelocal ».
 */
export function createApp({ db, tokenTtlHours = 168, corsOrigins = null, pinIterations, ipFailures = IP_FAILURES, photos = null,
  trustProxy = 'loopback', backupDir = null, officialFetch = fetch }) {
  ensureSchema(db); // colonnes et files de la connexion BreakLine, présentes même quand elle n'est pas en marche
  const app = express();
  app.disable('x-powered-by');
  // Derrière Caddy, Nginx ou cloudflared (sur le même poste) : l'IP du client est dans X-Forwarded-For. Un en-tête
  // venu d'ailleurs n'est jamais cru (sinon chacun choisirait son IP et contournerait la limite de connexion).
  // Conteneur Docker derrière Traefik : le proxy arrive par la passerelle du réseau Docker (172.16.x.1), pas par la
  // boucle locale ; sans TRUST_PROXY=« loopback, uniquelocal », tous les clients auraient la même IP et 30 échecs
  // n'importe où bloqueraient la connexion de tout le magasin.
  app.set('trust proxy', trustProxy);
  app.use(securityHeaders);
  const ipFails = new Map(); // ip → { count, until }
  const ipBlocked = (ip) => {
    const f = ipFails.get(ip);
    if (f && f.until <= Date.now()) ipFails.delete(ip);
    return (ipFails.get(ip)?.count ?? 0) >= ipFailures;
  };
  const ipFailed = (ip) => {
    const f = ipFails.get(ip);
    if (f && f.until > Date.now()) f.count += 1;
    else {
      if (ipFails.size >= IP_TRACKED_MAX) for (const [k, v] of ipFails) if (v.until <= Date.now()) ipFails.delete(k);
      if (ipFails.size >= IP_TRACKED_MAX) ipFails.delete(ipFails.keys().next().value);
      ipFails.set(ip, { count: 1, until: Date.now() + IP_WINDOW_MS });
    }
  };
  app.use(cors({ origin: corsOrigins ?? true }));
  app.use(express.json({ limit: '5mb' })); // un lot de 200 ventes hors ligne

  // Photos des articles (contrat 0.15) : publiques comme une vitrine ; le nom change avec la photo, donc cache long.
  if (photos) {
    app.use('/photos', express.static(photos.dir, { immutable: true, maxAge: '365d', index: false }));
    app.use('/photos', (_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'Photo introuvable')));
  }

  // Surveillance (reverse proxy, supervision, contrat 0.11) : sans connexion, sans aucune donnée du magasin.
  // 503 si la base ne répond plus. `clock` : le fuseau et son décalage tels que ce serveur les calcule ; la caisse et le
  // back-office comparent avec leur navigateur et préviennent si ses données de fuseau sont dépassées (le Maroc est
  // revenu à GMT le 20 septembre 2026 : un Chrome ancien le croit encore à UTC+1).
  app.get('/api/health', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      get(db, 'SELECT 1 AS ok');
      const timeZone = timezoneOf(db);
      res.json({ status: 'ok', clock: { time_zone: timeZone, utc_offset_minutes: utcOffsetMinutes(timeZone) } });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    if (ipBlocked(req.ip)) {
      res.setHeader('Retry-After', String(Math.ceil(IP_WINDOW_MS / 1000)));
      fail(429, 'TOO_MANY_ATTEMPTS', 'Trop de connexions refusées depuis ce poste : réessayez dans 15 minutes');
    }
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || username.length > 100 || password.length > 200) {
      ipFailed(req.ip);
      fail(401, 'BAD_CREDENTIALS', BAD_CREDENTIALS);
    }
    const name = username.trim();
    const locked = get(db, 'SELECT failures, locked_until FROM login_failures WHERE username = ?', name);
    if (locked?.locked_until && locked.locked_until > nowIso()) {
      ipFailed(req.ip);
      fail(401, 'BAD_CREDENTIALS', BAD_CREDENTIALS);
    }
    const user = get(db, 'SELECT * FROM users WHERE username = ? AND active = 1', name);
    // Mot de passe vérifié même pour un compte inconnu : même durée de réponse, on ne devine pas les comptes.
    // Calcul asynchrone : les autres caisses sont servies pendant ce temps.
    const ok = (await verifyPasswordAsync(password, user?.password_hash ?? DUMMY_HASH)) && Boolean(user);
    if (!ok) {
      const lock = get(db, 'SELECT failures, locked_until FROM login_failures WHERE username = ?', name); // relu après le calcul
      ipFailed(req.ip);
      const failures = (lock && !lock.locked_until ? lock.failures : 0) + 1;
      const lockedUntil = failures >= MAX_FAILURES ? nowIso(new Date(Date.now() + LOCK_MINUTES * 60_000)) : null;
      run(db, `INSERT INTO login_failures (username, failures, locked_until) VALUES (?, ?, ?)
        ON CONFLICT(username) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until`,
      name, lockedUntil ? 0 : failures, lockedUntil);
      fail(401, 'BAD_CREDENTIALS', BAD_CREDENTIALS);
    }
    run(db, 'DELETE FROM login_failures WHERE username = ?', name);
    run(db, 'DELETE FROM auth_tokens WHERE expires_at <= ?', nowIso());
    const token = newToken();
    run(db, 'INSERT INTO auth_tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      tokenHash(token), user.id, nowIso(), nowIso(new Date(Date.now() + tokenTtlHours * 3_600_000)));
    const storeIds = storeIdsOf(db, user);
    const stores = storeIds.length ? all(db, `SELECT * FROM stores WHERE id IN (${storeIds.map(() => '?').join(',')}) ORDER BY name`, ...storeIds) : [];
    // Permissions (proposition 0.18) : ajoutées à la réponse, rien n'est retiré ; une caisse ancienne les ignore.
    const permissions = permissionsOf(db, user);
    res.json({
      token,
      user: { id: user.id, name: user.name, role: user.role },
      stores: stores.map((s) => ({ ...publicStore(db, s), permission_overrides: storeOverrides(db, user, s.id, permissions) })),
      permissions,
    });
  });

  // Demande de compte et mot de passe oublié : sans connexion (routes/accounts.js).
  app.use('/api', publicAccountRoutes(db));

  // Toutes les autres routes : token valide, non expiré, d'un utilisateur actif.
  app.use('/api', (req, _res, next) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const row = token ? get(db, `SELECT u.id, u.name, u.role, u.role_id, u.username FROM auth_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ? AND t.expires_at > ? AND u.active = 1`, tokenHash(token), nowIso()) : null;
    if (!row) fail(401, 'UNAUTHENTICATED', 'Connexion requise');
    req.user = { ...row, store_ids: storeIdsOf(db, row), token_hash: tokenHash(token) };
    next();
  });

  // Déconnexion : le token est révoqué (docs/SECURITE.md, proposition 5 ; contrat §12 proposé).
  app.post('/api/auth/logout', (req, res) => {
    run(db, 'DELETE FROM auth_tokens WHERE token_hash = ?', req.user.token_hash);
    res.status(204).end();
  });

  app.use('/api', accountRoutes(db));
  if (photos) app.use('/api/admin', photoRoutes(db, photos));
  app.use('/api/admin', officialRoutes(db, { photos, fetchImpl: officialFetch }));
  app.use('/api/admin', adminRoutes(db, { pinIterations, backupDir, photosDir: photos?.dir ?? null }));
  app.use('/api', posRoutes(db));

  app.use('/api', () => fail(404, 'NOT_FOUND', 'Route inconnue'));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details ?? {} } });
    }
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'INVALID_DATA', message: 'JSON invalide', details: {} } });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Requête trop grosse', details: {} } });
    console.error(err);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Erreur du serveur', details: {} } });
  });

  return app;
}

// Empreinte d'un mot de passe que personne n'a : sert à vérifier « pour rien » quand le compte n'existe pas.
const DUMMY_HASH = 'scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
