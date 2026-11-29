import fs from 'fs'
import path from 'path'
import { createTwoFilesPatch } from 'diff'
import type { ToolDef } from '@/lib/agent/types'
import { agentRoot, displayPath, resolveAllowed } from '@/lib/agent/paths'
import { checkRead, recordRead, recordWrite } from './readState'
import { noteAfter, snapshotBefore } from '@/lib/agent/checkpoints'
import { checkAfterEdit } from './checks'

/** One fs_read page stays under the loop's tool-output cap (12 000 chars). */
export const READ_PAGE_CHARS = 10_000
const MAX_LINE_CHARS = 1_000
const DEFAULT_LINES = 2_000
const MAX_FILE_BYTES = 8 * 1024 * 1024
const PREVIEW_CHARS = 8_000

export const fsList: ToolDef = {
  name: 'fs_list',
  description:
    'List a directory inside the agent root, or inside a folder the operator granted. Read-only. Returns one entry per line with type and size. To find files by name use fs_glob; to search contents use fs_grep.',
  group: 'shell',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Directory path, relative to the agent root. Defaults to "."' },
    },
    required: [],
  },
  async run(args) {
    const abs = resolveAllowed(args.path ?? '.')
    const stat = fs.statSync(abs)
    if (!stat.isDirectory()) return { ok: false, output: `${displayPath(abs)} is not a directory` }

    const entries = fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
      return a.name.localeCompare(b.name)
    })

    if (entries.length === 0) return { ok: true, output: `${displayPath(abs)} is empty` }

    const lines = entries.slice(0, 400).map((e) => {
      const full = path.join(abs, e.name)
      let size = ''
      try {
        const s = fs.statSync(full)
        size = e.isDirectory() ? 'dir' : `${s.size} B`
      } catch {
        size = '?'
      }
      return `${e.isDirectory() ? 'd' : '-'} ${size.padStart(12)}  ${e.name}${e.isDirectory() ? '/' : ''}`
    })

    const more = entries.length > 400 ? `\n… ${entries.length - 400} more entries` : ''
    return { ok: true, output: `# ${displayPath(abs)} (${entries.length} entries)\n${lines.join('\n')}${more}` }
  },
}

/** Split into lines without their \r (CRLF files read like LF ones). */
function splitLines(raw: string): string[] {
  const lines = raw.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
}

export function numberLine(n: number, text: string): string {
  const t = text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)}… [line cut: ${text.length} chars]` : text
  return `${String(n).padStart(6)}\t${t}`
}

export const fsRead: ToolDef = {
  name: 'fs_read',
  description:
    'Read a text file inside the agent root, or inside a granted folder. Read-only. Returns numbered lines ("    42<TAB>code"; the number and tab are not part of the file). ' +
    'A long file comes in pages: the last line says which lines you got and the offset to continue from. Read the part you need (fs_grep finds it); read every page only when you need the whole file.',
  group: 'shell',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path relative to the agent root' },
      offset: { type: 'number', description: '1-based first line to return (optional)' },
      limit: { type: 'number', description: `Maximum number of lines (optional, default ${DEFAULT_LINES}; a page also stops at ~${READ_PAGE_CHARS / 1000}k characters)` },
    },
    required: ['path'],
  },
  async run(args, ctx) {
    const abs = resolveAllowed(args.path)
    const stat = fs.statSync(abs)
    if (stat.isDirectory()) return { ok: false, output: `${displayPath(abs)} is a directory — use fs_list` }
    if (stat.size > MAX_FILE_BYTES) {
      return { ok: false, output: `refusing to read ${displayPath(abs)}: ${stat.size} bytes is too large` }
    }

    const raw = fs.readFileSync(abs, 'utf-8')
    if (raw.slice(0, 8000).includes('\u0000')) return { ok: false, output: `${displayPath(abs)} looks like a binary file` }
    const lines = splitLines(raw)
    const total = lines.length
    if (total === 0) {
      recordRead(ctx?.sessionId ?? '', abs, 1, 0, 0)
      return { ok: true, output: `# ${displayPath(abs)} (empty file)` }
    }
    const offset = Math.min(Math.max(1, Math.floor(Number(args.offset)) || 1), total)
    const limit = Math.max(1, Math.floor(Number(args.limit)) || DEFAULT_LINES)

    const out: string[] = []
    let chars = 0
    let last = offset - 1
    for (let n = offset; n <= total && n < offset + limit; n++) {
      const line = numberLine(n, lines[n - 1])
      if (out.length && chars + line.length + 1 > READ_PAGE_CHARS) break
      out.push(line)
      chars += line.length + 1
      last = n
    }
    recordRead(ctx?.sessionId ?? '', abs, offset, last, total)

    const header = `# ${displayPath(abs)} (${total} lines, ${stat.size} bytes)`
    const footer =
      last < total
        ? `… lines ${offset}–${last} of ${total} shown. Continue with offset=${last + 1}.`
        : offset > 1
          ? `(lines ${offset}–${last} of ${total} — end of file)`
          : ''
    return { ok: true, output: [header, ...out, footer].filter(Boolean).join('\n') }
  },
}

