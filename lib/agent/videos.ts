import path from 'path'

/**
 * A video Hermione just rendered, read from the report the motion-video skill's
 * make-video.mjs prints. The chat shows it as a player card with a download
 * button — no need for her to remember to "show" it.
 */
export interface MadeVideo {
  id: string
  title: string
  video: string
  poster: string | null
  width: number | null
  height: number | null
  fps: number | null
  duration: number | null
  bytes: number | null
  /** The video has a sound track (voice, music or effects). */
  sound: boolean
  /** Credit lines for open-license music/effects in it (CC BY needs them shown). */
  credits: string[]
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** The make-video report in a tool's output, or null. */
export function detectVideo(output: string): MadeVideo | null {
  if (!output || !output.includes('"video"')) return null
  const start = output.indexOf('{')
  const end = output.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let report: any
  try {
    report = JSON.parse(output.slice(start, end + 1))
  } catch {
    return null
  }
  if (typeof report?.video !== 'string' || !/\.mp4$/i.test(report.video) || finite(report.fps) === null) return null
  return {
    id: `vid_${Buffer.from(report.video).toString('base64url').slice(-16)}_${Date.now().toString(36)}`,
    // win32.basename splits on both / and \, so a Windows path names the card right on Linux too.
    title: path.win32.basename(report.video).replace(/\.mp4$/i, ''),
    video: report.video,
    poster: typeof report.poster === 'string' && /\.(jpe?g|png)$/i.test(report.poster) ? report.poster : null,
    width: finite(report.width),
    height: finite(report.height),
    fps: finite(report.fps),
    duration: finite(report.duration),
    bytes: finite(report.bytes),
    sound: !!report.audio?.codec,
    credits: Array.isArray(report.credits)
      ? report.credits
          .map((c: { line?: unknown }) => String(c?.line ?? ''))
          .filter(Boolean)
          .slice(0, 20)
      : [],
  }
}
