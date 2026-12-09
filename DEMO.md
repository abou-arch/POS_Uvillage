# Lancer la démo du POS Uvillage sur sa machine

La démo complète : la **caisse** et le **back-office**, branchés sur le vrai serveur, avec une base de
démonstration (magasin « Supérette », 3 caisses, articles, clients). Tout tourne sur votre ordinateur, sans Internet
une fois installé.

## 1. Ce qu'il faut installer (une seule fois)

- **Git** : https://git-scm.com/downloads
- **Node.js 24 ou plus récent** : https://nodejs.org (version « LTS » si elle est en 24, sinon « Current »).
  Vérifier dans un terminal : `node --version` doit afficher `v24…` ou plus.

## 2. Récupérer le projet et l'installer (une seule fois)

Dans un terminal (PowerShell sous Windows, Terminal sous macOS) :

```bash
git clone https://github.com/abou-arch/POS_Uvillage.git
cd POS_Uvillage
git checkout Abou

npm install --prefix server
npm install --prefix pos-caisse
npm install --prefix back-office

npm run build:tunnel --prefix pos-caisse
npm run build:tunnel --prefix back-office
```

Les deux dernières commandes construisent la caisse et le back-office ; le serveur les sert ensuite lui-même.

## 3. Lancer la démo

```bash
npm run demo:apps --prefix server
```

Au premier lancement, la base de démonstration est créée (`server/data/pos.db`, 10 à 20 secondes). Le terminal
affiche ensuite les adresses ; laisser ce terminal ouvert tant qu'on utilise la démo (`Ctrl + C` pour arrêter).

| | Adresse |
|---|---|
| Caisse | http://localhost:4100/caisse/ |
| Back-office | http://localhost:4100/admin/ |

### Comptes de démonstration

| Identifiant | Mot de passe | Rôle | PIN responsable |
|---|---|---|---|
| `caissier` | `caissier` | caissier (caisse seulement) | — |
| `responsable` | `responsable` | responsable | `246810` |
| `admin` | `admin` | administrateur | `135790` |

Le **PIN** sert à la caisse quand un responsable doit autoriser une action (annulation, remise au-delà de la limite…).

**Ces comptes sont publics** (ils sont écrits ici) : cette base ne doit servir qu'en local, jamais être mise en ligne
telle quelle (voir § 6).

## 4. Petit parcours

1. **Caisse** : se connecter en `caissier`, choisir « Caisse 1 », ouvrir la session avec un fond de caisse,
   ajouter des articles (recherche ou code-barres), encaisser, imprimer / voir le ticket.
2. **Back-office** : se connecter en `admin` : tableau de bord, ventes du jour, articles et stock, clients, rapports.
3. Revenir à la caisse et **clôturer la session** : le back-office affiche la session et l'écart de caisse.

## 5. Mettre à jour, repartir de zéro

- **Nouvelle version** : arrêter la démo, puis
  ```bash
  git pull
  npm install --prefix server && npm install --prefix pos-caisse && npm install --prefix back-office
  npm run build:tunnel --prefix pos-caisse && npm run build:tunnel --prefix back-office
  ```
- **Base de démonstration neuve** : arrêter la démo, supprimer `server/data/pos.db` (et les fichiers
  `pos.db-shm`, `pos.db-wal` à côté), relancer `npm run demo:apps --prefix server`.

## 6. Montrer la démo à distance (provisoire)

En attendant l'hébergement Hostinger du client, la démo peut être ouverte sur Internet par un tunnel Cloudflare
(adresse `https://….trycloudflare.com`, nouvelle à chaque lancement). **Jamais avec les comptes ci-dessus** :

```bash
npm run demo:en-ligne --prefix server      # base data/demo.db, mots de passe et PIN tirés au hasard
                                           # → écrits dans server/data/demo-comptes.txt (à transmettre en privé)
npm run demo:en-ligne --prefix server -- --depuis data/pos.db data/demo-reel.db
                                           # ou COPIE de la vraie base (articles Falcon), même protection,
                                           # comptes dans server/data/demo-reel-comptes.txt
```

Puis dans `server/.env.tunnel` : `DB_PATH=` (la base créée), `SERVE_APPS=1` et `BREAKLINE_URL=` (vide : une copie
ne doit pas envoyer de stock à BreakLine), et lancer dans deux terminaux :

```bash
npm run start:tunnel --prefix server
cloudflared tunnel --protocol http2 --url http://localhost:4100
```

`cloudflared` s'installe sous Windows avec `winget install Cloudflare.cloudflared`. Le PC doit rester allumé.
Détails : [server/README.md](server/README.md), « Hébergement provisoire ».

## En cas de problème

- **`EADDRINUSE` / port 4100 déjà pris** : un autre serveur tourne déjà (autre terminal). L'arrêter, ou lancer sur
  un autre port : créer `server/.env` contenant `PORT=4200`, puis ouvrir http://localhost:4200/caisse/.
- **« Base vide : lancez avec --demo… »** : utiliser `npm run demo:apps`, pas `npm start`.
- **Page blanche ou « non servi : …/index.html absent »** : les commandes `build:tunnel` du § 2 n'ont pas été lancées.
- **Erreur sur `node:sqlite` ou `--env-file-if-exists`** : Node est trop ancien, installer Node 24.
- **La caisse affiche une ancienne version** : recharger la page deux fois (elle se met à jour en arrière-plan).

## Autre démo, sans rien installer

La caisse seule, avec de fausses données, tourne dans le navigateur : https://abou-arch.github.io/POS_Uvillage/
(pas de back-office, rien n'est enregistré sur un serveur).
