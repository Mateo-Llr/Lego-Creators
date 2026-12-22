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
  fogNear:140,fogFar:540,
  skyHorizon:0xA8D9FF,skyZenith:0x1F70F2,fogDay:0xAEDDFF,
  cloudCover:.52,cloudSpeed:1,          // nuages procéduraux (ciel) : couverture (0,45 = très nuageux · 0,52 = cumulus épars · 0,62 = quelques nuages), vitesse de dérive
  dayStart:215,   // la partie démarre à ce temps (s) du cycle de 480 s : 0 = minuit, 120 = aube, 240 = midi (soleil au zénith), 360 = crépuscule
  // Eau (shader procédural) : couleurs sRGB du bord (peu profond) → large (profond) ; chop = hauteur des vagues (pente) ; foam = intensité de l'écume du rivage
  waterShallow:0x52E0CF,waterMid:0x23A4EE,waterDeep:0x0A4DC2,waterChop:.30,waterFoam:1};
const R=.45, STEP=.45, BASE=P, HALF=48;

// Vernis brillant (clearcoat) : dans three r128 le shader des MeshPhysicalMaterial garde TOUT le code du vernis même quand clearcoat vaut 0,
// donc mettre la valeur à 0 ne coûte pas moins cher. Pour le désactiver vraiment, on retire la directive #define CLEARCOAT du shader
// (réglage « Vernis brillant » dans les paramètres). Les matériaux concernés s'enregistrent ici ; ceux créés plus tard suivent l'état courant.
let COAT_ON=true;const COAT_MATS=new Set();
function coatPatch(m){
  m.onBeforeCompile=sh=>{   // TRANSMISSION : code mort ici (transmission = 0 → alpha inchangé), retiré en permanence sans aucun effet visuel
    sh.fragmentShader=sh.fragmentShader.replace('#define TRANSMISSION','');
    if(!COAT_ON)sh.fragmentShader=sh.fragmentShader.replace('#define CLEARCOAT','');
  };
  m.customProgramCacheKey=()=>COAT_ON?'coat1t0':'coat0t0';
  COAT_MATS.add(m);return m;
}
function setCoat(on){on=!!on;if(on===COAT_ON)return;COAT_ON=on;COAT_MATS.forEach(m=>{m.needsUpdate=true;});}
window.BrickRegisterCoatMaterial=coatPatch;
let renderer=new THREE.WebGLRenderer({antialias:window.__brickAA===true,powerPreference:'high-performance',stencil:false});   // GPU dédié si disponible ; le stencil n'est jamais utilisé
renderer.setPixelRatio(Math.min(devicePixelRatio,1.2));
renderer.shadowMap.enabled=true; renderer.outputEncoding=THREE.sRGBEncoding;
document.body.appendChild(renderer.domElement);
renderer.shadowMap.type=THREE.PCFSoftShadowMap;
// Anti-aliasing à chaud : antialias est une option du contexte WebGL, figée à la création du renderer.
window.__brickAA=renderer.getContext().getContextAttributes().antialias===true;
window.recreateRenderer=function(){
  const pr=renderer.getPixelRatio();const size=new THREE.Vector3();renderer.getSize(size);
  const old=renderer.domElement;
  renderer=new THREE.WebGLRenderer({antialias:window.__brickAA===true,powerPreference:'high-performance',stencil:false});
  renderer.setPixelRatio(pr);renderer.setSize(size.x,size.y);
  renderer.shadowMap.enabled=true;renderer.outputEncoding=THREE.sRGBEncoding;
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  old.parentNode.replaceChild(renderer.domElement,old);
  window.__brickAA=renderer.getContext().getContextAttributes().antialias===true;
  if(typeof window.__brickRecreateFX==='function')window.__brickRecreateFX();
};
let activeChunkBuild=null;
const scene=new THREE.Scene(); scene.fog=new THREE.Fog(lin(LOOK.fogDay),LOOK.fogNear,LOOK.fogFar);
// Matrices figées : la scène ne bouge jamais, donc elle ne force plus le recalcul de tout l'arbre à chaque rendu (3-4 par image).
// Les objets dynamiques (matrixAutoUpdate=true) se mettent à jour comme avant ; les briques posées sont figées dans addBrick().
// Si une pièce ou le « fantôme » de pose s'affiche mal, mettre FREEZE_MATRICES à false.
const FREEZE_MATRICES=true;
if(FREEZE_MATRICES){
  scene.matrixAutoUpdate=false;
  scene.autoUpdate=false;   // renderer.render() ne reparcourt plus l'arbre à chaque appel : la boucle d'app.js met les matrices à jour UNE fois par image
  // Sécurité : tout autre rendu de la scène (médaillon du HUD, calibrage, captures de têtes…) déplace des objets juste avant de dessiner ;
  // tant que la boucle principale n'a pas marqué l'image comme « fraîche », on recalcule donc les matrices comme avant.
  var sceneMatricesFresh=false;
  const baseRender=renderer.render.bind(renderer);
  renderer.render=function(s,c){if(s===scene&&!sceneMatricesFresh)scene.updateMatrixWorld();return baseRender(s,c);};
}
const sceneAdd=scene.add;
scene.add=function(){
  const target=activeChunkBuild&&activeChunkBuild.root?activeChunkBuild.root:this;
  if(target===this)sceneAdd.apply(this,arguments);else target.add.apply(target,arguments);
  for(let i=0;i<arguments.length;i++){
    const o=arguments[i];if(!o||!o.isObject3D)continue;
    if(target===this)o.matrixWorldNeedsUpdate=true;
    else o.updateMatrixWorld(true);
  }
  return this;
};
const cam=new THREE.PerspectiveCamera(55,1,.2,700);
// Référence explicite pour les outils isolés (menu de construction, raycasts, etc.).
window.worldCamera=cam;
// Ciel type LEGO Worlds : zénith bleu franc, horizon clair qui rejoint la brume, disque de soleil net + halo chaud.
// Les couleurs viennent de LOOK (skyHorizon / skyZenith) ; la brume du terrain lointain (fogDay) doit rester proche de l'horizon.
const skyMat=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,fog:false,
  uniforms:{sun:{value:new THREE.Vector3(24,38,16).normalize()},night:{value:0},time:{value:0},
    horizon:{value:new THREE.Color(LOOK.skyHorizon)},zenith:{value:new THREE.Color(LOOK.skyZenith)},
    cover:{value:LOOK.cloudCover},windSpeed:{value:LOOK.cloudSpeed},warm:{value:0}},
  vertexShader:'varying vec3 v;void main(){v=normalize(position);gl_Position=(projectionMatrix*modelViewMatrix*vec4(position,1.)).xyww;}',   // xyww : le ciel est au plan lointain, dessiné EN DERNIER : le test de profondeur épargne le shader de nuages sur tous les pixels déjà couverts par le terrain
  fragmentShader:`varying vec3 v;uniform vec3 sun,horizon,zenith;uniform float night,time,cover,windSpeed,warm;
// ---- bruit de valeur + mouvement brownien fractal (fbm) : aucune texture, aucun modèle 3D ----
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
const mat2 ROT=mat2(1.6,1.2,-1.2,1.6);                       // rotation + facteur 2 entre octaves : pas d'alignement sur les axes
float h3(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}   // hachage 3D (étoiles)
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
  // heure dorée : bande chaude côté soleil, voile rosé du côté opposé, zénith plus profond
  vec3 sh=normalize(vec3(sun.x,0.,sun.z)+vec3(1e-4,0.,0.)),vh=normalize(vec3(v.x,0.,v.z)+vec3(1e-4,0.,0.));
  float az=max(dot(vh,sh),0.),band=1.-smoothstep(0.,.55,h);
  c=mix(c,vec3(1.,.56,.32),warm*band*(.16+.74*pow(az,3.)));
  c=mix(c,vec3(.93,.60,.74),warm*band*.14*(1.-az));
  c*=1.-warm*.14*smoothstep(.25,1.,h);
  float d=max(dot(v,sun),0.);
  // Soleil : disque net à bord légèrement assombri, couronne en trois lobes, teinte orangée par extinction atmosphérique quand il est bas.
  float sa=sqrt(max(0.,2.*(1.-d)));                              // distance angulaire au centre du soleil (rad)
  float sv=smoothstep(-.07,.03,sun.y);                           // s'éteint en passant sous l'horizon
  vec3 sunCol=mix(vec3(1.,.95,.82),vec3(1.,.50,.20),warm);
  float R=.034,mu=sqrt(max(0.,1.-(sa*sa)/(R*R)));
  float disc=(1.-smoothstep(R*.88,R,sa))*(.78+.22*mu);
  float corona=exp(-sa*13.)*.55+exp(-sa*4.2)*.22+exp(-sa*1.3)*.07*(1.+warm);
  vec3 glow=(sunCol*3.2*disc+mix(vec3(1.,.82,.55),sunCol,.5+warm*.3)*corona*(1.+warm*.6))*sv;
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
  c+=glow*(1.-cloudA*.88);                                       // les nuages voilent le soleil
  c=mix(c,cloudC,cloudA);
  c=mix(c,vec3(.03,.05,.14),night*.94);
  if(night>.04&&v.y>0.){                                          // nuit : étoiles scintillantes, lune et son halo
    vec3 g=v*135.,cell=floor(g);
    float r=h3(cell),dist=length(g-(cell+.2+.6*vec3(h3(cell+13.1),h3(cell+27.7),h3(cell+41.3))));
    float tw=.72+.28*sin(time*2.3+r*80.);
    float star=step(.991,r)*smoothstep(.32,0.,dist)*tw*(.45+.55*h3(cell+7.7));
    float dm=dot(v,-sun);
    float moon=smoothstep(.99925,.99955,dm),halo=pow(max(dm,0.),220.)*.38+pow(max(dm,0.),16.)*.07;
    vec3 sky2=vec3(.88,.93,1.)*star*1.3+vec3(.95,.96,1.)*moon*1.7+vec3(.5,.62,1.)*halo;
    c+=sky2*night*smoothstep(.01,.22,v.y)*(1.-cloudA*.92);
  }
  gl_FragColor=vec4(pow(c,vec3(2.2)),1.);
  #include <encodings_fragment>
}`});
const skyMesh=new THREE.Mesh(new THREE.SphereGeometry(300,32,16),skyMat);skyMesh.frustumCulled=false;skyMesh.renderOrder=1000;   // dessiné en dernier (voir le vertex shader) : ne masque jamais le terrain lointain
scene.add(skyMesh);
// Reflets du ciel sur le plastique : la carte d'environnement est REGÉNÉRÉE régulièrement par app.js
// (refreshEnvironment) pour suivre le soleil, l'heure dorée et la nuit ; avant, elle restait figée sur le midi.
let envPM=null,envScene=null,envBox=null,envRT=null,envLast=0,envTimer=0;
const ENV_MIN_MS=1500;   // intervalle minimal entre deux régénérations de la carte d'environnement (voir refreshEnvironment)
try{
  envPM=new THREE.PMREMGenerator(renderer);envScene=new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100,32,16),skyMat));
  envBox=new THREE.Mesh(new THREE.PlaneGeometry(70,34),new THREE.MeshBasicMaterial({color:new THREE.Color(2.2,2,1.8),side:THREE.DoubleSide}));
  envBox.position.set(32,62,20);envBox.lookAt(0,0,0);envScene.add(envBox);          // boîte à lumière : reflets nets sur le plastique
  const gd=new THREE.Mesh(new THREE.CircleGeometry(300,24),new THREE.MeshBasicMaterial({color:G.groundBounce}));
  gd.rotation.x=-Math.PI/2;gd.position.y=-25;envScene.add(gd);                       // rebond vert de l'herbe
  refreshEnvironment();
}catch(e){console.warn('[Rendu] environnement indisponible :',e);}
// PMREMGenerator.fromScene() rend le ciel (shader de nuages) dans 6 faces, floute chaque niveau et ALLOUE de nouvelles textures à chaque appel :
// c'est une saccade franche si elle est appelée souvent. Le soleil ne bouge que de ~0,75°/s : les appels trop rapprochés sont regroupés en un seul,
// différé (le dernier état est toujours rendu), ce qui ne change rien de visible (reflets déjà flous).
function refreshEnvironment(){
  if(!envPM)return;
  const now=performance.now();
  if(envRT&&now-envLast<ENV_MIN_MS){
    if(!envTimer)envTimer=setTimeout(()=>{envTimer=0;refreshEnvironment();},ENV_MIN_MS-(now-envLast)+20);
    return;
  }
  envLast=now;
  try{
    const rt=envPM.fromScene(envScene,.02),old=envRT;
    envRT=rt;scene.environment=rt.texture;if(old)old.dispose();
  }catch(e){}
}
const hemi=new THREE.HemisphereLight(0xcfe6ff,0x9bb26a,LOOK.hemi+.1);scene.add(hemi);
const sun=new THREE.DirectionalLight(0xffeccc,LOOK.sun); sun.position.set(24,38,16); sun.castShadow=true;
sun.shadow.mapSize.set(1536,1536); sun.shadow.bias=-.00025; sun.shadow.normalBias=.025;   // (shadow.radius omis : sans effet avec PCFSoftShadowMap en r128, seuls PCFShadowMap et VSM le lisent)
Object.assign(sun.shadow.camera,{left:-32,right:32,top:32,bottom:-32,near:1,far:160});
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
// Version basse qualité d'un modèle LDraw existant (assemblages et modèles du catalogue) : regroupement de sommets sur une grille (cellule en tenons) ;
// les sommets ne sont fusionnés que s'ils partagent la même orientation de face : les arêtes vives sont conservées. Aucune forme nouvelle : seulement le modèle, simplifié.
function lowDetailGeo(src,tier){
  const cell=tier<=1?.2:tier===2?.35:.6,inv=1/cell,g=src.index?src.toNonIndexed():src;
  const pos=g.attributes.position.array,nor=g.attributes.normal?g.attributes.normal.array:null,n=pos.length/3;
  const ids=new Map(),remap=new Uint32Array(n),sp=[],sn=[],cnt=[];
  for(let i=0;i<n;i++){
    const x=pos[i*3],y=pos[i*3+1],z=pos[i*3+2],nx=nor?nor[i*3]:0,ny=nor?nor[i*3+1]:1,nz=nor?nor[i*3+2]:0;
    const key=Math.round(x*inv)+','+Math.round(y*inv)+','+Math.round(z*inv)+','+Math.round(nx*1.5)+','+Math.round(ny*1.5)+','+Math.round(nz*1.5);
    let id=ids.get(key);
    if(id===undefined){id=cnt.length;ids.set(key,id);cnt.push(0);sp.push(0,0,0);sn.push(0,0,0);}
    remap[i]=id;cnt[id]++;sp[id*3]+=x;sp[id*3+1]+=y;sp[id*3+2]+=z;sn[id*3]+=nx;sn[id*3+1]+=ny;sn[id*3+2]+=nz;
  }
  const P=new Float32Array(cnt.length*3),N=new Float32Array(cnt.length*3);
  for(let id=0;id<cnt.length;id++){
    const k=1/cnt[id],a=sn[id*3],b=sn[id*3+1],c=sn[id*3+2],l=Math.hypot(a,b,c)||1;
    P[id*3]=sp[id*3]*k;P[id*3+1]=sp[id*3+1]*k;P[id*3+2]=sp[id*3+2]*k;N[id*3]=a/l;N[id*3+1]=b/l;N[id*3+2]=c/l;
  }
  const idx=[];
  for(let t=0;t<n;t+=3){const a=remap[t],b=remap[t+1],c=remap[t+2];if(a!==b&&b!==c&&a!==c)idx.push(a,b,c);}
  if(g!==src)g.dispose();
  if(!idx.length)return src;   // tout s'est effondré (modèle minuscule) : on garde l'original
  const out=new THREE.BufferGeometry();
  out.setAttribute('position',new THREE.BufferAttribute(P,3));out.setAttribute('normal',new THREE.BufferAttribute(N,3));
  out.setIndex(new THREE.BufferAttribute(cnt.length>65535?new Uint32Array(idx):new Uint16Array(idx),1));
  out.computeBoundingBox();out.computeBoundingSphere();return out;
}
window.lowDetailGeo=lowDetailGeo;
const hasBrickGeo=(w,d,h)=>!!geoCache[w+'x'+d+'x'+h];
const missingGeoWarned=new Set();
// `tile` d'addBrick / brickMesh : false = brique ordinaire · true = tuile lisse « TILE:LxP » · chaîne = clé de geoCache d'une pièce orientée
// (« MASON:-z », « ROOF:3039:+x »…) ; si elle manque, repli sur la brique ordinaire de même empreinte.
function shapedGeo(w,d,h,tile){
  if(typeof tile==='string')return geoCache[tile]||brickGeo(w,d,h);
  return tile?(geoCache['TILE:'+w+'x'+d]||brickGeo(w,d,h)):brickGeo(w,d,h);
}
// Décor des chunks éloignés (niveau ≥ 1, plus de 110 unités : un tenon fait ≤ 4 px) : même pièce LDraw, mais tenons à 8 pans et sans tubes ni parois internes,
// exactement comme le terrain de ces anneaux (leanSource 'low'). Pentes, maçonnerie, encadrement de porte, formes absentes : géométrie complète.
function farShapedGeo(w,d,h,tile){
  const full=shapedGeo(w,d,h,tile);if(!full)return full;
  const base=typeof tile==='string'?tile:tile?'TILE:'+w+'x'+d:w+'x'+d+'x'+h;
  if(/^(SLOPE|ROOF|MASON|FRAME|LEAN|SPEC):/.test(base)||geoCache[base]!==full)return full;
  try{return leanSource(base,'low')||full;}catch(e){return full;}
}
function brickGeo(w,d,h){   // géométrie LDraw de la pièce w×d×h, ou null si elle n'est pas chargée
  const key=w+'x'+d+'x'+h,g=geoCache[key];
  if(g)return g;
  if(!missingGeoWarned.has(key)){missingGeoWarned.add(key);console.warn('[Monde] aucune pièce LDraw chargée pour '+key+' (voir world-parts.js / assets/tiles/).');}
  return null;
}
// ---------- Géométries « allégées » pour le terrain et l'eau ----------
// Les pièces LDraw complètes contiennent tout l'intérieur (parois internes, tubes, dessous) : jamais visible une fois posées
// sur le terrain, mais payé trois fois par image (ombres, normales du SSAO, rendu). Ici on en tire des variantes qui gardent
// exactement tout ce qui se voit (dessus, tenons, parois extérieures) :
//   'surface' : dessus + tenons + parois extérieures + un fond plat (ferme la forme : les ombres restent identiques)
//   'fill'    : parois extérieures seules (remplissage sous une plaque : tenons, dessus et dessous sont toujours cachés)
//   'low'     : comme 'surface', avec des tenons à 8 pans au lieu de 16 (terrain du anneau intermédiaire, tenons de 6 px)
// Tout est calculé une fois par forme (cache) ; en cas de doute (forme inattendue), la géométrie complète est conservée.
const leanCache=new Map();
function buildLean(full,mode){
  const pos=full.attributes.position.array,nor=full.attributes.normal.array,n=pos.length;
  full.computeBoundingBox();const bb=full.boundingBox;
  const hx=Math.max(-bb.min.x,bb.max.x),hz=Math.max(-bb.min.z,bb.max.z),area=4*hx*hz;
  if(!(area>0)||n%9)return null;
  // Niveau du dessus = le plus haut niveau où les triangles horizontaux couvrent au moins la moitié de l'empreinte
  // (les calottes des tenons n'en couvrent que ~28 %).
  const lv=new Map();
  for(let i=0;i<n;i+=9){
    const y=pos[i+1];
    if(Math.abs(pos[i+4]-y)>.003||Math.abs(pos[i+7]-y)>.003)continue;
    const a=Math.abs((pos[i+3]-pos[i])*(pos[i+8]-pos[i+2])-(pos[i+6]-pos[i])*(pos[i+5]-pos[i+2]))/2,k=Math.round(y/.004);
    lv.set(k,(lv.get(k)||0)+a);
  }
  let top=-Infinity;lv.forEach((a,k)=>{if(a>=area*.5&&k*.004>top)top=k*.004;});
  if(!isFinite(top))return null;
  const eps=.012,inset=.07,fill=mode==='fill',P2=[],N2=[],studs=[];
  for(let i=0;i<n;i+=9){
    const y0=pos[i+1],y1=pos[i+4],y2=pos[i+7],lo=Math.min(y0,y1,y2),hi=Math.max(y0,y1,y2);
    if(hi>top+eps){   // tenon
      if(!fill){if(mode==='low')studs.push(i);else for(let k=0;k<9;k++){P2.push(pos[i+k]);N2.push(nor[i+k]);}}
      continue;
    }
    if(lo>=top-eps){  // dessus plat
      if(!fill)for(let k=0;k<9;k++){P2.push(pos[i+k]);N2.push(nor[i+k]);}
      continue;
    }
    const mx=Math.max(Math.abs(pos[i]),Math.abs(pos[i+3]),Math.abs(pos[i+6])),mz=Math.max(Math.abs(pos[i+2]),Math.abs(pos[i+5]),Math.abs(pos[i+8]));
    if(mx<hx-inset&&mz<hz-inset)continue;   // entièrement à l'intérieur : jamais visible
    for(let k=0;k<9;k++){P2.push(pos[i+k]);N2.push(nor[i+k]);}
  }
  if(!fill){   // fond plat (face vers le bas)
    P2.push(-hx,0,-hz,hx,0,-hz,hx,0,hz,-hx,0,-hz,hx,0,hz,-hx,0,hz);
    for(let k=0;k<6;k++)N2.push(0,-1,0);
  }
  if(mode==='low'&&studs.length){   // tenons à 8 pans : rayon et hauteur mesurés sur les vrais tenons
    const nx=Math.round(2*hx),nz=Math.round(2*hz),has=new Uint8Array(nx*nz);let r=0;
    const cell=(x,z)=>[Math.max(0,Math.min(nx-1,Math.floor(x+hx))),Math.max(0,Math.min(nz-1,Math.floor(z+hz)))];
    for(const i of studs){
      const c=cell((pos[i]+pos[i+3]+pos[i+6])/3,(pos[i+2]+pos[i+5]+pos[i+8])/3);has[c[1]*nx+c[0]]=1;
      for(let v=0;v<3;v++){const q=cell(pos[i+v*3],pos[i+v*3+2]),cx=-hx+.5+q[0],cz=-hz+.5+q[1];r=Math.max(r,Math.hypot(pos[i+v*3]-cx,pos[i+v*3+2]-cz));}
    }
    const yt=bb.max.y,SEG=8;
    for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
      if(!has[j*nx+i])continue;const cx=-hx+.5+i,cz=-hz+.5+j;
      for(let s=0;s<SEG;s++){
        const a0=s/SEG*Math.PI*2,a1=(s+1)/SEG*Math.PI*2,c0=Math.cos(a0),s0=Math.sin(a0),c1=Math.cos(a1),s1=Math.sin(a1);
        const x0=cx+c0*r,z0=cz+s0*r,x1=cx+c1*r,z1=cz+s1*r;
        P2.push(x0,top,z0,x0,yt,z0,x1,top,z1, x1,top,z1,x0,yt,z0,x1,yt,z1);   // paroi (normales radiales)
        N2.push(c0,0,s0,c0,0,s0,c1,0,s1, c1,0,s1,c0,0,s0,c1,0,s1);
        P2.push(cx,yt,cz,x1,yt,z1,x0,yt,z0);N2.push(0,1,0,0,1,0,0,1,0);   // calotte
      }
    }
  }
  if(P2.length<27)return null;
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(P2,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(N2,3));
  g.computeBoundingBox();g.computeBoundingSphere();return g;
}
// key : clé de geoCache ('2x4x0.4', 'TILE:2x2'…), préfixe 'F:' = remplissage sous une plaque.
function leanSource(key,mode){
  if(key.startsWith('SLOPE:')||key.startsWith('ROOF:')||key.startsWith('MASON:'))return geoCache[key]||null;   // pentes : géométrie complète (le dessus n'est pas plat, buildLean ne s'applique pas)
  const fill=key.charCodeAt(0)===70&&key.charCodeAt(1)===58,base=fill?key.slice(2):key,full=geoCache[base];
  if(!full)return null;
  const m=fill?'fill':mode,ck=base+'|'+m;let e=leanCache.get(ck);
  if(e&&e.full===full)return e.geo;
  let geo=null;try{geo=buildLean(full,m);}catch(error){console.warn('[Monde] allègement impossible pour',base,error);}
  e={full,geo:geo||full};leanCache.set(ck,e);return e.geo;
}
// Variantes « allégées » pour l'INTÉRIEUR des maisons (sols, cloisons, marches, meubles en briques) : mêmes dimensions, même dessus, mêmes tenons visibles,
// mais sans tubes / nervures / parois internes que personne ne voit une fois la pièce posée (le décor de ville payait ~10x trop de triangles, deux fois : rendu + ombres).
//  · 'surface' : dessus + tenons + parois extérieures + fond plat · 'fill' : parois extérieures seules (pièce recouverte dessus ET dessous : cloison intermédiaire)
//  · noCast : la géométrie ne projette aucune ombre (sol posé à même le terrain : il ne peut rien ombrager de visible).
// Renvoie une clé de geoCache (« LEAN:… ») utilisable comme « forme » de put(), ou la forme d'origine si la pièce ne s'y prête pas (pente, encadrement, forme absente).
function interiorShape(w,d,h,shape,mode,noCast){
  const base=shape||(w+'x'+d+'x'+h);
  if(!geoCache[base]||/^(SLOPE|ROOF|MASON|FRAME|LEAN):/.test(base))return shape||null;
  const key='LEAN:'+mode+(noCast?'N':'')+':'+base;
  if(geoCache[key])return key;
  let src=null;try{src=leanSource(mode==='fill'?'F:'+base:base,'surface');}catch(e){}
  if(!src||!src.attributes||!src.attributes.position)return shape||null;
  if(!src.boundingSphere)src.computeBoundingSphere();
  const g=shellOf(src,src.boundingSphere);if(noCast)g.userData.noCast=true;
  geoCache[key]=g;return key;
}
function prepareTerrainGeometry(){   // appelée une fois par world-parts.js : évite tout calcul pendant le jeu
  let n=0,t0=performance.now();
  for(const key in geoCache){
    if(key.startsWith('SLOPE:')||key.startsWith('ROOF:')||key.startsWith('MASON:'))continue;
    leanSource(key,'surface');n++;
    if(!key.startsWith('TILE:')){leanSource(key,'low');}
  }
  leanSource('F:1x1x'+H,'surface');leanSource('F:1x1x'+P,'surface');
  console.info('[Monde] géométries de terrain allégées :',n,'formes en',Math.round(performance.now()-t0),'ms');
}
// Géométrie partagée : mêmes tampons GPU que la source, sphère englobante propre au chunk (le culling de three r128 ignore les instances).
function shellOf(src,sphere){
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',src.attributes.position);g.setAttribute('normal',src.attributes.normal);
  if(src.index)g.setIndex(src.index);
  g.boundingSphere=sphere.clone();g.userData.shell=true;return g;
}
const liteMats={};
function liteMat(color){return liteMats[color]||(liteMats[color]=Object.assign(new THREE.MeshStandardMaterial({color:lin(color),roughness:.48,envMapIntensity:LOOK.envMap}),{userData:{shared:true}}));}
const richChunkMats={};
// Matériau d'une pièce du décor mondial : gère les teintes transparentes (Trans-Clear…)
// et métalliques (Metal Silver…), sinon le plastique satiné usuel. Mise en cache par couleur.
function richChunkMat(color){
  if(typeof Palette!=='undefined'&&(Palette.isMetallic(color)||Palette.alpha(color)<1)){
    const key='T:'+color;
    if(richChunkMats[key])return richChunkMats[key];
    let m;
    if(Palette.isMetallic(color)){
      const base=Palette.metalMaterial(color);
      m=base.clone();
      m.onBeforeCompile=base.onBeforeCompile;m.customProgramCacheKey=base.customProgramCacheKey;
      m.name='metal-'+color;m.userData=Object.assign({},m.userData,{shared:true,metal:true});m.side=base.side;
    }else{
      const alpha=Palette.alpha(color);
      m=new THREE.MeshPhysicalMaterial({color:lin(color),transparent:true,opacity:Math.min(1,alpha+.12),roughness:.1,metalness:0,clearcoat:1,clearcoatRoughness:.04,envMapIntensity:1.1,depthWrite:false});
      Object.assign(m,{userData:{shared:true,glass:true}});
    }
    return richChunkMats[key]=m;
  }
  return richChunkMats[color]||(richChunkMats[color]=Object.assign(coatPatch(new THREE.MeshPhysicalMaterial({color:lin(color),roughness:.43,clearcoat:LOOK.clearcoat,clearcoatRoughness:LOOK.clearcoatRoughness,envMapIntensity:LOOK.envMap})),{userData:{shared:true}}));
}
// Variantes à COULEUR PAR INSTANCE du décor : un seul matériau blanc pour toutes les briques, la couleur est portée par l'instance (même calcul que le terrain :
// diffuse = blanc × couleur linéaire de l'instance = exactement la couleur qu'avait le matériau d'une couleur donnée). Avant : une brique « 2x4 rouge » et une « 2x4 bleue »
// étaient deux groupes, donc deux appels de dessin (x3 avec les ombres et les normales du SSAO) ; maintenant toutes les « 2x4 » du chunk tiennent en un seul.
function liteMatShared(){return liteMats.shared||(liteMats.shared=Object.assign(new THREE.MeshStandardMaterial({color:0xffffff,roughness:.48,envMapIntensity:LOOK.envMap}),{userData:{shared:true}}));}
function richChunkMatShared(){return richChunkMats.shared||(richChunkMats.shared=Object.assign(coatPatch(new THREE.MeshPhysicalMaterial({color:0xffffff,roughness:.43,clearcoat:LOOK.clearcoat,clearcoatRoughness:LOOK.clearcoatRoughness,envMapIntensity:LOOK.envMap})),{userData:{shared:true}}));}
// ---------- Matériaux spéciaux : vitres transparentes et lampes ----------
// GLASS_ID / LAMP_ID sont des « couleurs » réservées (hors palette LEGO) : une brique posée avec l'une d'elles devient un panneau de verre
// mince et transparent (12 triangles, aucune ombre portée, un seul matériau partagé) ou une brique à lueur propre. Voir props.js.
const GLASS_ID=0x0A3463,LAMP_ID=0xFFE8A0;
let glassMatInst=null,lampMatInst=null;
function glassMat(){return glassMatInst||(glassMatInst=Object.assign(new THREE.MeshStandardMaterial({color:lin(0xB4DCF0),roughness:.06,metalness:0,transparent:true,opacity:.24,depthWrite:false,envMapIntensity:1.8}),{userData:{shared:true,glass:true}}));}
function lampMat(){return lampMatInst||(lampMatInst=Object.assign(new THREE.MeshStandardMaterial({color:lin(0xFFE8A0),emissive:lin(0xFFC25A),emissiveIntensity:.85,roughness:.4}),{userData:{shared:true}}));}
const paneGeos=new Map();
function paneGeo(w,d,h){   // panneau mince centré dans l'épaisseur du mur, posé sur y = 0 comme les briques LDraw
  const key=w+'x'+d+'x'+h;let g=paneGeos.get(key);
  if(!g){const T=.3,gw=(d<=1&&w>1)?w:(w<=1&&d>1?T:w),gd=(w<=1&&d>1)?d:(d<=1&&w>1?T:d);g=new THREE.BoxGeometry(gw,h,gd);g.translate(0,h/2,0);g.userData.shared=true;paneGeos.set(key,g);}
  return g;
}
const ZERO_M=new THREE.Matrix4().makeScale(0,0,0);
// Teintes transparentes et métalliques de la palette : le décor du monde doit les rendre comme les briques du joueur.
// Elles gardent un matériau propre à leur couleur (pas le plastique opaque partagé, coloré par instance).
const finishCache=new Map();
function hasFinish(color){
  let v=finishCache.get(color);
  if(v===undefined){
    if(typeof Palette==='undefined')return false;
    v=color!==GLASS_ID&&color!==LAMP_ID&&(Palette.isMetallic(color)||Palette.alpha(color)<1);finishCache.set(color,v);
  }
  return v;
}
function brickMesh(w,d,h,color,ghost,lite,tile=false){
  const g=new THREE.Group(),geo=shapedGeo(w,d,h,tile);
  if(color===GLASS_ID){const b=new THREE.Mesh(paneGeo(w,d,h),glassMat());b.matrixAutoUpdate=false;g.add(b);return g;}
  if(color===LAMP_ID&&geo){const b=new THREE.Mesh(geo,lampMat());b.castShadow=true;b.matrixAutoUpdate=false;g.add(b);return g;}
  if(!geo)return g;   // pièce LDraw absente : groupe vide (la collision reste valable)
  if(lite){   // décor du monde : matériau partagé, plus léger
    const mat=hasFinish(color)?richChunkMat(color):liteMat(color),glass=!!mat.userData.glass;
    const b=new THREE.Mesh(geo,mat);b.castShadow=b.receiveShadow=!glass;if(glass)b.renderOrder=3;b.matrixAutoUpdate=false;g.add(b);
    return g;
  }
  let m;
  if(typeof Palette!=='undefined'&&Palette.isMetallic(color)){
    const base=Palette.metalMaterial(color);
    m=base.clone();m.onBeforeCompile=base.onBeforeCompile;m.customProgramCacheKey=base.customProgramCacheKey;
    m.name='metal-'+color;m.userData={shared:false,metal:true};m.side=base.side;
  }else if(typeof Palette!=='undefined'&&Palette.alpha(color)<1){
    const alpha=Palette.alpha(color);
    m=new THREE.MeshPhysicalMaterial({color:lin(color),transparent:true,opacity:Math.min(1,alpha+.12),roughness:.1,metalness:0,clearcoat:1,clearcoatRoughness:.04,envMapIntensity:1.1,depthWrite:false});
    m.userData={shared:false,glass:true};
  }else{
    m=new THREE.MeshPhysicalMaterial({color:lin(color),roughness:.43,clearcoat:LOOK.clearcoat,clearcoatRoughness:LOOK.clearcoatRoughness,envMapIntensity:LOOK.envMap,transparent:!!ghost,opacity:ghost?.55:1});
  }
  const b=new THREE.Mesh(geo,m);
  const glass=!!(m.userData&&m.userData.glass);
  b.castShadow=!glass;b.receiveShadow=!glass;
  if(glass)b.renderOrder=3;
  g.add(b);
  return g;
}const bricks=[];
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
  if(window.BrickDynamic)for(const f of window.BrickDynamic)f(x0,z0,x1,z1,out);   // solides mobiles
  return out;
}
// Regroupe les pièces en attente d'un chunk en InstancedMesh (une géométrie + un matériau = un draw call).
function flushChunkBatches(chunk){
  const pend=chunk.pending;if(!pend||!pend.length)return;chunk.pending=[];
  const groups=new Map(),m=new THREE.Matrix4();
  for(const p of pend){if(p.dead)continue;const key=p.geo.uuid+'|'+p.mat.uuid;let g=groups.get(key);if(!g)groups.set(key,g={geo:p.geo,mat:p.mat,items:[],inst:p.color>=0,aoKey:p.aoKey});g.items.push(p);}
  const sphereBox=new THREE.Box3(),tmpV=new THREE.Vector3();
  groups.forEach(g=>{
    // Culling : three r128 ne borne pas les instances (frustumCulled était forcé à false) → CHAQUE groupe de CHAQUE chunk était envoyé au GPU à
    // chaque image, et aussi à la passe d'ombres (±32 unités seulement) : des centaines d'appels de dessin et des millions de triangles hors champ.
    // On donne donc à chaque groupe une géométrie « coquille » (tampons partagés) dont la sphère englobante couvre ses instances.
    const gb=g.geo.boundingBox||(g.geo.computeBoundingBox(),g.geo.boundingBox);
    let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
    for(const p of g.items){if(p.x<x0)x0=p.x;if(p.x>x1)x1=p.x;if(p.y<y0)y0=p.y;if(p.y>y1)y1=p.y;if(p.z<z0)z0=p.z;if(p.z>z1)z1=p.z;}
    sphereBox.min.set(x0+gb.min.x,y0+gb.min.y,z0+gb.min.z);sphereBox.max.set(x1+gb.max.x,y1+gb.max.y,z1+gb.max.z);
    const sphere=sphereBox.getBoundingSphere(new THREE.Sphere());sphere.radius+=.5;
    const inst=new THREE.InstancedMesh(shellOf(g.geo,sphere),g.mat,g.items.length);inst.matrixAutoUpdate=false;inst.boundingSphere=sphere.clone();if(g.aoKey)inst.userData.aoKey=g.aoKey;
    g.items.forEach((p,i)=>{m.makeTranslation(p.x,p.y,p.z);inst.setMatrixAt(i,m);p.inst=inst;p.index=i;});
    if(g.inst){const cols=new Float32Array(g.items.length*3);g.items.forEach((p,i)=>{const c=linRGB(p.color);cols[i*3]=c[0];cols[i*3+1]=c[1];cols[i*3+2]=c[2];});inst.instanceColor=new THREE.InstancedBufferAttribute(cols,3);}
    inst.instanceMatrix.needsUpdate=true;const glassB=!!(g.mat.userData&&g.mat.userData.glass),noCast=!!(g.geo.userData&&g.geo.userData.noCast);
    // la carte d'ombres ne couvre que ±32 unités autour du joueur : les chunks de niveau 1 (à plus de 90 unités) n'y entrent jamais, inutile d'y échantillonner des ombres.
    // noCast : géométries qui ne peuvent rien ombrager de visible (sols des maisons posés à même le terrain).
    inst.castShadow=!glassB&&!noCast&&chunk.tier===0;inst.receiveShadow=!glassB&&chunk.tier===0;
    if(glassB)inst.renderOrder=3;   // vitres : ni ombre portée ni ombre reçue, dessinées après le reste (cette ligne était avalée par le commentaire précédent)
    inst.frustumCulled=true;
    scene.add(inst);chunk.batches.push(inst);
  });
}

