# File Lite API 契约

Go 后端（`backend-go`）与 Web 前端（`frontend`）始终一起发布，
因此本 API **不做版本协商，也不保持向后兼容**：没有
`/v1`，响应中没有版本字段，也不保留任何旧路由。端点发生变化时，
本文档在同一提交中同步修改（见 §16）。

本文件是描述 HTTP 与 WebSocket 接口的唯一位置。路由注册位于
`backend-go/routes`，客户端封装位于 `frontend/src/api`，双方共享的请求/响应类型镜像在
`frontend/src/types/server.ts`。

## 1. 原则

- **命令走 HTTP。** UI 能执行的每个操作都有对应的 HTTP 请求。
  WebSocket 不是命令通道：它只承载服务端→客户端的通知，以及
  唯一一条实时协作通道（`text-sync`）。
- **资源用名词，集合用复数。** 动词体现在 HTTP 方法中。
  不存在 `/create-dir`、`/rename`、`/exists` 或 `/open-in-host-explorer`。
- **异步工作也是资源。** 任何可能耗费明显时间的工作
  （复制、移动、删除、压缩、解压）都会创建一个任务，并返回 `202 Accepted` 或
  `201 Created`，同时带一个指向 `/api/tasks/{id}` 的 `Location`。进度通过
  WebSocket 推送。
- **统一的错误结构。** 所有非 2xx 响应体都是 §12 中的对象。
- **用户的文件系统路径就是资源标识**，并直接出现在 URL 中
  （§2）。客户端绝不自行构造路径形状的标识符。

状态码表：

| 状态码 | 含义 |
|---|---|
| 200 | 读取成功，或 `PUT` 替换了已存在的资源 |
| 201 | 资源已创建；`Location` 指向它 |
| 202 | 工作已被接受并异步执行 |
| 204 | 成功且无响应体 |
| 400 | 请求格式错误、路径无效或名称无效 |
| 401 | 无有效会话 |
| 403 | 超出 `allowedRoots`，或不安全方法缺少 CSRF 头 |
| 404 | 路径或资源不存在 |
| 409 | 请求与当前状态冲突（例如某处应为文件却存在目录） |
| 412 | `If-None-Match` / `If-Match` 前置条件失败 |
| 415 | 媒体格式不受支持（缩略图解码） |
| 422 | 媒体过大无法处理（缩略图） |
| 423 | 卷被 BitLocker 锁定 |
| 429 | 触发速率限制（仅登录） |
| 503 | 网络位置不可达，或服务器繁忙 |

## 2. URL 中的路径

### 规范形式

所有经过传输的路径都使用 `fileops` 生成的规范形式：

- 绝对路径、以 `/` 分隔、不含 `.` 或 `..` 段、无尾随斜杠；
- Windows 卷：`C:/Users/a`；
- UNC 共享：`//server/share/dir`；
- Unix：`/home/a`。

列表接口在 `entry.path` 中返回这种形式，因此客户端可以直接原样
传回路径，无需做任何拼接。

### URL 形式

```
/api/fs/<representation>/<percent-encoded path>
```

路径是 URL 的**最后**一段，并且必须由客户端进行百分号编码。这
是强制要求，不是形式主义：原始路径可能包含 `?`、`#`、`%`、空格、`//` 以及
非 ASCII 字符。

```js
// frontend/src/api/fs.ts
const url = `/api/fs/content/${encodeURIComponent(path)}`
```

服务端依赖的规则：

1. Echo 的通配段是接受带斜杠路径的唯一方式，且通配段
   必须是最后一段。通配段之后的子资源
   （`/api/fs/content/{path}/thumbnail`）无法注册，因此缩略图
   和元数据是独立的表示根，而不是 content 的子资源。
2. 当 Go 设置 `URL.RawPath` 时，Echo 会针对原始（仍编码的）路径匹配路由，
   因此编码后的 `%2F` 绝不会充当路径分隔符。
3. Echo **不会**解码通配参数。处理函数对该段进行恰好一次百分号解码，
   然后把结果交给 `fileops.Resolve`，由其规范化并强制执行 `allowedRoots`。
4. 客户端绝不能手工把路径拼接进 URL；只有
   `frontend/src/api/fs.ts` 中的辅助函数负责构造这些 URL（它们同时服务于
   `<img src>`、`<video src>` 和 `<a download>` 以及 `fetch`）。

## 3. 资源概览

| 资源 | 端点 |
|---|---|
| Session（会话） | `GET POST DELETE /api/session`, `POST /api/session/refresh`, `POST /api/session/tickets` |
| Health（健康检查） | `GET /api/health` |
| Volumes（卷） | `GET /api/volumes` |
| Plugins（插件） | `GET /api/plugins` |
| Directories（目录） | `GET PUT /api/fs/directories/{path}` |
| Entries（条目） | `GET PATCH /api/fs/entries/{path}`, `POST /api/fs/entries/rename` |
| Content（内容） | `GET HEAD PUT /api/fs/content/{path}` |
| Media links（媒体链接） | `POST /api/fs/media-links` |
| Public media（公开媒体） | `GET HEAD /api/media/{path}?exp=…&sig=…` |
| Entry queries（条目查询） | `POST /api/fs/entry-queries` |
| Thumbnails（缩略图） | `GET /api/fs/thumbnail/{path}` |
| Downloads（下载） | `GET /api/fs/downloads?paths=…` |
| Measurements（测量） | `GET POST /api/fs/measurements`, `GET DELETE /api/fs/measurements/{id}` |
| Tasks（任务） | `GET POST /api/tasks`, `GET DELETE /api/tasks/{id}`, `POST /api/tasks/{id}/retries`, `POST /api/tasks/{id}/resolutions` |
| Settings（设置） | `GET /api/settings`, `GET PUT DELETE /api/settings/{key}` |
| Host（主机） | `POST /api/host/reveals` |
| Server（服务器） | `POST /api/server/updates`, `POST /api/server/restarts`, `DELETE /api/server` |
| Diagnostics（诊断） | `GET /api/speed-test/download`, `POST /api/speed-test/upload` |
| Push（推送） | `GET /api/ws`（WebSocket 升级） |

## 4. 会话

会话是一对 Cookie；任何响应体中都不会出现令牌。见 §14。

### `GET /api/session`

当前会话，以及客户端渲染前所需的全部信息。

```json
{
  "capabilities": {
    "videoThumbnail": true,
    "selfUpdate": false,
    "archive": true,
    "archiveExtractExtensions": [".zip", ".7z", ".rar"],
    "archiveCompressFormats": [
      { "id": "7z", "ext": "7z", "label": "7z", "password": true }
    ]
  },
  "allowedRoots": [],
  "expiresAt": "2026-01-02T15:19:05Z",
  "expiresIn": 900,
  "renewable": true
}
```

- `capabilities.videoThumbnail` — ffmpeg 可用于生成视频封面。为 false 时
  网格显示类型图标，而不是为每个视频各发一次注定失败的请求。
- `capabilities.selfUpdate` — `/api/server/*` 端点已注册。为 false 时
  这些端点完全不存在，UI 会隐藏对应菜单项。
