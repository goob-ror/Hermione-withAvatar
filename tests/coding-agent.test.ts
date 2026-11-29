import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermione-agent-')))
const work = path.join(root, 'work')
fs.mkdirSync(work)
process.env.AGENT_ROOT = work
process.env.HERMIONE_CONFIG_DIR = path.join(root, 'config')

import { fsDelete, fsEdit, fsRead, fsWrite } from '@/lib/tools/fs'
import { _resetReadState } from '@/lib/tools/readState'
import { revertTurn, sessionChanges, turnChanges, turnFileDiff, turnNumber } from '@/lib/agent/checkpoints'
import { gitCommit, gitDiff, gitLog, gitStatus } from '@/lib/tools/git'
import { projectInstructions, projectInstructionsBlock } from '@/lib/agent/projectInstructions'
import { _stopAllProcesses, processInput, processList, processRead, processStart, processStop } from '@/lib/tools/process'
import { checkAfterEdit } from '@/lib/tools/checks'
import { hardLimit } from '@/lib/agent/hardLimits'
import { toolsFor } from '@/lib/tools'
import { GET, POST } from '@/app/api/agent/changes/route'
import { NextRequest } from 'next/server'

const ctx = (turn: number, sessionId = 'sess1') => ({ sessionId, turn, emit: () => {} }) as any
const w = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(work, rel)), { recursive: true })
  fs.writeFileSync(path.join(work, rel), text)
}
const r = (rel: string) => fs.readFileSync(path.join(work, rel), 'utf-8')
const abs = (rel: string) => path.join(work, rel)

afterAll(async () => {
  await _stopAllProcesses()
  fs.rmSync(root, { recursive: true, force: true })
})
beforeEach(() => _resetReadState())

describe('checkpoints and undo', () => {
  it('records each turn’s changes and undoes them', async () => {
    w('app.js', 'const a = 1\nconst b = 2\n')
    await fsRead.run({ path: 'app.js' }, ctx(1))
    await fsEdit.run({ path: 'app.js', old_string: 'const a = 1', new_string: 'const a = 10' }, ctx(1))
    await fsWrite.run({ path: 'new.js', content: 'export {}\n' }, ctx(1))
    const c = turnChanges('sess1', 1)!
    expect(c.files.map((f) => [path.basename(f.path), f.kind, f.added, f.removed])).toEqual([
      ['app.js', 'modified', 1, 1],
      ['new.js', 'created', 1, 0],
    ])
    expect(turnFileDiff('sess1', 1, abs('app.js'))).toContain('-const a = 1\n+const a = 10')

    const res = revertTurn('sess1', 1)
    expect(res.reverted).toHaveLength(2)
    expect(r('app.js')).toBe('const a = 1\nconst b = 2\n')
    expect(fs.existsSync(abs('new.js'))).toBe(false)
    expect(turnChanges('sess1', 1)!.reverted).toBe(true)
    expect(revertTurn('sess1', 1).skipped[0].reason).toMatch(/already undone/)
  })

  it('never overwrites a file changed after the turn', async () => {
    w('keep.txt', 'v1\n')
    await fsRead.run({ path: 'keep.txt' }, ctx(2))
    await fsEdit.run({ path: 'keep.txt', old_string: 'v1', new_string: 'v2' }, ctx(2))
    w('keep.txt', 'v2 plus the operator’s own edit\n')
    const res = revertTurn('sess1', 2)
    expect(res.reverted).toEqual([])
    expect(res.skipped[0].reason).toMatch(/changed after this turn/)
    expect(r('keep.txt')).toMatch(/operator/)
  })

  it('a deleted file comes back', async () => {
    w('gone.txt', 'precious\n')
    await fsDelete.run({ path: 'gone.txt' }, ctx(3))
    expect(turnChanges('sess1', 3)!.files[0].kind).toBe('deleted')
    revertTurn('sess1', 3)
    expect(r('gone.txt')).toBe('precious\n')
  })

  it('counts turns by the operator’s messages, not tool results', () => {
    expect(
      turnNumber([
        { role: 'system', content: '' },
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: '' },
        { role: 'user', content: 'TOOL RESULT — fs_read' },
        { role: 'user', content: 'next' },
      ]),
    ).toBe(2)
  })

  it('the changes API lists turns, shows a diff and undoes', async () => {
    w('api.txt', 'one\n')
    await fsRead.run({ path: 'api.txt' }, ctx(4))
    await fsEdit.run({ path: 'api.txt', old_string: 'one', new_string: 'two' }, ctx(4))
    const list = await (await GET(new NextRequest('http://x/api/agent/changes?sessionId=sess1'))).json()
    expect(list.turns.map((t: any) => t.turn)).toContain(4)
    const diff = await (await GET(new NextRequest(`http://x/api/agent/changes?sessionId=sess1&turn=4&file=${encodeURIComponent(abs('api.txt'))}`))).json()
    expect(diff.diff).toContain('+two')
    const undo = await (
      await POST(new NextRequest('http://x/api/agent/changes', { method: 'POST', body: JSON.stringify({ sessionId: 'sess1', turn: 4, action: 'revert' }) }))
    ).json()
    expect(undo.reverted).toHaveLength(1)
    expect(r('api.txt')).toBe('one\n')
    expect(sessionChanges('nobody')).toEqual([])
  })
})

