import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import treeKill from 'tree-kill'
import type { ToolDef } from '@/lib/agent/types'
import { agentRoot } from '@/lib/agent/paths'
import { shellFor } from '@/lib/terminal/session'

/**
 * Background processes: dev servers, watchers, test runners in watch mode and
 * interactive programs (REPLs, CLIs that ask questions). Start one, keep
 * working, read its output later, type into it, stop it. Each runs in its own
 * shell (git-bash on Windows, like the shared terminal), in the project folder.
 * Stopping kills the whole process tree (tree-kill), so a dev server's child
 * processes don't linger. All of them stop when Hermione stops.
 */

const MAX_RUNNING = 8
const BUFFER_CHARS = 200_000
const SHOW_CHARS = 6_000

interface Proc {
  id: string
  name: string
  command: string
  cwd: string
  sessionId: string
  proc: ChildProcessWithoutNullStreams
  out: string
  /** Characters dropped from the front of `out` (so read offsets stay valid). */
  dropped: number
  /** How far the agent has read. */
  readTo: number
  startedAt: number
  exit: { code: number | null; signal: string | null } | null
}

const g = globalThis as unknown as { __hermioneProcs?: Map<string, Proc>; __hermioneProcsExitHook?: boolean }
const PROCS = (g.__hermioneProcs ??= new Map())
if (!g.__hermioneProcsExitHook) {
  g.__hermioneProcsExitHook = true
  process.on('exit', () => {
    // Best effort: at exit only synchronous work is guaranteed, so kill the shell directly too.
    for (const p of PROCS.values()) if (!p.exit && p.proc.pid) {
      treeKill(p.proc.pid)
      p.proc.kill()
    }
  })
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007|\r(?!\n)/g

function append(p: Proc, chunk: string) {
  p.out += chunk.replace(ANSI, '')
  if (p.out.length > BUFFER_CHARS) {
    const cut = p.out.length - BUFFER_CHARS
    p.out = p.out.slice(cut)
    p.dropped += cut
  }
}

const total = (p: Proc) => p.dropped + p.out.length
const state = (p: Proc) =>
  p.exit ? `exited (code ${p.exit.code ?? p.exit.signal})` : `running for ${Math.round((Date.now() - p.startedAt) / 1000)} s (pid ${p.proc.pid})`

function tail(p: Proc, from: number, max = SHOW_CHARS): string {
  const start = Math.max(from - p.dropped, 0)
  const text = p.out.slice(start)
  return text.length > max ? `… (${text.length - max} earlier chars not shown)\n${text.slice(-max)}` : text
}

let counter = 0

function find(id: unknown): Proc | undefined {
  return PROCS.get(String(id ?? '').trim())
}

export const processStart: ToolDef = {
  name: 'process_start',
  description:
    'Start a long-running or interactive program in the background — a dev server ("npm run dev"), a watcher, a REPL — and keep working while it runs. ' +
    'Full shell syntax. Runs in the project folder. Returns an id and the first output; wait_for waits until a line matches (e.g. "ready|listening|error") so you know it started. ' +
    'Use process_read later, process_input to type into it, process_stop when done. For a command that finishes by itself, use shell_run or terminal_run instead. Requires approval.',
  group: 'shell',
  tier: 'confirm',
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'The command line' },
      name: { type: 'string', description: 'A short label, e.g. "dev server"' },
      wait_for: { type: 'string', description: 'Regex to wait for in the output before returning (case-insensitive)' },
      wait_ms: { type: 'number', description: 'Longest wait for that (default 5000, max 60000)' },
    },
    required: ['command'],
  },
  async run(args, ctx) {
    const command = String(args.command ?? '').trim()
    if (!command) return { ok: false, output: 'empty command' }
    const running = [...PROCS.values()].filter((p) => !p.exit)
    if (running.length >= MAX_RUNNING) return { ok: false, output: `${MAX_RUNNING} processes are already running — stop one first (process_list).` }
    let waitRe: RegExp | null = null
    if (args.wait_for) {
      try {
        waitRe = new RegExp(String(args.wait_for), 'i')
      } catch (err: any) {
        return { ok: false, output: `invalid wait_for regex: ${err?.message ?? err}` }
      }
    }
    const waitMs = Math.min(60_000, Math.max(500, Number(args.wait_ms) || 5_000))
    const cwd = agentRoot()
    const id = `p${++counter}`
    const child = spawn(shellFor(), ['-c', command], {
      cwd,
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
      windowsHide: true,
    })
    const p: Proc = { id, name: String(args.name ?? '').slice(0, 60) || command.slice(0, 60), command, cwd, sessionId: ctx?.sessionId ?? '', proc: child, out: '', dropped: 0, readTo: 0, startedAt: Date.now(), exit: null }
    PROCS.set(id, p)
    child.stdout.on('data', (d: Buffer) => append(p, d.toString('utf-8')))
    child.stderr.on('data', (d: Buffer) => append(p, d.toString('utf-8')))
    child.on('exit', (code, signal) => (p.exit = { code, signal }))
    child.on('error', (err) => {
      append(p, `\n[could not start: ${err.message}]\n`)
      p.exit = { code: -1, signal: null }
    })

    const deadline = Date.now() + waitMs
    let matched = false
    while (Date.now() < deadline && !p.exit) {
      if (waitRe && waitRe.test(p.out)) {
        matched = true
        break
      }
      if (!waitRe && Date.now() > p.startedAt + Math.min(waitMs, 3_000)) break
      await new Promise((r) => setTimeout(r, 150))
    }
    p.readTo = total(p)
    const note = waitRe ? (matched ? `"${args.wait_for}" appeared.` : p.exit ? '' : `"${args.wait_for}" did not appear within ${waitMs / 1000} s — it may still be starting; check with process_read.`) : ''
    return {
      ok: !p.exit || p.exit.code === 0,
      output: [`[${id}] ${p.name} — ${state(p)}`, note, tail(p, 0) || '(no output yet)'].filter(Boolean).join('\n'),
    }
  },
}

