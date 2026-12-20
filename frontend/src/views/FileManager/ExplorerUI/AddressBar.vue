<script setup lang="ts">
import type { ContextMenuInstance, MenuItem } from '@canwdev/vgo-ui'
import type { IEntry } from '@/types/server'
import { ContextMenu, useContextMenuTrigger } from '@canwdev/vgo-ui'
import { useEventListener, useResizeObserver, useThrottleFn, useTimeoutFn } from '@vueuse/core'
import { copyWithToast } from '@/utils'
import { baseContextMenuOptions } from '@/utils/context-menu'
import { resolveMenuIcons } from '@/utils/icons'
import { getBreadcrumbSegments, normalizeListingPath, normalizePath, toWindowsPath } from '../utils'
import { currentChildNameFor } from '../utils/volume-mounts'
import { driveIcon, driveList, loadDrives, pathRootIcon } from './drives'
import { acceptDirDrag, dropIntoDir, useDragEnabled } from './entry-drag'
import { applyFolderListSort, getSortedFolderEntries, readFolderRawList, wasFolderListingOk } from './folder-listing'

export type BreadcrumbSegment = ReturnType<typeof getBreadcrumbSegments>[number]

const props = withDefaults(defineProps<{
  modelValue: string
  /** 所在标签是否可见；切走时为 false，避免在 display:none 下按 0 宽折叠 */
  active?: boolean
  /** Whether this pane is currently flattening subdirectories (Ctrl+B). */
  branchView?: boolean
}>(), {
  active: true,
  branchView: false,
})

const emit = defineEmits<{
  'update:modelValue': [string]
  'navigate': [string, string | null]
  'openPathInNewTab': [string]
  'refresh': []
  'exitBranch': []
}>()

const editing = ref(false)
const editDraft = ref('')
const inputRef = ref<HTMLInputElement | null>(null)
const breadcrumbScrollRef = ref<HTMLElement | null>(null)

/* ---------------------------------------------------------------------------
 * 面包屑是拖拽落点：拖到某一段 = 移动 / 复制（或上传系统文件）到该祖先目录。
 * 只有 crumb 本身是落点；「▼」下拉和它的子目录菜单（Teleport 到 body）都不是。
 * ------------------------------------------------------------------------- */
const dragEnabled = useDragEnabled()
const dragOverPath = ref<string | null>(null)

function onCrumbDragOver(seg: BreadcrumbSegment, event: DragEvent) {
  if (!dragEnabled.value) {
    return
  }
  if (!acceptDirDrag(seg.path, event)) {
    if (dragOverPath.value === seg.path) {
      dragOverPath.value = null
    }
    return
  }
  dragOverPath.value = seg.path
}

function onCrumbDragLeave(seg: BreadcrumbSegment, event: DragEvent) {
  if (dragOverPath.value !== seg.path) {
    return
  }
  const next = event.relatedTarget as Node | null
  if (next && (event.currentTarget as Node | null)?.contains(next)) {
    return
  }
  dragOverPath.value = null
}

function onCrumbDrop(seg: BreadcrumbSegment, event: DragEvent) {
  dragOverPath.value = null
  if (!dragEnabled.value) {
    return
  }
  dropIntoDir(seg.path, event)
}

function clearDragOver() {
  dragOverPath.value = null
}

const segments = computed(() => getBreadcrumbSegments(props.modelValue))

// 面包屑溢出折叠：放不下时不出现滚动条；从左侧隐藏前缀，按宽度尽量多留末尾段
const hiddenPrefixCount = ref(0)

/** 含水平 margin 的占位宽度（浮点 rect，避免 offsetWidth 逐段上取整把总和估大） */
function outerWidth(node: HTMLElement): number {
  const style = getComputedStyle(node)
  return node.getBoundingClientRect().width
    + (Number.parseFloat(style.marginLeft) || 0)
    + (Number.parseFloat(style.marginRight) || 0)
}

