import path from 'path'

/**
 * A document Hermione just made, read from the report the documents skill's
 * make-document.mjs prints. The chat shows it as a card and opens the PDF in
 * the preview panel — no need for her to remember to "show" it.
 */
export interface MadeDocument {
  id: string
  title: string
  docx: string
  pdf: string | null
  pages: number | null
  /** First page as an image, for the card's thumbnail. */
  thumb: string | null
}

/** The make-document report in a tool's output, or null. */
export function detectDocument(output: string): MadeDocument | null {
  if (!output || !output.includes('"docx"')) return null
  const start = output.indexOf('{')
  const end = output.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let report: any
  try {
    report = JSON.parse(output.slice(start, end + 1))
  } catch {
    return null
  }
  if (typeof report?.docx !== 'string' || !/\.docx$/i.test(report.docx)) return null
  const pdf = typeof report.pdf === 'string' && /\.pdf$/i.test(report.pdf) ? report.pdf : null
  const previews: unknown[] = Array.isArray(report.previews) ? report.previews : []
  const thumb = typeof previews[0] === 'string' ? (previews[0] as string) : null
  return {
    id: `doc_${Buffer.from(report.docx).toString('base64url').slice(-16)}_${Date.now().toString(36)}`,
    // win32.basename splits on both / and \, so a Windows path names the card right on Linux too.
    title: path.win32.basename(report.docx).replace(/\.docx$/i, ''),
    docx: report.docx,
    pdf,
    pages: Number.isFinite(report.pages) ? Number(report.pages) : null,
    thumb,
  }
}

/** Tools whose output can carry that report (she runs the script through these). */
export const DOCUMENT_TOOLS = new Set(['shell_run', 'terminal_run', 'process_read'])
