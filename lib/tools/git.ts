import { simpleGit, type SimpleGit } from 'simple-git'
import type { ToolDef } from '@/lib/agent/types'
import { agentRoot } from '@/lib/agent/paths'

/**
 * Git for the project Hermione works in (the agent root / @ folder), through
 * simple-git (a thin, well-used wrapper around the git binary). Reading is
 * free; committing needs approval. No push, no reset, no branch deletion.
 */

const OUT = 10_000
const clip = (s: string) => (s.length > OUT ? `${s.slice(0, OUT)}\n… cut (${s.length - OUT} more chars) — narrow it with path` : s)

async function repo(): Promise<{ git: SimpleGit; root: string } | { error: string }> {
  const git = simpleGit({ baseDir: agentRoot(), maxConcurrentProcesses: 2, timeout: { block: 30_000 } })
  try {
    if (!(await git.checkIsRepo())) return { error: `${agentRoot()} is not inside a git repository` }
    return { git, root: (await git.revparse(['--show-toplevel'])).trim() }
  } catch (err: any) {
    return { error: `git is not available: ${err?.message ?? err}` }
  }
}

const safePath = (p: unknown) => {
  const s = String(p ?? '').trim()
  return s && !s.startsWith('-') ? s : null // never let a "path" become a git option
}

export const gitStatus: ToolDef = {
  name: 'git_status',
  description: 'Git status of the project: current branch, ahead/behind, and staged, changed and untracked files. Read-only.',
  group: 'shell',
  tier: 'auto',
  parameters: { type: 'object', properties: {} },
  async run() {
    const r = await repo()
    if ('error' in r) return { ok: false, output: r.error }
    const s = await r.git.status()
    const lines = [
      `branch: ${s.current ?? '(detached)'}${s.tracking ? ` → ${s.tracking}` : ''}${s.ahead ? `, ahead ${s.ahead}` : ''}${s.behind ? `, behind ${s.behind}` : ''}`,
      ...s.files.map((f) => `${f.index}${f.working_dir} ${f.path}`),
    ]
    return { ok: true, output: s.files.length ? lines.join('\n') : `${lines[0]}\nworking tree clean` }
  },
}

export const gitDiff: ToolDef = {
  name: 'git_diff',
  description:
    'Show changes as a unified diff. Default: uncommitted changes in the working tree (also what terminal or shell commands changed). ' +
    'staged: only staged changes. ref: compare against a commit/branch (e.g. "HEAD~1", "main"). path: limit to a file or folder. stat: summary only. Read-only.',
  group: 'shell',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      staged: { type: 'boolean' },
      ref: { type: 'string', description: 'Commit or branch to compare against' },
      path: { type: 'string' },
      stat: { type: 'boolean', description: 'Only list files with +/- counts' },
    },
  },
  async run(args) {
    const r = await repo()
    if ('error' in r) return { ok: false, output: r.error }
    const a: string[] = []
    if (args.stat) a.push('--stat')
    if (args.staged) a.push('--cached')
    const ref = safePath(args.ref)
    if (ref) a.push(ref)
    const p = safePath(args.path)
    if (p) a.push('--', p)
    const out = await r.git.diff(a)
    return { ok: true, output: out.trim() ? clip(out) : 'no differences' }
  },
}

export const gitLog: ToolDef = {
  name: 'git_log',
  description: 'Recent commits (hash, date, author, subject), optionally for one file or folder. Read-only.',
  group: 'shell',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      count: { type: 'number', description: 'How many (default 15, max 100)' },
      path: { type: 'string' },
    },
  },
  async run(args) {
    const r = await repo()
    if ('error' in r) return { ok: false, output: r.error }
    const n = Math.min(100, Math.max(1, Math.floor(Number(args.count)) || 15))
    const p = safePath(args.path)
    const log = await r.git.log({ maxCount: n, ...(p ? { file: p } : {}) })
    if (!log.all.length) return { ok: true, output: 'no commits' }
    return { ok: true, output: log.all.map((c) => `${c.hash.slice(0, 8)} ${c.date.slice(0, 10)} ${c.author_name}: ${c.message}`).join('\n') }
  },
}

export const gitCommit: ToolDef = {
  name: 'git_commit',
  description:
    'Commit changes with a message. files: the paths to stage and commit (recommended — only what you changed); all: stage every change in the working tree. ' +
    'Only commit when the operator asked you to. Never pushes. Requires approval.',
  group: 'shell',
  tier: 'confirm',
  parameters: {
    type: 'object',
    properties: {
      message: { type: 'string', description: 'Commit message: a short summary line, then details if useful' },
      files: { type: 'array', items: { type: 'string' }, description: 'Paths to stage and commit' },
      all: { type: 'boolean', description: 'Stage all changes (default false)' },
    },
    required: ['message'],
  },
  async run(args) {
    const r = await repo()
    if ('error' in r) return { ok: false, output: r.error }
    const message = String(args.message ?? '').trim()
    if (!message) return { ok: false, output: 'a commit message is required' }
    const files = Array.isArray(args.files) ? args.files.map(safePath).filter((x): x is string => !!x) : []
    if (!files.length && !args.all) return { ok: false, output: 'say which files to commit (files), or set all: true' }
    if (files.length) await r.git.add(files)
    else await r.git.add(['-A'])
    const staged = await r.git.diff(['--cached', '--stat'])
    if (!staged.trim()) return { ok: false, output: 'nothing to commit (no staged changes)' }
    const res = await r.git.commit(message)
    return {
      ok: true,
      output: `Committed ${res.commit || '(no hash)'} on ${res.branch || 'the current branch'}: ${res.summary.changes} file(s), +${res.summary.insertions} −${res.summary.deletions}. Not pushed.`,
    }
  },
}
