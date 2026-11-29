#!/usr/bin/env node
/**
 * Hermione's document maker: a JSON spec → a styled .docx (+ .pdf and page
 * previews through Microsoft Word on Windows).
 *
 *   node capabilities/skills/documents/make-document.mjs <spec.json> [--no-pdf] [--no-preview]
 *
 * Writes next to the spec (or to spec.output): <name>.docx, <name>.pdf,
 * <name>-preview/page-01.png …, <name>-preview/sheet.png (all pages), and
 * prints a JSON report: files, page count, outline with page numbers, warnings.
 * The spec format is in SPEC.md beside this file.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableOfContents,
  TableRow,
  TabStopPosition,
  TabStopType,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx'

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const specPath = args.find((a) => !a.startsWith('--'))
if (!specPath) {
  console.error('usage: node make-document.mjs <spec.json> [--no-pdf] [--no-preview]')
  process.exit(2)
}
const spec = JSON.parse(readFileSync(specPath, 'utf8'))
const warnings = []

/* ------------------------------------------------------------------ */
/* Theme and page                                                      */
/* ------------------------------------------------------------------ */

const CM = 567 // twips per centimetre
const hex = (c, fallback) => String(c ?? fallback).replace(/^#/, '').toUpperCase()
const T = {
  font: spec.theme?.font ?? 'Calibri',
  headingFont: spec.theme?.headingFont ?? spec.theme?.font ?? 'Calibri',
  size: Number(spec.theme?.size ?? 11),
  color: hex(spec.theme?.color, '222222'),
  heading: hex(spec.theme?.headingColor, '1F3864'),
  accent: hex(spec.theme?.accent, '2E74B5'),
  muted: hex(spec.theme?.muted, '6B7280'),
  tableHeader: hex(spec.theme?.tableHeaderFill, spec.theme?.accent ?? '2E74B5'),
  tableHeaderText: hex(spec.theme?.tableHeaderText, 'FFFFFF'),
  zebra: hex(spec.theme?.zebraFill, 'F2F5FA'),
  lineSpacing: Number(spec.theme?.lineSpacing ?? 1.15),
}
const half = (pt) => Math.round(pt * 2) // docx sizes are half-points

const SIZES = { A4: { w: 11906, h: 16838 }, Letter: { w: 12240, h: 15840 }, Legal: { w: 12240, h: 20160 }, A5: { w: 8391, h: 11906 } }
const page = SIZES[spec.page?.size ?? 'A4'] ?? SIZES.A4
const landscape = spec.page?.orientation === 'landscape'
const m = { top: 2.5, bottom: 2.5, left: 2.5, right: 2.5, ...(spec.page?.margins ?? {}) }
const margins = { top: m.top * CM, bottom: m.bottom * CM, left: m.left * CM, right: m.right * CM, header: 1.2 * CM, footer: 1.2 * CM }
const textWidth = (landscape ? page.h : page.w) - margins.left - margins.right

/* ------------------------------------------------------------------ */
/* Inline text: **bold**, *italic*, `code`, [link](url)                */
/* ------------------------------------------------------------------ */

function runs(text, base = {}) {
  const out = []
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g
  let last = 0
  for (const m2 of String(text ?? '').matchAll(re)) {
    if (m2.index > last) out.push(new TextRun({ text: text.slice(last, m2.index), ...base }))
    const t = m2[0]
    if (t.startsWith('**')) out.push(new TextRun({ text: t.slice(2, -2), bold: true, ...base }))
    else if (t.startsWith('`')) out.push(new TextRun({ text: t.slice(1, -1), font: 'Consolas', size: half(T.size - 1), shading: { type: ShadingType.CLEAR, fill: 'F3F4F6', color: 'auto' }, ...base }))
    else if (t.startsWith('[')) {
      const [, label, url] = t.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
      out.push(new ExternalHyperlink({ link: url, children: [new TextRun({ text: label, style: 'Hyperlink', ...base })] }))
    } else out.push(new TextRun({ text: t.slice(1, -1), italics: true, ...base }))
    last = m2.index + t.length
  }
  if (last < String(text ?? '').length) out.push(new TextRun({ text: text.slice(last), ...base }))
  return out
}

const ALIGN = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED }

