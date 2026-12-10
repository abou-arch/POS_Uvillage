#!/usr/bin/env bash
# Déploiement automatique sur le VPS, lancé toutes les 5 minutes par uvillage-deploiement.timer.
# Pour chaque application, si la branche Abou a avancé sur GitHub :
#   1. sauvegarde (sauvegarde-vps.sh) ;  2. récupère le code ;  3. construit les images (le site en marche n'est pas
#   touché si la construction échoue) ;  4. remplace les conteneurs ;  5. vérifie la santé ; sinon revient à la version
#   d'avant et reconstruit. Le VPS ne fait que LIRE GitHub : aucun secret n'est confié à GitHub.
# Journal : journalctl -u uvillage-deploiement   Forcer tout de suite : systemctl start uvillage-deploiement.service
# Suspendre : touch /opt/uvillage/PAUSE-DEPLOIEMENT   (reprendre : rm /opt/uvillage/PAUSE-DEPLOIEMENT)
set -uo pipefail
BRANCH=Abou
ROOT=/opt/uvillage
exec 9>"$ROOT/.deploiement.lock"
flock -n 9 || { echo "Déploiement déjà en cours."; exit 0; }
[ -e "$ROOT/PAUSE-DEPLOIEMENT" ] && { echo "Déploiement automatique suspendu ($ROOT/PAUSE-DEPLOIEMENT)."; exit 0; }

healthy() { # $1 = adresse de santé ; 3 minutes au plus
  for _ in $(seq 1 36); do curl -fsS -o /dev/null "$1" && return 0; sleep 5; done
  return 1
}

deploy() { # $1 = nom, $2 = dépôt, $3 = dossier compose (relatif), $4 = adresse de santé
  local name=$1 repo=$2 compose=$3 health=$4 old new
  [ -d "$repo/.git" ] || { echo "$name : $repo n'est pas un dépôt git, ignoré."; return 0; }
  cd "$repo" || return 1
  git fetch -q origin "$BRANCH" || { echo "$name : GitHub injoignable."; return 1; }
  old=$(git rev-parse HEAD); new=$(git rev-parse "origin/$BRANCH")
  [ "$old" = "$new" ] && return 0
  echo "$name : nouvelle version ${new:0:7} (avant : ${old:0:7})"
  git log --oneline "$old..$new" | head -20
  bash "$ROOT/POS_Uvillage/server/deploy/sauvegarde-vps.sh" >/dev/null || echo "$name : sauvegarde en échec (on continue)"
  git merge -q --ff-only "$new" || { echo "$name : la branche a été réécrite, déploiement refusé (à faire à la main)."; return 1; }
  if ! (cd "$compose" && docker compose build -q); then
    echo "$name : construction en échec, la version ${old:0:7} reste en ligne."; git reset -q --hard "$old"; return 1
  fi
  (cd "$compose" && docker compose up -d --remove-orphans)
  if healthy "$health"; then echo "$name : ${new:0:7} en ligne."; return 0; fi
  echo "$name : ${new:0:7} ne répond pas, retour à ${old:0:7}."
  git reset -q --hard "$old"
  (cd "$compose" && docker compose up -d --build)
  healthy "$health" && echo "$name : ${old:0:7} rétablie." || echo "$name : ATTENTION, ne répond toujours pas."
  return 1
}

status=0
deploy POS "$ROOT/POS_Uvillage" server/deploy https://srv2259439.hstgr.cloud/api/health || status=1
deploy BreakLine "$ROOT/BreakLine" deploy https://189-105-59-107.sslip.io/api/health/ || status=1
docker image prune -f >/dev/null 2>&1
exit $status
