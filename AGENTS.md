# File Lite

## 概述

一个轻量级的 Web 文件管理器，后端使用 Go 实现。`README.md` 是项目的主要文档。

## 前端架构

- 技术栈：Vite + Vue 3 + TypeScript
- 包管理器：bun
- 开发/构建步骤：见 `frontend/README.md`
- 核心交互：基于 WebUI 的文件管理器：`frontend/src/views/FileManager`
- 用应用打开特定文件类型：`frontend/src/views/Apps`

  `views/Apps` 的目录结构——保持三部分：

  - 根目录只放壳：目录与生命周期模块（`apps.ts`、`registry.ts`、`apps-store.ts`、`app-launch.ts`、`use-file-lite-menu.ts`）和窗口组件（`AppsEntry`、`AppSdkProvider`、`AppEscToClose`）。不要在这里放任何应用本体。
  - 每个应用一个 PascalCase 文件夹，即使只有一个组件也是如此（`TextEditor/TextEditor.vue`），这样私有模块在拥有它的应用旁边就有明确的归属。
  - 多个应用共享的代码放到 `media/`（播放器栈：组件、字幕、截图、同名文件查找）或 `plugins/`（插件宿主与图标）。共享模块绝不松散地放在根目录。
- API 定义：`frontend/src/api`
- 纯 SCSS UI 框架：`@canwdev/vgo-ui`——尽量使用原生 HTML；`element-plus` 仅在少数地方使用
- 图标：使用 `unplugin-icons` 与 `@iconify-json/mdi` 图标集。名称是字面量时优先直接导入组件（`<i-mdi-folder />`）——它会被编译进来，无需其他步骤。`MdiIcon`（以及上下文菜单的 `icon:` 字段）接收一个*名称*，运行时通过 `frontend/src/utils/icons.ts` 中的 `mdiIconRegistry` 解析；未注册的名称会静默回退为问号文件图标，而不是让构建失败。**传给 `MdiIcon` 或菜单 `icon:` 的每个新名称都必须注册**：导入 `~icons/mdi/<name>` 并把条目加入该注册表。
- 用 `@vueuse/core` 做持久化和常用 hook，如 `useStorage`、`useDebounceFn` 等。
- UI 文案统一走 `$t`：消息位于 `frontend/src/i18n/locales/<locale>/index.json` 中单层的 `file_lite_i18n` 命名空间下。en-US 是基础语言，其他语言未翻译的键都会回退到它；语言文件按需加载（`loadLocaleMessages`），所以新增语言就是一个 JSON 文件加 `localeOptions` 中的一项。模板使用注入的 `$t`；脚本通过 unplugin-auto-import 从 `@/i18n` 获得同一个函数。界面语言保存在 `file_lite_settings_store` 中。新增非技术文案时直接编辑该文件，并且**只要已有条目表达相同含义就复用现有条目**，不要加第二个键。**默认只维护 en-US 和 zh-CN**：新增或修改文案时保持两者同步，其他已支持语言（zh-TW、ja-JP、ru-RU）保持不动，除非用户明确要求翻译；未翻译的键会回退到英文。技术字符串保持字面量：抛出的错误、`hooks/` 和 `api/` 中的消息、`useShortcut` 的 `description`、键名以及纯格式字符串。结尾省略号在调用处拼接（`ELLIPSIS`），不要写进语言目录。
- 项目版本定义在 `frontend/src/enum/version.ts`；`config.go` 中的 `const Version` 必须同步更新。

### 样式约定

组件只写布局（flex / grid / 定位 / 尺寸）；视觉表现始终来自 vgo-ui 原语和 token。**创建任何新的按钮 / 面板 / 列表类之前，先查看 vgo-ui 文档的“Style Overview”页面**（`vgo-ui/docs/src/views/docs/styles.md`）——它是唯一的词汇表。

- 按钮：`.vgo-button` + `--primary` / `--danger` / `--text` / `--overlay` / `--overlay-light`，与 `--icon` / `--round` / `--sm` / `--lg` 正交组合；选中状态用 `.is-active`。
- 面板：`.vgo-panel`（卡片）、`--flat`（工具栏 / 头部 / 底部）、`--overlay` 和 `--overlay-light`（浮在图片/视频之上；按底层媒体的明暗选择——两者都不随主题翻转）。没有第五种变体。
- 列表行：`.vgo-list-item` + `.is-active` / `.is-disabled`。另有 `.vgo-empty`、`.vgo-badge`、`.vgo-progress`。
- 间距 / 字号 / 图标 / 控件高度 / z-index / 时长一律使用 `--vgo-space-*`、`--vgo-font-*`、`--vgo-icon-*`、`--vgo-control-*`、`--vgo-z-*`、`--vgo-duration-*`。

