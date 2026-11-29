import { NextResponse, type NextRequest } from 'next/server'

/**
 * Request guard for Hermione's API (Next 16 `proxy`, formerly middleware).
 *
 * Hermione listens on localhost and its API can run shell commands, write
 * files and change providers. Any web page you visit — or a page rendered in
 * the preview — could otherwise send requests to it. This refuses:
 *
 *  1. Wrong Host (DNS rebinding): an attacker's domain re-pointed at 127.0.0.1
 *     looks "same-origin" to its own scripts. Only loopback hosts are served,
 *     plus HERMIONE_ALLOWED_HOSTS (comma-separated) for deliberate LAN use.
 *  2. Opaque origins (`Origin: null`): sandboxed preview frames, data:/file: pages.
 *  3. Cross-origin writes: POST/PUT/PATCH/DELETE whose Origin is another site
 *     (including another port on localhost).
 *  4. Cross-site background reads: fetch/img/script GETs from other sites.
 *     Top-level navigations stay allowed (the Google OAuth callback is one).
 *
 * Requests without browser headers (curl, server-to-server) pass: they are
 * not driven by a web page.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

function hostname(hostHeader: string): string {
  // "[::1]:3000" → "[::1]", "localhost:3000" → "localhost"
  if (hostHeader.startsWith('[')) return hostHeader.slice(0, hostHeader.indexOf(']') + 1).toLowerCase()
  return hostHeader.split(':')[0].toLowerCase()
}

function allowedHost(hostHeader: string): boolean {
  const name = hostname(hostHeader)
  if (LOOPBACK.has(name)) return true
  const extra = (process.env.HERMIONE_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
  return extra.includes(name) || extra.includes(hostHeader.toLowerCase())
}

/**
 * Desktop app: a random token minted per launch (HERMIONE_ACCESS_TOKEN). The
 * app's window carries it as an HttpOnly cookie; anything else on this PC —
 * scripts, other programs, a browser tab without it — is refused, even with no
 * browser headers at all. Unset (pnpm dev / start) → no token check.
 */
export const TOKEN_COOKIE = 'hermione_session'
export const TOKEN_PARAM = 'hermione_token'
/** Reached by Google in your browser during sign-in; guarded by OAuth's own state. */
const TOKEN_FREE = new Set(['/api/google/callback'])

/** Same-length comparison in constant time (no early exit on the first difference). */
function sameToken(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export function proxy(req: NextRequest) {
  // Logged so a blocked attack — or a wrongly blocked legitimate call — is visible.
  const refuse = (reason: string, status = 403) => {
    console.warn(
      `[proxy] refused ${req.method} ${req.nextUrl.pathname}: ${reason}` +
        ` (origin=${req.headers.get('origin') ?? '-'}, site=${req.headers.get('sec-fetch-site') ?? '-'})`,
    )
    return NextResponse.json({ error: `request refused: ${reason}` }, { status })
  }

  const host = req.headers.get('host') ?? ''
  if (!allowedHost(host)) return refuse(`host "${host}" is not allowed`)

  const token = process.env.HERMIONE_ACCESS_TOKEN
  if (token) {
    // "Open in browser" from the tray: ?hermione_token=… once → cookie, then a clean URL.
    const offered = req.nextUrl.searchParams.get(TOKEN_PARAM)
    if (offered !== null) {
      if (!sameToken(offered, token)) return refuse('wrong access token', 401)
      // Rebuilt from the Host header: nextUrl reports 127.0.0.1 as "localhost", a
      // different origin where the cookie just set would not apply.
      const params = new URLSearchParams(req.nextUrl.search)
      params.delete(TOKEN_PARAM)
      const query = params.toString()
      const clean = new URL(`${req.nextUrl.pathname}${query ? `?${query}` : ''}`, `${req.nextUrl.protocol}//${host}`)
      const res = NextResponse.redirect(clean)
      res.cookies.set(TOKEN_COOKIE, token, { httpOnly: true, sameSite: 'strict', path: '/' })
      return res
    }
    const presented = req.cookies.get(TOKEN_COOKIE)?.value ?? req.headers.get('x-hermione-token') ?? ''
    if (!TOKEN_FREE.has(req.nextUrl.pathname) && !sameToken(presented, token)) {
      return req.nextUrl.pathname.startsWith('/api/')
        ? refuse('missing or wrong access token (open Hermione from her app)', 401)
        : new NextResponse('Hermione is running in her desktop app. Open her from the app or its tray icon.', {
            status: 401,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          })
    }
  }

  const origin = req.headers.get('origin')
  const site = req.headers.get('sec-fetch-site') // same-origin | same-site | cross-site | none
  const mode = req.headers.get('sec-fetch-mode') // navigate | cors | no-cors | …
  const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(req.method)

  if (origin === 'null') return refuse('opaque origin (sandboxed page)')

  if (origin) {
    let originHost = ''
    try {
      originHost = new URL(origin).host
    } catch {
      return refuse('malformed Origin')
    }
    if (originHost !== host && (unsafe || mode !== 'navigate')) return refuse('cross-origin request')
  }

  if ((site === 'cross-site' || site === 'same-site') && mode !== 'navigate') {
    return refuse(`${site} request`)
  }
  if (unsafe && site && site !== 'same-origin' && site !== 'none') {
    return refuse(`${site} write`)
  }

  return NextResponse.next()
}

export const config = {
  // The API, plus pages (for the desktop token); never static build files.
  matcher: ['/api/:path*', '/((?!_next/static|_next/image|favicon|live2d/).*)'],
}
