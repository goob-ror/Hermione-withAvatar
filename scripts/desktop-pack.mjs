/**
 * Build Hermione's desktop app.
 *
 *   pnpm desktop:pack        → dist-desktop/win-unpacked/Hermione.exe
 *   pnpm desktop:installer   → also dist-desktop/Hermione Setup <version>.exe
 *
 * Self-contained: the exe carries her server (Next standalone + the packages it
 * needs) and runs it with Electron's own Node. Her data lives in
 * %APPDATA%\Hermione\data; on first launch it is imported from this project
 * folder (recorded in hermione-home.json), and the voice environment in
 * tools/voxcpm is reused when it exists.
 *
 * SAFETY: Next traces the whole project into .next/standalone — .env, .git and
 * .hermione (API keys) included. Only a whitelist is copied out of it, the copy
 * is deleted afterwards, and every bundled file is scanned for your real secret
 * values before packaging. Any hit stops the build.
 */
import { spawnSync } from 'child_process'
import { createRequire } from 'module'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const installer = process.argv.includes('--installer')
const standalone = path.join(root, '.next', 'standalone')
const bundle = path.join(root, 'dist-desktop', 'bundle')

function run(cmd, args, env = {}) {
  console.log(`\n> ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, ...env } })
  if (r.status !== 0) process.exit(r.status ?? 1)
}

const copy = (from, to, filter) => {
  mkdirSync(path.dirname(to), { recursive: true })
  cpSync(from, to, { recursive: true, dereference: true, filter })
}

/* 1. Build the standalone server ------------------------------------ */
rmSync(standalone, { recursive: true, force: true })
run('npx', ['next', 'build'], { HERMIONE_STANDALONE: '1' })
if (!existsSync(path.join(standalone, 'server.js'))) {
  console.error('No .next/standalone/server.js — the standalone build did not run.')
  process.exit(1)
}

/* 2. Whitelist copy into the bundle ---------------------------------- */
rmSync(bundle, { recursive: true, force: true })
const server = path.join(bundle, 'server')
copy(path.join(standalone, 'server.js'), path.join(server, 'server.js'))
copy(path.join(standalone, 'package.json'), path.join(server, 'package.json'))
copy(path.join(standalone, 'node_modules'), path.join(server, 'node_modules'))
// The compiled app, without build caches.
// The FULL build output, not the traced copy in .next/standalone/.next: the trace
// kept only 474 of 1026 server files (Turbopack chunks with [brackets] were lost).
// Matched on the path inside .next: no caches, dev output or the standalone copy.
const builtNext = path.join(root, '.next')
copy(builtNext, path.join(server, '.next'), (src) => !/^(cache|dev|standalone|types|diagnostics)([\\/]|$)|^trace/.test(path.relative(builtNext, src)))
if (!existsSync(path.join(server, '.next', 'BUILD_ID'))) {
  console.error('The bundled build has no BUILD_ID — the server would not start.')
  process.exit(1)
}
copy(path.join(root, '.next', 'static'), path.join(server, '.next', 'static'))
copy(path.join(root, 'public'), path.join(server, 'public'))
// Files she ships beside the server (HERMIONE_APP_DIR).
copy(path.join(root, 'capabilities', 'skills'), path.join(bundle, 'app', 'capabilities', 'skills'))
// The motion-video skill's MP4 muxer (make-video.mjs finds it in server/node_modules).
copy(path.join(root, 'node_modules', 'mp4-muxer'), path.join(server, 'node_modules', 'mp4-muxer'))
copy(path.join(root, 'scripts', 'voxcpm_server.py'), path.join(bundle, 'app', 'scripts', 'voxcpm_server.py'))
// No copy of the project (and its secrets) left lying around.
rmSync(standalone, { recursive: true, force: true })

/*
 * Next's file tracing misses files behind pnpm's links on Windows (it copied
 * only package.json of @swc/helpers, so the server died on start). Complete
 * every bundled package from its full copy in the pnpm store — same name and
 * version, nothing added that wasn't already traced as a package.
 */
function completePackages(nodeModules) {
  const store = path.join(root, 'node_modules', '.pnpm')
  const storeDirs = existsSync(store) ? readdirSync(store) : []
  let completed = 0
  let missing = 0
  const require = createRequire(path.join(root, 'package.json'))
  const nextDir = path.dirname(require.resolve('next/package.json'))
  /** { dir, exact }: the store copy of name@version; else the copy `next` (or the project) actually resolves. */
  const source = (name, version) => {
    const prefix = `${name.replace('/', '+')}@${version}`
    const hit = storeDirs.find((d) => d === prefix || d.startsWith(`${prefix}_`))
    const dir = hit && path.join(store, hit, 'node_modules', name)
    if (dir && existsSync(dir)) return { dir, exact: true }
    try {
      // The trace sometimes picks up a stale package.json (an old version): use the real one.
      return { dir: path.dirname(require.resolve(`${name}/package.json`, { paths: [nextDir, root] })), exact: false }
    } catch {
      return null
    }
  }
  const pkg = (dir) => {
    const manifest = path.join(dir, 'package.json')
    if (!existsSync(manifest)) return
    let name, version
    try {
      ;({ name, version } = JSON.parse(readFileSync(manifest, 'utf8')))
    } catch {
      return
    }
    const from = name && version && source(name, version)
    if (!from) {
      missing++
      console.log(`  ! not in the pnpm store, kept as traced: ${name}@${version}`)
      return
    }
    if (!from.exact) {
      // A different version than traced: replace it whole rather than mixing files.
      rmSync(dir, { recursive: true, force: true })
      console.log(`  ~ ${name}@${version} traced, using the installed ${JSON.parse(readFileSync(path.join(from.dir, 'package.json'), 'utf8')).version}`)
    }
    cpSync(from.dir, dir, { recursive: true, dereference: true, force: false, errorOnExist: false })
    completed++
  }
  const walk = (nm) => {
    if (!existsSync(nm)) return
    for (const name of readdirSync(nm)) {
      if (name === '.bin') continue
      const dir = path.join(nm, name)
      if (name === '.pnpm') {
        for (const entry of readdirSync(dir)) walk(path.join(dir, entry, 'node_modules'))
      } else if (name.startsWith('@')) {
        for (const sub of readdirSync(dir)) pkg(path.join(dir, sub))
      } else pkg(dir)
    }
  }
  walk(nodeModules)
  console.log(`Completed ${completed} packages from the pnpm store (${missing} not found there, kept as traced).`)
}
// The app itself is Electron: its runtime (traced because electron/main.cjs is in the project) is dead weight here.
for (const nm of [path.join(server, 'node_modules')]) {
  rmSync(path.join(nm, 'electron'), { recursive: true, force: true })
  const pnpmDir = path.join(nm, '.pnpm')
  if (existsSync(pnpmDir)) for (const d of readdirSync(pnpmDir)) if (/^electron@/.test(d)) rmSync(path.join(pnpmDir, d), { recursive: true, force: true })
}
completePackages(path.join(server, 'node_modules'))

/* 3. Leak check -------------------------------------------------------- */
// Never anywhere in the bundle:
const FORBIDDEN = new Set(['.env', '.git', '.hermione', 'providers.json'])
// Never at the top of server/ or app/ (npm packages may have their own "tools" folder):
const FORBIDDEN_TOP = new Set(['tools', 'voice-samples', 'tests', 'bench', 'electron', 'dist-desktop'])
function secrets() {
  const found = new Set()
  const envFile = path.join(root, '.env')
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"#\s]+)"?/i)
      if (m && m[2].length >= 12) found.add(m[2])
    }
  }
  const providers = path.join(root, '.hermione', 'providers.json')
  if (existsSync(providers)) {
    const walk = (v, key = '') => {
      if (typeof v === 'string') {
        if (v.length >= 16 && /key|token|secret|password/i.test(key)) found.add(v)
      } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k)
    }
    walk(JSON.parse(readFileSync(providers, 'utf8')))
  }
  return [...found].map((s) => Buffer.from(s))
}
const needles = secrets()
const problems = []
let files = 0
let bytes = 0
const scan = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name)
    const top = path.dirname(path.dirname(p)) === bundle
    if (FORBIDDEN.has(name) || (top && FORBIDDEN_TOP.has(name))) problems.push(`forbidden item in bundle: ${path.relative(bundle, p)}`)
    const st = statSync(p)
    if (st.isDirectory()) scan(p)
    else {
      files++
      bytes += st.size
      if (!needles.length || st.size > 200 * 1024 * 1024) continue
      const buf = readFileSync(p)
      for (const n of needles) if (buf.indexOf(n) !== -1) problems.push(`a secret value appears in ${path.relative(bundle, p)}`)
    }
  }
}
scan(bundle)
if (problems.length) {
  console.error('\nREFUSING TO PACKAGE — private data reached the bundle:')
  for (const p of problems.slice(0, 20)) console.error(`  - ${p}`)
  process.exit(1)
}
console.log(`\nLeak check passed: ${files} files (${(bytes / 2 ** 20).toFixed(0)} MB), ${needles.length} secret values searched, none found.`)

/* 4. Package ------------------------------------------------------------ */
// Where to import data from on first launch, and where an existing voice environment is.
writeFileSync(path.join(root, 'electron', 'hermione-home.json'), JSON.stringify({ home: root }, null, 2))
run('npx', ['electron-builder', '--win', ...(installer ? ['dir', 'nsis'] : ['dir'])])

console.log(`\nDone. Hermione.exe: ${path.join(root, 'dist-desktop', 'win-unpacked', 'Hermione.exe')}`)
if (installer) console.log(`Installer: ${path.join(root, 'dist-desktop')}`)
