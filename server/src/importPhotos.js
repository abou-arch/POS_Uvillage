// Import en lot des photos d'articles sur le serveur (contrat 0.15) : un dossier de fichiers nommés par code-barres ou
// code article (6111245001234.jpg, IT0001.png), déjà réduits (1 000 px environ). Même règle que le back-office.
//   node src/importPhotos.js <dossier> [--replace]
// Sans --replace, un article qui a déjà une photo la garde. Dans le conteneur Docker :
//   docker exec pos-uvillage node server/src/importPhotos.js /app/server/data/import-photos
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { findProduct, savePhoto } from './photos.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const [dir, ...flags] = process.argv.slice(2);
if (!dir) {
  console.error('Usage : node src/importPhotos.js <dossier> [--replace]');
  process.exit(1);
}
const replace = flags.includes('--replace');
const dbPath = resolve(root, env.DB_PATH ?? 'data/pos.db');
const port = Number(env.PORT) || 4100;
const publicUrl = env.PUBLIC_URL ?? (env.POS_DOMAIN ? `https://${env.POS_DOMAIN}` : `http://${env.HOST ?? '127.0.0.1'}:${port}`);
const photos = { dir: resolve(dirname(dbPath), 'photos'), publicUrl };
const db = openDb(dbPath);

const count = { saved: 0, unchanged: 0, kept: 0, unknown: 0, invalid: 0 };
const unknown = [];
for (const name of readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort()) {
  const product = findProduct(db, name);
  if (!product) {
    count.unknown += 1;
    unknown.push(name);
    continue;
  }
  if (product.image_url && !replace) {
    count.kept += 1;
    continue;
  }
  try {
    count[savePhoto(db, photos, product, readFileSync(join(dir, name))).status] += 1;
  } catch (e) {
    count.invalid += 1;
    console.warn(`${name} : ${e.message}`);
  }
}
console.log(`Photos : ${count.saved} enregistrées, ${count.unchanged} déjà là, ${count.kept} articles qui avaient déjà une photo `
  + `(gardée${replace ? '' : ', --replace pour la remplacer'}), ${count.unknown} sans article, ${count.invalid} illisibles.`);
if (unknown.length) console.log(`Sans article : ${unknown.slice(0, 20).join(', ')}${unknown.length > 20 ? '…' : ''}`);
console.log(`Adresse des photos : ${publicUrl}/photos/ — BreakLine les reçoit au prochain passage du miroir.`);
