#!/usr/bin/env bash
# Met à jour, sur l'hôte, des projets git + Docker Compose, à la demande de forge-home.
#
#   forge-updater.sh [--once] <fichier de config> <dossier partagé>
#
# Config, une ligne par projet : id|Nom|/chemin/absolu   (id : a-z, 0-9 et tirets)
# requests/_check demande une vérification des nouveaux commits, sans mise à jour.
# Dossier partagé : requests/ (le conteneur y écrit) et status/ (le conteneur le lit seulement).
#
# Sécurité : requests/ est hostile. On y teste uniquement l'existence de requests/<id connu>, puis on
# supprime cette entrée ; rien n'y est lu, suivi, listé ni écrit. Commandes et chemins viennent d'ici et de la config.
#
# status/<id>.status : une ligne `clé=valeur` par champ, `commit` et `log` se répètent. Dates en secondes.

export LC_ALL=C # [a-z] sans accents, et sed/cut sans erreur sur un journal mal encodé
export PATH="$PATH:/usr/local/bin" # cron a un PATH minimal
# Aucune commande ne doit attendre une réponse : ni git, ni ssh.
export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=false SSH_ASKPASS=false SSH_ASKPASS_REQUIRE=force

# Durées en secondes.
INTERVAL=${FORGE_INTERVAL:-3}
FETCH_EVERY=${FORGE_FETCH_EVERY:-900}
GIT_TIMEOUT=${FORGE_GIT_TIMEOUT:-300}
BUILD_TIMEOUT=${FORGE_BUILD_TIMEOUT:-3600}
RESTART_TIMEOUT=${FORGE_RESTART_TIMEOUT:-600}
CHECK_TIMEOUT=${FORGE_CHECK_TIMEOUT:-300}
SETTLE=${FORGE_SETTLE:-10} # temps sans redémarrage avant de déclarer les conteneurs stables

IDS=() NAMES=() DIRS=()
CHILD='' WORK='' BEAT=-99 SAVED=0 ASKED=-99

die() {
  echo "forge-updater : $*" >&2
  exit 1
}

now() { date +%s; }

# Un entier, sinon 0 : bash évalue le contenu des variables dans $(( )), on n'y met jamais un texte lu.
int() {
  case $1 in
    '' | *[!0-9]*) echo 0 ;;
    *) echo "$1" ;;
  esac
}

# Écriture atomique de status/<nom> depuis l'entrée standard, lisible par le conteneur.
publish() {
  cat >"$STATUS/.$1.tmp" && chmod 644 "$STATUS/.$1.tmp" && mv -f "$STATUS/.$1.tmp" "$STATUS/$1"
}

# --- Verrou et battement de cœur ---------------------------------------------

lock() {
  local pid beat
  ln -s "$$" "$STATUS/.lock" 2>/dev/null && return 0
  pid=$(int "$(readlink "$STATUS/.lock")")
  beat=$(int "$(cat "$STATUS/heartbeat" 2>/dev/null)")
  # Le battement écarte un numéro de processus réutilisé après un redémarrage de la machine.
  [ "$pid" -gt 0 ] && [ "$pid" != "$$" ] && kill -0 "$pid" 2>/dev/null && [ $(($(now) - beat)) -lt 60 ] && return 1
  rm -f "$STATUS/.lock"
  ln -s "$$" "$STATUS/.lock" 2>/dev/null
}

# Appelé très souvent, y compris pendant les commandes longues.
tick() {
  if [ $((SECONDS - BEAT)) -ge 5 ]; then
    BEAT=$SECONDS
    # Verrou repris par une autre instance : on lui laisse la place.
    [ "$(readlink "$STATUS/.lock")" = "$$" ] || die 'verrou perdu, une autre instance a pris le relais'
    now | publish heartbeat
  fi
  if [ "$STATE" = running ] && [ $((SECONDS - SAVED)) -ge 2 ]; then save; fi
}

stop_child() {
  [ -n "$CHILD" ] || return 0
  kill -TERM -- "-$CHILD" 2>/dev/null
  sleep 1
  kill -KILL -- "-$CHILD" 2>/dev/null
  wait "$CHILD" 2>/dev/null
  CHILD=''
}