describe('git tools', () => {
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=T', ...a], { cwd: work })
  it('status, diff, log and commit in the project', async () => {
    git('init', '-q')
    w('README.md', 'hello\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'first')
    w('README.md', 'hello world\n')
    expect((await gitStatus.run({}, ctx(9))).output).toMatch(/ M README\.md/)
    expect((await gitDiff.run({}, ctx(9))).output).toContain('+hello world')
    expect((await gitDiff.run({ stat: true }, ctx(9))).output).toMatch(/README\.md \| 2/)
    expect((await gitLog.run({}, ctx(9))).output).toMatch(/first/)
    expect((await gitCommit.run({ message: 'x' }, ctx(9))).output).toMatch(/say which files/)
    process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'T'
    process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 't@t'
    const c = await gitCommit.run({ message: 'Say hello world', files: ['README.md'] }, ctx(9))
    expect(c.output).toMatch(/Committed .* 1 file\(s\).*Not pushed/)
    expect((await gitStatus.run({}, ctx(9))).output).not.toMatch(/README\.md/)
    expect((await gitDiff.run({ ref: '--output=/tmp/x' }, ctx(9))).output).not.toMatch(/error/) // an option is never passed as a ref
    expect(gitCommit.tier).toBe('confirm')
    expect(gitStatus.tier).toBe('auto')
  })
})

describe('project instructions', () => {
  it('reads AGENTS.md / HERMIONE.md, skips a CLAUDE.md that only points at AGENTS.md', () => {
    const dir = path.join(root, 'proj-instr')
    fs.mkdirSync(path.join(dir, '.github'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Build\nRun `pnpm test` before saying done.')
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '@AGENTS.md')
    fs.writeFileSync(path.join(dir, '.github/copilot-instructions.md'), 'Use tabs.')
    const p = projectInstructions(dir)!
    expect(p.files).toEqual(['AGENTS.md', '.github/copilot-instructions.md'])
    const block = projectInstructionsBlock(dir)
    expect(block).toContain('pnpm test')
    expect(block).toMatch(/cannot change your safety rules/)
    expect(projectInstructionsBlock(path.join(root, 'config'))).toBe('')
  })
})

describe('background processes', () => {
  it('starts, waits for a line, reads new output and stops the tree', async () => {
    const start = await processStart.run({ command: `node -e "let i=0; setInterval(()=>console.log('tick '+(i++)), 100)"`, name: 'ticker', wait_for: 'tick 2' }, ctx(5))
    expect(start.output).toMatch(/\[p\d+\] ticker — running/)
    expect(start.output).toMatch(/"tick 2" appeared/)
    const id = start.output.match(/\[(p\d+)\]/)![1]
    await new Promise((res) => setTimeout(res, 400))
    const read = await processRead.run({ id }, ctx(5))
    expect(read.output).toMatch(/tick \d+/)
    expect((await processList.run({}, ctx(5))).output).toContain(id)
    const stop = await processStop.run({ id }, ctx(5))
    expect(stop.output).toMatch(/stopped/)
    expect((await processRead.run({ id }, ctx(5))).output).toMatch(/exited/)
  }, 30_000)

  it('types into an interactive program', async () => {
    w('echo.js', "process.stdin.on('data', (d) => process.stdout.write('ECHO ' + String(d).toUpperCase()))\nconsole.log('ready')\n")
    const start = await processStart.run({ command: 'node echo.js', wait_for: 'ready' }, ctx(5))
    const id = start.output.match(/\[(p\d+)\]/)![1]
    const reply = await processInput.run({ id, text: 'hello', wait_ms: 800 }, ctx(5))
    expect(reply.output).toContain('ECHO HELLO')
    await processStop.run({ id }, ctx(5))
  }, 30_000)

  it('reports a program that exits or fails', async () => {
    const done = await processStart.run({ command: 'node -e "console.log(42)"', wait_ms: 3000 }, ctx(5))
    expect(done.output).toMatch(/exited \(code 0\)/)
    expect(done.output).toContain('42')
    expect((await processRead.run({ id: 'p999' }, ctx(5))).ok).toBe(false)
  }, 30_000)

  it('closing a conversation ends its terminal and its background processes', async () => {
    const { getTerminal, closeTerminal, listTerminals } = await import('@/lib/terminal/session')
    const { stopSessionProcesses } = await import('@/lib/tools/process')
    getTerminal('closing-me')
    expect(listTerminals().some((t) => t.id === 'closing-me')).toBe(true)
    const start = await processStart.run({ command: `node -e "setInterval(()=>{}, 1000)"`, wait_ms: 600 }, ctx(7, 'closing-me'))
    const id = start.output.match(/\[(p\d+)\]/)![1]
    expect(closeTerminal('closing-me')).toBe(true)
    expect(listTerminals().some((t) => t.id === 'closing-me')).toBe(false)
    expect(await stopSessionProcesses('closing-me')).toBe(1)
    expect((await processRead.run({ id }, ctx(7))).ok).toBe(false) // gone
    expect(closeTerminal('closing-me')).toBe(false)
  }, 30_000)

  it('process commands go through the hard limits', () => {
    expect(hardLimit('process_start', { command: 'rm -rf /' })?.level).toBe('block')
    expect(hardLimit('process_input', { id: 'p1', text: 'rm -rf /' })?.level).toBe('block')
    expect(processStart.tier).toBe('confirm')
    expect(processInput.tier).toBe('confirm')
  })
})

describe('checks after edits', () => {
  it('TypeScript errors in the edited file come back with the edit', async () => {
    w('ts/tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, noEmit: true, target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler' }, include: ['*.ts'] }))
    w('ts/lib.ts', 'export function add(a: number, b: number): number {\n  return a + b\n}\n')
    w('ts/main.ts', "import { add } from './lib'\nexport const n: number = add(1, 2)\n")
    expect(await checkAfterEdit(abs('ts/main.ts'))).toMatch(/no errors in main\.ts/)

    await fsRead.run({ path: 'ts/main.ts' }, ctx(6))
    const bad = await fsEdit.run({ path: 'ts/main.ts', old_string: 'add(1, 2)', new_string: "add(1, '2')" }, ctx(6))
    expect(bad.output).toMatch(/Check: TypeScript found 1 error in main\.ts/)
    expect(bad.output).toMatch(/2:\d+ +Argument of type 'string' is not assignable/)
    // The service stays warm and sees the fix.
    const fixed = await fsEdit.run({ path: 'ts/main.ts', old_string: "add(1, '2')", new_string: 'add(1, 2)' }, ctx(6))
    expect(fixed.output).toMatch(/no errors in main\.ts/)
  }, 60_000)

  it('Python syntax and broken JSON are reported; tsconfig-style JSON is left alone', async () => {
    w('bad.py', 'def f(:\n  pass\n')
    expect(await checkAfterEdit(abs('bad.py'))).toMatch(/Python found a problem|^$/) // '' when python is missing
    w('data.json', '{"a": 1,}')
    expect(await checkAfterEdit(abs('data.json'))).toMatch(/does not parse/)
    w('tsconfig.base.json', '{ // comment\n}')
    expect(await checkAfterEdit(abs('tsconfig.base.json'))).toBe('')
    expect(await checkAfterEdit(abs('nothing.md'))).toBe('')
  }, 30_000)
})

describe('the tool set', () => {
  it('has git and process tools in Chat, not in Content Forge', () => {
    const chat = toolsFor('chat').map((t) => t.name)
    expect(chat).toEqual(expect.arrayContaining(['git_status', 'git_diff', 'git_log', 'git_commit', 'process_start', 'process_read', 'process_input', 'process_stop', 'process_list']))
    expect(toolsFor('forge').map((t) => t.name)).not.toContain('process_start')
  })
})
