import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import { configDir } from '@/lib/agent/providers'
import { agentRoot, resolveAllowed } from '@/lib/agent/paths'

/**
 * The code editor's file access. Same rules as her own file tools: inside the
 * session's project folder (or a folder the operator granted), never outside.
 *
 *  - tree: one folder level at a time, hiding dependency and build folders;
 *  - read: text files up to 2 MB (binary files are refused);
 *  - save: refuses when the file changed on disk since it was opened (unless
 *    forced), and keeps the previous version (last 20 per file) for "undo save".
 */

export const MAX_TEXT_BYTES = 2 * 1024 * 1024
const KEEP_VERSIONS = 20
const HIDDEN = new Set(['node_modules', '.git', '.next', 'dist', 'dist-desktop', 'build', 'out', '.hermione', '.venv', 'venv', '__pycache__', '.turbo', '.cache', 'coverage'])

export interface TreeEntry {
  name: string
  /** Path relative to the project root, "/" separated. */
  path: string
  dir: boolean
  size?: number
}

export class EditorError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message)
  }
}

const rel = (abs: string) => {
  const r = path.relative(agentRoot(), abs)
  return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.split(path.sep).join('/') : abs
}

/** The project root the editor shows (the session's workspace or her own folder). */
export function projectRoot(): string {
  return agentRoot()
}

/** One folder's entries: folders first, then files, alphabetically. */
export function listDir(dir = '.'): TreeEntry[] {
  const abs = resolveAllowed(dir, { need: 'read' })
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(abs, { withFileTypes: true })
  } catch {
    throw new EditorError(`not a folder: ${dir}`, 404)
  }
  return entries
    .filter((e) => !HIDDEN.has(e.name) && (e.isDirectory() || e.isFile()))
    .map((e) => {
      const p = path.join(abs, e.name)
      const entry: TreeEntry = { name: e.name, path: rel(p), dir: e.isDirectory() }
      if (!entry.dir) {
        try {
          entry.size = fs.statSync(p).size
        } catch {
          /* vanished */
        }
      }
      return entry
    })
    .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) : a.dir ? -1 : 1))
}

function looksBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000)
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true
  return false
}

export function readText(file: string): { path: string; content: string; mtime: number; size: number } {
  const abs = resolveAllowed(file, { need: 'read' })
  let st: fs.Stats
  try {
    st = fs.statSync(abs)
  } catch {
    throw new EditorError(`file not found: ${file}`, 404)
  }
  if (!st.isFile()) throw new EditorError(`not a file: ${file}`)
  if (st.size > MAX_TEXT_BYTES) throw new EditorError(`too large to edit here (${Math.round(st.size / 1024)} KB; limit 2 MB)`, 413)
  const buf = fs.readFileSync(abs)
  if (looksBinary(buf)) throw new EditorError('binary file: not shown in the editor', 415)
  return { path: rel(abs), content: buf.toString('utf8'), mtime: st.mtimeMs, size: st.size }
}

/** Modification times of open files (to notice changes made outside the editor). */
export function statFiles(files: string[]): Record<string, number | null> {
  const out: Record<string, number | null> = {}
  for (const f of files.slice(0, 50)) {
    try {
      out[f] = fs.statSync(resolveAllowed(f, { need: 'read' })).mtimeMs
    } catch {
      out[f] = null
    }
  }
  return out
}

const historyDir = (abs: string) => path.join(configDir(), 'editor-history', createHash('sha1').update(abs.toLowerCase()).digest('hex').slice(0, 20))

/** Keep the version about to be overwritten (newest last; at most KEEP_VERSIONS). */
function keepVersion(abs: string) {
  if (!fs.existsSync(abs)) return
  const dir = historyDir(abs)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'file.txt'), abs)
  fs.copyFileSync(abs, path.join(dir, `${Date.now()}.bak`))
  const versions = fs.readdirSync(dir).filter((f) => f.endsWith('.bak')).sort()
  for (const old of versions.slice(0, Math.max(0, versions.length - KEEP_VERSIONS))) fs.rmSync(path.join(dir, old), { force: true })
}

export function savedVersions(file: string): number {
  try {
    return fs.readdirSync(historyDir(resolveAllowed(file, { need: 'read' }))).filter((f) => f.endsWith('.bak')).length
  } catch {
    return 0
  }
}

/**
 * Save. `baseMtime` is the file's time when the editor loaded it: if the file
 * changed on disk since (Hermione or another program edited it), refuse with
 * 409 so nothing is overwritten by surprise — unless `force`.
 */
export function saveText(file: string, content: string, opts: { baseMtime?: number; force?: boolean } = {}): { path: string; mtime: number; versions: number } {
  if (Buffer.byteLength(content) > MAX_TEXT_BYTES) throw new EditorError('too large to save from the editor (limit 2 MB)', 413)
  const abs = resolveAllowed(file, { need: 'write' })
  if (fs.existsSync(abs) && !opts.force && opts.baseMtime !== undefined) {
    const now = fs.statSync(abs).mtimeMs
    if (Math.abs(now - opts.baseMtime) > 1) throw new EditorError('the file changed on disk since you opened it', 409)
  }
  keepVersion(abs)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
  return { path: rel(abs), mtime: fs.statSync(abs).mtimeMs, versions: savedVersions(file) }
}

/** Put back the version from before the last save (and drop it from the history). */
export function undoLastSave(file: string): { path: string; content: string; mtime: number; versions: number } {
  const abs = resolveAllowed(file, { need: 'write' })
  const dir = historyDir(abs)
  const versions = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.bak')).sort() : []
  const last = versions.pop()
  if (!last) throw new EditorError('no earlier saved version of this file', 404)
  const content = fs.readFileSync(path.join(dir, last), 'utf8')
  fs.writeFileSync(abs, content)
  fs.rmSync(path.join(dir, last), { force: true })
  return { path: rel(abs), content, mtime: fs.statSync(abs).mtimeMs, versions: versions.length }
}

/** Monaco language id from a file name. */
export function languageOf(file: string): string {
  const ext = path.extname(file).toLowerCase()
  const name = path.basename(file).toLowerCase()
  if (name === 'dockerfile') return 'dockerfile'
  const map: Record<string, string> = {
    '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
    '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
    '.json': 'json', '.jsonc': 'json', '.md': 'markdown', '.css': 'css', '.scss': 'scss', '.less': 'less',
    '.html': 'html', '.htm': 'html', '.xml': 'xml', '.svg': 'xml', '.yml': 'yaml', '.yaml': 'yaml',
    '.py': 'python', '.lua': 'lua', '.luau': 'lua', '.go': 'go', '.rs': 'rust', '.java': 'java', '.kt': 'kotlin',
    '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.hpp': 'cpp', '.cc': 'cpp', '.cs': 'csharp', '.php': 'php', '.rb': 'ruby',
    '.sh': 'shell', '.bash': 'shell', '.ps1': 'powershell', '.bat': 'bat', '.cmd': 'bat', '.sql': 'sql',
    '.swift': 'swift', '.dart': 'dart', '.toml': 'ini', '.ini': 'ini', '.env': 'ini', '.graphql': 'graphql',
  }
  return map[ext] ?? 'plaintext'
}
