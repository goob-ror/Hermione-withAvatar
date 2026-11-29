/**
 * electron-builder afterPack hook: put the server's node_modules into the app.
 *
 * electron-builder silently drops every node_modules folder from
 * extraResources, so the bundled server (scripts/desktop-pack.mjs) would start
 * without its packages ("Cannot find module 'next'"). This runs after packing
 * and before the installer is made, so the exe and the installer both get them.
 */
const fs = require('fs')
const path = require('path')

exports.default = async function afterPack(context) {
  const from = path.join(__dirname, '..', 'dist-desktop', 'bundle', 'server', 'node_modules')
  const to = path.join(context.appOutDir, 'resources', 'server', 'node_modules')
  if (!fs.existsSync(from)) throw new Error(`missing ${from} — run "pnpm desktop:pack" (it builds the bundle first)`)
  fs.rmSync(to, { recursive: true, force: true })
  await fs.promises.cp(from, to, { recursive: true, dereference: true })
  if (!fs.existsSync(path.join(to, 'next', 'package.json'))) throw new Error('node_modules copy is missing next')
  console.log(`  • afterPack: server node_modules copied into ${path.relative(process.cwd(), to)}`)
}