// Diagnostic : window.BrickWorldStats() (console) → par niveau de détail : chunks, objets, groupes de décor, instances et triangles (tous chunks confondus, visibles ou non).
window.BrickWorldStats=()=>{
  const rows={},tri=g=>(g.index?g.index.count:g.attributes.position.count)/3;
  extensionChunks.forEach(c=>{
    const k='niveau '+c.tier+' ('+c.lod+')',r=rows[k]||(rows[k]={chunks:0,objets:0,groupes_decor:0,instances:0,triangles_M:0});r.chunks++;
    for(const m of c.meshes){if(!m||!m.geometry)continue;const n=m.isInstancedMesh?m.count:1;r.objets++;r.instances+=n;r.triangles_M+=tri(m.geometry)*n/1e6;}
    for(const m of (c.batches||[])){r.groupes_decor++;r.instances+=m.count;r.triangles_M+=tri(m.geometry)*m.count/1e6;}
  });
  for(const k in rows)rows[k].triangles_M=+rows[k].triangles_M.toFixed(2);
  console.table(rows);return rows;
};

const placedBricks=new Map();let placedVersion=0;   // placedVersion : incrémenté à chaque pose / retrait (évite des scans inutiles côté réseau)
let liteBricks=false;
function chunkKeyForWorld(x,z){return Math.floor((x+HALF)/CHUNK_SIZE)+','+Math.floor((z+HALF)/CHUNK_SIZE);}
// Brique du monde. Pour le décor d'un chunk (pièces instanciées), l'objet THREE.Group n'était jamais dans la scène : il ne servait qu'à
// porter userData.brick / position pour les rares codes qui lisent `b.g`. Or un Object3D coûte ~3,5 µs et ~1 Ko : des milliers par chunk de
// ville = plusieurs dizaines de ms de construction (hitch) et des Mo de ramasse-miettes. Le groupe est donc créé À LA DEMANDE (premier accès à
// `b.g`), avec exactement le même contenu qu'avant (position, matrice figée, userData.brick). Les pièces posées en direct reçoivent leur groupe
// tout de suite. Mettre LAZY_PENDING_GROUPS à false pour retrouver l'ancien comportement (un groupe par brique, créé immédiatement).
const LAZY_PENDING_GROUPS=true;
class WorldBrickRecord{
  constructor(g,x,y,z,w,d,h,color,persisted,noGrid,pend,noCameraCollision){
    this._g=g;this.x=x;this.y=y;this.z=z;this.w=w;this.d=d;this.h=h;this.color=color;this.persisted=persisted;this.noGrid=noGrid;this.pend=pend;this.noCameraCollision=!!noCameraCollision;
    this.idx=0;this.chunkOwner=null;this.cellKeys=null;this.stamp=0;this.shape=null;   // champs déclarés d'avance : une seule « forme » d'objet pour toutes les briques
  }
  get g(){
    let g=this._g;
    if(!g){g=this._g=new THREE.Group();g.position.set(this.x,this.y,this.z);g.matrixAutoUpdate=false;g.updateMatrix();g.userData.brick=this;}   // hors scène (collisions et suppression inchangées)
    return g;
  }
  set g(v){this._g=v;}
}
// Boîte de collision invisible (modèles LDraw dédiés du décor : poubelle, assemblages) : même grille spatiale que les briques, aucun mesh.
window.BrickWorldAddCollider=(w,d,h,cx,y,cz,color=0)=>{
  if(!activeChunkBuild||activeChunkBuild.tier>0)return null;   // collisions seulement autour du joueur, comme les briques du décor
  const b=new WorldBrickRecord(null,cx,y,cz,w,d,h,color,null,false,null,true);   // color : couleur de la pièce (pipette), noCameraCollision=true pour les assets du monde
  b.idx=bricks.push(b)-1;gridAdd(b);b.chunkOwner=activeChunkBuild;activeChunkBuild.bricks.push(b);return b;
};
window.BrickWorldAddMesh=(mesh,x,y,z)=>{mesh.position.set(x,y,z);scene.add(mesh);if(activeChunkBuild)activeChunkBuild.meshes.push(mesh);return mesh;};
// Modèle du catalogue pour un chunk lointain (niveau ≥ 2) : fusionné dans son maillage (voir flushFarItems). Renvoie false si le chunk n'est pas en mode fusionné.
window.BrickWorldAddFar=(geo,color,x,y,z)=>{const ch=activeChunkBuild;if(!ch||!ch.farItems)return false;ch.farItems.push(geo,x,y,z,color);return true;};
// Pièce d'un chunk éloigné (niveau ≥ 1) : même pièce LDraw en version allégée. Ni enregistrement de brique, ni grille de collision, ni groupe.
//  · niveau 1  : lot instancié (matériau riche, vitres transparentes : l'intérieur meublé se voit) ;
//  · niveau ≥2 : mis de côté (farItems) puis fusionné en un seul maillage par flushFarItems().
const FAR_GLASS=0x6F93A8;   // niveaux ≥ 2 : la vitre est opaque
function addFarPiece(w,d,h,cx,y,cz,color,tile){
  const ch=activeChunkBuild,glass=color===GLASS_ID;
  if(ch.farItems){const geo=glass?paneGeo(w,d,h):farShapedGeo(w,d,h,tile);if(geo)ch.farItems.push(geo,cx,y,cz,glass?FAR_GLASS:color);return;}
  const geo=glass?paneGeo(w,d,h):farShapedGeo(w,d,h,tile);
  if(!geo)return;
  const finish=hasFinish(color),special=glass||color===LAMP_ID||finish,mat=glass?glassMat():color===LAMP_ID?lampMat():finish?richChunkMat(color):ch.richCity?richChunkMatShared():liteMatShared();
  ch.pending.push({geo,mat,color:special?-1:color,aoKey:null,x:cx,y,z:cz,dead:false,inst:null,index:0});
}
// Simplification d'un maillage fusionné par regroupement de sommets sur une grille (cellule en tenons) : mêmes sommets regroupés seulement s'ils ont
// la même orientation de face ET la même couleur (arêtes vives et couleurs conservées). Clé numérique : aucune chaîne, aucun objet par sommet.
function clusterVerts(P,N,C,n,cell,ox,oz){
  const inv=1/cell,ids=new Map(),cid=new Map(),remap=new Uint32Array(n),sp=[],sn=[],sc=[],cnt=[];
  const q=v=>v<0?0:v>511?511:v;
  for(let i=0;i<n;i++){
    const o=i*3,x=q(Math.round((P[o]-ox+24)*inv)),y=q(Math.round((P[o+1]+16)*inv)),z=q(Math.round((P[o+2]-oz+24)*inv));   // décalages en tenons : un bâtiment dépasse de son chunk jusqu'à ~20 tenons
    const nk=(N[o]>.5?2:N[o]<-.5?0:1)*9+(N[o+1]>.5?2:N[o+1]<-.5?0:1)*3+(N[o+2]>.5?2:N[o+2]<-.5?0:1);
    const cc=Math.round(C[o]*63)*4096+Math.round(C[o+1]*63)*64+Math.round(C[o+2]*63);
    let ci=cid.get(cc);if(ci===undefined){ci=cid.size&1023;cid.set(cc,ci);}
    const key=(((x*512+y)*512+z)*27+nk)*1024+ci;
    let id=ids.get(key);
    if(id===undefined){id=cnt.length;ids.set(key,id);cnt.push(0);sp.push(0,0,0);sn.push(0,0,0);sc.push(C[o],C[o+1],C[o+2]);}
    remap[i]=id;cnt[id]++;sp[id*3]+=P[o];sp[id*3+1]+=P[o+1];sp[id*3+2]+=P[o+2];sn[id*3]+=N[o];sn[id*3+1]+=N[o+1];sn[id*3+2]+=N[o+2];
  }
  const m=cnt.length,OP=new Float32Array(m*3),ON=new Float32Array(m*3),OC=Float32Array.from(sc),idx=[];
  for(let id=0;id<m;id++){
    const k=1/cnt[id],a=sn[id*3],b=sn[id*3+1],c=sn[id*3+2],l=Math.hypot(a,b,c)||1;
    OP[id*3]=sp[id*3]*k;OP[id*3+1]=sp[id*3+1]*k;OP[id*3+2]=sp[id*3+2]*k;ON[id*3]=a/l;ON[id*3+1]=b/l;ON[id*3+2]=c/l;
  }
  for(let t=0;t<n;t+=3){const a=remap[t],b=remap[t+1],c=remap[t+2];if(a!==b&&b!==c&&a!==c)idx.push(a,b,c);}
  return{P:OP,N:ON,C:OC,index:m>65535?Uint32Array.from(idx):Uint16Array.from(idx)};
}
// Fusionne les pièces mises de côté d'un chunk lointain en UN maillage (couleurs par sommet, matériau du relief lointain) : un seul appel de dessin,
// faces du dessous supprimées (la caméra ne les voit jamais d'en bas à cette distance), puis simplification par cellules (LOD_TIERS[].cluster).
function flushFarItems(chunk){
  const it=chunk.farItems;if(!it||!it.length)return null;chunk.farItems=[];
  let total=0;for(let i=0;i<it.length;i+=5){const g=it[i];total+=g.index?g.index.count:g.attributes.position.count;}
  let P=new Float32Array(total*3),N=new Float32Array(total*3),C=new Float32Array(total*3),n=0,idx=null;
  const cols=new Map();
  for(let i=0;i<it.length;i+=5){
    const g=it[i],x=it[i+1],y=it[i+2],z=it[i+3],col=it[i+4];
    let rgb=cols.get(col);if(!rgb)cols.set(col,rgb=linRGB(col));
    const pa=g.attributes.position.array,na=g.attributes.normal.array,ix=g.index?g.index.array:null,cnt=ix?ix.length:pa.length/3;
    for(let t=0;t<cnt;t+=3){
      const a=ix?ix[t]:t,b=ix?ix[t+1]:t+1,c=ix?ix[t+2]:t+2;
      if(na[a*3+1]<-.7&&na[b*3+1]<-.7&&na[c*3+1]<-.7)continue;
      for(let v=0;v<3;v++){
        const s=(v===0?a:v===1?b:c)*3,o=n*3;
        P[o]=pa[s]+x;P[o+1]=pa[s+1]+y;P[o+2]=pa[s+2]+z;N[o]=na[s];N[o+1]=na[s+1];N[o+2]=na[s+2];C[o]=rgb[0];C[o+1]=rgb[1];C[o+2]=rgb[2];n++;
      }
    }
  }
  if(!n)return null;
  const cell=LOD_TIERS[chunk.tier].cluster;
  if(cell>0){const r=clusterVerts(P,N,C,n,cell,chunk.cx*CS-HALF,chunk.cz*CS-HALF);P=r.P;N=r.N;C=r.C;idx=r.index;}
  else{P=P.slice(0,n*3);N=N.slice(0,n*3);C=C.slice(0,n*3);}
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(P,3));geo.setAttribute('normal',new THREE.BufferAttribute(N,3));geo.setAttribute('color',new THREE.BufferAttribute(C,3));
  if(idx)geo.setIndex(new THREE.BufferAttribute(idx,1));
  geo.computeBoundingSphere();
  const mesh=new THREE.Mesh(geo,terrainLowMat);mesh.matrixAutoUpdate=false;mesh.castShadow=false;mesh.receiveShadow=false;mesh.frustumCulled=true;
  scene.add(mesh);chunk.meshes.push(mesh);return mesh;
}
function addBrick(w,d,h,cx,y,cz,color,persisted=null,tile=false,skipGrid=false,noCameraCollision=false){
  // Encadrement de porte (« FRAME:… ») : jamais de boîte pleine (elle boucherait le passage) ; seuls ses deux montants (voir plus bas) bloquent le joueur.
  const isFrame=typeof tile==='string'&&tile.startsWith('FRAME:');if(isFrame)skipGrid=true;
  // « SPEC:VIS: » : forme fusionnée d'un prop, dessin seul (ses collisions, une par pièce, sont posées à part).
  if(typeof tile==='string'&&tile.startsWith('SPEC:VIS:'))skipGrid=true;
  if(activeChunkBuild&&activeChunkBuild.tier>0&&!persisted&&activeChunkBuild.pending){addFarPiece(w,d,h,cx,y,cz,color,tile);return null;}   // niveaux lointains : voir la règle unique (LOD_TIERS)
  // Décor d'un chunk (arbres, cactus, rochers, maisons) : AUCUN mesh par brique. La pièce est mise en attente et flushChunkBatches()
  // les regroupe en quelques InstancedMesh (avant : un objet + un draw call par brique, des centaines par chunk dans les déserts / forêts).
  let g=null,pend=null;
  if(activeChunkBuild&&!persisted&&activeChunkBuild.pending){
    if(!LAZY_PENDING_GROUPS){g=new THREE.Group();g.position.set(cx,y,cz);g.matrixAutoUpdate=false;g.updateMatrix();}
    const glass=color===GLASS_ID,geo=glass?paneGeo(w,d,h):(activeChunkBuild.tier>=1?farShapedGeo(w,d,h,tile):shapedGeo(w,d,h,tile));
    if(geo){const finish=hasFinish(color),aoBase=!glass&&!finish&&activeChunkBuild.tier===0?(typeof tile==='string'?tile:tile?'TILE:'+w+'x'+d:w+'x'+d+'x'+h):null,special=glass||color===LAMP_ID||finish,mat=glass?glassMat():color===LAMP_ID?lampMat():finish?richChunkMat(color):activeChunkBuild.richCity?richChunkMatShared():liteMatShared();pend={geo,mat,color:special?-1:color,aoKey:aoBase&&geoCache[aoBase]===geo?aoBase:null,x:cx,y,z:cz,dead:false,inst:null,index:0};activeChunkBuild.pending.push(pend);}
  }else{
    g=brickMesh(w,d,h,color,false,liteBricks||!!activeChunkBuild,tile); g.position.set(cx,y,cz); scene.add(g);
    if(FREEZE_MATRICES){g.updateMatrix();g.children.forEach(c=>{c.updateMatrix();c.matrixAutoUpdate=false;});g.updateMatrixWorld(true);g.matrixAutoUpdate=false;}   // brique statique
  }
  const b=new WorldBrickRecord(g,cx,y,cz,w,d,h,color,persisted,skipGrid,pend,noCameraCollision);
  if(g)g.userData.brick=b;
  if(typeof tile==='string')b.shape=tile;   // pièce orientée (maçonnerie, pente) : mémorisée pour reconstruire le décor du chunk à l'identique
  b.idx=bricks.push(b)-1; if(!skipGrid)gridAdd(b);
  if(activeChunkBuild){b.chunkOwner=activeChunkBuild;activeChunkBuild.bricks.push(b);}
  if(isFrame&&!persisted)for(const s of [-1,1])w>=d?window.BrickWorldAddCollider(.5,d,h,cx+s*(w/2-.25),y,cz,color):window.BrickWorldAddCollider(w,.5,h,cx,y,cz+s*(d/2-.25),color);   // montants de 0,5 tenon de chaque côté de l'ouverture
  if(persisted)persisted.object=b;
  return b;
}
// ================= Monde procédural (graine aléatoire à chaque partie, touche N = nouveau monde) =================
const GN=HALF*2,Lv=new Int8Array(GN*GN),Ty=new Uint8Array(GN*GN),occ=new Uint8Array(GN*GN);
let seed=0,rs=0;
// Streaming : 6 niveaux de détail concentriques, tous composés de pièces LDraw (distances en chunks).
const CHUNK_SIZE=32,CS=CHUNK_SIZE,RENDER_RADIUS=18,LOD_HYST=.6;
// PERF : rayon de STREAMING des chunks. La brume est déjà à ~90 % à 16 chunks (fogNear 140 / fogFar 540) : l'anneau « ultra » de 16,5 à 18 chunks (≈ 180 chunks,
// ~55 objets dessinés par passe) n'ajoutait que des silhouettes noyées dans la brume. RENDER_RADIUS reste utilisé pour l'océan lointain (inchangé).
const STREAM_RADIUS=16.5;
// Relief en briques de pente (voir terrain-slopes.js) : false = retour exact au relief en plaques seules.
const TERRAIN_SLOPES=true;
// Les niveaux lointains conservent les pièces LDraw, mais échantillonnent le relief plus grossièrement.
// Les géométries LDraw transformées sont fusionnées en un seul mesh statique par chunk distant.
// Distances en chunks (1 chunk = 32 unités). PERF : « detail » allait jusqu'à 3,5 chunks (112 unités) ; chaque chunk détaillé coûte ~30 appels de dessin, répétés dans
// les 3 passes (image, ombres, normales du SSAO) : c'est LE poste qui limite le CPU. À 2,6 chunks (83 unités, ~45 % de chunks détaillés en moins) un tenon
// ne fait déjà plus que quelques pixels ; le niveau « mid » (mêmes pièces LDraw fusionnées, un seul appel par chunk) prend le relais. Remonter DETAIL_MAX à 3,5
// pour retrouver l'ancien comportement. Les pièces posées par le joueur ne s'affichent que dans les chunks « detail » (voir syncPlacedBricks).
const DETAIL_MAX=2.6,MID_MAX=4.8;
// Politique UNIQUE par niveau (le seul endroit à régler) :
//   objects  : bâtiments, arbres, cactus, décor de départ existent à ce niveau (au-delà : relief seul, ils sont noyés dans la brume) ;
//   props    : mobilier urbain, jardins, parcs (trop petits pour se voir à partir de « distant ») ;
//   interior : intérieurs meublés (au-delà : coque vide, les vitres sont opaques et rien ne se voit à travers) ;
//   cluster  : taille de cellule (tenons) de la simplification du chunk fusionné (0 = pièces allégées seules).
const LOD_TIERS=[
  {name:'detail',  max:DETAIL_MAX,   step:1, objects:true, props:true, interior:true,  cluster:0},     // vraies pièces LDraw + bâtiments détaillés
  {name:'mid',     max:MID_MAX,      step:2, objects:true, props:true, interior:true,  cluster:0},     // mêmes pièces, version allégée, lots instanciés
  {name:'far',     max:9.5,          step:4, objects:true, props:true, interior:false, cluster:0},     // un seul maillage fusionné par chunk (pièces allégées)
  {name:'distant', max:12.5,         step:8, objects:true, props:false,interior:false, cluster:2},
  {name:'horizon', max:15.5,         step:16,objects:true, props:false,interior:false, cluster:3.5},
  {name:'ultra',   max:STREAM_RADIUS,step:32,objects:false,props:false,interior:false, cluster:8}
];
const DETAIL_RADIUS=LOD_TIERS[0].max;
// ===== RÈGLE UNIQUE DU MONDE (arbres, cactus, rochers, maisons, intérieurs, mobilier urbain, assemblages du catalogue) =====
// Tout est construit à partir des MÊMES pièces LDraw ; le niveau de détail ne décide jamais qu'une QUALITÉ, selon la table LOD_TIERS ci-dessus :
//   · niveau 0  : pièces complètes, ombres, collisions, lots instanciés ;
//   · niveau 1  : mêmes pièces allégées (farShapedGeo, lowDetailGeo), lots instanciés, ni ombre ni collision ;
//   · niveau ≥2 : mêmes pièces allégées, FUSIONNÉES en un seul maillage par chunk (flushFarItems : un appel de dessin, faces du dessous supprimées,
//                 simplification par cellules selon `cluster`) ; vitres opaques, pas d'intérieur ;
//   · la passe de normales du SSAO ne dessine que les niveaux ≤ __aoSwapMaxTier (voir aoNormalPassSwap).
// Aucune forme n'est fabriquée dans le code : seulement des versions simplifiées des modèles existants.
const extensionChunks=new Map();window.__brickChunks=extensionChunks;   // accessible depuis app.js même si les const de ce fichier n'y sont pas visibles
let worldReady=false;   // vrai une fois generateWorld() terminé (pièces LDraw chargées) : avant, aucun chunk ne doit être créé

