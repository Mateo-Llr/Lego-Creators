# Menu Personnage – v11

## Nouveautés
- Nouvel onglet « Personnages complets » en première position.
- Galerie de 5 préréglages : Steve, Leonardo, Michelangelo, Raphael et Donatello.
- Chaque carte tente de produire une vignette 3D à partir des modèles LDraw ; le personnage principal est ensuite composé dans la scène 3D.
- Les associations de pièces sont centralisées dans `character-presets.js`.
- Les jambes disposent toujours de leurs vignettes 3D (v10), sans dessins CSS de substitution.\n- Nouvel onglet « Accessoires de cou » : les pièces du dossier `assets/neck/` sont cataloguées et sélectionnables (dont les carapaces Ninja Turtle `12609.dat` et `12610.dat`).\n- Le choix d'accessoire de cou est sauvegardé dans le profil et transmis dans les données d'apparence multijoueur.

## Pièces LDraw directes à vérifier / placer
Les chemins attendus par les catalogues actuels sont :

- `assets/heads/19729p02.dat` — tête cubique Steve.
- `assets/heads/12607.dat` — tête de tortue de base.
- `assets/heads/12607p01.dat` — tête Leonardo.
- `assets/heads/12607p03.dat` — tête Michelangelo.
- `assets/body/76382.dat` — torse standard.
- `assets/body/76382pta.dat` — torse tortue Leonardo.
- `assets/body/76382ptb.dat` — torse tortue Michelangelo.
- `assets/body/76382ptc.dat` — torse tortue Raphael.
- `assets/body/76382ptd.dat` — torse tortue variante D, affecté provisoirement à Donatello ; identité à vérifier.
- `assets/body/73200b.dat` — jambes standard.
- `assets/legs/73200bpx7.dat` — jambes à motif carapace/tortue.\n- `assets/neck/12609.dat` — carapace Ninja Turtle avec ceinture horizontale.\n- `assets/neck/12610.dat` — carapace Ninja Turtle avec ceintures horizontale et diagonale.

Les fichiers `.dat` peuvent eux-mêmes appeler des sous-pièces. Il faut donc également les sous-fichiers référencés dans les lignes `1 ...` de ces modèles, généralement dans les sous-dossiers `s/`, ainsi que les fichiers communs de la bibliothèque LDraw (notamment `parts/` et `p/`) selon le routage configuré dans `network.js` / `LDrawLoader`.

Les IDs `19729p02`, `12607`, `12607p01`, `12607p03`, `76382pta`, `76382ptb`, `76382ptc`, `76382ptd` et `73200bpx7` sont des noms de pièces LDraw ; le fichier `character-presets.js` permet de changer les associations facilement. Les catalogues 3D sont générés par `scripts/generate-head-catalog.js`, notamment `assets/neck/catalog.js` (`BRICKWORLD_NECKWEAR`).\n\nLe modèle Donatello reste une approximation de catalogue tant que le torse `76382ptd` n'a pas été confirmé comme la bonne variante.

## Contrôle effectué
- Vérification syntaxique `node --check` sur les fichiers JavaScript du projet.
- Pas de test navigateur / rendu WebGL exécuté ici.
- Le ZIP conserve le projet fourni ; les assets absents ne sont pas inventés ni remplacés par des placeholders `.dat`.
