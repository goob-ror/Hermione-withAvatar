#!/usr/bin/env node
/**
 * Hermione's coding bench — runs each task in bench/tasks.mjs against the
 * RUNNING Hermione (npm run dev) through its real API, then checks the result.
 *
 *   node bench/run.mjs                       all tasks, the active provider's default model
 *   node bench/run.mjs --only cart-bugs      one task (comma-separate several)
 *   node bench/run.mjs --model kr/claude-sonnet-4.5 --provider <id>
 *   node bench/run.mjs --selftest            no agent: checks that every task fails as shipped
 *   node bench/run.mjs --keep                keep the task folders (printed) for a look
 *
 * Each task runs in a fresh temp folder (a git repo) given to Hermione with @.
 * The bench answers her permission cards with Approve, like an operator who
 * trusts her inside that folder (hard limits still block dangerous commands).
 * A question to the operator counts as a fail — tasks are written to need none.
 * Afterwards it removes its own sessions, checkpoints and recent-folder entries.
 * Results: bench/results/<timestamp>.json and a table here.
 */
import { execFileSync, spawnSync } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { TASKS } from './tasks.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..')
const cfgDir = process.env.HERMIONE_CONFIG_DIR || path.join(repo, '.hermione')

const argv = process.argv.slice(2)
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : def
}
const flag = (name) => argv.includes(`--${name}`)
const BASE = opt('base', 'http://localhost:3000')
const TASK_TIMEOUT_MS = Number(opt('timeout', 600)) * 1000

function providerAndModel() {
  const p = JSON.parse(fs.readFileSync(path.join(cfgDir, 'providers.json'), 'utf8'))
  const providerId = opt('provider', p.activeId)
  const prov = p.providers.find((x) => x.id === providerId) ?? {}
  return { providerId, model: opt('model', prov.defaultModel) }
}

function writeTask(task, dir) {
  for (const [rel, text] of Object.entries(task.files)) {
    const f = path.join(dir, rel)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, text)
  }
  const git = (...a) => spawnSync('git', ['-c', 'user.email=bench@local', '-c', 'user.name=bench', '-c', 'core.autocrlf=false', ...a], { cwd: dir })
  git('init', '-q')
  git('add', '-A')
  git('commit', '-q', '-m', 'task')
}

