<script lang="ts" setup>
import type { CoverTheme } from './utils/cover-theme'
import type { SdkEntry } from '@/sdk/contract'
import { useFileLiteSdk } from '@/sdk/use-app-sdk'
import { guid } from '@/utils'
import { isSupportedMediaFormat } from '@/utils/is'
import { joinPath, normalizePath } from '@/views/FileManager/utils'
import MusicControl from './MusicControl.vue'
import PlayerCore from './PlayerCore.vue'
import MusicPlaylist from './Playlist/index.vue'
import { sampleCoverTheme } from './utils/cover-theme'
import { useMediaCoverController } from './utils/media-cover'
import { useMediaStore } from './utils/media-store'
import { MediaItem } from './utils/music-state'

const sdk = useFileLiteSdk()

const storeId = ref(`mediaStore_${guid()}`)
// 向所有子组件传参
provide('storeId', storeId)

const mediaStore = useMediaStore(storeId.value)
const showPlaylist = ref(false)

/**
 * 封面加载器：当前曲目与歌单每一行的封面都从共享缩略图缓存取（见 media-cover.ts）。
 * 每行通过 inject 拿它，关窗时统一回收 objectURL。
 */
const mediaCover = useMediaCoverController(mediaStore, sdk)
provide('mediaCover', mediaCover)

// 背景只保留从封面采样出来的 CSS 渐变，同时把采样主色作为播放器局部的主题色。
const coverTheme = ref<CoverTheme | null>(null)
let coverThemeRequest = 0
watch(
  () => mediaStore.mediaItem?.cover,
  async (cover) => {
    const request = ++coverThemeRequest
    if (!cover) {
      coverTheme.value = null
      return
    }
    const theme = await sampleCoverTheme(cover)
    if (request !== coverThemeRequest)
      return
    coverTheme.value = theme
  },
  { immediate: true },
)

const hasCoverTheme = computed(() => !!coverTheme.value?.primary)

const coverBackgroundStyle = computed(() => {
  const theme = coverTheme.value
  if (!theme)
    return {}
  const style: Record<string, string> = { '--media-cover-bg': theme.gradient }
  if (theme.primary) {
    style['--media-primary-rgb-light'] = theme.primary.lightRgb
    style['--media-primary-rgb-dark'] = theme.primary.darkRgb
    style['--media-on-primary-rgb-light'] = theme.primary.onPrimaryLightRgb
    style['--media-on-primary-rgb-dark'] = theme.primary.onPrimaryDarkRgb
  }
  return style
})

onBeforeUnmount(() => {
  coverThemeRequest += 1
  mediaCover.releaseAll()
})

// 每次打开 / 单例复用都把新的播放目标交给播放器。连续复用只认最后一次。
let openRequest = 0
sdk.onOpen(async (launch) => {
  const request = ++openRequest
  if (!launch) {
    return
  }
  const current = await sdk.getLaunch()
  if (request !== openRequest) {
    return
  }
  const basePath = current?.directory || launch.directory
  // A Properties-style launch (selection without a directory listing) still has a target.
  const entries: SdkEntry[] = current?.entries.length
    ? current.entries
    : [{
        name: launch.filename,
        path: launch.path,
        ext: '',
        isDirectory: false,
        size: null,
        lastModified: 0,
      }]

  // 恢复播放按钮 / 再次打开同一个文件：这个单例窗口只是被激活，不能重建 MediaItem。
  // 重建会触发 <audio>.load() 从头播放；而地址没变又不会重新解析标签，
  // 标题 / 艺术家 / 歌词就会丢到下一次切歌为止。
  const targetPath = normalizePath(launch.path || joinPath(basePath, launch.filename))
  if (mediaStore.mediaItem?.absPath === targetPath) {
    return
  }

  const medias = entries
  // size / lastModified 是封面缓存的指纹，不能丢
    .map(entry => new MediaItem(entry.name, basePath, Number(entry.size ?? 0), entry.lastModified ?? 0))
    .filter(media => isSupportedMediaFormat(media.filename))
  const idx = medias.findIndex(media => media.filename === launch.filename)

  mediaStore.playFromList(medias, idx)
})
</script>

