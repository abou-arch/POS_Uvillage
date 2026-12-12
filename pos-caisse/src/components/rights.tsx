// Droits visibles à la caisse (contrat 0.18) : partagés par contexte avec tous les écrans, repères sur les boutons
// (cadenas : PIN d'un responsable ; œil : contrôlé ensuite ; « Nouveau » : droit tout juste donné), fenêtre
// « Mes droits » et bandeau des droits qui viennent de changer.
import { useMemo, useState, type ReactNode } from 'react';
import {
  caisseRight, rightLine, rightsSummary, type RightGroup, type Rights, type RightsContextData, type RightState,
} from '../state/rights';
import { RightsContext, useRight, useRightsNews, useRightsValue } from './rightsContext';
import { ChangePasswordModal } from './ChangePasswordModal';
import { setKeyboardEnabled, useKeyboardEnabled } from './vkSetting';
import { Modal } from './Modal';
import { Icon } from './ui';

/** Petit repère à côté d'un bouton : rien si l'utilisateur le fait seul. */
export function RightMark({ code }: { code: string }) {
  const { state, fresh } = useRight(code);
  return (
    <>
      {state === 'pin' && (
        <span className="right-mark pin" title="Avec le PIN d’un responsable" aria-label="avec le PIN d’un responsable">
          <Icon name="lock" size={13} />
        </span>
      )}
      {state === 'review' && (
        <span className="right-mark review" title="Vous le faites seul ; un responsable le verra ensuite" aria-label="contrôlé ensuite par un responsable">
          <Icon name="eye" size={13} />
        </span>
      )}
      {fresh && <span className="right-new">Nouveau</span>}
    </>
  );
}

/** Bandeau : droits donnés ou retirés par l'administrateur, où les trouver, et « Compris ». */
export function RightsNewsBanner() {
  const { rights, context, discountLimit, openMyRights, gained, lost, acknowledge } = useRightsValue();
  if (gained.length === 0 && lost.length === 0) return null;
  // « Vous le faites seul… » → « vous le faites seul… » : seule la première lettre change (DH, PIN restent écrits ainsi).
  const text = (code: string) => {
    const right = caisseRight(code);
    const line = right ? rightLine(rights, right, context, discountLimit).text : '';
    return line.charAt(0).toLowerCase() + line.slice(1);
  };
  return (
    <div className={`banner rights-news${gained.length ? '' : ' lost'}`} role="status">
      <Icon name={gained.length ? 'check' : 'alert'} size={20} />
      <div className="rights-news-body">
        {gained.length > 0 && (
          <>
            <strong>{gained.length > 1 ? 'L’administrateur vous a donné de nouveaux droits' : 'L’administrateur vous a donné un nouveau droit'}</strong>
            <ul>
              {gained.map((c) => (
                <li key={c.code}><b>{c.label}</b> — {text(c.code)}.<span className="rights-where">Où : {c.where}.</span></li>
              ))}
            </ul>
          </>
        )}
        {lost.length > 0 && (
          <>
            <strong>{lost.length > 1 ? 'Droits modifiés par l’administrateur' : 'Droit modifié par l’administrateur'}</strong>
            <ul>
              {lost.map((c) => <li key={c.code}><b>{c.label}</b> — {text(c.code)}.</li>)}
            </ul>
          </>
        )}
      </div>
      <div className="rights-news-actions">
        <button type="button" className="btn secondary small" onClick={openMyRights}>Voir mes droits</button>
        <button type="button" className="btn primary small" onClick={acknowledge}>Compris</button>
      </div>
    </div>
  );
}

const GROUPS: RightGroup[] = ['Vente', 'Caisse', 'Stock et articles', 'Clients', 'Gestion'];
const STATE_TONE: Record<RightState, string> = { alone: 'ok', review: 'review', pin: 'pin', off: 'off' };
const ROLE_LABELS: Record<string, string> = { admin: 'Administrateur', manager: 'Responsable', cashier: 'Caissier' };

