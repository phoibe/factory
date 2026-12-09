#!/usr/bin/env bash
# Prépare le serveur de dev et y ajoute les 2 runners d'un projet privé de la factory.
# À lancer dans un terminal du serveur de dev (Linux), pas sur le Mac :
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/stable/scripts/dev-server.sh) mon-appli
#
# Avec « --leger » après le nom du projet, il ajoute aussi deux runners légers : ils ne prennent que les petites étapes de la
# factory (quelques secondes chacune), qui n'attendent alors plus derrière une suite de tests.
#
# Sans nom de projet, le script liste vos projets privés de la factory et vous fait choisir.
# La première fois, il installe ce qu'il faut (GitHub CLI, Node.js, logiciels des contrôles avec navigateur).
# Il peut être relancé autant de fois que voulu : il n'ajoute que ce qui manque, sans doublon.
# Les runners vont chercher leur travail chez GitHub : rien à ouvrir sur le serveur (il reste derrière Tailscale).
set -euo pipefail
# A failure inside « $(…) » stops the script too (bash leaves it running by default).
shopt -s inherit_errexit

# The label every factory workflow targets on the dev server (see docs/adr/0001-serveur-de-dev-avec-secours-github.md).
LABEL=factory-dev
WANTED=2
# The light runner's only label (scripts/lib/runners.mjs, LIGHT_LABEL): registered without the default labels, so no
# job asking for « self-hosted » (a test suite) ever lands on it; only the short relay jobs ask for it.
LIGHT_LABEL=factory-leger
WANTED_LIGHT=2
# Room one more runner takes (its own copy of the runner software, measured at 683 MB), the archive downloaded once
# (counted only when the cache holds none), and the share of the disk always left free (issue #745).
RUNNER_MB=700
ARCHIVE_MB=250
KEEP_FREE_PCT=5
# The server reports its free space to the factory: one Actions variable of the factory, {"free":<percent>,"at":<epoch>}.
FACTORY_REPO=phoibe/factory
DISK_VAR=FACTORY_DEV_DISK
PLAYWRIGHT_VERSION=1.56.1
NODE_MAJOR=22
SOFTWARE_VERSION=1
DEDICATED_USER=factory-runner

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok()   { printf '  ✅ %s\n' "$*"; }
warn() { printf '  ⚠️  %s\n' "$*"; }
die()  { printf '\n❌ %s\n' "$*" >&2; exit 1; }
ask()  { local a; printf '%s ' "$1" >&2; read -r a || die "Pas de réponse : rien n'a été fait. Relancez la commande dans un terminal."; printf '%s' "$a"; }

# Commands that need the administrator: directly as root, otherwise through sudo.
root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }
# Commands run as the dedicated user that owns the runners (runuser as root: a root-only server may have no sudo).
as_runner() {
  if [ "$(id -u)" = 0 ]; then runuser -u "$RUNNER_USER" -- env HOME="$(getent passwd "$RUNNER_USER" | cut -d: -f6)" "$@"
  else sudo -u "$RUNNER_USER" "$@"; fi
}
# The dedicated user's home is closed to the owner (0750 on Ubuntu): every look inside it goes through root.
exists() { root test -e "$1"; }
# Runs « $2… » inside folder $1, as root (in_dir) or as the dedicated user (in_dir_as_runner).
in_dir() { local d=$1; shift; root bash -c 'cd "$1" && shift && exec "$@"' _ "$d" "$@"; }
in_dir_as_runner() { local d=$1; shift; as_runner bash -c 'cd "$1" && shift && exec "$@"' _ "$d" "$@"; }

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
}

