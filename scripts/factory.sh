#!/usr/bin/env bash
# Met un projet dans la software factory, sans rien faire à la main (ou presque).
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/main/scripts/factory.sh)
#
# Le script pose ses questions (nouveau projet ou projet existant, nom…) puis fait tout.
# Raccourcis possibles : « … factory.sh) nouveau mon-appli », « … adopter mon-appli », « … mise-en-ligne mon-appli »
# ou « … retirer mon-appli ».
#
# Il faut seulement l'outil GitHub `gh` (connecté). Aucun hébergeur n'est branché ici : il est choisi avec la
# stack, au cadrage, et la fiche projet dit alors quoi cliquer.
# Compatible avec le bash de macOS (3.2).
set -euo pipefail
# The adoption's temporary copy is removed however the script ends (an error, a « die »).
WORK_DIR=
# Set when a project that deploys itself is installed but its deployment is not ready (issue #962).
DEPLOY_LEFT=
trap '[ -n "$WORK_DIR" ] && rm -rf "$WORK_DIR"; :' EXIT

TEMPLATE="${FACTORY_TEMPLATE:-phoibe/factory-template}"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/factory"
TEMPLATE_FILES=".github/workflows/factory.yml .github/workflows/factory-sync.yml .github/ISSUE_TEMPLATE/feature.yml .github/ISSUE_TEMPLATE/bug.yml .github/ISSUE_TEMPLATE/project.yml .github/ISSUE_TEMPLATE/question.yml .github/ISSUE_TEMPLATE/config.yml"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok()   { printf '  ✅ %s\n' "$*"; }
warn() { printf '  ⚠️  %s\n' "$*"; }
die()  { printf '\n❌ %s\n' "$*" >&2; exit 1; }
# Pause between two GitHub polls. FACTORY_SH_NAP overrides it (the tests set 0).
nap()  { sleep "${FACTORY_SH_NAP:-$1}"; }
ask()  { local a; printf '%s ' "$1" >&2; read -r a </dev/tty; printf '%s' "$a"; }

usage() {
  cat <<'EOF'
Utilisation :
  factory.sh                   pose ses questions puis fait tout (le plus simple)
  factory.sh nouveau <nom>     crée un nouveau projet depuis le modèle de la factory
  factory.sh adopter <nom>     fait entrer dans la factory un projet déjà commencé
  factory.sh mise-en-ligne [nom]  prépare la mise en ligne d'un projet privé qui a une commande « Déployer »
  factory.sh retirer [nom]     retire un projet de la factory (son dépôt est archivé, rien n'est effacé)
<nom> peut être « mon-appli » (sur votre compte) ou « compte/mon-appli ».
EOF
  exit 1
}

# ---- Prérequis ------------------------------------------------------------------------------------
need_gh() {
  if ! command -v gh >/dev/null 2>&1; then
    command -v brew >/dev/null 2>&1 || die "Il faut d'abord Homebrew (https://brew.sh : une ligne à coller dans le Terminal), puis relance ce script."
    case "$(ask "L'outil GitHub « gh » manque. Je l'installe maintenant ? (O/n)")" in n|N|non) die "Sans « gh », je ne peux rien faire." ;; esac
    brew install gh
  fi
  if ! gh auth status >/dev/null 2>&1; then
    say "Connexion à GitHub (une seule fois)"
    gh auth login --web --git-protocol https </dev/tty
  fi
  OWNER_LOGIN=$(gh api user --jq .login)
  # Clones and pushes go over HTTPS with the gh login, so no SSH key is ever needed.
  gh auth setup-git >/dev/null 2>&1 || true
}

# Number of the project's framing issue, empty when the install stopped before it (adoption to resume).
framing_number() { gh issue list -R "$1" --label factory:project --state all --limit 1 --json number --jq '.[0].number // empty' 2>/dev/null || true; }

full_name() { case "$1" in */*) printf '%s' "$1" ;; *) printf '%s/%s' "$OWNER_LOGIN" "$1" ;; esac; }

# ---- Dépôt ----------------------------------------------------------------------------------------
create_repo() {
  say "1. Création du dépôt $REPO"
  if gh repo view "$REPO" >/dev/null 2>&1; then
    die "Le dépôt $REPO existe déjà. Pour un projet déjà commencé, utilise : factory.sh adopter ${REPO#*/}"
  fi
  local vis; vis=$(ask "Dépôt privé ? (O/n)")
  case "$vis" in n|N|non) vis=--public ;; *) vis=--private ;; esac
  gh repo create "$REPO" "$vis" --template "$TEMPLATE" >/dev/null
  # GitHub copie le modèle en quelques secondes.
  local i=0
  until gh api "repos/$REPO/contents/factory.config.json" >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -gt 30 ] && die "Le dépôt a été créé mais le modèle n'y est pas encore copié. Relancez le script dans une minute."
    nap 2
  done
  ok "Dépôt créé : https://github.com/$REPO"
}

