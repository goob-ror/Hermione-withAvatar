import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermione-coding-')))
process.env.AGENT_ROOT = root
process.env.HERMIONE_CONFIG_DIR = path.join(root, '.config')

import { applyEdit, fsEdit, fsRead, fsWrite, READ_PAGE_CHARS } from '@/lib/tools/fs'
import { fsGlob, fsGrep, globToRegExp } from '@/lib/tools/code'
import { _resetReadState } from '@/lib/tools/readState'
import { resolveCommand, shellRun } from '@/lib/tools/shell'
import { compactHistory } from '@/lib/agent/history'
import { describeTool } from '@/lib/agent/stepText'
import { toolsFor } from '@/lib/tools'
import type { ChatMessage } from '@/lib/agent/types'

const ctx = (sessionId = 's1') => ({ sessionId, emit: () => {} }) as any
const w = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  fs.writeFileSync(path.join(root, rel), text)
}
const r = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf-8')
const bigFile = Array.from({ length: 1500 }, (_, i) => `const line${i + 1} = '${'x'.repeat(30)}'`).join('\n') + '\n'

afterAll(() => fs.rmSync(root, { recursive: true, force: true }))
beforeEach(() => _resetReadState())

describe('fs_read', () => {
  it('numbers lines and pages long files, saying where to continue', async () => {
    w('big.ts', bigFile)
    const p1 = await fsRead.run({ path: 'big.ts' }, ctx())
    expect(p1.output.length).toBeLessThan(12_000) // never hits the loop's output cap
    expect(p1.output).toMatch(/^# big\.ts \(1500 lines/)
    expect(p1.output).toContain("     1\tconst line1 = '")
    const next = Number(p1.output.match(/Continue with offset=(\d+)/)?.[1])
    expect(next).toBeGreaterThan(100)
    const p2 = await fsRead.run({ path: 'big.ts', offset: next }, ctx())
    expect(p2.output).toContain(`${String(next).padStart(6)}\tconst line${next} =`)
  })

  it('shows CRLF files without \\r and says when a page reaches the end', async () => {
    w('crlf.txt', 'a\r\nb\r\nc\r\n')
    const out = (await fsRead.run({ path: 'crlf.txt', offset: 2 }, ctx())).output
    expect(out).toContain('     2\tb\n     3\tc')
    expect(out).not.toContain('\r')
    expect(out).toMatch(/end of file/)
  })

  it('cuts one very long line instead of blowing the page', async () => {
    w('min.js', 'x'.repeat(50_000))
    const out = (await fsRead.run({ path: 'min.js' }, ctx())).output
    expect(out.length).toBeLessThan(READ_PAGE_CHARS)
    expect(out).toMatch(/line cut: 50000 chars/)
  })
})

describe('fs_edit', () => {
  it('needs the file read first', async () => {
    w('a.ts', 'export const a = 1\n')
    const res = await fsEdit.run({ path: 'a.ts', old_string: 'a = 1', new_string: 'a = 2' }, ctx())
    expect(res.ok).toBe(false)
    expect(res.output).toMatch(/read it with fs_read first/)
    expect(r('a.ts')).toBe('export const a = 1\n')
  })

  it('replaces exactly once and shows the numbered lines around the change', async () => {
    w('a.ts', 'one\ntwo\nthree\nfour\n')
    await fsRead.run({ path: 'a.ts' }, ctx())
    const res = await fsEdit.run({ path: 'a.ts', old_string: 'two', new_string: 'TWO\nTWO-B' }, ctx())
    expect(res.ok).toBe(true)
    expect(r('a.ts')).toBe('one\nTWO\nTWO-B\nthree\nfour\n')
    expect(res.output).toContain('     2\tTWO\n     3\tTWO-B')
    // A second edit in a row works without re-reading (its own write is known).
    expect((await fsEdit.run({ path: 'a.ts', old_string: 'four', new_string: '4' }, ctx())).ok).toBe(true)
  })

  it('refuses an ambiguous match unless replace_all', async () => {
    w('dup.ts', 'x = 1\nx = 1\n')
    await fsRead.run({ path: 'dup.ts' }, ctx())
    const res = await fsEdit.run({ path: 'dup.ts', old_string: 'x = 1', new_string: 'x = 2' }, ctx())
    expect(res.output).toMatch(/matches 2 places/)
    const all = await fsEdit.run({ path: 'dup.ts', old_string: 'x = 1', new_string: 'x = 2', replace_all: true }, ctx())
    expect(all.output).toMatch(/2 replacements/)
    expect(r('dup.ts')).toBe('x = 2\nx = 2\n')
  })

  it('refuses when the file changed on disk since it was read', async () => {
    w('c.ts', 'let v = 1\n')
    await fsRead.run({ path: 'c.ts' }, ctx())
    const later = new Date(Date.now() + 5000)
    w('c.ts', 'let v = 1 // edited by the operator\n')
    fs.utimesSync(path.join(root, 'c.ts'), later, later)
    const res = await fsEdit.run({ path: 'c.ts', old_string: 'v = 1', new_string: 'v = 3' }, ctx())
    expect(res.output).toMatch(/changed on disk/)
  })

  it('a read in another conversation does not count', async () => {
    w('d.ts', 'q\n')
    await fsRead.run({ path: 'd.ts' }, ctx('other'))
    expect((await fsEdit.run({ path: 'd.ts', old_string: 'q', new_string: 'r' }, ctx('s1'))).ok).toBe(false)
  })

  it('keeps CRLF line endings when the snippet uses LF', () => {
    const res = applyEdit('a\r\nb\r\nc\r\n', 'a\nb', 'a\nB')
    expect(res).toEqual({ ok: true, content: 'a\r\nB\r\nc\r\n', count: 1 })
  })

  it('explains a miss', () => {
    expect(applyEdit('abc', 'zzz', 'y')).toMatchObject({ ok: false, reason: expect.stringMatching(/not found/) })
    expect(applyEdit('abc', '', 'y')).toMatchObject({ ok: false })
  })

  it('previews the change as a diff for the approval card and the judge', () => {
    w('p.ts', 'alpha\nbeta\ngamma\n')
    const diff = fsEdit.preview!({ path: 'p.ts', old_string: 'beta', new_string: 'BETA' })!
    expect(diff).toContain('-beta')
    expect(diff).toContain('+BETA')
    expect(diff).toMatch(/@@ -1,3 \+1,3 @@/)
    expect(fsEdit.preview!({ path: 'p.ts', old_string: 'nope', new_string: 'x' })).toBeUndefined()
  })
})

describe('fs_write', () => {
  it('creates new files freely', async () => {
    const res = await fsWrite.run({ path: 'new/dir/file.ts', content: 'hi\n' }, ctx())
    expect(res.output).toMatch(/created/)
    expect(r('new/dir/file.ts')).toBe('hi\n')
    expect(fsWrite.preview!({ path: 'new/other.ts', content: 'x\n' })).toMatch(/^\(new file\)[\s\S]*\+x/)
  })

  it('will not overwrite a file it has only partly read (the data-loss bug)', async () => {
    w('big.ts', bigFile)
    await fsRead.run({ path: 'big.ts' }, ctx()) // first page only
    const res = await fsWrite.run({ path: 'big.ts', content: 'oops\n' }, ctx())
    expect(res.ok).toBe(false)
    expect(res.output).toMatch(/only read lines 1–\d+ of 1500/)
    expect(r('big.ts')).toBe(bigFile)
  })

  it('overwrites once every page was read', async () => {
    w('big.ts', bigFile)
    let offset = 1
    for (;;) {
      const out = (await fsRead.run({ path: 'big.ts', offset }, ctx())).output
      const m = out.match(/Continue with offset=(\d+)/)
      if (!m) break
      offset = Number(m[1])
    }
    expect((await fsWrite.run({ path: 'big.ts', content: 'rewritten\n' }, ctx())).output).toMatch(/replaced/)
  })

  it('refuses to overwrite a file never read', async () => {
    w('e.ts', 'keep me\n')
    expect((await fsWrite.run({ path: 'e.ts', content: 'x' }, ctx())).ok).toBe(false)
    expect(r('e.ts')).toBe('keep me\n')
  })
})

describe('code search', () => {
  beforeEach(() => {
    fs.rmSync(path.join(root, 'proj'), { recursive: true, force: true })
    w('proj/src/user.ts', 'export function loadUser(id: string) {\n  return db.get(id)\n}\n')
    w('proj/src/app.tsx', "import { loadUser } from './user'\nconst u = loadUser('1')\n")
    w('proj/README.md', 'Call loadUser to get a user.\n')
    w('proj/node_modules/lib/index.js', 'function loadUser() {}\n')
    w('proj/.next/cache.js', 'loadUser\n')
    fs.writeFileSync(path.join(root, 'proj/src/logo.png'), Buffer.from([0x89, 0x50, 0, 0, 0x6c, 0x6f, 0x61, 0x64]))
  })

  it('globs match like the usual shells', () => {
    expect(globToRegExp('*.ts').test('a/b/c.ts')).toBe(true)
    expect(globToRegExp('src/*.ts').test('src/a.ts')).toBe(true)
    expect(globToRegExp('src/*.ts').test('src/x/a.ts')).toBe(false)
    expect(globToRegExp('src/**/*.ts').test('src/a.ts')).toBe(true)
    expect(globToRegExp('src/**/*.ts').test('src/x/y/a.ts')).toBe(true)
    expect(globToRegExp('*.{ts,tsx}').test('app/page.tsx')).toBe(true)
    expect(globToRegExp('file?.md').test('file1.md')).toBe(true)
  })

  it('fs_glob finds files and skips node_modules and dot-folders', async () => {
    const out = (await fsGlob.run({ pattern: '**/*.{ts,tsx,js}', path: 'proj' }, ctx())).output
    expect(out).toMatch(/2 files/)
    expect(out).toContain('src/user.ts')
    expect(out).not.toContain('node_modules')
    expect(out).not.toContain('.next')
  })

  it('fs_grep shows numbered matching lines, filtered by glob', async () => {
    const out = (await fsGrep.run({ pattern: 'loadUser\\(', path: 'proj', glob: '*.{ts,tsx}' }, ctx())).output
    expect(out).toMatch(/2 matching lines in 2 files/)
    expect(out).toContain('src/user.ts\n     1:\texport function loadUser(id: string) {')
    expect(out).toContain("     2:\tconst u = loadUser('1')")
    expect(out).not.toContain('README')
    expect(out).not.toContain('node_modules')
  })

  it('fs_grep: files / count modes, context, ignore_case, bad regex, no match', async () => {
    expect((await fsGrep.run({ pattern: 'loaduser', path: 'proj', output: 'files', ignore_case: true }, ctx())).output.split('\n').slice(1)).toEqual(['README.md', 'src/app.tsx', 'src/user.ts'])
    expect((await fsGrep.run({ pattern: 'loadUser', path: 'proj', output: 'count' }, ctx())).output).toContain('src/app.tsx: 2')
    const withCtx = (await fsGrep.run({ pattern: 'db\\.get', path: 'proj', context: 1 }, ctx())).output
    expect(withCtx).toContain('     1 \texport function')
    expect(withCtx).toContain('     2:\t  return db.get(id)')
    expect((await fsGrep.run({ pattern: '(', path: 'proj' }, ctx())).output).toMatch(/invalid regular expression/)
    expect((await fsGrep.run({ pattern: 'nothingHere', path: 'proj' }, ctx())).output).toMatch(/No matches/)
  })
})

describe('long runs', () => {
  it('keeps only the newest tool output in full, so 50 rounds fit the context', () => {
    const msgs: ChatMessage[] = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'fix the bug' }]
    for (let i = 0; i < 40; i++) {
      msgs.push({ role: 'assistant', content: '', tool_calls: [{ id: `c${i}`, function: { name: 'fs_read', arguments: {} } }] } as any)
      msgs.push({ role: 'tool', content: `${i}:` + 'y'.repeat(9000), tool_name: 'fs_read', tool_call_id: `c${i}` } as any)
    }
    const out = compactHistory(msgs)
    const tools = out.filter((m) => m.role === 'tool')
    expect(tools).toHaveLength(40) // pairs stay intact
    expect(tools[tools.length - 1].content.length).toBe(9003)
    expect(tools[0].content).toMatch(/older step — run the tool again/)
    const total = out.reduce((n, m) => n + m.content.length, 0)
    expect(total).toBeLessThan(140_000)
  })
})