export const processRead: ToolDef = {
  name: 'process_read',
  description: 'Read a background process\'s output: what is new since you last read (default), or the last tail_chars. Shows whether it is still running.',
  group: 'shell',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'The id from process_start (e.g. "p1")' },
      tail_chars: { type: 'number', description: 'Return the last N characters instead of only new output' },
    },
    required: ['id'],
  },
  async run(args) {
    const p = find(args.id)
    if (!p) return { ok: false, output: `no process ${args.id} — see process_list` }
    const n = Math.floor(Number(args.tail_chars))
    const body = n > 0 ? tail(p, total(p) - Math.min(n, 40_000), Math.min(n, 40_000)) : tail(p, p.readTo)
    p.readTo = total(p)
    return { ok: true, output: `[${p.id}] ${p.name} — ${state(p)}\n${body || '(no new output)'}` }
  },
}

export const processInput: ToolDef = {
  name: 'process_input',
  description:
    'Type into a running background process (an interactive program, a REPL, a prompt that asks a question). Sends text and, by default, Enter, then returns what it printed in reply. Requires approval.',
  group: 'shell',
  tier: 'confirm',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      text: { type: 'string', description: 'What to type' },
      enter: { type: 'boolean', description: 'Press Enter after it (default true)' },
      wait_ms: { type: 'number', description: 'How long to collect the reply (default 1500, max 30000)' },
    },
    required: ['id', 'text'],
  },
  async run(args) {
    const p = find(args.id)
    if (!p) return { ok: false, output: `no process ${args.id} — see process_list` }
    if (p.exit) return { ok: false, output: `[${p.id}] has ${state(p)}` }
    const before = total(p)
    p.proc.stdin.write(`${String(args.text ?? '')}${args.enter === false ? '' : '\n'}`)
    await new Promise((r) => setTimeout(r, Math.min(30_000, Math.max(200, Number(args.wait_ms) || 1_500))))
    p.readTo = total(p)
    return { ok: true, output: `[${p.id}] ${state(p)}\n${tail(p, before) || '(no reply yet — try process_read)'}` }
  },
}

export const processStop: ToolDef = {
  name: 'process_stop',
  description: 'Stop a background process and everything it started. No approval needed — it is a safety action.',
  group: 'shell',
  tier: 'auto',
  parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  async run(args) {
    const p = find(args.id)
    if (!p) return { ok: false, output: `no process ${args.id} — see process_list` }
    if (!p.exit && p.proc.pid) {
      await new Promise<void>((r) => treeKill(p.proc.pid!, 'SIGTERM', () => r()))
      for (let i = 0; i < 20 && !p.exit; i++) await new Promise((r) => setTimeout(r, 100))
    }
    return { ok: true, output: `[${p.id}] ${p.name} stopped. Last output:\n${tail(p, total(p) - 1500, 1500) || '(none)'}` }
  },
}

export const processList: ToolDef = {
  name: 'process_list',
  description: 'List background processes started with process_start: id, label, command and whether each is still running.',
  group: 'shell',
  tier: 'auto',
  parameters: { type: 'object', properties: {} },
  async run() {
    if (!PROCS.size) return { ok: true, output: 'no background processes' }
    return { ok: true, output: [...PROCS.values()].map((p) => `[${p.id}] ${p.name} — ${state(p)}\n    ${p.command}  (in ${p.cwd})`).join('\n') }
  },
}

/** Stop every background process a conversation started (when it is closed). */
export async function stopSessionProcesses(sessionId: string): Promise<number> {
  const mine = [...PROCS.values()].filter((p) => p.sessionId === sessionId)
  await Promise.all(mine.map((p) => (p.exit || !p.proc.pid ? null : new Promise<void>((r) => treeKill(p.proc.pid!, 'SIGKILL', () => r())))))
  for (const p of mine) PROCS.delete(p.id)
  return mine.length
}

/** For tests: stop everything. */
export async function _stopAllProcesses() {
  await Promise.all([...PROCS.values()].map((p) => (p.exit || !p.proc.pid ? null : new Promise<void>((r) => treeKill(p.proc.pid!, 'SIGKILL', () => r())))))
  PROCS.clear()
}