/* ---------------------------------------------------------------------------
 * 最左侧固定一个当前根的图标；点击弹出 Storage（盘 / 挂载点）列表。
 * ------------------------------------------------------------------------- */
const rootSegment = computed(() => segments.value[0] ?? null)
const currentMount = computed(() => {
  const path = rootSegment.value ? normalizeListingPath(rootSegment.value.path) : ''
  return driveList.value.find(drive => normalizeListingPath(drive.path) === path) ?? null
})
const currentRootIcon = computed(() => pathRootIcon(rootSegment.value?.path ?? ''))
const currentRootLabel = computed(() => currentMount.value?.label || rootSegment.value?.name || $t('file_lite_i18n.locations'))

function buildStorageItems(): MenuItem[] {
  if (!driveList.value.length) {
    return [{ label: $t('file_lite_i18n.no_locations_available'), disabled: true }]
  }
  const currentRoot = rootSegment.value ? normalizeListingPath(rootSegment.value.path) : ''
  return driveList.value.map(drive => ({
    label: drive.label,
    icon: driveIcon(drive),
    customClass: normalizeListingPath(drive.path) === currentRoot ? 'is-active' : '',
    onClick: () => {
      if (normalizeListingPath(drive.path) === currentRoot) {
        return
      }
      emit('navigate', drive.path, null)
    },
  }))
}

const {
  setTriggerRef: setRootMenuTriggerRef,
  isOpen: rootMenuOpen,
  show: showRootMenu,
  close: closeRootMenu,
} = useContextMenuTrigger({
  ...baseContextMenuOptions,
  items: () => resolveMenuIcons(buildStorageItems()),
})

async function toggleRootMenu() {
  if (editing.value) {
    return
  }
  if (rootMenuOpen.value) {
    closeRootMenu()
    return
  }
  await loadDrives()
  showRootMenu()
}

function recomputeBreadcrumbFit() {
  const el = breadcrumbScrollRef.value
  // 隐藏标签（display:none）宽为 0：不能据此改折叠状态，显示后 ResizeObserver 会再触发
  if (!el || editing.value || !props.active || el.clientWidth <= 0) {
    return
  }

  const style = getComputedStyle(el)
  const available = el.clientWidth
    - (Number.parseFloat(style.paddingLeft) || 0)
    - (Number.parseFloat(style.paddingRight) || 0)
  if (available <= 0) {
    return
  }

  const wraps = Array.from(el.querySelectorAll<HTMLElement>(':scope > .address-bar__crumb-wrap'))
  if (!wraps.length) {
    hiddenPrefixCount.value = 0
    return
  }

  // 同步测量：临时给容器挂上 is-measuring 类，让隐藏段参与布局且不收缩。
  // 整个过程在同一个任务里完成，浏览器不会在中间绘制，所以不会出现
  // 「全部面包屑先显示、下一帧再折叠」的闪烁（切标签页时尤其明显）。
  el.classList.add('is-measuring')
  let nextHidden = 0
  try {
    const root = el.querySelector<HTMLElement>(':scope > .address-bar__root')
    const rootWidth = root ? outerWidth(root) : 0
    const widths = wraps.map(wrap => outerWidth(wrap))
    const total = rootWidth + widths.reduce((sum, width) => sum + width, 0)
    if (total > available + 1) {
      // 至少保留最后一段（过长时靠 is-truncated 省略）
      let used = rootWidth + widths[widths.length - 1]!
      let firstVisible = widths.length - 1
      for (let i = widths.length - 2; i >= 0; i--) {
        used += widths[i]!
        if (used > available + 1) {
          break
        }
        firstVisible = i
      }
      nextHidden = firstVisible
    }
  }
  finally {
    el.classList.remove('is-measuring')
  }

  if (hiddenPrefixCount.value !== nextHidden) {
    hiddenPrefixCount.value = nextHidden
  }
}

// trailing 必须开：splitter / 标签切换时宽度会在 100ms 内连变几次，丢掉最后一次就停在过渡宽度
const recomputeBreadcrumbFitThrottled = useThrottleFn(() => {
  recomputeBreadcrumbFit()
}, 100, true)

