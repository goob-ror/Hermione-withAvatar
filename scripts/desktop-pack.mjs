/**
 * Build Hermione.exe (the desktop launcher).
 *
 *   pnpm desktop:pack        → dist-desktop/win-unpacked/Hermione.exe
 *   pnpm desktop:installer   → dist-desktop/Hermione Setup <version>.exe as well
 *
 * The exe runs Hermione from THIS folder (recorded in hermione-home.json), so
 * your sessions, providers, memories and the VoxCPM voice stay where they are.
 * Move the project? Rebuild the exe, or set HERMIONE_HOME.
 * It also makes sure the production build is current, so the first launch is quick.
 */
import { spawnSync } from 'child_process'
import { writeFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const installer = process.argv.includes('--installer')

writeFileSync(path.join(root, 'electron', 'hermione-home.json'), JSON.stringify({ home: root }, null, 2))

function run(cmd, args) {
  console.log(`\n> ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
  if (r.status !== 0) process.exit(r.status ?? 1)
}

run('npx', ['next', 'build'])
run('npx', ['electron-builder', '--win', ...(installer ? ['dir', 'nsis'] : ['dir'])])

console.log(`\nDone. Hermione.exe: ${path.join(root, 'dist-desktop', 'win-unpacked', 'Hermione.exe')}`)
if (installer) console.log(`Installer: ${path.join(root, 'dist-desktop')}`)
