# 7-Zip 压缩与解压

压缩与解压由服务端通过系统中的 `7z` 可执行文件完成。不使用 Go 归档库，也不经过 shell：每个参数都作为独立的 `exec` 参数传入。该可执行文件的探测方式与 ffmpeg 相同。缺失时，`GET /api/session` 会报告 `capabilities.archive: false`，文件菜单中不会显示 **7-Zip**。

## 探测

- 查找成功的结果会缓存到进程退出。未命中的结果缓存 60 秒，因此安装 7-Zip 后无需重启。
- Linux 和 macOS：在 `PATH` 中查找 `7z`。
- Windows：先在 `PATH` 中查找 `7z.exe`，再查找 `ProgramFiles\7-Zip\7z.exe`、`ProgramFiles(x86)\7-Zip\7z.exe`，以及两个字面的 `C:\Program Files` 路径。没有配置项。
- 探测会运行 `7z i`。解压扩展名来自它产出的列表，因此像 `.xlsx` 这样的 zip 容器也会包含在内。压缩格式取自固定目录中可创建的类型（zip、7z、tar、gzip、bzip2、xz、wim），且必须是当前构建实际标记为 `C` 的格式。
- 在 Windows 上，子进程使用 `CREATE_NO_WINDOW` 启动，与 ffmpeg 相同，这样没有控制台的服务不会闪出窗口。

`capabilities.archiveExtractExtensions` 和 `capabilities.archiveCompressFormats` 来自该探测。压缩任务负载携带 `format`，它会被转换为 `-t`。

## 命令

压缩，输出到目标目录中的临时 zip：

```text
7z a -t<format> -bsp2 -bb3 -y -sccUTF-8 -scsUTF-8 -spd [-mem=AES256|-mhe=on] [-p<password>] <temp> @<listfile>
```

工作目录是所选内容的公共父目录。listfile 中保存相对于该目录的路径，因此选中的文件夹会以自身名称存储。构建列表时会省略保留的 `.fl-part-*` 名称。`-spd` 防止包含 `*` 或 `?` 的名称被展开；它同时禁用排除通配符，这就是为什么临时名称在 Go 中过滤，而不是使用 `-x`。

`-p` 和 `-o` 各自是一个参数（`-psecret`、`-o/dest`）。单独的 `-p` 参数表示空密码。

ZIP 密码会选择 WinZip AES-256（`-mem=AES256`）。7z 密码还会加密文件名（`-mhe=on`）。其他创建格式不支持密码。无密码时省略该开关。由于 7-Zip 的接收方式，密码对 `ps` 可见。它不会写入日志，也不属于任务快照。重试会复用保存在服务端任务上的密码。

只有在 7-Zip 成功退出后，临时 zip 才会重命名覆盖到目标位置。取消会删除临时文件。

解压到当前文件夹：

```text
7z x -bsp2 -bb3 -y -sccUTF-8 -spd -ao<mode> [-p<password>] -o<dir> -- <archive>
```

`-aoa` 覆盖，`-aos` 跳过已有文件，`-aou` 自动重命名。始终设置 `-y`，使 7-Zip 不会等待交互提示。格式由 7-Zip 检测；解压不传入 `-t`。

解压前，`7z l -slt` 会列出条目。文件夹中已存在的顶层名称会经过与复制相同的冲突对话框。目录合并到目录中不算冲突。无法列出内容的头部加密归档仍会继续解压，由解压退出码报告密码错误。不会预先运行 `7z t`；那会读取归档两次。

密码错误时，7-Zip 仍会创建 0 字节输出（并且 `-aoa` 会截断已存在的文件）。任务会暂存即将覆盖的文件，并在致命退出时删除该次尝试创建的所有内容，再把暂存的文件移回。

## 进度与退出码

`-bsp2` 将进度写入 stderr。在 7-Zip 25.01 中，该输出流不是按行组织的：百分比通过退格（`\x08`）原地重写。读取器会处理退格并取最后一个 `NNN%`。在收到百分比之前，任务进度为 `indeterminate`，任务行显示流动的浅色条而不是 `0%`。成功与否仍由退出码决定。

| 代码 | 含义 |
| --- | --- |
| 0 | 成功 |
| 1 | 警告。保留输出，任务为部分成功，消息为 stderr 的第一行 |
| 2 | 致命。输出中的 `Wrong password` 表示密码错误；其他情况为失败（归档损坏、磁盘错误等） |
| 7 | 命令被拒绝 |
| 8 | 内存不足 |
| 255 | 7-Zip 自行停止 |

如果任务上下文被取消，无论退出码是什么，结果都是已取消。stderr 由单独的 goroutine 读取，因此管道写满不会阻塞 7-Zip。

## 菜单

选中项的上下文菜单在 Download 和 Cut 之间有一个 **7-Zip** 项。**Compress...** 和 **Extract...** 是它的子项。除非所有选中文件的扩展名都在 `archiveExtractExtensions` 中，否则 Extract 被禁用。

压缩时，单个文件建议使用 `name`（`winmine.exe` 变为 `winmine`，确认时会加上格式扩展名）；多个文件则建议使用 `folder-YYYYMMDDHHmm`，取自当前文件夹名。名称输入框会获得焦点并全选，且不显示扩展名。**Compress separately** 为每个选中项写入一个归档，并在每个主文件名前加上可选前缀（`pre-` + `notes.txt` 变为 `pre-notes.zip`）。对话框还会选择归档类型。每个独立项都是一个单独的压缩任务。

解压时询问使用当前文件夹还是以归档命名的子文件夹（`./filename`）。多个归档各自使用自己的文件夹并共享一个密码。打开没有关联应用的受支持文件时也会走同样流程，而不是弹出通用的不支持文件对话框。

打开加密归档而未提供密码时，7-Zip 会打印版权横幅，然后输出 `Enter password`。任务会报告 **Password required** 而不是该横幅。密码错误仍报告 **Wrong password**。
