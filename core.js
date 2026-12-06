// Dimensions réelles LEGO en mm, converties en "studs" (1 stud = 8 mm)
const MM=1/8, H=9.6*MM, P=3.2*MM, SR=2.4*MM, SH=1.7*MM;
// Palette LEGO et couleurs du jeu : voir palette.js (chargé avant ce fichier)
const G=Palette.game;
const lin=h=>new THREE.Color(h).convertSRGBToLinear();
// ---------- Réglages du rendu (un seul endroit pour ajuster l'ambiance) ----------
// Objectif : le rendu des jeux LEGO (LEGO Worlds, LEGO Movie) : couleurs franches fidèles à la palette, plastique brillant,
// ombres douces et bleutées, ciel bleu vif. Repères visés pour une brique de couleur C (palette.js) :
//   dessus au soleil ≈ C · côté éclairé ≈ 85 % de C · côté à l'ombre ≈ 70 % de C (teinte un peu froide).
// sun / hemi / fill : intensités MAXIMALES (midi) du soleil, du ciel (ambiance, qui déboûche les ombres) et du contre-jour.
// exposure / knee : exposition, et seuil (0-1) au-dessus duquel les hautes lumières sont écrasées EN CONSERVANT LA TEINTE
//   (l'ancienne courbe ACES par canal délavait les couleurs vives).
// saturation : 1 = neutre, >1 = plus vif ; contrast : S léger ; split : teinte froide des ombres / chaude des lumières.
// clearcoat / envMap : brillance et reflets du plastique (trop haut : voile blanc qui délave la couleur).
// fogNear / fogFar : brume atmosphérique bleutée (plus elle commence près, plus le lointain paraît profond).
const LOOK={sun:.94,hemi:.48,fill:.24,exposure:1.035,knee:.84,saturation:1.065,contrast:.16,split:.48,
  clearcoat:.24,clearcoatRoughness:.24,envMap:.30,
  fogNear:170,fogFar:720,
  skyHorizon:0xA8D9FF,skyZenith:0x1F70F2,fogDay:0xAEDDFF,
  cloudCover:.52,cloudSpeed:1,          // nuages procéduraux (ciel) : couverture (0,45 = très nuageux · 0,52 = cumulus épars · 0,62 = quelques nuages), vitesse de dérive
  dayStart:215};        // la partie démarre à ce temps (s) du cycle de 480 s : 0 = minuit, 120 = aube, 240 = midi (soleil au zénith), 360 = crépuscule
const R=.45, STEP=.45, BASE=P, HALF=48;

const renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance',stencil:false});   // GPU dédié si disponible ; le stencil n'est jamais utilisé
renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
renderer.shadowMap.enabled=true; renderer.outputEncoding=THREE.sRGBEncoding;
document.body.appendChild(renderer.domElement);
renderer.shadowMap.type=THREE.PCFSoftShadowMap;
const scene=new THREE.Scene(); scene.fog=new THREE.Fog(lin(LOOK.fogDay),LOOK.fogNear,LOOK.fogFar);
// Matrices figées : la scène ne bouge jamais, donc elle ne force plus le recalcul de tout l'arbre à chaque rendu (3-4 par image).
// Les objets dynamiques (matrixAutoUpdate=true) se mettent à jour comme avant ; les briques posées sont figées dans addBrick().
// Si une pièce ou le « fantôme » de pose s'affiche mal, mettre FREEZE_MATRICES à false.
const FREEZE_MATRICES=true;
if(FREEZE_MATRICES){
  scene.matrixAutoUpdate=false;
  const sceneAdd=scene.add;
  scene.add=function(){sceneAdd.apply(this,arguments);for(let i=0;i<arguments.length;i++){const o=arguments[i];if(o&&o.isObject3D)o.matrixWorldNeedsUpdate=true;}return this;};   // tout objet ajouté est calculé au moins une fois
}
const cam=new THREE.PerspectiveCamera(55,1,.05,1400);
// Ciel type LEGO Worlds : zénith bleu franc, horizon clair qui rejoint la brume, disque de soleil net + halo chaud.
// Les couleurs viennent de LOOK (skyHorizon / skyZenith) ; la brume du terrain lointain (fogDay) doit rester proche de l'horizon.
const skyMat=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,fog:false,
  uniforms:{sun:{value:new THREE.Vector3(24,38,16).normalize()},night:{value:0},time:{value:0},
    horizon:{value:new THREE.Color(LOOK.skyHorizon)},zenith:{value:new THREE.Color(LOOK.skyZenith)},
    cover:{value:LOOK.cloudCover},windSpeed:{value:LOOK.cloudSpeed}},
  vertexShader:'varying vec3 v;void main(){v=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:`varying vec3 v;uniform vec3 sun,horizon,zenith;uniform float night,time,cover,windSpeed;
