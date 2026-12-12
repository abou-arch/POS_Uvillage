// Recherche rapide (Ctrl+K ou bouton « Rechercher ») : une page, un article (nom, code, code-barres scanné), un ticket,
// un client ou un fournisseur, sans passer par le menu. Flèches pour choisir, Entrée pour ouvrir, Échap pour fermer.
import { useEffect, useRef, useState } from 'react'
import { api, qs } from '../api/client'
import type { Customer, Product, SaleList, Supplier } from '../api/types'
import { formatDateTime, formatMad } from '../lib/format'
import { go, useApp, useDebounced } from '../lib/hooks'
import { matchPages, MIN_QUERY, moveIndex } from '../lib/quickSearch'
import { Icon, type IconName } from './ui'

export interface SearchPage { path: string; label: string; icon: IconName }
interface Hit { key: string; group: string; icon: IconName; title: string; sub?: string; href: string; image?: string | null }

const PER_GROUP = 5
const TICKET_DAYS = 399 // le serveur limite une recherche de ventes à 400 jours

export function QuickSearch({ pages, allowed, onClose }: { pages: SearchPage[]; allowed: (path: string) => boolean; onClose: () => void }) {
  const { storeId, timeZone } = useApp()
  const ref = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const [found, setFound] = useState<{ q: string; hits: Hit[] } | null>(null)
  const q = useDebounced(text.trim(), 200)

  useEffect(() => { ref.current?.showModal() }, [])

  useEffect(() => {
    if (q.length < MIN_QUERY) return
    let alive = true
    const like = encodeURIComponent(q)
    const asks: Promise<Hit[]>[] = []
    if (allowed('articles')) {
      asks.push(api.get<Product[]>(`/admin/products?search=${like}&status=all`).then((rows) => {
        // Code-barres scanné ou code exact : en premier.
        const exact = rows.filter((p) => p.barcode === q || p.code.toLowerCase() === q.toLowerCase())
        return [...exact, ...rows.filter((p) => !exact.includes(p))].slice(0, PER_GROUP).map((p) => ({
          key: `p${p.id}`, group: 'Articles', icon: 'tag' as const, title: p.name, image: p.image_url,
          sub: `${p.code} · ${formatMad(p.price_ttc)}${p.unit === 'kg' ? ' le kg' : ''}${p.active ? '' : ' · inactif'}`, href: `/articles/${p.id}`,
        }))
      }))
    }
    if (allowed('ventes')) {
      const from = new Date(Date.now() - TICKET_DAYS * 86_400_000).toISOString()
      asks.push(api.get<SaleList>(`/admin/sales${qs({ search: q, from, limit: PER_GROUP, store_id: storeId })}`).then((list) => list.rows.map((s) => ({
        key: `s${s.id}`, group: 'Tickets', icon: 'receipt' as const, title: `Ticket ${s.number}`, href: `/ventes/${s.id}`,
        sub: [formatDateTime(s.created_at, timeZone), formatMad(s.total_ttc), s.customer_name, s.status === 'cancelled' ? 'annulé' : null].filter(Boolean).join(' · '),
      }))))
    }
    if (allowed('clients')) {
      asks.push(api.get<Customer[]>(`/admin/customers?search=${like}`).then((rows) => rows.slice(0, PER_GROUP).map((c) => ({
        key: `c${c.id}`, group: 'Clients', icon: 'users' as const, title: c.name, href: `/clients/${c.id}`,
        sub: [c.phone, c.balance > 0 ? `doit ${formatMad(c.balance)}` : null].filter(Boolean).join(' · ') || undefined,
      }))))
    }
    if (allowed('fournisseurs')) {
      asks.push(api.get<Supplier[]>(`/admin/suppliers?search=${like}`).then((rows) => rows.slice(0, PER_GROUP).map((s) => ({
        key: `f${s.id}`, group: 'Fournisseurs', icon: 'truck' as const, title: s.name, href: `/fournisseurs/${s.id}`,
        sub: [s.phone, s.due > 0 ? `à payer ${formatMad(s.due)}` : null].filter(Boolean).join(' · ') || undefined,
      }))))
    }
    // Une partie refusée ou en erreur n'empêche pas les autres de s'afficher.
    void Promise.allSettled(asks).then((results) => {
      if (!alive) return
      setFound({ q, hits: results.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])) })
      setActive(0)
    })
    return () => { alive = false }
  }, [q, storeId, timeZone, allowed])

  const pageHits: Hit[] = matchPages(pages, text).map((p) => ({ key: `m${p.path}`, group: 'Pages', icon: p.icon, title: p.label, href: `/${p.path}` }))
  const searching = text.trim().length >= MIN_QUERY && found?.q !== text.trim()
  const hits = [...pageHits, ...(found && found.q === text.trim() ? found.hits : [])]
  const current = hits[Math.min(active, hits.length - 1)]

  function open(hit: Hit | undefined) {
    if (!hit) return
    go(hit.href)
    onClose()
  }
  useEffect(() => {
    document.getElementById(`qs-${current?.key}`)?.scrollIntoView({ block: 'nearest' })
  }, [current?.key])

  return (
    <dialog ref={ref} className="quick-search" aria-label="Recherche rapide" onCancel={(e) => { e.preventDefault(); onClose() }}
      onClick={(e) => { if (e.target === ref.current) onClose() }}>
      <div className="qs-field">
        <Icon name="search" />
        <input value={text} autoFocus placeholder="Article, code-barres, ticket, client, fournisseur ou page" aria-label="Rechercher"
          role="combobox" aria-expanded={hits.length > 0} aria-controls="qs-list" aria-activedescendant={current ? `qs-${current.key}` : undefined}
          onChange={(e) => { setText(e.target.value); setActive(0) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => moveIndex(Math.min(i, hits.length - 1), e.key === 'ArrowDown' ? 1 : -1, hits.length)) }
            if (e.key === 'Enter') { e.preventDefault(); open(current) }
          }} />
        <kbd>Échap</kbd>
      </div>
      <ul id="qs-list" role="listbox" className="qs-list">
        {hits.map((h, i) => (
          <li key={h.key} role="presentation">
            {(i === 0 || hits[i - 1].group !== h.group) && <span className="qs-group">{h.group}</span>}
            <a id={`qs-${h.key}`} role="option" aria-selected={h === current} href={`#${h.href}`} className={h === current ? 'on' : undefined}
              onMouseMove={() => { if (h !== current) setActive(i) }} onClick={(e) => { e.preventDefault(); open(h) }}>
              <span className="qs-icon" aria-hidden="true">{h.image ? <img src={h.image} alt="" /> : <Icon name={h.icon} size={16} />}</span>
              <span className="qs-text"><strong>{h.title}</strong>{h.sub && <small>{h.sub}</small>}</span>
              {h === current && <Icon name="arrowRight" size={16} />}
            </a>
          </li>
        ))}
      </ul>
      {searching && <p className="qs-state">Recherche…</p>}
      {!searching && text.trim().length >= MIN_QUERY && hits.length === 0 && <p className="qs-state">Rien trouvé pour « {text.trim()} ».</p>}
      {text.trim().length < MIN_QUERY && hits.length === 0 && (
        <p className="qs-state">Tapez un nom d’article ou scannez son code-barres, un numéro de ticket, un client, un fournisseur ou le nom d’une page.</p>
      )}
    </dialog>
  )
}
