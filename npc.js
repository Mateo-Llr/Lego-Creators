// npc.js — habitants (PNJ) qui se promènent tranquillement, chacun avec un style aléatoire.
// Dépend des globales du jeu : THREE, scene, cam, pl, R, HALF, P, cellL, ground, blocked.
// Les PNJ sont répartis sur toute la zone chargée ; ceux qui s'éloignent au-delà de LEASH sont replacés (hors champ si proche) ailleurs dans cette zone.
(function(){
'use strict';
if(typeof THREE==='undefined'||typeof scene==='undefined'||typeof ground!=='function'||typeof blocked!=='function')return;

// Apparition : les habitants sont répartis sur TOUTE la zone visible, pas dans un anneau autour du joueur. La zone chargée fait RENDER_RADIUS = 18
// chunks de 32 (~576 unités, relief détaillé jusqu'à ~110) : avec l'ancien anneau de 14 à 44, une foule se reformait en permanence juste à côté du
// joueur et apparaissait presque sous ses yeux. Désormais : tirage UNIFORME PAR SURFACE entre SPAWN_MIN et SPAWN_MAX (la densité est la même partout :
// plus la zone est grande, moins il y en a par endroit), et ils ne sont replacés que s'ils s'éloignent au-delà de LEASH.
// NEAR_POP : en dessous de cette distance, on ne fait jamais apparaître quelqu'un à l'écran ; au-delà, un PNJ minuscule qui surgit n'est pas remarqué.
const MAX_NPC=5,CITY_MAX_NPC=26,SPAWN_MIN=28,SPAWN_MAX=260,LEASH=320,NEAR_POP=110,MIN_GAP=3;
const populationLimit=()=>window.BrickCities&&BrickCities.inCity(pl.x,pl.z)?CITY_MAX_NPC:MAX_NPC;
// Vitesses calquées sur le joueur (marche 6,8 · course 11) : flâner ≈ marcher, fuir ≈ courir.
const WALK_MIN=4.6,WALK_MAX=6.6,RUN_MIN=9.4,RUN_MAX=10.8,JUMP_V=10.5;
const mix=(a,b,k)=>a+(b-a)*k,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const NPC_SKINS=[0xFAC80A,0xF6D7B3,0xBB805A,0xAA7D55,0x8B5A3C,0x7A4A2B];
const NPC_HAIRS=[0x1B2A34,0x352100,0x5F3109,0xD7BA8C,0xFAC80A,0xD67923,0xB40000,0x969696,0xFFFFFF,0x720012,0x441A91,0xFF9ECD,0x1E5AA8];
const NO_POSE={aLx:0,aLz:0,aRx:0,aRz:0,lL:0,lR:0,upX:0,upY:0,upZ:0,hdX:0,hdY:0,hdZ:0,bodyY:0,bodyPitch:0,bodyRoll:0,sq:0};
const rand=(a,b)=>a+Math.random()*(b-a),pick=a=>a[Math.floor(Math.random()*a.length)],chance=p=>Math.random()<p;
const K=(r,dt)=>1-Math.exp(-r*dt);
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));

// ---------- Population ----------
const list=[],_v=new THREE.Vector3(),hitRedMaterial=new THREE.Color(0xff1717);
const npcDeathSound=new Audio('assets/break.mp3');npcDeathSound.preload='auto';
function playNpcDeathSound(x,y,z){
  try{
    const distance=Math.hypot((x||0)-pl.x,(z||0)-pl.z,((y||0)-(pl.y||0))*.45);
    const maxDistance=95,refDistance=12;
    if(distance>=maxDistance)return;
    // Atténuation physique (≈ 1/d² au-delà de refDistance) : plein volume tout près,
    // nettement plus faible à quelques dizaines d'unités, fondu vers 0 avant maxDistance.
    const inverse=1/(1+Math.pow(distance/refDistance,2));
    const fade=Math.min(1,(maxDistance-distance)/12);
    const volume=clamp(inverse*fade,0,1);
    if(volume<.01)return;
    const sound=npcDeathSound.cloneNode();sound.volume=volume;
    sound.play().catch(()=>{});
  }catch(e){}
}
let enabled=true,started=false,lastSeed=null,spawnCd=0,firstBatch=true;
try{if(localStorage.getItem('brickworld.npc')==='0')enabled=false;}catch(e){}

