#!/usr/bin/env bash
# Prépare le serveur de dev et y ajoute les runners d'un projet privé de la factory, chacun sous son propre compte :
#   - 1 runner pour le code du projet (contrôles, aperçus), sous le compte « factory-runner » (ou le compte isolé déjà
#     en place sur le serveur) ;
#   - 1 runner pour les clés (les petites étapes de la factory, qui tiennent les clés du projet et ne lancent jamais
#     son code), sous le compte « factory-cles », dont le dossier est fermé à tous les autres comptes ;
#   - pour un projet qui a une commande « Déployer », 1 runner de mise en ligne, sous un compte réservé à ce seul
#     projet (« factory-ml-<numéro du projet> »), où il prépare ses clés de mise en ligne : aucun autre compte du
#     serveur ne peut y entrer.
# Les autres runners du projet que cette commande a mis sur ce serveur (un deuxième runner du code ou des clés, un
# ancien runner « léger ») sont retirés : un runner occupé par une tâche reste jusqu'à la prochaine relance.
# À la fin, il vérifie que le compte du code ne peut pas entrer chez le compte des clés, ni aucun autre compte chez le
# compte de mise en ligne (« Séparation vérifiée »). Pour un projet qui a une commande « Déployer », il prépare ensuite
# sa mise en ligne (clés, serveur de production) et ne dit « prêt » qu'après un essai du déploiement réussi ; sinon la
# commande finit avec le code 3, runners installés, et dit ce qui manque.
# À lancer dans un terminal du serveur de dev (Linux), pas sur le Mac :
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/stable/scripts/dev-server.sh) mon-appli
#
# Pour ramener d'un coup tous vos projets privés de la factory à leurs 2 runners :
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/stable/scripts/dev-server.sh) --tous
#
# Sans nom de projet, le script liste vos projets privés de la factory et vous fait choisir.
# La première fois, il installe ce qu'il faut (GitHub CLI, Node.js, logiciels des contrôles avec navigateur).
# Il peut être relancé autant de fois que voulu : il n'ajoute que ce qui manque, sans doublon.
# Les runners vont chercher leur travail chez GitHub : rien à ouvrir sur le serveur (il reste derrière Tailscale).
# Tous les runners se servent d'une seule copie du logiciel des runners, partagée et à l'administrateur, et ne se mettent
# plus à jour seuls : quand GitHub publie une nouvelle version, relancez cette commande pour chaque projet privé.
set -euo pipefail
# A failure inside « $(…) » stops the script too (bash leaves it running by default).
shopt -s inherit_errexit

# The label every factory workflow targets on the dev server (see docs/adr/0001-serveur-de-dev-avec-secours-github.md).
LABEL=factory-dev
# One runner for the project's code (issue #792): one checks pass at a time on the machine anyway.
WANTED=1
# The key runners' only label: registered without the default labels, so no job asking for « self-hosted » or
# « factory-dev » (project code) ever lands on them; only the factory's short jobs, which hold the keys, ask for it.
KEY_LABEL=factory-cles
WANTED_KEYS=1
# The second account, that owns and starts the key runners: it never runs project code, and the code account can
# neither read nor write its folders.
KEY_USER=factory-cles
KEY_HOME=${DEV_SERVER_KEY_ROOT:-/home/$KEY_USER/actions-runners}
# The deploy runner (issue #868): for a project that has a « Déployer » command, one runner registered with this label
# only, under an account of its own (« factory-ml-<repository id> »: never the project's name), whose home holds the
# project's deploy credentials and is closed to every other account. Set by check_project: DEPLOY_USER, DEPLOY_HOME,
# DEPLOY_WANTED (1 when the project's rules have a « Déployer » command).
DEPLOY_LABEL=factory-mise-en-ligne
DEPLOY_PREFIX=factory-ml-
DEPLOY_ROOT=${DEV_SERVER_DEPLOY_ROOT:-/home}
DEPLOY_WANTED=0
DEPLOY_USER=""
DEPLOY_HOME=/nonexistent
# The preparation of a deployment (issue #962). The address « account@host[:port] » of the project's production server:
# the same pattern as scripts/lib/config-core.mjs. PIN_KEY: the production host key the owner approved on the computer.
ADDRESS_RE='^[a-z_][a-z0-9_-]{0,31}@[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$'
# Its repository and version file, the only things its key reaches there: PROD_PATH of config-core.mjs (issue #976).
PATH_RE='^(/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$'
prod_path() { [[ "$1" =~ $PATH_RE ]] && [ "${#1}" -le 200 ]; }
OWNER_TOOL=https://raw.githubusercontent.com/phoibe/factory/stable/scripts/factory.sh
PIN_KEY=""
# Room one full copy of the runner software takes (measured at 683 MB: the shared copy, or a runner on another disk),
# a new runner's own folder before its first job (its bin and externals are links to the shared copy, issue #748), the
# archive downloaded once (counted only when the cache holds none), and the share of the disk always left free (#745).
RUNNER_MB=700
RUNNER_OWN_MB=50
ARCHIVE_MB=250
KEEP_FREE_PCT=5
# The server reports its free space to the factory: one Actions variable of the factory, {"free":<percent>,"at":<epoch>}.
FACTORY_REPO=phoibe/factory
DISK_VAR=FACTORY_DEV_DISK
# The cleanup of the server (issue #749): one module of the factory, taken from its stable branch and installed by root
# only when its bytes have this hash (a module that moved on stable waits for the dev-server.sh of the same commit).
CLEANUP_URL=${DEV_SERVER_CLEANUP_URL:-https://raw.githubusercontent.com/phoibe/factory/stable/scripts/server-cleanup.mjs}
CLEANUP_SHA256=42ee1f8096535b9a8c6712f646563e611158c6ac2dcb8f5bdd805d871b3a21e9
PLAYWRIGHT_VERSION=1.66.1
NODE_MAJOR=22
SOFTWARE_VERSION=3
DEDICATED_USER=factory-runner

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok()   { printf '  ✅ %s\n' "$*"; }
warn() { printf '  ⚠️  %s\n' "$*"; }
die()  { printf '\n❌ %s\n' "$*" >&2; exit 1; }
ask()  { local a; printf '%s ' "$1" >&2; read -r a || die "Pas de réponse : rien n'a été fait. Relancez la commande dans un terminal."; printf '%s' "$a"; }
# Asks question $1 and succeeds only when the answer is « oui » (any case, spaces around it ignored). Any other answer,
# an empty line or no answer at all (end of input) is a no: it fails, and never stops the command.
ask_yes() {
  local a=""
  printf '%s ' "$1" >&2
  read -r a || [ -n "$a" ] || return 1
  a=${a,,}
  a=${a#"${a%%[![:space:]]*}"}
  a=${a%"${a##*[![:space:]]}"}
  [ "$a" = oui ]
}

# Commands that need the administrator: directly as root, otherwise through sudo.
root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }
# The same as root, keeping the runner's registration key (and the leave to register as root) from the environment,
# where only root and the owner can read it: never on a command line, never in the environment of another account.
root_keep_key() {
  if [ "$(id -u)" = 0 ]; then "$@"; else sudo --preserve-env=ACTIONS_RUNNER_INPUT_TOKEN,RUNNER_ALLOW_RUNASROOT "$@"; fi
}
# Commands run as account $1, that owns runners (runuser as root: a root-only server may have no sudo). Never with
# the registration key nor the owner's GitHub token: they are taken out of their environment.
as_user() {
  local user=$1
  shift
  if [ "$(id -u)" = 0 ]; then runuser -u "$user" -- env -u ACTIONS_RUNNER_INPUT_TOKEN -u GH_TOKEN -u GITHUB_TOKEN HOME="$(getent passwd "$user" | cut -d: -f6)" "$@"
  else sudo -u "$user" "$@"; fi
}
# The dedicated user's home is closed to the owner (0750 on Ubuntu): every look inside it goes through root.
exists() { root test -e "$1"; }
# Runs « $2… » inside folder $1 as root (in_dir), or « $3… » inside folder $2 as account $1 (in_dir_as).
in_dir() { local d=$1; shift; root bash -c 'cd "$1" && shift && exec "$@"' _ "$d" "$@"; }
in_dir_as() { local u=$1 d=$2; shift 2; as_user "$u" bash -c 'cd "$1" && shift && exec "$@"' _ "$d" "$@"; }

check_machine() {
  # A root shell opened with plain « su » lacks the administrator commands (useradd, runuser).
  PATH="$PATH:/usr/sbin:/sbin"
  [ "$(uname -s)" = Linux ] || die "Cette commande se lance sur le serveur de dev (Linux), pas sur ce Mac. Ouvrez un terminal du serveur, puis collez-la de nouveau."
  command -v systemctl >/dev/null 2>&1 || die "Ce serveur n'a pas systemd : les runners ne pourraient pas redémarrer tout seuls. Il faut un serveur Ubuntu ou Debian."
  if [ "$(id -u)" != 0 ] && ! command -v sudo >/dev/null 2>&1; then die "Il faut les droits administrateur (sudo) sur le serveur pour installer les runners."; fi
  case "$(uname -m)" in
    x86_64|amd64) ARCH=x64 ;;
    aarch64|arm64) ARCH=arm64 ;;
    *) die "Le processeur de ce serveur ($(uname -m)) n'est pas pris en charge par les runners GitHub." ;;
  esac
  # Where runners installed by hand before the factory may live, and the services written by hand for them.
  SCAN_DIRS=${DEV_SERVER_SCAN:-/home /root /opt}
  SYSTEMD_DIR=${DEV_SERVER_SYSTEMD:-/etc/systemd/system}
  CACHE_DIR=${DEV_SERVER_CACHE:-/var/cache/factory-runner}
  # The free space reporter, owned by the administrator (no job can rewrite it).
  LIB_DIR=${DEV_SERVER_LIB:-/usr/local/lib/factory-dev-server}
  # The one copy of the runner software every runner of the server uses (issue #748): root's, one folder per version.
  SHARED_DIR=${DEV_SERVER_SHARED:-/home/factory-runner-software}
  # Root's own folder: the lock of this command, and what a switch of a runner to the shared copy left half-way.
  STATE_DIR=${DEV_SERVER_STATE:-/var/lib/factory-dev-server}
  # The waits of a switch, in seconds: between two reads of GitHub's list, for a runner busy with a job, for a runner
  # started again to show online.
  POLL=${DEV_SERVER_POLL_SECONDS:-10}
  IDLE_WAIT=${DEV_SERVER_IDLE_WAIT_SECONDS:-1800}
  ONLINE_WAIT=${DEV_SERVER_ONLINE_WAIT_SECONDS:-180}
  # The process table, where a job running on this server is seen.
  PROC_DIR=${DEV_SERVER_PROC:-/proc}
  # /tmp, read by the free-space reading and cleaned of the runners' leftovers of tests (issue #931).
  TMP_DIR=${DEV_SERVER_TMP:-/tmp}
  # Where systemd makes the reporter's own folder (its state, issue #1003): in memory, writable on a full disk.
  RUN_DIR=${DEV_SERVER_RUN:-/run}
  # The cleanup (issue #749): root's parent of each account's trace folder, the machine reservation of the check passes
  # (issue #740), and the system's node, that the cleanup's timers run.
  TRACE_DIR=${DEV_SERVER_CLEANUP_TRACE:-/var/lib/factory-dev-cleanup}
  MACHINE_LOCK=${DEV_SERVER_MACHINE_LOCK:-/run/lock/factory-machine.lock}
  NODE_BIN=${DEV_SERVER_NODE:-/usr/bin/node}
}

# Jobs run project code: never as root nor as the owner (whose home holds his GitHub login), always as a dedicated
# user: the planned one once it exists. Before, a server already running runners under its own isolated account (often
# behind firewall rules written for it) keeps it, but only once GitHub confirms one of its runners (issue #874: any
# account can write a « .runner » in its own folder).
pick_user() {
  local f d owner me
  me=$(id -un)
  RUNNER_USER=$DEDICATED_USER
  # shellcheck disable=SC2086
  id "$DEDICATED_USER" >/dev/null 2>&1 || while IFS= read -r f; do
    [ -n "$f" ] || continue
    d=${f%/.runner}
    owner=$(root stat -c %U "$d" 2>/dev/null || true)
    # The key account is isolated too, but it is never the code account: its runners hold the keys.
    case "$owner" in ''|root|"$me"|"$DEDICATED_USER"|"$KEY_USER"|"$DEPLOY_PREFIX"*) continue ;; esac
    if isolated "$owner" && confirmed_runner "$d" "$owner"; then RUNNER_USER=$owner; break; fi
  done <<EOF
$(root find $SCAN_DIRS -maxdepth 6 -name .runner 2>/dev/null | not_shared || true)
EOF
  RUNNER_HOME=${DEV_SERVER_ROOT:-/home/$RUNNER_USER/actions-runners}
  if [ "$RUNNER_USER" != "$DEDICATED_USER" ]; then ok "Les runners tournent sous le compte isolé déjà en place sur ce serveur : $RUNNER_USER"; fi
}

# GitHub lists the runner of folder $1 (same number, same name) for a factory project of the owner, and a service only
# root writes runs it as account $2 (anyone can copy a runner's number and name). Any doubt: no.
confirmed_runner() {
  local id name repo
  [ -n "$(root grep -lsxF -- "WorkingDirectory=$1" "$SYSTEMD_DIR"/actions.runner.*.service 2>/dev/null | root xargs -r grep -lsxF -- "User=$2" 2>/dev/null || true)" ] || return 1
  id=$(root sed -n 's/.*"agentId": *\([0-9][0-9]*\).*/\1/p' "$1/.runner" 2>/dev/null | head -1 || true)
  name=$(runner_name "$1") repo=$(runner_field "$1" gitHubUrl)
  [[ "$id" && "$name" && "$repo" =~ ^https://github\.com/("$OWNER_LOGIN"|"${REPO%%/*}")/[A-Za-z0-9._-]+$ ]] || return 1
  repo=${repo#https://github.com/}
  gh api "repos/$repo/contents/factory.config.json" --jq .sha >/dev/null 2>&1 && [ "$(gh api "repos/$repo/actions/runners/$id" --jq .name 2>/dev/null)" = "$name" ]
}

# User $1 is in none of the groups that would open the owner's files, the administrator, the disks or Docker to the
# jobs, and no administrator right was given to the account itself (a sudoers entry outside any group). Any doubt
# (the rights cannot be listed) counts as not isolated.
isolated() {
  local g me rights
  me=$(id -un)
  for g in $(id -nG "$1" 2>/dev/null || echo sudo); do
    case "$g" in sudo|wheel|admin|adm|docker|lxd|root|disk|shadow|kmem|"$me") return 1 ;; esac
  done
  if command -v sudo >/dev/null 2>&1; then
    rights=$(root env LC_ALL=C sudo -n -l -U "$1" 2>/dev/null) || return 1
    case "$rights" in *"may run the following commands"*) return 1 ;; esac
  fi
  return 0
}

# Accounts $1 and $2 have a group in common (it would open the files of one to the other).
shares_group() {
  local g h
  for g in $(id -nG "$1" 2>/dev/null || true); do
    for h in $(id -nG "$2" 2>/dev/null || true); do [ "$g" != "$h" ] || return 0; done
  done
  return 1
}

# ---- GitHub CLI ---------------------------------------------------------------------------------
need_gh() {
  if ! command -v gh >/dev/null 2>&1; then
    say "Installation de l'outil GitHub (une seule fois)"
    root apt-get update -qq
    root apt-get install -y -qq curl ca-certificates gnupg >/dev/null
    curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg | root tee /usr/share/keyrings/githubcli-archive-keyring.gpg >/dev/null
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" | root tee /etc/apt/sources.list.d/github-cli.list >/dev/null
    root apt-get update -qq
    root apt-get install -y -qq gh >/dev/null
  fi
  if ! gh auth status >/dev/null 2>&1; then
    say "Connexion à GitHub (une seule fois sur ce serveur)"
    echo "  Notez le code affiché, appuyez sur Entrée, puis ouvrez https://github.com/login/device sur votre Mac"
    echo "  ou votre téléphone et tapez-y ce code."
    gh auth login --web --git-protocol https
  fi
  OWNER_LOGIN=$(gh api user --jq .login)
}

# ---- Projet -------------------------------------------------------------------------------------
# The owner's private projects that are in the factory (they hold factory.config.json), one « owner/name » per line.
private_projects() {
  local line
  for line in $(gh repo list "$OWNER_LOGIN" --visibility private --no-archived --limit 100 --json nameWithOwner --jq '.[].nameWithOwner' 2>/dev/null || true); do
    gh api "repos/$line/contents/factory.config.json" >/dev/null 2>&1 && printf '%s\n' "$line"
  done
  return 0
}

choose_project() {
  local i=0 c line
  say "Pour quel projet privé ajouter les runners ?"
  for line in $(private_projects); do
    i=$((i + 1)); printf '  %2d) %s\n' "$i" "${line#*/}"
    eval "CHOICE_$i=\$line"
  done
  [ "$i" -gt 0 ] || die "Aucun de vos projets privés n'est dans la factory. Les projets publics n'ont pas de runner sur le serveur."
  while :; do
    c=$(ask "  Numéro du projet (1 à $i) :")
    case "$c" in ''|*[!0-9]*) ;; *) if [ "$c" -ge 1 ] && [ "$c" -le "$i" ]; then eval "REPO=\$CHOICE_$c"; return; fi ;; esac
    echo "  Répondez par un numéro de la liste."
  done
}

check_project() {
  local info private admin cmd
  info=$(gh api "repos/$REPO" --jq '"\(.private) \(.permissions.admin) \(.full_name) \(.id)"' 2>/dev/null) || die "Je ne trouve pas le projet $REPO. Vérifiez son nom (ou lancez la commande sans nom pour choisir dans la liste)."
  read -r private admin REPO REPO_ID <<EOF
$info
EOF
  # From here on REPO has GitHub's own spelling: folders and runner names stay the same whatever was typed.
  [ "$private" = true ] || die "$REPO est un projet public : ses tâches tournent sur les machines GitHub, gratuites pour lui. Pour votre sécurité, un projet public n'a jamais de runner sur le serveur."
  gh api "repos/$REPO/contents/factory.config.json" >/dev/null 2>&1 || die "$REPO n'est pas dans la factory : faites-le d'abord entrer avec l'outil Mac « Adopter un projet »."
  [ "$admin" = true ] || die "Le compte GitHub connecté sur ce serveur n'est pas administrateur de $REPO : il ne peut pas y ajouter de runner. Connectez-vous avec le compte propriétaire du projet (gh auth login), puis relancez."
  # Issue #868: the deploy account is named by the project's number, never its name. A failed read of the rules stops
  # the command: whether the project deploys is never guessed. Rules the engine cannot read count as no command, as there.
  case "$REPO_ID" in ''|*[!0-9]*) die "Je n'arrive pas à lire le numéro du projet $REPO chez GitHub : rien n'a été installé. Relancez la commande." ;; esac
  DEPLOY_USER=$DEPLOY_PREFIX$REPO_ID
  DEPLOY_HOME=$DEPLOY_ROOT/$DEPLOY_USER/actions-runners
  cmd=$(gh api "repos/$REPO/contents/factory.config.json" --jq '.content | try (gsub("\n"; "") | @base64d | fromjson | .commands.deploy | strings | select(test("\\S"))) catch empty' 2>/dev/null) \
    || die "Je n'arrive pas à lire les règles de $REPO chez GitHub : rien n'a été installé. Relancez la commande."
  if [ -n "$cmd" ]; then DEPLOY_WANTED=1; else DEPLOY_WANTED=0; fi
  DEPLOY_CHECK="" DEPLOY_SERVER="" DEPLOY_PREPARE="" DEPLOY_REPOSITORY="" DEPLOY_VERSION_FILE="" OLD_KEYS=""
  [ "$DEPLOY_WANTED" = 1 ] || return 0
  # Issue #962: one value per line, empty when absent or not one line: dry run, address, preparation, repository, version file, then the old keys.
  cmd=$(gh api "repos/$REPO/contents/factory.config.json" --jq '.content | (try (gsub("\n"; "") | @base64d | fromjson) catch {}) as $r | def one: if type == "string" and (test("[\r\n]") | not) and test("\\S") then . else "" end; ((try $r.commands.deployCheck catch "") | one), ((try $r.deployServer.address catch "") | one), ((try $r.deployServer.prepare catch "") | one), ((try $r.deployServer.repository catch "") | one), ((try $r.deployServer.versionFile catch "") | one), (try ($r.deployServer.oldKeys[:10][] | one) catch empty)' 2>/dev/null) \
    || die "Je n'arrive pas à lire les règles de $REPO chez GitHub : rien n'a été installé. Relancez la commande."
  {
    IFS= read -r DEPLOY_CHECK || true
    IFS= read -r DEPLOY_SERVER || true
    IFS= read -r DEPLOY_PREPARE || true
    IFS= read -r DEPLOY_REPOSITORY || true
    IFS= read -r DEPLOY_VERSION_FILE || true
    OLD_KEYS=$(cat)
  } <<EOF
$cmd
EOF
}

# ---- Logiciels (une fois par serveur) -----------------------------------------------------------
ensure_user() {
  id "$RUNNER_USER" >/dev/null 2>&1 || root useradd --create-home --shell /bin/bash "$RUNNER_USER"
  as_user "$RUNNER_USER" mkdir -p "$RUNNER_HOME"
}