useResizeObserver(breadcrumbScrollRef, () => {
  recomputeBreadcrumbFitThrottled()
})

/** 挂载后布局 / 字体可能仍在变，1s 后再走同一套测量 */
const { start: scheduleMountedRemeasure } = useTimeoutFn(() => {
  recomputeBreadcrumbFit()
}, 1000, { immediate: false })

watch(
  () => props.modelValue,
  () => {
    closeCrumbMenu()
    closeRootMenu()
    clearDragOver()
    recomputeBreadcrumbFit()
  },
  { flush: 'post' },
)

watch(editing, (isEditing: boolean) => {
  if (isEditing) {
    closeCrumbMenu()
    closeRootMenu()
  }
  else {
    recomputeBreadcrumbFit()
  }
}, { flush: 'post' })

watch(() => props.active, (active) => {
  if (active) {
    recomputeBreadcrumbFit()
  }
}, { flush: 'post' })

function startEdit() {
  editDraft.value = props.modelValue
  editing.value = true
  nextTick(() => {
    inputRef.value?.focus()
    inputRef.value?.select()
  })
}

function commitFromEdit(opts?: { refreshIfUnchanged?: boolean }) {
  if (!editing.value) {
    return
  }
  const next = normalizePath(editDraft.value.trim() || '/')
  editing.value = false
  if (normalizeListingPath(next) === normalizeListingPath(props.modelValue)) {
    if (opts?.refreshIfUnchanged) {
      emit('refresh')
    }
    return
  }
  // Emit navigate before v-model so the parent still sees the old path when
  // handleOpenPath compares; otherwise basePath updates first and refresh is skipped.
  emit('navigate', next, null)
  emit('update:modelValue', next)
}

function cancelEdit() {
  editing.value = false
}

function onCrumbClick(path: string) {
  if (editing.value) {
    return
  }
  if (normalizeListingPath(path) === normalizeListingPath(props.modelValue)) {
    return
  }
  // Highlight the folder name that's the direct child of the clicked parent path
  let highlightName: string | null = null
  const currentNormalized = normalizeListingPath(props.modelValue)
  const targetNormalized = normalizeListingPath(path)
  if (currentNormalized.startsWith(targetNormalized) && currentNormalized !== targetNormalized) {
    const remaining = currentNormalized.slice(targetNormalized.length)
    highlightName = remaining.split('/').filter(Boolean)[0] || null
  }
  emit('navigate', path, highlightName)
}

/**
 * 面包屑段中键 = 在新标签里打开该祖先目录。和磁盘项 / 收藏项同一套约定；
 * 中键点击（`auxclick`）不会触发左键的 `click`，也不会与 `▼` 下拉冲突——
 * 下拉有自己的按钮，中键落在它上面不会走到这里。
 */
function onCrumbAuxClick(path: string, event: MouseEvent) {
  if (event.button !== 1) {
    return
  }
  event.preventDefault()
  emit('openPathInNewTab', path)
}

function showCrumbMenu(path: string, event: MouseEvent) {
  // 段路径是 listing 形态（带尾斜杠），复制出去的是 canonical 形态：和文件列表里
  // 的「复制路径」保持一致。
  const target = normalizePath(path)
  const items: MenuItem[] = [
    {
      label: $t('file_lite_i18n.open_in_new_tab'),
      icon: 'mdi mdi-open-in-new',
      onClick: () => emit('openPathInNewTab', path),
      divided: true,
    },
    {
      label: $t('file_lite_i18n.copy_path'),
      icon: 'mdi mdi-clipboard-text-outline',
      onClick: () => copyWithToast(target),
    },
    {
      // 平台名不翻译，和「复制路径」共用一条文案，避免为后缀再开一个 key。
      label: `${$t('file_lite_i18n.copy_path')} (Windows)`,
      icon: 'mdi mdi-clipboard-text-outline',
      onClick: () => copyWithToast(toWindowsPath(target)),
    },
  ]

  ContextMenu.showContextMenu({
    x: event.clientX,
    y: event.clientY,
    ...baseContextMenuOptions,
    items: resolveMenuIcons(items),
  })
}