- `capabilities.archive` — 已找到 7-Zip。`archiveExtractExtensions` 是“解压到此”
  可提供的格式；`archiveCompressFormats` 是“压缩”可创建的格式。
- `allowedRoots` — 已配置文件访问范围。空数组表示不受限制。客户端用它
  解释 403，而不是只显示一个裸错误。
- `expiresAt` / `expiresIn` — 访问令牌的绝对过期时间，以及服务端计算出的
  剩余秒数。客户端使用 `expiresIn` 做临时会话倒计时，
  这样本地时钟不准也不会导致提前或延后过期。
- `renewable` — 固定有效期等级为 false。此类会话没有心跳；到期即
  登出，且不能再签发新票据。

无有效会话时返回 `401`。这就是登录探测；不存在
`authenticated` 字段。

### `POST /api/session`

创建会话并设置 Cookie 对。

```json
{ "password": "…", "remember": true }
```

或者，使用二维码登录票据：

```json
{ "ticket": "a1b2c3d4e5", "remember": false }
```

- 成功返回 `201`。
- 密码错误或票据过期/未知时返回 `401`。消息会说明原因
  （`Unauthorized: wrong password`、`Unauthorized: ticket is invalid or already used`），
  其余所有 `401`（会话过期、未登录）也使用相同结构。
- 触发速率限制时返回 `429`。这是唯一限流的端点（每个 IP 每分钟
  20 次请求），也是唯一会计入失败封禁的端点（15 次失败 ⇒ 封禁 15 分钟）。

### `DELETE /api/session`

清除 Cookie 对并返回 `204`。无需会话，因此过期令牌
仍可登出，但有效的会话 Cookie 必须通过双提交校验。

### `POST /api/session/refresh`

用当前 Cookie 对换取新的访问令牌并返回 `204`。它是
唯一接受“15 分钟访问窗口已过”的令牌的 JSON API 端点，
前提是 30 天续期窗口仍然有效。

固定票据等级在访问窗口内会被接受，但交换是
**空操作**：响应为 `204`，不设置 Cookie，截止时间不变。该窗口一旦结束，
请求返回 `401` 并清除 Cookie 对。`norenew` 声明经过签名，
因此客户端无法自行选择续期。

- `file_lite_auth_token_http`/`_https` **和** `file_lite_session_http`/`_https`
  Cookie 都必需（后缀与服务端当前服务协议一致）；
  请求必须像其他不安全调用一样在 `X-File-Lite-CSRF` 中回显会话值。
- 即使同时带有 Cookie，使用 `Authorization: Bearer` 认证的请求也会被
  以 `401` 拒绝：泄露的 bearer 令牌绝不能自我续期。
- 只替换 HttpOnly 的认证 Cookie。可读的会话 Cookie 保持
  不变，因为它是在途请求的 CSRF 值。
- 续期窗口已过或 Cookie 对损坏时返回 `401`；Cookie 对会被清除。
  CSRF 头缺失或错误时返回 `403`。
- 不受速率限制，也不计入登录失败封禁：它不是凭据猜解
  端点。

### `POST /api/session/tickets`

为每个本地地址签发一张短期登录票据，并返回各自的
即用登录 URL，供前端渲染二维码：

```json
{ "tier": "1h" }
```

```json
{
  "value": "k9m2p4q6r8",
  "urls": [
    "http://192.168.1.10:8080/?ticket=a1b2c3d4e5",
    "http://127.0.0.1:8080/?ticket=k9m2p4q6r8"
  ],
  "expiresAt": "2026-01-02T15:04:05Z",
  "tier": "1h"
}
```

`value` 是回环地址 URL 中的票据（终端横幅打印的也是它）。
每个 URL 携带自己的票据，因此这些地址是同一次登录的备选入口。
票据是十个字符，取自 `0-9a-z`（仅小写，因为经常需要
手动输入）。

- `tier` 可选。为空或省略表示 `persistent`，这也是终端横幅和
  较早调用方预期的行为。可接受的值为 `15m`、`1h`、`8h`、
  `24h` 和 `persistent`；其他值返回 `400`。
- 等级随票据存储，而不是取自兑换设备。`15m`/`1h`/
  `8h`/`24h` 生成固定有效期且不可续期的令牌；`persistent` 生成
  15 分钟访问令牌加 30 天滑动续期，与密码登录完全一致。
- 令牌为固定类型的会话（`renewable: false`）不能签发票据：会得到 `403
  forbidden`。这防止临时分享自我延期或再次分享。

`201 Created`。每个 URL 携带自己的票据，因为这些地址是
备选入口：在本机兑换回环链接，不能让手机即将打开的局域网
链接返回 `ticket is invalid or already used`。每张
票据都是**一次性**的，有效期为五分钟：同一票据第二次兑换会被拒绝，
表现与过期票据完全相同，而其他已打印的 URL 仍然有效。一次签发会替换上一批票据，
因此每次调用都会使之前调用返回的 URL 失效，客户端在展示过期二维码前
需要重新签发。可兑换票据的 GET 路由（`/?ticket=`、`/ie?ticket=`、
`/ie/login?ticket=`）按客户端 IP 限流，超过限制会返回 `429` 和
`too_many_requests`；不带票据的请求不计数。

已经拥有可用 Cookie 对的浏览器会**忽略**票据链接：服务端
重定向到干净的 URL，并把票据留给原本面向的设备使用。
这既防止 15 分钟链接降级持久会话，也防止临时会话利用持久链接
自我升级。SPA 也通过会话探测应用同一规则，然后再消费查询参数。

## 5. 健康检查、卷与插件

### `GET /api/health`

返回 `200` 和 `{ "status": "ok" }`，无需会话。仅用于存活探测：e2e
测试框架在启动浏览器前轮询它，外部探针也可以这样做。它刻意
不透露文件系统或会话的任何信息。

### `GET /api/volumes`

侧栏中显示的可导航位置。

```json
[
  { "label": "Home", "path": "/home/a", "kind": "home" },
  { "label": "Data", "path": "D:/", "kind": "volume", "fileSystem": "NTFS", "free": 123456, "total": 999999 }
]
```

`kind` 为 `volume`、`network`、`home`、`locked`、`optical` 之一。`optical` 是
ISO 9660 或 UDF 挂载，或 Windows CD-ROM 驱动器；内容预览保持关闭。
`fileSystem` 是操作系统报告的名称（`ext4`、`NTFS`、`9p`、`iso9660`）。
Home 以及无法读取的卷会省略该字段。侧栏提示会显示它。
配置了 `allowedRoots` 时，列表会收窄到允许范围，
每个允许根显示为独立位置。

### `GET /api/plugins`

```json
[
  {
    "id": "demo",
    "name": "Demo",
    "entryUrl": "/plugins/demo/index.html",
    "iconEmoji": "",
    "iconUrl": "",
    "openWith": ["txt"],
    "launchTargets": ["files", "folder", "folders", "entries"],
    "singleInstance": true,
    "version": "1.0.0"
  }
]
```

插件资源由 `/plugins/*` 提供（需认证、跨源隔离）；该列表是
唯一的 JSON 端点。

## 6. 文件系统

### `GET /api/fs/directories/{path}`

列出单个目录。

查询参数：

