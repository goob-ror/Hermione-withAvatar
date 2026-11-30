import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { editorNote, EditorContextSchema, MAX_SELECTION_CHARS } from '@/lib/editor/context'

// Own project folder and config dir: never touch the real ones.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermione-editor-'))
process.env.AGENT_ROOT = root
process.env.HERMIONE_CONFIG_DIR = path.join(root, '.config')

let files: typeof import('@/lib/editor/files')
beforeAll(async () => {
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true })
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 1\n')
  fs.writeFileSync(path.join(root, 'README.md'), '# hi\n')
  fs.writeFileSync(path.join(root, 'logo.bin'), Buffer.from([0, 1, 2, 0, 3]))
  files = await import('@/lib/editor/files')
})
afterAll(() => {
  delete process.env.AGENT_ROOT
  fs.rmSync(root, { recursive: true, force: true })
})

describe('editor files', () => {
  it('lists one folder: folders first, dependency/build folders hidden', () => {
    const names = files.listDir('.').map((e) => `${e.dir ? 'd' : 'f'}:${e.name}`)
    expect(names).toEqual(['d:src', 'f:logo.bin', 'f:README.md'])
    expect(files.listDir('src')[0]).toMatchObject({ name: 'a.ts', path: 'src/a.ts', dir: false })
  })

  it('reads text, refuses binary files and paths outside the project', () => {
    expect(files.readText('src/a.ts')).toMatchObject({ path: 'src/a.ts', content: 'export const a = 1\n' })
    expect(() => files.readText('logo.bin')).toThrow(/binary/)
    expect(() => files.readText('../outside.txt')).toThrow(/escapes/)
    expect(() => files.listDir('..')).toThrow(/escapes/)
  })

  it('saves with history, refuses to overwrite a file changed on disk, and undoes a save', () => {
    const opened = files.readText('src/a.ts')
    const saved = files.saveText('src/a.ts', 'export const a = 2\n', { baseMtime: opened.mtime })
    expect(saved.versions).toBe(1)
    expect(fs.readFileSync(path.join(root, 'src', 'a.ts'), 'utf8')).toBe('export const a = 2\n')

    // Changed on disk since "opened" (e.g. Hermione edited it): plain save refuses.
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 3 // hers\n')
    const later = new Date(Date.now() + 5000)
    fs.utimesSync(path.join(root, 'src', 'a.ts'), later, later)
    expect(() => files.saveText('src/a.ts', 'mine\n', { baseMtime: saved.mtime })).toThrow(/changed on disk/)
    expect(fs.readFileSync(path.join(root, 'src', 'a.ts'), 'utf8')).toContain('hers')

    // Undo puts back the version from before the last save.
    const undone = files.undoLastSave('src/a.ts')
    expect(undone.content).toBe('export const a = 1\n')
    expect(() => files.undoLastSave('src/a.ts')).toThrow(/no earlier saved version/)
  })

  it('reports changes made outside the editor', () => {
    const m = files.statFiles(['src/a.ts', 'missing.ts'])
    expect(typeof m['src/a.ts']).toBe('number')
    expect(m['missing.ts']).toBeNull()
  })

  it('knows common languages', () => {
    expect(files.languageOf('x.tsx')).toBe('typescript')
    expect(files.languageOf('x.py')).toBe('python')
    expect(files.languageOf('x.luau')).toBe('lua')
    expect(files.languageOf('Dockerfile')).toBe('dockerfile')
    expect(files.languageOf('x.unknown')).toBe('plaintext')
  })
})

describe('what the chat learns from the editor', () => {
  it('names the file, cursor and unsaved state, with the selection in a code block', () => {
    const c = EditorContextSchema.parse({ path: 'src/a.ts', language: 'typescript', line: 3, column: 2, selection: 'const a = 1', dirty: true })
    const note = editorNote(c)
    expect(note).toContain('src/a.ts (typescript), cursor at line 3, column 2')
    expect(note).toContain('unsaved changes')
    expect(note).toContain('```typescript\nconst a = 1\n```')
  })

  it('caps a huge selection', () => {
    const c = EditorContextSchema.parse({ path: 'big.txt', line: 1, column: 1, selection: 'x'.repeat(MAX_SELECTION_CHARS + 500) })
    const note = editorNote(c)
    expect(note).toContain('(500 more characters selected)')
    expect(note.length).toBeLessThan(MAX_SELECTION_CHARS + 400)
  })

  it('no selection, no code block', () => {
    expect(editorNote(EditorContextSchema.parse({ path: 'a.md', language: 'markdown', line: 1, column: 1 }))).not.toContain('```')
  })
})
