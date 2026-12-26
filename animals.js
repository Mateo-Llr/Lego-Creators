// animals.js — petits troupeaux d'animaux LEGO dans les grands espaces vides, qui sautillent (pièces rigides, mouvement fluide).
// Dépend des globales du jeu : THREE, scene, pl, seed, HALF, cellL, ground, blocked.
(function(){
'use strict';
if(typeof THREE==='undefined'||typeof scene==='undefined'||typeof ground!=='function'||typeof blocked!=='function')return;

// Pour ajouter un animal : poser son .dat dans assets/animals/ et ajouter une ligne ici.
// color : couleur principale · turn : correction d'orientation (±Math.PI/2 ou Math.PI) si l'animal marche de travers.
// neck : seconde pièce articulée (tête/cou) ; sa position est lue dans la ligne « !HELP Head position » du corps.
// Toutes les couleurs viennent de palette.js. Codes LDraw → noms de la palette.
const LD={0:'Black',1:'Blue',2:'Green',4:'Red',5:'Dark Pink',6:'Reddish Brown',7:'Light Bluish Gray',13:'Bright Pink',14:'Yellow',15:'White',19:'Tan',25:'Orange',29:'Bright Pink',70:'Reddish Brown',71:'Light Bluish Gray',72:'Dark Bluish Gray',256:'Black',320:'Dark Red'};
const hex=n=>Palette.hex(n);
const SPECIES=[
  {id:'chicken',part:'95342p01',color:hex('White'),turn:0,hp:2,herd:[4,7],walk:1.6,flee:6,hop:.45,pace:11},
  {id:'pig',part:'87621p01',color:hex('Bright Pink'),turn:0,hp:3,herd:[3,5],walk:1.5,flee:6,hop:.35,pace:9},
  {id:'cow',part:'64779p01c01',neck:'64835p02c01',color:hex('White'),neckColor:hex('Black'),turn:0,hp:5,herd:[2,4],walk:1.2,flee:4.5,hop:.25,pace:6.5},
  {id:'horse',part:'4494c01',neck:'4492p02',tilt:Math.PI/18,colors:[hex('Black'),hex('White'),hex('Reddish Brown')],turn:0,hp:5,herd:[2,4],walk:1.8,flee:8,hop:.35,pace:8}
];
// Les 6 modèles d'animaux modifiés vivent dans assets/animals/ ; toutes leurs sous-pièces
// sont les fichiers LDraw officiels (parts/, parts/s/, p/) : les chercher en premier évite
// un 404 à chaque référence de sous-pièce avant le repli sur le dossier officiel.
const ANIMAL_PARTS=new Set(SPECIES.flatMap(s=>[s.part,s.neck].filter(Boolean).map(p=>p.toLowerCase()+'.dat')));
const MAX_HERDS=5,SPAWN_MIN=30,SPAWN_MAX=170,LEASH=230,SHOW=190,LDU=1/20;
const WALK=6.8,RUN=11,JUMP=10.5,GRAVITY=28;   // mêmes allures que le joueur
const rand=(a,b)=>a+Math.random()*(b-a);

// ---------- Chargement LDraw (pièce + sous-fichiers) ----------
// Évite les 404 de recherche : les primitives (stud, box, 4-4...) vivent dans p/,
// les sous-pièces s/ dans parts/s/, et les pièces numérotées dans parts/.
const files=new Map();
function readCandidates(name){
  const n=String(name).replace(/\\/g,'/').toLowerCase();
  if(n.startsWith('s/'))return ['assets/ldraw/official/parts/'+n,'assets/ldraw/unofficial/parts/'+n,'assets/animals/'+n];
  if(n.startsWith('48/'))return ['assets/ldraw/official/p/'+n,'assets/ldraw/unofficial/p/'+n];
  const primitive=!/^\d{3,}/.test(n)&&!/^u\d/i.test(n);
  if(primitive)return ['assets/ldraw/official/p/'+n,'assets/ldraw/unofficial/p/'+n,'assets/animals/'+n,'assets/ldraw/official/parts/'+n,'assets/ldraw/unofficial/parts/'+n];
  if(ANIMAL_PARTS.has(n))return ['assets/animals/'+n];
  return ['assets/ldraw/official/parts/'+n,'assets/ldraw/unofficial/parts/'+n,'assets/tiles/'+n];
}
function read(name){
  const key=String(name).replace(/\\/g,'/').toLowerCase();
  if(!files.has(key))files.set(key,(async()=>{
    for(const url of readCandidates(key)){try{const r=await fetch(url);if(r.ok)return await r.text();}catch(e){}}
    throw new Error('fichier LDraw introuvable : '+key);
  })());
  return files.get(key);
}
const nearestHex=v=>PAL[Palette.nearest(v)][3];
// Même plastique que le terrain (couleur convertie en linéaire : le noir reste noir, pas bleu-gris), visible des deux côtés.
const mats=new Map();
function material(color){
  if(!mats.has(color)){
    const base=richChunkMat(color),m=base.clone();
    m.onBeforeCompile=base.onBeforeCompile;m.customProgramCacheKey=base.customProgramCacheKey;m.side=THREE.DoubleSide;
    mats.set(color,m);
  }
  return mats.get(color);
}
// Respecte le sens des faces (BFC) pour un ombrage propre, et relève les tenons orientés vers le haut.
async function triangles(name,color,m,out,base,invert=false,studs=null){
  let cw=false,next=false;
  for(const line of (await read(name)).split(/\r?\n/)){
    const t=line.trim().split(/\s+/),type=t[0];
    if(type==='0'&&t[1]==='BFC'){if(t.includes('INVERTNEXT'))next=true;else if(t.includes('CW'))cw=true;else if(t.includes('CCW'))cw=false;continue;}
    if(type!=='1'&&type!=='3'&&type!=='4')continue;
    const c=+t[1]===16?color:(/^0x2/i.test(t[1])?nearestHex(parseInt(t[1].slice(3),16)):(LD[+t[1]]?hex(LD[+t[1]]):base));
    if(type==='1'){
      const [x,y,z,a,b,cc,d,e,f,g,h,i]=t.slice(2,14).map(Number);
      const world=m.clone().multiply(new THREE.Matrix4().set(a,b,cc,x,d,e,f,y,g,h,i,z,0,0,0,1));
      const file=t.slice(14).join(' ').toLowerCase().replace(/\\/g,'/');
      if(studs&&/^stud(2a?|10|15)?(-logo\d?)?\.dat$/.test(file)){
        const up=new THREE.Vector3(0,-1,0).transformDirection(world);
        if(up.y>.9)studs.push(new THREE.Vector3().setFromMatrixPosition(world));
      }
      await triangles(file,c,world,out,base,invert!==next,studs);next=false;
    }else{
      const v=[];for(let k=2;k+2<t.length;k+=3)v.push(new THREE.Vector3(+t[k],+t[k+1],+t[k+2]).applyMatrix4(m));
      const list=out.get(c)||out.set(c,[]).get(c),flip=(cw!==invert)!==(m.determinant()<0);
      for(const tri of type==='3'?[[0,1,2]]:[[0,1,2],[0,2,3]])for(const k of flip?[tri[0],tri[2],tri[1]]:tri)list.push(v[k].x,v[k].y,v[k].z);
    }
  }
}
// Ombrage lissé sur les courbes (angle < 40°), arêtes vives conservées.
function smoothNormals(pos){
  const faces=[],map=new Map(),keys=[],a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),n=new Float32Array(pos.length);
  for(let i=0;i<pos.length;i+=9){
    a.fromArray(pos,i);b.fromArray(pos,i+3);c.fromArray(pos,i+6);
    const area=c.sub(b).cross(a.sub(b)).clone(),f={area,dir:area.clone().normalize()};faces.push(f);
    for(let k=0;k<9;k+=3){const key=[0,1,2].map(j=>Math.round(pos[i+k+j]*400)).join();keys.push(key);(map.get(key)||map.set(key,[]).get(key)).push(f);}
  }
  keys.forEach((key,v)=>{
    const own=faces[Math.floor(v/3)],sum=new THREE.Vector3();
    for(const f of map.get(key))if(f.dir.dot(own.dir)>.766)sum.add(f.area);
    sum.normalize().toArray(n,v*3);
  });
  return n;
}
async function meshes(part,base,matrix,studs){
  const out=new Map(),group=new THREE.Group();
  await triangles(part+'.dat',base,matrix,out,base,false,studs);
  out.forEach((pos,color)=>{
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    g.setAttribute('normal',new THREE.BufferAttribute(smoothNormals(pos),3));
    const mesh=new THREE.Mesh(g,material(color));
    mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);
  });
  return group;
}
async function buildVariant(s,color){
  const flip=new THREE.Matrix4().makeRotationX(Math.PI).scale(new THREE.Vector3(LDU,LDU,LDU));
  const studs=[],model=await meshes(s.part,color,flip,studs);
  if(s.neck){
    const h=(await read(s.part+'.dat')).match(/Head (?:position|rotation point at):?\s*X=\s*(-?[\d.]+)[\s,]*Y=\s*(-?[\d.]+)[\s,]*Z=\s*(-?[\d.]+)/i);
    if(!h)throw new Error(s.part+' : position de la tête absente');
    const neck=await meshes(s.neck,s.neckColor??color,flip);
    const joint=new THREE.Group();joint.add(neck);joint.rotation.x=s.tilt||0;
    joint.position.set(+h[1],+h[2],+h[3]).applyMatrix4(flip);neck.name='neck';model.add(joint);   // pivot = point d'attache
  }
  const box=new THREE.Box3().setFromObject(model),c=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
  const origin=new THREE.Vector3(c.x,box.min.y,c.z);
  model.children.forEach(o=>o.position.sub(origin));
  if(studs.length>=2){   // deux tenons sur le dos : on peut y asseoir le personnage
    studs.sort((p,q)=>q.y-p.y);
    const seat=studs[0].clone().add(studs[1]).multiplyScalar(.5);
    s.seat=seat.sub(origin);
  }
  const root=new THREE.Group();root.add(model);
  s.radius=(size.x+size.z)/4;s.height=size.y;
  return root;
}

