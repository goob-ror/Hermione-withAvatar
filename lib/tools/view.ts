import { readFileSync, statSync } from 'fs'
import path from 'path'
import type { ToolDef } from '@/lib/agent/types'
import { displayPath, resolveAllowed } from '@/lib/agent/paths'
import { saveImage } from '@/lib/agent/images'

/**
 * Look at local pictures with her own eyes (her vision model): rendered
 * document pages, screenshots, charts she made. The images arrive right after
 * this tool's result as a picture message. Read-only.
 */
const MAX = 6
const MAX_BYTES = 8 * 1024 * 1024
const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }

export const imageView: ToolDef = {
  name: 'image_view',
  description:
    `Look at up to ${MAX} local images (PNG, JPEG, WebP, GIF) inside the agent root or a granted folder — e.g. the page previews of a document you made, to check its layout before you hand it over. ` +
    'The pictures are shown to you right after this result. Needs a model that can see images.',
  group: 'shell',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      paths: { type: 'array', items: { type: 'string' }, description: `Image file paths (at most ${MAX})` },
    },
    required: ['paths'],
  },
  async run(args) {
    const list: string[] = Array.isArray(args.paths) ? args.paths.map(String) : typeof args.paths === 'string' ? [args.paths] : []
    if (!list.length) return { ok: false, output: 'give at least one image path' }
    const names: string[] = []
    const lines: string[] = []
    for (const p of list.slice(0, MAX)) {
      let abs: string
      try {
        abs = resolveAllowed(p, { need: 'read' })
      } catch (err: any) {
        lines.push(`- ${p}: ${err?.message ?? err}`)
        continue
      }
      const type = TYPES[path.extname(abs).toLowerCase()]
      if (!type) {
        lines.push(`- ${displayPath(abs)}: not a PNG, JPEG, WebP or GIF`)
        continue
      }
      try {
        if (statSync(abs).size > MAX_BYTES) {
          lines.push(`- ${displayPath(abs)}: larger than 8 MB`)
          continue
        }
        names.push(saveImage(`data:${type};base64,${readFileSync(abs).toString('base64')}`))
        lines.push(`- ${displayPath(abs)}: attached`)
      } catch (err: any) {
        lines.push(`- ${displayPath(abs)}: ${err?.message ?? err}`)
      }
    }
    if (list.length > MAX) lines.push(`(only the first ${MAX} were attached)`)
    return {
      ok: names.length > 0,
      output: `${names.length} image${names.length === 1 ? '' : 's'} attached below:\n${lines.join('\n')}`,
      ...(names.length ? { images: names } : {}),
    }
  },
}
