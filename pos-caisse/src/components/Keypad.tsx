import { KEYPAD_KEYS, pressKey, WEIGHT_FORMAT, type KeypadFormat, type KeypadKey } from '../lib/keypad';
import { Icon } from './ui';

// Pavé numérique pour l'écran tactile de la caisse : touches de 56 px au moins, virgule, effacement.
export function Keypad({ value, onChange, label, format = WEIGHT_FORMAT }: {
  value: string; onChange: (text: string) => void; label: string; format?: KeypadFormat;
}) {
  const press = (key: KeypadKey) => onChange(pressKey(value, key, format));
  return (
    <div className="keypad" role="group" aria-label={label}>
      {KEYPAD_KEYS.map((k) => (
        <button key={k} type="button" onClick={() => press(k)} aria-label={k === 'back' ? 'Effacer le dernier chiffre' : k === ',' ? 'Virgule' : k}>
          {k === 'back' ? <Icon name="x" size={20} /> : k}
        </button>
      ))}
      <button type="button" className="keypad-clear" onClick={() => press('clear')}>Tout effacer</button>
    </div>
  );
}
