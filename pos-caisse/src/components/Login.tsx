import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import { isAuth } from '../state/session';
import type { Auth } from '../types';
import { passwordOk } from '../lib/password';
import { PasswordInput } from './PasswordInput';
import { Icon } from './ui';

const USERNAME = /^[A-Za-z0-9._-]{3,40}$/;

const DEMO = import.meta.env.MODE === 'demo';

/** Démo (npm run build:demo) : comptes de test de la fausse API, et remise à zéro des données du navigateur. */
function DemoAccounts() {
  async function reset() {
    if (!confirm('Effacer les ventes, sessions et réglages de la démo dans ce navigateur ?')) return;
    (await import('../demo/install')).resetDemo();
  }
  return (
    <div className="demo-note">
      <p><strong>Démo</strong> : aucune donnée réelle, tout reste dans ce navigateur.</p>
      <table>
        <tbody>
          <tr><td>Caissier</td><td><code>caissier</code> / <code>caissier</code></td><td /></tr>
          <tr><td>Responsable</td><td><code>responsable</code> / <code>responsable</code></td><td>PIN <code>246810</code></td></tr>
          <tr><td>Admin</td><td><code>admin</code> / <code>admin</code></td><td>PIN <code>135790</code></td></tr>
        </tbody>
      </table>
      <button type="button" className="btn secondary" onClick={reset}>Réinitialiser la démo</button>
    </div>
  );
}

type Mode = 'login' | 'register' | 'reset';

export function Login({ onLogin, notice }: { onLogin: (auth: Auth) => void; notice?: string | null }) {
  // Compte de test de la fausse API prérempli en développement et dans la démo seulement : la version de production
  // (npm run build) n'embarque aucun identifiant.
  const prefill = import.meta.env.DEV || DEMO ? 'caissier' : '';
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState(prefill);
  const [password, setPassword] = useState(prefill);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function switchTo(next: Mode) {
    setMode(next);
    setError(null);
    setSuccess(null);
    setPassword('');
    setCode('');
  }

  const canSubmit = mode === 'login' ? username.trim() !== '' && password !== ''
    : mode === 'register' ? name.trim().length >= 2 && USERNAME.test(username.trim()) && passwordOk(password, username)
      : USERNAME.test(username.trim()) && /^\d{6}$/.test(code) && passwordOk(password, username);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setLoading(true);
    setError(null);
    try {
      if (mode === 'register') {
        const res = await api.register({ name: name.trim(), username: username.trim(), password });
        switchTo('login');
        setSuccess(res.message);
        return;
      }
      if (mode === 'reset') {
        const res = await api.resetPassword({ username: username.trim(), code, password });
        switchTo('login');
        setSuccess(res.message);
        return;
      }
      const auth = await api.login(username.trim(), password);
      // Réponse incomplète (par exemple sans seuil d'écart de clôture, §2) : la caisse ne pourrait pas la relire.
      if (!isAuth(auth)) {
        setError('Réponse du serveur inattendue : connexion impossible. Prévenez le responsable.');
        return;
      }
      onLogin(auth);
    } catch (err) {
      // Seule l'API donne un message lisible ; sinon le serveur n'a pas répondu.
      setError(err instanceof ApiError ? err.message : 'Serveur injoignable. Vérifiez la connexion.');
    } finally {
      setLoading(false);
    }
  }

  const title = mode === 'login' ? 'Caisse' : mode === 'register' ? 'Demander un compte' : 'Mot de passe oublié';
  const subtitle = mode === 'login' ? 'Connectez-vous pour ouvrir la caisse.'
    : mode === 'register' ? 'Votre compte sera actif dès qu’un administrateur l’aura approuvé.'
      : 'Demandez un code à 6 chiffres à votre responsable (back-office, Utilisateurs), puis choisissez un nouveau mot de passe.';

  return (
    <div className="auth-screen">
      <form className="card login" onSubmit={submit} noValidate>
        <div className="card-head">
          <span className="logo big"><Icon name={mode === 'login' ? 'register' : mode === 'register' ? 'user' : 'lock'} size={28} /></span>
          <h1>{title}</h1>
          <p className="muted">{subtitle}</p>
        </div>
        {notice && mode === 'login' && <p className="notice"><Icon name="alert" size={18} />{notice}</p>}
        {success && <p className="success" role="status"><Icon name="check" size={18} />{success}</p>}
        {mode === 'register' && (
          <label>Nom et prénom
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} autoFocus />
          </label>
        )}
        <label>Identifiant
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="off"
            spellCheck={false} maxLength={40} autoFocus={mode !== 'register'} />
          {mode === 'register' && <span className="field-hint">3 à 40 lettres, chiffres, point ou tiret, sans espace (ex. yassine.a)</span>}
        </label>
        {mode === 'reset' && (
          <label>Code du responsable
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric"
              autoComplete="one-time-code" placeholder="6 chiffres" className="code-input" />
          </label>
        )}
        <PasswordInput label={mode === 'login' ? 'Mot de passe' : 'Nouveau mot de passe'} value={password} onChange={setPassword}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} username={username} showRules={mode !== 'login'} />
        {error && <p className="alert" role="alert"><Icon name="alert" size={18} />{error}</p>}
        <button className="btn primary" disabled={loading || !canSubmit}>
          {loading ? 'Un instant…' : mode === 'login' ? 'Se connecter' : mode === 'register' ? 'Envoyer la demande' : 'Changer le mot de passe'}
        </button>
        <div className="auth-links">
          {mode === 'login' ? (
            <>
              <button type="button" className="link" onClick={() => switchTo('reset')}>Mot de passe oublié ?</button>
              <button type="button" className="link" onClick={() => switchTo('register')}>Demander un compte</button>
            </>
          ) : (
            <button type="button" className="link" onClick={() => switchTo('login')}><Icon name="chevron" size={16} />Retour à la connexion</button>
          )}
        </div>
        {DEMO && mode === 'login' && <DemoAccounts />}
      </form>
    </div>
  );
}