# Jobs run project code: never as root nor as the owner (whose home holds his GitHub login), always as a dedicated
# user. A server that already runs runners under its own isolated account (outside the sudo, docker, adm groups and
# the owner's group, often behind firewall rules written for that account) keeps it: new runners join that account
# instead of opening a second one that those rules would not cover.
pick_user() {
  local f d owner me
  me=$(id -un)
  RUNNER_USER=$DEDICATED_USER
  # shellcheck disable=SC2086
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    d=${f%/.runner}
    owner=$(root stat -c %U "$d" 2>/dev/null || true)
    case "$owner" in ''|root|"$me"|"$DEDICATED_USER") continue ;; esac
    if isolated "$owner"; then RUNNER_USER=$owner; break; fi
  done <<EOF
$(root find $SCAN_DIRS -maxdepth 6 -name .runner 2>/dev/null || true)
EOF
  RUNNER_HOME=${DEV_SERVER_ROOT:-/home/$RUNNER_USER/actions-runners}
  if [ "$RUNNER_USER" != "$DEDICATED_USER" ]; then ok "Les runners tournent sous le compte isolé déjà en place sur ce serveur : $RUNNER_USER"; fi
}

# User $1 is in none of the groups that would open the owner's files, the administrator or Docker to the jobs.
isolated() {
  local g me
  me=$(id -un)
  for g in $(id -nG "$1" 2>/dev/null || echo sudo); do
    case "$g" in sudo|wheel|admin|adm|docker|lxd|root|"$me") return 1 ;; esac
  done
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
choose_project() {
  local list i=0 c line
  list=$(gh repo list "$OWNER_LOGIN" --visibility private --no-archived --limit 100 --json nameWithOwner --jq '.[].nameWithOwner' 2>/dev/null || true)
  say "Pour quel projet privé ajouter les runners ?"
  for line in $list; do
    gh api "repos/$line/contents/factory.config.json" >/dev/null 2>&1 || continue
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
  local info private admin
  info=$(gh api "repos/$REPO" --jq '"\(.private) \(.permissions.admin) \(.full_name)"' 2>/dev/null) || die "Je ne trouve pas le projet $REPO. Vérifiez son nom (ou lancez la commande sans nom pour choisir dans la liste)."
  read -r private admin REPO <<EOF
$info
EOF
  # From here on REPO has GitHub's own spelling: folders and runner names stay the same whatever was typed.
  [ "$private" = true ] || die "$REPO est un projet public : ses tâches tournent sur les machines GitHub, gratuites pour lui. Pour votre sécurité, un projet public n'a jamais de runner sur le serveur."
  gh api "repos/$REPO/contents/factory.config.json" >/dev/null 2>&1 || die "$REPO n'est pas dans la factory : faites-le d'abord entrer avec l'outil Mac « Adopter un projet »."
  [ "$admin" = true ] || die "Le compte GitHub connecté sur ce serveur n'est pas administrateur de $REPO : il ne peut pas y ajouter de runner. Connectez-vous avec le compte propriétaire du projet (gh auth login), puis relancez."
}

# ---- Logiciels (une fois par serveur) -----------------------------------------------------------
ensure_user() {
  id "$RUNNER_USER" >/dev/null 2>&1 || root useradd --create-home --shell /bin/bash "$RUNNER_USER"
  as_runner mkdir -p "$RUNNER_HOME"
}

install_software() {
  local marker="$RUNNER_HOME/.factory-software-$SOFTWARE_VERSION" major
  if exists "$marker"; then ok "Logiciels du serveur déjà installés"; return; fi
  say "Installation des logiciels du serveur (une seule fois, quelques minutes)"
  root apt-get update -qq
  root apt-get install -y -qq curl git jq tar unzip ca-certificates >/dev/null
  # The system Node.js (the one the administrator sees), not one installed for a single user.
  major=$( (root node --version 2>/dev/null || echo v0) | sed -E 's/^v([0-9]+).*/\1/')
  if [ "$major" -lt "$NODE_MAJOR" ]; then
    curl -fsSL "https://deb.nodesource.com/setup_$NODE_MAJOR.x" | root bash >/dev/null
    root apt-get install -y -qq nodejs >/dev/null
  fi
  # System libraries Chromium needs for the browser checks (accessibility and journey tests).
  root npx -y "playwright@$PLAYWRIGHT_VERSION" install-deps chromium
  as_runner touch "$marker"
  ok "Logiciels installés (Node.js $NODE_MAJOR, Git, bibliothèques du navigateur des contrôles)"
}

