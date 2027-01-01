import type { ILyricsTag } from 'music-metadata'
import { describe, expect, test } from 'bun:test'
import { LyricsContentType, TimestampFormat } from 'music-metadata'
import { parseLrcString } from './lrc'
import { lyricsLinesFromCommonTags } from './lyrics-metadata'

const lrc = '[00:01.00] first\n[00:02.50] second'
const expected = [
  { time: 1, text: 'first' },
  { time: 2.5, text: 'second' },
]

function uslt(text: string): ILyricsTag {
  return {
    contentType: LyricsContentType.lyrics,
    timeStampFormat: TimestampFormat.notSynchronized,
    text,
    syncText: [],
  }
}

describe('lyricsLinesFromCommonTags', () => {
  test('reads the standard USLT text', () => {
    expect(lyricsLinesFromCommonTags([uslt(lrc)])).toEqual(expected)
  })

  test('prefers full LRC text over character-by-character SYLT entries', () => {
    const raw = '[02:13.97]欠[02:14.20]け[02:14.69]た[02:15.09]お\n[02:13.97]追赶那天边的弯月'
    const lines = lyricsLinesFromCommonTags([
      {
        contentType: LyricsContentType.lyrics,
        timeStampFormat: TimestampFormat.milliseconds,
        syncText: [
          { timestamp: 133970, text: '欠' },
          { timestamp: 134200, text: 'け' },
          { timestamp: 134690, text: 'た' },
          { timestamp: 135090, text: 'お' },
        ],
      },
      {
        contentType: LyricsContentType.lyrics,
        timeStampFormat: TimestampFormat.notSynchronized,
        text: raw,
        syncText: [],
      },
    ])

    expect(lines).toEqual(parseLrcString(raw))
    expect(lines?.[0]?.text).toBe('欠けたお')
  })

  test('reads the standard SYLT syncText', () => {
    expect(lyricsLinesFromCommonTags([{
      contentType: LyricsContentType.lyrics,
      timeStampFormat: TimestampFormat.milliseconds,
      syncText: [
        { timestamp: 1000, text: 'first' },
        { timestamp: 2500, text: 'second' },
      ],
    }])).toEqual(expected)
  })

  test('reads TXXX:UNSYNCED LYRICS, which never reaches common.lyrics', () => {
    expect(lyricsLinesFromCommonTags(undefined, {
      'ID3v2.3': [{ id: 'TXXX:UNSYNCED LYRICS', value: lrc }],
    })).toEqual(expected)
  })

  test('reads a COMM comment whose descriptor names lyrics', () => {
    expect(lyricsLinesFromCommonTags(undefined, {
      'ID3v2.3': [{ id: 'COMM', value: { descriptor: 'UNSYNCED LYRICS', text: lrc } }],
    })).toEqual(expected)
  })

  test('standard lyrics win over a duplicated native frame', () => {
    expect(lyricsLinesFromCommonTags([uslt(lrc)], {
      'ID3v2.3': [{ id: 'TXXX:LYRICS', value: lrc }],
    })).toEqual(expected)
  })

  test('timestamp-free native text is not lyrics', () => {
    expect(lyricsLinesFromCommonTags(undefined, {
      'ID3v2.3': [{ id: 'TXXX:UNSYNCED LYRICS', value: 'just words' }],
    })).toBeUndefined()
  })
})
