// Comptes du POS : demande de compte, mot de passe oublié, changement de son mot de passe.
// Une caisse tient de l'argent : personne ne s'ouvre seul un accès. Une demande crée un compte inactif qu'un
// administrateur approuve (rôle et magasin) ; un mot de passe oublié se remplace avec un code donné par un responsable
// (6 chiffres, 15 minutes, 5 essais), sans e-mail ni SMS : le POS fonctionne aussi hors ligne.
import { Router } from 'express';
import { all, get, nowIso, run, tx } from '../db.js';
import { hashPasswordAsync, passwordProblem, resetCode, tokenHash, verifyPasswordAsync } from '../security.js';
import { clean, fail } from '../validate.js';
import { newId } from './common.js';
import { allows, requireCan } from '../permissions.js';

export const USERNAME = /^[A-Za-z0-9._-]{3,40}$/;
export const RESET_MINUTES = 15;
const RESET_ATTEMPTS = 5;
const MAX_PENDING = 30; // demandes en attente au plus : la route est publique, la base ne se remplit pas
const WINDOW_MS = 60 * 60_000;

/** Limite par adresse IP et par action (heure glissante), en mémoire : suffisant pour un serveur de magasin. */
function limiter(max) {
  const hits = new Map();
  return (ip) => {
    const now = Date.now();
    const list = (hits.get(ip) ?? []).filter((t) => t > now - WINDOW_MS);
    if (list.length >= max) fail(429, 'TOO_MANY_ATTEMPTS', 'Trop d’essais depuis ce poste : réessayez plus tard.');
    list.push(now);
    hits.set(ip, list);
    if (hits.size > 5000) hits.delete(hits.keys().next().value);
  };
}

/** Routes sans connexion (avant le contrôle du token). */
export function publicAccountRoutes(db) {
  const r = Router();
  const registerLimit = limiter(5);
  const resetLimit = limiter(10);

  r.post('/auth/register', async (req, res) => {
    registerLimit(req.ip);
    const b = req.body ?? {};
    const username = typeof b.username === 'string' ? b.username.trim() : '';
    const name = clean(b.name, 80);
    if (!name) fail(400, 'NAME_REQUIRED', 'Indiquez votre nom et prénom.');
    if (!USERNAME.test(username)) fail(400, 'INVALID_USERNAME', 'Identifiant : 3 à 40 lettres, chiffres, point ou tiret, sans espace.');
    const problem = passwordProblem(b.password, username);
    if (problem) fail(400, 'WEAK_PASSWORD', problem);
    const passwordHash = await hashPasswordAsync(b.password); // avant les vérifications en base : rien ne change entre elles et l'écriture
    if (get(db, 'SELECT id FROM users WHERE username = ?', username)) fail(409, 'USERNAME_TAKEN', 'Cet identifiant est déjà pris : choisissez-en un autre.');
    if (get(db, 'SELECT COUNT(*) AS n FROM users WHERE pending = 1').n >= MAX_PENDING) {
      fail(429, 'TOO_MANY_REQUESTS', 'Trop de demandes en attente : prévenez l’administrateur.');
    }
    run(db, `INSERT INTO users (id, username, name, role, password_hash, active, pending, created_at)
      VALUES (?, ?, ?, 'cashier', ?, 0, 1, ?)`, newId('u'), username, name, passwordHash, nowIso());
    res.status(201).json({ status: 'pending', message: 'Demande envoyée. Un administrateur doit l’approuver avant votre première connexion.' });
  });

  r.post('/auth/reset-password', async (req, res) => {
    resetLimit(req.ip);
    const b = req.body ?? {};
    const username = typeof b.username === 'string' ? b.username.trim() : '';
    const code = typeof b.code === 'string' ? b.code.trim() : '';
    const invalid = () => fail(400, 'INVALID_CODE', 'Code invalide ou expiré : demandez-en un nouveau à votre responsable.');
    const user = USERNAME.test(username) ? get(db, 'SELECT id, username FROM users WHERE username = ? AND active = 1', username) : null;
    const reset = user ? get(db, 'SELECT * FROM password_resets WHERE user_id = ?', user.id) : null;
    if (!reset || reset.expires_at <= nowIso() || reset.attempts >= RESET_ATTEMPTS || !/^\d{6}$/.test(code)) invalid();
    if (tokenHash(code) !== reset.code_hash) {
      run(db, 'UPDATE password_resets SET attempts = attempts + 1 WHERE user_id = ?', user.id);
      invalid();
    }
    const problem = passwordProblem(b.password, user.username);
    if (problem) fail(400, 'WEAK_PASSWORD', problem);
    const passwordHash = await hashPasswordAsync(b.password);
    if (get(db, 'SELECT code_hash FROM password_resets WHERE user_id = ?', user.id)?.code_hash !== reset.code_hash) invalid(); // code utilisé entre-temps
    tx(db, () => {
      run(db, 'UPDATE users SET password_hash = ? WHERE id = ?', passwordHash, user.id);
      run(db, 'DELETE FROM password_resets WHERE user_id = ?', user.id);
      run(db, 'DELETE FROM auth_tokens WHERE user_id = ?', user.id); // connexions ouvertes avec l'ancien mot de passe
      run(db, 'DELETE FROM login_failures WHERE username = ?', user.username);
    });
    res.json({ status: 'ok', message: 'Mot de passe changé : connectez-vous avec le nouveau.' });
  });

  return r;
}

