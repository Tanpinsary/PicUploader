# Worker HTTP API

除公开读取外，每次请求均需携带 `Authorization: Bearer <UPLOAD_TOKEN>`。Worker 对令牌的固定长度 SHA-256 摘要做恒定时间比较。客户端只持有上传令牌，无需配置任何 R2 访问密钥。持有令牌的人也有删除权限。

| 方法与路径 | 输入与结果 |
| --- | --- |
| `PUT /api/upload` 或 `POST /api/upload` | 请求体为图片原始字节，须提供 `Content-Type`。成功返回 `ok, key, url, markdown, typst, size, contentType` |
| `GET /api/list?prefix=blog/&limit=100&cursor=…` | 返回 `{ok, objects, cursor}`。默认每页扫描 100 个对象，范围 1–1000。继续传回 cursor，直到为 null；混合内容的桶可能出现空页 |
| `DELETE /api/delete?key=blog%2Fcover.webp` | 幂等删除，返回 `{ok, key}` |
| `GET /i/blog/cover.webp` | 公开图片字节及 Content-Type、Cache-Control、ETag。支持 If-None-Match 和 304 |

上传体限 **10 MiB**，按实际上传格式接受 PNG、JPEG、WebP、GIF、AVIF、SVG 的图片 MIME。服务端校验声明的 MIME、体积和 key；压缩在本机完成。公开链接知道地址即可读取。若绑定现有桶，桶内已有图片也可按 key 读取。

| 上传头 | 命名方式 |
| --- | --- |
| `X-Key` | 指定完整对象 key，精确保留扩展名，单独使用 |
| `X-Name` | 自定义名称或相对路径，可与 `X-Prefix` 合用。已知图片后缀按实际 MIME 替换，无后缀时自动追加 |
| `X-Prefix` | 指定目录，替代默认年月；单独使用时仍生成唯一名称 |
| `X-Filename` | 自动命名的原始文件名提示，生成路径形如 `2026/12/photo-e6c8c2c1-5352.webp` |

上传头内中文、空格等使用 `encodeURIComponent` 编码一次。查询参数按普通 URL 参数编码。key 最长 1024 个 UTF-8 字节，各段支持 Unicode 字母、组合符、数字、空格、点、下划线和连字符。拒绝空段、段首尾空格、前导斜杠、反斜杠及 `..`。自定义名称碰撞时原子返回 **409** 并保留已有对象。错误体形如 `{"ok":false,"error":"…"}`；401 表示令牌无效，413 表示体积超限，415 表示 MIME 不支持。

图片使用 `public, max-age=31536000, immutable`。删除只移除 R2 对象，已被浏览器或 CDN 缓存的副本可能继续可读。更换内容时请使用新 key。
