<script setup lang="ts">
import type { MenuItem } from '@canwdev/vgo-ui'
import type { ExplorerPaneView } from './ExplorerUI/explorer-tabs-store'
import type { FileSelectResult } from './types'
import type { IEntry } from '@/types/server'
import { ContextMenu } from '@canwdev/vgo-ui'
import { useDebounceFn } from '@vueuse/core'
import { clearLastOpenedMediaInDir, useLastOpenedMediaResume } from '@/hooks/use-media-playback'
import { shortcutScopeKey, useShortcut } from '@/hooks/use-shortcut'
import { localSettingsStore } from '@/store'
import { bytesToSize, formatTimeHMS } from '@/utils'
import { baseContextMenuOptions } from '@/utils/context-menu'
import { fs } from '@/utils/fs'
import { resolveMenuIcons } from '@/utils/icons'
import { OpenWithEnum } from '../Apps/apps'
import AddressBar from './ExplorerUI/AddressBar.vue'
import { driveIcon, driveList, driveTitle, loadDrives } from './ExplorerUI/drives'
import { createDefaultFileFilter } from './ExplorerUI/file-filter'
import FileList from './ExplorerUI/FileList.vue'
import FilterBar from './ExplorerUI/FilterBar.vue'
import { useFavourites } from './ExplorerUI/hooks/use-favourites'
import { useNavigation } from './ExplorerUI/hooks/use-navigation'
import { getLastDirName, getParentPath, normalizeListingPath } from './utils'
import { ExplorerEvents, useExplorerBusOn } from './utils/bus'

const props = withDefaults(
  defineProps<{
    // 当前目录，由外壳持有
    path: string
    // 是否文件(夹)选择器；entries 表示文件和文件夹一起选；save 只看当前目录，不挑条目
    selectFileMode?: 'file' | 'folder' | 'entries' | 'save'
    // 文件选择器允许多选
    multiple?: boolean
    // 只展示内容
    contentOnly?: boolean
    // 文件后缀过滤正则，如 "\\.(mp4|webm|mkv)$"
    fileFilterPattern?: string
    // 每次打开选择器都会变：用它复位选择器自己的输入（过滤条件）
    requestId?: number
    // 快捷键作用域，供主文件管理器和文件选择器隔离
    shortcutScope: string
    // 所在标签项是否活动（拆分项里的两个面板会同时为 true）：决定是否首次加载与恢复滚动
    active?: boolean
    // 本面板是不是当前聚焦的面板：拆分项里两个面板只有一个是
    focused?: boolean
    // 面板自己的图标大小偏好；不传则用全局设置
    view?: ExplorerPaneView
  }>(),
  {
    multiple: false,
    contentOnly: false,
    active: true,
    focused: true,
  },
)
const emit = defineEmits<{
  'update:path': [string]
  'update:view': [ExplorerPaneView]
  'handleSelect': [FileSelectResult]
  'cancelSelect': []
  'openPathInNewTab': [string]
}>()
const { selectFileMode, multiple, shortcutScope } = toRefs(props)
// 选择器模式下禁用全部文件管理器快捷键
const shortcutsDisabled = computed(() => Boolean(selectFileMode.value))
// 选择器固定了 fileFilterPattern 时锁住过滤条，用户不能清除或改动
const filterLocked = computed(() => Boolean(selectFileMode.value && props.fileFilterPattern))
provide(shortcutScopeKey, shortcutScope.value)
const { isStared, toggleStar, starList } = useFavourites()

/**
 * 路径由外壳持有，这里只做受控绑定。
 *
 * 受控 prop 要等父组件重渲染才会回传，而 `useNavigation` 在赋值后马上就会读它，
 * 所以本地留一份 `currentPath`：面板内部导航写入时同步生效并上报外壳；外壳从
 * 侧边栏 / 收藏 / `?navPath=` 改了 `path` 时，再通过下面的 watch 触发刷新。
 */
const currentPath = ref(props.path)
const basePath = computed({
  get: () => currentPath.value,
  set: (value: string) => {
    if (value === currentPath.value) {
      return
    }
    currentPath.value = value
    emit('update:path', value)
  },
})

