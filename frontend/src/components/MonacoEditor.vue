<script lang="ts" setup>
import type * as Monaco from 'monaco-editor/editor/editor.api.js'
import { useAppDarkMode } from '@/hooks/use-global-theme'

const props = withDefaults(defineProps<{
  modelValue: string
  language?: string
  placeholder?: string
  showLineNumbers?: boolean
  wordWrap?: boolean
  autofocus?: boolean
}>(), {
  language: 'plaintext',
  placeholder: '',
  showLineNumbers: true,
  wordWrap: true,
  autofocus: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'status': [status: { line: number, column: number, lineCount: number }]
  'ready': []
}>()

const containerRef = ref<HTMLElement>()
const isReady = ref(false)
const isAppDarkMode = useAppDarkMode()

let monacoApi: typeof Monaco | null = null
let editor: Monaco.editor.IStandaloneCodeEditor | null = null
let model: Monaco.editor.ITextModel | null = null
let syncFromProp = false
let disposed = false
let contentSubscription: { dispose: () => void } | null = null
let cursorSubscription: { dispose: () => void } | null = null

function themeName() {
  return isAppDarkMode.value ? 'vs-dark' : 'vs'
}

function emitStatus() {
  if (!editor || !model)
    return
  const position = editor.getPosition()
  emit('status', {
    line: position?.lineNumber ?? 1,
    column: position?.column ?? 1,
    lineCount: model.getLineCount(),
  })
}

function applyModelValue(value: string) {
  if (!model || value === model.getValue())
    return
  syncFromProp = true
  try {
    model.setValue(value)
  }
  finally {
    syncFromProp = false
  }
  emitStatus()
}

function focus() {
  editor?.focus()
}

function layout() {
  editor?.layout()
}

watch(() => props.modelValue, applyModelValue)

watch(() => props.language, (language) => {
  if (monacoApi && model)
    monacoApi.editor.setModelLanguage(model, language || 'plaintext')
})

watch(() => props.placeholder, (placeholder) => {
  editor?.updateOptions({ placeholder: placeholder || undefined })
})

watch(isAppDarkMode, () => {
  if (monacoApi)
    monacoApi.editor.setTheme(themeName())
})

onMounted(async () => {
  try {
    const runtime = await import('@/utils/monaco')
    if (disposed || !containerRef.value)
      return
    monacoApi = runtime.monaco
    const fontFamily = getComputedStyle(containerRef.value).fontFamily
    model = monacoApi.editor.createModel(props.modelValue, props.language || 'plaintext')
    editor = monacoApi.editor.create(containerRef.value, {
      model,
      theme: themeName(),
      fontFamily,
      automaticLayout: true,
      wordWrap: props.wordWrap ? 'on' : 'off',
      minimap: { enabled: false },
      scrollbar: { alwaysConsumeMouseWheel: false },
      lineNumbers: props.showLineNumbers ? 'on' : 'off',
      folding: true,
      glyphMargin: false,
      tabSize: 2,
      insertSpaces: true,
      placeholder: props.placeholder || undefined,
    })
    contentSubscription = editor.onDidChangeModelContent(() => {
      if (syncFromProp || !editor)
        return
      emit('update:modelValue', editor.getValue())
      emitStatus()
    })
    cursorSubscription = editor.onDidChangeCursorPosition(emitStatus)
    isReady.value = true
    emitStatus()
    emit('ready')
    if (props.autofocus) {
      await nextTick()
      if (!disposed)
        focus()
    }
  }
  catch (error) {
    console.error('[MonacoEditor] failed to load monaco', error)
  }
})

onBeforeUnmount(() => {
  disposed = true
  contentSubscription?.dispose()
  cursorSubscription?.dispose()
  editor?.dispose()
  model?.dispose()
  editor = null
  model = null
})

defineExpose({
  focus,
  layout,
})
</script>

<template>
  <div class="monaco-editor-host vgo-u-font-code">
    <div ref="containerRef" class="monaco-editor-container" />
    <div v-if="!isReady" class="monaco-editor-loading">
      Loading...
    </div>
  </div>
</template>

<style lang="scss" scoped>
.monaco-editor-host {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  flex: 1 1 auto;
}

.monaco-editor-container {
  position: absolute;
  inset: 0;
}

.monaco-editor-loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--vgo-text-secondary);
  font-size: var(--vgo-font-sm);
}
</style>
