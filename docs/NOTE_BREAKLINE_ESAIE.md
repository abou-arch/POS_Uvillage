# Note pour Esaie : stock BreakLine et beta « Supérette 2.0 »

8 décembre 2026. Le contrat de la caisse passe en **version 0.11, approuvée** :
[pos-caisse/docs/API_CONTRACT.md](../pos-caisse/docs/API_CONTRACT.md). Cette note résume ce qui touche BreakLine et ce
qu'on attend de toi.

## 1. La décision : le stock de BreakLine ne descend jamais sous 0

Pour la beta, la caisse peut maintenant **vendre un article au-delà de son stock connu** (option « vente hors stock »,
activée tant que l'inventaire n'est pas fait). Exemple : BreakLine affiche 1 paquet, le caissier en passe 3 parce qu'ils
sont bien sur l'étagère. Côté POS, le stock devient −2 et la ligne part dans « Ventes hors stock à régulariser ».

**Côté BreakLine, pas de stock négatif.** Il reste à décider comment BreakLine traite ce mouvement.

## 2. Ce que le POS envoie (rien ne change)

`POST /api/pos/stock-movements/`, par lots de 100 au plus :

```json
{ "movements": [ { "key": "…uuid…", "item_id": "…id BreakLine…", "delta": -3 } ] }
```

- `delta` en **pièces**, négatif pour une vente, positif pour un retour, une annulation ou une réception.
- `key` unique : un mouvement renvoyé (réponse perdue, coupure) doit répondre `duplicate` et ne pas compter deux fois.
- Réponse attendue par mouvement : `applied` ou `duplicate`. **Toute autre réponse fait abandonner le mouvement** par le
  POS (il apparaît dans « refusés » au back-office, Réglages → Connexion BreakLine).
- Les articles vendus **au kg** ne sont jamais envoyés (BreakLine compte en pièces), ni leurs mouvements.

## 3. Le problème si BreakLine refuse le mouvement

Si BreakLine répond `rejected` (« stock insuffisant ») au `delta: -3` :

| | Étagère | BreakLine | POS après la synchro suivante |
|---|---|---|---|
| Avant | 3 | 1 | 1 |
| Après la vente | 0 | **1** (mouvement refusé) | **1** (le POS reprend le stock de BreakLine) |

BreakLine continue de proposer en précommande un paquet qui n'existe plus, et le POS aussi affiche 1. Les deux stocks
sont faux jusqu'au prochain inventaire.

## 4. Solutions proposées

### Solution A (recommandée) : BreakLine applique le mouvement et s'arrête à 0

Pour un mouvement négatif qui ferait passer le stock sous 0 :

1. l'appliquer quand même, avec un plancher à 0 : `stock = max(0, stock + delta)` ;
2. répondre **`applied`** (comme d'habitude), en ajoutant si possible, à titre d'information :
   `"stock_quantity": 0` (stock après le mouvement) et `"shortfall": 2` (pièces vendues au-delà du stock) ;
3. garder l'idempotence par `key` ;
4. ne jamais refuser un mouvement de vente pour stock insuffisant : la vente a déjà eu lieu au magasin.

| | Étagère | BreakLine | POS après la synchro suivante |
|---|---|---|---|
| Avant | 3 | 1 | 1 |
| Après la vente de 3 | 0 | **0** | **0** |

- Travail côté BreakLine : une ligne dans le traitement de `stock-movements` (plancher + réponse `applied`).
- Travail côté POS : aucun. `shortfall`, s'il est renvoyé, pourra s'afficher au back-office plus tard.
- Avantage : BreakLine connaît son stock exact au moment du mouvement (précommandes comprises), il est le seul à
  pouvoir faire le calcul juste. Plus de précommande possible sur un article épuisé.
- Limite : les pièces vendues au-delà du stock ne sont pas « dues » à BreakLine. Si un retour arrive ensuite, le stock
  remonte de 1 ; l'inventaire corrige l'écart éventuel (le POS garde la ligne « à régulariser »).

### Solution B : BreakLine garde le refus, le POS n'envoie que la part jusqu'à 0

BreakLine ne change rien (`rejected` si le stock deviendrait négatif). Le POS coupe lui-même le mouvement : avec
1 pièce connue chez BreakLine, il envoie `-1` au lieu de `-3` et garde les 2 autres comme « à régulariser ».

- Travail côté BreakLine : aucun.
- Travail côté POS : calculer la part envoyable d'après le dernier stock BreakLine connu (relu toutes les 15 s),
  et, si BreakLine refuse quand même, renvoyer avec le stock relu.
- Limite : le POS ne connaît pas le stock exact de BreakLine au moment de l'envoi (une précommande peut arriver entre
  deux synchros). Il faut parfois deux allers-retours, et un mouvement peut rester faux si le stock change entre les deux.

### Solution C : BreakLine refuse, mais renvoie son stock actuel

Variante de B, plus sûre : en cas de refus, BreakLine répond `rejected` **avec** `"stock_quantity": 1`. Le POS renvoie
aussitôt un mouvement de `-1` (nouvelle `key`), et garde le reste « à régulariser ».

- Travail côté BreakLine : ajouter `stock_quantity` à la réponse de refus.
- Travail côté POS : rejouer le mouvement coupé à la valeur reçue.
- Limite : deux mouvements au lieu d'un, et toujours un petit risque si une précommande passe entre les deux.

### Ce que fait le POS aujourd'hui (à remplacer)

Un mouvement refusé est abandonné en entier (cas du § 3). C'est le comportement à corriger avec A, B ou C.
**Notre préférence : A.** Dis-nous laquelle tu retiens ; le POS sera adapté en conséquence pour B ou C.

## 5. Questions

1. Quelle solution retiens-tu (A, B ou C, § 4) ? Pour A, peux-tu ajouter `stock_quantity` et `shortfall` à la réponse ?
2. `stock_quantity` renvoyé par `GET /api/pos/items/` est-il déjà **net des précommandes réservées** ? Si oui, le
   plancher s'applique à ce stock disponible ; sinon, dis-nous lequel utiliser.
3. Quelle sera l'**adresse définitive** de BreakLine (fin de l'adresse ngrok), et à partir de quand ?
4. Le POS va passer sur un VPS Hostinger : il faudra une **clé d'API de caisse pour l'IP du VPS**
   (`python manage.py create_pos_key "Caisse" --ip <IP du VPS>`). Je t'envoie l'IP dès que le VPS est prêt.

## 6. Pour info

- Le serveur POS aura une route de surveillance `GET /api/health` (sans connexion, sans donnée du magasin), si tu veux
  vérifier qu'il répond.
- Le Maroc est revenu à GMT le 20 septembre 2026. Si BreakLine affiche ou calcule des heures avec
  `Africa/Casablanca`, vérifie que ta version de Python (ou du paquet `tzdata`) est à jour.
