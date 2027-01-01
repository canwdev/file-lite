import { describe, expect, test } from 'bun:test'
import { parseLrcString, prepareLyricLines } from './lrc'

const sample = [
  '[ti:歌名]',
  '[ar:歌手]',
  '[al:专辑]',
  '[offset:+500]',
  '[00:12.34]第一句',
  '[00:15.00][00:20.00]重复的一句',
  '[00:18.5]一位小数',
  '[00:21.250]三位小数',
  '[00:25.00]',
  '',
].join('\n')

describe('parseLrcString', () => {
  test('reads timestamps, applies the offset and expands repeated stamps', () => {
    expect(parseLrcString(sample)).toEqual([
      { time: 0, text: '标题: 歌名' },
      { time: 0, text: '艺术家: 歌手' },
      { time: 0, text: '专辑: 专辑' },
      { time: 12.84, text: '第一句' },
      { time: 15.5, text: '重复的一句' },
      { time: 19, text: '一位小数' },
      { time: 20.5, text: '重复的一句' },
      { time: 21.75, text: '三位小数' },
    ])
  })

  test('an empty or timestamp-free file has no lyrics', () => {
    expect(parseLrcString('')).toEqual([])
    expect(parseLrcString('[ti:只有标签]')).toEqual([{ time: 0, text: '标题: 只有标签' }])
  })

  test('ignores LDDC tool metadata and parses its bracketed word timestamps', () => {
    const parsed = parseLrcString([
      '[tool:LDDC v0.9.2 https://github.com/chenmozhijin/LDDC]',
      '[00:00.000]お[00:00.059]......',
      '[00:01.000]帰りたい',
    ].join('\n'))
    expect(parsed.length).toBe(2)
    expect(parsed[0]?.text).toBe('お......')
    expect(prepareLyricLines(parsed, 3)[0]?.words).toEqual([
      { text: 'お', start: 0, end: 0.059 },
      { text: '......', start: 0.059, end: 1 },
    ])
  })

  test('keeps ELRC word times, pairs translations, and does not invent precise timings', () => {
    const parsed = parseLrcString([
      '[00:01.00]<00:01.00>Hello <00:01.50>world',
      '[00:03.00]Translated line',
      '[00:03.00]翻译行',
      '[00:05.00]plain timed line',
    ].join('\n'))
    const prepared = prepareLyricLines(parsed, 10)

    expect(prepared[0]?.text).toBe('Hello world')
    expect(prepared[0]?.words).toEqual([
      { text: 'Hello ', start: 1, end: 1.5 },
      { text: 'world', start: 1.5, end: 3 },
    ])
    expect(prepared[1]?.text).toBe('Translated line')
    expect(prepared[1]?.translation).toBe('翻译行')
    expect(prepared[2]?.words).toBeUndefined()
  })
})
