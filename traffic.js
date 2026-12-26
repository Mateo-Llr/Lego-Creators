// Trafic urbain : à charger APRÈS core.js et vehicle.js, AVANT la boucle du jeu (app.js).
(()=>{
'use strict';
const N=14,VMAX=26,VTURN=13,LANE=8.75,STOP=CITY_HW+5,ACC=11,DEC=16;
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
async function buildTemplate(data,reverse,onProgress){
  const specs=(data.specs||[]).filter(s=>s.kind==='part'&&s.matrix);
  await BrickBuilder.preloadParts(specs.map(s=>s.id));
  const items=[];
  for(let si=0;si<specs.length;si++){
    const s=specs[si],obj=await BrickBuilder.previewObject(s.id,s.color);
    new THREE.Matrix4().fromArray(s.matrix).decompose(obj.position,obj.quaternion,obj.scale);
    items.push(Object.assign({obj,pos:obj.position.clone(),m:s.matrix},await roleOf(s.id)));
    if(onProgress)onProgress(.9*(si+1)/specs.length);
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
    const pivot=await merge(g);pivot.name='wheel';pivot.rotation.order='XYZ';
    const steerPivot=new THREE.Group();steerPivot.name='wheel-steer';
    steerPivot.position.copy(center);steerPivot.position.y-=all.min.y;
    pivot.position.set(0,0,0);pivot.userData.radius=(w.box.max.y-w.box.min.y)/2;
    steerPivot.add(pivot);root.add(steerPivot);
  }
  // Place du conducteur : derrière le volant, posé sur la pièce qui se trouve dessous.
  const wheelItem=items.find(i=>i.steering&&!i.screen),sw=wheelItem?wheelItem.box.getCenter(new V()):new V(0,all.min.y+3,1);
  const hip=new V(sw.x,sw.y-.9,sw.z-1.6);
  const under=items.filter(i=>!i.wheel&&i.box.min.x<=hip.x&&i.box.max.x>=hip.x&&i.box.min.z<=hip.z&&i.box.max.z>=hip.z&&i.box.max.y<sw.y-.3).map(i=>i.box.max.y);
  if(under.length)hip.y=Math.max(...under)+.23;
  hip.y-=all.min.y;
  const size=all.getSize(new V());
  // Les mêmes pièces, exprimées dans le repère de la voiture : de quoi la transformer en construction ordinaire.
  const frame=new THREE.Matrix4().makeTranslation(0,-all.min.y,0)
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(yaw))
    .multiply(new THREE.Matrix4().makeTranslation(-c.x,-c.y,-c.z))
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(level));
  const parts=specs.map(s=>({id:s.id,color:s.color,local:frame.clone().multiply(new THREE.Matrix4().fromArray(s.matrix))}));
  return {parts,root,hip,half:size.z/2,width:size.x,height:size.y,hit:await hitBoxes(parts)};
}
// Forme de choc : les boîtes de collision de chaque pièce (les mêmes que pour les pièces physiques), regroupées exactement
// comme celles du véhicule conduit (columnsOf). En cas d'échec, null : on garde les cases de voxelBoxes.
async function hitBoxes(parts){
  try{
    const solids=await Promise.all(parts.map(async p=>({userData:{partBoxes:(await BrickBuilder.getPartInfo(p.id)).boxes},matrixWorld:p.local,updateMatrixWorld(){}})));
    const out=columnsOf(new THREE.Group(),solids).map(k=>({x:k.cx,z:k.cz,w:k.hx*2,d:k.hz*2,y:k.y0,h:k.y1-k.y0}));
    return out.length?out:null;
  }catch(e){console.warn('[Trafic] forme de choc approchée :',e.message||e);return null;}
}
let loading=false;
async function loadModels(){
  loading=true;
  const list=[...new Map((await listCars()).map(e=>[e.file||e,e])).values()].sort(()=>Math.random()-.5);
  if(!list.length)console.warn('[Trafic] aucune voiture trouvée : ajoutez '+DIR+'index.json');
  // Téléchargements en parallèle, puis assemblage un par un.
  const files=list.map(entry=>{const file=entry.file||entry,data=fetch(DIR+encodeURIComponent(file)).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.json();});data.catch(()=>{});return{entry,file,data};});
  const progress=window.__trafficProgress={done:0,total:files.length};
  for(const {entry,file,data} of files){
    try{
      const t=await buildTemplate(await data,entry.reverse,p=>progress.sub=p);t.name=file;templates.push(t);
      console.info('[Trafic] '+file+' : longueur '+(t.half*2).toFixed(1)+(t.half>MAX_HALF?' (trop long pour un créneau)':''));
      await new Promise(resolve=>requestAnimationFrame(resolve));
    }catch(e){console.warn('[Trafic] '+file+' ignorée :',e.message||e);}
    progress.done++;progress.sub=0;
  }
}
// Conducteurs : de vraies figurines LEGO, fabriquées par le même générateur que les PNJ puis réutilisées.
const idle=[];
function sit(c,fig){
  const d=window.getCharacterDimensions?getCharacterDimensions():null,hipH=Number.isFinite(fig.hipHeight)?fig.hipHeight:(d&&d.hip!==undefined?d.hip:1.45);
  if(fig.baseY===undefined)fig.baseY=fig.root.position.y;   // hauteur des pieds quand il est debout
  // Réutilise la convention d'assise du joueur (pivot des hanches + hauteur issue de characterDimensions).
  if(window.VehicleSystem&&VehicleSystem.seatFigure)VehicleSystem.seatFigure(c.mesh,fig,c.hip);
  else{fig.root.position.copy(c.hip);fig.root.position.y-=hipH;fig.root.rotation.set(0,0,0);}
  // Les bras sont orientés dans le repère local de la voiture, et suivent donc exactement son mouvement.
  (fig.arms||[]).forEach(a=>a&&a.rotation.set(-1.28,0,0));
  // Le conducteur est une figurine complète (souvent >200 maillages), mais il est statique dans une voiture IA.
  // Il n'a pas besoin de projeter 200 ombres individuelles : la carrosserie conserve son ombre.
  fig.root.name='TrafficDriver';fig.root.userData.isTrafficDriver=true;
  fig.root.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;}});
  c.mesh.add(fig.root);c.driver=fig;c.sh=null;   // les ombres de la carrosserie sont réglées à la prochaine pose
}
function hire(c){
  if(c.hiring||c.noDriver||c.owner||c.park&&c.park.phase==='parked')return;
  if(idle.length)return sit(c,idle.pop());
  if(typeof window.createNpcFigure!=='function')return;
  c.hiring=true;
  createNpcFigure(window.getRandomNpcAppearance?getRandomNpcAppearance():{}).then(fig=>{
    if(cars.includes(c))sit(c,fig);else idle.push(fig);
  }).catch(e=>{c.noDriver=true;console.warn('[Trafic] conducteur impossible à charger :',e);}).finally(()=>{c.hiring=false;});
}
function retire(c){freeSpot(c);if(c.driver){c.mesh.remove(c.driver.root);idle.push(c.driver);c.driver=null;}scene.remove(c.mesh);}
const MAX_HALF=9.5;   // au-delà (bus, camions), le véhicule ne tient pas dans une place
function pickTemplate(parking){
  const total=window.__trafficProgress?window.__trafficProgress.total:templates.length,cap=Math.max(2,Math.ceil(26/Math.max(1,total)));
  let best=null,score=cap;
  for(const t of templates){
    if(parking&&t.half>MAX_HALF)continue;
    const n=cars.filter(c=>c.model===t.name).length;
    if(n<cap&&n+Math.random()*.9<score){score=n+Math.random()*.9;best=t;}
  }
  return best;
}
function dress(c,parking){

  const t=pickTemplate(parking);if(!t)return false;
  c.model=t.name;
  c.mesh=t.root.clone(true);c.mesh.name='BrickTrafficVehicle';c.mesh.userData.isTrafficVehicle=true;c.boxes=t.boxes||(t.boxes=voxelBoxes(t.root));c.wheels=[];c.mesh.traverse(o=>{if(o.name==='wheel'){o.userData.steerPivot=o.parent;c.wheels.push(o);}});
  c.parts=t.parts;c.hit=t.hit||c.boxes;c.hip=t.hip;c.pcache=c._b=null;
  // Rectangle de présélection : il doit contenir toutes les boîtes, même si le modèle n'est pas centré sur ses roues.
  c.hitHw=Math.max(...c.hit.map(q=>Math.abs(q.x)+q.w/2));c.hitHl=Math.max(...c.hit.map(q=>Math.abs(q.z)+q.d/2));
  const axles=c.wheels.map(w=>w.userData.steerPivot.position.z);c.axF=Math.max(1,...axles);c.axR=Math.min(-1,...axles);
  c.front=Math.max(t.half,...c.hit.map(q=>q.z+q.d/2));
  c.half=t.half;c.width=t.width;c.height=t.height;scene.add(c.mesh);place(c,0);return true;
}

