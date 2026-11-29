'use client'

import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react'
import { Check, Copy, FileText, Paperclip, X } from 'lucide-react'
import { nextPastedName, packMessage, shouldAttachPaste, splitMessage, type TextAttachment } from '@/lib/attachments'
import { copyText } from '@/lib/clipboard'

/**
 * What you attach to a message before sending it:
 *  - pictures (paste, drop or the paperclip) — scaled down here, read by vision models;
 *  - long pastes and code — kept as pasted1.txt, pasted2.txt … chips instead of
 *    flooding the input box (Ctrl+Shift+V pastes inline as usual);
 *  - text files you drop or pick.
 */

export const MAX_IMAGES = 6
/** Longest side sent to the model: enough to read a screenshot, small enough to stay cheap. */
const MAX_SIDE = 1600
const MAX_TEXT_FILE = 400_000
const TEXT_EXT = /\.(txt|md|markdown|log|csv|tsv|json|jsonc|ya?ml|toml|ini|cfg|conf|env\.example|xml|html?|css|scss|less|[cm]?[jt]sx?|py|rb|go|rs|java|kt|kts|c|h|cpp|hpp|cc|cs|php|lua|luau|sh|bash|zsh|ps1|psm1|bat|cmd|sql|graphql|gql|vue|svelte|astro|swift|dart|r|pl|ex|exs|erl|hs|scala|gradle|dockerfile|makefile|gitignore|diff|patch)$/i

export interface PendingImage {
  id: string
  dataUrl: string
  name: string
}

export interface PendingFile extends TextAttachment {
  id: string
  /** Made from a paste (can be put back into the input box). */
  pasted?: boolean
}

const uid = () => Math.random().toString(36).slice(2, 10)

/** A picture as a data: URL no larger than MAX_SIDE; GIFs pass through (animation). */
async function prepareImage(file: File): Promise<string> {
  const original = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
  if (file.type === 'image/gif') return original
  const img = new Image()
  img.src = original
  await img.decode()
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
  // Small PNG/JPEG/WebP: send as is.
  if (scale === 1 && file.size < 1_500_000 && /^image\/(png|jpeg|webp)$/.test(file.type)) return original
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.naturalWidth * scale)
  canvas.height = Math.round(img.naturalHeight * scale)
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  // PNG keeps screenshots and text crisp; switch to JPEG when that is still big.
  const png = canvas.toDataURL('image/png')
  return png.length < 2_000_000 ? png : canvas.toDataURL('image/jpeg', 0.88)
}

function isTextFile(file: File): boolean {
  return file.type.startsWith('text/') || /json|xml|javascript|typescript|x-sh|x-python/.test(file.type) || TEXT_EXT.test(file.name)
}

