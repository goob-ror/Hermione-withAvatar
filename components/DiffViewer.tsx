/**
 * Diff Viewer: Side-by-side diff for whole-file completion
 * Shows original vs completed code with accept/reject controls
 */

'use client'

import { useEffect, useRef, useState } from 'react'
import { DiffEditor, loader } from '@monaco-editor/react'
import { Check, X, CheckCheck } from 'lucide-react'
import type * as Monaco from 'monaco-editor'

if (typeof window !== 'undefined') loader.config({ paths: { vs: `${window.location.origin}/api/monaco/vs` } })

export interface DiffViewerProps {
  /** Original file content */
  original: string
  /** Completed file content */
  modified: string
  /** File language for syntax highlighting */
  language: string
  /** File path for display */
  path: string
  /** Called when user accepts all changes */
  onAcceptAll: () => void
  /** Called when user rejects and closes */
  onReject: () => void
  /** Called to close the viewer */
  onClose: () => void
}

/**
 * Side-by-side diff viewer with accept/reject controls
 */
export function DiffViewer({ original, modified, language, path, onAcceptAll, onReject, onClose }: DiffViewerProps) {
  const [diffStats, setDiffStats] = useState<{ additions: number; deletions: number } | null>(null)
  const editorRef = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null)

  useEffect(() => {
    // Calculate diff stats when content changes
    const originalLines = original.split('\n').length
    const modifiedLines = modified.split('\n').length
    
    setDiffStats({
      additions: Math.max(0, modifiedLines - originalLines),
      deletions: Math.max(0, originalLines - modifiedLines),
    })
  }, [original, modified])

  const handleAcceptAll = () => {
    onAcceptAll()
    onClose()
  }

  return (
    <div className="diff-viewer-overlay">
      <div className="diff-viewer-container">
        {/* Header */}
        <div className="diff-viewer-header">
          <div className="diff-viewer-title">
            <span className="diff-viewer-label">Hermione's Completion</span>
            <span className="diff-viewer-path">{path}</span>
          </div>
          
          {diffStats && (
            <div className="diff-stats">
              <span className="diff-stat-add">+{diffStats.additions}</span>
              <span className="diff-stat-del">-{diffStats.deletions}</span>
            </div>
          )}

          <button
            type="button"
            className="diff-close"
            onClick={onClose}
            title="Close (Esc)"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Diff Editor */}
        <div className="diff-viewer-editor">
          <DiffEditor
            original={original}
            modified={modified}
            language={language}
            theme="hermione"
            options={{
              readOnly: true,
              renderSideBySide: true,
              fontSize: 13,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              automaticLayout: true,
              renderOverviewRuler: true,
              diffWordWrap: 'on',
            }}
            onMount={(editor) => {
              editorRef.current = editor
            }}
          />
        </div>

        {/* Footer Controls */}
        <div className="diff-viewer-footer">
          <div className="diff-viewer-info">
            <span className="diff-info-text">
              Review the changes. Accept to apply, or reject to cancel.
            </span>
          </div>

          <div className="diff-viewer-actions">
            <button
              type="button"
              className="diff-action-reject"
              onClick={() => {
                onReject()
                onClose()
              }}
            >
              <X className="size-4" />
              Reject
            </button>

            <button
              type="button"
              className="diff-action-accept"
              onClick={handleAcceptAll}
            >
              <CheckCheck className="size-4" />
              Accept All
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