<template>
  <div
    class="media-player-wrap"
    :class="{ 'is-video-mode': mediaStore.isVideo, 'has-cover-bg': mediaStore.mediaItem?.cover, 'has-cover-theme': hasCoverTheme }"
    :style="coverBackgroundStyle"
  >
    <div v-if="mediaStore.mediaItem?.cover" class="app-cover-bg" />
    <div class="music-above">
      <div class="media-detail">
        <PlayerCore @set-title="(val: string) => sdk.setTitle(val)" />
      </div>
    </div>

    <Transition name="playlist-panel">
      <div v-if="showPlaylist" class="playlist-overlay">
        <div class="playlist-backdrop" />
        <aside class="playlist-panel vgo-panel">
          <div class="playlist-panel-header">
            <div class="playlist-panel-title">
              <h2>{{ $t('file_lite_i18n.playlist') }}</h2>
              <span class="playlist-panel-count">
                {{ mediaStore.playingList.length ? mediaStore.playingIndex + 1 : 0 }}/{{ mediaStore.playingList.length }}
              </span>
            </div>
            <button
              class="vgo-button vgo-button--text vgo-button--icon"
              :title="$t('file_lite_i18n.close')"
              @click="showPlaylist = false"
            >
              <i-mdi-close />
            </button>
          </div>
          <MusicPlaylist @locate-item="(name: string) => sdk.revealItem(name)" />
        </aside>
      </div>
    </Transition>

    <div class="music-below">
      <MusicControl :playlist-open="showPlaylist" :show-controls="!mediaStore.isVideo" @toggle-playlist="showPlaylist = !showPlaylist" />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.media-player-wrap {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  position: relative;
  overflow: hidden;
  isolation: isolate;
  contain: paint;
  // vgo-allow: 播放器氛围底，刻意保留的渐变
  background:
    radial-gradient(circle at 14% 8%, rgba(var(--vgo-primary-rgb), 0.10), transparent 28%),
    radial-gradient(circle at 88% 0%, rgba(var(--vgo-primary-rgb), 0.12), transparent 32%),
    linear-gradient(145deg, #fff, #f4f4f7 58%, #ececf1);

  &.has-cover-theme {
    --vgo-primary-rgb: var(--media-primary-rgb-light);
    --vgo-primary: rgb(var(--vgo-primary-rgb));
    --vgo-primary-opacity: rgba(var(--vgo-primary-rgb), 0.25);
    --vgo-on-primary: rgb(var(--media-on-primary-rgb-light));
  }

  &.has-cover-bg {
    // vgo-allow: 同上，封面模式下的氛围底
    background:
      linear-gradient(135deg, rgba(255, 255, 255, 0.72), rgba(246, 246, 249, 0.88)),
      radial-gradient(circle at 18% 8%, rgba(var(--vgo-primary-rgb), 0.12), transparent 30%),
      #f6f6f9;
  }

  .app-cover-bg {
    position: absolute;
    inset: 0;
    z-index: 0;
    background: var(--media-cover-bg, transparent);
    opacity: 0.2;
    pointer-events: none;
  }

  .music-above {
    flex: 1;
    overflow: hidden;
    min-height: 0;
    position: relative;
    z-index: 1;
  }

  .media-detail {
    overflow: hidden;
    height: 100%;
    position: relative;
    background: transparent;
  }

  .music-below {
    flex-shrink: 0;
    padding: var(--vgo-space-3) var(--vgo-space-4) var(--vgo-space-4);
    position: relative;
    z-index: 3;
  }
}

.dark .media-player-wrap {
  // vgo-allow: 暗色下的氛围底，同属豁免范围
  background:
    radial-gradient(circle at 12% 8%, rgba(var(--vgo-primary-rgb), 0.12), transparent 28%),
    radial-gradient(circle at 88% 0%, rgba(var(--vgo-primary-rgb), 0.16), transparent 32%),
    linear-gradient(145deg, #141416, #1b1b20 58%, #101014);

  &.has-cover-theme {
    --vgo-primary-rgb: var(--media-primary-rgb-dark);
    --vgo-on-primary: rgb(var(--media-on-primary-rgb-dark));
  }

  &.has-cover-bg {
    // vgo-allow: 同上，封面模式下的氛围底
    background:
      linear-gradient(135deg, rgba(18, 18, 20, 0.58), rgba(18, 18, 20, 0.86)),
      radial-gradient(circle at 18% 8%, rgba(var(--vgo-primary-rgb), 0.18), transparent 30%),
      #141416;
  }
}

.playlist-overlay {
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
}

.playlist-backdrop {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.playlist-panel {
  position: absolute;
  top: var(--vgo-space-4);
  right: var(--vgo-space-4);
  bottom: 100px;
  width: min(360px, calc(100vw - 28px));
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  pointer-events: auto;
  padding: var(--vgo-space-2);
  padding-bottom: 0;

  :deep(.music-play-list) {
    flex: 1;
    min-height: 0;
    padding: 0;
  }
}

.playlist-panel-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--vgo-space-3);
  padding: var(--vgo-space-1);
}

.playlist-panel-title {
  display: flex;
  align-items: baseline;
  gap: var(--vgo-space-2);
  min-width: 0;

  h2 {
    margin: 0;
    font-size: var(--vgo-font-lg);
  }
}

.playlist-panel-count {
  flex-shrink: 0;
  color: var(--vgo-text-secondary);
  font-size: var(--vgo-font-sm);
  font-variant-numeric: tabular-nums;
}

.playlist-panel-enter-active,
.playlist-panel-leave-active {
  transition: opacity var(--vgo-duration-base) ease;

  .playlist-panel,
  .playlist-backdrop {
    transition:
      transform var(--vgo-duration-base) ease,
      opacity var(--vgo-duration-base) ease;
  }
}

.playlist-panel-enter-from,
.playlist-panel-leave-to {
  opacity: 0;

  .playlist-backdrop {
    opacity: 0;
  }

  .playlist-panel {
    opacity: 0;
    transform: translateX(26px) scale(0.98);
  }
}

@media screen and (max-width: 700px) {
  .media-player-wrap .music-below {
    padding: var(--vgo-space-2);
  }

  .playlist-panel {
    top: var(--vgo-space-3);
    right: var(--vgo-space-3);
    left: var(--vgo-space-3);
    width: auto;
  }
}
</style>
