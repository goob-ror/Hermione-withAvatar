import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { structuredPatch } from 'diff'
import { configDir } from './providers'

/**
 * Checkpoints: the state of every file Hermione changes, before she changes it,
 * per conversation turn (one operator message and the work it started). The
 * operator can undo a whole turn from the chat.
 *
 * Covers fs_edit, fs_write and fs_delete. Changes made by shell or terminal
 * commands are NOT recorded (in a git repo, git_diff shows them).
 *
 * An undo never overwrites work done after the turn: a file whose content is no
 * longer what Hermione left is skipped and reported (undo the later turn first).
 */

const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024

interface FileEntry {
  /** Content before the turn's first change (base64), or null if the file did not exist. */
  before: string | null
  /** Content after the turn's last change (base64), or null if Hermione deleted it. */
  after: string | null
  /** Too large to snapshot: shown, but can't be undone. */
  tooLarge?: boolean
}

interface TurnFile {
  sessionId: string
  turn: number
  at: number
  reverted?: number
  files: Record<string, FileEntry>
}

export interface ChangedFile {
  path: string
  kind: 'created' | 'modified' | 'deleted'
  added: number
  removed: number
  undoable: boolean
}

function safe(s: string): string {
  return s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)
}

function turnPath(sessionId: string, turn: number): string {
  return path.join(configDir(), 'checkpoints', safe(sessionId), `turn-${turn}.json`)
}

function load(sessionId: string, turn: number): TurnFile | null {
  try {
    return JSON.parse(fs.readFileSync(turnPath(sessionId, turn), 'utf-8')) as TurnFile
  } catch {
    return null
  }
}

function save(t: TurnFile) {
  const p = turnPath(t.sessionId, t.turn)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, JSON.stringify(t))
}

function readNow(abs: string): { data: string | null; tooLarge: boolean } {
  try {
    const st = fs.statSync(abs)
    if (!st.isFile()) return { data: null, tooLarge: false }
    if (st.size > MAX_SNAPSHOT_BYTES) return { data: null, tooLarge: true }
    return { data: fs.readFileSync(abs).toString('base64'), tooLarge: false }
  } catch {
    return { data: null, tooLarge: false }
  }
}

const hash = (b64: string | null) => (b64 === null ? 'absent' : crypto.createHash('sha1').update(b64).digest('hex'))

/** Call before changing `abs`: remembers its state the first time this turn touches it. */
export function snapshotBefore(sessionId: string, turn: number | undefined, abs: string) {
  if (!sessionId || turn === undefined) return
  const t = load(sessionId, turn) ?? { sessionId, turn, at: Date.now(), files: {} }
  if (t.reverted) {
    // New work after an undo of the same turn starts a fresh record.
    t.reverted = undefined
    t.files = {}
  }
  if (!(abs in t.files)) {
    const now = readNow(abs)
    t.files[abs] = { before: now.data, after: now.data, ...(now.tooLarge ? { tooLarge: true } : {}) }
    save(t)
  }
}

/** Call after changing `abs`: remembers what Hermione left. */
export function noteAfter(sessionId: string, turn: number | undefined, abs: string) {
  if (!sessionId || turn === undefined) return
  const t = load(sessionId, turn)
  if (!t?.files[abs]) return
  const now = readNow(abs)
  t.files[abs].after = now.data
  if (now.tooLarge) t.files[abs].tooLarge = true
  save(t)
}

const text = (b64: string | null) => (b64 === null ? '' : Buffer.from(b64, 'base64').toString('utf-8').replace(/\r\n/g, '\n'))

function counts(before: string | null, after: string | null): { added: number; removed: number } {
  const p = structuredPatch('a', 'b', text(before), text(after), '', '', { context: 0 })
  let added = 0
  let removed = 0
  for (const h of p.hunks) for (const l of h.lines) l.startsWith('+') ? added++ : l.startsWith('-') ? removed++ : 0
  return { added, removed }
}

/** What a turn changed (files whose content really differs), for the chat's Changes card. */
export function turnChanges(sessionId: string, turn: number): { turn: number; reverted: boolean; files: ChangedFile[] } | null {
  const t = load(sessionId, turn)
  if (!t) return null
  const files: ChangedFile[] = []
  for (const [p, e] of Object.entries(t.files)) {
    if (!e.tooLarge && hash(e.before) === hash(e.after)) continue
    const kind = e.before === null && !e.tooLarge ? 'created' : e.after === null && !e.tooLarge ? 'deleted' : 'modified'
    files.push({ path: p, kind, ...(e.tooLarge ? { added: 0, removed: 0 } : counts(e.before, e.after)), undoable: !e.tooLarge })
  }
  return files.length ? { turn, reverted: !!t.reverted, files } : null
}

/** The unified diff of one file's change in a turn. */
export function turnFileDiff(sessionId: string, turn: number, file: string): string | null {
  const e = load(sessionId, turn)?.files[file]
  if (!e || e.tooLarge) return null
  const p = structuredPatch(file, file, text(e.before), text(e.after), '', '', { context: 3 })
  return p.hunks.map((h) => `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n${h.lines.join('\n')}`).join('\n')
}

/** Every turn of a conversation that changed files, newest first. */
export function sessionChanges(sessionId: string) {
  const dir = path.dirname(turnPath(sessionId, 0))
  let names: string[] = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  return names
    .map((n) => Number(n.match(/^turn-(\d+)\.json$/)?.[1]))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => b - a)
    .map((n) => turnChanges(sessionId, n))
    .filter((x): x is NonNullable<typeof x> => !!x)
}

export interface RevertResult {
  reverted: string[]
  skipped: { path: string; reason: string }[]
}

/** Put every file a turn changed back the way it was before the turn. */
export function revertTurn(sessionId: string, turn: number): RevertResult {
  const t = load(sessionId, turn)
  const out: RevertResult = { reverted: [], skipped: [] }
  if (!t) return out
  if (t.reverted) {
    out.skipped.push({ path: '(turn)', reason: 'already undone' })
    return out
  }
  for (const [p, e] of Object.entries(t.files)) {
    if (e.tooLarge) {
      out.skipped.push({ path: p, reason: 'too large to snapshot' })
      continue
    }
    if (hash(e.before) === hash(e.after)) continue
    if (hash(readNow(p).data) !== hash(e.after)) {
      out.skipped.push({ path: p, reason: 'changed after this turn (by you or a later turn) — not overwritten' })
      continue
    }
    if (e.before === null) fs.rmSync(p, { force: true })
    else {
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, Buffer.from(e.before, 'base64'))
    }
    out.reverted.push(p)
  }
  t.reverted = Date.now()
  save(t)
  return out
}

/** The operator's turn number: how many messages they have sent in this conversation. */
export function turnNumber(messages: { role: string; content: string }[]): number {
  return messages.filter((m) => m.role === 'user' && !m.content.startsWith('TOOL RESULT —')).length
}
