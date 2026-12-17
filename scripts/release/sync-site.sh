#!/bin/bash
set -eo pipefail
# Same SSH profile as the curated site. Keep all credentials outside this checkout.
source "${XINGHAN_ROOT:-$HOME/dev/xinghan-editor}/tools/scripts/deploy/_common.sh"
SSH_OPTS+=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o LogLevel=ERROR)
[[ $1 =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
rssh "cd /srv/canvas-replay/current && test -f index.html && python3 -c '
import json, os, sys, tempfile
data = sys.stdin.read()
item = json.loads(data)
if item[\"version\"] != \"$1\": raise ValueError()
target = \"mac-release.json\"
if os.path.exists(target):
    previous = json.load(open(target))
    version = lambda obj: tuple(map(int, obj[\"version\"].split(\".\")))
    if version(previous) > version(item): raise ValueError(\"Cannot roll back\")
with tempfile.NamedTemporaryFile(dir=\".\", delete=False, mode=\"w\") as f:
    f.write(data)
os.chmod(f.name, 0o644)
os.replace(f.name, target)
'"
