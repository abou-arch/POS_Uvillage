import { useState, type FormEvent } from 'react';
import {
  closingError, closingNote, closingSteps, countedError, GAP_REASONS, gapText, MAX_TEXT_LENGTH, methodCounts, methodsToCheck,
  thresholdError, type ClosingStep, type Counted, type Expected,
} from '../lib/cashSession';
import { needsApproval, type Rights } from '../state/permissions';
import { parseSignedMad } from '../lib/money';
import { formatMad } from '../lib/totals.js';
import { METHOD_LABELS } from '../state/payment';
import { useCashInput } from '../state/useCashInput';
import type { CashCountLine, CountedMethod, Role } from '../types';
import { CashInput } from './CashInput';
import { Modal } from './Modal';
import { Icon, type IconName } from './ui';

// Fermeture de la caisse (§9), pas à pas, en mots simples (beta : caissiers peu à l'aise avec l'écrit et les calculs).
//   1. Compter l'argent du tiroir, billet par billet : le total se calcule seul. Le montant attendu n'est pas montré,
//      pour que le tiroir soit vraiment compté.
//   2. Carte, mobile, QR code (seulement ceux qui ont servi) : « Le terminal affiche-t-il 350,00 DH ? » Oui / Non,
//      rien de présélectionné : le caissier doit regarder l'appareil.
//   3. Résultat : « Tout est juste » ou « Il manque 20,00 DH ». Un écart s'explique d'un bouton (la note est écrite
//      pour le caissier). Au-delà du seuil du magasin, un responsable autorise avec son PIN (§11). Un seul bouton ferme.
// Impossible tant qu'une vente est en attente ou qu'un panier est en cours. Les règles sont dans lib/cashSession.ts.

type Other = Exclude<CountedMethod, 'cash'>;
const DEVICE: Record<Other, string> = {
  card: 'Le terminal de carte',
  mobile: 'L’application de paiement mobile',
  qr: 'L’application QR code',
};
const ICONS: Record<CountedMethod, IconName> = { cash: 'cash', card: 'card', mobile: 'swap', qr: 'qr' };
const STEP_TITLES: Record<ClosingStep, string> = {
  cash: 'Comptez l’argent du tiroir',
  others: 'Vérifiez carte, mobile et QR code',
  result: 'Résultat',
};