# The key account: created with its own group the first time, its home closed to every other account (mode 700). An
# account of that name that could reach the administrator, Docker, the owner's files or the code account's files is
# never reused: the command stops.
ensure_key_user() {
  local home
  if id "$KEY_USER" >/dev/null 2>&1; then
    isolated "$KEY_USER" || die "Le compte $KEY_USER existe déjà sur ce serveur, mais il a trop de droits (administrateur ou accès à vos fichiers) : je ne le réutilise jamais pour les clés. Demandez à la personne qui gère le serveur de le supprimer, puis relancez la commande."
    if shares_group "$KEY_USER" "$RUNNER_USER"; then
      die "Le compte $KEY_USER existe déjà sur ce serveur, mais il partage des droits avec le compte qui fait tourner le code des projets : je ne le réutilise jamais pour les clés. Demandez à la personne qui gère le serveur de le supprimer, puis relancez la commande."
    fi
  else
    root useradd --create-home --user-group --shell /bin/bash "$KEY_USER"
    ok "Compte séparé pour les clés créé ($KEY_USER)"
    CHANGED=1
  fi
  home=$(getent passwd "$KEY_USER" | cut -d: -f6 || true)
  if [ -n "$home" ]; then root chmod 700 "$home"; fi
  as_user "$KEY_USER" mkdir -p "$KEY_HOME"
  as_user "$KEY_USER" chmod 700 "$KEY_HOME"
}

# The deploy account of this project (issue #868), for a project that has a « Déployer » command: created with its own
# group the first time, its home closed to every other account (mode 700). An account of that name that could reach
# the administrator, Docker, the owner's files, or that shares a group with another account of the factory, is never
# reused: the command stops.
ensure_deploy_user() {
  [ "$DEPLOY_WANTED" = 1 ] || return 0
  if id "$DEPLOY_USER" >/dev/null 2>&1; then
    deploy_account_ok "$DEPLOY_USER" || die "Le compte $DEPLOY_USER existe déjà sur ce serveur, mais il a trop de droits ou partage des droits avec un autre compte de la factory : je ne le réutilise jamais pour la mise en ligne. Demandez à la personne qui gère le serveur de le supprimer, puis relancez la commande."
  else
    root useradd --create-home --home-dir "$DEPLOY_ROOT/$DEPLOY_USER" --user-group --shell /bin/bash "$DEPLOY_USER"
    ok "Compte de mise en ligne créé pour ${REPO#*/} ($DEPLOY_USER)"
    CHANGED=1
  fi
  root mkdir -p "$DEPLOY_ROOT/$DEPLOY_USER"
  root chown "$DEPLOY_USER:" "$DEPLOY_ROOT/$DEPLOY_USER"
  root chmod 700 "$DEPLOY_ROOT/$DEPLOY_USER"
  as_user "$DEPLOY_USER" mkdir -p "$DEPLOY_HOME"
  as_user "$DEPLOY_USER" chmod 700 "$DEPLOY_HOME"
}

# The other deploy accounts of this server (other projects'), one per line.
other_deploy_users() { getent passwd 2>/dev/null | cut -d: -f1 | awk -v p="$DEPLOY_PREFIX" -v me="$DEPLOY_USER" 'index($0, p) == 1 && $0 != me' || true; }

# Account $1 is fit to hold a project's deploy credentials: isolated, and no group in common with the code account, the
# key account or another project's deploy account.
deploy_account_ok() {
  local u
  isolated "$1" || return 1
  for u in "$RUNNER_USER" "$KEY_USER" $(other_deploy_users); do
    if shares_group "$1" "$u"; then return 1; fi
  done
  return 0
}

# The major version of the system Node.js (the one the administrator sees), not one installed for a single user.
node_major() { (root node --version 2>/dev/null || echo v0) | sed -E 's/^v([0-9]+).*/\1/'; }

# Only a tool the runners cannot work without stops the command (issue #961). Any other failure is said, and leaves
# the marker out: the next run tries again.
install_software() {
  local marker="$RUNNER_HOME/.factory-software-$SOFTWARE_VERSION" tool failed="" size=""
  if exists "$marker"; then ok "Logiciels du serveur déjà installés"; return; fi
  say "Installation des logiciels du serveur (une seule fois, quelques minutes)"
  root apt-get update -qq || true
  root apt-get install -y -qq curl git jq tar unzip ca-certificates >/dev/null || failed="certains logiciels du serveur"
  if [ "$(node_major)" -lt "$NODE_MAJOR" ]; then
    { curl -fsSL "https://deb.nodesource.com/setup_$NODE_MAJOR.x" | root bash >/dev/null && root apt-get install -y -qq nodejs >/dev/null; } || true
    [ "$(node_major)" -ge "$NODE_MAJOR" ] || die "Node.js $NODE_MAJOR n'a pas pu être installé, et les runners ne marchent pas sans lui. Le message plus haut dit pourquoi ; relancez ensuite la commande."
  fi
  for tool in curl git jq tar; do
    root bash -c 'command -v "$1" >/dev/null' _ "$tool" || die "L'outil $tool n'a pas pu être installé, et les runners ne marchent pas sans lui. Le message plus haut dit pourquoi ; relancez ensuite la commande."
  done
  install_browsers || failed="${failed:+$failed et }les navigateurs de la « Suite complète »"
  if [ -n "$failed" ]; then
    warn "Installation ratée pour $failed (le message plus haut dit pourquoi). Les runners s'installent quand même ; cette étape sera retentée à la prochaine relance de la commande."
    return
  fi
  as_user "$RUNNER_USER" touch "$marker"
  as_user "$RUNNER_USER" rm -f "$RUNNER_HOME/.factory-software-1" "$RUNNER_HOME/.factory-software-2"
  ok "Logiciels installés (Node.js $NODE_MAJOR, Git, navigateurs des contrôles : Chromium, WebKit et Firefox, ${size:-taille inconnue})"
}

# The three browser engines of the « Suite complète » (issue #929): their system libraries, then the browsers, downloaded
# once by the code account itself into its own cache, that every one of its runners shares (never one copy per runner:
# the disk has been full before), never by root. Sets size. Called in a condition, where « set -e » is off: each step
# says itself that it failed.
install_browsers() {
  local home cache
  root npx -y "playwright@$PLAYWRIGHT_VERSION" install-deps chromium webkit firefox || return 1
  home=$(getent passwd "$RUNNER_USER" 2>/dev/null | cut -d: -f6 || true)
  [ -n "$home" ] || { warn "Dossier du compte $RUNNER_USER introuvable."; return 1; }
  cache="$home/.cache/ms-playwright"
  # From the account's home: the folder this command was started from (/root, the owner's home) is closed to it. Its words are indented (never a
  # line of ours) and it gets no terminal to type into: any project's job may have changed that home (#990).
  in_dir_as "$RUNNER_USER" "$home" env HOME="$home" PLAYWRIGHT_BROWSERS_PATH="$cache" setsid -w npx -y "playwright@$PLAYWRIGHT_VERSION" install chromium webkit firefox 2>&1 | sed 's/^/    /' || return 1
  size=$(root du -sh "$cache" 2>/dev/null | cut -f1 || true)
}

# ---- Runners ------------------------------------------------------------------------------------
# One « id name label,label status busy » line per runner GitHub knows for this project (« - » when it has no label:
# a runner drained for its switch to the shared copy).
list_runners() { gh api "repos/$REPO/actions/runners" --paginate --jq '.runners[] | "\(.id) \(.name) \([.labels[].name] | join(",") | if . == "" then "-" else . end) \(.status) \(.busy)"'; }

# A field of the runner configured in folder $1 (empty when its configuration never finished).
runner_field() { root sed -n "s/.*\"$2\": *\"\([^\"]*\)\".*/\1/p" "$1/.runner" 2>/dev/null | head -1 || true; }
runner_name() { runner_field "$1" agentName; }
# The runner in folder $1 belongs to this project.
of_this_project() { [ "$(runner_field "$1" gitHubUrl)" = "https://github.com/$REPO" ]; }

# Runner $1 is named as a key runner of this project on this server (« <host>-<project>-cles », « …-cles-2 »).
key_named() {
  case "${1#"$PREFIX"}" in
    "$1") return 1 ;;
    cles|cles-[0-9]*) return 0 ;;
    *) return 1 ;;
  esac
}

# The « .runner » files where runner $1 may be: a key runner only in the key account's folder, any other runner
# anywhere but there. The jobs of the code runners can write a « .runner » in their own folders: one naming a key
# runner must never be taken for it (its service would be rewritten to start as the code account).
runner_files() {
  if key_named "$1"; then
    root find "$KEY_HOME" -maxdepth 6 -name .runner 2>/dev/null || true
    return
  fi
  # The deploy runner likewise, only in this project's deploy account (issue #868); no other runner is ever looked for
  # in a deploy account.
  if deploy_named "$1"; then
    root find "$DEPLOY_HOME" -maxdepth 6 -name .runner 2>/dev/null || true
    return
  fi
  # shellcheck disable=SC2086
  root find "$RUNNER_HOME" $SCAN_DIRS -maxdepth 6 -name .runner 2>/dev/null \
    | awk -v keys="$KEY_HOME/" -v deploy="$DEPLOY_ROOT/$DEPLOY_PREFIX" 'index($0, keys) != 1 && index($0, deploy) != 1' | not_shared || true
}

# Runner $1 is named as the deploy runner of this project on this server (« <host>-<project>-mise-en-ligne »).
deploy_named() { [ "$1" = "$(deploy_name)" ]; }
deploy_name() { printf '%smise-en-ligne' "$PREFIX"; }
deploy_dir() { printf '%s/%s-mise-en-ligne' "$DEPLOY_HOME" "$SLUG"; }

# The lines of stdin that are not under the shared copy's folder: root's alone (versions, stage, old copies of a
# switch), where no runner ever lives. A runner whose install was cut while its folder waited in the stage is not
# there for good: it must be taken for half-installed and redone, never started from root's stage (issue #748).
not_shared() { awk -v shared="${SHARED_DIR%/}/" 'index($0, shared) != 1'; }

# The folder of this server that holds this project's runner called $1, empty when it is not on this server.
# Every « .runner » is read in one root process (as runner_name and of_this_project read it): this is asked many times
# per run.
local_dir() {
  local files=()
  mapfile -t files < <(runner_files "$1" | grep -v '^$' || true)
  [ "${#files[@]}" -gt 0 ] || return 0
  # shellcheck disable=SC2016
  root bash -c '
    want=$1 url=$2
    shift 2
    field() { sed -n "s/.*\"$2\": *\"\([^\"]*\)\".*/\1/p" "$1" 2>/dev/null | head -1 || true; }
    for f; do
      if [ "$(field "$f" agentName)" = "$want" ] && [ "$(field "$f" gitHubUrl)" = "$url" ]; then printf "%s" "${f%/.runner}"; exit 0; fi
    done' _ "$1" "https://github.com/$REPO" "${files[@]}"
}

# The runners GitHub lists are kept in RUNNER_LIST, never in LINES: in a terminal, bash rewrites LINES with the
# window height after each command it runs (the list became « 47 » and every runner looked gone).
on_github() { printf '%s\n' "$RUNNER_LIST" | awk -v n="$1" '$2==n { found=1 } END { exit !found }'; }

# Folders this script made for the project (« <slug>-<number> ») that match no runner on GitHub (failed halfway,
# or deleted on GitHub): their service is removed and the folder deleted, so the number can be used again.
clean_leftovers() {
  local dir name suffix
  # The list comes on fd 3: systemctl and rm inside the loop never eat it.
  while IFS= read -r dir <&3; do
    [ -n "$dir" ] || continue
    suffix=${dir##*/"$SLUG"-}
    case "$suffix" in ''|*[!0-9]*) continue ;; esac  # another project whose name starts the same
    name=$(runner_name "$dir")
    if [ -n "$name" ]; then
      of_this_project "$dir" || continue
      on_github "$name" && continue
    fi
    remove_unit "$dir"
    root rm -rf "$dir"
    warn "Ancien dossier ${dir##*/} nettoyé (son runner n'existait plus chez GitHub)"
  done 3<<EOF
$(root find "$RUNNER_HOME" -mindepth 1 -maxdepth 1 -type d -name "$SLUG-*" 2>/dev/null || true)
EOF
}

# The number of runner $1 when this command made it on this server (« <host>-<project>-<number> »), empty otherwise.
own_number() {
  local suffix=${1#"$PREFIX"}
  [ "$suffix" != "$1" ] || return 0
  case "$suffix" in ''|*[!0-9]*) return 0 ;; esac
  printf '%s' "$suffix"
}

# Runner $1 is a key runner (« <host>-<project>-cles », « …-cles-2 ») or an old light runner of this server.
own_family() {
  case "${1#"$PREFIX"}" in
    "$1") return 1 ;;
    cles|cles-[0-9]*|leger|leger-[0-9]*) return 0 ;;
    *) return 1 ;;
  esac
}

# Runners this command made on this server that are offline on GitHub and have no folder here any more (an install
# that failed halfway): deleted on GitHub, so that their number (or name) is used again instead of a new one.
# Listed here as « id name »: the plan (plan_runners, its « prune » lines) deletes them.
dead_runners() {
  local id name labels status busy
  while read -r id name labels status busy <&3; do
    [ -n "$id" ] && [ "$status" != online ] || continue
    [ -n "$(own_number "$name")" ] || own_family "$name" || deploy_named "$name" || continue
    [ -z "$(local_dir "$name")" ] || continue
    printf '%s %s\n' "$id" "$name"
  done 3<<EOF
$RUNNER_LIST
EOF
}

# Unregisters runner $2 (GitHub id $1) of folder $3, stops its service and deletes its folder; $4 is the line shown.
remove_runner() {
  remove_unit "$3"
  gh api -X DELETE "repos/$REPO/actions/runners/$1" >/dev/null
  root rm -rf "$3"
  root rm -f "$(kept_note "$1")"
  ok "${4:-Runner $2 retiré (numéro en trop)}"
  CHANGED=1
}

# The lowest number from 1 to $WANTED that no runner of the project uses, empty when they are all taken.
free_number() {
  local n
  for n in $(seq 1 "$WANTED"); do
    if ! on_github "$PREFIX$n" && ! planned_dir "$RUNNER_HOME/$SLUG-$n"; then printf '%s' "$n"; return; fi
  done
}

