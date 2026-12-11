import { useCallback, useEffect, useMemo, useState } from 'react';
import { releaseOpenSession, useCashSessions } from '../db/cashSessions';
import { releaseNotice } from '../lib/registers';
import { allowedPage, type ManagementPage } from '../state/permissions';
import { useRights, useStoreSettings } from '../db/storeSettings';
import { formatMad } from '../lib/totals.js';
import { limitLabel } from '../state/permissions';
import { discountLimits, loginAllowsOutOfStock, placeOf } from '../state/session';
import { RightsProvider } from './rights';
import { useSync } from '../sync/useSync';
import type { Session } from '../types';
import { ManageContext, type SaleRequest } from './management/shared';
import { ManagementScreen } from './management/ManagementScreen';
import { OpeningScreen } from './OpeningScreen';
import { PosScreen } from './PosScreen';

/** Page de gestion lue dans l'adresse (« #gestion/ventes »…) : un F5 ou le bouton Précédent retrouvent la page. */
const HASH_PAGES: Record<string, ManagementPage> = {
  'tableau-de-bord': 'dashboard', ventes: 'sales', sessions: 'sessions', articles: 'products', clients: 'customers', rapports: 'reports',
};
const PAGE_HASH = Object.fromEntries(Object.entries(HASH_PAGES).map(([k, v]) => [v, k])) as Record<ManagementPage, string>;

function readHash(): { page: string | null } | null {
  const m = /^#gestion(?:\/([\w-]+))?$/.exec(window.location.hash);
  return m ? { page: m[1] ? HASH_PAGES[m[1]] ?? null : null } : null;
}

// Caisse choisie : écran d'ouverture tant qu'aucune session n'est ouverte, sinon écran de caisse. La session
// est relue sur le poste : après un F5 ou une coupure, la caisse reprend la session en cours.
// La synchro tourne sur les deux écrans : la clôture part aussi depuis l'écran d'ouverture.
// L'espace Gestion s'ouvre par-dessus (bouton de l'en-tête) : l'écran de caisse reste monté, le panier est gardé.
export function CashRegister({ session, onLogout, onChangeRegister }: {
  session: Session; onLogout: (notice: string | null) => void; onChangeRegister: (() => void) | null;
}) {
  const sync = useSync(session.storeId);
  const rights = useRights(session); // pages de gestion ouvertes selon les permissions (0.18)
  // Droits visibles à l'écran (0.18) : réglage du magasin (vente hors stock) et plafond de remise, pour « Mes droits ».
  const settings = useStoreSettings(session.storeId);
  const storeAllowsOutOfStock = settings?.allow_out_of_stock ?? loginAllowsOutOfStock(session);
  const rightsContext = useMemo(() => ({ storeAllowsOutOfStock }), [storeAllowsOutOfStock]);
  const discountLimit = limitLabel(discountLimits(session), formatMad);
  const [leaving, setLeaving] = useState(false);
  const cash = useCashSessions(session.registerId);
  const [closedNow, setClosedNow] = useState<string | null>(null);
  const [managing, setManaging] = useState(readHash);
  const [saleRequest, setSaleRequest] = useState<SaleRequest | null>(null); // retour ou annulation demandés depuis la Gestion

  useEffect(() => {
    const onHash = () => setManaging(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((page?: ManagementPage) => {
    window.location.hash = `gestion/${PAGE_HASH[allowedPage(rights, page)]}`;
  }, [rights]);
  const closeManagement = useCallback(() => {
    history.replaceState(null, '', window.location.pathname + window.location.search);
    setManaging(null);
  }, []);

  // Retour ou annulation choisis dans la Gestion : faits sur l'écran de caisse, resté monté dessous.
  const saleAction = (request: SaleRequest) => { closeManagement(); setSaleRequest(request); };

  // Déconnexion (contrat 0.15) : tout est envoyé, puis la session ouverte est libérée pour qu'un autre poste la reprenne.
  // Si ce n'est pas possible (hors ligne, ventes en attente), la caisse reste à ce poste et l'écran de connexion le dit.
  const { flush } = sync;
  const logout = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    const block = await releaseOpenSession(session.registerId, flush).catch(() => 'offline' as const);
    onLogout(block ? releaseNotice(block) : null);
  }, [leaving, session.registerId, flush, onLogout]);
  const leave = () => void logout();

  // Déconnexion depuis la Gestion : l'adresse est remise à zéro, le caissier suivant arrive sur la caisse.
  const logoutFromManagement = () => { closeManagement(); leave(); };

  if (leaving) return <div className="auth-screen"><p className="muted">Déconnexion : envoi des opérations et libération de la caisse…</p></div>;
  if (!cash.loaded) return <div className="auth-screen"><p className="muted">Chargement de la caisse…</p></div>;
  return (
    <RightsProvider rights={rights} context={rightsContext} discountLimit={discountLimit} userId={session.user.id}
      storeId={session.storeId} name={session.user.name} storeName={placeOf(session).storeName}>
    <ManageContext.Provider value={navigate}>
      {cash.open ? (
        <PosScreen key={cash.open.id} session={session} cashSession={cash.open} sync={sync} unreadableSessions={cash.unreadable}
          request={saleRequest} onClosed={setClosedNow} onLogout={leave} />
      ) : (
        <OpeningScreen session={session} sync={sync} lastClosed={cash.lastClosed} closedNow={closedNow}
          unreadable={sync.outboxUnreadable + cash.unreadable} storageError={cash.storageError || sync.storageError} onLogout={leave}
          onChangeRegister={onChangeRegister} />
      )}
      {managing && (
        <ManagementScreen session={session} sync={sync} page={allowedPage(rights, managing.page)}
          openSessionId={cash.open?.id ?? null} onSaleAction={cash.open ? saleAction : null}
          onNavigate={navigate} onClose={closeManagement}
          onLogout={logoutFromManagement} />
      )}
    </ManageContext.Provider>
    </RightsProvider>
  );
}
