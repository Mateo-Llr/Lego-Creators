// ==========================================================================
// Pièces LDraw réelles pour le MONDE (assets/tiles/*.dat) : à la place des briques / plaques / tenons générés.
// Pièces : plate 1x1 (3024, aussi source du tenon du terrain et de l'eau), briques 1x1 / 2x2 / 2x4 / 2x3 / 2x6
// et plaque 2x4 (maisons, troncs, cactus, pièces posées par le joueur, fleurs).
// Les rochers et feuillages 4x4 / 6x6 n'ont pas d'équivalent officiel : ils restent générés.
//
// Mécanisme : brickGeo() de core.js consulte geoCache[«LxPxH»] avant de générer une brique ; on y dépose les
// vraies géométries. Pour le terrain, terrainStudGeo (core.js, déclaré avec let) est remplacé par le vrai tenon de 3024.
// Si un fichier manque ou a de mauvaises dimensions, la forme générée reste en place (avertissement en console).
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
  // [fichier, nom, largeur (tenons, axe x), profondeur (axe z), hauteur (H = brique, P = plaque)]
  const PARTS=[
    ['3024.dat','Plate 1 x 1',1,1,P],
    ['3005.dat','Brick 1 x 1',1,1,H],
    ['3003.dat','Brick 2 x 2',2,2,H],
    ['3001.dat','Brick 2 x 4',4,2,H],
    ['3002.dat','Brick 2 x 3',3,2,H],
    ['2456.dat','Brick 2 x 6',6,2,H],
    ['3020.dat','Plate 2 x 4',4,2,P]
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
      const [file,name,w,d,h]=PARTS[i];
      if(r.status!=='fulfilled'){console.warn('[Monde] '+DIR+file+' ('+name+') indisponible, forme générée conservée :',r.reason&&r.reason.message||r.reason);return;}
      const g=r.value,s=g.boundingBox.getSize(new THREE.Vector3());
      if(Math.abs(s.x-w)>.06||Math.abs(s.z-d)>.06||Math.abs(s.y-(h+STUD_H))>.06){
        console.warn('[Monde] '+file+' : dimensions inattendues',s.toArray().map(v=>+v.toFixed(3)),'au lieu de',[w,h+STUD_H,d],'→ ignorée.');return;
      }
      geoCache[w+'x'+d+'x'+h]=g;
      if(w!==d)geoCache[d+'x'+w+'x'+h]=g.clone().rotateY(Math.PI/2);   // même pièce tournée d'un quart de tour
      if(file==='3024.dat'){
        try{terrainStudGeo=studOf(g);}                                 // terrain + eau : le vrai tenon
        catch(error){console.warn('[Monde] tenon du terrain inchangé :',error.message);}
      }
      applied.push(name);
    });
    if(!applied.length)throw new Error('aucune pièce de '+DIR+' n’a pu être chargée.');
    console.info('[Monde] pièces LDraw appliquées :',applied.join(', '));
    return applied.slice();
  })();
  ready.catch(error=>console.warn('[Monde]',error.message));

  window.WorldParts=Object.freeze({ready:()=>ready});
})();
