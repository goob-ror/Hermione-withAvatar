import fs from 'fs'

/**
 * What the agent has read, per session, so edits are made from what it saw.
 *
 * - fs_edit needs the file read in this session and unchanged since.
 * - fs_write may overwrite an existing file only after ALL of it was read
 *   (pages count) and nothing changed since — a model that saw the first page
 *   and rewrote the file would delete the rest.
 *
 * "Unchanged" means the same size and modification time as when it was read
 * or last written by the agent. Kept in memory: a restart forgets, which only
 * means reading the file again.
 */

interface FileState {
  mtimeMs: number
  size: number
  totalLines: number
  /** Line ranges seen, 1-based inclusive. */
  ranges: [number, number][]
}

const g = globalThis as unknown as { __hermioneReadState?: Map<string, Map<string, FileState>> }
const SESSIONS = (g.__hermioneReadState ??= new Map())

const key = (file: string) => (process.platform === 'win32' ? file.toLowerCase() : file)

function files(sessionId: string): Map<string, FileState> {
  let m = SESSIONS.get(sessionId)
  if (!m) SESSIONS.set(sessionId, (m = new Map()))
  return m
}

function merge(ranges: [number, number][]): [number, number][] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1])
    else out.push([r[0], r[1]])
  }
  return out
}

/** Record that lines [from, to] of `file` (which has `totalLines` lines) were read. */
export function recordRead(sessionId: string, file: string, from: number, to: number, totalLines: number) {
  const st = fs.statSync(file)
  const m = files(sessionId)
  const prev = m.get(key(file))
  // A file that changed since the last read starts over.
  const same = prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size
  m.set(key(file), {
    mtimeMs: st.mtimeMs,
    size: st.size,
    totalLines,
    ranges: merge([...(same ? prev.ranges : []), [from, to]]),
  })
}

/** The agent wrote the whole file: it knows all of it. */
export function recordWrite(sessionId: string, file: string) {
  const st = fs.statSync(file)
  const parts = fs.readFileSync(file, 'utf-8').split('\n')
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop() // same count as fs_read
  const lines = parts.length
  files(sessionId).set(key(file), { mtimeMs: st.mtimeMs, size: st.size, totalLines: lines, ranges: [[1, lines]] })
}

export type ReadCheck = { ok: true } | { ok: false; reason: string }

/** May the agent edit `file`? `whole`: it must have seen every line. */
export function checkRead(sessionId: string, file: string, opts: { whole?: boolean } = {}): ReadCheck {
  const s = files(sessionId).get(key(file))
  if (!s) return { ok: false, reason: 'read it with fs_read first (in this conversation)' }
  const st = fs.statSync(file)
  if (st.mtimeMs !== s.mtimeMs || st.size !== s.size) {
    return { ok: false, reason: 'it changed on disk since you read it (the operator or another tool edited it) — read it again first' }
  }
  if (opts.whole) {
    const covered = s.ranges.length === 1 && s.ranges[0][0] <= 1 && s.ranges[0][1] >= s.totalLines
    if (!covered) {
      const seen = s.ranges.map(([a, b]) => `${a}–${b}`).join(', ')
      return {
        ok: false,
        reason: `you have only read lines ${seen} of ${s.totalLines}; overwriting it would lose the rest. Use fs_edit for changes, or read the whole file first`,
      }
    }
  }
  return { ok: true }
}

/** For tests. */
export function _resetReadState() {
  SESSIONS.clear()
}
