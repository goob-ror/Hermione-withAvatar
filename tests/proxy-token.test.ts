import { afterEach, describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { proxy } from '@/proxy'

const TOKEN = 'a'.repeat(64)
const req = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(`http://127.0.0.1:3210${path}`, { headers: { host: '127.0.0.1:3210', ...headers } })

describe('desktop access token', () => {
  afterEach(() => {
    delete process.env.HERMIONE_ACCESS_TOKEN
  })

  it('changes nothing when no token is set (pnpm dev)', () => {
    const res = proxy(req('/api/sessions'))
    expect(res.status).toBe(200)
    expect(res.headers.get('x-middleware-next')).toBe('1')
  })

  it('refuses the API and pages without the token', () => {
    process.env.HERMIONE_ACCESS_TOKEN = TOKEN
    expect(proxy(req('/api/sessions')).status).toBe(401)
    expect(proxy(req('/')).status).toBe(401)
    expect(proxy(req('/api/sessions', { 'x-hermione-token': 'b'.repeat(64) })).status).toBe(401)
    expect(proxy(req('/api/sessions', { cookie: `hermione_session=${TOKEN.slice(1)}` })).status).toBe(401)
  })

  it('lets the app window in with its cookie, and tools with the header', () => {
    process.env.HERMIONE_ACCESS_TOKEN = TOKEN
    expect(proxy(req('/api/sessions', { cookie: `hermione_session=${TOKEN}` })).headers.get('x-middleware-next')).toBe('1')
    expect(proxy(req('/api/sessions', { 'x-hermione-token': TOKEN })).headers.get('x-middleware-next')).toBe('1')
  })

  it('swaps a one-time ?hermione_token for a cookie and a clean URL', () => {
    process.env.HERMIONE_ACCESS_TOKEN = TOKEN
    const res = proxy(req(`/?hermione_token=${TOKEN}`))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('http://127.0.0.1:3210/')
    expect(res.headers.get('set-cookie')).toMatch(/hermione_session=a{64}.*HttpOnly/i)
    expect(proxy(req('/?hermione_token=wrong')).status).toBe(401)
  })

  it('keeps the Google sign-in callback reachable', () => {
    process.env.HERMIONE_ACCESS_TOKEN = TOKEN
    expect(proxy(req('/api/google/callback?code=x')).headers.get('x-middleware-next')).toBe('1')
  })
})