cleanup() {
  stop_child
  [ -n "$WORK" ] && rm -rf "$WORK"
  [ "$(readlink "$STATUS/.lock")" = "$$" ] && rm -f "$STATUS/.lock"
}

# --- État d'un projet (ID, NAME et DIR viennent de la config) ----------------

load() {
  local line value
  ID=${IDS[$1]} NAME=${NAMES[$1]} DIR=${DIRS[$1]}
  STATE=ok STEP='' FINISHED='' BEHIND=0 CHECKED=0 ERROR='' COMMITS='' LOG=''
  [ -f "$STATUS/$ID.status" ] || return 0
  while IFS= read -r line; do
    value=${line#*=}
    case $line in
      state=running | state=failed) STATE=$value ;;
      step=*) STEP=$value ;;
      finished=?*) FINISHED=$(int "$value") ;;
      behind=*) BEHIND=$(int "$value") ;;
      checked=*) CHECKED=$(int "$value") ;;
      error=*) ERROR=$value ;;
      commit=*) COMMITS+="$value"$'\n' ;;
      log=*) LOG+="$value"$'\n' ;;
    esac
  done <"$STATUS/$ID.status"
}

save() {
  SAVED=$SECONDS
  [ "$STATE" = running ] && LOG=$(clean "$WORK/log")$'\n'
  {
    printf '%s\n' "name=$NAME" "dir=$DIR" "state=$STATE" "step=$STEP" "finished=$FINISHED" \
      "behind=$BEHIND" "checked=$CHECKED" "error=$ERROR"
    printf '%s' "$COMMITS" | sed 's/^/commit=/'
    printf '%s' "$LOG" | sed 's/^/log=/'
  } | publish "$ID.status"
}

# Sortie de commande publiable : bornée, sans couleurs ni caractères de contrôle, identifiants des URLs masqués.
clean() {
  if [ "$(wc -c <"$1")" -gt 65536 ]; then
    # La première ligne est sans doute coupée, peut-être au milieu d'un identifiant : on la jette.
    tail -c 65536 "$1" | tr '\r' '\n' | sed 1d
  else
    tr '\r' '\n' <"$1"
  fi |
    sed -E "s/$(printf '\033')\[[0-9;?]*[A-Za-z]//g" |
    tr -d '\000-\010\013-\037\177' |
    sed -E 's#([A-Za-z][A-Za-z0-9+.-]*://)[^/[:space:]]*@#\1***@#g' |
    cut -c1-500 | tail -n 200
}

# --- Commandes ---------------------------------------------------------------

# run <durée max> <sortie> <erreurs> <commande…>, dans le dossier du projet et sans entrée standard.
run() {
  local limit=$1 out=$2 err=$3 start=$SECONDS code turns=0 nap=0.05
  shift 3
  # set -m : la commande a son propre groupe de processus, qu'on peut arrêter en entier.
  set -m
  (cd "$DIR" && exec "$@") </dev/null >>"$out" 2>>"$err" &
  CHILD=$!
  set +m
  while kill -0 "$CHILD" 2>/dev/null; do
    if [ $((SECONDS - start)) -ge "$limit" ]; then
      stop_child
      echo "Délai dépassé ($limit s), commande arrêtée" >>"$err"
      return 124
    fi
    tick
    # Réactif pour une commande courte, économe pendant un build.
    turns=$((turns + 1))
    [ $turns = 20 ] && nap=0.5
    sleep $nap 2>/dev/null || sleep 1
  done
  wait "$CHILD"
  code=$?
  CHILD=''
  return $code
}

# Commande dont on veut la réponse : sortie dans $WORK/out, erreurs dans $WORK/err.
query() {
  : >"$WORK/out"
  : >"$WORK/err"
  run "$GIT_TIMEOUT" "$WORK/out" "$WORK/err" "$@"
}

query_error() {
  clean "$WORK/err" >"$WORK/msg"
  grep -m1 -E '^(fatal|error|ERROR)' "$WORK/msg" || grep -v '^$' "$WORK/msg" | tail -n 1
}

count_behind() {
  query git rev-list --count 'HEAD..@{upstream}' || return 1
  BEHIND=$(int "$(cat "$WORK/out")")
  query git log -n 50 --format=%s 'HEAD..@{upstream}' || return 1
  COMMITS=$(clean "$WORK/out")
  [ -z "$COMMITS" ] || COMMITS+=$'\n'
}

