#!/bin/bash
# Install the verified binary before atomically updating the matching website pointer.
set -eo pipefail
source "${XINGHAN_ROOT:-$HOME/dev/xinghan-editor}/tools/scripts/deploy/_common.sh"
SSH_OPTS+=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o LogLevel=ERROR)
platform=$1 version=$2 file=$3 checksum=$4
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $checksum =~ ^[a-f0-9]{64}$ ]]
case "$platform" in
  mac) name=Bohu-mac-$version-arm64.dmg ;;
  windows) name=Bohu-win-$version-x64.exe ;;
  *) exit 1 ;;
esac
[[ $(basename "$file") == "$name" ]]
root=/srv/canvas-replay
rssh "set -e; cd $root; mkdir -p packages
if ! test -f packages/$name; then
  tmp=\$(mktemp packages/.incoming.XXXXXXXX)
  trap 'rm -f \"\$tmp\"' EXIT
  cat > \"\$tmp\"
  echo \"$checksum  \$tmp\" | sha256sum -c -
  chmod 644 \"\$tmp\"
  ln \"\$tmp\" packages/$name
fi
echo '$checksum  packages/$name' | sha256sum -c -" < "$file"
if [[ ${5:-} == --stage-only ]]; then exit 0; fi
rssh "set -e; cd $root/current; test -f download/index.html
mkdir -p files
if ! test files/$name -ef $root/packages/$name; then ln $root/packages/$name files/$name; fi
python3 -c '
import json, os, sys, tempfile, fcntl
data = sys.stdin.read()
item = json.loads(data)
if item[\"version\"] != \"$version\" or item[\"sha256\"] != \"$checksum\" or item[\"size\"] != os.stat(\"files/$name\").st_size: raise ValueError()
target = \"$platform-release.json\"
lock = open(\"$root/.publish.lock\", \"a\")
fcntl.flock(lock, fcntl.LOCK_EX)
if os.path.exists(target):
    previous = json.load(open(target))
    parse = lambda obj: tuple(map(int, obj[\"version\"].split(\".\")))
    if parse(previous) > parse(item): raise ValueError(\"Cannot roll back\")
with tempfile.NamedTemporaryFile(dir=\".\", delete=False, mode=\"w\") as f:
    f.write(data)
os.chmod(f.name, 0o644)
os.replace(f.name, target)
'"