function onBreadcrumbBarClick(event: MouseEvent) {
  if (editing.value) {
    return
  }
  const target = event.target as HTMLElement | null
  if (target?.closest('.address-bar__crumb, .address-bar__crumb-caret, .address-bar__root')) {
    return
  }
  startEdit()
}

function onInputKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    e.preventDefault()
    commitFromEdit({ refreshIfUnchanged: true })
  }
  else if (e.key === 'Escape') {
    e.preventDefault()
    cancelEdit()
  }
}

function onInputBlur() {
  if (!editing.value) {
    return
  }
  commitFromEdit()
}

// ---------------------------------------------------------------------------
// 面包屑「▼」下拉：列出该段目录的子文件夹（按该目录自身排序规则），点击导航。
// 用 vgo-ui 的 ContextMenu 以按钮下拉的形式弹出。
// ---------------------------------------------------------------------------
const CRUMB_MENU_WIDTH = 220
const CRUMB_MENU_MAX_HEIGHT = 360
/** 展开菜单的 caret 会带上这个 class，让菜单的「点击外部关闭」放过触发它的那一下。 */
const CRUMB_MENU_TRIGGER_CLASS = 'address-bar__crumb-caret--menu'

/** 当前展开子目录菜单的面包屑段；null 表示没有打开。 */
const openCrumbPath = ref<string | null>(null)
let crumbMenuInstance: ContextMenuInstance | null = null

/**
 * 当前目录在 `seg` 的哪个子目录里（见 currentChildNameFor 的注释）。
 */
function currentChildName(seg: BreadcrumbSegment): string | null {
  return currentChildNameFor(seg.path, props.modelValue)
}

/** 读取某段的子文件夹；命中缓存时同步返回，避免已加载过的目录再次等待。 */
async function readCrumbSubDirs(path: string): Promise<{ dirs: IEntry[], error: boolean }> {
  if (wasFolderListingOk(path)) {
    return { dirs: getSortedFolderEntries(path).filter(item => item.isDirectory), error: false }
  }
  const raw = await readFolderRawList(path)
  return {
    dirs: applyFolderListSort(path, raw).filter(item => item.isDirectory),
    error: !wasFolderListingOk(path) && raw.length === 0,
  }
}

/** 子文件夹菜单项；当前目录那一条保持高亮，空 / 失败时给一条禁用的提示。 */
function buildCrumbSubDirItems(seg: BreadcrumbSegment, dirs: IEntry[], error: boolean): MenuItem[] {
  if (!dirs.length) {
    return [{ label: error ? $t('file_lite_i18n.failed_to_load_this_folder') : $t('file_lite_i18n.no_files'), disabled: true }]
  }
  const current = currentChildName(seg)
  return dirs.map(dir => ({
    label: dir.name,
    icon: 'mdi mdi-folder',
    customClass: dir.name === current ? 'is-active' : '',
    onClick: () => {
      onCrumbClick(`${seg.path}${dir.name}/`)
    },
  }))
}

function closeCrumbMenu() {
  crumbMenuInstance?.closeMenu()
  crumbMenuInstance = null
  openCrumbPath.value = null
}

/**
 * Scroll the current folder's row into view in the subfolder dropdown (instantly, no
 * smooth scrolling).
 *
 * Not `scrollIntoView`: that also scrolls the outer scrollers (the page), and it cannot
 * work here anyway. The menu's height cap is applied by vgo-ui in a microtask after
 * mount; before that the scroll container is as tall as its content and therefore not
 * scrollable at all, so the target looks "already visible" and the request is dropped.
 * Reading `scrollTop` / `clientHeight` off the container itself and retrying by frame
 * until it really can scroll avoids both problems.
 */
