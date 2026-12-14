// Connexion du serveur POS à BreakLine (site de précommande), prévue pour que la caisse ne dépende JAMAIS de BreakLine.
//
//   BreakLine → POS : articles, prix, catégories, stock, code-barres et photo sont lus toutes les N secondes
//                     (GET /api/pos/items/).
//   POS → BreakLine : - chaque article créé à la caisse ou au back-office (à la pièce) est mis dans une file
//                       (breakline_product_outbox) puis envoyé (POST /api/pos/products/) : il apparaît sur BreakLine, ou
//                       il est relié à l'article BreakLine qui a le même code-barres (jamais de doublon) ;
//                     - chaque mouvement de stock d'un article relié (vente, annulation, retour, réception, ajustement)
//                       est écrit dans une file (breakline_outbox) DANS LA MÊME TRANSACTION que la vente, puis envoyé par
//                       lots (POST /api/pos/stock-movements/). Chaque mouvement porte une clé unique : BreakLine ne le
//                       compte qu'une fois, même si la réponse s'est perdue et que l'envoi est refait.
//
// Trois sortes d'articles (colonne products.source) :
//   'breakline' : né dans BreakLine ; id local = id BreakLine.
//   'linked'    : né dans le POS puis envoyé ; id local = pos_ref côté BreakLine, breakline_id = id BreakLine.
//   NULL        : seulement dans le POS.
// Une fois relié, BreakLine décide du nom, du prix, de la catégorie et de la photo ; le POS garde son code IT…, son prix
// d'achat, sa TVA. Le code-barres vient de BreakLine s'il en a un : un code vide reçu n'efface jamais celui du POS.
//
// BreakLine arrêté, tunnel ngrok coupé, pas d'internet : la caisse vend et crée des articles, les files se remplissent,
// tout part au retour. Un seul magasin du POS est relié (BREAKLINE_STORE_ID) : BreakLine n'a qu'un stock.
import { randomUUID } from "node:crypto";
import { normalizeBarcode } from "../../pos-caisse/src/lib/barcode.js";
import { all, get, nowIso, run, stampNow, tx } from "./db.js";
import { runCheck, startNightlyCheck } from "./nightlyCheck.js";
import { splitPickup } from "./breaklineReport.js";
import { moveStock, setProductHook, setStockHook } from "./core.js";
import { isUuid } from "./validate.js";
import { ensureMirrorSchema, mirrorBatch, mirrorPending } from "./breaklineMirror.js";
import { applyDraft } from "./breaklineDrafts.js";
import { OWN_PHOTO } from "./photos.js";

/** Date ISO lisible envoyée par BreakLine, ramenée à la forme du POS ; null sinon. */
const validDate = (v) => (typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);

export const TVA_RATES = [0, 7, 10, 14, 20];
const TIMEOUT_MS = 15_000;
const LOOKUP_TIMEOUT_MS = 6_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 500;
const PHOTOS_EVERY_MS = 10 * 60_000; // photos des articles relues au plus toutes les 10 minutes (catalogue complet)
const BATCH = 100;
const PRODUCT_BATCH = 50;
const STOCK_ALERT = 5;
const API_KEY = /^blpos_[0-9a-f]{12}\.[A-Za-z0-9_-]{20,}$/;
const POS_REF = /^[A-Za-z0-9_-]{1,40}$/;

