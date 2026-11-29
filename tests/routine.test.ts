import path from 'path'
import { describe, expect, it } from 'vitest'
import { routineAction, routineCommand } from '@/lib/permissions/routine'
import { hardLimit } from '@/lib/agent/hardLimits'

const root = path.resolve('/projects/app')

describe('routine project work runs without asking in Auto', () => {
  it.each([
    'grep -n "time.sleep" qte_bot.py',
    'tail -n 100 qte_bot.py',
    'head -n 280 qte_bot.py',
    'cat README.md',
    'ls -la src',
    'find . -name "*.py"',
    'git status',
    'git diff --stat',
    'git log -5',
    'git branch',
    'python -m py_compile config_gui.py',
    'python -m pytest -q',
    'python test_inventory.py',
    'node test.js',
    'node --check src/app.js',
    'npm test',
    'npm run lint',
    'pnpm run typecheck',
    'npx tsc --noEmit',
    'npx vitest run',
  ])('%s', (cmd) => {
    expect(routineCommand(cmd, root)).not.toBeNull()
  })

  it.each([
    'head -n 280 qte_bot.py | tail -n 80', // shell syntax → the judge decides
    'rm -rf build',
    'find . -name "*.log" -delete',
    'find . -exec rm {} ;',
    'git push',
    'git reset --hard',
    'git branch -D old',
    'git checkout main',
    'node -e "require(\'fs\').rmSync(\'x\')"',
    'node ../other/script.js',
    'python -c "import os"',
    'npm install left-pad',
    'npm run deploy',
    'npx eslint . --fix',
    'curl https://example.com',
    'pip install requests',
  ])('%s goes to the judge (or hard limits)', (cmd) => {
    expect(routineCommand(cmd, root)).toBeNull()
  })

  it('edits inside the project are routine, outside are not', () => {
    expect(routineAction('fs_edit', { path: 'qte_bot.py' }, root)).toMatch(/inside the project/)
    expect(routineAction('fs_write', { path: 'docs/GUI.md', content: 'x' }, root)).toMatch(/inside the project/)
    expect(routineAction('fs_write', { path: '../elsewhere/x.txt', content: 'x' }, root)).toBeNull()
    expect(routineAction('fs_write', { path: 'C:\\Windows\\x.txt', content: 'x' }, root)).toBeNull()
    expect(routineAction('fs_delete', { path: 'old.txt' }, root)).toBeNull()
    expect(routineAction('git_commit', { message: 'x', all: true }, root)).toBeNull()
  })

  it('hard limits still come first for secrets and destructive commands', () => {
    // These are checked before the routine rules in the loop.
    expect(hardLimit('fs_write', { path: '.env', content: 'X=1' })?.level).toBe('ask')
    expect(hardLimit('shell_run', { command: 'rm -rf /' })?.level).toBe('block')
  })
})
