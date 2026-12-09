// Contrôle de concordance POS ↔ BreakLine, en LECTURE SEULE des deux côtés (rien n'est modifié) :
//   npm run breakline:check                  base du POS + catalogue BreakLine (BREAKLINE_URL, BREAKLINE_API_KEY de .env)
//   npm run breakline:check -- --offline     base du POS seule (BreakLine non interrogé)
//   npm run breakline:check -- --json        rapport complet en JSON sur la sortie
// Base : DB_PATH (défaut data/pos.db), magasin : BREAKLINE_STORE_ID. Rapport écrit dans data/reports/ :
// sync-check-<date>.md (lisible) et sync-check-<date>.csv (articles à examiner, ouvrable dans Excel).
// Code de sortie : 0 tout concorde ou seulement des remarques, 2 au moins un constat critique, 1 erreur.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { analyzeSync, fetchBreakline, toCsv, toMarkdown } from '../src/syncCheck.js';

const argv = new Set(process.argv.slice(2));
const unknown = [...argv].filter((a) => !['--offline', '--json'].includes(a));
if (unknown.length) {
  console.error(`Option inconnue : ${unknown.join(' ')}. Usage : npm run breakline:check -- [--offline] [--json]`);
  process.exit(1);
}

const env = process.env;
const dbPath = resolve(env.DB_PATH ?? 'data/pos.db');
let db;
try {
  db = new DatabaseSync(dbPath, { readOnly: true }); // jamais openDb ici : il crée et migre le schéma
} catch (e) {
  console.error(`Base du POS illisible (${dbPath}) : ${e.message}`);
  process.exit(1);
}

let remote = null;
if (argv.has('--offline') || !env.BREAKLINE_URL) {
  if (!argv.has('--offline')) console.warn('BREAKLINE_URL absent : analyse du POS seul.');
} else {
  try {
    remote = await fetchBreakline({ url: env.BREAKLINE_URL, apiKey: env.BREAKLINE_API_KEY?.trim() || null });
  } catch (e) {
    console.error(`BreakLine n'a pas pu être lu : ${e.message}. Relancez, ou utilisez --offline pour le POS seul.`);
    process.exit(1);
  }
}

const mirror = (env.BREAKLINE_MODE ?? 'mirror').trim().toLowerCase() === 'mirror'; // même défaut que le pont
const report = analyzeSync(db, { storeId: env.BREAKLINE_STORE_ID ?? null, remote, mirror });
db.close();

if (argv.has('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const stamp = report.generated_at.slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const dir = resolve('data/reports');
  mkdirSync(dir, { recursive: true });
  const md = resolve(dir, `sync-check-${stamp}.md`);
  const csv = resolve(dir, `sync-check-${stamp}.csv`);
  writeFileSync(md, toMarkdown(report));
  writeFileSync(csv, toCsv(report));
  console.log(`Concordance POS ↔ BreakLine (${remote ? 'BreakLine interrogé' : 'POS seul'}), magasin ${report.store_id ?? '—'} :`);
  for (const f of report.findings) console.log(`  [${f.level}] ${f.text}`);
  if (!report.findings.length) console.log('  Tout concorde.');
  console.log(`Rapport : ${md}\nArticles à examiner : ${csv}`);
}
process.exit(report.findings.some((f) => f.level === 'critique') ? 2 : 0);