| 名称 | 默认值 | 含义 |
|---|---|---|
| `offset` | `0` | 跳过指定数量的条目（仅平铺列表） |
| `limit` | `2000` | 最多返回指定数量的条目（最大 `50000`） |
| `recursive` | `false` | 展平目录下的所有文件；目录本身不列出 |
| `showHidden` | `false` | 仅影响 `recursive`：跳过隐藏目录而不遍历 |

```json
{
  "path": "/home/a/docs",
  "offset": 0,
  "limit": 2000,
  "total": 3,
  "truncated": false,
  "entries": [
    {
      "name": "notes.txt",
      "path": "/home/a/docs/notes.txt",
      "ext": ".txt",
      "isDirectory": false,
      "isLink": false,
      "hidden": false,
      "lastModified": 1735689600000,
      "birthtime": 1735689600000,
      "size": 128,
      "error": null
    }
  ]
}
```

- `total` 是过滤掉内部临时文件后目录中的条目数，
  便于客户端分页。
- `truncated` 仅对 `recursive` 有意义：遍历到达上限
  （1,000,000 个文件）时停止，并告知调用方结果不完整。
- 递归模式下，文件还会带有 `relativePath`（相对于所列目录的路径，
  以 `/` 分隔）。两种模式下 `name` 始终是基本名称。
- 平铺列表始终包含隐藏条目，并标记 `hidden: true`；UI
  在本地过滤，因此切换“显示隐藏”无需请求。`showHidden` 存在
  是因为递归遍历需要决定是否进入子目录。
- 读取目录条目可能失败（权限不足、链接损坏）。该条目仍会
  出现，`size` 为 `0` 且 `error` 非空，而不是让整个列表失败。
- 错误：`400` 路径无效，`403` 超出 `allowedRoots`，`404` 不存在，`503` 网络位置
  不可达，`423` 卷已锁定。
- 作为目录的条目以 `size: null` 列出。

### `PUT /api/fs/directories/{path}`

创建目录，包括缺失的父目录。幂等。

- 创建成功时返回 `201 Created` 和 `{ "path": "…", "entry": { … } }`。
- 已存在时返回 `200 OK` 和相同响应体。
- 使用保留的内部临时名称时返回 `400` `invalid_name`。

### `GET /api/fs/entries/{path}`

以与列表条目相同的结构返回单个条目（文件或目录），并包装为
`{ "path": "…", "entry": { … } }`。客户端据此在重命名或
原地修改后刷新单行。错误情况与目录列表一致。

### `PATCH /api/fs/entries/{path}`

在**当前目录内**重命名条目。跨目录移动是一项任务
（`POST /api/tasks`，`kind: "move"`）。

```json
{ "name": "renamed.txt" }
```

- `name` 必须是基本名称：不能包含 `/` 或 `\`，不能是 `.` 或 `..`，不能为空。
- 返回 `200 OK` 和 `{ "path": "…", "entry": { … } }`。
- 名称格式错误或为保留名称时返回 `400` `invalid_name`。
- 源不存在时返回 `404`，目标已存在时返回 `409`。

### `POST /api/fs/entries/rename`

一次请求重命名多个条目。每一项遵循与
单条目 PATCH 相同的规则；一项失败不会回滚其他项。

```json
{ "items": [ { "path": "…", "name": "renamed.txt" } ] }
```

- 返回 `200 OK`，`results` 按请求顺序排列：
  `{ "path", "name", "newPath", "entry", "error" }`。失败时省略 `newPath` 和 `entry`；
  `error` 携带单条 PATCH 会返回的消息。
- 每请求最多 10000 项。
- 成功的变更只在最后广播一次（每批一次 `fs changed`），而不是
  逐项广播。

### `GET` / `HEAD` / `PUT /api/fs/content/{path}`

文件字节。

**GET** 以内联方式流式返回文件（`Content-Disposition: inline`）。添加
`?disposition=attachment` 可改为按原文件名下载。响应
携带基于表示修订号、大小和 mtime 的强 `ETag`，
以及 `Last-Modified`，并通过 `http.ServeContent` 支持
`If-None-Match`、`If-Modified-Since`、`Range` 和
`If-Range`，因此媒体拖动和断点续传无需特殊处理。

文本文件会规范化为 UTF-8，原始编码通过
`X-Text-Charset` 响应头传递。浏览器对文本响应默认按 UTF-8 解码——
XHR 如此解码，Artplayer 也用硬编码的 `TextDecoder("utf-8")` 解码字幕——
因此 GBK 字幕否则会显示为乱码。
已经是合法 UTF-8 的文本会按磁盘字节逐字节流式返回；UTF-16、
GB18030（GBK/GB2312）、Big5 或 Shift-JIS 文件会被转换，并以
`charset=utf-8` 作为其 `Content-Type`。转换后的字节就是该表示：
`Range` 对其进行切片，`HEAD` 报告其长度，而 `ETag` 带有
此转换策略的修订号，因此缓存了旧表示的客户端会重新校验，而不是收到
`304` 却拿到服务端已不再发送的字节。只有 16 MB 以内的内联文本
才会转换，且仅限编辑器可打开的扩展名以及字幕格式（`srt`、`vtt`、`ass`、
`ssa`、`sub`）。下载（`?disposition=attachment`）以及其他所有文件
保持磁盘字节原样不变。

从文件系统提供的内容是不可信的：每个响应都携带
`X-Content-Type-Options: nosniff`，HTML/SVG 文档还携带
`Content-Security-Policy: sandbox allow-scripts`。

**HEAD** 返回相同响应头但没有响应体（用于媒体探测）。

**PUT** 将请求体写入路径。这是上传端点：

- 请求体是原始文件字节。没有 multipart 封装，也没有 `file` 字段，
  因此服务端可以把请求体直接流式写入原子发布步骤。
- `X-Text-Charset: gb18030` 会以该编码存储请求体。请求体始终是
  UTF-8——编辑器回传它读到的内容，且浏览器无法编码 GBK——因此
  服务端在落盘前转换，保存后的文件保持原有编码。
  未知字符集，或目标编码无法表示的文本，返回 `400` 且不写入任何内容；
  超过转换限制的请求体返回 `413`。
  不带该头，或值为 `utf-8` 时，字节原样写入磁盘，这也是上传的行为。
- 写入不存在的目录返回 `404`；`PUT` 从不创建父目录。
  文件夹上传会先创建目录（`PUT /api/fs/directories/{path}`）。
- 前置条件是标准 HTTP，也是 UI 表达冲突策略的方式：

| 客户端意图 | 请求 | 服务端响应 |
|---|---|---|
| 仅创建，从不覆盖 | `If-None-Match: *` | `201` 已创建，或路径已存在时 `412` |
| 仅未变更时替换 | `If-Match: <列表中的 etag>` | `200` 已替换，或文件已变更时 `412` |
| 无条件替换 | 无前置条件 | `200` 已替换，或 `201` 已创建 |
| 两者都保留 | `?onConflict=keep-both` | 路径存在时改写为 `name (1).ext` |

- `201 Created` 和 `200 OK` 都返回
  `{ "path": "…", "name": "…", "entry": { … } }` 和 `Location` 头。
- **`Location` 是权威来源。** 当 `keep-both` 重命名了文件，或服务端
  必须清洗宿主机平台非法字符时，它可能与请求 URL 不同。客户端使用
  返回的 `path`/`name`，绝不使用自己的猜测。
- `400` `invalid_name`、`400` 格式错误的前置条件（`precondition_failed` 类），
  `409` 目标为目录，`403`，`404`（父目录缺失），
  `412` 前置条件失败，`503` 网络位置不可达。
- 创建空文件即发送空请求体的 `PUT`。

上传对话框在开始上传**之前**按批次询问一次名称冲突。
该问题由 `POST /api/fs/entry-queries` 回答；上面的前置条件
才是真正的保护，因此即使在询问与写入之间新建了文件，
也不会被意外覆盖。

### `POST /api/fs/media-links`

签发浏览器外部媒体播放器可打开的只读链接。签发是
写操作，因此需要会话和 CSRF 头；返回的链接则不需要。

```json
{ "paths": ["/home/a/ep01.mkv", "/home/a/ep02.mkv"], "ttl": "24h" }
```

```json
{
  "links": [
    {
      "path": "/home/a/ep01.mkv",
      "url": "/api/media/%2Fhome%2Fa%2Fep01.mkv?exp=1750000000&sig=…",
      "expiresAt": "2025-06-15T18:00:00Z"
    }
  ]
}
```

- `ttl` 为 `3h`、`24h`、`7d`、`30d` 之一；省略表示 `24h`；其他值返回
  `400`。
- 响应保持请求顺序，每个 `path` 都是规范路径。
- 成功返回 `201 Created`。目录返回 `409`（`conflict`），未知路径返回
  `404`，路径超过 1000 个返回 `400`。
- `url` 是相对于应用源的路径，而非绝对 URL：服务端
  不知道浏览器通过哪个地址访问它，因此前端会拼接
  `location.origin`。从 `http://192.168.1.10:3080` 打开的页面复制的链接
  因而会带上该局域网地址，http/https 和端口也随之正确。