let chunkQueue=[],objectQueue=[],decorQueue=[],disposeQueue=[],waterQueue=[];
const _chunkFrustum=new THREE.Frustum(),_chunkFrustumMatrix=new THREE.Matrix4(),_chunkShadowFrustum=new THREE.Frustum(),_chunkShadowMatrix=new THREE.Matrix4();
const _chunkBoundsScratch=new THREE.Box3(),_chunkSphereScratch=new THREE.Sphere(),_chunkV0=new THREE.Vector3(),_chunkV1=new THREE.Vector3();
// Bornes réelles de chaque chunk : enveloppe des sphères de ses maillages/instances.
// Elles sont calculées uniquement à la construction (pas à chaque image) et couvrent aussi les bâtiments qui dépassent du bord du chunk.
function updateChunkBounds(chunk){
  const box=chunk.bounds||(chunk.bounds=new THREE.Box3());box.makeEmpty();
  const add=list=>{if(!list)return;for(let i=0;i<list.length;i++){
    const m=list[i];if(!m||!m.geometry)continue;
    const source=m.isInstancedMesh&&m.boundingSphere?m.boundingSphere:m.geometry.boundingSphere;
    if(!source){m.geometry.computeBoundingSphere();}
    const sphere=(m.isInstancedMesh&&m.boundingSphere?m.boundingSphere:m.geometry.boundingSphere);
    if(!sphere)continue;
    _chunkSphereScratch.copy(sphere).applyMatrix4(m.matrixWorld);
    const c=_chunkSphereScratch.center,r=_chunkSphereScratch.radius;
    _chunkV0.set(c.x-r,c.y-r,c.z-r);_chunkV1.set(c.x+r,c.y+r,c.z+r);
    box.expandByPoint(_chunkV0);box.expandByPoint(_chunkV1);
  }};
  add(chunk.meshes);add(chunk.batches);add(chunk.heldDecor);
  if(box.isEmpty()){
    const x=chunk.cx*CS-HALF,z=chunk.cz*CS-HALF;
    box.min.set(x,-8,z);box.max.set(x+CS,80,z+CS);
  }
  // Une petite marge protège les arrondis numériques et les pièces de bord.
  box.expandByScalar(.35);
  return box;
}
function updateChunkFrustumVisibility(){
  if(!worldReady)return;
  cam.updateMatrixWorld(true);
  _chunkFrustumMatrix.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse);
  _chunkFrustum.setFromProjectionMatrix(_chunkFrustumMatrix);
  let haveShadowFrustum=false;
  try{
    if(sun&&sun.castShadow&&sun.shadow&&sun.shadow.camera&&typeof sun.shadow.updateMatrices==='function'){
      sun.shadow.updateMatrices(sun);
      const sc=sun.shadow.camera;sc.updateMatrixWorld(true);
      _chunkShadowMatrix.multiplyMatrices(sc.projectionMatrix,sc.matrixWorldInverse);
      _chunkShadowFrustum.setFromProjectionMatrix(_chunkShadowMatrix);haveShadowFrustum=true;
    }
  }catch(_){haveShadowFrustum=false;}
  extensionChunks.forEach(c=>{
    if(!c.root||c.dead)return;
    const bounds=c.bounds||updateChunkBounds(c);
    // Union exacte des volumes utiles : caméra principale OU caméra d'ombres.
    // Contrairement à l'ancien rayon fixe de 82 unités, les chunks derrière le joueur et hors carte d'ombres
    // ne restent plus visibles inutilement. Les bornes englobent toute la géométrie réelle du chunk.
    const dx=c.cx*CS-HALF+CS/2-pl.x,dz=c.cz*CS-HALF+CS/2-pl.z;
    const visible=_chunkFrustum.intersectsBox(bounds)||(haveShadowFrustum?_chunkShadowFrustum.intersectsBox(bounds):(dx*dx+dz*dz<82*82));
    if(c.root.visible!==visible)c.root.visible=visible;
  });
}
const extCenter={x:NaN,z:NaN,fx:0,fz:0},waterCenter={x:NaN,z:NaN,fx:0,fz:0};
const rnd=()=>{rs=rs+0x6D2B79F5|0;let t=Math.imul(rs^rs>>>15,1|rs);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
const hsh=(x,z,s)=>{let h=Math.imul(x|0,374761393)+Math.imul(z|0,668265263)+Math.imul(s|0,1442695041)|0;h=Math.imul(h^h>>>13,1274126177);return((h^h>>>16)>>>0)/4294967296;};
// Bruit de valeur. Les champs du relief sont à basse fréquence : des dizaines de cases voisines partagent les mêmes 4 coins de grille.
// Un cache direct (1024 entrées, indexé par coin + décalage) évite de recalculer ces hachages — c'était ~60 % du temps de construction
// d'un chunk. Les valeurs renvoyées sont strictement identiques (même hsh) : les mondes existants et les sauvegardes ne changent pas.
const VN_N=1024,vnKey=new Int32Array(VN_N*3),vnVal=new Float64Array(VN_N*4),vnUsed=new Uint8Array(VN_N);
const vn=(x,z,s)=>{
  const xi=Math.floor(x),zi=Math.floor(z),xf=x-xi,zf=z-zi,u=xf*xf*(3-2*xf),v=zf*zf*(3-2*zf),si=s|0;
  const slot=(Math.imul(xi|0,73856093)^Math.imul(zi|0,19349663)^Math.imul(si,83492791))>>>22,k=slot*3,o=slot*4;
  let a,b,c,d;
  if(vnUsed[slot]===1&&vnKey[k]===(xi|0)&&vnKey[k+1]===(zi|0)&&vnKey[k+2]===si){a=vnVal[o];b=vnVal[o+1];c=vnVal[o+2];d=vnVal[o+3];}
  else{
    a=hsh(xi,zi,s);b=hsh(xi+1,zi,s);c=hsh(xi,zi+1,s);d=hsh(xi+1,zi+1,s);
    vnUsed[slot]=1;vnKey[k]=xi|0;vnKey[k+1]=zi|0;vnKey[k+2]=si;vnVal[o]=a;vnVal[o+1]=b;vnVal[o+2]=c;vnVal[o+3]=d;
  }
  return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v;
};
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
  // Berge fluviale à berges progressives : le lit reste sous le niveau du terrain,
  // mais la transition est étalée pour éviter les fossés aux parois abruptes.
  const riverCut=1-smooth01(1.8,8.5,riverDistance);
  height*=land;
  height*=1-riverCut*.997;
  // Montagnes en paliers d'une brique : les versants montent par marches de 3 plaques, chacune habillée d'une brique de pente.
  // Le fondu (mountain) laisse les collines et le pied des massifs en plaques ; ailleurs rien ne change.
  if(TERRAIN_SLOPES&&mountain>0)height+=(Math.round(height/3)*3-height)*Math.min(1,mountain*1.4);
  // Le coeur des villes est aplani dans le champ de hauteur lui-même : les routes en tuiles lisses
  // reposent sur une assise continue, sans île artificielle ni plateforme flottante.
  const city=cityInfo(wx,wz);
  // En ville, le sol urbain passe AU-DESSUS du cours d'eau : routes, trottoirs et lots
  // restent continus. Le chenal est ainsi masqué sous la plateforme urbaine, comme sous un pont.
  if(city&&land>.72&&climate.mountainRegion<.70){
    const dist=Math.hypot(wx-city.cx,wz-city.cz);
    const blend=1-smooth01(city.radius*.94,city.radius*1.02,dist);
    height=height*(1-blend)+8*blend;
    // Trottoirs surélevés d'une plaque (0,4) : une vraie bordure de 1 plaque, franchissable sans sauter (STEP > P).
    // Seulement là où la plateforme est pleinement aplanie (blend=1) : la classe de route y est définie.
    if(blend>=1){const rk=cityRoadClassRaw(ix,iz);if(rk===2||rk===5)height=CITY_LEVEL+1;}
  }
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

// ---------- Relief en pentes ----------
// Chaque case a 4 coins [NO,NE,SO,SE] dont la hauteur (en plaques) vaut son niveau, SAUF si le sommet voisin est plus bas d'au moins
// SLOPE_MIN_DROP plaques : le coin descend alors jusqu'à ce niveau (le plus bas des 4 cases qui se touchent en ce sommet). Deux cases voisines
// partagent donc exactement la même arête : la surface est continue, les marches d'une brique deviennent des pentes, et les angles
// (convexes / concaves) apparaissent tout seuls. Le pavage (makeTerrainSurface) cherche ensuite la pièce LDraw qui épouse ces 4 coins.
// Les marches d'une seule plaque et l'eau restent des gradins ; les rues de ville restent des tuiles plates.
const SLOPE_MIN_DROP=1;   // une marche d'une plaque suffit : les pentes douces (18°, 33°) montent d'environ une plaque par case
const slopeSurface=new Map();   // case → coins [NO,NE,SO,SE] (plaques) des pentes réellement posées dans les chunks construits (collisions, tir)
const slopeKey=(ix,iz)=>(ix+32768)*65536+(iz+32768);
const slopeLv=v=>v<1?0:v;
const cornerH=(Lc,a,b,c,d,md=SLOPE_MIN_DROP)=>(Lc>=1&&Lc-Math.min(a,b,c,d)>=md)?Math.min(a,b,c,d):Lc;   // les rues (types >= 11) ne sont jamais posées en pente : voir makeTerrainSurface
function cornersFromLevels(Lc,nw,n,ne,w,e,sw,s,se,out,o,md){
  out[o]=cornerH(Lc,nw,n,w,Lc,md);out[o+1]=cornerH(Lc,n,ne,Lc,e,md);out[o+2]=cornerH(Lc,w,Lc,sw,s,md);out[o+3]=cornerH(Lc,Lc,e,s,se,md);
}
const scratchCorners=new Int16Array(4);
function isSlopeCell(ix,iz){   // pente posée (chunk construit) ou marche d'au moins 2 plaques (prudent avant la construction) : pas de décor dessus
  if(!TERRAIN_SLOPES)return false;
  if(slopeSurface.size&&slopeSurface.has(slopeKey(ix,iz)))return true;
  const g=(x,z)=>slopeLv(cellL(x,z));
  cornersFromLevels(g(ix,iz),g(ix-1,iz-1),g(ix,iz-1),g(ix+1,iz-1),g(ix-1,iz),g(ix+1,iz),g(ix-1,iz+1),g(ix,iz+1),g(ix+1,iz+1),scratchCorners,0,2);
  const c=scratchCorners;return c[0]!==c[1]||c[0]!==c[2]||c[0]!==c[3];
}
// Hauteur réelle du sol en (wx,wz) : suit les pentes posées. À utiliser pour la marche, la pose et le tir à la place de cellL()*P.
function terrainSurfaceY(wx,wz){
  const ix=Math.floor(wx+HALF),iz=Math.floor(wz+HALF);
  if(slopeSurface.size){
    const t=slopeSurface.get(slopeKey(ix,iz));
    if(t){const u=wx+HALF-ix,v=wz+HALF-iz;return P*(t[0]*(1-u)*(1-v)+t[1]*u*(1-v)+t[2]*(1-u)*v+t[3]*u*v);}
  }
  return cellL(ix,iz)*P;
}
function cellTopMax(ix,iz){const t=slopeSurface.size?slopeSurface.get(slopeKey(ix,iz)):null;return t?P*Math.max(t[0],t[1],t[2],t[3]):cellL(ix,iz)*P;}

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
const terrainMat=coatPatch(new THREE.MeshPhysicalMaterial({color:0xffffff,roughness:.62,clearcoat:.08,clearcoatRoughness:.38,envMapIntensity:LOOK.envMap*.8}));
const terrainMergedMat=coatPatch(new THREE.MeshPhysicalMaterial({color:0xffffff,vertexColors:true,roughness:.62,clearcoat:.08,clearcoatRoughness:.38,envMapIntensity:LOOK.envMap*.8}));
const terrainLowMat=new THREE.MeshLambertMaterial({color:0xffffff,vertexColors:true,side:THREE.DoubleSide});
// Terrain lointain : un grain procédural (bruit de valeur en 3 fréquences, en coordonnées monde) casse les aplats de couleur ; il s'estompe
// avec la distance (pas de scintillement à l'horizon). Aucune texture, un seul matériau partagé, coût négligeable dans le fragment shader.
const FAR_GRAIN=true;   // false : terrain lointain sans shader personnalisé (matériau Lambert standard) au cas où le grain poserait problème
if(FAR_GRAIN)terrainLowMat.onBeforeCompile=sh=>{
  sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vWP;\nvarying float vLwD;')
    .replace('#include <begin_vertex>','#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.0)).xyz;\nvLwD=length((modelViewMatrix*vec4(transformed,1.0)).xyz);');
  sh.fragmentShader=sh.fragmentShader.replace('#include <common>',`#include <common>
varying vec3 vWP;
varying float vLwD;
float lwH(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float lwN(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(lwH(i),lwH(i+vec2(1.,0.)),f.x),mix(lwH(i+vec2(0.,1.)),lwH(i+vec2(1.,1.)),f.x),f.y);}`)
    .replace('#include <color_fragment>',`#include <color_fragment>
{
  // Filtrage par octave : une octave dont la période approche la taille d'un pixel produit du moiré (traits/quadrillage au loin).
  // Chaque fréquence est donc coupée avant d'atteindre cette limite ; seules les basses fréquences subsistent à l'horizon.
  float w21=1.-smoothstep(25.,70.,vLwD),w09=1.-smoothstep(50.,130.,vLwD),w55=1.-smoothstep(110.,260.,vLwD);
  float g=(lwN(vWP.xz*.11)-.5)*.16+(lwN(vWP.xz*.55+7.)-.5)*.12*w55+(lwN(vWP.xz*2.1+19.)-.5)*.10*w21+(lwN(vWP.xz*.9+vWP.y*.7)-.5)*.06*w09;
  float fade=1.-.65*smoothstep(110.,420.,vLwD);
  diffuseColor.rgb*=1.+g*fade;
}`);
};
if(FAR_GRAIN)terrainLowMat.customProgramCacheKey=()=>'terrainLowGrain3';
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
  const roadTiles=[[2,2,P],[2,1,P],[1,2,P],[1,1,P]].filter(s=>geoCache['TILE:'+s[0]+'x'+s[1]]);   // routes : tuiles lisses jointives, sans tenons
  return surfaceShapes={plates,tiles,roadTiles};
}
function makeTerrainSurface(lv,sx,sz,cx,cz,meshes,colorAt,typeAt,mergeAll=false,clusterCell=0){
  const avail=getSurfaceShapes();
  if(!avail){if(!getSurfaceShapes.warned){getSurfaceShapes.warned=true;console.warn('[Monde] plate 3024 absente : terrain non construit.');}return;}
  const used=new Uint8Array(CS*CS),groups=new Map();
  // Type de chaque case calculé UNE fois (avant : le pavage rappelait typeAt des dizaines de fois par case).
  const tp=new Uint8Array(CS*CS);
  for(let i=0;i<CS*CS;i++)if(lv[i]>=1)tp[i]=typeAt(sx+(i%CS),sz+((i/CS)|0),lv[i]);
  // Volume englobant du chunk : le terrain n'est plus dessiné (ni dans la carte d'ombres) quand il est hors du champ de vision.
  let maxL=0;for(let i=0;i<CS*CS;i++)if(lv[i]>maxL)maxL=lv[i];
  const hy=maxL*P/2+.6,sphere=new THREE.Sphere(new THREE.Vector3(sx-HALF+CS/2,hy,sz-HALF+CS/2),Math.hypot(CS/2,CS/2,hy)+1);
  const lvAt=(i,j)=>(i>=0&&j>=0&&i<CS&&j<CS)?lv[j*CS+i]:cellL(sx+i,sz+j);
  const hasBrick=hasBrickGeo(1,1,H);
  // Pièces rangées dans des tampons typés (x,y,z,r,g,b) : plus un objet par pièce (des milliers par chunk = pression sur le ramasse-miettes).
  const addTo=(key,x,y,z,rgb)=>{
    let g=groups.get(key);if(!g)groups.set(key,g={n:0,a:new Float32Array(192)});
    if(g.n*6+6>g.a.length){const b=new Float32Array(g.a.length*2);b.set(g.a);g.a=b;}
    const o=g.n*6,a=g.a;a[o]=x;a[o+1]=y;a[o+2]=z;a[o+3]=rgb[0];a[o+4]=rgb[1];a[o+5]=rgb[2];g.n++;
  };
  // Coins de chaque case (de -1 à CS : les voisines du chunk servent aux murs de soutènement), voir « Relief en pentes ».
  const SL=TERRAIN_SLOPES&&window.BrickSlopes&&BrickSlopes.available();
  const TW=CS+2,TU=new Int16Array(SL?TW*TW*4:0);
  if(SL){
    const W2=CS+4,LG=new Int16Array(W2*W2);
    for(let j=-2;j<CS+2;j++)for(let i=-2;i<CS+2;i++)LG[(j+2)*W2+i+2]=slopeLv(lvAt(i,j));
    const q=(i,j)=>LG[(j+2)*W2+i+2];
    for(let j=-1;j<=CS;j++)for(let i=-1;i<=CS;i++)
      cornersFromLevels(q(i,j),q(i-1,j-1),q(i,j-1),q(i+1,j-1),q(i-1,j),q(i+1,j),q(i-1,j+1),q(i,j+1),q(i+1,j+1),TU,((j+1)*TW+i+1)*4);
  }
  const EDGE=[[1,3],[0,2],[2,3],[0,1]];   // arête de la voisine tournée vers nous : voisine à l'ouest, à l'est, au nord, au sud
  const faceLow=(ni,nj,s)=>{if(!SL)return lvAt(ni,nj);const o=((nj+1)*TW+ni+1)*4,e=EDGE[s];return Math.min(TU[o+e[0]],TU[o+e[1]]);};
  const matrix=new THREE.Matrix4(),position=new THREE.Vector3(),quat=new THREE.Quaternion(),scale=new THREE.Vector3(1,1,1);
  if(SL){
    // Passe 1 : pentes. Chaque case dont les coins ne sont pas plats cherche, parmi les pièces mesurées (4 rotations, grandes empreintes d'abord),
    // celle dont tous les coins épousent le relief ; la pièce peut englober des cases plates voisines (le haut plat d'une pente 2x1, par exemple).
    const V=BrickSlopes.pieces;
    // Deux tours : d'abord les coins (surface non plane : convexe ou concave), pour que les pièces d'angle ne se fassent pas voler leurs cases
    // par les pentes droites voisines ; ensuite tout le reste.
    for(let pass=0;pass<2;pass++)for(let z=0;z<CS;z++)for(let x=0;x<CS;x++){
      const idx=z*CS+x,L=lv[idx];if(L<1||used[idx]||tp[idx]>=11)continue;
      const o0=((z+1)*TW+x+1)*4;if(TU[o0]===TU[o0+1]&&TU[o0]===TU[o0+2]&&TU[o0]===TU[o0+3])continue;
      if(pass===0&&TU[o0]+TU[o0+3]===TU[o0+1]+TU[o0+2])continue;
      let hit=null;
      for(let vi=0;vi<V.length&&!hit;vi++){
        const v=V[vi];
        for(let k=0;k<v.cells.length&&!hit;k++){
          if(v.flat[k])continue;   // la case courante doit tomber sur une partie inclinée de la pièce
          const ax=x-k%v.w,az=z-((k/v.w)|0);
          if(ax<0||az<0||ax+v.w>CS||az+v.d>CS)continue;
          let B=null,ok=true;
          for(let cz=0;cz<v.d&&ok;cz++)for(let cx=0;cx<v.w;cx++){
            const ci=(az+cz)*CS+ax+cx;
            if(used[ci]||lv[ci]<1||tp[ci]!==tp[idx]){ok=false;break;}
            const t=((az+cz+1)*TW+ax+cx+1)*4,r=v.cells[cz*v.w+cx];
            if(B===null){B=Math.max(TU[t],TU[t+1],TU[t+2],TU[t+3])-Math.max(r[0],r[1],r[2],r[3]);if(B<0){ok=false;break;}}
            if(TU[t]!==B+r[0]||TU[t+1]!==B+r[1]||TU[t+2]!==B+r[2]||TU[t+3]!==B+r[3]){ok=false;break;}
          }
          if(ok)hit={v,ax,az,B};
        }
      }
      if(!hit)continue;   // aucune pièce ne correspond : la case sera une plaque plate à son niveau (repli ci-dessous)
      const {v,ax,az,B}=hit,hex=colorAt(sx+ax+(v.w>>1),sz+az+(v.d>>1),Math.max(1,L)),rgb=linRGB(hex);
      for(let cz=0;cz<v.d;cz++)for(let cx=0;cx<v.w;cx++){
        const ci=(az+cz)*CS+ax+cx;used[ci]=1;
        const t=((az+cz+1)*TW+ax+cx+1)*4,r=v.cells[cz*v.w+cx];
        if(!v.flat[cz*v.w+cx]&&!mergeAll){   // collisions : seulement pour les chunks détaillés
          const arr=[TU[t],TU[t+1],TU[t+2],TU[t+3]],key=slopeKey(sx+ax+cx,sz+az+cz);
          slopeSurface.set(key,arr);(meshes.slopeCells||(meshes.slopeCells=[])).push([key,arr]);
        }
        // Murs de soutènement : sous la pièce, le long des côtés dont la voisine est plus basse (bricks 1x1 puis plaques, comme les plateaux)
        for(let s=0;s<4;s++){
          const ni=ax+cx+(s===0?-1:s===1?1:0),nj=az+cz+(s===2?-1:s===3?1:0);
          if(ni>=ax&&ni<ax+v.w&&nj>=az&&nj<az+v.d)continue;   // côté interne à la pièce
          let rem=B-Math.max(0,faceLow(ni,nj,s)),y=Math.max(0,faceLow(ni,nj,s))*P;
          if(rem<=0)continue;
          const fx=sx+ax+cx-HALF+.5,fz=sz+az+cz-HALF+.5;
          while(hasBrick&&rem>=3){addTo('F:1x1x'+H,fx,y,fz,rgb);y+=H;rem-=3;}
          while(rem>0){addTo('F:1x1x'+P,fx,y,fz,rgb);y+=P;rem--;}
        }
      }
      addTo(v.key,sx+ax-HALF+v.w/2,B*P,sz+az-HALF+v.d/2,rgb);
    }
  }
  for(let z=0;z<CS;z++)for(let x=0;x<CS;x++){
    const idx=z*CS+x,L=lv[idx];if(L<1||used[idx])continue;
    const ix=sx+x,iz=sz+z,type=tp[idx];
    // Répartition stable par coordonnées : environ un tiers de zones lisses. Les routes de ville (types >= 11) sont toujours en tuiles lisses.
    const mix=((ix*374761393+iz*668265263+L*1442695041)>>>0)%100;
    const road=type>=11&&avail.roadTiles.length>0;
    const useTile=road||(mix<34&&avail.tiles.length>0);
    const shapes=road?avail.roadTiles:(useTile?avail.tiles:avail.plates);
    let chosen=null;
    for(const shape of shapes){
      const [w,d,h]=shape;if(x+w>CS||z+d>CS)continue;
      let ok=true;
      for(let dz=0;dz<d&&ok;dz++)for(let dx=0;dx<w;dx++){
        const j=(z+dz)*CS+x+dx;
        if(used[j]||lv[j]!==L||tp[j]!==type){ok=false;break;}
      }
      if(ok){chosen=shape;break;}
    }
    let isTile=useTile;
    if(!chosen){chosen=[1,1,P];isTile=road;}   // plate 1x1 (3024), ou tuile 1x1 pour une route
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
      if(dx===0)nl=Math.min(nl,faceLow(i-1,j,0));
      if(dx===w-1)nl=Math.min(nl,faceLow(i+1,j,1));
      if(dz===0)nl=Math.min(nl,faceLow(i,j-1,2));
      if(dz===d-1)nl=Math.min(nl,faceLow(i,j+1,3));
      nl=Math.max(0,nl);
      let rem=Math.round((baseY-nl*P)/P),y=nl*P;
      if(rem<=0)continue;
      const fx=sx+i-HALF+.5,fz=sz+j-HALF+.5;
      while(hasBrick&&rem>=3){addTo('F:1x1x'+H,fx,y,fz,rgb);y+=H;rem-=3;}   // 'F:' = remplissage (parois seules, voir leanSource)
      while(rem>0){addTo('F:1x1x'+P,fx,y,fz,rgb);y+=P;rem--;}
    }
    addTo(isTile?'TILE:'+w+'x'+d:w+'x'+d+'x'+h,sx+x-HALF+w/2,L*P-h,sz+z-HALF+d/2,rgb);
  }
  if(mergeAll){
    // Fusion CPU des vraies géométries LDraw allégées, écrite directement dans des tampons typés (aucune copie, aucun push) :
    // un seul draw call par chunk intermédiaire. Les tenons y ont 8 pans (invisible à plus de 90 unités).
    let total=0;const srcs=[];
    // Le terrain distant est opaque : les faces inférieures et internes ne peuvent jamais être vues.
    // Les retirer avant fusion évite de soumettre presque la moitié des triangles pour rien.
    groups.forEach((g,key)=>{
      const src=leanSource(key,'low');if(!src)return;
      const p=src.attributes.position.array,n=src.attributes.normal.array,ix=src.index&&src.index.array,vc=ix?ix.length:p.length/3;
      let visible=0;
      for(let t=0;t<vc;t+=3){
        const a=ix?ix[t]:t,b=ix?ix[t+1]:t+1,c=ix?ix[t+2]:t+2;
        if(n[a*3+1]<-.7&&n[b*3+1]<-.7&&n[c*3+1]<-.7)continue;
        visible+=3;
      }
      if(visible){srcs.push({g,src,visible,ix});total+=visible*g.n;}
    });
    if(total){
      let pa=new Float32Array(total*3),na=new Float32Array(total*3),ca=new Float32Array(total*3),o=0;
      for(const item of srcs){
        const {g,src,ix}=item,sp=src.attributes.position.array,sn=src.attributes.normal.array,vc=ix?ix.length:sp.length/3,a=g.a;
        for(let k=0;k<g.n;k++){
          const x=a[k*6],y=a[k*6+1],z=a[k*6+2],r=a[k*6+3],gg=a[k*6+4],b=a[k*6+5];
          for(let t=0;t<vc;t+=3){
            const ia=ix?ix[t]:t,ib=ix?ix[t+1]:t+1,ic=ix?ix[t+2]:t+2;
            if(sn[ia*3+1]<-.7&&sn[ib*3+1]<-.7&&sn[ic*3+1]<-.7)continue;
            for(let v=0;v<3;v++){
              const vi=v===0?ia:v===1?ib:ic,q=vi*3;
              pa[o]=sp[q]+x;pa[o+1]=sp[q+1]+y;pa[o+2]=sp[q+2]+z;
              na[o]=sn[q];na[o+1]=sn[q+1];na[o+2]=sn[q+2];
              ca[o]=r;ca[o+1]=gg;ca[o+2]=b;o+=3;
            }
          }
        }
      }
      if(clusterCell>0){
        const clustered=clusterVerts(pa,na,ca,o/3,clusterCell,sx-HALF,sz-HALF);
        pa=clustered.P;na=clustered.N;ca=clustered.C;
        const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(pa,3));
        geo.setAttribute('normal',new THREE.BufferAttribute(na,3));geo.setAttribute('color',new THREE.BufferAttribute(ca,3));
        geo.setIndex(new THREE.BufferAttribute(clustered.index,1));geo.computeBoundingSphere();
        const mesh=new THREE.Mesh(geo,terrainMergedMat);mesh.matrixAutoUpdate=false;mesh.frustumCulled=true;
        mesh.castShadow=false;mesh.receiveShadow=false;scene.add(mesh);meshes.push(mesh);
      }else{
        pa=pa.slice(0,o);na=na.slice(0,o);ca=ca.slice(0,o);
        const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(pa,3));
        geo.setAttribute('normal',new THREE.BufferAttribute(na,3));geo.setAttribute('color',new THREE.BufferAttribute(ca,3));geo.computeBoundingSphere();
        const mesh=new THREE.Mesh(geo,terrainMergedMat);mesh.matrixAutoUpdate=false;mesh.frustumCulled=true;
        mesh.castShadow=false;mesh.receiveShadow=false;scene.add(mesh);meshes.push(mesh);
      }
    }
  }else groups.forEach((g,key)=>{
    const source=leanSource(key,'surface');if(!source)return;
    const geo=shellOf(source,sphere);   // tampons GPU partagés entre tous les chunks (avant : une copie complète par chunk et par forme)
    const mesh=new THREE.InstancedMesh(geo,terrainMat,g.n);mesh.matrixAutoUpdate=false;mesh.boundingSphere=sphere.clone();if(key.charCodeAt(1)!==58)mesh.userData.aoKey=key;   // aoKey : voir aoNormalPassSwap (les remplissages « F: » n'ont pas de tenons)
    const m=mesh.instanceMatrix.array,cols=new Float32Array(g.n*3),a=g.a;
    for(let k=0;k<g.n;k++){
      const o=k*16;m[o]=m[o+5]=m[o+10]=m[o+15]=1;m[o+12]=a[k*6];m[o+13]=a[k*6+1];m[o+14]=a[k*6+2];   // translation seule (pas de rotation ni d'échelle)
      cols[k*3]=a[k*6+3];cols[k*3+1]=a[k*6+4];cols[k*3+2]=a[k*6+5];
    }
    mesh.instanceColor=new THREE.InstancedBufferAttribute(cols,3);mesh.instanceMatrix.needsUpdate=true;
    mesh.castShadow=true;mesh.receiveShadow=true;mesh.frustumCulled=true;scene.add(mesh);meshes.push(mesh);
  });
}
// Passe de NORMALES du SSAO (demi-résolution, voir app.js) : elle redessine tout le décor proche pour une occlusion douce et floutée. Les tenons à 16 pans y sont
// du pur gaspillage : pendant cette seule passe, les pièces instanciées prennent leur variante 'low' (tenons à 8 pans, sans tubes ni parois internes).
// L'image principale et les ombres gardent la géométrie complète. Mettre AO_LOW_NORMALS à false pour revenir au comportement précédent.
const AO_LOW_NORMALS=true,aoSwapped=[];
function aoSwapList(list){
  if(!list)return;
  for(let i=0;i<list.length;i++){
    const m=list[i],u=m&&m.userData;if(!u||!u.aoKey||!m.isInstancedMesh||!m.visible)continue;   // masqué dans cette passe : inutile de changer sa géométrie
    let lo=u.aoLow;
    if(lo===undefined){
      const src=leanSource(u.aoKey,'low');
      lo=u.aoLow=(src&&src!==geoCache[u.aoKey]&&m.geometry.boundingSphere)?shellOf(src,m.geometry.boundingSphere):null;
    }
    if(!lo)continue;
    u.aoFull=m.geometry;m.geometry=lo;aoSwapped.push(m);
  }
}
// Passe de normales du SSAO : seuls les niveaux ≤ __aoSwapMaxTier (1 par défaut) sont dessinés ; les chunks plus lointains sont masqués pendant cette passe
// (l'occlusion ambiante y est invisible) : près de la moitié des appels de dessin en moins. AO_HIDE_FAR=false pour les redessiner.
const AO_HIDE_FAR=true,aoHidden=[];
function aoNormalPassSwap(){
  if(!AO_LOW_NORMALS)return;
  const mx=window.__aoSwapMaxTier===undefined?1:window.__aoSwapMaxTier;
  extensionChunks.forEach(c=>{
    if(c.tier>mx){
      if(AO_HIDE_FAR){for(const m of c.meshes)if(m&&m.visible){m.visible=false;aoHidden.push(m);}for(const m of c.batches)if(m.visible){m.visible=false;aoHidden.push(m);}}
      return;
    }
    aoSwapList(c.meshes);aoSwapList(c.batches);
  });
}
function aoNormalPassRestore(){for(let i=0;i<aoSwapped.length;i++){const m=aoSwapped[i];m.geometry=m.userData.aoFull;m.userData.aoFull=null;}aoSwapped.length=0;for(let i=0;i<aoHidden.length;i++)aoHidden[i].visible=true;aoHidden.length=0;}
function aoDisposeLow(m){const u=m.userData,l=u&&u.aoLow;if(l){l.attributes={};l.index=null;l.dispose();u.aoLow=undefined;}}   // coquille de la passe de normales : tampons partagés, seul le VAO est libéré
function disposeMesh(m){
  aoDisposeLow(m);studMeshes.delete(m);waterBlocks.delete(m);if(m.parent)m.parent.remove(m);else scene.remove(m);
  const g=m.geometry;
  if(g.userData&&g.userData.shell){g.attributes={};g.index=null;}   // tampons partagés avec geoCache : ne jamais les libérer (seul le VAO du chunk l'est)
  g.dispose();if(m.dispose)m.dispose();
}   // m.dispose() libère aussi les buffers d'instances (fuite GPU avant)
// ================= Eau : surface procédurale (shader) =================
// Avant : des centaines de chunks de tuiles LDraw instanciées (un millier d'appels de dessin sur un océan) + un plan, en matériau physique plat.
// Maintenant : UN SEUL plan à la hauteur de l'eau (P/2), avec un shader dédié. Le relief le recouvre par le test de profondeur (le terrain dépasse
// toujours de l'eau : niveau 1 = P > P/2), donc l'eau n'a plus besoin d'aucune géométrie par chunk. Ce que fait le shader :
//   · vagues : 4 houles directionnelles + 2 octaves de rides (normales analytiques, aucune texture) qui s'estompent avec la distance ;
//   · Fresnel : transparente vue de dessus, miroir du ciel (dégradé, heure dorée, nuit ET nuages, mêmes uniformes que le ciel) vers l'horizon ;
//   · soleil / lune : scintillement sur les rides + reflet large autour de l'axe du soleil ;
//   · rivage : une petite carte de distance à la terre (1 texel par case, voir waterMask*) donne le dégradé turquoise → bleu profond selon
//     l'éloignement de la côte, des caustiques dans les petits fonds et l'écume qui lèche le bord (le contour reste en escalier, comme le relief LEGO).
// Les noms waterTileMat / waterFarMat / waterFar / waterChunks / syncWaterChunks sont conservés pour le reste du code.
const WATER_MASK_N=9,WM_W=WATER_MASK_N*CS;                 // fenêtre de 9×9 chunks autour du joueur : 288×288 cases = 288×288 octets
const wmLand=new Uint8Array(WM_W*WM_W),wmDist=new Float32Array(WM_W*WM_W),wmBytes=new Uint8Array(WM_W*WM_W);
const wmTex=new THREE.DataTexture(wmBytes,WM_W,WM_W,THREE.LuminanceFormat,THREE.UnsignedByteType);
wmTex.minFilter=wmTex.magFilter=THREE.LinearFilter;wmTex.generateMipmaps=false;wmTex.unpackAlignment=1;wmTex.needsUpdate=true;
const waterU=THREE.UniformsUtils.merge([THREE.UniformsLib.fog,{
  uTime:{value:0},uSkyTime:{value:0},uNight:{value:0},uWarm:{value:0},uCover:{value:LOOK.cloudCover},uWind:{value:LOOK.cloudSpeed},
  uMaskOn:{value:0},uChop:{value:LOOK.waterChop},uFoam:{value:LOOK.waterFoam},
  uSun:{value:new THREE.Vector3(24,38,16).normalize()},uHorizon:{value:new THREE.Color(LOOK.skyHorizon)},uZenith:{value:new THREE.Color(LOOK.skyZenith)},
  uShallow:{value:lin(LOOK.waterShallow)},uMid:{value:lin(LOOK.waterMid)},uDeep:{value:lin(LOOK.waterDeep)},
  uMask:{value:null},uMaskOrg:{value:new THREE.Vector2()}}]);
