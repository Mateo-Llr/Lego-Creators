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
// Maisons : la brique à relief de maçonnerie 98283 et les pentes 3040b / 3039 / 3038 / 3037 sont orientées automatiquement
// (clés « MASON:+z », « ROOF:3039:-x »… dans geoCache). Fichiers à télécharger en plus : 98283.dat, 3038.dat, 3037.dat.
// Porte : l'encadrement 60596 (1 x 4 x 6) remplace le vantail ouvert (clés « FRAME:60596:N » / « FRAME:60596:S » = porte sur le mur nord / sud). Fichier à télécharger : 60596.dat ; s'il manque, l'ancien vantail est conservé.
// Si l'un manque, core.js retombe sur des briques lisses / une toiture en gradins (aucune erreur).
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
    // Grandes tuiles : sols lisses des maisons (peu de joints). Un fichier absent est simplement ignoré (le sol utilise alors les tuiles plus petites).
    ['26603.dat','Tile 2 x 3',3,2,P,'tile'],
    ['87079.dat','Tile 2 x 4',4,2,P,'tile'],
    ['69729.dat','Tile 2 x 6',6,2,P,'tile'],
    ['1751.dat','Tile 4 x 4',4,4,P,'tile'],   // grandes tuiles : sols et routes en beaucoup moins de pièces
    ['10202.dat','Tile 6 x 6',6,6,P,'tile'],
    ['90498.dat','Tile 8 x 16',16,8,P,'tile'],
    // Pentes : modèles chargés et conservés dans le cache spécialisé.
    ['3039.dat','Slope 2 x 2 45°',2,2,2*H,'slope'],
    ['3040b.dat','Slope 2 x 1 45°',2,1,2*H,'slope'],
    ['13548.dat','Slope curved 2 x 2',2,2,2*H,'slope'],
    // Fenêtre 1x4x3 (hauteur 3 briques) - chargée comme pièce standard
    ['60594.dat','Window 1 x 4 x 3',4,1,3*H],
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

  const loadMemo=new Map();
  const loadOnce=file=>{let p=loadMemo.get(file);if(!p){p=load(file);loadMemo.set(file,p);}return p;};   // une même pièce n'est lue qu'une fois (pièces ordinaires + pièces orientées des maisons)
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

  // ---------- Pièces ORIENTÉES pour les maisons ----------
  // · Brique 1x2 à relief de maçonnerie (98283) : clés « MASON:+z » … = pièce dont la face en relief regarde dans ce sens.
  // · Pentes 2xN (3040b, 3039, 3038, 3037) : clés « ROOF:fichier:+z » … = pièce dont la pente descend vers ce sens (vers l'extérieur du toit).
  // L'orientation d'origine des fichiers LDraw n'est pas supposée : elle est MESURÉE (face la plus découpée, normales inclinées),
  // puis la pièce est tournée d'un quart de tour autant de fois que nécessaire. Une pièce absente ou inattendue est simplement ignorée :
  // core.js retombe alors sur des briques lisses / un toit en gradins.
