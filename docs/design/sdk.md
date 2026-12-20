# FileLite SDK

面向插件（运行在 iframe 中，通过 `postMessage` 访问）和内置应用（运行在宿主窗口中的 Vue 组件，进程内访问）的统一宿主 API。插件侧文档见 [plugins.md](./plugins.md)；本页描述代码拆分以及添加能力的规则。

## 分层

```
built-in app ──useFileLiteSdk()──┐
                                 ├── broker ── fs facade / window manager / explorer bus
plugin iframe ──postMessage──────┘
```

| 层 | 文件 | 职责 |
| --- | --- | --- |
| 契约 | `frontend/src/sdk/contract.ts` | `SDK_VERSION`、来源标签、方法名、SDK 类型、线上消息结构。不导入 Vue 或 DOM。 |
| Broker | `frontend/src/sdk/broker.ts` | 基于 `SdkHostContext` 和 `fs` 门面实现所有方法。文件 API 通过注入提供，因此测试和未来后端可以传入假实现。 |
| iframe 传输（宿主） | `frontend/src/sdk/iframe-bridge.ts` | 来源/源检查、请求 ID 关联、传输列表、线上消息结构。 |
| iframe 传输（客户端） | `frontend/public/plugin-sdk.js` | 独立页面脚本，暴露为 `window.fileLiteSDK`。它无法导入契约，因此由 `frontend/src/sdk/compat.test.ts` 对契约进行校验。 |
| 进程内传输 | `frontend/src/sdk/use-app-sdk.ts` | 为窗口创建相同的 SDK 对象，推送 `onOpen`，并向晚订阅者重放最后一次推送。 |
| 应用提供者 | `frontend/src/views/Apps/AppSdkProvider.vue` | 为每个窗口 `provide()` SDK；在启动状态和窗口管理器之间转换。 |
| 注册表 | `frontend/src/views/Apps/registry.ts` | 内置应用或插件的统一描述符：id、名称、图标、单实例、chrome、组件。Open With、Set Default App 和窗口复用都读取它。 |
| 选择器 | `frontend/src/views/FileManager/file-picker.ts`, `FilePickerHost.vue` | 唯一文件/文件夹/混合/保存对话框，由 `FileLite.vue` 挂载一次。Broker 中的 `pick()` 调用 `openFilePicker`；内置应用和插件 iframe 都汇入这里。 |

## 方法

文件与窗口能力由两种传输共享：

- `list(path, { recursive? })`, `readFile`, `readText`, `writeFile`
- `rename(path, newName)`, `exists(paths)`, `stat(path)`, `mkdir(path, { recursive? })`
- `pick`, `url`, `stream`
- `getLaunch`, `onOpen`, `updateLaunch`, `setTitle`, `selectItems`, `revealItem`, `exit`

资源管理器的选中项启动由 `SdkLaunch.kind`（`files`、`folder`、`folders`，或表示文件和文件夹混合的 `entries`）和 `SdkLaunch.selection` 描述。单文件 Open With 启动使用 `kind: 'file'`。内置应用可以注册 `launchTargets`，使其出现在资源管理器的 **More** 菜单中，而不会成为 Open With 目标。

## 规则

- 能力只在 broker 中实现一次。绝不要只为一种传输添加方法。
- 契约保持纯 TypeScript 且不依赖 DOM；Vue 状态位于传输层和 provider 中。
- 当方法或签名被删除或修改时递增 `SDK_VERSION`。添加方法或可选字段属于增量变更，旧客户端会忽略它。
- `frontend/public/plugin-sdk.js` 是页面脚本而不是模块：保持 ES5 兼容，并保持其字符串与 `contract.ts` 同步（`compat.test.ts` 守护重复内容）。
- `window.fileLiteSDK` 是插件入口对象，`onOpen` 始终传入一个 `{ path, filename, directory }` 对象。不存在针对旧回调形式的兼容分支；声明 `(path, filename)` 的插件会收到该对象和 `undefined`，这就是为什么 bundle 在同一版本中更新。
- 宿主 UI（对话框、i18n、主题、路由、store、快捷键）不是能力。不要通过 SDK 暴露它。文件*选择器*是例外，因为选择路径属于文件能力：`pick()` 返回路径，而不是返回对话框。
- `url()` 和 `stream()` 是两个客户端方法：它们构建相同的流 URL 并从页面 fetch。`ReadableStream` 无法跨 `postMessage`，直接 fetch URL 才能让 `Range` 请求（媒体跳转、分块读取）工作。
- 内置应用是 `defineAsyncComponent`，因此首次打开时其 chunk 会在窗口已经推送启动信息之后才加载。因此进程内传输保留最后一次推送，并向晚订阅的回调重放；iframe 传输则不保留（插件页面在 `load` 之前加载客户端），其文档规则是“同步注册 `onOpen`”。
- 新能力是文件/窗口操作，而不是某个应用的界面。例如图库的文件夹导航是 `updateLaunch`，其选择操作是 `selectItems` / `revealItem`。
- SDK 不管理任务、上传队列或归档。这些留在宿主中；SDK 只读写文件管理器已能访问的字节。

## 兼容性边界

插件页面始终从宿主加载 `plugin-sdk.js`，因此客户端会随宿主一起替换：插件只依赖它收到的对象，而不依赖它自带的版本。这就是为什么 SDK 可以在一个版本（1.6.0）中改变形态，而无需保留兼容分支。

固定不变的是线上安全模型和错误契约：

- 同源、`file-lite-plugin` / `file-lite-host` 来源标签，以及请求 ID；
- 失败时以服务端给出的原因 reject，且 `writeFile` 默认覆盖；
- `window.close` 仍是 `fileLiteSDK.exit()`。

内置应用不是插件：它们在进程内收到同一个对象，不再依赖旧的 prop-and-emit 契约。
