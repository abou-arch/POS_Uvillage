// Sauvegarde quotidienne de la base (systemd : deploy/pos-backup.timer ; voir docs/DEPLOIEMENT_VPS.md).
//   npm run backup                       copie vérifiée dans BACKUP_DIR (data/backups), copies de plus de 14 jours effacées
//   npm run backup -- --check <fichier>  vérifie une copie avant de la restaurer
// Réglages (server/.env) : DB_PATH (data/pos.db), BACKUP_DIR (data/backups), BACKUP_KEEP_DAYS (14).
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupDb, checkBackup, pruneBackups } from '../src/backup.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const args = process.argv.slice(2);

try {
  if (args[0] === '--check') {
    if (!args[1] || !existsSync(args[1])) throw new Error('fichier à vérifier introuvable');
    console.log(`Copie lisible : ${JSON.stringify(checkBackup(resolve(args[1])))}`);
  } else {
    const dbPath = resolve(root, env.DB_PATH ?? 'data/pos.db');
    if (!existsSync(dbPath)) throw new Error(`base introuvable : ${dbPath}`);
    const dir = resolve(root, env.BACKUP_DIR ?? 'data/backups');
    const keep = Number(env.BACKUP_KEEP_DAYS) || 14;
    const file = backupDb(dbPath, dir);
    const info = checkBackup(file);
    const removed = pruneBackups(dir, keep);
    console.log(`Sauvegarde ${file} : ${info.sales} ventes, ${info.refunds} retours, ${info.products} articles, dernière vente ${info.last_sale_at ?? '—'}.`);
    if (removed.length) console.log(`Copies de plus de ${keep} jours effacées : ${removed.join(', ')}`);
  }
} catch (e) {
  console.error(`Sauvegarde : échec, ${e.message}`);
  process.exit(1);
}
