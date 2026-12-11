// Permissions (administrateur, contrat 0.18) : ce que chaque rôle peut faire, et les exceptions d'une personne, pour
// tous ses magasins ou pour un seul. L'administrateur donne les droits ; caissiers et responsables font ensuite seuls.
import { useMemo, useState, type ReactNode } from 'react'
import { api, ApiError } from '../api/client'
import {
  ROLE_LABELS, type AdminUser, type Grant, type PermissionCatalog, type PermissionInfo, type PermissionLevel, type PermissionRequest,
  type RoleInfo, type UserPermissions,
} from '../api/types'
import { Badge, Button, Empty, ErrorBox, Icon, Loading, PageHeader, Panel } from '../components/ui'
import { formatDateTime } from '../lib/format'
import { useApp, useLoad } from '../lib/hooks'
import { LEVEL_LABELS, LEVELS, mergeExceptions, roleChanges } from '../lib/permissions'

const LIMIT_LABELS: Record<string, (n: number) => string> = {
  max_percent: (n) => `${n} % au plus`,
  max_quantity: (n) => `${n} au plus`,
  max_amount: (n) => `${(n / 100).toFixed(2).replace('.', ',')} DH au plus`,
}
const limitsText = (g: Grant | undefined) =>
  Object.entries(g?.limits ?? {}).map(([k, n]) => LIMIT_LABELS[k]?.(n as number) ?? '').filter(Boolean).join(', ')

const tone = (level: PermissionLevel | undefined) =>
  level === 'allow' ? 'green' : level === 'allow_review' ? 'blue' : level === 'approval' ? 'amber' : 'neutral'

/** Codes délégables groupés par domaine, dans l'ordre du catalogue. */
function byDomain(catalog: PermissionCatalog): [string, PermissionInfo[]][] {
  const groups = new Map<string, PermissionInfo[]>()
  for (const p of catalog.permissions.filter((x) => x.delegable)) groups.set(p.domain, [...(groups.get(p.domain) ?? []), p])
  return [...groups.entries()]
}

export function PermissionsPage() {
  const [tab, setTab] = useState<'roles' | 'people'>('people')
  const [version, setVersion] = useState(0) // une demande acceptée change les droits affichés « Par personne »
  const catalog = useLoad(() => api.get<PermissionCatalog>('/admin/permissions/catalog'), 'permission-catalog')
  return (
    <>
      <PageHeader title="Permissions" subtitle="Donnez les droits une fois : caissiers et responsables font ensuite seuls, à la caisse et au back-office." />
      <p className="notice"><Icon name="info" />
        « Avec l’accord d’un responsable » : la caisse demande le PIN d’un responsable. « Permis, à vérifier » : permis, l’opération
        sera listée pour contrôle. Les caisses reçoivent les changements à leur synchronisation suivante, sans reconnexion :
        la personne voit un bandeau « nouveau droit » qui lui dit où le trouver, et le bouton apparaît (cadenas : PIN d’un responsable).
      </p>
      <div className="row" style={{ display: 'flex', gap: 'var(--sp-2)', marginBottom: 'var(--sp-3)' }}>
        <Button variant={tab === 'people' ? 'primary' : 'default'} icon="user" onClick={() => setTab('people')}>Par personne</Button>
        <Button variant={tab === 'roles' ? 'primary' : 'default'} icon="users" onClick={() => setTab('roles')}>Par rôle</Button>
      </div>
      <RequestsPanel onDecided={() => setVersion((v) => v + 1)} />
      {catalog.error ? <ErrorBox error={catalog.error} onRetry={catalog.reload} /> : null}
      {!catalog.data ? catalog.loading && <Loading /> : tab === 'roles' ? <RolesTab catalog={catalog.data} /> : <PeopleTab key={version} catalog={catalog.data} />}
    </>
  )
}

