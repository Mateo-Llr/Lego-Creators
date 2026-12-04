// npc.js — habitants (PNJ) qui se promènent tranquillement, chacun avec un style aléatoire.
// Dépend des globales du jeu : THREE, scene, cam, pl, R, HALF, P, cellL, ground, blocked.
// Les PNJ restent autour du joueur : ceux qui s'éloignent trop sont replacés (hors champ) près de lui.
(function(){
'use strict';
if(typeof THREE==='undefined'||typeof scene==='undefined'||typeof ground!=='function'||typeof blocked!=='function')return;

const MAX_NPC=8,SPAWN_MIN=14,SPAWN_MAX=44,LEASH=70,MIN_GAP=3;
const NPC_SKINS=[0xFAC80A,0xF6D7B3,0xBB805A,0xAA7D55,0x8B5A3C,0x7A4A2B];
const NPC_HAIRS=[0x1B2A34,0x352100,0x5F3109,0xD7BA8C,0xFAC80A,0xD67923,0xB40000,0x969696,0xFFFFFF,0x720012,0x441A91,0xFF9ECD,0x1E5AA8];
const rand=(a,b)=>a+Math.random()*(b-a),pick=a=>a[Math.floor(Math.random()*a.length)],chance=p=>Math.random()<p;
const K=(r,dt)=>1-Math.exp(-r*dt);
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));

// ---------- Population ----------
const list=[],_v=new THREE.Vector3();
let enabled=true,started=false,lastSeed=null,spawnCd=0,firstBatch=true;
try{if(localStorage.getItem('brickworld.npc')==='0')enabled=false;}catch(e){}

function onScreen(x,y,z){_v.set(x,y+2.4,z).project(cam);return _v.z<1&&Math.abs(_v.x)<1.12&&Math.abs(_v.y)<1.12;}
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
  for(let i=0;i<18;i++){
    const a=Math.random()*6.2832,d=rand(minD,SPAWN_MAX),x=pl.x+Math.cos(a)*d,z=pl.z+Math.sin(a)*d;
    const g=spotHeight(x,z);if(g===null)continue;
    if(!force&&onScreen(x,g,z))continue;
    if(list.some(o=>o!==self&&Math.hypot(o.x-x,o.z-z)<MIN_GAP))continue;
    if(pending.some(o=>Math.hypot(o.x-x,o.z-z)<MIN_GAP))continue;
    return {x,y:g,z};
  }
  return null;
}
function placeAt(n,s){
  n.x=s.x;n.y=n.vis=s.y;n.z=s.z;n.vy=0;n.h=n.th=Math.random()*6.2832;
  n.state='idle';n.timer=rand(.5,2.5);n.sp=0;n.stuck=0;n.turnLock=0;n.wave=0;n.waved=false;n.interest=chance(.6);
  n.root.position.set(n.x,n.y,n.z);n.root.rotation.y=n.h;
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
  window.createNpcFigure({skinColor:pick(NPC_SKINS),hairColor:pick(NPC_HAIRS)}).then(fig=>{
    if(!enabled||reservation.generation!==spawnGeneration){fig.mats.forEach(m=>m.dispose());return;}
    const n=Object.assign(fig,{x:0,y:0,z:0,vy:0,vis:0,h:0,th:0,sp:0,pace:rand(1.5,2.5),state:'idle',timer:0,phase:Math.random()*6.28,
      lean:0,stuck:0,turnLock:0,wave:0,waveK:0,waved:false,interest:true,t:Math.random()*10});
    n.upperBaseY=n.upper.position.y;
    placeAt(n,s);scene.add(n.root);list.push(n);
  }).catch(error=>console.warn('[PNJ] Chargement de la figurine LEGO impossible :',error)).finally(()=>{
    const index=pending.indexOf(reservation);if(index>=0)pending.splice(index,1);
  });
  return true;
}
function clearAll(){
  spawnGeneration++;pending.length=0;
  list.forEach(n=>{scene.remove(n.root);n.mats.forEach(m=>m.dispose());});list.length=0;
}

function walkable(x,y,z){   // hauteur du sol si le PNJ peut s'y tenir (pas d'eau, pas d'obstacle, pas de chute), sinon null
  const x0=Math.floor(x-R+HALF),x1=Math.floor(x+R+HALF),z0=Math.floor(z-R+HALF),z1=Math.floor(z+R+HALF);
  for(let ix=x0;ix<=x1;ix++)for(let iz=z0;iz<=z1;iz++)if(cellL(ix,iz)<1)return null;
  if(blocked(x,y,z))return null;
  const g=ground(x,y,z);
  return y-g>1.05?null:g;
}
function startIdle(n){n.state='idle';n.timer=rand(1.5,4.5);n.interest=chance(.6);n.waved=false;}
function startWalk(n,away){
  n.state='walk';n.timer=rand(4,10);n.pace=rand(1.5,2.5);
  n.th=away!==undefined?away:n.h+rand(-1.6,1.6);
}

