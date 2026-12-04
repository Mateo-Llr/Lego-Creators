# Catalogue des pièces constructibles

Les fichiers LDraw `.dat` à proposer dans le menu doivent être placés dans ce dossier. À la racine du projet, lancez ensuite :

```powershell
node tools/update-assets.mjs
```

Le script ajoute automatiquement les nouvelles pièces à `catalog.json`, en utilisant le nom du fichier comme identifiant et la description LDraw comme nom. Il met aussi à jour les catalogues des têtes, coiffures, jambes, casques et torses, puis télécharge les dépendances LDraw manquantes. Les entrées déjà présentes et leurs connecteurs personnalisés sont préservés.

Les catégories sont déduites du nom LDraw. Ajustez `catalog.json` manuellement si une pièce doit être classée autrement. `node tools/update-assets.mjs --catalogs-only` actualise les catalogues sans réseau; `--force` force le nouveau téléchargement des dépendances.

## Connecteurs déclarés à la main (optionnel)

Quand la détection automatique se trompe sur une pièce, on peut ajouter des connecteurs dans son entrée :

```json
"connectors": [
  { "type": "socket", "position": [10, "max", 10], "axis": [0, 1, 0], "depth": 4 }
],
"connectorMode": "add"
```

- `type` : `stud` (tenon), `socket` (creux), `bar`, `clip`. `role` se déduit du type (stud/bar = sortant, socket/clip = entrant).
- `position` : en LDU, repère LDraw (Y vers le bas). Chaque valeur est un nombre ou `"min"` / `"max"` / `"center"` (boîte englobante : `"max"` en Y = le dessous de la pièce).
- `axis` : direction qui sort de la pièce. Par défaut : tenon `[0,-1,0]` (vers le haut), creux `[0,1,0]` (ouvert vers le bas).
- `connectorMode` : `"add"` (défaut) complète la détection, `"replace"` l'ignore.
