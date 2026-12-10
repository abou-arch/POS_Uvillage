// Sessions de caisse dans IndexedDB (§9) : chaque opération est écrite sur la caisse ET mise dans l'outbox, dans la
// même transaction. Tout marche hors ligne ; l'envoi à l'API suit, dans l'ordre (sync/sync.ts).
import { api } from '../api/client';
import { TIME_ZONE, type StoreInfo } from '../config/store';
import {
  claimedSession, closedSession, isLocalMovement, isLocalSession, openedSession, sessionsToPrune, type LocalCashMovement, type LocalCashSession,
} from '../lib/cashSession';
import { isRefund } from '../lib/buildRefund';
import { isLocalCustomerPayment, type LocalCustomerPayment } from '../lib/customerPayment';
import type { ReleaseBlock } from '../lib/registers';
import { buildSessionReceipt, type ReceiptData, type SessionReceipt } from '../lib/receipt';
import { isSale } from '../state/sales';
import { closeKey, isOutboxItem, itemSession } from '../sync/sync';
import type { CashMovement, CashSession, CashSessionClosing, CashSessionOpening, Refund, Sale } from '../types';
import { db } from './db';
import { useLiveQuery } from './useLiveQuery';
import { enqueue, SessionNotOpenError } from './outbox';

/** Ouvre une session. Refusé si une session est déjà ouverte sur cette caisse (une seule à la fois, §9). */
export async function openCashSession(opening: CashSessionOpening, openerName: string): Promise<void> {
  await db.transaction('rw', [db.cash_sessions, db.outbox], async () => {
    const sessions = await db.cash_sessions.where('register_id').equals(opening.register_id).toArray();
    if (sessions.some((s) => s.status === 'open')) throw new Error('Une session est déjà ouverte sur cette caisse.');
    await db.cash_sessions.add(openedSession(opening, openerName));
    await enqueue({ kind: 'session_open', id: opening.id, opening });
  });
  void pruneOldSessions().catch(() => {}); // ménage au mieux : il ne doit jamais bloquer l'ouverture
}

/** Entrée ou sortie d'espèces, dans la session ouverte. Renvoie le mouvement tel qu'il est gardé (pour son ticket). */
export async function recordCashMovement(
  movement: CashMovement, cashierName: string, approverName: string | null = null,
): Promise<LocalCashMovement> {
  const local: LocalCashMovement = { ...movement, cashier_name: cashierName, approver_name: approverName };
  await db.transaction('rw', [db.cash_sessions, db.cash_movements, db.outbox], async () => {
    if ((await db.cash_sessions.get(movement.session_id))?.status !== 'open') throw new SessionNotOpenError();
    await db.cash_movements.add(local);
    await enqueue({ kind: 'cash_movement', id: movement.id, movement });
  });
  return local;
}

/** Clôture : la session est marquée clôturée sur la caisse et la clôture part en dernier dans l'outbox. */
export async function closeCashSession(
  sessionId: string, closing: CashSessionClosing, closerName: string, approverName: string | null = null,
): Promise<void> {
  await db.transaction('rw', [db.cash_sessions, db.outbox], async () => {
    const session = await db.cash_sessions.get(sessionId);
    if (!session || session.status !== 'open') throw new SessionNotOpenError();
    await db.cash_sessions.put(closedSession(session, closing, closerName, approverName));
    await enqueue({ kind: 'session_close', id: closeKey(sessionId), session_id: sessionId, closing });
  });
}

/** sales : toutes les ventes de la session, annulées comprises (les calculs les écartent, §5). */
export interface CashSessionData { sales: Sale[]; movements: LocalCashMovement[]; refunds: Refund[]; payments: LocalCustomerPayment[] }

