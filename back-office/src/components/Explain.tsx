// Bulle « ? » : touchée, elle montre l'exemple chiffré du mot (lib/glossary.ts) ; touchée ailleurs ou Échap, elle part.
import { useEffect, useRef, useState } from 'react'
import { GLOSSARY, type TermKey } from '../lib/glossary'
import { Icon } from './ui'

export function Explain({ term }: { term: TermKey }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const t = GLOSSARY[term]
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  return (
    <span className="explain" ref={box}>
      <button type="button" className="explain-btn" aria-label={`C’est quoi : ${t.title} ?`} aria-expanded={open}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o) }}>?</button>
      {open && (
        <span className="explain-card" role="dialog" aria-label={t.title}>
          <strong>{t.title}</strong>
          <span className="explain-steps">
            {t.steps.map((s) => <span key={s.text} className="explain-step"><Icon name={s.icon} size={16} />{s.text}</span>)}
          </span>
          {'note' in t && <small>{t.note}</small>}
        </span>
      )}
    </span>
  )
}
