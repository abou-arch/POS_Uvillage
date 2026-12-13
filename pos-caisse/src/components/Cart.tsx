import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type FormEvent } from 'react';
import { categoryHue, categoryPictogram } from '../lib/categoryLook';
import { parseMad } from '../lib/money';
import { lookupScan } from '../lib/scan';
import { isBurst, MAX_GAP_MS, readScan, recordStroke, redirectEnter, redirectKey, strayScanTarget, type Redirected, type Stroke } from '../lib/scanKeys';
import { smallestCoin } from '../lib/change';
import { play } from '../lib/sound';
import { roundingLabel } from '../lib/roundingRule';
import { formatMad, lineTotals, roundCash, saleTotals, type RoundingRule } from '../lib/totals.js';
import { formatQuantity, lineUnit, unitPrice } from '../lib/units';
import { hasProductsWithoutBarcode, scannedCode } from '../state/unknownCode';
import { articleCount, canSendSms, changedLine, isSpecialCustomer, orderCode, QUICK_CHARGES, quantityError, soldWithoutStock, type CartAction, type CartState } from '../state/cart';
import type { DiscountExcess } from '../state/permissions';
import type { LastSale } from '../state/sales';
import type { BarcodeRule, CartLine, Category, Payment, Product } from '../types';
import { AttachBarcodeModal } from './AttachBarcodeModal';
import { CashModal } from './CashModal';
import { ChargesModal } from './ChargesModal';
import { CustomerPicker } from './CustomerPicker';
import { RightMark } from './rights';
import { useRight, useRightsValue } from './rightsContext';
import { LastSalePanel } from './LastSalePanel';
import { useFeature } from './featuresContext';
import { MultiPaymentModal } from './MultiPaymentModal';
import { QrPaymentModal } from './QrPaymentModal';
import { QuantityField } from './QuantityField';
import { Icon } from './ui';

interface Props {
  cart: CartState;
  dispatch: Dispatch<CartAction>;
  products: Product[];
  categories: Category[]; // pour la pastille colorée de chaque ligne
  barcodeRules: BarcodeRule[]; // étiquettes de la balance (§3, contrat 0.7)
  onPick: (product: Product) => void; // article trouvé sans poids : au poids, le poids reste à saisir
  lastSale: LastSale | null;
  onPrintLast?: (() => void) | null; // dernier ticket pas encore imprimé : l'imprimer à la demande
  overLimit: DiscountExcess | null; // remises d'un caissier au-delà du plafond (§11) ; null : pas de plafond pour ce rôle
  onCheckout: (payments: Payment[], amountReceived: number) => void;
  onHold: (note: string) => void;
  canAddSpecial: boolean; // un responsable (le propriétaire) crée les clients spéciaux
  storeId: string;
  rounding: RoundingRule; // arrondi des espèces du magasin (0.26)
  online: boolean; // associer un code scanné passe par le serveur
  onNewProduct: (barcode: string) => void; // code scanné inconnu : créer l'article avec ce code
  onOrderCode: (code: string) => void; // code d'une précommande BreakLine (« K7M2QX ») : la retirer
}

/** Valeur posée comme si elle avait été tapée : React voit l'événement « input » et met son état à jour. */
function setFieldValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Entrée dans un champ du panier (remise…) : la saisie est finie, le curseur retourne au champ de scan. */
function backToScanOnEnter(e: React.KeyboardEvent<HTMLInputElement>) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  document.getElementById('scan')?.focus();
}

