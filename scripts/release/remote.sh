# Connection to the website server, sourced by the release scripts.
# CI passes DEPLOY_HOST, DEPLOY_PORT, DEPLOY_USER and DEPLOY_SSH_KEY (a key file only for releases).
# On a release machine they come from xinghan-editor's .env through its _common.sh.
if [[ -n ${DEPLOY_HOST:-} ]]; then
  : "${DEPLOY_PORT:?}" "${DEPLOY_USER:?}" "${DEPLOY_SSH_KEY:?}"
  SSH_OPTS=(-i "$DEPLOY_SSH_KEY" -p "$DEPLOY_PORT" -o ConnectTimeout=10)
  REMOTE="$DEPLOY_USER@$DEPLOY_HOST"
  rssh() { ssh "${SSH_OPTS[@]}" "$REMOTE" "$@"; }
else
  source "${XINGHAN_ROOT:-$HOME/dev/xinghan-editor}/tools/scripts/deploy/_common.sh"
fi
