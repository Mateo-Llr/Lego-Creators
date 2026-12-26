// Dimensions réelles LEGO en mm, converties en "studs" (1 stud = 8 mm)
const MM=1/8, H=9.6*MM, P=3.2*MM, SR=2.4*MM, SH=1.7*MM;
// Palette LEGO et couleurs du jeu : voir palette.js (chargé avant ce fichier)
const G=Palette.game;
// Teintes affichées proches du plastique réel. La valeur de la palette reste l'identifiant (sauvegardes intactes) ; seul le rendu change.
const REAL_PLASTIC={0xD67923:0xFE8A18,0xB40000:0xC91A09,0x1E5AA8:0x0A62C4,0x91501C:0xA95500,0x469BC3:0x078BC9,0x7396C8:0x5A93DB,0xD7BA8C:0xE4CD9E,0xA5CA18:0xBBE90B};
const lin=h=>new THREE.Color(REAL_PLASTIC[h]??h).convertSRGBToLinear();
// ---------- Réglages du rendu (un seul endroit pour ajuster l'ambiance) ----------
// Objectif : le rendu des jeux LEGO (LEGO Worlds, LEGO Movie) : couleurs franches fidèles à la palette, plastique brillant,
// ombres douces et bleutées, ciel bleu vif. Repères visés pour une brique de couleur C (palette.js) :
//   dessus au soleil ≈ C · côté éclairé ≈ 85 % de C · côté à l'ombre ≈ 70 % de C (teinte un peu froide).
// sun / hemi / fill : intensités MAXIMALES (midi) du soleil, du ciel (ambiance, qui déboûche les ombres) et du contre-jour.
// exposure / knee : exposition, et seuil (0-1) au-dessus duquel les hautes lumières sont écrasées EN CONSERVANT LA TEINTE
//   (l'ancienne courbe ACES par canal délavait les couleurs vives).
// saturation : 1 = neutre, >1 = plus vif ; contrast : S léger ; split : teinte froide des ombres / chaude des lumières.
// clearcoat / envMap : brillance et reflets du plastique (trop haut : voile blanc qui délave la couleur).
// fogNear / fogFar : brume atmosphérique bleutée ; le fondu lointain masque les maillages fortement simplifiés.
const LOOK={sun:.94,hemi:.62,fill:.38,exposure:1.035,knee:.84,saturation:1.035,contrast:.12,split:.12,
  clearcoat:.12,clearcoatRoughness:.32,envMap:.18,
  fogNear:220,fogFar:780,
  skyHorizon:0xA8D9FF,skyZenith:0x1F70F2,fogDay:0xAEDDFF,
  cloudCover:.52,cloudSpeed:.18,          // nuages procéduraux (ciel) : couverture (0,45 = très nuageux · 0,52 = cumulus épars · 0,62 = quelques nuages), vitesse de dérive
  dayStart:215,   // la partie démarre à ce temps (s) du cycle de 480 s : 0 = minuit, 120 = aube, 240 = midi (soleil au zénith), 360 = crépuscule
  // Eau (shader procédural) : couleurs sRGB du bord (peu profond) → large (profond) ; chop = hauteur des vagues (pente) ; foam = intensité de l'écume du rivage
  waterShallow:0x52E0CF,waterMid:0x23A4EE,waterDeep:0x0A4DC2,waterChop:.30,waterFoam:1};
const R=.45, STEP=.45, BASE=P, HALF=48;

