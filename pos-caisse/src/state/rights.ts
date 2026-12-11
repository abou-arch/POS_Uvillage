// Droits visibles à la caisse (contrat 0.18) : ce que chaque permission change à l'écran, dit en clair.
// Les codes, libellés, emplacements (« where ») et valeurs d'origine sont ceux du serveur (server/src/permissions.js) :
// un test du serveur vérifie qu'ils restent identiques, pour que la caisse et le back-office disent la même chose.
// Fonctions pures (le stockage est passé en paramètre) : tout est testé.
import { browserStorage, isRecord, readJson, writeJson } from '../lib/storage';
import type { Grant, PermissionLevel, Permissions, Role } from '../types';

/**
 * Effet d'un niveau refusé à la caisse :
 * - pin : l'opération se fait avec le PIN d'un responsable (« approval » comme « deny » : jamais de blocage hors ligne) ;
 * - strict : « approval » demande le PIN, « deny » retire l'action de l'écran ;
 * - server : faite en ligne et contrôlée par le serveur : sans le droit, l'action n'est pas affichée ;
 * - info : rien à faire à la caisse, seulement affiché dans « Mes droits ».
 */
export type RightKind = 'pin' | 'strict' | 'server' | 'info';

/** Ce que l'utilisateur voit : seul, seul et contrôlé ensuite, avec le PIN d'un responsable, ou pas du tout. */
export type RightState = 'alone' | 'review' | 'pin' | 'off';

export type RightGroup = 'Vente' | 'Caisse' | 'Stock et articles' | 'Clients' | 'Gestion';

export interface CaisseRight {
  code: string;
  label: string; // libellé du serveur et du back-office, mot pour mot
  where: string; // où l'utilisateur trouve l'action à la caisse
  kind: RightKind;
  group: RightGroup;
  defaults: [PermissionLevel, PermissionLevel, PermissionLevel]; // admin, manager, cashier : valeurs d'origine du serveur
}

const A: PermissionLevel = 'allow';
const P: PermissionLevel = 'approval';
const D: PermissionLevel = 'deny';

export const CAISSE_RIGHTS: CaisseRight[] = [
  { code: 'sale.discount', label: 'Remise au-delà du plafond du magasin', where: 'Champ « Remise » du panier, au-delà du plafond du magasin', kind: 'pin', group: 'Vente', defaults: [A, A, P] },
  { code: 'sale.out_of_stock', label: 'Vendre un article hors stock, même si le magasin ne l’autorise pas', where: 'Article en rupture ajouté au panier', kind: 'strict', group: 'Vente', defaults: [A, D, D] },
  { code: 'sale.cancel', label: 'Annuler une vente', where: 'Bouton « Tickets », puis « Annuler » sur la vente', kind: 'pin', group: 'Vente', defaults: [A, A, P] },
  { code: 'sale.refund', label: 'Faire un retour et rembourser', where: 'Bouton « Retour » en haut de l’écran', kind: 'pin', group: 'Vente', defaults: [A, A, P] },
  { code: 'sale.delete_held', label: 'Supprimer une vente en attente', where: 'Bouton « Liste d’attente », puis la corbeille', kind: 'pin', group: 'Vente', defaults: [A, A, P] },
  { code: 'breakline.pickup', label: 'Encaisser le retrait d’une précommande BreakLine', where: 'Code de la précommande tapé ou scanné dans le champ de scan', kind: 'server', group: 'Vente', defaults: [A, A, A] },
  { code: 'cash.movement', label: 'Sortie d’espèces', where: 'Bouton « Session », puis « Entrée / sortie d’espèces »', kind: 'pin', group: 'Caisse', defaults: [A, A, P] },
  { code: 'cash.close_gap', label: 'Clôturer avec un écart au-delà du seuil du magasin', where: 'Bouton « Session », puis « Fermer la caisse »', kind: 'pin', group: 'Caisse', defaults: [A, A, P] },
  { code: 'approval.grant', label: 'Donner son accord avec son PIN (responsable du magasin)', where: 'Fenêtre « Autorisation responsable » : votre nom et votre PIN', kind: 'info', group: 'Caisse', defaults: [A, A, D] },
  { code: 'stock.reception', label: 'Saisir un arrivage de marchandise', where: 'Bouton « Arrivage » en haut de l’écran', kind: 'server', group: 'Stock et articles', defaults: [A, A, A] },
  { code: 'stock.inventory', label: 'Faire un inventaire', where: 'Bouton « Recompter » en haut de l’écran, ou « Recompter maintenant » après une vente hors stock', kind: 'strict', group: 'Stock et articles', defaults: [A, A, D] },
  { code: 'stock.loss', label: 'Sortir du stock (perte, casse, périmé)', where: 'Bouton « Perte » en haut de l’écran', kind: 'strict', group: 'Stock et articles', defaults: [A, A, D] },
  { code: 'catalog.create', label: 'Créer un article', where: 'Bouton « Nouvel article », ou code-barres inconnu scanné', kind: 'server', group: 'Stock et articles', defaults: [A, A, A] },
  { code: 'catalog.barcode', label: 'Associer un code-barres à un article qui n’en a pas', where: 'Code-barres inconnu scanné : « Associer à un article »', kind: 'server', group: 'Stock et articles', defaults: [A, A, A] },
  { code: 'catalog.pin', label: 'Épingler des articles en tête de la grille de la caisse', where: 'Bouton « Épingler » au-dessus de la grille des articles', kind: 'server', group: 'Stock et articles', defaults: [A, A, D] },
  { code: 'catalog.online', label: 'Proposer un article en précommande sur BreakLine', where: 'Fenêtre « Nouvel article » : case « Proposer aussi en précommande »', kind: 'server', group: 'Stock et articles', defaults: [A, A, A] },
  { code: 'customer.create', label: 'Créer un client', where: 'Bouton « + » à côté du client', kind: 'server', group: 'Clients', defaults: [A, A, A] },
  { code: 'customer.special', label: 'Créer ou modifier un client spécial (remise)', where: 'Bouton étiquette à côté du client', kind: 'server', group: 'Clients', defaults: [A, A, D] },
  { code: 'customer.credit', label: 'Vendre à crédit', where: 'Bouton « Paiement mixte », moyen « Crédit »', kind: 'strict', group: 'Clients', defaults: [A, A, A] },
  { code: 'customer.payment', label: 'Encaisser le règlement d’une dette', where: 'Bouton « Règlement » en haut de l’écran', kind: 'strict', group: 'Clients', defaults: [A, A, A] },
  { code: 'backoffice.reports', label: 'Back-office : tableau de bord et rapports', where: 'Bouton « Gestion » : tableau de bord et rapports', kind: 'info', group: 'Gestion', defaults: [A, A, D] },
  { code: 'backoffice.sales', label: 'Back-office : ventes, retours et sessions de ses magasins', where: 'Bouton « Gestion » : sessions de caisse', kind: 'info', group: 'Gestion', defaults: [A, A, D] },
  { code: 'backoffice.access', label: 'Ouvrir le back-office', where: 'Back-office, à l’adresse /admin : même identifiant et mot de passe', kind: 'info', group: 'Gestion', defaults: [A, A, D] },
];