// ---------- Voler une voiture ----------
// La voiture reste dans le trafic, avec son PNJ au volant, tant que le joueur n'appuie pas sur E. Ses pièces sont alors posées
// comme une construction, le conducteur redevient un piéton, et la conduite ordinaire (vehicle.js) prend le relais.
const TAKE_DIST=3;
let converting=false;
function nearCar(){
  const BB=window.BrickBuilder;
  if(converting||!BB||!BB.addRemoteBatch)return null;
  let best=null,bd=TAKE_DIST;
  for(const c of cars){
    if(!c.parts||Math.abs(pl.y-roadY())>c.height+2)continue;
    const dx=pl.x-c.x,dz=pl.z-c.z,cs=Math.cos(c.h),sn=Math.sin(c.h);
    const d=Math.hypot(Math.max(0,Math.abs(dx*cs-dz*sn)-c.width/2),Math.max(0,Math.abs(dx*sn+dz*cs)-c.half));
    if(d<bd){bd=d;best=c;}
  }
  return best;
}
function eject(c){
  const fig=c.driver;if(!fig)return;
  // Il descend du côté opposé au joueur.
  const cs=Math.cos(c.h),sn=Math.sin(c.h),side=(pl.x-c.x)*cs-(pl.z-c.z)*sn>0?-1:1,off=side*(c.width/2+1.2);
  unseat(c,c.x+cs*off,c.z-sn*off);
}
function unseat(c,x,z){
  const fig=c.driver;
  c.driver=null;c.mesh.remove(fig.root);
  if(fig.uAL)fig.uAL.value=0;
  if(fig.uAR)fig.uAR.value=0;
  (fig.arms||[]).forEach(a=>a&&a.rotation.set(0,0,0));
  fig.root.position.set(0,fig.baseY||0,0);fig.root.rotation.set(0,0,0);
  fig.root.visible=true;fig.root.userData.isTrafficDriver=false;
  fig.root.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
  const n=window.NPCs&&NPCs.adopt&&NPCs.adopt(fig,{x,y:roadY(),z});
  if(!n)idle.push(fig);
  return n;
}
async function steal(c){
  converting=true;
  const BB=window.BrickBuilder;
  const world=new THREE.Matrix4().makeRotationY(c.h).setPosition(c.x,roadY(),c.z);
  const specs=c.parts.map(p=>({kind:'part',id:p.id,color:p.color,matrix:world.clone().multiply(p.local).toArray()}));
  cars.splice(cars.indexOf(c),1);scene.remove(c.mesh);freeSpot(c);
  let placed=0;
  BB.holdSettle(true);   // rien ne tombe pendant la pose
  try{placed=(await BB.addRemoteBatch(specs,{allowDuplicate:true})).filter(Boolean).length;BB.flushSettle();}
  catch(e){console.warn('[Trafic] vol impossible :',e);}
  finally{BB.holdSettle(false);converting=false;}
  if(!placed){scene.add(c.mesh);cars.push(c);return false;}
  eject(c);return true;
}