waterU.uMask.value=wmTex;   // après la fusion : UniformsUtils.merge CLONE les textures, et c'est wmTex (pas son clone) qu'on met à jour
const WATER_VS=`varying vec3 vWP;
#include <fog_pars_vertex>
void main(){
  vec4 wp=modelMatrix*vec4(position,1.);
  vWP=wp.xyz;
  vec4 mvPosition=viewMatrix*wp;
  gl_Position=projectionMatrix*mvPosition;
  #include <fog_vertex>
}`;
const WATER_FS=`uniform float uTime,uSkyTime,uNight,uWarm,uCover,uWind,uMaskOn,uChop,uFoam;
uniform vec3 uSun,uHorizon,uZenith,uShallow,uMid,uDeep;
uniform sampler2D uMask;
uniform vec2 uMaskOrg;
varying vec3 vWP;
#include <fog_pars_fragment>
const mat2 ROT=mat2(1.6,1.2,-1.2,1.6);
// ---- bruit de valeur (eau) : hachage robuste aux grandes coordonnées du monde ----
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
vec3 nd(vec2 p){   // bruit de valeur + ses dérivées analytiques (x : valeur, yz : gradient) : normales sans différences finies
  vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f),du=6.*f*(1.-f);
  float a=hash(i),b=hash(i+vec2(1.,0.)),c=hash(i+vec2(0.,1.)),d=hash(i+vec2(1.,1.)),k=a-b-c+d;
  return vec3(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y,du*vec2((b-a)+k*u.y,(c-a)+k*u.x));
}
// ---- nuages : MÊMES fonctions que le shader du ciel (mêmes formes et même dérive, vues en miroir) ----
float chash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float cnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(chash(i),chash(i+vec2(1.,0.)),f.x),mix(chash(i+vec2(0.,1.)),chash(i+vec2(1.,1.)),f.x),f.y);}
float cfbm3(vec2 p){float a=.5,s=0.;for(int i=0;i<3;i++){s+=a*cnoise(p);p=ROT*p;a*=.5;}return s/.875;}
float cdens(vec2 p,float t){vec2 w=vec2(t*.0125,t*.0045);float b=cfbm3(p*.75+w);float d=cfbm3(p*3.+w*1.8+b*1.7);return b*.66+d*.42;}
// Couleur du ciel dans la direction v (linéaire) : même dégradé, même heure dorée, même nuit que le shader du ciel ; nuages simplifiés.
vec3 skyCol(vec3 v){
  float h=clamp(v.y,0.,1.);
  vec3 c=mix(uHorizon,uZenith,pow(h,.45));c=mix(c,uHorizon*1.04,(1.-smoothstep(0.,.16,h))*.6);
  vec3 sh=normalize(vec3(uSun.x,0.,uSun.z)+vec3(1e-4,0.,0.)),vh=normalize(vec3(v.x,0.,v.z)+vec3(1e-4,0.,0.));
  float az=max(dot(vh,sh),0.),band=1.-smoothstep(0.,.55,h);
  c=mix(c,vec3(1.,.56,.32),uWarm*band*(.16+.74*pow(az,3.)));
  c=mix(c,vec3(.93,.60,.74),uWarm*band*.14*(1.-az));
  c*=1.-uWarm*.14*smoothstep(.25,1.,h);
  if(v.y>.03){
    vec2 p=v.xz/(v.y+.16)*2.2;
    float f=cdens(p,uSkyTime*uWind),a=smoothstep(uCover,uCover+.14,f);
    if(a>.002){
      float thick=smoothstep(uCover,uCover+.36,f),warm=1.-smoothstep(0.,.5,uSun.y);
      vec3 top=mix(vec3(1.,.99,.96),vec3(1.,.66,.40),warm*.85),under=mix(vec3(.58,.68,.88),vec3(.55,.45,.62),warm*.7);
      vec3 cc=mix(under,top,clamp((1.-thick*.42)*.8+.22,0.,1.));   // sans l'ombre portée du ciel : éclairement moyen
      a*=smoothstep(.015,.2,v.y);
      cc=mix(cc,uHorizon*1.04,(1.-smoothstep(.02,.3,v.y))*.55);
      c=mix(c,cc,a);
    }
  }
  c=mix(c,vec3(.03,.05,.14),uNight*.94);
  return pow(c,vec3(2.2));
}
// Une houle : ajoute sa hauteur et son gradient (d : direction, k : nombre d'onde, a : amplitude, w : vitesse)
void wv(inout float h,inout vec2 g,vec2 p,vec2 d,float k,float a,float w,float t){
  float ph=dot(p,d)*k+t*w;h+=sin(ph)*a;g+=d*(k*a*cos(ph));
}
void main(){
  vec3 toCam=cameraPosition-vWP;
  float dist=length(toCam);
  vec3 col;
  if(!gl_FrontFacing){
    col=uDeep*.45;                                                   // vue de dessous (caméra sous la surface) : aplat bleu profond
  }else{
    vec3 V=toCam/dist,L=normalize(uSun);
    float t=uTime,day=1.-uNight,sunUp=smoothstep(-.02,.14,L.y)*day;
    vec2 p=vWP.xz;
    // ---------- vagues : houles + rides ; s'aplanissent avec la distance (pas de scintillement, moins de calcul) ----------
    float lodAmp=1.-smoothstep(70.,300.,dist);
    vec2 q=p+vec2(sin(p.y*.21+t*.30),cos(p.x*.17-t*.25))*1.2;        // léger désordre : pas d'alignement visible des crêtes
    float h=0.;vec2 g=vec2(0.);
    wv(h,g,q,vec2(.924,.383),.62,.50,.95,t);
    wv(h,g,q,vec2(-.309,.951),1.13,.30,1.30,t);
    wv(h,g,q,vec2(.643,-.766),1.91,.18,1.70,t);
    wv(h,g,q,vec2(-.866,-.500),3.30,.10,2.20,t);
    g*=uChop*lodAmp;
    if(dist<240.){
      vec3 r1=nd(p*1.9+vec2(t*.33,t*.21)),r2=nd(p*4.3-vec2(t*.47,-t*.38)+17.3);
      g+=(r1.yz*1.9*.055+r2.yz*4.3*.028)*lodAmp;
    }
    vec3 N=normalize(vec3(-g.x,1.,-g.y));
    // ---------- distance au rivage (carte de 1 texel par case) : profondeur, caustiques, écume ----------
    float dsh=32.;
    if(uMaskOn>.5){
      vec2 uv=(p-uMaskOrg)/${WM_W}.;
      float s=texture2D(uMask,uv).r*255./8.;
      vec2 m=min(uv,1.-uv)*${WM_W}.;                                  // distance (en cases) au bord de la fenêtre : fondu vers « eau profonde »
      dsh=mix(32.,s,smoothstep(0.,14.,min(m.x,m.y)));
    }
    float edge=max(dsh-.5,0.);                                       // 0 = exactement sur la côte (le bord d'une case de terre)
    // ---------- couleur du corps de l'eau ----------
    vec3 body=mix(mix(uShallow,uMid,smoothstep(0.,5.,edge)),uDeep,smoothstep(4.,24.,edge));
    if(edge<11.&&dist<200.){                                         // caustiques : réseau de lignes claires qui dansent dans les petits fonds
      vec2 cq=p*.85;
      float c1=1.-abs(vnoise(cq+vec2(t*.22,t*.15))*2.-1.),c2=1.-abs(vnoise(cq*1.7-vec2(t*.18,-t*.26)+9.1)*2.-1.);
      float caus=smoothstep(.78,.98,(c1+c2)*.5)*(1.-smoothstep(1.,11.,edge))*(1.-smoothstep(120.,200.,dist));
      body+=vec3(.55,.75,.62)*caus*.30*sunUp;
    }
    float lam=clamp(dot(N,L),0.,1.);
    body*=mix(.60,.64+.44*lam,sunUp);                                // les pentes tournées vers le soleil sont plus claires : relief des vagues
    body+=uShallow*.22*smoothstep(.35,1.,h*.5+.5)*sunUp;             // crêtes un peu translucides
    body=mix(body,body*vec3(.12,.18,.36),uNight*.92);                // nuit : bleu très sombre
    // ---------- Fresnel : reflet du ciel (et des nuages) ----------
    float ndv=clamp(dot(N,V),0.,1.);
    float F=min(1.,(.04+.96*pow(1.-ndv,5.))*1.35);
    vec3 R=reflect(-V,N);R.y=abs(R.y);
    col=mix(body,skyCol(R),F);
    // ---------- soleil et lune : scintillement + reflet large ----------
    vec3 H=normalize(L+V);float nh=max(dot(N,H),0.);
    float near=1.-smoothstep(40.,220.,dist);                         // le grain fin s'éteint au loin (il scintillerait)
    float sp=(pow(nh,900.)*2.4*near+pow(nh,120.)*.55+pow(nh,16.)*.08)*sunUp;
    col+=pow(mix(vec3(1.,.95,.82),vec3(1.,.50,.20),uWarm),vec3(2.2))*sp;
    vec3 Lm=-L,Hm=normalize(Lm+V);float nm=max(dot(N,Hm),0.);
    col+=vec3(.55,.65,1.)*(pow(nm,500.)*1.1*near+pow(nm,60.)*.25)*smoothstep(0.,.2,Lm.y)*uNight;
    // ---------- écume du rivage : bande irrégulière qui respire + lignes de vagues qui viennent mourir sur la côte ----------
    if(uMaskOn>.5&&edge<4.&&dist<280.){
      float fn=vnoise(p*1.3+vec2(t*.25,-t*.20))*.65+vnoise(p*3.7-vec2(t*.30,t*.12))*.35;
      float ee=edge+(fn-.5)*.9+sin(t*1.1+p.x*.35+p.y*.27)*.12;
      float foam=1.-smoothstep(.05,.62,ee);
      float pulse=sin(edge*3.1-t*1.15)*.5+.5;
      foam+=smoothstep(.55,1.,pulse)*(1.-smoothstep(1.,3.2,edge))*.45*smoothstep(.2,.8,fn);
      foam=clamp(foam*uFoam,0.,1.)*(1.-smoothstep(120.,280.,dist));
      vec3 foamC=vec3(.96,.99,1.)*mix(.80,1.,sunUp)*mix(1.,.28,uNight);
      col=mix(col,foamC,foam*.92);
    }
  }
  gl_FragColor=vec4(col,1.);
  #include <encodings_fragment>
  #include <fog_fragment>
}`;
const waterTileMat=new THREE.ShaderMaterial({uniforms:waterU,vertexShader:WATER_VS,fragmentShader:WATER_FS,fog:true,side:THREE.DoubleSide});
waterTileMat.color=lin(G.water);   // conservé pour d'éventuels appelants externes (non utilisé par le shader : voir LOOK.waterShallow / waterMid / waterDeep)
const waterFarMat=waterTileMat;
const waterChunks=new Map(),WATER_RADIUS=Math.min(RENDER_RADIUS,LOD_TIERS[2].max+.5);   // waterChunks reste vide : plus aucune tuile d'eau par chunk
const waterFar=new THREE.Mesh(new THREE.PlaneGeometry(2*RENDER_RADIUS*CS+64,2*RENDER_RADIUS*CS+64).rotateX(-Math.PI/2),waterTileMat);
waterFar.position.y=P/2;waterFar.frustumCulled=false;waterFar.visible=false;waterFar.renderOrder=5;   // après le terrain : le test de profondeur épargne le shader sur tous les pixels déjà couverts
waterFar.castShadow=waterFar.receiveShadow=false;scene.add(waterFar);
// Uniformes partagés avec le ciel : recopiés une fois par image, juste avant le dessin du plan (soleil, nuit, heure dorée, nuages suivent app.js sans lui toucher).
waterFar.onBeforeRender=function(){
  const s=skyMat.uniforms,u=waterU;
  u.uTime.value=performance.now()*.001;
  u.uSkyTime.value=s.time.value;u.uNight.value=s.night.value;u.uWarm.value=s.warm.value;u.uCover.value=s.cover.value;u.uWind.value=s.windSpeed.value;
  u.uSun.value.copy(s.sun.value);u.uHorizon.value.copy(s.horizon.value);u.uZenith.value.copy(s.zenith.value);
};

function terrainType(ix,iz,L){
  if(L<1)return 0;
  if(L===CITY_LEVEL||L===CITY_WALK_LEVEL){const k=cityRoadKind(ix,iz,L);if(k)return 10+k;}   // 11 bitume · 12 bordure · 13 ligne jaune · 14 passage piéton · 15 trottoir intérieur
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
  if(t>=11)return CITY_PAINT[t-11];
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
  if(window.BrickWorldAssets&&typeof BrickWorldAssets.treeParts==='function'){const ix=Math.floor(wx+HALF),iz=Math.floor(wz+HALF),roll=hsh(ix,iz,seed+0x71f3);const asset=BrickWorldAssets.forestParts(wx,baseY,wz,trunkHeight,leaf,trunk,roll);if(asset&&asset.length)return asset;}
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
// ---------- Eau : carte de distance au rivage (fenêtre de 9×9 chunks autour du joueur) ----------
// Remplace le pavage de tuiles d'eau par chunk. Un texel = une case : 0 sur la terre, sinon la distance (en cases) à la terre la plus proche,
// plafonnée à ~32 et stockée sur 8 bits (×8). Construite par morceaux (un chunk par étape, dans le budget de temps du streaming), à partir
// des mêmes niveaux que le terrain (chunkLevels, déjà en cache), puis lissée par une passe de distance en deux balayages (~2 ms) : aucun à-coup.
// La fenêtre est reconstruite quand le joueur s'éloigne de 2 chunks de son centre ; la texture précédente reste utilisée en attendant.
const wm={ready:false,cx0:0,cz0:0,job:null};
function clearWaterChunk(chunk){chunk.meshes.forEach(disposeMesh);}   // conservé (plus aucun chunk d'eau n'existe)
function waterMaskReset(){wm.ready=false;wm.job=null;waterQueue=[];waterU.uMaskOn.value=0;}
function waterMaskStart(cx0,cz0){
  wmLand.fill(0);
  const job={cx0,cz0,left:WATER_MASK_N*WATER_MASK_N},q=[],mid=WATER_MASK_N/2-.5;
  for(let j=0;j<WATER_MASK_N;j++)for(let i=0;i<WATER_MASK_N;i++)q.push({job,i,j,d:Math.hypot(i-mid,j-mid)});
  q.sort((a,b)=>a.d-b.d);wm.job=job;waterQueue=q;
}
function waterMaskStep(s){
  const job=s.job;if(job!==wm.job)return;                           // étape d'une fenêtre abandonnée depuis : ignorée
  const lv=chunkLevels(job.cx0+s.i,job.cz0+s.j),ox=s.i*CS,oz=s.j*CS;
  for(let z=0;z<CS;z++){let o=(oz+z)*WM_W+ox,k=z*CS;for(let x=0;x<CS;x++,o++,k++)wmLand[o]=lv[k]>=1?1:0;}   // même critère que le terrain : niveau >= 1 = terre
  if(--job.left===0)waterMaskFinish(job);
}
function waterMaskFinish(job){
  const W=WM_W,N=W*W,d=wmDist,BIG=1e4,D2=1.41421;
  for(let i=0;i<N;i++)d[i]=wmLand[i]?0:BIG;
  for(let y=0,i=0;y<W;y++)for(let x=0;x<W;x++,i++){                 // balayage avant (haut-gauche → bas-droite)
    let v=d[i];if(v===0)continue;let a;
    if(x>0){a=d[i-1]+1;if(a<v)v=a;}
    if(y>0){a=d[i-W]+1;if(a<v)v=a;if(x>0){a=d[i-W-1]+D2;if(a<v)v=a;}if(x<W-1){a=d[i-W+1]+D2;if(a<v)v=a;}}
    d[i]=v;
  }
  for(let y=W-1,i=N-1;y>=0;y--)for(let x=W-1;x>=0;x--,i--){        // balayage arrière
    let v=d[i];if(v===0)continue;let a;
    if(x<W-1){a=d[i+1]+1;if(a<v)v=a;}
    if(y<W-1){a=d[i+W]+1;if(a<v)v=a;if(x<W-1){a=d[i+W+1]+D2;if(a<v)v=a;}if(x>0){a=d[i+W-1]+D2;if(a<v)v=a;}}
    d[i]=v;
  }
  for(let i=0;i<N;i++){const v=d[i];wmBytes[i]=v>=31.8?254:(v*8)|0;}
  wmTex.needsUpdate=true;
  waterU.uMaskOrg.value.set(job.cx0*CS-HALF,job.cz0*CS-HALF);waterU.uMaskOn.value=1;
  wm.cx0=job.cx0;wm.cz0=job.cz0;wm.ready=true;wm.job=null;
}
function syncWaterChunks(force){   // appelée à chaque image : le plan suit le joueur, la carte de rivage se recentre si besoin
  if(!worldReady)return;
  waterFar.position.x=pl.x;waterFar.position.z=pl.z;
  if(force)waterMaskReset();
  const half=WATER_MASK_N>>1,tx=Math.floor((pl.x+HALF)/CS)-half,tz=Math.floor((pl.z+HALF)/CS)-half;
  const cur=wm.job||(wm.ready?wm:null);
  if(!cur||Math.abs(cur.cx0-tx)>=2||Math.abs(cur.cz0-tz)>=2)waterMaskStart(tx,tz);
  if(!waterFar.visible&&wm.ready&&!chunkQueue.length&&!objectQueue.length&&!decorQueue.length&&!waterQueue.length&&!disposeQueue.length)waterFar.visible=true;   // seulement une fois le monde proche construit (sinon un océan apparaîtrait un instant)
}

function makeDetailedChunk(cx,cz,chunk){   // pièces LDraw réelles en surface, remplissage instancié en dessous
  const sx=cx*CS,sz=cz*CS,lv=chunkLevels(cx,cz);
  makeTerrainSurface(lv,sx,sz,cx,cz,chunk.meshes,terrainHex,terrainType);
}
// LOD du terrain distant : la géométrie reste exclusivement composée de pièces LDraw.
// On réduit la résolution du relief (échantillonnage par cellules), jamais la géométrie des pièces.
// LOD lointain : au-delà de l'anneau intermédiaire, un maillage lisse remplace le relief en pièces. Bâtiments, arbres et mobilier ne sont PAS dessinés ici :
// ce sont les mêmes pièces LDraw que de près (version allégée), posées par createExtensionChunk() et decorateChunk().
function makeCoarseLDrawLevels(cx,cz,step){
  // Chaque bloc reprend une hauteur réelle du terrain ; makeTerrainSurface le recouvre avec les pièces LDraw.
  const sx=cx*CS,sz=cz*CS,src=chunkLevels(cx,cz),out=new Int8Array(CS*CS),half=Math.max(0,step>>1);
  for(let z=0;z<CS;z+=step)for(let x=0;x<CS;x+=step){
    const level=src[Math.min(CS-1,z+half)*CS+Math.min(CS-1,x+half)];
    const ze=Math.min(CS,z+step),xe=Math.min(CS,x+step);
    for(let zz=z;zz<ze;zz++)out.fill(level,zz*CS+x,zz*CS+xe);
  }
  for(let i=0;i<CS;i++){
    out[i]=src[i];out[(CS-1)*CS+i]=src[(CS-1)*CS+i];
    out[i*CS]=src[i*CS];out[i*CS+CS-1]=src[i*CS+CS-1];
  }
  return out;
}
function makeFarBrickChunk(cx,cz,chunk,step){
  const sx=cx*CS,sz=cz*CS,coarse=step>=4;
  // Échantillonnage historique des LOD : 4→2, 8→4, 16/32→8 cellules.
  const sampleStep=step>=16?8:step>=8?4:step>=4?2:step;
  const lv=coarse?makeCoarseLDrawLevels(cx,cz,sampleStep):chunkLevels(cx,cz);
  const sample=(x,z)=>{
    if(!coarse)return [x,z];
    const ix=Math.max(0,Math.min(CS-1,Math.floor((x-sx)/sampleStep)*sampleStep+(sampleStep>>1)));
    const iz=Math.max(0,Math.min(CS-1,Math.floor((z-sz)/sampleStep)*sampleStep+(sampleStep>>1)));
    return [sx+ix,sz+iz];
  };
  const colorAt=coarse?(x,z,L)=>{const q=sample(x,z);return terrainHex(q[0],q[1],L);}:terrainHex;
  const typeAt=coarse?(x,z,L)=>{const q=sample(x,z);return terrainType(q[0],q[1],L);}:terrainType;
  makeTerrainSurface(lv,sx,sz,cx,cz,chunk.meshes,colorAt,typeAt,true,LOD_TIERS[chunk.tier].cluster||(chunk.tier===2?.75:0));
}

// Décor généré avec le monde (maisons, rochers, arbres, fleurs de la zone de départ) : mémorisé par chunk, puis reconstruit
// seulement quand ce chunk est au niveau de détail maximal (et retiré avec lui). Rien n'est posé en permanence.
const startDecor=new Map();
function buildStartDecor(cx,cz,chunk){
  const list=startDecor.get(cx+','+cz);if(!list)return;
  list.forEach(specs=>placeDecor(chunk,specs.map(a=>a.slice()),specs[0][9],false));
}

// ---------- Villes procédurales LEGO ----------
// Conception (optimisée) :
//  · Les ROUTES font partie du terrain : une case de ville est « bitume / trottoir / ligne / passage piéton » dans terrainType()
//    et terrainHex(), donc le pavage de surface les pose en vraies tuiles LDraw lisses (3068b…), exactement au niveau du sol :
//    plus de dalles flottantes, de trous, ni d'objet par tuile.
//  · Le réseau viaire conserve une trame stable pour le streaming, mais ses axes sont légèrement ondulés et
//    décalés de façon déterministe : les rues ne donnent plus l'impression d'un damier mécanique.
//  · Les îlots alternent maisons, petits collectifs, cours, jardins et bâtiments plus hauts selon le quartier.
//  · Les BÂTIMENTS d'un chunk sont fusionnés en UN SEUL mesh (parois, toits, antennes). Le motif de briques, les fenêtres et les
//    tenons des toits sont dessinés par un shader qui s'estompe avec la distance. Un bâtiment = 1 boîte de collision
//    dans la grille spatiale (aucun objet par brique : une tour de 50 étages représentait ~500 briques à tenons).
// Échelle « habitable » : un intérieur de maison fait 36 à 48 tenons de côté (le personnage mesure ~5 tenons de haut),
// un étage fait CITY_STOREY = 8 rangées de briques (9,6 tenons, 9,2 sous plafond). Îlot = CITY_PITCH - 2*CITY_HW = 104 cases ; les bâtiments sont collés au trottoir.
const CITY_SPACING=2400,CITY_PITCH=164,CITY_LEVEL=8,CITY_STOREY=8;
// Étage (maison ou appartement) : 8 rangées de briques (9,6 tenons, soit 9,2 sous plafond ; le personnage mesure ~5).
// 8 est aussi le maximum pour que l'escalier à marches d'une plaque (24 marches) tienne dans une maison de 36 tenons de profondeur.
const HOUSE_STOREY=CITY_STOREY;
const CITY_WALK_LEVEL=CITY_LEVEL+1;   // niveau des trottoirs : une plaque au-dessus de la chaussée   // pas de la trame : rue de 48 cases + îlot de 104
const CITY_TROT=14, CITY_CH=16;       // trottoir chaque côté (8) et demi-chaussée (16 : 4 voies de 8) en cases
const CITY_HW=CITY_TROT+CITY_CH;     // demi-largeur de rue = 24 (rue de 48 cases : trottoir 8 + chaussée 32 + trottoir 8, au lieu de 40)
const CITY_WALK=CITY_HW+4;   // passage piéton de 4 cases juste avant le carrefour
const CITY_BLOCK=CITY_PITCH-2*CITY_HW;   // côté d'un îlot constructible (104 cases)
const palHex=(name,fallback)=>{try{const v=Palette.hex(name);return v==null||Number.isNaN(v)?fallback:v;}catch(e){return fallback;}};
const CITY_ASPHALT=palHex('Dark Bluish Gray',0x6D6E5C),CITY_SIDEWALK=palHex('Light Bluish Gray',0xA0A5A9);
const CITY_YELLOW=palHex('Yellow',0xF2CD37),CITY_WHITE=palHex('White',0xF2F3F2);
const CITY_CURB=2;   // bordure de trottoir côté chaussée : 2 cases d'épaisseur, couleur « trottoir » actuelle
const CITY_PAINT=[CITY_ASPHALT,CITY_SIDEWALK,CITY_YELLOW,CITY_WHITE,CITY_ASPHALT];   // classes de route 1..5 (5 = reste du trottoir, couleur de la chaussée)
const CITY_TOWER_WALLS=[palHex('Light Bluish Gray',0xA0A5A9),palHex('White',0xF2F3F2),palHex('Dark Bluish Gray',0x6D6E5C),palHex('Sand Blue',0x6074A1)];
const CITY_OFFICE_WALLS=[palHex('Tan',0xE4CD9E),palHex('Light Bluish Gray',0xA0A5A9),palHex('Red',0xC91A09),palHex('White',0xF2F3F2),palHex('Dark Tan',0x958A73)];
const CITY_HOUSE_WALLS=[palHex('Tan',0xE4CD9E),palHex('White',0xF2F3F2),palHex('Sand Green',0xA0BCAC),palHex('Light Nougat',0xF6D7B3),palHex('Light Bluish Gray',0xA0A5A9),palHex('Dark Tan',0x958A73),palHex('Sand Blue',0x6074A1),palHex('Medium Nougat',0xAE7A59)];   // teintes douces : plus de jaune / rouge vifs
const CITY_ROOFS=[palHex('Dark Bluish Gray',0x6D6E5C),palHex('Red',0xC91A09),palHex('Dark Red',0x720E0F),palHex('Reddish Brown',0x582A12),palHex('Black',0x1B2A34)];

const CITY_AWNINGS=[CITY_YELLOW,palHex('Red',0xC91A09),palHex('Blue',0x0055BF),palHex('Green',0x237841),palHex('Orange',0xFE8A18)];
// Aménagement d'un magasin : rayons garnis et comptoir.
function shopFittings(x0,z0,w,d,base,south,type,put){
  const Z=t=>south?z0+d-t:z0+t,y=base+P;
  for(let t=12;t<=d-10;t+=9)for(const x of [x0+8,x0+w-16])for(let i=0;i+4<=8;i+=4){
    put(4,2,H,x+i+2,y,Z(t),CITY_SIDEWALK);put(4,2,H,x+i+2,y+H,Z(t),CITY_SIDEWALK);
    for(let j=0;j<4;j+=2)put(2,2,H,x+i+j+1,y+2*H,Z(t),CITY_AWNINGS[(type+i/4+j+t)%CITY_AWNINGS.length]);
  }
  put(8,2,H,x0+w/2,y,Z(d-5),CITY_AWNINGS[type]);put(8,2,H,x0+w/2,y+H,Z(d-5),CITY_WHITE);
}
// Auvent rayé côté porte : signale un magasin.
function cityAwning(lot,tier){
  if(lot.shop===undefined)return;
  const z=(lot.doorSouth?lot.z0+lot.d+1:lot.z0-1)-HALF;
  for(let i=0;i+4<=lot.w;i+=4)cityAddBrick(4,2,P,lot.x0-HALF+i+2,CITY_LEVEL*P+7*H,z,i&4?CITY_WHITE:CITY_AWNINGS[lot.shop],tier);
}

// ---- centres de ville : mémorisés (le calcul de hachage n'est fait qu'une fois par maille et par graine) ----
let cityMemoSeed=null;const cityMemo=new Map(),cityChunkMemo=new Map(),cityLotMemo=new Map();
function cityMemoCheck(){if(cityMemoSeed!==seed){cityMemoSeed=seed;cityMemo.clear();cityChunkMemo.clear();cityLotMemo.clear();}}
function cityLattice(ax,az){
  cityMemoCheck();
  const key=(ax+512)*1024+(az+512);let c=cityMemo.get(key);if(c!==undefined)return c;
  if(hsh(ax,az,seed+901)>.5)c=null;
  else c={cx:Math.round((ax*CITY_SPACING+(hsh(ax,az,seed+907)-.5)*160)/2)*2,   // centre sur une case paire : les rues et les tuiles 2x2 restent alignées
    cz:Math.round((az*CITY_SPACING+(hsh(ax,az,seed+911)-.5)*160)/2)*2,radius:800+hsh(ax,az,seed+919)*250,gx:ax,gz:az};
  cityMemo.set(key,c);return c;
}
const cityNearMemo=new Map();let cityNearSeed=null;   // villes possibles autour d'une maille (≤ 9, la plupart du temps 0) : appelé pour CHAQUE case du relief
function cityInfo(wx,wz){
  const gx=Math.round(wx/CITY_SPACING),gz=Math.round(wz/CITY_SPACING);
  if(cityNearSeed!==seed){cityNearSeed=seed;cityNearMemo.clear();}
  const mk=(gx+512)*1024+(gz+512);let list=cityNearMemo.get(mk);
  if(!list){list=[];for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){const c=cityLattice(gx+dx,gz+dz);if(c)list.push(c);}cityNearMemo.set(mk,list);}
  if(!list.length)return null;
  let best=null,bestD=Infinity;
  for(let i=0;i<list.length;i++){
    const c=list[i],dist=Math.hypot(wx-c.cx,wz-c.cz);
    if(dist<c.radius&&dist<bestD){best=c;bestD=dist;}
  }
  return best;
}
function cityCentersForChunk(cx,cz){
  const minX=cx*CS-HALF,minZ=cz*CS-HALF,maxX=minX+CS,maxZ=minZ+CS;
  const mx=(minX+maxX)/2,mz=(minZ+maxZ)/2,out=[];
  const ax0=Math.floor(mx/CITY_SPACING)-1,az0=Math.floor(mz/CITY_SPACING)-1;
  for(let az=az0;az<=az0+2;az++)for(let ax=ax0;ax<=ax0+2;ax++){
    const c=cityLattice(ax,az);if(!c)continue;
    const qx=Math.max(minX,Math.min(maxX,c.cx)),qz=Math.max(minZ,Math.min(maxZ,c.cz));
    if(Math.hypot(qx-c.cx,qz-c.cz)<=c.radius)out.push(c);
  }
  return out;
}
function chunkCities(cx,cz){   // villes qui touchent ce chunk (mémorisé)
  cityMemoCheck();
  const key=(cx+32768)*65536+(cz+32768);let l=cityChunkMemo.get(key);
  if(!l){l=cityCentersForChunk(cx,cz);cityChunkMemo.set(key,l);if(cityChunkMemo.size>6000){let n=1500;for(const k of cityChunkMemo.keys()){cityChunkMemo.delete(k);if(--n<=0)break;}}}
  return l;
}
// ---- grille des rues ----
// u, v : cases relatives au centre de la ville. Une rue occupe 24 cases : trottoir 4 + chaussée 16 (2 voies) + trottoir 4.
const cityDash=t=>(((t%8)+8)%8)<4;
// Déformation douce du plan : faible amplitude pour garder les rues raccordées entre chunks et
// laisser les lots constructibles de part et d'autre. Les fonctions sont continues et liées à la graine.
function cityWarp(c,u,v){
  // Grille exacte : les bâtiments sont collés au bord du trottoir. (L'ancienne déformation sinusoïdale n'était plus appliquée mais
  // était quand même calculée — 2 hachages + 4 sinus + un tableau — pour CHAQUE case de ville du relief.) Gardée pour les appelants externes.
  const a=u+cityOff(v);return [a,v+cityOff(u)];
}
// Rues sinueuses : décalage entier, doux et continu.
const OFFR=4096,OFFT=new Int16Array(OFFR*2);
for(let i=0;i<OFFR*2;i++)OFFT[i]=Math.round(26*Math.sin((i-OFFR)/180)+8*Math.sin((i-OFFR)/67));
// Table pour les entiers (cas courant) : plus de sinus à chaque case de rue.
function cityOff(t){const i=t+OFFR;return i>=0&&i<OFFR*2&&i===(i|0)?OFFT[i]:Math.round(26*Math.sin(t/180)+8*Math.sin(t/67));}
function cityUnwarp(u,v){const a=u-cityOff(v);return [a,v-cityOff(a)];}
function roadClass(u,v){   // 0 = îlot · 1 bitume · 2 bordure de trottoir · 3 double ligne jaune · 4 passage piéton · 5 trottoir intérieur
  const h=CITY_PITCH/2;[u,v]=cityUnwarp(u,v);
  const a=((u+h)%CITY_PITCH+CITY_PITCH)%CITY_PITCH-h,b=((v+h)%CITY_PITCH+CITY_PITCH)%CITY_PITCH-h;
  const inA=a>=-CITY_HW&&a<CITY_HW,inB=b>=-CITY_HW&&b<CITY_HW;
  if(!inA&&!inB)return 0;
  const asA=inA&&a>=-CITY_CH&&a<CITY_CH,asB=inB&&b>=-CITY_CH&&b<CITY_CH;
  if(asA||asB){
    // Marquage : plus de tirets blancs entre les voies. Double ligne jaune CONTINUE au centre de la chaussée (deux traits d'une case,
    // une case de bitume entre les deux), interrompue seulement par le passage piéton et le carrefour.
    if(asA&&!inB){
      if((b>=CITY_HW&&b<CITY_WALK)||(b>=-CITY_WALK&&b<-CITY_HW))return(a&1)===0?4:1;   // passage piéton : bandes une case sur deux
      if(a===-1||a===1)return 3;
    }
    if(asB&&!inA){
      if((a>=CITY_HW&&a<CITY_WALK)||(a>=-CITY_WALK&&a<-CITY_HW))return(b&1)===0?4:1;
      if(b===-1||b===1)return 3;
    }
    return 1;
  }
  // Trottoir : 2 cases de bordure (classe 2, gris clair) le long de la chaussée, le reste (classe 5) a la couleur de la route.
  // Dans les angles, la distance à la chaussée est la plus petite des deux distances.
  const da=inA?(a<0?-CITY_CH-1-a:a-CITY_CH):1e9,db=inB?(b<0?-CITY_CH-1-b:b-CITY_CH):1e9;
  return Math.min(da,db)<CITY_CURB?2:5;
}
// Classe de route SANS tenir compte du niveau (sert au champ de hauteur lui-même : c'est lui qui décide quelles cases sont des trottoirs).
function cityRoadClassRaw(ix,iz){
  const list=chunkCities(ix>>5,iz>>5);if(!list.length)return 0;
  const wx=ix-HALF+.5,wz=iz-HALF+.5;let c=null,bd=Infinity;
  for(let i=0;i<list.length;i++){const k=list[i],d=Math.hypot(wx-k.cx,wz-k.cz);if(d<k.radius&&d<bd){bd=d;c=k;}}
  if(!c||bd>c.radius*.94)return 0;
  return roadClass(ix-(c.cx+HALF),iz-(c.cz+HALF));
}
function cityRoadKind(ix,iz,L){   // classe de route de la case (ix,iz) de niveau L, 0 si ce n'est pas une rue
  if(L!==CITY_LEVEL&&L!==CITY_WALK_LEVEL)return 0;               // rejet immédiat : seule la plateforme de ville est pavée
  const k=cityRoadClassRaw(ix,iz);
  if(!k)return 0;
  return (k===2||k===5)===(L===CITY_WALK_LEVEL)?k:0;              // trottoir (2 et 5) ⇔ niveau 9 ; chaussée et marquage ⇔ niveau 8
}
// Détail d'une case de trottoir : dist = distance (en cases) à la chaussée, along = coordonnée le long de la rue, axis = 'x' (rue le long de x) ou 'z'.
// null si la case n'est pas un trottoir. Utilisé par world-assets.js pour aligner lampadaires et poubelles sur la bordure.
function citySidewalkInfo(ix,iz){
  if(cityRoadClassRaw(ix,iz)<2)return null;
  const list=chunkCities(ix>>5,iz>>5);if(!list.length)return null;
  const wx=ix-HALF+.5,wz=iz-HALF+.5;let c=null,bd=Infinity;
  for(let i=0;i<list.length;i++){const k=list[i],d=Math.hypot(wx-k.cx,wz-k.cz);if(d<k.radius&&d<bd){bd=d;c=k;}}
  if(!c)return null;
  let u=ix-(c.cx+HALF),v=iz-(c.cz+HALF);const h=CITY_PITCH/2;[u,v]=cityUnwarp(u,v);
  const a=((u+h)%CITY_PITCH+CITY_PITCH)%CITY_PITCH-h,b=((v+h)%CITY_PITCH+CITY_PITCH)%CITY_PITCH-h;
  const inA=a>=-CITY_HW&&a<CITY_HW,inB=b>=-CITY_HW&&b<CITY_HW;
  if(!inA&&!inB)return null;
  const da=inA?(a<0?-CITY_CH-1-a:a-CITY_CH):1e9,db=inB?(b<0?-CITY_CH-1-b:b-CITY_CH):1e9;
  if(inA&&inB)return{dist:Math.min(da,db),along:0,axis:'corner',u,v};
  return inA?{dist:da,along:v,axis:'z',side:a<0?-1:1,u,v}:{dist:db,along:u,axis:'x',side:b<0?-1:1,u,v};   // inA : rue qui longe z (x = travers) ; side : -1 si la chaussée est du côté + de la case
}
function cityRoadAt(wx,wz){const ix=Math.floor(wx+HALF),iz=Math.floor(wz+HALF);return cityRoadKind(ix,iz,cellL(ix,iz))>0;}