/**
 * 平铺列表的开关必须是面板内同步可读的 ref：切目录时要立刻关掉，
 * 否则紧跟着的 `getListFn` 还会读到旧的 `props.view.branch`，把新目录又平铺一遍。
 */
const branchListing = ref(Boolean(props.view?.branch) && !props.selectFileMode)

function syncBranchViewProp(enabled: boolean) {
  if (Boolean(props.view?.branch) === enabled)
    return
  const base = props.view ?? {
    iconSizeList: localSettingsStore.value.iconSizeList,
    iconSizeGrid: localSettingsStore.value.iconSizeGrid,
  }
  emit('update:view', { ...base, branch: enabled })
}

function disableBranchListing() {
  if (!branchListing.value)
    return false
  branchListing.value = false
  syncBranchViewProp(false)
  return true
}

/**
 * Leaving branch view from the address-bar badge: only flip the pane view and let the
 * prop watcher reload the normal listing. Toggling `branchListing` here would make that
 * watcher see no change and skip the refresh.
 */
function exitBranchView() {
  if (!branchListing.value)
    return
  syncBranchViewProp(false)
}

const {
  isLoading,
  loadError,
  files,
  handleOpen,
  handleRefresh,
  basePathNormalized,
  handleOpenPath,
  navigationHistory,
  goBack,
  goForward,
  allowUp,
  goUp,
  highlightFolderName,
} = useNavigation({
  basePath,
  flatListing: branchListing,
  beforeOpenPath: ({ sameDir }) => {
    if (!disableBranchListing())
      return
    // 仍在同一目录：关掉平铺后要强制重拉普通列表
    if (sameDir)
      return { forceRefresh: true }
  },
  getListFn: async ({ signal } = {}) => {
    // 列表读取走门面；失败一律抛出，由 use-navigation 统一转成列表区的错误状态。
    if (signal?.aborted) {
      return []
    }
    return await fs.list(basePath.value, {
      showHidden: localSettingsStore.value.showHidden,
      recursive: branchListing.value,
      signal,
    })
  },
})

const debounceHandleRefresh = useDebounceFn(() => {
  handleRefresh()
}, 100)

// 外壳换了路径：本地同步后刷新；面板内部导航已经同步过，跳过，避免重复请求
watch(() => props.path, (path) => {
  if (path === currentPath.value) {
    return
  }
  disableBranchListing()
  currentPath.value = path
  void handleRefresh()
})

watch(() => props.view?.branch, (branch) => {
  if (props.selectFileMode)
    return
  const next = Boolean(branch)
  if (next === branchListing.value)
    return
  branchListing.value = next
  void handleRefresh()
})

watch(() => localSettingsStore.value.showHidden, () => {
  if (branchListing.value)
    void handleRefresh()
})

/**
 * 保活的面板：挂载时（活动标签）拉一次；之后每次被激活，
 * 没数据就拉一次，有数据只恢复滚动位置（隐藏期间尺寸为 0，虚拟列表需要重新量）。
 */
onMounted(() => {
  if (props.active && props.path) {
    void handleRefresh()
  }
})

watch(() => props.active, (active) => {
  if (!active) {
    return
  }
  if (!files.value.length) {
    void handleRefresh()
    return
  }
  void nextTick(() => fileListRef.value?.restoreViewport?.())
})

const addressBarPath = computed({
  get: () => basePath.value,
  set: (v: string) => {
    basePath.value = v
  },
})

/**
 * 「还没选中位置」：面板不列任何目录，改为展示挂载点列表。
 *
 * 判断依据是**原始**路径（`props.path`）而不是 `basePathNormalized`——后者会把空串
 * 归一成 `/`，正是这个状态要被区分掉的东西。
 */
const isUnselected = computed(() => !currentPath.value)

/** 未选中状态下点一个挂载点：进入它的根 */
function openMount(path: string) {
  void handleOpenPath(normalizeListingPath(path))
}

onMounted(() => {
  // 挂载点列表在未选中状态下就是全部内容，必须保证已加载。
  void loadDrives()
})

