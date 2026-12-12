// Coquille du back-office : connexion, menu, magasin et période choisis, pages.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, hasToken, qs, setToken, setUnauthorizedHandler } from './api/client'
import type { Counters, Me } from './api/types'
import { ROLE_LABELS } from './api/types'
import { Login } from './components/Login'
import { ClockBanner } from './components/ClockBanner'
import { OverdueBanner } from './components/OverdueBanner'
import { QuickSearch } from './components/QuickSearch'
import { Button, ErrorBox, Icon, Loading, type IconName } from './components/ui'
import { AppContext, type AppState, NEW_LINK, useRoute } from './lib/hooks'
import { presetPeriod, type Period } from './lib/period'
import { BreaklinePage } from './pages/BreaklinePage'
import { CategoriesPage } from './pages/CategoriesPage'
import { CustomerPage, CustomersPage } from './pages/CustomersPage'
import { DashboardPage } from './pages/DashboardPage'
import { ExpensesPage } from './pages/ExpensesPage'
import { ProductPage, ProductsPage } from './pages/ProductsPage'
import { ProductSalesPage } from './pages/ProductSalesPage'
import { InventoriesPage, InventorySheetPage } from './pages/InventoryPage'
import { PurchasePage, PurchasesPage } from './pages/PurchasesPage'
import { RefundsPage } from './pages/RefundsPage'
import { ReportsPage } from './pages/ReportsPage'
import { ReviewPage } from './pages/ReviewPage'
import { SalePage, SalesPage } from './pages/SalesPage'
import { SessionPage, SessionsPage } from './pages/SessionsPage'
import { SettingsPage } from './pages/SettingsPage'
import { StockPage } from './pages/StockPage'
import { StoresPage } from './pages/StoresPage'
import { PermissionsPage } from './pages/PermissionsPage'
import { pageAllowed, PAGE_RIGHTS } from './lib/permissions'
import { badgeText, navBadges } from './lib/navCounters'
import { SupplierPage, SuppliersPage } from './pages/SuppliersPage'
import { ChangePasswordForm, UsersPage } from './pages/UsersPage'

interface NavItem { path: string; label: string; icon: IconName }
const NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Pilotage', items: [
    { path: 'tableau-de-bord', label: 'Tableau de bord', icon: 'dashboard' },
    { path: 'rapports', label: 'Rapports', icon: 'chart' },
    { path: 'ventes-par-article', label: 'Ventes par article', icon: 'cart' },
    { path: 'breakline', label: 'Apport de BreakLine', icon: 'merge' },
    { path: 'a-verifier', label: 'À vérifier', icon: 'alert' },
  ] },
  { group: 'Ventes', items: [
    { path: 'ventes', label: 'Ventes', icon: 'receipt' },
    { path: 'retours', label: 'Retours', icon: 'undo' },
    { path: 'sessions', label: 'Sessions de caisse', icon: 'register' },
  ] },
  { group: 'Catalogue', items: [
    { path: 'articles', label: 'Articles', icon: 'tag' },
    { path: 'categories', label: 'Catégories et marques', icon: 'layers' },
    { path: 'stock', label: 'Stock', icon: 'box' },
    { path: 'inventaires', label: 'Inventaires', icon: 'clipboard' },
  ] },
  { group: 'Achats', items: [
    { path: 'fournisseurs', label: 'Fournisseurs', icon: 'truck' },
    { path: 'achats', label: 'Factures d’achat', icon: 'invoice' },
    { path: 'depenses', label: 'Dépenses', icon: 'minus' },
  ] },
  { group: 'Clients', items: [{ path: 'clients', label: 'Clients', icon: 'users' }] },
  { group: 'Administration', items: [
    { path: 'utilisateurs', label: 'Utilisateurs', icon: 'user' },
    { path: 'magasins', label: 'Magasins et caisses', icon: 'store' },
    { path: 'permissions', label: 'Permissions', icon: 'lock' },
    { path: 'reglages', label: 'Réglages', icon: 'settings' },
  ] },
]

