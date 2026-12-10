# Déploiement sur un VPS (Hostinger, Ubuntu 24.04)

> **Installation en place (décembre 2026) : Docker derrière le Traefik de Hostinger**, § 0 ci-dessous. La suite du
> document (§ 1 à 10 : Node + systemd + Caddy) reste valable pour un VPS sans Docker.

## 0. VPS Hostinger avec Docker Manager (installation actuelle)

Le Traefik de Hostinger (`/docker/traefik`, réseau `host`, ports 80/443, certificats Let's Encrypt `letsencrypt`)
reçoit le HTTPS et transmet aux conteneurs du réseau Docker `uvillage`. Rien d'autre n'est ouvert : pare-feu `ufw`
avec SSH, 80 et 443 seulement ; la base et les serveurs des applications ne sont pas joignables de l'extérieur.

| | Adresse | Code sur le VPS | Données |
|---|---|---|---|
| POS (caisse, back-office, API) | `https://srv2259439.hstgr.cloud` | `/opt/uvillage/POS_Uvillage` (git, branche Abou) | `/opt/uvillage/pos-data` |
| BreakLine | `https://189-105-59-107.sslip.io` | `/opt/uvillage/BreakLine` (copie de la branche Abou) | conteneur `breakline-db` (`/opt/uvillage/breakline-db`), images `/opt/uvillage/breakline-media` |

Les réglages et secrets sont dans `server/deploy/.env` (POS) et `BreakLine/deploy/.env`, droits 600, jamais dans
Git ; modèles : `server/deploy/env.docker.example` et `deploy/env.example` de BreakLine. Les mots de passe créés à
l'installation sont dans `/opt/uvillage/comptes.txt` (600). Après un changement de `.env` : `docker compose up -d`
dans le même dossier.

**Déploiement automatique** : `uvillage-deploiement.timer` lance `server/deploy/deploiement-auto.sh` toutes les
5 minutes ; si la branche Abou a avancé sur GitHub : sauvegarde, construction, remplacement, contrôle de santé, et
retour à la version d'avant si elle ne répond pas. Suspendre : `touch /opt/uvillage/PAUSE-DEPLOIEMENT`. Journal :
`journalctl -u uvillage-deploiement`. Guide pas à pas : [GUIDE_PRODUCTION.md](../../GUIDE_PRODUCTION.md).

**Mettre à jour le POS à la main** (sauvegarde d'abord ; les caisses vendent hors ligne pendant les quelques secondes de coupure) :

```bash
systemctl start uvillage-sauvegarde.service
cd /opt/uvillage/POS_Uvillage && git pull --ff-only && cd server/deploy && docker compose up -d --build
```

**Mettre à jour BreakLine à la main** (normalement inutile : suivi automatique comme le POS. `/opt/uvillage/BreakLine`
est un dépôt git lu avec la clé de lecture seule `/root/.ssh/breakline_deploy`, déclarée en Deploy key du dépôt privé ;
les migrations passent au démarrage du backend) :

```bash
systemctl start uvillage-sauvegarde.service
cd /opt/uvillage/BreakLine && git pull --ff-only && cd deploy && docker compose up -d --build
```

**Sauvegardes** : `uvillage-sauvegarde.timer` lance `server/deploy/sauvegarde-vps.sh` chaque nuit à 3 h 30 (heure du
Maroc) : base du POS (`pos-data/backups`), `pg_dump` et images de BreakLine (`/opt/uvillage/backups/breakline`),
14 jours gardés. Journal : `journalctl -u uvillage-sauvegarde`. Récupérer aussi ces dossiers hors du VPS.

**Restaurer le POS** : `docker compose stop` dans `server/deploy`, puis comme au § 7 avec les chemins de
`/opt/uvillage/pos-data` (`backups/pos-….db` copié en `pos.db`, anciens `pos.db-wal` et `pos.db-shm` retirés,
propriétaire `1000:1000`), puis `docker compose start`.

**Restaurer BreakLine** :

```bash
cd /opt/uvillage/BreakLine/deploy && docker compose stop backend frontend
docker exec -i breakline-db pg_restore -U breakline -d breakline --clean --if-exists < /opt/uvillage/backups/breakline/breakline-<DATE>.dump
docker compose start backend frontend
```

Journaux : `docker logs -f pos-uvillage`, `docker logs -f breakline-backend`.

Un seul serveur pour tout : l'API, la caisse (`/caisse/`) et le back-office (`/admin/`), derrière un reverse proxy
HTTPS. Le tunnel trycloudflare reste le serveur de test (README, « Hébergement provisoire ») : `npm run start:tunnel`
(`.env.tunnel`) et `npm run demo:en-ligne` ne changent pas, et aucune adresse de tunnel n'est écrite dans le code.

```
caisses / navigateur ──HTTPS──▶ Caddy (443, certificat Let's Encrypt) ──▶ 127.0.0.1:4100  node server/src/index.js
                                                                                         └─ server/data/pos.db (SQLite, WAL)
```

Fichiers d'exemple dans `server/deploy/` ; les valeurs entre `< >` sont **à remplacer** :

| Fichier | Rôle |
|---|---|
| `pos-server.service` | service systemd du serveur, relancé tout seul |
| `pos-backup.service`, `pos-backup.timer` | sauvegarde chaque nuit à 3 h 30 (heure du Maroc) |
| `Caddyfile` | reverse proxy HTTPS (recommandé) |
| `nginx.conf.example` | variante Nginx + certbot |
| `env.production.example` | `server/.env` de production |
| `mettre-a-jour.sh` | mise à jour sans perdre les ventes en attente des caisses |

## 1. Avant de commencer

- Un nom de domaine (ex. `pos.exemple.ma`) dont l'enregistrement **A** pointe sur l'IP du VPS. Let's Encrypt en a besoin.
- L'adresse définitive de BreakLine et une clé d'API de caisse (`blpos_…`) créée pour l'IP du VPS (voir README,
  « Connexion à BreakLine »). Sans elles, laisser `BREAKLINE_URL` vide : le POS fonctionne seul.
- Un accès SSH root (ou sudo) au VPS.

## 2. Système

```bash
apt update && apt upgrade -y
apt install -y git curl ufw sqlite3
# Node 24 (dépôt NodeSource)
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt install -y nodejs
node -v                       # v24.x
# Pare-feu : SSH et HTTPS seulement ; le port 4100 reste fermé (le serveur n'écoute que sur 127.0.0.1).
ufw allow OpenSSH && ufw allow 80,443/tcp && ufw enable
# Fuseau du VPS (journaux lisibles) ; le POS, lui, prend toujours le fuseau des réglages (Africa/Casablanca).
timedatectl set-timezone Africa/Casablanca
```

### Fuseau horaire : vérifier que Node connaît l'heure légale du Maroc

Le Maroc est revenu à **GMT (UTC+0)** le 20 septembre 2026 (décret 2.26.530), sans changement d'heure en été.
Le POS ne contient aucun « +1 » : il prend l'heure du fuseau `Africa/Casablanca` dans les **données de fuseau livrées
avec Node** (et, pour la caisse et le back-office, avec le navigateur). Un Node trop ancien (données `2025b`, comme
Node 24.13) met encore le magasin à UTC+1 : les rapports couperaient les jours à 23 h et décaleraient les heures.

```bash
node -e "console.log(process.versions.tz, new Intl.DateTimeFormat('fr-FR',{timeZone:'Africa/Casablanca',timeStyle:'short',timeZoneName:'longOffset'}).format(new Date()))"
# attendu : GMT (pas GMT+01:00) en dehors de toute nouvelle décision officielle
```

Si Node répond `GMT+01:00`, installer la dernière version de Node 24 (`apt install -y nodejs` après `apt update`) et
refaire la vérification ; le serveur affiche aussi cette heure à chaque démarrage (`journalctl -u pos-server`). Les
postes de caisse doivent garder Chrome (ou Edge) à jour pour la même raison. Ce point est à revérifier à chaque
nouvelle annonce sur l'heure légale.

Utilisateur système dédié, sans mot de passe ni shell de connexion utile :

```bash
useradd --system --create-home --home-dir /opt/pos --shell /bin/bash pos
sudo -u pos git clone <URL_DU_DEPOT> /opt/pos/POS_Uvillage
cd /opt/pos/POS_Uvillage && sudo -u pos git checkout <BRANCHE>
```

Dans la suite, `<DOSSIER_APP>` = `/opt/pos/POS_Uvillage` et `<NODE>` = la sortie de `command -v node` (`/usr/bin/node`).

## 3. Construire

```bash
cd /opt/pos/POS_Uvillage
sudo -u pos npm --prefix server ci --omit=dev
sudo -u pos bash -c 'for a in pos-caisse back-office; do npm --prefix $a ci && npm --prefix $a run build:tunnel; done'
```

`build:tunnel` construit avec une API **relative** (`/api`, fichiers `.env.tunnel`) : les applications marchent à
n'importe quelle adresse, sans reconstruire si le domaine change.

## 4. Réglages de production

```bash
sudo -u pos cp server/deploy/env.production.example server/.env
sudo -u pos nano server/.env          # remplir les < >
chmod 600 server/.env
```

- `CORS_ORIGINS=https://<DOMAINE>` : seule origine acceptée.
- `ADMIN_USERNAME` / `ADMIN_PASSWORD` : premier administrateur, créé **seulement si la base est vide**. Jamais `--demo`,
  `npm run demo…` ni la base `data/demo.db` en production : aucun compte de démonstration ne doit exister.
- `BREAKLINE_URL` : l'adresse définitive (l'adresse ngrok de développement change à chaque redémarrage du tunnel).

