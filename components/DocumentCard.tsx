'use client'

import { ArrowLeft, Download, ExternalLink, Eye, FileText } from 'lucide-react'

/** A document she made with the documents skill (event "document_ready"). */
export interface DocInfo {
  id: string
  title: string
  docx: string
  pdf: string | null
  pages: number | null
  thumb: string | null
}

/** /api/files URL for one of her files (PDF inline, DOCX or ?download=1 as a download). */
export function fileUrl(filePath: string, sessionId: string, download = false): string {
  const q = new URLSearchParams({ path: filePath, sessionId })
  if (download) q.set('download', '1')
  return `/api/files?${q.toString()}`
}

const pretty = (title: string) => title.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

/** The card in the chat: first page, title, page count, Preview / Open / Download. */
export function DocumentCard({ doc, sessionId, onPreview, active }: { doc: DocInfo; sessionId: string; onPreview: (d: DocInfo) => void; active?: boolean }) {
  return (
    <div className={`doc-card ${active ? 'is-active' : ''}`}>
      <button type="button" className="doc-thumb" onClick={() => onPreview(doc)} title="Show it in the preview panel">
        {doc.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={fileUrl(doc.thumb, sessionId)} alt={`First page of ${doc.title}`} loading="lazy" />
        ) : (
          <FileText className="size-8" />
        )}
      </button>
      <div className="doc-body">
        <div className="doc-title">{pretty(doc.title)}</div>
        <div className="doc-meta">
          {doc.pdf ? 'PDF' : 'Word document'}
          {doc.pages ? ` · ${doc.pages} page${doc.pages === 1 ? '' : 's'}` : ''}
          {doc.pdf ? ' · DOCX' : ''}
        </div>
        <div className="doc-actions">
          {doc.pdf && (
            <button type="button" onClick={() => onPreview(doc)}>
              <Eye className="size-3.5" /> Preview
            </button>
          )}
          {doc.pdf && (
            <a href={fileUrl(doc.pdf, sessionId)} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-3.5" /> Open PDF
            </a>
          )}
          {doc.pdf && (
            <a href={fileUrl(doc.pdf, sessionId, true)}>
              <Download className="size-3.5" /> PDF
            </a>
          )}
          <a href={fileUrl(doc.docx, sessionId, true)}>
            <Download className="size-3.5" /> DOCX
          </a>
        </div>
      </div>
    </div>
  )
}

/** The preview panel while a document is open: the PDF itself, replacing the web preview. */
export function DocumentViewer({ doc, sessionId, onClose }: { doc: DocInfo; sessionId: string; onClose: () => void }) {
  return (
    <div className="doc-viewer">
      <div className="doc-viewer-bar">
        <button type="button" onClick={onClose} title="Back to the web preview">
          <ArrowLeft className="size-3.5" />
        </button>
        <FileText className="size-3.5 flex-none text-[#e7c78d]" />
        <span className="doc-viewer-title" title={doc.pdf ?? doc.docx}>
          {pretty(doc.title)}
          {doc.pages ? <span className="doc-viewer-pages"> · {doc.pages} page{doc.pages === 1 ? '' : 's'}</span> : null}
        </span>
        {doc.pdf && (
          <a href={fileUrl(doc.pdf, sessionId)} target="_blank" rel="noopener noreferrer" title="Open in a new tab">
            <ExternalLink className="size-3.5" />
          </a>
        )}
        <a href={fileUrl(doc.docx, sessionId, true)} title="Download the .docx">
          <Download className="size-3.5" /> DOCX
        </a>
      </div>
      {doc.pdf ? (
        <iframe key={doc.id} className="doc-frame" src={`${fileUrl(doc.pdf, sessionId)}#view=FitH`} title={`${doc.title} (PDF)`} />
      ) : (
        <div className="doc-nopdf">
          <FileText className="size-8" />
          <p>No PDF was made (Microsoft Word wasn&apos;t available). The Word file is ready:</p>
          <a href={fileUrl(doc.docx, sessionId, true)}>
            <Download className="size-3.5" /> Download {doc.title}.docx
          </a>
        </div>
      )}
    </div>
  )
}
