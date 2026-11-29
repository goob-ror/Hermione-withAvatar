'use client'

import { Clapperboard, Download, ExternalLink } from 'lucide-react'
import { fileUrl } from '@/components/DocumentCard'

/** A video she rendered with the motion-video skill (event "video_ready"). */
export interface VideoInfo {
  id: string
  title: string
  video: string
  poster: string | null
  width: number | null
  height: number | null
  fps: number | null
  duration: number | null
  bytes: number | null
  /** Has a sound track (missing on cards from before sound existed). */
  sound?: boolean
  /** Credit lines for open-license sound in it. */
  credits?: string[]
}

const pretty = (title: string) => title.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

function seconds(s: number): string {
  if (s < 60) return `${Math.round(s * 10) / 10} s`
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.round(s - m * 60)).padStart(2, '0')}`
}

function megabytes(b: number): string {
  return b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`
}

/** The card in the chat: the video itself (plays inline), its specs, Open / Download. */
export function VideoCard({ video, sessionId }: { video: VideoInfo; sessionId: string }) {
  const portrait = video.width && video.height ? video.height > video.width : false
  const meta = [
    video.duration ? seconds(video.duration) : null,
    video.width && video.height ? `${video.width}×${video.height}` : null,
    video.fps ? `${video.fps} fps` : null,
    video.sound ? 'MP4 with sound' : 'MP4 (silent)',
    video.bytes ? megabytes(video.bytes) : null,
  ].filter(Boolean)
  return (
    <div className={`video-card ${portrait ? 'is-portrait' : ''}`}>
      <video
        className="video-player"
        src={fileUrl(video.video, sessionId)}
        poster={video.poster ? fileUrl(video.poster, sessionId) : undefined}
        style={video.width && video.height ? { aspectRatio: `${video.width} / ${video.height}` } : undefined}
        controls
        playsInline
        preload="metadata"
      />
      <div className="video-info">
        <div className="video-title">
          <Clapperboard className="size-4 flex-none text-[#e7c78d]" />
          <strong title={video.video}>{pretty(video.title)}</strong>
        </div>
        <span className="video-meta">{meta.join(' · ')}</span>
        {video.credits && video.credits.length > 0 && (
          <div
            className="video-credits"
            title="Open-license sound in this video — include these lines where you post it"
          >
            <span>Music &amp; sound credits</span>
            {video.credits.map((c) => (
              <p key={c}>{c}</p>
            ))}
          </div>
        )}
        <div className="video-actions">
          <a href={fileUrl(video.video, sessionId)} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="size-3.5" /> Open
          </a>
          <a className="is-primary" href={fileUrl(video.video, sessionId, true)} download={`${video.title}.mp4`}>
            <Download className="size-3.5" /> Download MP4
          </a>
        </div>
      </div>
    </div>
  )
}
