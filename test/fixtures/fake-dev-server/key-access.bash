# Sourced by the sudo and runuser stand-ins. The tests run as one real user, so the key account's folders
# ($DEV_SERVER_KEY_ROOT) are made unreachable here: « test -r|-w|-x » on them fails for any account other than
# factory-cles, as on a server where the key account's home is closed (mode 700). FAKE_KEYS_OPEN=1 opens them.
keys_closed_to() {
  local user=$1 i
  shift
  local a=("$@")
  # FAKE_TEST_AS_USER_FAILS=1: every « test » run as an account other than the key account fails, whatever it checks.
  if [ -n "${FAKE_TEST_AS_USER_FAILS:-}" ] && [ -n "$user" ] && [ "$user" != factory-cles ] && [[ " ${a[*]} " == *" test "* ]]; then return 0; fi
  # The shared copy of the runner software belongs to root: « test -w » on it fails for any other account, and so on the
  # « bin » and « externals » folders of the runners linked to it (root-owned). FAKE_SHARED_OPEN=1 opens them.
  local p r
  if [ -n "$user" ] && [ "$user" != root ] && [ -z "${FAKE_SHARED_OPEN:-}" ]; then
    for ((i = 0; i + 2 < ${#a[@]}; i++)); do
      [ "${a[i]}" = test ] && [ "${a[i+1]}" = -w ] || continue
      p=${a[i+2]}
      case "$p" in "${DEV_SERVER_SHARED:-/nonexistent}"|"${DEV_SERVER_SHARED:-/nonexistent}"/*) return 0 ;; esac
      for r in "${DEV_SERVER_ROOT:-/nonexistent}" "${DEV_SERVER_KEY_ROOT:-/nonexistent}"; do
        case "$p" in "$r"/*/bin|"$r"/*/bin/*|"$r"/*/externals|"$r"/*/externals/*) return 0 ;; esac
      done
    done
  fi
  # A deploy account's folder (« $DEV_SERVER_DEPLOY_ROOT/<account>/… », issue #868) is closed to every other account, unless
  # FAKE_DEPLOY_OPEN names the account it is open to.
  if [ -n "$user" ] && [ "$user" != root ] && [ -n "${DEV_SERVER_DEPLOY_ROOT:-}" ]; then
    for ((i = 0; i + 2 < ${#a[@]}; i++)); do
      [ "${a[i]}" = test ] || continue
      case "${a[i+1]}" in -r|-w|-x) ;; *) continue ;; esac
      case "${a[i+2]}" in
        "$DEV_SERVER_DEPLOY_ROOT"/*)
          p=${a[i+2]#"$DEV_SERVER_DEPLOY_ROOT"/}
          [ "${p%%/*}" = "$user" ] || [ "${FAKE_DEPLOY_OPEN:-}" = "$user" ] || return 0 ;;
      esac
    done
  fi
  [ -n "$user" ] && [ "$user" != factory-cles ] && [ -z "${FAKE_KEYS_OPEN:-}" ] && [ -n "${DEV_SERVER_KEY_ROOT:-}" ] || return 1
  for ((i = 0; i + 2 < ${#a[@]}; i++)); do
    [ "${a[i]}" = test ] || continue
    case "${a[i+1]}" in -r|-w|-x) ;; *) continue ;; esac
    case "${a[i+2]}" in "$DEV_SERVER_KEY_ROOT"|"$DEV_SERVER_KEY_ROOT"/*) return 0 ;; esac
  done
  return 1
}

# Logs « token-held-by ACCOUNT » when a command starts as an account other than root with the runner's registration
# key in its environment: any program of that account could read it there.
note_token_holder() {
  if [ -n "${ACTIONS_RUNNER_INPUT_TOKEN:-}" ] && [ "${FAKE_AS:-root}" != root ]; then echo "token-held-by $FAKE_AS" >> "$FAKE/log"; fi
}