// ---------- Réseau routier (grille des villes de core.js) ----------
const roadY=()=>CITY_LEVEL*P;
const right=d=>[-d[1],d[0]];
const at=(city,n,d,along,side)=>{const r=right(d);return [city.cx+n[0]*CITY_PITCH+d[0]*along+r[0]*side,city.cz+n[1]*CITY_PITCH+d[1]*along+r[1]*side];};
function edgeOk(city,n,d){ return false;   // circulation en ville suspendue : elle suit encore l’ancien quadrillage ;
  for(let t=0;t<=CITY_PITCH;t+=19){const p=smoothWarp(city,at(city,n,d,t,LANE));if(!BrickCities.isRoad(p[0],p[1]))return false;}
  return true;
}
function chooseDir(city,n,d){
  const opts=[[d,6],[right(d),2],[[d[1],-d[0]],2]].filter(o=>edgeOk(city,n,o[0]));
  if(!opts.length)return [-d[0],-d[1]];
  let r=Math.random()*opts.reduce((a,o)=>a+o[1],0);
  return (opts.find(o=>(r-=o[1])<0)||opts[0])[0];
}
// Une voiture suit : la ligne droite de son tronçon, puis une courbe dans le carrefour.
// Courbure des rues SANS arrondi : cityOff (core.js) renvoie des entiers pour caler les tuiles, ce qui donnait aux
// trajectoires des marches d'escalier d'un tenon et faisait zigzaguer les voitures, surtout en virage.
// L'ordre compte : c'est l'inverse exact de cityUnwarp, qui sert à peindre la chaussée (d'abord z, puis x décalé selon ce z).
// MID : la double ligne jaune couvre les cases [-1,0] et [1,2], l'axe réel de la chaussée est donc à +0,25 (moyenne avec les bords).
const MID=.25;
const smoothWarp=(city,[x,z])=>{const u=x-city.cx+MID,v=z-city.cz+MID,s=cityShift(u,v);return [city.cx+u+s[0],city.cz+v+s[1]];};
const STRAIGHT=48,CURVE=48;
// En ville : la voiture suit le graphe du plan, d'un carrefour au suivant, sur la voie de droite.
function chainFrom(a,b){const out=[a,b];while(b.next.size===2&&out.length<200){const m=[...b.next].find(n=>n!==a);a=b;b=m;out.push(b);}return out;}
function laneOf(city,chain){
  const pts=[];
  for(let i=1;i<chain.length;i++){
    const a=chain[i-1],b=chain[i],l=Math.hypot(b.x-a.x,b.y-a.y),dx=(b.x-a.x)/l,dz=(b.y-a.y)/l,m=Math.max(1,Math.ceil(l/4));
    for(let k=0;k<=m;k++)pts.push([city.cx+a.x+(b.x-a.x)*k/m-dz*LANE,city.cz+a.y+(b.y-a.y)*k/m+dx*LANE]);
  }
  const cut=Math.min(STOP,pts.length*1.2)/4|0;
  return pts.length>2*cut+2?pts.slice(cut,pts.length-cut):pts;
}
const snap=(x,z)=>Math.abs(x)>Math.abs(z)?[Math.sign(x),0]:[0,Math.sign(z)||1];
function plan(c){
  const chain=c.chain,end=chain[chain.length-1],prev=chain[chain.length-2];
  const opts=[...end.next].filter(n=>n!==prev),nxt=opts.length?opts[Math.random()*opts.length|0]:prev;
  const next=chainFrom(end,nxt),pts=laneOf(c.city,chain).slice(),to=[end.x,end.y];
  const len=[0],push=p=>{const q=pts[len.length-1];len.push(len[len.length-1]+Math.hypot(p[0]-q[0],p[1]-q[1]));};
  for(let i=1;i<pts.length;i++)len.push(len[i-1]+Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]));
  const stopAt=len[len.length-1],a=pts[pts.length-1],b=laneOf(c.city,next)[0],k=[c.city.cx+end.x,c.city.cz+end.y];
  for(let i=1;i<=16;i++){const s=i/16,q=[0,1].map(j=>(1-s)*(1-s)*a[j]+2*s*(1-s)*k[j]+s*s*b[j]);push(q);pts.push(q);}
  const ix=end.x-prev.x,iz=end.y-prev.y,ox=nxt.x-end.x,oz=nxt.y-end.y,cos=(ix*ox+iz*oz)/(Math.hypot(ix,iz)*Math.hypot(ox,oz)),turn=cos<.8;
  c.dir=snap(ix,iz);c.nextChain=next;
  const junction=end.next.size>2?end:null,d0=Math.sqrt(Math.max(0,(a[0]-k[0])**2+(a[1]-k[1])**2-LANE*LANE));
  c.path={pts,len,stopAt,junction,arm:junction?[...end.next].indexOf(prev):0,line:junction?stopAt+d0-(end.ch+12):0,to,d2:snap(ox,oz),uturn:nxt===prev,turn,left:turn&&ix*oz-iz*ox<0};
}
function startCity(city){
  const list=cityGraph(city).filter(n=>{const d=Math.hypot(city.cx+n.x-pl.x,city.cz+n.y-pl.z);return d>60&&d<220&&n.next.size;});
  const a=list[Math.random()*list.length|0];if(!a)return null;
  return chainFrom(a,[...a.next][Math.random()*a.next.size|0]);
}
function sample(path,s){   // hors du tracé : prolonge le premier ou le dernier segment
  const {pts,len}=path;let i=1,hi=len.length-1;
  while(i<hi){const m=(i+hi)>>1;if(len[m]<s)i=m+1;else hi=m;}
  const t=(s-len[i-1])/(len[i]-len[i-1]||1),a=pts[i-1],b=pts[i];
  return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
}
// Position et cap à l'abscisse s, comme une vraie voiture : l'essieu arrière et l'essieu avant sont tous deux pris sur le
// tracé (axR < 0 < axF, mesurés sur les roues du modèle). Juste après un carrefour, l'arrière est encore sur l'ancien tracé.
function railPose(c,s){
  const on=q=>q<0&&c.prev?sample(c.prev,c.prev.len[c.prev.len.length-1]+q):sample(c.path,q);
  const back=on(s+c.axR),front=on(s+c.axF),h=Math.atan2(front[0]-back[0],front[1]-back[1]);
  return {x:back[0]-Math.sin(h)*c.axR,z:back[1]-Math.cos(h)*c.axR,h};
}