// ---- lots : disposition déterministe des bâtiments d'un îlot (28 x 28 cases) ----
function groundIsCityLevel(x0,z0,w,d){
  for(let z=z0;z<z0+d;z++)for(let x=x0;x<x0+w;x++)if(cellL(x,z)!==CITY_LEVEL)return false;
  // Les lots sont déjà décalés à l'intérieur de l'îlot : 9 points suffisent à écarter un recouvrement de rue.
  for(const [a,b] of [[0,0],[w-1,0],[0,d-1],[w-1,d-1],[w>>1,0],[w>>1,d-1],[0,d>>1],[w-1,d>>1],[w>>1,d>>1]])if(cityRoadClassRaw(x0+a,z0+b))return false;
  return true;
}
function genLots(c,bi,bj){
  // Îlot de CITY_BLOCK x CITY_BLOCK cases (104). Intérieurs : maisons 36-48, immeubles 36-60 ; toutes les dimensions sont paires.
  const out=[],B=CITY_BLOCK,S=CITY_STOREY,t=Math.hypot((bi+.5)*CITY_PITCH,(bj+.5)*CITY_PITCH)/c.radius;
  if(t>.9)return out;
  const R=k=>hsh(bi*73856093^(c.gx*19349663),bj*83492791^(c.gz*2654435),seed+1100+k);
  const ox=c.cx+HALF+bi*CITY_PITCH+CITY_HW,oz=c.cz+HALF+bj*CITY_PITCH+CITY_HW,p=R(1);   // ox, oz : coin de l'îlot, en indice de case
  const core=t<.38,mid=t<.7;
  const pattern=core?(p<.32?'single':p<.56?'pair':p<.78?'quad':p<.9?'courtyard':'park'):mid?(p<.10?'single':p<.30?'pair':p<.60?'quad':p<.82?'houses':p<.93?'row':'park'):(p<.48?'houses':p<.68?'row':p<.82?'courtyard':p<.91?'pair':'park');
  const pick=(list,r)=>list[Math.floor(r*list.length)%list.length];
  const ev=v=>2*Math.floor(v/2),rr=(lo,span,r)=>ev(lo+r*span);   // entier pair dans [lo, lo+span)
  // add(x, z, largeur, profondeur, étages, k, maison?)
  const add=(x0,z0,w,d,floors,k,house)=>{   // (x0, z0) relatifs à l'îlot : 0 ou B-w = façade collée au trottoir
    const courses=Math.max(1,floors)*(house?HOUSE_STOREY:S),kind=house?2:1;
    const wall=kind===2?pick(CITY_HOUSE_WALLS,R(40+k)):courses>=18?pick(CITY_TOWER_WALLS,R(40+k)):pick(CITY_OFFICE_WALLS,R(40+k));
    const doorSouth=z0+d/2>B/2,inset=(p,s)=>p===0?5:p===B-s?p-5:p;
    x0=inset(x0,w);z0=inset(z0,d);
    const gu=bi*CITY_PITCH+CITY_HW+x0+w/2,gv=bj*CITY_PITCH+CITY_HW+z0+d/2;
    const lot={x0:ox+x0+cityOff(gv+cityOff(gu)),z0:oz+z0+cityOff(gu),w,d,courses,kind,wall,roof:pick(CITY_ROOFS,R(60+k)),k:R(80+k),doorSouth};
    // Commerces au rez-de-chaussée : fréquents au centre, plus rares en périphérie.
    if(!house&&R(120+k)<(core?.85:mid?.6:.3))lot.shop=Math.floor(R(140+k)*CITY_AWNINGS.length)%CITY_AWNINGS.length;   // porte côté rue la plus proche
    const mxw=lot.x0+w/2-HALF,mzw=lot.z0+d/2-HALF,ci=cityInfo(mxw,mzw);
    if(!ci||ci.gx!==c.gx||ci.gz!==c.gz||Math.hypot(mxw-c.cx,mzw-c.cz)>c.radius*.9)return;   // appartient à une autre ville, ou trop près de la lisière
    if(!groundIsCityLevel(lot.x0,lot.z0,w,d))return;                                          // sol non aplani (eau, rivière, relief) : pas de bâtiment
    out.push(lot);
  };
  if(R(90)<.08){out.pattern='park';return out;}   // squares de quartier
  if(pattern==='single'){
    const w=rr(44,18,R(2)),d=rr(44,18,R(3));
    add(R(70)<.5?0:B-w,R(71)<.5?0:B-d,w,d,core?4+Math.floor(R(4)*5):2+Math.floor(R(4)*3),0,false);
  }else if(pattern==='pair'){
    const alongX=R(5)<.5,wA=rr(38,12,R(6));let wB=rr(38,12,R(7));wB=Math.min(wB,ev(B-12-wA));
    const dA=rr(40,20,R(8)),dB=rr(40,20,R(9));
    const fMax=core?5:3,fMin=core?3:1,hA=fMin+Math.floor(R(10)*fMax),hB=fMin+Math.floor(R(11)*fMax);
    if(alongX){add(0,0,wA,dA,hA,1,false);add(B-wB,B-dB,wB,dB,hB,2,false);}
    else{add(0,0,dA,wA,hA,1,false);add(B-dB,B-wB,dB,wB,hB,2,false);}
  }else if(pattern==='quad'||pattern==='houses'){
    // 2 x 2 bâtiments de 38-44 cases (intérieur 36-42) dans des cellules de 52, chacun avec son jardin
    const houses=pattern==='houses',cell=B/2;
    for(let i=0;i<4;i++){
      if(R(12+i)<(houses?.22:.12))continue;
      const sx=(i&1)*cell,sz=(i>>1)*cell;
      const w=rr(38,7,R(16+i)),d=rr(38,7,R(20+i));
      const floors=houses?1+(R(24+i)<.38?1:0)+(R(95+i)<.08?1:0):core?3+Math.floor(R(24+i)*5):mid?2+Math.floor(R(24+i)*4):1+Math.floor(R(24+i)*2);
      add((i&1)?B-w:0,(i>>1)?B-d:0,w,d,floors,3+i,houses);   // chaque bâtiment est collé à l'angle extérieur de son îlot
    }
  }else if(pattern==='row'){
    // Deux grandes maisons voisines (intérieur 44-48) presque mitoyennes
    const w1=rr(46,6,R(34));let w2=rr(46,6,R(35));w2=Math.min(w2,ev(B-12-w1));
    const d1=rr(38,10,R(36)),d2=rr(38,10,R(37));
    add(0,0,w1,d1,1+(R(46)<.3?1:0),40,true);
    add(B-w2,B-d2,w2,d2,1+(R(47)<.3?1:0),41,true);
  }else if(pattern==='courtyard'){
    // Ensemble autour d'une cour : deux ailes parallèles, chacune coupée en deux immeubles de 36 x 48 (chacun a sa porte, sa cage d'escalier et ses logements ;
    // l'ancienne aile unique de 32 x 104 n'avait qu'une porte et un intérieur trop étroit pour une cage + 2 logements)
    const f=core?3+Math.floor(R(31)*4):2+Math.floor(R(31)*2),wing=36,dep=46,g2=()=>Math.max(1,f+Math.floor(R(32)*3)-1);
    add(0,0,wing,dep,f,31,false);add(0,B-dep,wing,dep,g2(),34,false);add(B-wing,0,wing,dep,g2(),32,false);add(B-wing,B-dep,wing,dep,f,35,false);
  }
  out.pattern=pattern;   // lu par props.js : un îlot « park » devient un parc
  return out;
}
function cityLots(c,bi,bj){
  cityMemoCheck();
  const key=c.gx+','+c.gz+','+bi+','+bj;let v=cityLotMemo.get(key);
  if(!v){v=genLots(c,bi,bj);cityLotMemo.set(key,v);if(cityLotMemo.size>5000){let n=1200;for(const k of cityLotMemo.keys()){cityLotMemo.delete(k);if(--n<=0)break;}}}
  return v;
}