export class BreaklineError extends Error {
  /** status 0 : pas une vraie réponse de l'API (réseau, tunnel ngrok coupé, page HTML) → on réessaiera. */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** « https://x.ngrok-free.dev », avec ou sans /api ni barre finale → « https://x.ngrok-free.dev/api ». */
export function apiBase(url) {
  const u = new URL(url);
  const path = u.pathname.replace(/\/+$/, "");
  return `${u.origin}${path.endsWith("/api") ? path : `${path}/api`}`;
}

/** Prix décimal de BreakLine (« 12.50 », « 12.5 », « 12 ») en centimes, sans flottant. null si illisible. */
export function priceToCents(value) {
  const text =
    typeof value === "string"
      ? value.trim()
      : typeof value === "number"
        ? String(value)
        : "";
  const m = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/** Centimes → prix décimal attendu par BreakLine (3250 → « 32.50 »), sans flottant. */
export function centsToDecimal(cents) {
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/** Adresse de photo utilisable par la caisse : https seulement (la page de la caisse n'affiche pas le reste), 500 caractères. */
const httpsUrl = (v) =>
  typeof v === "string" && v.length <= 500 && /^https:\/\/\S+$/.test(v) ? v : null;

/** Article BreakLine (/pos/items/) → champs de la table products. null si une valeur est aberrante (prix, stock, nom, id). */
export function toProduct(item, tvaRate) {
  if (!item || typeof item.id !== "string" || !/^[0-9a-f-]{36}$/i.test(item.id))
    return null;
  const name = typeof item.name === "string" ? item.name.trim() : "";
  const price_ttc = priceToCents(item.price);
  if (
    !name ||
    price_ttc === null ||
    price_ttc === 0 ||
    !Number.isInteger(item.stock_quantity) ||
    // BreakLine ne descend jamais sous 0 (décision du 8 décembre 2026, docs/NOTE_BREAKLINE_ESAIE.md). Un stock négatif
    // reçu reste accepté par prudence : refusé, l'article serait ignoré à chaque synchro.
    Math.abs(item.stock_quantity) > 10_000_000
  )
    return null;
  const sku =
    typeof item.sku === "string" && item.sku.trim()
      ? item.sku.trim().toUpperCase().slice(0, 40)
      : null;
  const scanned = normalizeBarcode(item.barcode); // code illisible : ignoré, l'article reste vendable
  return {
    id: item.id,
    code: sku ?? item.id.slice(0, 8).toUpperCase(),
    name,
    category_id: typeof item.category === "string" ? item.category : null,
    price_ttc,
    tva_rate: tvaRate,
    stock: item.stock_quantity,
    barcode: scanned.ok ? scanned.code : null,
    image_url: httpsUrl(item.image_url),
    pos_ref:
      typeof item.pos_ref === "string" && POS_REF.test(item.pos_ref)
        ? item.pos_ref
        : null,
  };
}

const isFinal = (e) =>
  e instanceof BreaklineError &&
  e.status >= 400 &&
  e.status < 500 &&
  ![401, 403, 408, 429].includes(e.status);
const describe = (e) =>
  e instanceof Error && e.message ? e.message : String(e);

function detailOf(data) {
  if (!data || typeof data !== "object") return null;
  if (typeof data.detail === "string") return data.detail;
  const [field, value] = Object.entries(data)[0] ?? [];
  return field
    ? `${field} : ${Array.isArray(value) ? value.join(" ") : value}`
    : null;
}

export function ensureSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS breakline_outbox (
      key TEXT PRIMARY KEY,                 -- id du mouvement de stock, envoyé tel quel : BreakLine ne le compte qu'une fois
      item_id TEXT NOT NULL,
      delta INTEGER NOT NULL,               -- en pièces (négatif : vente)
      kind TEXT NOT NULL,
      created_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dropped'))
    );
    CREATE INDEX IF NOT EXISTS breakline_outbox_status ON breakline_outbox(status, created_at);
    CREATE TABLE IF NOT EXISTS breakline_product_outbox (
      product_id TEXT PRIMARY KEY,          -- id local de l'article à envoyer (devient son pos_ref chez BreakLine)
      is_online INTEGER NOT NULL DEFAULT 1, -- proposé en précommande ?
      created_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dropped'))
    );
    CREATE INDEX IF NOT EXISTS breakline_product_outbox_status ON breakline_product_outbox(status, created_at);
    CREATE TABLE IF NOT EXISTS breakline_order_outbox (
      sale_id TEXT PRIMARY KEY,             -- vente de la caisse qui encaisse le retrait d'une précommande
      order_code TEXT NOT NULL,
      lines TEXT NOT NULL,                  -- JSON [{ item_id, quantity }] : pièces réservées effectivement remises
      created_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dropped'))
    );
    CREATE INDEX IF NOT EXISTS breakline_order_outbox_status ON breakline_order_outbox(status, created_at);
    CREATE TABLE IF NOT EXISTS breakline_reserved (
      product_id TEXT PRIMARY KEY,          -- article du POS (son pos_ref chez BreakLine)
      reserved INTEGER NOT NULL,            -- pièces réservées par les précommandes pas encore retirées (contrat 0.14)
      read_at TEXT NOT NULL                 -- photo de BreakLine dont vient la valeur
    );
  `);
  const columns = new Set(
    db
      .prepare("PRAGMA table_info(products)")
      .all()
      .map((c) => c.name),
  );
  if (!columns.has("source"))
    db.exec("ALTER TABLE products ADD COLUMN source TEXT"); // 'breakline' | 'linked' | NULL
  if (!columns.has("breakline_id"))
    db.exec("ALTER TABLE products ADD COLUMN breakline_id TEXT"); // id BreakLine d'un article 'linked'
  // Contrat 0.14 : montant encaissé pour la commande (articles commandés + frais, en centimes), envoyé avec le retrait.
  const outbox = new Set(db.prepare("PRAGMA table_info(breakline_order_outbox)").all().map((c) => c.name));
  if (!outbox.has("amount")) db.exec("ALTER TABLE breakline_order_outbox ADD COLUMN amount INTEGER");
}

/**
 * Met un article du POS dans la file d'envoi vers BreakLine. Utilisé à la création d'un article, par le back-office et
 * par l'export (scripts/breakline-export.js). Renvoie { ok: true } ou { ok: false, reason } (message pour l'utilisateur).
 */
export function queueProduct(db, productId, { online = true } = {}) {
  const p = get(db, "SELECT unit, active, source FROM products WHERE id = ?", productId);
  if (!p) return { ok: false, reason: "Article introuvable." };
  if (p.unit !== "unit")
    return { ok: false, reason: "Article vendu au poids : il reste à la caisse (BreakLine compte en pièces)." };
  if (p.active !== 1) return { ok: false, reason: "Article inactif." };
  if (p.source) return { ok: false, reason: "Article déjà relié à BreakLine." };
  run(
    db,
    `INSERT INTO breakline_product_outbox (product_id, is_online, created_at) VALUES (?, ?, ?)
     ON CONFLICT(product_id) DO UPDATE SET status = 'pending', is_online = excluded.is_online, attempts = 0, last_error = NULL`,
    productId,
    online ? 1 : 0,
    nowIso(),
  );
  return { ok: true };
}

/** Code de retrait d'une précommande BreakLine : 6 caractères, sans 0/O/1/I/L (voir Order._ALPHABET côté BreakLine). */
export const ORDER_CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

/**
 * Vente qui encaisse le retrait d'une précommande (sale.breakline_order), dans la transaction de la vente.
 * Le stock de la précommande est déjà réservé chez BreakLine : pour chaque article relié, la part vendue couverte par la
 * commande n'est PAS décomptée une seconde fois. Elle part dans la file des retraits : BreakLine termine la commande et
 * remet en vente ce que le client n'a pas pris. Renvoie Map(id article → millièmes réservés, à ne pas décompter).
 */
export function reservePickup(db, sale, { mirror = false } = {}) {
  const reserved = new Map();
  const order = sale?.breakline_order;
  if (!order || !ORDER_CODE.test(order.code ?? "")) return reserved;
  const ordered = new Map();
  for (const l of order.lines ?? []) ordered.set(l.product_id, (ordered.get(l.product_id) ?? 0) + l.quantity);
  const sold = new Map();
  for (const l of sale.lines) sold.set(l.product_id, (sold.get(l.product_id) ?? 0) + l.quantity);
  const lines = [];
  for (const [productId, quantity] of ordered) {
    const p = get(db, "SELECT source, unit FROM products WHERE id = ?", productId);
    if (!p) continue;
    // Ancien mode : seuls les articles venus de BreakLine, à la pièce. Échange B2B (0.12) : tout article (son id est le
    // pos_ref chez BreakLine) ; un article au kg pesé, même un peu moins que commandé, compte comme pris.
    if (!mirror && ((p.source !== "breakline" && p.source !== "linked") || p.unit !== "unit")) continue;
    const kept = Math.min(quantity, p.unit === "kg" ? Math.ceil(sold.get(productId) ?? 0) : Math.floor(sold.get(productId) ?? 0));
    if (kept > 0) reserved.set(productId, kept * 1000);
    // L'id local est celui que BreakLine reconnaît (id BreakLine, ou pos_ref d'un article né à la caisse).
    lines.push({ item_id: productId, quantity: kept });
  }
  // Ce que la caisse a réellement encaissé pour la commande (contrat 0.14) : la part commandée des lignes, à ses prix
  // (pesée, remise du client), plus les frais de livraison. BreakLine le rapproche de son montant retiré.
  const { fromOrder } = splitPickup(sale);
  const amount = fromOrder + (order.delivery_fee_ttc ?? 0);
  run(
    db,
    `INSERT OR IGNORE INTO breakline_order_outbox (sale_id, order_code, lines, amount, created_at) VALUES (?, ?, ?, ?, ?)`,
    sale.id,
    order.code,
    JSON.stringify(lines),
    amount,
    nowIso(),
  );
  return reserved;
}

/** Vente déjà enregistrée pour ce retrait (une autre caisse, ou le même client deux fois) : son numéro, sinon null. */
/** Commandes BreakLine à retirer (contrat 0.30) : lignes reçues nettoyées, valeurs aberrantes écartées, 200 au plus. */
export function cleanOrders(rows) {
  const out = [];
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const hhmm = (v) => (typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : null);
  for (const o of Array.isArray(rows) ? rows : []) {
    const code = text(o?.code, 10).toUpperCase();
    if (!ORDER_CODE.test(code) || !['pending', 'confirmed', 'ready'].includes(o?.status)) continue;
    const total = priceToCents(o?.total);
    const items = Number(o?.items);
    const date = typeof o?.slot?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.slot.date) ? o.slot.date : null;
    out.push({
      code,
      status: o.status,
      customer: text(o?.customer, 120) || 'Client BreakLine',
      phone: text(o?.phone, 20),
      slot: date ? { date, start: hhmm(o.slot.start), end: hhmm(o.slot.end) } : null,
      fulfillment: o?.fulfillment === 'delivery' ? 'delivery' : 'pickup',
      total: total !== null && total >= 0 && total <= 10_000_000 ? total : null,
      items: Number.isInteger(items) && items >= 0 && items <= 100_000 ? items : null,
    });
    if (out.length >= 200) break;
  }
  return out;
}

export function pickupSale(db, code) {
  return (
    get(
      db,
      `SELECT number FROM sales WHERE status = 'completed' AND json_extract(doc, '$.breakline_order.code') = ?
       ORDER BY received_at DESC LIMIT 1`,
      code,
    )?.number ?? null
  );
}

let active = null;
/** Connexion BreakLine en marche (null : le POS fonctionne seul). Sert aux routes (recherche d'un code, back-office). */
export const currentBreakline = () => active;

export function createBreakline({
  db,
  url,
  email,
  password,
  apiKey = null,
  storeId,
  tvaRate = 0,
  fetchImpl = fetch,
  log = console,
  mirror = false, // contrat 0.12 : le POS est la référence, il envoie catalogue, stock et clients (breaklineMirror.js)
}) {
  const base = apiBase(url);
  ensureSchema(db);
  if (mirror) ensureMirrorSchema(db);
  if (!get(db, "SELECT id FROM stores WHERE id = ?", storeId))
    throw new Error(`BREAKLINE_STORE_ID : magasin « ${storeId} » inconnu`);

  let access = null;
  let problem = null;
  let synced = false;
  let lastSyncAt = null;
  let reservationsAt = null;
  let orders = { at: null, list: [] }; // commandes à retirer (0.30), relues à chaque synchro
  let photosAt = null;
  let photoCursor = null; // date de la photo BreakLine la plus récente déjà lue (?image_since=, contrat 0.16)
  let timer = null;
  const warned = new Set(); // avertissements déjà écrits (un par article et par cause)

  function report(next) {
    if (next !== problem) {
      if (next)
        log.warn(
          `BreakLine : ${next}. Nouvel essai à la prochaine synchronisation.`,
        );
      else if (problem) log.info("BreakLine : de nouveau joignable.");
    }
    problem = next;
  }

  function warnOnce(key, message) {
    if (warned.has(key)) return;
    warned.add(key);
    log.warn(`BreakLine : ${message}`);
  }

  // --- Réseau ---------------------------------------------------------------------------------------------------

  async function answer(res) {
    // Erreur du tunnel ngrok ou page HTML : ce n'est pas une réponse de l'API, on réessaiera.
    const ngrok = res.headers.get("ngrok-error-code");
    if (ngrok)
      throw new BreaklineError(
        0,
        `tunnel ngrok indisponible (${ngrok}) : BreakLine est arrêté ou son adresse a changé`,
      );
    const isJson = (res.headers.get("content-type") ?? "").includes(
      "application/json",
    );
    const data = isJson ? await res.json().catch(() => null) : null;
    if (res.ok && isJson) return data;
    throw new BreaklineError(
      isJson ? res.status : 0,
      detailOf(data) ?? `réponse HTTP ${res.status} inattendue`,
    );
  }

  async function call(path, { method = "GET", body, auth = null, timeoutMs = TIMEOUT_MS } = {}) {
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        "ngrok-skip-browser-warning": "1",
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(auth ? { Authorization: auth } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return answer(res);
  }

  // BreakLine ne renvoie pas le refresh token dans le corps (il va dans un cookie) : le jeton d'accès (15 min) est
  // simplement redemandé par une nouvelle connexion quand il expire. (Mode de secours : la clé d'API est préférable.)
  async function login() {
    try {
      const data = await call("/auth/login/", {
        method: "POST",
        body: { email, password },
      });
      access = data?.access ?? null;
    } catch (e) {
      if (e instanceof BreaklineError && e.status >= 400 && e.status < 500)
        throw new BreaklineError(
          401,
          `compte de la connexion refusé (${e.message})`,
        );
      throw e;
    }
    if (!access) throw new BreaklineError(0, "connexion sans jeton");
  }

  async function send(path, options = {}) {
    if (apiKey) {
      try {
        return await call(path, { ...options, auth: `PosKey ${apiKey}` });
      } catch (e) {
        // La clé n'est jamais recopiée dans le message : il part dans le journal et dans last_error.
        if (e instanceof BreaklineError && e.status === 401)
          throw new BreaklineError(401, "clé d’API refusée par BreakLine (révoquée, ou adresse IP non autorisée)");
        throw e;
      }
    }
    if (!access) await login();
    try {
      return await call(path, { ...options, auth: `Bearer ${access}` });
    } catch (e) {
      if (!(e instanceof BreaklineError) || e.status !== 401) throw e;
    }
    await login();
    return call(path, { ...options, auth: `Bearer ${access}` });
  }

  /** Toutes les pages d'une liste DRF, jusqu'à ce qu'il n'y ait plus de `next` (son adresse est interne : non suivie). */
  async function list(path) {
    const all_ = [];
    const sep = path.includes("?") ? "&" : "?";
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const data = await send(`${path}${sep}page=${page}&page_size=${PAGE_SIZE}`);
      if (!Array.isArray(data?.results))
        throw new BreaklineError(0, `liste illisible (${path})`);
      all_.push(...data.results);
      if (!data.next || data.results.length === 0) return all_;
    }
    throw new BreaklineError(0, `liste trop longue (${path})`);
  }

  // --- POS → BreakLine : les articles créés dans le POS ---------------------------------------------------------------

  /** Appelé à la création d'un article (crochet de core.js) : file d'envoi, si l'article peut aller sur BreakLine. */
  function onProductCreated(_db, productId, { online = true } = {}) {
    if (mirror) return schedulePush();
    if (queueProduct(db, productId, { online }).ok) schedulePush();
  }

  /** Article du POS → article attendu par POST /pos/products/. */
  function productPayload(r) {
    const scanned = normalizeBarcode(r.barcode);
    if (!scanned.ok)
      warnOnce(`barcode:${r.id}`, `code-barres « ${r.barcode} » de « ${r.name} » illisible : article envoyé sans code.`);
    return {
      pos_ref: r.id,
      name: r.name.slice(0, 255), // le nom arabe n'est pas envoyé
      price: centsToDecimal(r.price_ttc),
      barcode: scanned.ok ? scanned.code : null,
      stock_quantity: Math.max(0, Math.floor((r.store_stock ?? 0) / 1000)),
      ...(isUuid(r.category_id)
        ? { category: r.category_id } // catégorie venue de BreakLine
        : { category_name: r.category_name ?? "" }),
      is_online: r.is_online === 1,
      ...(httpsUrl(r.image_url) ? { image_url: r.image_url } : {}),
    };
  }

  /** Réponses de BreakLine → articles reliés, ou abandonnés avec la raison. Renvoie le nombre d'articles traités. */
  function settleProducts(rows, results, sentStock) {
    const byRef = new Map((Array.isArray(results) ? results : []).map((r) => [r?.pos_ref, r]));
    let settled = 0;
    for (const row of rows) {
      const r = byRef.get(row.id);
      if (!r) continue; // pas de réponse pour cet article : il reste dans la file
      settled += 1;
      if (["created", "linked", "exists"].includes(r.status) && typeof r.item?.id === "string") {
        tx(db, () => {
          run(
            db,
            "UPDATE products SET source = 'linked', breakline_id = ?, updated_at = ? WHERE id = ?",
            r.item.id,
            stampNow(),
            row.id,
          );
          run(db, "DELETE FROM breakline_product_outbox WHERE product_id = ?", row.id);
          if (r.status === "created") {
            // Une vente faite pendant l'appel réseau n'était ni dans le stock envoyé, ni dans la file : on la rattrape.
            const now =
              get(db, "SELECT quantity FROM stock WHERE product_id = ? AND store_id = ?", row.id, storeId)?.quantity ?? 0;
            const delta = Math.floor(Math.max(0, now) / 1000) - Math.floor(Math.max(0, sentStock.get(row.id) ?? 0) / 1000);
            if (delta !== 0)
              run(
                db,
                "INSERT INTO breakline_outbox (key, item_id, delta, kind, created_at) VALUES (?, ?, ?, 'adjustment', ?)",
                `link:${row.id}:${randomUUID()}`,
                row.id,
                delta,
                nowIso(),
              );
          }
        });
        if (r.status === "linked")
          log.info(`BreakLine : « ${row.name} » relié à l'article BreakLine de même code-barres (pas de doublon).`);
      } else {
        const detail =
          (typeof r.detail === "string" && r.detail) ||
          (r.errors ? JSON.stringify(r.errors).slice(0, 300) : r.status);
        log.warn(`BreakLine : article « ${row.name} » non envoyé (${r.status} : ${detail}).`);
        run(
          db,
          "UPDATE breakline_product_outbox SET status = 'dropped', last_error = ? WHERE product_id = ?",
          `${r.status} : ${detail}`,
          row.id,
        );
      }
    }
    return settled;
  }

  /** Envoie des articles. Lot refusé en bloc (4xx définitif) : un par un, pour qu'un seul mauvais article ne bloque pas. */
  async function sendProductRows(rows) {
    const sentStock = new Map(rows.map((r) => [r.id, r.store_stock ?? 0]));
    try {
      const data = await send("/pos/products/", {
        method: "POST",
        body: { products: rows.map(productPayload) },
      });
      return settleProducts(rows, data?.results, sentStock);
    } catch (e) {
      if (isFinal(e) && rows.length > 1) {
        let settled = 0;
        for (const row of rows) settled += await sendProductRows([row]);
        return settled;
      }
      if (isFinal(e)) {
        log.warn(`BreakLine : article « ${rows[0].name} » non envoyé (${describe(e)}).`);
        run(
          db,
          "UPDATE breakline_product_outbox SET status = 'dropped', last_error = ? WHERE product_id = ?",
          describe(e),
          rows[0].id,
        );
        return 1;
      }
      for (const row of rows)
        run(
          db,
          "UPDATE breakline_product_outbox SET attempts = attempts + 1, last_error = ? WHERE product_id = ?",
          describe(e),
          row.id,
        );
      throw e;
    }
  }

  /** Envoie toute la file des articles. Lève l'erreur réseau : le reste attend la prochaine synchro. */
  async function pushProducts() {
    // Article supprimé, passé au poids ou relié entre-temps : il sort de la file.
    run(
      db,
      `DELETE FROM breakline_product_outbox WHERE product_id NOT IN
        (SELECT id FROM products WHERE unit = 'unit' AND source IS NULL)`,
    );
    for (;;) {
      const rows = all(
        db,
        `SELECT p.id, p.name, p.price_ttc, p.barcode, p.category_id, p.image_url, o.is_online,
           c.name AS category_name, s.quantity AS store_stock
         FROM breakline_product_outbox o
         JOIN products p ON p.id = o.product_id
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = ?
         WHERE o.status = 'pending' ORDER BY o.created_at, o.rowid LIMIT ?`,
        storeId,
        PRODUCT_BATCH,
      );
      if (rows.length === 0) return;
      if ((await sendProductRows(rows)) === 0) return; // aucune réponse exploitable : on réessaiera plus tard
    }
  }

  // --- POS → BreakLine : les mouvements de stock ----------------------------------------------------------------------

  /** Appelé par moveStock, dans la transaction du mouvement : écrit dans la file, ou rien si l'article n'est pas concerné. */
  function onStockMove(_db, m) {
    if (m.storeId !== storeId) return;
    if (mirror) return schedulePush(); // le stock absolu part au prochain lot (updated_at de l'article a changé)
    const p = get(db, "SELECT source FROM products WHERE id = ?", m.productId);
    // 'linked' : l'id local est le pos_ref de l'article chez BreakLine, qui le reconnaît.
    if (p?.source !== "breakline" && p?.source !== "linked") return;
    if (m.delta % 1000 !== 0) {
      log.warn(
        `BreakLine : mouvement de ${m.delta / 1000} sur ${m.productId} non entier, stock non envoyé.`,
      );
      return;
    }
    run(
      db,
      "INSERT OR IGNORE INTO breakline_outbox (key, item_id, delta, kind, created_at) VALUES (?, ?, ?, ?, ?)",
      m.moveId,
      m.productId,
      m.delta / 1000,
      m.kind,
      nowIso(),
    );
    schedulePush();
  }

  const pendingByItem = () =>
    new Map(
      all(
        db,
        `SELECT item_id, SUM(delta) AS d FROM breakline_outbox WHERE status = 'pending' GROUP BY item_id`,
      ).map((r) => [r.item_id, r.d]),
    );

  function settle(rows, results) {
    const byKey = new Map((results ?? []).map((r) => [r?.key, r]));
    let settled = 0;
    for (const row of rows) {
      const r = byKey.get(row.key);
      if (r) settled += 1;
      if (r?.status === "applied" || r?.status === "duplicate") {
        run(db, "DELETE FROM breakline_outbox WHERE key = ?", row.key);
      } else if (r) {
        log.warn(
          `BreakLine : mouvement ${row.delta > 0 ? "+" : ""}${row.delta} sur ${row.item_id} abandonné (${r.status}${r.detail ? ` : ${r.detail}` : ""}).`,
        );
        run(
          db,
          `UPDATE breakline_outbox SET status = 'dropped', last_error = ? WHERE key = ?`,
          r.status,
          row.key,
        );
      }
      // pas de réponse pour cette clé : elle reste dans la file
    }
    return settled;
  }

  /** Envoie des lignes. Lot refusé en bloc (4xx définitif) : on les envoie une par une, pour qu'une seule mauvaise ligne ne bloque pas les autres. */
  async function sendRows(rows) {
    try {
      const data = await send("/pos/stock-movements/", {
        method: "POST",
        body: {
          movements: rows.map((r) => ({
            key: r.key,
            item_id: r.item_id,
            delta: r.delta,
          })),
        },
      });
      return settle(rows, data?.results);
    } catch (e) {
      if (isFinal(e) && rows.length > 1) {
        let settled = 0;
        for (const row of rows) settled += await sendRows([row]);
        return settled;
      }
      if (isFinal(e)) {
        log.warn(
          `BreakLine : mouvement ${row0(rows)} abandonné (${describe(e)}).`,
        );
        run(
          db,
          `UPDATE breakline_outbox SET status = 'dropped', last_error = ? WHERE key = ?`,
          describe(e),
          rows[0].key,
        );
        return 1;
      }
      for (const row of rows)
        run(
          db,
          "UPDATE breakline_outbox SET attempts = attempts + 1, last_error = ? WHERE key = ?",
          describe(e),
          row.key,
        );
      throw e;
    }
  }
  const row0 = (rows) =>
    `${rows[0].delta > 0 ? "+" : ""}${rows[0].delta} sur ${rows[0].item_id}`;

  /**
   * Envoie les articles en attente, PUIS toute la file des mouvements, dans l'ordre : un article est relié avant que ses
   * mouvements partent. Lève l'erreur réseau : le reste attend la prochaine synchro.
   */
  /** Miroir : lots de 200 jusqu'à ce que tout soit parti ; le curseur n'avance qu'après une réponse 2xx. */
  async function pushMirror() {
    for (;;) {
      const batch = mirrorBatch(db, storeId);
      if (batch.empty) return;
      const res = await send("/pos/mirror/", { method: "POST", body: batch.body, timeoutMs: 30_000 });
      const errors = Array.isArray(res?.errors) ? res.errors : [];
      for (const e of errors.slice(0, 5)) log.warn(`BreakLine : article ${e?.pos_ref ?? "?"} refusé (${e?.error ?? "?"}).`);
      batch.commit(errors);
      if (!batch.full) return;
    }
  }

  /**
   * Propositions d'articles faites dans BreakLine (contrat 0.13) : créées ici, puis confirmées. Avant le miroir, pour
   * que les nouveaux articles partent dans le même envoi. Jamais bloquant : un BreakLine plus ancien n'a pas cette route,
   * et une erreur ici ne doit pas empêcher le miroir de partir (la proposition attend la synchro suivante).
   */
  async function pullDrafts() {
    let drafts;
    try {
      drafts = await send("/pos/drafts/");
    } catch (e) {
      warnOnce("drafts", `propositions d'articles non lues (${describe(e)}).`);
      return;
    }
    for (const draft of Array.isArray(drafts) ? drafts : []) {
      if (!Number.isInteger(draft?.id)) continue;
      const result = tx(db, () => applyDraft(db, draft));
      try {
        await send(`/pos/drafts/${draft.id}/ack/`, { method: "POST", body: result });
      } catch (e) {
        // L'article est créé ; la proposition reviendra et sera « reliée » par son code-barres.
        warnOnce(`draft:${draft.id}`, `proposition ${draft.id} non confirmée (${describe(e)}).`);
        return;
      }
      if (result.status === "rejected") log.warn(`BreakLine : proposition « ${draft.name ?? "?"} » refusée (${result.reason}).`);
    }
  }

  // --- BreakLine → POS : pièces réservées en ligne (contrat 0.14) --------------------------------------------------------

  /**
   * Photo complète des réservations : elle remplace ce que le POS savait (jamais une différence, un appel perdu ne
   * fausse rien). La caisse s'en sert pour prévenir avant de vendre au comptoir une pièce réservée en ligne.
   * BreakLine plus ancien (route absente) : rien n'est réservé, avertissement une seule fois.
   */
  async function pullReservations() {
    let data;
    try {
      data = await send("/pos/reservations/");
    } catch (e) {
      warnOnce("reservations", `réservations en ligne non lues (${describe(e)}).`);
      return;
    }
    const rows = Array.isArray(data?.reservations) ? data.reservations : [];
    const readAt = typeof data?.at === "string" ? data.at : nowIso();
    tx(db, () => {
      run(db, "DELETE FROM breakline_reserved");
      for (const r of rows) {
        const reserved = Number(r?.reserved);
        if (typeof r?.pos_ref !== "string" || !Number.isInteger(reserved) || reserved <= 0 || reserved > 1_000_000) continue;
        if (!get(db, "SELECT id FROM products WHERE id = ?", r.pos_ref)) continue; // article inconnu du POS
        run(db, "INSERT OR REPLACE INTO breakline_reserved (product_id, reserved, read_at) VALUES (?, ?, ?)", r.pos_ref, reserved, readAt);
      }
    });
    reservationsAt = readAt;
  }

  /**
   * Commandes à retirer (contrat 0.30) : la liste complète est relue à chaque synchro et remplace la précédente.
   * BreakLine plus ancien (route absente) : la liste reste vide, avertissement une seule fois.
   */
  async function pullOrders() {
    let data;
    try {
      data = await send("/pos/orders/");
    } catch (e) {
      warnOnce("orders", `commandes à retirer non lues (${describe(e)}).`);
      return;
    }
    orders = { at: nowIso(), list: cleanOrders(data?.orders) };
  }

  // --- BreakLine → POS : photos des articles ----------------------------------------------------------------------------

  /**
   * Photos entre BreakLine et le POS (contrat 0.16) : la photo envoyée en dernier gagne, d'un côté comme de l'autre.
   * Chaque photo a sa date (image_updated_at). À chaque synchro, le POS lit les photos changées sur BreakLine depuis la
   * dernière lue (?image_since=) et reprend celles plus récentes que la sienne ; le catalogue complet est relu au plus
   * toutes les PHOTOS_EVERY_MS. Dans l'autre sens, le miroir envoie la photo du POS avec sa date : BreakLine ne la prend
   * que si elle est plus récente que la sienne.
   * Photo sans date (d'avant le contrat 0.16) : la photo importée au POS reste ; BreakLine sans photo ne retire que
   * celle qui venait de BreakLine (même adresse de site). Jamais bloquant.
   */
  async function pullPhotos({ force = false } = {}) {
    const full = force || !photosAt || Date.now() - photosAt >= PHOTOS_EVERY_MS;
    if (!full && !photoCursor) return;
    const startedAt = Date.now();
    let items;
    try {
      items = await list(full ? "/pos/items/" : `/pos/items/?image_since=${encodeURIComponent(photoCursor)}`);
    } catch (e) {
      warnOnce("photos", `photos des articles non lues (${describe(e)}).`);
      return;
    }
    if (full) {
      photosAt = Date.now();
      // Aucune photo datée encore vue : les suivantes sont cherchées depuis cette relecture (marge d'une minute), pour
      // que la toute première photo envoyée sur BreakLine arrive à la synchro suivante, pas 10 minutes plus tard.
      if (!photoCursor) photoCursor = new Date(startedAt - 60_000).toISOString();
    }
    const origin = new URL(base).origin;
    const photos = new Map();
    const promos = new Map();
    for (const it of items) {
      if (typeof it?.pos_ref !== "string" || !POS_REF.test(it.pos_ref)) continue;
      const image = httpsUrl(it.image_url);
      const at = typeof it.image_updated_at === "string" && Number.isFinite(Date.parse(it.image_updated_at)) ? it.image_updated_at : null;
      if (at && (!photoCursor || Date.parse(at) > Date.parse(photoCursor))) photoCursor = at;
      if (image || !photos.has(it.pos_ref)) photos.set(it.pos_ref, { image, at });
      // Promotion datée (contrat 0.17) : la même liste « changés depuis » la porte.
      const promoAt = validDate(it.promo_updated_at);
      if (promoAt) {
        if (!photoCursor || Date.parse(promoAt) > Date.parse(photoCursor)) photoCursor = promoAt;
        promos.set(it.pos_ref, { at: promoAt, price: it.promo_price, start: validDate(it.promo_start), end: validDate(it.promo_end) });
      }
    }
    let changed = 0;
    tx(db, () => {
      for (const [id, { image, at }] of photos) {
        const p = get(db, "SELECT image_url, image_updated_at FROM products WHERE id = ?", id);
        if (!p) continue;
        if (at && image) {
          // Photo datée des deux côtés : la plus récente gagne. Celle du POS est plus récente (ou c'est la même) : gardée.
          const mine = p.image_updated_at ? Date.parse(p.image_updated_at) : NaN;
          if (Number.isFinite(mine) && Date.parse(at) <= mine) continue;
          if (p.image_url === image && p.image_updated_at) continue;
          run(db, "UPDATE products SET image_url = ?, image_updated_at = ?, updated_at = ? WHERE id = ?", image, new Date(at).toISOString(), stampNow(), id);
          changed += 1;
          continue;
        }
        if (!full || p.image_url === image) continue; // la liste « changées depuis » ne dit rien des autres règles
        // Photo importée au POS (contrat 0.15) : c'est elle que BreakLine télécharge, elle n'est pas remplacée ici.
        if (OWN_PHOTO.test(p.image_url ?? "") && !(p.image_url ?? "").startsWith(`${origin}/`)) continue;
        if (!image && !(p.image_url ?? "").startsWith(`${origin}/`)) continue; // photo saisie au POS : gardée
        if (!image && !p.image_url) continue;
        run(db, "UPDATE products SET image_url = ?, updated_at = ? WHERE id = ?", image, stampNow(), id);
        changed += 1;
      }
    });
    if (changed) log.info(`BreakLine : ${changed} photo(s) d'article mise(s) à jour.`);
    const promoChanged = adoptPromos(promos);
    if (promoChanged) log.info(`BreakLine : ${promoChanged} promotion(s) d'article reprise(s).`);
    return changed + promoChanged;
  }

  /** Promotions de BreakLine plus récentes que celles du POS : reprises avec leur date (la plus récente gagne). */
  function adoptPromos(promos) {
    let changed = 0;
    tx(db, () => {
      for (const [id, promo] of promos) {
        const p = get(db, "SELECT price_ttc, promo_price, promo_start, promo_end, promo_updated_at FROM products WHERE id = ?", id);
        if (!p) continue;
        const mine = p.promo_updated_at ? Date.parse(p.promo_updated_at) : NaN;
        if (Number.isFinite(mine) && Date.parse(promo.at) <= mine) continue;
        let price = promo.price === null || promo.price === undefined ? null : priceToCents(promo.price);
        if (!Number.isInteger(price) || price <= 0 || price >= p.price_ttc) price = null;
        const start = price === null ? null : promo.start;
        const end = price === null ? null : promo.end;
        run(db, "UPDATE products SET promo_price = ?, promo_start = ?, promo_end = ?, promo_updated_at = ?, updated_at = ? WHERE id = ?",
          price, start, end, promo.at, stampNow(), id);
        changed += 1;
      }
    });
    return changed;
  }

  /** Réservations connues, pour la caisse : { at, items: [{ product_id, reserved }] }. */
  const reservations = () => ({
    at: reservationsAt,
    items: all(db, "SELECT product_id, reserved FROM breakline_reserved ORDER BY product_id"),
  });

  /** Commandes à retirer pour la caisse, sans celles déjà encaissées ici (leur retrait part à la synchro suivante). */
  const pendingOrders = () => ({ at: orders.at, orders: orders.list.filter((o) => !pickupSale(db, o.code)) });

  async function push() {
    if (mirror) {
      await pushMirror();
      await pushPickups();
      return;
    }
    await pushProducts();
    for (;;) {
      const rows = all(
        db,
        `SELECT key, item_id, delta FROM breakline_outbox WHERE status = 'pending' ORDER BY created_at, rowid LIMIT ?`,
        BATCH,
      );
      if (rows.length === 0) break;
      if ((await sendRows(rows)) === 0) break; // aucune réponse exploitable : on réessaiera plus tard
    }
    await pushPickups();
  }

  // --- POS → BreakLine : les retraits de précommande encaissés à la caisse ----------------------------------------------

  /** Un retrait à la fois (rares, et chacun termine une commande). Lève l'erreur réseau : le reste attend. */
  async function pushPickups() {
    for (;;) {
      const row = get(
        db,
        `SELECT sale_id, order_code, lines, amount FROM breakline_order_outbox WHERE status = 'pending'
         ORDER BY created_at, rowid LIMIT 1`,
      );
      if (!row) return;
      try {
        const data = await send(`/pos/orders/${row.order_code}/collect/`, {
          method: "POST",
          body: {
            sale_id: row.sale_id,
            lines: JSON.parse(row.lines),
            ...(Number.isInteger(row.amount) ? { amount: centsToDecimal(row.amount) } : {}),
          },
        });
        run(db, "DELETE FROM breakline_order_outbox WHERE sale_id = ?", row.sale_id);
        if (data?.status === "collected")
          log.info(`BreakLine : commande ${row.order_code} retirée et terminée.`);
      } catch (e) {
        if (isFinal(e)) {
          log.warn(`BreakLine : retrait de la commande ${row.order_code} non enregistré (${describe(e)}).`);
          run(
            db,
            "UPDATE breakline_order_outbox SET status = 'dropped', last_error = ? WHERE sale_id = ?",
            describe(e),
            row.sale_id,
          );
          continue;
        }
        run(
          db,
          "UPDATE breakline_order_outbox SET attempts = attempts + 1, last_error = ? WHERE sale_id = ?",
          describe(e),
          row.sale_id,
        );
        throw e;
      }
    }
  }

  /** GET /pos/orders/<code>/ : la précommande à retirer. Hors de la file `serial` (le caissier attend). */
  const order = (code) => send(`/pos/orders/${encodeURIComponent(code)}/`, { timeoutMs: LOOKUP_TIMEOUT_MS });

  // --- BreakLine → POS : le catalogue ---------------------------------------------------------------------------------

  async function pull() {
    const [categories, items] = [
      await list("/categories/"),
      await list("/pos/items/"),
    ];
    const incoming = [];
    const invalid = [];
    for (const raw of items) {
      const p = toProduct(raw, tvaRate);
      if (p) incoming.push(p);
      else invalid.push(raw?.name ?? raw?.id ?? "?");
    }
    if (invalid.length)
      log.warn(
        `BreakLine : ${invalid.length} article(s) ignoré(s), prix, stock ou nom aberrant : ${invalid.slice(0, 10).join(", ")}`,
      );
    const counts = tx(db, () => merge(categories, incoming));
    if (!synced)
      log.info(
        `Catalogue BreakLine : ${incoming.length} articles, ${categories.length} catégories.`,
      );
    else if (
      counts.added + counts.changed + counts.removed + counts.stock + counts.linked + counts.unlinked >
      0
    ) {
      log.info(
        `Catalogue BreakLine : ${counts.added} nouveau(x), ${counts.changed} modifié(s), ${counts.removed} retiré(s), ` +
          `${counts.linked} relié(s), stock changé sur ${counts.stock}.`,
      );
    }
    synced = true;
    lastSyncAt = nowIso();
    if (counts.queued > 0) schedulePush(); // articles du POS à relier (même code-barres des deux côtés)
    return counts;
  }

  /**
   * Code-barres à garder pour l'article local `localId` : celui de BreakLine s'il en a un et qu'aucun autre article actif
   * ne le porte, sinon celui du POS (un code vide reçu n'efface rien).
   */
  function barcodeFor(p, localId, current, counts) {
    if (!p.barcode || p.barcode === current) return current ?? null;
    const holder = get(
      db,
      "SELECT id, name, source FROM products WHERE barcode = ? AND id <> ? AND active = 1",
      p.barcode,
      localId,
    );
    if (!holder) return p.barcode;
    if (holder.source === null && holder.id !== p.pos_ref) {
      // Le même produit existe des deux côtés sans être relié : on envoie l'article du POS, BreakLine le reliera
      // (statut « linked ») et la synchro suivante fusionne les deux.
      if (queueProduct(db, holder.id, { online: false }).ok) {
        counts.queued += 1;
        log.info(`BreakLine : « ${holder.name} » existe aussi dans BreakLine (code ${p.barcode}) : liaison demandée.`);
      }
    } else {
      warnOnce(`clash:${localId}:${p.barcode}`, `code-barres ${p.barcode} déjà porté par « ${holder.name} » : non repris pour « ${p.name} ».`);
    }
    return current ?? null;
  }

  /** Une seule transaction, sans attente : une vente ne peut pas s'intercaler. Le stock affiché = stock BreakLine + ce qui n'est pas encore envoyé. */
  function merge(categories, incoming) {
    const counts = { added: 0, changed: 0, removed: 0, stock: 0, linked: 0, unlinked: 0, queued: 0 };
    const known = new Set();
    for (const c of categories) {
      if (
        typeof c?.id !== "string" ||
        typeof c.name !== "string" ||
        !c.name.trim()
      )
        continue;
      known.add(c.id);
      run(
        db,
        `INSERT INTO categories (id, name) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name WHERE name <> excluded.name`,
        c.id,
        c.name.trim(),
      );
    }
    const pending = pendingByItem();
    const seen = new Set();
    for (const p of incoming) {
      const category =
        p.category_id && known.has(p.category_id) ? p.category_id : null;
      const own = p.pos_ref
        ? get(db, "SELECT * FROM products WHERE id = ?", p.pos_ref)
        : null;
      let localId;

      if (own && own.source !== "breakline") {
        // Article né dans le POS, relié à BreakLine : l'id local reste le sien (pos_ref).
        localId = own.id;
        const twin = get(
          db,
          "SELECT id, name FROM products WHERE id = ? AND source = 'breakline' AND active = 1",
          p.id,
        );
        if (twin) {
          // Reçu comme article BreakLine avant la liaison : doublon, retiré de la vente.
          run(db, "UPDATE products SET active = 0, updated_at = ? WHERE id = ?", stampNow(), twin.id);
          log.info(`BreakLine : doublon « ${twin.name} » retiré, l'article du POS ${own.code} est relié à sa place.`);
          counts.removed += 1;
        }
        const barcode = barcodeFor(p, localId, own.barcode, counts);
        const image = p.image_url ?? own.image_url;
        const categoryId = category ?? own.category_id;
        if (
          own.source !== "linked" ||
          own.breakline_id !== p.id ||
          own.name !== p.name ||
          own.price_ttc !== p.price_ttc ||
          own.category_id !== categoryId ||
          own.barcode !== barcode ||
          own.image_url !== image ||
          own.active !== 1
        ) {
          run(
            db,
            `UPDATE products SET source = 'linked', breakline_id = ?, name = ?, price_ttc = ?, category_id = ?, barcode = ?,
              image_url = ?, active = 1, updated_at = ? WHERE id = ?`,
            p.id,
            p.name,
            p.price_ttc,
            categoryId,
            barcode,
            image,
            stampNow(),
            localId,
          );
          if (own.source !== "linked") counts.linked += 1;
          else counts.changed += 1;
        }
      } else {
        localId = p.id;
        const existing = get(db, "SELECT * FROM products WHERE id = ?", p.id);
        if (!existing) {
          const clash = get(db, "SELECT id FROM products WHERE code = ?", p.code);
          const code = clash ? p.id.replaceAll("-", "").toUpperCase() : p.code;
          run(
            db,
            `INSERT INTO products (id, code, barcode, name, name_ar, category_id, brand_id, price_ttc, cost_price, tva_rate, unit, image_url,
            stock_alert, expiry_date, active, updated_at, created_at, source) VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, NULL, ?, 'unit', ?, ?, NULL, 1, ?, ?, 'breakline')`,
            p.id,
            code,
            barcodeFor(p, p.id, null, counts),
            p.name,
            category,
            p.price_ttc,
            p.tva_rate,
            p.image_url,
            STOCK_ALERT,
            stampNow(),
            nowIso(),
          );
          counts.added += 1;
        } else if (existing.source === "breakline") {
          const barcode = barcodeFor(p, p.id, existing.barcode, counts);
          const image = p.image_url ?? existing.image_url;
          if (
            existing.name !== p.name ||
            existing.price_ttc !== p.price_ttc ||
            existing.category_id !== category ||
            existing.tva_rate !== p.tva_rate ||
            existing.barcode !== barcode ||
            existing.image_url !== image ||
            existing.active !== 1
          ) {
            run(
              db,
              "UPDATE products SET name = ?, price_ttc = ?, category_id = ?, tva_rate = ?, barcode = ?, image_url = ?, active = 1, updated_at = ? WHERE id = ?",
              p.name,
              p.price_ttc,
              category,
              p.tva_rate,
              barcode,
              image,
              stampNow(),
              p.id,
            );
            counts.changed += 1;
          }
        } else {
          continue; // un article du POS qui porte le même id : jamais touché
        }
      }

      seen.add(localId);
      const current =
        get(
          db,
          "SELECT quantity FROM stock WHERE product_id = ? AND store_id = ?",
          localId,
          storeId,
        )?.quantity ?? 0;
      const target = (p.stock + (pending.get(localId) ?? 0)) * 1000;
      if (target !== current) {
        moveStock(db, {
          productId: localId,
          storeId,
          delta: target - current,
          kind: "adjustment",
          note: "Synchro BreakLine",
          external: true,
        });
        counts.stock += 1;
      }
    }
    // Un article qui n'est plus dans BreakLine. Liste vide = on ne touche à rien.
    //   'breakline' (supprimé, variante désactivée) : n'est plus vendable.
    //   'linked' : c'est un article du magasin, il reste vendable et redevient un article du POS seul.
    const mine = all(
      db,
      `SELECT id, name, source FROM products WHERE source IN ('breakline', 'linked') AND active = 1`,
    );
    if (incoming.length === 0 && mine.length > 0) {
      log.warn("BreakLine a renvoyé un catalogue vide : aucun article retiré.");
    } else {
      for (const { id, name, source } of mine) {
        if (seen.has(id)) continue;
        if (source === "linked") {
          run(
            db,
            "UPDATE products SET source = NULL, breakline_id = NULL, updated_at = ? WHERE id = ?",
            stampNow(),
            id,
          );
          log.info(`BreakLine : « ${name} » n'est plus sur BreakLine, il reste vendu à la caisse.`);
          counts.unlinked += 1;
        } else {
          run(
            db,
            "UPDATE products SET active = 0, updated_at = ? WHERE id = ?",
            stampNow(),
            id,
          );
          counts.removed += 1;
        }
      }
    }
    return counts;
  }

  // --- Recherche d'un code scanné -------------------------------------------------------------------------------------

  /** GET /pos/barcode/ : l'article BreakLine qui porte ce code, sinon une fiche suggérée. Hors de la file `serial`. */
  const lookup = (code) =>
    send(`/pos/barcode/?code=${encodeURIComponent(code)}`, { timeoutMs: LOOKUP_TIMEOUT_MS });

  /** GET /pos/official/ : fiche officielle complète d'un code et prix relevés (BreakLine récent ; voir official.js). */
  const official = (code) =>
    send(`/pos/official/?code=${encodeURIComponent(code)}`, { timeoutMs: LOOKUP_TIMEOUT_MS });

  // --- Orchestration ----------------------------------------------------------------------------------------------

  // Une seule opération BreakLine à la fois : l'envoi et la lecture du catalogue ne se croisent jamais.
  let chain = Promise.resolve();
  const serial = (fn) => {
    const run_ = chain.then(fn);
    chain = run_.catch(() => {});
    return run_;
  };

  const count = (table, state) =>
    get(db, `SELECT COUNT(*) AS n FROM ${table} WHERE status = ?`, state).n;
  function status() {
    return {
      enabled: true,
      mode: mirror ? "mirror" : "legacy",
      ...(mirror ? { mirror_pending: mirrorPending(db) } : {}),
      auth: apiKey ? "api_key" : "account",
      pending: count("breakline_outbox", "pending"),
      dropped: count("breakline_outbox", "dropped"),
      products_pending: count("breakline_product_outbox", "pending"),
      products_dropped: count("breakline_product_outbox", "dropped"),
      pickups_pending: count("breakline_order_outbox", "pending"),
      pickups_dropped: count("breakline_order_outbox", "dropped"),
      problem,
      last_sync_at: lastSyncAt,
    };
  }

  const waitingMessage = () => {
    const { pending, products_pending, pickups_pending } = status();
    const parts = [];
    if (pending) parts.push(`${pending} mouvement(s) de stock`);
    if (products_pending) parts.push(`${products_pending} article(s)`);
    if (pickups_pending) parts.push(`${pickups_pending} retrait(s) de commande`);
    return parts.length ? ` (${parts.join(" et ")} en attente)` : "";
  };

  /** Envoie les files puis relit le catalogue. Ne lève jamais d'erreur : elle va dans le journal. */
  const sync = () =>
    serial(async () => {
      try {
        if (mirror) await pullDrafts();
        await push();
        if (mirror) await pullReservations(); // après l'envoi : BreakLine a déjà vu les dernières ventes
        if (mirror) await pullOrders();
        if (mirror) await pullPhotos();
        if (!mirror) await pull(); // en miroir, BreakLine ne renvoie rien au catalogue du POS
        report(null);
      } catch (e) {
        report(`${describe(e)}${waitingMessage()}`);
      }
    });

  let pushScheduled = false;
  function schedulePush() {
    if (pushScheduled) return;
    pushScheduled = true;
    setTimeout(
      () =>
        serial(async () => {
          pushScheduled = false;
          try {
            await push();
            report(null);
          } catch (e) {
            report(describe(e));
          }
        }),
      500,
    ).unref?.();
  }

  /** Remet en file tout ce qui a été abandonné (articles et mouvements), puis synchronise. */
  function retry() {
    const counts = tx(db, () => ({
      products: Number(
        run(db, "UPDATE breakline_product_outbox SET status = 'pending', attempts = 0, last_error = NULL WHERE status = 'dropped'").changes,
      ),
      movements: Number(
        run(db, "UPDATE breakline_outbox SET status = 'pending', attempts = 0, last_error = NULL WHERE status = 'dropped'").changes,
      ),
      pickups: Number(
        run(db, "UPDATE breakline_order_outbox SET status = 'pending', attempts = 0, last_error = NULL WHERE status = 'dropped'").changes,
      ),
    }));
    sync();
    return counts;
  }

  /** Lignes abandonnées, pour le back-office (les plus récentes d'abord). */
  const dropped = (limit = 50) => ({
    products: all(
      db,
      `SELECT o.product_id, p.code, p.name, o.last_error, o.created_at FROM breakline_product_outbox o
       LEFT JOIN products p ON p.id = o.product_id WHERE o.status = 'dropped' ORDER BY o.created_at DESC LIMIT ?`,
      limit,
    ),
    movements: all(
      db,
      `SELECT o.key, o.item_id, p.name, o.delta, o.kind, o.last_error, o.created_at FROM breakline_outbox o
       LEFT JOIN products p ON p.id = o.item_id WHERE o.status = 'dropped' ORDER BY o.created_at DESC LIMIT ?`,
      limit,
    ),
    pickups: all(
      db,
      `SELECT o.sale_id, s.number, o.order_code, o.last_error, o.created_at FROM breakline_order_outbox o
       LEFT JOIN sales s ON s.id = o.sale_id WHERE o.status = 'dropped' ORDER BY o.created_at DESC LIMIT ?`,
      limit,
    ),
  });

  /** Met un article du POS dans la file (back-office), puis l'envoie bientôt. */
  const queue = (productId, options) => {
    const result = queueProduct(db, productId, options);
    if (result.ok) schedulePush();
    return result;
  };

  setStockHook(onStockMove);
  setProductHook(onProductCreated);

  function start(intervalMs) {
    sync();
    timer = setInterval(sync, intervalMs);
    timer.unref?.();
  }

  const bridge = {
    mode: mirror ? "mirror" : "legacy",
    storeId, sync, push, pull, start, status, lookup, official, order, schedule: schedulePush, retry, dropped, queue, reservations, pendingOrders, idle: () => chain,
    photos: () => serial(() => pullPhotos({ force: true })),
  };
  bridge.stop = () => {
    clearInterval(timer);
    setStockHook(null);
    setProductHook(null);
    if (active === bridge) active = null;
  };
  active = bridge;
  return bridge;
}

