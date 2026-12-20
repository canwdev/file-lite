# frontend

Vue 3 + Vite + TypeScript 前端应用。

## 开发与构建

使用 Bun 安装依赖并运行脚本。构建脚本中的 `vite` 由 Node 执行，因此还需要 Node `^20.19.0 || >=22.12.0`。

```sh
bun i

# 开发
bun run dev

# 构建：输出到 backend-go/frontend/，并打包为 backend-go/frontend-assets.tar.gz（嵌入 Go 二进制的 gzip 压缩资源）
bun run build
```

## 国际化

- 语言文件位于 `src/i18n/locales/<locale>/index.json`；所有文案都在单层命名空间 `file_lite_i18n` 之下。
- `en-US` 为基础语言；其他语言未翻译的条目在运行时会回退到 `en-US`。
- 语言文件按需异步导入（`loadLocaleMessages`）：只下载当前使用的语言，不包含在主包中。
- 模板中使用 `$t`（由 vue-i18n 注入）；`<script setup>` 和 `.ts` 中的 `$t` 由 unplugin-auto-import 从 `@/i18n` 自动导入。
- 界面语言保存在服务端 `file_lite_settings_store` 的 `language` 字段中；首次访问时根据浏览器语言检测并写回。
- 添加非技术文案请直接编辑语言文件；**相同含义优先复用已有条目**，不要另建条目；除非用户要求翻译，否则不要自动翻译。
- 技术内容保持字面量、不放入语言文件：抛出的异常、`hooks/` 和 `api/` 中的错误消息、`useShortcut` 的 `description`、键名、比较值，以及纯格式字符串（URL、CSS、HTML）。
- 省略号也不放入语言文件：语言文件中保存不带省略号的文案，在调用处用 `ELLIPSIS`（见 `src/i18n/index.ts`）追加，或在模板中直接写 `…`。
