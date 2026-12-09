# Sécurité de la caisse

## Audit du 8 décembre 2026 (serveur, caisse, back-office, déploiement)

| Gravité | Problème | Correction |
|---|---|---|
| Importante | Connexion : seul le compte se bloquait (5 échecs). On pouvait essayer tous les identifiants sans limite, et chaque essai coûte un hachage scrypt (saturation du processeur). | 30 échecs en 15 minutes depuis une même IP → `429 TOO_MANY_ATTEMPTS`, avant tout calcul. L'IP réelle vient du reverse proxy du même poste (`trust proxy` limité à `127.0.0.1`) : un `X-Forwarded-For` envoyé directement n'est pas cru. Mot de passe de plus de 200 caractères refusé sans calcul (`server/src/app.js`). |
| Importante | Outil de build de la caisse : `cross-spawn` (critique, injection de commande sous Windows) et `terser`. | `npm audit fix` (versions corrigées, aucune nouvelle dépendance). |
| Moyenne | En mode tunnel, le serveur est exposé sans Caddy : aucun en-tête de sécurité, réponses de l'API (clients, ventes) gardables en cache. | Le serveur envoie lui-même `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, HSTS en HTTPS, et `Cache-Control: no-store` sur `/api`. |
| Moyenne | Export CSV de la caisse : une cellule comme `-2+3+cmd|…` passait (formule exécutée à l'ouverture dans Excel). Côté back-office, les montants négatifs devenaient du texte. | Seul un nombre négatif simple (`-15,00`) est laissé tel quel, partout ailleurs l'apostrophe est ajoutée (caisse et back-office). |
| Faible | Fiche client du back-office : un responsable voyait aussi les ventes et retours du client dans les autres magasins. | Limité à ses magasins. |

Tests : `server/test/security.test.js`, `pos-caisse/src/lib/stats.test.ts`, `back-office/src/lib/lib.test.ts`.

**Restent ouverts (risques acceptés ou à décider)**

- `npm audit` de la caisse : 4 alertes modérées (`glob`, `minimatch`) dans `vite-plugin-pwa`, outil de build seulement,
  rien dans l'application livrée. La correction impose une version plus ancienne de `vite-plugin-pwa` : à revoir à sa
  prochaine version.
- Blocage d'un compte après 5 échecs : quelqu'un peut bloquer l'administrateur 15 minutes en se trompant exprès. La
  limite par IP le freine, sans l'empêcher depuis plusieurs adresses.
- Autorisations d'un responsable (annulation, sortie d'espèces, retour) : le PIN est vérifié par la caisse, qui doit
  marcher hors ligne. Un poste modifié peut envoyer l'identifiant d'un responsable sans son PIN. Pour une annulation,
  le serveur vérifie que c'est bien un responsable du magasin. Les autres opérations sont acceptées et signalées au
  back-office (voir plus bas).
- `cashier_id`, `opened_by`, `created_by` ne sont pas comparés à l'utilisateur du token : une vente faite hors ligne
  par le caissier précédent arrive avec le token du suivant. Ils n'ont pas d'effet sur l'argent, seulement sur les
  statistiques par caissier.

## Audit du 24 octobre 2026

Sur la caisse (étapes 0 à 6) et la fausse API. `npm audit` : 0 vulnérabilité.

## Corrigé

| Gravité | Problème | Correction |
|---|---|---|
| Importante | Identifiant et mot de passe de test préremplis dans la version de production. | Préremplis en développement seulement ; le build n'en contient plus (`src/components/Login.tsx`). |
| Importante | Aucune politique de sécurité du contenu (CSP) : un script injecté pouvait lire le token (localStorage) et les clients (IndexedDB) et les envoyer n'importe où. | CSP ajoutée au build : seuls les fichiers de la caisse s'exécutent, et le réseau ne va que vers l'API de `VITE_API_URL` (`vite.config.ts`). |
| Importante | Rien n'empêchait une API en `http` en production : mot de passe et token lisibles sur le Wi-Fi du magasin. | En production, la caisse refuse de démarrer si l'API n'est pas en `https` (sauf API sur le poste lui-même) et n'envoie rien (`src/api/client.ts`). |
| Importante | Fausse API ouverte à tout le réseau, avec des tokens qui se fabriquent à la main (`tok.u_1.x` = administrateur), des mots de passe en clair et les clients en lecture. | Elle n'écoute plus que le poste (`127.0.0.1`) ; `HOST=0.0.0.0` pour l'ouvrir volontairement. Elle ne doit jamais être déployée. |
| Moyenne | Les clients consultés (nom, téléphone, matricule) restaient sur le poste partagé sans limite de temps. | Effacés à la déconnexion ; ils se reconstituent au fil des recherches. Les ventes à envoyer et en attente restent : elles appartiennent à la caisse. |
| Faible | `store_id` non encodé dans l'URL du catalogue. | Encodé. |

## À poser à l'hébergement

Une balise meta ne peut pas tout faire : ces en-têtes HTTP sont à configurer sur le serveur qui sert la caisse.

