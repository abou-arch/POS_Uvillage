// Fréquence de vente des articles : nombre de tickets des 30 derniers jours qui contiennent l'article (ventes non
// annulées, tous magasins ; une précommande BreakLine retirée au magasin est un ticket comme un autre). La caisse trie sa
// grille avec, BreakLine son catalogue (envoyé par le miroir).
//
// Recalculée au démarrage puis toutes les heures. Seuls les articles dont le chiffre change sont réécrits : leur
// updated_at avance, ce qui les fait partir vers la caisse (mise à jour par date) et vers BreakLine (file du miroir).
import { all, run, stampNow, tx } from './db.js';

export const POPULARITY_DAYS = 30;
const EVERY_MS = 60 * 60_000;

/** Tickets par article sur [now - 30 jours, now[ : Map(product_id → nombre de tickets). */
export function salesFrequency(db, now = new Date()) {
  const from = new Date(now.getTime() - POPULARITY_DAYS * 86_400_000).toISOString();
  const counts = new Map();
  for (const row of all(db, "SELECT doc FROM sales WHERE status <> 'cancelled' AND created_at >= ? AND created_at < ?", from, now.toISOString())) {
    let lines;
    try {
      lines = JSON.parse(row.doc).lines;
    } catch {
      continue;
    }
    if (!Array.isArray(lines)) continue;
    for (const id of new Set(lines.map((l) => l?.product_id).filter((id) => typeof id === 'string'))) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/** Met products.sales_30d à jour ; renvoie le nombre d'articles changés. */
export function refreshPopularity(db, now = new Date()) {
  const counts = salesFrequency(db, now);
  let changed = 0;
  tx(db, () => {
    for (const p of all(db, 'SELECT id, sales_30d FROM products')) {
      const n = counts.get(p.id) ?? 0;
      if (n === p.sales_30d) continue;
      run(db, 'UPDATE products SET sales_30d = ?, updated_at = ? WHERE id = ?', n, stampNow(), p.id);
      changed += 1;
    }
  });
  return changed;
}

/** Calcul au démarrage puis toutes les heures. Ne lève jamais : une erreur va dans le journal. */
export function startPopularity(db, log = console) {
  const run_ = () => {
    try {
      const n = refreshPopularity(db);
      if (n) log.info(`Fréquence de vente mise à jour pour ${n} article(s).`);
    } catch (e) {
      log.warn(`Fréquence de vente non calculée : ${e?.message ?? e}`);
    }
  };
  run_();
  const timer = setInterval(run_, EVERY_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