// ---- bruit de valeur + mouvement brownien fractal (fbm) : aucune texture, aucun modèle 3D ----
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
const mat2 ROT=mat2(1.6,1.2,-1.2,1.6);                       // rotation + facteur 2 entre octaves : pas d'alignement sur les axes
float fbm4(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vnoise(p);p=ROT*p;a*=.5;}return s/.9375;}
float fbm3(vec2 p){float a=.5,s=0.;for(int i=0;i<3;i++){s+=a*vnoise(p);p=ROT*p;a*=.5;}return s/.875;}
// Densité du nuage au point p du plan : grandes masses + détail déformé par ces masses (bords effilochés, tourbillonnants).
float dens(vec2 p,float t,bool fine){
  vec2 w=vec2(t*.0125,t*.0045);
  float b=fine?fbm4(p*.75+w):fbm3(p*.75+w);
  float d=fine?fbm4(p*3.+w*1.8+b*1.7):fbm3(p*3.+w*1.8+b*1.7);
  return b*.66+d*.42;
}
void main(){
  float h=clamp(v.y,0.,1.);
  vec3 c=mix(horizon,zenith,pow(h,.45));c=mix(c,horizon*1.04,(1.-smoothstep(0.,.16,h))*.6);   // dégradé + bande claire d'horizon (fond avec la brume)
  float d=max(dot(v,sun),0.);
  vec3 glow=vec3(1.,.82,.52)*(pow(d,1400.)*2.4+pow(d,70.)*.32+pow(d,7.)*.10);                   // disque, halo, lueur chaude
  float cloudA=0.;vec3 cloudC=vec3(1.);
  if(v.y>.015){                                                  // sous l'horizon : le terrain recouvre, aucun calcul
    vec2 p=v.xz/(v.y+.16)*2.2;                                   // projection sur un plan de nuages : perspective et horizon naturels
    float C=cover,t=time*windSpeed;
    float f=dens(p,t,true);
    cloudA=smoothstep(C,C+.14,f);
    if(cloudA>.002){
      float thick=smoothstep(C,C+.36,f);                         // cœur du nuage (épais) / bord (mince)
      vec2 toSun=normalize(sun.xz+vec2(1e-4))*.16;
      float shadow=smoothstep(C,C+.30,dens(p+toSun,t,false));    // le nuage est-il à l'ombre d'un autre côté du soleil ?
      float lit=clamp(1.-shadow*.72,0.,1.)*(1.-thick*.42);
      float warm=1.-smoothstep(.0,.5,sun.y);                     // soleil bas : nuages dorés
      vec3 top=mix(vec3(1.,.99,.96),vec3(1.,.66,.40),warm*.85);
      vec3 under=mix(vec3(.58,.68,.88),vec3(.55,.45,.62),warm*.7);   // dessous bleu-gris (violacé au crépuscule)
      cloudC=mix(under,top,clamp(lit+.22,0.,1.));
      cloudC+=vec3(1.,.9,.7)*pow(d,10.)*(1.-thick)*.5;           // liseré argenté face au soleil
      cloudA*=smoothstep(.015,.2,v.y);                           // fondu vers l'horizon (voile atmosphérique)
      cloudC=mix(cloudC,horizon*1.04,(1.-smoothstep(.02,.3,v.y))*.55);
    }
  }
  c+=glow*(1.-cloudA*.9);                                        // les nuages voilent le soleil
  c=mix(c,cloudC,cloudA);
  c=mix(c,vec3(.03,.05,.14),night*.94);
  gl_FragColor=vec4(pow(c,vec3(2.2)),1.);
  #include <encodings_fragment>
}`});
const skyMesh=new THREE.Mesh(new THREE.SphereGeometry(300,32,16),skyMat);skyMesh.frustumCulled=false;skyMesh.renderOrder=-1000;   // dessiné en premier : ne masque jamais le terrain lointain
scene.add(skyMesh);
try{ // reflets doux du ciel sur le plastique
  const pm=new THREE.PMREMGenerator(renderer),es=new THREE.Scene();es.add(new THREE.Mesh(new THREE.SphereGeometry(100,32,16),skyMat));
  const sb=new THREE.Mesh(new THREE.PlaneGeometry(70,34),new THREE.MeshBasicMaterial({color:new THREE.Color(2.2,2,1.8),side:THREE.DoubleSide}));
  sb.position.set(32,62,20);sb.lookAt(0,0,0);es.add(sb);                 // boîte à lumière : reflets nets sur le plastique
  const gd=new THREE.Mesh(new THREE.CircleGeometry(300,24),new THREE.MeshBasicMaterial({color:G.groundBounce}));
  gd.rotation.x=-Math.PI/2;gd.position.y=-25;es.add(gd);                 // rebond vert de l'herbe
  scene.environment=pm.fromScene(es,.02).texture;
}catch(e){}
const hemi=new THREE.HemisphereLight(0xcfe6ff,0x9bb26a,LOOK.hemi+.1);scene.add(hemi);
const sun=new THREE.DirectionalLight(0xffeccc,LOOK.sun); sun.position.set(24,38,16); sun.castShadow=true;
sun.shadow.mapSize.set(3072,3072); sun.shadow.bias=-.00025; sun.shadow.normalBias=.025; sun.shadow.radius=4;
Object.assign(sun.shadow.camera,{left:-28,right:28,top:28,bottom:-28,near:1,far:120});
scene.add(sun,sun.target);
const fill=new THREE.DirectionalLight(0x9cc8ff,LOOK.fill);fill.position.set(-20,14,-18);scene.add(fill); // lumière de contre-jour froide
// Océan en tuiles LEGO instanciées (les nuages sont dans le shader du ciel, ci-dessus)

// Toutes les pièces du monde sont de vraies pièces LDraw (assets/tiles/*.dat), chargées par world-parts.js
// qui remplit geoCache avant la génération du monde. Aucune forme n'est fabriquée ici.
// Clés : «LxPxH» (plates / briques), «TILE:LxP» (tuiles), «SLOPE:fichier» (pentes).
const geoCache={};
// Tenon du terrain et de l'eau : extrait de la vraie plate 3024 par world-parts.js.
let terrainStudGeo=null;
function mergeGeos(list){
  const PA=[],NA=[];
  list.forEach(g=>{const n=g.index?g.toNonIndexed():g;PA.push(n.attributes.position.array);NA.push(n.attributes.normal.array);});
  const cat=a=>{let t=0;a.forEach(x=>t+=x.length);const o=new Float32Array(t);let k=0;a.forEach(x=>{o.set(x,k);k+=x.length;});return o;};
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(cat(PA),3));g.setAttribute('normal',new THREE.BufferAttribute(cat(NA),3));return g;
}
const hasBrickGeo=(w,d,h)=>!!geoCache[w+'x'+d+'x'+h];
const missingGeoWarned=new Set();
function brickGeo(w,d,h){   // géométrie LDraw de la pièce w×d×h, ou null si elle n'est pas chargée
  const key=w+'x'+d+'x'+h,g=geoCache[key];
  if(g)return g;
  if(!missingGeoWarned.has(key)){missingGeoWarned.add(key);console.warn('[Monde] aucune pièce LDraw chargée pour '+key+' (voir world-parts.js / assets/tiles/).');}
  return null;
}
const liteMats={};
function brickMesh(w,d,h,color,ghost,lite){
  const g=new THREE.Group(),geo=brickGeo(w,d,h);
  if(!geo)return g;   // pièce LDraw absente : groupe vide (la collision reste valable)
  if(lite){   // décor du monde : matériau partagé, plus léger
    const m=liteMats[color]||(liteMats[color]=Object.assign(new THREE.MeshStandardMaterial({color:lin(color),roughness:.48,envMapIntensity:LOOK.envMap}),{userData:{shared:true}}));
    const b=new THREE.Mesh(geo,m);b.castShadow=b.receiveShadow=true;b.matrixAutoUpdate=false;g.add(b);
    return g;
  }
  const m=new THREE.MeshPhysicalMaterial({color:lin(color),roughness:.43,clearcoat:LOOK.clearcoat,clearcoatRoughness:LOOK.clearcoatRoughness,envMapIntensity:LOOK.envMap,transparent:!!ghost,opacity:ghost?.55:1});
  const b=new THREE.Mesh(geo,m);b.castShadow=b.receiveShadow=true;g.add(b);
  return g;
}
const bricks=[];
// Grille spatiale : collisions, pose et génération n'examinent plus que les pièces voisines (avant : toutes les pièces, plusieurs fois par image)
const BRICK_CELL=8,brickGrid=new Map(),bgKey=(i,j)=>(i+4096)*8192+(j+4096);let brickStamp=0;
function gridAdd(b){
  const i0=Math.floor((b.x-b.w/2)/BRICK_CELL),i1=Math.floor((b.x+b.w/2)/BRICK_CELL),j0=Math.floor((b.z-b.d/2)/BRICK_CELL),j1=Math.floor((b.z+b.d/2)/BRICK_CELL);
  b.cellKeys=[];
  for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){const k=bgKey(i,j);let s=brickGrid.get(k);if(!s)brickGrid.set(k,s=new Set());s.add(b);b.cellKeys.push(k);}
}
function gridRemove(b){
  if(!b.cellKeys)return;
  b.cellKeys.forEach(k=>{const s=brickGrid.get(k);if(s){s.delete(b);if(!s.size)brickGrid.delete(k);}});
  b.cellKeys=null;
}
function bricksNear(x0,z0,x1,z1){   // pièces dont une cellule touche le rectangle (sur-ensemble ; les tests précis restent à l'appelant)
  const out=[],st=++brickStamp,i1=Math.floor(x1/BRICK_CELL),j1=Math.floor(z1/BRICK_CELL);
  for(let i=Math.floor(x0/BRICK_CELL);i<=i1;i++)for(let j=Math.floor(z0/BRICK_CELL);j<=j1;j++){
    const s=brickGrid.get(bgKey(i,j));if(!s)continue;
    for(const b of s)if(b.stamp!==st){b.stamp=st;out.push(b);}
  }
  return out;
}
const placedBricks=new Map();let placedVersion=0;   // placedVersion : incrémenté à chaque pose / retrait (évite des scans inutiles côté réseau)
let activeChunkBuild=null,liteBricks=false;
function chunkKeyForWorld(x,z){return Math.floor((x+HALF)/CHUNK_SIZE)+','+Math.floor((z+HALF)/CHUNK_SIZE);}
function addBrick(w,d,h,cx,y,cz,color,persisted=null){
  const g=brickMesh(w,d,h,color,false,liteBricks||!!activeChunkBuild); g.position.set(cx,y,cz); scene.add(g);
  if(FREEZE_MATRICES){g.updateMatrix();g.children.forEach(c=>{c.updateMatrix();c.matrixAutoUpdate=false;});g.updateMatrixWorld(true);g.matrixAutoUpdate=false;}   // brique statique
  const b={g,x:cx,y,z:cz,w,d,h,color,persisted}; g.userData.brick=b; b.idx=bricks.push(b)-1; gridAdd(b);
  if(activeChunkBuild){b.chunkOwner=activeChunkBuild;activeChunkBuild.bricks.push(b);}
  if(persisted)persisted.object=b;
  return b;
}
// ================= Monde procédural (graine aléatoire à chaque partie, touche N = nouveau monde) =================
const GN=HALF*2,Lv=new Int8Array(GN*GN),Ty=new Uint8Array(GN*GN),occ=new Uint8Array(GN*GN);
let seed=0,rs=0;
// Streaming : 6 niveaux de détail concentriques (distances en chunks, mesurées depuis la position réelle du joueur)
const CHUNK_SIZE=32,CS=CHUNK_SIZE,RENDER_RADIUS=22,LOD_HYST=.45;
// 6 niveaux : une large zone en vraies colonnes LEGO, puis des maillages de plus en plus légers.
// Tous les chunks (zone de départ comprise) suivent ces niveaux, centrés sur le joueur : plus rien n'est détaillé de loin.
// Les niveaux lointains utilisent au maximum une grille 2×2 par chunk (step 32) :
// le coût géométrique reste presque constant même quand l'horizon s'agrandit.
const LOD_TIERS=[
  {name:'detail',max:2.25,step:1},
  {name:'mid',max:4.5,step:2},
  {name:'far',max:7,step:4},
  {name:'distant',max:10,step:8},
  {name:'horizon',max:14,step:16},
  {name:'ultra',max:RENDER_RADIUS,step:32}
];
const DETAIL_RADIUS=LOD_TIERS[0].max;
const extensionChunks=new Map();
let worldReady=false;   // vrai une fois generateWorld() terminé (pièces LDraw chargées) : avant, aucun chunk ne doit être créé

let chunkQueue=[],decorQueue=[],disposeQueue=[],waterQueue=[];
const extCenter={x:NaN,z:NaN,fx:0,fz:0},waterCenter={x:NaN,z:NaN,fx:0,fz:0};
const rnd=()=>{rs=rs+0x6D2B79F5|0;let t=Math.imul(rs^rs>>>15,1|rs);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
const hsh=(x,z,s)=>{let h=Math.imul(x|0,374761393)+Math.imul(z|0,668265263)+Math.imul(s|0,1442695041)|0;h=Math.imul(h^h>>>13,1274126177);return((h^h>>>16)>>>0)/4294967296;};
const vn=(x,z,s)=>{const xi=Math.floor(x),zi=Math.floor(z),xf=x-xi,zf=z-zi,u=xf*xf*(3-2*xf),v=zf*zf*(3-2*zf),
  a=hsh(xi,zi,s),b=hsh(xi+1,zi,s),c=hsh(xi,zi+1,s),d=hsh(xi+1,zi+1,s);return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v;};
const fbm=(x,z,s)=>{let a=.5,f=1,t=0,n=0;for(let o=0;o<4;o++){t+=vn(x*f,z*f,s+o*17)*a;n+=a;a*=.5;f*=2;}return t/n;};
const fbm2=(x,z,s)=>{const a=vn(x,z,s),b=vn(x*2,z*2,s+17);return (a+b*.5)/1.5;};
// Champs climatiques à grande échelle : chaque chunk évalue les mêmes fonctions déterministes,
// donc les frontières restent parfaitement continues et aucune donnée de monde n'est stockée globalement.
const climateCache=new Map();
const climateAt=(wx,wz)=>{
  const ix=Math.round(wx+HALF-.5),iz=Math.round(wz+HALF-.5),key=(ix+32768)*65536+(iz+32768);
  let c=climateCache.get(key);if(c)return c;
  c={moisture:fbm2(wx*.0038,wz*.0038,seed+701),warmth:fbm2(wx*.0027+83,wz*.0027-41,seed+719),
    dryRegion:fbm2(wx*.0025-37,wz*.0025+91,seed+733),mountainRegion:fbm2(wx*.0036+121,wz*.0036-67,seed+751)};
  climateCache.set(key,c);
  if(climateCache.size>64000){let n=16000;for(const k of climateCache.keys()){climateCache.delete(k);if(--n<=0)break;}}
  return c;
};
const smooth01=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
const rawExtensionLevel=(ix,iz)=>{
  const wx=ix-HALF+.5,wz=iz-HALF+.5;
  const climate=climateAt(wx,wz);
  const rolling=fbm2(wx*.010,wz*.010,seed+11);
  const detail=fbm2(wx*.034,wz*.034,seed+31);
  const mountain=smooth01(.50,.70,climate.mountainRegion);
  // Bruit ridgé : longues chaînes et sommets irréguliers plutôt que des bosses rondes isolées.
  const ridge=1-Math.abs(fbm2(wx*.008,wz*.008,seed+769)*2-1);
  const desert=smooth01(.54,.72,climate.dryRegion)*smooth01(.34,.58,1-climate.moisture)*smooth01(.35,.58,climate.warmth);
  const dunes=fbm2(wx*.021+detail*.018,wz*.021-detail*.018,seed+787);
  const greenRelief=3+rolling*7+detail*3.0;
  const desertRelief=2+dunes*6.0+rolling*2.5;
  const alpineRelief=7+rolling*8+detail*4+mountain*(18+ridge*68);
  let height=greenRelief*(1-desert)+desertRelief*desert;
  height=height*(1-mountain)+alpineRelief*mountain;
  // Quelques vallées basses et plateaux donnent des transitions naturelles entre les régions.
  const valley=smooth01(.70,.88,fbm2(wx*.005,wz*.005,seed+797));
  height-=valley*(1-mountain)*3.5;
  // Réseau hydrographique déterministe : grands bassins océaniques + vallées fluviales sinueuses.
  // Le champ est calculé en coordonnées mondiales : aucune frontière spéciale autour du spawn.
  const continent=fbm2(wx*.0032+37,wz*.0032-53,seed+809);
  const land=smooth01(.315,.465,continent);
  const warpX=(fbm2(wx*.0038+19,wz*.0038-11,seed+821)-.5)*92;
  const warpZ=(fbm2(wx*.0038-31,wz*.0038+23,seed+823)-.5)*92;
  const rx=wx+warpX,rz=wz+warpZ;
  const riverA=Math.abs(rx-Math.sin(rz*.0105+seed*.0017)*38);
  const riverB=Math.abs(rz-Math.sin(rx*.0085+seed*.0023)*31);
  const riverC=Math.abs((rx+rz*.42)-Math.sin((rz-rx*.28)*.009+seed*.0011)*47);
  const riverDistance=Math.min(riverA,riverB,riverC);
  const riverCut=1-smooth01(1.35,5.2,riverDistance);
  height*=land;
  height*=1-riverCut*.997;
  return Math.max(0,Math.min(104,Math.round(height)));
};
const NEIGHBORS=[[-1,0],[1,0],[0,-1],[0,1]];
const cellLSlow=(ix,iz)=>{
  if(ix>=0&&iz>=0&&ix<GN&&iz<GN)return Lv[iz*GN+ix];
  let level=rawExtensionLevel(ix,iz);
  for(const [dx,dz] of NEIGHBORS){
    const x=ix+dx,z=iz+dz,neighbor=x>=0&&z>=0&&x<GN&&z<GN?Lv[z*GN+x]:rawExtensionLevel(x,z);
    level=Math.min(level,neighbor+3);
  }
  return level;
};
// Cache : les niveaux d'un chunk sont calculés UNE fois (grille de bruit (32+2)² au lieu de 5 évaluations par cellule),
// puis réutilisés par le terrain, l'eau, les LOD lointains, les collisions et la pose de pièces.
const levelCache=new Map();let cacheOn=false,lastLvKey=-1,lastLv=null;
function computeExtLevels(cx,cz){
  const sx=cx*CS,sz=cz*CS,W=CS+2,G=new Int8Array(W*W),out=new Int8Array(CS*CS);
  for(let z=0;z<W;z++)for(let x=0;x<W;x++){
    const ix=sx+x-1,iz=sz+z-1;
    G[z*W+x]=(ix>=0&&iz>=0&&ix<GN&&iz<GN)?Lv[iz*GN+ix]:rawExtensionLevel(ix,iz);
  }
  for(let z=0;z<CS;z++)for(let x=0;x<CS;x++){
    const i=(z+1)*W+x+1;
    out[z*CS+x]=Math.min(G[i],G[i-1]+3,G[i+1]+3,G[i-W]+3,G[i+W]+3);
  }
  return out;
}
function extLevels(cx,cz){
  const key=(cx+32768)*65536+(cz+32768);
  if(key===lastLvKey)return lastLv;
  let arr=levelCache.get(key);
  if(!arr){
    arr=computeExtLevels(cx,cz);levelCache.set(key,arr);
    if(levelCache.size>2400){let n=600;for(const k of levelCache.keys()){levelCache.delete(k);if(--n<=0)break;}}
  }
  lastLvKey=key;lastLv=arr;return arr;
}
function resetLevelCache(on){levelCache.clear();lastLvKey=-1;lastLv=null;cacheOn=on;}
const cellL=(ix,iz)=>{
  if(ix>=0&&iz>=0&&ix<GN&&iz<GN)return Lv[iz*GN+ix];
  if(!cacheOn)return cellLSlow(ix,iz);   // pendant l'initialisation du relief, Lv change : pas de cache
  return extLevels(ix>>5,iz>>5)[((iz&31)<<5)|(ix&31)];   // même relief procédural, sans limite autour de la zone initiale
};
const moist=(wx,wz)=>fbm(wx*.03+50,wz*.03+50,seed+99);

function genTerrain(){   // même relief procédural partout : le spawn n'a ni île, ni plateau, ni biome réservé
  for(let z=0;z<GN;z++)for(let x=0;x<GN;x++)Lv[z*GN+x]=rawExtensionLevel(x,z);
  // Adoucit uniquement les ruptures trop abruptes, sans créer de bordure autour de la zone de départ.
  for(let it=0;it<3;it++){
    const next=Lv.slice();let changed=false;
    for(let z=0;z<GN;z++)for(let x=0;x<GN;x++){
      const i=z*GN+x;let value=Lv[i];
      if(x>0)value=Math.min(value,Lv[i-1]+3);else value=Math.min(value,rawExtensionLevel(-1,z)+3);
      if(x+1<GN)value=Math.min(value,Lv[i+1]+3);else value=Math.min(value,rawExtensionLevel(GN,z)+3);
      if(z>0)value=Math.min(value,Lv[i-GN]+3);else value=Math.min(value,rawExtensionLevel(x,-1)+3);
      if(z+1<GN)value=Math.min(value,Lv[i+GN]+3);else value=Math.min(value,rawExtensionLevel(x,GN)+3);
      if(value!==next[i]){next[i]=value;changed=true;}
    }
    Lv.set(next);if(!changed)break;
  }
}
function classify(){   // biomes de la zone initiale : exactement les mêmes règles que partout ailleurs (terrainType)
  for(let z=0;z<GN;z++)for(let x=0;x<GN;x++){const i=z*GN+x,L=Lv[i];Ty[i]=L<1?0:terrainType(x,z,L);}
}
const studMeshes=new Set(),waterBlocks=new Set(),STUD_DIST=64;
function updateStudVisibility(){   // appelée toutes les quelques images : un chunk garde ses tenons seulement s'il est proche
  const lim=(STUD_DIST+18)*(STUD_DIST+18);
  studMeshes.forEach(m=>{const c=m.geometry.boundingSphere.center,dx=c.x-pl.x,dz=c.z-pl.z;m.visible=dx*dx+dz*dz<lim;});
  // blocs d'eau : leur dessus est coplanaire au plan d'eau (même matériau) ; loin du joueur (hors zone d'ombre) ils sont indiscernables du plan
  const lim2=(STUD_DIST+18+24)*(STUD_DIST+18+24);
  waterBlocks.forEach(m=>{const c=m.geometry.boundingSphere.center,dx=c.x-pl.x,dz=c.z-pl.z;m.visible=dx*dx+dz*dz<lim2;});
}
const terrainMat=new THREE.MeshPhysicalMaterial({color:0xffffff,roughness:.62,clearcoat:.08,clearcoatRoughness:.38,envMapIntensity:LOOK.envMap*.8});
const LIN_CACHE={};
function linRGB(hex){let c=LIN_CACHE[hex];if(!c){const o=lin(hex);c=LIN_CACHE[hex]=[o.r,o.g,o.b];}return c;}
// Surface LEGO : le dessus de chaque niveau est toujours coiffé de vraies plates LDraw,
// même en montagne ; le volume sous-jacent reste un remplissage instancié léger. Les empreintes
// sont pavées du plus grand au plus petit (jusqu'à 6x8 et 3x3) pour limiter les joints visibles.
// Formats de plates triés par surface décroissante : le pavage greedy couvre d'abord
// les grands plateaux avec peu de pièces, puis utilise les petits formats pour les contours.
const SURFACE_SHAPES_PLATE=[
  [8,6,P],[6,8,P],[6,6,P],[8,4,P],[4,8,P],[6,4,P],[4,6,P],[4,4,P],
  [10,2,P],[2,10,P],[8,2,P],[2,8,P],[6,2,P],[2,6,P],[3,3,P],
  [4,2,P],[2,4,P],[3,2,P],[2,3,P],[2,2,P],[8,1,P],[1,8,P],[6,1,P],[1,6,P],
  [4,1,P],[1,4,P],[3,1,P],[1,3,P],[2,1,P],[1,2,P],[1,1,P]
];
const SURFACE_SHAPES_TILE=[
  // Une tuile LDraw fait 8 LDU de haut, comme le corps d'une plate (P).
  // Elle n'a simplement pas de tenons : ne pas diviser son épaisseur par deux.
  [8,1,P],[1,8,P],[6,1,P],[1,6,P],[4,1,P],[1,4,P],
  [2,2,P],[2,1,P],[1,2,P],[1,1,P]
];
// Seules les empreintes dont la vraie pièce LDraw est chargée sont utilisées par le pavage.
let surfaceShapes=null;
function getSurfaceShapes(){
  if(surfaceShapes)return surfaceShapes;
  const plates=SURFACE_SHAPES_PLATE.filter(s=>hasBrickGeo(s[0],s[1],s[2]));
  const tiles=SURFACE_SHAPES_TILE.filter(s=>geoCache['TILE:'+s[0]+'x'+s[1]]);
  if(!plates.some(s=>s[0]===1&&s[1]===1))return null;   // la plate 1x1 (3024) est indispensable : pas de cache, on réessaie plus tard
  return surfaceShapes={plates,tiles};
}
function makeTerrainSurface(lv,sx,sz,cx,cz,meshes,colorAt,typeAt){
  const avail=getSurfaceShapes();
  if(!avail){if(!getSurfaceShapes.warned){getSurfaceShapes.warned=true;console.warn('[Monde] plate 3024 absente : terrain non construit.');}return;}
  const used=new Uint8Array(CS*CS),groups=new Map();
  const lvAt=(i,j)=>(i>=0&&j>=0&&i<CS&&j<CS)?lv[j*CS+i]:cellL(sx+i,sz+j);
  const hasBrick=hasBrickGeo(1,1,H);
  const addTo=(key,x,y,z,rgb)=>{let l=groups.get(key);if(!l)groups.set(key,l=[]);l.push({x,y,z,rgb});};
  const matrix=new THREE.Matrix4(),position=new THREE.Vector3(),quat=new THREE.Quaternion(),scale=new THREE.Vector3(1,1,1);
  for(let z=0;z<CS;z++)for(let x=0;x<CS;x++){
    const idx=z*CS+x,L=lv[idx];if(L<1||used[idx])continue;
    const ix=sx+x,iz=sz+z,type=typeAt(ix,iz,L);
    // Répartition stable par coordonnées : environ un tiers de zones lisses.
    const mix=((ix*374761393+iz*668265263+L*1442695041)>>>0)%100;
    const useTile=mix<34&&avail.tiles.length>0;
    const shapes=useTile?avail.tiles:avail.plates;
    let chosen=null;
    for(const shape of shapes){
      const [w,d,h]=shape;if(x+w>CS||z+d>CS)continue;
      let ok=true;
      for(let dz=0;dz<d&&ok;dz++)for(let dx=0;dx<w;dx++){
        const j=(z+dz)*CS+x+dx;
        if(used[j]||lv[j]!==L||typeAt(sx+x+dx,sz+z+dz,L)!==type){ok=false;break;}
      }
      if(ok){chosen=shape;break;}
    }
    let isTile=useTile;
    if(!chosen){chosen=[1,1,P];isTile=false;}   // plate 1x1 (3024)
    const [w,d,h]=chosen;
    for(let dz=0;dz<d;dz++)for(let dx=0;dx<w;dx++)used[(z+dz)*CS+x+dx]=1;
    const hex=colorAt(ix+Math.floor(w/2),iz+Math.floor(d/2),L),rgb=linRGB(hex);
    // Flancs : sous une pièce, seules les cases dont un voisin est plus bas montrent un vide. On les comble avec de vraies pièces LDraw
    // (briques 1x1 de 3 plaques, puis plaques 1x1) depuis le dessus du voisin le plus bas jusqu'au dessous de la pièce.
    // Le relief est lissé à 3 niveaux d'écart au plus : en pratique 1 ou 2 plaques par case, uniquement sur les bords de plateau.
    const baseY=L*P-h;
    for(let dz=0;dz<d;dz++)for(let dx=0;dx<w;dx++){
      if(dx>0&&dx<w-1&&dz>0&&dz<d-1)continue;
      const i=x+dx,j=z+dz;let nl=L;
      if(dx===0)nl=Math.min(nl,lvAt(i-1,j));
      if(dx===w-1)nl=Math.min(nl,lvAt(i+1,j));
      if(dz===0)nl=Math.min(nl,lvAt(i,j-1));
      if(dz===d-1)nl=Math.min(nl,lvAt(i,j+1));
      nl=Math.max(0,nl);
      let rem=Math.round((baseY-nl*P)/P),y=nl*P;
      if(rem<=0)continue;
      const fx=sx+i-HALF+.5,fz=sz+j-HALF+.5;
      while(hasBrick&&rem>=3){addTo('1x1x'+H,fx,y,fz,rgb);y+=H;rem-=3;}
      while(rem>0){addTo('1x1x'+P,fx,y,fz,rgb);y+=P;rem--;}
    }
    addTo(isTile?'TILE:'+w+'x'+d:w+'x'+d+'x'+h,sx+x-HALF+w/2,L*P-h,sz+z-HALF+d/2,rgb);
  }
  groups.forEach((items,key)=>{
    const source=geoCache[key];if(!source)return;   // ne peut pas arriver : les empreintes sont filtrées (getSurfaceShapes)
    const geo=source.clone();geo.computeBoundingSphere();
    const mesh=new THREE.InstancedMesh(geo,terrainMat,items.length);mesh.matrixAutoUpdate=false;
    const cols=new Float32Array(items.length*3);
    items.forEach((v,k)=>{position.set(v.x,v.y,v.z);matrix.compose(position,quat,scale);mesh.setMatrixAt(k,matrix);cols.set(v.rgb,k*3);});
    mesh.instanceColor=new THREE.InstancedBufferAttribute(cols,3);mesh.instanceMatrix.needsUpdate=true;
    mesh.castShadow=true;mesh.receiveShadow=true;mesh.frustumCulled=false;scene.add(mesh);meshes.push(mesh);
  });
}
function disposeMesh(m){studMeshes.delete(m);waterBlocks.delete(m);scene.remove(m);m.geometry.dispose();if(m.dispose)m.dispose();}   // m.dispose() libère aussi les buffers d'instances (fuite GPU avant)
const extTerrainMat=new THREE.MeshPhysicalMaterial({color:0xffffff,roughness:.62,clearcoat:.08,clearcoatRoughness:.38,envMapIntensity:LOOK.envMap*.8});
// Terrain lointain : MÊME matériau que le terrain détaillé (rugosité, vernis, reflets), pour qu'aucune frontière ne se voie.
// Un motif de tenons procédural (même grille que les vraies plates) est fondu avec la distance : on retrouve la texture
// « LEGO » de la zone chargée au milieu de distance, puis une couleur moyenne unie quand les tenons deviennent sous-pixel.
const FAR_STUD_AMP=.16;
const farTerrainMat=new THREE.MeshPhysicalMaterial({vertexColors:true,roughness:.62,clearcoat:.08,clearcoatRoughness:.38,envMapIntensity:LOOK.envMap*.8});
farTerrainMat.extensions={derivatives:true};
farTerrainMat.onBeforeCompile=sh=>{
  sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vFarW;')
    .replace('#include <begin_vertex>','#include <begin_vertex>\nvFarW=(modelMatrix*vec4(transformed,1.)).xyz;');
  sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vFarW;')
    .replace('#include <color_fragment>',`#include <color_fragment>
  {
    vec2 sf=fract(vFarW.xz)-.5;                                   // les tenons sont centrés sur les demi-entiers
    float gap=smoothstep(.30,.50,length(sf));                     // 0 sur le tenon, 1 entre les tenons
    float fw=fwidth(vFarW.x)+fwidth(vFarW.z);
    float fade=1.-smoothstep(.35,1.1,fw);                         // motif fondu quand un tenon fait moins de ~1 pixel
    diffuseColor.rgb*=1.+${FAR_STUD_AMP.toFixed(3)}*fade*(.5-gap);
  }`);
};
const waterTileMat=new THREE.MeshPhysicalMaterial({color:lin(G.water),roughness:.48,clearcoat:.18,clearcoatRoughness:.3,envMapIntensity:.25});
const waterChunks=new Map(),WATER_RADIUS=5;   // tuiles détaillées dans la zone visible ; le plan couvre l'horizon
const waterPlane=new THREE.Mesh(new THREE.PlaneGeometry(2200,2200),waterTileMat);
waterPlane.rotation.x=-Math.PI/2;waterPlane.position.y=P/2-.012;waterPlane.frustumCulled=false;scene.add(waterPlane);
function updateWaterPlane(){waterPlane.position.x=Math.round(pl.x/8)*8;waterPlane.position.z=Math.round(pl.z/8)*8;}
function terrainType(ix,iz,L){
  if(L<1)return 0;
  const wx=ix-HALF+.5,wz=iz-HALF+.5,c=climateAt(wx,wz);
  const desert=c.dryRegion>.54&&c.moisture<.53&&c.warmth>.40;
  const alpine=c.mountainRegion>.64;
  // Les grands déserts restent sableux sur plusieurs niveaux ; la roche et la neige suivent les massifs.
  if(L>=76)return 3;
  if(alpine&&L>=17)return 2;
  if(L>=58)return 3;
  if(desert&&L<48)return 1;
  if(L>=15)return 2;
  return 0;
}
function terrainHex(ix,iz,L){
  const t=terrainType(ix,iz,L),wx=ix-HALF+.5,wz=iz-HALF+.5;
  if(t===3)return G.snow;
  if(t===2)return fbm(wx*.09,wz*.09,seed+811)>.52?G.rockDark:G.rockLight;
  if(t===1){const dune=fbm(wx*.045,wz*.045,seed+821);return dune>.68?G.sandDark:dune<.34?G.sandRed:G.sand;}
  return fbm(wx*.055,wz*.055,seed+5)>.54?G.grassDark:G.grass;
}
// Rectangle w×d (w et d pairs) pavé de vraies briques LDraw à 2 tenons de large : 2x6 (3 rangées pour 6x6), 2x4, 2x2.
// L'orientation alterne d'une couche à l'autre (alongX) : les briques se chevauchent comme en vrai.
function brickRect(w,d,cx,cz,y,color,alongX){
  const list=[];
  if(alongX){for(let r=0;r<d/2;r++)list.push([w,2,H,cx,y,cz-d/2+1+r*2,color]);}
  else{for(let c=0;c<w/2;c++)list.push([2,d,H,cx-w/2+1+c*2,y,cz,color]);}
  return list;
}
function treeBricks(wx,baseY,wz,trunkHeight,leaf,trunk){
  const list=[];
  for(let k=0;k<trunkHeight;k++)list.push([1,1,H,wx,baseY+k*H,wz,trunk]);   // Brick 1 x 1 (3005)
  [6,4,2].forEach((size,i)=>list.push(...brickRect(size,size,wx+.5,wz+.5,baseY+(trunkHeight+i)*H,leaf,i%2===0)));
  return list;
}
// ---------- Streaming des chunks ----------
// Recentrage quand le joueur s'est déplacé d'un demi-chunk (au lieu de changer d'index de chunk : pas d'aller-retour sur une frontière)
function updateCenter(st,force,thr){
  const fx=(pl.x+HALF)/CS,fz=(pl.z+HALF)/CS;
  if(!force&&!isNaN(st.x)&&Math.hypot(fx-st.fx,fz-st.fz)<thr)return false;
  st.fx=fx;st.fz=fz;st.x=Math.floor(fx);st.z=Math.floor(fz);return true;
}
function isStartingChunk(cx,cz){return cx>=0&&cz>=0&&cx<GN/CS&&cz<GN/CS;}
function chunkLevels(cx,cz){
  if(!isStartingChunk(cx,cz))return extLevels(cx,cz);
  const a=new Int8Array(CS*CS),sx=cx*CS,sz=cz*CS;
  for(let z=0;z<CS;z++)for(let x=0;x<CS;x++)a[z*CS+x]=Lv[(sz+z)*GN+sx+x];
  return a;
}
function clearWaterChunk(chunk){chunk.meshes.forEach(disposeMesh);}
function makeWaterChunk(cx,cz){   // dalles LDraw 1x1 (3070b) + vrais tenons (3024) ; à défaut, plates 3024 complètes
  const lv=chunkLevels(cx,cz);let count=0;
  for(let i=0;i<CS*CS;i++)if(lv[i]<1)count++;
  if(!count)return null;
  const tile=geoCache['TILE:1x1'],plate=geoCache['1x1x'+P],withStuds=!!(tile&&terrainStudGeo),base=tile||plate;
  if(!base)return null;   // pièces LDraw non chargées
  const bs=new THREE.Sphere(new THREE.Vector3(cx*CS-HALF+CS/2,0,cz*CS-HALF+CS/2),24);
  const make=(src)=>{
    const g=src.clone();g.boundingSphere=bs.clone();
    const m=new THREE.InstancedMesh(g,waterTileMat,count);
    m.matrixAutoUpdate=false;m.instanceMatrix.setUsage(THREE.StaticDrawUsage);m.receiveShadow=true;return m;
  };
  const blocks=make(base),studs=withStuds?make(terrainStudGeo):null;
  const ma=blocks.instanceMatrix.array,sa=studs&&studs.instanceMatrix.array,sx=cx*CS,sz=cz*CS;let k=0;
  for(let z=0;z<CS;z++)for(let x=0;x<CS;x++){
    if(lv[z*CS+x]>=1)continue;
    const wx=sx+x-HALF+.5,wz=sz+z-HALF+.5,o=k*16;
    ma[o]=1;ma[o+5]=1;ma[o+10]=1;ma[o+12]=wx;ma[o+13]=-P/2;ma[o+14]=wz;ma[o+15]=1;   // dessus de la dalle à P/2 (plan d'eau)
    if(sa){sa[o]=1;sa[o+5]=1;sa[o+10]=1;sa[o+12]=wx;sa[o+13]=P/2+SH/2;sa[o+14]=wz;sa[o+15]=1;}
    k++;
  }
  blocks.instanceMatrix.needsUpdate=true;
  const meshes=[blocks];scene.add(blocks);waterBlocks.add(blocks);
  if(studs){studs.instanceMatrix.needsUpdate=true;scene.add(studs);studMeshes.add(studs);meshes.push(studs);}
  return{meshes};
}
function syncWaterChunks(force){
  if(!worldReady)return;
  updateWaterPlane();
  if(force){waterChunks.forEach(clearWaterChunk);waterChunks.clear();waterQueue=[];waterCenter.x=NaN;}
  if(!updateCenter(waterCenter,force,.5))return;
  const fx=waterCenter.fx,fz=waterCenter.fz,span=Math.ceil(WATER_RADIUS)+1,desired=new Set(),jobs=[];
  for(let dz=-span;dz<=span;dz++)for(let dx=-span;dx<=span;dx++){
    const cx=waterCenter.x+dx,cz=waterCenter.z+dz,key=cx+','+cz,d=Math.hypot(cx+.5-fx,cz+.5-fz);
    if(d>WATER_RADIUS+(waterChunks.has(key)?.5:0))continue;
    desired.add(key);
    if(!waterChunks.has(key))jobs.push({key,cx,cz,d});
  }
  waterChunks.forEach((chunk,key)=>{if(!desired.has(key)){clearWaterChunk(chunk);waterChunks.delete(key);}});   // les chunks sans eau sont aussi mémorisés (avant : recalculés à chaque changement)
  waterQueue=jobs.sort((a,b)=>a.d-b.d);
}
const FAR_NORMAL_K=.4;   // les plates sont plates : la pente lointaine est atténuée pour rester proche de l'éclairage du terrain détaillé
// Niveau d'une cellule pour le terrain lointain : au-delà de step 8, relief brut (sans lissage voisin ni cache de chunk),
// bien moins coûteux quand des centaines de chunks lointains sont créés.
function farLevel(ix,iz,step){
  if(ix>=0&&iz>=0&&ix<GN&&iz<GN)return Lv[iz*GN+ix];
  return step>=8?rawExtensionLevel(ix,iz):cellL(ix,iz);
}
function farColor(ix,iz,step,out){   // moyenne (en linéaire) des vraies couleurs du terrain sur la zone couverte par le sommet
  const n=step<=2?1:step<=8?2:3,sand=linRGB(G.sand);let r=0,g=0,b=0;
  for(let sz=0;sz<n;sz++)for(let sx=0;sx<n;sx++){
    const jx=Math.round(ix-step/2+(sx+.5)*step/n),jz=Math.round(iz-step/2+(sz+.5)*step/n),L=farLevel(jx,jz,step);
    const c=L<1?sand:linRGB(terrainHex(jx,jz,L));
    r+=c[0];g+=c[1];b+=c[2];
  }
  const k=G.farTone/(n*n);out[0]=r*k;out[1]=g*k;out[2]=b*k;
}
function makeDetailedChunk(cx,cz,chunk){   // pièces LDraw réelles en surface, remplissage instancié en dessous
  const sx=cx*CS,sz=cz*CS,lv=chunkLevels(cx,cz);
  makeTerrainSurface(lv,sx,sz,cx,cz,chunk.meshes,terrainHex,terrainType);
}

// Décor généré avec le monde (maisons, rochers, arbres, fleurs de la zone de départ) : mémorisé par chunk, puis reconstruit
// seulement quand ce chunk est au niveau de détail maximal (et retiré avec lui). Rien n'est posé en permanence.
const startDecor=new Map();
function buildStartDecor(cx,cz){
  const list=startDecor.get(cx+','+cz);if(!list)return;
  list.forEach(specs=>tryBuild(specs.map(a=>a.slice())));
}
function decorateChunk(cx,cz,chunk){   // arbres et cactus (tâche séparée : étale le coût sur plusieurs images)
  if(isStartingChunk(cx,cz)){buildStartDecor(cx,cz);return;}   // zone de départ : décor mémorisé par generateWorld
  const sx=cx*CS,sz=cz*CS,lv=extLevels(cx,cz);
  for(let z=4;z<CS-4;z++)for(let x=4;x<CS-4;x++){
    const ix=sx+x,iz=sz+z,roll=hsh(ix,iz,seed+101);
    if(roll>=.04)continue;
    const L=lv[z*CS+x];if(L<1)continue;
    const type=terrainType(ix,iz,L),top=L*P,wx=ix-HALF+.5,wz=iz-HALF+.5,mo=climateAt(wx,wz).moisture;let list=null;
    if(type===0&&L>=2&&L<=9&&roll<(mo>.5?.004:mo>.38?.002:.0005)){
      const leaf=hsh(ix,iz,seed+102)<.6?G.leafLight:G.leafDark,trunk=G.trunk;
      const height=6+Math.floor(hsh(ix,iz,seed+103)*3);
      list=treeBricks(wx,top,wz,height,leaf,trunk);
    }else if(type===1&&mo<.46&&L<=9&&roll<.04){
      const n=2+Math.floor(hsh(ix,iz,seed+104)*3);list=[];
      for(let k=0;k<n;k++)list.push([1,1,H,wx,top+k*H,wz,G.cactus]);
    }
    if(list)tryBuild(list);
  }
}
function vertexLevel(ix,iz){return cellL(ix,iz);}
const FAR_INDEX_CACHE={};
function farIndices(n){   // topologie identique pour un même n : calculée une seule fois
  if(FAR_INDEX_CACHE[n])return FAR_INDEX_CACHE[n];
  const side=n+1,nv=side*side,per=4*n,idx=new Uint16Array(n*n*6+per*6);let p=0;
  for(let z=0;z<n;z++)for(let x=0;x<n;x++){const a=z*side+x,b=a+1,c=a+side,d=c+1;idx[p++]=a;idx[p++]=c;idx[p++]=b;idx[p++]=b;idx[p++]=c;idx[p++]=d;}
  const ring=[];
  for(let x=0;x<n;x++)ring.push(x);
  for(let z=0;z<n;z++)ring.push(z*side+n);
  for(let x=n;x>0;x--)ring.push(n*side+x);
  for(let z=n;z>0;z--)ring.push(z*side);
  for(let j=0;j<per;j++){   // jupe verticale sur le pourtour : masque les fissures entre niveaux de détail
    const a=ring[j],b=ring[(j+1)%per],a2=nv+j,b2=nv+(j+1)%per;
    idx[p++]=a;idx[p++]=b;idx[p++]=b2;idx[p++]=a;idx[p++]=b2;idx[p++]=a2;
  }
  return FAR_INDEX_CACHE[n]=idx;
}
function makeFarChunk(cx,cz,chunk,step){
  const sx=cx*CS,sz=cz*CS,n=CS/step,side=n+1,nv=side*side,per=4*n,total=nv+per,sk=1+step*.5;
  const pos=new Float32Array(total*3),nor=new Float32Array(total*3),col=new Float32Array(total*3),fc=[0,0,0];
  for(let z=0;z<=n;z++)for(let x=0;x<=n;x++){
    const ix=sx+x*step,iz=sz+z*step,i=(z*side+x)*3,L=farLevel(ix,iz,step);
    pos[i]=ix-HALF+.5;pos[i+1]=L*P;pos[i+2]=iz-HALF+.5;   // sommet au centre de la cellule, comme les colonnes du LOD détaillé
    const dx=(farLevel(ix+step,iz,step)-farLevel(ix-step,iz,step))*P/(2*step)*FAR_NORMAL_K,dz=(farLevel(ix,iz+step,step)-farLevel(ix,iz-step,step))*P/(2*step)*FAR_NORMAL_K,inv=1/Math.hypot(dx,1,dz);
    nor[i]=-dx*inv;nor[i+1]=inv;nor[i+2]=-dz*inv;   // normales calculées sur le relief : aucune couture entre chunks
    farColor(ix,iz,step,fc);col[i]=fc[0];col[i+1]=fc[1];col[i+2]=fc[2];
  }
  const idx=farIndices(n);
  // sommets de jupe = copie des sommets du pourtour, abaissés
  let j=0;const put=src=>{const d=(nv+j)*3;pos[d]=pos[src];pos[d+1]=pos[src+1]-sk;pos[d+2]=pos[src+2];nor[d]=nor[src];nor[d+1]=nor[src+1];nor[d+2]=nor[src+2];col[d]=col[src];col[d+1]=col[src+1];col[d+2]=col[src+2];j++;};
  for(let x=0;x<n;x++)put(x*3);
  for(let z=0;z<n;z++)put((z*side+n)*3);
  for(let x=n;x>0;x--)put((n*side+x)*3);
  for(let z=n;z>0;z--)put((z*side)*3);
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));geo.setAttribute('normal',new THREE.BufferAttribute(nor,3));geo.setAttribute('color',new THREE.BufferAttribute(col,3));
  geo.setIndex(new THREE.BufferAttribute(idx,1));
  geo.boundingSphere=new THREE.Sphere(new THREE.Vector3(sx-HALF+CS/2+.5,2,sz-HALF+CS/2+.5),CS*.72+sk+4);
  const mesh=new THREE.Mesh(geo,farTerrainMat);mesh.matrixAutoUpdate=false;mesh.receiveShadow=true;mesh.castShadow=false;
  scene.add(mesh);chunk.meshes.push(mesh);
}
function clearExtensionChunk(chunk){
  chunk.dead=true;
  chunk.bricks.slice().forEach(removeBrick);
  chunk.meshes.forEach(disposeMesh);chunk.meshes.length=0;
}
function createExtensionChunk(cx,cz,tier){
  const T=LOD_TIERS[tier],chunk={cx,cz,tier,lod:T.name,meshes:[],bricks:[],dead:false};
  if(tier===0)makeDetailedChunk(cx,cz,chunk);
  else{
    makeFarChunk(cx,cz,chunk,T.step);
  }
  return chunk;
}
function lodTier(d,cur){
  const last=LOD_TIERS.length-1;let t=0;
  while(t<last&&d>LOD_TIERS[t].max)t++;
  if(cur>=0&&cur!==t){   // hystérésis : un chunk ne change de niveau que s'il dépasse nettement la limite
    const lo=cur>0?LOD_TIERS[cur-1].max-LOD_HYST:-1,hi=LOD_TIERS[cur].max+LOD_HYST;
    if(d>lo&&d<=hi)t=cur;
  }
  return t;
}
function syncExtensionChunks(force){
  if(!worldReady)return;
  if(!updateCenter(extCenter,force,.5))return;
  const fx=extCenter.fx,fz=extCenter.fz,span=Math.ceil(RENDER_RADIUS+LOD_HYST)+1,desired=new Map();
  for(let dz=-span;dz<=span;dz++)for(let dx=-span;dx<=span;dx++){
    const cx=extCenter.x+dx,cz=extCenter.z+dz;
    const key=cx+','+cz,cur=extensionChunks.get(key),d=Math.hypot(cx+.5-fx,cz+.5-fz);
    if(d>RENDER_RADIUS+(cur?LOD_HYST:0))continue;
    const tier=lodTier(d,cur?cur.tier:-1);
    desired.set(key,{cx,cz,tier,lod:LOD_TIERS[tier].name,distance:d});
  }
  extensionChunks.forEach((chunk,key)=>{
    if(!desired.has(key)){extensionChunks.delete(key);chunk.dead=true;disposeQueue.push(chunk);}   // libération étalée sur plusieurs images
  });
  chunkQueue=Array.from(desired.entries()).filter(e=>{const c=extensionChunks.get(e[0]);return !c||c.tier!==e[1].tier;})
    .map(e=>({key:e[0],...e[1]})).sort((a,b)=>a.distance-b.distance);
  syncPlacedBricks(desired);
}
// Exécute les tâches de streaming dans un budget de temps (ms) par image — au moins une tâche par appel.
function processChunkQueue(ms){
  if(!worldReady)return;
  const t0=performance.now(),limit=ms==null?3.5:ms;
  for(let i=0;i<24&&disposeQueue.length;i++)clearExtensionChunk(disposeQueue.shift());
  do{
    if(waterQueue.length){
      const j=waterQueue.shift();
      if(!waterChunks.has(j.key))waterChunks.set(j.key,makeWaterChunk(j.cx,j.cz)||{meshes:[]});
    }else if(chunkQueue.length){
      const job=chunkQueue.shift(),old=extensionChunks.get(job.key);
      if(old&&old.tier===job.tier)continue;
      const chunk=createExtensionChunk(job.cx,job.cz,job.tier);
      extensionChunks.set(job.key,chunk);if(old)clearExtensionChunk(old);
      if(job.tier===0)decorQueue.push({key:job.key,chunk});
    }else if(decorQueue.length){
      const j=decorQueue.shift();
      if(j.chunk.dead||extensionChunks.get(j.key)!==j.chunk)continue;
      activeChunkBuild=j.chunk;
      try{decorateChunk(j.chunk.cx,j.chunk.cz,j.chunk);}finally{activeChunkBuild=null;}
    }else break;
  }while(performance.now()-t0<limit);
}
// Outils de pose : une pièce n'est posée que si elle n'entre ni dans le relief ni dans une autre pièce
function terrMax(x0,z0,w,d){let m=0;
  for(let ix=Math.floor(x0+HALF+.001);ix<Math.ceil(x0+w+HALF-.001);ix++)for(let iz=Math.floor(z0+HALF+.001);iz<Math.ceil(z0+d+HALF-.001);iz++){
    const L=cellL(ix,iz);if(L<1)return Infinity;m=Math.max(m,L*P);}
  return m;}
const fits=(w,d,h,cx,y,cz)=>y>=terrMax(cx-w/2,cz-d/2,w,d)-.001&&!bricksNear(cx-w/2,cz-d/2,cx+w/2,cz+d/2).some(b=>overlap({x:cx,y,z:cz,w,d,h},b));
function removeBrick(b){
  scene.remove(b.g);b.g.traverse(o=>{if(o.isMesh&&o.material&&!o.material.userData.shared)o.material.dispose();});
  const i=bricks[b.idx]===b?b.idx:bricks.indexOf(b);
  if(i>=0){const last=bricks.pop();if(last!==b){bricks[i]=last;last.idx=i;}}   // retrait en O(1) (l'ordre n'a pas d'importance)
  gridRemove(b);
  if(b.chunkOwner){const j=b.chunkOwner.bricks.indexOf(b);if(j>=0)b.chunkOwner.bricks.splice(j,1);b.chunkOwner=null;}
  if(b.persisted)b.persisted.object=null;
}
function forgetPlacedBrick(b){
  if(!b.persisted)return;
  placedVersion++;
  const key=chunkKeyForWorld(b.x,b.z),items=placedBricks.get(key);
  if(items){const i=items.indexOf(b.persisted);if(i>=0)items.splice(i,1);if(!items.length)placedBricks.delete(key);}
  b.persisted.object=null;b.persisted=null;
}
function syncPlacedBricks(desired){
  placedBricks.forEach((items,key)=>{
    const parts=key.split(',').map(Number),wanted=desired.get(key);
    const keep=!!wanted&&wanted.lod==='detail';
    items.forEach(spec=>{
      if(keep&&!spec.object)addBrick(spec.w,spec.d,spec.h,spec.x,spec.y,spec.z,spec.color,spec);
      else if(!keep&&spec.object)removeBrick(spec.object);
    });
  });
}
function tryBuild(list){const added=[];
  for(const a of list){if(!hasBrickGeo(a[0],a[1],a[2])||!fits(a[0],a[1],a[2],a[3],a[4],a[5])){added.forEach(removeBrick);return false;}added.push(addBrick(...a));}
  return true;}
const markOcc=(ix,iz,r)=>{for(let z=iz-r;z<=iz+r;z++)for(let x=ix-r;x<=ix+r;x++)if(x>=0&&z>=0&&x<GN&&z<GN)occ[z*GN+x]=1;};

function buildHouse(x0,z0,y0,wc,rc){   // 12×8 tenons, porte de 4 tenons × 5 briques (assez haute pour la figurine), linteau, toit en gradins
  const W=12,D=8,L=[];
  for(let l=0;l<7;l++){const y=y0+l*H;
    for(let i=0;i<3;i++)L.push([4,2,H,x0+2+i*4,y,z0+D-1,wc]);
    L.push([2,4,H,x0+1,y,z0+D/2,wc],[2,4,H,x0+W-1,y,z0+D/2,wc]);
    if(l<5)L.push([4,2,H,x0+2,y,z0+1,wc],[4,2,H,x0+W-2,y,z0+1,wc]);
    else if(l===5)L.push([3,2,H,x0+1.5,y,z0+1,wc],[6,2,H,x0+W/2,y,z0+1,wc],[3,2,H,x0+W-1.5,y,z0+1,wc]);
    else for(let i=0;i<3;i++)L.push([4,2,H,x0+2+i*4,y,z0+1,wc]);}
  const yr=y0+7*H;
  for(let i=0;i<6;i++)L.push([2,4,P,x0+1+i*2,yr,z0+2,rc],[2,4,P,x0+1+i*2,yr,z0+6,rc]);
  for(let i=0;i<3;i++)L.push([4,2,P,x0+2+i*4,yr+P,z0+3,rc],[4,2,P,x0+2+i*4,yr+P,z0+5,rc]);
  L.push([4,2,P,x0+4,yr+2*P,z0+4,rc],[4,2,P,x0+8,yr+2*P,z0+4,rc],[4,2,P,x0+6,yr+3*P,z0+4,rc]);
  return tryBuild(L);
}
function relax(lock){   // raccord du terrain autour des zones aplanies : pente max d'une plaque (déblai / remblai)
  for(let it=0;it<40;it++){let ch=false;
    for(let z=0;z<GN;z++)for(let x=0;x<GN;x++){const i=z*GN+x;if(lock[i])continue;
      let mn=99,mx=-1;for(const v of [cellL(x-1,z),cellL(x+1,z),cellL(x,z-1),cellL(x,z+1)]){const u=v<0?0:v;mn=Math.min(mn,u);mx=Math.max(mx,u);}
      let L=Lv[i];if(L>mn+1)L=mn+1;else if(L<mx-1&&L>=1)L=mx-1;
      if(L!==Lv[i]){Lv[i]=L;ch=true;}}
    if(!ch)break;}
}
function flatSpot(w,d,m){   // zone presque plate (±2 plaques) sur terre ferme, loin de la côte, hors zones occupées
  const ex=m+4;
  for(let t=0;t<600;t++){
    const ix=ex+2+Math.floor(rnd()*(GN-w-2*ex-4)),iz=ex+2+Math.floor(rnd()*(GN-d-2*ex-4));let ok=true,mn=99,mx=-1;
    for(let z=iz-ex;z<iz+d+ex&&ok;z++)for(let x=ix-ex;x<ix+w+ex;x++){const L=cellL(x,z);if(L<1||occ[z*GN+x]){ok=false;break;}
      if(x>=ix-m&&x<ix+w+m&&z>=iz-m&&z<iz+d+m){if(L<2){ok=false;break;}mn=Math.min(mn,L);mx=Math.max(mx,L);}}
    if(ok&&mx-mn<=4)return{ix,iz,L:Math.round((mn+mx)/2)};}
  return null;
}
function pickSpawn(){
  // Le point d'apparition est choisi dans le relief naturel, loin d'une préférence centrale.
  // On exige une petite zone sèche et praticable, mais on ne modifie aucune hauteur autour du joueur.
  let pick=null;
  for(let attempt=0;attempt<2400;attempt++){
    const x=2+Math.floor(rnd()*(GN-4)),z=2+Math.floor(rnd()*(GN-4)),L=Lv[z*GN+x];
    if(L<2||L>12||occ[z*GN+x])continue;
    let ok=true;
    for(let dz=-1;dz<=1&&ok;dz++)for(let dx=-1;dx<=1;dx++){
      const v=Lv[(z+dz)*GN+x+dx];if(v<1||Math.abs(v-L)>2){ok=false;break;}
    }
    if(ok){pick=[x,z];break;}
  }
  if(!pick){
    for(let i=0;i<GN*GN;i++){const x=i%GN,z=Math.floor(i/GN),L=Lv[i];if(L>=1&&!occ[i]){pick=[x,z];break;}}
  }
  if(!pick)pick=[GN>>1,GN>>1];
  pl.x=pick[0]-HALF+.5;pl.z=pick[1]-HALF+.5;pl.y=Lv[pick[1]*GN+pick[0]]*P;pl.vy=0;
  markOcc(pick[0],pick[1],3);
}
function generateWorld(newSeed){
  worldReady=false;
  extensionChunks.forEach(clearExtensionChunk);extensionChunks.clear();disposeQueue.forEach(clearExtensionChunk);
  chunkQueue=[];decorQueue=[];disposeQueue=[];waterQueue=[];extCenter.x=NaN;waterCenter.x=NaN;resetLevelCache(false);
  startDecor.clear();seed=newSeed;rs=seed;climateCache.clear();bricks.slice().forEach(removeBrick);placedBricks.clear();placedVersion++;occ.fill(0);genTerrain();
  const lock=new Uint8Array(GN*GN),wallC=Palette.lists.walls,roofC=Palette.lists.roofs,hs=[];
  const nh=1+Math.floor(rnd()*3);
  for(let h=0;h<nh;h++){const sp=flatSpot(12,8,3);if(!sp)break;
    for(let z=sp.iz-3;z<sp.iz+8+3;z++)for(let x=sp.ix-3;x<sp.ix+12+3;x++){Lv[z*GN+x]=sp.L;occ[z*GN+x]=1;lock[z*GN+x]=1;}
    relax(lock);   // terrassement + rampes
    hs.push([sp.ix-HALF,sp.iz-HALF,sp.L*P,wallC[Math.floor(rnd()*wallC.length)],roofC[Math.floor(rnd()*roofC.length)]]);}
  resetLevelCache(true);   // relief mondial déterministe : les chunks utilisent exactement les mêmes champs
  pickSpawn();classify();
  // Chaque structure est construite pour valider les chevauchements, mémorisée par chunk, puis tout est retiré en fin de génération.
  const record=mark=>{const bs=bricks.slice(mark);if(!bs.length)return;const key=chunkKeyForWorld(bs[0].x,bs[0].z);let l=startDecor.get(key);if(!l)startDecor.set(key,l=[]);l.push(bs.map(b=>[b.w,b.d,b.h,b.x,b.y,b.z,b.color]));};
  const plan=list=>{const m=bricks.length;if(!tryBuild(list))return false;record(m);return true;};
  hs.forEach(a=>{const m=bricks.length;if(buildHouse(a[0],a[1],a[2],a[3],a[4]))record(m);});
  liteBricks=true;   // rochers, arbres, fleurs : matériau allégé (pièces LDraw)
  let rocks=0;
  for(let t=0;t<400&&rocks<14;t++){const x=2+Math.floor(rnd()*(GN-4)),z=2+Math.floor(rnd()*(GN-4)),i=z*GN+x;
    if(Lv[i]<3||Ty[i]===1||occ[i])continue;
    const cx=x-HALF,cz=z-HALF,y0=terrMax(cx-2,cz-2,4,4);if(!isFinite(y0))continue;
    const dx=rnd()<.5?-1:1,sz=rnd()<.5?-1:1,g=rnd()<.5?G.rockLight:G.rockDark,g2=rnd()<.5?G.rockLight:G.rockDark;
    if(plan([...brickRect(4,4,cx,cz,y0,g,true),[2,4,H,cx+dx,y0+H,cz,g2],[2,2,H,cx+dx,y0+2*H,cz+sz,g]])){rocks++;markOcc(x,z,2);}}
  let trees=0;
  for(let t=0;t<1400&&trees<55;t++){const x=Math.floor(rnd()*GN),z=Math.floor(rnd()*GN),i=z*GN+x,L=Lv[i];
    if(L<2||occ[i])continue;
    const wx=x-HALF+.5,wz=z-HALF+.5,mo=moist(wx,wz),y0=L*P;let list=null;
    if(Ty[i]===0&&L<=9){
      if(rnd()>(mo>.5?.5:mo>.38?.1:.015))continue;
      const leaf=rnd()<.6?G.leafLight:G.leafDark,trunk=G.trunk;
      const height=6+Math.floor(rnd()*3);list=treeBricks(wx,y0,wz,height,leaf,trunk);
    }else if(Ty[i]===1&&mo<.32&&L<=4&&rnd()<.04){   // cactus du désert
      const n=2+Math.floor(rnd()*3);list=[];for(let k=0;k<n;k++)list.push([1,1,H,wx,y0+k*H,wz,G.cactus]);
    }
    if(list&&plan(list)){trees++;markOcc(x,z,Ty[i]===0?6:2);}}
  let fl=0;const fc=Palette.lists.flowers;
  for(let t=0;t<600&&fl<80;t++){const x=Math.floor(rnd()*GN),z=Math.floor(rnd()*GN),i=z*GN+x,L=Lv[i];
    if(Ty[i]!==0||L<2||L>7||occ[i])continue;
    if(plan([[1,1,P,x-HALF+.5,L*P,z-HALF+.5,fc[Math.floor(rnd()*fc.length)]]]))fl++;}
  liteBricks=false;
  bricks.slice().forEach(removeBrick);   // le décor sera recréé chunk par chunk (startDecor)
  worldReady=true;
  syncWaterChunks(true);
  const el=document.getElementById('seed');if(el)el.textContent='Graine du monde : '+seed;
}
// Raycast du relief (marche le long du rayon) : renvoie le point d'impact et la face touchée
function rayTerrain(ray,maxD){
  const o=ray.origin,dr=ray.direction;let pix=-9,piz=-9,py=0;
  for(let t=0;t<maxD;t+=.12){
    const x=o.x+dr.x*t,y=o.y+dr.y*t,z=o.z+dr.z*t,ix=Math.floor(x+HALF),iz=Math.floor(z+HALF),L=cellL(ix,iz);
    if(L>=1&&y<=L*P){
      const n=new THREE.Vector3(0,1,0);
      if(py<=L*P&&(pix!==ix||piz!==iz)){if(pix!==ix)n.set(pix<ix?-1:1,0,0);else n.set(0,0,piz<iz?-1:1);}
      const p=new THREE.Vector3(x,y,z);if(n.y>.5)p.y=L*P;
      return{t,point:p,normal:n};}
    pix=ix;piz=iz;py=y;}
  return null;
}
