// ==========================================================================
// impact.js — impacts du véhicule sur le monde ET sur les objets construits par le joueur, avec réparation.
//   Briques du monde :
//     · gros impact  → la brique se BRISE : éclats qui giclent, rebondissent et s'éteignent ;
//     · impact moyen → la brique SAUTE : arrachée, vole en tournant, puis se repose.
//   Pièces posées par le joueur (murs, constructions, voiture…) — JAMAIS détruites définitivement :
//     · si le véhicule va assez vite, la pièce est ARRACHÉE : elle vole, rebondit et reste au sol en « épave » ;
//       au repos, l'épave SAUTILLE doucement pour montrer qu'on peut interagir avec ;
//     · si la pièce résiste (mur trop solide), c'est le VÉHICULE qui encaisse : sur un freinage brutal, des pièces de sa caisse
//       (côté du choc) sont arrachées à leur tour ;
//     · les voisines d'une pièce arrachée qui ne tiennent plus et tombent sont, une fois posées, elles aussi mises en épave ;
//     · MAINTENIR J à côté : les épaves reviennent une à une, de bas en haut, se remettre sur l'objet (ou sur la voiture).
// Aucun fichier existant à modifier : le module a sa propre boucle (requestAnimationFrame) et lit le véhicule via
// VehicleSystem.getHazards() (boîte orientée + vitesse en tout point), les pièces via BrickBuilder (getPlacedObjects, impactParts, addRemote).
// À charger APRÈS core.js, part-builder.js et vehicle.js.
// Dépend des globales de core.js : scene, bricksNear, removeBrick, addBrick, fits, terrMax, cellL, P, HALF, liteMat,
// glassMat, GLASS_ID (+ ground, pl, seedValue si présentes). Réglages : ImpactSystem.TUNE (modifiable à chaud).
// ==========================================================================
(()=>{
  'use strict';
  const TUNE={
    hopSpeed:8,            // vitesse de choc (u/s) à partir de laquelle une pièce saute
    breakBase:20,          // vitesse de rupture d'une petite pièce ; croît avec le volume (breakPerSize × racine cubique du volume)
    breakPerSize:5,
    glassFactor:.45,       // le verre se brise bien plus tôt
    closing:.15,           // le véhicule doit se diriger vers la pièce (cosinus minimal)
    margin:.35,            // tolérance autour de la boîte du véhicule (le moteur physique arrête le châssis avant la pénétration)
    memory:.18,            // durée (s) pendant laquelle on garde la vitesse d'avant le choc
    maxPerFrame:14,        // pièces traitées par image
    maxDebris:220,         // éclats simultanés
    maxHoppers:40,         // pièces en vol simultanées
    gravity:26,
    life:5,                // durée de vie d'un éclat (s)

    // ----- pièces posées par le joueur -----
    partResist:22,         // vitesse (u/s) nécessaire pour arracher une petite pièce posée…
    partResistPerSize:7,   // … + ce coefficient × racine cubique de son volume (un mur de grosses pièces résiste plus)
    partMaxPerFrame:8,     // pièces posées arrachées par image
    infoPerFrame:100,      // mesures de boîtes englobantes par image (mises en cache ensuite)
    damagePerPart:18,      // « points de dégâts » absorbés par la voiture pour qu'une pièce de sa caisse soit arrachée
    damageDecay:2,         // points de dégâts qui se dissipent par seconde (un frôlement ne s'additionne pas indéfiniment)
    brickDamage:1.2,       // dégâts infligés à la voiture par brique du monde défoncée (× racine cubique du volume × vitesse/20)
    solidDamage:.35,       // dégâts (× vitesse) quand une pièce posée RÉSISTE au choc (mur trop solide)
    crashDrop:15,          // perte de vitesse (u/s) en `memory` secondes qui compte comme un CHOC pour le véhicule
    crashCooldown:.8,      // délai (s) entre deux chocs
    shedPerDrop:7,         // une pièce de caisse supplémentaire est arrachée par tranche de perte de vitesse
    maxShed:3,             // pièces de caisse arrachées par choc au maximum
    maxShedShare:.35,      // part maximale de la caisse qui peut être arrachée en même temps
    watchRadius:16,        // rayon (u) autour d'un impact dont les pièces sont surveillées (voisines qui tombent)
    watchTime:12,          // durée (s) de surveillance
    watchEvery:.35,        // période (s) de vérification des pièces surveillées
    maxConvert:10,         // voisines déplacées converties en épaves par vérification
    displaceEps:.12,       // déplacement (u) à partir duquel une voisine est jugée « déplacée »
    maxWrecks:260,         // épaves simultanées (au-delà, la plus ancienne est remise en place d'office : on ne perd jamais rien)

    // ----- épaves et réparation -----
    hopEvery:[1.8,3.6],    // intervalle (s) entre deux petits sauts d'une épave au repos
    hopHeight:.5,          // hauteur du petit saut
    hopTime:.5,            // durée du petit saut (s)
    cueRange:14,           // distance (u) à laquelle les épaves sautillent plus vite et l'indice s'affiche
    repairRange:11,        // distance (u) du joueur à l'épave OU à son emplacement d'origine pour pouvoir la réparer
    repairFlight:.55,      // durée (s) du vol d'une pièce qui revient se remettre en place
    repairEvery:.22,       // intervalle (s) entre deux pièces au début de la réparation (accélère en maintenant)
    repairEveryMin:.08,
    crashGrace:2,          // délai (s) après être monté : aucun dégât le temps que la voiture se stabilise
    crashMinSpeed:14       // vitesse mini (u/s) avant le choc pour que la voiture puisse s'abîmer (les manœuvres et les vas-et-viens n'abîment rien)
  };
  const need=['scene','bricksNear','removeBrick','addBrick','fits','terrMax','cellL','liteMat','glassMat'];
  let missing=null;
  const g=typeof window!=='undefined'?window:globalThis;
  const G=name=>{try{return(0,eval)(name);}catch(_){return undefined;}};   // globales lexicales (const/let de core.js) : invisibles via window
  let sceneCache=null;const sceneRef=()=>sceneCache||(sceneCache=G('scene'));

  const debris=[],hoppers=[],history=[],geoBox=new THREE.BoxGeometry(1,1,1);
  const tmpV=new THREE.Vector3(),rand=(a,b)=>a+Math.random()*(b-a),clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const groundAt=(x,z,y=1e3)=>{const gr=G('ground');if(typeof gr==='function'){const v=gr(x,y,z);if(isFinite(v))return v;}   // ground() de core/app : relief ET pièces posées
    const L=G('cellL'),P=G('P'),H=G('HALF');return Math.max(0,L(Math.floor(x+H),Math.floor(z+H))*P);};
  const materialFor=color=>color===G('GLASS_ID')?G('glassMat')():G('liteMat')(color);
  const strengthOf=b=>{
    const vol=Math.max(.05,b.w*b.d*b.h),base=TUNE.breakBase+TUNE.breakPerSize*Math.cbrt(vol);
    return b.color===G('GLASS_ID')?base*TUNE.glassFactor:base;
  };
  let lastBreakT=-9;   // dernier moment où le véhicule a cassé quelque chose (un choc qui a tout enfoncé abîme moins la voiture)

  // ---------- éclats ----------
  function shatter(b,pv,cx,cy,cz){
    const room=TUNE.maxDebris-debris.length;if(room<=0)return;
    const n=Math.min(room,Math.max(3,Math.min(12,Math.round(b.w*b.d*b.h*.6+3)))),mat=materialFor(b.color);
    for(let i=0;i<n;i++){
      const m=new THREE.Mesh(geoBox,mat);
      const sx=Math.max(.08,b.w*rand(.18,.42)),sy=Math.max(.08,b.h*rand(.3,.6)),sz=Math.max(.08,b.d*rand(.18,.42));
      m.scale.set(sx,sy,sz);
      const px=cx+rand(-.5,.5)*b.w,py=cy+rand(-.5,.5)*b.h,pz=cz+rand(-.5,.5)*b.d;
      m.position.set(px,py,pz);m.rotation.set(rand(0,6.28),rand(0,6.28),rand(0,6.28));m.castShadow=false;
      const lift=4+Math.hypot(pv[0],pv[2])*.22+Math.random()*4;
      debris.push({m,vx:pv[0]*.55+rand(-3,3),vy:lift,vz:pv[2]*.55+rand(-3,3),wx:rand(-9,9),wy:rand(-9,9),wz:rand(-9,9),size:Math.max(sx,sy,sz)*.5,t:0,fade:1,s:[sx,sy,sz],mat});
      G('scene').add(m);
    }
  }
  function stepDebris(dt){
    for(let i=debris.length-1;i>=0;i--){
      const d=debris[i],m=d.m;d.t+=dt;
      if(!d.rest){
        d.vy-=TUNE.gravity*dt;m.position.x+=d.vx*dt;m.position.y+=d.vy*dt;m.position.z+=d.vz*dt;
        m.rotation.x+=d.wx*dt;m.rotation.y+=d.wy*dt;m.rotation.z+=d.wz*dt;
        const gy=groundAt(m.position.x,m.position.z,m.position.y+.5)+d.size;
        if(m.position.y<gy){
          m.position.y=gy;
          if(Math.abs(d.vy)<2){d.rest=true;d.vx=d.vy=d.vz=0;}
          else{d.vy*=-.35;d.vx*=.7;d.vz*=.7;d.wx*=.6;d.wy*=.6;d.wz*=.6;}
        }
      }
      const left=TUNE.life-d.t;
      if(left<1){const k=Math.max(0,left);m.scale.set(d.s[0]*k,d.s[1]*k,d.s[2]*k);}
      if(left<=0){G('scene').remove(m);debris.splice(i,1);}
    }
  }

  // ---------- briques du monde qui sautent ----------
  function hop(b,pv,cx,cy,cz,speed){
    if(hoppers.length>=TUNE.maxHoppers){shatter(b,pv,cx,cy,cz);return;}
    const pivot=new THREE.Group(),mesh=materialFor(b.color)&&G('brickMesh')(b.w,b.d,b.h,b.color,false,true);
    mesh.position.y=-b.h/2;pivot.add(mesh);pivot.position.set(cx,cy,cz);
    G('scene').add(pivot);
    hoppers.push({b,pivot,vx:pv[0]*.6+rand(-1.2,1.2),vy:3+speed*.3,vz:pv[2]*.6+rand(-1.2,1.2),wx:rand(-6,6),wy:rand(-6,6),wz:rand(-6,6),t:0});
  }
  function landHopper(h){
    const {b,pivot}=h,x=pivot.position.x,z=pivot.position.z;
    G('scene').remove(pivot);
    const y=G('terrMax')(x-b.w/2,z-b.d/2,b.w,b.d);
    if(isFinite(y)&&G('fits')(b.w,b.d,b.h,x,y,z))G('addBrick')(b.w,b.d,b.h,x,y,z,b.color);
    else shatter(b,[0,0,0],x,pivot.position.y,z);   // ne tient plus nulle part : elle se brise
  }
  function stepHoppers(dt){
    for(let i=hoppers.length-1;i>=0;i--){
      const h=hoppers[i],p=h.pivot;h.t+=dt;
      h.vy-=TUNE.gravity*dt;p.position.x+=h.vx*dt;p.position.y+=h.vy*dt;p.position.z+=h.vz*dt;
      p.rotation.x+=h.wx*dt;p.rotation.y+=h.wy*dt;p.rotation.z+=h.wz*dt;
      const gy=groundAt(p.position.x,p.position.z,p.position.y+.5)+h.b.h/2;
      if((p.position.y<=gy&&h.vy<0&&h.t>.12)||h.t>3){p.position.y=Math.max(p.position.y,gy);hoppers.splice(i,1);landHopper(h);}
    }
  }

  // ==========================================================================
  //  ÉPAVES : pièces posées arrachées, réparables
  // ==========================================================================
  // Une épave = une copie visuelle de la pièce (dans un pivot placé en son centre) + de quoi la remettre :
  //   · spec  : pièce RETIRÉE du monde (mur…) → remise par BrickBuilder.addRemote à sa pose d'origine ;
  //   · vpart : pièce de la voiture, seulement CACHÉE (visible=false) → on la réaffiche, où que la voiture se trouve maintenant.
  const wrecks=[],watch=new Map();   // watch : pièce posée → {home, spec, until}
  let wreckSeed;                                              // graine du monde où vivent les épaves (nouveau monde → épaves purgées)
  const vA=new THREE.Vector3(),vB=new THREE.Vector3(),vL=new THREE.Vector3(),vD=new THREE.Vector3(),sA=new THREE.Vector3();
  const qA=new THREE.Quaternion(),qB=new THREE.Quaternion(),mA=new THREE.Matrix4(),mB=new THREE.Matrix4(),UP=new THREE.Vector3(0,1,0);
  const boxT=new THREE.Box3();
  const BB=()=>g.BrickBuilder;
  const inVehicle=o=>{for(let n=o&&o.parent;n;n=n.parent)if(n.userData&&n.userData.isVehicle)return true;return false;};
  const placedNow=()=>{const b=BB();return b&&b.getPlacedObjects?b.getPlacedObjects():[];};
  const isDyn=o=>{const b=BB();return !!(b&&b.isDynamic&&b.isDynamic(o));};

  // Copie visuelle d'une pièce, AVANT qu'elle soit retirée / cachée. Les matériaux sont clonés (le retrait de l'original les libère).
  function captureVisual(object){
    object.updateWorldMatrix(true,true);
    boxT.setFromObject(object);if(boxT.isEmpty())return null;
    const center=boxT.getCenter(new THREE.Vector3()),size=boxT.getSize(new THREE.Vector3());
    const world=object.matrixWorld.clone();
    const copy=object.clone(true);copy.userData={};copy.visible=true;copy.matrixAutoUpdate=true;
    copy.traverse(n=>{if(n.isMesh&&n.material)n.material=Array.isArray(n.material)?n.material.map(m=>m.clone()):n.material.clone();});
    const rel=new THREE.Matrix4().makeTranslation(-center.x,-center.y,-center.z).multiply(world);   // pose de la copie DANS le pivot
    rel.decompose(copy.position,copy.quaternion,copy.scale);
    const pivot=new THREE.Group();pivot.name='Epave';pivot.position.copy(center);pivot.add(copy);
    return {pivot,rel,size};
  }
  function disposeVisual(w){
    w.pivot.traverse(n=>{if(n.isMesh&&n.material)(Array.isArray(n.material)?n.material:[n.material]).forEach(m=>m&&m.dispose&&m.dispose());});
    if(w.pivot.parent)w.pivot.parent.remove(w.pivot);
  }
  // Pose du pivot qui remet la copie exactement sur la pièce d'origine : pivot = monde(pièce) × rel⁻¹.
  function targetPose(w,pos,quat){
    if(w.vpart){w.vpart.updateWorldMatrix(true,false);mA.copy(w.vpart.matrixWorld);}
    else mA.fromArray(w.spec.matrix);
    mB.copy(w.rel).invert();mA.multiply(mB);mA.decompose(pos,quat,sA);
  }
  function spawnWreck(vis,o){
    if(!vis)return null;
    if(wreckSeed===undefined)wreckSeed=G('seedValue');
    const w={pivot:vis.pivot,rel:vis.rel,size:vis.size,spec:o.spec||null,vpart:o.vpart||null,
      mode:o.rest?'rest':'fly',v:new THREE.Vector3(),w:new THREE.Vector3(),t:0,
      hopT:-1,hopIn:rand(.3,TUNE.hopEvery[1]),settle:o.rest?1:0,baseY:vis.pivot.position.y,near:false,
      qFrom:new THREE.Quaternion(),qUp:new THREE.Quaternion().setFromAxisAngle(UP,rand(0,6.283)),
      from:{pos:new THREE.Vector3(),quat:new THREE.Quaternion()},rt:0,homePos:new THREE.Vector3()};
    if(o.v)w.v.set(o.v[0],o.v[1],o.v[2]);
    if(o.w)w.w.set(o.w[0],o.w[1],o.w[2]);
    if(w.spec){targetPose(w,vA,qA);w.homePos.copy(vA);}
    sceneRef().add(w.pivot);wrecks.push(w);
    if(wrecks.length>TUNE.maxWrecks){const old=wrecks.find(x=>x.mode==='rest'||x.mode==='fly');if(old)finishWreck(old,true);}
    return w;
  }
  function removeWreck(w){const i=wrecks.indexOf(w);if(i>=0)wrecks.splice(i,1);disposeVisual(w);}
  function purgeWrecks(){while(wrecks.length)removeWreck(wrecks[wrecks.length-1]);watch.clear();wreckSeed=undefined;}

  // Remet la pièce en place : réaffiche la pièce cachée de la voiture, ou la repose dans le monde.
  function finishWreck(w,instant){
    if(w.mode==='done')return;
    w.mode='done';
    if(w.vpart){if(w.vpart.parent)w.vpart.visible=true;removeWreck(w);return;}
    const b=BB();
    if(!b||!b.addRemote){removeWreck(w);return;}
    b.addRemote(w.spec,{allowDuplicate:true}).then(obj=>{
      if(obj){removeWreck(w);return;}
      w.mode='fly';w.v.set(0,4,0);w.w.set(0,0,0);w.t=0;   // pose refusée (limite de pièces…) : l'épave retombe, on pourra réessayer
    }).catch(error=>{console.warn('[Impact] réparation impossible :',error);w.mode='fly';w.v.set(0,4,0);w.w.set(0,0,0);w.t=0;});
  }
  function startRepair(w){
    w.mode='repair';w.rt=0;w.hopT=-1;
    w.from.pos.copy(w.pivot.position);w.from.quat.copy(w.pivot.quaternion);
  }
  function landWreck(w,gy){
    w.mode='rest';w.baseY=gy;w.v.set(0,0,0);w.w.set(0,0,0);w.settle=0;w.hopT=-1;w.hopIn=rand(.5,1.8);w.qFrom.copy(w.pivot.quaternion);
  }
  function stepWrecks(dt){
    for(let i=wrecks.length-1;i>=0;i--){
      const w=wrecks[i],p=w.pivot;
      if(w.vpart&&!w.vpart.parent&&w.mode!=='done'){removeWreck(w);continue;}   // la pièce n'existe plus (retirée à la main) : plus rien à réparer
      if(w.mode==='fly'){
        w.t+=dt;w.v.y-=TUNE.gravity*dt;p.position.addScaledVector(w.v,dt);
        const ang=w.w.length()*dt;
        if(ang>1e-5){qA.setFromAxisAngle(vA.copy(w.w).normalize(),ang);p.quaternion.premultiply(qA);}
        const gy=groundAt(p.position.x,p.position.z,p.position.y+.5)+w.size.y/2;
        if(p.position.y<gy){
          p.position.y=gy;
          if(Math.abs(w.v.y)<2.2)landWreck(w,gy);
          else{w.v.y*=-.35;w.v.x*=.7;w.v.z*=.7;w.w.multiplyScalar(.6);}
        }else if(w.t>10)landWreck(w,Math.max(gy,p.position.y));
      }else if(w.mode==='rest'){
        if(w.settle<1){   // la pièce se redresse (studs vers le haut, cap au hasard)
          w.settle=Math.min(1,w.settle+dt/.35);const k=w.settle*w.settle*(3-2*w.settle);
          p.quaternion.copy(w.qFrom).slerp(w.qUp,k);
        }
        w.supT=(w.supT||rand(0,.3))-dt;
        if(w.supT<=0&&w.hopT<0&&w.settle>=1){   // appui toujours là ? (une épave posée sur une voiture qui s'en va ne doit pas rester en l'air)
          w.supT=.3;
          const gy=groundAt(p.position.x,p.position.z,w.baseY+w.size.y/2+.5)+w.size.y/2;
          if(gy<w.baseY-.08){w.mode='fly';w.t=0;w.v.set(0,0,0);w.w.set(0,0,0);continue;}
        }
        let y=w.baseY;
        if(w.hopT>=0){
          w.hopT+=dt;const s=w.hopT/TUNE.hopTime;
          if(s>=1){w.hopT=-1;w.hopIn=rand(TUNE.hopEvery[0],TUNE.hopEvery[1]);}
          else y+=Math.min(TUNE.hopHeight*(w.near?1.25:1),.2+w.size.y*.5)*4*s*(1-s);
        }else{
          w.hopIn-=dt*(w.near?2.2:1);
          if(w.hopIn<=0&&w.settle>=1)w.hopT=0;
        }
        p.position.y=y;
      }else if(w.mode==='repair'){
        w.rt+=dt/TUNE.repairFlight;const s=Math.min(1,w.rt),k=s*s*(3-2*s);
        targetPose(w,vB,qB);
        p.position.lerpVectors(w.from.pos,vB,k);
        p.position.y+=Math.sin(Math.PI*s)*(.9+w.from.pos.distanceTo(vB)*.12);
        p.quaternion.copy(w.from.quat).slerp(qB,k);
        if(s>=1){p.position.copy(vB);p.quaternion.copy(qB);finishWreck(w);}
      }
    }
  }

  // ---------- mesure des pièces posées (mise en cache : elles ne bougent pas) ----------
  const infoCache=new WeakMap();let infoBudget=0;
  function infoOf(o){
    const p=o.position,q=o.quaternion;let i=infoCache.get(o);
    if(i&&i.px===p.x&&i.py===p.y&&i.pz===p.z&&i.qx===q.x&&i.qy===q.y&&i.qz===q.z&&i.qw===q.w)return i.empty?null:i;
    if(infoBudget<=0)return null;infoBudget--;
    o.updateWorldMatrix(true,true);boxT.setFromObject(o);
    i={px:p.x,py:p.y,pz:p.z,qx:q.x,qy:q.y,qz:q.z,qw:q.w,empty:boxT.isEmpty()};
    if(!i.empty){boxT.getCenter(vA);boxT.getSize(vB);i.cx=vA.x;i.cy=vA.y;i.cz=vA.z;i.sx=vB.x;i.sy=vB.y;i.sz=vB.z;}
    infoCache.set(o,i);return i.empty?null:i;
  }
  const solidSeen=new WeakMap();
  const partResist=i=>TUNE.partResist+TUNE.partResistPerSize*Math.cbrt(Math.max(.05,i.sx*i.sy*i.sz));
  let listAt=-9,listCache=[];
  function placedList(T){if(T-listAt>.15){listCache=placedNow();listAt=T;}return listCache;}

  // ---------- surveillance des voisines (celles qui tombent faute d'appui seront elles aussi mises en épave) ----------
  function snapshotHomes(cx,cz,T){
    const scene=sceneRef(),R=TUNE.watchRadius;
    for(const o of placedNow()){
      if(o.parent!==scene||!o.userData||!o.userData.partId||isDyn(o))continue;
      if(Math.abs(o.position.x-cx)>R||Math.abs(o.position.z-cz)>R)continue;
      const e=watch.get(o);
      if(e){e.until=T+TUNE.watchTime;continue;}
      o.updateWorldMatrix(true,false);
      const matrix=o.matrixWorld.toArray();
      watch.set(o,{home:matrix,spec:{kind:'part',id:o.userData.partId,color:(o.userData.partColor|0)||0xffffff,matrix},until:T+TUNE.watchTime});
    }
  }
  function displaced(o,home){
    mA.fromArray(home);
    vB.setFromMatrixPosition(mA);if(vB.distanceTo(o.position)>TUNE.displaceEps)return true;
    qA.setFromRotationMatrix(mA);return Math.abs(qA.dot(o.quaternion))<.9995;
  }
  let nextWatch=0;
  function updateWatch(T){
    if(T<nextWatch||!watch.size)return;nextWatch=T+TUNE.watchEvery;
    const b=BB();if(!b||!b.getPlacedObjects)return;
    const scene=sceneRef(),live=new Set(b.getPlacedObjects()),moved=[];
    for(const [o,e] of watch){
      if(T>e.until||!live.has(o)){watch.delete(o);continue;}
      if(inVehicle(o)){watch.delete(o);continue;}   // montée dans une voiture : plus la peine de la suivre
      if(o.parent!==scene||isDyn(o))continue;   // encore en chute : on attend qu'elle soit posée
      o.updateWorldMatrix(true,false);
      if(displaced(o,e.home)){moved.push(o);if(moved.length>=TUNE.maxConvert)break;}
    }
    if(!moved.length||!b.impactParts)return;
    const jobs=moved.map(o=>({o,vis:captureVisual(o),spec:watch.get(o).spec})).filter(j=>j.vis);
    const report=b.impactParts(jobs.map(j=>({object:j.o,shatter:true})));
    for(const j of jobs){
      if(!report.some(r=>r.object===j.o))continue;
      watch.delete(j.o);spawnWreck(j.vis,{spec:j.spec,rest:true});   // elle reste là où elle est tombée, mais devient réparable
    }
  }

  // ---------- pièces posées : arrachées par le véhicule ----------
  function scanParts(hz,ref,T){
    const b=BB();if(!b||!b.getPlacedObjects||!b.impactParts||ref.speed<TUNE.hopSpeed)return;
    const scene=sceneRef(),R=hz.radius+TUNE.margin+2,cx=hz.center.x,cz=hz.center.z,box=hz.box;
    const dirV=vD.set(ref.v[0],0,ref.v[2]).normalize();
    infoBudget=TUNE.infoPerFrame;
    const hits=[];
    for(const o of placedList(T)){
      if(hits.length>=TUNE.partMaxPerFrame)break;
      if(o.parent!==scene||!o.userData||!o.userData.partId||o.userData.locked)continue;
      if(Math.abs(o.position.x-cx)>R+30||Math.abs(o.position.z-cz)>R+30)continue;   // origine de la pièce : large, car certaines sont grandes
      if(isDyn(o))continue;                                                          // pièces de la voiture en conduite : jamais
      const info=infoOf(o);if(!info)continue;
      if(Math.abs(info.cx-cx)>R+info.sx||Math.abs(info.cz-cz)>R+info.sz)continue;
      hz.toLocal(info.cx,info.cy,info.cz,vL);
      const hx=Math.max(info.sx,info.sz)/2*.8+TUNE.margin;
      if(vL.x<box.min.x-hx||vL.x>box.max.x+hx||vL.z<box.min.z-hx||vL.z>box.max.z+hx)continue;
      if(vL.y>box.max.y+info.sy/2+TUNE.margin)continue;
      if(vL.y+info.sy/2<box.min.y+.3)continue;                                       // entièrement sous le châssis : c'est le sol sur lequel il roule
      tmpV.set(info.cx-cx,0,info.cz-cz);const dist=tmpV.length()||1;
      if(tmpV.multiplyScalar(1/dist).dot(dirV)<TUNE.closing)continue;                // le véhicule s'éloigne
      const pv=hz.velocityAt(info.cx,info.cy,info.cz),live=Math.hypot(pv[0],pv[1]*.5,pv[2]),speed=Math.max(live,ref.speed*.9);
      if(speed<TUNE.hopSpeed)continue;
      if(speed<partResist(info)){                                                    // la pièce résiste : c'est la voiture qui encaisse (une fois par pièce et par seconde)
        if(T-(solidSeen.get(o)||-9)>1){solidSeen.set(o,T);hurt(T,TUNE.solidDamage*speed);}
        continue;
      }
      hits.push({o,info,speed});
    }
    if(hits.length)breakParts(hits,ref,T);
  }
  function breakParts(hits,ref,T){
    const b=BB();
    snapshotHomes(hits[0].info.cx,hits[0].info.cz,T);                                // AVANT le retrait : les voisines qui tomberont ensuite
    const jobs=hits.map(h=>{
      const e=watch.get(h.o);
      return {h,vis:captureVisual(h.o),spec:e?e.spec:{kind:'part',id:h.o.userData.partId,color:(h.o.userData.partColor|0)||0xffffff,matrix:h.o.matrixWorld.toArray()}};
    }).filter(j=>j.vis);
    if(!jobs.length)return;
    const report=b.impactParts(jobs.map(j=>({object:j.h.o,shatter:true})));
    for(const j of jobs){
      if(!report.some(r=>r.object===j.h.o))continue;
      watch.delete(j.h.o);
      hurt(T,.6*Math.cbrt(Math.max(.05,j.h.info.sx*j.h.info.sy*j.h.info.sz))*clamp(j.h.speed/20,.4,2));
      const k=clamp(j.h.speed/22,.4,1.6);
      spawnWreck(j.vis,{spec:j.spec,
        v:[ref.v[0]*.55+rand(-2.5,2.5)*k,3.5+j.h.speed*.18+Math.random()*3,ref.v[2]*.55+rand(-2.5,2.5)*k],
        w:[rand(-9,9),rand(-9,9),rand(-9,9)]});
    }
    lastBreakT=T;
  }

  // ---------- la voiture encaisse : des pièces de sa caisse sont arrachées du côté du choc ----------
  const noShed=/volant|steer|wheel|roue|pneu|tire|tyre/i;
  let crashUntil=0,damage=0,contactT=-9;
  const hurt=(T,pts)=>{damage+=pts;contactT=T;};   // la voiture n'encaisse QUE ce qu'elle touche vraiment (briques, murs), jamais un simple ralentissement
  function crashCheck(hz,T,dt){
    damage=Math.max(0,damage-TUNE.damageDecay*dt);
    if(T<crashUntil||T-driveStart<TUNE.crashGrace){if(T-driveStart<TUNE.crashGrace)damage=0;return;}
    const peak=fastest();if(!peak)return;
    // Un choc franc (grosse perte de vitesse) CONTRE quelque chose qu'on vient de toucher s'ajoute aux dégâts ; sans contact, rien ne compte.
    if(T-contactT<.35&&peak.speed>=TUNE.crashMinSpeed&&peak.speed-hz.speed>=TUNE.crashDrop){
      const kk=G('k');
      if(!(kk&&(kk.s||kk.arrowdown||kk[' ']))){damage+=peak.speed-hz.speed;contactT=-9;}
    }
    if(damage<TUNE.damagePerPart)return;
    const n=clamp(Math.floor(damage/TUNE.damagePerPart),1,TUNE.maxShed);
    damage-=n*TUNE.damagePerPart;crashUntil=T+TUNE.crashCooldown;
    shedCarParts(hz,peak,n);
  }
  function shedCarParts(hz,peak,count){
    const b=BB();if(!b||!b.getPlacedObjects)return;
    const cars=placedNow().filter(o=>o.parent&&o.parent.userData&&o.parent.userData.isVehicle&&o.userData&&o.userData.partPlacement&&isDyn(o));
    const body=cars.filter(o=>o.visible!==false&&!noShed.test(o.userData.partName||''));
    const hidden=wrecks.filter(w=>w.vpart).length,room=Math.floor((body.length+hidden)*TUNE.maxShedShare)-hidden;
    const n=Math.min(room,body.length,count);
    if(n<=0)return;
    // sens du choc dans le repère de la voiture ; on arrache en priorité ce qui est le plus à l'avant de ce sens
    const c=hz.center,d=vD.set(peak.v[0],0,peak.v[2]).normalize();
    hz.toLocal(c.x,c.y,c.z,vA);hz.toLocal(c.x+d.x,c.y,c.z+d.z,vB);const dl=vB.sub(vA).normalize();
    const scored=body.map(o=>{
      o.updateWorldMatrix(true,true);boxT.setFromObject(o);if(boxT.isEmpty())return null;
      boxT.getCenter(vL);const wx=vL.x,wy=vL.y,wz=vL.z;
      hz.toLocal(wx,wy,wz,vL);
      return {o,score:vL.clone().sub(vA).dot(dl)+Math.random()*.9};
    }).filter(Boolean).sort((a,b2)=>b2.score-a.score).slice(0,n);
    for(const s of scored){
      const vis=captureVisual(s.o);if(!vis)continue;
      s.o.visible=false;                              // la pièce reste dans la voiture (invisible) : elle y revient à la réparation
      const out=Math.hypot(peak.v[0],peak.v[2]);
      spawnWreck(vis,{vpart:s.o,
        v:[peak.v[0]*.45+rand(-3,3),3+Math.min(6,out*.15)+Math.random()*3,peak.v[2]*.45+rand(-3,3)],
        w:[rand(-8,8),rand(-8,8),rand(-8,8)]});
    }
  }

  // ---------- réparation : maintenir G à côté ----------
  let jHeld=false,holdT=0,repairClock=1,hintEl=null,hintText='';
  const typing=t=>!!(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.tagName==='SELECT'||t.isContentEditable));
  if(typeof addEventListener==='function'){
    addEventListener('keydown',e=>{if(e.ctrlKey||e.metaKey||e.altKey||typing(e.target))return;if(String(e.key).toLowerCase()==='j')jHeld=true;});
    addEventListener('keyup',e=>{if(String(e.key).toLowerCase()==='j')jHeld=false;});
    addEventListener('blur',()=>{jHeld=false;});
  }
  function hint(text){
    if(typeof document==='undefined')return;
    if(!hintEl){
      hintEl=document.createElement('div');
      hintEl.style.cssText='position:fixed;left:50%;bottom:16%;transform:translateX(-50%);padding:8px 16px;border-radius:999px;background:rgba(20,24,32,.72);color:#fff;font:600 14px system-ui,sans-serif;pointer-events:none;z-index:50;transition:opacity .2s;opacity:0;white-space:nowrap';
      hintEl.setAttribute('aria-live','polite');document.body.appendChild(hintEl);
    }
    if(text===hintText)return;hintText=text;
    if(text){hintEl.textContent=text;hintEl.style.opacity='1';}else hintEl.style.opacity='0';
  }
  function updateRepair(dt,driving){
    const pl=G('pl'),cand=[];let busy=0;
    for(const w of wrecks){
      if(w.mode==='done'){continue;}
      if(!pl||driving){w.near=false;continue;}
      const p=w.pivot.position;let d=Math.hypot(pl.x-p.x,pl.z-p.z),y;
      if(w.vpart&&w.vpart.parent){w.vpart.getWorldPosition(vA);}else vA.copy(w.homePos);
      const dh=Math.hypot(pl.x-vA.x,pl.z-vA.z);y=vA.y;
      d=Math.min(d,dh);w.near=d<TUNE.cueRange;
      if(d<=TUNE.repairRange){if(w.mode==='repair')busy++;else cand.push({w,y:Math.round(y*5)/5,d});}
    }
    if(!pl||driving){holdT=0;repairClock=1;hint('');return;}
    const total=cand.length+busy;
    if(jHeld&&cand.length){
      holdT+=dt;repairClock+=dt;
      const every=clamp(TUNE.repairEvery-holdT*.05,TUNE.repairEveryMin,TUNE.repairEvery);
      if(repairClock>=every){repairClock=0;cand.sort((a,b)=>a.y-b.y||a.d-b.d);startRepair(cand[0].w);}   // de bas en haut : chaque pièce a son appui
    }else if(!jHeld){holdT=0;repairClock=1;}
    if(total)hint(jHeld?'Réparation… '+total+' pièce'+(total>1?'s':'')+' restante'+(total>1?'s':''):'Maintiens J pour réparer · '+total+' pièce'+(total>1?'s':'')+' à remettre');
    else hint('');
  }

  // ---------- détection des chocs sur les briques du monde ----------
  function remember(now,hz){
    const b=hz.speed,v=hz.velocityAt(hz.center.x,hz.center.y,hz.center.z);
    history.push({t:now,speed:b,v});
    while(history.length&&now-history[0].t>TUNE.memory)history.shift();
  }
  function fastest(){let best=null;for(const s of history)if(!best||s.speed>best.speed)best=s;return best;}

  function checkHazard(hz,T){
    const ref=fastest();if(!ref||ref.speed<TUNE.hopSpeed)return;
    const R=hz.radius+TUNE.margin+2,cx=hz.center.x,cz=hz.center.z,box=hz.box,local=new THREE.Vector3();
    const near=G('bricksNear')(cx-R,cz-R,cx+R,cz+R);
    const dirV=new THREE.Vector3(ref.v[0],0,ref.v[2]).normalize();
    let handled=0;
    for(const b of near){
      if(handled>=TUNE.maxPerFrame)break;
      if(b.persisted&&b.persisted.locked)continue;
      const by=b.y+b.h/2;
      hz.toLocal(b.x,by,b.z,local);
      const hx=Math.max(b.w,b.d)/2*.8+TUNE.margin,hy=b.h/2+TUNE.margin;
      if(local.x<box.min.x-hx||local.x>box.max.x+hx||local.y<box.min.y-hy||local.y>box.max.y+hy||local.z<box.min.z-hx||local.z>box.max.z+hx)continue;
      tmpV.set(b.x-cx,0,b.z-cz);const dist=tmpV.length()||1;
      if(tmpV.multiplyScalar(1/dist).dot(dirV)<TUNE.closing)continue;   // le véhicule s'éloigne de la pièce : pas un choc
      // Vitesse relative en ce point (rotation comprise) ; après un choc le châssis est déjà ralenti : on garde la meilleure des deux.
      const pv=hz.velocityAt(b.x,by,b.z),live=Math.hypot(pv[0],pv[1]*.5,pv[2]),speed=Math.max(live,ref.speed*.9);
      if(speed<TUNE.hopSpeed)continue;
      const dir=[ref.v[0],ref.v[1]||0,ref.v[2]];
      G('removeBrick')(b);handled++;lastBreakT=T;
      hurt(T,TUNE.brickDamage*Math.cbrt(Math.max(.05,b.w*b.d*b.h))*clamp(speed/20,.4,2));
      if(speed>=strengthOf(b))shatter(b,dir,b.x,by,b.z);else hop(b,dir,b.x,by,b.z,speed);
    }
  }

  let last=0,wasDriving=false,driveStart=0;
  function frame(now){
    requestAnimationFrame(frame);
    const dt=Math.min(.05,Math.max(0,(now-last)/1000)),T=now/1000;last=now;
    if(missing===null){missing=need.filter(n=>G(n)===undefined);if(missing.length)console.warn('[Impact] globales absentes :',missing.join(', '));}
    if(missing.length)return;
    if(wrecks.length||watch.size){   // nouveau monde : les épaves de l'ancien n'ont plus de sens
      const seed=G('seedValue');
      if(seed!==undefined&&wreckSeed!==undefined&&seed!==wreckSeed)purgeWrecks();
    }
    stepDebris(dt);stepHoppers(dt);stepWrecks(dt);updateWatch(T);
    const VS=g.VehicleSystem,driving=!!(VS&&VS.isDriving());
    if(wrecks.length)updateRepair(dt,driving);else if(hintText)hint('');
    if(driving&&!wasDriving){   // on vient de monter : la voiture est entière, rien ne traîne autour
      wrecks.filter(w=>w.vpart&&w.mode!=='done').forEach(w=>finishWreck(w,true));
      driveStart=T;
    }
    wasDriving=driving;
    if(!driving){history.length=0;return;}
    const list=VS.getHazards();
    for(const hz of list){remember(T,hz);checkHazard(hz,T);scanParts(hz,fastest()||{speed:0,v:[0,0,0]},T);crashCheck(hz,T,dt);}
  }
  requestAnimationFrame(t=>{last=t;frame(t);});
  g.ImpactSystem=Object.freeze({TUNE,
    debrisCount:()=>debris.length,hopperCount:()=>hoppers.length,wreckCount:()=>wrecks.length,
    repair:on=>{jHeld=!!on;},                                   // pour un bouton tactile : ImpactSystem.repair(true) / repair(false)
    repairAll:()=>{wrecks.slice().forEach(w=>{if(w.mode!=='done')finishWreck(w,true);});}   // remet tout en place d'un coup (console / débogage)
  });
})();
