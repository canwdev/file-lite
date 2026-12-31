import type { Ref } from 'vue'
import type { IEntry } from '@/types/server'
import { useStorage } from '@vueuse/core'
import { LsKeys } from '@/enum'
import { settingsStore } from '@/store'
import { regSupportedAudioFormat } from '@/utils/is'
import { joinPath, normalizeListingPath, normalizePath } from '@/utils/path/form'

/**
 * 播放记忆：哪个文件播到了哪一秒，以及每个目录上次打开的是哪个媒体。
 *
 * **纯本机数据**，走 localStorage 而不是远程设置。它是高频写入（播放中每几秒一次）、
 * 与设备绑定的临时状态，没有跨设备合并的价值；放进设置项会让每次写入都重写整个设置
 * 文件并向所有窗口广播一次 sync。
 *
 * 两个键分开存，因为写入频率差三个数量级：「上次打开的媒体」只在换文件时变，
 * 「播放进度」在播放中持续变。合在一个对象里会让每次进度写入都重新序列化一遍目录表。
 */

/** 一个文件的播放进度。 */
export interface MediaProgress {
  /** 已播放秒数 */
  time: number
  /** 总时长（秒）：判断「接近结尾等于看完」要用，不能只靠播放器当下的 duration */
  duration: number
  /** 文件大小：同路径文件被替换后 size 会变，用来判掉失效进度 */
  size: number
  /** 最后写入毫秒时间戳：LRU 淘汰依据 */
  updatedAt: number
}

/** absPath → 进度。有上限，见 `PROGRESS_LIMIT`。 */
export type MediaProgressMap = Record<string, MediaProgress>
/** 目录（listing 形态）→ 文件名。条目数等于访问过的目录数，不需要淘汰。 */
export type MediaLastOpenedMap = Record<string, string>

/** 播放器实例要记录的目标：`guid` 只用来判断「是不是同一个条目」。 */
export interface MediaPlaybackTarget {
  guid: string
  basePath: string
  filename: string
  size?: number
  type?: 'music' | 'video'
}

/** 保留多少条进度。按每条约 110 字节算，200 条约 22KB，5 秒写一次可以忽略。 */
const PROGRESS_LIMIT = 200
/** 播放中写盘的最小间隔。 */
const WRITE_INTERVAL_MS = 5000
/** 小于这个秒数当作「还没看进去」，不恢复也不记录。 */
const RESUME_MIN_SECONDS = 10
/** 距离结尾小于这个秒数当作「看完了」，直接从记忆里删掉。 */
const RESUME_END_MARGIN_SECONDS = 15
/** Tracks shorter than this are short enough that restoring a stale position is not useful. */
const MUSIC_RESUME_MIN_DURATION_SECONDS = 10 * 60

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function normalizeProgressMap(value: unknown): MediaProgressMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  const entries: [string, MediaProgress][] = []
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') {
      continue
    }
    const record = raw as Partial<MediaProgress>
    if (!isFiniteNumber(record.time) || !isFiniteNumber(record.duration) || record.duration <= 0) {
      continue
    }
    entries.push([normalizePath(key), {
      time: Math.max(0, record.time),
      duration: record.duration,
      size: isFiniteNumber(record.size) ? record.size : 0,
      updatedAt: isFiniteNumber(record.updatedAt) ? record.updatedAt : 0,
    }])
  }
  // 新的在前：超上限的旧条目在读取时就丢掉，不额外写回一次。
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  return Object.fromEntries(entries.slice(0, PROGRESS_LIMIT))
}

function normalizeLastOpenedMap(value: unknown): MediaLastOpenedMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  return Object.entries(value as Record<string, unknown>).reduce<MediaLastOpenedMap>((acc, [dir, filename]) => {
    if (typeof dir === 'string' && typeof filename === 'string' && filename) {
      acc[normalizeListingPath(dir)] = filename
    }
    return acc
  }, {})
}

/**
 * `shallow` + `deep: false`：两个表都整体替换，不需要深度代理，也不需要每次变更都
 * 遍历一遍对象去收集依赖。`listenToStorageChanges: false` 与其它本地设置一致 ——
 * 本窗口的写入自己知道，不需要再从 storage 事件回读。
 */
