# Tester le POS et BreakLine sur deux PC

- **PC de la supérette** : le POS (serveur, caisse, back-office).
- **PC d'Esaie** : BreakLine (Django + site Next.js), rendu public par un tunnel `trycloudflare`.

Le POS appelle BreakLine par le tunnel. BreakLine n'appelle jamais le POS : rien à ouvrir sur le PC de la supérette.

```
PC supérette                         Internet                     PC d'Esaie
POS (http://localhost:4100)  ──►  https://xxxx.trycloudflare.com  ──►  Next.js :3000  ──►  Django :8000
clients (téléphone)          ──►          (même adresse)          ──►  /api et /ws passent par Next
```

## 1. PC d'Esaie : BreakLine

### Mettre à jour

```powershell
git checkout Abou
git pull
cd backend
.venv\Scripts\python manage.py migrate
cd ..\frontend
npm install
```

### Lancer le tunnel en premier

Le tunnel donne l'adresse publique, qui sert dans les réglages.

```powershell
cloudflared tunnel --url http://localhost:3000
```

Notez l'adresse affichée, par exemple `https://abc-def.trycloudflare.com`. Elle change à chaque relance du tunnel.

### Remplir `backend/.env`

Réglages de test, avec l'adresse du tunnel :

```
DEBUG=True
ALLOWED_HOSTS=localhost,127.0.0.1,.trycloudflare.com
CSRF_TRUSTED_ORIGINS=https://abc-def.trycloudflare.com
EXTRA_ALLOWED_ORIGINS=https://abc-def.trycloudflare.com
PUBLIC_BASE_URL=https://abc-def.trycloudflare.com
FRONTEND_URL=https://abc-def.trycloudflare.com
NUM_PROXIES=1
SMS_BACKEND=console
```

Sans `EXTRA_ALLOWED_ORIGINS`, le site s'affiche mais le temps réel (WebSocket) est refusé. Redis est facultatif pour un test : sans lui, un seul processus Django suffit.

### Démarrer Django et le site

Dans deux terminaux :

```powershell
cd backend
.venv\Scripts\daphne -b 127.0.0.1 -p 8000 config.asgi:application
```

```powershell
cd frontend
npm run dev
```

### Créer la clé de la caisse (une fois)

```powershell
cd backend
.venv\Scripts\python manage.py create_pos_key "Caisse supérette"
```

La clé ne s'affiche qu'une fois : envoyez-la par un canal privé, jamais dans un groupe ni sur GitHub.

### Préparer les comptes de test

- **Administrateur :** `python manage.py createsuperuser`.
- **Dans le site, menu Livraisons :**
  - un ou deux livreurs (bouton « Ajouter un livreur ») ;
  - les bâtiments ;
  - les frais et le seuil de livraison gratuite.
- **Un client :** inscription normale sur le site, avec son numéro de téléphone.

## 2. PC de la supérette : le POS

### Mettre à jour

```powershell
git checkout Abou
git pull
cd server
npm install
```

### Remplir `server/.env`

Ajoutez ces lignes (sans toucher au reste) :

```
BREAKLINE_URL=https://abc-def.trycloudflare.com
BREAKLINE_API_KEY=blpos_…            (la clé donnée par Esaie)
BREAKLINE_STORE_ID=st_2              (le magasin de la supérette)
BREAKLINE_MODE=mirror
```

`BREAKLINE_MODE=mirror` est l'échange B2B (contrat 0.12) : le POS envoie le stock réel, les prix, les articles au kg et les clients avec réduction. BreakLine garde sa vitrine (noms, photos, catégories en ligne, promotions).

### Démarrer, puis contrôler

```powershell
npm start
```

Le journal doit afficher « Connexion BreakLine : … le POS est la référence ». Au premier envoi, tout le catalogue part en lots de 200, soit environ 2 800 articles en une à deux minutes. Ensuite :

```powershell
npm run breakline:check
```

Ce contrôle liste les écarts entre les deux bases : articles non reliés, stock ou prix différents.

Un article absent de BreakLine (supprimé là-bas, base BreakLine remise à zéro, refusé) : `npm run breakline:resend`, puis le serveur POS renvoie tout le catalogue dans les 15 s, sans doublon.