function onScreen(x,y,z){_v.set(x,y+2.4,z).project(cam);return _v.z>-1&&_v.z<1&&Math.abs(_v.x)<1.12&&Math.abs(_v.y)<1.12;}
function spotHeight(x,z){   // hauteur du sol si le point convient (terre ferme, loin de l'eau, rien dessus), sinon null
  const ix=Math.floor(x+HALF),iz=Math.floor(z+HALF),L=cellL(ix,iz);
  if(L<1)return null;
  for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)if(cellL(ix+dx,iz+dz)<1)return null;
  const y0=L*P;
  if(blocked(x,y0,z))return null;
  const g=ground(x,y0,z);
  if(blocked(x,g,z))return null;
  return g;
}
function findSpot(self,minD,force){
  const t0=performance.now();
  for(let i=0;i<18&&(!i||performance.now()-t0<SPOT_MS);i++){
    // Distance tirée par SURFACE (racine d'un tirage uniforme sur d²) : tirer d uniformément concentrait tout près du joueur (densité ∝ 1/d).
    const a=Math.random()*6.2832,d=Math.sqrt(rand(minD*minD,SPAWN_MAX*SPAWN_MAX)),x=pl.x+Math.cos(a)*d,z=pl.z+Math.sin(a)*d;
    const g=spotHeight(x,z);if(g===null||jay(x,z))continue;
    // Dans une ville (celle du POINT d'apparition, pas celle du joueur), la majorité des habitants apparaissent sur les avenues et trottoirs LEGO.
    if(window.BrickCities&&BrickCities.inCity(x,z)&&Math.random()<.78&&!BrickCities.isRoad(x,z))continue;
    if(!force&&d<NEAR_POP&&onScreen(x,g,z))continue;
    if(list.some(o=>o!==self&&Math.hypot(o.x-x,o.z-z)<MIN_GAP))continue;
    if(pending.some(o=>Math.hypot(o.x-x,o.z-z)<MIN_GAP))continue;
    return {x,y:g,z};
  }
  return null;
}
// Jonction du cou : position monde du connecteur (douille) qui reçoit le tenon du torse, dans la tête. null si introuvable.
function neckJunction(head){
  try{
    const list=(head.userData&&head.userData.legoConnectors)||[];
    head.updateWorldMatrix(true,true);
    const box=new THREE.Box3().setFromObject(head).expandByScalar(.4);let best=null;
    list.forEach(c=>{
      if(c.type!=='socket'||c.role!=='input'||!Array.isArray(c.position)||!Array.isArray(c.axis)||Math.abs(c.axis[1])<=.8)return;
      const raw=new THREE.Vector3(c.position[0],c.position[1],c.position[2]);
      let p=head.localToWorld(raw.clone());
      if(!box.containsPoint(p)&&typeof LDRAW_SCALE!=='undefined')p=head.localToWorld(raw.clone().multiplyScalar(LDRAW_SCALE));
      if(box.containsPoint(p)&&(!best||p.y<best.y))best=p;
    });
    return best;
  }catch(e){return null;}
}
// Taille : bas du torse (pièce 973*), là où il se raccorde aux hanches ; dans le repère du parent de `upper`.
function waistPoint(n){
  try{
    let torso=null;n.upper.traverse(o=>{if(!torso&&o.userData&&/^973/i.test(String(o.userData.ldrawPart||'')))torso=o;});
    if(!torso)return null;
    const box=new THREE.Box3().setFromObject(torso);if(box.isEmpty())return null;
    return n.upper.parent.worldToLocal(new THREE.Vector3((box.min.x+box.max.x)/2,box.min.y,(box.min.z+box.max.z)/2));
  }catch(e){return null;}
}
const _rp=new THREE.Vector3();
// Tête articulée : on pose un pivot au niveau du cou (la jonction réelle tête/torse) et on y rattache tête + coiffure/casque (la transformation monde est conservée).
function rigHead(n){
  try{
    if(n.upper){n.root.updateMatrixWorld(true);n.waist=waistPoint(n);if(n.waist)n.waist.x=n.upper.position.x,n.waist.z=n.upper.position.z;n.upperRest=n.upper.position.clone();}
    if(!n.head||!n.upper||n.headPivot)return;   // déjà articulée (conducteur qui redescend)
    n.root.updateMatrixWorld(true);
    const box=new THREE.Box3().setFromObject(n.head);if(box.isEmpty())return;
    const neck=neckJunction(n.head);
    const c=neck||new THREE.Vector3((box.min.x+box.max.x)/2,box.min.y+(box.max.y-box.min.y)*.12,(box.min.z+box.max.z)/2);
    n.upper.worldToLocal(c);
    const pivot=new THREE.Group();pivot.rotation.order='YXZ';pivot.position.copy(c);n.upper.add(pivot);pivot.updateMatrixWorld(true);
    [n.head,n.hair,n.helmet].forEach(o=>{if(o)pivot.attach(o);});
    n.headPivot=pivot;
  }catch(e){console.warn('[PNJ] Tête articulée indisponible :',e);}
}
function placeAt(n,s){
  n.x=s.x;n.y=n.vis=s.y;n.z=s.z;n.vy=0;n.h=n.th=Math.random()*6.2832;
  n.state='idle';n.timer=rand(.5,2.5);n.sp=0;n.stuck=0;n.turnLock=0;n.wave=0;n.waved=false;n.interest=chance(.6);n.vy=0;n.air=false;n.airK=0;n.jumpTries=0;n.detourT=0;n.stretch=0;
  n.root.position.set(n.x,n.y+(n.offY||0),n.z);n.root.rotation.y=n.h;
}
const pending=[];
let spawnGeneration=0;
function spawn(force){
  const s=findSpot(null,force?8:SPAWN_MIN,force);if(!s)return false;
  if(typeof window.createNpcFigure!=='function'){
    console.error('[PNJ] Le generateur de figurines LEGO est indisponible.');
    return false;
  }
  const reservation={x:s.x,z:s.z,generation:spawnGeneration};pending.push(reservation);
  const randomLook=typeof window.getRandomNpcAppearance==='function'?window.getRandomNpcAppearance():{skinColor:pick(NPC_SKINS),hairColor:pick(NPC_HAIRS)};
  window.createNpcFigure(randomLook).then(fig=>{
    if(!enabled||reservation.generation!==spawnGeneration){fig.mats.forEach(m=>m.dispose());return;}
    adopt(fig,s);
  }).catch(error=>console.warn('[PNJ] Chargement de la figurine LEGO impossible :',error)).finally(()=>{
    const index=pending.indexOf(reservation);if(index>=0)pending.splice(index,1);
  });
  return true;
}
function adopt(fig,s){
    const n=Object.assign(fig,{x:0,y:0,z:0,vy:0,vis:0,h:0,th:0,sp:0,pace:rand(WALK_MIN,WALK_MAX),state:'idle',timer:0,phase:Math.random()*6.28,
      lean:0,roll:0,stuck:0,turnLock:0,wave:0,waveK:0,waved:false,interest:true,t:Math.random()*10,hp:3,maxHp:3,hitFlash:0,
      lookYaw:0,lookPitch:0,glanceT:rand(.3,2),glanceYaw:0,glancePitch:0,watch:0,airK:0,air:false,jumpCd:0,jumpTries:0,sq:0,st:0,
      twist:0,dodgeT:0,dodgeDir:0,hazardCd:0,dead:false,flinch:0,panicK:0,stretchK:0,stretch:0,fleeSide:1,detour:0,detourT:0,regen:0,wasG:true,dir:0});
    n.upperBaseY=n.upper?n.upper.position.y:0;n.brain=window.CharAnim?CharAnim.createBrain({auto:true,waitMin:1.4,waitMax:4.5,firstMin:.8,firstMax:2.6}):null;n.reactT=0;n.reactId=0;n.greetCooldown=rand(0,12);n.baseColors=n.mats.map(m=>m.color&&m.color.clone());
    n.offY=n.root.position.y;n.root.rotation.order='YXZ';   // décalage pieds/sol calculé par la figurine : on le conserve
    rigHead(n);placeAt(n,s);scene.add(n.root);list.push(n);
}
// Le conducteur remonte : la figurine quitte la foule et retrouve sa pose de repos.
function board(n){
  list.splice(list.indexOf(n),1);scene.remove(n.root);
  if(n.upper){n.upper.rotation.set(0,0,0);if(n.upperRest)n.upper.position.copy(n.upperRest);}
  if(n.headPivot)n.headPivot.rotation.set(0,0,0);
  n.root.scale.set(1,1,1);n.root.rotation.set(0,0,0);n.root.visible=true;
  const back=n.onBack;n.onBack=null;n.returning=n.boarding=n.sleeping=false;n.goal=n.path=null;
  back(n);
}
function clearAll(){
  spawnGeneration++;pending.length=0;search=null;
  list.forEach(n=>{scene.remove(n.root);n.mats.forEach(m=>m.dispose());});list.length=0;
  debris.forEach(disposePiece);debris.length=0;
}