refresh() {
  if query git fetch --quiet && count_behind; then ERROR=''; else ERROR=$(query_error); fi
  CHECKED=$(now)
  save
}

# --- Mise à jour -------------------------------------------------------------

step() {
  STEP=$1
  local limit=$2
  shift 2
  echo "\$ $*" >>"$WORK/log"
  save
  run "$limit" "$WORK/log" "$WORK/log" "$@"
}

# Ce qui cloche dans la réponse de docker inspect ($WORK/out), ou rien.
problems() {
  local service oneoff state code health _ running=0
  while IFS='|' read -r service oneoff state code health _; do
    # Restes de `docker compose run` et de services retirés du fichier compose.
    [ "$oneoff" = True ] && continue
    case $SERVICES in *" $service "*) ;; *) continue ;; esac
    case "$state $code $health" in
      'running '*' ' | 'running '*' healthy') running=1 ;;
      'exited 0 '*) ;; # tâche ponctuelle réussie (migration…)
      *) echo "$service : $state${health:+, $health} (code $code)" ;;
    esac
  done <"$WORK/out"
  [ $running = 1 ] || echo 'Aucun conteneur ne tourne correctement'
}

check() {
  local format start=$SECONDS since=0 last='' found ids
  format='{{index .Config.Labels "com.docker.compose.service"}}|{{index .Config.Labels "com.docker.compose.oneoff"}}|{{.State.Status}}|{{.State.ExitCode}}|{{with .State.Health}}{{.Status}}{{end}}|{{.State.StartedAt}}'
  STEP=check
  echo 'Vérification des conteneurs' >>"$WORK/log"
  save
  if ! query docker compose config --services; then
    query_error >>"$WORK/log"
    return 1
  fi
  SERVICES=" $(tr '\n' ' ' <"$WORK/out") "
  while :; do
    # shellcheck disable=SC2086 # une liste d'identifiants
    if query docker compose ps -a -q && ids=$(cat "$WORK/out") && [ -n "$ids" ] && query docker inspect --format "$format" $ids; then
      found=$(problems)
      if [ -n "$found" ]; then
        last=''
      else
        # Un conteneur qui redémarre en boucle paraît « running » par moments : sa date de départ change, on recompte.
        [ "$(cat "$WORK/out")" = "$last" ] || { last=$(cat "$WORK/out") since=$SECONDS; }
        [ $((SECONDS - since)) -ge "$SETTLE" ] && return 0
      fi
    else
      found="Conteneurs introuvables. $(query_error)"
      last=''
    fi
    if [ $((SECONDS - start)) -ge "$CHECK_TIMEOUT" ]; then
      echo "${found:-Les conteneurs ne sont pas restés stables}" >>"$WORK/log"
      return 1
    fi
    sleep 1
    tick
  done
}

update() {
  local request=$1 result=failed
  : >"$WORK/log"
  STATE=running STEP=pull FINISHED='' ERROR=''
  # « running » est publié avant de retirer la demande : la page ne voit jamais un trou entre les deux.
  save
  if ! rm -f -- "$request" 2>/dev/null; then
    # Sans ce refus, une demande impossible à supprimer relancerait la mise à jour en boucle.
    echo 'Demande impossible à supprimer : vérifie les droits de requests/' >>"$WORK/log"
  elif step pull "$GIT_TIMEOUT" git pull --ff-only &&
    step build "$BUILD_TIMEOUT" docker compose build &&
    step restart "$RESTART_TIMEOUT" docker compose up -d &&
    check; then
    result=ok
  fi
  # Compté tant que l'état est « running » : le résultat est publié d'un seul coup.
  count_behind || ERROR=$(query_error)
  save
  STATE=$result FINISHED=$(now)
  [ "$STATE" = ok ] && STEP=''
  save
}

# --- Démarrage ---------------------------------------------------------------

