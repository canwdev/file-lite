<script setup lang="ts">
import type { IRandomAccessTokenizer } from 'strtok3'
import type { MediaItem } from './utils/music-state'
import { useEventListener } from '@vueuse/core'
import { parseFromTokenizer } from 'music-metadata'
import { createMediaPlaybackTracker } from '@/hooks/use-media-playback'
import { useFileLiteSdk } from '@/sdk/use-app-sdk'
import { localSettingsStore } from '@/store/index'
import NativeOrArtVideo from '../media/NativeOrArtVideo.vue'
import { useSiblingSubtitles } from '../media/use-sibling-subtitle'
import defaultCoverUrl from './assets/default-cover.webp'
import { loadSiblingLyrics } from './lyrics/lyrics-file'
import { lyricsLinesFromCommonTags } from './lyrics/lyrics-metadata'
import MusicDetail from './MusicDetail.vue'
import { MusicEvents, useBusOn, useMediaStore } from './utils/media-store'
import { useMusicSettingsStore } from './utils/music-state'
import { MEDIA_PLAYBACK_TIME } from './utils/playback-time'
import { makeStreamMetadataTokenizer } from './utils/stream-metadata-tokenizer'

const emit = defineEmits<{
  (e: 'setTitle', val: string): void
}>()
const sdk = useFileLiteSdk()
const storeId = inject<Ref<string>>('storeId')!
const mediaStore = useMediaStore(storeId.value)
const audioRef = ref<HTMLAudioElement | null>(null)
const videoHostRef = ref<InstanceType<typeof NativeOrArtVideo> | null>(null)

const mSettingsStore = useMusicSettingsStore()
/**
 * 当前媒体的地址。
 *
 * 跟随路径变化，调用点不必自己重算。
 */
const resolvedMediaUrl = computed(() => {
  const path = mediaStore.mediaItem?.absPath
  return path ? sdk.url(path) : ''
})
const avSrc = computed(() => resolvedMediaUrl.value || undefined)
/** 视频的同名字幕：和视频播放器 App 一样自动找、自动挂（音频不做多余的查找）。 */
const subtitles = useSiblingSubtitles(() => (mediaStore.isVideo ? mediaStore.mediaItem?.absPath ?? '' : ''))
/** 记住「目录 → 媒体」并节流记录播放进度；开关关闭时整个对象是空操作。 */
const playbackTracker = createMediaPlaybackTracker()

let mediaEventsAbort: AbortController | null = null

/** 仅音频、或「视频 + 原生 video」与全局音量/倍速 store 互相同步；Art 视频由 VArtPlayer 本地持久化，且此时无 MusicControl */
function syncVolumeAndRateWithStore(): boolean {
  if (!mediaStore.isVideo)
    return true
  return localSettingsStore.value.isNativePlayer
}

function getActiveHtmlMedia(): HTMLMediaElement | null {
  if (mediaStore.isVideo)
    return videoHostRef.value?.getHtmlVideo() ?? null
  return audioRef.value
}

provide(MEDIA_PLAYBACK_TIME, () => {
  const el = getActiveHtmlMedia()
  if (el && Number.isFinite(el.currentTime))
    return el.currentTime
  return mediaStore.currentTime
})

