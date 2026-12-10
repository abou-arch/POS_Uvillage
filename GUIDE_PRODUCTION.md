# Guide de production : prendre la main sur le POS et BreakLine

Ce guide sert à **comprendre, piloter et réparer** l'installation en ligne sans dépendre de personne : accès au
serveur, déploiement, codes secrets, e-mails, sauvegardes, pannes. Aucun mot de passe n'est écrit ici.
Détails techniques complémentaires : [server/docs/DEPLOIEMENT_VPS.md](server/docs/DEPLOIEMENT_VPS.md) (§ 0).

---

## 1. Ce qui tourne, et où

Un seul serveur : le **VPS Hostinger** `srv2259439.hstgr.cloud` (IP `189.105.59.107`, Ubuntu 24.04).

```
Internet ──HTTPS──▶ Traefik (installé par Hostinger, ports 80/443, certificats Let's Encrypt automatiques)
                     ├─ srv2259439.hstgr.cloud       ──▶ conteneur pos-uvillage      (API + caisse + back-office)
                     │                                     base SQLite : /opt/uvillage/pos-data/pos.db
                     └─ 189-105-59-107.sslip.io      ──▶ breakline-frontend (site)  /  breakline-backend (/api, /ws,
                                                          /media, admin Django) ──▶ breakline-db (PostgreSQL) + breakline-redis
POS ──(clé d'API, toutes les 15 s)──▶ BreakLine : le POS envoie catalogue, prix, stock ; BreakLine envoie ses commandes.
```

| | Adresse |
|---|---|
| Caisse | https://srv2259439.hstgr.cloud/caisse/ |
| Back-office du POS | https://srv2259439.hstgr.cloud/admin/ |
| Site BreakLine | https://189-105-59-107.sslip.io/ |
| Admin Django de BreakLine | adresse secrète, dans `/opt/uvillage/comptes.txt` |

Chaque application est un ensemble de **conteneurs Docker** (des programmes isolés, reconstruits à partir du code
GitHub). Les **données ne sont jamais dans les conteneurs** mais dans des dossiers du VPS, sous `/opt/uvillage/` :
reconstruire ou redémarrer un conteneur ne perd rien.

| Dossier du VPS | Contenu |
|---|---|
| `/opt/uvillage/POS_Uvillage` | code du POS (copie de la branche **Abou** de GitHub) |
| `/opt/uvillage/BreakLine` | code de BreakLine (branche **Abou**) |
| `/opt/uvillage/pos-data` | base du POS, ses sauvegardes (`backups/`), ses rapports |
| `/opt/uvillage/breakline-db` | base PostgreSQL de BreakLine |
| `/opt/uvillage/breakline-media` | images envoyées sur BreakLine |
| `/opt/uvillage/backups/breakline` | sauvegardes de BreakLine |
| `/opt/uvillage/comptes.txt` | mots de passe créés à l'installation (lisible par root seulement) |

---

## 2. Prendre les accès

### 2.1 Sans rien installer : le Web console

hPanel → **VPS** → bouton **Web console** (en haut à droite de « Docker Manager »). C'est un terminal sur le serveur,
connecté en `root`. Toutes les commandes de ce guide s'y tapent.

### 2.2 Depuis ton PC : SSH avec ta propre clé (recommandé)

