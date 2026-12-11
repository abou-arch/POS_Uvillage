# POS_Uvillage — consignes de travail

- On travaille sur la branche `esaie`. La production (VPS) déploie automatiquement la branche `Abou` à chaque push.
- Accord permanent du propriétaire : une fois une étape terminée et poussée sur `esaie`, la pousser aussi sur `Abou`
  (mise en production) sans redemander, à condition que `npm test` passe dans `server/` (et `npm run build` et
  `npm test` dans `back-office/` et `pos-caisse/` s'ils sont touchés). Uniquement en avance rapide
  (`git push origin esaie:Abou`) ; si `Abou` a des commits qu'`esaie` n'a pas, s'arrêter et demander.
- Pas de pull request sauf demande explicite.
- Montants en centimes entiers, interface en français, pas de nouvelle dépendance, des tests pour toute logique métier.
- Commits en français, dans le style du dépôt (« Partie : ce qui change »).
