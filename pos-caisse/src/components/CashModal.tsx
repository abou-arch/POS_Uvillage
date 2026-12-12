import { useRef, useState, type FormEvent } from 'react';
import { madInput, parseMad } from '../lib/money';
import { roundingLabel } from '../lib/roundingRule';
import { formatMad } from '../lib/totals.js';
import { moneyName } from '../lib/change';
import { MONEY_FORMAT } from '../lib/keypad';
import { cashError, QUICK_CASH, QUICK_COINS } from '../state/payment';
import { ChangePieces, MoneyPiece } from './Money';
import { Keypad } from './Keypad';
import { Modal } from './Modal';
import { Icon } from './ui';

// Paiement en espèces : montant reçu (billets ou saisie) et rendu de monnaie calculé.
// gap (0.26) : écart d'arrondi des espèces déjà compris dans total (37,20 DH TTC → 37,00 DH, gap −20).
// smallest : plus petite pièce rendue (½ DH, ou 0,10 DH selon le réglage d'arrondi).
export function CashModal({ total, gap = 0, smallest = 50, onPay, onClose }: {
  total: number; gap?: number; smallest?: number; onPay: (received: number) => void; onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [keypad, setKeypad] = useState(false); // pavé à l'écran, pour un montant que les billets ne font pas
  const input = useRef<HTMLInputElement>(null);
  const received = parseMad(text);
  const error = text.trim() === '' ? null : cashError(total, received);
  const ready = received !== null && error === null;

  // Les billets s'additionnent (200 + 50 pour 230 DH) ; le focus revient au champ pour valider avec Entrée.
  function fill(value: string) {
    setText(value);
    input.current?.focus();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (ready) onPay(received);
  }

  return (
    <Modal title="Paiement en espèces" onClose={onClose}>
      <form className="pay" onSubmit={submit}>
        <div className="pay-due"><span>Total à payer</span><strong>{formatMad(total)}</strong></div>
        {gap !== 0 && <p className="pay-rounding">TTC {formatMad(total - gap)}, {roundingLabel(gap)} : les espèces s’arrondissent à la pièce.</p>}
        <label className="pay-field">
          <span>Montant reçu</span>
          <span className="money big">
            <input ref={input} data-autofocus inputMode="none" autoComplete="off" placeholder="0,00"
              aria-invalid={!!error} value={text} onChange={(e) => setText(e.target.value)} />
            DH
          </span>
        </label>
        {/* Billets et pièces dessinés : on touche ceux que le client a donnés, ils s'additionnent (200 + 50 + ½ = 250,50 DH). */}
        <div className="bills pictures">
          {!keypad && [...QUICK_CASH, ...QUICK_COINS].sort((a, b) => b - a).map((piece) => (
            <button type="button" key={piece} className={piece < 1000 ? 'coin' : undefined} aria-label={`Ajouter une ${moneyName(piece)}`}
              onClick={() => fill(madInput((received ?? 0) + piece))}>
              <MoneyPiece value={piece} height={piece < 1000 ? 46 : 40} /><small>+{piece === 50 ? '½' : piece / 100}</small>
            </button>
          ))}
          {!keypad && <button type="button" className="clear" aria-label="Effacer le montant reçu" onClick={() => fill('')}><Icon name="x" size={20} /></button>}
          <button type="button" className="wide" onClick={() => fill(madInput(total))}><Icon name="check" size={18} />Compte juste</button>
          <button type="button" className={`keypad-toggle ${keypad ? 'on' : ''}`} aria-pressed={keypad} onClick={() => setKeypad((v) => !v)}
            aria-label={keypad ? 'Revenir aux billets et pièces' : 'Pavé numérique'} title={keypad ? 'Revenir aux billets et pièces' : 'Taper le montant au pavé'}>
            {keypad ? <MoneyPiece value={2000} height={22} /> : '123'}
          </button>
        </div>
        {keypad && <Keypad value={text} onChange={setText} label="Pavé numérique du montant reçu" format={MONEY_FORMAT} />}
        <div className={`change ${ready ? 'ok' : ''}`}>
          <span>Rendu à donner</span>
          <strong>{ready ? formatMad(received - total) : '—'}</strong>
        </div>
        {ready && received > total && <ChangePieces amount={received - total} smallest={smallest} />}
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn secondary" onClick={onClose}>Annuler</button>
          <button className="btn validate" disabled={!ready}><Icon name="check" size={18} />Valider la vente</button>
        </div>
      </form>
    </Modal>
  );
}