const fileListRef = ref()
const hasFileList = computed(() => Boolean(fileListRef.value))
const filterBarRef = ref<InstanceType<typeof FilterBar> | null>(null)
const filterState = ref(createDefaultFileFilter())
const filterDirectories = computed(() => !selectFileMode.value)
const lastMediaResume = useLastOpenedMediaResume(basePathNormalized, files)

/**
 * 播放按钮的提示：`[时间] 标题`。
 *
 * 位置直接拼进 `play_0` 的参数里 —— 不为这个组合再造一条文案。
 */
const lastMediaTitle = computed(() => {
  const resume = lastMediaResume.value
  if (!resume) {
    return ''
  }
  const label = resume.progress
    ? `[${formatTimeHMS(resume.progress.time)}] ${resume.item.name}`
    : resume.item.name
  return $t('file_lite_i18n.play_0', [label])
})

function playLastOpenedMedia() {
  const resume = lastMediaResume.value
  if (!resume) {
    return
  }
  handleOpen({
    item: resume.item,
    openWith: OpenWithEnum.MediaPlayer,
    list: fileListRef.value?.sortedFiles ?? files.value,
  })
}

function clearCurrentLastOpenedMedia() {
  clearLastOpenedMediaInDir(basePathNormalized.value)
}

function clearFilter() {
  // 选择器的过滤条件由 fileFilterPattern 决定，用户不能清除
  if (filterLocked.value) {
    return
  }
  filterState.value = {
    ...filterState.value,
    text: '',
  }
}

watch(basePathNormalized, () => {
  if (!props.fileFilterPattern) {
    clearFilter()
  }
})

/**
 * 选择器在两次请求之间保持挂载，过滤条件属于单次请求的输入：每次请求都从该
 * 请求的 `fileFilterPattern` 重新开始。否则上一次按后缀过滤的条件会留到下一次
 * （尤其是下一次不传 `extensions`，看起来就像继承了上一次的过滤）。
 */
watch(
  () => [props.requestId, props.fileFilterPattern] as const,
  ([, pattern]) => {
    filterState.value = pattern
      ? { text: pattern, regex: true, caseSensitive: false }
      : createDefaultFileFilter()
  },
  { immediate: true },
)

watch(isLoading, async (loading) => {
  if (!loading && highlightFolderName.value) {
    await nextTick()
    const name = highlightFolderName.value
    highlightFolderName.value = null
    fileListRef.value?.selectByNames([name])
  }
})

async function runWithFileListAtPath(targetBasePath: string, action: (fileList: any) => void) {
  const normalizedTargetPath = normalizeListingPath(targetBasePath)
  if (normalizedTargetPath !== basePathNormalized.value) {
    await handleOpenPath(normalizedTargetPath)
    await nextTick()
  }
  if (!fileListRef.value) {
    return
  }
  action(fileListRef.value)
}

/**
 * Tabs stay mounted, so every pane hears these events. Only the focused explorer
 * pane may change directory; a file-selector pane is not a browsing tab.
 */
function acceptsExplorerReveal(): boolean {
  return props.focused && !selectFileMode.value
}

// Listen for SELECT_COLLECTED event from App windows
useExplorerBusOn(ExplorerEvents.SELECT_COLLECTED, async ({ basePath: targetBasePath, names }: { basePath: string, names: string[] }) => {
  if (!acceptsExplorerReveal()) {
    return
  }
  await runWithFileListAtPath(targetBasePath, fileList => fileList.selectByNames(names))
})

useExplorerBusOn(ExplorerEvents.REVEAL_ITEM, async ({ basePath: targetBasePath, name }: { basePath: string, name: string }) => {
  if (!acceptsExplorerReveal()) {
    return
  }
  await runWithFileListAtPath(targetBasePath, fileList => fileList.selectAndReveal(name))
})

async function jumpToHistory(index: number) {
  const hist = navigationHistory.value
  const item = hist?.history[index]
  if (!hist || !item?.path) {
    return
  }
  hist.currentIndex = index
  await handleOpenPath(item.path, false)
}

