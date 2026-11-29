'use client'

import { Download, Film } from 'lucide-react'

export interface ClipData {
  id: string
  title: string
  duration?: number
  video: string
  note?: string
}

/** A finished AutoClip clip in the chat: a 9:16 player, its length and a download link. */
export function ClipCard({ clip }: { clip: ClipData }) {
  return (
    <div className="clip-card">
      <video className="clip-video" src={clip.video} controls playsInline preload="metadata" />
      <div className="clip-side">
        <div className="clip-title">
          <Film className="size-4" />
          <strong>{clip.title}</strong>
        </div>
        <span className="clip-meta">
          {clip.duration ? `${Math.round(clip.duration)} s · ` : ''}MP4 · AutoClip
        </span>
        {clip.note && <p className="clip-note">{clip.note}</p>}
        <a className="clip-download" href={`${clip.video}&download=1`} download>
          <Download className="size-3.5" /> Download
        </a>
      </div>
    </div>
  )
}