/* ---------- Edits ---------- */

export type EditResult = { ok: true; content: string; count: number } | { ok: false; reason: string }

/** Replace `oldText` with `newText` in `content`, exactly. CRLF files take LF snippets. */
export function applyEdit(content: string, oldText: string, newText: string, replaceAll = false): EditResult {
  if (!oldText) return { ok: false, reason: 'old_string is empty — to create a file use fs_write' }
  if (oldText === newText) return { ok: false, reason: 'old_string and new_string are the same' }
  let from = oldText
  let to = newText
  if (!content.includes(from) && content.includes('\r\n') && !from.includes('\r')) {
    from = from.replace(/\n/g, '\r\n')
    to = to.replace(/\r?\n/g, '\r\n')
  }
  const count = content.split(from).length - 1
  if (count === 0) {
    return {
      ok: false,
      reason:
        'old_string was not found. It must match the file exactly (whitespace and indentation included, without the line numbers fs_read adds). Read the lines again and copy them.',
    }
  }
  if (count > 1 && !replaceAll) {
    return { ok: false, reason: `old_string matches ${count} places — add surrounding lines to make it unique, or set replace_all to change every one` }
  }
  return { ok: true, content: replaceAll ? content.split(from).join(to) : content.replace(from, () => to), count }
}

/** A unified diff of a change, for the approval card and the judge. */
export function diffText(file: string, before: string, after: string): string {
  const norm = (s: string) => s.replace(/\r\n/g, '\n')
  const patch = createTwoFilesPatch(file, file, norm(before), norm(after), '', '', { context: 3 })
  const body = patch.split('\n').slice(2).join('\n').trimEnd() // drop the "Index:" and "====" lines
  return body.length > PREVIEW_CHARS ? `${body.slice(0, PREVIEW_CHARS)}\n… diff cut (${body.length - PREVIEW_CHARS} more chars)` : body
}

/** The lines around the first change, numbered, so the agent can check its edit. */
function snippetAround(content: string, needle: string): string {
  const at = needle ? content.indexOf(needle) : -1
  const lines = splitLines(content)
  const startLine = at < 0 ? 1 : content.slice(0, at).split('\n').length
  const endLine = startLine + Math.max(0, needle.split('\n').length - 1)
  const from = Math.max(1, startLine - 3)
  const to = Math.min(lines.length, endLine + 3)
  const out: string[] = []
  for (let n = from; n <= to; n++) out.push(numberLine(n, lines[n - 1]))
  return out.join('\n')
}

function tryResolve(p: unknown, need?: 'write'): string | null {
  try {
    return resolveAllowed(String(p ?? ''), need ? { need } : undefined)
  } catch {
    return null
  }
}

export const fsEdit: ToolDef = {
  name: 'fs_edit',
  description:
    'Change part of an existing text file: replaces old_string with new_string, exactly. The preferred way to change code. ' +
    'Read the file with fs_read first (in this conversation). old_string must match the file exactly — whitespace and indentation included, WITHOUT fs_read\'s line numbers — and be unique (add surrounding lines), unless replace_all is true. ' +
    'Make several small edits rather than one huge one. Requires approval; the operator sees a diff.',
  group: 'shell',
  tier: 'confirm',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path relative to the agent root' },
      old_string: { type: 'string', description: 'The exact text to replace' },
      new_string: { type: 'string', description: 'The text to put in its place' },
      replace_all: { type: 'boolean', description: 'Replace every occurrence (default false)' },
    },
    required: ['path', 'old_string', 'new_string'],
  },
  preview(args) {
    const abs = tryResolve(args.path)
    if (!abs || !fs.existsSync(abs)) return undefined
    const before = fs.readFileSync(abs, 'utf-8')
    const r = applyEdit(before, String(args.old_string ?? ''), String(args.new_string ?? ''), !!args.replace_all)
    return r.ok ? diffText(displayPath(abs), before, r.content) : undefined
  },
  async run(args, ctx) {
    const abs = resolveAllowed(args.path, { need: 'write' })
    if (!fs.existsSync(abs)) return { ok: false, output: `${displayPath(abs)} does not exist — use fs_write to create a file` }
    if (fs.statSync(abs).isDirectory()) return { ok: false, output: `${displayPath(abs)} is a directory` }
    const sid = ctx?.sessionId ?? ''
    const check = checkRead(sid, abs)
    if (!check.ok) return { ok: false, output: `Not edited: ${displayPath(abs)} — ${check.reason}.` }

    const before = fs.readFileSync(abs, 'utf-8')
    const r = applyEdit(before, String(args.old_string ?? ''), String(args.new_string ?? ''), !!args.replace_all)
    if (!r.ok) return { ok: false, output: `Not edited: ${r.reason}` }
    snapshotBefore(sid, ctx?.turn, abs)
    fs.writeFileSync(abs, r.content, 'utf-8')
    noteAfter(sid, ctx?.turn, abs)
    recordWrite(sid, abs)

    const newText = String(args.new_string ?? '')
    const shown = r.content.includes(newText) ? newText : newText.replace(/\n/g, '\r\n')
    return {
      ok: true,
      output: withChecks(
        `Edited ${displayPath(abs)} (${r.count} replacement${r.count === 1 ? '' : 's'}). Around the change:\n${snippetAround(r.content, shown)}`,
        await checkAfterEdit(abs),
      ),
    }
  },
}