/* ------------------------------------------------------------------ */
/* Blocks                                                              */
/* ------------------------------------------------------------------ */

const counters = [0, 0, 0, 0]
let tableNo = 0
let figureNo = 0
const numberHeadings = spec.numberHeadings !== false

function heading(b) {
  const level = Math.min(4, Math.max(1, Number(b.level ?? 1)))
  counters[level - 1]++
  for (let i = level; i < counters.length; i++) counters[i] = 0
  const num = numberHeadings && b.numbered !== false ? `${counters.slice(0, level).join('.')}${level === 1 ? '.' : ''} ` : ''
  return new Paragraph({
    heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4][level - 1],
    pageBreakBefore: level === 1 && b.newPage === true,
    keepNext: true,
    children: [new TextRun({ text: `${num}${b.text}` })],
  })
}

function paragraph(b) {
  return new Paragraph({
    alignment: ALIGN[b.align ?? spec.theme?.align ?? 'left'],
    spacing: { after: 160 },
    children: runs(b.text),
  })
}

function listItems(items, ordered, level = 0, out = []) {
  for (const it of items ?? []) {
    const text = typeof it === 'string' ? it : it.text
    out.push(
      new Paragraph({
        ...(ordered ? { numbering: { reference: 'numbers', level } } : { bullet: { level } }),
        spacing: { after: 60 },
        children: runs(text),
      }),
    )
    if (typeof it === 'object' && it.items) listItems(it.items, it.ordered ?? ordered, Math.min(level + 1, 4), out)
  }
  return out
}

function caption(prefix, n, text) {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 80, after: 240 },
    children: [new TextRun({ text: `${prefix} ${n}: `, bold: true, size: half(T.size - 1), color: T.muted }), new TextRun({ text, italics: true, size: half(T.size - 1), color: T.muted })],
  })
}

function table(b) {
  const headers = b.headers ?? []
  const rows = b.rows ?? []
  const cols = Math.max(headers.length, ...rows.map((r) => r.length), 1)
  const pct = b.widths && b.widths.length === cols ? b.widths : Array(cols).fill(100 / cols)
  const total = pct.reduce((a, x) => a + Number(x), 0)
  const widths = pct.map((x) => Math.floor((Number(x) / total) * textWidth))
  const align = (i) => ALIGN[b.align?.[i] ?? 'left']
  const border = { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' }
  const borders = { top: border, bottom: border, left: border, right: border }
  const cell = (text, i, opts = {}) =>
    new TableCell({
      width: { size: widths[i], type: WidthType.DXA },
      borders,
      verticalAlign: VerticalAlign.CENTER,
      margins: { top: 60, bottom: 60, left: 100, right: 100 },
      ...(opts.fill ? { shading: { type: ShadingType.CLEAR, fill: opts.fill, color: 'auto' } } : {}),
      children: [new Paragraph({ alignment: align(i), children: runs(String(text ?? ''), opts.header ? { bold: true, color: T.tableHeaderText } : {}) })],
    })
  const out = []
  const trs = []
  // The header row repeats on every page the table spans.
  if (headers.length) trs.push(new TableRow({ tableHeader: true, cantSplit: true, children: headers.map((h, i) => cell(h, i, { header: true, fill: T.tableHeader })) }))
  rows.forEach((r, k) =>
    trs.push(
      new TableRow({
        cantSplit: true,
        children: Array.from({ length: cols }, (_, i) => cell(r[i], i, { fill: b.zebra !== false && k % 2 === 1 ? T.zebra : undefined })),
      }),
    ),
  )
  out.push(new Table({ width: { size: textWidth, type: WidthType.DXA }, columnWidths: widths, rows: trs }))
  if (b.caption) out.push(caption('Table', ++tableNo, b.caption))
  else out.push(new Paragraph({ spacing: { after: 120 }, children: [] }))
  return out
}

function image(b) {
  const file = path.resolve(path.dirname(specPath), b.path)
  if (!existsSync(file)) {
    warnings.push(`image not found: ${b.path}`)
    return [paragraph({ text: `[missing image: ${b.path}]` })]
  }
  const data = readFileSync(file)
  const type = /\.png$/i.test(file) ? 'png' : /\.jpe?g$/i.test(file) ? 'jpg' : /\.gif$/i.test(file) ? 'gif' : 'bmp'
  // Size from the PNG/JPEG header when possible, scaled to the width asked (cm).
  let w = 800
  let h = 600
  if (type === 'png' && data.length > 24) {
    w = data.readUInt32BE(16)
    h = data.readUInt32BE(20)
  } else if (type === 'jpg') {
    for (let i = 2; i < data.length - 9; ) {
      if (data[i] !== 0xff) break
      const marker = data[i + 1]
      const len = data.readUInt16BE(i + 2)
      if (marker >= 0xc0 && marker <= 0xc3) {
        h = data.readUInt16BE(i + 5)
        w = data.readUInt16BE(i + 7)
        break
      }
      i += 2 + len
    }
  }
  const maxPx = (textWidth / 1440) * 96
  const wantPx = b.width ? (Number(b.width) / 2.54) * 96 : Math.min(w, maxPx)
  const scale = Math.min(wantPx, maxPx) / w
  const out = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: !!b.caption,
      children: [new ImageRun({ type, data, transformation: { width: Math.round(w * scale), height: Math.round(h * scale) } })],
    }),
  ]
  if (b.caption) out.push(caption('Figure', ++figureNo, b.caption))
  return out
}

