#!/bin/bash
set -eo pipefail
source "${XINGHAN_ROOT:-$HOME/dev/xinghan-editor}/tools/scripts/deploy/_common.sh"
SSH_OPTS+=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o LogLevel=ERROR)
rssh 'cd /srv/canvas-replay/admin && /usr/bin/python3 download-stats.py'
