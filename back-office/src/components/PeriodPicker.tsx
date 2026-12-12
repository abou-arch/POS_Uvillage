// Choix de la période : préréglages, ou deux dates (366 jours au plus), appliquées dès qu'elles sont valides.
import { useState } from 'react'
import { useApp } from '../lib/hooks'
import { customPeriod, PRESET_LABELS, presetPeriod, type Preset } from '../lib/period'

const PRESETS: Exclude<Preset, 'custom'>[] = ['today', 'yesterday', '7d', '30d', 'month', 'last-month']

export function PeriodPicker() {
  const { period, setPeriod, timeZone } = useApp()
  const [start, setStart] = useState(period.start)
  const [end, setEnd] = useState(period.end)
  const custom = customPeriod(start, end)
  function pick(nextStart: string, nextEnd: string) {
    setStart(nextStart)
    setEnd(nextEnd)
    const next = customPeriod(nextStart, nextEnd)
    if (next) setPeriod(next)
  }
  return (
    <div className="period">
      <div className="chips" role="group" aria-label="Période">
        {PRESETS.map((p) => (
          <button key={p} type="button" className={`chip${period.preset === p ? ' on' : ''}`} aria-pressed={period.preset === p}
            onClick={() => {
              const next = presetPeriod(p, new Date(), timeZone)
              setPeriod(next)
              setStart(next.start)
              setEnd(next.end)
            }}>
            {PRESET_LABELS[p]}
          </button>
        ))}
      </div>
      {/* Plus de bouton « Appliquer » : la période change dès que les deux dates sont valides. */}
      <div className={`dates${period.preset === 'custom' ? ' on' : ''}`}>
        <input type="date" value={start} aria-label="Du" onChange={(e) => pick(e.target.value, end)} />
        <span className="muted">au</span>
        <input type="date" value={end} aria-label="Au" onChange={(e) => pick(start, e.target.value)} />
        {!custom && <small className="dates-error">Dates dans l’ordre, 366 jours au plus</small>}
      </div>
    </div>
  )
}