/** Ventes, retours, règlements et mouvements enregistrés dans une session (pour le rapport et l'attendu de la clôture). */
export async function cashSessionData(sessionId: string): Promise<CashSessionData> {
  const [journal, movements, refunds, payments] = await Promise.all([
    db.journal.where('session_id').equals(sessionId).toArray(),
    db.cash_movements.where('session_id').equals(sessionId).toArray(),
    db.refunds.where('session_id').equals(sessionId).toArray(),
    db.customer_payments.where('session_id').equals(sessionId).toArray(),
  ]);
  const byDate = (a: { created_at: string }, b: { created_at: string }) => a.created_at.localeCompare(b.created_at);
  return {
    sales: journal.map((row) => row.sale).filter(isSale).sort(byDate),
    movements: movements.filter(isLocalMovement),
    refunds: refunds.map((row) => row.refund).filter(isRefund).sort(byDate),
    payments: payments.filter(isLocalCustomerPayment).sort(byDate),
  };
}

/** Tickets de la session (vente, caissier et client), pour les retrouver et les réimprimer. Une ligne abîmée est écartée. */
export async function sessionReceipts(sessionId: string): Promise<ReceiptData[]> {
  const rows = await db.journal.where('session_id').equals(sessionId).toArray();
  return rows.filter((row) => isSale(row.sale)).map(({ sale, cashier, customer }) => ({ sale, cashier, customer }));
}

/** Les sessions clôturées depuis plus de 31 jours et entièrement envoyées quittent le poste, avec leurs ventes et retours. */
export async function pruneOldSessions(now = new Date()): Promise<void> {
  const sessions = (await db.cash_sessions.toArray()).filter(isLocalSession);
  const pending = new Set((await db.outbox.toArray()).filter(isOutboxItem).map(itemSession));
  const ids = sessionsToPrune(sessions, now, pending);
  if (ids.length === 0) return;
  await db.transaction('rw', [db.cash_sessions, db.cash_movements, db.journal, db.refunds, db.customer_payments], async () => {
    await db.journal.where('session_id').anyOf(ids).delete();
    await db.refunds.where('session_id').anyOf(ids).delete();
    await db.customer_payments.where('session_id').anyOf(ids).delete();
    await db.cash_movements.where('session_id').anyOf(ids).delete();
    await db.cash_sessions.bulkDelete(ids);
  });
}

/** Sessions de cette caisse : celle qui est ouverte, la dernière clôturée ; se met à jour à chaque changement. */
export function useCashSessions(registerId: string) {
  const query = useLiveQuery(() => db.cash_sessions.where('register_id').equals(registerId).toArray(), [registerId], []);
  const sessions = query.value.filter(isLocalSession);
  const closed = sessions.filter((s) => s.status === 'closed').sort((a, b) => (b.closed_at ?? '').localeCompare(a.closed_at ?? ''));
  return {
    loaded: query.loaded,
    storageError: query.error !== null,
    open: sessions.find((s) => s.status === 'open') ?? null,
    lastClosed: closed[0] ?? null,
    /** Lignes illisibles (autre version de la caisse) : ni utilisées ni effacées. */
    unreadable: query.value.length - sessions.length,
  };
}

/**
 * Session ouverte côté serveur que ce poste ne connaît pas (ouverte sur un autre poste, ou données du poste
 * effacées) : la caisse n'en ouvre pas une deuxième (§9). Une session que le poste connaît (clôture pas encore
 * envoyée, par exemple) ne bloque rien. Lève une erreur si l'API ne répond pas.
 */
export async function unknownServerSession(registerId: string): Promise<CashSession | null> {
  const { session } = await api.currentCashSession(registerId);
  if (!session || typeof session.id !== 'string') return null;
  return (await db.cash_sessions.get(session.id)) ? null : session;
}

/**
 * Pour le choix de la caisse : ce poste a-t-il lui-même une session ouverte sur cette caisse ? Alors elle n'est pas
 * « occupée » pour lui : il doit pouvoir y revenir (ventes à envoyer, clôture), même si le serveur en connaît une autre.
 */