# ---- Runners ------------------------------------------------------------------------------------
# One « id name label,label status busy » line per runner GitHub knows for this project.
list_runners() { gh api "repos/$REPO/actions/runners" --paginate --jq '.runners[] | "\(.id) \(.name) \([.labels[].name] | join(",")) \(.status) \(.busy)"'; }

# A field of the runner configured in folder $1 (empty when its configuration never finished).
runner_field() { root sed -n "s/.*\"$2\": *\"\([^\"]*\)\".*/\1/p" "$1/.runner" 2>/dev/null | head -1 || true; }
runner_name() { runner_field "$1" agentName; }
# The runner in folder $1 belongs to this project.
of_this_project() { [ "$(runner_field "$1" gitHubUrl)" = "https://github.com/$REPO" ]; }

# The folder of this server that holds this project's runner called $1, empty when it is not on this server.
local_dir() {
  local f d
  # shellcheck disable=SC2086
  while IFS= read -r f; do
    d=${f%/.runner}
    if [ "$(runner_name "$d")" = "$1" ] && of_this_project "$d"; then printf '%s' "$d"; return; fi
  done <<EOF
$(root find "$RUNNER_HOME" $SCAN_DIRS -maxdepth 6 -name .runner 2>/dev/null || true)
EOF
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

# Runners this command made on this server that are offline on GitHub and have no folder here any more (an install
# that failed halfway): « id name », to delete on GitHub so that their number is used again instead of a new one.
dead_runners() {
  local id name labels status busy
  while read -r id name labels status busy <&3; do
    [ -n "$id" ] && own_name "$name" && [ "$status" != online ] || continue
    [ -z "$(local_dir "$name")" ] || continue
    printf '%s %s\n' "$id" "$name"
  done 3<<EOF
$RUNNER_LIST
EOF
}

# Unregisters runner $2 (GitHub id $1) of folder $3, stops its service and deletes its folder.
remove_runner() {
  remove_unit "$3"
  gh api -X DELETE "repos/$REPO/actions/runners/$1" >/dev/null
  root rm -rf "$3"
  ok "Runner $2 retiré (numéro en trop)"
  CHANGED=1
}

# The lowest number from 1 to $WANTED that no runner of the project uses, empty when they are all taken.
free_number() {
  local n
  for n in $(seq 1 "$WANTED"); do
    if ! on_github "$PREFIX$n" && ! planned_dir "$RUNNER_HOME/$SLUG-$n"; then printf '%s' "$n"; return; fi
  done
}

# The runner archive, kept in a cache that belongs to the administrator: the dedicated user can read it, never change
# it, since the administrator also runs a program taken from it (installdependencies.sh).
runner_archive() {
  local version file
  version=$(gh api repos/actions/runner/releases/latest --jq .tag_name)
  version=${version#v}
  file="$CACHE_DIR/actions-runner-linux-$ARCH-$version.tar.gz"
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

# The runner's own system libraries (ICU…), missing on a minimal Debian. Run by the administrator from his own copy
# of the archive, never from the runner's folder, which the jobs can rewrite.
runner_dependencies() {
  local archive=$1 tmp
  tmp=$(root mktemp -d)
  root tar -xzf "$archive" -C "$tmp"
  in_dir "$tmp" ./bin/installdependencies.sh >/dev/null 2>&1 || warn "Bibliothèques du runner : installation incomplète (sans gravité si le runner démarre)"
  root rm -rf "$tmp"
}

# Registers runner $1 in folder $2. Its labels: the factory label, or the flags given after (the light runner).
add_runner() {
  local name=$1 dir=$2 archive token
  shift 2
  [ $# -gt 0 ] || set -- --labels "$LABEL"
  # Written before anything else of this runner, with its project and name: a relaunch then knows it was started and
  # not finished (clean_half_installed), and by which project (another one's folder can bear the same name). A disk too full to hold it stops here, before the archive or the registration.
  printf '%s %s\n' "$REPO" "$name" | as_runner tee "$(marker_for "${dir##*/}")" >/dev/null \
    || die "Je n'arrive pas à écrire dans le dossier des runners (disque plein, ou droits modifiés) : rien n'a été ajouté. Vérifiez la place libre, puis relancez la commande."
  archive=$(runner_archive)
  runner_dependencies "$archive"
  token=$(gh api -X POST "repos/$REPO/actions/runners/registration-token" --jq .token)
  as_runner mkdir -p "$dir"
  as_runner tar -xzf "$archive" -C "$dir"
  in_dir_as_runner "$dir" ./config.sh --unattended --url "https://github.com/$REPO" --token "$token" --name "$name" "$@" --replace >/dev/null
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

# The runner in folder $1 starts with the server (a systemd service), and is started now in case it was not.
# Nothing inside the runner's folder (which its jobs can rewrite) is ever run by the administrator: the service is
# found, or written, and driven by systemctl only.
start_on_boot() {
  local dir=$1 owner unit
  # The service starts runsvc.sh from the runner's root, where svc.sh used to copy it: copied by the runner's own
  # user, like any other file of its folder.
  if ! exists "$dir/runsvc.sh" && exists "$dir/bin/runsvc.sh" && [ "$(root stat -c %U "$dir")" != root ]; then
    in_dir_as_runner "$dir" cp bin/runsvc.sh runsvc.sh
  fi
  unit=$(hand_unit "$dir")
  [ -n "$unit" ] || unit=$(svc_unit "$dir")
  if [ -z "$unit" ]; then
    owner=$(root stat -c %U "$dir")
    if [ "$owner" = root ]; then
      warn "Runner $(runner_name "$dir") installé par l'administrateur : je n'y touche pas, il garde son propre démarrage"
      return 0
    fi
    [ -n "$owner" ] || owner=$RUNNER_USER
    unit=$(write_unit "$dir" "$owner")
    root systemctl enable --now "$unit" >/dev/null
    ok "Runner $(runner_name "$dir") : démarrage automatique avec le serveur activé"
    CHANGED=1
    return 0
  fi
  root systemctl enable --now "$unit" >/dev/null 2>&1 || true
  ok "Runner $(runner_name "$dir") : il garde son démarrage automatique ($unit)"
}

# A folder of this server, or one the plan being made adds (MADE, set by plan_runners only).
MADE=""
planned_dir() { exists "$1" || [[ $'\n'"$MADE"$'\n' == *$'\n'"$1"$'\n'* ]]; }

# Everything ensure_runners does to the project's runners, light ones too when $1 is 1, one tab-separated action per
# line, worked out from RUNNER_LIST and the folders of this server without changing anything. The space check counts
# the « add » and « light-add » lines of this same plan (count_additions), so it counts exactly what the run adds.
# GitHub's list and the folders change as the plan goes (runners pruned, added, removed) in local copies only.
plan_runners() {
  local light=$1 RUNNER_LIST=$RUNNER_LIST MADE="" count=0 id name labels status busy dir n extras="" here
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
    # The light runner is not one of the two: never counted, never given the factory label (light actions below).
    case ",$labels," in *",$LIGHT_LABEL,"*) continue ;; esac
    dir=$(local_dir "$name")
    if [ -z "$dir" ]; then
      if [ "$status" = online ]; then status="en ligne"; else status="hors ligne"; fi
      printf 'skip\t%s\t%s\n' "$name" "$status"
      continue
    fi
    count=$((count + 1))
    case ",$labels," in *",$LABEL,"*) here=labelled ;; *) here=unlabelled ;; esac
    printf 'keep\t%s\t%s\t%s\t%s\n' "$id" "$name" "$dir" "$here"
    n=$(own_number "$name")
    if [ -n "$n" ] && [ "$n" -gt "$WANTED" ] && [ "$dir" = "$RUNNER_HOME/$SLUG-$n" ]; then
      extras="$extras$n$tab$id$tab$name$tab${busy:-false}$tab$dir
"
    fi
  done 3<<EOF
$RUNNER_LIST
EOF
  n=1
  while [ "$count" -lt "$WANTED" ]; do
    name="$PREFIX$n"
    if on_github "$name" || planned_dir "$RUNNER_HOME/$SLUG-$n"; then n=$((n + 1)); continue; fi
    plan_add "$name" "$RUNNER_HOME/$SLUG-$n"
    count=$((count + 1)); n=$((n + 1))
  done
  # Numbers above $WANTED (left by an earlier install that went wrong): the project keeps runners 1 to $WANTED. Such a
  # runner moves to the lowest free number (the new one is added first), or simply goes when the project has enough.
  # One busy with a job is left alone, so that no work is cut off.
  while IFS="$tab" read -r n id name busy dir <&4; do
    [ -n "$n" ] || continue
    if [ "$busy" = true ]; then printf 'busy\t%s\n' "$name"; continue; fi
    if [ "$count" -le "$WANTED" ]; then
      n=$(free_number)
      [ -n "$n" ] || continue
      plan_add "$PREFIX$n" "$RUNNER_HOME/$SLUG-$n"
      count=$((count + 1))
    fi
    printf 'remove\t%s\t%s\t%s\n' "$id" "$name" "$dir"
    RUNNER_LIST=$(printf '%s\n' "$RUNNER_LIST" | awk -v n="$name" '$2!=n')
    count=$((count - 1))
  done 4<<EOF
$(printf '%s' "$extras" | sort -rn)
EOF
  printf 'numbered-done\n'
  [ "$light" = 1 ] || return 0
  # The light runners (« <prefix>leger », then « <prefix>leger-2 »): added once, then kept and started on boot.
  printf 'light\n'
  for n in $(seq 1 "$WANTED_LIGHT"); do
    if [ "$n" = 1 ]; then name="${PREFIX}leger"; dir="$RUNNER_HOME/$SLUG-leger"
    else name="${PREFIX}leger-$n"; dir="$RUNNER_HOME/$SLUG-leger-$n"; fi
    here=$(local_dir "$name")
    if on_github "$name" && [ -n "$here" ]; then printf 'light-keep\t%s\t%s\n' "$name" "$here"; continue; fi
    if on_github "$name"; then printf 'light-foreign\t%s\n' "$name"; continue; fi
    printf 'light-add\t%s\t%s\n' "$name" "$dir"
  done
  printf 'light-done\n'
}

# In plan_runners: runner $1 is added in folder $2, which GitHub then lists and this server then holds.
plan_add() {
  printf 'add\t%s\t%s\n' "$1" "$2"
  RUNNER_LIST="$RUNNER_LIST
0 $1 $LABEL offline false"
  MADE="$MADE
$2"
}

# The project's runners on this server: the plan of plan_runners carried out, light runners too when $1 is 1 (two,
# so that a short job waiting for something, the queue lock or a preview, never holds them all).
ensure_runners() {
  say "Runners de $REPO sur le serveur"
  local plan action a b c d
  CHANGED=0
  # Read again here, not reused from the start: a runner may have taken a job during the install steps (minutes), and
  # one busy with a job is never removed.
  RUNNER_LIST=$(list_runners)
  plan=$(plan_runners "${1:-0}")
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
      add) add_runner "$a" "$b"; start_on_boot "$b"; finish_install "$b"; CHANGED=1 ;;
      busy) warn "Runner $a occupé par une tâche : je le laisse, relancez la commande plus tard pour le retirer" ;;
      remove) remove_runner "$a" "$b" "$c" ;;
      numbered-done) if [ "$CHANGED" -eq 0 ]; then ok "Rien à ajouter : le projet a déjà ses $WANTED runners"; fi ;;
      light) say "Runners légers de $REPO" ;;
      light-keep) ok "Runner léger $a déjà là, je le garde"; start_on_boot "$b" ;;
      light-foreign) warn "Un runner $a existe chez GitHub mais pas sur ce serveur : je n'y touche pas" ;;
      # A folder left by an install cut halfway: no runner on GitHub uses it.
      light-add) if exists "$b"; then remove_unit "$b"; root rm -rf "$b"; fi
                 add_runner "$a" "$b" --no-default-labels --labels "$LIGHT_LABEL"
                 start_on_boot "$b"; finish_install "$b" ;;
      light-done) echo "  La factory y envoie les petites étapes dans le quart d'heure (vérification automatique des runners)." ;;
      *) die "Étape inconnue « $action » : rien de plus n'a été fait. Signalez-le." ;;
    esac
  done 3<<EOF
