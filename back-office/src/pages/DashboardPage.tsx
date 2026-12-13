// Tableau de bord, sur le modèle de celui de Falcon POS : totaux (achats dus, ventes dues, ventes, dépenses), chiffres
// du jour, effectifs, achats et ventes mois par mois, articles ajoutés récemment ; puis la période choisie (chiffre,
// courbe, moyens de paiement, dépenses, meilleurs articles) et les alertes (stock, sessions, à vérifier, clients).
import { useState, type ReactNode } from 'react'
import { api, qs } from '../api/client'
import { EXPENSE_LABELS, METHOD_LABELS, type BreaklineCheck, type Dashboard } from '../api/types'
import { AreaLine, Donut, GroupedBars, HBars, SignedBars, Sparkline } from '../components/charts'
import { Explain } from '../components/Explain'
import { PeriodPicker } from '../components/PeriodPicker'
import { StockVerificationPanel } from '../components/StockVerification'
import { Badge, Button, Empty, ErrorBox, Icon, Loading, PageHeader, Panel, Stat, type IconName } from '../components/ui'
import { compactMad, EXPENSE_COLORS, METHOD_COLORS, monthLabel } from '../lib/charts'
import { formatDateTime, formatDay, formatMad, formatQuantity, plural, variation } from '../lib/format'
import { NEW_LINK, useApp, useLoad } from '../lib/hooks'
import type { TermKey } from '../lib/glossary'
import { pageAllowed } from '../lib/permissions'
import { comparedTo, trend, type Trend } from '../lib/trend'
import { periodLabel, periodRange } from '../lib/period'
const SERIES = { sales: { label: 'Ventes', color: 'var(--s1)' }, purchases: { label: 'Achats', color: 'var(--s2)' }, expenses: { label: 'Dépenses', color: 'var(--s3)' } }

export function DashboardPage() {
  const { storeId, period, timeZone, me } = useApp()
  const [year, setYear] = useState<number | null>(null)
  const range = periodRange(period, timeZone)
  const { data, error, loading, reload } = useLoad(
    () => api.get<Dashboard>(`/admin/dashboard${qs({ store_id: storeId, ...range, year: year ?? undefined })}`),
    `${storeId}|${range.from}|${range.to}|${year}`,
  )
  const storeName = storeId ? me.stores.find((s) => s.id === storeId)?.name : 'Tous les magasins'

  return (
    <>
      <PageHeader title="Tableau de bord" subtitle={storeName}
        actions={<Button icon="refresh" small variant="ghost" title="Actualiser" onClick={reload} busy={loading && !!data} />} />
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      {!data ? (loading && <Loading />) : (
        <DashboardBody d={data} timeZone={timeZone} multiStore={!storeId && me.stores.length > 1}
          periodText={periodLabel(period)} onYear={(y) => setYear(y)} />
      )}
    </>
  )
}

/** Famille d'une tuile : sa couleur vient de styles.css (classes .fam-*). */
type Family = 'buy' | 'due' | 'sales' | 'expenses' | 'customers' | 'suppliers' | 'invoices' | 'tickets'

function IconTile({ icon, family, label, value, href }: { icon: IconName; family: Family; label: string; value: string; href?: string }) {
  const body = (
    <>
      <span className="tile-icon"><Icon name={icon} size={20} /></span>
      <span className="tile-body"><span className="tile-label">{label}</span><strong className="tile-value" title={value}>{value}</strong></span>
    </>
  )
  return href ? <a className={`tile fam-${family}`} href={href}>{body}</a> : <div className={`tile fam-${family}`}>{body}</div>
}

/**
 * Raccourcis : les gestes quotidiens à une touche (la fenêtre de création s'ouvre directement), et ce qui attend une
 * vérification. Seulement les pages ouvertes à cet utilisateur.
 */
