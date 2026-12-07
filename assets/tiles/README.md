# Catalogue des pièces constructibles

Les fichiers LDraw `.dat` se placent dans `assets/tiles/`. Le catalogue `catalog.json` référence ces fichiers ; les connecteurs personnalisés déjà définis sont conservés par le scanner.

Depuis la racine du projet :

```bash
node assets/update-assets.mjs catalog
node assets/update-assets.mjs scan
node assets/update-assets.mjs doctor
```

`scan` vérifie les lignes LDraw, les fichiers absents et les sous-pièces ayant une matrice de rotation/inclinaison. Il écrit `assets/tiles/scan-report.json`. Ce rapport est un diagnostic géométrique : il ne déclare pas automatiquement un trou comme connecteur, car un trou visuel n'est pas nécessairement fonctionnel.

## Connecteurs personnalisés

Quand l'analyse automatique ne reconnaît pas un connecteur, ajoutez-le à l'entrée correspondante de `catalog.json` :

```json
{
  "type": "socket",
  "role": "input",
  "position": [10, "max", 10],
  "axis": [0.35, 0.86, 0.37],
  "up": [0, 0, 1],
  "radius": 6,
  "depth": 4
}
```

- `type` : `stud`, `socket`, `bar`, `clip`, `axle`, `axlehole`, `wpin`, `whole`, `tyre` ou `rim`.
- `position` : coordonnées LDU dans le repère LDraw ; une coordonnée peut être un nombre ou `"min"`, `"max"`, `"center"`.
- `axis` : direction unitaire (ou normalisée à la lecture) du connecteur, dans le repère de la pièce. Les axes inclinés sont pris en charge.
- `up` : direction de référence pour l'orientation autour de l'axe. Elle est automatiquement projetée dans le plan perpendiculaire à `axis`.
- `radius` et `depth` : rayon et profondeur en LDU.
- `hole` / `rod` : précisent la nature d'un trou traversant ou d'une tige lorsqu'elle est pertinente.
- `connectorMode` : `"add"` (défaut) ajoute les connecteurs déclarés ; `"replace"` remplace uniquement les types déclarés, en conservant les autres familles détectées.

Les connecteurs doivent décrire une possibilité d'assemblage réelle, pas simplement un cercle visible dans le maillage. Pour les trous Technic, distinguez les trous ronds et les trous d'axe en croix.