const CITY_FLOORS=[palHex('Dark Tan',0x958A73),palHex('Reddish Brown',0x582A12),palHex('Tan',0xE4CD9E),palHex('Light Bluish Gray',0xA0A5A9)];
function cityLens(ori){   // longueurs de briques 1xN réellement chargées (grandes d'abord)
  return [8,6,4,3,2,1].filter(n=>ori?hasBrickGeo(1,n,H):hasBrickGeo(n,1,H));
}
function cityFill(a,b,shift,lens,out,color){   // remplit [a,b) de briques, joints décalés d'une rangée sur l'autre, jamais de reste isolé de 1
  let pos=a;
  if(shift&&b-a>=5&&lens.includes(2)){out.push([pos,2,color]);pos+=2;}
  while(pos<b){
    const rem=b-pos;
    const n=lens.find(l=>l<=rem&&(rem-l!==1))??lens.find(l=>l<=rem)??1;
    out.push([pos,n,color]);pos+=n;
  }
}
function cityRow(L,c,opts,lensArr,wallC){   // une rangée d'un mur de longueur L → [[offset,len,couleur,type],…] type: 'wall' | 'window'
  const out=[],shift=c&1,{door,windows}=opts;
  const fill=(a,b,col)=>cityFill(a,b,shift,lensArr,out,col);
  if(door){const m=L>>1,hw=door;fill(0,m-hw,wallC);fill(m+hw,L,wallC);return out;}
  const gw=lensArr.includes(4)?4:2,pier=4,edge=3;
  if(windows&&L>=2*edge+gw){
    // fenêtres de 4 tenons séparées par des trumeaux de 4, centrées sur le mur
    const n=Math.max(1,Math.floor((L-2*edge+pier)/(gw+pier))),total=n*gw+(n-1)*pier;let cur=0,k=Math.floor((L-total)/2);
    for(let i=0;i<n;i++){fill(cur,k,wallC);out.push([k,gw,wallC,'window']);cur=k+gw;k=cur+pier;}
    fill(cur,L,wallC);return out;
  }
  fill(0,L,wallC);return out;
}
function cityAddBrick(w,d,h,x,y,z,color,tier,shape,noCameraCollision){addBrick(w,d,h,x,y,z,color,null,shape||false,tier>0,noCameraCollision);}
// Dalle de plaques w x d (w et d pairs) : grandes plaques 4xN quand c'est possible, 2xN sinon. sink(w,d,x,z,color) reçoit chaque plaque.
function cityPlatesInto(x0,z0,w,d,y,color,put){
  for(let r=0;r<d;){
    const rd=d-r>=4?4:2;let pos=0;
    while(pos<w){
      const rem=w-pos;
      if(rd===4){
        const n=[8,6,4].find(l=>l<=rem&&hasBrickGeo(l,4,P))||0;
        if(n){put(n,4,P,x0+pos+n/2,y,z0+r+2,color);pos+=n;continue;}
        put(2,2,P,x0+pos+1,y,z0+r+1,color);put(2,2,P,x0+pos+1,y,z0+r+3,color);pos+=2;continue;
      }
      const n=[10,8,6,4,2].find(l=>l<=rem&&hasBrickGeo(l,2,P))||2;
      put(n,2,P,x0+pos+n/2,y,z0+r+1,color);pos+=n;
    }
    r+=rd;
  }
}
// Liste de toutes les pièces d'un bâtiment (parois, ouvertures, toit) : put(w,d,h,cx,y,cz,color). Sert aux villes et aux maisons de départ.
function collectBuilding(x0,z0,w,d,base,courses,wallC,roof,kind,k,put,doorSouthArg,bare=false){   // bare : coque vide (sol seul, ni cloisons ni meubles)
  if(kind===2)return collectHouse(x0,z0,w,d,base,courses,wallC,roof,k,put,doorSouthArg,bare);   // maisons : murs texturés, bordures, fenêtres cadrées, porte, toit à pignons
  const shopX=window.BrickShops&&BrickShops.get(x0+','+z0);
  // Magasin : au rez-de-chaussée on ne garde que l'escalier.
  const shopPut=(...a)=>{const ground=a[4]>base+.1&&a[4]<base+(CITY_STOREY-1)*H,dz=doorSouth?z0+d-a[5]:a[5]-z0,dx=doorSouth?a[3]-x0:x0+w-a[3];if(!ground||(dx<7&&dz<21))put(...a);};
  const S=CITY_STOREY,lensX=cityLens(false),lensZ=cityLens(true),doorH=Math.min(6,courses-1),doorSouth=doorSouthArg===undefined?k<.5:doorSouthArg;
  const doorHalf=w>=30?3:2,winRows=kind===2?[2,3]:[2,3,4];   // immeuble : 3 rangées par étage, exactement la hauteur du cadre 60594
  // Clés pour briques texturées selon l'orientation du mur extérieur
  const masonKey={N:'MASON:-z',S:'MASON:+z',W:'MASON:+x',E:'MASON:-x'};
  const embossedKey={N:'EMBOSSED:-z',S:'EMBOSSED:+z',W:'EMBOSSED:+x',E:'EMBOSSED:-x'};
  // Bruit 2D pour zones texturées organiques (non alignées sur les rangées)
  const texSeedN=seed+1000, texSeedS=seed+2000, texSeedW=seed+3000, texSeedE=seed+4000;
  const texScale=0.18; // fréquence du bruit
  const texThresh=0.58; // seuil de densité (~30% texturé)
  // Fenêtres par mur (pour éviter les patches dessus)
  const spanOf=(L,lens)=>{const o=[];cityRow(L,0,{door:0,windows:true},lens,0).forEach(p=>{if(p[3]==='window')o.push([p[0],p[0]+p[1]]);});return o;};
  const winX=spanOf(w,lensX).map(s=>[Math.max(0,s[0]-1),Math.min(w-2,s[1]-1)]);
  const winZ=spanOf(d-2,lensZ);
  const winSet=(arr,x)=>arr.some(([a,b])=>x>=a&&x<b);
  // Bruit 2D simple basé sur hsh
  const noise2D=(sx,sy,ts)=>hsh(Math.floor(sx*texScale)*997, Math.floor(sy*texScale)*1009, ts);
  // Vérifie si une brique [x, x+len) à l'étage c doit être texturée
  const brickTextured=(dir,x,len,c)=>{
    if(dir==='N'||dir==='S'){
      if(winSet(winX,x))return false;
      const cx=x+len/2;
      return (noise2D(cx, c, texSeedN)+noise2D(cx-0.5, c, texSeedN)+noise2D(cx+0.5, c, texSeedN))/3 > texThresh;
    }else{
      if(winSet(winZ,x))return false;
      const cx=x+len/2;
      return (noise2D(cx, c, texSeedW)+noise2D(cx-0.5, c, texSeedW)+noise2D(cx+0.5, c, texSeedW))/3 > texThresh;
    }
  };
  // Fenêtre 1x4x3 (60594) - pièces standards, clés selon orientation
  const winKey={N:'4x1x'+(3*H),S:'4x1x'+(3*H),W:'1x4x'+(3*H),E:'1x4x'+(3*H)};
  const WIN_W=4, WIN_H=3*H;
  // sol intérieur (plaques d'une plaque d'épaisseur, couleur selon le bâtiment) + seuil devant la porte pour franchir la marche sans sauter
  const floorC=CITY_FLOORS[Math.floor(k*CITY_FLOORS.length)%CITY_FLOORS.length];
  if(bare)cityPlatesInto(x0+1,z0+1,w-2,d-2,base,floorC,put);   // sinon le sol est posé par houseInterior() (ou par le repli ci-dessous)
  // Plus de plaque de seuil au pas de la porte : comme pour les maisons, on pose la pièce d'encadrement de porte (LDraw 60596, 1 x 4 x 6).
  // Elle remplit exactement l'ouverture de 4 tenons ; les grandes portes (6 tenons) et les bâtiments trop bas restent sans cadre, sans plaque.
  {const frameKey='FRAME:60596:'+(doorSouth?'S':'N');
   if(doorHalf===2&&doorH===6&&shapeOk(frameKey)){
     let doorC=CITY_ACCENTS[Math.floor(hsh(x0|0,z0|0,seed+5302)*CITY_ACCENTS.length)%CITY_ACCENTS.length];if(doorC===wallC)doorC=CITY_ACCENTS[1];
     put(4,1,6*H,x0+(w>>1),base,doorSouth?z0+d-.5:z0+.5,doorC,frameKey);
   }}
  for(let c=0;c<courses;c++){
    const y=base+c*H,windows=winRows.includes(c%S)&&c-c%S+winRows[2]<courses-1,doorRow=c<doorH;
    // murs nord / sud : toute la largeur ; murs ouest / est : entre les deux, pour que les angles s'imbriquent
    [[0,z0+.5,false],[1,z0+d-.5,doorRow&&doorSouth]].forEach(([i,cz,isDoor])=>{
      const dr=i===1?isDoor:(doorRow&&!doorSouth);
      const dir=i===0?'N':'S';
      cityRow(w,c,{door:dr?doorHalf:0,windows},lensX,wallC).forEach(p=>{
        const wx=p[0];
        if(p[3]==='window'){
          const wk=winKey[dir];
          if(c%S===winRows[0]&&wk&&shapeOk(wk))put(WIN_W,1,WIN_H,x0+wx+WIN_W/2,y,cz,wallC,wk);   // un cadre par ouverture et par étage, posé à sa première rangée
          return;
        }
        const inTex=brickTextured(dir,p[0],p[1],c);
        let shape=null;
        if(inTex){
          if(p[1]===4&&shapeOk(embossedKey[dir])) shape=embossedKey[dir];
          else if(p[1]===2&&shapeOk(masonKey[dir])) shape=masonKey[dir];
        }
        put(p[1],1,H,x0+p[0]+p[1]/2,y,cz,p[2],shape);
      });
    });
    [x0+.5,x0+w-.5].forEach((cx,ix)=>{
      const dir=ix===0?'W':'E';
      cityRow(d-2,c,{door:0,windows},lensZ,wallC).forEach(p=>{
        const wz=p[0];
        if(p[3]==='window'){
          const wk=winKey[dir];
          if(c%S===winRows[0]&&wk&&shapeOk(wk))put(1,WIN_W,WIN_H,cx,y,z0+1+wz+WIN_W/2,wallC,wk);   // un cadre par ouverture et par étage, posé à sa première rangée
          return;
        }
        const inTex=brickTextured(dir,p[0],p[1],c);
        let shape=null;
        if(inTex){
          if(p[1]===4&&shapeOk(embossedKey[dir])) shape=embossedKey[dir];
          else if(p[1]===2&&shapeOk(masonKey[dir])) shape=masonKey[dir];
        }
        put(1,p[1],H,cx,y,z0+1+p[0]+p[1]/2,p[2],shape);
      });
    });
  }
  // ---- intérieur : cage d'escalier commune + 2 logements par palier à chaque étage (houseInterior, mode apt : voir « IMMEUBLES » ci-dessus) ----
  let furnished=bare;
  if(!bare){
    try{
      const spanOf=(L,lens)=>{const o=[];cityRow(L,0,{door:0,windows:true},lens,0).forEach(p=>{if(p[3]==='window')o.push([p[0],p[0]+p[1]]);});return o;};
      const ns=spanOf(w,lensX).map(s=>[Math.max(0,s[0]-1),Math.min(w-2,s[1]-1)]),we=spanOf(d-2,lensZ);
      const trim=colorLuma(wallC)>.5?colorShade(wallC,.66):colorMix(wallC,0xE8E4DA,.55);
      let accent=CITY_ACCENTS[Math.floor(hsh(x0|0,z0|0,seed+5301)*CITY_ACCENTS.length)%CITY_ACCENTS.length];if(accent===wallC)accent=CITY_ACCENTS[0];
      houseInterior({x0,z0,w,d,base,floors:Math.max(1,Math.round(courses/S)),S,doorSouth,wallC,st:{trim,accent},floorC,doorHalf,apt:true,
        glass:{front:ns,back:ns,side:we},frontUp:[],backW:[],sideW:[]},put);
      furnished=true;
    }catch(e){console.error('[Intérieur d\'appartement] génération impossible :',e);}
  }
  if(!furnished&&window.BrickProps&&BrickProps.buildInterior){   // repli : ancien générateur (props.js), puis sol seul
    cityPlatesInto(x0+1,z0+1,w-2,d-2,base,floorC,put);
    try{
      const spanOf=(L,lens)=>{const o=[];cityRow(L,0,{door:0,windows:true},lens,0).forEach(p=>{if(p[3]==='window')o.push([p[0],p[0]+p[1]]);});return o;};
      const ns=spanOf(w,lensX).map(s=>[Math.max(0,s[0]-1),Math.min(w-2,s[1]-1)]),we=spanOf(d-2,lensZ),m=w>>1;
      BrickProps.buildInterior({kind,floors:Math.round(courses/S),S,baseY:base,ox:x0+1,oz:z0+1,iw:w-2,id:d-2,doorSouth,doorHalf:doorHalf,
        doorX0:m-1-doorHalf,doorX1:m-1+doorHalf,seed:Math.floor(hsh(x0,z0,seed+777)*4294967295)>>>0,floorC,winLow:winRows[0]*3,
        spans:{N:ns,S:ns,W:we,E:we},env:cityPropsEnv()},shopX===undefined?put:shopPut);
      if(shopX!==undefined)shopFittings(x0,z0,w,d,base,doorSouth,shopX,put);
    }catch(e){console.error('[Intérieur] génération impossible :',e);}
  }else if(!furnished)cityPlatesInto(x0+1,z0+1,w-2,d-2,base,floorC,put);
  const yr=base+courses*H;
  if(kind===2){   // maison : plafond plein puis toit en gradins (4 marches de 3 tenons)
    let y=yr;for(let s=0;s<5;s++){const ins=3*s,ww=w-2*ins,dd=d-2*ins;if(ww<6||dd<6)break;cityPlatesInto(x0+ins,z0+ins,ww,dd,y,roof,put);y+=P;}
  }else{          // immeuble / tour : dalle épaisse, local technique, antenne
    cityPlatesInto(x0,z0,w,d,yr,roof,put);cityPlatesInto(x0,z0,w,d,yr+P,roof,put);
    const a=2*Math.floor(w/8),b=2*Math.floor(d/8);
    if(w-2*a>=2&&d-2*b>=2){for(let q=0;q<2;q++)cityPlatesInto(x0+a,z0+b,w-2*a,d-2*b,yr+2*P+q*P,CITY_ROOFS[0],put);}
    if(courses>=30&&k>.4&&hasBrickGeo(2,2,H)){const mx=x0+w/2,mz=z0+d/2,top=yr+4*P;for(let q=0;q<10;q++)put(2,2,H,mx,top+q*H,mz,CITY_ROOFS[0]);}
  }
}
// ==========================================================================
// MAISONS (kind 2) : murs texturés, bordures plus foncées, fenêtres cadrées, vraie porte, toit à pignons qui déborde.
//
//  · Murs : briques lisses + briques 1x2 à relief de maçonnerie (98283) selon le style de la maison (aucune / éparses / rez-de-chaussée /
//    une rangée sur deux / partout). Soubassement, bandeau entre étages et corniche dans une teinte plus foncée que le mur ; angles en
//    pilastres ou en chaînage alterné.
//  · Fenêtres : modules de 6 (montants 1 + verre 4 + montants 1) avec appui et linteau, régulièrement espacés et centrés sur chaque mur,
//    alignés d'un étage à l'autre ; au-dessus de la porte, une fenêtre centrée aux étages.
//  · Porte : ouverture de 4 x 5 encadrée (montants + linteau), vantail ouvert plaqué contre la façade, seuil.
//  · Toit : deux pans en pentes 2xN (une rangée = 1 brique de haut pour 2 tenons de large), débord de 1 tenon sur les 4 côtés, pignons en
//    briques (avec œil-de-bœuf), faîtage en tuiles, cheminée sur la crête. Sans pentes chargées : repli en plaques étagées.
// Chaque pièce passe par put(w,d,h,x,y,z,couleur,forme) ; « forme » = clé de geoCache d'une pièce orientée (voir world-parts.js).
// ==========================================================================
const CITY_ACCENTS=[palHex('Dark Green',0x184632),palHex('Dark Red',0x720E0F),palHex('Reddish Brown',0x582A12),palHex('Dark Bluish Gray',0x6D6E5C),palHex('Black',0x1B2A34),palHex('Sand Blue',0x6074A1)];   // volets / porte (pas de Dark Blue : c'est la « couleur » réservée des vitres)
const CITY_CHIMNEYS=[palHex('Dark Red',0x720E0F),palHex('Dark Bluish Gray',0x6D6E5C),palHex('Dark Tan',0x958A73)];
const ROOF_FILES={1:'3040b',2:'3039',3:'3038',4:'3037'};   // largeur latérale → pente 2 x N
const shapeOk=key=>!!geoCache[key];
const colorLuma=hex=>(.299*((hex>>16)&255)+.587*((hex>>8)&255)+.114*(hex&255))/255;
function colorShade(hex,f){   // teinte multipliée (f<1 : plus foncée) ; jamais une couleur réservée (vitre / lampe)
  const c=(Math.min(255,Math.round(((hex>>16)&255)*f))<<16)|(Math.min(255,Math.round(((hex>>8)&255)*f))<<8)|Math.min(255,Math.round((hex&255)*f));
  return c===GLASS_ID||c===LAMP_ID?c^0x010101:c;
}
function colorMix(a,b,t){   // mélange a → b (t = part de b)
  const ch=sh=>Math.round(((a>>sh)&255)*(1-t)+((b>>sh)&255)*t);
  const c=(ch(16)<<16)|(ch(8)<<8)|ch(0);return c===GLASS_ID||c===LAMP_ID?c^0x010101:c;
}
function houseStyle(x0,z0,wallC,roofC){   // tout le style d'une maison est déterministe (position + graine)
  const r=n=>hsh((x0|0)+n*131,(z0|0)-n*71,seed+5300+n*13),pickA=n=>CITY_ACCENTS[Math.floor(r(n)*CITY_ACCENTS.length)%CITY_ACCENTS.length];
  const trim=colorLuma(wallC)>.5?colorShade(wallC,.66):colorMix(wallC,0xE8E4DA,.55);   // bordures : plus foncées que le mur (plus claires si le mur est déjà sombre)
  let accent=pickA(1),doorC=pickA(2);if(accent===wallC)accent=CITY_ACCENTS[0];if(doorC===wallC)doorC=CITY_ACCENTS[1];
  const pm=r(3),pl=r(4);
  return{trim,accent,doorC,
    mason:pm<.2?'none':pm<.45?'scatter':pm<.6?'ground':pm<.7?'bands':'full',
    pilaster:pl<.2?null:pl<.6?'solid':'quoin',
    shutters:r(5)<.6,
    roofB:colorShade(roofC,.84),cap:colorShade(roofC,.68),
    chimney:r(6)<.55,chimneyC:CITY_CHIMNEYS[Math.floor(r(7)*CITY_CHIMNEYS.length)%CITY_CHIMNEYS.length],chimneyAt:r(8)<.5?.3:.7,chimneyH:3+Math.floor(r(9)*2),
    leaf:r(10)<.5?-1:1,gableWin:r(11)<.8,sideGap:r(12)<.5?8:10};
}
function cityRoofPlan(x0,z0,w,d){   // faîtage le long du grand côté ; J rangées de pentes de chaque côté (2 tenons de recul par rangée)
  const alongX=w>d+2?true:d>w+2?false:hsh(x0|0,z0|0,seed+5290)<.5;
  const span=alongX?d:w,len=alongX?w:d;
  return{alongX,span,len,J:Math.floor((span+2)/4)};
}
// Début du verre (largeur 4) de chaque fenêtre d'un mur de longueur L. Modules de 6, espacés de `gap`, centrés ; avec porte : zones de part et
// d'autre de la porte, symétriques (la porte occupe [m-3, m+3) et son vantail ouvert 4 tenons de plus).
function houseWindows(L,door,gap){
  const out=[],MW=6,edge=2;
  const place=(a,b)=>{
    const len=b-a,n=Math.floor((len-2*edge+gap)/(MW+gap));if(n<1)return;
    const total=n*MW+(n-1)*gap,start=a+Math.floor((len-total)/2);
    for(let i=0;i<n;i++)out.push(start+i*(MW+gap)+1);
  };
  if(door){   // zone gauche, puis son image miroir par rapport au centre de la porte : symétrie exacte
    const m=L>>1;place(0,m-7);
    for(const g of out.slice())out.push(2*m-g-4);
    out.sort((a,b)=>a-b);
  }else place(0,L);
  return out;
}
// Une rangée de mur de longueur L → [[décalage, longueur, couleur, forme|null], …].
// c : numéro de rangée (joints décalés) · rr : rôle vertical d'une rangée de fenêtre (1 appui · 2-3 ouverture · 4 linteau) · base : rangée tout en bordure
function houseRow(L,c,rr,base,o,out,lim){
  const cells=new Array(L).fill(base?o.trim:o.wallC),set=(a,b,v)=>{for(let i=Math.max(0,a);i<Math.min(L,b);i++)cells[i]=v;};   // valeurs : couleur · GLASS_ID · -1 (vide)
  if(lim){set(0,lim[0],-1);set(lim[1],L,-1);}
  if(o.corners&&!base&&o.st.pilaster){const t=o.st.pilaster==='quoin'&&c%2===0?2:1;set(0,t,o.trim);set(L-t,L,o.trim);}
  for(const g of o.wins){
    if(rr===1||rr===4)set(g-1,g+5,o.trim);                                  // appui / linteau
    else if(rr===2||rr===3){set(g-1,g,o.jamb);set(g,g+4,o.frames?-1:GLASS_ID);set(g+4,g+5,o.jamb);}   // o.frames : ouverture laissée au cadre 60594
  }
  if(o.door){
    const m=L>>1;
    if(c<o.doorH){set(m-3,m-2,o.trim);set(m+2,m+3,o.trim);set(m-2,m+2,-1);}   // montants + passage libre
    else if(c===o.doorH)set(m-3,m+3,o.trim);                                    // linteau
  }
  const pm=o.pm(c);
  for(let i=0;i<L;){
    const v=cells[i];let j=i+1;while(j<L&&cells[j]===v)j++;
    if(v===GLASS_ID)out.push([i,j-i,GLASS_ID,null]);
    else if(v!==-1)houseFill(i,j,v,v===o.wallC?pm:(v===o.trim&&c===0?o.plinthPm:0),c,o,out);
    i=j;
  }
  return out;
}
function houseFill(a,b,col,pm,c,o,out){   // [a,b) en briques ; pm = proportion de briques à relief (0 : briques longues ordinaires)
  const lens=o.lens;
  if(!(pm>0&&o.shape&&lens.includes(2))){cityFill(a,b,c&1,lens,out,col);return;}
  let pos=a;
  if((c&1)&&b-a>=3&&lens.includes(1)){out.push([pos,1,col,null]);pos++;}                    // joints décalés d'une rangée sur l'autre
  const dense=pm>=.5;
  while(pos<b){
    const rem=b-pos;
    if(rem<2){out.push([pos,1,col,null]);pos++;continue;}
    if(hsh(pos*131+o.salt,c*17+o.salt,seed+5410)<pm){out.push([pos,2,col,o.shape]);pos+=2;continue;}   // brique à relief
    if(dense){out.push([pos,2,col,null]);pos+=2;continue;}                                            // mur « tout maçonné » : le reste en 1x2 lisses
    const n=lens.find(l=>l<=Math.min(rem,6)&&l>=2&&rem-l!==1)||(rem>=2?2:1);                          // éparse : briques lisses plus longues entre deux reliefs
    out.push([pos,n,col,null]);pos+=n;
  }
}
// ==========================================================================
// INTÉRIEURS DES MAISONS (kind 2) : un vrai plan, généré par houseInterior() (remplace BrickProps.buildInterior pour les maisons).
//
//  · Plan (repère local : a = largeur, b = profondeur depuis la façade de la porte) : un couloir dans l'axe de la porte (largeur 8 à 12,
//    éventuellement décalé), de chaque côté 1 à 3 pièces (4 à 6 par niveau) dont les cloisons tombent à des rangées tirées au sort.
//    Le plan est retiré à chaque niveau (seuls le couloir et l'escalier sont communs). Portes de 4 tirées au sort entre couloir et pièces
//    et entre pièces voisines, complétées pour que tout soit relié (jamais en face des marches). Rôles : salon (grande pièce ouverte sur le
//    couloir) et cuisine au rez-de-chaussée, salle de bains = la plus petite pièce, le reste en chambres / bureaux / salle de jeux.
//    Les cloisons évitent les vitres des murs extérieurs. Un étage fait HOUSE_STOREY (8) rangées : plafond à 9,2 tenons, portes de 6 rangées.
//  · Étages : autant que le bâtiment en a (les fenêtres des étages = autant de niveaux). Même plan à chaque niveau, reliés par un escalier
//    droit dans le couloir (une marche = HOUSE_STAIR_RISE plaques) ; la dalle de l'étage est percée au-dessus de l'escalier, avec garde-corps.
//    Si les briques / plaques 1x4 manquent, pas d'escalier ni de dalle : jamais d'étage inaccessible.
//  · IMMEUBLES (apt, intérieur >= 34 x 34) : plan d'après les immeubles collectifs réels (cage commune, 2 logements par palier, escalier à 2 volées par étage,
//    logements en T2/T3 : entrée -> dégagement -> chambres + salle de bains d'un côté, séjour/cuisine ouverts de l'autre, ~55-70 m²). Plan identique à chaque niveau :
//      - cage centrale de 10 cases (alignée sur la porte d'entrée) : palier de Pd (7-10) rangées contre la façade, puis volée A (gauche, monte), palier de repos, volée B (droite,
//        revient) autour d'un noyau plein de 2 ; le rez-de-chaussée est le hall (même palier) ; trémie de toute la cage dans les dalles ; garde-corps au dernier palier ;
//      - chaque logement s'ouvre par une porte palière (dans le mur de la cage) sur son dégagement de 3-4 cases ; il longe la cage, avec chambres / salle de bains sur le côté
//        extérieur (cloisons loin des vitres) et, derrière la cage, séjour + cuisine ouverts qui occupent toute la largeur de la zone (logement en équerre) ; mur mitoyen au fond ;
//      - trois dispositions de logement tirées au sort (le côté gauche et le côté droit d'un même palier peuvent différer) : salon d'entrée sans couloir (55 %), grand salon
//        le long de la cage, ou dégagement étroit (voir buildSide) ;
//      - on atteint donc tous les étages depuis le palier sans jamais traverser un logement (vérifié par simulation : marches <= 1 plaque, tête dégagée, portes palières closes) ;
//      - volées en briques en porte-à-faux contre les murs de la cage (la volée de l'étage suivant passe 21 plaques plus haut) ; pas d'ascenseur.
//    En dessous de 34 de large, retour au plan des maisons (couloir + escalier droit).
//  · Sols lisses : tuiles (3070b, 3069b, 3068b, 87079…) : parquet en lames dans les chambres / salons, damier dans cuisine et salle de bains,
//    dalles dans le couloir. Sans tuiles chargées, repli sur des plaques.
//  · Pièces : salon, cuisine, bureau, chambres, salle de bains, meublées en briques ordinaires (lit, armoire, canapé, bibliothèque, plan de
//    travail…), placées contre les murs en évitant portes, vitres (meubles hauts) et escalier. Une lampe par pièce.
//  · Tout est mis en mémoire puis posé d'un coup : si la génération échoue, collectHouse() retombe sur un simple sol.
// ==========================================================================
const HOUSE_STAIR_RISE=1;   // hauteur d'une marche en plaques : 1 → 17 marches de 1 tenon (le plus sûr) ; 2 ou 3 → escalier plus court si le joueur franchit de plus hautes marches
const HOUSE_WOODS=[palHex('Reddish Brown',0x582A12),palHex('Dark Tan',0x958A73),palHex('Tan',0xE4CD9E),palHex('Medium Nougat',0xAE7A59)];
const HOUSE_FABRICS=[palHex('Sand Blue',0x6074A1),palHex('Dark Red',0x720E0F),palHex('Dark Green',0x184632),palHex('Dark Bluish Gray',0x6D6E5C),palHex('Sand Green',0xA0BCAC)];
const HOUSE_WHITE=palHex('White',0xF2F3F2),HOUSE_GRAY=palHex('Light Bluish Gray',0xA0A5A9),HOUSE_BLACK=palHex('Black',0x1B2A34),HOUSE_WATER=palHex('Medium Azure',0x36AEBF),HOUSE_LEAF=palHex('Green',0x237841);
const HOUSE_BOOKS=[palHex('Red',0xC91A09),palHex('Dark Blue',0x0A3464),palHex('Dark Green',0x184632),palHex('Yellow',0xF2CD37),palHex('Reddish Brown',0x582A12),palHex('Dark Orange',0xA95500)];
// Remplit les cases à 1 de mask (W x Dp) avec les formes de `sizes` (grandes d'abord) ; emit(a, b, largeur, profondeur)
function packMask(mask,W,Dp,sizes,emit){
  for(let b=0;b<Dp;b++)for(let a=0;a<W;a++){
    if(!mask[b*W+a])continue;
    let done=false;
    for(let s=0;s<sizes.length&&!done;s++){
      const sw=sizes[s][0],sd=sizes[s][1];
      if(a+sw>W||b+sd>Dp)continue;
      let ok=true;
      for(let j=0;j<sd&&ok;j++)for(let i=0;i<sw;i++)if(!mask[(b+j)*W+a+i]){ok=false;break;}
      if(!ok)continue;
      for(let j=0;j<sd;j++)for(let i=0;i<sw;i++)mask[(b+j)*W+a+i]=0;
      emit(a,b,sw,sd);done=true;
    }
    if(!done)mask[b*W+a]=0;   // aucune forme ne rentre : case laissée vide
  }
}
function houseSizes(h,tile,only){   // formes disponibles pour une couche d'épaisseur h (tuiles lisses si `tile`), grandes d'abord
  const out=[];
  for(let w=1;w<=10;w++)for(let d=1;d<=10;d++){
    if(tile?!shapeOk('TILE:'+w+'x'+d):!hasBrickGeo(w,d,h))continue;
    if(only&&!only(w,d))continue;
    out.push([w,d]);
  }
  return out.sort((p,q)=>q[0]*q[1]-p[0]*p[1]||q[0]-p[0]);
}
// Meubles : canonique = mur en v=0, largeur U (le long du mur), profondeur V ; draw(f, c) pose des boîtes f(u,v,du,dv,y,h,couleur,couches).
const HOUSE_ITEMS={
  bed:{U:4,V:6,tall:true,draw(f,c){
    f(0,0,4,6,0,H,c.wood);f(0,0,4,1,H,H,c.wood,2);                  // cadre + tête de lit
    f(0,1,4,5,H,P,c.fabric);f(0,1,4,1,H+P,P,HOUSE_WHITE);           // matelas + oreillers
  }},
  wardrobe:{U:4,V:2,tall:true,draw(f,c){f(0,0,4,2,0,H,c.wood,5);}},
  sofa:{U:6,V:2,tall:false,draw(f,c){f(0,0,6,2,0,H,c.fabric);f(0,0,6,1,H,H,c.fabric);f(0,1,1,1,H,H,c.fabric);f(5,1,1,1,H,H,c.fabric);}},
  tv:{U:4,V:1,tall:true,draw(f,c){f(0,0,4,1,0,H,c.wood);f(0,0,4,1,H,H,HOUSE_BLACK,2);}},
  bookcase:{U:6,V:1,tall:true,draw(f,c,rng){
    for(let r=0;r<5;r++){let u=0,k=0;while(u<6){const n=Math.min(6-u,1+Math.floor(rng(r*9+k)*3));f(u,0,n,1,r*H,H,HOUSE_BOOKS[Math.floor(rng(r*5+k+40)*HOUSE_BOOKS.length)]);u+=n;k++;}}
  }},
  plant:{U:1,V:1,tall:true,draw(f,c){f(0,0,1,1,0,H,c.wood);f(0,0,1,1,H,H,HOUSE_LEAF,2);}},
  desk:{U:4,V:4,tall:false,draw(f,c){
    f(0,0,1,1,0,H,c.wood,2);f(3,0,1,1,0,H,c.wood,2);f(0,1,1,1,0,H,c.wood,2);f(3,1,1,1,0,H,c.wood,2);f(0,0,4,2,2*H,P,c.wood);
    f(1,2,2,1,0,H,c.fabric);f(1,3,2,1,0,H,c.fabric,2);               // chaise
  }},
  rug:{U:6,V:4,free:true,tall:false,draw(f,c){
    f(0,0,6,4,0,P,c.fabric,1,true);f(2,1,2,2,P,H,c.wood);f(2,1,2,2,P+H,P,HOUSE_WHITE,1,true);   // tapis + table basse
  }},
  dining:{U:6,V:4,free:true,tall:false,draw(f,c){
    for(const [u,v] of [[1,1],[4,1],[1,2],[4,2]])f(u,v,1,1,0,H,c.wood,2);
    f(1,1,4,2,2*H,P,c.wood);
    for(const [u,v] of [[1,0],[4,0],[1,3],[4,3]])f(u,v,1,1,0,H,c.fabric);   // chaises
  }},
  counter:{U:8,V:2,tall:false,draw(f,c){f(0,0,8,2,0,H,c.cabinet,2);f(0,0,8,2,2*H,P,HOUSE_WHITE,1,true);f(5,0,2,2,2*H+P,P,HOUSE_BLACK,1,true);}},
  fridge:{U:2,V:2,tall:true,draw(f,c){f(0,0,2,2,0,H,HOUSE_WHITE,2);f(0,0,2,2,2*H,H,HOUSE_GRAY);f(0,0,2,2,3*H,H,HOUSE_WHITE,2);}},
  tub:{U:6,V:3,tall:false,draw(f,c){f(0,0,6,3,0,H,HOUSE_WHITE);f(1,1,4,1,H,P,HOUSE_WATER);}},
  toilet:{U:2,V:2,tall:false,draw(f,c){f(0,0,2,2,0,H,HOUSE_WHITE);f(0,0,2,1,H,H,HOUSE_WHITE,2);}},
  sink:{U:2,V:2,tall:false,draw(f,c){f(0,0,2,2,0,H,HOUSE_WHITE,2);f(0,0,2,2,2*H,P,HOUSE_GRAY,1,true);}}
};
const HOUSE_ROOMS={   // meubles par pièce, par ordre d'importance
  living:['sofa','rug','tv','bookcase','plant','plant'],
  kitchen:['counter','fridge','dining','counter','plant'],
  bedroom:['bed','wardrobe','desk','plant','bookcase'],
  study:['desk','bookcase','bookcase','sofa','plant'],
  bath:['tub','toilet','sink','plant']
};
// Meubles : définis dans le catalogue des assets du monde (world-assets.js, tag « meuble ») pour pouvoir les modifier à chaud.
// HOUSE_ITEMS / HOUSE_ROOMS ci-dessus ne servent plus que de REPLI si le catalogue n'en contient aucun.
function houseFurniture(){
  try{
    const A=window.BrickWorldAssets,list=A&&typeof A.interiorItems==='function'?A.interiorItems():[];
    if(list.length){
      const items={},slots={},rooms={};
      for(const it of list){items[it.id]=it;for(const r of Object.keys(it.rooms))for(const s of it.rooms[r])(slots[r]=slots[r]||[]).push([s,it.id]);}
      for(const r of Object.keys(slots))rooms[r]=slots[r].sort((p,q)=>p[0]-q[0]).map(e=>e[1]);
      return{items,rooms};
    }
  }catch(e){console.warn('[Intérieur] meubles du catalogue illisibles, repli sur les meubles intégrés :',e);}
  return{items:HOUSE_ITEMS,rooms:HOUSE_ROOMS};
}
function houseInterior(o,realPut,out={}){
  const {x0,z0,w,d,base,floors,S,doorSouth,wallC,st,floorC,frontUp,backW,sideW}=o,dhw=o.doorHalf||2,apt=!!o.apt;   // dhw : demi-largeur de la porte d'entrée ; apt : un logement complet à chaque étage
  const IW=w-2,ID=d-2,ox=x0+1,oz=z0+1,cx=IW>>1,N=IW*ID;
  const buf=[],put=(...a)=>buf.push(a);
  const R=n=>hsh((x0|0)+n*37,(z0|0)-n*53,seed+9100+n);
  const at=(a,b)=>b*IW+a,zOf=(b0,bd)=>doorSouth?oz+ID-b0-bd:oz+b0;   // b=0 : rangée contre la façade de la porte
  const putL=(a0,b0,aw,bd,y,h,col,shape)=>put(aw,bd,h,ox+a0+aw/2,y,zOf(b0,bd)+bd/2,col,shape||null);
  const leanL=(a0,b0,aw,bd,y,h,col,shape,mode,noCast)=>putL(a0,b0,aw,bd,y,h,col,interiorShape(aw,bd,h,shape,mode,noCast));
  const yF=f=>base+f*S*H;
  // ---- vitres des murs extérieurs, en cases locales ----
  const gl=ws=>ws.map(g=>[g-1,g+3]);
  const frontG=o.glass?o.glass.front:gl(frontUp),backG=o.glass?o.glass.back:gl(backW);   // o.glass : plages de verre [début,fin[ déjà calculées (immeubles)
  const sideG=o.glass?o.glass.side.map(r=>doorSouth?[ID-r[1],ID-r[0]]:[r[0],r[1]]):sideW.map(g=>doorSouth?[ID-g-4,ID-g]:[g,g+4]);
  const near=(rs,c,mg)=>rs.some(r=>c>=r[0]-mg&&c<r[1]+mg);
  const overlap=(rs,a,b)=>rs.some(r=>a<r[1]+1&&b>r[0]-1);
  // ---- plan : couloir central (largeur et position variables, toujours aligné sur la porte), puis 1 à 3 pièces de chaque côté ----
  // Le couloir et l'escalier sont communs à tous les niveaux ; les cloisons, les portes et le rôle des pièces sont retirés à chaque niveau.
  const hitFB=c=>[frontG,backG].some(rs=>near(rs,c,1));   // une cloison du couloir ne doit pas tomber sur une vitre de façade
  let h=4,shift=0;
  {
    const cands=[];
    for(const hh of [4,5,6])for(const sf of [0,-1,1,-2,2,-3,3]){
      if(Math.abs(sf)>hh-dhw)continue;                      // la porte d'entrée (2*dhw de large, centrée) doit déboucher dans le couloir
      const l=cx-hh-1+sf,r=cx+hh+sf;
      if(l<10||IW-r-1<10||hitFB(l)||hitFB(r))continue;      // chaque côté garde au moins 10 tenons de large
      cands.push([hh,sf,sf===0?2:1]);                       // couloir centré un peu plus fréquent
    }
    if(cands.length){
      const tot=cands.reduce((t,c)=>t+c[2],0);let u=R(4)*tot;
      for(const c of cands){u-=c[2];if(u<0||c===cands[cands.length-1]){h=c[0];shift=c[1];break;}}
    }
  }
  const hl=cx-h-1+shift,hr=cx+h+shift;
  const rise=HOUSE_STAIR_RISE,nSteps=Math.round(S*H/(rise*P)),run=nSteps-1,sb=5;
  const aptOn=apt&&IW>=34&&ID>=34&&nSteps%2===0&&nSteps>=6;   // immeuble assez grand : plan « cage commune + 2 logements par palier » (sinon repli sur le plan des maisons)
  const stairsOk=floors>1&&hasBrickGeo(4,1,H)&&hasBrickGeo(4,1,P)&&Math.abs(nSteps*rise*P-S*H)<1e-6;
  const canStairs=stairsOk&&(aptOn||(ID>=sb+run+6&&h>=4));
  const nFlights=canStairs?floors-1:0,nLevels=canStairs?floors:1;
  let i0=0;while(i0<run&&S*H-P-(i0+1)*rise*P>=5.8)i0++;   // première marche sans dalle au-dessus (tête dégagée avant)
  const sideOf=f=>(R(1)<.5?0:1)^(f&1);                      // côté du couloir où monte la volée f (alternée)
  const colsOf=f=>sideOf(f)?hr-4:hl+1;                      // première colonne (4 de large) de la volée
  const stairSides=new Set();for(let f=0;f<nFlights;f++)stairSides.add(sideOf(f));
  const single=floors===1||!canStairs;                      // un seul niveau meublé : il faut y loger salon, cuisine, chambre et salle de bains
  const buildPlan=f=>{
    const q=n=>R(1000+f*301+n);
    const wg=new Uint8Array(N),dg=new Uint8Array(N),occ0=new Uint8Array(N),regB=new Uint8Array(N);
    for(let b=0;b<ID;b++){wg[at(hl,b)]=2;wg[at(hr,b)]=2;}
    const full=f===0||apt,minRooms=(f===0&&single)||apt?4:3,minD=9;   // full : salon + cuisine sur ce niveau
    // rangées des cloisons transversales d'une zone de n pièces (profondeur mini 9) ; jamais contre une vitre latérale
    const cutsOf=(n,k)=>{
      const out=[];let lo=minD;
      for(let i=0;i<n-1;i++){
        const hiI=ID-1-minD-(n-2-i)*(minD+1),cand=[];
        for(let c=lo;c<=hiI;c++)if(!near(sideG,c,1))cand.push(c);
        if(!cand.length)return null;
        const c=cand[Math.floor(q(k+i)*cand.length)%cand.length];out.push(c);lo=c+minD+1;
      }
      return out;
    };
    const nOf=u=>(u<.2?1:u<.62?2:(u<.9||ID<46)?3:4)+(ID>=70?1:0);   // grands bâtiments : plus de pièces par côté
    let cl=null,cr=null;
    for(let t=0;t<16&&!(cl&&cr);t++){
      const nl=nOf(q(t*7)),nr=nOf(q(t*7+1));
      if(nl+nr<minRooms)continue;
      cl=cutsOf(nl,t*7+2);cr=cutsOf(nr,t*7+4);
    }
    if(!(cl&&cr)){cl=[ID>>1];cr=[ID>>1];}                   // repli : deux pièces par côté
    const rooms=[];
    [[0,cl],[1,cr]].forEach(([side,cuts])=>{
      const a0=side?hr+1:0,a1=side?IW:hl;let b0=0;
      cuts.concat([ID]).forEach((c,i)=>{
        rooms.push({a0,a1,b0,b1:c,side,zi:i,corr:-1,kind:'bedroom'});
        if(c<ID)for(let a=a0;a<a1;a++)wg[at(a,c)]=1;
        b0=c+1;
      });
    });
    // portes : candidates (couloir ↔ pièce, pièce ↔ pièce voisine), tirées au sort, puis complétées pour que tout soit relié
    const par=Array.from({length:rooms.length+1},(_,i)=>i),fnd=x=>{while(par[x]!==x)x=par[x]=par[par[x]];return x;};
    const edges=[];
    rooms.forEach((rm,i)=>{
      const o=[];
      for(let sp=rm.b0+1;sp+4<=rm.b1-1;sp++){if(stairSides.has(rm.side)&&sp<sb+run&&sp+4>sb)continue;o.push(sp);}   // jamais en face des marches
      if(o.length)edges.push({u:0,v:i+1,corr:true,i,pos:o[Math.floor(q(60+i)*o.length)%o.length],p:.8});
      const nx=rooms[i+1];
      if(nx&&nx.side===rm.side&&nx.zi===rm.zi+1){
        const lo=rm.a0+1,hi=rm.a1-5;
        if(hi>=lo)edges.push({u:i+1,v:i+2,corr:false,i,pos:lo+Math.floor(q(80+i)*(hi-lo+1)),p:.55});
      }
    });
    const chosen=[];
    edges.forEach((e,k)=>{if(q(100+k)<e.p){chosen.push(e);par[fnd(e.u)]=fnd(e.v);}});
    edges.forEach(e=>{if(!chosen.includes(e)&&fnd(e.u)!==fnd(e.v)){chosen.push(e);par[fnd(e.u)]=fnd(e.v);}});
    chosen.forEach(e=>{
      const rm=rooms[e.i];
      if(e.corr){
        rm.corr=e.pos;const ac=rm.side?hr:hl;
        for(let b=e.pos;b<e.pos+4;b++){dg[at(ac,b)]=1;for(let k=1;k<=2;k++)occ0[at(rm.side?hr+k:hl-k,b)]=2;}
      }else{
        const c=rm.b1;
        for(let a=e.pos;a<e.pos+4;a++){dg[at(a,c)]=1;for(let k=1;k<=2;k++){occ0[at(a,c-k)]=2;occ0[at(a,c+k)]=2;}}
      }
    });
    // régions de sol : 1 = couloir (et seuils des portes), 2+i = pièce i
    for(let b=0;b<ID;b++)for(let a=0;a<IW;a++){
      const i=at(a,b);
      if(wg[i]){regB[i]=dg[i]?1:0;occ0[i]=1;}
      else if(a>hl&&a<hr)regB[i]=1;
      else{const ri=rooms.findIndex(rm=>a>=rm.a0&&a<rm.a1&&b>=rm.b0&&b<rm.b1);regB[i]=ri<0?0:2+ri;}
    }
    // rôle des pièces : le salon est une grande pièce ouverte sur le couloir, la salle de bains la plus petite
    const free=new Set(rooms.map((_,i)=>i)),area=rm=>(rm.a1-rm.a0)*(rm.b1-rm.b0);
    const pickBy=(score,k)=>{let bi=-1,bv=-Infinity;free.forEach(i=>{const v=score(rooms[i])*(1+.3*q(k+i*2));if(v>bv){bv=v;bi=i;}});return bi;};
    const setK=(i,kind)=>{if(i>=0){rooms[i].kind=kind;free.delete(i);}};
    if(full){setK(pickBy(rm=>area(rm)*(rm.corr>=0?1.2:1),200),'living');setK(pickBy(rm=>area(rm),230),'kitchen');}
    setK(pickBy(rm=>1/area(rm),260),'bath');
    if(f>0&&!apt&&free.size>=4)setK(pickBy(rm=>area(rm),320),'living');   // grand étage : une salle de jeux / salon d'étage
    [...free].forEach((i,k)=>{
      const u=q(290+k);
      rooms[i].kind=f>0&&!apt?(k>1&&u<.35?'study':'bedroom'):single||apt?(k>0&&u<.35?'study':'bedroom'):(u<.6?'study':'bedroom');
    });
    return{wg,dg,occ0,regB,rooms};
  };
  // ---- IMMEUBLES : plan identique à chaque niveau = cage d'escalier commune au centre (palier + 2 volées) + un logement de chaque côté ----
  const aptCore={};   // géométrie de la cage : lue par l'ouverture des dalles, les escaliers et les lampes
  const buildAptPlan=()=>{
    const q=n=>R(2000+n),hasCage=canStairs,rpf=nSteps/2,rows=rpf-1;   // rpf : marches par volée ; rows : rangées de marches d'une volée
    const nearS=r=>near(sideG,r,1),nearF=c=>near(frontG,c,1),nearB=c=>near(backG,c,1);
    const wg=new Uint8Array(N),dg=new Uint8Array(N),occ0=new Uint8Array(N),regB=new Uint8Array(N),rooms=[];
    // profondeur du palier (Pd) et du palier de repos (LAND) : le mur du fond de la cage (rangée WR) ne doit pas tomber sur une vitre latérale ; il reste >= 10 rangées pour le séjour
    const combos=[];for(const p of [7,8,9,10])for(const l of [4,5,6])combos.push([p,l]);   // sans escalier (1 étage) la cage reste un hall : mêmes proportions de logement
    const cost=c=>Math.abs(c[0]-8)+c[1]-4;combos.sort((a,b)=>cost(a)-cost(b));
    const roomy=c=>ID-(c[0]+rows+c[1]+1)>=10;
    const [Pd,LAND]=combos.find(c=>roomy(c)&&!nearS(c[0]+rows+c[1]))||combos.find(roomy)||combos[0];
    const WR=Pd+rows+LAND,Cd=WR+1;   // WR : mur du fond de la cage ; Cd : première rangée derrière la cage
    // cage : 10 cases de large (volée de 4 + noyau plein de 2 + volée de 4), murs de 1 de chaque côté ; la porte d'entrée (2*dhw) doit déboucher sur le palier
    let best=null;
    for(const sh of [0,1,-1,2,-2,3,-3]){
      if(sh>5-dhw||sh<dhw-5)continue;
      const c0=cx+sh-5,cl=c0-1,cr=c0+10,Lw=cl,Rw=IW-1-cr;
      if(Math.min(Lw,Rw)<11)continue;
      for(const cw of [4,3]){   // cw : largeur du dégagement du logement (4 = 1,40 m)
        if(cw===4&&Math.min(Lw,Rw)<13)continue;
        const wl=cl-cw-1,wr=cr+cw+1;if(wl<7||IW-1-wr<7)continue;   // chambres d'au moins 7 de large
        let bad=0;for(const c of [cl,cr,wl,wr])if(nearF(c))bad++;   // un mur de refend ne doit pas aboutir sur une vitre de façade
        if(!best||bad<best.bad)best={c0,cl,cr,cw,bad};
      }
    }
    if(!best)throw new Error('immeuble trop étroit pour une cage centrale');
    const {c0,cl,cr,cw}=best;
    let pw;{const cands=[];for(let c=cl+2;c<=cr-2;c++)if(!nearB(c))cands.push(c);const mid=(cl+cr)>>1;cands.sort((p,r)=>Math.abs(p-mid)-Math.abs(r-mid));pw=cands.length?cands[0]:mid;}   // mur mitoyen derrière la cage
    const vw=(a,b0,b1)=>{for(let b=b0;b<=b1;b++)wg[at(a,b)]=2;};                        // mur le long de b (a fixe)
    const hw=(b,a0,a1)=>{for(let a=a0;a<=a1;a++)if(!wg[at(a,b)])wg[at(a,b)]=1;};        // mur le long de a (b fixe)
    const addDoor=(vert,fix,start,len)=>{                                                 // porte de len cases ; 2 cases réservées de chaque côté (pas de meuble)
      for(let t=start;t<start+len;t++){
        if(vert){dg[at(fix,t)]=1;for(let k=1;k<=2;k++){occ0[at(fix-k,t)]=2;occ0[at(fix+k,t)]=2;}}
        else{dg[at(t,fix)]=1;for(let k=1;k<=2;k++){occ0[at(t,fix-k)]=2;occ0[at(t,fix+k)]=2;}}
      }
    };
    const room=(a0,a1,b0,b1,kind)=>{rooms.push({a0,a1,b0,b1,side:0,zi:0,corr:-1,kind});return rooms.length-1;};
    const doorPos=(b0,b1,k)=>{const lo=b0+1,hi=b1-5;return hi>=lo?lo+Math.floor(q(k)*(hi-lo+1)):b0+1;};   // porte de 4 : jamais dans un angle
    // un logement : s=0 à gauche, s=1 à droite (repère u = distance au mur extérieur du côté) ; uc : mur de la cage ; upw : largeur de la zone séjour
    // Trois dispositions, tirées au sort par logement :
    //  'open' (55 %) : la porte palière ouvre directement sur le SALON ; une chambre et la salle de bains (aile ouest) s'y ouvrent, le salon s'élargit derrière elles
    //                  et se prolonge sans mur dans la cuisine / coin repas : aucun couloir ;
    //  'hub'  (20 %, bandes >= 16) : grand salon le long de la cage, chambres et salle de bains alignées sur son côté ;
    //  'corr' : entrée + dégagement étroit le long de la cage, pièces de nuit alignées dessus.
    const modes=[];
    const buildSide=(s,uc,upw,k0)=>{
      const A=u=>s?IW-1-u:u,rect=(u0,u1,b0,b1,kind)=>room(s?IW-u1:u0,s?IW-u0:u1,b0,b1,kind);
      const resU=(u0,u1,b0,b1)=>{for(let u=u0;u<u1;u++)for(let b=b0;b<b1;b++){const i=at(A(u),b);if(!occ0[i])occ0[i]=2;}};
      const rr=q(k0+90);
      let mode='corr',cwS=cw,rw=0,e1=0,e2=0;
      if(rr<.55){   // salon d'entrée : largeur de l'aile ouest rw (>= 6), il reste >= 4 d'entrée ; cloisons loin des vitres
        const w1s=[7,8,6,9].filter(t=>t<=uc-5),w1=w1s.find(t=>!nearF(A(t)))??w1s[0];   // de préférence loin des vitres de façade
        const x1=[10,9,11,12].find(t=>!nearS(t))??10;
        const x2=[7,8,9].map(t=>x1+t).find(t=>!nearS(t))??x1+7;
        if(w1!==undefined&&x2<=Cd-5){mode='open';rw=w1;e1=x1;e2=x2;}
      }
      if(mode==='corr'&&rr<.75&&uc>=16){const t=[8,7,9].find(t=>uc-t-1>=7&&!nearF(A(uc-t-1)));if(t!==undefined){cwS=t;mode='hub';}}
      modes.push(mode);
      let uw=cwS===undefined?0:uc-cwS-1;   // mur de refend entre le dégagement (ou le salon) et les chambres
      if(mode==='open'){
        uw=rw;
        vw(A(rw),0,e2);for(let u=0;u<rw;u++){hw(e1,A(u),A(u));hw(e2,A(u),A(u));}
        rect(0,rw,0,e1,'bedroom');rect(0,rw,e1+1,e2,'bath');
        addDoor(true,A(rw),doorPos(0,e1,k0+50),4);addDoor(true,A(rw),doorPos(e1+1,e2,k0+51),4);   // les deux pièces s'ouvrent sur le salon
        rect(rw+1,uc,0,Cd,'living');if(e2+1<Cd)rect(0,rw+1,e2+1,Cd,'living');                      // salon en équerre, ouvert sur la cuisine derrière
        resU(uc-4,uc,0,Cd+3);                                                                       // allée libre entre la porte palière et le fond
        if(e2+1<Cd)resU(rw-1,rw+3,e2+1,e2+5);                                                       // raccord entre les deux parties du salon toujours libre
      }else{
        vw(A(uw),0,WR-1);for(let u=0;u<=uw;u++)hw(WR,A(u),A(u));    // refend + mur du fond des pièces de nuit
        const cfgs=q(k0)<.55?[[['bed','bath','bed'],[8,6,6],[15,8,15]],[['bed','bath'],[9,6],[17,8]],[['bath','bed'],[6,9],[8,17]]]
                            :[[['bed','bath'],[9,6],[17,8]],[['bath','bed'],[6,9],[8,17]],[['bed','bath','bed'],[8,6,6],[15,8,15]]];
        const solve=(mins,maxs,k,strict)=>{
          const n=mins.length,out=[];
          const rec=(i,start)=>{
            if(i===n-1){const sz=WR-start;return sz>=mins[i]&&sz<=maxs[i];}
            let rest=0;for(let j=i+1;j<n;j++)rest+=mins[j]+1;
            const lo=start+mins[i],hi=Math.min(WR-rest,start+maxs[i]),cand=[];
            for(let c=lo;c<=hi;c++)if(!strict||!nearS(c))cand.push(c);
            if(!cand.length)return false;
            const r0=Math.floor(q(k+i*3)*cand.length);
            for(let t=0;t<cand.length;t++){const c=cand[(r0+t)%cand.length];out[i]=c;if(rec(i+1,c+1))return true;}
            return false;
          };
          return rec(0,0)?out:null;
        };
        let sel=null;
        for(const strict of [true,false]){for(const [roles,mins,maxs] of cfgs){const cuts=solve(mins,maxs,k0+10,strict);if(cuts){sel={roles,cuts};break;}}if(sel)break;}
        if(!sel)sel={roles:['bed','bath'],cuts:[WR-7]};
        let start=0;
        sel.roles.forEach((role,i)=>{
          const end=i<sel.cuts.length?sel.cuts[i]:WR;
          rect(0,uw,start,end,role==='bath'?'bath':(i>0&&q(k0+30+i)<.3?'study':'bedroom'));
          if(i<sel.cuts.length)for(let u=0;u<uw;u++)hw(end,A(u),A(u));
          addDoor(true,A(uw),doorPos(start,end,k0+50+i),4);       // chaque pièce s'ouvre sur le dégagement (ou le salon)
          start=end+1;
        });
        rect(uc-cwS,uc,0,Cd,mode==='hub'?'living':'hall');
        if(mode==='hub')resU(uc-4,uc,0,Cd);
      }
      // séjour + cuisine ouverts, derrière la cage (en équerre autour d'elle) ; une chambre de plus au fond si le bâtiment est profond
      const Dz=ID-Cd;let kd=Dz,bed2=false;
      if(Dz>=21){const ts=[11,12,13,10].filter(t=>Dz-t-1>=9),t=ts.find(t=>!nearS(Cd+t))??ts[0];if(t!==undefined){kd=t;bed2=true;}}
      let kw=Math.min(uw,12,Math.max(7,Math.round(110/kd)));kw=Math.max(5,Math.min(kw,upw-6));
      rect(0,kw,Cd,Cd+kd,'kitchen');rect(kw,upw,Cd,ID,mode==='corr'?'living':'study');   // avec un salon d'entrée, le fond devient coin repas / bureau
      resU(uc-(mode==='corr'?cwS:4),uc,Cd,Cd+3);                   // l'entrée débouche dans le séjour du fond : rien devant
      if(kd>=8)resU(kw-3,kw+3,Cd+2,Cd+6);                          // passage cuisine <-> séjour toujours libre
      if(bed2){
        const wrow=Cd+kd;for(let u=0;u<=kw;u++)hw(wrow,A(u),A(u));
        vw(A(kw),wrow+1,ID-1);rect(0,kw,wrow+1,ID,'bedroom');
        addDoor(true,A(kw),doorPos(wrow+1,ID,k0+70),4);            // la chambre du fond s'ouvre sur le séjour
      }
    };
    buildSide(0,cl,pw,100);buildSide(1,IW-1-cr,IW-1-pw,200);
    // cage : murs, mur du fond, mur mitoyen, portes palières (une par logement, décalées l'une de l'autre)
    vw(cl,0,WR);vw(cr,0,WR);hw(WR,cl,cr);vw(pw,Cd,ID-1);
    addDoor(true,cl,1+Math.floor(q(1)*Math.max(1,Pd-5)),4);addDoor(true,cr,1+Math.floor(q(2)*Math.max(1,Pd-5)),4);
    for(let i=0;i<N;i++)if(wg[i])occ0[i]=1;
    for(let b=0;b<ID;b++)for(let a=0;a<IW;a++){
      const i=at(a,b);
      if(wg[i]){regB[i]=dg[i]?1:0;continue;}
      if(a>=c0&&a<c0+10&&b<WR){regB[i]=1;continue;}               // palier + cage : sol commun
      const ri=rooms.findIndex(rm=>a>=rm.a0&&a<rm.a1&&b>=rm.b0&&b<rm.b1);
      regB[i]=ri<0?0:2+ri;
    }
    const open=[];if(hasCage)for(let b=Pd;b<WR;b++)for(let a=c0;a<c0+10;a++)open.push(at(a,b));   // trémie des dalles d'étage : toute la cage derrière le palier
    Object.assign(aptCore,{c0,cl,cr,cw,Pd,LAND,rows,rpf,WR,Cd,pw,open,modes});
    return{wg,dg,occ0,regB,rooms};
  };
  const plans=[];
  if(aptOn){const pl=buildAptPlan();for(let f=0;f<nLevels;f++)plans.push(pl);}else for(let f=0;f<nLevels;f++)plans.push(buildPlan(f));
  out.plans=plans;out.apt=aptOn?aptCore:null;   // lus seulement pour le débogage
  const wood=HOUSE_WOODS[Math.floor(R(3)*HOUSE_WOODS.length)],woodFloor=wood===floorC?HOUSE_WOODS[(HOUSE_WOODS.indexOf(wood)+1)%HOUSE_WOODS.length]:wood;
  const partC=colorMix(wallC,HOUSE_WHITE,.7),stairC=colorShade(floorC,.8),treadC=colorMix(floorC,HOUSE_WHITE,.25);
  // ---- sols (et dalles d'étage) ----
  const layRegion=(mask,info,y,ground)=>{
    const fl=(a,b,sw,sd,yy,col,shape)=>ground?leanL(a,b,sw,sd,yy,P,col,shape,'surface',true):putL(a,b,sw,sd,yy,P,col,shape);   // rez-de-chaussée : sol léger, sans ombre ; dalles d'étage : pièces complètes (leur dessous est le plafond du niveau inférieur)
    let sizes,tile=info.mode!=='plate';
    if(info.mode==='plank')sizes=houseSizes(P,true,info.along==='a'?(sw,sd)=>sd===1:(sw,sd)=>sw===1);
    else if(info.mode==='checker')sizes=houseSizes(P,true,(sw,sd)=>sw<=2&&sd<=2);
    else if(info.mode==='block')sizes=houseSizes(P,true);
    else sizes=houseSizes(P,false);
    if(tile&&!sizes.some(s=>s[0]===1&&s[1]===1)){sizes=houseSizes(P,false);tile=false;}   // pas de tuiles : plaques à tenons
    const n=mask.length;
    if(info.mode==='checker'){
      for(let cl=0;cl<2;cl++){
        const m=new Uint8Array(n);let any=false;
        for(let i=0;i<n;i++)if(mask[i]){const a=i%IW,b=(i-a)/IW;if((((a>>1)+(b>>1))&1)===cl){m[i]=1;any=true;}}
        if(any)packMask(m,IW,ID,sizes,(a,b,sw,sd)=>fl(a,b,sw,sd,y,cl?info.col2:info.col,tile?'TILE:'+sw+'x'+sd:null));
      }
      return;
    }
    packMask(mask,IW,ID,sizes,(a,b,sw,sd)=>{
      const col=info.mode==='plank'?colorShade(info.col,[1,.93,.86][(a*7+b*13)%3]):info.col;
      fl(a,b,sw,sd,y,col,tile?'TILE:'+sw+'x'+sd:null);
    });
  };
  const openingOf=f=>{   // cases de la dalle du niveau f (f ≥ 1) à laisser vides au-dessus de la volée f-1
    if(aptOn)return aptCore.open;   // immeuble : toute la cage (2 volées + palier de repos) derrière le palier
    const c0=colsOf(f-1),set=[];
    for(let b=sb+i0;b<sb+run;b++)for(let a=c0;a<c0+4;a++)set.push(at(a,b));
    return set;
  };
  for(let f=0;f<nLevels;f++){
    const y=yF(f),pl=plans[f];
    const reg=Uint8Array.from(pl.regB);
    if(f>0)for(const i of openingOf(f))reg[i]=0;
    const ids=new Set(reg);ids.delete(0);
    for(const id of ids){
      const mask=new Uint8Array(N);for(let i=0;i<N;i++)if(reg[i]===id)mask[i]=1;
      let info;
      if(id===1)info={mode:'block',col:floorC};
      else{
        const kind=pl.rooms[id-2].kind;
        info=kind==='kitchen'||kind==='bath'?{mode:'checker',col:HOUSE_WHITE,col2:HOUSE_GRAY}:{mode:'plank',col:woodFloor,along:R(10+id)<.5?'a':'b'};
      }
      layRegion(mask,info,y,f===0);
    }
  }
  {
    // ---- cloisons : briques de la hauteur d'un étage, linteau au-dessus des portes (5 rangées libres) ----
    // Rangées intermédiaires : parois seules (recouvertes dessus et dessous). Dernière rangée : dessus + tenons conservés (visible depuis la trouée de l'escalier) ; linteaux : brique complète (leur dessous se voit depuis la porte).
    const wallL=(a0,b0,aw,bd,y,col,c)=>c<S-1?leanL(a0,b0,aw,bd,y,H,col,null,'fill'):col===st.trim?putL(a0,b0,aw,bd,y,H,col):leanL(a0,b0,aw,bd,y,H,col,null,'surface');
    const lensX=cityLens(false),lensZ=cityLens(true),DH=Math.min(6,S-2);   // portes de 6 rangées (comme la porte d'entrée), linteau en bordure puis une rangée de cloison
    for(let c=0;c<S;c++){
      const y=yF(0)+c*H;
      for(let f=0;f<nLevels;f++){
        const yy=yF(f)+c*H,{wg,dg}=plans[f];
        for(let b=0;b<ID;b++){   // murs le long de a
          const col=new Array(IW).fill(-1);
          for(let a=0;a<IW;a++)if(wg[at(a,b)]===1)col[a]=dg[at(a,b)]?(c<DH?-1:c===DH?st.trim:partC):partC;
          for(let a=0;a<IW;){const v=col[a];let e=a+1;while(e<IW&&col[e]===v)e++;
            if(v!==-1){const o2=[];cityFill(a,e,c&1,lensX,o2,v);o2.forEach(p=>wallL(p[0],b,p[1],1,yy,p[2],c));}
            a=e;}
        }
        for(let a=0;a<IW;a++){   // murs le long de b
          const col=new Array(ID).fill(-1);
          for(let b=0;b<ID;b++)if(wg[at(a,b)]===2)col[b]=dg[at(a,b)]?(c<DH?-1:c===DH?st.trim:partC):partC;
          for(let b=0;b<ID;){const v=col[b];let e=b+1;while(e<ID&&col[e]===v)e++;
            if(v!==-1){const o2=[];cityFill(b,e,c&1,lensZ,o2,v);o2.forEach(p=>wallL(a,p[0],1,p[1],yy,p[2],c));}
            b=e;}
        }
      }
    }
    // ---- escaliers + garde-corps ----
    const box=(a0,b0,aw,bd,y,hh,col,rows=1,tile=false)=>{
      let sizes=tile?houseSizes(hh,true):[];if(!sizes.length){tile=false;sizes=houseSizes(hh,false);}if(!sizes.length)return;
      for(let r=0;r<rows;r++){
        const mask=new Uint8Array(aw*bd).fill(1);
        packMask(mask,aw,bd,sizes,(i,j,sw,sd)=>leanL(a0+i,b0+j,sw,sd,y+r*hh,hh,col,tile?'TILE:'+sw+'x'+sd:null,'surface'));
      }
    };
    if(aptOn&&nFlights>0){
      // Escalier d'immeuble : 2 volées par étage, côte à côte autour d'un noyau plein, reliées par un palier de repos au fond de la cage.
      // Volée A (côté gauche) : de la dalle du niveau jusqu'au palier de repos ; volée B (côté droit) : retour jusqu'à la dalle du niveau suivant.
      // Les marches sont des briques en porte-à-faux contre le mur de la cage (un étage au-dessus, la volée de l'étage suivant passe 21 plaques plus haut : tête dégagée partout).
      const {c0,Pd,rows,LAND,rpf}=aptCore,T=Math.round(S*H/P),colA=c0,colB=c0+6,Lt=rpf*rise;
      const tread=(c,b,tp,yb)=>{
        if(tp<=3){const nb=Math.floor(tp/3),np=tp%3;let y=yb;for(let j=0;j<nb;j++){leanL(c,b,4,1,y,H,treadC,null,'surface');y+=H;}for(let j=0;j<np;j++){leanL(c,b,4,1,y,P,j===np-1?treadC:stairC,null,'surface');y+=P;}}
        else leanL(c,b,4,1,yb+(tp-3)*P,H,treadC,null,'surface');
      };
      for(let f=0;f<nFlights;f++){
        const yb=yF(f)+P;
        for(let i=0;i<rows;i++){tread(colA,Pd+i,(i+1)*rise,yb);tread(colB,Pd+i,T-(i+1)*rise,yb);}
        box(c0,Pd+rows,10,LAND,yb+(Lt-3)*P,H,stairC);   // palier de repos (une brique d'épaisseur)
      }
      const N2=floors*S;   // noyau plein entre les deux volées, du sol au plafond du dernier étage
      box(c0+4,Pd,2,rows,yF(0)+P,H,partC,N2-1);box(c0+4,Pd,2,rows,yF(0)+P+(N2-1)*H,P,partC,2);
      // dernier palier : garde-corps devant le vide de la volée montante (la volée B descend, elle reste libre)
      const yu=yF(nFlights)+P;for(let r=0;r<2;r++)putL(colA,Pd-1,4,1,yu+r*H,H,st.accent);
    }else if(!aptOn)
    for(let f=0;f<nFlights;f++){
      const c0=colsOf(f),yb=yF(f)+P;
      for(let i=0;i<run;i++){
        const tp=(i+1)*rise,nb=Math.floor(tp/3),np=tp%3,b=sb+i;let y=yb;
        for(let j=0;j<nb;j++){leanL(c0,b,4,1,y,H,(np===0&&j===nb-1)?treadC:stairC,null,'surface');y+=H;}
        for(let j=0;j<np;j++){leanL(c0,b,4,1,y,P,j===np-1?treadC:stairC,null,'surface');y+=P;}
      }
      // garde-corps sur la dalle de l'étage : côté ouvert de la trouée et extrémité basse (jamais sur les marches de la volée suivante)
      const yu=yF(f+1)+P,ao=sideOf(f)?hr-5:hl+5,e0=sb+i0-1,ea=sideOf(f)?hr-5:hl+1,rail=new Uint8Array(N);
      for(let b=sb+i0;b<sb+run;b++)rail[at(ao,b)]=1;
      if(e0>=0)for(let a=ea;a<ea+5;a++)rail[at(a,e0)]=1;
      if(f+1<nFlights){const c1=colsOf(f+1);for(let b=sb;b<sb+run;b++)for(let a=c1;a<c1+4;a++)rail[at(a,b)]=0;}
      const rs=houseSizes(H,false,(sw,sd)=>sw===1||sd===1);
      packMask(rail,IW,ID,rs,(a,b,sw,sd)=>putL(a,b,sw,sd,yu,H,st.accent));
    }
    // ---- mobilier + lampes ----
    const FUR=houseFurniture(),lampOk=hasBrickGeo(2,2,P);
    const lamp=(a,b,f)=>{if(lampOk)putL(a,b,2,2,yF(f)+S*H-P,P,LAMP_ID);};
    for(let f=0;f<nLevels;f++){
      const pl=plans[f],occ=Uint8Array.from(pl.occ0),yb=yF(f)+P,lc=((hl+hr)>>1)-1;
      if(aptOn)lamp(aptCore.c0+4,2,f);else{lamp(lc,2,f);lamp(lc,ID-5,f);}
      pl.rooms.forEach((rm,ri)=>{
        const kind=rm.kind,base0=FUR.rooms[kind]||[],rr=n=>R(200+f*97+ri*31+n);
        // variété : les 2 meubles principaux sont toujours là, les autres tirés au sort puis mélangés ; une grande pièce reçoit un meuble de plus
        const list=base0.filter((n,i)=>i<2||rr(70+i)<.75);
        for(let i=list.length-1;i>2;i--){const j=2+Math.floor(rr(90+i)*(i-1));const t=list[i];list[i]=list[j];list[j]=t;}
        if((rm.a1-rm.a0)*(rm.b1-rm.b0)>=200&&base0.length>2)list.push(base0[2+Math.floor(rr(120)*(base0.length-2))]);
        const c={wood:HOUSE_WOODS[Math.floor(rr(1)*HOUSE_WOODS.length)],fabric:HOUSE_FABRICS[Math.floor(rr(2)*HOUSE_FABRICS.length)],cabinet:st.accent,books:HOUSE_BOOKS};
        if(rm.b1-rm.b0>=19){lamp(((rm.a0+rm.a1)>>1)-1,rm.b0+((rm.b1-rm.b0)>>2)-1,f);lamp(((rm.a0+rm.a1)>>1)-1,rm.b1-((rm.b1-rm.b0)>>2)-1,f);}
        else lamp(((rm.a0+rm.a1)>>1)-1,((rm.b0+rm.b1)>>1)-1,f);
        list.forEach((name,ii)=>{
          const it=FUR.items[name],cand=[];if(!it)return;
          const sides=it.free?['B0','A0']:['B0','B1','A0','A1'];
          for(const sd of sides){
            const sw=sd[0]==='A',aw=sw?it.V:it.U,bd=sw?it.U:it.V,m=it.free?1:0;
            for(let b=rm.b0;b+bd<=rm.b1;b++)for(let a=rm.a0;a+aw<=rm.a1;a++){
              if(it.free){if(a<rm.a0+2||b<rm.b0+2||a+aw>rm.a1-2||b+bd>rm.b1-2)continue;}
              else if(sd==='B0'&&b!==rm.b0||sd==='B1'&&b+bd!==rm.b1||sd==='A0'&&a!==rm.a0||sd==='A1'&&a+aw!==rm.a1)continue;
              let ok=true;
              for(let j=-m;j<bd+m&&ok;j++)for(let i=-m;i<aw+m;i++){const aa=a+i,bb=b+j;if(aa<0||bb<0||aa>=IW||bb>=ID||occ[at(aa,bb)]){ok=false;break;}}
              if(!ok)continue;
              if(it.tall){   // meubles hauts : jamais devant une vitre
                if((a===0||a+aw===IW)&&overlap(sideG,b,b+bd))continue;
                if(b===0&&overlap(frontG,a,a+aw))continue;
                if(b+bd===ID&&overlap(backG,a,a+aw))continue;
              }
              cand.push([sd,a,b,aw,bd]);
            }
          }
          if(!cand.length)return;
          const [sd,a,b,aw,bd]=cand[Math.floor(rr(50+ii)*cand.length)%cand.length];
          for(let j=0;j<bd;j++)for(let i=0;i<aw;i++)occ[at(a+i,b+j)]=3;
          if(yb===base&&(it===HOUSE_ITEMS.bed||/bed|^lit/i.test(it.id||''))){const x=ox+a+aw/2,z=zOf(b,bd)+bd/2;(window.BrickBeds=window.BrickBeds||new Map()).set(x+','+z,{x,z,y:base+1.2,h:aw>bd?Math.PI/2:0});}
          if(typeof it.entries==='function'){   // meuble importé depuis le builder : pièces LDraw orientées (face avant +z du build tournée vers la pièce)
            const fx=sd==='A0'?1:sd==='A1'?-1:0,fz=sd==='B0'?(doorSouth?-1:1):sd==='B1'?(doorSouth?1:-1):0;
            const list=it.entries(ox+a+aw/2,zOf(b,bd)+bd/2,yb,Math.round(Math.atan2(fx,fz)/(Math.PI/2)));
            if(list){list.forEach(e=>put(e[0],e[1],e[2],e[3],e[4],e[5],e[6],e[8]));return;}
          }
          const f2=(u,v,du,dv,y,hh,col,rows=1,tile=false)=>{
            let A,B,AW,BD;
            if(sd==='B0'){A=a+u;B=b+v;AW=du;BD=dv;}
            else if(sd==='B1'){A=a+u;B=b+it.V-v-dv;AW=du;BD=dv;}
            else if(sd==='A0'){A=a+v;B=b+u;AW=dv;BD=du;}
            else{A=a+it.V-v-dv;B=b+u;AW=dv;BD=du;}
            box(A,B,AW,BD,yb+y,hh,col,rows,tile);
          };
          it.draw(f2,c,k2=>hsh(ii*53+k2,(ri*7+f)*17+k2,seed+9300+(x0|0)));
        });
      });
    }
  }
  buf.forEach(a=>realPut(...a));
  out.pieces=buf.length;
  return out;
}
function collectHouse(x0,z0,w,d,base,courses,wallC,roof,k,put,doorSouthArg,bare){
  const S=HOUSE_STOREY,lensX=cityLens(false),lensZ=cityLens(true),doorSouth=doorSouthArg===undefined?k<.5:doorSouthArg;
  // Porte : encadrement LDraw 60596 (1 x 4 x 6, voir world-parts.js) dans l'ouverture ; sans lui, ancienne porte de 5 rangées avec vantail ouvert.
  const frameKey='FRAME:60596:'+(doorSouth?'S':'N'),useFrame=courses>=6&&shapeOk(frameKey),doorH=useFrame?6:Math.min(5,courses-1);
  const doorHalf=2,st=houseStyle(x0,z0,wallC,roof),plan=cityRoofPlan(x0,z0,w,d),floors=Math.max(1,Math.round(courses/S)),m=w>>1;
  // sol intérieur + seuil devant la porte (franchir la marche sans sauter)
  const floorC=CITY_FLOORS[Math.floor(k*CITY_FLOORS.length)%CITY_FLOORS.length];
  if(bare)cityPlatesInto(x0+1,z0+1,w-2,d-2,base,floorC,put);   // coque vide seulement : sinon le sol (tuiles lisses) est posé par houseInterior()
  // (plus de plaque de seuil au pas de la porte : l'encadrement de porte suffit)
  // ---- fenêtres : mêmes positions à chaque étage, une fenêtre centrée au-dessus de la porte ----
  const frontW=houseWindows(w,true,6),backW=houseWindows(w,false,8),sideW=houseWindows(d-2,false,st.sideGap);
  const frontUp=frontW.concat([m-2]);
  const wallDef={
    N:{L:w,dir:'-z',door:!doorSouth,wins:!doorSouth?frontW:backW,up:!doorSouth?frontUp:backW,corners:true,lens:lensX},
    S:{L:w,dir:'+z',door:doorSouth,wins:doorSouth?frontW:backW,up:doorSouth?frontUp:backW,corners:true,lens:lensX},
    W:{L:d-2,dir:'-x',door:false,wins:sideW,up:sideW,corners:false,lens:lensZ},
    E:{L:d-2,dir:'+x',door:false,wins:sideW,up:sideW,corners:false,lens:lensZ}
  };
  const pmOf=c=>st.mason==='none'?0:st.mason==='scatter'?.3:st.mason==='ground'?(c<S?.9:0):st.mason==='bands'?(c%2?.9:0):.88;
  const mk=(id,wins,extra)=>{
    const wd=wallDef[id];
    return Object.assign({wallC,trim:st.trim,jamb:st.shutters?st.accent:st.trim,st,wins,door:wd.door,doorH,corners:wd.corners,lens:wd.lens,
      shape:shapeOk('MASON:'+wd.dir)?'MASON:'+wd.dir:null,pm:pmOf,plinthPm:(st.mason==='none'||st.mason==='bands')?0:.85,
      salt:(x0*7+z0*13+id.charCodeAt(0)*101)|0},extra);
  };
  const emit=(id,y,list)=>list.forEach(p=>{
    if(id==='N'||id==='S')put(p[1],1,H,x0+p[0]+p[1]/2,y,id==='N'?z0+.5:z0+d-.5,p[2],p[3]||null);
    else put(1,p[1],H,id==='W'?x0+.5:x0+w-.5,y,z0+1+p[0]+p[1]/2,p[2],p[3]||null);
  });
  // Fenêtres : le même cadre 60594 (4 de large, 3 rangées) que les immeubles. Sans ce modèle, anciennes vitres.
  const frameOf=id=>id==='N'||id==='S'?'4x1x'+(3*H):'1x4x'+(3*H),frames=shapeOk('4x1x'+(3*H))&&shapeOk('1x4x'+(3*H));
  const emitFrames=(id,y,wins)=>wins.forEach(g=>{
    if(id==='N'||id==='S')put(4,1,3*H,x0+g+2,y,id==='N'?z0+.5:z0+d-.5,st.trim,frameOf(id));
    else put(1,4,3*H,id==='W'?x0+.5:x0+w-.5,y,z0+1+g+2,st.trim,frameOf(id));
  });
  for(let c=0;c<courses;c++){
    const storey=Math.floor(c/S),r=c%S,last=c===courses-1,baseRow=c===0||last||(r===0&&c>0);
    // fenêtres : appui, 3 rangées d'ouverture, linteau (S-2) à la hauteur du linteau de la porte ; une rangée de mur au-dessus
    const lint=S-2,first=frames?lint-3:2,fits=storey*S+lint<courses-1;
    const rr=baseRow||!fits?0:r===first-1?1:(r>=first&&r<lint)?2:r===lint?4:0;
    for(const id of ['N','S','W','E']){
      const wd=wallDef[id],wins=storey>0?wd.up:wd.wins,o=mk(id,wins,{frames});
      emit(id,base+c*H,houseRow(wd.L,c,rr,baseRow,o,[]));
      if(frames&&rr===2&&r===first)emitFrames(id,base+c*H,wins);
    }
  }
  // ---- porte : encadrement 60596 posé dans le mur (sans plaque de seuil) ----
  if(useFrame){
    const fz=doorSouth?z0+d-.5:z0+.5;
    put(4,1,6*H,x0+m,base,fz,st.doorC,frameKey);   // seule pièce au pas de la porte : plus de plaques de seuil devant / sous l'ouverture
  }
  // ---- repli sans encadrement : vantail ouvert plaqué contre la façade, côté alterné ----
  else if(doorH>=4&&hasBrickGeo(4,1,H)){
    const lx=x0+m+(st.leaf>0?5:-5),lz=doorSouth?z0+d+.5:z0-.5;
    for(let c=0;c<doorH;c++)put(4,1,H,lx,base+c*H,lz,st.doorC,null);
  }
  // ---- intérieur : plan en pièces, sols lisses, escaliers, dalles d'étage, mobilier (houseInterior, ci-dessus) ----
  if(!bare){
    try{houseInterior({x0,z0,w,d,base,floors,S,doorSouth,wallC,st,floorC,frontUp,backW,sideW},put);}
    catch(e){console.error('[Intérieur] génération impossible :',e);cityPlatesInto(x0+1,z0+1,w-2,d-2,base,floorC,put);}
  }
  // ---- plafond (couleur des bordures : forme une ligne de corniche) puis toit ----
  const yr=base+courses*H;
  cityPlatesInto(x0,z0,w,d,yr,st.trim,put);
  houseRoof(x0,z0,w,d,yr+P,courses,plan,roof,st,wallC,wallDef,mk,emit,put,frames,emitFrames);
}
function houseRoof(x0,z0,w,d,y0,courses,plan,roofC,st,wallC,wallDef,mk,emit,put,frames,emitFrames){
  const o=1,{alongX,span,len,J}=plan,Dt=span+2*o,Lr=len+2*o;
  const lat0=(alongX?x0:z0)-o,acr0=(alongX?z0:x0)-o;
  const widths=[4,3,2,1].filter(n=>['+x','-x','+z','-z'].every(dir=>shapeOk('ROOF:'+ROOF_FILES[n]+':'+dir)));
  if(!widths.length||J<1){   // repli : pas de pentes chargées → plaques étagées (4 marches de 3 tenons)
    let y=y0;for(let s=0;s<5;s++){const ins=3*s,ww=w-2*ins,dd=d-2*ins;if(ww<6||dd<6)break;cityPlatesInto(x0+ins,z0+ins,ww,dd,y,roofC,put);y+=P;}
    return;
  }
  const place=(lat,wl,u0,dir,y,col)=>{   // pente de largeur wl, posée à `lat` le long du faîtage et à `u0` en travers
    const key='ROOF:'+ROOF_FILES[wl]+':'+dir,latC=lat0+lat+wl/2,acrC=acr0+u0+1;
    if(alongX)put(wl,2,H,latC,y,acrC,col,key);else put(2,wl,H,acrC,y,latC,col,key);
  };
  for(let j=0;j<J;j++){
    const y=y0+j*H,sA=2*j,sB=Dt-2*j-2;
    for(const [u0,dir] of [[sA,alongX?'-z':'-x'],[sB,alongX?'+z':'+x']]){
      let pos=0;
      if(j&1&&widths.includes(2)&&Lr>=6){   // joints décalés : une rangée sur deux commence par une pente de 2
        place(pos,2,u0,dir,y,hsh(pos*3+j,u0,seed+5500)<.22?st.roofB:roofC);pos+=2;
      }
      while(pos<Lr){
        const rem=Lr-pos,wl=widths.find(n=>n<=rem)||1;
        if(!widths.includes(wl))break;
        place(pos,wl,u0,dir,y,hsh(pos*3+j,u0+wl,seed+5500)<.22?st.roofB:roofC);pos+=wl;
      }
    }
  }
  // faîtage : tuiles lisses sur la crête (ou plaques si les tuiles manquent)
  const yTop=y0+J*H,capA=2*J-1,capB=Dt-2*J+1;
  for(let u=capA;u<capB;u++){
    let pos=0;
    while(pos<Lr){
      const rem=Lr-pos,n=[8,6,4,2,1].find(l=>l<=rem&&(hasBrickGeo(l,1,P)||shapeOk('TILE:'+l+'x1')));if(!n)break;
      const tile=alongX?'TILE:'+n+'x1':'TILE:1x'+n,shape=shapeOk(tile)?tile:null,latC=lat0+pos+n/2,acrC=acr0+u+.5;
      if(alongX)put(n,1,P,latC,yTop,acrC,st.cap,shape);else put(1,n,P,acrC,yTop,latC,st.cap,shape);
      pos+=n;
    }
  }
  // cheminée posée sur la crête
  if(st.chimney&&Lr>=16&&hasBrickGeo(2,2,H)){
    const latC=lat0+2*Math.round(Lr*st.chimneyAt/2),acrC=acr0+Dt/2,yb=yTop+P;
    for(let q=0;q<st.chimneyH;q++){if(alongX)put(2,2,H,latC,yb+q*H,acrC,st.chimneyC,null);else put(2,2,H,acrC,yb+q*H,latC,st.chimneyC,null);}
    if(hasBrickGeo(2,2,P)){const yc=yb+st.chimneyH*H;if(alongX)put(2,2,P,latC,yc,acrC,st.cap,null);else put(2,2,P,acrC,yc,latC,st.cap,null);}
  }
  // pignons : triangle de briques entre les deux plans de pente, avec un œil-de-bœuf
  const gables=alongX?['W','E']:['N','S'];
  for(let j=0;j<J;j++){
    const lim=alongX?[2*j,d-2*j-2]:[2*j+1,w-2*j-1];
    if(lim[1]-lim[0]<2)break;
    // pignon : appui (j=1), cadre (j=2 à 4), linteau (j=5) ; il faut un pignon assez large pour contenir le tout
    const span=alongX?d-2:w,win=st.gableWin&&(frames?span>=30&&j>=1&&j<=5:span>=26&&j>=1&&j<=4),rr=!win?0:!frames?j:j===1?1:j<=4?2:4;
    for(const id of gables){
      const wd=wallDef[id],gw=win?[wd.L/2-2]:[];
      const oo=mk(id,gw,{frames,corners:false,door:false,pm:c=>st.mason==='none'||st.mason==='bands'||st.mason==='ground'?0:.3});
      emit(id,y0+j*H,houseRow(wd.L,courses+j,rr,false,oo,[],lim));
      if(frames&&win&&j===2)emitFrames(id,y0+j*H,gw);
    }
  }
}
function buildCityBrickBuilding(lot,tier=0){
  collectBuilding(lot.x0-HALF,lot.z0-HALF,lot.w,lot.d,CITY_LEVEL*P,lot.courses,lot.wall,lot.roof,lot.kind,lot.k,
    (w,d,h,x,y,z,col,shape)=>cityAddBrick(w,d,h,x,y,z,col,tier,shape),lot.doorSouth,!LOD_TIERS[tier].interior);   // coque vide là où rien ne se voit à travers les vitres (voir LOD_TIERS)
}
// Environnement fourni à props.js : tout ce qu'il doit savoir du monde, sans accès direct à ses variables.
function cityPropsEnv(){
  return{HALF,CS,pitch:CITY_PITCH,hw:CITY_HW,ch:CITY_CH,block:CITY_BLOCK,level:CITY_LEVEL,H,P,has:hasBrickGeo,plates:cityPlatesInto,off:cityOff,
    hash:(a,b,k)=>hsh(a,b,seed+k),lots:cityLots,
    walk:CITY_WALK_LEVEL,roadKind:(ix,iz)=>{const k=cityRoadKind(ix,iz,cellL(ix,iz));return k===5?2:k;},   // 5 (trottoir intérieur) reste « trottoir » (2) pour props.js
    curb:CITY_CURB,sidewalkInfo:citySidewalkInfo,
    sidewalk:(ix,iz)=>{const L=cellL(ix,iz);if(L!==CITY_WALK_LEVEL)return false;const k=cityRoadKind(ix,iz,L);return k===2||k===5;},
    ground:(c,ix,iz)=>{const L=cellL(ix,iz);if(L!==CITY_LEVEL)return false;const wx=ix-HALF+.5,wz=iz-HALF+.5,ci=cityInfo(wx,wz);
      return!!ci&&ci.gx===c.gx&&ci.gz===c.gz&&Math.hypot(wx-c.cx,wz-c.cz)<=c.radius*.9&&cityRoadKind(ix,iz,L)===0;}};
}
function buildCityBricks(cx,cz,tier=0){   // tous les LOD : seules les pièces et leur résolution changent
  const list=chunkCities(cx,cz);if(!list.length)return;
  const env=cityPropsEnv(),putDecor=(w,d,h,x,y,z,col,shape)=>cityAddBrick(w,d,h,x,y,z,col,tier,shape,true),putBuilding=(w,d,h,x,y,z,col,shape)=>cityAddBrick(w,d,h,x,y,z,col,tier,shape,false);
  if(LOD_TIERS[tier].props&&window.BrickProps&&BrickProps.cityDecor){
    for(const c of list){try{BrickProps.cityDecor(env,c,cx,cz,tier,putDecor);}catch(e){console.error('[Décor de ville] erreur :',e);}}
  }
  const sx=cx*CS,sz=cz*CS;
  for(const c of list){
    const cix=c.cx+HALF,ciz=c.cz+HALF;
    const bi0=Math.floor((sx-cix)/CITY_PITCH)-1,bi1=Math.floor((sx+CS-cix)/CITY_PITCH)+1,bj0=Math.floor((sz-ciz)/CITY_PITCH)-1,bj1=Math.floor((sz+CS-ciz)/CITY_PITCH)+1;
    for(let bj=bj0;bj<=bj1;bj++)for(let bi=bi0;bi<=bi1;bi++)for(const lot of cityLots(c,bi,bj)){
      const mx=lot.x0+lot.w/2,mz=lot.z0+lot.d/2;
      if(mx<sx||mx>=sx+CS||mz<sz||mz>=sz+CS)continue;
      if(lot.shop!==undefined){const x=lot.x0-HALF,z=lot.z0-HALF;(window.BrickShops=window.BrickShops||new Map()).set(x+','+z,lot.shop);
        (window.BrickAisles=window.BrickAisles||new Map()).set(x+','+z,{x:x+lot.w/2,z:z+lot.d/2,y:CITY_LEVEL*P});}
      buildCityBrickBuilding(lot,tier);cityAwning(lot,tier);
    }
  }
}
// Vrai sur la chaussée hors passage piéton (bandes claires ET intervalles).
function cityJaywalk(wx,wz){
  const c=cityInfo(wx,wz);if(!c||!cityRoadAt(wx,wz))return false;
  const [u,v]=cityUnwarp(Math.floor(wx+HALF)-(c.cx+HALF),Math.floor(wz+HALF)-(c.cz+HALF)),h=CITY_PITCH/2,m=t=>((t+h)%CITY_PITCH+CITY_PITCH)%CITY_PITCH-h;
  const a=m(u),b=m(v),road=t=>t>=-CITY_CH&&t<CITY_CH,cross=t=>(t>=CITY_HW&&t<CITY_WALK)||(t>=-CITY_WALK&&t<-CITY_HW);
  if(!road(a)&&!road(b))return false;                       // trottoir
  return !((road(a)&&cross(b))||(road(b)&&cross(a)));
}
window.BrickCities=Object.freeze({jaywalk:cityJaywalk,inCity:(x,z)=>!!cityInfo(x,z),isRoad:cityRoadAt,
  warp:(city,x,z)=>{const p=cityWarp(city,x-city.cx,z-city.cz);return [city.cx+p[0],city.cz+p[1]];}});