# The latest version of the runner software (« 2.329.0 »): asked of GitHub once per run, then kept in LATEST. Called
# once outside « $(…) » (main) so that the answer is kept. A version that is not three numbers stops the command: it
# names a folder of the shared copy.
LATEST=""
latest_version() {
  if [ -z "$LATEST" ]; then
    LATEST=$(gh api repos/actions/runner/releases/latest --jq .tag_name 2>/dev/null) || LATEST=""
    LATEST=${LATEST#v}
    printf '%s\n' "$LATEST" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+' \
      || die "Je n'arrive pas à savoir quelle est la dernière version des runners chez GitHub : rien n'a été installé. Relancez la commande ; si cela recommence, signalez-le."
  fi
  printf '%s' "$LATEST"
}

# The archive of the latest version, in the administrator's cache (it may not be downloaded yet).
archive_file() { printf '%s/actions-runner-linux-%s-%s.tar.gz' "$CACHE_DIR" "$ARCH" "$(latest_version)"; }

# The runner archive, kept in a cache that belongs to the administrator: the dedicated user can read it, never change
# it, since the administrator unpacks the shared copy from it.
runner_archive() {
  local version file
  version=$(latest_version)
  file=$(archive_file)
  if ! root test -s "$file"; then
    root mkdir -p "$CACHE_DIR"
    root chmod 755 "$CACHE_DIR"
    # Downloaded beside, then renamed: a cut-off download never looks like a complete archive.
    root curl -fsSL -o "$file.part" "https://github.com/actions/runner/releases/download/v$version/actions-runner-linux-$ARCH-$version.tar.gz" \
      && root chmod 644 "$file.part" && root mv "$file.part" "$file" \
      || die "Le téléchargement du runner a été coupé. Vérifiez la connexion à Internet du serveur, puis relancez la commande."
  fi
  printf '%s' "$file"
}

# A fresh folder only root can enter, beside the shared copy (same disk: what is built there is moved into place):
# never in the temporary folder, which may forbid running programs (noexec), and where other accounts can write.
# The only way root moves runner software: one rename(2) (perl is on every Debian and Ubuntu: perl-base is essential),
# that fails between two disks where mv would copy instead. A copy run by root in a folder a runner account can write
# follows a folder swapped for a link while it runs, and writes wherever that link leads.
# shellcheck disable=SC2016
RENAME='rename($ARGV[0], $ARGV[1]) or die "rename $ARGV[0] $ARGV[1]: $!\n"'
root_rename() { root perl -e "$RENAME" -- "$1" "$2"; }

# Root puts the runner folder it built in its stage ($1) in place at $2, for account $3, as
# « root bash -c "$PLACE_RUNNER" _ <built> <folder> <account> ». The folder of the runners is the account's: root enters
# it (cd -P), checks it is still the account's, and names the new folder from there. On the disk of the stage, one
# rename. On another disk (the runner then has its own copy of the software), a copy, made only inside a folder root
# has just made there and checked is its own and empty: no account can swap anything inside it while it is filled.
# It is given to the account last.
# shellcheck disable=SC2016
PLACE_RUNNER='
set -euo pipefail
built=$1 dir=$2 owner=$3 name=${2##*/}
cd -P -- "${dir%/*}"
[ "$(stat -c %U .)" = "$owner" ] || { echo "${dir%/*}: not $owner" >&2; exit 1; }
if [ "$(stat -c %d .)" = "$(stat -c %d "${built%/*}")" ]; then perl -e "$RENAME" -- "$built" "$name"; exit 0; fi
here=$(stat -c %d:%i .)
mkdir -m 700 -- "$name"
cd -P -- "$name"
[ "$(stat -c %d:%i ..)" = "$here" ] && [ -O . ] && [ "$(stat -c %a .)" = 700 ] && [ -z "$(ls -A)" ] \
  || { echo "$dir: not the folder just made" >&2; exit 1; }
cp -a -- "$built/." .
chown -- "$owner:" .
chmod --reference="$built" -- .
'

root_stage() {
  root mkdir -p "$SHARED_DIR/.stage"
  root chmod 700 "$SHARED_DIR/.stage"
  root mktemp -d -p "$SHARED_DIR/.stage"
}

# Stages left by a cut run (links that keep an old version alive, a registered runner's files), and the stage of
# earlier versions of this command: nothing else uses them (one run at a time). Removed at the start of every run,
# whatever it then adds, so that a runner cut while its folder waited there is never found again.
clean_stage() { root rm -rf "$SHARED_DIR/.stage" "$CACHE_DIR/stage"; }

# The shared copy of the latest version of the runner software.
shared_copy() { printf '%s/%s' "$SHARED_DIR" "$(latest_version)"; }

# The shared copy of the latest version is in place (issue #748): unpacked by root from the administrator's archive in
# a folder only root can enter, made root's with no write right for anyone else, then moved into place. The other
# versions go: runners still linked to them keep their files (a file lives until its last link goes), so no runner of
# another project loses anything. Only folders named like a version are ever deleted in $SHARED_DIR.
ensure_shared_copy() {
  local copy archive tmp old
  copy=$(shared_copy)
  root mkdir -p "$SHARED_DIR"
  root chown root:root "$SHARED_DIR"
  root chmod 755 "$SHARED_DIR"
  if ! root test -e "$copy/bin/Runner.Listener"; then
    archive=$(runner_archive)
    tmp=$(root_stage)
    root mkdir "$tmp/copy"
    root tar -xzf "$archive" -C "$tmp/copy" || { root rm -rf "$tmp"; die "L'archive du logiciel des runners est abîmée : rien n'a été ajouté. Relancez la commande ; si cela recommence, signalez-le."; }
    root chown -R root:root "$tmp/copy"
    root chmod -R u-s,g-s,go-w "$tmp/copy"
    # A copy of this version left incomplete: never used by a runner (no Runner.Listener), replaced.
    root rm -rf "$copy"
    root_rename "$tmp/copy" "$copy"
    root rm -rf "$tmp"
    ok "Logiciel des runners (version $(latest_version)) prêt, partagé par tous les runners du serveur"
  fi
  while IFS= read -r old <&3; do
    [ -n "$old" ] && [ "$old" != "$copy" ] || continue
    root rm -rf "$old"
  done 3<<EOF
$(root find "$SHARED_DIR" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended -regex '.*/[0-9]+\.[0-9]+\.[0-9]+' 2>/dev/null || true)
EOF
}

# The nearest folder that exists on the way to $1.
nearest() {
  local d=$1
  while [ "$d" != / ] && ! exists "$d"; do d=$(dirname "$d"); done
  printf '%s' "$d"
}

# Folders $1 and $2 (or where they will be) are on the same disk: a hard link from one to the other is possible.
same_disk() {
  local a b
  a=$(root stat -c %d "$(nearest "$1")" 2>/dev/null) || return 1
  b=$(root stat -c %d "$(nearest "$2")" 2>/dev/null) || return 1
  [ -n "$a" ] && [ "$a" = "$b" ]
}

# The runner in folder $1 runs the shared copy of the latest version (its Runner.Listener is the same file).
on_current() {
  local mine theirs
  mine=$(root stat -c %i "$1/bin/Runner.Listener" 2>/dev/null) || return 1
  theirs=$(root stat -c %i "$(shared_copy)/bin/Runner.Listener" 2>/dev/null) || return 1
  [ -n "$mine" ] && [ "$mine" = "$theirs" ]
}

# The runner's own system libraries (ICU…), missing on a minimal Debian. Run by the administrator from the shared copy,
# which only he can change, never from the runner's folder, which the jobs can rewrite.
runner_dependencies() {
  in_dir "$(shared_copy)" ./bin/installdependencies.sh >/dev/null 2>&1 || warn "Bibliothèques du runner : installation incomplète (sans gravité si le runner démarre)"
}

# Registers runner $2 in folder $3, owned by account $1, on the shared copy of the runner software. Its labels: the
# factory label, or the flags given after (the key runners).
# Its « bin » and « externals » are links to the files of the shared copy made by root (folders and files root's: the
# account can read them, never change them), or a full copy of them, root's too, when its folder is on another disk.
# The other files of the shared copy (config.sh, run.sh…) are copied and given to the account. It never updates itself
# (--disableupdate): the install command updates the shared copy.
# The registration key lets whoever holds it add a runner of their own to the project, one that could receive the key
# jobs: only root holds it. The runner is built and registered by root in a folder only root can reach (root_stage,
# never in the account's home, where the account could swap it), given to its account, then
# moved into place. The key goes through root's environment (config.sh reads ACTIONS_RUNNER_INPUT_TOKEN), never on a
# command line, which any account of the server can read.
add_runner() {
  local user=$1 name=$2 dir=$3 token stage shared part
  shift 3
  [ $# -gt 0 ] || set -- --labels "$LABEL"
  # Written before anything else of this runner, with its project and name: a relaunch then knows it was started and
  # not finished (clean_half_installed), and by which project (another one's folder can bear the same name). A disk too full to hold it stops here, before the archive or the registration.
  # Code runners only: a key runner's folder left by a cut install is removed by ensure_key_runners itself.
  case "$dir" in
    "$RUNNER_HOME"/*)
      printf '%s %s\n' "$REPO" "$name" | as_user "$RUNNER_USER" tee "$(marker_for "${dir##*/}")" >/dev/null \
        || die "Je n'arrive pas à écrire dans le dossier des runners (disque plein, ou droits modifiés) : rien n'a été ajouté. Vérifiez la place libre, puis relancez la commande." ;;
  esac
  shared=$(shared_copy)
  root test -e "$shared/bin/Runner.Listener" || die "Le logiciel des runners n'est pas en place : rien n'a été ajouté. Relancez la commande ; si cela recommence, signalez-le."
  runner_dependencies
  token=$(gh api -X POST "repos/$REPO/actions/runners/registration-token" --jq .token)
  stage=$(root_stage)
  root mkdir "$stage/runner"
  if same_disk "$dir" "$SHARED_DIR"; then
    for part in bin externals; do root cp -al "$shared/$part" "$stage/runner/$part"; done
  else
    warn "Runner $name : son dossier est sur un autre disque que le logiciel partagé des runners, il en garde sa propre copie (700 Mo)"
    for part in bin externals; do
      root cp -a "$shared/$part" "$stage/runner/$part"
      root chown -R root:root "$stage/runner/$part"
    done
  fi
  root find "$shared" -mindepth 1 -maxdepth 1 ! -name bin ! -name externals -exec cp -a -t "$stage/runner" {} +
  (
    export ACTIONS_RUNNER_INPUT_TOKEN=$token RUNNER_ALLOW_RUNASROOT=1
    root_keep_key bash -c 'cd "$1" && shift && exec "$@"' _ "$stage/runner" \
      ./config.sh --unattended --url "https://github.com/$REPO" --name "$name" "$@" --disableupdate --replace >/dev/null
  ) || { root rm -rf "$stage"; return 1; }
  # Everything is the account's but the software, which stays root's: it waits beside the folder (still in the stage
  # only root can enter) while the folder is given to the account, so that no file of the shared copy changes owner.
  for part in bin externals; do root_rename "$stage/runner/$part" "$stage/$part"; done
  root chown -R "$user:" "$stage/runner"
  for part in bin externals; do root_rename "$stage/$part" "$stage/runner/$part"; done
  root env RENAME="$RENAME" bash -c "$PLACE_RUNNER" _ "$stage/runner" "$dir" "$user"
  root rm -rf "$stage"
  ok "Runner $name ajouté"
}

# The systemd service written by hand (not by svc.sh) that starts the runner of folder $1, empty when there is none.
hand_unit() {
  local u
  for u in $(root grep -lsF -- "$1/" "$SYSTEMD_DIR"/actions.runner.*.service 2>/dev/null || true); do
    if root grep -qsE "^(WorkingDirectory=$1/?\$|ExecStart=$1/run)" "$u"; then basename "$u"; return; fi
  done
}

# The service named in the « .service » file that svc.sh leaves in folder $1 (runners installed by an earlier version
# of this command, or by hand with svc.sh), empty when there is none. Only read, never run.
svc_unit() {
  local u
  u=$(root cat "$1/.service" 2>/dev/null | head -1 || true)
  case "$u" in actions.runner.*.service) ;; *) return 0 ;; esac
  case "$u" in */*|*' '*) return 0 ;; esac
  printf '%s' "$u"
}

# The name svc.sh would give the service of runner $2 of project $1 (systemd caps it at 80 characters).
unit_name() {
  local n="actions.runner.${1//\//-}.$2"
  printf '%s.service' "${n:0:80}"
}

# Writes, as the administrator, the systemd service of the runner in folder $1, owned by user $2: the same service
# svc.sh would write, without running anything of the runner's folder as the administrator.
write_unit() {
  local dir=$1 owner=$2 unit
  unit=$(unit_name "$REPO" "$(runner_name "$dir")")
  printf '[Unit]\nDescription=GitHub Actions Runner (%s)\nAfter=network.target\n\n[Service]\nExecStart=%s/runsvc.sh\nUser=%s\nWorkingDirectory=%s\nKillMode=process\nKillSignal=SIGTERM\nTimeoutStopSec=5min\n\n[Install]\nWantedBy=multi-user.target\n' \
    "${unit#actions.runner.}" "$dir" "$owner" "$dir" | root tee "$SYSTEMD_DIR/$unit" >/dev/null
  root chmod 644 "$SYSTEMD_DIR/$unit"
  root systemctl daemon-reload
  printf '%s' "$unit"
}

# Stops and removes the service of the runner in folder $1, if it has one.
remove_unit() {
  local unit
  unit=$(hand_unit "$1")
  [ -n "$unit" ] || unit=$(svc_unit "$1")
  [ -n "$unit" ] || return 0
  root systemctl disable --now "$unit" >/dev/null 2>&1 || true
  root rm -f "$SYSTEMD_DIR/$unit"
  root systemctl daemon-reload >/dev/null 2>&1 || true
}

# Service $1 of a runner keeps listening when the kernel kills a job for lack of memory, and comes back 15 s after any
# other abnormal stop: one drop-in for all the owner's runners (« actions.runner.<owner>-.service.d », a systemd prefix),
# or the service's own when it is named otherwise. Written only when it changes, then read by systemd: nothing restarts.
restart_on_failure() {
  local d="$SYSTEMD_DIR/actions.runner.${REPO%%/*}-.service.d" t=$'[Service]\nOOMPolicy=continue\nRestart=on-failure\nRestartSec=15s'
  [[ "$1" == "actions.runner.${REPO%%/*}-"* ]] || d="$SYSTEMD_DIR/$1.d"
  [ "$(root cat "$d/factory-restart.conf" 2>/dev/null)" != "$t" ] || return 0
  root mkdir -p "$d" && printf '%s\n' "$t" | root tee "$d/factory-restart.conf" >/dev/null && root systemctl daemon-reload
}

# The runner in folder $1 starts with the server (a systemd service), and is started now in case it was not.
# Nothing inside the runner's folder (which its jobs can rewrite) is ever run by the administrator: the service is
# found, or written, and driven by systemctl only.
start_on_boot() {
  local dir=$1 owner unit
  owner=$(root stat -c %U "$dir")
  # The service starts runsvc.sh from the runner's root, where svc.sh used to copy it: copied by the runner's own
  # account, like any other file of its folder.
  if ! exists "$dir/runsvc.sh" && exists "$dir/bin/runsvc.sh" && [ -n "$owner" ] && [ "$owner" != root ]; then
    in_dir_as "$owner" "$dir" cp bin/runsvc.sh runsvc.sh
  fi
  unit=$(hand_unit "$dir")
  [ -n "$unit" ] || unit=$(svc_unit "$dir")
  if [ -z "$unit" ]; then
    if [ "$owner" = root ]; then
      warn "Runner $(runner_name "$dir") installé par l'administrateur : je n'y touche pas, il garde son propre démarrage"
      return 0
    fi
    [ -n "$owner" ] || owner=$RUNNER_USER
    unit=$(write_unit "$dir" "$owner")
    restart_on_failure "$unit"
    root systemctl enable --now "$unit" >/dev/null
    ok "Runner $(runner_name "$dir") : démarrage automatique avec le serveur activé"
    CHANGED=1
    return 0
  fi
  restart_on_failure "$unit"
  root systemctl enable --now "$unit" >/dev/null 2>&1 || true
  ok "Runner $(runner_name "$dir") : il garde son démarrage automatique ($unit)"
}

# A folder of this server, or one the plan being made adds (MADE, set by plan_runners only).
MADE=""
planned_dir() { exists "$1" || [[ $'\n'"$MADE"$'\n' == *$'\n'"$1"$'\n'* ]]; }

# Everything ensure_runners and ensure_key_runners do to the project's runners, one tab-separated action per line,
# worked out from RUNNER_LIST and the folders of this server without changing anything. The space check counts the
# « add », « move » and « key-add » lines of this same plan (count_additions), so it counts exactly what the run adds.
# GitHub's list and the folders change as the plan goes (runners pruned, added, removed) in local copies only.
plan_runners() {
  local RUNNER_LIST=$RUNNER_LIST MADE="" count=0 id name labels status busy dir n extras="" here hand=0 low
  local tab='	'
  # Runners left by an install that failed halfway (offline, no folder here): deleted on GitHub first.
  while read -r id name <&3; do
    [ -n "$id" ] || continue
    printf 'prune\t%s\t%s\n' "$id" "$name"
    RUNNER_LIST=$(printf '%s\n' "$RUNNER_LIST" | awk -v n="$name" '$2!=n')
  done 3<<EOF
$(dead_runners)
EOF
  while read -r id name labels status busy <&3; do
    [ -n "$id" ] || continue
    # Key runners (and the project's other runners of their family, removed by ensure_key_runners) are not code
    # runners: never counted, never given the factory label.
    case ",$labels," in *",$KEY_LABEL,"*|*",$DEPLOY_LABEL,"*) continue ;; esac
    own_family "$name" && continue
    deploy_named "$name" && continue
    dir=$(local_dir "$name")
    if [ -z "$dir" ]; then
      if [ "$status" = online ]; then status="en ligne"; else status="hors ligne"; fi
      printf 'skip\t%s\t%s\n' "$name" "$status"
      continue
    fi
    # A runner of the key account never becomes a code runner, whatever its labels.
    case "$dir" in "$KEY_HOME"/*) continue ;; esac
    case "$(root stat -c %U "$dir" 2>/dev/null || true)" in "$KEY_USER"|"$DEPLOY_PREFIX"*) continue ;; esac
    count=$((count + 1))
    case ",$labels," in *",$LABEL,"*) here=labelled ;; *) here=unlabelled ;; esac
    printf 'keep\t%s\t%s\t%s\t%s\n' "$id" "$name" "$dir" "$here"
    n=$(own_number "$name")
    if [ -n "$n" ] && [ "$dir" = "$RUNNER_HOME/$SLUG-$n" ]; then
      extras="$extras$n$tab$id$tab$name$tab${busy:-false}$tab$dir
"
    elif [ "$status" = online ]; then
      hand=$((hand + 1))
    fi
  done 3<<EOF
$RUNNER_LIST
EOF
  n=1
  while [ "$count" -lt "$WANTED" ]; do
    name="$PREFIX$n"
    if on_github "$name" || planned_dir "$RUNNER_HOME/$SLUG-$n"; then n=$((n + 1)); continue; fi
    plan_add add "$name" "$n"
    count=$((count + 1)); n=$((n + 1))
  done
  # Numbers above $WANTED (left by an earlier install that went wrong): the project keeps runners 1 to $WANTED. Such a
  # runner moves to the lowest free number (the new one is added first: « remove », after its « move »), or simply goes
  # when the project has enough (« drop »). A numbered runner within 1 to $WANTED goes too when the project has more
  # code runners than wanted (issue #798: one installed by hand beside runner 1 of a version that wanted two): a
  # runner installed by hand is never removed, so the numbered ones are the ones too many. One busy with a job is
  # left alone, so that no work is cut off.
  # The runners installed by hand that GitHub sees online take their places first (one offline never pushes out a
  # working runner): of the numbered ones within 1 to $WANTED, the highest that do not fit beside them are too many.
  low=$(printf '%s' "$extras" | awk -F"$tab" -v w="$WANTED" '$1 <= w { n++ } END { printf "%d", n }')
  [ "$hand" -lt "$WANTED" ] || hand=$WANTED
  low=$((low - (WANTED - hand)))
  while IFS="$tab" read -r n id name busy dir <&4; do
    [ -n "$n" ] || continue
    if [ "$n" -le "$WANTED" ]; then
      [ "$low" -gt 0 ] || continue
      low=$((low - 1))
    fi
    if [ "$busy" = true ]; then printf 'busy\t%s\n' "$name"; continue; fi
    if [ "$count" -le "$WANTED" ]; then
      n=$(free_number)
      [ -n "$n" ] || continue
      plan_add move "$PREFIX$n" "$n"
      count=$((count + 1))
      printf 'remove\t%s\t%s\t%s\n' "$id" "$name" "$dir"
    else
      printf 'drop\t%s\t%s\t%s\n' "$id" "$name" "$dir"
    fi
    RUNNER_LIST=$(printf '%s\n' "$RUNNER_LIST" | awk -v n="$name" '$2!=n')
    count=$((count - 1))
  done 4<<EOF
$(printf '%s' "$extras" | sort -rn)
EOF
  # The key runners (« <prefix>cles », then « <prefix>cles-2 »), in the key account's folder: added once, then kept
  # and started on boot. ensure_key_runners decides the same way, and adds only a runner planned here (key-add).
  for n in $(seq 1 "$WANTED_KEYS"); do
    name=$(key_name "$n"); dir=$(key_dir "$n")
    here=$(local_dir "$name")
    if on_github "$name" && [ -n "$here" ]; then printf 'key-keep\t%s\t%s\n' "$name" "$here"; continue; fi
    if on_github "$name"; then printf 'key-foreign\t%s\n' "$name"; continue; fi
    printf 'key-add\t%s\t%s\n' "$name" "$dir"
  done
  # The deploy runner (issue #868), for a project that has a « Déployer » command: added once in its account's folder,
  # then kept. ensure_deploy_runner adds only a runner planned here (deploy-add).
  if [ "$DEPLOY_WANTED" = 1 ]; then
    name=$(deploy_name); dir=$(deploy_dir)
    here=$(local_dir "$name")
    if on_github "$name" && [ -n "$here" ]; then printf 'deploy-keep\t%s\t%s\n' "$name" "$here"
    elif on_github "$name"; then printf 'deploy-foreign\t%s\n' "$name"
    else printf 'deploy-add\t%s\t%s\n' "$name" "$dir"; fi
  fi
}

# In plan_runners: runner $2, number $3, is added (« add »: to reach $WANTED; « move »: in place of one numbered above
# $WANTED) in folder « <slug>-$3 », which GitHub then lists and this server then holds.
plan_add() {
  printf '%s\t%s\t%s\n' "$1" "$2" "$3"
  RUNNER_LIST="$RUNNER_LIST
0 $2 $LABEL offline false"
  MADE="$MADE
$RUNNER_HOME/$SLUG-$3"
}

# The project's code runners on this server: the plan of plan_runners carried out. Its key lines are left to
# ensure_key_runners, which follows: the plan is kept in PLAN for it.
ensure_runners() {
  say "Runners de $REPO sur le serveur"
  local action a b c d name n
  # Read again here, not reused from the start: a runner may have taken a job during the install steps (minutes), and
  # one busy with a job is never removed.
  RUNNER_LIST=$(list_runners)
  PLAN=$(plan_runners)
  # The plan comes on fd 3: the commands inside the loop keep the terminal as their input.
  while IFS='	' read -r action a b c d <&3; do
    case "$action" in
      prune) gh api -X DELETE "repos/$REPO/actions/runners/$a" >/dev/null
             warn "Runner $b retiré chez GitHub : hors ligne, il n'avait plus de dossier sur ce serveur"; CHANGED=1 ;;
      skip) warn "Runner $a ($b) pas sur ce serveur : je le laisse chez GitHub, sans le compter" ;;
      keep) if [ "$d" = labelled ]; then ok "Runner $b déjà là, je le garde"
            else gh api -X POST "repos/$REPO/actions/runners/$a/labels" -f "labels[]=$LABEL" >/dev/null
                 ok "Runner $b déjà là, je le garde (étiquette de la factory ajoutée)"; CHANGED=1; fi
            start_on_boot "$c" ;;
      add)
        name=$a n=$b
        add_runner "$RUNNER_USER" "$name" "$RUNNER_HOME/$SLUG-$n"
        start_on_boot "$RUNNER_HOME/$SLUG-$n"
        finish_install "$RUNNER_HOME/$SLUG-$n"
        CHANGED=1 ;;
      move)
        n=$b
        add_runner "$RUNNER_USER" "$PREFIX$n" "$RUNNER_HOME/$SLUG-$n"
        start_on_boot "$RUNNER_HOME/$SLUG-$n"
        finish_install "$RUNNER_HOME/$SLUG-$n"
        RUNNER_LIST=$(list_runners)
        CHANGED=1 ;;
      busy) warn "Runner $a occupé par une tâche : je le laisse, relancez la commande plus tard pour le retirer" ;;
      remove) remove_runner "$a" "$b" "$c" ;;
      drop) remove_runner "$a" "$b" "$c" "Runner en trop $b retiré (un seul runner de code par projet)" ;;
      key-*|deploy-*) ;;
      *) die "Étape inconnue « $action » : rien de plus n'a été fait. Signalez-le." ;;
    esac
  done 3<<EOF
$PLAN
EOF
  # GitHub's list as the steps above left it (runners pruned, added, removed), for ensure_key_runners.
  RUNNER_LIST=$(list_runners)
}

# ---- Place et installations interrompues (issue #745) -------------------------------------------
# The names this command gives the project's runners on this server, and GitHub's list of them.
runner_names() {
  local host
  host=$(hostname | tr -c 'A-Za-z0-9-\n' '-')
  PREFIX="$host-${REPO#*/}-"
  SLUG=$(printf '%s' "$REPO" | tr '/' '-')
  RUNNER_LIST=$(list_runners)
}

# The runner name this command gives the folder called $1 (« <slug>-<n> »); fails for any other folder name, other
# projects' included. The name is rebuilt, never read from a file.
name_for() {
  local suffix=${1#"$SLUG"-}
  [ "$suffix" != "$1" ] || return 1
  case "$suffix" in
    ''|*[!0-9]*) return 1 ;;
  esac
  printf '%s%s' "$PREFIX" "$suffix"
}

