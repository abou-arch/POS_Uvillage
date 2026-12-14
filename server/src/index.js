// Démarrage du serveur : base SQLite (DB_PATH, data/pos.db par défaut), puis API sur HOST:PORT (127.0.0.1:4100).
//   npm start              base existante, ou base vide + administrateur ADMIN_USERNAME / ADMIN_PASSWORD
//   npm start -- --demo    base vide remplie avec les données de démonstration (valeurs provisoires)
//   npm run seed -- --demo crée la base et s'arrête
//   npm run start:apps     sert aussi la caisse (/caisse/) et le back-office (/admin/) : voir src/apps.js
// Réglages dans server/.env (voir .env.example). Le port 4000 reste à la fausse API / passerelle de la caisse.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { serveApps } from './apps.js';
import { backupDb } from './backup.js';
import { startBreakline } from './breakline.js';
import { openDb } from './db.js';
import { startPopularity } from './popularity.js';
import { startOfficialFill } from './official.js';
import { timezoneOf } from './reports.js';
import { passwordProblem } from './security.js';
import { isEmpty, seedAdmin, seedDemo } from './seed.js';
import { fillStockOnce } from './stockFillOnce.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const env = process.env;

const dbPath = resolve(root, env.DB_PATH ?? 'data/pos.db');
mkdirSync(dirname(dbPath), { recursive: true });
const db = openDb(dbPath);

const freshDb = isEmpty(db);
if (freshDb) {
  if (args.has('--demo')) {
    await seedDemo(db);
    console.log('Base créée avec les données de démonstration (admin/admin, responsable/responsable, caissier/caissier).');
  } else if (env.ADMIN_USERNAME && env.ADMIN_PASSWORD) {
    const problem = passwordProblem(env.ADMIN_PASSWORD);
    if (problem) {
      console.error(`ADMIN_PASSWORD refusé : ${problem}`);
      process.exit(1);
    }
    seedAdmin(db, { username: env.ADMIN_USERNAME.trim(), password: env.ADMIN_PASSWORD });
    console.log(`Base créée avec l'administrateur « ${env.ADMIN_USERNAME.trim()} ».`);
  } else {
    console.error('Base vide : lancez avec --demo, ou définissez ADMIN_USERNAME et ADMIN_PASSWORD (server/.env).');
    process.exit(1);
  }
}
if (args.has('--seed-only')) process.exit(0);

// Connexion à BreakLine (facultative : sans BREAKLINE_URL, le POS fonctionne seul). Voir src/breakline.js.
// Fréquence de vente (tri de la caisse et de BreakLine) : avant BreakLine, pour partir dans le premier envoi.
startPopularity(db);
startOfficialFill(db); // fiches officielles des articles, une toutes les 30 s (repère ✨ du back-office)
startBreakline(db);

const backupDir = resolve(root, env.BACKUP_DIR ?? 'data/backups'); // sauvegarde faite avant une remise à zéro
// Modification ponctuelle (src/stockFillOnce.js) : après BreakLine, pour que les nouveaux stocks lui partent.
const filled = fillStockOnce(db, { skip: freshDb || args.has('--demo'), backup: () => backupDb(dbPath, backupDir) });
if (filled) console.log(`Stocks à 0 ou négatifs mis à 1000 : ${filled} (sauvegarde faite avant dans ${backupDir}).`);

const corsOrigins = env.CORS_ORIGINS ? env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean) : null;
const port = Number(env.PORT) || 4100;
const host = env.HOST ?? '127.0.0.1';
// Photos des articles (contrat 0.15) : à côté de la base (data/photos, gardé quand le conteneur est reconstruit), et
// l'adresse publique du serveur, que BreakLine utilise pour les télécharger.
const publicUrl = env.PUBLIC_URL ?? (env.POS_DOMAIN ? `https://${env.POS_DOMAIN}` : `http://${host}:${port}`);
const photos = { dir: resolve(dirname(dbPath), 'photos'), publicUrl };
const trustProxy = env.TRUST_PROXY?.trim() || undefined; // défaut : « loopback » (voir createApp)
const app = createApp({ db, corsOrigins, tokenTtlHours: Number(env.TOKEN_TTL_HOURS) || undefined, photos, trustProxy, backupDir });
// Caisse et back-office servis à la même adresse que l'API (tunnel provisoire, Hostinger) : voir src/apps.js.
const apps = env.SERVE_APPS === '1' || args.has('--apps') ? serveApps(app, resolve(root, '..')) : [];
const server = app.listen(port, host, () => {
  console.log(`Serveur POS sur http://${host}:${port}/api (base : ${dbPath})`);
  for (const path of apps) console.log(`  ${path === '/caisse/' ? 'Caisse' : 'Back-office'} : http://${host}:${port}${path}`);
  if (!corsOrigins) console.log('CORS ouvert à toutes les origines : définissez CORS_ORIGINS en production.');
  // Heure du magasin vue par ce Node (rapports : jours et heures). Elle vient des données de fuseau livrées avec Node :
  // à comparer à l'heure légale réelle (docs/DEPLOIEMENT_VPS.md, « Fuseau horaire »).
  const tz = timezoneOf(db);
  const fmt = new Intl.DateTimeFormat('fr-FR', { timeZone: tz, hour: '2-digit', minute: '2-digit', timeZoneName: 'longOffset' });
  console.log(`Fuseau ${tz} : ${fmt.format(new Date())} (données de fuseau ${process.versions.tz ?? 'inconnues'}, Node ${process.version}).`);
});

// Arrêt propre (systemctl stop / restart, mise à jour) : plus de nouvelle connexion, les requêtes en cours finissent.
// Une vente dont la réponse se perd reste dans la file de la caisse, qui la renvoie : le serveur répond « duplicate ».
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    console.log(`${signal} : arrêt du serveur POS.`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 8000).unref();
  });
}
