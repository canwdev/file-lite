<script setup lang="ts">
import type { MenuItem } from '@canwdev/vgo-ui'
import type { IDrive } from '@/types/server'
import { ContextMenu } from '@canwdev/vgo-ui'
import { baseContextMenuOptions } from '@/utils/context-menu'
import { resolveMenuIcons } from '@/utils/icons'
import { driveIcon, driveList, drivesLoading, driveTitle, loadDrives as refreshDrives } from './ExplorerUI/drives'
import { acceptDirDrag, dropIntoDir, useDragEnabled } from './ExplorerUI/entry-drag'

interface Props {
  currentPath?: string
}

const props = withDefaults(defineProps<Props>(), {
})

const emit = defineEmits(['openDrive', 'openPathInNewTab'])

const { currentPath } = toRefs(props)

const isLoading = drivesLoading

/** 驱动器列表由 drives.ts 共享缓存：拖拽判定「是否同一个卷」也要用它 */
async function loadDrives() {
  await refreshDrives(true)
}

function openFirstDrive() {
  if (driveList.value[0]) {
    emit('openDrive', driveList.value[0])
  }
}

function openDrive(item: IDrive) {
  if (item.path !== currentPath.value) {
    emit('openDrive', item)
  }
}

/**
 * 中键 = 在新标签里打开（与标签栏「中键关闭」、收藏项中键同一套鼠标约定）。
 * `auxclick` 才是中键的那次点击，左键的 `click` 不会走到这里。
 */
function onDriveAuxClick(item: IDrive, event: MouseEvent) {
  if (event.button !== 1) {
    return
  }
  event.preventDefault()
  emit('openPathInNewTab', item.path)
}

/* ------------------------------------------------------------------ */
/* 磁盘根是拖拽落点：拖到磁盘上 = 移动 / 复制（跨卷自动变成复制）到该卷 */
/* ------------------------------------------------------------------ */
const dragEnabled = useDragEnabled()
const dragOverPath = ref<string | null>(null)

function onDriveDragOver(item: IDrive, event: DragEvent) {
  if (!dragEnabled.value) {
    return
  }
  if (!acceptDirDrag(item.path, event)) {
    if (dragOverPath.value === item.path) {
      dragOverPath.value = null
    }
    return
  }
  dragOverPath.value = item.path
}

function onDriveDragLeave(item: IDrive, event: DragEvent) {
  if (dragOverPath.value !== item.path) {
    return
  }
  const next = event.relatedTarget as Node | null
  if (next && (event.currentTarget as Node | null)?.contains(next)) {
    return
  }
  dragOverPath.value = null
}

function onDriveDrop(item: IDrive, event: DragEvent) {
  dragOverPath.value = null
  if (!dragEnabled.value) {
    return
  }
  dropIntoDir(item.path, event)
}

function clearDragOver() {
  dragOverPath.value = null
}

onMounted(() => window.addEventListener('dragend', clearDragOver))
onBeforeUnmount(() => window.removeEventListener('dragend', clearDragOver))

function showDriveMenu(item: IDrive, event: MouseEvent) {
  const items: MenuItem[] = [
    {
      label: $t('file_lite_i18n.open'),
      icon: 'mdi mdi-folder-open-outline',
      onClick: () => openDrive(item),
    },
    {
      label: $t('file_lite_i18n.open_in_new_tab'),
      icon: 'mdi mdi-open-in-new',
      onClick: () => emit('openPathInNewTab', item.path),
    },
  ]

  ContextMenu.showContextMenu({
    x: event.clientX,
    y: event.clientY,
    ...baseContextMenuOptions,
    items: resolveMenuIcons(items),
  })
}

defineExpose({
  loadDrives,
  openFirstDrive,
})
</script>

<template>
  <div class="explorer-sidebar">
    <slot />

    <div class="sidebar-list drive-list">
      <div class="sidebar-list__header">
        <span>{{ $t('file_lite_i18n.locations') }}</span>
        <button
          class="vgo-button vgo-button--text vgo-button--icon vgo-button--sm"
          :title="$t('file_lite_i18n.refresh')"
          :disabled="isLoading"
          @click="loadDrives"
        >
          <i-mdi-reload class="vgo-u-icon-sm" />
        </button>
      </div>
      <button
        v-for="(item, index) in driveList"
        :key="index"
        class="vgo-u-button-reset vgo-list-item sidebar-list__item drive-list__item"
        :title="driveTitle(item)"
        :class="{ 'is-active': item.path === currentPath, 'is-drop-target': dragOverPath === item.path }"
        @click="openDrive(item)"
        @auxclick="onDriveAuxClick(item, $event)"
        @contextmenu.prevent.stop="showDriveMenu(item, $event)"
        @dragover="onDriveDragOver(item, $event)"
        @dragleave="onDriveDragLeave(item, $event)"
        @drop="onDriveDrop(item, $event)"
      >
        <!-- `drive-list__icon` 与 `drive-list__item` 一样是既有选择器契约（e2e 与样式都用它） -->
        <span class="sidebar-list__icon drive-list__icon">
          <MdiIcon :name="driveIcon(item)" class="vgo-u-icon-md" />
        </span>
        <span class="sidebar-list__content">
          <span class="sidebar-list__title vgo-u-text-overflow">{{ item.label }}</span>
          <span v-if="item.total && item.free" class="vgo-progress">
            <span
              :style="{ width: `${((item.total - item.free) / item.total) * 100}%` }"
              class="vgo-progress__value"
            />
          </span>
        </span>
      </button>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.explorer-sidebar {
  height: 100%;
  position: relative;
  display: flex;
  gap: var(--vgo-space-2);
  flex-direction: column;
  background-color: var(--vgo-surface-raised);

  .sidebar-list {
    overflow: auto;

    &__header {
      position: sticky;
      top: 0;
      z-index: var(--vgo-z-sticky);
      display: flex;
      gap: var(--vgo-space-2);
      align-items: center;
      justify-content: space-between;
      padding-left: var(--vgo-space-2);
      font-size: var(--vgo-font-sm);
      color: var(--vgo-text-secondary);
    }

    &__item {
      position: relative;
      width: 100%;
      // 行高取 4px 网格（32px）：高 DPI 分数缩放（125%/150%/175%）下，每行的
      // 容量条才会落在相同的设备像素相位上，不会奇数行比偶数行少画 1px
      min-height: calc(var(--vgo-space-4) * 2);
      padding-inline: var(--vgo-space-2);
      font-size: var(--vgo-font-sm);

      // 高亮只留底色，去掉 vgo-list-item.is-active 的 1px outline，和收藏项保持一致；
      // 写在 is-drop-target 之前，拖拽落点的虚线仍能盖过它
      &.is-active {
        outline: none;
      }

      &.is-drop-target {
        background-color: var(--vgo-primary-opacity);
        outline: 2px dashed var(--vgo-primary);
        outline-offset: -2px;
      }
    }

    &__icon {
      display: flex;
      flex-shrink: 0;
      align-items: center;
      justify-content: center;
      width: var(--vgo-icon-md);
      height: var(--vgo-icon-md);

      img {
        width: 100%;
        height: 100%;
      }
    }

    &__content {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      justify-content: center;

      // 抵消行高增加 2px 对垂直居中的影响，让文字和容量条保持原有纵向位置
      padding-bottom: calc(var(--vgo-space-1) / 2);

      .vgo-progress {
        flex-shrink: 0;
      }
    }

    &__title {
      display: block;
      line-height: 1.4;
      text-align: initial;
    }
  }
}
</style>
