'use client'

import { useState } from 'react'
import { ChevronDown, ChevronRight, FilePen, FilePlus2, FileX2, Undo2 } from 'lucide-react'

export interface ChangesData {
  turn: number
  reverted: boolean
  files: { path: string; kind: 'created' | 'modified' | 'deleted'; added: number; removed: number; undoable: boolean }[]
}

const short = (p: string) => {
  const parts = p.split(/[\\/]/)
  return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : p
}

/**
 * The files Hermione changed in one turn: each with +/− counts and a diff on
 * click, and one button to undo the whole turn. Changes made through shell or
 * terminal commands are not tracked here (use git_diff in a repo).
 */
export function ChangesCard({ sessionId, data, onChange }: { sessionId: string; data: ChangesData; onChange: (d: ChangesData) => void }) {
  const [open, setOpen] = useState<Record<string, string | null>>({})
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const toggle = async (file: string) => {
    if (file in open) {
      const { [file]: _gone, ...rest } = open
      setOpen(rest)
      return
    }
    setOpen((o) => ({ ...o, [file]: null }))
    const r = await fetch(`/api/agent/changes?sessionId=${encodeURIComponent(sessionId)}&turn=${data.turn}&file=${encodeURIComponent(file)}`)
    const d = await r.json().catch(() => ({}))
    setOpen((o) => (file in o ? { ...o, [file]: d.diff ?? d.error ?? 'No diff available.' } : o))
  }

  const undo = async () => {
    if (!window.confirm(`Undo Hermione's changes to ${data.files.length} file${data.files.length === 1 ? '' : 's'} from this turn?`)) return
    setBusy(true)
    try {
      const r = await fetch('/api/agent/changes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, turn: data.turn, action: 'revert' }),
      })
      const d = await r.json()
      const skipped: { path: string; reason: string }[] = d.skipped ?? []
      setNote(
        `Undid ${d.reverted?.length ?? 0} file${d.reverted?.length === 1 ? '' : 's'}.` +
          (skipped.length ? ` Skipped: ${skipped.map((s) => `${short(s.path)} (${s.reason})`).join('; ')}` : ''),
      )
      onChange({ ...data, reverted: true })
    } catch {
      setNote('Undo failed — the server did not answer.')
    } finally {
      setBusy(false)
    }
  }

  const total = data.files.reduce((n, f) => ({ a: n.a + f.added, r: n.r + f.removed }), { a: 0, r: 0 })
  return (
    <div className={`changes-card ${data.reverted ? 'is-reverted' : ''}`}>
      <div className="changes-head">
        <strong>
          {data.reverted ? 'Undone: ' : ''}Changed {data.files.length} file{data.files.length === 1 ? '' : 's'}
        </strong>
        <span className="changes-count">
          <span className="add">+{total.a}</span> <span className="del">−{total.r}</span>
        </span>
        {!data.reverted && data.files.some((f) => f.undoable) && (
          <button className="changes-undo" disabled={busy} onClick={undo} title="Put these files back the way they were before this turn">
            <Undo2 className="size-3.5" /> Undo
          </button>
        )}
      </div>
      <ul>
        {data.files.map((f) => {
          const Icon = f.kind === 'created' ? FilePlus2 : f.kind === 'deleted' ? FileX2 : FilePen
          const isOpen = f.path in open
          return (
            <li key={f.path}>
              <button className="changes-file" onClick={() => toggle(f.path)} title={f.path}>
                {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                <Icon className={`size-3.5 kind-${f.kind}`} />
                <span className="changes-path">{short(f.path)}</span>
                <span className="changes-count">
                  <span className="add">+{f.added}</span> <span className="del">−{f.removed}</span>
                </span>
              </button>
              {isOpen && (
                <pre className="permission-diff">
                  {(open[f.path] ?? 'Loading…').split('\n').map((l, i) => (
                    <span key={i} className={l.startsWith('@@') ? 'd-hunk' : l.startsWith('+') ? 'd-add' : l.startsWith('-') ? 'd-del' : ''}>
                      {l || ' '}
                    </span>
                  ))}
                </pre>
              )}
            </li>
          )
        })}
      </ul>
      {note && <p className="changes-note">{note}</p>}
      <p className="changes-foot">Only file edits are tracked here; changes made by commands are not.</p>
    </div>
  )
}
