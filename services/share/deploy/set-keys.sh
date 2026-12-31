#!/bin/bash
# 由有权限的人自己运行：输入七牛的密钥，直接写到服务器，不经过聊天、命令历史和本机文件。
# 用法：bash services/share/deploy/set-keys.sh <空间名> <文件域名，如 https://files.example.com> [地区，默认 z0（华东）]
set -euo pipefail
bucket=${1:?空间名} download=${2:?文件域名} region=${3:-z0}
[[ $bucket =~ ^[a-z0-9-]+$ && $download =~ ^https://[a-z0-9.-]+$ && $region =~ ^[a-z0-9-]+$ ]] || { echo "参数格式不正确" >&2; exit 1; }
source "$(dirname "${BASH_SOURCE[0]}")/../../../scripts/release/remote.sh"
read -rsp "七牛 AccessKey：" access; echo
read -rsp "七牛 SecretKey：" secret; echo
[[ $access =~ ^[A-Za-z0-9_-]{20,}$ && $secret =~ ^[A-Za-z0-9_-]{20,}$ ]] || { echo "密钥格式不正确" >&2; exit 1; }
rssh 'set -e
umask 077
file=/etc/bohu-share/share.env
test -f "$file" && cp -p "$file" "$file.bak-$(date +%Y%m%d%H%M%S)"
tmp=$(mktemp /etc/bohu-share/.env.XXXXXX)
{ grep -v "^QINIU_" "$file" 2>/dev/null || true; cat; } > "$tmp"
chown root:bohu-share "$tmp"; chmod 640 "$tmp"; mv "$tmp" "$file"
systemctl try-restart bohu-share' <<END
QINIU_ACCESS_KEY=$access
QINIU_SECRET_KEY=$secret
QINIU_BUCKET=$bucket
QINIU_UP_URL=https://up-$region.qiniup.com
QINIU_RS_URL=https://rs-$region.qiniuapi.com
QINIU_DOWNLOAD_URL=$download
END
echo "已写入服务器"
