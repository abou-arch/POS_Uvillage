// Préparation du VPS : route de surveillance, sauvegarde cohérente pendant que le serveur tourne, restauration, rotation.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { backupDb, backupName, checkBackup, pruneBackups } from '../src/backup.js';
import { openDb } from '../src/db.js';
import { seedDemo } from '../src/seed.js';
import { startServer } from './helpers.js';

describe('GET /api/health', () => {
  let srv;
  before(async () => { srv = await startServer(); });
  after(() => srv.close());

  test('sans connexion, sans aucune donnée du magasin', async () => {
    const res = await srv.call('GET', '/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    // Seulement le fuseau et son décalage (pour prévenir d'un navigateur pas à jour), rien du magasin.
    assert.deepEqual(Object.keys(res.body).sort(), ['clock', 'status']);
    assert.equal(res.body.clock.time_zone, 'Africa/Casablanca');
    assert.ok(Number.isInteger(res.body.clock.utc_offset_minutes));
    assert.equal((await srv.call('GET', '/products')).status, 401); // le reste demande toujours un token
  });
});

describe('sauvegarde et restauration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pos-backup-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'pos.db');
  const count = (file) => {
    const db = new DatabaseSync(file, { readOnly: true });
    try { return db.prepare('SELECT COUNT(*) AS n FROM products').get().n; } finally { db.close(); }
  };

  test('la copie contient les dernières écritures, encore dans le journal WAL ; une copie du seul fichier les perd', async () => {
    const db = openDb(dbPath); // serveur « en marche » : la base reste ouverte
    await seedDemo(db, { pinIterations: 1000 });
    db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA wal_autocheckpoint = 0');
    const before = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
    db.prepare(`INSERT INTO products (id, code, name, price_ttc, tva_rate, unit, updated_at)
      VALUES ('p_dernier', 'DERNIER', 'Vendu à 23 h 59', 100, 0, 'unit', '2026-12-08T22:59:00Z')`).run();

    copyFileSync(dbPath, join(dir, 'cp.db')); // ce qu'il ne faut pas faire
    assert.equal(count(join(dir, 'cp.db')), before);

    const file = backupDb(dbPath, join(dir, 'backups'), new Date('2026-12-08T23:30:00Z'));
    assert.match(file, /pos-2026-12-08T23-30-00Z\.db$/);
    assert.equal(count(file), before + 1);
    const info = checkBackup(file);
    assert.equal(info.products, before + 1);
    db.close();

    // Restauration : la copie remplace la base (serveur arrêté), le serveur la rouvre et la met à jour.
    const restored = join(dir, 'restauree.db');
    copyFileSync(file, restored);
    const back = openDb(restored);
    assert.equal(back.prepare("SELECT name FROM products WHERE id = 'p_dernier'").get().name, 'Vendu à 23 h 59');
    back.close();
  });

  test('une copie abîmée est refusée avant restauration', () => {
    const bad = join(dir, 'abimee.db');
    writeFileSync(bad, 'pas une base SQLite');
    assert.throws(() => checkBackup(bad));
  });

  test('rotation : copies de plus de 14 jours effacées, autres fichiers jamais touchés', () => {
    const rot = join(dir, 'rotation');
    const now = new Date('2026-12-08T23:30:00Z');
    backupDb(dbPath, rot, now);
    for (const days of [1, 13, 15, 30]) writeFileSync(join(rot, backupName(new Date(now.getTime() - days * 86_400_000))), '');
    writeFileSync(join(rot, 'notes.txt'), 'à garder');
    const removed = pruneBackups(rot, 14, now);
    assert.deepEqual(removed, ['pos-2026-11-08T23-30-00Z.db', 'pos-2026-11-23T23-30-00Z.db']);
    assert.equal(readdirSync(rot).length, 4); // aujourd'hui, J-1, J-13, notes.txt
  });
});
