// Import du catalogue de départ (fichier préparé avant la mise en production, feuille « Catalogue ») :
//   npm run import:catalogue -- <catalogue.xlsx> [--store st_2] [--update] [--dry-run]
// --update : un article dont le code est déjà en base prend les valeurs du fichier (sinon il est ignoré).
// --dry-run : lit le fichier et affiche le rapport sans rien écrire. Base : DB_PATH (défaut data/pos.db).
import { readFileSync } from 'node:fs';
import { all, get, openDb } from '../src/db.js';
import { CATALOGUE_SHEET, importCatalogue, parseCatalogue } from '../src/importCatalogue.js';
import { readSheet } from '../src/xlsx.js';

const argv = process.argv.slice(2);
const take = (name) => { const i = argv.indexOf(name); return i < 0 ? null : argv.splice(i, 2)[1] ?? ''; };
const has = (name) => { const i = argv.indexOf(name); if (i >= 0) argv.splice(i, 1); return i >= 0; };
const storeArg = take('--store');
const dryRun = has('--dry-run');
const update = has('--update');
const [file] = argv;
if (!file) {
  console.error('Usage : npm run import:catalogue -- <catalogue.xlsx> [--store st_2] [--update] [--dry-run]');
  process.exit(1);
}

const { products, rejected } = parseCatalogue(readSheet(readFileSync(file), CATALOGUE_SHEET));
const count = (f) => products.filter(f).length;
console.log(`Lu : ${products.length} articles (${count((p) => p.active)} actifs, ${count((p) => !p.stock_tracked)} à stock non suivi, `
  + `${count((p) => !p.barcode)} sans code-barres : code interne attribué).`);
if (rejected.length) {
  console.log(`  ${rejected.length} lignes refusées :`);
  for (const r of rejected.slice(0, 20)) console.log(`    ${r.code} ${r.name} : ${r.reason}`);
}
if (dryRun) { console.log('--dry-run : rien n’a été écrit.'); process.exit(0); }

const db = openDb(process.env.DB_PATH ?? 'data/pos.db');
const stores = all(db, 'SELECT id, name FROM stores WHERE active = 1 ORDER BY id');
const store = storeArg ? stores.find((s) => s.id === storeArg) : stores.length === 1 ? stores[0] : null;
if (!store) {
  console.error(storeArg ? `Magasin ${storeArg} introuvable.` : `Précisez le magasin avec --store (${stores.map((s) => `${s.id} = ${s.name}`).join(', ') || 'aucun magasin en base'}).`);
  process.exit(1);
}
const admin = get(db, "SELECT id FROM users WHERE role = 'admin' AND active = 1 ORDER BY created_at LIMIT 1");
if (!admin) { console.error('Aucun administrateur en base : créez-le d’abord (ADMIN_USERNAME / ADMIN_PASSWORD).'); process.exit(1); }

const r = importCatalogue(db, { products, storeId: store.id, userId: admin.id, update });
console.log(`Importé dans « ${store.name} » : ${r.created} articles créés, ${r.updated} mis à jour, ${r.skipped} déjà présents (ignorés), `
  + `${r.categories} catégories créées, ${r.stockLines} stocks de départ.`);
if (r.barcodeTaken.length) {
  console.log(`  ${r.barcodeTaken.length} articles non importés, code-barres déjà porté par un autre article :`);
  for (const b of r.barcodeTaken.slice(0, 20)) console.log(`    ${b.code} : ${b.barcode} (déjà sur ${b.owner})`);
}