read_config() {
  local id name dir line=0
  while IFS='|' read -r id name dir || [ -n "$id" ]; do
    line=$((line + 1))
    dir=${dir%$'\r'}
    case $id in '' | '#'* | $'\r') continue ;; esac
    case $id in *[!a-z0-9-]*) die "$1, ligne $line : identifiant invalide (a-z, 0-9 et tirets)" ;; esac
    [ ${#id} -le 64 ] || die "$1, ligne $line : identifiant trop long (64 au plus)"
    [ -n "$name" ] || die "$1, ligne $line : nom manquant"
    case $dir in /*) ;; *) die "$1, ligne $line : chemin absolu attendu" ;; esac
    case " ${IDS[*]} " in *" $id "*) die "$1, ligne $line : identifiant « $id » en double" ;; esac
    IDS+=("$id") NAMES+=("$name") DIRS+=("$dir")
  done <"$1"
  [ ${#IDS[@]} -gt 0 ] || die "$1 : aucun projet déclaré"
}

main() {
  local once='' conf conf_dir shared i file id age request asked
  if [ "$1" = --once ]; then
    once=1
    shift
  fi
  [ $# = 2 ] || die 'usage : forge-updater.sh [--once] <fichier de config> <dossier partagé>'
  conf=$1
  [ -f "$conf" ] && [ -r "$conf" ] || die "config illisible : $conf"
  shared=$(cd -P -- "$2" 2>/dev/null && pwd) || die "dossier partagé introuvable : $2"
  conf_dir=$(cd -P -- "$(dirname -- "$conf")" && pwd)
  case "$conf_dir/" in "$shared"/*) die 'la config doit rester hors du dossier partagé' ;; esac
  REQUESTS=$shared/requests STATUS=$shared/status
  [ -d "$REQUESTS" ] && [ -w "$REQUESTS" ] || die "$REQUESTS doit exister et être accessible en écriture"
  [ -d "$STATUS" ] && [ -w "$STATUS" ] || die "$STATUS doit exister et être accessible en écriture"
  command -v git >/dev/null || die 'git introuvable'
  command -v docker >/dev/null || die 'docker introuvable'
  read_config "$conf"

  if ! lock; then
    [ -n "$once" ] && exit 0 # cron : la mise à jour lancée avant n'est pas finie
    die 'déjà lancé'
  fi
  trap cleanup EXIT
  trap 'exit 1' HUP INT TERM
  # Le journal brut peut contenir des identifiants : dossier privé, jamais dans status/.
  WORK=$(mktemp -d) || die 'dossier temporaire impossible à créer'

  for file in "$STATUS"/*.status; do
    id=${file##*/}
    case " ${IDS[*]} " in *" ${id%.status} "*) ;; *) rm -f "$file" ;; esac
  done
  for i in "${!IDS[@]}"; do
    load "$i"
    if [ "$STATE" = running ]; then
      STATE=failed FINISHED=$(now)
      LOG+=$'Mise à jour interrompue : le script a été arrêté\n'
    fi
    save
  done

  while :; do
    tick
    for i in "${!IDS[@]}"; do
      request=$REQUESTS/${IDS[$i]}
      # -L d'abord : un lien n'est jamais suivi. Le serveur ne dépose que des fichiers, un dossier est ignoré.
      if [ ! -L "$request" ]; then
        [ -e "$request" ] || continue
        if [ -d "$request" ]; then
          rmdir -- "$request" 2>/dev/null
          continue
        fi
      fi
      load "$i"
      update "$request"
    done
    # Recherche demandée depuis la page : au plus une toutes les 10 s, les suivantes attendent leur tour.
    asked='' request=$REQUESTS/_check
    if [ -L "$request" ] || [ -f "$request" ]; then
      # Une demande impossible à supprimer est ignorée, sinon elle relancerait des recherches sans fin.
      if [ $((SECONDS - ASKED)) -ge 10 ] && rm -f -- "$request" 2>/dev/null; then asked=1 ASKED=$SECONDS; fi
    fi
    for i in "${!IDS[@]}"; do
      load "$i"
      age=$(($(now) - CHECKED))
      if [ -n "$asked" ] || [ $age -ge "$FETCH_EVERY" ] || [ $age -lt 0 ]; then refresh; fi
    done
    [ -n "$once" ] && exit 0
    sleep "$INTERVAL"
  done
}

# Tout est lu avant de démarrer : le script peut se faire remplacer par son propre git pull.
main "$@"
exit