// ---------- Stationnement en créneau ----------
// Phases : approach (dépasse la place) → reverse (créneau) → parked (conducteur parti) → wait (remonté) → leave (déboîte).
const rnd=(a,b)=>a+Math.random()*(b-a);
// Les places sont tirées du tracé RÉEL des rues sinueuses (même décalage que le bitume peint dans core.js), pas de BrickParking.
const taken=new Map(),SLOTS=[62,82,102,122],SIDE=21;   // distances depuis le carrefour, écart à l'axe de la rue
function slot(city,n,d,along){
  if(streetCH(city,d[0]?1:0,d[0]?n[1]:n[0])!==CITY_CH||Math.hypot((d[0]?n[1]:n[0])*CITY_PITCH,(Math.floor(((d[0]?n[0]:n[1])*CITY_PITCH+(d[0]||d[1])*along)/CITY_PITCH)+.5)*CITY_PITCH)>city.radius*CITY_MID)return null;   // rue étroite : pas de places
  const [X,Z]=at(city,n,d,along,SIDE),u=X-city.cx,v=Z-city.cz,s=cityShift(u,v),x=city.cx+u+s[0],z=city.cz+v+s[1];
  const key=Math.round(x)+','+Math.round(z);
  return taken.has(key)||!BrickCities.isRoad(x,z)?null:{key,x,z};
}
// Prépare le créneau entre la voie (point A, devant la place) et la place ; faux si la géométrie ne convient pas.
function aim(c,spot,sA){
  if(sA>c.path.stopAt)return null;
  const [ax,az]=sample(c.path,sA),a=sample(c.path,sA-3),b=sample(c.path,sA+3),h=Math.atan2(b[0]-a[0],b[1]-a[1]),
    fx=Math.sin(h),fz=Math.cos(h),dx=spot.x-ax,dz=spot.z-az,lat=-dx*fz+dz*fx,run=-(dx*fx+dz*fz);
  if(lat<8||lat>22||run<c.half+4)return null;   // trop près : elle boucherait la voie
  const p={spot,sA,ax,az,h,fx,fz,lat,run,t:0,wait:.8};
  return clearPark(c,p)?p:null;
}
// Refuse la place si la voiture devait traverser une voisine garée (ou en train de se garer) pendant le créneau.
function clearPark(c,p){
  const rect=(x,z,h,o)=>({x,z,fx:Math.sin(h),fz:Math.cos(h),hl:o.half,hw:o.width/2,y0:0,y1:1});
  const near=cars.filter(o=>o!==c&&o.park&&Math.hypot(o.park.spot.x-p.spot.x,o.park.spot.z-p.spot.z)<50).map(o=>rect(o.park.spot.x,o.park.spot.z,o.park.h,o));
  if(!near.length)return true;
  for(let i=0;i<=24;i++){const q=curve(c,p,i/24),me=rect(q.x,q.z,q.h,c);if(near.some(o=>overlap(me,o,false)))return false;}
  return true;
}
function freeSpot(c){if(c.park){taken.delete(c.park.spot.key);c.park=null;}}
function findSpot(c){
  if(c.half>MAX_HALF)return;
  for(const along of SLOTS){
    const ahead=along-STOP-c.s;
    if(ahead<2||ahead>50)continue;
    const spot=slot(c.city,c.node,c.dir,along);
    if(!spot||cars.some(o=>o!==c&&Math.hypot(o.x-spot.x,o.z-spot.z)<c.half+o.half))continue;
    const p=aim(c,spot,along-STOP+parkRun(c));
    if(!p||!zoneFree(c,p))continue;   // manœuvre voisine, ou voiture derrière trop proche
    p.phase='approach';c.park=p;taken.set(spot.key,c);return;
  }
}
// ---------- Voitures déjà garées, propriétaires en balade ----------
const PARKED=12;
let parkedCd=0,filled=false,ownerBusy=false;
function spawnParked(city){
  const d=[[1,0],[-1,0],[0,1],[0,-1]][Math.random()*4|0],n=[Math.round((pl.x-city.cx)/CITY_PITCH)+(Math.random()*3|0)-1,Math.round((pl.z-city.cz)/CITY_PITCH)+(Math.random()*3|0)-1];
  if(!edgeOk(city,n,d))return;
  const along=SLOTS[Math.random()*4|0],spot=slot(city,n,d,along);
  if(!spot)return;
  const far=Math.hypot(spot.x-pl.x,spot.z-pl.z);
  if(far<(filled?90:14)||far>200||cars.some(o=>Math.hypot(o.x-spot.x,o.z-spot.z)<14))return;   // après le démarrage : jamais sous les yeux
  const c={city,node:n,dir:d,v:0,spin:0,h:0,stuck:0,ox:0,oz:0,oh:0,wreck:null,vmax:VMAX*(.8+Math.random()*.3),s:0};
  plan(c);if(!dress(c,true))return;
  const p=aim(c,spot,along-STOP+parkRun(c));
  if(!p){scene.remove(c.mesh);return;}
  p.phase='parked';p.t=1;c.park=p;c.s=p.sA;c.x=spot.x;c.z=spot.z;c.h=p.h;c.awaiting=true;
  taken.set(spot.key,c);cars.push(c);pose(c,0,0);
}
function fillParked(city,dt){
  if((parkedCd-=dt)<=0){
    parkedCd=filled?3:0;
    for(let i=0;i<(filled?1:4)&&cars.filter(c=>c.park).length<PARKED;i++)spawnParked(city);
    if(cars.filter(c=>c.park).length>=PARKED)filled=true;
  }
  // un propriétaire à la fois : fabriquer une figurine coûte cher
  const c=!ownerBusy&&window.NPCs&&NPCs.enabled&&typeof window.createNpcFigure==='function'&&cars.find(o=>o.awaiting&&o.park);
  if(!c)return;
  c.awaiting=false;ownerBusy=true;
  createNpcFigure(window.getRandomNpcAppearance?getRandomNpcAppearance():{}).then(fig=>{
    if(!cars.includes(c)||!c.park||c.driver){idle.push(fig);return;}
    const door=doorOf(c),k=rnd(-12,12),n=NPCs.adopt(fig,{x:door.x+Math.sin(c.h)*k,y:roadY()+P,z:door.z+Math.cos(c.h)*k});
    if(n)own(c,n,door,rnd(10,110));else idle.push(fig);
  }).catch(e=>console.warn('[Trafic] propriétaire impossible à charger :',e)).finally(()=>{ownerBusy=false;});
}

// Créneau : l'essieu ARRIÈRE décrit deux arcs de cercle opposés (braquage à fond d'un côté, puis contre-braquage) et la
// voiture reste toujours tangente à ce tracé, comme une vraie. t = 0 sur la voie (devant la place), t = 1 garée.
const parkRun=c=>Math.max(22,c.half*2+12);   // recul nécessaire : assez long pour ne pas entrer trop en travers
function curve(c,p,t){
  const lat=Math.abs(p.lat)<.01?.01:p.lat,a=2*Math.atan2(lat,p.run),R=p.run/(2*Math.sin(a)),D=2*R*a,d=D*t,first=t<.5;
  const phi=(first?d:D-d)/R;   // angle de la voiture par rapport à la rue
  const back=first?R*Math.sin(phi):p.run-R*Math.sin(phi),side=first?R*(1-Math.cos(phi)):lat-R*(1-Math.cos(phi));
  const h=p.h+phi,rx=p.ax+p.fx*(c.axR-back)-p.fz*side,rz=p.az+p.fz*(c.axR-back)+p.fx*side;
  return {x:rx-Math.sin(h)*c.axR,z:rz-Math.cos(h)*c.axR,h,D,steer:(first?-1:1)*Math.atan((c.axF-c.axR)/R)};
}
function manoeuvre(c,dt){   // renvoie true quand la conduite normale ne doit pas s'appliquer
  let p=c.park;
  if(c.wreck){if(p&&!c.owner)freeSpot(c);return false;}
  if(!p){
    if(c.driver&&!c.owner&&(c.parkIn=(c.parkIn===undefined?rnd(0,5):c.parkIn)-dt)<=0){c.parkIn=.3;findSpot(c);}
    return false;
  }
  c.stuck=0;
  if(p.phase==='approach'){
    const left=p.sA-c.s,ob=obstacle(c);
    const want=Math.min(9,Math.sqrt(12*Math.max(0,left))+.4);
    c.v=ob&&ob.gap<3?0:c.v>want?Math.max(want,c.v-DEC*dt):Math.min(want,c.v+ACC*dt);
    c.s=Math.min(p.sA,c.s+c.v*dt);
    if(c.s>=p.sA){
      c.v=0;
      if(!zoneFree(c,p)){if((p.hold=(p.hold||0)+dt)>PATIENCE){freeSpot(c);c.parkIn=rnd(20,40);}return true;}   // trop long : elle repart chercher ailleurs
      p.hold=0;p.phase='reverse';p.ax=c.x;p.az=c.z;p.h=c.h;p.fx=Math.sin(c.h);p.fz=Math.cos(c.h);
      const dx=p.spot.x-c.x,dz=p.spot.z-c.z;p.lat=-dx*p.fz+dz*p.fx;p.run=-(dx*p.fx+dz*p.fz);p.wait=.9;p.t=p.v=0;
    }
    return true;
  }
  if(p.phase==='parked')return true;
  if(p.phase==='wait'){   // ne déboîte que si la voie est libre
    if((p.wait-=dt)<=0&&zoneFree(c,p)){p.phase='leave';p.wait=.9;p.v=p.hold=0;}
    return true;
  }
  const back=p.phase==='reverse',here=curve(c,p,p.t);
  // À l'arrêt, le conducteur tourne d'abord son volant.
  if((p.wait-=dt)>0){pose(c,dt,0,here.steer);return true;}
  // Allure de manœuvre : départ en douceur, ralentit pour contre-braquer au milieu, puis pour s'arrêter.
  const done=(back?p.t:1-p.t)*here.D,left=here.D-done;
  p.v=Math.min(p.v+4*dt,4.5,1.6+Math.abs(done-here.D/2)*.6,Math.sqrt(8*left)+.3);
  const t=Math.max(0,Math.min(1,p.t+(back?1:-1)*p.v*dt/here.D)),next=curve(c,p,t),{x,z}=next;
  // Dernière sécurité : une voiture (ou le véhicule du joueur) sur le chemin, on attend.
  const inWay=(ox,oz,r)=>Math.hypot(ox-x,oz-z)<Math.min(c.half+r,Math.hypot(ox-c.x,oz-c.z));
  if(cars.some(o=>o!==c&&!still(o)&&inWay(o.x,o.z,o.half))||hazards().some(o=>inWay(o.center.x,o.center.z,o.halfWidth))){p.v=0;p.hold=(p.hold||0)+dt;pose(c,dt,0,here.steer);return true;}
  p.hold=0;p.t=t;c.x=x;c.z=z;c.h=next.h;c.spin+=(back?-p.v:p.v)*dt;pose(c,dt,0,next.steer);
  if(back&&t>=1)park(c);
  else if(!back&&t<=0){c.s=p.sA;c.v=p.v;c.ox=c.oz=c.oh=0;freeSpot(c);c.parkIn=rnd(40,90);}
  return true;
}
const doorOf=c=>{const off=c.width/2+1.2;return {x:c.x-Math.cos(c.h)*off,y:roadY(),z:c.z+Math.sin(c.h)*off};};   // côté trottoir
function own(c,n,door,stay){
  c.owner=n;
  Object.assign(n,{door,stay,onBack:fig=>{
    c.owner=null;
    if(!cars.includes(c)||!c.park||c.wreck){idle.push(fig);return;}
    sit(c,fig);c.park.phase='wait';c.park.wait=1.5;
  }});
}
function park(c){
  c.park.phase='parked';
  if(!c.driver)return;
  const door=doorOf(c),n=unseat(c,door.x,door.z);
  if(n)own(c,n,door,rnd(45,120));else freeSpot(c);
}