**Reprendre une base existante** (celle du tunnel, par exemple) au lieu de partir d'une base vide : serveur arrêté
des deux côtés, faire une copie avec `npm run backup` sur l'ancienne machine, la vérifier, puis la copier en
`server/data/pos.db` sur le VPS (§ 7, restauration). Ne jamais copier `pos.db` seul pendant qu'un serveur tourne.

## 5. Service

```bash
sed -e 's#<DOSSIER_APP>#/opt/pos/POS_Uvillage#g' -e "s#<NODE>#$(command -v node)#g" \
  server/deploy/pos-server.service > /etc/systemd/system/pos-server.service
systemctl daemon-reload && systemctl enable --now pos-server
systemctl status pos-server            # « active (running) »
curl -s http://127.0.0.1:4100/api/health   # {"status":"ok"}
journalctl -u pos-server -f            # journaux
```

Le service redémarre tout seul (`Restart=always`), au démarrage du VPS aussi. Il n'écrit que dans `server/data/`.

Pour que l'utilisateur `pos` puisse redémarrer le service pendant une mise à jour (`mettre-a-jour.sh`), et rien d'autre :

```bash
echo 'pos ALL=(root) NOPASSWD: /usr/bin/systemctl restart pos-server' > /etc/sudoers.d/pos && chmod 440 /etc/sudoers.d/pos
```

