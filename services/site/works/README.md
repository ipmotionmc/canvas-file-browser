# 作品分享

把客户端里做好的网页、视频、图片发布成链接，别人用浏览器就能打开。它是官网后端的一部分，数据在单独的 `works.sqlite`；打不开时只有分享停用，登录和扣费照常。对外地址是 `https://share.shinghan.com/artifact/<作品编号>/`。最早的链接没有 `artifact/`，会自动跳转。

## 怎么工作

1. 客户端带唐伯虎设备令牌，把文件清单（路径、大小、SHA-256）发给 `POST /_/v1/uploads`。后端核对空间，只要求上传没有的文件。
2. 客户端按返回的地址上传。接七牛时**直接传到七牛**，用的是只能写一个指定文件、大小固定、不能覆盖的一次性凭证，不经过我们的服务器。没有配置七牛时传给后端，存在本机磁盘，用于开发和测试。
3. `POST /_/v1/uploads/{id}/finish` 核对文件都到齐后一次切换，访客不会看到一半新一半旧。更新时带上作品编号，链接不变。

| 接口（`Authorization: Bearer bd_…`） | 作用 |
| --- | --- |
| `GET /_/v1/works` | 自己的作品、已用容量和上限 |
| `POST /_/v1/uploads` | 开始发布；`work` 填作品编号就是更新 |
| `POST /_/v1/uploads/{id}/finish`、`DELETE /_/v1/uploads/{id}` | 完成、放弃。没完成的 3 小时后自动清掉 |
| `DELETE /_/v1/works/{id}` | 删除作品，释放容量 |

## 隔离

作品里的网页会运行作者写的任意脚本，所以：

- 只能放在单独的域名，不能和官网同源。后端为它单开一个端口，官网接口的端口从不提供作品内容；
- 每个网页都带 `Content-Security-Policy: sandbox`（没有 `allow-same-origin`），浏览器把它当成没有来源的页面：读不到 `shinghan.com` 的 cookie，也碰不到其他作品。代价是页面不能长期保存数据，[page.js](page.js) 提供一个关掉就忘的 `localStorage`，免得页面报错；
- 上传时声明的文件类型不算数，完成时按扩展名核对，不一致就改过来，防止把网页伪装成图片。

网页常按「放在网站根目录」来构建，用 `/assets/app.js` 这样的绝对路径。发送 HTML、CSS、JS 时，恰好指向作品里某个文件的绝对路径会改写到作品自己的地址下。用浏览器地址做路由的单页应用不支持，请改用 hash 路由。

网页、样式和脚本由后端发送，图片、音视频和 PDF 跳转到七牛的限时链接（3 到 4 小时有效）。停用或删除作品后作品页立即打不开，但已经拿到限时链接的人，在它过期前（加上最多 1 小时的缓存）还能看到那个文件。

## 云盘空间

上限由额度中心定：应用「唐伯虎官网」给每个用户自带一份（控制台「应用 → 编辑 → 每个用户自带的云盘空间」），再加上用「云盘空间」发放的。官网后端在发布前查上限，占用变化后把字节数报回去。额度中心没有回应时，按上次知道的上限判断，不影响发布；占用每 10 分钟补报一次。

空间不会用掉，删除作品就退回来。上限降到占用以下时，已有作品照常打开，只是不能再发布新的。

## 管理

官网后台 `https://www.shinghan.com/canvas/admin/` 的「作品分享」：看每人用量、作品和举报，停用作品或用户。也可以在服务器上用服务的用户运行命令，立即生效：

```sh
runuser -u bohu-site -- env DATA_DIR=/var/lib/bohu-site SHARE_URL=https://share.shinghan.com /opt/bohu-site/bohu-site works list
#   works list [用户编号]、works users、works reports
#   works disable <作品编号> 原因、works enable <作品编号>
#   works block <用户编号> 原因、works unblock <用户编号>
```

七牛的下载流量在七牛控制台看，这里只统计占用。

## 配置

官网后端的环境变量，线上写在 `/etc/bohu-site/share.env`：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `SHARE_ADDR` | 空 | 作品页的监听地址，线上是 `127.0.0.1:8791`。**和官网接口是两个端口**，由 nginx 分给两个域名。不填就不开启分享 |
| `SHARE_URL` | `http://127.0.0.1:8791` | 对外地址 |
| `SHARE_FILE_MB` | `500` | 单文件上限 |
| `QINIU_ACCESS_KEY`、`QINIU_SECRET_KEY`、`QINIU_BUCKET`、`QINIU_DOWNLOAD_URL` | 空 | 一起填或都不填。都不填时文件存在 `DATA_DIR/works`，用于开发和测试 |
| `QINIU_UP_URL`、`QINIU_RS_URL` | 华东 | 空间所在地区的上传和管理地址 |

密钥由有权限的人自己运行 `bash services/site/works/set-keys.sh <空间名> <文件域名>` 写入。

七牛空间选私有，CDN 域名的缓存时间设为 1 小时、保留所有参数。线上按用户的决定关闭了「回源鉴权」，所以缓存过的文件在链接过期后最多还能打开 1 小时；没有签名的地址始终打不开。文件域名要允许跨域（`Access-Control-Allow-Origin: *`），否则网页里用脚本读取的图片和模型会加载失败。

文件域名用七牛代申请的免费证书，每张只有 30 天（第一张到 2027-01-30），**七牛不会自动续签**。TLS 版本要自己勾上 1.2 和 1.3：曾经只开了 1.0，浏览器全都打不开。到期前在「CDN → 域名管理 → share-files.shinghan.com → HTTPS 配置」重新申请，否则作品打不开。申请时回源鉴权必须是关闭的。

`share.shinghan.com` 的 nginx 配置是 [nginx.conf](nginx.conf)。它不是宝塔里的站点，证书由服务器上的 `renew-share-cert.timer` 每天检查和续签。

## 本机测试

```sh
cd services/site && go test -race ./...    # macOS 加 -ldflags=-linkmode=external
```

启动官网后端时加 `SHARE_ADDR=127.0.0.1:8791`，再用 `CANVAS_SHARE_URL=http://127.0.0.1:8791 CANVAS_ACCOUNT_URL=http://127.0.0.1:8781/canvas/api` 和单独的 `--user-data-dir` 启动客户端。
