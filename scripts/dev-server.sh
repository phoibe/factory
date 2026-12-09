#!/usr/bin/env bash
# Prépare le serveur de dev et y ajoute les 4 runners d'un projet privé de la factory, sous deux comptes séparés :
#   - 2 runners pour le code du projet (contrôles, aperçus), sous le compte « factory-runner » (ou le compte isolé déjà
#     en place sur le serveur) ;
#   - 2 runners pour les clés (les petites étapes de la factory, qui tiennent les clés du projet et ne lancent jamais
#     son code), sous le compte « factory-cles », dont le dossier est fermé à tous les autres comptes.
# À la fin, il vérifie que le compte du code ne peut pas entrer chez le compte des clés (« Séparation vérifiée »).
# À lancer dans un terminal du serveur de dev (Linux), pas sur le Mac :
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/stable/scripts/dev-server.sh) mon-appli
#
# Les runners légers des versions précédentes (option « --leger », qui n'existe plus) sont remplacés par les runners des
# clés : un runner léger occupé par une tâche reste en place jusqu'à la prochaine fois que la commande est lancée.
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
# The key runners' only label: registered without the default labels, so no job asking for « self-hosted » or
# « factory-dev » (project code) ever lands on them; only the factory's short jobs, which hold the keys, ask for it.
KEY_LABEL=factory-cles
WANTED_KEYS=2
# The second account, that owns and starts the key runners: it never runs project code, and the code account can
# neither read nor write its folders.
KEY_USER=factory-cles
KEY_HOME=${DEV_SERVER_KEY_ROOT:-/home/$KEY_USER/actions-runners}
# The light runners of earlier versions (one account for everything): only looked for, to be replaced.
LIGHT_LABEL=factory-leger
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
# The same as root, keeping the runner's registration key (and the leave to register as root) from the environment,
# where only root and the owner can read it: never on a command line, never in the environment of another account.
root_keep_key() {
  if [ "$(id -u)" = 0 ]; then "$@"; else sudo --preserve-env=ACTIONS_RUNNER_INPUT_TOKEN,RUNNER_ALLOW_RUNASROOT "$@"; fi
}
# Commands run as account $1, that owns runners (runuser as root: a root-only server may have no sudo). Never with
# the registration key: it is taken out of their environment.
as_user() {
  local user=$1
  shift
  if [ "$(id -u)" = 0 ]; then runuser -u "$user" -- env -u ACTIONS_RUNNER_INPUT_TOKEN HOME="$(getent passwd "$user" | cut -d: -f6)" "$@"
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
    # The key account is isolated too, but it is never the code account: its runners hold the keys.
    case "$owner" in ''|root|"$me"|"$DEDICATED_USER"|"$KEY_USER") continue ;; esac
    if isolated "$owner"; then RUNNER_USER=$owner; break; fi
  done <<EOF
$(root find $SCAN_DIRS -maxdepth 6 -name .runner 2>/dev/null || true)
EOF
  RUNNER_HOME=${DEV_SERVER_ROOT:-/home/$RUNNER_USER/actions-runners}
  if [ "$RUNNER_USER" != "$DEDICATED_USER" ]; then ok "Les runners tournent sous le compte isolé déjà en place sur ce serveur : $RUNNER_USER"; fi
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
  as_user "$RUNNER_USER" touch "$marker"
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
  # shellcheck disable=SC2086
  root find "$RUNNER_HOME" $SCAN_DIRS -maxdepth 6 -name .runner 2>/dev/null | awk -v keys="$KEY_HOME/" 'index($0, keys) != 1' || true
}