/** Routes connectées : changer son propre mot de passe. */
export function accountRoutes(db) {
  const r = Router();
  r.post('/auth/password', async (req, res) => {
    const b = req.body ?? {};
    const user = get(db, 'SELECT id, username, password_hash FROM users WHERE id = ?', req.user.id);
    if (typeof b.current_password !== 'string' || !(await verifyPasswordAsync(b.current_password, user.password_hash))) {
      fail(400, 'BAD_PASSWORD', 'Mot de passe actuel incorrect.');
    }
    const problem = passwordProblem(b.new_password, user.username);
    if (problem) fail(400, 'WEAK_PASSWORD', problem);
    if (b.new_password === b.current_password) fail(400, 'SAME_PASSWORD', 'Choisissez un mot de passe différent de l’actuel.');
    const passwordHash = await hashPasswordAsync(b.new_password);
    tx(db, () => {
      run(db, 'UPDATE users SET password_hash = ? WHERE id = ?', passwordHash, user.id);
      run(db, 'DELETE FROM auth_tokens WHERE user_id = ? AND token_hash <> ?', user.id, req.user.token_hash); // autres postes déconnectés
    });
    res.json({ status: 'ok' });
  });
  return r;
}

/**
 * Back-office : demandes à approuver ou refuser, codes de réinitialisation. Un administrateur (backoffice.users) gère
 * tout le monde ; avec backoffice.reset_code (responsable), on donne un code aux caissiers de ses magasins seulement.
 */
export function adminAccountRoutes(r, db, { adminOnly, userRow }) {
  r.post('/users/:id/approve', (req, res) => {
    adminOnly(req);
    const u = get(db, 'SELECT * FROM users WHERE id = ? AND pending = 1', req.params.id);
    if (!u) fail(404, 'NOT_FOUND', 'Demande introuvable ou déjà traitée');
    const b = req.body ?? {};
    if (!['admin', 'manager', 'cashier'].includes(b.role)) fail(400, 'INVALID_ROLE', 'Rôle invalide');
    const storeIds = Array.isArray(b.store_ids) ? [...new Set(b.store_ids)] : [];
    if (!storeIds.every((id) => get(db, 'SELECT id FROM stores WHERE id = ?', id))) fail(422, 'UNKNOWN_REFERENCE', 'Magasin inconnu');
    if (b.role !== 'admin' && storeIds.length === 0) fail(422, 'STORE_REQUIRED', 'Rattachez ce compte à au moins un magasin');
    tx(db, () => {
      run(db, 'UPDATE users SET role = ?, active = 1, pending = 0 WHERE id = ?', b.role, u.id);
      for (const st of storeIds) run(db, 'INSERT OR IGNORE INTO user_stores (user_id, store_id) VALUES (?, ?)', u.id, st);
    });
    res.json(userRow(db, get(db, 'SELECT * FROM users WHERE id = ?', u.id)));
  });

  r.delete('/users/:id', (req, res) => {
    adminOnly(req);
    // Seule une demande jamais approuvée se supprime : un vrai compte a des ventes, on le désactive.
    const u = get(db, 'SELECT id FROM users WHERE id = ? AND pending = 1', req.params.id);
    if (!u) fail(409, 'NOT_PENDING', 'Seule une demande en attente se refuse ; un compte existant se désactive');
    run(db, 'DELETE FROM users WHERE id = ?', u.id);
    res.status(204).end();
  });

  r.post('/users/:id/reset-code', (req, res) => {
    const u = get(db, 'SELECT * FROM users WHERE id = ? AND active = 1 AND pending = 0', req.params.id);
    if (!u) fail(404, 'NOT_FOUND', 'Compte introuvable ou désactivé');
    if (!allows(db, req.user, 'backoffice.users')) {
      const message = 'Un responsable donne un code aux caissiers de ses magasins seulement';
      requireCan(db, req, 'backoffice.reset_code', { message });
      const shared = all(db, 'SELECT store_id FROM user_stores WHERE user_id = ?', u.id).some((s) => req.user.store_ids.includes(s.store_id));
      if (u.role !== 'cashier' || !shared) fail(403, 'FORBIDDEN', message);
    }
    const code = resetCode();
    const expires = nowIso(new Date(Date.now() + RESET_MINUTES * 60_000));
    run(db, `INSERT INTO password_resets (user_id, code_hash, attempts, created_by, expires_at) VALUES (?, ?, 0, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, attempts = 0, created_by = excluded.created_by,
      expires_at = excluded.expires_at`, u.id, tokenHash(code), req.user.id, expires);
    res.json({ code, username: u.username, expires_at: expires }); // affiché une seule fois, jamais gardé en clair
  });
}