install_into_existing() {
  say "1. Installation de la factory dans $REPO"
  gh repo view "$REPO" >/dev/null 2>&1 || die "Je ne trouve pas le dépôt $REPO. Vérifiez son nom (ou utilisez « nouveau » pour en créer un)."
  local branch work f dest
  branch=$(gh repo view "$REPO" --json defaultBranchRef --jq '.defaultBranchRef.name // empty')
  # A repository with no commit has no branch: git would only say « Remote branch not found », in English.
  if [ -z "$branch" ]; then
    die "Le dépôt $REPO est vide (aucun fichier) : il n'y a rien à faire entrer dans la factory.
   Ajoutez-y d'abord un premier fichier (par exemple un README sur https://github.com/$REPO), puis relancez l'outil.
   Ou créez plutôt un nouveau projet : factory.sh nouveau <autre-nom>"
  fi
  work=$(mktemp -d)
  WORK_DIR=$work
  gh repo clone "https://github.com/$REPO.git" "$work/repo" -- --quiet --depth 1 --branch "$branch"
  for f in $TEMPLATE_FILES; do
    dest="$work/repo/$f"; mkdir -p "$(dirname "$dest")"
    gh api -H 'Accept: application/vnd.github.raw' "repos/$TEMPLATE/contents/$f" > "$dest"
  done
  if [ ! -f "$work/repo/factory.config.json" ]; then
    gh api -H 'Accept: application/vnd.github.raw' "repos/$TEMPLATE/contents/factory.config.json" > "$work/repo/factory.config.json"
  fi
  if [ ! -f "$work/repo/CLAUDE.md" ]; then
    gh api -H 'Accept: application/vnd.github.raw' "repos/$TEMPLATE/contents/CLAUDE.md" > "$work/repo/CLAUDE.md"
  elif ! grep -q '.factory/AGENT.md' "$work/repo/CLAUDE.md"; then
    { printf '\n'; gh api -H 'Accept: application/vnd.github.raw' "repos/$TEMPLATE/contents/CLAUDE.md" | sed '1d'; } >> "$work/repo/CLAUDE.md"
  fi
  # Decide here, not inside a subshell: an `exit` there would only leave the subshell, and the
  # « ajoutés » line below would still be printed after « déjà installée ».
  git -C "$work/repo" add -A
  if git -C "$work/repo" diff --cached --quiet; then
    rm -rf "$work"
    ok "La factory était déjà installée sur la branche $branch : rien à ajouter"
    return
  fi
  git -C "$work/repo" -c user.name="$OWNER_LOGIN" -c user.email="$OWNER_LOGIN@users.noreply.github.com" \
    commit --quiet -m "chore: install the software factory"
  local err
  if ! err=$(git -C "$work/repo" push --quiet origin "HEAD:$branch" 2>&1); then
    rm -rf "$work"
    case "$err" in
      *GH006*|*[Pp]rotected\ branch*)
        die "GitHub a refusé l'envoi : la branche $branch de $REPO est protégée. Rien n'a été modifié.
   Sur https://github.com/$REPO/settings/branches (Settings → Branches), supprimez un instant la règle de $branch
   (ou décochez « Require a pull request before merging »), relancez l'outil, puis remettez la règle." ;;
      *GH013*|*[Rr]ule\ violation*|*[Rr]uleset*)
        die "GitHub a refusé l'envoi : une règle protège la branche $branch de $REPO. Rien n'a été modifié.
   Sur https://github.com/$REPO/settings/rules (Settings → Rules → Rulesets), mettez la règle de $branch
   en pause (« Disabled ») un instant, relancez l'outil, puis réactivez-la (« Active »)." ;;
      *)
        die "L'envoi des fichiers de la factory vers GitHub a échoué. Rien n'a été modifié.
   Vérifiez votre connexion internet et que vous avez bien le droit de modifier $REPO, puis relancez l'outil.
   (Détail technique : $err)" ;;
    esac
  fi
  rm -rf "$work"
  ok "Fichiers de la factory ajoutés sur la branche $branch (votre code n'est pas modifié)"
}

