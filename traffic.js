// Trafic urbain : à charger APRÈS core.js et vehicle.js, AVANT la boucle du jeu (app.js).
(()=>{
'use strict';
const N=14,VMAX=26,VTURN=13,LANE=8,STOP=CITY_HW+5,ACC=11,DEC=16;
const V=THREE.Vector3,UP=new V(0,1,0);
// ---------- Modèles : un fichier .json par voiture dans assets/world-assets/cars/ ----------
const DIR='assets/world-assets/cars/';
const templates=[];
// Un navigateur ne peut pas lister un dossier : on lit index.json, sinon la page de listing du serveur (si elle existe).
async function listCars(){
  try{const r=await fetch(DIR+'index.json',{cache:'no-store'});if(r.ok)return await r.json();}catch(e){console.warn('[Trafic] index.json illisible :',e);}
  try{
    const r=await fetch(DIR);
    if(r.ok)return [...new Set([...(await r.text()).matchAll(/href="([^"?]+\.json)"/gi)].map(m=>m[1].split('/').pop()).filter(f=>f!=='index.json').map(decodeURIComponent))];
  }catch(e){}
  return [];
}
// Rôle d'une pièce : mêmes critères que vehicle.js (fiche PartTraits, sinon connecteurs d'une pièce en forme de disque).
async function roleOf(id){
  const info=await BrickBuilder.getPartInfo(id),name=String(info.name||'');
  const traits=window.PartTraits?PartTraits.get({userData:{partId:id,partName:name,partConnectors:info.connectors}}):{};
  const all=new THREE.Box3();(info.boxes||[]).forEach(b=>all.union(new THREE.Box3(new V(...b.min),new V(...b.max))));
  const d=all.isEmpty()?[0,0,0]:all.getSize(new V()).toArray().sort((a,b)=>a-b);
  const disc=d[2]>.6&&d[2]-d[1]<=.25*d[2]&&d[0]<=.8*d[1];
  const wheel=traits.wheel!==undefined?!!traits.wheel:disc&&(info.connectors||[]).some(c=>(c.type==='whole'||c.type==='tyre')&&c.role==='input');
  return {wheel,screen:/windscreen|windshield/i.test(name),steering:!!traits.steering||/steering/i.test(name)};
}
// Fusionne les pièces LEGO par famille de matériau en conservant leurs couleurs dans un attribut vertexColor.
// Avant : la couleur faisait partie de la clé → une voiture avec beaucoup de couleurs pouvait garder >100 meshes/draw calls.
// Les géométries restent les triangles LDraw d'origine ; seule la couleur est déplacée du matériau vers les sommets.
function mergeColoredGeos(items){
  const geos=items.map(it=>it.g.index?it.g.toNonIndexed():it.g);
  let total=0;for(const g of geos)total+=g.attributes.position.count;
  const P=new Float32Array(total*3),N=new Float32Array(total*3),C=new Float32Array(total*3);
  let offset=0;
  for(let i=0;i<geos.length;i++){
    const g=geos[i],pa=g.attributes.position.array,na=g.attributes.normal.array,n=g.attributes.position.count,col=items[i].color;
    if(items[i].flip){
      for(let v=0;v<n;v+=3){
        const d=(offset+v)*3,a=v*3,b=(v+2)*3,c=(v+1)*3;
        P[d]=pa[a];P[d+1]=pa[a+1];P[d+2]=pa[a+2];
        P[d+3]=pa[b];P[d+4]=pa[b+1];P[d+5]=pa[b+2];
        P[d+6]=pa[c];P[d+7]=pa[c+1];P[d+8]=pa[c+2];
        N[d]=na[a];N[d+1]=na[a+1];N[d+2]=na[a+2];
        N[d+3]=na[b];N[d+4]=na[b+1];N[d+5]=na[b+2];
        N[d+6]=na[c];N[d+7]=na[c+1];N[d+8]=na[c+2];
      }
    }else{P.set(pa,offset*3);N.set(na,offset*3);}
    for(let v=0,o=offset*3;v<n;v++,o+=3){C[o]=col.r;C[o+1]=col.g;C[o+2]=col.b;}
    offset+=n;
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(P,3));
  geo.setAttribute('normal',new THREE.BufferAttribute(N,3));
  geo.setAttribute('color',new THREE.BufferAttribute(C,3));
  geo.computeBoundingBox();geo.computeBoundingSphere();
  for(let i=0;i<items.length;i++){if(geos[i]!==items[i].g)geos[i].dispose();items[i].g.dispose();}
  return geo;
}
async function merge(group){
  group.updateMatrixWorld(true);
  const inv=new THREE.Matrix4().copy(group.matrixWorld).invert(),sets=new Map(),out=new THREE.Group(),nodes=[];
  const mapKeys=['map','alphaMap','aoMap','lightMap','emissiveMap','roughnessMap','metalnessMap','normalMap','bumpMap','displacementMap','envMap','specularMap','matcap'];
  group.traverse(o=>{if(o.isMesh&&o.visible)nodes.push(o);});
  for(let ni=0;ni<nodes.length;ni++){
    const o=nodes[ni],m=o.material,g=o.geometry.clone(),local=new THREE.Matrix4().multiplyMatrices(inv,o.matrixWorld);
    g.applyMatrix4(local);
    const mapped=Array.isArray(m)||mapKeys.some(k=>m&&m[k]),det=local.determinant();
    const plain=!mapped&&!m.vertexColors&&!m.transparent&&m.opacity===1&&!!m.color&&Math.abs(det)>1e-8&&g.attributes.normal;
    const key=plain?[
      m.type,m.opacity,m.transparent,m.depthWrite,m.depthTest,m.alphaTest,m.side,
      m.metalness,m.roughness,m.clearcoat,m.clearcoatRoughness,m.envMapIntensity,
      m.emissive&&m.emissive.getHex(),m.emissiveIntensity,m.specular&&m.specular.getHex(),m.shininess,m.reflectivity,m.wireframe,m.flatShading,m.toneMapped
    ].join('|'):o.uuid;
    if(!sets.has(key))sets.set(key,{m,plain,list:[]});
    sets.get(key).list.push({g,color:m.color?m.color.clone():new THREE.Color(1,1,1),flip:det<0});
    // Laisser le navigateur afficher entre les tranches de préparation des géométries d'une voiture.
    if((ni&23)===23)await new Promise(resolve=>requestAnimationFrame(resolve));
  }
  sets.forEach(({m,plain,list})=>{
    let geo,material=m;
    if(plain){
      geo=mergeColoredGeos(list);
      material=m.clone();material.color.setRGB(1,1,1);material.vertexColors=true;material.needsUpdate=true;
      if(material.isMeshPhysicalMaterial&&window.BrickRegisterCoatMaterial)window.BrickRegisterCoatMaterial(material);
    }else geo=list[0].g;
    const mesh=new THREE.Mesh(geo,material);mesh.castShadow=mesh.receiveShadow=true;out.add(mesh);
  });
  return out;
}
// Repère voiture : origine au sol entre les roues, +z vers l'avant (côté pare-brise, sinon volant).
async function buildTemplate(data,reverse){
  const specs=(data.specs||[]).filter(s=>s.kind==='part'&&s.matrix);
  await BrickBuilder.preloadParts(specs.map(s=>s.id));
  const items=[];
  for(let si=0;si<specs.length;si++){
    const s=specs[si],obj=await BrickBuilder.previewObject(s.id,s.color);
    new THREE.Matrix4().fromArray(s.matrix).decompose(obj.position,obj.quaternion,obj.scale);
    items.push(Object.assign({obj,pos:obj.position.clone(),m:s.matrix},await roleOf(s.id)));
    if((si&7)===7)await new Promise(resolve=>requestAnimationFrame(resolve));
  }
  const wheelItems=items.filter(i=>i.wheel),marker=items.find(i=>i.screen)||items.find(i=>i.steering);
  if(wheelItems.length<4||!marker)throw new Error('il faut des roues et un pare-brise ou un volant');
  // Redresse un modèle enregistré légèrement penché.
  // L'inclinaison retenue est celle partagée par le plus grand nombre de pièces, jamais celle d'une pièce isolée.
  const ups=items.map(i=>new V(i.m[4],i.m[5],i.m[6]).normalize()).filter(u=>u.y>.7);
  let tilted=UP,most=0;for(const u of ups){const n=ups.filter(v=>u.dot(v)>.9998).length;if(n>most){most=n;tilted=u;}}
  const level=new THREE.Quaternion().setFromUnitVectors(tilted,UP);
  items.forEach(i=>i.pos.applyQuaternion(level));
  const c=wheelItems.reduce((a,i)=>a.add(i.pos),new V()).divideScalar(wheelItems.length);
  // Axe long des roues (empattement), puis sens donné par le pare-brise.
  let xx=0,zz=0,xz=0;wheelItems.forEach(i=>{const x=i.pos.x-c.x,z=i.pos.z-c.z;xx+=x*x;zz+=z*z;xz+=x*z;});
  const a=.5*Math.atan2(2*xz,xx-zz),f=new V(Math.cos(a),0,Math.sin(a));
  if((f.dot(marker.pos.clone().sub(c))<0)!==!!reverse)f.negate();
  const yaw=new THREE.Quaternion().setFromAxisAngle(UP,-Math.atan2(f.x,f.z)),turn=yaw.clone().multiply(level);
  const all=new THREE.Box3();
  items.forEach(i=>{
    i.obj.position.copy(i.pos).sub(c).applyQuaternion(yaw);i.obj.quaternion.premultiply(turn);
    i.obj.updateMatrixWorld(true);i.box=new THREE.Box3().setFromObject(i.obj);all.union(i.box);
  });
  // Jante et pneu partagent un même pivot.
  const wheels=[];
  wheelItems.forEach(i=>{
    let w=wheels.find(w=>w.center.distanceTo(i.obj.position)<1.5);
    if(!w)wheels.push(w={center:i.obj.position.clone(),items:[],box:new THREE.Box3()});
    w.items.push(i);w.box.union(i.box);
  });
  const root=new THREE.Group(),body=new THREE.Group();
  items.filter(i=>!i.wheel).forEach(i=>body.add(i.obj));
  const shell=await merge(body);shell.position.y=-all.min.y;root.add(shell);
  for(const w of wheels){
    const center=w.box.getCenter(new V()),g=new THREE.Group();
    w.items.forEach(i=>{i.obj.position.sub(center);g.add(i.obj);});
    const pivot=await merge(g);pivot.name='wheel';pivot.rotation.order='YXZ';
    pivot.position.copy(center);pivot.position.y-=all.min.y;
    pivot.userData.radius=(w.box.max.y-w.box.min.y)/2;root.add(pivot);
  }
  // Place du conducteur : derrière le volant, posé sur la pièce qui se trouve dessous.
  const wheelItem=items.find(i=>i.steering&&!i.screen),sw=wheelItem?wheelItem.box.getCenter(new V()):new V(0,all.min.y+3,1);
  const hip=new V(sw.x,sw.y-.9,sw.z-1.6);
  const under=items.filter(i=>!i.wheel&&i.box.min.x<=hip.x&&i.box.max.x>=hip.x&&i.box.min.z<=hip.z&&i.box.max.z>=hip.z&&i.box.max.y<sw.y-.3).map(i=>i.box.max.y);
  if(under.length)hip.y=Math.max(...under)+.23;
  hip.y-=all.min.y;
  const size=all.getSize(new V());
  return {root,hip,half:size.z/2,width:size.x,height:size.y};
}
let loading=false;
async function loadModels(){
  loading=true;
  const list=await listCars();
  if(!list.length)console.warn('[Trafic] aucune voiture trouvée : ajoutez '+DIR+'index.json');
  for(const entry of list){
    const file=entry.file||entry;
    try{
      const r=await fetch(DIR+encodeURIComponent(file));if(!r.ok)throw new Error('HTTP '+r.status);
      templates.push(await buildTemplate(await r.json(),entry.reverse));
      await new Promise(resolve=>requestAnimationFrame(resolve));
    }catch(e){console.warn('[Trafic] '+file+' ignorée :',e.message||e);}
  }
}
// Conducteurs : de vraies figurines LEGO, fabriquées par le même générateur que les PNJ puis réutilisées.
const idle=[];
function sit(c,fig){
  const d=window.getCharacterDimensions?getCharacterDimensions():null,hipH=d&&d.hip!==undefined?d.hip:1.45;
  fig.root.position.copy(c.hip);fig.root.position.y-=hipH;fig.root.rotation.set(0,0,0);
  // Même figurine que les PNJ : les jambes sont pliées par les réglages uAL / uAR, les bras tendus vers le volant.
  if(fig.uAL)fig.uAL.value=-Math.PI/2;
  if(fig.uAR)fig.uAR.value=-Math.PI/2;
  (fig.arms||[]).forEach(a=>a&&a.rotation.set(-1.28,0,0));
  // Le conducteur est une figurine complète (souvent >200 maillages), mais il est statique dans une voiture IA.
  // Il n'a pas besoin de projeter 200 ombres individuelles : la carrosserie conserve son ombre.
  fig.root.name='TrafficDriver';fig.root.userData.isTrafficDriver=true;
  fig.root.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;}});
  c.mesh.add(fig.root);c.driver=fig;c.sh=null;   // les ombres de la carrosserie sont réglées à la prochaine pose
}
function hire(c){
  if(c.hiring||c.noDriver)return;
  if(idle.length)return sit(c,idle.pop());
  if(typeof window.createNpcFigure!=='function')return;
  c.hiring=true;
  createNpcFigure(window.getRandomNpcAppearance?getRandomNpcAppearance():{}).then(fig=>{
    if(cars.includes(c))sit(c,fig);else idle.push(fig);
  }).catch(e=>{c.noDriver=true;console.warn('[Trafic] conducteur impossible à charger :',e);}).finally(()=>{c.hiring=false;});
}
function retire(c){if(c.driver){c.mesh.remove(c.driver.root);idle.push(c.driver);c.driver=null;}scene.remove(c.mesh);}
function dress(c){

  const t=templates[Math.random()*templates.length|0];
  c.mesh=t.root.clone(true);c.mesh.name='BrickTrafficVehicle';c.mesh.userData.isTrafficVehicle=true;c.boxes=t.boxes||(t.boxes=voxelBoxes(t.root));c.wheels=c.mesh.children.filter(o=>o.name==='wheel');
  c.hip=t.hip;c.half=t.half;c.width=t.width;c.height=t.height;scene.add(c.mesh);place(c,0);
}

// ---------- Réseau routier (grille des villes de core.js) ----------
const roadY=()=>CITY_LEVEL*P;
const right=d=>[-d[1],d[0]];
const at=(city,n,d,along,side)=>{const r=right(d);return [city.cx+n[0]*CITY_PITCH+d[0]*along+r[0]*side,city.cz+n[1]*CITY_PITCH+d[1]*along+r[1]*side];};
function edgeOk(city,n,d){
  for(let t=0;t<=CITY_PITCH;t+=19){const p=BrickCities.warp(city,...at(city,n,d,t,LANE));if(!BrickCities.isRoad(p[0],p[1]))return false;}
  return true;
}
function chooseDir(city,n,d){
  const opts=[[d,6],[right(d),2],[[d[1],-d[0]],2]].filter(o=>edgeOk(city,n,o[0]));
  if(!opts.length)return [-d[0],-d[1]];
  let r=Math.random()*opts.reduce((a,o)=>a+o[1],0);
  return (opts.find(o=>(r-=o[1])<0)||opts[0])[0];
}
// Une voiture suit : la ligne droite de son tronçon, puis une courbe dans le carrefour.
function plan(c){
  const {city,node:n,dir:d}=c,to=[n[0]+d[0],n[1]+d[1]],d2=chooseDir(city,to,d);
  const a=at(city,n,d,STOP,LANE),b=at(city,to,d,-STOP,LANE),e=at(city,to,d2,STOP,LANE),uturn=d2[0]===-d[0]&&d2[1]===-d[1];
  const straight=d2[0]===d[0]&&d2[1]===d[1],r=right(d),r2=right(d2),o=at(city,to,d,0,0);
  const k=uturn?at(city,to,d,0,0):straight?[(b[0]+e[0])/2,(b[1]+e[1])/2]:[o[0]+(r[0]+r2[0])*LANE,o[1]+(r[1]+r2[1])*LANE];
  let pts=[];for(let i=0;i<8;i++)pts.push([a[0]+(b[0]-a[0])*i/8,a[1]+(b[1]-a[1])*i/8]);pts.push(b);for(let i=1;i<=40;i++){const t=i/40,u=1-t;pts.push([u*u*b[0]+2*u*t*k[0]+t*t*e[0],u*u*b[1]+2*u*t*k[1]+t*t*e[1]]);}
  pts=pts.map(p=>BrickCities.warp(city,p[0],p[1]));
  const len=[0];for(let i=1;i<pts.length;i++)len.push(len[i-1]+Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]));
  c.path={pts,len,stopAt:len[8],to,d2,turn:!straight,left:!straight&&!uturn&&d2[0]===d[1]&&d2[1]===-d[0]};
}
function sample(path,s){
  const {pts,len}=path;let i=1;while(i<len.length-1&&len[i]<s)i++;
  const t=(s-len[i-1])/(len[i]-len[i-1]||1),a=pts[i-1],b=pts[i];
  return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
}

