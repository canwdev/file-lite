import type { LyricLine, LyricWord } from './lrc'
import { describe, expect, test } from 'bun:test'
import { findActiveLyricLineIndex, lyricWordClipPath, lyricWordProgress } from './lyric-sync'

const lines: LyricLine[] = [
  { time: 1, text: 'one' },
  { time: 3, text: 'two' },
  { time: 5, text: 'three' },
]

describe('findActiveLyricLineIndex', () => {
  test('finds the latest line that has started', () => {
    expect(findActiveLyricLineIndex(lines, 0.5)).toBe(-1)
    expect(findActiveLyricLineIndex(lines, 1)).toBe(0)
    expect(findActiveLyricLineIndex(lines, 2.9)).toBe(0)
    expect(findActiveLyricLineIndex(lines, 3)).toBe(1)
    expect(findActiveLyricLineIndex(lines, 99)).toBe(2)
  })

  test('includes the small lead window before a line timestamp', () => {
    expect(findActiveLyricLineIndex(lines, 0.98)).toBe(0)
    expect(findActiveLyricLineIndex(lines, 0.97)).toBe(-1)
  })
})

describe('lyricWordProgress', () => {
  test('follows each word own LRC interval so fill speed can vary', () => {
    const slow: LyricWord = { text: 'slow', start: 0, end: 4 }
    const fast: LyricWord = { text: 'fast', start: 4, end: 4.5 }

    expect(lyricWordProgress(slow, 1)).toBe(0.25)
    expect(lyricWordProgress(fast, 4.25)).toBe(0.5)
    expect(lyricWordProgress(fast, 4.125)).toBe(0.25)
  })

  test('clamps outside the interval and snaps zero-length words', () => {
    const word: LyricWord = { text: 'word', start: 2, end: 3 }
    expect(lyricWordProgress(word, 1)).toBe(0)
    expect(lyricWordProgress(word, 2)).toBe(0)
    expect(lyricWordProgress(word, 3)).toBe(1)
    expect(lyricWordProgress(word, 4)).toBe(1)

    const instant: LyricWord = { text: '!', start: 2, end: 2 }
    expect(lyricWordProgress(instant, 1.9)).toBe(0)
    expect(lyricWordProgress(instant, 2)).toBe(1)
  })

  test('maps progress to the clip inset', () => {
    expect(lyricWordClipPath(-1)).toBe('inset(0 100% 0 0)')
    expect(lyricWordClipPath(0.25)).toBe('inset(0 75% 0 0)')
    expect(lyricWordClipPath(2)).toBe('inset(0 0% 0 0)')
  })
})