# ---- Accès de Claude au dépôt --------------------------------------------------------------------
claude_access() {
  say "2. Accès de Claude au dépôt"
  local inst sel id repo_id
  # GitHub only lists app installations to tokens issued by a GitHub App, so with the gh login this
  # usually fails: keep only a well-formed "<numeric id> <selection>" answer, otherwise guide by hand.
  inst=$(gh api user/installations --jq '.installations[] | select(.app_slug=="claude") | "\(.id) \(.repository_selection)"' 2>/dev/null | head -1 || true)
  if [[ "$inst" =~ ^[0-9]+\ (all|selected)$ ]]; then
    id=${inst%% *}; sel=${inst#* }
    if [ "$sel" = "all" ]; then ok "Claude a accès à tous vos dépôts"; return; fi
    repo_id=$(gh api "repos/$REPO" --jq .id 2>/dev/null || true)
    if [[ "$repo_id" =~ ^[0-9]+$ ]] && gh api -X PUT "user/installations/$id/repositories/$repo_id" >/dev/null 2>&1; then
      ok "Dépôt ajouté à l'application Claude"; return
    fi
  fi
  # Not an error: GitHub just won't tell the gh login which repositories the app can read.
  echo "     Claude doit pouvoir lire $REPO. Si ce n'est pas déjà le cas (« All repositories », ou dépôt"
  echo "     déjà dans la liste), ajoutez-le via « Configure » à côté de Claude sur https://github.com/settings/installations"
}

# ---- Routine Claude (moteur des agents) ----------------------------------------------------------
ROUTINE_PROMPT="Tu es l'agent de la software factory. Le bloc routine-fire-payload contient un JSON qui décrit ton run (dépôt, issue, PR, étape) : c'est ta tâche, agis selon ce JSON. Lis le fichier .factory/AGENT.md du dépôt et suis exactement l'étape indiquée par \"stage\"."

open_url() { if command -v open >/dev/null 2>&1; then open "$1" >/dev/null 2>&1 || true; fi; echo "     $1"; }
step() { printf '  %s\n' "$1"; ask "     (Entrée pour continuer)" >/dev/null; }
copy() { if command -v pbcopy >/dev/null 2>&1; then printf '%s' "$1" | pbcopy && return 0; fi; return 1; }

guide_new_routine() {
  say "   Création de la routine de ce projet, pas à pas"
  echo "  Chaque projet a sa propre routine : ses agents démarrent directement dans son dossier."
  echo "  J'ouvre la page des routines dans votre navigateur :"
  open_url "https://claude.ai/code/routines"
  step "a) Cliquez « New routine ». Nom : Factory - ${REPO#*/}"
  if copy "$ROUTINE_PROMPT"; then
    step "b) Instructions : cliquez dans le champ et collez (Cmd+V), je viens de copier le texte pour vous"
  else
    echo "  b) Instructions : copie exactement ce texte :"
    printf '\n     %s\n\n' "$ROUTINE_PROMPT"
    ask "     (Entrée pour continuer)" >/dev/null
  fi
  step "c) Repositories : ajoute $REPO, et seulement lui"
  step "d) Modèle : choisissez « Opus 5.5 » (pas « Default », qui prend un modèle plus faible). Environment : laissez « Default ». Connectors : retirez-les tous. Notifications : décochez « Push notification » et « Email » (la factory vous prévient elle-même quand une carte vous attend)"
  step "e) Trigger : choisis « API », puis enregistre la routine"
  step "f) Rouvre la routine (crayon), section du déclencheur API : clique « Generate token »"
  echo "  g) Copiez l'URL puis le jeton : je vous les demande juste après (le jeton n'est affiché qu'une fois)."
}

guide_existing_routine() {
  echo "  Ouvrez la routine « Factory - ${REPO#*/} » (crayon), section du déclencheur API :"
  open_url "https://claude.ai/code/routines"
  echo "  copiez l'URL ; pour le jeton, si vous ne l'avez plus, cliquez « Generate token » (l'ancien cessera de marcher)."
}

# One routine per project: its sessions start inside the project, so the project's hooks (journal, gate) run.
routine_file() { printf '%s/routines/%s' "$CONFIG_DIR" "$(printf '%s' "$REPO" | tr '/' '_')"; }

routine() {
  say "3. Routine Claude de ce projet (le moteur des agents)"
  local url token file
  file=$(routine_file)
  if [ -f "$file" ] && [ "${ROUTINE_REPLACE:-}" != 1 ]; then
    # A typo saved during an interrupted install must not stick: offer to type them again.
    case "$(ask "  L'URL et le jeton de la routine sont déjà enregistrés sur cet ordinateur. Les garder ? (O/n)")" in
      n|N|non) ;;
      *)
        # shellcheck disable=SC1090
        . "$file"
        url=${FACTORY_ROUTINE_URL:-}; token=${FACTORY_ROUTINE_TOKEN:-} ;;
    esac
  fi
  if [ -z "${url:-}" ] || [ -z "${token:-}" ]; then
    case "$(ask "  Avez-vous déjà créé la routine « Factory - ${REPO#*/} » sur claude.ai ? (o/N)")" in
      o|O|oui) guide_existing_routine ;;
      *) guide_new_routine ;;
    esac
    url=$(ask "  Collez l'URL du déclencheur :")
    printf '  Collez le jeton (il ne s’affiche pas) : ' >&2; read -rs token </dev/tty; echo >&2
    case "$url" in https://*) ;; *) die "Cette URL ne ressemble pas à celle d'une routine (elle commence par https://)." ;; esac
    [ -n "$token" ] || die "Jeton vide."
    mkdir -p "$(dirname "$file")"; umask 077
    # Write beside the old file, then swap: the saved token is only replaced once the new one is complete.
    printf 'FACTORY_ROUTINE_URL=%q\nFACTORY_ROUTINE_TOKEN=%q\n' "$url" "$token" > "$file.new" && mv "$file.new" "$file"
    ok "Gardés sur cet ordinateur ($file) : on ne vous les redemandera plus pour ce projet"
  fi
  printf '%s' "$url"   | gh secret set FACTORY_ROUTINE_URL   -R "$REPO" >/dev/null
  printf '%s' "$token" | gh secret set FACTORY_ROUTINE_TOKEN -R "$REPO" >/dev/null
  ok "Secrets de la routine rangés dans le dépôt"
}

# ---- Alertes téléphone ---------------------------------------------------------------------------
# The relay sends an ntfy alert when a card waits for the owner, only if the project has NTFY_TOPIC.
# The channel is the same for every project: asked once, kept on this computer, then set in each project.
alerts() {
  say "4. Alertes sur votre téléphone"
  local file topic=""
  file="$CONFIG_DIR/ntfy"
  [ -f "$file" ] && topic=$(tr -d '[:space:]' < "$file")
  if [ -z "$topic" ]; then
    echo "  Quand une carte attend votre réponse, la factory peut vous prévenir sur l'application « ntfy »."
    echo "  Indiquez le nom du canal suivi dans votre application ntfy (le même que pour vos autres projets)."
    topic=$(ask "  Nom du canal ntfy (Entrée pour passer) :" | tr -d '[:space:]')
    if [ -z "$topic" ]; then echo "  Pas d'alerte pour ce projet. Relancez le script plus tard pour les ajouter."; return; fi
    mkdir -p "$CONFIG_DIR"; ( umask 077; printf '%s\n' "$topic" > "$file" )
  fi
  printf '%s' "$topic" | gh secret set NTFY_TOPIC -R "$REPO" >/dev/null
  ok "Alertes branchées (canal ntfy gardé sur cet ordinateur, on ne vous le redemandera plus)"
}

