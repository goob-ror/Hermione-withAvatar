import fs from 'fs'
import path from 'path'
import type { ToolDef } from '@/lib/agent/types'
import { autoclipExportsDir, autoclipFile } from '@/lib/capabilities/autoclip'
import { agentAttachFile, agentOpen, liveAvailable } from '@/lib/browser/live'

/**
 * Clips come from AutoClip (its MCP tools: mcp__autoclip__clip_video,
 * clip_job_status, list_clips…). These two tools put a finished clip in front
 * of the operator: clip_show plays it in the chat, clip_upload attaches it on
 * the platform's upload page.
 */

const MAX_SHOWN = 12

export function clipUrl(file: string): string {
  return `/api/media/autoclip?file=${encodeURIComponent(file)}`
}

export const clipShow: ToolDef = {
  name: 'clip_show',
  description:
    'Show finished AutoClip clips in the chat as video players (with a download button). Pass each clip\'s local MP4 path from list_clips / clip_job_status, with its title and length. ' +
    'Show the clips you recommend after a clip job is done, best first.',
  group: 'browse',
  tier: 'auto',
  parameters: {
    type: 'object',
    properties: {
      clips: {
        type: 'array',
        description: `The clips to show (1–${MAX_SHOWN})`,
        items: {
          type: 'object',
          properties: {
            file: { type: 'string', description: 'The local MP4 path AutoClip gave' },
            title: { type: 'string' },
            seconds: { type: 'number', description: 'Length in seconds (optional)' },
            note: { type: 'string', description: 'One short line: the hook or why it works (optional)' },
          },
          required: ['file'],
        },
      },
    },
    required: ['clips'],
  },
  async run(args, ctx) {
    const list = Array.isArray(args.clips) ? args.clips.slice(0, MAX_SHOWN) : []
    if (!list.length) return { ok: false, output: 'clips must be a list of {file, title?, seconds?}' }
    const shown: string[] = []
    const missing: string[] = []
    for (const c of list as Record<string, unknown>[]) {
      const file = autoclipFile(String(c.file ?? ''))
      if (!file) {
        missing.push(String(c.file ?? '(no file)'))
        continue
      }
      const title = String(c.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 100) || path.basename(file, '.mp4')
      const seconds = Number(c.seconds)
      ctx.emit({
        type: 'clip_ready',
        id: file,
        title,
        duration: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
        video: clipUrl(file),
        note: c.note ? String(c.note).slice(0, 200) : undefined,
      })
      shown.push(title)
    }
    if (!shown.length) return { ok: false, output: `None of those are AutoClip clips (MP4 files under ${autoclipExportsDir()}): ${missing.join(', ')}` }
    return {
      ok: true,
      output:
        `Showing ${shown.length} clip${shown.length === 1 ? '' : 's'} in the chat: ${shown.join('; ')}.` +
        (missing.length ? `\nSkipped (not an AutoClip clip): ${missing.join(', ')}` : ''),
    }
  },
}

const UPLOAD_PAGES: Record<string, string> = {
  youtube: 'https://www.youtube.com/upload',
  tiktok: 'https://www.tiktok.com/tiktokstudio/upload?from=webapp',
}

export const clipUpload: ToolDef = {
  name: 'clip_upload',
  description:
    'Assisted upload of a finished AutoClip clip: opens the platform\'s upload page (YouTube Shorts or TikTok) in the operator\'s live browser, where they are signed in, and attaches the clip file. ' +
    'Then fill the title/description fields with page_act from your package, and STOP — never click Publish/Post; tell the operator to review and publish. ' +
    'For Instagram it opens the site and gives the operator the file location. Needs the operator\'s approval.',
  group: 'browse',
  tier: 'confirm',
  parameters: {
    type: 'object',
    properties: {
      file: { type: 'string', description: 'The clip\'s local MP4 path from AutoClip (list_clips)' },
      platform: { type: 'string', enum: ['youtube', 'tiktok', 'instagram'] },
    },
    required: ['file', 'platform'],
  },
  async run(args, ctx) {
    const file = autoclipFile(String(args.file ?? '').trim())
    if (!file || !fs.existsSync(file)) return { ok: false, output: `not an AutoClip clip — pass an MP4 path under ${autoclipExportsDir()} from list_clips` }
    if (!liveAvailable()) return { ok: false, output: 'the live browser is not available, so uploads must be done by hand' }
    const platform = String(args.platform ?? '')

    if (platform === 'instagram') {
      const r = await agentOpen(ctx.sessionId, 'https://www.instagram.com/')
      ctx.emit({ type: 'preview_ready', url: 'https://www.instagram.com/', title: 'Instagram', textLength: 0 })
      return {
        ok: r.ok,
        output:
          `Opened Instagram in the preview. Instagram has no direct upload page, so the operator clicks Create → Post and picks the clip:\n${file}\n` +
          '(Reels must be 9:16.)',
      }
    }
    const url = UPLOAD_PAGES[platform]
    if (!url) return { ok: false, output: 'platform must be youtube, tiktok or instagram' }
    const r = await agentAttachFile(ctx.sessionId, url, file)
    ctx.emit({ type: 'preview_ready', url, title: platform === 'youtube' ? 'YouTube upload' : 'TikTok upload', textLength: 0 })
    return {
      ok: r.ok,
      output: r.ok
        ? `${r.output}\n\nNext: fill the title and description from your package with page_act, then STOP and ask the operator to check and press Publish themselves.`
        : r.output,
    }
  },
}