export default function App() {
  const [logged, setLogged] = useState(hasToken())
  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => {})
    setToken(null)
    setLogged(false)
    window.location.hash = ''
  }, [])
  useEffect(() => {
    setUnauthorizedHandler(() => { setToken(null); setLogged(false) })
    return () => setUnauthorizedHandler(null)
  }, [])
  if (!logged) return <Login onLogged={() => setLogged(true)} />
  return <Session onLogout={logout} />
}

function Session({ onLogout }: { onLogout: () => void }) {
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState<unknown>(null)
  const reloadMe = useCallback(async () => {
    try {
      setMe(await api.get<Me>('/admin/me'))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    let alive = true
    api.get<Me>('/admin/me').then((m) => { if (alive) setMe(m) }, (e) => { if (alive) setError(e) })
    return () => { alive = false }
  }, [])
  if (error && !me) return <main className="center-screen"><ErrorBox error={error} onRetry={reloadMe} /><Button onClick={onLogout}>Se déconnecter</Button></main>
  if (!me) return <main className="center-screen"><Loading /></main>
  return <Shell me={me} reloadMe={reloadMe} onLogout={onLogout} />
}

const STORE_KEY = 'back-office-store'
const COUNTERS_MS = 60_000

/** Compteurs du menu (0.28) : relus à chaque changement de page ou de magasin, et chaque minute. Serveur plus ancien : rien. */
function useCounters(storeId: string, section: string): Counters | null {
  const [counters, setCounters] = useState<Counters | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => api.get<Counters>(`/admin/counters${qs({ store_id: storeId })}`).then((c) => { if (alive) setCounters(c) }, () => {})
    void load()
    const t = setInterval(load, COUNTERS_MS)
    return () => { alive = false; clearInterval(t) }
  }, [storeId, section])
  return counters
}

function Shell({ me, reloadMe, onLogout }: { me: Me; reloadMe: () => Promise<void>; onLogout: () => void }) {
  const timeZone = me.settings.timezone
  const [storeId, setStoreIdState] = useState(() => {
    try {
      const saved = localStorage.getItem(STORE_KEY) ?? ''
      return me.stores.some((s) => s.id === saved) ? saved : ''
    } catch { return '' }
  })
  const setStoreId = (id: string) => {
    setStoreIdState(id)
    try { localStorage.setItem(STORE_KEY, id) } catch { /* préférence non gardée */ }
  }
  const [period, setPeriod] = useState<Period>(() => presetPeriod('today', new Date(), timeZone))
  const [toast, setToast] = useState<{ message: string; tone: 'ok' | 'error'; id: number } | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const notify = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => setToast({ message, tone, id: Date.now() }), [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(t)
  }, [toast])

  const isAdmin = me.user.role === 'admin'
  const route = useRoute()
  const state: AppState = useMemo(() => ({ me, storeId, setStoreId, period, setPeriod, timeZone, isAdmin, reloadMe, notify }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me, storeId, period, timeZone, isAdmin, reloadMe, notify])
  // Pages ouvertes selon les permissions (0.18) ; sans permissions, selon le rôle comme avant.
  const allowed = useCallback((path: string) => pageAllowed(me.permissions, me.user.role, path), [me])
  const [searching, setSearching] = useState(false)
  // Ctrl+K (Cmd+K sur Mac) : recherche rapide, depuis n'importe quelle page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearching(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const home = NAV.flatMap((g) => g.items).find((i) => allowed(i.path))?.path ?? 'articles'
  const section = route[0] ?? home
  const badges = navBadges(useCounters(storeId, section))
  const waiting = Object.entries(badges).some(([path]) => allowed(path)) // menu replié (petit écran) : un point sur le bouton

  return (
    <AppContext.Provider value={state}>
      <div className={`shell${menuOpen ? ' menu-open' : ''}`}>
        <aside className="sidebar">
          <div className="brand"><span className="logo"><Icon name="chart" size={18} /></span><span>Gestion</span></div>
          <nav aria-label="Menu">
            {NAV.map((g) => {
              const items = g.items.filter((i) => allowed(i.path))
              if (!items.length) return null
              return (
                <div key={g.group} className="nav-group">
                  <span className="nav-title">{g.group}</span>
                  {items.map((i) => (
                    <a key={i.path} href={`#/${i.path}`} className={section === i.path ? 'active' : undefined} onClick={() => setMenuOpen(false)}
                      aria-current={section === i.path ? 'page' : undefined}>
                      <Icon name={i.icon} />{i.label}
                      {badges[i.path] && <span className={`nav-count ${badges[i.path].tone}`} title={badges[i.path].title}
                        aria-label={badges[i.path].title}>{badgeText(badges[i.path].n)}</span>}
                    </a>
                  ))}
                </div>
              )
            })}
          </nav>
        </aside>
        <div className="scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />
        <div className="main">
          <header className="topbar">
            <button type="button" className="menu-btn" aria-label="Menu" onClick={() => setMenuOpen((o) => !o)}><Icon name="menu" />{waiting && <span className="menu-dot" aria-hidden="true" />}</button>
            <label className="store-select">
              <Icon name="store" size={16} />
              <select value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="Magasin">
                {me.stores.length > 1 && <option value="">Tous les magasins</option>}
                {me.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <button type="button" className="quick-search-btn" onClick={() => setSearching(true)} title="Recherche rapide (Ctrl+K)">
              <Icon name="search" size={16} /><span>Rechercher</span><kbd>Ctrl K</kbd>
            </button>
            <div className="spacer" />
            <button type="button" className="who who-button" title="Changer mon mot de passe" onClick={() => setPasswordOpen(true)}>
              <span className="avatar" aria-hidden="true">{me.user.name.slice(0, 1).toUpperCase()}</span>
              <span className="who-text"><strong>{me.user.name}</strong><small className="muted">{ROLE_LABELS[me.user.role]}</small></span>
            </button>
            <Button icon="logout" variant="ghost" small title="Se déconnecter" onClick={onLogout} />
          </header>
          <main className="content"><ClockBanner /><OverdueBanner />{allowed(section) || !PAGE_RIGHTS[section] ? page([section, ...route.slice(1)]) : <Forbidden />}</main>
        </div>
      </div>
      {searching && <QuickSearch pages={NAV.flatMap((g) => g.items).filter((i) => allowed(i.path))} allowed={allowed} onClose={() => setSearching(false)} />}
      {passwordOpen && <ChangePasswordForm onClose={() => setPasswordOpen(false)} />}
      {toast && <div key={toast.id} className={`toast ${toast.tone}`} role="status"><Icon name={toast.tone === 'ok' ? 'check' : 'alert'} />{toast.message}</div>}
    </AppContext.Provider>
  )
}