function showStarredMenu(event: MouseEvent) {
  const paths = starList.value
  const items: MenuItem[] = paths.length
    ? paths.map(path => ({
        label: getLastDirName(path) || path,
        icon: path === basePathNormalized.value ? 'mdi mdi-star' : 'mdi mdi-folder-star-outline',
        attrs: { title: path },
        onClick: () => handleOpenPath(path),
      }))
    : [{ label: $t('file_lite_i18n.no_locations_available'), disabled: true }]

  ContextMenu.showContextMenu({
    x: event.clientX,
    y: event.clientY,
    ...baseContextMenuOptions,
    items: resolveMenuIcons(items),
  })
}

function showHistoryMenu(direction: 'back' | 'forward', event: MouseEvent) {
  const hist = navigationHistory.value
  if (!hist) {
    return
  }

  const stack = direction === 'back'
    ? hist.history.slice(0, hist.currentIndex).map((item, index) => ({ item, index })).reverse()
    : hist.history.slice(hist.currentIndex + 1).map((item, offset) => ({ item, index: hist.currentIndex + 1 + offset }))

  if (!stack.length) {
    return
  }

  const items: MenuItem[] = stack.map(({ item, index }) => ({
    label: item.path,
    icon: direction === 'back' ? 'mdi mdi-arrow-left' : 'mdi mdi-arrow-right',
    onClick: () => jumpToHistory(index),
  }))

  ContextMenu.showContextMenu({
    x: event.clientX,
    y: event.clientY,
    ...baseContextMenuOptions,
    items: resolveMenuIcons(items),
  })
}

/**
 * 导航按钮中键 = 把「这一键要去的目录」在新标签里打开，而不是在当前面板里导航。
 *
 * Back / Forward 用 `getPrevious` / `getNext` **预览**历史里的相邻项：它们只读不移动
 * 历史指针，所以当前面板不受任何影响；Up 取父目录（和 `goUp` 同一个函数）。
 * Refresh 不在这里——它没有目标目录，中键保持原来的刷新语义。
 */
function onNavAuxClick(action: 'back' | 'forward' | 'up', event: MouseEvent) {
  if (event.button !== 1) {
    return
  }
  const hist = navigationHistory.value
  const target = action === 'back'
    ? hist?.getPrevious()?.path
    : action === 'forward'
      ? hist?.getNext()?.path
      : (allowUp.value ? getParentPath(basePath.value) : '')
  if (!target) {
    return
  }
  event.preventDefault()
  emit('openPathInNewTab', target)
}

// 启动App
function handleFileListOpen({ item, openWith }: { item: IEntry, openWith?: string }) {
  // save 模式只挑目录：双击文件不该打开 App，文件名由底部输入框决定
  if (selectFileMode.value === 'save' && !item.isDirectory) {
    return
  }
  if ((selectFileMode.value === 'file' || selectFileMode.value === 'entries') && !item.isDirectory) {
    // 多选时双击其中一项应返回全部已选条目，而不是只返回被双击的那个
    const picked = multiple.value
      ? (selectFileMode.value === 'entries' ? selectedEntriesForPick() : selectedFilesForPick())
      : []
    const items = picked.length > 1 ? picked : [item]
    emit('handleSelect', { items, item: items[0], basePath: fileListRef.value.basePath })
    return
  }
  return handleOpen({
    item,
    openWith,
    list: localSettingsStore.value.openAppWithFilteredList
      ? fileListRef.value.filteredFiles
      : fileListRef.value.sortedFiles,
  })
}

function selectedFilesForPick(): IEntry[] {
  return (fileListRef.value?.selectedItems ?? []).filter((i: IEntry) => !i.isDirectory)
}

/** `entries` 模式：已选条目原样返回，包含文件夹。 */
function selectedEntriesForPick(): IEntry[] {
  return [...(fileListRef.value?.selectedItems ?? [])]
}

/**
 * 选择器右键菜单的 Select：文件模式返回已选文件，文件夹模式返回选中的文件夹
 * （没有选中条目时就是当前目录，与底部 Select Folder 一致）。
 */
