import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import { cleanFeatures } from '../state/features';
import { FeaturesContext } from './featuresContext';
import { storeInfo, TIME_ZONE } from '../config/store';
import { autoPrintsDocuments, autoPrintsSale, cleanPrinting } from '../lib/printing';
import { cleanRounding } from '../lib/roundingRule';
import { play, setSoundOn, soundOn } from '../lib/sound';
import { useApprovers } from '../db/approvers';
import { useBarcodeRules } from '../db/barcodeRules';
import { useRights, useStoreSettings } from '../db/storeSettings';
import { useClockCheck } from '../state/useClockCheck';
import { cachedProducts } from '../db/catalog';
import { cashSessionData, closeCashSession, recordCashMovement, sessionReceipt } from '../db/cashSessions';
import { db } from '../db/db';
import { legacyUnreadable } from '../db/migrate';
import { recordCancel, recordCustomerPayment, recordRefund, recordSale, SessionNotOpenError } from '../db/outbox';
import { useLiveQuery } from '../db/useLiveQuery';
import { buildRefund, mergeRefunds, RefundError } from '../lib/buildRefund';
import { buildSale, type SaleInput } from '../lib/buildSale';
import { cancelBlocker, cancelGiveBack, CancelError } from '../lib/cancelSale';
import {
  buildClosing, buildMovement, closeBlocker, countedSales, methodCounts, overThreshold, sessionExpected, type Counted,
  type LocalCashMovement, type LocalCashSession,
} from '../lib/cashSession';
import { buildCustomerPayment, type LocalCustomerPayment } from '../lib/customerPayment';
import {
  buildMovementReceipt, buildPaymentReceipt, buildReceipt, buildRefundReceipt, type ReceiptData, type RefundReceiptData,
} from '../lib/receipt';
import { formatMad, saleTotals } from '../lib/totals.js';
import { formatQuantity } from '../lib/units';
import { METHOD_LABELS } from '../state/payment';
import { uuidv4 } from '../lib/uuid';
import { actionStockError, cartReducer, cartStockError, emptyCart, pickupError, type CartAction } from '../state/cart';
import { api, ApiError } from '../api/client';
import { cleanNote, holdCart, refreshFromCatalog } from '../state/held';
import { loadLastReceipt, saveLastReceipt } from '../state/lastReceipt';
import {
  closingNeedsApproval, discountNeedsApproval, discountsOverLimit, hasRight, limitLabel, needsApproval, type GuardedAction,
} from '../state/permissions';
import type { LastSale } from '../state/sales';
import { closingThreshold, discountLimits, loginAllowsOutOfStock, placeOf } from '../state/session';
import { quantityLimit, rightState } from '../state/rights';
import { soldBeyondStock } from '../state/stockCount';
import { firstName, grantDoneText, grantOffer } from '../state/grantRight';
import { loadCartWidth, saveCartWidth } from '../state/layout';
import { markRotatingDone, rotatingDone, rotatingQueue, rotatingText, type RotatingSuggestion } from '../state/rotatingCount';
import { RightMark } from './rights';
import { useRight } from './rightsContext';
import { useHeldSales } from '../state/useHeldSales';
import { TOAST_MS, useAutoDismiss } from '../state/useAutoDismiss';
import { usePrint } from '../state/usePrint';
import type { SyncState } from '../sync/useSync';
import type { Approver, CashCountLine, CashMovementType, CreatedProduct, Payment, Product, Sale, Session } from '../types';
import { ApprovalModal } from './ApprovalModal';
import { CancelSaleModal } from './CancelSaleModal';
import { CustomerPaymentModal, type PaymentChoice } from './CustomerPaymentModal';
import type { SaleRequest } from './management/shared';
import { Cart } from './Cart';
import { CashMovementModal } from './CashMovementModal';
import { CloseSessionModal } from './CloseSessionModal';
import { HeldListModal } from './HeldListModal';
import { TopActions } from './TopActions';
import { RefundModal, type RefundChoice } from './RefundModal';
import { NewProductModal } from './NewProductModal';
import { ReceptionModal } from './ReceptionModal';
import { StockCountModal } from './StockCountModal';
import { StockLossModal } from './StockLossModal';
import { Splitter } from './Splitter';
import { ReservedModal } from './ReservedModal';
import { useReservations } from '../db/reservations';
import { useBreaklineOrders } from '../db/breaklineOrders';
import { OrdersModal } from './OrdersModal';
import { reservedConflict, type ReservedConflict } from '../state/reserved';
import { ProductGrid } from './ProductGrid';
import { returnsToScan } from '../lib/scanKeys';
import { SessionModal } from './SessionModal';
import { PrintSheet } from './Ticket';
import { SyncBanners, TopBar } from './TopBar';
import { TicketsModal } from './TicketsModal';
import { WeightModal } from './WeightModal';
import { Icon } from './ui';

type SessionView = 'menu' | 'movement' | 'close';

/** Qui a autorisé (§11) : un responsable, ou personne quand l'utilisateur connecté n'en a pas besoin. */
interface Approval { approvedBy: string | null; approverName: string | null }

/** Fenêtre d'autorisation ouverte : l'opération, ce qu'elle concerne, et la suite (null = annulée). */
interface ApprovalRequest {
  action: GuardedAction;
  detail: string | null;
  grantFor: string | null; // prénom proposé sur « Laisser … le faire seul à l'avenir » (0.21)
  resolve: (approver: Approver | null, grantPin: string | null) => void;
}

const storageMessage = (e: unknown, otherwise: string) => (e instanceof SessionNotOpenError ? e.message : otherwise);