const BY_CODE = new Map(CAISSE_RIGHTS.map((r) => [r.code, r]));
export const caisseRight = (code: string) => BY_CODE.get(code);

const ROLE_INDEX: Record<Role, number> = { admin: 0, manager: 1, cashier: 2 };

/** Droits de l'utilisateur connecté : son rôle, et ses permissions si l'API les envoie (0.18). */
export interface Rights { role: Role; permissions?: Permissions }

/** Réglages du magasin qui changent un droit : vente hors stock permise à tous (0.11). */
export interface RightsContextData { storeAllowsOutOfStock?: boolean }

/** Permission qui s'applique : celle de l'API, sinon la valeur d'origine du rôle (API plus ancienne). */
export function grantOf(rights: Rights, code: string): Grant {
  if (rights.role === 'admin') return { level: 'allow', limits: {} };
  const sent = rights.permissions?.[code];
  if (sent) return sent;
  const right = BY_CODE.get(code);
  return { level: right ? right.defaults[ROLE_INDEX[rights.role]] : 'deny', limits: {} };
}

/** Ce que l'utilisateur voit pour ce code à la caisse. */
export function rightState(rights: Rights, code: string, context: RightsContextData = {}): RightState {
  if (code === 'sale.out_of_stock' && context.storeAllowsOutOfStock) return 'alone'; // le magasin le permet à tous
  const { level } = grantOf(rights, code);
  if (level === 'allow') return 'alone';
  if (level === 'allow_review') return 'review';
  const kind = BY_CODE.get(code)?.kind ?? 'server';
  if (kind === 'pin') return 'pin';
  if (kind === 'strict') return level === 'approval' ? 'pin' : 'off';
  return 'off';
}

/** Visible à l'écran : faite seule ou avec un PIN. */
export const rightVisible = (state: RightState) => state !== 'off';

/**
 * Montant au-delà de la limite de la permission (max_amount, en centimes) : même permise seule, l'opération demande
 * alors le PIN d'un responsable, comme le serveur le contrôle (annulation, retour, sortie, crédit, règlement).
 */
export function overAmountLimit(rights: Rights, code: string, amount: number): boolean {
  if (rights.role === 'admin') return false;
  const max = grantOf(rights, code).limits?.max_amount;
  return Number.isSafeInteger(max) && amount > (max as number);
}

/** Limite de quantité de la permission (max_quantity), ou null s'il n'y en a pas (administrateur : jamais). */
export function quantityLimit(rights: Rights, code: string): number | null {
  if (rights.role === 'admin') return null;
  const max = grantOf(rights, code).limits?.max_quantity;
  return Number.isSafeInteger(max) ? (max as number) : null;
}

/** Quantité au-delà de la limite de la permission (max_quantity, en unités ou en grammes pour le poids). */
export function overQuantityLimit(rights: Rights, code: string, quantity: number): boolean {
  if (rights.role === 'admin') return false;
  const max = grantOf(rights, code).limits?.max_quantity;
  return Number.isSafeInteger(max) && quantity > (max as number);
}

