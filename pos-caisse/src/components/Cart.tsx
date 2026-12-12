import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type FormEvent } from 'react';
import { categoryHue, categoryPictogram } from '../lib/categoryLook';
import { parseMad } from '../lib/money';
import { lookupScan } from '../lib/scan';
import { readScan, recordStroke, type Stroke } from '../lib/scanKeys';
import { smallestCoin } from '../lib/change';
import { play } from '../lib/sound';
import { roundingLabel } from '../lib/roundingRule';
import { formatMad, lineTotals, roundCash, saleTotals, type RoundingRule } from '../lib/totals.js';
import { formatQuantity, lineUnit, unitPrice } from '../lib/units';
import { hasProductsWithoutBarcode, scannedCode } from '../state/unknownCode';
import { articleCount, canSendSms, isSpecialCustomer, orderCode, quantityError, soldWithoutStock, type CartAction, type CartState } from '../state/cart';
import type { DiscountExcess } from '../state/permissions';
import type { LastSale } from '../state/sales';
import type { BarcodeRule, Category, Payment, Product } from '../types';
import { AttachBarcodeModal } from './AttachBarcodeModal';
import { CashModal } from './CashModal';
import { ChargesModal } from './ChargesModal';
import { CustomerPicker } from './CustomerPicker';
import { RightMark } from './rights';
import { useRight, useRightsValue } from './rightsContext';
import { HoldModal } from './HoldModal';
import { LastSalePanel } from './LastSalePanel';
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