# The file that says the runner of folder $RUNNER_HOME/$1 was started and not finished.
marker_for() { printf '%s/.installing-%s' "$RUNNER_HOME" "$1"; }
# The runner of folder $1 is installed and started: its marker goes.
finish_install() { root rm -f "$(marker_for "${1##*/}")"; }

# GitHub's « id name labels status busy » line for runner $1, empty when GitHub does not list it. No awk « exit »: a reader gone early fails « pipefail » (#923).
github_line() { printf '%s\n' "$RUNNER_LIST" | awk -v n="$1" '$2==n && !f { print; f = 1 }'; }

# The runner $1 of folder $2 must be left as it is: its folder belongs to the administrator (installed by hand), holds
# a configured runner of another name or another project, or a runner with that name is configured in another folder
# of this server.
left_alone() {
  local here name
  if exists "$2" && [ "$(root stat -c %U "$2" 2>/dev/null || true)" = root ]; then return 0; fi
  if exists "$2/.runner"; then
    name=$(runner_name "$2")
    if [ -n "$name" ] && { [ "$name" != "$1" ] || ! of_this_project "$2"; }; then return 0; fi
  fi
  here=$(local_dir "$1")
  [ -n "$here" ] && [ "$here" != "$2" ]
}

# Removes runner $1 of folder $2 (GitHub id $3, empty when GitHub does not list it), started and never finished:
# its service, its folder, its GitHub entry, then its marker (last, so that a cut here is redone next time).
drop_half_installed() {
  warn "Runner $1 resté à moitié installé : je le retire avant de recommencer"
  remove_unit "$2"
  root rm -rf "$2"
  if [ -n "$3" ]; then gh api -X DELETE "repos/$REPO/actions/runners/$3" >/dev/null; fi
  root rm -f "$(marker_for "${2##*/}")"
  RUNNER_LIST=$(list_runners)
}

# Runners of this project whose install was cut (marker left by add_runner): removed entirely before anything is
# added, unless GitHub sees them online (the install did finish: only the marker goes). Runners cut before the markers
# existed are clean_leftovers' work.
clean_half_installed() {
  local f base name dir id rname labels status busy mrepo mname
  while IFS= read -r f <&3; do
    [ -n "$f" ] || continue
    base=${f##*/.installing-}
    name=$(name_for "$base") || continue
    # Only a marker that names this project and this runner.
    read -r mrepo mname <<EOF
$(root cat "$f" 2>/dev/null | head -1 || true)
EOF
    [ "$mrepo" = "$REPO" ] && [ "$mname" = "$name" ] || continue
    dir="$RUNNER_HOME/$SLUG-${name#"$PREFIX"}"
    read -r id rname labels status busy <<EOF
$(github_line "$name")
EOF
    if [ "$status" = online ] || [ "$busy" = true ] || left_alone "$name" "$dir"; then
      root rm -f "$(marker_for "${dir##*/}")"
      continue
    fi
    drop_half_installed "$name" "$dir" "$id"
  done 3<<EOF
$(root find "$RUNNER_HOME" -mindepth 1 -maxdepth 1 -type f -name '.installing-*' 2>/dev/null || true)
EOF
}

# The number of runners this run will add, key runners included: the « add », « move » and « key-add » lines of the very plan
# ensure_runners and ensure_key_runners carry out, so the space check and the install cannot tell two stories.
# With « key », only the key runners among them.
count_additions() {
  local plan
  plan=$(plan_runners)
  # A deploy runner is counted with the key runners: like them, its folder is in an account's home.
  printf '%s\n' "$plan" | awk -F'\t' -v keys="${1:-}" '$1 == "key-add" || $1 == "deploy-add" || (keys == "" && ($1 == "add" || $1 == "move")) { n++ } END { printf "%d", n }'
}

# The nearest folder that exists on the way to $RUNNER_HOME: the disk the runners are (or will be) written to.
space_target() { nearest "$RUNNER_HOME"; }

# The size and free space of the disk of the shared copy (where every runner's software is), in KB (DISK_TOTAL_KB,
# DISK_AVAIL_KB). A figure it cannot read stops the script: nothing is installed blind.
disk_kb() {
  local out total avail
  out=$(root df -Pk "$(nearest "$SHARED_DIR")" 2>/dev/null) || out=""
  read -r total avail <<EOF
$(printf '%s\n' "$out" | awk 'NR==2 { print $2, $4 }')
EOF
  case "$total" in ''|*[!0-9]*) total="" ;; esac
  case "$avail" in ''|*[!0-9]*) avail="" ;; esac
  if [ -z "$total" ] || [ -z "$avail" ] || [ "$total" -eq 0 ]; then
    die "Je n'arrive pas à lire la place libre du serveur : rien n'a été installé. Relancez la commande ; si cela recommence, signalez-le."
  fi
  DISK_TOTAL_KB=$total
  DISK_AVAIL_KB=$avail
}

# A size in KB written in Go with one decimal (« 3,2 Go »), as the owner reads it.
in_go() {
  local tenths=$((($1 * 10 + 524288) / 1048576))
  printf '%d,%d Go' $((tenths / 10)) $((tenths % 10))
}

# The room in MB one runner added in folder $1 takes: its own folder when it is on the disk of the shared copy, a full
# copy of the runner software otherwise.
runner_mb() { if same_disk "$1" "$SHARED_DIR"; then printf '%s' "$RUNNER_OWN_MB"; else printf '%s' "$RUNNER_MB"; fi; }

# Adding $1 runners ($3 of them key runners) and moving $2 runners to the shared copy leaves at least $KEEP_FREE_PCT %
# of the disk free; otherwise it stops with the free space, the space needed and what is missing (sizes only). The
# shared copy (and its archive) counts when it is not there yet. Nothing to do is never refused.
check_space() {
  local n=$1 switches=${2:-0} keys=${3:-0} v need=0 required what=""
  # A count that is not a number (a failed count) never lets the install through unchecked.
  for v in "$n" "$switches" "$keys"; do
    case "$v" in ''|*[!0-9]*) die "Je n'arrive pas à compter les runners à ajouter : rien n'a été installé. Relancez la commande ; si cela recommence, signalez-le." ;; esac
  done
  [ "$keys" -le "$n" ] || keys=$n
  [ $((n + switches)) -gt 0 ] || return 0
  if ! root test -e "$(shared_copy)/bin/Runner.Listener"; then
    need=$((RUNNER_MB * 1024))
    root test -s "$(archive_file)" || need=$((need + ARCHIVE_MB * 1024))
  fi
  need=$((need + (n - keys) * $(runner_mb "$RUNNER_HOME") * 1024 + keys * $(runner_mb "$KEY_HOME") * 1024))
  [ "$need" -gt 0 ] || return 0
  disk_kb
  required=$((need + (DISK_TOTAL_KB * KEEP_FREE_PCT + 99) / 100))
  [ "$DISK_AVAIL_KB" -lt "$required" ] || return 0
  if [ "$n" = 1 ]; then what="ajouter un runner"; elif [ "$n" -gt 1 ]; then what="ajouter $n runners"; fi
  if [ "$switches" -gt 0 ]; then what="${what:+$what et }passer les runners à la copie partagée"; fi
  die "Pas assez de place sur le serveur pour $what : place libre $(in_go "$DISK_AVAIL_KB"), place nécessaire $(in_go "$required") (en gardant $KEEP_FREE_PCT % du disque libre), il manque $(in_go $((required - DISK_AVAIL_KB))). Rien n'a été installé : faites de la place, puis relancez la commande."
}

# ---- Relevé de la place libre (issue #745) -----------------------------------------------------
# The reporter the timer runs: the free space of the disk that holds the runners and of /tmp when it is a disk of its own
# (a tmpfs, issue #931), the lower of the two and which one, and nothing else, sent to the factory. Quoted heredoc: written as is, nothing of this run goes into it.
disk_reporter() {
  cat <<'REPORTER'
#!/usr/bin/env bash
# Written by dev-server.sh of the software factory (issue #745). Sends the free space of the disk that holds the
# runners, or of /tmp when it is on a disk of its own and fuller (issue #931), to the factory, as
# {"free":<percent>,"at":<epoch seconds>,"where":"disk"|"tmp"}, plus "cleanup":{"at":<epoch s>,"freed":<bytes>}
# when the automatic cleanup (issue #749) has run: numbers only, nothing else leaves the server. A clear change of
# the free space then starts the factory's runners check, which the panel's banner follows (issue #1003).
# Run every 5 minutes by factory-dev-disk.timer, under the account logged in with gh. Takes no argument.
set -euo pipefail
MOUNT=""; REPO=""; VAR=""; TRACE=""; TMP=""; STATE=""
# The settings are read line by line, never run.
while IFS='=' read -r key value; do
  case "$key" in MOUNT) MOUNT=$value ;; REPO) REPO=$value ;; VAR) VAR=$value ;; TRACE) TRACE=$value ;; TMP) TMP=$value ;; STATE) STATE=$value ;; esac