/** « Mes droits » : tout ce que la personne fait à la caisse, seule ou avec un responsable, et où. */
export function MyRightsModal({ name, storeName, onPassword, onClose }: {
  name: string; storeName: string; onPassword: () => void; onClose: () => void;
}) {
  const { rights, context, discountLimit, fresh } = useRightsValue();
  const lines = rightsSummary(rights, context, discountLimit);
  return (
    <Modal title="Mes droits" onClose={onClose} className="wide my-rights">
      <div className="my-rights-body">
        <p className="muted">
          {name} · {ROLE_LABELS[rights.role] ?? rights.role} · {storeName}.{' '}
          {rights.role === 'admin'
            ? 'L’administrateur a tous les droits.'
            : 'Vos droits sont donnés par l’administrateur, au back-office (page « Permissions ») ; un changement arrive sur la caisse en moins d’une minute quand elle est en ligne.'}
        </p>
        <p className="legend">
          <span className="state ok">Seul</span>
          <span className="state review"><Icon name="eye" size={12} />Seul, contrôlé ensuite</span>
          <span className="state pin"><Icon name="lock" size={12} />PIN d’un responsable</span>
          <span className="state off">Non autorisé</span>
        </p>
        {GROUPS.map((group) => (
          <section key={group}>
            <h3>{group}</h3>
            <ul>
              {lines.filter((l) => l.group === group).map((l) => (
                <li key={l.code} className={l.state === 'off' ? 'is-off' : undefined}>
                  <div>
                    <strong>{l.label}{fresh.has(l.code) && <span className="right-new">Nouveau</span>}</strong>
                    <small>{l.where}</small>
                  </div>
                  <span className={`state ${STATE_TONE[l.state]}`}>{l.text}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <KeyboardSetting />
      <footer className="my-rights-footer">
        <button type="button" className="btn secondary" onClick={onPassword}><Icon name="lock" size={16} />Changer mon mot de passe</button>
        <button type="button" className="btn primary" data-autofocus onClick={onClose}>Fermer</button>
      </footer>
    </Modal>
  );
}

/** Réglage du poste : clavier à l'écran (désactivé par défaut, les caisses ont un clavier physique). */
function KeyboardSetting() {
  const on = useKeyboardEnabled();
  return (
    <section className="post-settings">
      <h3>Ce poste</h3>
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => setKeyboardEnabled(e.target.checked)} />
        Clavier à l’écran
        <small>S’ouvre quand on touche un champ de texte (écran tactile). Réglage gardé sur ce poste, pour tous les caissiers.</small>
      </label>
    </section>
  );
}

/**
 * Fournisseur du contexte : droits, nouveautés depuis la dernière visite, et fenêtres « Mes droits » et « Changer mon
 * mot de passe » ouvertes au-dessus de tout.
 */
export function RightsProvider({ rights, context, discountLimit, userId, storeId, name, storeName, children }: {
  rights: Rights; context: RightsContextData; discountLimit: string | null;
  userId: string; storeId: string; name: string; storeName: string; children: ReactNode;
}) {
  const [open, setOpen] = useState<'rights' | 'password' | null>(null);
  const { gained, lost, acknowledge } = useRightsNews(userId, storeId, rights);
  const value = useMemo(() => ({
    rights, context, discountLimit, gained, lost, acknowledge,
    fresh: new Set(gained.map((c) => c.code)), openMyRights: () => setOpen('rights'),
  }), [rights, context, discountLimit, gained, lost, acknowledge]);
  return (
    <RightsContext.Provider value={value}>
      {children}
      {open === 'rights' && <MyRightsModal name={name} storeName={storeName} onPassword={() => setOpen('password')} onClose={() => setOpen(null)} />}
      {open === 'password' && <ChangePasswordModal username="" onClose={() => setOpen(null)} />}
    </RightsContext.Provider>
  );
}
