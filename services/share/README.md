# 作品分享服务

把客户端里做好的网页、视频、图片发布成链接，别人用浏览器就能打开。Go + SQLite，对外地址是 `https://share.shinghan.com/artifact/<作品编号>/`。最早的链接没有 `artifact/`，会自动跳转。

## 怎么工作

1. 客户端带唐伯虎设备令牌，把文件清单（路径、大小、SHA-256）发给 `POST /_/v1/uploads`。服务核对容量，只要求上传没有的文件。
2. 客户端按返回的地址上传。接七牛时**直接传到七牛**，用的是只能写一个指定文件、大小固定、不能覆盖的一次性凭证，不经过本服务器。没有配置七牛时传到本服务，存在本机磁盘，用于开发和测试。
3. `POST /_/v1/uploads/{id}/finish` 核对文件都到齐后一次切换，访客不会看到一半新一半旧。更新时带上作品编号，链接不变。

| 接口（`Authorization: Bearer bd_…`） | 作用 |
| --- | --- |
| `GET /_/v1/works` | 自己的作品、已用容量和上限 |
| `POST /_/v1/uploads` | 开始发布；`work` 填作品编号就是更新 |
| `POST /_/v1/uploads/{id}/finish`、`DELETE /_/v1/uploads/{id}` | 完成、放弃。没完成的 3 小时后自动清掉 |
| `DELETE /_/v1/works/{id}` | 删除作品，释放容量 |

令牌属于谁，由官网后端的 `/device/me` 回答，记住 3 分钟。

## 隔离

作品里的网页会运行作者写的任意脚本，所以：

- 只能放在单独的域名，不能和官网同源；
- 每个网页都带 `Content-Security-Policy: sandbox`（没有 `allow-same-origin`），浏览器把它当成没有来源的页面：读不到 `shinghan.com` 的 cookie，也碰不到其他作品。代价是页面不能长期保存数据，[page.js](page.js) 提供一个关掉就忘的 `localStorage`，免得页面报错；
- 上传时声明的文件类型不算数，完成时按扩展名核对，不一致就改过来，防止把网页伪装成图片。

网页常按「放在网站根目录」来构建，用 `/assets/app.js` 这样的绝对路径。发送 HTML、CSS、JS 时，恰好指向作品里某个文件的绝对路径会改写到作品自己的地址下。用浏览器地址做路由的单页应用不支持，请改用 hash 路由。

网页、样式和脚本由本服务发送，图片、音视频和 PDF 跳转到七牛的限时链接（3 到 4 小时有效）。停用或删除作品后作品页立即打不开，但已经拿到限时链接的人，在它过期前（加上最多 1 小时的缓存）还能看到那个文件。

## 管理

平时用官网后台 `https://www.shinghan.com/canvas/admin/` 的「作品分享」：看每人用量、作品和举报，停用作品或用户，调整容量。官网后端用 `ADMIN_TOKEN` 访问 `/_/admin/`，nginx 对外拦掉这个路径。

也可以在服务器上运行命令，立即生效：

```sh
bohu-share users                    # 每个用户的作品数、已用容量
bohu-share list [用户编号]
bohu-share reports                  # 访客的举报
bohu-share disable <作品编号> 原因   # enable 恢复
bohu-share block <用户编号> 原因     # 停用此人的全部作品并禁止发布，unblock 恢复
bohu-share limit <用户编号> 5120     # 单独设置容量（MB），填「默认」改回
```

七牛的下载流量在七牛控制台看，本服务只统计存储占用。

## 配置

环境变量，线上写在 `/etc/bohu-share/share.env`：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `ADDR` | `127.0.0.1:8791` | 只监听本机，由 nginx 转发 |
| `DATA_DIR` | `data` | 数据库；没有配置七牛时也放文件 |
| `PUBLIC_URL` | `http://127.0.0.1:8791` | 对外地址 |
| `SITE_URL` | `http://127.0.0.1:8781/canvas/api` | 官网后端 |
| `LIMIT_MB`、`FILE_MB` | `1024`、`500` | 每人容量、单文件上限 |
| `ADMIN_TOKEN` | 空 | 官网后端的令牌，至少 32 个字符，两边相同；不填就没有后台接口 |
| `QINIU_ACCESS_KEY`、`QINIU_SECRET_KEY`、`QINIU_BUCKET`、`QINIU_DOWNLOAD_URL` | 空 | 一起填或都不填。空间设为私有，下载地址是绑定在空间上的 CDN 域名 |
| `QINIU_UP_URL`、`QINIU_RS_URL` | 华东 | 空间所在地区的上传和管理地址 |

七牛空间选私有，CDN 域名的缓存时间设为 1 小时、保留所有参数。线上按用户的决定关闭了「回源鉴权」，所以缓存过的文件在链接过期后最多还能打开 1 小时；没有签名的地址始终打不开。

文件域名用七牛代申请的免费证书，每张只有 30 天（第一张到 2027-01-30），**七牛不会自动续签**。TLS 版本要自己勾上 1.2 和 1.3：曾经只开了 1.0，浏览器全都打不开。到期前在「CDN → 域名管理 → share-files.shinghan.com → HTTPS 配置」重新申请，否则作品里的图片和视频打不开。申请时回源鉴权必须是关闭的。

七牛的文件域名要允许跨域（`Access-Control-Allow-Origin: *`），否则网页里用脚本读取的图片和模型会加载失败。

## 第一次部署

```sh
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o share .
```

1. 解析 `share.shinghan.com` 到公网服务器，申请证书（这个域名不是宝塔里的站点，宝塔不会自动续签，服务器上由 `renew-share-cert.timer` 每天检查），nginx 配置用 [deploy/nginx.conf](deploy/nginx.conf)。
2. 建用户 `bohu-share` 和目录 `/opt/bohu-share`、`/etc/bohu-share`、`/var/lib/bohu-share`（属于 bohu-share，0700）。
3. `/etc/bohu-share/share.env` 写入 `DATA_DIR=/var/lib/bohu-share` 和 `PUBLIC_URL=https://share.shinghan.com`，权限 `root:bohu-share 640`。
4. 有七牛权限的人自己运行 `bash services/share/deploy/set-keys.sh <空间名> <文件域名>` 写入密钥。
5. 在服务器上生成后台令牌，写进 `share.env` 的 `ADMIN_TOKEN`，同时存成官网后端能读的文件，用 `SHARE_ADMIN_TOKEN_FILE` 指给 `bohu-site`。
6. 安装 [deploy/bohu-share.service](deploy/bohu-share.service) 并启动，访问 `/_/healthz` 检查。
7. 放一个 `/usr/local/bin/bohu-share`，带上配置并切换用户运行管理命令：

```sh
#!/bin/sh
exec systemd-run --quiet --pipe --wait --collect -p User=bohu-share -p EnvironmentFile=/etc/bohu-share/share.env /opt/bohu-share/share "$@"
```

## 本机测试

```sh
go test -race ./...                 # macOS 加 -ldflags=-linkmode=external
```

启动官网后端和本服务后，用 `CANVAS_SHARE_URL=http://127.0.0.1:8791 CANVAS_ACCOUNT_URL=http://127.0.0.1:8781/canvas/api` 和单独的 `--user-data-dir` 启动客户端。
