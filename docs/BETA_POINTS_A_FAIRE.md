# Beta « Supérette 2.0 » : points à faire

8 décembre 2026. Ce qui reste à faire pour lancer et suivre la beta, hors code.

## 1. Vente hors stock : activée pendant la beta, désactivée après l'inventaire

Beaucoup d'articles repris de Falcon n'ont pas encore de stock juste. Sans l'option, la caisse refuserait de les vendre.

**Pendant la beta (option activée)**

- Back-office → **Réglages** → « Vente d'un article hors stock » → **Autoriser** (administrateur ou responsable du
  magasin). Les caisses prennent le changement en 30 s au plus.
- Chaque article vendu au-delà du stock apparaît dans **Stock** → « Ventes hors stock à régulariser » (aussi signalé sur
  le tableau de bord). Recompter l'article (Stock → Recompter un article), puis cliquer **Régularisée**.
- Côté BreakLine, le stock ne descend jamais sous 0 (voir [NOTE_BREAKLINE_ESAIE.md](NOTE_BREAKLINE_ESAIE.md)).

**Après l'inventaire**

- [ ] Inventaire complet fait (Back-office → Inventaires).
- [ ] Liste « Ventes hors stock à régulariser » vide.
- [ ] Réglages → « Vente d'un article hors stock » → **Refuser**. La caisse affiche alors « Stock insuffisant :
      2 restants » au lieu de vendre.

## 2. Avant l'ouverture

Guide complet : [server/docs/DEPLOIEMENT_VPS.md](../server/docs/DEPLOIEMENT_VPS.md).

**Nom de domaine**

- [ ] Choisir et acheter le domaine (ex. `pos.exemple.ma`).
- [ ] Enregistrement DNS **A** vers l'IP du VPS (nécessaire pour le certificat HTTPS).

**BreakLine**

- [ ] Adresse définitive de BreakLine (plus l'adresse ngrok) → `BREAKLINE_URL` dans `server/.env` du VPS.
- [ ] Clé d'API de caisse créée par Esaie pour l'IP du VPS → `BREAKLINE_API_KEY`.
- [x] Stock à 0 (note ci-dessus) : BreakLine applique déjà les mouvements avec un plancher à 0 et répond `applied` ;
  il renvoie aussi `stock_quantity` et `shortfall` (branche `Abou` de BreakLine, 8 décembre). Son stock est déjà net
  des précommandes réservées.
- [ ] Après le démarrage : Back-office → Réglages → Connexion BreakLine indique « connecté ».

**Sauvegardes hors du VPS**

Le VPS sauvegarde la base chaque nuit et garde 14 jours, mais une copie sur le VPS ne protège pas d'une perte du VPS.

- [ ] Choisir qui récupère les copies et où (PC du magasin, disque externe, stockage en ligne).
- [ ] Récupérer au moins une fois par semaine, par exemple depuis le PC du magasin :
      `scp pos@<IP_DU_VPS>:/opt/pos/POS_Uvillage/server/data/backups/pos-*.db D:\Sauvegardes\POS\`
- [ ] Essayer une restauration une fois avant l'ouverture (guide, § 7).

**Node à jour (heure du Maroc)**

Le Maroc est revenu à GMT le 20 septembre 2026. Node 24.13 croit encore le Maroc à UTC+1 : les rapports couperaient
les jours à 23 h.

- [ ] Sur le VPS et sur le PC de développement, installer la dernière version de Node 24.
- [ ] Vérifier : `node -e "console.log(new Intl.DateTimeFormat('fr-FR',{timeZone:'Africa/Casablanca',timeStyle:'short',timeZoneName:'longOffset'}).format(new Date()))"`
      doit afficher **GMT**, pas GMT+01:00. Le serveur l'affiche aussi à chaque démarrage.

**Postes de caisse**

- [ ] Chrome (ou Edge) à jour sur chaque poste : la caisse prend l'heure du navigateur pour les tickets.
- [ ] Mises à jour automatiques du navigateur laissées actives.

## 3. Balance : pas d'étiquettes pour l'instant

Le magasin a une **balance simple, sans étiquettes**. À la caisse, les fruits et légumes passent par la **fenêtre de
pesée** :

1. toucher l'article dans l'onglet « Au poids », ou taper son code ;
2. lire le poids sur la balance et le taper sur le pavé (`1,250`, la virgule ou le point marchent) ;
3. « Ajouter au panier ». Un poids de 0 ou de plus de 50 kg est refusé.

Les articles concernés doivent être **au kg** : Back-office → Articles → sélectionner → « Passer en vente au kg ».

**Si une balance à étiquettes arrive**, la caisse sait déjà lire ses codes-barres. Il faudra seulement régler son format
(Back-office → Magasins et caisses → Balance → Règles). Pour cela, fournir :

- [ ] la marque et le modèle de la balance, et sa notice si possible ;
- [ ] une photo nette de 3 étiquettes, avec le poids (ou le prix) et l'article de chacune ;
- [ ] si la notice l'indique : le préfixe (souvent 20 à 29), le nombre de chiffres du code article, et si le code
      contient le **poids** (en kg, combien de décimales) ou le **prix** (en DH, combien de décimales).

Les codes de balance ne marchent que pour des articles au kg, chacun avec son code article de balance.