// ---------- Feux ----------
let clock=0;
function light(n,axis){   // 0 = vert, 1 = orange, 2 = rouge ; cycle de 24 s
  const t=((clock+(n[0]+n[1])*7+(axis?12:0))%24+24)%24;
  return t<11?0:t<13?1:2;   // 11 s vert, 2 s orange, 11 s rouge
}
// Les feux sont ceux du jeu (asset « traffic_light », posé par props.js) : on repère leurs lampes par la couleur
// et on allume ou éteint ces mêmes pièces LEGO.
function lampKind(color){   // 0 vert · 1 orange · 2 rouge · -1 autre
  const hsl={h:0,s:0,l:0};new THREE.Color(color).getHSL(hsl);const h=hsl.h*360;
  if(hsl.s<.45||hsl.l<.15||hsl.l>.8)return -1;
  return h<15||h>340?2:h<65&&h>25?1:h>85&&h<175?0:-1;
}
// Pièces LEGO de l'asset, telles que le jeu les pose : {geo, color, x, y, z}. Aucune forme fabriquée ici.
function assetPieces(a,X,Z,f,y){
  const W=Math.max(1,Math.round(a.foot[0])),D=Math.max(1,Math.round(a.foot[1])),rw=f&1?D:W,rd=f&1?W:D,out=[];
  const put=(w,d,h,x,py,z,color,key)=>{const geo=geoCache[key||w+'x'+d+'x'+h];if(geo)out.push({geo,color,x,y:py,z});};
  if(a.specs&&a.specs.length){BrickWorldAssets.placeSpecs(a.id,X+rw/2,y,Z+rd/2,(4-f)%4,put);return out;}
  // Asset en blocs ou modèles .dat : on demande au jeu de le poser, en interceptant les maillages (rien n'est ajouté au monde).
  const names=['BrickWorldAddMesh','BrickWorldAddCollider','BrickWorldAddFar'],saved=names.map(n=>window[n]);
  window.BrickWorldAddMesh=(m,x,py,z)=>out.push({geo:m.geometry,color:m.material.color.clone().convertLinearToSRGB().getHex(),x,y:py,z});
  window.BrickWorldAddCollider=()=>{};window.BrickWorldAddFar=null;
  try{BrickWorldAssets.emitCity(a,X,Z,f,y,0,put,{P,H,has:hasBrickGeo});}
  finally{names.forEach((n,i)=>{window[n]=saved[i];});}
  return out;
}
const glows={};
function glow(color){   // matière LEGO du jeu (transparence comprise), rendue lumineuse
  if(!glows[color]){
    const base=richChunkMat(color),m=base.clone();m.onBeforeCompile=base.onBeforeCompile;
    m.emissive=new THREE.Color(color).convertSRGBToLinear();m.emissiveIntensity=1.1;
    if(m.transparent)m.opacity=Math.max(m.opacity,.92);
    glows[color]=m;
  }
  return glows[color];
}
let warned=false;
function buildLights(city,i,j){
  const a=window.BrickWorldAssets&&BrickWorldAssets.catalog.assets.find(x=>x.id==='traffic_light');
  if(!a||!a.foot)return null;
  const g=new THREE.Group(),y=(CITY_LEVEL+1)*P,GROW=1.04;
  for(const szn of[-1,1])for(const sxn of[-1,1]){
    const f=sxn>0?(szn>0?2:1):(szn>0?3:0),rw=a.foot[f&1?1:0],rd=a.foot[f&1?0:1];
    let X=city.cx+i*CITY_PITCH+(sxn>0?18:-18-rw),Z=city.cz+j*CITY_PITCH+(szn>0?18:-18-rd);// Même calcul que pour le poteau (props.js) : décalage pris au centre de l'emprise.
    const o=cityOff(X-city.cx+rw/2);X+=cityOff(Z-city.cz+rd/2+o);Z+=o;
    const post=(X+HALF)+','+(Z+HALF);
    const pieces=assetPieces(a,X,Z,f,y);
    if(!pieces.length)return null;   // pièces pas encore chargées : on réessaiera
    pieces.forEach(p=>{
      if(!p.geo.boundingBox)p.geo.computeBoundingBox();
      p.size=p.geo.boundingBox.getSize(new V());p.vol=p.size.x*p.size.y*p.size.z;p.kind=lampKind(p.color);
    });
    const lamps=pieces.filter(p=>p.kind>=0);   // sur ce feu, seules les trois lampes sont colorées
    if(!lamps.length&&!warned){warned=true;console.warn('[Trafic] aucune lampe rouge / orange / verte reconnue dans traffic_light');}
    lamps.forEach(p=>{
      // La même pièce LEGO, à peine agrandie autour de son centre pour recouvrir celle du décor.
      const m=new THREE.Mesh(p.geo,glow(p.color)),c=p.geo.boundingBox.getCenter(new V());
      m.scale.setScalar(GROW);m.position.set(p.x,p.y,p.z).addScaledVector(c,1-GROW);
      m.userData={kind:p.kind,color:p.color,axis:sxn===szn?1:0,post};g.add(m);
    });
  }
  return g;
}
const poles=new Map();
let lightRev;
function clearLights(){poles.forEach(g=>scene.remove(g));poles.clear();}
function updateLights(city){
  const rev=window.BrickWorldAssets&&BrickWorldAssets.revision;
  if(rev!==lightRev){lightRev=rev;clearLights();}
  const ci=Math.round((pl.x-city.cx)/CITY_PITCH),cj=Math.round((pl.z-city.cz)/CITY_PITCH),keep=new Set();
  for(let i=ci-2;i<=ci+2;i++)for(let j=cj-2;j<=cj+2;j++){
    const key=city.gx+','+city.gz+','+i+','+j;keep.add(key);
    let g=poles.get(key);
    if(!g){g=buildLights(city,i,j);if(!g)continue;scene.add(g);poles.set(key,g);}
    g.children.forEach(o=>{o.visible=!!window.BrickSignals&&BrickSignals.has(o.userData.post)&&light([i,j],o.userData.axis)===o.userData.kind;});
  }
  poles.forEach((g,key)=>{if(!keep.has(key)){scene.remove(g);poles.delete(key);}});
}

