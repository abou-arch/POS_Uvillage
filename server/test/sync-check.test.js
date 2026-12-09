// Contrôle de concordance POS ↔ BreakLine (src/syncCheck.js) : chaque sorte d'écart est détectée, rien n'est écrit,
// BreakLine n'est lu qu'en GET avec la clé de la caisse.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, test } from 'node:test';
import { ensureSchema } from '../src/breakline.js';
import { openDb } from '../src/db.js';
import { analyzeSync, comparable, editDistance, fetchBreakline, toCsv, toMarkdown } from '../src/syncCheck.js';

const NUTELLA = '3017620422003';
const CAT_BOISSONS_BL = randomUUID();
const CAT_SCOLAIRE_BL = randomUUID();
const B_LINKED = randomUUID();
const B_OWN = randomUUID();
const B_BARCODE = randomUUID();
const B_NAME = randomUUID();
const B_NEW = randomUUID();

const now = '2026-12-08T20:00:00Z';

function posDb() {
  const db = openDb(':memory:');
  ensureSchema(db);
  const run = (sql, ...p) => db.prepare(sql).run(...p);
  run("INSERT INTO stores (id, name) VALUES ('st_2', 'Supérette')");
  for (const [id, name] of [['cat_boissons', 'Boissons'], ['cat_be1', 'BIEN ETRE'], ['cat_be2', 'Bien être'], ['cat_lrs', 'LRS EPICES'],
    ['cat_les', 'LES EPICES'], [CAT_BOISSONS_BL, 'Boissons']]) run('INSERT INTO categories (id, name) VALUES (?, ?)', id, name);
  const product = (id, code, name, { barcode = null, price = 500, unit = 'unit', source = null, breaklineId = null, category = 'cat_boissons', stock = 0 } = {}) => {
    run(`INSERT INTO products (id, code, barcode, name, category_id, price_ttc, tva_rate, unit, active, updated_at, source, breakline_id)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1, ?, ?, ?)`, id, code, barcode, name, category, price, unit, now, source, breaklineId);
    run('INSERT INTO stock (product_id, store_id, quantity) VALUES (?, ?, ?)', id, 'st_2', stock);
  };
  // Relié, né au POS : prix et catégorie différents, stock faux (7 au POS, BreakLine 5 et −2 pas encore envoyé → 3).
  product('p_linked', 'IT0001', 'Coca 33 cl', { price: 500, source: 'linked', breaklineId: B_LINKED, stock: 7000 });
  run("INSERT INTO breakline_outbox (key, item_id, delta, kind, created_at) VALUES ('m1', 'p_linked', -2, 'sale', ?)", now);
  // Venu de BreakLine, tout concorde.
  product(B_OWN, 'BL01', 'Cahier 96 pages', { price: 1200, source: 'breakline', category: CAT_BOISSONS_BL, stock: 4000 });
  // Au POS seul : même code-barres qu'un article BreakLine ; même nom sans code-barres ; au kg ; relié disparu de BreakLine.
  product('p_nutella', 'IT0002', 'Nutella 400 g', { barcode: NUTELLA, price: 3800 });
  product('p_eau', 'IT0003', 'Eau Sidi Ali 1,5 L', { price: 600 });
  product('p_tomate', 'IT0004', 'Tomates', { unit: 'kg', price: 800 });
  product('p_gone', 'IT0005', 'Ancien article relié', { source: 'linked', breaklineId: randomUUID() });
  run("INSERT INTO breakline_outbox (key, item_id, delta, kind, created_at, status, last_error) VALUES ('m2', 'p_gone', -1, 'sale', ?, 'dropped', 'stock insuffisant')", now);
  run("INSERT INTO customers (id, name, phone, matricule, discount_percent, created_at, updated_at) VALUES ('c1', 'Prof Amine', '0600000000', NULL, 10, ?, ?)", now, now);
  run("INSERT INTO customers (id, name, phone, matricule, discount_percent, created_at, updated_at) VALUES ('c2', 'Sara', NULL, 'M123', NULL, ?, ?)", now, now);
  return db;
}

