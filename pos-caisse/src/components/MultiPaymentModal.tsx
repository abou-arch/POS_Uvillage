import { useRef, useState, type FormEvent } from 'react';
import { MONEY_FORMAT } from '../lib/keypad';
import { madInput, parseMad } from '../lib/money';
import { roundingLabel } from '../lib/roundingRule';
import { cashRounding, formatMad, roundCash, type RoundingRule } from '../lib/totals.js';
import { METHOD_LABELS, paymentsError } from '../state/payment';
import type { Payment, PaymentMethod } from '../types';
import { Keypad } from './Keypad';
import { Modal } from './Modal';
import { useFeature } from './featuresContext';
import { useRight } from './rightsContext';
import { Icon } from './ui';

interface Row { key: number; method: PaymentMethod; text: string }
const METHODS: PaymentMethod[] = ['cash', 'card', 'mobile', 'qr', 'credit'];

/** Mode remboursement (§10) : moyens proposés, contrôle des montants, et crédit possible ou non. */
export interface RefundMode {
  initial: Payment[];
  check: (payments: Payment[]) => string | null;
  creditAllowed: boolean; // seulement si la vente d'origine a du crédit pas encore remboursé
}

// Paiement mixte (« Multiple » de Falcon POS) : plusieurs moyens de paiement pour une même vente.
// En mode remboursement, la même fenêtre dit comment l'argent est rendu au client.
export function MultiPaymentModal({ total, hasCustomer, refund, rounding = null, onPay, onClose }: {
  total: number;
  rounding?: RoundingRule | null; // arrondi des espèces (0.26) : seule la part en espèces s'arrondit
  hasCustomer: boolean; // le crédit n'est possible que pour un client
  refund?: RefundMode;
  onPay: (payments: Payment[]) => void;
  onClose: () => void;
}) {
  // Vente à crédit (permission customer.credit, 0.18) : retirée si elle est refusée, avec le PIN d'un responsable sinon.
  const creditRight = useRight('customer.credit');
  // Fonctionnalités du magasin (0.36) : crédit ou QR éteints, retirés de la vente (un retour peut toujours réduire un crédit).
  const creditOn = useFeature('credit');
  const qrOn = useFeature('qr');
  const methods = METHODS.filter((m) => (m !== 'credit' || refund || (creditOn && creditRight.visible)) && (m !== 'qr' || refund || qrOn));
  const creditPin = !refund && creditRight.state === 'pin';
  const creditAllowed = refund ? refund.creditAllowed : hasCustomer;
  const creditHint = refund ? ' (pas de crédit à réduire)' : ' (choisir un client)';
  const nextKey = useRef(100); // clés des lignes ajoutées ; les lignes de départ ont 1, 2…
  const [rows, setRows] = useState<Row[]>(() =>
    (refund?.initial.length ? refund.initial : [{ method: 'cash' as const, amount: roundCash(total, rounding) }])
      .map((p, i) => ({ key: i + 1, method: p.method, text: madInput(p.amount) })));
  const payments: Payment[] = rows.map((r) => ({ method: r.method, amount: parseMad(r.text) ?? NaN }));
  const error = refund ? refund.check(payments) : paymentsError(total, payments, hasCustomer, rounding);
  const paid = payments.reduce((s, p) => s + (Number.isFinite(p.amount) ? p.amount : 0), 0);
  const direction = refund ? 'refund' : 'pay';
  const gap = payments.every((p) => Number.isFinite(p.amount)) ? cashRounding(total, payments, rounding, direction) : 0;

  const update = (key: number, change: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...change } : r)));
  // Pavé à l'écran : il tape dans la ligne touchée ; le premier chiffre remplace le montant proposé.
  const [activeKey, setActiveKey] = useState<number | null>(null);
  const [fresh, setFresh] = useState(true);
  const active = rows.find((r) => r.key === activeKey) ?? rows[0];
  const activate = (key: number) => { setActiveKey(key); setFresh(true); };

  // Une nouvelle ligne propose un autre moyen de paiement et ce qui reste à payer.
  function addRow() {
    const used = new Set(rows.map((r) => r.method));
    const method = methods.find((m) => !used.has(m) && (m !== 'credit' || creditAllowed)) ?? 'card';
    const rest = total - paid;
    const amount = method === 'cash' ? roundCash(rest, rounding, direction) : rest; // espèces : à la pièce près (0.26)
    const key = nextKey.current++;
    setRows([...rows, { key, method, text: rest > 0 ? madInput(amount) : '' }]);
    activate(key);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!error) onPay(payments);
  }

  return (
    <Modal title={refund ? 'Remboursement' : 'Paiement mixte'} onClose={onClose} className="wide">
      <form className="pay" onSubmit={submit}>
        <div className="pay-due"><span>{refund ? 'Total à rembourser' : 'Total à payer'}</span><strong>{formatMad(total)}</strong></div>
        {gap !== 0 && <p className="pay-rounding">Espèces : {roundingLabel(gap)}, soit {formatMad(total + gap)} en tout.</p>}
        <div className="pay-rows">
          {rows.map((r, i) => (
            <div className={`pay-row ${r.key === active?.key ? 'active' : ''}`} key={r.key} onClick={() => { if (r.key !== active?.key) activate(r.key); }}>
              <select value={r.method} aria-label={refund ? 'Moyen de remboursement' : 'Moyen de paiement'}
                onChange={(e) => update(r.key, { method: e.target.value as PaymentMethod })}>
                {methods.map((m) => (
                  <option key={m} value={m} disabled={m === 'credit' && !creditAllowed}>
                    {METHOD_LABELS[m]}{m === 'credit' && !creditAllowed ? creditHint : m === 'credit' && creditPin ? ' (PIN responsable)' : ''}
                  </option>
                ))}
              </select>
              <span className="money">
                <input inputMode="none" autoComplete="off" aria-label={`Montant ${METHOD_LABELS[r.method]}`}
                  data-autofocus={i === 0 ? true : undefined} value={r.text} onFocus={(e) => { e.target.select(); if (r.key !== active?.key) activate(r.key); }}
                  onChange={(e) => update(r.key, { text: e.target.value })} />
                DH
              </span>
              <button type="button" className="remove" aria-label="Retirer cette ligne" disabled={rows.length === 1}
                onClick={() => setRows(rows.filter((x) => x.key !== r.key))}><Icon name="trash" size={18} /></button>
            </div>
          ))}
        </div>
        <button type="button" className="link add-payment" onClick={addRow}>
          <Icon name="plus" size={16} />{refund ? 'Ajouter un moyen de remboursement' : 'Ajouter un moyen de paiement'}
        </button>
        {active && (
          <Keypad value={fresh ? '' : active.text} label={`Pavé numérique : montant ${METHOD_LABELS[active.method]}`} format={MONEY_FORMAT}
            onChange={(text) => { update(active.key, { text }); setFresh(false); }} />
        )}
        <p className={`pay-status ${error ? 'pending' : 'ok'}`} role="status">{error ?? 'Le compte est bon.'}</p>
        <div className="modal-actions">
          <button type="button" className="btn secondary" onClick={onClose}>{refund ? 'Retour aux articles' : 'Annuler'}</button>
          <button className="btn validate" disabled={!!error}>
            <Icon name="check" size={18} />{refund ? 'Valider le remboursement' : 'Valider la vente'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