function Shortcuts({ warnings }: { warnings: number }) {
  const { me } = useApp()
  const items: { page: string; href: string; icon: IconName; label: string; family: Family; count?: number }[] = [
    { page: 'ventes', href: '#/ventes', icon: 'receipt', label: 'Ventes du jour', family: 'sales' },
    { page: 'articles', href: `#/articles/${NEW_LINK}`, icon: 'plus', label: 'Nouvel article', family: 'invoices' },
    { page: 'stock', href: `#/stock/${NEW_LINK}`, icon: 'truck', label: 'Réception', family: 'suppliers' },
    { page: 'achats', href: `#/achats/${NEW_LINK}`, icon: 'invoice', label: 'Facture d’achat', family: 'buy' },
    { page: 'depenses', href: `#/depenses/${NEW_LINK}`, icon: 'minus', label: 'Dépense', family: 'expenses' },
    { page: 'a-verifier', href: '#/a-verifier', icon: 'alert', label: 'À vérifier', family: 'due', count: warnings },
  ]
  const shown = items.filter((i) => pageAllowed(me.permissions, me.user.role, i.page))
  if (shown.length === 0) return null
  return (
    <nav className="shortcuts" aria-label="Raccourcis">
      {shown.map((i) => (
        <a key={i.page} className={`shortcut fam-${i.family}`} href={i.href}>
          <span className="tile-icon"><Icon name={i.icon} size={22} /></span>
          <span>{i.label}</span>
          {i.count ? <span className="shortcut-count">{i.count}</span> : null}
        </a>
      ))}
    </nav>
  )
}

function CountTile({ icon, family, label, value, href, more }: { icon: IconName; family: Family; label: string; value: number; href: string; more: string }) {
  return (
    <a className={`count-tile fam-${family}`} href={href}>
      <span className="count-head"><span>{label}</span><Icon name={icon} size={18} /></span>
      <strong>{value.toLocaleString('fr-FR')}</strong>
      <span className="count-link">{more}<Icon name="arrowRight" size={14} /></span>
    </a>
  )
}

