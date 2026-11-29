/**
 * Text attachments ride inside the user's message as tagged blocks:
 *
 *   what you typed
 *
 *   <attachment name="pasted1.txt">
 *   …the pasted text…
 *   </attachment>
 *
 * One string, so the model reads it, sessions save it and Retry resends it with
 * no extra plumbing; the chat splits it back out to show a chip instead of a
 * wall of text. Shared by the browser and the server — no Node imports.
 */

export interface TextAttachment {
  name: string
  text: string
}

const BLOCK = /\n*<attachment name="([^"\n]{1,120})">\n([\s\S]*?)\n<\/attachment>/g

/** File names stay simple so they can't break out of the tag. */
export function safeAttachmentName(name: string): string {
  const clean = name.replace(/["\n\r<>]/g, '').trim().slice(0, 120)
  return clean || 'attachment.txt'
}

/** The text plus its attachments, as the single message the model gets. */
export function packMessage(text: string, files: TextAttachment[]): string {
  const blocks = files.map((f) => `<attachment name="${safeAttachmentName(f.name)}">\n${f.text.replace(/\r\n/g, '\n')}\n</attachment>`)
  return [text.trim(), ...blocks].filter(Boolean).join('\n\n')
}

/** Split a message back into what you typed and its attachments. */
export function splitMessage(content: string): { text: string; files: TextAttachment[] } {
  const files: TextAttachment[] = []
  const text = content.replace(BLOCK, (_m, name: string, body: string) => {
    files.push({ name, text: body })
    return ''
  })
  return { text: files.length ? text.trim() : content, files }
}

const CODE_LINE = /[{}();=<>[\]$]|^\s{2,}\S|^\s*(\/\/|#|--|import |from |export |def |class |function |const |let |var |if |for |return )/

/** Fraction of non-blank lines that look like code or shell. */
export function codeScore(text: string): number {
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return 0
  return lines.filter((l) => CODE_LINE.test(l)).length / lines.length
}

/**
 * Does this paste belong in a file chip rather than the input box?
 * Long text always; shorter text when it is clearly code, logs or shell output.
 */
export function shouldAttachPaste(text: string): boolean {
  const lines = text.split(/\r?\n/).length
  if (text.length >= 1500 || lines >= 25) return true
  return lines >= 10 && codeScore(text) >= 0.5
}

/** "pasted1.txt", "pasted2.txt", … — the next free name. */
export function nextPastedName(taken: string[]): string {
  let n = 1
  while (taken.includes(`pasted${n}.txt`)) n++
  return `pasted${n}.txt`
}