export function Cart({ cart, dispatch, products, categories, barcodeRules, onPick, lastSale, onPrintLast, overLimit, onCheckout, onHold, canAddSpecial, storeId, rounding, online, onNewProduct, onOrderCode }: Props) {
  const [editingCharges, setEditingCharges] = useState(false);
  const [showOptions, setShowOptions] = useState(false); // remise, SMS : repliés, ils servent rarement
  const special = isSpecialCustomer(cart.customer);
  const scanRef = useRef<HTMLInputElement>(null);
  const strokes = useRef<Stroke[]>([]); // touches physiques du scan en cours (voir lib/scanKeys.ts)
  const [scanError, setScanError] = useState<string | null>(null);
  useEffect(() => { if (scanError) play('error'); }, [scanError]); // code inconnu ou poids aberrant : son grave
  const [unknownCode, setUnknownCode] = useState<string | null>(null); // code scanné absent du catalogue
  const [attaching, setAttaching] = useState<string | null>(null); // fenêtre « Associer à un article »
  // Droits visibles (0.18) : article en rupture (PIN au paiement), création et association d'un code inconnu, remise.
  const stockRight = useRight('sale.out_of_stock');
  const createRight = useRight('catalog.create');
  const barcodeRight = useRight('catalog.barcode');
  const discountRight = useRight('sale.discount');
  const { discountLimit } = useRightsValue();
  const stockPin = stockRight.state === 'pin';
  const qrOn = useFeature('qr'); // fonctionnalités du magasin (0.36)
  const chargesOn = useFeature('charges');
  const [paying, setPaying] = useState<'cash' | 'qr' | 'multiple' | null>(null);
  const totals = saleTotals(cart.lines, cart.otherCharges, cart.globalDiscount);
  const articles = articleCount(cart.lines);
  const payable = cart.lines.length > 0 && totals.ttc > 0;
  // Espèces (0.26) : le total arrondi à la plus petite pièce (37,20 → 37,00 DH) ; carte et QR restent au centime.
  const cashDue = roundCash(totals.ttc, rounding);
  const cashGap = cashDue - totals.ttc;
  // Pastille de chaque ligne : teinte et pictogramme de la catégorie de l'article (comme sa vignette dans la grille).
  const looks = useMemo(() => {
    const categoryName = new Map(categories.map((c) => [c.id, c.name]));
    return new Map(products.map((p) => {
      const hue = categoryHue(p.category_id);
      return [p.id, {
        icon: categoryPictogram(p.category_id ? categoryName.get(p.category_id) : null),
        image: p.image_url,
        style: hue === null ? undefined : ({ '--hue': hue } as CSSProperties),
      }];
    }));
  }, [products, categories]);
  const setQuantity = (productId: string, q: number) => dispatch({ type: 'setQuantity', productId, quantity: q });
  // Ligne ouverte (poids, remise, TVA, stock) : une seule à la fois ; quantité et poubelle restent sur la ligne.
  const [openLine, setOpenLine] = useState<string | null>(null);
  const toggleLine = (productId: string) => setOpenLine((open) => (open === productId ? null : productId));

  // Poubelle et « Tout annuler » sans question : un bandeau « Annuler » de quelques secondes rattrape l'erreur.
  const [undo, setUndo] = useState<{ text: string; run: () => void; clear?: boolean } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);
  function removeLine(l: CartLine) {
    const index = cart.lines.indexOf(l);
    dispatch({ type: 'remove', productId: l.product_id });
    if (openLine === l.product_id) setOpenLine(null);
    setUndo({ text: `${l.name} retiré`, run: () => dispatch({ type: 'putBack', line: l, index }) });
    focusScan();
  }
  function clearCart() {
    const before = cart;
    dispatch({ type: 'clear' });
    setOpenLine(null);
    // Rien n'a été scanné depuis : le panier revient tel quel (client, remises, retrait de commande compris).
    setUndo({ text: 'Panier vidé', clear: true, run: () => dispatch({ type: 'restore', state: before }) });
    focusScan();
  }
  // Un article scanné après « Tout annuler » : ce n'est plus le même client, le panier vidé ne revient plus.
  const shownUndo = undo?.clear && cart.lines.length > 0 ? null : undo;

  // Article scanné, touché ou « + » : la liste défile jusqu'à sa ligne et l'éclaire, même tout en bas d'un long panier.
  const linesRef = useRef<HTMLDivElement>(null);
  const previousLines = useRef<CartLine[]>(cart.lines);
  useEffect(() => {
    const id = changedLine(previousLines.current, cart.lines);
    previousLines.current = cart.lines;
    if (!id) return;
    const row = linesRef.current?.querySelector<HTMLTableRowElement>(`tr[data-line="${CSS.escape(id)}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    for (const td of row.cells) td.animate?.([{ backgroundColor: 'var(--accent-line)' }, { backgroundColor: 'transparent' }], { duration: 900, easing: 'ease-out' });
  }, [cart.lines]);
  // Après le choix du client ou la fermeture d'une fenêtre, la douchette doit retrouver son champ.
  const focusScan = () => setTimeout(() => scanRef.current?.focus(), 0);

  function pay(payments: Payment[], amountReceived: number) {
    setPaying(null);
    onCheckout(payments, amountReceived);
    focusScan();
  }
  const payExact = () => pay([{ method: 'cash', amount: cashDue }], cashDue);

  // Raccourcis de Falcon POS : F2 = Espèces, F4 = Montant exact (« Pay All »). Échap ferme les fenêtres.
  // Réinscrit à chaque rendu (pas de liste de dépendances) : le raccourci voit toujours le total à jour.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F2' && e.key !== 'F4') return;
      e.preventDefault();
      if (!payable || document.querySelector('dialog[open]')) return;
      if (e.key === 'F2') setPaying('cash');
      else payExact();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const isKnown = (t: string) => {
    const r = lookupScan(t, products, barcodeRules);
    return r !== null && r.kind !== 'error';
  };

  // Une douchette tape le code puis « Entrée » : on traite donc la saisie comme un formulaire.
  function scan(e: FormEvent) {
    e.preventDefault();
    // Clavier AZERTY : on relit le code d'après les touches physiques, pas d'après les caractères du champ.
    const text = readScan(strokes.current, scanRef.current?.value ?? '', isKnown);
    strokes.current = [];
    handleScan(text);
  }

  // Douchette quand le curseur n'est dans aucun champ (après un toucher sur une catégorie, un bouton, le fond de
  // l'écran…) : la rafale de touches est relue et traitée comme au champ de scan, qui reprend le curseur.
  const stray = useRef<Stroke[]>([]);
  // Champ du panier qui n'attend pas un code (quantité, remise : data-scan-redirect) : si la douchette y tape, le champ
  // reprend sa valeur d'avant la rafale et le code est traité comme au champ de scan (pas de quantité 6 110 000…).
  const redirect = useRef<Redirected<HTMLInputElement> | null>(null);
  const handleScanRef = useRef<(text: string) => void>(() => {});
  const isKnownRef = useRef(isKnown);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) { stray.current = []; redirect.current = null; return; }
      const field = e.target as HTMLInputElement | null;
      if (field?.dataset?.scanRedirect !== undefined) {
        if (e.key !== 'Enter') { redirect.current = redirectKey(redirect.current, field, field.value, e, e.timeStamp); return; }
        const r = redirect.current;
        redirect.current = null;
        const code = redirectEnter(r, field, e.timeStamp, isKnownRef.current);
        if (code === null || !r) return;
        e.preventDefault();
        e.stopPropagation(); // le champ ne valide pas la saisie de la douchette
        setFieldValue(field, r.before);
        scanRef.current?.focus();
        handleScanRef.current(code);
        return;
      }
      if (!strayScanTarget(e.target)) { stray.current = []; return; }
      if (e.key !== 'Enter') { recordStroke(stray.current, e, e.timeStamp); return; }
      const burst = stray.current;
      stray.current = [];
      if (!isBurst(burst) || e.timeStamp - burst[burst.length - 1].time > MAX_GAP_MS * 2) return;
      e.preventDefault(); // pas de clic sur le bouton qui aurait le curseur
      scanRef.current?.focus();
      handleScanRef.current(readScan(burst, '', isKnownRef.current));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // En arrivant sur la caisse, en revenant dans sa fenêtre, ou à la fermeture d'une fenêtre (comptage, client…) :
  // le curseur retourne dans le champ de scan s'il n'est nulle part ailleurs.
  useEffect(() => {
    const refocus = () => setTimeout(() => {
      const active = document.activeElement;
      if ((!active || active === document.body) && !document.querySelector('dialog[open]')) scanRef.current?.focus();
    }, 0);
    refocus();
    window.addEventListener('focus', refocus);
    document.addEventListener('close', refocus, true); // « close » des <dialog> ne remonte pas : écouté à la capture
    return () => {
      window.removeEventListener('focus', refocus);
      document.removeEventListener('close', refocus, true);
    };
  }, []);

  function handleScan(text: string) {
    const found = lookupScan(text, products, barcodeRules);
    if (!found) return;
    // Code d'une précommande BreakLine : la commande entre au panier en un seul geste. Un code-barres ou un code
    // article identique reste prioritaire ; un nom qui contient ces 6 lettres par hasard, non.
    const typed = text.trim().toLowerCase();
    const exact = found.kind !== 'error' && found.kind !== 'weighed'
      && (found.product.barcode?.toLowerCase() === typed || found.product.code.toLowerCase() === typed);
    const code = found.kind === 'weighed' || exact ? null : orderCode(text);
    if (code) {
      setScanError(null);
      setUnknownCode(null);
      if (scanRef.current) scanRef.current.value = '';
      onOrderCode(code);
      return;
    }
    // Étiquette de balance au poids aberrant (plus de 50 kg) : refusée avec la raison, rien n'entre au panier.
    const weighedError = found.kind === 'weighed' ? quantityError('kg', found.quantity) : null;
    if (found.kind === 'weighed' && !weighedError) dispatch({ type: 'add', product: found.product, quantity: found.quantity });
    else if (found.kind === 'product') onPick(found.product);
    setScanError(found.kind === 'error' ? found.message : weighedError);
    setUnknownCode(found.kind === 'error' ? scannedCode(text) : null);
    if (scanRef.current) scanRef.current.value = '';
  }

  useEffect(() => { handleScanRef.current = handleScan; isKnownRef.current = isKnown; });

  return (
    <section className="panel cart-panel">
      <div className="cart-top">
        <form className="scan" onSubmit={scan}>
          <div className="field">
            <Icon name="barcode" />
            <input id="scan" ref={scanRef} autoFocus autoComplete="off" data-scan="manual" inputMode="none" data-vkb-tap onInput={() => { setScanError(null); setUnknownCode(null); }}
              onKeyDown={(e) => recordStroke(strokes.current, e.nativeEvent, e.nativeEvent.timeStamp)}
              placeholder="Scanner ou taper un code, un nom" title="Scanner un code-barres, ou taper un code ou un nom (Ctrl+Maj+S)" aria-label="Scanner ou rechercher un article" />
            <kbd>Ctrl+Maj+S</kbd>
          </div>
          {scanError && <p className="scan-error" role="alert">{scanError}</p>}
          {unknownCode && (
            <UnknownCodeActions code={unknownCode} attachFirst={hasProductsWithoutBarcode(products)}
              canAttach={barcodeRight.visible} canCreate={createRight.visible}
              onAttach={() => setAttaching(unknownCode)}
              onCreate={() => { setScanError(null); setUnknownCode(null); onNewProduct(unknownCode); }} />
          )}
        </form>
        <CustomerPicker customer={cart.customer} onDone={focusScan} canAddSpecial={canAddSpecial}
          onChange={(customer) => dispatch({ type: 'setCustomer', customer })} />
      </div>

      {cart.pickup && (
        <div className="pickup-banner" role="status">
          <div>
            <strong>Retrait de la commande {cart.pickup.code}</strong>
            <span>
              {cart.pickup.customer ?? 'Client BreakLine'}
              {cart.pickup.slot ? ` · créneau ${cart.pickup.slot.start}–${cart.pickup.slot.end}` : ''}
              {' · déjà réservé, encaissez comme une vente'}
            </span>
            {cart.pickup.warning && <span className="pickup-warning">{cart.pickup.warning}</span>}
          </div>
          <button type="button" className="btn ghost" onClick={() => { dispatch({ type: 'cancelPickup' }); focusScan(); }}>
            Annuler le retrait
          </button>
        </div>
      )}

      <div className="cart-body">
      {cart.lines.length === 0 && lastSale ? (
        <LastSalePanel last={lastSale} onPrint={onPrintLast} smallest={smallestCoin(rounding.step)} />
      ) : cart.lines.length === 0 ? (
        <div className="empty">
          <span className="empty-art"><Icon name="cart" size={40} /></span>
          <strong>Le panier est vide</strong>
          <span>Scannez un article, ou touchez-le dans la liste à droite.</span>
        </div>
      ) : (
        <div className="lines" ref={linesRef}>
          {/* Panier rapide : − / + et poubelle sur la ligne ; le détail (poids, remise, TVA, stock) au toucher du nom. */}
          <table>
            <thead>
              <tr>
                <th>Article</th><th className="num">Qté</th><th className="num">Total</th>
                <th className="clear-all-cell">
                  <button type="button" className="clear-all" onClick={clearCart} title="Vider le panier (le client renonce)" aria-label="Tout annuler : vider le panier">
                    <Icon name="trash" size={16} /><span>Tout</span>
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {cart.lines.map((l) => {
                const unit = lineUnit(l);
                const t = lineTotals(l.quantity, l.unit_price_ttc, l.discount, l.tva_rate);
                const look = looks.get(l.product_id);
                const open = openLine === l.product_id;
                const outOfStock = soldWithoutStock(l);
                const needsPin = overLimit?.lines.includes(l.product_id) ?? false;
                return (
                  <Fragment key={l.product_id}>
                    <tr className={`line${open ? ' open' : ''}`} data-line={l.product_id} onClick={() => toggleLine(l.product_id)}>
                      <td>
                        <div className="item">
                          <span className={`item-badge ${look?.image ? 'photo' : look?.style ? '' : 'plain'}`} style={look?.image ? undefined : look?.style} aria-hidden="true">
                            {look?.image ? <img src={look.image} alt="" loading="lazy" /> : <Icon name={look?.icon ?? 'tag'} size={18} />}
                          </span>
                          <div className="item-text">
                            <button type="button" className="item-name" aria-expanded={open} aria-controls={`line-${l.product_id}`}
                              title="Détail : poids, remise, TVA, stock"
                              onClick={(e) => { e.stopPropagation(); toggleLine(l.product_id); }}>{l.name}</button>
                            <div className="item-meta">
                              {unitPrice(l.unit_price_ttc, unit)}
                              {l.regular_price && <span className="pill promo" title={`Promotion, au lieu de ${unitPrice(l.regular_price, unit)}`}><Icon name="tag" size={12} />promo</span>}
                              {l.discount > 0 && <span className="pill" title="Remise sur cette ligne">−{formatMad(l.discount)}</span>}
                              {outOfStock && <span className="pill bad" title={stockPin ? 'Hors stock : PIN responsable au paiement' : 'Hors stock : vente signalée'}><Icon name="box" size={12} />hors stock</span>}
                              {needsPin && <span className="pill bad approval-needed" title="Remise au-delà du plafond : PIN responsable au paiement"><Icon name="lock" size={12} />PIN</span>}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="num qty" onClick={(e) => e.stopPropagation()}>
                        {unit === 'kg' ? (
                          <button type="button" className="weight-chip" onClick={() => toggleLine(l.product_id)} title="Changer le poids">
                            <Icon name="weight" size={14} />{formatQuantity(l.quantity, unit)}
                          </button>
                        ) : (
                          <span className="line-stepper">
                            <button type="button" aria-label={`Un ${l.name} de moins`} disabled={l.quantity <= 1} onClick={() => setQuantity(l.product_id, l.quantity - 1)}><Icon name="minus" size={18} /></button>
                            <strong>{l.quantity}</strong>
                            <button type="button" aria-label={`Un ${l.name} de plus`} onClick={() => setQuantity(l.product_id, l.quantity + 1)}><Icon name="plus" size={18} /></button>
                          </span>
                        )}
                      </td>
                      {/* La clé change avec le montant : le total de la ligne clignote à chaque modification. */}
                      <td className="num line-total"><span className="flash" key={t.ttc}>{formatMad(t.ttc)}</span></td>
                      <td className="trash-cell">
                        <button type="button" className="line-trash" aria-label={`Retirer ${l.name}`} title="Retirer du panier"
                          onClick={(e) => { e.stopPropagation(); removeLine(l); }}>
                          <Icon name="trash" size={20} />
                        </button>
                      </td>
                    </tr>
                    {open && (
                      <tr className="line-detail" id={`line-${l.product_id}`}>
                        <td colSpan={4}>
                          <div className="detail">
                            {/* Au poids : le poids se corrige ici (à la pièce, − / + sont déjà sur la ligne). */}
                            {unit === 'kg' && (
                              <div className="detail-field"><span>Poids</span>
                                <QuantityField quantity={l.quantity} unit={unit} onChange={(q) => setQuantity(l.product_id, q)} />
                              </div>
                            )}
                            <label className="detail-field"><span>Remise</span>
                              <span className="money">
                                <input type="number" min={0} step={0.5} value={l.discount / 100} aria-label={`Remise sur ${l.name}, en dirhams`}
                                  data-scan-redirect onKeyDown={backToScanOnEnter}
                                  onChange={(e) => dispatch({ type: 'setDiscount', productId: l.product_id, discount: parseMad(e.target.value) ?? 0 })} />
                                DH
                              </span>
                            </label>
                            <div className="detail-facts">
                              {l.regular_price && <span>Promotion : {unitPrice(l.unit_price_ttc, unit)} au lieu de {unitPrice(l.regular_price, unit)}</span>}
                              <span>TVA {l.tva_rate} % : {formatMad(t.tva)} (HT {formatMad(t.ht)})</span>
                              <span className={outOfStock ? 'warn' : ''}>
                                {outOfStock ? (stockPin ? 'Hors stock, PIN responsable au paiement' : 'Hors stock, vente signalée') : 'Stock'} : {formatQuantity(l.stock, unit)}
                              </span>
                              {needsPin && <span className="warn">Remise au-delà du plafond : PIN responsable au paiement</span>}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

        {shownUndo && (
          <div className="undo-toast" role="status">
            <Icon name="trash" size={18} /><span>{shownUndo.text}</span>
            <button type="button" onClick={() => { shownUndo.run(); setUndo(null); focusScan(); }}><Icon name="undo" size={18} />Annuler</button>
          </div>
        )}
      </div>

      <div className="summary">
        {/* Frais d'un toucher (sachet, livraison…), cumulés ; « autre » pour un montant libre. Remise et SMS repliés,
            ce qui est réglé reste visible en pastilles. */}
        <div className="options-bar">
          {chargesOn && <span className="quick-charges" role="group" aria-label="Frais : sachet, livraison…">
            <span className="qc-label">Frais</span>
            {QUICK_CHARGES.map((c) => (
              <button type="button" key={c} className="qc" aria-label={`Ajouter ${formatMad(c)} de frais`}
                onClick={() => { dispatch({ type: 'addOtherCharges', amount: c }); focusScan(); }}>+{c / 100}</button>
            ))}
            <button type="button" className="qc" onClick={() => setEditingCharges(true)} aria-label="Autre montant de frais" title="Autre montant">
              <Icon name="edit" size={16} />
            </button>
            {cart.otherCharges > 0 && (
              <button type="button" className="pill charges-pill" onClick={() => { dispatch({ type: 'setOtherCharges', amount: 0 }); focusScan(); }}
                aria-label={`Retirer les frais (${formatMad(cart.otherCharges)})`} title="Retirer les frais">
                {formatMad(cart.otherCharges)}<Icon name="x" size={14} />
              </button>
            )}
          </span>}
          <button type="button" className={`btn secondary options-toggle ${showOptions ? 'on' : ''}`} aria-expanded={showOptions}
            onClick={() => setShowOptions((v) => !v)} title="Remise, SMS">
            <Icon name={showOptions ? 'chevron' : 'plus'} size={16} />Remise, SMS
          </button>
          {!showOptions && (
            <span className="option-pills">
              {cart.globalDiscount > 0 && (
                <button type="button" className={`pill ${overLimit?.global ? 'bad' : ''}`} onClick={() => setShowOptions(true)}>
                  {overLimit?.global && <Icon name="lock" size={12} />}Remise −{formatMad(cart.globalDiscount)}
                </button>
              )}
              {cart.sendSms && <button type="button" className="pill" onClick={() => setShowOptions(true)}>SMS</button>}
            </span>
          )}
        </div>
        {showOptions && <div className="adjust">
          <label title={special ? undefined : discountRight.state === 'pin' && discountLimit
            ? `Remise globale : seul jusqu’à ${discountLimit}, au-delà avec le PIN d’un responsable` : 'Remise globale sur le ticket'}>
            <span className="label-with-mark">{special ? `Remise client spécial (${cart.customer?.discount_percent} %)` : 'Remise'}{!special && <RightMark code="sale.discount" />}</span>
            <span className="money">
              <input type="number" min={0} step={0.5} value={cart.globalDiscount / 100} disabled={special}
                data-scan-redirect onKeyDown={backToScanOnEnter}
                title={special ? 'Remise fixée par le propriétaire pour ce client' : undefined}
                onChange={(e) => dispatch({ type: 'setGlobalDiscount', amount: parseMad(e.target.value) ?? 0 })} />
              DH
            </span>
            {overLimit?.global && <small className="warn approval-needed">Au-delà du plafond : PIN responsable au paiement</small>}
          </label>
          <label className="check" title={canSendSms(cart) ? 'Envoyer le ticket par SMS au client' : `SMS impossible : ${cart.customer ? 'client sans téléphone' : 'client de passage'}`}>
            <input type="checkbox" checked={cart.sendSms} disabled={!canSendSms(cart)} onChange={() => dispatch({ type: 'toggleSms' })} />
            SMS
          </label>
        </div>}
        <div className="total">
          <span className="label">Total à payer</span>
          <strong className="amount">{formatMad(cashDue)}</strong>
          <span className="details">{articles} article{articles > 1 ? 's' : ''} · HT {formatMad(totals.ht)} · TVA {formatMad(totals.tva)}</span>
          {cashGap !== 0 && (
            <span className="details rounding" title="Les espèces s’arrondissent à la plus petite pièce ; carte et QR au centime">
              Espèces ({roundingLabel(cashGap)}) · carte, QR : {formatMad(totals.ttc)}
            </span>
          )}
        </div>
      </div>

      {/* Même ordre que Falcon POS. */}
      <div className={`actions${qrOn ? '' : ' no-qr'}`}>
        {/* Une touche : le panier part en attente tout de suite ; une note s'ajoute ensuite dans la liste d'attente. */}
        <button className="action hold" disabled={cart.lines.length === 0} onClick={() => { onHold(''); focusScan(); }}><strong><Icon name="pause" size={22} />Mise en attente</strong><small>Reprendre plus tard</small></button>
        {/* « Multiple » de Falcon POS : plusieurs moyens de paiement pour une vente. */}
        <button className="action multiple" disabled={!payable} onClick={() => setPaying('multiple')}>
          <strong><Icon name="card" size={22} />Paiement mixte</strong><small>Carte, mobile, QR, crédit…</small>
        </button>
        <button className="action cash" disabled={!payable} onClick={() => setPaying('cash')}>
          <strong><Icon name="cash" size={28} />Espèces</strong><small>Avec rendu de monnaie · F2</small>
        </button>
        {qrOn && (
          <button className="action qr" disabled={!payable} onClick={() => setPaying('qr')}>
            <strong><Icon name="qr" size={22} />QR code</strong><small>Le client scanne et paie</small>
          </button>
        )}
        {/* « Pay All » de Falcon POS : tout le total en espèces, sans fenêtre. */}
        <button className="action exact" disabled={!payable} onClick={payExact}>
          <strong><Icon name="check" size={28} />Montant exact</strong><small>Espèces, sans rendu · F4</small>
        </button>
      </div>

      {attaching && (
        <AttachBarcodeModal code={attaching} storeId={storeId} products={products} online={online}
          onAttached={(product) => { setAttaching(null); setScanError(null); setUnknownCode(null); onPick(product); focusScan(); }}
          onClose={() => { setAttaching(null); focusScan(); }} />
      )}
      {paying === 'cash' && (
        <CashModal total={cashDue} gap={cashGap} smallest={smallestCoin(rounding.step)} onPay={(received) => pay([{ method: 'cash', amount: cashDue }], received)}
          onClose={() => { setPaying(null); focusScan(); }} />
      )}
      {editingCharges && (
        <ChargesModal current={cart.otherCharges}
          onSave={(cents) => { dispatch({ type: 'setOtherCharges', amount: cents }); setEditingCharges(false); focusScan(); }}
          onClose={() => { setEditingCharges(false); focusScan(); }} />
      )}
      {paying === 'qr' && (
        <QrPaymentModal total={totals.ttc} onPay={() => pay([{ method: 'qr', amount: totals.ttc }], 0)}
          onClose={() => { setPaying(null); focusScan(); }} />
      )}
      {paying === 'multiple' && (
        <MultiPaymentModal total={totals.ttc} hasCustomer={cart.customer !== null} rounding={rounding}
          onPay={(payments) => pay(payments, payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0))}
          onClose={() => { setPaying(null); focusScan(); }} />
      )}
    </section>
  );
}

/** Durée du bandeau « Annuler » après la poubelle ou « Tout annuler ». */
const UNDO_MS = 5000;

// Sous « Aucun article » : donner ce code à un article existant (catalogue Falcon sans codes-barres, mis en avant tant
// qu'il en reste) ou créer l'article.
function UnknownCodeActions({ code, attachFirst, canAttach, canCreate, onAttach, onCreate }: {
  code: string; attachFirst: boolean; canAttach: boolean; canCreate: boolean; onAttach: () => void; onCreate: () => void;
}) {
  // Sans les droits catalog.barcode et catalog.create (0.18) : dire quoi faire plutôt que proposer un bouton refusé.
  if (!canAttach && !canCreate) {
    return <p className="scan-unknown muted">Article inconnu : appelez un responsable pour le créer, ou demandez ce droit à l’administrateur.</p>;
  }
  const attach = (
    <button key="attach" type="button" className={`btn ${attachFirst ? 'primary' : 'secondary'}`} onClick={onAttach}>
      <Icon name="tag" size={16} />Associer à un article
    </button>
  );
  const create = (
    <button key="create" type="button" className={`btn ${attachFirst ? 'secondary' : 'primary'}`} onClick={onCreate}>
      <Icon name="plus" size={16} />Créer l’article {code}
    </button>
  );
  const buttons = (attachFirst ? [attach, create] : [create, attach]).filter((b) => (b === attach ? canAttach : canCreate));
  return <div className="scan-unknown">{buttons}</div>;
}