// Vernis brillant (clearcoat) : dans three r128 le shader des MeshPhysicalMaterial garde TOUT le code du vernis même quand clearcoat vaut 0,
// donc mettre la valeur à 0 ne coûte pas moins cher. Pour le désactiver vraiment, on retire la directive #define CLEARCOAT du shader
// (réglage « Vernis brillant » dans les paramètres). Les matériaux concernés s'enregistrent ici ; ceux créés plus tard suivent l'état courant.
// ---------- Joints entre les briques ----------
// Un léger assombrissement le long des bords de chaque pièce. BRICK_SEAM règle sa force (0 = aucun joint). Le trait s'efface
// avec la distance pour ne pas scintiller. aSeam (demi-largeur X, bas, demi-largeur Z) est ajouté aux géométries par seamed() ;
// sans lui (valeur nulle), le shader ne change rien.
const BRICK_SEAM=.22;
{const C=THREE.ShaderChunk;
  C.clipping_planes_pars_vertex+='\nattribute vec3 aSeam;varying vec3 vSeamH,vSeamP,vSeamN;';
  C.clipping_planes_vertex+='\nvSeamH=aSeam;vSeamP=position;vSeamN=normal;';
  C.clipping_planes_pars_fragment+='\nvarying vec3 vSeamH,vSeamP,vSeamN;';
  C.color_fragment+=`
  {
    vec3 sn=abs(vSeamN);float sx=vSeamH.x-abs(vSeamP.x),sz=vSeamH.z-abs(vSeamP.z),sy=vSeamP.y-vSeamH.y;
    float se=sn.y>.7?min(sx,sz):(sn.x>sn.z?min(sz,sy):min(sx,sy));   // les deux bords situés dans le plan de la face
    float sw=max(.04,fwidth(se)*1.2);
    float line=(1.-smoothstep(0.,sw,se))*clamp(2.-sw/.08,0.,1.)*step(.001,vSeamH.x);
    diffuseColor.rgb*=1.-${BRICK_SEAM.toFixed(2)}*line;
  }`;
}
function seamed(geo){
  if(geo&&!geo.attributes.aSeam){
    geo.computeBoundingBox();const b=geo.boundingBox,n=geo.attributes.position.count,a=new Float32Array(n*3);
    const hx=Math.max(-b.min.x,b.max.x),hz=Math.max(-b.min.z,b.max.z);
    for(let i=0;i<n;i++){a[3*i]=hx;a[3*i+1]=b.min.y;a[3*i+2]=hz;}
    geo.setAttribute('aSeam',new THREE.BufferAttribute(a,3));
  }
  return geo;
}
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
const cam=new THREE.PerspectiveCamera(55,1,.2,1500);
// Référence explicite pour les outils isolés (menu de construction, raycasts, etc.).
window.worldCamera=cam;
// Ciel type LEGO Worlds : zénith bleu franc, horizon clair qui rejoint la brume, disque de soleil net + halo chaud.
// Les couleurs viennent de LOOK (skyHorizon / skyZenith) ; la brume du terrain lointain (fogDay) doit rester proche de l'horizon.
const skyMat=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,fog:false,
  uniforms:{sun:{value:new THREE.Vector3(24,38,16).normalize()},night:{value:0},time:{value:0},
    horizon:{value:new THREE.Color(LOOK.skyHorizon)},zenith:{value:new THREE.Color(LOOK.skyZenith)},
    cover:{value:LOOK.cloudCover},windSpeed:{value:LOOK.cloudSpeed},warm:{value:0}},
  vertexShader:'varying vec3 v;void main(){v=normalize(position);vec3 viewDir=mat3(viewMatrix)*mat3(modelMatrix)*position;gl_Position=(projectionMatrix*vec4(viewDir,1.)).xyww;}',   // xyww : le ciel est au plan lointain, dessiné EN DERNIER : le test de profondeur épargne le shader de nuages sur tous les pixels déjà couverts par le terrain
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
const skyMesh=new THREE.Mesh(new THREE.SphereGeometry(300,32,16),skyMat);skyMesh.position.set(0,0,0);skyMesh.matrixAutoUpdate=false;skyMesh.frustumCulled=false;skyMesh.renderOrder=1000;   // dessiné en dernier (voir le vertex shader) : ne masque jamais le terrain lointain
scene.add(skyMesh);
// Reflets du ciel sur le plastique : la carte d'environnement est REGÉNÉRÉE régulièrement par app.js
// (refreshEnvironment) pour suivre le soleil, l'heure dorée et la nuit ; avant, elle restait figée sur le midi.
let envPM=null,envScene=null,envBox=null,envRT=null,envLast=0,envTimer=0;
const ENV_MIN_MS=1500;   // intervalle minimal entre deux régénérations de la carte d'environnement (voir refreshEnvironment)
try{
  envPM=new THREE.PMREMGenerator(renderer);envScene=new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100,32,16),skyMat));
  envBox=new THREE.Mesh(new THREE.PlaneGeometry(70,34),new THREE.MeshBasicMaterial({color:new THREE.Color(1.45,1.38,1.28),side:THREE.DoubleSide}));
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
const fill=new THREE.DirectionalLight(0xdde9ff,LOOK.fill);fill.position.set(-20,14,-18);scene.add(fill); // lumière de contre-jour froide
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
  if(typeof tile==='string')return geoCache[tile]||geoCache[w+'x'+d+'x'+h]||null;
  return (tile&&geoCache['TILE:'+w+'x'+d])||geoCache[w+'x'+d+'x'+h]||null;
}
// Décor des chunks éloignés (niveau ≥ 1, plus de 110 unités : un tenon fait ≤ 4 px) : même pièce LDraw, mais tenons à 8 pans et sans tubes ni parois internes,
// exactement comme le terrain de ces anneaux (leanSource 'low'). Pentes, maçonnerie, encadrement de porte, formes absentes : géométrie complète.
const farBoxCache=new Map();
function farBoxGeo(w,d,h){
  const key=w+'x'+d+'x'+h;let g=farBoxCache.get(key);
  if(!g){g=new THREE.BoxGeometry(w,h,d);g.translate(0,h/2,0);g.computeBoundingBox();g.computeBoundingSphere();farBoxCache.set(key,g);}
  return g;
}
function farShapedGeo(w,d,h,tile){
  const base=typeof tile==='string'?tile:tile?'TILE:'+w+'x'+d:w+'x'+d+'x'+h;
  const full=geoCache[base]||geoCache[w+'x'+d+'x'+h];
  // Les grands volumes de ville ne correspondent pas à une pièce LDraw unique.
  // Un volume simple les garde visibles dans les LoD distants au lieu de les supprimer.
  if(!full)return farBoxGeo(w,d,h);
  if(base.startsWith('LEAN:')||!canLean(base)||geoCache[base]!==full)return full;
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
    // Au loin, les tenons restent lisibles comme reliefs, mais quatre pans suffisent.
    // La géométrie low est utilisée par les chunks distants et évite ici la moitié
    // des faces de tenon par rapport à l'ancien anneau à huit pans.
    const yt=bb.max.y,SEG=4;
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
// Liste BLANCHE de l'allègement : seules les formes pleines (tuiles, plaques, briques) peuvent perdre leurs faces intérieures.
// Tout le reste (fenêtres, cadres, pentes, relief, formes importées) garde sa géométrie complète.
function canLean(key){
  const x=/^(?:F:)?(?:LEAN:\w+:)?(?:TILE:\d+x\d+|\d+x\d+x([\d.]+))$/.exec(key);
  return !!x&&(x[1]===undefined||Number(x[1])<=H+1e-6);   // hauteur > 1 brique : fenêtre 60594 (creuse)
}
function leanSource(key,mode){
  if(key.startsWith('SLOPE:')||key.startsWith('ROOF:')||key.startsWith('MASON:'))return geoCache[key]||null;   // pentes : géométrie complète (le dessus n'est pas plat, buildLean ne s'applique pas)
  // Formes importées (« SPEC: », « FRAME: », avec ou sans « F: ») : buildLean supposerait une brique pleine et supprimerait leurs faces intérieures.
  if(!canLean(key))return geoCache[key.replace(/^F:/,'')]||null;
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
  if(!geoCache[base]||base.startsWith('LEAN:')||!canLean(base))return shape||null;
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
  g.setAttribute('position',src.attributes.position);g.setAttribute('normal',src.attributes.normal);g.setAttribute('aSeam',seamed(src).attributes.aSeam);
  if(src.index)g.setIndex(src.index);
  g.boundingSphere=sphere.clone();g.userData.shell=true;return g;
}
const liteMats={};
function liteMat(color){return liteMats[color]||(liteMats[color]=Object.assign(new THREE.MeshStandardMaterial({color:lin(color),roughness:.54,envMapIntensity:LOOK.envMap}),{userData:{shared:true}}));}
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
  return richChunkMats[color]||(richChunkMats[color]=Object.assign(coatPatch(new THREE.MeshPhysicalMaterial({color:lin(color),roughness:.5,clearcoat:LOOK.clearcoat,clearcoatRoughness:LOOK.clearcoatRoughness,envMapIntensity:LOOK.envMap})),{userData:{shared:true}}));
}
// Variantes à COULEUR PAR INSTANCE du décor : un seul matériau blanc pour toutes les briques, la couleur est portée par l'instance (même calcul que le terrain :
// diffuse = blanc × couleur linéaire de l'instance = exactement la couleur qu'avait le matériau d'une couleur donnée). Avant : une brique « 2x4 rouge » et une « 2x4 bleue »
// étaient deux groupes, donc deux appels de dessin (x3 avec les ombres et les normales du SSAO) ; maintenant toutes les « 2x4 » du chunk tiennent en un seul.
function liteMatShared(){return liteMats.shared||(liteMats.shared=Object.assign(new THREE.MeshStandardMaterial({color:0xffffff,roughness:.54,envMapIntensity:LOOK.envMap}),{userData:{shared:true}}));}
function richChunkMatShared(){return richChunkMats.shared||(richChunkMats.shared=Object.assign(coatPatch(new THREE.MeshPhysicalMaterial({color:0xffffff,roughness:.5,clearcoat:LOOK.clearcoat,clearcoatRoughness:LOOK.clearcoatRoughness,envMapIntensity:LOOK.envMap})),{userData:{shared:true}}));}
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
  const g=new THREE.Group(),geo=seamed(shapedGeo(w,d,h,tile)||farBoxGeo(w,d,h));
  if(color===GLASS_ID){const b=new THREE.Mesh(paneGeo(w,d,h),glassMat());b.matrixAutoUpdate=false;g.add(b);return g;}
  if(color===LAMP_ID&&geo){const b=new THREE.Mesh(geo,lampMat());b.castShadow=true;b.matrixAutoUpdate=false;g.add(b);return g;}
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
    m=new THREE.MeshPhysicalMaterial({color:lin(color),roughness:.5,clearcoat:LOOK.clearcoat,clearcoatRoughness:LOOK.clearcoatRoughness,envMapIntensity:LOOK.envMap,transparent:!!ghost,opacity:ghost?.55:1});
  }
  const b=new THREE.Mesh(geo,m);
  const glass=!!(m.userData&&m.userData.glass);
  b.castShadow=!glass;b.receiveShadow=!glass;
  if(glass)b.renderOrder=3;
  g.add(b);
  return g;
}const bricks=[];
// Grille spatiale : collisions, pose et génération n'examinent plus que les pièces voisines (avant : toutes les pièces, plusieurs fois par image)
const BRICK_CELL=4,brickGrid=new Map(),bgKey=(i,j)=>(i+4096)*8192+(j+4096);let brickStamp=0;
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
function bricksNear(x0,z0,x1,z1,out=[]){   // pièces dont une cellule touche le rectangle (sur-ensemble ; les tests précis restent à l'appelant)
  out.length=0;const st=++brickStamp,i1=Math.floor(x1/BRICK_CELL),j1=Math.floor(z1/BRICK_CELL);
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
    inst.instanceMatrix.needsUpdate=true;inst.userData.__brickChunkObject=true;const glassB=!!(g.mat.userData&&g.mat.userData.glass),noCast=!!(g.geo.userData&&g.geo.userData.noCast);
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
window.BrickWorldAddMesh=(mesh,x,y,z)=>{mesh.position.set(x,y,z);if(activeChunkBuild)mesh.userData.__brickChunkObject=true;scene.add(mesh);if(activeChunkBuild)activeChunkBuild.meshes.push(mesh);return mesh;};
// Modèle du catalogue pour un chunk lointain (niveau ≥ 2) : fusionné dans son maillage (voir flushFarItems). Renvoie false si le chunk n'est pas en mode fusionné.
window.BrickWorldAddFar=(geo,color,x,y,z)=>{const ch=activeChunkBuild;if(!ch||!ch.farItems)return false;ch.farItems.push(geo,x,y,z,color);return true;};
// Pièce d'un chunk éloigné (niveau ≥ 1) : volume cubique sans détail LDraw. Ni brique enregistrée, ni grille de collision.
//  · niveau 1  : lots de volumes instanciés par taille/couleur ;
//  · niveau ≥2 : volumes fusionnés en un seul maillage par flushFarItems().
const FAR_GLASS=0x6F93A8;   // niveaux ≥ 2 : la vitre est opaque
// Pièce d'une construction importée (clé « SPEC: ») : sa vraie forme à toute distance, jamais une boîte pleine.
const specGeo=t=>typeof t==='string'&&(t.startsWith('SPEC:')||t.startsWith('FRAME:SPEC:'))&&geoCache[t]||null;
function addFarPiece(w,d,h,cx,y,cz,color,tile){
  const ch=activeChunkBuild,glass=color===GLASS_ID;
  if(ch.farItems){const geo=specGeo(tile)||(glass?paneGeo(w,d,h):farBoxGeo(w,d,h));if(geo)ch.farItems.push(geo,cx,y,cz,glass?FAR_GLASS:color);return;}
  const geo=specGeo(tile)||(glass?paneGeo(w,d,h):farBoxGeo(w,d,h));
  if(!geo)return;
  const finish=hasFinish(color),special=glass||color===LAMP_ID||finish,mat=glass?glassMat():color===LAMP_ID?lampMat():finish?richChunkMat(color):ch.richCity?richChunkMatShared():liteMatShared();
  ch.pending.push({geo,mat,color:special?-1:color,aoKey:null,x:cx,y,z:cz,dead:false,inst:null,index:0});
}
// Simplification d'un maillage fusionné par regroupement de sommets sur une grille (cellule en tenons) : mêmes sommets regroupés seulement s'ils ont
// la même orientation de face ET la même couleur (arêtes vives et couleurs conservées). Clé numérique : aucune chaîne, aucun objet par sommet.
function clusterVerts(...args){const g=clusterSteps(...args);let r;do r=g.next();while(!r.done);return r.value;}
function* clusterSteps(P,N,C,n,cell,ox,oz){
  // Regroupe les sommets proches, mais ne supprime JAMAIS une face parce que
  // ses trois sommets tombent dans la même cellule. L'ancienne version faisait
  // disparaître ces triangles : façades trouées, arbres décapités, relief gruyère.
  const inv=1/cell,ids=new Map(),cid=new Map(),remap=new Uint32Array(n),sp=[],sn=[],sc=[],cnt=[];
  const q=v=>v<0?0:v>511?511:v;
  for(let i=0;i<n;i++){
    if(i&&!(i%2000))yield;
    const o=i*3,x=q(Math.round((P[o]-ox+24)*inv)),y=q(Math.round((P[o+1]+16)*inv)),z=q(Math.round((P[o+2]-oz+24)*inv));
    const nk=(N[o]>.5?2:N[o]<-.5?0:1)*9+(N[o+1]>.5?2:N[o+1]<-.5?0:1)*3+(N[o+2]>.5?2:N[o+2]<-.5?0:1);
    const cc=Math.round(C[o]*63)*4096+Math.round(C[o+1]*63)*64+Math.round(C[o+2]*63);
    let ci=cid.get(cc);if(ci===undefined){ci=cid.size&1023;cid.set(cc,ci);}
    const key=(((x*512+y)*512+z)*27+nk)*1024+ci;
    let id=ids.get(key);
    if(id===undefined){id=cnt.length;ids.set(key,id);cnt.push(0);sp.push(0,0,0);sn.push(0,0,0);sc.push(C[o],C[o+1],C[o+2]);}
    remap[i]=id;cnt[id]++;sp[id*3]+=P[o];sp[id*3+1]+=P[o+1];sp[id*3+2]+=P[o+2];sn[id*3]+=N[o];sn[id*3+1]+=N[o+1];sn[id*3+2]+=N[o+2];
  }
  const m=cnt.length;
  // Au pire, chaque triangle dégénéré reçoit trois sommets de secours.
  // n est le nombre de sommets source, donc m+n suffit sans réallocation.
  const OP=new Float32Array((m+n)*3),ON=new Float32Array((m+n)*3),OC=new Float32Array((m+n)*3),idx=[];
  yield;
  for(let id=0;id<m;id++){
    if(id&&!(id%3000))yield;
    const k=1/cnt[id],a=sn[id*3],b=sn[id*3+1],c=sn[id*3+2],l=Math.hypot(a,b,c)||1,o=id*3;
    OP[o]=sp[o]*k;OP[o+1]=sp[o+1]*k;OP[o+2]=sp[o+2]*k;ON[o]=a/l;ON[o+1]=b/l;ON[o+2]=c/l;
    OC[o]=sc[o];OC[o+1]=sc[o+1];OC[o+2]=sc[o+2];
  }
  let used=m;
  yield;
  for(let t=0;t<n;t+=3){
    if(t&&!(t%9000))yield;
    const a=remap[t],b=remap[t+1],c=remap[t+2];
    if(a!==b&&b!==c&&a!==c){idx.push(a,b,c);continue;}
    // Face devenue dégénérée : on la conserve avec ses sommets d'origine.
    // Elle peut être localement plus détaillée, mais la surface reste fermée.
    const base=used;
    for(let v=0;v<3;v++){
      const src=(t+v)*3,dst=(used++)*3;
      OP[dst]=P[src];OP[dst+1]=P[src+1];OP[dst+2]=P[src+2];
      ON[dst]=N[src];ON[dst+1]=N[src+1];ON[dst+2]=N[src+2];
      OC[dst]=C[src];OC[dst+1]=C[src+1];OC[dst+2]=C[src+2];
    }
    idx.push(base,base+1,base+2);
  }
  return{P:OP.slice(0,used*3),N:ON.slice(0,used*3),C:OC.slice(0,used*3),index:used>65535?Uint32Array.from(idx):Uint16Array.from(idx)};
}
// Fusionne les pièces mises de côté d'un chunk lointain en UN maillage (couleurs par sommet, matériau du relief lointain) : un seul appel de dessin,
// faces du dessous supprimées (la caméra ne les voit jamais d'en bas à cette distance), puis simplification par cellules (LOD_TIERS[].cluster).
function* farSteps(chunk){
  const it=chunk.farItems;if(!it||!it.length)return null;chunk.farItems=[];
  let total=0;for(let i=0;i<it.length;i+=5){const g=it[i];total+=g.index?g.index.count:g.attributes.position.count;}
  let P=new Float32Array(total*3),N=new Float32Array(total*3),C=new Float32Array(total*3),n=0,idx=null;
  const cols=new Map();
  for(let i=0;i<it.length;i+=5){
    if(i&&!(i%40))yield;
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
  yield;
  const cell=LOD_TIERS[chunk.tier].cluster;
  if(cell>0){const r=yield* clusterSteps(P,N,C,n,cell,chunk.cx*CS-HALF,chunk.cz*CS-HALF);P=r.P;N=r.N;C=r.C;idx=r.index;}
  else{P=P.slice(0,n*3);N=N.slice(0,n*3);C=C.slice(0,n*3);}
  yield;
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(P,3));geo.setAttribute('normal',new THREE.BufferAttribute(N,3));geo.setAttribute('color',new THREE.BufferAttribute(C,3));
  if(idx)geo.setIndex(new THREE.BufferAttribute(idx,1));
  geo.computeBoundingSphere();
  const mesh=new THREE.Mesh(geo,terrainLowMat);mesh.matrixAutoUpdate=false;mesh.castShadow=false;mesh.receiveShadow=false;mesh.frustumCulled=true;mesh.userData.__brickChunkObject=true;
  scene.add(mesh);chunk.meshes.push(mesh);farTouch(chunk);return mesh;
}
function flushFarItems(chunk){const g=farSteps(chunk);let r;do r=g.next();while(!r.done);return r.value;}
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
    const glass=color===GLASS_ID,geo=specGeo(tile)||(glass?paneGeo(w,d,h):(activeChunkBuild.tier>=1?farBoxGeo(w,d,h):shapedGeo(w,d,h,tile)));
    if(geo){const finish=hasFinish(color),aoBase=!glass&&!finish&&activeChunkBuild.tier===0?(typeof tile==='string'?tile:tile?'TILE:'+w+'x'+d:w+'x'+d+'x'+h):null,special=glass||color===LAMP_ID||finish,mat=glass?glassMat():color===LAMP_ID?lampMat():finish?richChunkMat(color):activeChunkBuild.richCity?richChunkMatShared():liteMatShared();pend={geo,mat,color:special?-1:color,aoKey:aoBase&&geoCache[aoBase]===geo?aoBase:null,x:cx,y,z:cz,dead:false,inst:null,index:0};activeChunkBuild.pending.push(pend);}
  }else{
    g=brickMesh(w,d,h,color,false,liteBricks||!!activeChunkBuild,tile);if(activeChunkBuild)g.userData.__brickChunkObject=true;g.position.set(cx,y,cz); scene.add(g);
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
// Streaming : 4 niveaux de détail concentriques, tous composés de pièces LDraw (distances en chunks).
const CHUNK_SIZE=32,CS=CHUNK_SIZE,RENDER_RADIUS=24,LOD_HYST=1;
// Le terrain et ses objets partagent la même portée ; les anneaux lointains restent fortement simplifiés.
let STREAM_RADIUS=RENDER_RADIUS;
// Relief en briques de pente (voir terrain-slopes.js) : false = retour exact au relief en plaques seules.
const TERRAIN_SLOPES=true;
// Les niveaux lointains conservent les pièces LDraw, mais échantillonnent le relief plus grossièrement.
// Les géométries LDraw transformées sont fusionnées en un seul mesh statique par chunk distant.
// Distances en chunks (1 chunk = 32 unités). Le rayon proche reste en géométrie riche ; les anneaux extérieurs fusionnent les pièces et simplifient leur échantillonnage.
const DETAIL_MAX=4,MID_MAX=7;
// Politique UNIQUE par niveau (le seul endroit à régler) :
//   objects  : bâtiments, arbres et cactus ;
//   props    : mobilier urbain, jardins et parcs restent visibles jusqu'au bord du streaming, fusionnés dans les LOD lointains ;
//   interior : intérieurs meublés (au-delà : coque vide, les vitres sont opaques et rien ne se voit à travers) ;
//   cluster  : taille de cellule (tenons) de la simplification du chunk fusionné (0 = pièces allégées seules).
const LOD_TIERS=[
  {name:'detail', max:DETAIL_MAX,    step:1,  terrainStep:1,  objects:true, props:true, interior:true,  cluster:0},
  {name:'mid',    max:MID_MAX,       step:2,  terrainStep:4,  objects:true, props:true, interior:false, cluster:0},
  {name:'far',    max:18,            step:8,  terrainStep:8,  objects:true, props:false, interior:false, cluster:4},
  {name:'ultra',  max:STREAM_RADIUS, step:64, terrainStep:16, objects:true, props:false, interior:false, cluster:8}      // anneau extérieur au LoD minimal
];
const RENDER_DISTANCES=[8,12,16,20,24];
function setWorldRenderDistance(value){
  const distance=Number(value);
  if(!RENDER_DISTANCES.includes(distance))return STREAM_RADIUS;
  if(distance===STREAM_RADIUS)return STREAM_RADIUS;
  STREAM_RADIUS=distance;
  LOD_TIERS[LOD_TIERS.length-1].max=distance;
  if(typeof worldReady!=='undefined'&&worldReady)syncExtensionChunks(true);
  return STREAM_RADIUS;
}
window.BrickWorldSetRenderDistance=setWorldRenderDistance;
const DETAIL_RADIUS=LOD_TIERS[0].max;
// ===== RÈGLE UNIQUE DU MONDE (arbres, cactus, rochers, maisons, intérieurs, mobilier urbain, assemblages du catalogue) =====
// La table LOD_TIERS définit le coût par anneau :
//   · niveau 0  : terrain et modèles complets, ombres, collisions ;
//   · niveau 1  : terrain maillé à 4 cases, bâtiments/props en boîtes instanciées ;
//   · niveau 2  : terrain maillé à 8 cases, boîtes fusionnées par chunk ;
//   · niveau 3  : terrain maillé à 16 cases, boîtes fusionnées par chunk et décor clairsemé ;
//   · la passe de normales du SSAO ne dessine que les niveaux ≤ __aoSwapMaxTier (voir aoNormalPassSwap).
// Aucune forme n'est fabriquée dans le code : seulement des versions simplifiées des modèles existants.
const extensionChunks=new Map();window.__brickChunks=extensionChunks;   // accessible depuis app.js même si les const de ce fichier n'y sont pas visibles

// ---------- Regroupement du lointain : un appel de dessin par zone de 8×8 chunks au lieu d'un (ou plusieurs) par chunk ----------
// Les maillages d'origine restent dans leur chunk (streaming et libération inchangés) mais passent sur le calque 1, que la caméra ne dessine pas.
const FAR_REGION=8,FAR_CALME_MS=2000,farRegions=new Map();window.__brickFarRegions=farRegions;
// Une zone n'est regroupée qu'après FAR_CALME_MS sans aucun changement. Au moindre changement, ses chunks sont redessinés individuellement.
const FAR_KEY='brickworld.farmerge';
let farOn=false;   // coupé par défaut : anneau lointain qui disparaissait après chargement. Console : BrickFarMerge(true) pour l'essayer (choix mémorisé)
try{farOn=localStorage.getItem(FAR_KEY)==='1';}catch(_){}
window.BrickFarMerge=on=>{farOn=!!on;try{localStorage.setItem(FAR_KEY,farOn?'1':'0');}catch(_){}if(!farOn)farRegions.forEach(farSplit);return farOn;};   // console : BrickFarMerge(false) coupe le regroupement
const farKey=c=>Math.floor(c.cx/FAR_REGION)+','+Math.floor(c.cz/FAR_REGION);
function farSplit(r){
  r.pending=true;r.since=performance.now();
  if(!r.mesh)return;
  scene.remove(r.mesh);r.mesh.geometry.dispose();r.mesh=null;
  for(const m of r.src)m.layers.set(0);r.src=null;
}
function farTouch(c){
  if(!c||c.tier<1)return;
  const key=farKey(c);
  let r=farRegions.get(key);if(!r)farRegions.set(key,r={chunks:new Set(),mesh:null,src:null,pending:false,since:0});
  r.chunks.add(c);farSplit(r);
}
function farForget(c){
  if(!c||c.tier<1)return;
  farTouch(c);farRegions.get(farKey(c)).chunks.delete(c);
}
function farBuild(r){
  const list=[];let nv=0,ni=0;
  for(const c of r.chunks){
    if(c.dead){r.chunks.delete(c);continue;}
    if(!c.root||c.root.parent!==scene)continue;   // chunk en attente d'affichage
    for(const m of c.meshes){
      if(!m||!m.visible||m.material!==terrainLowMat||m.isInstancedMesh)continue;
      const g=m.geometry;list.push(m);
      nv+=g.attributes.position.count;ni+=g.index?g.index.count:g.attributes.position.count;
    }
  }
  if(list.length<2)return;
  const P=new Float32Array(nv*3),N=new Float32Array(nv*3),C=new Float32Array(nv*3),I=new Uint32Array(ni);
  let v=0,k=0;
  for(const m of list){
    const g=m.geometry,a=g.attributes,n=a.position.count,ix=g.index&&g.index.array,cnt=ix?ix.length:n;
    P.set(a.position.array,v*3);N.set(a.normal.array,v*3);C.set(a.color.array,v*3);
    for(let i=0;i<cnt;i++)I[k++]=v+(ix?ix[i]:i);
    v+=n;
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(P,3));geo.setAttribute('normal',new THREE.BufferAttribute(N,3));geo.setAttribute('color',new THREE.BufferAttribute(C,3));
  geo.setIndex(new THREE.BufferAttribute(I,1));geo.computeBoundingSphere();
  const mesh=new THREE.Mesh(geo,terrainLowMat);mesh.matrixAutoUpdate=false;mesh.castShadow=false;mesh.receiveShadow=false;
  sceneAdd.call(scene,mesh);mesh.updateMatrixWorld(true);
  for(const m of list)m.layers.set(1);r.mesh=mesh;r.src=list;
}
function farFlush(){
  if(!farOn)return;
  const now=performance.now();
  for(const r of farRegions.values()){
    if(!r.pending||now-r.since<FAR_CALME_MS)continue;
    r.pending=false;farBuild(r);break;   // une seule zone par image
  }
}
let worldReady=false;   // vrai une fois generateWorld() terminé (pièces LDraw chargées) : avant, aucun chunk ne doit être créé

let chunkQueue=[],objectQueue=[],decorQueue=[],interiorQueue=[],disposeQueue=[],waterQueue=[];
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
const _visPrev=new Float64Array(38);let _visSkip=0;
function updateChunkFrustumVisibility(){
  farFlush();
  if(!worldReady)return;
  cam.updateMatrixWorld(true);
  // PERF : caméra et lumière immobiles → la visibilité de milliers de chunks ne change pas ; on ne la recalcule qu'une image sur 4.
  // La carte d'ombres suit le cycle du jour et le joueur : ces six valeurs doivent aussi invalider le cache.
  {const a=cam.matrixWorld.elements,b=cam.projectionMatrix.elements;let same=true;
   for(let i=0;i<16;i++){if(_visPrev[i]!==a[i]||_visPrev[16+i]!==b[i]){same=false;_visPrev[i]=a[i];_visPrev[16+i]=b[i];}}
   const sp=sun.position,st=sun.target.position;
   let v=Math.round(sp.x*2);if(_visPrev[32]!==v){same=false;_visPrev[32]=v;}
   v=Math.round(sp.y*2);if(_visPrev[33]!==v){same=false;_visPrev[33]=v;}
   v=Math.round(sp.z*2);if(_visPrev[34]!==v){same=false;_visPrev[34]=v;}
   v=Math.round(st.x*2);if(_visPrev[35]!==v){same=false;_visPrev[35]=v;}
   v=Math.round(st.y*2);if(_visPrev[36]!==v){same=false;_visPrev[36]=v;}
   v=Math.round(st.z*2);if(_visPrev[37]!==v){same=false;_visPrev[37]=v;}
   if(same&&(++_visSkip&3))return;}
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
  extensionChunks.forEach(n=>{
    const c=n.replaces||n;   // pendant un remplacement, c'est l'ANCIEN chunk qui est à l'écran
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
  if(city){
    const dist=Math.hypot(wx-city.cx,wz-city.cz);
    const blend=1-smooth01(city.radius*.94,city.radius*1.02,dist);
    height=height*(1-blend)+8*blend;
    // Trottoirs surélevés d'une plaque (0,4) : une vraie bordure de 1 plaque, franchissable sans sauter (STEP > P).
    // Seulement là où la plateforme est pleinement aplanie (blend=1) : la classe de route y est définie.
    if(blend>=1){const rk=cityRoadClassRaw(ix,iz);if(rk===2||rk===5||(rk===0&&cellBlockT(city,ix,iz)<CITY_RURAL))height=CITY_LEVEL+1;}
  }
  const road=highwayDist(wx,wz);
  if(road<70&&!(city&&Math.hypot(wx-city.cx,wz-city.cz)<=city.radius*.94)){const k=1-smooth01(HIGHWAY_HALF+8,70,road);height=height*(1-k)+CITY_LEVEL*k;}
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
// Relief lointain : seuls les points dessinés sont calculés (cellL() remplirait les 1024 cases du chunk et de ses voisins).
const farLevel=(ix,iz)=>ix>=0&&iz>=0&&ix<GN&&iz<GN?Lv[iz*GN+ix]:rawExtensionLevel(ix,iz);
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
// Pièces proches : sans tubes ni parois internes invisibles ; au-delà de PIECE_LOW_DIST, tenons simplifiés. Les tampons viennent de leanSource.
const PIECE_LOD=true,PIECE_LOW_DIST=28,PIECE_FLAT_DIST=48;   // au-delà de PIECE_FLAT_DIST, briques à relief remplacées par des lisses (scintillement)   // PIECE_LOD=false : géométrie LDraw complète
function updatePieceLod(){
  if(!PIECE_LOD)return;
  extensionChunks.forEach(n=>{
    const c=n.replaces||n;if(c.tier!==0)return;
    for(const m of c.batches){
      const u=m.userData,s=m.boundingSphere;if(!s)continue;
      const r=u.indoor;if(r)m.visible=Math.hypot(Math.max(r[0]-pl.x,0,pl.x-r[2]),Math.max(r[1]-pl.z,0,pl.z-r[3]))<(u.indoorDist||12);
      if(u.cast===undefined)u.cast=m.castShadow;
      m.castShadow=u.cast&&Math.hypot(s.center.x-pl.x,s.center.z-pl.z)-s.radius<30;
      if(!u.aoKey)continue;
      const dist=Math.hypot(s.center.x-pl.x,s.center.z-pl.z)-s.radius,relief=/^(EMBOSSED|MASON):/.test(u.aoKey);
      const mode=relief&&dist>PIECE_FLAT_DIST?'flat':dist<PIECE_LOW_DIST?'surface':'low';
      if(u.lodMode===mode)continue;
      if(!u.lodFull){u.lodFull=m.geometry;u.lodShells={};}
      let g=u.lodShells[mode];
      if(g===undefined){
        let src;
        if(mode==='flat'){   // brique lisse de même empreinte (déduite de la boîte englobante, qui tient compte de l'orientation)
          const full=geoCache[u.aoKey];if(!full.boundingBox)full.computeBoundingBox();const bb=full.boundingBox;
          src=leanSource(Math.round(bb.max.x-bb.min.x)+'x'+Math.round(bb.max.z-bb.min.z)+'x'+H,'low');
        }else src=leanSource(u.aoKey,mode);
        g=u.lodShells[mode]=(src&&src!==geoCache[u.aoKey])?shellOf(src,u.lodFull.boundingSphere):null;
      }
      m.geometry=g||u.lodFull;u.lodMode=mode;
    }
  });
}
function updateStudVisibility(){
  updatePieceLod();   // appelée toutes les quelques images : un chunk garde ses tenons seulement s'il est proche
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
  // De la plus grande surface à la plus petite : le pavage prend la première qui rentre.
  [16,8,P],[8,16,P],[6,6,P],[4,4,P],
  [6,2,P],[2,6,P],[4,2,P],[2,4,P],[8,1,P],[1,8,P],[3,2,P],[2,3,P],[6,1,P],[1,6,P],
  [2,2,P],[4,1,P],[1,4,P],[2,1,P],[1,2,P],[1,1,P]
];
// Seules les empreintes dont la vraie pièce LDraw est chargée sont utilisées par le pavage.
let surfaceShapes=null;
function getSurfaceShapes(){
  if(surfaceShapes)return surfaceShapes;
  const plates=SURFACE_SHAPES_PLATE.filter(s=>hasBrickGeo(s[0],s[1],s[2]));
  const tiles=SURFACE_SHAPES_TILE.filter(s=>geoCache['TILE:'+s[0]+'x'+s[1]]);
  if(!plates.some(s=>s[0]===1&&s[1]===1))return null;   // la plate 1x1 (3024) est indispensable : pas de cache, on réessaie plus tard
  const roadTiles=tiles;   // routes et trottoirs : toutes les tuiles lisses, les grandes d'abord
  return surfaceShapes={plates,tiles,roadTiles};
}
// Tenons très ponctuels : au plus une petite plaque (1x1 à 2x4) par carré de 8x8 cases, dans un carré sur trois environ.
const STUD_SIZES=[[1,1],[1,2],[2,1],[2,2],[2,3],[3,2],[2,4],[4,2]];
function studCell(ix,iz){
  const bx=ix>>3,bz=iz>>3;
  let h=(Math.imul(bx,374761393)^Math.imul(bz,668265263))>>>0;h=Math.imul(h^(h>>>13),1274126177)>>>0;h^=h>>>16;
  if(h%100>=36)return false;
  const [w,d]=STUD_SIZES[(h>>>8)%STUD_SIZES.length],x=(ix&7)-(h>>>12)%(9-w),z=(iz&7)-(h>>>18)%(9-d);
  return x>=0&&x<w&&z>=0&&z<d;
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
    const mix=(Math.imul(ix>>3,374761393)+Math.imul(iz>>3,668265263)+Math.imul(L,1442695041)>>>0)%100;
    const concrete=type===12||type===15;   // trottoirs et dalles entre les maisons : lisses et tenons mêlés, comme l’herbe
    const road=type>=11&&!concrete&&avail.roadTiles.length>0;
    const stud=!road&&studCell(ix,iz),useTile=!stud&&avail.tiles.length>0;
    const shapes=road?avail.roadTiles:(useTile?avail.tiles:avail.plates);
    let chosen=null;
    for(const shape of shapes){
      const [w,d,h]=shape;if(x+w>CS||z+d>CS)continue;
      let ok=true;
      for(let dz=0;dz<d&&ok;dz++)for(let dx=0;dx<w;dx++){
        const j=(z+dz)*CS+x+dx;
        if(used[j]||lv[j]!==L||tp[j]!==type||(!road&&studCell(sx+x+dx,sz+z+dz)!==stud)){ok=false;break;}
      }
      if(ok){chosen=shape;break;}
    }
    let isTile=useTile;
    if(!chosen){chosen=[1,1,P];isTile=useTile;}   // plate 1x1 (3024) sur les tenons, tuile 1x1 ailleurs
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
    const mesh=new THREE.InstancedMesh(seamed(geo),terrainMat,g.n);mesh.matrixAutoUpdate=false;mesh.boundingSphere=sphere.clone();if(key.charCodeAt(1)!==58)mesh.userData.aoKey=key;   // aoKey : voir aoNormalPassSwap (les remplissages « F: » n'ont pas de tenons)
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
function aoDisposeLow(m){const u=m.userData,l=u&&u.aoLow;
  if(u&&u.lodFull){m.geometry=u.lodFull;for(const g of Object.values(u.lodShells))if(g){g.attributes={};g.index=null;g.dispose();}u.lodFull=u.lodShells=u.lodMode=null;}
  if(l){l.attributes={};l.index=null;l.dispose();u.aoLow=undefined;}}   // coquille de la passe de normales : tampons partagés, seul le VAO est libéré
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
  if(L<15&&cityInfo(wx,wz))return 0;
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
// Recentrage tous les quarts de chunk pour réévaluer les LoD sans attendre une longue traversée.
function updateCenter(st,force,thr){
  const fx=(pl.x+HALF)/CS,fz=(pl.z+HALF)/CS;
  if(!force&&!isNaN(st.x)&&Math.hypot(fx-st.fx,fz-st.fz)<thr)return false;
  st.fx=fx;st.fz=fz;st.x=Math.floor(fx);st.z=Math.floor(fz);return true;
}
// Les objets des anneaux lointains se préparent dans un large cône devant la caméra.
// Le terrain reste chargé partout; les meubles, bâtiments et végétaux derrière le joueur attendent.
function chunkPropsInView(chunk,fx,fz){
  const dx=(chunk.cx+.5)*CS-HALF-pl.x,dz=(chunk.cz+.5)*CS-HALF-pl.z,d=Math.hypot(dx,dz);
  const aspect=cam.aspect||window.innerWidth/Math.max(1,window.innerHeight),vfov=(cam.fov||60)*Math.PI/180;
  const radius=CS*Math.SQRT1_2;if(d<=radius)return true;
  const half=Math.min(Math.PI,Math.atan(Math.tan(vfov/2)*aspect)+Math.asin(Math.min(1,radius/d))+(chunk.tier>=2?8:12)*Math.PI/180);
  return dx*fx+dz*fz>=Math.cos(half)*d;   // cône proche du champ réel, avec une marge de préchargement
}
function buildingInteriorOpenings(lot){
  const x0=lot.x0-HALF,z0=lot.z0-HALF,out=[],base=(lot.level||CITY_LEVEL)*P,y0=base+2*H,y1=base+Math.max(3,lot.courses-2)*H,push=(side,x,z,door=false)=>out.push({side,x,z,y0:door?base+H:y0,y1:door?base+6*H:y1});
  if(lot.kind===5){
    for(let u=6;u<lot.w;u+=12)out.push({side:lot.doorSouth?'z+':'z-',x:x0+u,z:lot.doorSouth?z0+lot.d-.5:z0+.5,y0:base+H,y1:base+STORE_TYPES[storeType(lot.w)].door*H});
    return out;
  }
  if(lot.kind>=3)return out;
  if(lot.kind===2){
    const st=houseStyle(x0,z0,lot.wall,lot.roof),side=houseWindows(lot.d-2,false,st.sideGap);
    for(const g of side){push('x-',x0+.5,z0+1+g+2);push('x+',x0+lot.w-.5,z0+1+g+2);}
    const n=houseWindows(lot.w,lot.doorSouth?false:true,lot.doorSouth?8:6),s=houseWindows(lot.w,lot.doorSouth?true:false,lot.doorSouth?6:8);
    for(const g of n)push('z-',x0+g+2,z0+.5);
    for(const g of s)push('z+',x0+g+2,z0+lot.d-.5);
    push(lot.doorSouth?'z+':'z-',x0+(lot.w>>1),lot.doorSouth?z0+lot.d-.5:z0+.5,true);
    return out;
  }
  const spans=(length,lens)=>cityRow(length,0,{door:0,windows:true},lens,0).filter(p=>p[3]==='window');
  for(const p of spans(lot.w,cityLens(false))){push('z-',x0+p[0]+p[1]/2,z0+.5);push('z+',x0+p[0]+p[1]/2,z0+lot.d-.5);}
  for(const p of spans(lot.d-2,cityLens(true))){push('x-',x0+.5,z0+1+p[0]+p[1]/2);push('x+',x0+lot.w-.5,z0+1+p[0]+p[1]/2);}
  push(lot.doorSouth?'z+':'z-',x0+(lot.w>>1),lot.doorSouth?z0+lot.d-.5:z0+.5,true);
  return out;
}
function buildingInteriorInView(job,fx,fz,viewY){
  const lot=job.lot,x0=lot.x0-HALF,z0=lot.z0-HALF,cx=x0+lot.w/2,cz=z0+lot.d/2,dx=cx-cam.position.x,dz=cz-cam.position.z,d=Math.hypot(dx,dz);
  if(pl.x>=x0&&pl.x<=x0+lot.w&&pl.z>=z0&&pl.z<=z0+lot.d)return true;
  if(d>CS*4.5)return false;
  const ax=Math.abs(dx),az=Math.abs(dz),nearSides=[];
  if(ax>=az*.8)nearSides.push(dx>0?'x-':'x+');
  if(az>=ax*.8)nearSides.push(dz>0?'z-':'z+');
  const aspect=cam.aspect||window.innerWidth/Math.max(1,window.innerHeight),vfov=(cam.fov||60)*Math.PI/180,half=Math.min(82*Math.PI/180,Math.atan(Math.tan(vfov/2)*aspect)+4*Math.PI/180),limit=Math.cos(half),pitch=Math.asin(Math.max(-1,Math.min(1,viewY))),vhalf=vfov/2+4*Math.PI/180;
  for(const o of job.openings){
    if(!nearSides.includes(o.side))continue;
    const ox=o.x-cam.position.x,oz=o.z-cam.position.z,od=Math.hypot(ox,oz);
    if(!od||ox*fx+oz*fz<limit*od)continue;
    const a0=Math.atan2(o.y0-cam.position.y,od),a1=Math.atan2(o.y1-cam.position.y,od);
    if(pitch+vhalf>=a0&&pitch-vhalf<=a1)return true;
  }
  return false;
}
function hasVisibleChunkJobs(){
  const v=cam.getWorldDirection(_chunkV0),viewY=v.y;v.y=0;const len=Math.hypot(v.x,v.z)||1,fx=v.x/len,fz=v.z/len;
  for(const j of objectQueue)if(chunkPropsInView(j.chunk,fx,fz))return true;
  for(const j of decorQueue)if(chunkPropsInView(j.chunk,fx,fz))return true;
  for(const j of interiorQueue)if(j.chunk.complete&&buildingInteriorInView(j,fx,fz,viewY))return true;
  return false;
}
function chunkLevels(cx,cz){return extLevels(cx,cz);}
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
  if(!waterFar.visible&&wm.ready&&!chunkQueue.length&&!hasVisibleChunkJobs()&&!waterQueue.length&&!disposeQueue.length)waterFar.visible=true;   // les props hors champ n'empêchent pas l'océan de s'afficher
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
function makeLowPolyChunk(cx,cz,chunk,step){
  const sx=cx*CS,sz=cz*CS,n=CS/step,positions=new Float32Array(n*n*12),colors=new Float32Array(n*n*12),indices=new Uint16Array(n*n*6);
  const height=(ix,iz)=>P*(farLevel(ix-1,iz-1)+farLevel(ix,iz-1)+farLevel(ix-1,iz)+farLevel(ix,iz))/4;
  let v=0,k=0;
  for(let z=0;z<CS;z+=step)for(let x=0;x<CS;x+=step){
    const x0=sx+x-HALF,z0=sz+z-HALF,x1=x0+step,z1=z0+step,L=farLevel(sx+x+(step>>1),sz+z+(step>>1));
    const rgb=linRGB(terrainHex(sx+x+(step>>1),sz+z+(step>>1),L)),corners=[[x0,height(sx+x,sz+z),z0],[x1,height(sx+x+step,sz+z),z0],[x0,height(sx+x,sz+z+step),z1],[x1,height(sx+x+step,sz+z+step),z1]];
    for(let i=0;i<4;i++){const o=(v+i)*3,p=corners[i];positions[o]=p[0];positions[o+1]=p[1];positions[o+2]=p[2];colors[o]=rgb[0];colors[o+1]=rgb[1];colors[o+2]=rgb[2];}
    // Deux triangles orientés vers le haut. Les sommets du quad restent partagés en couleur, mais pas en normales.
    indices[k++]=v;indices[k++]=v+2;indices[k++]=v+1;indices[k++]=v+1;indices[k++]=v+2;indices[k++]=v+3;v+=4;
  }
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(positions,3));geo.setAttribute('color',new THREE.BufferAttribute(colors,3));geo.setIndex(new THREE.BufferAttribute(indices,1));geo.computeVertexNormals();geo.computeBoundingSphere();
  const mesh=new THREE.Mesh(geo,terrainLowMat);mesh.matrixAutoUpdate=false;mesh.castShadow=false;mesh.receiveShadow=false;mesh.frustumCulled=true;mesh.userData.__brickChunkObject=true;scene.add(mesh);chunk.meshes.push(mesh);
}
function makeFarBrickChunk(cx,cz,chunk,step){
  if(chunk.tier>0){makeLowPolyChunk(cx,cz,chunk,LOD_TIERS[chunk.tier].terrainStep);return;}
  const sx=cx*CS,sz=cz*CS,coarse=step>=4;
  // Échantillonnage historique des LOD : 4→2, 8→4, 16/32→8 cellules.
  const sampleStep=step>=64?16:step>=16?8:step>=8?4:step>=4?2:step;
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
const CITY_SPACING=8000,CITY_PITCH=184,CITY_LEVEL=8,CITY_STOREY=8;
// Étage (maison ou appartement) : 8 rangées de briques (9,6 tenons, soit 9,2 sous plafond ; le personnage mesure ~5).
// 8 est aussi le maximum pour que l'escalier à marches d'une plaque (24 marches) tienne dans une maison de 36 tenons de profondeur.
const HOUSE_STOREY=CITY_STOREY;
const CITY_WALK_LEVEL=CITY_LEVEL+1;   // niveau des trottoirs : une plaque au-dessus de la chaussée   // pas de la trame : rue de 48 cases + îlot de 104
const CITY_TROT=14, CITY_CH=26, CITY_CH_NARROW=16;       // trottoir chaque côté (8) et demi-chaussée (16 : 4 voies de 8) en cases
const CITY_HW=CITY_TROT+CITY_CH;     // demi-largeur de rue = 24 (rue de 48 cases : trottoir 8 + chaussée 32 + trottoir 8, au lieu de 40)
const CITY_WALK=CITY_HW+4;   // passage piéton de 4 cases juste avant le carrefour
const CITY_BLOCK=CITY_PITCH-2*CITY_HW;   // côté d'un îlot constructible (104 cases)
const palHex=(name,fallback)=>{try{const v=Palette.hex(name);return v==null||Number.isNaN(v)?fallback:v;}catch(e){return fallback;}};
const CITY_ASPHALT=palHex('Dark Bluish Gray',0x6D6E5C),CITY_SIDEWALK=palHex('Light Bluish Gray',0xA0A5A9);
const CITY_YELLOW=palHex('Yellow',0xF2CD37),CITY_WHITE=palHex('White',0xF2F3F2);
const CITY_CURB=2;   // bordure de trottoir côté chaussée : 2 cases d'épaisseur, couleur « trottoir » actuelle
const CITY_PAINT=[CITY_ASPHALT,CITY_SIDEWALK,CITY_YELLOW,CITY_WHITE,CITY_SIDEWALK];   // classes de route 1..5 (5 = reste du trottoir, couleur de la chaussée)
const CITY_TOWER_WALLS=[palHex('Light Bluish Gray',0xA0A5A9),palHex('White',0xF2F3F2),palHex('Dark Bluish Gray',0x6D6E5C),palHex('Sand Blue',0x6074A1)];
const CITY_OFFICE_WALLS=[palHex('Tan',0xE4CD9E),palHex('Light Bluish Gray',0xA0A5A9),palHex('Red',0xC91A09),palHex('White',0xF2F3F2),palHex('Dark Tan',0x958A73)];
const CITY_HOUSE_WALLS=[palHex('Tan',0xE4CD9E),palHex('White',0xF2F3F2),palHex('Sand Green',0xA0BCAC),palHex('Light Nougat',0xF6D7B3),palHex('Light Bluish Gray',0xA0A5A9),palHex('Dark Tan',0x958A73),palHex('Sand Blue',0x6074A1),palHex('Medium Nougat',0xAE7A59)];   // teintes douces : plus de jaune / rouge vifs
const CITY_ROOFS=[palHex('Dark Bluish Gray',0x6D6E5C),palHex('Red',0xC91A09),palHex('Dark Red',0x720E0F),palHex('Reddish Brown',0x582A12),palHex('Black',0x1B2A34)];

const CITY_AWNINGS=[CITY_YELLOW,palHex('Red',0xC91A09),palHex('Blue',0x0055BF),palHex('Green',0x237841),palHex('Orange',0xFE8A18)];
// Les modules de mobilier commercial viennent du catalogue monde pour être modifiables dans le build menu.
function emitStoreProp(id,x0,z0,u,v,baseY,put,facing=0){
  const wa=window.BrickWorldAssets,a=wa&&wa.catalog&&wa.catalog.assets.find(x=>x.id===id);
  if(!a)return false;
  const foot=Array.isArray(a.foot)?a.foot:[8,4],fw=Math.max(1,Number(foot[0])||8),fd=Math.max(1,Number(foot[1])||4);
  if(a.specs&&a.specs.length&&wa.emitCity){wa.emitCity({asset:a},x0+u,z0+v,facing,baseY,0,put,cityPropsEnv());return true;}
  if(!Array.isArray(a.parts)||!a.parts.length)return false;
  for(const p of a.parts){
    const count=Math.max(1,Math.min(16,Number(p.repeat)||1));
    for(let i=0;i<count;i++){
      const odd=facing&1,pw=odd?p.d:p.w,pd=odd?p.w:p.d,rx=odd?-(Number(p.z)||0):Number(p.x)||0,rz=odd?Number(p.x)||0:Number(p.z)||0;
      const px=x0+u+(odd?fd:fw)/2+rx,pz=z0+v+(odd?fw:fd)/2+rz;
      const color=typeof p.color==='number'?p.color:Palette.hex(p.color);
      put(pw,pd,p.h,px,baseY+(Number(p.y)||0)+i*p.h,pz,color==null?CITY_SIDEWALK:color);
    }
  }
  return true;
}
// Aménagement d'un magasin : rayons garnis et comptoir.
function shopFittings(x0,z0,w,d,base,south,type,put){
  const moduleId='shop_shelf_wall',moduleFoot=8;
  let usedCatalog=false;
  for(let t=12;t<=d-10;t+=9)for(const x of [x0+8,x0+w-16])for(let i=0;i+moduleFoot<=8;i+=moduleFoot){
    usedCatalog=emitStoreProp(moduleId,x0,z0,x-x0+i,south?d-t-2:t-2,base+P,put)||usedCatalog;
  }
  if(usedCatalog){emitStoreProp('shop_checkout',x0,z0,Math.max(0,Math.min(w-8,(w-8)/2)),Math.max(0,d-9),base+P,put);return;}
  const Z=t=>south?z0+d-t:z0+t,y=base+P;
  for(let t=12;t<=d-10;t+=9)for(const x of [x0+8,x0+w-16])for(let i=0;i+4<=8;i+=4){
    put(4,2,H,x+i+2,y,Z(t),CITY_SIDEWALK);put(4,2,H,x+i+2,y+H,Z(t),CITY_SIDEWALK);
    for(let j=0;j<4;j+=2)put(2,2,H,x+i+j+1,y+2*H,Z(t),CITY_AWNINGS[(type+i/4+j+t)%CITY_AWNINGS.length]);
  }
  put(8,2,H,x0+w/2,y,Z(d-5),CITY_AWNINGS[type]);put(8,2,H,x0+w/2,y+H,Z(d-5),CITY_WHITE);
}
// Auvent rayé côté porte : signale un magasin.
function cityAwning(lot,tier){
  if(lot.shop===undefined||lot.w>=56)return;   // auvent réservé aux épiceries
  const z=(lot.doorSouth?lot.z0+lot.d+1:lot.z0-1)-HALF;
  for(let i=0;i+4<=lot.w;i+=4)cityAddBrick(4,2,P,lot.x0-HALF+i+2,(lot.level||CITY_LEVEL)*P+7*H,z,i&4?CITY_WHITE:CITY_AWNINGS[lot.shop],tier);
}

// ---- centres de ville : mémorisés (le calcul de hachage n'est fait qu'une fois par maille et par graine) ----
let cityMemoSeed=null;const cityMemo=new Map(),cityChunkMemo=new Map(),cityLotMemo=new Map();
function cityMemoCheck(){if(cityMemoSeed!==seed){cityMemoSeed=seed;cityMemo.clear();cityChunkMemo.clear();cityLotMemo.clear();}}
function cityLattice(ax,az){
  cityMemoCheck();
  const key=(ax+512)*1024+(az+512);let c=cityMemo.get(key);if(c!==undefined)return c;
  if(hsh(ax,az,seed+901)>.8)c=null;
  else c={cx:Math.round((ax*CITY_SPACING+(hsh(ax,0,seed+907)-.5)*160)/2)*2,   // centre sur une case paire : les rues et les tuiles 2x2 restent alignées
    cz:Math.round((az*CITY_SPACING+(hsh(0,az,seed+911)-.5)*160)/2)*2,radius:3000+hsh(ax,az,seed+919)*500,gx:ax,gz:az};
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
// Déformation 2D : chaque rue a son propre tracé et les carrefours ne sont plus à angle droit.
const warpMemo=new Map();let warpSeed=null;
function warpNode(x,z,o){
  if(warpSeed!==seed){warpSeed=seed;warpMemo.clear();}
  const k=((x+2048)*4096+(z+2048))*4+o;let v=warpMemo.get(k);
  if(v===undefined){v=hsh(x*13+o*7919,z*17-o*104729,seed+1500)-.5;warpMemo.set(k,v);}
  return v;
}
function warpNoise(u,v,cell,o){
  const x=u/cell,z=v/cell,i=Math.floor(x),j=Math.floor(z),f=x-i,g=z-j,a=f*f*(3-2*f),b=g*g*(3-2*g);
  const p=warpNode(i,j,o),q=warpNode(i,j+1,o),m=p+(warpNode(i+1,j,o)-p)*a,n=q+(warpNode(i+1,j+1,o)-q)*a;
  return m+(n-m)*b;
}
const cityShift=()=>[0,0];   // les courbes viennent désormais du plan de ville
const cityUnwarp=(u,v)=>[u,v];
function cityWarp(c,u,v){const s=cityShift(u,v);return [u+s[0],v+s[1]];}
// Trois grandes avenues sinueuses partent du centre en biais et coupent les îlots. Distance à la plus proche.
function avenueDist(c,u,v){
  if(c.aveSeed!==seed){c.aveSeed=seed;const base=hsh(c.gx,c.gz,seed+1600)*6.283;
    c.ave=[0,1,2].map(k=>{const t=base+k*2.094+(hsh(c.gx+k,c.gz,seed+1601)-.5)*.8;return [Math.cos(t),Math.sin(t),k];});}
  let best=1e9;
  for(const [x,z,k] of c.ave){
    const r=u*x+v*z,s=v*x-u*z;
    if(r<0||r>c.radius*.7||Math.abs(s)>180)continue;
    best=Math.min(best,Math.abs(s-220*(warpNoise(r,k*997,520,4)-warpNoise(0,k*997,520,4))));
  }
  return best;
}
// Deux types de rues : large avec stationnement latéral (demi-chaussée 26 = 2 voies de 8 + 10 de places) ou sans (16, trottoirs élargis).
function streetCH(c,axis,i){return i===0||hsh(i*31+axis,c.gx*97+c.gz,seed+1300)<.85?CITY_CH:CITY_CH_NARROW;}
const PARK_Q0=52,PARK_LEN=20,PARK_N=4;   // places en créneau, mesurées depuis l'axe de la rue transversale
function roadClass(u,v,c){
  const g=gridClass(u,v,c),d=avenueDist(c,u,v);
  if(d<26)return d<1.5?3:1;
  if(d>=34||g===1||g===3||g===4)return g;
  return d<28?2:5;
}
function gridClass(u,v,c){   // 0 = îlot · 1 bitume · 2 bordure de trottoir · 3 double ligne jaune · 4 passage piéton · 5 trottoir intérieur
  const h=CITY_PITCH/2;[u,v]=cityUnwarp(u,v);
  const a=((u+h)%CITY_PITCH+CITY_PITCH)%CITY_PITCH-h,b=((v+h)%CITY_PITCH+CITY_PITCH)%CITY_PITCH-h;
  const inA=a>=-CITY_HW&&a<CITY_HW&&streetOn(c,0,Math.floor((u+h)/CITY_PITCH),v),inB=b>=-CITY_HW&&b<CITY_HW&&streetOn(c,1,Math.floor((v+h)/CITY_PITCH),u);
  if(!inA&&!inB)return 0;
  const chA=chAt(c,0,Math.floor((u+h)/CITY_PITCH),u,v),chB=chAt(c,1,Math.floor((v+h)/CITY_PITCH),u,v);
  const asA=inA&&a>=-chA&&a<chA,asB=inB&&b>=-chB&&b<chB;
  // marquage : pointillé le long des voies (case 16), sans séparation entre les places
  const parkLine=(off,along,ch)=>{
    if(ch!==CITY_CH)return false;
    const o=off<0?-1-off:off,q=((along%CITY_PITCH)+CITY_PITCH)%CITY_PITCH-PARK_Q0;
    return o===16&&q>=0&&q<PARK_N*PARK_LEN&&q%8>=2&&q%8<6;   // simple pointillé entre la voie et le stationnement
  };
  if(asA||asB){
    // Marquage : plus de tirets blancs entre les voies. Double ligne jaune CONTINUE au centre de la chaussée (deux traits d'une case,
    // une case de bitume entre les deux), interrompue seulement par le passage piéton et le carrefour.
    if(asA&&!inB){
      if((b>=CITY_HW&&b<CITY_WALK)||(b>=-CITY_WALK&&b<-CITY_HW))return(a&1)===0?4:1;   // passage piéton : bandes une case sur deux
      if(a===-1||a===1)return 3;
      if(parkLine(a,v,chA))return 4;
    }
    if(asB&&!inA){
      if((a>=CITY_HW&&a<CITY_WALK)||(a>=-CITY_WALK&&a<-CITY_HW))return(b&1)===0?4:1;
      if(b===-1||b===1)return 3;
      if(parkLine(b,u,chB))return 4;
    }
    return 1;
  }
  // Trottoir : 2 cases de bordure (classe 2, gris clair) le long de la chaussée, le reste (classe 5) a la couleur de la route.
  // Dans les angles, la distance à la chaussée est la plus petite des deux distances.
  const da=inA?(a<0?-chA-1-a:a-chA):1e9,db=inB?(b<0?-chB-1-b:b-chB):1e9;
  return Math.min(da,db)<CITY_CURB?2:5;
}
// Classe de route SANS tenir compte du niveau (sert au champ de hauteur lui-même : c'est lui qui décide quelles cases sont des trottoirs).
// ---- Plan de ville : réseau de routes généré (autoroute, boulevards, rocade, routes de quartier, rues, impasses) ----
// Coordonnées en cases, relatives au centre. Demi-largeurs [chaussée, chaussée + trottoir, ligne jaune].
const ROAD={autoroute:[30,38,1],boulevard:[28,37,1],quartier:[27,36,1],rue:[15,23,0],ruelle:[8,12,0]};
// quartier : [écart des rues, écart des traverses, type de rue]
const DISTRICT={centre:[340,340,'quartier'],dense:[270,400,'rue'],residentiel:[270,480,'rue'],pavillons:[300,600,'ruelle'],industrie:[450,600,'quartier'],campagne:[950,1200,'ruelle'],parc:[650,750,'ruelle']};
function cityPlan(c){
  if(c.plan)return c.plan;
  let n=0;const rnd=()=>hsh(c.gx*7919+(n++),c.gz*104729-n,seed+2000);
  const R=c.radius*.94,k=c.radius/3200,ph=[0,1,2,3,4,5].map(()=>rnd()*7),grid=new Map(),all=[];
  const W=(x,y)=>{const f=Math.max(0,Math.min(1,(c.radius-Math.hypot(x,y))/800));
    return [x+f*(130*Math.sin(y/520+ph[0])+55*Math.sin((x+y)/270+ph[1])),y+f*(130*Math.sin(x/610+ph[2])+55*Math.sin((x-y)/310+ph[3]))];};
  const road=(pts,type)=>{
    const [ch,hw,line]=ROAD[type];if(pts.length>1)all.push({pts,ch,hw,line});
    let run=0;
    for(let i=1;i<pts.length;i++){
      const [ax,ay]=pts[i-1],[bx,by]=pts[i],s=[ax,ay,bx-ax,by-ay,ch,hw,line,run];run+=Math.hypot(bx-ax,by-ay);
      for(let x=Math.floor((Math.min(ax,bx)-hw)/64);x<=Math.floor((Math.max(ax,bx)+hw)/64);x++)
        for(let y=Math.floor((Math.min(ay,by)-hw)/64);y<=Math.floor((Math.max(ay,by)+hw)/64);y++){
          const key=(x+512)*1024+y+512;let l=grid.get(key);if(!l)grid.set(key,l=[]);l.push(s);}
    }
  };
  const seeds=[[0,0]];
  for(const [m,r] of [[5,1000],[8,2000],[11,2900]])for(let i=0;i<m;i++){const t=(i+rnd()*.7)/m*6.283+r,d=r*k*(.85+rnd()*.3);seeds.push([Math.cos(t)*d,Math.sin(t)*d]);}
  const districts=seeds.map(([x,y],i)=>{
    const d=Math.hypot(x,y)/k,u=rnd();
    const type=i===0?'centre':d<1300?(u<.8?'dense':'parc'):d<2300?(u<.45?'residentiel':u<.65?'dense':u<.8?'pavillons':u<.9?'industrie':'parc'):(u<.45?'pavillons':u<.6?'industrie':'campagne');
    return {x,y,type,ang:Math.atan2(y,x)+(rnd()-.5)*1.1};
  });
  const near=(x,y)=>{let b=0,m=1e18;for(let i=0;i<seeds.length;i++){const q=(x-seeds[i][0])**2+(y-seeds[i][1])**2;if(q<m){m=q;b=i;}}return b;};
  // Découpage récursif : rues droites (les briques ne savent pas faire de biais), îlots inégaux, carrefours en T.
  const SIZE={centre:240,dense:230,residentiel:250,pavillons:320,industrie:400,campagne:750,parc:520},even=v=>2*Math.round(v/2);
  const line=(ax,ay,bx,by,type)=>{const m=Math.ceil(Math.hypot(bx-ax,by-ay)/40)||1,o=[];for(let i=0;i<=m;i++)o.push(W(ax+(bx-ax)*i/m,ay+(by-ay)*i/m));road(o,type);};
  const split=(x0,y0,x1,y1,depth)=>{
    const w=x1-x0,h=y1-y0,mx=(x0+x1)/2,my=(y0+y1)/2;
    if(Math.hypot(Math.max(x0,0,-x1),Math.max(y0,0,-y1))>R)return;
    const size=SIZE[districts[near(mx,my)].type];
    if(Math.max(w,h)<size*1.8)return;
    const vertical=w>h,at=even((vertical?x0:y0)+(vertical?w:h)*(.36+rnd()*.28));
    const reach=Math.sqrt(Math.max(0,R*R-at*at)),a=Math.max(vertical?y0:x0,-reach),b=Math.min(vertical?y1:x1,reach),type=depth<1?'boulevard':depth<3||districts[near(mx,my)].type==='centre'?'quartier':'rue';
    if(b>a){if(vertical)line(at,a,at,b,type);else line(a,at,b,at,type);}
    if(vertical){split(x0,y0,at,y1,depth+1);split(at,y0,x1,y1,depth+1);}else{split(x0,y0,x1,at,depth+1);split(x0,at,x1,y1,depth+1);}
  };
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const link=cityLattice(c.gx+dx,c.gz+dz),l=link?c.radius:R;
    line(0,0,dx*l,dz*l,link?'autoroute':'boulevard');
  }
  for(const sx of [-1,1])for(const sy of [-1,1])split(Math.min(0,sx*R),Math.min(0,sy*R),Math.max(0,sx*R),Math.max(0,sy*R),0);
  const turn=rnd()*.7+.45;   // deux diagonales et une rocade
  for(const t of [turn,turn+3.1416,turn+1.75,turn+4.89])line(0,0,Math.cos(t)*R*.85,Math.sin(t)*R*.85,'quartier');
  const rr=t=>R*(.48+.06*Math.sin(3*t+ph[4]));
  for(let t=0;t<6.28;t+=.1){const u=Math.min(6.2832,t+.1);line(rr(t)*Math.cos(t),rr(t)*Math.sin(t),rr(u)*Math.cos(u),rr(u)*Math.sin(u),'boulevard');}
  return c.plan={grid,all,typeAt:(x,y)=>districts[near(x,y)].type};
}
// Graphe routier : les tracés sont découpés à leurs croisements, les points proches fusionnés.
function cityGraph(c){
  const plan=cityPlan(c);if(plan.graph)return plan.graph;
  const segs=[],cells=new Map(),nodes=[],hash=new Map();
  for(const r of plan.all)for(let i=1;i<r.pts.length;i++){
    const s={a:r.pts[i-1],b:r.pts[i],ch:r.ch,cut:[0,1]},id=segs.push(s)-1,seen=new Set();
    for(const [x,y] of [s.a,s.b,[(s.a[0]+s.b[0])/2,(s.a[1]+s.b[1])/2]]){
      const k=Math.floor(x/64)*4096+Math.floor(y/64);let l=cells.get(k);if(!l)cells.set(k,l=[]);
      for(const j of l){if(seen.has(j))continue;seen.add(j);const o=segs[j],dx=s.b[0]-s.a[0],dy=s.b[1]-s.a[1],ex=o.b[0]-o.a[0],ey=o.b[1]-o.a[1],den=dx*ey-dy*ex;
        if(Math.abs(den)<1e-6)continue;
        const t=((o.a[0]-s.a[0])*ey-(o.a[1]-s.a[1])*ex)/den,u=((o.a[0]-s.a[0])*dy-(o.a[1]-s.a[1])*dx)/den;
        if(t>-.15&&t<1.15&&u>-.15&&u<1.15){s.cut.push(Math.min(1,Math.max(0,t)));o.cut.push(Math.min(1,Math.max(0,u)));}}
      if(l[l.length-1]!==id)l.push(id);
    }
  }
  const node=(x,y,ch)=>{
    const gx=Math.floor(x/12),gy=Math.floor(y/12);
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(const n of hash.get((gx+i)*65536+gy+j)||[])
      if(Math.hypot(n.x-x,n.y-y)<12){n.ch=Math.max(n.ch,ch);return n;}
    const n={x,y,ch,next:new Set()},k=gx*65536+gy;nodes.push(n);if(!hash.has(k))hash.set(k,[]);hash.get(k).push(n);return n;
  };
  for(const s of segs){let p=null;for(const t of s.cut.sort((a,b)=>a-b)){
    const n=node(s.a[0]+(s.b[0]-s.a[0])*t,s.a[1]+(s.b[1]-s.a[1])*t,s.ch);if(p&&p!==n){p.next.add(n);n.next.add(p);}p=n;}}
  return plan.graph=nodes;
}
function planAsphalt(plan,x,y){
  for(const [ax,ay,dx,dy,ch] of plan.grid.get((Math.floor(x/64)+512)*1024+Math.floor(y/64)+512)||[]){
    let t=((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy||1);t=t<0?0:t>1?1:t;
    if(Math.hypot(x-ax-dx*t,y-ay-dy*t)<ch)return true;
  }
  return false;
}
function planZebras(c){
  const plan=cityPlan(c);if(plan.zebras)return plan.zebras;
  const map=new Map(),done=[];
  for(const n of cityGraph(c)){
    if(n.next.size<3)continue;
    for(let m of n.next){
      let prev=n;
      while(Math.hypot(m.x-n.x,m.y-n.y)<n.ch+30&&m.next.size===2){const o=[...m.next].find(q=>q!==prev);prev=m;m=o;}
      const l=Math.hypot(m.x-n.x,m.y-n.y),dx=(m.x-n.x)/l,dy=(m.y-n.y)/l;
      // demi-largeur de chaussée de chaque côté, à la distance t (40 = pas de trottoir en face)
      const reach=(t,side)=>{let w=0;while(w<40&&planAsphalt(plan,n.x+dx*t-dy*side*w,n.y+dy*t+dx*side*w))w++;return w;};
      for(let from=10;from<Math.min(l-8,n.ch+60);from+=2){
        const L=[0,4,8].map(k=>reach(from+k,1)),R=[0,4,8].map(k=>reach(from+k,-1)),all=[...L,...R];
        if(Math.min(...all)<10||Math.max(...all)>33||Math.max(...all)-Math.min(...all)>5)continue;
        const z={x:n.x,y:n.y,dx,dy,from,l:Math.max(...L),r:Math.max(...R)},mx=n.x+dx*(from+4),my=n.y+dy*(from+4),r=from+70;
        if(done.some(([a,b])=>Math.hypot(a-mx,b-my)<34))break;
        done.push([mx,my]);
        for(let i=Math.floor((mx-r)/64);i<=Math.floor((mx+r)/64);i++)for(let j=Math.floor((my-r)/64);j<=Math.floor((my+r)/64);j++){
          const k=(i+512)*1024+j+512;if(!map.has(k))map.set(k,[]);map.get(k).push(z);}
        break;
      }
    }
  }
  return plan.zebras=map;
}
// Position d'un point par rapport aux passages : {stripe} dans la bande, {near} entre le carrefour et un peu après.
function zebraAt(c,x,y){
  let near=false;
  for(const z of planZebras(c).get((Math.floor(x/64)+512)*1024+Math.floor(y/64)+512)||[]){
    const t=(x-z.x)*z.dx+(y-z.y)*z.dy,along=t-z.from,lat=(y-z.y)*z.dx-(x-z.x)*z.dy;
    if(lat>z.l||lat<-z.r)continue;
    if(along>=0&&along<8)return {stripe:((lat+z.r)%5)<2.5};
    if(t>0&&along>-z.from&&along<8+PARK_LEN/2+2)near=true;
  }
  return {near};
}
function planClass(u,v,c){   // 0 îlot · 1 bitume · 2 bordure · 3 ligne jaune · 5 trottoir
  const x=u+.5,y=v+.5,l=cityPlan(c).grid.get((Math.floor(x/64)+512)*1024+Math.floor(y/64)+512);
  if(!l)return 0;
  let ux=0,uy=0,asphalt=false,crossing=false,yellow=false,walk=1e9,inner=false,edge=false,mark=false;
  for(const [ax,ay,dx,dy,ch,hw,line,run] of l){
    let t=((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy||1);const side=t>0&&t<1;t=t<0?0:t>1?1:t;
    const d=Math.hypot(x-ax-dx*t,y-ay-dy*t);
    if(d<ch){if(line&&d<1.05)yellow=true;if(d<ch-1.2)inner=true;else edge=true;const n=Math.hypot(dx,dy)||1;if(!asphalt){ux=dx/n;uy=dy/n;asphalt=true;}else if(Math.abs(ux*dy-uy*dx)/n>.5)crossing=true;}else if(d<hw&&d-ch<walk)walk=d-ch;
  }
  if(asphalt){
    const z=zebraAt(c,x,y);
    if(z.stripe!==undefined)return z.stripe?4:1;
    if(z.near)yellow=false;
    for(const [px,py,fx,fy] of planSpotMap(c).get((Math.floor(x/64)+512)*1024+Math.floor(y/64)+512)||[]){
      const along=(x-px)*fx+(y-py)*fy,lat=(y-py)*fx-(x-px)*fy;
      if(Math.abs(lat)<5&&Math.abs(Math.abs(along)-PARK_LEN/2)<.6)mark=true;
    }
  }
  return asphalt?(yellow&&!crossing?3:(edge&&!inner)||(mark&&!crossing)?4:1):walk<1e9?(walk<2?2:5):0;
}

function cityRoadClassRaw(ix,iz){
  const list=chunkCities(ix>>5,iz>>5);
  const wx=ix-HALF+.5,wz=iz-HALF+.5;let c=null,bd=Infinity;
  for(let i=0;i<list.length;i++){const k=list[i],d=Math.hypot(wx-k.cx,wz-k.cz);if(d<k.radius&&d<bd){bd=d;c=k;}}
  if(!c||bd>c.radius*.94){const d=highwayDist(wx,wz);return d<1?3:d<HIGHWAY_HALF?1:0;}
  return planClass(ix-(c.cx+HALF),iz-(c.cz+HALF),c);
}
function cityRoadKind(ix,iz,L){   // classe de route de la case (ix,iz) de niveau L, 0 si ce n'est pas une rue
  if(L!==CITY_LEVEL&&L!==CITY_WALK_LEVEL)return 0;               // rejet immédiat : seule la plateforme de ville est pavée
  const k=cityRoadClassRaw(ix,iz);
  if(!k){   // centre et ville mixte : tout ce qui n'est pas chaussée est trottoir, jusqu'au pied des immeubles
    if(L!==CITY_WALK_LEVEL)return 0;
    const c=cityInfo(ix-HALF+.5,iz-HALF+.5);if(!c||cellBlockT(c,ix,iz)>=CITY_MID)return 0;
    const [u,v]=cityUnwarp(ix-(c.cx+HALF),iz-(c.cz+HALF));   // un îlot « parc » reste en herbe
    return cityLots(c,Math.floor(u/CITY_PITCH),Math.floor(v/CITY_PITCH)).pattern==='park'?0:5;
  }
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
  let u=ix-(c.cx+HALF),v=iz-(c.cz+HALF);const h=CITY_PITCH/2,h0=h;[u,v]=cityUnwarp(u,v);
  const a=((u+h)%CITY_PITCH+CITY_PITCH)%CITY_PITCH-h,b=((v+h)%CITY_PITCH+CITY_PITCH)%CITY_PITCH-h;
  const inA=a>=-CITY_HW&&a<CITY_HW&&streetOn(c,0,Math.floor((u+h)/CITY_PITCH),v),inB=b>=-CITY_HW&&b<CITY_HW&&streetOn(c,1,Math.floor((v+h)/CITY_PITCH),u);
  if(!inA&&!inB)return null;
  const chA=chAt(c,0,Math.floor((u+h0)/CITY_PITCH),u,v),chB=chAt(c,1,Math.floor((v+h0)/CITY_PITCH),u,v);
  const da=inA?(a<0?-chA-1-a:a-chA):1e9,db=inB?(b<0?-chB-1-b:b-chB):1e9;
  if(inA&&inB)return{dist:Math.min(da,db),along:0,axis:'corner',u,v};
  return inA?{dist:da,along:v,axis:'z',side:a<0?-1:1,u,v}:{dist:db,along:u,axis:'x',side:b<0?-1:1,u,v};   // inA : rue qui longe z (x = travers) ; side : -1 si la chaussée est du côté + de la case
}
function cityRoadAt(wx,wz){const ix=Math.floor(wx+HALF),iz=Math.floor(wz+HALF),k=cityRoadClassRaw(ix,iz);return(k===1||k===3||k===4)&&cellL(ix,iz)===CITY_LEVEL;}

// ---- lots : disposition déterministe des bâtiments d'un îlot (28 x 28 cases) ----
// Zones, en fraction du rayon : centre dense < CORE < ville mixte < MID < lotissements < RURAL < campagne.
const CITY_CORE=.25,CITY_MID=.42,CITY_RURAL=.72,HIGHWAY_HALF=18;
// Bord de ville : un tronçon n'existe que s'il longe au moins un îlot ENTIÈREMENT dans la ville. Les rues se terminent ainsi
// toujours sur une autre rue (virage ou carrefour en T), jamais dans le vide.
const CITY_EDGE=.9;
function fullBlock(c,bi,bj){
  return Math.hypot(Math.max(Math.abs(bi),Math.abs(bi+1)),Math.max(Math.abs(bj),Math.abs(bj+1)))*CITY_PITCH<c.radius*CITY_EDGE;
}
// Autour de chaque carrefour (impair, impair), certaines des 4 branches disparaissent : bits 1 nord, 2 sud, 4 ouest, 8 est.
// Jamais 3 à la fois (pas d'impasse) et les lignes paires restent entières : tout le réseau reste raccordé.
const CITY_SPOKES=[0,0,0,0,0,1,2,4,8,1,2,4,8,3,3,12,12,5,6,9,10,15,15];
function spokeMask(c,x,z){return CITY_SPOKES[Math.floor(hsh(x*131+c.gx*977,z*173+c.gz*631,seed+1400)*CITY_SPOKES.length)%CITY_SPOKES.length];}
function streetRemoved(c,axis,i,j){
  if(!(i&1))return false;
  const jc=j&1?j:j+1,bit=(axis?4:1)<<(j&1?1:0);
  return !!(spokeMask(c,axis?jc:i,axis?i:jc)&bit);
}
function streetSegment(c,axis,i,j){   // axis 0 : rue n° i le long de z, tronçon j · axis 1 : le long de x
  if(streetRemoved(c,axis,i,j))return false;
  if(axis?fullBlock(c,j,i-1)||fullBlock(c,j,i):fullBlock(c,i-1,j)||fullBlock(c,i,j))return true;
  // La rue centrale sort de la ville seulement s'il y a une ville voisine de ce côté (route de liaison).
  if(i!==0)return false;
  const side=j<0?-1:1;
  return !!(axis?cityLattice(c.gx+side,c.gz):cityLattice(c.gx,c.gz+side));
}
function streetOn(c,axis,i,along){
  const j=Math.round(along/CITY_PITCH),o=along-j*CITY_PITCH;
  if(Math.abs(o)>=CITY_WALK)return streetSegment(c,axis,i,Math.floor(along/CITY_PITCH));
  const side=o<0?j-1:j;
  if(streetSegment(c,axis,i,side))return true;
  // Au bout d'une rue : la chaussée s'arrête au bord de la rue croisée.
  const u=axis?j*CITY_PITCH:i*CITY_PITCH,v=axis?i*CITY_PITCH:j*CITY_PITCH,w=chAt(c,1-axis,j,u,v);
  return o>=-w&&o<w&&streetSegment(c,axis,i,o<0?j:j-1)&&(streetSegment(c,1-axis,j,i-1)||streetSegment(c,1-axis,j,i));
}
// En banlieue les rues sont étroites. La largeur est fixée PAR TRONÇON (d'après son milieu), pas case par case :
// elle ne change donc qu'au cœur d'un carrefour, jamais au milieu d'une rue (sinon deux bordures se croisent).
function chAt(c,axis,i,u,v){
  const mid=(Math.floor((axis?u:v)/CITY_PITCH)+.5)*CITY_PITCH;
  return Math.hypot(i*CITY_PITCH,mid)>c.radius*CITY_MID?CITY_CH_NARROW:streetCH(c,axis,i);
}
const blockT=(c,u,v)=>Math.hypot((Math.floor(u/CITY_PITCH)+.5)*CITY_PITCH,(Math.floor(v/CITY_PITCH)+.5)*CITY_PITCH)/c.radius;
// Distance (au sens des zones) de l'îlot qui contient la case.
function cellBlockT(c,ix,iz){const [u,v]=cityUnwarp(ix-(c.cx+HALF),iz-(c.cz+HALF));return blockT(c,u,v);}
// Distance à l'axe de la route qui relie deux villes voisines (Infinity s'il n'y en a pas). Elle prolonge la rue centrale de chacune.
function highwayDist(wx,wz){
  let best=Infinity;
  for(let axis=0;axis<2;axis++){
    const along=axis?wz:wx,across=axis?wx:wz,row=Math.round(across/CITY_SPACING);
    if(Math.abs(across-row*CITY_SPACING)>200)continue;
    const i=Math.floor(along/CITY_SPACING),a=cityLattice(axis?row:i,axis?i:row),b=cityLattice(axis?row:i+1,axis?i+1:row);
    if(!a||!b)continue;
    const p=axis?a.cz:a.cx,q=axis?b.cz:b.cx;
    if(along<p||along>q)continue;
    const t=smooth01(p+a.radius*.94,q-b.radius*.94,along);
    const mid=(axis?a.cx:a.cz)+cityShift(axis?along-p:0,axis?0:along-p)[axis]*(1-t)+cityShift(axis?along-q:0,axis?0:along-q)[axis]*t;
    best=Math.min(best,Math.abs(across-mid));
  }
  return best;
}
// Ni arbres ni rochers en ville dense, sur les routes et sur les îlots bâtis ; la campagne reste verte.
function cityBlocksNature(wx,wz){
  if(highwayDist(wx,wz)<HIGHWAY_HALF+8)return true;
  const c=cityInfo(wx,wz);if(!c)return false;
  if(Math.hypot(wx-c.cx,wz-c.cz)<c.radius*CITY_RURAL)return true;
  const ix=Math.floor(wx+HALF),iz=Math.floor(wz+HALF);
  if(cityRoadClassRaw(ix,iz))return true;
  const [u,v]=cityUnwarp(ix-(c.cx+HALF),iz-(c.cz+HALF));
  return cityLots(c,Math.floor(u/CITY_PITCH),Math.floor(v/CITY_PITCH)).length>0;
}
function groundIsCityLevel(x0,z0,w,d,level){
  for(let z=z0;z<z0+d;z++)for(let x=x0;x<x0+w;x++)if(cellL(x,z)!==level)return false;
  // Les lots sont déjà décalés à l'intérieur de l'îlot : 9 points suffisent à écarter un recouvrement de rue.
  for(const [a,b] of [[0,0],[w-1,0],[0,d-1],[w-1,d-1],[w>>1,0],[w>>1,d-1],[0,d>>1],[w-1,d>>1],[w>>1,d>>1]])if(cityRoadClassRaw(x0+a,z0+b))return false;
  return true;
}
// Bâtiments : chaque tuile de CITY_PITCH cases est remplie le long des rues du plan, selon le type de quartier.
// [largeur min, variation, étages min, variation, maison ?, densité]
const BUILD={centre:[46,14,8,14,false,.95],dense:[40,10,3,4,false,.92],residentiel:[36,10,1,2,true,.85],pavillons:[36,8,1,1,true,.5],industrie:[52,8,1,1,false,.6],campagne:[36,6,1,1,true,.04],parc:[0,0,0,0,false,0]};
function genLots(c,bi,bj){
  const out=[],P0=CITY_PITCH,t=Math.hypot((bi+.5)*P0,(bj+.5)*P0)/c.radius;
  if(t>.93)return out;
  const R=k=>hsh(bi*73856093^(c.gx*19349663),bj*83492791^(c.gz*2654435),seed+1100+k);
  const type=cityPlan(c).typeAt((bi+.5)*P0,(bj+.5)*P0),[w0,wv,f0,fv,house,p]=BUILD[type];
  out.pattern=type==='parc'?'park':type;
  if(!p)return out;
  const ox=c.cx+HALF+bi*P0,oz=c.cz+HALF+bj*P0,level=t>=CITY_RURAL?CITY_LEVEL:CITY_WALK_LEVEL;
  const pick=(list,r)=>list[Math.floor(r*list.length)%list.length];
  // Magasins d'abord (ils réservent leur terrain au bord d'une rue) ; les autres bâtiments remplissent le reste.
  const addStore=(name,salt)=>{
    const {ws,ds,C}=STORE_TYPES[name],south=R(salt+3)<.5;
    for(const [w,d] of [[ws[Math.floor(R(salt+1)*ws.length)%ws.length],ds[Math.floor(R(salt+2)*ds.length)%ds.length]],[ws[0],ds[0]]])
    for(let i=0;i<=P0-4-d;i+=2)for(let x=2;x<=P0-2-w;x+=2){
      const z=south?P0-2-d-i:2+i,x0=ox+x,z0=oz+z;
      if(out.some(o=>x0<o.x0+o.w+4&&x0+w+4>o.x0&&z0<o.z0+o.d+4&&z0+d+4>o.z0))continue;
      let free=true;
      for(let j=0;free&&j<=d;j+=4)for(let a=0;a<=w;a+=4)if(cityRoadClassRaw(x0+Math.min(w-1,a),z0+Math.min(d-1,j))){free=false;break;}
      if(!free||!groundIsCityLevel(x0,z0,w,d,level))continue;
      const k=R(salt+4);
      out.push({x0,z0,w,d,courses:C,kind:5,level,wall:pick([CITY_WHITE,CITY_SIDEWALK,CITY_OFFICE_WALLS[0],FACADE_WALLS[8]],R(salt+5)),
        roof:CITY_ASPHALT,k,door:storeDoor(w,k),doorSouth:south,shop:storeTheme(k)});
      return true;
    }
    return false;
  };
  if(type==='centre'||type==='dense'||type==='residentiel'){
    const r=R(2100);
    if(!(r<.12&&addStore('supermarche',2200))&&r<.34)addStore('superette',2300);
    if(R(2101)<.35)addStore('epicerie',2400);
  }else if(type==='pavillons'&&R(2102)<.25)addStore('epicerie',2400);
  let n=0;
  for(let z=2;z<P0-36;z+=12)for(let x=2;x<P0-36;x+=12){
    const k=n++,w=2*Math.floor((w0+R(200+k)*wv)/2),d=2*Math.floor((w0+R(500+k)*wv)/2),x0=ox+x,z0=oz+z;
    if(x+w>P0-2||z+d>P0-2)continue;
    if(out.some(o=>x0<o.x0+o.w+2&&x0+w+2>o.x0&&z0<o.z0+o.d+2&&z0+d+2>o.z0))continue;
    let free=true;
    for(let j=0;free&&j<=d;j+=d/6)for(let i=0;i<=w;i+=w/6)if(cityRoadClassRaw(x0+Math.min(w-1,Math.round(i)),z0+Math.min(d-1,Math.round(j)))){free=false;break;}
    if(!free||R(800+k)>p||!groundIsCityLevel(x0,z0,w,d,level))continue;
    const courses=(f0+Math.floor(R(900+k)*fv))*(house?HOUSE_STOREY:CITY_STOREY),kind=house?2:1;
    const wall=pick(courses>=36?CITY_TOWER_WALLS:FACADE_WALLS,R(1100+k));
    const lot={x0,z0,w,d,courses,kind,level,wall,roof:pick(CITY_ROOFS,R(1300+k)),k:R(1500+k),doorSouth:z+d/2>P0/2};
    out.push(lot);
  }
  // Face des balcons : la première (côté porte, puis arrière, puis pignons) sans bâtiment à moins de 10 cases.
  for(const l of out){
    if(l.kind!==1)continue;
    for(const side of [l.doorSouth?'S':'N',l.doorSouth?'N':'S','E','W']){
      const r=side==='N'?[l.x0,l.z0-10,l.w,10]:side==='S'?[l.x0,l.z0+l.d,l.w,10]:side==='W'?[l.x0-10,l.z0,10,l.d]:[l.x0+l.w,l.z0,10,l.d];
      if(r[0]<ox-2||r[1]<oz-2||r[0]+r[2]>ox+P0+2||r[1]+r[3]>oz+P0+2||out.some(o=>o!==l&&r[0]<o.x0+o.w&&r[0]+r[2]>o.x0&&r[1]<o.z0+o.d&&r[1]+r[3]>o.z0))continue;
      (CITY_BALC||(CITY_BALC=new Map())).set((l.x0-HALF)+','+(l.z0-HALF),side);break;
    }
  }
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
let cityRec=null;   // pendant le découpage : les pièces sont d'abord listées, puis posées par petits lots
function cityAddBrick(w,d,h,x,y,z,color,tier,shape,noCameraCollision){if(cityRec){cityRec.push([w,d,h,x,y,z,color,null,shape||false,tier>0,noCameraCollision]);return;}addBrick(w,d,h,x,y,z,color,null,shape||false,tier>0,noCameraCollision);}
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
// ---- garages (kind 3) et parkings (kind 4) ----
// Chaque place est inscrite dans window.BrickParking (clé "x,z") : {x,z,y,h,w,l,type,car}. h = cap du véhicule garé (radians, 0 = vers +z),
// w / l = largeur / longueur de la place, car = null tant qu'elle est libre (à remplir par le système de véhicules).
function planSpots(c){
  const plan=cityPlan(c);if(plan.spots)return plan.spots;
  const junctions=cityGraph(c).filter(n=>n.next.size>2),spots=[];
  for(const r of plan.all){
    if(r.ch<27)continue;
    let run=0,next=PARK_LEN/2;
    for(let i=1;i<r.pts.length;i++){
      const [ax,ay]=r.pts[i-1],[bx,by]=r.pts[i],l=Math.hypot(bx-ax,by-ay),dx=(bx-ax)/l,dy=(by-ay)/l;
      for(;next<run+l;next+=PARK_LEN)for(const side of [1,-1]){
        const x=ax+dx*(next-run)-dy*21*side,y=ay+dy*(next-run)+dx*21*side;
        const z=zebraAt(c,x,y);
        if(z.stripe===undefined&&!z.near&&!junctions.some(n=>Math.hypot(n.x-x,n.y-y)<n.ch+22))spots.push([x,y,Math.atan2(dx*side,dy*side)]);
      }
      run+=l;
    }
  }
  return plan.spots=spots;
}
function planSpotMap(c){
  const plan=cityPlan(c);if(plan.spotMap)return plan.spotMap;
  const map=new Map();
  for(const [x,y,yaw] of planSpots(c)){
    const s=[x,y,Math.sin(yaw),Math.cos(yaw)];
    for(let i=Math.floor((x-16)/64);i<=Math.floor((x+16)/64);i++)for(let j=Math.floor((y-16)/64);j<=Math.floor((y+16)/64);j++){
      const k=(i+512)*1024+j+512;if(!map.has(k))map.set(k,[]);map.get(k).push(s);}
  }
  return plan.spotMap=map;
}
function streetSpots(c,sx,sz){   // places en créneau du chunk (sx,sz) ; sens de circulation à droite
  for(const [u,v,yaw] of planSpots(c)){
    const x=c.cx+u,z=c.cz+v,ix=Math.floor(x+HALF),iz=Math.floor(z+HALF);
    if(ix>=sx&&ix<sx+CS&&iz>=sz&&iz<sz+CS&&cityRoadClassRaw(ix,iz)===1)parkingSpot(x,z,CITY_LEVEL*P,yaw,9,PARK_LEN-1,'street');
  }
}
function parkingSpot(x,z,y,h,w,l,type){
  const M=window.BrickParking||(window.BrickParking=new Map()),key=x+','+z;
  if(!M.has(key))M.set(key,{x,z,y,h,w,l,type,car:null});
}
function collectCarLot(x0,z0,w,d,base,courses,wallC,roof,kind,put,doorSouth){
  const front=doorSouth?z0+d:z0,dir=doorSouth?-1:1;   // dir : de la rue vers le fond
  const strip=(x,z,sw,sd,y,h,col)=>{if(hasBrickGeo(sw,sd,h))put(sw,sd,h,x+sw/2,y,z+sd/2,col,null);
    else for(let i=0;i<sw;i++)for(let j=0;j<sd;j++)put(1,1,h,x+i+.5,y,z+j+.5,col,null);};
  const run=(x,z,len,alongX,y,h,col)=>{for(let p=0;p<len;){const n=[8,6,4,3,2,1].find(v=>v<=len-p&&hasBrickGeo(alongX?v:1,alongX?1:v,h))||1;
    strip(alongX?x+p:x,alongX?z:z+p,alongX?n:1,alongX?1:n,y,h,col);p+=n;}};
  if(kind===3){   // garage : 3 murs, façade ouverte de 10 (sans seuil), linteau et toit plat
    const back=doorSouth?z0:z0+d-1,top=base+courses*H;
    for(let c=0;c<courses;c++){
      const y=base+c*H;run(x0,z0,d,false,y,H,wallC);run(x0+w-1,z0,d,false,y,H,wallC);run(x0+1,back,w-2,true,y,H,wallC);
      const fz=doorSouth?front-1:front;
      if(c<courses-1){run(x0+1,fz,1,true,y,H,wallC);run(x0+w-2,fz,1,true,y,H,wallC);}
      else run(x0+1,fz,w-2,true,y,H,roof);
    }
    cityPlatesInto(x0,z0,w,d,top,roof,put);
    parkingSpot(x0+w/2,front+dir*d/2,base,doorSouth?Math.PI:0,w-4,d-2,'garage');
  }else{   // parking : sol lisse gris, marquage blanc affleurant, modules de 2 rangées + allée de 12, voies libres aux deux bouts
    const asphalt=palHex('Dark Bluish Gray',0x6D6E5C),white=palHex('White',0xF2F3F2);
    const n=Math.floor((w-16)/10),off=(w-n*10)>>1,len=16,MOD=44,GAP=8,m=Math.floor((d+GAP)/(MOD+GAP)),zs=(d-m*MOD-(m-1)*GAP)>>1;
    const ground=new Uint8Array(w*d).fill(1),lines=new Uint8Array(w*d),spots=[];
    const paint=(x,z,sw,sd)=>{for(let j=z;j<z+sd;j++)for(let i=x;i<x+sw;i++){lines[j*w+i]=1;ground[j*w+i]=0;}};
    for(let k=0;k<m;k++)for(let row=0;row<2;row++){
      const z=zs+k*(MOD+GAP)+(row?MOD-len:0);
      for(let i=0;i<=n;i++)paint(off+i*10,z,1,len);
      paint(off,row?z+len-1:z,n*10+1,1);
      for(let i=0;i<n;i++)spots.push([off+i*10+5.5,z+len/2,row?0:Math.PI]);
    }
    let sizes=houseSizes(P,true),tile=sizes.some(q=>q[0]===1&&q[1]===1);if(!tile)sizes=houseSizes(P,false);
    for(const [mask,col] of [[ground,asphalt],[lines,white]])
      packMask(mask,w,d,sizes,(a,b,sw,sd)=>put(sw,sd,P,x0+a+sw/2,base,z0+b+sd/2,col,tile?'TILE:'+sw+'x'+sd:null));
    for(let k=0;k<m;k++)for(const z of [zs+k*(MOD+GAP),zs+k*(MOD+GAP)+MOD-1])for(let i=0;i<=n;i+=4){   // lampadaires
      const x=x0+off+i*10+.5;for(let c=0;c<7;c++)put(1,1,H,x,base+P+c*H,z0+z+.5,asphalt,null);
      if(hasBrickGeo(2,2,P))put(2,2,P,x+.5,base+P+7*H,z0+z+1,LAMP_ID,null);
    }
    for(const [sx,sz,h] of spots)parkingSpot(x0+sx,z0+sz,base+P,h,9,len-1,'parking');
  }
}
// Position de la cage d'escalier d'un immeuble (mêmes tirages que houseInterior), ou null. Sert au trou dans la dalle du toit.
function buildingStair(x0,z0,w,d,floors,S,doorSouth){
  const rise=HOUSE_STAIR_RISE,n=Math.round(S*H/(rise*P)),SL=n/2+3,IW=w-2,ID=d-2;
  if(floors<2||n%2||Math.abs(n*rise*P-S*H)>1e-6||IW<28||ID<6+SL||!hasBrickGeo(4,1,H)||!hasBrickGeo(4,1,P))return null;
  const R=k=>hsh((x0|0)+k*37,(z0|0)-k*53,seed+9100+k),pds=[];
  for(let p=6;p<=ID-SL;p++)if(p+SL===ID||ID-p-SL>=9)pds.push(p);
  const a=(IW>>1)-5,b=IW>=42&&ID>=40?Math.min(19,ID-SL):pds[Math.floor(R(6)*pds.length)%pds.length];
  return {x:x0+1+a,z:doorSouth?z0+1+ID-b-SL:z0+1+b,len:SL,exitZ:doorSouth?z0+1+ID-b:z0+b};
}
// Balcons : un seul grand par appartement (façades avant/arrière : deux logements ; pignons : un), sur la face dégagée.
var CITY_BALC;   // var : genLots peut être appelé avant cette ligne
function cityBalconies(x0,z0,w,d,wallC){
  const side=CITY_BALC&&CITY_BALC.get(x0+','+z0),style=Math.floor(hsh(x0+393,z0-231,seed+5403)*5);
  if(!side||style===1||style===3)return null;
  const front=side==='N'||side==='S',L=front?w:d,off=front?0:1;
  const spans=cityRow(front?w:d-2,0,{door:0,windows:true},cityLens(!front),wallC).filter(p=>p[3]==='window').map(p=>[p[0]+off,p[1]]);
  const groups=(front?[spans.filter(p=>p[0]+p[1]/2<L/2),spans.filter(p=>p[0]+p[1]/2>=L/2)]:[spans]).filter(g=>g.length);
  return {side,groups:groups.map(g=>({a:Math.max(0,g[0][0]-2),b:Math.min(L,g[g.length-1][0]+g[g.length-1][1]+2),door:g[g.length>>1]}))};
}
// Ouvre les portes-fenêtres dans une rangée de mur.
function cityOpen(row,gaps,lens,wallC,c){
  for(const [a,n] of gaps){const next=[];
    for(const p of row){
      if(p[0]+p[1]<=a||p[0]>=a+n){next.push(p);continue;}
      if(p[3]==='window')continue;
      cityFill(p[0],a,c&1,lens,next,wallC);cityFill(a+n,p[0]+p[1],c&1,lens,next,wallC);
    }
    row=next;}
  return row;
}
// ---------- Décor de façade ----------
const FACADE_WALLS=[palHex('Tan',0xE4CD9E),palHex('Dark Tan',0x958A73),palHex('Red',0xC91A09),palHex('Dark Red',0x720E0F),palHex('Dark Orange',0xA95500),palHex('Sand Blue',0x6074A1),palHex('Sand Green',0xA0BCAC),palHex('Medium Azure',0x36AEBF),palHex('Light Nougat',0xF6D7B3),palHex('White',0xF2F3F2),palHex('Dark Blue',0x0D325B),palHex('Dark Green',0x184632)];
function cityFacade(x0,z0,w,d,base,courses,wallC,put,doorSouth,house){
  const R=i=>hsh(x0+i*131,z0-i*77,seed+5400+i),pick=(l,i)=>l[Math.floor(R(i)*l.length)%l.length];
  const white=palHex('White',0xF2F3F2),dark=palHex('Dark Bluish Gray',0x6C6E68),black=palHex('Black',0x05131D),wood=palHex('Reddish Brown',0x582A12);
  const trim=colorLuma(wallC)>.6?pick([dark,wood],1):white,accent=pick(FACADE_WALLS,2),front=doorSouth?'S':'N',S=house?HOUSE_STOREY:CITY_STOREY,floors=Math.floor(courses/S);
  // saillie sur un mur : abscisse t, longueur len, profondeur depth
  const out=(side,t,len,y,h,color,depth=1)=>{
    while(len>0){const n=len>=4?4:len>=2?2:1,c=t+n/2,o=depth/2;
      if(side==='N')put(n,depth,h,x0+c,y,z0-o,color);else if(side==='S')put(n,depth,h,x0+c,y,z0+d+o,color);
      else if(side==='W')put(depth,n,h,x0-o,y,z0+c,color);else put(depth,n,h,x0+w+o,y,z0+c,color);
      t+=n;len-=n;}
  };
  const spans=cityRow(w,0,{door:0,windows:true},cityLens(false),wallC).filter(p=>p[3]==='window').map(p=>[p[0],p[1]]);
  const top=base+courses*H,m=w>>1;
  if(house){
    out(front,m-3,6,base+6*H,P,accent,2);
    return;
  }
  const style=Math.floor(hsh(x0+393,z0-231,seed+5403)*5);   // 0 haussmannien · 1 pilastres · 2 balcons · 3 bandeaux · 4 moderne
  for(const side of ['N','S','W','E']){
    const len=side==='N'||side==='S'?w:d;
    out(side,0,len,base+S*H-P,P,trim);out(side,0,len,top,2*P,style===4?accent:trim);
    if(style===3)for(let f=2;f<floors;f++)out(side,0,len,base+f*S*H-P,P,accent);
  }
  if(style===1){   // pilastres unis, au milieu des trumeaux
    const cols=[0,w-1];for(let i=1;i<spans.length;i++)cols.push(spans[i][0]-3);
    for(const t of cols)for(let y=S;y<courses;y++)out(front,t,t&&t<w-1?2:1,base+y*H,H,trim);
  }
  const bal=cityBalconies(x0,z0,w,d,wallC);
  if(bal)for(let f=1;f<floors;f++){
    const fy=base+f*S*H,side=bal.side,along=side==='N'||side==='S',rail=style===0?black:trim;
    // (t, u) : abscisse le long du mur, distance vers l'extérieur → rectangle au sol
    const rect=(t,u,len,dp)=>side==='N'?[x0+t,z0-u-dp,len,dp]:side==='S'?[x0+t,z0+d+u,len,dp]:side==='W'?[x0-u-dp,z0+t,dp,len]:[x0+w+u,z0+t,dp,len];
    const box=(t,u,len,dp,y,h,col)=>{const [x,z,sx,sz]=rect(t,u,len,dp);put(sx,sz,h,x+sx/2,y,z+sz/2,col);};
    const line=(t,u,len,y,h,col)=>{for(let q=0;q<len;q+=4)box(t+q,u,Math.min(4,len-q),1,y,h,col);};
    for(const g of bal.groups){
      const len=g.b-g.a,[x,z,sx,sz]=rect(g.a,0,len,8);
      cityPlatesInto(x,z,sx,sz,fy,trim,put);
      box(g.door[0],-1,g.door[1],1,fy,P,trim);   // seuil
      for(let q=0;q<2;q++){
        for(let t=0;t<len-1;t+=4)box(g.a+t,7,1,1,fy+P+q*H,H,rail);
        for(const t of [g.a,g.b-1])for(const u of [0,4,7])box(t,u,1,1,fy+P+q*H,H,rail);
      }
      line(g.a,7,len,fy+P+2*H,P,rail);
      for(const t of [g.a,g.b-1])for(const u of [0,4])box(t,u,1,u?3:4,fy+P+2*H,P,rail);
    }
  }
  if(!(window.BrickShops&&BrickShops.has(x0+','+z0))&&R(5)<.5)for(const [a,n] of spans)if(a+n<=m-3||a>=m+3)out(front,a,n,base+5*H,P,accent,2);
  // toit : parapet, cabine d'escalier ouverte sur la sortie, équipements
  const ry=top+2*P,st=buildingStair(x0,z0,w,d,floors,S,doorSouth);
  for(let q=0;q<2;q++){for(let t=0;t<w;t+=4){const n=Math.min(4,w-t);put(n,1,H,x0+t+n/2,ry+q*H,z0+.5,wallC);put(n,1,H,x0+t+n/2,ry+q*H,z0+d-.5,wallC);}
    for(let t=1;t<d-1;t+=4){const n=Math.min(4,d-1-t);put(1,n,H,x0+.5,ry+q*H,z0+t+n/2,wallC);put(1,n,H,x0+w-.5,ry+q*H,z0+t+n/2,wallC);}}
  if(st){
    for(let q=0;q<6;q++){
      const y=ry+q*H,backZ=doorSouth?st.z-.5:st.z+st.len+.5;
      for(let t=-1;t<11;t+=4)put(4,1,H,st.x+t+2,y,backZ,accent);
      for(let t=0;t<st.len;t+=2){const n=Math.min(2,st.len-t);put(1,n,H,st.x-.5,y,st.z+t+n/2,accent);put(1,n,H,st.x+10.5,y,st.z+t+n/2,accent);}
      // côté sortie : porte devant la volée d'arrivée (colonnes 6 à 9), mur ailleurs
      for(const [t,n] of [[-1,1],[0,4],[4,2],[10,1]])put(n,1,H,st.x+t+n/2,y,st.exitZ+.5,accent);
    }
    for(let t=-1;t<11;t+=4)for(let j=-1;j<=st.len;j+=2){const n=Math.min(2,st.len+1-j);put(4,n,P,st.x+t+2,ry+6*H,st.z+j+n/2,trim);}
  }
  const ex=x0+w-8,ez=z0+d-8,clear=!st||ex>st.x+12||ez>st.z+st.len+1||ez+5<st.z;
  if(clear&&R(6)<.5){for(const [i,j] of [[0,0],[3,0],[0,3],[3,3]])for(let q=0;q<3;q++)put(1,1,H,ex+i+.5,ry+q*H,ez+j+.5,black);
    for(let q=3;q<7;q++)for(const i of [1,3])for(const j of [1,3])put(2,2,H,ex+i,ry+q*H,ez+j,wood);}
  else if(clear)for(let i=0;i<2;i++){put(4,2,H,ex+2,ry,ez+1+i*3,dark);put(4,2,P,ex+2,ry+H,ez+1+i*3,white);}
}

// ================= MAGASINS (kind 5) : bâtiments commerciaux de plain-pied =================
// Le format découle de la largeur. Repère local : u le long de la façade, v vers le fond. C : rangées de briques sous toiture ; door : hauteur de la vitrine.
const STORE_TYPES={
  epicerie:  {ws:[44,48],   ds:[44,48],C:12,door:7,dh:3,tills:1,levels:2},
  superette: {ws:[64,72],   ds:[58,66],C:14,door:8,dh:5,tills:3,levels:3},
  supermarche:{ws:[96,100], ds:[86,94],C:16,door:8,dh:5,tills:6,levels:3}};
const storeType=w=>w<56?'epicerie':w<84?'superette':'supermarche';
const storeTheme=k=>Math.floor(k*97)%CITY_AWNINGS.length;
// Abscisse de l'entrée : à gauche, au centre ou à droite (lue aussi par props.js via lot.door, pour ne rien poser devant).
const storeDoor=(w,k)=>(w>>1)+(Math.floor(k*1013)%3-1)*2*Math.floor(w/8);
function collectStore(x0,z0,w,d,base,wallC,roof,k,put,doorSouth,bare){
  const type=storeType(w),T=STORE_TYPES[type],C=T.C,DOOR=T.door,dh=T.dh,theme=CITY_AWNINGS[storeTheme(k)],m=w>>1,e=storeDoor(w,k),lens=cityLens(false);
  const white=CITY_WHITE,gray=CITY_SIDEWALK,dark=CITY_ASPHALT,wood=palHex('Reddish Brown',0x582A12),tan=palHex('Dark Tan',0x958A73);
  const fill=(u,v,uw,vd,y,h,col)=>{   // rectangle local pavé avec les pièces réellement chargées
    const x=x0+u,z=doorSouth?z0+d-v-vd:z0+v,along=uw>=vd,L=along?uw:vd,D=along?vd:uw;
    for(let r=0;r<D;){
      const t=D-r>=2?2:1;
      for(let p=0;p<L;){
        const n=[8,6,4,3,2,1].find(l=>l<=L-p&&(along?hasBrickGeo(l,t,h):hasBrickGeo(t,l,h)))||1;
        if(along)put(n,t,h,x+p+n/2,y,z+r+t/2,col);else put(t,n,h,x+r+t/2,y,z+p+n/2,col);
        p+=n;
      }
      r+=t;
    }
  };
  const wall=(a,b,c,at,col)=>{const o=[];cityFill(a,b,c&1,lens,o,col);for(const p of o)at(p[0],p[1],p[2]);};
  const front=(a,b,c,col)=>wall(a,b,c,(u,n,cl)=>fill(u,0,n,1,base+c*H,H,cl),col);
  // baies vitrées entre a et b, montants tous les 6 tenons, sur les rangées [c0,c1)
  const glazing=(a,b,c0,c1)=>{for(let u=a;u<b;){
    const n=b-u<=7?b-u:6;put(n,1,(c1-c0)*H,x0+u+n/2,base+c0*H,doorSouth?z0+d-.5:z0+.5,GLASS_ID);u+=n;
    if(u<b){for(let c=c0;c<c1;c++)fill(u,0,1,1,base+c*H,H,dark);u++;}
  }};
  // ---- enveloppe : murs, vitrine, bandeau haut vitré, enseigne ----
  const s0=m-Math.min(m-3,type==='epicerie'?14:24),s1=w-s0;
  for(let c=0;c<C;c++){
    const y=base+c*H,high=c>DOOR&&c<C-4,sign=c>=C-4&&c<C-1;
    wall(0,w,c,(u,n,cl)=>fill(u,d-1,n,1,y,H,cl),wallC);
    for(const u of [0,w-1])wall(1,d-1,c,(v,n,cl)=>fill(u,v,1,n,y,H,cl),wallC);
    if(c===0){front(0,e-dh,c,theme);front(e+dh,w,c,theme);}
    else if(c<DOOR){for(const u of [0,w-1,e-dh-1,e+dh])fill(u,0,1,1,y,H,theme);}
    else if(c===DOOR)front(0,w,c,theme);
    else if(high){for(const u of [0,w-1])fill(u,0,1,1,y,H,wallC);}
    else if(sign){
      front(0,s0,c,wallC);front(s1,w,c,wallC);
      for(let u=s0,i=0;u<s1;u+=2,i++)fill(u,0,Math.min(2,s1-u),1,y,H,c===C-3&&i%3!==2&&i>0&&u+4<=s1?white:theme);
    }else front(0,w,c,wallC);
  }
  glazing(1,e-dh-1,1,DOOR);glazing(e+dh+1,w-1,1,DOOR);
  if(C-4>DOOR+1)glazing(1,w-1,DOOR+1,C-4);
  // ---- toiture plate, acrotère, climatisation ----
  const top=base+C*H;
  for(const y of [top,top+P])cityPlatesInto(x0,z0,w,d,y,roof,put);
  for(const y of [top+2*P,top+2*P+H]){fill(0,0,w,1,y,H,theme);fill(0,d-1,w,1,y,H,wallC);fill(0,1,1,d-2,y,H,wallC);fill(w-1,1,1,d-2,y,H,wallC);}
  for(let u=8;u+8<=w-8;u+=24){fill(u,d-14,6,4,top+2*P,H,gray);fill(u+1,d-13,4,2,top+2*P+H,P,dark);}
  if(bare==='shell')return;
  cityPlatesInto(x0+1,z0+1,w-2,d-2,base,type==='epicerie'?tan:gray,put);
  if(bare)return;

  // ---- aménagement : tiré au sort (mais identique à chaque reconstruction) ----
  let a=(Math.floor(k*4294967295)^(w*73856093)^(d*19349663))>>>0;
  const rnd=()=>{a=(a+0x6D2B79F5)>>>0;let t=Math.imul(a^a>>>15,a|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};
  const big=type==='supermarche',small=type==='epicerie';
  const produceLeft=rnd()<.5,rows=rnd()<.45,bakeryLeft=rnd()<.5,coin=rnd()<.5;
  const tillsRight=e<m?true:e>m?false:coin;
  const y0=base+P,back=big?d-18:d-1,goods=i=>CITY_AWNINGS[((i%CITY_AWNINGS.length)+CITY_AWNINGS.length)%CITY_AWNINGS.length];
  // Rayon : socle, niveaux de produits, tablettes. width 2 (mural) ou 4 (double face) ; alongU : parallèle à la façade.
  const shelf=(u,v,len,width,seedI,alongU)=>{
    const moduleId=width===4?'shop_shelf_double':'shop_shelf_wall',moduleLength=8;
    if(len>=moduleLength&&len%moduleLength===0){
      for(let p=0;p<len;p+=moduleLength)emitStoreProp(moduleId,x0,z0,u+(alongU?p:0),v+(alongU?0:p),y0,put,alongU?0:1);
      return;
    }
    const box=(p,q,pl,qw,y,h,col)=>alongU?fill(u+p,v+q,pl,qw,y,h,col):fill(u+q,v+p,qw,pl,y,h,col);
    box(0,0,len,width,y0,H,gray);
    for(let lv=0;lv<T.levels;lv++){
      const y=y0+H+lv*(H+P);
      for(let p=0;p<len;p+=2){const n=Math.min(2,len-p);
        box(p,0,n,2,y,H,goods(seedI+lv+(p>>1)));
        if(width===4)box(p,2,n,2,y,H,goods(seedI+lv+3+(p>>2)));
      }
      box(0,0,len,width,y+H,P,white);
    }
  };
  const fridge=(u,v,uw)=>{
    if(uw>=8&&uw%8===0){for(let q=0;q<uw;q+=8)emitStoreProp('shop_fridge',x0,z0,u+q,v,y0,put);return;}
    fill(u,v,uw,2,y0,H,dark);
    for(let lv=0;lv<=T.levels;lv++){const y=y0+H+lv*(H+P);
      for(let q=0;q<uw;q+=2)fill(u+q,v+1,Math.min(2,uw-q),1,y,H,(q+lv*2)%6<2?white:goods((q>>1)+lv));
      for(let q=0;q<uw;q+=8)fill(u+q,v,1,1,y,H,white);
      fill(u+uw-1,v,1,1,y,H,white);
      fill(u,v,uw,2,y+H,P,white);
    }
  };
  const bakery=(u,v,uw)=>{   // comptoir et étagères à pain
    if(uw>=8&&uw%8===0){for(let q=0;q<uw;q+=8)emitStoreProp('shop_bakery',x0,z0,u+q,v,y0,put);return;}
    fill(u,v,uw,1,y0,H,wood);fill(u,v,uw,1,y0+H,H,wood);fill(u,v,uw,1,y0+2*H,P,white);
    for(let q=1;q+2<=uw-1;q+=4)fill(u+q,v,2,1,y0+2*H+P,P,tan);
    for(let lv=0;lv<3;lv++){const y=y0+lv*(H+P);for(let q=0;q<uw;q+=4)fill(u+q,v+1,Math.min(3,uw-q),1,y,H,lv%2?tan:wood);fill(u,v+1,uw,1,y+H,P,white);}
  };
  const crate=(u,v,i)=>{if(emitStoreProp('shop_crate',x0,z0,u,v,y0,put))return;fill(u,v,4,4,y0,H,wood);for(let p=0;p<4;p++)for(let q=0;q<4;q++)if((p+q)%2===0)fill(u+p,v+q,1,1,y0+H,P,goods(i));};
  const checkout=(u,v)=>{
    if(emitStoreProp('shop_checkout',x0,z0,u,v,y0,put))return;
    fill(u,v,2,6,y0,H,white);fill(u,v,2,6,y0+H,H,theme);
    fill(u,v,2,4,y0+2*H,P,dark);fill(u,v+4,2,2,y0+2*H,H,gray);fill(u,v+5,2,1,y0+3*H,H,dark);
  };
  // caisses d'un côté de l'entrée
  const doorA=e-dh-3,doorB=e+dh+3;
  for(let i=0,u=tillsRight?doorB:doorA-2;i<T.tills&&u>=3&&u+2<=w-3;i++,u+=tillsRight?7:-7)checkout(u,5);
  // de l'autre côté : chariots près de la porte, puis étals de saison
  const left=tillsRight,lo=left?3:doorB,hi=left?doorA:w-3;
  let cur=left?hi:lo;const step=(n,gap)=>{const u=left?cur-n:cur;if(u<lo||u+n>hi)return null;cur+=left?-(n+gap):n+gap;return u;};
  if(!small)for(let i=0;i<(big?4:2);i++){const u=step(2,2);if(u===null)break;fill(u,3,2,3,y0,P,dark);fill(u,3,2,3,y0+P,H,gray);fill(u,6,2,1,y0+P+H,P,theme);}
  for(let i=0;i<(big?5:2);i++){const u=step(4,3);if(u===null)break;crate(u,4,i+1);}
  // fruits et légumes le long d'un mur, rayon mural le long de l'autre
  for(let v=16,i=0;v+4<=back-6;v+=7,i++)crate(produceLeft?1:w-5,v,i);
  shelf(produceLeft?w-3:1,16,back-22,2,2,false);
  // fond : réfrigérés d'un côté, boulangerie de l'autre (allée centrale libre)
  const spans=[[6,m-4],[m+4,w-6]];
  spans.forEach(([p,q],i)=>{if((i===0)===bakeryLeft)bakery(p,back-2,q-p);else fridge(p,back-2,q-p);});
  // rayons du milieu : en profondeur ou en travers
  const U0=produceLeft?11:9,U1=produceLeft?w-9:w-11,vEnd=back-9;
  if(rows){
    for(let v=17,i=0;v+4<=vEnd;v+=11,i++)for(const [p,q] of [[U0,m-4],[m+4,U1]]){const len=q-p;if(len>=6)shelf(p,v,len,4,i+(p>m?3:0),true);}
  }else{
    for(let o=4,i=1;o<w;o+=11,i++){
      if(m+o+4<=U1)shelf(m+o,17,vEnd-17,4,i,false);
      if(m-o-4>=U0)shelf(m-o-4,17,vEnd-17,4,i+2,false);
    }
  }
  if(big){   // réserve : cloison percée d'une porte, palettes
    for(let c=0;c<C;c++){
      const wallRow=(y,h,col)=>{wall(1,m-3,c,(u,n,cl)=>fill(u,back,n,1,y,h,cl),col);wall(m+3,w-1,c,(u,n,cl)=>fill(u,back,n,1,y,h,cl),col);};
      if(c===0){wallRow(y0,P,white);wallRow(y0+P,P,white);}
      else if(c<6)wallRow(base+c*H,H,white);
      else wall(1,w-1,c,(u,n,cl)=>fill(u,back,n,1,base+c*H,H,cl),c===6?theme:white);
    }
    for(let u=4,i=0;u+6<=w-4;u+=10,i++){if(Math.abs(u+3-m)<9)continue;
      for(const v of [d-6,d-12])for(let q=0;q<2+(i+(v&2))%3;q++)fill(u,v,6,4,y0+q*H,H,q%2?wood:tan);}
  }
  // panneaux d'allée suspendus : ils occupent la hauteur
  if(!small)for(const u of [m-14,m+10]){
    const v=Math.floor(back/2),y=base+(C-5)*H;
    fill(u,v,4,1,y,H,theme);fill(u,v,4,1,y+H,P,white);
    for(const q of [u,u+3]){for(let c=1;c<4;c++){if(c===1){fill(q,v,1,1,y+H+P,P,dark);fill(q,v,1,1,y+H+2*P,P,dark);}else fill(q,v,1,1,y+c*H,H,dark);}
      fill(q,v,1,1,y+4*H,P,dark);fill(q,v,1,1,y+4*H+P,P,dark);}
  }
  // éclairage au plafond
  for(let u=8;u+1<w-4;u+=12)for(let v=8;v+4<d-4;v+=12){
    if(big&&v<=back&&v+4>back)continue;                       // pas à travers la cloison de la réserve
    fill(u,v,1,4,top-P,P,LAMP_ID);
  }
}
function collectBuilding(x0,z0,w,d,base,courses,wallC,roof,kind,k,put,doorSouthArg,bare=false){   // bare : coque vide (sol seul, ni cloisons ni meubles)
  if(kind===5)return collectStore(x0,z0,w,d,base,wallC,roof,k,put,doorSouthArg===undefined?k<.5:doorSouthArg,bare);
  if(kind>=3)return collectCarLot(x0,z0,w,d,base,courses,wallC,roof,kind,put,doorSouthArg===undefined?k<.5:doorSouthArg);
  if(kind===2){cityFacade(x0,z0,w,d,base,courses,wallC,put,doorSouthArg===undefined?k<.5:doorSouthArg,true);return collectHouse(x0,z0,w,d,base,courses,wallC,roof,k,put,doorSouthArg,bare);}   // maisons : murs texturés, bordures, fenêtres cadrées, porte, toit à pignons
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
  if(bare&&bare!=='shell')cityPlatesInto(x0+1,z0+1,w-2,d-2,base,floorC,put);   // les coques détaillées reçoivent leur vrai sol avec l'intérieur différé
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
      const B=kind===1&&!dr&&c>=S&&c%S<5&&c<Math.floor(courses/S)*S?cityBalconies(x0,z0,w,d,wallC):null,bal=B&&B.side===dir?B.groups.map(g=>g.door):[];
      cityOpen(cityRow(w,c,{door:dr?doorHalf:0,windows},lensX,wallC),bal,lensX,wallC,c).forEach(p=>{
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
      const B=kind===1&&c>=S&&c%S<5&&c<Math.floor(courses/S)*S?cityBalconies(x0,z0,w,d,wallC):null;
      cityOpen(cityRow(d-2,c,{door:0,windows},lensZ,wallC),B&&B.side===dir?B.groups.map(g=>[g.door[0]-1,g.door[1]]):[],lensZ,wallC,c).forEach(p=>{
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
    const hole=buildingStair(x0,z0,w,d,Math.floor(courses/S),S,doorSouth);
    for(const y of [yr,yr+P]){
      if(!hole){cityPlatesInto(x0,z0,w,d,y,roof,put);continue;}
      const {x,z,len}=hole;
      for(const [px,pz,pw,pd] of [[x0,z0,w,z-z0],[x0,z+len,w,z0+d-z-len],[x0,z,x-x0,len],[x+10,z,x0+w-x-10,len]])if(pw>0&&pd>0)cityPlatesInto(px,pz,pw,pd,y,roof,put);
    }
    cityFacade(x0,z0,w,d,base,courses,wallC,put,doorSouth,false);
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
//  · Plan (repère local : a = largeur, b = profondeur depuis la façade de la porte), sans couloir : voir buildPlan().
//      - escalier à demi-tour (10 x 15) à gauche, à droite ou au fond selon le bâtiment, avec 4 rangées d'accès ;
//      - le reste est découpé récursivement en pièces de tailles variées, différentes à chaque niveau ;
//      - portes : arbre couvrant passant par le hall et le séjour ; cuisine / hall parfois ouverts sur le séjour ;
//      - immeubles : hall commun et deux logements traversants, souvent inégaux.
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
  // ---- plan : escalier à demi-tour (position variable) + pièces découpées librement, reliées par des portes (sans couloir) ----
  const rise=HOUSE_STAIR_RISE,nSteps=Math.round(S*H/(rise*P)),rpf=nSteps/2,rows=rpf-1,LAND=4,SL=rows+LAND;
  const minPd=apt?6:13;
  const canStairs=floors>1&&nSteps%2===0&&Math.abs(nSteps*rise*P-S*H)<1e-6&&hasBrickGeo(4,1,H)&&hasBrickGeo(4,1,P)&&IW>=(apt?28:22)&&ID>=minPd+SL;
  const nLevels=canStairs?floors:1,nFlights=canStairs&&apt?floors:nLevels-1;   // immeubles : une volée de plus, jusqu’au toit
  const pick=(l,u)=>l[Math.floor(u*l.length)%l.length];
  let stair=null;
  const flats=apt&&IW>=42&&ID>=40;
  if(canStairs){
    const xs=apt?[cx-5]:IW>=28?[0,IW-10,cx-5]:[0,IW-10];
    const pds=[];for(let p=minPd;p<=ID-SL;p++)if(p+SL===ID||ID-p-SL>=9)pds.push(p);
    const c0=pick(xs,R(5)),Pd=pick(pds,R(6)),open=[];
    const P0=flats?Math.min(19,ID-SL):Pd;for(let b=P0;b<P0+SL;b++)for(let a=c0;a<c0+10;a++)open.push(at(a,b));
    stair={c0,Pd:flats?Math.min(19,ID-SL):Pd,LAND,rows,rpf,open,back:Math.floor(R(7)*3)};
  }
  const buildPlan=f=>{
    let seq=1000+f*601;const q=()=>R(seq++);
    const id=new Int16Array(N).fill(-1),rooms=[],full=apt||f===0;
    const fill=(a0,a1,b0,b1,v)=>{for(let b=b0;b<b1;b++)for(let a=a0;a<a1;a++)id[at(a,b)]=v;};
    const room=(a0,a1,b0,b1,unit,kind)=>{rooms.push({a0,a1,b0,b1,unit,side:0,zi:0,corr:-1,kind});fill(a0,a1,b0,b1,rooms.length-1);};
    // découpe récursive d'une zone : coupe le grand côté à une position au hasard, jamais sur une vitre ni devant la porte d'entrée
    const split=(a0,a1,b0,b1,unit,target)=>{
      const w=a1-a0,h=b1-b0;if(w<4||h<4)return;
      if(w*h>target){
        for(const vert of (w>=h?[true,false]:[false,true])){
          const lo=(vert?a0:b0)+8,hi=(vert?a1:b1)-9,cand=[];
          for(let c=lo;c<=hi;c++){
            if(vert&&((b0===0&&(near(frontG,c,1)||Math.abs(c-cx)<=dhw+1))||(b1===ID&&near(backG,c,1))))continue;
            if(!vert&&(a0===0||a1===IW)&&near(sideG,c,1))continue;
            cand.push(c);
          }
          if(!cand.length)continue;
          const c=pick(cand,q());
          if(vert){split(a0,c,b0,b1,unit,target);split(c+1,a1,b0,b1,unit,target);}
          else{split(a0,a1,b0,c,unit,target);split(a0,a1,c+1,b1,unit,target);}
          return;
        }
      }
      room(a0,a1,b0,b1,unit,'bedroom');
    };
    const target=()=>full&&!apt?170+q()*200:100+q()*130;
    const zone=(a0,a1,b0,b1,unit)=>split(a0,a1,b0,b1,unit,target());
    let hall=-1,plan=null;
    // APPARTEMENTS : palier -> entrée -> séjour + cuisine, salle de bains, dégagement, chambres
    const flat=(s,unit)=>{
      const F=cx-6,X=(u0,u1)=>s?[IW-F+u0,IW-F+u1]:[F-u1,F-u0];   // u = distance au mur de la cage : l'entrée touche le palier
      const add=(u0,u1,b0,b1,kind)=>{room(...X(u0,u1),b0,b1,unit,kind);return rooms.length-1;};
      const more=(r,u0,u1,b0,b1)=>fill(...X(u0,u1),b0,b1,r);
      const L=11+Math.floor(q()*2),M=L+9,D=M+7,kw=7+(F>16&&q()<.5?1:0),two=q()<.75,dw=two?12:9;
      const sej=add(0,F-kw-1,0,L,'living'),cui=add(F-kw,F,0,L,'kitchen');
      const ent=add(0,7,L+1,M,'hall'),sdb=add(8,F>=22?15:F,L+1,M,'bath'),deg=add(0,dw,M+1,D,'hall');
      if(F>=22)more(cui,16,F,L,M);
      const c1=add(0,two?7:F,D+1,ID,'bedroom'),c2=two?add(8,F,D+1,ID,q()<.7?'bedroom':'study'):-1;
      if(F>dw+1)more(two?c2:c1,dw+1,F,M+1,D+1);
      plan.push([hall,ent],[ent,sej,1],[ent,deg],[deg,sdb],[deg,c1],[sej,cui,q()<.6?1:0]);if(two)plan.push([deg,c2]);
      return{sej,c1};
    };
    if(flats){
      const c0=cx-5,c1=c0+10,Pd=stair?stair.Pd:19,WR=Pd+SL;plan=[];
      // rez-de-chaussée : hall d'entrée ; aux étages : palier compact, et l'avant devient un bureau d'un des logements
      const front=f>0&&stair?Pd-7:0;
      hall=rooms.length;room(c0,c1,front,Pd,0,'hall');
      const F=[flat(0,1),flat(1,2)],beds=F.map(x=>x.c1);
      if(front){const s=Math.floor(q()*2);room(c0,c1,0,front-1,s+1,'study');plan.push([F[s].sej,rooms.length-1]);}
      if(ID-WR-1>=8){const s=stair?stair.back&1:0;room(c0,c1,WR+1,ID,s+1,'study');plan.push([beds[s],rooms.length-1]);}
      if(stair)for(const i of stair.open)id[i]=-2;
    }else if(stair){
      const {c0,Pd}=stair,c1=c0+10,WR=Pd+SL,y0=Pd-4;
      hall=rooms.length;room(c0,c1,apt?0:y0,Pd,0,'hall');
      if(apt){
        // deux logements traversants ; la zone derrière la cage va à l'un, à l'autre, ou se partage (logements inégaux)
        zone(0,c0-1,0,ID,1);zone(c1+1,IW,0,ID,2);
        if(ID-WR-1>=8){
          if(stair.back<2)zone(c0,c1,WR+1,ID,stair.back+1);
          else{room(c0,c0+5,WR+1,ID,1,'bedroom');room(c0+6,c1,WR+1,ID,2,'bedroom');}
        }
      }else{
        // à l'étage : un palier qui s'avance vers la façade et dessert les chambres
        if(f>0&&y0>=17){
          fill(c0,c1,y0-7,y0,hall);rooms[hall].b0=y0-7;
          zone(0,IW,0,y0-8,0);
          if(c0>8)zone(0,c0-1,y0-7,y0-1,0);
          if(IW-c1>8)zone(c1+1,IW,y0-7,y0-1,0);
        }else zone(0,IW,0,y0-1,0);
        if(c0>0)zone(0,c0-1,y0,ID,0);
        if(c1<IW)zone(c1+1,IW,y0,ID,0);
        if(ID-WR-1>=8)zone(c0,c1,WR+1,ID,0);
      }
      for(const i of stair.open)id[i]=-2;   // volées et palier de repos : hors pièces
    }else zone(0,IW,0,ID,0);
    // voisinages : suites de cases de mur séparant deux pièces
    const links=new Map();
    for(const vert of [true,false]){
      const L=vert?IW:ID,M=vert?ID:IW;
      for(let l=1;l<L-1;l++){
        let run=[],key='';
        for(let m=0;m<=M;m++){
          let k='',c=0;
          if(m<M){
            const a=vert?l:m,b=vert?m:l;c=at(a,b);
            if(id[c]===-1){const u=id[vert?c-1:c-IW],v=id[vert?c+1:c+IW];if(u>=0&&v>=0&&u!==v)k=Math.min(u,v)+','+Math.max(u,v);}
          }
          if(k!==key){
            if(key){const e=links.get(key)||{i:+key.split(',')[0],j:+key.split(',')[1],runs:[],all:[]};
              e.all.push(...run);if(run.length>=4)e.runs.push({vert,cells:run});links.set(key,e);}
            run=[];key=k;
          }
          if(k)run.push(c);
        }
      }
    }
    const E=[...links.values()],area=r=>(r.a1-r.a0)*(r.b1-r.b0),entry=id[at(cx,0)];
    // rôles, logement par logement (les appartements ont déjà leurs rôles)
    for(const unit of plan?[]:new Set(rooms.map(r=>r.unit))){
      const free=rooms.map((r,i)=>i).filter(i=>rooms[i].unit===unit&&i!==hall);
      const take=(score,kind,from=free)=>{let bi=-1,bv=-Infinity;for(const i of from){const v=score(i)*(1+.25*q());if(v>bv){bv=v;bi=i;}}
        if(bi>=0){rooms[bi].kind=kind;free.splice(free.indexOf(bi),1);}return bi;};
      if(full&&free.length){
        const lv=take(i=>area(rooms[i])*(i===entry?1.6:1),'living');
        const nb=free.filter(i=>E.some(e=>(e.i===lv&&e.j===i)||(e.j===lv&&e.i===i)));
        take(i=>area(rooms[i]),'kitchen',nb.length?nb:free);
      }
      if(free.length)take(i=>1/area(rooms[i]),'bath');
      free.forEach((i,k)=>{rooms[i].kind=k>0&&q()<.3?'study':'bedroom';});
    }
    // portes : arbre couvrant qui passe d'abord par le hall et le séjour, jamais à travers la salle de bains si possible
    const COST={hall:0,living:1,kitchen:3,study:6,bedroom:8,bath:30};
    const occ0=new Uint8Array(N),dg=new Uint8Array(N),reached=new Set([hall>=0?hall:entry>=0?entry:0]),entered=new Set();
    const openAll=(e,v)=>{for(const c of e.all)id[c]=v;};
    const door=e=>{
      const r=pick(e.runs,q()),p=Math.floor(q()*(r.cells.length-3)),step=r.vert?1:IW;
      for(const c of r.cells.slice(p,p+4)){dg[c]=1;for(let k=1;k<=2;k++){occ0[c-k*step]=2;occ0[c+k*step]=2;}}
    };
    const link=(i,j)=>E.find(e=>(e.i===i&&e.j===j)||(e.i===j&&e.j===i));
    if(plan)for(const [i,j,wide] of plan){const e=link(i,j);if(e&&(wide||!e.runs.length))openAll(e,i);else if(e)door(e);}
    while(!plan&&reached.size<rooms.length){
      let best=null,bv=Infinity,to=-1,forced=false;
      for(const e of E){
        const x=reached.has(e.i),y=reached.has(e.j);if(x===y||!e.runs.length)continue;
        const from=rooms[x?e.i:e.j],n=x?e.j:e.i,u=rooms[n].unit;
        if(from.unit!==u&&(from.unit!==0||entered.has(u)))continue;   // une seule porte palière par logement
        const v=COST[from.kind]*4+COST[rooms[n].kind]*(from.unit!==u?6:1)+q()*3;
        if(v<bv){bv=v;best=e;to=n;}
      }
      if(!best){   // pièce sans place pour une porte : on abat la cloison
        best=E.find(e=>reached.has(e.i)!==reached.has(e.j)&&rooms[e.i].unit===rooms[e.j].unit)||E.find(e=>reached.has(e.i)!==reached.has(e.j));
        if(!best)break;
        to=reached.has(best.i)?best.j:best.i;forced=true;
      }
      reached.add(to);entered.add(rooms[to].unit);
      if(forced)openAll(best,to);else door(best);
    }
    // espaces ouverts : cuisine américaine, séjour ouvert sur le hall
    for(const e of plan?[]:E){
      const x=rooms[e.i],y=rooms[e.j],ks=[x.kind,y.kind].sort().join();
      if(x.unit===y.unit&&((ks==='kitchen,living'&&q()<.55)||(ks==='hall,living'&&q()<.5)))openAll(e,x.kind==='living'?e.i:e.j);
    }
    const wg=new Uint8Array(N),regB=new Uint8Array(N);
    for(let b=0;b<ID;b++)for(let a=0;a<IW;a++){
      const i=at(a,b),v=id[i];
      if(v===-1){wg[i]=(a>0&&id[i-1]===-1)||(a<IW-1&&id[i+1]===-1)?1:2;occ0[i]=1;regB[i]=dg[i]?1:0;}
      else if(v===-2){occ0[i]=1;regB[i]=1;}
      else regB[i]=v===hall?1:2+v;
    }
    for(let b=0;b<4;b++)for(let a=cx-3;a<cx+3;a++)if(!occ0[at(a,b)])occ0[at(a,b)]=2;   // entrée dégagée
    return{wg,dg,occ0,regB,rooms};
  };
  const plans=[];
  for(let f=0;f<nLevels;f++)plans.push(buildPlan(f));
  out.plans=plans;out.apt=stair;   // lus seulement pour le débogage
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
  const openingOf=()=>stair.open;   // trémie des dalles : volées + palier de repos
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
    if(nFlights>0){
      // Escalier d'immeuble : 2 volées par étage, côte à côte autour d'un noyau plein, reliées par un palier de repos au fond de la cage.
      // Volée A (côté gauche) : de la dalle du niveau jusqu'au palier de repos ; volée B (côté droit) : retour jusqu'à la dalle du niveau suivant.
      // Les marches sont des briques en porte-à-faux contre le mur de la cage (un étage au-dessus, la volée de l'étage suivant passe 21 plaques plus haut : tête dégagée partout).
      const {c0,Pd,rows,LAND,rpf}=stair,T=Math.round(S*H/P),colA=c0,colB=c0+6,Lt=rpf*rise;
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
    }
    // ---- mobilier + lampes ----
    const FUR=houseFurniture(),lampOk=hasBrickGeo(2,2,P);
    const lamp=(a,b,f)=>{if(lampOk)putL(a,b,2,2,yF(f)+S*H-P,P,LAMP_ID);};
      const id0=new Set(stair?stair.open:[]);
  for(let f=0;f<nLevels;f++){
      const pl=plans[f],occ=Uint8Array.from(pl.occ0),yb=yF(f)+P;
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
          // un meuble ne doit jamais couper un passage : on essaie les emplacements jusqu'à en trouver un qui laisse tout accessible
          const reach=()=>{
            const ok=i=>{const x=i%IW,y=(i-x)/IW;return x>=rm.a0-2&&x<rm.a1+2&&y>=rm.b0-2&&y<rm.b1+2&&(!pl.wg[i]||pl.dg[i])&&occ[i]!==3&&!(stair&&id0.has(i));};
            const seen=new Uint8Array(N);let parts=0;   // nombre de zones séparées : un meuble ne doit pas en créer une de plus
            for(let s0=0;s0<N;s0++){
              if(seen[s0]||!ok(s0))continue;
              parts++;seen[s0]=1;const todo=[s0];
              while(todo.length){const i=todo.pop(),x=i%IW;for(const j of [x?i-1:-1,x<IW-1?i+1:-1,i-IW,i+IW])if(j>=0&&j<N&&!seen[j]&&ok(j)){seen[j]=1;todo.push(j);}}
            }
            return parts;
          };
          const before=reach(),first=Math.floor(rr(50+ii)*cand.length)%cand.length;let spot=null;
          for(let t=0;t<Math.min(cand.length,12)&&!spot;t++){
            const c2=cand[(first+t*7)%cand.length],[,a2,b2,w2,d2]=c2,saved=[];
            for(let j=0;j<d2;j++)for(let i=0;i<w2;i++){const k=at(a2+i,b2+j);saved.push([k,occ[k]]);occ[k]=3;}
            if(reach()<=before)spot=c2;
            for(const [k,v] of saved)occ[k]=v;
          }
          if(!spot)return;
          const [sd,a,b,aw,bd]=spot;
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
  if(bare&&bare!=='shell')cityPlatesInto(x0+1,z0+1,w-2,d-2,base,floorC,put);   // les coques détaillées reçoivent leur vrai sol avec l'intérieur différé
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
  const x0=lot.x0-HALF,z0=lot.z0-HALF,base=(lot.level||CITY_LEVEL)*P;
  // La coque et les meubles ne partagent pas le même coût : poser la coque vide
  // tout de suite, puis ne calculer l'intérieur qu'à l'approche d'une ouverture.
  if(LOD_TIERS[tier].interior){
    const shell=[];
    collectBuilding(x0,z0,lot.w,lot.d,base,lot.courses,lot.wall,lot.roof,lot.kind,lot.k,
      (w,d,h,x,y,z,col,shape)=>shell.push([w,d,h,x,y,z,col,shape||false]),lot.doorSouth,'shell');
    for(const a of shell)cityAddBrick(a[0],a[1],a[2],a[3],a[4],a[5],a[6],tier,a[7]);
    if(activeChunkBuild){
      const shellCounts=new Map();
      for(const a of shell){const key=interiorPieceKey(a);shellCounts.set(key,(shellCounts.get(key)||0)+1);}
      activeChunkBuild.interiorJobs.push({lot,shellCounts,openings:buildingInteriorOpenings(lot)});
    }
    return;
  }
  collectBuilding(x0,z0,lot.w,lot.d,base,lot.courses,lot.wall,lot.roof,lot.kind,lot.k,
    (w,d,h,x,y,z,col,shape)=>cityAddBrick(w,d,h,x,y,z,col,tier,shape),lot.doorSouth,!LOD_TIERS[tier].interior);   // coque vide là où rien ne se voit à travers les vitres (voir LOD_TIERS)
}
function interiorPieceKey(a){return a[0]+','+a[1]+','+a[2]+','+a[3]+','+a[4]+','+a[5]+','+a[6]+','+(a[7]||'');}
// Environnement fourni à props.js : tout ce qu'il doit savoir du monde, sans accès direct à ses variables.
function cityPropsEnv(){
  return{HALF,CS,pitch:CITY_PITCH,hw:CITY_HW,ch:CITY_CH,block:CITY_BLOCK,level:CITY_LEVEL,H,P,has:hasBrickGeo,plates:cityPlatesInto,shift:cityShift,graph:cityGraph,
    hash:(a,b,k)=>hsh(a,b,seed+k),lots:cityLots,
    walk:CITY_WALK_LEVEL,yAt:(ix,iz)=>cellL(ix,iz)*P,roadKind:(ix,iz)=>{const k=cityRoadKind(ix,iz,cellL(ix,iz));return k===5?2:k;},   // 5 (trottoir intérieur) reste « trottoir » (2) pour props.js
    curb:CITY_CURB,sidewalkInfo:citySidewalkInfo,
    sidewalk:(ix,iz)=>{const L=cellL(ix,iz);if(L!==CITY_WALK_LEVEL)return false;const k=cityRoadKind(ix,iz,L);return k===2||k===5;},
    ground:(c,ix,iz)=>{const L=cellL(ix,iz);if(L!==CITY_LEVEL&&L!==CITY_WALK_LEVEL)return false;const wx=ix-HALF+.5,wz=iz-HALF+.5,ci=cityInfo(wx,wz);
      return!!ci&&ci.gx===c.gx&&ci.gz===c.gz&&Math.hypot(wx-c.cx,wz-c.cz)<=c.radius*.9&&cityRoadClassRaw(ix,iz)===0;}};
}
// Diagnostic des blocages : nomme la sous-étape d'un chunk qui dépasse 25 ms (une sous-étape ne peut pas être interrompue).
function cityTimed(label,fn){const t=performance.now(),r=fn(),ms=performance.now()-t;if(ms>25)console.warn('[Détail chunk] '+label+' · '+Math.round(ms)+' ms');return r;}
function* citySteps(cx,cz,tier=0){   // tous les LOD : seules les pièces et leur résolution changent
  const list=cityTimed('recherche des villes',()=>chunkCities(cx,cz));if(!list.length)return;
  yield;
  const env=cityPropsEnv(),putDecor=(w,d,h,x,y,z,col,shape)=>cityAddBrick(w,d,h,x,y,z,col,tier,shape,true),putBuilding=(w,d,h,x,y,z,col,shape)=>cityAddBrick(w,d,h,x,y,z,col,tier,shape,false);
  if(LOD_TIERS[tier].props&&window.BrickProps&&BrickProps.cityDecor){
    for(const c of list){
      try{
        const work=BrickProps.cityDecor(env,c,cx,cz,tier,putDecor);
        if(work&&typeof work.next==='function'){
          let step;do{step=work.next();if(!step.done)yield;}while(!step.done);
        }else cityTimed('mobilier urbain niveau '+tier,()=>work);
      }catch(e){console.error('[Décor de ville] erreur :',e);}
      yield;
    }
  }
  if(LOD_TIERS[tier].objects&&tier===0){   // niveaux ≥ 1 : voir makeFarScenery()
    const sx=cx*CS,sz=cz*CS;
    for(const c of list){
      streetSpots(c,sx,sz);
      const cix=c.cx+HALF,ciz=c.cz+HALF;
      const bi0=Math.floor((sx-cix)/CITY_PITCH)-1,bi1=Math.floor((sx+CS-cix)/CITY_PITCH)+1,bj0=Math.floor((sz-ciz)/CITY_PITCH)-1,bj1=Math.floor((sz+CS-ciz)/CITY_PITCH)+1;
      for(let bj=bj0;bj<=bj1;bj++)for(let bi=bi0;bi<=bi1;bi++)for(const lot of cityTimed('découpage des lots',()=>cityLots(c,bi,bj))){
        const mx=lot.x0+lot.w/2,mz=lot.z0+lot.d/2;
        if(mx<sx||mx>=sx+CS||mz<sz||mz>=sz+CS)continue;
        if(lot.shop!==undefined){const x=lot.x0-HALF,z=lot.z0-HALF;(window.BrickShops=window.BrickShops||new Map()).set(x+','+z,lot.shop);
          (window.BrickAisles=window.BrickAisles||new Map()).set(x+','+z,{x:x+lot.w/2,z:z+lot.d/2,y:(lot.level||CITY_LEVEL)*P});}
        cityTimed('bâtiment '+lot.w+'x'+lot.d+' niveau '+tier,()=>{buildCityBrickBuilding(lot,tier);if(tier===0)cityAwning(lot,tier);});
        yield;
      }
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
  // Les chunks lointains restent affichés jusqu'à leur remplacement ; les chunks détaillés (collisions) sont refaits directement.
  // Tout reste affiché jusqu'à son remplacement. Près du joueur, seules les collisions sont retirées pour permettre la reconstruction.
  extensionChunks.forEach((c,key)=>{
    if(c.replaces){const p=c.replaces;c.replaces=null;hideChunk(c);extensionChunks.set(key,p);c=p;}
    if(c.tier===0)c.bricks.forEach(b=>{if(!b.noGrid){gridRemove(b);b.noGrid=true;}});
    c.stale=true;
  });
  const live=j=>extensionChunks.get(j.key)===j.chunk&&!j.chunk.dead;
  objectQueue=objectQueue.filter(live);decorQueue=decorQueue.filter(live);interiorQueue=interiorQueue.filter(live);
  extCenter.x=NaN;syncExtensionChunks(true);
};

// Pose une liste de pièces : niveau 0 → vraies briques (collisions, recouvrement vérifié) ; niveaux lointains → mêmes pièces allégées, même contrôle du relief.
const pieceOk=a=>a[6]===GLASS_ID||(typeof a[8]==='string'?!!geoCache[a[8]]:hasBrickGeo(a[0],a[1],a[2]));
function placeDecor(chunk,list,noCam,checkTerrain){
  if(chunk.tier===0){tryBuild(list,noCam);return;}
  for(const a of list)if(!pieceOk(a)||(checkTerrain&&a[4]<terrMax(a[3]-a[0]/2,a[5]-a[1]/2,a[0],a[1])-.001))return;   // tout ou rien, comme tryBuild()
  for(const a of list)addFarPiece(a[0],a[1],a[2],a[3],a[4],a[5],a[6],a[8]||false);
}
function decorateChunk(cx,cz,chunk){   // arbres et cactus : même code à tous les niveaux (niveau 0 : file decorQueue ; au loin : synchrone)
  if(!LOD_TIERS[chunk.tier].objects)return;
  const sx=cx*CS,sz=cz*CS,lv=extLevels(cx,cz);
  const density=chunk.tier===0?.04:chunk.tier===1?.02:chunk.tier===2?.007:.002;
  for(let z=4;z<CS-4;z++)for(let x=4;x<CS-4;x++){
    const ix=sx+x,iz=sz+z,roll=hsh(ix,iz,seed+101);
    if(roll>=density)continue;
    const L=lv[z*CS+x];if(L<1||isSlopeCell(ix,iz))continue;   // pas de décor sur une pente
    const type=terrainType(ix,iz,L),top=L*P,wx=ix-HALF+.5,wz=iz-HALF+.5,mo=climateAt(wx,wz).moisture;let list=null;
    if(cityBlocksNature(wx,wz))continue;
    if(type===0&&L>=2&&L<=9&&roll<(mo>.5?.018:mo>.38?.010:.004)){
      const leaf=hsh(ix,iz,seed+102)<.6?G.leafLight:G.leafDark,trunk=G.trunk;
      const height=6+Math.floor(hsh(ix,iz,seed+103)*3);
      // Rayon détaillé : arbre complet. Hors de celui-ci : tronc et couronne cubiques.
      list=chunk.tier>=1
        ?[[1,1,height*H,wx,top+height*H/2,wz,trunk],[chunk.tier>=3?3:4,chunk.tier>=3?3:4,chunk.tier>=3?3*H:4*H,wx,top+(height+2)*H,wz,leaf]]
        :treeBricks(wx,top,wz,height,leaf,trunk);
    }else if(type===1&&mo<.46&&L<=9&&roll<.04){
      const n=chunk.tier>=2?1:2+Math.floor(hsh(ix,iz,seed+104)*3);list=[];
      for(let k=0;k<n;k++)list.push([1,1,H,wx,top+k*H,wz,G.cactus]);
    }
    if(list)placeDecor(chunk,list,true,true);
  }
}
// Libère un lot instancié (coquille de géométrie partagée : seul le VAO est libéré) ou un maillage fusionné (géométrie propre).
function disposeBatch(m){aoDisposeLow(m);if(m.parent)m.parent.remove(m);else scene.remove(m);const g=m.geometry;if(g){if(g.userData&&g.userData.shell){g.attributes={};g.index=null;}g.dispose();}if(m.dispose)m.dispose();}
const disposePart=m=>m.isInstancedMesh?disposeBatch(m):disposeMesh(m);
function clearExtensionChunk(chunk){farForget(chunk);
  chunk.dead=true;chunk.clearing=true;
  if(chunk.batches){chunk.batches.forEach(disposeBatch);chunk.batches.length=0;}
  if(chunk.heldDecor){chunk.heldDecor.forEach(disposePart);chunk.heldDecor=null;}   // décor de l'ancien niveau, jamais remplacé
  chunk.bricks.slice().forEach(removeBrick);
  if(chunk.meshes.slopeCells){chunk.meshes.slopeCells.forEach(([k,a])=>{if(slopeSurface.get(k)===a)slopeSurface.delete(k);});chunk.meshes.slopeCells=null;}
  chunk.meshes.forEach(disposeMesh);chunk.meshes.length=0;
  if(chunk.root&&chunk.root.parent)chunk.root.parent.remove(chunk.root);
}
// ---------- Silhouettes lointaines (niveaux ≥ 1) ----------
// Mêmes emprise, hauteur, couleurs, fenêtres, porte et toit que le bâtiment détaillé (voir collectBuilding / collectHouse), en faces planes.
// Un seul maillage par chunk, construit avec le terrain : ni pièces, ni file d'attente, ni simplification.
function makeFarScenery(cx,cz,chunk){
  const P_=[],N_=[],C_=[],I=[];
  const quad=(pts,n,color)=>{const rgb=linRGB(color),v=P_.length/3;for(const p of pts){P_.push(p[0],p[1],p[2]);N_.push(n[0],n[1],n[2]);C_.push(rgb[0],rgb[1],rgb[2]);}I.push(v,v+1,v+2,v,v+2,v+3);};
  const box=(x0,y0,z0,x1,y1,z1,color)=>{
    quad([[x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0]],[0,1,0],color);
    quad([[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]],[0,0,1],color);
    quad([[x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0]],[0,0,-1],color);
    quad([[x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1]],[1,0,0],color);
    quad([[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0]],[-1,0,0],color);
  };
  const sx=cx*CS,sz=cz*CS;
  for(const c of chunkCities(cx,cz)){
    const cix=c.cx+HALF,ciz=c.cz+HALF;
    const bi0=Math.floor((sx-cix)/CITY_PITCH)-1,bi1=Math.floor((sx+CS-cix)/CITY_PITCH)+1,bj0=Math.floor((sz-ciz)/CITY_PITCH)-1,bj1=Math.floor((sz+CS-ciz)/CITY_PITCH)+1;
    for(let bj=bj0;bj<=bj1;bj++)for(let bi=bi0;bi<=bi1;bi++)for(const lot of cityLots(c,bi,bj)){
      const mx=lot.x0+lot.w/2,mz=lot.z0+lot.d/2;
      if(mx>=sx&&mx<sx+CS&&mz>=sz&&mz<sz+CS)farBuilding(lot,box,quad);
    }
  }
  // arbres et cactus du niveau « far » : mêmes emplacements que de près
  if(chunk.tier===2)for(let z=4;z<CS-4;z++)for(let x=4;x<CS-4;x++){
    const ix=sx+x,iz=sz+z,roll=hsh(ix,iz,seed+101);
    if(roll>=.007)continue;
    const wx=ix-HALF+.5,wz=iz-HALF+.5;if(cityBlocksNature(wx,wz))continue;
    const L=farLevel(ix,iz);if(L<1)continue;
    const type=terrainType(ix,iz,L),top=L*P,mo=climateAt(wx,wz).moisture;
    if(type===0&&L>=2&&L<=9&&roll<(mo>.5?.018:mo>.38?.010:.004)){
      const h=(6+Math.floor(hsh(ix,iz,seed+103)*3))*H,y=top+h+2*H;
      box(wx-.5,top,wz-.5,wx+.5,top+h,wz+.5,G.trunk);
      box(wx-2,y-2*H,wz-2,wx+2,y+2*H,wz+2,hsh(ix,iz,seed+102)<.6?G.leafLight:G.leafDark);
    }else if(type===1&&mo<.46&&L<=9)box(wx-.5,top,wz-.5,wx+.5,top+H,wz+.5,G.cactus);
  }
  if(!I.length)return;
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(P_,3));geo.setAttribute('normal',new THREE.Float32BufferAttribute(N_,3));geo.setAttribute('color',new THREE.Float32BufferAttribute(C_,3));
  geo.setIndex(I);geo.computeBoundingSphere();
  const mesh=new THREE.Mesh(geo,terrainLowMat);mesh.matrixAutoUpdate=false;mesh.castShadow=false;mesh.receiveShadow=false;
  mesh.userData.__brickChunkObject=true;scene.add(mesh);chunk.meshes.push(mesh);
}
function farBuilding(lot,box,quad){
  const x0=lot.x0-HALF,z0=lot.z0-HALF,w=lot.w,d=lot.d,x1=x0+w,z1=z0+d,base=(lot.level||CITY_LEVEL)*P,courses=lot.courses,top=base+courses*H;
  if(lot.kind===4){box(x0,base,z0,x1,base+P,z1,palHex('Dark Bluish Gray',0x6D6E5C));return;}
  if(lot.kind===3){box(x0,base,z0,x1,top,z1,lot.wall);return;}
  if(lot.kind===5){
    const s=lot.doorSouth,c=CITY_AWNINGS[lot.shop],face=(y0,y1,col,out)=>{const z=s?z1+out:z0-out;
      quad(s?[[x0+1,y0,z],[x1-1,y0,z],[x1-1,y1,z],[x0+1,y1,z]]:[[x1-1,y0,z],[x0+1,y0,z],[x0+1,y1,z],[x1-1,y1,z]],[0,0,s?1:-1],col);};
    box(x0,base,z0,x1,top,z1,lot.wall);const dr=STORE_TYPES[storeType(lot.w)].door;face(base+H,base+dr*H,FAR_GLASS,.25);face(base+dr*H,base+(dr+1)*H,c,.3);face(top-4*H,top-H,c,.3);
    box(x0,top,z0,x1,top+2*H,z1,lot.roof);return;
  }
  const house=lot.kind===2,doorSouth=lot.doorSouth===undefined?lot.k<.5:lot.doorSouth,m=w>>1;
  // rectangle plaqué sur une façade : u le long du mur, « out » l'écarte du mur (assez pour ne pas scintiller au loin)
  const panel=(side,u,y,wide,high,color,out=.25)=>{
    const a=u,b=u+wide,y1=y+high;
    if(side==='N')quad([[x0+b,y,z0-out],[x0+a,y,z0-out],[x0+a,y1,z0-out],[x0+b,y1,z0-out]],[0,0,-1],color);
    else if(side==='S')quad([[x0+a,y,z1+out],[x0+b,y,z1+out],[x0+b,y1,z1+out],[x0+a,y1,z1+out]],[0,0,1],color);
    else if(side==='W')quad([[x0-out,y,z0+1+a],[x0-out,y,z0+1+b],[x0-out,y1,z0+1+b],[x0-out,y1,z0+1+a]],[-1,0,0],color);
    else quad([[x1+out,y,z0+1+b],[x1+out,y,z0+1+a],[x1+out,y1,z0+1+a],[x1+out,y1,z0+1+b]],[1,0,0],color);
  };
  box(x0,base,z0,x1,top,z1,lot.wall);
  const door=doorSouth?'S':'N';
  if(house){
    const st=houseStyle(x0,z0,lot.wall,lot.roof),S=HOUSE_STOREY;
    const front=houseWindows(w,true,6),back=houseWindows(w,false,8),side=houseWindows(d-2,false,st.sideGap);
    for(const s of ['N','S','W','E']){
      const len=s==='N'||s==='S'?w:d-2;
      panel(s,0,base,len,H,st.trim,.15);panel(s,0,top-H,len,H,st.trim,.15);   // soubassement et corniche
      for(let storey=0;storey*S+S-2<courses-1;storey++){
        let wins=s===door?front:s==='N'||s==='S'?back:side;
        if(s===door&&storey>0)wins=front.concat([m-2]);
        for(const g of wins){const y=base+(storey*S+3)*H;panel(s,g,y,4,3*H,st.trim,.2);panel(s,g+.5,y+.2,3,3*H-.4,FAR_GLASS,.4);}
      }
    }
    panel(door,m-2,base,4,Math.min(6,courses-1)*H,st.doorC,.3);
    // toit à deux pans en gradins, pignons de la couleur du mur
    const {alongX,span,len,J}=cityRoofPlan(x0,z0,w,d),acr0=(alongX?z0:x0)-1,lat0=(alongX?x0:z0)-1,Dt=span+2,Lr=len+2;
    const slab=(a,b,l0,l1,y,color)=>alongX?box(l0,y,a,l1,y+H,b,color):box(a,y,l0,b,y+H,l1,color);
    for(let j=0;j<J;j++){
      const a=acr0+2*j,b=acr0+Dt-2*j,y=top+j*H;
      if(b-a<=4){slab(a,b,lat0,lat0+Lr,y,lot.roof);break;}
      slab(a,a+2,lat0,lat0+Lr,y,lot.roof);slab(b-2,b,lat0,lat0+Lr,y,lot.roof);
      slab(a+2,b-2,lat0+1,lat0+1+len,y,lot.wall);
    }
    if(st.chimney&&Lr>=16){
      const lat=lat0+2*Math.round(Lr*st.chimneyAt/2),acr=acr0+Dt/2,y=top+J*H;
      if(alongX)box(lat-1,y,acr-1,lat+1,y+st.chimneyH*H,acr+1,st.chimneyC);else box(acr-1,y,lat-1,acr+1,y+st.chimneyH*H,lat+1,st.chimneyC);
    }
    return;
  }
  const S=CITY_STOREY,lensX=cityLens(false),lensZ=cityLens(true);
  const spans=(L,lens)=>cityRow(L,0,{door:0,windows:true},lens,0).filter(p=>p[3]==='window');
  const faces=[['N',spans(w,lensX)],['S',spans(w,lensX)],['W',spans(d-2,lensZ)],['E',spans(d-2,lensZ)]];
  for(let c=0;c+4<courses-1;c+=S)for(const [s,list] of faces)for(const p of list){
    if(c===0&&s===door&&Math.abs(p[0]+p[1]/2-m)<5)continue;
    panel(s,p[0],base+(c+2)*H,p[1],3*H,FAR_GLASS);
  }
  const half=w>=30?3:2;
  panel(door,m-half,base,2*half,Math.min(6,courses-1)*H,CITY_ACCENTS[Math.floor(hsh(x0|0,z0|0,seed+5302)*CITY_ACCENTS.length)%CITY_ACCENTS.length]);
  box(x0,top,z0,x1,top+2*P,z1,lot.roof);
  const a=2*Math.floor(w/8),b=2*Math.floor(d/8);
  if(w-2*a>=2&&d-2*b>=2)box(x0+a,top+2*P,z0+b,x1-a,top+4*P,z1-b,CITY_ROOFS[0]);
  if(courses>=30&&lot.k>.4){const mx=x0+w/2,mz=z0+d/2;box(mx-1,top+4*P,mz-1,mx+1,top+4*P+10*H,mz+1,CITY_ROOFS[0]);}
}
function createExtensionChunk(cx,cz,tier){
  const T=LOD_TIERS[tier],root=new THREE.Group();
  root.matrixAutoUpdate=false;root.userData.__brickChunkRoot=true;
  const chunk={cx,cz,tier,lod:T.name,root,meshes:[],bricks:[],pending:[],batches:[],dead:false,clearing:false,richCity:tier<=1,farItems:tier>=2?[]:null,decorParts:null,heldDecor:null,interiorJobs:[],needsObjects:tier<2&&!!(T.objects||(T.props&&chunkCities(cx,cz).length)),pendingReveal:!!T.objects&&tier<2};
  activeChunkBuild=chunk;
  try{if(tier===0)makeDetailedChunk(cx,cz,chunk);else{makeFarBrickChunk(cx,cz,chunk,T.step);makeFarScenery(cx,cz,chunk);}}
  finally{activeChunkBuild=null;}
  updateChunkBounds(chunk);
  scene.add(root);root.matrixWorldNeedsUpdate=false;farTouch(chunk);   // matrices des enfants déjà calculées lors de leur ajout au root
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
// Distance pondérée d'une tâche de terrain : un chunk à alléger compte pour deux fois plus proche.
function lodRank(j){const c=extensionChunks.get(j.key);return j.distance*(c&&j.tier>c.tier?.5:1);}
function syncExtensionChunks(force){
  if(!worldReady)return;
  if(!updateCenter(extCenter,force,.5))return;   // .25 = une resynchro complète toutes les 0,7 s en courant
  const fx=extCenter.fx,fz=extCenter.fz,span=Math.ceil(STREAM_RADIUS+LOD_HYST)+1,desired=new Map();
  for(let dz=-span;dz<=span;dz++)for(let dx=-span;dx<=span;dx++){
    const cx=extCenter.x+dx,cz=extCenter.z+dz;
    const key=cx+','+cz,cur=extensionChunks.get(key),d=Math.hypot(cx+.5-fx,cz+.5-fz);
    if(d>STREAM_RADIUS+(cur?LOD_HYST:0))continue;
    const tier=lodTier(d,cur?cur.tier:-1);
    desired.set(key,{cx,cz,tier,lod:LOD_TIERS[tier].name,distance:d});
  }
  // Le niveau voulu est redevenu celui encore affiché : on le garde et on abandonne le remplacement en cours.
  desired.forEach((w,key)=>{const c=extensionChunks.get(key),p=c&&c.replaces;
    if(p&&p.complete&&!p.stale&&p.tier===w.tier){c.replaces=null;hideChunk(c);extensionChunks.set(key,p);}});
  extensionChunks.forEach((chunk,key)=>{
    if(!desired.has(key)){extensionChunks.delete(key);hideChunk(chunk);}   // libération étalée sur plusieurs images
  });
  // Un déplacement invalide aussi les tâches partielles des chunks retirés ou d'un ancien LoD.
  // Les laisser dans les files pouvait retarder le LoD cible et conserver longtemps un niveau trop coûteux.
  const liveJob=j=>{const target=desired.get(j.key);return !!target&&!j.chunk.dead&&extensionChunks.get(j.key)===j.chunk&&target.tier===j.chunk.tier;};
  objectQueue=objectQueue.filter(liveJob);decorQueue=decorQueue.filter(liveJob);interiorQueue=interiorQueue.filter(liveJob);
  chunkQueue=[];
  desired.forEach((w,key)=>{const c=extensionChunks.get(key);
    if(!c||c.stale||c.tier!==w.tier){const job={key,...w};job.rank=lodRank(job);chunkQueue.push(job);}});
  chunkQueue.sort((a,b)=>a.rank-b.rank);   // du plus proche au plus loin, baisses de LoD avancées
  syncPlacedBricks(desired);
}
// Tant que l'ancienne zone est affichée, les maillages de la nouvelle restent hors de la scène, puis y reviennent d'un coup.
function parkChunk(c){
  if(c.root&&c.root.parent===scene)scene.remove(c.root);
  const list=c.parked||(c.parked=[]);
  for(const m of c.meshes.concat(c.batches))if(m&&m.parent===scene){scene.remove(m);list.push(m);}
  farTouch(c);
}
function showChunk(c){scene.add(c.root);if(c.parked){c.parked.forEach(m=>scene.add(m));c.parked=null;}farTouch(c);}
function hideChunk(c){
  c.dead=true;farTouch(c);if(c.root)c.root.visible=false;for(const m of c.meshes)if(m)m.visible=false;for(const m of c.batches)if(m)m.visible=false;disposeQueue.push(c);
  if(c.replaces){const p=c.replaces;c.replaces=null;hideChunk(p);}
}
function retireChunk(chunk,old){
  if(chunk.tier===0&&old.decorParts&&old.decorParts.length){
    for(const m of old.decorParts){const arr=old.batches.includes(m)?old.batches:old.meshes,i=arr.indexOf(m);if(i>=0)arr.splice(i,1);}
    chunk.heldDecor=old.decorParts;old.decorParts=null;
    for(const m of chunk.heldDecor){m.layers.set(0);chunk.root.add(m);m.updateMatrixWorld(true);}
    updateChunkBounds(chunk);
  }
  hideChunk(old);
}
const TERRAIN_MS=3;   // temps par image réservé au terrain (baisser si la caméra saccade, monter pour charger plus vite)
const FAR_MS=3;   // temps par image réservé au relief intermédiaire et lointain
// Exécute les tâches de streaming dans un budget de temps (ms) par image — au moins une tâche par appel.
function processChunkQueue(ms){
  if(!worldReady)return;
  if(!disposeQueue.length&&!waterQueue.length&&!chunkQueue.length&&!objectQueue.length&&!decorQueue.length&&!interiorQueue.length)return;
  const t0=performance.now(),limit=ms==null?2.2:Math.max(0,ms);
  // Une image déjà lente ne doit pas recevoir un nouveau travail de streaming.
  if(limit<=0)return;
  const markTask=(kind,job,start)=>{
    const elapsed=performance.now()-start;
    if(elapsed>40)(elapsed>100?console.warn:console.debug)('[Zone lente] '+kind+' · niveau '+(job&&(job.chunk||job).tier)+' · zone '+(job&&job.key)+' · '+Math.round(elapsed)+' ms');
    window.__brickLastChunkTask={kind,ms:elapsed,key:job&&job.key||'',tier:job&&job.tier!=null?job.tier:-1};
  };
  // Libérer plusieurs petits chunks retirés dans une tranche bornée, au lieu de
  // ne vider qu'un élément par image quand un déplacement invalide une bande entière.
  const disposeUntil=t0+Math.min(1.25,Math.max(.35,limit*.45));
  while(disposeQueue.length&&performance.now()<disposeUntil){
    const old=disposeQueue.shift(),ts=performance.now();clearExtensionChunk(old);markTask('libération',old,ts);
  }
  let waterSteps=0;
  while(waterQueue.length&&performance.now()-t0<Math.max(.35,limit*.18)&&(limit>4||waterSteps<1)){
    const w=waterQueue.shift(),ts=performance.now();waterMaskStep(w);markTask('masque eau',w.job,ts);waterSteps++;
  }
  const view=cam.getWorldDirection(_chunkV0),viewY=view.y;view.y=0;const viewLen=Math.hypot(view.x,view.z)||1,viewX=view.x/viewLen,viewZ=view.z/viewLen;
  const propEligible=()=>true;
  const interiorEligible=j=>j.chunk.complete&&buildingInteriorInView(j,viewX,viewZ,viewY);
  // 1) TERRAIN D'ABORD : les bâtiments et le décor n'attendent plus devant les chunks manquants.
  const terrainLimit=limit<=1?limit:Math.max(limit,TERRAIN_MS);
  const dists=new Map();
  const dist=(j)=>{let v=dists.get(j.chunk);if(v===undefined)dists.set(j.chunk,v=distOf(j));return v;};
  const distOf=(j)=>{const c=j.chunk,d=Math.hypot((c.cx+.5)*CS-HALF-pl.x,(c.cz+.5)*CS-HALF-pl.z);
    if(c.replaces&&c.tier>c.replaces.tier)return d*.35;   // baisse de LoD en attente : elle libère un chunk lourd
    return d*(chunkPropsInView(c,viewX,viewZ)?1:3);};   // hors champ : après le reste
  const nearestDetail=()=>{let m=Infinity;for(const j of objectQueue){if(!propEligible(j))continue;const d=dist(j);if(d<m)m=d;}for(const j of decorQueue){if(!propEligible(j))continue;const d=dist(j);if(d<m)m=d;}for(const j of interiorQueue){if(!interiorEligible(j))continue;const d=Math.hypot(j.lot.x0+j.lot.w/2-HALF-pl.x,j.lot.z0+j.lot.d/2-HALF-pl.z);if(d<m)m=d;}return m;};
  let built=0;
  const buildTerrain=job=>{
      const old=extensionChunks.get(job.key);
      if(old&&!old.stale&&old.tier===job.tier)return false;
      const ts=performance.now(),chunk=createExtensionChunk(job.cx,job.cz,job.tier);
      markTask('terrain',job,ts);
      let prev=old;
      if(prev&&prev.replaces){const shown=prev.replaces;prev.replaces=null;hideChunk(prev);prev=shown;}
      // En s'éloignant, le terrain grossier est disponible dès la création du chunk.
      // Retirer tout de suite l'ancien LoD détaillé évite qu'un nouveau remplacement
      // en attente de ses props le maintienne affiché plusieurs secondes.
      // L'ancienne version reste à l'écran tant que la nouvelle n'est pas complète (terrain, bâtiments, décor), qu'on s'approche ou qu'on s'éloigne.
      extensionChunks.set(job.key,chunk);
      const onScreen=!!prev&&prev.root.parent===scene;
      if(onScreen&&chunk.needsObjects){chunk.replaces=prev;chunk.pendingReveal=true;parkChunk(chunk);}
      else{
        if(prev){if(onScreen)chunk.pendingReveal=false;retireChunk(chunk,prev);}
        else if(chunk.tier>0)chunk.pendingReveal=false;   // rien à remplacer : le sol s'affiche tout de suite, les bâtiments suivent
        if(chunk.pendingReveal)parkChunk(chunk);
      }
      if(chunk.needsObjects)objectQueue.push({key:job.key,chunk,queuedAt:performance.now()});else chunk.complete=true;
      return true;
  };
  while(chunkQueue.length&&(!built||performance.now()-t0<terrainLimit)&&
        nearestDetail()>lodRank(chunkQueue[0])*CS){
    if(buildTerrain(chunkQueue.shift()))built++;
  }
  // Relief intermédiaire et lointain : sa propre tranche, sans attendre les détails proches (quelques dizaines de points par chunk).
  const f0=performance.now(),farLimit=Math.min(limit,limit>=6?5:FAR_MS);   // démarrage (budget large) : 5 ms comme avant ; en jeu : 3 ms
  for(let i=0;i<chunkQueue.length&&performance.now()-f0<farLimit;i++){
    if(chunkQueue[i].tier<1)continue;
    buildTerrain(chunkQueue.splice(i--,1)[0]);
  }
  // 2) DÉTAILS : quand un chunk proche a du travail, il passe devant le front terrain.
  const d0=performance.now(),detailLimit=built?Math.min(limit,2.5):limit;
  let stages=0;
  // Effet sonar : finir les objets et le décor au centre avant d'élargir le front.
  // L'ancienneté ne peut jamais faire passer un chunk lointain devant un chunk proche.
  const nearest=q=>{let k=-1,m=Infinity;for(let i=0;i<q.length;i++){
    if(!propEligible(q[i]))continue;
    const d=dist(q[i]);
    if(d<m){m=d;k=i;}
  }return {k,m};};
  const nearestInterior=()=>{let k=-1,m=Infinity;for(let i=0;i<interiorQueue.length;i++){
    const j=interiorQueue[i];if(!interiorEligible(j))continue;
    const d=Math.hypot(j.lot.x0+j.lot.w/2-HALF-pl.x,j.lot.z0+j.lot.d/2-HALF-pl.z);
    if(d<m){m=d;k=i;}
  }return {k,m};};
  while(!stages||performance.now()-d0<detailLimit){
    const no=nearest(objectQueue),nd=nearest(decorQueue),ni=nearestInterior();
    if(ni.k>=0&&ni.m<=Math.min(no.m,nd.m)){
      const j=interiorQueue.splice(ni.k,1)[0],chunk=j.chunk;
      if(chunk.dead||extensionChunks.get(j.key)!==chunk)continue;
      const ts=performance.now();
      if(!j.parts){
        j.parts=[];
        try{
          collectBuilding(j.lot.x0-HALF,j.lot.z0-HALF,j.lot.w,j.lot.d,(j.lot.level||CITY_LEVEL)*P,j.lot.courses,j.lot.wall,j.lot.roof,j.lot.kind,j.lot.k,
            (w,d,h,x,y,z,col,shape)=>{
              const a=[w,d,h,x,y,z,col,shape||false],key=interiorPieceKey(a),n=j.shellCounts.get(key)||0;
              if(n)j.shellCounts.set(key,n-1);else j.parts.push(a);
            },j.lot.doorSouth,false);
        }catch(e){console.error('[Intérieur différé] génération impossible :',e);j.parts.length=0;}
        j.shellCounts=null;j.next=0;
      }
      activeChunkBuild=chunk;
      const spent=()=>performance.now()-d0>=detailLimit;
      try{
        while(j.next<j.parts.length){const a=j.parts[j.next++];addBrick(a[0],a[1],a[2],a[3],a[4],a[5],a[6],null,a[7],false,false);if(!(j.next&3)&&spent())break;}
        if(j.next>=j.parts.length){const n0=chunk.batches.length;flushChunkBatches(chunk);const l=j.lot,x0=l.x0-HALF,z0=l.z0-HALF;
          for(let n=n0;n<chunk.batches.length;n++){chunk.batches[n].userData.indoor=[x0,z0,x0+l.w,z0+l.d];chunk.batches[n].userData.indoorDist=l.kind===5?64:12;}}   // lots de pièces d'intérieur : masqués de loin   // une seule reconstruction de la zone, pas une par tranche
      }finally{activeChunkBuild=null;}
      markTask('intérieur',j,ts);
      if(j.next<j.parts.length){interiorQueue.unshift(j);break;}
      stages++;continue;
    }
    if(no.k>=0&&(nd.k<0||no.m<=nd.m)){
      // La liste des pièces d'un autre chunk, commencée mais inachevée, repart de zéro (deux listes ne sont jamais entrelacées).
      if(no.k)for(const q of objectQueue)if(q.parts&&!q.listed){q.parts=null;q.list=null;}
      const j=objectQueue.splice(no.k,1)[0],chunk=j.chunk;
      if(chunk.dead||extensionChunks.get(j.key)!==chunk)continue;
      activeChunkBuild=chunk;const ts=performance.now(),spent=()=>performance.now()-d0>=detailLimit;
      let done=false,phase;
      try{
        if(!j.listed&&(!j.parts||j.next>=j.parts.length)){phase='liste';if(!j.parts){j.parts=[];j.next=0;j.list=citySteps(chunk.cx,chunk.cz,chunk.tier);}
          cityRec=j.parts;try{do j.listed=j.list.next().done;while(!j.listed&&!spent()&&j.parts.length-j.next<64);}finally{cityRec=null;}}
        else if(j.next<j.parts.length){phase='pose';while(j.next<j.parts.length){addBrick(...j.parts[j.next++]);if(!(j.next&3)&&spent())break;}}
        else if(!j.far){phase='regroupement';flushChunkBatches(chunk);j.far=farSteps(chunk);}
        else{phase='maillage lointain';do done=j.far.next().done;while(!done&&!spent());}
      }finally{activeChunkBuild=null;}
      markTask('objets ('+phase+')',j,ts);
      if(chunk.pendingReveal)parkChunk(chunk);
      if(!done){objectQueue.unshift(j);if(spent())break;continue;}   // suite tout de suite s'il reste du budget
      for(const interior of chunk.interiorJobs)interiorQueue.push({key:j.key,chunk,lot:interior.lot,shellCounts:interior.shellCounts,openings:interior.openings,next:0});
      chunk.interiorJobs.length=0;
      const swap=!!chunk.replaces;
      updateChunkBounds(chunk);
      chunk.needsObjects=false;chunk.decorStart={batches:chunk.batches.length,meshes:chunk.meshes.length};
      // Remplacement : arbres et cactus dans la même image que l'échange, sinon ils disparaissent un moment.
      if(swap){j.queuedAt=performance.now();decorQueue.unshift(j);nd.k=0;}else{j.queuedAt=performance.now();decorQueue.push(j);stages++;continue;}
    }
    if(nd.k>=0){
      const j=decorQueue.splice(nd.k,1)[0],chunk=j.chunk;
      if(chunk.dead||extensionChunks.get(j.key)!==chunk)continue;
      activeChunkBuild=chunk;const ts=performance.now();
      try{decorateChunk(chunk.cx,chunk.cz,chunk);flushChunkBatches(chunk);flushFarItems(chunk);}
      finally{activeChunkBuild=null;}
      if(chunk.pendingReveal)parkChunk(chunk);
      markTask('décor',j,ts);
      if(chunk.tier>0){
        const b0=chunk.decorStart?chunk.decorStart.batches:0,m0=chunk.decorStart?chunk.decorStart.meshes:0;
        chunk.decorParts=chunk.batches.slice(b0).concat(chunk.meshes.slice(m0));
      }
      chunk.decorStart=null;chunk.complete=true;
      if(chunk.heldDecor){chunk.heldDecor.forEach(disposePart);chunk.heldDecor=null;}
      updateChunkBounds(chunk);
      if(chunk.pendingReveal){
        const previous=chunk.replaces;chunk.replaces=null;
        if(previous)retireChunk(chunk,previous);
        chunk.pendingReveal=false;showChunk(chunk);
      }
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
  extensionChunks.forEach(hideChunk);
  extensionChunks.clear();
  chunkQueue=[];objectQueue=[];decorQueue=[];interiorQueue=[];waterQueue=[];extCenter.x=NaN;waterCenter.x=NaN;resetLevelCache(false);
  seed=newSeed;rs=seed;climateCache.clear();bricks.slice().forEach(removeBrick);placedBricks.clear();placedVersion++;occ.fill(0);genTerrain();
  pickSpawn();classify();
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