禁止：字面量颜色、字面量 `border-radius`、自定义 `box-shadow`、`backdrop-filter`、渐变背景、`var(--el-*)`、`var(--vgo-x, #hex)` 兜底、非 scoped 的 `<style>`。

`bun run lint` 会运行 `scripts/check-styles.mjs` 来强制执行上述规则；任何违规都会失败。有两种豁免机制：

- 沉浸式 / 3D / 歌词编排类的“氛围层”按文件豁免；名单在脚本的 `FULLY_EXEMPT` 中。
- 在某一行或声明上方写 `// vgo-allow: reason` 可单行豁免；理由必须清楚。

注意主题层选择器是 `body.vgo-theme-default .vgo-x`（优先级 0,2,1），单个扁平的 scoped 类无法胜过它。要覆盖主题属性（通常是 `--flat` 的 `border: 0`），再嵌套一层父选择器。

### E2E 测试

`e2e/` 是一个独立的 Playwright 子项目，用真实浏览器驱动构建后的应用（见 `e2e/README.md`）。

- **除非用户要求，否则不要新增或运行 E2E 测试。** 小改动——文案、样式、菜单项、调试夹具——通过阅读代码并运行 `bun run lint` / `bun run type-check`，再加上其所触及后端代码旁边的 Go 测试来验证即可。测试套件会重新构建前端、内嵌并启动服务，所以即使改一行也要花大约一分钟。
- 当用户确实要求测试，或改动大到仅靠阅读不够（对话框、任务生命周期、上传/下载流程）时，把用例加到 `e2e/`，并先**只运行受影响的 spec**（`cd e2e && node scripts/run-tests.mjs tests/0x-....spec.ts`）。只有被要求时才运行完整套件。
- 让套件配得上它的成本：测试用户可见的契约（剪贴板、磁盘上的文件、屏幕上的对话框），而不是实现细节。它曾发现的三个 bug 都只能在浏览器里看到。
- 截图来自测试（`e2e/screenshots/`），也是文档引用的图片；删除测试时一并删除其截图，并从文档中移除引用。
- `expect.poll` 的回调抛出异常时会立即失败而不是重试，所以等待异步结果必须通过不抛出的辅助函数读取（`e2e/tests/helpers.ts` 中的 `readTextIfExists`）。
- 无法从浏览器驱动的内容（文件操作原语、任务状态机、HTTP 处理器）应放在对应代码旁边的 Go 测试里。

## 更新日志

`CHANGELOG.md` 位于仓库根目录，并且保持**极简**：只记录用户能感知的变化，每件事一条。

- 最新版本在最上面。把条目加在最新版本标题下。
- 分组仅在需要时出现，不留空标题：`### UI` / `### 功能` / `### 修复` / `### 工程`。`工程` 只放影响开发工作流的内容（约束检查、构建、lint）；纯内部重构不记录。
- 用一句话说明用户看到的变化；不要列出改了哪些文件或类名——那是 git log 的职责。
- 当改动特定于前端或后端时，说明是哪一侧（前端 / 后端）。
- 每条列表项以简短的粗体摘要标签开头，然后冒号，再是一句话描述。示例：`- **图标**：...`、`- **修复**：...`、`- **UI**：...`。标签保持简短一致。
- 版本号必须在两处保持一致，并在发布时一起修改：`frontend/src/enum/version.ts` 和 `backend-go/config/config.go` 中的 `const Version`。

## Git

绝不要在提交信息中添加 `Co-authored-by` 尾注，提交只属于仓库作者本人。

## Go 后端架构

`backend-go` 文件夹是后端实现；

- 技术栈：Echo
- 开发/构建步骤：见 `backend-go/README.md`
- 配置文件加载：`backend-go/config`
- 认证：JWT、短期 ticket、cookie、IP 限流——`backend-go/middlewares`
- 核心路由：`backend-go/routes/files.go`