function scrollCrumbMenuToCurrent(instance: ContextMenuInstance | null, index: number, framesLeft = 4) {
  // The menu was closed or replaced (another caret was clicked): this scroll is stale.
  if (!instance || instance !== crumbMenuInstance) {
    return
  }
  const menu = instance.getMenuRef()
  const scroller = menu?.getMenu()?.parentElement
  const item = menu?.getChildItem(index)?.getElement()
  if (!menu || !scroller || !item) {
    return
  }

  // Until the cap is applied the container is as tall as its content, so a written
  // scrollTop collapses back to 0. Retry by frame until it is a real scroller.
  if (scroller.scrollHeight <= scroller.clientHeight && menu.getMaxHeight() <= 0) {
    if (framesLeft > 0) {
      requestAnimationFrame(() => scrollCrumbMenuToCurrent(instance, index, framesLeft - 1))
    }
    return
  }

  const viewTop = scroller.scrollTop
  const viewHeight = scroller.clientHeight
  const offsetTop = item.getBoundingClientRect().top - scroller.getBoundingClientRect().top + viewTop
  const offsetBottom = offsetTop + item.offsetHeight

  if (offsetTop < viewTop) {
    menu.setScrollValue(offsetTop)
  }
  else if (offsetBottom > viewTop + viewHeight) {
    menu.setScrollValue(offsetBottom - viewHeight)
  }
}

/** 点 caret：同一段再点关闭，否则读取子目录后贴在 caret 下方弹出。 */
async function toggleCrumbMenu(seg: BreadcrumbSegment, event: MouseEvent) {
  if (editing.value) {
    return
  }
  const anchor = event.currentTarget as HTMLElement
  if (openCrumbPath.value === seg.path) {
    closeCrumbMenu()
    return
  }
  closeCrumbMenu()
  openCrumbPath.value = seg.path

  const { dirs, error } = await readCrumbSubDirs(seg.path)
  // 读取期间用户点了别处或别的段
  if (openCrumbPath.value !== seg.path) {
    return
  }

  const currentIndex = dirs.findIndex(dir => dir.name === currentChildName(seg))
  const rect = anchor.getBoundingClientRect()
  crumbMenuInstance = ContextMenu.showContextMenu({
    x: rect.left,
    y: rect.bottom + 4,
    minWidth: CRUMB_MENU_WIDTH,
    maxHeight: CRUMB_MENU_MAX_HEIGHT,
    ...baseContextMenuOptions,
    ignoreClickClassName: CRUMB_MENU_TRIGGER_CLASS,
    items: resolveMenuIcons(buildCrumbSubDirItems(seg, dirs, error)),
    onClose: () => {
      anchor.classList.remove(CRUMB_MENU_TRIGGER_CLASS)
      crumbMenuInstance = null
      openCrumbPath.value = null
    },
  })
  anchor.classList.add(CRUMB_MENU_TRIGGER_CLASS)

  // 等菜单项挂载后把当前目录滚进可视区（瞬时，不做平滑滚动）
  if (currentIndex >= 0) {
    const instance = crumbMenuInstance
    requestAnimationFrame(() => scrollCrumbMenuToCurrent(instance, currentIndex))
  }
}

useEventListener(window, 'resize', () => {
  closeCrumbMenu()
})
useEventListener(window, 'dragend', clearDragOver)

onMounted(() => {
  recomputeBreadcrumbFit()
  scheduleMountedRemeasure()
})

onBeforeUnmount(() => {
  closeCrumbMenu()
})

defineExpose({
  focus() {
    startEdit()
  },
})
</script>

