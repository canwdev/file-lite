<script setup lang="ts">
import { useMediaQuery, useStorage } from '@vueuse/core'
import { LsKeys } from '@/enum'
import defaultCoverUrl from './assets/default-cover.webp'
import { prepareLyricLines } from './lyrics/lrc'
import LyricsEditorDialog from './lyrics/LyricsEditorDialog.vue'
import { useLyricKaraoke } from './lyrics/use-lyric-karaoke'
import SteamCard from './SteamCard.vue'
import { MusicEvents, useMediaStore } from './utils/media-store'
import { MEDIA_PLAYBACK_TIME } from './utils/playback-time'

const storeId = inject<Ref<string>>('storeId')!
const mediaStore = useMediaStore(storeId.value)

const item = computed(() => mediaStore.mediaItem)
const lyricLines = computed(() => prepareLyricLines(item.value?.lyricsLines ?? [], mediaStore.duration))
const hasLyrics = computed(() => lyricLines.value.length > 0)
const isMobile = useMediaQuery('(max-width: 719px)')
const lyricsEditorVisible = ref(false)
const lyricsVisible = useStorage(LsKeys.MUSIC_LYRICS_VISIBLE, true, localStorage, { listenToStorageChanges: false })
const mobileLyricsFullscreen = useStorage(LsKeys.MOBILE_MUSIC_LYRICS_FULLSCREEN, false, localStorage, { listenToStorageChanges: false })
const isLyricsVisible = computed(() => isMobile.value ? mobileLyricsFullscreen.value : lyricsVisible.value)
const getPlaybackTime = inject(MEDIA_PLAYBACK_TIME, () => mediaStore.currentTime)

const lyricScrollRef = ref<HTMLElement | null>(null)

/**
 * Plain Map — must NOT be reactive. Ref callbacks run every render; mutating a ref<Map>
 * re-triggers render → infinite recursion (“Maximum recursive updates exceeded”).
 */
let lineElMap = new Map<number, HTMLElement>()

function setLineEl(i: number, el: unknown) {
  if (el instanceof HTMLElement) {
    if (lineElMap.get(i) === el)
      return
    lineElMap.set(i, el)
  }
  else {
    lineElMap.delete(i)
  }
}

const { activeLineIndex, syncFrame: syncLyricFrame } = useLyricKaraoke({
  lines: lyricLines,
  getTime: getPlaybackTime,
  isPlaying: () => !mediaStore.paused,
  isEnabled: () => isLyricsVisible.value && hasLyrics.value,
  getLineEl: index => lineElMap.get(index),
})

function lineState(i: number): 'active' | 'near' | 'far' | 'dim' {
  if (activeLineIndex.value < 0)
    return 'dim'
  const distance = Math.abs(i - activeLineIndex.value)
  if (distance === 0)
    return 'active'
  if (distance === 1)
    return 'near'
  if (distance === 2)
    return 'far'
  return 'dim'
}

/** Pause auto center-scroll while user explores lyrics (AMLL-style courtesy). */
const userScrollLockUntil = ref(0)
let scrollLockTimer: ReturnType<typeof setTimeout> | null = null

function notifyUserScroll() {
  userScrollLockUntil.value = performance.now() + 4000
  if (scrollLockTimer)
    clearTimeout(scrollLockTimer)
  scrollLockTimer = setTimeout(() => {
    userScrollLockUntil.value = 0
    if (!mediaStore.paused)
      scrollActiveLineIntoView('smooth')
  }, 4000)
}

function autoScrollAllowed() {
  return performance.now() > userScrollLockUntil.value
}

function scrollToLineEl(el: HTMLElement, behavior: ScrollBehavior) {
  const container = lyricScrollRef.value!
  const elRect = el.getBoundingClientRect()
  const containerRect = container.getBoundingClientRect()
  const absoluteTop = container.scrollTop + (elRect.top - containerRect.top)
  const targetTop = absoluteTop - containerRect.height * 0.38 + elRect.height / 2

  container.scrollTo({ top: targetTop, behavior })
}

function scrollActiveLineIntoView(behavior: ScrollBehavior) {
  const idx = activeLineIndex.value
  const container = lyricScrollRef.value
  if (idx < 0 || !isLyricsVisible.value || !autoScrollAllowed() || !container)
    return
  const el = lineElMap.get(idx)
  if (!el)
    return
  scrollToLineEl(el, behavior)
}

watch(
  activeLineIndex,
  (idx) => {
    if (idx < 0 || !autoScrollAllowed())
      return
    nextTick(() => {
      scrollActiveLineIntoView('smooth')
    })
  },
  { flush: 'post' },
)

watch(
  () => item.value?.guid,
  () => {
    lyricsVisible.value = true
    userScrollLockUntil.value = 0
    lineElMap = new Map()
    nextTick(() => {
      nextTick(() => {
        if (lyricScrollRef.value)
          lyricScrollRef.value.scrollTop = 0
        scrollActiveLineIntoView('auto')
      })
    })
  },
)

