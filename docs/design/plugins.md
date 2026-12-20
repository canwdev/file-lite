# 插件

数据目录 `plugins/` 文件夹中的静态页面。宿主扫描该目录、提供文件服务、将 SDK 注入入口 HTML，并通过 `postMessage` 为插件读写文件。

## 扫描与 URL

- 只扫描 `{DATA_BASE_DIR}/plugins`。在插件目录、某个插件目录或 `file-lite-plugin.json` 发生变化之前，结果会被复用。没有任何目录监听。页面在加载时请求一次 `GET /api/plugins`；Plugins 菜单中的 Refresh 会再次请求。
- 提供的文件使用 `Cache-Control: private, max-age=0, must-revalidate`，以及根据文件大小和修改时间生成的 ETag。入口 HTML 还包含 SDK 注入的修订版本。未变化的文件返回 304。
- 文件夹（包含 `index.html` 或 `file-lite-plugin.json`）以 `/plugins/{id}/...` 提供服务。
- 单个 `.html` 文件不会包装在 id 中：`/plugins/hello.html`。当文件夹和文件同名时，文件夹优先。
- 名称可以包含任意字符。名称以 `.` 开头的条目会被跳过。只有文件夹或单个 `.html` 文件会成为插件；插件根目录中的其他文件会被忽略。文件夹或文件名在其 URL 中进行百分号编码。
- 插件入口可以是链接（符号链接或 Windows junction），而不是真实的文件夹或文件，因此可以在别处构建插件——例如插件仓库的 `dist` 输出——然后直接放入而无需复制。链接自身的名称就是插件 id，其目标决定是文件夹还是单文件。目标已不存在的链接会被跳过，目标目录的修改时间也会计入缓存指纹，因此重建目标会像编辑 `plugins/` 内部一样被感知。

## 契约

SDK 是插件和内置应用共用的唯一宿主 API。插件通过 `postMessage` 获得 `window.fileLiteSDK`；内置应用在宿主中通过 `useFileLiteSdk()` 获得同一个对象。缺少能力时，在 SDK 中为两种传输各添加一次；绝不要只为一种传输实现。

宿主 UI 不是能力：对话框、i18n、主题、路由、store 和键盘快捷键留在宿主中。内置应用保持实现私有；SDK 描述的是窗口和文件能力，而不是某个应用的界面。

## 开发

入口 HTML 自身不注入脚本。PluginHost 会在 `</head>` 之前插入 `<script src="/plugin-sdk.js"></script>`，若没有 `<head>` 则插入在 `</body>` 之前。需要 SDK 的嵌套页面必须自行引用该脚本。插件通过 `window.fileLiteSDK` 与宿主通信，不得直接调用 `postMessage`。

该目录默认为进程工作目录下的 `file-lite/plugins`。

- 单文件 `plugins/hello.html` 没有 manifest。其菜单名称为 `hello`，`openWith` 为空，`singleInstance` 为 `false`。
- 文件夹 `plugins/jspaint/index.html` 可以包含 `file-lite-plugin.json`。脚本、样式和图片使用相对于该插件目录的路径。单文件的相对路径从 `plugins/` 根目录解析。

```json
{
  "name": "JS Paint",
  "description": "Recreation of Microsoft Paint for drawing and editing images.",
  "repo": "https://github.com/1j01/jspaint",
  "entry": "index.html",
  "icon": "🎨",
  "openWith": [".png", ".jpg"],
  "launchTargets": ["files", "folder", "folders", "entries"],
  "singleInstance": false,
  "version": "1.0.0"
}
```

- `name`：菜单标签和窗口标题。默认为文件夹名。
- `description`：供插件仓库生成列表使用的目录文本。宿主不显示它。
- `repo`：供插件仓库生成列表使用的源码仓库。宿主不显示它。
- `icon`：一个 emoji，或插件内图片的路径。默认为拼图图标。不接受图标库名称。
- `entry`：入口页面，相对于插件文件夹。默认为 `index.html`。
- `openWith`：包含点号的扩展名。非空时，插件会出现在 Open With 和 Set Default App 中，`onOpen` 会收到该文件。为空时，只能从 Plugins 菜单启动，`onOpen` 参数为 `undefined`。
- `launchTargets`：可选的资源管理器选择类型，同时将插件添加到上下文菜单的 **More** 子菜单。值为 `files`（一个或多个文件）、`folder`（恰好一个目录）、`folders`（一个或多个目录）和 `entries`（文件和目录混合）。这与 `openWith` 独立：不会将插件添加到 Open With。
- `singleInstance`：默认为 `false`。每次打开都创建新窗口并调用一次 `onOpen`。`true` 则复用已有窗口，并在下次打开时再次调用 `onOpen`。
- `version`：仅显示在该 Plugins 菜单项的右侧。不用于加载或兼容性。省略版本时不显示。

### SDK

在页面脚本中同步注册它。宿主会在 iframe 的 `load` 事件之后推送 `onOpen`。在该推送之后注册的回调不会收到它。

整个 API 表面是一个对象。没有任何可选成员：存在的方法总会给出结果，失败时总会 reject。

