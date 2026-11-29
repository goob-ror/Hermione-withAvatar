import path from 'path'
import { tokenize } from '@/lib/tools/shell'

/**
 * Routine project work that Auto mode runs without asking anyone (not even the
 * judge): reading and searching, git inspection, running the project's own
 * checks and scripts, and editing or creating files inside the project folder.
 *
 * Runs AFTER the hard limits (so deleting, credentials, .env, git internals,
 * pushes and dangerous commands still ask or are blocked) and only in Auto mode.
 * Returns why it is routine, or null to let the judge decide.
 */

const META = /[;&|<>`$\n\r]/

const READ_BINS = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'pwd', 'echo', 'stat', 'du', 'df', 'tree', 'file', 'sort', 'uniq'])
const GIT_READ = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'blame', 'shortlog', 'describe', 'grep'])
const SCRIPT_EXT = /\.(js|mjs|cjs|ts|mts|py)$/i

function inside(root: string, p: string): boolean {
  // On Linux/macOS "C:\x" or "\\host\share" is just an odd file name, but it is
  // meant as a path outside the project: never treat it as routine.
  if (path.sep === '/' && (/^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\'))) return false
  const rel = path.relative(root, path.resolve(root, p))
  return !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** A plain command (no shell syntax) that only reads, inspects or checks the project. */
export function routineCommand(command: string, root: string): string | null {
  const cmd = command.trim()
  if (!cmd || META.test(cmd)) return null
  const [bin, ...args] = tokenize(cmd)
  const a = args.join(' ')

  if (READ_BINS.has(bin)) return 'reads or searches files'
  if (bin === 'find') return /\s-(delete|exec|execdir|ok|okdir|fprint\w*|fls)\b/.test(` ${a}`) ? null : 'searches for files'
  if (bin === 'git') {
    const sub = args.find((x) => !x.startsWith('-'))
    if (sub && GIT_READ.has(sub)) return 'inspects git history or changes'
    if (sub === 'branch' && !/(^|\s)-(d|D|m|M|c|C)\b|--delete|--move|--copy/.test(a)) return 'lists git branches'
    return null
  }
  if (bin === 'node' || bin === 'python' || bin === 'python3') {
    if (/^(-v|--version|-V)$/.test(a)) return 'checks a version'
    if (bin === 'node' && args[0] === '--check') return 'checks syntax'
    if (bin !== 'node' && args[0] === '-m' && /^(py_compile|pytest|unittest|compileall|mypy|ruff|pyflakes|black)$/.test(args[1] ?? '') && !args.includes('--fix'))
      return 'runs the project’s checks or tests'
    // Running one of the project's own scripts (a test file, the app) — not inline code, not files elsewhere.
    const script = args.find((x) => !x.startsWith('-'))
    if (script && SCRIPT_EXT.test(script) && inside(root, script) && !args.some((x) => /^-(e|c|p)$|^--eval|^--print/.test(x)))
      return 'runs one of the project’s own scripts'
    return null
  }
  if (bin === 'npm' || bin === 'pnpm' || bin === 'yarn') {
    const sub = args[0]
    if (sub === 'test' || sub === 't') return 'runs the project’s tests'
    if (sub === 'run' && /^(test|lint|typecheck|type-check|check|build|format:check)(:[\w-]+)?$/.test(args[1] ?? '')) return 'runs the project’s checks or build'
    if (sub === '--version' || sub === '-v' || sub === 'ls' || sub === 'list' || sub === 'outdated' || sub === 'view') return 'reads package information'
    return null
  }
  if (bin === 'npx') {
    const tool = args.find((x) => !x.startsWith('-'))
    if (tool === 'tsc' && (args.includes('--noEmit') || args.includes('-p') || args.includes('--project'))) return 'type-checks the project'
    if ((tool === 'eslint' || tool === 'prettier') && !args.includes('--fix') && !args.includes('--write')) return 'lints the project'
    if (tool === 'vitest' || tool === 'jest') return 'runs the project’s tests'
    return null
  }
  return null
}

/** Is this call routine project work? (Auto mode, after the hard limits.) */
export function routineAction(tool: string, args: Record<string, any>, root: string): string | null {
  switch (tool) {
    case 'fs_edit':
    case 'fs_write':
      return typeof args.path === 'string' && inside(root, args.path) ? 'edits a file inside the project (undoable from the chat)' : null
    case 'shell_run':
      return routineCommand(String(args.command ?? ''), root)
    case 'terminal_run':
      // Full shell syntax runs here; only the plainest commands skip the judge.
      return routineCommand(String(args.command ?? ''), root)
    default:
      return null
  }
}
