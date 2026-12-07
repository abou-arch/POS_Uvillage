// Base de démonstration à mettre EN LIGNE (tunnel provisoire, Hostinger de test) : les données de `npm run demo`,
// mais aucun compte ne garde son mot de passe connu (admin/admin…) ni son PIN de démonstration.
//   npm run demo:en-ligne                     crée data/demo.db
//   npm run demo:en-ligne -- data/autre.db    autre fichier
// Les mots de passe et PIN tirés au hasard sont écrits dans data/demo-comptes.txt (data/ n'est jamais commité),
// jamais affichés. Servir ensuite la base avec DB_PATH=data/demo.db (server/.env.tunnel) et npm run start:tunnel.
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { all, openDb, run } from '../src/db.js';
import { hashPassword, hashPin } from '../src/security.js';
import { seedDemo } from '../src/seed.js';

const dbPath = resolve(process.argv[2] ?? 'data/demo.db');
if (existsSync(dbPath)) {
  console.error(`${dbPath} existe déjà : supprimez-le (serveur arrêté) ou donnez un autre fichier.`);
  process.exit(1);
}

const db = openDb(dbPath);
await seedDemo(db);

const lines = [
  `Comptes de la base de démonstration en ligne (${dbPath}), créés le ${new Date().toLocaleString('fr-FR')}.`,
  'À transmettre en privé, jamais dans un dépôt ni un canal public.',
  '',
];
for (const u of all(db, 'SELECT id, username, role, pin_hash FROM users ORDER BY role, username')) {
  const password = randomBytes(9).toString('base64url');
  const pin = u.pin_hash ? String(randomInt(0, 1_000_000)).padStart(6, '0') : null;
  run(db, 'UPDATE users SET password_hash = ?, pin_hash = ? WHERE id = ?',
    hashPassword(password), pin ? JSON.stringify(hashPin(pin)) : null, u.id);
  lines.push(`${u.username.padEnd(12)} ${u.role.padEnd(8)} mot de passe : ${password}${pin ? `   PIN : ${pin}` : ''}`);
}
db.close();

const accounts = resolve(dirname(dbPath), 'demo-comptes.txt');
writeFileSync(accounts, lines.join('\n') + '\n');
console.log(`Base de démonstration créée : ${dbPath}`);
console.log(`Comptes (mots de passe et PIN tirés au hasard) : ${accounts}`);