function boxed(children, fill, edge) {
  const side = { style: BorderStyle.SINGLE, size: 18, color: edge }
  const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
  return [
    new Table({
      width: { size: textWidth, type: WidthType.DXA },
      columnWidths: [textWidth],
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: textWidth, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
              borders: { left: side, top: none, bottom: none, right: none },
              margins: { top: 100, bottom: 100, left: 200, right: 200 },
              children,
            }),
          ],
        }),
      ],
    }),
    new Paragraph({ spacing: { after: 120 }, children: [] }),
  ]
}

const CALLOUT = { note: ['EFF6FF', '3B82F6', 'Note'], tip: ['ECFDF5', '10B981', 'Tip'], warning: ['FFFBEB', 'F59E0B', 'Warning'], important: ['FEF2F2', 'EF4444', 'Important'] }

function block(b) {
  switch (b.type) {
    case 'heading':
      return [heading(b)]
    case 'paragraph':
      return [paragraph(b)]
    case 'bullets':
      return listItems(b.items, false)
    case 'numbered':
      return listItems(b.items, true)
    case 'table':
      return table(b)
    case 'image':
      return image(b)
    case 'quote':
      return boxed([new Paragraph({ children: runs(b.text, { italics: true }) }), ...(b.by ? [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `— ${b.by}`, color: T.muted })] })] : [])], 'F9FAFB', 'D1D5DB')
    case 'callout': {
      const [fill, edge, label] = CALLOUT[b.kind ?? 'note'] ?? CALLOUT.note
      return boxed([new Paragraph({ children: [new TextRun({ text: `${b.title ?? label}  `, bold: true, color: edge }), ...runs(b.text)] })], fill, edge)
    }
    case 'code':
      return boxed(String(b.text ?? '').split('\n').map((line) => new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: line || ' ', font: 'Consolas', size: half(T.size - 1.5) })] })), 'F3F4F6', '9CA3AF')
    case 'pageBreak':
      return [new Paragraph({ children: [new PageBreak()] })]
    case 'rule':
      return [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'D1D5DB', space: 1 } }, spacing: { after: 200 }, children: [] })]
    case 'spacer':
      return [new Paragraph({ spacing: { after: Math.round(Number(b.size ?? 1) * 240) }, children: [] })]
    default:
      warnings.push(`unknown block type "${b.type}" (skipped)`)
      return []
  }
}