// ---------- Feux ----------
let clock=0;
const PHASE=9;
function light(n,arm){   // 0 = vert, 1 = orange, 2 = rouge ; chaque branche du carrefour à son tour
  const cycle=n.next.size*PHASE,now=((clock+Math.abs(Math.round(n.x*.37+n.y*.61)))%cycle+cycle)%cycle;
  if(Math.floor(now/PHASE)!==arm)return 2;
  const u=now%PHASE;return u<5.5?0:u<7?1:2;   // puis 2 s de rouge partout pour dégager
}
// world-assets.js dessine les lentilles éteintes (plastique foncé). La lentille allumée est la même pièce, en couleur vive,
// avec le même plastique éclairé que les briques et une lueur propre ; à peine agrandie pour recouvrir la version foncée.
const LAMP_GROW=1.04,LAMP_GLOW=.55;
const lampGroup=new THREE.Group(),lamps=new Map(),lampMats={};
const lampMaterial=color=>lampMats[color]||(lampMats[color]=new THREE.MeshStandardMaterial({color:lin(color),emissive:lin(color),emissiveIntensity:LAMP_GLOW,roughness:.54,envMapIntensity:LOOK.envMap}));
let scanT=0;
function scanLamps(city){
  if(!window.BrickSignalLenses)return;
  const keep=new Set();
  BrickSignalLenses.forEach((post,key)=>{
    if(post.seed!==seed||Math.hypot(post.x-pl.x,post.z-pl.z)>260)return;
    // Carrefour du poteau, une fois la courbure des rues retirée.
    // Branche du carrefour servie par ce poteau : la position attendue la plus proche (voir props.js).
    let node=null,arm=0,best=30;
    for(const n of cityGraph(city)){
      if(n.next.size<3||Math.hypot(city.cx+n.x-post.x,city.cz+n.y-post.z)>110)continue;
      [...n.next].forEach((m,i)=>{
        const l=Math.hypot(m.x-n.x,m.y-n.y),vx=(m.x-n.x)/l,vz=(m.y-n.y)/l;
        const d=Math.hypot(city.cx+n.x+vx*(n.ch+6)+vz*(n.ch+3)-post.x,city.cz+n.y+vz*(n.ch+6)-vx*(n.ch+3)-post.z);
        if(d<best){best=d;node=n;arm=i;}
      });
    }
    if(!node)return;
    keep.add(key);
    const old=lamps.get(key);
    if(old){if(old.userData.post===post)return;lampGroup.remove(old);}
    const pole=new THREE.Group();
    for(const l of post.lenses){
      if(!l.geo)continue;
      const mesh=new THREE.Mesh(l.geo,lampMaterial(l.color)),c=l.geo.boundingBox.getCenter(new THREE.Vector3());
      mesh.scale.setScalar(LAMP_GROW);
      mesh.position.set(l.x,l.y,l.z).addScaledVector(c,1-LAMP_GROW);   // agrandi autour de son centre
      mesh.visible=false;mesh.userData.kind=l.state;pole.add(mesh);
    }
    // f pair : le feu regarde au nord ou au sud (voitures sur l'axe z), sinon axe x.
    pole.userData={post,node,arm};lampGroup.add(pole);lamps.set(key,pole);
  });
  lamps.forEach((pole,key)=>{if(!keep.has(key)){lampGroup.remove(pole);lamps.delete(key);}});
  if(lamps.size)report('feux','feux équipés : '+lamps.size);
}
function clearLights(){lampGroup.clear();lamps.clear();scanT=0;}
function updateLights(city){
  if(!lampGroup.parent)scene.add(lampGroup);
  const now=performance.now();
  if(now>=scanT){scanT=now+1000;scanLamps(city);}
  lamps.forEach(pole=>{
    const u=pole.userData,on=light(u.node,u.arm);
    if(u.on===on)return;   // rien à changer tant que la couleur reste la même
    u.on=on;pole.children.forEach(l=>{l.visible=l.userData.kind===on;});
  });
}

