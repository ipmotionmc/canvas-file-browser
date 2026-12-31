#!/bin/bash
# Install the verified binary before atomically updating the matching website pointer.
set -eo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/remote.sh"
SSH_OPTS+=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o LogLevel=ERROR)
platform=$1 version=$2 file=$3 checksum=$4 cdn=$5
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $checksum =~ ^[a-f0-9]{64}$ ]]
case "$platform" in
  mac) name=Bohu-mac-$version-arm64.dmg ;;
  windows) name=Bohu-win-$version-x64.exe ;;
  *) exit 1 ;;
esac
[[ $(basename "$file") == "$name" && $cdn =~ ^https://[a-zA-Z0-9./-]+/"$name"$ ]]
root=/srv/canvas-replay
# The server keeps a copy, for Windows clients that cannot reach the CDN. It fetches that from the CDN itself: the machine
# that publishes is abroad, and sending it from there took minutes. Either way the copy is only kept with the right checksum.
stage() {
  rssh "set -e; cd $root; mkdir -p packages
if ! test -f packages/$name; then
  tmp=\$(mktemp packages/.incoming.XXXXXXXX)
  trap 'rm -f \"\$tmp\"' EXIT
  $1
  echo \"$checksum  \$tmp\" | sha256sum -c -
  chmod 644 \"\$tmp\"
  ln \"\$tmp\" packages/$name
fi
echo '$checksum  packages/$name' | sha256sum -c -"
}
if ! stage "curl -fsS --connect-timeout 15 --max-time 300 --retry 2 -o \"\$tmp\" '$cdn'" < /dev/null; then
  echo "The server could not fetch $name from the CDN, sending it" >&2
  stage "cat > \"\$tmp\"" < "$file"
fi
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
