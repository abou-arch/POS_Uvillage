// Test de volume des rapports (beta, lot 5) : base générée de N ventes (100 000 par défaut, 2 à 3 lignes chacune) sur
// un an, avec retours et annulations, puis temps de réponse de « Ventes par article » et du rapport complet.
//   node scripts/bench-reports.js [nombre de ventes] [fichier de base]
// La base est créée dans le dossier temporaire du système (jamais data/pos.db) et effacée à la fin.
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lineTotals, saleTotals } from '../../pos-caisse/src/lib/totals.js';
import { all, openDb, run, tx } from '../src/db.js';
import { buildReport, daysOf, loadLookup, loadPeriod, productSales } from '../src/reports.js';

const COUNT = Number(process.argv[2]) || 100_000;
const file = process.argv[3] ?? join(tmpdir(), `bench-pos-${process.pid}.db`);
const TZ = 'Africa/Casablanca';
const PRODUCTS = 2000;
const DAY = 86_400_000;
const END = Date.parse('2026-12-08T22:00:00Z');

const db = openDb(file);
let seed = 42;
const rand = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
const pick = (n) => Math.floor(rand() * n);

console.log(`Base ${file} : ${COUNT.toLocaleString('fr-FR')} ventes…`);
let t = performance.now();
tx(db, () => {
  run(db, "INSERT INTO stores (id, name) VALUES ('st_b', 'Supérette')");
  run(db, "INSERT INTO registers (id, store_id, name) VALUES ('reg_b', 'st_b', 'Caisse 1')");
  for (let c = 0; c < 20; c += 1) run(db, 'INSERT INTO categories (id, name) VALUES (?, ?)', `cat_${c}`, `Catégorie ${c}`);
  for (let p = 0; p < PRODUCTS; p += 1) {
    run(db, `INSERT INTO products (id, code, name, category_id, price_ttc, tva_rate, unit, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, '2026-01-01T00:00:00Z')`,
      `p_${p}`, `IT${p}`, `Article ${p}`, `cat_${p % 20}`, 100 + pick(5000), p % 10 === 0 ? 'kg' : 'unit');
  }
});
const products = all(db, 'SELECT id, name, price_ttc, unit FROM products');
const insertSale = db.prepare(`INSERT INTO sales (id, number, store_id, register_id, session_id, cashier_id, customer_id, created_at, status,
  total_ttc, credit, doc, received_at) VALUES (?, ?, 'st_b', 'reg_b', 'sess', 'u_1', NULL, ?, ?, ?, 0, ?, ?)`);
const insertRefund = db.prepare(`INSERT INTO refunds (id, number, original_sale_id, store_id, register_id, session_id, customer_id, created_at,
  total_ttc, credit, doc, received_at) VALUES (?, ?, ?, 'st_b', 'reg_b', 'sess', NULL, ?, ?, 0, ?, ?)`);
let lines = 0;
let refunds = 0;
for (let start = 0; start < COUNT; start += 5000) {
  tx(db, () => {
    for (let i = start; i < Math.min(COUNT, start + 5000); i += 1) {
      const created = new Date(END - Math.floor(rand() * 365 * DAY)).toISOString().replace(/\.\d{3}Z$/, 'Z');
      const saleLines = Array.from({ length: 2 + pick(2) }, () => {
        const p = products[pick(products.length)];
        const q = p.unit === 'kg' ? Math.round((0.1 + rand() * 2) * 1000) / 1000 : 1 + pick(3);
        const tt = lineTotals(q, p.price_ttc, 0, 0);
        return { id: randomUUID(), product_id: p.id, name: p.name, unit: p.unit, quantity: q, unit_price_ttc: p.price_ttc, discount: 0, tva_rate: 0,
          total_ht: tt.ht, total_tva: tt.tva, total_ttc: tt.ttc };
      });
      lines += saleLines.length;
      const totals = saleTotals(saleLines, 0, 0);
      const status = rand() < 0.01 ? 'cancelled' : 'completed';
      const id = randomUUID();
      const doc = { id, number: `B-${i}`, store_id: 'st_b', created_at: created, status, lines: saleLines, other_charges: 0, global_discount: 0, totals,
        payments: [{ method: 'cash', amount: totals.ttc }] };
      insertSale.run(id, doc.number, created, status, totals.ttc, JSON.stringify(doc), created);
      if (status === 'completed' && rand() < 0.02) {
        const l = saleLines[0];
        const rdoc = { id: randomUUID(), created_at: created, lines: [{ line_index: 0, quantity: l.quantity, total_ttc: l.total_ttc }], totals: { ttc: l.total_ttc },
          payments: [{ method: 'cash', amount: l.total_ttc }] };
        insertRefund.run(rdoc.id, `R-${i}`, id, created, l.total_ttc, JSON.stringify(rdoc), created);
        refunds += 1;
      }
    }
  });
}
console.log(`  ${lines.toLocaleString('fr-FR')} lignes, ${refunds.toLocaleString('fr-FR')} retours, créée en ${Math.round(performance.now() - t)} ms`);

console.log('Plan de requête des ventes de la période :');
for (const r of all(db, "EXPLAIN QUERY PLAN SELECT doc, status, cashier_id, store_id FROM sales WHERE store_id IN (?) AND created_at >= ? AND created_at < ? ORDER BY created_at", 'st_b', 'a', 'b')) {
  console.log(`  ${r.detail}`);
}

const lookup = loadLookup(db);
const storeIds = ['st_b'];
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
function timed(label, fn) {
  const runs = [];
  let out;
  for (let k = 0; k < 3; k += 1) {
    const s = performance.now();
    out = fn();
    runs.push(performance.now() - s);
  }
  console.log(`  ${label.padEnd(44)} ${Math.round(Math.min(...runs)).toString().padStart(6)} ms (meilleur de 3)  ${out}`);
}
console.log('Temps de réponse (même calcul que la route, période + période précédente) :');
for (const [label, days] of [['Aujourd’hui', 1], ['7 derniers jours', 7], ['Ce mois (30 jours)', 30], ['Personnalisée : 365 jours', 365]]) {
  const from = iso(END - days * DAY);
  const to = iso(END);
  const prevFrom = iso(END - 2 * days * DAY);
  timed(`Ventes par article — ${label}`, () => {
    const data = loadPeriod(db, { storeIds, from, to });
    const cur = productSales(data, lookup, TZ, { productId: 'p_10', days: daysOf(from, to, TZ) });
    productSales(loadPeriod(db, { storeIds, from: prevFrom, to: from }), lookup, TZ);
    return `${data.sales.length.toLocaleString('fr-FR')} ventes, ${cur.rows.length} articles`;
  });
}
timed('Rapport complet (existant) — 30 jours', () => `${buildReport(loadPeriod(db, { storeIds, from: iso(END - 30 * DAY), to: iso(END) }), lookup, TZ).by_product.length} articles`);

db.close();
if (!process.argv[3]) for (const f of [file, `${file}-wal`, `${file}-shm`]) rmSync(f, { force: true });
