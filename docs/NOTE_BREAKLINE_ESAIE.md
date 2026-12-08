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

## 4. Ce qu'on te demande : appliquer et s'arrêter à 0

Pour un mouvement négatif qui ferait passer le stock sous 0 :

1. **l'appliquer quand même, avec un plancher à 0** : `stock = max(0, stock + delta)` ;
2. répondre **`applied`** (comme d'habitude), en ajoutant si possible, à titre d'information :
   `"stock_quantity": 0` (stock après le mouvement) et `"shortfall": 2` (pièces vendues au-delà du stock) ;
3. garder l'idempotence par `key` ;
4. ne jamais refuser un mouvement de vente pour stock insuffisant : la vente a déjà eu lieu au magasin.

Résultat : BreakLine passe à 0 (plus de précommande possible), et le POS revient à 0 à la synchro suivante. La trace du
manque reste au POS dans « Ventes hors stock à régulariser », jusqu'au recomptage de l'article.

Les mouvements positifs (retours, annulations, réceptions) ne changent pas. Un retour fait après une vente « hors stock »
remonte le stock normalement ; l'inventaire corrige l'écart éventuel.

**Si tu préfères garder le refus**, dis-le : le POS devra alors n'envoyer que la part qui amène le stock à 0. C'est moins
fiable, parce que le POS ne connaît pas le stock exact de BreakLine au moment de l'envoi (précommandes en cours). Le
plancher côté BreakLine est la solution la plus sûre.

## 5. Questions

1. D'accord pour le plancher à 0 avec la réponse `applied` (§ 4) ? Peux-tu ajouter `stock_quantity` et `shortfall` ?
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
