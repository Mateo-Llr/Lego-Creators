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
  dayStart:215};        // la partie démarre à ce temps (s) du cycle de 480 s : 0 = minuit, 120 = aube, 240 = midi (soleil au zénith), 360 = crépuscule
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
const renderer=new THREE.WebGLRenderer({antialias:false,powerPreference:'high-performance',stencil:false});   // GPU dédié si disponible ; le stencil n'est jamais utilisé
renderer.setPixelRatio(Math.min(devicePixelRatio,1.2));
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
  scene.autoUpdate=false;   // renderer.render() ne reparcourt plus l'arbre à chaque appel : la boucle d'app.js met les matrices à jour UNE fois par image
  // Sécurité : tout autre rendu de la scène (médaillon du HUD, calibrage, captures de têtes…) déplace des objets juste avant de dessiner ;
  // tant que la boucle principale n'a pas marqué l'image comme « fraîche », on recalcule donc les matrices comme avant.
  var sceneMatricesFresh=false;
  const baseRender=renderer.render.bind(renderer);
  renderer.render=function(s,c){if(s===scene&&!sceneMatricesFresh)scene.updateMatrixWorld();return baseRender(s,c);};
  const sceneAdd=scene.add;
  scene.add=function(){sceneAdd.apply(this,arguments);for(let i=0;i<arguments.length;i++){const o=arguments[i];if(o&&o.isObject3D)o.matrixWorldNeedsUpdate=true;}return this;};   // tout objet ajouté est calculé au moins une fois
}
const cam=new THREE.PerspectiveCamera(55,1,.05,700);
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
let envPM=null,envScene=null,envBox=null,envRT=null;
try{
  envPM=new THREE.PMREMGenerator(renderer);envScene=new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100,32,16),skyMat));
  envBox=new THREE.Mesh(new THREE.PlaneGeometry(70,34),new THREE.MeshBasicMaterial({color:new THREE.Color(2.2,2,1.8),side:THREE.DoubleSide}));
  envBox.position.set(32,62,20);envBox.lookAt(0,0,0);envScene.add(envBox);          // boîte à lumière : reflets nets sur le plastique
  const gd=new THREE.Mesh(new THREE.CircleGeometry(300,24),new THREE.MeshBasicMaterial({color:G.groundBounce}));
  gd.rotation.x=-Math.PI/2;gd.position.y=-25;envScene.add(gd);                       // rebond vert de l'herbe
  refreshEnvironment();
}catch(e){console.warn('[Rendu] environnement indisponible :',e);}
function refreshEnvironment(){
  if(!envPM)return;
  try{
    const rt=envPM.fromScene(envScene,.02),old=envRT;
    envRT=rt;scene.environment=rt.texture;if(old)old.dispose();
  }catch(e){}
}
const hemi=new THREE.HemisphereLight(0xcfe6ff,0x9bb26a,LOOK.hemi+.1);scene.add(hemi);
const sun=new THREE.DirectionalLight(0xffeccc,LOOK.sun); sun.position.set(24,38,16); sun.castShadow=true;
sun.shadow.mapSize.set(1536,1536); sun.shadow.bias=-.00025; sun.shadow.normalBias=.025; sun.shadow.radius=4;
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
const hasBrickGeo=(w,d,h)=>!!geoCache[w+'x'+d+'x'+h];
const missingGeoWarned=new Set();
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
  const fill=key.charCodeAt(0)===70&&key.charCodeAt(1)===58,base=fill?key.slice(2):key,full=geoCache[base];
  if(!full)return null;
  const m=fill?'fill':mode,ck=base+'|'+m;let e=leanCache.get(ck);
  if(e&&e.full===full)return e.geo;
  let geo=null;try{geo=buildLean(full,m);}catch(error){console.warn('[Monde] allègement impossible pour',base,error);}
  e={full,geo:geo||full};leanCache.set(ck,e);return e.geo;
}
function prepareTerrainGeometry(){   // appelée une fois par world-parts.js : évite tout calcul pendant le jeu
  let n=0,t0=performance.now();
  for(const key in geoCache){
    if(key.startsWith('SLOPE:'))continue;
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
function richChunkMat(color){return richChunkMats[color]||(richChunkMats[color]=Object.assign(coatPatch(new THREE.MeshPhysicalMaterial({color:lin(color),roughness:.43,clearcoat:LOOK.clearcoat,clearcoatRoughness:LOOK.clearcoatRoughness,envMapIntensity:LOOK.envMap})),{userData:{shared:true}}));}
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
function brickMesh(w,d,h,color,ghost,lite,tile=false){
  const g=new THREE.Group(),geo=tile?(geoCache['TILE:'+w+'x'+d]||brickGeo(w,d,h)):brickGeo(w,d,h);
  if(color===GLASS_ID){const b=new THREE.Mesh(paneGeo(w,d,h),glassMat());b.matrixAutoUpdate=false;g.add(b);return g;}
  if(color===LAMP_ID&&geo){const b=new THREE.Mesh(geo,lampMat());b.castShadow=true;b.matrixAutoUpdate=false;g.add(b);return g;}
  if(!geo)return g;   // pièce LDraw absente : groupe vide (la collision reste valable)
  if(lite){   // décor du monde : matériau partagé, plus léger
    const b=new THREE.Mesh(geo,liteMat(color));b.castShadow=b.receiveShadow=true;b.matrixAutoUpdate=false;g.add(b);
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
// Regroupe les pièces en attente d'un chunk en InstancedMesh (une géométrie + un matériau = un draw call).
function flushChunkBatches(chunk){
  const pend=chunk.pending;if(!pend||!pend.length)return;chunk.pending=[];
  const groups=new Map(),m=new THREE.Matrix4();
  for(const p of pend){if(p.dead)continue;const key=p.geo.uuid+'|'+p.mat.uuid;let g=groups.get(key);if(!g)groups.set(key,g={geo:p.geo,mat:p.mat,items:[]});g.items.push(p);}
  groups.forEach(g=>{
    const inst=new THREE.InstancedMesh(g.geo,g.mat,g.items.length);inst.matrixAutoUpdate=false;
    g.items.forEach((p,i)=>{m.makeTranslation(p.x,p.y,p.z);inst.setMatrixAt(i,m);p.inst=inst;p.index=i;});
    inst.instanceMatrix.needsUpdate=true;const glassB=!!(g.mat.userData&&g.mat.userData.glass);inst.castShadow=!glassB&&chunk.tier===0;inst.receiveShadow=!glassB&&chunk.tier===0;   // la carte d'ombres ne couvre que ±28 unités autour du joueur : les chunks de niveau 1 (à plus de 90 unités) n'y entrent jamais, inutile d'y échantillonner des ombresif(glassB)inst.renderOrder=3;   // vitres : ni ombre portée ni ombre reçue, dessinées après le reste
    if(inst.computeBoundingSphere)inst.computeBoundingSphere();else inst.frustumCulled=false;   // l'ancienne version ne sait pas borner les instances
    scene.add(inst);chunk.batches.push(inst);
  });
}

const placedBricks=new Map();let placedVersion=0;   // placedVersion : incrémenté à chaque pose / retrait (évite des scans inutiles côté réseau)
let activeChunkBuild=null,liteBricks=false;
function chunkKeyForWorld(x,z){return Math.floor((x+HALF)/CHUNK_SIZE)+','+Math.floor((z+HALF)/CHUNK_SIZE);}
// Brique du monde. Pour le décor d'un chunk (pièces instanciées), l'objet THREE.Group n'était jamais dans la scène : il ne servait qu'à
// porter userData.brick / position pour les rares codes qui lisent `b.g`. Or un Object3D coûte ~3,5 µs et ~1 Ko : des milliers par chunk de
// ville = plusieurs dizaines de ms de construction (hitch) et des Mo de ramasse-miettes. Le groupe est donc créé À LA DEMANDE (premier accès à
// `b.g`), avec exactement le même contenu qu'avant (position, matrice figée, userData.brick). Les pièces posées en direct reçoivent leur groupe
// tout de suite. Mettre LAZY_PENDING_GROUPS à false pour retrouver l'ancien comportement (un groupe par brique, créé immédiatement).
const LAZY_PENDING_GROUPS=true;
class WorldBrickRecord{
  constructor(g,x,y,z,w,d,h,color,persisted,noGrid,pend){
    this._g=g;this.x=x;this.y=y;this.z=z;this.w=w;this.d=d;this.h=h;this.color=color;this.persisted=persisted;this.noGrid=noGrid;this.pend=pend;
    this.idx=0;this.chunkOwner=null;this.cellKeys=null;this.stamp=0;   // champs déclarés d'avance : une seule « forme » d'objet pour toutes les briques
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
  const b=new WorldBrickRecord(null,cx,y,cz,w,d,h,color,null,false,null);   // color : couleur de la pièce (pipette)
  b.idx=bricks.push(b)-1;gridAdd(b);b.chunkOwner=activeChunkBuild;activeChunkBuild.bricks.push(b);return b;
};
window.BrickWorldAddMesh=(mesh,x,y,z)=>{mesh.position.set(x,y,z);scene.add(mesh);if(activeChunkBuild)activeChunkBuild.meshes.push(mesh);return mesh;};
function addBrick(w,d,h,cx,y,cz,color,persisted=null,tile=false,skipGrid=false){
  // Décor d'un chunk (arbres, cactus, rochers, maisons) : AUCUN mesh par brique. La pièce est mise en attente et flushChunkBatches()
  // les regroupe en quelques InstancedMesh (avant : un objet + un draw call par brique, des centaines par chunk dans les déserts / forêts).
  let g=null,pend=null;
  if(activeChunkBuild&&!persisted&&activeChunkBuild.pending){
    if(!LAZY_PENDING_GROUPS){g=new THREE.Group();g.position.set(cx,y,cz);g.matrixAutoUpdate=false;g.updateMatrix();}
    const glass=color===GLASS_ID,geo=glass?paneGeo(w,d,h):(tile?(geoCache['TILE:'+w+'x'+d]||brickGeo(w,d,h)):brickGeo(w,d,h));
    if(geo){const mat=glass?glassMat():color===LAMP_ID?lampMat():activeChunkBuild.richCity?richChunkMat(color):liteMat(color);pend={geo,mat,x:cx,y,z:cz,dead:false,inst:null,index:0};activeChunkBuild.pending.push(pend);}
  }else{
    g=brickMesh(w,d,h,color,false,liteBricks||!!activeChunkBuild,tile); g.position.set(cx,y,cz); scene.add(g);
    if(FREEZE_MATRICES){g.updateMatrix();g.children.forEach(c=>{c.updateMatrix();c.matrixAutoUpdate=false;});g.updateMatrixWorld(true);g.matrixAutoUpdate=false;}   // brique statique
  }
  const b=new WorldBrickRecord(g,cx,y,cz,w,d,h,color,persisted,skipGrid,pend);
  if(g)g.userData.brick=b;
  b.idx=bricks.push(b)-1; if(!skipGrid)gridAdd(b);
  if(activeChunkBuild){b.chunkOwner=activeChunkBuild;activeChunkBuild.bricks.push(b);}
  if(persisted)persisted.object=b;
  return b;
}
// ================= Monde procédural (graine aléatoire à chaque partie, touche N = nouveau monde) =================
const GN=HALF*2,Lv=new Int8Array(GN*GN),Ty=new Uint8Array(GN*GN),occ=new Uint8Array(GN*GN);
let seed=0,rs=0;
// Streaming : 6 niveaux de détail concentriques, tous composés de pièces LDraw (distances en chunks).
const CHUNK_SIZE=32,CS=CHUNK_SIZE,RENDER_RADIUS=18,LOD_HYST=.6;
// Les niveaux lointains conservent les pièces LDraw, mais échantillonnent le relief plus grossièrement.
// Les géométries LDraw transformées sont fusionnées en un seul mesh statique par chunk distant.
const LOD_TIERS=[
  {name:'detail',max:3.5,step:1},       // vraies pièces LDraw + bâtiments détaillés
  {name:'mid',max:6.5,step:2},          // terrain LDraw fusionné + bâtiments encore détaillés
  {name:'far',max:9.5,step:4},           // terrain et bâtiments en silhouettes low-poly
  {name:'distant',max:12.5,step:8},
  {name:'horizon',max:15.5,step:16},
  {name:'ultra',max:RENDER_RADIUS,step:32}
];
const DETAIL_RADIUS=LOD_TIERS[0].max;
const extensionChunks=new Map();
let worldReady=false;   // vrai une fois generateWorld() terminé (pièces LDraw chargées) : avant, aucun chunk ne doit être créé

let chunkQueue=[],decorQueue=[],disposeQueue=[],waterQueue=[];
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
  float g=(lwN(vWP.xz*.11)-.5)*.16+(lwN(vWP.xz*.55+7.)-.5)*.12+(lwN(vWP.xz*2.1+19.)-.5)*.10+(lwN(vWP.xz*.9+vWP.y*.7)-.5)*.06;
  float fade=1.-.65*smoothstep(110.,420.,vLwD);
  diffuseColor.rgb*=1.+g*fade;
}`);
};
if(FAR_GRAIN)terrainLowMat.customProgramCacheKey=()=>'terrainLowGrain2';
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
function makeTerrainSurface(lv,sx,sz,cx,cz,meshes,colorAt,typeAt,mergeAll=false){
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
  const matrix=new THREE.Matrix4(),position=new THREE.Vector3(),quat=new THREE.Quaternion(),scale=new THREE.Vector3(1,1,1);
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
      if(dx===0)nl=Math.min(nl,lvAt(i-1,j));
      if(dx===w-1)nl=Math.min(nl,lvAt(i+1,j));
      if(dz===0)nl=Math.min(nl,lvAt(i,j-1));
      if(dz===d-1)nl=Math.min(nl,lvAt(i,j+1));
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
    groups.forEach((g,key)=>{const src=leanSource(key,'low');if(!src)return;srcs.push([g,src]);total+=g.n*src.attributes.position.count;});
    if(total){
      const pa=new Float32Array(total*3),na=new Float32Array(total*3),ca=new Float32Array(total*3);let o=0;
      for(const [g,src] of srcs){
        const sp=src.attributes.position.array,sn=src.attributes.normal.array,len=sp.length,a=g.a;
        for(let k=0;k<g.n;k++){
          const x=a[k*6],y=a[k*6+1],z=a[k*6+2],r=a[k*6+3],gg=a[k*6+4],b=a[k*6+5];
          na.set(sn,o);
          for(let i=0;i<len;i+=3){pa[o+i]=sp[i]+x;pa[o+i+1]=sp[i+1]+y;pa[o+i+2]=sp[i+2]+z;ca[o+i]=r;ca[o+i+1]=gg;ca[o+i+2]=b;}
          o+=len;
        }
      }
      const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(pa,3));
      geo.setAttribute('normal',new THREE.BufferAttribute(na,3));geo.setAttribute('color',new THREE.BufferAttribute(ca,3));geo.boundingSphere=sphere.clone();
      const mesh=new THREE.Mesh(geo,terrainMergedMat);mesh.matrixAutoUpdate=false;mesh.frustumCulled=true;
      // Ce niveau commence à plus de 90 unités du joueur : bien au-delà de la carte d'ombres (±28) → ni ombre portée ni ombre reçue.
      mesh.castShadow=false;mesh.receiveShadow=false;scene.add(mesh);meshes.push(mesh);
    }
  }else groups.forEach((g,key)=>{
    const source=leanSource(key,'surface');if(!source)return;
    const geo=shellOf(source,sphere);   // tampons GPU partagés entre tous les chunks (avant : une copie complète par chunk et par forme)
    const mesh=new THREE.InstancedMesh(geo,terrainMat,g.n);mesh.matrixAutoUpdate=false;mesh.boundingSphere=sphere.clone();
    const m=mesh.instanceMatrix.array,cols=new Float32Array(g.n*3),a=g.a;
    for(let k=0;k<g.n;k++){
      const o=k*16;m[o]=m[o+5]=m[o+10]=m[o+15]=1;m[o+12]=a[k*6];m[o+13]=a[k*6+1];m[o+14]=a[k*6+2];   // translation seule (pas de rotation ni d'échelle)
      cols[k*3]=a[k*6+3];cols[k*3+1]=a[k*6+4];cols[k*3+2]=a[k*6+5];
    }
    mesh.instanceColor=new THREE.InstancedBufferAttribute(cols,3);mesh.instanceMatrix.needsUpdate=true;
    mesh.castShadow=true;mesh.receiveShadow=true;mesh.frustumCulled=true;scene.add(mesh);meshes.push(mesh);
  });
}
function disposeMesh(m){
  studMeshes.delete(m);waterBlocks.delete(m);scene.remove(m);
  const g=m.geometry;
  if(g.userData&&g.userData.shell){g.attributes={};g.index=null;}   // tampons partagés avec geoCache : ne jamais les libérer (seul le VAO du chunk l'est)
  g.dispose();if(m.dispose)m.dispose();
}   // m.dispose() libère aussi les buffers d'instances (fuite GPU avant)
const waterTileMat=coatPatch(new THREE.MeshPhysicalMaterial({color:lin(G.water),roughness:.48,clearcoat:.18,clearcoatRoughness:.3,envMapIntensity:.25}));
// Eau : vraies tuiles LDraw jusqu'à WATER_RADIUS chunks (le damier y est encore visible) ; au-delà, un seul grand plan à la même
// hauteur et avec le même matériau remplace des centaines de chunks de tuiles (avant : jusqu'à ~1000 chunks d'eau, jamais écartés
// par le culling, soit des milliers d'appels de dessin et des millions de triangles pour une surface plane).
const waterChunks=new Map(),WATER_RADIUS=Math.min(RENDER_RADIUS,LOD_TIERS[2].max+.5);
const waterFarMat=coatPatch(waterTileMat.clone());
waterFarMat.polygonOffset=true;waterFarMat.polygonOffsetFactor=1;waterFarMat.polygonOffsetUnits=1;   // coplanaire avec les tuiles : les tuiles gagnent toujours
const waterFar=new THREE.Mesh(new THREE.PlaneGeometry(2*RENDER_RADIUS*CS+64,2*RENDER_RADIUS*CS+64).rotateX(-Math.PI/2),waterFarMat);
waterFar.position.y=P/2;waterFar.frustumCulled=false;waterFar.visible=false;waterFar.renderOrder=5;   // après le terrain : le test de profondeur évite de l'ombrer là où il est caché
waterFar.castShadow=waterFar.receiveShadow=false;scene.add(waterFar);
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
function clearWaterChunk(chunk){chunk.meshes.forEach(disposeMesh);}
function makeWaterChunk(cx,cz){   // océan en vraies tuiles LDraw lisses, pavées en grands formats
  const lv=chunkLevels(cx,cz),used=new Uint8Array(CS*CS),groups=new Map();
  const shapes=[[8,1],[6,1],[4,1],[2,2],[2,1],[1,1]].filter(([w,d])=>geoCache['TILE:'+w+'x'+d]);
  if(!shapes.length)return null;
  const sx=cx*CS,sz=cz*CS;
  for(let z=0;z<CS;z++)for(let x=0;x<CS;x++){
    const idx=z*CS+x;if(lv[idx]>=1||used[idx])continue;
    let chosen=null;
    for(const [w,d] of shapes){
      if(x+w>CS||z+d>CS)continue;let ok=true;
      for(let dz=0;dz<d&&ok;dz++)for(let dx=0;dx<w;dx++)if(used[(z+dz)*CS+x+dx]||lv[(z+dz)*CS+x+dx]>=1){ok=false;break;}
      if(ok){chosen=[w,d];break;}
    }
    if(!chosen)continue;
    const [w,d]=chosen,key='TILE:'+w+'x'+d;let list=groups.get(key);if(!list)groups.set(key,list=[]);
    list.push({x:sx+x-HALF+w/2,z:sz+z-HALF+d/2});
    for(let dz=0;dz<d;dz++)for(let dx=0;dx<w;dx++)used[(z+dz)*CS+x+dx]=1;
  }
  const meshes=[],sphere=new THREE.Sphere(new THREE.Vector3(sx-HALF+CS/2,0,sz-HALF+CS/2),Math.hypot(CS/2,CS/2)+1);
  groups.forEach((items,key)=>{
    const src=leanSource(key,'surface');if(!src)return;
    const inst=new THREE.InstancedMesh(shellOf(src,sphere),waterTileMat,items.length);inst.matrixAutoUpdate=false;
    const m=inst.instanceMatrix.array;
    items.forEach((v,i)=>{const o=i*16;m[o]=m[o+5]=m[o+10]=m[o+15]=1;m[o+12]=v.x;m[o+13]=-P/2;m[o+14]=v.z;});
    inst.instanceMatrix.needsUpdate=true;inst.castShadow=false;inst.receiveShadow=false;
    // r128 ne borne pas les instances : la sphère du chunk est posée sur la géométrie partagée (shellOf), le culling fonctionne donc
    // (avant : désactivé, tous les chunks d'eau étaient dessinés même derrière la caméra).
    inst.boundingSphere=sphere.clone();inst.frustumCulled=true;scene.add(inst);meshes.push(inst);
  });
  return meshes.length?{meshes}:null;
}
function syncWaterChunks(force){
  if(!worldReady)return;
  if(!waterFar.visible&&!chunkQueue.length&&!waterQueue.length&&!isNaN(waterCenter.x))waterFar.visible=true;   // seulement une fois le monde proche construit (sinon un océan apparaîtrait un instant)
  waterFar.position.x=pl.x;waterFar.position.z=pl.z;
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
function makeDetailedChunk(cx,cz,chunk){   // pièces LDraw réelles en surface, remplissage instancié en dessous
  const sx=cx*CS,sz=cz*CS,lv=chunkLevels(cx,cz);
  makeTerrainSurface(lv,sx,sz,cx,cz,chunk.meshes,terrainHex,terrainType);
}
// LOD du terrain distant : la géométrie reste exclusivement composée de pièces LDraw.
// On réduit la résolution du relief (échantillonnage par cellules), jamais la géométrie des pièces.
// LOD lointain : au-delà de l'anneau intermédiaire, un maillage low-poly remplace
// les milliers de faces LDraw. Les immeubles deviennent des volumes pleins simples.
function makeLowPolyChunk(cx,cz,chunk,step){
  const sx=cx*CS,sz=cz*CS,lv=chunkLevels(cx,cz),positions=[],colors=[],indices=[];
  const pushQuad=(a,b,c,d,rgb)=>{
    const n=positions.length/3;
    for(const v of [a,b,c,d]){positions.push(v[0],v[1],v[2]);colors.push(rgb[0],rgb[1],rgb[2]);}
    indices.push(n,n+1,n+2,n,n+2,n+3);
  };
  // Relief lointain : maillage à sommets PARTAGÉS (normales douces, couleurs interpolées) au lieu d'un carré plat par cellule.
  // La résolution du maillage est plus fine que le pas des paliers (4→2, 8→4, 16/32→8) : silhouettes de montagnes sans gros blocs.
  const ms=step>=16?8:step>=8?4:step>=4?2:step,n=CS/ms+1,skirtFix=[];
  const cityFar=[0,1,2].map(k=>(linRGB(CITY_ASPHALT)[k]+linRGB(CITY_SIDEWALK)[k])/2);   // rues : gris moyen (échantillons trop espacés pour du marquage)
  const base0=positions.length/3;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const gx=sx+i*ms,gz=sz+j*ms,L=cellL(gx,gz),Lc=L<1?1:L;
    const rgb=terrainType(gx,gz,Lc)>=11?cityFar:linRGB(terrainHex(gx,gz,Lc));
    positions.push(gx-HALF,(L<0?0:L)*P,gz-HALF);colors.push(rgb[0],rgb[1],rgb[2]);
  }
  const drawn=new Uint8Array((n-1)*(n-1));
  for(let j=0;j<n-1;j++)for(let i=0;i<n-1;i++){
    const x=i*ms,z=j*ms,L=lv[Math.min(CS-1,z+(ms>>1))*CS+Math.min(CS-1,x+(ms>>1))];
    if(L<1)continue;
    drawn[j*(n-1)+i]=1;
    const a=base0+j*n+i,b=a+1,c=a+n+1,d=a+n;
    indices.push(a,b,c,a,c,d);
  }
  // Jupes sur les bords du chunk : elles cachent les fissures entre deux paliers de résolution différents.
  const drop=ms*.6+2;
  const skirt=(ia,ib,ox,oz)=>{
    const A=ia*3,B=ib*3,v=positions.length/3;
    const ax=positions[A],ay=positions[A+1],az=positions[A+2],bx=positions[B],by=positions[B+1],bz=positions[B+2];
    positions.push(ax,ay,az,bx,by,bz,bx,by-drop,bz,ax,ay-drop,az);
    for(const k of [ia,ib,ib,ia])colors.push(colors[k*3],colors[k*3+1],colors[k*3+2]);
    const front=(bz-az)*ox-(bx-ax)*oz>0;     // la face est-elle vue de face depuis l'extérieur ? on veut l'inverse (comme le dessus du terrain, rendu en double face)
    if(front)indices.push(v,v+2,v+1,v,v+3,v+2);else indices.push(v,v+1,v+2,v,v+2,v+3);
    skirtFix.push([v,ia],[v+1,ib],[v+2,ib],[v+3,ia]);
  };
  for(let k=0;k<n-1;k++){
    if(drawn[k])skirt(base0+k,base0+k+1,0,-1);                                   // bord nord
    if(drawn[(n-2)*(n-1)+k])skirt(base0+(n-1)*n+k,base0+(n-1)*n+k+1,0,1);        // bord sud
    if(drawn[k*(n-1)])skirt(base0+k*n,base0+(k+1)*n,-1,0);                       // bord ouest
    if(drawn[k*(n-1)+n-2])skirt(base0+k*n+n-1,base0+(k+1)*n+n-1,1,0);            // bord est
  }
  // Silhouettes des villes : un volume par bâtiment, fusionné dans le buffer du chunk.
  const city=chunkCities(cx,cz),base=CITY_LEVEL*P;
  const box=(x0,z0,w,d,height,wallHex,roofHex)=>{
    const x1=x0+w,z1=z0+d,y0=base,y1=base+height,wall=linRGB(wallHex),roof=linRGB(roofHex);
    pushQuad([x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],wall);
    pushQuad([x1,y0,z0],[x1,y0,z1],[x1,y1,z1],[x1,y1,z0],wall);
    pushQuad([x1,y0,z1],[x0,y0,z1],[x0,y1,z1],[x1,y1,z1],wall);
    pushQuad([x0,y0,z1],[x0,y0,z0],[x0,y1,z0],[x0,y1,z1],wall);
    pushQuad([x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1],roof);
  };
  for(const c of city){
    const bi0=Math.floor((sx-(c.cx+HALF))/CITY_PITCH)-1,bi1=Math.floor((sx+CS-(c.cx+HALF))/CITY_PITCH)+1;
    const bj0=Math.floor((sz-(c.cz+HALF))/CITY_PITCH)-1,bj1=Math.floor((sz+CS-(c.cz+HALF))/CITY_PITCH)+1;
    for(let bj=bj0;bj<=bj1;bj++)for(let bi=bi0;bi<=bi1;bi++)for(const lot of cityLots(c,bi,bj)){
      const mx=lot.x0+lot.w/2,mz=lot.z0+lot.d/2;
      if(mx<sx||mx>=sx+CS||mz<sz||mz>=sz+CS)continue;
      box(lot.x0-HALF,lot.z0-HALF,lot.w,lot.d,lot.courses*H,lot.wall,lot.roof);
    }
  }
  if(!positions.length)return;
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);geo.computeVertexNormals();
  {const nr=geo.attributes.normal;for(const [v,t] of skirtFix)nr.setXYZ(v,nr.getX(t),nr.getY(t),nr.getZ(t));}   // les jupes s'éclairent comme le terrain qu'elles prolongent
  geo.computeBoundingSphere();
  const mesh=new THREE.Mesh(geo,terrainLowMat);mesh.matrixAutoUpdate=false;
  mesh.castShadow=false;mesh.receiveShadow=false;mesh.frustumCulled=true;
  scene.add(mesh);chunk.meshes.push(mesh);
}
function makeFarBrickChunk(cx,cz,chunk,step){
  const sx=cx*CS,sz=cz*CS,lv=chunkLevels(cx,cz);
  if(step>=4){makeLowPolyChunk(cx,cz,chunk,step);return;}
  // Jusqu'à 6,5 chunks, conserver le relief et ses vraies pièces LDraw.
  // L'anneau intermédiaire fusionne les pièces en un mesh sans réduire leur géométrie.
  makeTerrainSurface(lv,sx,sz,cx,cz,chunk.meshes,terrainHex,terrainType,step>=2);
}

// Décor généré avec le monde (maisons, rochers, arbres, fleurs de la zone de départ) : mémorisé par chunk, puis reconstruit
// seulement quand ce chunk est au niveau de détail maximal (et retiré avec lui). Rien n'est posé en permanence.
const startDecor=new Map();
function buildStartDecor(cx,cz){
  const list=startDecor.get(cx+','+cz);if(!list)return;
  list.forEach(specs=>tryBuild(specs.map(a=>a.slice())));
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
// un étage fait CITY_STOREY rangées de briques (7,2 tenons sous plafond). Îlot = CITY_PITCH - 2*CITY_HW = 104 cases ; les bâtiments sont collés au trottoir.
const CITY_SPACING=900,CITY_PITCH=152,CITY_LEVEL=8,CITY_STOREY=6;
const CITY_WALK_LEVEL=CITY_LEVEL+1;   // niveau des trottoirs : une plaque au-dessus de la chaussée   // pas de la trame : rue de 48 cases + îlot de 104
const CITY_TROT=8, CITY_CH=16;       // trottoir chaque côté (8) et demi-chaussée (16 : 4 voies de 8) en cases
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
const CITY_HOUSE_WALLS=[palHex('Tan',0xE4CD9E),palHex('White',0xF2F3F2),palHex('Yellow',0xF2CD37),palHex('Red',0xC91A09),palHex('Sand Green',0xA0BCAC)];
const CITY_ROOFS=[palHex('Dark Bluish Gray',0x6D6E5C),palHex('Red',0xC91A09),palHex('Dark Red',0x720E0F),palHex('Reddish Brown',0x582A12),palHex('Black',0x1B2A34)];

// ---- centres de ville : mémorisés (le calcul de hachage n'est fait qu'une fois par maille et par graine) ----
let cityMemoSeed=null;const cityMemo=new Map(),cityChunkMemo=new Map(),cityLotMemo=new Map();
function cityMemoCheck(){if(cityMemoSeed!==seed){cityMemoSeed=seed;cityMemo.clear();cityChunkMemo.clear();cityLotMemo.clear();}}
function cityLattice(ax,az){
  cityMemoCheck();
  const key=(ax+512)*1024+(az+512);let c=cityMemo.get(key);if(c!==undefined)return c;
  if(hsh(ax,az,seed+901)>.5)c=null;
  else c={cx:Math.round((ax*CITY_SPACING+(hsh(ax,az,seed+907)-.5)*160)/2)*2,   // centre sur une case paire : les rues et les tuiles 2x2 restent alignées
    cz:Math.round((az*CITY_SPACING+(hsh(ax,az,seed+911)-.5)*160)/2)*2,radius:270+hsh(ax,az,seed+919)*80,gx:ax,gz:az};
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
  return [u,v];
}
function roadClass(u,v){   // 0 = îlot · 1 bitume · 2 bordure de trottoir · 3 double ligne jaune · 4 passage piéton · 5 trottoir intérieur
  const h=CITY_PITCH/2;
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
  const u=ix-(c.cx+HALF),v=iz-(c.cz+HALF),h=CITY_PITCH/2;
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
    const courses=Math.max(1,floors)*S,kind=house?2:1;
    const wall=kind===2?pick(CITY_HOUSE_WALLS,R(40+k)):courses>=18?pick(CITY_TOWER_WALLS,R(40+k)):pick(CITY_OFFICE_WALLS,R(40+k));
    const lot={x0:ox+x0,z0:oz+z0,w,d,courses,kind,wall,roof:pick(CITY_ROOFS,R(60+k)),k:R(80+k),doorSouth:z0+d/2>B/2};   // porte côté rue la plus proche
    const mxw=lot.x0+w/2-HALF,mzw=lot.z0+d/2-HALF,ci=cityInfo(mxw,mzw);
    if(!ci||ci.gx!==c.gx||ci.gz!==c.gz||Math.hypot(mxw-c.cx,mzw-c.cz)>c.radius*.9)return;   // appartient à une autre ville, ou trop près de la lisière
    if(!groundIsCityLevel(lot.x0,lot.z0,w,d))return;                                          // sol non aplani (eau, rivière, relief) : pas de bâtiment
    out.push(lot);
  };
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
      const floors=houses?1+(R(24+i)<.35?1:0):core?3+Math.floor(R(24+i)*5):mid?2+Math.floor(R(24+i)*4):1+Math.floor(R(24+i)*2);
      add((i&1)?B-w:0,(i>>1)?B-d:0,w,d,floors,3+i,houses);   // chaque bâtiment est collé à l'angle extérieur de son îlot
    }
  }else if(pattern==='row'){
    // Deux grandes maisons voisines (intérieur 44-48) presque mitoyennes
    const w1=rr(46,6,R(34));let w2=rr(46,6,R(35));w2=Math.min(w2,ev(B-10-w1));
    const d1=rr(38,10,R(36)),d2=rr(38,10,R(37));
    add(0,0,w1,d1,1+(R(46)<.3?1:0),40,true);
    add(B-w2,B-d2,w2,d2,1+(R(47)<.3?1:0),41,true);
  }else if(pattern==='courtyard'){
    // Ensemble en U autour d'une cour : deux ailes de 32 x 98 reliées par un bâtiment central
    const f=core?3+Math.floor(R(31)*4):2+Math.floor(R(31)*2),wing=32,link=B-2*wing;
    add(0,0,wing,B,f,31,false);add(B-wing,0,wing,B,Math.max(1,f+Math.floor(R(32)*3)-1),32,false);add(wing,0,link,38,f+1,33,false);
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

const CITY_GLASS=GLASS_ID;   // les vitres sont des panneaux transparents (voir matériaux spéciaux)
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
function cityRow(L,c,opts,lensArr,wallC){   // une rangée d'un mur de longueur L → [[offset,len,couleur],…]
  const out=[],shift=c&1,{door,windows}=opts;
  const fill=(a,b,col)=>cityFill(a,b,shift,lensArr,out,col);
  if(door){const m=L>>1,hw=door;fill(0,m-hw,wallC);fill(m+hw,L,wallC);return out;}   // door = demi-largeur de la porte (3 → porte de 6 tenons)
  const gw=lensArr.includes(4)?4:2,pier=4,edge=3;
  if(windows&&L>=2*edge+gw){
    // fenêtres de 4 tenons séparées par des trumeaux de 4, centrées sur le mur
    const n=Math.max(1,Math.floor((L-2*edge+pier)/(gw+pier))),total=n*gw+(n-1)*pier;let cur=0,k=Math.floor((L-total)/2);
    for(let i=0;i<n;i++){fill(cur,k,wallC);out.push([k,gw,CITY_GLASS]);cur=k+gw;k=cur+pier;}
    fill(cur,L,wallC);return out;
  }
  fill(0,L,wallC);return out;
}
function cityAddBrick(w,d,h,x,y,z,color,tier){addBrick(w,d,h,x,y,z,color,null,false,tier>0);}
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
function cityPlates(x0,z0,w,d,y,color,tier){cityPlatesInto(x0,z0,w,d,y,color,(a,b,h,x,yy,z,col)=>cityAddBrick(a,b,h,x,yy,z,col,tier));}
// Liste de toutes les pièces d'un bâtiment (parois, ouvertures, toit) : put(w,d,h,cx,y,cz,color). Sert aux villes et aux maisons de départ.
function collectBuilding(x0,z0,w,d,base,courses,wallC,roof,kind,k,put,doorSouthArg,lod=0){   // lod : 0 = meublé · 1 = dalles d'étage seules · 2 = coque vide (ancien rendu)
  const S=CITY_STOREY,lensX=cityLens(false),lensZ=cityLens(true),doorH=Math.min(5,courses-1),doorSouth=doorSouthArg===undefined?k<.5:doorSouthArg;
  const doorHalf=w>=30?3:2,winRows=kind===2?[2,3]:[1,2,3,4];   // maison : bandeau de 2 rangées ; immeuble : 4 rangées vitrées par étage
  // sol intérieur (plaques d'une plaque d'épaisseur, couleur selon le bâtiment) + seuil devant la porte pour franchir la marche sans sauter
  const floorC=CITY_FLOORS[Math.floor(k*CITY_FLOORS.length)%CITY_FLOORS.length];
  cityPlatesInto(x0+1,z0+1,w-2,d-2,base,floorC,put);
  {const tw=2*doorHalf,tz=doorSouth?z0+d:z0;if(hasBrickGeo(tw,2,P))put(tw,2,P,x0+(w>>1),base,tz,floorC);}
  for(let c=0;c<courses;c++){
    const y=base+c*H,windows=c<courses-1&&winRows.includes(c%S),doorRow=c<doorH;
    // murs nord / sud : toute la largeur ; murs ouest / est : entre les deux, pour que les angles s'imbriquent
    [[0,z0+.5,false],[1,z0+d-.5,doorRow&&doorSouth]].forEach(([i,cz,isDoor])=>{
      const dr=i===1?isDoor:(doorRow&&!doorSouth);
      cityRow(w,c,{door:dr?doorHalf:0,windows},lensX,wallC).forEach(p=>put(p[1],1,H,x0+p[0]+p[1]/2,y,cz,p[2]));
    });
    [x0+.5,x0+w-.5].forEach(cx=>{
      cityRow(d-2,c,{door:0,windows},lensZ,wallC).forEach(p=>put(1,p[1],H,cx,y,z0+1+p[0]+p[1]/2,p[2]));
    });
  }
  if(lod<2&&window.BrickProps&&BrickProps.buildInterior){   // dalles d'étage, escaliers, cloisons, mobilier (props.js)
    try{
      const spanOf=(L,lens)=>{const o=[];cityRow(L,0,{door:0,windows:true},lens,0).forEach(p=>{if(p[2]===CITY_GLASS)o.push([p[0],p[0]+p[1]]);});return o;};
      const ns=spanOf(w,lensX).map(s=>[Math.max(0,s[0]-1),Math.min(w-2,s[1]-1)]),we=spanOf(d-2,lensZ),m=w>>1;
      BrickProps.buildInterior({kind,floors:Math.round(courses/S),S,lod,baseY:base,ox:x0+1,oz:z0+1,iw:w-2,id:d-2,doorSouth,doorHalf:doorHalf,
        doorX0:m-1-doorHalf,doorX1:m-1+doorHalf,seed:Math.floor(hsh(x0,z0,seed+777)*4294967295)>>>0,floorC,winLow:winRows[0]*3,
        spans:{N:ns,S:ns,W:we,E:we},env:cityPropsEnv()},put);
    }catch(e){console.error('[Intérieur] génération impossible :',e);}
  }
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
function buildCityBrickBuilding(lot,tier=0){
  collectBuilding(lot.x0-HALF,lot.z0-HALF,lot.w,lot.d,CITY_LEVEL*P,lot.courses,lot.wall,lot.roof,lot.kind,lot.k,
    (w,d,h,x,y,z,col)=>cityAddBrick(w,d,h,x,y,z,col,tier),lot.doorSouth,tier===0?0:1);   // à distance : dalles seulement (on voit l'intérieur à travers les vitres)
  // Façades répétées (assemblage « façade » du catalogue) plaquées contre les murs extérieurs, autour du joueur seulement.
  if(tier===0&&window.BrickWorldAssets&&typeof BrickWorldAssets.emitFacades==='function'){
    try{BrickWorldAssets.emitFacades(lot,{HALF,base:CITY_LEVEL*P,H,P},tier);}catch(e){console.error('[Façades] erreur :',e);}
  }
}
// Environnement fourni à props.js : tout ce qu'il doit savoir du monde, sans accès direct à ses variables.
function cityPropsEnv(){
  return{HALF,CS,pitch:CITY_PITCH,hw:CITY_HW,ch:CITY_CH,block:CITY_BLOCK,level:CITY_LEVEL,H,P,has:hasBrickGeo,plates:cityPlatesInto,
    hash:(a,b,k)=>hsh(a,b,seed+k),lots:cityLots,
    walk:CITY_WALK_LEVEL,roadKind:(ix,iz)=>{const k=cityRoadKind(ix,iz,cellL(ix,iz));return k===5?2:k;},   // 5 (trottoir intérieur) reste « trottoir » (2) pour props.js
    curb:CITY_CURB,sidewalkInfo:citySidewalkInfo,
    sidewalk:(ix,iz)=>{const L=cellL(ix,iz);if(L!==CITY_WALK_LEVEL)return false;const k=cityRoadKind(ix,iz,L);return k===2||k===5;},
    ground:(c,ix,iz)=>{const L=cellL(ix,iz);if(L!==CITY_LEVEL)return false;const wx=ix-HALF+.5,wz=iz-HALF+.5,ci=cityInfo(wx,wz);
      return!!ci&&ci.gx===c.gx&&ci.gz===c.gz&&Math.hypot(wx-c.cx,wz-c.cz)<=c.radius*.9&&cityRoadKind(ix,iz,L)===0;}};
}
function buildCityBricks(cx,cz,tier=0){   // tous les LOD : seules les pièces et leur résolution changent
  const list=chunkCities(cx,cz);if(!list.length)return;
  const env=cityPropsEnv(),put=(w,d,h,x,y,z,col)=>cityAddBrick(w,d,h,x,y,z,col,tier);
  if(window.BrickProps&&BrickProps.cityDecor){
    for(const c of list){try{BrickProps.cityDecor(env,c,cx,cz,tier,put);}catch(e){console.error('[Décor de ville] erreur :',e);}}
  }
  if(window.BrickWorldAssets&&typeof BrickWorldAssets.cityDecor==='function'){   // après props.js : simple repli si props.js n'a posé aucun asset du catalogue
    try{BrickWorldAssets.cityDecor(env,cx,cz,tier,put);}catch(e){console.error('[Assets de ville] erreur :',e);}
  }
  const sx=cx*CS,sz=cz*CS;
  for(const c of list){
    const cix=c.cx+HALF,ciz=c.cz+HALF;
    const bi0=Math.floor((sx-cix)/CITY_PITCH)-1,bi1=Math.floor((sx+CS-cix)/CITY_PITCH)+1,bj0=Math.floor((sz-ciz)/CITY_PITCH)-1,bj1=Math.floor((sz+CS-ciz)/CITY_PITCH)+1;
    for(let bj=bj0;bj<=bj1;bj++)for(let bi=bi0;bi<=bi1;bi++)for(const lot of cityLots(c,bi,bj)){
      const mx=lot.x0+lot.w/2,mz=lot.z0+lot.d/2;
      if(mx<sx||mx>=sx+CS||mz<sz||mz>=sz+CS)continue;
      buildCityBrickBuilding(lot,tier);
    }
  }
}
window.BrickCities=Object.freeze({inCity:(x,z)=>!!cityInfo(x,z),isRoad:cityRoadAt});
window.BrickWorldRefreshDecor=()=>{extensionChunks.forEach(clearExtensionChunk);extensionChunks.clear();chunkQueue=[];decorQueue=[];disposeQueue=[];extCenter.x=NaN;syncExtensionChunks(true);};

function decorateChunk(cx,cz,chunk){   // arbres, décor de départ et cactus : tâche séparée du rendu du terrain
  if(isStartingChunk(cx,cz)){
    buildStartDecor(cx,cz);return;
  }
  const sx=cx*CS,sz=cz*CS,lv=extLevels(cx,cz);
  for(let z=4;z<CS-4;z++)for(let x=4;x<CS-4;x++){
    const ix=sx+x,iz=sz+z,roll=hsh(ix,iz,seed+101);
    if(roll>=.04)continue;
    const L=lv[z*CS+x];if(L<1)continue;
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
    if(list)tryBuild(list);
  }
}
function clearExtensionChunk(chunk){
  chunk.dead=true;chunk.clearing=true;
  if(chunk.batches){chunk.batches.forEach(m=>{scene.remove(m);if(m.dispose)m.dispose();});chunk.batches.length=0;}   // géométries partagées (geoCache) : jamais libérées ici
  chunk.bricks.slice().forEach(removeBrick);
  chunk.meshes.forEach(disposeMesh);chunk.meshes.length=0;
  if(chunk.heldDecor){disposeMesh(chunk.heldDecor);chunk.heldDecor=null;}
}
// Silhouettes d'arbres / cactus pour les chunks lointains (niveaux >= 1) : mêmes positions que decorateChunk(),
// mais de simples boîtes fusionnées en un mesh par chunk, sans collision.
function makeFarDecor(cx,cz,chunk,tier){
  if(isStartingChunk(cx,cz))return;               // le décor de départ vient de startDecor
  const sx=cx*CS,sz=cz*CS,lv=chunkLevels(cx,cz),positions=[],colors=[],indices=[];
  const quad=(a,b,c,d,rgb)=>{const n=positions.length/3;
    for(const v of [a,b,c,d]){positions.push(v[0],v[1],v[2]);colors.push(rgb[0],rgb[1],rgb[2]);}
    indices.push(n,n+1,n+2,n,n+2,n+3);};
  const box=(x0,y0,z0,x1,y1,z1,rgb)=>{
    quad([x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],rgb);
    quad([x1,y0,z0],[x1,y0,z1],[x1,y1,z1],[x1,y1,z0],rgb);
    quad([x1,y0,z1],[x0,y0,z1],[x0,y1,z1],[x1,y1,z1],rgb);
    quad([x0,y0,z1],[x0,y0,z0],[x0,y1,z0],[x0,y1,z1],rgb);
    quad([x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1],rgb);};
  const cTrunk=linRGB(G.trunk),cLeafA=linRGB(G.leafLight),cLeafB=linRGB(G.leafDark),cCactus=linRGB(G.cactus);
  for(let z=4;z<CS-4;z++)for(let x=4;x<CS-4;x++){
    const ix=sx+x,iz=sz+z,roll=hsh(ix,iz,seed+101);
    if(roll>=.04)continue;
    const L=lv[z*CS+x];if(L<1)continue;
    const type=terrainType(ix,iz,L),top=L*P,wx=ix-HALF+.5,wz=iz-HALF+.5,mo=climateAt(wx,wz).moisture;
    if(cityInfo(wx,wz))continue;
    if(type===0&&L>=2&&L<=9&&roll<(mo>.5?.004:mo>.38?.002:.0005)){
      const h=6+Math.floor(hsh(ix,iz,seed+103)*3),leaf=hsh(ix,iz,seed+102)<.6?cLeafA:cLeafB;
      box(wx-.5,top,wz-.5,wx+.5,top+h*H,wz+.5,cTrunk);                         // tronc
      box(wx-2.5,top+h*H,wz-2.5,wx+3.5,top+(h+3)*H,wz+3.5,leaf);              // feuillage (silhouette)
    }else if(tier<=3&&type===1&&mo<.46&&L<=9){                                  // cactus : invisibles au-delà, on les saute
      const n=2+Math.floor(hsh(ix,iz,seed+104)*3);
      box(wx-.5,top,wz-.5,wx+.5,top+n*H,wz+.5,cCactus);
    }
  }
  if(!positions.length)return;
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);geo.computeVertexNormals();geo.computeBoundingSphere();
  const mesh=new THREE.Mesh(geo,terrainLowMat);mesh.matrixAutoUpdate=false;
  mesh.castShadow=false;mesh.receiveShadow=false;mesh.frustumCulled=true;
  scene.add(mesh);chunk.meshes.push(mesh);chunk.farDecor=mesh;   // retenu par le chunk suivant tant que ses vraies briques ne sont pas posées
}
function createExtensionChunk(cx,cz,tier){
  const T=LOD_TIERS[tier],chunk={cx,cz,tier,lod:T.name,meshes:[],bricks:[],pending:[],batches:[],dead:false,clearing:false};
  if(tier===0)makeDetailedChunk(cx,cz,chunk);
  else makeFarBrickChunk(cx,cz,chunk,T.step);
  if(tier>=1)makeFarDecor(cx,cz,chunk,tier);   // silhouettes d'arbres et de cactus au loin (sans collision)
  // Les bâtiments en vraies pièces restent présents jusqu'à l'anneau intermédiaire.
  // Leur matériau plastique complet évite l'aspect mat/étrange à proximité ; au loin,
  // makeLowPolyChunk() a déjà généré une silhouette fusionnée.
  if(tier<=1){
    activeChunkBuild=chunk;chunk.richCity=true;
    try{buildCityBricks(cx,cz,tier);flushChunkBatches(chunk);}
    finally{chunk.richCity=false;activeChunkBuild=null;}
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
  const t0=performance.now(),limit=ms==null?3.5:ms;let loadedThisFrame=0;
  for(let i=0;i<16&&disposeQueue.length;i++)clearExtensionChunk(disposeQueue.shift());
  do{
    if(waterQueue.length){
      const j=waterQueue.shift();
      if(!waterChunks.has(j.key))waterChunks.set(j.key,makeWaterChunk(j.cx,j.cz)||{meshes:[]});
    }else if(chunkQueue.length){
const job=chunkQueue.shift(),old=extensionChunks.get(job.key);
       if(old&&old.tier===job.tier)continue;
       const chunk=createExtensionChunk(job.cx,job.cz,job.tier);
       extensionChunks.set(job.key,chunk);
       if(old){
         // Transition douce : en passant au niveau 0, les silhouettes de l'ancien chunk restent affichées jusqu'à ce que
         // les vraies briques (posées plus tard par decorQueue) existent : l'arbre ne disparaît plus entre-temps.
         if(job.tier===0&&old.farDecor){const i=old.meshes.indexOf(old.farDecor);if(i>=0)old.meshes.splice(i,1);chunk.heldDecor=old.farDecor;old.farDecor=null;}
         clearExtensionChunk(old);
       }
       if(job.tier===0)decorQueue.push({key:job.key,chunk});
       loadedThisFrame++;if(loadedThisFrame>=4)break;
    }else if(decorQueue.length){
      const j=decorQueue.shift();
      if(j.chunk.dead||extensionChunks.get(j.key)!==j.chunk)continue;
      activeChunkBuild=j.chunk;
      try{decorateChunk(j.chunk.cx,j.chunk.cz,j.chunk);flushChunkBatches(j.chunk);}finally{activeChunkBuild=null;}
      if(j.chunk.heldDecor){disposeMesh(j.chunk.heldDecor);j.chunk.heldDecor=null;}   // les vraies briques sont là : on retire la silhouette dans la même image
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
  const owner=b.chunkOwner;
  if(b.pend){   // pièce instanciée : on la rend invisible (matrice nulle) au lieu de retirer un objet de la scène
    const p=b.pend;p.dead=true;b.pend=null;
    if(p.inst&&!(owner&&owner.clearing)){p.inst.setMatrixAt(p.index,ZERO_M);p.inst.instanceMatrix.needsUpdate=true;}
  }else{
    scene.remove(b.g);b.g.traverse(o=>{if(o.isMesh&&o.material&&!o.material.userData.shared)o.material.dispose();});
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
function tryBuild(list){const added=[];
  for(const a of list){if(!(a[6]===GLASS_ID||hasBrickGeo(a[0],a[1],a[2]))||!fits(a[0],a[1],a[2],a[3],a[4],a[5])){added.forEach(removeBrick);return false;}added.push(addBrick(...a));}
  return true;}
const markOcc=(ix,iz,r)=>{for(let z=iz-r;z<=iz+r;z++)for(let x=ix-r;x<=ix+r;x++)if(x>=0&&z>=0&&x<GN&&z<GN)occ[z*GN+x]=1;};

function buildHouse(x0,z0,y0,wc,rc,W=40,D=40,floors=1){   // maison de W x D tenons (intérieur (W-2) x (D-2) : 36-44), porte de 6 × 5 briques, fenêtres, toit en gradins
  const L=[];
  collectBuilding(x0,z0,W,D,y0,floors*CITY_STOREY,wc,rc,2,.7,(w,d,h,x,y,z,col)=>L.push([w,d,h,x,y,z,col]));
  if(tryBuild(L))return true;
  L.length=0;   // repli : coque vide si un meuble gêne un relief ou une autre pièce
  collectBuilding(x0,z0,W,D,y0,floors*CITY_STOREY,wc,rc,2,.7,(w,d,h,x,y,z,col)=>L.push([w,d,h,x,y,z,col]),undefined,2);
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
  worldReady=false;waterFar.visible=false;
  extensionChunks.forEach(clearExtensionChunk);extensionChunks.clear();disposeQueue.forEach(clearExtensionChunk);
  chunkQueue=[];decorQueue=[];disposeQueue=[];waterQueue=[];extCenter.x=NaN;waterCenter.x=NaN;resetLevelCache(false);
  startDecor.clear();seed=newSeed;rs=seed;climateCache.clear();bricks.slice().forEach(removeBrick);placedBricks.clear();placedVersion++;occ.fill(0);genTerrain();
  const lock=new Uint8Array(GN*GN),wallC=Palette.lists.walls,roofC=Palette.lists.roofs,hs=[];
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
  const record=mark=>{const bs=bricks.slice(mark);if(!bs.length)return;const key=chunkKeyForWorld(bs[0].x,bs[0].z);let l=startDecor.get(key);if(!l)startDecor.set(key,l=[]);l.push(bs.map(b=>[b.w,b.d,b.h,b.x,b.y,b.z,b.color]));};
  const plan=list=>{const m=bricks.length;if(!tryBuild(list))return false;record(m);return true;};
  hs.forEach(a=>{const m=bricks.length;if(buildHouse(a[0],a[1],a[2],a[3],a[4],a[5],a[6],a[7]))record(m);});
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