/** Démarre la connexion d'après les variables d'environnement. Sans BREAKLINE_URL : rien (le POS fonctionne seul). */
export function startBreakline(db, env = process.env) {
  const {
    BREAKLINE_URL: url,
    BREAKLINE_EMAIL: email,
    BREAKLINE_PASSWORD: password,
    BREAKLINE_STORE_ID: storeId,
  } = env;
  const apiKey = env.BREAKLINE_API_KEY?.trim() || null;
  if (!url) return null;
  const tvaRate = Number(env.BREAKLINE_TVA_RATE ?? 0);
  const seconds = Number(env.BREAKLINE_SYNC_SECONDS ?? 15); // prix et stock à la caisse en 25 s au plus (+ 10 s de la caisse)
  const problems = [];
  try {
    apiBase(url);
  } catch {
    problems.push(`BREAKLINE_URL invalide (« ${url} »)`);
  }
  if (apiKey && !API_KEY.test(apiKey))
    problems.push("BREAKLINE_API_KEY illisible (attendu : blpos_xxxxxxxxxxxx.xxxx…, donnée par create_pos_key)");
  if (!apiKey && (!email || !password))
    problems.push(
      "BREAKLINE_API_KEY (recommandée) ou BREAKLINE_EMAIL et BREAKLINE_PASSWORD (compte vendeur) sont obligatoires",
    );
  if (!storeId)
    problems.push(
      "BREAKLINE_STORE_ID est obligatoire (le magasin du POS dont le stock suit celui de BreakLine)",
    );
  if (!TVA_RATES.includes(tvaRate))
    problems.push(`BREAKLINE_TVA_RATE doit valoir ${TVA_RATES.join(", ")}`);
  if (!Number.isInteger(seconds) || seconds < 10)
    problems.push("BREAKLINE_SYNC_SECONDS doit être un entier ≥ 10");
  if (problems.length) {
    console.error(
      `Connexion BreakLine non démarrée : ${problems.join(" ; ")}.`,
    );
    process.exit(1);
  }
  if (apiKey && (email || password))
    console.warn("BreakLine : BREAKLINE_API_KEY est utilisée, BREAKLINE_EMAIL et BREAKLINE_PASSWORD sont ignorés.");
  const mode = (env.BREAKLINE_MODE ?? "mirror").trim().toLowerCase();
  if (!["mirror", "legacy"].includes(mode)) {
    console.error(`Connexion BreakLine non démarrée : BREAKLINE_MODE doit valoir mirror ou legacy (« ${mode} »).`);
    process.exit(1);
  }
  const bridge = createBreakline({
    mirror: mode === "mirror",
    db,
    url,
    email,
    password,
    apiKey,
    storeId,
    tvaRate,
  });
  console.log(
    `Connexion BreakLine : ${apiBase(url)} (${mode === "mirror" ? "le POS est la référence" : "mode ancien"}, magasin ${storeId}, TVA ${tvaRate} %, synchro toutes les ${seconds} s, ` +
      `${apiKey ? "clé d'API" : "compte vendeur — passez à BREAKLINE_API_KEY"}).`,
  );
  bridge.start(seconds * 1000);
  // Contrôle de concordance chaque nuit, avec correction des écarts de stock et de prix (contrat 0.14).
  if (mode === "mirror" && apiKey) {
    const config = { url, apiKey, storeId, bridge };
    const stopNightly = startNightlyCheck(db, config);
    bridge.check = () => runCheck(db, { ...config, trigger: "manuel" });
    const stop = bridge.stop;
    bridge.stop = () => { stopNightly(); stop(); };
  }
  return bridge;
}