Une **clé SSH** est une paire de fichiers : la clé **privée** reste sur ton PC (ne jamais l'envoyer à personne), la clé
**publique** se donne au serveur. Dans PowerShell, sur ton PC :

```powershell
ssh-keygen -t ed25519 -C "abou-pc"
```

Valider l'emplacement proposé et **choisir une phrase de passe**. Puis afficher la clé publique :

```powershell
Get-Content $HOME\.ssh\id_ed25519.pub
```

La coller dans hPanel → VPS → **Settings → SSH keys → Add SSH key**. Ensuite, pour se connecter :

```powershell
ssh root@189.105.59.107
```

### 2.3 Qui a accès aujourd'hui, et comment retirer un accès

```bash
cat /root/.ssh/authorized_keys      # une ligne par clé autorisée ; la fin de ligne dit à qui elle appartient
```

- `pos-uvillage-deploy` : la clé utilisée par Claude (assistant) pour installer. **Pour la retirer** : supprimer sa
  ligne (`nano /root/.ssh/authorized_keys`), ou la supprimer dans hPanel → SSH keys. Tu pourras la remettre plus tard.
- Ne jamais supprimer **ta** dernière clé sans avoir vérifié que le Web console marche (sinon plus d'accès SSH).
- Mot de passe root du VPS : hPanel → VPS → **Settings → Root password**. À changer s'il a été partagé.

---

## 3. Les codes secrets (variables d'environnement)

### 3.1 Où ils sont

Deux fichiers, **uniquement sur le VPS**, lisibles par root seulement, **jamais dans GitHub** :

| Fichier | Application |
|---|---|
| `/opt/uvillage/POS_Uvillage/server/deploy/.env` | POS |
| `/opt/uvillage/BreakLine/deploy/.env` | BreakLine |

GitHub ne contient que des **modèles** sans secret : `server/deploy/env.docker.example` (POS) et `deploy/env.example`
(BreakLine). Une ligne = `NOM=valeur`, sans espace autour du `=`.

### 3.2 Les voir

```bash
cat /opt/uvillage/POS_Uvillage/server/deploy/.env
cat /opt/uvillage/BreakLine/deploy/.env
cat /opt/uvillage/comptes.txt
```

### 3.3 Les changer, puis les appliquer

```bash
nano /opt/uvillage/BreakLine/deploy/.env        # modifier ; Ctrl+O, Entrée pour enregistrer ; Ctrl+X pour quitter
cd /opt/uvillage/BreakLine/deploy && docker compose up -d        # (POS : cd /opt/uvillage/POS_Uvillage/server/deploy)
```

`docker compose up -d` recrée seulement les conteneurs dont les réglages ont changé (quelques secondes de coupure ;
les caisses continuent de vendre hors ligne). Vérifier ensuite : `docker ps` (tout doit être `Up … (healthy)`).

Générer un nouveau secret au hasard : `openssl rand -base64 48 | tr -d "/+=\n"; echo`

### 3.4 Ce que fait chaque secret, et comment le changer sans casse

**POS** (`server/deploy/.env`)

| Variable | Rôle | Pour la changer |
|---|---|---|
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | premier compte, créé **seulement quand la base est vide** | sans effet ensuite : changer le mot de passe dans le back-office (Utilisateurs) |
| `BREAKLINE_URL` | adresse de BreakLine | quand BreakLine change d'adresse (domaine du client) |
| `BREAKLINE_API_KEY` | clé de la caisse auprès de BreakLine | voir « Changer la clé de la caisse » ci-dessous |
| `BREAKLINE_STORE_ID` | magasin du POS relié (`st_25b0aa29`, « Supérette ») | ne pas toucher |
| `POS_DOMAIN`, `CORS_ORIGINS` | adresse publique du POS | au passage au domaine du client (les deux) |

**Changer la clé de la caisse** (si elle a fuité) : créer une nouvelle clé en révoquant les anciennes, la mettre dans
le `.env` du POS, appliquer :

```bash
docker exec breakline-backend python manage.py create_pos_key "Caisse Supérette" --revoke-others
# copier la valeur affichée dans BREAKLINE_API_KEY= du fichier du POS, puis :
cd /opt/uvillage/POS_Uvillage/server/deploy && docker compose up -d
```

**BreakLine** (`deploy/.env`)

| Variable | Rôle | Pour la changer |
|---|---|---|
| `SECRET_KEY` | signature des sessions Django | nouveau secret de 50+ caractères ; tout le monde est déconnecté |
| `JWT_SIGNING_KEY` | signature des connexions du site | idem, **différent** de `SECRET_KEY` |
| `POSTGRES_PASSWORD` | mot de passe de la base | **ne pas changer seulement dans le fichier** : voir ci-dessous |
| `ADMIN_URL`, `ADMIN_PATH` | adresse secrète de l'admin Django | les deux ensemble (`ADMIN_URL` finit par `/`, `ADMIN_PATH` non) |
| `BREAKLINE_DOMAIN`, `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `EXTRA_ALLOWED_ORIGINS`, `PUBLIC_BASE_URL`, `FRONTEND_URL` | adresse publique | toutes ensemble au passage au domaine du client |
| `EMAIL_*`, `DEFAULT_FROM_EMAIL` | envoi des e-mails | § 4 |
| `SMS_BACKEND`, `TWILIO_*` | envoi des SMS | `SMS_BACKEND=twilio` + les 3 valeurs du compte Twilio |

Changer le mot de passe de la base (les deux étapes, dans cet ordre) :

```bash
NOUVEAU=$(openssl rand -base64 24 | tr -d "/+=\n")
docker exec breakline-db psql -U breakline -d breakline -c "ALTER USER breakline PASSWORD '$NOUVEAU'"
sed -i "s#^POSTGRES_PASSWORD=.*#POSTGRES_PASSWORD=$NOUVEAU#" /opt/uvillage/BreakLine/deploy/.env
cd /opt/uvillage/BreakLine/deploy && docker compose up -d
```

**Comptes administrateur** : changer leurs mots de passe dans les applications elles-mêmes (back-office du POS →
Utilisateurs ; admin Django de BreakLine → Users), puis effacer les lignes devenues fausses de `comptes.txt`.

---

## 4. E-mails de BreakLine (adresse Gmail dédiée)

Aujourd'hui BreakLine n'envoie **aucun e-mail** : ils s'écrivent seulement dans le journal (mode « console »).
Pour envoyer de vrais e-mails depuis une adresse comme `breakline.uvillage@gmail.com` :

1. **Créer le compte Gmail** dédié (pas ton adresse personnelle).
2. Dans ce compte : **Gérer votre compte Google → Sécurité → Validation en deux étapes** : l'activer (obligatoire).
3. Toujours dans Sécurité : **Mots de passe des applications** (ou chercher « mots de passe des applications » en haut
   de la page). Créer un mot de passe nommé « BreakLine VPS ». Google affiche **16 lettres** : c'est lui qu'on donne à
   BreakLine, **pas** le mot de passe du compte Gmail. Il ne s'affiche qu'une fois.
4. Sur le VPS, ajouter à la fin de `/opt/uvillage/BreakLine/deploy/.env` (avec tes valeurs, sans espaces dans les
   16 lettres) :

   ```
   EMAIL_BACKEND=django.core.mail.backends.smtp.EmailBackend
   EMAIL_HOST=smtp.gmail.com
   EMAIL_PORT=587
   EMAIL_HOST_USER=breakline.uvillage@gmail.com
   EMAIL_HOST_PASSWORD=<les 16 lettres>
   DEFAULT_FROM_EMAIL=BreakLine <breakline.uvillage@gmail.com>
   ```
5. Appliquer et tester :

   ```bash
   cd /opt/uvillage/BreakLine/deploy && docker compose up -d
   docker exec breakline-backend python manage.py sendtestemail ton.adresse@exemple.com
   ```

À savoir : Gmail limite à environ 500 e-mails par jour, ce qui suffit pour une supérette. Si le mot de passe
d'application fuit, le supprimer dans Google (il cesse aussitôt de marcher) et en créer un autre. Plus tard, une
adresse au nom du domaine du client (Hostinger Email, par exemple) se règle de la même façon avec son serveur SMTP.

L'**adresse e-mail du compte administrateur** de BreakLine (`admin@uvillage.local` pour l'instant) se change dans
l'admin Django → Users → le compte → Email address.

---

## 5. Déployer

### 5.1 Automatique (le cas normal)

**Toute modification poussée sur la branche `Abou` de GitHub part en production toute seule** en 5 minutes au plus :

1. le VPS regarde GitHub toutes les 5 minutes (il ne fait que lire : aucun secret n'est confié à GitHub) ;
2. si la branche a avancé : sauvegarde, récupération du code, construction ;
3. si la construction échoue, **la version en ligne n'est pas touchée** ;
4. sinon les conteneurs sont remplacés et la santé est vérifiée ; si l'application ne répond pas en 3 minutes, **retour
   automatique à la version d'avant**.

Donc : **ne pousser sur `Abou` que ce qui est prêt et testé**. Travailler sur une autre branche, puis fusionner.

```bash
journalctl -u uvillage-deploiement -n 50 --no-pager      # ce qui a été déployé, et quand
systemctl start uvillage-deploiement.service             # déployer tout de suite sans attendre 5 minutes
touch /opt/uvillage/PAUSE-DEPLOIEMENT                     # suspendre (ex. pendant les heures d'ouverture)
rm /opt/uvillage/PAUSE-DEPLOIEMENT                        # reprendre
```

**Annuler une mauvaise version** : sur ton PC, `git revert <commit>` puis `git push` sur `Abou` : la correction part
comme une nouvelle version. Éviter `git push --force` : le VPS refuse une branche réécrite (il faut alors le faire à
la main, § 5.2).

**BreakLine** : le déploiement automatique a besoin que le VPS puisse lire le dépôt **privé** d'Esaie. Une clé de
lecture a été créée sur le VPS ; il reste à l'**autoriser sur GitHub** (une fois, par le propriétaire du dépôt) :
GitHub → `Esaiejosue00/BreakLine` → **Settings → Deploy keys → Add deploy key**, titre « VPS Uvillage (lecture) »,
coller la ligne affichée par `cat /root/.ssh/breakline_deploy.pub`, **ne pas** cocher « Allow write access ».
Puis prévenir Claude (ou suivre DEPLOIEMENT_VPS.md) pour transformer le dossier en dépôt suivi. D'ici là, BreakLine
se met à jour à la main (§ 5.2).

### 5.2 À la main

```bash
# POS
systemctl start uvillage-sauvegarde.service
cd /opt/uvillage/POS_Uvillage && git pull --ff-only && cd server/deploy && docker compose up -d --build
# BreakLine (tant que le dossier n'est pas un dépôt git : depuis le PC qui a la branche Abou)
git archive --format=tar Abou | ssh root@189.105.59.107 "tar -x -C /opt/uvillage/BreakLine"
ssh root@189.105.59.107 "cd /opt/uvillage/BreakLine/deploy && docker compose up -d --build"
```

---

## 6. Sauvegardes

Chaque nuit à 3 h 30 (heure du Maroc), et avant chaque déploiement : base du POS, base et images de BreakLine,
14 jours gardés. `journalctl -u uvillage-sauvegarde -n 20 --no-pager` pour voir la dernière.

**Elles sont sur le VPS : si le VPS disparaît, elles disparaissent avec.** Les récupérer régulièrement sur un PC
(PowerShell) :

```powershell
mkdir D:\Sauvegardes\Uvillage -Force
scp -r root@189.105.59.107:/opt/uvillage/pos-data/backups D:\Sauvegardes\Uvillage\pos
scp -r root@189.105.59.107:/opt/uvillage/backups/breakline D:\Sauvegardes\Uvillage\breakline
```

Hostinger propose aussi des **instantanés** du VPS entier (hPanel → VPS → Backups & Monitoring → Snapshots) : en
faire un avant toute grosse opération. Restauration : [DEPLOIEMENT_VPS.md](server/docs/DEPLOIEMENT_VPS.md), § 0.

---

## 7. En cas de problème

| Symptôme | Première commande | Ensuite |
|---|---|---|
| Un site ne répond plus | `docker ps -a` | conteneur arrêté : `docker logs --tail 50 <nom>`, puis `docker start <nom>` |
| Tout est lent / disque plein | `df -h /` et `docker system df` | `docker image prune -a` (images inutilisées) |
| Erreur après une mise à jour | `journalctl -u uvillage-deploiement -n 80 --no-pager` | revenir en arrière (§ 5.1, `git revert`) |
| Stock différent entre POS et BreakLine | `docker exec pos-uvillage node scripts/sync-check.js` | rapport dans `pos-data/reports/` ; renvoi complet : `docker exec pos-uvillage node scripts/breakline-resend.js` |
| Certificat HTTPS refusé | `docker logs traefik-traefik-1 --tail 50` | le nom doit pointer sur `189.105.59.107` |
| Caisse « Serveur injoignable » | ouvrir https://srv2259439.hstgr.cloud/api/health | `{"status":"ok"}` : réseau du magasin ; sinon voir la 1re ligne |
| Heure fausse dans les rapports | `docker logs pos-uvillage \| grep Fuseau` | doit afficher UTC+00:00 ; sinon reconstruire l'image (Node à jour) |

Noms des conteneurs : `pos-uvillage`, `breakline-backend`, `breakline-frontend`, `breakline-db`, `breakline-redis`,
`traefik-traefik-1`. Journal en direct : `docker logs -f <nom>` (Ctrl+C pour sortir).

Redémarrer une application : `cd` dans son dossier `deploy` puis `docker compose restart`. Redémarrer tout le VPS :
`reboot` (tout repart seul en 1 à 2 minutes).

---

## 8. Comment l'installation a été faite (pour comprendre les pannes futures)

1. **Docker plutôt que Node installé à la main** : Hostinger fournit déjà Traefik dans Docker, qui occupe les ports
   80/443 et gère les certificats. Chaque application a donc un `Dockerfile` (comment construire son image) et un
   `compose.yaml` (quels conteneurs, quels dossiers, quelles adresses). Les étiquettes `traefik.*` du compose disent à
   Traefik quelle adresse envoyer à quel conteneur.
2. **POS** : une seule image (`Dockerfile` à la racine du dépôt) qui construit la caisse et le back-office puis lance
   le serveur ; la caisse appelle `/api` sur sa propre adresse, donc rien à reconstruire si le domaine change.
3. **BreakLine** : quatre conteneurs. Le site Next.js, l'API Django (Daphne, qui sert aussi le temps réel), PostgreSQL
   et Redis (obligatoire en production pour le temps réel et le cache). Les images des produits sont gardées sur le
   disque du VPS (réglage `MEDIA_STORAGE=local`, ajouté pour cette installation) au lieu de Cloudinary. Les migrations
   de la base passent toutes seules à chaque démarrage.
4. **Secrets** tirés au hasard **sur le VPS** (`openssl rand`), écrits dans les `.env` en droits 600 ; jamais passés par
   GitHub ni affichés.
5. **Bases de départ** : POS vide, puis magasin « Supérette » avec 3 caisses, puis le fichier « Catalogue de départ »
   (3 101 articles, 2 808 actifs) importé par `scripts/import-catalogue.js`. BreakLine vide, puis relié au POS par une
   clé d'API : le POS lui a envoyé ses 2 808 articles actifs (contrôle de concordance : tout en phase).
6. **Pare-feu** `ufw` : seuls SSH, 80 et 443 entrent. Attention : un port **publié par Docker** (comme le 32768 du
   conteneur VS Code) passe quand même ; ne publier aucun port dans les `compose.yaml`, Traefik suffit.
7. **Tâches automatiques** (systemd) : `uvillage-sauvegarde.timer` (3 h 30) et `uvillage-deploiement.timer`
   (toutes les 5 minutes). Liste : `systemctl list-timers 'uvillage-*'`.
