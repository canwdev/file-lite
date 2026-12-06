<script setup lang="ts">
import type { AppParams } from './apps'
import type { AppWindowState } from './apps-store'
import { WindowDock, WindowStack } from '@canwdev/vgo-ui'
import ShortcutScopeProvider from '@/components/ShortcutScopeProvider.vue'
import { useElementFullscreen } from '@/hooks/use-fullscreen'
import { baseContextMenuOptions } from '@/utils/context-menu'
import explorerBus, { ExplorerEvents } from '@/views/FileManager/utils/bus'
import AppEscToClose from './AppEscToClose.vue'
import { appWindows, defaultAppTitle } from './apps-store'
import AppSdkProvider from './AppSdkProvider.vue'
import PluginHost from './plugins/PluginHost.vue'
import PluginIcon from './plugins/PluginIcon.vue'
import { builtinAppOf, pluginOf, targetChrome, targetComponent, targetIcon } from './registry'

function componentOf(win: AppWindowState) {
  return win.data.target.kind === 'builtin' ? targetComponent(win.data.target) : null
}

const DEFAULT_WINDOW_SIZE = {
  width: 'min(960px, 90vw)',
  height: 'min(720px, 85vh)',
}

const WINDOW_STYLE = {
  minWidth: '320px',
  minHeight: '200px',
  outline: 'none',
}

function initWinOptions(win: AppWindowState) {
  const chrome = targetChrome(win.data.target)
  return {
    width: chrome?.width ?? DEFAULT_WINDOW_SIZE.width,
    height: chrome?.height ?? DEFAULT_WINDOW_SIZE.height,
  }
}

// 所有 App 窗口都从视口中间弹出（ViewPortWindow 的 initCenter 默认就是 true）
function windowProps(win: AppWindowState) {
  return {
    class: 'app-window',
    style: WINDOW_STYLE,
    initWinOptions: initWinOptions(win),
  }
}

function contentAttrs(win: AppWindowState) {
  return { 'data-shortcut-scope': `app:${win.id}`, 'data-win-content': win.id }
}

const { isSupported: isFullscreenSupported, fullscreenElement, toggleFullscreen } = useElementFullscreen()

/** Window whose content fills the screen; read back from the fullscreen element itself. */
const fullscreenWinId = computed(() => {
  const element = fullscreenElement.value
  if (!(element instanceof HTMLElement)) {
    return null
  }
  return element.querySelector<HTMLElement>('[data-win-content]')?.dataset.winContent ?? null
})

/** Content fullscreen targets the window's `.vgo-window__body`; the window frame stays behind. */
function contentBodyOf(win: AppWindowState) {
  const content = document.querySelector<HTMLElement>(`[data-win-content="${win.id}"]`)
  return content?.closest<HTMLElement>('.vgo-window__body') ?? null
}

function toggleContentFullscreen(win: AppWindowState) {
  void toggleFullscreen(contentBodyOf(win))
}

function setTitle(win: AppWindowState, title: string) {
  win.title = title || defaultAppTitle(win.data)
}

/** Apps with unsaved state expose `confirmDismiss`; every close path asks it first. */
function bindAppInstance(win: AppWindowState, el: unknown) {
  const confirmDismiss = (el as { confirmDismiss?: () => Promise<boolean> | boolean } | null)?.confirmDismiss
  appWindows.setCloseGuard(win.id, typeof confirmDismiss === 'function' ? confirmDismiss : null)
}

function restoreOrMinimizeWindow(win: AppWindowState) {
  if (win.maximized) {
    win.maximized = false
  }
}

/** Parent listing path of a canonical file path: "/a/b.txt" -> "/a/". */
function parentListingPath(path: string) {
  const slash = path.lastIndexOf('/')
  return slash >= 0 ? path.slice(0, slash + 1) : ''
}

function handleSelectItems(win: AppWindowState, names: string[]) {
  explorerBus.emit(ExplorerEvents.SELECT_COLLECTED, {
    basePath: win.data.appParams.basePath,
    names,
  })
  restoreOrMinimizeWindow(win)
}

function handleLocateItem(win: AppWindowState, name: string) {
  const params = win.data.appParams
  const match = params.selection?.find(item => item.name === name)
    ?? (params.item?.name === name ? params.item : undefined)
  const targetPath = match?.path
  // In a branch listing basePath is the flatten root and `name` is the file's
  // relative path; reveal it in its real parent with its basename.
  explorerBus.emit(ExplorerEvents.REVEAL_ITEM, {
    basePath: targetPath ? parentListingPath(targetPath) : params.basePath,
    name: targetPath ? targetPath.slice(targetPath.lastIndexOf('/') + 1) : name,
  })
  restoreOrMinimizeWindow(win)
}
</script>