export function PosScreen({ session, cashSession, sync, unreadableSessions, request = null, onClosed, onLogout }: {
  session: Session;
  cashSession: LocalCashSession;
  sync: SyncState;
  unreadableSessions: number;
  request?: SaleRequest | null; // retour ou annulation demandés depuis la Gestion
  onClosed: (sessionId: string) => void;
  onLogout: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [cart, dispatch] = useReducer(cartReducer, emptyCart);
  const [lastSale, setLastSale] = useState<Sale | null>(null);
  const [showHeld, setShowHeld] = useState(false);
  const [showOrders, setShowOrders] = useState(false);
  const [receiving, setReceiving] = useState(false); // arrivage d'un fournisseur (contrat 0.14)
  // « Recompter » (0.19) : null fermé ; sinon les articles à recompter d'office (vide : au choix du caissier).
  const [counting, setCounting] = useState<Product[] | null>(null);
  const [losing, setLosing] = useState(false);
  // Partage encaissement / articles choisi sur ce poste (barre à tirer) ; null : partage d'origine.
  const [cartWidth, setCartWidth] = useState<number | null>(() => loadCartWidth());
  const mainRef = useRef<HTMLElement>(null);
  function resizeCart(width: number | null, done: boolean) {
    // Pendant le glissement, seule la variable CSS bouge : l'écran ne se recalcule pas à chaque pixel.
    if (width === null) mainRef.current?.style.removeProperty('--cart-w');
    else mainRef.current?.style.setProperty('--cart-w', `${width}px`);
    if (!done) return;
    setCartWidth(width);
    saveCartWidth(width);
  }
  const [recountAsk, setRecountAsk] = useState<Product[]>([]); // vendus au-delà du stock : « Recompter maintenant »
  const [rotating, setRotating] = useState<RotatingSuggestion[]>([]); // comptage tournant proposé à l'ouverture (0.22)
  // Pièce réservée en ligne demandée au comptoir : l'action attend la confirmation du caissier (contrat 0.14).
  const [reservedAsk, setReservedAsk] = useState<{ action: CartAction; conflict: ReservedConflict } | null>(null);
  const [sessionView, setSessionView] = useState<SessionView | null>(null);
  const [resumeNotice, setResumeNotice] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<string | null>(null); // numéro du ticket à retourner ('' : à taper)
  const [showTickets, setShowTickets] = useState(false);
  const [refundDone, setRefundDone] = useState<RefundReceiptData | null>(null); // dernier retour : message et réimpression
  const [cancelling, setCancelling] = useState<ReceiptData | null>(null); // vente dont l'annulation est demandée
  const [cancelDone, setCancelDone] = useState<ReceiptData | null>(null); // dernière vente annulée : ce qu'on rend
  const [paying, setPaying] = useState(false); // fenêtre du règlement d'un client
  const [paymentDone, setPaymentDone] = useState<LocalCustomerPayment | null>(null); // dernier règlement : reçu
  // Demande venue de la Gestion : traitée une fois. Celle qui existait déjà au montage (session précédente) est ignorée.
  const [seenRequest, setSeenRequest] = useState(request);
  if (request && request !== seenRequest) {
    setSeenRequest(request);
    setRefundDone(null);
    setCancelDone(null);
    if (request.kind === 'refund') setRefunding(request.data.sale.number);
    else setCancelling(request.data);
  }
  const held = useHeldSales(session.registerId);
  const [receipt, setReceipt] = useState(() => loadLastReceipt(session.registerId));
  const { doc, print } = usePrint();
  const [legacy] = useState(() => legacyUnreadable(session.registerId));
  const checkingOut = useRef(false); // un double appui sur F4 ne crée pas deux ventes
  const [approval, setApproval] = useState<ApprovalRequest | null>(null);
  const approvers = useApprovers(session.storeId);
  const barcodeRules = useBarcodeRules(session.storeId);
  const reservations = useReservations(session.storeId);
  // Droits du caissier (§11, contrat 0.18) : permissions relues à chaque synchro, sinon la règle du rôle.
  const rights = useRights(session);
  // Vente hors stock (contrat 0.11, 0.18) : réglage et permissions relus à chaque synchro, sinon ceux de la connexion.
  const storeSettings = useStoreSettings(session.storeId);
  const printing = cleanPrinting(storeSettings?.printing);
  const rounding = cleanRounding(storeSettings?.rounding); // arrondi des espèces (0.26)

  // Sons (interface pour qui ne lit pas) : bip quand le panier grandit, son grave à chaque message d'erreur,
  // trois notes quand la vente est encaissée. Bouton haut-parleur pour les couper sur ce poste.
  const [sound, setSound] = useState(soundOn);
  const toggleSound = () => { setSoundOn(!sound); setSound(!sound); };
  const cartSize = cart.lines.reduce((n, l) => n + l.quantity, 0);
  const previousSize = useRef(cartSize);
  useEffect(() => {
    if (cartSize > previousSize.current) play('add');
    previousSize.current = cartSize;
  }, [cartSize]);
  useEffect(() => { if (error) play('error'); }, [error]);
  useEffect(() => { if (lastSale) play('done'); }, [lastSale]);
  // Données de fuseau du navigateur dépassées : heures des tickets décalées (lib/clock.ts).
  const clockWrong = useClockCheck(TIME_ZONE);
  // Permis à tous si le magasin l'autorise, sinon à qui a la permission sale.out_of_stock (0.18) : seul, ou avec le PIN
  // d'un responsable au paiement (niveau « approval »). Refusé : l'article en rupture n'entre pas au panier.
  const outOfStock = rightState(rights, 'sale.out_of_stock',
    { storeAllowsOutOfStock: storeSettings?.allow_out_of_stock ?? loginAllowsOutOfStock(session) });
  const allowOutOfStock = outOfStock !== 'off';
  const reception = useRight('stock.reception');
  const inventory = useRight('stock.inventory');
  const lossRight = useRight('stock.loss');
  // Comptage tournant (0.22) : une fois par session de caisse, en ligne, à qui peut recompter (seul ou avec un PIN).
  const rotatingAsked = useRef(false);
  const features = useMemo(() => cleanFeatures(storeSettings?.features), [storeSettings?.features]);
  const canAskRotating = features.count && inventory.visible && sync.connection === 'online';
  useEffect(() => {
    if (!canAskRotating || rotatingAsked.current || rotatingDone(cashSession.id)) return;
    rotatingAsked.current = true;
    api.stockCountSuggestions(session.storeId).then((r) => setRotating(r.items)).catch(() => { rotatingAsked.current = false; });
  }, [canAskRotating, cashSession.id, session.storeId]);
  const customerPayment = useRight('customer.payment');
  const pickupRight = useRight('breakline.pickup');
  const breaklineOrders = useBreaklineOrders(session.storeId);
  // Fenêtre « Nouvel article » ; barcode : code scanné inconnu, repris dans la fiche.
  const [creatingProduct, setCreatingProduct] = useState<{ barcode: string } | null>(null);
  const [rightDone, setRightDone] = useState<{ text: string; ok: boolean } | null>(null); // droit donné depuis la caisse (0.21)
  const [productDone, setProductDone] = useState<CreatedProduct | null>(null); // article créé : stock de départ annoncé
  // Notifications qui disparaissent seules : réussite 8 s, erreur 10 s, prix changés à la reprise 15 s.
  useAutoDismiss(error, () => setError(null), TOAST_MS.error);
  useAutoDismiss(resumeNotice, () => setResumeNotice(null), TOAST_MS.notice);
  useAutoDismiss(refundDone, () => setRefundDone(null), TOAST_MS.done);
  useAutoDismiss(cancelDone, () => setCancelDone(null), TOAST_MS.done);
  useAutoDismiss(rightDone, () => setRightDone(null), TOAST_MS.done);
  useAutoDismiss(productDone, () => setProductDone(null), TOAST_MS.done);
  useAutoDismiss(paymentDone, () => setPaymentDone(null), TOAST_MS.done);
  const [weighing, setWeighing] = useState<Product | null>(null); // article au poids dont le caissier tape le poids
  const limits = discountLimits(session);
  const role = rights;
  // Remises d'un caissier au-delà du plafond (§11) : signalées dans le panier, autorisées par un responsable au paiement.
  const overLimit = needsApproval(role, 'discount') ? discountsOverLimit(cart, limits) : null;
  const discountApproval = discountNeedsApproval(role, cart, limits);

  /**
   * Autorisation d'un responsable (§11) pour une opération d'un caissier. Un manager ou un admin connecté n'en a pas
   * besoin, ni une opération qui reste dans les droits du caissier (required = false) : la fenêtre ne s'ouvre pas et
   * rien n'est enregistré dans approved_by. Renvoie null si elle est annulée.
   */
  // `force` : PIN demandé quel que soit le droit (quantité au-delà de la limite de l'utilisateur).
  function authorize(action: GuardedAction, detail: string | null, required = true, amount?: number, force = false): Promise<Approval | null> {
    if (!force && (!required || !needsApproval(role, action, amount))) return Promise.resolve({ approvedBy: null, approverName: null });
    const grantCode = force ? null : grantOffer(rights, action, sync.connection !== 'offline');
    return new Promise((resolve) => {
      setApproval({
        action, detail, grantFor: grantCode ? firstName(session.user.name) : null,
        resolve: (approver, grantPin) => {
          setApproval(null);
          if (approver && grantCode && grantPin) void giveRight(grantCode, approver, grantPin);
          resolve(approver ? { approvedBy: approver.user_id, approverName: approver.name } : null);
        },
      });
    });
  }

  // « Laisser [Prénom] le faire seul à l'avenir » : le serveur revérifie le PIN, puis donne le droit (administrateur) ou
  // envoie la demande à l'administrateur. L'opération en cours est déjà autorisée, quoi qu'il réponde.
  async function giveRight(code: string, approver: Approver, pin: string) {
    try {
      const res = await api.requestPermission({ id: uuidv4(), store_id: session.storeId, code, approver_id: approver.user_id, pin });
      setRightDone({ text: grantDoneText(res, firstName(session.user.name)), ok: res.status === 'granted' });
      if (res.status === 'granted') sync.sync(true); // le nouveau droit arrive avec les réglages du magasin
    } catch (err) {
      setRightDone({ text: `Droit non donné : ${err instanceof ApiError ? err.message : 'serveur injoignable, réessayez la prochaine fois.'}`, ok: false });
    }
  }

  // Le cache s'affiche tout de suite ; la synchro le met à jour en arrière-plan, et la grille suit.
  const products = useLiveQuery(() => cachedProducts(session.storeId), [session.storeId], []);
  const categories = useLiveQuery(() => db.categories.toArray(), [], []).value;
  const brands = useLiveQuery(() => db.brands.toArray(), [], []).value;
  // Ventes et mouvements de la session, relus à chaque changement : l'attendu est toujours à jour.
  const sessionData = useLiveQuery(
    () => cashSessionData(cashSession.id), [cashSession.id], { sales: [], movements: [], refunds: [], payments: [] },
  );
  const { sales, movements, refunds, payments } = sessionData.value;
  const expected = sessionExpected(cashSession, sales, movements, refunds, payments);
  const counted = countedSales(sales); // les ventes annulées ne comptent pas (§5)
  const sessionReady = sessionData.loaded && sessionData.error === null; // l’attendu n’est juste qu’une fois tout relu

  const { storeName, registerName } = placeOf(session);
  const store = storeInfo(session.storeId, storeName);

  const printSale = (data: ReceiptData, copy: boolean) => print({ kind: 'sale', receipt: buildReceipt(data, store, TIME_ZONE), copy });
  // Dernier ticket : pas encore imprimé (sous le seuil, 0.25), il sort en original ; sinon en duplicata.
  function printLast() {
    if (!receipt) return;
    if (receipt.printed !== false) return printSale(receipt, true);
    const done = { ...receipt, printed: true };
    saveLastReceipt(session.registerId, done);
    setReceipt(done);
    printSale(done, false);
  }
  const printRefund = (data: RefundReceiptData, copy: boolean) =>
    print({ kind: 'refund', receipt: buildRefundReceipt(data, store, TIME_ZONE, copy) });
  const printMovement = (movement: LocalCashMovement, copy: boolean) =>
    print({ kind: 'movement', receipt: buildMovementReceipt({ movement, registerName, store, timeZone: TIME_ZONE, copy }) });
  const printPayment = (payment: LocalCustomerPayment, copy: boolean) =>
    print({ kind: 'payment', receipt: buildPaymentReceipt({ payment, registerName, store, timeZone: TIME_ZONE, copy }) });

  /** « Plafond 10 % et 50,00 DH · OEUF, remise globale » : ce que le responsable autorise. */
  function discountDetail(): string {
    const excess = overLimit ?? { lines: [], global: false };
    const names = [
      ...cart.lines.filter((l) => excess.lines.includes(l.product_id)).map((l) => l.name),
      ...(excess.global ? ['remise globale'] : []),
    ];
    const limit = limitLabel(limits, formatMad);
    return `${limit ? `Plafond ${limit} · ` : ''}${names.join(', ')}`;
  }

  /** Ce que le responsable doit autoriser à l'encaissement ; vide si l'utilisateur fait tout seul. */
  function checkoutApprovals(payments: Payment[]): { action: GuardedAction; detail: string; refused: string }[] {
    const out: { action: GuardedAction; detail: string; refused: string }[] = [];
    if (discountApproval) out.push({ action: 'discount', detail: `Remise : ${discountDetail()}`, refused: 'la remise au-delà du plafond' });
    const beyond = outOfStock === 'pin' ? cart.lines.filter((l) => l.quantity > l.stock) : [];
    if (beyond.length > 0) {
      out.push({ action: 'out_of_stock', detail: `Hors stock : ${beyond.map((l) => l.name).join(', ')}`, refused: 'la vente hors stock' });
    }
    const credit = payments.filter((p) => p.method === 'credit').reduce((n, p) => n + p.amount, 0);
    if (credit > 0 && needsApproval(role, 'credit', credit)) {
      out.push({ action: 'credit', detail: `Crédit : ${formatMad(credit)}`, refused: 'la vente à crédit' });
    }
    return out;
  }

  // Encaissement : la vente est d'abord écrite dans l'outbox (avec son numéro de ticket), puis envoyée.
  // Si la base locale refuse l'écriture, rien n'est encaissé et le panier reste là : aucune vente ne se perd.
  async function checkout(payments: Payment[], amountReceived: number) {
    if (checkingOut.current) return;
    const base: Omit<SaleInput, 'counter'> = {
      cart, storeId: session.storeId, registerId: session.registerId, sessionId: cashSession.id, cashierId: session.user.id,
      payments, amountReceived, rounding, allowOutOfStock, id: uuidv4(), lineIds: cart.lines.map(() => uuidv4()), now: new Date(),
    };
    try {
      buildSale({ ...base, counter: 1 }); // vérifie panier et paiements avant d'écrire quoi que ce soit
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Vente impossible.');
      return;
    }
    checkingOut.current = true;
    // Un responsable autorise, pour toute la vente, au paiement (§11, 0.18) : remise au-delà du plafond, articles au-delà
    // du stock (permission « avec accord »), vente à crédit (niveau ou montant au-delà de la limite).
    const reasons = checkoutApprovals(payments);
    const approval = reasons.length === 0 ? { approvedBy: null, approverName: null }
      : await authorize(reasons[0].action, reasons.map((r) => r.detail).join(' · '));
    if (!approval) {
      checkingOut.current = false;
      setError(`Vente non enregistrée : ${reasons.map((r) => r.refused).join(', ')} n’a pas été autorisé${reasons.length > 1 ? 's' : ''}. Le panier est conservé.`);
      return;
    }
    const input = { ...base, approvedBy: approval.approvedBy };
    const names = { cashier: session.user.name, customer: cart.customer?.name ?? null };
    let sale: Sale;
    try {
      sale = await recordSale((counter) => buildSale({ ...input, counter }), session.registerId, names);
    } catch (e) {
      setError(storageMessage(e, 'Stockage local indisponible : la vente n’est pas enregistrée. Le panier est conservé, réessayez.'));
      return;
    } finally {
      checkingOut.current = false;
    }
    sync.sync();
    // Sous le seuil d'impression (0.25), rien ne sort : le client qui le demande l'a avec le bouton « Ticket ».
    const printed = autoPrintsSale(printing, sale);
    const ticket = { sale, ...names, printed };
    saveLastReceipt(session.registerId, ticket);
    setReceipt(ticket);
    if (printed) printSale(ticket, false);
    setRecountAsk(soldBeyondStock(cart.lines, products.value));
    dispatch({ type: 'clear' });
    setError(null);
    setResumeNotice(null);
    setLastSale(sale);
  }

  // Ce que l'écran dit de la dernière vente vient de la synchro : reçue, refusée, ou encore sur la caisse.
  function lastSaleView(sale: Sale): LastSale {
    const outcome = sync.outcomes.get(sale.id);
    if (outcome?.status === 'sent') return { sale, status: 'sent' };
    const error = outcome?.status === 'rejected' ? outcome.error : sync.outbox.find((e) => e.id === sale.id)?.error;
    if (error) return { sale, status: 'rejected', message: error };
    return { sale, status: sync.connection === 'offline' ? 'offline' : 'sending' };
  }

  // Mise en attente : le panier n'est vidé qu'une fois écrit sur la caisse.
  function hold(note: string) {
    held.add(holdCart(cart, note, uuidv4(), new Date()))
      .then(() => {
        dispatch({ type: 'clear' });
        setResumeNotice(null);
      })
      .catch(() => setError('Mise en attente impossible : stockage local indisponible. Le panier est conservé.'));
  }

  // Reprise : prix et stock repris du catalogue actuel ; le caissier voit ce qui a changé.
  async function resume(id: string, holdCurrent: boolean) {
    const sale = held.list.find((h) => h.id === id);
    if (!sale) return;
    try {
      if (holdCurrent && cart.lines.length > 0) await held.add(holdCart(cart, '', uuidv4(), new Date()));
      await held.remove(id);
    } catch {
      setError('Reprise impossible : stockage local indisponible.');
      return;
    }
    const { cart: refreshed, changes, missing, checked } = refreshFromCatalog(sale.cart, products.value);
    setLastSale(null);
    dispatch({ type: 'restore', state: refreshed });
    setShowHeld(false);
    const notes = [
      ...(!checked ? ['Catalogue non chargé : prix et stock non vérifiés.'] : []),
      ...(changes.length > 0
        ? [`Prix changé depuis la mise en attente : ${changes.map((c) => `${c.name} ${formatMad(c.before)} → ${formatMad(c.after)}`).join(', ')}.`]
        : []),
      ...(missing.length > 0 ? [`Absent du catalogue, à vérifier : ${missing.join(', ')}.`] : []),
      // Stock baissé depuis la mise en attente : à corriger avant d'encaisser si la vente hors stock est refusée.
      ...(checked ? [cartStockError(refreshed.lines, allowOutOfStock)].filter((e): e is string => e !== null).map((e) => `${e} Baissez la quantité avant d’encaisser.`) : []),
    ];
    setResumeNotice(notes.length > 0 ? notes.join(' ') : null);
    document.getElementById('scan')?.focus();
  }

  // Suppression d'une vente en attente : autorisée par un responsable pour un caissier (§11). Rien n'est envoyé (§6).
  async function deleteHeld(id: string) {
    const sale = held.list.find((h) => h.id === id);
    if (!sale) return;
    const total = saleTotals(sale.cart.lines, sale.cart.otherCharges, sale.cart.globalDiscount).ttc;
    const approval = await authorize('delete_held', `${formatMad(total)}${sale.note ? ` · ${sale.note}` : ''}`);
    if (!approval) return;
    await held.remove(id).catch(() => setError('Suppression impossible : stockage local indisponible.'));
  }

  // Le résumé de la vente précédente disparaît dès qu'un article du client suivant est ajouté.
  // Vente hors stock refusée dans ce magasin : l'article n'entre pas au panier, le caissier voit le stock restant.
  function cartDispatch(action: CartAction, reservedConfirmed = false) {
    const refused = actionStockError(cart, action, allowOutOfStock);
    if (refused) {
      setError(refused);
      return;
    }
    const conflict = reservedConfirmed ? null : reservedConflict(cart, action, reservations);
    if (conflict) {
      setReservedAsk({ action, conflict });
      return;
    }
    if (action.type === 'add') setLastSale(null);
    dispatch(action);
    if (reservedConfirmed) {
      dispatch({ type: 'markReserved', productId: action.type === 'add' ? action.product.id : (action as { productId: string }).productId });
    }
  }

  // Article choisi sans étiquette de balance (tuile, code, nom) : au poids, le caissier tape d'abord le poids (§1).
  function pick(product: Product) {
    if (product.unit === 'kg') setWeighing(product);
    else cartDispatch({ type: 'add', product });
  }
  const closeWeighing = () => { setWeighing(null); document.getElementById('scan')?.focus(); };

  // Retrait d'une précommande BreakLine : le code tapé (ou scanné) remplit le panier au prix de la commande.
  // Il ne reste qu'à encaisser (F4 : montant exact) : le stock déjà réservé n'est pas décompté une seconde fois.
  const fetchingOrder = useRef(false);
  async function takeOrder(code: string) {
    if (fetchingOrder.current) return;
    if (!pickupRight.visible) {
      setError(`Commande ${code} : le retrait des précommandes BreakLine ne vous est pas permis. Appelez un responsable, ou demandez ce droit à l’administrateur.`);
      return;
    }
    if (sync.connection === 'offline') {
      setError(`Commande ${code} : la caisse est hors ligne, le retrait d'une précommande demande la connexion au serveur.`);
      return;
    }
    fetchingOrder.current = true;
    setError(null);
    try {
      const order = await api.breaklineOrder(session.storeId, code);
      const refused = pickupError(cart, order);
      if (refused) {
        setError(refused);
        return;
      }
      setLastSale(null);
      dispatch({ type: 'pickup', order });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : `Commande ${code} : serveur injoignable, réessayez.`);
    } finally {
      fetchingOrder.current = false;
      document.getElementById('scan')?.focus();
    }
  }

  // --- Retours (§10) -------------------------------------------------------------------------------------

  // Le retour est écrit sur la caisse et dans l'outbox (stock remonté) avant d'être envoyé. Les retours de la vente déjà
  // faits sur ce poste sont relus dans la même transaction : deux validations ne rendent pas deux fois le même article.
  async function saveRefund({ found, quantities, reason, reasonText, payments }: RefundChoice): Promise<string | null> {
    const { sale } = found;
    // Un caissier fait autoriser chaque retour par un responsable (§11), une fois le remboursement choisi.
    const total = payments.reduce((s, p) => s + p.amount, 0);
    const approval = await authorize('refund', `Ticket ${sale.number} · ${formatMad(total)} à rembourser`, true, total);
    if (!approval) return 'Retour non autorisé : rien n’est enregistré.';
    const names = { saleNumber: sale.number, cashier: session.user.name, customer: found.customer, approver: approval.approverName };
    let refund;
    try {
      refund = await recordRefund(sale.id, (counter, local) => buildRefund({
        sale, refunds: mergeRefunds(sale.id, found.refunds, local), quantities, reason, reasonText, payments,
        cashAvailable: expected.cash, storeId: session.storeId, registerId: session.registerId, sessionId: cashSession.id,
        cashierId: session.user.id, approvedBy: approval.approvedBy, rounding, id: uuidv4(), counter, now: new Date(),
      }), session.registerId, names);
    } catch (e) {
      // Règle du retour (article déjà retourné entre-temps, espèces insuffisantes…) ou session clôturée ailleurs.
      if (e instanceof RefundError || e instanceof SessionNotOpenError) return e.message;
      return 'Stockage local indisponible : le retour n’est pas enregistré.';
    }
    sync.sync();
    const data = { refund, ...names };
    setRefundDone(data);
    setRefunding(null);
    if (autoPrintsDocuments(printing)) printRefund(data, false);
    document.getElementById('scan')?.focus();
    return null;
  }

  // --- Annulation d'une vente de la session (§5, contrat 0.8) -----------------------------------------------

  function closeCancel() {
    setCancelling(null);
    document.getElementById('scan')?.focus();
  }

  // Le caissier rend l'argent au client ; la vente est marquée annulée sur la caisse et l'annulation part dans la file,
  // après la vente. Un caissier fait autoriser chaque annulation par un responsable (§11).
  async function saveCancel(): Promise<string | null> {
    if (!cancelling) return null;
    const { sale } = cancelling;
    const approval = await authorize('cancel_sale', `Ticket ${sale.number} · ${formatMad(sale.totals.ttc)} à rendre`, true, sale.totals.ttc);
    if (!approval) return 'Annulation non autorisée : rien n’est enregistré.';
    let row;
    try {
      row = await recordCancel(sale.id, session.registerId, approval.approvedBy, expected.cash);
    } catch (e) {
      if (e instanceof CancelError || e instanceof SessionNotOpenError) return e.message;
      return 'Stockage local indisponible : la vente n’est pas annulée.';
    }
    sync.sync();
    const data = { sale: row.sale, cashier: row.cashier, customer: row.customer };
    if (receipt?.sale.id === sale.id) { // « Réimprimer » sort désormais le ticket marqué annulé
      saveLastReceipt(session.registerId, data);
      setReceipt(data);
    }
    if (lastSale?.id === sale.id) setLastSale(null);
    setRefundDone(null);
    setCancelDone(data);
    closeCancel();
    return null;
  }

  // --- Règlement d'une dette (§4, contrat 0.8) ----------------------------------------------------------

  function closePayment() {
    setPaying(false);
    document.getElementById('scan')?.focus();
  }

  // L'argent entre dans la caisse : le règlement est écrit sur la caisse et dans la file, puis le reçu est imprimé.
  async function savePayment(choice: PaymentChoice): Promise<string | null> {
    // Règlement d'une dette (0.18) : avec le PIN d'un responsable si la permission le demande, ou au-delà de sa limite.
    const approval = await authorize('customer_payment', `${choice.customer.name} · ${formatMad(choice.amount)}`, true, choice.amount);
    if (!approval) return 'Règlement non autorisé : rien n’est enregistré.';
    let payment;
    try {
      payment = buildCustomerPayment({
        id: uuidv4(), storeId: session.storeId, registerId: session.registerId, sessionId: cashSession.id, customerId: choice.customer.id,
        method: choice.method, amount: choice.amount, balance: choice.balance, note: choice.note, createdBy: session.user.id,
        approvedBy: approval.approvedBy, now: new Date(),
      });
    } catch (e) {
      return e instanceof Error ? e.message : 'Règlement invalide.'; // saisie refusée (montant, reste dû)
    }
    let saved;
    try {
      saved = await recordCustomerPayment(payment, { customer: choice.customer.name, cashier: session.user.name }, choice.balance);
    } catch (e) {
      return storageMessage(e, 'Stockage local indisponible : le règlement n’est pas enregistré.');
    }
    sync.sync();
    setPaymentDone(saved);
    closePayment();
    if (autoPrintsDocuments(printing)) printPayment(saved, false); // le reçu remis au client
    return null;
  }

  // --- Session de caisse -------------------------------------------------------------------------------

  function closeSessionView() {
    setSessionView(null);
    document.getElementById('scan')?.focus();
  }

  async function saveMovement(type: CashMovementType, amount: number, reason: string) {
    // Sortie d'espèces d'un caissier : autorisée par un responsable (§11). Annulée : la fenêtre du mouvement reste ouverte.
    const approval = await authorize('cash_out', `${formatMad(amount)} · ${reason.trim()}`, type === 'out', amount);
    if (!approval) return;
    try {
      const movement = buildMovement({
        id: uuidv4(), sessionId: cashSession.id, type, amount, reason, createdBy: session.user.id, approvedBy: approval.approvedBy,
        available: expected.cash, now: new Date(),
      });
      const saved = await recordCashMovement(movement, session.user.name, approval.approverName);
      if (autoPrintsDocuments(printing)) printMovement(saved, false); // la preuve papier du mouvement, à signer
    } catch (e) {
      setError(storageMessage(e, 'Stockage local indisponible : le mouvement d’espèces n’est pas enregistré.'));
    }
    closeSessionView();
    sync.sync();
  }

  async function printReportX() {
    setSessionView(null);
    try {
      print({ kind: 'session', report: await sessionReceipt(cashSession, registerName, store) });
    } catch {
      setError('Rapport X impossible : stockage local indisponible.');
    }
  }

  // Après la clôture, la caisse revient d'elle-même à l'écran d'ouverture, qui imprime le rapport.
  async function closeSession(counted: Counted, cashCount: CashCountLine[] | null, note: string) {
    // Écart au-delà du seuil, clôture d'un caissier : un responsable l'autorise (§11). Annulée : la fenêtre reste ouverte.
    const threshold = closingThreshold(session);
    const counts = methodCounts(expected, counted) ?? [];
    const detail = overThreshold(counts, threshold).map((c) => `${METHOD_LABELS[c.method]} : écart ${formatMad(c.difference)}`).join(' · ');
    const approval = await authorize('closing', `${detail} (seuil ${formatMad(threshold)})`, closingNeedsApproval(role, counts, threshold));
    if (!approval) return;
    try {
      const closing = buildClosing({
        counted, expected, cashCount, note, role, threshold, closedBy: session.user.id, approvedBy: approval.approvedBy, now: new Date(),
      });
      onClosed(cashSession.id);
      await closeCashSession(cashSession.id, closing, session.user.name, approval.approverName);
      sync.sync();
    } catch (e) {
      setSessionView(null);
      setError(storageMessage(e, 'Stockage local indisponible : la caisse n’est pas clôturée.'));
    }
  }

  // Raccourci Ctrl+Shift+S : focus sur la recherche, comme dans le POS actuel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        document.getElementById('scan')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const unreadable = sync.outboxUnreadable + held.unreadable + legacy + unreadableSessions;

  return (
    <FeaturesContext.Provider value={features}>
    <div className="pos">
      <TopBar session={session} sync={sync} onLogout={onLogout}>
        {/* Tout à une touche : ce qui sert à chaque client, puis le stock et la session en icônes de couleur. */}
        <button className="held-button" onClick={() => setShowHeld(true)} aria-label={`Liste d’attente : ${held.list.length}`}>
          <Icon name="pause" size={18} /><span className="label">Attente</span><span className="count" key={held.list.length}>{held.list.length}</span>
        </button>
        {features.breakline && pickupRight.visible && (
          <button className="held-button" onClick={() => setShowOrders(true)} aria-label={`Commandes BreakLine à retirer : ${breaklineOrders.length}`}
            title="Commandes BreakLine à retirer : toucher la commande du client">
            <Icon name="box" size={18} /><span className="label">Commandes</span><span className="count" key={breaklineOrders.length}>{breaklineOrders.length}</span>
          </button>
        )}
        <button className="held-button" disabled={!receipt} onClick={printLast}
          aria-label={receipt?.printed === false ? 'Imprimer le dernier ticket' : 'Réimprimer le dernier ticket'}
          title={receipt ? `${receipt.printed === false ? 'Imprimer' : 'Réimprimer'} le ticket ${receipt.sale.number}` : 'Aucun ticket à imprimer'}>
          <Icon name="printer" size={18} /><span className="label optional">{receipt?.printed === false ? 'Imprimer' : 'Réimprimer'}</span>
        </button>
        <button className="held-button" disabled={!sessionReady} onClick={() => setShowTickets(true)}
          aria-label="Tickets de la session : rechercher, réimprimer, retour, annulation"
          title="Tickets de la session : rechercher, réimprimer, retour, annulation">
          <Icon name="receipt" size={18} /><span className="label">Tickets</span>
        </button>
        <button className="held-button" disabled={!sessionReady} onClick={() => { setRefundDone(null); setRefunding(''); }}
          aria-label="Retour d’articles et remboursement" title="Retour d’articles : retrouver le ticket, rembourser">
          <Icon name="swap" size={18} /><span className="label">Retour</span><RightMark code="sale.refund" />
        </button>
        <TopActions items={[
          ...(features.reception && reception.visible ? [{ key: 'reception', icon: 'truck' as const, tone: 'stock' as const, label: 'Arrivage', hint: 'Livraison d’un fournisseur : le stock monte',
            mark: <RightMark code="stock.reception" />, onClick: () => setReceiving(true) }] : []),
          ...(features.count && inventory.visible ? [{ key: 'count', icon: 'clipboard' as const, tone: 'stock' as const, label: 'Recompter', hint: 'Compter un article en rayon',
            mark: <RightMark code="stock.inventory" />, onClick: () => setCounting([]) }] : []),
          ...(features.loss && lossRight.visible ? [{ key: 'loss', icon: 'loss' as const, tone: 'stock' as const, label: 'Perte', hint: 'Cassé, périmé, abîmé ou volé',
            mark: <RightMark code="stock.loss" />, onClick: () => setLosing(true) }] : []),
        ]} />
        <TopActions items={[
          { key: 'session', icon: 'drawer', tone: 'money', label: 'Session', hint: 'Session de caisse : entrée / sortie d’espèces, rapport X, clôture',
            disabled: !sessionReady, onClick: () => setSessionView('menu') },
          ...(features.credit && customerPayment.visible ? [{ key: 'payment', icon: 'wallet' as const, tone: 'money' as const, label: 'Règlement', hint: 'Règlement d’un client : il paie ce qu’il doit',
            disabled: !sessionReady, mark: <RightMark code="customer.payment" />, onClick: () => { setPaymentDone(null); setPaying(true); } }] : []),
          { key: 'sound', icon: sound ? 'sound' : 'soundOff', label: sound ? 'Couper les sons' : 'Remettre les sons', iconOnly: true, onClick: toggleSound },
        ]} />
      </TopBar>
      {clockWrong && (
        <p className="banner" role="alert">
          <Icon name="alert" size={18} />
          Heure du Maroc fausse sur ce poste : le navigateur n’est pas à jour, les heures des tickets seraient décalées.
          Mettez Chrome (ou Edge) à jour, puis relancez-le.
        </p>
      )}
      {products.loaded && products.value.length === 0 && sync.connection === 'offline' && (
        <p className="banner"><Icon name="alert" size={18} />Catalogue vide sur ce poste : connectez la caisse au serveur une première fois.</p>
      )}
      {rotating.length > 0 && rotatingQueue(rotating, products.value).length > 0 && (
        <p className="banner notice" role="status">
          <Icon name="check" size={18} />
          {rotatingText(rotating)}
          <button type="button" className="link" onClick={() => {
            setCounting(rotatingQueue(rotating, products.value)); markRotatingDone(cashSession.id); setRotating([]);
          }}>Compter maintenant</button>
          <button type="button" className="link" onClick={() => { markRotatingDone(cashSession.id); setRotating([]); }}>Plus tard</button>
        </p>
      )}
      {recountAsk.length > 0 && (
        <p className="banner notice" role="status">
          <Icon name="alert" size={18} />
          {recountAsk.map((p) => p.name).join(', ')} {recountAsk.length > 1 ? 'vendus' : 'vendu'} au-delà du stock enregistré :
          {inventory.visible ? ' recomptez-les maintenant pour que le stock redevienne juste.' : ' un responsable recomptera le rayon.'}
          {inventory.visible && (
            <button type="button" className="link" onClick={() => { setCounting(recountAsk); setRecountAsk([]); }}>Recompter maintenant</button>
          )}
          <button type="button" className="link" onClick={() => setRecountAsk([])}>{inventory.visible ? 'Plus tard' : 'Compris'}</button>
        </p>
      )}
      {(sync.storageError || !held.saved) && (
        <p className="banner">
          <Icon name="alert" size={18} />Base locale indisponible : la caisse ne peut ni vendre hors ligne ni garder de vente en attente.
        </p>
      )}
      {/* Messages de réussite et erreurs d'un geste : en notifications flottantes qui ne poussent pas l'écran et
          disparaissent seules (useAutoDismiss) ; « Fermer » reste possible. */}
      <div className="toasts">
        {error && (
          <p className="toast bad" role="alert">
            <Icon name="alert" size={18} />{error}
            <button type="button" className="link" onClick={() => setError(null)}>Fermer</button>
          </p>
        )}
        {resumeNotice && (
          <p className="toast notice" role="status">
            <Icon name="alert" size={18} />{resumeNotice}
            <button type="button" className="link" onClick={() => setResumeNotice(null)}>Compris</button>
          </p>
        )}
        {refundDone && (
          <p className="toast ok" role="status">
            <Icon name="check" size={18} />
            Retour {refundDone.refund.number} enregistré : {formatMad(refundDone.refund.totals.ttc)} rendus
            ({refundDone.refund.payments.map((p) => `${METHOD_LABELS[p.method].toLowerCase()} ${formatMad(p.amount)}`).join(', ')}).
            <button type="button" className="link" onClick={() => printRefund(refundDone, true)}>Réimprimer le ticket</button>
            <button type="button" className="link" onClick={() => setRefundDone(null)}>Fermer</button>
          </p>
        )}
        {cancelDone && (
          <p className="toast ok" role="status">
            <Icon name="check" size={18} />
            Vente {cancelDone.sale.number} annulée, articles remis en stock. À rendre au client :{' '}
            {cancelGiveBack(cancelDone.sale.payments).filter((g) => g.method !== 'credit')
              .map((g) => `${METHOD_LABELS[g.method].toLowerCase()} ${formatMad(g.amount)}`).join(', ') || 'rien (vente à crédit, dette effacée)'}.
            <button type="button" className="link" onClick={() => printSale(cancelDone, false)}>Imprimer le ticket annulé</button>
            <button type="button" className="link" onClick={() => setCancelDone(null)}>Fermer</button>
          </p>
        )}
        {rightDone && (
          <p className={`toast${rightDone.ok ? ' ok' : ' notice'}`} role="status">
            <Icon name={rightDone.ok ? 'check' : 'lock'} size={18} />
            {rightDone.text}
            <button type="button" className="link" onClick={() => setRightDone(null)}>Fermer</button>
          </p>
        )}
        {productDone && (
          <p className="toast ok" role="status">
            <Icon name="check" size={18} />
            Article {productDone.name} créé ({productDone.code})
            {productDone.reception
              ? ` avec ${formatQuantity(productDone.stock, productDone.unit)} en stock : arrivage ${productDone.reception.number}, que le responsable rattachera à la facture.`
              : reception.visible ? ' sans stock : faites un « Arrivage » quand il est livré.' : ' sans stock : un responsable saisira son arrivage.'}
            <button type="button" className="link" onClick={() => setProductDone(null)}>Fermer</button>
          </p>
        )}
        {paymentDone && (
          <p className="toast ok" role="status">
            <Icon name="check" size={18} />
            Règlement de {paymentDone.customer_name} enregistré : {formatMad(paymentDone.amount)} en {METHOD_LABELS[paymentDone.method].toLowerCase()}
            {paymentDone.balance_before !== null ? `, reste dû ${formatMad(Math.max(paymentDone.balance_before - paymentDone.amount, 0))}` : ''}.
            <button type="button" className="link" onClick={() => printPayment(paymentDone, true)}>Réimprimer le reçu</button>
            <button type="button" className="link" onClick={() => setPaymentDone(null)}>Fermer</button>
          </p>
        )}
      </div>
      <SyncBanners sync={sync} unreadable={unreadable} />
      <main ref={mainRef}
        // Bouton touché (− / +, catégorie, frais, tuile…) : le curseur retourne au champ de scan, prêt pour la douchette.
        // À la capture : certains boutons arrêtent la propagation du clic (ligne du panier).
        onClickCapture={() => setTimeout(() => {
          if (!document.querySelector('dialog[open]') && returnsToScan(document.activeElement, document.body)) document.getElementById('scan')?.focus();
        }, 0)}
        style={cartWidth !== null ? ({ '--cart-w': `${cartWidth}px` } as CSSProperties) : undefined}>
        <Cart cart={cart} dispatch={cartDispatch} products={products.value} categories={categories} barcodeRules={barcodeRules} onPick={pick}
          canAddSpecial={hasRight(role, 'customer.special', (r) => r !== 'cashier')}
          lastSale={lastSale && lastSaleView(lastSale)}
          onPrintLast={receipt && receipt.printed === false && receipt.sale.id === lastSale?.id ? printLast : null}
          overLimit={overLimit} onCheckout={checkout} onHold={hold}
          storeId={session.storeId} rounding={rounding} online={sync.connection !== 'offline'} onNewProduct={(barcode) => setCreatingProduct({ barcode })}
          onOrderCode={takeOrder} />
        <Splitter main={mainRef} width={cartWidth} onChange={(w, done) => resizeCart(w, done)} onReset={() => resizeCart(null, true)} />
        <ProductGrid products={products.value} categories={categories} brands={brands}
          storeId={session.storeId} userId={session.user.id} online={sync.connection !== 'offline'}
          onNewProduct={() => setCreatingProduct({ barcode: '' })}
          onScanCode={(code) => {
            // Même traitement qu'au champ de scan du panier (balance, code inconnu à créer, précommande…).
            const input = document.getElementById('scan') as HTMLInputElement | null;
            if (!input) return;
            input.value = code;
            input.focus();
            input.form?.requestSubmit();
          }}
          onAdd={(product) => {
            pick(product);
            document.getElementById('scan')?.focus(); // la douchette reste prête après un clic sur une tuile
          }} />
      </main>
      {reservedAsk && (
        <ReservedModal conflict={reservedAsk.conflict}
          onConfirm={() => { const a = reservedAsk.action; setReservedAsk(null); cartDispatch(a, true); }}
          onClose={() => { setReservedAsk(null); document.getElementById('scan')?.focus(); }} />
      )}
      {receiving && (
        <ReceptionModal storeId={session.storeId} products={products.value} categories={categories} barcodeRules={barcodeRules}
          online={sync.connection !== 'offline'} onSaved={() => sync.sync(true)} onClose={() => setReceiving(false)} />
      )}
      {counting && (
        <StockCountModal storeId={session.storeId} products={products.value} barcodeRules={barcodeRules} queue={counting}
          online={sync.connection !== 'offline'} onSaved={() => sync.sync(true)} onClose={() => setCounting(null)}
          approve={(detail) => authorize('stock_count', detail)} />
      )}
      {losing && (
        <StockLossModal storeId={session.storeId} products={products.value} barcodeRules={barcodeRules}
          online={sync.connection !== 'offline'} limit={quantityLimit(role, 'stock.loss')} onSaved={() => sync.sync(true)}
          onClose={() => setLosing(false)} approve={(detail, force) => authorize('stock_loss', detail, true, undefined, force)} />
      )}
      {creatingProduct && (
        <NewProductModal storeId={session.storeId} categories={categories} initialBarcode={creatingProduct.barcode}
          online={sync.connection !== 'offline'}
          onCreated={(product) => { setCreatingProduct(null); setProductDone(product); pick(product); document.getElementById('scan')?.focus(); }}
          onClose={() => { setCreatingProduct(null); document.getElementById('scan')?.focus(); }} />
      )}
      {weighing && (
        <WeightModal product={weighing} onClose={closeWeighing}
          onAdd={(quantity) => { cartDispatch({ type: 'add', product: weighing, quantity }); closeWeighing(); }} />
      )}
      {showOrders && (
        <OrdersModal orders={breaklineOrders} online={sync.connection !== 'offline'}
          onTake={(code) => { setShowOrders(false); void takeOrder(code); }}
          onClose={() => { setShowOrders(false); document.getElementById('scan')?.focus(); }} />
      )}
      {showHeld && (
        <HeldListModal list={held.list} cartEmpty={cart.lines.length === 0} onResume={resume}
          onDelete={(id) => void deleteHeld(id)}
          onNote={(sale, note) => held.add({ ...sale, note: cleanNote(note) }).catch(() => setError('Note non enregistrée : stockage local indisponible.'))}
          onClose={() => { setShowHeld(false); document.getElementById('scan')?.focus(); }} />
      )}
      {sessionReady && sessionView === 'menu' && (
        <SessionModal session={cashSession} salesCount={counted.length} salesTotal={counted.reduce((n, s) => n + s.totals.ttc, 0)}
          refundsCount={refunds.length} refundsTotal={refunds.reduce((n, r) => n + r.totals.ttc, 0)}
          paymentsCount={payments.length} paymentsTotal={payments.reduce((n, p) => n + p.amount, 0)}
          expected={expected} movements={movements} onMovement={() => setSessionView('movement')}
          onReprintMovement={(m) => printMovement(m, true)} onReport={() => void printReportX()}
          onCloseSession={() => setSessionView('close')} onClose={closeSessionView} />
      )}
      {sessionReady && sessionView === 'movement' && <CashMovementModal expected={expected.cash} onSave={saveMovement} onClose={closeSessionView} />}
      {sessionReady && sessionView === 'close' && (
        <CloseSessionModal expected={expected} role={role} threshold={closingThreshold(session)}
          blocker={closeBlocker(held.list.length, cart.lines.length)}
          onShowHeld={held.list.length > 0 ? () => { setSessionView(null); setShowHeld(true); } : null}
          onConfirm={closeSession} onClose={closeSessionView} />
      )}
      {sessionReady && showTickets && (
        <TicketsModal sessionId={cashSession.id} outbox={sync.outbox} refunds={refunds} onReprint={(data) => printSale(data, true)}
          onRefund={(number) => { setShowTickets(false); setRefundDone(null); setRefunding(number); }}
          onCancel={(data) => { setShowTickets(false); setCancelDone(null); setCancelling(data); }}
          onClose={() => { setShowTickets(false); document.getElementById('scan')?.focus(); }} />
      )}
      {sessionReady && refunding !== null && (
        <RefundModal storeId={session.storeId} initialNumber={refunding} cashAvailable={expected.cash} rounding={rounding} onSave={saveRefund}
          onClose={() => { setRefunding(null); document.getElementById('scan')?.focus(); }} />
      )}
      {sessionReady && cancelling && (
        <CancelSaleModal data={cancelling} blocker={cancelBlocker(cancelling.sale, cashSession.id, refunds, expected.cash)}
          onConfirm={saveCancel} onClose={closeCancel} />
      )}
      {sessionReady && paying && <CustomerPaymentModal onSave={savePayment} onClose={closePayment} />}
      {approval && (
        <ApprovalModal action={approval.action} detail={approval.detail} approvers={approvers.list} grantFor={approval.grantFor}
          onApproved={(a, grantPin) => approval.resolve(a, grantPin)} onCancel={() => approval.resolve(null, null)} />
      )}
      <PrintSheet doc={doc} />
    </div>
    </FeaturesContext.Provider>
  );
}
