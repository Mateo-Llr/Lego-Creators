# Construction par connecteurs LDraw

## Ce qui a été ajouté

- Le menu de construction lit `assets/tiles/catalog.json` et affiche les pièces disponibles dans le catalogue.
- La pièce fournie `99207.dat` est copiée dans `assets/tiles/` et inscrite dans le catalogue.
- Les modèles sont chargés via le chargeur LDraw déjà utilisé par le personnage : les sous-pièces restent résolues dans `assets/ldraw/`.
- `BrickConnectors.analyze()` ajoute la détection des tenons sur les plans intérieurs, la recherche des sockets sur la grille LEGO et les boîtes de collision voxelisées.
- Le placement recherche des couples de connecteurs compatibles, aligne les repères, applique la rotation sélectionnée et refuse les collisions.
- Les pièces posées sont prises en compte dans les collisions du personnage et dans la synchronisation multijoueur.

## Ajouter d'autres pièces

Déposer chaque fichier `.dat` dans `assets/tiles/`, puis lancer à la racine du projet :

```powershell
node tools/update-assets.mjs
```

Le script ajoute les nouvelles pièces au catalogue à partir du nom de fichier et de l'en-tête LDraw, régénère les catalogues des modèles du personnage et copie les dépendances LDraw manquantes. Pour les têtes cuboïdes basées sur `s/19729s01.dat`, il place le raccord du cou au fond de la tête plutôt qu'à l'origine de la sous-pièce. Les entrées déjà présentes (et leurs connecteurs personnalisés) sont conservées. `node tools/update-assets.mjs --force` force le téléchargement des dépendances; `--catalogs-only` actualise les catalogues sans accès réseau.

Les catégories sont déduites du nom LDraw (brique, plaque, tuile, support ou pièce spéciale). Vérifier la catégorie d'une nouvelle pièce dans `assets/tiles/catalog.json` si son nom ne permet pas de la reconnaître. Les connecteurs sont détectés par le jeu; les connecteurs personnalisés peuvent toujours être déclarés dans ce fichier.

Cette procédure ajoute les pièces au menu Construction. La liste des pièces employées par la génération du monde reste définie dans `world-parts.js`.

## Remarque sur les fichiers reçus

L'archive `Lego.rar` ne contenait que les fichiers source JavaScript/HTML/CSS, sans le dossier d'assets complet. Le paquet mis à jour ajoute donc le `.dat` 99207 et son catalogue, mais conserve les dépendances LDraw et les autres assets déjà attendus par le jeu comme dépendances externes : ils doivent rester présents dans le projet complet pour que les modèles puissent se charger.
