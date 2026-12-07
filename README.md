# PicUploader

复制一张截图，运行 `picupload -m`，再粘贴到文章里，就能得到指向自己 R2 图床的 Markdown 图片。也可以上传文件或整个目录。

PicUploader 由一个支持 macOS 和 Linux 的命令行工具和一个 Cloudflare Worker 组成。CLI 在本机压缩并上传，命令结束即退出。Worker 通过原生绑定读写你的 R2 桶。默认使用 Worker 图片外链，自定义域名可选。

## 已有图床，连接这台电脑

连接时使用部署者提供的两个值：Wrangler 打印的 Worker 根地址（例如 `https://picuploader.example.workers.dev`），以及部署时设置的上传令牌 `UPLOAD_TOKEN`。CLI 需要 macOS 或 Linux、Node.js 24.12 或更高版本，以及 npm。

从 npm 全局安装 CLI，再连接图床：

```sh
npm install -g @t4np/picupload
picupload init
```

按提示输入地址和令牌，桌面用户可复制截图后运行 `picupload -m`；SSH 或无桌面环境可运行 `picupload ./photo.jpg -m`。命令会打印 Markdown，并在桌面剪贴板可用时自动复制。可用 `picupload config` 查看当前连接。配置保存在 `~/.config/picupload/config.json`，权限为 `0600`。

## 第一次自托管

准备一个已启用 Workers 和 R2 的 Cloudflare 账户。在 Cloudflare 控制台的 **R2 → 你的桶** 查看桶名。如果已绑定图片域名，可在桶的 **设置 → 自定义域** 查看已启用的域名。Worker 通过 R2 原生绑定访问桶，无需创建 S3 密钥。

```sh
git clone https://github.com/Tanpinsary/PicUploader.git
cd PicUploader
npm ci
npx wrangler login        # 已登录可跳过
npm run deploy:first
```

首次部署会依次处理三件事：

1. **选择资源。** 输入桶名、Worker 名称，以及可选的 R2 图片域名。默认 Worker 名为 `picuploader`，首次部署请选择账户中未占用的名称。图片域名直接回车即可使用 Worker 的 `/i/` 外链；若已在 R2 绑定域名，可填写如 `https://img.example.com` 的完整地址。
2. **设置令牌。** 用密码管理器生成并保存一个随机令牌，在 Wrangler 的隐藏提示中输入。首次创建 Worker 时按提示确认。持有该令牌的人可以上传、列举和删除对象。
3. **发布 Worker。** Wrangler 会打印 Worker 地址。回到上面的客户端连接步骤，在 `picupload init` 中使用这个地址和同一令牌。如果采用了 R2 自定义域名，它只用于返回的图片链接。

资源选择保存在 Git 忽略的 `worker/wrangler.production.jsonc`。令牌通过 Wrangler Secret 注入。将已有桶绑定到图床后，桶内已有图片也可以按 key 公开读取。

连接完成后，用一张图片验证上传和外链。在浏览器打开命令输出的网址，即可查看原图或压缩后的 WebP。

```sh
picupload ./photo.png --no-copy
```

| 之后要做什么 | 在仓库根目录运行 |
| --- | --- |
| 更新 Worker 代码 | `npm run deploy` |
| 换桶或图片域名，或同步新版 Wrangler 配置模板 | `npm run configure`，确认配置后运行 `npm run deploy` |
| 只在本地预检部署 | `npm run configure`，然后 `npm run deploy -- --dry-run` |
| 轮换上传令牌 | `npm run secret`，再在各台客户端上运行 `picupload init` |

## 日常使用

| 想做什么 | 命令 |
| --- | --- |
| 上传剪贴板截图，复制纯链接 | `picupload` |
| 上传截图并复制 Markdown | `picupload -m` |
| 上传文件，用指定名称 | `picupload photo.jpg blog/cover` |
| 批量上传到指定目录 | `picupload ./photos travel/2026` |
| 保留原图，只向终端输出 | `picupload photo.png --raw --no-copy` |
| 复制可点击的 Typst 外链 | `picupload photo.png -t` |
| 列出图片或删除指定 key | `picupload ls blog/` · `picupload rm blog/cover.webp` |

支持 PNG、JPEG、WebP、GIF、AVIF 和 SVG，每张上传体最大 **10 MiB**。检测到 `cwebp` 时会将 PNG/JPEG 转为 WebP，`--raw` 可保留原始字节。省略目标名时自动生成唯一 key，同名上传返回 409。批量上传保留相对子目录，并逐行输出成功结果。

### 各平台的剪贴板与压缩

| 环境 | 截图读取与链接复制 | 可选 WebP 压缩 |
| --- | --- | --- |
| macOS | 系统自带的 AppKit、osascript 和 pbcopy | `brew install webp` |
| Linux · Wayland | 安装 `wl-clipboard`，使用 `wl-paste` 和 `wl-copy` | 安装提供 `cwebp` 的软件包 |
| Linux · X11 | 安装 `xclip`，使用桌面的 CLIPBOARD 选区 | 同上 |
| Linux · SSH / 无桌面 | 传入文件或目录，结果打印到标准输出。加 `--no-copy` 可关闭剪贴板提示 | 同上 |

Debian / Ubuntu 可执行 `sudo apt install wl-clipboard webp`（Wayland），或 `sudo apt install xclip webp`（X11）。CLI 根据当前会话选择剪贴板；同时提供 Wayland 和 X11 时优先 Wayland。剪贴板工具或图形会话不可用时，成功上传的链接仍会正常输出。无参数和 `--clipboard` 需要在可访问桌面剪贴板的会话中运行。

可在 macOS「快捷指令」里添加「运行 Shell 脚本」，执行 `picupload --clipboard -m` 并绑定快捷键。脚本的 PATH 需要能找到 `node`、`picupload` 和可选的 `cwebp`。

## 开发与发布

本地联调、测试以及向 npm 发布新版本的步骤见 [开发指南](docs/development.md)。接入其他客户端时，请参阅 [HTTP API](docs/api.md)。

## 许可证

[MIT](LICENSE)
