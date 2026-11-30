/**
 * Inline code completion ("ghost text") for the editor.
 *
 * A chat model (the "autocomplete" helper: a fast cloud model now, a local one
 * later) gets the code before and after the cursor and must reply with only
 * the text to insert. The reply is then cleaned of the usual chat-model habits
 * (code fences, repeating the line it was given, re-writing what follows the
 * cursor) and cut to a short, natural end.
 */

export const PREFIX_CHARS = 6000
export const SUFFIX_CHARS = 2000
export const MAX_LINES = 12
export const CURSOR = '<|CURSOR|>'

export const COMPLETION_SYSTEM = [
  'You are an inline code completion engine inside a code editor, like the grey suggestions in VS Code.',
  `You get one file with the cursor marked ${CURSOR}. Reply with ONLY the exact text to insert at the cursor.`,
  'Rules:',
  '- No explanations, no markdown, no code fences, no quotes around the answer.',
  '- Never repeat code that is already before the cursor, and never re-write code that comes after it.',
  '- Continue naturally: finish the current word, expression or statement; at most finish the current block. Keep it short (usually one line, at most a few).',
  '- Match the file\'s language, style, indentation and naming. Use only names that exist in the file or are obvious.',
  '- If there is nothing sensible to insert, reply with an empty string.',
].join('\n')

export interface CompletionRequest {
  path: string
  language: string
  prefix: string
  suffix: string
}

/** The user prompt: the file with the cursor marked (prefix/suffix trimmed to budget). */
export function buildCompletionPrompt(r: CompletionRequest): string {
  const prefix = r.prefix.length > PREFIX_CHARS ? r.prefix.slice(-PREFIX_CHARS) : r.prefix
  const suffix = r.suffix.length > SUFFIX_CHARS ? r.suffix.slice(0, SUFFIX_CHARS) : r.suffix
  return `File: ${r.path} (${r.language})\n\n${prefix}${CURSOR}${suffix}`
}

/** Is there any point asking (e.g. not in the middle of a word with text right after the cursor)? */
export function worthCompleting(prefix: string, suffix: string): boolean {
  const line = prefix.slice(prefix.lastIndexOf('\n') + 1)
  const after = suffix.slice(0, suffix.indexOf('\n') === -1 ? suffix.length : suffix.indexOf('\n'))
  if (!line.trim() && !prefix.trim()) return false // empty file
  // Cursor inside a word with more of the word right after it: completing would mangle it.
  if (/\w$/.test(line) && /^\w/.test(after)) return false
  return true
}

/** Clean a model reply into the text to insert (empty = no suggestion). */
export function cleanCompletion(raw: string, r: { prefix: string; suffix: string }): string {
  let text = String(raw ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/\r\n/g, '\n')
  // Fenced block → its body.
  const fence = text.match(/```[\w+#.-]*\n([\s\S]*?)(?:\n```|$)/)
  if (fence) text = fence[1]
  text = text.replace(CURSOR, '')
  if (!text.trim()) return ''

  // The model repeated the current line (or more) before continuing it: drop that echo.
  const line = r.prefix.slice(r.prefix.lastIndexOf('\n') + 1)
  if (line.trim() && text.startsWith(line)) text = text.slice(line.length)
  else if (line.trim() && text.trimStart().startsWith(line.trim()) && line.trim().length > 3) text = text.trimStart().slice(line.trim().length)

  // It re-wrote what already follows the cursor: cut at the overlap.
  const after = r.suffix.trimStart()
  if (after) {
    const probe = after.slice(0, Math.min(40, after.length))
    const at = probe.length >= 4 ? text.indexOf(probe) : -1
    if (at > 0) text = text.slice(0, at)
    else if (at === 0) return ''
  }

  // Short and natural: at most MAX_LINES lines, no trailing blank lines.
  const lines = text.split('\n')
  if (lines.length > MAX_LINES) text = lines.slice(0, MAX_LINES).join('\n')
  text = text.replace(/\s+$/, (m) => (m.includes('\n') && !text.trim().endsWith('{') ? '' : m.replace(/\n+$/, '')))
  return text.trim() ? text : ''
}