- 链接是单个文件的 bearer 凭据：它会过期，不能列目录，
  也不能写入。兑换链接时仍会强制执行 `allowedRoots`。
- 链接无状态——不为其存储任何内容——因此只要 `jwtToken` 不变，
  重启后端后所有未过期链接仍然可用。新的
  `jwtToken`（或临时模式，该模式下每次启动都会生成）会使它们失效。

### `GET` / `HEAD` `/api/media/{path}?exp=…&sig=…`

唯一不接收会话 Cookie 的文件读取路由。它存在
是因为浏览器外部启动的播放器没有 Cookie 罐，URL 本身就是
凭据。

- `sig` 为 `base64url(HMAC-SHA256(key, "v1\n" + path + "\n" + exp))`，其中密钥
  派生自 JWT 密钥（`config.MediaLinkKey`）。因此轮换 `jwtToken`
  会使所有未过期链接与所有会话一起失效。
- `exp` 是 Unix 秒级时间戳。即使签名匹配，`exp` 已过的链接也会被
  拒绝。截止时间不会在使用时刷新：拖动进度会发送新的 `Range`
  请求，而每个请求都会重新检查 `exp`，因此 TTL 必须覆盖整个观看
  过程，而不是单个请求。
- `exp`/`sig` 缺失、被修改或过期，以及路径无法
  规范化为已签名路径时，返回 `401`（`unauthorized`，消息 `Unauthorized: media link is invalid or expired`）。
- 否则响应与 `GET /api/fs/content/{path}` 是相同表示：
  `inline`，并支持 `Range`/`If-Range`/`ETag`/`304`，
  由 `http.ServeContent` 处理。区别在于 `Cache-Control: private,
  max-age=0, must-revalidate`（共享缓存不得保存带凭据的 URL）和
  `Referrer-Policy: no-referrer`。
- 目录返回 `409`；命名管道返回 `415`。

### `POST /api/fs/entry-queries`

```json
{ "paths": ["/home/a/one.txt", "/home/a/two.txt"] }
```

```json
{ "existing": ["/home/a/one.txt"] }
```

`200`。输入字符串会原样回显（调用方将其与自己持有的路径
比较），因此解析失败的路径只会报告为不存在，而不是错误。
每请求最多 20 000 个路径；服务端并发执行 stat。

这是面向冲突对话框和复制/粘贴预检查的只读便利接口。
它从不授权写入。

### `GET /api/fs/thumbnail/{path}`

返回服务端生成的图片缩略图或视频帧。

| 查询参数 | 默认值 | 含义 |
|---|---|---|
| `size` | 服务默认值 | 请求的最长边像素；由服务规范化 |
| `kind` | `image` | `image` 解码文件，`video` 用 ffmpeg 提取帧 |

- 返回 `200`、图片字节、强 `ETag` 和
  `Cache-Control: private, max-age=0, must-revalidate`。匹配的 `If-None-Match`
  返回 `304`。
- `415` 格式不支持/无法解码，`422` 源文件超过大小限制，`501`
  能力不可用（无 ffmpeg），`503` 解码槽位繁忙，`404` 不存在。
- 客户端在这些状态码下回退到原文件（图片）或类型图标（视频），
  并把 `501` 视为“能力关闭”，而非文件错误。

### `GET /api/fs/downloads?paths=…&paths=…`

下载所选内容。`paths` 是可重复的查询参数，且至少包含
一个路径。

- 单个常规文件路径会**直接**作为附件提供
  （`Content-Disposition: attachment`、`ETag`、`Range`），因为打包单个文件
  并无益处。
- 目录或多个路径会以 zip 流式返回，附件名
  根据选择内容生成，并标记 `private, no-store`，因为它按请求生成
  且响应可能携带续期后的认证 Cookie。
- 返回 `200`，类型为 `application/zip` 或文件自身的类型。
- 服务端在开始写入**之前**解析并检查每个路径的可读性，
  因此包含不可读文件的选择会返回普通 JSON 错误，而不是
  被截断的归档。
- 下载按钮对所有内容都使用该端点，因为它并不总能
  知道目标是文件还是目录。获取已知是文件的字节也可以
  使用 `GET /api/fs/content/{path}?disposition=attachment`。

### `POST /api/host/reveals`

```json
{ "paths": ["/home/a/docs"] }
```

在宿主机的文件管理器中打开给定路径（Explorer/Finder/…）。成功返回 `204`，
路径不存在返回 `404`，宿主机命令失败返回 `500`。这是
宿主机上的操作，因此拥有独立的资源根，而不是文件系统资源。

## 7. 任务

长时间运行的文件操作。命令通过 HTTP 发送；进度、冲突和
最终结果通过 WebSocket 推送（§11）。

### `POST /api/tasks`

```json
{
  "kind": "copy",
  "fromPaths": ["/home/a/one.txt", "/home/a/two.txt"],
  "toPath": "/home/a/backup",
  "onConflict": "ask",
  "format": "7z",
  "password": "secret",
  "intoFolder": false
}
```

