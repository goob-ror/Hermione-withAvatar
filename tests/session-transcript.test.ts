import { describe, expect, it } from 'vitest'
import { transcriptFromHistory } from '@/lib/agent/session'
import type { ChatMessage } from '@/lib/agent/types'

const call = (id: string) => [{ id, function: { name: 'fs_write', arguments: {} } }] as ChatMessage['tool_calls']

describe('saved chats show like the live view', () => {
  it('one bubble per turn; what she said before tool calls becomes notes', () => {
    const history: ChatMessage[] = [
      { role: 'user', content: 'build the router', at: 1 },
      { role: 'assistant', content: 'Let me check what exists:', tool_calls: call('a'), at: 2 },
      { role: 'tool', content: 'ok', tool_call_id: 'a', at: 3 } as ChatMessage,
      { role: 'assistant', content: '', tool_calls: call('b'), at: 4 },
      { role: 'tool', content: 'ok', tool_call_id: 'b', at: 5 } as ChatMessage,
      { role: 'user', content: 'TOOL RESULT — fs_write\ncreated x', at: 6 },
      { role: 'assistant', content: 'Perfect! Now the server:', tool_calls: call('c'), at: 7 },
      { role: 'tool', content: 'ok', tool_call_id: 'c', at: 8 } as ChatMessage,
      { role: 'assistant', content: 'Done — the router is ready.', model: 'm1', at: 9 },
      { role: 'user', content: 'thanks', at: 10 },
      { role: 'assistant', content: 'Any time.', at: 11 },
    ]
    const t = transcriptFromHistory(history, 'fallback')
    expect(t.map((m) => m.role)).toEqual(['user', 'agent', 'user', 'agent'])
    expect(t[1]).toMatchObject({
      text: 'Done — the router is ready.',
      notes: ['Let me check what exists:', 'Perfect! Now the server:'],
      modelUsed: 'm1',
      time: new Date(2).toISOString(),
    })
    expect(t[3]).toMatchObject({ text: 'Any time.', modelUsed: 'fallback' })
    expect(t[3].notes).toBeUndefined()
  })

  it('a turn stopped mid-work still keeps its notes', () => {
    const t = transcriptFromHistory([
      { role: 'user', content: 'go', at: 1 },
      { role: 'assistant', content: 'Let me look:', tool_calls: call('a'), at: 2 },
    ])
    expect(t[1]).toMatchObject({ role: 'agent', text: '', notes: ['Let me look:'] })
  })
})