/** Lyrics may be replaced after metadata parsing, even with the same line count; center the active line after the new rows mount. */
watch(
  lyricLines,
  (lines) => {
    if (lines.length > 0) {
      nextTick(() => {
        scrollActiveLineIntoView('auto')
      })
    }
  },
  { flush: 'post', immediate: true },
)

watch(
  isLyricsVisible,
  (visible) => {
    if (!visible)
      return
    nextTick(() => {
      scrollActiveLineIntoView('auto')
    })
  },
  { flush: 'post' },
)

watch(
  () => mediaStore.paused,
  (paused) => {
    if (paused) {
      syncLyricFrame()
      return
    }
    if (!autoScrollAllowed())
      return
    nextTick(() => scrollActiveLineIntoView('smooth'))
  },
)

/** Paused seeks (and restored positions) still need a one-off frame sync. */
watch(
  () => mediaStore.currentTime,
  () => {
    if (mediaStore.paused)
      syncLyricFrame()
  },
)

function seekToTime(time: number, index: number) {
  userScrollLockUntil.value = 0
  if (scrollLockTimer)
    clearTimeout(scrollLockTimer)
  mediaStore.mediaBus.emit(MusicEvents.ACTION_CHANGE_CURRENT_TIME, time)
  const el = lineElMap.get(index)
  if (el)
    scrollToLineEl(el, 'smooth')
}

function onLyricKeydown(event: KeyboardEvent, time: number, index: number) {
  if (event.key !== 'Enter' && event.key !== ' ')
    return
  event.preventDefault()
  seekToTime(time, index)
}

function toggleLyricsVisible() {
  if (!hasLyrics.value)
    return
  if (isMobile.value) {
    mobileLyricsFullscreen.value = true
  }
  else {
    lyricsVisible.value = !lyricsVisible.value
  }
}

function showCoverFromLyrics() {
  mobileLyricsFullscreen.value = false
}

function onMusicDetailBodyClick(event: MouseEvent) {
  if (!isMobile.value || !hasLyrics.value)
    return
  if (!mobileLyricsFullscreen.value) {
    mobileLyricsFullscreen.value = true
    return
  }
  const target = event.target
  if (target instanceof Element && target.closest('.lyric-line'))
    return
  mobileLyricsFullscreen.value = false
}

onBeforeUnmount(() => {
  if (scrollLockTimer)
    clearTimeout(scrollLockTimer)
})
</script>