// ---------- Conduite ----------
const cars=[];
let hazards=()=>[],frameId=0;
const speedOf=c=>c.wreck?Math.hypot(c.wreck.vx,c.wreck.vz):c.v;
// ---------- Priorités pendant les créneaux ----------
// Une voiture qui se gare ou déboîte réserve un tronçon de sa voie. Celles qui arrivent s'arrêtent avant ; elle-même ne commence
// que si ce tronçon est vide et si les suivantes ont la distance pour freiner. Ainsi personne ne se retrouve coincé contre personne.
const PATIENCE=12;   // secondes d'attente au-delà desquelles on renonce (place) ou on ne fait plus patienter les autres
const busy=o=>!!o.park&&!o.wreck&&(o.park.phase==='approach'||o.park.phase==='reverse'||o.park.phase==='leave');
const still=o=>!!o.park&&(o.park.phase==='parked'||o.park.phase==='wait');
const zone=(o,p)=>[p.sA-p.run-o.half-2,p.sA+o.half+1];
// Abscisse de q sur le tronçon de o (négative s'il arrive par le carrefour précédent), ou null s'il n'est pas concerné.
function along(q,o){
  if(q.city.gx!==o.city.gx||q.city.gz!==o.city.gz)return null;
  if(q.node[0]===o.node[0]&&q.node[1]===o.node[1]&&q.dir[0]===o.dir[0]&&q.dir[1]===o.dir[1])return q.s;
  const t=q.path;
  return t&&t.to[0]===o.node[0]&&t.to[1]===o.node[1]&&t.d2[0]===o.dir[0]&&t.d2[1]===o.dir[1]?q.s-t.len[t.len.length-1]:null;
}
function zoneFree(o,p){
  const [z0,z1]=zone(o,p);
  return !cars.some(q=>{
    if(q===o||q.wreck||still(q))return false;
    const u=along(q,o);if(u===null)return false;
    if(busy(q)){const [a,b]=zone(q,q.park);if(u===q.s&&a<z1&&b>z0)return true;}   // deux manœuvres ne se chevauchent pas
    return u-q.half<=z1&&u+q.half+q.v*q.v/(2*DEC)>z0+1.5;   // dedans, ou trop lancée pour s'arrêter avant
  });
}
const reservedAt=c=>cars.some(o=>{if(!busy(o))return false;const u=along(c,o);if(u===null)return false;const [a,b]=zone(o,o.park);return u+c.half>a&&u-c.half<b;});
// Distance jusqu'à la zone réservée la plus proche devant c.
function reserved(c){
  let gap=Infinity;
  for(const o of cars){
    if(o===c||!busy(o)||(o.park.hold||0)>PATIENCE)continue;
    const u=along(c,o);if(u===null)continue;
    const d=zone(o,o.park)[0]-(u+c.half);
    if(d>=-1.5&&d<60)gap=Math.min(gap,Math.max(.1,d+2));
  }
  return gap;
}
function obstacle(c){   // distance libre devant la voiture, et vitesse relative de l'obstacle
  const near=blocker(c),gap=reserved(c);
  c.queued=gap<(near?near.gap:Infinity);
  return c.queued?{gap,v:0}:near;
}
function blocker(c){
  const others=cars.filter(o=>o!==c&&Math.hypot(o.x-c.x,o.z-c.z)<70).map(o=>({x:o.x,z:o.z,v:(o.wreck?Math.hypot(o.wreck.vx,o.wreck.vz):o.v)*Math.max(0,Math.cos(o.h-c.h)),r:(c.width+o.width)/2-.6,len:c.half+o.half}));
  const driving=!!(window.VehicleSystem&&VehicleSystem.isDriving&&VehicleSystem.isDriving());
  if(!driving&&Math.abs(pl.y-roadY())<4)others.push({x:pl.x,z:pl.z,v:0,r:c.width/2+1,len:c.half+1});
  // Un véhicule du joueur en mouvement est un obstacle mobile, pas un mur immobile :
  // projeter sa vitesse sur l'axe de la voiture évite que le trafic freine inutilement derrière lui.
  hazards().forEach(h=>{
    let v=0;try{const q=h.velocityAt&&h.velocityAt(h.center.x,h.center.y,h.center.z);if(q)v=Math.max(0,q[0]*Math.sin(c.h)+q[2]*Math.cos(c.h));}catch(_){}
    others.push({x:h.center.x,z:h.center.z,v,r:c.width/2+h.halfWidth,len:c.half+h.radius});
  });
  const built=nearbyBuilt(c.x,c.z,40);
  if(!others.length&&!built.length)return null;
  const end=c.path.len[c.path.len.length-1];
  for(let d=2;d<=60;d+=2){
    if(c.s+d>end)break;
    const p=sample(c.path,c.s+d);
    for(const o of others)if(Math.hypot(o.x-p[0],o.z-p[1])<o.r)return {gap:Math.max(.1,d-o.len),v:o.v};
    for(const {box} of built)if(Math.hypot(Math.max(box.min.x-p[0],0,p[0]-box.max.x),Math.max(box.min.z-p[1],0,p[1]-box.max.z))<c.width/2)return {gap:Math.max(.1,d-c.half),v:0};
  }
  return null;
}
function mustStop(c){
  c.atLight=false;
  const n=c.path.junction;if(!n)return false;
  const dist=c.path.line-c.front-c.s;
  if(dist<-3||dist>70)return false;   // déjà engagée, ou encore loin
  const state=light(n,c.path.arm);
  if(state===2||(state===1&&dist>c.v*c.v/(2*DEC)))return c.atLight=true;
  // au vert : n'entre pas tant qu'une voiture venue d'une autre branche occupe le carrefour
  if(dist>Math.max(8,c.v*c.v/(2*DEC)+6))return false;
  const x=c.city.cx+n.x,z=c.city.cz+n.y;
  return cars.some(o=>o!==c&&!o.wreck&&!o.park&&Math.hypot(o.x-x,o.z-z)<n.ch+4&&!(o.path.junction===n&&o.path.arm===c.path.arm));
}
function drive(c,dt){
  if(manoeuvre(c,dt))return;
  if(c.wreck)return;   // percutée : la physique a la main
  let vmax=c.vmax;
  if(Math.hypot(c.ox,c.oz)>1.5||Math.abs(c.oh)>.2)vmax=Math.min(vmax,7);   // regagne sa voie au pas
  // ralentit progressivement avant un virage, puis réaccélère à la sortie
  if(c.path.turn){const vt=c.path.uturn?7:VTURN;vmax=Math.min(vmax,Math.sqrt(vt*vt+DEC*Math.max(0,c.path.stopAt-6-c.s)));}
  let brake=0;
  const see=(gap,v)=>{const want=2+c.v*.45+Math.max(0,c.v*(c.v-v)/(2*Math.sqrt(ACC*DEC)));brake=Math.max(brake,(want/Math.max(.2,gap))**2);};
  const ob=obstacle(c);if(ob)see(ob.gap,ob.v);
  if(mustStop(c))see(c.path.line-c.front-c.s+2,0);
  const a=Math.max(-3*DEC,ACC*(1-(c.v/vmax)**4-brake));
  c.v=Math.max(0,c.v+a*dt);c.s+=c.v*dt;
  const end=c.path.len[c.path.len.length-1];
  if(c.s>=end){c.s-=end;c.node=c.path.to;c.chain=c.nextChain;c.prev=c.path;plan(c);}
  // anti-blocage : immobile trop longtemps hors feu rouge → retirée, puis recréée ailleurs
  c.stuck=c.v<.3&&!c.queued&&!c.atLight?c.stuck+dt:0;   // patienter derrière un créneau n'est pas un blocage
}
function place(c,dt){
  if(c.wreck||c.park&&c.park.phase!=='approach'){if(c.wreck||c.park.phase==='parked'||c.park.phase==='wait')pose(c,dt,0);return;}
  const r=railPose(c,c.s);
  // Après un choc, l'écart à la voie ne se résorbe que lorsque la voiture roule.
  const keep=Math.exp(-c.v*dt*.15);c.ox*=keep;c.oz*=keep;c.oh*=keep;
  const h=r.h+c.oh,turn=dt?angle(h-c.h)/dt:0;
  c.x=r.x+c.ox;c.z=r.z+c.oz;c.h=h;
  c.spin+=c.v*dt;
  pose(c,dt,turn);
}
function pose(c,dt,turn,wheel){   // wheel : braquage imposé (manœuvres), sinon déduit du virage
  c.mesh.position.set(c.x,roadY(),c.z);c.mesh.rotation.y=c.h;
  // Les voitures lointaines ne sont plus dessinées, et seules les proches projettent une ombre : moins d'appels de dessin, moins de passes d'ombre.
  const dd=Math.hypot(c.x-pl.x,c.z-pl.z),sh=dd<70;
  // Hors de portée, la voiture sort de la scène : plus de matrices, d'ombres ni de dessin à calculer (la logique continue).
  if(dd>215){if(c.mesh.parent)scene.remove(c.mesh);return;}
  if(dd<200&&!c.mesh.parent)scene.add(c.mesh);
  if(c.driver){
    const dv=dd<60;if(c.driver.root.visible!==dv)c.driver.root.visible=dv;
    if(window.VehicleSystem&&VehicleSystem.seatFigure)VehicleSystem.seatFigure(c.mesh,c.driver,c.hip);
  }   // le conducteur reste aligné sur le même pivot d'assise que le joueur
  if(c.sh!==sh){c.sh=sh;c.mesh.traverse(o=>{if(o.isMesh)o.castShadow=sh;});}
  // pose() règle l'ombre de toute la voiture ; réaffirmer l'exception du conducteur après ce réglage.
  if(c.driver&&c.driver.root.visible)c.driver.root.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;}});
  c.wheels.forEach(w=>{w.rotation.x=c.spin/Math.max(.2,w.userData.radius);const steer=w.userData.steerPivot;if(steer){const st=steer.position.z>0?Math.max(-.6,Math.min(.6,wheel!==undefined?wheel:Math.atan((c.axF-c.axR)*turn/Math.max(2,c.v)))):0;steer.rotation.y+=(st-steer.rotation.y)*(dt?1-Math.exp(-(wheel!==undefined?5:10)*dt):1);}});
}
function spawn(city){
  const d=[[1,0],[-1,0],[0,1],[0,-1]][Math.random()*4|0];
  const n=[Math.round((pl.x-city.cx)/CITY_PITCH)+(Math.random()*5|0)-2,Math.round((pl.z-city.cz)/CITY_PITCH)+(Math.random()*5|0)-2];
  const chain=startCity(city);if(!chain)return;
  const c={city,node:n,dir:d,v:0,spin:0,h:0,stuck:0,ox:0,oz:0,oh:0,wreck:null,vmax:VMAX*(.8+Math.random()*.3)};
  c.chain=chain;c.node=[chain[0].x,chain[0].y];plan(c);c.s=Math.random()*c.path.stopAt*.8;
  const p=sample(c.path,c.s),far=Math.hypot(p[0]-pl.x,p[1]-pl.z);
  if(far<55||far>260||cars.some(o=>Math.hypot(o.x-p[0],o.z-p[1])<18))return;
  if(cityGraph(city).some(n=>n.next.size>2&&Math.hypot(city.cx+n.x-p[0],city.cz+n.y-p[1])<n.ch+18))return;
  if(!dress(c))return;
  if(reservedAt(c)){scene.remove(c.mesh);return;}   // jamais d'apparition au milieu d'une manœuvre
  cars.push(c);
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
      if(!c.hit)return [b];
      const pc=c.pcache;if(pc&&pc.x===c.x&&pc.z===c.z&&pc.h===c.h)return pc.list;
      const cs=Math.cos(c.h),sn=Math.sin(c.h),y=b.y0;
      const list=c.hit.map(q=>({x:c.x+q.x*cs+q.z*sn,z:c.z-q.x*sn+q.z*cs,fx:sn,fz:cs,hl:q.d/2,hw:q.w/2,y0:y+q.y,y1:y+q.y+q.h,r:Math.hypot(q.d,q.w)/2}));
      c.pcache={x:c.x,z:c.z,h:c.h,list};return list;
    },
    move(dx,dz){
      knock(c);const pc=c.pcache,fresh=pc&&pc.x===c.x&&pc.z===c.z&&pc.h===c.h;
      c.x+=dx;c.z+=dz;b.x=c.x;b.z=c.z;
      if(fresh){for(const p of pc.list){p.x+=dx;p.z+=dz;}pc.x=c.x;pc.z=c.z;}
    }};
  const y=roadY();
  b.im=1/mass;b.ii=12/(mass*(c.width*c.width+4*c.half*c.half));
  b.x=c.x;b.z=c.z;b.fx=Math.sin(c.h);b.fz=Math.cos(c.h);b.hl=c.hitHl||c.half;b.hw=c.hitHw||c.width/2;b.y0=y;b.y1=y+c.height;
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
function near(all,out,C){   // boîtes de `all` qui entrent dans le rectangle du corps C (liste réutilisée : pas d'allocation)
  out.length=0;
  for(const b of all)if(overlap(b,C,false))out.push(b);
  return out;
}
// Seules les boîtes font le contact : deux rectangles englobants qui se croisent ne suffisent pas.
function contact(A,O){
  if(!overlap(A,O,false))return null;
  const pa=near(A.parts?A.parts():[A],_pa,O),pb=near(O.parts?O.parts():[O],_pb,A);
  let W=0,nx=0,nz=0,px=0,pz=0,depth=0,dnx=0,dnz=0;
  for(const a of pa){
    const ar=a.r||Math.hypot(a.hl,a.hw);
    for(const b of pb){
      const rr=ar+(b.r||Math.hypot(b.hl,b.hw)),dx=a.x-b.x,dz=a.z-b.z;
      if(dx*dx+dz*dz>rr*rr)continue;
      const h=overlap(a,b,false);if(!h)continue;
      W+=h.depth;nx+=h.nx*h.depth;nz+=h.nz*h.depth;px+=h.px*h.depth;pz+=h.pz*h.depth;
      if(h.depth>depth){depth=h.depth;dnx=h.nx;dnz=h.nz;}
    }
  }
  if(!W)return null;
  const n=Math.hypot(nx,nz);   // normales opposées qui s'annulent : on garde celle du contact le plus profond
  return {nx:n<1e-3?dnx:nx/n,nz:n<1e-3?dnz:nz/n,depth,px:px/W,pz:pz/W};
}
// B = null côté « décor » : obstacle fixe.
function collide(A,B,fixed){
  const O=B||fixed,h=contact(A,O);if(!h)return;
  if(A.player)report('joueur','choc entre ta voiture et le trafic');
  else if(B)report('trafic','choc entre deux voitures du trafic');
  const {nx,nz,depth}=h,ax=h.px-A.x,az=h.pz-A.z,bx=h.px-O.x,bz=h.pz-O.z;
  const total=A.im+(B?B.im:0),move=depth/total;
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
const PIECE_CELL=32,pieceGrid=new Map(),pieceScratch=[];
let pieceQueryId=0;
function refreshPieces(BB,now){
  if(now-piecesAt<333)return;piecesAt=now;
  const y=roadY()+1.2,list=[];pieceGrid.clear();
  for(const o of BB.getPlacedObjects()){
    if(!o.parent||!o.parent.isScene||BB.isDynamic(o))continue;
    const box=builtBox(o);if(box.max.y>y)list.push({o,box});
  }
  pieceList=list;
  for(const item of list){
    const b=item.box;
    for(let x=Math.floor(b.min.x/PIECE_CELL);x<=Math.floor(b.max.x/PIECE_CELL);x++)
      for(let z=Math.floor(b.min.z/PIECE_CELL);z<=Math.floor(b.max.z/PIECE_CELL);z++){
        const key=x+','+z;let cell=pieceGrid.get(key);if(!cell)pieceGrid.set(key,cell=[]);cell.push(item);
      }
  }
}
function nearbyBuilt(x,z,r){
  pieceScratch.length=0;
  if(!pieceGrid.size)return pieceScratch;
  const id=++pieceQueryId,minX=Math.floor((x-r)/PIECE_CELL),maxX=Math.floor((x+r)/PIECE_CELL),minZ=Math.floor((z-r)/PIECE_CELL),maxZ=Math.floor((z+r)/PIECE_CELL);
  for(let ix=minX;ix<=maxX;ix++)for(let iz=minZ;iz<=maxZ;iz++){
    const cell=pieceGrid.get(ix+','+iz);if(!cell)continue;
    for(const item of cell){
      if(item.queryId===id)continue;item.queryId=id;
      const {o,box}=item;
      if(o.parent&&o.parent.isScene&&!BrickBuilder.isDynamic(o)&&box.min.x<x+r&&box.max.x>x-r&&box.min.z<z+r&&box.max.z>z-r)pieceScratch.push(item);
    }
  }
  return pieceScratch;
}
const rectOf=b=>({x:(b.min.x+b.max.x)/2,z:(b.min.z+b.max.z)/2,fx:0,fz:1,hl:(b.max.z-b.min.z)/2,hw:(b.max.x-b.min.x)/2,y0:b.min.y,y1:b.max.y});
function solidOf(o){   // rectangle englobant pour la présélection, boîtes réelles de la pièce pour le contact
  const rect=rectOf(builtBox(o)),boxes=o.userData.partBoxes;
  if(boxes&&boxes.length){let list;rect.parts=()=>list||(list=boxes.map(q=>rectOf(new THREE.Box3(new V(...q.min),new V(...q.max)).applyMatrix4(o.matrixWorld))));}
  return rect;
}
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
      const rect=solidOf(o),A=trafficBody(c,volume(c));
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
  if(c.owner)return;   // personne au volant
  freeSpot(c);
  if(c.rcd>performance.now())return;   // échec récent : on ne recommence pas à chaque image
  const {pts,len}=c.path;let best=1e9,s=0;
  for(let d=0;d<=len[len.length-1];d+=2){const p=sample(c.path,d),e=Math.hypot(p[0]-c.x,p[1]-c.z);if(e<best){best=e;s=d;}}
  const p=railPose(c,s),oh=angle(c.h-p.h);
  if(best>14||Math.abs(oh)>1.75){c.rcd=performance.now()+2000;return;}   // trop loin ou à contresens : elle reste sur place
  const was=c.s;c.s=s;const ob=obstacle(c);
  if(ob&&ob.gap<3){c.s=was;c.rcd=performance.now()+2000;return;}
  c.oh=oh;c.ox=c.x-p.x;c.oz=c.z-p.z;c.wreck=null;c.stuck=0;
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
  return {version:'chocs-11-voies',vehicleAJour:!!(window.VehicleBody||(VS&&VS.getBody)),vehicleBodyDirect:!!window.VehicleBody,partBuilderAJour:!!(BB&&BB.pushAssembly),enConduite:!!data,
    feux:lamps.size,voitures:cars.length,modeles:cars.reduce((m,c)=>(m[c.model]=(m[c.model]||0)+1,m),{}),enCreneau:cars.filter(c=>c.park&&c.park.phase==='reverse').length,garees:cars.filter(c=>c.park&&c.park.phase==='parked').length,distanceLaPlusProche:data?Math.round(Math.min(...cars.map(c=>Math.hypot(c.x-data.body.pos[0],c.z-data.body.pos[2])))):null,chocsVus:[...seen]};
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
    const a=cars[i],b=cars[j],A=a.park&&a.park.phase,B=b.park&&b.park.phase;
    if(A&&B&&A!=='approach'&&B!=='approach')continue;   // créneau entre voitures garées : trajectoire imposée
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
  if(!loading&&window.__builderReady)loadModels();   // en parallèle de la génération du monde
  if(window.__worldLoading||typeof pl==='undefined'||!window.BrickCities)return;
  clock+=dt;frameId++;
  // Le streaming ne doit JAMAIS suspendre la simulation : auparavant, voitures ET collisions
  // étaient gelées dès que la file de chunks dépassait 25 éléments. Seuls le chargement des
  // modèles et les apparitions sont différés ; conduite, feux et physique continuent chaque image.
  const streamingBusy=!!window.__bootLoading;   // le lointain qui se charge en fond ne retarde plus les voitures
  const city=cityInfo(pl.x,pl.z);
  for(let i=cars.length-1;i>=0;i--){
    const c=cars[i];
    if(Math.hypot(c.x-pl.x,c.z-pl.z)>300||c.stuck>90||(c.wreck&&c.wreck.age>30&&Math.hypot(c.x-pl.x,c.z-pl.z)>60)||!city||c.city.gx!==city.gx||c.city.gz!==city.gz){retire(c);cars.splice(i,1);}
  }
  if(!city){clearLights();filled=false;return;}
  if(!streamingBusy&&templates.length){
    fillParked(city,dt);
    if(cars.filter(c=>!c.park).length<N)spawn(city);
  }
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
  // E près d'une voiture du trafic : on la vole, puis on monte avec la conduite ordinaire.
  const enter=()=>{
    if(VS.isDriving())return true;
    const c=nearCar();if(!c)return VS.enter();
    steal(c).then(ok=>{if(ok)VS.enter();});return true;
  };
  window.VehicleSystem=Object.freeze(Object.assign({},VS,{enter,toggle:()=>VS.isDriving()?VS.toggle():enter(),
    canEnter:()=>!!nearCar()||VS.canEnter(),getHazards:()=>{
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
  const coarse=[...g.values()].map(e=>({x:(e.x0+e.x1)/2,z:(e.z0+e.z1)/2,w:e.x1-e.x0,d:e.z1-e.z0,y:e.y0,h:e.y1-e.y0}));
  coarse.fine=merged;return coarse;
}
// Boîtes monde de chaque voiture : recalculées seulement quand elle a bougé (la grille est interrogée des centaines de fois par image).
function worldBoxes(c){
  if(c.wbx===c.x&&c.wbz===c.z&&c.wbh===c.h&&c.wb)return c.wb;
  const cs=Math.cos(c.h),sn=Math.sin(c.h),y=roadY();
  c.wb=(c.boxes.fine||c.boxes).map(b=>({x:c.x+b.x*cs+b.z*sn,y:y+b.y,z:c.z-b.x*sn+b.z*cs,w:b.w*Math.abs(cs)+b.d*Math.abs(sn),d:b.w*Math.abs(sn)+b.d*Math.abs(cs),h:b.h,dynamic:true}));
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
console.info('[Trafic] voies-11 chargé');
requestAnimationFrame(tick);
})();
