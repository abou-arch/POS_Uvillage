# Serveur du POS

API de la caisse (contrat [`pos-caisse/docs/API_CONTRACT.md`](../pos-caisse/docs/API_CONTRACT.md), §2 à §11, avec les ajouts 0.8 proposés : reste dû des clients, règlement à la caisse, annulation autorisée par un responsable) et du back-office (§12, proposé). Node 24, Express, base SQLite intégrée à Node (`node:sqlite`) : un seul fichier, aucune dépendance de plus.

## Démarrer

```bash
npm install
npm run demo        # base remplie avec les données de démonstration, API sur http://127.0.0.1:4100/api
```

Comptes de démonstration : `admin` / `admin`, `responsable` / `responsable`, `caissier` / `caissier` (PIN des responsables : `135790` et `246810`).

Puis, dans deux autres terminaux :

```bash
npm --prefix ../back-office run dev          # back-office sur http://localhost:5180
npm --prefix ../pos-caisse run dev:serveur   # caisse branchée sur ce serveur, http://localhost:5173
```

Démo en une seule adresse (caisse et back-office servis par le serveur) : [DEMO.md](../DEMO.md), `npm run demo:apps`.

Autres commandes : `npm start` (base existante), `npm run dev` (relance à chaque modification), `npm run seed -- --demo` (crée la base et s'arrête), `npm test` (135 tests : connexion, catalogue, ventes, annulations, retours, règlements, sessions, back-office, inventaire à la douchette, rapports, BreakLine, concordance POS ↔ BreakLine), `npm run breakline:check` (concordance avec BreakLine, voir plus bas).

Le port 4000 reste à la fausse API et à la passerelle BreakLine de la caisse : le serveur prend le 4100.

## Installation réelle

Base vide, un administrateur créé au premier lancement :

```bash
cp .env.example .env    # ADMIN_USERNAME, ADMIN_PASSWORD (8 caractères au moins), CORS_ORIGINS…
npm start
```

L'administrateur crée ensuite dans le back-office les magasins, caisses, utilisateurs, catégories et articles. `.env` et `data/` (la base) ne sont jamais commités.

### Hébergement provisoire (tunnel Cloudflare) puis Hostinger

Le serveur peut servir lui-même la caisse (`/caisse/`) et le back-office (`/admin/`) : une seule adresse pour tout,
API relative (`/api`), pas de CORS. L'adresse peut donc changer sans reconstruire les applications.

```bash
npm --prefix ../pos-caisse run build:tunnel    # VITE_API_URL=/api, servie sous /caisse/
npm --prefix ../back-office run build:tunnel   # VITE_API_URL=/api, servi sous /admin/
npm run start:apps                             # ou SERVE_APPS=1 dans .env ; / renvoie vers /caisse/
cloudflared tunnel --url http://localhost:4100 # adresse https://….trycloudflare.com, nouvelle à chaque lancement
```

Le tunnel rapide `trycloudflare.com` est provisoire : sans compte, sans garantie, adresse changeante, et le PC doit
rester allumé. **Il rend le serveur public** : aucun compte ne doit garder un mot de passe de démonstration.
Pour le VPS Hostinger (production) : **[docs/DEPLOIEMENT_VPS.md](docs/DEPLOIEMENT_VPS.md)** (Node 24, systemd, Caddy
et HTTPS, sauvegardes quotidiennes `npm run backup`, restauration, mise à jour). Le tunnel reste le serveur de test.

### Reprise des données de Falcon POS

Une fois le magasin créé, les exports Excel de Falcon (liste des articles « tableExport », liste des fournisseurs) se reprennent en une commande :

```bash
npm run import:falcon -- tableExport.xlsx "Liste des fournisseurs.xlsx" --dry-run   # rapport seulement
npm run import:falcon -- tableExport.xlsx "Liste des fournisseurs.xlsx"             # import (--update : Falcon remplace les articles de même code)
```

Règles (`src/importFalcon.js`) : nom et nom arabe séparés (« Pain normal (خبز عادي) »), TVA 0 %, un code en double dans Falcon devient `IT0681-2`, un article à 0 DH est repris inactif, un stock au-delà de 9 999 n'est pas repris (mis à 0, à compter à l'inventaire). Falcon n'exporte pas les codes-barres : ils se donnent pendant l'inventaire (Back-office → Inventaires, champ de scan : un code inconnu s'associe à l'article qu'on a en main, puis chaque scan compte une pièce). Le reste dû à chaque fournisseur devient une facture d'ouverture. Relancer la commande n'ajoute rien de ce qui est déjà en base.

## Connexion à BreakLine (site de précommande)

Facultative : sans `BREAKLINE_URL`, le POS fonctionne seul. Le POS et BreakLine gardent chacun leur base ; ils se
reconnaissent par le **code-barres** (EAN ou QR code, mêmes règles des deux côtés : `pos-caisse/src/lib/barcode.js`) et
par la **référence POS** (`pos_ref` = identifiant de l'article dans le POS).

**Mise en place**

1. Côté BreakLine : `python manage.py create_pos_key "Caisse" --ip <IP de ce serveur>`. La clé `blpos_…` n'est
   affichée qu'une fois ; elle se révoque dans l'admin BreakLine (« clés d'API de la caisse »).
2. Dans `server/.env` : `BREAKLINE_URL`, `BREAKLINE_API_KEY`, `BREAKLINE_STORE_ID` (magasin dont le stock suit BreakLine).
   Au démarrage, le journal indique « (clé d'API) ». L'ancienne connexion par compte gérant (`BREAKLINE_EMAIL` /
   `BREAKLINE_PASSWORD`) ne sert que sans clé.
3. Articles déjà en base (reprise Falcon) : envoi unique, hors ligne par défaut (non proposés en précommande) :

```bash
npm run breakline:export -- --dry-run   # compte, et liste les noms déjà présents dans BreakLine (risque de doublon)
npm run breakline:export                # met en file ; le serveur en marche les envoie par lots de 50
npm run breakline:export -- --online    # … et les propose en précommande
```

**Ce qui se passe**

- Article créé au POS (caisse ou back-office), à la pièce : mis en file dans la même transaction, envoyé à BreakLine,
  puis « relié » (`source = linked`). Hors ligne, il attend ; rien n'est perdu ni compté deux fois.
- Même produit des deux côtés (même code-barres) : BreakLine relie l'article existant au lieu d'en créer un ; l'ancien
  double dans le POS est désactivé.
- Ventes, retours et réceptions des articles reliés partent en mouvements de stock idempotents. Pour un article relié,
  **le stock de BreakLine fait foi** : faire un inventaire après l'export.
- Nom, prix, catégorie et photo d'un article relié se modifient dans BreakLine (`409 BREAKLINE_MANAGED` au back-office).
- Articles au poids : jamais envoyés (BreakLine compte en pièces).
- Vente hors stock : le stock de BreakLine ne descend jamais sous 0. BreakLine applique le mouvement avec un plancher à
  0, répond `applied` et renvoie `stock_quantity` et `shortfall` ([docs/NOTE_BREAKLINE_ESAIE.md](../docs/NOTE_BREAKLINE_ESAIE.md)). Un
  mouvement refusé est abandonné : la ligne « à régulariser » du back-office garde la trace du manque.
- Code scanné inconnu à la caisse : `GET /api/products/lookup` (fiche proposée par BreakLine / Open Food Facts, 6 s au
  plus, aucune erreur si BreakLine ne répond pas) et `PUT /api/products/:id/barcode` pour l'associer à un article sans code.
- Back-office, Réglages : encadré « Connexion BreakLine » (en attente, refusés avec la raison, « Réessayer »).
- Catalogue relu toutes les 15 s (`BREAKLINE_SYNC_SECONDS`) ; la caisse se rafraîchit toutes les 10 s : un prix ou un
  stock changé sur BreakLine est à la caisse en 25 s au plus.

**Contrôler que le POS et BreakLine concordent** (lecture seule des deux côtés, rien n'est modifié) :

```bash
npm run breakline:check                # base du POS + catalogue BreakLine (BREAKLINE_URL, BREAKLINE_API_KEY)
npm run breakline:check -- --offline   # base du POS seule
```

Le rapport (`data/reports/sync-check-<date>.md`, et un `.csv` des articles à examiner, ouvrable dans Excel) liste :
catégories en double ou d'un seul côté, quasi-doublons d'orthographe, articles reliés ou non, même code-barres pas
encore relié, même nom sans code-barres (doublon probable), prix et catégories différents, stock des articles reliés
(POS = BreakLine + envois en attente), files d'envoi abandonnées, clients avec remise inconnue de BreakLine. Code de
sortie 2 s'il y a un constat critique (utilisable avant une mise en ligne).

**Retrait d'une précommande (client qui paie à la caisse)**

Le stock d'une précommande est réservé chez BreakLine dès la commande. Le caissier tape (ou scanne) le code du client
(« K7M2QX ») dans le champ de scan : la commande entre au panier au prix payé par le client, il encaisse (F4).

- `GET /api/breakline/orders/:code?store_id=` : la commande prête à encaisser (refus clairs : introuvable, déjà
  encaissée, déjà terminée, articles pas encore reçus, BreakLine injoignable).
- La vente porte `breakline_order` : la part couverte par la commande n'est **pas** décomptée une seconde fois ; un
  article pris en plus l'est, normalement. Puis `POST /api/pos/orders/<code>/collect/` (file `breakline_order_outbox`,
  rejouée après une coupure) : BreakLine termine la commande et remet en vente ce que le client n'a pas pris.
- Annulation ou retour d'une telle vente : le stock remonte comme pour toute vente (les comptes restent justes).

**Limite connue** : un code-barres donné au POS à un article déjà relié reste au POS : BreakLine n'a pas encore de route
pour modifier le code d'un article existant. La réponse le signale (`breakline_note`) ; ajouter aussi le code dans BreakLine.

## Valeurs provisoires (à remplacer par celles du client)

Les données de démonstration viennent des captures de Falcon POS (le POS actuel du client) : articles, prix, stocks, catégories. Sont **à confirmer** :

- taux de TVA (20, 14, 10, 7, 0 %) : réglables dans le back-office (Réglages) ;
- adresse et ICE de chaque magasin, imprimés sur le ticket : fictifs ;
- format des étiquettes de la balance (préfixes 21 poids et 23 prix) : réglable par magasin ;
- prix d'achat : 70 % du prix de vente, pour illustrer la marge.

## Sécurité (voir `pos-caisse/docs/SECURITE.md`)

- Mots de passe en scrypt ; PIN des responsables en PBKDF2-SHA256, 600 000 itérations, jamais en clair.
- Tokens aléatoires gardés en empreinte SHA-256, valables 7 jours (`TOKEN_TTL_HOURS`), révoqués à la déconnexion, au changement de mot de passe et à la désactivation du compte.
- 5 connexions ratées de suite bloquent le compte 15 minutes, avec le même message qu'un mauvais mot de passe.
- Chaque route vérifie que le magasin visé est un de ceux de l'utilisateur (`403`). Le back-office est fermé aux caissiers.
- Droits configurables (`src/permissions.js`, contrat 0.18 proposé) : rôles système Administrateur, Responsable et
  Caissier créés au démarrage avec les règles d'origine, exceptions par personne et par magasin, routes
  `/api/admin/permissions/catalog`, `/api/admin/roles`, `/api/admin/users/{id}/permissions` (administrateur seulement).
- Recherche de clients : 2 caractères au moins, 20 résultats au plus.
- Une vente dont un prix diffère du catalogue est acceptée (prix changé pendant une coupure) mais signalée au back-office.
- Écoute sur 127.0.0.1 par défaut ; en production, derrière un proxy https et avec `CORS_ORIGINS`.

## Structure

```
src/index.js          démarrage : base, données de départ, écoute
src/app.js            connexion, contrôle du token, erreurs au format du contrat
src/routes/pos.js     routes de la caisse (§2 à §11)
src/routes/admin.js   routes du back-office (§12)
src/reports.js        rapports : ventes, retours, TVA par taux, articles, caissiers, marge
src/core.js           magasins d'un utilisateur, mouvements de stock, reste dû d'un client
src/permissions.js    catalogue des permissions, rôles système, can() / requirePermission(), trace
src/routes/permissions.js  administration des rôles et des exceptions (administrateur)
src/breakline.js      connexion BreakLine : files d'envoi (articles, mouvements), lecture du catalogue, recherche d'un code
src/breaklineExport.js  envoi unique du catalogue (npm run breakline:export)
src/db.js             schéma SQLite (montants en centimes, stocks en millièmes)
src/security.js       mots de passe, tokens, PIN
src/seed.js           données de démonstration et premier administrateur
test/                 tests (node --test, base en mémoire)
```

Les calculs HT / TVA / TTC et des montants remboursés sont ceux de la caisse (`pos-caisse/src/lib/totals.js`), importés tels quels : la caisse et le serveur arrondissent pareil.