function handleSelectFromMenu() {
  if (!fileListRef.value) {
    return
  }
  const basePath = fileListRef.value.basePath
  if (selectFileMode.value === 'entries') {
    const items = selectedEntriesForPick()
    if (!items.length) {
      return
    }
    emit('handleSelect', { items, item: items[0], basePath })
    return
  }
  if (selectFileMode.value === 'folder') {
    const folder = (fileListRef.value.selectedItems ?? []).find((i: IEntry) => i.isDirectory)
    if (folder) {
      emit('handleSelect', { items: [folder], item: folder, basePath })
    }
    else {
      emit('handleSelect', { basePath })
    }
    return
  }
  const files = selectedFilesForPick()
  if (!files.length) {
    return
  }
  emit('handleSelect', { items: files, item: files[0], basePath })
}

// 是否选中了一个文件夹（entries 模式下文件夹是选择结果，不是要进入的目录）
const isSelectAFolder = computed(() => {
  if (selectFileMode.value === 'entries') {
    return false
  }
  const items = fileListRef.value.selectedItems
  if (items.length !== 1) {
    return false
  }
  return items[0].isDirectory
})
// 处理选择操作
function handleSelect() {
  let items = fileListRef.value.selectedItems
  // entries 模式：文件和文件夹一起返回，选中文件夹也不进入
  if (selectFileMode.value === 'entries') {
    if (!items.length) {
      return
    }
    emit('handleSelect', { items, item: items[0], basePath: fileListRef.value.basePath })
    return
  }
  // 打开文件夹
  if (isSelectAFolder.value) {
    handleOpen({ item: items[0], list: fileListRef.value.files })
    return
  }
  if (selectFileMode.value === 'folder' || selectFileMode.value === 'save') {
    // save 模式由外壳的底部输入框负责提交（它拿着文件名）
    emit('handleSelect', { basePath: fileListRef.value.basePath })
  }
  if (!items.length) {
    return
  }
  if (selectFileMode.value === 'file') {
    items = items.filter((i: IEntry) => !i.isDirectory)
    if (!items.length) {
      return
    }
    emit('handleSelect', { items, item: items[0], basePath: fileListRef.value.basePath })
  }
}

const addressBarRef = ref<InstanceType<typeof AddressBar> | null>(null)

useShortcut({
  disabled: shortcutsDisabled,
  scope: shortcutScope.value,
  combo: 'alt+a',
  description: 'Focus address bar',
  handler: () => addressBarRef.value?.focus(),
})

useShortcut({
  disabled: shortcutsDisabled,
  scope: shortcutScope.value,
  combo: 'alt+f',
  description: 'Focus filter bar',
  handler: () => filterBarRef.value?.focus(),
})

useShortcut({
  disabled: shortcutsDisabled,
  scope: shortcutScope.value,
  combo: 'alt+d',
  description: 'Toggle favorite folder',
  handler: () => toggleStar(basePathNormalized.value),
})

useShortcut({
  disabled: shortcutsDisabled,
  scope: shortcutScope.value,
  combo: 'alt+arrowup',
  description: 'Go up',
  handler: goUp,
})

useShortcut({
  disabled: shortcutsDisabled,
  scope: shortcutScope.value,
  combo: 'alt+arrowleft',
  description: 'Go back',
  handler: goBack,
})

useShortcut({
  disabled: shortcutsDisabled,
  scope: shortcutScope.value,
  combo: 'alt+arrowright',
  description: 'Go forward',
  handler: goForward,
})

useShortcut({
  disabled: shortcutsDisabled,
  scope: shortcutScope.value,
  combo: 'backspace',
  description: 'Go up',
  handler: goUp,
})

defineExpose({
  isSelectAFolder,
  handleSelect,
  handleSelectFromMenu,
  hasFileList,
})
</script>