À chaque relance du tunnel, mettez la nouvelle adresse dans `BREAKLINE_URL` et dans le `.env` d'Esaie, puis redémarrez les deux.

## 3. Scénarios à dérouler

### A. Concordance des données

1. Au back-office du POS, changez le prix d'un article et faites une entrée de stock.
   → Sur le site, le prix et le stock changent dans les 15 secondes, sans recharger.
2. Créez au POS un client avec une réduction de 10 % et le téléphone du client de test.
   → Sur le site, le panier de ce client affiche « Votre remise de 10 % ».
3. Désactivez un article au POS.
   → Il disparaît du catalogue en ligne.
4. Mettez un article au kg (tomates) en vente.
   → Sur le site, il affiche « / kg » et reste commandable.

5. Dans BreakLine, ouvrez la fiche d'un article relié.
   → Le prix et le stock sont grisés (ils se changent au POS) ; nom, photo, catégorie, promotion restent modifiables.
6. Réactivez au POS l'article désactivé à l'étape 3.
   → Il revient en vitrine tout seul.

### B. Retrait au comptoir

1. Le client commande en mode « Retrait ».
   → Sa page de commande montre « Commande reçue » (étape en cours).
2. Dans l'espace vendeur, le vendeur clique sur « Commencer la préparation », puis sur « Commande prête ».
   → Le client voit chaque étape changer en direct, et reçoit « Passez au comptoir et présentez votre code ».
3. À la caisse, tapez le code à 6 caractères du client, puis encaissez.
   → La commande passe à « Retirée » sur le site. Le stock du POS baisse, puis celui du site.

### C. Livraison en chambre

1. Le client commande en mode « Livraison » (bâtiment, chambre).
   → Frais affichés, ou livraison gratuite au-dessus du seuil.
2. Le livreur ouvre l'espace Livraisons : rien n'apparaît tant que la commande n'est pas prête.
3. Le vendeur clique sur « Commencer la préparation », puis sur « Commande prête ».
   → La livraison apparaît chez les livreurs. Seuls le prénom du client et sa chambre sont visibles, sans téléphone.
4. Un livreur clique sur « Je la prends ».
   → Il voit le téléphone du client et la consigne « Passez au comptoir et donnez le code … ».
5. À la caisse, tapez le code de la commande.
   → La consigne indique le bâtiment, le livreur et les frais inclus dans les frais supplémentaires du ticket. Choisissez le livreur comme client, encaissez « à crédit » sur son compte.
   → Sur le site, la livraison passe « En route » toute seule ; le client voit le livreur sur la carte.
6. Chez le client, le livreur saisit le code de remise à 4 chiffres affiché sur la page du client.
   → La commande passe à « Livrée ».
7. Testez un code faux 5 fois.
   → La livraison est bloquée 15 minutes.
8. Au retour du livreur, enregistrez son paiement de compte client à la caisse.

### D. Promotions, suggestions, statistiques

1. Dans la fiche d'un article (site, admin), mettez un prix promo et une date de fin.
   → Badge « −x % » et section « Promotions » en haut du catalogue.
2. Après deux ou trois commandes du même client, la section « Pour vous » propose ses articles habituels.
3. Ouvrez Statistiques dans l'espace vendeur : les chiffres bougent à chaque commande.

### E. Pannes

1. Arrêtez le tunnel une minute.
   → Le site affiche le bandeau « Connexion au service perdue ». La caisse continue de vendre et garde ses envois en file. Au retour, tout repart seul.
2. Sur le PC d'Esaie, lancez `python manage.py maintenance on`.
   → Le site affiche « Petite pause technique ». Arrêtez avec `maintenance off`.
3. Actualisez le site (F5) plusieurs fois, puis ouvrez deux onglets.
   → On reste connecté.
4. Activez le mode sombre (lune dans la barre du haut) et refaites un scénario.

## Ce qui reste à valider ensemble

- Le contrat 0.12 (`pos-caisse/docs/API_CONTRACT.md` et `docs/CONCORDANCE_POS.md` côté BreakLine).
- La TVA sur les frais de livraison.
- Le choix automatique du compte du livreur à la caisse : aujourd'hui, la caisse affiche seulement la consigne.