# ---- Labels et skills ----------------------------------------------------------------------------
first_sync() {
  say "5. Labels et skills de la factory"
  local i=0 run="" before
  # The last run listed before we dispatch may be an old, green one: remember it to wait for a newer one.
  before=$(gh run list -R "$REPO" --workflow factory-sync.yml --limit 1 --json databaseId --jq '.[0].databaseId // empty' 2>/dev/null || true)
  until gh workflow run factory-sync.yml -R "$REPO" >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -gt 15 ] && die "GitHub n'a pas encore activé les workflows du dépôt. Relancez le script dans une minute."
    nap 4
  done
  i=0
  while [ -z "$run" ]; do
    i=$((i + 1)); [ "$i" -gt 15 ] && break
    nap 3
    run=$(gh run list -R "$REPO" --workflow factory-sync.yml --limit 1 --json databaseId --jq '.[0].databaseId // empty' 2>/dev/null || true)
    [ "$run" = "$before" ] && run=""
  done
  if [ -n "$run" ] && gh run watch "$run" -R "$REPO" --exit-status >/dev/null 2>&1; then
    ok "Labels créés et skills installés"
  else
    warn "La synchro n'a pas fini en vert : https://github.com/$REPO/actions"
  fi
}

# ---- Cadrage --------------------------------------------------------------------------------------
framing_issue() {
  say "6. Cadrage"
  # An adopted project often has its host already: framing checks that itself.
  if [ "$MODE" = nouveau ]; then echo "  L'hébergeur sera choisi avec la stack, au cadrage : je vous dirai alors quoi cliquer."; fi
  local body url n
  # Resuming an interrupted install: the framing issue may already be there.
  n=$(framing_number "$REPO")
  if [ -n "$n" ]; then ok "Cadrage déjà ouvert : https://github.com/$REPO/issues/$n"; return; fi
  if [ "$MODE" = nouveau ]; then
    body=$(ask "  Décrivez votre idée d'appli en une ou deux phrases :")
    [ -n "$body" ] || body="(Idée à préciser avec l'agent.)"
  else
    body="Adoption d'un projet commencé sans la factory. L'agent lit d'abord le code pour proposer la fiche produit, puis ne pose que les questions sur ce qu'il n'a pas pu déduire."
    local extra; extra=$(ask "  Si vous voulez, ajoutez ce que vous voulez faire ensuite de ce projet (sinon Entrée) :")
    [ -n "$extra" ] && body="$body

$extra"
  fi
  url=$(gh issue create -R "$REPO" --title "Cadrage : ${REPO#*/}" --label factory:project --body "$body")
  ok "Cadrage lancé : $url"
}

# ---- Serveur de dev (projets privés seulement) ----------------------------------------------------
# A private project runs its automatic tasks on the dev server: its runners are installed there over ssh (issue #958).
# The server's address is asked once and kept on this computer only; a server that does not answer never stops the setup.
DEV_SERVER_SCRIPT="https://raw.githubusercontent.com/phoibe/factory/stable/scripts/dev-server.sh"
# Installs the project's runners (and prepares its deployment, issue #962) on the dev server $SERVER, with option $1 when
# given. Sets SERVER_RC (3: runners installed, deployment not ready) and ACCESS, the first line the server printed for
# this computer, before anything of the project ran there: a later one could come from the project's own code.
server_run() {
  local remote log
  # The script is downloaded first: « bash <(curl …) » would end well with nothing installed when the download fails.
  remote="s=\$(curl -fsSL $DEV_SERVER_SCRIPT) && bash <(printf '%s\\n' \"\$s\") ${1:+$1 }$REPO"
  [ -d "$WORK_DIR" ] || WORK_DIR=$(mktemp -d)
  log="$WORK_DIR/server"
  set +e
  ssh -t -o ConnectTimeout=15 "$SERVER" "bash -lc $(printf %q "$remote")" </dev/tty | tee "$log"
  SERVER_RC=${PIPESTATUS[0]}
  set -e
  ACCESS=$(tr -d '\r' < "$log" | grep '^FACTORY-MISE-EN-LIGNE ' | head -1 || true)
  rm -f "$log"
}

