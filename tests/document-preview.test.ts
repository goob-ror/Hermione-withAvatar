import { describe, expect, it } from 'vitest'
import { DOCUMENT_TOOLS, detectDocument } from '@/lib/agent/documents'

const report = {
  docx: 'C:\\work\\scratch\\team-lunch-plan.docx',
  pdf: 'C:\\work\\scratch\\team-lunch-plan.pdf',
  previews: ['C:\\work\\scratch\\team-lunch-plan-preview\\page-01.png'],
  sheet: 'C:\\work\\scratch\\team-lunch-plan-preview\\sheet.png',
  pages: 2,
  outline: [],
  warnings: [],
}

describe('finished documents are announced to the chat', () => {
  it('reads the make-document report out of a tool result', () => {
    const doc = detectDocument(`exit 0\n${JSON.stringify(report, null, 2)}\n`)
    expect(doc).toMatchObject({ title: 'team-lunch-plan', docx: report.docx, pdf: report.pdf, pages: 2, thumb: report.previews[0] })
  })

  it('a .docx without a PDF (no Word) still becomes a card', () => {
    const doc = detectDocument(JSON.stringify({ ...report, pdf: null, previews: [], pages: null }))
    expect(doc).toMatchObject({ pdf: null, pages: null, thumb: null })
  })

  it('ignores ordinary output', () => {
    expect(detectDocument('ls output\nfile.txt')).toBeNull()
    expect(detectDocument('{"docx": 3}')).toBeNull()
    expect(detectDocument('{"docx": "notes.txt"}')).toBeNull()
    expect(detectDocument('{ broken json "docx"')).toBeNull()
  })

  it('only command tools can carry the report', () => {
    expect(DOCUMENT_TOOLS.has('shell_run')).toBe(true)
    expect(DOCUMENT_TOOLS.has('fs_read')).toBe(false)
  })
})
