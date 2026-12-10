import { useId, useState, type KeyboardEvent } from 'react'
import { passwordRules, passwordStrength } from '../lib/password'
import { Icon } from './ui'

const STRENGTH = ['', 'Faible', 'Correct', 'Solide']

/**
 * Champ mot de passe avec ses aides : l'œil pour vérifier ce qu'on a tapé, l'alerte « majuscules activées », et, pour un
 * nouveau mot de passe, les règles cochées au fil de la saisie et une jauge de force (mêmes règles que le serveur).
 */
export function PasswordInput({ label, value, onChange, autoComplete, username = '', showRules = false, autoFocus = false, hint }: {
  label: string
  value: string
  onChange: (v: string) => void
  autoComplete: 'current-password' | 'new-password'
  username?: string
  showRules?: boolean
  autoFocus?: boolean
  hint?: string
}) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const [caps, setCaps] = useState(false)
  const checkCaps = (e: KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState?.('CapsLock') ?? false)
  const strength = passwordStrength(value)
  return (
    <div className="form-field wide password-field">
      <label className="label" htmlFor={id}>{label}</label>
      <div className="password-input">
        <input id={id} type={visible ? 'text' : 'password'} value={value} autoComplete={autoComplete} autoFocus={autoFocus}
          maxLength={200} spellCheck={false} autoCapitalize="off"
          onChange={(e) => onChange(e.target.value)} onKeyUp={checkCaps} onKeyDown={checkCaps} onBlur={() => setCaps(false)} />
        <button type="button" className="password-eye" onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'} aria-pressed={visible} title={visible ? 'Masquer' : 'Afficher'}>
          <Icon name={visible ? 'eyeOff' : 'eye'} size={17} />
        </button>
      </div>
      {hint && <span className="hint">{hint}</span>}
      {caps && <span className="password-caps"><Icon name="alert" size={14} />Majuscules activées</span>}
      {showRules && (
        <>
          <div className={`password-meter s${strength}`} aria-hidden="true"><span /><span /><span /></div>
          {value && <span className="hint">Force : {STRENGTH[strength] || 'trop court'}</span>}
          <ul className="password-rules">
            {passwordRules(value, username).map((r) => (
              <li key={r.label} className={r.ok ? 'ok' : ''}><Icon name={r.ok ? 'check' : 'x'} size={13} />{r.label}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