/* ------------------------------------------------------------------ */
/* Cover, contents, header and footer                                  */
/* ------------------------------------------------------------------ */

function cover(c) {
  if (!c) return []
  return [
    new Paragraph({ spacing: { before: 3200 }, children: [] }),
    new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ text: c.title ?? '', bold: true, size: half(30), color: T.heading, font: T.headingFont })] }),
    ...(c.subtitle ? [new Paragraph({ spacing: { before: 200 }, children: [new TextRun({ text: c.subtitle, size: half(16), color: T.accent })] })] : []),
    new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: T.accent, space: 1 } }, spacing: { after: 400 }, children: [] }),
    ...[c.author, c.organization, c.date].filter(Boolean).map((t) => new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: t, size: half(12), color: T.muted })] })),
    new Paragraph({ children: [new PageBreak()] }),
  ]
}

function contents(toc) {
  if (!toc) return []
  return [
    new Paragraph({ children: [new TextRun({ text: toc.title ?? 'Contents', bold: true, size: half(18), color: T.heading, font: T.headingFont })], spacing: { after: 240 } }),
    new TableOfContents(toc.title ?? 'Contents', { hyperlink: true, headingStyleRange: `1-${toc.depth ?? 3}` }),
    new Paragraph({ children: [new PageBreak()] }),
  ]
}

/** "Page {PAGE} of {PAGES}" with live fields; any other text kept as is. */
function withFields(template) {
  const parts = String(template).split(/(\{PAGE\}|\{PAGES\})/)
  return parts
    .filter(Boolean)
    .map((p) => (p === '{PAGE}' ? new TextRun({ children: [PageNumber.CURRENT], color: T.muted, size: half(T.size - 2) }) : p === '{PAGES}' ? new TextRun({ children: [PageNumber.TOTAL_PAGES], color: T.muted, size: half(T.size - 2) }) : new TextRun({ text: p, color: T.muted, size: half(T.size - 2) })))
}