// ---------- Conduite ----------
const cars=[];
let hazards=()=>[],frameId=0;
const speedOf=c=>c.wreck?Math.hypot(c.wreck.vx,c.wreck.vz):c.v;
function obstacle(c){   // distance libre devant la voiture, et vitesse relative de l'obstacle
  const others=cars.filter(o=>o!==c&&Math.hypot(o.x-c.x,o.z-c.z)<70).map(o=>({x:o.x,z:o.z,v:(o.wreck?Math.hypot(o.wreck.vx,o.wreck.vz):o.v)*Math.max(0,Math.cos(o.h-c.h)),r:(c.width+o.width)/2-.6,len:c.half+o.half}));
  const driving=!!(window.VehicleSystem&&VehicleSystem.isDriving&&VehicleSystem.isDriving());
  if(!driving&&Math.abs(pl.y-roadY())<4)others.push({x:pl.x,z:pl.z,v:0,r:c.width/2+1,len:c.half+1});
  // Un véhicule du joueur en mouvement est un obstacle mobile, pas un mur immobile :
  // projeter sa vitesse sur l'axe de la voiture évite que le trafic freine inutilement derrière lui.
  hazards().forEach(h=>{
    let v=0;try{const q=h.velocityAt&&h.velocityAt(h.center.x,h.center.y,h.center.z);if(q)v=Math.max(0,q[0]*Math.sin(c.h)+q[2]*Math.cos(c.h));}catch(_){}
    others.push({x:h.center.x,z:h.center.z,v,r:c.width/2+h.halfWidth,len:c.half+h.radius});
  });
  if(!others.length)return null;
  const end=c.path.len[c.path.len.length-1];
  for(let d=2;d<=60;d+=2){
    if(c.s+d>end)break;
    const p=sample(c.path,c.s+d);
    for(const o of others)if(Math.hypot(o.x-p[0],o.z-p[1])<o.r)return {gap:Math.max(.1,d-o.len),v:o.v};
  }
  return null;
}
function mustStop(c){
  const dist=c.path.stopAt-c.half-c.s;   // l'avant s'arrête avant le passage piéton
  if(dist<-.5||dist>65)return false;   // déjà engagée, ou encore loin
  const state=light(c.path.to,c.dir[0]?0:1);
  if(state===2||(state===1&&dist>c.v*c.v/(2*DEC)))return true;
  // n'entre pas sur une voiture encore dans le carrefour ; à gauche, cède le passage à ceux d'en face
  const d=dist,brakingZone=Math.max(8,c.v*c.v/(2*DEC)+6);
  return cars.some(o=>{
    if(o===c||o.wreck||o.city!==c.city||o.path.to[0]!==c.path.to[0]||o.path.to[1]!==c.path.to[1])return false;
    const cross=!!o.dir[0]!==!!c.dir[0],opposite=o.dir[0]===-c.dir[0]&&o.dir[1]===-c.dir[1],ahead=o.path.stopAt-o.s;
    if(d<brakingZone&&ahead<o.half-1&&(cross||opposite&&(o.path.left||c.path.left)))return true;
    if(!opposite||!c.path.left)return false;
    return o.path.left?c.dir[0]+c.dir[1]<0&&ahead<20:ahead<70;
  });
}
function drive(c,dt){
  if(c.wreck)return;   // percutée : la physique a la main
  let vmax=c.vmax;
  if(Math.hypot(c.ox,c.oz)>1.5||Math.abs(c.oh)>.2)vmax=Math.min(vmax,7);   // regagne sa voie au pas
  // ralentit progressivement avant un virage, puis réaccélère à la sortie
  if(c.path.turn)vmax=Math.min(vmax,Math.sqrt(VTURN*VTURN+DEC*Math.max(0,c.path.stopAt-6-c.s)));
  let brake=0;
  const see=(gap,v)=>{const want=2+c.v*.45+Math.max(0,c.v*(c.v-v)/(2*Math.sqrt(ACC*DEC)));brake=Math.max(brake,(want/Math.max(.2,gap))**2);};
  const ob=obstacle(c);if(ob)see(ob.gap,ob.v);
  if(mustStop(c))see(c.path.stopAt-c.half-c.s+2,0);
  const a=Math.max(-3*DEC,ACC*(1-(c.v/vmax)**4-brake));
  c.v=Math.max(0,c.v+a*dt);c.s+=c.v*dt;
  const end=c.path.len[c.path.len.length-1];
  if(c.s>=end){c.s-=end;c.node=c.path.to;c.dir=c.path.d2;plan(c);}
  // anti-blocage : immobile trop longtemps hors feu rouge → retirée, puis recréée ailleurs
  c.stuck=c.v<.3?c.stuck+dt:0;
}
function place(c,dt){
  if(c.wreck){pose(c,dt,0);return;}
  // Cap pris entre l'arrière et l'avant, puis amorti : la voiture braque et se redresse progressivement.
  const p=sample(c.path,c.s),r=sample(c.path,c.s-3),q=sample(c.path,c.s+3),want=Math.atan2(q[0]-r[0],q[1]-r[1]);
  const ph=dt&&Number.isFinite(c.ph)?c.ph+angle(want-c.ph)*(1-Math.exp(-10*dt)):want;
  // Après un choc, l'écart à la voie ne se résorbe que lorsque la voiture roule.
  const keep=Math.exp(-c.v*dt*.15);c.ox*=keep;c.oz*=keep;c.oh*=keep;
  const h=ph+c.oh,turn=dt?angle(h-c.h)/dt:0;
  c.ph=ph;c.x=p[0]+c.ox;c.z=p[1]+c.oz;c.h=h;
  c.spin+=c.v*dt;
  pose(c,dt,turn);
}
function pose(c,dt,turn){
  c.mesh.position.set(c.x,roadY(),c.z);c.mesh.rotation.y=c.h;
  // Les voitures lointaines ne sont plus dessinées, et seules les proches projettent une ombre : moins d'appels de dessin, moins de passes d'ombre.
  const dd=Math.hypot(c.x-pl.x,c.z-pl.z),sh=dd<70;
  // Hors de portée, la voiture sort de la scène : plus de matrices, d'ombres ni de dessin à calculer (la logique continue).
  if(dd>215){if(c.mesh.parent)scene.remove(c.mesh);return;}
  if(dd<200&&!c.mesh.parent)scene.add(c.mesh);
  if(c.driver){const dv=dd<60;if(c.driver.root.visible!==dv)c.driver.root.visible=dv;}   // le conducteur est masqué plus tôt : à cette distance, il ne représente que quelques pixels
  if(c.sh!==sh){c.sh=sh;c.mesh.traverse(o=>{if(o.isMesh)o.castShadow=sh;});}
  // pose() règle l'ombre de toute la voiture ; réaffirmer l'exception du conducteur après ce réglage.
  if(c.driver&&c.driver.root.visible)c.driver.root.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;}});
  c.wheels.forEach(w=>{w.rotation.x=c.spin/Math.max(.2,w.userData.radius);w.rotation.order='YXZ';const st=w.position.z>0?Math.max(-.6,Math.min(.6,turn*5/Math.max(3,c.v))):0;w.rotation.y+=(st-w.rotation.y)*(dt?1-Math.exp(-8*dt):1);});
}
function spawn(city){
  const d=[[1,0],[-1,0],[0,1],[0,-1]][Math.random()*4|0];
  const n=[Math.round((pl.x-city.cx)/CITY_PITCH)+(Math.random()*5|0)-2,Math.round((pl.z-city.cz)/CITY_PITCH)+(Math.random()*5|0)-2];
  if(!edgeOk(city,n,d))return;
  const c={city,node:n,dir:d,v:0,spin:0,h:0,stuck:0,ox:0,oz:0,oh:0,wreck:null,vmax:VMAX*(.8+Math.random()*.3)};
  plan(c);c.s=Math.random()*c.path.stopAt*.8;
  const p=sample(c.path,c.s),far=Math.hypot(p[0]-pl.x,p[1]-pl.z);
  if(far<55||far>260||cars.some(o=>Math.hypot(o.x-p[0],o.z-p[1])<18))return;
  dress(c);cars.push(c);
}