export const fsWrite: ToolDef = {
  name: 'fs_write',
  description:
    'Create a new text file, or replace a whole file, inside the agent root or a granted read/write folder. Creates parent directories. ' +
    'To change part of an existing file use fs_edit instead. Overwriting an existing file is refused unless you have read ALL of it in this conversation. Requires approval; the operator sees a diff.',
  group: 'shell',
  tier: 'confirm',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path relative to the agent root' },
      content: { type: 'string', description: 'Full file content to write' },
      append: { type: 'boolean', description: 'Append instead of overwrite (default false)' },
    },
    required: ['path', 'content'],
  },
  preview(args) {
    const abs = tryResolve(args.path)
    if (!abs) return undefined
    const content = String(args.content ?? '')
    const exists = fs.existsSync(abs) && fs.statSync(abs).isFile()
    const before = exists ? fs.readFileSync(abs, 'utf-8') : ''
    const after = args.append ? before + content : content
    return (exists ? '' : '(new file)\n') + diffText(displayPath(abs), before, after)
  },
  async run(args, ctx) {
    const abs = resolveAllowed(args.path, { need: 'write' })
    const content = String(args.content ?? '')
    const sid = ctx?.sessionId ?? ''
    const exists = fs.existsSync(abs)
    if (exists && fs.statSync(abs).isDirectory()) return { ok: false, output: `${displayPath(abs)} is a directory` }
    if (exists && !args.append) {
      const check = checkRead(sid, abs, { whole: true })
      if (!check.ok) return { ok: false, output: `Not written: ${displayPath(abs)} already exists — ${check.reason}.` }
    }
    snapshotBefore(sid, ctx?.turn, abs)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    if (args.append) fs.appendFileSync(abs, content, 'utf-8')
    else fs.writeFileSync(abs, content, 'utf-8')
    noteAfter(sid, ctx?.turn, abs)
    if (!args.append || !exists) recordWrite(sid, abs)

    const size = fs.statSync(abs).size
    return {
      ok: true,
      output: withChecks(`${args.append ? 'appended to' : exists ? 'replaced' : 'created'} ${displayPath(abs)} (${size} bytes)`, await checkAfterEdit(abs)),
    }
  },
}

export const fsDelete: ToolDef = {
  name: 'fs_delete',
  description:
    'Delete a file, or an empty directory, inside the agent root or a granted read/write folder. Refuses the root itself. Requires approval.',
  group: 'shell',
  tier: 'confirm',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Path relative to the agent root' },
      recursive: { type: 'boolean', description: 'Remove a directory tree (default false)' },
    },
    required: ['path'],
  },
  async run(args, ctx) {
    const abs = resolveAllowed(args.path, { need: 'write' })
    if (abs === agentRoot()) return { ok: false, output: 'refusing to delete the agent root' }

    const stat = fs.statSync(abs)
    // Remember what is deleted so the turn can be undone (files inside a folder too, up to 500).
    const doomed = stat.isDirectory() ? (args.recursive ? listFiles(abs, 500) : []) : [abs]
    for (const f of doomed) snapshotBefore(ctx?.sessionId ?? '', ctx?.turn, f)
    if (stat.isDirectory()) {
      if (args.recursive) fs.rmSync(abs, { recursive: true, force: false })
      else fs.rmdirSync(abs)
    } else {
      fs.unlinkSync(abs)
    }
    for (const f of doomed) noteAfter(ctx?.sessionId ?? '', ctx?.turn, f)
    return { ok: true, output: `deleted ${displayPath(abs)}` }
  },
}

/** Up to `max` files under a folder (for delete snapshots). */
function listFiles(dir: string, max: number): string[] {
  const out: string[] = []
  const stack = [dir]
  while (stack.length && out.length < max) {
    const d = stack.pop()!
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) stack.push(p)
      else if (e.isFile()) out.push(p)
      if (out.length >= max) break
    }
  }
  return out
}

/** An edit's result plus what the checks found (TypeScript errors, Python syntax…). */
function withChecks(result: string, checks: string): string {
  return checks ? `${result}\n\nCheck: ${checks}` : result
}
