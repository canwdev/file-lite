<script setup lang="ts">
import type { ModalWindowButton } from '@canwdev/vgo-ui'
import type { IAudioMetadata, TagPatch } from 'music-metadata'
import type { MediaItem } from '../utils/music-state'
import { ModalWindow } from '@canwdev/vgo-ui'
import { parseBuffer, updateBuffer } from 'music-metadata'
import { shallowRef } from 'vue'
import MonacoEditor from '@/components/MonacoEditor.vue'
import { useFileLiteSdk } from '@/sdk/use-app-sdk'
import { findSiblingFile } from '../../media/sibling-lookup'
import { parseLrcString } from './lrc'
import { parseVttString } from './vtt'

const props = defineProps<{
  visible: boolean
  target: MediaItem | null
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
}>()

const sdk = useFileLiteSdk()
const editingTarget = shallowRef<MediaItem | null>(null)
const audioPath = ref('')
const sourcePath = ref('')
const sourceKind = ref<'lrc' | 'vtt' | 'tag'>('tag')
const sourceCharset = ref('')
const lyricsText = ref('')
const savedLyricsText = ref('')
const isLoading = ref(false)
const isSaving = ref(false)
const MAX_TAG_EDIT_SIZE = 100 * 1024 * 1024
let loadRequest = 0

const isDirty = computed(() => lyricsText.value !== savedLyricsText.value)

function formatLrcTime(seconds: number): string {
  const safe = Math.max(0, seconds)
  const minutes = Math.floor(safe / 60)
  const wholeSeconds = Math.floor(safe % 60)
  const millis = Math.floor((safe - Math.floor(safe)) * 1000)
  return `${String(minutes).padStart(2, '0')}:${String(wholeSeconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`
}

function serializeLyrics(item: MediaItem): string {
  return (item.lyricsLines ?? [])
    .filter(line => !/^(?:艺术家|标题|专辑|制作|长度|版本):\s/.test(line.text))
    .map((line) => {
      const text = line.words?.length
        ? line.words.map(word => `<${formatLrcTime(word.start)}>${word.text}`).join('')
        : line.text
      return `[${formatLrcTime(line.time)}]${text}`
    })
    .join('\n')
}

async function loadLyrics(item: MediaItem, request: number) {
  isLoading.value = true
  editingTarget.value = item
  audioPath.value = item.absPath
  sourceCharset.value = ''
  sourcePath.value = item.absPath
  sourceKind.value = 'tag'
  lyricsText.value = ''
  savedLyricsText.value = ''

  try {
    const existingPath = await findSiblingFile(item.absPath, ['.lrc', '.vtt'])
    if (request !== loadRequest)
      return
    if (existingPath) {
      const file = await sdk.readText(existingPath)
      if (request !== loadRequest)
        return
      sourcePath.value = existingPath
      sourceKind.value = existingPath.toLowerCase().endsWith('.vtt') ? 'vtt' : 'lrc'
      sourceCharset.value = file.charset
      lyricsText.value = file.text
    }
    else {
      // A missing sidecar means the displayed lyrics came from embedded tags; when there are
      // no lyrics yet, save the first draft to the embedded tag as well.
      lyricsText.value = serializeLyrics(item)
    }
    savedLyricsText.value = lyricsText.value
  }
  catch (error) {
    console.error('[loadLyricsEditor]', error)
    window.$message.warning(error instanceof Error ? error.message : $t('file_lite_i18n.failed_to_read_lyrics'))
    emit('update:visible', false)
  }
  finally {
    if (request === loadRequest)
      isLoading.value = false
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible)
      return
    const item = props.target
    if (!item || item.type !== 'music') {
      emit('update:visible', false)
      return
    }
    void loadLyrics(item, ++loadRequest)
  },
)

async function confirmDiscardChanges(): Promise<boolean> {
  if (!isDirty.value)
    return true
  try {
    await window.$dialog.confirm(
      $t('file_lite_i18n.changes_not_saved_continue_to_ex'),
      $t('file_lite_i18n.unsaved_changes'),
      {
        type: 'warning',
        confirmButtonText: $t('file_lite_i18n.discard'),
        cancelButtonText: $t('file_lite_i18n.cancel'),
      },
    )
    return true
  }
  catch {
    return false
  }
}

async function closeEditor() {
  if (isSaving.value)
    return
  if (await confirmDiscardChanges())
    emit('update:visible', false)
}

function linesForSource(text: string) {
  return sourceKind.value === 'vtt' ? parseVttString(text) : parseLrcString(text)
}