function walkable(x,y,z,air){   // hauteur du sol si le PNJ peut s'y tenir (pas d'eau, pas d'obstacle, pas de chute), sinon null
  const x0=Math.floor(x-R+HALF),x1=Math.floor(x+R+HALF),z0=Math.floor(z-R+HALF),z1=Math.floor(z+R+HALF);
  for(let ix=x0;ix<=x1;ix++)for(let iz=z0;iz<=z1;iz++)if(cellL(ix,iz)<1)return null;
  if(blocked(x,y,z))return null;
  const g=ground(x,y,z);
  return !air&&y-g>1.05?null:g;
}
const jay=(x,z)=>!!(window.BrickCities&&BrickCities.jaywalk(x,z));
function canStand(n,x,z){
  if(jay(x,z)&&!jay(n.x,n.z))return false;   // ne descend sur la chaussée qu'au passage piéton
  if(walkable(x,n.y,z,n.air)===null)return false;
  for(const o of list)if(o!==n){const d=Math.hypot(o.x-x,o.z-z);if(d<1.7&&d<Math.hypot(o.x-n.x,o.z-n.z))return false;}   // se croisent sans se traverser
  return true;
}
function tryStep(n,nx,nz){   // glisse le long des obstacles comme le joueur
  if(canStand(n,nx,nz)){n.x=nx;n.z=nz;return true;}
  if(canStand(n,nx,n.z)){n.x=nx;return true;}
  if(canStand(n,n.x,nz)){n.z=nz;return true;}
  return false;
}
function startIdle(n){n.state='idle';n.timer=rand(1.0,2.8);n.interest=chance(.6);n.waved=false;n.stretch=0;}   // les gestes d'attente (s'étirer, regarder autour, taper du pied…) viennent de anim.js
function startWalk(n,away){
  n.state='walk';n.timer=rand(8,16);n.pace=rand(WALK_MIN,WALK_MAX);
  n.th=away!==undefined?away:n.h+rand(-1.6,1.6);
}
// Fuite : cap opposé à la menace, à la vitesse d'un joueur qui court, avec un petit zigzag et des sauts par-dessus les obstacles.
function startFlee(n,awayAngle,duration){
  if(n.state!=='flee'){n.fleeSide=chance(.5)?1:-1;n.timer=0;}
  n.path=null;n.goal=null;n.escT=0;n.esc=0;
  n.state='flee';n.timer=Math.max(n.timer,duration||rand(5,8));n.pace=rand(RUN_MIN,RUN_MAX);
  n.th=awayAngle;n.wave=0;n.stretch=0;n.detourT=0;n.jumpTries=0;
}
const playerEyeH=()=>{const d=window.getCharacterDimensions?window.getCharacterDimensions():null;return((d&&d.height)||4.9)*.92;};   // hauteur des yeux du joueur (la tête, pas les pieds)
function updateLook(n,dt,dxp,dzp,dp){   // la tête se tourne seule : curiosité, coups d'œil, regard par-dessus l'épaule en fuyant
  n.glanceT-=dt;n.watch=Math.max(0,n.watch-dt);
  const toPl=wrap(Math.atan2(dxp,dzp)-n.h),eyeDy=(pl.y+playerEyeH())-(n.y+(n.top||4.6)*.9),plPitch=clamp(-Math.atan2(eyeDy,Math.max(dp,1)),-.45,.45);
  let ty,tp,rate=7;
  if(n.state==='flee'&&dp<32){ty=n.fleeSide*1.0;tp=-.05;rate=12;}               // jette un œil derrière lui
  else if(n.hitFlash>0||(n.state==='idle'&&n.interest&&dp<8&&n.greetCooldown<=0)||(n.watch>0&&dp<14)){ty=clamp(toPl,-1.15,1.15);tp=plPitch;}
  else{
    if(n.glanceT<=0){
      n.glanceT=rand(1.2,3.8);
      if(dp<14&&chance(.35))n.watch=rand(1.2,2.8);                              // regarde le joueur qui passe
      else{const range=n.state==='walk'?.55:1;n.glanceYaw=rand(-range,range);n.glancePitch=rand(-.18,.22);}
    }
    ty=n.glanceYaw;tp=n.glancePitch;
  }
  n.lookYaw+=(ty-n.lookYaw)*K(rate,dt);n.lookPitch+=(tp-n.lookPitch)*K(rate*.8,dt);
  return toPl;
}