<template>
  <div class="music-detail-root vgo-u-scrollbar">
    <div
      v-if="item"
      class="music-detail-body"
      :class="{
        'has-lyrics': hasLyrics && isLyricsVisible,
        'is-mobile-lyrics-fullscreen': isMobile && mobileLyricsFullscreen && hasLyrics,
      }"
      @click="onMusicDetailBodyClick"
    >
      <!-- With lyrics: two-column AMLL / Apple Music–like -->
      <template v-if="hasLyrics">
        <div class="meta-side">
          <button
            class="cover-toggle"
            type="button"
            :aria-pressed="isLyricsVisible"
            :aria-label="isLyricsVisible ? $t('file_lite_i18n.lyrics') : $t('file_lite_i18n.lyrics')"
            @click.stop="toggleLyricsVisible"
          >
            <SteamCard :src="item.cover || defaultCoverUrl" />
          </button>
          <div class="meta-text">
            <h1 class="track-title">
              {{ item.titleDisplay }}
            </h1>
            <p v-if="item.artist?.trim()" class="track-artist">
              {{ item.artist }}
            </p>
            <p v-if="item.album?.trim()" class="track-album">
              {{ item.album }}
            </p>
          </div>
        </div>
        <section v-show="isLyricsVisible" class="lyrics-side">
          <button
            v-if="item.type === 'music' && hasLyrics"
            class="lyrics-editor-button vgo-button vgo-button--text vgo-button--icon vgo-button--sm"
            type="button"
            :aria-label="$t('file_lite_i18n.edit_lyrics')"
            :title="$t('file_lite_i18n.edit_lyrics')"
            @click.stop="lyricsEditorVisible = true"
          >
            <i-mdi-pencil />
          </button>
          <button
            v-if="isMobile && mobileLyricsFullscreen"
            class="mobile-lyrics-toggle-edge mobile-lyrics-toggle-edge--top"
            type="button"
            :aria-label="$t('file_lite_i18n.show_cover')"
            @click.stop="showCoverFromLyrics"
          />
          <button
            v-if="isMobile && mobileLyricsFullscreen"
            class="mobile-lyrics-toggle-edge mobile-lyrics-toggle-edge--bottom"
            type="button"
            :aria-label="$t('file_lite_i18n.show_cover')"
            @click.stop="showCoverFromLyrics"
          />
          <button
            v-if="isMobile && mobileLyricsFullscreen"
            class="mobile-lyrics-toggle-edge mobile-lyrics-toggle-edge--left"
            type="button"
            :aria-label="$t('file_lite_i18n.show_cover')"
            @click.stop="showCoverFromLyrics"
          />
          <button
            v-if="isMobile && mobileLyricsFullscreen"
            class="mobile-lyrics-toggle-edge mobile-lyrics-toggle-edge--right"
            type="button"
            :aria-label="$t('file_lite_i18n.show_cover')"
            @click.stop="showCoverFromLyrics"
          />
          <div
            ref="lyricScrollRef"
            class="lyrics-scroll vgo-u-scrollbar"
            @wheel.passive="notifyUserScroll"
            @pointerdown="notifyUserScroll"
          >
            <ul class="lyrics-list">
              <li
                v-for="(ln, i) in lyricLines"
                :key="`${item.guid}-${i}-${ln.time}`"
                :ref="(el) => setLineEl(i, el)"
                class="lyric-line"
                :data-state="lineState(i)"
                :aria-current="i === activeLineIndex ? 'true' : undefined"
                role="button"
                tabindex="0"
                @click="seekToTime(ln.time, i)"
                @keydown="onLyricKeydown($event, ln.time, i)"
              >
                <span class="lyric-original">
                  <template v-if="ln.words?.length">
                    <span
                      v-for="(word, wordIndex) in ln.words"
                      :key="wordIndex"
                      class="lyric-word"
                    ><span class="lyric-word-idle">{{ word.text }}</span><span
                      v-if="i === activeLineIndex"
                      class="lyric-word-fill"
                    >{{ word.text }}</span></span>
                  </template>
                  <template v-else>{{ ln.text }}</template>
                </span>
                <span v-if="ln.translation" class="lyric-translation">{{ ln.translation }}</span>
              </li>
            </ul>
          </div>
        </section>
      </template>

      <!-- No lyrics: original centered layout -->
      <div v-else class="music-detail-inner">
        <SteamCard :src="item.cover || defaultCoverUrl" />
        <div class="text-column">
          <h1 class="track-title">
            {{ item.titleDisplay }}
          </h1>
          <p v-if="item.artist?.trim()" class="track-artist">
            {{ item.artist }}
          </p>
          <p v-if="item.album?.trim()" class="track-album">
            {{ item.album }}
          </p>
        </div>
      </div>
    </div>

    <div v-else class="music-detail-empty">
      <p class="empty-hint" />
    </div>
    <LyricsEditorDialog v-model:visible="lyricsEditorVisible" :target="item" />
  </div>
</template>

<style lang="scss" scoped>
.music-detail-root {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: auto;
  display: flex;
  align-items: stretch;
  justify-content: center;
  padding: clamp(12px, 4vw, 52px);
  box-sizing: border-box;
  overflow: auto;
  scrollbar-width: none;

  background: transparent;
}

/* 确保内容在背景层之上 */
.music-detail-body,
.music-detail-empty {
  position: relative;
  z-index: 1;
}

.music-detail-body {
  width: 100%;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;

  &.has-lyrics {
    align-items: stretch;
    max-width: 1200px;
    margin: 0 auto;
    display: grid;
    grid-template-columns: minmax(200px, 42%) minmax(0, 1fr);
    gap: clamp(20px, 4vw, 48px);
  }
}

.lyrics-editor-button {
  position: absolute;
  z-index: 4;
  top: var(--vgo-space-2);
  right: var(--vgo-space-2);
  opacity: 0.5;
  transition: opacity var(--vgo-duration-fast) ease;

  &:focus-visible {
    opacity: 1;
  }
}

@media (max-width: 719px) {
  .music-detail-body.has-lyrics {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(220px, 42vh);
    align-items: stretch;
  }

  .music-detail-body.has-lyrics.is-mobile-lyrics-fullscreen {
    position: relative;
    display: block;
  }

  .music-detail-body.is-mobile-lyrics-fullscreen .meta-side {
    display: none;
  }

  .music-detail-body.is-mobile-lyrics-fullscreen .lyrics-side {
    position: absolute;
    inset: 0;
    max-width: none;
  }

  .music-detail-body.is-mobile-lyrics-fullscreen .lyrics-scroll {
    min-height: 0;
  }

  .mobile-lyrics-toggle-edge {
    position: absolute;
    z-index: 2;
    right: 0;
    left: 0;
    height: var(--vgo-control-lg);
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
    touch-action: manipulation;
  }

  .mobile-lyrics-toggle-edge--top {
    top: 0;
  }

  .mobile-lyrics-toggle-edge--bottom {
    bottom: 0;
  }

  .mobile-lyrics-toggle-edge--left,
  .mobile-lyrics-toggle-edge--right {
    top: 0;
    bottom: 0;
    width: var(--vgo-control-lg);
    height: auto;
  }

  .mobile-lyrics-toggle-edge--left {
    left: 0;
    right: unset;
  }

  .mobile-lyrics-toggle-edge--right {
    right: 0;
    left: unset;
  }
}