const item = (id, name, price, stock, extra = {}) => ({ id, name, price, stock_quantity: stock, category: CAT_BOISSONS_BL, ...extra });
const remote = {
  categories: [{ id: CAT_BOISSONS_BL, name: 'Boissons' }, { id: CAT_SCOLAIRE_BL, name: 'Scolaire' }],
  items: [
    item(B_LINKED, 'Coca 33 cl', '6.00', 5, { pos_ref: 'p_linked' }),
    item(B_OWN, 'Cahier 96 pages', '12.00', 4),
    item(B_BARCODE, 'Nutella pot 400g', '38.00', 9, { barcode: NUTELLA }),
    item(B_NAME, 'EAU SIDI ALI 1.5 l', '6.50', 20, { category: CAT_SCOLAIRE_BL }),
    item(B_NEW, 'Stylo bleu', '3.00', 50, { category: CAT_SCOLAIRE_BL }),
    { id: 'pas-un-uuid', name: 'Cassé', price: '1.00', stock_quantity: 1 },
  ],
};

describe('Concordance POS ↔ BreakLine : analyse', () => {
  test('noms comparables et distance d’édition', () => {
    assert.equal(comparable('BIEN ETRE'), comparable('Bien être'));
    assert.equal(comparable('Eau Sidi Ali 1,5 L'), comparable('EAU SIDI ALI 1.5 l'));
    assert.equal(editDistance('lrs epices', 'les epices', 1), 1);
    assert.equal(editDistance('boissons', 'scolaire', 1), 2); // arrêtée au-delà du maximum
  });

  test('catégories : doublons, un seul côté, quasi-doublons', () => {
    const r = analyzeSync(posDb(), { storeId: 'st_2', remote });
    assert.deepEqual(r.categories.doubled.map((d) => d.name), ['Boissons']);
    assert.deepEqual(r.categories.only_breakline.map((c) => c.name), ['Scolaire']);
    assert.ok(r.categories.only_pos.some((c) => c.name === 'LRS EPICES'));
    const pairs = r.categories.near_duplicates.map((n) => `${n.a} / ${n.b}`);
    assert.ok(pairs.includes('BIEN ETRE (POS) / Bien être (POS)'));
    assert.ok(pairs.includes('LRS EPICES (POS) / LES EPICES (POS)'));
    assert.ok(!pairs.some((p) => p.startsWith('Boissons'))); // déjà compté comme doublon entre les deux systèmes
  });

  test('articles : rapprochements, prix, catégories, absents', () => {
    const r = analyzeSync(posDb(), { storeId: 'st_2', remote });
    const p = r.products;
    assert.equal(p.pos_only_unit, 2);
    assert.equal(p.pos_only_kg, 1);
    assert.equal(p.pos_only_unit_without_barcode, 1);
    assert.deepEqual(p.barcode_matches.map((m) => [m.code, m.breakline_id]), [['IT0002', B_BARCODE]]);
    assert.deepEqual(p.same_name.map((m) => [m.code, m.same_price]), [['IT0003', false]]);
    assert.deepEqual(p.price_gaps.map((g) => [g.code, g.pos_price, g.breakline_price]), [['IT0001', 500, 600]]);
    assert.deepEqual(p.category_gaps.map((g) => [g.code, g.pos_category, g.breakline_category]), [['IT0001', 'Boissons', 'Boissons']]);
    assert.deepEqual(p.missing_remotely.map((m) => m.code), ['IT0005']);
    assert.deepEqual(p.missing_locally.map((m) => m.name), ['Stylo bleu']);
    assert.deepEqual(p.remote_invalid, ['Cassé']);
  });

  test('stock : POS = BreakLine + envois en attente', () => {
    const r = analyzeSync(posDb(), { storeId: 'st_2', remote });
    assert.equal(r.stock.checked, 2);
    assert.deepEqual(r.stock.mismatches.map((m) => [m.code, m.pos, m.breakline, m.pending, m.gap]), [['IT0001', 7, 5, -2, 4]]);
  });

  test('files, clients et constats classés', () => {
    const r = analyzeSync(posDb(), { storeId: 'st_2', remote });
    assert.equal(r.queues.movements.pending, 1);
    assert.equal(r.queues.movements.dropped, 1);
    assert.deepEqual(r.queues.movements.reasons.map((x) => x.reason), ['stock insuffisant']);
    assert.deepEqual({ ...r.customers }, { total: 2, with_discount: 1, with_phone: 1, with_matricule: 1 });
    const levels = r.findings.map((f) => f.level);
    assert.equal(levels[0], 'critique');
    assert.deepEqual([...levels].sort((a, b) => ['critique', 'attention', 'info'].indexOf(a) - ['critique', 'attention', 'info'].indexOf(b)), levels);
    assert.ok(r.findings.some((f) => f.text.includes('remise')));
  });

  test('sans BreakLine : analyse du POS seul, catégories reçues aux synchros précédentes', () => {
    const r = analyzeSync(posDb(), { storeId: 'st_2', remote: null });
    assert.equal(r.remote, null);
    assert.deepEqual(r.categories.doubled.map((d) => d.name), ['Boissons']);
    assert.equal(r.stock.checked, 0);
    assert.ok(r.findings.some((f) => f.text.includes('non interrogé')));
  });

  test('l’analyse n’écrit rien dans la base', () => {
    const db = posDb();
    const snapshot = () => db.prepare("SELECT (SELECT COUNT(*) FROM products) || '/' || (SELECT SUM(quantity) FROM stock) || '/' || (SELECT COUNT(*) FROM categories) || '/' || (SELECT COUNT(*) FROM breakline_outbox) AS s").get().s;
    const before = snapshot();
    analyzeSync(db, { storeId: 'st_2', remote });
    assert.equal(snapshot(), before);
  });

  test('rapport Markdown et CSV pour Excel', () => {
    const r = analyzeSync(posDb(), { storeId: 'st_2', remote });
    const md = toMarkdown(r);
    assert.match(md, /## Constats/);
    assert.match(md, /\| IT0001 \| Coca 33 cl \| 5,00 DH \| 6,00 DH \|/);
    const csv = toCsv(r);
    assert.equal(csv.charCodeAt(0), 0xfeff);
    assert.match(csv, /meme_code_barres;IT0002;Nutella 400 g;38,00;Nutella pot 400g;38,00;Boissons;3017620422003/);
    assert.match(csv, /stock_different;IT0001;Coca 33 cl/);
  });
});

describe('Concordance POS ↔ BreakLine : lecture de BreakLine', () => {
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

  test('GET seulement, clé de la caisse, toutes les pages', async () => {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url: new URL(url), method: init.method ?? 'GET', auth: init.headers?.Authorization });
      const u = new URL(url);
      if (u.pathname === '/api/categories/') return json({ results: [{ id: 'c', name: 'C' }], next: null });
      if (u.pathname === '/api/pos/items/') {
        const page = Number(u.searchParams.get('page'));
        return json({ results: [{ id: `i${page}` }], next: page < 2 ? 'suivante' : null });
      }
      return json({ detail: 'introuvable' }, 404);
    };
    const r = await fetchBreakline({ url: 'https://x.ngrok-free.dev', apiKey: 'blpos_cle', fetchImpl });
    assert.deepEqual(r.items.map((i) => i.id), ['i1', 'i2']);
    assert.ok(calls.every((c) => c.method === 'GET' && c.auth === 'PosKey blpos_cle'));
  });

  test('tunnel coupé, clé refusée, réseau absent : erreurs claires', async () => {
    const ngrok = async () => new Response('<html>', { status: 404, headers: { 'ngrok-error-code': 'ERR_NGROK_3200' } });
    await assert.rejects(fetchBreakline({ url: 'https://x', apiKey: 'k', fetchImpl: ngrok }), (e) => e.status === 0 && /ngrok/.test(e.message));
    const refused = async () => json({ detail: 'non' }, 401);
    await assert.rejects(fetchBreakline({ url: 'https://x', apiKey: 'k', fetchImpl: refused }), /clé d’API refusée/);
    const offline = async () => { throw new TypeError('fetch failed'); };
    await assert.rejects(fetchBreakline({ url: 'https://x', apiKey: 'k', fetchImpl: offline }), /injoignable/);
  });
});