const progressMap = useStorage<MediaProgressMap>(LsKeys.MEDIA_PROGRESS_MAP, {}, localStorage, {
  shallow: true,
  deep: false,
  listenToStorageChanges: false,
})
const lastOpenedMap = useStorage<MediaLastOpenedMap>(LsKeys.MEDIA_LAST_OPENED_MAP, {}, localStorage, {
  shallow: true,
  deep: false,
  listenToStorageChanges: false,
})

// 读取时归一一次：脏条目丢掉、超上限的剪掉。表本来就合规时序列化结果不变，
// `useStorage` 会跳过这次写入。
lastOpenedMap.value = normalizeLastOpenedMap(lastOpenedMap.value)
progressMap.value = normalizeProgressMap(progressMap.value)

/** 进度的键：canonical 完整路径。Windows 上是正斜杠形态，UNC 的前导双斜杠保留。 */
export function mediaProgressKey(basePath: string, filename: string): string {
  return joinPath(normalizePath(basePath), filename)
}

export function getMediaProgress(absPath: string): MediaProgress | null {
  return progressMap.value[normalizePath(absPath)] ?? null
}

function limitProgressMap(map: MediaProgressMap): MediaProgressMap {
  const entries = Object.entries(map)
  if (entries.length <= PROGRESS_LIMIT) {
    return map
  }
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  return Object.fromEntries(entries.slice(0, PROGRESS_LIMIT))
}

function setMediaProgress(absPath: string, progress: MediaProgress): void {
  progressMap.value = limitProgressMap({
    ...progressMap.value,
    [normalizePath(absPath)]: progress,
  })
}

function removeMediaProgress(absPath: string): void {
  const key = normalizePath(absPath)
  if (!(key in progressMap.value)) {
    return
  }
  const next = { ...progressMap.value }
  delete next[key]
  progressMap.value = next
}

/**
 * 这条进度值不值得恢复：没看进去（太靠前）、已经看完（太靠后）、文件被换过（size 不同）
 * 都不算。
 */
export function isResumableProgress(progress: MediaProgress | null | undefined, size = 0, type?: MediaPlaybackTarget['type']): boolean {
  if (!progress) {
    return false
  }
  if (size > 0 && progress.size > 0 && size !== progress.size) {
    return false
  }
  if (type === 'music' && progress.duration < MUSIC_RESUME_MIN_DURATION_SECONDS) {
    return false
  }
  return progress.time >= RESUME_MIN_SECONDS && progress.time <= progress.duration - RESUME_END_MARGIN_SECONDS
}

/** 这条媒体该从第几秒接着放；没有可用的记忆时返回 null。 */
export function getResumePosition(target: Pick<MediaPlaybackTarget, 'basePath' | 'filename' | 'size' | 'type'>): number | null {
  const progress = getMediaProgress(mediaProgressKey(target.basePath, target.filename))
  return isResumableProgress(progress, target.size ?? 0, target.type) ? progress!.time : null
}

export function getLastOpenedMediaFilename(basePath: string): string | null {
  const filename = lastOpenedMap.value[normalizeListingPath(basePath)]
  return filename || null
}

export function setLastOpenedMedia(basePath: string, filename: string): void {
  if (!settingsStore.value.rememberLastMedia) {
    return
  }
  const dir = normalizeListingPath(basePath)
  if (lastOpenedMap.value[dir] === filename) {
    return
  }
  lastOpenedMap.value = {
    ...lastOpenedMap.value,
    [dir]: filename,
  }
}

/** 忘掉一个目录记住的媒体：文件名连同它的播放进度一起清掉。 */
export function clearLastOpenedMediaInDir(basePath: string): void {
  const dir = normalizeListingPath(basePath)
  const filename = lastOpenedMap.value[dir]
  if (!filename) {
    return
  }
  const next = { ...lastOpenedMap.value }
  delete next[dir]
  lastOpenedMap.value = next
  removeMediaProgress(mediaProgressKey(basePath, filename))
}

/** 清空本机所有播放记忆（设置里的「清除本地数据」）。 */
export function clearMediaPlaybackData(): void {
  if (Object.keys(lastOpenedMap.value).length) {
    lastOpenedMap.value = {}
  }
  if (Object.keys(progressMap.value).length) {
    progressMap.value = {}
  }
}

