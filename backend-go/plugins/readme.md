# 插件

- 把网页放入数据目录下的 `plugins/` 目录即可，任何网页都可以。刷新页面后，就可以从全局菜单的“插件”中打开它。插件开发请参见[开发](https://github.com/canwdev/file-lite/blob/master/docs/design/plugins.md#development)。
  - 示例：`plugins/hello.html`
  - 示例：`plugins/world/index.html` 与 `plugins/world/file-lite-plugin.json`
  - 插件也可以是链接：`plugins/world` 可以指向其他位置的文件夹（例如某插件的 `dist` 输出），`plugins/hello.html` 可以指向某个文件。链接的名称即插件 id，修改目标时无需再次复制。
- 已适配插件的压缩包位于 [plugins-repo](https://github.com/canwdev/file-lite/tree/master/plugins-repo)，可自行下载。