// Une variante par robe possible (cheval noir, blanc ou marron).
async function buildModel(s){
  const models=[];
  for(const color of s.colors||[s.color])models.push(await buildVariant(s,color));
  s.models=models;
}

// ---------- Terrain et hitbox ----------
const list=[],herds=[];
let lastSeed=null,cooldown=0,ready=false;
function floor(x,z){
  const L=cellL(Math.floor(x+HALF),Math.floor(z+HALF));if(L<1)return null;
  const y=L*P,g=ground(x,y,z);
  return blocked(x,g,z)?null:g;
}
const inCity=(x,z)=>!!(window.BrickCities&&BrickCities.inCity(x,z));
function openArea(x,z){   // vraie zone vide : hors ville, et dégagée à 7 tenons à la ronde
  const g=floor(x,z);if(g===null||inCity(x,z))return false;
  for(let i=0;i<8;i++){const a=i*Math.PI/4,h=floor(x+Math.cos(a)*7,z+Math.sin(a)*7);if(h===null||Math.abs(h-g)>2)return false;}
  return true;
}
const free=(a,x,z,r)=>!list.some(o=>o!==a&&Math.hypot(o.x-x,o.z-z)<r+o.s.radius);
function spawnHerd(){
  for(let i=0;i<12;i++){
    const t=rand(0,6.283),d=rand(SPAWN_MIN,SPAWN_MAX),x=pl.x+Math.cos(t)*d,z=pl.z+Math.sin(t)*d;
    if(herds.some(h=>Math.hypot(h.x-x,h.z-z)<45)||!openArea(x,z))continue;
    const kinds=SPECIES.filter(k=>k.models),s=kinds[Math.floor(Math.random()*kinds.length)],herd={x,z,s};
    const n=Math.floor(rand(s.herd[0],s.herd[1]+1));
    for(let k=0;k<n*4&&list.filter(a=>a.herd===herd).length<n;k++){
      const w=Math.max(4,s.radius*4),ax=x+rand(-w,w),az=z+rand(-w,w),g=floor(ax,az);
      if(g===null||!free(null,ax,az,s.radius))continue;
      const root=s.models[Math.floor(Math.random()*s.models.length)].clone();root.rotation.order='YXZ';root.position.set(ax,g,az);scene.add(root);
      list.push({s,herd,root,neck:root.getObjectByName('neck'),phase:0,amp:0,x:ax,y:g,z:az,h:rand(0,6.283),hp:s.hp,move:0,flee:0,wait:rand(0,3),peck:0,dead:0});
    }
    herds.push(herd);return;
  }
}
function clear(){dismount();list.forEach(a=>scene.remove(a.root));list.length=0;herds.length=0;}