$plan
EOF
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

# Runner $1 was named by this command on this server: « <prefix><n> », « <prefix>leger » or « <prefix>leger-<n> ».
own_name() {
  local suffix=${1#"$PREFIX"}
  [ "$suffix" != "$1" ] || return 1
  case "$suffix" in leger) return 0 ;; leger-*) suffix=${suffix#leger-} ;; esac
  case "$suffix" in ''|*[!0-9]*) return 1 ;; esac
}

# The runner name this command gives the folder called $1 (« <slug>-<n> », « <slug>-leger », « <slug>-leger-<n> »);
# fails for any other folder name, other projects' included. The name is rebuilt, never read from a file.
name_for() {
  local suffix=${1#"$SLUG"-}
  [ "$suffix" != "$1" ] || return 1
  case "$suffix" in
    leger) ;;
    leger-*) case "${suffix#leger-}" in ''|*[!0-9]*) return 1 ;; esac ;;
    ''|*[!0-9]*) return 1 ;;
  esac
  printf '%s%s' "$PREFIX" "$suffix"
}

# The file that says the runner of folder $RUNNER_HOME/$1 was started and not finished.
marker_for() { printf '%s/.installing-%s' "$RUNNER_HOME" "$1"; }
# The runner of folder $1 is installed and started: its marker goes.
finish_install() { root rm -f "$(marker_for "${1##*/}")"; }

# GitHub's « id name labels status busy » line for runner $1, empty when GitHub does not list it.
github_line() { printf '%s\n' "$RUNNER_LIST" | awk -v n="$1" '$2==n { print; exit }'; }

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
# added, unless GitHub sees them online (the install did finish: only the marker goes). The first light runner cut
# before the markers existed (folder without a name, runner offline or absent on GitHub) is removed the same way;
# numbered runners cut then are clean_leftovers' work.
clean_half_installed() {
  local f base name dir id rname labels status busy mrepo mname
  while IFS= read -r f <&3; do
    [ -n "$f" ] || continue
    base=${f##*/.installing-}
    name=$(name_for "$base") || continue
    # Only a marker that names this project and this runner: « X-leger »'s runner n has the folder and the name of
    # « X »'s light runner n.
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
  # Only the first light runner's folder (« <slug>-leger »): no other project's folder can bear that name, whereas
  # « <slug>-leger-<n> » is also the folder of project « X-leger »'s runner n, which nothing here can tell apart.
  base="$SLUG-leger"
  name=$(name_for "$base")
  dir="$RUNNER_HOME/$base"
  if exists "$dir" && [ -z "$(runner_name "$dir")" ] && ! exists "$(marker_for "$base")"; then
    read -r id rname labels status busy <<EOF
$(github_line "$name")
EOF
    # Offline on GitHub, or never registered there (cut while the archive was unpacked).
    if [ "$status" != online ] && [ "$busy" != true ] && ! left_alone "$name" "$dir"; then
      drop_half_installed "$name" "$dir" "$id"
    fi
  fi
}

# The number of runners this run will add, light runners included when $1 is 1: the « add » lines of the very plan
# ensure_runners carries out, so the space check and the install cannot tell two stories.
count_additions() {
  local plan
  plan=$(plan_runners "$1")
  printf '%s\n' "$plan" | awk -F'\t' '$1 == "add" || $1 == "light-add" { n++ } END { printf "%d", n }'
}

# The nearest folder that exists on the way to $RUNNER_HOME: the disk the runners are (or will be) written to.
space_target() {
  local d=$RUNNER_HOME
  while [ "$d" != / ] && ! exists "$d"; do d=$(dirname "$d"); done
  printf '%s' "$d"
}

# The size and free space of that disk, in KB (DISK_TOTAL_KB, DISK_AVAIL_KB). A figure it cannot read stops the
# script: nothing is installed blind.
disk_kb() {
  local out total avail
  out=$(root df -Pk "$(space_target)" 2>/dev/null) || out=""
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

# The runner archive is already in the cache: no download to make room for.
archive_cached() {
  [ -n "$(root find "$CACHE_DIR" -maxdepth 1 -type f -name 'actions-runner-linux-*.tar.gz' -size +0 2>/dev/null | head -1 || true)" ]
}

# Adding $1 runners leaves at least $KEEP_FREE_PCT % of the disk free; otherwise it stops with the free space, the
# space needed and what is missing (sizes only). Nothing to add is never refused.
check_space() {
  local n=$1 need required what
  # A count that is not a number (a failed count) never lets the install through unchecked.
  case "$n" in ''|*[!0-9]*) die "Je n'arrive pas à compter les runners à ajouter : rien n'a été installé. Relancez la commande ; si cela recommence, signalez-le." ;; esac
  [ "$n" -gt 0 ] || return 0
  disk_kb
  need=$((n * RUNNER_MB * 1024))
  archive_cached || need=$((need + ARCHIVE_MB * 1024))
  required=$((need + (DISK_TOTAL_KB * KEEP_FREE_PCT + 99) / 100))
  [ "$DISK_AVAIL_KB" -lt "$required" ] || return 0
  if [ "$n" = 1 ]; then what="un runner"; else what="$n runners"; fi
  die "Pas assez de place sur le serveur pour ajouter $what : place libre $(in_go "$DISK_AVAIL_KB"), place nécessaire $(in_go "$required") (en gardant $KEEP_FREE_PCT % du disque libre), il manque $(in_go $((required - DISK_AVAIL_KB))). Rien n'a été installé : faites de la place, puis relancez la commande."
}

# ---- Relevé de la place libre (issue #745) -----------------------------------------------------
# The reporter the timer runs: the free space of the disk that holds the runners, and nothing else, sent to the
# factory. Quoted heredoc: written as is, nothing of this run goes into it.
disk_reporter() {
  cat <<'REPORTER'
#!/usr/bin/env bash
# Written by dev-server.sh of the software factory (issue #745). Sends the free space of the disk that holds the
# runners to the factory, as {"free":<percent>,"at":<epoch seconds>}: two numbers, nothing else leaves the server.
# Run every 5 minutes by factory-dev-disk.timer, under the account logged in with gh. Takes no argument.
set -euo pipefail
MOUNT=""; REPO=""; VAR=""
# The settings are read line by line, never run.
while IFS='=' read -r key value; do
  case "$key" in MOUNT) MOUNT=$value ;; REPO) REPO=$value ;; VAR) VAR=$value ;; esac
done < "$(dirname "$0")/disk-report.conf"
used=$(df -Pk "$MOUNT" 2>/dev/null | awk 'NR==2 { sub(/%$/, "", $5); print $5 }') || used=""
case "$used" in ''|*[!0-9]*) exit 1 ;; esac
used=$((10#$used))
[ "$used" -le 100 ] || exit 1
gh variable set "$VAR" --repo "$REPO" --body "{\"free\":$((100 - used)),\"at\":$(date +%s)}" >/dev/null
REPORTER
}

# Installs (again, on every run) the reporter, its settings and a timer that runs it every 5 minutes as the account
# running this command (the one logged in with gh), then sends a first reading. Never stops the command: the runners
# matter more than the reading.
install_disk_report() {
  local mount me service=factory-dev-disk
  say "Relevé de la place libre du serveur"
  me=$(id -un)
  mount=$(root df -Pk "$(space_target)" 2>/dev/null | awk 'NR==2 { m=$6; for (i = 7; i <= NF; i++) m = m " " $i; print m }') || mount=""
  case "$mount" in /*) ;; *) warn "Je n'arrive pas à trouver le disque des runners : le panneau affichera « place libre inconnue »."; return 0 ;; esac
  if ! { root mkdir -p "$LIB_DIR" && root chown root:root "$LIB_DIR" && root chmod 755 "$LIB_DIR" \
    && disk_reporter | root tee "$LIB_DIR/disk-report.sh" >/dev/null && root chmod 755 "$LIB_DIR/disk-report.sh" \
    && printf 'MOUNT=%s\nREPO=%s\nVAR=%s\n' "$mount" "$FACTORY_REPO" "$DISK_VAR" | root tee "$LIB_DIR/disk-report.conf" >/dev/null \
    && root chmod 644 "$LIB_DIR/disk-report.conf" \
    && printf '[Unit]\nDescription=Software factory: free space of the dev server\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=oneshot\nTimeoutStartSec=2min\nUser=%s\nExecStart="%s/disk-report.sh"\n' \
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
  else
    warn "La place libre n'a pas pu être envoyée : le panneau affichera « place libre inconnue » jusqu'à ce que la connexion GitHub du serveur soit renouvelée (gh auth login) et la commande relancée."
  fi
}

main() {
  check_machine
  need_gh
  local light=0 arg additions
  REPO=""
  for arg in "$@"; do
    case "$arg" in
      --leger) light=1 ;;
      -*) die "Option inconnue : $arg (la seule possible est --leger)" ;;
      *) REPO=$arg ;;
    esac
  done
  if [ -z "$REPO" ]; then choose_project; else case "$REPO" in */*) ;; *) REPO="$OWNER_LOGIN/$REPO" ;; esac; fi
  check_project
  pick_user
  runner_names
  # What an earlier install left behind goes first, even on a disk too full to add anything: it frees room, which
  # the check below then counts (installs cut by this version, then by earlier ones).
  clean_half_installed
  clean_leftovers
  # The reporter first too: only small files of the administrator, no runner, and a refused run is the one whose
  # free space the panel most needs to show.
  install_disk_report
  # No runner is written on the server, and none registered, before the room for the whole set is known.
  # An assignment, not an argument: a failed count stops the script (set -e ignores a failing « $(…) » argument).
  additions=$(count_additions "$light")
  check_space "$additions"
  ensure_user
  install_software
  ensure_runners "$light"
  say "C'est prêt 🎉 $WANTED runners prêts pour ${REPO#*/}"
  echo "  Ils apparaissent « Idle » (connectés) dans les réglages du projet : https://github.com/$REPO/settings/actions/runners"
  echo "  Ils redémarrent tout seuls avec le serveur. Pour un autre projet privé, relancez la même commande avec son nom."
}

if [ "${DEV_SERVER_TEST:-}" != 1 ]; then main "$@"; fi
