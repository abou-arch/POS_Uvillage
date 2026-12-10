// Apport de BreakLine au magasin (contrat 0.14) : ce que rapportent les précommandes encaissées à la caisse, comparé
// aux ventes du comptoir, sur la même période. Le POS est le seul à connaître l'argent réellement encaissé et les prix
// d'achat : c'est donc ici, et pas chez BreakLine, que se calculent le chiffre d'affaires et la marge par canal.
//
// Une vente est « BreakLine » quand elle encaisse le retrait d'une précommande (doc.breakline_order). Dans une telle
// vente, on sépare :
//   - ce que le client avait commandé en ligne (quantités de la commande) ;
//   - ce qu'il a ajouté au comptoir en venant chercher sa commande (« achats ajoutés au retrait ») : de l'argent que
//     BreakLine a fait entrer dans le magasin sans être une vente en ligne ;
//   - les frais (livraison), dans les autres charges de la vente.
// Montants en centimes. Marge = encaissé sur les articles (hors frais) − prix d'achat, calculée sur les seules lignes dont l'article a un prix
// d'achat ; `cost_coverage` dit quelle part du chiffre d'affaires est couverte (100 % : marge exacte).
import { paidByLine } from '../../pos-caisse/src/lib/totals.js';
import { buildReport } from './reports.js';

const isBreakline = (sale) => Boolean(sale?.breakline_order?.code);
const pct = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const round3 = (n) => Math.round(n * 1000) / 1000;

/** Marge d'un ensemble de ventes et de retours : sur les lignes au prix d'achat connu, avec la part couverte. */
function marginOf(sales, refunds, lookup) {
  let ttc = 0;
  let covered = 0;
  let cost = 0;
  for (const s of sales) {
    // Marge sur les articles : les frais (livraison, autres charges) n'ont pas de prix d'achat, ils sont comptés à part.
    const paid = paidByLine(s.lines, 0, s.global_discount);
    s.lines.forEach((l, i) => {
      ttc += paid[i];
      const unitCost = lookup.products.get(l.product_id)?.cost_price;
      if (unitCost === null || unitCost === undefined) return;
      covered += paid[i];
      cost += Math.round(unitCost * l.quantity);
    });
  }
  for (const { refund, sale } of refunds) {
    for (const l of refund.lines) {
      const original = sale.lines[l.line_index];
      if (!original) continue;
      ttc -= l.total_ttc;
      const unitCost = lookup.products.get(original.product_id)?.cost_price;
      if (unitCost === null || unitCost === undefined) continue;
      covered -= l.total_ttc;
      cost -= Math.round(unitCost * l.quantity);
    }
  }
  const margin = covered - cost;
  return { margin, margin_rate: pct(margin, covered), cost_coverage: pct(covered, ttc) };
}

/**
 * Articles des ventes BreakLine, hors frais : quantité, encaissé, marge (null sans prix d'achat), par encaissé
 * décroissant. Les retours des ventes BreakLine sont déduits.
 */
function productsOf(sales, refunds, lookup) {
  const rows = new Map();
  const row = (id, line) => {
    if (!rows.has(id)) {
      const p = lookup.products.get(id);
      rows.set(id, { product_id: id, code: p?.code ?? '', name: p?.name ?? line.name, unit: p?.unit ?? line.unit ?? 'unit', quantity: 0, ttc: 0, cost: 0 });
    }
    return rows.get(id);
  };
  for (const s of sales) {
    const paid = paidByLine(s.lines, 0, s.global_discount);
    s.lines.forEach((l, i) => {
      const r = row(l.product_id, l);
      const unitCost = lookup.products.get(l.product_id)?.cost_price;
      r.quantity = round3(r.quantity + l.quantity);
      r.ttc += paid[i];
      r.cost += unitCost === null || unitCost === undefined ? 0 : Math.round(unitCost * l.quantity);
    });
  }
  for (const { refund, sale } of refunds) {
    for (const l of refund.lines) {
      const original = sale.lines[l.line_index];
      if (!original) continue;
      const r = row(original.product_id, original);
      const unitCost = lookup.products.get(original.product_id)?.cost_price;
      r.quantity = round3(r.quantity - l.quantity);
      r.ttc -= l.total_ttc;
      r.cost -= unitCost === null || unitCost === undefined ? 0 : Math.round(unitCost * l.quantity);
    }
  }
  return [...rows.values()].map(({ cost, ...r }) => {
    const unitCost = lookup.products.get(r.product_id)?.cost_price;
    return { ...r, margin: unitCost === null || unitCost === undefined ? null : r.ttc - cost };
  }).sort((a, b) => b.ttc - a.ttc);
}