.meta-side {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: clamp(14px, 2.5vh, 24px);
  text-align: center;
  min-width: 0;
}

@media (min-width: 720px) {
  .meta-side {
    align-self: center;
  }
}

.meta-text {
  max-width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.35em;
}

.cover-toggle {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  line-height: 0;
  border-radius: 18px;

  &:focus-visible {
    outline: 2px solid var(--el-color-primary);
    outline-offset: 6px;
  }
}

.lyrics-side {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  max-width: 1200px;
}

.lyrics-scroll {
  flex: 1;
  min-height: 160px;
  overflow-x: hidden;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--vgo-scrollbar) 40%, transparent) transparent;

  &::-webkit-scrollbar-thumb {
    background-color: color-mix(in srgb, var(--vgo-scrollbar) 40%, transparent);

    &:hover {
      background-color: color-mix(in srgb, var(--vgo-scrollbar-hover) 55%, transparent);
    }
  }
}

.lyrics-list {
  list-style: none;
  margin: 0;
  padding: min(38vh, 220px) 16px min(42vh, 240px);
}

.lyric-line {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--vgo-space-2);
  margin: 0;
  padding: var(--vgo-space-3);
  text-align: left;
  line-height: 1.38;
  letter-spacing: -0.02em;
  color: var(--vgo-text-secondary);
  opacity: 0.42;
  cursor: pointer;
  transition:
    color var(--vgo-duration-base) ease,
    opacity var(--vgo-duration-base) ease;

  &:focus-visible {
    outline: 2px solid var(--vgo-primary);
    outline-offset: 2px;
  }

  &[data-state='active'] {
    color: var(--vgo-text);
    opacity: 1;
    transform: scale(1.01);
  }

  &:hover {
    background-color: var(--vgo-overlay-control);
    border-radius: var(--vgo-radius-lg);
  }
}

.lyrics-side:hover .lyrics-editor-button {
  opacity: 1;
}

.lyric-original {
  font-size: clamp(1.25rem, 2.6vw, 1.8rem);
  font-weight: 650;
}

.lyric-word {
  position: relative;
  display: inline-block;
  white-space: pre-wrap;
}

.lyric-word-idle {
  opacity: 0.4;

  .lyric-line:not([data-state='active']) & {
    opacity: 1;
  }
}

.lyric-word-fill {
  position: absolute;
  inset: 0;
  overflow: hidden;
  color: var(--vgo-text);
  white-space: pre;
  clip-path: inset(0 100% 0 0);
  pointer-events: none;
}

.lyric-translation {
  color: inherit;
  font-size: clamp(0.9rem, 1.65vw, 1.1rem);
  font-weight: 500;
}

@media (max-width: 719px) {
  .lyrics-list {
    padding-inline: var(--vgo-space-2);
  }
}

/* ——— layout without lyrics (legacy) ——— */
.music-detail-inner {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: clamp(20px, 4vh, 36px);
  width: 100%;
  max-width: 960px;
  margin: auto;
}

@media (min-width: 720px) {
  .music-detail-inner {
    flex-direction: row;
    gap: clamp(28px, 4vw, 42px);
    text-align: left;
  }

  .music-detail-inner .text-column {
    align-items: flex-start;
    text-align: left;
  }
}

.meta-side .steam-card-container {
  max-width: min(64vmin, 320px);
}

.text-column {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 0.35em;
}

.track-title {
  margin: 0;
  font-size: clamp(1.35rem, 4.2vw, 2.125rem);
  font-weight: 600;
  letter-spacing: -0.03em;
  line-height: 1.15;
  text-wrap: balance;
  max-width: 100%;
}

.track-artist {
  margin: 0.15em 0 0;
  font-size: clamp(1.05rem, 2.8vw, 1.35rem);
  font-weight: 500;
  letter-spacing: -0.02em;
  color: var(--el-text-color-regular, rgba(245, 245, 247, 0.88));
  max-width: 100%;
}

.track-album {
  margin: 0;
  font-size: clamp(0.9rem, 2.2vw, 1.05rem);
  font-weight: 400;
  letter-spacing: -0.01em;
  color: var(--el-text-color-secondary, rgba(245, 245, 247, 0.55));
  max-width: 100%;
}

.music-detail-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  opacity: 0.75;
  margin: auto;
}

.empty-hint {
  margin: 0;
  font-size: 0.95rem;
  color: var(--el-text-color-secondary);
}
</style>
