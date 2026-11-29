import { NextRequest, NextResponse } from 'next/server'
import { allProviderModels } from '@/lib/agent/discovery'
import { activeProviderId } from '@/lib/agent/providers'

/**
 * GET /api/models/available[?refresh=1]
 * Every configured provider with the models it currently serves, fetched
 * in parallel. Powers the grouped model picker in the composer.
 */
export async function GET(req: NextRequest) {
  const force = new URL(req.url).searchParams.has('refresh')
  const groups = await allProviderModels(force)
  return NextResponse.json({ activeId: activeProviderId(), groups })
}
