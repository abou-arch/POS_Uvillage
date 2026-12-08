#!/usr/bin/env bash
# Mise à jour du POS sur le VPS, à lancer par l'utilisateur pos depuis <DOSSIER_APP> :
#   bash server/deploy/mettre-a-jour.sh
# Sauvegarde d'abord, construit tout AVANT de redémarrer (coupure de quelques secondes seulement), puis vérifie.
# Les ventes faites pendant la coupure restent dans la file de chaque caisse et repartent seules ; une vente déjà
# reçue renvoyée est répondue « duplicate » : rien n'est perdu ni compté deux fois. data/ n'est jamais touché.
set -euo pipefail
cd "$(dirname "$0")/../.."

echo "1/5 Sauvegarde de la base"
npm --prefix server run backup

echo "2/5 Récupération du code"
git pull --ff-only

echo "3/5 Dépendances du serveur"
npm --prefix server ci --omit=dev

echo "4/5 Caisse et back-office (API relative /api)"
for app in pos-caisse back-office; do
  npm --prefix "$app" ci
  npm --prefix "$app" run build:tunnel
done

echo "5/5 Redémarrage"
sudo systemctl restart pos-server
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:4100/api/health >/dev/null; then echo "Serveur reparti."; exit 0; fi
  sleep 1
done
echo "Le serveur ne répond pas : journalctl -u pos-server -n 50" >&2
exit 1
