// Contrôle de concordance POS ↔ BreakLine lancé seul chaque nuit (contrat 0.14). Même analyse que
// `npm run breakline:check` (syncCheck.js), puis correction de ce qui se corrige sans risque :
//
//   - stock, prix ou article absent chez BreakLine : l'article est remis dans la file du miroir. Le miroir envoie des
//     valeurs ABSOLUES (stock réel, prix du POS) : le renvoyer ne peut que remettre BreakLine d'accord avec le POS ;
//   - le reste (doublons de catégories, articles d'un seul côté…) demande une décision humaine : rapporté seulement.
//
// Le rapport est gardé dans les réglages (clé breakline_check) : le tableau de bord et la page BreakLine l'affichent.
// Planification sans cron : un contrôle toutes les 10 minutes regarde s'il est l'heure (3 h, heure du magasin) et si
// la nuit n'est pas déjà faite ; un serveur redémarré dans la nuit ne relance donc pas un second contrôle.
import { getSetting, nowIso, run, setSetting, tx } from './db.js';
import { localParts, timezoneOf } from './reports.js';
import { analyzeSync, fetchBreakline } from './syncCheck.js';

export const CHECK_KEY = 'breakline_check';
export const CHECK_HOUR = 3;
const TICK_MS = 10 * 60_000;

/** Remet des articles dans la file du miroir (ils repartiront au prochain envoi, avec leur valeur actuelle). */
export function requeueProducts(db, ids) {
  const unique = [...new Set(ids)];
  tx(db, () => {
    for (const id of unique) {
      run(db, `INSERT INTO breakline_mirror_dirty (kind, id, seq)
        VALUES ('p', ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM breakline_mirror_dirty))
        ON CONFLICT (kind, id) DO UPDATE SET seq = excluded.seq`, id);
    }
  });
  return unique.length;
}

/**
 * Une passe : lecture de BreakLine, analyse, correction, rapport gardé. Ne lève jamais d'erreur : un BreakLine
 * injoignable donne un rapport en échec (affiché), et le contrôle de la nuit suivante réessaie.
 */
export async function runCheck(db, { url, apiKey, storeId, bridge = null, fetchImpl = fetch, now = new Date(), trigger = 'nuit' }) {
  const base = { at: nowIso(now), trigger };
  let report;
  try {
    const remote = await fetchBreakline({ url, apiKey, fetchImpl });
    const analysis = analyzeSync(db, { storeId, remote, now, mirror: true });
    const toResend = [
      ...analysis.stock.mismatches.map((m) => m.id),
      ...analysis.products.price_gaps.map((m) => m.id),
      ...analysis.products.missing_remotely.map((m) => m.id),
    ];
    const requeued = toResend.length ? requeueProducts(db, toResend) : 0;
    if (requeued) bridge?.schedule();
    report = {
      ...base,
      ok: true,
      checked: analysis.stock.checked,
      stock_mismatches: analysis.stock.mismatches.length,
      price_gaps: analysis.products.price_gaps.length,
      missing_remotely: analysis.products.missing_remotely.length,
      requeued,
      // Les 20 premiers écarts de stock, pour savoir quoi regarder si ça se répète.
      samples: analysis.stock.mismatches.slice(0, 20).map((m) => ({ code: m.code, name: m.name, pos: m.pos, breakline: m.breakline })),
      findings: analysis.findings,
    };
  } catch (e) {
    report = { ...base, ok: false, error: String(e?.message ?? e) };
  }
  setSetting(db, CHECK_KEY, report);
  return report;
}

export const lastCheck = (db) => getSetting(db, CHECK_KEY, null);

/** C'est l'heure du contrôle et la nuit n'est pas encore faite ? (jour et heure dans le fuseau du magasin) */
export function isDue(last, now, timeZone, hour = CHECK_HOUR) {
  const here = localParts(now.toISOString(), timeZone);
  if (here.hour < hour) return false;
  if (!last?.at || last.trigger !== 'nuit') return true;
  return localParts(last.at, timeZone).day !== here.day;
}

/** Démarre la planification (mode miroir seulement). Renvoie la fonction d'arrêt. */
export function startNightlyCheck(db, { url, apiKey, storeId, bridge, log = console }) {
  let running = false;
  const tick = async () => {
    if (running || !isDue(lastCheck(db), new Date(), timezoneOf(db))) return;
    running = true;
    try {
      const r = await runCheck(db, { url, apiKey, storeId, bridge });
      if (!r.ok) log.warn(`Contrôle de nuit BreakLine en échec : ${r.error}`);
      else if (r.requeued) log.info(`Contrôle de nuit BreakLine : ${r.requeued} article(s) renvoyé(s) pour corriger un écart.`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), TICK_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