<template>
  <div
    class="address-bar vgo-input"
    :class="{ 'is-editing': editing }"
    :title="editing ? '' : `Address bar (Alt+A)`"
  >
    <input
      v-show="editing"
      ref="inputRef"
      v-model="editDraft"
      type="text"
      class="address-bar__input vgo-input"
      :placeholder="$t('file_lite_i18n.path')"
      @keydown="onInputKeydown"
      @blur="onInputBlur"
    >
    <div
      v-show="!editing"
      ref="breadcrumbScrollRef"
      class="address-bar__breadcrumb"
      :class="{ 'has-overflow': hiddenPrefixCount > 0 }"
      role="navigation"
      :aria-label="$t('file_lite_i18n.path')"
      @click="onBreadcrumbBarClick"
    >
      <template v-if="segments.length">
        <button
          :ref="setRootMenuTriggerRef"
          type="button"
          class="address-bar__root vgo-u-button-reset"
          :class="{ 'is-open': rootMenuOpen }"
          :title="currentRootLabel"
          :aria-label="currentRootLabel"
          aria-haspopup="menu"
          @click.stop.prevent="toggleRootMenu"
        >
          <MdiIcon :name="currentRootIcon" />
        </button>
        <template v-for="(seg, index) in segments" :key="seg.path">
          <span
            class="address-bar__crumb-wrap"
            :class="{
              'is-hidden': index < hiddenPrefixCount,
              // 最左侧可见段可收缩省略；行未溢出时 flex-shrink 不会把宽度压没
              'is-truncated': index === hiddenPrefixCount,
            }"
          >
            <button
              type="button"
              class="address-bar__crumb vgo-u-button-reset"
              :class="{ 'is-drop-target': dragOverPath === seg.path }"
              :title="seg.path"
              @click.stop="onCrumbClick(seg.path)"
              @auxclick.stop="onCrumbAuxClick(seg.path, $event)"
              @contextmenu.prevent.stop="showCrumbMenu(seg.path, $event)"
              @dragover="onCrumbDragOver(seg, $event)"
              @dragleave="onCrumbDragLeave(seg, $event)"
              @drop="onCrumbDrop(seg, $event)"
            >
              <span class="address-bar__crumb-text vgo-u-text-overflow">{{ seg.name }}</span>
            </button>
            <button
              v-if="index < segments.length - 1"
              type="button"
              class="address-bar__crumb-caret vgo-u-button-reset"
              :class="{ 'is-open': openCrumbPath === seg.path }"
              :title="`${seg.name} subfolders`"
              :aria-label="`${seg.name} subfolders`"
              :aria-expanded="openCrumbPath === seg.path"
              aria-haspopup="menu"
              @click.stop.prevent="toggleCrumbMenu(seg, $event)"
              @contextmenu.prevent.stop="showCrumbMenu(seg.path, $event)"
            >
              <MdiIcon :name="openCrumbPath === seg.path ? 'chevron-down' : 'chevron-right'" />
            </button>
          </span>
        </template>
      </template>
      <button
        v-else
        type="button"
        class="address-bar__crumb address-bar__crumb--placeholder vgo-u-button-reset"
        @click.stop="startEdit"
      >
        {{ $t('file_lite_i18n.path') }}
      </button>
    </div>
    <button
      v-if="branchView && !editing"
      type="button"
      class="vgo-u-button-reset vgo-badge vgo-badge--primary address-bar__branch"
      :title="`${$t('file_lite_i18n.branch_view')} (Ctrl+B)`"
      :aria-label="`${$t('file_lite_i18n.branch_view')} (Ctrl+B)`"
      @click.stop="emit('exitBranch')"
    >
      <i-mdi-close />
      <span class="address-bar__branch-label">{{ $t('file_lite_i18n.branch_view') }}</span>
    </button>
  </div>
</template>

<style scoped lang="scss">
.address-bar {
  flex: 1;
  min-width: 100px;
  height: var(--vgo-control-md);
  display: flex;
  align-items: stretch;
  transition: border-color var(--vgo-duration-fast) ease;
  padding: 0;
  overflow: hidden;

  &.is-editing {
    border: 1px solid var(--vgo-primary);
    outline: none;
  }
}