export function CloseSessionModal({ expected, role, threshold, blocker, onShowHeld, onConfirm, onClose }: {
  expected: Expected;
  role: Role | Rights;
  threshold: number;
  blocker: string | null;
  onShowHeld: (() => void) | null; // ventes en attente : à reprendre ou supprimer d'abord
  onConfirm: (counted: Counted, cashCount: CashCountLine[] | null, note: string) => Promise<void>;
  onClose: () => void;
}) {
  const steps = closingSteps(expected);
  const others = methodsToCheck(expected);
  const [step, setStep] = useState<ClosingStep>('cash');
  const cash = useCashInput(undefined, 'count');
  const [fixed, setFixed] = useState<Partial<Record<Other, string>>>({}); // « Non » : montant affiché par l'appareil
  const [agreed, setAgreed] = useState<Partial<Record<Other, true>>>({}); // « Oui » : rien de présélectionné, il faut regarder l'appareil
  const [reason, setReason] = useState<string | null>(null);
  const [extra, setExtra] = useState('');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  if (blocker) {
    return (
      <Modal title="Fermer la caisse" onClose={onClose}>
        <div className="modal-body">
          <p className="notice" role="alert"><Icon name="alert" size={18} />{blocker}</p>
          <div className="modal-actions">
            <button type="button" className="btn secondary" onClick={onClose}>Retour</button>
            {onShowHeld && (
              <button type="button" className="btn primary" data-autofocus onClick={onShowHeld}>
                <Icon name="pause" size={18} />Voir la liste d’attente
              </button>
            )}
          </div>
        </div>
      </Modal>
    );
  }

  // Carte, mobile, QR : l'attendu, sauf si le caissier a dit « Non » et tapé le montant de l'appareil.
  const otherCounted = (m: Other) => {
    const text = fixed[m];
    if (text === undefined) return expected[m];
    return text.trim() === '' ? null : parseSignedMad(text);
  };
  const counted: Counted = { cash: cash.cents, card: otherCounted('card'), mobile: otherCounted('mobile'), qr: otherCounted('qr') };
  const counts = methodCounts(expected, counted);
  const gap = counts?.some((c) => c.difference !== 0) ?? false;
  const note = closingNote(reason, extra);
  const overLimit = counts && needsApproval(role, 'closing') ? thresholdError(counts, threshold, role) : null;
  const error = cash.countError ?? closingError({ counted, expected, cashCount: cash.cashCount, note });
  const index = steps.indexOf(step);

  // Ce qui bloque l'étape en cours (affiché quand on essaie d'avancer).
  const cashProblem = cash.countError
    ?? (cash.empty ? 'Tapez combien vous avez de billets et de pièces. Tiroir vide : choisissez « Montant » et tapez 0.' : null)
    ?? (countedError(cash.cents) ? 'Montant des espèces illisible.' : null);
  const othersProblem = others.map((m) => {
    if (fixed[m] === undefined) return agreed[m] ? null : `${METHOD_LABELS[m]} : touchez Oui ou Non.`;
    return countedError(otherCounted(m), m) ? `${METHOD_LABELS[m]} : tapez le montant affiché.` : null;
  }).find(Boolean) ?? null;
  const problem = step === 'cash' ? cashProblem : step === 'others' ? othersProblem : error;

  const go = (to: ClosingStep) => { setTried(false); setStep(to); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (problem || saving) return;
    if (step !== 'result') {
      go(steps[index + 1]);
      return;
    }
    setSaving(true);
    try {
      await onConfirm(counted, cash.cashCount, note);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Fermer la caisse" className="wide closing" onClose={onClose}>
      <form className="pay closing-steps" onSubmit={submit}>
        <ol className="steps" aria-label="Étapes">
          {steps.map((s, i) => (
            <li key={s} className={i < index ? 'done' : i === index ? 'current' : undefined} aria-current={i === index ? 'step' : undefined}>
              {STEP_TITLES[s]}
            </li>
          ))}
        </ol>

        {step === 'cash' && (
          <CashInput input={cash} label={cash.mode === 'count' ? 'Combien de billets et de pièces de chaque sorte ?' : 'Combien d’argent y a-t-il dans le tiroir ?'} invalid={tried && cashProblem !== null} autoFocus />
        )}

        {step === 'others' && (
          <div className="check-list">
            {others.map((m) => (
              <div key={m} className="check-row">
                <span className="check-icon"><Icon name={ICONS[m]} /></span>
                <div className="check-text">
                  <strong>{METHOD_LABELS[m]}</strong>
                  <span>{DEVICE[m]} affiche-t-il <b>{formatMad(expected[m])}</b> ?</span>
                  {fixed[m] !== undefined && (
                    <span className="money">
                      <input inputMode="decimal" autoComplete="off" autoFocus placeholder="0,00" value={fixed[m]}
                        aria-label={`${METHOD_LABELS[m]} : montant affiché`} aria-invalid={tried && countedError(otherCounted(m), m) !== null}
                        onChange={(e) => setFixed((f) => ({ ...f, [m]: e.target.value }))} />
                      DH
                    </span>
                  )}
                </div>
                <div className="segmented yes-no" role="radiogroup" aria-label={`${METHOD_LABELS[m]} : montant juste ?`}>
                  <button type="button" role="radio" aria-checked={agreed[m] === true} className={agreed[m] ? 'active' : ''}
                    onClick={() => { setFixed(({ [m]: _dropped, ...rest }) => rest); setAgreed((a) => ({ ...a, [m]: true })); }}>
                    <Icon name="check" size={16} />Oui
                  </button>
                  <button type="button" role="radio" aria-checked={fixed[m] !== undefined} className={fixed[m] !== undefined ? 'active' : ''}
                    onClick={() => { setFixed((f) => ({ ...f, [m]: f[m] ?? '' })); setAgreed(({ [m]: _dropped, ...rest }) => rest); }}>
                    Non
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {step === 'result' && counts && (
          <>
            <div className={`closing-result ${gap ? 'gap' : 'ok'}`} role="status">
              <Icon name={gap ? 'alert' : 'check'} size={28} />
              <strong>{gap ? 'Il y a un écart' : 'Tout est juste'}</strong>
            </div>
            <ul className="closing-lines">
              {counts.filter((c) => c.method === 'cash' || others.includes(c.method as Other)).map((c) => (
                <li key={c.method} className={c.difference === 0 ? 'ok' : 'gap'}>
                  <span className="check-icon"><Icon name={ICONS[c.method]} size={18} /></span>
                  <span className="line-label">
                    <strong>{METHOD_LABELS[c.method]}</strong>
                    <small>Compté {formatMad(c.counted)} · prévu {formatMad(c.expected)}</small>
                  </span>
                  <b>{gapText(c.difference)}</b>
                </li>
              ))}
            </ul>
            {gap && (
              <>
                <button type="button" className="btn secondary recount" onClick={() => go('cash')}>
                  <Icon name="cash" size={18} />Recompter le tiroir
                </button>
                <fieldset className="reasons">
                  <legend>Pourquoi cet écart ? Touchez une réponse.</legend>
                  <div className="reason-chips">
                    {GAP_REASONS.map((r) => (
                      <button key={r} type="button" className={`chip${reason === r ? ' on' : ''}`} aria-pressed={reason === r}
                        onClick={() => setReason(reason === r ? null : r)}>
                        {r}
                      </button>
                    ))}
                  </div>
                  <label>
                    <span>Autre chose à dire ? <small>(facultatif)</small></span>
                    <input value={extra} maxLength={MAX_TEXT_LENGTH} autoComplete="off" onChange={(e) => setExtra(e.target.value)} />
                  </label>
                </fieldset>
              </>
            )}
            {overLimit && <p className="notice" role="status"><Icon name="lock" size={18} />Écart important : un responsable doit valider avec son PIN.</p>}
            <p className="muted small">Après la fermeture, on ne peut plus vendre dans cette session.</p>
          </>
        )}

        {tried && problem && <p className="field-error" role="alert">{step === 'result' && gap && !note ? 'Touchez une réponse pour dire pourquoi il y a un écart.' : problem}</p>}

        <div className="modal-actions">
          {index === 0
            ? <button type="button" className="btn secondary" onClick={onClose}>Annuler</button>
            : <button type="button" className="btn secondary" onClick={() => go(steps[index - 1])}><Icon name="chevronLeft" size={18} />Retour</button>}
          {step === 'result'
            ? <button className="btn danger big" disabled={saving}><Icon name="lock" size={18} />Fermer la caisse</button>
            : <button className="btn primary big">Suivant<Icon name="chevronRight" size={18} /></button>}
        </div>
      </form>
    </Modal>
  );
}
