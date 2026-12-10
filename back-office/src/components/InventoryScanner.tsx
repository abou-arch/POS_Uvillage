// Comptage à la douchette sur une feuille d'inventaire ouverte. La douchette « tape » le code puis Entrée dans le champ :
// chaque scan ajoute la quantité par scan (1 par défaut, 12 pour un carton de 12) au comptage de l'article. Un code
// inconnu est associé sur place à l'article qu'on a dans la main (articles repris de Falcon, importés sans code-barres) :
// l'inventaire donne ainsi un code à chaque article, la clé qui le relie à BreakLine.
import { useRef, useState, type FormEvent } from 'react'
import { api, ApiError } from '../api/client'
import type { InventoryRow } from '../api/types'
import { formatQuantity } from '../lib/format'
import { associationCandidates } from '../lib/inventory'
import { Button, Icon, SearchInput } from './ui'

type ScanResult = { row: InventoryRow; associated: boolean; outside_scope: boolean; breakline_note?: string }
type Last = { key: number; row: InventoryRow; quantity: number; associated: boolean; barcode: string }
type Feedback = { tone: 'ok' | 'warn' | 'bad'; text: string }

/** « 2 comptés », « 1 compté », « 1,250 kg compté ». */
function countedLabel(counted: number | null, unit: 'unit' | 'kg'): string {
  if (counted === null) return '0 compté'
  return `${formatQuantity(counted, unit)} compté${unit === 'unit' && counted >= 2000 ? 's' : ''}`
}

/** Bip court : aigu si le scan est compté, grave sinon (on compte sans regarder l'écran). */
let audio: AudioContext | null = null
function beep(ok: boolean) {
  try {
    audio ??= new AudioContext()
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.frequency.value = ok ? 1320 : 220
    gain.gain.value = 0.08
    osc.connect(gain).connect(audio.destination)
    osc.start()
    osc.stop(audio.currentTime + (ok ? 0.08 : 0.25))
  } catch {
    // pas de son disponible : le message à l'écran suffit
  }
}