# The folder of this server that holds this project's runner called $1, empty when it is not on this server.
local_dir() {
  local f d
  while IFS= read -r f; do
    d=${f%/.runner}
    if [ "$(runner_name "$d")" = "$1" ] && of_this_project "$d"; then printf '%s' "$d"; return; fi
  done <<EOF
$(runner_files "$1")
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
prune_dead() {
  local id name labels status busy pruned=0
  while read -r id name labels status busy <&3; do
    [ -n "$id" ] && [ "$status" != online ] || continue
    [ -n "$(own_number "$name")" ] || own_family "$name" || continue
    [ -z "$(local_dir "$name")" ] || continue
    gh api -X DELETE "repos/$REPO/actions/runners/$id" >/dev/null
    warn "Runner $name retiré chez GitHub : hors ligne, il n'avait plus de dossier sur ce serveur"
    pruned=1; CHANGED=1
  done 3<<EOF
$RUNNER_LIST
EOF
  if [ "$pruned" = 1 ]; then RUNNER_LIST=$(list_runners); fi
}

# Unregisters runner $2 (GitHub id $1) of folder $3, stops its service and deletes its folder; $4 is the line shown.
remove_runner() {
  remove_unit "$3"
  gh api -X DELETE "repos/$REPO/actions/runners/$1" >/dev/null
  root rm -rf "$3"
  ok "${4:-Runner $2 retiré (numéro en trop)}"
  CHANGED=1
}

# The lowest number from 1 to $WANTED that no runner of the project uses, empty when they are all taken.
free_number() {
  local n
  for n in $(seq 1 "$WANTED"); do
    if ! on_github "$PREFIX$n" && ! exists "$RUNNER_HOME/$SLUG-$n"; then printf '%s' "$n"; return; fi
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

# A fresh folder only root can enter, beside the administrator's cache: never in the temporary folder, which may forbid
# running programs (noexec), and where other accounts of the server can write.
root_stage() {
  root mkdir -p "$CACHE_DIR/stage"
  root chmod 700 "$CACHE_DIR/stage"
  root mktemp -d -p "$CACHE_DIR/stage"
}

# The runner's own system libraries (ICU…), missing on a minimal Debian. Run by the administrator from his own copy
# of the archive, never from the runner's folder, which the jobs can rewrite.
runner_dependencies() {
  local archive=$1 tmp
  tmp=$(root_stage)
  root tar -xzf "$archive" -C "$tmp"
  in_dir "$tmp" ./bin/installdependencies.sh >/dev/null 2>&1 || warn "Bibliothèques du runner : installation incomplète (sans gravité si le runner démarre)"
  root rm -rf "$tmp"
}

# Registers runner $2 in folder $3, owned by account $1, unpacked fresh from the administrator's archive. Its labels:
# the factory label, or the flags given after (the key runners).
# The registration key lets whoever holds it add a runner of their own to the project, one that could receive the key
# jobs: only root holds it. The runner is unpacked and registered by root in a folder only root can reach (root_stage,
# never in the account's home, where the account could swap it), given to its account, then
# moved into place. The key goes through root's environment (config.sh reads ACTIONS_RUNNER_INPUT_TOKEN), never on a
# command line, which any account of the server can read.
add_runner() {
  local user=$1 name=$2 dir=$3 archive token stage
  shift 3
  [ $# -gt 0 ] || set -- --labels "$LABEL"
  archive=$(runner_archive)
  runner_dependencies "$archive"
  token=$(gh api -X POST "repos/$REPO/actions/runners/registration-token" --jq .token)
  stage=$(root_stage)
  root mkdir "$stage/runner"
  root tar -xzf "$archive" -C "$stage/runner"
  (
    export ACTIONS_RUNNER_INPUT_TOKEN=$token RUNNER_ALLOW_RUNASROOT=1
    root_keep_key bash -c 'cd "$1" && shift && exec "$@"' _ "$stage/runner" \
      ./config.sh --unattended --url "https://github.com/$REPO" --name "$name" "$@" --replace >/dev/null
  ) || { root rm -rf "$stage"; return 1; }
  root chown -R "$user:" "$stage/runner"
  root mv -T "$stage/runner" "$dir"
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
    root systemctl enable --now "$unit" >/dev/null
    ok "Runner $(runner_name "$dir") : démarrage automatique avec le serveur activé"
    CHANGED=1
    return 0
  fi
  root systemctl enable --now "$unit" >/dev/null 2>&1 || true
  ok "Runner $(runner_name "$dir") : il garde son démarrage automatique ($unit)"
}

ensure_runners() {
  say "Runners de $REPO sur le serveur"
  local host count=0 id name labels status busy dir n extras=""
  host=$(hostname | tr -c 'A-Za-z0-9-\n' '-')
  PREFIX="$host-${REPO#*/}-"
  SLUG=$(printf '%s' "$REPO" | tr '/' '-')
  RUNNER_LIST=$(list_runners)
  prune_dead
  clean_leftovers
  # The list comes on fd 3: the commands inside the loop keep the terminal as their input.
  while read -r id name labels status busy <&3; do
    [ -n "$id" ] || continue
    # Key runners and old light runners are not among the two: never counted, never given the factory label
    # (ensure_key_runners).
    case ",$labels," in *",$KEY_LABEL,"*|*",$LIGHT_LABEL,"*) continue ;; esac
    dir=$(local_dir "$name")
    if [ -z "$dir" ]; then
      if [ "$status" = online ]; then status="en ligne"; else status="hors ligne"; fi
      warn "Runner $name ($status) pas sur ce serveur : je le laisse chez GitHub, sans le compter"
      continue
    fi
    # A runner of the key account never becomes a code runner, whatever its labels.
    case "$dir" in "$KEY_HOME"/*) continue ;; esac
    if [ "$(root stat -c %U "$dir" 2>/dev/null || true)" = "$KEY_USER" ]; then continue; fi
    count=$((count + 1))
    case ",$labels," in
      *",$LABEL,"*) ok "Runner $name déjà là, je le garde" ;;
      *) gh api -X POST "repos/$REPO/actions/runners/$id/labels" -f "labels[]=$LABEL" >/dev/null
         ok "Runner $name déjà là, je le garde (étiquette de la factory ajoutée)"; CHANGED=1 ;;
    esac
    start_on_boot "$dir"
    n=$(own_number "$name")
    if [ -n "$n" ] && [ "$n" -gt "$WANTED" ] && [ "$dir" = "$RUNNER_HOME/$SLUG-$n" ]; then
      extras="$extras$n $id $name ${busy:-false} $dir
"
    fi
  done 3<<EOF
$RUNNER_LIST
EOF
  n=1
  while [ "$count" -lt "$WANTED" ]; do
    name="$PREFIX$n"
    if on_github "$name" || exists "$RUNNER_HOME/$SLUG-$n"; then n=$((n + 1)); continue; fi
    add_runner "$RUNNER_USER" "$name" "$RUNNER_HOME/$SLUG-$n"
    start_on_boot "$RUNNER_HOME/$SLUG-$n"
    count=$((count + 1)); CHANGED=1; n=$((n + 1))
  done
  # Numbers above $WANTED (left by an earlier install that went wrong): the project keeps runners 1 to $WANTED. Such a
  # runner moves to the lowest free number (the new one is added first), or simply goes when the project has enough.
  # One busy with a job is left alone, so that no work is cut off.
  while read -r n id name busy dir <&4; do
    [ -n "$n" ] || continue
    if [ "$busy" = true ]; then
      warn "Runner $name occupé par une tâche : je le laisse, relancez la commande plus tard pour le retirer"
      continue
    fi
    if [ "$count" -le "$WANTED" ]; then
      n=$(free_number)
      [ -n "$n" ] || continue
      add_runner "$RUNNER_USER" "$PREFIX$n" "$RUNNER_HOME/$SLUG-$n"
      start_on_boot "$RUNNER_HOME/$SLUG-$n"
      RUNNER_LIST=$(list_runners)
      count=$((count + 1))
    fi
    remove_runner "$id" "$name" "$dir"
    count=$((count - 1))
  done 4<<EOF
$(printf '%s' "$extras" | sort -rn)
EOF
}

# The name and folder of key runner number $1 (« <host>-<project>-cles », then « …-cles-2 »).
key_name() { if [ "$1" = 1 ]; then printf '%scles' "$PREFIX"; else printf '%scles-%s' "$PREFIX" "$1"; fi; }
key_dir() { if [ "$1" = 1 ]; then printf '%s/%s-cles' "$KEY_HOME" "$SLUG"; else printf '%s/%s-cles-%s' "$KEY_HOME" "$SLUG" "$1"; fi; }

# The key runners of the project on this server, owned and started by the key account: added once, then kept and started
# on boot. Two, so that a short job waiting for something (the queue lock, a preview) never holds them all. Then the
# light runners of earlier versions go. Their folder was open to the code account: nothing of them is moved or kept,
# the key runners were unpacked fresh above; a light runner busy with a job stays until the next run.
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
    # A folder left by an install cut halfway: no runner on GitHub uses it.
    if exists "$dir"; then remove_unit "$dir"; root rm -rf "$dir"; fi
    add_runner "$KEY_USER" "$name" "$dir" --no-default-labels --labels "$KEY_LABEL"
    start_on_boot "$dir"
    KEYS_HERE=$((KEYS_HERE + 1))
    CHANGED=1
  done
  RUNNER_LIST=$(list_runners)
  # The list comes on fd 3: the commands inside the loop keep the terminal as their input.
  while read -r id name labels status busy <&3; do
    [ -n "$id" ] || continue
    case ",$labels," in *",$LIGHT_LABEL,"*) ;; *) continue ;; esac
    dir=$(local_dir "$name")
    if [ -z "$dir" ]; then
      warn "Ancien runner léger $name pas sur ce serveur : je le laisse chez GitHub"
      continue
    fi
    if [ "$busy" = true ]; then
      warn "Ancien runner léger $name occupé par une tâche : je le laisse, relancez la commande un peu plus tard pour le retirer"
      continue
    fi
    remove_runner "$id" "$name" "$dir" "Ancien runner léger $name retiré (remplacé par les runners des clés)"
  done 3<<EOF
$RUNNER_LIST
EOF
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
  ok "Séparation vérifiée : le compte du code ne peut pas entrer chez le compte des clés"
}

main() {
  check_machine
  need_gh
  local old_light=0 arg
  REPO=""
  for arg in "$@"; do
    case "$arg" in
      --leger) old_light=1 ;;
      -*) die "Option inconnue : $arg (la commande se lance avec le nom du projet seulement)" ;;
      *) REPO=$arg ;;
    esac
  done
  if [ "$old_light" = 1 ]; then ok "L'option --leger n'est plus nécessaire : la commande installe maintenant tout ce qu'il faut d'elle-même"; fi
  if [ -z "$REPO" ]; then choose_project; else case "$REPO" in */*) ;; *) REPO="$OWNER_LOGIN/$REPO" ;; esac; fi
  check_project
  CHANGED=0
  pick_user
  ensure_user
  ensure_key_user
  install_software
  ensure_runners
  ensure_key_runners
  verify_separation
  local here=$((WANTED + KEYS_HERE)) missing=$((WANTED_KEYS - KEYS_HERE))
  if [ "$CHANGED" = 0 ]; then ok "Rien à ajouter : le projet a déjà ses $here runners sur ce serveur"; fi
  say "C'est prêt 🎉 $here runners prêts sur ce serveur pour ${REPO#*/}"
  if [ "$missing" -gt 0 ]; then
    if [ "$missing" = 1 ]; then
      warn "Il en manque 1 sur $((WANTED + WANTED_KEYS)) : un runner des clés du même nom est déjà installé sur une autre machine, je n'y ai pas touché. Si cette machine n'existe plus, supprimez-le dans les réglages du projet (lien ci-dessous), puis relancez la commande."
    else
      warn "Il en manque $missing sur $((WANTED + WANTED_KEYS)) : des runners des clés du même nom sont déjà installés sur une autre machine, je n'y ai pas touché. Si cette machine n'existe plus, supprimez-les dans les réglages du projet (lien ci-dessous), puis relancez la commande."
    fi
  fi
  echo "  Ils apparaissent « Idle » (connectés) dans les réglages du projet : https://github.com/$REPO/settings/actions/runners"
  echo "  Ils redémarrent tout seuls avec le serveur. Pour un autre projet privé, relancez la même commande avec son nom."
}

if [ "${DEV_SERVER_TEST:-}" != 1 ]; then main "$@"; fi
