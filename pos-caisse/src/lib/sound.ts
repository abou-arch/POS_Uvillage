// Sons de la caisse (interface pour qui ne lit pas) : un bip court quand un article entre au panier, un son grave
// quand quelque chose ne va pas, trois notes montantes quand la vente est encaissée. Produits par le navigateur
// (Web Audio), sans fichier ni dépendance. Coupés ou remis par le bouton haut-parleur, réglage gardé sur le poste.
import { browserStorage, readText, type StorageLike } from './storage';

export type SoundKind = 'add' | 'error' | 'done';

/** Notes de chaque son : [fréquence en Hz, durée en secondes]. */
export const TONES: Record<SoundKind, [number, number][]> = {
  add: [[1046, 0.07]],
  error: [[247, 0.16], [196, 0.26]],
  done: [[659, 0.09], [880, 0.09], [1319, 0.16]],
};

const OFF_KEY = 'pos.soundOff';

export const soundOn = (storage: StorageLike | null = browserStorage()) => readText(OFF_KEY, storage) !== '1';

export function setSoundOn(on: boolean, storage: StorageLike | null = browserStorage()) {
  try {
    if (on) storage?.removeItem(OFF_KEY);
    else storage?.setItem(OFF_KEY, '1');
  } catch { /* stockage bloqué : le réglage dure jusqu'au rechargement */ }
}

let context: AudioContext | null = null;

/** Joue un son, si le poste ne les a pas coupés. Jamais d'erreur : pas de son vaut mieux qu'une caisse bloquée. */
export function play(kind: SoundKind) {
  if (!soundOn()) return;
  try {
    context ??= new AudioContext();
    let at = context.currentTime;
    for (const [frequency, duration] of TONES[kind]) {
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.type = kind === 'error' ? 'square' : 'sine';
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(kind === 'error' ? 0.12 : 0.25, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      osc.connect(gain).connect(context.destination);
      osc.start(at);
      osc.stop(at + duration + 0.02);
      at += duration;
    }
  } catch { /* pas de carte son, ou navigateur sans Web Audio */ }
}
