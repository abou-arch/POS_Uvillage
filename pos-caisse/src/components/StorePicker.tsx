import { useEffect, useState } from 'react';
import { TIME_ZONE } from '../config/store';
import { hasLocalOpenSession, unknownServerSession } from '../db/cashSessions';
import { receiptDate } from '../lib/receipt';
import { registerStatuses, type RegisterStatus } from '../lib/registers';
import { initialStore, onlyRegister } from '../state/session';
import type { Auth, Store } from '../types';
import { Avatar, Icon } from './ui';

// Choix du magasin puis de la caisse après la connexion, seulement quand il y a vraiment un choix à faire.
export function StorePicker({ auth, onSelect, onLogout }: {
  auth: Auth;
  onSelect: (storeId: string, registerId: string) => void;
  onLogout: () => void;
}) {
  const [store, setStore] = useState<Store | null>(() => initialStore(auth.stores));
  const firstOpen = auth.stores.find((s) => s.registers.length > 0);
  // Caisses ouvertes sur un autre poste : signalées et non proposées (§9), pour ne pas tomber sur un écran bloqué.
  const [statuses, setStatuses] = useState<Record<string, RegisterStatus>>({});
  useEffect(() => {
    if (!store) return;
    let cancelled = false;
    void registerStatuses(store.registers.map((r) => r.id), unknownServerSession, hasLocalOpenSession).then((s) => { if (!cancelled) setStatuses(s); });
    return () => { cancelled = true; };
  }, [store]);
  const busy = (id: string) => (statuses[id]?.kind === 'busy' ? statuses[id] as Extract<RegisterStatus, { kind: 'busy' }> : null);
  const firstFree = store?.registers.find((r) => !busy(r.id));

  function pickStore(s: Store) {
    const register = onlyRegister(s);
    if (register) onSelect(s.id, register.id);
    else setStore(s);
  }

  return (
    <div className="auth-screen">
      <div className="card picker">
        {auth.stores.length > 1 && (
          <ol className="steps">
            <li className={store ? 'done' : 'current'}>Magasin</li>
            <li className="sep" aria-hidden="true" />
            <li className={store ? 'current' : ''}>Caisse</li>
          </ol>
        )}
        {store ? (
          <>
            <div className="card-title">
              <h1>Choisissez la caisse</h1>
              <p className="muted">{store.name}</p>
            </div>
            {store.registers.length === 0 && <p className="alert">Aucune caisse dans ce magasin.</p>}
            <div className="choices" key={store.id}>
              {store.registers.map((r) => {
                const taken = busy(r.id);
                const status = statuses[r.id];
                const released = status?.kind === 'released' ? status : null;
                return (
                  <button key={r.id} className="choice" autoFocus={r === firstFree} disabled={!!taken} onClick={() => onSelect(store.id, r.id)}>
                    <span className="choice-icon"><Icon name="register" /></span>
                    <span className="choice-text"><strong>{r.name}</strong>
                      {taken && <span className="muted">Occupée : session ouverte sur un autre poste le {receiptDate(taken.openedAt, TIME_ZONE)}</span>}
                      {released && <span className="muted">Session en cours (ouverte le {receiptDate(released.openedAt, TIME_ZONE)}) : à reprendre</span>}
                    </span>
                    <Icon name="chevronRight" />
                  </button>
                );
              })}
            </div>
            {store.registers.some((r) => busy(r.id)) && (
              <p className="muted small">Une caisse occupée se libère quand le caissier de l’autre poste se déconnecte, ou quand sa
                session est clôturée : sur ce poste-là, ou par un responsable dans le back-office (Sessions de caisse › Clôturer).</p>
            )}
            {auth.stores.length > 1 && (
              <button className="link back" onClick={() => setStore(null)}><Icon name="chevronLeft" size={16} />Changer de magasin</button>
            )}
          </>
        ) : (
          <>
            <div className="card-title">
              <h1>Choisissez le magasin</h1>
              <p className="muted">Où travaillez-vous aujourd'hui ?</p>
            </div>
            {auth.stores.length === 0 && <p className="alert">Aucun magasin n'est rattaché à ce compte.</p>}
            <div className="choices" key="stores">
              {auth.stores.map((s) => (
                <button key={s.id} className="choice" autoFocus={s === firstOpen} disabled={s.registers.length === 0}
                  onClick={() => pickStore(s)}>
                  <span className="choice-icon"><Icon name="store" /></span>
                  <span className="choice-text"><strong>{s.name}</strong><span className="muted">{registerCount(s)}</span></span>
                  <Icon name="chevronRight" />
                </button>
              ))}
            </div>
          </>
        )}
        <footer>
          <span className="who"><Avatar name={auth.user.name} />{auth.user.name}</span>
          <button className="link" onClick={onLogout}>Déconnexion</button>
        </footer>
      </div>
    </div>
  );
}

const registerCount = (s: Store) =>
  s.registers.length === 0 ? 'aucune caisse' : s.registers.length === 1 ? '1 caisse' : `${s.registers.length} caisses`;