/** Part commandée en ligne et part ajoutée au comptoir d'une vente BreakLine (montants encaissés par ligne). */
export function splitPickup(sale) {
  const ordered = new Map();
  for (const l of sale.breakline_order.lines ?? []) ordered.set(l.product_id, (ordered.get(l.product_id) ?? 0) + l.quantity);
  const paid = paidByLine(sale.lines, 0, sale.global_discount); // hors frais, comptés à part
  let fromOrder = 0;
  let extra = 0;
  sale.lines.forEach((l, i) => {
    const left = ordered.get(l.product_id) ?? 0;
    const covered = Math.min(left, l.quantity);
    ordered.set(l.product_id, round3(left - covered));
    const share = l.quantity > 0 ? Math.round(paid[i] * (covered / l.quantity)) : 0;
    fromOrder += share;
    extra += paid[i] - share;
  });
  return { fromOrder, extra };
}

export function breaklineContribution({ sales, refunds }, lookup, timeZone) {
  const split = (list, pick) => list.filter((x) => isBreakline(pick(x)));
  const others = (list, pick) => list.filter((x) => !isBreakline(pick(x)));
  const bl = { sales: split(sales, (s) => s), refunds: split(refunds, (r) => r.sale) };
  const counter = { sales: others(sales, (s) => s), refunds: others(refunds, (r) => r.sale) };
  const blReport = buildReport(bl, lookup, timeZone);
  const counterReport = buildReport(counter, lookup, timeZone);
  const totalNet = blReport.summary.net_ttc + counterReport.summary.net_ttc;

  const blDone = bl.sales.filter((s) => s.status !== 'cancelled');
  let ordered = 0;
  let extra = 0;
  let fees = 0;
  let withExtra = 0;
  for (const s of blDone) {
    const part = splitPickup(s);
    ordered += part.fromOrder;
    extra += part.extra;
    if (part.extra > 0) withExtra += 1;
    // Frais de livraison : gardés à part dans les ventes récentes, sinon les autres charges du retrait.
    fees += s.breakline_order.delivery_fee_ttc ?? s.other_charges ?? 0;
  }

  const byDay = new Map();
  const day = (d) => {
    if (!byDay.has(d)) byDay.set(d, { day: d, breakline_ttc: 0, breakline_orders: 0, counter_ttc: 0, counter_count: 0 });
    return byDay.get(d);
  };
  for (const d of blReport.by_day) Object.assign(day(d.day), { breakline_ttc: d.sales_ttc - d.refunds_ttc, breakline_orders: d.sales_count });
  for (const d of counterReport.by_day) Object.assign(day(d.day), { counter_ttc: d.sales_ttc - d.refunds_ttc, counter_count: d.sales_count });

  const blSummary = blReport.summary;
  const cSummary = counterReport.summary;
  return {
    total: { net_ttc: totalNet, sales_count: blSummary.sales_count + cSummary.sales_count },
    breakline: {
      orders: blSummary.sales_count,
      net_ttc: blSummary.net_ttc,
      share: pct(blSummary.net_ttc, totalNet),
      average_per_order: blSummary.average_basket,
      ordered_ttc: ordered,
      extra_ttc: extra,
      orders_with_extra: withExtra,
      fees_ttc: fees,
      refunds_ttc: blSummary.refunds_ttc,
      discounts: blSummary.discounts,
      ...marginOf(blDone, bl.refunds, lookup),
    },
    counter: {
      sales_count: cSummary.sales_count,
      net_ttc: cSummary.net_ttc,
      average_basket: cSummary.average_basket,
      ...marginOf(counter.sales.filter((s) => s.status !== 'cancelled'), counter.refunds, lookup),
    },
    by_day: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
    by_hour: blReport.by_hour,
    top_products: productsOf(blDone, bl.refunds, lookup).slice(0, 20),
    time_zone: timeZone,
  };
}