function tagPatchWithPreservedCommonTags(common: IAudioMetadata['common'], text: string): TagPatch {
  return {
    ...common,
    lyrics: {
      text,
      language: 'und',
    },
  } as TagPatch
}

async function writeEmbeddedLyrics(target: MediaItem, path: string, text: string) {
  if (target.size > MAX_TAG_EDIT_SIZE)
    throw new Error($t('file_lite_i18n.audio_too_large_for_tag'))

  const source = new Uint8Array(await sdk.readFile(path))
  const hasId3Header = source.length >= 10
    && source[0] === 0x49
    && source[1] === 0x44
    && source[2] === 0x33
  const id3Version = hasId3Header ? source[3]! : 0
  let patch: TagPatch = {
    lyrics: { text, language: 'und' },
  }
  let replaceId3 = false

  if (hasId3Header && id3Version !== 4) {
    try {
      await window.$dialog.confirm(
        $t('file_lite_i18n.id3_upgrade_warning', [id3Version]),
        $t('file_lite_i18n.save'),
        {
          type: 'warning',
          confirmButtonText: $t('file_lite_i18n.continue'),
          cancelButtonText: $t('file_lite_i18n.cancel'),
        },
      )
    }
    catch {
      return false
    }
    const metadata = await parseBuffer(source, { mimeType: 'audio/mpeg' })
    patch = tagPatchWithPreservedCommonTags(metadata.common, text)
    replaceId3 = true
  }

  const updated = await updateBuffer(source, patch, replaceId3 ? { replaceId3: true } : undefined)
  const output = new Uint8Array(updated.byteLength)
  output.set(updated)
  await sdk.writeFile(path, output.buffer, { conflict: 'overwrite' })
  target.setLyricsLines(parseLrcString(text))
  return true
}

async function saveLyrics() {
  const target = editingTarget.value
  if (!target || !sourcePath.value || isSaving.value)
    return
  try {
    isSaving.value = true
    if (sourceKind.value === 'lrc' || sourceKind.value === 'vtt') {
      await sdk.writeFile(
        sourcePath.value,
        new Blob([lyricsText.value], { type: 'text/plain' }),
        {
          conflict: 'overwrite',
          ...(sourceCharset.value ? { charset: sourceCharset.value } : {}),
        },
      )
      target.setLyricsLines(linesForSource(lyricsText.value))
    }
    else if (!await writeEmbeddedLyrics(target, audioPath.value, lyricsText.value)) {
      return
    }

    savedLyricsText.value = lyricsText.value
    emit('update:visible', false)
    window.$message.success($t('file_lite_i18n.lyrics_saved'))
  }
  catch (error) {
    console.error('[saveLyrics]', error)
    window.$message.warning(error instanceof Error ? error.message : $t('file_lite_i18n.failed_to_save_lyrics'))
  }
  finally {
    isSaving.value = false
  }
}

const buttons = computed<ModalWindowButton[]>(() => {
  const result: ModalWindowButton[] = [
    {
      label: $t('file_lite_i18n.cancel'),
      variant: 'text',
      onClick: () => {
        void closeEditor()
        return false
      },
    },
  ]
  if (isLoading.value || isSaving.value)
    return result
  result.push({
    label: $t('file_lite_i18n.save'),
    variant: 'primary',
    onClick: () => {
      void saveLyrics()
      return false
    },
  })
  return result
})

onBeforeUnmount(() => {
  loadRequest++
})
</script>

<template>
  <ModalWindow
    :visible="visible"
    :title="$t('file_lite_i18n.edit_lyrics')"
    :buttons="buttons"
    :closable="false"
    :mask-closable="false"
    :init-win-options="{ width: 'min(920px, 94vw)' }"
  >
    <div class="lyrics-editor-dialog">
      <div v-if="isLoading" class="lyrics-editor-loading">
        {{ $t('file_lite_i18n.loading') }}
      </div>
      <template v-else>
        <p class="lyrics-editor-path vgo-u-text-overflow" :title="sourcePath">
          {{ sourcePath }}
        </p>
        <MonacoEditor
          :model-value="lyricsText"
          language="plaintext"
          :show-line-numbers="true"
          :word-wrap="true"
          autofocus
          @update:model-value="lyricsText = $event"
        />
      </template>
    </div>
  </ModalWindow>
</template>

<style lang="scss" scoped>
.lyrics-editor-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--vgo-space-2);
  width: min(840px, 84vw);
  height: min(62vh, 620px);
  min-height: 280px;
}

.lyrics-editor-path {
  flex: none;
  margin: 0;
  color: var(--vgo-text-secondary);
  font-size: var(--vgo-font-sm);
}

.lyrics-editor-loading {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  color: var(--vgo-text-secondary);
}
</style>