function RolesTab({ catalog }: { catalog: PermissionCatalog }) {
  const { notify, reloadMe } = useApp()
  const roles = useLoad(() => api.get<RoleInfo[]>('/admin/roles'), 'roles')
  const [roleId, setRoleId] = useState('cashier')
  const [edited, setEdited] = useState<Record<string, PermissionLevel>>({})
  const [busy, setBusy] = useState(false)
  const role = roles.data?.find((r) => r.id === roleId)
  const changes = role ? roleChanges(role.permissions, edited) : {}
  const count = Object.keys(changes).length

  async function save() {
    setBusy(true)
    try {
      await api.put(`/admin/roles/${roleId}/permissions`, { permissions: changes })
      notify(`Rôle ${role?.name ?? roleId} enregistré.`)
      setEdited({})
      roles.reload()
      void reloadMe()
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Enregistrement impossible.', 'error')
    } finally {
      setBusy(false)
    }
  }

  if (roles.error) return <ErrorBox error={roles.error} onRetry={roles.reload} />
  if (!roles.data) return <Loading />
  return (
    <Panel title="Droits d’un rôle" actions={<>
      <select value={roleId} onChange={(e) => { setRoleId(e.target.value); setEdited({}) }} aria-label="Rôle">
        {roles.data.filter((r) => r.id !== 'admin').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
      <Button variant="primary" icon="check" busy={busy} disabled={count === 0} onClick={() => void save()}>
        {count ? `Enregistrer (${count})` : 'Enregistrer'}
      </Button>
    </>}>
      <p className="muted small panel-body">Ce rôle s’applique à tous ceux qui l’ont, sauf exception par personne. L’administrateur a toujours tout ;
        les utilisateurs, les permissions et la remise à zéro restent réservés à l’administrateur.</p>
      {role && <PermissionTable catalog={catalog} render={(p) => {
        const level = edited[p.code] ?? role.permissions[p.code]?.level ?? 'deny'
        return (
          <td>
            <select value={level} aria-label={p.label} onChange={(e) => setEdited((x) => ({ ...x, [p.code]: e.target.value as PermissionLevel }))}>
              {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_LABELS[l]}</option>)}
            </select>
            {limitsText(role.permissions[p.code]) && <span className="muted small"> · {limitsText(role.permissions[p.code])}</span>}
          </td>
        )
      }} head={<th>Niveau</th>} />}
    </Panel>
  )
}

function PeopleTab({ catalog }: { catalog: PermissionCatalog }) {
  const { me, notify } = useApp()
  const users = useLoad(() => api.get<AdminUser[]>('/admin/users'), 'users')
  const people = useMemo(() => (users.data ?? []).filter((u) => !u.pending && u.active && u.role !== 'admin'), [users.data])
  const [userId, setUserId] = useState('')
  const user = people.find((u) => u.id === userId) ?? people[0]
  const [scope, setScope] = useState('') // '' : tous ses magasins
  const [choices, setChoices] = useState<Record<string, PermissionLevel | ''>>({})
  const [busy, setBusy] = useState(false)
  const detail = useLoad(() => (user ? api.get<UserPermissions>(`/admin/users/${user.id}/permissions`) : Promise.resolve(null)), `user-perms-${user?.id ?? ''}`)
  const roles = useLoad(() => api.get<RoleInfo[]>('/admin/roles'), 'roles')
  const storeName = (id: string) => me.stores.find((s) => s.id === id)?.name ?? id
  const storeId = scope || null
  const rolePerms = roles.data?.find((r) => r.id === detail.data?.role_id)?.permissions ?? {}
  const exceptionOf = (code: string) => detail.data?.exceptions.find((e) => e.code === code && e.store_id === storeId)
  const changed = Object.entries(choices).filter(([code, v]) => (exceptionOf(code)?.level ?? '') !== v).length

  async function save() {
    if (!user || !detail.data) return
    setBusy(true)
    try {
      await api.put(`/admin/users/${user.id}/permissions`, { exceptions: mergeExceptions(detail.data.exceptions, storeId, choices) })
      notify(`Droits de ${user.name} enregistrés : la caisse les reçoit à sa prochaine synchronisation et le lui annonce.`)
      setChoices({})
      detail.reload()
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Enregistrement impossible.', 'error')
    } finally {
      setBusy(false)
    }
  }

  if (users.error) return <ErrorBox error={users.error} onRetry={users.reload} />
  if (!users.data) return <Loading />
  if (!user) return <Empty>Aucun caissier ni responsable actif.</Empty>
  // Ce qui s'applique : le choix de cette portée (ou son exception), puis l'exception de tous ses magasins, puis le rôle.
  const effective = (code: string): PermissionLevel => {
    const here = code in choices ? choices[code] : exceptionOf(code)?.level ?? ''
    const general = storeId ? detail.data?.exceptions.find((e) => e.code === code && e.store_id === null)?.level : undefined
    return here || general || rolePerms[code]?.level || 'deny'
  }
  return (
    <Panel title="Droits d’une personne" actions={<>
      <select value={user.id} onChange={(e) => { setUserId(e.target.value); setScope(''); setChoices({}) }} aria-label="Personne">
        {people.map((u) => <option key={u.id} value={u.id}>{u.name} · {ROLE_LABELS[u.role]}</option>)}
      </select>
      <select value={scope} onChange={(e) => { setScope(e.target.value); setChoices({}) }} aria-label="Magasin">
        <option value="">Tous ses magasins</option>
        {user.store_ids.map((id) => <option key={id} value={id}>{storeName(id)} seulement</option>)}
      </select>
      <Button variant="primary" icon="check" busy={busy} disabled={changed === 0 || !detail.data} onClick={() => void save()}>
        {changed ? `Enregistrer (${changed})` : 'Enregistrer'}
      </Button>
    </>}>
      <p className="muted small panel-body">« Comme son rôle » : rien de particulier pour cette personne. Une exception pour un magasin passe avant
        celle de tous ses magasins, qui passe avant le rôle.</p>
      {detail.error ? <ErrorBox error={detail.error} onRetry={detail.reload} /> : !detail.data ? <Loading /> : (
        <PermissionTable catalog={catalog} head={<><th>Son rôle</th><th>Exception</th><th>Résultat</th></>} render={(p) => {
          const own = exceptionOf(p.code)
          const value = p.code in choices ? choices[p.code] : own?.level ?? ''
          const result = effective(p.code)
          return (
            <>
              <td><Badge tone={tone(rolePerms[p.code]?.level)}>{LEVEL_LABELS[rolePerms[p.code]?.level ?? 'deny']}</Badge></td>
              <td>
                <select value={value} aria-label={p.label} onChange={(e) => setChoices((x) => ({ ...x, [p.code]: e.target.value as PermissionLevel | '' }))}>
                  <option value="">{storeId ? 'Comme pour tous ses magasins' : 'Comme son rôle'}</option>
                  {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_LABELS[l]}</option>)}
                </select>
                {own && limitsText(own) && <span className="muted small"> · {limitsText(own)}</span>}
              </td>
              <td><Badge tone={tone(result)}>{LEVEL_LABELS[result]}</Badge></td>
            </>
          )
        }} />
      )}
    </Panel>
  )
}

