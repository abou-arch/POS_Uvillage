// Remise à zéro avant ouverture (back-office, contrat 0.16) : le serveur augmente sa « génération » de données. La caisse
// la compare à la sienne au début de chaque synchro, AVANT d'envoyer sa file : si elle a changé, les ventes de test
// gardées sur ce poste (file d'envoi, journal, sessions, retours, règlements, paniers en attente, compteurs de tickets)
// sont effacées, pour qu'aucune ne reparte au serveur. Le catalogue, les clients et les responsables restent.
import { api } from '../api/client';
import { db } from './db';

const KEY = 'dataGeneration';
const LOCAL_PREFIXES = ['pos.lastReceipt.', 'pos.ticketCounter.'];
const META_PREFIXES = ['ticketCounter.', 'refundCounter.'];

/**
 * Génération lue sur le serveur ; true si les données de test de ce poste viennent d'être effacées.
 * `prefetched` : réglages du magasin déjà lus pendant cette synchro (une seule requête pour les deux usages).
 */
export async function checkDataReset(storeId: string, prefetched?: unknown): Promise<boolean> {
  const settings = (prefetched !== undefined ? prefetched : await api.storeSettings(storeId)) as { data_generation?: unknown } | null;
  const generation = settings?.data_generation;
  if (typeof generation !== 'number' || !Number.isInteger(generation)) return false; // serveur plus ancien
  const mine = (await db.meta.get(KEY))?.value;
  if (mine === generation) return false;
  if (mine === undefined && generation === 0) {
    await db.meta.put({ key: KEY, value: generation }); // première fois : rien n'a été effacé
    return false;
  }
  await wipeSalesData(generation);
  return true;
}

/** Efface les données de vente de ce poste et retient la génération du serveur. */
export async function wipeSalesData(generation: number): Promise<void> {
  await db.transaction('rw', [db.outbox, db.held, db.cash_sessions, db.cash_movements, db.journal, db.refunds, db.customer_payments, db.meta], async () => {
    await Promise.all([
      db.outbox.clear(), db.held.clear(), db.cash_sessions.clear(), db.cash_movements.clear(), db.journal.clear(),
      db.refunds.clear(), db.customer_payments.clear(),
    ]);
    const keys = (await db.meta.toCollection().primaryKeys()) as string[];
    await db.meta.bulkDelete(keys.filter((k) => META_PREFIXES.some((p) => k.startsWith(p))));
    await db.meta.put({ key: KEY, value: generation });
  });
  try {
    for (const k of Object.keys(localStorage)) if (LOCAL_PREFIXES.some((p) => k.startsWith(p))) localStorage.removeItem(k);
    localStorage.setItem('pos.dataReset', new Date().toISOString());
  } catch {
    // stockage du navigateur indisponible : le journal de la caisse est déjà vide
  }
}
