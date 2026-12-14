# Contrat d'API — Caisse (POS) ↔ Application web

Version 0.11 approuvée le 8 décembre 2026 par le responsable du projet (beta « Supérette 2.0 »), à présenter à l’équipe.
Versions 0.7, 0.8, 0.9 et 0.10 proposées (caisse et back-office) : 0.11 s’appuie sur elles.

Changements par version :

- **0.37 (proposé le 14 décembre 2026)** : article non compté (pain) « épuisé » pour l'instant. Ajouts seulement.
  - §3 : `PUT /api/products/{id}/sold-out` corps `{ "store_id": "st_1", "sold_out": true }`, tout utilisateur connecté
    du magasin (sans PIN). `true` : épuisé jusqu'à maintenant + la durée du magasin (un nouvel appel prolonge d'une
    durée complète) ; `false` : de retour tout de suite. Article à stock suivi : `422 STOCK_TRACKED` ; `sold_out` non
    booléen : `400 INVALID_DATA` ; article inconnu ou désactivé : `404`. Réponse : l'article, comme dans
    `GET /api/products`. En ligne seulement.
  - `sold_out_until` dans chaque article de `GET /api/products` : heure de retour dans ce magasin si elle est encore à
    venir, sinon `null`. L'article revient tout seul à cette heure, sans autre appel. La caisse grise la tuile et
    montre le temps restant ; la vente au comptoir reste possible.
  - `sold_out_minutes` (5 à 240, défaut 20) dans `GET /api/stores/{id}/settings` et dans chaque magasin du back-office ;
    §12 : `PUT /api/admin/stores/{id}/sold-out` corps `{ "minutes": 30 }`, permission `backoffice.settings`, valeur
    hors limites : `400 INVALID_DATA`.
  - Miroir BreakLine : `sold_out_until` (ISO ou `null`) dans chaque article envoyé ; BreakLine refuse la commande de
    l'article jusqu'à cette heure (« Bientôt de retour »).
- **0.36 (proposé le 13 décembre 2026)** : fonctionnalités allumées ou éteintes par magasin. Ajouts seulement.
  - `features` dans `GET /api/stores/{id}/settings` et dans chaque magasin du back-office :
    `{ "breakline", "credit", "qr", "charges", "reception", "loss", "count" }`, booléens ; absente ou illisible = allumée.
    Éteinte, la caisse cache le bouton correspondant (commandes BreakLine, crédit et règlement, paiement QR, frais
    rapides, arrivage, perte, recomptage et comptage tournant). Les permissions restent vérifiées comme avant.
  - §12 : `PUT /api/admin/stores/{id}/features` corps `{ "credit": false }` (une ou plusieurs clés), permission
    `backoffice.settings` ; clé inconnue ou valeur non booléenne : `400 INVALID_DATA`. Réponse : le magasin.
- **0.35 (proposé le 13 décembre 2026)** : §12, `images` dans `GET /api/admin/dashboard` (`{ "p_4": "https://…/photos/p_4-….jpg" }`) :
  photos des meilleurs articles et du stock bas, montrées en vignette au tableau de bord. Ajout seulement.
- **0.34 (proposé le 12 décembre 2026)** : épingles par défaut choisies par magasin. Ajouts seulement.
  - §3 : tant qu'un caissier n'a rien choisi pour une liste, `GET` et `PUT /api/pins` donnent celle du compte modèle du
    magasin (un administrateur ou responsable) ; `defaults: { "product_ids": true, "category_ids": false }` dit
    lesquelles en viennent. La caisse ne renvoie pas une liste reprise du modèle (champ absent au `PUT`) : elle suit le
    modèle jusqu'à ce que le caissier la change. Sans compte modèle, ou modèle sans choix : `null`, comme avant.
  - §12 : `PUT /api/admin/stores/{id}/pins-model` corps `{ "user_id": "u_2" }` (`null` : aucun), permission
    `backoffice.settings` ; compte inconnu, désactivé ou caissier : `400 INVALID_DATA`. Réponse : le magasin, comme
    dans `GET /api/admin/stores`, qui porte maintenant `pins_model: { "user_id", "name" }` ou `null`.
- **0.33 (proposé le 12 décembre 2026)** : catégories épinglées par chaque caissier. Ajouts seulement.
  - §3 : `category_ids` (12 au plus, ou `null` : rien choisi) dans `GET` et `PUT /api/pins`, à côté de `product_ids`.
    Au `PUT`, chaque liste est facultative : absente, celle enregistrée reste ; `null` revient à « rien choisi ».
    La caisse montre les catégories épinglées en tête de sa rangée de tuiles, dans l'ordre choisi.
- **0.32 (proposé le 12 décembre 2026)** : épingles personnelles de chaque caissier. Ajouts seulement.
  - §3 : `GET /api/pins?store_id=st_1` → `{ store_id, product_ids, updated_at }` : articles épinglés par le compte
    connecté, dans son ordre ; `product_ids` `null` tant qu'il n'a rien choisi (la caisse montre alors les épingles du
    magasin, 0.23). `PUT /api/pins` `{ store_id, product_ids }` les remplace (24 au plus). Aucun droit particulier.
- **0.30 (proposé le 12 décembre 2026)** : liste des commandes BreakLine à retirer. Ajouts seulement.
  - §3 : `GET /api/breakline/orders?store_id=st_1` (droit `breakline.pickup`) → `{ at, orders: [{ code, status,
    customer, phone, slot: { date, start, end } | null, fulfillment, total, items }] }` : commandes en attente,
    confirmées ou prêtes, par créneau, 200 au plus ; `total` en centimes (ou `null`), `items` nombre de pièces.
    Relue par le serveur à chaque synchro ; sans celles déjà encaissées par le POS. Magasin non relié : `{ at: null,
    orders: [] }`. La caisse l'affiche derrière son bouton « Commandes » ; toucher une commande la lit par
    `GET /api/breakline/orders/:code`, comme un code tapé ou scanné.
  - Échange B2B (0.12) : le serveur la lit sur `GET /api/pos/orders/` de BreakLine → `{ orders: [{ code, status,
    customer, phone, slot, fulfillment, total: "15.50", items }] }`.
  - BreakLine affiche au client le code de sa commande en QR code et en code-barres (Code 128) : la douchette le
    lit dans le champ de scan de la caisse, comme un code tapé.
- **0.29 (proposé le 12 décembre 2026)** : photo des catégories envoyée à BreakLine. Ajouts seulement.
  - Échange B2B (0.12) : chaque catégorie de `POST /api/pos/mirror/` porte `image_url` (adresse https de la photo,
    ou `null`) ; un changement de photo renvoie la liste des catégories. BreakLine télécharge la photo comme celle
    d'un article (0.15) et l'affiche en grande tuile ; `null` retire la photo.
