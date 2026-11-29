import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { nextPastedName, packMessage, shouldAttachPaste, splitMessage } from '@/lib/attachments'
import { readImage, saveImage, withImagePayloads } from '@/lib/agent/images'
import { openaiChat } from '@/lib/agent/openai'
import type { ChatMessage } from '@/lib/agent/types'

// 1×1 transparent PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

describe('pasted text attachments', () => {
  it('turns long text and code into a file, keeps short prose inline', () => {
    expect(shouldAttachPaste('just a sentence')).toBe(false)
    expect(shouldAttachPaste('a\nb\nc')).toBe(false)
    expect(shouldAttachPaste('x'.repeat(1600))).toBe(true)
    expect(shouldAttachPaste(Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'))).toBe(true)
    const code = Array.from({ length: 12 }, (_, i) => `  const v${i} = f(${i});`).join('\n')
    expect(shouldAttachPaste(code)).toBe(true)
    const prose = Array.from({ length: 12 }, (_, i) => `Point number ${i} is about the plan`).join('\n')
    expect(shouldAttachPaste(prose)).toBe(false)
  })

  it('numbers pasted files without reusing a taken name', () => {
    expect(nextPastedName([])).toBe('pasted1.txt')
    expect(nextPastedName(['pasted1.txt', 'notes.md'])).toBe('pasted2.txt')
    expect(nextPastedName(['pasted2.txt'])).toBe('pasted1.txt')
  })

  it('packs files into the message and splits them back out', () => {
    const files = [
      { name: 'pasted1.txt', text: 'function a() {\n  return 1\n}' },
      { name: 'my "log".txt', text: 'ERROR x\r\nERROR y' },
    ]
    const packed = packMessage('  why does this fail?  ', files)
    expect(packed.startsWith('why does this fail?\n\n<attachment name="pasted1.txt">')).toBe(true)
    const back = splitMessage(packed)
    expect(back.text).toBe('why does this fail?')
    expect(back.files).toEqual([
      { name: 'pasted1.txt', text: 'function a() {\n  return 1\n}' },
      { name: 'my log.txt', text: 'ERROR x\nERROR y' },
    ])
    // A file with no typed text, and a plain message, both round-trip.
    expect(splitMessage(packMessage('', [files[0]]))).toEqual({ text: '', files: [files[0]] })
    expect(splitMessage('hello <b>there</b>')).toEqual({ text: 'hello <b>there</b>', files: [] })
  })
})

describe('pictures sent to vision models', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'hermione-img-'))
    process.env.HERMIONE_CONFIG_DIR = dir
  })
  afterAll(() => {
    delete process.env.HERMIONE_CONFIG_DIR
    rmSync(dir, { recursive: true, force: true })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('stores a picture once, by content hash, and refuses odd names', () => {
    const a = saveImage(PNG)
    expect(a).toMatch(/^[a-f0-9]{24}\.png$/)
    expect(saveImage(PNG)).toBe(a)
    expect(readImage(a)?.mime).toBe('image/png')
    expect(readImage('../providers.json')).toBeNull()
    expect(() => saveImage('data:text/html;base64,PGI+')).toThrow()
  })

  it('resends only the latest pictures; older ones become a note', () => {
    const name = saveImage(PNG)
    const msgs: ChatMessage[] = [
      { role: 'user', content: 'first', images: [name] },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'second', images: [name] },
      { role: 'user', content: 'third', images: [name, 'aaaaaaaaaaaaaaaaaaaaaaaa.png'] },
    ]
    const out = withImagePayloads(msgs)
    expect(out[0].imageData).toBeUndefined()
    expect(out[0].content).toContain('attached earlier')
    expect(out[0]).not.toHaveProperty('images')
    expect(out[2].imageData).toHaveLength(1)
    expect(out[3].imageData).toHaveLength(1)
    expect(out[3].content).toContain('1 attached image is missing')
  })

  it('sends pictures as OpenAI image_url content parts', async () => {
    const name = saveImage(PNG)
    let sent: any
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        sent = JSON.parse(String(init.body))
        return new Response(JSON.stringify({ choices: [{ message: { content: 'a dot' } }] }), {
          headers: { 'content-type': 'application/json' },
        })
      }),
    )
    const turn = await openaiChat(
      { baseUrl: 'http://127.0.0.1:9/v1', model: 'vision', messages: [{ role: 'user', content: 'what is this?', images: [name] }] },
      () => {},
    )
    expect(turn.content).toBe('a dot')
    expect(sent.messages[0].content).toEqual([
      { type: 'text', text: 'what is this?' },
      { type: 'image_url', image_url: { url: PNG } },
    ])
  })
})
