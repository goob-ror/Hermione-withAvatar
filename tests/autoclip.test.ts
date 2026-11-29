import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, describe, expect, it } from 'vitest'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hermione-autoclip-'))
process.env.HERMIONE_CONFIG_DIR = path.join(tmp, 'config')
const realAutoclip = process.env.AUTOCLIP_DIR || path.join(os.homedir(), 'Documents', 'Projects', 'Tools', 'AutoClip')

// A fake AutoClip install and data folder.
const fakeDir = path.join(tmp, 'AutoClip')
const exe = process.platform === 'win32' ? path.join(fakeDir, '.venv', 'Scripts', 'autoclip.exe') : path.join(fakeDir, '.venv', 'bin', 'autoclip')
fs.mkdirSync(path.dirname(exe), { recursive: true })
fs.writeFileSync(exe, '')
process.env.AUTOCLIP_DIR = fakeDir
process.env.AUTOCLIP_HOME = path.join(tmp, 'home')
const exports = path.join(tmp, 'home', 'exports', 'job1')
fs.mkdirSync(exports, { recursive: true })
const clipFile = path.join(exports, 'best-moment_9x16.mp4')
fs.writeFileSync(clipFile, Buffer.alloc(2048, 1))
const outside = path.join(tmp, 'elsewhere.mp4')
fs.writeFileSync(outside, 'x')

import { autoclipCommand, autoclipConnector, autoclipFile } from '@/lib/capabilities/autoclip'
import { autoclipRecommended, recommendedList } from '@/lib/capabilities/defaults'
import { clipShow, clipUpload, clipUrl } from '@/lib/tools/clip'
import { describeTool } from '@/lib/agent/stepText'
import { toolsFor } from '@/lib/tools'
import { GET } from '@/app/api/media/autoclip/route'
import { NextRequest } from 'next/server'

afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe('finding AutoClip', () => {
  it('finds the autoclip program and runs it as an MCP server', () => {
    expect(autoclipCommand()).toBe(exe)
    expect(autoclipConnector()).toEqual({ command: exe, args: ['mcp'] })
    expect(autoclipCommand(path.join(tmp, 'missing'))).toBeNull()
  })

  it('is a recommended default connector only when installed', () => {
    expect(autoclipRecommended()).toMatchObject({ ref: 'connector:autoclip', title: 'AutoClip', byDefault: true, connector: { transport: 'stdio', command: exe, args: ['mcp'] } })
    expect(recommendedList().some((r) => r.ref === 'connector:autoclip')).toBe(true)
  })

  it('is added as a connector once; removing it sticks', async () => {
    const { updateCapabilities, loadCapabilities } = await import('@/lib/capabilities/store')
    const { ensureDefaults } = await import('@/lib/capabilities/defaults')
    const { removeConnector } = await import('@/lib/capabilities/connectors')
    // Already seeded: only the AutoClip step runs (no hosted connectors dialled).
    updateCapabilities((d) => {
      d.defaultsSeeded = true
      d.seenMarketplaces = ['claude-plugins-official', 'anthropic-skills', 'hermes']
    })
    await ensureDefaults()
    const c = loadCapabilities().connectors.find((x) => x.command === exe)
    expect(c).toMatchObject({ id: 'autoclip', label: 'AutoClip', transport: 'stdio', args: ['mcp'], source: 'default' })
    await removeConnector('autoclip')
    await ensureDefaults()
    expect(loadCapabilities().connectors.some((x) => x.command === exe)).toBe(false)
    expect(loadCapabilities().seenDefaults).toContain('autoclip')
  })

  it('only accepts MP4s inside the exports folder', () => {
    expect(autoclipFile(clipFile)).toBe(fs.realpathSync(clipFile))
    expect(autoclipFile(outside)).toBeNull()
    expect(autoclipFile(path.join(exports, '..', '..', '..', 'elsewhere.mp4'))).toBeNull()
    expect(autoclipFile(path.join(exports, 'nope.mp4'))).toBeNull()
    expect(autoclipFile(path.join(exports))).toBeNull()
    expect(autoclipFile('')).toBeNull()
  })
})