| 类型 | 必填 | 说明 |
|---|---|---|
| `copy` | `fromPaths`, `toPath` | 复制到目标目录 |
| `move` | `fromPaths`, `toPath` | 跨目录重命名也使用它 |
| `delete` | `fromPaths` | `toPath` 必须不存在 |
| `duplicate` | `fromPaths`, `toPath` | 在源旁边创建 `name - Copy`；从不询问冲突 |
| `compress` | `fromPaths`, `toPath`, `format` | `toPath` 是要创建的归档文件；`password` 可选 |
| `extract` | `fromPaths`, `toPath` | `intoFolder` 将每个归档解压到以其命名的文件夹 |

- `onConflict` 为 `ask`（默认）、`overwrite`、`skip`、`keep-both` 之一。`ask` 会
  使任务暂停在 `awaiting-conflict` 状态并推送冲突事件。
- 返回 `201 Created`，`Location: /api/tasks/{id}`，响应体 = 任务快照。
- `400` `unsupported_task_kind`，缺少必填参数时 `400`，源不存在时
  `400`，目录会被移入自身子树时 `400`。
- `password` 是创建时输入，绝不会出现在快照或广播中。

任务快照（也是 WebSocket 负载结构）：

```json
{
  "id": "t_1a2b3c4d5e6f7788",
  "kind": "copy",
  "state": "running",
  "fromPaths": ["/home/a/one.txt"],
  "toPath": "/home/a/backup",
  "isMove": false,
  "progress": { "itemsTotal": 2, "itemsDone": 1, "bytesTotal": 0, "bytesDone": 0, "currentPath": "/home/a/two.txt" },
  "stats": { "succeeded": 1, "skipped": 0, "renamed": 0, "failed": 0, "conflict": 0 },
  "canCancel": true,
  "createdAt": 1735689600000,
  "startedAt": 1735689600500
}
```

`state` 为 `queued`、`scanning`、`awaiting-conflict`、`running`、`succeeded`、
`partial`、`failed`、`cancelled` 之一。`progress.bytesTotal`/`bytesDone` 仅在
已知总量时才有意义；当工作线程尚无法报告百分比时，会设置
`progress.indeterminate`。

### `GET /api/tasks`

返回 `200`，响应体为所有任务快照的数组，最旧的在前，最新的在最后。

### `GET /api/tasks/{id}`

返回 `200` 和单个快照，或 `404` `task_not_found`。用于轮询以及
重连后重新同步。

### `DELETE /api/tasks/{id}`

取消仍在运行的任务，或从列表中移除已完成的任务。两者
都返回 `204`。删除已不存在的 id 同样返回 `204`。`GET` 未知
id 仍返回 `404` `task_not_found`。

### `POST /api/tasks/{id}/retries`

重新执行已完成任务中失败和冲突的条目。服务端从自己存储的结果中
取路径（这些结果是完整的），而不是从客户端获取。返回
`201`、新任务快照和 `Location`。冲突（例如重试仍在运行的任务）
以 `409` 报告（`task_finished` 类）。

### `POST /api/tasks/{id}/resolutions`

回答冲突事件，让任务继续。

```json
{
  "policy": "overwrite",
  "applyToAll": true,
  "items": [{ "relativePath": "sub/a.txt", "policy": "skip" }]
}
```

- `policy` 应用于 `items` 中未指名的所有冲突；`applyToAll` 将其扩展到
  同一任务中之后发现的冲突。
- 成功返回 `204`，未知任务返回 `404`，任务未在等待
  决定时返回 `409`。

## 8. 设置

设置存储保存由 Web UI 写入的小型 JSON 值（例如
每个文件夹的视图设置）。键是由前端选择的不透明字符串。

| 方法 | 路径 | 结果 |
|---|---|---|
| `GET` | `/api/settings` | `200` `{ "key": value, … }` |
| `GET` | `/api/settings/{key}` | `200` `{ "key": "…", "value": … }`；未设置时 `value` 为 `null` |
| `PUT` | `/api/settings/{key}` | 请求体 `{ "value": … }` → `200` `{ "key": "…", "value": … }` |
| `DELETE` | `/api/settings/{key}` | `204` |

每次 `PUT` 和 `DELETE` 还会向所有已连接客户端（包括调用方）
广播 `settings.sync` 事件，使多个窗口无需轮询即可保持一致。
存储无法读写时返回 `500` `settings_failed`。

## 9. 目录测量

属性窗口需要文件夹的递归大小，对于大型或远程目录
这可能耗时很久。测量是独立的短期资源；它不是
任务，因为它产生一个数字而不是改变文件，并且不应
出现在传输面板中。

### `POST /api/fs/measurements`

```json
{ "path": "/home/a" }
```

返回 `201 Created` 和 `{ "id": "m_…", "path": "/home/a", "complete": false }`。

进度和最终结果通过 WebSocket 以 `measurements` 事件推送
（§11）。文件路径会立即以其自身大小和零计数完成。

### `GET /api/fs/measurements/{id}`

返回 `200` 和当前状态，因此错过推送（或想轮询）的客户端
可以恢复：

```json
{
  "id": "m_…",
  "path": "/home/a",
  "isDirectory": true,
  "size": 123456,
  "fileCount": 42,
  "folderCount": 7,
  "complete": true
}
```

测量被取消、替换，或闲置足够久而丢弃后返回 `404`。

### `DELETE /api/fs/measurements/{id}`

取消遍历并遗忘该资源。返回 `204`。关闭属性窗口或
切换到其他目标会取消之前的测量。

## 10. 服务器操作

`GET /api/server/update`、`GET /api/server/update/status` 和
`POST /api/server/updates/github` 始终注册。其余路由仅在
配置中设置 `allowSelfUpdate` 时注册；否则它们不存在，
响应为 `404`（端点的缺失就是答案，而不是 401/403）。

### `POST /api/server/updates`

请求体是原始的新后端二进制文件。服务端校验并安装它，然后返回
`200` 和 `{ "from": "1.5.0", "to": "1.5.0", "message": "Updated, restarting" }`，
并在响应刷出后重启。`400` 携带校验失败信息。

### `GET /api/server/update?channel=stable|preview`

解析该通道上的最新发布（`stable` 使用 `/releases/latest`，`preview`
使用最新预发布版），并将其标签与当前运行的构建标签比较。服务端选择
自身平台的资源，因此客户端无需了解平台：

```json
{
  "current": "v1.6.0",
  "latest": "v1.7.0",
  "available": true,
  "tag": "v1.7.0",
  "notesUrl": "https://github.com/canwdev/file-lite/releases/tag/v1.7.0",
  "publishedAt": "2026-11-05T00:00:00Z",
  "prerelease": false,
  "asset": { "name": "file-lite-windows_amd64-v1.7.0.zip", "size": 12345678, "digest": "sha256:…" }
}
```

成功的检查会缓存一分钟。无法访问 GitHub 时返回 `502` 和
`network_access_failed`。

当前运行的构建只有在发布构建注入时才知道其确切标签；本地构建
只知道基础版本，因此同一基础版本的预发布版
（例如本地 `v1.6.0` 对比 `v1.6.0-pre.51`）也算作更新。
其余情况按严格 semver 顺序比较。

### `GET /api/server/update/status`

返回正在下载的更新的内存状态，使更新中途打开的设置窗口
也能显示它：

```json
{ "active": true, "phase": "download", "received": 1048576, "total": 12345678, "percent": 8, "from": "v1.6.0", "to": "v1.7.0" }
```