// ---------- Chocs ----------
// Chaque voiture est un rectangle orienté, avec une masse, une vitesse et une rotation. Une voiture percutée quitte ses rails,
// glisse et pivote, puis son conducteur regagne sa voie s'il n'en est pas trop loin.
const BOUNCE=.2,RUB=.35;
const angle=a=>Math.atan2(Math.sin(a),Math.cos(a));
const volume=c=>c.width*c.height*c.half*2;
function knock(c){
  if(c.wreck){c.wreck.rest=0;return;}
  c.wreck={vx:Math.sin(c.h)*c.v,vz:Math.cos(c.h)*c.v,w:0,rest:0,age:0};
  c.v=0;c.ox=c.oz=c.oh=0;
}
// Interface commune : rectangle + vitesse en un point + impulsion. (rx, rz) est mesuré depuis le centre.
function trafficBody(c,mass){
  let b=c._b;
  if(!b)b=c._b={
    vel:(rx,rz)=>c.wreck?[c.wreck.vx+c.wreck.w*rz,c.wreck.vz-c.wreck.w*rx]:[Math.sin(c.h)*c.v,Math.cos(c.h)*c.v],
    inv:(rx,rz,nx,nz)=>b.im+(rz*nx-rx*nz)**2*b.ii,
    push:(rx,rz,jx,jz)=>{knock(c);const k=c.wreck;k.vx+=jx*b.im;k.vz+=jz*b.im;k.w=Math.max(-5,Math.min(5,k.w+(rz*jx-rx*jz)*b.ii));},
    // Les briques de la coque (cases fusionnées de voxelBoxes) : le choc se calcule dessus, pas sur le rectangle englobant.
    parts(){
      if(!c.boxes)return [b];
      const pc=c.pcache;if(pc&&pc.x===c.x&&pc.z===c.z&&pc.h===c.h)return pc.list;
      const cs=Math.cos(c.h),sn=Math.sin(c.h),y=b.y0;
      const list=c.boxes.map(q=>({x:c.x+q.x*cs+q.z*sn,z:c.z-q.x*sn+q.z*cs,fx:sn,fz:cs,hl:q.d/2,hw:q.w/2,y0:y+q.y,y1:y+q.y+q.h,r:Math.hypot(q.d,q.w)/2}));
      c.pcache={x:c.x,z:c.z,h:c.h,list};return list;
    },
    move(dx,dz){
      knock(c);const pc=c.pcache,fresh=pc&&pc.x===c.x&&pc.z===c.z&&pc.h===c.h;
      c.x+=dx;c.z+=dz;b.x=c.x;b.z=c.z;
      if(fresh){for(const p of pc.list){p.x+=dx;p.z+=dz;}pc.x=c.x;pc.z=c.z;}
    }};
  const y=roadY();
  b.im=1/mass;b.ii=12/(mass*(c.width*c.width+4*c.half*c.half));
  b.x=c.x;b.z=c.z;b.fx=Math.sin(c.h);b.fz=Math.cos(c.h);b.hl=c.half;b.hw=c.width/2;b.y0=y;b.y1=y+c.height;
  return b;
}
// Le véhicule du joueur : son vrai corps rigide (celui de vehicle.js).
const IDENTITY=new THREE.Matrix4(),sizeCache=new WeakMap();
function playerBody(p){
  const {body:b,root,hitBox:hb,forward}=p,RB=BrickBuilder.RigidBody;
  const f=RB.mulMV(b.R,forward),n=Math.hypot(f[0],f[2]);if(n<.2)return null;
  const fx=f[0]/n,fz=f[2]/n,q=new V();let a0=1e9,a1=-1e9,s0=1e9,s1=-1e9,y0=1e9,y1=-1e9;
  // Seul le châssis est remis à jour (pas ses centaines de pièces : le rendu s'en charge, et les colonnes sont dans son repère).
  root.updateMatrix();root.matrixWorld.multiplyMatrices(root.parent?root.parent.matrixWorld:IDENTITY,root.matrix);
  for(const x of[hb.min.x,hb.max.x])for(const y of[hb.min.y,hb.max.y])for(const z of[hb.min.z,hb.max.z]){
    q.set(x,y,z).applyMatrix4(root.matrixWorld);
    const a=q.x*fx+q.z*fz,s=q.x*fz-q.z*fx;
    a0=Math.min(a0,a);a1=Math.max(a1,a);s0=Math.min(s0,s);s1=Math.max(s1,s);y0=Math.min(y0,q.y);y1=Math.max(y1,q.y);
  }
  const am=(a0+a1)/2,sm=(s0+s1)/2,x=fx*am+fz*sm,z=fz*am-fx*sm;
  let size=sizeCache.get(hb);if(!size)sizeCache.set(hb,size=hb.getSize(new V()));
  const rel=(rx,rz)=>[x+rx-b.pos[0],0,z+rz-b.pos[2]];   // à hauteur du centre de masse : le choc pousse et fait pivoter, sans culbuter
  const cols=p.objects?columnsOf(root,p.objects):null,e=root.matrixWorld.elements,tilt=Math.hypot(e[8],e[10]);
  return {player:true,x,z,fx,fz,hl:(a1-a0)/2,hw:(s1-s0)/2,y0,y1,im:1/b.mass,mass:b.mass,volume:size.x*size.y*size.z,
    parts(){
      if(this._p)return this._p;
      if(!cols||!cols.length||e[5]<.5||tilt<.5)return this._p=[this];   // renversée : retombe sur le rectangle
      const m=root.matrixWorld,pf=e[8]/tilt,pg=e[10]/tilt,v=new V();
      return this._p=cols.map(k=>{v.set(k.cx,(k.y0+k.y1)/2,k.cz).applyMatrix4(m);
        return {x:v.x,z:v.z,fx:pf,fz:pg,hl:k.hz,hw:k.hx,y0:v.y-(k.y1-k.y0)/2,y1:v.y+(k.y1-k.y0)/2,r:Math.hypot(k.hx,k.hz)};});
    },
    vel:(rx,rz)=>{const v=RB.pointVelocity(b,rel(rx,rz));return [v[0],v[2]];},
    inv:(rx,rz,nx,nz)=>RB.effectiveInverseMass(b,rel(rx,rz),[nx,0,nz]),
    push:(rx,rz,jx,jz)=>RB.applyImpulse(b,rel(rx,rz),[jx,0,jz]),
    move(dx,dz){b.pos[0]+=dx;b.pos[2]+=dz;this.x+=dx;this.z+=dz;if(this._p&&this._p[0]!==this)for(const q of this._p){q.x+=dx;q.z+=dz;}}};
}
const corners=o=>[[1,1],[1,-1],[-1,-1],[-1,1]].map(([l,w])=>[o.x+o.fx*o.hl*l+o.fz*o.hw*w,o.z+o.fz*o.hl*l-o.fx*o.hw*w]);
const inside=(p,o)=>{const x=p[0]-o.x,z=p[1]-o.z;return Math.abs(x*o.fx+z*o.fz)<=o.hl+.05&&Math.abs(x*o.fz-z*o.fx)<=o.hw+.05;};
// Recouvrement de deux rectangles (axes séparateurs), sans allocation : normale de A vers B, profondeur, point de contact.
// Entre deux petites briques (point = false) le contact est pris au milieu des centres.
let _d=0,_nx=0,_nz=0;
const reach=(o,ax,az)=>o.hl*Math.abs(o.fx*ax+o.fz*az)+o.hw*Math.abs(o.fz*ax-o.fx*az);
function axis(A,B,ax,az,dx,dz){
  const d=dx*ax+dz*az,pen=reach(A,ax,az)+reach(B,ax,az)-Math.abs(d);
  if(pen<=0)return false;
  if(pen<_d){_d=pen;const s=d<0?-1:1;_nx=ax*s;_nz=az*s;}
  return true;
}
function overlap(A,B,point=true){
  if(A.y1<=B.y0||B.y1<=A.y0)return null;
  const dx=B.x-A.x,dz=B.z-A.z;_d=1e9;
  if(!axis(A,B,A.fx,A.fz,dx,dz)||!axis(A,B,A.fz,-A.fx,dx,dz)||!axis(A,B,B.fx,B.fz,dx,dz)||!axis(A,B,B.fz,-B.fx,dx,dz))return null;
  if(!point)return {nx:_nx,nz:_nz,depth:_d,px:(A.x+B.x)/2,pz:(A.z+B.z)/2};
  const pts=corners(A).filter(p=>inside(p,B)).concat(corners(B).filter(p=>inside(p,A)));
  if(!pts.length)pts.push([(A.x+B.x)/2,(A.z+B.z)/2]);
  return {nx:_nx,nz:_nz,depth:_d,px:pts.reduce((s,p)=>s+p[0],0)/pts.length,pz:pts.reduce((s,p)=>s+p[1],0)/pts.length};
}
// Silhouette réelle du véhicule du joueur : ses boîtes de collision sont ramenées sur une grille de 0,5 (repère du châssis),
// avec le bas et le haut de chaque colonne, puis fusionnées en quelques boîtes. Calculé une fois par véhicule.
const columnCache=new WeakMap();
function columnsOf(root,objects){
  const hit=columnCache.get(root);if(hit&&hit.n===objects.length)return hit.cols;
  root.updateMatrixWorld(true);
  const inv=new THREE.Matrix4().copy(root.matrixWorld).invert(),m=new THREE.Matrix4(),v=new V(),C=.5,cells=new Map();
  for(const o of objects){
    const boxes=o.userData&&o.userData.partBoxes;if(!boxes)continue;
    o.updateMatrixWorld(true);m.multiplyMatrices(inv,o.matrixWorld);
    for(const b of boxes){
      let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9,z0=1e9,z1=-1e9;
      for(const x of[b.min[0],b.max[0]])for(const y of[b.min[1],b.max[1]])for(const z of[b.min[2],b.max[2]]){
        v.set(x,y,z).applyMatrix4(m);x0=Math.min(x0,v.x);x1=Math.max(x1,v.x);y0=Math.min(y0,v.y);y1=Math.max(y1,v.y);z0=Math.min(z0,v.z);z1=Math.max(z1,v.z);}
      const tx=Math.min(.25*C,.5*(x1-x0)),tz=Math.min(.25*C,.5*(z1-z0));
      for(let i=Math.floor(x0/C);i<=Math.floor(x1/C);i++){
        if(Math.min(x1,(i+1)*C)-Math.max(x0,i*C)<tx)continue;
        for(let j=Math.floor(z0/C);j<=Math.floor(z1/C);j++){
          if(Math.min(z1,(j+1)*C)-Math.max(z0,j*C)<tz)continue;
          const key=i+','+j,c=cells.get(key);
          if(c){c.y0=Math.min(c.y0,y0);c.y1=Math.max(c.y1,y1);}else cells.set(key,{i,j,y0,y1});
        }
      }
    }
  }
  const rows=new Map();
  for(const c of cells.values()){(rows.get(c.j)||rows.set(c.j,[]).get(c.j)).push(c);}
  const runs=[];
  for(const [j,list] of rows){
    list.sort((a,b)=>a.i-b.i);let r=null;
    for(const c of list){
      if(r&&c.i===r.i1+1&&Math.abs(c.y0-r.y0)<.15&&Math.abs(c.y1-r.y1)<.15){r.i1=c.i;r.y0=Math.min(r.y0,c.y0);r.y1=Math.max(r.y1,c.y1);}
      else{r={i0:c.i,i1:c.i,j0:j,j1:j,y0:c.y0,y1:c.y1};runs.push(r);}
    }
  }
  runs.sort((a,b)=>a.i0-b.i0||a.i1-b.i1||a.j0-b.j0);
  const cols=[];
  for(const r of runs){
    const last=cols[cols.length-1];
    if(last&&last.i0===r.i0&&last.i1===r.i1&&last.j1+1===r.j0&&Math.abs(last.y0-r.y0)<.15&&Math.abs(last.y1-r.y1)<.15){last.j1=r.j1;last.y0=Math.min(last.y0,r.y0);last.y1=Math.max(last.y1,r.y1);}
    else cols.push(Object.assign({},r));
  }
  const out=cols.map(r=>({cx:(r.i0+r.i1+1)*C/2,cz:(r.j0+r.j1+1)*C/2,hx:(r.i1-r.i0+1)*C/2,hz:(r.j1-r.j0+1)*C/2,y0:r.y0,y1:r.y1}));
  columnCache.set(root,{n:objects.length,cols:out});
  return out;
}
// Contact moyen de toutes les paires de boîtes qui se chevauchent : normale pondérée par la profondeur, profondeur maximale.
const _pa=[],_pb=[];
function near(all,out,C){   // briques de `all` proches du corps C (liste réutilisée : pas d'allocation)
  const R=Math.hypot(C.hl,C.hw)+1;out.length=0;
  for(const b of all){const dx=b.x-C.x,dz=b.z-C.z,rr=R+(b.r||0);if(dx*dx+dz*dz<=rr*rr&&b.y1>C.y0&&b.y0<C.y1)out.push(b);}
  return out;
}
function contact(A,O){
  if(!overlap(A,O,false))return null;
  let pa=A.parts?A.parts():[A],pb=O.parts?O.parts():[O];
  let W=0,nx=0,nz=0,px=0,pz=0,depth=0;
  if(pb.length>12)pb=near(pb,_pb,A);
  if(pa.length>12)pa=near(pa,_pa,O);
  if(pa.length*pb.length>3000)return overlap(A,O);   // amas de voitures : on garde le rectangle plutôt que de tout croiser
  for(const a of pa){
    const ar=a.r||Math.hypot(a.hl,a.hw);
    for(const b of pb){
      const rr=ar+(b.r||Math.hypot(b.hl,b.hw)),dx=a.x-b.x,dz=a.z-b.z;
      if(dx*dx+dz*dz>rr*rr)continue;
      const h=overlap(a,b,false);if(!h)continue;
      W+=h.depth;nx+=h.nx*h.depth;nz+=h.nz*h.depth;px+=h.px*h.depth;pz+=h.pz*h.depth;if(h.depth>depth)depth=h.depth;
    }
  }
  // Les voxels LDraw décrivent les pièces visibles, pas toujours une coque continue :
  // certains véhicules ont des ouvertures entre les pièces (pare-chocs, ailes, passages de roues).
  // Pour le choc joueur/voiture IA, le volume extérieur reste néanmoins solide : on retombe
  // sur le rectangle orienté si les sous-boîtes ne se touchent pas, afin d'éviter de traverser la coque.
  if(!W)return (A.player||O.player)?overlap(A,O):null;
  const n=Math.hypot(nx,nz);
  return n<1e-3?overlap(A,O):{nx:nx/n,nz:nz/n,depth,px:px/W,pz:pz/W};
}
// B = null côté « décor » : obstacle fixe.
function collide(A,B,fixed){
  const O=B||fixed,h=contact(A,O);if(!h)return;
  if(A.player)report('joueur','choc entre ta voiture et le trafic');
  else if(B)report('trafic','choc entre deux voitures du trafic');
  const {nx,nz,depth}=h,ax=h.px-A.x,az=h.pz-A.z,bx=h.px-O.x,bz=h.pz-O.z;
  const total=A.im+(B?B.im:0),move=depth*.8/total;
  A.move(-nx*move*A.im,-nz*move*A.im);if(B)B.move(nx*move*B.im,nz*move*B.im);
  const va=A.vel(ax,az),vb=B?B.vel(bx,bz):[0,0],rx=vb[0]-va[0],rz=vb[1]-va[1],vn=rx*nx+rz*nz;
  if(vn>=0)return;
  const k=(x,z)=>A.inv(ax,az,x,z)+(B?B.inv(bx,bz,x,z):0);
  const j=-(1+BOUNCE)*vn/k(nx,nz),tx=-nz,tz=nx,jt=Math.max(-RUB*j,Math.min(RUB*j,-(rx*tx+rz*tz)/k(tx,tz)));
  const Jx=nx*j+tx*jt,Jz=nz*j+tz*jt;
  A.push(ax,az,-Jx,-Jz);if(B)B.push(bx,bz,Jx,Jz);
}
function slide(c,h){   // pneus : roulent librement vers l'avant, résistent fort de côté
  const k=c.wreck,fx=Math.sin(c.h),fz=Math.cos(c.h);
  let a=k.vx*fx+k.vz*fz,s=k.vx*fz-k.vz*fx;
  a=Math.sign(a)*Math.max(0,Math.abs(a)-7*h);s=Math.sign(s)*Math.max(0,Math.abs(s)-20*h);
  k.vx=fx*a+fz*s;k.vz=fz*a-fx*s;k.w*=Math.exp(-2.2*h);
  c.x+=k.vx*h;c.z+=k.vz*h;c.h+=k.w*h;c.spin+=a*h;
}
function sceneryFor(c,dt){   // briques fixes autour d'une voiture projetée, relevées une fois par image (pas à chaque pas)
  if(typeof bricksNear!=='function')return null;
  const r=c.half+c.width/2+Math.hypot(c.wreck.vx,c.wreck.vz)*dt+1,y=roadY(),out=[];
  for(const b of bricksNear(c.x-r,c.z-r,c.x+r,c.z+r)){
    if(b.dynamic||b.y+b.h<=y+1.2||b.y>=y+c.height)continue;
    out.push({x:b.x,z:b.z,fx:0,fz:1,hl:b.d/2,hw:b.w/2,y0:b.y,y1:b.y+b.h});
  }
  return out.length?out:null;
}
// Pièces posées par le joueur : une voiture garée (avec des roues) est projetée, le reste arrête le trafic comme un mur.
const builtBoxes=new WeakMap();
function builtBox(o){   // boîte monde d'une pièce, recalculée seulement si la pièce a bougé
  const p=o.position,q=o.quaternion;let e=builtBoxes.get(o);
  if(!e||e.px!==p.x||e.py!==p.y||e.pz!==p.z||e.qx!==q.x||e.qy!==q.y||e.qz!==q.z||e.qw!==q.w){
    o.updateMatrixWorld(true);e={px:p.x,py:p.y,pz:p.z,qx:q.x,qy:q.y,qz:q.z,qw:q.w,box:new THREE.Box3().setFromObject(o)};builtBoxes.set(o,e);
  }
  return e.box;
}
// La liste des pièces posées n'est relue que 3 fois par seconde (elle ne change que quand le joueur construit).
let pieceList=[],piecesAt=-1e9;
function refreshPieces(BB,now){
  if(now-piecesAt<333)return;piecesAt=now;
  const y=roadY()+1.2,list=[];
  for(const o of BB.getPlacedObjects()){
    if(!o.parent||!o.parent.isScene)continue;
    const box=builtBox(o);if(box.max.y>y)list.push({o,box});
  }
  pieceList=list;
}
const rectOf=b=>({x:(b.min.x+b.max.x)/2,z:(b.min.z+b.max.z)/2,fx:0,fz:1,hl:(b.max.z-b.min.z)/2,hw:(b.max.x-b.min.x)/2,y0:b.min.y,y1:b.max.y});
const hasWheels=o=>{const s=o.userData.partConnectorSummary;return !!s&&s.tyres+s.rims+s.wheelPins>0;};
function hitBuilt(now){
  const BB=window.BrickBuilder;if(!BB||!BB.getPlacedObjects||!cars.length)return;
  refreshPieces(BB,now);if(!pieceList.length)return;
  for(const c of cars){
    if(Math.hypot(c.x-pl.x,c.z-pl.z)>120)continue;
    const reach=c.half+c.width/2;
    for(const {o,box} of pieceList){
      if(box.max.x<c.x-reach||box.min.x>c.x+reach||box.max.z<c.z-reach||box.min.z>c.z+reach)continue;
      if(!o.parent||!o.parent.isScene||BB.isDynamic(o))continue;   // projetée entre-temps, ou pièce du véhicule conduit
      const rect=rectOf(box),A=trafficBody(c,volume(c));
      if(!contact(A,rect))continue;
      const vel=A.vel(0,0),speed=Math.hypot(vel[0],vel[1]);
      const group=speed>2&&BB.pushAssembly?BB.getConnectedParts(o):[];
      report('construction','contact avec une pièce posée ('+(BB.pushAssembly?'part-builder à jour':'part-builder ANCIEN : pas de pushAssembly')+')');
      if(group.length&&group.length<=600&&group.some(hasWheels)){
        const all=new THREE.Box3();group.forEach(p=>all.union(builtBox(p)));
        const size=all.getSize(new V()),mid=all.getCenter(new V());
        const share=volume(c)/(volume(c)+Math.max(volume(c)*.4,size.x*size.y*size.z));
        const vx=vel[0]*share*1.2,vz=vel[1]*share*1.2,rx=c.x-mid.x,rz=c.z-mid.z;
        const spin=Math.max(-2.5,Math.min(2.5,(rz*vx-rx*vz)/Math.max(4,(size.x*size.x+size.z*size.z)/6)));
        if(BB.pushAssembly(group,[vx,1,vz],[0,spin,0])){
          knock(c);c.wreck.vx*=1-share;c.wreck.vz*=1-share;piecesAt=-1e9;
          continue;
        }
      }
      collide(A,null,rect);
    }
  }
}
function recover(c){
  if(c.rcd>performance.now())return;   // échec récent : on ne recommence pas à chaque image
  const {pts,len}=c.path;let best=1e9,s=0;
  for(let d=0;d<=len[len.length-1];d+=2){const p=sample(c.path,d),e=Math.hypot(p[0]-c.x,p[1]-c.z);if(e<best){best=e;s=d;}}
  const p=sample(c.path,s),r=sample(c.path,s-3),q=sample(c.path,s+3),ph=Math.atan2(q[0]-r[0],q[1]-r[1]),oh=angle(c.h-ph);
  if(best>14||Math.abs(oh)>1.75){c.rcd=performance.now()+2000;return;}   // trop loin ou à contresens : elle reste sur place
  c.s=s;c.ph=ph;c.oh=oh;c.ox=c.x-p[0];c.oz=c.z-p[1];c.wreck=null;c.stuck=0;
}
// Diagnostic : chaque type de choc est signalé une fois dans la console ; BrickTraffic.diag() donne l'état des liaisons.
const seen=new Set();
function report(key,text){if(!seen.has(key)){seen.add(key);console.info('[Trafic] '+text);}}
function playerData(){
  if(!window.BrickBuilder)return null;
  const direct=window.VehicleBody,VS=window.VehicleSystem;
  return direct?direct():(VS&&VS.getBody?VS.getBody():null);
}
function diag(){
  const VS=window.VehicleSystem,BB=window.BrickBuilder,data=playerData();
  return {version:'chocs-5-live-hull',vehicleAJour:!!(window.VehicleBody||(VS&&VS.getBody)),vehicleBodyDirect:!!window.VehicleBody,partBuilderAJour:!!(BB&&BB.pushAssembly),enConduite:!!data,
    voitures:cars.length,distanceLaPlusProche:data?Math.round(Math.min(...cars.map(c=>Math.hypot(c.x-data.body.pos[0],c.z-data.body.pos[2])))):null,chocsVus:[...seen]};
}
let lastP=null;
const shiftQ=(Q,sx,sz)=>{Q.x+=sx;Q.z+=sz;if(Q._p&&Q._p[0]!==Q)for(const p of Q._p){p.x+=sx;p.z+=sz;}};
function physics(dt,now){
  dt=Math.min(dt,1/30);   // une image lente ne doit pas multiplier les calculs
  const data=playerData(),steps=dt>.02?2:1,h=dt/steps;
  // Déplacement du véhicule du joueur depuis l'image précédente.
  const bpos=data&&data.body.pos;let dx=0,dz=0;
  if(bpos&&lastP){dx=lastP[0]-bpos[0];dz=lastP[1]-bpos[2];}
  const travel=Math.hypot(dx,dz),sub=travel>.6&&travel<30?Math.min(14,Math.ceil(travel/.8)):1;
  let P=null,ready=false;   // la forme de ta voiture n'est construite qu'une fois par image, et seulement si une voiture est proche
  const player=()=>{if(!ready){ready=true;P=data?playerBody(data):null;}return P;};
  const wrecks=cars.filter(c=>c.wreck),scenery=wrecks.map(c=>sceneryFor(c,dt));
  for(let n=0;n<steps;n++){
    wrecks.forEach((c,i)=>{
      slide(c,h);
      if(scenery[i]){const A=trafficBody(c,volume(c));for(const r of scenery[i])collide(A,null,r);}
    });
    if(data)for(const c of cars){
      const bp=data.body.pos;
      if(Math.hypot(c.x-bp[0],c.z-bp[2])>c.half+30+travel)continue;
      let Q=player();if(!Q)break;
      const T=trafficBody(c,Q.mass*Math.max(.4,Math.min(2.5,volume(c)/Q.volume)));
      if(sub>1&&n===0){   // trop rapide pour une seule mesure : on cherche le premier contact sur le trajet de l'image
        Q.parts();
        for(let k=1;k<sub;k++){
          const t=k/sub,sx=dx*(1-t),sz=dz*(1-t);shiftQ(Q,sx,sz);
          const hit=contact(Q,T);
          if(hit){bp[0]+=sx;bp[2]+=sz;break;}   // le véhicule est ramené au point d'impact avant la réponse
          shiftQ(Q,-sx,-sz);
        }
      }
      collide(Q,T);
    }
  }
  for(let i=0;i<cars.length;i++)for(let j=i+1;j<cars.length;j++){
    const a=cars[i],b=cars[j];
    if(Math.hypot(a.x-b.x,a.z-b.z)<a.half+b.half+a.width)collide(trafficBody(a,volume(a)),trafficBody(b,volume(b)));
  }
  hitBuilt(now);
  lastP=bpos?[bpos[0],bpos[2]]:null;
  for(const c of wrecks){
    const k=c.wreck;if(!k)continue;
    k.age+=dt;k.rest=Math.hypot(k.vx,k.vz)<.6&&Math.abs(k.w)<.2?k.rest+dt:0;
    if(k.rest>2.5)recover(c);
  }
}