# Run on the production server with the owner's access (issue #976), by ssh or pasted there: arguments are the project's
# id, the body of its public key, its repository, its version file and the server's fingerprint seen from the computer.
# The key only works through the guard, which only knows its project's line. Every file changed is copied first, all
# copies before the first write; nothing to change, nothing written. No single quote in it: it is pasted between two.
# Ends with 41 (administrator), 43 (fingerprint), 44 (guard of another shape), 45 (copy or write failed), 46 (repository
# of another project), after saying why.
IFS= read -r -d '' PRODUCTION_SCRIPT <<'SCRIPT' || true
id=$1 key="ssh-ed25519 $2" repo=$3 version=$4 seen=$5
guard=.factory/garde-fou list=.factory/garde-fou.liste keys=.ssh/authorized_keys
line="restrict,command=\"~/$guard $id\" $key factory-ml-$id"
q=$(printf "\047")
stop() { code=$1; shift; printf "  ⚠️  %s\n" "$*"; exit "$code"; }
failed() { stop 45 "Une copie ou une écriture a échoué sur le serveur de production : la clé n’est pas ajoutée."; }
cd || failed
umask 077
set -f
# A paste cut before its end has no fingerprint left: stopped like a wrong one.
{ [ -n "$version" ] && [ -n "$seen" ]; } || seen=absente
here=$(ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub 2>/dev/null)
case " $here " in *" $seen "*) ;; *) stop 43 "L’empreinte lue sur ce serveur n’est pas celle qui a répondu à distance (ou n’a pas pu être lue) : je n’ajoute rien." ;; esac
admin() { stop 41 "Le compte $(id -un) est administrateur de ce serveur : je n’y ajoute rien. Choisissez un compte sans droits d’administrateur dans les réglages du projet."; }
[ "$(id -u)" != 0 ] || admin
docker=
for g in $(id -Gn); do case $g in sudo|wheel|admin|adm|lxd|root|disk|shadow|kmem) admin ;; docker) docker=1 ;; esac; done
if sudo -n true >/dev/null 2>&1; then admin; fi
other() {
  echo "  Pour ce projet, ce garde-fou doit accepter ces trois commandes, et rien de plus :"
  printf "     %s\n" "git-receive-pack $q$repo$q" "git-upload-pack $q$repo$q" "cat $version"
  echo "  et le fichier $keys du compte doit contenir une seule ligne avec cette clé :"
  echo "     restrict,command=\"<votre garde-fou>\" $key factory-ml-$id"
  stop 44 "Ce serveur a déjà un garde-fou que je ne reconnais pas : je n’y touche pas. Ajoutez-y vous-même ce qui est écrit ci-dessus."
}
if [ -e $guard ] && ! grep -qxF "# factory-garde-fou 1" $guard; then other; fi
git="git[- ](receive-pack|upload-pack|shell)"
if [ -f $keys ]; then
  while IFS= read -r l || [ -n "$l" ]; do
    case $l in "#"*) continue ;; *command=\"*) ;; *) continue ;; esac
    c=${l#*command=\"}; c=${c%%\"*}
    case $c in "~/$guard "*) continue ;; esac
    if printf "%s\n" "$c" | grep -qE "$git"; then other; fi
    for w in $c; do
      case $w in "~/"*) w=./${w#??} ;; esac
      if [ -f "$w" ] && grep -qE "$git" "$w" 2>/dev/null; then other; fi
    done
  done < $keys
fi
if [ -f $list ] && awk -v i="$id" -v r="$repo" "\$1 != i && \$2 == r { f = 1 } END { exit (f ? 0 : 1) }" $list; then
  stop 46 "Le dépôt $repo est déjà celui d’un autre projet sur ce serveur : je n’ajoute rien."
fi
[ -z "$docker" ] || echo "  ℹ️  Ce compte a accès à Docker. Il est accepté parce que la clé du projet passe par le garde-fou."
add_guard= add_list= add_key=
[ -e $guard ] || add_guard=1
grep -qxF "$id $repo $version" $list 2>/dev/null || add_list=1
[ "$(grep -F "$2" $keys 2>/dev/null)" = "$line" ] || add_key=1
date=$(date +%Y%m%d-%H%M%S)
copy() { [ ! -e "$1" ] || ( set -C; cat "$1" > "$1.avant-$date" ) || failed; }
mkdir -p .factory .ssh || failed
[ -z "$add_list" ] || copy $list
[ -z "$add_key" ] || copy $keys
touch $list $keys || failed
if [ -n "$add_guard" ]; then
  cat > $guard.new <<"GUARD" && chmod 700 $guard.new && mv -f $guard.new $guard || failed
#!/bin/sh
# factory-garde-fou 1
# The deploy key of project $1 may push and read its production repository and read its version file, as listed beside
# this file (« id repository version-file »). Everything else is refused. Installed by scripts/factory.sh of the factory.
no() { echo "Refusé par le garde-fou de mise en ligne." >&2; exit 42; }
q=$(printf "\047")
set -f
set -- $(awk -v i="$1" "\$1 == i { print; exit }" "$0.liste")
[ $# = 3 ] || no
case ${SSH_ORIGINAL_COMMAND:-} in
  "git-receive-pack $q$2$q") exec git receive-pack "$2" ;;
  "git-upload-pack $q$2$q") exec git upload-pack "$2" ;;
  "cat $3") exec cat "$3" ;;
esac
no
GUARD
fi
if [ -n "$add_list" ]; then
  awk -v i="$id" "\$1 != i" $list > $list.new && echo "$id $repo $version" >> $list.new && mv -f $list.new $list || failed
fi
# Last, so that a key never names a missing guard.
if [ -n "$add_key" ]; then
  awk -v k="$2" "{ for (n = 1; n <= NF; n++) if (\$n == k) next } 1" $keys > $keys.new && echo "$line" >> $keys.new && mv -f $keys.new $keys || failed
fi
SCRIPT

