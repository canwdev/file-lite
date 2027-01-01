import type { Ref } from 'vue'
import type { LyricLine } from './lrc'
import { findActiveLyricLineIndex, lyricWordClipPath, lyricWordProgress } from './lyric-sync'

interface LyricKaraokeOptions {
  lines: Ref<LyricLine[]>
  /** Non-reactive playback clock, usually read from the active media element. */
  getTime: () => number
  isPlaying: () => boolean
  isEnabled: () => boolean
  getLineEl: (index: number) => HTMLElement | undefined
}

/**
 * Frame-rate karaoke playback for lyric lines.
 *
 * Active line selection drives normal Vue updates (only when the line changes), while
 * word fill is painted imperatively every animation frame. This avoids both the ~4 Hz
 * `timeupdate` stepping and a full component re-render per frame.
 */
export function useLyricKaraoke(options: LyricKaraokeOptions) {
  const activeLineIndex = ref(-1)

  let fillEls: HTMLElement[] = []
  let fillLineIndex = -1
  let lastProgress: number[] = []
  let rafId = 0

  function refreshFillEls() {
    const index = activeLineIndex.value
    const lineEl = index >= 0 ? options.getLineEl(index) : undefined
    fillEls = lineEl
      ? Array.from(lineEl.querySelectorAll<HTMLElement>('.lyric-word-fill'))
      : []
    fillLineIndex = index
    lastProgress = fillEls.map(() => Number.NaN)
  }

  function paintWords(time: number) {
    const index = activeLineIndex.value
    if (index !== fillLineIndex)
      return
    const words = options.lines.value[index]?.words
    if (!words?.length || fillEls.length !== words.length)
      return
    for (let i = 0; i < words.length; i++) {
      const progress = lyricWordProgress(words[i]!, time)
      if (progress === lastProgress[i])
        continue
      lastProgress[i] = progress
      fillEls[i]!.style.clipPath = lyricWordClipPath(progress)
    }
  }

  function syncFrame() {
    if (!options.isEnabled())
      return
    const time = options.getTime()
    const index = findActiveLyricLineIndex(options.lines.value, time)
    if (index !== activeLineIndex.value)
      activeLineIndex.value = index
    paintWords(time)
  }

  function schedule() {
    if (!rafId)
      rafId = requestAnimationFrame(onFrame)
  }

  function stop() {
    if (!rafId)
      return
    cancelAnimationFrame(rafId)
    rafId = 0
  }

  function onFrame() {
    rafId = 0
    syncFrame()
    if (options.isPlaying() && options.isEnabled())
      schedule()
  }

  // A new active line mounts fresh fill spans via v-if; cache and paint them after the patch.
  watch(activeLineIndex, () => {
    nextTick(() => {
      refreshFillEls()
      paintWords(options.getTime())
    })
  }, { flush: 'post' })

  watch(options.lines, () => {
    activeLineIndex.value = -1
    fillEls = []
    fillLineIndex = -1
    lastProgress = []
    nextTick(() => {
      syncFrame()
      if (options.isPlaying() && options.isEnabled())
        schedule()
    })
  }, { flush: 'post' })

  watch(
    [() => options.isEnabled(), () => options.isPlaying()],
    ([enabled, playing]) => {
      if (!enabled) {
        stop()
        activeLineIndex.value = -1
        return
      }
      syncFrame()
      if (playing)
        schedule()
      else
        stop()
    },
    { immediate: true },
  )

  onMounted(() => {
    nextTick(() => {
      syncFrame()
      if (options.isPlaying() && options.isEnabled())
        schedule()
    })
  })

  onBeforeUnmount(stop)

  return {
    activeLineIndex,
    syncFrame,
  }
}