async function play() {
  if (mediaStore.isVideo)
    await videoHostRef.value?.play()
  else
    await audioRef.value?.play()
}
function pause() {
  if (mediaStore.isVideo)
    videoHostRef.value?.pause()
  else
    audioRef.value?.pause()
}
function previous() {
  mediaStore.playPrev()
}
function next() {
  mediaStore.playNext()
}
function togglePlay() {
  const el = getActiveHtmlMedia()
  if (!el) {
    return
  }
  if (!(el.src || el.currentSrc || avSrc.value)) {
    return
  }
  if (el.paused) {
    void play()
  }
  else {
    pause()
  }
}
function registerMediaEvents(av: HTMLMediaElement | undefined) {
  mediaEventsAbort?.abort()
  mediaEventsAbort = null
  if (!av) {
    return
  }
  const ac = new AbortController()
  mediaEventsAbort = ac
  const { signal } = ac

  /**
   * 元素交到手上时可能**已经**过了 `canplay`：Artplayer 是在自己的 `video:canplay`
   * 处理器里才发出 `ready`，而 NativeOrArtVideo 要等 `ready` 才把元素交出来。
   * 所以这里补一次「就绪即恢复」，否则 Art 路径永远等不到 canplay 事件。
   */
  function restoreIfReady(el: HTMLMediaElement) {
    if (el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      playbackTracker.remember(mediaStore.mediaItem)
      restoreProgress(el)
    }
  }

  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', play)
    navigator.mediaSession.setActionHandler('pause', pause)
    navigator.mediaSession.setActionHandler('previoustrack', previous)
    navigator.mediaSession.setActionHandler('nexttrack', next)
  }

  av.addEventListener('play', () => {
    mediaStore.paused = false
    mediaStore.isLoadedAutoplay = true
    playbackTracker.remember(mediaStore.mediaItem)
  }, { signal })

  av.addEventListener('pause', (evt: Event) => {
    mediaStore.paused = true
    mediaStore.isLoadedAutoplay = false
    // 暂停是「用户离开了」最可靠的信号，把节流窗口里还没落盘的位置补上。
    playbackTracker.flush(mediaStore.mediaItem, evt.target as HTMLMediaElement)
  }, { signal })

  av.addEventListener('ended', () => {
    // 看完不留进度，下次从头开始（连播的下一集由新的 canplay 重新建立记忆）。
    playbackTracker.complete(mediaStore.mediaItem)
    mediaStore.handlePlayEnded()
  }, { signal })

  av.addEventListener('seeking', (evt: Event) => {
    const target = evt.target as HTMLMediaElement
    mediaStore.currentTime = target.currentTime
    // 拖回开头 / 拖到结尾时立刻更新记忆，不必等下一个 timeupdate 窗口。
    playbackTracker.flush(mediaStore.mediaItem, target)
  }, { signal })
  av.addEventListener('seeked', (evt: Event) => {
    mediaStore.currentTime = (evt.target as HTMLMediaElement).currentTime
  }, { signal })

  av.addEventListener('volumechange', () => {
    if (syncVolumeAndRateWithStore())
      mSettingsStore.setAudioVolume(av.volume * 100)
  }, { signal })
  av.addEventListener('ratechange', () => {
    if (syncVolumeAndRateWithStore())
      mediaStore.playbackRate = av.playbackRate
  }, { signal })

  av.addEventListener('canplay', (evt: Event) => {
    const target = evt.target as HTMLMediaElement
    mediaStore.duration = target.duration
    playbackTracker.remember(mediaStore.mediaItem)
    restoreProgress(target)
    if (mediaStore.isLoadedAutoplay) {
      void play()
    }
  }, { signal })

  av.addEventListener('timeupdate', (evt: Event) => {
    const target = evt.target as HTMLMediaElement
    mediaStore.currentTime = target.currentTime
    playbackTracker.track(mediaStore.mediaItem, target)
  }, { signal })

  restoreIfReady(av)
}

/**
 * 从本机记忆里恢复播放位置。
 *
 * 只在 `canplay` 里试一次：同一条目只取一次位置，否则用户主动拖到别处、播放器再次
 * 缓冲时又会被拽回记忆里的位置。
 */
function restoreProgress(el: HTMLMediaElement) {
  const position = playbackTracker.takeResumePosition(mediaStore.mediaItem)
  if (position == null) {
    return
  }
  el.currentTime = position
  mediaStore.currentTime = position
}

/** 页面隐藏 / 关闭时补写一次：这两个时机之后不会再有 pause 事件。 */
function flushActiveProgress() {
  playbackTracker.flush(mediaStore.mediaItem, getActiveHtmlMedia())
}

function clearMediaSessionHandlers() {
  if (!('mediaSession' in navigator)) {
    return
  }
  try {
    navigator.mediaSession.setActionHandler('play', null)
    navigator.mediaSession.setActionHandler('pause', null)
    navigator.mediaSession.setActionHandler('previoustrack', null)
    navigator.mediaSession.setActionHandler('nexttrack', null)
  }
  catch {
    // Some environments reject clearing handlers
  }
}

function clearAudioMediaSessionMetadata() {
  if (!('mediaSession' in navigator)) {
    return
  }
  try {
    navigator.mediaSession.metadata = null
  }
  catch {
    /* ignore */
  }
}

/** OS / browser media popup: title, artist, album, artwork (embedded cover or default). */
function setAudioMediaSessionMetadata(item: MediaItem) {
  if (!('mediaSession' in navigator) || item.type !== 'music') {
    return
  }
  const title = item.titleDisplay
  const artist = item.artist?.trim() ?? ''
  const album = item.album?.trim() ?? ''
  const coverSrc = item.cover?.trim() || defaultCoverUrl
  const artwork: MediaImage[] = [
    item.cover
      ? { src: coverSrc, sizes: '512x512' }
      : { src: coverSrc, sizes: '512x512', type: 'image/webp' },
  ]
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist: artist || undefined,
      album: album || undefined,
      artwork,
    })
  }
  catch (e) {
    console.warn('[mediaSession.metadata]', e)
  }
}

