# Journal des modifications — moteur LEGO

## Version 3 — placement demi-tenon et ancrage prioritaire

- Le placement libre sur une surface et sur le terrain accepte désormais un pas de 0,5 tenon au lieu d'être limité à la parité entière de la boîte englobante.
- Le classement des poses connectées donne une priorité nettement supérieure à la distance entre le connecteur parent visé et le point du curseur. Le centre géométrique de la pièce ne sert plus que de critère secondaire.
- Les connecteurs circulaires hors grille et les améliorations de normalisation des connecteurs inclinés de la version précédente sont conservés.
- Aucun traitement spécifique n'est ajouté pour la pièce 1745 ou 3176 : le changement s'applique au moteur de placement de toutes les pièces.

## Limite de validation

Les fichiers JavaScript ont été contrôlés syntaxiquement. Le projet fourni ne contient pas l'application complète ni son environnement d'exécution Three.js ; un test interactif en jeu de chaque combinaison de pièces n'a donc pas pu être effectué. La version doit être validée dans l'application, notamment avec la pièce 1745 et une brique 1x1.


## Correctif — villes beaucoup plus fréquentes
- Réduction de l'espacement de la grille urbaine de 720 à 560 tenons.
- Augmentation de la probabilité de présence d'une ville par cellule de 23,5 % à 58 %.
- Agrandissement du rayon des villes à 190–260 tenons.
- Les routes, bâtiments et PNJ conservent leur génération procédurale en briques LEGO.


## Correctif — routes lisses, continuité et LOD urbain
- Suppression des anciennes silhouettes lointaines en piliers.
- Reconstruction des éléments urbains avec chaque chunk aux LOD 0, 1 et 2 afin qu'un changement de LOD ne fasse pas disparaître les routes et bâtiments.
- Remplacement du pavage routier en plates à tenons par des tuiles lisses LDraw 2×2.
- Réseau routier et trottoirs pavés sur une grille globale jointive ; les intersections ne sont plus omises.
- Extension de la zone aplatie au cœur de la ville pour stabiliser la pose des dalles.

## Correctif — façades pleines et rendu instancié
- Remplacement des façades en poteaux/ceintures par des murs périphériques continus, remplis à chaque rang de briques LEGO.
- Ajout d’une toiture plate en véritables plates LEGO.
- Regroupement des briques et tuiles urbaines par géométrie et matériau dans des THREE.InstancedMesh par chunk, au lieu d’un objet Mesh par pièce.
- Désactivation des ombres portées sur les éléments urbains instanciés pour réduire le coût GPU.
- Les tuiles de chaussée ne passent plus par les tests de collision individuels ni par la grille de collision : elles sont décoratives et restent gérées par leur chunk.


## 2026-12-07 — Rééquilibrage LOD et rendu proche
- Rayon de détail complet augmenté à 3,5 chunks ; anneau intermédiaire conservé en géométrie LDraw jusqu'à 6,5 chunks.
- Les bâtiments proches et intermédiaires conservent leurs pièces et leur matériau plastique ; les silhouettes low-poly ne commencent qu'au-delà de 6,5 chunks.
- Les terrains lointains utilisent un maillage fusionné à résolution progressive ; les pièces LDraw restent intactes près du joueur.
- Correctif de compatibilité Three.js r128 pour les lots d'eau et maintien du raccord de secours des têtes 3626.
- Réduction du coût GPU initial : antialiasing désactivé, pixel ratio plafonné à 1,2 et ombres à 1536 px avec paliers adaptatifs.

## 2026-12-07 — correction du montage des têtes classiques
- Remplacement de la détection fragile du socket de cou par le connecteur mécanique standard des têtes classiques LDraw (familles 3626 et 28621), placé à l'origine du modèle.
- Correction du sens de l'axe du socket : il tient compte du retournement du torse dans le repère du personnage, ce qui empêche les têtes d'être montées à l'envers.
- Alignement des têtes personnalisées sur le même sens vertical, tout en conservant leur position de connecteur déclarée.
- Engagement minimal de 4 LDU dans le tenon du torse pour supprimer l'espace visible entre le cou et la tête.
- Vérification syntaxique de tous les fichiers JavaScript et MJS du projet.


## 2026-12-07 — ajustement de la hauteur des têtes
- Têtes classiques : profondeur d'emboîtement réduite de 4 à 0,5 LDU pour éviter qu'elles s'enfoncent dans le torse.
- Têtes moulées : profondeur augmentée à 8 LDU pour supprimer l'espace visible au-dessus du cou.
- Le type de tête est conservé dans `userData` afin que le raccord applique le bon réglage à chaque sélection et reconnexion.


## 2026-12-07 — Réglage vertical des têtes
- Correction du réglage précédent : `BrickConnectors.connect()` utilise le minimum des profondeurs des deux connecteurs ; la profondeur nulle du tenon du torse annulait donc l'ajustement annoncé.
- Application d'un décalage vertical explicite après alignement mécanique : têtes classiques du dossier `assets/heads` remontées de 5 LDU ; têtes moulées de `assets/custom_heads` abaissées de 2,5 LDU.
- Incrément du cache navigateur vers `figure.js?v=20261207-headfix2`.


## 2026-12-07 — Ajustement fin de la hauteur des têtes
- Têtes classiques remontées de 12 à 15 LDU pour réduire leur enfoncement dans le torse.
- Têtes moulées abaissées de 7 à 9 LDU pour corriger leur position trop haute.
- Cache navigateur incrémenté vers `figure.js?v=20261207-headfit3`.

## 2026-12-07 — diversité des villes procédurales
- Réseau routier légèrement ondulé avec une déformation continue déterministe, conservant la continuité entre chunks.
- Répartition des îlots enrichie : ensembles en U autour d'une cour, rangées de maisons mitoyennes, quartiers pavillonnaires plus irréguliers, parcs et volumes urbains.
- Variations supplémentaires des empreintes, positions et hauteurs des bâtiments, sans modifier la graine du monde ni le système de streaming.