/**
 * 一个播放器实例的记忆器。
 *
 * 写入节流到每 5 秒一次：`timeupdate` 每秒 4 次，跟着它写会把主线程钉在序列化上。
 * 但只在定时器上写会丢掉「暂停后立刻关页面」的位置，所以 pause / 切歌 / 卸载 /
 * 页面隐藏都要 `flush()` 补一次。
 */
export function createMediaPlaybackTracker() {
  let currentGuid = ''
  let restoredGuid = ''
  let lastWrittenAt = 0

  function enabled(): boolean {
    return settingsStore.value.rememberLastMedia
  }

  function writePosition(target: MediaPlaybackTarget, el: HTMLMediaElement): void {
    const duration = Number.isFinite(el.duration) ? el.duration : 0
    const time = el.currentTime
    if (!duration || !Number.isFinite(time)) {
      // 元数据还没来：既不知道总长也不知道位置，什么都不写（不能当成「从头开始」）。
      return
    }
    const key = mediaProgressKey(target.basePath, target.filename)
    if ((target.type === 'music' && duration < MUSIC_RESUME_MIN_DURATION_SECONDS) || time < RESUME_MIN_SECONDS || time > duration - RESUME_END_MARGIN_SECONDS) {
      removeMediaProgress(key)
      return
    }
    setMediaProgress(key, {
      time,
      duration,
      size: target.size ?? 0,
      updatedAt: Date.now(),
    })
  }

  return {
    /** 媒体就绪 / 开始播放：记住这个目录打开的是哪个文件。换条目时重置节流窗口。 */
    remember(target: MediaPlaybackTarget | null): void {
      if (!target || !enabled() || target.guid === currentGuid) {
        return
      }
      currentGuid = target.guid
      lastWrittenAt = 0
      setLastOpenedMedia(target.basePath, target.filename)
    },

    /** `canplay`：取出该从第几秒开始播。同一条目只给一次，避免播完重播又跳回去。 */
    takeResumePosition(target: MediaPlaybackTarget | null): number | null {
      if (!target || !enabled() || target.guid === restoredGuid) {
        return null
      }
      restoredGuid = target.guid
      return getResumePosition(target)
    },

    /** `timeupdate`：按 5 秒的节流窗口记录进度。 */
    track(target: MediaPlaybackTarget | null, el: HTMLMediaElement | null): void {
      if (!target || !el || !enabled() || target.guid !== currentGuid) {
        return
      }
      const now = Date.now()
      if (now - lastWrittenAt < WRITE_INTERVAL_MS) {
        return
      }
      lastWrittenAt = now
      writePosition(target, el)
    },

    /** 暂停 / 切歌 / 卸载 / 页面隐藏：把节流窗口里还没落盘的位置立刻写掉。 */
    flush(target: MediaPlaybackTarget | null, el: HTMLMediaElement | null): void {
      if (!target || !el || !enabled() || target.guid !== currentGuid) {
        return
      }
      lastWrittenAt = Date.now()
      writePosition(target, el)
    },

    /** `ended`：这一条看完了，删掉进度，下次从头开始。 */
    complete(target: MediaPlaybackTarget | null): void {
      if (!target) {
        return
      }
      removeMediaProgress(mediaProgressKey(target.basePath, target.filename))
    },
  }
}

/**
 * 当前目录「继续播放」的目标：上次打开的媒体条目 + 可恢复的进度（没有就是 null）。
 *
 * 进度为空时仍然返回条目：FAB 照样要把文件名显示出来。
 */
export function useLastOpenedMediaResume(
  basePath: Ref<string>,
  files: Ref<IEntry[]>,
) {
  return computed(() => {
    if (!settingsStore.value.rememberLastMedia) {
      return null
    }
    const filename = getLastOpenedMediaFilename(basePath.value)
    if (!filename) {
      return null
    }
    const item = files.value.find(entry => entry.name === filename && !entry.isDirectory)
    if (!item) {
      return null
    }
    const progress = getMediaProgress(mediaProgressKey(basePath.value, item.name))
    return {
      item,
      progress: isResumableProgress(
        progress,
        Number(item.size ?? 0),
        regSupportedAudioFormat.test(item.name) ? 'music' : 'video',
      ) ? progress : null,
    }
  })
}