/** A header/footer line: left, center and right parts on tab stops. */
function band(spec2, borderSide) {
  if (!spec2) return undefined
  const s = typeof spec2 === 'string' ? { left: spec2 } : spec2
  const children = []
  children.push(...withFields(s.left ?? ''))
  if (s.center !== undefined || s.right !== undefined) children.push(new TextRun({ text: '\t', size: half(T.size - 2) }), ...withFields(s.center ?? ''))
  if (s.right !== undefined) children.push(new TextRun({ text: '\t', size: half(T.size - 2) }), ...withFields(s.right))
  return new Paragraph({
    tabStops: [
      { type: TabStopType.CENTER, position: Math.round(textWidth / 2) },
      { type: TabStopType.RIGHT, position: textWidth || TabStopPosition.MAX },
    ],
    ...(s.line !== false ? { border: { [borderSide]: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB', space: 4 } } } : {}),
    children,
  })
}

/* ------------------------------------------------------------------ */
/* Build                                                               */
/* ------------------------------------------------------------------ */

const body = [...cover(spec.cover), ...contents(spec.toc === true ? {} : spec.toc), ...(spec.content ?? []).flatMap(block)]
const headerPara = band(spec.header, 'bottom')
const footerPara = band(spec.footer ?? { right: 'Page {PAGE} of {PAGES}' }, 'top')

const doc = new Document({
  creator: spec.cover?.author ?? 'Hermione',
  title: spec.cover?.title ?? spec.title ?? 'Document',
  description: spec.cover?.subtitle ?? '',
  features: { updateFields: true },
  styles: {
    default: {
      document: { run: { font: T.font, size: half(T.size), color: T.color }, paragraph: { spacing: { line: Math.round(240 * T.lineSpacing) } } },
      heading1: { run: { font: T.headingFont, size: half(T.size + 9), bold: true, color: T.heading }, paragraph: { spacing: { before: 360, after: 160 } } },
      heading2: { run: { font: T.headingFont, size: half(T.size + 5), bold: true, color: T.heading }, paragraph: { spacing: { before: 280, after: 120 } } },
      heading3: { run: { font: T.headingFont, size: half(T.size + 2), bold: true, color: T.accent }, paragraph: { spacing: { before: 240, after: 100 } } },
      heading4: { run: { font: T.headingFont, size: half(T.size + 1), bold: true, italics: true, color: T.accent }, paragraph: { spacing: { before: 200, after: 80 } } },
    },
  },
  numbering: {
    config: [
      {
        reference: 'numbers',
        levels: [0, 1, 2, 3, 4].map((level) => ({
          level,
          format: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN, LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER][level],
          text: `%${level + 1}.`,
          alignment: AlignmentType.START,
          style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
        })),
      },
    ],
  },
  sections: [
    {
      properties: {
        // The cover page has no header or footer.
        titlePage: !!spec.cover,
        page: {
          size: { width: page.w, height: page.h, orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
          margin: margins,
        },
      },
      headers: headerPara ? { default: new Header({ children: [headerPara] }), first: new Header({ children: [] }) } : undefined,
      footers: { default: new Footer({ children: [footerPara] }), first: new Footer({ children: [] }) },
      children: body,
    },
  ],
})

const outDir = path.resolve(path.dirname(specPath), spec.outputDir ?? '.')
mkdirSync(outDir, { recursive: true })
const name = (spec.output ?? path.basename(specPath, '.json')).replace(/\.(docx|pdf)$/i, '')
const docxPath = path.join(outDir, `${name}.docx`)
writeFileSync(docxPath, await Packer.toBuffer(doc))

const report = { docx: docxPath, pdf: null, previews: [], sheet: null, pages: null, outline: [], warnings }

/* ------------------------------------------------------------------ */
/* PDF + previews (Windows: Word, then Windows' own PDF renderer)      */
/* ------------------------------------------------------------------ */

function ps(script, scriptArgs) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, script), ...scriptArgs], {
    encoding: 'utf8',
    timeout: 180_000,
    windowsHide: true,
  })
  const out = (r.stdout ?? '').trim()
  const line = out.split(/\r?\n/).reverse().find((l) => l.startsWith('{'))
  if (r.status !== 0 || !line) throw new Error((r.stderr || out || `exit ${r.status}`).trim().split(/\r?\n/).slice(-3).join(' | '))
  return JSON.parse(line)
}

if (!args.includes('--no-pdf')) {
  if (process.platform !== 'win32') warnings.push('PDF export needs Microsoft Word on Windows (or convert the .docx yourself with LibreOffice: soffice --headless --convert-to pdf).')
  else {
    try {
      const pdfPath = path.join(outDir, `${name}.pdf`)
      const w = ps('word-export.ps1', [docxPath, pdfPath])
      report.pdf = pdfPath
      report.pages = w.pages
      report.outline = w.outline
      if (!args.includes('--no-preview')) {
        const dir = path.join(outDir, `${name}-preview`)
        const p = ps('render-pages.ps1', [pdfPath, dir])
        report.previews = p.pages
        report.sheet = p.sheet
      }
    } catch (err) {
      warnings.push(`PDF/preview step failed: ${err.message}. Is Microsoft Word installed? The .docx is still fine.`)
    }
  }
}

// Things worth a second look.
report.outline = [].concat(report.outline ?? [])
report.previews = [].concat(report.previews ?? [])
const h1 = (spec.content ?? []).filter((b) => b.type === 'heading' && Number(b.level ?? 1) === 1)
if ((spec.content ?? []).length === 0) warnings.push('the document has no content blocks')
if (spec.toc && h1.length === 0) warnings.push('a table of contents was asked for but there are no level-1 headings')

console.log(JSON.stringify(report, null, 2))