<template>
  <WindowStack :manager="appWindows" :window-props="windowProps" :content-attrs="contentAttrs">
    <template #title="{ win }">
      <PluginIcon
        v-if="pluginOf(win.data.target)"
        :plugin="pluginOf(win.data.target)!"
        class="title-icon"
        @click.stop
        @dblclick.stop="appWindows.requestClose(win.id)"
      />
      <MdiIcon
        v-else
        :name="targetIcon(win.data.target)"
        class="title-icon"
        @click.stop
        @dblclick.stop="appWindows.requestClose(win.id)"
      />
      <span class="title-text">{{ win.title }}</span>
    </template>

    <template #controls="{ win }">
      <button
        v-if="isFullscreenSupported"
        class="window-fullscreen-toggle"
        :title="fullscreenWinId === win.id
          ? $t('file_lite_i18n.exit_fullscreen')
          : $t('file_lite_i18n.fullscreen')"
        @click="toggleContentFullscreen(win)"
      >
        <MdiIcon :name="fullscreenWinId === win.id ? 'fullscreen-exit' : 'fullscreen'" />
      </button>
    </template>

    <template #default="{ win, close }">
      <ShortcutScopeProvider :scope="`app:${win.id}`">
        <PluginHost
          v-if="pluginOf(win.data.target)"
          :plugin="pluginOf(win.data.target)!"
          :app-params="win.data.appParams"
          @exit="close"
          @set-title="(val: string) => setTitle(win, val)"
          @select-items="(names: string[]) => handleSelectItems(win, names)"
          @locate-item="(name: string) => handleLocateItem(win, name)"
          @update-app-params="(params: AppParams) => { win.data.appParams = params }"
        />
        <AppSdkProvider
          v-else-if="builtinAppOf(win.data.target)"
          :win="win"
          @exit="close"
          @set-title="(val: string) => setTitle(win, val)"
          @select-items="(names: string[]) => handleSelectItems(win, names)"
          @locate-item="(name: string) => handleLocateItem(win, name)"
          @update-app-params="(params: AppParams) => { win.data.appParams = params }"
        >
          <component
            :is="componentOf(win)"
            :ref="(el: unknown) => bindAppInstance(win, el)"
          />
        </AppSdkProvider>
        <AppEscToClose :scope="`app:${win.id}`" @close="close" />
      </ShortcutScopeProvider>
    </template>
  </WindowStack>

  <WindowDock
    :manager="appWindows"
    class="app-dock"
    :aria-label="$t('file_lite_i18n.open_apps')"
    :menu-options="baseContextMenuOptions"
  >
    <template #icon="{ win }">
      <span class="dock-icon-wrap vgo-panel">
        <PluginIcon v-if="pluginOf(win.data.target)" :plugin="pluginOf(win.data.target)!" />
        <MdiIcon v-else :name="targetIcon(win.data.target)" />
      </span>
    </template>
  </WindowDock>
</template>

<style lang="scss" scoped>
.title-text {
  word-break: break-word;
  font-size: var(--vgo-font-sm);
}

.title-icon {
  flex-shrink: 0;
  font-size: var(--vgo-icon-md);
}

// The library sizes slot icons at --vgo-icon-sm; match the built-in window
// buttons, which draw their glyph in a 20px box.
.window-fullscreen-toggle {
  :deep(svg) {
    font-size: var(--vgo-icon-md);
  }
}

.dock-icon-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--vgo-control-md);
  height: var(--vgo-control-md);
}

.app-dock {
  position: fixed;
  bottom: var(--vgo-space-1);
  left: var(--vgo-space-1);
  z-index: var(--vgo-z-sticky);
  gap: 2px;

  :deep(.vgo-window-dock__item) {
    position: relative;
    gap: 2px;
    padding: 2px var(--vgo-space-1) 3px;
    border-radius: var(--vgo-radius);
    transition: background-color var(--vgo-duration-fast) ease;

    &:hover {
      background-color: var(--vgo-hover);
    }

    &:active {
      background-color: var(--vgo-primary-opacity);
    }
  }

  :deep(.vgo-window-dock__icon) {
    font-size: var(--vgo-icon-lg);
    line-height: 1;
    color: var(--vgo-primary);
  }

  :deep(.vgo-window-dock__indicator) {
    width: 3px;
    height: 3px;
    border-radius: 50%;
    background-color: var(--vgo-text-secondary);
    transition: opacity var(--vgo-duration-fast) ease;
  }

  :deep(.vgo-window-dock__item.is-active .vgo-window-dock__indicator) {
    background-color: var(--vgo-primary);
  }

  :deep(.vgo-window-dock__item.is-minimized .vgo-window-dock__icon) {
    opacity: 0.55;
  }

  :deep(.vgo-window-dock__item.is-minimized .vgo-window-dock__indicator) {
    opacity: 0.35;
  }

  :deep(.vgo-window-dock__item.is-drag-source) {
    opacity: 0.5;
  }

  :deep(.vgo-window-dock__item.is-drop-before::after),
  :deep(.vgo-window-dock__item.is-drop-after::after) {
    content: '';
    position: absolute;
    top: var(--vgo-space-1);
    bottom: var(--vgo-space-1);
    width: 2px;
    background-color: var(--vgo-primary);
    pointer-events: none;
  }

  :deep(.vgo-window-dock__item.is-drop-before::after) {
    left: -2px;
  }

  :deep(.vgo-window-dock__item.is-drop-after::after) {
    right: -2px;
  }
}
</style>