export function useComposerAttachments({ onError }: { onError?: (message: string) => void } = {}) {
  const [images, setImages] = useState<PendingImage[]>([])
  const [files, setFiles] = useState<PendingFile[]>([])
  const [dragging, setDragging] = useState(false)
  const plainPaste = useRef(false)
  const pickerRef = useRef<HTMLInputElement>(null)
  // Latest lists for the event handlers (kept in step after each render).
  const filesRef = useRef(files)
  const imagesRef = useRef(images)
  useEffect(() => {
    filesRef.current = files
    imagesRef.current = images
  }, [files, images])

  const addImages = useCallback(
    async (list: File[]) => {
      const room = MAX_IMAGES - imagesRef.current.length
      if (list.length > room) onError?.(`Up to ${MAX_IMAGES} pictures per message.`)
      for (const file of list.slice(0, Math.max(0, room))) {
        try {
          const dataUrl = await prepareImage(file)
          setImages((prev) => (prev.length >= MAX_IMAGES ? prev : [...prev, { id: uid(), dataUrl, name: file.name || 'image' }]))
        } catch {
          onError?.(`Couldn't read ${file.name || 'that picture'}.`)
        }
      }
    },
    [onError],
  )

  const addTextFile = useCallback((name: string, text: string, pasted = false) => {
    setFiles((prev) => [...prev, { id: uid(), name, text, pasted }])
  }, [])

  /** Files from a drop or the picker: pictures and text/code files; anything else is refused. */
  const addFiles = useCallback(
    async (list: File[]) => {
      const pics = list.filter((f) => f.type.startsWith('image/'))
      if (pics.length) await addImages(pics)
      for (const file of list.filter((f) => !f.type.startsWith('image/'))) {
        if (!isTextFile(file)) {
          onError?.(`${file.name}: only pictures and text or code files can be attached.`)
          continue
        }
        if (file.size > MAX_TEXT_FILE) {
          onError?.(`${file.name} is too large to attach (over ${Math.round(MAX_TEXT_FILE / 1000)} KB).`)
          continue
        }
        addTextFile(file.name, await file.text())
      }
    },
    [addImages, addTextFile, onError],
  )

  /** Remember Ctrl/Cmd+Shift+V so the next paste goes into the box as plain text. */
  const onKeyDown = useCallback((e: KeyboardEvent) => {
    plainPaste.current = (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v'
  }, [])

  const onPaste = useCallback(
    (e: ClipboardEvent<HTMLTextAreaElement>) => {
      const plain = plainPaste.current
      plainPaste.current = false
      const pics = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
      if (pics.length) {
        e.preventDefault()
        void addImages(pics)
        return
      }
      const text = e.clipboardData.getData('text/plain')
      if (!plain && text && shouldAttachPaste(text)) {
        e.preventDefault()
        addTextFile(nextPastedName(filesRef.current.map((f) => f.name)), text, true)
      }
    },
    [addImages, addTextFile],
  )

  const dropHandlers = {
    onDragOver: (e: DragEvent) => {
      if (![...e.dataTransfer.types].includes('Files')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      setDragging(true)
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.files.length) return
      e.preventDefault()
      setDragging(false)
      void addFiles([...e.dataTransfer.files])
    },
  }

  const clear = useCallback(() => {
    setImages([])
    setFiles([])
  }, [])

  /** The message text with its file attachments folded in, and the pictures. */
  const build = useCallback(
    (typed: string) => ({ message: packMessage(typed, filesRef.current), images: imagesRef.current.map((i) => i.dataUrl) }),
    [],
  )

  const hasAny = images.length > 0 || files.length > 0

  const picker = (
    <>
      <input
        ref={pickerRef}
        type="file"
        multiple
        hidden
        accept="image/png,image/jpeg,image/webp,image/gif,text/*,.md,.json,.log,.csv,.yaml,.yml,.toml,.ts,.tsx,.js,.jsx,.py,.lua,.luau,.sh,.ps1,.bat,.sql,.css,.html,.go,.rs,.java,.c,.cpp,.cs"
        onChange={(e) => {
          if (e.target.files?.length) void addFiles([...e.target.files])
          e.target.value = ''
        }}
      />
      <button type="button" className="composer-attach" onClick={() => pickerRef.current?.click()} title="Attach pictures or files (or paste / drop them)" aria-label="Attach">
        <Paperclip className="size-4" />
      </button>
    </>
  )

  return {
    images,
    files,
    dragging,
    hasAny,
    onPaste,
    onKeyDown,
    dropHandlers,
    clear,
    build,
    picker,
    removeImage: (id: string) => setImages((prev) => prev.filter((i) => i.id !== id)),
    removeFile: (id: string) => setFiles((prev) => prev.filter((f) => f.id !== id)),
  }
}

/** The chips above the input box. `onInline` puts a pasted file back as text. */
export function AttachmentTray({
  images,
  files,
  onRemoveImage,
  onRemoveFile,
  onInline,
}: {
  images: PendingImage[]
  files: PendingFile[]
  onRemoveImage: (id: string) => void
  onRemoveFile: (id: string) => void
  onInline: (file: PendingFile) => void
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  if (!images.length && !files.length) return null
  const open = files.find((f) => f.id === openId)
  return (
    <div className="attach-tray">
      <div className="attach-row">
        {images.map((img) => (
          <div key={img.id} className="attach-thumb" title={img.name}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={img.dataUrl} alt={img.name} />
            <button type="button" onClick={() => onRemoveImage(img.id)} aria-label={`Remove ${img.name}`}>
              <X className="size-3" />
            </button>
          </div>
        ))}
        {files.map((f) => (
          <div key={f.id} className={`attach-file ${openId === f.id ? 'is-open' : ''}`}>
            <button type="button" className="attach-file-main" onClick={() => setOpenId(openId === f.id ? null : f.id)} title="Show its contents">
              <FileText className="size-3.5 flex-none" />
              <span className="name">{f.name}</span>
              <span className="meta">{fileMeta(f.text)}</span>
            </button>
            <button type="button" className="attach-x" onClick={() => onRemoveFile(f.id)} aria-label={`Remove ${f.name}`}>
              <X className="size-3" />
            </button>
          </div>
        ))}
      </div>
      {open && (
        <div className="attach-preview">
          <div className="attach-preview-head">
            <span>{open.name}</span>
            {open.pasted && (
              <button
                type="button"
                onClick={() => {
                  onInline(open)
                  setOpenId(null)
                }}
              >
                Paste as text instead
              </button>
            )}
          </div>
          <pre>{open.text.length > 20_000 ? `${open.text.slice(0, 20_000)}\n…` : open.text}</pre>
        </div>
      )}
    </div>
  )
}

function fileMeta(text: string): string {
  const lines = text.split(/\r?\n/).length
  return lines > 1 ? `${lines} lines` : `${text.length} chars`
}

/** A sent message: your text, its pictures and its attached files (click to open). */
export function UserMessageBody({ text, images }: { text: string; images?: string[] }) {
  const { text: typed, files } = splitMessage(text)
  const [openIdx, setOpenIdx] = useState<number | null>(null)
  const open = openIdx === null ? undefined : files[openIdx]
  return (
    <>
      {images && images.length > 0 && (
        <div className="user-images">
          {images.map((src, i) => {
            const url = src.startsWith('data:') ? src : `/api/attachments/${encodeURIComponent(src)}`
            return (
              <a key={i} href={url} target="_blank" rel="noopener noreferrer" title="Open full size">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt={`attached picture ${i + 1}`} loading="lazy" />
              </a>
            )
          })}
        </div>
      )}
      {typed && <div className="user-bubble">{typed}</div>}
      {files.length > 0 && (
        <div className="user-files">
          {files.map((f, i) => (
            <button key={i} type="button" className={`attach-file-main sent ${openIdx === i ? 'is-open' : ''}`} onClick={() => setOpenIdx(openIdx === i ? null : i)}>
              <FileText className="size-3.5 flex-none" />
              <span className="name">{f.name}</span>
              <span className="meta">{fileMeta(f.text)}</span>
            </button>
          ))}
          {open && <CopyableBlock className="user-file-open" label={open.name} text={open.text} />}
        </div>
      )}
    </>
  )
}

/** Plain monospace text you can select and copy (tool commands, outputs, files). */
export function CopyableBlock({ label, text, className = '', maxHeight }: { label?: string; text: string; className?: string; maxHeight?: number }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!(await copyText(text))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className={`copy-block ${className}`}>
      <div className="copy-block-head">
        <span>{label}</span>
        <button type="button" onClick={copy} title="Copy">
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre style={maxHeight ? { maxHeight } : undefined}>{text}</pre>
    </div>
  )
}
