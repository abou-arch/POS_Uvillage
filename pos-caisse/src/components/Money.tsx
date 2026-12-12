// Billets et pièces dessinés (interface en images) : une caissière qui ne lit pas reconnaît la couleur et le chiffre.
// Dessins simplifiés, pas des reproductions des billets de Bank Al-Maghrib.
import { changeBreakdown, moneyName, type ChangePart } from '../lib/change';

// Couleurs dominantes des billets marocains, pour qu'on les reconnaisse d'un coup d'œil.
const BILL_COLORS: Record<number, string> = { 20000: '#2b62a8', 10000: '#a8611f', 5000: '#2f8048', 2000: '#6e45a0' };
// Pièces : bimétal (10 et 5 DH), argentées (2 et 1 DH), dorées (½ DH et centimes).
const COIN_LOOK: Record<number, { ring: string; core: string; text: string }> = {
  1000: { ring: '#d9b54a', core: '#cfd5da', text: '#3d3d3d' },
  500: { ring: '#cfd5da', core: '#d9b54a', text: '#3d3d3d' },
  200: { ring: '#bfc6cc', core: '#dde2e6', text: '#3d3d3d' },
  100: { ring: '#bfc6cc', core: '#dde2e6', text: '#3d3d3d' },
};
const GOLD = { ring: '#c9a23a', core: '#e3c565', text: '#4a3b10' };

const label = (value: number) => (value % 100 === 0 ? String(value / 100) : value === 50 ? '½' : `0,${String(value % 100).padStart(2, '0')}`);

/** Un billet ou une pièce dessiné ; height en pixels (la largeur suit). */
export function MoneyPiece({ value, height = 44 }: { value: number; height?: number }) {
  const color = BILL_COLORS[value];
  if (color) {
    return (
      <svg className="money-piece bill" viewBox="0 0 120 64" height={height} width={(height * 120) / 64} aria-hidden="true">
        <rect x="1" y="1" width="118" height="62" rx="7" fill={color} />
        <rect x="6" y="6" width="108" height="52" rx="4" fill="none" stroke="#fff" strokeOpacity=".45" strokeWidth="2" />
        <circle cx="94" cy="32" r="16" fill="#fff" fillOpacity=".18" />
        <text x="12" y="44" fill="#fff" fontSize="34" fontWeight="800" fontFamily="system-ui, sans-serif">{label(value)}</text>
        <text x="86" y="38" fill="#fff" fontSize="16" fontWeight="700" fontFamily="system-ui, sans-serif">DH</text>
      </svg>
    );
  }
  const look = COIN_LOOK[value] ?? GOLD;
  const size = value >= 500 ? height : value >= 100 ? height * 0.9 : height * 0.8;
  return (
    <svg className="money-piece coin" viewBox="0 0 64 64" height={size} width={size} aria-hidden="true">
      <circle cx="32" cy="32" r="31" fill={look.ring} stroke="#00000026" strokeWidth="1.5" />
      <circle cx="32" cy="32" r="22" fill={look.core} />
      <text x="32" y={value % 100 === 0 ? 38 : 37} textAnchor="middle" fill={look.text} fontSize={label(value).length > 2 ? 15 : 22}
        fontWeight="800" fontFamily="system-ui, sans-serif">{label(value)}</text>
      <text x="32" y="53" textAnchor="middle" fill={look.text} fontSize="9" fontWeight="700" fontFamily="system-ui, sans-serif">DH</text>
    </svg>
  );
}

/** Ce qu'il faut rendre, en images : chaque billet ou pièce avec son nombre (« ×2 »). */
export function ChangePieces({ amount, smallest = 50, height = 44 }: { amount: number; smallest?: number; height?: number }) {
  const { parts, rest } = changeBreakdown(amount, smallest);
  if (parts.length === 0) return null;
  const spoken = parts.map((p: ChangePart) => `${p.count} ${moneyName(p.value)}`).join(', ');
  return (
    <ul className="change-pieces" aria-label={`À rendre : ${spoken}${rest ? ` et ${rest} centimes` : ''}`}>
      {parts.map((p) => (
        <li key={p.value}>
          <MoneyPiece value={p.value} height={height} />
          {p.count > 1 && <b className="count">×{p.count}</b>}
        </li>
      ))}
      {rest > 0 && <li className="rest">+{rest} c</li>}
    </ul>
  );
}
