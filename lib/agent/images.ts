import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { configDir } from './providers'
import type { ChatMessage } from './types'

/**
 * Images you paste or drop into the chat. Saved once under
 * .hermione/attachments/<hash>.<ext>; messages keep only the file name, so
 * session files stay small and the same picture is stored once.
 */

export const MAX_IMAGES = 6
/** Older pictures are described, not resent: each one costs the model ~1k+ tokens every turn. */
const RECENT_IMAGE_MESSAGES = 2

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }
const NAME = /^[a-f0-9]{24}\.(png|jpg|webp|gif)$/
export const DATA_URL = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/

export function attachmentsDir(): string {
  return path.join(configDir(), 'attachments')
}

export function isImageName(name: string): boolean {
  return NAME.test(name)
}

/** Save a pasted image (a data: URL); returns its stored name. */
export function saveImage(dataUrl: string): string {
  const m = DATA_URL.exec(dataUrl)
  if (!m) throw new Error('not a PNG, JPEG, WebP or GIF image')
  const bytes = Buffer.from(m[2], 'base64')
  const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 24)}.${EXT[m[1]]}`
  const dir = attachmentsDir()
  mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  if (!existsSync(file)) writeFileSync(file, bytes)
  return name
}

/** A stored image as bytes + type, or null when it is gone. */
export function readImage(name: string): { mime: string; bytes: Buffer } | null {
  if (!isImageName(name)) return null
  try {
    return { mime: MIME[name.split('.').pop()!], bytes: readFileSync(path.join(attachmentsDir(), name)) }
  } catch {
    return null
  }
}

/** The user messages whose pictures are still sent to the model (the latest few). */
function recentImageMessages(messages: ChatMessage[]): Set<ChatMessage> {
  const keep = new Set<ChatMessage>()
  for (let i = messages.length - 1; i >= 0 && keep.size < RECENT_IMAGE_MESSAGES; i--) {
    if (messages[i].role === 'user' && messages[i].images?.length) keep.add(messages[i])
  }
  return keep
}

/**
 * Each message with its pictures resolved for sending: `images` holds base64
 * payloads for recent messages; older ones get a short note in their text instead.
 */
export function withImagePayloads(messages: ChatMessage[]): Array<ChatMessage & { imageData?: { mime: string; base64: string }[] }> {
  const recent = recentImageMessages(messages)
  return messages.map((m) => {
    if (!m.images?.length) return m
    const { images, ...rest } = m
    if (!recent.has(m)) {
      return { ...rest, content: `${m.content}\n\n[${images.length} image${images.length === 1 ? '' : 's'} attached earlier — no longer shown]`.trim() }
    }
    const imageData = images.flatMap((n) => {
      const img = readImage(n)
      return img ? [{ mime: img.mime, base64: img.bytes.toString('base64') }] : []
    })
    const missing = images.length - imageData.length
    return {
      ...rest,
      content: missing ? `${m.content}\n\n[${missing} attached image${missing === 1 ? ' is' : 's are'} missing]`.trim() : m.content,
      imageData,
    }
  })
}