const formatCents = (cents: number) => `${Math.trunc(cents / 100)},${String(cents % 100).padStart(2, '0')} DH`;

/** Limites en clair : « jusqu'à 200,00 DH », « jusqu'à 10 % », « jusqu'à 50 unités » ; null sans limite. */
export function limitsText(grant: Grant): string | null {
  const l = grant.limits ?? {};
  const parts = [
    ...(Number.isSafeInteger(l.max_amount) ? [formatCents(l.max_amount as number)] : []),
    ...(Number.isSafeInteger(l.max_percent) ? [`${l.max_percent} %`] : []),
    ...(Number.isSafeInteger(l.max_quantity) ? [`${l.max_quantity} unités`] : []),
  ];
  return parts.length ? `jusqu’à ${parts.join(' et ')}` : null;
}

export const STATE_TEXT: Record<RightState, string> = {
  alone: 'Vous le faites seul',
  review: 'Vous le faites seul ; un responsable le verra ensuite',
  pin: 'Avec le PIN d’un responsable',
  off: 'Non autorisé : demandez-le à l’administrateur',
};

export interface RightLine { code: string; label: string; where: string; group: RightGroup; state: RightState; text: string }

/** Une ligne de « Mes droits » : l'état en clair, avec la limite s'il y en a une (« seul jusqu'à 200,00 DH, au-delà PIN »). */
export function rightLine(rights: Rights, right: CaisseRight, context: RightsContextData = {}, discountLimit: string | null = null): RightLine {
  const state = rightState(rights, right.code, context);
  let text = STATE_TEXT[state];
  const limit = state === 'alone' || state === 'review' ? limitsText(grantOf(rights, right.code)) : null;
  if (limit) text = `${text} ${limit} ; au-delà, avec le PIN d’un responsable`;
  if (right.code === 'sale.discount' && state === 'pin' && discountLimit) {
    text = `Seul jusqu’au plafond du magasin (${discountLimit}) ; au-delà, avec le PIN d’un responsable`;
  }
  if (right.code === 'sale.out_of_stock' && context.storeAllowsOutOfStock) text = 'Vous le faites seul : le magasin le permet à tous';
  if (right.code === 'approval.grant') text = state === 'off' ? 'Non : vous ne donnez pas d’accord' : 'Oui : votre nom apparaît dans la fenêtre d’autorisation';
  if (right.kind === 'info' && right.group === 'Gestion' && right.code !== 'approval.grant') text = state === 'off' ? 'Non ouvert' : 'Ouvert';
  return { code: right.code, label: right.label, where: right.where, group: right.group, state, text };
}

/** Tous les droits de la caisse, par groupe, pour la fenêtre « Mes droits ». */
export function rightsSummary(rights: Rights, context: RightsContextData = {}, discountLimit: string | null = null): RightLine[] {
  return CAISSE_RIGHTS.map((r) => rightLine(rights, r, context, discountLimit));
}

// --- Droits qui ont changé (bandeau « nouveaux droits ») -------------------------------------------------

const RANK: Record<RightState, number> = { off: 0, pin: 1, review: 2, alone: 3 };

/** Photo des droits, sans les réglages du magasin : ce que l'administrateur a donné à la personne. */
export type RightsSnapshot = Record<string, RightState>;

export function snapshotOf(rights: Rights): RightsSnapshot {
  return Object.fromEntries(CAISSE_RIGHTS.map((r) => [r.code, rightState(rights, r.code)]));
}

export interface RightChange { code: string; label: string; where: string; before: RightState; after: RightState }

/** Droits gagnés (plus de liberté) et retirés (moins) depuis la dernière photo vue. */
export function rightsChanges(before: RightsSnapshot, after: RightsSnapshot): { gained: RightChange[]; lost: RightChange[] } {
  const gained: RightChange[] = [];
  const lost: RightChange[] = [];
  for (const r of CAISSE_RIGHTS) {
    const was = before[r.code];
    const now = after[r.code];
    if (!was || !now || RANK[was] === RANK[now]) continue;
    const change = { code: r.code, label: r.label, where: r.where, before: was, after: now };
    (RANK[now] > RANK[was] ? gained : lost).push(change);
  }
  return { gained, lost };
}

const STATES: RightState[] = ['alone', 'review', 'pin', 'off'];
const snapshotKey = (userId: string, storeId: string) => `pos.rights.${userId}.${storeId}`;

/** Dernière photo vue par cette personne dans ce magasin ; null la première fois (rien à annoncer). */
export function loadSnapshot(userId: string, storeId: string, storage = browserStorage()): RightsSnapshot | null {
  const saved = readJson(snapshotKey(userId, storeId), storage);
  if (!isRecord(saved)) return null;
  const clean = Object.entries(saved).filter(([, v]) => STATES.includes(v as RightState));
  return clean.length ? Object.fromEntries(clean) as RightsSnapshot : null;
}

export const saveSnapshot = (userId: string, storeId: string, snapshot: RightsSnapshot, storage = browserStorage()) =>
  writeJson(snapshotKey(userId, storeId), snapshot, storage);