# The access of the project's deploy account (public key $1) to its production server, added from this computer with the
# owner's own access, used once: shown first, only after « oui », and only behind the guard. What needs the administrator
# is given to paste, never run. Fails when nothing was added; else FINGERPRINT holds the approved host key.
ADDRESS_RE='^[a-z_][a-z0-9_-]{0,31}@[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$'
PATH_RE='^(/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$'
prod_path() { [[ "$1" =~ $PATH_RE ]] && [ "${#1}" -le 200 ]; }
production_access() {
  local key=$1 described address repository version id account host port=22 name seen known print pasted add rc=0
  say "Accès au serveur de production"
  described=$(gh api "repos/$REPO/contents/factory.config.json" --jq '.content | gsub("\n"; "") | @base64d | fromjson | .deployServer | .address // "", .repository // "", .versionFile // ""' 2>/dev/null || true)
  { IFS= read -r address; IFS= read -r repository; IFS= read -r version; } <<EOF || true
$described
EOF
  if [[ ! "$address" =~ $ADDRESS_RE ]] || [ "${address%%@*}" = root ]; then warn "L'adresse du serveur de production du projet n'a pas pu être lue, ou n'est pas valable : rien n'est ajouté."; return 1; fi
  if ! prod_path "$repository" || ! prod_path "$version" || [ "$repository" = "$version" ]; then warn "Les réglages du projet ne disent pas son dépôt de production et le fichier de sa version en service : rien n'est ajouté. Demandez-le à l'agent du projet."; return 1; fi
  id=$(gh api "repos/$REPO" --jq .id 2>/dev/null || true)
  if [[ ! "$id" =~ ^[0-9]+$ ]]; then warn "GitHub n'a pas donné le numéro du projet : rien n'est ajouté. Relancez la commande."; return 1; fi
  account=${address%%@*}; host=${address#*@}
  case "$host" in *:*) port=${host##*:}; host=${host%%:*} ;; esac
  if [ "$port" = 22 ]; then name=$host; else name="[$host]:$port"; fi
  seen=$(ssh-keyscan -T 10 -t ed25519 -p "$port" "$host" 2>/dev/null | awk '$2 == "ssh-ed25519" { k = $3 } END { print k }' || true)
  if [[ ! "$seen" =~ ^[A-Za-z0-9+/=]{68}$ ]]; then warn "Le serveur de production ($host) ne répond pas, ou n'a pas d'empreinte ed25519 : rien n'est ajouté."; return 1; fi
  printf '%s ssh-ed25519 %s\n' "$name" "$seen" > "$WORK_DIR/hosts"
  print=$(ssh-keygen -lf "$WORK_DIR/hosts" | awk '{ print $2 }')
  case "$print" in SHA256:?*) ;; *) warn "L'empreinte du serveur de production n'a pas pu être calculée : rien n'est ajouté."; return 1 ;; esac
  known=$(ssh-keygen -F "$name" 2>/dev/null | awk '$2 == "ssh-ed25519" { print $3 }' || true)
  if [ -z "$known" ]; then
    # Never the fingerprint seen from here before the answer: it would only be copied back.
    echo "  Votre ordinateur ne connaît pas encore $host. Sur ce serveur lui-même (par exemple la console de votre hébergeur), lancez :"
    printf '\n%s\n\n' "ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub"
    pasted=$(ask "  Collez ici ce qu'elle affiche :" | tr -d '\r')
    case " $pasted " in *" $print "*) ok "C'est bien l'empreinte de votre serveur" ;; *) warn "Ce n'est pas l'empreinte du serveur qui me répond : ce n'est peut-être pas le vôtre. Rien n'est ajouté."; return 1 ;; esac
  elif ! printf '%s\n' "$known" | grep -qxF -- "$seen"; then
    warn "$host n'a plus l'empreinte que cet ordinateur connaît : ce n'est peut-être pas votre serveur. Rien n'est ajouté."
    return 1
  fi
  echo "  Serveur : $host (port $port)"
  echo "  Empreinte : $print"
  echo "  Compte visé : $account"
  echo "  La clé réservée à ce projet passera par un garde-fou : elle pourra seulement envoyer et lire le code du projet, dans"
  echo "     $repository"
  echo "  et lire sa version en service, dans"
  echo "     $version"
  echo "  Je vais installer ce garde-fou s'il n'y est pas, y inscrire le projet, et mettre cette seule ligne pour sa clé dans .ssh/authorized_keys :"
  echo "     restrict,command=\"~/.factory/garde-fou $id\" $key factory-ml-$id"
  echo "  Chaque fichier modifié est d'abord copié à côté, avec la date. Un compte administrateur est refusé ; un compte qui a accès à Docker est accepté, grâce au garde-fou."
  case "$(ask "  Votre accès à ce serveur ne sert que cette fois. D'accord ? (oui/non)")" in oui|Oui|OUI) ;; *) echo "  Rien n'est ajouté sur le serveur de production."; return 1 ;; esac
  # Every value was checked above: none holds a space or a quote.
  add="sh -c '$PRODUCTION_SCRIPT' factory $id ${key#* } $repository $version $print"
  ssh -p "$port" -o ConnectTimeout=15 -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$WORK_DIR/hosts" "$account@$host" "$add" </dev/tty || rc=$?
  if [ "$rc" = 255 ]; then
    echo "  Je n'ai pas pu entrer avec le compte $account. Sur le serveur de production, avec votre compte administrateur :"
    echo "  si le compte $account n'existe pas encore, créez-le avec cette commande :"
    printf '\n%s\n\n' "sudo useradd --create-home --shell /bin/bash $account"
    echo "  puis, dans tous les cas, copiez tout ce qui suit, jusqu'à l'empreinte à la fin, et lancez-le (il ne fait que ce qui est écrit ci-dessus) :"
    printf '\n%s\n\n' "sudo -u $account -H $add"
    ask "  Appuyez sur Entrée quand c'est fait : je vérifie." >/dev/null
  elif [ "$rc" != 0 ]; then warn "L'accès du projet n'est pas ajouté sur $host (la raison est juste au-dessus)."; return 1
  else ok "Accès du projet en place pour $account sur $host, derrière le garde-fou"; fi
  FINGERPRINT="ssh-ed25519:$seen"
}