function page([section = 'tableau-de-bord', id]: string[]): ReactNode {
  switch (section) {
    case 'tableau-de-bord': return <DashboardPage />
    case 'rapports': return <ReportsPage />
    case 'breakline': return <BreaklinePage />
    case 'a-verifier': return <ReviewPage />
    case 'ventes-par-article': return <ProductSalesPage />
    case 'ventes': return id ? <SalePage id={id} /> : <SalesPage />
    case 'retours': return <RefundsPage />
    case 'sessions': return id ? <SessionPage id={id} /> : <SessionsPage />
    case 'articles': return id && id !== NEW_LINK ? <ProductPage id={id} /> : <ProductsPage />
    case 'categories': return <CategoriesPage />
    case 'stock': return <StockPage />
    case 'inventaires': return id ? <InventorySheetPage id={id} /> : <InventoriesPage />
    case 'clients': return id ? <CustomerPage id={id} /> : <CustomersPage />
    case 'fournisseurs': return id ? <SupplierPage id={id} /> : <SuppliersPage />
    case 'achats': return id && id !== NEW_LINK ? <PurchasePage id={id} /> : <PurchasesPage />
    case 'depenses': return <ExpensesPage />
    case 'utilisateurs': return <UsersPage /> // responsable : ses caissiers, pour les codes de mot de passe oublié
    case 'magasins': return <StoresPage />
    case 'permissions': return <PermissionsPage />
    case 'reglages': return <SettingsPage />
    default: return <div className="empty"><Icon name="info" />Page introuvable. <a href="#/tableau-de-bord">Tableau de bord</a></div>
  }
}

const Forbidden = () => <div className="empty"><Icon name="lock" />Cette page ne vous est pas ouverte : demandez l’accès à l’administrateur.</div>
