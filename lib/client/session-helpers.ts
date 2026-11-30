/**
 * Client-side session pin handler
 */

export async function toggleSessionPin(sessionId: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/sessions/${sessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pin' }),
    })
    
    if (!res.ok) {
      console.error('Failed to toggle pin:', res.statusText)
      return false
    }
    
    const data = await res.json()
    return data.pinned ?? false
  } catch (err) {
    console.error('Error toggling pin:', err)
    return false
  }
}

/**
 * Sort sessions: pinned first, then by updatedAt
 */
export function sortSessions<T extends { pinned?: boolean; updatedAt: number }>(sessions: T[]): T[] {
  return [...sessions].sort((a, b) => {
    // Pinned sessions first
    if (a.pinned && !b.pinned) return -1
    if (!a.pinned && b.pinned) return 1
    // Then by most recent
    return b.updatedAt - a.updatedAt
  })
}