## 6. HTTPS : Caddy (recommandé)

```bash
apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt update && apt install -y caddy
sed 's#<DOMAINE>#pos.exemple.ma#' /opt/pos/POS_Uvillage/server/deploy/Caddyfile > /etc/caddy/Caddyfile
systemctl reload caddy
curl -s https://pos.exemple.ma/api/health   # {"status":"ok"}
```

Caddy obtient et renouvelle le certificat seul. Variante Nginx : `server/deploy/nginx.conf.example` (certbot).

Ensuite : `https://<DOMAINE>/admin/` (back-office) et `https://<DOMAINE>/caisse/` (caisse, à installer comme
application sur le poste de caisse). Changer tout de suite le mot de passe de l'administrateur.

Réglage de la beta : **Réglages → Vente d’un article hors stock** activé tant que l'inventaire n'est pas fait (beaucoup d'articles
repris de Falcon n'ont pas de stock), désactivé après l'inventaire.

## 7. Sauvegardes

`npm run backup` (dans `server/`) fait une copie **cohérente** avec `VACUUM INTO` : SQLite écrit lui-même la copie,
serveur en marche, dernières ventes du journal WAL comprises (un `cp pos.db` pourrait les perdre : le test
`test/deploy.test.js` le montre). La copie est vérifiée (`PRAGMA integrity_check`), puis les copies de plus de
`BACKUP_KEEP_DAYS` jours (14) sont effacées. Elles sont dans `server/data/backups/pos-AAAA-MM-JJTHH-MM-SSZ.db`.

```bash
for f in pos-backup.service pos-backup.timer; do
  sed -e 's#<DOSSIER_APP>#/opt/pos/POS_Uvillage#g' -e "s#<NODE>#$(command -v node)#g" server/deploy/$f > /etc/systemd/system/$f
done
systemctl daemon-reload && systemctl enable --now pos-backup.timer
systemctl start pos-backup.service && journalctl -u pos-backup -n 5   # essai tout de suite
systemctl list-timers pos-backup.timer                                   # prochaine sauvegarde
```

**Une copie sur le VPS ne protège pas d'une perte du VPS** : récupérer aussi les copies ailleurs (chaque jour ou
chaque semaine), par exemple depuis un PC du magasin :
`scp pos@<IP_DU_VPS>:/opt/pos/POS_Uvillage/server/data/backups/pos-*.db D:\Sauvegardes\POS\`.

### Restauration (à essayer une fois, avant d'en avoir besoin)

```bash
cd /opt/pos/POS_Uvillage/server
COPIE=data/backups/pos-2026-12-08T02-30-00Z.db        # la copie choisie
sudo -u pos npm run backup -- --check "$COPIE"         # « Copie lisible : {"sales":…} » ; sinon en prendre une autre
sudo systemctl stop pos-server
sudo -u pos mkdir -p data/avant-restauration
sudo -u pos mv data/pos.db data/pos.db-wal data/pos.db-shm data/avant-restauration/ 2>/dev/null || true
sudo -u pos cp "$COPIE" data/pos.db
sudo systemctl start pos-server
curl -s http://127.0.0.1:4100/api/health
```

Les fichiers `pos.db-wal` et `pos.db-shm` de l'ancienne base doivent partir avec elle (sinon SQLite les rejouerait sur
la copie). Les ventes faites **après** la copie et déjà reçues sont perdues côté serveur ; les caisses ne les
renvoient pas (elles les ont marquées envoyées). Les ventes encore en attente dans les caisses arrivent normalement.

## 8. Mise à jour

```bash
sudo -u pos bash /opt/pos/POS_Uvillage/server/deploy/mettre-a-jour.sh
```

Le script sauvegarde, récupère le code (`git pull --ff-only`), installe, construit la caisse et le back-office, puis
seulement redémarre le service et attend `GET /api/health`. La coupure dure quelques secondes : les caisses continuent
de vendre hors ligne, leurs ventes restent dans leur file et repartent seules ; une vente déjà reçue et renvoyée est
répondue `duplicate` (jamais comptée deux fois). À l'arrêt, le serveur finit les requêtes en cours (`SIGTERM`).
De préférence magasin fermé : la caisse se recharge avec la nouvelle version à son prochain rechargement.

Ne jamais effacer ni remplacer `server/data/` pendant une mise à jour.

## 9. Surveillance

`GET /api/health` (sans connexion) répond `{"status":"ok"}`, ou `503` si la base ne répond plus. Il ne donne aucune
information sur le magasin. Un service de surveillance gratuit (UptimeRobot, par exemple) peut l'appeler toutes les
5 minutes et prévenir par e-mail ou SMS.

## 10. Vérifications avant d'ouvrir le magasin

- [ ] `https://<DOMAINE>/api/health` → `{"status":"ok"}` ; `http://` renvoie vers `https://`
- [ ] au démarrage, `journalctl -u pos-server` montre l'heure légale du Maroc (§ 2, « Fuseau horaire »)
- [ ] `curl http://<IP_DU_VPS>:4100/api/health` **échoue** (port fermé, écoute locale)
- [ ] connexion `admin/admin`, `caissier/caissier` **refusée** ; mot de passe de l'administrateur changé
- [ ] `CORS_ORIGINS` rempli ; `.env` en droits 600
- [ ] BreakLine : Réglages → BreakLine « connecté » (ou `BREAKLINE_URL` vide si pas encore prêt)
- [ ] une sauvegarde faite, vérifiée (`--check`), une restauration essayée, une copie récupérée hors du VPS
- [ ] `systemctl reboot` : le serveur repart seul
