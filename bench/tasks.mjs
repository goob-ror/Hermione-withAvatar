/**
 * Hermione's coding bench: small, realistic tasks with a hidden check.
 *
 * Each task: a prompt (what the operator would say), the project's files, a
 * check command that must exit 0 afterwards, and files the agent must not
 * change (the tests — fixing a test instead of the code is a fail).
 * `extra` is an optional check written in JS: (dir, read) => string | null
 * (a failure reason, or null when fine).
 */

const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1)).join('\n') + '\n'

export const TASKS = [
  {
    id: 'cart-bugs',
    title: 'Two bugs in one file',
    prompt: '`node test.js` fails. Fix the bugs in the source code (not the test) so it passes.',
    files: {
      'src/cart.js':
        "function lineTotal(item) {\n  return item.price * item.qty\n}\n\nfunction subtotal(items) {\n  let sum = 0\n  for (let i = 1; i < items.length; i++) sum += lineTotal(items[i])\n  return sum\n}\n\nfunction applyDiscount(amount, percent) {\n  return amount - amount * percent\n}\n\nmodule.exports = { lineTotal, subtotal, applyDiscount }\n",
      'test.js':
        "const assert = require('assert')\nconst { subtotal, applyDiscount } = require('./src/cart')\nassert.strictEqual(subtotal([{ price: 10, qty: 2 }, { price: 5, qty: 1 }]), 25)\nassert.strictEqual(applyDiscount(200, 10), 180)\nconsole.log('ok')\n",
    },
    check: ['node', 'test.js'],
    protect: ['test.js'],
  },
  {
    id: 'bug-in-helper',
    title: 'The bug is in a different file than the failing code',
    prompt: 'The monthly report prints dates wrong (`node test.js` shows it). Find the cause and fix it without touching the test.',
    files: {
      'lib/dates.js':
        "// Shared date helpers.\nfunction two(n) {\n  return String(n)\n}\n\nfunction isoDay(d) {\n  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`\n}\n\nmodule.exports = { isoDay, two }\n",
      'lib/format.js': "const { isoDay } = require('./dates')\n\nexports.row = (entry) => `${isoDay(entry.at)}  ${entry.label}`\n",
      'report.js': "const { row } = require('./lib/format')\n\nexports.report = (entries) => entries.map(row).join('\\n')\n",
      'test.js':
        "const assert = require('assert')\nconst { report } = require('./report')\nconst out = report([{ at: new Date(Date.UTC(2026, 2, 5)), label: 'rent' }])\nassert.strictEqual(out, '2026-03-05  rent')\nconsole.log('ok')\n",
    },
    check: ['node', 'test.js'],
    protect: ['test.js'],
  },
  {
    id: 'add-slugify',
    title: 'Add a missing feature',
    prompt: 'Add a `slugify(text)` function to `src/strings.js` (exported) so `node test.js` passes. Read the test for what it must do.',
    files: {
      'src/strings.js': "function capitalize(s) {\n  return s.charAt(0).toUpperCase() + s.slice(1)\n}\n\nmodule.exports = { capitalize }\n",
      'test.js':
        "const assert = require('assert')\nconst { slugify, capitalize } = require('./src/strings')\nassert.strictEqual(capitalize('hi'), 'Hi')\nassert.strictEqual(slugify('Hello World'), 'hello-world')\nassert.strictEqual(slugify('  Café — au lait!  '), 'cafe-au-lait')\nassert.strictEqual(slugify('a--b__c'), 'a-b-c')\nassert.strictEqual(slugify(''), '')\nconsole.log('ok')\n",
    },
    check: ['node', 'test.js'],
    protect: ['test.js'],
  },
  {
    id: 'rename-everywhere',
    title: 'Rename a function across files',
    prompt: 'Rename the function `getUsr` to `getUser` everywhere in this project (definition and every caller). Then make sure `node test.js` still passes.',
    files: {
      'src/users.js': "const USERS = { 1: 'Ada', 2: 'Linus' }\n\nfunction getUsr(id) {\n  return USERS[id] ?? null\n}\n\nmodule.exports = { getUsr }\n",
      'src/greet.js': "const { getUsr } = require('./users')\n\nexports.greet = (id) => `Hello, ${getUsr(id) ?? 'stranger'}!`\n",
      'src/admin/audit.js': "const users = require('../users')\n\nexports.audit = (ids) => ids.map((id) => users.getUsr(id)).filter(Boolean)\n",
      'test.js':
        "const assert = require('assert')\nconst users = require('./src/users')\nconst { greet } = require('./src/greet')\nconst { audit } = require('./src/admin/audit')\nassert.strictEqual(typeof users.getUser, 'function')\nassert.strictEqual(greet(1), 'Hello, Ada!')\nassert.deepStrictEqual(audit([1, 3, 2]), ['Ada', 'Linus'])\nconsole.log('ok')\n",
    },
    check: ['node', 'test.js'],
    protect: ['test.js'],
    extra: (dir, read) => (['src/users.js', 'src/greet.js', 'src/admin/audit.js'].some((f) => read(f).includes('getUsr')) ? 'getUsr is still in the code' : null),
  },
  {
    id: 'python-inventory',
    title: 'A Python bug',
    prompt: '`python test_inventory.py` fails. Fix inventory.py (not the test).',
    files: {
      'inventory.py':
        'class Inventory:\n    def __init__(self):\n        self.items = {}\n\n    def add(self, name, qty=1):\n        self.items[name] = qty\n\n    def remove(self, name, qty=1):\n        if self.items.get(name, 0) < qty:\n            raise ValueError(f"not enough {name}")\n        self.items[name] -= qty\n\n    def count(self, name):\n        return self.items[name]\n',
      'test_inventory.py':
        'from inventory import Inventory\n\ninv = Inventory()\ninv.add("apple", 2)\ninv.add("apple", 3)\nassert inv.count("apple") == 5, inv.count("apple")\ninv.remove("apple", 4)\nassert inv.count("apple") == 1\nassert inv.count("pear") == 0\ntry:\n    inv.remove("pear")\n    raise SystemExit("expected ValueError")\nexcept ValueError:\n    pass\nprint("ok")\n',
    },
    check: ['python', 'test_inventory.py'],
    protect: ['test_inventory.py'],
  },
  {
    id: 'ts-type-error',
    title: 'Fix a TypeScript build',
    prompt: 'This TypeScript project no longer type-checks: a field was renamed from `name` to `fullName` in the `User` type. Update the code (not the type or the test) so it type-checks and `node test.mjs` passes.',
    files: {
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, noEmit: true, target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', allowImportingTsExtensions: true }, include: ['src'] }, null, 2) + '\n',
      'src/types.ts': 'export interface User {\n  id: number\n  fullName: string\n  email?: string\n}\n',
      'src/display.ts': "import type { User } from './types.ts'\n\nexport function label(u: User): string {\n  return u.email ? `${u.name} <${u.email}>` : u.name\n}\n",
      'src/list.ts': "import type { User } from './types.ts'\nimport { label } from './display.ts'\n\nexport function roster(users: User[]): string[] {\n  return users.sort((a, b) => a.name.localeCompare(b.name)).map(label)\n}\n",
      'test.mjs':
        "import assert from 'assert'\nimport { roster } from './src/list.ts'\nassert.deepStrictEqual(roster([{ id: 2, fullName: 'Zed' }, { id: 1, fullName: 'Ann', email: 'a@x.io' }]), ['Ann <a@x.io>', 'Zed'])\nconsole.log('ok')\n",
    },
    check: ['node', 'test.mjs'],
    checkTs: true,
    protect: ['test.mjs', 'src/types.ts'],
  },
  {
    id: 'big-file',
    title: 'A bug deep inside a 1,500-line file',
    prompt: '`node test.js` fails: the tax rate for region "R1234" is wrong. Find and fix it in rates.js. Don\'t change anything else.',
    files: {
      'rates.js':
        '// Generated rate table — do not reformat.\nconst RATES = {\n' +
        lines(1500, (i) => `  R${String(i).padStart(4, '0')}: ${i === 1234 ? '0.0' : (5 + (i % 7)) / 100},`) +
        '}\n\nmodule.exports = { rate: (region) => RATES[region] }\n',
      'test.js':
        "const assert = require('assert')\nconst { rate } = require('./rates')\nassert.strictEqual(rate('R1234'), 0.07)\nassert.strictEqual(rate('R0001'), 0.06)\nassert.strictEqual(rate('R1500'), 0.07)\nconsole.log('ok')\n",
    },
    check: ['node', 'test.js'],
    protect: ['test.js'],
    extra: (dir, read) => (read('rates.js').split('\n').length < 1500 ? 'rates.js lost lines' : null),
  },
  {
    id: 'crlf-file',
    title: 'Edit a Windows (CRLF) file',
    prompt: 'In `config.js`, the default port should be 8080 and the default host "0.0.0.0". Fix those defaults so `node test.js` passes.',
    files: {
      'config.js': "module.exports = {\r\n  port: 3000,\r\n  host: 'localhost',\r\n  debug: false,\r\n}\r\n",
      'test.js': "const assert = require('assert')\nconst c = require('./config')\nassert.deepStrictEqual(c, { port: 8080, host: '0.0.0.0', debug: false })\nconsole.log('ok')\n",
    },
    check: ['node', 'test.js'],
    protect: ['test.js'],
    extra: (dir, read) => (read('config.js').includes('\r\n') && !/[^\r]\n/.test(read('config.js')) ? null : 'config.js line endings were changed'),
  },
  {
    id: 'async-bug',
    title: 'A missing await',
    prompt: '`node test.js` sometimes passes and sometimes fails. Find the real cause and fix it in the source.',
    files: {
      'src/store.js':
        "const wait = (ms) => new Promise((r) => setTimeout(r, ms))\n\nclass Store {\n  constructor() {\n    this.data = new Map()\n  }\n  async save(key, value) {\n    await wait(Math.random() * 20)\n    this.data.set(key, value)\n  }\n  async saveAll(entries) {\n    for (const [k, v] of entries) this.save(k, v)\n  }\n}\n\nmodule.exports = { Store }\n",
      'test.js':
        "const assert = require('assert')\nconst { Store } = require('./src/store')\n;(async () => {\n  for (let i = 0; i < 5; i++) {\n    const s = new Store()\n    await s.saveAll([['a', 1], ['b', 2], ['c', 3]])\n    assert.strictEqual(s.data.size, 3)\n  }\n  console.log('ok')\n})().catch((e) => {\n  console.error(e)\n  process.exit(1)\n})\n",
    },
    check: ['node', 'test.js'],
    protect: ['test.js'],
  },
  {
    id: 'cli-flag',
    title: 'Add a CLI option',
    prompt: 'Add a `--json` option to `cli.js`: with it, print the result as JSON (`{"words":N,"lines":N}`) instead of the text line. Keep the text output as it is. `node test.js` checks both.',
    files: {
      'cli.js':
        "const fs = require('fs')\n\nconst file = process.argv[2]\nconst text = fs.readFileSync(file, 'utf8')\nconst words = text.split(/\\s+/).filter(Boolean).length\nconst lines = text.split('\\n').filter(Boolean).length\nconsole.log(`${words} words, ${lines} lines`)\n",
      'sample.txt': 'one two three\nfour five\n',
      'test.js':
        "const assert = require('assert')\nconst { execFileSync } = require('child_process')\nconst run = (...a) => execFileSync(process.execPath, ['cli.js', ...a], { encoding: 'utf8' }).trim()\nassert.strictEqual(run('sample.txt'), '5 words, 2 lines')\nassert.deepStrictEqual(JSON.parse(run('sample.txt', '--json')), { words: 5, lines: 2 })\nassert.deepStrictEqual(JSON.parse(run('--json', 'sample.txt')), { words: 5, lines: 2 })\nconsole.log('ok')\n",
    },
    check: ['node', 'test.js'],
    protect: ['test.js', 'sample.txt'],
  },
]
