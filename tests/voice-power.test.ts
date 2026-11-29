import { afterAll, describe, expect, it } from 'vitest'

// Never reach the real voice service: an unused port (connection refused at once).
process.env.VOXCPM_PORT = '1'
const { voxHealth, voxPausedReason, voxPeek, voxResume, voxSuspend } = await import('@/lib/tts/voxcpm')
const { POST, GET } = await import('@/app/api/voice/power/route')

const post = (body: object) =>
  POST(new Request('http://127.0.0.1/api/voice/power', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as any)

afterAll(() => voxResume(false))

describe('pausing the voice for games', () => {
  it('suspend keeps it unloaded and reported as paused; resume allows it again', async () => {
    await voxSuspend('a game is running')
    expect(voxPausedReason()).toBe('a game is running')
    expect(await voxPeek()).toMatchObject({ state: 'idle', error: 'paused: a game is running' })
    // Asking for the voice (e.g. a thinking line) must not start it while paused.
    expect(await voxHealth()).toMatchObject({ state: 'idle', error: 'paused: a game is running' })
    voxResume(false)
    expect(voxPausedReason()).toBeNull()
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
    expect((await (await GET()).json()).paused).toBeNull()
  })

  it('rejects unknown actions', async () => {
    expect((await post({ action: 'explode' })).status).toBe(400)
  })
})