### `POST /api/server/updates/github`

请求体 `{ "tag": "v1.7.0" }`。下载适用于本平台的发布资源，校验其
`sha256` 摘要，提取二进制文件并安装，同时在
WebSocket 上广播进度（`scope: update`）。随后返回 `200` 并像二进制上传一样重启。
已有其他更新正在运行时返回 `409`；`400` 携带原因（标签错误、本平台无
对应资源、摘要不匹配等）。

每个阶段都在请求内运行：如果客户端断开连接（刷新页面、关闭
窗口），下载及剩余步骤会在替换二进制文件前被取消，
状态通过 `error` 事件清除。

### `POST /api/server/restarts`

以原始参数和环境重启进程（用于重新加载配置）。
重启发生前返回 `202` `{ "message": "Restarting" }`。在 Windows 上，
从终端启动的后端会获得新的控制台窗口，因此新进程保留 TUI；
没有控制台运行的进程则保持分离。

### `DELETE /api/server`

停止进程。退出发生前返回 `202` `{ "message": "Exiting" }`。

## 11. WebSocket 通道

`GET /api/ws` 升级为 WebSocket。握手通过认证 Cookie 进行认证
（`Authorization: Bearer` 也适用于脚本）；源站会与请求主机核对。
每个 IP 最多 20 个连接；每连接出站队列在客户端较慢时丢弃
仅进度的消息，而不是阻塞广播；每 25 秒 ping，pong 超时 60 秒；
客户端在 2 秒后重连。

### 客户端 → 服务端

只有协作通道发送消息：

```json
{ "scope": "text-sync", "type": "join",   "channel": "CH1" }
{ "scope": "text-sync", "type": "update", "channel": "CH1", "text": "…" }
```

其他任何内容都会收到错误消息，然后被忽略。套接字上没有
请求/响应关联；命令走 HTTP。

通道文本保存在服务端内存中直到进程重启，`join` 是
幂等的：加入已所在的通道只会报告其当前文本。（若改为
离开再进入，当调用方是该通道最后一个客户端时文本会丢失。）
因此 `join` 时 `sync` 只发给加入的客户端，而 `update` 时
发给通道内所有客户端。每个通道最多接受 512 KiB UTF-8 文本；
更大的更新会被拒绝。出站 text-sync 快照每次更新只序列化一次，
每个客户端只保留最新的待发快照，因此慢连接不会排队
多份完整副本。

### 服务端 → 客户端

| `scope` | `type` | 含义 |
|---|---|---|
| `fs` | `changed` | 目录发生变化。`paths` 列出需要刷新的目录；`changes` 可选地携带精确的新增/更新/移除条目，用于原地修补 |
| `tasks` | `snapshot` | 完整任务列表，在连接后立即发送 |
| `tasks` | `created` | 任务已注册（完整快照） |
| `tasks` | `update` | 进度补丁：`state`、`progress`、`stats`、`canCancel` |
| `tasks` | `conflict` | 任务正在等待决定：`destPath`、`isMove`、`totalCount`、`truncated`、`conflicts[]` |
| `tasks` | `done` | 终态、最终 `stats`、截断的 `results[]`、`error` |
| `tasks` | `removed` | 任务已离开列表 |
| `settings` | `sync` | 某个键发生变化（`key`、`value`）；连接时会发送完整快照 |
| `measurements` | `progress` | 某次测量的部分大小/计数 |
| `measurements` | `result` | 测量完成（`complete: true`）或被中断 |
| `update` | `snapshot` | 当前更新状态，在连接后立即发送 |
| `update` | `progress` | 下载/提取/安装进度（`active`、`phase`、`received`、`total`、`percent`）；可丢弃 |
| `update` | `done` | 二进制文件已替换；进程在 HTTP 响应后重启（`active: false`、`to`） |
| `update` | `error` | 更新失败（`active: false`、`phase`、`error`） |
| `text-sync` | `sync` | 通道文本：对 `join` 的回复，以及向该通道所有人广播 `update` |
| any | `error` | 消息无法解析，或 text-sync 通道被拒绝 |

重连约定：连接时服务端会重放任务快照、每个暂停任务的待决
冲突、完整设置快照和当前更新状态，因此曾断开的客户端
不会遗漏仅以推送形式存在的状态。

## 12. 错误

所有非 2xx 响应都具有以下结构：

```json
{
  "code": "path_not_found",
  "message": "Path not found",
  "details": { "…": "optional, code-specific" }
}
```

- `message` 是 UI 显示的内容。它是稳定的、面向用户的句子，绝不
  包含服务端绝对路径，除非该路径正是用户所询问的路径。
- `code` 是代码分支所依据的字段。绝不要根据 `message` 分支。
- `details` 可选，仅在存在结构化信息时出现
  （例如 `409` 背后的已存在条目）。

### 错误码

| `code` | 状态码 | 含义 |
|---|---|---|
| `bad_request` | 400 | 请求无法解析 |
| `invalid_path` | 400 | 相对、格式错误或非规范的路径 |
| `invalid_name` | 400 | 名称（不是路径）格式错误或为保留名称 |
| `unsupported_task_kind` | 400 | `POST /api/tasks` 上的未知 `kind` |
| `out_of_scope` | 400 | 任务源或目标违反任务规则（源缺失、目标在源内部） |
| `payload_too_large` | 413 | 请求体超过端点上限 |
| `too_many_paths` | 400 | 路径数量超过 `POST /api/fs/entry-queries` 接受的数量 |
| `unauthorized` | 401 | 无有效会话 |
| `forbidden` | 403 | 不安全方法缺少 CSRF 头 |
| `outside_allowed_roots` | 403 | 路径超出配置的 `allowedRoots` |
| `not_found` | 404 | 资源不存在 |
| `path_not_found` | 404 | 文件系统路径不存在 |
| `task_not_found` | 404 | 未知任务 id |
| `measurement_not_found` | 404 | 未知或已过期的测量 id |
| `method_not_allowed` | 405 | 路径使用了错误的 HTTP 方法 |
| `conflict` | 409 | 当前状态禁止该请求（目标已存在、不是目录、任务未在等待决定） |
| `task_finished` | 409 | 任务已处于终态 |
| `precondition_failed` | 412 | `If-None-Match` / `If-Match` 不匹配 |
| `unsupported_media` | 415 | 缩略图：格式无法解码 |
| `media_too_large` | 422 | 缩略图：源超过解码限制 |
| `preview_disabled` | 422 | 缩略图：文件位于光盘介质；显示类型图标，不要获取原文件 |
| `bitlocker_locked` | 423 | 卷已锁定；`message` 是操作系统提示用户解锁位置的文本 |
| `too_many_requests` | 429 | 登录速率限制或失败封禁 |
| `feature_unavailable` | 501 | 能力关闭（无 ffmpeg） |
| `server_busy` | 503 | 缩略图解码槽位耗尽 |
| `network_unreachable` | 503 | 网络位置不可达；响应携带 `Retry-After: 3` |
| `network_access_failed` | 503 | 网络位置上的其他失败 |
| `io_error` | 500 | 其他任何文件系统失败；不回显操作系统消息 |
| `settings_failed` | 500 | 设置存储无法读写 |
| `internal_error` | 500 | 意外的服务器错误 |