```ts
interface FileLiteSdk {
  readonly version: 2

  list(path: string, options?: SdkListOptions): Promise<SdkEntry[]>
  readFile(path: string): Promise<ArrayBuffer>
  readText(path: string): Promise<{ text: string, charset: string }>
  writeFile(path: string, data: BlobPart, options?: SdkWriteOptions): Promise<SdkWriteResult>
  rename(path: string, newName: string): Promise<SdkRenameResult>
  exists(paths: string[]): Promise<string[]>
  stat(path: string): Promise<SdkEntry>
  mkdir(path: string, options?: SdkMkdirOptions): Promise<void>
  pick(options?: SdkPickOptions): Promise<SdkPickResult | null>
  url(path: string): string
  stream(path: string, options?: { signal?: AbortSignal }): Promise<Response>

  getLaunch(): Promise<SdkLaunch | null>
  onOpen(callback: (launch: SdkOpenEvent | undefined) => void): void
  updateLaunch(launch: Partial<SdkLaunch>): Promise<void>
  setTitle(title: string): Promise<void>
  selectItems(names: string[]): Promise<void>
  revealItem(name: string): Promise<void>
  exit(): Promise<void>
}

interface SdkEntry {
  name: string
  /** 条目的完整路径。 */
  path: string
  ext: string
  isDirectory: boolean
  isLink?: boolean
  hidden?: boolean
  /** 对于目录为 `null`。 */
  size: number | null
  /** 毫秒。 */
  lastModified: number
  /** 毫秒。 */
  birthtime?: number
}

interface SdkLaunch {
  /** 打开文件的完整路径；窗口没有文件时为 `''`。 */
  path: string
  /** `path` 的基本名称；窗口没有文件时为 `''`。 */
  filename: string
  /** `selectItems` / `revealItem` 使用的目录。 */
  directory: string
  /** 窗口打开时捕获的目录列表。 */
  entries: SdkEntry[]
  /** 窗口的启动方式。`entries` 表示文件和文件夹混合。 */
  kind: 'file' | 'files' | 'folder' | 'folders' | 'entries' | null
  /** 在资源管理器中选择的条目；单文件启动或空启动时为空。 */
  selection: SdkEntry[]
}

interface SdkOpenEvent {
  path: string
  filename: string
  directory: string
  kind: 'file' | 'files' | 'folder' | 'folders' | 'entries' | null
  selection: SdkEntry[]
}

interface SdkWriteOptions {
  /** 默认为 `overwrite`。 */
  conflict?: 'error' | 'overwrite' | 'keep-both' | 'skip'
  /** 写回时使用的编码，来自 `readText`。省略表示 UTF-8。 */
  charset?: string
}

interface SdkWriteResult {
  /** 字节落盘的位置；`keep-both` 可能会重命名文件。 */
  path: string
  name: string
}

interface SdkRenameResult {
  /** 重命名后的 canonical 路径。 */
  path: string
  /** 新的基本名称。 */
  name: string
}

interface SdkListOptions {
  /** 展平目录下的所有文件。 */
  recursive?: boolean
}

interface SdkMkdirOptions {
  /** 创建缺失的父目录。 */
  recursive?: boolean
}

interface SdkPickOptions {
  /** 默认为 `file`。 */
  mode?: 'file' | 'files' | 'folder' | 'entries' | 'save'
  /** 对话框标题；宿主会选择合理的默认值。 */
  title?: string
  /** 包含点号的扩展名，例如 `['.txt', '.md']`。仅用于文件模式。 */
  extensions?: string[]
  /** `save` 的建议文件名。 */
  defaultName?: string
  /** 对话框打开时所在文件夹；默认为启动目录。 */
  startPath?: string
}

interface SdkPickResult {
  /** 选择的文件（`file` / `files`）；`folder` 和 `save` 时为空。 */
  items: SdkEntry[]
  /** 接受对话框时所在的文件夹。 */
  directory: string
  /** `save`：要写入的路径。`file`：选择的文件。`folder`：文件夹。`files`：''。 */
  path: string
  /** `path` 的最后一段；`save` 时为输入的名称。 */
  name: string
}
```

### list(path, options?)

列出 `path`。默认只返回一层；`options.recursive` 会展平目录下的所有文件。每一项都是一个 `SdkEntry`，其 `path` 已经是完整路径，因此调用方永远不需要手动拼接名称。

### readFile(path)

将原始字节读取为 `ArrayBuffer`。用于图片、归档和任何二进制格式。

### readText(path)

读取文本文件。返回的 `text` 始终是 UTF-8，`charset` 是文件在磁盘上实际使用的编码（当服务端不将其视为文本时为 `''`）。将该 `charset` 传回 `writeFile`，文件在编辑后会保持其编码。

### writeFile(path, data, options?)

将 `data`——`ArrayBuffer`、类型化数组或 `Blob`；普通字符串会被拒绝，因为字符串没有编码——写入 `path`，并 resolve 为实际落盘位置。缺失的路径会在写入任何内容之前被拒绝。`options.conflict` 决定文件已存在时的行为；默认的 `overwrite` 就是保存的含义。没有 `options.charset` 时，字节以 UTF-8 存储。