// ---------- Routine : courses le jour, lit la nuit, chemin calculé autour des murs ----------
const DAY=360,isNight=()=>(performance.now()/1000)%DAY>240;
let planFrame=0;
let search=null;   // calcul d'itinéraire en cours, étalé sur plusieurs images
const PATH_MS=1.5,SPOT_MS=2;   // budget par image : itinéraire / recherche d'un point d'apparition
function* findPath(n,g){   // A* avec tas binaire : extraction O(log n), sans scan/splice quadratique.
  const S=1.5,ox=n.x,oz=n.z,start={i:0,j:0,x:n.x,z:n.z,y:n.y,c:0,h:Math.hypot(g.x-n.x,g.z-n.z),f:Math.hypot(g.x-n.x,g.z-n.z)},open=[start],seen=new Set(['0,0']);let best=start;
  const push=a=>{let i=open.length;open.push(a);while(i){const p=(i-1)>>1;if(open[p].f<=a.f)break;open[i]=open[p];i=p;}open[i]=a;};
  const pop=()=>{const top=open[0],last=open.pop();if(open.length){let i=0;while(true){let c=i*2+1;if(c>=open.length)break;if(c+1<open.length&&open[c+1].f<open[c].f)c++;if(open[c].f>=last.f)break;open[i]=open[c];i=c;}open[i]=last;}return top;};
  // Budget borné : évite qu'un PNJ bloque une image entière si une zone est très encombrée.
  for(let k=0;k<720&&open.length;k++){
    if(k&&!(k&3))yield;
    const a=pop();if(a.h<best.h)best=a;if(a.h<2)break;
    for(let d=0;d<4;d++){
      const di=d===0?1:d===1?-1:0,dj=d===2?1:d===3?-1:0,i=a.i+di,j=a.j+dj,key=i+','+j;
      if(seen.has(key))continue;seen.add(key);
      const x=ox+i*S,z=oz+j*S,y=walkable(x,a.y,z);
      if(y===null||y-a.y>1.05||(jay(x,z)&&!jay(a.x,a.z)))continue;
      const h=Math.hypot(g.x-x,g.z-z),c=a.c+S;push({i,j,x,z,y,c,h,f:c+h*1.3,p:a});
    }
  }
  const path=[];for(let a=best;a.p;a=a.p)path.unshift(a);return path;
}
let claimedGoals=null;
function pickGoal(n,night){
  const src=night?window.BrickBeds:window.BrickAisles;if(!src)return null;
  let best=null,bestD=90*90;
  // Un seul parcours, sans tableau temporaire ni recherche imbriquée dans tous les PNJ.
  for(const g of src.values()){
    if(!g||claimedGoals&&claimedGoals.has(g))continue;
    const dx=g.x-n.x,dz=g.z-n.z,d=dx*dx+dz*dz;
    if(d<bestD){bestD=d;best=g;}
  }
  if(best&&claimedGoals)claimedGoals.add(best);
  return best;
}
function routine(n,allowPlan=true){
  const night=isNight();
  if(n.night!==night){n.night=night;n.goal=null;n.restT=0;}
  if(n.restT>performance.now())return false;   // flâne ou fait ses courses
  if(!n.goal){n.goal=pickGoal(n,night);n.path=null;n.tries=0;if(!n.goal){n.restT=performance.now()+4200;return false;}}
  if(!n.path||!n.path.length){
    if(Math.hypot(n.goal.x-n.x,n.goal.z-n.z)<3.5){
      if(night)n.sleeping=true;else{n.goal=null;n.restT=performance.now()+rand(4000,9500);startIdle(n);}
      return false;
    }
    if(!allowPlan)return false;
    if(!n.planned||n.planned.goal!==n.goal){
      if(!search)search={n,goal:n.goal,steps:findPath(n,n.goal)};
      return false;
    }
    n.path=n.planned.path;n.planned=null;
    if(!n.path.length||++n.tries>6){n.goal=null;n.restT=performance.now()+2800;return false;}
  }
  const w=n.path[0],d=Math.hypot(w.x-n.x,w.z-n.z);n.state='walk';
  if(n.wp!==w){n.wp=w;n.wpT=performance.now();}
  else if(performance.now()-n.wpT>2500){n.path=null;n.goal=null;n.restT=performance.now()+2500;startWalk(n,n.h+rand(-1.1,1.1));return false;}n.timer=2;n.th=Math.atan2(w.x-n.x,w.z-n.z);
  if(d<1.2)n.path.shift();
  return true;
}
function asleep(n){
  if(!n.sleeping)return false;
  if(!isNight()||n.hp<n.maxHp){n.sleeping=false;n.goal=null;n.root.rotation.x=0;return false;}
  n.root.rotation.x=-Math.PI/2;n.root.position.set(n.goal.x,n.goal.y+.6,n.goal.z);n.root.rotation.y=n.goal.h;return true;
}
function updateNpc(n,dt,allowPlan=true){
  if(n.onBack){   // conducteur sorti de sa voiture : balade, puis retour
    if(!n.returning&&(n.stay-=dt)<=0){n.returning=true;n.sleeping=false;n.lost=0;n.path=null;}
    if(n.returning){
      n.goal=n.door;n.restT=0;n.lost+=dt;
      if(Math.hypot(n.door.x-n.x,n.door.z-n.z)<3.5||(n.lost>90&&!n.root.visible))n.boarding=true;
    }
  }
  n.t+=dt;n.hitFlash=Math.max(0,(n.hitFlash||0)-dt);n.greetCooldown=Math.max(0,(n.greetCooldown||0)-dt);
  n.jumpCd=Math.max(0,n.jumpCd-dt);n.flinch=Math.max(0,n.flinch-dt*2.2);n.hazardCd=Math.max(0,n.hazardCd-dt);n.dodgeT=Math.max(0,n.dodgeT-dt);
  if(n.knockTime>0){
    n.knockTime=Math.max(0,n.knockTime-dt);
    const kx=n.x+n.knockX*dt,kz=n.z+n.knockZ*dt;if(walkable(kx,n.y,kz,true)!==null){n.x=kx;n.z=kz;}
    n.knockX*=Math.exp(-7*dt);n.knockZ*=Math.exp(-7*dt);
  }
  const dxp=pl.x-n.x,dzp=pl.z-n.z,dp=Math.hypot(dxp,dzp),playerDead=typeof ST!=='undefined'&&ST.dead;
  n.timer-=dt;n.turnLock-=dt;
  const wounded=n.hp<n.maxHp;
  if(wounded&&n.state!=='flee'){n.regen+=dt;if(n.regen>30){n.hp++;n.regen=0;}}
  let target=0;
  const toPl=updateLook(n,dt,dxp,dzp,dp);

  // Blessé : il se méfie et file dès que le joueur s'approche.
  if(wounded&&n.state!=='flee'&&dp<9&&!playerDead)startFlee(n,Math.atan2(-dxp,-dzp),rand(3.5,6));

  if(n.state!=='flee'&&!wounded&&routine(n,allowPlan)){target=n.pace*Math.max(.15,Math.cos(wrap(n.th-n.h)));}   // ralentit pour tourner au lieu d'orbiter
  else if(n.state==='idle'){
    if(n.stretch>0)n.stretch-=dt;
    if(dp<8&&n.interest&&n.greetCooldown<=0){   // curieux : tourne la tête, puis le corps si besoin, et fait coucou
      if(Math.abs(toPl)>.8)n.th=Math.atan2(dxp,dzp);
      if(!n.waved&&dp<7&&n.timer<2.6){n.wave=1.0;n.waved=true;n.greetCooldown=24;}
    }else if(Math.abs(n.lookYaw)>.85)n.th=n.h+n.lookYaw*.5;   // regard très de côté : le corps suit
    if(n.timer<=0&&n.wave<=0&&(!n.brain||!n.brain.id||n.timer<-3))startWalk(n);   // un geste commencé se termine avant de repartir
  }else if(n.state==='walk'){
    target=n.pace;
    n.th+=rand(-1,1)*dt*.9;   // flânerie : le cap dérive doucement
    if(dp<1.8){n.th=Math.atan2(-dxp,-dzp);n.timer=Math.max(n.timer,.8);n.interest=false;}   // s'éloigne sans se figer au contact
    else if(n.timer<=0)startIdle(n);
  }else{   // 'flee'
    target=n.pace;
    if(n.detourT>0)n.detourT-=dt;
    const away=Math.atan2(-dxp,-dzp);
    n.escT=(n.escT||0)-dt;
    if(n.dodgeT>0)n.th=n.dodgeDir;
    else{
      if(n.escT<=0){   // choisit une issue libre et s'y tient, au lieu de pivoter à chaque obstacle
        n.escT=.5;const s=n.fleeSide||1;
        const off=[0,.6*s,-.6*s,1.2*s,-1.2*s,1.8*s,-1.8*s,2.4*s,-2.4*s].find(o=>[2,5].every(d=>canStand(n,n.x+Math.sin(away+o)*d,n.z+Math.cos(away+o)*d)));
        n.esc=off===undefined?null:away+off;if(off)n.fleeSide=Math.sign(off);
      }
      if(n.esc===null)target=0;else n.th=n.esc;   // coincé : il reste sur place
    }   // esquive d'un objet qui fonce : cap imposé
    if(n.timer<=0){if(dp>12||playerDead)startIdle(n);else n.timer=1;}
  }
  n.wave=Math.max(0,n.wave-dt);
  if(n.reactT>0){n.reactT-=dt;if(n.reactT<=0&&n.brain&&n.state==='idle'&&n.wave<=0&&!n.dead)n.brain.play(n.reactId);}

  // cap : rotation douce vers le cap voulu
  const prevH=n.h;
  n.h+=wrap(n.th-n.h)*K(n.state==='flee'?10:n.state==='walk'?4.5:6,dt);
  const turnRate=wrap(n.h-prevH)/Math.max(dt,.001);

  // vitesse et pas
  n.sp+=(target-n.sp)*K(n.state==='flee'?12:9,dt);
  let blockedMove=false;
  if(n.sp>.05){
    const nx=n.x+Math.sin(n.h)*n.sp*dt,nz=n.z+Math.cos(n.h)*n.sp*dt;
    if(tryStep(n,nx,nz))n.jumpTries=0;else blockedMove=true;
    if(blockedMove&&n.turnLock<=0){
      const grounded=!n.air&&n.vy<=0;
      if(grounded&&n.jumpCd<=0&&n.jumpTries<2&&(n.state==='flee'||chance(.4))){   // petit obstacle : il saute dessus
        n.vy=JUMP_V;n.jumpCd=.55;n.jumpTries++;
      }else{   // sinon : demi-tour (ou pause) dans une direction un peu aléatoire
        n.turnLock=.5;n.sp*=.3;n.jumpTries=0;
        if(n.state==='flee')n.escT=0;
        else if(chance(.35))startIdle(n);else startWalk(n,n.h+Math.PI+rand(-1,1));
      }
    }
  }

  // sol : marche, saut, chute, réception
  const g=ground(n.x,n.y,n.z);let hit=0;
  if(n.vy>0){
    n.vy-=26*dt;n.y+=n.vy*dt;
    if(g>n.y){n.y=g;n.vy=0;}
  }else if(g>=n.y-.001){n.y=g;n.vy=0;}
  else if(n.wasG&&n.y-g<=STEP+.01){n.y=g;n.vy=0;}   // descente de marche : reste collé au sol
  else{
    n.vy=Math.max(n.vy-40*dt,-34);n.y=Math.max(g,n.y+n.vy*dt);
    if(n.y<=g){hit=-n.vy;n.y=g;n.vy=0;}
  }
  const onG=n.y<=g+.02&&n.vy<=0;n.air=!onG;n.wasG=onG;
  if(hit>6)n.sq=-Math.min(.2,hit*.012);
  n.vis+=(n.y-n.vis)*K(14,dt);

  // coincé (brique posée dessus, arbre apparu…) : on le replace discrètement
  if(blocked(n.x,n.y,n.z)){n.stuck+=dt;}else n.stuck=0;

  // ---------- animation procédurale (mêmes formules que le joueur, app.js) ----------
  const sf=Math.min(1.45,n.sp/6.8),sw=Math.sin(n.phase)*sf;
  if(!n.air)n.phase+=n.sp*dt*1.25;
  n.airK+=((n.air?1:0)-n.airK)*K(12,dt);const A=n.airK;
  const u0=clamp((n.vy+4)/12,0,1),u=u0*u0*(3-2*u0),mixAir=(r,f)=>f+(r-f)*u;
  const calm=1-Math.min(1,sf),breath=Math.sin(n.t*1.9)*.05*calm;
  if(n.uAL)n.uAL.value=(sw*(1-A)+mixAir(-.9,-.35)*A)*.62;
  if(n.uAR)n.uAR.value=(-sw*(1-A)+mixAir(.5,.35)*A)*.62;
  n.waveK+=((n.wave>0?1:0)-n.waveK)*K(9,dt);
  n.panicK+=((n.state==='flee'?1:0)-n.panicK)*K(8,dt);
  n.stretchK+=((n.state==='idle'&&n.stretch>0&&n.wave<=0?1:0)-n.stretchK)*K(5,dt);
  let a0x=-sw*.85*(1-A)+mixAir(-1.5,-1.0)*A+breath,a1x=sw*.85*(1-A)+mixAir(-1.5,-1.0)*A-breath,a0z=-.4*A,a1z=.4*A;
  const sk=n.stretchK;                       // s'étire : bras levés qui oscillent doucement
  a0x=mix(a0x,-2.9+Math.sin(n.t*2.2)*.12,sk);a1x=mix(a1x,-2.9-Math.sin(n.t*2.2)*.12,sk);a0z=mix(a0z,-.35,sk);a1z=mix(a1z,.35,sk);
  const wk=n.waveK;                          // coucou
  a0x=mix(a0x,-1.2,wk);a0z=mix(a0z,-.4,wk);a1x=mix(a1x,-2.7,wk);a1z=mix(a1z,Math.sin(n.t*11)*.35,wk);
  const pk=n.panicK*(1-A*.4);                // panique : bras en l'air qui s'agitent
  a0x=mix(a0x,-2.2+Math.sin(n.t*15)*.55,pk);a1x=mix(a1x,-2.2-Math.sin(n.t*15)*.55,pk);a0z=mix(a0z,-.55,pk);a1z=mix(a1z,.55,pk);
  const fl=n.flinch;a0z-=fl*.6;a1z+=fl*.6;   // sursaut quand on le frappe : bras écartés
  const AP=n.brain?n.brain.update(dt,n.sp,n.h,A,sw,n.wave>0||n.panicK>.15||fl>.2||n.hitFlash>0):(window.CharAnim?CharAnim.ZERO:NO_POSE);
  a0x+=AP.aLx;a1x+=AP.aRx;a0z+=AP.aLz;a1z+=AP.aRz;
  if(n.uAL){n.uAL.value+=AP.lL*.62;n.uAR.value+=AP.lR*.62;}
  if(n.arms[0]){n.arms[0].rotation.x=a0x;n.arms[0].rotation.z=a0z;}
  if(n.arms[1]){n.arms[1].rotation.x=a1x;n.arms[1].rotation.z=a1z;}

  const run=n.sp>8.5?1:0;
  n.lean+=((n.sp*.016+run*.04)-n.lean)*K(9,dt);
  n.roll+=(clamp(-turnRate*.03*sf,-.12,.12)-n.roll)*K(8,dt);   // se couche dans les virages
  n.sq+=(0-n.sq)*K(11,dt);n.st+=(clamp(n.vy*.008,-.07,.09)-n.st)*K(14,dt);
  const sc=n.sq+n.st+Math.sin(n.t*2)*.006*calm+AP.sq;
  if(n.upper){
    n.twist=(n.twist||0)+((-sw*.16*(1-A)*Math.min(1,sf))-(n.twist||0))*K(16,dt);
    n.upper.rotation.y=n.twist+AP.upY;
    n.upper.rotation.x=-fl*.35+sk*-.12+Math.sin(n.t*1.9)*.012*calm+AP.upX;
    n.upper.rotation.z=AP.upZ;
    n.upper.position.y=n.upperBaseY+Math.sin(n.t*1.9)*.012*calm;
    if(n.waist&&n.upperRest){   // se penche et se tord depuis la taille, pas depuis l'origine du buste
      _rp.copy(n.upperRest);_rp.y=n.upper.position.y;
      n.upper.position.copy(_rp.sub(n.waist).applyQuaternion(n.upper.quaternion).add(n.waist));
    }
  }
  if(n.headPivot){
    n.headPivot.rotation.set(n.lookPitch-fl*.25-sk*.3+AP.hdX,n.lookYaw-n.twist*.8+AP.hdY,Math.sin(n.t*.9+n.phase)*.03*calm+(n.wave>0?.1:0)+AP.hdZ);   // contre-rotation : la tête reste stable pendant la torsion
  }

  n.root.rotation.set(n.lean+AP.bodyPitch,n.h,n.roll+Math.sin(n.phase)*.035*sf*(1-A)+AP.bodyRoll);
  n.root.scale.set(1-sc*.5,1+sc,1-sc*.5);
  n.root.position.set(n.x,n.vis+(n.offY||0)+Math.abs(Math.sin(n.phase))*.07*sf*(1-A)+Math.max(0,AP.bodyY),n.z);
}

