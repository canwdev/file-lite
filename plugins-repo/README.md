## 预构建插件

本仓库中已适配 [File Lite 插件系统](../docs/design/plugins.md) 的插件。

1. 部分版本的插件压缩包在 **GitHub Release 附件/资源** 中提供。例如，某些版本的发布资源里包含 `plugin-jspaint.7z`。
2. 将其解压到[数据目录](../docs/config.md)下的 `plugins/` 目录。解压后路径应为 `plugins/jspaint/index.html`。
3. 刷新页面即可生效。

`index.json` 由 `node generate.mjs` 生成；运行 `node generate.mjs --readme` 可根据 `index.json` 与 `download.json` 重新生成本列表。请编辑这些文件而不是列表本身。

## 当前可用插件

表格中给出了源仓库与插件压缩包链接。

| 插件 | 版本 | 仓库 | 下载 | 说明 |
| --- | --- | --- | --- | --- |
| Boxed Wine | 26R1-20261030 | [danoon2/Boxedwine](https://github.com/danoon2/Boxedwine) | [plugin-boxed-wine.7z](https://github.com/canwdev/file-lite/releases/download/v1.6.0-pre.48/plugin-boxed-wine.7z) | 内置 [Boxedwine](https://github.com/danoon2/Boxedwine) 的插件，用于运行 Windows 应用（仅支持 32 位）。实验性，尚不稳定。 |
| JS Paint | 20261030 | [1j01/jspaint](https://github.com/1j01/jspaint) | [plugin-jspaint.7z](https://github.com/canwdev/file-lite/releases/download/v1.6.0-pre.48/plugin-jspaint.7z) | 复刻版 Microsoft Paint，用于绘制和编辑图像。[jspaint](https://github.com/1j01/jspaint) |
| KeeNote | 4.4.1 | [canwdev/kee-note](https://github.com/canwdev/kee-note) | [plugin-kee-note.7z](https://github.com/canwdev/file-lite/releases/download/v1.6.0-pre.48/plugin-kee-note.7z) | 面向浏览器的安全、本地优先的笔记与密码管理器，基于 [KeePass KDBX](https://keepass.info/help/kb/kdbx_4.html) 文件与 [kdbxweb](https://github.com/keeweb/kdbxweb) 构建。全部在客户端运行——无服务端、无遥测。你的 `.kdbx` 数据库不会离开本机。 |
| Markdown Viewer | 20261030 | [markedjs/marked](https://github.com/markedjs/marked) | [plugin-markdown-viewer.7z](https://github.com/canwdev/file-lite/releases/download/v1.6.0-pre.48/plugin-markdown-viewer.7z) | 用于渲染和查看 Markdown 文档的插件，基于 [Marked](https://github.com/markedjs/marked) 库构建。 |
| Monaco Editor | 20261030 | [microsoft/monaco-editor](https://github.com/microsoft/monaco-editor) | [plugin-monaco-editor.7z](https://github.com/canwdev/file-lite/releases/download/v1.6.0-pre.48/plugin-monaco-editor.7z) | 内置 VS Code 所用 [Monaco](https://github.com/microsoft/monaco-editor) 代码编辑器的插件。 |
| ONLYOFFICE | 9.3.0.133.20261030 | [fernfei/OnlyofficePersonal](https://github.com/fernfei/OnlyofficePersonal) | [plugin-OnlyofficePersonal-9.3.0.133.7z](https://github.com/canwdev/file-lite/releases/download/v1.6.0-pre.48/plugin-OnlyofficePersonal-9.3.0.133.7z) | OnlyOffice Personal 插件，用于查看和编辑办公文档。源码：[fernfei/OnlyofficePersonal](https://github.com/fernfei/OnlyofficePersonal) |
| Patchy | 1.22 | [canwdev/Patchy](https://github.com/canwdev/Patchy) | [plugin-patchy.7z](https://github.com/canwdev/file-lite/releases/download/v1.6.0-pre.48/plugin-patchy.7z) | [Patchy](https://github.com/SethRobinson/Patchy) 图像编辑器的分支版本，已适配 file-lite 插件。 |
| JS Toys | 1.0.0 | [canwdev/canwdev.github.io](https://github.com/canwdev/canwdev.github.io/tree/main/docs/web-apps) | [plugin-toys.7z](https://github.com/canwdev/file-lite/releases/download/v1.6.0-pre.48/plugin-toys.7z) |  |
| 音乐解锁 | 1.10.8 | [ix64/unlock-music](https://github.com/ix64/unlock-music) | [plugin-unlock-music.7z](https://github.com/canwdev/file-lite/releases/download/v1.6.0-pre.48/plugin-unlock-music.7z) |  |
| MediaDevices Player | 1.2.1 | [canwdev/web-mediadevices-player](https://github.com/canwdev/web-mediadevices-player) | [plugin-web-mediadevices-player.7z](https://github.com/canwdev/file-lite/releases/download/v1.6.0-pre.48/plugin-web-mediadevices-player.7z) | 用于播放系统视频/音频输入设备的 Web 应用 |
| Webamp Player | 2.3.1-20261030 | [captbaritone/webamp](https://github.com/captbaritone/webamp) | [plugin-webamp-player.7z](https://github.com/canwdev/file-lite/releases/download/v1.6.0-pre.48/plugin-webamp-player.7z) | 用 HTML5 和 JavaScript 重新实现的 [Winamp](https://en.wikipedia.org/wiki/Winamp)，支持完整皮肤与播放功能。 |