describe('Content Forge tools', () => {
  it('clip_render is gone; clip_show and clip_upload are Forge tools', () => {
    const names = toolsFor('forge').map((t) => t.name)
    expect(names).not.toContain('clip_render')
    expect(names).toEqual(expect.arrayContaining(['clip_show', 'clip_upload', 'video_search']))
  })

  it('clip_show puts AutoClip clips in the chat and skips anything else', async () => {
    const events: any[] = []
    const r = await clipShow.run(
      { clips: [{ file: clipFile, title: 'Best moment', seconds: 42.4, note: 'Chat spiked 8x' }, { file: outside, title: 'Nope' }] },
      { sessionId: 's', emit: (e: any) => events.push(e) } as any,
    )
    expect(r.ok).toBe(true)
    expect(r.output).toMatch(/Showing 1 clip/)
    expect(r.output).toMatch(/Skipped/)
    expect(events).toEqual([
      { type: 'clip_ready', id: fs.realpathSync(clipFile), title: 'Best moment', duration: 42.4, video: clipUrl(fs.realpathSync(clipFile)), note: 'Chat spiked 8x' },
    ])
    expect(describeTool('clip_show', { clips: [{}, {}] }, false)).toBe('Showing 2 clips')
  })

  it('clip_show fails when no file is an AutoClip clip', async () => {
    const r = await clipShow.run({ clips: [{ file: outside }] }, { sessionId: 's', emit: () => {} } as any)
    expect(r.ok).toBe(false)
  })

  it('clip_upload refuses files outside AutoClip exports', async () => {
    const r = await clipUpload.run({ file: outside, platform: 'youtube' }, { sessionId: 's', emit: () => {} } as any)
    expect(r).toMatchObject({ ok: false })
    expect(r.output).toMatch(/not an AutoClip clip/)
  })
})

describe('/api/media/autoclip', () => {
  const get = (file: string, headers: Record<string, string> = {}) =>
    GET(new NextRequest(`http://localhost${clipUrl(file)}`, { headers }))

  it('streams a clip, with ranges for seeking', async () => {
    const full = await get(clipFile)
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('video/mp4')
    expect(full.headers.get('content-length')).toBe('2048')
    const part = await get(clipFile, { range: 'bytes=0-99' })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 0-99/2048')
    expect((await part.arrayBuffer()).byteLength).toBe(100)
  })

  it('404s anything outside the exports folder', async () => {
    expect((await get(outside)).status).toBe(404)
    expect((await get(path.join(tmp, 'config', 'capabilities.json'))).status).toBe(404)
  })
})

/* The real AutoClip, when it is installed on this machine: list its tools through Hermione's connector code. */
const real = process.platform === 'win32' ? path.join(realAutoclip, '.venv', 'Scripts', 'autoclip.exe') : path.join(realAutoclip, '.venv', 'bin', 'autoclip')
describe.skipIf(!fs.existsSync(real))('the real AutoClip MCP server', () => {
  it('connects and exposes its tools, read-only ones without approval', async () => {
    const { startConnector, stopConnector } = await import('@/lib/capabilities/connectors')
    await startConnector({ id: 'autoclip', label: 'AutoClip', transport: 'stdio', command: real, args: ['mcp'], enabled: true, source: 'default', addedAt: 1 })
    try {
      const tools = Object.fromEntries(toolsFor('forge').filter((t) => t.name.startsWith('mcp__autoclip__')).map((t) => [t.name.slice('mcp__autoclip__'.length), t]))
      expect(Object.keys(tools)).toEqual(expect.arrayContaining(['autoclip_status', 'clip_video', 'clip_job_status', 'list_jobs', 'list_clips', 'export_clip', 'cancel_job']))
      expect(tools.list_clips.tier).toBe('auto')
      expect(tools.clip_job_status.tier).toBe('auto')
      expect(tools.clip_video.tier).toBe('confirm')
      expect(tools.clip_video.defaultPolicy).toBe('judge')
      const bad = await tools.clip_video.run({ source: path.join(tmp, 'missing.mp4') }, { sessionId: 's', emit: () => {} } as any)
      expect(bad.output).toMatch(/No such file/)
    } finally {
      await stopConnector('autoclip')
    }
  }, 60_000)
})
