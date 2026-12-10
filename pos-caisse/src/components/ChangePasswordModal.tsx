import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import { passwordOk } from '../lib/password';
import { Modal } from './Modal';
import { PasswordInput } from './PasswordInput';
import { Icon } from './ui';

/** Changer son mot de passe (0.13) : l'actuel est vérifié ; les autres postes connectés avec ce compte sont déconnectés. */
export function ChangePasswordModal({ username, onClose }: { username: string; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const valid = current !== '' && passwordOk(next, username) && next !== current;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(current, next);
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Serveur injoignable : le mot de passe se change en ligne.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Changer mon mot de passe" onClose={onClose}>
      {done ? (
        <div className="modal-body">
          <p className="success" role="status"><Icon name="check" size={18} />Mot de passe changé. Utilisez-le à votre prochaine connexion.</p>
          <button type="button" className="btn primary" onClick={onClose} data-autofocus>Fermer</button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          <PasswordInput label="Mot de passe actuel" value={current} onChange={setCurrent} autoComplete="current-password" autoFocus />
          <PasswordInput label="Nouveau mot de passe" value={next} onChange={setNext} autoComplete="new-password" username={username} showRules />
          {next !== '' && next === current && <p className="notice"><Icon name="alert" size={18} />Choisissez un mot de passe différent de l’actuel.</p>}
          {error && <p className="alert" role="alert"><Icon name="alert" size={18} />{error}</p>}
          <button className="btn primary" disabled={busy || !valid}>{busy ? 'Un instant…' : 'Changer le mot de passe'}</button>
        </form>
      )}
    </Modal>
  );
}