`404` 与 `503` 刻意区分：离线的网络共享不能看起来
像已删除的文件。只有明确的 `ENOENT`/`ENOTDIR` 才产生
`path_not_found`。

## 13. 缓存与条件请求

| 端点 | 校验器 | 客户端行为 |
|---|---|---|
| `GET /api/fs/content/{path}` | 强 `ETag` = 表示修订号 + 大小 + mtime；`Last-Modified` | `private, max-age=0, must-revalidate`（原地续期携带 `Set-Cookie`）；匹配时 304；支持 `Range` |
| `GET /api/media/{path}` | 与 content 相同的强 `ETag` | `private, max-age=0, must-revalidate`；匹配时 304；支持 `Range` |
| `GET /api/fs/thumbnail/{path}` | 由 kind、size、mtime 生成的强 `ETag` | `private, max-age=0, must-revalidate`；匹配时 304；前端还会在 IndexedDB 中保留一份解码副本 |
| `GET /api/fs/downloads`（zip） | 无 | `private, no-store`；按请求生成，可能携带续期后的认证 Cookie |
| 插件资源 | 由 size、mtime 和注入的 SDK 修订号生成的 `ETag` | `private, max-age=0, must-revalidate` |
| `GET /api/fs/directories/{path}` | **无** | 目录列表不缓存。它们变化时目录 mtime 可能不变（文件的大小或 mtime 变化），因此任何廉价的校验器都会返回过期行。新鲜度来自 `fs.changed` 推送和显式重新加载 |
| 其他所有 | 无 | — |

客户端不得附加时间戳查询参数来绕过缓存；如果可能出现
陈旧读取，正确做法是发起新请求，上述校验器已经
处理了这种情况。

## 14. 认证与 CSRF

- 登录签发两个 Cookie：`file_lite_auth_token_https`（HttpOnly，保存 JWT，
  脚本永远不可读）和 `file_lite_session_https`（可读，仅用于双提交校验的随机值）。
  在 HTTP 下同一对 Cookie 使用 `_http`
  后缀。协议是名称的一部分，因为 Secure Cookie 无法从
  HTTP 源覆盖：如果共用一个名称，曾访问过 HTTPS URL 的浏览器
  会保留一个过期的 Secure Cookie，它既不随 HTTP 发送也无法被替换，
  导致每次 HTTP 登录都返回 `not signed in`。
- JWT 有两个截止时间。`exp` 是**访问**截止时间（可续期会话为 15 分钟，
  固定会话则为等级本身），`rexp` 是**续期**
  截止时间（可续期会话为 30 天滑动窗口；固定会话等于 `exp`）。
  令牌只能在 `now < exp` 时调用 JSON API 和打开 WebSocket；可续期
  令牌可在 `now < rexp` 时于 `POST /api/session/refresh` 交换。
  两个截止时间都经过签名，因此客户端无法延长任何一个。例外是
  下面的浏览器驱动读取、经典 `/ie` 导航和显式刷新
  端点：它们可以使用续期窗口。
- 固定票据令牌携带 `norenew: true`。缺少该声明使
  1.5.1 令牌保持可续期，因此升级不会让现有会话登出。固定
  等级为 `15m`、`1h`、`8h` 和 `24h`；`persistent` 是当前行为。
- 使用 Cookie 对的请求在剩余不足五分钟时会自动续期令牌：
  中间件在响应上设置新的认证 Cookie。前端也会在应用打开期间每五分钟
  调用刷新端点，在标签页变为可见或获得焦点后（除非最后一分钟内
  已续期），在网络恢复后，以及在收到 `401` 时先重试原请求之前
  续期一次。这覆盖了闲置标签页和笔记本电脑从休眠唤醒的情况。
- **浏览器驱动读取**是访问截止时间的例外。`GET`/`HEAD
  /api/fs/content`、`GET /api/fs/thumbnail` 和 `GET /api/fs/downloads`，与所有
  经典 `/ie` 导航一样，在**完整 Cookie 对**和续期窗口有效时
  会原地续期已过期的令牌，响应携带新的认证
  Cookie。用户代理发起这些请求：它无法执行 JavaScript 刷新流程，
  也无法重放 `401`，因此暂停的视频或惰性加载的缩略图
  否则会在最后一次 API 调用十五分钟后失效。这与
  `POST /api/session/refresh` 是同一信任决策；bearer 令牌绝不以此方式续期，
  固定等级永不可续期，不安全方法仍必须刷新后重试。
  没有客户端侧的媒体恢复：读取本身保持会话存活。
- 浏览器自动发送认证 Cookie。脚本可以改用
  `Authorization: Bearer <jwt>`，但 bearer 令牌不能续期：刷新
  端点只接受 Cookie 对加 CSRF 头，因此泄露的 bearer 令牌
  随其 15 分钟访问窗口结束而失效。
- 每个由 Cookie 认证的不安全方法（`GET`、`HEAD`、`OPTIONS` 之外的任何方法）
  必须在 `X-File-Lite-CSRF` 头中回显可读的会话值。
  不匹配（或缺少该头）返回 `403 forbidden`。由
  `Authorization` 头认证的请求豁免，因为其他站点无法让浏览器发送它。
- 缺少会话伙伴的认证 Cookie 会被拒绝：它是已清除或过时登录的
  残留，会允许读取却让所有写入失败。
- `/api/media/*` 是刻意例外（§6）：它通过签名 URL 而非 Cookie 对
  认证，因为浏览器外部的播放器无法携带 Cookie。签名覆盖规范路径和截止时间，
  因此链接仅授予对该单个文件直到 `exp` 的读取权限，别无其他。
- 令牌仍有续期窗口的 `401` 会**保留** Cookie 对；客户端
  在刷新端点交换它，上述浏览器驱动读取除外，它们
  原地续期。只有超过 `rexp`（或其他不可用）的 Cookie 对才会被清除，
  这样浏览器停止重放已失效的凭据。固定令牌永不可续期，因此
  过期后立即清除。
- 带 `remember` 设置的固定等级 Cookie 有效期以令牌自身过期时间为上限，而不是
  365 天记住窗口。前端还会在 `expiresIn` 时安排登出；
  当隐藏标签页的计时器被节流时，服务端的 `401` 仍是权威。
- 密码登录默认不勾选**记住登录状态**（经典
  `/ie` 表单也是如此）；票据 URL 保留原有的持久 Cookie 行为。
  已有的显式 `remember=true` 值保持不变。
- 已登录的浏览器忽略 `?ticket=` 链接：根路径和 `/ie` 的重定向不会
  消费它，SPA 在兑换前会探测 `/api/session`。票据对未登录的设备
  仍然有效。
- 1.5.1 之前签发的旧令牌没有 `ver`/`rexp`，会被拒绝。因此升级
  会使所有现有会话登出一次。
- 在 JSON API 端点中，只有 `POST /api/session/refresh` 接受已过期的访问
  令牌；上述浏览器驱动读取是文件读取，不是 JSON 端点。它
  刻意位于 `AuthMiddleware` 和登录失败封禁之外；那里的失败
  不是密码猜解。