function onVideoHtmlReady(video: HTMLVideoElement) {
  registerMediaEvents(video)
  if (syncVolumeAndRateWithStore()) {
    changeVolume(mSettingsStore.audioVolume)
    changeSpeed(mediaStore.playbackRate)
  }
}

function changeCurrentTime(newTime: number) {
  const el = getActiveHtmlMedia()
  if (el) {
    el.currentTime = newTime
    mediaStore.currentTime = newTime
  }
}
function changeVolume(val: number) {
  const el = getActiveHtmlMedia()
  if (el) {
    el.volume = val / 100
  }
}
function changeSpeed(val: number = 1) {
  const el = getActiveHtmlMedia()
  if (!el) {
    return
  }
  try {
    el.playbackRate = val
  }
  catch (e: any) {
    window.$message.error(e.message)
  }
}

watch(
  () => mSettingsStore.audioVolume,
  (vol) => {
    if (syncVolumeAndRateWithStore())
      changeVolume(vol)
  },
)
watch(
  () => mediaStore.playbackRate,
  (rate) => {
    if (syncVolumeAndRateWithStore())
      changeSpeed(rate)
  },
)

watch(
  () => mediaStore.mediaItem,
  async (item: MediaItem | null, previous?: MediaItem | null) => {
    // 切条目之前：上一个文件如果还在节流窗口里，这里补写一次（此时音频元素还停在旧媒体上）。
    if (previous) {
      playbackTracker.flush(previous, getActiveHtmlMedia())
    }
    if (!item) {
      emit('setTitle', '')
      clearAudioMediaSessionMetadata()
      return
    }
    emit('setTitle', item.filename || '')
    const playbackRate = mediaStore.playbackRate
    if (!mediaStore.isVideo) {
      audioRef.value?.load()
    }

    if (item.type === 'music') {
      setAudioMediaSessionMetadata(item)
    }
    else {
      clearAudioMediaSessionMetadata()
    }

    await nextTick()
    setTimeout(() => {
      if (syncVolumeAndRateWithStore())
        changeSpeed(playbackRate)
    })
  },
  { immediate: true },
)

/**
 * 封面是异步从共享缩略图缓存来的（可能命中缓存，也可能要解析一次才拿到）：
 * 变化后要刷新系统媒体面板的 artwork，否则它会一直停在默认封面。
 */
watch(
  () => mediaStore.mediaItem?.cover,
  () => {
    const item = mediaStore.mediaItem
    if (item && item.type === 'music') {
      setAudioMediaSessionMetadata(item)
    }
  },
)

/**
 * 标签（标题 / 艺术家 / 专辑 / 歌词）的加载时机。
 *
 * **盯地址 + 条目 guid**：地址变了（切歌、路径更新）要重新解析；同一个地址被换成
 * 新的 MediaItem（例如列表被整体重建）也必须重来一次，否则新条目是空标签，
 * 标题 / 艺术家 / 歌词会丢到下一次切歌为止。
 * 同时用 watcher cleanup 中止上一首的在途解析。
 *
 * 封面不在这里：它由 `useMediaCoverController` 从共享缩略图缓存取（≤512px 降采样），
 * 用同一份原始解析再抽一次全分辨率图只会白占内存。
 */
watch(
  [resolvedMediaUrl, () => mediaStore.mediaItem?.guid],
  ([url], _previous, onCleanup) => {
    const item = mediaStore.mediaItem
    if (!url || !item || item.type !== 'music') {
      return
    }
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    void loadMusicMetadata(controller.signal)
  },
  { immediate: true },
)