- **0.28 (proposé le 12 décembre 2026)** : compteurs du menu du back-office. Ajouts seulement.
  - §12 : `GET /api/admin/counters?store_id` → `{ review, stock_alerts, out_of_stock, receptions_open,
    permission_requests, account_requests }`, nombres de ce qui attend une action, quelle que soit la date
    (`account_requests` : 0 sauf pour l'administrateur). La caisse ne l'appelle pas.
- **0.27 (proposé le 12 décembre 2026)** : photo des catégories (caisse en images). Ajouts seulement.
  - §3 : `image_url` (ou `null`) dans chaque catégorie de `GET /api/categories` : grande tuile de la caisse ; `null` :
    pictogramme deviné du nom. Réglée au back-office : `PUT /api/admin/categories/{id}/photo` (corps = la photo JPEG,
    PNG ou WEBP, 3 Mo au plus, permission `catalog.photo`) et `DELETE` de la même route.
- **0.26 (proposé le 12 décembre 2026)** : arrondi des espèces à la plus petite pièce (½ DH). Ajouts seulement.
  - §3 : `rounding` dans `GET /api/stores/{id}/settings` : `{ "step": 50, "tie": "customer" }`. Réglé par l'administrateur
    (`PUT /api/admin/stores/{id}/rounding`, `step` parmi 0, 10, 50, 100 ; `tie` : `customer` ou `store`).
  - §5 et §10 : `rounding` (facultatif, entier signé, |écart| ≤ 99, seulement avec des espèces) dans une vente et dans un
    retour : la somme des paiements vaut `totals.ttc + rounding`. Le TTC et la TVA ne changent pas.
- **0.25 (proposé le 11 décembre 2026)** : impression automatique du ticket selon un seuil. Ajouts seulement.
  - §3 : `printing` dans `GET /api/stores/{id}/settings` : `{ "mode": "threshold" | "always" | "never", "threshold": 5000,
    "documents": true }`. Réglé par l'administrateur (`PUT /api/admin/stores/{id}/printing`, même corps, champs facultatifs).
- **0.24 (proposé le 11 décembre 2026)** : article à stock non suivi créé à la caisse. Ajouts seulement.
  - §3 : `stock_tracked` (facultatif, vrai par défaut) dans `POST /api/products` ; `false` avec `reception` : `400`.
- **0.23 (proposé le 11 décembre 2026)** : articles épinglés en tête de la grille. Ajouts seulement.
  - §3 : `pinned_at` dans chaque article de `GET /api/products` (épinglé dans le magasin demandé, sinon `null`).
  - §3 : `PUT /api/products/{id}/pin` : épingler ou détacher un article (bouton « Épingler »), permission `catalog.pin`.
- **0.22 (proposé le 11 décembre 2026)** : comptage tournant. Ajouts seulement.
  - §3 : `GET /api/stock-counts/suggestions?store_id=` : 5 articles au plus à recompter, proposés à l'ouverture.
- **0.21 (proposé le 11 décembre 2026)** : donner un droit depuis la caisse. Ajouts seulement.
  - §11 : `grants_directly` dans chaque responsable de `GET /api/stores/{store_id}/approvers` : son PIN donne un droit
    tout de suite (administrateur) ; sinon la demande part à l'administrateur.
  - §11 : `POST /api/permission-requests` : sur la fenêtre du PIN, « Laisser [Prénom] le faire seul à l'avenir ».
  - §12 : `GET /api/admin/permission-requests`, `POST /api/admin/permission-requests/{id}/accept` et `/refuse`
    (administrateur), `warnings.permission_requests` au tableau de bord.
- **0.20 (proposé le 11 décembre 2026)** : perte, casse et périmé à la caisse. Ajouts seulement.
  - §3 : `POST /api/stock-losses` : un article cassé, périmé, abîmé ou volé sort du stock avec son motif (bouton
    « Perte »), permission `stock.loss`. Une quantité inhabituelle demande une confirmation (`409 CONFIRM_NEEDED`).
- **0.19 (proposé le 11 décembre 2026)** : droits visibles à la caisse. Ajouts seulement.
  - §12 : `pos` dans chaque permission de `GET /api/admin/permissions/catalog` : où elle agit à la caisse (même texte que
    la fenêtre « Mes droits » de la caisse) ; `null` si elle ne change rien à la caisse.
  - §4 : `approved_by` (facultatif) dans `POST /api/customer-payments` : responsable qui a autorisé le règlement quand la
    permission `customer.payment` est « avec accord » ou que le montant dépasse sa limite. Un règlement autorisé n'est pas
    mis « à vérifier ».
  - §11 : la caisse demande aussi le PIN d'un responsable pour `sale.out_of_stock` et `customer.credit` au niveau
    `approval` (un seul accord à l'encaissement, `approved_by` de la vente), et pour `customer.payment` ; au niveau
    `deny`, l'action n'est pas proposée. Une limite `max_amount` (retour, annulation, sortie, clôture, crédit, règlement)
    demande le PIN au-delà, comme le serveur le contrôle.
  - §3 : `POST /api/products` : `is_online` est ignoré sans la permission `catalog.online`.
  - §3 : `reception` (facultatif) dans `POST /api/products` : `{ "id": UUID, "quantity": 24 }`, stock de départ rangé en
    rayon. L'article et un arrivage « à rattacher » (comme `POST /api/receptions`) sont enregistrés ensemble, ou rien ;
    réponse avec `stock` et `reception: { id, number }`. Demande la permission `stock.reception` (`403` sinon) ; même
    arrivage renvoyé : `409 DUPLICATE`.
  - §3 : limite `max_quantity` de `stock.reception` : une ligne au-delà est refusée (`403 LIMIT_EXCEEDED`, avec
    `line_index`) ; la caisse le dit avant d'envoyer.
  - §3 : `POST /api/stock-counts` : comptage à l'aveugle d'un article à la caisse (« Recompter »), permission
    `stock.inventory`. Régularise les ventes hors stock ouvertes de l'article.
- **0.18 (proposé le 11 décembre 2026)** : permissions configurables. Ajouts seulement : rien n'est retiré ni
  changé, une caisse ou un back-office plus ancien continue de fonctionner en ignorant les nouveaux champs.
  - §2 : `permissions` dans la réponse de `POST /api/auth/login` (code → `{ level, limits }`), et
    `stores[].permission_overrides` (ce qui change dans ce magasin). Le champ `role` reste, avec les mêmes valeurs.
  - §12 : `permissions` dans `GET /api/admin/me`. Nouvelles routes de l'administrateur : catalogue des permissions,
    permissions des rôles, exceptions par utilisateur (§12, « Rôles et permissions »).
  - §3 : `permissions` dans `GET /api/stores/{store_id}/settings` (celles de l'utilisateur dans ce magasin), relues
    à chaque synchro : un droit donné par l'administrateur arrive à la caisse sans reconnexion.
  - Vente hors stock : permise à tous quand le magasin l'autorise (`allow_out_of_stock`), sinon à l'utilisateur qui a
    `sale.out_of_stock` à `allow` ou `allow_review`. Un arrivage (mouvement `receipt`) qui ramène le stock de l'article à
    zéro ou plus régularise ses ventes hors stock ouvertes, sans action au back-office.
  - §11 : quand l'API envoie les permissions, la caisse s'en sert pour chaque opération du tableau du §11 (`sale.discount`,
    `sale.refund`, `cash.movement`, `cash.close_gap`, `sale.delete_held`, `sale.cancel`) : `allow` ou `allow_review`,
    l'utilisateur fait seul ; `approval` ou `deny`, il faut le PIN d'un responsable (jamais de blocage hors ligne). Client
    spécial : `customer.special`. Pages de gestion de la caisse : `backoffice.reports` (tableau de bord, rapports) et
    `backoffice.sales` (sessions). Sans permissions : les règles par rôle.
  - §12 : le back-office s'ouvre à qui a `backoffice.access` (caissier compris), et chaque page selon sa permission.
  - File « à vérifier » : une opération faite seul avec `allow_review` est enregistrée normalement, puis inscrite dans
    `GET /api/admin/reviews` ; le contrôleur la marque vue (`POST /api/admin/reviews/done`). Tableau de bord :
    `warnings.review`. Permission `backoffice.review` pour la consulter.
  - Prix d'achat : permission `catalog.cost`. Sans elle, `GET /api/admin/products` (liste et fiche) n'envoie ni
    `cost_price` ni `unit_cost`, et un `cost_price` ou `unit_cost` envoyé est ignoré (création à la caisse comprise).
  - Avec les réglages d'origine, chaque rôle fait exactement ce qu'il faisait avant : `admin` tout, `manager` ses
    magasins sans utilisateurs ni réglages, `cashier` la caisse, avec l'accord d'un responsable pour les opérations du §11.
- **0.15 (proposé le 10 décembre 2026)** : la déconnexion du caissier libère la caisse.
  - §9 : champ `released_at` de l'objet session. `POST /api/cash-sessions/{id}/release` : le poste qui tient une
    session ouverte la lâche à la déconnexion, une fois tout envoyé ; elle reste ouverte. `POST
    /api/cash-sessions/{id}/claim` : un poste reprend une session libérée et reçoit les montants attendus jusque-là.
  - §12 : photos des articles. `PUT /api/admin/photos/{code-barres ou code}` (corps = la photo JPEG, PNG ou WEBP, 3 Mo
    au plus ; `?keep=1` garde une photo déjà là) et `DELETE /api/admin/products/{id}/photo`. Le serveur range la photo,
    la sert sous `/photos/` et met son adresse dans `image_url` ; BreakLine la reçoit par le miroir et la télécharge
    (hôtes de `POS_IMAGE_HOSTS`). Une photo importée au POS n'est plus remplacée par celle relue dans BreakLine.
- **0.14 (proposé le 10 décembre 2026)** : arrivage d'un fournisseur en l'absence du responsable du stock.
  - §3 : `POST /api/receptions` et `GET /api/receptions` (tout utilisateur du magasin, caissier compris) : ce qui est rangé
    en rayon entre en stock tout de suite, donc aussi sur BreakLine (miroir).
  - §12 : `GET /api/admin/receptions`, `POST /api/admin/receptions/{id}/close`, `reception_ids` dans
    `POST /api/admin/purchases` (seuls les écarts facture − arrivage bougent le stock), `receptions_open` dans les
    signalements du tableau de bord.
  - §3 : `GET /api/breakline/reservations` : pièces réservées par les précommandes BreakLine. §5 :
    `lines[].sold_reserved` (pièce réservée vendue au comptoir après confirmation du caissier).
  - §12 : `counted` dans `POST /api/admin/out-of-stock/{id}/resolve` (recomptage de l'étagère), régularisation par
    l'inventaire, `GET /api/admin/overdue` (éléments en retard de plus de 48 h), contrôle de concordance de la nuit
    (`GET`/`POST /api/admin/breakline/check`, `breakline_check` et `reserved_sold` au tableau de bord).
  - §5 : `breakline_order.delivery_fee_ttc` (frais de livraison encaissés avec le retrait). Pont BreakLine : le
    retrait envoyé à BreakLine (`collect`) porte `amount`, le montant encaissé pour la commande (articles commandés
    aux prix de la caisse + frais), que BreakLine rapproche de son montant retiré. §12 :
    `GET /api/admin/reports/breakline` (apport de BreakLine : encaissé, part, marge, comparaison avec le comptoir).
- **0.11 (approuvé le 8 décembre 2026)** : préparation de la beta « Supérette 2.0 ».
  - §2 et §3 : vente d'un article hors stock, réglage par magasin `allow_out_of_stock` (désactivé par défaut), dans la
    réponse du login et dans la nouvelle route `GET /api/stores/{store_id}/settings`, relue à chaque synchro.
  - §5 : `lines[].sold_without_stock` : ligne vendue au-delà du stock connu de la caisse. Le serveur ne refuse jamais une
    vente pour une raison de stock ; il garde ces lignes, et celles qui rendent le stock négatif, « à régulariser ».
  - §12 : `PUT /api/admin/stores/{id}/stock-policy` (responsables du magasin), `GET /api/admin/out-of-stock`,
    `POST /api/admin/out-of-stock/{id}/resolve`, et `out_of_stock` dans les signalements du tableau de bord.
  - §12 : passage d'un article à la vente au kg, seul (`PUT /api/admin/products/{id}`) ou par lot
    (`POST /api/admin/products/bulk`, `set.unit = "kg"`), refusé (`422 UNIT_CHANGE_REFUSED`) pour un article déjà vendu
    à la pièce, avec du stock ou relié à BreakLine.
  - §1 : `GET /api/health`, sans connexion, pour la surveillance du serveur (VPS).
  - §12 : `GET /api/admin/reports/products` (ventes par article sur une période, comparées à la période précédente de
    même durée, série par jour d'un article) ; dans `GET /api/admin/reports`, `by_product[].unit` et `by_category` en
    `quantity_unit` / `quantity_kg` (pièces et kg ne sont plus additionnés) au lieu de `quantity`.

- **0.9 (proposition)** : demandes du propriétaire de la supérette.
  - §5 et §9 : nouveau moyen de paiement `qr` (le client scanne le QR code du magasin et paie). Compté à la clôture comme `card` et `mobile` ; une clôture sans comptage `qr` (caisse pas encore à jour) reste acceptée.
  - §4 : client spécial. Champ `discount_percent` (1 à 100, ou `null`) : remise en % sur tous ses tickets. Seul un responsable crée un client avec une remise (`403` pour un caissier). La caisse l'applique en remise globale (`global_discount`), calculée sur les articles après leurs remises de ligne, hors `other_charges` ; elle ne demande pas de PIN.
  - §3 : nouvelle route `POST /api/products` : un article créé à la caisse, caissier compris.
  - §5 : `other_charges` sert aux frais supplémentaires ajoutés au ticket (livraison, sachet…), 1 000 DH au plus côté caisse.
- **0.8 (proposition)** : le serveur de l'équipe (`server/`), son back-office, et trois fonctions de la caisse.
  - §2 : `POST /api/auth/logout` révoque le token.
  - §4 : reste dû (`balance`) de chaque client dans `GET /api/customers` et `POST /api/customers`. Nouvelle route `POST /api/customer-payments` : règlement d'une dette à la caisse.
  - §5 et §11 : un caissier peut annuler une vente avec l'accord d'un responsable (`approved_by` dans `POST /api/sales/{id}/cancel`).
  - §9 : les ventes annulées ne comptent pas dans les montants attendus ; les règlements de dettes y comptent. L'annulation et les règlements passent par la file d'envoi.
  - §3 : `updated_at` des articles à la milliseconde (toujours ISO 8601).
  - Nouveau §12 : routes du back-office (`/api/admin/*`), réservées aux rôles `admin` et `manager`.
  - §8 : propositions pour les points 6 (matricule unique), 7 (clôture depuis le back-office) et 10 (PIN fixé au back-office).
- **0.7** : articles au poids et codes-barres de balance.
  - §1 : quantité entière pour un article à la pièce, 3 décimales au plus pour un article au kg.
  - §3 : champ `unit` de l'article (`unit` ou `kg`). Pour un article au kg, `price_ttc` est le prix d'un kg, `stock` est en kg et `barcode` est son code de base.
  - §3 : nouvelle route `GET /api/stores/{store_id}/barcode-rules` (règles des codes-barres de la balance du magasin).
  - §5 et §10 : `unit` sur chaque ligne de vente et de retour ; quantité entière sur une ligne `unit`.
  - §8 : deux nouveaux points (11 et 12).
- 0.6 : droits du caissier et autorisation d'un responsable.
  - §2 : plafond de remise d'un caissier, par magasin (`cashier_max_discount_percent`, `cashier_max_discount`).
  - Nouveau §11 : opérations qu'un caissier ne fait pas seul. Un responsable les autorise avec son code PIN, vérifié par la caisse même hors ligne grâce à l'empreinte téléchargée par `GET /api/stores/{store_id}/approvers`.
  - §5, §9, §10 : champ `approved_by` (qui a autorisé) dans la vente, le mouvement d'espèces, la clôture et le retour.
  - §8 : le point 5 est tranché. Nouveau point 10 (PIN des responsables).
- 0.5 : retours et remboursements.
  - Nouveau §10 : `POST /api/refunds`, idempotent, envoyé par la même file que les ventes.
  - §5 : chaque ligne de vente a un `id`. Nouvel endpoint `GET /api/sales/by-number/{number}` pour retrouver une vente et ses retours. Une vente qui a des retours ne peut plus être annulée.
  - §7 : règle du montant remboursé, à valider avec le comptable.
  - §9 : les remboursements sont déduits des montants attendus à la clôture. L'attendu et le compté de la carte et du mobile peuvent être négatifs.
  - §8 : deux nouveaux points à trancher (8 et 9).
- 0.4 : sessions de caisse (nouveau §9) : ouverture avec fond de caisse, entrées et sorties d'espèces, clôture avec, pour chaque moyen de paiement, l'attendu, le compté et l'écart, et le détail facultatif du comptage des espèces. Seuil d'écart de clôture par magasin, dans la réponse du login (§2). `session_id` obligatoire dans chaque vente et `session_closed` dans la réponse (§5). Ordre d'envoi des opérations faites hors ligne (§9). Nouveau point à trancher (§8, point 7).
- 0.3 : la TVA des autres charges et de la remise globale est répartie par taux (§7).
- 0.2 : les clients sont identifiés par leur matricule universitaire au lieu de l'ICE (§4).

La caisse (POS) est développée séparément de l'application web (back-office). Ce document fixe ce que la caisse attend de l'API, pour que les deux parties avancent en parallèle. La caisse fonctionne d'abord sur une fausse API (`mock-api/`) qui respecte exactement ce contrat.

## 1. Conventions

| Sujet | Règle |
|---|---|
| Base URL | `/api` |
| Format | JSON, UTF-8 |
| Authentification | En-tête `Authorization: Bearer <token>` sur toutes les routes sauf `/auth/login` |
| Montants | **Entiers en centimes de dirham** (`1250` = 12,50 MAD). Jamais de flottants pour l'argent. |
| Prix des articles | Stockés **TTC**. Le HT et la TVA sont recalculés à partir du taux. |
| Taux de TVA | Pourcentage entier par article (`20`, `14`, `10`, `7`, `0`). Liste exacte à confirmer avec le comptable du client. |
| Quantités | Entières pour un article vendu à la pièce (`unit`). Pour un article au poids (`kg`) : en kg, 3 décimales max. |
| Dates | ISO 8601 en UTC (`2026-10-05T14:32:10Z`). |
| Identifiants des ventes, lignes de vente, retours, sessions de caisse et mouvements d'espèces | **UUID v4 générés par la caisse** (indispensable pour le hors ligne). |
| Langues | Les libellés ont une version FR et une version AR facultative. |

### Format d'erreur

```json
{ "error": { "code": "STOCK_INSUFFICIENT", "message": "Stock insuffisant pour IT0006", "details": {} } }
```

Codes HTTP : `400` données invalides · `401` non connecté · `403` interdit · `404` introuvable · `409` conflit · `422` règle métier.

### `GET /api/health` (0.11)

Surveillance du serveur (reverse proxy, service de supervision) : **sans connexion**, et sans aucune donnée du magasin.
`200 { "status": "ok" }`, ou `503 { "status": "unavailable" }` si la base ne répond plus. Jamais mis en cache.

## 2. Authentification

### `POST /api/auth/login`

```json
// Requête
{ "username": "caissier1", "password": "••••" }

// Réponse 200
{
  "token": "eyJ...",
  "user": { "id": "u_12", "name": "Falcon", "role": "cashier" },
  "stores": [
    {
      "id": "st_1",
      "name": "Supérette",
      "closing_difference_threshold": 2000,
      "cashier_max_discount_percent": 10,
      "cashier_max_discount": 5000,
      "allow_out_of_stock": false,
      "registers": [ { "id": "reg_1", "name": "Caisse 1" } ]
    }
  ]
}
```

Rôles attendus côté caisse : `admin`, `manager`, `cashier`. Un caissier ne voit que les magasins auxquels il est rattaché.

`permissions` (0.18, proposé, facultatif) : ce que l'utilisateur peut faire, code → `{ "level": …, "limits": {…} }`.
Absent (API plus ancienne) : la caisse garde ses règles par rôle (§11). Exemple (extrait, caissier) :

```json
"permissions": {
  "sale.cancel": { "level": "approval", "limits": {} },
  "sale.discount": { "level": "approval", "limits": {} },
  "stock.reception": { "level": "allow", "limits": {} },
  "backoffice.access": { "level": "deny", "limits": {} }
}
```

- `level` : `deny` (refusé), `approval` (avec l'accord d'un responsable : PIN et `approved_by`, §11), `allow` (permis
  seul), `allow_review` (permis seul, l'opération sera « à vérifier » au back-office ; pour la caisse, comme `allow`).
- `limits` : `max_percent` (entier 0-100), `max_quantity`, `max_amount` (centimes), selon le code ; `{}` sans limite.
  Pour `sale.discount`, le plafond reste celui du magasin (`cashier_max_discount_percent`, `cashier_max_discount`) ;
  `approval` veut dire « au-delà du plafond, accord d'un responsable ».
- Codes : `stock.reception`, `stock.adjust`, `stock.loss`, `stock.inventory`, `catalog.create`, `catalog.edit`,
  `catalog.barcode`, `catalog.photo`, `catalog.price`, `catalog.online`, `sale.discount`, `sale.free_price`,
  `sale.out_of_stock`, `sale.cancel`, `sale.refund`, `sale.delete_held`, `cash.movement` (sortie d'espèces),
  `cash.close_gap`, `cash.force_close`, `approval.grant`, `customer.create`, `customer.special`, `customer.credit`,
  `customer.payment`, `breakline.pickup`, et ceux du back-office (`backoffice.*`, `store.all`). La liste complète, avec
  les libellés, est donnée par `GET /api/admin/permissions/catalog` (§12). Un code inconnu de la caisse s'ignore.
- `stores[].permission_overrides` (0.18) : codes dont le niveau diffère dans ce magasin (exception propre au magasin) ;
  `{}` le plus souvent. Dans ce magasin, la valeur d'ici remplace celle de `permissions`.
- Le serveur ne refuse jamais après coup une opération faite hors ligne (vente, retour, mouvement, clôture, règlement) :
  il l'enregistre et la signale (§11). Les permissions servent à la caisse à décider avant l'opération.

`closing_difference_threshold` : écart de clôture autorisé dans ce magasin, en centimes (entier ≥ 0). Au-delà, un caissier ne peut pas valider seul la clôture de sa session (§9). La caisse garde cette valeur avec la connexion, pour s'en servir hors ligne.

`allow_out_of_stock` (0.11, booléen, `false` par défaut) : vente d'un article au-delà du stock connu de la caisse. `false` : la caisse refuse la quantité en trop (« Stock insuffisant : 2 restants »), sauf pour un utilisateur qui a la permission `sale.out_of_stock` (0.18). `true` : la vente passe et la ligne porte `sold_without_stock` (§5). Absent (API plus ancienne) : `false`. La caisse relit ce réglage à chaque synchro (§3, `GET /api/stores/{store_id}/settings`) et garde la dernière valeur pour travailler hors ligne.

`cashier_max_discount_percent` (entier de 0 à 100) et `cashier_max_discount` (centimes, entier ≥ 0) : remise qu'un caissier peut faire seul dans ce magasin, sur une ligne ou sur la vente. `null` veut dire qu'il n'y a pas de plafond de ce type. Au-delà de l'un des deux, il faut l'autorisation d'un responsable (§11). La caisse garde ces valeurs avec la connexion, comme le seuil d'écart.

### Comptes (0.13)

Une caisse tient de l'argent : personne ne s'ouvre seul un accès, et le POS n'envoie ni e-mail ni SMS.

- `POST /api/auth/register` (sans connexion) : `{ "name", "username", "password" }` → `201 { "status": "pending", "message" }`.
  Le compte reste inactif (connexion refusée) jusqu'à ce qu'un administrateur l'approuve au back-office et choisisse son
  rôle et son magasin. Erreurs : `INVALID_USERNAME` (3 à 40 lettres, chiffres, `.`, `_`, `-`), `WEAK_PASSWORD`,
  `USERNAME_TAKEN` (409), `TOO_MANY_ATTEMPTS` (429 : 5 demandes par heure et par poste).
- `POST /api/auth/reset-password` (sans connexion) : `{ "username", "code", "password" }` → `200`. Le code de 6 chiffres
  est donné par un responsable au back-office, valable 15 minutes et 5 essais. Le nouveau mot de passe coupe les
  connexions ouvertes. Erreurs : `INVALID_CODE` (400, même message que le code soit faux, expiré ou le compte inconnu),
  `WEAK_PASSWORD`, `TOO_MANY_ATTEMPTS` (429).
- `POST /api/auth/password` (connecté) : `{ "current_password", "new_password" }` → `200`. Erreurs : `BAD_PASSWORD`,
  `WEAK_PASSWORD`, `SAME_PASSWORD`. Les autres postes connectés avec ce compte sont déconnectés.

Mot de passe accepté : 8 caractères au moins, pas un mot de passe courant, sans l'identifiant. La caisse affiche ces
règles pendant la saisie (`src/lib/password.ts`, mêmes règles que le serveur).

## 3. Catalogue (lecture seule pour la caisse)

### `GET /api/categories`

```json
[ { "id": "cat_3", "name": "Sauces", "name_ar": "صلصات" } ]
```

### `GET /api/brands`

```json
[ { "id": "br_1", "name": "Oraimo" } ]
```

### `GET /api/products?store_id=st_1&updated_since=2026-10-01T00:00:00Z`

`updated_since` est facultatif : il permet à la caisse de ne télécharger que les changements (synchronisation hors ligne).

```json
[
  {
    "id": "p_6",
    "code": "IT0006",
    "barcode": "6111234567890",
    "name": "MILLE FEUILLE",
    "name_ar": null,
    "category_id": "cat_1",
    "brand_id": null,
    "price_ttc": 100,
    "tva_rate": 20,
    "unit": "unit",
    "image_url": "https://…/mille-feuille.jpg",
    "stock": 4504,
    "stock_alert": 10,
    "expiry_date": "2025-09-26",
    "active": true,
    "updated_at": "2026-10-04T10:00:00Z"
  }
]
```

`stock` est le stock **du magasin demandé**. Un article désactivé est renvoyé avec `active: false` pour que la caisse le retire de son cache.

`sales_30d` (0.15, facultatif, entier ≥ 0) : fréquence de vente, nombre de tickets des 30 derniers jours (ventes non
annulées) qui contiennent l'article. Recalculée par le serveur toutes les heures ; un changement avance `updated_at`. La
caisse affiche sa grille du plus vendu au moins vendu. Absent d'un serveur plus ancien : 0.

`unit` (obligatoire) : `unit` pour un article vendu à la pièce, `kg` pour un article vendu au poids. Pour un article `kg` :

- `price_ttc` est le prix TTC d'**un kg** ;
- `stock` est en kg, 3 décimales au plus ;
- `barcode` est son **code de base** : le code-barres de la balance avec des zéros à la place de la valeur (poids ou prix), et le chiffre de contrôle recalculé (voir ci-dessous). `null` si l'article ne passe pas par la balance.

`pinned_at` (0.23, facultatif) : date à laquelle l'article a été épinglé dans le magasin demandé, ou `null`. La caisse
montre les articles épinglés en tête de sa grille, dans toutes les sections, dans l'ordre où ils ont été épinglés. Épingler
ou détacher avance `updated_at` : les autres caisses le reçoivent à leur synchronisation. Absent d'un serveur plus ancien.

### `PUT /api/products/{id}/pin` (0.23, proposé)

Corps : `{ "store_id": "st_1", "pinned": true }`. Épingle l'article en tête de la grille des caisses du magasin
(`pinned: false` : le détache). Sans effet s'il est déjà dans cet état. Réponse `200` : l'article (§3), avec `pinned_at`.

- Permission `catalog.pin` (refusée par défaut au caissier) ; sinon `403`. Magasin non autorisé : `403`.
- 24 articles épinglés au plus par magasin : `409 PIN_LIMIT`. Article inconnu ou désactivé : `404`.
- En ligne seulement.

### `PUT /api/products/{id}/sold-out` (0.37, proposé) — pain épuisé pour l'instant

`{ "store_id": "st_1", "sold_out": true }` : l'article à stock non suivi (pain du jour) est épuisé jusqu'à maintenant +
`sold_out_minutes` du magasin (20 par défaut) ; un nouvel appel `true` repart de maintenant (prolonge) ; `false` le
remet en vente tout de suite. Tout utilisateur connecté du magasin. Réponse : l'article au format de
`GET /api/products`, avec `sold_out_until` (ISO, ou `null`). Les autres caisses le reçoivent à leur synchro
(`updated_since`), BreakLine par le miroir.

- `422 STOCK_TRACKED` : article compté (sa rupture se voit à son stock) ; `400 INVALID_DATA` ; `404` ; `403` hors du magasin.

### `GET /api/pins?store_id=st_1` et `PUT /api/pins` (0.32, proposé) — mes épingles

Chaque caissier choisit et range les articles en tête de **sa** grille, magasin par magasin, sans droit particulier.
La caisse garde la liste sur le poste (elle marche hors ligne) et l'envoie dès que le serveur répond : le caissier la
retrouve sur l'autre caisse.

- `GET` → `{ "store_id": "st_1", "product_ids": ["p_4", "p_8"], "updated_at": "2026-12-12T17:00:50Z" }`, dans l'ordre
  choisi. `product_ids: null` (et `updated_at: null`) : rien choisi ; la caisse montre les épingles du magasin (0.23).
  `[]` : le caissier a tout détaché.
- `PUT` corps `{ "store_id": "st_1", "product_ids": ["p_4", "p_8"] }` : remplace la liste. Réponse : comme `GET`.
  Doublons et articles inconnus ou désactivés retirés sans erreur (liste faite hors ligne). Plus de 24, ou liste
  illisible : `400 INVALID_DATA`. Sans `store_id` : `400 STORE_REQUIRED`. Magasin non autorisé : `403`.
- Catégories (0.33) : `category_ids`, même règles, 12 au plus ; catégories inconnues retirées. Au `PUT`, chaque liste
  (`product_ids`, `category_ids`) est facultative : absente, celle enregistrée reste ; `null` revient à « rien choisi ».
- Les épingles du magasin (`PUT /api/products/{id}/pin`) restent celles montrées aux caissiers qui n'ont rien choisi :
  depuis la caisse, le responsable (`catalog.pin`) les remplace par les siennes (« Proposer à tout le magasin »).
- Compte modèle (0.34) : au back-office, l'administrateur choisit par magasin un compte administrateur ou responsable
  (`PUT /api/admin/stores/{id}/pins-model`). Pour chaque liste restée `null`, la réponse donne celle de ce compte et
  `defaults.product_ids` / `defaults.category_ids` vaut `true` ; `updated_at` reste celui du caissier. Ordre de
  repli à la caisse : mes épingles → celles du compte modèle → épingles du magasin (0.23).

### `POST /api/products` (0.9)

Article absent du catalogue, créé depuis la caisse (caissier compris). En ligne seulement.

```json
// Requête
{ "store_id": "st_1", "name": "Biscuit chocolat", "price_ttc": 350, "barcode": "6111234567895", "category_id": "cat_1", "unit": "unit", "tva_rate": 0 }
// Réponse 201 : l'article au format de GET /api/products, avec le code suivant (« IT0123 ») et "stock": 0
```

- `barcode` et `category_id` facultatifs (`null`). `code` facultatif : sans lui, l'API donne le code `IT` suivant.
- `409 BARCODE_TAKEN` si le code-barres est déjà celui d'un autre article ; `403` si le magasin n'est pas celui de l'utilisateur.
- `barcode` (0.10) : EAN-8, UPC-A, EAN-13 ou GTIN-14 avec la bonne clé de contrôle, ou QR code / code maison (3 à 128
  caractères imprimables, sans espace) ; sinon `400 INVALID_BARCODE` (« Code-barres mal lu… »).
- `image_url` (0.10, facultatif) : photo en `https`, par exemple celle proposée par `GET /api/products/lookup`.
- `reception` (0.19, facultatif) : `{ "id": "<UUID>", "quantity": 24 }` : quantité reçue tout de suite (stock de départ).
  Article et arrivage « à rattacher » sont enregistrés ensemble (le responsable le rattache à la facture au back-office) ;
  réponse avec `stock` à cette quantité et `reception: { id, number }`. Mêmes contrôles qu'un arrivage (§3, `POST
  /api/receptions`) ; sans la permission `stock.reception`, `403` et rien n'est créé.
- `stock_tracked` (0.24, facultatif, vrai par défaut) : `false` pour un article sans stock compté (pain du jour, fait sur
  place) : jamais en rupture, aucun décompte. Avec `reception` : `400 INVALID_DATA`, rien n'est créé.
- `is_online` (0.10, facultatif, vrai par défaut) : serveur relié à BreakLine, l'article y est aussi proposé en
  précommande. Sans effet pour un article `kg` (jamais envoyé) ou sans connexion BreakLine.

### `GET /api/products/lookup?barcode=…&store_id=st_1` (0.10)

Code scanné absent du catalogue de la caisse (caissier compris). Répond en 6 s au plus ; BreakLine injoignable :
`suggestion: null`, jamais d'erreur 5xx.

```json
{ "code": "3017620422003",
  "item": null,
  "breakline_item": null,
  "suggestion": { "name": "Nutella 400 g", "image_url": "https://…", "category_hint": "Pâtes à tartiner", "brand": "Ferrero", "quantity": "400 g" },
  "breakline_enabled": true }
```

- `item` : l'article existe déjà (catalogue de la caisse en retard), au format de `GET /api/products`.
- `breakline_item` (`{ name, price }`) : l'article existe dans BreakLine et arrive à la caisse à la synchro suivante.
- `suggestion` : fiche proposée pour créer l'article (`POST /api/products`).
- `400 INVALID_BARCODE` si le code est invalide ; `403` hors du magasin.

### `PUT /api/products/{id}/barcode` (0.10)

`{ "store_id": "st_1", "barcode": "6111234567895" }` : donne un code scanné à un article qui n'en a pas (articles
repris de Falcon). Réponse : l'article au format de `GET /api/products`, avec `breakline_note` si l'article est relié à
BreakLine (le code n'y est pas remonté).

- `409 BARCODE_ALREADY_SET` : l'article a déjà un code (il se change au back-office) ;
- `409 BARCODE_TAKEN` : code déjà porté par un autre article actif ; `400 INVALID_BARCODE` ; `404` ; `403` hors du magasin.

### `GET /api/stores/{store_id}/barcode-rules`

Règles des codes-barres imprimés par la balance du magasin. La caisse s'en sert pour lire le code d'un article pesé.

```json
{
  "rules": [
    { "prefix": "21", "type": "weight", "integer_digits": 2, "decimal_digits": 3 },
    { "prefix": "23", "type": "price", "integer_digits": 3, "decimal_digits": 2 }
  ]
}
```

Les valeurs ci-dessus sont un exemple : **le format de la balance du client reste à confirmer**.

- Codes EAN-13 seulement (13 chiffres, le dernier est le chiffre de contrôle). Un code au chiffre de contrôle faux est refusé.
- Un code se lit dans l'ordre : `prefix`, puis le code article, puis la valeur (`integer_digits` chiffres entiers et `decimal_digits` décimales), puis le chiffre de contrôle. Le code article a donc 12 − longueur du préfixe − `integer_digits` − `decimal_digits` chiffres, au moins 1.
- `type` :
  - `weight` : la valeur est le poids en kg (`decimal_digits` ≤ 3). La quantité vendue est ce poids.
  - `price` : la valeur est le prix TTC en DH (`decimal_digits` ≤ 2). La quantité vendue est ce prix divisé par le prix au kg de l'article, arrondie à 3 décimales (voir §8, point 11).
- Pour retrouver l'article, la caisse remplace la valeur par des zéros et recalcule le chiffre de contrôle : c'est le code de base, cherché dans les `barcode` du catalogue.
- Un code de balance ne vise qu'un article `kg` ; la caisse refuse un code qui mène à un article `unit`.
- Un préfixe n'est jamais le début d'un autre. Une liste vide veut dire que le magasin n'a pas de balance.
- La caisse garde ces règles pour travailler hors ligne et les met à jour avec le catalogue.
- Magasin qui n'est pas dans les `store_ids` de l'utilisateur → `403 FORBIDDEN`.

### `GET /api/stores/{store_id}/settings` (0.11)

Réglages du magasin que la caisse relit à chaque synchro (un changement fait au back-office arrive sans reconnexion) et garde pour travailler hors ligne.

```json
{ "allow_out_of_stock": false }
```

- `allow_out_of_stock` : voir §2.
- `permissions` (0.18, proposé, facultatif) : permissions de l'utilisateur dans ce magasin, même format qu'au §2 (exceptions
  du magasin déjà appliquées). La caisse les préfère à celles de la connexion. Absent (API plus ancienne) : celles de la
  connexion, sinon les règles par rôle.
- `printing` (0.25, facultatif) : impression automatique du ticket de vente. `mode` : `threshold` (défaut, le ticket sort
  seul si le total TTC atteint `threshold`, en centimes, 5000 par défaut, sinon rien ne s'imprime), `always` ou `never`
  (seulement à la demande). `documents` (vrai par défaut) : ventes à crédit, retours, mouvements d'espèces, règlements et
  rapports de caisse imprimés quel que soit le montant. Absent (API plus ancienne) : les valeurs par défaut.
- `rounding` (0.26, facultatif) : arrondi des espèces. `step` : pas en centimes (0 : aucun arrondi, 10, 50 par défaut,
  100) ; `tie` : à égalité (37,25 DH au pas de 0,50), en faveur du client (`customer`, défaut) ou du magasin (`store`).
  Seule la part payée ou rendue en espèces s'arrondit au plus proche (37,20 → 37,00 ; 37,30 → 37,50) ; carte, QR,
  mobile et crédit restent au centime ; un montant positif ne devient jamais 0 (0,20 → 0,50). La règle est
  `roundCash` / `cashRounding` de `src/lib/totals.js`, partagée avec le serveur. Absent : les valeurs par défaut.
- Magasin qui n'est pas dans les `store_ids` de l'utilisateur → `403 FORBIDDEN` ; magasin inconnu → `404 NOT_FOUND`.

### `POST /api/receptions` (0.14, proposé)

Arrivage d'un fournisseur saisi à la caisse quand le responsable du stock n'est pas là. Ouvert à tout utilisateur du
magasin, caissier compris : sans cela, la marchandise rangée en rayon reste en rupture à la caisse et sur BreakLine.

```json
{ "id": "…uuid v4 de la caisse…", "store_id": "st_1", "supplier_name": "Centrale Laitière",
  "note": null, "lines": [{ "product_id": "p_14", "quantity": 24 }, { "product_id": "p_20", "quantity": 2.5 }] }
```

- Le stock monte tout de suite (mouvement `receipt`, `ref_id` = l'arrivage) ; la caisse le relit à sa synchro suivante.
- Numéro `ARR-000001` attribué par l'API. Idempotent par `id` : renvoyé tel quel avec `status: "duplicate"`, sans
  recompter le stock.
- 1 à 200 lignes, un article une seule fois ; quantité entière pour un article à la pièce, 3 décimales au kg, 1000 au
  plus (`400 INVALID_QUANTITY`) ; article inconnu ou désactivé `422 PRODUCT_UNKNOWN` ; article sans suivi de stock
  `422 STOCK_NOT_TRACKED`. Un article nouveau se crée d'abord (`POST /api/products`).
- Réponse `201` : `{ reception, lines, status: "created" }`. `reception.status` : `open` (à rattacher), `linked`, `closed`.

### `POST /api/stock-counts` (0.19, proposé)

Comptage à l'aveugle d'un article à la caisse (« Recompter ») : le caissier compte ce qu'il voit en rayon sans que la
caisse lui montre le stock enregistré, pour que le chiffre tapé soit bien celui du rayon. En ligne seulement : le
comptage se compare au stock du moment.

```json
{ "id": "…uuid v4 de la caisse…", "store_id": "st_1", "product_id": "p_14", "counted": 13,
  "previous_count": null, "approved_by": null }
```

- Permission `stock.inventory` : seul (`allow`, `allow_review`), ou avec le PIN d'un responsable du magasin
  (`approval` et `approved_by`) ; sinon `403 FORBIDDEN`.
- `counted` : quantité comptée, 0 permis (rayon vide), entière à la pièce, 3 décimales au kg, 100 000 au plus
  (`400 INVALID_QUANTITY`). Article inconnu ou désactivé `422 PRODUCT_UNKNOWN`, sans suivi de stock
  `422 STOCK_NOT_TRACKED`. Inventaire ouvert au back-office dans ce magasin : `409 INVENTORY_OPEN`.
- Écart avec le stock enregistré au-delà de 5 % de ce stock (au moins 1 pièce, ou 100 g au kg) : `409 RECOUNT_NEEDED`,
  rien n'est enregistré et la réponse ne dit pas l'écart (`details.first` : c'était le premier comptage). La caisse fait
  recompter et renvoie le second avec le premier dans `previous_count` ; deux comptages identiques sont enregistrés.
- Enregistré : le stock prend la valeur comptée (mouvement `inventory`, `ref_id` = le comptage), et les ventes hors
  stock encore ouvertes de l'article dans ce magasin sont régularisées. Un écart au-delà de la tolérance part dans la
  file « à vérifier », sauf accord d'un responsable ; un écart faible n'y part qu'au niveau `allow_review`.
- Idempotent par `id` : renvoyé tel quel avec `status: "duplicate"`.
- Réponse `201` : `{ id, product_id, name, unit, counted, expected, delta, stock, recounted, flagged,
  resolved_out_of_stock, approved_by, created_at, status: "created" }` (`expected` : stock enregistré avant le comptage).

### `GET /api/stock-counts/suggestions?store_id=st_1` (0.22, proposé) — comptage tournant

À l'ouverture, la caisse propose quelques articles à recompter (« Recompter », à l'aveugle) : quelques articles par
jour suffisent pour que le magasin soit recompté régulièrement, sans fermer pour un inventaire.

```json
{ "items": [{ "product_id": "p_14", "name": "CHEETOS", "reason": "out_of_stock" }] }
```

- 5 articles au plus, actifs et avec suivi de stock, dans cet ordre : vendus hors stock pas encore régularisés
  (`out_of_stock`), stock négatif (`negative`), puis les plus vendus des 30 derniers jours pas recomptés depuis 14 jours
  (`often_sold`), enfin ceux recomptés il y a le plus longtemps, jamais comptés d'abord (`long_ago`, au-delà de 14 jours).
  Un article recompté depuis moins d'un jour (à la caisse ou par un inventaire) n'est pas proposé.
- Jamais le stock enregistré : le comptage reste à l'aveugle.
- Sans la permission `stock.inventory` (niveau `deny`) : `{ "items": [] }`. Magasin non autorisé : `403`.
- La caisse le demande une fois par session de caisse, en ligne ; « Plus tard » le range jusqu'à la session suivante.

### `POST /api/stock-losses` (0.20, proposé)

Perte, casse, périmé à la caisse (« Perte ») : l'article sort du stock avec son motif, au lieu de finir en écart
d'inventaire inexpliqué. En ligne seulement : la perte se compare au stock du moment.

```json
{ "id": "…uuid v4 de la caisse…", "store_id": "st_1", "product_id": "p_14", "quantity": 2, "reason": "expired",
  "note": null, "approved_by": null, "confirmed": false }
```

- `reason` : `broken` (Cassé), `expired` (Périmé), `damaged` (Abîmé, invendable), `stolen` (Volé ou disparu) ou `other`
  (Autre : `note` obligatoire, `400 NOTE_REQUIRED`). `note` : 200 caractères au plus.
- Permission `stock.loss` : seul (`allow`, `allow_review`) dans la limite `max_quantity` ; avec le PIN d'un responsable
  du magasin (`approved_by`) au niveau `approval` ou au-delà de la limite. Sinon `403 FORBIDDEN`, ou
  `403 LIMIT_EXCEEDED` au-delà de la limite. Au niveau `deny`, la caisse n'affiche pas le bouton.
- `quantity` : plus de 0, entière à la pièce, 3 décimales au kg, 1 000 au plus (`400 INVALID_QUANTITY`). Article inconnu
  ou désactivé `422 PRODUCT_UNKNOWN`, sans suivi de stock `422 STOCK_NOT_TRACKED`. Inventaire ouvert au back-office dans
  ce magasin : `409 INVENTORY_OPEN`.
- Quantité inhabituelle (plus que le stock enregistré, ou plus de 20 pièces ou 10 kg d'un coup) sans `confirmed: true` :
  `409 CONFIRM_NEEDED`, rien n'est enregistré (`details.reason` : `more_than_stock` ou `large`, `details.stock`). La
  caisse le demande déjà avant d'envoyer, avec le stock qu'elle connaît.
- Enregistrée : le stock baisse (mouvement `adjustment` négatif, `ref_id` = la perte, note « Perte (motif) à la
  caisse »), visible dans les mouvements de l'article au back-office. Une perte inhabituelle part dans la file « à
  vérifier », sauf accord d'un responsable ; une perte ordinaire n'y part qu'au niveau `allow_review`.
- Idempotent par `id` : renvoyée telle quelle avec `status: "duplicate"`.
- Réponse `201` : `{ id, product_id, name, unit, quantity, reason, note, stock_before, stock, flagged, approved_by,
  created_at, status: "created" }`.

### `GET /api/breakline/reservations?store_id=st_1` (0.14, proposé)

Pièces réservées par les précommandes BreakLine pas encore retirées, lues par le serveur à chaque synchro (photo
complète, jamais une différence). La caisse les garde pour travailler hors ligne.

```json
{ "at": "2026-12-10T12:00:00Z", "items": [{ "product_id": "p_14", "reserved": 2 }] }
```

- Magasin non relié à BreakLine : `{ "at": null, "items": [] }`. Magasin non autorisé : `403`.
- La caisse calcule les pièces libres pour le comptoir (`stock − réservées`, sans les pièces de la précommande qu'on est
  en train de retirer). Au-delà, elle demande confirmation au caissier ; confirmée, la ligne de vente porte
  `sold_reserved: true` (§5), comptée au tableau de bord (`warnings.reserved_sold`). La vente n'est jamais refusée.

### `GET /api/receptions?store_id=st_1` (0.14, proposé)

Arrivages du magasin des dernières 24 h (50 au plus), avec leurs lignes : la caisse les montre pour éviter de saisir
deux fois la même livraison.

## 4. Clients

Les clients de l'université sont identifiés par leur **matricule** : chiffres seulement (zéros du début compris), 10 chiffres au plus en général, 15 au maximum. `matricule` et `phone` sont facultatifs (`null`). Le téléphone est envoyé au format international (`+212…`).

### `GET /api/customers?search=ahmed`

`search` porte sur le nom, le téléphone et le matricule.

```json
[ { "id": "c_8", "name": "Ahmed", "phone": "+212600000000", "matricule": "2023001542", "balance": 4500, "discount_percent": null } ]
```

- `balance` (0.8) : reste dû du client, en centimes, d'après ce que l'API a reçu = crédit des ventes non annulées (paiements `credit` et partie non payée) − crédit rendu par les retours − règlements. Négatif : le client a un avoir. Absent d'une API d'avant 0.8 : la caisse ne l'affiche pas.
- `discount_percent` (0.9) : client spécial, remise en % (1 à 100) sur tous ses tickets ; `null` pour un client ordinaire.
- Le « client de passage » n'est pas un client en base : la vente a simplement `customer_id: null`.

### `POST /api/customers`

```json
// Requête : id UUID v4 généré par la caisse
{ "id": "7f3c2a9e-1b4d-4c8e-9f21-3a5b6c7d8e9f", "name": "Nouveau client", "phone": "+212600000001", "matricule": "2024000187" }
// Réponse 201 : le client créé (l'id envoyé par la caisse est conservé), avec "balance": 0
```

- `discount_percent` (0.9) facultatif : seul un responsable (`admin`, `manager`) peut l'envoyer, sinon `403`.

### `POST /api/customer-payments` (0.8)

Règlement d'une dette (ventes à crédit) encaissé à la caisse, dans la session ouverte. Il passe par la file d'envoi comme une vente (§9).

```json
// Requête : id UUID v4 généré par la caisse
{
  "id": "5d1e8c2a-7b3f-4a9e-8c21-0f4b6a7d9e13",
  "store_id": "st_1", "register_id": "reg_1", "session_id": "9b2f…",
  "customer_id": "c_8",
  "method": "cash",
  "amount": 5000,
  "note": null,
  "created_by": "u_12",
  "created_at": "2026-11-19T10:15:00Z"
}
// Réponse 201
{ "id": "5d1e8c2a-…", "status": "created", "balance": 2500, "session_closed": false, "balance_exceeded": false }
```

- `method` : `cash`, `card`, `mobile` ou `qr` (0.9) (pas `credit`). `amount` > 0. `note` : texte de 200 caractères au plus, ou `null`.
- `approved_by` (0.19, facultatif) : `id` du responsable qui a autorisé le règlement avec son PIN (permission
  `customer.payment` « avec accord », ou montant au-delà de sa limite) ; absent ou `null` sinon.
- Idempotent par `id` : renvoyé, il donne `200` avec `status: "duplicate"` et le reste dû actuel.
- `balance` : reste dû du client après ce règlement.
- Session : mêmes règles qu'une vente (§5) : `422 SESSION_UNKNOWN`, `422 SESSION_MISMATCH` ; une session déjà clôturée n'empêche pas l'enregistrement (`session_closed: true`, signalé au back-office).
- La caisse ne propose pas plus que le reste dû qu'elle connaît. Hors ligne, elle ne le connaît pas à jour : un règlement supérieur au reste dû est accepté (l'argent a été reçu) avec `balance_exceeded: true`, et signalé au back-office.
- Client inconnu → `404 NOT_FOUND` ; magasin hors des `store_ids` de l'utilisateur → `403 FORBIDDEN` ; données invalides → `400 INVALID_DATA`.

## 5. Ventes

### `POST /api/sales`

Crée une vente. **Idempotent** : si une vente avec le même `id` existe déjà, l'API renvoie `200` avec `"status": "duplicate"` au lieu de la créer une deuxième fois (essentiel quand la caisse renvoie une vente après une coupure).

```json
{
  "id": "0f8b7c2e-5c1d-4c6e-9a4b-2f1e3d4c5b6a",
  "number": "ST1-REG1-000123",
  "store_id": "st_1",
  "register_id": "reg_1",
  "session_id": "3b9d6c1e-8f2a-4d5b-9c7e-1a2b3c4d5e6f",
  "cashier_id": "u_12",
  "approved_by": null,
  "customer_id": null,
  "created_at": "2026-10-05T14:32:10Z",
  "lines": [
    {
      "id": "5d2e8f1a-7b3c-4e9d-8a6f-1c2b3d4e5f60",
      "product_id": "p_6",
      "name": "MILLE FEUILLE",
      "unit": "unit",
      "quantity": 2,
      "unit_price_ttc": 100,
      "discount": 0,
      "tva_rate": 20,
      "total_ht": 167,
      "total_tva": 33,
      "total_ttc": 200
    }
  ],
  "other_charges": 0,
  "global_discount": 0,
  "totals": { "ht": 167, "tva": 33, "ttc": 200 },
  "payments": [ { "method": "cash", "amount": 200 } ],
  "amount_received": 200,
  "change_given": 0,
  "send_sms": false,
  "status": "completed"
}
```

Règles :

- `method` ∈ `cash`, `card`, `mobile`, `qr` (0.9, paiement par QR code), `credit` (vente à crédit, alimente « ventes dues »).
- La somme des `payments` peut être inférieure au total uniquement si le reste est en `credit` et qu'un `customer_id` est renseigné.
- L'API décrémente le stock du magasin `store_id`.
- Une vente créée hors ligne peut arriver en retard. Si le stock devient négatif, l'API **accepte la vente** et la signale (`stock_warning: true`), au lieu de la refuser : la vente a déjà eu lieu.
- `lines[].sold_without_stock` (0.11, facultatif) : `true` si la caisse a vendu cette ligne au-delà du stock qu'elle connaissait (réglage `allow_out_of_stock`, §2). **Une vente n'est jamais refusée pour une raison de stock**, même avec le réglage désactivé (vente faite hors ligne, réglage changé depuis) : l'API l'accepte et garde « à régulariser » chaque ligne marquée, et chaque ligne qui laisse le stock du magasin négatif (§12).
- `number` est le numéro de ticket généré par la caisse (`magasin-caisse-compteur`), lisible par le client.
- `lines[].id` : UUID v4 généré par la caisse, différent pour chaque ligne de la vente. Un retour (§10) vise ainsi une ligne précise, même quand le même article figure sur deux lignes.
  - Les ventes envoyées avant la version 0.5 n'ont pas d'`id` de ligne : l'API les accepte toujours. Pour elles, une ligne se repère à sa position dans `lines` (0 pour la première).
- `session_id` (obligatoire) : la session de caisse ouverte au moment de la vente (§9).
  - Une session d'un autre magasin ou d'une autre caisse est refusée (`422 SESSION_MISMATCH`).
  - Une session inconnue de l'API est refusée (`422 SESSION_UNKNOWN`).
  - Si la session est déjà clôturée, l'API **accepte la vente** et la signale (`session_closed: true`), car la vente a eu lieu. Ce cas n'arrive que pour une vente refusée puis renvoyée après la clôture (§9).
- `approved_by` : le responsable qui a autorisé une remise au-delà du plafond du caissier (§11), ou `null`.
- `lines[].unit` : l'unité de l'article au moment de la vente (§3), recopiée par la caisse.
  - `unit` : `quantity` entière. `kg` : `quantity` en kg, 3 décimales au plus, et `unit_price_ttc` est le prix d'un kg. Sinon `400 INVALID_DATA`.
  - Les ventes envoyées avant la version 0.7 n'ont pas d'`unit` : l'API les accepte telles quelles.

Réponse `201` (ou `200` si déjà reçue) :

```json
{ "id": "0f8b7c2e-…", "status": "created", "stock_warning": false, "session_closed": false }
```

### `POST /api/sales/batch`

Même format, avec `{ "sales": [ … ] }`. Utilisé pour vider la file d'attente des ventes faites hors ligne. Réponse : un résultat par vente.

```json
{
  "results": [
    { "id": "0f8b…", "status": "created", "stock_warning": false, "session_closed": false },
    { "id": "a1c2…", "status": "duplicate" },
    { "id": "c3d4…", "status": "error", "error": { "code": "SESSION_UNKNOWN", "message": "Session de caisse inconnue", "details": {} } }
  ]
}
```

### `GET /api/sales/by-number/{number}`

Retrouve une vente par son numéro de ticket (saisi ou scanné sur la caisse), pour faire un retour (§10).

Réponse `200` :

```json
{
  "sale": { "id": "0f8b7c2e-…", "number": "ST1-REG1-000123", "store_id": "st_1", "lines": [ … ], "status": "completed", … },
  "customer": { "id": "c_1", "name": "Ahmed Benali" },
  "refunds": [ { "id": "7e4a…", "number": "R-ST1-REG1-000004", "lines": [ … ], "payments": [ … ], … } ]
}
```

- `sale` : la vente telle que reçue (format de `POST /api/sales`), avec son `status` (`completed` ou `cancelled`).
- `customer` : le client de la vente (`id` et `name`), ou `null`.
- `refunds` : les retours de cette vente déjà reçus par l'API, de toutes les caisses, au format du §10. La liste est vide s'il n'y en a pas.
- Vente inconnue, ou d'un magasin qui n'est pas dans les `store_ids` de l'utilisateur → `404 NOT_FOUND`.

Hors ligne, la caisse ne retrouve que les ventes faites sur ce poste. Elle ne voit pas non plus les retours faits sur d'autres caisses et pas encore reçus : l'API refuse alors le retour en trop (§10).

### `POST /api/sales/{id}/cancel`

Annule une vente et remet le stock. Une vente qui a déjà au moins un retour (§10) ne peut plus être annulée (`422 SALE_REFUNDED`).

```json
// Requête (0.8) : qui a autorisé l'annulation (§11), ou null. Corps vide accepté (avant 0.8).
{ "approved_by": "u_3" }
// Réponse 200
{ "id": "…", "status": "cancelled" }
```

- Un `manager` ou un `admin` du magasin annule seul.
- Un `cashier` annule avec `approved_by` = l'`id` d'un responsable du magasin (§11) ; sinon `403 FORBIDDEN`.
- Idempotent : une vente déjà annulée renvoie la même réponse.
- Vente inconnue, ou d'un magasin hors des `store_ids` de l'utilisateur → `404 NOT_FOUND`.
- La caisse n'annule que les ventes de sa session ouverte qui n'ont pas de retour. L'annulation passe par la file d'envoi (§9), après la vente.

## 6. Ce qui reste côté caisse uniquement

- Les ventes **en attente** (bouton Hold / liste d'attente) restent dans la caisse et ne sont envoyées qu'une fois payées.
- Le cache du catalogue et la file d'attente des ventes hors ligne (IndexedDB).
- Le ticket 80 mm (impression navigateur).
- Le rapport de session (rapport X pendant la session, rapport de clôture) : calculé et imprimé par la caisse à partir de ses propres ventes, retours, règlements et mouvements, rien n'est envoyé en plus de ce que décrit le §9.

## 7. Calcul HT / TVA / TTC (référence commune)

Pour chaque ligne, à partir du prix TTC :

```
total_ttc = round(quantity × unit_price_ttc) − discount
total_ht  = round(total_ttc × 100 / (100 + tva_rate))
total_tva = total_ttc − total_ht
```

Les totaux de la vente (`totals`) se calculent **par taux de TVA**, comme le récapitulatif imprimé sur le ticket :

1. TTC du taux = somme des `total_ttc` des lignes de ce taux.
2. `other_charges − global_discount` est réparti entre les taux au prorata de ces TTC, au centime près (méthode des plus forts restes). Si le TTC des lignes est nul, tout va sur le taux le plus élevé.
3. Pour chaque taux : `ht = round(ttc × 100 / (100 + taux))`, puis `tva = ttc − ht`.
4. `totals` = somme des taux. On a donc toujours HT + TVA = TTC.

Exemple : 10 DH à 20 % + 5 DH à 0 %, remise globale de 3 DH → 2 DH de remise sur le 20 % (TTC 8,00 = HT 6,67 + TVA 1,33) et 1 DH sur le 0 % (TTC 4,00) → totaux HT 10,67, TVA 1,33, TTC 12,00.

Règle proposée, **à valider avec le comptable**. Implémentation de référence : `src/lib/totals.js` (`vatBreakdown`, `saleTotals`), utilisée par la caisse et par la fausse API. La caisse et l'API doivent utiliser **la même règle d'arrondi** ; l'API recalcule et refuse une vente dont les totaux (HT, TVA ou TTC) diffèrent de plus d'1 centime (`422 TOTALS_MISMATCH`).

### Montant remboursé lors d'un retour

Règle proposée, **à valider avec le comptable**. Une ligne retournée rend sa part du TTC réellement payé, c'est-à-dire après sa remise de ligne et sa part de la remise globale et des autres charges.

1. **Payé de chaque ligne.** La part de chaque taux dans `other_charges − global_discount` est celle de l'étape 2 ci-dessus. Elle est répartie entre les lignes de ce taux au prorata de leur `total_ttc`, au centime près (plus forts restes ; à TTC nul, tout va sur la première ligne du taux).
   - `payé = total_ttc + part de la ligne`.
   - La somme des payés est égale à `totals.ttc` de la vente.
2. **Remboursement, au prorata de la quantité.** Soit `Q` la quantité vendue sur la ligne, `r` la quantité déjà retournée avant ce retour, et `q` la quantité retournée maintenant :
   ```
   total_ttc = round(payé × (r + q) / Q) − round(payé × r / Q)
   ```
   - Les arrondis ne s'accumulent pas : quand toute la quantité est retournée, en un ou plusieurs retours, la somme remboursée sur la ligne est exactement le payé, jamais 1 centime de plus.
   - Les quantités ont jusqu'à 3 décimales : le calcul se fait en millièmes, sur des entiers.
3. **HT et TVA** du remboursement avec le taux de la ligne d'origine : `total_ht = round(total_ttc × 100 / (100 + tva_rate))`, `total_tva = total_ttc − total_ht`.
   - Sur plusieurs retours d'une même ligne, la somme des HT peut différer d'1 centime du HT de la vente pour chaque retour. Le TTC, lui, tombe juste.

Exemple : 3 articles à 10 DH (20 %) et une remise globale de 1 DH, payés 29 DH. Retour d'1 article : `round(2900 × 1/3) = 967`, soit 9,67 DH. Retour des 2 autres : `2900 − 967 = 1933`, soit 19,33 DH. Total remboursé : 29,00 DH.

Implémentation de référence : `src/lib/totals.js` (`paidByLine`, `refundLine`), utilisée par la caisse et par la fausse API.

## 8. Points à trancher en équipe

1. Stack et hébergement de l'API (et l'URL de l'environnement de test).
2. Liste exacte des taux de TVA et mentions obligatoires du ticket (ICE…) — avec le comptable.
3. Format de `number` (numérotation continue par caisse ?).
4. SMS : qui l'envoie (API à la réception de la vente si `send_sms: true`) ?
5. ~~Remise : plafond autorisé pour un caissier ?~~ Tranché en 0.6 : plafond en % et en DH par magasin (§2), autorisation d'un responsable au-delà (§11).
6. Matricule : unique par client ? Si oui, l'API refuse un doublon (`409`).
7. Sessions de caisse : clôture d'une session depuis le back-office (poste en panne, données du poste effacées).
8. Retours : un article retourné comme défectueux est-il remis dans le stock vendable ? Pour l'instant, l'API remet le stock de tout article retourné (§10).
9. Retours à crédit : si le client a déjà réglé sa dette, un retour en `credit` la rend négative. Faut-il alors rembourser en espèces ?
10. PIN des responsables (§11) : qui le fixe et le change dans le back-office ? Longueur (6 chiffres proposés) ? Changement obligatoire au départ d'un responsable ?
11. Code-barres de prix de la balance (§3) : la caisse facture la quantité arrondie à 3 décimales × le prix au kg. Le total de la ligne peut donc différer de quelques centimes du prix imprimé sur l'étiquette (au plus 0,05 DH pour un article à 100 DH/kg). À valider avec le comptable.
12. Balance : qui y envoie les prix au kg, pour qu'ils restent ceux du catalogue ? Format exact des codes-barres (préfixes, poids ou prix, nombre de chiffres) à fournir pour les règles du §3.

## 9. Sessions de caisse

Chaque caisse travaille dans une **session** : elle est ouverte avec un fond de caisse et clôturée en comptant, pour chaque moyen de paiement, ce qui a été réellement encaissé (espèces du tiroir, total du terminal de carte, total du paiement mobile). **Une seule session ouverte par caisse.** Chaque vente (§5) et chaque mouvement d'espèces porte le `session_id` de la session ouverte.

`opened_by`, `closed_by`, `cashier_id` (ventes) et `created_by` (mouvements) désignent l'utilisateur qui a fait l'opération sur la caisse. Il peut être différent de l'utilisateur du token : après une reconnexion, la caisse envoie aussi les opérations faites avant par un autre caissier. Tous les rôles peuvent ouvrir, faire un mouvement et clôturer. Un caissier a besoin de l'autorisation d'un responsable pour une sortie d'espèces et pour une clôture avec un écart au-delà du seuil du magasin (§11).

### Objet session

```json
{
  "id": "3b9d6c1e-8f2a-4d5b-9c7e-1a2b3c4d5e6f",
  "store_id": "st_1",
  "register_id": "reg_1",
  "status": "open",
  "opened_by": "u_12",
  "opened_at": "2026-11-12T08:02:00Z",
  "opening_cash": 50000,
  "opening_note": null,
  "closed_by": null,
  "approved_by": null,
  "closed_at": null,
  "counts": null,
  "cash_count": null,
  "closing_note": null,
  "released_at": null
}
```

`status` ∈ `open`, `closed`. Les champs de clôture valent `null` tant que la session est ouverte.

`released_at` (0.15) : `null` tant qu'un poste tient la session (celui qui l'a ouverte, ou celui qui l'a reprise) ;
sinon la date de sa libération (déconnexion). Une session libérée est toujours ouverte : un poste peut la reprendre.

### `GET /api/cash-sessions/current?register_id=reg_1`

Session ouverte sur cette caisse, ou `null` :

```json
{ "session": { "id": "3b9d6c1e-…", "status": "open", "opened_by": "u_12", "opened_at": "2026-11-12T08:02:00Z", … } }
```

La caisse l'appelle quand elle est en ligne, avant de proposer l'ouverture. Si une session est déjà ouverte sur cette caisse et que le poste ne la connaît pas (ouverte sur un autre poste, ou données du poste effacées), la caisse n'en ouvre pas une deuxième. Si cette session est libérée (`released_at` non nul, 0.15), la caisse propose de la reprendre.

### `POST /api/cash-sessions/{id}/release` — libération (0.15)

Sans corps. À la déconnexion volontaire, le poste qui tient la session la lâche pour qu'un autre poste puisse la
reprendre. La caisse ne l'appelle qu'en ligne et quand toutes les opérations de la session sont envoyées ; sinon elle
garde la session (hors ligne, rien n'est perdu).

- Session inconnue → `404 NOT_FOUND`. Session clôturée → `409 SESSION_CLOSED`.
- **Idempotent** : déjà libérée → `200` avec `"status": "duplicate"`.

Réponse `200` :

```json
{ "id": "3b9d6c1e-…", "status": "released", "released_at": "2026-11-12T14:00:00Z" }
```

### `POST /api/cash-sessions/{id}/claim` — reprise (0.15)

Sans corps. Le poste reprend une session libérée ; elle n'est plus libérée (`released_at` revient à `null`). Les
ventes, retours, règlements et mouvements faits sur les postes précédents ne sont pas renvoyés : la réponse donne leurs
montants attendus, calculés par l'API comme à la clôture (formules ci-dessous, fond de caisse compris).

- Session inconnue → `404 NOT_FOUND`. Session clôturée → `409 SESSION_CLOSED`.
- Session tenue par un poste (non libérée) → `409 SESSION_HELD`. Deux postes qui reprennent en même temps : un seul
  réussit.

Réponse `200` :

```json
{
  "session": { "id": "3b9d6c1e-…", "status": "open", "released_at": null, … },
  "expected": { "cash": 57000, "card": 8000, "mobile": 0, "qr": 0 }
}
```

La caisse ajoute ensuite à ces montants ce qu'elle fait elle-même pendant la session, pour les attendus de la clôture.

### `POST /api/cash-sessions` — ouverture

```json
{
  "id": "3b9d6c1e-8f2a-4d5b-9c7e-1a2b3c4d5e6f",
  "store_id": "st_1",
  "register_id": "reg_1",
  "opened_by": "u_12",
  "opened_at": "2026-11-12T08:02:00Z",
  "opening_cash": 50000,
  "opening_note": null
}
```

Règles :

- **Idempotent** : même `id` déjà reçu → `200` avec `"status": "duplicate"`, rien n'est modifié.
- `opening_cash` : entier ≥ 0. `opening_note` : facultative (`null`), 200 caractères au plus. Sinon `400`.
- `register_id` doit appartenir à `store_id` (`422 REGISTER_MISMATCH`).
- Une autre session (autre `id`) est déjà ouverte sur cette caisse → `409 SESSION_ALREADY_OPEN`, avec `details: { "session_id": "…" }`.

Réponse `201` :

```json
{ "id": "3b9d6c1e-…", "status": "created" }
```

### `POST /api/cash-movements` — entrée ou sortie d'espèces

Argent mis dans le tiroir ou retiré hors vente (achat de fournitures, dépôt en banque, appoint de monnaie…).

```json
{
  "id": "9a1c4e7b-2d3f-4b8a-8c6d-5e4f3a2b1c0d",
  "session_id": "3b9d6c1e-8f2a-4d5b-9c7e-1a2b3c4d5e6f",
  "type": "out",
  "amount": 5000,
  "reason": "Achat de sacs plastique",
  "created_by": "u_12",
  "approved_by": "u_3",
  "created_at": "2026-11-12T11:15:00Z"
}
```

Règles :

- **Idempotent** : même `id` déjà reçu → `200` avec `"status": "duplicate"`.
- `type` ∈ `in` (entrée), `out` (sortie). `amount` : entier > 0. `reason` : obligatoire, non vide, 200 caractères au plus. Sinon `400`.
- `approved_by` : le responsable qui a autorisé une sortie faite par un caissier (§11), ou `null`.
- Session inconnue → `422 SESSION_UNKNOWN`. Session déjà clôturée : le mouvement est **accepté** et signalé (`session_closed: true`), comme une vente.

Réponse `201` (ou `200` si déjà reçu) :

```json
{ "id": "9a1c4e7b-…", "status": "created", "session_closed": false }
```

### `POST /api/cash-sessions/{id}/close` — clôture

```json
{
  "closed_by": "u_12",
  "approved_by": null,
  "closed_at": "2026-11-12T20:30:00Z",
  "counts": [
    { "method": "cash",   "expected": 57000, "counted": 56000, "difference": -1000 },
    { "method": "card",   "expected": 8000,  "counted": 8000,  "difference": 0 },
    { "method": "mobile", "expected": 0,     "counted": 0,     "difference": 0 }
  ],
  "cash_count": [
    { "value": 20000, "quantity": 2 },
    { "value": 10000, "quantity": 1 },
    { "value": 5000,  "quantity": 1 },
    { "value": 1000,  "quantity": 1 }
  ],
  "closing_note": "Erreur de rendu probable"
}
```

Règles :

- **Idempotent** : session déjà clôturée → `200` avec `"status": "duplicate"`, rien n'est modifié.
- Session inconnue → `404 NOT_FOUND`.
- `counts` : une entrée et une seule pour chacun des moyens `cash`, `card`, `mobile` et `qr` (0.9 ; `qr` absent accepté). Les ventes à crédit n'y figurent pas : aucun argent n'a été reçu. Sinon `400`.
  - `expected` et `counted` sont des entiers ≥ 0 pour `cash`.
  - Pour `card` et `mobile`, ce sont des entiers qui peuvent être négatifs : une session peut rembourser par carte plus qu'elle n'a encaissé (§10), et le total du terminal est alors négatif.
- `difference = counted − expected` pour chaque moyen : négatif = il manque de l'argent. Sinon `422 DIFFERENCE_MISMATCH`.
- `cash_count` : détail facultatif du comptage des espèces, billet par billet et pièce par pièce. Il vaut `null` si le caissier a saisi le total directement.
  - Sinon c'est une liste de `{ "value", "quantity" }` : `value` en centimes (entier > 0, chaque valeur une seule fois) et `quantity` entier ≥ 0. Sinon `400`.
  - La somme des `value × quantity` doit être égale au `counted` des espèces. Sinon `422 CASH_COUNT_MISMATCH`.
  - La liste des billets et pièces est choisie par la caisse : l'API accepte toute valeur positive.
- `closing_note` est obligatoire dès qu'un écart est différent de 0 (`422 CLOSING_NOTE_REQUIRED`). Elle est facultative sinon (`null`). 200 caractères au plus.
- **Seuil d'écart** : si l'écart d'un moyen de paiement dépasse, en valeur absolue, le `closing_difference_threshold` du magasin (§2), la caisse ne laisse valider la clôture qu'à un `manager` ou un `admin`, ou à un caissier avec l'autorisation d'un responsable (`approved_by`, §11). L'API ne refait pas ce contrôle et enregistre la clôture telle quelle, car le seuil a pu changer depuis une clôture faite hors ligne.
- `approved_by` : le responsable qui a autorisé la clôture d'un caissier au-delà du seuil (§11), ou `null`.
- Les montants `expected` sont calculés par la caisse (formules ci-dessous). L'API les recalcule avec ce qu'elle a reçu. Si l'un d'eux diffère (par exemple pour une vente encore refusée sur la caisse), l'API **accepte la clôture** et la signale (`expected_mismatch: true`) : la clôture a eu lieu, l'écart est à examiner au back-office.

Réponse `200` :

```json
{ "id": "3b9d6c1e-…", "status": "closed", "expected_mismatch": false }
```

### Montants attendus

```
espèces : expected = opening_cash
                   + somme des paiements "cash" des ventes de la session
                   − somme des remboursements "cash" des retours de la session
                   + somme des règlements "cash" de la session (0.8)
                   + somme des mouvements "in" − somme des mouvements "out"
carte   : expected = paiements "card" des ventes − remboursements "card" des retours + règlements "card" de la session
mobile  : expected = paiements "mobile" des ventes − remboursements "mobile" des retours + règlements "mobile" de la session
qr      : expected = même calcul avec les paiements "qr" (0.9)
```

Les ventes annulées (§5) n'y comptent pas : l'argent a été rendu au client.

Un retour compte dans la session où il est fait, même si la vente d'origine est d'une autre session. Les remboursements `credit` n'y figurent pas : aucun argent ne sort. La caisse refuse un remboursement en espèces supérieur aux espèces attendues dans le tiroir, comme une sortie : l'attendu des espèces ne devient donc jamais négatif.

Le montant d'un paiement `cash` (§5) est déjà net du rendu de monnaie. Par exemple, un client qui donne 200 DH pour 120 DH donne `payments: [{ "method": "cash", "amount": 12000 }]`, et 120 DH restent dans le tiroir.

Exemple :

- fond de 500 DH ;
- vente de 120 DH en espèces (le client donne 200 DH) ;
- vente de 80 DH par carte ;
- sortie de 50 DH.

Montants attendus : 570 DH en espèces, 80 DH par carte et 0 DH en mobile. Si on compte 560 DH d'espèces, l'écart est de −10 DH et une note est obligatoire.

### Envoi hors ligne

Tout se fait sans connexion. La caisse garde l'ouverture, les ventes, les annulations (§5), les retours (§10), les règlements (§4), les mouvements et la clôture dans **une seule file**, et les envoie **dans l'ordre où ils ont été faits**. Les ventes qui se suivent partent ensemble par `POST /api/sales/batch`.

L'API reçoit donc toujours l'ouverture d'une session avant ses ventes, retours et mouvements, et sa clôture en dernier. Elle reçoit aussi une vente faite sur ce poste avant ses retours. Seule exception : une opération refusée puis renvoyée plus tard, d'où les règles `session_closed` et `expected_mismatch` ci-dessus.

Toutes ces routes sont idempotentes : la caisse peut renvoyer la même opération autant de fois que nécessaire après une coupure, elle n'est enregistrée qu'une fois.

## 10. Retours et remboursements

Un client rapporte tout ou partie des articles d'une vente. La caisse retrouve la vente par son numéro de ticket (§5), le caissier choisit les quantités retournées et le motif, puis rembourse. Un retour est un document à part : la vente d'origine n'est pas modifiée.

L'exemple ci-dessous reprend celui du §7 : 1 des 3 jus vendus à 10 DH, sur une vente avec 1 DH de remise globale, payée en espèces.

### `POST /api/refunds`

```json
{
  "id": "7e4a2c1b-9d8f-4e6a-b5c3-2a1b0c9d8e7f",
  "number": "R-ST1-REG1-000004",
  "store_id": "st_1",
  "register_id": "reg_1",
  "session_id": "3b9d6c1e-8f2a-4d5b-9c7e-1a2b3c4d5e6f",
  "original_sale_id": "0f8b7c2e-5c1d-4c6e-9a4b-2f1e3d4c5b6a",
  "cashier_id": "u_12",
  "approved_by": "u_3",
  "customer_id": null,
  "created_at": "2026-11-12T16:05:00Z",
  "reason": "defective",
  "reason_text": null,
  "lines": [
    {
      "original_line_id": "a3c5e7f9-1b2d-4f6a-8c0e-2d4f6a8c0e1b",
      "line_index": 0,
      "product_id": "p_9",
      "name": "JUS D'ORANGE 1L",
      "unit": "unit",
      "quantity": 1,
      "unit_price_ttc": 1000,
      "tva_rate": 20,
      "total_ht": 806,
      "total_tva": 161,
      "total_ttc": 967
    }
  ],
  "totals": { "ht": 806, "tva": 161, "ttc": 967 },
  "payments": [ { "method": "cash", "amount": 967 } ]
}
```

Règles :

- **Idempotent** : même `id` déjà reçu → `200` avec `"status": "duplicate"`, rien n'est modifié.
- `number` : numéro du retour généré par la caisse. Même logique que les tickets de vente (§5), précédé de `R-`, avec un compteur à part par caisse.
- `original_sale_id` : la vente d'origine.
  - Vente inconnue de l'API → `422 SALE_UNKNOWN`.
  - Vente annulée → `422 SALE_CANCELLED`.
  - Vente d'un autre magasin que `store_id` → `422 STORE_MISMATCH` : un article se retourne dans le magasin où il a été acheté.
- `session_id` : la session ouverte au moment du retour, avec les mêmes règles que pour une vente (§5) : `SESSION_MISMATCH`, `SESSION_UNKNOWN`, et `session_closed: true` si elle est déjà clôturée.
- `customer_id` : le client de la vente d'origine, repris tel quel (`null` s'il n'y en a pas). Sinon `422 CUSTOMER_MISMATCH`.
- `approved_by` : le responsable qui a autorisé un retour fait par un caissier (§11), ou `null`.
- `reason` ∈ `defective` (défectueux), `cashier_error` (erreur de caisse), `changed_mind` (changement d'avis), `other` (autre).
  - `reason_text` est obligatoire pour `other`, facultatif (`null`) sinon. 200 caractères au plus. Sinon `400`.
- `lines` : au moins une ligne. Chaque ligne de la vente d'origine apparaît au plus une fois. Sinon `400`.
  - `line_index` : position de la ligne dans les `lines` de la vente d'origine (0 pour la première), toujours renseigné.
  - `original_line_id` : l'`id` de cette ligne, ou `null` pour une vente envoyée avant la version 0.5 (§5). S'il ne correspond pas à `line_index`, l'API refuse (`422 LINE_MISMATCH`).
  - `product_id`, `name`, `unit`, `unit_price_ttc` et `tva_rate` sont ceux de la ligne d'origine. `unit` est absent si la ligne d'origine n'en a pas (vente d'avant la version 0.7).
  - `quantity` : > 0, 3 décimales au plus, entière sur une ligne `unit` (sinon `400`). Elle ne doit pas dépasser ce qui reste à retourner sur la ligne : la quantité vendue moins les retours déjà reçus, de toutes les caisses. Sinon `422 RETURN_EXCEEDS`, avec `details: { "line_index": 0, "remaining": 2 }`.
  - `total_ht`, `total_tva`, `total_ttc` : calculés avec la règle du §7 (« Montant remboursé lors d'un retour »).
- L'API recalcule chaque ligne à partir des retours qu'elle a déjà reçus et refuse un écart de plus d'1 centime (`422 TOTALS_MISMATCH`).
  - Cette tolérance couvre deux retours de la même ligne faits hors ligne sur deux caisses, qui ne se voyaient pas.
  - Dans tous les cas, l'API refuse qu'une ligne rende au total plus que son payé (`422 TOTALS_MISMATCH`).
- `totals` = somme des lignes. Même contrôle à 1 centime près.
- `payments` : comment l'argent est rendu. La somme des `amount` (entiers > 0) est égale à `totals.ttc`. Sinon `400`.
  - `method` ∈ `cash`, `card`, `mobile`, `qr`, `credit`.
  - `credit` réduit ce que le client doit. Il n'est accepté que si la vente d'origine avait un paiement `credit`, et jusqu'à ce montant moins le crédit déjà remboursé sur cette vente. Sinon `422 CREDIT_EXCEEDED`.
  - La caisse propose par défaut :
    - d'abord la part à crédit de la vente qui n'a pas encore été remboursée ;
    - le reste avec le moyen de paiement de la vente, ou en espèces si la vente a été payée de plusieurs façons.
    - Le caissier peut changer le moyen, sauf vers `credit` quand la règle ci-dessus l'interdit.
- L'API **remet en stock** les quantités retournées dans le magasin `store_id` (voir §8, point 8).

Réponse `201` (ou `200` si déjà reçu) :

```json
{ "id": "7e4a2c1b-…", "status": "created", "session_closed": false }
```

Hors ligne, le retour part dans la file de la caisse, dans l'ordre, comme les ventes (§9, « Envoi hors ligne »). Pour calculer ce qui reste à retourner, la caisse compte les retours connus de l'API et ses propres retours encore dans la file.

## 11. Autorisation d'un responsable

Certaines opérations faites par un utilisateur `cashier` demandent l'accord d'un responsable : un `manager` ou un `admin` rattaché au magasin, qui tape son code PIN sur la caisse. Un `manager` ou un `admin` connecté fait ces opérations sans autorisation.

| Opération faite par un caissier | Qui l'a autorisée est enregistré dans |
|---|---|
| Vente avec une remise au-delà du plafond du magasin (§2) | `approved_by` de la vente (§5) |
| Retour, quel qu'il soit | `approved_by` du retour (§10) |
| Sortie d'espèces | `approved_by` du mouvement (§9) |
| Clôture avec un écart au-delà du seuil du magasin | `approved_by` de la clôture (§9) |
| Annulation d'une vente de la session (0.8) | `approved_by` de l'annulation (§5) |
| Suppression d'une vente en attente | rien n'est envoyé : les ventes en attente restent sur la caisse (§6) |

`approved_by` est l'`id` du responsable, ou `null` quand l'opération n'a pas demandé d'autorisation. Les opérations envoyées avant la version 0.6 n'ont pas ce champ : l'API le prend pour `null`. L'API l'enregistre tel quel et ne refait pas les contrôles, car le plafond, le seuil ou les responsables ont pu changer depuis une opération faite hors ligne. Si ce n'est pas l'`id` d'un responsable du magasin, l'API accepte quand même l'opération (elle a eu lieu) et la signale au back-office.

### Plafond de remise

- La remise d'une ligne se compare à `round(quantity × unit_price_ttc)`.
- La remise globale se compare au total des lignes après leurs remises, plus les autres charges.
- Une remise dépasse le plafond si elle est supérieure à `cashier_max_discount_percent` % de cette base, ou supérieure à `cashier_max_discount`. Une remise égale au plafond ne demande rien.
- La caisse fait ce contrôle au moment du paiement, sur le panier tel qu'il est payé : une seule autorisation couvre la vente.

### `GET /api/stores/{store_id}/approvers`

Les responsables qui peuvent autoriser une opération dans ce magasin, avec l'empreinte de leur PIN, pour que la caisse vérifie le PIN même hors ligne. Ouvert à tout utilisateur rattaché au magasin, car c'est la caisse d'un caissier qui en a besoin. Magasin qui n'est pas dans ceux de l'utilisateur → `403 FORBIDDEN`.

```json
{
  "approvers": [
    {
      "user_id": "u_3",
      "name": "Responsable",
      "pin": {
        "algorithm": "PBKDF2-SHA256",
        "iterations": 600000,
        "salt": "c2VsLWFsZWF0b2lyZS0xNg==",
        "hash": "ZW1wcmVpbnRlLWR1LXBpbi1zdXItMzItb2N0ZXRzLi4u"
      }
    }
  ]
}
```

Règles :

- La liste contient seulement les `manager` et `admin` rattachés au magasin qui ont un PIN. Elle est complète à chaque appel : un responsable retiré, ou qui n'a plus de PIN, n'y figure plus.
- Le PIN est fixé dans le back-office (§8, point 10), différent du mot de passe. Il n'est jamais envoyé en clair, ni par la caisse ni par l'API.
- `pin` est l'empreinte PBKDF2 (HMAC-SHA-256) du PIN encodé en UTF-8 :
  - `salt` : 16 octets aléatoires, propres au responsable et renouvelés à chaque changement de PIN, en base64 ;
  - `iterations` : entier ≥ 100 000 choisi par l'API (600 000 recommandé) ;
  - `hash` : les 32 octets obtenus, en base64.
- La caisse appelle cet endpoint à la connexion et à chaque synchronisation du catalogue, et garde la liste pour le hors ligne. Un PIN changé ou un responsable retiré reste donc valable sur une caisse hors ligne jusqu'à sa synchronisation suivante.

### `POST /api/permission-requests` (0.21, proposé) — donner un droit depuis la caisse

Sur la fenêtre du PIN, le responsable peut cocher « Laisser [Prénom] le faire seul à l'avenir ». La caisse envoie,
en plus de l'opération autorisée, le PIN tapé : le serveur le revérifie (la caisse ne le contrôle que localement).

```json
{ "id": "…uuid v4 de la caisse…", "store_id": "st_1", "code": "sale.refund", "approver_id": "u_3", "pin": "246810" }
```

- `code` : un des droits que la caisse fait autoriser par PIN (`sale.discount`, `sale.cancel`, `sale.refund`,
  `sale.delete_held`, `sale.out_of_stock`, `cash.movement`, `cash.close_gap`, `customer.credit`, `customer.payment`,
  `stock.inventory`, `stock.loss`) ; sinon `400`. Droit déjà permis seul : `409 ALREADY_ALLOWED`.
- `approver_id` : responsable du magasin avec un PIN, autre que l'utilisateur (`403 FORBIDDEN`). PIN faux :
  `403 PIN_INVALID` ; 3 PIN faux de suite pour ce responsable : `429 PIN_LOCKED` pendant une minute.
- PIN de l'administrateur (permission `backoffice.permissions`, `grants_directly` de la liste des responsables) : le droit
  est donné tout de suite, au niveau `allow` pour ce magasin, en gardant ses limites ; `status: "granted"`. La caisse le
  reçoit à sa synchro suivante avec les réglages du magasin, et affiche le bandeau « nouveau droit ».
- PIN d'un autre responsable : `status: "pending"`, une demande part à l'administrateur (une seule par personne, droit
  et magasin). Il l'accepte ou la refuse au back-office.
- Idempotent par `id` : la même demande, avec `duplicate: true`.
- Réponse `201` : `{ id, user_id, user_name, store_id, code, label, status, requested_by, requested_by_name, created_at,
  decided_by, decided_at }`.

Back-office (administrateur) : `GET /api/admin/permission-requests?status=pending|granted|refused|all` (défaut
`pending`), `POST /api/admin/permission-requests/{id}/accept` (donne le droit comme ci-dessus) et `/refuse`. Demande
déjà traitée : `409 ALREADY_DECIDED`.

### Vérification sur la caisse

- On choisit le responsable dans la liste, puis il tape son PIN. La caisse calcule l'empreinte et la compare à celle de la liste.
- Après 3 PIN faux de suite sur la caisse, plus aucun essai n'est possible pendant 1 minute.
- Ce contrôle est fait par la caisse seule. Quelqu'un qui accède aux données du poste peut lire les empreintes et chercher les PIN hors de la caisse. Ce risque est accepté et détaillé dans `docs/SECURITE.md`. Il est réduit par un PIN de 6 chiffres, le nombre d'itérations et le suivi des `approved_by` au back-office.

## 12. Back-office (proposition 0.8)

Routes utilisées par l'application web de gestion (`back-office/`), servies par `server/`. La caisse ne les appelle pas. Mêmes conventions qu'au §1 (centimes, dates ISO, erreurs). Toutes demandent un token d'un `admin` ou d'un `manager` (sinon `403 FORBIDDEN`) :

- `admin` : tous les magasins ; seul à gérer les utilisateurs, les magasins, les caisses, la balance et les réglages ;
- `manager` : ses magasins (ventes, stock, sessions, clients) et le catalogue, commun à tous les magasins.

Un `store_id` hors des magasins de l'utilisateur → `403 FORBIDDEN`. Les listes datées prennent `from` (inclus) et `to` (exclu) en ISO 8601 : 30 derniers jours par défaut, 400 jours au plus (`400 INVALID_PERIOD`). Les listes longues prennent `limit` (500 au plus) et `offset`.

### `POST /api/auth/logout`

Révoque le token envoyé. Réponse `204`. Ouvert à tous les rôles.

### Session et réglages

| Route | Rôle |
|---|---|
| `GET /api/admin/me` | Utilisateur, ses magasins (adresse, ICE, caisses), réglages. |
| `GET /api/admin/settings` · `PUT` (admin) | `tva_rates` (entiers 0-100, sans doublon) et `timezone` (par défaut `Africa/Casablanca`). Un taux encore porté par un article ne peut pas être retiré (`422 RATE_IN_USE`). |

### Tableau de bord et rapports

| Route | Rôle |
|---|---|
| `GET /api/admin/dashboard?store_id&from&to&year` | Rapport de la période, résumé de la période précédente de même durée, alertes de stock, sessions ouvertes avec leurs attendus, nombre d'opérations signalées (prix différent du catalogue, autorisation douteuse, vente reçue après la clôture, attendus différents à la clôture), clients qui doivent de l'argent, `images` (0.35 : photo par id d'article, pour les meilleurs articles et le stock bas) et `overview` (ci-dessous). |
| `GET /api/admin/counters?store_id` (0.28) | Compteurs du menu, sans période : opérations à vérifier, alertes de stock, ventes hors stock à régulariser, arrivages à rattacher, droits demandés depuis la caisse, demandes de compte (administrateur). |
| `GET /api/admin/reports?store_id&from&to` | Rapport : résumé (ventes, retours, net HT/TVA/TTC, panier moyen, annulations, remises, crédit accordé, marge si chaque article a un prix d'achat), par jour et par heure (fuseau des réglages), par moyen de paiement, article, catégorie, caissier, magasin, et par taux de TVA (retours déduits). |

Les ventes annulées sont comptées à part. Le montant d'un article vendu est son payé (§7, remise globale répartie).

`overview` (proposé, tableau de bord sur le modèle de Falcon POS), pour les magasins demandés :

- `totals` depuis le début : `purchases_due` (factures d'achat − règlements fournisseurs), `sales_due` (crédit des ventes − crédit des retours − règlements clients, 0 au moins), `sales` (ventes nettes TTC : ventes encaissées − retours), `expenses` ;
- `today_totals` pour la journée locale `today` : `purchases` (factures datées du jour), `received` (payé à la caisse hors crédit − rendu aux retours + règlements de dettes), `sales` (nettes), `expenses` ;
- `counts` : clients, fournisseurs actifs, factures d'achat, ventes encaissées ;
- `monthly` : `{ year, months: [{ month: "AAAA-MM", sales, purchases, expenses }] }`, 12 mois de l'année `year` (année en cours par défaut), mois bornés dans le fuseau des réglages ;
- `period` : achats et dépenses datés de la période, dépenses par catégorie ;
- `recent_products` : les 8 articles créés en dernier (`added_at`).

### Catalogue et stock

| Route | Rôle |
|---|---|
| `GET /api/admin/products?search&status&category_id` | Articles avec `cost_price` (prix d'achat, centimes, ou `null`) et `stock_by_store`. |
| `GET /api/admin/products/{id}` | Article et ses 100 derniers mouvements de stock. |
| `POST /api/admin/products` · `PUT /api/admin/products/{id}` | Code unique (`409 CODE_TAKEN`), code-barres unique (`409 BARCODE_TAKEN`), taux de TVA des réglages, unité `unit` ou `kg`. Passage de `unit` à `kg` (0.11) refusé (`422 UNIT_CHANGE_REFUSED`, le message dit quoi faire) si l'article a déjà été vendu (ses ventes passées sont en pièces : créer un nouvel article au kg et désactiver l'ancien), s'il a du stock (5 pièces deviendraient 5 kg : le recompter à 0 d'abord) ou s'il est relié à BreakLine (qui compte en pièces). De `kg` à `unit` : stock en pièces entières. Un article n'est jamais supprimé : il est désactivé (`active: false`), et les caisses le retirent à leur synchronisation (§3). |
| `POST /api/admin/products/bulk` | `{ ids, set }` : `category_id`, `brand_id`, `tva_rate`, `active` et (0.11) `unit: "kg"`, passage groupé à la vente au kg (fruits, légumes) ; tout ou rien : un seul article refusé → `422 UNIT_CHANGE_REFUSED` avec `details.refused` (`id`, `code`, `name`, `reason`). Réponse `{ updated }`. |
| `GET/POST /api/admin/categories` · `PUT/DELETE …/{id}` | Idem pour les marques (`/brands`). Suppression refusée si des articles l'utilisent (`409 IN_USE`). |
| `GET /api/admin/stock-moves?store_id&product_id&kind&from&to` | Mouvements : `sale`, `refund`, `cancel` (automatiques) et `receipt`, `adjustment`, `inventory`. |
| `POST /api/admin/stock-moves` | `{ store_id, kind, note, lines: [{ product_id, quantity, unit_cost? }] }`, tout ou rien. `receipt` : quantité reçue (> 0), `unit_cost` met à jour le prix d'achat. `adjustment` : quantité ± avec motif obligatoire (`400 NOTE_REQUIRED`). `inventory` : quantité comptée, le stock y est mis. Quantité entière à la pièce, 3 décimales au kg. |

Toute modification d'un article ou de son stock change son `updated_at` : les caisses le reçoivent à leur synchronisation suivante.

BreakLine (0.10) : les articles portent `source` (`breakline`, `linked` ou `null`) et `breakline_id`. Pour un article
`breakline` ou `linked`, changer `name`, `price_ttc`, `category_id` ou `image_url` donne `409 BREAKLINE_MANAGED`.

| Route | Rôle |
|---|---|
| `GET /api/admin/breakline/status` | `{ enabled, auth, pending, dropped, products_pending, products_dropped, problem, last_sync_at }` (`{ enabled: false }` sans connexion). |
| `GET /api/admin/breakline/dropped` | 50 derniers articles et mouvements refusés, avec la raison. |
| `POST /api/admin/breakline/retry` | Remet les refusés en file et relance la synchro : `{ products, movements }`. |
| `POST /api/admin/products/{id}/breakline` | `{ is_online }` : met un article du POS en file (`202`) ; `422 BREAKLINE_REFUSED` (au poids, inactif, déjà relié), `409 BREAKLINE_DISABLED`. |

Fiche officielle (back-office seulement, pas la caisse) : ce que les bases publiques Open Food Facts, Open Beauty Facts
et Open Products Facts savent du code-barres d'un article, demandé à BreakLine (`GET /api/pos/official/`), avec les prix
relevés par Open Prices **pour information** (jamais appliqués). Rien n'est remplacé tout seul : le back-office montre la
fiche à côté de l'article, chaque information a son bouton « Utiliser » (nom et catégorie par `PUT /api/admin/products/{id}`).

| Route | Rôle |
|---|---|
| `GET /api/admin/products/{id}/official?refresh=1` | `{ code, lookable, available, sheet, prices, fetched_at, uses }` (`uses` : retours possibles par champ, `{ previous, previous_label, applied, at, revertible }`). `lookable: false` : code maison ou étiquette de balance (jamais cherché). `sheet` : `{ name, brand, quantity, image_url, category_hint, source, description, ingredients, allergens[], nutriscore, origins, labels[] }` ou `null`. `prices` : `[{ amount_cents, currency, date, place }]`, 5 au plus. Fiche gardée 30 jours (7 si introuvable) ; `refresh=1` la redemande. |
| `POST /api/admin/products/{id}/official-photo` | Permission `catalog.photo`. La photo officielle (hôtes Open … Facts seulement, 3 Mo au plus) devient la photo de l'article, comme un envoi (`PUT /api/admin/photos/{key}`), mais l'ancienne photo est **gardée** (fichier compris) pour un retour. Réponse : `{ product_id, status, image_url, at, uses }`. `404 NO_OFFICIAL_PHOTO`, `502 OFFICIAL_PHOTO_FAILED`. |
| `POST /api/admin/products/{id}/official-use` | `{ "field": "name" \| "category" }`, permission `catalog.edit`. Reprend le nom de la fiche officielle, ou la catégorie du magasin qui porte le nom proposé. La valeur d'avant est gardée (table `official_uses`) ; un deuxième « Utiliser » garde la toute première. Réponse : `{ product_id, name, category_id, image_url, uses }`. `404 NO_OFFICIAL_SHEET` / `NO_MATCHING_CATEGORY`, `409 BREAKLINE_MANAGED`. |
| `POST /api/admin/products/{id}/official-revert` | `{ "field": "name" \| "category" \| "photo" }` (photo : `catalog.photo`, sinon `catalog.edit`). Revient à la valeur d'avant le « Utiliser » (photo datée de maintenant : BreakLine la reprend). `404 NOTHING_TO_UNDO` ; `409 CHANGED_SINCE` si la valeur a été changée depuis (jamais d'écrasement silencieux), `409 CATEGORY_GONE`. Une photo changée autrement (envoi, suppression, adresse) efface la possibilité de retour et le fichier gardé. |
| `GET /api/admin/official-names` | `{ product_id: nom officiel }` des articles actifs dont le nom officiel (fiche déjà gardée) diffère du leur : repère ✨ de la liste. Le serveur remplit ces fiches lentement en arrière-plan (un code toutes les 30 s). |

### Inventaires (proposé, 0.12)

Une feuille de comptage par magasin (une seule ouverte à la fois), remplie au fil du comptage, puis validée. Le stock
théorique d'un article (`expected`) est celui du moment où on le compte pour la première fois : à la validation, l'écart
`counted − expected` est appliqué au stock du jour (mouvement `inventory`, jamais sous 0). Les ventes faites pendant
l'inventaire ne créent donc pas de faux écart. Quantités en unités (3 décimales au kg).

| Route | Rôle |
|---|---|
| `GET /api/admin/inventories` | 100 derniers inventaires des magasins de l'utilisateur. |
| `POST /api/admin/inventories` | `{ store_id, name, category_id? }` (sans `category_id` : tout le magasin). `400 NAME_REQUIRED`, `422 UNKNOWN_REFERENCE`, `409 INVENTORY_OPEN` (un inventaire est déjà en cours). `201` : l'inventaire. |
| `GET /api/admin/inventories/{id}` | `{ inventory, rows }`. Chaque ligne : `product_id`, `code`, `barcode` (ou `null`), `breakline` (article relié), `name`, `name_ar`, `unit`, `cost_price`, `category_name`, `active`, `stock`, `counted`, `expected`, `delta`, `counted_at`, `counted_by_name`. |
| `PUT /api/admin/inventories/{id}/counts/{product_id}` | `{ counted }` : quantité comptée (remplace) ; `null` efface le comptage. `400 INVALID_QUANTITY`. |
| `POST /api/admin/inventories/{id}/scan` | Comptage à la douchette, voir ci-dessous. |
| `POST /api/admin/inventories/{id}/validate` | `{ zero_uncounted? }` : applique les écarts ; avec `true`, les articles du périmètre non comptés sont mis à 0. |
| `POST /api/admin/inventories/{id}/cancel` | Comptages abandonnés, stock inchangé. |

Inventaire terminé (validé ou annulé) : `409 INVENTORY_CLOSED` sur toute modification.

**`POST /api/admin/inventories/{id}/scan`** : `{ barcode, quantity?, product_id? }`

- Chaque scan **ajoute** `quantity` pièces (1 par défaut ; entier non nul, 10 000 au plus en valeur absolue) au comptage
  de l'article. Une quantité négative corrige un scan de trop ; le comptage ne devient jamais négatif (`400 INVALID_QUANTITY`).
- Le code est cherché parmi les articles actifs. Un code déjà enregistré est reconnu tel quel ; un code nouveau doit
  être valide (`400 INVALID_BARCODE`, mêmes règles qu'à la caisse).
- Code inconnu sans `product_id` : `404 UNKNOWN_BARCODE`, `details: { barcode }`. Avec `product_id` (article actif sans
  code-barres), le code lui est **associé** puis le scan est compté, dans la même transaction. `409 BARCODE_ALREADY_SET` si
  l'article a déjà un code, `409 BARCODE_TAKEN` si le code est celui d'un autre article.
- `422 SCALE_LABEL` : étiquette de la balance (préfixe d'une règle du magasin) ; `422 WEIGHED_ITEM` : article au kg, à
  peser et saisir dans la feuille.
- Réponse : `{ row, associated, outside_scope, breakline_note? }`. `row` : la ligne de la feuille à jour ;
  `outside_scope` : article hors du rayon de l'inventaire (compté quand même) ; `breakline_note` : le code n'est
  enregistré qu'au POS pour un article relié à BreakLine (BreakLine n'a pas de route pour changer un code).

### Précommande livrée en chambre (proposé, 0.12)

`GET /api/breakline/orders/:code` renvoie en plus :

- `delivery_fee_ttc` (centimes) : frais de livraison de la commande, 0 pour un retrait au magasin ;
- `warning` : pour une livraison, le bâtiment, la chambre, le livreur et la consigne d'encaissement.

La caisse ajoute `delivery_fee_ttc` aux frais supplémentaires du ticket (`other_charges`) quand la commande entre au
panier, et les retire si le retrait est annulé. Les frais n'ont pas de stock. Le ticket se met sur le compte client du
livreur (paiement `credit`) ; le livreur le règle au retour par un paiement de compte client.

En échange B2B (`BREAKLINE_MODE=mirror`), l'`item_id` d'une ligne est l'id de l'article au POS quelle que soit son
origine, et un article au kg pesé compte comme pris même s'il pèse un peu moins que commandé.

### Ventes hors stock (0.11)

| Route | Rôle |
|---|---|
| `PUT /api/admin/stores/{id}/stock-policy` | `{ allow_out_of_stock }` (booléen, sinon `400 INVALID_DATA`). Administrateur, ou responsable de ce magasin (`403` sinon). Réponse : le magasin. |
| `GET /api/admin/out-of-stock?store_id&status&from&to` | Lignes vendues sans stock : `status=open` (défaut, toutes celles à régulariser, sans limite de date ; avec `from`/`to`, sur la période), `resolved` ou `all` (sur la période). `{ total, rows }`, chaque ligne : `id`, `sale_id`, `sale_number`, `line_index`, article (`product_id`, `code`, `name`, `unit`), magasin (`store_id`, `store_name`), `quantity` et `stock_after` (stock du magasin juste après la vente, `null` si l'article est inconnu) en kg ou pièces, `stock_now`, `flagged_by_pos` (marquée par la caisse ou constatée par le serveur), caissier (`cashier_id`, `cashier_name`), `created_at` (heure de la vente), `resolved_at`, `resolved_by_name`, `resolved_note`. |
| `POST /api/admin/out-of-stock/{id}/resolve` | `{ note? }` : ligne régularisée (stock recompté ou corrigé), elle sort de la liste. Idempotent. Ligne inconnue ou d'un autre magasin : `404`. Une vente annulée (§5) régularise d'office ses lignes (`resolved_note` : « Vente annulée »). |

Le tableau de bord compte les lignes encore à régulariser dans `warnings.out_of_stock`.

### Ventes par article (0.11)

| Route | Rôle |
|---|---|
| `GET /api/admin/reports/products?store_id&from&to&category_id&product_id` | Ventes par article de la période (`from` inclus, `to` exclu), ventes annulées exclues, retours déduits **le jour du retour**. `{ period, previous, totals, rows, daily }`. `totals` : `ttc`, `quantity_unit` (pièces), `quantity_kg`, `tickets`, `products` ; pièces et kg ne sont jamais additionnés. `previous` : `{ from, to, totals }`, période précédente de même durée. Chaque ligne : `product_id`, `code`, `name`, `category_id`, `category_name`, `unit`, `quantity` (nette des retours), `sold_quantity`, `refunded_quantity`, `ttc` (après remises de ligne et part de la remise globale), `tickets`, `share` (part du CA, pour mille), `previous_quantity`, `previous_ttc`. Triées par CA décroissant ; un article vendu seulement pendant la période précédente figure à 0. `category_id` filtre les lignes et les totaux. Avec `product_id`, `daily` donne `[{ day, quantity, ttc }]` pour chaque jour local (fuseau des réglages, découpage à minuit) de la période, sinon `null`. Identifiant invalide : `400 INVALID_DATA`. |

Dans `GET /api/admin/reports` (0.11), `by_product[]` porte `unit` et `by_category[]` donne `quantity_unit` et `quantity_kg` à la place de `quantity` (qui additionnait pièces et kg).

### Ventes, retours, sessions

| Route | Rôle |
|---|---|
| `GET /api/admin/sales?store_id&from&to&status&due&warning&customer_id&cashier_id&session_id&search` | Ventes avec payé, dû, déjà remboursé et signalements ; totaux de la sélection. `due=1` : ventes à crédit. Avec `session_id`, toutes les ventes de la session, sans filtre de date. |
| `GET /api/admin/sales/{id}` | Vente (format §5), magasin, caisse, client, noms du caissier et du responsable, annulation, retours. |
| `GET /api/admin/refunds?store_id&from&to` | Retours avec la vente d'origine et le motif. |
| `GET /api/admin/cash-sessions?store_id&status&from&to` · `GET …/{id}` | Sessions avec attendus recalculés par l'API, comptages, écarts, mouvements d'espèces. |
| `POST /api/admin/cash-sessions/{id}/force-close` | §8 point 7 : `{ note }` obligatoire. La session est clôturée sans comptage et marquée `forced`. Une caisse qui envoie encore des ventes de cette session les voit acceptées avec `session_closed: true` (§5). |

L'annulation d'une vente passe par la route du §5 (`POST /api/sales/{id}/cancel`). Le back-office montre qui l'a autorisée.

### Clients et règlements

| Route | Rôle |
|---|---|
| `GET /api/admin/customers?search&due` | Clients avec reste dû (`balance`), achats et dernier passage. |
| `GET /api/admin/customers/{id}` | Client, reste dû, ventes, retours, règlements. |
| `POST /api/admin/customers` · `PUT …/{id}` | Mêmes contrôles qu'au §4. §8 point 6 proposé : matricule unique (`409 MATRICULE_TAKEN`). |
| `POST /api/admin/customers/{id}/payments` | Règlement d'une dette : `{ id?, store_id, method, amount, note }`, `method` ∈ `cash`, `card`, `mobile`. Idempotent par `id` (UUID). Jamais plus que le reste dû (`422 PAYMENT_EXCEEDS_BALANCE`). |

Reste dû = crédit des ventes non annulées − crédit rendu par les retours − règlements (back-office et caisse, §4).

### Fournisseurs, factures d'achat, dépenses (proposé)

Jours au format `AAAA-MM-JJ` (fuseau des réglages), jamais dans le futur (le lendemain est toléré), pas avant 2000. Les listes datées filtrent sur ce jour à partir de `from`/`to`. Moyens de règlement : `cash`, `card`, `transfer`, `cheque`. Montants jusqu'à 10 millions de DH.

| Route | Rôle |
|---|---|
| `GET /api/admin/suppliers?search&due` · `GET …/{id}` | Fournisseurs avec, pour les magasins de l'utilisateur, nombre de factures, total acheté, réglé, reste dû (`due`), date du dernier achat. Détail : ses 500 dernières factures. `due=1` : ceux à qui on doit. |
| `POST /api/admin/suppliers` · `PUT …/{id}` | `{ name, phone?, email?, address?, ice?, note?, active? }`. Nom unique sans tenir compte des majuscules (`409 DUPLICATE`), téléphone de 6 à 15 chiffres, ICE de 15 chiffres. Un fournisseur n'est jamais supprimé : il est désactivé. |
| `GET /api/admin/purchases?store_id&supplier_id&from&to&due&search` | Factures d'achat (numéro, référence du fournisseur, total, réglé, reste dû) et totaux de la sélection. |
| `GET /api/admin/purchases/{id}` | Facture, lignes (article, quantité, prix d'achat unitaire, total), règlements. |
| `POST /api/admin/purchases` | `{ id?, supplier_id, store_id, invoice_date, invoice_ref?, note?, lines: [{ product_id, quantity, unit_cost }], payment?: { amount, method, paid_on? } }`. Idempotent par `id` (UUID) : renvoyée telle quelle avec `status: "duplicate"`. Numéro `ACH-000001` attribué par l'API. Total d'une ligne = arrondi au centime de quantité × `unit_cost`. Tout ou rien : la marchandise entre en stock (mouvement `receipt` avec `ref_id` = la facture), un `unit_cost` > 0 devient le prix d'achat de l'article. Erreurs : `422 SUPPLIER_UNKNOWN`, `422 PRODUCT_UNKNOWN`, `400 INVALID_QUANTITY`, `422 PAYMENT_EXCEEDS_DUE`. |
| `POST /api/admin/out-of-stock/{id}/resolve` avec `counted` (0.14) | Étagère recomptée : le stock devient `counted` (mouvement `inventory`, `ref_id` = la ligne), et toutes les lignes ouvertes de l'article dans ce magasin sont régularisées. Réponse `{ id, status, resolved, stock, before }`. Sans `counted` : comme avant (la ligne seule). La validation d'un inventaire régularise aussi les lignes vendues avant le comptage de l'article. |
| `GET /api/admin/reports/breakline?store_id&from&to` (0.14) | Apport de BreakLine : ventes qui encaissent un retrait de précommande (`breakline_order`) comparées au comptoir. `breakline` : `orders`, `net_ttc`, `share` (% du CA du magasin), `average_per_order`, `ordered_ttc` (articles commandés en ligne), `extra_ttc` et `orders_with_extra` (achats ajoutés au comptoir au moment du retrait), `fees_ttc`, `refunds_ttc`, `discounts`, `margin`, `margin_rate`, `cost_coverage` (% du CA des articles qui a un prix d'achat ; marge sur les articles, hors frais). `counter` : `sales_count`, `net_ttc`, `average_basket`, `margin`, `margin_rate`, `cost_coverage`. `by_day` (BreakLine et comptoir), `top_products` (20, marge `null` sans prix d'achat). |
| `GET /api/admin/overdue?store_id` (0.14) | `{ hours: 48, out_of_stock: { count, oldest }, receptions: { count, oldest } }` : éléments à régulariser de plus de 48 h, affichés en haut de chaque page du back-office tant qu'ils ne sont pas traités. |
| `GET /api/admin/breakline/check` · `POST …` (0.14) | Contrôle de concordance POS ↔ BreakLine (même analyse que `npm run breakline:check`), lancé seul chaque nuit à 3 h (heure du magasin) ou à la demande (`POST`). Les articles en écart de stock, de prix ou absents chez BreakLine sont remis dans la file du miroir (valeurs absolues). Réponse `{ last }` : `at`, `trigger` (`nuit`/`manuel`), `ok`, `error?`, `checked`, `stock_mismatches`, `price_gaps`, `missing_remotely`, `requeued`, `samples`, `findings`. Mode miroir avec clé d'API seulement (`409 CHECK_UNAVAILABLE`). |
| `GET /api/admin/receptions?store_id&status` (0.14) | Arrivages saisis à la caisse, avec leurs lignes (article, quantité, prix d'achat connu). `status=open` (défaut) : tous ceux à rattacher, sans limite de date ; `linked`, `closed` ou `all` : sur la période `from`/`to`. |
| `POST /api/admin/receptions/{id}/close` (0.14) | Clôture sans facture, `{ note }` obligatoire (`400 NOTE_REQUIRED`). Le stock ne bouge pas. Déjà rattaché ou clôturé : `409 RECEPTION_NOT_OPEN`. |
| `POST /api/admin/purchases` avec `reception_ids` (0.14) | Jusqu'à 20 arrivages ouverts du même magasin (`422 RECEPTION_UNKNOWN`, `409 RECEPTION_NOT_OPEN`). Leur marchandise est déjà en stock : pour chaque article, seul l'écart quantité facturée − quantité reçue bouge le stock (mouvement `adjustment`) ; un article reçu mais absent de la facture en sort. Les arrivages passent à `linked` ; le détail de la facture les liste (`receptions`). |
| `POST /api/admin/purchases/{id}/payments` | `{ id?, amount, method, paid_on?, note? }`. Idempotent par `id`. Jamais plus que le reste dû (`422 PAYMENT_EXCEEDS_DUE`, `details.due`). |
| `GET /api/admin/expenses?store_id&category&from&to` | Dépenses, total, total par catégorie. |
| `POST /api/admin/expenses` | `{ id?, store_id, category, amount, method, spent_on, note? }`, idempotent par `id`. `category` ∈ `rent`, `electricity`, `water`, `salaries`, `transport`, `supplies`, `maintenance`, `taxes`, `other` ; `other` exige une note (`400 NOTE_REQUIRED`). |
| `DELETE /api/admin/expenses/{id}` | Dépense saisie par erreur. Réponse `204`. |

Une facture d'achat ne se modifie ni ne se supprime : une erreur se corrige par un ajustement de stock (motif obligatoire). Les règlements fournisseurs et les dépenses payés en espèces ne sortent pas du tiroir d'une caisse : ils ne changent pas les attendus des sessions (§9).

### Rôles et permissions (admin, 0.18 proposé)

Réservées à l'administrateur (`403` pour les autres, permission `backoffice.permissions`, non délégable). Rôles
système : `admin` (Administrateur, toujours tout), `manager` (Responsable), `cashier` (Caissier). Ordre d'application :
exception de la personne pour ce magasin > exception de la personne (tous ses magasins) > son rôle > refusé. Les codes
`backoffice.users`, `backoffice.permissions`, `backoffice.test_reset` et `store.all` restent à l'administrateur et ne se
délèguent pas (`422 NOT_DELEGABLE`).

| Route | Rôle |
|---|---|
| `GET /api/admin/permissions/catalog` | `{ levels, domains, permissions: [{ code, label, domain, limits, delegable, pos }] }`. `pos` (0.19) : où la permission agit à la caisse, ou `null`. |
| `GET /api/admin/roles` · `GET /api/admin/roles/{id}/permissions` | Rôles (`id`, `name`, `system`) et leurs permissions (code → `{ level, limits }`). |
| `PUT /api/admin/roles/{id}/permissions` | `{ permissions: { code: { level, limits } } }` : les codes donnés changent, les autres restent. Le rôle `admin` ne se modifie pas (`422 ROLE_LOCKED`). Code inconnu `400 UNKNOWN_PERMISSION`, niveau `400 INVALID_LEVEL`, limite non prévue pour ce code ou hors bornes `400 INVALID_LIMITS`. Tout ou rien. |
| `GET /api/admin/users/{id}/permissions` | `role_id`, `exceptions` (`[{ code, store_id, level, limits }]`, `store_id` `null` = tous ses magasins), `permissions` qui s'appliquent, `store_overrides` par magasin. |
| `PUT /api/admin/users/{id}/permissions` | `{ exceptions: [...] }` remplace toutes ses exceptions (500 au plus ; `[]` les retire). Magasin inconnu `422 UNKNOWN_REFERENCE`, même code deux fois pour le même magasin `400 DUPLICATE`, administrateur `422 ROLE_LOCKED`. |

`GET /api/admin/me` renvoie aussi `permissions` (code → `{ level, limits }`).

#### Opérations à vérifier (0.18 proposé)

Permission `backoffice.review` (par défaut : `admin` et `manager`). Une opération faite seul par quelqu'un dont le niveau
est `allow_review` (vente avec remise au-delà du plafond, vente hors stock, crédit client, retour, annulation, sortie de
caisse, écart de clôture, article ou code-barres créé, arrivage, opération du back-office…) n'est jamais refusée : elle
s'ajoute à cette liste.

| Route | Rôle |
|---|---|
| `GET /api/admin/reviews?status=open\|done\|all&store_id=` | `{ total, rows: [{ id, code, label, store_id, store_name, user_id, user_name, ref, summary, created_at, reviewed_at, reviewed_by_name }] }`, plus récentes d'abord. `open` par défaut. Limitée aux magasins de l'utilisateur (une ligne sans magasin est visible de tous les contrôleurs). |
| `POST /api/admin/reviews/done` | `{ ids: [uuid, …] }` (1 à 500) : marque vues ; renvoie `{ done }` (celles qui étaient encore ouvertes). |

Tableau de bord : `warnings.review`, nombre d'opérations encore à vérifier.

### Utilisateurs, magasins, balance (admin)

| Route | Rôle |
|---|---|
| `GET/POST /api/admin/users` · `PUT …/{id}` | Identifiant unique, mot de passe de 8 caractères au moins, rôle, magasins (au moins un pour `manager` et `cashier`), `active`. §8 point 10 proposé : `pin` de 6 chiffres fixé ici, pour `admin` et `manager` seulement ; `null` le retire. Un mot de passe changé ou un compte désactivé coupe ses connexions. Il reste toujours un administrateur actif. |
| `GET/POST /api/admin/stores` · `PUT …/{id}` | Nom, adresse et ICE (15 chiffres) du ticket, seuil d'écart de clôture, plafonds de remise du caissier (§2), `active`. |
| `POST /api/admin/stores/{id}/registers` · `PUT /api/admin/registers/{id}` | Caisses du magasin. Une caisse avec une session ouverte ne peut pas être désactivée. |
| `PUT /api/admin/stores/{id}/barcode-rules` | `{ rules }` au format du §3, contrôlées : code article d'au moins 1 chiffre, aucun préfixe début d'un autre. |

