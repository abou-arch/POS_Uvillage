# Imprimante de tickets WDLink : impression automatique, sans fenêtre

But : à la fin d'une vente, le ticket sort tout seul (à partir du montant réglé par l'administrateur, 50 DH par
défaut), sans la fenêtre d'aperçu du navigateur. Sous ce montant, rien ne sort ; le caissier touche le grand bouton
« Ticket » si le client le demande.

## 1. Les prises de l'imprimante (de gauche à droite, à l'arrière)

| Prise | À quoi elle sert |
|---|---|
| Ronde à 3 broches | Alimentation (le bloc secteur fourni). |
| Petite prise de téléphone (RJ11) | **Tiroir-caisse** : le câble du tiroir se branche ici. L'imprimante ouvre le tiroir. |
| Carrée (USB-B) | Câble USB vers le PC de caisse. **Le plus simple : c'est celle à utiliser.** |
| Grande prise réseau (RJ45) | Réseau (câble vers la box). Possible aussi, à la place de l'USB. |

## 2. Installer l'imprimante sur le PC de caisse (Windows, une seule fois)

1. Brancher l'imprimante en USB, l'allumer, installer le pilote fourni (CD ou site du vendeur ; il s'appelle souvent
   « POS-80 » ou « 80mm Series Printer »).
2. Paramètres Windows → Imprimantes : choisir la WDLink → **Définir par défaut**. Désactiver « Laisser Windows gérer
   mon imprimante par défaut ».
3. Dans les **Préférences d'impression** de la WDLink : papier **80 mm** (ou 72 mm × rouleau), coupe automatique
   activée si elle existe.
4. Imprimer une page de test depuis Windows : elle doit sortir.

## 3. Régler le navigateur une fois

1. Ouvrir la caisse dans Chrome (ou Edge), faire une vente de plus de 50 DH : la fenêtre d'impression s'ouvre.
2. Dans cette fenêtre : imprimante **WDLink**, Marges **Aucune**, décocher **En-têtes et pieds de page**. Imprimer.
   Chrome garde ces choix pour la suite.

## 4. Supprimer la fenêtre d'impression (mode « impression silencieuse »)

Le navigateur ne peut imprimer sans fenêtre que s'il est lancé avec l'option `--kiosk-printing`. On crée un
raccourci qui le lance ainsi :

1. Fermer **toutes** les fenêtres de Chrome (l'option ne compte qu'au démarrage du navigateur).
2. Clic droit sur le bureau → Nouveau → Raccourci. Emplacement (une seule ligne, remplacer l'adresse par celle de
   votre caisse) :
   - Chrome : `"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing --app=https://ADRESSE-DE-LA-CAISSE/caisse/`
   - Edge : `"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --kiosk-printing --app=https://ADRESSE-DE-LA-CAISSE/caisse/`
3. Nom : « Caisse ». Toujours ouvrir la caisse par ce raccourci.
4. Pour qu'elle s'ouvre au démarrage du PC : touches Windows + R, taper `shell:startup`, y copier le raccourci.
5. Option écran tactile plein écran : ajouter `--kiosk` après `--kiosk-printing` (on sort avec Alt + F4).

Vérification : une vente de plus de 50 DH → le ticket sort, aucune fenêtre ne s'affiche. Une vente de 10 DH → rien ne
sort ; le bouton « Ticket » l'imprime.

## 5. Tiroir-caisse

- Brancher le câble du tiroir dans la prise RJ11 de l'imprimante.
- Préférences d'impression de la WDLink → onglet du tiroir (« Cash Drawer ») → **ouvrir avant l'impression**.
- Limite à connaître : le tiroir s'ouvre quand un document s'imprime. Sous le montant d'impression, aucun ticket ne
  sort, donc le tiroir **ne s'ouvre pas tout seul**. Solutions possibles, au choix de l'administrateur :
  1. ouvrir le tiroir avec sa clé ou son bouton (la plupart des tiroirs en ont un) ;
  2. régler « Imprimer à chaque vente » au back-office ;
  3. plus tard : ouverture du tiroir sans ticket, en pilotant l'imprimante en direct (étape à faire si besoin).

## 6. Où l'administrateur règle l'impression

Back-office → **Réglages** → **Impression du ticket de caisse**, magasin par magasin :

- « Imprimer tout seul à partir de … DH » (50 par défaut), « à chaque vente » ou « jamais tout seul » ;
- « Toujours imprimer les preuves » : ventes à crédit, retours, entrées et sorties d'espèces, règlements, rapports
  de caisse (coché par défaut).

Les caisses prennent le changement à leur synchronisation suivante (quelques secondes en ligne).

## 7. En cas de problème

| Ce qu'on voit | Quoi faire |
|---|---|
| La fenêtre d'impression s'affiche encore | La caisse n'a pas été ouverte par le raccourci, ou une fenêtre Chrome était déjà ouverte : tout fermer, rouvrir par le raccourci. |
| Rien ne sort au-dessus du seuil | La WDLink n'est pas l'imprimante par défaut, ou elle est hors papier / éteinte. Page de test Windows. |
| Ticket trop petit ou coupé | Marges « Aucune », papier 80 mm dans les préférences du pilote. |
| Tablette Android | L'impression sans fenêtre n'existe pas dans le navigateur Android : utiliser un PC Windows. |
