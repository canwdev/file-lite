import type { AppLocale } from '@/i18n'
import { useStorage } from '@vueuse/core'
import { LsKeys } from '@/enum'
import { useRemoteSetting } from '@/hooks/use-remote-setting'
import { detectBrowserLocale, isAppLocale } from '@/i18n'
import { DEFAULT_WALLPAPER_PRESET } from '@/themes/translucent/presets'

/** 需要跨设备同步的设置 */
function createDefaultSettingsStore() {
  return {
    colorTheme: '',
    rememberLastMedia: false,
    /** 自定义前缀；空则显示原始标题，有值则为「自定义 - 原始标题」 */
    pageTitle: '',
    /** 界面语言；空 = 还没设置过，运行期用浏览器检测到的语言 */
    language: '' as AppLocale | '',
    /** GitHub 更新渠道：stable = 正式版，preview = 最新预发布版 */
    updateChannel: 'stable' as 'stable' | 'preview',
    /** 打开 file-lite 时每天自动检查一次更新 */
    updateAutoCheck: true,
    /** 用户选择跳过的版本 tag */
    updateSkippedVersion: '',
    /** 上次成功检查更新的毫秒时间戳，0 表示还没检查过 */
    updateLastCheckAt: 0,
  }
}

type SettingsStoreState = ReturnType<typeof createDefaultSettingsStore>

function normalizeSettingsStoreValue(value: unknown): SettingsStoreState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return createDefaultSettingsStore()
  }

  const defaults = createDefaultSettingsStore()
  const raw = value as Record<string, unknown>
  return {
    colorTheme: typeof raw.colorTheme === 'string' ? raw.colorTheme : defaults.colorTheme,
    rememberLastMedia: Boolean(raw.rememberLastMedia ?? defaults.rememberLastMedia),
    pageTitle: typeof raw.pageTitle === 'string' ? raw.pageTitle : defaults.pageTitle,
    language: isAppLocale(raw.language) ? raw.language : defaults.language,
    updateChannel: raw.updateChannel === 'preview' ? 'preview' : defaults.updateChannel,
    updateAutoCheck: Boolean(raw.updateAutoCheck ?? defaults.updateAutoCheck),
    updateSkippedVersion: typeof raw.updateSkippedVersion === 'string' ? raw.updateSkippedVersion : defaults.updateSkippedVersion,
    updateLastCheckAt: typeof raw.updateLastCheckAt === 'number' && Number.isFinite(raw.updateLastCheckAt) && raw.updateLastCheckAt >= 0
      ? raw.updateLastCheckAt
      : defaults.updateLastCheckAt,
  }
}

const {
  state: settingsStore,
  ensureInitialized: ensureSettingsStoreInitialized,
} = useRemoteSetting<SettingsStoreState>({
  key: LsKeys.SETTINGS_STORE,
  createDefaultValue: createDefaultSettingsStore,
  normalize: normalizeSettingsStoreValue,
  autoInitialize: false,
  throwOnInitError: true,
  // 服务端还没有语言设置（首次访问，或升级前存下的设置）：把检测到的语言写回去。
  onLoaded: (stored) => {
    const language = (stored as { language?: unknown } | null)?.language
    if (!isAppLocale(language))
      settingsStore.value.language = detectBrowserLocale()
  },
})

function isMobileDevice() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function')
    return false
  return window.matchMedia('(max-width: 768px), (pointer: coarse)').matches
}

/** 仅本机持久化的 UI / 设备偏好。明暗模式、半透明主题和壁纸放在这里，不同步服务端；颜色仍走远程设置。 */
function createDefaultLocalSettingsStore() {
  return {
    /** Use Monaco for the text editor and Text Sync. Off by default on mobile. */
    useMonacoEditor: !isMobileDevice(),
    themeMode: 'auto' as 'auto' | 'light' | 'dark',
    /** 背景主题：default = 不透明；translucent = 半透明 + 壁纸 */
    themeStyle: 'default' as 'default' | 'translucent',
    /** 半透明主题的预设壁纸 id；`none`（默认）表示不显示壁纸 */
    wallpaperPreset: DEFAULT_WALLPAPER_PRESET,
    /** 上传图片转成的 data URL，非空时优先于预设 */
    wallpaperUrl: '',
    isNativePlayer: false,
    openAppWithFilteredList: false,
    /** 减少动画和过渡效果 */
    reduceMotion: false,
    /** 左侧导航（explorer-sidebar）是否显示 */
    sidebarVisible: true,
    /** 默认显示隐藏文件：点的名字大多是配置目录，藏起来反而要来回切。 */
    showHidden: true,
    /** 排序后是否把文件夹排在文件前面 */
    sortFoldersFirst: true,
    iconSizeList: 16,
    iconSizeGrid: 48,
    /**
     * 整体关闭内容预览（图片缩略图 / 音频封面 / 视频封面 / 文件夹内容预览）。
     * 只藏预览，不清缩略图缓存；清缓存在 Settings 里单独一项。
     * 光盘卷的文件列表只读缓存、不生成；这个开关打开时连缓存也不显示。
     * 音乐播放器的封面是例外（它是播放器自己的内容，见 media-cover.ts）。
     */
    disablePreview: false,
  }
}

export type LocalSettingsStoreState = ReturnType<typeof createDefaultLocalSettingsStore>

export const localSettingsStore = useStorage<LocalSettingsStoreState>(
  LsKeys.LOCAL_SETTINGS_STORE,
  createDefaultLocalSettingsStore(),
  localStorage,
  {
    mergeDefaults: true,
    listenToStorageChanges: false,
  },
)

export { ensureSettingsStoreInitialized, settingsStore }
