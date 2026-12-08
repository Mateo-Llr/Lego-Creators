// ==========================================================================
// Pièces LDraw réelles pour le MONDE (assets/tiles/*.dat) : à la place des briques / plaques / tenons générés.
// Palette LDraw étendue : plaques de 1x1 à 6x8 (dont la 3x3 11212), et briques de 1x1 à 2x10.
// Le terrain choisit les empreintes adaptées par pavage greedy, les grandes pièces couvrant les plateaux
// et les petites épousant les zones étroites. 30008 est l'alias transparent de la 3024, même géométrie.
// Les arbres (tronc 3005, feuillage en briques 2x6 / 2x4 / 2x2), rochers, maisons, cactus, fleurs et l'eau
// n'utilisent que ces pièces : core.js ne fabrique plus aucune brique.
//
// Mécanisme : brickGeo() de core.js lit geoCache[«LxPxH»] ; on y dépose les vraies géométries. Pour le terrain et l'eau,
// terrainStudGeo (core.js, déclaré avec let) reçoit le vrai tenon de 3024.
// Aucune forme de secours : un fichier manquant ou aux dimensions inattendues est ignoré (avertissement en console) et le pavage
// n'utilise alors que les empreintes chargées. La plate 3024 est indispensable : sans elle, ready() est rejetée.
//
// À charger APRÈS figure.js (loadDatModel, LDRAW_SCALE, mergeGeos) et AVANT app.js.
// Télécharger les fichiers :  node tools/fetch-parts.mjs
// API : window.WorldParts.ready() → Promise<liste des pièces appliquées>
// ==========================================================================
(()=>{
  'use strict';
  if(typeof THREE==='undefined'||typeof loadDatModel!=='function'||typeof LDRAW_SCALE==='undefined'||typeof mergeGeos!=='function'||typeof geoCache==='undefined'){
    console.warn('[Monde] dépendances manquantes : charger world-parts.js après figure.js.');return;
  }
  const DIR='assets/tiles/';
  // [fichier, nom, largeur (tenons), profondeur (tenons), hauteur]
  // Palette orientée terrain : petites plaques pour les détails, formats longs pour
  // réduire les joints, et grandes plaques carrées/rectangulaires pour les plateaux.
  // 30008 est un alias LDraw de 3024 (plate 1x1 transparente), pas une forme distincte.
  const PARTS=[
    // Plaques : les plus grands formats sont chargés en priorité par le pavage du terrain.
    ['3036.dat','Plate 6 x 8',8,6,P],
    ['3958.dat','Plate 6 x 6',6,6,P],
    ['3035.dat','Plate 4 x 8',8,4,P],
    ['3032.dat','Plate 4 x 6',6,4,P],
    ['3031.dat','Plate 4 x 4',4,4,P],
    ['11212.dat','Plate 3 x 3',3,3,P],
    ['3832.dat','Plate 2 x 10',10,2,P],
    ['3034.dat','Plate 2 x 8',8,2,P],
    ['3795.dat','Plate 2 x 6',6,2,P],
    ['3020.dat','Plate 2 x 4',4,2,P],
    ['3021.dat','Plate 2 x 3',3,2,P],
    ['3022.dat','Plate 2 x 2',2,2,P],
    ['3460.dat','Plate 1 x 8',8,1,P],
    ['3666.dat','Plate 1 x 6',6,1,P],
    ['3710.dat','Plate 1 x 4',4,1,P],
    ['3623.dat','Plate 1 x 3',3,1,P],
    ['3023.dat','Plate 1 x 2',2,1,P],
    ['3024.dat','Plate 1 x 1',1,1,P],
    // Tuiles lisses : même empreinte qu'une plate, mais sans tenons.
    ['3070b.dat','Tile 1 x 1',1,1,P,'tile'],
    ['3069b.dat','Tile 1 x 2',2,1,P,'tile'],
    ['3068b.dat','Tile 2 x 2',2,2,P,'tile'],
    ['2431.dat','Tile 1 x 4',4,1,P,'tile'],
    ['6636.dat','Tile 1 x 6',6,1,P,'tile'],
    ['4162.dat','Tile 1 x 8',8,1,P,'tile'],
    // Pentes : modèles chargés et conservés dans le cache spécialisé.
    ['3039.dat','Slope 2 x 2 45°',2,2,2*H,'slope'],
    ['3040b.dat','Slope 2 x 1 45°',2,1,2*H,'slope'],
    ['13548.dat','Slope curved 2 x 2',2,2,2*H,'slope'],
    // Briques : reliefs de trois plates ou plus, avec empreintes variées.
    ['3006.dat','Brick 2 x 10',10,2,H],
    ['3007.dat','Brick 2 x 8',8,2,H],
    ['2456.dat','Brick 2 x 6',6,2,H],
    ['3001.dat','Brick 2 x 4',4,2,H],
    ['3002.dat','Brick 2 x 3',3,2,H],
    ['3003.dat','Brick 2 x 2',2,2,H],
    ['3008.dat','Brick 1 x 8',8,1,H],
    ['3009.dat','Brick 1 x 6',6,1,H],
    ['3010.dat','Brick 1 x 4',4,1,H],
    ['3622.dat','Brick 1 x 3',3,1,H],
    ['3004.dat','Brick 1 x 2',2,1,H],
    ['3005.dat','Brick 1 x 1',1,1,H]
  ];
  const STUD_H=4*LDRAW_SCALE;                        // hauteur d'un tenon LDraw (4 LDU)

  async function load(file){
    const model=await loadDatModel({url:DIR+file,file,library:'official'});
    model.rotation.x=Math.PI;                        // repère LDraw (Y vers le bas) → Y vers le haut
    model.scale.setScalar(LDRAW_SCALE);
    model.updateMatrixWorld(true);
    const parts=[];
    model.traverse(node=>{
      if(!node.isMesh)return;                        // les arêtes (lignes) sont ignorées
      const g=node.geometry.clone();g.applyMatrix4(node.matrixWorld);parts.push(g);
    });
    if(!parts.length)throw new Error('le fichier ne contient aucune surface');
    const merged=mergeGeos(parts);parts.forEach(g=>g.dispose());
    merged.computeBoundingBox();
    const c=merged.boundingBox.getCenter(new THREE.Vector3());
    merged.translate(-c.x,-merged.boundingBox.min.y,-c.z);   // centré en x/z, dessous à y=0 comme brickGeo()
    merged.computeBoundingBox();merged.computeBoundingSphere();
    return merged;
  }

  // Tenon seul extrait de la plaque 1x1 : on garde les triangles qui dépassent du dessus de la plaque
  // (paroi + calotte), pas le dessus plat ni le disque du dessous (invisible). Centré verticalement sur -SH/2,
  // pour que writeColumn() (tenon à top+SH/2) le pose directement sur la colonne.
  function studOf(plate){
    const pos=plate.attributes.position.array,nor=plate.attributes.normal.array,top=P,P2=[],N2=[];
    for(let i=0;i<pos.length;i+=9){
      const lo=Math.min(pos[i+1],pos[i+4],pos[i+7]),hi=Math.max(pos[i+1],pos[i+4],pos[i+7]);
      if(lo<top-.004||hi<=top+.001)continue;
      for(let k=0;k<9;k++){P2.push(pos[i+k]);N2.push(nor[i+k]);}
    }
    if(!P2.length)throw new Error('aucun tenon trouvé dans la plaque');
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(P2,3));
    g.setAttribute('normal',new THREE.Float32BufferAttribute(N2,3));
    g.translate(0,-(top+SH/2),0);g.computeBoundingBox();g.computeBoundingSphere();
    return g;
  }

  const applied=[];
  const ready=(async()=>{
    const results=await Promise.allSettled(PARTS.map(p=>load(p[0])));
    results.forEach((r,i)=>{
      const [file,name,w,d,h,kind='solid']=PARTS[i];
      if(r.status!=='fulfilled'){console.warn('[Monde] '+DIR+file+' ('+name+') indisponible, pièce ignorée :',r.reason&&r.reason.message||r.reason);return;}
      const g=r.value,s=g.boundingBox.getSize(new THREE.Vector3());
      const expectedY=kind==='tile'?h:h+STUD_H;
      // Les pentes ont souvent un encombrement LDraw différent de leur empreinte nominale
      // (chanfreins, talon et orientation). On vérifie qu'elles ont une géométrie valide,
      // mais on ne les rejette pas avec le contrôle strict réservé aux plaques/tiles.
      if(kind!=='slope'&&(Math.abs(s.x-w)>.08||Math.abs(s.z-d)>.08||Math.abs(s.y-expectedY)>.08)){
        console.warn('[Monde] '+file+' : dimensions inattendues',s.toArray().map(v=>+v.toFixed(3)),'→ pièce ignorée.');return;
      }
      if(kind==='tile'){
        geoCache['TILE:'+w+'x'+d]=g;
        if(w!==d)geoCache['TILE:'+d+'x'+w]=g.clone().rotateY(Math.PI/2);
      }else if(kind==='slope'){
        // Cache spécialisé : les pièces inclinées sont disponibles sans être confondues avec des plaques.
        geoCache['SLOPE:'+file.replace('.dat','')]=g;
      }else{
        geoCache[w+'x'+d+'x'+h]=g;
        if(w!==d)geoCache[d+'x'+w+'x'+h]=g.clone().rotateY(Math.PI/2);
      }   // même pièce tournée d'un quart de tour
      if(file==='3024.dat'){
        try{terrainStudGeo=studOf(g);}                                 // terrain + eau : le vrai tenon
        catch(error){console.warn('[Monde] tenon du terrain indisponible :',error.message);}
      }
      applied.push(name);
    });
    if(!applied.length)throw new Error('aucune pièce de '+DIR+' n’a pu être chargée.');
    if(!geoCache['1x1x'+P])throw new Error('la plate 3024 ('+DIR+'3024.dat) est indispensable au terrain.');
    if(!terrainStudGeo)throw new Error('tenon du terrain introuvable (3024.dat).');
    // Variantes allégées du terrain / de l'eau (core.js) : calculées ici, pendant le chargement, pour ne rien coûter en jeu.
    try{if(typeof prepareTerrainGeometry==='function')prepareTerrainGeometry();}catch(error){console.warn('[Monde] allègement du terrain impossible (géométries complètes utilisées) :',error);}
    console.info('[Monde] pièces LDraw appliquées :',applied.join(', '));
    return applied.slice();
  })();
  ready.catch(error=>console.warn('[Monde]',error.message));

  window.WorldParts=Object.freeze({ready:()=>ready});
})();