function updateNpc(n,dt){
  n.t+=dt;
  const dxp=pl.x-n.x,dzp=pl.z-n.z,dp=Math.hypot(dxp,dzp);
  n.timer-=dt;n.turnLock-=dt;
  let target=0;

  if(n.state==='idle'){
    if(dp<8&&n.interest){   // curieux : se tourne vers le joueur et lui fait coucou
      n.th=Math.atan2(dxp,dzp);
      if(!n.waved&&dp<7&&n.timer<2.6){n.wave=1.8;n.waved=true;}
    }
    if(n.timer<=0&&n.wave<=0)startWalk(n);
  }else{
    target=n.pace;
    n.th+=rand(-1,1)*dt*.9;   // flânerie : le cap dérive doucement
    if(dp<1.8){startIdle(n);n.timer=rand(.8,1.8);n.interest=true;}   // ne bouscule jamais le joueur
    else if(n.timer<=0)startIdle(n);
  }
  n.wave=Math.max(0,n.wave-dt);

  // cap : rotation douce vers le cap voulu
  n.h+=wrap(n.th-n.h)*K(n.state==='walk'?4:6,dt);

  // vitesse et pas
  n.sp+=(target-n.sp)*K(6,dt);
  if(n.sp>.05){
    const nx=n.x+Math.sin(n.h)*n.sp*dt,nz=n.z+Math.cos(n.h)*n.sp*dt;
    let ok=walkable(nx,n.y,nz)!==null;
    if(ok)for(const o of list)if(o!==n&&Math.hypot(o.x-nx,o.z-nz)<1.7&&Math.hypot(o.x-nx,o.z-nz)<Math.hypot(o.x-n.x,o.z-n.z)){ok=false;break;}   // se croisent sans se traverser
    if(ok){n.x=nx;n.z=nz;}
    else if(n.turnLock<=0){   // obstacle : demi-tour (ou pause) dans une direction un peu aléatoire
      n.turnLock=.5;n.sp*=.3;
      if(chance(.35))startIdle(n);else startWalk(n,n.h+Math.PI+rand(-1,1));
    }
  }

  // sol : marche, chute
  const g=ground(n.x,n.y,n.z);
  if(g>=n.y){n.y=g;n.vy=0;}
  else{n.vy=Math.max(n.vy-40*dt,-30);n.y=Math.max(g,n.y+n.vy*dt);if(n.y<=g)n.vy=0;}
  n.vis+=(n.y-n.vis)*K(14,dt);

  // coincé (brique posée dessus, arbre apparu…) : on le replace discrètement
  if(blocked(n.x,n.y,n.z)){n.stuck+=dt;}else n.stuck=0;

  // animation procédurale
  n.phase+=n.sp*dt*1.8;
  const amp=.55*Math.min(1,n.sp/1.8),sw=Math.sin(n.phase)*amp;
  if(n.uAL)n.uAL.value=sw*.62;
  if(n.uAR)n.uAR.value=-sw*.62;
  n.waveK+=((n.wave>0?1:0)-n.waveK)*K(9,dt);
  if(n.arms[0]){
    n.arms[0].rotation.x=-sw*.85*(1-n.waveK)-1.2*n.waveK;
    n.arms[0].rotation.z=-.4*n.waveK;
  }
  if(n.arms[1]){
    n.arms[1].rotation.x=sw*.85*(1-n.waveK)-2.7*n.waveK;
    n.arms[1].rotation.z=Math.sin(n.t*11)*.35*n.waveK;
  }
  const idleBreath=Math.sin(n.t*1.9)*.03*(1-Math.min(1,n.sp));
  if(n.arms[0])n.arms[0].rotation.z-=idleBreath;
  n.lean+=((n.sp*.012)-n.lean)*K(8,dt);
  if(n.upper){
    n.upper.rotation.x=n.lean;
    n.upper.position.y=n.upperBaseY+Math.abs(Math.sin(n.phase))*.06*Math.min(1,n.sp/1.8)+idleBreath*.3;
  }

  n.root.position.set(n.x,n.vis,n.z);
  n.root.rotation.y=n.h;
}

function update(dt){
  if(!started||!enabled)return;
  if(lastSeed!==seed){clearAll();lastSeed=seed;firstBatch=true;}   // nouveau monde : nouveaux habitants
  spawnCd-=dt;
  if(list.length+pending.length<MAX_NPC&&(firstBatch||spawnCd<=0)){
    if(!spawn(firstBatch))spawnCd=.4;else spawnCd=firstBatch ? .15 : 1.2;
    if(list.length+pending.length>=MAX_NPC)firstBatch=false;
  }
  for(let i=0;i<list.length;i++){
    const n=list[i];
    updateNpc(n,dt);
    const far=Math.hypot(n.x-pl.x,n.z-pl.z)>LEASH;
    if(far||n.stuck>1){
      const s=findSpot(n,SPAWN_MIN,false)||(n.stuck>3?findSpot(n,SPAWN_MIN,true):null);   // hors champ si possible
      if(s)placeAt(n,s);
    }
  }
}

function setEnabled(on){
  enabled=!!on;
  try{localStorage.setItem('brickworld.npc',enabled?'1':'0');}catch(e){}
  if(!enabled)clearAll();else{firstBatch=true;}
  const t=document.getElementById('npcToggle');if(t)t.checked=enabled;
}

window.NPCs={update,setEnabled,get enabled(){return enabled;},get count(){return list.length;}};

const toggle=document.getElementById('npcToggle');
if(toggle){toggle.checked=enabled;toggle.addEventListener('change',()=>setEnabled(toggle.checked));}

// On attend que les pièces LDraw du monde soient prêtes (le monde est reconstruit à ce moment), avec un délai maximal.
let go=()=>{if(started)return;started=true;lastSeed=seed;};
if(window.WorldParts&&WorldParts.ready){
  const t=setTimeout(go,4000);
  WorldParts.ready().then(()=>{clearTimeout(t);setTimeout(go,150);},()=>{clearTimeout(t);go();});
}else go();
})();