window.BrickWorldRefreshDecor=()=>{
  extensionChunks.forEach(c=>{c.dead=true;if(c.root)c.root.visible=false;for(const m of c.meshes)if(m)m.visible=false;for(const m of c.batches)if(m)m.visible=false;disposeQueue.push(c);});
  extensionChunks.clear();chunkQueue=[];objectQueue=[];decorQueue=[];extCenter.x=NaN;syncExtensionChunks(true);
};

// Pose une liste de pièces : niveau 0 → vraies briques (collisions, recouvrement vérifié) ; niveaux lointains → mêmes pièces allégées, même contrôle du relief.
const pieceOk=a=>a[6]===GLASS_ID||(typeof a[8]==='string'?!!geoCache[a[8]]:hasBrickGeo(a[0],a[1],a[2]));
function placeDecor(chunk,list,noCam,checkTerrain){
  if(chunk.tier===0){tryBuild(list,noCam);return;}
  for(const a of list)if(!pieceOk(a)||(checkTerrain&&a[4]<terrMax(a[3]-a[0]/2,a[5]-a[1]/2,a[0],a[1])-.001))return;   // tout ou rien, comme tryBuild()
  for(const a of list)addFarPiece(a[0],a[1],a[2],a[3],a[4],a[5],a[6],a[8]||false);
}
function decorateChunk(cx,cz,chunk){   // arbres, décor de départ et cactus : même code à tous les niveaux (niveau 0 : file decorQueue ; au loin : synchrone)
  if(!LOD_TIERS[chunk.tier].objects)return;
  if(isStartingChunk(cx,cz)){
    buildStartDecor(cx,cz,chunk);return;
  }
  const sx=cx*CS,sz=cz*CS,lv=extLevels(cx,cz);
  for(let z=4;z<CS-4;z++)for(let x=4;x<CS-4;x++){
    const ix=sx+x,iz=sz+z,roll=hsh(ix,iz,seed+101);
    if(roll>=.04)continue;
    const L=lv[z*CS+x];if(L<1||isSlopeCell(ix,iz))continue;   // pas de décor sur une pente
    const type=terrainType(ix,iz,L),top=L*P,wx=ix-HALF+.5,wz=iz-HALF+.5,mo=climateAt(wx,wz).moisture;let list=null;
    if(cityInfo(wx,wz))continue;
    if(type===0&&L>=2&&L<=9&&roll<(mo>.5?.004:mo>.38?.002:.0005)){
      const leaf=hsh(ix,iz,seed+102)<.6?G.leafLight:G.leafDark,trunk=G.trunk;
      const height=6+Math.floor(hsh(ix,iz,seed+103)*3);
      list=treeBricks(wx,top,wz,height,leaf,trunk);
    }else if(type===1&&mo<.46&&L<=9&&roll<.04){
      const n=2+Math.floor(hsh(ix,iz,seed+104)*3);list=[];
      for(let k=0;k<n;k++)list.push([1,1,H,wx,top+k*H,wz,G.cactus]);
    }
    if(list)placeDecor(chunk,list,true,true);
  }
}
// Libère un lot instancié (coquille de géométrie partagée : seul le VAO est libéré) ou un maillage fusionné (géométrie propre).
function disposeBatch(m){aoDisposeLow(m);if(m.parent)m.parent.remove(m);else scene.remove(m);const g=m.geometry;if(g){if(g.userData&&g.userData.shell){g.attributes={};g.index=null;}g.dispose();}if(m.dispose)m.dispose();}
const disposePart=m=>m.isInstancedMesh?disposeBatch(m):disposeMesh(m);
function clearExtensionChunk(chunk){
  chunk.dead=true;chunk.clearing=true;
  if(chunk.batches){chunk.batches.forEach(disposeBatch);chunk.batches.length=0;}
  if(chunk.heldDecor){chunk.heldDecor.forEach(disposePart);chunk.heldDecor=null;}   // décor de l'ancien niveau, jamais remplacé
  chunk.bricks.slice().forEach(removeBrick);
  if(chunk.meshes.slopeCells){chunk.meshes.slopeCells.forEach(([k,a])=>{if(slopeSurface.get(k)===a)slopeSurface.delete(k);});chunk.meshes.slopeCells=null;}
  chunk.meshes.forEach(disposeMesh);chunk.meshes.length=0;
  if(chunk.root&&chunk.root.parent)chunk.root.parent.remove(chunk.root);
}
function createExtensionChunk(cx,cz,tier){
  const T=LOD_TIERS[tier],root=new THREE.Group();
  root.matrixAutoUpdate=false;root.userData.__brickChunkRoot=true;
  const chunk={cx,cz,tier,lod:T.name,root,meshes:[],bricks:[],pending:[],batches:[],dead:false,clearing:false,richCity:tier<=1,farItems:tier>=2?[]:null,decorParts:null,heldDecor:null,needsObjects:!!T.objects};
  activeChunkBuild=chunk;
  try{if(tier===0)makeDetailedChunk(cx,cz,chunk);else makeFarBrickChunk(cx,cz,chunk,T.step);}
  finally{activeChunkBuild=null;}
  updateChunkBounds(chunk);
  scene.add(root);root.matrixWorldNeedsUpdate=false;   // matrices des enfants déjà calculées lors de leur ajout au root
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
  const fx=extCenter.fx,fz=extCenter.fz,span=Math.ceil(STREAM_RADIUS+LOD_HYST)+1,desired=new Map();
  for(let dz=-span;dz<=span;dz++)for(let dx=-span;dx<=span;dx++){
    const cx=extCenter.x+dx,cz=extCenter.z+dz;
    const key=cx+','+cz,cur=extensionChunks.get(key),d=Math.hypot(cx+.5-fx,cz+.5-fz);
    if(d>STREAM_RADIUS+(cur?LOD_HYST:0))continue;
    const tier=lodTier(d,cur?cur.tier:-1);
    desired.set(key,{cx,cz,tier,lod:LOD_TIERS[tier].name,distance:d});
  }
  extensionChunks.forEach((chunk,key)=>{
    if(!desired.has(key)){extensionChunks.delete(key);chunk.dead=true;if(chunk.root)chunk.root.visible=false;for(const m of chunk.meshes)if(m)m.visible=false;for(const m of chunk.batches)if(m)m.visible=false;disposeQueue.push(chunk);}   // libération étalée sur plusieurs images
  });
  const streamDir=cam.getWorldDirection(_chunkV0);streamDir.y=0;
  const streamLen=Math.hypot(streamDir.x,streamDir.z)||1,sdx=streamDir.x/streamLen,sdz=streamDir.z/streamLen;
  chunkQueue=Array.from(desired.entries()).filter(e=>{const c=extensionChunks.get(e[0]);return !c||c.tier!==e[1].tier;})
    .map(e=>({key:e[0],...e[1]})).sort((a,b)=>{
      const ax=a.cx*CS-HALF+CS/2-pl.x,az=a.cz*CS-HALF+CS/2-pl.z,bx=b.cx*CS-HALF+CS/2-pl.x,bz=b.cz*CS-HALF+CS/2-pl.z;
      const as=a.distance-3*(ax*sdx+az*sdz)/(Math.hypot(ax,az)||1),bs=b.distance-3*(bx*sdx+bz*sdz)/(Math.hypot(bx,bz)||1);
      return as-bs;
    });
  syncPlacedBricks(desired);
}
// Exécute les tâches de streaming dans un budget de temps (ms) par image — au moins une tâche par appel.
function processChunkQueue(ms){
  if(!worldReady)return;
  const t0=performance.now(),limit=ms==null?2.2:Math.max(0,ms);
  // Une image déjà lente ne doit pas recevoir un nouveau travail de streaming.
  if(limit<=0)return;
  const markTask=(kind,job,start)=>{
    const elapsed=performance.now()-start;
    window.__brickLastChunkTask={kind,ms:elapsed,key:job&&job.key||'',tier:job&&job.tier!=null?job.tier:-1};
  };
  if(disposeQueue.length&&performance.now()-t0<Math.min(.35,limit*.18)){
    const old=disposeQueue.shift(),ts=performance.now();clearExtensionChunk(old);markTask('libération',old,ts);
  }
  let waterSteps=0;
  while(waterQueue.length&&waterSteps<1&&performance.now()-t0<Math.min(.35,limit*.18)){
    const w=waterQueue.shift(),ts=performance.now();waterMaskStep(w);markTask('masque eau',w.job,ts);waterSteps++;
  }
  let stages=0;
  // Une seule étape de génération par image : les anciennes boucles pouvaient enchaîner jusqu'à
  // quatre constructions synchrones et provoquer des pics de 50–100 ms pendant les déplacements.
  while(stages<1&&performance.now()-t0<limit){
    if(objectQueue.length){
      const j=objectQueue.shift(),chunk=j.chunk;
      if(chunk.dead||extensionChunks.get(j.key)!==chunk)continue;
      activeChunkBuild=chunk;const ts=performance.now();
      try{buildCityBricks(chunk.cx,chunk.cz,chunk.tier);flushChunkBatches(chunk);flushFarItems(chunk);}
      finally{activeChunkBuild=null;}
      markTask('objets',j,ts);
      updateChunkBounds(chunk);
      chunk.needsObjects=false;chunk.decorStart={batches:chunk.batches.length,meshes:chunk.meshes.length};
      decorQueue.push(j);stages++;continue;
    }
    if(decorQueue.length){
      const j=decorQueue.shift(),chunk=j.chunk;
      if(chunk.dead||extensionChunks.get(j.key)!==chunk)continue;
      activeChunkBuild=chunk;const ts=performance.now();
      try{decorateChunk(chunk.cx,chunk.cz,chunk);flushChunkBatches(chunk);flushFarItems(chunk);}
      finally{activeChunkBuild=null;}
      markTask('décor',j,ts);
      if(chunk.tier>0){
        const b0=chunk.decorStart?chunk.decorStart.batches:0,m0=chunk.decorStart?chunk.decorStart.meshes:0;
        chunk.decorParts=chunk.batches.slice(b0).concat(chunk.meshes.slice(m0));
      }
      chunk.decorStart=null;
      if(chunk.heldDecor){chunk.heldDecor.forEach(disposePart);chunk.heldDecor=null;}
      updateChunkBounds(chunk);
      stages++;continue;
    }
    if(chunkQueue.length){
      const job=chunkQueue.shift(),old=extensionChunks.get(job.key);
      if(old&&old.tier===job.tier)continue;
      const ts=performance.now(),chunk=createExtensionChunk(job.cx,job.cz,job.tier);
      markTask('terrain',job,ts);
      extensionChunks.set(job.key,chunk);
      if(old){
        if(job.tier===0&&old.decorParts&&old.decorParts.length){
          for(const m of old.decorParts){const arr=old.batches.includes(m)?old.batches:old.meshes,i=arr.indexOf(m);if(i>=0)arr.splice(i,1);}
          chunk.heldDecor=old.decorParts;old.decorParts=null;
          for(const m of chunk.heldDecor){chunk.root.add(m);m.updateMatrixWorld(true);}
          updateChunkBounds(chunk);
        }
        for(const m of old.meshes)if(m)m.visible=false;
        for(const m of old.batches)if(m)m.visible=false;
        old.dead=true;if(old.root)old.root.visible=false;disposeQueue.push(old);
      }
      if(chunk.needsObjects)objectQueue.push({key:job.key,chunk});
      stages++;continue;
    }
    break;
  }
}
// Outils de pose : une pièce n'est posée que si elle n'entre ni dans le relief ni dans une autre pièce
function terrMax(x0,z0,w,d){let m=0;
  for(let ix=Math.floor(x0+HALF+.001);ix<Math.ceil(x0+w+HALF-.001);ix++)for(let iz=Math.floor(z0+HALF+.001);iz<Math.ceil(z0+d+HALF-.001);iz++){
    const L=cellL(ix,iz);if(L<1)return Infinity;m=Math.max(m,cellTopMax(ix,iz));}
  return m;}
