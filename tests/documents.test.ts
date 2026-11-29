import { execFileSync } from 'child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { inflateRawSync } from 'zlib'
import { afterAll, describe, expect, it } from 'vitest'

const dir = mkdtempSync(path.join(tmpdir(), 'hermione-docs-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** One file's text out of a .docx (zip), without extra packages. */
function unzipEntry(zip: Buffer, name: string): string {
  let i = 0
  while ((i = zip.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), i)) !== -1) {
    const method = zip.readUInt16LE(i + 8)
    const size = zip.readUInt32LE(i + 18)
    const nameLen = zip.readUInt16LE(i + 26)
    const extraLen = zip.readUInt16LE(i + 28)
    const entry = zip.toString('utf8', i + 30, i + 30 + nameLen)
    const start = i + 30 + nameLen + extraLen
    if (entry === name) {
      const data = zip.subarray(start, start + size)
      return (method === 8 ? inflateRawSync(data) : data).toString('utf8')
    }
    i = start
  }
  throw new Error(`${name} not in the zip`)
}

describe('documents skill', () => {
  it('is a built-in skill and its instructions point at its own folder', async () => {
    const { findSkill, skillBody } = await import('@/lib/capabilities/skills')
    const skill = findSkill('documents')
    expect(skill?.source).toBe('builtin')
    const body = skillBody(skill!)
    expect(body).not.toContain('{{SKILL_DIR}}')
    expect(body).toContain(`${skill!.dir.replace(/\\/g, '/')}/make-document.mjs`)
    expect(skill!.files).toEqual(expect.arrayContaining(['SPEC.md', 'make-document.mjs']))
  })

  it('builds a .docx with cover, contents, header/footer page fields and a repeating table header', () => {
    const spec = {
      output: 'test-doc',
      cover: { title: 'Test Report', subtitle: 'Sub', author: 'Hermione', date: 'Today' },
      toc: true,
      header: { left: 'Test Report', right: 'Draft' },
      footer: { left: 'Co.', right: 'Page {PAGE} of {PAGES}' },
      content: [
        { type: 'heading', level: 1, text: 'Intro' },
        { type: 'paragraph', text: 'Some **bold** and *italic* text.' },
        { type: 'heading', level: 2, text: 'Detail' },
        { type: 'table', headers: ['A', 'B'], rows: [['1', '2'], ['3', '4']], caption: 'Numbers' },
        { type: 'bogus' },
      ],
    }
    const specPath = path.join(dir, 'test-doc.json')
    writeFileSync(specPath, JSON.stringify(spec))
    const out = execFileSync(process.execPath, [path.join('capabilities', 'skills', 'documents', 'make-document.mjs'), specPath, '--no-pdf'], {
      encoding: 'utf8',
      timeout: 60_000,
    })
    const report = JSON.parse(out)
    expect(report.pdf).toBeNull()
    expect(report.warnings).toEqual(['unknown block type "bogus" (skipped)'])

    const zip = readFileSync(report.docx)
    const xml = unzipEntry(zip, 'word/document.xml')
    expect(xml).toContain('1. Intro') // numbered headings
    expect(xml).toContain('1.1 Detail')
    expect(xml).toMatch(/TOC [^<]*\\o/) // table of contents field (headings 1–3)
    expect(xml).toContain('<w:tblHeader') // header row repeats on every page
    expect(xml).toContain('<w:titlePg') // cover page has its own (empty) header/footer
    expect(xml).toContain('Table 1: ')
    const footers = zip.toString('latin1')
    expect(footers).toContain('word/footer')
    const footerXml = unzipEntry(zip, 'word/footer1.xml') + unzipEntry(zip, 'word/footer2.xml')
    expect(footerXml).toMatch(/PAGE/)
    expect(footerXml).toMatch(/NUMPAGES/)
  })
})

describe('image_view', () => {
  it('attaches local images for her to look at and refuses non-images', async () => {
    process.env.HERMIONE_CONFIG_DIR = path.join(dir, 'config')
    process.env.AGENT_ROOT = dir
    // 1×1 PNG
    writeFileSync(path.join(dir, 'page-01.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'))
    writeFileSync(path.join(dir, 'notes.txt'), 'hello')
    const { imageView } = await import('@/lib/tools/view')
    const res = await imageView.run({ paths: ['page-01.png', 'notes.txt'] }, {} as any)
    expect(res.ok).toBe(true)
    expect(res.images).toHaveLength(1)
    expect(res.output).toContain('page-01.png: attached')
    expect(res.output).toContain('not a PNG, JPEG, WebP or GIF')
    const none = await imageView.run({ paths: ['notes.txt'] }, {} as any)
    expect(none.ok).toBe(false)
    expect(none.images).toBeUndefined()
    delete process.env.AGENT_ROOT
  })
})
