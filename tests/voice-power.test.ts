import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// Never reach the real voice service: an unused port (connection refused at once).
// Set before the modules load, since they read it once.
process.env.VOXCPM_PORT = '1'
let vox: typeof import('@/lib/tts/voxcpm')
let route: typeof import('@/app/api/voice/power/route')
beforeAll(async () => {
  vox = await import('@/lib/tts/voxcpm')
  route = await import('@/app/api/voice/power/route')
})
afterAll(() => vox.voxResume(false))

const post = (body: object) =>
  route.POST(new Request('http://127.0.0.1/api/voice/power', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as any)

describe('pausing the voice for games', () => {
  it('suspend keeps it unloaded and reported as paused; resume allows it again', async () => {
    await vox.voxSuspend('a game is running')
    expect(vox.voxPausedReason()).toBe('a game is running')
    expect(await vox.voxPeek()).toMatchObject({ state: 'idle', error: 'paused: a game is running' })
    // Asking for the voice (e.g. a thinking line) must not start it while paused.
    expect(await vox.voxHealth()).toMatchObject({ state: 'idle', error: 'paused: a game is running' })
    vox.voxResume(false)
    expect(vox.voxPausedReason()).toBeNull()
  })

  it('the power route: suspend, wake is ignored while paused, resume clears it', async () => {
    let res = await post({ action: 'suspend', reason: 'a game or fullscreen app is running' })
    expect((await res.json()).paused).toBe('a game or fullscreen app is running')
    res = await post({ action: 'wake' })
    expect((await res.json()).paused).toBe('a game or fullscreen app is running')
    res = await post({ action: 'unload' })
    expect((await res.json()).paused).toBe('a game or fullscreen app is running')
    res = await post({ action: 'resume', preload: false })
    expect((await res.json()).paused).toBeNull()
    expect((await (await route.GET()).json()).paused).toBeNull()
  })

  it('rejects unknown actions', async () => {
    expect((await post({ action: 'explode' })).status).toBe(400)
  })
})