const fits=(w,d,h,cx,y,cz)=>y>=terrMax(cx-w/2,cz-d/2,w,d)-.001&&!bricksNear(cx-w/2,cz-d/2,cx+w/2,cz+d/2).some(b=>overlap({x:cx,y,z:cz,w,d,h},b));
function removeBrick(b){
  const owner=b.chunkOwner;
  if(b.pend){   // pièce instanciée : on la rend invisible (matrice nulle) au lieu de retirer un objet de la scène
    const p=b.pend;p.dead=true;b.pend=null;
    if(p.inst&&!(owner&&owner.clearing)){p.inst.setMatrixAt(p.index,ZERO_M);p.inst.instanceMatrix.needsUpdate=true;}
  }else{
    if(b.g.parent)b.g.parent.remove(b.g);else scene.remove(b.g);b.g.traverse(o=>{if(o.isMesh&&o.material&&!o.material.userData.shared)o.material.dispose();});
  }
  const i=bricks[b.idx]===b?b.idx:bricks.indexOf(b);
  if(i>=0){const last=bricks.pop();if(last!==b){bricks[i]=last;last.idx=i;}}   // retrait en O(1) (l'ordre n'a pas d'importance)
  if(!b.noGrid)gridRemove(b);
  if(owner){b.chunkOwner=null;if(!owner.clearing){const j=owner.bricks.indexOf(b);if(j>=0)owner.bricks.splice(j,1);}}   // chunk en cours de libération : pas de recherche O(n) par brique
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
function tryBuild(list,noCameraCollision){const added=[];
  for(const a of list){if(!(a[6]===GLASS_ID||(typeof a[8]==='string'?!!geoCache[a[8]]:hasBrickGeo(a[0],a[1],a[2])))||!fits(a[0],a[1],a[2],a[3],a[4],a[5])){added.forEach(removeBrick);return false;}added.push(addBrick(a[0],a[1],a[2],a[3],a[4],a[5],a[6],a[7],a[8],false,noCameraCollision));}
  return true;}
const markOcc=(ix,iz,r)=>{for(let z=iz-r;z<=iz+r;z++)for(let x=ix-r;x<=ix+r;x++)if(x>=0&&z>=0&&x<GN&&z<GN)occ[z*GN+x]=1;};

function buildHouse(x0,z0,y0,wc,rc,W=40,D=40,floors=1){   // maison de W x D tenons (intérieur (W-2) x (D-2) : 36-44) : voir collectHouse()
  const L=[];
  collectBuilding(x0,z0,W,D,y0,floors*HOUSE_STOREY,wc,rc,2,.7,(w,d,h,x,y,z,col,shape)=>L.push([w,d,h,x,y,z,col,null,shape||false]));
  if(tryBuild(L))return true;
  L.length=0;   // repli : coque vide si un meuble gêne un relief ou une autre pièce
  collectBuilding(x0,z0,W,D,y0,floors*HOUSE_STOREY,wc,rc,2,.7,(w,d,h,x,y,z,col,shape)=>L.push([w,d,h,x,y,z,col,null,shape||false]),undefined,true);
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
    if(ok&&mx-mn<=(w>=24?6:4))return{ix,iz,L:Math.round((mn+mx)/2)};}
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
  worldReady=false;waterFar.visible=false;waterMaskReset();
  extensionChunks.forEach(c=>{c.dead=true;if(c.root)c.root.visible=false;for(const m of c.meshes)if(m)m.visible=false;for(const m of c.batches)if(m)m.visible=false;disposeQueue.push(c);});
  extensionChunks.clear();
  chunkQueue=[];objectQueue=[];decorQueue=[];waterQueue=[];extCenter.x=NaN;waterCenter.x=NaN;resetLevelCache(false);
  startDecor.clear();seed=newSeed;rs=seed;climateCache.clear();bricks.slice().forEach(removeBrick);placedBricks.clear();placedVersion++;occ.fill(0);genTerrain();
  const lock=new Uint8Array(GN*GN),wallC=CITY_HOUSE_WALLS,roofC=Palette.lists.roofs,hs=[];
  const nh=1+Math.floor(rnd()*2),ev2=v=>2*Math.floor(v/2);
  for(let h=0;h<nh;h++){
    // intérieur réaliste (36-44 tenons) ; si le relief ne laisse pas assez de place, on essaie des maisons un peu plus petites
    const W0=ev2(38+rnd()*8),D0=ev2(38+rnd()*8);let sp=null,W=W0,D=D0;
    for(const [w,d] of [[W0,D0],[38,38],[36,36]]){sp=flatSpot(w,d,3);if(sp){W=w;D=d;break;}}
    if(!sp)break;
    for(let z=sp.iz-3;z<sp.iz+D+3;z++)for(let x=sp.ix-3;x<sp.ix+W+3;x++){Lv[z*GN+x]=sp.L;occ[z*GN+x]=1;lock[z*GN+x]=1;}
    relax(lock);   // terrassement + rampes
    hs.push([sp.ix-HALF,sp.iz-HALF,sp.L*P,wallC[Math.floor(rnd()*wallC.length)],roofC[Math.floor(rnd()*roofC.length)],W,D,1+(rnd()<.3?1:0)]);}
  resetLevelCache(true);   // relief mondial déterministe : les chunks utilisent exactement les mêmes champs
  pickSpawn();classify();
  // Chaque structure est construite pour valider les chevauchements, mémorisée par chunk, puis tout est retiré en fin de génération.
  const record=mark=>{const bs=bricks.slice(mark);if(!bs.length)return;const key=chunkKeyForWorld(bs[0].x,bs[0].z);let l=startDecor.get(key);if(!l)startDecor.set(key,l=[]);l.push(bs.map(b=>[b.w,b.d,b.h,b.x,b.y,b.z,b.color,null,b.shape||false,b.noCameraCollision]));};
  const plan=list=>{const m=bricks.length;if(!tryBuild(list,true))return false;record(m);return true;};
  hs.forEach(a=>{const m=bricks.length;if(buildHouse(a[0],a[1],a[2],a[3],a[4],a[5],a[6],a[7]))record(m);});
  liteBricks=true;   // rochers, arbres, fleurs : matériau allégé (pièces LDraw)
  let rocks=0;
  for(let t=0;t<400&&rocks<14;t++){const x=2+Math.floor(rnd()*(GN-4)),z=2+Math.floor(rnd()*(GN-4)),i=z*GN+x;
    if(Lv[i]<3||Ty[i]===1||occ[i]||isSlopeCell(x,z))continue;
    const cx=x-HALF,cz=z-HALF,y0=terrMax(cx-2,cz-2,4,4);if(!isFinite(y0))continue;
    const dx=rnd()<.5?-1:1,sz=rnd()<.5?-1:1,g=rnd()<.5?G.rockLight:G.rockDark,g2=rnd()<.5?G.rockLight:G.rockDark;
    if(plan([...brickRect(4,4,cx,cz,y0,g,true),[2,4,H,cx+dx,y0+H,cz,g2],[2,2,H,cx+dx,y0+2*H,cz+sz,g]])){rocks++;markOcc(x,z,2);}}
  let trees=0;
  for(let t=0;t<1400&&trees<55;t++){const x=Math.floor(rnd()*GN),z=Math.floor(rnd()*GN),i=z*GN+x,L=Lv[i];
    if(L<2||occ[i]||isSlopeCell(x,z))continue;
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
    if(Ty[i]!==0||L<2||L>7||occ[i]||isSlopeCell(x,z))continue;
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
    const top=L>=1?terrainSurfaceY(x,z):0;
    if(L>=1&&y<=top){
      const n=new THREE.Vector3(0,1,0);
      if(py<=top&&(pix!==ix||piz!==iz)){if(pix!==ix)n.set(pix<ix?-1:1,0,0);else n.set(0,0,piz<iz?-1:1);}
      const p=new THREE.Vector3(x,y,z);if(n.y>.5)p.y=top;
      return{t,point:p,normal:n};}
    pix=ix;piz=iz;py=y;}
  return null;
}