let seenPlayerEmote=null;
function reactToPlayerEmote(){   // le joueur fait coucou / danse / applaudit : les curieux proches répondent
  const pa=window.PlayerAnim;if(!pa)return;
  if(seenPlayerEmote===null){seenPlayerEmote=pa.seq;return;}
  if(pa.seq===seenPlayerEmote)return;
  seenPlayerEmote=pa.seq;
  const name=window.CharAnim?CharAnim.emoteName(pa.id):'';
  const answer={wave:'wave',bow:'bow',dance:'cheer',cheer:'cheer',clap:'clap'}[name];if(!answer)return;
  for(const n of list){
    if(n.state!=='idle'||!n.interest||n.dead||Math.hypot(pl.x-n.x,pl.z-n.z)>11||chance(.3))continue;
    n.reactId=CharAnim.emoteId(answer);n.reactT=rand(.5,1.6);
  }
}
function advanceSearch(){
  if(!search)return;
  const {n,goal,steps}=search;
  if(n.dead||n.goal!==goal||!list.includes(n)){search=null;return;}
  const t0=performance.now();let r;
  do r=steps.next();while(!r.done&&performance.now()-t0<PATH_MS);
  if(r.done){n.planned={goal,path:r.value};search=null;}
}
function update(dt,streamingBusy=false){
  updateDebris(dt);if(!started||!enabled)return;
  reactToPlayerEmote();
  if(lastSeed!==seed){clearAll();lastSeed=seed;firstBatch=true;}   // nouveau monde : nouveaux habitants
  spawnCd-=dt;
  if(!streamingBusy&&list.length+pending.length<populationLimit()&&(firstBatch||spawnCd<=0)){
    if(!spawn(firstBatch))spawnCd=.4;else spawnCd=firstBatch ? .15 : 1.2;
    if(list.length+pending.length>=populationLimit())firstBatch=false;
  }
  const hazards=collectHazards();
  // Parcours inverse : hazardInteract peut tuer/retirer un PNJ. Pas de copie list.slice() par image.
  if(hazards.length)for(let i=list.length-1;i>=0;i--)hazardInteract(list[i],hazards,dt);
  // Réservation des destinations en O(N+M), au lieu de list.some() pour chaque destination de chaque PNJ.
  claimedGoals=new Set();for(const n of list)if(n.goal)claimedGoals.add(n.goal);
  frameNo++;
  advanceSearch();
  for(let i=list.length-1;i>=0;i--)if(list[i].boarding)board(list[i]);
  let moved=false;   // au plus un PNJ replacé par image
  for(let i=0;i<list.length;i++){
    const n=list[i],dx=n.x-pl.x,dz=n.z-pl.z,dd2=dx*dx+dz*dz,dd=Math.sqrt(dd2);
    // Une projection caméra n'est utile que dans la zone où un PNJ peut être affiché.
    const show=dd2<2025&&(dd2<900||onScreen(n.x,n.y,n.z));
    // Un PNJ hors du frustum n'a rien à soumettre au rendu ni à la passe d'ombres.
    // Sa simulation continue à cadence réduite ; il redevient visible dès que la caméra le recadre.
    if(n.root.visible!==show)n.root.visible=show;
    if(asleep(n))continue;
    // Cadence adaptative : les PNJ proches restent à pleine cadence ; les lointains sont mis à jour moins souvent,
    // mais avec un dt réel adapté au framerate. Leur déplacement ne ralentit donc pas lorsque le jeu tourne à 30–50 i/s.
    let every=1;
    if(dd>16&&!n.hitFlash&&n.state!=='flee'&&!n.air&&!(n.knockTime>0)&&n.wave<=0){
      // Cadence bornée par le temps réel : à 60 Hz, 4 images ; à 30 Hz, 2 ;
      // cela évite que les PNJ lointains avancent à moitié vitesse quand leur dt cumulé était plafonné.
      const cadence=dt>.04?1:dt>.025?2:4;
      if(!onScreen(n.x,n.y,n.z))every=cadence;else if(dd>42)every=Math.min(cadence,2);
    }
    n.accDt=(n.accDt||0)+dt;
    if(every===1||((frameNo+i)%every)===0){
      const step=Math.min(n.accDt,.08);n.accDt=0;
      updateNpc(n,step,!streamingBusy);
    }
    // restauration des couleurs seulement quand elles ont été modifiées (clignotement de coup) : avant, copie de toutes les couleurs de
    // tous les matériaux de tous les PNJ à chaque image
    if(n.hitFlash>0){n.flashed=true;const t=n.hitFlash/.34;n.mats.forEach((m,j)=>{if(!m.color)return;if(!n.baseColors[j])n.baseColors[j]=m.color.clone();m.color.copy(n.baseColors[j]).lerp(hitRedMaterial,Math.min(1,t*1.7));});}
    else if(n.flashed&&n.baseColors){n.flashed=false;n.mats.forEach((m,j)=>{if(m.color&&n.baseColors[j])m.color.copy(n.baseColors[j]);});}
    const far=dd2>LEASH*LEASH;
    n.relocateCd=Math.max(0,(n.relocateCd||0)-dt);
    if(!moved&&!streamingBusy&&!n.onBack&&n.relocateCd<=0&&(far||n.stuck>1)){
      moved=true;
      n.relocateCd=far?1.0:.65;
      const s=findSpot(n,SPAWN_MIN,false)||(n.stuck>3?findSpot(n,SPAWN_MIN,true):null);   // hors champ si possible
      if(s)placeAt(n,s);
    }
  }
}