// ---------- Animation fluide : la pièce reste rigide, elle sautille et se dandine ----------
const ease=(v,to,rate,dt)=>v+(to-v)*(1-Math.exp(-rate*dt));
function scare(a,x,z,t){a.h=Math.atan2(a.x-x,a.z-z)+rand(-.5,.5);a.flee=t;a.peck=0;}
function pose(a,hazards,dt){
  const s=a.s,r=a.root;
  if(a.dead){a.dead+=dt;r.position.y+=(11-a.dead*18)*dt;r.rotation.x+=9*dt;return;}
  if(!s.seat&&Math.hypot(a.x-pl.x,a.z-pl.z)<2.5+s.radius&&Math.abs(a.y-pl.y)<3)scare(a,pl.x,pl.z,1);
  for(const h of hazards){const c=h.center;if(Math.hypot(a.x-c.x,a.z-c.z)<h.radius+4)scare(a,c.x,c.z,1.2);}
  if(a.flee>0)a.flee-=dt;
  else if(a.move>0)a.move-=dt;
  else if(a.peck>0)a.peck-=dt;
  else if((a.wait-=dt)<=0){
    a.wait=rand(1,4);
    if(Math.random()<.4)a.peck=rand(1,2.5);
    else{   // le troupeau reste groupé
      const dx=a.herd.x-a.x,dz=a.herd.z-a.z;
      a.h=Math.hypot(dx,dz)>6+s.radius?Math.atan2(dx,dz):a.h+rand(-1.8,1.8);a.move=rand(.6,1.8);
    }
  }
  const moving=a.flee>0||a.move>0;
  if(moving){
    const d=(a.flee>0?s.flee:s.walk)*dt,nx=a.x+Math.sin(a.h)*d,nz=a.z+Math.cos(a.h)*d,g=floor(nx,nz);
    if(g!==null&&Math.abs(g-a.y)<=1.3&&free(a,nx,nz,s.radius*.8)){a.x=nx;a.z=nz;a.y=g;}
    else a.h+=rand(1.5,3);
  }
  // Le bond en cours se termine en douceur à l'arrêt.
  a.amp=ease(a.amp,moving?(a.flee>0?1.5:1):0,9,dt);a.phase+=s.pace*(a.flee>0?1.35:1)*dt;
  const hop=Math.abs(Math.sin(a.phase))*s.hop*a.amp;
  const graze=a.peck>0&&!moving,dip=graze?(a.neck?.6:.45)+Math.sin(a.peck*9)*.08:0;
  const turn=Math.atan2(Math.sin(a.h+s.turn-r.rotation.y),Math.cos(a.h+s.turn-r.rotation.y));
  r.position.set(a.x,ease(r.position.y-(a.hopY||0),a.y,18,dt)+hop,a.z);a.hopY=hop;
  r.rotation.y+=turn*(1-Math.exp(-10*dt));
  r.rotation.z=Math.sin(a.phase)*.09*a.amp;
  const lean=Math.cos(a.phase*2)*.05*a.amp;
  if(a.neck){a.neck.rotation.x=ease(a.neck.rotation.x,dip,6,dt);r.rotation.x=lean;}
  else r.rotation.x=ease(r.rotation.x,dip+lean,10,dt);
}
function update(dt){
  if(!ready)return;
  const on=!window.NPCs||NPCs.enabled;
  if(!on||lastSeed!==seed){clear();lastSeed=seed;if(!on)return;}
  dt=Math.min(dt,.05);
  if((cooldown-=dt)<=0&&herds.length<MAX_HERDS&&!window.__bootLoading){spawnHerd();cooldown=.5;}
  for(let i=herds.length-1;i>=0;i--){
    const h=herds[i];
    if(Math.hypot(h.x-pl.x,h.z-pl.z)<LEASH&&list.some(a=>a.herd===h))continue;
    for(let j=list.length-1;j>=0;j--)if(list[j].herd===h){scene.remove(list[j].root);list.splice(j,1);}
    herds.splice(i,1);
  }
  let hazards=[];try{if(window.VehicleSystem&&VehicleSystem.getHazards)hazards=VehicleSystem.getHazards();}catch(e){}
  for(let i=list.length-1;i>=0;i--){
    const a=list[i];a.root.visible=Math.hypot(a.x-pl.x,a.z-pl.z)<SHOW;
    if(a!==mount&&a.root.visible)pose(a,hazards,dt);
    if(a.dead>1){scene.remove(a.root);list.splice(i,1);}
  }
}
function damageAt(x,z,damage=1,range=2.25){
  let hit=false;
  for(const a of list){
    if(a===mount||a.dead||Math.abs(a.y-pl.y)>3||Math.hypot(a.x-x,a.z-z)>range+a.s.radius)continue;
    hit=true;a.hp-=damage;
    if(a.hp<=0)a.dead=.001;
    else for(const o of list)if(o.herd===a.herd&&!o.dead)scare(o,pl.x,pl.z,rand(2,3.5));
  }
  return hit;
}
// ---------- Monture : E pour monter / descendre, mêmes touches qu'en voiture ----------
const Y=new THREE.Vector3(0,1,0);
let mount=null;
function legPose(angle){
  legs[0].rotation.x=legs[1].rotation.x=angle;
  const U=window.__brickLegAnimationUniforms;if(U)U.uAL.value=U.uAR.value=angle;
}
function ride(a){
  const i=herds.indexOf(a.herd);
  mount=a;a.herd={x:a.x,z:a.z,s:a.s};a.flee=a.move=a.peck=a.amp=a.jy=a.jv=0;a.sy=a.y;a.root.visible=true;
  if(i>=0&&!list.some(o=>o.herd===herds[i]))herds.splice(i,1);
}
function dismount(){
  const a=mount;if(!a)return;
  mount=null;herds.push(a.herd={x:a.x,z:a.z,s:a.s});a.wait=3;
  for(const side of [1,-1]){
    const d=a.s.radius+1.2,x=a.x+Math.cos(a.h)*d*side,z=a.z-Math.sin(a.h)*d*side,g=floor(x,z);
    if(g!==null){pl.x=x;pl.y=g;pl.z=z;break;}
  }
  pl.vy=0;legPose(0);arms.forEach(m=>m.rotation.set(0,0,0));fig.quaternion.setFromAxisAngle(Y,a.h);
}
function applyRiderPose(dt){
  const a=mount;if(!a)return;
  if(typeof ST!=='undefined'&&ST.dead){dismount();return;}
  const s=a.s,T=window.touchInput,touch=!!(T&&T.active);
  // Déplacements classiques, relatifs à la caméra, comme à pied.
  const ix=touch?T.x:(k.d||k.arrowright?1:0)-(k.q||k.arrowleft?1:0);
  const iz=touch?T.z:(k.z||k.w||k.arrowup?1:0)-(k.s||k.arrowdown?1:0);
  const sy=Math.sin(yaw),cy=Math.cos(yaw),len=Math.hypot(ix,iz),run=!!k.shift||(touch&&T.run);
  if(k[' ']&&a.jy<=0)a.jv=JUMP;
  if(a.jv||a.jy>0){a.jv-=GRAVITY*dt;a.jy+=a.jv*dt;if(a.jy<=0)a.jy=a.jv=0;}
  if(len>.05){
    const mx=(-sy*iz+cy*ix)/len,mz=(-cy*iz-sy*ix)/len,d=(run?RUN:WALK)*(touch?Math.min(1,len/.8):1)*dt;
    const turn=Math.atan2(mx,mz)-a.h;a.h+=Math.atan2(Math.sin(turn),Math.cos(turn))*(1-Math.exp(-14*dt));
    const nx=a.x+mx*d,nz=a.z+mz*d,g=floor(nx,nz),h=a.y+a.jy;
    if(g!==null&&g-h<=1.3){a.x=nx;a.z=nz;a.jy=Math.max(0,h-g);a.y=g;}
  }
  a.amp=ease(a.amp,len>.05&&a.jy<=0?1:0,9,dt);a.phase+=s.pace*(run?1.6:1.25)*dt;
  const r=a.root,hop=Math.abs(Math.sin(a.phase))*s.hop*a.amp;
  a.sy=ease(a.sy,a.y+a.jy,25,dt);r.position.set(a.x,a.sy+hop,a.z);a.hopY=hop;
  r.rotation.set(Math.cos(a.phase*2)*.04*a.amp,a.h+s.turn,Math.sin(a.phase)*.06*a.amp);
  if(a.neck)a.neck.rotation.x=ease(a.neck.rotation.x,0,6,dt);
  r.updateMatrixWorld(true);
  const dims=window.getCharacterDimensions?window.getCharacterDimensions():{};
  fig.quaternion.copy(r.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(Y,-s.turn));fig.scale.set(1,1,1);
  const feet=r.localToWorld(s.seat.clone()),up=Y.clone().applyQuaternion(fig.quaternion);
  fig.position.copy(feet).addScaledVector(up,dims.offset||0);
  pl.x=fig.position.x;pl.y=fig.position.y-(dims.offset||0);pl.z=fig.position.z;pl.vy=0;vel.x=vel.z=0;
  legPose(0);   // debout, jambes droites dans la fenteupperBody.rotation.set(0,0,0);upperBody.position.set(0,.25,0);
  arms.forEach(m=>m.rotation.set(-.6,0,0));
}
addEventListener('keydown',e=>{
  if(e.code!=='KeyE'||e.repeat||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;
  if(!mount){
    const V=window.VehicleSystem;
    if((V&&V.isDriving())||(typeof build!=='undefined'&&build))return;
    const a=list.find(o=>o.s.seat&&!o.dead&&Math.hypot(o.x-pl.x,o.z-pl.z)<o.s.radius+2.5&&Math.abs(o.y-pl.y)<3);
    if(!a)return;   // pas de monture à portée : E garde son rôle habituel
    ride(a);
  }else dismount();
  e.stopImmediatePropagation();e.preventDefault();
},true);
window.Animals={update,damageAt,applyRiderPose,isRiding:()=>!!mount,get count(){return list.length;}};
// Une pièce manquante n'empêche pas les autres animaux d'apparaître.
Promise.all(SPECIES.map(k=>buildModel(k).catch(e=>console.warn('[Animaux]',k.id,e.message)))).then(()=>{ready=SPECIES.some(k=>k.models);});
})();