export async function hasLocalOpenSession(registerId: string): Promise<boolean> {
  const rows = await db.cash_sessions.where('register_id').equals(registerId).toArray();
  return rows.some((s) => s.status === 'open');
}

/**
 * Pourquoi la caisse n'est pas libérée (null = rien à libérer, ou libérée) : pending = des opérations de la session ne
 * sont pas encore reçues par le serveur (hors ligne, ou refusées) ; held = des ventes en attente sont gardées sur ce
 * poste, un autre poste ne les verrait pas ; offline = le serveur n'a pas répondu à la libération.
 *
 * Déconnexion : le poste lâche la session ouverte de sa caisse pour qu'un autre poste la reprenne (contrat 0.15). Seulement
 * quand le serveur a tout reçu : la session quitte alors ce poste (ses ventes sont sur le serveur), sinon elle reste ici,
 * rien n'est perdu. `flush` envoie la file et attend la fin de l'envoi.
 */
export async function releaseOpenSession(registerId: string, flush: () => Promise<void>): Promise<ReleaseBlock | null> {
  const open = (await db.cash_sessions.where('register_id').equals(registerId).toArray()).find((s) => s.status === 'open');
  if (!open) return null;
  if ((await db.held.where('register_id').equals(registerId).count()) > 0) return 'held';
  await flush().catch(() => {});
  const waiting = (await db.outbox.toArray()).filter(isOutboxItem).some((item) => itemSession(item) === open.id);
  if (waiting) return 'pending';
  try {
    await api.releaseCashSession(open.id);
  } catch {
    return 'offline';
  }
  await forgetSession(open.id);
  return null;
}

/** La session et ce qui y a été enregistré quittent le poste : le serveur a tout (libération, contrat 0.15). */
async function forgetSession(sessionId: string): Promise<void> {
  await db.transaction('rw', [db.cash_sessions, db.cash_movements, db.journal, db.refunds, db.customer_payments], async () => {
    await db.journal.where('session_id').equals(sessionId).delete();
    await db.refunds.where('session_id').equals(sessionId).delete();
    await db.customer_payments.where('session_id').equals(sessionId).delete();
    await db.cash_movements.where('session_id').equals(sessionId).delete();
    await db.cash_sessions.delete(sessionId);
  });
}

/**
 * Reprise d'une session libérée par un autre poste (contrat 0.15) : elle s'ouvre ici avec les attendus calculés par le
 * serveur. Si elle ne peut pas être gardée sur ce poste, elle est relâchée pour qu'un autre poste puisse la reprendre.
 */
export async function claimCashSession(sessionId: string): Promise<void> {
  const { session, expected } = await api.claimCashSession(sessionId);
  const local = claimedSession(session, expected);
  try {
    if (!local) throw new Error('Réponse du serveur inutilisable : session non reprise.');
    await db.transaction('rw', [db.cash_sessions], async () => {
      const sessions = await db.cash_sessions.where('register_id').equals(local.register_id).toArray();
      if (sessions.some((s) => s.status === 'open')) throw new Error('Une session est déjà ouverte sur cette caisse.');
      await db.cash_sessions.put(local);
    });
  } catch (err) {
    await api.releaseCashSession(sessionId).catch(() => {});
    throw err;
  }
}

/** Rapport 80 mm d'une session, avec ce qui est enregistré sur la caisse à cet instant (et ce qui reste à envoyer). */
export async function sessionReceipt(session: LocalCashSession, registerName: string, store: StoreInfo): Promise<SessionReceipt> {
  const [{ sales, movements, refunds, payments }, outbox] = await Promise.all([cashSessionData(session.id), db.outbox.toArray()]);
  const pending = outbox.filter(isOutboxItem).filter((item) => itemSession(item) === session.id).length;
  return buildSessionReceipt({
    session, sales, movements, refunds, payments, registerName, printedAt: new Date(), store, timeZone: TIME_ZONE, pending,
  });
}