.address-bar__input {
  flex: 1;
  width: 100%;
  min-width: 0;
  border: none !important;
  border-radius: var(--vgo-radius);
  line-height: 1;
  padding: 0 var(--vgo-space-2);
  height: 100%;
  font-size: var(--vgo-font-md);
  background: transparent;
  outline: none;
  box-shadow: none !important;
}

.address-bar__breadcrumb {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  overflow: hidden;

  @include when-panel-narrow {
    min-width: 120px;
  }
  padding: 0 var(--vgo-space-1);
  gap: 0;
  font-size: var(--vgo-font-md);
  cursor: text;

}

// 折叠隐藏的前缀段；测量时临时全部显示，但整个过程同步完成、不触发绘制
.address-bar__crumb-wrap.is-hidden {
  display: none;
}

.address-bar__breadcrumb.is-measuring {
  .address-bar__crumb-wrap {
    display: inline-flex;
    flex-shrink: 0;
  }

  .address-bar__crumb-wrap.is-truncated {
    min-width: auto;

    .address-bar__crumb {
      flex-shrink: 0;
      min-width: auto;
    }
  }
}

// 仍略超宽时只让最左侧可见段省略，避免多段一起 flex-shrink 被压成空白
.address-bar__crumb-wrap.is-truncated {
  flex-shrink: 1;
  min-width: 0;

  .address-bar__crumb {
    flex-shrink: 1;
    min-width: 0;
  }
}

// 最左侧：当前根（Storage / 挂载点）图标，点开 Storage 列表
.address-bar__root {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: var(--vgo-icon-md);
  height: var(--vgo-icon-md);
  margin-inline-end: 2px;
  border-radius: var(--vgo-radius);
  color: var(--vgo-text-secondary);
  line-height: 1;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    background: var(--vgo-hover);
    color: var(--vgo-text);
  }

  &:focus-visible {
    outline: 1px solid var(--vgo-primary);
    outline-offset: -1px;
  }

  &.is-open {
    color: var(--vgo-primary);
    background-color: var(--vgo-primary-opacity);
  }

  > svg {
    font-size: var(--vgo-icon-sm);
    line-height: 1;
  }
}

.address-bar__crumb-wrap {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}

.address-bar__crumb {
  flex-shrink: 0;
  max-width: 200px;
  padding: var(--vgo-space-1);
  margin: 0;
  border-radius: var(--vgo-radius);
  line-height: 1.3;
  cursor: pointer;
  text-align: left;

  &:hover,
  &:focus-visible {
    background: var(--vgo-primary-opacity);
  }

  &:focus-visible {
    outline: 1px solid var(--vgo-primary);
    outline-offset: -1px;
  }

  &.is-drop-target {
    background-color: var(--vgo-primary-opacity);
    outline: 2px dashed var(--vgo-primary);
    outline-offset: -2px;
  }
}

.address-bar__branch {
  align-self: center;
  flex-shrink: 0;
  gap: var(--vgo-space-1);
  margin-inline-end: var(--vgo-space-1);
  padding: var(--vgo-space-1) var(--vgo-space-2);
  cursor: pointer;

  &:hover {
    opacity: 0.9;
  }

  @include when-panel-narrow {
    .address-bar__branch-label {
      display: none;
    }
  }
}

.address-bar__crumb--placeholder {
  max-width: none;
  color: var(--vgo-text-placeholder);
}

.address-bar__crumb-text {
  display: block;
  line-height: 1.3;
}

.address-bar__crumb-caret {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: var(--vgo-icon-md);
  height: var(--vgo-icon-md);
  margin: 0 2px;
  border-radius: var(--vgo-radius);
  color: var(--vgo-text-secondary);
  line-height: 1;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    background: var(--vgo-hover);
    color: var(--vgo-text);
  }

  &:focus-visible {
    outline: 1px solid var(--vgo-primary);
    outline-offset: -1px;
  }

  &.is-open {
    color: var(--vgo-primary);
    background-color: var(--vgo-primary-opacity);
  }

  > svg {
    font-size: var(--vgo-icon-sm);
    line-height: 1;
  }
}
</style>
