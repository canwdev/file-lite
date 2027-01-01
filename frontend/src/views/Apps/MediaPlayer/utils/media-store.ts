import type { Emitter } from 'mitt'
import type { MediaItem } from './music-state'
import mitt from 'mitt'
import { defineStore } from 'pinia'
import { LoopModeType, useMusicSettingsStore } from './music-state'

export const MusicEvents = {
  ACTION_PLAY: 'ACTION_PLAY',
  ACTION_PAUSE: 'ACTION_PAUSE',
  ACTION_TOGGLE_PLAY: 'ACTION_TOGGLE_PLAY',
  ACTION_CHANGE_CURRENT_TIME: 'ACTION_CHANGE_CURRENT_TIME',
  ACTION_LOCATE_FILE: 'ACTION_LOCATE_FILE',
}

type MediaBus = Emitter<Record<string, unknown>>

interface MediaStoreState {
  mediaBus: MediaBus
  mediaItem: MediaItem | null
  playingList: MediaItem[]
  playingIndex: number
  shuffleOriginalList: MediaItem[] | null
  paused: boolean
  currentTime: number
  duration: number
  playbackRate: number
  stopCountdown: null
  isPlayEnded: boolean
  isLoadedAutoplay: boolean
}

export function useMediaStore(uniqueStoreName = 'mediaStore') {
  return defineStore(uniqueStoreName, {
    state: (): MediaStoreState => ({
      mediaBus: mitt(),
      mediaItem: null,
      playingList: [],
      playingIndex: 0,
      shuffleOriginalList: null,
      paused: true,
      currentTime: 0,
      duration: 0,
      playbackRate: 1,
      stopCountdown: null,
      isPlayEnded: false,
      isLoadedAutoplay: true,
    }),
    getters: {
      isVideo(state): boolean {
        return !!(state.mediaItem && state.mediaItem.type === 'video')
      },
    },
    actions: {
      playFromList(list: MediaItem[] = [], index = 0) {
        const playItem = list[index]
        if (!playItem) {
          window.$message.error($t('file_lite_i18n.no_media', [index]))
          return
        }

        // 换列表：旧列表里不再出现的条目立刻回收封面 objectURL，
        // 否则每换一次目录都会留下一批不再显示的封面 blob。
        // 按 guid 比而不是对象引用：state 里的条目是 reactive 代理，`includes` 永远为 false
        const nextGuids = new Set(list.map(i => i.guid))
        for (const item of this.playingList) {
          if (!nextGuids.has(item.guid)) {
            item.releaseCoverObjectUrl()
          }
        }

        if (this.mediaItem?.guid !== playItem.guid) {
          this.currentTime = 0
          this.duration = 0
        }
        this.shuffleOriginalList = null
        this.playingList = list
        this.playingIndex = index
        this.mediaItem = playItem
        this.isLoadedAutoplay = true
        if (useMusicSettingsStore().loopMode === LoopModeType.SHUFFLE) {
          this.enableShuffle()
        }
      },

      playPrev() {
        let index = this.playingIndex - 1
        if (index < 0) {
          index = this.playingList.length - 1
        }
        this.playByIndex(index)
      },

      enableShuffle() {
        const currentItem = this.mediaItem
        if (!currentItem || !this.playingList.length) {
          return
        }
        this.shuffleOriginalList = [...this.playingList]
        const rest = this.playingList.filter((_, index) => index !== this.playingIndex)
        for (let i = rest.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1))
          ;[rest[i], rest[j]] = [rest[j]!, rest[i]!]
        }
        this.playingList = [currentItem, ...rest]
        this.playingIndex = 0
      },

      restorePlaylist() {
        const originalList = this.shuffleOriginalList
        if (!originalList) {
          return
        }
        const index = originalList.findIndex(item => item.guid === this.mediaItem?.guid)
        this.playingList = originalList
        this.playingIndex = index >= 0 ? index : 0
        this.shuffleOriginalList = null
      },

      playNext() {
        const mSettingsStore = useMusicSettingsStore()
        let index = this.playingIndex + 1
        if (index > this.playingList.length - 1) {
          if (mSettingsStore.loopMode === LoopModeType.LOOP_SEQUENCE || mSettingsStore.loopMode === LoopModeType.SHUFFLE) {
            index = 0
          }
          else {
            return
          }
        }
        this.playByIndex(index)
      },

      handlePlayEnded() {
        const mSettingsStore = useMusicSettingsStore()
        this.isPlayEnded = true
        if (mSettingsStore.loopMode === LoopModeType.LOOP_SINGLE) {
          this.mediaBus.emit(MusicEvents.ACTION_PLAY)
          return
        }
        if (mSettingsStore.loopMode === LoopModeType.LOOP_REVERSE) {
          this.playPrev()
          return
        }
        this.playNext()
      },

      playByIndex(index: number) {
        const playItem = this.playingList[index]
        if (this.mediaItem?.guid !== playItem?.guid) {
          this.currentTime = 0
          this.duration = 0
        }
        this.mediaItem = playItem
        this.playingIndex = index
        if (import.meta.env.DEV) {
          console.debug('[playByIndex]', index, this.mediaItem)
        }
        setTimeout(() => {
          if (this.isPlayEnded) {
            this.mediaBus.emit(MusicEvents.ACTION_PLAY)
            this.isPlayEnded = false
          }
          else if (this.paused) {
            this.mediaBus.emit(MusicEvents.ACTION_PLAY)
          }
        }, 100)
      },

      reset() {
        this.mediaBus.emit(MusicEvents.ACTION_PAUSE)
        for (const item of this.playingList) {
          item.releaseCoverObjectUrl()
        }
        this.mediaItem = null
        this.playingList = []
        this.playingIndex = 0
        this.shuffleOriginalList = null
        this.paused = true
        this.currentTime = 0
        this.duration = 0
        this.isPlayEnded = false
      },
    },
  })()
}

export function useBusOn(
  mediaBus: Emitter<Record<string, unknown>>,
  event: string,
  fn: (...args: unknown[]) => void,
) {
  onMounted(() => {
    mediaBus.on(event, fn)
  })
  onBeforeUnmount(() => {
    mediaBus.off(event, fn)
  })
}
