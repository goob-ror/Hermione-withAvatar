import { z } from 'zod'

/** What the code editor reports with a chat message: the file, cursor and selection you're on. */
export const EditorContextSchema = z.object({
  path: z.string().min(1).max(1000),
  language: z.string().max(40).default('plaintext'),
  line: z.number().int().min(1).max(10_000_000),
  column: z.number().int().min(1).max(100_000),
  selection: z.string().max(200_000).optional(),
  dirty: z.boolean().default(false),
})
export type EditorContext = z.infer<typeof EditorContextSchema>

export const MAX_SELECTION_CHARS = 4000

/**
 * A short note appended to the user's message so she knows what they're looking
 * at ("this function", "fix this") without them pasting it. The selection is
 * capped; unsaved edits are flagged (the file on disk is older than the screen).
 */
export function editorNote(c: EditorContext): string {
  const parts = [`[Code editor: ${c.path} (${c.language}), cursor at line ${c.line}, column ${c.column}`]
  if (c.dirty) parts.push('; the editor has unsaved changes, so the file on disk may be older than what they see')
  parts.push('.]')
  const sel = (c.selection ?? '').trim()
  if (sel) {
    const shown = sel.length > MAX_SELECTION_CHARS ? `${sel.slice(0, MAX_SELECTION_CHARS)}\n… (${sel.length - MAX_SELECTION_CHARS} more characters selected)` : sel
    parts.push(`\n[Selected in the editor:]\n\`\`\`${c.language === 'plaintext' ? '' : c.language}\n${shown}\n\`\`\``)
  }
  return parts.join('')
}