dev_server_install() {
  if [ "$(gh api "repos/$REPO" --jq .private 2>/dev/null || true)" != true ]; then
    [ "$MODE" != mise-en-ligne ] || echo "  $REPO n'est pas un projet privé que je peux lire : rien à préparer sur votre serveur de dev."
    return 0
  fi
  local file="$CONFIG_DIR/dev-server" again=adopter
  SERVER="" SERVER_RC=0 ACCESS="" FINGERPRINT=""
  if [ "$MODE" = mise-en-ligne ]; then again=mise-en-ligne; say "Mise en ligne du projet, depuis votre serveur de dev"
  else
    say "7. Runners sur votre serveur de dev"
    echo "  Ce projet est privé : ses tâches automatiques tourneront sur votre serveur de dev, pour ne pas consommer votre quota GitHub."
  fi
  [ -f "$file" ] && SERVER=$(cat "$file")
  [ -n "$SERVER" ] || SERVER=$(ask "  Adresse de votre serveur de dev, par exemple pierre@mon-serveur (Entrée pour passer) :")
  SERVER=$(printf '%s' "$SERVER" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
  case "$SERVER" in
    '') SERVER_RC=1 ;;
    -*|*@-*|*[!A-Za-z0-9@._:-]*) warn "Cette adresse ne ressemble pas à celle d'un serveur."; SERVER_RC=255 ;;
    *)
      echo "  J'installe ses runners sur $SERVER. S'il vous demande un mot de passe ou une confirmation (« yes »), répondez ici."
      server_run
      # 255: ssh itself failed. Any other end means the server answered: its address is right.
      if [ "$SERVER_RC" != 255 ]; then mkdir -p "$CONFIG_DIR"; ( umask 077; printf '%s\n' "$SERVER" > "$file" ); fi
      if [ "$SERVER_RC" = 3 ] && [[ "$ACCESS" =~ ^FACTORY-MISE-EN-LIGNE\ sans-acces\ (ssh-ed25519\ [A-Za-z0-9+/=]{68})$ ]] && production_access "${BASH_REMATCH[1]}"; then
        server_run "--empreinte=$FINGERPRINT"
        if [ "$SERVER_RC" = 255 ]; then SERVER_RC=3; fi
      fi ;;
  esac
  case "$SERVER_RC" in
    0) ok "Runners du projet installés sur le serveur" ;;
    3) ok "Runners du projet installés sur le serveur"; DEPLOY_LEFT=1 ;;
    *)
      if [ "$SERVER_RC" = 255 ]; then rm -f "$file"; fi
      if [ "$MODE" = mise-en-ligne ]; then DEPLOY_LEFT=1; fi
      warn "Les runners de ce projet n'ont pas pu être installés. Le reste est en place : quand le serveur répond, relancez ceci dans ce Terminal :"
      printf '\n     %s\n\n' "bash <(curl -fsSL ${DEV_SERVER_SCRIPT%/*}/factory.sh) $again $REPO" ;;
  esac
  [ "$MODE" != mise-en-ligne ] || return 0
  echo
  echo "  Pensez à cocher ce projet dans la clé factory runners, sinon il tournera sur les machines GitHub payantes :"
  echo "  ouvrez https://github.com/settings/personal-access-tokens, cliquez sur factory runners, cochez le projet,"
  echo "  puis enregistrez. Le panneau vous le rappellera s'il reste oublié."
}

# The last words of an install whose deployment is not ready (its dry run has not passed): never « prêt ».
deploy_left() {
  say "La mise en ligne de ${REPO#*/} n'est pas encore prête"
  echo "  Ce qui manque est écrit plus haut. Le bouton « Mise en production » reste utilisable. Pour reprendre, dans ce Terminal :"
  printf '\n     %s\n\n' "bash <(curl -fsSL ${DEV_SERVER_SCRIPT%/*}/factory.sh) mise-en-ligne $REPO"
}

# Questions posées quand le script est lancé sans arguments.
choose_mode() {
  say "Bienvenue dans la software factory 👋"
  echo "  1) Créer un nouveau projet"
  echo "  2) Faire entrer dans la factory un projet déjà commencé (déjà sur GitHub)"
  echo "  3) Changer l'URL ou le jeton de la routine d'un projet"
  echo "  4) Retirer un projet de la factory"
  local c
  while :; do
    c=$(ask "  Votre choix (1, 2, 3 ou 4) :")
    case "$c" in 1) MODE=nouveau; return ;; 2) MODE=adopter; return ;; 3) MODE=jeton; return ;; 4) MODE=retirer; return ;; esac
    echo "  Répondez 1, 2, 3 ou 4."
  done
}

choose_name() {
  local n
  while :; do
    n=$(ask "  Nom du projet (court, sans espace ni accent, ex. mes-recettes) :")
    n=$(printf '%s' "$n" | tr ' ' '-')
    case "$n" in ''|*[!A-Za-z0-9._-]*) echo "  Lettres, chiffres et tirets seulement." ;; *) NAME=$n; return ;; esac
  done
}

# Liste vos dépôts qui n'ont pas encore la factory, et vous fait choisir par numéro.
choose_existing() {
  local list i=0 c line
  list=$(gh repo list "$OWNER_LOGIN" --limit 100 --no-archived --json nameWithOwner --jq '.[].nameWithOwner' 2>/dev/null || true)
  [ -n "$list" ] || { choose_name; return; }
  say "Quel projet faire entrer dans la factory ?"
  for line in $list; do
    case "${line#*/}" in factory-template) continue ;; esac  # the factory itself can be adopted
    # A project whose install stopped before framing is listed again, to finish it.
    local note=""
    if gh api "repos/$line/contents/factory.config.json" >/dev/null 2>&1; then
      [ -n "$(framing_number "$line")" ] && continue
      note="  (adoption à terminer)"
    fi
    i=$((i + 1)); printf '  %2d) %s%s\n' "$i" "${line#*/}" "$note"
    eval "CHOICE_$i=\$line"
  done
  [ "$i" -gt 0 ] || die "Tous vos dépôts sont déjà dans la factory. Pour un nouveau projet, relancez et choisissez 1."
  while :; do
    c=$(ask "  Numéro du projet (1 à $i) :")
    case "$c" in ''|*[!0-9]*) ;; *) if [ "$c" -ge 1 ] && [ "$c" -le "$i" ]; then eval "NAME=\$CHOICE_$c"; return; fi ;; esac
    echo "  Répondez par un numéro de la liste."
  done
}

