# Villes procédurales — Brick World

## Fonctionnement

- Les villes sont déterministes à partir de la graine du monde. Elles apparaissent dans le monde étendu, sur une grille de 560 tenons, avec une probabilité de placement nettement augmentée, avec des dimensions variables, avec un rayon de 190 à 260 tenons.
- Le coeur urbain est nivelé par le générateur de terrain lui-même et rejoint progressivement le relief naturel. Les rivières, océans et biomes restent gérés par le terrain existant.
- Le réseau viaire utilise des avenues croisées espacées d'environ 52 tenons. Chaque avenue fait 24 tenons de large : trottoir 4 + chaussée 16 (deux voies avec double ligne jaune au centre) + trottoir 4.
- Les quartiers périphériques reçoivent des maisons basses ; le centre peut recevoir des immeubles de plusieurs dizaines de briques de haut.
- Les bâtiments et routes sont générés au chargement des chunks proches. À distance intermédiaire, quelques silhouettes d'immeubles restent visibles.
- Les PNJ apparaissent prioritairement sur les voies piétonnes et les routes en ville. La limite locale passe à 20 PNJ en ville, et reste à 8 ailleurs.

## Pièces LEGO

Aucun modèle custom n'est utilisé. Les villes réutilisent les pièces LDraw déjà déclarées par `world-parts.js` :
- Plates de route, notamment la 2 x 6 (`3795.dat`)
- Briques 2 x 2 (`3003.dat`), 2 x 4 (`3001.dat`), 2 x 6 (`2456.dat`) et 2 x 8 (`3007.dat`)
- Petites briques pour les fenêtres et les détails, ainsi que les plates du catalogue existant

Conserver le dossier `assets/tiles/` du projet. Si des fichiers LDraw manquent, le chargeur les signale dans la console et les éléments qui en dépendent peuvent être omis.

## Fichiers modifiés

- `core.js` : nivellement urbain déterministe, planification des villes, routes, trottoirs, maisons, immeubles et silhouettes LOD
- `npc.js` : priorité de spawn sur les routes en ville et population urbaine augmentée
- `CHANGELOG-LEGO.md` : journal de la fonctionnalité

## Sauvegardes

Les villes sont régénérées depuis la graine sauvegardée. Les mondes existants conservent donc leur graine et leurs constructions personnelles ; les nouveaux éléments urbains apparaissent après rechargement et génération des chunks concernés.


## Correctif visuel et streaming
- Suppression des silhouettes lointaines en colonnes verticales.
- Les villes sont reconstruites avec leurs chunks aux niveaux de détail proches (LOD 0 à 2) : le remplacement d'un chunk ne laisse plus un vide urbain.
- Routes et trottoirs pavés en tuiles LEGO lisses 2×2, sur une grille globale commune, avec bandes jointives et intersections pavées sans coupure.
- Le terrain est aplani sur presque toute l'emprise urbaine pour fournir une assise régulière aux tuiles.

## Correctif — façades pleines et optimisation
- Les bâtiments ont désormais des murs continus sur leurs quatre côtés, sans simple ossature apparente.
- Les toitures sont pavées avec des plates LEGO.
- Les pièces des villes sont regroupées par géométrie et couleur en lots instanciés par chunk, ce qui réduit fortement les appels de dessin.
- Les routes ne créent plus un objet de rendu distinct par tuile et ne polluent plus la grille de collision.