// ---------- Mort : la figurine se démonte en pièces ----------
const debris=[],MAX_DEBRIS=160,DEBRIS_LIFE=4,FADE=.6,GRAVITY=26;
let frameNo=0;
const _box=new THREE.Box3(),_c=new THREE.Vector3(),_m=new THREE.Matrix4(),_q=new THREE.Quaternion(),_ax=new THREE.Vector3(),_up=new THREE.Vector3(0,1,0),_near=[];

// Range les maillages par PIÈCE (tête, cheveux, casque, bras, torse, hanches, jambes) au lieu d'un débris par maillage.
function collectPieces(n,all){
  const groups=new Map(),inv=new THREE.Matrix4().copy(n.root.matrixWorld).invert(),headBox=new THREE.Box3(),torso=[];
  const add=(key,mesh)=>{let g=groups.get(key);if(!g)groups.set(key,g=[]);g.push(mesh);};
  const visit=o=>{
    if(!all&&o!==n.root&&!o.visible)return;   // les variantes masquées (et leurs enfants) ne tombent pas
    if(o.isMesh&&o.geometry&&o.geometry.attributes.position){
      let key=null;
      for(let p=o;p&&p!==n.root&&!key;p=p.parent){
        if(p===n.hair)key='hair';else if(p===n.helmet)key='helmet';else if(p===n.head)key='head';
        else if(p===n.arms[0])key='arm0';else if(p===n.arms[1])key='arm1';else if(p===n.upper)key='torso';
      }
      if(key==='torso')torso.push(o);
      else if(key){add(key,o);if(key==='head')headBox.expandByObject(o);}
      else{   // jambes : gauche, droite ou hanches selon la position dans la figurine
        if(!o.geometry.boundingBox)o.geometry.computeBoundingBox();
        _box.copy(o.geometry.boundingBox).applyMatrix4(_m.multiplyMatrices(inv,o.matrixWorld));
        add(_box.max.x<.08?'legL':_box.min.x>-.08?'legR':'hips',o);
      }
    }
    for(const child of o.children)visit(child);
  };
  visit(n.root);
  if(!headBox.isEmpty())headBox.expandByScalar(.1);
  for(const mesh of torso){   // un décalque de visage rattaché au buste reste avec la tête
    _box.setFromObject(mesh).getCenter(_c);
    add(!headBox.isEmpty()&&headBox.containsPoint(_c)?'head':'torso',mesh);
  }
  return groups;
}
function debrisMaterial(source,isLeg){
  const material=source.clone();
  // Les jambes sont animées dans le shader : on retire ce patch. Les autres pièces gardent leur rendu d'origine.
  if(!isLeg){material.onBeforeCompile=source.onBeforeCompile;material.customProgramCacheKey=source.customProgramCacheKey;}
  return material;
}
function makePiece(meshes){
  const holder=new THREE.Group(),parts=[],total=new THREE.Box3();
  for(const mesh of meshes){
    try{
      const geometry=mesh.geometry.clone();
      geometry.applyMatrix4(mesh.matrixWorld);
      const isLeg=!!geometry.attributes.aLegMask;
      if(isLeg)geometry.deleteAttribute('aLegMask');
      geometry.computeBoundingBox();geometry.computeBoundingSphere();
      const sources=Array.isArray(mesh.material)?mesh.material:[mesh.material];
      const materials=sources.map(source=>debrisMaterial(source,isLeg));
      if(mesh.matrixWorld.determinant()<0)materials.forEach(m=>{m.side=THREE.DoubleSide;});   // pièce en miroir
      const part=new THREE.Mesh(geometry,Array.isArray(mesh.material)?materials:materials[0]);
      part.castShadow=mesh.castShadow;part.receiveShadow=mesh.receiveShadow;
      parts.push(part);total.union(geometry.boundingBox);
    }catch(e){console.warn('[PNJ] Pièce ignorée à la mort :',e);}
  }
  if(!parts.length)return null;
  total.getCenter(holder.position);
  for(const part of parts){
    part.geometry.translate(-holder.position.x,-holder.position.y,-holder.position.z);
    holder.add(part);
  }
  const half=total.getSize(new THREE.Vector3()).multiplyScalar(.5);
  return {obj:holder,half};
}
function disposePiece(o){
  scene.remove(o.obj);
  for(const m of o.obj.children){m.geometry.dispose();(Array.isArray(m.material)?m.material:[m.material]).forEach(a=>a.dispose());}
}
// Figurine sans géométrie accessible : des briques aux couleurs de ses matériaux.
function fallbackPieces(n){
  const colors=n.mats.filter(m=>m.color).map(m=>m.color);
  return [[0,4,1,1],[0,2.8,1.6,1.4],[-1,2.8,.4,1.2],[1,2.8,.4,1.2],[0,1.7,1.6,.4],[-.4,.8,.7,1.4],[.4,.8,.7,1.4]].map(([x,y,w,h],i)=>{
    const obj=new THREE.Group(),c=Math.cos(n.h||0),s=Math.sin(n.h||0);
    obj.add(new THREE.Mesh(new THREE.BoxGeometry(w,h,.7),new THREE.MeshStandardMaterial({color:colors.length?colors[i%colors.length]:0xFAC80A,roughness:.4})));
    obj.position.set(n.x+x*c,n.y+y,n.z-x*s);
    return {obj,half:new THREE.Vector3(w/2,h/2,.35)};
  });
}
function breakNpc(n){
  // Retire la teinte rouge du coup et l'étirement d'animation avant de copier les pièces.
  if(n.baseColors)n.mats.forEach((m,j)=>{if(m.color&&n.baseColors[j])m.color.copy(n.baseColors[j]);});
  n.root.scale.set(1,1,1);
  n.root.updateMatrixWorld(true);
  const kx=(n.knockX||0)*.45,kz=(n.knockZ||0)*.45;
  let pieces=[...collectPieces(n).values()].map(makePiece).filter(Boolean);
  if(!pieces.length){   // secours : un PNJ tombe toujours en morceaux
    let meshes=0,hidden=0;n.root.traverse(o=>{if(o.isMesh){meshes++;if(!o.visible)hidden++;}});
    console.warn('[PNJ] aucun maillage visible à la mort (maillages : '+meshes+', masqués : '+hidden+')');
    pieces=[...collectPieces(n,true).values()].map(makePiece).filter(Boolean);
    if(!pieces.length)pieces=fallbackPieces(n);
  }
  for(const piece of pieces){
    const p=piece.obj.position,ox=p.x-n.x,oz=p.z-n.z,h=Math.max(0,p.y-n.y);
    scene.add(piece.obj);
    debris.push(Object.assign(piece,{
      vx:kx+ox*2.5+rand(-2,2),vy:rand(2.5,5)+h*.7,vz:kz+oz*2.5+rand(-2,2),
      spin:new THREE.Vector3(rand(-7,7),rand(-7,7),rand(-7,7)),life:DEBRIS_LIFE,fading:false}));
  }
  console.info('[PNJ] débris :',debris.length,'pièces actives');
  while(debris.length>MAX_DEBRIS)disposePiece(debris.shift());
}
// Demi-dimensions, dans le repère du monde, de la boîte d'une pièce une fois tournée.
function extents(o){
  const e=_m.makeRotationFromQuaternion(o.obj.quaternion).elements,h=o.half,a=Math.abs;
  o.ex=a(e[0])*h.x+a(e[4])*h.y+a(e[8])*h.z;
  o.ey=a(e[1])*h.x+a(e[5])*h.y+a(e[9])*h.z;
  o.ez=a(e[2])*h.x+a(e[6])*h.y+a(e[10])*h.z;
}
const terrainTop=(x,z)=>{const L=cellL(Math.floor(x+HALF),Math.floor(z+HALF));return L>=1?L*P:0;};
function floorAt(x,z,r,bottom){
  let g=terrainTop(x,z);
  for(const b of bricksNear(x-r,z-r,x+r,z+r,_near)){
    const t=b.y+b.h;
    if(t>g&&t<=bottom+STEP&&x+r>b.x-b.w/2&&x-r<b.x+b.w/2&&z+r>b.z-b.d/2&&z-r<b.z+b.d/2)g=t;
  }
  if(window.BrickBuilder)g=BrickBuilder.groundHeight(x,bottom,z,g);
  return g;
}
function wallAt(x,z,r,y0,y1){
  if(terrainTop(x,z)>y0+STEP)return true;
  for(const b of bricksNear(x-r,z-r,x+r,z+r,_near)){
    if(b.y+b.h>y0+STEP&&b.y<y1&&x+r>b.x-b.w/2&&x-r<b.x+b.w/2&&z+r>b.z-b.d/2&&z-r<b.z+b.d/2)return true;
  }
  return false;
}
function stepPiece(o,dt){
  const p=o.obj.position,q=o.obj.quaternion,speed=o.spin.length();
  if(speed>.01)q.premultiply(_q.setFromAxisAngle(_ax.copy(o.spin).divideScalar(speed),speed*dt)).normalize();
  extents(o);
  const bottom=p.y-o.ey,r=Math.max(.08,Math.min(o.ex,o.ez)*.7);
  // murs : un axe à la fois, avec rebond (sans bloquer une pièce déjà coincée)
  const stuck=wallAt(p.x,p.z,r,bottom,p.y+o.ey);
  const nx=p.x+o.vx*dt;
  if(!stuck&&wallAt(nx+Math.sign(o.vx)*r,p.z,r,bottom,p.y+o.ey))o.vx*=-.35;else p.x=nx;
  const nz=p.z+o.vz*dt;
  if(!stuck&&wallAt(p.x,nz+Math.sign(o.vz)*r,r,bottom,p.y+o.ey))o.vz*=-.35;else p.z=nz;
  o.vy=Math.max(-30,o.vy-GRAVITY*dt);p.y+=o.vy*dt;
  const floor=floorAt(p.x,p.z,r,Math.max(bottom,p.y-o.ey));
  if(p.y-o.ey<=floor){
    p.y=floor+o.ey;
    if(o.vy<-3){o.vy*=-.3;o.vx*=.7;o.vz*=.7;o.spin.multiplyScalar(.6);}
    else{   // au sol : frottement, puis la pièce se couche à plat
      o.vy=0;const drag=Math.exp(-7*dt);o.vx*=drag;o.vz*=drag;o.spin.multiplyScalar(Math.exp(-10*dt));
      const e=_m.makeRotationFromQuaternion(q).elements;
      let best=0;for(const i of [4,8])if(Math.abs(e[i+1])>Math.abs(e[best+1]))best=i;
      _ax.set(e[best],e[best+1],e[best+2]);if(_ax.y<0)_ax.negate();
      _q.setFromUnitVectors(_ax,_up);
      q.premultiply(_q.slerp(new THREE.Quaternion(),Math.exp(-10*dt))).normalize();
      extents(o);p.y=floor+o.ey;
    }
  }
}
function updateDebris(dt){
  dt=Math.min(dt,.1);
  const steps=Math.max(1,Math.ceil(dt*60));
  for(let i=debris.length-1;i>=0;i--){
    const o=debris[i];o.life-=dt;
    if(o.life<=0){disposePiece(o);debris.splice(i,1);continue;}
    for(let s=0;s<steps;s++)stepPiece(o,dt/steps);
    if(o.life<FADE){   // transparence seulement pendant le fondu final
      for(const m of o.obj.children)for(const a of Array.isArray(m.material)?m.material:[m.material]){
        if(!o.fading){a.transparent=true;a.depthWrite=false;a.needsUpdate=true;}
        a.opacity=o.life/FADE;
      }
      o.fading=true;
    }
  }
}
// Inflige des dégâts : (x,z) = origine du coup (sert à la fuite) ; opt = {kx,kz,kt,launch} pour un choc plus violent (véhicule…).
function hurt(target,damage,x,z,opt){
  if(target.dead)return;
  opt=opt||{};
  target.hp=Math.max(0,(target.hp==null?3:target.hp)-damage);
  target.hitFlash=.34;
  const dx=target.x-x,dz=target.z-z,len=Math.hypot(dx,dz)||1;
  target.knockX=opt.kx!==undefined?opt.kx:dx/len*7;target.knockZ=opt.kz!==undefined?opt.kz:dz/len*7;target.knockTime=opt.kt||.22;
  if(opt.launch>0){target.vy=Math.max(target.vy,opt.launch);target.air=true;}
  target.flinch=1;target.wave=0;
  const away=Math.atan2(target.x-x,target.z-z);
  if(target.hp>0){
    startFlee(target,away,rand(6,9));   // blessé : il prend la fuite à toute vitesse
    for(const o of list)if(o!==target&&Math.hypot(o.x-target.x,o.z-target.z)<12&&o.state!=='flee')startFlee(o,Math.atan2(o.x-x,o.z-z),rand(2.5,4.5));   // les témoins s'enfuient aussi
  }
  if(target.hp<=0){
    target.dead=true;
    const idx=list.indexOf(target);if(idx>=0)list.splice(idx,1);
    // La figurine se démonte d'abord : un souci de butin ou de son ne doit pas la laisser debout.
    try{breakNpc(target);}catch(e){console.error('[PNJ] Démontage impossible :',e);}
    scene.remove(target.root);
    playNpcDeathSound(target.x,target.y,target.z);
    try{if(window.spawnStudDrop)window.spawnStudDrop(target.x,target.y,target.z,100+Math.floor(Math.random()*10)*100,{owner:'npc'});}catch(e){console.warn('[PNJ] Butin :',e);}
    try{window.dispatchEvent(new CustomEvent('npc:killed',{detail:{type:'pnj',x:target.x,y:target.y,z:target.z}}));}catch(e){}   // butin : géré par inventory.js (table « pnj » dans items.js)
    target.mats.forEach(m=>{try{m.dispose();}catch(e){}});
  }
}
function damageAt(x,z,damage=1,range=2.35){
  let target=null,best=range;
  for(const n of list){const d=Math.hypot(n.x-x,n.z-z);if(d<best){best=d;target=n;}}
  if(!target)return false;
  hurt(target,damage,x,z);
  return true;
}

