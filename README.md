# Brick World — Documentation consolidée

Ce document regroupe l'ensemble des notes de mise à jour (V5 à V12, réparations V8/V9, construction, menu personnage v11, combat/cycle jour-nuit). Il décrit les fonctionnalités actuelles, leurs limites et les vérifications effectuées.

---

## 1. Personnage et apparence

### Préréglages et catalogue
- Onglet « Personnages complets » en première position : galerie de 5 préréglages (Steve, Leonardo, Michelangelo, Raphael, Donatello). Chaque carte tente une vignette 3D depuis les modèles LDraw ; le personnage principal est ensuite composé dans la scène 3D.
- Les associations de pièces sont centralisées dans `character-presets.js`.
- Champs tête, torse, jambes, cou, coiffure et casque présentés sous forme de cartes visuelles (miniatures 3D générées depuis les modèles LDraw, avec recherche par nom ou fichier), plutôt que listes déroulantes. Règles d'exclusivité coiffure/casque et tête moulée conservées.
- Onglet « Accessoires de cou » : pièces du dossier `assets/neck/` cataloguées et sélectionnables (dont carapaces Ninja Turtle `12609.dat` et `12610.dat`). Le choix est sauvegardé dans le profil et transmis en multijoueur.

### Orientation des têtes (correctifs V4)
- Les fichiers LDraw utilisent un repère où **+Y pointe vers le bas**. Les têtes standard ont leur ouverture de cou côté `maxY`, leur tenon de coiffure côté `minY`.
- `figure.js` sélectionne le socket vertical le plus bas (`position.y` proche de `maxY`), normalise son axe vers `+Y` dans le repère LDraw, et exclut les cavités supérieures, même mieux notées.
- Sélection du connecteur de cou fondée sur sa position basse dans le repère local (et non seulement sur le score du scan) ; préférence pour une cavité orientée vers le bas ; correction de l'axe d'un connecteur inférieur déclaré inversé.
- `tools/analyze-heads.mjs` inspecte les têtes et signale celles sans socket bas ou à l'axe douteux. `tools/update-assets.mjs --analyze` lance l'analyse pièces + têtes.

