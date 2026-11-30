'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { CodeEditor, type EditorContext } from './CodeEditor'
import { Send, Sparkles, FolderOpen, FileText } from 'lucide-react'

interface Message {
  role: 'user' | 'agent'
  text: string
  time: string
}

/**
 * Code mode: file tree + Monaco editor + Hermione chat.
 * Left: project files, middle: editor with tabs, right: Hermione + chat knowing
 * which file and lines you're on.
 */
export function CodeMode({
  sessionId,
  companionState,
  onSendMessage,
  onOpenFolder,
  onOpenFile,
}: {
  sessionId: string
  companionState: 'idle' | 'focused' | 'alert'
  onSendMessage: (text: string, context?: EditorContext) => void
  onOpenFolder?: () => void
  onOpenFile?: () => void
}) {
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [editorContext, setEditorContext] = useState<EditorContext | null>(null)
  const chatEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const send = useCallback(() => {
    if (!input.trim()) return
    const msg: Message = { role: 'user', text: input, time: new Date().toISOString() }
    setMessages((prev) => [...prev, msg])
    onSendMessage(input, editorContext ?? undefined)
    setInput('')
  }, [input, editorContext, onSendMessage])

  return (
    <div className="code-mode-layout">
      {/* Toolbar */}
      <div className="code-toolbar">
        <button className="code-toolbar-btn" onClick={onOpenFolder} title="Open folder">
          <FolderOpen className="size-4" />
          <span>Open Folder</span>
        </button>
        <button className="code-toolbar-btn" onClick={onOpenFile} title="Open file">
          <FileText className="size-4" />
          <span>Open File</span>
        </button>
      </div>

      {/* Editor: file tree + tabs + Monaco (uses existing CodeEditor component) */}
      <div className="code-editor-pane">
        <CodeEditor
          sessionId={sessionId}
          onContext={setEditorContext}
          onClose={() => {
            /* code mode stays open */
          }}
        />
      </div>

      {/* Right sidebar: Hermione + chat */}
      <aside className="code-chat-sidebar">
        {/* Editor context indicator */}
        {editorContext && (
          <div className="code-context-pill">
            <span className="code-context-file">{editorContext.path}</span>
            <span className="code-context-pos">
              Ln {editorContext.line}, Col {editorContext.column}
            </span>
            {editorContext.dirty && <span className="code-context-dirty">•</span>}
          </div>
        )}

        {/* Chat messages */}
        <div className="code-chat-messages">
          {messages.length === 0 && (
            <div className="code-welcome">
              <Sparkles className="code-welcome-icon" />
              <p>I can see your code now.</p>
              <p className="code-welcome-hint">
                Ask me about the file you're editing, request refactors, or flag bugs.
              </p>
            </div>
          )}
          {messages.map((msg, i) => (
            <div key={i} className={`code-message code-message-${msg.role}`}>
              <div className="code-message-text">{msg.text}</div>
            </div>
          ))}
          <div ref={chatEndRef} />
        </div>

        {/* Input */}
        <div className="code-input-container">
          <textarea
            className="code-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
            placeholder="Ask about this file, request changes, or flag issues…"
            rows={2}
          />
          <button className="code-send-button" onClick={send} disabled={!input.trim()}>
            <Send className="size-4" />
          </button>
        </div>
      </aside>

      <style jsx>{`
        .code-mode-layout {
          display: grid;
          grid-template-columns: 1fr 320px;
          grid-template-rows: auto 1fr;
          height: 100%;
          background: #0a0a0b;
          gap: 1px;
        }

        .code-toolbar {
          grid-column: 1 / -1;
          display: flex;
          gap: 0.5rem;
          padding: 0.5rem 1rem;
          background: #131214;
          border-bottom: 1px solid #29272b;
        }

        .code-toolbar-btn {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          padding: 0.5rem 0.75rem;
          background: #1a1a1c;
          border: 1px solid #29272b;
          border-radius: 0.375rem;
          color: #c0c0c0;
          font-size: 0.875rem;
          cursor: pointer;
          transition: all 0.2s;
        }

        .code-toolbar-btn:hover {
          background: #232126;
          border-color: #7ec5d6;
          color: #e0e0e0;
        }

        .code-editor-pane {
          background: #1a1a1c;
          overflow: hidden;
          display: flex;
          flex-direction: column;
        }

        .code-editor-pane > div {
          height: 100%;
        }

        .code-chat-sidebar {
          background: #131214;
          display: flex;
          flex-direction: column;
          border-left: 1px solid #29272b;
        }

        .code-context-pill {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          padding: 0.5rem 1rem;
          background: #1a1a1c;
          border-bottom: 1px solid #29272b;
          font-size: 0.75rem;
          color: #a0a0a0;
        }

        .code-context-file {
          color: #7ec5d6;
          font-weight: 500;
          flex: 1;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .code-context-pos {
          color: #808080;
        }

        .code-context-dirty {
          color: #f0956f;
          font-size: 1.5rem;
          line-height: 0;
        }

        .code-chat-messages {
          flex: 1;
          overflow-y: auto;
          padding: 1rem;
          display: flex;
          flex-direction: column;
          gap: 1rem;
        }

        .code-welcome {
          text-align: center;
          padding: 2rem 1rem;
          color: #808080;
        }

        .code-welcome-icon {
          width: 2rem;
          height: 2rem;
          margin: 0 auto 1rem;
          color: #7ec5d6;
        }

        .code-welcome p {
          margin: 0.5rem 0;
        }

        .code-welcome-hint {
          font-size: 0.875rem;
          color: #606060;
        }

        .code-message {
          padding: 0.75rem;
          border-radius: 0.5rem;
          font-size: 0.875rem;
          line-height: 1.5;
        }

        .code-message-user {
          background: #232126;
          color: #e0e0e0;
          margin-left: 2rem;
        }

        .code-message-agent {
          background: #1a1a1c;
          color: #c0c0c0;
          margin-right: 2rem;
          border: 1px solid #29272b;
        }

        .code-input-container {
          padding: 1rem;
          border-top: 1px solid #29272b;
          display: flex;
          gap: 0.5rem;
        }

        .code-input {
          flex: 1;
          background: #1a1a1c;
          border: 1px solid #29272b;
          border-radius: 0.5rem;
          padding: 0.5rem 0.75rem;
          color: #e0e0e0;
          font-size: 0.875rem;
          resize: none;
          font-family: inherit;
        }

        .code-input:focus {
          outline: none;
          border-color: #7ec5d6;
        }

        .code-send-button {
          background: #7ec5d6;
          border: none;
          border-radius: 0.5rem;
          padding: 0.5rem;
          color: #0a0a0b;
          cursor: pointer;
          transition: opacity 0.2s;
        }

        .code-send-button:hover:not(:disabled) {
          opacity: 0.9;
        }

        .code-send-button:disabled {
          opacity: 0.4;
          cursor: not-allowed;
        }
      `}</style>
    </div>
  )
}