// ---------- Boucle ----------
let last=performance.now();
function tick(now){
  requestAnimationFrame(tick);
  const dt=Math.min(.1,(now-last)/1000);last=now;
  if(window.__worldLoading||typeof pl==='undefined'||!window.BrickCities)return;
  clock+=dt;frameId++;
  // Le streaming ne doit JAMAIS suspendre la simulation : auparavant, voitures ET collisions
  // étaient gelées dès que la file de chunks dépassait 25 éléments. Seuls le chargement des
  // modèles et les apparitions sont différés ; conduite, feux et physique continuent chaque image.
  const streamingBusy=typeof chunkQueue!=='undefined'&&(chunkQueue.length>25||
    (typeof objectQueue!=='undefined'&&objectQueue.length>0)||
    (typeof decorQueue!=='undefined'&&decorQueue.length>0)||
    (typeof disposeQueue!=='undefined'&&disposeQueue.length>0));
  if(!streamingBusy&&!loading&&window.BrickBuilder)loadModels();
  const city=cityInfo(pl.x,pl.z);
  for(let i=cars.length-1;i>=0;i--){
    const c=cars[i];
    if(Math.hypot(c.x-pl.x,c.z-pl.z)>300||c.stuck>30||(c.wreck&&c.wreck.age>30&&Math.hypot(c.x-pl.x,c.z-pl.z)>60)||!city||c.city.gx!==city.gx||c.city.gz!==city.gz){retire(c);cars.splice(i,1);}
  }
  if(!city){clearLights();return;}
  if(!streamingBusy&&templates.length&&cars.length<N)spawn(city);
  cars.forEach(c=>{if(!streamingBusy&&!c.driver&&Math.hypot(c.x-pl.x,c.z-pl.z)<110)hire(c);drive(c,dt);});
  physics(dt,now);
  cars.forEach(c=>place(c,dt));
  updateLights(city);
}
// Les voitures du trafic sont signalées aux PNJ comme dangers (même interface que le véhicule du joueur).
const VS=window.VehicleSystem;
if(VS){
  const own={f:-1,list:[]},all={f:-1,list:[]},tmp=new THREE.Matrix4();
  hazards=()=>{if(own.f!==frameId){own.f=frameId;own.list=VS.getHazards();}return own.list;};
  const trafficHazard=c=>{
    let h=c._hz;
    if(!h)h=c._hz={center:new V(),radius:c.half,halfWidth:c.width/2,inv:new THREE.Matrix4(),
      box:new THREE.Box3(new V(-c.width/2,0,-c.half),new V(c.width/2,c.height,c.half)),
      toLocal:(x,y,z,out)=>out.set(x,y,z).applyMatrix4(h.inv),
      velocityAt:()=>c.wreck?[c.wreck.vx,0,c.wreck.vz]:[Math.sin(c.h)*c.v,0,Math.cos(c.h)*c.v]};
    const y=roadY(),co=Math.cos(c.h),si=Math.sin(c.h);
    h.center.set(c.x,y+2,c.z);h.speed=speedOf(c);
    h.inv.makeRotationY(-c.h);const e=h.inv.elements;e[12]=-(co*c.x-si*c.z);e[13]=-y;e[14]=-(si*c.x+co*c.z);
    return h;
  };
  window.VehicleSystem=Object.freeze(Object.assign({},VS,{getHazards:()=>{
    if(all.f!==frameId){all.f=frameId;all.list=hazards().concat(cars.filter(c=>speedOf(c)>1).map(trafficHazard));}
    return all.list;
  }}));
}
// ---------- Collisions brique par brique ----------
// Calculées une seule fois par modèle : la coque est découpée en cases de 1 × 1,2 × 1, puis les cases voisines sont fusionnées.
function voxelBoxes(root){
  const S=[1,1.2,1],K=(x,y,z)=>(x+256)*262144+(y+256)*512+(z+256),cells=new Set(),p=[new V(),new V(),new V()],copy=root.clone(true);
  copy.position.set(0,0,0);copy.rotation.set(0,0,0);copy.updateMatrixWorld(true);
  copy.traverse(o=>{
    const g=o.isMesh&&o.geometry,pos=g&&g.attributes.position;if(!pos)return;
    const idx=g.index,n=idx?idx.count:pos.count;
    for(let i=0;i<n;i+=3){
      p.forEach((v,k)=>v.fromBufferAttribute(pos,idx?idx.getX(i+k):i+k).applyMatrix4(o.matrixWorld));
      const r=['x','y','z'].map((a,k)=>{const l=Math.min(p[0][a],p[1][a],p[2][a]),h=Math.max(p[0][a],p[1][a],p[2][a]);return [Math.floor(l/S[k]+.05),Math.floor(Math.max(l,h-.05*S[k])/S[k])];});
      for(let x=r[0][0];x<=r[0][1];x++)for(let y=r[1][0];y<=r[1][1];y++)for(let z=r[2][0];z<=r[2][1];z++)cells.add(K(x,y,z));
    }
  });
  const boxes=[],has=(x,y,z)=>cells.has(K(x,y,z));
  for(const key of [...cells]){
    if(!cells.has(key))continue;
    const x=Math.floor(key/262144)-256,y=Math.floor(key/512)%512-256,z=key%512-256;let nx=1,nz=1;
    while(nx<2&&has(x+nx,y,z))nx++;   // fusion courte : reste précise quand la voiture tourne
    while(nz<2&&[...Array(nx).keys()].every(i=>has(x+i,y,z+nz)))nz++;
    for(let i=0;i<nx;i++)for(let k=0;k<nz;k++)cells.delete(K(x+i,y,z+k));
    boxes.push({x:(x+nx/2)*S[0],y:y*S[1],z:(z+nz/2)*S[2],w:nx*S[0],h:S[1],d:nz*S[2]});
  }
  // Les cases superposées sans trou deviennent une seule colonne.
  const col=new Map();
  for(const b of boxes){const k=b.x+'|'+b.z+'|'+b.w+'|'+b.d;(col.get(k)||col.set(k,[]).get(k)).push(b);}
  const merged=[];
  for(const list of col.values()){
    list.sort((p,q)=>p.y-q.y);let cur=null;
    for(const b of list){if(cur&&Math.abs(cur.y+cur.h-b.y)<1e-6)cur.h+=b.h;else merged.push(cur=Object.assign({},b));}
  }
  // Découpage grossier en cases de 4 x 4 : l'étendue réelle de chaque case, du bas au haut. Une vingtaine de boîtes par voiture.
  const g=new Map();
  for(const b of merged){
    const k=Math.floor(b.x/4)+','+Math.floor(b.z/4),x0=b.x-b.w/2,x1=b.x+b.w/2,z0=b.z-b.d/2,z1=b.z+b.d/2,e=g.get(k);
    if(!e)g.set(k,{x0,x1,z0,z1,y0:b.y,y1:b.y+b.h});
    else{e.x0=Math.min(e.x0,x0);e.x1=Math.max(e.x1,x1);e.z0=Math.min(e.z0,z0);e.z1=Math.max(e.z1,z1);e.y0=Math.min(e.y0,b.y);e.y1=Math.max(e.y1,b.y+b.h);}
  }
  return [...g.values()].map(e=>({x:(e.x0+e.x1)/2,z:(e.z0+e.z1)/2,w:e.x1-e.x0,d:e.z1-e.z0,y:e.y0,h:e.y1-e.y0}));
}
// Boîtes monde de chaque voiture : recalculées seulement quand elle a bougé (la grille est interrogée des centaines de fois par image).
function worldBoxes(c){
  if(c.wbx===c.x&&c.wbz===c.z&&c.wbh===c.h&&c.wb)return c.wb;
  const cs=Math.cos(c.h),sn=Math.sin(c.h),y=roadY();
  c.wb=c.boxes.map(b=>({x:c.x+b.x*cs+b.z*sn,y:y+b.y,z:c.z-b.x*sn+b.z*cs,w:b.w*Math.abs(cs)+b.d*Math.abs(sn),d:b.w*Math.abs(sn)+b.d*Math.abs(cs),h:b.h,dynamic:true}));
  c.wbx=c.x;c.wbz=c.z;c.wbh=c.h;return c.wb;
}
// Ajoute à la grille des briques les seules boîtes des voitures qui touchent la zone demandée.
(window.BrickDynamic=window.BrickDynamic||[]).push((x0,z0,x1,z1,out)=>{
  if(window.__vehicleStepping)return;   // le véhicule conduit les percute via physics()
  for(const c of cars){
    if(!c.boxes)continue;
    const reach=c.half+c.width/2;
    if(c.x+reach<x0||c.x-reach>x1||c.z+reach<z0||c.z-reach>z1)continue;
    for(const b of worldBoxes(c))if(b.x+b.w/2>x0&&b.x-b.w/2<x1&&b.z+b.d/2>z0&&b.z-b.d/2<z1)out.push(b);
  }
});
window.BrickTraffic={cars,diag};
console.info('[Trafic] chocs-5-live-hull chargé');
requestAnimationFrame(tick);
})();
