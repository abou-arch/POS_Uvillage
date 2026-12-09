// Sauvegarde de la base SQLite (déploiement sur VPS, voir docs/DEPLOIEMENT_VPS.md) : copie cohérente avec VACUUM INTO,
// faite par SQLite lui-même pendant que le serveur tourne (mode WAL : une simple copie du fichier pourrait oublier les
// dernières ventes, encore dans pos.db-wal). Chaque copie est vérifiée ; les copies de plus de N jours sont effacées.
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const NAME = /^pos-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.db$/;

/** pos-2026-12-08T23-30-00Z.db */
export const backupName = (now = new Date()) => `pos-${now.toISOString().slice(0, 19).replace(/:/g, '-')}Z.db`;

/**
 * Copie cohérente de la base `dbPath` dans `dir`. Renvoie le chemin de la copie.
 * @param {string} dbPath
 * @param {string} dir
 * @param {Date} [now]
 */
export function backupDb(dbPath, dir, now = new Date()) {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, backupName(now));
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 10000');
    db.prepare('VACUUM INTO ?').run(target);
  } finally {
    db.close();
  }
  return target;
}

/**
 * Vérifie une copie (ou une base) : intégrité SQLite et nombre de ventes, retours, articles. Lève une erreur si elle
 * est abîmée. Sert après chaque sauvegarde et avant toute restauration.
 * @param {string} file
 */
export function checkBackup(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check);
    if (integrity.length !== 1 || integrity[0] !== 'ok') throw new Error(`base abîmée : ${integrity.slice(0, 3).join(' ; ')}`);
    const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    const last = db.prepare('SELECT MAX(created_at) AS at FROM sales').get().at;
    return { sales: count('sales'), refunds: count('refunds'), products: count('products'), last_sale_at: last ?? null };
  } finally {
    db.close();
  }
}

/**
 * Efface les copies de plus de `keepDays` jours (d'après la date du nom). Les autres fichiers du dossier ne sont jamais
 * touchés. Renvoie les fichiers effacés.
 */
export function pruneBackups(dir, keepDays = 14, now = new Date()) {
  const limit = now.getTime() - keepDays * 86_400_000;
  const removed = [];
  for (const name of readdirSync(dir)) {
    if (!NAME.test(name)) continue;
    const at = Date.parse(name.slice(4, 23).replace(/T(\d{2})-(\d{2})-(\d{2})/, 'T$1:$2:$3') + 'Z');
    if (Number.isNaN(at) || at >= limit || !statSync(join(dir, name)).isFile()) continue;
    rmSync(join(dir, name));
    removed.push(name);
  }
  return removed.sort();
}
