import { describe, expect, test } from 'bun:test'
import { fileNameFromUrl, screenshotFileName, screenshotStem } from './video-screenshot'

describe('fileNameFromUrl', () => {
  test('is the decoded last segment of the path', () => {
    expect(fileNameFromUrl('/api/v1/raw/%E7%94%B5%E5%BD%B1/movie.mp4')).toBe('movie.mp4')
    expect(fileNameFromUrl('http://host:8080/files/a%20b.mkv?token=1')).toBe('a b.mkv')
  })

  test('is empty for blob URLs and junk, which have no name to keep', () => {
    expect(fileNameFromUrl('blob:http://host/uuid')).toBe('')
    expect(fileNameFromUrl('')).toBe('')
    expect(fileNameFromUrl('%E0%A4%A')).toBe('')
  })
})

describe('screenshotStem', () => {
  test('drops the directory and the extension', () => {
    expect(screenshotStem('/电影/Top002.mkv')).toBe('Top002')
    expect(screenshotStem('movie.tar.gz')).toBe('movie.tar')
  })

  test('replaces characters a file name cannot hold', () => {
    expect(screenshotStem('a:b*c?.mp4')).toBe('a_b_c_')
    expect(screenshotStem('C:\\videos\\a|b<c.mp4')).toBe('a_b_c')
  })

  test('falls back to a placeholder when nothing is left', () => {
    expect(screenshotStem('')).toBe('video')
    expect(screenshotStem('/a/.mkv')).toBe('video')
  })
})

describe('screenshotFileName', () => {
  const now = new Date(2026, 11, 6, 20, 16, 0)

  test('is file stem, playback time and local timestamp', () => {
    expect(screenshotFileName('movie.mp4', 24 * 60 + 52, now)).toBe('movie_24m52s_20261206201600')
  })

  test('keeps hours only when the playback is longer than one', () => {
    expect(screenshotFileName('movie.mp4', 5, now)).toBe('movie_0m05s_20261206201600')
    expect(screenshotFileName('movie.mp4', 3723, now)).toBe('movie_1h02m03s_20261206201600')
  })

  test('reads the whole file name, not just the last dot', () => {
    expect(screenshotFileName('/电影/Top002.这个杀手不太冷.1994.mkv', 0, now))
      .toBe('Top002.这个杀手不太冷.1994_0m00s_20261206201600')
  })
})