# Fait choisir par numéro un projet de la factory (dépôt non archivé qui a factory.config.json) et le range dans REPO.
# « sans-factory » retire de la liste le dépôt de la factory elle-même.
choose_project() {
  local list i=0 c line
  list=$(gh repo list "$OWNER_LOGIN" --limit 100 --no-archived --json nameWithOwner --jq '.[].nameWithOwner' 2>/dev/null || true)
  say "${2:-Quel projet ?}"
  for line in $list; do
    case "${line#*/}" in factory-template) continue ;; factory) [ "${1:-}" = sans-factory ] && continue ;; esac
    gh api "repos/$line/contents/factory.config.json" >/dev/null 2>&1 || continue
    i=$((i + 1)); printf '  %2d) %s\n' "$i" "${line#*/}"
    eval "CHOICE_$i=\$line"
  done
  [ "$i" -gt 0 ] || die "Aucun de vos dépôts n'est dans la factory."
  while :; do
    c=$(ask "  Numéro du projet (1 à $i) :")
    case "$c" in ''|*[!0-9]*) ;; *) if [ "$c" -ge 1 ] && [ "$c" -le "$i" ]; then eval "REPO=\$CHOICE_$c"; return; fi ;; esac
    echo "  Répondez par un numéro de la liste."
  done
}

# Range une nouvelle URL ou un nouveau jeton de routine dans un projet de la factory, choisi par numéro.
update_token() {
  choose_project
  ROUTINE_REPLACE=1 routine
  say "C'est fait : $REPO utilise maintenant cette routine."
}

# Retire un projet de la factory. Le tableau montre chaque dépôt non archivé qui a factory.config.json : archiver le
# dépôt suffit à le faire disparaître, arrête ses workflows (donc ses agents) et se défait dans les réglages du dépôt.
# Rien n'est effacé sur GitHub. Ce que le script ne peut pas faire (routine, hébergeur), il l'ouvre et le dit.
remove_project() {
  if [ -n "${1:-}" ]; then
    REPO=$(full_name "$1")
    gh repo view "$REPO" >/dev/null 2>&1 || die "Je ne trouve pas le dépôt $REPO. Vérifiez son nom."
  else
    choose_project sans-factory "Quel projet retirer de la factory ?"
  fi
  local name=${REPO#*/} site c
  [ "$name" = factory ] && die "Le dépôt de la factory elle-même ne se retire pas : sans lui, plus aucun projet ne marche."
  say "Retirer $name de la factory"
  echo "  Je vais archiver le dépôt $REPO : il disparaît du tableau et plus aucun agent n'y travaille."
  echo "  Rien n'est effacé : le code, les issues et l'historique restent lisibles, et vous pourrez le désarchiver."
  c=$(ask "  Pour confirmer, tapez le nom du projet ($name) :")
  [ "$c" = "$name" ] || { echo "  Ce n'est pas le même nom : rien n'a été fait."; exit 0; }
  site=$(gh api "repos/$REPO/contents/factory.config.json" -H "Accept: application/vnd.github.raw" --jq '.siteUrl // empty' 2>/dev/null || true)
  gh repo archive "$REPO" --yes >/dev/null || die "GitHub a refusé d'archiver $REPO. Réessayez dans une minute."
  ok "Dépôt archivé : il n'apparaît plus dans le tableau"
  rm -f "$(routine_file)"
  ok "Jeton de sa routine oublié sur cet ordinateur"
  say "Deux petites choses à finir vous-même (le script ne peut pas les faire)"
  echo "  1) Supprimez la routine « Factory - $name » : ouvrez-la (crayon), puis « Delete »."
  open_url "https://claude.ai/code/routines"
  ask "     (Entrée pour continuer)" >/dev/null
  echo "  2) Le site en ligne du projet, s'il en a un${site:+ ($site)}, reste en ligne tant que vous ne le supprimez pas chez"
  echo "     son hébergeur (sur Vercel : le projet, puis Settings, tout en bas « Delete Project »). Pareil pour une base"
  echo "     de données (Neon…) si le projet en a une."
  open_url "https://vercel.com/dashboard"
  say "C'est fait : $name ne fait plus partie de la factory."
  echo "  Pour le faire revenir : https://github.com/$REPO/settings, tout en bas « Unarchive this repository »."
  echo "  Pour l'effacer pour de bon (définitif) : même page, « Delete this repository »."
}

main() {
  MODE=${1:-}; NAME=${2:-}
  case "$MODE" in nouveau|adopter|mise-en-ligne|jeton|retirer|'') ;; *) usage ;; esac
  need_gh
  [ -n "$MODE" ] || choose_mode
  if [ "$MODE" = jeton ]; then update_token; exit 0; fi
  if [ "$MODE" = retirer ]; then remove_project "$NAME"; exit 0; fi
  if [ "$MODE" = mise-en-ligne ]; then
    if [ -n "$NAME" ]; then REPO=$(full_name "$NAME"); else choose_project sans-factory; fi
    dev_server_install
    if [ -n "$DEPLOY_LEFT" ]; then deploy_left; fi
    exit 0
  fi
  if [ -z "$NAME" ]; then
    if [ "$MODE" = nouveau ]; then choose_name; else choose_existing; fi
  fi
  REPO=$(full_name "$NAME")
  say "Projet : $REPO ($([ "$MODE" = nouveau ] && echo 'nouveau' || echo 'déjà commencé'))"
  case "$(ask "  On y va ? (O/n)")" in n|N|non) echo "  Rien n'a été fait."; exit 0 ;; esac
  if [ "$MODE" = nouveau ]; then create_repo; else install_into_existing; fi
  claude_access
  routine
  alerts
  first_sync
  framing_issue
  dev_server_install
  if [ -n "$DEPLOY_LEFT" ]; then deploy_left; say "Le projet, lui, est dans la factory"; else say "C'est prêt 🎉"; fi
  echo "  L'agent vous pose ses questions dans l'issue de cadrage, dans quelques minutes."
  echo "  Tableau de bord : https://phoibe.github.io/factory/"
}

if [ "${FACTORY_SH_TEST:-}" != 1 ]; then main "$@"; fi
