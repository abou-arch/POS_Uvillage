// Envoi unique du catalogue du POS vers BreakLine (par exemple après la reprise de Falcon) :
//   npm run breakline:export -- --dry-run   compte seulement, et liste les noms déjà présents dans BreakLine
//   npm run breakline:export                met en file les articles actifs, à la pièce, pas encore reliés, HORS LIGNE
//   npm run breakline:export -- --online    … et proposés en précommande (à éviter pour tout un catalogue)
// Le serveur en marche (avec BREAKLINE_URL) envoie ensuite la file, par lots de 50. Base : DB_PATH (défaut data/pos.db).
import { exportCatalog } from '../src/breaklineExport.js';
import { openDb } from '../src/db.js';

const argv = new Set(process.argv.slice(2));
const unknown = [...argv].filter((a) => !['--dry-run', '--online'].includes(a));
if (unknown.length) {
  console.error(`Option inconnue : ${unknown.join(' ')}. Usage : npm run breakline:export -- [--dry-run] [--online]`);
  process.exit(1);
}

const db = openDb(process.env.DB_PATH ?? 'data/pos.db');
const r = exportCatalog(db, { online: argv.has('--online'), dryRun: argv.has('--dry-run') });

console.log(`${r.candidates} article(s) à envoyer à BreakLine${argv.has('--online') ? ', proposés en précommande' : ', hors ligne (non proposés en précommande)'}.`);
if (r.weighed) console.log(`  ${r.weighed} article(s) au poids ignoré(s) : BreakLine compte en pièces.`);
if (r.already_queued) console.log(`  ${r.already_queued} article(s) déjà en file.`);
if (r.same_names.length) {
  console.log(`  ${r.same_names.length} nom(s) déjà présent(s) dans BreakLine : risque de doublon sur le site, à vérifier avant :`);
  for (const p of r.same_names.slice(0, 30)) console.log(`    ${p.code} ${p.name}`);
  if (r.same_names.length > 30) console.log(`    … et ${r.same_names.length - 30} autres`);
}
if (argv.has('--dry-run')) {
  console.log('--dry-run : rien n’a été écrit.');
} else {
  console.log(`${r.queued} article(s) mis en file. Le serveur les enverra à sa prochaine synchronisation avec BreakLine.`);
  console.log('Pensez ensuite à un inventaire des articles reliés : pour eux, le stock de BreakLine fait foi.');
}
