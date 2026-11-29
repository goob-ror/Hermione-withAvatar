import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import type { ToolDef } from '@/lib/agent/types'
import { agentRoot } from '@/lib/agent/paths'

/**
 * Allowlisted binaries. `shell_run` never spawns a shell: the command string is
 * tokenised into argv, the binary is matched against this list, and it runs via
 * execFile — so `;`, `|`, `>`, backticks and `$()` are inert arguments rather
 * than chaining operators. Anything containing those characters is rejected
 * before it reaches execFile anyway.
 */
export const SHELL_ALLOWLIST = [
  'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'pwd', 'echo',
  'stat', 'du', 'df', 'tree', 'file', 'sort', 'uniq',
  'node', 'npm', 'pnpm', 'npx', 'git',
  'python', 'python3', 'php', 'curl',
  'mkdir', 'cp', 'mv', 'touch',
]

const METACHARACTERS = /[;&|<>`$\n\r]/

/**
 * Windows: the allowlist's Unix tools (grep, ls, cat, find…) come from Git for
 * Windows' usr\bin, put first on PATH so `find` is GNU find, not FIND.EXE.
 * npm / npx are .cmd shims, which execFile can't start without a shell, so
 * they run as `node npm-cli.js` instead — still no shell involved.
 */
export function gitUnixBin(): string | null {
  const candidates = [
    process.env.HERMIONE_GIT_USR_BIN,
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'usr', 'bin'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Git', 'usr', 'bin'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'usr', 'bin'),
  ]
  return candidates.find((d): d is string => !!d && fs.existsSync(path.join(d, 'grep.exe'))) ?? null
}

const NODE_CLI: Record<string, string[]> = {
  npm: ['node_modules', 'npm', 'bin', 'npm-cli.js'],
  npx: ['node_modules', 'npm', 'bin', 'npx-cli.js'],
}

export function resolveCommand(
  bin: string,
  rest: string[],
  platform: NodeJS.Platform = process.platform,
): { file: string; args: string[]; env?: NodeJS.ProcessEnv } | { error: string } {
  if (platform !== 'win32') return { file: bin, args: rest }
  const unix = gitUnixBin()
  const env = unix ? { ...process.env, PATH: `${unix}${path.delimiter}${process.env.PATH ?? process.env.Path ?? ''}` } : undefined
  if (env) delete (env as Record<string, string | undefined>).Path // one PATH, not two
  if (NODE_CLI[bin]) {
    const cli = path.join(path.dirname(process.execPath), ...NODE_CLI[bin])
    if (!fs.existsSync(cli)) return { error: `${bin} was not found next to Node (${cli}). Run it with terminal_run instead.` }
    return { file: process.execPath, args: [cli, ...rest], env }
  }
  if (bin === 'pnpm') {
    // pnpm ships as a .cmd too; its real entry point sits beside it.
    for (const dir of (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter)) {
      const entry = [path.join(dir, 'node_modules', 'pnpm', 'bin', 'pnpm.cjs'), path.join(dir, '..', 'pnpm', 'bin', 'pnpm.cjs')].find((p) => fs.existsSync(p))
      if (entry) return { file: process.execPath, args: [entry, ...rest], env }
    }
    return { error: 'pnpm is not installed as a plain program here. Run it with terminal_run (e.g. "npx pnpm …") instead.' }
  }
  const unixTools = ['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'find', 'stat', 'du', 'df', 'tree', 'file', 'sort', 'uniq', 'mkdir', 'cp', 'mv', 'touch', 'pwd', 'echo']
  if (unixTools.includes(bin) && !unix) {
    return { error: `${bin} needs Git for Windows (its Unix tools). Install Git, or use fs_list / fs_grep / fs_glob / fs_read instead.` }
  }
  return { file: bin, args: rest, env }
}

/** Split a command line into argv, honouring single and double quotes. */
export function tokenize(command: string): string[] {
  const out: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let has = false

  for (const ch of command) {
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      has = true
      continue
    }
    if (/\s/.test(ch)) {
      if (has || current) {
        out.push(current)
        current = ''
        has = false
      }
      continue
    }
    current += ch
  }
  if (has || current) out.push(current)
  return out
}

export const shellRun: ToolDef = {
  name: 'shell_run',
  description:
    'Run one allowlisted command inside the agent root. No shell, no pipes, no redirection — argv only. Requires approval.',
  group: 'shell',
  tier: 'confirm',
  parameters: {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        description: `Command line, e.g. "ls -la lib". Allowed binaries: ${SHELL_ALLOWLIST.join(', ')}`,
      },
      timeout_ms: { type: 'number', description: 'Timeout in ms (default 30000, max 120000)' },
    },
    required: ['command'],
  },
  async run(args) {
    const command = String(args.command ?? '').trim()
    if (!command) return { ok: false, output: 'empty command' }

    if (METACHARACTERS.test(command)) {
      return {
        ok: false,
        output: 'rejected: shell metacharacters are not allowed (no pipes, chaining, redirection or substitution)',
      }
    }

    const argv = tokenize(command)
    const bin = argv[0]
    if (!SHELL_ALLOWLIST.includes(bin)) {
      return {
        ok: false,
        output: `rejected: "${bin}" is not on the allowlist. Allowed: ${SHELL_ALLOWLIST.join(', ')}`,
      }
    }

    const timeout = Math.min(120000, Math.max(1000, Number(args.timeout_ms) || 30000))
    const resolved = resolveCommand(bin, argv.slice(1))
    if ('error' in resolved) return { ok: false, output: resolved.error }

    return new Promise((resolve) => {
      execFile(
        resolved.file,
        resolved.args,
        { cwd: agentRoot(), timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: resolved.env },
        (err, stdout, stderr) => {
          const parts: string[] = []
          if (stdout) parts.push(stdout.toString().trimEnd())
          if (stderr) parts.push(`[stderr]\n${stderr.toString().trimEnd()}`)
          if (err) {
            const code = (err as any).code
            parts.push(`[exit ${code ?? 'error'}] ${err.message.split('\n')[0]}`)
            resolve({ ok: false, output: parts.join('\n') || err.message })
            return
          }
          resolve({ ok: true, output: parts.join('\n') || '(no output)' })
        },
      )
    })
  },
}