function DashboardBody({ d, timeZone, multiStore, periodText, onYear }: {
  d: Dashboard; timeZone: string; multiStore: boolean; periodText: string; onYear: (y: number) => void
}) {
  const { period, me } = useApp()
  const stockAllowed = pageAllowed(me.permissions, me.user.role, 'stock')
  const o = d.overview
  const s = d.report.summary
  const p = d.previous.summary
  const warnings = d.warnings.price + d.warnings.approval + d.warnings.session_closed + d.warnings.expected_mismatch + (d.warnings.out_of_stock ?? 0) + (d.warnings.receptions_open ?? 0) + (d.warnings.reserved_sold ?? 0) + (d.warnings.permission_requests ?? 0)
  const months = o.monthly.months
  const monthLabels = months.map((m) => monthLabel(m.month))
  const monthTitles = months.map((m) => monthLabel(m.month, true))
  const result = months.map((m) => m.sales - m.purchases - m.expenses)
  const yearTotals = months.reduce((t, m) => ({ sales: t.sales + m.sales, purchases: t.purchases + m.purchases, expenses: t.expenses + m.expenses }),
    { sales: 0, purchases: 0, expenses: 0 })
  const yearEmpty = months.every((m) => !m.sales && !m.purchases && !m.expenses)
  const days = d.report.by_day
  const hourly = days.length <= 1
  const hours = Array.from({ length: 24 }, (_, h) => d.report.by_hour.find((r) => r.hour === h) ?? { sales_ttc: 0, sales_count: 0 })
  const compared = comparedTo(period.preset)
  const currentYear = Number(o.today.slice(0, 4))
  const yearNav = (
    <span className="year-nav">
      <Button small variant="ghost" icon="chevronLeft" title="Année précédente" disabled={o.monthly.year <= 2000} onClick={() => onYear(o.monthly.year - 1)} />
      {o.monthly.year}
      <Button small variant="ghost" icon="chevronRight" title="Année suivante" disabled={o.monthly.year >= currentYear} onClick={() => onYear(o.monthly.year + 1)} />
    </span>
  )

  return (
    <>
      <Shortcuts warnings={warnings} />
      <ToDo d={d} warnings={warnings} />
      <PeriodPicker />
      <div className="hero-cards">
        <HeroCard icon="cart" family="sales" label="Ventes" term="ventes" value={formatMad(s.net_ttc)}
          trend={trend(s.net_ttc, p.net_ttc)} before={formatMad(p.net_ttc)} compared={compared}
          spark={hourly ? hours.map((h) => h.sales_ttc) : days.map((x) => x.sales_ttc)} />
        <HeroCard icon="users" family="customers" label="Clients servis" term="clients" value={s.sales_count.toLocaleString('fr-FR')}
          trend={trend(s.sales_count, p.sales_count)} before={p.sales_count.toLocaleString('fr-FR')} compared={compared}
          spark={hourly ? hours.map((h) => h.sales_count) : days.map((x) => x.sales_count)} />
        <HeroCard icon="bag" family="invoices" label="Par client" term="moyenne" value={formatMad(s.average_basket)}
          trend={trend(s.average_basket, p.average_basket)} before={formatMad(p.average_basket)} compared={compared} />
        <HeroCard icon="coins" family="due" label="Gagné" term="gagne" value={s.margin === null ? '?' : formatMad(s.margin)}
          trend={s.margin === null || p.margin === null ? null : trend(s.margin, p.margin)}
          before={p.margin === null ? '—' : formatMad(p.margin)} compared={compared}
          missing={s.margin === null} />
      </div>

      <div className="grid split">
        <Panel title={hourly ? 'Ventes de la journée' : 'Ventes jour par jour'}>
          {s.sales_count === 0 && s.refunds_count === 0 ? <Empty icon="cart">Pas encore de vente.</Empty> : hourly ? (
            <AreaLine label="Ventes par heure" seriesLabel="Ventes" format={formatMad} axisFormat={compactMad}
              labels={Array.from({ length: 24 }, (_, h) => `${h}h`)}
              titles={Array.from({ length: 24 }, (_, h) => `${h}h – ${h + 1}h · ${plural(hours[h].sales_count, 'client')}`)}
              values={hours.map((h) => h.sales_ttc)} />
          ) : (
            <AreaLine label="Ventes par jour" seriesLabel="Ventes" format={formatMad} axisFormat={compactMad}
              labels={days.map((x) => formatDay(x.day).slice(0, 5))}
              titles={days.map((x) => `${formatDay(x.day)} · ${plural(x.sales_count, 'client')}`)}
              values={days.map((x) => x.sales_ttc)} />
          )}
        </Panel>
        <Panel title="Comment ils paient">
          <PayIcons methods={d.report.by_method} />
        </Panel>
      </div>

      <div className="grid split">
        <Panel title="Les plus vendus" actions={<a href="#/ventes-par-article" className="link" aria-label="Tous les articles vendus"><Icon name="arrowRight" /></a>}>
          <TopProducts d={d} />
        </Panel>
        <Panel title="Bientôt en rupture" actions={<Badge tone={d.stock_alerts.count ? 'amber' : 'green'}>{d.stock_alerts.count}</Badge>}>
          <LowStock d={d} />
        </Panel>
      </div>

      <Panel title={`Cette année · ${o.monthly.year}`} actions={yearNav}>
        {yearEmpty ? <Empty icon="chart">Rien en {o.monthly.year}.</Empty> : (<>
          <YearBalance totals={yearTotals} />
          <GroupedBars label={`Ventes, achats et dépenses par mois en ${o.monthly.year}`} labels={monthLabels} titles={monthTitles}
            format={formatMad} axisFormat={compactMad} height={260}
            series={(['sales', 'purchases', 'expenses'] as const).map((k) => ({ key: k, ...SERIES[k], values: months.map((m) => m[k]) }))} />
        </>)}
      </Panel>

      <details className="more">
        <summary><Icon name="chevronRight" size={16} />Plus de détails</summary>
        {stockAllowed && <StockVerificationPanel />}
      <h2 className="section-title">Aujourd’hui</h2>
      <div className="tiles">
        <IconTile icon="bag" family="buy" label="Achats facturés" value={formatMad(o.today_totals.purchases)} />
        <IconTile icon="wallet" family="due" label="Argent encaissé" value={formatMad(o.today_totals.received)} />
        <IconTile icon="cart" family="sales" label="Ventes nettes" value={formatMad(o.today_totals.sales)} />
        <IconTile icon="minus" family="expenses" label="Dépenses" value={formatMad(o.today_totals.expenses)} />
      </div>
      <h2 className="section-title">Depuis le début</h2>
      <div className="tiles">
        <IconTile icon="bag" family="buy" label="Achats à payer" value={formatMad(o.totals.purchases_due)} href="#/achats" />
        <IconTile icon="wallet" family="due" label="Crédit clients à encaisser" value={formatMad(o.totals.sales_due)} href="#/clients" />
        <IconTile icon="cart" family="sales" label="Ventes nettes" value={formatMad(o.totals.sales)} href="#/ventes" />
        <IconTile icon="minus" family="expenses" label="Dépenses" value={formatMad(o.totals.expenses)} href="#/depenses" />
      </div>
      <div className="tiles">
        <CountTile icon="users" family="customers" label="Clients" value={o.counts.customers} href="#/clients" more="Voir les clients" />
        <CountTile icon="truck" family="suppliers" label="Fournisseurs" value={o.counts.suppliers} href="#/fournisseurs" more="Voir les fournisseurs" />
        <CountTile icon="invoice" family="invoices" label="Factures d’achat" value={o.counts.purchases} href="#/achats" more="Voir les factures" />
        <CountTile icon="receipt" family="tickets" label="Tickets de vente" value={o.counts.sales} href="#/ventes" more="Voir les ventes" />
      </div>

      <div className="grid split">
        <Panel title="Achats et ventes par mois" actions={yearNav}>
          {yearEmpty ? <Empty>Aucune vente, aucun achat ni dépense en {o.monthly.year}.</Empty> : (
            <GroupedBars label={`Ventes, achats et dépenses par mois en ${o.monthly.year}`} labels={monthLabels} titles={monthTitles}
              format={formatMad} axisFormat={compactMad} height={300}
              series={(['sales', 'purchases', 'expenses'] as const).map((k) => ({ key: k, ...SERIES[k], values: months.map((m) => m[k]) }))} />
          )}
        </Panel>
        <Panel title="Articles ajoutés récemment" actions={<a href="#/articles" className="link">Voir tout</a>}>
          {o.recent_products.length === 0 ? <Empty>Aucun article.</Empty> : (
            <div className="table-wrap">
              <table className="recent">
                <thead><tr><th className="num">N°</th><th>Article</th><th className="num">Prix de vente</th></tr></thead>
                <tbody>
                  {o.recent_products.map((x, i) => (
                    <tr key={x.id}>
                      <td className="num muted">{i + 1}</td>
                      <td title={`Ajouté le ${formatDateTime(x.added_at, timeZone)}`}><a href={`#/articles/${x.id}`}>{x.name}</a><span className="sub">{x.code}</span></td>
                      <td className="num">{formatMad(x.price_ttc)}{x.unit === 'kg' ? ' /kg' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>

      <div className="grid split">
        <Panel title={`Résultat par mois (ventes − achats − dépenses), ${o.monthly.year}`}>
          {yearEmpty ? <Empty>Aucun mouvement en {o.monthly.year}.</Empty> : (
            <SignedBars label={`Résultat mensuel ${o.monthly.year}`} labels={monthLabels} titles={monthTitles} values={result}
              format={formatMad} axisFormat={compactMad} positive="Excédent" negative="Déficit" />
          )}
        </Panel>
        <Panel title={`Bilan ${o.monthly.year}`}>
          <YearSummary totals={yearTotals} />
        </Panel>
      </div>

      <h2 className="section-title">Sur la période : {periodText}</h2>
      <div className="stats">
        <Stat label="Chiffre d’affaires net (TTC)" value={formatMad(s.net_ttc)} delta={variation(s.net_ttc, p.net_ttc)} />
        <Stat label="Tickets" value={s.sales_count.toLocaleString('fr-FR')} delta={variation(s.sales_count, p.sales_count)} />
        <Stat label="Panier moyen" value={formatMad(s.average_basket)} delta={variation(s.average_basket, p.average_basket)} />
        <Stat label="Achats" value={formatMad(o.period.purchases)} hint="factures datées de la période" />
        <Stat label="Dépenses" value={formatMad(o.period.expenses)} tone={o.period.expenses ? 'red' : undefined} />
        <Stat label="Marge brute" value={s.margin === null ? '—' : formatMad(s.margin)}
          hint={s.margin === null ? 'Prix d’achat manquant pour certains articles' : `TVA collectée : ${formatMad(s.net_tva)}`} />
      </div>

      <div className="grid split">
        <Panel title={hourly ? 'Ventes par heure' : 'Ventes par jour'}>
          {s.sales_count === 0 && s.refunds_count === 0 ? <Empty>Aucune vente sur la période.</Empty> : hourly ? (
            <AreaLine label="Ventes TTC par heure" seriesLabel="Ventes TTC" format={formatMad} axisFormat={compactMad}
              labels={Array.from({ length: 24 }, (_, h) => `${h}h`)}
              titles={Array.from({ length: 24 }, (_, h) => {
                const x = d.report.by_hour.find((r) => r.hour === h)
                return `${h}h – ${h + 1}h · ${plural(x?.sales_count ?? 0, 'ticket')}`
              })}
              values={Array.from({ length: 24 }, (_, h) => d.report.by_hour.find((r) => r.hour === h)?.sales_ttc ?? 0)} />
          ) : (
            <AreaLine label="Ventes TTC par jour" seriesLabel="Ventes TTC" format={formatMad} axisFormat={compactMad}
              labels={days.map((x) => formatDay(x.day).slice(0, 5))}
              titles={days.map((x) => `${formatDay(x.day)} · ${plural(x.sales_count, 'ticket')}${x.refunds_ttc ? ` · retours ${formatMad(x.refunds_ttc)}` : ''}`)}
              values={days.map((x) => x.sales_ttc)} />
          )}
        </Panel>
        <Panel title="Moyens de paiement (net)">
          <Donut label="Répartition des moyens de paiement" format={formatMad} colors={METHOD_COLORS}
            slices={d.report.by_method.map((m) => ({ key: m.method, label: METHOD_LABELS[m.method], value: m.net }))} />
        </Panel>
      </div>

      <div className="grid">
        <Panel title="Dépenses par catégorie" actions={<a href="#/depenses" className="link">Dépenses</a>}>
          <Donut label="Dépenses de la période par catégorie" format={formatMad} colors={EXPENSE_COLORS}
            slices={o.period.expenses_by_category.map((c) => ({ key: c.category, label: EXPENSE_LABELS[c.category], value: c.amount }))} />
        </Panel>
        <Panel title="Meilleurs articles" actions={<a href="#/rapports" className="link">Rapports</a>}>
          <HBars data={d.report.by_product.slice(0, 8).map((x) => ({ key: x.product_id, label: x.name, sub: formatQuantity(x.quantity, x.unit), value: x.ttc }))}
            empty="Aucun article vendu." />
        </Panel>
        {multiStore ? (
          <Panel title="Par magasin">
            <HBars data={d.report.by_store.map((x) => ({ key: x.store_id, label: x.name, value: x.sales_ttc - x.refunds_ttc, sub: plural(x.sales_count, 'ticket') }))} />
          </Panel>
        ) : (
          <Panel title="Par caissier">
            <HBars data={d.report.by_cashier.map((x) => ({ key: x.user_id, label: x.name, value: x.sales_ttc, sub: plural(x.sales_count, 'ticket') }))} empty="Aucune vente." />
          </Panel>
        )}
      </div>

      <div className="grid three">
        <Panel title="Stock bas" actions={<Badge tone={d.stock_alerts.count ? 'amber' : 'green'}>{d.stock_alerts.count}</Badge>}>
          {d.stock_alerts.items.length === 0 ? <Empty icon="check">Aucun article sous son seuil.</Empty> : (
            <ul className="list">
              {d.stock_alerts.items.slice(0, 8).map((a) => (
                <li key={`${a.product_id}-${a.store_id}`}>
                  <span className="grow"><a href={`#/articles/${a.product_id}`}>{a.name}</a><span className="sub muted small"> · {a.store_name}</span></span>
                  <Badge tone={a.stock <= 0 ? 'red' : 'amber'}>{formatQuantity(a.stock, a.unit)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Sessions ouvertes" actions={<a href="#/sessions" className="link">Toutes</a>}>
          {d.open_sessions.length === 0 ? <Empty>Aucune caisse ouverte.</Empty> : (
            <ul className="list">
              {d.open_sessions.map((x) => (
                <li key={x.id}>
                  <Icon name="register" />
                  <span className="grow"><a href={`#/sessions/${x.id}`}>{x.register_name ?? x.register_id}</a>
                    <span className="sub muted small"> · {x.opened_by_name} · depuis {formatDateTime(x.opened_at, timeZone)}</span></span>
                  <span className="num">{formatMad(x.expected.cash)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="À vérifier" actions={<Badge tone={warnings ? 'amber' : 'green'}>{warnings}</Badge>}>
          <ul className="list">
            <Warning n={d.warnings.price} label="Ventes à un prix différent du catalogue" href="#/ventes" />
            <Warning n={d.warnings.approval} label="Autorisations par un non-responsable" href="#/ventes" />
            <Warning n={d.warnings.session_closed} label="Opérations reçues après la clôture" href="#/ventes" />
            <Warning n={d.warnings.expected_mismatch} label="Clôtures aux attendus différents" href="#/sessions" />
            <Warning n={d.warnings.review ?? 0} label="Opérations à vérifier" href="#/a-verifier" />
            <Warning n={d.warnings.out_of_stock ?? 0} label="Ventes hors stock à régulariser" href="#/stock" />
            <Warning n={d.warnings.receptions_open ?? 0} label="Arrivages saisis à la caisse à rattacher" href="#/achats" />
            <Warning n={d.warnings.reserved_sold ?? 0} label="Pièces réservées en ligne vendues au comptoir" href="#/ventes" />
            {(d.warnings.permission_requests ?? 0) > 0 && (
              <Warning n={d.warnings.permission_requests ?? 0} label="Droits demandés depuis la caisse" href="#/permissions" />
            )}
            {d.breakline_check && <CheckLine check={d.breakline_check} timeZone={timeZone} />}
          </ul>
        </Panel>
      </div>

      {d.customers_due.top.length > 0 && (
        <Panel title={`Clients qui doivent de l’argent (${d.customers_due.count})`} actions={<a href="#/clients" className="link">Clients</a>}>
          <ul className="list">
            {d.customers_due.top.map((c) => (
              <li key={c.id}>
                <Icon name="user" />
                <span className="grow"><a href={`#/clients/${c.id}`}>{c.name}</a>{c.phone && <span className="sub muted small"> · {c.phone}</span>}</span>
                <strong className="num">{formatMad(c.balance)}</strong>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      </details>
    </>
  )
}

/** Grande carte : icône, mot simple et sa bulle « ? », le chiffre, la comparaison en mots, la petite courbe. */
function HeroCard({ icon, family, label, term, value, trend: t, before, compared, spark, missing }: {
  icon: IconName; family: Family; label: string; term: TermKey; value: string; trend: Trend | null; before: string; compared: string
  spark?: number[]; missing?: boolean
}) {
  return (
    <div className={`hero-card fam-${family}`}>
      <span className="hero-head"><span className="tile-icon"><Icon name={icon} size={22} /></span>{label}<Explain term={term} /></span>
      <strong className="hero-value">{value}</strong>
      <span className="hero-foot">
        {missing ? <span className="trend same" title="Ajoutez les prix d’achat dans les fiches articles"><Icon name="alert" size={14} />Prix d’achat ?</span>
          : t && <span className={`trend ${t.tone}`} title={`${compared[0].toUpperCase()}${compared.slice(1)} : ${before}`}>
            <Icon name={t.tone === 'up' ? 'arrowUp' : t.tone === 'down' ? 'arrowDown' : t.tone === 'new' ? 'plus' : 'equal'} size={14} />{t.text}
          </span>}
        {t && !missing && <span className="trend-vs">vs {compared}</span>}
        {spark && <Sparkline values={spark} color={`var(--fam)`} label={`Évolution : ${label}`} />}
      </span>
    </div>
  )
}

/** À faire : seulement ce qui attend, en pastilles ; rien en attente = une seule pastille verte. */
function ToDo({ d, warnings }: { d: Dashboard; warnings: number }) {
  const items: { icon: IconName; n: number; label: string; href: string; tone: 'red' | 'amber' }[] = [
    { icon: 'box', n: d.stock_alerts.items.filter((a) => a.stock <= 0).length, label: 'en rupture', href: '#/stock', tone: 'red' },
    { icon: 'box', n: d.stock_alerts.items.filter((a) => a.stock > 0).length, label: 'stock bas', href: '#/stock', tone: 'amber' },
    { icon: 'alert', n: warnings, label: 'à vérifier', href: '#/a-verifier', tone: 'amber' },
    { icon: 'wallet', n: d.customers_due.count, label: d.customers_due.count > 1 ? 'clients doivent' : 'client doit', href: '#/clients', tone: 'amber' },
  ]
  const shown = items.filter((i) => i.n > 0)
  const open = d.open_sessions.length
  return (
    <div className="todo" aria-label="À faire">
      {shown.length === 0
        ? <span className="todo-chip ok"><Icon name="check" size={16} />Tout est en ordre</span>
        : shown.map((i) => (
          <a key={i.label} className={`todo-chip ${i.tone}`} href={i.href}><Icon name={i.icon} size={16} /><b>{i.n}</b>{i.label}</a>
        ))}
      {open > 0 && <a className="todo-chip info" href="#/sessions"><Icon name="register" size={16} /><b>{open}</b>{open > 1 ? 'caisses ouvertes' : 'caisse ouverte'}</a>}
    </div>
  )
}

const METHOD_ICONS: Record<string, IconName> = { cash: 'coins', card: 'wallet', mobile: 'register', qr: 'scan', credit: 'user' }

/** Moyens de paiement : une grande icône et une barre par moyen, la part en gros. */
function PayIcons({ methods }: { methods: Dashboard['report']['by_method'] }) {
  const rows = methods.filter((m) => m.net > 0)
  const total = rows.reduce((n, m) => n + m.net, 0)
  if (!total) return <Empty icon="wallet">Pas encore de paiement.</Empty>
  return (
    <ul className="pay-icons">
      {rows.sort((a, b) => b.net - a.net).map((m) => {
        const share = Math.round((m.net / total) * 100)
        return (
          <li key={m.method} style={{ '--c': METHOD_COLORS[m.method] } as React.CSSProperties}>
            <span className="pay-icon"><Icon name={METHOD_ICONS[m.method] ?? 'wallet'} size={22} /></span>
            <span className="pay-text"><span>{METHOD_LABELS[m.method]}</span><small>{formatMad(m.net)}</small></span>
            <span className="pay-bar"><span style={{ width: `${share}%` }} /></span>
            <strong>{share} %</strong>
          </li>
        )
      })}
    </ul>
  )
}

function Thumb({ src }: { src?: string }) {
  return <span className="thumb" aria-hidden="true">{src ? <img src={src} alt="" loading="lazy" /> : <Icon name="image" size={18} />}</span>
}

function TopProducts({ d }: { d: Dashboard }) {
  const rows = d.report.by_product.slice(0, 6)
  if (!rows.length) return <Empty icon="cart">Pas encore de vente.</Empty>
  const max = Math.max(1, ...rows.map((r) => r.ttc))
  return (
    <ol className="top-products">
      {rows.map((r, i) => (
        <li key={r.product_id}>
          <span className="rank">{i + 1}</span>
          <Thumb src={d.images?.[r.product_id]} />
          <span className="top-text">
            <a href={`#/articles/${r.product_id}`}>{r.name}</a>
            <span className="top-bar"><span style={{ width: `${(r.ttc / max) * 100}%` }} /></span>
          </span>
          <span className="top-num"><strong>{formatMad(r.ttc)}</strong><small>{formatQuantity(r.quantity, r.unit)}</small></span>
        </li>
      ))}
    </ol>
  )
}

function LowStock({ d }: { d: Dashboard }) {
  const rows = d.stock_alerts.items.slice(0, 6)
  if (!rows.length) return <Empty icon="check">Tout est en stock.</Empty>
  return (
    <ul className="low-stock">
      {rows.map((a) => (
        <li key={`${a.product_id}-${a.store_id}`}>
          <Thumb src={d.images?.[a.product_id]} />
          <a className="grow" href={`#/articles/${a.product_id}`}>{a.name}</a>
          <span className={`left ${a.stock <= 0 ? 'out' : 'low'}`}>{a.stock <= 0 ? 'Plus rien' : `${formatQuantity(a.stock, a.unit)} restant${a.stock > 1 ? 's' : ''}`}</span>
        </li>
      ))}
    </ul>
  )
}

/** Bilan de l'année en trois pastilles et le reste en poche, avant le graphique mois par mois. */
function YearBalance({ totals }: { totals: { sales: number; purchases: number; expenses: number } }) {
  const result = totals.sales - totals.purchases - totals.expenses
  return (
    <div className="year-balance">
      <span><i className="swatch" style={{ background: SERIES.sales.color }} />Ventes <b>{formatMad(totals.sales)}</b></span>
      <span><i className="swatch" style={{ background: SERIES.purchases.color }} />Achats <b>{formatMad(totals.purchases)}</b></span>
      <span><i className="swatch" style={{ background: SERIES.expenses.color }} />Dépenses <b>{formatMad(totals.expenses)}</b></span>
      <span className={`year-result ${result >= 0 ? 'up' : 'down'}`}><Icon name="wallet" size={16} />Reste <b>{formatMad(result)}</b><Explain term="resultat" /></span>
    </div>
  )
}

function YearSummary({ totals }: { totals: { sales: number; purchases: number; expenses: number } }) {
  const result = totals.sales - totals.purchases - totals.expenses
  const row = (label: ReactNode, value: number, color?: string) => (
    <li>
      {color ? <i className="swatch" style={{ background: color }} /> : <Icon name="chart" size={14} />}
      <span className="grow">{label}</span><strong className="num">{formatMad(value)}</strong>
    </li>
  )
  return (
    <>
      <ul className="list">
        {row('Ventes nettes', totals.sales, SERIES.sales.color)}
        {row('Achats', totals.purchases, SERIES.purchases.color)}
        {row('Dépenses', totals.expenses, SERIES.expenses.color)}
        {row(<strong>Résultat</strong>, result)}
      </ul>
      <p className="muted small panel-body">Résultat indicatif : ventes TTC moins achats facturés et dépenses saisies. Les achats sont déduits en entier, même si la marchandise n’est pas encore vendue.</p>
    </>
  )
}

function Warning({ n, label, href }: { n: number; label: string; href: string }) {
  return (
    <li>
      <Icon name={n ? 'alert' : 'check'} />
      <span className="grow">{n ? <a href={href}>{label}</a> : <span className="muted">{label}</span>}</span>
      <Badge tone={n ? 'amber' : 'neutral'}>{n}</Badge>
    </li>
  )
}

/** Contrôle de concordance POS ↔ BreakLine de la nuit (contrat 0.14) : écarts trouvés et corrigés. */
function CheckLine({ check, timeZone }: { check: BreaklineCheck; timeZone: string }) {
  const found = (check.stock_mismatches ?? 0) + (check.price_gaps ?? 0) + (check.missing_remotely ?? 0)
  const label = !check.ok
    ? `Contrôle BreakLine en échec (${formatDateTime(check.at, timeZone)}) : ${check.error}`
    : found
      ? `Contrôle BreakLine du ${formatDateTime(check.at, timeZone)} : ${found} écart(s), ${check.requeued ?? 0} article(s) renvoyé(s) pour correction`
      : `Contrôle BreakLine du ${formatDateTime(check.at, timeZone)} : tout concorde`
  return (
    <li>
      <Icon name={!check.ok || found ? 'alert' : 'check'} />
      <span className="grow"><a href="#/reglages">{label}</a></span>
      <Badge tone={!check.ok ? 'red' : found ? 'amber' : 'green'}>{check.ok ? found : '!'}</Badge>
    </li>
  )
}