### rename(path, newName)

在当前目录内重命名条目。`newName` 不得包含 `/` 或 `\`。如果目标已存在，调用会以服务端的冲突原因 reject。它 resolve 为重命名后的 canonical 路径和基本名称。

### exists(paths)

返回给定的绝对路径中哪些当前存在。可在重命名前批量预检；重命名调用仍会执行最终冲突检查。

### stat(path)

返回当前路径的一个 `SdkEntry`。在重命名后只需刷新一行时很有用。

### mkdir(path, options?)

创建目录。`options.recursive` 创建缺失的父目录。创建已存在的目录是幂等的。

### pick(options?)

打开文件管理器自己的选择器对话框，resolve 为用户选择内容，取消时为 `null`。这是插件请求文件或保存目标的唯一方式：对话框由宿主管理，因此与内置应用使用的是同一个选择器，且不受插件窗口大小限制。

- `file` — 一个已存在文件；`items` 包含它，`path`/`name` 指向它。
- `files` — 一个或多个文件；读取 `items`。
- `folder` — 一个文件夹；`path` 是文件夹。
- `entries` — 一次选择中的一个或多个文件和/或文件夹；读取 `items` 并检查 `isDirectory`。
- `save` — 一个文件夹加输入的文件名；`path` 是要写入的文件。

`extensions` 过滤可选项（包含点号）。每次请求相互独立：省略 `extensions` 或传入空列表会让选择器不过滤，不会复用之前 `pick` 的扩展名过滤。`startPath` 设置对话框打开时所在文件夹，`defaultName` 在 `save` 模式下预填名称。`pick` 本身不写入任何内容：`save` 的结果是一个路径，插件仍需调用 `writeFile`。

```js
fileLiteSDK.pick({ mode: 'save', defaultName: 'note.txt', extensions: ['.txt'] }).then(function (target) {
  if (!target)
    return // 已取消
  return fileLiteSDK.writeFile(target.path, new Blob([text]), { conflict: 'overwrite' })
})
```

### url(path)

同步构建流 URL，用于 `src` 和 `href`。它不需要与宿主往返通信，因此可以在渲染时使用。该 URL 支持 `Range` 请求，所以 `<audio>`/`<video>` 元素可以在不先读取整个文件的情况下流式播放和跳转。

### stream(path, options?)

`fetch` 同一个流 URL 并 resolve 为 `Response`，以便分块读取响应体：

```js
const response = await fileLiteSDK.stream(path)
const reader = response.body.getReader()
```

它在页面中运行（`ReadableStream` 无法通过 `postMessage` 发送），因此没有宿主往返开销；请求会携带页面的 session。用于大文件——日志、归档、媒体文件——而不是会把整个文件物化到内存中的 `readFile`。

### getLaunch()

返回当前启动信息；窗口未打开任何文件时返回 `null`。`entries` 是窗口打开时文件管理器的目录列表。`kind` 和 `selection` 描述资源管理器选择启动；只有在需要完整列表时才请求 `entries`，因为它可能很大。

### onOpen(callback)

在窗口启动时调用，并且每次 `singleInstance: true` 的窗口被复用于另一个文件或选择时再次调用。参数是 `SdkOpenEvent`，窗口没有文件时为 `undefined`。在页面脚本中同步注册它：宿主会在 iframe 的 `load` 事件后立即推送启动信息，之后注册的回调不会收到第一次推送。推送携带目标、`kind` 和 `selection`；完整列表请调用 `getLaunch()`。

### updateLaunch(launch)

将部分启动信息合并到窗口状态中（例如在页面内导航后），并更新宿主窗口。它不会再次调用 `onOpen`，因此发布自身导航的插件不会形成循环。

### setTitle(title)

设置宿主窗口标题。`document.title` 不是窗口标题。

### selectItems(names) / revealItem(name)

作用于启动信息中的 `directory`：在文件管理器中选择这些名称，或展开定位其中一个。滚动、焦点和周边 UI 归宿主负责。

### exit()

关闭当前窗口。`window.close` 是同一个调用：宿主覆盖了它，因为页面自身无法关闭 iframe。反方向没有卸载 API——关闭窗口会移除 iframe。

`path` 始终是文件的完整路径，读取、写入和资源管理器操作使用与文件管理器相同的范围。不要解构可能为 `undefined` 的回调参数。

没有用于删除、复制、跨目录移动或与其他插件通信的 API；`pick` 只返回路径。跨目录移动属于宿主任务队列。

### 示例

```html
<script>
fileLiteSDK.onOpen(function (file) {
  if (!file)
    return
  var path = file.path
  fileLiteSDK.readText(path).then(function (result) {
    // result.text 是 UTF-8；result.charset 是磁盘上的编码
    editor.value = result.text
    return fileLiteSDK.writeFile(path, new Blob([result.text]), {
      conflict: 'overwrite',
      charset: result.charset,
    })
  })
})
</script>
```

插件编辑文本时，始终用 `readText` 读取，并用其 `charset` 写回：服务端会为页面将文件转换为 UTF-8，并在写入时编码回去，因此 GB18030 或 Shift-JIS 文档会保持自身编码。
