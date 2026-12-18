// Pilotage des VAISSEAUX SPATIAUX construits par le joueur.
// Tout assemblage relié à une pièce portant le trait « spaceship » (par défaut la 4868, voir part-traits.js) devient pilotable :
//   E près du vaisseau  → on s'installe aux commandes ; E de nouveau → on descend (le vaisseau doit être posé, ou presque).
//   Z / ↑  avancer      S / ↓  reculer / freiner      Q / ←  D / →  pivoter (le vaisseau s'incline dans les virages)
//   Espace  monter      Maj  descendre (la descente ralentit à l'approche du sol : atterrissage en douceur)
// Le vaisseau flotte : pas de gravité, il garde son altitude quand on lâche les commandes, ondule très légèrement et se maintient un peu
// au-dessus du sol. C'est un vrai corps rigide (RigidBody de part-builder.js) : il entre en collision avec le relief, les briques et les
// pièces posées. Les pièces retournent dans le système de pose à la sortie.
//
// À charger APRÈS vehicle.js (et part-traits.js) et AVANT interaction.js : ce module remplace window.VehicleSystem par une version
// enrichie (mêmes méthodes : toggle, enter, exit, canEnter, update, applyDriverPose, getHazards, cameraLead, isDriving, getSpec).
// Les voitures continuent de fonctionner exactement comme avant : le vaisseau n'est choisi que si une pièce « spaceship » est à portée.
//
// Réglages par pièce (part-traits.js) :  '4868*':{spaceship:true}   ou   {spaceship:{speed:30, seat:[gauche,haut,avant]}}
//   speed = vitesse de pointe (u/s) ; seat = décalage du siège par rapport au siège par défaut (tenons, repère du pilote).
(()=>{
  'use strict';
  const Base=window.VehicleSystem;
  if(!Base){console.warn('[Vaisseau] vehicle.js absent : charger spaceship.js après vehicle.js.');return;}
  const traitsOf=o=>window.PartTraits?PartTraits.get(o):{};
  const shipTrait=o=>traitsOf(o).spaceship;
  const isShipCore=o=>!!shipTrait(o);

  const UPV=new THREE.Vector3(0,1,0);
  const TUNE={
    reach:4,            // distance maxi (joueur → pièce du vaisseau) pour monter
    hover:.9,           // hauteur de flottaison au-dessus du sol quand on ne touche à rien
    exitAlt:3.5,        // altitude maxi pour descendre du vaisseau
    ceiling:170,        // plafond
    climbRatio:.5,      // vitesse verticale = ratio × vitesse de pointe
    reverseRatio:.4,
    glide:.5,           // freinage naturel (1/s) quand on lâche Z
    lateralDamp:2.4,    // amortissement du glissement latéral (1/s)
    vertAccel:22,
    attitudeGain:7,     // rappel de l'assiette vers l'assiette voulue
    attitudeRate:14,    // vivacité de la rotation (1/s)
    maxSpin:3.2
  };
  const SIT_LIFT=.23,LEG_SIT=-Math.PI/2;
  const S={driving:false,root:null,objects:[],body:null,comLocal:new THREE.Vector3(),fwdLocal:[0,0,1],leftLocal:new THREE.Vector3(1,0,0),
    qBase:new THREE.Quaternion(),seatHip:null,hitBox:null,spec:null,
    heading:0,fwdS:0,yawS:0,vS:0,alt:99,t:0,camHold:0,lastYaw:0,msgT:0,prevDist:null,exitMsg:0,
    ctl:{fwdIn:0,vIn:0,fh:[0,0,1],lh:[1,0,0],qT:[0,0,0,1],top:26,rev:10,accel:24,climb:12},
    locCache:null,locAt:0};
  const hint=document.getElementById('vehicleHint');
  const message=(text,show=true)=>{if(!hint)return;hint.textContent=text;hint.hidden=!show;};
  const CONTROLS='Vaisseau : Z/S avancer · Q/D pivoter · Espace monter · Maj descendre · E descendre';
  const clamp=(v,lo,hi)=>v<lo?lo:v>hi?hi:v;
  const angDiff=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
  const boxOf=o=>{o.updateWorldMatrix(true,true);return new THREE.Box3().setFromObject(o);};
  const getPlaced=()=>window.BrickBuilder&&BrickBuilder.getPlacedObjects?BrickBuilder.getPlacedObjects():[];
  const _p=new THREE.Vector3(),_v1=new THREE.Vector3();

  // ---------- quaternions [x,y,z,w] ----------
  const qMul=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
  const qAxis=(ax,ang)=>{const s=Math.sin(ang/2);return [ax[0]*s,ax[1]*s,ax[2]*s,Math.cos(ang/2)];};

  // ---------- localisation du vaisseau ----------
  // Renvoie {candidate:{core,members}} si un vaisseau est à portée, {message} s'il y a une pièce « vaisseau » à portée mais pas de quoi voler,
  // {} sinon. Le résultat est mis en cache 200 ms (interaction.js peut interroger canEnter à chaque image).
  function computeLocate(){
    const cores=getPlaced().filter(o=>o.parent===scene&&isShipCore(o));
    if(!cores.length)return {};
    const here=new THREE.Vector3(pl.x,pl.y,pl.z);
    const seen=new Set();let best=null,bestD=Infinity,tooSmall=false;
    for(const core of cores){
      if(seen.has(core)||boxOf(core).distanceToPoint(here)>60)continue;
      let members=window.BrickBuilder&&BrickBuilder.getConnectedParts?BrickBuilder.getConnectedParts(core).slice():[core];
      members=members.filter(o=>o.parent===scene);
      if(!members.includes(core))members.push(core);
      members.forEach(m=>seen.add(m));
      let d=Infinity;members.forEach(m=>{d=Math.min(d,boxOf(m).distanceToPoint(here));});
      if(d>TUNE.reach)continue;
      if(members.length<2){tooSmall=true;continue;}
      if(d<bestD){bestD=d;best={core,members};}
    }
    if(best)return {candidate:best};
    return tooSmall?{message:'Construis un vaisseau autour de la pièce 4868 : relie-lui d\u2019autres pièces.'}:{};
  }
  function locateShip(fresh){
    const now=performance.now();
    if(!fresh&&S.locCache&&now-S.locAt<200)return S.locCache;
    let r={};try{r=computeLocate();}catch(e){console.warn('[Vaisseau] localisation impossible :',e);}
    S.locCache=r;S.locAt=now;return r;
  }

  // ---------- sol ----------
  function groundAt(world,x,y,z){
    try{if(world&&typeof world.floor==='function'){const f=world.floor(x,y,z);if(Number.isFinite(f))return f;}}catch(_){}
    if(typeof cellL==='function'&&typeof HALF!=='undefined'&&typeof P!=='undefined'){const L=cellL(Math.floor(x+HALF),Math.floor(z+HALF));return L>=1?L*P:0;}
    return 0;
  }
  // Garde au sol : le point le plus bas de la boîte du vaisseau (4 coins + centre du dessous) par rapport au sol sous lui.
  function altitude(){
    const root=S.root,hb=S.hitBox;if(!root||!hb)return 99;
    const world=BrickBuilder.getWorld();root.updateMatrixWorld(true);
    const cx=(hb.min.x+hb.max.x)/2,cz=(hb.min.z+hb.max.z)/2;
    let alt=Infinity;
    [[hb.min.x,hb.min.z],[hb.max.x,hb.min.z],[hb.min.x,hb.max.z],[hb.max.x,hb.max.z],[cx,cz]].forEach(([x,z])=>{
      _p.set(x,hb.min.y,z);root.localToWorld(_p);
      alt=Math.min(alt,_p.y-groundAt(world,_p.x,_p.y+.3,_p.z));
    });
    return Number.isFinite(alt)?alt:99;
  }

  // ---------- construction ----------
  function buildShip(found){
    const members=found.members.filter(o=>o.parent===scene);
    if(members.length<2||!window.BrickBuilder||!BrickBuilder.describeBody||!BrickBuilder.getWorld||!BrickBuilder.RigidBody)return false;
    const core=found.core;
    const bounds=new THREE.Box3();members.forEach(o=>bounds.union(boxOf(o)));
    if(bounds.isEmpty())return false;
    const size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
    const description=BrickBuilder.describeBody(members,members);
    const coreBox=boxOf(core),coreC=coreBox.getCenter(new THREE.Vector3()),coreSize=coreBox.getSize(new THREE.Vector3());

    // Avant du vaisseau (axe X ou Z de sa construction) : l'axe le plus long ; le nez est du côté du cockpit (la 4868), sinon du côté où l'on regarde.
    const view=typeof yaw==='number'?new THREE.Vector3(-Math.sin(yaw),0,-Math.cos(yaw)):new THREE.Vector3(0,0,1);
    const com=description.com,toCore=coreC.clone().sub(com);
    let axis;
    if(size.x>size.z*1.15)axis='x';else if(size.z>size.x*1.15)axis='z';else axis=Math.abs(view.x)>Math.abs(view.z)?'x':'z';
    let sign=Math.abs(toCore[axis])>.5?Math.sign(toCore[axis]):Math.sign(view[axis])||1;
    const f=new THREE.Vector3(axis==='x'?sign:0,0,axis==='z'?sign:0);
    S.fwdLocal=[f.x,0,f.z];
    const left=new THREE.Vector3().crossVectors(UPV,f).normalize();
    S.leftLocal.copy(left);
    S.qBase.setFromRotationMatrix(new THREE.Matrix4().makeBasis(left,UPV.clone(),f.clone()));

    const root=new THREE.Group();root.name='BrickWorldSpaceship';root.userData.isVehicle=true;root.userData.isSpaceship=true;
    root.position.copy(center);scene.add(root);scene.updateMatrixWorld(true);
    members.forEach(o=>root.attach(o));root.updateMatrixWorld(true);

    const rootInv=root.matrixWorld.clone().invert();
    const hitBox=new THREE.Box3().makeEmpty();
    members.forEach(o=>{const wb=boxOf(o);for(let ix=0;ix<2;ix++)for(let iy=0;iy<2;iy++)for(let iz=0;iz<2;iz++)
      hitBox.expandByPoint(new THREE.Vector3(ix?wb.max.x:wb.min.x,iy?wb.max.y:wb.min.y,iz?wb.max.z:wb.min.z).applyMatrix4(rootInv));});
    S.hitBox=hitBox;

    // Siège : sur le dessus d'une pièce basse, à l'intérieur (au pied) d'une pièce haute (verrière), au centre de la 4868 ; décalable par la fiche.
    const seat=coreC.clone();seat.y=(coreSize.y<.7?coreBox.max.y:coreBox.min.y)+SIT_LIFT;
    root.worldToLocal(seat);
    const tr=shipTrait(core),off=tr&&tr.seat;
    if(Array.isArray(off)&&off.length===3)seat.addScaledVector(left,Number(off[0])||0).addScaledVector(UPV,Number(off[1])||0).addScaledVector(f,Number(off[2])||0);
    S.seatHip=seat;

    // Performances : plus le vaisseau est grand, plus il est lent et lourd à manœuvrer.
    const span=Math.hypot(size.x,size.z),top=clamp(Number(tr&&tr.speed)||(30-span*.35),12,45);
    S.ctl.top=top;S.ctl.rev=top*TUNE.reverseRatio;S.ctl.accel=top*.9;S.ctl.climb=Math.max(6,top*TUNE.climbRatio);S.turn=clamp(2-span*.04,.9,1.9);

    S.comLocal.copy(root.worldToLocal(com.clone()));
    S.body=BrickBuilder.RigidBody.create({position:[com.x,com.y,com.z],mass:description.mass,inertia:description.inertia,points:description.points.map(p=>p.slice()),
      friction:.25,restitution:.05,gravity:0,noSleep:true});
    S.root=root;S.objects=members;
    S.spec={topSpeed:top,topReverse:S.ctl.rev,mass:S.body.mass,downK:0,spaceship:true};
    if(BrickBuilder.setDynamic)BrickBuilder.setDynamic(members,true);
    return true;
  }

  // ---------- entrée / sortie ----------
  function enterShip(found){
    if(S.driving)return true;
    if(!buildShip(found)){message('Impossible de regrouper les pièces du vaisseau. Vérifie leurs connexions.');return false;}
    S.driving=true;S.heading=0;S.fwdS=S.yawS=S.vS=0;S.camHold=0;S.t=0;S.msgT=0;S.alt=altitude();
    S.lastYaw=typeof yaw==='number'?yaw:0;
    S.prevDist=typeof dist==='number'?dist:null;
    if(typeof dist==='number'){const sz=S.hitBox.getSize(new THREE.Vector3());dist=Math.max(dist,Math.min(30,9+Math.hypot(sz.x,sz.z)*.9));}
    syncRoot();
    message(CONTROLS);
    return true;
  }

  const quat=new THREE.Quaternion(),offset=new THREE.Vector3();
  function syncRoot(){
    const b=S.body,root=S.root;
    quat.set(b.q[0],b.q[1],b.q[2],b.q[3]);root.quaternion.copy(quat);
    offset.copy(S.comLocal).applyQuaternion(quat);
    root.position.set(b.pos[0]-offset.x,b.pos[1]-offset.y,b.pos[2]-offset.z);
    root.updateMatrixWorld(true);
  }

  function exitShip(force){
    if(!S.driving)return false;
    const RB=BrickBuilder.RigidBody,b=S.body,root=S.root,objects=S.objects;
    if(!force&&S.alt>TUNE.exitAlt){
      message('Pose le vaisseau pour en descendre (Maj : descendre).');
      S.exitMsg=2.2;return false;
    }
    // Remise à plat (seul le cap est conservé), puis le vaisseau se pose exactement sur le sol : les pièces redeviennent des pièces posées.
    const nose=RB.mulMV(RB.toMatrix(b.q),S.fwdLocal),a=Math.atan2(nose[0],nose[2])-Math.atan2(S.fwdLocal[0],S.fwdLocal[2]);
    b.q=[0,Math.sin(a/2),0,Math.cos(a/2)];b.v=[0,0,0];b.w=[0,0,0];RB.updateFrame(b);syncRoot();
    const gap=altitude();if(gap>.02&&gap<TUNE.exitAlt+1){b.pos[1]-=gap-.02;syncRoot();}
    // Le pilote descend côté gauche, à côté de la coque.
    let out=null;
    if(S.seatHip&&S.hitBox){
      const hc=S.hitBox.getCenter(new THREE.Vector3()),sz=S.hitBox.getSize(new THREE.Vector3()),l=S.leftLocal;
      const half=.5*(Math.abs(l.x)*sz.x+Math.abs(l.y)*sz.y+Math.abs(l.z)*sz.z),lc=S.seatHip.clone().sub(hc).dot(l);
      out=root.localToWorld(S.seatHip.clone().addScaledVector(l,Math.max(1.2,half-lc+1.1)));
    }
    const world=BrickBuilder.getWorld();
    if(typeof arms!=='undefined')arms.forEach(m=>{if(m&&m.quaternion)m.quaternion.identity();});
    if(typeof upperBody!=='undefined'){upperBody.rotation.set(0,0,0);upperBody.position.set(0,.25,0);}
    root.updateMatrixWorld(true);
    objects.forEach(o=>scene.attach(o));
    if(root.parent)root.parent.remove(root);
    S.driving=false;S.root=null;S.objects=[];S.body=null;S.seatHip=null;S.hitBox=null;S.spec=null;S.locCache=null;
    if(S.prevDist!==null&&typeof dist==='number')dist=S.prevDist;
    vel.x=vel.z=0;pl.vy=0;
    try{   // pilote debout, cap conservé
      _v1.set(0,0,1).applyQuaternion(fig.quaternion);
      const heading=Math.hypot(_v1.x,_v1.z)>1e-3?Math.atan2(_v1.x,_v1.z):0;
      fig.quaternion.setFromAxisAngle(UPV,heading);fig.scale.set(1,1,1);
      if(typeof legs!=='undefined'&&legs.length>=2){legs[0].rotation.x=0;legs[1].rotation.x=0;}
      const U=window.__brickLegAnimationUniforms;if(U){U.uAL.value=0;U.uAR.value=0;}
      fig.updateMatrixWorld(true);
    }catch(_){}
    if(out){pl.x=out.x;pl.z=out.z;const g=groundAt(world,out.x,out.y+.5,out.z);pl.y=Number.isFinite(g)&&g<=out.y+1?g+.05:out.y+.6;}
    if(window.BrickBuilder){if(BrickBuilder.setDynamic)BrickBuilder.setDynamic(objects,false);if(BrickBuilder.settle)BrickBuilder.settle();}
    message('',false);
    return true;
  }

  // ---------- physique : appelée à chaque sous-pas par RigidBody.step ----------
  function hook(b,h){
    const c=S.ctl,q=b.q;
    // 1) assiette : on rappelle le corps vers l'orientation voulue (cap + inclinaison), sans jamais le laisser basculer
    const qT=c.qT,cj=[-q[0],-q[1],-q[2],q[3]];
    let e=qMul(qT,cj);if(e[3]<0)e=[-e[0],-e[1],-e[2],-e[3]];
    let wx=2*TUNE.attitudeGain*e[0],wy=2*TUNE.attitudeGain*e[1],wz=2*TUNE.attitudeGain*e[2];
    const m=Math.hypot(wx,wy,wz);if(m>TUNE.maxSpin){const s=TUNE.maxSpin/m;wx*=s;wy*=s;wz*=s;}
    const k=1-Math.exp(-h*TUNE.attitudeRate);
    b.w[0]+=(wx-b.w[0])*k;b.w[1]+=(wy-b.w[1])*k;b.w[2]+=(wz-b.w[2])*k;
    // 2) vitesse horizontale : poussée le long du cap, glissement latéral vite amorti, glissade douce quand on lâche tout
    const fh=c.fh,lh=c.lh;
    let vF=b.v[0]*fh[0]+b.v[2]*fh[2],vL=b.v[0]*lh[0]+b.v[2]*lh[2];
    if(c.fwdIn!==0){const target=c.fwdIn>0?c.top:-c.rev,a=c.accel*h;vF+=clamp(target-vF,-a*1.4,a);}
    else vF*=Math.exp(-TUNE.glide*h);
    vL*=Math.exp(-TUNE.lateralDamp*h);
    b.v[0]=fh[0]*vF+lh[0]*vL;b.v[2]=fh[2]*vF+lh[2]*vL;
    // 3) vitesse verticale : montée / descente (ralentie près du sol), sinon vol stationnaire avec une très légère ondulation
    let vyT;
    if(c.vIn>.05)vyT=c.vIn*c.climb;
    else if(c.vIn<-.05)vyT=Math.max(c.vIn*c.climb,-(.7+Math.max(0,c.alt)*1.6));
    else vyT=c.alt<TUNE.hover?(TUNE.hover-c.alt)*2.5:Math.sin(S.t*1.6)*.07;
    if(b.pos[1]>TUNE.ceiling&&vyT>0)vyT=0;
    const ay=TUNE.vertAccel*h;b.v[1]+=clamp(vyT-b.v[1],-ay,ay);
  }

  function update(dt){
    updateExhaust(dt);
    if(!S.driving||!S.root||!S.body)return;
    const b=S.body,RB=BrickBuilder.RigidBody,c=S.ctl;
    S.t+=dt;
    const fwdIn=(k.z||k.w||k.arrowup?1:0)-(k.s||k.arrowdown?1:0);
    const yawIn=(k.d||k.arrowright?1:0)-(k.q||k.arrowleft?1:0);
    const vIn=(k[' ']?1:0)-(k.shift?1:0);
    c.fwdIn=fwdIn;c.vIn=vIn;
    S.fwdS+=(fwdIn-S.fwdS)*Math.min(1,dt*6);S.yawS+=(yawIn-S.yawS)*Math.min(1,dt*5);S.vS+=(vIn-S.vS)*Math.min(1,dt*6);
    S.alt=altitude();c.alt=S.alt;
    // cap : tourner à droite (D) fait décroître l'angle (sens trigonométrique autour de Y)
    S.heading-=S.yawS*S.turn*dt;
    const f0=S.fwdLocal,cs=Math.cos(S.heading),sn=Math.sin(S.heading);
    c.fh=[f0[0]*cs+f0[2]*sn,0,-f0[0]*sn+f0[2]*cs];c.lh=[c.fh[2],0,-c.fh[0]];
    // inclinaison : nez vers le bas en accélérant, vers le haut en montant, penché dans les virages ; effacée près du sol (la coque ne racle pas)
    const speedH=Math.hypot(b.v[0],b.v[2]),frac=clamp(speedH/c.top,0,1),ground=clamp((S.alt-.3)/1.5,0,1);
    const pitchA=clamp(.13*S.fwdS-.018*b.v[1],-.35,.3)*ground,rollA=clamp(.5*S.yawS*(.35+.65*frac),-.5,.5)*ground;
    const l0=[f0[2],0,-f0[0]];
    c.qT=qMul(qAxis([0,1,0],S.heading),qMul(qAxis(l0,pitchA),qAxis(f0,rollA)));
    heightGuard();

    const total=Math.min(.05,Math.max(0,dt)),steps=Math.min(8,Math.max(1,Math.ceil(total*120),Math.ceil(speedH*total/.12))),h=total/steps,world=BrickBuilder.getWorld();
    for(let i=0;i<steps;i++)RB.step(b,h,world,hook);
    if(!Number.isFinite(b.pos[0]+b.pos[1]+b.pos[2]+b.q[0]+b.q[3])){exitShip(true);return;}   // garde-fou : jamais de NaN dans la scène
    if(b.pos[1]<-30){b.pos[1]=20;b.v=[0,0,0];b.w=[0,0,0];}
    syncRoot();

    // caméra de poursuite : se place doucement derrière le vaisseau, s'efface un instant si le joueur la manipule
    if(typeof yaw==='number'){
      if(Math.abs(angDiff(yaw,S.lastYaw))>1e-4)S.camHold=1.4;
      S.camHold=Math.max(0,S.camHold-dt);
      if(!S.camHold){
        const nose=RB.mulMV(b.R,S.fwdLocal);
        if(Math.hypot(nose[0],nose[2])>.2)yaw+=angDiff(Math.atan2(-nose[0],-nose[2]),yaw)*(1-Math.exp(-1.6*dt));
      }
      S.lastYaw=yaw;
    }
    emitExhaust(dt,b,fwdIn,vIn);
    // bandeau d'information (4 fois par seconde)
    S.exitMsg=Math.max(0,S.exitMsg-dt);S.msgT-=dt;
    if(S.msgT<=0&&!S.exitMsg){S.msgT=.25;message(CONTROLS+'  —  alt. '+Math.max(0,S.alt).toFixed(0)+' · vitesse '+speedH.toFixed(0));}
  }
  // Le vaisseau ne dépasse jamais son plafond, même poussé par une collision.
  function heightGuard(){const b=S.body;if(b.pos[1]>TUNE.ceiling+4){b.pos[1]=TUNE.ceiling+4;if(b.v[1]>0)b.v[1]=0;}}

  // ---------- réacteurs ----------
  const FX=[];let fxGeo=null,emitT=0;
  function emitParticle(pos,v,life,size){
    if(!fxGeo){
      fxGeo=new THREE.BoxGeometry(1,1,1);
      for(let i=0;i<48;i++){
        const m=new THREE.Mesh(fxGeo,new THREE.MeshBasicMaterial({color:0x8fdcff,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}));
        m.visible=false;m.frustumCulled=false;m.raycast=()=>{};scene.add(m);FX.push({m,life:0,max:1,v:new THREE.Vector3(),size:.3});
      }
    }
    const p=FX.find(q=>q.life<=0);if(!p)return;
    p.life=p.max=life;p.size=size;p.v.copy(v);p.m.position.copy(pos);p.m.visible=true;p.m.scale.setScalar(size);
    p.m.material.color.setHex(0xa8e4ff);
  }
  function emitExhaust(dt,b,fwdIn,vIn){
    emitT-=dt;if(emitT>0)return;
    const thrust=fwdIn>0||vIn>0;emitT=thrust?.025:.12;
    const hb=S.hitBox,root=S.root;if(!hb||!root)return;
    const f=S.fwdLocal,c=hb.getCenter(new THREE.Vector3()),sz=hb.getSize(new THREE.Vector3());
    const half=.5*(Math.abs(f[0])*sz.x+Math.abs(f[2])*sz.z);
    const l=S.leftLocal,lat=(Math.random()-.5)*.5*(Math.abs(l.x)*sz.x+Math.abs(l.z)*sz.z);
    _p.set(c.x-f[0]*(half+.05)+l.x*lat,hb.min.y+(sz.y*.3),c.z-f[2]*(half+.05)+l.z*lat);root.localToWorld(_p);
    const nose=BrickBuilder.RigidBody.mulMV(b.R,f);
    const v=new THREE.Vector3(b.v[0]*.4-nose[0]*(thrust?7:2),b.v[1]*.4-nose[1]*(thrust?7:2)-(vIn>0?4:0),b.v[2]*.4-nose[2]*(thrust?7:2));
    v.x+=(Math.random()-.5)*1.2;v.y+=(Math.random()-.5)*1.2;v.z+=(Math.random()-.5)*1.2;
    emitParticle(_p,v,thrust?.4:.28,thrust?.42:.22);
  }
  function updateExhaust(dt){
    FX.forEach(p=>{
      if(p.life<=0)return;p.life-=dt;
      if(p.life<=0){p.m.visible=false;return;}
      const a=p.life/p.max;p.m.position.addScaledVector(p.v,dt);
      p.m.scale.setScalar(p.size*(.4+a*.9));p.m.material.opacity=a*.85;
      p.m.material.color.setHex(a>.55?0xa8e4ff:0xffa24d);
    });
  }

  // ---------- pilote ----------
  const _q=new THREE.Quaternion();
  function applyDriverPose(){
    if(!S.driving||!S.root||!S.seatHip)return;
    const root=S.root;root.updateMatrixWorld(true);
    const dims=characterDimensions(),hipH=dims.hip!==undefined?dims.hip:1.45;
    fig.quaternion.copy(root.quaternion).multiply(S.qBase);fig.scale.set(1,1,1);
    const hipW=root.localToWorld(S.seatHip.clone());
    _v1.set(0,1,0).applyQuaternion(fig.quaternion);
    fig.position.copy(hipW).addScaledVector(_v1,-hipH);
    pl.x=fig.position.x;pl.y=fig.position.y-dims.offset;pl.z=fig.position.z;pl.vy=0;vel.x=vel.z=0;
    if(typeof legs!=='undefined'&&legs.length>=2){legs[0].rotation.x=LEG_SIT;legs[1].rotation.x=LEG_SIT;}
    const U=window.__brickLegAnimationUniforms;if(U){U.uAL.value=LEG_SIT;U.uAR.value=LEG_SIT;}
    if(typeof upperBody!=='undefined'){upperBody.rotation.set(0,0,0);upperBody.position.set(0,.25,0);}
    // mains tendues vers les manettes ; les bras suivent un peu le pilotage (virage, montée)
    if(typeof arms!=='undefined'&&arms.length>=2){
      const sway=clamp(S.yawS*.12,-.15,.15),lift=clamp(S.vS*.1,-.12,.12);
      arms[0].rotation.set(-1.2+lift,0,sway);arms[1].rotation.set(-1.2+lift,0,sway);
    }
    fig.updateMatrixWorld(true);
  }

  // ---------- danger pour les PNJ (uniquement tout près du sol) ----------
  const hz={center:new THREE.Vector3(),radius:1,halfWidth:1,speed:0,box:null,inv:new THREE.Matrix4(),
    toLocal(x,y,z,out){return out.set(x,y,z).applyMatrix4(this.inv);},
    velocityAt(x,y,z){const b=S.body;return b?BrickBuilder.RigidBody.pointVelocity(b,[x-b.pos[0],y-b.pos[1],z-b.pos[2]]):[0,0,0];}};
  function getHazards(){
    const b=S.body,root=S.root;
    if(!S.driving||!b||!root||!S.hitBox||S.alt>2.5)return [];
    root.updateMatrixWorld(true);hz.inv.copy(root.matrixWorld).invert();hz.box=S.hitBox;
    S.hitBox.getCenter(hz.center).applyMatrix4(root.matrixWorld);
    const size=S.hitBox.getSize(new THREE.Vector3());
    hz.radius=Math.hypot(size.x,size.z)*.5;hz.halfWidth=Math.min(size.x,size.z)*.5;hz.speed=Math.hypot(b.v[0],b.v[2]);
    return [hz];
  }
  function cameraLead(){
    const b=S.body;if(!S.driving||!b)return null;
    const sp=Math.hypot(b.v[0],b.v[2]);
    return {x:b.v[0],z:b.v[2],fov:Math.min(1,sp/S.ctl.top)*12};
  }

  // ---------- API : VehicleSystem enrichi ----------
  const piloting=()=>S.driving;
  window.VehicleSystem=Object.freeze({
    toggle(){
      if(S.driving)return exitShip();
      if(Base.isDriving())return Base.toggle();
      const f=locateShip(true);
      return f.candidate?enterShip(f.candidate):Base.toggle();
    },
    enter(){
      if(S.driving||Base.isDriving())return true;
      const f=locateShip(true);
      if(f.candidate)return enterShip(f.candidate);
      if(f.message&&!Base.canEnter()){message(f.message);return false;}
      return Base.enter();
    },
    exit(){return S.driving?exitShip(true):Base.exit();},
    canEnter(){return S.driving||Base.isDriving()||!!locateShip(false).candidate||Base.canEnter();},
    update(dt){Base.update(dt);update(dt);},
    applyDriverPose(){return S.driving?applyDriverPose():Base.applyDriverPose();},
    getHazards(){return S.driving?getHazards():Base.getHazards();},
    cameraLead(){return S.driving?cameraLead():Base.cameraLead();},
    isDriving:()=>S.driving||Base.isDriving(),
    isFlying:piloting,
    getSpec:()=>S.driving?S.spec:Base.getSpec()
  });
  window.SpaceshipSystem=Object.freeze({isPiloting:piloting,altitude:()=>S.driving?S.alt:0,speed:()=>S.body?Math.hypot(S.body.v[0],S.body.v[1],S.body.v[2]):0,TUNE});
})();
