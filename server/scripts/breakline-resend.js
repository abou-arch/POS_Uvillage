// Renvoie tout le catalogue et les clients à BreakLine au prochain cycle (échange B2B, BREAKLINE_MODE=mirror).
// Utile après une remise à zéro de la base BreakLine, un article supprimé là-bas, ou un écart signalé par
// `npm run breakline:check`. Sans risque : BreakLine retrouve chaque article par son id (pos_ref), rien n'est dupliqué.
// Le serveur POS peut tourner pendant ce temps : il lit la file à son prochain passage (15 s).
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureMirrorSchema, mirrorPending, resetMirror } from '../src/breaklineMirror.js';

const db = new DatabaseSync(resolve(process.env.DB_PATH ?? 'data/pos.db'));
db.exec('PRAGMA busy_timeout = 5000');
ensureMirrorSchema(db);
resetMirror(db);
const p = mirrorPending(db);
db.close();
console.log(`${p.products} article(s) et ${p.customers} client(s) partiront vers BreakLine dans les 15 s (serveur POS lancé).`);