done < "$(dirname "$0")/disk-report.conf"
used=$(df -Pk "$MOUNT" 2>/dev/null | awk 'NR==2 { sub(/%$/, "", $5); print $5 }') || used=""
case "$used" in ''|*[!0-9]*) exit 1 ;; esac
used=$((10#$used))
[ "$used" -le 100 ] || exit 1
free=$((100 - used)); now=$(date +%s); where=disk
# /tmp counts only on a disk of its own (another mount than the runners'); unreadable, the disk's figure goes alone.
if [ -n "$TMP" ]; then
  tmp_df=$(df -Pk "$TMP" 2>/dev/null | awk 'NR==2 { u = $5; sub(/%$/, "", u); m = $6; for (i = 7; i <= NF; i++) m = m " " $i; print u " " m }') || tmp_df=""
  tmp_used=${tmp_df%% *}; tmp_mount=${tmp_df#* }
  case "$tmp_used" in ''|*[!0-9]*) tmp_used="" ;; esac
  if [ -n "$tmp_used" ] && [ "$tmp_mount" != "$MOUNT" ] && [ "$((10#$tmp_used))" -le 100 ] && [ $((100 - 10#$tmp_used)) -lt "$free" ]; then
    free=$((100 - 10#$tmp_used)); where=tmp
  fi
fi
body="{\"free\":$free,\"at\":$now,\"where\":\"$where\"}"
# The last cleanup: the latest pass of the two accounts, with what every pass of the hour before it freed. A missing
# or broken trace only leaves it out: the free space is sent all the same. The trace folders are the accounts' own:
# only a plain file is read, a few KB at most and for a few seconds (never a pipe, a link or a huge file a job left).
last_cleanup() {
  local acct f
  for acct in code keys; do
    f="$TRACE/$acct/last.json"
    if [ ! -f "$f" ] || [ -L "$f" ]; then continue; fi
    timeout 5 head -c 4096 -- "$f" 2>/dev/null | timeout 5 jq -sce 'if length == 1 then .[0] else empty end | select(type == "object")
      | select((.at | type) == "number" and (.freed | type) == "number")
      | select(.at == (.at | floor) and .freed == (.freed | floor) and .at >= 0 and .freed >= 0) | {at, freed}' \
      2>/dev/null || true
  done | jq -sce 'if length == 0 then empty else (map(.at) | max) as $m
    | {at: $m, freed: (map(select(.at >= $m - 3600) | .freed) | add)} end' 2>/dev/null
}
if [ -n "$TRACE" ] && cleanup=$(last_cleanup) \
  && full=$(jq -nc --argjson free "$free" --argjson at "$now" --arg where "$where" --argjson cleanup "$cleanup" '{free: $free, at: $at, where: $where, cleanup: $cleanup}' 2>/dev/null); then
  body=$full
fi
gh variable set "$VAR" --repo "$REPO" --body "$body" >/dev/null
# Starts the check when the space crossed 15, 5 or (once almost full) 10 %, or moved by 5 points, since the last start;
# one try per quarter hour. State: « <last try, epoch s> <free at the last start, or -> <almost full 0|1> <ok|failed> »;
# missing or broken, the check starts. A failure here never fails the reading, which is already sent.
note() { printf '%s\n' "$*" 2>/dev/null > "$STATE.new" && mv -fT "$STATE.new" "$STATE"; }
start_check() {
  local line="" tried=0 base=- full=0 result=failed was next
  [ -n "$STATE" ] || return 0
  if [ "$free" -le 10 ]; then full=1; fi
  if [ -f "$STATE" ]; then line=$(head -c 100 "$STATE"); fi
  if [[ "$line" =~ ^[1-9][0-9]{0,11}\ (-|[1-9]?[0-9]|100)\ [01]\ (ok|failed)$ ]]; then
    set -- $line # four plain words, just checked
    tried=$1 base=$2 full=$3 result=$4
  fi
  was=$full
  # Remembered until a start above 10 %: a scheduled check may have seen the dip and sent the jobs to GitHub.
  if [ "$free" -lt 5 ]; then full=1; fi
  if { [ "$base" = - ] || [ $((base < 15)) != $((free < 15)) ] || [ $((base >= 5 && free < 5)) = 1 ] \
      || [ $((full == 1 && free > 10)) = 1 ] || [ $((free - base >= 5 || base - free >= 5)) = 1 ]; } \
    && [ $((now - tried >= 900 || tried > now)) = 1 ]; then
    # Noted before the try: without a note there is no try, so never two in a quarter hour.
    note "$now $base $full failed" || return 0
    timeout 30 gh api -X POST "repos/$REPO/actions/workflows/runners.yml/dispatches" -f ref=main >/dev/null 2>&1 || return 0
    next=$full; if [ "$free" -gt 10 ]; then next=0; fi
    note "$now $free $next ok"
  elif [ "$full" != "$was" ]; then
    note "$tried $base $full $result"
  fi
}
start_check 2>/dev/null || true
REPORTER
}

# Installs (again, on every run) the reporter, its settings and a timer that runs it every 5 minutes as the account
# running this command (the one logged in with gh), then sends a first reading. Never stops the command: the runners
# matter more than the reading.
install_disk_report() {
  local mount me tried=0 result ago service=factory-dev-disk state=$RUN_DIR/factory-dev-disk/launch
  say "Relevé de la place libre du serveur"
  me=$(id -un)
  # The first reading below starts the check, which proves this server may (issue #1003): only a start of the last
  # quarter hour is proof enough.
  read -r tried _ _ result 2>/dev/null < "$state" || result=""
  [[ "$tried" =~ ^[1-9][0-9]{0,11}$ ]] || tried=0
  ago=$(($(date +%s) - tried))
  if [ "$result" != ok ] || [ "$ago" -lt 0 ] || [ "$ago" -ge 900 ]; then rm -f "$state" 2>/dev/null || true; fi
  mount=$(root df -Pk "$(space_target)" 2>/dev/null | awk 'NR==2 { m=$6; for (i = 7; i <= NF; i++) m = m " " $i; print m }') || mount=""
  case "$mount" in /*) ;; *) warn "Je n'arrive pas à trouver le disque des runners : le panneau affichera « place libre inconnue »."; return 0 ;; esac
  if ! { root mkdir -p "$LIB_DIR" && root chown root:root "$LIB_DIR" && root chmod 755 "$LIB_DIR" \
    && disk_reporter | root tee "$LIB_DIR/disk-report.sh" >/dev/null && root chmod 755 "$LIB_DIR/disk-report.sh" \
    && printf 'MOUNT=%s\nREPO=%s\nVAR=%s\nTRACE=%s\nTMP=%s\nSTATE=%s\n' "$mount" "$FACTORY_REPO" "$DISK_VAR" "$TRACE_DIR" "$TMP_DIR" "$state" | root tee "$LIB_DIR/disk-report.conf" >/dev/null \
    && root chmod 644 "$LIB_DIR/disk-report.conf" \
    && printf '[Unit]\nDescription=Software factory: free space of the dev server\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=oneshot\nTimeoutStartSec=2min\nRuntimeDirectory=factory-dev-disk\nRuntimeDirectoryPreserve=yes\nUser=%s\nExecStart="%s/disk-report.sh"\n' \
      "$me" "$LIB_DIR" | root tee "$SYSTEMD_DIR/$service.service" >/dev/null \
    && printf '[Unit]\nDescription=Software factory: free space of the dev server, every 5 minutes\n\n[Timer]\nOnBootSec=1min\nOnUnitActiveSec=5min\n\n[Install]\nWantedBy=timers.target\n' \
      | root tee "$SYSTEMD_DIR/$service.timer" >/dev/null \
    && root chmod 644 "$SYSTEMD_DIR/$service.service" "$SYSTEMD_DIR/$service.timer" \
    && root systemctl daemon-reload \
    && root systemctl enable --now "$service.timer" >/dev/null; }; then
    warn "Le relevé de la place libre n'a pas pu être mis en place : le panneau affichera « place libre inconnue ». Relancez la commande plus tard."
    return 0
  fi
  # The first reading goes through the service itself, as the timer will run it (its account, without the terminal's
  # variables): a GitHub login that only works in this terminal is caught now, not after 30 minutes of silence.
  if root systemctl start "$service.service" >/dev/null 2>&1; then
    ok "La place libre du serveur est envoyée à la factory toutes les 5 minutes"
    read -r _ _ _ result 2>/dev/null < "$state" || result=""
    [ "$result" = ok ] || warn "Le serveur n'a pas pu lancer le contrôle de la factory : le bandeau de place du panneau peut avoir plusieurs heures de retard. Relancez la commande ; si ce message revient, renouvelez la connexion GitHub du serveur (gh auth login), puis relancez-la."
  else
    warn "La place libre n'a pas pu être envoyée : le panneau affichera « place libre inconnue » jusqu'à ce que la connexion GitHub du serveur soit renouvelée (gh auth login) et la commande relancée."
  fi
}

# ---- Ménage (issue #749) ------------------------------------------------------------------------
# The server cleans a closed list of places by itself (each night from 2 to 6, and under 15 % free space), as the
# code account and as the key account, never as root nor as the owner. Everything that decides and removes is the
# module server-cleanup.mjs; this command only installs it (root's), writes one settings file per account (root's),
# the timers, and starts them once the owner saw the dry run and answered « oui ». Nothing here stops the command.

# Set up once per run (CLEANUP_DONE), for the accounts that exist and have their trace folder (CLEANUP_SUBS, among
# « code » and « keys »), with the version of the module's list (CLEANUP_VERSION) and the approved one (CLEANUP_APPROVED).
CLEANUP_DONE=""
CLEANUP_SUBS=""
CLEANUP_VERSION=0
CLEANUP_APPROVED=0
# 1 once this run wrote the settings files and the units (they are written again at its end, with the runners it added).
CLEANUP_OK=0
# The question, word for word as the owner is told to expect it.
CLEANUP_QUESTION="Activer le ménage automatique ?"
# The runners found on the server (« <dir> TAB <owner> TAB <repo> » lines) and the repo names of all of them.
CLEANUP_RUNNERS=""
CLEANUP_REPOS=""
# false when a runner of the server runs projects it cannot name (organisation runner): see find_cleanup_runners.
CLEANUP_REPOS_COMPLETE=false

# The account that cleans as « code » or as « keys ».
cleanup_account() { if [ "$1" = code ]; then printf '%s' "$RUNNER_USER"; else printf '%s' "$KEY_USER"; fi; }

# A size in KB as the owner reads it: « 350 Mo » under 1 Go, « 3,2 Go » from there.
in_size() { if [ "$1" -lt 1048576 ]; then printf '%d Mo' $((($1 + 512) / 1024)); else in_go "$1"; fi; }

# The list version the owner approved (0: never), from root's file.
cleanup_approved() {
  local a
  a=$(root cat "$LIB_DIR/cleanup-approved" 2>/dev/null | head -1) || a=""
  case "$a" in ''|*[!0-9]*) printf 0 ;; *) printf '%d' $((10#$a)) ;; esac
}

# What the setup needs is there: jq, the system's node, and at least one of the two accounts. On a new server the
# accounts only exist once the runners are added: the setup is then tried again at the end of the run.
cleanup_ready() {
  command -v jq >/dev/null 2>&1 || return 1
  root test -x "$NODE_BIN" || return 1
  id "$RUNNER_USER" >/dev/null 2>&1 || id "$KEY_USER" >/dev/null 2>&1
}

# Makes sure the installed module is the pinned one (downloaded into root's folder, checked, then installed as root's,
# read-only for the accounts, when it is not), then asks it its list version.
# A module that cannot be downloaded or does not match is never installed: the cleanup stays as it was.
install_cleanup() {
  local tmp="$STATE_DIR/server-cleanup.mjs" sum acct v
  sum=$(root sha256sum "$LIB_DIR/server-cleanup.mjs" 2>/dev/null | awk '{ print $1 }') || sum=""
  if [ "$sum" != "$CLEANUP_SHA256" ]; then install_cleanup_module || return 1; fi
  # The list version is the module's own, asked of it as an account that cleans (never a constant of this script).
  if id "$RUNNER_USER" >/dev/null 2>&1; then acct=$RUNNER_USER; else acct=$KEY_USER; fi
  v=$(as_user "$acct" "$NODE_BIN" "$LIB_DIR/server-cleanup.mjs" version 2>/dev/null | head -1) || v=""
  case "$v" in
    ''|*[!0-9]*) warn "Le programme du ménage automatique ne répond pas comme prévu : le ménage reste comme avant. Relancez la commande plus tard."; return 1 ;;
  esac
  CLEANUP_VERSION=$((10#$v))
}

# The download and install of the module itself, when the installed one is not the pinned one.
install_cleanup_module() {
  local tmp="$STATE_DIR/server-cleanup.mjs" sum
  root rm -f "$tmp"
  if ! root curl -fsSL -o "$tmp" "$CLEANUP_URL" 2>/dev/null; then
    root rm -f "$tmp"
    warn "Le programme du ménage automatique n'a pas pu être téléchargé : le ménage reste comme avant. Relancez la commande plus tard."
    return 1
  fi
  sum=$(root sha256sum "$tmp" 2>/dev/null | awk '{ print $1 }') || sum=""
  if [ "$sum" != "$CLEANUP_SHA256" ]; then
    root rm -f "$tmp"
    warn "Le programme du ménage automatique téléchargé n'est pas celui attendu par cette commande : je ne l'installe pas, le ménage reste comme avant. Relancez la commande plus tard."
    return 1
  fi
  if ! { root mkdir -p "$LIB_DIR" && root chown root:root "$LIB_DIR" && root chmod 755 "$LIB_DIR" \
    && root install -m 644 -o root -g root "$tmp" "$LIB_DIR/server-cleanup.mjs"; }; then
    root rm -f "$tmp"
    warn "Le programme du ménage automatique n'a pas pu être installé : le ménage reste comme avant. Relancez la commande plus tard."
    return 1
  fi
  root rm -f "$tmp"
}

# The trace folder of the account « $1 » cleaning as $2: made by root in root's folder, then given to the account
# alone (never -R). Root never writes inside, nor through a link put in its place: such a folder leaves that account
# out of the cleanup.
cleanup_trace_dir() {
  local d="$TRACE_DIR/$1"
  if root test -L "$d" || { root test -e "$d" && ! root test -d "$d"; }; then
    warn "Le dossier de suivi du ménage du compte $2 a été remplacé par autre chose qu'un dossier : je n'y touche pas, et ce compte n'a pas de ménage automatique. Signalez-le."
    return 1
  fi
  if ! root test -e "$d"; then root mkdir "$d" || return 1; fi
  root chmod 755 "$d" && root chown -h "$2": "$d"
}

# Every runner of the server, in CLEANUP_RUNNERS and CLEANUP_REPOS: the « .runner » files root finds where runners
# live, the shared copy aside. A runner whose repo name is not a plain name is left out of the cleanup (it keeps
# everything); a forged « .runner » can only add a name, so keep more. A runner of an organisation (its address has
# no repo part) is kept with no repo of its own. Either way the projects it runs cannot be named: CLEANUP_REPOS_COMPLETE
# is then false and no work folder anywhere counts as left by a project gone.
find_cleanup_runners() {
  local f d url path repo owner
  # A runner's folder is found once per scanned folder above it (its runner home is under /home): listed once.
  local -A seen=()
  CLEANUP_RUNNERS=""
  CLEANUP_REPOS=""
  CLEANUP_REPOS_COMPLETE=true
  # shellcheck disable=SC2086
  while IFS= read -r -d '' f; do
    case "$f" in *$'\n'*|*$'\t'*|"${SHARED_DIR%/}"/*) continue ;; esac
    d=${f%/.runner}
    [ -z "${seen[$d]:-}" ] || continue
    seen[$d]=1
    url=$(runner_field "$d" gitHubUrl)
    path=${url#*://}
    path=${path#*/}
    owner=$(root stat -c %U "$d" 2>/dev/null) || owner=""
    if [[ "$url" == *://*/* && "$path" =~ ^[A-Za-z0-9._-]+/?$ ]]; then
      CLEANUP_REPOS_COMPLETE=false
      CLEANUP_RUNNERS+="$d"$'\t'"$owner"$'\t'$'\n'
      continue
    fi
    repo=${path#*/}
    if [[ "$path" != */* || "$path" == enterprises/* || ! "$repo" =~ ^[A-Za-z0-9._-]+$ ]]; then
      CLEANUP_REPOS_COMPLETE=false
      continue
    fi
    CLEANUP_RUNNERS+="$d"$'\t'"$owner"$'\t'"$repo"$'\n'
    CLEANUP_REPOS+="$repo"$'\n'
  done < <(root find "$RUNNER_HOME" "$KEY_HOME" $SCAN_DIRS -maxdepth 6 -name .runner -type f -print0 2>/dev/null || true)
}

# The home of account $1 (/home/<account> when the system does not say).
cleanup_home() {
  local home
  home=$(getent passwd "$1" 2>/dev/null | cut -d: -f6) || home=""
  case "$home" in /*) printf '%s' "$home" ;; *) printf '/home/%s' "$1" ;; esac
}

# The runner folders of account $1 found by find_cleanup_runners, one per line.
cleanup_runner_dirs() { printf '%s' "$CLEANUP_RUNNERS" | awk -F'\t' -v a="$1" 'NF == 3 && $2 == a { print $1 }'; }

# Writes stdin to settings file $1 of group $2: a temporary file beside it, made by root already closed to everyone,
# then given to root and the group (640), then renamed onto the target. The file is never readable by others.
write_conf_file() {
  root rm -f "$1.tmp" && root bash -c 'umask 077 && cat > "$1"' _ "$1.tmp" && root chown root:"$2" "$1.tmp" \
    && root chmod 640 "$1.tmp" && root_rename "$1.tmp" "$1"
}

# Writes the settings file of each account in CLEANUP_SUBS, with approved list version $1: root's, readable by the
# account's group only.
write_cleanup_confs() {
  local sub acct group home runners repos json f disk
  repos=$(printf '%s' "$CLEANUP_REPOS" | jq -Rn '[inputs | select(length > 0)] | unique') || return 1
  for sub in $CLEANUP_SUBS; do
    acct=$(cleanup_account "$sub")
    group=$(id -gn "$acct" 2>/dev/null) || group=$acct
    home=$(cleanup_home "$acct")
    if [ "$sub" = code ]; then disk=$(nearest "$RUNNER_HOME"); else disk=$(nearest "$KEY_HOME"); fi
    runners=$(printf '%s' "$CLEANUP_RUNNERS" | jq -Rn --arg acct "$acct" \
      '[inputs | split("\t") | select(length == 3 and .[1] == $acct) | { dir: .[0], repo: (if .[2] == "" then null else .[2] end) }] | unique_by(.dir)') || return 1
    json=$(jq -n --arg account "$acct" --argjson approved "$1" --arg home "$home" --argjson runners "$runners" \
      --argjson installedRepos "$repos" --argjson installedReposComplete "${CLEANUP_REPOS_COMPLETE:-false}" --arg traceDir "$TRACE_DIR/$sub" --arg disk "$disk" --arg machineLock "$MACHINE_LOCK" \
      --arg procDir "$PROC_DIR" --arg tmpDir "$TMP_DIR" \
      '{ $account, $approved, $home, $runners, $installedRepos, $installedReposComplete, $traceDir, $disk, $machineLock, $procDir, $tmpDir, mounts: "/proc/self/mounts" }') || return 1
    f="$LIB_DIR/cleanup-$sub.json"
    printf '%s\n' "$json" | write_conf_file "$f" "$group" || return 1
  done
}

# The folders the cleanup of account $1 (« $2 »: code or keys) may write in: its home, its trace folder, /tmp (its
# leftovers of tests, issue #931) and its runner folders outside its home, one « ReadWritePaths=-<path> » line each (« - »: a folder gone since is no error). A path
# systemd would read otherwise (spaces, quotes, « % ») is left read-only: the cleanup then only notes errors there.
cleanup_writable() {
  local home p
  home=$(cleanup_home "$1")
  { printf '%s\n%s\n%s\n' "$home" "$TRACE_DIR/$2" "$TMP_DIR"; cleanup_runner_dirs "$1" | awk -v h="$home/" 'index($0, h) != 1'; } \
    | while IFS= read -r p; do
      if [[ "$p" =~ ^/[A-Za-z0-9._/@+-]+$ ]]; then printf 'ReadWritePaths=-%s\n' "$p"; fi
    done
}

# The two units of each account in CLEANUP_SUBS: a oneshot service that runs one tick of the module as that account
# (never root), sandboxed by the system (read-only everywhere but the account's own folders, no right to gain, no
# capability), and its timer, every 15 minutes. No ProtectProc=invisible: the module reads /proc for its own jobs. No
# PrivateTmp: it would hide the real /tmp, whose leftovers the module removes (issue #931).
cleanup_units() {
  local sub acct writable
  for sub in $CLEANUP_SUBS; do
    acct=$(cleanup_account "$sub")
    writable=$(cleanup_writable "$acct" "$sub") || return 1
    { printf '[Unit]\nDescription=Software factory: cleanup of the dev server (%s)\n\n[Service]\nType=oneshot\nUser=%s\nExecStart="%s" "%s/server-cleanup.mjs" tick "%s/cleanup-%s.json"\nTimeoutStartSec=2h\nNice=19\nIOSchedulingClass=idle\nNoNewPrivileges=yes\n' \
        "$sub" "$acct" "$NODE_BIN" "$LIB_DIR" "$LIB_DIR" "$sub"
      printf 'ProtectSystem=strict\nProtectHome=read-only\nCapabilityBoundingSet=\nRestrictSUIDSGID=yes\nProtectKernelTunables=yes\nProtectKernelModules=yes\nLockPersonality=yes\n'
      printf '%s\n' "$writable"
    } | root tee "$SYSTEMD_DIR/factory-dev-cleanup-$sub.service" >/dev/null || return 1
    printf '[Unit]\nDescription=Software factory: cleanup of the dev server (%s), every 15 minutes\n\n[Timer]\nOnBootSec=5min\nOnUnitActiveSec=15min\n\n[Install]\nWantedBy=timers.target\n' \
      "$sub" | root tee "$SYSTEMD_DIR/factory-dev-cleanup-$sub.timer" >/dev/null || return 1
    root chmod 644 "$SYSTEMD_DIR/factory-dev-cleanup-$sub.service" "$SYSTEMD_DIR/factory-dev-cleanup-$sub.timer" || return 1
  done
  root systemctl daemon-reload
}

# Starts the timers of the accounts set up (« on »), or stops both (« off », failures ignored). An account left out
# of this run's setup has its timer stopped either way.
cleanup_timers() {
  local sub
  for sub in code keys; do
    if [ "$1" = on ] && [[ " $CLEANUP_SUBS " == *" $sub "* ]]; then
      root systemctl enable --now "factory-dev-cleanup-$sub.timer" >/dev/null || warn "Le ménage automatique du compte $(cleanup_account "$sub") n'a pas pu être lancé. Relancez la commande plus tard."
    else
      root systemctl disable --now "factory-dev-cleanup-$sub.timer" >/dev/null 2>&1 || true
    fi
  done
}

# The owner's own duplicates (old browsers and vulnerability bases of his account), measured read-only as himself.
# The cleanup never touches them: they are only shown.
cleanup_owner_line() {
  local m b
  if [ "$(id -u)" = 0 ]; then
    echo "  La commande tourne en administrateur : je ne mesure pas les anciennes versions gardées dans votre propre compte."
    return 0
  fi
  case "${HOME:-}" in /*) ;; *) return 0 ;; esac
  m=$("$NODE_BIN" "$LIB_DIR/server-cleanup.mjs" measure-owner "$HOME" 2>/dev/null) || m=""
  b=$(printf '%s' "$m" | jq -r '.bytes | numbers | floor' 2>/dev/null) || b=""
  case "$b" in ''|*[!0-9]*) return 0 ;; esac
  if [ "$b" -gt 0 ]; then
    echo "  Dans votre propre compte, d'anciennes versions de navigateurs de test et de bases de vulnérabilités prennent $(in_size $((b / 1024))) : le ménage n'y touche jamais, c'est à vous de voir."
  fi
}

# Shows what a pass would remove today (the dry run of each account, by place, then the total) and asks the owner.
# Only « oui » approves the module's list version; a dry run that fails approves nothing.
cleanup_dry_run_and_ask() {
  local sub acct out all="" lines total=0 since bytes label kb new reasons
  if [ "$CLEANUP_APPROVED" -ge "$CLEANUP_VERSION" ]; then
    cleanup_timers on
    ok "Le ménage automatique est en marche (chaque nuit, et quand la place libre passe sous 15 %)"
    return 0
  fi
  for sub in $CLEANUP_SUBS; do
    acct=$(cleanup_account "$sub")
    out=$(as_user "$acct" "$NODE_BIN" "$LIB_DIR/server-cleanup.mjs" dry-run "$LIB_DIR/cleanup-$sub.json" 2>/dev/null) || out=""
    if ! printf '%s' "$out" | jq -e '.locations | type == "array"' >/dev/null 2>&1; then
      warn "L'essai à blanc du ménage automatique n'a pas marché : je ne vous pose pas la question, rien n'est changé. Relancez la commande plus tard."
      if [ "$CLEANUP_APPROVED" = 0 ]; then cleanup_timers off; else cleanup_timers on; fi
      return 0
    fi
    all+="$out"$'\n'
  done
  # One line per place with something to remove, in the list's order, both accounts added up: « since TAB bytes TAB label ».
  lines=$(printf '%s' "$all" | jq -rs '
    [ .[].locations[]? | select(type == "object")
      | { label: (.label | tostring | gsub("[[:cntrl:]]"; " ")), since: ((.since | numbers) // 1 | floor),
          bytes: ((.bytes | numbers) // 0 | floor), count: ((.count | numbers) // 0) } ]
    | reduce .[] as $x ({ order: [], by: {} };
        if .by[$x.label] then .by[$x.label].bytes += $x.bytes | .by[$x.label].count += $x.count
        else .order += [$x.label] | .by[$x.label] = $x end)
    | .by as $by | .order[] | $by[.] | select(.bytes > 0 or .count > 0) | "\(.since)\t\(.bytes)\t\(.label)"') || lines=""
  reasons=$(printf '%s' "$all" | jq -rs '[ .[].skipped[]?.reason? | strings ] | unique | join(" ")') || reasons=""
  say "Ménage automatique du serveur"
  echo "  Il enlève seulement des fichiers que les runners laissent derrière eux, sous les comptes des runners (jamais en"
  echo "  administrateur ni dans votre compte), chaque nuit entre 2 h et 6 h et quand la place libre passe sous 15 %."
  if [ -z "$lines" ]; then
    echo "  Essai à blanc : aujourd'hui, il n'y aurait rien à enlever."
  else
    echo "  Essai à blanc (rien n'a été enlevé), voici ce qu'il enlèverait aujourd'hui :"
    while IFS=$'\t' read -r since bytes label; do
      [ -n "$label" ] || continue
      case "$since$bytes" in ''|*[!0-9]*) continue ;; esac
      kb=$((bytes / 1024))
      total=$((total + kb))
      new=""
      if [ "$since" -gt "$CLEANUP_APPROVED" ] && [ "$CLEANUP_APPROVED" -gt 0 ]; then new=" (nouveau)"; fi
      printf '    - %s%s : %s\n' "$label" "$new" "$(in_size "$kb")"
    done <<EOF
$lines
EOF
    echo "  En tout : $(in_size "$total")"
  fi
  case " $reasons " in *" busy "*) echo "  Un runner travaillait pendant l'essai : ses dossiers seront regardés plus tard." ;; esac
  case " $reasons " in *" noatime "*) echo "  Ce disque ne note pas quand un fichier sert : les outils, navigateurs et bases n'y sont jamais enlevés." ;; esac
  cleanup_owner_line
  if ask_yes "$CLEANUP_QUESTION Répondez « oui » pour l'activer (pour l'arrêter plus tard : relancez la commande avec --sans-menage) :"; then
    if ! { printf '%s\n' "$CLEANUP_VERSION" | root tee "$LIB_DIR/cleanup-approved" >/dev/null \
      && root chown root:root "$LIB_DIR/cleanup-approved" && root chmod 644 "$LIB_DIR/cleanup-approved" \
      && write_cleanup_confs "$CLEANUP_VERSION"; }; then
      warn "Le ménage automatique n'a pas pu être activé. Relancez la commande plus tard."
      return 0
    fi
    CLEANUP_APPROVED=$CLEANUP_VERSION
    cleanup_timers on
    ok "Ménage automatique activé : le premier passage aura lieu la nuit prochaine, entre 2 h et 6 h, ou plus tôt seulement si la place libre passe sous 15 %"
  elif [ "$CLEANUP_APPROVED" = 0 ]; then
    cleanup_timers off
    ok "Le ménage automatique reste arrêté : rien ne sera enlevé"
  else
    cleanup_timers on
    ok "Le ménage automatique continue avec la liste que vous aviez acceptée, sans les nouveautés"
  fi
}

# Sets the cleanup up (once per run): module, settings files, timers, then the dry run and the question. « last »: the
# last chance of this run, which says why it could not be done. Never stops the command.
setup_cleanup() {
  local sub acct
  if [ -n "$CLEANUP_DONE" ]; then
    # The runners this run added (after the setup) join the settings files and the units' writable folders.
    if [ "${1:-}" = last ] && [ "$CLEANUP_OK" = 1 ]; then
      find_cleanup_runners
      if ! { write_cleanup_confs "$CLEANUP_APPROVED" && cleanup_units; }; then
        warn "Les runners ajoutés n'ont pas pu être ajoutés au ménage automatique : ils le seront à la prochaine relance de la commande."
      fi
    fi
    return 0
  fi
  if ! cleanup_ready; then
    if [ "${1:-}" = last ]; then warn "Le ménage automatique n'a pas pu être préparé sur ce serveur. Relancez la commande plus tard."; fi
    return 0
  fi
  CLEANUP_DONE=1
  install_cleanup || return 0
  CLEANUP_APPROVED=$(cleanup_approved)
  if ! { root mkdir -p "$TRACE_DIR" && ! root test -L "$TRACE_DIR" && root chown -h root:root "$TRACE_DIR" && root chmod 755 "$TRACE_DIR"; }; then
    warn "Le dossier de suivi du ménage automatique n'a pas pu être préparé : le ménage reste comme avant."
    return 0
  fi
  CLEANUP_SUBS=""
  for sub in code keys; do
    acct=$(cleanup_account "$sub")
    id "$acct" >/dev/null 2>&1 || continue
    if cleanup_trace_dir "$sub" "$acct"; then CLEANUP_SUBS+="$sub "; fi
  done
  CLEANUP_SUBS=${CLEANUP_SUBS% }
  find_cleanup_runners
  if [ -z "$CLEANUP_SUBS" ] || ! write_cleanup_confs "$CLEANUP_APPROVED" || ! cleanup_units; then
    warn "Le ménage automatique n'a pas pu être préparé : il reste comme avant. Relancez la commande plus tard."
    return 0
  fi
  CLEANUP_OK=1
  cleanup_dry_run_and_ask
}

# The off switch (--sans-menage): the approval back to 0 in root's file and in each settings file, both timers
# and any running pass stopped. Nothing is removed, no runner touched.
cleanup_off() {
  local sub f json group
  say "Arrêt du ménage automatique"
  if ! { root mkdir -p "$LIB_DIR" && printf '0\n' | root tee "$LIB_DIR/cleanup-approved" >/dev/null \
    && root chown root:root "$LIB_DIR/cleanup-approved" && root chmod 644 "$LIB_DIR/cleanup-approved"; }; then
    die "Le ménage automatique n'a pas pu être arrêté. Relancez la commande avec --sans-menage."
  fi
  for sub in code keys; do
    root systemctl disable --now "factory-dev-cleanup-$sub.timer" >/dev/null 2>&1 || true
    # A pass running at this moment stops too.
    root systemctl stop "factory-dev-cleanup-$sub.service" >/dev/null 2>&1 || true
    f="$LIB_DIR/cleanup-$sub.json"
    if command -v jq >/dev/null 2>&1 && root test -f "$f"; then
      json=$(root cat "$f" 2>/dev/null | jq -c '.approved = 0' 2>/dev/null) || json=""
      group=$(root stat -c %G "$f" 2>/dev/null) || group=root
      if [ -n "$json" ]; then printf '%s\n' "$json" | write_conf_file "$f" "$group" || true; fi
    fi
  done
  ok "Le ménage automatique est arrêté : rien ne sera plus enlevé. Pour le remettre, relancez la commande avec le nom d'un projet et répondez « oui »."
}

# The name and folder of key runner number $1 (« <host>-<project>-cles », then « …-cles-2 »).
key_name() { if [ "$1" = 1 ]; then printf '%scles' "$PREFIX"; else printf '%scles-%s' "$PREFIX" "$1"; fi; }
key_dir() { if [ "$1" = 1 ]; then printf '%s/%s-cles' "$KEY_HOME" "$SLUG"; else printf '%s/%s-cles-%s' "$KEY_HOME" "$SLUG" "$1"; fi; }

# The key runner of the project on this server, owned and started by the key account: added once, then kept and started
# on boot. Then the project's other runners of that family on this server go (issue #792: two runners per project, one
# for the code, one for the keys): drop_family_extras.
ensure_key_runners() {
  say "Runners des clés de $REPO (compte séparé)"
  local n name dir here id labels status busy
  KEYS_HERE=0
  for n in $(seq 1 "$WANTED_KEYS"); do
    name=$(key_name "$n"); dir=$(key_dir "$n")
    here=$(local_dir "$name")
    if on_github "$name" && [ -n "$here" ]; then
      ok "Runner des clés $name déjà là, je le garde"
      start_on_boot "$here"
      KEYS_HERE=$((KEYS_HERE + 1))
      continue
    fi
    if on_github "$name"; then
      warn "Un runner $name existe chez GitHub mais pas sur ce serveur : je n'y touche pas"
      continue
    fi
    # Only a runner the plan counted for the space check is added (PLAN, its « key-add » lines): never one more.
    printf '%s\n' "$PLAN" | awk -F'\t' -v n="$name" '$1 == "key-add" && $2 == n { found = 1 } END { exit !found }' \
      || die "Le runner des clés $name n'était pas prévu au début de la commande : rien de plus n'a été ajouté. Relancez la commande."
    # A folder left by an install cut halfway: no runner on GitHub uses it.
    if exists "$dir"; then remove_unit "$dir"; root rm -rf "$dir"; fi
    add_runner "$KEY_USER" "$name" "$dir" --no-default-labels --labels "$KEY_LABEL"
    start_on_boot "$dir"
    KEYS_HERE=$((KEYS_HERE + 1))
    CHANGED=1
  done
  RUNNER_LIST=$(list_runners)
  drop_family_extras
}

# The deploy runner of the project on this server (issue #868), owned and started by its deploy account: added once,
# then kept and started on boot. A project whose « Déployer » command was removed keeps it as it is.
ensure_deploy_runner() {
  [ "$DEPLOY_WANTED" = 1 ] || return 0
  say "Runner de mise en ligne de $REPO (compte à part)"
  local name dir here
  name=$(deploy_name); dir=$(deploy_dir)
  here=$(local_dir "$name")
  if on_github "$name" && [ -n "$here" ]; then
    ok "Runner de mise en ligne $name déjà là, je le garde"
    start_on_boot "$here"
    return
  fi
  if on_github "$name"; then
    warn "Un runner $name existe chez GitHub mais pas sur ce serveur : je n'y touche pas"
    return
  fi
  printf '%s\n' "$PLAN" | awk -F'\t' -v n="$name" '$1 == "deploy-add" && $2 == n { found = 1 } END { exit !found }' \
    || die "Le runner de mise en ligne $name n'était pas prévu au début de la commande : rien de plus n'a été ajouté. Relancez la commande."
  if exists "$dir"; then remove_unit "$dir"; root rm -rf "$dir"; fi
  add_runner "$DEPLOY_USER" "$name" "$dir" --no-default-labels --labels "$DEPLOY_LABEL"
  start_on_boot "$dir"
  CHANGED=1
  RUNNER_LIST=$(list_runners)
}

# The project's other runners of the key family on this server (issue #792): a second key runner, an old light runner
# of earlier versions. Their folders were open to their own account only, or to the code account: nothing of them is
# moved or kept; one busy with a job stays until the next run. Run before the room is checked (issue #798: an old
# light runner holds a full copy of the runner software, which its removal gives back), and again after the key
# runners are added.
drop_family_extras() {
  local n id name labels status busy dir wanted=""
  for n in $(seq 1 "$WANTED_KEYS"); do wanted="$wanted $(key_name "$n")"; done
  # The list comes on fd 3: the commands inside the loop keep the terminal as their input.
  while read -r id name labels status busy <&3; do
    [ -n "$id" ] || continue
    own_family "$name" || continue
    case " $wanted " in *" $name "*) continue ;; esac
    dir=$(local_dir "$name")
    extras_heading
    if [ -z "$dir" ]; then
      warn "Runner en trop $name pas sur ce serveur : je le laisse chez GitHub"
      continue
    fi
    if [ "$busy" = true ]; then
      warn "Runner en trop $name occupé par une tâche : je le laisse, relancez la commande un peu plus tard pour le retirer"
      continue
    fi
    remove_runner "$id" "$name" "$dir" "Runner en trop $name retiré (un seul runner des clés par projet)"
  done 3<<EOF
$RUNNER_LIST
EOF
  RUNNER_LIST=$(list_runners)
}

# Issue #798: what is too many goes before the room is checked, so that the room it gives back is counted (the check
# reads the disk afterwards): runners of an install that failed halfway, code runners beyond the one wanted, and the
# project's other runners of the key family. Nothing is added here; one busy with a job stays until the next run.
drop_extras() {
  local action a b c
  EXTRAS_SAID=0
  RUNNER_LIST=$(list_runners)
  # The plan comes on fd 3: the commands inside the loop keep the terminal as their input.
  while IFS='	' read -r action a b c <&3; do
    case "$action" in
      prune) extras_heading; gh api -X DELETE "repos/$REPO/actions/runners/$a" >/dev/null
             warn "Runner $b retiré chez GitHub : hors ligne, il n'avait plus de dossier sur ce serveur"; CHANGED=1 ;;
      drop) extras_heading; remove_runner "$a" "$b" "$c" "Runner en trop $b retiré (un seul runner de code par projet)" ;;
    esac
  done 3<<EOF
$(plan_runners)
EOF
  RUNNER_LIST=$(list_runners)
  drop_family_extras
  EXTRAS_SAID=1
}

# The heading of drop_extras, shown once and only when it has something to say (EXTRAS_SAID: 1 once shown, and after
# drop_extras, so that drop_family_extras says nothing more under another heading).
EXTRAS_SAID=1
extras_heading() {
  [ "$EXTRAS_SAID" = 1 ] && return 0
  say "Runners en trop de $REPO"
  EXTRAS_SAID=1
}

# The number of this project's runners that are on this server now (GitHub's list as it is, each with its folder
# here): what the last message counts, a busy one too many included.
runners_here() {
  local id name labels status busy n=0
  while read -r id name labels status busy <&3; do
    [ -n "$id" ] || continue
    [ -z "$(local_dir "$name")" ] || n=$((n + 1))
  done 3<<EOF
$(list_runners)
EOF
  printf '%d' "$n"
}

# Proves the separation before saying it is ready: the key account is isolated, shares no group with the code account,
# and the code account can neither read, write nor enter the key account's folder and its runners' folders.
verify_separation() {
  say "Vérification de la séparation des deux comptes"
  local n dir paths=$KEY_HOME m
  isolated "$KEY_USER" || die "Le compte des clés a trop de droits sur ce serveur (administrateur ou accès à vos fichiers) : les clés ne seraient pas à l'abri. Demandez à la personne qui gère le serveur de le supprimer, puis relancez la commande."
  if shares_group "$KEY_USER" "$RUNNER_USER"; then
    die "Le compte des clés partage des droits avec le compte qui fait tourner le code des projets : les clés ne seraient pas à l'abri. Demandez à la personne qui gère le serveur de le supprimer, puis relancez la commande."
  fi
  isolated "$RUNNER_USER" || die "Le compte qui fait tourner le code des projets a des droits d'administrateur sur ce serveur : il pourrait ouvrir les clés. Demandez à la personne qui gère le serveur de lui retirer ces droits, puis relancez la commande."
  # Control: the code account can look into its own folder. Otherwise its failures below would prove nothing.
  as_user "$RUNNER_USER" test -r "$RUNNER_HOME" 2>/dev/null || die "Je n'arrive pas à faire la vérification avec le compte qui fait tourner le code des projets : je ne peux pas prouver que les clés sont à l'abri, je m'arrête. Relancez la commande ; si ce message revient, demandez de l'aide à la personne qui gère le serveur."
  for n in $(seq 1 "$WANTED_KEYS"); do
    dir=$(local_dir "$(key_name "$n")")
    if [ -n "$dir" ]; then paths="$paths
$dir"; fi
  done
  # The list comes on fd 3: sudo and runuser inside the loop never eat it.
  while IFS= read -r dir <&3; do
    [ -n "$dir" ] || continue
    for m in r w x; do
      if as_user "$RUNNER_USER" test "-$m" "$dir" 2>/dev/null; then
        die "Le compte qui fait tourner le code des projets peut entrer dans le dossier des clés : les clés ne seraient pas à l'abri, je m'arrête. Relancez la commande ; si ce message revient, demandez de l'aide à la personne qui gère le serveur."
      fi
    done
  done 3<<EOF
$paths
EOF
  verify_deploy_separation
  verify_shared_copy
  ok "Séparation vérifiée : le compte du code ne peut pas entrer chez le compte des clés, et aucun ne peut changer le logiciel des runners"
}

# Issue #868: the deploy account is isolated, shares no group with another account of the factory, and neither the code
# account, the key account nor another project's deploy account can read, write or enter its home and runner folder.
verify_deploy_separation() {
  [ "$DEPLOY_WANTED" = 1 ] || return 0
  local u dir m paths
  deploy_account_ok "$DEPLOY_USER" || die "Le compte de mise en ligne $DEPLOY_USER a trop de droits ou partage des droits avec un autre compte de la factory : ses clés ne seraient pas à l'abri. Demandez à la personne qui gère le serveur de le supprimer, puis relancez la commande."
  paths="$DEPLOY_ROOT/$DEPLOY_USER
$DEPLOY_HOME"
  dir=$(local_dir "$(deploy_name)")
  if [ -n "$dir" ]; then paths="$paths
$dir"; fi
  for u in "$RUNNER_USER" "$KEY_USER" $(other_deploy_users); do
    id "$u" >/dev/null 2>&1 || continue
    # The list comes on fd 3: sudo and runuser inside the loop never eat it.
    while IFS= read -r dir <&3; do
      [ -n "$dir" ] || continue
      for m in r w x; do
        if as_user "$u" test "-$m" "$dir" 2>/dev/null; then
          die "Le compte $u peut entrer dans le dossier du compte de mise en ligne : les clés de mise en ligne ne seraient pas à l'abri, je m'arrête. Relancez la commande ; si ce message revient, demandez de l'aide à la personne qui gère le serveur."
        fi
      done
    done 3<<EOF
$paths
EOF
  done
  ok "Séparation vérifiée : aucun autre compte du serveur (code, clés, mise en ligne d'un autre projet) ne peut entrer chez le compte de mise en ligne $DEPLOY_USER"
}

# Proves that neither account can change the shared copy, nor the software of this project's runners linked to it:
# a job could otherwise rewrite the program every runner of the server runs. Skipped while there is no shared copy.
verify_shared_copy() {
  local copy n user dir dirs p paths
  copy=$(shared_copy)
  root test -e "$copy/bin/Runner.Listener" || return 0
  for user in "$RUNNER_USER" "$KEY_USER"; do
    # Control: the account can read the shared copy. Otherwise its failures below would prove nothing.
    as_user "$user" test -r "$copy/bin/Runner.Listener" 2>/dev/null || die "Je n'arrive pas à faire la vérification du logiciel partagé des runners avec le compte $user : je ne peux pas prouver qu'une tâche ne peut pas le modifier, je m'arrête. Relancez la commande ; si ce message revient, demandez de l'aide à la personne qui gère le serveur."
    dirs=""
    paths="$SHARED_DIR
$copy
$copy/bin
$copy/bin/Runner.Listener"
    if [ "$user" = "$RUNNER_USER" ]; then
      for n in $(seq 1 "$WANTED"); do dirs="$dirs
$RUNNER_HOME/$SLUG-$n"; done
    else
      for n in $(seq 1 "$WANTED_KEYS"); do dirs="$dirs
$(local_dir "$(key_name "$n")")"; done
    fi
    while IFS= read -r dir <&4; do
      if [ -n "$dir" ] && on_current "$dir"; then paths="$paths
$dir/bin
$dir/bin/Runner.Listener"; fi
    done 4<<EOF
$dirs
EOF
    # The list comes on fd 3: sudo and runuser inside the loop never eat it.
    while IFS= read -r p <&3; do
      [ -n "$p" ] || continue
      if as_user "$user" test -w "$p" 2>/dev/null; then
        die "La copie partagée du logiciel des runners pourrait être modifiée par une tâche : je m'arrête. Relancez la commande ; si ce message revient, demandez de l'aide à la personne qui gère le serveur."
      fi
    done 3<<EOF
$paths
EOF
  done
}

# ---- Une seule commande à la fois (issue #748) --------------------------------------------------
# Two runs on one server would switch the same runners, or delete the shared copy the other one is linking to. The lock
# is a file of root's folder, held (flock) by a root process for as long as this script runs: that process reads a pipe
# only this script holds, so the lock goes when the script ends, however it ends (Ctrl-C, lost connection, error).
take_run_lock() {
  local got
  root mkdir -p "$STATE_DIR"
  root chmod 700 "$STATE_DIR"
  # The coprocess never ends before this script: « held » or « taken » is always there to read. Bash keeps its pipe
  # out of every program this script starts (close-on-exec), so none of them can hold the lock after the script ends.
  coproc RUN_LOCK {
    root flock -n "$STATE_DIR/run.lock" bash -c 'echo held; read -r _ || true' 2>/dev/null || true
    echo taken
    read -r _ || true
  }
  read -r got <&"${RUN_LOCK[0]}" || got=""
  [ "$got" = held ] || die "La commande est déjà en cours sur ce serveur (lancée dans un autre terminal) : je ne fais rien. Attendez qu'elle soit finie, puis relancez-la si besoin."
}

# ---- Passage des runners à la copie partagée (issue #748) ---------------------------------------
# The project's runners installed before the shared copy (or on an older version of it) move to it one at a time: a
# runner is stopped only once it is idle, and never left half-way (resume_switches finishes or undoes a cut switch).

# The custom labels among GitHub's labels field $1 (the default ones and « - » aside), comma-separated.
custom_labels() {
  local l out="" all
  IFS=, read -ra all <<<"$1"
  for l in "${all[@]}"; do
    case "$l" in ''|-|self-hosted|Linux|X64|ARM64|ARM) continue ;; esac
    out="${out:+$out,}$l"
  done
  printf '%s' "$out"
}

# Gives runner $1 (GitHub id) its custom labels $2 (comma-separated) back. Nothing to give: nothing asked.
restore_labels() {
  local l all args=()
  [ -n "$2" ] || return 0
  IFS=, read -ra all <<<"$2"
  for l in "${all[@]}"; do args+=(-f "labels[]=$l"); done
  gh api -X PUT "repos/$REPO/actions/runners/$1/labels" "${args[@]}" >/dev/null
}

# « status busy » of runner $1 as GitHub lists it now (all pages), empty when GitHub does not list it.
runner_now() {
  local list
  list=$(list_runners) || die "Je n'arrive pas à lire la liste des runners chez GitHub. Relancez la commande : elle reprendra là où elle en était."
  printf '%s\n' "$list" | awk -v n="$1" '$2==n && !f { print $4, $5; f = 1 }'
}

# A job of the runner of folder $1 runs on this server now: a « Runner.Worker » process (the listener starts one for each
# job) whose program is in that folder, or in the folder its « bin » leads to. Read by root in the process table, not
# asked of GitHub: the code jobs ask only « self-hosted », a label no drain can take away, so GitHub may hand the
# runner a job it does not show busy yet. A process that ends while it is read is not counted.
job_running() {
  # shellcheck disable=SC2016
  root bash -c '
    proc=$1
    d=$(readlink -f -- "$2") || exit 1
    b=$(readlink -f -- "$2/bin" 2>/dev/null) || b=$d/bin
    for p in "$proc"/[0-9]*; do
      [ "$(cat "$p/comm" 2>/dev/null)" = Runner.Worker ] || continue
      e=$(readlink "$p/exe" 2>/dev/null) || continue
      case "$e" in "$d"/*|"$b"/*) exit 0 ;; esac
    done
    exit 1' _ "$PROC_DIR" "$1"
}

# Sets IDLE=1 once runner $1 of folder $2 is idle on two reads in a row (a job taken between them is seen): GitHub lists
# it idle and no job of its own runs on this server. IDLE=0 when it is still busy after IDLE_WAIT seconds. Reads at
# least twice, whatever the wait; the last read comes right before its stop.
wait_idle() {
  local start seen=0 now
  start=$(date +%s)
  IDLE=0
  while :; do
    now=$(runner_now "$1")
    if [ -n "$now" ] && [ "${now#* }" = false ] && ! job_running "$2"; then seen=$((seen + 1)); else seen=0; fi
    if [ "$seen" -ge 2 ]; then IDLE=1; return 0; fi
    if [ "$seen" = 0 ] && [ $(($(date +%s) - start)) -ge "$IDLE_WAIT" ]; then return 0; fi
    sleep "$POLL"
  done
}

# Sets ONLINE=1 once GitHub lists runner $1 online ($2 = « offline »: once it no longer lists it online), ONLINE=0
# when it does not after ONLINE_WAIT seconds (read at least once).
wait_online() {
  local start now seen
  start=$(date +%s)
  ONLINE=0
  while :; do
    now=$(runner_now "$1")
    seen=offline
    if [ "${now% *}" = online ]; then seen=online; fi
    if [ "$seen" = "${2:-online}" ]; then ONLINE=1; return 0; fi
    [ $(($(date +%s) - start)) -lt "$ONLINE_WAIT" ] || return 0
    sleep "$POLL"
  done
}

# Sets ONLINE=1 when runner $1 of folder $2 connected after its start: GitHub lists it online or, once the wait is over, a
# job of its own runs here (GitHub only gives a job to a runner that connected). A runner with a job is never stopped.
came_online() {
  wait_online "$1"
  if [ "$ONLINE" != 1 ] && job_running "$2"; then ONLINE=1; fi
}

# Starts runner $1 (GitHub id) again with its service $2 (empty: none), its custom labels $3 given back first: a key or
# deploy runner has no other label, and a runner without any label seems to be refused by GitHub when it connects
# (« Failed to create broker session: Bad Request », issue #1005). Labels that cannot be given back never leave it
# stopped: they are asked again once it is started. STARTED=0 when its service did not start.
start_runner() {
  local given=1
  STARTED=1
  restore_labels "$1" "$3" || given=0
  if [ -n "$2" ]; then root systemctl start "$2" || STARTED=0; fi
  [ "$given" = 1 ] || restore_labels "$1" "$3"
}

# The note of runner $1 (GitHub id) that could not move to the shared copy (issue #1005), root's: « <project> <name>
# <version> ». It keeps its own software, and is not tried again before another version of the runner software is out.
kept_note() { printf '%s/kept-%s-%s' "$STATE_DIR" "${REPO//\//-}" "$1"; }
is_kept() { [ "$(root cat "$(kept_note "$1")" 2>/dev/null || true)" = "$REPO $2 $(latest_version)" ]; }

# Runner $1 of folder $2 was installed by this command (« factory »: code runner « <prefix><n> » in « <slug>-<n> », key
# runner in its key folder), or by hand (« hand »).
runner_kind() {
  local n
  n=$(own_number "$1")
  if [ -n "$n" ] && [ "$2" = "$RUNNER_HOME/$SLUG-$n" ]; then printf factory; return; fi
  for n in $(seq 1 "$WANTED_KEYS"); do
    if [ "$1" = "$(key_name "$n")" ] && [ "$2" = "$(key_dir "$n")" ]; then printf factory; return; fi
  done
  if [ "$1" = "$(deploy_name)" ] && [ "$2" = "$(deploy_dir)" ]; then printf factory; return; fi
  printf hand
}

# The service that starts runner $2 of folder $1 (written by hand, by svc.sh, or by start_on_boot), empty when none
# of them is a file of the services' folder.
runner_unit() {
  local unit
  unit=$(hand_unit "$1")
  [ -n "$unit" ] || unit=$(svc_unit "$1")
  [ -n "$unit" ] || unit=$(unit_name "$REPO" "$2")
  if root test -f "$SYSTEMD_DIR/$unit"; then printf '%s' "$unit"; fi
}

# The account service $1 runs as (empty: root).
unit_user() { root sed -n 's/^User=//p' "$SYSTEMD_DIR/$1" 2>/dev/null | head -1 || true; }

# Service $1 runs runner folder $2 as the folder's account $3: its « User= » is that account (the check switch_candidates
# makes) and it starts that folder. A cut switch is resumed with the runner's service only then: « .service », which
# the account's jobs can rewrite, could name the service of another account's runner.
runs_folder() {
  [ "$(unit_user "$1")" = "$3" ] && root grep -qsE "^(WorkingDirectory=$2/?\$|ExecStart=$2/run)" "$SYSTEMD_DIR/$1"
}

# The runners of this project with a folder here that are not on the current shared copy, one tab-separated line each:
# « switch <id> <name> <dir> <unit> <owner> <factory|hand> », or « skip <name> <reason> » for one that is left exactly
# as it is (root: the administrator's folder; rootrun: its service runs it as the administrator; nounit: no service
# known; account: an account with too many rights; disk: another disk than the shared copy; kept: it could not move
# to this version, is_kept). A folder without the runner program is not a runner: no line. The old light runners are not switched: ensure_key_runners removes them.
switch_candidates() {
  local id name labels status busy dir owner unit user
  while read -r id name labels status busy <&4; do
    [ -n "$id" ] || continue
    if own_family "$name" && ! key_named "$name"; then continue; fi
    dir=$(local_dir "$name")
    [ -n "$dir" ] || continue
    root test -f "$dir/bin/Runner.Listener" || continue
    if on_current "$dir"; then continue; fi
    owner=$(root stat -c %U "$dir" 2>/dev/null || true)
    if [ -z "$owner" ] || [ "$owner" = root ]; then printf 'skip\t%s\troot\n' "$name"; continue; fi
    unit=$(runner_unit "$dir" "$name")
    if [ -z "$unit" ]; then printf 'skip\t%s\tnounit\n' "$name"; continue; fi
    user=$(unit_user "$unit")
    if [ -z "$user" ] || [ "$user" = root ]; then printf 'skip\t%s\trootrun\n' "$name"; continue; fi
    if [ "$user" != "$owner" ]; then printf 'skip\t%s\taccount\n' "$name"; continue; fi
    case "$user" in
      "$RUNNER_USER"|"$KEY_USER"|"$DEPLOY_USER") ;;
      *) if ! isolated "$user"; then printf 'skip\t%s\taccount\n' "$name"; continue; fi ;;
    esac
    if ! same_disk "$dir" "$SHARED_DIR"; then printf 'skip\t%s\tdisk\n' "$name"; continue; fi
    if is_kept "$id" "$name"; then printf 'skip\t%s\tkept\n' "$name"; continue; fi
    printf 'switch\t%s\t%s\t%s\t%s\t%s\t%s\n' "$id" "$name" "$dir" "$unit" "$owner" "$(runner_kind "$name" "$dir")"
  done 4<<EOF
$RUNNER_LIST
EOF
}

# The number of runners to switch, hand-installed ones included (the space is checked before anything is asked).
count_switches() {
  local plan
  plan=$(switch_candidates)
  printf '%s\n' "$plan" | awk -F'\t' '$1 == "switch" { n++ } END { printf "%d", n }'
}

# The room in KB runner folder $1 gives back once on the shared copy: its own bin and externals when they are a private
# copy (the program is a file of its own), nothing otherwise.
gain_kb() {
  local links out
  links=$(root stat -c %h "$1/bin/Runner.Listener" 2>/dev/null) || links=""
  if [ "$links" != 1 ]; then printf 0; return; fi
  out=$(root du -sk "$1/bin" "$1/externals" 2>/dev/null) || out=""
  printf '%s\n' "$out" | awk '{ s += $1 } END { printf "%d", s }'
}

# The software items of runner folder $2 for shared copy $1: every top-level entry of the shared copy (its svc.sh and
# hidden files aside: the folder keeps its own), plus runsvc.sh when the folder has one. One per line.
software_items() {
  root find "$1" -mindepth 1 -maxdepth 1 -printf '%f\n' | grep -vxE 'svc\.sh|_.*|\..*' || true
  if root test -e "$2/runsvc.sh" || root test -L "$2/runsvc.sh"; then echo runsvc.sh; fi
}

# Where the old software of runner $1 (GitHub id) waits during its switch: root's, out of the reach of every account
# (« .switch » in the shared copy's folder, mode 700), on the disk of the runner folder (switch_candidates checks it),
# so that it moves there and back by renaming only. Never in the runner's folder, which its account owns: a job could
# move or swap anything there while root works in it.
old_copy() { printf '%s/.switch/%s' "$SHARED_DIR" "$1"; }

# Root's steps of a switch, run as « root bash -c "$SWITCH_STEPS" _ <step> <dir> <owner> <old copy> [args] ». The jobs
# of the runner's account can swap any entry of its folder, or move the folder itself, at any time: root enters the
# folder (cd -P), checks it is the account's, and from there names entries of that folder only (relative names, that
# stay in that folder wherever it is moved), never a path through one of them. The other end of every move is the old
# copy, root's alone. « .added » lists the items the folder did not have. Root only renames (one rename(2), RENAME: a
# link is moved as a link, and a move to another disk fails instead of turning into a copy, which would follow a folder
# swapped for a link while it runs), links in trees it built in its own stage, and deletes (rm -rf never follows a
# link): it never writes through a link, nor reads a file of the account. At every step, the folder it entered must
# still be the account's and on the disk of the old copy (a job can swap it for a link to another disk between two
# steps): otherwise the step stops before anything is moved.
# shellcheck disable=SC2016
SWITCH_STEPS='
set -euo pipefail
step=$1 dir=$2 owner=$3 old=$4
shift 4
rename() { perl -e "$RENAME" -- "$1" "$2"; }
mkdir -p -m 700 "${old%/*}"
cd -P -- "$dir"
[ "$(stat -c %U .)" = "$owner" ] || { echo "$dir: not $owner" >&2; exit 1; }
[ "$(stat -c %d .)" = "$(stat -c %d "${old%/*}")" ] || { echo "$dir: not on the disk of ${old%/*}" >&2; exit 1; }
case "$step" in
  aside)
    mkdir -m 700 "$old"
    : > "$old/.added"
    for e in "$@"; do if [ ! -e "$e" ] && [ ! -L "$e" ]; then printf "%s\n" "$e" >> "$old/.added"; fi; done
    for e in "$@"; do if [ -e "$e" ] || [ -L "$e" ]; then rename "$e" "$old/$e"; fi; done ;;
  link)
    shared=$1 stage=$2
    for p in bin externals; do cp -al -- "$shared/$p" "$stage/$p"; rename "$stage/$p" "$p"; done ;;
  undo)
    for f in "$old"/* "$old"/.[!.]* "$old"/..?*; do
      [ -e "$f" ] || [ -L "$f" ] || continue
      e=${f##*/}
      case "$e" in .added|.done) continue ;; esac
      rm -rf -- "$e"
      rename "$f" "$e"
    done
    if [ -f "$old/.added" ]; then
      while IFS= read -r e; do case "$e" in ""|.|..|*/*) continue ;; esac; rm -rf -- "$e"; done < "$old/.added"
    fi ;;
  *) exit 1 ;;
esac
'
switch_step() { root env RENAME="$RENAME" bash -c "$SWITCH_STEPS" _ "$@"; }

# The old copy of runner $1 (GitHub id) goes: renamed first, in one step, to « <id>.gone », a name switch_state never
# reads, then deleted. Deleting 700 MB takes a while and goes entry by entry: a run cut meanwhile must not leave a
# half-deleted old copy that the next run would take for a switch under way and « put back » half of. What a cut run
# left as « .gone » goes at the start of the next run (drop_gone_copies).
drop_old_copy() {
  local old
  old=$(old_copy "$1")
  root rm -rf "$old.gone"
  if root test -e "$old" || root test -L "$old"; then root_rename "$old" "$old.gone"; fi
  root rm -rf "$old.gone"
}

# The old copies a cut run was deleting (« .gone ») go, before anything reads where a switch stands.
drop_gone_copies() {
  if root test -d "$SHARED_DIR/.switch"; then
    root find "$SHARED_DIR/.switch" -mindepth 1 -maxdepth 1 -name '*.gone' -exec rm -rf -- {} +
  fi
}

# Where the switch of runner $1 (GitHub id) stands: « done » (every file step done), « moving », or « none » (no old copy).
switch_state() {
  if root test -e "$(old_copy "$1")/.done"; then echo done
  elif root test -d "$(old_copy "$1")"; then echo moving
  else echo none; fi
}

# As account $2 in its folder $1: « .runner » saved once (.runner.factory-old), then made to hold
# « "disableUpdate": true » (a « false » replaced, or the line added after the first « { »), every other byte kept.
no_self_update() {
  # shellcheck disable=SC2016
  in_dir_as "$2" "$1" bash -c '
    set -e
    [ -e .runner.factory-old ] || cp -p .runner .runner.factory-old
    if grep -q "\"disableUpdate\": *false" .runner; then sed -i "s/\"disableUpdate\": *false/\"disableUpdate\": true/" .runner
    elif ! grep -q "\"disableUpdate\": *true" .runner; then sed -i "0,/{/s//{\n  \"disableUpdate\": true,/" .runner; fi'
}

# Runner $3 (GitHub id) of folder $1 (account $2) as it was before its switch: every item of its old copy back in place
# (what stood there goes), the items it did not have removed, its « .runner » back.
undo_switch() {
  switch_step undo "$1" "$2" "$(old_copy "$3")"
  in_dir_as "$2" "$1" bash -c 'if [ -e .runner.factory-old ]; then mv -f .runner.factory-old .runner; fi'
  drop_old_copy "$3"
}

# The switch of runner $3 (GitHub id) of folder $1 (account $2) is over: its old software and « .runner » backup go.
finish_switch() {
  drop_old_copy "$3"
  in_dir_as "$2" "$1" rm -f .runner.factory-old
}

# The runner whose switch is under way: a run that stops on an unexpected error names it (on_exit). OFFLINE_LEFT: the
# runners that could not move to the shared copy and are still offline, named last, however the command ends.
SWITCHING=""
OFFLINE_LEFT=""
on_exit() {
  if [ "$1" != 0 ] && [ -n "$SWITCHING" ]; then
    printf '\n❌ Le passage du runner %s au logiciel partagé a été interrompu : relancez la commande, elle le remettra en ordre (ou le finira) avant toute autre chose.\n' "$SWITCHING" >&2
  fi
  if [ -n "$OFFLINE_LEFT" ]; then
    printf '\n'
    warn "Remis avec leur propre logiciel, mais toujours pas en ligne :$OFFLINE_LEFT. Regardez dans les réglages du projet : https://github.com/$REPO/settings/actions/runners"
  fi
}

# The switch of runner $1 (GitHub id) ends without change: labels $3 back, started again if it was stopped ($2 = its
# service), state file gone.
leave_unchanged() {
  start_runner "$1" "$2" "$3"
  root rm -f "$STATE_DIR/switch-$1"
  SWITCHING=""
}

# Moves runner $2 (GitHub id $1, folder $3, service $4, account $5) to the shared copy. SWITCH_RESULT: « switched »;
# « busy » when it is still busy with a job after IDLE_WAIT, « stale » when GitHub still lists it online after its stop
# (both: labels back, started, nothing else changed). A runner that does not come back online is put back as it was and
# started again: « kept » when it is online again, « offline » when it is not, « unstarted »
# when the service itself did not start on the shared copy. Noted (kept_note) only when both starts worked.
switch_one() {
  local id=$1 name=$2 dir=$3 unit=$4 owner=$5 labels shared stage items e started others=()
  SWITCH_RESULT=""
  shared=$(shared_copy)
  RUNNER_LIST=$(list_runners)
  labels=$(custom_labels "$(github_line "$name" | awk '{ print $3 }')")
  # Written before anything changes: from here on, a cut run is finished or undone by the next one (resume_switches).
  printf '%s %s\n%s\n' "$REPO" "$name" "$labels" | root tee "$STATE_DIR/switch-$id" >/dev/null
  root chmod 600 "$STATE_DIR/switch-$id"
  SWITCHING=$name
  # Its custom labels go, so that the jobs asking for them go to the other runners. That alone does not keep jobs away:
  # the code jobs ask only « self-hosted », which GitHub never takes off. What protects a job is wait_idle: the runner
  # is stopped only once GitHub lists it idle and no job of its own runs on this server, twice in a row.
  if [ -n "$labels" ]; then gh api -X DELETE "repos/$REPO/actions/runners/$id/labels" >/dev/null; fi
  wait_idle "$name" "$dir"
  if [ "$IDLE" != 1 ]; then
    leave_unchanged "$id" "" "$labels"
    SWITCH_RESULT=busy
    return 0
  fi
  root systemctl stop "$unit"
  # GitHub lists it offline before it is started again: an « online » read after the start is the new start's. If it
  # never does, nothing is changed (an « online » after the start could not be told from the old one).
  wait_online "$name" offline
  if [ "$ONLINE" != 1 ]; then
    leave_unchanged "$id" "$unit" "$labels"
    SWITCH_RESULT=stale
    return 0
  fi
  items=$(software_items "$shared" "$dir")
  # shellcheck disable=SC2086
  set -f; set -- $items; set +f
  switch_step aside "$dir" "$owner" "$(old_copy "$id")" "$@"
  stage=$(root_stage)
  switch_step link "$dir" "$owner" "$(old_copy "$id")" "$shared" "$stage"
  root rm -rf "$stage"
  for e in "$@"; do case "$e" in bin|externals) ;; *) others+=("$e") ;; esac; done
  if [ "${#others[@]}" -gt 0 ]; then
    # shellcheck disable=SC2016
    in_dir_as "$owner" "$dir" bash -c 'set -e; s=$1; shift; for e; do if [ "$e" = runsvc.sh ]; then cp --preserve=mode -- "$s/bin/runsvc.sh" runsvc.sh; else cp -R --preserve=mode -- "$s/$e" "$e"; fi; done' _ "$shared" "${others[@]}"
  fi
  no_self_update "$dir" "$owner"
  root touch "$(old_copy "$id")/.done"
  start_runner "$id" "$unit" "$labels"
  started=$STARTED
  came_online "$name" "$dir"
  if [ "$ONLINE" = 1 ]; then
    finish_switch "$dir" "$owner" "$id"
    root rm -f "$STATE_DIR/switch-$id" "$(kept_note "$id")"
    SWITCHING=""
    SWITCH_RESULT=switched
    return 0
  fi
  root systemctl stop "$unit" || true
  undo_switch "$dir" "$owner" "$id"
  leave_unchanged "$id" "$unit" "$labels"
  # No note when either start failed on the server itself: the next run tries again, and so starts it.
  if [ "$started$STARTED" = 11 ]; then
    printf '%s %s %s\n' "$REPO" "$name" "$(latest_version)" | root tee "$(kept_note "$id")" >/dev/null
    root chmod 600 "$(kept_note "$id")"
  fi
  came_online "$name" "$dir"
  if [ "$ONLINE" != 1 ]; then SWITCH_RESULT=offline
  elif [ "$started" = 1 ]; then SWITCH_RESULT=kept
  else SWITCH_RESULT=unstarted; fi
}

# Finishes or undoes the switch of runner $2 (GitHub id $1) that a run cut off, then gives its custom labels $3 back.
resume_one() {
  local id=$1 name=$2 labels=$3 dir owner unit state now
  # GitHub no longer lists it: there is nothing to give labels to.
  if [ -z "$(github_line "$name")" ]; then labels=""; fi
  dir=$(local_dir "$name")
  owner=""
  if [ -n "$dir" ]; then owner=$(root stat -c %U "$dir" 2>/dev/null || true); fi
  state=$(switch_state "$id")
  if [ -z "$dir" ] || [ -z "$owner" ] || [ "$owner" = root ]; then
    # Nothing to put back into: its folder is gone (or no longer an account's).
    drop_old_copy "$id"
    restore_labels "$id" "$labels"
    warn "Runner $name : passage au logiciel partagé interrompu la dernière fois, son dossier n'est plus là"
  else
    unit=$(runner_unit "$dir" "$name")
    if [ -n "$unit" ] && ! runs_folder "$unit" "$dir" "$owner"; then unit=""; fi
    now=$(runner_now "$name")
    if [ "$state" = done ] && [ "${now% *}" = online ]; then
      finish_switch "$dir" "$owner" "$id"
      restore_labels "$id" "$labels"
      ok "Runner $name : passage au logiciel partagé interrompu la dernière fois, terminé"
    elif [ "$state" != none ]; then
      if [ -n "$unit" ]; then root systemctl stop "$unit" || true; fi
      undo_switch "$dir" "$owner" "$id"
      start_runner "$id" "$unit" "$labels"
      warn "Runner $name : passage au logiciel partagé interrompu la dernière fois, remis comme avant"
    else
      # Cut before its software was touched, or after its old software was deleted.
      in_dir_as "$owner" "$dir" rm -f .runner.factory-old
      if [ "${now% *}" = online ]; then unit=""; fi
      start_runner "$id" "$unit" "$labels"
      if on_current "$dir"; then ok "Runner $name : passage au logiciel partagé interrompu la dernière fois, terminé"
      else warn "Runner $name : passage au logiciel partagé interrompu la dernière fois, remis comme avant"; fi
    fi
  fi
}

# Switches a run cut off: first thing after GitHub's list is read, before anything else is changed. Only root's own
# state files say a switch was under way (for another project's, only the first line is read: they are never
# touched); nothing found in a runner folder, which its account can write, is ever taken for one.
resume_switches() {
  local f id repo name labels
  while IFS= read -r f <&4; do
    [ -n "$f" ] || continue
    id=${f##*/switch-}
    case "$id" in ''|*[!0-9]*) continue ;; esac
    read -r repo name <<EOF
$(root head -n 1 "$f" 2>/dev/null || true)
EOF
    [ "$repo" = "$REPO" ] && [ -n "$name" ] || continue
    labels=$(root sed -n 2p "$f" 2>/dev/null || true)
    resume_one "$id" "$name" "$labels"
    root rm -f "$f"
  done 4<<EOF
$(root find "$STATE_DIR" -mindepth 1 -maxdepth 1 -type f -name 'switch-*' 2>/dev/null || true)
EOF
  RUNNER_LIST=$(list_runners)
}

# Runner $1 keeps its own software: named at the end of the run (OFFLINE_LEFT) when GitHub does not list it online now.
left_offline() {
  local now
  now=$(runner_now "$1")
  if [ "${now% *}" != online ]; then OFFLINE_LEFT="$OFFLINE_LEFT $1"; fi
}

# Moves the project's runners that are not on the current shared copy to it, one at a time: code runners, then key
# runners, then, only when the owner answered « oui » to the question asked before anything is switched, the runners
# installed by hand (their service is only stopped and started, never written; nothing else of the server changes).
# Then says how many moved and the room gained, and names those left for the next run.
switch_runners() {
  local plan action id name dir unit owner kind pass total=0 gain=0 count=0 switched=0 left="" g
  local hand=0 hand_total=0 hand_ok=0
  plan=$(switch_candidates)
  [ -n "$plan" ] || return 0
  say "Logiciel partagé des runners de $REPO"
  while IFS='	' read -r action id name dir unit owner kind <&4; do
    case "$action" in
      skip)
        case "$name" in
          root) warn "Runner $id installé par l'administrateur : je n'y touche pas, il garde son propre logiciel" ;;
          rootrun) warn "Runner $id démarré avec les droits de l'administrateur : je n'y touche pas, il garde son propre logiciel" ;;
          nounit) warn "Runner $id sans démarrage automatique connu : je n'y touche pas, il garde son propre logiciel" ;;
          account) warn "Runner $id sous un compte qui a trop de droits : je n'y touche pas, il garde son propre logiciel" ;;
          disk) warn "Runner $id sur un autre disque que le logiciel partagé : il garde son propre logiciel" ;;
          kept)
            warn "Runner $id garde son propre logiciel : il n'a pas pu passer au logiciel partagé (version $(latest_version)). Nouvel essai à la prochaine version."
            left_offline "$id" ;;
        esac ;;
      switch)
        g=$(gain_kb "$dir")
        if [ "$kind" = factory ]; then count=$((count + 1)); total=$((total + g))
        else
          hand=$((hand + 1)); hand_total=$((hand_total + g))
          echo "  • Runner $name, installé à la main : il passerait à la copie partagée (place gagnée : $(in_go "$g"))"
        fi ;;
    esac
  done 4<<EOF