### Chargement des couleurs LDraw
- Le scanner charge explicitement `assets/ldraw/official/LDConfig.ldr` avant de parser les modèles, même pour une tête unofficial, puis rétablit le chemin du loader.
- Les erreurs de palette sont remontées explicitement (plus d'échec silencieux). Même correctif dans `analyze-parts.mjs`.
- Compatibilité Three.js r128 : `preloadMaterials()` (absent en r128) remplacé par un parsing direct de `LDConfig.ldr` + `setMaterials()`.

---

## 2. Construction par connecteurs LDraw

### Principe
- Le menu de construction lit `assets/tiles/catalog.json` et affiche les pièces disponibles.
- Les modèles sont chargés via le loader LDraw du personnage : les sous-pièces restent résolues dans `assets/ldraw/`.
- `BrickConnectors.analyze()` détecte les tenons sur les plans intérieurs, cherche les sockets sur la grille LEGO et produit des boîtes de collision voxelisées.
- Le placement recherche des couples de connecteurs compatibles, aligne les repères, applique la rotation sélectionnée et refuse les collisions.
- Les pièces posées participent aux collisions du personnage et à la synchronisation multijoueur.
- Touche **R** en mode Construction : rotation de la pièce en attente d'un quart de tour (90°). Les quatre orientations sont prises en compte dans le calcul du connecteur et l'aperçu (R n'appelle plus `die()`).

### Ajouter des pièces
1. Déposer chaque `.dat` dans `assets/tiles/`.
2. Lancer à la racine : `node tools/update-assets.mjs`
   - Ajoute les pièces au catalogue (nom de fichier + en-tête LDraw), régénère les catalogues des modèles du personnage, copie les dépendances manquantes.
   - Pour les têtes cuboïdes basées sur `s/19729s01.dat`, place le raccord du cou au fond de la tête plutôt qu'à l'origine de la sous-pièce.
   - Entrées existantes et connecteurs personnalisés conservés.
   - Options : `--force` (télécharge les dépendances), `--catalogs-only` (sans réseau).
3. Catégories déduites du nom LDraw (brique, plaque, tuile, support, pièce spéciale). À vérifier dans `assets/tiles/catalog.json` si ambigu.
4. Connecteurs détectés automatiquement ; personnalisés déclarables dans le catalogue.

La liste des pièces employées par la génération du monde reste définie dans `world-parts.js`.

### Placement libre sur faces supérieures
- Le placement connecté reste prioritaire. Si aucun couple compatible n'existe (ou que toutes les poses connectées sont bloquées), le constructeur propose une pose libre sur une face supérieure d'une pièce existante.
- Détection de la face visée : seules les faces suffisamment orientées vers le haut sont éligibles.
- Alignement horizontal sur la grille LEGO, empreinte paire/impaire prise en compte ; mise à niveau sur le point visé (sans forcer le retour au niveau du terrain).
- Vérification des collisions conservée : pas de traversée ni de recouvrement.
- Concerne notamment tuiles et pièces lisses sans connecteurs détectables sur leur face de contact.

### Normes de chemin pour les sous-fichiers
- Sous-pièces `s/` : recherchées d'abord dans la bibliothèque du parent (official ou unofficial).
- Primitives (`p/…`, `48/…`) : `assets/ldraw/official/p/` et `p/48/`.
- Sous-pièces `s/` : `assets/ldraw/official/parts/s/`.
- Pièces unofficial : même chemin relatif sous `assets/ldraw/unofficial/`.
- Le loader normalise les références (minuscules, slashes, alias) avant Three.js r128. Les dépendances absentes du miroir local sont cherchées dans la bibliothèque LDraw distante officielle (pas de géométrie de remplacement), ce qui peut nécessiter une connexion internet.

---

## 3. Physique et collisions

### Collisions des pièces tournées
- Les boîtes de collision conservent leur OBB locale et leur matrice monde.
- Les AABB servent au pré-filtrage rapide ; les tests précis utilisent SAT entre la boîte orientée et la boîte du joueur/candidat.
- Cela évite que l'enveloppe AABB d'une pièce en diagonale bloque les espaces vides autour de sa géométrie.

### Collisions des pièces complexes (creuses)
- La voxelisation ne remplit plus systématiquement chaque colonne verticale.
- Un flood-fill 3D identifie les volumes vides reliés à l'extérieur : ils restent libres pour le déplacement du joueur. Les cavités réellement enfermées restent solides.
- Vise notamment les évidements des bases de voiture et pièces LDraw complexes.
- Détection des tenons intérieurs : direction déduite de leur position dans la pièce (les normales des flancs cylindriques sont radiales).

### Assemblage, chute et basculement
- À la suppression d'une pièce, le constructeur recalcule les groupes reliés par connecteurs compatibles et alignés.
- Un groupe qui ne repose plus sur le terrain ni sur les briques statiques du monde devient un assemblage rigide unique, soumis à une gravité commune.
- La tolérance de rapprochement tient compte de la profondeur d'insertion des connecteurs LDraw.
- Le support est évalué sur les surfaces inférieures des pièces les plus basses (plusieurs points d'échantillonnage), pas seulement aux coins de l'AABB globale après rotation. Un contact ponctuel ou une arête ne peut plus constituer un état de repos.
- La stabilisation exige une zone d'appui avec aire et un centre de masse à l'intérieur ; sinon le groupe bascule (couple gravitationnel simplifié).
- Les pièces d'un groupe tombant sont attachées à un pivot au centre de masse ; gravité + vitesse angulaire initiale issue du déséquilibre. Les pièces restent solidaires.
- Après suppression, les anciens groupes de chute sont d'abord reconstruits (matrices monde), puis les composantes recalculées.
- La détection est relancée après suppression d'une pièce distante en multijoueur.
- Sauvegarde/sérialisation via matrices monde, y compris pour les pièces parentées à un assemblage en mouvement.
- **Limites** : chute en translation verticale rigide (basculement possible, mais pas de séparation des pièces d'un composant) ; pas de collision entre deux assemblages mobiles. La physique reste une approximation temps réel, pas un moteur rigide complet ni FEM.

---

## 4. Véhicules

### Conduite
- `vehicle.js` et son contrôleur intégrés à la boucle principale.
- **E** à proximité du volant : entrer/sortir du poste de conduite.
- Commandes en conduite : **Z** accélérer, **S** reculer/freiner, **Q/D** braquer. Le personnage reste attaché au siège (pose de conduite) ; la caméra suit le véhicule.
- Détection des pièces volant (`3829c01`, `3829a`, `3828`) et roues (`30285c01`, `30285`, `30391`) ; regroupement des pièces proches en châssis temporaire ; animation des roues sur leur axe estimé ; braquage des roues avant.
- Hauteur du véhicule suivant le terrain au point bas des roues. Orientation conventionnelle attendue : avant du véhicule vers **+Z**.

### Transformations des roues et sortie
- Braquage, suspension visuelle et rotation des pneus traités comme transformations temporaires.
- À la sortie : pivots de braquage et de roulement remis à leur pose neutre avant détachement, puis pose physique du châssis (position/orientation globale) conservée et pièces rendues au système construction/physique avec leur vitesse de sortie.
- Cela empêche qu'un angle de braquage soit réinterprété comme orientation initiale à la prochaine entrée.

### Repères locaux (V7)
- Roues mesurées depuis les boîtes de collision locales de chaque pièce, transformées dans le repère du châssis. Plus d'AABB alignée sur le monde qui gonflait les roues et faussait leur axe sur un véhicule en diagonale.
- Axe d'essieu estimé depuis les axes locaux des éléments de roue ; dimensions radiales indépendantes de la rotation globale.
- Pose du conducteur alignée sur l'avant local du châssis, transformé par le quaternion physique courant.
- La hauteur disponible au-dessus du poste détermine une pose debout ou assise ; position abaissée et jambes pliées si le toit est trop bas.
- Entrée dans le véhicule ne remplace plus le yaw/pitch caméra du joueur : le regard reste orienté comme au moment de monter.

### Base `30643` et roues
- `30643.dat` ajouté au catalogue Construction comme base de voiture. Quatre connecteurs latéraux `bar` déclarés aux positions des trous Technic, avec leurs axes. Grille de points de fixation inférieurs pour pose sur tenons du terrain.
- Le moyeu de la roue `30285c01` expose un connecteur central compatible (`clip`) pour montage latéral sur la base.
- Le détecteur de véhicule prend en compte la base `30643` dans le châssis.
- `30285c01.dat` et `66897.dat` déclarés dans la bibliothèque unofficial (en-têtes LDraw).
- La base `30643` conserve ses quatre connecteurs d'essieu ; le menu affiche aussi les axes et clips, pas seulement tenons et creux.
- **Sous-pièces `30643s01` à `30643s06`** : absentes du paquet reçu, des géométries locales de secours sont fournies pour éviter les 404. `30643s01` est une approximation du quart de châssis ; s02–s06 sont des coquilles sans détails. Le chargement ne devrait plus échouer, mais la fidélité visuelle n'est pas garantie tant que les six fichiers officiels ne sont pas substitués dans `assets/ldraw/official/parts/s/`.
- **Limites** : pas de suspension indépendante, différentiel, collision véhicule-véhicule ni synchronisation réseau temps réel des mouvements.

### Assemblages libres et gravité (socle V5)
- À l'ajout de pièces, un assemblage connecté peut tomber et se stabiliser. Les pièces restent solidaires pendant la chute.
- Hauteur de sol statique exposée séparément de la hauteur incluant les constructions du joueur (pour qu'un assemblage ne se prenne pas lui-même pour support).
- Nettoyage du monde : supprime aussi les assemblages tombés.

---

## 5. Caméra première personne et médaillon HUD

### Caméra FP
- Zoom jusqu'à la caméra du personnage (molette et pincement tactile) ; transition progressive depuis l'orbitale ; dézoom progressif vers l'arrière.
- Plan proche rapproché pour éviter le clipping à courte distance.
- Verrouillage du pointeur demandé à l'entrée en zone FP ; un clic en vue subjective permet de récupérer le verrouillage si le navigateur n'a pas autorisé la demande faite pendant la molette. Mouvements relatifs de la souris = regard direct. Verrouillage libéré au dézoom ; Échap reste le raccourci navigateur.
- Tête, accessoires de tête et éléments de visage masqués uniquement en FP, puis restaurés.

### Médaillon (V7 → V10)
- Masquage de la tête actif dans la vue principale.
- Pendant le rendu indépendant du médaillon (V7/V8) : visibilités originales de la tête, du visage et des accessoires temporairement restaurées, puis remises en état FP. Une tête chargée après l'activation de la FP est immédiatement soumise à la règle de masquage.
- Depuis V9 : le rendu du portrait ajoute temporairement une **copie indépendante** de la tête active à la scène de capture, utilisant la matrice monde du modèle, puis retirée après rendu. Ne dépend plus de la visibilité masquée en FP.

---

## 6. Bibliothèque « Sauvegarder / Importer »

### Accès
- Le bouton « Ma bibliothèque · sauvegarder / importer » est monté par `BuildMenu` après chargement du catalogue : ne peut plus être effacé par le rendu asynchrone des cartes de briques. Actions accessibles en fin de catalogue, dans une section dédiée et visible.

### Sauvegarde d'un objet physique
- Clic sur une brique : récupère **toutes les pièces du composant physique connecté**.
- Chaque brique est enregistrée avec identifiant LDraw, couleur et matrice monde.
- Stockage local versionné (localStorage du navigateur, soumis à son quota). Les anciennes sauvegardes mono-pièce restent compatibles.

### Importation d'un assemblage
- « Importer » active explicitement le mode Construction avant de préparer l'aperçu.
- Les modèles sont préchargés intégralement avant de modifier l'état de placement ; un échec ne laisse pas d'aperçu incomplet. Le menu indique les références manquantes ou matrices invalides (au lieu d'un message générique).
- Toutes les pièces sont prévisualisées ensemble en conservant leurs transformations relatives ; le modèle suit la pose calculée par le système de placement standard.
- Le panneau de bibliothèque reste ouvert après préparation (consignes visibles).
- Un clic pose toutes les pièces à la fois ; l'importation ne crée plus immédiatement une pièce distante isolée. Les pièces importées reçoivent des identifiants locaux uniques (réutilisation de références/transformations autorisée, plus de rejet « déjà présent »).
- Suppression des éléments sauvegardés possible.

### Zones de terrain
- Sélection par deux clics (A puis B) ; sauvegarde des hauteurs échantillonnées.
- Réimport sous forme de relief visuel près du personnage.
- **Limite** : le relief réimporté est un maillage visuel, **sans collision physique intégrée**.

---

## 7. Sauvegarde de progression

- L'argent est chargé depuis et enregistré dans le localStorage à chaque gain ou dépense.
- La graine du monde, les pièces physiques posées et la position du personnage sont sauvegardées automatiquement toutes les deux secondes et avant fermeture/actualisation.
- Au démarrage, le monde et les pièces sauvegardées sont restaurés.

---

## 8. Multijoueur (V12)

- Les pièces LDraw synchronisées possèdent un identifiant réseau stable (`uid`) indépendant de leur matrice.
- Un déplacement/rotation envoie `move` qui actualise la pièce distante (plus de suppression/recréation).
- Les suppressions ciblent l'UID stable, même si la pièce a bougé depuis sa création.
- Les chargements asynchrones sont dédupliqués ; les suppressions reçues pendant un chargement empêchent l'apparition tardive d'un objet fantôme.
- La dernière transformation reçue pendant le chargement est appliquée dès que le modèle est prêt.
- Les anciens messages sans UID stable restent acceptés avec leur identifiant historique basé sur la matrice.
- Fichiers concernés : `network.js` (identité stable, messages `move`, déduplication, suppression par UID), `part-builder.js` (sérialisation des UID, mise à jour des objets distants, protection des chargements asynchrones).
- Apparences transmises : couleurs torse, manches, jambes, en plus de peau et cheveux ; accessoire de cou.
- Figurines distantes : en cas d'échec de la copie locale, tentative de reconstruction à partir des modèles LDraw avant recours au modèle de secours.

---

## 9. Combat, PNJ et cycle jour/nuit

### Combat
- Clic gauche / tap sur la scène : coup au bras droit, délai entre coups, dégâts aux PNJ proches devant le personnage (portée courte et zone devant, sans raycast coûteux).
- Les PNJ touchés clignotent en rouge et subissent un recul.
- PNJ destructibles (3 PV), disparaissent à 0.
- Combat multijoueur : attaques relayées par l'hôte PeerJS ; clients appliquent les dégâts aux PNJ proches de la zone visée ; un joueur touché perd un cœur (HUD local). Flash rouge et knockback des figurines LEGO distantes côté clients receveurs.

### Morts et butin
- PNJ morts : décomposition en éléments de figurine LEGO avec physique légère et disparition progressive ; lâchent des tenons dispersés radialement.
- Mort du joueur : effet de démembrement existant (même principe que R) ; réapparition avec ses quatre cœurs après l'animation.
- À la mort du joueur : moitié du portefeuille lâchée, arrondie au multiple de 10 inférieur, plafonnée à 2 000 tenons, retirée du portefeuille.
- Figurines distantes mortes également fragmentées côté client receveur. Son `assets/break.mp3` à la mort d'un PNJ et à la fragmentation d'un joueur distant.

### PNJ
- Apparences aléatoires : tête, peau, coiffure, casque, accessoire de cou, torse, jambes, couleurs de vêtements.
- Plus de salutation en boucle : délai de salutation et éloignement si trop proches. Vitesse de déplacement augmentée.

### Cycle jour/nuit
- Cycle de 8 minutes : hauteur/couleur/intensité du soleil, éclairage ambiant, brouillard et assombrissement du ciel.
- Calculé dans la boucle existante (pas de boucle de rendu supplémentaire ni de nouveau moteur physique). Le réseau conserve son envoi périodique et son architecture pair-à-pair.

---

## 10. Notes techniques et limites

- **Architecture physique** : approximation temps réel, pas de simulation FEM ni de moteur rigide complet.
- **Multijoueur** : architecture pair-à-pair. Les PNJ sont générés localement par chaque client ; les attaques sont relayées et appliquées localement autour de la position visée. Population et état de vie des PNJ ne constituent pas une simulation serveur autoritaire. Une synchronisation stricte nécessiterait un état partagé (identifiants stables, propriétaire de simulation, snapshots).
- **Santé** : cœurs HUD locaux ; les dégâts multijoueur sont appliqués au joueur visé à la réception. Pas d'autorité de santé côté hôte (anti-triche à ajouter si souhaité).
- **Visages importés depuis une image** : non transmis par le protocole actuel ; comportement existant de tête par défaut inchangé.
- **Dépendances externes** : Three.js, LDrawLoader et PeerJS (au démarrage du multijoueur) doivent être disponibles. La bibliothèque LDraw distante peut nécessiter une connexion internet si des sous-pièces ne sont pas locales.
- **Zone de terrain réimportée** : visuelle uniquement (sans collisions physiques).
- **Sous-pièces `30643s01`–`s06`** : secours locales fournies, fidélité visuelle non garantie tant que les fichiers officiels ne sont pas substitués.
- **Assets LDraw** : le ZIP fourni conserve le projet ; les assets absents ne sont ni inventés ni remplacés par des placeholders `.dat`. L'archive `Lego.rar` d'origine ne contenait que les sources JS/HTML/CSS, sans dossier d'assets complet ; les dépendances LDraw restent attendues comme dépendances externes.
- **Fichiers manquants pour le scanner** : l'archive V2 ne contenait pas `update-assets.mjs` original ; le correctif de choix de connecteur a donc été appliqué directement dans `figure.js` à l'étape d'installation/raccordement des têtes. Pour corriger durablement la logique de scan (métadonnées de rotation), il faut ajouter le fichier original.

---

## 11. Vérifications effectuées

- `node --check` exécuté sur l'ensemble des scripts JavaScript du projet (V5 → V12, y compris les 30 fichiers de l'archive V10) : aucune erreur de syntaxe.
- Catalogue validé comme JSON.
- Archive ZIP vérifiée / intégrité contrôlée.
- **Tests interactifs navigateur restant à faire** :
  - véhicules tournés à plusieurs angles, différents modèles de roues, montage avec rotations ;
  - passage du personnage sous les pièces creuses et ouvertures étroites des pièces complexes ;
  - verrouillage du pointeur selon le navigateur ;
  - chargement des DAT réels pour la conduite (les fichiers principaux et dépendances n'étaient pas tous présents lors de la préparation) ;
  - essai à deux joueurs réels (WebRTC) pour valider le timing réseau, les PNJ et le rendu sur tous les clients.

---

## 12. Références rapides — chemins d'assets attendus

### Têtes
- `assets/heads/19729p02.dat` — tête cubique Steve
- `assets/heads/12607p01.dat` — Leonardo
- `assets/heads/12607p03.dat` — Michelangelo

### Torse et jambes
- `assets/body/76382.dat` — torse standard
- `assets/body/76382pta.dat` — Leonardo
- `assets/body/76382ptb.dat` — Michelangelo
- `assets/body/76382ptc.dat` — Raphael
- `assets/body/76382ptd.dat` — variante D (Donatello, identité à vérifier)
- `assets/body/73200b.dat` — jambes standard
- `assets/legs/73200bpx7.dat` — jambes motif carapace

### Cou
- `assets/neck/12609.dat` — carapace avec ceinture horizontale
- `assets/neck/12610.dat` — carapace avec ceintures horizontale et diagonale

### Construction et véhicules
- `assets/tiles/99207.dat` — pièce fournie
- `assets/tiles/30643.dat` — base de voiture (sous-pièces `s01`–`s06` à fournir)
- `assets/tiles/30285c01.dat`, `66897.dat`, `3829c01.dat` — roues/volant (nécessitent leurs dépendances)

Les IDs `19729p02`, `12607`, `12607p01`, `12607p03`, `76382pta`, `76382ptb`, `76382ptc`, `76382ptd` et `73200bpx7` sont des noms de pièces LDraw ; `character-presets.js` permet de changer les associations. Les catalogues 3D sont générés par `scripts/generate-head-catalog.js`, notamment `assets/neck/catalog.js` (`BRICKWORLD_NECKWEAR`). Le modèle Donatello reste une approximation tant que `76382ptd` n'est pas confirmé comme la bonne variante.

## Palette LEGO et génération du monde (mise à jour)

- La palette solide reprend les noms, identifiants LEGO lorsqu'ils sont documentés et valeurs RGB de `LDConfig.ldr` (LDraw Official Library, version 2024-04-05). LDraw indique utiliser les numéros LEGO lorsqu'ils sont disponibles et les noms BrickLink ; ce n'est pas une prétention à reproduire une base interne LEGO propriétaire.
- Les couleurs transparentes, chrome et finitions spéciales ne sont pas ajoutées à la palette de briques opaques : elles demandent des matériaux de rendu distincts.
- Le monde extérieur est généré par champs climatiques déterministes à grande échelle : humidité, chaleur, sécheresse, chaînes montagneuses, bruit ridgé, dunes, vallées et transitions. Le résultat est identique quel que soit l'ordre de chargement des chunks.
- Le relief extérieur monte jusqu'à 36 plaques environ ; les zones désertiques couvrent de grandes régions et les massifs possèdent des piémonts, des roches et des sommets enneigés.


## Palette de terrain LDraw étendue

Le terrain détaillé utilise désormais une palette de plaques (1x1 à 6x8, dont la 11212 en 3x3) et de briques (1x1 à 2x10). Le pavage choisit d'abord les grandes empreintes sur les plateaux, puis les formats plus petits pour les bandes et contours. La référence 30008 est un alias de la 3024 (plate 1x1 transparente) : elle ne représente pas une forme supplémentaire. Les fichiers `.dat` doivent être présents dans `assets/tiles/` ; les sous-pièces LDraw sont résolues par le chargeur existant.

### Surfaces de terrain enrichies

La génération du terrain mélange désormais de façon déterministe les plates avec des tuiles lisses (notamment 3070b, 3069b, 3068b, 2431, 6636 et 4162). Environ un tiers des zones de surface sont candidates aux tuiles, ce qui réduit les tenons visibles sans introduire de scintillement aléatoire entre reconstructions du même monde. Si un modèle de tuile est absent, le pavage n'utilise que les plates chargées : il n'existe plus aucune forme générée de secours.

Les modèles de pentes 3039, 3040b et 13548 sont également ajoutés au catalogue téléchargé et chargés dans un cache spécialisé. Leur placement automatique sur les ruptures de niveau n'est pas encore activé : ils ne sont donc pas substitués arbitrairement à des plates horizontales.

### Nettoyage : plus de briques générées (core.js)
- `core.js` ne fabrique plus ni brique, ni plaque, ni tenon : `brickGeo()` lit uniquement `geoCache`, rempli par `world-parts.js` avec les `.dat` de `assets/tiles/`. La génération du monde attend `WorldParts.ready()` ; la plate 3024 est indispensable (sinon le monde n'est pas généré et le message l'indique).
- Le pavage du terrain filtre ses empreintes sur les pièces réellement chargées. L'eau utilise la dalle 3070b + le tenon extrait de la 3024.
- Arbres : tronc en briques 1x1 (3005), feuillage en briques 2x6 / 2x4 / 2x2 (2456, 3001, 3003) en couches croisées. Rochers : briques 2x4 + 2x4 / 2x2. Cactus : 3005. Fleurs : plate 3024.
- Reste non LDraw (volontairement) : remplissage invisible sous la surface du terrain, terrain lointain (LOD), plan d'eau, ciel, éclats de poussière.
