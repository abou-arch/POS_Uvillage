import { useRef, useState } from 'react'
import { ApiError, putPhoto } from '../api/client'
import { collectPhotos, shrinkPhoto, type PhotoSource } from '../lib/photos'
import { Button, Field, Icon, Modal } from './ui'

type Outcome = 'saved' | 'unchanged' | 'kept' | 'unknown' | 'error'
interface Report { done: number; total: number; ignored: number; count: Record<Outcome, number>; unknown: string[]; errors: string[] }

const PARALLEL = 3
const emptyCount = (): Record<Outcome, number> => ({ saved: 0, unchanged: 0, kept: 0, unknown: 0, error: 0 })

/**
 * Import de photos (contrat 0.15) : un ZIP ou des photos, nommés par code-barres (6111245001234.jpg) ou code article
 * (IT0001.jpg). Chaque photo est réduite ici puis envoyée ; l'article est retrouvé par le serveur. BreakLine suit.
 */
export function PhotoImport({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [keep, setKeep] = useState(false)
  const [running, setRunning] = useState(false)
  const [report, setReport] = useState<Report | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const stop = useRef(false)

  async function start(files: File[]) {
    setProblem(null)
    let photos: PhotoSource[]
    let ignored: number
    try {
      ({ photos, ignored } = await collectPhotos(files))
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Fichiers illisibles.')
      return
    }
    if (!photos.length) {
      setProblem('Aucune photo trouvée (JPEG, PNG ou WEBP, seules ou dans un ZIP).')
      return
    }
    stop.current = false
    setRunning(true)
    const r: Report = { done: 0, total: photos.length, ignored, count: emptyCount(), unknown: [], errors: [] }
    setReport({ ...r })
    const queue = [...photos]
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      for (let p = queue.shift(); p && !stop.current; p = queue.shift()) {
        try {
          const res = await putPhoto(p.key, await shrinkPhoto(await p.read()), keep)
          r.count[res.status]++
        } catch (e) {
          if (e instanceof ApiError && e.code === 'PRODUCT_UNKNOWN') { r.count.unknown++; r.unknown.push(p.key) }
          else { r.count.error++; r.errors.push(`${p.key} : ${e instanceof Error ? e.message : 'erreur'}`) }
          if (e instanceof ApiError && (e.status === 0 || e.status === 401)) stop.current = true // réseau coupé, session expirée
        }
        r.done++
        setReport({ ...r, count: { ...r.count } })
      }
    }))
    setRunning(false)
    onDone()
  }

  const c = report?.count
  return (
    <Modal title="Importer des photos" onClose={() => { stop.current = true; onClose() }} footer={<>
      {running
        ? <Button onClick={() => { stop.current = true }}>Arrêter</Button>
        : <Button variant="primary" icon="image" onClick={() => input.current?.click()}>Choisir un ZIP ou des photos</Button>}
    </>}>
      <p>Nommez chaque photo par le <strong>code-barres</strong> de l’article (<code>6111245001234.jpg</code>) ou par son
        <strong> code</strong> (<code>IT0001.jpg</code>). Un ZIP peut contenir des dossiers : seul le nom du fichier compte.
        Les photos sont réduites (1 000 px) avant l’envoi, puis BreakLine les reçoit à la synchronisation suivante.</p>
      <Field label="Articles qui ont déjà une photo">
        <select value={keep ? 'keep' : 'replace'} disabled={running} onChange={(e) => setKeep(e.target.value === 'keep')}>
          <option value="replace">Remplacer leur photo</option>
          <option value="keep">Garder leur photo</option>
        </select>
      </Field>
      <input ref={input} type="file" hidden multiple accept=".zip,application/zip,image/jpeg,image/png,image/webp"
        onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) void start(files) }} />
      {problem && <p className="notice"><Icon name="alert" />{problem}</p>}
      {report && c && (
        <div className="photo-report">
          <progress max={report.total} value={report.done} aria-label="Progression de l’import" />
          <p>{report.done} / {report.total} photos{running ? '…' : ' traitées.'}</p>
          <ul>
            <li><Icon name="check" size={16} />{c.saved} enregistrée{c.saved > 1 ? 's' : ''}</li>
            {c.unchanged > 0 && <li>{c.unchanged} déjà à jour</li>}
            {c.kept > 0 && <li>{c.kept} article{c.kept > 1 ? 's' : ''} qui gardent leur photo</li>}
            {c.unknown > 0 && <li><Icon name="alert" size={16} />{c.unknown} sans article correspondant</li>}
            {c.error > 0 && <li><Icon name="alert" size={16} />{c.error} en erreur</li>}
            {report.ignored > 0 && <li>{report.ignored} fichier{report.ignored > 1 ? 's' : ''} ignoré{report.ignored > 1 ? 's' : ''} (pas une photo)</li>}
          </ul>
          {report.unknown.length > 0 && (
            <details><summary>Codes sans article</summary><p className="muted small">{report.unknown.join(', ')}</p></details>
          )}
          {report.errors.length > 0 && (
            <details><summary>Erreurs</summary><ul className="muted small">{report.errors.slice(0, 50).map((e) => <li key={e}>{e}</li>)}</ul></details>
          )}
        </div>
      )}
    </Modal>
  )
}