- HTTPS partout, avec `Strict-Transport-Security: max-age=31536000`.
- `Content-Security-Policy: frame-ancestors 'none'` (ou `X-Frame-Options: DENY`) : la caisse ne doit pas pouvoir être intégrée dans une autre page.
- `X-Content-Type-Options: nosniff` et `Referrer-Policy: no-referrer`.
- `index.html` et `sw.js` servis avec `Cache-Control: no-cache`, pour que les mises à jour arrivent.
- Ne pas déployer `mock-api/`.

## Propositions pour l'API (à valider avant de modifier le contrat)

1. **Accès par magasin** : `store_id` (catalogue, ventes) doit faire partie des magasins de l'utilisateur du token, sinon `403`. Aujourd'hui, c'est la caisse qui envoie le magasin choisi.
2. **Prix contrôlés par le serveur** : l'API recalcule les totaux à partir des lignes, mais ne compare pas les prix unitaires au catalogue. Un poste modifié pourrait vendre à 0,01 DH. Comparer `unit_price_ttc` au prix du catalogue, en tolérant un prix qui vient de changer (ventes hors ligne ou en attente). Le plafond de remise d'un caissier est fixé depuis le contrat 0.6 (§2, §11) mais contrôlé par la caisse seule : l'API pourrait signaler une vente d'un caissier au-delà du plafond sans `approved_by`.
3. **Caissier** : `cashier_id` doit être cohérent avec l'utilisateur du token. Attention aux ventes faites hors ligne par un caissier et envoyées après la connexion du suivant : il faut accepter un caissier du même magasin.
4. **Tokens** : signés, à durée de vie limitée (un service), révocables. Une route `POST /api/auth/logout` permettrait d'invalider le token à la déconnexion.
5. **Connexion** : mots de passe hachés (bcrypt ou argon2), nombre de tentatives limité, même message d'erreur pour un identifiant ou un mot de passe faux.
6. **CORS** limité à l'adresse de la caisse.
7. **Clients** : recherche avec un minimum de caractères et un nombre de résultats limité, pour qu'on ne puisse pas lister toute la base.

## Connexion à BreakLine (serveur)

- Le serveur s'authentifie auprès de BreakLine avec une **clé d'API dédiée** (`Authorization: PosKey blpos_…`), créée
  côté BreakLine, gardée hachée là-bas, révocable et limitable à l'IP du serveur. Elle remplace le compte gérant
  (e-mail et mot de passe dans `.env`).
- La clé n'apparaît jamais dans les journaux, les erreurs gardées (`last_error`) ni les réponses de l'API ; une clé
  refusée donne « clé d'API refusée » sans la répéter.
- La caisse ne parle jamais à BreakLine : elle passe par le serveur (`GET /api/products/lookup`), qui nettoie la réponse
  (longueurs bornées, photos en `https` seulement) et n'attend pas plus de 6 s.
- Un caissier peut donner un code à un article qui n'en a pas, jamais remplacer un code existant ; chaque association
  est tracée dans le journal du serveur (utilisateur, article, code).

## Risques acceptés côté caisse

- **Token dans localStorage** : un script injecté pourrait le lire ; la CSP rend cela beaucoup plus difficile. Un cookie `HttpOnly` serait plus sûr mais demande de changer le contrat (authentification par cookie, CORS avec identifiants).
- **Données sur le poste non chiffrées** (IndexedDB) : catalogue, ventes à envoyer, ventes en attente avec leur client. C'est le prix du hors ligne ; la session Windows du poste doit être protégée par un mot de passe.
- **Pas de verrouillage automatique** : une caisse laissée ouverte reste utilisable. À décider : verrouiller après quelques minutes d'inactivité.
- **PIN des responsables vérifié sur le poste** (étape 6d, contrat 0.6, §11). Pour que l'autorisation marche hors ligne, l'API envoie à la caisse l'empreinte du PIN de chaque responsable du magasin (PBKDF2-SHA256, sel aléatoire, 600 000 itérations), jamais le PIN lui-même. Ce qu'il faut savoir :
  - L'empreinte est lisible dans IndexedDB (table `approvers`) par quelqu'un qui a accès au poste. Avec un PIN court, il peut la casser hors du poste en essayant toutes les combinaisons : 10 000 essais pour 4 chiffres, 1 000 000 pour 6 chiffres. Les itérations ralentissent chaque essai mais ne suffisent pas pour 4 chiffres.
  - Le blocage d'1 minute après 3 PIN faux est tenu par la caisse (localStorage) : il gêne un essai à la main au comptoir, pas quelqu'un qui efface les données du navigateur.
  - Hors ligne, la caisse garde la dernière liste reçue : un responsable retiré ou un PIN changé reste valable sur le poste jusqu'à la prochaine synchronisation.
  - Parades : PIN d'au moins 6 chiffres imposé par le back-office, différent du mot de passe et changé au départ d'un responsable ; suivi au back-office des opérations avec `approved_by` (l'API signale celles dont l'auteur de l'autorisation n'est pas responsable du magasin) ; poste en mode kiosque, session Windows protégée. Une vérification par l'API (le PIN envoyé au serveur) serait plus sûre mais ne marcherait pas hors ligne : à revoir si le risque n'est pas accepté. À valider avec le responsable sécurité de l'équipe.
- **Données de l'API mises en cache sans vérification** (articles, clients) : une valeur aberrante peut gêner l'affichage. À traiter dans la revue finale (étape 8, saisies aberrantes).
