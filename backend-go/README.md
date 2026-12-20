# file-lite-go

## 简介

基于 Echo 构建的轻量级 Web 文件管理服务；它是 File Lite 唯一的后端，将构建好的前端嵌入到单个静态二进制文件中。

## 构建

- 安装 [Go 1.20+](https://go.dev/dl/).
- 在 `backend-go/` 下执行 `bun run build`，会先构建[前端](../frontend/package.json)（产出 `backend-go/frontend/` 并打包出 `backend-go/frontend-assets.tar.gz`，Go 构建时以 gzip 压缩形式嵌入），然后构建当前平台的二进制文件及发布压缩包。

```shell
# Go 代理
# 启用 Go Modules
go env -w GO111MODULE=on

# 配置 GOPROXY 环境变量，选择以下其一

# 1. 七牛 CDN
go env -w  GOPROXY=https://goproxy.cn,direct

# 2. 阿里云
go env -w GOPROXY=https://mirrors.aliyun.com/goproxy/,direct

# 3. 官方源
go env -w  GOPROXY=https://goproxy.io,direct

# 验证：
go env | grep GOPROXY
#GOPROXY="https://goproxy.cn"
```

```bash
go mod download
go build -o file-lite-go.exe ./
# 运行
./file-lite-go.exe
```

## 开发与构建脚本

使用 Bun 运行 `backend-go/package.json` 中的脚本。

```shell
bun i

# 生成 Windows 图标资源
bun run icon

# 用 air 启动热重载开发环境
bun run dev

# 构建当前平台：前端 + Go 二进制（不含发布压缩包）
bun run build

# 构建所有发布目标（不含发布压缩包）
bun run build:all

# 直接调用脚本以包含发布压缩包
bun run scripts/build.ts --current
```

`bun run build` 构建当前平台，`bun run build:all` 构建所有发布目标；两者都向脚本传入 `--skip-pack`，因此只产出二进制文件——需要发布压缩包时请直接运行 `bun run scripts/build.ts --current`（或 `--all`）。该脚本本身要求指定目标——`--current` 或 `--all`——无参数运行 `bun run scripts/build.ts` 会打印帮助信息。脚本会自动识别当前平台（无需 `GOOS`/`GOARCH`），并将 `file-lite-<os>_<arch>-v<version>.zip` 写到仓库根目录，压缩包根目录下是二进制文件（`file-lite-go` / `file-lite-go.exe`）。如果 `frontend/src/enum/version.ts` 与 `backend-go/config/config.go` 中的版本不一致，脚本会提前失败。传入 `--skip-frontend` 可复用已有的 `backend-go/frontend-assets.tar.gz`（发布工作流即如此）。传入 `--upx` 可在打包前用 `upx --best` 压缩每个二进制文件。macOS 与 Windows ARM64 目标不做打包：当前 UPX 产出的二进制无法在 macOS 13 或更高版本上运行，且不支持 win64/arm64。发布工作流会安装 UPX 5.2.1 并传入该参数。运行时，除非二进制同目录下存在 `frontend/` 文件夹（此时该文件夹优先），否则使用内置 UI。

## 用 air 的热重载开发环境

```shell
# 然后执行安装
go install github.com/air-verse/air@latest

# fish_add_path ~/go/bin

# 启动
air
```

## API

基础路径：`http(s)://<host>:<port>/api`。

- `GET /`：返回名称、版本和时间戳
- `GET /files/auth`：认证探测
- `GET /files/drives`：驱动器列表
- `GET /files/list?path=`：目录列表
- `POST /files/create-dir`：创建目录
- `POST /files/rename`：重命名
- `POST /files/copy-paste`：复制/移动
- `POST /files/delete`：删除
- `POST /files/open-in-host-explorer`：在宿主系统的文件资源管理器中打开并选中
- `GET /files/stream?path=`：文件内联预览
- `GET /files/download?path=` 或 `paths[]=`：下载或打包归档
- `POST /files/upload-file`：`form-data` 字段 `file`
- `POST /update`：`form-data` 字段 `file`；替换正在运行的后端二进制并重启（供“开发”菜单使用）

认证：`Authorization: <token>` 请求头，或按协议区分的
`file_lite_auth_token_http` / `file_lite_auth_token_https` Cookie

## 格式化

使用 `gofmt` 格式化代码。

```
gofmt -w .\
```

# 图标生成

- 安装 rsrc 工具：`go install github.com/akavel/rsrc@latest`
- 在 backend-go 下运行 `bun run icon` 生成 `icon.ico` 与 `rsrc_windows_*.syso` 文件。
- 目标为 Windows 时，`go build` 会自动选用对应的 `.syso`。
