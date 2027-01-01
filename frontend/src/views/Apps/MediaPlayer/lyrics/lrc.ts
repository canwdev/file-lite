/** One timed lyric line; all times are seconds from track start. */
export interface LyricLine {
  time: number
  text: string
  translation?: string
  words?: LyricWord[]
}

/** A word (or CJK character) with its karaoke highlight interval. */
export interface LyricWord {
  text: string
  start: number
  end: number
}

/**
 * Parse classic LRC text (no third-party deps).
 * Supports [mm:ss.xx] / [mm:ss.xxx], [offset:±ms], skips [ar:][ti:] meta lines.
 * Multiple timestamps on one line become multiple entries.
 */
export function parseLrcString(raw: string): LyricLine[] {
  const lines = raw.split(/\r?\n/)
  const out: LyricLine[] = []
  let offsetSec = 0

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed)
      continue

    const offsetMatch = trimmed.match(/^\[offset:\s*([+-]?\d+)\]/i)
    if (offsetMatch) {
      offsetSec = Number.parseInt(offsetMatch[1]!, 10) / 1000
      continue
    }
    // 忽略 LDDC 等工具写入的非标准 [tool:...] 头，不把来源信息显示成歌词。
    const toolMatch = trimmed.match(/^\[tool\s*:[\s\S]*?\]/i)
    if (toolMatch)
      continue

    // 解析传统元数据标签 [ar:][ti:][al:] 等，时间戳设为 0
    const metaMatch = trimmed.match(/^\[(ar|ti|al|by|length|ve):([\s\S]*?)\]/i)
    if (metaMatch) {
      const tagName = metaMatch[1]!.toLowerCase()
      const tagValue = metaMatch[2]!.trim()
      if (tagValue) {
        const labelMap: Record<string, string> = {
          ar: '艺术家',
          ti: '标题',
          al: '专辑',
          by: '制作',
          length: '长度',
          ve: '版本',
        }
        out.push({ time: 0, text: `${labelMap[tagName] || tagName}: ${tagValue}` })
      }
      continue
    }

    const tsRe = /\[(\d{2}):(\d{2})[.:](\d{1,3})\]/g
    const matches = [...trimmed.matchAll(tsRe)]
    if (!matches.length)
      continue

    // Consecutive timestamps before any text are alternate line starts. Once text
    // begins, the same bracket syntax is also used by LDDC as a word-start marker.
    const leadingStamps = [matches[0]!]
    let lastIndex = matches[0]!.index! + matches[0]![0].length
    for (const match of matches.slice(1)) {
      if (trimmed.slice(lastIndex, match.index!).trim())
        break
      leadingStamps.push(match)
      lastIndex = match.index! + match[0].length
    }
    const stamps = leadingStamps.map(match => timestampToSeconds(match[1]!, match[2]!, match[3]!))

    const rawText = trimmed.slice(lastIndex).trim()
    if (!rawText)
      continue
    const text = rawText.replace(/<(\d{1,3}:\d{2}[.:]\d{1,3})>|\[(\d{1,3}:\d{2}[.:]\d{1,3})\]/g, '').trim()

    for (const t of stamps) {
      const time = Math.max(0, t + offsetSec)
      const words = parseWordTimestamps(rawText, offsetSec, time)
      out.push({ time, text, ...(words ? { words } : {}) })
    }
  }

  out.sort((a, b) => a.time - b.time)
  return dedupeAdjacent(out)
}

function timestampToSeconds(mm: string, ss: string, frac: string): number {
  const minutes = Number.parseInt(mm, 10)
  const seconds = Number.parseInt(ss, 10)
  // 百分秒（`[00:12.34]`）是标准写法，但只写一位或三位小数的文件也存在，
  // 所以按毫秒补零，而不是把一位小数当成几十毫秒。
  const ms = Number.parseInt(frac.padEnd(3, '0'), 10)
  return (minutes * 60 + seconds) + ms / 1000
}

const WORD_TIMESTAMP = /(?:<|\[)(\d{1,3}):(\d{2})[.:](\d{1,3})(?:>|\])/g

function parseWordTimestamps(text: string, offset: number, lineStart: number): LyricWord[] | undefined {
  const marks = [...text.matchAll(WORD_TIMESTAMP)]
  if (!marks.length)
    return undefined
  const words: LyricWord[] = []
  const prefix = text.slice(0, marks[0]!.index)
  if (prefix.trim()) {
    words.push({
      text: prefix,
      start: lineStart,
      end: Math.max(lineStart, timestampToSeconds(marks[0]![1]!, marks[0]![2]!, marks[0]![3]!) + offset),
    })
  }
  for (let i = 0; i < marks.length; i++) {
    const mark = marks[i]!
    const next = marks[i + 1]
    const start = timestampToSeconds(mark[1]!, mark[2]!, mark[3]!) + offset
    const chunkStart = mark.index! + mark[0].length
    const chunkEnd = next?.index ?? text.length
    const wordText = text.slice(chunkStart, chunkEnd)
    if (wordText.trim()) {
      const nextStart = next
        ? timestampToSeconds(next[1]!, next[2]!, next[3]!) + offset
        : start
      words.push({ text: wordText, start: Math.max(0, start), end: Math.max(start, nextStart) })
    }
  }
  return words.length ? words : undefined
}

/** Pair same-time translations and complete interval ends for explicitly timed words. */
export function prepareLyricLines(lines: LyricLine[], duration = 0): LyricLine[] {
  const paired: LyricLine[] = []
  for (const line of lines) {
    const previous = paired[paired.length - 1]
    const metadata = /^(标题|艺术家|专辑|制作|工具|长度|版本):\s/.test(line.text)
    if (previous && !metadata && Math.abs(previous.time - line.time) < 0.001) {
      if (line.text !== previous.text) {
        previous.translation = previous.translation ? `${previous.translation} ${line.text}` : line.text
      }
      continue
    }
    paired.push({ ...line, words: line.words?.map(word => ({ ...word })) })
  }

  return paired.map((line, index) => {
    const nextTime = paired[index + 1]?.time
    const end = nextTime !== undefined && nextTime > line.time
      ? nextTime
      : duration > line.time ? duration : line.time + 4
    if (!line.words?.length)
      return line
    return {
      ...line,
      words: line.words.map((word, wordIndex) => ({
        ...word,
        end: Math.max(word.start, line.words![wordIndex + 1]?.start ?? (word.end > word.start ? word.end : end)),
      })),
    }
  })
}

function dedupeAdjacent(lines: LyricLine[]): LyricLine[] {
  if (lines.length <= 1)
    return lines
  const r: LyricLine[] = [lines[0]!]
  for (let i = 1; i < lines.length; i++) {
    const cur = lines[i]!
    const prev = r[r.length - 1]!
    if (Math.abs(cur.time - prev.time) < 0.001 && cur.text === prev.text)
      continue
    r.push(cur)
  }
  return r
}
