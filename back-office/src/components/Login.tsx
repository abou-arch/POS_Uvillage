import { useState, type FormEvent } from 'react'
import { api, ApiError, apiUrlProblem, setToken } from '../api/client'
import type { Permissions, User } from '../api/types'
import { backofficeAllowed } from '../lib/permissions'
import { passwordOk } from '../lib/password'
import { PasswordInput } from './PasswordInput'
import { Button, Icon } from './ui'

type Mode = 'login' | 'register' | 'reset'
const USERNAME = /^[A-Za-z0-9._-]{3,40}$/

/**
 * Connexion (§2), demande de compte et mot de passe oublié (0.13). Un caissier n'a pas accès au back-office : son token
 * est aussitôt révoqué. Une demande de compte reste inactive jusqu'à l'accord d'un administrateur.
 */
export function Login({ onLogged }: { onLogged: () => void }) {
  const [mode, setMode] = useState<Mode>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(apiUrlProblem())
  const [success, setSuccess] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function switchTo(next: Mode) {
    setMode(next)
    setError(apiUrlProblem())
    setSuccess(null)
    setPassword('')
    setCode('')
  }

  const canSubmit = mode === 'login' ? username.trim() !== '' && password !== ''
    : mode === 'register' ? name.trim().length >= 2 && USERNAME.test(username.trim()) && passwordOk(password, username)
      : USERNAME.test(username.trim()) && /^\d{6}$/.test(code) && passwordOk(password, username)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (apiUrlProblem() || !canSubmit) return
    setBusy(true)
    setError(null)
    try {
      if (mode !== 'login') {
        const res = mode === 'register'
          ? await api.post<{ message: string }>('/auth/register', { name: name.trim(), username: username.trim(), password })
          : await api.post<{ message: string }>('/auth/reset-password', { username: username.trim(), code, password })
        switchTo('login')
        setSuccess(res.message)
        return
      }
      const res = await api.post<{ token: string; user: User; permissions?: Permissions }>('/auth/login', { username: username.trim(), password })
      setToken(res.token)
      // Back-office ouvert selon la permission backoffice.access (0.18) ; sans permissions : responsables seulement.
      if (!backofficeAllowed(res.permissions, res.user.role)) {
        await api.post('/auth/logout').catch(() => {})
        setToken(null)
        setError('Le back-office ne vous est pas ouvert : demandez l’accès à l’administrateur. Les caissiers se connectent sur la caisse.')
        return
      }
      onLogged()
    } catch (err) {
      setError(mode === 'login' && err instanceof ApiError && err.status === 401 ? 'Identifiant ou mot de passe incorrect.' : (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const head = {
    login: { icon: 'chart' as const, title: 'Gestion', text: 'Espace des responsables et administrateurs. Les caissiers se connectent sur la caisse.' },
    register: { icon: 'user' as const, title: 'Demander un compte', text: 'Votre compte sera actif dès qu’un administrateur l’aura approuvé et vous aura donné un rôle.' },
    reset: { icon: 'lock' as const, title: 'Mot de passe oublié', text: 'Demandez un code à 6 chiffres à un administrateur (Utilisateurs), valable 15 minutes, puis choisissez un nouveau mot de passe.' },
  }[mode]

  return (
    <main className="auth-screen">
      <form className="card login" onSubmit={submit} noValidate>
        <div className="card-head">
          <span className="logo big"><Icon name={head.icon} size={28} /></span>
          <h1>{head.title}</h1>
          <p className="muted">{head.text}</p>
        </div>
        {success && <p className="success" role="status"><Icon name="check" />{success}</p>}
        {mode === 'register' && (
          <label className="form-field">
            <span className="label">Nom et prénom</span>
            <input autoFocus autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </label>
        )}
        <label className="form-field">
          <span className="label">Identifiant</span>
          <input autoFocus={mode !== 'register'} autoComplete="username" autoCapitalize="off" spellCheck={false} value={username}
            onChange={(e) => setUsername(e.target.value)} maxLength={40} />
          {mode === 'register' && <span className="hint">3 à 40 lettres, chiffres, point ou tiret, sans espace (ex. yassine.a)</span>}
        </label>
        {mode === 'reset' && (
          <label className="form-field">
            <span className="label">Code reçu de l’administrateur</span>
            <input inputMode="numeric" autoComplete="one-time-code" placeholder="6 chiffres" value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} className="reset-input" />
          </label>
        )}
        <PasswordInput label={mode === 'login' ? 'Mot de passe' : 'Nouveau mot de passe'} value={password} onChange={setPassword}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} username={username} showRules={mode !== 'login'} />
        {error && <p className="alert" role="alert"><Icon name="alert" />{error}</p>}
        <Button type="submit" variant="primary" busy={busy} disabled={!canSubmit}>
          {mode === 'login' ? 'Se connecter' : mode === 'register' ? 'Envoyer la demande' : 'Changer le mot de passe'}
        </Button>
        <div className="auth-links">
          {mode === 'login' ? (
            <>
              <button type="button" className="link" onClick={() => switchTo('reset')}>Mot de passe oublié ?</button>
              <button type="button" className="link" onClick={() => switchTo('register')}>Demander un compte</button>
            </>
          ) : (
            <button type="button" className="link" onClick={() => switchTo('login')}>← Retour à la connexion</button>
          )}
        </div>
      </form>
    </main>
  )
}