async function loadMusicMetadata(signal: AbortSignal) {
  const item = mediaStore.mediaItem
  if (!item || item.type !== 'music' || !avSrc.value || signal.aborted) {
    return
  }
  const loadGuid = item.guid
  let tokenizer: IRandomAccessTokenizer | null = null
  try {
    // 传 signal：切歌时中止在途的 Range 请求，避免旧解析抢在新解析前面落地
    tokenizer = await makeStreamMetadataTokenizer(avSrc.value, undefined, undefined, signal)
    if (signal.aborted || mediaStore.mediaItem?.guid !== loadGuid) {
      return
    }
    const meta = await parseFromTokenizer(tokenizer, {
      duration: false,
    })
    if (signal.aborted || mediaStore.mediaItem?.guid !== loadGuid) {
      return
    }
    const { common } = meta
    const artistJoined = common.artists?.filter(Boolean).length
      ? common.artists!.filter(Boolean).join(', ')
      : (common.artist ?? common.albumArtist)?.trim()

    item.applyEmbeddedTags({
      title: common.title,
      artist: artistJoined,
      album: common.album,
      year: common.year ?? undefined,
      lyricsLines: lyricsLinesFromCommonTags(common.lyrics, meta.native),
    })
    if (mediaStore.mediaItem?.guid === loadGuid) {
      setAudioMediaSessionMetadata(item)
    }
  }
  catch (e) {
    console.warn('[loadMusicMetadata]', e)
    if (mediaStore.mediaItem?.guid === loadGuid) {
      setAudioMediaSessionMetadata(mediaStore.mediaItem)
    }
  }
  finally {
    await tokenizer?.close().catch(() => {})
  }

  // 同名 sidecar 是用户直接编辑的歌词，优先于内嵌标签；没有 sidecar 时保留上面解析出的标签歌词。
  // 放在 try/catch 之外：标签解析失败时 sidecar 仍然要加载。
  if (mediaStore.mediaItem?.guid === loadGuid) {
    const lines = await loadSiblingLyrics(item.absPath, sdk)
    if (lines?.length && mediaStore.mediaItem?.guid === loadGuid)
      item.setLyricsLines(lines)
  }
}

watch(
  () => mediaStore.isVideo,
  () => {
    if (mediaStore.isVideo) {
      return
    }
    nextTick(() => {
      registerMediaEvents(audioRef.value ?? undefined)
      changeVolume(mSettingsStore.audioVolume)
      changeSpeed(mediaStore.playbackRate)
    })
  },
  { immediate: true },
)

useBusOn(mediaStore.mediaBus, MusicEvents.ACTION_TOGGLE_PLAY, togglePlay)
useBusOn(mediaStore.mediaBus, MusicEvents.ACTION_PLAY, play)
useBusOn(mediaStore.mediaBus, MusicEvents.ACTION_PAUSE, pause)
useBusOn(mediaStore.mediaBus, MusicEvents.ACTION_CHANGE_CURRENT_TIME, (...args: unknown[]) => {
  changeCurrentTime(args[0] as number)
})

/** 关标签页 / 切到后台不会触发 pause，播放位置得在这两个时机自己补进去。 */
useEventListener(window, 'pagehide', flushActiveProgress)
useEventListener(document, 'visibilitychange', () => {
  if (document.hidden) {
    flushActiveProgress()
  }
})

onBeforeUnmount(() => {
  flushActiveProgress()
  mediaEventsAbort?.abort()
  mediaEventsAbort = null
  clearMediaSessionHandlers()
  clearAudioMediaSessionMetadata()
})
</script>

<template>
  <div class="player-core" :class="[mediaStore.isVideo ? 'is-video' : 'is-audio']">
    <NativeOrArtVideo
      v-if="mediaStore.isVideo && avSrc"
      ref="videoHostRef"
      class="player-core-video-host"
      :src="avSrc"
      :autoplay="mediaStore.isLoadedAutoplay"
      :controls="true"
      :filename="mediaStore.mediaItem?.filename ?? ''"
      :subtitles="subtitles"
      @media-element-ready="onVideoHtmlReady"
    />
    <template v-else>
      <audio v-show="false" ref="audioRef" :src="avSrc" controls />
      <MusicDetail class="player-core-music-detail" />
    </template>
  </div>
</template>

<style lang="scss" scoped>
.player-core {
  height: 100%;
  width: 100%;
  border-radius: inherit;
  overflow: hidden;

  // 视频信箱底色与主题无关，必须是黑
  &.is-video {
    display: flex;
    flex-direction: column;
    // vgo-allow: 视频信箱底色与主题无关，必须是黑
    background-color: #000;

    .player-core-video-host {
      flex: 1;
      min-height: 0;
      width: 100%;
    }
  }
  &.is-audio {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    justify-content: stretch;
    min-height: 0;
    audio {
      width: 80%;
    }
    .player-core-music-detail {
      flex: 1;
      min-height: 0;
      width: 100%;
    }
  }
}
</style>
