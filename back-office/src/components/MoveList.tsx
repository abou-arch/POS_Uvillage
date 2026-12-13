// Mouvements de stock en icônes (page Stock, fiche article) : le type en image, la quantité en vert ou en rouge.
import { MOVE_LABELS, type StockMove } from '../api/types'
import { formatDateTime, formatQuantity } from '../lib/format'
import { MOVE_ICONS } from '../lib/stockMoves'
import { Icon } from './ui'

export function MoveList({ moves, timeZone, showName = true, showStore = false }: {
  moves: StockMove[]; timeZone: string; showName?: boolean; showStore?: boolean
}) {
  return (
    <ul className="moves">
      {moves.map((m) => (
        <li key={m.id}>
          <span className={`move-icon k-${m.kind}`} title={MOVE_LABELS[m.kind]}><Icon name={MOVE_ICONS[m.kind]} size={18} /></span>
          <span className="move-text">
            {showName ? <a href={`#/articles/${m.product_id}`}>{m.name}</a> : <span>{MOVE_LABELS[m.kind]}</span>}
            <small>{[showName ? MOVE_LABELS[m.kind] : null, m.note, showStore ? m.store_name : null].filter(Boolean).join(' · ')}
              {m.kind === 'sale' && m.ref_id && <>{showName || m.note || showStore ? ' · ' : ''}<a href={`#/ventes/${m.ref_id}`}>ticket</a></>}</small>
          </span>
          <span className={`move-qty ${m.delta > 0 ? 'up' : m.delta < 0 ? 'down' : ''}`}>{m.delta > 0 ? '+' : ''}{formatQuantity(m.delta, m.unit)}</span>
          <span className="move-when">{formatDateTime(m.created_at, timeZone)}<small>{m.user_name ?? ''}</small></span>
        </li>
      ))}
    </ul>
  )
}