// ---------- Objets physiques dangereux (véhicules…) ----------
// Une source renvoie des « dangers » : { center:Vector3, radius, speed, halfWidth, box:Box3 (repère local), toLocal(x,y,z,out), velocityAt(x,y,z)->[vx,vy,vz] }.
// vehicle.js fournit VehicleSystem.getHazards() ; d'autres systèmes peuvent s'enregistrer avec NPCs.addHazardSource(fn).
const hazardSources=[],_lp=new THREE.Vector3();
function collectHazards(){
  const out=[];
  try{if(window.VehicleSystem&&typeof VehicleSystem.getHazards==='function')out.push(...VehicleSystem.getHazards());}catch(e){}
  for(const f of hazardSources){try{out.push(...f());}catch(e){}}
  return out;
}
function hazardInteract(n,hazards,dt){
  for(const h of hazards){
    const rx=n.x-h.center.x,rz=n.z-h.center.z,dist=Math.hypot(rx,rz);
    if(dist>h.radius+16)continue;
    // Esquive de dernière seconde : seulement si le véhicule va VRAIMENT le percuter (dans son couloir, à moins d'~1 s du choc).
    // Un véhicule qui passe à côté, même vite, ne déclenche rien ; les PNJ fuient surtout quand quelqu'un est blessé (voir hurt).
    if(h.speed>6&&n.dodgeT<=0&&n.state!=='flee'){
      const vv=h.velocityAt(h.center.x,h.center.y,h.center.z),sp=Math.hypot(vv[0],vv[2])||1,dvx=vv[0]/sp,dvz=vv[2]/sp,
        along=rx*dvx+rz*dvz,lat=rx*dvz-rz*dvx,front=along-h.radius,tHit=front/sp;
      if(front>-.5&&tHit<1&&Math.abs(lat)<h.halfWidth+R+.6){
        const side=lat>=0?1:-1;
        n.dodgeDir=Math.atan2(dvz*side,-dvx*side);n.dodgeT=.9;
        startFlee(n,n.dodgeDir,1.1);
      }
    }
    // Contact avec le volume du véhicule (3 hauteurs du corps, marge = rayon du PNJ)
    if(dist>h.radius+R+1)continue;
    let inside=false;const m=R+.15,b=h.box;
    for(const dy of [.4,1.8,3.4]){
      h.toLocal(n.x,n.y+dy,n.z,_lp);
      if(_lp.x>b.min.x-m&&_lp.x<b.max.x+m&&_lp.y>b.min.y-.1&&_lp.y<b.max.y+.1&&_lp.z>b.min.z-m&&_lp.z<b.max.z+m){inside=true;break;}
    }
    if(!inside)continue;
    // Les dégâts ne dépendent QUE de la vitesse de l'objet au point de contact (pas de la marche du PNJ contre un objet immobile).
    const vv=h.velocityAt(n.x,n.y+1.5,n.z),rvx=vv[0],rvz=vv[2],rel=Math.hypot(rvx,rvz)+Math.max(0,-vv[1])*.5;
    if(rel>=2.5&&n.hazardCd<=0){
      // Dégâts selon la force du choc : lent = 1, vite = 2, pleine vitesse = mort (3 PV).
      const dmg=rel<5?1:rel<9?2:3,len=Math.hypot(rvx,rvz)||1;
      n.hazardCd=.6;
      hurt(n,dmg,h.center.x,h.center.z,{kx:rvx/len*Math.min(22,rel*.9),kz:rvz/len*Math.min(22,rel*.9),kt:.35,launch:Math.min(9,rel*.35)});
      if(n.dead)return;
    }else{   // contact doux : on est simplement repoussé hors du volume
      const l=Math.hypot(rx,rz)||1;
      const px=n.x+rx/l*5*dt,pz=n.z+rz/l*5*dt;if(walkable(px,n.y,pz,true)!==null){n.x=px;n.z=pz;}
    }
  }
}

function setEnabled(on){
  enabled=!!on;
  try{localStorage.setItem('brickworld.npc',enabled?'1':'0');}catch(e){}
  if(!enabled)clearAll();else{firstBatch=true;}
  const t=document.getElementById('npcToggle');if(t)t.checked=enabled;
}

window.NPCs={adopt:(fig,s)=>{if(!enabled)return false;adopt(fig,s);return fig;},update,damageAt,addHazardSource:f=>{if(typeof f==='function')hazardSources.push(f);},setEnabled,get enabled(){return enabled;},get count(){return list.length;}};

const toggle=document.getElementById('npcToggle');
if(toggle){toggle.checked=enabled;toggle.addEventListener('change',()=>setEnabled(toggle.checked));}

// On attend que les pièces LDraw du monde soient prêtes (le monde est reconstruit à ce moment), avec un délai maximal.
let go=()=>{if(started)return;started=true;lastSeed=seed;};
if(window.WorldParts&&WorldParts.ready){
  const t=setTimeout(go,4000);
  WorldParts.ready().then(()=>{clearTimeout(t);setTimeout(go,150);},()=>{clearTimeout(t);go();});
}else go();
})();
