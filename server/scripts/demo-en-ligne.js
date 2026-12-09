// Base à mettre EN LIGNE (tunnel provisoire, Hostinger de test) : aucun compte ne garde un mot de passe connu
// (admin/admin…) ni son PIN, et aucune connexion ouverte n'est reprise.
//   npm run demo:en-ligne                                    données de `npm run demo`, dans data/demo.db
//   npm run demo:en-ligne -- --depuis data/pos.db            COPIE de la vraie base (articles Falcon…), dans data/demo.db
//   npm run demo:en-ligne -- --depuis data/pos.db data/x.db  … dans un autre fichier
// La base d'origine n'est jamais modifiée (copie par VACUUM INTO : cohérente même si un serveur l'utilise).
// Les mots de passe et PIN tirés au hasard sont écrits à côté de la base (data/demo.db → data/demo-comptes.txt ;
// data/ n'est jamais commité), jamais affichés. Servir ensuite la base avec DB_PATH (server/.env.tunnel) et npm run start:tunnel, BreakLine coupé :
// une copie ne doit pas envoyer de stock à BreakLine en plus de la vraie caisse.
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { all, openDb, run } from '../src/db.js';
import { hashPassword, hashPin } from '../src/security.js';
import { seedDemo } from '../src/seed.js';

const args = process.argv.slice(2);
const from = args.includes('--depuis') ? args[args.indexOf('--depuis') + 1] : null;
const rest = args.filter((a, i) => a !== '--depuis' && args[i - 1] !== '--depuis');
if ((args.includes('--depuis') && !from) || rest.length > 1 || rest.some((a) => a.startsWith('--'))) {
  console.error('Usage : npm run demo:en-ligne -- [--depuis data/pos.db] [data/demo.db]');
  process.exit(1);
}
const dbPath = resolve(rest[0] ?? 'data/demo.db');
if (existsSync(dbPath)) {
  console.error(`${dbPath} existe déjà : supprimez-le (serveur arrêté) ou donnez un autre fichier.`);
  process.exit(1);
}

if (from) {
  const source = resolve(from);
  if (!existsSync(source)) {
    console.error(`${source} introuvable.`);
    process.exit(1);
  }
  const src = new DatabaseSync(source, { readOnly: true });
  src.prepare('VACUUM INTO ?').run(dbPath);
  src.close();
}
const db = openDb(dbPath); // met aussi le schéma à jour
if (!from) await seedDemo(db);

const lines = [
  `Comptes de la base en ligne (${dbPath}${from ? `, copie de ${resolve(from)}` : ', données de démonstration'}),`,
  `créés le ${new Date().toLocaleString('fr-FR')}. À transmettre en privé, jamais dans un dépôt ni un canal public.`,
  '',
];
run(db, 'DELETE FROM auth_tokens'); // les connexions ouvertes sur la base d'origine ne valent rien ici
run(db, 'DELETE FROM login_failures'); // ni ses comptes bloqués par des essais ratés
for (const u of all(db, 'SELECT id, username, role, pin_hash FROM users WHERE active = 1 ORDER BY role, username')) {
  const password = randomBytes(9).toString('base64url');
  const pin = u.pin_hash ? String(randomInt(0, 1_000_000)).padStart(6, '0') : null;
  run(db, 'UPDATE users SET password_hash = ?, pin_hash = ? WHERE id = ?',
    hashPassword(password), pin ? JSON.stringify(hashPin(pin)) : null, u.id);
  lines.push(`${u.username.padEnd(12)} ${u.role.padEnd(8)} mot de passe : ${password}${pin ? `   PIN : ${pin}` : ''}`);
}
// Comptes désactivés : mot de passe inutilisable aussi, au cas où on les réactiverait en ligne.
run(db, 'UPDATE users SET password_hash = ?, pin_hash = NULL WHERE active = 0', hashPassword(randomBytes(24).toString('base64url')));
db.close();

const accounts = resolve(dirname(dbPath), `${basename(dbPath, extname(dbPath))}-comptes.txt`); // demo.db → demo-comptes.txt
writeFileSync(accounts, lines.join('\n') + '\n');
console.log(`Base en ligne créée : ${dbPath}${from ? ` (copie de ${resolve(from)})` : ''}`);
console.log(`Comptes (mots de passe et PIN tirés au hasard) : ${accounts}`);
