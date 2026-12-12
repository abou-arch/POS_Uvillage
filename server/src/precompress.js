// Compression faite une fois pour toutes à la construction (Dockerfile) : à côté de chaque fichier texte de la caisse
// et du back-office, sa version brotli (.br, niveau maximal) et gzip (.gz, niveau 9). Le serveur les envoie telles
// quelles (src/apps.js) : 20 à 25 % plus légères que le gzip calculé à chaque requête par Traefik, et aucun calcul.
// Sans dépendance (node:zlib). Autonome : lancé dans l'étape de construction, sans le reste du serveur.
//   node server/src/precompress.js pos-caisse/dist back-office/dist
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

/** Fichiers qui gagnent à être compressés (les images et polices woff2 le sont déjà). */
export const COMPRESSIBLE = /\.(js|mjs|css|html|svg|json|webmanifest|txt|xml|map)$/i;
const MIN_BYTES = 1024; // en dessous, les en-têtes pèsent plus que le gain

/** Écrit les .br et .gz d'un dossier (récursif). Une version qui ne gagne rien n'est pas écrite. */
export function precompress(dir) {
  const stats = { files: 0, before: 0, brotli: 0 };
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    const info = statSync(file);
    if (info.isDirectory()) {
      const sub = precompress(file);
      stats.files += sub.files; stats.before += sub.before; stats.brotli += sub.brotli;
      continue;
    }
    if (!COMPRESSIBLE.test(name) || info.size < MIN_BYTES) continue;
    const raw = readFileSync(file);
    const br = brotliCompressSync(raw, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length },
    });
    const gz = gzipSync(raw, { level: 9 });
    if (br.length < raw.length) writeFileSync(`${file}.br`, br);
    if (gz.length < raw.length) writeFileSync(`${file}.gz`, gz);
    stats.files += 1; stats.before += raw.length; stats.brotli += Math.min(br.length, raw.length);
  }
  return stats;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  for (const dir of process.argv.slice(2)) {
    const s = precompress(dir);
    console.log(`${dir} : ${s.files} fichiers, ${Math.round(s.before / 1024)} Ko → ${Math.round(s.brotli / 1024)} Ko en brotli`);
  }
}