describe('the tool set', () => {
  it('has the coding tools, search tools in Forge too, and labels for them', () => {
    const chat = toolsFor('chat').map((t) => t.name)
    expect(chat).toEqual(expect.arrayContaining(['fs_edit', 'fs_grep', 'fs_glob', 'fs_read', 'fs_write']))
    expect(toolsFor('forge').map((t) => t.name)).toEqual(expect.arrayContaining(['fs_grep', 'fs_glob']))
    expect(describeTool('fs_edit', { path: 'lib/a.ts' }, false)).toMatch(/^Editing/)
    expect(describeTool('fs_grep', { pattern: 'loadUser' }, true)).toBe('Searched the code for “loadUser”')
  })
})

describe('shell_run on Windows', () => {
  // Needs Windows' Node layout (npm-cli.js right next to node.exe); Linux/macOS keep it in lib/.
  it.skipIf(process.platform !== 'win32')('runs npm / npx through Node, never a .cmd shim', () => {
    const r1 = resolveCommand('npm', ['test'], 'win32')
    if ('error' in r1) throw new Error(r1.error)
    expect(r1.file).toBe(process.execPath)
    expect(r1.args[0]).toMatch(/npm-cli\.js$/)
    expect(r1.args.slice(1)).toEqual(['test'])
  })

  it('leaves commands alone on Linux / macOS', () => {
    expect(resolveCommand('git', ['status'], 'linux')).toEqual({ file: 'git', args: ['status'] })
    expect(resolveCommand('npm', ['test'], 'darwin')).toEqual({ file: 'npm', args: ['test'] })
  })

  it.skipIf(process.platform !== 'win32')('grep, ls and npm actually start', async () => {
    w('s.txt', 'hello world\n')
    for (const command of ['grep hello s.txt', 'ls', 'npm --version', 'find . -name s.txt']) {
      const res = await shellRun.run({ command }, ctx())
      expect(res.ok, `${command}: ${res.output}`).toBe(true)
    }
    expect((await shellRun.run({ command: 'grep hello s.txt' }, ctx())).output).toContain('hello world')
    expect((await shellRun.run({ command: 'find . -name s.txt' }, ctx())).output).toContain('./s.txt')
  }, 60_000)
})