export function Cart({ cart, dispatch, products, categories, barcodeRules, onPick, lastSale, onPrintLast, overLimit, onCheckout, onHold, canAddSpecial, storeId, rounding, online, onNewProduct, onOrderCode }: Props) {
  const [editingCharges, setEditingCharges] = useState(false);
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
  const [paying, setPaying] = useState<'cash' | 'qr' | 'multiple' | 'hold' | null>(null);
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
        style: hue === null ? undefined : ({ '--hue': hue } as CSSProperties),
      }];
    }));
  }, [products, categories]);
  const setQuantity = (productId: string, q: number) => dispatch({ type: 'setQuantity', productId, quantity: q });
  // Ligne ouverte (quantité, remise, TVA, stock) : une seule à la fois ; le reste du panier reste sur une ligne.
  const [openLine, setOpenLine] = useState<string | null>(null);
  const toggleLine = (productId: string) => setOpenLine((open) => (open === productId ? null : productId));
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

  // Une douchette tape le code puis « Entrée » : on traite donc la saisie comme un formulaire.
  function scan(e: FormEvent) {
    e.preventDefault();
    // Clavier AZERTY : on relit le code d'après les touches physiques, pas d'après les caractères du champ.
    const isKnown = (t: string) => {
      const r = lookupScan(t, products, barcodeRules);
      return r !== null && r.kind !== 'error';
    };
    const text = readScan(strokes.current, scanRef.current?.value ?? '', isKnown);
    strokes.current = [];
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

  return (
    <section className="panel cart-panel">
      <div className="cart-top">
        <form className="scan" onSubmit={scan}>
          <div className="field">
            <Icon name="barcode" />
            <input id="scan" ref={scanRef} autoFocus autoComplete="off" data-scan="manual" onInput={() => { setScanError(null); setUnknownCode(null); }}
              onKeyDown={(e) => recordStroke(strokes.current, e.nativeEvent, performance.now())}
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

      {cart.lines.length === 0 && lastSale ? (
        <LastSalePanel last={lastSale} onPrint={onPrintLast} smallest={smallestCoin(rounding.step)} />
      ) : cart.lines.length === 0 ? (
        <div className="empty">
          <span className="empty-art"><Icon name="cart" size={40} /></span>
          <strong>Le panier est vide</strong>
          <span>Scannez un article, ou touchez-le dans la liste à droite.</span>
        </div>
      ) : (
        <div className="lines">
          {/* Panier compact : une ligne par article (nom, quantité, total) ; quantité, remise, TVA et stock au toucher. */}
          <table>
            <thead>
              <tr><th>Article</th><th className="num">Qté</th><th className="num">Total</th><th><span className="sr-only">Détail</span></th></tr>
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
                    <tr className={`line${open ? ' open' : ''}`} onClick={() => toggleLine(l.product_id)}>
                      <td>
                        <div className="item">
                          <span className={`item-badge ${look?.style ? '' : 'plain'}`} style={look?.style} aria-hidden="true">
                            <Icon name={look?.icon ?? 'tag'} size={16} />
                          </span>
                          <div className="item-text">
                            <button type="button" className="item-name" aria-expanded={open} aria-controls={`line-${l.product_id}`}
                              onClick={(e) => { e.stopPropagation(); toggleLine(l.product_id); }}>{l.name}</button>
                            <div className="item-meta">
                              {unitPrice(l.unit_price_ttc, unit)}
                              {l.regular_price && <span className="promo-meta"> · promo, au lieu de {unitPrice(l.regular_price, unit)}</span>}
                              {l.discount > 0 && <> · remise {formatMad(l.discount)}</>}
                              {outOfStock && <span className="warn">{stockPin ? ' · hors stock : PIN responsable au paiement' : ' · hors stock'}</span>}
                              {needsPin && <span className="warn approval-needed"> · PIN responsable</span>}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="num qty">{formatQuantity(l.quantity, unit)}</td>
                      {/* La clé change avec le montant : le total de la ligne clignote à chaque modification. */}
                      <td className="num line-total"><span className="flash" key={t.ttc}>{formatMad(t.ttc)}</span></td>
                      <td className="chevron" aria-hidden="true"><Icon name="chevron" size={16} /></td>
                    </tr>
                    {open && (
                      <tr className="line-detail" id={`line-${l.product_id}`}>
                        <td colSpan={4}>
                          <div className="detail">
                            <div className="detail-field"><span>Quantité</span>
                              <QuantityField quantity={l.quantity} unit={unit} onChange={(q) => setQuantity(l.product_id, q)} />
                            </div>
                            <label className="detail-field"><span>Remise</span>
                              <span className="money">
                                <input type="number" min={0} step={0.5} value={l.discount / 100} aria-label={`Remise sur ${l.name}, en dirhams`}
                                  onChange={(e) => dispatch({ type: 'setDiscount', productId: l.product_id, discount: parseMad(e.target.value) ?? 0 })} />
                                DH
                              </span>
                            </label>
                            <div className="detail-facts">
                              <span>TVA {l.tva_rate} % : {formatMad(t.tva)} (HT {formatMad(t.ht)})</span>
                              <span className={outOfStock ? 'warn' : ''}>
                                {outOfStock ? (stockPin ? 'Hors stock, PIN responsable au paiement' : 'Hors stock, vente signalée') : 'Stock'} : {formatQuantity(l.stock, unit)}
                              </span>
                              {needsPin && <span className="warn">Remise au-delà du plafond : PIN responsable au paiement</span>}
                            </div>
                            <button type="button" className="btn secondary danger-text remove-line" aria-label={`Retirer ${l.name}`}
                              onClick={() => { dispatch({ type: 'remove', productId: l.product_id }); setOpenLine(null); }}>
                              <Icon name="trash" size={16} />Retirer
                            </button>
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

      <div className="summary">
        <div className="adjust">
          <div className="charges">
            <button type="button" className="btn secondary" onClick={() => setEditingCharges(true)} title="Frais supplémentaires (sachet, livraison…)">
              <Icon name="plus" size={16} />{cart.otherCharges > 0 ? `Frais ${formatMad(cart.otherCharges)}` : 'Frais'}
            </button>
          </div>
          <label title={special ? undefined : discountRight.state === 'pin' && discountLimit
            ? `Remise globale : seul jusqu’à ${discountLimit}, au-delà avec le PIN d’un responsable` : 'Remise globale sur le ticket'}>
            <span className="label-with-mark">{special ? `Remise client spécial (${cart.customer?.discount_percent} %)` : 'Remise'}{!special && <RightMark code="sale.discount" />}</span>
            <span className="money">
              <input type="number" min={0} step={0.5} value={cart.globalDiscount / 100} disabled={special}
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
        </div>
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
      <div className="actions">
        <button className="action hold" disabled={cart.lines.length === 0} onClick={() => setPaying('hold')}><strong><Icon name="pause" size={22} />Mise en attente</strong><small>Reprendre plus tard</small></button>
        {/* « Multiple » de Falcon POS : plusieurs moyens de paiement pour une vente. */}
        <button className="action multiple" disabled={!payable} onClick={() => setPaying('multiple')}>
          <strong><Icon name="card" size={22} />Paiement mixte</strong><small>Carte, mobile, QR, crédit…</small>
        </button>
        <button className="action cash" disabled={!payable} onClick={() => setPaying('cash')}>
          <strong><Icon name="cash" size={28} />Espèces</strong><small>Avec rendu de monnaie · F2</small>
        </button>
        <button className="action qr" disabled={!payable} onClick={() => setPaying('qr')}>
          <strong><Icon name="qr" size={22} />QR code</strong><small>Le client scanne et paie</small>
        </button>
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
      {paying === 'hold' && (
        <HoldModal total={totals.ttc} articles={articles}
          onHold={(note) => { setPaying(null); onHold(note); focusScan(); }}
          onClose={() => { setPaying(null); focusScan(); }} />
      )}
    </section>
  );
}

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
