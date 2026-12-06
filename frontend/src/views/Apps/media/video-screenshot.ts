/**
 * File names for player screenshots.
 *
 * Artplayer's `screenshot(name)` always saves PNG, and without a name it writes
 * `artplayer_<mm:ss>.png` — Chromium then replaces the colons with underscores
 * because Windows rejects them, which is where `artplayer_24_52.png` comes from.
 * The built-in toolbar button never passes a name, so the player registers its
 * own button and builds `<stem>_<playback time>_<timestamp>` here, e.g.
 * `movie_24m52s_20261206201600`.
 */
import dayjs from 'dayjs'

/** Characters Windows rejects in a file name. */
const UNSAFE_NAME_CHARS = /[\\/:*?"<>|]/g

/**
 * Best-effort file name from a media URL.
 *
 * Blob URLs (a video picked from this device) carry no name, so the caller
 * has to keep the `File.name` itself.
 */
export function fileNameFromUrl(url: string): string {
  if (!url || url.startsWith('blob:'))
    return ''
  try {
    const path = new URL(url, 'http://file-lite.local').pathname
    return decodeURIComponent(path.split('/').pop() || '')
  }
  catch {
    return ''
  }
}

/** The file name without its directory and extension, safe to save. */
export function screenshotStem(filename: string): string {
  const base = filename.split(/[\\/]/).pop() || ''
  const dot = base.lastIndexOf('.')
  // A leading dot (`.mkv`) means the name is all extension; a stem starting with
  // one would save a hidden screenshot.
  const stem = (dot > 0 ? base.slice(0, dot) : dot === 0 ? '' : base)
    .replace(UNSAFE_NAME_CHARS, '_')
    .replace(/^\.+/, '')
    .trim()
  return stem || 'video'
}

/** `24m52s`, or `1h02m03s` once there are hours. */
export function formatPlaybackTime(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = (total % 60).toString().padStart(2, '0')
  return hours > 0 ? `${hours}h${minutes.toString().padStart(2, '0')}m${secs}s` : `${minutes}m${secs}s`
}

/** `<file stem>_<playback time>_<local timestamp>`, e.g. `movie_24m52s_20261206201600`. */
export function screenshotFileName(filename: string, seconds: number, now: Date = new Date()): string {
  // No separators in the timestamp: a colon is illegal on Windows, and Chromium
  // silently turns it into an underscore when saving.
  return `${screenshotStem(filename)}_${formatPlaybackTime(seconds)}_${dayjs(now).format('YYYYMMDDHHmmss')}`
}
