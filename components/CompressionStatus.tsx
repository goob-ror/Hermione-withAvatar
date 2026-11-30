/**
 * Context compression notification and manual trigger
 */

'use client'

import { useEffect, useState } from 'react'
import { Zap, Loader2 } from 'lucide-react'

export interface CompressionStatusProps {
  sessionId: string
}

interface CompressionState {
  needed: boolean
  isCompressing: boolean
  lastCompression?: {
    messagesCompressed: number
    messagesKept: number
    tokensBeforeCompression: number
    tokensAfterCompression: number
  }
}

export function CompressionStatus({ sessionId }: CompressionStatusProps) {
  const [state, setState] = useState<CompressionState | null>(null)
  const [loading, setLoading] = useState(false)

  // Check compression status periodically
  useEffect(() => {
    const checkStatus = async () => {
      try {
        const res = await fetch(`/api/agent/context?sessionId=${sessionId}`)
        if (res.ok) {
          const data = await res.json()
          setState(data)
        }
      } catch (err) {
        console.error('Failed to check compression status:', err)
      }
    }

    checkStatus()
    const interval = setInterval(checkStatus, 30_000) // Check every 30 seconds

    return () => clearInterval(interval)
  }, [sessionId])

  const handleCompress = async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/agent/context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      })

      if (res.ok) {
        const data = await res.json()
        setState({
          needed: false,
          isCompressing: false,
          lastCompression: data.result,
        })
      }
    } catch (err) {
      console.error('Compression failed:', err)
    } finally {
      setLoading(false)
    }
  }

  if (!state) return null

  if (state.isCompressing) {
    return (
      <div className="compression-status compressing">
        <Loader2 className="size-3.5 animate-spin" />
        <span>Compressing context...</span>
      </div>
    )
  }

  if (state.needed) {
    return (
      <div className="compression-status needed">
        <Zap className="size-3.5" />
        <span>Context is getting large</span>
        <button
          type="button"
          className="compression-trigger"
          onClick={handleCompress}
          disabled={loading}
        >
          {loading ? 'Compressing...' : 'Compress Now'}
        </button>
      </div>
    )
  }

  if (state.lastCompression) {
    const saved = state.lastCompression.tokensBeforeCompression - state.lastCompression.tokensAfterCompression
    const percentage = Math.round((saved / state.lastCompression.tokensBeforeCompression) * 100)
    
    return (
      <div className="compression-status compressed">
        <Zap className="size-3.5" />
        <span>Context compressed ({percentage}% saved)</span>
      </div>
    )
  }

  return null
}
