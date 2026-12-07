# 本地开发和验收

```sh
npm ci
npm run check
npm test
npx wrangler deploy --dry-run --config worker/wrangler.jsonc
```

测试会启动临时的 `wrangler dev --local`，使用随机令牌、独立 R2 状态和临时 CLI 配置，结束后清理。交互测试需要 `expect`（Debian / Ubuntu 可安装同名包）。macOS 会运行 AppKit 测试，Linux 会运行 Wayland、X11 和无桌面测试；有 cwebp、Typst 时也会验证实际 WebP 输出和 Typst 编译。使用 `PICUPLOAD_TEST_BIN="$(which picupload)" npm test` 可直接验收已安装的 CLI。测试使用私有 AppKit 粘贴板和隔离的命令替身，不会改写当前桌面的剪贴板。

手动联调可在项目根目录运行以下命令生成仅供本地使用的令牌。第一次执行即可，生成的新令牌须与本地 CLI 配置同步。

```sh
(umask 077; set -C; printf 'UPLOAD_TOKEN=%s\n' "$(openssl rand -hex 32)" > worker/.dev.vars)
npm run dev
```

另开一个终端，从 `worker/.dev.vars` 获取令牌，运行 `picupload init` 并填入 `http://127.0.0.1:8787`。如需同时保留生产配置，可在这个终端先运行 `export XDG_CONFIG_HOME="$PWD/.wrangler/cli-config"`。本地开发结束后按 Ctrl-C 停止 Wrangler。修改绑定后运行 `npm run types` 刷新类型。

R2 的条件写入、元数据和分页行为见 [Cloudflare R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)。部署变量与令牌配置见 [Wrangler 配置](https://developers.cloudflare.com/workers/wrangler/configuration/) 和 [Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)。

0.2.0 安装包已在 macOS arm64 和 Debian 13 arm64 上验收。Debian 另外使用 Xvfb + xclip 和 Sway + wl-clipboard 验证了完整流程：读取 PNG 截图、上传到本地 R2、比对下载字节，以及回读剪贴板中的链接。

## 发布 CLI 到 npm

npm 包名为 `@t4np/picupload`，终端命令为 `picupload`。维护者在项目根目录使用拥有该包发布权限的 npm 账号。首次发布使用 `package.json` 中的版本；后续发布先更新版本号及锁文件。

```sh
npm ci
npm whoami       # 首次使用这台机器时运行 npm login
npm publish --dry-run
npm publish
```

发布前会自动执行类型检查、测试和 CLI 编译。核对预检列出的包名、版本与文件，再正式发布。npm 要求双重验证时，在 npm 官方提示中完成。发布完成后可以用以下命令核对线上版本及用户入口：

```sh
npm view @t4np/picupload version
npm exec --yes --package=@t4np/picupload@latest -- picupload --help
```

开发时可用 `npm run install:cli` 将源码入口链接到 `~/.local/bin/picupload`。如果该路径在 PATH 中优先于 npm 的全局目录，`which -a picupload` 会同时列出两个入口。