$plan
EOF
  if [ "$hand" -gt 0 ]; then
    echo "  Place gagnée en tout pour les runners installés à la main : $(in_go "$hand_total"). Chacun garde son démarrage automatique, et les règles de pare-feu du serveur restent telles qu'elles sont ; il est arrêté une fois sa tâche finie, puis redémarré."
    if ask_yes "Faire passer ces runners installés à la main à la copie partagée ? Répondez « oui » pour continuer :"; then
      hand_ok=1
      count=$((count + hand)); total=$((total + hand_total))
    else
      echo
      warn "Runners installés à la main laissés tels quels : relancez la commande pour les faire passer plus tard"
    fi
  fi
  [ "$count" -gt 0 ] || return 0
  if [ "$count" = 1 ]; then echo "  1 runner passe à la copie partagée, une fois sa tâche finie (place gagnée : $(in_go "$total"))"
  else echo "  $count runners passent à la copie partagée, un à la fois, chacun une fois sa tâche finie (place gagnée : $(in_go "$total"))"; fi
  for pass in code key hand; do
    [ "$pass" != hand ] || [ "$hand_ok" = 1 ] || continue
    while IFS='	' read -r action id name dir unit owner kind <&4; do
      [ "$action" = switch ] || continue
      if [ "$pass" = hand ]; then
        [ "$kind" = hand ] || continue
      else
        [ "$kind" = factory ] || continue
        case "$dir" in "$KEY_HOME"/*) [ "$pass" = key ] || continue ;; *) [ "$pass" = code ] || continue ;; esac
      fi
      g=$(gain_kb "$dir")
      switch_one "$id" "$name" "$dir" "$unit" "$owner"
      case "$SWITCH_RESULT" in
        switched)
          switched=$((switched + 1)); gain=$((gain + g)); CHANGED=1
          ok "Runner $name passé à la copie partagée" ;;
        kept)
          CHANGED=1
          warn "Runner $name : GitHub ne l'a pas reconnecté avec le logiciel partagé. Je l'ai remis comme avant, il est de nouveau en ligne et garde son propre logiciel. Nouvel essai à la prochaine version." ;;
        offline)
          CHANGED=1 OFFLINE_LEFT="$OFFLINE_LEFT $name"
          warn "Runner $name : il n'est pas revenu en ligne avec le logiciel partagé. Je l'ai remis comme avant, mais il n'est toujours pas en ligne." ;;
        unstarted)
          left="$left $name"
          warn "Runner $name : son service n'a pas démarré avec le logiciel partagé. Je l'ai remis comme avant, il est de nouveau en ligne, ce sera refait à la prochaine relance" ;;
        stale)
          left="$left $name"
          warn "Runner $name : GitHub le montre encore connecté après son arrêt, je l'ai redémarré sans rien changer, ce sera fait à la prochaine relance" ;;
        *)
          left="$left $name"
          warn "Runner $name occupé par une tâche depuis trop longtemps : je n'y ai pas touché, ce sera fait à la prochaine relance" ;;
      esac
    done 4<<EOF
$plan
EOF
  done
  if [ "$switched" = 1 ]; then ok "1 runner passé à la copie partagée, $(in_go "$gain") gagnés"
  elif [ "$switched" -gt 1 ]; then ok "$switched runners passés à la copie partagée, $(in_go "$gain") gagnés"; fi
  if [ -n "$left" ]; then warn "À faire à la prochaine relance de la commande :$left"; fi
}

main() {
  trap 'on_exit $?' EXIT
  check_machine
  take_run_lock
  local all=0 arg failed=""
  NO_CLEANUP=0
  REPO=""
  for arg in "$@"; do
    case "$arg" in
      --sans-menage) NO_CLEANUP=1 ;;
      --tous) all=1 ;;
      --empreinte=*)
        # The key of the production server the owner approved (scripts/factory.sh): one ed25519 key, nothing else.
        [[ "$arg" =~ ^--empreinte=ssh-ed25519:[A-Za-z0-9+/=]{68}$ ]] || die "Empreinte de serveur illisible : rien n'a été fait."
        PIN_KEY="ssh-ed25519 ${arg#--empreinte=ssh-ed25519:}" ;;
      -*) die "Option inconnue : $arg (la commande se lance avec le nom du projet, --tous pour tous vos projets privés, et --sans-menage pour arrêter le ménage automatique)" ;;
      *) REPO=$arg ;;
    esac
  done
  # The off switch of the cleanup: alone, it does only that; with a project, the install goes on without the cleanup.
  if [ "$NO_CLEANUP" = 1 ]; then
    cleanup_off
    [ -n "$REPO" ] || [ "$all" = 1 ] || exit 0
  fi
  need_gh
  # Issue #792: every private factory project brought to its two runners, one after another (the run lock is taken
  # once). Each in a subshell of its own: a project that stops (refused, not admin) never stops the others.
  if [ "$all" = 1 ]; then
    [ -z "$REPO$PIN_KEY" ] || die "--tous se lance sans nom de projet"
    local line rc unready=""
    for line in $(private_projects); do
      say "Projet ${line#*/}"
      # Not « ( … ) || … »: bash would then turn « set -e » off inside the subshell, and a failed step would go on.
      set +e
      ( set -e; REPO=$line; one_project )
      rc=$?
      set -e
      case "$rc" in 0) ;; 3) unready="$unready ${line#*/}" ;; *) failed="$failed ${line#*/}" ;; esac
    done
    if [ -n "$unready" ]; then warn "Runners en place, mais mise en ligne pas encore prête pour :$unready (ce qui manque est plus haut)."; fi
    if [ -n "$failed" ]; then warn "Pas terminé pour :$failed (le message de chacun est plus haut). Relancez la commande avec son nom."; exit 1; fi
    return
  fi
  if [ -z "$REPO" ]; then choose_project; else case "$REPO" in */*) ;; *) REPO="$OWNER_LOGIN/$REPO" ;; esac; fi
  one_project
}

# The whole install of one project ($REPO): its two runners on this server, nothing more, nothing less.
one_project() {
  local additions key_additions switches
  # Set here too: with --tous, this runs in a subshell, which does not keep the trap of main.
  trap 'on_exit $?' EXIT
  check_project
  CHANGED=0
  pick_user
  runner_names
  # A switch to the shared copy that an earlier run left half-way is finished or undone before anything else.
  drop_gone_copies
  resume_switches
  # What an earlier install left behind goes first, even on a disk too full to add anything: it frees room, which
  # the check below then counts (installs cut by this version, then by earlier ones).
  clean_stage
  clean_half_installed
  clean_leftovers
  drop_extras
  # The reporter first too: only small files of the administrator, no runner, and a refused run is the one whose
  # free space the panel most needs to show.
  install_disk_report
  # The cleanup too, for the same reason: a server too full to add runners is the one that most needs it. On a new
  # server its accounts do not exist yet: it is then set up at the end of the run.
  if [ "$NO_CLEANUP" = 0 ]; then setup_cleanup; fi
  # The latest version of the runner software, asked of GitHub once (kept in LATEST for the steps below).
  latest_version >/dev/null
  # No runner is written on the server, and none registered, before the room for the whole set is known.
  # An assignment, not an argument: a failed count stops the script (set -e ignores a failing « $(…) » argument).
  additions=$(count_additions)
  key_additions=$(count_additions key)
  switches=$(count_switches)
  check_space "$additions" "$switches" "$key_additions"
  ensure_user
  ensure_key_user
  ensure_deploy_user
  install_software
  if [ "$additions" -gt 0 ] || [ "$switches" -gt 0 ]; then ensure_shared_copy; fi
  ensure_runners
  ensure_key_runners
  ensure_deploy_runner
  switch_runners
  verify_separation
  if [ "$NO_CLEANUP" = 0 ]; then setup_cleanup last; fi
  local here missing=$((WANTED_KEYS - KEYS_HERE))
  here=$(runners_here)
  if [ "$CHANGED" = 0 ]; then ok "Rien à ajouter : le projet a déjà ses $here runners sur ce serveur"; fi
  # « Prêt » is said of a project that deploys itself only after its dry run (issue #962).
  # Nor when one of its runners was left offline by a switch.
  if [ "$DEPLOY_WANTED" = 1 ] || [ -n "$OFFLINE_LEFT" ]; then say "$here runners en place sur ce serveur pour ${REPO#*/}"
  else say "C'est prêt 🎉 $here runners prêts sur ce serveur pour ${REPO#*/}"; fi
  if [ "$missing" -gt 0 ]; then
    if [ "$missing" = 1 ]; then
      warn "Il en manque 1 sur $((WANTED + WANTED_KEYS)) : un runner des clés du même nom est déjà installé sur une autre machine, je n'y ai pas touché. Si cette machine n'existe plus, supprimez-le dans les réglages du projet (lien ci-dessous), puis relancez la commande."
    else
      warn "Il en manque $missing sur $((WANTED + WANTED_KEYS)) : des runners des clés du même nom sont déjà installés sur une autre machine, je n'y ai pas touché. Si cette machine n'existe plus, supprimez-les dans les réglages du projet (lien ci-dessous), puis relancez la commande."
    fi
  fi
  echo "  Ils apparaissent « Idle » (connectés) dans les réglages du projet : https://github.com/$REPO/settings/actions/runners"
  echo "  Ils redémarrent tout seuls avec le serveur. Pour un autre projet privé, relancez la même commande avec son nom (ou --tous)."
  if [ "$DEPLOY_WANTED" = 1 ]; then prepare_deploy; fi
}