- 经典 `/ie` 界面没有 JavaScript 来执行刷新流程，因此导航会在需要时
  原地续期令牌。它使用与上述浏览器驱动读取相同的 Cookie 对和
  续期窗口。
- `/api/ws` 在握手时认证。对于固定等级令牌，服务端在令牌 `exp` 时
  关闭套接字；可续期会话的套接字不会在每个访问截止时间重新检查，
  因为它可以续期。客户端在登出时也会关闭套接字，IP 分享页面
  从不打开套接字。
- 登录是唯一带请求速率限制的端点，并在 15 次失败后封禁 15 分钟。
  已认证调用不受限制：批量列表和传输绝不能
  被请求计数器节流。过期或其他被拒绝的令牌**不**计入该封禁，
  否则闲置期后的多个并行 401 会把用户锁在外面。

## 15. 刻意的例外

以下内容有意不遵循上述资源规则：

- **`/api/speed-test/download` 和 `/api/speed-test/upload`** 是传输诊断，
  不是资源。它们保持原样（字节流进出），不纳入资源模型。
- **`/api/ws`** 是传输升级，不是资源。
- **`/api/host/reveals`** 在宿主机上产生副作用，而宿主机没有
  表示形式，因此名词就是请求本身。
- **`DELETE /api/server`** 表示“停止此进程”；没有可删除的表示，
  但 `DELETE` 比 `POST /shutdown` 更接近事实。
- **`POST /api/tasks/{id}/resolutions` 和 `/retries`** 创建任务的子资源
  而非原地修改任务，因为两者都产生新东西（一个决定、一个后续任务），
  而不是字段变更。
- **`PUT /api/fs/content/{path}` 可能返回不同的 `Location`**，当
  `keep-both` 重命名了文件或服务端必须清洗名称时。响应体
  是权威来源。
- **`/ie/*` 是第二个仅 HTML 的界面**，供旧浏览器（IE8 等）使用：
  `GET /ie`（重定向到第一个位置）、`GET|POST /ie/login`、
  `POST /ie/logout`、`GET /ie/browse?path=&page=`、`GET /ie/view?path=`、
  `GET /ie/download?path=`、`POST /ie/upload?path=`、`POST /ie/mkdir?path=`、
  `GET|POST /ie/rename?path=`、`GET|POST /ie/delete?path=`。它渲染
  HTML 而非 JSON，因此只能使用 GET 和 POST 表单，并使用
  相同的会话 Cookie 认证；登出表单在 `csrf` 字段中携带会话值，
  而不是 `X-File-Lite-CSRF` 头。它复用与应用相同的内部实现（`authenticate`、
  `readDirEntries`、`serveFileContent`、`createDirectory`、`renameEntry`、
  `fileops.RemoveEntry`）和相同的收藏键
  （`file_lite_stared_path`），但有意不遵循上述资源/动词规则——
  它是表单驱动的 UI，不是 API。
  在 `GET /ie`、`GET /ie/login` 和根路径 `GET /` 上，有效的 `?ticket=` 由服务端消费
  （因此启动时打印的登录 URL 无需 JavaScript 即可工作；User-Agent 包含
  `MSIE` 或 `Trident/` 的根路径请求会转送到 `/ie` 而不是 SPA）。
  应用外壳也会自行回退：缺少 SPA 所需特性的浏览器，
  或加载失败的页面，会得到一个指向 `/ie` 的链接——查询字符串保持完整，
  因此 `?ticket=` 得以保留——而不是被重定向；关闭 JavaScript 时
  `<noscript>` 也提供相同链接。
  票据登录总是签发持久 Cookie，因为票据存在的目的就是让另一台设备登录。
  `POST /ie/login` 携带 `mode` 字段（`password` 或 `ticket`），因此
  一个表单服务两种模式，且单选组是权威：没有 `mode` 时，
  由已填写的字段决定。一小段内联脚本隐藏未选中的字段
  （IE8 不支持 `:checked`，因此没有用 CSS 实现）；关闭 JavaScript 时
  两个字段都保持可见，仅由单选按钮决定。
  `POST /ie/upload?path=` 接收一个 `files` 字段：输入框带有 `multiple`，
  旧浏览器会直接忽略它，因此同一表单可以一次上传多个文件
  或逐个上传。各部分从 `multipart.Reader` 读取并直接流入 `PublishFile`
  （无临时副本），目标目录来自查询参数而非字段，这样
  读取字段不会物化上传内容，且 `csrf` 字段必须在任何文件部分
  之前到达——文件在前会被拒绝而不是猜测。响应是 302 回到
  该目录并附带一行 `notice`；已存在的文件会被跳过，除非
  给出 `?onConflict=overwrite` 或 `keep-both`，非合法 UTF-8 的文件名
  会先按 GBK 解码，因为 IE 以系统代码页发送文件名。
  `POST /ie/mkdir`、`/ie/rename` 和 `/ie/delete` 都接收 `csrf` 字段，并以
  相同类型的 302 + `notice` 响应。重命名和删除在 `GET` 时渲染确认页
  （列表中的逐行链接是 GET，因此跟随链接绝不会销毁任何东西），
  且删除会拒绝位置根——驱动器、挂载点或语法根。重命名和删除
  规则就是 JSON API 已使用的规则；删除本身是 `fileops.RemoveEntry`，
  即任务队列调用的同一实现，因此符号链接或硬链接
  会被移除而不会跟随。
  这些端点以及 `/ie/upload` 都携带调用方所在的 `page`（链接
  和表单动作渲染时带上它），并重定向回该页；不再存在的
  `page` 会 302 到最后一个存在的页并保留 `notice`，
  而不是空列表。
  `GET /ie/view` 内联提供文件（不带附件头的 `serveFileContent`），
  `GET /ie/download` 作为附件提供；目录由 `downloadMulti` 打包为
  `<name>.zip`，与 `GET /api/fs/downloads` 使用的实现相同。
  行的文件名链接到查看器并带 `target="_blank"`，因此点击会在新窗口中
  打开文件而不是保存，且每一行——包括文件夹——在操作列中
  都有自己的下载链接。
  只有当父级仍可解析时列表才渲染“上一级”——这与请求本身
  会经过的检查相同——因此导航可以爬到允许的根，但绝不会
  被提供超出它的步骤，且列出的位置（驱动器或挂载点）不是
  向上途中的停靠点。侧栏通过按位置比较路径（`fileops.SamePath`）
  而非按字符串来标记当前位置，因为收藏存储时带尾随斜杠，
  而规范浏览路径没有。

## 16. 变更策略

添加、修改或删除端点时，必须在同一提交中完成以下全部内容：

1. 处理函数及其路由注册（位于 `backend-go/routes`）。
2. 本文档中的路由表和端点参考。
3. 客户端封装（位于 `frontend/src/api`），以及结构共享时的类型
   （位于 `frontend/src/types/server.ts`）。
4. 处理函数旁针对状态码和错误 `code` 的 Go 测试。
5. 用户可感知变更时，在 `CHANGELOG.md` 中添加条目。

由于两部分始终一起发布，“为旧路由保留一个发布版本”绝不是
答案：同时修改两端并删除已移除的内容。
