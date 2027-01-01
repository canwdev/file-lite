import type { LyricLine, LyricWord } from './lrc'

/** Lines become active slightly before their timestamp so transitions land with the audio. */
const ACTIVE_LINE_LEAD = 0.025

/** Latest line whose timestamp has been reached (lines are sorted by time), or -1 before the first line. */
export function findActiveLyricLineIndex(lines: readonly LyricLine[], time: number): number {
  const target = time + ACTIVE_LINE_LEAD
  let low = 0
  let high = lines.length - 1
  let active = -1
  while (low <= high) {
    const mid = (low + high) >>> 1
    if (lines[mid]!.time <= target) {
      active = mid
      low = mid + 1
    }
    else {
      high = mid - 1
    }
  }
  return active
}

/**
 * Highlight progress (0..1) for a single word at `time`.
 *
 * Each word uses its own LRC interval, so every word may fill at a different speed.
 * There is no fixed minimum duration: zero-length intervals simply snap at their start.
 */
export function lyricWordProgress(word: LyricWord, time: number): number {
  if (time < word.start)
    return 0
  if (time >= word.end)
    return 1
  const duration = word.end - word.start
  return duration > 0 ? (time - word.start) / duration : 1
}

/** Clip the filled copy of a word from the right as its progress advances. */
export function lyricWordClipPath(progress: number): string {
  const clamped = progress <= 0 ? 0 : progress >= 1 ? 1 : progress
  return `inset(0 ${(1 - clamped) * 100}% 0 0)`
}