export function InventoryScanner({ inventoryId, rows, onCounted }: {
  inventoryId: string; rows: InventoryRow[]; onCounted: (row: InventoryRow) => void
}) {
  const [code, setCode] = useState('')
  const [perScan, setPerScan] = useState('1')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [last, setLast] = useState<Last[]>([])
  const [unknown, setUnknown] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const seq = useRef(0)
  // Scans envoyés un par un, dans l'ordre : la douchette va plus vite que le réseau, aucun scan ne doit se perdre.
  const chain = useRef<Promise<void>>(Promise.resolve())

  const quantity = Number(perScan)
  const quantityOk = Number.isInteger(quantity) && quantity >= 1 && quantity <= 10_000
  const candidates = unknown ? associationCandidates(rows, search) : []

  const refocus = () => { setTimeout(() => input.current?.focus(), 0) }

  async function send(barcode: string, q: number, productId?: string) {
    setBusy(true)
    try {
      const res = await api.post<ScanResult>(`/admin/inventories/${inventoryId}/scan`, { barcode, quantity: q, ...(productId ? { product_id: productId } : {}) })
      onCounted(res.row)
      seq.current += 1
      setLast((l) => [{ key: seq.current, row: res.row, quantity: q, associated: res.associated, barcode }, ...l].slice(0, 6))
      const notes = [res.associated && 'code-barres associé', res.outside_scope && 'hors du rayon de cet inventaire', res.breakline_note].filter(Boolean)
      setFeedback({ tone: notes.length ? 'warn' : 'ok', text: `${res.row.name} : ${countedLabel(res.row.counted, res.row.unit)}${notes.length ? ` (${notes.join(' ; ')})` : ''}` })
      setUnknown(null)
      setSearch('')
      beep(true)
    } catch (e) {
      beep(false)
      if (e instanceof ApiError && e.code === 'UNKNOWN_BARCODE') {
        setUnknown(barcode)
        setFeedback({ tone: 'warn', text: `Code ${barcode} inconnu : cherchez l’article que vous avez en main pour lui associer ce code.` })
      } else {
        setFeedback({ tone: 'bad', text: e instanceof ApiError ? e.message : 'Scan non enregistré : vérifiez la connexion et rescannez.' })
      }
    } finally {
      setBusy(false)
    }
  }

  function onScan(e: FormEvent) {
    e.preventDefault()
    const barcode = code.trim()
    if (!barcode) return
    if (!quantityOk) { setFeedback({ tone: 'bad', text: 'Quantité par scan : nombre entier de 1 à 10 000.' }); return }
    setCode('')
    const q = quantity
    chain.current = chain.current.then(() => send(barcode, q))
  }

  return (
    <section className="scanner" aria-label="Comptage à la douchette">
      <form className="scanner-bar" onSubmit={onScan}>
        <span className="scanner-icon"><Icon name="scan" size={22} /></span>
        <input ref={input} autoFocus data-scan="code" value={code} onChange={(e) => setCode(e.target.value)}
          placeholder="Scannez un article (ou tapez son code-barres puis Entrée)" aria-label="Code-barres scanné" autoComplete="off" />
        <label className="scanner-qty">
          <span>× par scan</span>
          <input value={perScan} inputMode="numeric" onChange={(e) => setPerScan(e.target.value.replace(/\D/g, '').slice(0, 5))}
            aria-invalid={!quantityOk} aria-label="Quantité par scan" />
        </label>
        <Button type="submit" variant="primary" icon="plus" disabled={!code.trim()}>Compter</Button>
      </form>

      {feedback && (
        <p className={`scanner-feedback ${feedback.tone}`} role="status">
          <Icon name={feedback.tone === 'ok' ? 'check' : 'alert'} size={16} />{feedback.text}
        </p>
      )}

      {unknown && (
        <div className="scanner-assign">
          <div className="scanner-assign-head">
            <strong>Associer le code {unknown}</strong>
            <Button small variant="ghost" icon="x" onClick={() => { setUnknown(null); setSearch(''); setFeedback(null); refocus() }}>Ignorer</Button>
          </div>
          <SearchInput value={search} onChange={setSearch} placeholder="Nom ou code de l’article sans code-barres" />
          {search.trim() && candidates.length === 0 && <p className="muted small">Aucun article sans code-barres ne correspond. L’article a peut-être déjà un autre code : vérifiez sa fiche.</p>}
          <ul className="scanner-candidates">
            {candidates.map((r) => (
              <li key={r.product_id}>
                <button type="button" disabled={busy} onClick={() => { chain.current = chain.current.then(() => send(unknown, quantityOk ? quantity : 1, r.product_id)).then(refocus) }}>
                  <span><strong>{r.name}</strong><span className="sub">{r.code}{r.category_name ? ` · ${r.category_name}` : ''}</span></span>
                  <span className="muted small">{r.counted === null ? 'pas encore compté' : countedLabel(r.counted, r.unit)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {last.length > 0 && (
        <ul className="scanner-history" aria-label="Derniers scans">
          {last.map((l, i) => (
            <li key={l.key} className={i === 0 ? 'latest' : undefined}>
              <span className={l.quantity < 0 ? 'scanner-plus minus' : 'scanner-plus'}>{l.quantity > 0 ? `+${l.quantity}` : `−${-l.quantity}`}</span>
              <span className="grow">{l.row.name}{l.associated && <span className="sub">code {l.barcode} associé</span>}</span>
              <span className="num">{l.row.counted === null ? '—' : formatQuantity(l.row.counted, l.row.unit)}</span>
              <Button small variant="ghost" disabled={busy || !l.row.counted} title="Retirer une pièce (scan de trop)"
                onClick={() => { chain.current = chain.current.then(() => send(l.row.barcode ?? l.barcode, -1)).then(refocus) }}>−1</Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
