// Mots de passe, tokens de connexion et PIN des responsables. Rien de tout cela n'est gardé en clair.
import { createHash, pbkdf2, pbkdf2Sync, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';

// Versions asynchrones pour les routes : le calcul (≈ 50 ms pour scrypt, ≈ 300 ms pour 600 000 tours de PBKDF2) se
// fait dans le groupe de fils de Node ; les autres caisses continuent d'être servies pendant ce temps.
const scryptAsync = (password, salt, keylen, options) => new Promise((resolve, reject) => {
  scrypt(password, salt, keylen, options, (err, key) => (err ? reject(err) : resolve(key)));
});
const pbkdf2Async = (pin, salt, iterations, keylen) => new Promise((resolve, reject) => {
  pbkdf2(pin, salt, iterations, keylen, 'sha256', (err, key) => (err ? reject(err) : resolve(key)));
});

// --- Mots de passe : scrypt, sel aléatoire ---------------------------------------------------------------------

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

/** hashPassword sans bloquer le serveur. */
export async function hashPasswordAsync(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

/** verifyPassword sans bloquer le serveur (connexion, changement de mot de passe). */
export async function verifyPasswordAsync(password, stored) {
  const [algo, n, salt, hash] = String(stored).split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scryptAsync(String(password), Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: SCRYPT.r, p: SCRYPT.p });
  return timingSafeEqual(actual, expected);
}

export function verifyPassword(password, stored) {
  const [algo, n, salt, hash] = String(stored).split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = scryptSync(String(password), Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: SCRYPT.r, p: SCRYPT.p });
  return timingSafeEqual(actual, expected);
}

// Mots de passe les plus essayés (listes publiques) : refusés même s'ils font 8 caractères.
const COMMON = new Set(['password', 'motdepasse', '12345678', '123456789', '1234567890', 'azertyuiop', 'qwertyuiop',
  'azerty123', 'password1', 'iloveyou', '11111111', '00000000', 'caissier', 'superette', 'bienvenue', 'marrakech', 'casablanca']);

/**
 * Mot de passe acceptable : 8 caractères au moins, pas un mot de passe courant, pas l'identifiant ni un seul caractère
 * répété (les comptes de démonstration sont créés à part). Même règle affichée dans les écrans (aide à la saisie).
 */
export function passwordProblem(password, username = '') {
  if (typeof password !== 'string' || password.length < 8) return 'Le mot de passe doit faire au moins 8 caractères.';
  if (password.length > 200) return 'Mot de passe trop long.';
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) return 'Mot de passe trop facile à deviner : choisissez-en un autre.';
  if (username && username.length >= 3 && lower.includes(username.toLowerCase())) return 'Le mot de passe ne doit pas contenir l’identifiant.';
  return null;
}

/** Code de réinitialisation : 6 chiffres tirés au hasard (crypto), jamais un code prévisible. */
export const resetCode = () => String(randomBytes(4).readUInt32BE() % 1_000_000).padStart(6, '0');

// --- Tokens : aléatoires, gardés en empreinte SHA-256, durée de vie limitée, révocables -----------------------

export const newToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (token) => createHash('sha256').update(String(token)).digest('hex');

// --- PIN des responsables (§11) : empreinte PBKDF2-SHA256 envoyée aux caisses, jamais le PIN --------------------

export const PIN_ITERATIONS = 600_000;

/** PIN de 6 chiffres exactement (docs/SECURITE.md : 4 chiffres se cassent trop vite). */
export const pinProblem = (pin) => (/^\d{6}$/.test(String(pin ?? '')) ? null : 'Le PIN doit faire exactement 6 chiffres.');

/** Le PIN correspond-il à l'empreinte enregistrée (JSON de hashPin) ? Asynchrone : 600 000 tours ne bloquent pas le serveur. */
export async function pinMatchesHash(pin, stored) {
  let h;
  try { h = typeof stored === 'string' ? JSON.parse(stored) : stored; } catch { return false; }
  if (!h || h.algorithm !== 'PBKDF2-SHA256' || !Number.isSafeInteger(h.iterations) || typeof h.salt !== 'string' || typeof h.hash !== 'string') return false;
  const expected = Buffer.from(h.hash, 'base64');
  const got = await pbkdf2Async(String(pin), Buffer.from(h.salt, 'base64'), h.iterations, expected.length);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export function hashPin(pin, iterations = PIN_ITERATIONS) {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(String(pin), salt, iterations, 32, 'sha256');
  return { algorithm: 'PBKDF2-SHA256', iterations, salt: salt.toString('base64'), hash: hash.toString('base64') };
}

/** hashPin sans bloquer le serveur (fiche utilisateur du back-office). */
export async function hashPinAsync(pin, iterations = PIN_ITERATIONS) {
  const salt = randomBytes(16);
  const hash = await pbkdf2Async(String(pin), salt, iterations, 32);
  return { algorithm: 'PBKDF2-SHA256', iterations, salt: salt.toString('base64'), hash: hash.toString('base64') };
}
