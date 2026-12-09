// Contrôle de concordance POS ↔ BreakLine (npm run breakline:check). LECTURE SEULE des deux côtés : rien n'est modifié,
// ni dans la base du POS, ni chez BreakLine. Le rapport dit ce qui diverge et qui doit trancher.
//
//   Catégories : deux listes rapprochées par le nom aujourd'hui (le POS envoie un nom, BreakLine le retrouve ou le crée) :
//                doublons (« Boissons » du POS et « Boissons » de BreakLine), catégories d'un seul côté, quasi-doublons.
//   Articles   : reliés ou non, même code-barres pas encore relié, même nom sans code-barres (doublon probable),
//                prix et catégorie différents pour un article relié, articles présents d'un seul côté.
//   Stock      : pour un article relié, stock du POS = stock BreakLine + mouvements pas encore envoyés (règle du pont).
//   Files      : envois en attente ou abandonnés (mouvements, articles, retraits de précommande).
//   Clients    : remises du POS inconnues de BreakLine.
import { apiBase, BreaklineError, priceToCents, toProduct } from './breakline.js';
import { normalizeBarcode } from '../../pos-caisse/src/lib/barcode.js';

const PAGE_SIZE = 100;
const MAX_PAGES = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Nom comparable : sans casse, sans accents, ponctuation et espaces réduits (« BIEN ETRE » = « Bien être »). */
export const comparable = (name) =>
  String(name ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Distance d'édition (Levenshtein), arrêtée dès qu'elle dépasse `max`. */
export function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

const code = (barcode) => {
  const n = normalizeBarcode(barcode);
  return n.ok ? n.code : null;
};

/**
 * Catalogue BreakLine lu avec la clé d'API de la caisse, en GET seulement : catégories et articles (/pos/items/).
 * Renvoie { categories, items } ; lève BreaklineError (status 0 : réseau, tunnel coupé ou page HTML).
 */
export async function fetchBreakline({ url, apiKey, fetchImpl = fetch, timeoutMs = 15_000 }) {
  const base = apiBase(url);
  async function get(path) {
    let res;
    try {
      res = await fetchImpl(`${base}${path}`, {
        headers: {
          Accept: 'application/json',
          'ngrok-skip-browser-warning': '1',
          ...(apiKey ? { Authorization: `PosKey ${apiKey}` } : {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new BreaklineError(0, `BreakLine injoignable (${e?.message ?? e})`);
    }
    if (res.headers.get('ngrok-error-code')) throw new BreaklineError(0, 'tunnel ngrok indisponible : BreakLine est arrêté ou son adresse a changé');
    const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
    if (res.status === 401 || res.status === 403) throw new BreaklineError(res.status, 'clé d’API refusée par BreakLine (révoquée, ou adresse IP non autorisée)');
    if (!res.ok || !isJson) throw new BreaklineError(isJson ? res.status : 0, `réponse HTTP ${res.status} inattendue (${path})`);
    return res.json();
  }
  async function list(path) {
    const out = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const data = await get(`${path}?page=${page}&page_size=${PAGE_SIZE}`);
      if (!Array.isArray(data?.results)) throw new BreaklineError(0, `liste illisible (${path})`);
      out.push(...data.results);
      if (!data.next || data.results.length === 0) return out;
    }
    throw new BreaklineError(0, `liste trop longue (${path})`);
  }
  return { categories: await list('/categories/'), items: await list('/pos/items/') };
}

const tableExists = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
const hasColumn = (db, table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

function queueState(db, table, idColumn) {
  if (!tableExists(db, table)) return { pending: 0, dropped: 0, oldest_pending: null, reasons: [] };
  const counts = db.prepare(`SELECT status, COUNT(*) AS n, MIN(created_at) AS oldest FROM ${table} GROUP BY status`).all();
  const by = Object.fromEntries(counts.map((c) => [c.status, c]));
  const reasons = db
    .prepare(`SELECT coalesce(last_error, '?') AS reason, COUNT(*) AS n, MIN(${idColumn}) AS example FROM ${table}
      WHERE status = 'dropped' GROUP BY reason ORDER BY n DESC LIMIT 10`)
    .all();
  return { pending: by.pending?.n ?? 0, dropped: by.dropped?.n ?? 0, oldest_pending: by.pending?.oldest ?? null, reasons };
}

/**
 * Analyse de concordance. `remote` : { categories, items } lu chez BreakLine, ou null (analyse du POS seul).
 * Fonction pure sur la base (SELECT uniquement).
 */
export function analyzeSync(db, { storeId, remote = null, now = new Date(), mirror = false } = {}) {
  const linkedColumns = hasColumn(db, 'products', 'source');
  const sourceSql = linkedColumns ? 'p.source' : 'NULL';
  const products = db
    .prepare(`SELECT p.id, p.code, p.barcode, p.name, p.category_id, p.price_ttc, p.unit, p.active, ${sourceSql} AS source,
        ${linkedColumns ? 'p.breakline_id' : 'NULL'} AS breakline_id, s.quantity AS stock
      FROM products p LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = ?`)
    .all(storeId ?? '');
  const active = products.filter((p) => p.active === 1);
  const categories = db.prepare('SELECT id, name FROM categories').all();
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const activeByCategory = new Map();
  for (const p of active) activeByCategory.set(p.category_id, (activeByCategory.get(p.category_id) ?? 0) + 1);

  // --- Catégories -----------------------------------------------------------------------------------------------
  const posCats = categories.filter((c) => !UUID.test(c.id)); // les catégories reçues de BreakLine ont son id (UUID)
  const blCats = remote
    ? remote.categories.filter((c) => typeof c?.id === 'string' && typeof c.name === 'string' && c.name.trim())
    : categories.filter((c) => UUID.test(c.id));
  const remoteItemsByCat = new Map();
  for (const it of remote?.items ?? []) remoteItemsByCat.set(it.category, (remoteItemsByCat.get(it.category) ?? 0) + 1);
  const itemsIn = (c) => (remote ? remoteItemsByCat.get(c.id) ?? 0 : activeByCategory.get(c.id) ?? 0);
  const blByName = new Map(blCats.map((c) => [comparable(c.name), c]));
  const posByName = new Map(posCats.map((c) => [comparable(c.name), c]));

  const doubled = posCats
    .filter((c) => blByName.has(comparable(c.name)))
    .map((c) => {
      const bl = blByName.get(comparable(c.name));
      return { name: c.name, pos_id: c.id, breakline_id: bl.id, breakline_name: bl.name, pos_products: activeByCategory.get(c.id) ?? 0, breakline_items: itemsIn(bl) };
    });
  const onlyPos = posCats
    .filter((c) => !blByName.has(comparable(c.name)))
    .map((c) => ({ id: c.id, name: c.name, products: activeByCategory.get(c.id) ?? 0 }))
    .sort((a, b) => b.products - a.products);
  const onlyBreakline = blCats
    .filter((c) => !posByName.has(comparable(c.name)))
    .map((c) => ({ id: c.id, name: c.name, items: itemsIn(c) }));
  // Quasi-doublons entre catégories (des deux listes) : même nom à la casse ou aux accents près, ou à une lettre près.
  const allCats = [...posCats.map((c) => ({ ...c, side: 'POS' })), ...blCats.map((c) => ({ ...c, side: 'BreakLine' }))];
  const nearDuplicates = [];
  for (let i = 0; i < allCats.length; i += 1) {
    for (let j = i + 1; j < allCats.length; j += 1) {
      const [a, b] = [allCats[i], allCats[j]];
      if (a.side !== b.side && comparable(a.name) === comparable(b.name)) continue; // déjà dans `doubled`
      const [ka, kb] = [comparable(a.name), comparable(b.name)];
      const close = ka === kb || (Math.min(ka.length, kb.length) >= 5 && editDistance(ka, kb, 1) <= 1);
      if (close) nearDuplicates.push({ a: `${a.name} (${a.side})`, b: `${b.name} (${b.side})` });
    }
  }

  // --- Articles -------------------------------------------------------------------------------------------------
  const isRemote = (p) => p.source === 'breakline' || p.source === 'linked';
  const posOnly = active.filter((p) => !isRemote(p));
  const posOnlyUnit = posOnly.filter((p) => p.unit === 'unit');
  const productReport = {
    pos_only_unit: posOnlyUnit.length,
    pos_only_kg: posOnly.length - posOnlyUnit.length,
    linked: active.filter((p) => p.source === 'linked').length,
    from_breakline: active.filter((p) => p.source === 'breakline').length,
    pos_only_unit_without_barcode: posOnlyUnit.filter((p) => !code(p.barcode)).length,
    remote_items: remote ? remote.items.length : null,
    remote_invalid: [],
    barcode_matches: [],
    same_name: [],
    price_gaps: [],
    category_gaps: [],
    missing_locally: [],
    missing_remotely: [],
  };
  const stockReport = { checked: 0, mismatches: [] };

  if (remote && mirror) {
    // Échange B2B (0.12) : chaque article du POS doit exister chez BreakLine sous son id (pos_ref), avec le même prix
    // et le stock du POS reçu (pos_stock). Un article encore dans la file d'envoi est « en attente », pas un écart.
    const waiting = new Set(tableExists(db, 'breakline_mirror_dirty')
      ? db.prepare("SELECT id FROM breakline_mirror_dirty WHERE kind = 'p'").all().map((r) => r.id) : []);
    const byRef = new Map();
    for (const raw of remote.items) {
      if (typeof raw?.pos_ref === 'string' && raw.pos_ref && raw.product_id === raw.id) byRef.set(raw.pos_ref, raw);
      else if (!raw?.pos_ref) productReport.missing_locally.push({ breakline_id: raw?.id, name: raw?.name, price: priceToCents(raw?.price), category: null });
    }
    const localIds = new Set(products.map((p) => p.id));
    for (const [ref, raw] of byRef) {
      if (!localIds.has(ref)) productReport.missing_locally.push({ breakline_id: raw.id, name: raw.name, price: priceToCents(raw.price), category: null });
    }
    for (const local of active) {
      if (waiting.has(local.id)) continue;
      const it = byRef.get(local.id);
      if (!it) {
        productReport.missing_remotely.push({ id: local.id, code: local.code, name: local.name, source: local.source ?? 'pos' });
        continue;
      }
      const price = priceToCents(it.price);
      if (price !== null && price !== local.price_ttc) {
        productReport.price_gaps.push({ id: local.id, code: local.code, name: local.name, pos_price: local.price_ttc, breakline_price: price });
      }
      if (storeId && it.pos_stock !== null && it.pos_stock !== undefined) {
        stockReport.checked += 1;
        const milli = local.stock ?? 0;
        const expected = local.unit === 'kg' ? Math.max(0, milli) : Math.max(0, Math.floor(milli / 1000) * 1000);
        const remoteMilli = Math.round(Number(it.pos_stock) * 1000);
        if (remoteMilli !== expected) {
          stockReport.mismatches.push({ id: local.id, code: local.code, name: local.name, pos: expected / 1000, breakline: Number(it.pos_stock), pending: 0, gap: (expected - remoteMilli) / 1000 });
        }
      }
    }
    productReport.mirror_waiting = waiting.size;
  } else if (remote) {
    const byId = new Map(products.map((p) => [p.id, p]));
    const pending = new Map();
    if (tableExists(db, 'breakline_outbox')) {
      for (const r of db.prepare("SELECT item_id, SUM(delta) AS d FROM breakline_outbox WHERE status = 'pending' GROUP BY item_id").all()) pending.set(r.item_id, r.d);
    }
    const posOnlyByBarcode = new Map();
    const posOnlyByName = new Map();
    for (const p of posOnlyUnit) {
      const c = code(p.barcode);
      if (c) posOnlyByBarcode.set(c, p);
      const k = comparable(p.name);
      posOnlyByName.set(k, [...(posOnlyByName.get(k) ?? []), p]);
    }
    const seenLocal = new Set();
    for (const raw of remote.items) {
      const it = toProduct(raw, 0);
      if (!it) {
        productReport.remote_invalid.push(raw?.name ?? raw?.id ?? '?');
        continue;
      }
      // Id local d'un article BreakLine : son pos_ref s'il est né au POS (et pas reçu de BreakLine), sinon son id.
      const own = it.pos_ref ? byId.get(it.pos_ref) : null;
      const localId = own && own.source !== 'breakline' ? own.id : it.id;
      const local = byId.get(localId);
      const remoteCat = remote.categories.find((c) => c.id === it.category_id)?.name ?? null;
      if (!local || !isRemote(local) || local.active !== 1) {
        const byBarcode = it.barcode ? posOnlyByBarcode.get(it.barcode) : null;
        const byName = posOnlyByName.get(comparable(it.name)) ?? [];
        if (byBarcode) {
          productReport.barcode_matches.push(pair(byBarcode, it, remoteCat));
          seenLocal.add(byBarcode.id);
        } else if (byName.length) {
          for (const p of byName) productReport.same_name.push(pair(p, it, remoteCat));
        } else {
          productReport.missing_locally.push({ breakline_id: it.id, name: it.name, price: it.price_ttc, category: remoteCat });
        }
        continue;
      }
      seenLocal.add(localId);
      if (local.price_ttc !== it.price_ttc) productReport.price_gaps.push({ id: localId, code: local.code, name: local.name, pos_price: local.price_ttc, breakline_price: it.price_ttc });
      if (it.category_id && local.category_id !== it.category_id) {
        productReport.category_gaps.push({ id: localId, code: local.code, name: local.name, pos_category: catName.get(local.category_id) ?? null, breakline_category: remoteCat });
      }
      if (local.unit === 'unit' && storeId) {
        stockReport.checked += 1;
        const waiting = pending.get(localId) ?? 0;
        const expected = (it.stock + waiting) * 1000;
        const current = local.stock ?? 0;
        if (current !== expected) {
          stockReport.mismatches.push({ id: localId, code: local.code, name: local.name, pos: current / 1000, breakline: it.stock, pending: waiting, gap: (current - expected) / 1000 });
        }
      }
    }
    productReport.missing_remotely = active
      .filter((p) => isRemote(p) && !seenLocal.has(p.id))
      .map((p) => ({ id: p.id, code: p.code, name: p.name, source: p.source }));
  }

  // --- Files d'envoi et clients ----------------------------------------------------------------------------------
  const queues = {
    movements: queueState(db, 'breakline_outbox', 'item_id'),
    products: queueState(db, 'breakline_product_outbox', 'product_id'),
    pickups: queueState(db, 'breakline_order_outbox', 'order_code'),
  };
  const customers = tableExists(db, 'customers')
    ? db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(discount_percent IS NOT NULL), 0) AS with_discount,
        COALESCE(SUM(coalesce(phone, '') <> ''), 0) AS with_phone, COALESCE(SUM(coalesce(matricule, '') <> ''), 0) AS with_matricule
        FROM customers`).get()
    : { total: 0, with_discount: 0, with_phone: 0, with_matricule: 0 };

  const report = {
    generated_at: now.toISOString(),
    store_id: storeId ?? null,
    remote: remote ? { categories: remote.categories.length, items: remote.items.length } : null,
    categories: { pos: posCats.length, breakline: blCats.length, doubled, only_pos: onlyPos, only_breakline: onlyBreakline, near_duplicates: nearDuplicates },
    mirror,
    rejected: mirror && tableExists(db, 'breakline_mirror_state')
      ? Object.entries(JSON.parse(db.prepare("SELECT value FROM breakline_mirror_state WHERE key = 'rejected'").get()?.value ?? '{}'))
        .map(([id, x]) => ({ id, ...x }))
      : [],
    products: productReport,
    stock: stockReport,
    queues,
    customers: { ...customers },
  };
  report.findings = findings(report);
  return report;
}

function pair(p, it, remoteCat) {
  return {
    pos_id: p.id,
    code: p.code,
    pos_name: p.name,
    pos_barcode: p.barcode ?? null,
    pos_price: p.price_ttc,
    breakline_id: it.id,
    breakline_name: it.name,
    breakline_barcode: it.barcode,
    breakline_price: it.price_ttc,
    breakline_category: remoteCat,
    same_price: p.price_ttc === it.price_ttc,
  };
}

/** Constats lisibles, du plus grave au moins grave : `level` critique | attention | info. */
function findings(r) {
  if (r.mirror) return mirrorFindings(r);
  const out = [];
  const add = (level, text) => out.push({ level, text });
  const p = r.products;
  if (r.stock.mismatches.length) add('critique', `${r.stock.mismatches.length} article(s) relié(s) dont le stock du POS ≠ stock BreakLine + envois en attente (écart passager possible pendant une synchro : relancer pour confirmer).`);
  if (r.queues.movements.dropped) add('critique', `${r.queues.movements.dropped} mouvement(s) de stock abandonné(s) : BreakLine ne les a pas comptés.`);
  if (r.queues.pickups.dropped) add('critique', `${r.queues.pickups.dropped} retrait(s) de précommande abandonné(s) : commandes encaissées mais pas terminées chez BreakLine.`);
  if (p.missing_remotely.length) add('critique', `${p.missing_remotely.length} article(s) relié(s) au POS absents du catalogue BreakLine.`);
  if (p.price_gaps.length) add('attention', `${p.price_gaps.length} article(s) relié(s) avec un prix différent (BreakLine fait foi à la synchro suivante).`);
  if (r.categories.doubled.length) add('attention', `${r.categories.doubled.length} catégorie(s) en double (même nom au POS et chez BreakLine) : ${r.categories.doubled.map((d) => d.name).join(', ')}.`);
  if (p.same_name.length) add('attention', `${p.same_name.length} article(s) du POS ont le même nom qu'un article BreakLine sans code-barres commun : doublons probables, à vérifier avant l'export.`);
  if (p.barcode_matches.length) add('attention', `${p.barcode_matches.length} article(s) portent le même code-barres des deux côtés mais ne sont pas encore reliés.`);
  if (r.categories.near_duplicates.length) add('attention', `${r.categories.near_duplicates.length} paire(s) de catégories presque identiques (orthographe) à fusionner.`);
  if (p.category_gaps.length) add('attention', `${p.category_gaps.length} article(s) relié(s) rangés dans une autre catégorie qu'au POS.`);
  if (r.queues.products.dropped) add('attention', `${r.queues.products.dropped} article(s) du POS refusés par BreakLine à la création.`);
  if (r.customers.with_discount) add('attention', `${r.customers.with_discount} client(s) avec une remise au POS : BreakLine ne la connaît pas (prix en ligne ≠ prix au magasin).`);
  if (p.pos_only_unit) add('info', `${p.pos_only_unit} article(s) à la pièce n'existent qu'au POS (dont ${p.pos_only_unit_without_barcode} sans code-barres : rapprochement par le nom seulement).`);
  if (r.remote) {
    if (r.categories.only_pos.length) add('info', `${r.categories.only_pos.length} catégorie(s) n'existent qu'au POS, ${r.categories.only_breakline.length} que chez BreakLine.`);
    if (p.missing_locally.length) add('info', `${p.missing_locally.length} article(s) BreakLine pas encore à la caisse (synchro en cours, ou article refusé).`);
  } else {
    add('info', 'BreakLine non interrogé : analyse du POS seul (catégories reçues lors des synchros précédentes).');
  }
  if (p.pos_only_kg) add('info', `${p.pos_only_kg} article(s) au kg restent au POS seulement (normal : BreakLine compte en pièces).`);
  if (r.queues.movements.pending + r.queues.pickups.pending + r.queues.products.pending) {
    add('info', `En attente d'envoi : ${r.queues.movements.pending} mouvement(s), ${r.queues.products.pending} article(s), ${r.queues.pickups.pending} retrait(s).`);
  }
  return out;
}

/** Échange B2B : le POS envoie tout, BreakLine relie les catégories et garde sa vitrine. Seuls comptent les écarts réels. */
function mirrorFindings(r) {
  const out = [];
  const add = (level, text) => out.push({ level, text });
  const p = r.products;
  if (!r.remote) {
    add('info', 'BreakLine non interrogé : analyse du POS seul.');
    return out;
  }
  if (p.missing_remotely.length) add('critique', `${p.missing_remotely.length} article(s) actif(s) du POS absents de BreakLine : lancez npm run breakline:resend (le serveur POS les renvoie en 15 s).`);
  if (r.stock.mismatches.length) add('critique', `${r.stock.mismatches.length} article(s) avec un stock différent chez BreakLine (passager pendant une synchro : relancez pour confirmer).`);
  if (p.price_gaps.length) add('critique', `${p.price_gaps.length} article(s) avec un prix différent chez BreakLine.`);
  if (r.rejected?.length) add('critique', `${r.rejected.length} article(s) refusés par BreakLine au dernier envoi : ${r.rejected.slice(0, 5).map((x) => `${x.name} (${x.error})`).join(', ')}.`);
  if (r.queues.pickups.dropped) add('critique', `${r.queues.pickups.dropped} retrait(s) de précommande abandonné(s) : commandes encaissées mais pas terminées chez BreakLine.`);
  if (p.mirror_waiting) add('info', `${p.mirror_waiting} article(s) encore dans la file d'envoi (partent dans les 15 s si le serveur POS tourne).`);
  if (p.missing_locally.length) add('info', `${p.missing_locally.length} article(s) créés dans BreakLine seulement (hors caisse : ils ne se vendent pas au comptoir).`);
  if (!out.length) add('info', `Tout est en phase : ${r.stock.checked} article(s) actif(s), même prix et même stock des deux côtés.`);
  return out;
}

const dh = (cents) => (cents === null || cents === undefined ? '—' : `${Math.trunc(cents / 100)},${String(Math.abs(cents) % 100).padStart(2, '0')} DH`);
const cell = (v) => String(v ?? '—').replace(/\|/g, '/').replace(/\n/g, ' ');

/** Rapport lisible (Markdown). Les longues listes sont coupées : le CSV donne tout. */
export function toMarkdown(r, { limit = 30 } = {}) {
  const lines = [];
  const table = (head, rows) => {
    if (!rows.length) return lines.push('_Aucun._', '');
    lines.push(`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`);
    for (const row of rows.slice(0, limit)) lines.push(`| ${row.map(cell).join(' | ')} |`);
    if (rows.length > limit) lines.push('', `… et ${rows.length - limit} autre(s) (voir le CSV).`);
    lines.push('');
  };
  lines.push(`# Concordance POS ↔ BreakLine`, '', `${r.generated_at} · magasin ${r.store_id ?? '—'} · ` +
    (r.remote ? `BreakLine : ${r.remote.items} articles, ${r.remote.categories} catégories` : 'BreakLine non interrogé'), '');
  lines.push('## Constats', '');
  for (const f of r.findings) lines.push(`- **${f.level}** : ${f.text}`);
  if (!r.findings.length) lines.push('- Tout concorde.');
  lines.push('', '## Catégories', '', `POS : ${r.categories.pos} · BreakLine : ${r.categories.breakline}`, '', '### En double (même nom des deux côtés)', '');
  table(['Nom', 'Articles POS', 'Articles BreakLine'], r.categories.doubled.map((d) => [d.name, d.pos_products, d.breakline_items]));
  lines.push('### Presque identiques', '');
  table(['Catégorie', 'Catégorie'], r.categories.near_duplicates.map((n) => [n.a, n.b]));
  lines.push('### Seulement au POS', '');
  table(['Nom', 'Articles actifs'], r.categories.only_pos.map((c) => [c.name, c.products]));
  lines.push('### Seulement chez BreakLine', '');
  table(['Nom', 'Articles'], r.categories.only_breakline.map((c) => [c.name, c.items]));
  const p = r.products;
  lines.push('## Articles', '', `POS seul à la pièce : ${p.pos_only_unit} (sans code-barres : ${p.pos_only_unit_without_barcode}) · au kg : ${p.pos_only_kg} · ` +
    `reliés : ${p.linked} · venus de BreakLine : ${p.from_breakline}` + (p.remote_items === null ? '' : ` · catalogue BreakLine : ${p.remote_items}`), '');
  lines.push('### Même code-barres, pas encore reliés', '');
  table(['Code POS', 'Nom POS', 'Prix POS', 'Nom BreakLine', 'Prix BreakLine'], p.barcode_matches.map((m) => [m.code, m.pos_name, dh(m.pos_price), m.breakline_name, dh(m.breakline_price)]));
  lines.push('### Même nom, sans code-barres commun (doublons probables)', '');
  table(['Code POS', 'Nom POS', 'Prix POS', 'Nom BreakLine', 'Prix BreakLine'], p.same_name.map((m) => [m.code, m.pos_name, dh(m.pos_price), m.breakline_name, dh(m.breakline_price)]));
  lines.push('### Prix différents (articles reliés)', '');
  table(['Code', 'Nom', 'POS', 'BreakLine'], p.price_gaps.map((g) => [g.code, g.name, dh(g.pos_price), dh(g.breakline_price)]));
  lines.push('### Catégorie différente (articles reliés)', '');
  table(['Code', 'Nom', 'POS', 'BreakLine'], p.category_gaps.map((g) => [g.code, g.name, g.pos_category, g.breakline_category]));
  lines.push('### Reliés au POS mais absents de BreakLine', '');
  table(['Code', 'Nom', 'Origine'], p.missing_remotely.map((m) => [m.code, m.name, m.source]));
  lines.push('### Chez BreakLine mais pas encore à la caisse', '');
  table(['Nom', 'Prix', 'Catégorie'], p.missing_locally.map((m) => [m.name, dh(m.price), m.category]));
  lines.push('## Stock des articles reliés', '', `${r.stock.checked} article(s) contrôlé(s).`, '');
  table(['Code', 'Nom', 'POS', 'BreakLine', 'En attente', 'Écart'], r.stock.mismatches.map((m) => [m.code, m.name, m.pos, m.breakline, m.pending, m.gap]));
  lines.push('## Files d’envoi vers BreakLine', '');
  table(['File', 'En attente', 'Abandonnés', 'Plus ancien en attente'], [
    ['Mouvements de stock', r.queues.movements.pending, r.queues.movements.dropped, r.queues.movements.oldest_pending],
    ['Articles créés au POS', r.queues.products.pending, r.queues.products.dropped, r.queues.products.oldest_pending],
    ['Retraits de précommande', r.queues.pickups.pending, r.queues.pickups.dropped, r.queues.pickups.oldest_pending],
  ]);
  const reasons = [...r.queues.movements.reasons, ...r.queues.products.reasons, ...r.queues.pickups.reasons];
  if (reasons.length) {
    lines.push('### Raisons des abandons', '');
    table(['Raison', 'Nombre'], reasons.map((x) => [x.reason, x.n]));
  }
  lines.push('## Clients', '', `${r.customers.total} client(s), dont ${r.customers.with_discount} avec remise, ${r.customers.with_phone} avec téléphone, ` +
    `${r.customers.with_matricule} avec matricule. BreakLine n'a pas de lien avec les clients du POS ni de remise.`, '');
  return lines.join('\n');
}

/** Articles à examiner (un par ligne, toutes catégories de constat), séparateur « ; » pour Excel en français. */
export function toCsv(r) {
  const rows = [['constat', 'code_pos', 'nom_pos', 'prix_pos', 'nom_breakline', 'prix_breakline', 'categorie_breakline', 'detail']];
  const price = (c) => (c === null || c === undefined ? '' : `${Math.trunc(c / 100)},${String(Math.abs(c) % 100).padStart(2, '0')}`);
  for (const m of r.products.barcode_matches) rows.push(['meme_code_barres', m.code, m.pos_name, price(m.pos_price), m.breakline_name, price(m.breakline_price), m.breakline_category, m.pos_barcode]);
  for (const m of r.products.same_name) rows.push(['meme_nom', m.code, m.pos_name, price(m.pos_price), m.breakline_name, price(m.breakline_price), m.breakline_category, m.same_price ? 'meme prix' : 'prix different']);
  for (const g of r.products.price_gaps) rows.push(['prix_different', g.code, g.name, price(g.pos_price), g.name, price(g.breakline_price), '', '']);
  for (const g of r.products.category_gaps) rows.push(['categorie_differente', g.code, g.name, '', g.name, '', g.breakline_category, `POS : ${g.pos_category ?? ''}`]);
  for (const m of r.stock.mismatches) rows.push(['stock_different', m.code, m.name, '', m.name, '', '', `POS ${m.pos} / BreakLine ${m.breakline} / attente ${m.pending}`]);
  for (const m of r.products.missing_remotely) rows.push(['absent_breakline', m.code, m.name, '', '', '', '', m.source]);
  for (const m of r.products.missing_locally) rows.push(['absent_pos', '', '', '', m.name, price(m.price), m.category, '']);
  const esc = (v) => {
    const s = String(v ?? '');
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `\uFEFF${rows.map((row) => row.map(esc).join(';')).join('\r\n')}\r\n`; // BOM : accents lus par Excel
}