const MASONRY=['98283.dat','Brick masonry 1 x 2'];
const EMBOSSED=['15533.dat','Brick embossed 1 x 4'];
const ROOF_PARTS=[['3040b.dat','Slope 2 x 1',1],['3039.dat','Slope 2 x 2',2],['3038.dat','Slope 2 x 3',3],['3037.dat','Slope 2 x 4',4]];   // [fichier, nom, largeur latérale]
  const AXES={'+x':[1,0],'-x':[-1,0],'+z':[0,1],'-z':[0,-1]};
  const faceOf=(x,z)=>Math.abs(x)>=Math.abs(z)?(x>=0?'+x':'-x'):(z>=0?'+z':'-z');
  function turnTo(g,from,to){   // copie tournée autour de Y pour que la direction `from` devienne `to`
    const f=AXES[from],t=AXES[to];
    for(let k=0;k<4;k++){
      const a=k*Math.PI/2,c=Math.round(Math.cos(a)),s=Math.round(Math.sin(a));
      if(f[0]*c+f[1]*s===t[0]&&-f[0]*s+f[1]*c===t[1]){
        const r=g.clone();if(k)r.rotateY(a);r.computeBoundingBox();r.computeBoundingSphere();return r;
      }
    }
    return null;
  }
  function reliefFace(g){   // face latérale portant le relief : celle qui a le plus de triangles tournés vers l'extérieur près du bord
    const pos=g.attributes.position.array,nor=g.attributes.normal.array,bb=g.boundingBox;
    const half={x:(bb.max.x-bb.min.x)/2,z:(bb.max.z-bb.min.z)/2},cnt={'+x':0,'-x':0,'+z':0,'-z':0};
    for(let i=0;i<pos.length;i+=9){
      const cx=(pos[i]+pos[i+3]+pos[i+6])/3,cz=(pos[i+2]+pos[i+5]+pos[i+8])/3,nx=nor[i],nz=nor[i+2];
      if(nx>.85&&cx>half.x-.25)cnt['+x']++;
      else if(nx<-.85&&-cx>half.x-.25)cnt['-x']++;
      else if(nz>.85&&cz>half.z-.25)cnt['+z']++;
      else if(nz<-.85&&-cz>half.z-.25)cnt['-z']++;
    }
    const order=Object.keys(cnt).sort((a,b)=>cnt[b]-cnt[a]);
    // Si les deux meilleures faces sont proches (symétrie), prendre la première
    const best=order[0], second=order[1];
    if(cnt[best]>=3&&(!second||cnt[best]>=1.2*cnt[second]||(cnt[best]===cnt[second]&&['+x','-x'].includes(best)))) return best;
    return null;
  }
  function slopeFace(g){   // sens de descente de la pente : somme (pondérée par l'aire) des normales horizontales des faces inclinées
    const pos=g.attributes.position.array,nor=g.attributes.normal.array;let sx=0,sz=0;
    for(let i=0;i<pos.length;i+=9){
      const ny=nor[i+1];if(ny<.25||ny>.95)continue;
      const a=Math.abs((pos[i+3]-pos[i])*(pos[i+8]-pos[i+2])-(pos[i+6]-pos[i])*(pos[i+5]-pos[i+2]))/2;
      sx+=nor[i]*a;sz+=nor[i+2]*a;
    }
    return Math.hypot(sx,sz)<1e-5?null:faceOf(sx,sz);
  }
  const sizeOf=g=>g.boundingBox.getSize(new THREE.Vector3());
  // Encadrement de porte 1 x 4 x 6. Si le côté « feuillure » est du mauvais côté dans le monde, passer FRAME_FLIP à true.
  const FRAME=['60596.dat','Door frame 1 x 4 x 6'],FRAME_FLIP=false;
  async function loadSpecials(){
    // --- maçonnerie ---
    try{
      const g=await loadOnce(MASONRY[0]),face=reliefFace(g),s=sizeOf(g);
      if(!face)throw new Error('face en relief introuvable');
      const flat=Math.abs(s.x-2)<.15&&Math.abs(s.z-1)<.15||Math.abs(s.x-1)<.15&&Math.abs(s.z-2)<.15;
      if(!flat||Math.abs(s.y-(H+STUD_H))>.1)throw new Error('dimensions inattendues '+s.toArray().map(v=>+v.toFixed(3)));
      const long=s.x>s.z?'x':'z';
      if(face[1]===long)throw new Error('le relief n’est pas sur un grand côté');
      let ok=0;
      for(const dir of Object.keys(AXES)){
        const r=turnTo(g,face,dir);if(!r)continue;geoCache['MASON:'+dir]=r;ok++;
      }
      if(ok===4)applied.push(MASONRY[1]);
    }catch(error){console.warn('[Monde] '+DIR+MASONRY[0]+' ('+MASONRY[1]+') ignorée :',error.message||error);}
    // --- brique 1x4 à relief (15533) ---
    try{
      const g=await loadOnce(EMBOSSED[0]),face=reliefFace(g),s=sizeOf(g);
      if(!face)throw new Error('face en relief introuvable');
      const flat=Math.abs(s.x-4)<.15&&Math.abs(s.z-1)<.15||Math.abs(s.x-1)<.15&&Math.abs(s.z-4)<.15;
      if(!flat||Math.abs(s.y-(H+STUD_H))>.1)throw new Error('dimensions inattendues '+s.toArray().map(v=>+v.toFixed(3)));
      const long=s.x>s.z?'x':'z';
      if(face[1]===long)throw new Error('le relief n’est pas sur un grand côté');
      let ok=0;
      for(const dir of Object.keys(AXES)){
        const r=turnTo(g,face,dir);if(!r)continue;geoCache['EMBOSSED:'+dir]=r;ok++;
      }
      if(ok===4)applied.push(EMBOSSED[1]);
    }catch(error){console.warn('[Monde] '+DIR+EMBOSSED[0]+' ('+EMBOSSED[1]+') ignorée :',error.message||error);}
    // --- encadrement de porte ---
    try{
      const g=await loadOnce(FRAME[0]),s=sizeOf(g);
      if(Math.abs(s.x-4)>.15||Math.abs(s.z-1)>.15||s.y<6*H-.1||s.y>6*H+STUD_H+.1)throw new Error('dimensions inattendues '+s.toArray().map(v=>+v.toFixed(3)));
      const turned=g.clone().rotateY(Math.PI);turned.computeBoundingBox();turned.computeBoundingSphere();
      geoCache['FRAME:60596:N']=FRAME_FLIP?turned:g;geoCache['FRAME:60596:S']=FRAME_FLIP?g:turned;
      applied.push(FRAME[1]);
    }catch(error){console.warn('[Monde] '+DIR+FRAME[0]+' ('+FRAME[1]+') ignorée :',error.message||error);}
    // --- pentes de toit ---
    await Promise.all(ROOF_PARTS.map(async([file,name,lat])=>{
      try{
        const g=await loadOnce(file),face=slopeFace(g),s=sizeOf(g);
        if(!face)throw new Error('pente introuvable');
        const along=face[1],depth=along==='x'?s.x:s.z,side=along==='x'?s.z:s.x;
        if(Math.abs(depth-2)>.15||Math.abs(side-lat)>.15||Math.abs(s.y-(H+STUD_H))>.12)throw new Error('dimensions inattendues '+s.toArray().map(v=>+v.toFixed(3)));
        let ok=0;
        for(const dir of Object.keys(AXES)){
          const r=turnTo(g,face,dir);if(!r)continue;geoCache['ROOF:'+file.replace('.dat','')+':'+dir]=r;ok++;
        }
        if(ok===4)applied.push(name+' (toit)');
      }catch(error){console.warn('[Monde] '+DIR+file+' ('+name+') ignorée pour les toits :',error.message||error);}
    }));
  }
  const ready=(async()=>{
    const results=await Promise.allSettled(PARTS.map(p=>loadOnce(p[0])));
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
    await loadSpecials();   // maçonnerie + pentes des maisons : jamais bloquant
    // Variantes allégées du terrain / de l'eau (core.js) : calculées ici, pendant le chargement, pour ne rien coûter en jeu.
    try{if(typeof prepareTerrainGeometry==='function')prepareTerrainGeometry();}catch(error){console.warn('[Monde] allègement du terrain impossible (géométries complètes utilisées) :',error);}
    console.info('[Monde] pièces LDraw appliquées :',applied.join(', '));
    return applied.slice();
  })();
  ready.catch(error=>console.warn('[Monde]',error.message));

  // Formes plaques / briques / tuiles réellement chargées : [{id, w, d, h, tile}] (utilisé par world-assets.js pour exporter un asset en construction du builder)
  const shapes=()=>PARTS.filter(p=>p[5]!=='slope'&&geoCache[p[5]==='tile'?'TILE:'+p[2]+'x'+p[3]:p[2]+'x'+p[3]+'x'+p[4]]).map(p=>({id:p[0].replace(/\.dat$/i,''),w:p[2],d:p[3],h:p[4],tile:p[5]==='tile'}));
  window.WorldParts=Object.freeze({ready:()=>ready,shapes});
})();