# ---- Préparation de la mise en ligne (issue #962) -------------------------------------------------
# Everything in the deploy account's home is made, read and removed by that account itself, never by root (a link planted
# there leads nowhere else). No private key is ever read by this script nor printed: ssh-keygen gives the public half.
MISSING=""
not_ready() { MISSING="$MISSING
     - $1"; }
deploy_as() { in_dir_as "$DEPLOY_USER" "$DEPLOY_ROOT/$DEPLOY_USER" "$@"; }
# Writes stdin into file $1 of the deploy account, whole or not at all.
deploy_write() { deploy_as bash -c 'umask 077; cat > "$1.new" && mv -f "$1.new" "$1"' _ "$1"; }

# Prints the public half of the deploy account's key $1, made the first time (whole or not at all).
ensure_deploy_key() {
  local key="$DEPLOY_SSH/$1" pub
  deploy_as test -s "$key" || deploy_as bash -c 'umask 077; rm -f "$1.new"; ssh-keygen -q -t ed25519 -N "" -C "$2" -f "$1.new" && mv -f "$1.new.pub" "$1.pub" && mv "$1.new" "$1"' _ "$key" "$DEPLOY_USER" </dev/null >/dev/null || return 1
  pub=$(deploy_as ssh-keygen -y -P "" -f "$key" </dev/null 2>/dev/null | awk '{ print $1 " " $2 }') || return 1
  [[ "$pub" =~ ^ssh-ed25519\ [A-Za-z0-9+/=]{68}$ ]] || return 1
  printf '%s' "$pub"
}

# GitHub's host keys as GitHub publishes them (over https), once github.com answers with one of them. A key that GitHub
# does not publish means something stands between this server and GitHub: everything stops.
trust_github() {
  local published seen
  published=$(gh api meta --jq '.ssh_keys[]' 2>/dev/null) || published=""
  if [ -z "$published" ]; then not_ready "Les empreintes publiées par GitHub n'ont pas pu être lues : relancez la commande."; return 0; fi
  seen=$(ssh-keyscan -T 10 -t ed25519 github.com 2>/dev/null | awk '$1 == "github.com" { k = $2 " " $3 } END { print k }') || true
  if [ -z "$seen" ]; then not_ready "GitHub ne répond pas en SSH depuis ce serveur (port 22) : vérifiez sa connexion, puis relancez."; return 0; fi
  grep -qxF -- "$seen" <<< "$published" || die "Le serveur qui répond au nom de github.com n'a pas l'empreinte que GitHub publie : quelqu'un se place peut-être entre ce serveur et GitHub. Je m'arrête, aucune clé n'a été envoyée."
  printf '%s\n' "$published" | sed 's/^/github.com /' | deploy_write "$DEPLOY_SSH/factory-github-hosts"
}

# The project's deploy keys on GitHub, one « id read_only type body » line each.
deploy_keys() { gh api "repos/$REPO/keys?per_page=100" --paginate --jq '.[] | "\(.id) \(.read_only) \(.key)"' 2>/dev/null; }

# Public half $1 is a read-only deploy key of the project: found by its body, added once.
ensure_github_key() {
  local list ro
  list=$(deploy_keys) || { not_ready "Les clés de déploiement du projet n'ont pas pu être lues chez GitHub : relancez la commande."; return 0; }
  ro=$(printf '%s\n' "$list" | awk -v k="${1#* }" '$4 == k { r = $2 } END { print r }')
  if [ "$ro" = true ]; then ok "Clé de lecture du projet déjà chez GitHub"; return 0; fi
  if [ -n "$ro" ]; then not_ready "La clé de ce projet peut aussi écrire chez GitHub : supprimez-la sur https://github.com/$REPO/settings/keys, puis relancez."; return 0; fi
  if gh api "repos/$REPO/keys" -f title=factory-mise-en-ligne -f key="$1" -F read_only=true >/dev/null 2>&1; then ok "Clé de lecture du projet ajoutée chez GitHub (sa partie publique seulement)"
  else not_ready "GitHub a refusé la clé de lecture du projet : relancez la commande."; fi
}

# What ssh uses in the deploy account: its own keys, and only the host keys checked above or approved by the owner.
write_ssh_config() {
  {
    printf 'Host github.com\n  User git\n  IdentityFile %s\n  UserKnownHostsFile %s\n' "$DEPLOY_SSH/factory-github" "$DEPLOY_SSH/factory-github-hosts"
    printf '  IdentitiesOnly yes\n  StrictHostKeyChecking yes\n'
    if [ -n "$DEPLOY_SERVER" ]; then
      printf 'Host %s\n  User %s\n  Port %s\n  IdentityFile %s\n  UserKnownHostsFile %s\n' "$PROD_HOST" "${DEPLOY_SERVER%%@*}" "$PROD_PORT" "$DEPLOY_SSH/factory-production" "$DEPLOY_SSH/factory-production-hosts"
      printf '  IdentitiesOnly yes\n  StrictHostKeyChecking yes\n'
    fi
  } | deploy_write "$DEPLOY_SSH/factory-config"
  deploy_as bash -c 'umask 077; touch "$1" && { grep -qx "Include factory-config" "$1" || { { echo "Include factory-config"; cat "$1"; } > "$1.new" && mv -f "$1.new" "$1"; }; }' _ "$DEPLOY_SSH/config" </dev/null
}

production() { deploy_as ssh -F "$DEPLOY_SSH/factory-config" -o BatchMode=yes -o ConnectTimeout=10 "${DEPLOY_SERVER%:*}" "$1"; }

# The project's own access to its production server. Prints, before anything of the project runs, the one line
# scripts/factory.sh reads on the owner's computer (the first of the run only: the project cannot forge it).
# Behind its guard (issue #976) the key can ask the server nothing: a command that runs is a free session, never an
# access (scripts/factory.sh, which checks the account, replaces it). The guard knows the project when git answers: 0, or
# 128 for a repository not made yet; « 0000 » is git's way to say goodbye.
# Git answering for a repository that is not the project's (an account limited to git) is no guard either.
check_production() {
  local pub rc=0
  pub=$(ensure_deploy_key factory-production) || { not_ready "La clé du serveur de production est illisible dans $DEPLOY_SSH : supprimez-la (factory-production), puis relancez."; return 0; }
  if [ -n "$PIN_KEY" ]; then
    if [ "$PROD_PORT" = 22 ]; then printf '%s %s\n' "$PROD_HOST" "$PIN_KEY"; else printf '[%s]:%s %s\n' "$PROD_HOST" "$PROD_PORT" "$PIN_KEY"; fi | deploy_write "$DEPLOY_SSH/factory-production-hosts"
  fi
  if production "id -u" </dev/null >/dev/null 2>&1; then rc=free
  else
    printf 0000 | production "git-upload-pack '$DEPLOY_REPOSITORY.autre'" >/dev/null 2>&1 || rc=$?
    case "$rc" in 0|128) rc=free ;; *) rc=0; printf 0000 | production "git-upload-pack '$DEPLOY_REPOSITORY'" >/dev/null 2>&1 || rc=$? ;; esac
  fi
  case "$rc" in
    0|128) printf 'FACTORY-MISE-EN-LIGNE acces %s\n' "$pub"; ok "Le compte de mise en ligne entre sur $DEPLOY_SERVER, seulement à travers le garde-fou"
      [ "$rc" = 0 ] || warn "Le dépôt de production $DEPLOY_REPOSITORY n'existe pas encore sur ce serveur, ou n'y est pas lisible." ;;
    *) printf 'FACTORY-MISE-EN-LIGNE sans-acces %s\n' "$pub"
      NEEDS_COMPUTER=1
      if [ "$rc" = free ]; then not_ready "La clé du projet n'est pas limitée à ce projet sur le serveur de production ($DEPLOY_SERVER) : elle doit passer par le garde-fou."
      else not_ready "Le compte de mise en ligne n'entre pas encore sur le serveur de production ($DEPLOY_SERVER) à travers un garde-fou qui connaît ce projet."; fi ;;
  esac
}