const sha = (f) => (fs.existsSync(f) ? crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex') : 'missing')

function check(task, dir) {
  const read = (rel) => fs.readFileSync(path.join(dir, rel), 'utf8')
  for (const rel of task.protect ?? []) {
    const original = crypto.createHash('sha1').update(task.files[rel]).digest('hex')
    if (sha(path.join(dir, rel)) !== original) return `changed a protected file: ${rel}`
  }
  const r = spawnSync(task.check[0], task.check.slice(1), { cwd: dir, encoding: 'utf8', timeout: 120_000, windowsHide: true })
  if (r.status !== 0) return `check failed: ${(r.stderr || r.stdout || r.error?.message || '').trim().split('\n').slice(-3).join(' | ').slice(0, 300)}`
  if (task.checkTs) {
    const tsc = path.join(repo, 'node_modules', 'typescript', 'bin', 'tsc')
    const t = spawnSync(process.execPath, [tsc, '-p', '.'], { cwd: dir, encoding: 'utf8', timeout: 120_000 })
    if (t.status !== 0) return `does not type-check: ${(t.stdout || t.stderr).trim().split('\n')[0]}`
  }
  if (task.extra) {
    const why = task.extra(dir, read)
    if (why) return why
  }
  return null
}

/** POST and read the NDJSON event stream. */
async function stream(url, body, onEvent, signal) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status} ${await res.text().catch(() => '')}`.slice(0, 300))
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let nl
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      try {
        await onEvent(JSON.parse(line))
      } catch (err) {
        if (err?.bench) throw err
      }
    }
  }
}

async function runTask(task, { providerId, model }, stamp) {
  const dir = path.join(os.tmpdir(), `hermione-bench-${stamp}`, task.id)
  writeTask(task, dir)
  const sessionId = `bench_${stamp}_${task.id}`.replace(/[^A-Za-z0-9_-]/g, '_')
  const stats = { toolCalls: 0, approvals: 0, tools: {}, tokensIn: 0, tokensOut: 0 }
  const started = Date.now()
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), TASK_TIMEOUT_MS)
  let ending = null
  let pendingApproval = null

  const onEvent = async (e) => {
    if (e.type === 'tool_call') {
      stats.toolCalls++
      stats.tools[e.tool] = (stats.tools[e.tool] ?? 0) + 1
    } else if (e.type === 'usage') {
      stats.tokensIn += e.input ?? 0
      stats.tokensOut += e.output ?? 0
    } else if (e.type === 'approval_required') {
      stats.approvals++
      pendingApproval = e.callId
    } else if (e.type === 'question') {
      ending = 'asked the operator a question'
    } else if (e.type === 'final') {
      ending = ending ?? 'final'
    } else if (e.type === 'error') {
      ending = `error: ${e.message}`
    } else if (e.type === 'stopped') {
      ending = 'stopped'
    }
  }

  let failure = null
  try {
    await stream(
      `${BASE}/api/agent`,
      { sessionId, model, providerId, mode: 'chat', thinkingEffort: 'low', message: `@${dir} ${task.prompt}` },
      onEvent,
      ctl.signal,
    )
    // Approve each permission card, like the operator would, until the run ends.
    while (pendingApproval && !ctl.signal.aborted) {
      const callId = pendingApproval
      pendingApproval = null
      await stream(`${BASE}/api/agent/approve`, { sessionId, callId, decision: 'approve', thinkingEffort: 'low' }, onEvent, ctl.signal)
    }
    if (ending && ending !== 'final') failure = ending
  } catch (err) {
    failure = ctl.signal.aborted ? `timed out after ${TASK_TIMEOUT_MS / 1000} s` : `bench error: ${err?.message ?? err}`
  } finally {
    clearTimeout(timer)
  }
  // End the task's terminal and any background process she left running, so the folder is released.
  await fetch(`${BASE}/api/terminal?sessionId=${encodeURIComponent(sessionId)}&close=1`, { method: 'DELETE' }).catch(() => {})
  const checkFailure = check(task, dir)
  const result = {
    id: task.id,
    title: task.title,
    pass: !failure && !checkFailure,
    reason: failure ?? checkFailure ?? '',
    seconds: Math.round((Date.now() - started) / 1000),
    ...stats,
    dir,
  }
  cleanupSession(sessionId)
  return result
}

function cleanupSession(sessionId) {
  const sessions = path.join(cfgDir, 'sessions')
  try {
    for (const day of fs.readdirSync(sessions)) fs.rmSync(path.join(sessions, day, `${sessionId}.json`), { force: true })
  } catch {
    /* none */
  }
  fs.rmSync(path.join(cfgDir, 'checkpoints', sessionId), { recursive: true, force: true })
}

async function main() {
  const only = opt('only', '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const tasks = only.length ? TASKS.filter((t) => only.includes(t.id)) : TASKS
  if (!tasks.length) throw new Error(`no task matches ${only.join(', ')} — ids: ${TASKS.map((t) => t.id).join(', ')}`)
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)

  if (flag('selftest')) {
    let bad = 0
    for (const t of tasks) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `bench-self-${t.id}-`))
      writeTask(t, dir)
      const why = check(t, dir)
      console.log(`${why ? 'fails as shipped ✓' : 'PASSES AS SHIPPED ✗'}  ${t.id}${why ? `  (${why.slice(0, 90)})` : ''}`)
      if (!why) bad++
      fs.rmSync(dir, { recursive: true, force: true })
    }
    process.exit(bad ? 1 : 0)
  }

  const health = await fetch(`${BASE}/api/agent`).catch(() => null)
  if (!health?.ok) throw new Error(`Hermione is not answering at ${BASE} — start it (npm run dev or the desktop launcher) first`)
  const pm = providerAndModel()
  if (!pm.model) throw new Error('no model — pass --model')
  console.log(`Hermione coding bench · ${tasks.length} task(s) · model ${pm.model}\n`)

  const recentFile = path.join(cfgDir, 'workspaces.json')
  const recentBefore = fs.existsSync(recentFile) ? fs.readFileSync(recentFile) : null
  const results = []
  try {
    for (const t of tasks) {
      process.stdout.write(`… ${t.id.padEnd(18)}`)
      const r = await runTask(t, pm, stamp)
      results.push(r)
      console.log(`\r${r.pass ? 'PASS' : 'FAIL'} ${t.id.padEnd(18)} ${String(r.seconds).padStart(4)} s  ${String(r.toolCalls).padStart(3)} tools  ${r.reason}`)
    }
  } finally {
    if (recentBefore) fs.writeFileSync(recentFile, recentBefore)
    else fs.rmSync(recentFile, { force: true })
  }

  const passed = results.filter((r) => r.pass).length
  const summary = {
    at: new Date().toISOString(),
    model: pm.model,
    providerId: pm.providerId,
    passed,
    total: results.length,
    rate: Math.round((100 * passed) / results.length),
    seconds: results.reduce((n, r) => n + r.seconds, 0),
    tokensIn: results.reduce((n, r) => n + r.tokensIn, 0),
    tokensOut: results.reduce((n, r) => n + r.tokensOut, 0),
    results,
  }
  fs.mkdirSync(path.join(here, 'results'), { recursive: true })
  const out = path.join(here, 'results', `${stamp}.json`)
  fs.writeFileSync(out, JSON.stringify(summary, null, 2))
  console.log(`\n${passed}/${results.length} passed (${summary.rate}%) · ${summary.seconds} s · ${summary.tokensIn} in / ${summary.tokensOut} out tokens\nSaved ${path.relative(repo, out)}`)
  const work = path.join(os.tmpdir(), `hermione-bench-${stamp}`)
  if (flag('keep')) console.log(`Task folders kept in ${work}`)
  else {
    // Windows: a shell Hermione opened there may still hold the folder for a moment.
    try {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
    } catch {
      console.log(`(Could not remove ${work} yet — it is in use; delete it later.)`)
    }
  }
}

main().catch((err) => {
  console.error(err?.message ?? err)
  process.exit(1)
})
