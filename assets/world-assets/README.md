# Assets du monde

Le catalogue est `catalog.json`. Il est relu sans cache toutes les 4 secondes. Lorsqu'il change, les chunks visibles sont reconstruits pour prendre en compte la nouvelle définition.

Chaque entrée de `assets` comporte :
- `id` : identifiant unique (minuscules, chiffres, `_` et `-`) ;
- `name` : nom affiché dans l'éditeur ;
- `tags` : `ville` pour les trottoirs / zones urbaines, `forêt` pour les apparitions naturelles ;
- `parts` : éléments locaux de l'asset, centrés sur son point d'ancrage.

Pour une pièce LEGO standard, `parts` utilise `w`, `d`, `h`, `x`, `y`, `z`, `color` (dimensions en tenons / unités du monde, position locale en unités du monde). Les dimensions de briques/plaques doivent exister dans `assets/tiles` et être chargées par `world-parts.js`. `repeat` empile plusieurs pièces identiques verticalement.

Pour un modèle LDraw dédié déjà présent dans `assets/tiles`, utiliser `model` à la place de `w/d/h`, par exemple `92926.dat` pour la poubelle. Le mesh est chargé depuis le fichier `.dat` et géré avec le chunk qui le contient.

Les assets `forêt` sont choisis parmi les entrées portant ce tag aux emplacements où les arbres naturels apparaissaient auparavant. Les assets `ville` sont placés par `props.js` (le semis aléatoire par case a été supprimé) : lampadaires régulièrement espacés au bord du trottoir, mobilier d'appoint plus rare, jamais devant une porte, jamais en chevauchement, toujours entièrement sur des cases de trottoir. Un asset du catalogue portant le même `id` qu'un asset intégré (`street_lamp`, `trash_bin`…) le remplace ; les autres assets `ville` rejoignent le mobilier de bord de trottoir. `weight` règle leur fréquence relative.

**Ancrage et grille.** `foot` est l'empreinte `[largeur, profondeur]` en tenons ; le point d'ancrage (`x:0, z:0`) est le CENTRE de l'empreinte et la face avant est du côté +z (tournée vers la chaussée). Les pièces standard sont recalées sur la grille des tenons relativement au coin de l'empreinte : une base 2x2 et un mât 1x1 restent alignés sur les tuiles du trottoir. Couleurs spéciales : `LIGHT` (lampe émissive) et `GLASS`. Les modèles `.dat` et les assemblages reçoivent une boîte de collision.

Depuis le jeu, ouvrir avec `?dev=1`, passer en mode construction puis ouvrir l'onglet 🌳. Il permet d'éditer le JSON d'un asset, d'importer un catalogue et d'exporter un asset ou le catalogue complet. Pour rendre les changements permanents dans le projet, remplacer `assets/world-assets/catalog.json` par le fichier exporté.

## Assemblages édités en jeu

Un asset peut aussi contenir `kind: "assembly"`, `created` et `specs`. `specs` reprend la structure de la bibliothèque de constructions (`id`, `color`, `matrix`). Dans l'onglet Assets, « Capturer une construction » enregistre l'assemblage connecté sélectionné dans ce format ; « Utiliser » le recharge comme fantôme de placement. Les assets urbains utilisent ces `specs` lorsqu'ils sont présents ; sinon ils utilisent `parts`. Pour les assets de forêt, `parts` reste la définition utilisée par le générateur afin de conserver le rendu instancié et léger des arbres.


## Import d'un assemblage depuis le constructeur

Le système accepte directement un export brut du constructeur au format `{ "kind": "assembly", "name": "...", "specs": [...] }`, y compris dans l'éditeur JSON d'un asset. Chaque entrée `specs` doit contenir `id`, `color` (entier RGB) et `matrix` (16 nombres). Le système convertit cet export en asset de monde, conserve les tags/zones de l'asset édité, recentre les matrices sur la première pièce et nettoie les erreurs de précision flottante. Dans l'éditeur, utiliser « Lire et réécrire proprement », puis « Appliquer les modifications ».


## Sauvegarde persistante dans le navigateur

Les modifications faites dans l'éditeur (application d'un asset, import d'un catalogue ou capture d'une construction) sont enregistrées dans `localStorage` sous la clé `brickworld.worldAssets.catalog.v1`. Ce catalogue personnel est chargé en priorité au démarrage et n'est pas écrasé par le rechargement périodique du `catalog.json`. Il survit à une actualisation de la page dans le même navigateur et sur la même origine.

Pour rendre les modifications permanentes dans les fichiers du projet, utiliser « Exporter le catalogue », puis remplacer `assets/world-assets/catalog.json` par le JSON exporté. La sauvegarde du navigateur n'écrit pas directement sur le disque du serveur. Le bouton « Recharger le catalogue du projet » permet volontairement d'abandonner la sauvegarde locale et de repartir du fichier du projet après confirmation.


## Si le catalogue du projet change

`catalog.json` est comparé à la version sur laquelle la sauvegarde du navigateur a été créée. S'il a été modifié depuis, le projet reprend la main et l'ancienne sauvegarde est conservée sous `brickworld.worldAssets.catalog.v1.backup`. Avant ce correctif, une sauvegarde locale masquait silencieusement tout nouveau `catalog.json`.
