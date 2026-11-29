import fs from 'fs'
import path from 'path'
import type { ToolDef } from '@/lib/agent/types'
import { displayPath, resolveAllowed } from '@/lib/agent/paths'
import { numberLine } from './fs'

/**
 * Code search without a shell: fs_glob finds files by name pattern, fs_grep
 * searches their contents. Pure Node, so they work the same on Windows, and
 * they skip what is never source (node_modules, .git, build output, binaries).
 */

export const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', '.next', '.nuxt', '.turbo', '.cache', '.parcel-cache',
  'dist', 'build', 'out', 'coverage', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache',
  'target', '.idea', '.gradle',
])
const MAX_FILES = 20_000
const MAX_GREP_FILE_BYTES = 2 * 1024 * 1024
const OUTPUT_CHARS = 10_000

/**
 * A glob as a RegExp over '/'-separated relative paths.
 * Supports **, *, ?, [abc], {a,b}. A pattern with no '/' matches the file name
 * at any depth ("*.ts" is "** /*.ts").
 */
export function globToRegExp(glob: string): RegExp {
  let g = glob.trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (!g.includes('/')) g = `**/${g}`
  let re = ''
  let inGroup = 0
  for (let i = 0; i < g.length; i++) {
    const c = g[i]
    if (c === '*') {
      if (g[i + 1] === '*') {
        const slashAfter = g[i + 2] === '/'
        re += slashAfter ? '(?:.*/)?' : '.*'
        i += slashAfter ? 2 : 1
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else if (c === '[') {
      const end = g.indexOf(']', i + 1)
      if (end < 0) re += '\\['
      else {
        re += `[${g.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`
        i = end
      }
    } else if (c === '{') {
      inGroup++
      re += '(?:'
    } else if (c === '}' && inGroup) {
      inGroup--
      re += ')'
    } else if (c === ',' && inGroup) re += '|'
    else re += c.replace(/[.+^$()|\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`, process.platform === 'win32' ? 'i' : '')
}

interface Found {
  rel: string
  abs: string
  mtimeMs: number
  size: number
}

/** Every file under `root` (skipping SKIP_DIRS and dot-folders), up to MAX_FILES. */
function walk(root: string): { files: Found[]; capped: boolean } {
  const files: Found[] = []
  const stack = ['']
  while (stack.length) {
    const rel = stack.pop()!
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !(e.name.startsWith('.') && e.name !== '.github' && e.name !== '.claude')) stack.push(r)
      } else if (e.isFile()) {
        try {
          const st = fs.statSync(path.join(root, r))
          files.push({ rel: r, abs: path.join(root, r), mtimeMs: st.mtimeMs, size: st.size })
        } catch {
          /* vanished */
        }
        if (files.length >= MAX_FILES) return { files, capped: true }
      }
    }
  }
  return { files, capped: false }
}

export const fsGlob: ToolDef = {
  name: 'fs_glob',
  description:
    'Find files by name pattern inside the agent root (or a granted folder), newest first. Read-only. Patterns: "**/*.tsx", "lib/**/route.ts", "*.{json,yaml}", "src/*Test*". ' +
    'Skips node_modules, .git, build output and dot-folders.',
  group: 'shell',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Glob pattern, relative to path' },
      path: { type: 'string', description: 'Folder to search in (default the agent root)' },
    },
    required: ['pattern'],
  },
  async run(args) {
    const root = resolveAllowed(args.path ?? '.')
    if (!fs.statSync(root).isDirectory()) return { ok: false, output: `${displayPath(root)} is not a directory` }
    const re = globToRegExp(String(args.pattern ?? ''))
    const { files, capped } = walk(root)
    const hits = files.filter((f) => re.test(f.rel)).sort((a, b) => b.mtimeMs - a.mtimeMs)
    if (!hits.length) return { ok: true, output: `No files match ${args.pattern} in ${displayPath(root)}${capped ? ` (searched the first ${MAX_FILES} files)` : ''}` }
    const shown = hits.slice(0, 200)
    return {
      ok: true,
      output:
        `# ${hits.length} file${hits.length === 1 ? '' : 's'} matching ${args.pattern} in ${displayPath(root)}\n` +
        shown.map((f) => f.rel).join('\n') +
        (hits.length > shown.length ? `\n… ${hits.length - shown.length} more — narrow the pattern` : '') +
        (capped ? `\n(stopped after ${MAX_FILES} files — search a subfolder)` : ''),
    }
  },
}

function isBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8000).includes(0)
}

export const fsGrep: ToolDef = {
  name: 'fs_grep',
  description:
    'Search file contents with a regular expression inside the agent root (or a granted folder). Read-only. ' +
    'Use it to find where something is defined or used before reading files. ' +
    'output: "content" (matching lines with line numbers, the default), "files" (just the file names), or "count". ' +
    'Filter files with glob (e.g. "*.ts", "app/**/*.tsx"). Skips node_modules, .git, build output, dot-folders and binary files.',
  group: 'shell',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'JavaScript regular expression, e.g. "function\\s+loadUser" or "TODO"' },
      path: { type: 'string', description: 'Folder or single file to search (default the agent root)' },
      glob: { type: 'string', description: 'Only files matching this pattern, e.g. "*.ts" or "*.{ts,tsx}"' },
      ignore_case: { type: 'boolean', description: 'Case-insensitive (default false)' },
      output: { type: 'string', enum: ['content', 'files', 'count'], description: 'What to return (default content)' },
      context: { type: 'number', description: 'Lines of context around each match, 0–5 (content only, default 0)' },
      max_results: { type: 'number', description: 'Most matching lines (content) or files to return (default 100, max 500)' },
    },
    required: ['pattern'],
  },
  async run(args) {
    let re: RegExp
    try {
      re = new RegExp(String(args.pattern ?? ''), args.ignore_case ? 'i' : '')
    } catch (err: any) {
      return { ok: false, output: `invalid regular expression: ${err?.message ?? err}` }
    }
    const target = resolveAllowed(args.path ?? '.')
    const st = fs.statSync(target)
    const single = st.isFile()
    const root = single ? path.dirname(target) : target
    const { files, capped } = single
      ? { files: [{ rel: path.basename(target), abs: target, mtimeMs: st.mtimeMs, size: st.size }], capped: false }
      : walk(target)
    const only = args.glob ? globToRegExp(String(args.glob)) : null
    const mode = ['files', 'count'].includes(args.output) ? (args.output as 'files' | 'count') : 'content'
    const ctxLines = Math.min(5, Math.max(0, Math.floor(Number(args.context)) || 0))
    const max = Math.min(500, Math.max(1, Math.floor(Number(args.max_results)) || 100))

    const out: string[] = []
    let chars = 0
    let matchedLines = 0
    let matchedFiles = 0
    let cut = false
    for (const f of files.sort((a, b) => a.rel.localeCompare(b.rel))) {
      if (only && !only.test(f.rel)) continue
      if (f.size > MAX_GREP_FILE_BYTES) continue
      let buf: Buffer
      try {
        buf = fs.readFileSync(f.abs)
      } catch {
        continue
      }
      if (isBinary(buf)) continue
      const lines = buf.toString('utf-8').split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
      const hits: number[] = []
      const hitSet = new Set<number>()
      for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) hits.push(i), hitSet.add(i)
      if (!hits.length) continue
      matchedFiles++
      matchedLines += hits.length
      if (cut) continue

      let block: string
      if (mode === 'files') block = f.rel
      else if (mode === 'count') block = `${f.rel}: ${hits.length}`
      else {
        const show = new Set<number>()
        for (const h of hits) for (let k = Math.max(0, h - ctxLines); k <= Math.min(lines.length - 1, h + ctxLines); k++) show.add(k)
        const nums = [...show].sort((a, b) => a - b)
        const parts: string[] = [`${f.rel}`]
        let prev = -2
        for (const k of nums) {
          if (ctxLines && prev >= 0 && k > prev + 1) parts.push('    --')
          parts.push(numberLine(k + 1, lines[k]).replace('\t', hitSet.has(k) || !ctxLines ? ':\t' : ' \t'))
          prev = k
        }
        block = parts.join('\n')
      }
      const count = mode === 'content' ? out.reduce((n, b) => n + b.split('\n').length - 1, 0) : out.length
      if (count >= max || chars + block.length > OUTPUT_CHARS) {
        cut = true
        continue
      }
      out.push(block)
      chars += block.length + 1
    }

    const where = displayPath(single ? target : root)
    if (!matchedFiles) return { ok: true, output: `No matches for /${args.pattern}/ in ${where}${capped ? ` (searched the first ${MAX_FILES} files)` : ''}` }
    const head = `# ${matchedLines} matching line${matchedLines === 1 ? '' : 's'} in ${matchedFiles} file${matchedFiles === 1 ? '' : 's'} under ${where}`
    const tail = cut ? `… more results not shown — narrow the pattern, add glob, or use output "files"/"count"` : ''
    return { ok: true, output: [head, out.join(mode === 'content' ? '\n\n' : '\n'), tail, capped ? `(stopped after ${MAX_FILES} files — search a subfolder)` : ''].filter(Boolean).join('\n') }
  },
}
