// Utilisateurs : comptes, rôles, magasins, mot de passe et PIN des responsables (§11), demandes de compte et codes de
// mot de passe oublié (0.13). Un responsable voit les caissiers de ses magasins pour leur donner un code.
import { useState, type FormEvent } from 'react'
import { api, ApiError } from '../api/client'
import { ROLE_LABELS, type AdminUser, type Role } from '../api/types'
import { PasswordInput } from '../components/PasswordInput'
import { Badge, Button, Empty, ErrorBox, Field, Icon, Loading, Modal, PageHeader, Panel } from '../components/ui'
import { useApp, useLoad } from '../lib/hooks'
import { passwordOk } from '../lib/password'

export function UsersPage() {
  const { me, isAdmin, notify } = useApp()
  const { data, error, loading, reload } = useLoad(() => api.get<AdminUser[]>('/admin/users'), 'users')
  const [editing, setEditing] = useState<AdminUser | 'new' | null>(null)
  const [approving, setApproving] = useState<AdminUser | null>(null)
  const [code, setCode] = useState<{ user: AdminUser; code: string; expires_at: string } | null>(null)
  const storeName = (id: string) => me.stores.find((s) => s.id === id)?.name ?? id
  const pending = (data ?? []).filter((u) => u.pending)
  const accounts = (data ?? []).filter((u) => !u.pending)

  async function giveCode(u: AdminUser) {
    try {
      const res = await api.post<{ code: string; expires_at: string }>(`/admin/users/${u.id}/reset-code`)
      setCode({ user: u, ...res })
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Code impossible à créer.', 'error')
    }
  }

  async function refuse(u: AdminUser) {
    if (!confirm(`Refuser la demande de ${u.name} (${u.username}) ? Elle sera supprimée.`)) return
    try {
      await api.del(`/admin/users/${u.id}`)
      notify('Demande refusée.')
      reload()
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Refus impossible.', 'error')
    }
  }

  return (
    <>
      <PageHeader title="Utilisateurs" subtitle={isAdmin ? 'Caissiers, responsables et administrateurs.' : 'Les caissiers de vos magasins : donnez-leur un code s’ils ont oublié leur mot de passe.'}
        actions={isAdmin && <Button icon="plus" variant="primary" onClick={() => setEditing('new')}>Nouvel utilisateur</Button>} />
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      {isAdmin && pending.length > 0 && (
        <Panel title={`Demandes de compte (${pending.length})`}>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Nom</th><th>Identifiant</th><th>Demandé le</th><th /></tr></thead>
              <tbody>
                {pending.map((u) => (
                  <tr key={u.id} className="pending-row">
                    <td>{u.name}</td>
                    <td>{u.username}</td>
                    <td>{new Date(u.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</td>
                    <td className="actions-cell">
                      <Button small variant="primary" icon="check" onClick={() => setApproving(u)}>Approuver</Button>
                      <Button small variant="ghost" icon="x" onClick={() => refuse(u)}>Refuser</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      <Panel>
        {!data ? loading && <Loading /> : accounts.length === 0 ? <Empty>Aucun utilisateur.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Nom</th><th>Identifiant</th><th>Rôle</th><th>Magasins</th><th>PIN</th><th>État</th><th /></tr></thead>
              <tbody>
                {accounts.map((u) => (
                  <tr key={u.id} className={u.active ? undefined : 'inactive'}>
                    <td>{u.name}{u.id === me.user.id && <span className="sub">vous</span>}</td>
                    <td>{u.username}</td>
                    <td><Badge tone={u.role === 'admin' ? 'blue' : u.role === 'manager' ? 'green' : 'neutral'}>{ROLE_LABELS[u.role]}</Badge></td>
                    <td>{u.role === 'admin' ? 'Tous' : u.store_ids.map(storeName).join(', ')}</td>
                    <td>{u.role === 'cashier' ? '—' : u.has_pin ? <Badge tone="green">Oui</Badge> : <Badge tone="amber">Non</Badge>}</td>
                    <td>{u.active ? <Badge tone="green">Actif</Badge> : <Badge>Désactivé</Badge>}</td>
                    <td className="actions-cell">
                      {u.active && u.id !== me.user.id && (
                        <Button small variant="ghost" icon="lock" title="Mot de passe oublié : donner un code" onClick={() => giveCode(u)}>Code</Button>
                      )}
                      {isAdmin && <Button small variant="ghost" icon="edit" title="Modifier" onClick={() => setEditing(u)} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {editing && <UserForm user={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload() }} />}
      {approving && <ApproveForm user={approving} onClose={() => setApproving(null)} onSaved={() => { setApproving(null); reload() }} />}
      {code && (
        <Modal title={`Code pour ${code.user.name}`} onClose={() => setCode(null)} footer={<Button variant="primary" onClick={() => setCode(null)}>J’ai transmis le code</Button>}>
          <p>Donnez ce code de vive voix à <strong>{code.user.name}</strong> (identifiant <strong>{code.user.username}</strong>).
            Sur l’écran de connexion, il choisit « Mot de passe oublié ? », saisit ce code et son nouveau mot de passe.</p>
          <p className="reset-code" aria-label={`Code ${code.code.split('').join(' ')}`}>{code.code}</p>
          <p className="muted">Valable jusqu’à {new Date(code.expires_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} (15 minutes),
            5 essais. Il ne sera plus jamais affiché : en cas de perte, créez-en un nouveau.</p>
        </Modal>
      )}
    </>
  )
}

/** Demande de compte : l'administrateur choisit le rôle et le magasin, le compte devient actif. */
function ApproveForm({ user, onClose, onSaved }: { user: AdminUser; onClose: () => void; onSaved: () => void }) {
  const { me, notify } = useApp()
  const [role, setRole] = useState<Role>('cashier')
  const [stores, setStores] = useState<string[]>(me.stores.length === 1 ? [me.stores[0].id] : [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const invalid = role !== 'admin' && stores.length === 0

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (invalid) return
    setBusy(true)
    setError(null)
    try {
      await api.post(`/admin/users/${user.id}/approve`, { role, store_ids: role === 'admin' ? [] : stores })
      notify(`${user.name} peut maintenant se connecter.`)
      onSaved()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Approbation impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={`Approuver ${user.name}`} onClose={onClose} footer={<>
      <Button onClick={onClose}>Annuler</Button>
      <Button type="submit" form="approve-form" variant="primary" busy={busy} disabled={invalid}>Approuver</Button>
    </>}>
      <form id="approve-form" className="form" onSubmit={submit}>
        <p className="form-field wide muted">Identifiant : <strong>{user.username}</strong>. Vérifiez que cette personne travaille bien au magasin avant d’approuver.</p>
        <Field label="Rôle" hint={role === 'cashier' ? 'Caisse seulement.' : role === 'manager' ? 'Back-office de ses magasins, autorise les opérations en caisse (PIN à définir ensuite).' : 'Tout, dans tous les magasins.'}>
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="cashier">Caissier</option><option value="manager">Responsable</option><option value="admin">Administrateur</option>
          </select>
        </Field>
        {role !== 'admin' && <StoreChecks stores={stores} setStores={setStores} />}
        {error && <p className="alert form-field wide"><Icon name="alert" />{error}</p>}
      </form>
    </Modal>
  )
}

function StoreChecks({ stores, setStores }: { stores: string[]; setStores: (fn: (x: string[]) => string[]) => void }) {
  const { me } = useApp()
  return (
    <div className="form-field wide">
      <span className="label">Magasins</span>
      <div className="checks">
        {me.stores.map((s) => (
          <label key={s.id} className="check">
            <input type="checkbox" checked={stores.includes(s.id)}
              onChange={(e) => setStores((x) => (e.target.checked ? [...x, s.id] : x.filter((id) => id !== s.id)))} />{s.name}
          </label>
        ))}
      </div>
      {stores.length === 0 && <span className="error-text">Au moins un magasin</span>}
    </div>
  )
}

/** Changer son propre mot de passe : l'actuel est vérifié ; ses autres connexions sont coupées. */
export function ChangePasswordForm({ onClose }: { onClose: () => void }) {
  const { me, notify } = useApp()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const username = me.user.username ?? ''
  const invalid = !current || !passwordOk(next, username) || next === current

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (invalid) return
    setBusy(true)
    setError(null)
    try {
      await api.post('/auth/password', { current_password: current, new_password: next })
      notify('Mot de passe changé. Vos autres connexions ont été fermées.')
      onClose()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Changement impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Changer mon mot de passe" onClose={onClose} footer={<>
      <Button onClick={onClose}>Annuler</Button>
      <Button type="submit" form="password-form" variant="primary" busy={busy} disabled={invalid}>Changer</Button>
    </>}>
      <form id="password-form" className="form" onSubmit={submit}>
        <PasswordInput label="Mot de passe actuel" value={current} onChange={setCurrent} autoComplete="current-password" autoFocus />
        <PasswordInput label="Nouveau mot de passe" value={next} onChange={setNext} autoComplete="new-password" username={username} showRules />
        {next !== '' && next === current && <p className="form-field wide notice">Choisissez un mot de passe différent de l’actuel.</p>}
        {error && <p className="alert form-field wide"><Icon name="alert" />{error}</p>}
      </form>
    </Modal>
  )
}

function UserForm({ user, onClose, onSaved }: { user: AdminUser | null; onClose: () => void; onSaved: () => void }) {
  const { me, notify } = useApp()
  const [username, setUsername] = useState(user?.username ?? '')
  const [name, setName] = useState(user?.name ?? '')
  const [role, setRole] = useState<Role>(user?.role ?? 'cashier')
  const [stores, setStores] = useState<string[]>(user?.store_ids ?? (me.stores.length === 1 ? [me.stores[0].id] : []))
  const [active, setActive] = useState(user?.active ?? true)
  const [password, setPassword] = useState('')
  const [pin, setPin] = useState('')
  const [removePin, setRemovePin] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const self = user?.id === me.user.id
  const passwordProblem = password ? (passwordOk(password, user?.username ?? username) ? null : 'Mot de passe trop faible') : !user ? 'Obligatoire' : null
  const pinProblem = pin && !/^\d{6}$/.test(pin) ? 'Exactement 6 chiffres' : null
  const usernameProblem = !user && username && !/^[A-Za-z0-9._-]{3,40}$/.test(username) ? '3 à 40 lettres, chiffres, point, tiret' : null
  const invalid = !name.trim() || (!user && !username) || !!usernameProblem || !!passwordProblem || !!pinProblem || (role !== 'admin' && stores.length === 0)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (invalid) return
    setBusy(true)
    setError(null)
    const body: Record<string, unknown> = { name: name.trim(), role, store_ids: stores, active }
    if (password) body.password = password
    if (role !== 'cashier' && pin) body.pin = pin
    if (role !== 'cashier' && removePin) body.pin = null
    try {
      if (user) await api.put(`/admin/users/${user.id}`, body)
      else await api.post('/admin/users', { ...body, username: username.trim() })
      notify(user ? 'Utilisateur enregistré.' : 'Utilisateur créé.')
      onSaved()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Enregistrement impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={user ? `Modifier ${user.name}` : 'Nouvel utilisateur'} onClose={onClose} footer={<>
      <Button onClick={onClose}>Annuler</Button>
      <Button type="submit" form="user-form" variant="primary" busy={busy} disabled={invalid}>Enregistrer</Button>
    </>}>
      <form id="user-form" className="form" onSubmit={submit}>
        <Field label="Nom affiché"><input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Identifiant de connexion" error={usernameProblem}>
          <input value={username} disabled={!!user} autoComplete="off" maxLength={40} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field label="Rôle" hint={role === 'cashier' ? 'Caisse seulement.' : role === 'manager' ? 'Back-office de ses magasins, autorise les opérations en caisse.' : 'Tout, dans tous les magasins.'}>
          <select value={role} disabled={self} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="cashier">Caissier</option><option value="manager">Responsable</option><option value="admin">Administrateur</option>
          </select>
        </Field>
        <PasswordInput label={user ? 'Nouveau mot de passe (facultatif)' : 'Mot de passe'} value={password} onChange={setPassword}
          autoComplete="new-password" username={user?.username ?? username} showRules={password !== '' || !user}
          hint={user ? 'Le changer coupe les connexions en cours de ce compte.' : undefined} />
        {role !== 'admin' && <StoreChecks stores={stores} setStores={setStores} />}
        {role !== 'cashier' && (
          <Field label={user?.has_pin ? 'Nouveau PIN (facultatif)' : 'PIN d’autorisation'} error={pinProblem}
            hint="6 chiffres, à taper en caisse pour autoriser une remise, un retour ou un écart. Différent du mot de passe.">
            <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} disabled={removePin} onChange={(e) => setPin(e.target.value)} />
          </Field>
        )}
        {role !== 'cashier' && user?.has_pin && (
          <label className="check form-field wide"><span className="check"><input type="checkbox" checked={removePin} onChange={(e) => setRemovePin(e.target.checked)} />Retirer le PIN</span></label>
        )}
        <label className="check form-field wide"><span className="check"><input type="checkbox" checked={active} disabled={self} onChange={(e) => setActive(e.target.checked)} />
          Compte actif</span></label>
        {error && <p className="alert form-field wide"><Icon name="alert" />{error}</p>}
      </form>
    </Modal>
  )
}