<template>
  <div class="explorer-main">
    <div v-if="!contentOnly" class="explorer-header vgo-panel vgo-panel--flat">
      <div class="explorer-toolbar">
        <div class="explorer-toolbar-stack">
          <div class="explorer-toolbar-path">
            <div class="explorer-toolbar-nav">
              <button
                :disabled="!navigationHistory?.canBack"
                class="vgo-button vgo-button--text vgo-button--icon vgo-button--md"
                :title="`${$t('file_lite_i18n.back')} (alt+left)`"
                @click="goBack"
                @auxclick="onNavAuxClick('back', $event)"
                @contextmenu.prevent.stop="showHistoryMenu('back', $event)"
              >
                <i-mdi-arrow-left />
              </button>
              <button
                :disabled="!navigationHistory?.canForward"
                class="vgo-button vgo-button--text vgo-button--icon vgo-button--md"
                :title="`${$t('file_lite_i18n.forward')} (alt+right)`"
                @click="goForward"
                @auxclick="onNavAuxClick('forward', $event)"
                @contextmenu.prevent.stop="showHistoryMenu('forward', $event)"
              >
                <i-mdi-arrow-right />
              </button>
              <button
                class="vgo-button vgo-button--text vgo-button--icon vgo-button--md"
                :disabled="!allowUp"
                :title="`${$t('file_lite_i18n.up')} (alt+up)`"
                @click="goUp"
                @auxclick="onNavAuxClick('up', $event)"
              >
                <i-mdi-arrow-up />
              </button>
              <button
                class="vgo-button vgo-button--text vgo-button--icon vgo-button--md"
                :title="`${$t('file_lite_i18n.refresh')} (ctrl+r)`"
                @click="debounceHandleRefresh"
              >
                <i-mdi-refresh />
              </button>
              <button
                class="vgo-button vgo-button--text vgo-button--icon vgo-button--md"
                :title="`${$t('file_lite_i18n.toggle_favorite')} (alt+d)`"
                @click="toggleStar(basePathNormalized)"
                @contextmenu.prevent.stop="showStarredMenu($event)"
              >
                <MdiIcon :name="isStared(basePathNormalized) ? 'star' : 'star-outline'" />
              </button>
            </div>
            <AddressBar
              ref="addressBarRef"
              v-model="addressBarPath"
              :active="active"
              :branch-view="branchListing"
              @exit-branch="exitBranchView"
              @navigate="(path: string, highlightName: string | null) => { highlightFolderName = highlightName; handleOpenPath(path) }"
              @open-path-in-new-tab="$emit('openPathInNewTab', $event)"
              @refresh="debounceHandleRefresh"
            />
          </div>
          <div class="explorer-toolbar-filters">
            <FilterBar
              ref="filterBarRef"
              v-model="filterState"
              :locked="filterLocked"
              @clear="clearFilter"
            />
          </div>
        </div>
      </div>
    </div>
    <div class="explorer-content-wrap vgo-u-scrollbar">
      <div class="explorer-file-panel">
        <!-- 还没选中位置：给挂载点列表，而不是默认钻进整个文件系统的根 -->
        <div v-if="isUnselected" class="explorer-mount-list vgo-u-scrollbar">
          <div class="explorer-mount-list__title">
            {{ $t('file_lite_i18n.locations') }}
          </div>
          <button
            v-for="mount in driveList"
            :key="mount.path"
            type="button"
            class="vgo-u-button-reset vgo-list-item explorer-mount-list__row"
            :title="driveTitle(mount)"
            @click="openMount(mount.path)"
          >
            <MdiIcon :name="driveIcon(mount)" />
            <span class="explorer-mount-list__name vgo-u-text-overflow">{{ mount.label }}</span>
            <span v-if="mount.total" class="explorer-mount-list__meta">
              {{ bytesToSize(mount.free ?? 0) }} free
            </span>
          </button>
          <div v-if="!driveList.length" class="vgo-empty">
            {{ $t('file_lite_i18n.no_locations_available') }}
          </div>
        </div>
        <FileList
          v-else
          ref="fileListRef"
          v-model:is-loading="isLoading"
          :files="files"
          :load-error="loadError"
          :filter="filterState"
          :filter-directories="filterDirectories"
          :base-path="basePathNormalized"
          :select-file-mode="selectFileMode"
          :multiple="multiple"
          :content-only="contentOnly"
          :focused="focused"
          :view="view"
          @update:view="$emit('update:view', $event)"
          @open="handleFileListOpen"
          @open-path="(path: string) => handleOpenPath(path)"
          @select="handleSelectFromMenu"
          @open-path-in-new-tab="$emit('openPathInNewTab', $event)"
          @clear-filter="clearFilter"
          @refresh="debounceHandleRefresh"
        />
        <Transition name="last-media-fab">
          <div v-if="lastMediaResume && !selectFileMode" class="last-media-fab-wrapper">
            <button
              class="vgo-button vgo-button--primary vgo-button--round vgo-button--lg"
              :title="lastMediaTitle"
              @click="playLastOpenedMedia"
            >
              <i-mdi-play />
            </button>
            <button
              class="vgo-button vgo-button--round vgo-button--sm fab-close"
              :title="$t('file_lite_i18n.clear_remembered_media')"
              @click.stop="clearCurrentLastOpenedMedia"
            >
              <i-mdi-close />
            </button>
          </div>
        </Transition>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.explorer-main {
  // 工具栏 / 列表的窄布局看本面板宽度，不是整窗视口（拆分时尤其重要）
  container-type: inline-size;
  container-name: explorer-pane;

  .explorer-header {
    padding: var(--vgo-space-1) var(--vgo-space-1);
    border-bottom: 1px solid var(--vgo-border);

    .explorer-toolbar {
      display: flex;
      align-items: center;
      min-width: 0;
      width: 100%;

      &-nav {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-shrink: 0;
        gap: var(--vgo-space-1);
      }

      &-stack {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        flex: 1;
        width: 100%;
        min-width: 0;
        gap: var(--vgo-space-1);
        font-size: var(--vgo-font-md);

        @include when-panel-narrow {
          display: flex;
          flex-direction: column;
          align-items: stretch;
          gap: var(--vgo-space-1);
        }
      }

      &-path {
        display: flex;
        align-items: center;
        min-width: 0;
        overflow: hidden;
        gap: var(--vgo-space-1);

        @include when-panel-narrow {
          // 窄面板：导航按钮与地址栏各占一行，两行都铺满整宽
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          width: 100%;
        }
      }

      &-filters {
        display: flex;
        align-items: center;
        justify-self: end;
        min-width: 0;
        gap: var(--vgo-space-1);

        @include when-panel-narrow {
          width: 100%;
        }
      }
    }
  }

  .explorer-content-wrap {
    flex: 1;
    overflow: auto;
    display: flex;
  }

  .explorer-file-panel {
    position: relative;
    flex: 1;
    height: 100%;
    min-width: 0;
    min-height: 0;
  }

  // 未选中位置时的挂载点列表：布局只有这一层，视觉全部来自 vgo 原语
  .explorer-mount-list {
    display: flex;
    flex-direction: column;
    gap: var(--vgo-space-1);
    width: 100%;
    max-width: 520px;
    margin: 0 auto;
    padding: var(--vgo-space-4);

    &__title {
      font-size: var(--vgo-font-sm);
      color: var(--vgo-text-secondary);
    }

    &__row {
      width: 100%;
      min-height: var(--vgo-control-md);
      padding-inline: var(--vgo-space-2);
      text-align: left;
      gap: var(--vgo-space-2);
    }

    &__name {
      flex: 1;
      min-width: 0;
      line-height: 1.4;
    }

    &__meta {
      flex-shrink: 0;
      font-size: var(--vgo-font-sm);
      color: var(--vgo-text-secondary);
    }
  }

  .last-media-fab-wrapper {
    position: absolute;
    right: var(--vgo-space-4);
    bottom: 48px;
    z-index: var(--vgo-z-sticky);

    .fab-close {
      position: absolute;
      top: calc(var(--vgo-space-2) * -1);
      right: calc(var(--vgo-space-2) * -1);
    }
  }

  .last-media-fab-enter-active,
  .last-media-fab-leave-active {
    transition:
      opacity var(--vgo-duration-base) ease,
      transform var(--vgo-duration-base) ease;
  }

  .last-media-fab-enter-from,
  .last-media-fab-leave-to {
    opacity: 0;
    transform: scale(0.6);
  }
}
</style>