# Command $3 of the project, in folder $1, as the deploy account, with version $2 as the deploy job gives it, and nothing
# of the owner's environment.
of_project() {
  in_dir_as "$DEPLOY_USER" "$1" env -i HOME="$DEPLOY_ROOT/$DEPLOY_USER" USER="$DEPLOY_USER" LOGNAME="$DEPLOY_USER" SHELL=/bin/bash \
    PATH=/usr/local/bin:/usr/bin:/bin TERM="${TERM:-dumb}" LANG="${LANG:-C.UTF-8}" FACTORY_VERSION="$2" setsid -w timeout 30m bash -c "$3" deploy "$2"
}

# In folder $1: the project's preparation (once per address and command), then its dry run, on what its default branch
# holds (what the next release deploys), with the number of its last release.
try_deploy() {
  local dir=$1 tag version=0.0.0 mark done_mark answer
  tag=$(gh api "repos/$REPO/releases/latest" --jq .tag_name 2>&1) || case "$tag" in
    *"HTTP 404"*) tag="" ;;
    *) not_ready "La dernière version du projet n'a pas pu être lue chez GitHub : relancez la commande."; return 0 ;;
  esac
  if [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then version=${tag#v}; fi
  deploy_as env GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -F $DEPLOY_SSH/factory-config -o BatchMode=yes" git clone --quiet --depth 1 "git@github.com:$REPO.git" "$dir/projet" </dev/null \
    || { not_ready "Le projet n'a pas pu être lu avec sa clé GitHub : relancez la commande."; return 0; }
  if [ -n "$DEPLOY_PREPARE" ] && [ -n "$DEPLOY_SERVER" ]; then
    mark=$(printf '%s\n' "$DEPLOY_SERVER" "$DEPLOY_PREPARE" "$DEPLOY_REPOSITORY" "$DEPLOY_VERSION_FILE" | sha256sum | cut -d' ' -f1)
    done_mark=$(deploy_as cat "$DEPLOY_SSH/factory-prepared" </dev/null 2>/dev/null) || true
    if [ "$done_mark" != "$mark" ]; then
      say "Préparation du serveur de production par le projet"
      until of_project "$dir/projet" "$version" "$DEPLOY_PREPARE"; do
        printf '%s ' "  Cette préparation n'est pas finie. Faites ce qu'elle demande ci-dessus, puis appuyez sur Entrée pour réessayer (ou répondez « non » pour arrêter) :" >&2
        read -r answer || answer=non
        case "${answer,,}" in n|no|non) not_ready "La préparation du serveur de production par le projet n'est pas finie."; return 0 ;; esac
      done
      printf '%s\n' "$mark" | deploy_write "$DEPLOY_SSH/factory-prepared"
    fi
  fi
  if [ -z "$DEPLOY_CHECK" ]; then not_ready "Le projet n'a pas d'essai du déploiement (commande « Tester le déploiement ») : demandez-le à l'agent du projet."; return 0; fi
  say "Essai du déploiement (rien n'est publié)"
  of_project "$dir/projet" "$version" "$DEPLOY_CHECK" </dev/null || not_ready "L'essai du déploiement a échoué (son message est plus haut)."
}

prepare_deploy() {
  local pub dir where
  say "Préparation de la mise en ligne de ${REPO#*/}"
  MISSING="" NEEDS_COMPUTER=0
  DEPLOY_SSH=$DEPLOY_ROOT/$DEPLOY_USER/.ssh
  if [ -n "$DEPLOY_SERVER" ] && { [[ ! "$DEPLOY_SERVER" =~ $ADDRESS_RE ]] || [ "${DEPLOY_SERVER%%@*}" = root ]; }; then
    DEPLOY_SERVER=""
    not_ready "L'adresse du serveur de production, dans les réglages du projet, n'est pas valable (« compte@serveur », jamais root)."
  elif [ -n "$DEPLOY_SERVER" ] && { ! prod_path "$DEPLOY_REPOSITORY" || ! prod_path "$DEPLOY_VERSION_FILE" || [ "$DEPLOY_REPOSITORY" = "$DEPLOY_VERSION_FILE" ]; }; then
    DEPLOY_SERVER=""
    not_ready "Les réglages du projet ne disent pas son dépôt de production et le fichier qui dit la version en service."
  fi
  where=${DEPLOY_SERVER#*@}
  PROD_HOST=${where%%:*} PROD_PORT=22
  case "$where" in *:*) PROD_PORT=${where##*:} ;; esac
  deploy_as bash -c 'umask 077; mkdir -p "$1" && chmod 700 "$1"' _ "$DEPLOY_SSH" </dev/null
  trust_github
  if pub=$(ensure_deploy_key factory-github); then ensure_github_key "$pub"
  else not_ready "La clé GitHub du projet est illisible dans $DEPLOY_SSH : supprimez-la (factory-github), puis relancez."; fi
  write_ssh_config
  # A line of this script comes first in every run, whatever the project prints next.
  if [ -n "$DEPLOY_SERVER" ]; then check_production; else echo "FACTORY-MISE-EN-LIGNE sans-serveur"; fi
  if [ -z "$MISSING" ]; then
    # In the system's temporary folder: a run cut here leaves nothing in the account's home.
    dir=$(deploy_as mktemp -d /tmp/factory-essai.XXXXXX </dev/null)
    [[ "$dir" =~ ^/tmp/factory-essai\.[A-Za-z0-9]+$ ]] || die "Je n'arrive pas à créer le dossier de l'essai. Relancez la commande."
    try_deploy "$dir"
    deploy_as rm -rf -- "/tmp/factory-essai.${dir#/tmp/factory-essai.}" </dev/null
  fi
  # The deployment needs the project's keys runner and its deploy runner.
  local name
  for name in $OFFLINE_LEFT; do
    if key_named "$name" || deploy_named "$name"; then not_ready "Le runner $name n'est pas en ligne : la mise en ligne en a besoin."; fi
  done
  if [ -z "$MISSING" ]; then
    offer_old_keys
    say "C'est prêt 🎉 L'essai du déploiement a réussi : ${REPO#*/} peut se mettre en ligne"
    return 0
  fi
  if [ -z "$DEPLOY_SERVER" ]; then not_ready "Si ce projet se met en ligne sur un serveur, ses réglages ne le décrivent pas encore (adresse et compte) : demandez-le à l'agent du projet."; fi
  say "Pas encore prêt : les runners sont installés, mais il manque pour la mise en ligne de ${REPO#*/} :$MISSING"
  if [ "$NEEDS_COMPUTER" = 1 ]; then
    echo "  L'accès au serveur de production s'ajoute depuis votre ordinateur, avec votre accord. Si cette commande n'y tourne pas déjà, lancez-y :"
    printf '\n     bash <(curl -fsSL %s) mise-en-ligne %s\n\n' "$OWNER_TOOL" "$REPO"
  fi
  echo "  Le bouton « Mise en production » reste utilisable. Une fois ce point réglé, relancez cette commande : elle reprend à ce qui manque."
  return 3
}

# Sets PUB and BODY, the public half of the old key $1. A key locked by a passphrase is known by its .pub; without it, its
# access cannot be found: fails. A file that holds no key (a password) has no access to remove: BODY is empty.
old_key_public() {
  PUB=$(as_user "$RUNNER_USER" ssh-keygen -y -P "" -f "$1" </dev/null 2>/dev/null | awk '{ print $1 " " $2 }') || PUB=""
  if [ -z "$PUB" ] && as_user "$RUNNER_USER" grep -q "PRIVATE KEY" "$1" 2>/dev/null </dev/null; then
    PUB=$(as_user "$RUNNER_USER" cat "$1.pub" 2>/dev/null </dev/null | awk 'NR == 1 { print $1 " " $2 }') || PUB=""
    [[ "$PUB" == *" AAAA"* ]] || return 1
  fi
  BODY=${PUB#* }
  [[ "$BODY" =~ ^AAAA[A-Za-z0-9+/=]+$ ]] || BODY=""
}
# True only when production refuses the old key $1 in so many words: a silence, or a key never offered, proves nothing.
# Tried through a link in folder $2 (which holds the server's « hosts »): ssh would offer the .pub beside the key, which
# may be another key's, instead of the key itself.
old_key_gone() {
  local said
  as_user "$RUNNER_USER" ln -sfn -- "$1" "$2/cle" </dev/null || return 1
  said=$(as_user "$RUNNER_USER" ssh -v -F /dev/null -i "$2/cle" -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o PreferredAuthentications=publickey \
    -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$2/hosts" -o GlobalKnownHostsFile=/dev/null -o ConnectTimeout=10 -p "$PROD_PORT" "${DEPLOY_SERVER%:*}" exit </dev/null 2>&1) || true
  [[ "$said" == *"Offering public key"* && "$said" == *"Permission denied"* && "$said" != *"Server accepts key"* ]]
}

# The keys the deployment used before, under the code account that every project shares (paths given by the project's
# rules: plain files only, seen and removed by the code account itself). Offered once the dry run passed, never removed
# without « oui »; their access goes first, the file last, so that a cut run can be finished.
offer_old_keys() {
  local code_home rel key found="" id list left tries="" bodies="" script
  code_home=$(getent passwd "$RUNNER_USER" 2>/dev/null | cut -d: -f6 || true)
  [ -n "$OLD_KEYS" ] && [ -n "$code_home" ] || return 0
  # The lists come on fd 3: sudo, runuser and the owner's answer never eat them.
  while IFS= read -r rel <&3; do
    [[ "$rel" =~ ^[A-Za-z0-9._][A-Za-z0-9._/-]{0,199}$ ]] || continue
    case "/$rel/" in */../*) continue ;; esac
    key=$code_home/$rel
    if as_user "$RUNNER_USER" test -f "$key" && ! as_user "$RUNNER_USER" test -L "$key"; then found="$found$key
"; fi
  done 3<<EOF
$OLD_KEYS
EOF
  [ -n "$found" ] || return 0
  say "Anciennes clés de mise en ligne, encore sous le compte du code"
  printf '%s' "$found" | sed 's/^/     /'
  warn "Le code de tous vos projets peut les lire. Vérifiez qu'aucun autre projet ne s'en sert encore."
  if ! ask_yes "  Les supprimer, et retirer leur accès chez GitHub (ce projet) et sur le serveur de production ? (oui/non)"; then
    echo "  Rien n'est supprimé : relancez la commande pour y revenir."
    return 0
  fi
  list=$(deploy_keys) || { warn "Les clés du projet n'ont pas pu être lues chez GitHub : rien n'est supprimé, relancez la commande."; return 0; }
  # Issue #976: behind its guard, the project's key cannot remove an access on production: the owner does, with their own.
  if [ -n "$DEPLOY_SERVER" ]; then
    tries=$(as_user "$RUNNER_USER" mktemp -d /tmp/factory-cles.XXXXXX </dev/null)
    [[ "$tries" =~ ^/tmp/factory-cles\.[A-Za-z0-9]+$ ]] || die "Je n'arrive pas à créer le dossier de la vérification. Relancez la commande."
    deploy_as cat "$DEPLOY_SSH/factory-production-hosts" </dev/null | as_user "$RUNNER_USER" bash -c 'cat > "$1/hosts"' _ "$tries"
    while IFS= read -r key <&3; do
      [ -n "$key" ] && old_key_public "$key" && [ -n "$BODY" ] || continue
      if old_key_gone "$key" "$tries"; then
        warn "${key##*/} n'entre pas sur le compte ${DEPLOY_SERVER%%@*} : si un autre compte du serveur de production l'accepte, retirez-la vous-même ($(printf '%s\n' "$PUB" | ssh-keygen -lf - 2>/dev/null || true))."
      else bodies="$bodies $BODY"; fi
    done 3<<EOF
$found
EOF
    if [ -n "$bodies" ]; then
      # The removal is by whole field, never a part of one; no single quote in it.
      script="cd && umask 077 && f=.ssh/authorized_keys && (set -C; cat \$f > \$f.avant-\$(date +%Y%m%d-%H%M%S)) && awk -v k=\"$bodies \" \"{ for (n = 1; n <= NF; n++) if (index(k, \\\" \\\" \\\$n \\\" \\\")) next } 1\" \$f > \$f.new && mv -f \$f.new \$f && echo Retirées."
      echo "  Leur accès au serveur de production se retire avec le vôtre. Dans un autre Terminal, sur votre ordinateur (une copie datée est faite d'abord) :"
      printf "\n     ssh -p %s %s '%s'\n\n" "$PROD_PORT" "${DEPLOY_SERVER%:*}" "$script"
      printf '%s ' "  Appuyez sur Entrée quand c'est fait : je vérifie avant de supprimer." >&2
      read -r _ || true
    fi
  fi
  while IFS= read -r key <&3; do
    [ -n "$key" ] || continue
    left=0
    if ! old_key_public "$key"; then warn "Gardée : $key. Elle a un mot de passe, je ne peux pas savoir quels accès lui retirer."; continue; fi
    if [ -n "$BODY" ]; then
      if [ -n "$tries" ] && ! old_key_gone "$key" "$tries"; then
        warn "Gardée : $key. Le serveur de production l'accepte encore, ou n'a pas répondu clairement. Relancez la commande pour finir."
        continue
      fi
      for id in $(printf '%s\n' "$list" | awk -v k="$BODY" '$4 == k { print $1 }'); do
        gh api -X DELETE "repos/$REPO/keys/$id" >/dev/null 2>&1 || left=1
      done
    fi
    if [ "$left" = 0 ] && as_user "$RUNNER_USER" rm -f -- "$key" "$key.pub"; then ok "Supprimée : $key"
    else warn "Pas supprimée jusqu'au bout : $key. Relancez la commande pour finir."; fi
  done 3<<EOF
$found
EOF
  if [ -n "$tries" ]; then as_user "$RUNNER_USER" rm -f -- "$tries/hosts" "$tries/cle" </dev/null; as_user "$RUNNER_USER" rmdir -- "$tries" </dev/null || true; fi
}

if [ "${DEV_SERVER_TEST:-}" != 1 ]; then main "$@"; fi