function PermissionTable({ catalog, head, render }: {
  catalog: PermissionCatalog; head: ReactNode; render: (p: PermissionInfo) => ReactNode
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Permission</th>{head}</tr></thead>
        <tbody>
          {byDomain(catalog).map(([domain, list]) => [
            <tr key={`d-${domain}`} className="group-row"><th colSpan={4}>{catalog.domains[domain] ?? domain}</th></tr>,
            ...list.map((p) => (
              <tr key={p.code}>
                <td>{p.label}<span className="sub muted small"> · {p.code}</span>
                  {p.pos && <span className="sub small pos-where">À la caisse : {p.pos}</span>}</td>
                {render(p)}
              </tr>
            )),
          ])}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Droits demandés depuis la caisse (contrat 0.21) : un responsable a coché « Laisser [Prénom] le faire seul à l'avenir »
 * en tapant son PIN. Accepter donne le droit « Permis » dans ce magasin (limites gardées) ; la caisse le reçoit à sa
 * synchro suivante.
 */
function RequestsPanel({ onDecided }: { onDecided: () => void }) {
  const { notify, timeZone, reloadMe } = useApp()
  const list = useLoad(() => api.get<PermissionRequest[]>('/admin/permission-requests'), 'permission-requests')
  const [busy, setBusy] = useState<string | null>(null)
  const rows = list.data ?? []
  if (rows.length === 0) return null

  async function decide(r: PermissionRequest, accept: boolean) {
    setBusy(r.id)
    try {
      await api.post(`/admin/permission-requests/${r.id}/${accept ? 'accept' : 'refuse'}`, {})
      notify(accept ? `Droit donné à ${r.user_name} : ${r.label}.` : `Demande de ${r.user_name} refusée.`)
      list.reload()
      onDecided()
      void reloadMe()
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Enregistrement impossible.', 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Panel title={`Droits demandés depuis la caisse (${rows.length})`}>
      <ul className="list">
        {rows.map((r) => (
          <li key={r.id}>
            <Icon name="lock" />
            <span className="grow">
              <strong>{r.user_name}</strong> : {r.label}
              <span className="sub muted small"> · demandé par {r.requested_by_name ?? '—'}{r.store_name ? ` à ${r.store_name}` : ''}, {formatDateTime(r.created_at, timeZone)}</span>
            </span>
            <Button icon="check" variant="primary" busy={busy === r.id} onClick={() => void decide(r, true)}>Accepter</Button>
            <Button disabled={busy === r.id} onClick={() => void decide(r, false)}>Refuser</Button>
          </li>
        ))}
      </ul>
    </Panel>
  )
}
