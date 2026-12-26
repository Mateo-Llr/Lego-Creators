// ---------- Corps rigide pour les assemblages de briques détachés et pour les véhicules (aucune dépendance) ----------
// Un corps = centre de masse + orientation + vitesses + tenseur d'inertie complet (matrice 3×3, repère local), plus un
// nuage de points de contact (repère local, relatif au centre de masse).
// Le monde fournit contact(x,y,z,marge,sortie) : surface la plus proche (distance signée « gap », normale unitaire).
// Contacts spéculatifs (aucune traversée à grande vitesse) + impulsions séquentielles avec frottement de Coulomb :
// les contacts sont désormais 3D (murs, flancs de pièces, rampes), pas seulement des sols horizontaux.
// Un `hook(corps,h)` optionnel est appelé à chaque sous-pas pour appliquer des forces (suspension, pneus…).
const RigidBody=(()=>{
  const GRAVITY=26,MU=.55,ITERATIONS=10,REST_TIME=.4,BIAS=8,MAXPUSH=3;
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const mulMV=(M,v)=>[M[0]*v[0]+M[1]*v[1]+M[2]*v[2],M[3]*v[0]+M[4]*v[1]+M[5]*v[2],M[6]*v[0]+M[7]*v[1]+M[8]*v[2]];
  const transpose=M=>[M[0],M[3],M[6],M[1],M[4],M[7],M[2],M[5],M[8]];
  function mulMM(A,B){
    const C=new Array(9);
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)C[i*3+j]=A[i*3]*B[j]+A[i*3+1]*B[3+j]+A[i*3+2]*B[6+j];
    return C;
  }
  function invert(M){
    const [a,b,c,d,e,f,g,h,i]=M;
    const A=e*i-f*h,B=f*g-d*i,C=d*h-e*g,det=a*A+b*B+c*C;
    if(Math.abs(det)<1e-18)return null;
    const s=1/det;
    return [A*s,(c*h-b*i)*s,(b*f-c*e)*s,B*s,(a*i-c*g)*s,(c*d-a*f)*s,C*s,(b*g-a*h)*s,(a*e-b*d)*s];
  }
  function rotate(q,v){
    const x=q[0],y=q[1],z=q[2],w=q[3];
    const tx=2*(y*v[2]-z*v[1]),ty=2*(z*v[0]-x*v[2]),tz=2*(x*v[1]-y*v[0]);
    return [v[0]+w*tx+(y*tz-z*ty),v[1]+w*ty+(z*tx-x*tz),v[2]+w*tz+(x*ty-y*tx)];
  }
  function toMatrix(q){
    const x=q[0],y=q[1],z=q[2],w=q[3],xx=x*x,yy=y*y,zz=z*z,xy=x*y,xz=x*z,yz=y*z,wx=w*x,wy=w*y,wz=w*z;
    return [1-2*(yy+zz),2*(xy-wz),2*(xz+wy),2*(xy+wz),1-2*(xx+zz),2*(yz-wx),2*(xz-wy),2*(yz+wx),1-2*(xx+yy)];
  }
  function updateFrame(b){
    b.R=toMatrix(b.q);
    b.iw=mulMM(mulMM(b.R,b.invInertia),transpose(b.R));   // inverse de l'inertie dans le repère monde
  }
  // inertia : nombre (sphère équivalente) ou tenseur 3×3 (tableau de 9) autour du centre de masse, axes du repère local.
  function create(o){
    let I=o.inertia;
    if(typeof I==='number')I=[I,0,0,0,I,0,0,0,I];
    I=I.slice();
    const eps=Math.max(1e-9,(I[0]+I[4]+I[8])/3*1e-3);I[0]+=eps;I[4]+=eps;I[8]+=eps;   // jamais singulier
    const inv=invert(I)||[1,0,0,0,1,0,0,0,1];
    let radius=0;for(const p of o.points)radius=Math.max(radius,Math.hypot(p[0],p[1],p[2]));
    const b={
      pos:o.position.slice(),q:(o.quaternion||[0,0,0,1]).slice(),v:(o.velocity||[0,0,0]).slice(),w:(o.angular||[0,0,0]).slice(),
      mass:o.mass,invMass:1/o.mass,invInertia:inv,points:o.points,radius,
      mu:o.friction===undefined?MU:o.friction,restitution:o.restitution===undefined?.12:o.restitution,
      gravity:o.gravity===undefined?GRAVITY:o.gravity,noSleep:!!o.noSleep,
      // amortissement angulaire (par seconde) au contact / en l'air : 4 / .4 par défaut (véhicules) ; les assemblages qui tombent en demandent moins
      contactAngDamp:o.contactAngularDamping===undefined?4:o.contactAngularDamping,airAngDamp:o.airAngularDamping===undefined?.4:o.airAngularDamping,
      still:0,rest:false,contacts:0,time:0
    };
    updateFrame(b);
    return b;
  }
  const pointVelocity=(b,r)=>{const wr=cross(b.w,r);return [b.v[0]+wr[0],b.v[1]+wr[1],b.v[2]+wr[2]];};
  function applyImpulse(b,r,J){
    b.v[0]+=J[0]*b.invMass;b.v[1]+=J[1]*b.invMass;b.v[2]+=J[2]*b.invMass;
    const dw=mulMV(b.iw,cross(r,J));b.w[0]+=dw[0];b.w[1]+=dw[1];b.w[2]+=dw[2];
  }
  // masse effective le long de la direction d, pour une impulsion appliquée au point r
  function effectiveInverseMass(b,r,d){const rd=cross(r,d),a=mulMV(b.iw,rd);return b.invMass+dot(rd,a);}

  // Plus proche face d'une boîte alignée sur les axes (objet {min:{x,y,z},max:{x,y,z}}) : distance signée (négative à l'intérieur)
  // et normale sortante. `best` conserve le meilleur candidat ; à égalité, la normale verticale vers le haut l'emporte.
  function boxContact(box,x,y,z,margin,best){
    const mn=box.min,mx=box.max;
    let sep=mn.x-x,axis=0,sign=-1,e=x-mx.x;
    if(e>sep){sep=e;sign=1;}
    e=mn.y-y;if(e>sep){sep=e;axis=1;sign=-1;}
    e=y-mx.y;if(e>sep){sep=e;axis=1;sign=1;}
    e=mn.z-z;if(e>sep){sep=e;axis=2;sign=-1;}
    e=z-mx.z;if(e>sep){sep=e;axis=2;sign=1;}
    if(sep>margin)return;
    const score=sep-(axis===1&&sign>0?1e-4:0);
    if(score<best.score){
      best.score=score;best.gap=sep;best.nx=axis===0?sign:0;best.ny=axis===1?sign:0;best.nz=axis===2?sign:0;best.found=true;
    }
  }
  const newBest=()=>({score:Infinity,gap:Infinity,nx:0,ny:1,nz:0,found:false});
  // Le centre de masse (origine du repère des points, projeté à l'horizontale) est-il dans l'enveloppe convexe des points d'appui (x,z) ?
  // Sans cela, un corps qui ne touche le sol que par un petit élément (ou une arête) passait « au repos » dès que sa vitesse chutait (au sommet d'un
  // basculement, par exemple) et restait figé en équilibre impossible.
  function originInsideHull(pts,margin){
    if(pts.length<3)return false;
    const p=pts.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    const cr=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
    const lo=[],up=[];
    for(const q of p){while(lo.length>=2&&cr(lo[lo.length-2],lo[lo.length-1],q)<=1e-9)lo.pop();lo.push(q);}
    for(let i=p.length-1;i>=0;i--){const q=p[i];while(up.length>=2&&cr(up[up.length-2],up[up.length-1],q)<=1e-9)up.pop();up.push(q);}
    lo.pop();up.pop();
    const hull=lo.concat(up);
    if(hull.length<3)return false;
    let area=0;
    for(let i=0;i<hull.length;i++){const a=hull[i],b=hull[(i+1)%hull.length];area+=a[0]*b[1]-b[0]*a[1];}
    if(Math.abs(area)*.5<2e-3)return false;                 // appui quasi linéaire : pas un vrai polygone
    for(let i=0;i<hull.length;i++){
      const a=hull[i],b=hull[(i+1)%hull.length],ex=b[0]-a[0],ez=b[1]-a[1];
      if((ex*(0-a[1])-ez*(0-a[0]))<-margin*Math.hypot(ex,ez))return false;
    }
    return true;
  }

  function step(b,h,world,hook){
    if(b.rest)return;
    updateFrame(b);
    if(hook){hook(b,h);}
    const invM=b.invMass,n=b.points.length;
    b.v[1]-=b.gravity*h;
    const speed0=Math.hypot(b.v[0],b.v[1],b.v[2])+Math.hypot(b.w[0],b.w[1],b.w[2])*b.radius;
    const margin=Math.max(.04,speed0*h*2+.04);
    const active=[],supportPts=[];let contacts=0,wallContact=false;
    for(let i=0;i<n;i++){
      const r=rotate(b.q,b.points[i]);
      const c=world.contact(b.pos[0]+r[0],b.pos[1]+r[1],b.pos[2]+r[2],margin);
      if(!c)continue;
      if(c.gap<.03){contacts++;if(c.ny>.5)supportPts.push([r[0],r[2]]);else if(Math.abs(c.ny)<.5)wallContact=true;}
      const nrm=[c.nx,c.ny,c.nz];
      const t1=cross(nrm,Math.abs(nrm[1])<.9?[0,1,0]:[1,0,0]);
      const l=Math.hypot(t1[0],t1[1],t1[2]);t1[0]/=l;t1[1]/=l;t1[2]/=l;
      const t2=cross(nrm,t1);
      const vn0=dot(pointVelocity(b,r),nrm);
      let bounce=-Infinity;
      if(vn0<-3&&c.gap<=Math.abs(vn0)*h*1.5)bounce=-b.restitution*vn0;   // petit rebond à l'impact
      active.push({r,n:nrm,t1,t2,gap:c.gap,bounce,
        kn:effectiveInverseMass(b,r,nrm),k1:effectiveInverseMass(b,r,t1),k2:effectiveInverseMass(b,r,t2),jn:0,j1:0,j2:0});
    }
    b.contacts=contacts;
    for(let it=0;it<ITERATIONS;it++){
      for(const c of active){
        let vn=dot(pointVelocity(b,c.r),c.n);
        let vmin=c.gap>=0?-c.gap/h:Math.min(-c.gap*BIAS,MAXPUSH);
        if(c.bounce>vmin)vmin=c.bounce;
        const acc=Math.max(0,c.jn+(vmin-vn)/c.kn),d=acc-c.jn;c.jn=acc;
        if(d!==0)applyImpulse(b,c.r,[c.n[0]*d,c.n[1]*d,c.n[2]*d]);
        if(c.gap<.05&&c.jn>0){                          // frottement de Coulomb : cône borné par mu × impulsion normale
          const vr=pointVelocity(b,c.r);
          let a1=c.j1-dot(vr,c.t1)/c.k1,a2=c.j2-dot(vr,c.t2)/c.k2;
          const cap=b.mu*c.jn,len=Math.hypot(a1,a2);
          if(len>cap&&len>0){a1*=cap/len;a2*=cap/len;}
          const d1=a1-c.j1,d2=a2-c.j2;c.j1=a1;c.j2=a2;
          applyImpulse(b,c.r,[c.t1[0]*d1+c.t2[0]*d2,c.t1[1]*d1+c.t2[1]*d2,c.t1[2]*d1+c.t2[2]*d2]);
        }
      }
    }
    // intégration
    b.pos[0]+=b.v[0]*h;b.pos[1]+=b.v[1]*h;b.pos[2]+=b.v[2]*h;
    const q=b.q,wx=b.w[0],wy=b.w[1],wz=b.w[2];
    const dq=[.5*h*(q[3]*wx+wy*q[2]-wz*q[1]),.5*h*(q[3]*wy+wz*q[0]-wx*q[2]),.5*h*(q[3]*wz+wx*q[1]-wy*q[0]),.5*h*(-(wx*q[0]+wy*q[1]+wz*q[2]))];
    q[0]+=dq[0];q[1]+=dq[1];q[2]+=dq[2];q[3]+=dq[3];
    const len=Math.hypot(q[0],q[1],q[2],q[3])||1;q[0]/=len;q[1]/=len;q[2]/=len;q[3]/=len;
    // amortissement (air + pertes aux contacts)
    const lin=1-.05*h,ang=Math.max(0,contacts?1-b.contactAngDamp*h:1-b.airAngDamp*h);
    b.v[0]*=lin;b.v[1]*=lin;b.v[2]*=lin;b.w[0]*=ang;b.w[1]*=ang;b.w[2]*=ang;
    b.time+=h;
    if(b.noSleep)return;
    // repos : au contact, quasi immobile pendant REST_TIME
    const speed=Math.hypot(b.v[0],b.v[1],b.v[2]),spin=Math.hypot(b.w[0],b.w[1],b.w[2]);
    // Il ne s'endort que s'il est réellement stable : centre de masse au-dessus de son polygone d'appui (ou appuyé contre un mur).
    // Sinon la gravité continue de le faire basculer, même très lentement.
    const stable=wallContact||originInsideHull(supportPts,.02);
    if(contacts>=2&&speed<.2&&spin<.35&&stable)b.still+=h;else b.still=0;
    if(b.still>=REST_TIME||(b.time>10&&(stable||b.time>25))){b.rest=true;b.v=[0,0,0];b.w=[0,0,0];}
  }
  return {create,step,rotate,toMatrix,updateFrame,applyImpulse,pointVelocity,effectiveInverseMass,boxContact,newBest,mulMV,GRAVITY};
})();


// Construction par connecteurs LDraw : catalogue, prévisualisation, accrochage et collisions.
// Chargé après figure.js (loadDatModel / LDRAW_SCALE) et avant app.js.
(()=>{
  'use strict';

  const placed=new Map(),templates=new Map();
  const placedCollisionData=new WeakMap();
  let placementRevision=0;
  let lastGhostUpdate=0;
  let lastGhostState='';
  let rejectReason='',debugOn=false,lastLogged='';   // diagnostic : BrickBuilder.setDebug(true) dans la console
  let lastReport=null;                              // dernier bilan de chooseCandidate() : lu par le menu « Jonctions » (connector-debug.js)
  let parts=[],selectedId=null,selected=null,ghost=null,ghostKey='',lastCandidate=null,loading=new Map();
  let pendingAssembly=null,assemblyGhosts=[];
  // Mains vides / morceau saisi : handEmpty = aucune pièce choisie ; grab = morceau posé qu'on tient (ses pièces d'origine, retirées de `placed`
  // mais conservées : à la pose on les REPLACE au lieu de les détruire puis de les recréer) ; shiftHeld : Maj au dernier clic (une seule pièce).
  let grab=null,grabBusy=false,handEmpty=false,handBeforeEmpty=null,shiftHeld=false;
  let ghostPhases={};   // temps (ms) des étapes du dernier recalcul du fantôme, affichés dans l'avertissement « updateGhost lent »
  let manualSlide={key:'',offset:0,angle:0},ghostAxis=null;
  let manualHinge={key:'',angle:0,revision:-1},ghostHinge=null;   // charnière : angle manuel du fantôme autour de l'axe de charnière ; ghostHinge = charnière courante du fantôme
  let manualBall={key:'',quat:null,revision:-1},ghostBall=null;   // rotule : réglage manuel du fantôme (quaternion monde autour du centre de la boule) ; ghostBall : rotule courante du fantôme   // réglage manuel du fantôme sur une barre / un axe (molette, Maj + molette) ; ghostAxis : accroche courante du fantôme
  let assemblyCtx=null,assemblyMembersCache=null,assemblyDiag='',assemblyInfo='',assemblyInfoLogged='',assemblySmartOn=false,assemblyGripCache=null;   // accroche intelligente d'un assemblage : voir chooseAssemblyCandidate()
  let slideDrag=null,ballDrag=null;
  let aimRay=null,aimHitDistance=Infinity;           // rayon de visée du dernier pickTarget() : sert à poser une pièce n'importe où le long d'un axe                              // glissement Technic en cours (clic molette) : voir beginSlide()
  const fallingAssemblies=new Set();
  const remotePending=new Set(),remoteRemoved=new Set(),remoteLatest=new Map();
  const PHYSICS={gravity:26,maxFall:40,connectorTolerance:.22,supportTolerance:.06,maxLift:2.4,anchorTolerance:.3};
  // UNE seule définition de « deux connecteurs sont emboîtés », partagée par la collision (collides), la connectivité (connectedComponents)
  // et le glissement Technic. Avant : .28 / .10 d'un côté, .22 / .055 de l'autre : une pose acceptée comme emboîtée pouvait être jugée
  // « non connectée » juste après, et la pièce tombait. LINK_ALIGN : produit scalaire maximal des axes (opposés) ; l'ancien −0,72
  // acceptait 44° d'écart.
  const LINK_FLOOR=PHYSICS.connectorTolerance,LINK_PAD=.055,LINK_ALIGN=-.9;
  const JOINT_SLACK=.15;      // enfoncement toléré au-delà de la profondeur d'un couple tenon / creux
  const dynamicObjects=new WeakSet();   // pièces en mouvement hors du système de pose (véhicule en conduite)
  const activeDynamic=new Set();        // idem, énumérable : sert au compteur de version (synchronisation réseau)
  let activeTick=0;
  const MAX_PIECES=4000;                // plafond de pièces posées (performance, sauvegarde, anti-abus)

  // Équilibre différé : regroupe les évaluations (une rafale de pièces distantes ne déclenche qu'un seul calcul) ;
  // holdSettle(true/false) la suspend pendant une restauration pour ne pas faire tomber une structure à moitié chargée.
  let settleTimer=0,settleHold=0,settlePending=false;
  // ======================= Annuler / rétablir (Ctrl+Z, Ctrl+Y ou Ctrl+Maj+Z) =======================
  // Chaque étape ne retient que les pièces modifiées par le joueur : les autres (multijoueur) ne sont pas touchées.
  const HIST_MAX=100,undoStack=[],redoStack=[];
  let histBefore=null,histTime=0,histAsync=0,histRunning=false,histEpoch=0;
  const histUid=o=>String(o.userData.remoteId||o.userData.placementId||'');
  const histEntry=(o,matrix)=>({id:o.userData.partId,color:o.userData.partColor||0xffffff,matrix});
  function histSnap(){
    const map=new Map();
    placed.forEach(o=>{o.updateWorldMatrix(true,false);map.set(histUid(o),histEntry(o,(o.userData.creature?crRestMatrix(o):o.matrixWorld).toArray()));});
    if(grab)grab.members.forEach(m=>{if(!m.removed)map.set(histUid(m.object),histEntry(m.object,m.orig.slice()));});
    return map;
  }
  const histStable=()=>!grab&&!grabBusy&&!histAsync&&!slideDrag&&!pivotDrag&&!ballDrag&&!settlePending&&!settleTimer&&!fallingAssemblies.size&&!remotePending.size;
  const histSame=(a,b)=>!!a&&!!b&&a.matrix.every((v,i)=>Math.abs(v-b.matrix[i])<1e-3);
  function histCommit(){
    if(!histBefore||histRunning||!histStable())return;
    const after=histSnap(),op=new Map();
    histBefore.forEach((a,uid)=>{const b=after.get(uid);if(!histSame(a,b))op.set(uid,[a,b||null]);});
    after.forEach((b,uid)=>{if(!histBefore.has(uid))op.set(uid,[null,b]);});
    histBefore=null;
    if(!op.size)return;
    undoStack.push(op);if(undoStack.length>HIST_MAX)undoStack.shift();
    redoStack.length=0;
  }
  // À appeler AVANT une action du joueur. Les crans de molette rapprochés forment une seule étape.
  function histMark(newStep){
    if(histRunning)return;
    const now=performance.now();
    if(newStep||now-histTime>500)histCommit();
    if(!histBefore)histBefore=histSnap();
    histTime=now;
  }
  function histReset(){undoStack.length=redoStack.length=0;histBefore=null;histEpoch++;}
  async function histApply(redo){
    if(histRunning)return;
    if(!histStable()){buildHint('Attends la fin du mouvement',1200);return;}
    histCommit();
    const from=redo?redoStack:undoStack,to=redo?undoStack:redoStack,op=from.pop();
    if(!op){buildHint(redo?'Rien à rétablir':'Rien à annuler',1200);return;}
    histRunning=true;const epoch=histEpoch;
    try{
      const templates=new Map();
      for(const pair of op.values()){const t=pair[redo?1:0];if(t&&!templates.has(t.id))templates.set(t.id,await loadPart(t.id));}
      if(epoch!==histEpoch)return;                  // partie vidée pendant le chargement
      if(!histStable()){from.push(op);return;}
      const current=new Map();placed.forEach((o,key)=>current.set(histUid(o),[key,o]));
      for(const [uid,pair] of [...op]){
        const target=pair[redo?1:0],found=current.get(uid);
        let object=found&&found[1];
        if(object&&(object.userData.creature||object.parent!==scene))continue;
        if(!target){if(object){placed.delete(found[0]);disposeObject(object);}continue;}
        const created=!object;
        if(created){
          // Nouvel identifiant : en multijoueur, celui d'une pièce supprimée est refusé par les autres joueurs.
          const fresh='p'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
          object=clonePart(templates.get(target.id),target.color,false);
          Object.assign(object.userData,{partColor:target.color,placementId:fresh,partPlacement:true});
          for(const step of [op,...undoStack,...redoStack])if(step.has(uid)){step.set(fresh,step.get(uid));step.delete(uid);}
        }
        object.matrix.fromArray(target.matrix);
        object.matrix.decompose(object.position,object.quaternion,object.scale);
        object.matrixAutoUpdate=true;
        if(created){scene.add(object);placed.set(object.userData.placementId,object);}
        object.updateMatrixWorld(true);
        placedCollisionData.delete(object);placedDataFor(object);   // recalcul obligatoire : l'ancien cache garde la position d'avant l'annulation
      }
      to.push(op);
      placementRevision++;lastCandidate=null;lastGhostState='';lastGhostUpdate=0;
      settleSoon(60);
      buildHint(redo?'Action rétablie':'Action annulée',1000);
    }catch(error){from.push(op);console.error('[Construction] annulation impossible :',error);}
    finally{histRunning=false;}
  }
  setInterval(()=>{if(performance.now()-histTime>500)histCommit();},250);
  // Enregistrés avant les autres écouteurs : l'état est mémorisé avant tout déplacement à la molette.
  window.addEventListener('wheel',()=>{if(typeof build!=='undefined'&&build&&placed.size&&!pendingAssembly)histMark(false);},{capture:true,passive:true});
  window.addEventListener('pointerdown',e=>{if(e.button===1&&typeof build!=='undefined'&&build)histMark(true);},true);
  window.addEventListener('keydown',e=>{
    if(!(e.ctrlKey||e.metaKey)||e.altKey||typeof build==='undefined'||!build)return;
    const t=e.target;if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.isContentEditable))return;
    const key=String(e.key||'').toLowerCase();
    if(key!=='z'&&key!=='y')return;
    e.preventDefault();e.stopImmediatePropagation();   // sinon Z ferait aussi avancer le personnage
    histApply(key==='y'||e.shiftKey);
  },true);
  function settleSoon(delay){
    if(settleHold>0){settlePending=true;return;}
    clearTimeout(settleTimer);
    settleTimer=setTimeout(()=>{
      settleTimer=0;
      try{detachUnsupportedAssemblies();}catch(error){console.warn('[Construction] équilibre non évalué :',error);}
    },delay||0);
  }
  function holdSettle(on){
    settleHold=Math.max(0,settleHold+(on?1:-1));
    if(!settleHold&&settlePending){settlePending=false;settleSoon(60);}
  }
  // Fin de restauration : évalue l'équilibre TOUT DE SUITE (et annule celui que holdSettle(false) aurait différé), pendant que l'écran de
  // chargement est encore là. Avant, ce calcul (composantes connexes + équilibre de toute la scène) tombait en pleine partie, ~60 ms
  // après la fin du chargement, sous forme d'un gros gel.
  function flushSettle(){
    clearTimeout(settleTimer);settleTimer=0;settlePending=false;
    try{detachUnsupportedAssemblies();}catch(error){console.warn('[Construction] équilibre non évalué :',error);}
  }

  // Une pièce ne peut être qu'à l'échelle 1 (rotation + translation) : toute autre matrice (échelle, cisaillement,
  // symétrie) viendrait d'un message corrompu ou malveillant et fabriquerait des boîtes de collision géantes.
  function isRigidMatrix(m){
    if(!Array.isArray(m)||m.length!==16||!m.every(Number.isFinite))return false;
    if(Math.abs(m[3])>1e-5||Math.abs(m[7])>1e-5||Math.abs(m[11])>1e-5||Math.abs(m[15]-1)>1e-5)return false;
    if(Math.abs(m[12])>5e4||Math.abs(m[13])>5e4||Math.abs(m[14])>5e4)return false;
    const c=[[m[0],m[1],m[2]],[m[4],m[5],m[6]],[m[8],m[9],m[10]]];
    for(const v of c)if(Math.abs(Math.hypot(v[0],v[1],v[2])-1)>.02)return false;
    const d=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    if(Math.abs(d(c[0],c[1]))>.02||Math.abs(d(c[0],c[2]))>.02||Math.abs(d(c[1],c[2]))>.02)return false;
    const x=[c[0][1]*c[1][2]-c[0][2]*c[1][1],c[0][2]*c[1][0]-c[0][0]*c[1][2],c[0][0]*c[1][1]-c[0][1]*c[1][0]];
    return d(x,c[2])>0;
  }

  const EPS=.025;
  const tyreClearance=()=>2*LDRAW_SCALE;   // marge de collision d'un pneu (voir collides), en unités du jeu (2 LDU)
  const COLLISION_CELL_SIZE=2;
  const GHOST_UPDATE_INTERVAL=30;
  const GHOST_MAX_INTERVAL=160;
  const POSE_BUDGET_MS=12;       // temps max passé à essayer des poses d'emboîtement par recalcul (voir chooseCandidate)
  // Pièce verrouillée (F) : quand la pose visée est gênée, on « glisse » vers la pose libre la plus proche plutôt que de rester bloqué.
  // Distance maximale (en tenons) entre le centre de la pose gênée et celui de la pose de repli acceptée.
  const LOCK_SLIDE_MAX=2;
  const POSE_MIN_TRIES=16;       // … mais au moins ce nombre de poses sont toujours essayées
  let ghostCost=0,ghostComputed=false;               // coût lissé (ms) du dernier recalcul du fantôme
  const UP=new THREE.Vector3(0,1,0);
  const playerHeight=()=>window.getCharacterDimensions?window.getCharacterDimensions().height:4.9;
  const baseMatrix=new THREE.Matrix4()
    .makeRotationX(Math.PI)
    .multiply(new THREE.Matrix4().makeScale(LDRAW_SCALE,LDRAW_SCALE,LDRAW_SCALE));

  const toGamePoint=a=>new THREE.Vector3(a[0],a[1],a[2]).applyMatrix4(baseMatrix);
  const toGameDirection=a=>new THREE.Vector3(a[0],a[1],a[2]).transformDirection(baseMatrix);
  const isColor16=m=>String(m&&m.userData&&m.userData.code)==='16'||String(m&&m.name)==='16';


  // ---------- Hitbox réelle : affinage des boîtes voxelisées sur la VRAIE surface de la pièce ----------
  // Les boîtes issues de BrickConnectors.analyze sont voxelisées grossièrement (pas de 4 LDU) : elles débordent de la surface réelle
  // (jusqu'à 1 voxel de chaque côté) et « remplissent » tous les creux, alors que la tolérance de collision (EPS + marges, voir collides)
  // n'est que de ~0,8 LDU. Deux pièces qui s'emboîtent en arc de cercle, sans se toucher, se « chevauchaient » donc par leurs boîtes.
  // Avant : seuls les tunnels traversant la pièce de part en part étaient évidés. Maintenant, on rasterise la surface (les triangles) sur une
  // grille fine et on retire des boîtes TOUTE case vide « ouverte », c'est-à-dire qui voit l'extérieur en ligne droite selon un des 6 sens
  // sur un faisceau de 3×3 cases (arc, rainure, garde-boue, débord de voxel…), puis on rapproche les faces ainsi créées de la surface.
  // Les creux d'emboîtement (dessous d'une brique, logement d'un tenon) sont évidés comme le reste : le calage en hauteur (seatInfo) lit
  // désormais les boîtes d'ORIGINE (userData.partSeatBoxes), il ne dépend donc plus du remplissage des creux. Les boîtes sans aucun vide
  // sont renvoyées telles quelles ; si la pièce devient trop fragmentée, ou en cas d'erreur, toutes les boîtes d'origine aussi.
  const VOID_CELL_LDU=1,VOID_MAX_CELLS=400000,VOID_MIN_CARVED=6,VOID_MAX_BOXES=900,VOID_MERGE_MAX=1600;
  const BIG=1<<20,SURFACE_INSET=.3;   // demi-case ≈ erreur moyenne de la grille ; .3 garde les marches fines et détecte une pénétration dès ~0,5 LDU
  function refineBoxesToSurface(coarseBoxes,triangleArrays,stats){
    try{
      if(!coarseBoxes.length||!triangleArrays||!triangleArrays.length)return coarseBoxes;
      const total=new THREE.Box3().makeEmpty();
      coarseBoxes.forEach(b=>{total.expandByPoint(new THREE.Vector3(...b.min));total.expandByPoint(new THREE.Vector3(...b.max));});
      if(total.isEmpty())return coarseBoxes;
      const size=total.getSize(new THREE.Vector3());
      let cell=VOID_CELL_LDU*LDRAW_SCALE;
      const volume=Math.max(size.x,cell)*Math.max(size.y,cell)*Math.max(size.z,cell);
      if(volume/(cell*cell*cell)>VOID_MAX_CELLS)cell=Math.cbrt(volume/VOID_MAX_CELLS);
      // Pièce très fragmentée à cette résolution : on retente une fois avec des cases deux fois plus grosses avant de renoncer.
      for(let attempt=0;attempt<2;attempt++,cell*=2){
        const result=refineAtResolution(coarseBoxes,triangleArrays,total,size,cell,stats);
        if(result===null)return coarseBoxes;                       // rien à retirer
        if(result.length&&result.length<=VOID_MAX_BOXES)return result;
      }
      return coarseBoxes;
    }catch(error){
      console.warn('[Construction] affinage des boîtes de collision impossible :',error&&error.message||error);
      return coarseBoxes;
    }
  }

  function refineAtResolution(coarseBoxes,triangleArrays,total,size,cell,stats){
    const origin=total.min.clone().subScalar(cell);                                  // 1 case de marge de chaque côté
    const nx=Math.ceil(size.x/cell)+3,ny=Math.ceil(size.y/cell)+3,nz=Math.ceil(size.z/cell)+3;
    const N=nx*ny*nz;
    const index=(x,y,z)=>(x*ny+y)*nz+z;
    const surface=new Uint8Array(N);
    const mark=(px,py,pz)=>{
      const x=Math.floor((px-origin.x)/cell),y=Math.floor((py-origin.y)/cell),z=Math.floor((pz-origin.z)/cell);
      if(x>=0&&y>=0&&z>=0&&x<nx&&y<ny&&z<nz)surface[index(x,y,z)]=1;
    };
    // Rasterisation de chaque triangle par échantillonnage à ½ case : aucune case touchée ne reste vide.
    const step=cell*.5;
    for(const a of triangleArrays){
      for(let i=0;i+8<a.length;i+=9){
        const ax=a[i],ay=a[i+1],az=a[i+2],bx=a[i+3],by=a[i+4],bz=a[i+5],cx=a[i+6],cy=a[i+7],cz=a[i+8];
        const longest=Math.max(Math.hypot(bx-ax,by-ay,bz-az),Math.hypot(cx-ax,cy-ay,cz-az),Math.hypot(cx-bx,cy-by,cz-bz));
        const n=Math.max(1,Math.min(400,Math.ceil(longest/step)));
        for(let u=0;u<=n;u++)for(let v=0;u+v<=n;v++){
          const s=u/n,t=v/n,w=1-s-t;
          mark(ax*w+bx*s+cx*t,ay*w+by*s+cy*t,az*w+bz*s+cz*t);
        }
      }
    }

    // Pour chaque ligne de cases et chaque axe : première et dernière case de surface rencontrées.
    const fX=new Int32Array(ny*nz).fill(BIG),lX=new Int32Array(ny*nz).fill(-1);
    const fY=new Int32Array(nx*nz).fill(BIG),lY=new Int32Array(nx*nz).fill(-1);
    const fZ=new Int32Array(nx*ny).fill(BIG),lZ=new Int32Array(nx*ny).fill(-1);
    for(let x=0;x<nx;x++)for(let y=0;y<ny;y++)for(let z=0;z<nz;z++){
      if(!surface[index(x,y,z)])continue;
      let k=y*nz+z;if(x<fX[k])fX[k]=x;if(x>lX[k])lX[k]=x;
      k=x*nz+z;if(y<fY[k])fY[k]=y;if(y>lY[k])lY[k]=y;
      k=x*ny+y;if(z<fZ[k])fZ[k]=z;if(z>lZ[k])lZ[k]=z;
    }
    // Faisceau de 3×3 lignes : une case est « ouverte » si TOUT le faisceau est libre jusqu'au bord de la grille (robuste aux trous
    // isolés de la rasterisation : une seule case de surface manquante ne suffit jamais à vider l'intérieur d'une pièce pleine).
    const bundle=(first,last,A,B)=>{
      const bf=new Int32Array(A*B).fill(BIG),bl=new Int32Array(A*B).fill(-1);
      for(let a=0;a<A;a++)for(let b=0;b<B;b++){
        let mf=BIG,ml=-1;
        for(let da=-1;da<=1;da++){const ia=a+da;if(ia<0||ia>=A)continue;
          for(let db=-1;db<=1;db++){const ib=b+db;if(ib<0||ib>=B)continue;
            const k=ia*B+ib;if(first[k]<mf)mf=first[k];if(last[k]>ml)ml=last[k];}}
        bf[a*B+b]=mf;bl[a*B+b]=ml;
      }
      return {bf,bl};
    };
    const BX=bundle(fX,lX,ny,nz),BY=bundle(fY,lY,nx,nz),BZ=bundle(fZ,lZ,nx,ny);

    // Cases couvertes par les boîtes d'origine (seules celles-ci peuvent être évidées).
    const covered=new Uint8Array(N);
    const range=b=>[
      Math.max(0,Math.floor((b.min[0]-origin.x)/cell+1e-6)),Math.min(nx-1,Math.ceil((b.max[0]-origin.x)/cell-1e-6)-1),
      Math.max(0,Math.floor((b.min[1]-origin.y)/cell+1e-6)),Math.min(ny-1,Math.ceil((b.max[1]-origin.y)/cell-1e-6)-1),
      Math.max(0,Math.floor((b.min[2]-origin.z)/cell+1e-6)),Math.min(nz-1,Math.ceil((b.max[2]-origin.z)/cell-1e-6)-1)];
    const ranges=coarseBoxes.map(range);
    for(const r of ranges)for(let x=r[0];x<=r[1];x++)for(let y=r[2];y<=r[3];y++)for(let z=r[4];z<=r[5];z++)covered[index(x,y,z)]=1;

    // 1) Tunnels (ancienne règle, toujours évidés) et 2) cases ouvertes d'un seul côté.
    const tunnel=new Uint8Array(N),open=new Uint8Array(N);
    let tunnelCount=0,openCount=0;
    for(let x=0;x<nx;x++)for(let y=0;y<ny;y++)for(let z=0;z<nz;z++){
      const i=index(x,y,z);
      if(!covered[i]||surface[i])continue;
      const kx=y*nz+z,ky=x*nz+z,kz=x*ny+y;
      if(BX.bf[kx]===BIG||BY.bf[ky]===BIG||BZ.bf[kz]===BIG){tunnel[i]=1;tunnelCount++;continue;}
      if(x<BX.bf[kx]||x>BX.bl[kx]||y<BY.bf[ky]||y>BY.bl[ky]||z<BZ.bf[kz]||z>BZ.bl[kz]){open[i]=1;openCount++;}
    }
    // Une couche de plus : les cases vides collées à une case ouverte (le faisceau 3×3 ne descend pas jusque dans les angles rentrants).
    const grow=[];
    const nb=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
    for(let x=0;x<nx;x++)for(let y=0;y<ny;y++)for(let z=0;z<nz;z++){
      const i=index(x,y,z);
      if(!covered[i]||surface[i]||tunnel[i]||open[i])continue;
      for(const d of nb){
        const X=x+d[0],Y=y+d[1],Z=z+d[2];
        if(X<0||Y<0||Z<0||X>=nx||Y>=ny||Z>=nz)continue;
        if(open[index(X,Y,Z)]){grow.push(i);break;}
      }
    }
    for(const i of grow)open[i]=1;
    openCount+=grow.length;

    const carved=new Uint8Array(N);
    let carvedCount=0;
    for(let i=0;i<N;i++)if(tunnel[i]||open[i]){carved[i]=1;carvedCount++;}
    if(stats){stats.cell=cell;stats.carved=carvedCount;stats.tunnel=tunnelCount;}
    if(carvedCount<VOID_MIN_CARVED)return null;

    // Les boîtes qui touchent un vide sont redécoupées (fusion gloutonne des cases pleines, bords d'origine conservés) ; les autres restent intactes.
    const result=[];
    const cellMin=(i,axis)=>origin[axis]+i*cell;
    // Face créée par l'évidement (une case ouverte la touche) : elle passe par une case de surface pleine, où la vraie surface se trouve en
    // moyenne à mi-case. On la rentre donc de SURFACE_INSET cases : c'est la tolérance de la grille, qui remplace le débord de 1 case
    // sans jamais écraser une paroi fine (au plus ¼ de l'épaisseur par côté). Les faces d'origine et les joints entre boîtes ne bougent pas.
    const dims=[nx,ny,nz];
    const tighten=(mn,mx,lo,hi)=>{
      for(let axis=0;axis<3;axis++){
        const t=mx[axis]-mn[axis],ins=Math.min(cell*SURFACE_INSET,t*.25);
        for(const sign of [-1,1]){
          const out=sign<0?lo[axis]-1:hi[axis]+1;
          if(out<0||out>=dims[axis])continue;
          const A=(axis+1)%3,B=(axis+2)%3;
          let exposed=false;
          for(let p=lo[A];p<=hi[A]&&!exposed;p++)for(let q=lo[B];q<=hi[B];q++){
            const c=[0,0,0];c[axis]=out;c[A]=p;c[B]=q;
            if(carved[index(c[0],c[1],c[2])]){exposed=true;break;}
          }
          if(!exposed)continue;
          if(sign<0)mn[axis]+=ins;else mx[axis]-=ins;
        }
      }
    };
    for(let bi=0;bi<coarseBoxes.length;bi++){
      const b=coarseBoxes[bi],[x0,x1,y0,y1,z0,z1]=ranges[bi];
      let touches=false;
      for(let x=x0;x<=x1&&!touches;x++)for(let y=y0;y<=y1&&!touches;y++)for(let z=z0;z<=z1;z++)if(carved[index(x,y,z)]){touches=true;break;}
      if(!touches){result.push(b);continue;}
      const sx=x1-x0+1,sy=y1-y0+1,sz=z1-z0+1;
      const used=new Uint8Array(sx*sy*sz);
      const local=(x,y,z)=>((x-x0)*sy+(y-y0))*sz+(z-z0);
      const solid=(x,y,z)=>!carved[index(x,y,z)]&&!used[local(x,y,z)];
      for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)for(let z=z0;z<=z1;z++){
        if(!solid(x,y,z))continue;
        let ex=x;while(ex+1<=x1&&solid(ex+1,y,z))ex++;
        let ez=z;
        grow:while(ez+1<=z1){for(let k=x;k<=ex;k++)if(!solid(k,y,ez+1))break grow;ez++;}
        let ey=y;
        grow2:while(ey+1<=y1){for(let k=x;k<=ex;k++)for(let m=z;m<=ez;m++)if(!solid(k,ey+1,m))break grow2;ey++;}
        for(let k=x;k<=ex;k++)for(let l=y;l<=ey;l++)for(let m=z;m<=ez;m++)used[local(k,l,m)]=1;
        const mn=[Math.max(b.min[0],cellMin(x,'x')),Math.max(b.min[1],cellMin(y,'y')),Math.max(b.min[2],cellMin(z,'z'))];
        const mx=[Math.min(b.max[0],cellMin(ex+1,'x')),Math.min(b.max[1],cellMin(ey+1,'y')),Math.min(b.max[2],cellMin(ez+1,'z'))];
        tighten(mn,mx,[x,y,z],[ex,ey,ez]);
        result.push({min:mn,max:mx});
      }
    }
    const good=result.filter(r=>r.max[0]-r.min[0]>1e-6&&r.max[1]-r.min[1]>1e-6&&r.max[2]-r.min[2]>1e-6);
    return good.length<=VOID_MERGE_MAX?mergeCoplanarBoxes(good):good;
  }

  // Fusionne les boîtes qui se touchent par une face entière (mêmes étendues sur deux axes) : moins de boîtes = collisions moins chères.
  function mergeCoplanarBoxes(boxes){
    const tol=1e-6,list=boxes.map(b=>({min:b.min.slice(),max:b.max.slice()}));   // copies : les boîtes d'origine ne sont jamais modifiées
    for(let pass=0;pass<8;pass++){
      let merged=false;
      for(let i=0;i<list.length;i++){
        const a=list[i];if(!a)continue;
        for(let j=i+1;j<list.length;j++){
          const b=list[j];if(!b)continue;
          for(let axis=0;axis<3;axis++){
            const p=(axis+1)%3,q=(axis+2)%3;
            if(Math.abs(a.min[p]-b.min[p])>tol||Math.abs(a.max[p]-b.max[p])>tol||Math.abs(a.min[q]-b.min[q])>tol||Math.abs(a.max[q]-b.max[q])>tol)continue;
            if(a.max[axis]<b.min[axis]-tol||b.max[axis]<a.min[axis]-tol)continue;
            a.min[axis]=Math.min(a.min[axis],b.min[axis]);a.max[axis]=Math.max(a.max[axis],b.max[axis]);
            list[j]=null;merged=true;break;
          }
        }
      }
      if(!merged)break;
    }
    return list.filter(Boolean);
  }

  // Axes : longueur d'emboîtement et butée lues dans le .dat. Le journal du glissement montrait un axe « Technic Axle 3 with Stop » de 0,4 tenon (8 LDU) au lieu de
  // 58 LDU : le recouvrement minimal exigé avec le trou (SLIDE_KEEP_OVERLAP) rendait alors l'axe immobile. Le .dat donne la vraie longueur : `axle.dat` est
  // un prisme en croix de longueur 1 selon son axe y local, mis à l'échelle par la matrice de la ligne (24316 : 58 LDU de -30 à 28). Un disque ou un cylindre
  // plus large que le trou (rayon > 6,8) posé sur l'axe contre un bout en fait une butée : ce bout n'est pas insérable, l'autre est marqué `stopped`.
  function fixAxlesFromSource(entry,analysis,sourceText){
    try{
      const dot=(u,v)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2],sub=(u,v)=>[u[0]-v[0],u[1]-v[1],u[2]-v[2]],len=u=>Math.hypot(u[0],u[1],u[2]);
      const shapes=[],segments=[];
      String(sourceText).split(/\r?\n/).forEach(line=>{
        const t=line.trim().split(/\s+/);
        if(t[0]!=='1'||t.length<15)return;
        const n=t.slice(2,14).map(Number),name=t.slice(14).join(' ').toLowerCase();
        if(n.some(v=>!Number.isFinite(v)))return;
        const [x,y,z,a,b,c,d,e,f,g,h,i]=n;
        if(name==='axle.dat')segments.push({p0:[x,y,z],v:[b,e,h]});
        else if(/^(\d+-)?\d+(disc|cylc|cyli|ring\d*|cyls?\d*)\.dat$/.test(name)||/^\d+-\d+(disc|cylc|cyli|cyls|cyls2|ring\d*)\.dat$/.test(name))
          shapes.push({at:[x,y,z],radius:Math.max(Math.hypot(a,d,g),Math.hypot(c,f,i))});
      });
      let changed=0,dropped=0,marked=0;
      segments.forEach(seg=>{
        const L=len(seg.v);if(!(L>=8))return;
        const u=seg.v.map(q=>q/L),p1=[seg.p0[0]+seg.v[0],seg.p0[1]+seg.v[1],seg.p0[2]+seg.v[2]];
        const onLine=pt=>{const r=sub(pt,seg.p0),al=dot(r,u),perp=len([r[0]-al*u[0],r[1]-al*u[1],r[2]-al*u[2]]);return perp<1.2?al:null;};
        // Butée : disque / cylindre large sur l'axe, contre le bout 0 (début) ou le bout 1 (fin).
        const stopAt=[false,false],stopR=[0,0];
        shapes.forEach(s=>{
          if(!(s.radius>6.8&&s.radius<=20))return;
          const al=onLine(s.at);if(al===null)return;
          if(Math.abs(al)<=1.5){stopAt[0]=true;stopR[0]=Math.max(stopR[0],s.radius);}else if(Math.abs(al-L)<=1.5){stopAt[1]=true;stopR[1]=Math.max(stopR[1],s.radius);}
        });
        if(stopAt[0]&&stopAt[1]){stopAt[0]=stopAt[1]=false;}
        const keep=[];
        analysis.connectors.forEach(c=>{
          if(!c.rod||Math.abs((c.radius||0)-6)>.6||!c.axis||!c.position){keep.push(c);return;}
          const al=onLine(c.position),side=dot(c.axis,u);
          if(al===null||Math.abs(side)<.95){keep.push(c);return;}
          // bout 1 = fin (axe sortant dans le sens +u), bout 0 = début (sortant dans le sens -u)
          const endIndex=side>0?1:0,endAlong=endIndex?L:0;
          if(Math.abs(al-endAlong)>4){keep.push(c);return;}
          if(stopAt[endIndex]){dropped++;return;}                        // bout contre la butée : pas insérable
          const farAlong=endIndex?0:L,depth=Math.abs(al-farAlong);
          if(depth>(c.depth||0)+.5){c.depth=depth;changed++;}
          if(stopAt[1-endIndex]&&!c.stopped){c.stopped=true;c.stopRadius=stopR[1-endIndex];marked++;}
          keep.push(c);
        });
        analysis.connectors.splice(0,analysis.connectors.length,...keep);
      });
      // Bibliothèque LDraw 2025-09 : l'axe à butée n'est plus un `axle.dat` étiré mais un seul embout `axleend2.dat` + le disque de la butée ; ldraw-scan.js
      // n'a alors aucun embout en vis-à-vis et donne 8 LDU par défaut. La longueur de l'axe est la distance du bout au disque de butée, posé sur la même droite.
      analysis.connectors.slice().forEach(c=>{
        if(!c.rod||c.stopped||Math.abs((c.radius||0)-6)>.6||(c.depth||0)>8.5||!c.axis||!c.position)return;
        const inward=c.axis.map(q=>-q);let best=null,bestAlong=Infinity;
        shapes.forEach(s=>{
          if(!(s.radius>6.8&&s.radius<=20))return;
          const r=sub(s.at,c.position),al=dot(r,inward),perp=len([r[0]-al*inward[0],r[1]-al*inward[1],r[2]-al*inward[2]]);
          if(al>8.5&&perp<1.2&&al<bestAlong){best=s;bestAlong=al;}
        });
        if(!best)return;
        c.depth=bestAlong;c.stopped=true;c.stopRadius=best.radius;changed++;
        // faux bout côté butée (même droite, sens opposé, contre le disque) : retiré
        for(let k=analysis.connectors.length-1;k>=0;k--){
          const o=analysis.connectors[k];
          if(o===c||!o.rod||!o.axis||!o.position||dot(o.axis,c.axis)>-.95)continue;
          const r=sub(o.position,c.position),al=dot(r,inward),perp=len([r[0]-al*inward[0],r[1]-al*inward[1],r[2]-al*inward[2]]);
          if(perp<1.2&&Math.abs(al-bestAlong)<=4){analysis.connectors.splice(k,1);dropped++;}
        }
      });
      // Axes restés très courts (8 LDU) malgré tout : on le dit, avec les lignes du .dat concernées (pour comprendre la structure de la pièce).
      const shortRods=analysis.connectors.filter(c=>c.rod&&Math.abs((c.radius||0)-6)<=.6&&(c.depth||0)<=8.5&&c.type==='axle');
      if(shortRods.length)console.info('[Construction] '+entry.name+' : axe de 8 LDU conservé ('+shortRods.length+' connecteur(s)) ; lignes du .dat : '+String(sourceText).split(/\r?\n/).filter(l=>/^1\s/.test(l.trim())).slice(0,14).map(l=>{const t=l.trim().split(/\s+/);return t.slice(2,5).join(',')+' '+t[t.length-1];}).join(' | '));
      if(segments.length)console.info('[Construction] '+entry.name+' : axes après lecture du .dat — '+analysis.connectors.filter(c=>c.rod).map(c=>c.name+' '+(c.type||'?')+(c.face?'/'+c.face:'')+' r'+(+c.radius).toFixed(1)+' prof. '+(+(c.depth||0)).toFixed(1)+(c.stopped?' [butée à l\u2019autre bout]':'')).join(' ; '));
      if(changed||dropped||marked)console.info('[Construction] '+entry.name+' : axe(s) corrigé(s) d\u2019après le .dat — '+changed+' longueur(s) rétablie(s), '+dropped+' bout(s) contre une butée retiré(s), '+marked+' bout(s) marqué(s) « butée à l\u2019autre bout ».');
    }catch(error){console.warn('[Construction] longueur d\u2019axe non lue dans le .dat pour '+entry.name+' :',error&&error.message||error);}
  }

  // Pions lisses dont la fente trompe l'analyse de la forme (bout long non reconnu, intérieur de la fente lu comme des « trous ») :
  // toute la longueur reçoit des pièces. Demi-longueur en LDU, l'axe du pion est l'axe X du .dat.
  const SMOOTH_PINS={'6558':30};
  function fixSmoothPin(analysis,entry){
    const half=SMOOTH_PINS[String(entry&&entry.id)];
    if(!half)return;
    const onAxis=c=>(c.rod||c.hole)&&c.axis&&c.position&&Math.abs(c.axis[0])>.9&&Math.hypot(c.position[1],c.position[2])<2;
    const others=analysis.connectors.filter(c=>!onAxis(c));
    const ends=[-1,1].map(sign=>({name:'pin-x-'+(sign<0?'min':'max'),face:'dat',type:'stud',role:'output',rod:true,hole:false,
      radius:6,diameter:12,depth:2*half,confidence:1,fit:0,position:[sign*half,0,0],axis:[sign,0,0],up:[0,1,0]}));
    analysis.connectors.splice(0,analysis.connectors.length,...others,...ends);
  }
  function bakeModel(raw,analysis,entry,quiet){
    fixSmoothPin(analysis,entry);
    raw.updateMatrixWorld(true);

    const group=new THREE.Group();
    group.name='LDrawPart-'+entry.id;
    group.userData.partId=entry.id;

    // Fusion par matériau : un mesh LDraw par sous-fichier = des centaines d'appels de rendu (rendu + ombres)
    // et de raycasts par pièce. On regroupe tout par matériau (quelques meshes par pièce).
    const buckets=new Map();
    const surfaceTriangles=[];
    let sourceMeshes=0;
    const toBucket=(material,pos,nor)=>{
      const key=material||'none';
      let bucket=buckets.get(key);
      if(!bucket){bucket={material,pos:[],nor:[]};buckets.set(key,bucket);}
      for(let i=0;i<pos.length;i++){bucket.pos.push(pos[i]);bucket.nor.push(nor[i]);}
    };

    raw.traverse(node=>{
      if(!node.isMesh)return;
      sourceMeshes++;

      let geometry=node.geometry.index?node.geometry.toNonIndexed():node.geometry.clone();
      geometry.applyMatrix4(baseMatrix.clone().multiply(node.matrixWorld));

      const pos=geometry.attributes.position.array;
      if(analysis.boxes&&analysis.boxes.length)surfaceTriangles.push(pos);   // surface réelle de la pièce, pour affiner les boîtes de collision
      const nor=geometry.attributes.normal
        ?geometry.attributes.normal.array
        :new Float32Array(pos.length);

      if(Array.isArray(node.material)){
        const groups=geometry.groups.length
          ?geometry.groups
          :[{start:0,count:pos.length/3,materialIndex:0}];
        groups.forEach(gr=>{
          const material=node.material[gr.materialIndex];
          toBucket(material,pos.subarray(gr.start*3,(gr.start+gr.count)*3),nor.subarray(gr.start*3,(gr.start+gr.count)*3));
        });
      }else{
        toBucket(node.material,pos,nor);
      }
      geometry.dispose();
    });

    buckets.forEach(bucket=>{
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(bucket.pos,3));
      geometry.setAttribute('normal',new THREE.Float32BufferAttribute(bucket.nor,3));
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();

      const material=bucket.material
        ?bucket.material.clone()
        :new THREE.MeshStandardMaterial({color:0x888888});

      const mesh=new THREE.Mesh(geometry,material);
      mesh.castShadow=mesh.receiveShadow=true;
      group.add(mesh);
    });

    if(!quiet)console.info('[Construction] '+entry.name+' : '+sourceMeshes+' meshes LDraw → '+group.children.length+' après fusion.');

    const connectors=analysis.connectors.map(c=>({
      ...c,
      position:toGamePoint(c.position).toArray(),
      axis:toGameDirection(c.axis).toArray(),
      up:toGameDirection(c.up).toArray(),
      radius:c.radius*LDRAW_SCALE,
      diameter:c.diameter*LDRAW_SCALE,
      depth:(c.depth||0)*LDRAW_SCALE,
      ...(Number.isFinite(c.seat)?{seat:c.seat*LDRAW_SCALE}:{}),   // enfoncement plafonné (trou de tenon creux) : même unité que depth
      ...(Number.isFinite(c.neck)?{neck:c.neck*LDRAW_SCALE}:{})   // rotule : longueur du col de la boule
    }));

    const coarseBoxes=analysis.boxes.map(b=>{
      const box=new THREE.Box3(
        new THREE.Vector3(...b.min),
        new THREE.Vector3(...b.max)
      ).applyMatrix4(baseMatrix);

      return {min:box.min.toArray(),max:box.max.toArray()};
    });
    const boxes=refineBoxesToSurface(coarseBoxes,surfaceTriangles);

    // Un trou traversant (ou un axe) compte pour UN élément, pas un par extrémité : 2 trous d'axe ne s'affichent plus « 4 trous d'axe ».
    const lineCount=list=>{
      const lines=new Map();
      list.forEach(c=>{
        const a=c.axis.map(v=>Math.round(v)),k=a.map(Math.abs).join(',')+'|'+[0,1,2].filter(i=>!a[i]).map(i=>Math.round(c.position[i]*20)).join(',');
        const e=lines.get(k)||{plus:0,minus:0};if(a[0]+a[1]+a[2]>0)e.plus++;else e.minus++;lines.set(k,e);
      });
      let total=0;lines.forEach(e=>{total+=Math.max(e.plus,e.minus);});return total;
    };
    // Compte les interfaces physiques, pas les deux normales opposées d'un même siège.
    // wheelSeats() conserve les deux sens pour offrir les deux orientations d'accrochage,
    // mais l'infobulle ne doit annoncer qu'un seul pneu / une seule jante.
    const wheelSeatCount=type=>{
      const seats=new Set();
      connectors.filter(c=>c.type===type).forEach(c=>{
        const axis=c.axis.map(v=>Math.abs(Math.round(v*1000))/1000).join(',');
        const position=c.position.map(v=>Math.round(v*10)/10).join(',');
        seats.add(axis+'|'+position+'|'+Math.round(c.radius*10));
      });
      return seats.size;
    };
    const summary={
      studs:connectors.filter(c=>c.type==='stud'&&c.role==='output'&&!c.rod).length,
      sockets:connectors.filter(c=>c.type==='socket'&&c.role==='input'&&!c.hole).length,
      offGridSockets:connectors.filter(c=>c.type==='socket'&&c.role==='input'&&c.offGrid).length,
      // Barres et pinces en pleine pièce : un connecteur par sens (axe +/−), mais une seule barre / pince physique.
      bars:lineCount(connectors.filter(c=>c.type==='bar'&&c.role==='output')),
      clips:new Set(connectors.filter(c=>c.type==='clip'&&c.role==='input').map(c=>c.position.map(v=>Math.round(v*10)).join(','))).size,
      wheelPins:connectors.filter(c=>c.type==='wpin'&&c.role==='output').length,
      wheelHoles:connectors.filter(c=>c.type==='whole'&&c.role==='input').length,
      axles:lineCount(connectors.filter(c=>c.type==='axle')),
      axleHoles:lineCount(connectors.filter(c=>c.type==='axlehole')),
      pinHoles:lineCount(connectors.filter(c=>c.type==='socket'&&c.hole)),
      pins:lineCount(connectors.filter(c=>c.type==='stud'&&c.rod)),
      balls:connectors.filter(c=>c.type==='ball'&&c.role==='output').length,
      ballSockets:connectors.filter(c=>c.type==='bsocket'&&c.role==='input').length,
      hingeFingers:connectors.filter(c=>c.type==='finger'&&c.role==='output').length,
      hingeForks:connectors.filter(c=>c.type==='fork'&&c.role==='input').length,
      tyres:wheelSeatCount('tyre'),
      rims:wheelSeatCount('rim'),
      total:connectors.length
    };

    group.userData.partConnectors=connectors;
    group.userData.partBoxes=boxes;
    if(boxes!==coarseBoxes)group.userData.partSeatBoxes=coarseBoxes;   // boîtes d'origine : seatInfo calcule le plan d'appui dessus (voir refineBoxesToSurface)
    group.userData.partName=entry.name;
    group.userData.partConnectorSummary=summary;

    return group;
  }

  function recolor(group,color,ghostMode){
    group.traverse(node=>{
      if(!node.isMesh)return;

      const apply=material=>{
        if(!material)return material;

        let m=material.clone();

        // Couleur métallique : même matière que les tenons-monnaie, en gardant le marquage « couleur 16 » pour les recolorations suivantes.
        const metallic=typeof Palette!=='undefined'&&Palette.isMetallic(color)&&isColor16(m);
        if(metallic){
          const base=Palette.metalMaterial(color),metal=base.clone();
          metal.onBeforeCompile=base.onBeforeCompile;metal.customProgramCacheKey=base.customProgramCacheKey;   // non copiés par clone()
          metal.name=m.name;metal.userData=Object.assign({},metal.userData,m.userData);metal.side=m.side;
          m=metal;
        }

        const alpha=typeof Palette!=='undefined'?Palette.alpha(color):1;   // couleur transparente de la palette (Trans-Clear, Trans-Red…)

        if(!metallic&&isColor16(m)&&m.color){
          m.color.copy(lin(color));
          if(alpha<1){
            // Plastique transparent : opacité de la teinte, pas d'écriture en profondeur (les pièces derrière restent visibles et le tri ne
            // clignote pas), surface lisse, et pas d'ombre portée pleine (comme les vitres du décor).
            m.transparent=true;
            m.opacity=alpha;
            m.depthWrite=false;
            if('roughness' in m)m.roughness=Math.min(m.roughness,.22);
            node.castShadow=false;
            node.renderOrder=Math.max(node.renderOrder||0,2);
          }
        }

        if(ghostMode){
          node.castShadow=false;
          m.transparent=true;
          m.opacity=Math.min(.52,alpha<1?alpha:1);   // fantôme : jamais plus opaque que la couleur elle-même
          m.depthWrite=false;
        }

        return m;
      };

      node.material=Array.isArray(node.material)
        ?node.material.map(apply)
        :apply(node.material);
    });
  }

  function clonePart(template,color,ghostMode=false){
    const object=template.clone(true);
    recolor(object,color,ghostMode);

    object.userData.partConnectors=template.userData.partConnectors;
    object.userData.partBoxes=template.userData.partBoxes;
    object.userData.partSeatBoxes=template.userData.partSeatBoxes;
    object.userData.partId=template.userData.partId;
    object.userData.partName=template.userData.partName;
    object.userData.partConnectorSummary=template.userData.partConnectorSummary;
    object.userData.partNoConnectors=template.userData.partNoConnectors;
    object.userData.partPlacement=true;

    return object;
  }

  // ldraw-scan.js doit être chargé AVANT part-builder.js (<script src="ldraw-scan.js"></script> dans la page). S'il manque, on le charge ici
  // depuis le dossier de part-builder.js (ou quelques emplacements usuels) pour que le scan exact ne soit jamais silencieusement ignoré.
  const SCAN_BASE=(()=>{try{return (document.currentScript&&document.currentScript.src||'').replace(/[^/]*$/,'');}catch(_){return '';}})();
  let scanLoading=null;
  let seatLoading=null;
  function ensureSeatSolver(){
    if(window.SeatSolver)return Promise.resolve(true);
    if(seatLoading)return seatLoading;
    const candidates=[SCAN_BASE+'seat-solver.js','seat-solver.js','js/seat-solver.js','tools/seat-solver.js'].filter((v,i,a)=>a.indexOf(v)===i);
    seatLoading=(async()=>{
      for(const url of candidates){
        const ok=await new Promise(resolve=>{
          const tag=document.createElement('script');
          tag.src=url+(url.includes('?')?'&':'?')+'v=20261221';
          tag.onload=()=>resolve(!!window.SeatSolver);tag.onerror=()=>{tag.remove();resolve(false);};
          document.head.appendChild(tag);
        });
        if(ok)return true;
      }
      return false;
    })();
    return seatLoading;
  }
  function ensureLDrawScan(){
    if(window.LDrawScan)return Promise.resolve(true);
    if(scanLoading)return scanLoading;
    const candidates=[SCAN_BASE+'ldraw-scan.js','ldraw-scan.js','js/ldraw-scan.js','tools/ldraw-scan.js'].filter((v,i,a)=>a.indexOf(v)===i);
    scanLoading=(async()=>{
      for(const url of candidates){
        const ok=await new Promise(resolve=>{
          const tag=document.createElement('script');
          tag.src=url+(url.includes('?')?'&':'?')+'v=20261216';
          tag.onload=()=>resolve(!!window.LDrawScan);tag.onerror=()=>{tag.remove();resolve(false);};
          document.head.appendChild(tag);
        });
        if(ok){console.info('[Construction] ldraw-scan.js chargé automatiquement depuis '+url+' (ajoute-le aussi en <script> avant part-builder.js).');return true;}
      }
      return false;
    })();
    return scanLoading;
  }

  async function loadPart(id){
    if(templates.has(id))return templates.get(id);
    if(loading.has(id))return loading.get(id);

    const entry=parts.find(p=>p.id===id);
    if(!entry)throw new Error('Pièce absente du catalogue : '+id);

    const promise=(async()=>{
      const raw=await loadDatModel({
        url:entry.url,
        file:entry.file,
        library:entry.library
      });

      const analysis=BrickConnectors.analyze(raw);
      const meshConnectors=analysis.connectors.slice();   // ceux qui ont servi à calculer analysis.boxes (avant scan exact / .dat / catalogue)
      // Sous-fichiers LDraw manquants (assets/ldraw/…) : le maillage est alors presque vide et aucun tenon / creux n'est
      // détecté. Les connecteurs du catalogue masquaient ce problème (ex. 4 « barres » sur le Car Base) : on le signale.
      const sourceText=String(raw.userData&&raw.userData.ldrawSourceText||'');
      // Scan exact par la structure du .dat (ldraw-scan.js) : tenons, axes, trous d'axe, pions, trous de pion — position, sens et
      // profondeur lus dans les matrices LDraw, sans rayons ni tolérances. Fusionné par-dessus la détection par maillage.
      await ensureLDrawScan();
      if(!window.LDrawScan)console.warn('[Construction] '+entry.name+' : ldraw-scan.js n\u2019est pas chargé (window.LDrawScan absent) : connecteurs issus du seul maillage.');
      else if(!sourceText)console.warn('[Construction] '+entry.name+' : texte source .dat vide (ldrawSourceText) : scan exact impossible.');
      if(window.LDrawScan&&sourceText){
        try{
          const exact=await LDrawScan.scan(sourceText,LDrawScan.makeResolver(entry),{holdable:true});   // + barres Ø8 (axes tenables par la pince)
          LDrawScan.merge(analysis,exact);
          if(exact.unknown.length)console.warn('[Construction] '+entry.name+' : sous-fichiers illisibles pour le scan exact : '+exact.unknown.slice(0,6).join(', '));
        }catch(error){console.warn('[Construction] scan exact indisponible pour '+entry.name+' :',error&&error.message||error);}
      }
      // Tenons du .dat = vérité terrain : retire les faux creux (tenons ouverts vus comme des trous) et ajoute les tenons manquants.
      try{
        const fix=reconcileStudSites(analysis,studSitesFromSource(sourceText));
        if(fix.removed.length||fix.added)console.info('[Construction] '+entry.name+' : '+fix.removed.length+' faux creux retiré(s) sur des tenons du .dat'+
          (fix.removed.length?' ('+fix.removed.join(' ; ')+')':'')+' ; '+fix.added+' tenon(s) ajouté(s) depuis le .dat');
      }catch(error){console.warn('[Construction] lecture des tenons du .dat impossible pour '+entry.name+' :',error&&error.message||error);}
      // Les boîtes de collision ont été figées par analyze() avec les seuls tenons vus par le maillage : on les recalcule si le .dat en révèle d'autres.
      try{refreshBoxesWithSourceStuds(raw,analysis,meshConnectors,sourceText,entry);}
      catch(error){console.warn('[Construction] boîtes de collision non recalculées pour '+entry.name+' :',error&&error.message||error);}
      // Pions / axes : le scan exact (ldraw-scan.js) ou la fusion peuvent faire perdre le drapeau `rod` à un pion détecté dans le maillage
      // (journal : « Technic Pin with Friction and Slots » = 6 « studs » + 0 « pins » alors que le maillage seul donne des `rod`) ; sans `rod`, le pion
      // n'est jamais reconnu dans un trou et ni le glissement ni la rotation Technic ne fonctionnent. Un tenon ordinaire mesure 4 LDU (jamais plus de 4,25) :
      // un « tenon » de rayon 6 long d'au moins 8 LDU est un pion. On rétablit le drapeau, et on le restaure aussi depuis le maillage quand la géométrie coïncide.
      try{
        let restored=0;
        analysis.connectors.forEach(c=>{
          if(c.rod||c.type!=='stud'||c.role!=='output'||c.face==='catalog'||Math.abs((c.radius||0)-6)>.3)return;
          const ca=new THREE.Vector3(...c.axis),cp=new THREE.Vector3(...c.position);
          const fromMesh=meshConnectors.some(m=>{
            if(!m.rod||m.type!=='stud'||m.role!=='output')return false;
            if(new THREE.Vector3(...m.axis).dot(ca)<.95)return false;
            const v=new THREE.Vector3(...m.position).sub(cp),along=v.dot(ca);
            return v.addScaledVector(ca,-along).length()<1&&Math.abs(along)<(Math.max(m.depth||0,c.depth||0)+1);
          });
          if(fromMesh||(c.depth||0)>=8){c.rod=true;restored++;}
        });
        if(restored)console.info('[Construction] '+entry.name+' : drapeau « axe / pion » rétabli sur '+restored+' connecteur(s) (perdu pendant le scan du .dat)');
      }catch(error){console.warn('[Construction] drapeau pion non rétabli pour '+entry.name+' :',error&&error.message||error);}
      let incomplete='';
      if(/stu[dg]/i.test(sourceText)&&!analysis.connectors.some(c=>c.type==='stud'||c.type==='socket')){
        const absent=await missingDependencies(entry,sourceText);
        // Seules les sous-pièces réellement absentes bloquent : si tout répond, la pièce est complète et c'est la détection qui n'a
        // rien trouvé (accessoire sans tenon ni creux de grille) : la pièce reste affichable (miniature) au lieu de lever une erreur.
        if(absent.length)throw new Error('modèle LDraw incomplet ('+entry.url+') ; le navigateur ne trouve pas : '+absent.slice(0,8).join(', ')+(absent.length>8?'…':'')+' → lance « node tools/ldraw-tool.mjs mirror » (réparer)');
      }
      // Trous de tenons creux (3062b…) vus dans le maillage par BrickConnectors : LDrawScan.merge() / reconcileStudSites() peuvent les retirer (creux « au même endroit qu'un tenon du .dat »).
      // Ce sont de vraies liaisons (pion de rayon 4 du dessous des briques / plaques) : on les rétablit s'ils ont disparu.
      try{
        const lost=meshConnectors.filter(c=>c.hollow&&!analysis.connectors.some(o=>o.hollow&&o.axis.every((v,i)=>Math.abs(v-c.axis[i])<1e-6)&&o.position.every((v,i)=>Math.abs(v-c.position[i])<1)));
        if(lost.length){analysis.connectors.push(...lost);console.info('[Construction] '+entry.name+' : '+lost.length+' trou(s) de tenon creux rétabli(s) après le scan du .dat');}
        else if(meshConnectors.some(c=>c.hollow))console.info('[Construction] '+entry.name+' : trou de tenon creux conservé (pion de rayon 4 accepté)');
        else if(/stud2|stud3|stud4/i.test(sourceText)||/hollow/i.test(entry.name||''))console.info('[Construction] '+entry.name+' : aucun trou de tenon creux vu dans le maillage (BrickConnectors.analyze n\u2019en a pas produit)');
      }catch(error){console.warn('[Construction] trous de tenons creux : ',error&&error.message||error);}
      applyCatalogConnectors(entry,analysis);
      // seat-solver.js expose solve()/autoSeat() pour les couples de pièces fournis explicitement.
      // Aucun registre applyKnownSeats n'est défini dans cette version : ne pas appeler une API absente.
      fixAxlesFromSource(entry,analysis,sourceText);
      ensureBoxPocket(analysis,sourceText,entry.name);
      addTurntable(analysis,sourceText);

      if(!analysis.connectors.length){
        incomplete='Aucun connecteur détecté sur '+entry.name+' : déclare-les dans assets/tiles/catalog.json (champ « connectors »).';
        console.warn('[Construction] '+incomplete);
      }

      const template=bakeModel(raw,analysis,entry);
      if(incomplete)template.userData.partNoConnectors=incomplete;

      template.userData.partConnectors.forEach(c=>{
        if(!Number.isFinite(c.radius)||c.radius<=0){
          throw new Error('Connecteur invalide dans '+entry.name+'.');
        }
      });

      console.info('[Construction] '+entry.name+' : connecteurs '+JSON.stringify(template.userData.partConnectorSummary)+
        ' ; boîtes de collision : '+template.userData.partBoxes.length);

      templates.set(id,template);

      // Les matériaux LDraw proviennent du cache partagé de loadLDrawMaterials.
      // Ne pas les détruire.
      raw.traverse(node=>{
        if(node.geometry)node.geometry.dispose();
      });

      return template;
    })();

    loading.set(id,promise);

    try{
      return await promise;
    }finally{
      loading.delete(id);
    }
  }

  // Chargement ALLÉGÉ pour les miniatures du menu : seule la forme et les couleurs comptent. loadPart() fait en plus l'analyse des connecteurs
  // (BrickConnectors.analyze), le scan exact des primitives (LDrawScan), le contrôle des sous-fichiers et plusieurs journaux console :
  // c'est le plus gros du temps de chargement d'une pièce. Ce modèle de miniature est gardé à part : il n'a AUCUN connecteur et ne doit
  // jamais servir à poser une pièce (loadPart reste le seul chemin de construction). Si la pièce a déjà été chargée en entier, on la réutilise.
  const previewTemplates=new Map(),previewLoading=new Map();
  async function loadPreviewTemplate(id){
    if(templates.has(id))return templates.get(id);
    if(previewTemplates.has(id))return previewTemplates.get(id);
    if(previewLoading.has(id))return previewLoading.get(id);
    const entry=parts.find(p=>p.id===id);
    if(!entry)throw new Error('Pièce absente du catalogue : '+id);
    const promise=(async()=>{
      const raw=await loadDatModel({url:entry.url,file:entry.file,library:entry.library});
      const template=bakeModel(raw,{connectors:[],boxes:[]},entry,true);
      raw.traverse(node=>{if(node.geometry)node.geometry.dispose();});
      previewTemplates.set(id,template);
      return template;
    })();
    previewLoading.set(id,promise);
    try{return await promise;}finally{previewLoading.delete(id);}
  }

  // Diagnostic : quelles références directes du .dat le navigateur ne peut-il pas lire dans assets/ldraw/ ?
  async function missingDependencies(entry,text){
    const refs=new Set();
    text.split(/\r?\n/).forEach(line=>{
      if(!/^\s*1\s/.test(line))return;
      const f=line.trim().split(/\s+/);
      if(f.length>=15)refs.add(f.slice(14).join(' ').replace(/\\/g,'/').toLowerCase());
    });
    const channels=entry.library==='unofficial'?['unofficial','official']:['official','unofficial'];
    const absent=[];
    for(const ref of refs){
      const primitive=!/^\d{3,}/.test(ref)&&!/^u\d/.test(ref)&&!ref.startsWith('s/');
      const paths=ref.startsWith('s/')?channels.map(c=>c+'/parts/'+ref)
        :channels.flatMap(c=>primitive?[c+'/p/'+ref,c+'/parts/'+ref]:[c+'/parts/'+ref,c+'/p/'+ref]);
      let found=false;
      for(const p of paths){
        try{const r=await fetch('assets/ldraw/'+p,{method:'HEAD',cache:'no-store'});if(r.ok){found=true;break;}}catch(_){}
      }
      if(!found)absent.push(ref);
    }
    return absent;
  }

  // ---------- Studs lus dans la structure du .dat (vérité terrain) ----------
  // Un stud « ouvert » (stud2.dat, groupes stug2-AxB.dat : creux au sommet du tenon, ex. les 2 tenons latéraux du voile de la 99781) a, vu
  // dans le maillage, un trou au sommet : la détection par maillage peut le prendre pour un CREUX d'emboîtement. La pièce se posait alors
  // sur la face de ce voile, c.-à-d. sur la tranche. Or le .dat dit sans ambiguïté que c'est un tenon (sortie), pas un creux.
  // On lit donc les références de primitives de tenons du fichier principal (position et sens exacts, matrices LDraw) ; ces tenons
  // sont ajoutés s'ils manquent et tout creux détecté AU MÊME ENDROIT, sur la même droite, est retiré (faux creux).
  // Convention des groupes : stug-AxB / stug2-AxB = A tenons selon z, B tenons selon x, pas de 20 LDU (stug-1x2 : x = ±10 ; stug2-2x1 : z = ±10).
  // Tenon ÉCHANCRÉ (60594 et autres fenêtres « sans volets » : 2 tenons ordinaires + 2 tenons dont un quart est retiré pour loger la vitre) : le .dat ne les
  // décrit pas par stud.dat mais par un cylindre aux trois quarts (3-4cyli.dat, rayon 6, hauteur 4) fermé par son disque (3-4disc.dat). Le maillage les voit
  // comme un cercle incomplet : le quart manquant ressemble à un creux, et ni la détection ni le scan exact n'y reconnaissent un tenon (la pièce n'en avait alors que 2 sur 4).
  // Ils s'emboîtent pourtant comme un tenon normal : on les lit ici. Le disque du dessus est exigé pour ne pas prendre un cylindre quelconque de rayon 6 pour un tenon.
  function notchedStudSite(n,file,refs){
    const m=/^3-4cyli\.dat$/.exec(file);
    if(!m)return null;
    const [x,y,z,a,b,c,d,e,f,g,h,i]=n,col2=[b,e,h],height=Math.hypot(...col2);
    if(Math.abs(Math.hypot(a,d,g)-6)>.05||Math.abs(Math.hypot(c,f,i)-6)>.05||Math.abs(height-4)>.05)return null;
    const axis=col2.map(v=>v/height),tip=[x+col2[0],y+col2[1],z+col2[2]];
    const capped=refs.some(r=>r.file==='3-4disc.dat'&&Math.hypot(r.n[0]-tip[0],r.n[1]-tip[1],r.n[2]-tip[2])<.6&&Math.abs(Math.hypot(r.n[3],r.n[6],r.n[9])-6)<.05);
    return capped?{position:[x,y,z],axis,open:false}:null;
  }
  function studSitesFromSource(text){
    const sites=[],refs=[];
    String(text||'').split(/\r?\n/).forEach(line=>{
      const t=line.trim().split(/\s+/);
      if(t[0]!=='1'||t.length<15)return;
      const n=t.slice(2,14).map(Number);
      if(n.some(v=>!Number.isFinite(v)))return;
      refs.push({n,file:t.slice(14).join(' ').replace(/\\/g,'/').split('/').pop().toLowerCase()});
    });
    refs.forEach(({n,file})=>{
      const notched=notchedStudSite(n,file,refs);
      if(notched){sites.push(notched);return;}
      let locals=null;
      let m=/^stug2?-(\d+)x(\d+)\.dat$/.exec(file);
      if(m){
        const A=+m[1],B=+m[2];locals=[];
        if(A<1||B<1||A*B>64)return;
        for(let j=0;j<A;j++)for(let i=0;i<B;i++)locals.push([(i-(B-1)/2)*20,0,(j-(A-1)/2)*20]);
      }else if(/^stud(2a?)?\.dat$/.test(file))locals=[[0,0,0]];
      if(!locals)return;
      const [x,y,z,a,b,c,d,e,f,g,h,i]=n;
      const axis=[-b,-e,-h];                       // « haut » local (0,−1,0) vu dans le repère de la pièce
      const len=Math.hypot(...axis);
      if(len<1e-6)return;
      const ax=axis.map(v=>v/len);
      // Tenon étiré en hauteur (ex. 4871 : stud2a ×2 posé au fond d'un creux) : la base utile est à 4 LDU sous le SOMMET, pas à l'origine.
      const buried=4*Math.max(0,len-1);
      locals.forEach(p=>sites.push({
        position:[a*p[0]+b*p[1]+c*p[2]+x,d*p[0]+e*p[1]+f*p[2]+y,g*p[0]+h*p[1]+i*p[2]+z].map((v,k)=>v+ax[k]*buried),
        axis:ax,open:/stug2|stud2/.test(file)
      }));
    });
    return sites;
  }
  // Dernier filet : creux carré 12×12 sous un tenon (box5 inversé dans le .dat, ex. 4081b). Il est posé APRÈS maillage, scan et
  // catalogue, pour ne dépendre d'aucun des trois. Sans lui la pièce repose sur sa partie la plus basse et flotte.
  function ensureBoxPocket(analysis,text,name){
    let invert=false;
    String(text||'').split(/\r?\n/).forEach(line=>{
      const t=line.trim().split(/\s+/);
      if(t[0]==='0'){if(t[1]==='BFC'&&t.includes('INVERTNEXT'))invert=true;return;}
      if(t[0]!=='1')return;
      const inverted=invert;invert=false;
      if(!inverted||t.slice(14).join(' ').toLowerCase()!=='box5.dat')return;
      const [x,y,z,a,b,c,d,e,f,g,h,i]=t.slice(2,14).map(Number);
      // uniquement un creux droit : 12×12, ouvert vers le bas, au moins 3,5 LDU de haut
      if(Math.abs(Math.hypot(a,d,g)-6)>.05||Math.abs(Math.hypot(c,f,i)-6)>.05||e>-3.5||b||h)return;
      const isSocket=k=>k.type==='socket'&&k.role==='input'&&!k.hole&&k.axis[1]>.9&&Math.hypot(k.position[0]-x,k.position[2]-z)<6;
      const good=analysis.connectors.some(k=>isSocket(k)&&Math.abs(k.position[1]-y)<.5);
      if(!good){
        analysis.connectors=analysis.connectors.filter(k=>!isSocket(k));   // creux mal placés au même endroit
        analysis.connectors.push({name:'dat-box-pocket',face:'dat',type:'socket',role:'input',position:[x,y,z],axis:[0,1,0],up:[0,0,1],
          radius:6,diameter:12,depth:Math.min(4,-e),confidence:2,hole:false,rod:false,fit:0});
      }
      console.info('[Hauteur v3] '+name+' : creux sous la pièce '+(good?'déjà présent':'ABSENT, ajouté')+' (y = '+y+' LDU)');
    });
  }
  // Plateaux tournants : un pivot central, traité comme un axe dans un trou (rotation à la pose et une fois posé).
  //  · 2x2 : 3680 (base) + 3679 (dessus)   · 4x4 : 3403 (base) + 3404 (dessus)
  // Les rayons (17,5 et 30) n'existent sur aucun pion / trou Technic et diffèrent entre eux : chaque taille ne s'accouple qu'avec la sienne.
  //  · 87081 (brique ronde 4x4 à pion central) : se pose aussi sur la base 3403, son dessous (y = 24) sur le plateau (y = 16) ;
  //    son pion entre dans le moyeu. `y` = hauteur du pivot dans le repère de la pièce, ici 8 LDU plus bas que sur le 3404.
  // 3403 et 3404 ont la même origine une fois assemblées, et le recouvrement de 4 LDU interdit tout glissement.
  const TURNTABLES={3680:{top:false,radius:17.5},3679:{top:true,radius:17.5},3403:{top:false,radius:30},3404:{top:true,radius:30},87081:{top:true,radius:30,y:16}};
  function addTurntable(analysis,text){
    const m=/^0\s+Name:\s*(3679|3680|3403|3404|87081)(p\w+)?\.dat/im.exec(String(text||''));
    if(!m)return;
    const {top,radius,y=top?8:4}=TURNTABLES[m[1]];
    analysis.connectors.push({name:'turntable',face:'dat',turntable:true,type:top?'stud':'socket',role:top?'output':'input',rod:top,hole:!top,
      position:[0,y,0],axis:[0,top?1:-1,0],up:[0,0,1],radius,diameter:radius*2,depth:4,confidence:2,fit:0});
  }
  function perpendicularTo(axis){
    const v=new THREE.Vector3(...axis),u=Math.abs(v.y)<.9?new THREE.Vector3(0,1,0):new THREE.Vector3(1,0,0);
    u.addScaledVector(v,-u.dot(v)).normalize();
    return u.toArray();
  }
  // Hauteur d'un tenon LDraw (stud.dat / stud2.dat) en LDU : de la base (origine de la matrice) au sommet.
  const STUD_HEIGHT=4;
  // Un tenon du .dat est-il déjà un tenon ordinaire du maillage, au même endroit ? (même convention que bodyBoxes() : position au sommet)
  function studSiteCovered(site,connectors){
    const axis=new THREE.Vector3(...site.axis),tip=new THREE.Vector3(...site.position).addScaledVector(axis,STUD_HEIGHT);
    return connectors.some(c=>{
      if(c.type!=='stud'||c.role!=='output'||c.rod||Math.abs((c.radius||0)-6)>.3||(c.depth||0)<STUD_HEIGHT-.1)return false;
      if(new THREE.Vector3(...c.axis).dot(axis)<.95)return false;
      const offset=new THREE.Vector3(...c.position).sub(tip),along=offset.dot(axis);
      return Math.abs(along)<1&&offset.addScaledVector(axis,-along).length()<1;
    });
  }
  // Boîtes de collision : BrickConnectors.analyze() les calcule UNE fois, en retirant les tenons qu'il a reconnus dans le maillage. Or le maillage
  // se trompe sur les tenons ouverts (stud2.dat : creux au sommet vu comme un creux ou comme un « pion » de rayon 4), que la lecture du .dat
  // corrige ensuite, mais APRÈS : les boîtes gardaient ces tenons comme du corps plein et la pièce « s'étalait » de 4 LDU (0,2 tenon) de ce côté,
  // d'où des poses refusées contre ses voisines. Le .dat étant la vérité terrain, on recalcule les boîtes avec ses tenons en plus de ceux du
  // maillage (union : une boîte ne peut que rétrécir vers le vrai corps, jamais regagner un tenon déjà retiré). Rien à faire si le maillage les
  // avait tous vus : cas courant, aucun surcoût.
  function refreshBoxesWithSourceStuds(raw,analysis,meshConnectors,sourceText,entry){
    const missing=studSitesFromSource(sourceText).filter(site=>!studSiteCovered(site,meshConnectors));
    // Boules de rotule (lues dans le .dat par ldraw-scan.js) : la boule et son col n'ont pas de volume de collision (voir bodyBoxes) ; le maillage ne les connaît pas.
    const balls=(analysis.connectors||[]).filter(c=>c.type==='ball'&&c.role==='output');
    if(!missing.length&&!balls.length)return;
    const extra=missing.map((site,k)=>({
      name:'dat-stud-body-'+k,face:'dat',type:'stud',role:'output',radius:6,diameter:12,depth:STUD_HEIGHT,confidence:1,
      position:site.position.map((v,i)=>v+site.axis[i]*STUD_HEIGHT),axis:site.axis
    }));
    const boxes=BrickConnectors.rebuildBoxes(raw,meshConnectors.concat(extra,balls));
    if(!boxes.length)return;   // analyse vide : on garde les boîtes d'origine
    console.info('[Construction] '+entry.name+' : '+extra.length+' tenon(s) du .dat'+(balls.length?' + '+balls.length+' boule(s) de rotule':'')+' absent(s) du maillage retiré(s) des boîtes de collision ('+
      analysis.boxes.length+' → '+boxes.length+' boîtes)');
    analysis.boxes=boxes;
  }
  // Retire les creux détectés sur un tenon du .dat et ajoute les tenons manquants. Renvoie {removed, added} pour le journal.
  function reconcileStudSites(analysis,sites){
    const out={removed:[],added:0};
    if(!sites.length)return out;
    const A=sites.map(s=>new THREE.Vector3(...s.axis)),P=sites.map(s=>new THREE.Vector3(...s.position));
    analysis.connectors=analysis.connectors.filter(c=>{
      if(!(c.type==='socket'||c.role==='input'))return true;
      if(c.hollow&&c.fromSource)return true;   // alésage Ø8 d'un tenon ouvert lu dans le .dat par ldraw-scan.js : vraie liaison (petites pièces), pas un faux creux
      const cp=new THREE.Vector3(...c.position),ca=new THREE.Vector3(...c.axis);
      for(let k=0;k<sites.length;k++){
        if(Math.abs(ca.dot(A[k]))<.9)continue;
        const v=cp.clone().sub(P[k]),along=v.dot(A[k]),lateral=v.addScaledVector(A[k],-along).length();
        // le creux d'un tenon ouvert est dans le tenon (0…4 LDU le long de son axe), sur sa droite ; ceux de la plaque (≈ 8 LDU en arrière) restent
        if(lateral<4&&along>-1.5&&along<5.5){out.removed.push((c.name||c.type)+' @ '+c.position.map(v=>Math.round(v*10)/10).join(','));return false;}
      }
      return true;
    });
    // Tenon OUVERT du .dat (stud2 / stud2a) : le maillage voit son trou comme un axe plein (« pion », rod) : écho à retirer, sinon le tenon
    // n'est jamais reconnu comme tenon ordinaire (studs:0, pins:2).
    const openSites=sites.filter(s=>s.open);
    if(openSites.length){
      analysis.connectors=analysis.connectors.filter(c=>{
        if(!(c.type==='stud'&&c.rod&&c.role==='output'&&c.face!=='catalog'))return true;
        const ca=new THREE.Vector3(...c.axis),cp=new THREE.Vector3(...c.position);
        for(const s of openSites){
          const sa=new THREE.Vector3(...s.axis);
          if(ca.dot(sa)<.95)continue;
          const v=cp.clone().sub(new THREE.Vector3(...s.position)),along=v.dot(sa);
          if(v.addScaledVector(sa,-along).length()<2&&along>-6&&along<14){out.removed.push('pion '+c.position.map(x=>Math.round(x*10)/10).join(',')+' (tenon ouvert)');return false;}
        }
        return true;
      });
    }
    // Un tenon déjà présent (maillage, LDrawScan ou catalogue) ne doit JAMAIS être ajouté une seconde fois. Le test précédent exigeait
    // !c.rod et une position identique à 0,5 LDU près : or le scan exact marque ses tenons rod:true (journal : « pins » = « studs »,
    // ex. 28 / 28 sur la plaque 2x14), donc aucun n'était reconnu et chaque tenon existait en double. On compare maintenant la
    // géométrie seule : même sens, même droite (écart latéral < 2 LDU), position le long de l'axe à ±6 LDU (base ou sommet du tenon),
    // quel que soit le drapeau rod / la profondeur / la confiance.
    const present=s=>{
      const sa=new THREE.Vector3(...s.axis),sp=new THREE.Vector3(...s.position);
      return analysis.connectors.some(c=>{
        if(c.type!=='stud'||c.role!=='output'||(c.rod&&s.open))return false;
        const ca=new THREE.Vector3(...c.axis);
        if(ca.dot(sa)<.95)return false;
        const v=new THREE.Vector3(...c.position).sub(sp),along=v.dot(sa);
        return v.addScaledVector(sa,-along).length()<2&&Math.abs(along)<6;
      });
    };
    sites.forEach((s,k)=>{
      if(present(s))return;
      // Position = SOMMET du tenon (convention de detect() / interiorStuds() / bodyBoxes() / connect()), pas la base : s.position est l'origine de
      // la matrice LDraw, donc la base. Avec la base, connect() enfonçait la pièce de `depth` en trop (tenon 4 LDU plus bas que le creux)
      // et recordsLinked() / jointAllows() jugeaient l'emboîtement trop profond.
      analysis.connectors.push({
        name:'dat-stud-'+k,face:'dat',type:'stud',role:'output',position:s.position.map((v,i)=>v+s.axis[i]*STUD_HEIGHT),axis:s.axis,up:perpendicularTo(s.axis),
        radius:6,diameter:12,depth:4,confidence:1,hole:false,rod:false,fit:0
      });
      out.added++;
    });
    return out;
  }

  // Connecteurs déclarés dans catalog.json (voir README) : complètent ou remplacent la détection automatique.
  // Connecteurs déclarés : ceux de l'entrée du catalogue + ceux de la fiche de la pièce (part-traits.js, trait « connectors »).
  function declaredConnectors(entry){
    const own=Array.isArray(entry.connectors)?entry.connectors:[];
    let sheet=null;
    try{sheet=window.PartTraits?PartTraits.get(entry.id).connectors:null;}catch(_){}
    return Array.isArray(sheet)&&sheet.length?own.concat(sheet):own;
  }
  function applyCatalogConnectors(entry,analysis){
    const declared=declaredConnectors(entry);
    if(!declared.length)return;
    const b=analysis.bounds||{min:[0,0,0],max:[0,0,0]};
    const pick=(v,i)=>typeof v==='number'?v:v==='min'?b.min[i]:v==='max'?b.max[i]:(b.min[i]+b.max[i])/2;
    const defaults={
      stud:{role:'output',radius:6,axis:[0,-1,0]},
      socket:{role:'input',radius:6,axis:[0,1,0]},
      bar:{role:'output',radius:4,axis:[0,-1,0]},
      clip:{role:'input',radius:4,axis:[0,1,0]},
      wpin:{role:'output',radius:4,axis:[1,0,0]},     // pion de roue (châssis) : à déclarer avec position + axis dans catalog.json
      whole:{role:'input',radius:4,axis:[0,0,1]},    // trou à encoche de jante
      tyre:{role:'input',radius:10,axis:[0,0,1]},    // alésage d'un pneu (déclaration manuelle : position au centre de la pièce)
      rim:{role:'output',radius:10,axis:[0,0,1]}     // flasque d'une jante
    };
    const added=declared.filter(c=>c&&defaults[c.type]&&Array.isArray(c.position)&&c.position.length===3).map((c,i)=>{
      const d=defaults[c.type],rawAxis=c.axis||d.axis;
      const axis=new THREE.Vector3(...rawAxis);
      if(!Number.isFinite(axis.lengthSq())||axis.lengthSq()<1e-10)return null;
      axis.normalize();
      // Construit un repère orthonormé même pour un connecteur incliné (pas seulement X/Y/Z).
      let up=new THREE.Vector3(...(c.up||[0,1,0]));
      up.addScaledVector(axis,-up.dot(axis));
      if(up.lengthSq()<1e-8){
        up.set(1,0,0).addScaledVector(axis,-axis.x);
        if(up.lengthSq()<1e-8)up.set(0,0,1).addScaledVector(axis,-axis.z);
      }
      up.normalize();
      const radius=Number.isFinite(c.radius)&&c.radius>0?c.radius:d.radius;
      return {
        name:'catalog-'+c.type+'-'+i,face:'catalog',type:c.type,role:c.role||d.role,
        position:c.position.map(pick),axis:axis.toArray(),up:up.toArray(),
        radius,diameter:radius*2,depth:Number.isFinite(c.depth)?Math.max(0,c.depth):4,
        confidence:Number.isFinite(c.confidence)?c.confidence:1,hole:!!c.hole,
        // `rod` non précisé dans catalog.json : un « tenon » de rayon 6 long d'au moins 8 LDU est un pion / un axe (un tenon ordinaire fait 4 LDU).
        // Sans ce drapeau, un pion déclaré au catalogue (ex. 2780) n'est jamais reconnu dans un trou : ni glissement ni rotation Technic.
        // (un `rod:false` explicite, écrit par l'export JSON de l'inspecteur, ne compte pas pour un tenon aussi long : ce serait physiquement un pion.)
        rod:c.rod===true||(c.type==='stud'&&(c.role||d.role)==='output'&&Math.abs(radius-6)<=.3&&(Number.isFinite(c.depth)?c.depth:4)>=8),
        fit:Number.isFinite(c.fit)?c.fit:0
      };
    }).filter(Boolean);
    // Les déclarations du catalogue sont des références/compléments localisés, pas un
    // remplacement global d'une famille entière. On ne remplace qu'un connecteur détecté
    // sur la même droite et au même endroit ; les autres connecteurs de la pièce restent.
    // C'est essentiel pour les pièces qui combinent plusieurs tubes, trous et tenons.
    const sameLine=(a,c)=>{
      if(a.type!==c.type||a.role!==c.role)return false;
      const dot=a.axis.reduce((sum,v,i)=>sum+v*c.axis[i],0);
      if(Math.abs(Math.abs(dot)-1)>1e-3)return false;
      const delta=a.position.map((v,i)=>v-c.position[i]);
      const along=delta.reduce((sum,v,i)=>sum+v*a.axis[i],0);
      const lateral=Math.hypot(...delta.map((v,i)=>v-along*a.axis[i]));
      return lateral<1&&Math.abs(along)<1.5;
    };
    const rodsDeclared=added.filter(a=>a.rod).length;
    if(rodsDeclared)console.info('[Construction] '+entry.name+' : '+rodsDeclared+' connecteur(s) déclaré(s) au catalogue reconnu(s) comme axe / pion');
    else if(declared.some(c=>c&&c.type==='stud'))console.info('[Construction] '+entry.name+' : connecteurs « stud » déclarés au catalogue, aucun reconnu comme axe / pion (profondeurs : '+declared.filter(c=>c&&c.type==='stud').map(c=>c.depth).join(', ')+')');
    added.forEach(a=>{
      const index=analysis.connectors.findIndex(c=>sameLine(a,c));
      if(index>=0){
        // La déclaration manuelle est prioritaire pour ce connecteur précis.
        analysis.connectors[index]=a;
      }else analysis.connectors.push(a);
    });
  }

  function worldConnector(object,connector){
    object.updateWorldMatrix(true,true);   // ancêtres compris : une pièce d'un assemblage en chute / d'un véhicule dépend de la matrice de son parent
    const position=new THREE.Vector3(...connector.position).applyMatrix4(object.matrixWorld);
    const axis=new THREE.Vector3(...connector.axis).transformDirection(object.matrixWorld).normalize();
    return {connector,position,axis,hinge:connector.hingeAxis?new THREE.Vector3(...connector.hingeAxis).transformDirection(object.matrixWorld).normalize():null};
  }

  // Hauteur du relief sous un rectangle. Les cases d'eau comptent pour 0 (l'ancien terrMax() renvoyait Infinity
  // dès qu'une case d'eau était touchée, ce qui désactivait toute collision avec la terre ferme voisine).
  function terrainTop(x0,z0,x1,z1){
    const i0=Math.floor(x0+HALF+.001),j0=Math.floor(z0+HALF+.001);
    const i1=Math.max(i0+1,Math.ceil(x1+HALF-.001)),j1=Math.max(j0+1,Math.ceil(z1+HALF-.001));
    let top=0;
    for(let ix=i0;ix<i1;ix++)for(let iz=j0;iz<j1;iz++){
      const level=cellL(ix,iz);
      if(level>=1)top=Math.max(top,level*P);
    }
    return top;
  }
  // Sol « statique » : relief + briques générées du monde (pas les pièces construites). Utilisé par vehicle.js.
  function staticGroundHeight(x,maxY,z){
    let floor=terrainTop(x,z,x,z);
    if(typeof bricksNear==='function'){
      for(const b of bricksNear(x,z,x,z)){
        const top=b.y+b.h;
        if(top<=maxY+.001&&x>=b.x-b.w/2&&x<=b.x+b.w/2&&z>=b.z-b.d/2&&z<=b.z+b.d/2)floor=Math.max(floor,top);
      }
    }
    return floor;
  }
  if(typeof window.getStaticGroundHeight!=='function')window.getStaticGroundHeight=staticGroundHeight;

  // Les boîtes locales d'une pièce sont identiques pour tous ses clones (même tableau partBoxes) : on les construit une fois.
  const localBoxCache=new WeakMap();
  function localBoxesOf(object){
    const raw=object.userData.partBoxes;
    if(!raw)return [];
    let list=localBoxCache.get(raw);
    if(!list){
      list=raw.map(b=>new THREE.Box3(new THREE.Vector3(...b.min),new THREE.Vector3(...b.max)));
      localBoxCache.set(raw,list);
    }
    return list;
  }
  function worldBoxesFrom(localList,matrix){
    return localList.map(localBox=>{
      const worldBox=localBox.clone().applyMatrix4(matrix);
      // L'AABB ne sert qu'au broad-phase. On conserve aussi la boîte orientée d'origine
      // pour que les tests précis ne remplissent pas artificiellement les vides d'une pièce tournée.
      worldBox._oriented={localBox,matrix};
      return worldBox;
    });
  }
  function worldBoxes(object){
    object.updateWorldMatrix(true,true);   // idem : sans cela, la matrice du parent (assemblage physique) pouvait avoir une image de retard
    return worldBoxesFrom(localBoxesOf(object),object.matrixWorld.clone());
  }
  // Boîtes d'origine (non évidées) d'une pièce dont les boîtes de collision ont été affinées : référence du calage en hauteur seatInfo,
  // pour que l'évidement des creux (dessous d'une brique, arc…) ne change jamais la hauteur de pose ni le classement « partie basse déportée ».
  const localSeatCache=new WeakMap();
  function seatBoxesOf(object,boxes){
    const raw=object.userData.partSeatBoxes;
    if(!raw||!boxes.length||!boxes[0]._oriented)return boxes;
    let list=localSeatCache.get(raw);
    if(!list){list=raw.map(b=>new THREE.Box3(new THREE.Vector3(...b.min),new THREE.Vector3(...b.max)));localSeatCache.set(raw,list);}
    return worldBoxesFrom(list,boxes[0]._oriented.matrix);
  }

  // La pièce fantôme recouvre-t-elle (à `tolerance` près) le point visé par le curseur ? Test fait dans le repère local de la pièce,
  // donc exact quel que soit l'angle du modèle.
  function ghostCoversAim(object,aim,tolerance=.3){
    object.updateMatrixWorld(true);
    const local=aim.clone().applyMatrix4(object.matrixWorld.clone().invert());
    return localBoxesOf(object).some(box=>box.distanceToPoint(local)<=tolerance);
  }

  // Une boîte locale transformée par une rotation quelconque a une AABB monde bien plus grande qu'elle : lire `box.max.y` / `box.min.x`
  // donnait un « sol » trop haut (et trop large) sous une pièce inclinée. Ces deux fonctions donnent la vraie géométrie.
  function boxIsAxisAligned(box){
    const o=box._oriented;
    if(!o)return true;
    if(o.axisAligned===undefined){
      const e=o.matrix.elements;let ok=true;
      for(let c=0;c<3;c++)if(Math.max(Math.abs(e[c*4]),Math.abs(e[c*4+1]),Math.abs(e[c*4+2]))<.9995)ok=false;
      o.axisAligned=ok;
      if(!ok)o.inverse=o.matrix.clone().invert();
    }
    return o.axisAligned;
  }
  // Intervalle de hauteurs [lo, hi] occupé par la boîte sur la verticale (x, z), ou null si la verticale la rate. Boîte orientée uniquement.
  function verticalSpan(box,x,z){
    const o=box._oriented,e=o.inverse.elements,lb=o.localBox;
    const a=[e[0]*x+e[8]*z+e[12],e[1]*x+e[9]*z+e[13],e[2]*x+e[10]*z+e[14]];   // point local de la verticale à y = 0
    const b=[e[4],e[5],e[6]];                                                     // variation du point local par unité de hauteur
    const lo=[lb.min.x,lb.min.y,lb.min.z],hi=[lb.max.x,lb.max.y,lb.max.z];
    let y0=-Infinity,y1=Infinity;
    for(let k=0;k<3;k++){
      if(Math.abs(b[k])<1e-9){if(a[k]<lo[k]||a[k]>hi[k])return null;continue;}
      let t0=(lo[k]-a[k])/b[k],t1=(hi[k]-a[k])/b[k];
      if(t0>t1){const t=t0;t0=t1;t1=t;}
      y0=Math.max(y0,t0);y1=Math.min(y1,t1);
      if(y0>y1)return null;
    }
    return {lo:y0,hi:y1};
  }
  // Dessus de `box` sous la verticale (x, z) si ce dessus est ≤ limit : un nombre, -Infinity si rien, et pour une boîte alignée on garde le test AABB.
  function boxTopAt(box,x,z,limit,tol=0){
    if(boxIsAxisAligned(box)){
      if(x>=box.min.x-tol&&x<=box.max.x+tol&&z>=box.min.z-tol&&z<=box.max.z+tol&&box.max.y<=limit)return box.max.y;
      return -Infinity;
    }
    const span=verticalSpan(box,x,z);
    return span&&span.hi<=limit?span.hi:-Infinity;
  }
  // Dessous de `box` sous la verticale (x, z) : un nombre, Infinity si la verticale rate la boîte.
  function boxBottomAt(box,x,z,tol=0){
    if(boxIsAxisAligned(box)){
      if(x>=box.min.x-tol&&x<=box.max.x+tol&&z>=box.min.z-tol&&z<=box.max.z+tol)return box.min.y;
      return Infinity;
    }
    const span=verticalSpan(box,x,z);
    return span?span.lo:Infinity;
  }

  // ---------- Plan d'appui d'une pièce à partie basse déportée ----------
  // Équerres « Down » (ex. 99781), supports en L… : la plaque qui porte les creux d'emboîtement est bien plus HAUT que le bas de la pièce,
  // car un voile descend à CÔTÉ de la colonne des tenons (ex. 99781 : voile à 10–14 LDU de l'axe des tenons, 12 LDU plus bas que le dessous
  // de la plaque). Caler la pièce sur le point le plus bas de sa boîte englobante (ancien comportement des poses libres et de
  // liftAboveTerrain) la fait donc flotter : le voile touche le sol, la plaque reste en l'air, décalée du tenon visé.
  // Le plan d'appui est le dessous des boîtes qui recouvrent un creux de grille (socket) ; une boîte nettement plus basse que ce plan
  // est une « partie basse déportée » : elle ne doit jamais servir de référence de hauteur, elle doit seulement être libre de collision.
  // Pour une brique ordinaire (creux sur toute l'empreinte, rien sous le plan) : hang=false et seat = point le plus bas, donc inchangé.
  const HANG_MIN=.1;   // ≈ 2 LDU : en dessous, c'est une saillie (tenon, nervure), pas une partie basse déportée
  function seatInfo(object,boxes){
    if(!boxes.length)return {seat:0,hang:false,hangBoxes:[]};
    const ref=seatBoxesOf(object,boxes);
    const lowest=boundsOf(ref).min.y,plain={seat:lowest,hang:false,hangBoxes:[]};
    const cols=connectorRecords(object).filter(r=>{
      const c=r.connector;
      return c.type==='socket'&&c.role==='input'&&!c.hole&&Math.abs(r.axis.y)>.9;
    });
    if(!cols.length)return plain;
    // Zone de contact = ouverture des creux. Une saillie voisine plus basse (anneau, pince… jusqu'à 4 LDU) ne porte pas la pièce.
    const openings=cols.filter(r=>r.axis.y<-.9).map(r=>r.position.y);
    const opening=openings.length?Math.min(...openings):NaN,slack=opening-lowest;
    if(slack<=4*LDRAW_SCALE+1e-6){
      if(slack<=.2*LDRAW_SCALE)return plain;
      return {seat:opening,hang:true,slack,hangBoxes:boxes.filter(b=>b.min.y<opening-.2*LDRAW_SCALE)};
    }
    let seat=Infinity;
    for(const p of cols)for(const b of ref){const y=boxBottomAt(b,p.position.x,p.position.z,.01);if(y<seat)seat=y;}
    if(!Number.isFinite(seat)||seat<=lowest+HANG_MIN)return plain;
    // Toute boîte dont le dessous est sous le plan d'appui ne recouvre, par construction, aucune colonne de creux.
    const hangBoxes=boxes.filter(b=>b.min.y<seat-HANG_MIN);
    return hangBoxes.length?{seat,hang:true,hangBoxes}:plain;
  }

  // Intersection exacte entre une boîte locale transformée (OBB) et une AABB monde.
  // SAT sur les 3 axes de chaque boîte et leurs 9 produits vectoriels.
  // Les données de l'OBB (centre, demi-tailles, axes) sont calculées UNE fois par boîte et par marge, puis réutilisées
  // pour chaque obstacle testé ; aucune allocation dans le test lui-même.
  function obbData(oriented,margin){
    const o=oriented._oriented;
    if(o.obb!==undefined&&o.obbMargin===margin)return o.obb;
    const lb=o.localBox,m=o.matrix.elements;
    let x0=lb.min.x,y0=lb.min.y,z0=lb.min.z,x1=lb.max.x,y1=lb.max.y,z1=lb.max.z;
    if(margin){x0+=margin;y0+=margin;z0+=margin;x1-=margin;y1-=margin;z1-=margin;}
    let data=null;
    if(!(x1<x0||y1<y0||z1<z0)){
      const lx=(x0+x1)/2,ly=(y0+y1)/2,lz=(z0+z1)/2;
      const R=new Float64Array(9),abs=new Float64Array(9);
      for(let i=0;i<3;i++){
        let ax=m[i*4],ay=m[i*4+1],az=m[i*4+2];
        const len=Math.hypot(ax,ay,az)||1;ax/=len;ay/=len;az/=len;
        R[i*3]=ax;R[i*3+1]=ay;R[i*3+2]=az;
        abs[i*3]=Math.abs(ax)+1e-8;abs[i*3+1]=Math.abs(ay)+1e-8;abs[i*3+2]=Math.abs(az)+1e-8;
      }
      data={
        cx:m[0]*lx+m[4]*ly+m[8]*lz+m[12],
        cy:m[1]*lx+m[5]*ly+m[9]*lz+m[13],
        cz:m[2]*lx+m[6]*ly+m[10]*lz+m[14],
        B:[(x1-x0)/2,(y1-y0)/2,(z1-z0)/2],R,abs
      };
    }
    o.obb=data;o.obbMargin=margin;
    return data;
  }
  const _A=[0,0,0],_D=[0,0,0];
  function orientedBoxIntersectsAABB(oriented,aabb,margin=0){
    if(!oriented||!oriented._oriented)return shrink(oriented).intersectsBox(aabb);
    const d=obbData(oriented,margin);
    if(!d)return false;
    const B=d.B,R=d.R,abs=d.abs;
    const ah0=(aabb.max.x-aabb.min.x)/2,ah1=(aabb.max.y-aabb.min.y)/2,ah2=(aabb.max.z-aabb.min.z)/2;
    _A[0]=ah0;_A[1]=ah1;_A[2]=ah2;
    _D[0]=(aabb.min.x+aabb.max.x)/2-d.cx;
    _D[1]=(aabb.min.y+aabb.max.y)/2-d.cy;
    _D[2]=(aabb.min.z+aabb.max.z)/2-d.cz;
    for(let i=0;i<3;i++){
      const rb=B[0]*abs[i]+B[1]*abs[3+i]+B[2]*abs[6+i];
      if(Math.abs(_D[i])>_A[i]+rb)return false;
    }
    for(let i=0;i<3;i++){
      const ra=_A[0]*abs[i*3]+_A[1]*abs[i*3+1]+_A[2]*abs[i*3+2];
      const t=Math.abs(_D[0]*R[i*3]+_D[1]*R[i*3+1]+_D[2]*R[i*3+2]);
      if(t>ra+B[i])return false;
    }
    for(let i=0;i<3;i++)for(let j=0;j<3;j++){
      const i1=(i+1)%3,i2=(i+2)%3,j1=(j+1)%3,j2=(j+2)%3;
      const ra=_A[i1]*abs[j*3+i2]+_A[i2]*abs[j*3+i1];
      const rb=B[j1]*abs[j2*3+i]+B[j2]*abs[j1*3+i];
      const t=Math.abs(_D[i2]*R[j*3+i1]-_D[i1]*R[j*3+i2]);
      if(t>ra+rb)return false;
    }
    return true;
  }

  // Intersection exacte de deux boîtes orientées (SAT sur 15 axes), sans aucune allocation.
  // Avant, la pièce candidate était réduite à son AABB monde avant d'être comparée à l'OBB de l'obstacle : dès que le modèle
  // porteur est tourné d'un angle qui n'est pas un multiple de 90° (véhicule laissé de travers…), la nouvelle pièce, qui
  // adopte cette orientation, voyait son AABB déborder de 10 à 20 % sur sa voisine : pose refusée (« pièce posée »)
  // alors que les deux boîtes se touchent à peine. Renvoie null si l'une des boîtes n'a pas d'OBB (l'appelant retombe
  // alors sur l'ancien test).
  const _T=[0,0,0],_C=new Float64Array(9),_AC=new Float64Array(9);
  function orientedBoxesIntersect(a,b,marginA=0,marginB=0){
    if(!a||!b||!a._oriented||!b._oriented)return null;
    const A=obbData(a,marginA),B=obbData(b,marginB);
    if(!A||!B)return false;
    const Ea=A.B,Eb=B.B,Ra=A.R,Rb=B.R,C=_C,AC=_AC,t=_T;
    const dx=B.cx-A.cx,dy=B.cy-A.cy,dz=B.cz-A.cz;
    for(let i=0;i<3;i++){
      t[i]=dx*Ra[i*3]+dy*Ra[i*3+1]+dz*Ra[i*3+2];
      for(let j=0;j<3;j++){
        const c=Ra[i*3]*Rb[j*3]+Ra[i*3+1]*Rb[j*3+1]+Ra[i*3+2]*Rb[j*3+2];
        C[i*3+j]=c;AC[i*3+j]=Math.abs(c)+1e-8;
      }
    }
    for(let i=0;i<3;i++){                                              // axes de A
      if(Math.abs(t[i])>Ea[i]+Eb[0]*AC[i*3]+Eb[1]*AC[i*3+1]+Eb[2]*AC[i*3+2])return false;
    }
    for(let j=0;j<3;j++){                                              // axes de B
      if(Math.abs(t[0]*C[j]+t[1]*C[3+j]+t[2]*C[6+j])>Ea[0]*AC[j]+Ea[1]*AC[3+j]+Ea[2]*AC[6+j]+Eb[j])return false;
    }
    for(let i=0;i<3;i++)for(let j=0;j<3;j++){                          // produits vectoriels
      const i1=(i+1)%3,i2=(i+2)%3,j1=(j+1)%3,j2=(j+2)%3;
      const ra=Ea[i1]*AC[i2*3+j]+Ea[i2]*AC[i1*3+j];
      const rb=Eb[j1]*AC[i*3+j2]+Eb[j2]*AC[i*3+j1];
      if(Math.abs(t[i2]*C[i1*3+j]-t[i1]*C[i2*3+j])>ra+rb)return false;
    }
    return true;
  }
  // Interpénétration de deux OBB mesurée le long d'un axe monde unitaire (0 s'il n'y en a pas).
  function orientedOverlapAlong(a,b,axis,marginA=0,marginB=0){
    const A=obbData(a,marginA),B=obbData(b,marginB);
    if(!A||!B)return 0;
    const ax=axis.x,ay=axis.y,az=axis.z;
    const reach=D=>D.B[0]*Math.abs(D.R[0]*ax+D.R[1]*ay+D.R[2]*az)+D.B[1]*Math.abs(D.R[3]*ax+D.R[4]*ay+D.R[5]*az)+D.B[2]*Math.abs(D.R[6]*ax+D.R[7]*ay+D.R[8]*az);
    return Math.max(0,reach(A)+reach(B)-Math.abs((B.cx-A.cx)*ax+(B.cy-A.cy)*ay+(B.cz-A.cz)*az));
  }

  // Clé numérique d'une cellule de grille. Une éventuelle collision de clés (monde > ±2000) ne fait qu'ajouter des
  // candidats : tous les consommateurs revérifient ensuite la géométrie.
  const cellKey=(x,y,z)=>((x+1024)*2048+(y+1024))*2048+(z+1024);
  const MAX_CELL_SPAN=64;
  function cellRange(box){
    const v=[box.min.x,box.min.y,box.min.z,box.max.x,box.max.y,box.max.z];
    if(!v.every(Number.isFinite))return null;
    const r=[
      Math.floor(v[0]/COLLISION_CELL_SIZE),Math.floor(v[3]/COLLISION_CELL_SIZE),
      Math.floor(v[1]/COLLISION_CELL_SIZE),Math.floor(v[4]/COLLISION_CELL_SIZE),
      Math.floor(v[2]/COLLISION_CELL_SIZE),Math.floor(v[5]/COLLISION_CELL_SIZE)
    ];
    if(r[1]-r[0]>MAX_CELL_SPAN||r[3]-r[2]>MAX_CELL_SPAN||r[5]-r[4]>MAX_CELL_SPAN)return null;
    return r;
  }

  function placedDataFor(object){
    let data=placedCollisionData.get(object);
    if(!data){data=buildPlacedData(object);placedCollisionData.set(object,data);}
    return data;
  }
  // Pièce en mouvement (assemblage qui tombe, véhicule) : son cache de collision est périmé dès qu'elle bouge, on le reconstruit à la demande.
  const dataNow=object=>dynamicObjects.has(object)?buildPlacedData(object):placedDataFor(object);
  function buildPlacedData(object){
    let data;
    {
      const boxes=worldBoxes(object);
      const entries=boxes.map(box=>({box,shrunk:shrink(box),oriented:box._oriented}));
      const cells=new Map();

      const oversized=[];
      entries.forEach(entry=>{
        const r=cellRange(entry.box);
        if(!r){oversized.push(entry);return;}
        for(let x=r[0];x<=r[1];x++){
          for(let y=r[2];y<=r[3];y++){
            for(let z=r[4];z<=r[5];z++){
              const key=cellKey(x,y,z);
              let bucket=cells.get(key);
              if(!bucket){bucket=[];cells.set(key,bucket);}
              bucket.push(entry);
            }
          }
        }
      });

      data={
        boxes,
        entries,
        bounds:boundsOf(boxes),
        cells,
        oversized
      };
    }
    return data;
  }

  // Boîtes candidates du voisinage : tableau + marque d'appel au lieu d'un `new Set()` par appel (cet appel a lieu pour chaque boîte du
  // fantôme et chaque obstacle, à chaque recalcul du fantôme).
  let nearbyStamp=0;
  const _nearby=[];
  function nearbyObstacleBoxes(box,cells,oversized){
    const found=_nearby;found.length=0;
    const stamp=++nearbyStamp;
    if(oversized)for(const entry of oversized){entry.stamp=stamp;found.push(entry);}
    const r=cellRange(box);
    if(!r)return found;
    for(let x=r[0];x<=r[1];x++){
      for(let y=r[2];y<=r[3];y++){
        for(let z=r[4];z<=r[5];z++){
          const bucket=cells.get(cellKey(x,y,z));
          if(bucket)for(const entry of bucket)if(entry.stamp!==stamp){entry.stamp=stamp;found.push(entry);}
        }
      }
    }
    return found;
  }

  function boundsOf(boxes){
    const bounds=new THREE.Box3().makeEmpty();

    for(const box of boxes){
      bounds.union(box);
    }

    return bounds;
  }

  function shrink(box){
    const b=box.clone();
    b.min.addScalar(EPS);
    b.max.subScalar(EPS);
    return b;
  }

  // ---------- Connexions : tables spatiales de connecteurs (évite les boucles O(n²)) ----------
  const CONN_CELL=2;   // ≥ tolérance maximale d'un emboîtement
  const cellCoord=v=>Math.floor(v/CONN_CELL);
  function connectorRecords(object){
    object.updateWorldMatrix(true,true);
    return (object.userData.partConnectors||[]).map(connector=>({
      object,connector,
      position:new THREE.Vector3(...connector.position).applyMatrix4(object.matrixWorld),
      axis:new THREE.Vector3(...connector.axis).transformDirection(object.matrixWorld).normalize(),
      // Charnière à doigts : axe de rotation en repère monde (voir isHingePair / hingeLinked).
      hinge:connector.hingeAxis?new THREE.Vector3(...connector.hingeAxis).transformDirection(object.matrixWorld).normalize():null
    }));
  }
  function recordGrid(records){
    const grid=new Map();
    records.forEach(record=>{
      const key=cellKey(cellCoord(record.position.x),cellCoord(record.position.y),cellCoord(record.position.z));
      let bucket=grid.get(key);
      if(!bucket){bucket=[];grid.set(key,bucket);}
      bucket.push(record);
    });
    return grid;
  }
  // visit() renvoie true pour arrêter la recherche.
  function forNearbyRecords(grid,position,visit){
    const cx=cellCoord(position.x),cy=cellCoord(position.y),cz=cellCoord(position.z);
    for(let x=cx-1;x<=cx+1;x++)for(let y=cy-1;y<=cy+1;y++)for(let z=cz-1;z<=cz+1;z++){
      const bucket=grid.get(cellKey(x,y,z));
      if(bucket)for(const record of bucket)if(visit(record))return true;
    }
    return false;
  }
  // ---------- Technic : emboîtements coulissants (axe / pion dans un trou) ----------
  // Un axe ou un pion (`rod`) dans un trou (`hole`) n'est pas figé à une profondeur : il coulisse le long du trou. On ne compare donc plus
  // les extrémités (comme recordsLinked) mais les tronçons : même droite, recouvrement non nul. La longueur d'emboîtement est `depth`
  // (axe : longueur de tout l'axe ; trou : longueur du trou).
  const SLIDE_PARALLEL=.985,SLIDE_LATERAL=.12,SLIDE_LINK_OVERLAP=.12,SLIDE_KEEP_OVERLAP=.4;
  // Un axe est « en approche » d'un trou quand il est exactement sur sa droite et que son bout n'en est qu'à SLIDE_APPROACH de l'entrée (6 LDU, un peu plus
  // que le débord des boîtes voxelisées). Sans cela, le bout d'un axe arrivant sur la brique suivante la heurtait par sa boîte voxelisée AVANT de chevaucher
  // son trou : l'axe restait bloqué à la première brique traversée, même quand le trou suivant était parfaitement aligné.
  const SLIDE_APPROACH=.3;
  // Clic molette sur une pièce qui n'est pas elle-même articulée / enfilée / sur rotule, mais rigidement liée à une pièce qui l'est : on ne retient que les
  // liaisons situées à moins de MODULAR_PICK_RADIUS (unités du jeu = tenons) du point visé. Sans cette limite, la liaison la plus proche de TOUTE la construction était prise, même très éloignée.
  const MODULAR_PICK_RADIUS=3;
  const isSlidePair=(a,b)=>!!((a.rod&&b.hole)||(a.hole&&b.rod));
  // ---------- Rotules (ball joints : boule Ø16 + coque sphérique) ----------
  // Une boule (`ball`, sortante) dans une coque (`bsocket`, entrante) : seul le CENTRE de la boule est imposé. L'orientation autour de ce centre est libre
  // (basculement dans toutes les directions, jusqu'à BALL_MAX_TILT par rapport à l'axe de l'ouverture, et rotation propre sans limite). Les deux pièces restent liées
  // tant que les centres coïncident, quelle que soit l'orientation (voir recordsLinked) ; leurs volumes de collision, eux, restent actifs (voir connectorEngagement).
  const isBallConn=c=>!!c&&(c.type==='ball'||c.type==='bsocket');
  const isBallPair=(a,b)=>!!a&&!!b&&((a.type==='ball'&&b.type==='bsocket')||(a.type==='bsocket'&&b.type==='ball'));
  // ---------- Charnières à doigts (click-lock hinge : doigt simple `finger` dans une fourche `fork`, 44567b / 44302a…) ----------
  // Seul le CENTRE de l'axe de rotation est imposé, ainsi que le parallélisme des deux axes de charnière : la pièce pivote librement autour de cet axe
  // (geste de pivot, voir pivotEdgesOf / planPivot ; molette = tourner). À la pose, les deux plaques sont alignées bout à bout (charnière « à plat »), la pièce
  // posée pouvant être retournée (R). Les doigts s'imbriquent : leurs volumes de collision se chevauchent autour du centre (voir connectorEngagement).
  const isHingeConn=c=>!!c&&(c.type==='finger'||c.type==='fork');
  const isHingePair=(a,b)=>!!a&&!!b&&((a.type==='finger'&&b.type==='fork')||(a.type==='fork'&&b.type==='finger'));
  const HINGE_LINK=.1;            // écart maxi entre les deux centres d'axe (2 LDU)
  const HINGE_PARALLEL=.985;      // |cos| mini entre les deux axes de charnière
  const HINGE_OVERLAP=.12;        // recouvrement toléré le long de l'axe de liaison (2,4 LDU)
  const HINGE_ZONE=.75;           // rayon (15 LDU) de la sphère autour du centre où les doigts imbriqués peuvent se chevaucher
  const HINGE_AIM_RADIUS=.6;      // le rayon de visée doit passer à moins de ça du centre d'une charnière (12 LDU)
  const HINGE_HALF_LENGTH=.45;    // demi-longueur (9 LDU) du segment d'axe utilisé pour viser / saisir une charnière
  const hingeLinked=(a,b)=>!!a.hinge&&!!b.hinge&&a.position.distanceTo(b.position)<=HINGE_LINK&&Math.abs(a.hinge.dot(b.hinge))>=HINGE_PARALLEL;
  const BALL_LINK=.1;                           // écart maxi entre les deux centres (unités du jeu) pour que la rotule soit considérée engagée (2 LDU)
  const BALL_OVERLAP=.12;                       // recouvrement toléré entre les deux pièces le long de l'axe de la rotule (voxels de collision / coque), 2,4 LDU
  const BALL_ZONE=.55;                          // rayon (unités du jeu, 11 LDU) de la zone sphérique autour du centre de la boule où les boîtes voxélisées des deux pièces de la rotule peuvent se chevaucher
  const ballScale=c=>Math.max(1,(c&&c.radius||0)/(8*LDRAW_SCALE));   // 1 = petite rotule, ≈ 1,6 = grosse
  const BALL_MAX_TILT=170*Math.PI/180;          // simple garde-fou numérique (à 180° le col est exactement opposé à l'ouverture : repère de basculement dégénéré). La vraie limite est la collision des pièces (voir planBall), plus un angle arbitraire.
  const BALL_WHEEL_STEP=Math.PI/18;             // un cran de molette = 10° de basculement
  const BALL_AIM_RADIUS=.6;                     // le rayon de visée doit passer à moins de ça du centre d'une boule / d'une coque (12 LDU)
  const BALL_TEST_STEP=Math.PI/72;              // pas des essais de collision pendant un mouvement (2,5°) : aucun mur n'est traversé
  // Barre / pince (poignée dans une pince) : la pince saisit la barre n'importe où le long de son axe et tourne librement autour d'elle.
  const PIVOT_PARALLEL=.985,PIVOT_LATERAL=.12,GRIP_END_MARGIN=.1,GRIP_CENTER_SNAP=.12;
  // Le trou d'un tenon creux (`hollow`, 3062b…) reçoit une extrémité de barre : celle-ci peut tourner autour de son axe et coulisser dans le trou,
  // comme dans une pince. La prise centrale d'une barre reste exclue par canConnect() (hollow + holdable + mid).
  const isGripPair=(a,b)=>!!((a.type==='bar'&&a.role==='output'&&b.type==='clip'&&b.role==='input')||(b.type==='bar'&&b.role==='output'&&a.type==='clip'&&a.role==='input'));
  // La pince (centre) est-elle sur la droite de la barre, dans son tronçon (la barre est vue par moitiés : un connecteur par sens depuis son milieu) ?
  function gripLinked(bar,clip){
    if(Math.abs(bar.axis.dot(clip.axis))<PIVOT_PARALLEL)return false;
    const diff=_s1.subVectors(clip.position,bar.position),along=diff.dot(bar.axis),depth=bar.connector.depth||0;
    if(along>.15||along<-depth-.15)return false;
    return _s2.copy(diff).addScaledVector(bar.axis,-along).length()<=PIVOT_LATERAL;
  }
  const _s1=new THREE.Vector3(),_s2=new THREE.Vector3();
  // Tronçon de `rod` dans le repère du trou (u = profondeur depuis l'entrée du trou, vers l'intérieur), ou null si ce n'est pas la même droite.
  function slideSpan(rod,hole){
    if(rod.object===hole.object||!BrickConnectors.canConnect(rod.connector,hole.connector))return null;
    const R=rod.connector.depth||0,L=hole.connector.depth||0;
    if(!(R>0&&L>0))return null;
    const k=rod.axis.dot(hole.axis);
    if(Math.abs(k)<SLIDE_PARALLEL)return null;
    _s1.subVectors(rod.position,hole.position);
    const along=_s1.dot(hole.axis);
    if(_s2.copy(_s1).addScaledVector(hole.axis,-along).length()>SLIDE_LATERAL)return null;
    const u0=-along,u1=u0+R*k;
    return {lo:Math.min(u0,u1),hi:Math.max(u0,u1),L,R};
  }
  const slideOverlap=span=>Math.min(span.hi,span.L)-Math.max(span.lo,0);
  function slideEngaged(rod,hole,min=SLIDE_LINK_OVERLAP){
    const span=slideSpan(rod,hole);
    return !!span&&slideOverlap(span)>=Math.min(min,span.L,span.R)-1e-6;
  }
  // Axe sur la droite du trou et à moins de SLIDE_APPROACH de lui (recouvrement compris) : le trou est un passage, pas un obstacle.
  function slideAhead(rod,hole){
    const span=slideSpan(rod,hole);
    return !!span&&Math.max(0,span.lo-span.L,-span.hi)<=SLIDE_APPROACH;
  }

  function recordsLinked(a,b,floor,pad){
    if(a.object===b.object||!BrickConnectors.canConnect(a.connector,b.connector))return false;
    if(isBallPair(a.connector,b.connector))return a.position.distanceTo(b.position)<=BALL_LINK;   // rotule : seuls les centres comptent, l'orientation est libre
    if(isHingePair(a.connector,b.connector))return hingeLinked(a,b);                              // charnière : centres d'axe confondus et axes parallèles, quel que soit l'angle
    if(isSlidePair(a.connector,b.connector))return false;      // axe dans un trou : liaison coulissante (voir slideEngaged)
    if(isGripPair(a.connector,b.connector))return a.connector.type==='bar'?gripLinked(a,b):gripLinked(b,a);   // barre / pince : liaison libre le long de la barre
    if(a.axis.dot(b.axis)>LINK_ALIGN)return false;
    // connect() enfonce les deux connecteurs d'une profondeur commune : on tolère précisément cette profondeur.
    const insertion=Math.min(a.connector.depth||0,b.connector.depth||0);
    return a.position.distanceTo(b.position)<=Math.max(floor,insertion*1.35+pad);
  }
  function placedRecords(object,known){
    const data=known||placedDataFor(object);
    if(!data.records){data.records=connectorRecords(object);data.grid=recordGrid(data.records);data.recordMatrix=object.matrixWorld.elements.slice();}
    return data;
  }
  // Couple tenon / creux ordinaire (pas un axe, une pince, une barre, une roue…) : son recouvrement doit rester minime.
  const isPlainJoint=(a,b)=>!a.rod&&!a.hole&&!b.rod&&!b.hole&&((a.type==='stud'&&b.type==='socket')||(a.type==='socket'&&b.type==='stud'));
  // Emboîtements entre la pièce candidate et une pièce posée : null si aucun ; sinon {loose, joints}.
  //  · joints : les couples tenon / creux, avec l'axe de la liaison et sa profondeur ;
  //  · loose  : au moins une liaison d'un autre type (barre / pince / pion…) : la collision est alors laissée à ce type de liaison.
  // Avant, UN SEUL connecteur aligné suffisait à ignorer TOUTE collision avec la pièce voisine : le fantôme pouvait traverser son corps
  // (flasque d'une équerre, aile, plaque entière) tant qu'un tenon tombait juste, et la pose était acceptée.
  function connectorEngagement(obstacleObject,childRecords,known){
    const data=placedRecords(obstacleObject,known);
    // Un connecteur à plus de CONN_CELL de la pièce ne peut pas s'y emboîter : inutile de fouiller la grille.
    if(!data.linkBounds)data.linkBounds=data.bounds.clone().expandByScalar(CONN_CELL+.5);
    const zone=data.linkBounds;let found=null;
    for(const child of childRecords){
      if(!zone.containsPoint(child.position))continue;
      forNearbyRecords(data.grid,child.position,other=>{
        if(!recordsLinked(other,child,LINK_FLOOR,LINK_PAD))return false;
        if(!found)found={loose:false,joints:[]};
        // Rotule : PAS de liaison « libre » (les deux pièces doivent rester l'une hors de l'autre quand on bascule), seulement un petit recouvrement toléré autour du centre.
        if(isBallPair(other.connector,child.connector)){found.joints.push({axis:other.axis,depth:BALL_OVERLAP*ballScale(child.connector),center:other.position.clone(),radius:BALL_ZONE*ballScale(child.connector)});return false;}
        // Charnière : pas de liaison « libre » non plus (les plaques doivent rester l'une hors de l'autre quand elles pivotent) ; seul l'imbriquement des doigts est toléré autour du centre.
        if(isHingePair(other.connector,child.connector)){found.joints.push({axis:other.axis,depth:HINGE_OVERLAP,center:other.position.clone(),radius:HINGE_ZONE});return false;}
        if(isPlainJoint(other.connector,child.connector))found.joints.push({axis:other.axis,depth:Math.min(other.connector.depth||0,child.connector.depth||0)});
        else found.loose=true;
        return false;
      });
    }
    return found;
  }
  const _jSize=new THREE.Vector3(),_zInter=new THREE.Box3();
  // Le recouvrement des deux boîtes (AABB réduites) tient-il tout entier dans la sphère {center, radius} de la rotule ?
  function insideBallZone(a,b,zone){
    _zInter.copy(a).intersect(b);
    if(_zInter.isEmpty())return true;
    const c=zone.center,dx=Math.max(Math.abs(_zInter.min.x-c.x),Math.abs(_zInter.max.x-c.x)),dy=Math.max(Math.abs(_zInter.min.y-c.y),Math.abs(_zInter.max.y-c.y)),dz=Math.max(Math.abs(_zInter.min.z-c.z),Math.abs(_zInter.max.z-c.z));
    return Math.hypot(dx,dy,dz)<=zone.radius;
  }
  // Ce recouvrement est-il celui d'un tenon dans son creux (court, le long de l'axe de la liaison) ?
  function jointAllows(box,entryBox,exact,shrunkBox,entryShrunk,joints){
    for(const j of joints){
      let penetration;
      if(exact===null){shrunkBox.clone().intersect(entryShrunk).getSize(_jSize);penetration=Math.abs(j.axis.x)*_jSize.x+Math.abs(j.axis.y)*_jSize.y+Math.abs(j.axis.z)*_jSize.z;}
      else penetration=orientedOverlapAlong(box,entryBox,j.axis,EPS,.015);
      if(penetration<=j.depth+JOINT_SLACK)return true;
      if(j.center&&insideBallZone(shrunkBox,entryShrunk,j))return true;
    }
    return false;
  }

  // Le sous-ensemble axe / trou d'une pièce posée est mis en cache avec ses autres données de collision.
  function slideEngagedWith(obstacleObject,childRecords,known){
    const data=placedRecords(obstacleObject,known);
    if(data.slide===undefined)data.slide=data.records.filter(r=>r.connector.rod||r.connector.hole);
    if(!data.slide.length)return false;
    for(const c of childRecords){
      const cr=c.connector.rod,ch=c.connector.hole;
      if(!cr&&!ch)continue;
      for(const o of data.slide){
        if(cr&&o.connector.hole&&(slideEngaged(c,o)||slideAhead(c,o)))return true;
        if(ch&&o.connector.rod&&(slideEngaged(o,c)||slideAhead(o,c)))return true;
      }
    }
    return false;
  }

  // Index spatial des obstacles : collides() ne parcourait que des listes entières (toutes les pièces posées, pour CHAQUE pièce du fantôme et à
  // chaque pas de fitAssembly). Seules les listes issues de collisionObstacles() (`indexable`) sont indexées, à la demande ; une liste filtrée ou
  // complétée (pivot, pièce support en mouvement) reste parcourue en entier, comme avant.
  const OBSTACLE_CELL=6,OBSTACLE_INDEX_MIN=24,OBSTACLE_MAX_SPAN=16;
  let obstacleStamp=0;
  function obstacleIndexOf(list){
    if(!list.indexable||list.length<OBSTACLE_INDEX_MIN)return null;
    if(list.spatial)return list.spatial;
    const cells=new Map(),wide=[];
    for(const o of list){
      const b=o.bounds;
      if(!b||b.isEmpty())continue;   // boîte vide : jamais en contact (comme intersectsBox)
      const x0=Math.floor(b.min.x/OBSTACLE_CELL),x1=Math.floor(b.max.x/OBSTACLE_CELL),y0=Math.floor(b.min.y/OBSTACLE_CELL),y1=Math.floor(b.max.y/OBSTACLE_CELL),z0=Math.floor(b.min.z/OBSTACLE_CELL),z1=Math.floor(b.max.z/OBSTACLE_CELL);
      if(!Number.isFinite(x0+x1+y0+y1+z0+z1)||x1-x0>OBSTACLE_MAX_SPAN||y1-y0>OBSTACLE_MAX_SPAN||z1-z0>OBSTACLE_MAX_SPAN){wide.push(o);continue;}
      for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)for(let z=z0;z<=z1;z++){
        const key=cellKey(x,y,z);let bucket=cells.get(key);
        if(!bucket){bucket=[];cells.set(key,bucket);}
        bucket.push(o);
      }
    }
    return list.spatial={cells,wide};
  }
  // Obstacles dont la boîte englobante peut toucher `box` (le test exact reste fait par l'appelant).
  function queryObstacles(list,spatial,box){
    const x0=Math.floor(box.min.x/OBSTACLE_CELL),x1=Math.floor(box.max.x/OBSTACLE_CELL),y0=Math.floor(box.min.y/OBSTACLE_CELL),y1=Math.floor(box.max.y/OBSTACLE_CELL),z0=Math.floor(box.min.z/OBSTACLE_CELL),z1=Math.floor(box.max.z/OBSTACLE_CELL);
    if(!Number.isFinite(x0+x1+y0+y1+z0+z1)||x1-x0>OBSTACLE_MAX_SPAN||y1-y0>OBSTACLE_MAX_SPAN||z1-z0>OBSTACLE_MAX_SPAN)return list;
    const found=[],stamp=++obstacleStamp;
    for(const o of spatial.wide){o.qstamp=stamp;found.push(o);}
    for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)for(let z=z0;z<=z1;z++){
      const bucket=spatial.cells.get(cellKey(x,y,z));
      if(bucket)for(const o of bucket)if(o.qstamp!==stamp){o.qstamp=stamp;found.push(o);}
    }
    return found;
  }
  let obstacleCache=null,obstacleCacheRevision=-1;
  function collisionObstacles(){
    // Pièces en mouvement : leurs boîtes changent sans que la révision bouge, on ne met rien en cache dans ce cas.
    if(!activeDynamic.size&&obstacleCache&&obstacleCacheRevision===placementRevision&&obstacleCache.size===placed.size)return obstacleCache.list;
    const list=[];
    for(const object of placed.values()){
      if(!dynamicObjects.has(object))list.push({object,...placedDataFor(object)});
    }
    list.indexable=true;
    obstacleCache=activeDynamic.size?null:{list,size:placed.size};
    obstacleCacheRevision=placementRevision;
    return list;
  }

  function createCollisionContext(){
    const obstacles=collisionObstacles();

    return {
      obstacles,
      terrainCache:new Map(),
      playerBox:new THREE.Box3(
        new THREE.Vector3(pl.x-.48,pl.y,pl.z-.48),
        new THREE.Vector3(pl.x+.48,pl.y+playerHeight()-.1,pl.z+.48)
      )
    };
  }

  // Relief sous une boîte INCLINÉE : seules comptent les cases que son empreinte au sol recouvre vraiment (l'AABB de son rectangle
  // tourné déborde de plusieurs cases : une marche voisine soulevait ou bloquait la pièce alors qu'elle ne la touchait pas).
  function terrainTopUnderOriented(box){
    const o=box._oriented,lb=o.localBox,pts=[];
    for(let i=0;i<8;i++)pts.push(new THREE.Vector3(i&1?lb.max.x:lb.min.x,i&2?lb.max.y:lb.min.y,i&4?lb.max.z:lb.min.z).applyMatrix4(o.matrix));
    const hull=hull2D(pts);
    if(hull.length<3)return terrainTop(box.min.x,box.min.z,box.max.x,box.max.z);
    const i0=Math.floor(box.min.x+HALF+.001),j0=Math.floor(box.min.z+HALF+.001);
    const i1=Math.max(i0+1,Math.ceil(box.max.x+HALF-.001)),j1=Math.max(j0+1,Math.ceil(box.max.z+HALF-.001));
    let top=0;
    for(let ix=i0;ix<i1;ix++)for(let iz=j0;iz<j1;iz++){
      const level=cellL(ix,iz);
      if(!(level>=1)||level*P<=top)continue;
      // case [x0,x1]×[z0,z1] contre l'enveloppe convexe : axe de séparation parmi les arêtes de l'enveloppe (les axes x et z sont déjà testés par l'AABB)
      const x0=ix-HALF+.001,x1=ix-HALF+1-.001,z0=iz-HALF+.001,z1=iz-HALF+1-.001;
      let separated=false;
      for(let k=0;k<hull.length&&!separated;k++){
        const a=hull[k],b=hull[(k+1)%hull.length],nx=b.z-a.z,nz=-(b.x-a.x);   // normale extérieure (enveloppe en sens anti-horaire)
        let best=Infinity;
        for(const cx of [x0,x1])for(const cz of [z0,z1]){const d=(cx-a.x)*nx+(cz-a.z)*nz;if(d<best)best=d;}
        if(best>1e-6)separated=true;
      }
      if(!separated)top=level*P;
    }
    return top;
  }
  function terrainHeightForBox(box,cache){
    const key=[
      box.min.x,box.min.z,
      box.max.x,box.max.z
    ].map(v=>Math.round(v*1000)).join('|')+(boxIsAxisAligned(box)?'':'|o'+box._oriented.matrix.elements.slice(0,11).map(v=>Math.round(v*1000)).join(','));

    if(cache.has(key))return cache.get(key);

    const height=boxIsAxisAligned(box)?terrainTop(box.min.x,box.min.z,box.max.x,box.max.z):terrainTopUnderOriented(box);

    cache.set(key,height);

    return height;
  }

  // Les tenons du terrain sont des volumes physiques indépendants : ils ne font
  // pas partie des boîtes du relief. Vérifie donc qu'aucun tenon voisin ne traverse
  // le corps de la pièce. Seul le tenon qui réalise l'accrochage courant est exempté.
  const TERRAIN_STUD_RADIUS=.3;
  const TERRAIN_STUD_HEIGHT=1.7/8;
  function terrainStudInfo(parentObject,parentConnector,childObject){
    const connected=parentObject&&parentObject.userData.terrainAnchor
      ?worldConnector(parentObject,parentConnector).position
      :null;
    // Une pièce peut avoir plusieurs sockets d'entrée (par ex. une tuile 2x2).
    // Chaque socket correctement aligné représente un logement prévu pour un tenon :
    // il ne faut pas traiter ces tenons comme des collisions simplement parce que
    // les boîtes voxelisées remplissent approximativement les cavités internes.
    const sockets=(childObject&&childObject.userData.partConnectors||[])
      .filter(c=>c.type==='socket'&&c.role==='input'&&!c.hole)   // un trou de pion n'est pas un logement de tenon
      .map(c=>worldConnector(childObject,c).position);
    return {connected,sockets};
  }
  function overlapsTerrainStud(box,info){
    const {connected,sockets}=info;
    const minX=Math.ceil(box.min.x-.5),maxX=Math.floor(box.max.x-.5);
    const minZ=Math.ceil(box.min.z-.5),maxZ=Math.floor(box.max.z-.5);

    for(let ix=minX;ix<=maxX;ix++){
      const x=ix+.5;
      for(let iz=minZ;iz<=maxZ;iz++){
        const z=iz+.5;
        const top=terrainTop(x-.5,z-.5,x+.5,z+.5);
        if(!Number.isFinite(top)||top<=0)continue;
        if(box.max.y<=top+.001||box.min.y>=top+TERRAIN_STUD_HEIGHT-.001)continue;

        // Exempte le tenon d'accrochage et tous les tenons qui correspondent
        // à un véritable socket d'entrée de la pièce (pas les tenons voisins).
        const fitsSocket=sockets.some(pos=>
          Math.abs(pos.x-x)<.12&&Math.abs(pos.z-z)<.12&&Math.abs(pos.y-top)<.22
        );
        if(fitsSocket)continue;
        if(connected&&Math.abs(connected.x-x)<.08&&Math.abs(connected.z-z)<.08&&
           Math.abs(connected.y-top)<.12)continue;

        const nearestX=Math.max(box.min.x,Math.min(x,box.max.x));
        const nearestZ=Math.max(box.min.z,Math.min(z,box.max.z));
        const dx=nearestX-x,dz=nearestZ-z;
        if(dx*dx+dz*dz<(TERRAIN_STUD_RADIUS-.015)*(TERRAIN_STUD_RADIUS-.015)){
          return true;
        }
      }
    }
    return false;
  }

  // Briques générées du monde (maisons, troncs…) : elles n'étaient pas testées du tout auparavant.
  function overlapsWorldBricks(box){
    if(typeof bricksNear!=='function')return false;
    const s=shrink(box);
    if(s.max.x<=s.min.x||s.max.z<=s.min.z)return false;
    for(const b of bricksNear(s.min.x,s.min.z,s.max.x,s.max.z)){
      if(s.max.x>b.x-b.w/2&&s.min.x<b.x+b.w/2&&s.max.z>b.z-b.d/2&&s.min.z<b.z+b.d/2&&s.max.y>b.y&&s.min.y<b.y+b.h)return true;
    }
    return false;
  }

  // Recouvrement entièrement contenu dans le tube de rayon `corridor.radius` autour de la droite de la barre ? (voir planPivot)
  const _cp=new THREE.Vector3(),_cq=new THREE.Vector3();
  function insideCorridor(boxA,boxB,corridor){
    const lo=_cp.set(Math.max(boxA.min.x,boxB.min.x),Math.max(boxA.min.y,boxB.min.y),Math.max(boxA.min.z,boxB.min.z)).clone();
    const hi=_cq.set(Math.min(boxA.max.x,boxB.max.x),Math.min(boxA.max.y,boxB.max.y),Math.min(boxA.max.z,boxB.max.z)).clone();
    if(lo.x>hi.x||lo.y>hi.y||lo.z>hi.z)return false;
    const point=new THREE.Vector3(),radial=new THREE.Vector3();
    for(let i=0;i<8;i++){
      point.set(i&1?hi.x:lo.x,i&2?hi.y:lo.y,i&4?hi.z:lo.z).sub(corridor.point);
      radial.copy(point).addScaledVector(corridor.dir,-point.dot(corridor.dir));
      if(radial.length()>corridor.radius)return false;
    }
    return true;
  }
  // Même question, mais pour deux boîtes ORIENTÉES : le recouvrement OBB ∩ OBB (polyèdre convexe) est-il entièrement dans le tube ? Le tube étant convexe, il suffit
  // de tester les sommets du recouvrement, soit tous les points d'intersection de 3 des 12 plans des deux boîtes qui sont dans les deux boîtes.
  // insideCorridor() compare les AABB MONDE des boîtes : pour une pièce qui tourne autour de la barre, l'AABB d'une boîte inclinée déborde largement de la boîte, le recouvrement
  // sortait du couloir dès les premiers degrés et la pince « touchait » sa porteuse alors que les deux pièces ne se touchaient pas (la rotation s'arrêtait à quelques degrés de la pose de départ).
  const _pl=new Float64Array(12*4);
  function insideCorridorOriented(boxA,boxB,corridor,marginA,marginB){
    const A=obbData(boxA,marginA),B=obbData(boxB,marginB);
    if(!A||!B)return null;
    for(let k=0;k<2;k++){
      const D=k?B:A;
      for(let i=0;i<3;i++)for(let s=-1;s<=1;s+=2){
        const o=(k*6+i*2+(s>0?0:1))*4,nx=D.R[i*3]*s,ny=D.R[i*3+1]*s,nz=D.R[i*3+2]*s;
        _pl[o]=nx;_pl[o+1]=ny;_pl[o+2]=nz;_pl[o+3]=nx*D.cx+ny*D.cy+nz*D.cz+D.B[i];
      }
    }
    const px=corridor.point.x,py=corridor.point.y,pz=corridor.point.z,dx=corridor.dir.x,dy=corridor.dir.y,dz=corridor.dir.z,limit=corridor.radius*corridor.radius+1e-6;
    let found=false;
    for(let i=0;i<12;i++)for(let j=i+1;j<12;j++)for(let k=j+1;k<12;k++){
      const a=i*4,b=j*4,c=k*4;
      const det=_pl[a]*(_pl[b+1]*_pl[c+2]-_pl[b+2]*_pl[c+1])-_pl[a+1]*(_pl[b]*_pl[c+2]-_pl[b+2]*_pl[c])+_pl[a+2]*(_pl[b]*_pl[c+1]-_pl[b+1]*_pl[c]);
      if(Math.abs(det)<1e-9)continue;
      const d0=_pl[a+3],d1=_pl[b+3],d2=_pl[c+3];
      const x=(d0*(_pl[b+1]*_pl[c+2]-_pl[b+2]*_pl[c+1])-_pl[a+1]*(d1*_pl[c+2]-_pl[b+2]*d2)+_pl[a+2]*(d1*_pl[c+1]-_pl[b+1]*d2))/det;
      const y=(_pl[a]*(d1*_pl[c+2]-_pl[b+2]*d2)-d0*(_pl[b]*_pl[c+2]-_pl[b+2]*_pl[c])+_pl[a+2]*(_pl[b]*d2-d1*_pl[c]))/det;
      const z=(_pl[a]*(_pl[b+1]*d2-d1*_pl[c+1])-_pl[a+1]*(_pl[b]*d2-d1*_pl[c])+d0*(_pl[b]*_pl[c+1]-_pl[b+1]*_pl[c]))/det;
      let inside=true;
      for(let m=0;m<12;m++){if(_pl[m*4]*x+_pl[m*4+1]*y+_pl[m*4+2]*z>_pl[m*4+3]+1e-6){inside=false;break;}}
      if(!inside)continue;
      found=true;
      const vx=x-px,vy=y-py,vz=z-pz,along=vx*dx+vy*dy+vz*dz,rx=vx-along*dx,ry=vy-along*dy,rz=vz-along*dz;
      if(rx*rx+ry*ry+rz*rz>limit)return false;
    }
    return found?true:null;
  }
  // ---------- Vérification sur la VRAIE forme ----------
  // Les boîtes de collision ne sont qu'une approximation en escalier : elles ne servent qu'à repérer les paires suspectes. Avant de refuser
  // une pose, on vérifie sur les triangles qu'un même volume de matière appartient bien aux deux pièces (à SOLID_TOLERANCE près).
  const SOLID_TOLERANCE_LDU=1.5,SOLID_SAMPLE_LDU=3,SOLID_MIN_HITS=3;
  const solidCache=new WeakMap();
  function solidOf(object){
    object.updateWorldMatrix(true,true);
    const key=object.matrixWorld.elements.map(v=>v.toFixed(4)).join();
    const inverse=object.matrixWorld.clone().invert();
    let entry=solidCache.get(object);
    if(entry&&entry.key===key)return entry;
    const triangles=[],local=[],bounds=new THREE.Box3(),v=new THREE.Vector3();
    const box=t=>({t,lo:[0,1,2].map(a=>Math.min(t[a],t[a+3],t[a+6])),hi:[0,1,2].map(a=>Math.max(t[a],t[a+3],t[a+6]))});
    object.traverse(node=>{
      if(!node.isMesh||!node.geometry||!node.geometry.attributes.position)return;
      const position=node.geometry.attributes.position,index=node.geometry.index,count=index?index.count:position.count;
      for(let i=0;i+2<count;i+=3){
        const t=[],own=[];
        for(let k=0;k<3;k++){
          v.fromBufferAttribute(position,index?index.getX(i+k):i+k).applyMatrix4(node.matrixWorld);bounds.expandByPoint(v);t.push(v.x,v.y,v.z);
          v.applyMatrix4(inverse);own.push(v.x,v.y,v.z);
        }
        triangles.push(box(t));local.push(box(own));
      }
    });
    entry={key,triangles,local,inverse,bounds};solidCache.set(object,entry);return entry;
  }
  // Point dans la matière : parité impaire dans les 3 directions des axes DE LA PIÈCE (le résultat ne dépend pas de son orientation).
  // Unanimité exigée : les .dat ne sont pas parfaitement fermés, et un seul rayon passé par une ouverture ne doit pas faire refuser une pose.
  const _solidPoint=new THREE.Vector3();
  function insideSolid(solid,world){
    const p=_solidPoint.fromArray(world).applyMatrix4(solid.inverse).toArray();
    for(let axis=0;axis<3;axis++){
      const a=(axis+1)%3,b=(axis+2)%3,pa=p[a]+1.37e-5,pb=p[b]+2.11e-5;
      let hits=0;
      for(const {t,lo,hi} of solid.local){
        if(pa<lo[a]||pa>hi[a]||pb<lo[b]||pb>hi[b]||hi[axis]<p[axis])continue;
        const d=(t[3+b]-t[6+b])*(t[a]-t[6+a])+(t[6+a]-t[3+a])*(t[b]-t[6+b]);
        if(Math.abs(d)<1e-12)continue;
        const u=((t[3+b]-t[6+b])*(pa-t[6+a])+(t[6+a]-t[3+a])*(pb-t[6+b]))/d;
        const w=((t[6+b]-t[b])*(pa-t[6+a])+(t[a]-t[6+a])*(pb-t[6+b]))/d;
        if(u<0||w<0||u+w>1)continue;
        if(u*t[axis]+w*t[3+axis]+(1-u-w)*t[6+axis]>p[axis])hits++;
      }
      if(!(hits%2))return false;
    }
    return true;
  }
  // Résultat mémorisé par position relative : l'aperçu repose sans cesse la même question.
  const overlapCache=new WeakMap();
  function solidsOverlap(first,second){
    first.updateWorldMatrix(true,false);second.updateWorldMatrix(true,false);
    const key=second.matrixWorld.clone().invert().multiply(first.matrixWorld).elements.map(v=>v.toFixed(3)).join();
    let pairs=overlapCache.get(second);if(!pairs)overlapCache.set(second,pairs=new WeakMap());
    let known=pairs.get(first);if(!known)pairs.set(first,known=new Map());
    if(known.has(key))return known.get(key);
    if(known.size>200)known.clear();
    const result=testSolids(first,second);
    known.set(key,result);return result;
  }
  function testSolids(first,second){
    const A=solidOf(first),B=solidOf(second);
    if(!A.triangles.length||!B.triangles.length)return true;   // pas de géométrie : on garde le verdict des boîtes
    const zone=A.bounds.clone().intersect(B.bounds);
    if(zone.isEmpty())return false;
    const tolerance=SOLID_TOLERANCE_LDU*LDRAW_SCALE,spacing=SOLID_SAMPLE_LDU*LDRAW_SCALE;
    const min=zone.min.toArray(),max=zone.max.toArray(),p=[0,0,0];
    let found=0;
    for(const [from,other] of [[A,B],[B,A]]){
      for(const {t,lo,hi} of from.triangles){
        if([0,1,2].some(a=>hi[a]<min[a]-tolerance||lo[a]>max[a]+tolerance))continue;
        const e=[t[3]-t[0],t[4]-t[1],t[5]-t[2]],f=[t[6]-t[0],t[7]-t[1],t[8]-t[2]];
        const n=[e[1]*f[2]-e[2]*f[1],e[2]*f[0]-e[0]*f[2],e[0]*f[1]-e[1]*f[0]],length=Math.hypot(...n);
        if(length<1e-12)continue;
        const steps=Math.min(16,Math.max(1,Math.ceil(Math.max(Math.hypot(...e),Math.hypot(...f))/spacing)));
        for(let i=0;i<steps;i++)for(let j=0;j<steps-i;j++){
          const u=(i+1/3)/steps,w=(j+1/3)/steps;
          for(const side of [-1,1]){
            for(let a=0;a<3;a++)p[a]=t[a]+e[a]*u+f[a]*w+side*tolerance*n[a]/length;
            if(p.some((c,a)=>c<min[a]||c>max[a]))continue;
            if(insideSolid(other,p)&&insideSolid(from,p)&&++found>=SOLID_MIN_HITS)return true;
          }
        }
      }
    }
    return false;
  }

  function collides(object,parentObject,parentConnector,childConnector,context=null){
    if(searchDeadline!==Infinity&&performance.now()>searchDeadline)throw SEARCH_TIMEOUT;
    if(!context)context=createCollisionContext();
    const candidateBoxes=worldBoxes(object);
    if(!candidateBoxes.length)return false;
    const candidateBounds=boundsOf(candidateBoxes);

    // Joueur.
    if(candidateBounds.intersectsBox(context.playerBox)){
      for(const box of candidateBoxes)if(orientedBoxIntersectsAABB(box,context.playerBox,.015)){rejectReason='joueur';return true;}
    }

    // Relief, tenons du terrain et briques du monde.
    let studInfo=null;
    const contact=seatInfo(object,candidateBoxes);
    for(let box of candidateBoxes){
      if(contact.slack&&box.min.y<contact.seat){
        if(box.max.y<=contact.seat)continue;
        box=box.clone();box.min.y=contact.seat;
      }
      if(box.min.y<terrainHeightForBox(box,context.terrainCache)-.04){rejectReason='relief';return true;}
      if(!context.freeGround){
        if(!studInfo)studInfo=terrainStudInfo(parentObject,parentConnector,object);
        if(overlapsTerrainStud(box,studInfo)){rejectReason='tenon du terrain';return true;}
      }
      if(overlapsWorldBricks(box)){rejectReason='brique du monde';return true;}
    }

    // Enfoncement toléré dans la pièce parente : profondeur d'emboîtement du couple de connecteurs choisi.
    let jointDepth=-1,jointAxis=null;
    if(parentConnector&&childConnector&&parentObject&&placed.has(parentObject.userData.placementId)){
      jointDepth=Math.min(parentConnector.depth||0,childConnector.depth||0)+.15;
      jointAxis=new THREE.Vector3(...parentConnector.axis).transformDirection(parentObject.matrixWorld).normalize();
    }

    // Les boîtes de collision sont voxelisées par pas de 4 LDU et débordent donc de la vraie surface (jusqu'à 1 voxel de chaque côté).
    // Les pneus / roues et les pare-brise déclarés reçoivent une marge qui compense ce débordement ; elle ne réduit que la hitbox de la pièce posée.
    // Un pneu ne peut ainsi traverser le garde-boue que de ~3 LDU.
    const tyre=!!childConnector&&childConnector.type==='tyre';
    const wheel=PartTraits.has(object,'wheel');
    const windscreen=PartTraits.has(object,'windscreen');
    // context.clearance : marge supplémentaire par côté, demandée par l'accroche d'assemblage (grande pièce posée contre des pièces voisines : deux boîtes voxelisées
    // qui ne font que se frôler ne doivent pas bloquer une prise que le joueur juge évidente).
    const extra=context.clearance||0;
    const marginSelf=(tyre||wheel||windscreen?tyreClearance():EPS)+extra,marginOther=(tyre||wheel?tyreClearance()*.75:.015)+extra;

    // Autres pièces posées. La pièce SUPPORT, si elle est en mouvement (assemblage qui tombe, véhicule), n'est pas dans la liste d'obstacles
    // (collisionObstacles écarte les pièces dynamiques) : une pose qui s'enfonçait dans elle n'était donc jamais refusée. On l'ajoute, avec des
    // boîtes recalculées à sa position actuelle.
    let obstacles=context.obstacles;
    if(parentObject&&parentObject.userData&&parentObject.userData.partPlacement&&dynamicObjects.has(parentObject)){
      const cache=context.dynamicParents||(context.dynamicParents=new Map());
      let entry=cache.get(parentObject);
      if(!entry){entry={object:parentObject,...buildPlacedData(parentObject)};cache.set(parentObject,entry);}
      obstacles=obstacles.concat([entry]);
    }
    let childRecords=null;
    const shrunkCandidates=[];
    const spatial=obstacleIndexOf(obstacles);
    const nearObstacles=spatial?queryObstacles(obstacles,spatial,candidateBounds):obstacles;
    const excluded=context.exclude;   // objets ignorés (morceau en train de coulisser, ses partenaires) : évite de refiltrer toute la liste, donc garde l'index
    // Pièce posée enfilée sur le même pion / axe que le fantôme (ex. un cadre 4 x 6 glissé dans l'ouverture 4 x 6 d'une brique Technic, les deux tenus par les
    // mêmes pions) : les deux pièces se touchent à plat par construction, mais leurs boîtes voxelisées se chevauchent d'un voxel et la pose était refusée
    // (« pièce posée (…) ») alors que l'emboîtement est parfait ; toutes les orientations étaient alors « bloquées » et la recherche les essayait toutes (lag).
    let pinShareSets=null;const pinShareCache=new Map();
    const sharesPin=obstacle=>{
      if(pinShareCache.has(obstacle))return pinShareCache.get(obstacle);
      if(pinShareSets===null){
        pinShareSets=[];
        if(!childRecords)childRecords=connectorRecords(object);
        if(childRecords.some(c=>c.connector.rod||c.connector.hole)){
          for(const o of nearObstacles){
            if(slideEngagedWith(o.object,childRecords,o))pinShareSets.push(placedRecords(o.object,o).records);
          }
        }
      }
      let shared=false;
      for(const records of pinShareSets){if(slideEngagedWith(obstacle.object,records,obstacle)){shared=true;break;}}
      pinShareCache.set(obstacle,shared);return shared;
    };
    const heldZones=heldBallZones();   // une fois par pièce testée, pas par paire de boîtes
    for(const obstacle of nearObstacles){
      if(excluded&&excluded.has(obstacle.object))continue;
      if(!candidateBounds.intersectsBox(obstacle.bounds))continue;
      // Un emboîtement compatible et réellement aligné est une liaison mécanique : les boîtes de collision
      // remplissent les creux, on ne rejette donc pas la pose à cause de la pièce qui la supporte.
      if(!childRecords)childRecords=connectorRecords(object);
      const engagement=connectorEngagement(obstacle.object,childRecords,obstacle);
      // Pièce qui pivote autour d'une barre (voir planPivot) : la pièce porteuse reste un obstacle ; seul le « couloir » autour de la barre est libre.
      const corridor=context.pivotCorridor?context.pivotCorridor.get(obstacle.object):null;
      if(!corridor&&((engagement&&engagement.loose)||slideEngagedWith(obstacle.object,childRecords,obstacle)))continue;   // barre / pince / axe : liaison à recouvrement libre
      const joints=engagement&&engagement.joints.length?engagement.joints:null;   // tenons / creux : recouvrement borné par la profondeur
      const pinExtra=sharesPin(obstacle)?PIN_SHARED_CLEARANCE:0;
      let solid=null;   // vérification sur les triangles, faite au premier recouvrement de boîtes seulement
      for(let bi=0;bi<candidateBoxes.length;bi++){
        const box=candidateBoxes[bi];
        if(!box.intersectsBox(obstacle.bounds))continue;
        const shrunkBox=shrunkCandidates[bi]||(shrunkCandidates[bi]=shrink(box));
        for(const entry of nearbyObstacleBoxes(shrunkBox,obstacle.cells,obstacle.oversized)){
          if(!shrunkBox.intersectsBox(entry.shrunk))continue;
          // Comme au sol (tenons ignorés sous la pièce) : un SUPPORT, dont le corps commence sous le plan d'appui, ne bloque pas
          // par ce qui dépasse de moins d'une hauteur de tenon. Une voisine posée au même niveau n'est pas concernée.
          if(obstacle.bounds.min.y<contact.seat-.1&&entry.box.max.y<=contact.seat+TERRAIN_STUD_HEIGHT+.01)continue;
          // OBB contre OBB : exact quel que soit l'angle du modèle porteur (voir orientedBoxesIntersect).
          const exact=orientedBoxesIntersect(box,entry.box,marginSelf+pinExtra,marginOther+pinExtra);
          if(exact===null?!orientedBoxIntersectsAABB(entry.box,shrunkBox,.015):!exact)continue;
          if(joints&&jointAllows(box,entry.box,exact,shrunkBox,entry.shrunk,joints))continue;
          // Charnière sur axe (voir planLineHinge) : les pièces arrondies autour de l'axe (49307…) passent en vrai, mais leurs boîtes en escalier non.
          if(context.hingeLine&&nearHingeLine(shrunkBox,entry.shrunk,context.hingeLine))continue;
          // Rotule en mouvement (voir planBall) : les boîtes voxélisées de la boule et de la coque se chevauchent forcément autour du centre, quel que soit l'angle.
          // On tolère donc tout recouvrement contenu dans la sphère de la rotule, au lieu d'un recouvrement borné le long d'un axe fixe (qui bloquait dès que le col s'inclinait).
          if(heldZones.some(z=>insideBallZone(shrunkBox,entry.shrunk,z)))continue;
          if(context.ballZone&&context.ballZone.objects.has(obstacle.object)&&insideBallZone(shrunkBox,entry.shrunk,context.ballZone))continue;
          if(jointAxis&&obstacle.object===parentObject){
            let penetration;
            if(exact===null){
              const size=shrunkBox.clone().intersect(entry.shrunk).getSize(new THREE.Vector3());
              penetration=Math.abs(jointAxis.x)*size.x+Math.abs(jointAxis.y)*size.y+Math.abs(jointAxis.z)*size.z;
            }else penetration=orientedOverlapAlong(box,entry.box,jointAxis,EPS,.015);
            if(penetration<=jointDepth)continue;
          }
          if(corridor){
            const within=exact===null?null:insideCorridorOriented(box,entry.box,corridor,marginSelf+pinExtra,marginOther+pinExtra);
            if(within===null?insideCorridor(shrunkBox,entry.shrunk,corridor):within)continue;
          }
          if(solid===null)solid=solidsOverlap(object,obstacle.object);
          if(!solid)continue;
          rejectReason='pièce posée'+(obstacle.object.userData.partName?' ('+obstacle.object.userData.partName+')':'');
          return true;
        }
      }
    }
    return false;
  }

  function rootPart(object){
    let node=object;

    while(node&&!node.userData.partPlacement){
      node=node.parent;
    }

    return node;
  }

  const snapToStud=v=>Math.floor(v)+.5;

  function terrainTarget(hit,exact){
    // Les tenons visibles du terrain sont au centre des cases (n + 0.5).
    // L'intersection de quatre cases/studs est, elle, sur la grille entière (n, n).
    // On conserve le snap classique sur un stud, mais si le curseur vise réellement
    // le centre d'un carré de quatre studs, on expose aussi ce point comme tenon virtuel.
    // Cela permet aux sockets ronds de la bonne dimension (ex. dessous d'une 1x1 round)
    // de s'emboîter dans l'interstice sans modifier chaque pièce du catalogue.
    const nearestGapX=Math.round(hit.point.x),nearestGapZ=Math.round(hit.point.z);
    const gapDx=hit.point.x-nearestGapX,gapDz=hit.point.z-nearestGapZ;
    const atFourStudGap=!exact&&Math.hypot(gapDx,gapDz)<=.28;
    const x=exact?hit.point.x:(atFourStudGap?nearestGapX:snapToStud(hit.point.x));
    const z=exact?hit.point.z:(atFourStudGap?nearestGapZ:snapToStud(hit.point.z));
    const y=hit.point.y;

    const anchor=new THREE.Group();
    anchor.position.set(x,y,z);
    anchor.userData.terrainAnchor=true;
    anchor.updateMatrixWorld(true);

    return {
      object:anchor,
      connector:{
        name:atFourStudGap?'terrain-four-stud-gap':'terrain-stud',
        type:'stud',
        role:'output',
        position:[0,0,0],
        axis:[0,1,0],
        up:[0,0,1],
        radius:.3,
        diameter:.6,
        depth:0,
        confidence:1
      },
      temporary:true,
      point:hit.point
    };
  }

  // Rayon contre une boîte alignée sur les axes : {t, normal} à l'entrée (null si manqué ou si l'origine est dedans).
  function rayBox(o,d,x0,y0,z0,x1,y1,z1){
    const lo=[x0,y0,z0],hi=[x1,y1,z1],oo=[o.x,o.y,o.z],dd=[d.x,d.y,d.z];
    let tmin=0,tmax=Infinity,axis=-1,sign=0;
    for(let a=0;a<3;a++){
      if(Math.abs(dd[a])<1e-12){if(oo[a]<lo[a]||oo[a]>hi[a])return null;continue;}
      let t0=(lo[a]-oo[a])/dd[a],t1=(hi[a]-oo[a])/dd[a],s=-1;
      if(t0>t1){const tmp=t0;t0=t1;t1=tmp;s=1;}
      if(t0>tmin){tmin=t0;axis=a;sign=s;}
      if(t1<tmax)tmax=t1;
      if(tmin>tmax)return null;
    }
    if(axis<0)return null;
    return {t:tmin,normal:new THREE.Vector3(axis===0?sign:0,axis===1?sign:0,axis===2?sign:0)};
  }
  // Briques générées du monde (arbres, cactus, maisons, rochers…) : traitées comme de vraies briques, via leurs
  // dimensions (grille spatiale de core.js) et non via leurs maillages : insensible aux tenons, à la finesse
  // du modèle (décor lointain simplifié) et à l'état des matrices.
  function rayWorldBricks(ray,maxD){
    const o=ray.origin,d=ray.direction,seen=new Set();
    let best=null;
    if(typeof bricksNear!=='function')return null;
    for(let t=0;t<=maxD+1.5;t+=3){   // pas < côté de cellule : toutes les cellules traversées sont visitées
      const x=o.x+d.x*t,z=o.z+d.z*t;
      for(const b of bricksNear(x-1.5,z-1.5,x+1.5,z+1.5)){
        if(seen.has(b))continue;seen.add(b);
        const hit=rayBox(o,d,b.x-b.w/2,b.y,b.z-b.d/2,b.x+b.w/2,b.y+b.h,b.z+b.d/2);
        if(hit&&hit.t<=maxD&&(!best||hit.t<best.t))best={t:hit.t,normal:hit.normal,brick:b};
      }
    }
    return best;
  }
  // Visée du flanc d'une pièce ou d'une brique : on pose À CÔTÉ, sur le tenon de la case voisine, au niveau du
  // plus haut support situé sous le point visé (relief, brique du monde ou pièce posée).
  function sideTarget(point,normal,kind,extra){
    const len=Math.hypot(normal.x,normal.z)||1;
    const cx=snapToStud(point.x+normal.x/len*.5),cz=snapToStud(point.z+normal.z/len*.5);
    const floor=floorHeight(cx,point.y,cz,currentSupportIndex(),true);
    const anchor=new THREE.Vector3(cx,Number.isFinite(floor)?floor:0,cz);
    return {hit:{point:anchor,face:{normal:new THREE.Vector3(0,1,0)},distance:0},...terrainTarget({point:anchor},true),point,kind,...extra};
  }

  // Raycast des pièces posées en deux temps : (1) test rayon/boîte englobante (quasi gratuit) de toutes les pièces,
  // (2) raycast triangle par triangle SEULEMENT sur celles que le rayon traverse, de la plus proche à la plus lointaine,
  // en s'arrêtant dès qu'une pièce plus proche que la boîte suivante a répondu. Avant : tous les triangles de toutes les
  // pièces dont la sphère englobante croisait le rayon.
  const _pickBox=new THREE.Box3(),_pickPoint=new THREE.Vector3();
  function pickPartHit(raycaster){
    if(!placed.size)return null;
    const ray=raycaster.ray,candidates=[];
    for(const object of placed.values()){
      if(dynamicObjects.has(object)||activeDynamic.has(object)){candidates.push({object,entry:0});continue;}   // boîtes périmées : toujours testée
      const data=placedDataFor(object);
      if(!data.pickBox)data.pickBox=data.bounds.clone().expandByScalar(.6);   // marge : les tenons dépassent des boîtes de collision
      if(data.pickBox.isEmpty()){candidates.push({object,entry:0});continue;}
      if(data.pickBox.containsPoint(ray.origin)){candidates.push({object,entry:0});continue;}   // caméra dans la boîte : intersectBox donnerait la sortie
      const hitPoint=ray.intersectBox(data.pickBox,_pickPoint);
      if(!hitPoint)continue;
      candidates.push({object,entry:hitPoint.distanceTo(ray.origin)});
    }
    if(!candidates.length)return null;
    candidates.sort((a,b)=>a.entry-b.entry);
    let best=null;
    for(const c of candidates){
      if(best&&c.entry>best.distance)break;
      const hit=raycaster.intersectObject(c.object,true).find(h=>{for(let n=h.object;n&&n!==c.object.parent;n=n.parent)if(n.visible===false)return false;return true;});   // un maillage caché ne se saisit pas
      if(hit&&(!best||hit.distance<best.distance))best=hit;
    }
    return best;
  }

  // ---------- Orientation autour d'un connecteur latéral ----------
  // Une pièce accrochée sur un tenon / creux HORIZONTAL (élément mural, pose SNOT) peut tourner de 4 quarts de tour autour de cet axe, et
  // ces 4 poses sont réellement différentes (tenons du dessus, du côté ou du dessous de la pièce posée). Avant, un seul quart de tour était
  // essayé (`rot`, 0 ou 1) : la pièce apparaissait « décalée » ou « à l'envers » sans que R puisse atteindre les autres. Maintenant les 4
  // sont essayées ; la première proposée est celle où le plus de tenons de la pièce posée regardent vers le haut, et R fait défiler les autres. V fait défiler TOUTES les orientations possibles.
  let rollStep=0,rollOwner=null,gripFlipStep=0,gripFlipOwner=null;
  // Orientation LIBRE de ce qu'on tient en main (pièce choisie, assemblage de la bibliothèque, morceau saisi) : quaternion MONDE réglé à la molette
  // (molette = tourner autour de la verticale · Maj + molette = basculer d'avant en arrière · Alt + molette = pencher à gauche / à droite, dans le repère de la caméra).
  // Tant qu'il est actif, l'objet n'est plus orienté par les accroches : il se pose librement sur le relief, une brique du monde ou une pièce, remonté
  // de la hauteur exacte qui le fait reposer dessus (jamais enfoncé). Réinitialisé au changement de pièce, à l'annulation, à la pose d'un assemblage ou par Retour arrière.
  let manualQ=new THREE.Quaternion(),manualOn=false;
  const resetOrient=()=>{manualQ.set(0,0,0,1);if(manualOn){manualOn=false;lastGhostState='';lastGhostUpdate=0;}};
  let variantStep=0,variantOwner=null,variantFlashUntil=0,variantBadge=null;   // touche V : toutes les orientations possibles, une par une
  // touche H (Maj+H : sens inverse) : choix du trou de la pièce posée sur un axe / pion (poutre Technic : 5 trous, pas seulement le central).
  let holeStep=0,holeOwner=null,holeFlashUntil=0,holeHintOwner=null;
  function showVariantBadge(text){
    if(!variantBadge){
      variantBadge=document.createElement('div');
      variantBadge.style.cssText='position:fixed;left:50%;bottom:120px;transform:translateX(-50%);z-index:40;padding:5px 12px;border-radius:8px;'+
        'background:rgba(20,20,24,.82);color:#bfe3ff;font:13px/1.3 system-ui,sans-serif;pointer-events:none;text-align:center;max-width:80vw';
      document.body.appendChild(variantBadge);
    }
    variantBadge.textContent=text;variantBadge.style.display='block';
    clearTimeout(showVariantBadge.timer);
    showVariantBadge.timer=setTimeout(()=>{if(variantBadge)variantBadge.style.display='none';},2500);
  }
  const quatKey=q=>{const sg=(q.w<0||(q.w===0&&(q.x<0||(q.x===0&&(q.y<0||(q.y===0&&q.z<0))))))?-1:1;return [q.x,q.y,q.z,q.w].map(v=>Math.round(v*sg*100)).join(',');};
  function studUpScore(object){
    let sum=0;
    const list=object.userData.partConnectors||[];
    for(const c of list){
      if(c.type!=='stud'||c.rod)continue;
      sum+=new THREE.Vector3(...c.axis).transformDirection(object.matrixWorld).y;
    }
    return sum;
  }

  // ---------- Verrou de pièce (touche F) ----------
  // Sans verrou, la cible est recalculée à chaque image depuis ce que le curseur touche : impossible de poser une grande plaque
  // sur une petite (le curseur sort de la petite plaque et la visée bascule sur le sol). Avec F, on fige la PIÈCE visée ;
  // le curseur ne sert plus qu'à choisir, parmi tous les emboîtements possibles avec elle (dessus, dessous, côtés), celui
  // qu'on veut : le connecteur le plus proche du point visé, puis le plus proche du centre du fantôme. Le point visé est
  // prolongé hors de la pièce (plan horizontal) et borné autour d'elle, donc la pièce posée ne part jamais loin.
  let anchorLock=null,lockBadge=null,lockBox=null;
  const IDENTITY_MATRIX=new THREE.Matrix4();
  function isPlacedObject(object){
    if(!object)return false;
    const id=object.userData&&object.userData.placementId;
    if(id&&placed.get(id)===object)return true;
    for(const o of placed.values())if(o===object)return true;
    return false;
  }
  function setAnchorLock(object){
    anchorLock=object?{object}:null;
    if(lockBox){try{scene.remove(lockBox);lockBox.geometry.dispose();lockBox.material.dispose();}catch(_){}lockBox=null;}
    if(object){
      try{
        lockBox=new THREE.Box3Helper(placedDataFor(object).bounds.clone().expandByScalar(.05),0xffd400);
        lockBox.material.depthTest=false;lockBox.material.transparent=true;lockBox.renderOrder=999;
        scene.add(lockBox);
      }catch(_){lockBox=null;}
      if(!lockBadge){
        lockBadge=document.createElement('div');
        lockBadge.style.cssText='position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:40;padding:5px 12px;border-radius:8px;'+
          'background:rgba(20,20,24,.82);color:#ffe066;font:13px/1.3 system-ui,sans-serif;pointer-events:none;text-align:center';
        document.body.appendChild(lockBadge);
      }
      lockBadge.textContent='🔒 Pièce verrouillée : bouge le curseur autour pour choisir la position · F ou Échap pour libérer';
      lockBadge.style.display='block';
    }else if(lockBadge)lockBadge.style.display='none';
    lastCandidate=null;lastGhostState='';lastGhostUpdate=0;
  }
  function toggleAnchorLock(){
    if(anchorLock){setAnchorLock(null);buildHint('Verrou libéré',1200);return;}
    let target=null;
    try{target=pickTarget();}catch(_){}
    const object=target&&target.kind==='part'&&target.object&&!target.object.userData.terrainAnchor?target.object:null;
    if(!object||!isPlacedObject(object)){hintHoldUntil=performance.now()+2200;buildHint('F : vise d\u2019abord une pièce déjà posée',2200);return;}
    setAnchorLock(object);
  }
  // Cible fabriquée à partir de la pièce verrouillée uniquement (tous ses connecteurs, toutes ses faces).
  function lockedTarget(){
    const object=anchorLock&&anchorLock.object;
    if(!isPlacedObject(object)){setAnchorLock(null);return null;}
    rc.setFromCamera(mouse,cam);
    object.updateMatrixWorld(true);
    const bounds=placedDataFor(object).bounds;
    let half=new THREE.Vector3(2,1,2);
    try{if(ghost){ghost.updateMatrixWorld(true);half=boundsOf(worldBoxes(ghost)).getSize(new THREE.Vector3()).multiplyScalar(.5);}}catch(_){}
    const reach=Math.max(half.x,half.z,1);
    const hit=rc.intersectObject(object,true)[0];
    let aim,normal=new THREE.Vector3(0,1,0),distance=0;
    if(hit){
      aim=hit.point.clone();distance=hit.distance;
      if(hit.face)normal=hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
      // Flanc visé : on cherche une pose À CÔTÉ, donc le point visé est repoussé vers l'extérieur.
      if(Math.abs(normal.y)<.5)aim.addScaledVector(normal,reach*.8);
    }else{
      // Curseur hors de la pièce : on prolonge le rayon jusqu'au plan horizontal de la pièce (dessus si on la voit d'au-dessus,
      // dessous si on la voit d'en dessous), ce qui permet de viser « au-delà du bord ».
      const above=cam.position.y>bounds.max.y,below=cam.position.y<bounds.min.y;
      const planeY=above?bounds.max.y:below?bounds.min.y:(bounds.min.y+bounds.max.y)/2;
      const ray=rc.ray,dy=ray.direction.y;
      const t=Math.abs(dy)>1e-4?(planeY-ray.origin.y)/dy:-1;
      if(t>0&&t<400){aim=ray.at(t,new THREE.Vector3());distance=t;}
      else{aim=ray.closestPointToPoint(bounds.getCenter(new THREE.Vector3()),new THREE.Vector3());distance=aim.distanceTo(ray.origin);}
      normal=new THREE.Vector3(0,below?-1:1,0);
    }
    // Borne : le centre visé reste dans la boîte de la pièce agrandie de la taille du fantôme (la pièce ne part pas loin).
    bounds.clone().expandByVector(new THREE.Vector3(reach,Math.max(half.y,1),reach)).clampPoint(aim,aim);
    aimRay=rc.ray.clone();aimHitDistance=distance;
    const connectors=(object.userData.partConnectors||[]).map(c=>({connector:c,position:new THREE.Vector3(...c.position).applyMatrix4(object.matrixWorld)}));
    return {
      hit:{point:aim.clone(),face:{normal},object:{matrixWorld:IDENTITY_MATRIX},distance},   // normale déjà en repère monde
      object,connectors,kind:'part',point:aim.clone(),flank:true,locked:true,lockObject:object
    };
  }

  function pickTarget(){
    rc.setFromCamera(mouse,cam);
    aimRay=null;

    const partHit=pickPartHit(rc);

    const brickHit=rayWorldBricks(rc.ray,90);
    const terrainHit=rayTerrain(rc.ray,90);

    let hit=null,kind='';

    const distanceOfTerrain=terrainHit?terrainHit.t:Infinity;
    const partDistance=partHit?partHit.distance:Infinity;
    const brickDistance=brickHit?brickHit.t:Infinity;

    if(partDistance<=brickDistance&&partDistance<=distanceOfTerrain){
      hit=partHit;
      kind='part';
    }else if(brickDistance<=distanceOfTerrain){
      hit={point:rc.ray.at(brickHit.t,new THREE.Vector3()),face:{normal:brickHit.normal},distance:brickHit.t};
      kind='brick';
    }else if(terrainHit){
      hit={
        point:terrainHit.point,
        face:{normal:terrainHit.normal},
        distance:terrainHit.t
      };
      kind='terrain';
    }

    if(!hit)return null;
    aimRay=rc.ray.clone();aimHitDistance=hit.distance;

    if(kind==='terrain'){
      const n=hit.face.normal;
      if(n.y<.5){
        // Flanc d'une marche : le tenon visé est celui de la case voisine (d'où vient le rayon), au niveau de SON dessus,
        // et non une case au hasard à mi-hauteur du flanc.
        const ix=Math.floor(hit.point.x+HALF)+Math.round(n.x),iz=Math.floor(hit.point.z+HALF)+Math.round(n.z);
        const cx=ix-HALF+.5,cz=iz-HALF+.5;
        const point=new THREE.Vector3(cx,terrainTop(cx-.5,cz-.5,cx+.5,cz+.5),cz);
        return {hit:{point,face:{normal:new THREE.Vector3(0,1,0)},distance:hit.distance},...terrainTarget({point}),kind};
      }
      return {hit,...terrainTarget(hit),kind};
    }

    if(kind==='brick'){
      const brick=brickHit.brick,normal=brickHit.normal;
      if(normal.y<-.5)return null;                                   // dessous : rien à accrocher
      if(normal.y<.5)return sideTarget(hit.point,normal,'brick',{brick});   // flanc : pose à côté
      // Dessus : le tenon visé est celui du quadrillage PROPRE de la brique (et non de la grille du monde).
      const i=Math.max(0,Math.min(brick.w-1,Math.floor(hit.point.x-(brick.x-brick.w/2))));
      const j=Math.max(0,Math.min(brick.d-1,Math.floor(hit.point.z-(brick.z-brick.d/2))));
      const stud=new THREE.Vector3(brick.x-brick.w/2+i+.5,brick.y+brick.h,brick.z-brick.d/2+j+.5);
      return {hit,...terrainTarget({point:stud},true),point:hit.point,kind:'brick',brick};
    }

    const object=rootPart(hit.object);
    if(!object)return null;

    const connectors=object.userData.partConnectors||[];

    object.updateMatrixWorld(true);
    if(hit.face){
      // Flanc vertical (hors tenon) : on pose la pièce à côté, au lieu de chercher un connecteur sur le dessus.
      const n=hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
      // « Flanc » = face verticale SANS connecteur tourné vers elle. Une pièce couchée, inclinée ou tournée par la physique présente sa face à tenons
      // à l'horizontale : elle était prise pour un flanc, et le repli (sideTarget) posait le fantôme AU SOL, sous la pièce visée.
      const facesConnector=connectors.some(c=>{
        const w=new THREE.Vector3(...c.position).applyMatrix4(object.matrixWorld);
        if(w.distanceTo(hit.point)>FLANK_RADIUS)return false;
        return new THREE.Vector3(...c.axis).transformDirection(object.matrixWorld).normalize().dot(n)>.7;
      });
      if(Math.abs(n.y)<.5&&!facesConnector){
        const nearConnector=connectors.some(c=>new THREE.Vector3(...c.position).applyMatrix4(object.matrixWorld).distanceTo(hit.point)<.45);
        if(!nearConnector){
          // Flanc visé : un creux (dessous d'une plaque) ou un tenon peut se trouver juste à côté du point touché.
          // On garde donc la pièce comme cible ; chooseCandidate() retombe sur la pose au sol si rien de compatible n'est proche.
          const fallback=sideTarget(hit.point,n,'terrain');
          // Pièce en mouvement : le repli la poserait au sol, loin sous elle (les pièces dynamiques ne comptent pas comme appui). Rien de sensé à proposer.
          if(dynamicObjects.has(object)&&fallback.hit.point.y<hit.point.y-1.5)return null;
          const near=connectors
            .map(c=>({connector:c,position:new THREE.Vector3(...c.position).applyMatrix4(object.matrixWorld)}))
            .filter(r=>r.position.distanceTo(hit.point)<=FLANK_RADIUS)
            .sort((a,b)=>a.position.distanceToSquared(hit.point)-b.position.distanceToSquared(hit.point));
          if(!near.length)return fallback;
          return {hit,object,connectors:near,kind:'part',point:hit.point,flank:true,sideFallback:fallback};
        }
      }
    }
    const targetConnectors=connectors
      .map(c=>({connector:c,position:new THREE.Vector3(...c.position).applyMatrix4(object.matrixWorld)}))
      .sort((a,b)=>
        a.position.distanceToSquared(hit.point)-
        b.position.distanceToSquared(hit.point)
      );

    return {
      hit,
      object,
      connectors:targetConnectors,
      kind:'part',
      point:hit.point
    };
  }

  // ---------- Pose exacte sur le sol ----------
  // Les boîtes de collision tolèrent un léger enfoncement (≈ 0,04) et la physique de chute laisse la pièce un peu enfoncée au repos :
  // on remonte donc la pièce de la profondeur exacte dont elle pénètre le relief ou une brique du monde, comme une pièce emboîtée.
  const GROUND_SNAP_MAX=.12;   // au-delà, ce n'est plus un enfoncement mais un mur / une marche : on n'y touche pas
  function axisAligned(object){   // rotation par quarts de tour : l'AABB d'une boîte est alors exacte
    object.updateMatrixWorld(true);
    const e=object.matrixWorld.elements;
    for(let c=0;c<3;c++){
      if(Math.max(Math.abs(e[c*4]),Math.abs(e[c*4+1]),Math.abs(e[c*4+2]))<.9995)return false;
    }
    return true;
  }
  function sinkDepth(object,cap){
    let need=0;
    const boxes=worldBoxes(object),info=seatInfo(object,boxes),hung=new Set(info.hangBoxes);
    for(const box of boxes){
      if(hung.has(box))continue;   // partie voisine sous la zone de contact : ne soulève pas la pièce
      const t=terrainTop(box.min.x,box.min.z,box.max.x,box.max.z)-box.min.y;
      if(t>need&&t<=cap)need=t;
      if(typeof bricksNear!=='function')continue;
      const x0=box.min.x+EPS,x1=box.max.x-EPS,z0=box.min.z+EPS,z1=box.max.z-EPS;
      if(x1<=x0||z1<=z0)continue;
      for(const b of bricksNear(x0,z0,x1,z1)){
        if(x1<=b.x-b.w/2||x0>=b.x+b.w/2||z1<=b.z-b.d/2||z0>=b.z+b.d/2)continue;
        const d=b.y+b.h-box.min.y;
        if(d>need&&d<=cap)need=d;
      }
    }
    return need;
  }
  function settleOnGround(object){
    if(!object||!axisAligned(object))return 0;
    const need=sinkDepth(object,GROUND_SNAP_MAX);
    if(need>.0005){object.position.y+=need;object.updateMatrixWorld(true);}
    return need;
  }
  // Atterrissage d'un assemblage (corps rigide au repos) : les points d'appui sont testés contre le monde (relief, briques,
  // pièces posées hors assemblage) et l'ensemble est remonté, d'un bloc, de la pénétration maximale.
  function restExactly(members){
    const objects=members.filter(o=>o&&o.parent===scene);
    if(!objects.length)return;
    const set=new Set(objects);
    const world=makeWorld(gridOfBoxes([...placed.values()].filter(o=>o.parent===scene&&!dynamicObjects.has(o)&&!set.has(o))));
    const points=[];
    objects.forEach(o=>{o.updateMatrixWorld(true);samplePoints(o).forEach(p=>points.push(p.clone().applyMatrix4(o.matrixWorld)));});
    let total=0;
    for(let pass=0;pass<4;pass++){
      let pen=0;
      for(const p of points){
        const c=world.contact(p.x,p.y+total,p.z,.1);
        if(c&&c.ny>.5&&c.gap<0&&-c.gap>pen)pen=-c.gap;
      }
      if(pen<.0005)break;
      total=Math.min(GROUND_SNAP_MAX,total+pen);
      if(total>=GROUND_SNAP_MAX)break;
    }
    if(total<=.0005)return;
    objects.forEach(o=>{o.position.y+=total;o.updateMatrixWorld(true);placedCollisionData.delete(o);});
  }

  // Soulève une pièce posée sur le relief pour qu'elle repose sur la case la PLUS HAUTE de son empreinte
  // (avant, un 4x10 était refusé dès que le sol n'était pas plat).
  function liftAboveTerrain(ghostObject,context){
    const boxes=worldBoxes(ghostObject);
    let need=0,needSeat=0;
    const seat=seatInfo(ghostObject,boxes),hung=seat.hang?new Set(seat.hangBoxes):null;
    for(const box of boxes){
      const n=terrainHeightForBox(box,context.terrainCache)-box.min.y;
      need=Math.max(need,n);
      if(!hung||!hung.has(box))needSeat=Math.max(needSeat,n);
    }
    // Pièce à partie basse déportée (équerre « Down » 99781…) : si c'est ELLE seule qui force la remontée (son voile descend sous le
    // relief, à côté de la colonne des tenons), remonter la pièce la décollerait du tenon visé et la ferait flotter. Ce n'est pas
    // un relief irrégulier sous l'appui : la pose emboîtée est impossible ici, on la refuse au lieu de la déplacer.
    if(hung&&need>needSeat+(seat.slack||0)+.02){rejectReason='partie basse sous le relief';return false;}
    if(hung)need=needSeat;
    if(need>PHYSICS.maxLift)return false;
    if(need>.0005){ghostObject.position.y+=need;ghostObject.updateMatrixWorld(true);}
    return true;
  }

  // Face visée sur une pièce déjà posée : si un connecteur est tout près du point touché (on vise un tenon,
  // dont le flanc est vertical), son axe fait foi ; sinon, la normale de la surface touchée.
  // ---------- Interstices entre 4 tenons (1x1 round plate, tuiles rondes…) ----------
  // Un creux rond (dessous d'une pièce ronde) s'emboîte aussi au CENTRE d'un carré de 4 tenons. Ces points sont déduits des tenons
  // de la pièce visée (ou de ses voisines) : aucun connecteur à ajouter au catalogue.
  // Corrections par rapport à la première version :
  //  - le connecteur virtuel reste un TENON SORTANT (`stud` / `output`), comme celui du terrain : converti en `socket` / `input`, il n'était plus
  //    compatible avec le creux de la pièce ronde (canConnect : deux « input ») et tombait dans le filtre compatibleParents ;
  //  - rayon / diamètre / profondeur en unités du jeu (interstitialStuds travaille en LDU : 6 au lieu de 0,3 → rayon refusé par canConnect) ;
  //  - le point est ramené à la BASE des tenons (plan du dessus de la plaque) avec une profondeur nulle : la pièce ronde repose sur la plaque,
  //    elle ne s'enfonce pas de 4 LDU dans son corps (le sommet du tenon est à 4 LDU au-dessus) ;
  //  - repère correct : calcul dans le repère de CHAQUE pièce (rotation quelconque) puis, quand la cible compte plusieurs pièces (tenons
  //    voisins, voir neighbourTarget), dans le repère du monde pour les carrés à cheval sur deux plaques ;
  //  - la règle « paire de tenons » de interstitialStuds() est ignorée : le milieu de deux tenons voisins est sur leur arête, pas au centre d'un carré.
  const GAP_STUD_RADIUS=6,GAP_STUD_HEIGHT=4,GAP_DEDUPE=.15;
  function virtualGapRecords(target){
    const invLdu=1/LDRAW_SCALE,owners=new Map(),out=[],seen=[];
    (target.connectors||[]).forEach(entry=>{
      const k=entry.connector,object=entry.object||target.object;
      if(!k||!object||k.type!=='stud'||k.role!=='output'||k.rod||k.interstice||k.virtual||Math.abs(k.radius*invLdu-GAP_STUD_RADIUS)>.5)return;
      let list=owners.get(object);if(!list)owners.set(object,list=[]);
      if(!list.includes(k))list.push(k);
    });
    if(!owners.size)return out;
    // position / axe : repère local de `object`, unités du jeu ; depthLdu : plus petite hauteur des 4 tenons (LDU).
    const add=(object,position,axis,up,depthLdu)=>{
      const height=depthLdu>=1?depthLdu:GAP_STUD_HEIGHT;
      const connector={name:'stud-interstice',type:'stud',role:'output',
        position:position.clone().addScaledVector(axis,-height*LDRAW_SCALE).toArray(),axis:axis.toArray(),up:up.toArray(),
        radius:GAP_STUD_RADIUS*LDRAW_SCALE,diameter:2*GAP_STUD_RADIUS*LDRAW_SCALE,depth:0,confidence:0,interstice:true,virtual:true};
      const record={...worldConnector(object,connector),object};
      if(seen.some(p=>p.distanceToSquared(record.position)<GAP_DEDUPE*GAP_DEDUPE))return;
      seen.push(record.position);out.push(record);
    };
    const squares=list=>BrickConnectors.interstitialStuds(list).filter(v=>!/pair/.test(v.name));
    // 1) Chaque pièce dans son propre repère.
    owners.forEach((studs,object)=>{
      const ldu=studs.map(k=>({...k,position:k.position.map(v=>v*invLdu),radius:k.radius*invLdu,depth:(k.depth||0)*invLdu}));
      squares(ldu).forEach(v=>add(object,new THREE.Vector3(...v.position).multiplyScalar(LDRAW_SCALE),new THREE.Vector3(...v.axis),new THREE.Vector3(...v.up),v.depth));
    });
    // 2) Carrés à cheval sur plusieurs pièces : repère du monde (tenons alignés sur les axes du monde, le cas des pièces posées par quarts de tour).
    if(owners.size>1){
      const world=[];
      owners.forEach((studs,object)=>studs.forEach(k=>{
        const w=worldConnector(object,k);
        world.push({...k,position:w.position.clone().multiplyScalar(invLdu).toArray(),axis:w.axis.toArray(),radius:k.radius*invLdu,depth:(k.depth||0)*invLdu,owner:object});
      }));
      squares(world).forEach(v=>{
        let best=null,bestDistance=Infinity;
        world.forEach(s=>{const d=s.position.reduce((sum,x,i)=>sum+(x-v.position[i])*(x-v.position[i]),0);if(d<bestDistance){bestDistance=d;best=s;}});
        if(!best)return;
        const object=best.owner;object.updateWorldMatrix(true,false);
        const inverse=object.matrixWorld.clone().invert();
        add(object,new THREE.Vector3(...v.position).multiplyScalar(LDRAW_SCALE).applyMatrix4(inverse),
          new THREE.Vector3(...v.axis).transformDirection(inverse),new THREE.Vector3(...best.up),v.depth);
      });
    }
    return out;
  }

  function aimedFace(target,records,aim){
    let nearest=null,best=.6;
    records.forEach(r=>{const d=r.position.distanceTo(aim);if(d<best){best=d;nearest=r;}});
    if(nearest)return nearest.axis.clone();
    const hit=target.hit;
    if(hit&&hit.face&&hit.object)return hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
    return null;
  }

  // Résultat : une pose valide, ou une pose « bloquée » ({blocked:true, reason}) = emboîtement géométriquement possible mais
  // gêné par quelque chose (joueur, relief, brique, autre pièce) : le fantôme est alors affiché plus foncé et non posable.
  // Distance (en tenons) autour d'un point visé sur un flanc dans laquelle on cherche un connecteur libre.
  const FLANK_RADIUS=1.8;

  // Visée d'un flanc de pièce : on cherche d'abord un emboîtement avec les connecteurs proches du point visé (toutes faces confondues :
  // dessous d'une plaque, tenon voisin…). S'il n'y en a pas de compatible ou de posable, on retombe sur l'ancienne pose à côté, au sol.
  // Ancrage sur un tenon VOISIN : quand le curseur est sur une surface lisse (tuile) ou sur une pièce sans connecteur compatible, aucun
  // emboîtement n'était proposé, car seuls les connecteurs de la pièce visée étaient essayés. Or une pièce peut ne tenir que par UN tenon
  // (le coin d'une plate 2x2 corner sur un tenon, le reste posé sur des tuiles lisses). On cherche donc, autour du curseur, les connecteurs
  // tournés vers la face visée de TOUTES les pièces posées voisines, et on les essaie comme parents. La pose n'est retenue que si elle est
  // réellement emboîtée, sans collision, et si la pièce recouvre le point visé ; sinon l'ancien comportement (pose libre) reste inchangé.
  const NEIGHBOUR_ANCHOR_MAX=2.5;   // rayon maximal de recherche, en tenons
  function neighbourTarget(target,ghostObject){
    if(!target||target.kind!=='part'||!target.object||!target.hit||!target.hit.face||!target.hit.object)return null;
    const normal=target.hit.face.normal.clone().transformDirection(target.hit.object.matrixWorld).normalize();
    if(normal.y<.5)return null;                                   // surface supérieure seulement
    const aim=(target.point||target.hit.point).clone();
    let radius=1.5;
    try{
      const size=boundsOf(worldBoxes(ghostObject)).getSize(new THREE.Vector3());
      radius=Math.min(NEIGHBOUR_ANCHOR_MAX,Math.max(1.2,Math.hypot(size.x,size.z)/2+.5));
    }catch(_){}
    const list=[];
    placed.forEach(object=>{
      if(object===ghostObject||(dynamicObjects.has(object)&&object!==target.object))return;
      let data;try{data=placedDataFor(object);}catch(_){return;}
      if(!data||!data.bounds||data.bounds.isEmpty()||!data.bounds.clone().expandByScalar(radius).containsPoint(aim))return;
      cachedConnectorRecords(object).forEach(r=>{
        const c=r.connector;
        if(c.rod||c.hole||r.axis.dot(normal)<.7)return;
        if(Math.abs(r.position.y-aim.y)>1.5)return;              // même niveau que la surface visée (un tenon sort de ~0,2 au-dessus)
        if(Math.hypot(r.position.x-aim.x,r.position.z-aim.z)>radius)return;
        list.push({connector:c,position:r.position,object});
      });
    });
    if(!list.length)return null;
    list.sort((a,b)=>a.position.distanceToSquared(aim)-b.position.distanceToSquared(aim));
    return {...target,connectors:list.slice(0,32),flank:false,neighbour:true};
  }

  // ---------- Accroche intelligente d'un assemblage ----------
  // Un assemblage importé est rigide, mais son fantôme n'avait pour ancrage que sa PREMIÈRE pièce : viser une pince du châssis avec un morceau dont la
  // première pièce n'a ni barre ni pince ne proposait donc rien. Ici, quand le curseur frôle une barre / pince / axe / trou, chaque pièce de l'assemblage
  // qui a un connecteur compatible est essayée comme ancrage ; pour chaque pose, on compte les liaisons de TOUTES les pièces (deux barres côte à côte dans
  // deux pinces côte à côte = 2 liaisons) et on garde la pose qui en engage le plus. L'assemblage entier suit la pose retenue.
  // Budget de la recherche d'accroche du fantôme (par image) : au-delà, on abandonne (fantôme foncé « recherche trop longue ») au lieu de figer le jeu
  // plusieurs secondes (journal : « updateGhost lent : 9645 ms »). collides() lève SEARCH_TIMEOUT une fois l'échéance dépassée.
  const CANDIDATE_BUDGET_MS=900,SEARCH_TIMEOUT={searchTimeout:true};let searchDeadline=Infinity;
  const PIN_SHARED_CLEARANCE=.2;   // marge supplémentaire par côté (1 voxel de 4 LDU) entre le fantôme et une pièce posée qui est enfilée sur le MÊME pion que lui
  const ASSEMBLY_CLEARANCE=.12;   // par côté, en unités du jeu (~2,4 LDU) : les boîtes de collision voxelisées (pas de 4 LDU) débordent de la vraie surface
  const ASSEMBLY_SNAP_BUDGET_MS=60,ASSEMBLY_SNAP_MAX_ANCHORS=6;   // au-delà, on garde le meilleur résultat déjà trouvé : le fantôme ne doit jamais figer le jeu
  // ---------- Réglage manuel sur une barre / un axe ----------
  // Le jeu déduisait seul le point de coulissement et le quart de tour autour de la barre. Molette = coulisser le fantôme le long de la barre (ou de l'axe) ;
  // Maj + molette = le tourner autour. Le réglage s'ajoute à la pose déduite et appartient à UNE droite (clé géométrique : il ne suit pas la pince visée si
  // plusieurs pinces empilées tiennent la même barre) ; il disparaît quand on change de droite, de pièce, ou qu'on pose.
  const WHEEL_SLIDE_STEP=.5,WHEEL_MANUAL_RANGE=8;
  function canonicalAxis(axis){
    const d=axis.clone().normalize();
    if(d.x<-1e-6||(Math.abs(d.x)<1e-6&&(d.y<-1e-6||(Math.abs(d.y)<1e-6&&d.z<0))))d.negate();
    return d;
  }
  function lineKeyOf(position,axis){
    const d=canonicalAxis(axis),p=position.clone().addScaledVector(d,-position.dot(d));
    return [d.x,d.y,d.z,p.x,p.y,p.z].map(v=>Math.round(v*20)).join(',');
  }
  // Réglage applicable à la droite (position, axe) ; null si aucun.
  function manualFor(position,axis){
    if(!manualSlide.key||(!manualSlide.offset&&!manualSlide.angle))return null;
    if(manualSlide.revision!==placementRevision||lineKeyOf(position,axis)!==manualSlide.key)return null;   // tout changement du monde (pose, retrait, déplacement) annule le réglage
    return {dir:canonicalAxis(axis),point:position.clone(),offset:manualSlide.offset,angle:manualSlide.angle};
  }
  function applyManualRotation(object,man){
    if(!man||!man.angle)return;
    const q=new THREE.Quaternion().setFromAxisAngle(man.dir,man.angle);
    object.position.sub(man.point).applyQuaternion(q).add(man.point);
    object.quaternion.premultiply(q);
    object.updateMatrix();object.updateMatrixWorld(true);
  }
  // Matrice monde du réglage (rotation autour de la droite puis translation le long de celle-ci).
  function manualMatrix(man){
    const rotation=new THREE.Matrix4().makeTranslation(man.point.x,man.point.y,man.point.z)
      .multiply(new THREE.Matrix4().makeRotationAxis(man.dir,man.angle))
      .multiply(new THREE.Matrix4().makeTranslation(-man.point.x,-man.point.y,-man.point.z));
    return new THREE.Matrix4().makeTranslation(man.dir.x*man.offset,man.dir.y*man.offset,man.dir.z*man.offset).multiply(rotation);
  }
  // Réglage manuel d'une charnière sur le fantôme : rotation autour de l'axe de charnière (centre = `position`), appliquée APRÈS la pose à plat. Annulé par tout changement du monde.
  function hingeManualFor(position,hingeAxis){
    if(!hingeAxis||!manualHinge.key||!manualHinge.angle||manualHinge.revision!==placementRevision||lineKeyOf(position,hingeAxis)!==manualHinge.key)return null;
    return {dir:canonicalAxis(hingeAxis),point:position.clone(),offset:0,angle:manualHinge.angle};
  }
  const resetManual=()=>{manualHinge={key:'',angle:0,revision:-1};manualSlide={key:'',offset:0,angle:0};manualBall={key:'',quat:null,revision:-1};};
  // Réglage manuel d'une rotule sur le fantôme : quaternion MONDE appliqué autour du centre de la boule, APRÈS la pose neutre (col dans l'axe de l'ouverture).
  // Comme pour manualSlide, tout changement du monde (placementRevision) l'annule.
  function ballKeyOf(p){return [p.x,p.y,p.z].map(v=>Math.round(v*20)).join(',');}
  function ballManualFor(center){
    if(!manualBall.key||!manualBall.quat||manualBall.revision!==placementRevision||manualBall.key!==ballKeyOf(center))return null;
    return {center:center.clone(),quat:manualBall.quat.clone()};
  }
  function applyBallManual(object,man){
    if(!man||!man.quat)return;
    object.position.sub(man.center).applyQuaternion(man.quat).add(man.center);
    object.quaternion.premultiply(man.quat);
    object.updateMatrix();object.updateMatrixWorld(true);
  }
  const isGripLike=c=>!!(c.rod||c.hole||((c.type==='bar'||c.type==='clip')&&!c.hollow));
  // « Vraie » prise : une barre assez longue pour être serrée par une pince (une poignée, un axe), pas un simple tube / un bout de tenon de 4 LDU sous une plaque.
  // Un assemblage en compte des dizaines (78 dans le tien) : sans ce tri, la pièce d'accroche choisie était une plaque quelconque et la recherche épuisait son
  // temps sur elles avant d'atteindre les poignées.
  const GRIP_MIN_LEN=.45;
  const gripLen=c=>(c.depth||0)*(c.mid?2:1);
  const isStrongGrip=c=>!!(c.rod||c.hole||(c.type==='clip'&&!c.hollow)||(c.type==='bar'&&!c.hollow&&gripLen(c)>=GRIP_MIN_LEN));
  let assemblyStrong=false;   // vrai quand l'assemblage a de vraies prises : seules celles-ci servent d'ancre et comptent comme liaison
  const gripOk=c=>assemblyStrong?isStrongGrip(c):isGripLike(c);
  const memberOn=m=>assemblyStrong?m.strong:m.special;
  function assemblyMembers(){
    if(!pendingAssembly||!ghost||!assemblyGhosts.length)return null;
    const c=assemblyMembersCache;
    if(c&&c.ghost===ghost&&c.spec===pendingAssembly&&c.ghosts.length===assemblyGhosts.length&&c.ghosts.every((o,i)=>o===assemblyGhosts[i].object))return c.members;
    const list=[{object:ghost,spec:pendingAssembly[0]}].concat(assemblyGhosts.map(e=>({object:e.object,spec:e.spec})));
    const members=list.map((m,index)=>{
      const specMatrix=new THREE.Matrix4().fromArray(m.spec.matrix);
      return {index,object:m.object,specMatrix,specInverse:specMatrix.clone().invert(),special:(m.object.userData.partConnectors||[]).some(isGripLike),strong:(m.object.userData.partConnectors||[]).some(isStrongGrip)};
    });
    assemblyMembersCache={ghost,spec:pendingAssembly,ghosts:assemblyGhosts.map(e=>e.object),members};
    return members;
  }
  // Place chaque pièce de l'assemblage comme si la pièce `anchor` était à la matrice monde `anchorWorld`.
  function poseAssembly(members,anchor,anchorWorld,only){
    const T=anchorWorld.clone().multiply(anchor.specInverse),m4=new THREE.Matrix4();
    members.forEach(m=>{
      if(only&&!only(m))return;
      m4.multiplyMatrices(T,m.specMatrix).decompose(m.object.position,m.object.quaternion,m.object.scale);
      m.object.updateMatrix();m.object.updateMatrixWorld(true);
    });
  }
  // Liaisons barre / pince / axe / trou de la pièce `obj` avec `targets` (connecteurs barre / pince / axe / trou des pièces posées proches, indexés une fois par
  // appel) ; `used` : un connecteur posé ne sert qu'une fois.
  function specialLinks(obj,targets,used){
    let n=0;
    for(const c of connectorRecords(obj)){
      const cc=c.connector;if(!gripOk(cc))continue;
      for(const r of targets){
        if(r.object===obj||used.has(r))continue;
        const rc=r.connector;let linked=false;
        if(cc.rod||cc.hole){
          if(!((cc.rod&&rc.hole)||(cc.hole&&rc.rod)))continue;
          linked=cc.rod?slideEngaged(c,r):slideEngaged(r,c);
        }else{
          if(r.position.distanceToSquared(c.position)>144)continue;   // pince et barre à plus de 12 unités : aucune chance de se saisir
          linked=recordsLinked(r,c,LINK_FLOOR,LINK_PAD);
        }
        if(linked){used.add(r);n++;break;}
      }
    }
    return n;
  }
  // Appelée par chooseCandidateCore à chaque pose essayée (le fantôme d'ancrage y est déjà placé) : liaisons des AUTRES pièces de l'assemblage à cette pose.
  function assemblyExtraLinks(poseObject,key){
    const ctx=assemblyCtx;
    if(ctx.cache.has(key))return ctx.cache.get(key);
    if(performance.now()>ctx.deadline)return 0;   // budget dépassé : on n'affine plus (la pose reste valable, seulement sans bonus)
    poseObject.updateMatrixWorld(true);
    const anchor=ctx.members[ctx.part];
    poseAssembly(ctx.members,anchor,poseObject.matrixWorld,m=>memberOn(m)&&m.index!==ctx.part);
    const used=new Set();let total=0;
    for(const m of ctx.members)if(memberOn(m)&&m.index!==ctx.part)total+=specialLinks(m.object,ctx.targets,used);
    ctx.cache.set(key,total);
    return total;
  }
  // Recherche exhaustive et déterministe des poses « barres de l'assemblage dans les pinces visées » (voir chooseAssemblyGripCandidate pour le choix).
  function searchAssemblyGrips(target,members,gripParents,anchors,targets,aim){
    const poses=[],seenPose=new Set();
    for(const parent of gripParents){
      for(const anchor of anchors){
        const seenLine=new Set();
        for(const child of anchor.object.userData.partConnectors||[]){
          if(!BrickConnectors.canConnect(parent.connector,child)||!isGripPair(parent.connector,child)||!gripOk(child))continue;
          const line=child.position.map(v=>v.toFixed(3)).join(',');
          if(seenLine.has(line))continue;seenLine.add(line);   // les deux moitiés d'une même barre : une seule suffit (le retournement couvre l'autre sens)
          for(let roll=0;roll<4;roll++)for(let flip=0;flip<2;flip++){
            BrickConnectors.connect(parent.object,parent.connector,anchor.object,child,roll,!!flip);
            const plan=slidePlan(parent,child,anchor.object,aim);
            if(!plan)continue;
            for(const variant of plan.variants.slice(0,3)){
              anchor.object.position.addScaledVector(plan.n,variant.delta);anchor.object.updateMatrixWorld(true);
              const world=anchor.object.matrixWorld.clone(),key=anchor.index+'|'+world.elements.map(v=>Math.round(v*50)).join(',');
              if(!seenPose.has(key)){
                seenPose.add(key);
                poseAssembly(members,anchor,world,memberOn);
                const used=new Set();let links=0;
                for(const m of members)if(memberOn(m))links+=specialLinks(m.object,targets,used);
                if(links>0)poses.push({anchor,parent,child,roll,flip:!!flip,world,links,len:gripLen(child),penalty:variant.penalty+(parent.aimDistance||0)});
              }
              anchor.object.position.addScaledVector(plan.n,-variant.delta);anchor.object.updateMatrixWorld(true);
            }
          }
        }
      }
    }
    if(!poses.length)return null;
    poses.sort((a,b)=>(b.links-a.links)||(b.len-a.len)||(a.penalty-b.penalty)||(a.anchor.index-b.anchor.index));
    // Orientations distinctes de l'assemblage, de la plus à la moins liée. Comme une main gauche ou droite sur une barre : la même prise existe en miroir
    // (bout pour bout), et on peut aussi faire pivoter l'assemblage autour de la barre. Ordre : toutes les orientations qui engagent le plus de liaisons (ici
    // les deux barres dans les deux pinces), puis celles qui n'en engagent qu'une (pivot autour d'une seule barre), etc.
    // Dans chaque niveau : [naturelle, retournée bout pour bout, tournée autour de la barre, sa retournée, …] ; R passe de l'une à sa retournée (±1), V saute
    // d'une paire à la suivante.
    const maxLinks=poses[0].links;
    let order=[],lead=null,leadInverse=null,axis=null;
    const levels=new Map();
    for(const pose of poses){let l=levels.get(pose.links);if(!l)levels.set(pose.links,l=new Map());
      pose.q=new THREE.Quaternion().setFromRotationMatrix(pose.world);
      const key=quatKey(pose.q);let g=l.get(key);if(!g)l.set(key,g={q:pose.q,poses:[],links:pose.links});g.poses.push(pose);}
    const aroundAxis=(rel,n)=>{const a=2*Math.atan2(rel.x*n.x+rel.y*n.y+rel.z*n.z,rel.w),m=((a%(2*Math.PI))+2*Math.PI)%(2*Math.PI);return m>6.2?0:m;};
    const seenOrientation=new Set(),minLinks=Math.max(1,Math.ceil(maxLinks/2));   // en dessous de la moitié des liaisons max : poses parasites (une barre qui frôle une pince)
    for(const linksLevel of [...levels.keys()].filter(l=>l>=minLinks).sort((a,b)=>b-a)){
      const groups=[...levels.get(linksLevel).values()].filter(g=>{const k=quatKey(g.q);if(seenOrientation.has(k))return false;seenOrientation.add(k);return true;});   // une orientation n'apparaît qu'une fois, à son meilleur niveau
      if(!groups.length)continue;
      if(!lead){lead=groups[0];leadInverse=lead.q.clone().invert();axis=lead.poses[0].parent.axis.clone().normalize();}
      // classe 0 : même sens le long de la barre que la pose de tête (rotation autour de la barre) ; classe 1 : retournée bout pour bout
      const same=[],flipped=[];
      groups.forEach(g=>{
        const rel=g.q.clone().multiply(leadInverse),sn=Math.hypot(rel.x,rel.y,rel.z),along=sn>1e-6?Math.abs(rel.x*axis.x+rel.y*axis.y+rel.z*axis.z)/sn:1;
        (sn<.1||along>.9?same:flipped).push(g);   // rotation autour de la barre (ou identique) = même sens ; sinon : retournée
      });
      same.forEach(g=>{g.angle=aroundAxis(g.q.clone().multiply(leadInverse),axis);});
      same.sort((a,b)=>a.angle-b.angle);
      if(flipped.length){
        const ref=flipped[0],refInverse=ref.q.clone().invert();
        flipped.forEach(g=>{g.angle=aroundAxis(g.q.clone().multiply(refInverse),axis);});
        flipped.sort((a,b)=>a.angle-b.angle);
      }
      for(let i=0;i<Math.max(same.length,flipped.length);i++){
        // chaque paire occupe deux places consécutives : si un côté manque, l'autre le remplace (la paire reste alignée sur R)
        order.push(same[i]||flipped[i],flipped[i]||same[i]);
      }
    }
    order=order.slice(0,32);
    return {poses,order,maxLinks,pairs:order.length/2};
  }
  // Cas le plus courant, résolu directement (sans passer par toute la machinerie de chooseCandidateCore) : des barres de l'assemblage dans des pinces posées.
  // Pour chaque pince visée × chaque barre de l'assemblage × chaque quart de tour / retournement, connect() pose la barre dans la pince, slidePlan() la cale
  // le long de l'axe, puis on compte les barres de TOUT l'assemblage prises dans une pince. On essaie ensuite les poses de la plus liée à la moins liée
  // jusqu'à en trouver une qui ne traverse rien ; sinon la meilleure est montrée en foncé avec sa raison.
  function chooseAssemblyGripCandidate(target,members,parents,anchors,targets,deadline){
    const aim=(target.point||target.hit.point).clone();
    const gripParents=parents.filter(p=>p.connector.type==='clip'||p.connector.type==='bar').slice(0,4);
    if(!gripParents.length)return null;
    // Le résultat de la recherche ne dépend que de la scène, des pinces visées et de la visée (au quart d'unité) : R / V ne changent que le CHOIX parmi ses
    // orientations, pas la recherche. Sans cela, le budget de temps tronquait la recherche à des endroits différents d'une image à l'autre : le nombre
    // d'orientations variait, et l'orientation choisie par R retombait sur la première dès l'image suivante.
    const signature=[placementRevision,members[0].object.uuid,members.length,aim.toArray().map(v=>Math.round(v*4)).join(','),
      gripParents.map(p=>(p.object.uuid||'')+':'+p.connector.type+':'+p.position.toArray().map(v=>v.toFixed(2)).join(',')).join(';')].join('|');
    let solved=assemblyGripCache&&assemblyGripCache.signature===signature?assemblyGripCache.solved:undefined;
    if(solved===undefined){
      solved=searchAssemblyGrips(target,members,gripParents,anchors,targets,aim);
      assemblyGripCache={signature,solved};
    }
    if(!solved)return null;
    const poses=solved.poses;
    const context=createCollisionContext();
    context.clearance=ASSEMBLY_CLEARANCE;
    // Réglage manuel (molette / Maj + molette) : appliqué à la pose retenue, autour / le long de la barre visée.
    const worldOf=pose=>{const man=manualFor(pose.parent.position,pose.parent.axis);return man?manualMatrix(man).multiply(pose.world):pose.world;};
    const make=(pose,blocked,reason)=>{
      poseAssembly(members,pose.anchor,worldOf(pose));
      ghost.updateMatrixWorld(true);
      const cand={parent:pose.parent.connector,child:pose.child,turn:pose.roll,slide:true,flip:pose.flip,collisionContext:context,
        usedTarget:pose.parent.object!==target.object?{...target,object:pose.parent.object,connector:pose.parent.connector}:undefined,
        smartAssembly:true,assemblyPart:pose.anchor.index,assemblyLinks:pose.links};
      if(blocked){cand.blocked=true;cand.reason=reason;}
      return cand;
    };
    const order=solved.order,maxLinks=solved.maxLinks;
    const count=order.length,start=(((gripFlipStep&1)+2*variantStep)%count+count)%count;
    // Choix explicite du joueur (R / V) : on montre exactement l'orientation demandée, en foncé avec sa raison si elle traverse quelque chose, pour qu'il voie
    // toutes les possibilités. Sans choix : la première orientation libre (la plus liée d'abord).
    const explicit=(gripFlipStep&1)||variantStep!==0;
    let firstBlocked=null;
    const limit=performance.now()+ASSEMBLY_SNAP_BUDGET_MS;
    for(let t=0;t<count;t++){
      const index=(start+t)%count;
      for(const pose of order[index].poses.slice(0,3)){
        poseAssembly(members,pose.anchor,worldOf(pose));
        rejectReason='';
        if(!wholeAssemblyCollides(context))return finishSmart(make(pose,false),pose,{index,count,start});
        if(!firstBlocked)firstBlocked={pose,reason:rejectReason||'collision',index};
      }
      if(explicit||(firstBlocked&&performance.now()>limit))break;
    }
    return finishSmart(make(firstBlocked.pose,true,firstBlocked.reason),firstBlocked.pose,{index:firstBlocked.index,count,start});
  }

  function finishSmart(cand,pose,orientation){
    const pairs=orientation?Math.max(1,Math.round(orientation.count/2)):1;
    const manualText=manualFor(pose.parent.position,pose.parent.axis)?' · réglage manuel : '+manualSlide.offset.toFixed(1)+' tenon(s), '+Math.round(manualSlide.angle*180/Math.PI)+'°':'';
    const where=orientation&&orientation.count>2?' · orientation '+(Math.floor(orientation.index/2)+1)+'/'+pairs+(orientation.index%2?' (retournée)':'')+' · R : retourner · V : tourner autour de la barre':' · une seule orientation possible';
    assemblyDiag=cand.blocked?'Accroche par la pièce n° '+(pose.anchor.index+1)+' ('+pose.links+' liaison(s)) : pose impossible ('+(cand.reason||'collision')+')'+(orientation&&orientation.count>2?' · orientation '+(Math.floor(orientation.index/2)+1)+'/'+pairs+(orientation.index%2?' (retournée)':'')+' · R : retourner · V : autres':'')+manualText
      :'Accroche d\u2019assemblage : pièce n° '+(pose.anchor.index+1)+' · '+pose.links+' liaison(s)'+where+manualText;
    if(debugOn){const text='accroche d\u2019assemblage (barres / pinces) par la pièce n° '+(pose.anchor.index+1)+' : '+pose.links+' liaison(s)'+where+(cand.blocked?' — bloquée : '+cand.reason:'');if(text!==lastLogged){lastLogged=text;console.info('[Construction] '+text);}}
    return cand;
  }
  const sumConnectors=list=>{
    const m={};
    list.forEach(c=>{const k=c.type+'/'+c.role+(c.hollow?'/creux':'')+(c.rod?'/axe':'')+(c.hole?'/trou':'');m[k]=(m[k]||0)+1;});
    return Object.keys(m).map(k=>k+'\u00d7'+m[k]).join(' ')||'aucun';
  };
  // ---------- Zone visée : quelle FAMILLE de connexion le joueur désigne-t-il ? ----------
  // Une pièce peut offrir des tenons, des pinces, des axes / trous, des rotules… La famille dont un connecteur est le plus près du curseur
  // (distance rapportée à la taille de sa zone) l'emporte ; les autres ne sont pas proposées. Valeurs à ajuster au ressenti.
  const ZONE_RADIUS={tenon:.45,pince:.35,axe:.45,rotule:.45,charniere:.5,roue:.8};
  const ZONE_KEEP=.8;   // < 1 : la famille déjà affichée est un peu favorisée, pour éviter le clignotement à la frontière
  let zoneMemory={owner:null,family:null};
  function zoneFamily(parent,child){
    if(isBallPair(parent,child))return 'rotule';
    if(isHingePair(parent,child))return 'charniere';
    if(isSlidePair(parent,child))return 'axe';
    if(isGripPair(parent,child))return 'pince';
    return /^(wpin|whole|tyre|rim)$/.test(parent.type)?'roue':'tenon';
  }
  // `record` : connecteur support en repère monde. Score 0 = pile dessus, 1 = au bord de sa zone.
  function zoneScore(record,family,target,aim){
    if(family==='tenon'&&target.kind!=='part')return 1;   // sol / brique : neutre, une barre réellement frôlée passe devant
    const c=record.connector,a=record.position;let b=a;
    if((family==='pince'||family==='axe')&&c.depth>0)b=a.clone().addScaledVector(record.axis,-c.depth);
    else if(family==='tenon'&&c.role==='output')b=a.clone().addScaledVector(record.axis,.2);
    const ab=b.clone().sub(a),len2=ab.lengthSq();
    const t=len2>1e-9?Math.max(0,Math.min(1,aim.clone().sub(a).dot(ab)/len2)):0;
    let distance=a.clone().addScaledVector(ab,t).distanceTo(aim);
    // Pince, axe, rotule : parties fines ou creuses, que le rayon peut viser sans les toucher (mais jamais à travers la pièce).
    if(aimRay&&family!=='tenon'&&family!=='roue'){
      const near=raySegmentDistance(aimRay,a,b);
      if(near.lambda<=aimHitDistance+.15)distance=Math.min(distance,near.distance);
    }
    return distance/ZONE_RADIUS[family];
  }
  function aimedZone(candidates,target,aim){   // candidates : [{record,family}]
    const best={};
    candidates.forEach(({record,family})=>{
      const score=zoneScore(record,family,target,aim);
      if(best[family]===undefined||score<best[family])best[family]=score;
    });
    const previous=zoneMemory.owner===selectedId?zoneMemory.family:null;
    const rank=f=>best[f]*(f===previous?ZONE_KEEP:1);
    const family=Object.keys(best).sort((x,y)=>(rank(x)-rank(y))||(Number(y==='tenon')-Number(x==='tenon')))[0];
    if(family)zoneMemory={owner:selectedId,family};
    return {family,scores:best};
  }
  function chooseAssemblyCandidate(target){
    assemblyDiag='';assemblyInfo='';
    const members=assemblyMembers();   // (le texte assemblyDiag est affiché à l'écran par updateGhostImpl)
    if(!members||!target||target.kind!=='part'||!aimRay)return null;
    // R / V : leurs compteurs ne doivent être remis à zéro que par un changement de pièce choisie, pas par le premier passage dans le chemin classique
    // (chooseCandidateCore le ferait s'il tournait un instant, p. ex. quand le curseur quitte les pinces une image).
    if(gripFlipOwner!==selectedId){gripFlipOwner=selectedId;gripFlipStep=0;}
    if(variantOwner!==selectedId){variantOwner=selectedId;variantStep=0;}
    const all=members.allConnectors||(members.allConnectors=members.flatMap(m=>m.object.userData.partConnectors||[]));   // `members` est mis en cache par assemblyMembers
    const parents=slideAimRecords(all);   // barres / pinces / axes / trous frôlés par la visée
    {
      // Diagnostic affiché à l'écran (et dans la console, une fois par texte) : ce que le jeu voit réellement sur la pièce visée et dans l'assemblage.
      const targetList=(target.object&&target.object.userData&&target.object.userData.partConnectors)||[];
      assemblyInfo='Visée '+(target.object&&target.object.userData.partId||'?')+' ['+sumConnectors(targetList.filter(isGripLike))+'] · sous le curseur : '+parents.length+
        (parents.length?' ('+parents.slice(0,3).map(p=>p.connector.type+'/'+p.connector.role+' '+(p.object.userData.partId||'?')).join(', ')+')':'')+
        ' · assemblage ['+sumConnectors(all.filter(isGripLike))+']';
    }
    if(!parents.length)return null;
    // Assemblage : la prise barre / pince ne passe devant que si c'est bien elle que l'on vise, et non les tenons de la pièce.
    {
      const aimPoint=target.point||target.hit.point,candidates=[];
      const offer=record=>all.forEach(c=>{if(BrickConnectors.canConnect(record.connector,c))candidates.push({record,family:zoneFamily(record.connector,c)});});
      parents.forEach(offer);
      (target.connectors||[]).forEach(r=>offer({...worldConnector(r.object||target.object,r.connector),object:r.object||target.object}));
      const zone=aimedZone(candidates,target,aimPoint).family;
      if(zone&&zone!=='pince'&&zone!=='axe')return null;   // le chemin classique prend le relais
    }
    const compatOf=(m,pred)=>(m.object.userData.partConnectors||[]).filter(c=>pred(c)&&parents.some(p=>BrickConnectors.canConnect(p.connector,c)&&(isSlidePair(p.connector,c)||isGripPair(p.connector,c))));
    let anchors=members.filter(m=>compatOf(m,isGripLike).length);
    const strongAnchors=anchors.filter(m=>compatOf(m,isStrongGrip).length);
    assemblyStrong=strongAnchors.length>0;
    if(assemblyStrong)anchors=strongAnchors;
    const bestLen=m=>compatOf(m,gripOk).reduce((v,c)=>Math.max(v,gripLen(c)),0);
    assemblyInfo+=' · pièces d\u2019accroche : '+anchors.length+(assemblyStrong?' (vraies barres)':'');
    if(!anchors.length){assemblyDiag='Barre / pince visée : aucune pièce de l\u2019assemblage n\u2019a de connecteur compatible.';return null;}
    const aim=(target.point||target.hit.point).clone();
    // Pièces posées assez proches pour qu'une pièce de l'assemblage s'y accroche (rayon = étendue de l'assemblage).
    const centre=new THREE.Vector3().setFromMatrixPosition(members[0].specMatrix);let reach=0;
    members.forEach(m=>{reach=Math.max(reach,centre.distanceTo(new THREE.Vector3().setFromMatrixPosition(m.specMatrix)));});
    const radius=reach*2+6,near=[];
    for(const o of placed.values()){
      if(o===ghost)continue;
      let d;try{d=placedDataFor(o);}catch(_){continue;}
      if(d&&d.bounds&&!d.bounds.isEmpty()&&d.bounds.distanceToPoint(aim)<=radius)near.push(o);
    }
    const targets=[];
    for(const o of near){const data=placedRecords(o);for(const r of data.records)if(assemblyStrong?isStrongGrip(r.connector):isGripLike(r.connector))targets.push(r);}
    if(!targets.length){assemblyDiag='Aucune barre / pince exploitable à proximité du curseur.';return null;}
    const deadline=performance.now()+ASSEMBLY_SNAP_BUDGET_MS;
    // Ancres les plus prometteuses d'abord : celles dont le connecteur compatible est le plus près de la visée (pièces d'un même assemblage souvent identiques).
    anchors.sort((a,b)=>(bestLen(b)-bestLen(a))||(a.index-b.index));   // les plus longues barres d'abord : ce sont les poignées / axes
    const direct=chooseAssemblyGripCandidate(target,members,parents,anchors,targets,deadline);
    if(direct)return direct;
    const results=[];
    for(const anchor of anchors.slice(0,ASSEMBLY_SNAP_MAX_ANCHORS)){
      if(results.length&&performance.now()>deadline)break;
      assemblyCtx={members,part:anchor.index,cache:new Map(),near,targets,deadline};
      let cand=null;
      try{cand=chooseCandidateCore(target,anchor.object);}
      catch(error){if(error===SEARCH_TIMEOUT)throw error;console.warn('[Construction] accroche d\u2019assemblage (pièce '+anchor.index+') :',error);}
      finally{assemblyCtx=null;}
      if(!cand||cand.free||!cand.parent||!cand.child)continue;
      anchor.object.updateMatrixWorld(true);
      const world=anchor.object.matrixWorld.clone();
      // Score commun à toutes les ancres : liaisons spéciales de TOUTES les pièces, à la pose retenue.
      poseAssembly(members,anchor,world,memberOn);
      const used=new Set();let score=0;
      for(const m of members)if(memberOn(m))score+=specialLinks(m.object,targets,used);
      results.push({anchor,cand,world,score});
    }
    if(!results.length){
      assemblyDiag='Assemblage : '+anchors.length+' pièce(s) d\u2019accroche possible(s), aucune pose valide sur cette pince'+(rejectReason?' (dernier refus : '+rejectReason+')':'')+'.';
      return null;
    }
    results.sort((a,b)=>(Number(!!a.cand.blocked)-Number(!!b.cand.blocked))||(b.score-a.score)||(a.anchor.index-b.anchor.index));
    const best=results[0];
    // L'assemblage entier prend la pose de l'ancre retenue ; la première pièce (le fantôme principal) en déduit sa place.
    poseAssembly(members,best.anchor,best.world);
    ghost.updateMatrixWorld(true);
    const cand=best.cand;
    cand.smartAssembly=true;cand.assemblyPart=best.anchor.index;cand.assemblyLinks=best.score;
    if(!cand.blocked){
      const context=cand.collisionContext||createCollisionContext(),prev=context.freeGround;
      context.freeGround=true;rejectReason='';
      const bad=collides(ghost,null,null,null,context);
      context.freeGround=prev;
      if(bad){cand.blocked=true;cand.reason=rejectReason||'collision';}
    }
    assemblyDiag=cand.blocked?'Accroche par la pièce n° '+(best.anchor.index+1)+' ('+best.score+' liaison(s)) : pose impossible ('+(cand.reason||'collision')+')':'';
    if(!cand.blocked)showVariantBadge('Accroche d\u2019assemblage : pièce n° '+(best.anchor.index+1)+' · '+best.score+' liaison(s)');
    if(debugOn){const text='accroche d\u2019assemblage par la pièce n° '+(best.anchor.index+1)+' : '+best.score+' liaison(s)';if(text!==lastLogged){lastLogged=text;console.info('[Construction] '+text);}}
    return cand;
  }
  function chooseCandidate(target,ghostObject){
    const tFirst=performance.now();
    const result=chooseCandidateBase(target,ghostObject);
    if(performance.now()-tFirst>120)return result;   // recherche déjà coûteuse : ni exploration d'un tenon voisin, ni seconde recherche complète
    if(!selected||!target||target.neighbour||target.kind!=='part')return result;
    if(result&&!result.blocked&&!result.free)return result;      // vrai emboîtement déjà trouvé : rien à changer
    const childConnectors=ghostObject.userData.partConnectors||[];
    const alt=neighbourTarget(target,ghostObject);
    if(!alt||!alt.connectors.some(r=>childConnectors.some(c=>BrickConnectors.canConnect(r.connector,c))))return result;
    const first={p:ghostObject.position.clone(),q:ghostObject.quaternion.clone(),s:ghostObject.scale.clone(),report:lastReport,zone:zoneMemory,reject:rejectReason};
    const near=chooseCandidateCore(alt,ghostObject);
    const aim=(target.point||target.hit.point);
    if(near&&!near.blocked&&!near.free&&near.parent&&near.child&&ghostCoversAim(ghostObject,aim)){
      if(lastReport)lastReport.notes.push('ancrage sur un tenon voisin : '+near.parent.name+' ↔ '+near.child.name);
      return near;
    }
    // rien de mieux : on rétablit l'état du fantôme et on rend le résultat d'origine
    ghostObject.position.copy(first.p);ghostObject.quaternion.copy(first.q);ghostObject.scale.copy(first.s);ghostObject.updateMatrixWorld(true);
    lastReport=first.report;zoneMemory=first.zone;rejectReason=first.reject;
    return result;
  }
  function chooseCandidateBase(target,ghostObject){
    if(!selected||!target||!target.flank)return chooseCandidateCore(target,ghostObject);
    const childConnectors=ghostObject.userData.partConnectors||[];
    const compatible=target.connectors.some(r=>childConnectors.some(c=>BrickConnectors.canConnect(r.connector,c)));
    if(compatible){
      const result=chooseCandidateCore(target,ghostObject);
      if(result&&!result.blocked&&!result.free)return result;      // vrai emboîtement trouvé
    }
    const fallback=chooseCandidateCore(target.sideFallback,ghostObject);
    if(fallback&&!fallback.usedTarget)fallback.usedTarget=target.sideFallback;   // place() doit utiliser la cible réellement retenue
    return fallback;
  }


  // ---------- Pose coulissante (axe / pion / trou Technic) ----------
  // Un axe dans un trou (ou l'inverse) n'a pas de position unique : la pièce peut se poser n'importe où le long de la droite. connect() la place
  // au bout (enfoncement fixe) ; ici on la décale le long de l'axe pour que son trou (ou son axe) soit au point de la droite le plus proche du
  // rayon de visée, calé sur le demi-tenon (SLIDE_SNAP) à partir du milieu de la pièce visée, et gardé sur l'axe : entièrement dessus quand
  // la plus courte tient dans la plus longue, sinon recouvrement minimal.
  const SLIDE_SNAP=.5,SLIDE_AIM_RADIUS=.55;
  const _rab=new THREE.Vector3(),_rp=new THREE.Vector3(),_rq=new THREE.Vector3();
  function raySegmentDistance(ray,a,b){
    _rab.subVectors(b,a);
    const len2=_rab.lengthSq();let s=0,lambda=0;
    for(let i=0;i<6;i++){
      _rp.copy(a).addScaledVector(_rab,s);
      lambda=Math.max(0,_rq.subVectors(_rp,ray.origin).dot(ray.direction));
      _rq.copy(ray.origin).addScaledVector(ray.direction,lambda);
      s=len2>1e-9?Math.max(0,Math.min(1,_rq.sub(a).dot(_rab)/len2)):0;
    }
    _rp.copy(a).addScaledVector(_rab,s);
    _rq.copy(ray.origin).addScaledVector(ray.direction,lambda);
    return {distance:_rp.distanceTo(_rq),lambda};
  }
  // Axes / trous (de n'importe quelle pièce posée) que le rayon de visée frôle et sur lesquels la pièce choisie peut se glisser :
  // on peut ainsi viser le milieu d'un axe, ou l'espace entre deux poutres, sans passer par ses extrémités.
  function slideAimRecords(childConnectors){
    if(!aimRay||!childConnectors.some(c=>c.rod||c.hole||c.type==='bar'||c.type==='clip'))return [];
    const out=[];
    for(const object of placed.values()){
      if(object.parent!==scene||dynamicObjects.has(object))continue;
      const bounds=placedDataFor(object).bounds;
      if(bounds.isEmpty()||!aimRay.intersectsBox(bounds.clone().expandByScalar(SLIDE_AIM_RADIUS)))continue;
      cachedConnectorRecords(object).forEach(r=>{
        const c=r.connector,depth=c.depth||0;
        const grip=(c.type==='bar'||c.type==='clip')&&!c.hollow;
        if(!(c.rod||c.hole)&&!grip)return;
        if(!(c.rod||c.hole)&&!(depth>0)&&c.type!=='clip')return;
        if(!childConnectors.some(cc=>BrickConnectors.canConnect(c,cc)&&(isSlidePair(c,cc)||isGripPair(c,cc))))return;
        const near=raySegmentDistance(aimRay,r.position,depth>0?r.position.clone().addScaledVector(r.axis,-depth):r.position.clone());
        if(near.distance>(grip?1:SLIDE_AIM_RADIUS)||near.lambda>aimHitDistance+.75)return;
        out.push({connector:c,position:r.position,axis:r.axis,object,aimDistance:near.distance,slideAim:true});
      });
    }
    return out.sort((a,b)=>a.aimDistance-b.aimDistance).slice(0,8);
  }
  // Boules / coques de n'importe quelle pièce posée dont le centre est frôlé par le rayon de visée et qui s'accordent à une rotule de la pièce choisie.
  // Une rotule déjà occupée (boule dans la coque) n'est pas proposée.
  function ballAimRecords(childConnectors){
    if(!aimRay||!childConnectors.some(isBallConn))return [];
    const out=[],all=[];
    for(const object of placed.values()){
      if(object.parent!==scene||dynamicObjects.has(object))continue;
      cachedConnectorRecords(object).forEach(r=>{if(isBallConn(r.connector))all.push(r);});
    }
    for(const r of all){
      const c=r.connector;
      if(!childConnectors.some(cc=>BrickConnectors.canConnect(c,cc)))continue;
      if(all.some(o=>o!==r&&o.object!==r.object&&isBallPair(o.connector,c)&&o.position.distanceTo(r.position)<=BALL_LINK))continue;   // déjà occupée
      const near=raySegmentDistance(aimRay,r.position,r.position);
      if(near.distance>BALL_AIM_RADIUS||near.lambda>aimHitDistance+1.5)continue;
      out.push({connector:c,position:r.position,axis:r.axis,object:r.object,aimDistance:near.distance,ballAim:true});
    }
    return out.sort((a,b)=>a.aimDistance-b.aimDistance).slice(0,4);
  }
  // Doigts / fourches de n'importe quelle pièce posée dont le centre d'axe est frôlé par le rayon de visée et qui s'accordent à une charnière de la pièce choisie.
  // Une charnière déjà engagée (doigt dans la fourche) n'est pas proposée. Le centre d'axe est à ~10 LDU du bord de la plaque : on peut ainsi viser le bout des doigts.
  function hingeAimRecords(childConnectors){
    if(!aimRay||!childConnectors.some(isHingeConn))return [];
    const out=[],all=[];
    for(const object of placed.values()){
      if(object.parent!==scene||dynamicObjects.has(object))continue;
      cachedConnectorRecords(object).forEach(r=>{if(isHingeConn(r.connector))all.push(r);});
    }
    for(const r of all){
      const c=r.connector;
      if(!childConnectors.some(cc=>BrickConnectors.canConnect(c,cc)))continue;
      if(all.some(o=>o!==r&&o.object!==r.object&&isHingePair(o.connector,c)&&hingeLinked(o,r)))continue;   // déjà engagée
      const near=raySegmentDistance(aimRay,r.position,r.position);
      if(near.distance>HINGE_AIM_RADIUS||near.lambda>aimHitDistance+1.5)continue;
      out.push({connector:c,position:r.position,axis:r.axis,hinge:r.hinge,object:r.object,aimDistance:near.distance,hingeAim:true});
    }
    return out.sort((a,b)=>a.aimDistance-b.aimDistance).slice(0,4);
  }
  // Décalages (le long de l'axe, depuis la pose de connect()) à essayer, le meilleur d'abord, et point visé sur la droite.
  // Pince posée sur une barre déjà en place : position libre le long de la barre (continue, avec un aimant au centre), les positions calées sur
  // la grille de demi-tenons ne servent que de repli si la position visée est gênée. Seule la moitié de barre du connecteur parent est couverte :
  // l'autre moitié l'est par son connecteur jumeau (sens opposé).
  function gripPlan(parent,child,ghostObject,aim){
    const n=parent.axis.clone().normalize(),Lp=parent.connector.depth||0;
    if(!(Lp>0))return null;
    ghostObject.updateMatrixWorld(true);
    const cc=new THREE.Vector3(...child.position).applyMatrix4(ghostObject.matrixWorld).dot(n);
    const p0=parent.position.dot(n),p1=parent.position.clone().addScaledVector(parent.axis,-Lp).dot(n);
    const lo=p1<p0?p1+GRIP_END_MARGIN:p0,hi=p1<p0?p0:p1-GRIP_END_MARGIN;       // marge au bout libre seulement, pas au milieu de la barre
    let t0=aim.dot(n);
    if(aimRay){const s=axisParam(aimRay,parent.position,n);if(s!==null)t0=p0+s;}
    const aimPoint=parent.position.clone().addScaledVector(n,t0-p0);
    const seen=new Set(),variants=[],grid=p0+Math.round((t0-p0)/SLIDE_SNAP)*SLIDE_SNAP;
    [[Math.abs(t0-p0)<GRIP_CENTER_SNAP?p0:t0,0],[grid,.35],[grid-SLIDE_SNAP,.4],[grid+SLIDE_SNAP,.4]].forEach(([t,penalty])=>{
      t=Math.max(lo,Math.min(hi,t));const key=Math.round(t*1000);
      if(seen.has(key))return;seen.add(key);
      variants.push({delta:t-cc,penalty:penalty?penalty+Math.abs(t-t0)*.05:0});
    });
    ghostObject.updateMatrixWorld(true);
    const childLocal=new THREE.Vector3(...child.position),childAxisLocal=new THREE.Vector3(...child.axis).normalize();
    (ghostObject.userData.partConnectors||[]).forEach(other=>{
      if(other===child||other.type!=='clip'||other.role!=='input'||other.hollow)return;
      if(Math.abs(new THREE.Vector3(...other.axis).normalize().dot(childAxisLocal))<PIVOT_PARALLEL)return;
      const offWorld=new THREE.Vector3(...other.position).sub(childLocal).applyQuaternion(ghostObject.quaternion);
      const along=offWorld.dot(n);
      if(Math.abs(along)<1e-6||offWorld.addScaledVector(n,-along).length()>PIVOT_LATERAL)return;
      const fullLen=parent.connector.mid?2*Lp:Lp;
      if(Math.abs(along)>fullLen-2*GRIP_END_MARGIN)return;
      const delta=p0-(cc+along/2);
      if(variants.some(v=>Math.round(v.delta*1000)===Math.round(delta*1000)))return;
      variants.push({delta,penalty:0});
    });
    return {n,variants,aimPoint};
  }
  // Deux droites (point + axe unitaire) confondues, à TWIN_TOLERANCE près : sert à holeSibling() pour reconnaître deux poses sur le même axe.
  const TWIN_TOLERANCE=.06;
  function onSameLine(pa,aa,pb,ab){
    if(Math.abs(aa.dot(ab))<.99)return false;
    const d=_twinD.subVectors(pb,pa);return d.addScaledVector(aa,-d.dot(aa)).length()<=TWIN_TOLERANCE;
  }
  const _twinD=new THREE.Vector3();
  // Pièce posée sur un axe / pion : tous les trous parallèles de la pièce (les 5 trous d'une poutre) sont des « frères ». Deux poses frères
  // ont le même support (même droite côté axe) et des trous de la pièce posée de même nature, parallèles, mais pas sur la même droite.
  function holeSibling(p,lead){
    if(p===lead)return true;
    if(!p.slide||!lead.slide||p.record.object!==lead.record.object)return false;
    const pc=p.parent,lc=lead.parent,cc=p.child,lcc=lead.child;
    if(!cc.hole||!lcc.hole)return false;
    if(pc.type!==lc.type||!!pc.rod!==!!lc.rod||!!pc.hole!==!!lc.hole||cc.type!==lcc.type)return false;
    if(Math.abs((pc.radius||0)-(lc.radius||0))>.01||Math.abs((cc.radius||0)-(lcc.radius||0))>.01)return false;
    if(!onSameLine(lead.record.position,lead.record.axis.clone().normalize(),p.record.position,p.record.axis.clone().normalize()))return false;
    return Math.abs(new THREE.Vector3(...cc.axis).normalize().dot(new THREE.Vector3(...lcc.axis).normalize()))>.99;
  }
  // Décalage du trou, perpendiculaire à son axe, dans le repère de la pièce (identique pour les deux entrées d'un même trou).
  function holeOffset(child){
    const a=new THREE.Vector3(...child.axis).normalize(),p=new THREE.Vector3(...child.position);
    return p.addScaledVector(a,-p.dot(a));
  }
  // Trous classés le long de la pièce (d'un bout à l'autre ; en grille : ligne par ligne), indépendamment de l'orientation et de la visée.
  function holeLines(family){
    const lines=[];
    family.forEach(p=>{
      const off=holeOffset(p.child);let line=lines.find(l=>l.offset.distanceTo(off)<.6);
      if(!line)lines.push(line={offset:off,poses:[]});
      line.poses.push(p);
    });
    if(lines.length<2)return lines;
    let far=0,a=lines[0],b=lines[1];
    for(let i=0;i<lines.length;i++)for(let j=i+1;j<lines.length;j++){
      const d=lines[i].offset.distanceTo(lines[j].offset);if(d>far+1e-6){far=d;a=lines[i];b=lines[j];}
    }
    const dir=b.offset.clone().sub(a.offset).normalize();
    const first=[dir.x,dir.y,dir.z].find(v=>Math.abs(v)>1e-3);if(first<0)dir.negate();     // sens stable d'une image à l'autre
    const axis=new THREE.Vector3(...family[0].child.axis).normalize(),side=axis.clone().cross(dir);
    lines.forEach(l=>{l.u=l.offset.dot(dir);l.v=l.offset.dot(side);});
    lines.sort((x,y)=>(Math.abs(x.u-y.u)>.5?x.u-y.u:x.v-y.v));
    return lines;
  }
  // Pinces alignées sur la droite de `parent`, TOUTES pièces posées confondues (et plus seulement celles de la pièce visée) : deux plaques à une pince
  // côte à côte (ex. 2 × 44861) tiennent ensemble une même poignée / barre. Retourne [{t, object}] (t = abscisse le long de n), une entrée par pince réelle.
  function clipsOnLine(parent,n,reach){
    const objects=new Set();
    if(parent.object)objects.add(parent.object);
    for(const object of placed.values()){
      if(object===parent.object)continue;
      if(object.parent!==scene||dynamicObjects.has(object))continue;
      const bounds=placedDataFor(object).bounds;
      if(!bounds||bounds.isEmpty())continue;
      if(!bounds.clone().expandByScalar(reach+PIVOT_LATERAL).containsPoint(parent.position))continue;
      objects.add(object);
    }
    const found=[],base=parent.position.dot(n);
    objects.forEach(object=>cachedConnectorRecords(object).forEach(r=>{
      const c=r.connector;
      if(c.type!=='clip'||c.role!=='input'||Math.abs(r.axis.dot(n))<PIVOT_PARALLEL)return;
      const d=r.position.clone().sub(parent.position),along=d.dot(n);
      if(Math.abs(along)>reach||d.addScaledVector(n,-along).length()>PIVOT_LATERAL)return;
      const t=base+along;
      // une pince a un connecteur par sens (axe +/−) au même endroit : une seule entrée par pince et par pièce
      if(found.some(f=>f.object===object&&Math.abs(f.t-t)<.02))return;
      found.push({t,object});
    }));
    return found.sort((a,b)=>a.t-b.t);
  }
  function gripPlanOnClips(parent,child,ghostObject,aim){
    const n=parent.axis.clone().normalize(),half=child.mid?(child.depth||0):(child.depth||0)/2;
    if(!(half>0))return null;
    ghostObject.updateMatrixWorld(true);
    const cc=new THREE.Vector3(...child.position).applyMatrix4(ghostObject.matrixWorld).dot(n);
    const clips=clipsOnLine(parent,n,2*half);
    if(!clips.length)return null;
    const span=half-GRIP_END_MARGIN;
    // Nombre de pinces réellement serrées par la barre si son centre est en `centre`, dont celles d'AUTRES pièces que la pièce visée.
    const gripsAt=centre=>{
      let grips=0,extra=0;
      clips.forEach(k=>{if(Math.abs(k.t-centre)<=span+1e-6){grips++;if(k.object!==parent.object)extra++;}});
      return {grips,extra};
    };
    const seen=new Set(),variants=[];
    const add=(centre,penalty)=>{
      const delta=centre-cc,key=Math.round(delta*1000);
      if(seen.has(key))return;seen.add(key);
      const {grips,extra}=gripsAt(centre);
      variants.push({delta,penalty,grips,extraLinks:extra});
    };
    // Centres qui serrent plusieurs pinces à la fois : milieu de chaque couple de pinces que la barre peut couvrir.
    for(let i=0;i<clips.length;i++)for(let j=i+1;j<clips.length;j++){
      if(clips[j].t-clips[i].t>2*span)continue;
      add((clips[i].t+clips[j].t)/2,0);
    }
    clips.forEach(k=>add(k.t,0));
    let t0=aim.dot(n);
    if(aimRay){const s=axisParam(aimRay,parent.position,n);if(s!==null)t0=parent.position.dot(n)+s;}
    const nearClip=clips.reduce((best,k)=>Math.abs(k.t-t0)<Math.abs(best-t0)?k.t:best,clips[0].t);
    add(Math.max(nearClip-span,Math.min(nearClip+span,t0)),.1);
    add(cc,.35);
    // Plus la barre serre de pinces, mieux c'est : les poses à une seule pince ne passent qu'après, quelle que soit la position du curseur.
    const most=variants.reduce((m,v)=>Math.max(m,v.grips),0);
    variants.forEach(v=>{if(v.grips<most)v.penalty+=.5*(most-v.grips);});
    const aimPoint=parent.position.clone().addScaledVector(n,t0-parent.position.dot(n));
    return {n,variants,aimPoint};
  }
  function slidePlan(parent,child,ghostObject,aim){
    if(isGripPair(parent.connector,child)&&parent.connector.type==='bar')return gripPlan(parent,child,ghostObject,aim);
    if(isGripPair(parent.connector,child)&&parent.connector.type==='clip')return gripPlanOnClips(parent,child,ghostObject,aim);
    const n=parent.axis.clone().normalize(),Lp=parent.connector.depth||0,Lc=child.depth||0;
    if(!(Lp>0&&Lc>0))return null;
    ghostObject.updateMatrixWorld(true);
    const cpos=new THREE.Vector3(...child.position).applyMatrix4(ghostObject.matrixWorld);
    const caxis=new THREE.Vector3(...child.axis).transformDirection(ghostObject.matrixWorld);
    const p0=parent.position.dot(n),p1=parent.position.clone().addScaledVector(parent.axis,-Lp).dot(n);
    const pl=Math.min(p0,p1),ph=Math.max(p0,p1),pm=(pl+ph)/2;
    const cc=(cpos.dot(n)+cpos.clone().addScaledVector(caxis,-Lc).dot(n))/2,hc=Lc/2;
    // point de la droite le plus proche du rayon (à défaut, projection du point visé)
    let t0=aim.dot(n);
    if(aimRay){const s=axisParam(aimRay,parent.position,n);if(s!==null)t0=p0+s;}
    const aimPoint=parent.position.clone().addScaledVector(n,t0-p0);
    const ov=Math.min(SLIDE_KEEP_OVERLAP,Lc,Lp);
    let lo=pl+ov-hc,hi=ph-ov+hc;
    const inLo=Lc<=Lp?pl+hc:ph-hc,inHi=Lc<=Lp?ph-hc:pl+hc;      // la plus courte entièrement sur la plus longue, si possible
    if(inLo<=inHi){lo=Math.max(lo,inLo);hi=Math.min(hi,inHi);}
    if(lo>hi)return null;
    const snapped=pm+Math.round((t0-pm)/SLIDE_SNAP)*SLIDE_SNAP,seen=new Set(),variants=[];
    [snapped,snapped-SLIDE_SNAP,snapped+SLIDE_SNAP,t0].forEach((t,index)=>{
      t=Math.max(lo,Math.min(hi,t));const key=Math.round(t*1000);
      if(seen.has(key))return;seen.add(key);
      variants.push({delta:t-cc,penalty:index===0?0:.35+Math.abs(t-t0)*.05});   // pas calé sur la grille : essayé seulement si le calage est impossible
    });
    return {n,variants,aimPoint};
  }

  // Liaisons déjà comptées : réutilisées tant que ni le monde ni la pièce tenue ne changent.
  let linkMemory={revision:-1,child:null,owners:new WeakMap()};
  function linkMemoryFor(owner,child){
    if(activeDynamic.size||dynamicObjects.has(owner)||placed.get(owner.userData.placementId)!==owner)return null;
    if(linkMemory.revision!==placementRevision||linkMemory.child!==child)linkMemory={revision:placementRevision,child,owners:new WeakMap()};
    let cache=linkMemory.owners.get(owner);
    if(!cache)linkMemory.owners.set(owner,cache=new Map());
    return cache;
  }
  function flipAlongAxis(object,child,axis){
    object.updateMatrixWorld(true);
    const along=new THREE.Vector3(...child.axis).transformDirection(object.matrixWorld);
    const pivot=new THREE.Vector3(...child.position).applyMatrix4(object.matrixWorld).addScaledVector(along,-(child.depth||0)/2);
    const n=axis.clone().normalize(),turn=new THREE.Vector3(0,1,0);
    if(Math.abs(n.y)>.9){
      const box=new THREE.Box3();worldBoxes(object).forEach(b=>box.union(b));
      if(box.isEmpty())turn.set(1,0,0);else box.getCenter(turn).sub(pivot);
    }
    turn.addScaledVector(n,-turn.dot(n));
    if(turn.lengthSq()<1e-6)turn.set(1,0,0).addScaledVector(n,-n.x);
    const q=new THREE.Quaternion().setFromAxisAngle(turn.normalize(),Math.PI);
    object.position.sub(pivot).applyQuaternion(q).add(pivot);
    object.quaternion.premultiply(q);
    object.updateMatrixWorld(true);
  }
  function chooseCandidateCore(target,ghostObject){
    if(!selected)return null;
    const childConnectors=ghostObject.userData.partConnectors||[];
    const aim=(target.point||target.hit.point).clone();
    const onTerrain=target.kind!=='part';
    const turn=Number(rot)||0;
    const report={time:Date.now(),partId:selectedId,targetKind:target.kind,turn,parents:0,compatibleParents:0,poses:0,tried:[],result:'none',reason:'',notes:[],
      childConnectors:childConnectors.length};
    lastReport=report;
    const finish=(candidate,result,reason)=>{
      report.result=result;report.reason=reason||'';
      if(candidate&&candidate.blocked)candidate.report=report;
      return candidate;
    };
    const freePose=context=>onTerrain
      ?freeGroundPose(target,ghostObject,aim,turn,context)
      :freeSurfacePose(target,ghostObject,aim,turn,context);
    // Pièce à emplacement unique (trait `mount`, ex. carénage sur son châssis) : on vise n'importe quelle pièce de l'assemblage, elle va à sa place.
    const mount=window.PartTraits?PartTraits.get(selectedId).mount:null;
    if(mount&&target.kind==='part'&&!assemblyCtx){
      const idOf=o=>String(o.userData.partId||'').toLowerCase().replace(/\.dat$/,''),isMount=c=>Math.abs(c.radius-mount.radius*LDRAW_SCALE)<1e-6;
      const base=connectedPartsOf(target.object).find(o=>idOf(o)===mount.on);
      const at=base&&(base.userData.partConnectors||[]).find(isMount),own=childConnectors.find(isMount);
      if(at&&own){
        BrickConnectors.connect(base,at,ghostObject,own,0,false);
        const context=createCollisionContext();rejectReason='';
        const blocked=collides(ghostObject,base,at,own,context);
        return finish({parent:at,child:own,turn:0,slide:false,flip:false,collisionContext:context,blocked,reason:blocked?rejectReason:undefined,
          usedTarget:{...target,object:base,connector:at}},blocked?'blocked':'ok',blocked?rejectReason:'');
      }
    }
    const fromFree=pose=>pose?finish(pose,pose.blocked?'blocked':'free',pose.blocked?pose.reason:'pose libre (sans emboîtement)'):finish(null,'none',target.kind==='part'?'aucune surface posable ici':'cible invalide');

    let parents;
    if(onTerrain){
      parents=[{...worldConnector(target.object,target.connector),object:target.object}];
    }else{
      // Seuls les connecteurs de la face visée sont candidats. Sans ce filtre, la pose « brique branchée sous la base »
      // (dans le sol, donc toujours refusée) était plus proche du curseur que la pose « brique sur la base » et
      // épuisait la liste d'essais avant que la bonne ne soit testée.
      const records=target.connectors.map(c=>({...worldConnector(c.object||target.object,c.connector),object:c.object||target.object}));   // c.object : tenon d'une pièce VOISINE (voir neighbourTarget)
      // Tenons virtuels d'interstice : centre de chaque carré de 4 tenons (voir virtualGapRecords()).
      virtualGapRecords(target).forEach(r=>records.push(r));
      const face=target.flank?null:aimedFace(target,records,aim);   // flanc : toutes les faces proches sont candidates
      let list=records;
      if(face){
        const facing=records.filter(r=>r.axis.dot(face)>.5);
        if(facing.length)list=facing;
        report.notes.push('face visée : '+face.toArray().map(v=>v.toFixed(2)).join(', ')+' → '+facing.length+' connecteur(s) de la cible sur cette face');
      }else report.notes.push('aucune face déterminée sur la cible');
      parents=list.sort((a,b)=>a.position.distanceToSquared(aim)-b.position.distanceToSquared(aim)).slice(0,32);
    }
    // Axes / trous Technic frôlés par le rayon de visée, quelle que soit la pièce touchée (on peut viser le milieu d'un axe).
    const slideParents=slideAimRecords(childConnectors).filter(r=>!target.lockObject||r.object===target.lockObject);
    if(slideParents.length){parents=(assemblyCtx?[]:parents).concat(assemblyCtx?slideParents.slice(0,4):slideParents);report.notes.push(slideParents.length+' axe(s) / trou(s) coulissant(s) sous le curseur');}   // assemblage : barres / pinces visées uniquement (les ~30 tenons de la face visée multipliaient les poses par ~50)
    // Boules / coques frôlées par le rayon de visée : on peut viser la boule elle-même, pas seulement la face de la pièce.
    if(!assemblyCtx){
      const ballParents=ballAimRecords(childConnectors).filter(r=>!target.lockObject||r.object===target.lockObject);
      if(ballParents.length){parents=parents.concat(ballParents);report.notes.push(ballParents.length+' rotule(s) sous le curseur');}
      const hingeParents=hingeAimRecords(childConnectors).filter(r=>!target.lockObject||r.object===target.lockObject);
      if(hingeParents.length){parents=parents.concat(hingeParents);report.notes.push(hingeParents.length+' charnière(s) sous le curseur');}
    }
    report.parents=parents.length;
    const compatibleParents=parents.filter(p=>childConnectors.some(c=>BrickConnectors.canConnect(p.connector,c)));
    report.compatibleParents=compatibleParents.length;
    if(!compatibleParents.length){
      // Dit pourquoi : pour le connecteur de la cible le plus proche, la raison d'incompatibilité avec chaque famille de la pièce.
      const near=parents[0];
      if(near){
        const seen=new Set();
        childConnectors.forEach(c=>{
          const key=c.type+'/'+c.role;if(seen.has(key))return;seen.add(key);
          const why=BrickConnectors.explain(near.connector,c);
          if(why.length)report.tried.push({parent:near.connector.name,child:c.name,reason:why.join(', ')});
        });
      }else report.notes.push('la cible n\u2019expose aucun connecteur sur la face visée');
      parents=[];
      const context=createCollisionContext();
      return fromFree(freePose(context));
    }
    parents=compatibleParents;

    // Centre local de la pièce : évite de recalculer toutes ses boîtes pour chaque pose essayée.
    const localBoxes=(ghostObject.userData.partBoxes||[]).map(b=>new THREE.Box3(new THREE.Vector3(...b.min),new THREE.Vector3(...b.max)));
    const localCentre=boundsOf(localBoxes).getCenter(new THREE.Vector3());

    // 1) Poser virtuellement la pièce sur chaque couple de connecteurs (opération peu coûteuse)…
    const poses=[],studUpCache=new Map(),poseIndex=new Map(),supportRecordCache=new Map(),linkCountCache=new WeakMap();
    const simultaneousLinks=(owner,key)=>{
      let cache=linkCountCache.get(owner);
      if(!cache){cache=linkMemoryFor(owner,childConnectors)||new Map();linkCountCache.set(owner,cache);}
      if(cache.has(key))return cache.get(key);
      let support=supportRecordCache.get(owner);
      if(!support){
        const records=connectorRecords(owner),childSet=childConnectors;
        // portée maximale d'une liaison (voir recordsLinked) : au-delà, inutile de tester la paire
        let depth=0,bar=0;
        records.forEach(r=>{depth=Math.max(depth,r.connector.depth||0);if(r.connector.type==='bar')bar=Math.max(bar,r.connector.depth||0);});
        childSet.forEach(c=>{if(c.type==='bar')bar=Math.max(bar,c.depth||0);});
        const reach=Math.max(LINK_FLOOR,depth*1.35+LINK_PAD,BALL_LINK,HINGE_LINK,bar+.3),size=Math.max(reach*2,1),grid=new Map(),bounds=new THREE.Box3();
        records.forEach((r,i)=>{
          bounds.expandByPoint(r.position);
          const k=cellKey(Math.floor(r.position.x/size),Math.floor(r.position.y/size),Math.floor(r.position.z/size));
          let bucket=grid.get(k);if(!bucket)grid.set(k,bucket=[]);bucket.push(i);
        });
        support={records,grid,size,reach,bounds:bounds.expandByScalar(reach+1e-6),reach2:reach*reach+1e-9};
        supportRecordCache.set(owner,support);
      }
      const child=connectorRecords(ghostObject),{records,grid,size,reach,bounds,reach2}=support,near=new Map();
      for(let childIndex=0;childIndex<child.length;childIndex++){
        const c=child[childIndex],q=c.position;
        if(!bounds.containsPoint(q))continue;
        const x1=Math.floor((q.x+reach)/size),y1=Math.floor((q.y+reach)/size),z1=Math.floor((q.z+reach)/size);
        for(let x=Math.floor((q.x-reach)/size);x<=x1;x++)for(let y=Math.floor((q.y-reach)/size);y<=y1;y++)for(let z=Math.floor((q.z-reach)/size);z<=z1;z++){
          const bucket=grid.get(cellKey(x,y,z));
          if(!bucket)continue;
          for(const parentIndex of bucket){
            const r=records[parentIndex];
            if(r.position.distanceToSquared(c.position)>reach2||!recordsLinked(r,c,LINK_FLOOR,LINK_PAD))continue;
            let list=near.get(parentIndex);if(!list)near.set(parentIndex,list=[]);list.push(childIndex);
          }
        }
      }
      const matched=new Map();
      const assign=(parentIndex,seen)=>{
        for(const childIndex of near.get(parentIndex)){
          if(seen.has(childIndex))continue;
          seen.add(childIndex);
          if(!matched.has(childIndex)||assign(matched.get(childIndex),seen)){
            matched.set(childIndex,parentIndex);return true;
          }
        }
        return false;
      };
      let count=0;
      for(const parentIndex of near.keys())if(assign(parentIndex,new Set()))count++;
      cache.set(key,count);
      return count;
    };
    // Une même pose du fantôme est obtenue par de nombreuses paires (tenon, creux) : 180 paires pour 12 tenons × 15 creux, pour une
    // poignée de positions réellement différentes. Elles étaient toutes essayées (collision comprise) et saturaient la limite d'essais
    // avant d'atteindre les poses naturelles. On ne garde que la meilleure paire par position + rotation.
    const addPose=pose=>{
      if(pose.slide){poses.push(pose);return;}
      const q=ghostObject.position,key=pose.rotKey+'|'+Math.round(q.x*25)+','+Math.round(q.y*25)+','+Math.round(q.z*25);
      const at=poseIndex.get(key);
      if(at===undefined){poseIndex.set(key,poses.length);poses.push(pose);}
      else if(pose.linkCount>poses[at].linkCount||
        (pose.linkCount===poses[at].linkCount&&pose.distance<poses[at].distance))poses[at]=pose;
    };
    parents.forEach(parent=>childConnectors.forEach(child=>{
      if(!BrickConnectors.canConnect(parent.connector,child))return;
      if(isBallPair(parent.connector,child)){
        // Rotule : pose neutre (centres confondus, col dans l'axe de l'ouverture), puis réglage manuel de la molette autour du centre.
        if(assemblyCtx)return;
        const owner=parent.object||target.object;
        BrickConnectors.connect(owner,parent.connector,ghostObject,child,0,false);
        const bm=ballManualFor(parent.position)||{center:parent.position.clone(),quat:new THREE.Quaternion()};
        applyBallManual(ghostObject,bm);
        const rotKey=quatKey(ghostObject.quaternion);
        const posedCentre=localCentre.clone().applyMatrix4(ghostObject.matrixWorld);
        const anchorDistance=parent.position.distanceTo(aim),bodyDistance=posedCentre.distanceTo(aim);
        const linkKey=rotKey+'|'+Math.round(ghostObject.position.x*25)+','+Math.round(ghostObject.position.y*25)+','+Math.round(ghostObject.position.z*25);
        addPose({
          parent:parent.connector,child,owner,roll:0,flip:false,record:parent,manual:null,slide:null,ball:bm,
          base:0,sideways:false,rotKey,studUp:0,linkCount:simultaneousLinks(owner,linkKey),quat:ghostObject.quaternion.clone(),technic:false,tilt:0,
          anchorDistance,bodyDistance,
          // La boule visée prime : la distance du RAYON au centre de la boule (et non du point d'impact) décide, avec un bonus qui la place devant les tenons voisins.
          distance:(parent.aimDistance!==undefined?parent.aimDistance:anchorDistance)*10-3+bodyDistance*.01
        });
        return;
      }
      if(assemblyCtx&&!(isSlidePair(parent.connector,child)||isGripPair(parent.connector,child)))return;
      const owner=parent.object||target.object,slide=isSlidePair(parent.connector,child)||isGripPair(parent.connector,child),hinge=isHingePair(parent.connector,child);
      if(parent.slideAim&&!slide)return;
      // Axe / trou : toutes les orientations autour de l'axe sont possibles (le choix de l'utilisateur, `turn`, départage) et la pièce coulisse.
      const sideways=!slide&&Math.abs(parent.axis.y)<.9;   // connecteur support horizontal : les 4 quarts de tour sont des poses distinctes
      // Charnière : seuls les roulis 0 et 2 gardent les deux axes de charnière parallèles. Le scan oriente les axes pour que les deux plaques à plat bout à bout soient le roulis 2
      // (pose par défaut) et la pièce retournée le roulis 0 ; la touche de rotation alterne entre les deux.
      (hinge?[(turn&1)?0:2]:slide||sideways?[0,1,2,3]:[turn]).forEach(roll=>{
        // Le roll autour de la barre est choisi automatiquement. R commande l'autre degré de liberté :
        // un demi-tour longitudinal autour d'un axe perpendiculaire à la barre.
        (slide&&!child.turntable?[0,1]:[0]).forEach(flip=>{
        BrickConnectors.connect(owner,parent.connector,ghostObject,child,roll,!!flip);
        const man=slide?manualFor(parent.position,parent.axis):(hinge?hingeManualFor(parent.position,parent.hinge):null);   // réglage manuel : rotation autour de la droite (ou de l'axe de charnière) AVANT le calcul du coulissement
        if(man)applyManualRotation(ghostObject,man);
        const plan=slide?slidePlan(parent,child,ghostObject,aim):null;
        const rotKey=quatKey(ghostObject.quaternion);let studUp=0;
        if(sideways||slide){if(!studUpCache.has(rotKey))studUpCache.set(rotKey,studUpScore(ghostObject));studUp=studUpCache.get(rotKey);}
        if(slide&&!plan)return;
        const bonus=(parent.connector.confidence||0)*.01+(child.confidence||0)*.01;
        (plan?plan.variants:[{delta:0,penalty:0}]).forEach(variant=>{
          if(plan){ghostObject.position.addScaledVector(plan.n,variant.delta);if(man&&man.offset)ghostObject.position.addScaledVector(man.dir,man.offset);ghostObject.updateMatrixWorld(true);}
          const up=UP.clone().transformDirection(ghostObject.matrixWorld);
          // 0 = pose naturelle, 1 = sur le côté, 2 = à l'envers. Support à connecteur vertical : « naturel » = à l'endroit dans le monde (inchangé).
          // Support dont le connecteur est penché / horizontal (pièce couchée, inclinée, tournée) : « naturel » = empilement normal, c.-à-d. le haut
          // de la pièce posée suit le sens du tenon (ou s'oppose à l'ouverture du creux). Avant, le haut du MONDE gagnait toujours et une pose SNOT
          // absurde (tenon latéral) battait l'empilement normal.
          let reference=UP;
          if(!slide&&Math.abs(parent.axis.y)<.9){reference=parent.connector.role==='output'?parent.axis:parent.axis.clone().negate();}
          const alignment=up.dot(reference),base=alignment>.9?0:alignment>-.2?1:2;
          const posedCentre=localCentre.clone().applyMatrix4(ghostObject.matrixWorld);
          // Préférer les poses qui engagent plusieurs connecteurs de la même pièce support ; le point visé
          // et le centre du corps départagent ensuite les poses qui offrent autant de liaisons.
          const anchorDistance=parent.position.distanceTo(aim);
          const bodyDistance=posedCentre.distanceTo(plan?plan.aimPoint:aim);
          // À nombre de liaisons et orientation égaux, le connecteur parent réellement visé
          // reste prioritaire sur le centre du volume, pour éviter un décalage d'un demi-pas.
          // Un connecteur circulaire réellement détecté hors grille est un point d'ancrage
          // intentionnel, pas un bruit à sacrifier au motif que le corps possède aussi une
          // trame 2x2 régulière. Petit bonus de départage : il ne remplace jamais la validité
          // mécanique ni la collision, mais évite que la symétrie du corps masque cet embout.
          const childAnchorBonus=child.offGrid?0.8:0;
          const linkKey=rotKey+'|'+Math.round(ghostObject.position.x*25)+','+Math.round(ghostObject.position.y*25)+','+Math.round(ghostObject.position.z*25);
          addPose({
            parent:parent.connector,child,owner,roll,flip:!!flip,record:parent,manual:man,slide:plan?{n:plan.n,delta:variant.delta,aimPoint:plan.aimPoint}:null,
            base,sideways,rotKey,studUp,linkCount:Math.max(parent.connector.virtual?1:0,simultaneousLinks(owner,linkKey))+(assemblyCtx?assemblyExtraLinks(ghostObject,linkKey):0)+(plan&&variant.extraLinks?variant.extraLinks:0),quat:ghostObject.quaternion.clone(),   // interstice entre 4 tenons : aucun vrai tenon emboîté, mais c'est une accroche à part entière (1 liaison) ; sinon les poses sur les tenons, classées par nombre de liaisons AVANT la distance au curseur, passaient toujours devant
               // assemblage : + liaisons barre / pince / axe des AUTRES pièces à cette pose
            // Vrai pion / axe Technic (long) ; un tenon ordinaire (4 LDU) dans un trou de côté n'en est pas un : il ne doit pas supplanter la pose à plat.
            technic:(()=>{const rc=parent.connector.rod?parent.connector:child.rod?child:null;return !!rc&&(rc.depth||0)>=(rc.radius||0)*1.5;})(),
            tilt:plan&&turn%2?(base===1?0:1):base,
            anchorDistance,bodyDistance,
            // Pondération en unités du monde : une différence d'ancrage prime sur la proximité du centre du corps.
            // Pièce verrouillée (F) : la pose retenue est celle dont le CENTRE de la pièce posée est le plus proche du point visé
            // (centré, ou décalé d'un tenon, selon le curseur). Le tenon support le plus proche et les bonus de connecteurs
            // hors grille ne servent plus qu'à départager : sinon une 6x10 se calait sur un creux atypique, loin de la visée.
            distance:target.lockObject
              ?bodyDistance+anchorDistance*.01+(plan?variant.penalty:0)
              :anchorDistance*10+bodyDistance*.025+(plan?variant.penalty:0)-bonus-childAnchorBonus
          });
          if(plan){ghostObject.position.addScaledVector(plan.n,-variant.delta);if(man&&man.offset)ghostObject.position.addScaledVector(man.dir,-man.offset);ghostObject.updateMatrixWorld(true);}
        });
        });
      });
    }));
    report.poses=poses.length;
    // Seules les poses de la famille visée restent : sans ce tri, une pince ou un axe, même loin du curseur, passait devant tous les tenons.
    if(!assemblyCtx&&poses.length>1){
      const tagged=poses.map(p=>({pose:p,record:p.record,family:zoneFamily(p.parent,p.child)}));
      const zone=aimedZone(tagged,target,aim);
      poses.length=0;
      tagged.forEach(t=>{if(t.family===zone.family)poses.push(t.pose);});
      report.notes.push('zone visée : '+zone.family+' ('+Object.keys(zone.scores).map(f=>f+' '+zone.scores[f].toFixed(2)).join(', ')+')');
    }
    if(assemblyCtx&&poses.length>1){
      // Assemblage rigide : la pose retenue est celle qui engage le plus de liaisons au total (toutes les pièces de l'assemblage), pas seulement celles de la pièce d'accroche.
      let bestLinks=0;for(const p of poses)if(p.linkCount>bestLinks)bestLinks=p.linkCount;
      if(bestLinks>1)for(let k=poses.length-1;k>=0;k--)if(poses[k].linkCount<bestLinks)poses.splice(k,1);
      report.notes.push('assemblage : '+bestLinks+' liaison(s) simultanée(s) retenue(s), '+poses.length+' pose(s) conservée(s)');
    }
    if(rollOwner!==selectedId){rollOwner=selectedId;rollStep=0;}
    if(gripFlipOwner!==selectedId){gripFlipOwner=selectedId;gripFlipStep=0;}
    {
      // Orientations possibles autour d'un connecteur latéral : tenons vers le haut d'abord, puis R fait défiler les autres.
      const side=poses.filter(p=>p.sideways&&p.rotKey&&p.base===0);
      if(side.length){
        const rotations=new Map();
        side.forEach(p=>{if(!rotations.has(p.rotKey))rotations.set(p.rotKey,{key:p.rotKey,score:p.studUp,roll:p.roll});});
        const order=[...rotations.values()].sort((a,b)=>(b.score-a.score)||(a.roll-b.roll));
        const wanted=order[((rollStep%order.length)+order.length)%order.length];
        side.forEach(p=>{if(p.rotKey!==wanted.key)p.distance+=1000;});   // l'orientation voulue passe avant, les autres ne servent que si elle est bloquée
        report.rollChoices=order.length;
        report.notes.push('accroche latérale : '+order.length+' orientation(s), n° '+((rollStep%order.length)+order.length)%order.length+' (score tenons : '+wanted.score.toFixed(1)+')');
      }
    }
    if(variantOwner!==selectedId){variantOwner=selectedId;variantStep=0;}
    if(variantStep>0){
      // Touche V : toutes les orientations réellement possibles ; la 1re est celle que l'algorithme préfère, les suivantes passent à tour de rôle devant.
      const flat=poses.filter(p=>!p.slide).sort((a,b)=>(a.tilt-b.tilt)||(a.distance-b.distance));
      const classes=[],seenRot=new Set();
      flat.forEach(p=>{if(!seenRot.has(p.rotKey)){seenRot.add(p.rotKey);classes.push(p.rotKey);}});
      if(classes.length){
        const index=variantStep%classes.length;
        if(index>0)flat.forEach(p=>{if(p.rotKey===classes[index])p.tilt=-1;});
        report.notes.push('variante '+(index+1)+'/'+classes.length);
        if(performance.now()<variantFlashUntil)showVariantBadge('Orientation '+(index+1)+'/'+classes.length+' · V pour changer');
      }
    }
    // La rotation autour de la barre reste automatique ; R ne choisit que le retournement longitudinal.
    const gripSlides=poses.filter(p=>p.slide);
    if(gripSlides.length){
      // Dès qu'un axe est visé, sa pose coulissante passe avant les autres connecteurs fixes
      // de la même pièce ; sinon R pouvait agir sur une autre liaison et l'axe semblait ignorer la touche.
      poses.forEach(p=>{p.slidePriority=p.slide?Number(!!p.flip!==!!gripFlipStep):2;});   // barre / pince : ancien comportement
      // Axe / trou (hors barre / pince) : R = à l'endroit ⇄ à l'envers, par rapport à la pose naturelle, quel que soit le connecteur utilisé.
      // Classe 0 = orientation naturelle, 1 = demi-tour autour de l'axe (gauche / droite inchangés ; axe vertical : demi-tour perpendiculaire),
      // 2 = toute autre orientation (quart de tour, bout pour bout…), jamais choisie en premier.
      const axleSlides=gripSlides.filter(p=>p.quat&&p.slide&&!isGripPair(p.parent,p.child));
      if(axleSlides.length){
        const natural=axleSlides.reduce((x,y)=>(y.base<x.base||(y.base===x.base&&y.distance<x.distance))?y:x);
        const nInv=natural.quat.clone().invert(),nAxis=natural.slide.n,wantInverted=!!(gripFlipStep&1);
        const classes=new Map();
        axleSlides.forEach(p=>{
          let cls=2;
          if(Math.abs(p.slide.n.dot(nAxis))>.99){
            const rel=p.quat.clone().multiply(nInv),sn=Math.hypot(rel.x,rel.y,rel.z),n=p.slide.n;
            const along=sn>1e-6?Math.abs(rel.x*n.x+rel.y*n.y+rel.z*n.z)/sn:1;
            cls=sn<.1?0:(sn>.95&&(Math.abs(n.y)>.9?along<.2:along>.985))?1:2;
          }
          classes.set(p,cls);
        });
        const hasInverted=[...classes.values()].includes(1);
        axleSlides.forEach(p=>{p.slidePriority=classes.get(p)===(wantInverted&&hasInverted?1:0)?0:1;});
        report.notes.push('axe / trou : '+(wantInverted?(hasInverted?'pièce à l\u2019envers':'pas de pose à l\u2019envers possible'):'pièce à l\u2019endroit')+' (R)');
      }
      // Barre / pince : R = retournement bout pour bout, V = quart de tour autour de la barre. Avant, le quart de tour était imposé (le plus « naturel ») et une
      // pièce posée sur une barre verticale ne pouvait jamais présenter ses tenons de l'autre côté. L'ordre part de la pose naturelle, puis tourne de 90° en 90°.
      const gripOnly=gripSlides.filter(p=>p.quat&&isGripPair(p.parent,p.child)&&p.slidePriority===0);
      if(gripOnly.length){
        const natural=gripOnly.reduce((x,y)=>(y.base<x.base||(y.base===x.base&&(y.studUp>x.studUp||(y.studUp===x.studUp&&y.distance<x.distance))))?y:x);
        const nInv=natural.quat.clone().invert(),nAxis=natural.slide.n.clone().normalize();
        const turns=new Map();
        gripOnly.forEach(p=>{
          if(Math.abs(p.slide.n.dot(nAxis))<.99)return;
          const rel=p.quat.clone().multiply(nInv),angle=2*Math.atan2(rel.x*nAxis.x+rel.y*nAxis.y+rel.z*nAxis.z,rel.w),a=((angle%(2*Math.PI))+2*Math.PI)%(2*Math.PI);
          const t=turns.get(p.rotKey);if(!t||p.distance<t.distance)turns.set(p.rotKey,{key:p.rotKey,angle:a>6.2?0:a,distance:p.distance});
        });
        const order=[...turns.values()].sort((a,b)=>(a.angle-b.angle)||(a.distance-b.distance));
        if(order.length>1){
          const index=((variantStep%order.length)+order.length)%order.length;
          gripOnly.forEach(p=>{p.rollRank=p.rotKey===order[index].key?0:1;});
          report.rollChoices=order.length;
          report.notes.push('barre / pince : quart de tour '+(index+1)+'/'+order.length+' (V)');
          if(performance.now()<variantFlashUntil)showVariantBadge('Barre / pince : orientation '+(index+1)+'/'+order.length+' · V : tourner autour de la barre · R : retourner');
        }
      }
      report.slideMode=true;
      report.rollChoices=2;
      report.notes.push('barre / pince : retournement longitudinal '+(gripFlipStep?'2/2':'1/2')+' (R) ; roll autour de la barre automatique');
    }
    if(poses.length){
      const maxLinks=poses.reduce((best,p)=>Math.max(best,p.linkCount),0);
      const nearestAnchor=poses.filter(p=>p.linkCount===maxLinks)
        .reduce((best,p)=>!best||p.anchorDistance<best.anchorDistance?p:best,null);
      report.notes.push(maxLinks+' liaison(s) simultanée(s) max ; parmi ces poses, ancrage le plus proche : '+nearestAnchor.parent.name+' à '+nearestAnchor.anchorDistance.toFixed(3)+' unité(s)');
      const special=poses.filter(p=>p.child.offGrid).length;
      if(special)report.notes.push(special+' pose(s) utilisent un connecteur circulaire hors grille, conservé comme ancrage valide');
    }
    if(!poses.length){
      const context=createCollisionContext();
      return fromFree(freePose(context));
    }

    const context=createCollisionContext();
    const applyPose=pose=>{
      BrickConnectors.connect(pose.owner,pose.parent,ghostObject,pose.child,pose.roll,!!pose.flip);
      if(pose.manual)applyManualRotation(ghostObject,pose.manual);
      if(pose.ball)applyBallManual(ghostObject,pose.ball);
      if(pose.slide){ghostObject.position.addScaledVector(pose.slide.n,pose.slide.delta);if(pose.manual&&pose.manual.offset)ghostObject.position.addScaledVector(pose.manual.dir,pose.manual.offset);ghostObject.updateMatrixWorld(true);}
    };

    // 1b) Axe / trou : la pièce tourne librement autour de l'axe, au point précis où on la glisse. On n'impose plus « à l'endroit » :
    // on essaie les 4 quarts de tour À LA POSITION VISÉE, on écarte ceux qui rentrent dans un voisin (le même quart de tour peut être
    // libre au bord de la barre et bloqué au fond), puis R fait défiler uniquement ceux qui restent. Le premier = le plus naturel.
    const leadPose=poses.filter(p=>p.slide&&p.technic).reduce((best,p)=>
      !best||p.linkCount>best.linkCount||(p.linkCount===best.linkCount&&p.distance<best.distance)?p:best,null);
    const hasFixedPose=poses.some(p=>!p.slide);
    if(leadPose){
      // Même axe / même trou : une pièce a un connecteur par SENS (les deux bouts d'un axe ou d'une barre, les deux entrées d'un trou, axes opposés).
      // Se limiter à un seul connecteur, c'était se limiter aux 4 quarts de tour autour de l'axe : la pièce ne pouvait jamais être retournée bout pour
      // bout (axe à butée, pièce à face avant / arrière, barre L3 / L5…). On garde donc tous les connecteurs jumeaux, côté support comme côté pièce posée.
      // Choix du trou. Avant, seuls les connecteurs du MÊME trou que la pose de tête (le plus proche du centre de la pièce, donc toujours le trou
      // central d'une poutre de 5) étaient essayés : les autres trous étaient inaccessibles. Maintenant : tous les trous parallèles de la pièce
      // sont des candidats. Par défaut le trou de tête (comme avant) ; H / Maj+H en choisit un autre ; si le trou de tête est gêné dans toutes les
      // orientations, les trous voisins sont essayés d'eux-mêmes (le plus proche d'abord).
      const family=poses.filter(p=>p.slide&&holeSibling(p,leadPose));
      const lines=holeLines(family);
      const leadLine=lines.find(l=>l.poses.includes(leadPose))||lines[0];
      const leadIndex=Math.max(0,lines.indexOf(leadLine));
      if(holeOwner!==selectedId){holeOwner=selectedId;holeStep=0;}
      const explicit=lines.length>1&&(((holeStep%lines.length)+lines.length)%lines.length)!==0;
      const wantedIndex=lines.length?((leadIndex+holeStep)%lines.length+lines.length)%lines.length:0;
      const wantedLine=lines[wantedIndex]||leadLine;
      if(lines.length>1){
        report.holeChoices=lines.length;
        report.notes.push('trous : '+lines.length+' possible(s), n° '+(wantedIndex+1)+(explicit?' (choisi, H)':' (par défaut, H pour changer)'));
        if(explicit){   // choix du joueur : les autres trous sortent de la liste (si celui-ci est gêné, c'est lui qu'on montre en foncé)
          for(let i=poses.length-1;i>=0;i--)if(poses[i].slide&&family.includes(poses[i])&&!wantedLine.poses.includes(poses[i]))poses.splice(i,1);
        }
        if(performance.now()<holeFlashUntil||holeHintOwner!==selectedId){
          holeHintOwner=selectedId;
          showVariantBadge('Trou '+(wantedIndex+1)+'/'+lines.length+' · H / Maj+H pour changer');
        }
      }
      const candidateLines=lines.length?(explicit?[wantedLine]:[leadLine,...lines.filter(l=>l!==leadLine).sort((a,b)=>Math.abs(lines.indexOf(a)-leadIndex)-Math.abs(lines.indexOf(b)-leadIndex))]):[];
      const leadAxis=leadPose.record.axis.clone().normalize();
      let valid=[],usedLine=null;
      for(const line of candidateLines){
        // une orientation (rotKey) = une pose candidate : les jumeaux (les deux entrées d'un même trou) qui donnent la même orientation sont des doublons
        const byRotation=new Map();
        line.poses.forEach(p=>{const k=p.rotKey||('r'+(p.roll&3));if(!byRotation.has(k))byRotation.set(k,[]);byRotation.get(k).push(p);});
        const found=[];
        byRotation.forEach(group=>{
          const list=group.sort((a,b)=>a.distance-b.distance);
          let blockedBefore=false;
          for(const pose of list){
            applyPose(pose);rejectReason='';
            if(collides(ghostObject,pose.owner,pose.parent,pose.child,context)){blockedBefore=true;continue;}
            // un décalage le long de l'axe, ou un autre trou pris d'office, n'est accepté que s'il recouvre encore le point visé
            if((blockedBefore||(line!==leadLine&&!explicit))&&!ghostCoversAim(ghostObject,pose.slide.aimPoint))continue;
            // sens de la pièce le long de l'axe : où pointe, dans le monde, le connecteur de départ de la pièce posée
            ghostObject.updateMatrixWorld(true);
            pose.facing=new THREE.Vector3(...pose.child.axis).transformDirection(ghostObject.matrixWorld).dot(leadAxis)>0?1:0;
            pose.quat=ghostObject.quaternion.clone();
            found.push(pose);break;
          }
        });
        if(found.length){
          valid=found;usedLine=line;
          if(line!==leadLine)report.notes.push('trou de tête gêné : repli sur le trou n° '+(lines.indexOf(line)+1));
          break;
        }
      }
      report.notes.push('orientations libres autour de l\u2019axe : '+valid.length+(valid.some(p=>p.facing!==valid[0].facing)?' (dont retournées bout pour bout)':''));
      if(valid.length){
        const natural=valid.reduce((a,b)=>(b.base<a.base||(b.base===a.base&&b.distance<a.distance))?b:a);
        // Deux classes : même sens que la pose naturelle / sens inverse. Dans chaque classe, les poses se suivent par quart de tour autour de l'axe,
        // à partir de la meilleure de la classe. R fait défiler en alternant (naturelle, retournée, naturelle +90°, retournée +90°…) : le 1er appui
        // retourne déjà la pièce, comme une pince qu'on met à l'endroit puis à l'envers.
        const rollAngle=(pose,ref)=>{const rel=pose.quat.clone().multiply(ref.quat.clone().invert());
          const a=2*Math.atan2(rel.x*leadAxis.x+rel.y*leadAxis.y+rel.z*leadAxis.z,rel.w);return ((a%(2*Math.PI))+2*Math.PI)%(2*Math.PI);};
        const classes=[0,1].map(f=>{
          const members=valid.filter(p=>p.facing===f);if(!members.length)return [];
          const ref=f===natural.facing?natural:members.reduce((a,b)=>(b.base<a.base||(b.base===a.base&&b.distance<a.distance))?b:a);
          return members.sort((a,b)=>rollAngle(a,ref)-rollAngle(b,ref));
        });
        // R = à l'endroit / à l'envers. Demi-tour de la pièce AUTOUR DE L'AXE : elle garde son sens le long de l'axe (gauche et droite ne
        // s'échangent pas), seul le dessus devient le dessous. Avant, R choisissait un « sens longitudinal » (`facing`) qui dépend du connecteur
        // utilisé pour la pose et non de l'orientation réelle : sur une pièce symétrique, le résultat était identique à l'écran.
        // Axe vertical : « dessus / dessous » n'a pas de sens autour de l'axe, on retourne alors la pièce bout pour bout (demi-tour perpendiculaire).
        if((gripFlipStep&1)&&!isGripPair(natural.parent,natural.child)){
          // Axe / trou, R : la pièce garde sa place sur l'axe mais s'enfile par l'autre entrée du trou (ou par l'autre bout du pion) :
          // demi-tour autour d'une droite PERPENDICULAIRE à l'axe, passant par le milieu de l'accroche. Axe couché : autour de la
          // verticale (tenons toujours en haut, pièce en miroir de l'autre côté). Axe debout : autour de la direction de son corps.
          applyPose(natural);rejectReason='';
          flipAlongAxis(ghostObject,natural.child,leadAxis);
          const blocked=collides(ghostObject,natural.owner,natural.parent,natural.child,context);
          report.rollChoices=2;report.slideMode=true;
          report.notes.push('axe / trou : sens d\u2019accroche inversé (R)');
          // gênée : on la montre en foncé à l'envers, sans revenir en silence à l'endroit
          return finish({parent:natural.parent,child:natural.child,turn:natural.roll,slide:true,flip:!!natural.flip,rollChoices:2,collisionContext:context,
            ...(blocked?{blocked:true,reason:'à l\u2019envers : '+(rejectReason||'collision')+' (R pour remettre à l\u2019endroit)'}:{}),
            usedTarget:natural.owner!==target.object?{...target,object:natural.owner,connector:natural.parent}:undefined},blocked?'blocked':'ok');
        }
        if(gripFlipStep&1){
          const axisVertical=Math.abs(leadAxis.y)>.9;
          let inverted=null,bestScore=0;
          valid.forEach(p=>{
            if(p===natural)return;
            const rel=p.quat.clone().multiply(natural.quat.clone().invert());
            const s=Math.hypot(rel.x,rel.y,rel.z);                       // sin(angle/2) : 1 = demi-tour
            if(s<.95)return;
            const along=Math.abs(rel.x*leadAxis.x+rel.y*leadAxis.y+rel.z*leadAxis.z)/s;   // 1 = rotation autour de l'axe
            if(axisVertical?along>.2:along<.985)return;
            if(s>bestScore){bestScore=s;inverted=p;}
          });
          if(inverted){
            applyPose(inverted);rejectReason='';
            collides(ghostObject,inverted.owner,inverted.parent,inverted.child,context);
            report.rollChoices=2;report.slideMode=true;
            report.notes.push('axe / trou : pièce à l\u2019envers (R), sens le long de l\u2019axe conservé');
            return finish({parent:inverted.parent,child:inverted.child,turn:inverted.roll,slide:true,flip:!!inverted.flip,rollChoices:2,collisionContext:context,
              usedTarget:inverted.owner!==target.object?{...target,object:inverted.owner,connector:inverted.parent}:undefined},'ok');
          }
          report.notes.push('axe / trou : pas de pose à l\u2019envers libre (collision), pose naturelle conservée');
        }else{
          const pose=natural;
          applyPose(pose);rejectReason='';
          collides(ghostObject,pose.owner,pose.parent,pose.child,context);
          report.rollChoices=2;report.slideMode=true;
          report.notes.push('axe / trou : pièce à l\u2019endroit (R pour l\u2019inverser)');
          return finish({parent:pose.parent,child:pose.child,turn:pose.roll,slide:true,flip:!!pose.flip,rollChoices:2,collisionContext:context,
            usedTarget:pose.owner!==target.object?{...target,object:pose.owner,connector:pose.parent}:undefined},'ok');
        }
        // R ne fait PAS tourner la pièce autour de l'axe : il choisit l'un des deux sens longitudinaux.
        // Le quart de tour autour de la barre reste choisi automatiquement dans la classe retenue.
        const wantedFacing=natural.facing^(gripFlipStep&1);
        const selectedClass=classes[wantedFacing];
        if(selectedClass.length){
          selectedClass.sort((a,b)=>(a.base-b.base)||(a.distance-b.distance));
          const pose=selectedClass[0];
          applyPose(pose);rejectReason='';
          collides(ghostObject,pose.owner,pose.parent,pose.child,context);
          report.rollChoices=2;
          report.notes.push('axe / trou : sens longitudinal '+(gripFlipStep?'inversé':'naturel')+' (R) ; rotation autour de l’axe automatique');
          return finish({parent:pose.parent,child:pose.child,turn:pose.roll,slide:true,flip:!!pose.flip,rollChoices:2,collisionContext:context,
            usedTarget:pose.owner!==target.object?{...target,object:pose.owner,connector:pose.parent}:undefined},'ok');
        }
        // Si une des deux orientations est impossible, l'autre reste utilisable.
        const fallbackClass=classes[1-wantedFacing];
        if(fallbackClass.length){
          const pose=fallbackClass[0];applyPose(pose);rejectReason='';
          collides(ghostObject,pose.owner,pose.parent,pose.child,context);
          return finish({parent:pose.parent,child:pose.child,turn:pose.roll,slide:true,flip:!!pose.flip,rollChoices:2,collisionContext:context,
            usedTarget:pose.owner!==target.object?{...target,object:pose.owner,connector:pose.parent}:undefined},'ok');
        }
      }
      // aucun quart de tour libre : on retombe sur la logique ci-dessous, qui affichera la pose bloquée la plus proche
    }

    // 2) …puis n'essayer que l'orientation la plus naturelle disponible, la pose la plus proche du curseur d'abord.
    // Orientation la plus naturelle d'abord, puis les suivantes (côté, envers) UNIQUEMENT si les poses naturelles sont toutes gênées par une
    // autre pièce. Avant, seules les poses de l'orientation naturelle étaient essayées : dès qu'elles étaient bloquées, la pièce se
    // posait « librement » sur la grille, sans emboîtement, alors qu'un emboîtement par le côté (équerre, brique à tenon latéral) existait.
    // Verrou F : le nombre de liaisons ne passe PLUS avant la proximité du point visé. Sinon la pose qui recouvre le plus la pièce verrouillée
    // gagnait toujours et on ne pouvait jamais déborder pour ne toucher que d'un seul tenon. Il ne sert plus qu'à départager (distances arrondies à 0,02).
    const locked=!!target.lockObject;
    const ordered=poses.slice().sort((a,b)=>
      ((a.slidePriority===undefined?0:a.slidePriority)-(b.slidePriority===undefined?0:b.slidePriority))||
      ((a.rollRank||0)-(b.rollRank||0))||
      (a.slide&&b.slide?((a.base-b.base)||(b.studUp-a.studUp)):0)||
      (a.tilt-b.tilt)||(locked?0:b.linkCount-a.linkCount)||
      (Number(!!a.slide)-Number(!!b.slide))||(locked?(Math.round(a.distance*50)-Math.round(b.distance*50))||(b.linkCount-a.linkCount):0)||(a.distance-b.distance));
    let firstBlocked=null;
    const poseStart=performance.now();
    let tried=0;
    for(const pose of ordered.slice(0,160)){
      // Garde-fou pour les pièces complexes : on a déjà un emboîtement « bloqué » à afficher et le budget est dépassé.
      if(firstBlocked&&tried>=POSE_MIN_TRIES&&performance.now()-poseStart>POSE_BUDGET_MS){report.notes.push('essais interrompus (budget de temps) après '+tried+' poses');break;}
      const differentSlideOrientation=pose.slide&&pose.slidePriority!==undefined&&
        pose.slidePriority!==ordered[0].slidePriority;
      if(differentSlideOrientation&&!(firstBlocked&&pose.slide))break;
      if(!pose.slide&&pose.tilt!==ordered[0].tilt&&!(firstBlocked&&/^pièce posée/.test(firstBlocked.reason||'')))break;
      // Verrou F : le repli ne doit pas s'éloigner de plus de LOCK_SLIDE_MAX de la pose visée (la liste est triée par proximité du centre).
      if(target.lockObject&&firstBlocked&&firstBlocked.body!==undefined&&pose.bodyDistance>firstBlocked.body+LOCK_SLIDE_MAX)continue;
      tried++;
      BrickConnectors.connect(pose.owner,pose.parent,ghostObject,pose.child,pose.roll,!!pose.flip);
      if(pose.manual)applyManualRotation(ghostObject,pose.manual);
      if(pose.ball)applyBallManual(ghostObject,pose.ball);
      if(pose.slide){ghostObject.position.addScaledVector(pose.slide.n,pose.slide.delta);if(pose.manual&&pose.manual.offset)ghostObject.position.addScaledVector(pose.manual.dir,pose.manual.offset);ghostObject.updateMatrixWorld(true);}
      rejectReason='';
      if(onTerrain&&!pose.slide&&!liftAboveTerrain(ghostObject,context)){
        rejectReason=rejectReason||'relief trop haut';
        if(report.tried.length<12)report.tried.push({parent:pose.parent.name,child:pose.child.name,reason:rejectReason});
        if(!firstBlocked)firstBlocked={parent:pose.parent,child:pose.child,owner:pose.owner,reason:rejectReason,body:pose.bodyDistance,ball:!!pose.ball,pos:ghostObject.position.clone(),quat:ghostObject.quaternion.clone()};
        continue;   // verrou F : on tente la pose libre voisine (voir LOCK_SLIDE_MAX) ; si aucune, la pose visée reste montrée en foncé
      }
      rejectReason='';
      if(collides(ghostObject,pose.owner,pose.parent,pose.child,context)){
        if(report.tried.length<12)report.tried.push({parent:pose.parent.name,child:pose.child.name,reason:rejectReason||'collision'});
        if(!firstBlocked)firstBlocked={parent:pose.parent,child:pose.child,owner:pose.owner,reason:rejectReason||'collision',body:pose.bodyDistance,ball:!!pose.ball,pos:ghostObject.position.clone(),quat:ghostObject.quaternion.clone()};
        continue;   // verrou F : on tente la pose libre voisine (voir LOCK_SLIDE_MAX) ; si aucune, la pose visée reste montrée en foncé
      }
      // Le tenon le plus proche du curseur est refusé : on ne « saute » pas vers un autre tenon plus loin (la pièce apparaissait
      // à côté de la croix visée). Une pose de repli n'est acceptée que si la pièce recouvre encore le point visé (une grande
      // pièce décalée d'un cran, par exemple) ; sinon la pose visée reste affichée en foncé, avec sa raison.
      if(firstBlocked&&!target.lockObject&&!ghostCoversAim(ghostObject,pose.slide?pose.slide.aimPoint:aim)){
        if(report.notes.length<20)report.notes.push('pose écartée (ne recouvre plus la cible) : '+pose.parent.name+' ↔ '+pose.child.name);
        continue;
      }
      report.notes.push(ordered.length+' pose(s) essayée(s) au total, retenue : '+pose.parent.name+' ↔ '+pose.child.name);
      return finish({parent:pose.parent,child:pose.child,turn:pose.roll,slide:!!pose.slide,flip:!!pose.flip,collisionContext:context,ball:!!pose.ball,ballOwner:pose.ball?pose.owner:undefined,hinge:isHingePair(pose.parent,pose.child),hingeOwner:pose.owner,
        usedTarget:pose.owner!==target.object?{...target,object:pose.owner,connector:pose.parent}:undefined},'ok');
    }
    const free=(firstBlocked&&target.lockObject)?null:freePose(context);   // verrouillé : une pose emboîtée bloquée ne cède pas la place à une pose libre
    if(free&&!free.blocked)return fromFree(free);
    // Rien de posable : on montre (en foncé) l'emboîtement le plus proche du curseur, c'est celui que le joueur visait.
    const blocked=firstBlocked||(free&&free.blocked?{parent:free.parent,child:free.child,reason:free.reason,free}:null);
    if(blocked&&blocked.pos){
      ghostObject.position.copy(blocked.pos);ghostObject.quaternion.copy(blocked.quat);ghostObject.scale.set(1,1,1);ghostObject.updateMatrixWorld(true);
      return finish({parent:blocked.parent,child:blocked.child,turn,blocked:true,reason:blocked.reason,collisionContext:context,ball:!!blocked.ball,ballOwner:blocked.ball?blocked.owner:undefined,hinge:isHingePair(blocked.parent,blocked.child),hingeOwner:blocked.owner,
        usedTarget:blocked.owner&&blocked.owner!==target.object?{...target,object:blocked.owner,connector:blocked.parent}:undefined},'blocked',blocked.reason);
    }
    return fromFree(free);
  }

  // Pose libre sur une face supérieure : utile pour les tuiles, pièces lisses et éléments
  // dont la face de contact ne possède pas de connecteur détectable. La grille reste alignée
  // sur les tenons LEGO et la collision conserve le contrôle des chevauchements.
  // Calage sur le RÉSEAU DE TENONS (et non sur le centre de la boîte englobante) : un tenon de la pièce posée doit tomber
  // sur un tenon du support (terrain : centres de case k+.5 ; brique : ses propres tenons). Valable pour toute pièce asymétrique,
  // à tenon central décalé ou à empreinte paire / impaire. Retourne false si la pièce n'a ni tenon ni creux de grille.
  function supportPhase(target,aim){
    let best=null,bestD=Infinity;
    try{
      if(target&&target.object&&!target.object.userData.terrainAnchor){
        for(const r of cachedConnectorRecords(target.object)){
          const c=r.connector;
          if(c.type!=='stud'||c.rod||Math.abs(r.axis.y)<.9)continue;
          const d=Math.hypot(r.position.x-aim.x,r.position.z-aim.z);
          if(d<bestD){bestD=d;best=r.position;}
        }
      }
    }catch(_){}
    return best?{x:best.x,z:best.z}:{x:.5,z:.5};
  }
  function alignToLattice(ghostObject,aim,phase){
    ghostObject.updateMatrixWorld(true);
    const records=connectorRecords(ghostObject).filter(r=>{
      const c=r.connector;
      return (c.type==='stud'&&!c.rod||c.type==='socket'&&!c.hole)&&!c.mid&&Math.abs(r.axis.y)>.9;
    });
    if(!records.length)return false;
    // Le tenon le plus proche du point visé sert de référence : on le ramène sur le nœud de grille le plus proche de la visée.
    let ref=records[0],bestD=Infinity;
    records.forEach(r=>{const d=Math.hypot(r.position.x-aim.x,r.position.z-aim.z);if(d<bestD){bestD=d;ref=r;}});
    const nx=phase.x+Math.round(aim.x-phase.x),nz=phase.z+Math.round(aim.z-phase.z);
    ghostObject.position.x+=nx-ref.position.x;
    ghostObject.position.z+=nz-ref.position.z;
    ghostObject.updateMatrixWorld(true);
    return true;
  }

  function freeSurfacePose(target,ghostObject,aim,turn,context){
    if(!target||target.kind!=='part'||!target.hit||!target.hit.face)return null;
    const normal=target.hit.face.normal.clone()
      .transformDirection(target.hit.object.matrixWorld).normalize();
    if(normal.y<.65)return null;

    ghostObject.position.set(0,0,0);
    ghostObject.quaternion.setFromAxisAngle(UP,(turn%4)*Math.PI/2);
    ghostObject.scale.set(1,1,1);
    ghostObject.updateMatrixWorld(true);

    const initialBoxes=worldBoxes(ghostObject);
    const initial=boundsOf(initialBoxes);
    if(initial.isEmpty())return null;
    const size=initial.getSize(new THREE.Vector3());
    const centre=initial.getCenter(new THREE.Vector3());
    // Hauteur d'appui : dessous de la plaque à creux pour une pièce à partie basse déportée (équerre « Down »), sinon point le plus bas
    // (voir seatInfo). Sans cela le voile touchait la surface et la plaque flottait au-dessus du support.
    const seatMin=seatInfo(ghostObject,initialBoxes).seat;
    // Grille LEGO à demi-pas : les pièces « jumper » (ex. 1745, 1x2 à tenon central)
    // doivent pouvoir être décalées d'un demi-tenon par rapport au corps de la pièce support.
    // L'ancien snap dépendait de la parité de la boîte englobante et verrouillait ces pièces
    // sur les seules coordonnées entières, même quand leur connecteur autorisait un décalage.
    const snap=value=>Math.round(value*2)/2;

    // Niveau : dessus du CORPS de la pièce visée sous le point (les boîtes n'incluent pas les tenons). Viser un tenon
    // donnait aim.y = sommet du tenon, donc une pièce suspendue 1,7 mm au-dessus de la surface.
    // (dessus exact des boîtes ORIENTÉES : le `box.max.y` de l'AABB d'un support incliné est au coin le plus haut, pas sous le point visé ;
    //  boîtes recalculées si le support est en mouvement)
    let surface=aim.y;
    for(const box of dataNow(target.object).boxes){
      const top=boxTopAt(box,aim.x,aim.z,aim.y+.05,.01);
      if(top>surface-.5&&(surface===aim.y||top>surface))surface=top;
    }
    ghostObject.position.set(
      snap(aim.x,size.x)-centre.x,
      surface-seatMin,
      snap(aim.z,size.z)-centre.z
    );
    ghostObject.updateMatrixWorld(true);
    alignToLattice(ghostObject,aim,supportPhase(target,aim));

    context.freeGround=false;
    rejectReason='';
    if(collides(ghostObject,target.object,null,null,context))return {parent:null,child:null,turn,free:true,surface:true,blocked:true,reason:rejectReason||'collision',collisionContext:context};
    return {parent:null,child:null,turn,free:true,surface:true,collisionContext:context};
  }

  // Pose libre sur le sol : si aucun emboîtement n'est possible (pièce sans creux compatible, relief irrégulier,
  // connecteurs absents), la pièce se pose quand même à plat, alignée sur la grille, sur la case la plus haute de
  // son empreinte. Les tenons du terrain sont ignorés (la pièce les recouvre).
  function freeGroundPose(target,ghostObject,aim,turn,context){
    ghostObject.position.set(0,0,0);
    ghostObject.quaternion.setFromAxisAngle(UP,(turn%4)*Math.PI/2);
    ghostObject.scale.set(1,1,1);
    ghostObject.updateMatrixWorld(true);
    const first=boundsOf(worldBoxes(ghostObject));
    if(first.isEmpty())return null;
    const size=first.getSize(new THREE.Vector3()),centre=first.getCenter(new THREE.Vector3());
    // Grille LEGO à demi-pas : les pièces « jumper » (ex. 1745, 1x2 à tenon central)
    // doivent pouvoir être décalées d'un demi-tenon par rapport au corps de la pièce support.
    // L'ancien snap dépendait de la parité de la boîte englobante et verrouillait ces pièces
    // sur les seules coordonnées entières, même quand leur connecteur autorisait un décalage.
    const snap=value=>Math.round(value*2)/2;
    // Cible virtuelle (relief, dessus ou flanc d'une brique du monde) : on s'aligne sur son tenon et son niveau.
    const anchored=target&&target.object&&target.object.userData.terrainAnchor;
    const ref=anchored?target.object.position:aim;
    ghostObject.position.set(snap(ref.x,size.x)-centre.x,0,snap(ref.z,size.z)-centre.z);
    ghostObject.updateMatrixWorld(true);
    alignToLattice(ghostObject,ref,anchored?{x:ref.x,z:ref.z}:supportPhase(target,ref));
    const placedBoxes=worldBoxes(ghostObject);
    const placedBounds=boundsOf(placedBoxes);
    const ground=terrainTop(placedBounds.min.x,placedBounds.min.z,placedBounds.max.x,placedBounds.max.z);
    // Même calage que freeSurfacePose : sur le plan d'appui (dessous de la plaque à creux), pas sur le bas d'un voile déporté.
    // Si ce voile descend sous le relief, collides() refuse la pose (« relief ») au lieu de la laisser flotter.
    ghostObject.position.y+=Math.max(ground,anchored?target.object.position.y:0)-seatInfo(ghostObject,placedBoxes).seat;
    ghostObject.updateMatrixWorld(true);
    context.freeGround=true;
    rejectReason='';
    if(collides(ghostObject,target.object,target.connector||null,null,context))return {parent:target.connector||null,child:null,turn,free:true,blocked:true,reason:rejectReason||'collision',collisionContext:context};
    return {parent:target.connector||null,child:null,turn,free:true,collisionContext:context};
  }

  // Fantôme « bloqué » : même forme, plus sombre et un peu plus opaque, pour distinguer « impossible ici » de « pas d'emboîtement ».
  function tintGhost(object,dark){
    if(!object)return;
    if(object.userData.ghostDark===dark)return;   // déjà dans cet état : ni parcours, ni écriture de matériau
    object.userData.ghostDark=dark;
    object.traverse(node=>{
      if(!node.isMesh||node.userData.debugMarker)return;   // les marqueurs du menu Jonctions gardent leurs couleurs
      (Array.isArray(node.material)?node.material:[node.material]).forEach(m=>{
        if(!m||!m.color)return;
        const u=m.userData;
        if(!u.ghostBase)u.ghostBase={color:m.color.clone(),opacity:m.opacity,emissive:m.emissive?m.emissive.clone():null};
        if(dark){
          m.color.copy(u.ghostBase.color).multiplyScalar(.22);
          if(m.emissive)m.emissive.setRGB(.16,0,0);
          m.opacity=.78;
        }else{
          m.color.copy(u.ghostBase.color);
          if(m.emissive&&u.ghostBase.emissive)m.emissive.copy(u.ghostBase.emissive);
          m.opacity=u.ghostBase.opacity;
        }
        // pas de needsUpdate : couleur, émission et opacité sont de simples uniforms (le matériau est déjà transparent).
      });
    });
  }

  function disposeObject(object){
    if(!object)return;
    activeDynamic.delete(object);

    object.traverse(node=>{
      if(!node.isMesh)return;

      if(node.material){
        (Array.isArray(node.material)?node.material:[node.material])
          .forEach(m=>m&&m.dispose());
      }
    });

    if(object.parent){
      object.parent.remove(object);
    }
  }

  async function initialize(){
    parts=await BrickCatalog.load();

    if(!selectedId&&parts.length&&!handEmpty){
      selectedId=parts[0].id;
    }

    if(selectedId){
      selected=await loadPart(selectedId);
    }

    return parts;
  }

  function list(){
    return parts.slice();
  }

  // Affiche l'erreur directement dans le menu (la console n'est pas toujours ouverte).
  function markPartError(id,error){
    document.querySelectorAll('[data-part-id="'+id+'"]').forEach(button=>{
      const entry=parts.find(p=>p.id===id);
      const next=button.nextElementSibling;
      if(next&&next.classList.contains('part-error'))next.remove();
      button.style.borderColor=error?'#ff5a5a':'';
      button.title=error?String(error.message||error):'';
      if(!error)return;
      const note=document.createElement('div');
      note.className='part-error';
      note.style.cssText='margin:2px 0 4px;padding:4px 8px;font-size:12px;color:#ff9a9a;text-align:left';
      note.textContent='Pièce indisponible : '+String(error.message||error);
      button.after(note);
    });
  }

  async function select(id){
    resetManual();resetOrient();
    const entry=parts.find(p=>p.id===id);
    if(!entry)return false;

    let template;
    try{
      template=await loadPart(id);
      if(template.userData.partNoConnectors)throw new Error(template.userData.partNoConnectors);   // affichable en miniature, mais impossible à poser sans connecteur
      markPartError(id,null);
    }catch(error){
      console.error('[Construction] chargement impossible de '+entry.name+' :',error);
      markPartError(id,error);
      throw error;
    }

    selectedId=id;
    selected=template;
    handEmpty=false;
    if(pendingAssembly)cancelAssembly();   // un autre choix de pièce annule l'assemblage en attente (sinon place() poserait l'ancien)

    if(ghost){
      disposeObject(ghost);
      ghost=null;
      ghostKey='';
    }

    lastCandidate=null;
    lastGhostState='';

    return true;
  }

  function selectIndex(index){
    if(parts[index]){
      return select(parts[index].id);
    }

    return Promise.resolve(false);
  }

  function selectedPart(){
    const part=parts.find(p=>p.id===selectedId);

    return part?{
      ...part,
      connectors:selected&&selected.userData.partConnectorSummary
    }:null;
  }

  function renderOptions(container,onSelect){
    container.textContent='';

    const groups=new Map();

    parts.forEach(part=>{
      if(!groups.has(part.category)){
        groups.set(part.category,[]);
      }

      groups.get(part.category).push(part);
    });

    groups.forEach((items,category)=>{
      const heading=document.createElement('div');
      heading.className='part-category';
      heading.textContent=category;
      container.appendChild(heading);

      items.forEach(part=>{
        const button=document.createElement('button');

        button.type='button';
        button.className='part-option';
        button.dataset.partId=part.id;
        button.textContent=part.name;
        button.setAttribute('aria-pressed',String(part.id===selectedId));
        button.classList.toggle('on',part.id===selectedId);

        button.onclick=()=>onSelect(part.id);

        container.appendChild(button);
      });
    });
  }

  function refreshOptions(container){
    container.querySelectorAll('[data-part-id]').forEach(button=>{
      const on=button.dataset.partId===selectedId;

      button.classList.toggle('on',on);
      button.setAttribute('aria-pressed',String(on));
    });
  }

  function clearAssemblyGhosts(){
    assemblyGhosts.forEach(entry=>{if(entry.object)disposeObject(entry.object);});
    assemblyGhosts=[];
  }
  async function prepareAssembly(specs){
    if(!Array.isArray(specs)||!specs.length)return false;
    if(!parts.length)await initialize();
    const clean=specs.map(s=>({kind:'part',id:String(s.id||''),color:Number(s.color),matrix:Array.isArray(s.matrix)?s.matrix.slice():null}));
    const invalid=clean.find(s=>!parts.some(p=>p.id===s.id)||!Number.isInteger(s.color)||s.color<0||s.color>0xffffff||!s.matrix||s.matrix.length!==16||!s.matrix.every(Number.isFinite));
    if(invalid){console.warn('[Construction] pièce invalide dans assemblage',invalid);return false;}
    // Charger toutes les géométries avant de modifier l'état de placement :
    // une erreur ne laisse jamais un ghost partiel ou un import bloqué.
    const templatesReady=await Promise.all(clean.map(s=>loadPart(s.id)));
    await select(clean[0].id);
    clean.oriented=!!specs[0].oriented;
    pendingAssembly=clean;
    clearAssemblyGhosts();
    for(let i=1;i<clean.length;i++){
      const object=clonePart(templatesReady[i],clean[i].color,true);
      object.visible=false;scene.add(object);
      assemblyGhosts.push({object,spec:clean[i]});
    }
    lastCandidate=null;lastGhostState='';lastGhostUpdate=0;
    // Le placement groupé doit rester actif même si le menu catalogue vient d'être fermé.
    if(typeof window.setBuildMode==='function'&&!window.build)window.setBuildMode(true);
    return true;
  }
  // Matrices de travail réutilisées : cette fonction est appelée à chaque recalcul du fantôme ET à chaque pas de fitAssembly, pour chaque pièce
  // tenue ; elle créait avant 3 matrices par pièce et par appel. Les matrices d'origine sont lues une seule fois.
  const _asmDelta=new THREE.Matrix4(),_asmWork=new THREE.Matrix4();
  function applyAssemblyGhosts(){
    if(!pendingAssembly||!ghost||!ghost.visible)return;
    ghost.updateMatrixWorld(true);
    const inverse=pendingAssembly.baseInverse||(pendingAssembly.baseInverse=new THREE.Matrix4().fromArray(pendingAssembly[0].matrix).invert());
    _asmDelta.multiplyMatrices(ghost.matrixWorld,inverse);
    for(const entry of assemblyGhosts){
      const m=entry.m||(entry.m=new THREE.Matrix4().fromArray(entry.spec.matrix));
      _asmWork.multiplyMatrices(_asmDelta,m).decompose(entry.object.position,entry.object.quaternion,entry.object.scale);
      entry.object.updateMatrix();
      entry.object.updateMatrixWorld(true);
      entry.object.visible=true;
    }
  }
  // Les pièces d'un assemblage en attente (hors la première, déjà validée par chooseCandidate) doivent, elles aussi,
  // ne rien traverser : relief, briques du monde, joueur, pièces posées.
  let lastBlocker=null;
  function assemblyCollides(context){
    const previous=context.freeGround;
    context.freeGround=true;   // les tenons du terrain ne bloquent que l'accroche principale
    try{
      // La pièce qui gênait au dernier essai est testée d'abord : un essai bloqué coûte alors une pièce au lieu de toutes.
      const hits=entry=>!!(entry&&entry.object&&collides(entry.object,null,null,null,context));
      if(assemblyGhosts.includes(lastBlocker)&&hits(lastBlocker))return true;
      const found=assemblyGhosts.find(entry=>entry!==lastBlocker&&hits(entry));
      if(found)lastBlocker=found;
      return !!found;
    }finally{context.freeGround=previous;}
  }
  // Collision de TOUT l'assemblage (pièce d'ancrage + les autres), sans exiger l'emboîtement sur un tenon du terrain.
  function wholeAssemblyCollides(context){
    const previous=context.freeGround;
    context.freeGround=true;
    try{
      rejectReason='';
      if(collides(ghost,null,null,null,context))return true;
      return assemblyCollides(context);
    }finally{context.freeGround=previous;}
  }
  // L'ancrage (première pièce, ex. le châssis) est posé par emboîtement, mais d'autres pièces de l'assemblage peuvent
  // descendre plus bas que lui (roues d'une voiture…) et traverseraient alors le sol, une brique ou une pièce posée.
  // On remonte donc l'assemblage ENTIER, d'un bloc : d'abord de la hauteur exacte qui dégage le relief, puis, s'il reste un
  // obstacle (brique du monde, pièce posée), par paliers puis dichotomie pour qu'il repose dessus sans flotter.
  // Renvoie false si aucune hauteur raisonnable ne convient (le fantôme est alors affiché en foncé).
  function fitAssembly(candidate,context){
    if(!pendingAssembly||!assemblyGhosts.length)return true;
    if(!assemblyCollides(context))return true;                 // rien ne gêne
    if(candidate&&candidate.smartAssembly)return false;        // accroché par une barre / pince : le remonter la détacherait : pose telle quelle
    if(rejectReason==='joueur')return false;                    // monter n'y changerait rien
    const y0=ghost.position.y;
    const liftTo=extra=>{ghost.position.y=y0+extra;ghost.updateMatrixWorld(true);applyAssemblyGhosts();};
    const finish=extra=>{liftTo(extra);candidate.lifted=extra>.0005;return true;};

    // 1) relief : hauteur exacte pour que la pièce la plus basse repose sur le sol
    let need=0;
    assemblyGhosts.forEach(entry=>{
      if(!entry.object)return;
      for(const box of worldBoxes(entry.object))need=Math.max(need,terrainHeightForBox(box,context.terrainCache)-box.min.y);
    });
    if(need>PHYSICS.maxLift){liftTo(0);return false;}
    if(need>.0005)liftTo(need);
    if(!wholeAssemblyCollides(context))return finish(need);

    // 2) autres obstacles : paliers de 0,1 jusqu'à trouver une hauteur libre…
    if(rejectReason==='joueur'){liftTo(0);return false;}
    const STEP=.1,MAX_STEPS=Math.max(1,Math.round((PHYSICS.maxLift-need)/STEP));
    let low=need,found=false;
    for(let i=1;i<=MAX_STEPS;i++){
      liftTo(need+i*STEP);
      if(!wholeAssemblyCollides(context)){found=true;break;}
      low=need+i*STEP;
    }
    if(!found){liftTo(0);return false;}
    // …puis dichotomie entre le dernier palier bloqué et le premier libre (précision ≈ 6 mm).
    let high=low+STEP;
    for(let i=0;i<4;i++){
      const mid=(low+high)/2;
      liftTo(mid);
      if(wholeAssemblyCollides(context))low=mid;else high=mid;
    }
    return finish(high);
  }
  // Pose « posé sur le sol » d'un ensemble tenu (grosse figurine aux pièces orientées dans tous les sens, pieds compris…) quand aucun accrochage ne convient
  // ou que la pose accrochée ferait traverser le sol à une partie de l'ensemble : l'ensemble garde son orientation d'origine (R : quarts de tour), est centré sur le point
  // visé, puis descendu / remonté d'un bloc de la hauteur EXACTE qui fait reposer sa partie la plus basse sur le relief, sans l'enfoncer ni le laisser flotter.
  // S'il reste un obstacle (brique du monde, pièce posée), il est remonté par paliers puis dichotomie, comme fitAssembly(). Renvoie un candidat « groundRest », ou null
  // (et remet le fantôme dans son état précédent) si aucune hauteur raisonnable ne convient (obstacle sur le joueur, trop haut…).
  const GROUND_REST_HINT='Posé sur le sol : aucun accrochage possible avec cette orientation (R : tourner)';
  const MANUAL_HINT='Orientation libre, posée sur la surface · molette : tourner · Maj + molette : basculer · Alt + molette : pencher · Retour arrière : réinitialiser';
  const GROUND_BASE_HINT='Posé sur la pièce saisie : l\u2019ensemble repose sur la face tenue (R : tourner)';
  // Face d'appui de la pièce saisie (celle qui suit le curseur), dans le repère d'ORIGINE de l'ensemble : un modèle construit à l'horizontale (couché sur le dos, pieds sur le côté)
  // se posait sur sa queue, parce que sa seule orientation connue était celle de la construction. La pièce tenue est une « semelle » quand :
  //  · elle est au bord de l'ensemble de ce côté (sa face extérieure touche l'enveloppe de l'ensemble) et de ce côté du centre ;
  //  · elle y présente des creux d'emboîtement (dessous de plaque / de brique) et aucun tenon ni axe dirigé vers l'extérieur.
  // Un toit à tenons, un panneau lisse sur le flanc d'une maison… ne sont jamais pris pour un dessous : l'ensemble garde alors son orientation.
  // Renvoie un vecteur monde unitaire (±X, ±Y, ±Z) à tourner vers le bas, ou null. Mis en cache pour l'assemblage en cours.
  function assemblyBaseDirection(){
    const pa=pendingAssembly;
    if(!pa||pa.oriented||!ghost||!ghost.userData.partBoxes)return null;
    if(pa.baseDirDone&&pa.baseDirOwner===ghost)return pa.baseDir;
    pa.baseDirDone=true;pa.baseDirOwner=ghost;pa.baseDir=null;
    try{
      const anchorMatrix=new THREE.Matrix4().fromArray(pa[0].matrix);
      const anchorBoxes=worldBoxesFrom(localBoxesOf(ghost),anchorMatrix),all=[...anchorBoxes];
      assemblyGhosts.forEach(entry=>{if(entry.object)all.push(...worldBoxesFrom(localBoxesOf(entry.object),new THREE.Matrix4().fromArray(entry.spec.matrix)));});
      if(!anchorBoxes.length||all.length<=anchorBoxes.length)return null;   // pièce seule : rien à orienter
      const whole=boundsOf(all),anchorBounds=boundsOf(anchorBoxes);
      if(whole.isEmpty()||anchorBounds.isEmpty())return null;
      const centre=whole.getCenter(new THREE.Vector3()),anchorCentre=anchorBounds.getCenter(new THREE.Vector3()),size=whole.getSize(new THREE.Vector3());
      const rotation=new THREE.Matrix4().extractRotation(anchorMatrix);
      const connectors=(ghost.userData.partConnectors||[]).map(c=>({c,axis:new THREE.Vector3(...c.axis).applyMatrix4(rotation).normalize()}));
      let best=null;
      for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
        const bound=sign>0?whole.max.getComponent(axis):-whole.min.getComponent(axis);
        const reach=sign>0?anchorBounds.max.getComponent(axis):-anchorBounds.min.getComponent(axis);
        const gap=bound-reach;
        if(gap>.6)continue;                                                                     // pas au bord de l'ensemble de ce côté
        if((anchorCentre.getComponent(axis)-centre.getComponent(axis))*sign<Math.max(.4,size.getComponent(axis)*.075))continue;   // pas du côté de cette face
        const direction=new THREE.Vector3();direction.setComponent(axis,sign);
        const facing=connectors.filter(k=>k.axis.dot(direction)>.7);
        if(facing.some(k=>k.c.role==='output'))continue;                                        // tenon / axe vers l'extérieur : ce n'est pas un dessous
        const sockets=facing.filter(k=>k.c.role==='input'&&k.c.type==='socket'&&!k.c.hole).length;
        if(!sockets)continue;
        const score=-gap+Math.min(sockets,8)*.01;
        if(!best||score>best.score)best={direction,score};
      }
      pa.baseDir=best?best.direction:null;
    }catch(error){console.warn('[Construction] face d\u2019appui de l\u2019ensemble :',error&&error.message||error);}
    return pa.baseDir;
  }
  // La face d'appui de la pose actuelle du fantôme regarde-t-elle vers le bas ?
  function baseFacesDown(direction){
    const base=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().fromArray(pendingAssembly[0].matrix));
    const turned=direction.clone().applyQuaternion(ghost.quaternion.clone().multiply(base.invert()));
    return turned.y<-.7;
  }
  function groundRestPose(target){
    if(!ghost||!target||target.locked)return null;
    if(!pendingAssembly&&!manualOn)return null;                       // une pièce seule ne se pose ainsi que sur ordre du joueur (orientation libre)
    if(target.kind!=='terrain'&&target.kind!=='brick'&&!manualOn)return null;   // visée sur une pièce : on ne pose pas l'ensemble au sol, loin sous elle (sauf orientation libre : il se pose dessus)
    const aim=target.hit&&target.hit.point;
    if(!aim)return null;
    const saved={p:ghost.position.clone(),q:ghost.quaternion.clone(),s:ghost.scale.clone()};
    const restore=()=>{ghost.position.copy(saved.p);ghost.quaternion.copy(saved.q);ghost.scale.copy(saved.s);ghost.updateMatrix();ghost.updateMatrixWorld(true);ghost.visible=true;applyAssemblyGhosts();};
    const members=()=>[ghost,...assemblyGhosts.map(e=>e.object).filter(Boolean)];
    const allBoxes=()=>{const list=[];members().forEach(o=>list.push(...worldBoxes(o)));return list;};
    const moveBy=(dx,dy,dz)=>{ghost.position.x+=dx;ghost.position.y+=dy;ghost.position.z+=dz;ghost.updateMatrix();ghost.updateMatrixWorld(true);applyAssemblyGhosts();};
    try{
      // Orientation d'origine de l'ensemble, tournée pour que la face d'appui de la pièce saisie (semelle, dessous) regarde vers le bas si elle est connue, puis de `rot` quarts
      // de tour autour de la verticale. Sans face d'appui reconnue, l'orientation d'origine est conservée.
      const base=pendingAssembly?new THREE.Matrix4().fromArray(pendingAssembly[0].matrix):new THREE.Matrix4(),turn=typeof rot==='number'?rot:0;
      const baseDirection=pendingAssembly?assemblyBaseDirection():null,reorient=new THREE.Matrix4();
      if(baseDirection)reorient.makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(baseDirection,new THREE.Vector3(0,-1,0)));
      const free=manualOn?new THREE.Matrix4().makeRotationFromQuaternion(manualQ):new THREE.Matrix4();   // réglage du joueur, par-dessus l'orientation de départ
      free.multiply(new THREE.Matrix4().makeRotationY((turn%4)*Math.PI/2)).multiply(reorient).multiply(base).decompose(ghost.position,ghost.quaternion,ghost.scale);
      ghost.visible=true;ghost.updateMatrix();ghost.updateMatrixWorld(true);
      applyAssemblyGhosts();
      let bounds=boundsOf(allBoxes());
      if(bounds.isEmpty()){restore();return null;}
      // Centré (en x / z) sur le point visé.
      const centre=bounds.getCenter(new THREE.Vector3());
      moveBy(aim.x-centre.x,0,aim.z-centre.z);
      // Hauteur exacte : la boîte qui demande le plus haut relief (ou qui est la plus proche de lui, si l'ensemble est en l'air) donne le calage.
      const context=createCollisionContext();context.freeGround=true;
      let lift=-Infinity;
      for(const box of allBoxes()){
        const ground=terrainHeightForBox(box,context.terrainCache);
        if(Number.isFinite(ground))lift=Math.max(lift,ground-box.min.y);
      }
      if(!Number.isFinite(lift)){restore();return null;}
      if(Math.abs(lift)>.0005)moveBy(0,lift,0);
      // Autres obstacles (brique du monde, pièce posée, joueur) : on remonte l'ensemble entier jusqu'à ce qu'il soit libre.
      rejectReason='';
      if(wholeAssemblyCollides(context)){
        if(rejectReason==='joueur'){restore();return null;}
        const y0=ghost.position.y,liftTo=extra=>{moveBy(0,y0+extra-ghost.position.y,0);};
        const STEP=.1,MAX_STEPS=Math.max(1,Math.round(PHYSICS.maxLift/STEP));
        let low=0,found=false;
        for(let i=1;i<=MAX_STEPS;i++){
          liftTo(i*STEP);
          if(!wholeAssemblyCollides(context)){found=true;break;}
          if(rejectReason==='joueur')break;
          low=i*STEP;
        }
        if(!found){restore();return null;}
        let high=low+STEP;
        for(let i=0;i<4;i++){const mid=(low+high)/2;liftTo(mid);if(wholeAssemblyCollides(context))low=mid;else high=mid;}
        liftTo(high);
      }
      return {parent:null,child:null,turn:0,free:true,groundRest:true,lifted:true,hint:manualOn?MANUAL_HINT:(baseDirection?GROUND_BASE_HINT:GROUND_REST_HINT),collisionContext:context};
    }catch(error){
      console.warn('[Construction] pose au sol de l\u2019ensemble :',error&&error.message||error);
      restore();return null;
    }
  }
  function cancelAssembly(){
    resetManual();resetOrient();
    const held=grab;grab=null;
    pendingAssembly=null;clearAssemblyGhosts();
    if(held)reinsertGrab(held,null);   // un morceau saisi n'est jamais perdu : il retourne où il était
    lastCandidate=null;lastGhostState='';
  }

  // ======================= Miroir de l'assemblage tenu =======================
  //>>mirror
  // Une réflexion n'est pas une rotation : chaque pièce doit être remplacée par une pièce (elle-même, ou sa jumelle gauche / droite)
  // placée par une rotation propre qui reproduit son image dans le miroir. L (réflexion locale A → B) est cherchée sur la géométrie :
  // monde' = S · M · L⁻¹, avec S le miroir du monde.
  const MIRROR_PAIRS=[['41769','41770'],['41767','41768'],['43722','43723'],['24307','24299'],['29119','29120'],['41747','41748'],['54383','54384'],
    ['50304','50305'],['47397','47398'],['6564','6565'],['3933','3934'],['50955','50956'],['41764','41765'],['42060','42061'],['77180','77182']];
  const MIRROR_NORMALS=[[1,0,0],[0,0,1],[1,0,1],[1,0,-1],[0,1,0]];
  const MIRROR_TOL=.03,MIRROR_CELL=.25;
  function mirrorShape(template){
    const triangles=[],points=new Map(),box=new THREE.Box3(),grid=new Map();
    template.updateMatrixWorld(true);
    const toLocal=template.matrixWorld.clone().invert(),m=new THREE.Matrix4();
    template.traverse(node=>{
      if(!node.isMesh)return;
      const position=node.geometry.attributes.position,index=node.geometry.index,count=index?index.count:position.count;
      m.multiplyMatrices(toLocal,node.matrixWorld);
      for(let i=0;i+2<count;i+=3){
        const v=[0,1,2].map(k=>new THREE.Vector3().fromBufferAttribute(position,index?index.getX(i+k):i+k).applyMatrix4(m));
        const triangle=new THREE.Triangle(v[0],v[1],v[2]),bounds=new THREE.Box3().setFromPoints(v).expandByScalar(MIRROR_TOL);
        v.forEach(p=>{points.set(p.toArray().map(x=>Math.round(x*200)).join(),p);box.expandByPoint(p);});
        triangles.push(triangle);
        const lo=bounds.min.toArray().map(x=>Math.floor(x/MIRROR_CELL)),hi=bounds.max.toArray().map(x=>Math.floor(x/MIRROR_CELL));
        for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++){
          const key=x+','+y+','+z;let cell=grid.get(key);if(!cell)grid.set(key,cell=[]);cell.push(triangle);
        }
      }
    });
    const all=[...points.values()],step=Math.max(1,Math.ceil(all.length/1500));
    return {grid,box,points:all.filter((p,i)=>i%step===0)};
  }
  // part des points de `from`, transformés par `matrix`, qui tombent sur la surface de `to`
  function mirrorCover(from,to,matrix){
    const p=new THREE.Vector3(),q=new THREE.Vector3();let hits=0;
    for(const point of from.points){
      p.copy(point).applyMatrix4(matrix);
      const cell=to.grid.get([p.x,p.y,p.z].map(x=>Math.floor(x/MIRROR_CELL)).join());
      if(cell&&cell.some(t=>t.closestPointToPoint(p,q).distanceToSquared(p)<=MIRROR_TOL*MIRROR_TOL))hits++;
    }
    return from.points.length?hits/from.points.length:0;
  }
  // meilleure réflexion locale qui transforme la forme `a` en la forme `b`
  function mirrorFit(a,b){
    let best={score:0,matrix:new THREE.Matrix4().makeScale(-1,1,1)};
    const ca=a.box.getCenter(new THREE.Vector3()),cb=b.box.getCenter(new THREE.Vector3());
    for(const raw of MIRROR_NORMALS){
      const n=new THREE.Vector3(...raw).normalize(),{x,y,z}=n;
      const matrix=new THREE.Matrix4().set(1-2*x*x,-2*x*y,-2*x*z,0, -2*x*y,1-2*y*y,-2*y*z,0, -2*x*z,-2*y*z,1-2*z*z,0, 0,0,0,1);
      matrix.setPosition(cb.clone().sub(ca.clone().applyMatrix4(matrix)));
      const moved=a.box.clone().applyMatrix4(matrix);
      if(moved.min.distanceTo(b.box.min)>.1||moved.max.distanceTo(b.box.max)>.1)continue;
      let score=mirrorCover(a,b,matrix);
      if(score>best.score)score=Math.min(score,mirrorCover(b,a,matrix.clone().invert()));
      if(score>best.score)best={score,matrix};
      if(best.score>.999)break;
    }
    return best;
  }
  function mirrorCandidates(id){
    const base=v=>(String(v).match(/^\d+/)||[String(v)])[0],own=base(id);
    const wanted=new Set([own]);
    MIRROR_PAIRS.forEach(([a,b])=>{if(a===own)wanted.add(b);if(b===own)wanted.add(a);});
    return parts.map(p=>p.id).filter(other=>other!==id&&wanted.has(base(other)));
  }
  //<<mirror
  async function mirrorSpecs(source){
    if(!parts.length)await initialize();
    const shapes=new Map(),choices=new Map();
    const shape=async id=>{if(!shapes.has(id))shapes.set(id,mirrorShape(await loadPart(id)));return shapes.get(id);};
    let doubtful=0;
    for(const spec of source){
      if(!choices.has(spec.id)){
        const a=await shape(spec.id);
        let best={id:spec.id,...mirrorFit(a,a)};
        if(best.score<.995)for(const id of mirrorCandidates(spec.id)){
          const fit=mirrorFit(a,await shape(id));
          if(fit.score>best.score)best={id,...fit};
        }
        choices.set(spec.id,best);
      }
      if(choices.get(spec.id).score<.97)doubtful++;
    }
    const x0=source[0].matrix[12],world=new THREE.Matrix4().makeScale(-1,1,1).setPosition(2*x0,0,0);
    const specs=source.map(spec=>{
      const choice=choices.get(spec.id);
      const matrix=world.clone().multiply(new THREE.Matrix4().fromArray(spec.matrix)).multiply(choice.matrix.clone().invert());
      return {...spec,id:choice.id,matrix:matrix.toArray()};
    });
    return {specs,doubtful};
  }
  let mirrorBusy=false;
  async function mirrorAssembly(){
    if(mirrorBusy)return false;
    if(!pendingAssembly){buildHint('Miroir : prends d\u2019abord une construction (mains vides puis clic dessus, ou depuis la bibliothèque)',3500);return false;}
    mirrorBusy=true;
    try{
      const source=pendingAssembly,{specs,doubtful}=await mirrorSpecs(source);
      if(pendingAssembly!==source)return false;   // la main a changé pendant le chargement
      specs[0].oriented=source.oriented;
      const wasGrab=!!grab;
      cancelAssembly();   // un morceau saisi retourne à sa place : on tient une copie en miroir
      if(!await prepareAssembly(specs)){buildHint('Miroir impossible',2000);return false;}
      hintHoldUntil=performance.now()+3000;
      buildHint((wasGrab?'Copie en miroir en main (l\u2019original reste en place)':'Construction inversée en miroir')+
        (doubtful?' · '+doubtful+' pièce(s) sans jumelle exacte : à vérifier':''),3500);
      return true;
    }catch(error){console.warn('[Construction] miroir impossible :',error);buildHint('Miroir impossible',2000);return false;}
    finally{mirrorBusy=false;}
  }

  // ======================= Mains vides : saisir un morceau posé et le déplacer =======================
  // Sans rien en main, on saisit le morceau visé (la pièce et tout ce qui lui est rigidement lié ; Maj : la pièce seule) et on le pose ailleurs,
  // exactement comme un assemblage enregistré, copié puis collé (même accroche, mêmes collisions), mais sans rien enregistrer ni recréer :
  // les pièces d'origine sont mises de côté, puis REPLACÉES à la pose avec leur identité (le réseau voit un déplacement, pas une suppression
  // suivie d'un ajout). Échap les remet où elles étaient.
  function emptyHand(){
    if(pendingAssembly)cancelAssembly();
    if(selectedId)handBeforeEmpty=selectedId;
    handEmpty=true;selectedId=null;selected=null;
    if(ghost){disposeObject(ghost);ghost=null;ghostKey='';}
    ghostAxis=null;ghostBall=null;ghostHinge=null;lastCandidate=null;lastGhostState='';lastGhostUpdate=0;
    if(typeof ui==='function')ui();
    buildHint('Mains vides · clic : saisir le morceau visé · Maj + clic : une seule pièce · A : reprendre une pièce',3000);
    return true;
  }
  function toggleEmptyHand(){
    if(!handEmpty)return emptyHand();
    const id=handBeforeEmpty||(parts[0]&&parts[0].id);
    if(id)select(id).then(()=>{if(typeof ui==='function')ui();}).catch(()=>{});
    return false;
  }
  // Pièce posée sous la visée (même règle que removeAt : rien derrière le relief ou un mur du monde).
  function aimedPlacedObject(){
    rc.setFromCamera(mouse,cam);
    const roots=[...placed.values()];
    if(!roots.length)return null;
    const hit=rc.intersectObjects(roots,true)[0];
    if(!hit)return null;
    const brickHit=rayWorldBricks(rc.ray,90),terrainHit=rayTerrain(rc.ray,90);
    if((brickHit&&brickHit.t<hit.distance-.02)||(terrainHit&&terrainHit.t<hit.distance-.02))return null;
    return rootPart(hit.object);
  }
  const isGrabbable=o=>!!o&&o.parent===scene&&!dynamicObjects.has(o)&&!activeDynamic.has(o)&&placed.get(o.userData.placementId)===o;
  // Renvoie false tout de suite s'il n'y a rien à saisir, sinon une promesse (la saisie se termine dans le même tour : types déjà chargés).
  function grabAt(single){
    if(grabBusy||grab||pendingAssembly||eyedropper||!build||slideDrag||pivotDrag||ballDrag)return false;
    const root=aimedPlacedObject();
    if(!isGrabbable(root)){buildHint('Rien à saisir ici',1200);return false;}
    let members=single?[root]:connectedPartsOf(root).filter(isGrabbable);
    members=[root].concat(members.filter(o=>o!==root));   // la pièce visée en premier : c'est elle qui suit le curseur
    const specs=members.map(o=>{o.updateWorldMatrix(true,false);return {kind:'part',id:o.userData.partId,color:o.userData.partColor||0xffffff,matrix:o.matrixWorld.toArray()};});
    const wasEmpty=handEmpty,previousId=selectedId;
    grabBusy=true;
    return prepareAssembly(specs).then(ok=>{
      if(!ok){buildHint('Saisie impossible',1500);return false;}
      grab={members:members.map((object,i)=>({object,orig:specs[i].matrix,removed:false})),wasEmpty,previousId};
      members.forEach(o=>{placed.delete(o.userData.placementId);placedCollisionData.delete(o);if(o.parent)o.parent.remove(o);});
      placementRevision++;lastCandidate=null;lastGhostState='';lastGhostUpdate=0;
      detachUnsupportedAssemblies();   // ce qui reposait sur le morceau tombe, comme s'il avait été retiré
      buildHint('Morceau saisi : '+members.length+' pièce'+(members.length>1?'s':'')+' · clic : poser · Échap : annuler',2500);
      return true;
    }).catch(error=>{console.warn('[Construction] saisie impossible :',error);return false;}).finally(()=>{grabBusy=false;});
  }
  // Remet les pièces saisies dans `placed`, à leur pose d'origine ou déplacées de `delta` (matrice monde appliquée à toutes).
  function reinsertGrab(held,delta){
    const m=new THREE.Matrix4();
    held.members.forEach(member=>{
      const object=member.object;
      if(member.removed){disposeObject(object);return;}   // supprimée à distance pendant qu'on la tenait
      m.fromArray(member.orig);
      if(delta)m.premultiply(delta);
      m.decompose(object.position,object.quaternion,object.scale);
      object.matrixAutoUpdate=true;
      if(!object.parent)scene.add(object);
      object.updateMatrix();object.updateMatrixWorld(true);
      placedCollisionData.delete(object);
      placed.set(object.userData.placementId,object);
      placedCollisionData.set(object,placedDataFor(object));
    });
    placementRevision++;lastCandidate=null;lastGhostState='';
    settleSoon(60);
  }
  // Retour à l'état d'avant la saisie : mains vides si elles l'étaient, sinon la pièce qu'on avait.
  function restoreHand(held){
    if(held.wasEmpty){const keep=handBeforeEmpty;emptyHand();handBeforeEmpty=keep;}   // Q reprendra la pièce d'avant, pas celle du morceau
    else if(held.previousId&&held.previousId!==selectedId)select(held.previousId).then(()=>{if(typeof ui==='function')ui();}).catch(()=>{});
  }
  function cancelGrab(){
    const held=grab;
    if(!held)return false;
    cancelAssembly();
    restoreHand(held);
    return true;
  }


  // Petit message de construction : dit pourquoi une pose est refusée (fantôme foncé ou clic sans effet). Vide = masqué.
  let hintEl=null,hintText='',hintTimer=0;
  let hintHoldUntil=0;   // message de confirmation (pipette) : ne pas l'effacer tout de suite au prochain recalcul du fantôme
  function buildHint(text,duration){
    if(!text&&performance.now()<hintHoldUntil)return;
    if(text===hintText&&!duration)return;
    hintText=text;clearTimeout(hintTimer);
    if(!text){if(hintEl)hintEl.style.display='none';return;}
    if(!hintEl){
      hintEl=document.createElement('div');
      hintEl.style.cssText='position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:40;max-width:80vw;padding:6px 12px;border-radius:8px;'+
        'background:rgba(20,20,24,.82);color:#ffd9d9;font:13px/1.3 system-ui,sans-serif;pointer-events:none;text-align:center';
      document.body.appendChild(hintEl);
    }
    hintEl.textContent=text;hintEl.style.display='block';
    if(duration)hintTimer=setTimeout(()=>{hintText='';hintEl.style.display='none';},duration);
  }

  // ======================= Liaison assistée (Ctrl+F ou Ctrl+clic) =======================
  // Le joueur marque des pièces posées ; le fantôme de la pièce en main propose la pose qui en relie le plus (au moins 2).
  //>>link-solver
  // child : connecteurs de la pièce en main, dans son repère ; targets : connecteurs libres des pièces marquées, repère monde.
  // rules : {canConnect(a,b), mode(a,b) → 'ball' | 'rigid' | 'line', maxTilt}
  function solveLinks(child,targets,rules){
    const V=THREE.Vector3,UP=new V(0,1,0),TOL=.12,pairs=child.map(c=>[]),found=new Map();
    child.forEach((c,i)=>targets.forEach(t=>{
      if(!rules.canConnect(c.connector,t.connector))return;
      const depth=rules.mode(c.connector,t.connector)==='ball'?0:Math.min(c.connector.depth||0,t.connector.depth||0);
      pairs[i].push({t,goal:t.position.clone().addScaledVector(t.axis,-depth),mode:rules.mode(c.connector,t.connector)});
    }));
    const oriented=(c,pair,q)=>{
      const dot=c.axis.clone().applyQuaternion(q).dot(pair.t.axis);
      if(pair.mode==='ball')return Math.acos(Math.max(-1,Math.min(1,-dot)))<=rules.maxTilt;
      if(c.hinge&&pair.t.hinge&&Math.abs(c.hinge.clone().applyQuaternion(q).dot(pair.t.hinge))<.98)return false;
      return pair.mode==='line'?Math.abs(dot)>.98:dot<-.98;
    };
    let tries=0;
    for(let i=0;i<child.length;i++)for(let k=i+1;k<child.length;k++){
      const v=child[k].position.clone().sub(child[i].position),len=v.length();
      if(len<.05)continue;
      for(const a of pairs[i])for(const b of pairs[k]){
        if(a.t.object===b.t.object||++tries>20000)continue;
        const w=b.goal.clone().sub(a.goal);
        if(Math.abs(w.length()-len)>TOL*1.5)continue;
        const n=w.normalize(),q0=new THREE.Quaternion().setFromUnitVectors(v.clone().normalize(),n);
        // angle autour de la droite des deux liaisons qui amène « from » au plus près de « to »
        const twist=(from,to)=>{const u=from.clone().applyQuaternion(q0);u.addScaledVector(n,-u.dot(n));const t=to.clone().addScaledVector(n,-to.dot(n));
          return u.lengthSq()<1e-6||t.lengthSq()<1e-6?0:Math.atan2(n.dot(u.clone().cross(t)),u.dot(t));};
        const angles=[twist(UP,UP),twist(child[i].axis,a.t.axis.clone().negate()),twist(child[k].axis,b.t.axis.clone().negate())];
        for(let d=0;d<24;d++)angles.push(d*Math.PI/12);
        for(const angle of angles){
          const q=new THREE.Quaternion().setFromAxisAngle(n,angle).multiply(q0);
          if(!oriented(child[i],a,q)||!oriented(child[k],b,q))continue;
          const position=a.goal.clone().sub(child[i].position.clone().applyQuaternion(q))
            .add(b.goal.clone().sub(child[k].position.clone().applyQuaternion(q))).multiplyScalar(.5);
          const linked=new Set();let links=0,first=null,align=0;
          child.forEach((c,m)=>{
            const at=c.position.clone().applyQuaternion(q).add(position);
            const hit=pairs[m].find(pr=>pr.goal.distanceTo(at)<=TOL&&oriented(c,pr,q));
            if(hit){links++;linked.add(hit.t.object);align-=c.axis.clone().applyQuaternion(q).dot(hit.t.axis);if(!first)first={child:c,target:hit.t};}
          });
          if(linked.size<2)continue;
          const score=linked.size*1000+links*10+align*2+UP.clone().applyQuaternion(q).y;
          const key=[position.x,position.y,position.z].map(x=>Math.round(x*4)).join()+'|'+[UP,new V(1,0,0)].map(e=>e.clone().applyQuaternion(q).toArray().map(x=>Math.round(x*2)).join()).join();
          if(!found.has(key)||found.get(key).score<score)found.set(key,{position,quaternion:q,score,links,pieces:linked.size,first});
        }
      }
    }
    return [...found.values()].sort((a,b)=>b.score-a.score).slice(0,48);
  }
  //<<link-solver
  const linkMarks=new Map();   // pièce posée → cadre de surbrillance
  let linkRevision=0,linkCache={key:'',list:[]};
  function unmark(object){
    const box=linkMarks.get(object);
    if(box){scene.remove(box);box.geometry.dispose();box.material.dispose();}
    linkMarks.delete(object);linkRevision++;lastGhostState='';lastGhostUpdate=0;
  }
  function clearMarks(){[...linkMarks.keys()].forEach(unmark);}
  function toggleMark(){
    const object=aimedPlacedObject();
    if(!object||!isPlacedObject(object)){hintHoldUntil=performance.now()+2000;buildHint('Ctrl+F : vise une pièce déjà posée',2000);return;}
    if(anchorLock)setAnchorLock(null);
    if(linkMarks.has(object))unmark(object);
    else{
      const box=new THREE.Box3Helper(placedDataFor(object).bounds.clone().expandByScalar(.05),0x00e5ff);
      box.material.depthTest=false;box.material.transparent=true;box.renderOrder=999;scene.add(box);
      linkMarks.set(object,box);linkRevision++;lastGhostState='';lastGhostUpdate=0;
    }
    showVariantBadge(linkMarks.size?linkMarks.size+' pièce(s) à relier · V : autre pose · clic : poser · Échap : annuler':'Liaison annulée');
  }
  function linkProposals(){
    const key=ghostKey+'|'+linkRevision+'|'+placementRevision;
    if(linkCache.key===key)return linkCache.list;
    ghost.position.set(0,0,0);ghost.quaternion.identity();ghost.updateMatrixWorld(true);
    const child=connectorRecords(ghost),targets=[];
    // un connecteur déjà occupé par une autre pièce n'est pas proposé
    const others=[...placed.values()].map(o=>({o,records:null,bounds:placedDataFor(o).bounds}));
    linkMarks.forEach((box,object)=>connectorRecords(object).forEach(t=>{
      const busy=others.some(x=>x.o!==object&&x.bounds.distanceToPoint(t.position)<1&&(x.records||(x.records=connectorRecords(x.o)))
        .some(r=>BrickConnectors.canConnect(r.connector,t.connector)&&r.position.distanceTo(t.position)<=Math.min(r.connector.depth||0,t.connector.depth||0)+.12));
      if(!busy)targets.push(t);
    }));
    const list=solveLinks(child,targets,{canConnect:(a,b)=>BrickConnectors.canConnect(a,b),maxTilt:BALL_MAX_TILT,
      mode:(a,b)=>isBallPair(a,b)?'ball':(isSlidePair(a,b)||isGripPair(a,b))?'line':'rigid'});
    linkCache={key,list};return list;
  }
  function linkGhost(){
    const key=selectedId+'/'+COLORS[color];
    if(!ghost||ghostKey!==key){if(ghost)disposeObject(ghost);ghost=clonePart(selected,COLORS[color],true);scene.add(ghost);ghostKey=key;}
    lastCandidate=null;ghostBall=ghostHinge=ghostAxis=null;
    const list=linkProposals();
    if(!list.length){ghost.visible=false;buildHint('Aucune pose ne relie ces pièces avec celle en main (Échap : annuler)');return;}
    let pose=null,context=null;
    for(let n=0;n<list.length&&!pose;n++){
      const p=list[(variantStep+n)%list.length];
      ghost.position.copy(p.position);ghost.quaternion.copy(p.quaternion);ghost.updateMatrixWorld(true);
      context=createCollisionContext();
      if(!collides(ghost,p.first.target.object,p.first.target.connector,p.first.child.connector,context))pose=p;
    }
    ghost.visible=true;
    if(!pose){tintGhost(ghost,true);buildHint('Liaison bloquée : '+(rejectReason||'collision'));return;}
    tintGhost(ghost,false);buildHint('Liaison de '+pose.pieces+' pièces · clic : poser · V : autre pose');
    lastCandidate={target:{kind:'part',object:pose.first.target.object},revision:placementRevision,
      candidate:{parent:pose.first.target.connector,child:pose.first.child.connector,linked:true,collisionContext:context}};
  }
  window.addEventListener('keydown',e=>{
    if(typeof build==='undefined'||!build||eyedropper)return;
    const t=e.target;if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.isContentEditable))return;
    if(e.key==='Escape'&&linkMarks.size){clearMarks();e.preventDefault();e.stopImmediatePropagation();return;}
    if(!(e.ctrlKey||e.metaKey)||e.altKey||String(e.key).toLowerCase()!=='f')return;
    e.preventDefault();e.stopImmediatePropagation();   // sinon le navigateur ouvre sa recherche
    if(!e.repeat)toggleMark();
  },true);
  let axisKeyHeld=false;
  window.addEventListener('keydown',e=>{
    if(String(e.key||'').toLowerCase()!=='r'||e.ctrlKey||e.metaKey||e.altKey)return;
    if(typeof build==='undefined'||!build||eyedropper||manualOn||!ghostAxis)return;
    const t=e.target;if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.tagName==='SELECT'||t.isContentEditable))return;
    const c=ghostAxis.candidate;if(isGripPair(c.parent,c.child))return;   // barre / pince : gestion habituelle
    e.preventDefault();e.stopImmediatePropagation();axisKeyHeld=true;
    if(e.repeat)return;
    gripFlipStep^=1;lastGhostState='';lastGhostUpdate=0;
    buildHint('Axe : sens d\u2019accroche '+(gripFlipStep?'inversé':'normal')+' · R pour inverser',1500);
  },true);
  window.addEventListener('keyup',e=>{
    if(!axisKeyHeld||String(e.key||'').toLowerCase()!=='r')return;
    axisKeyHeld=false;e.preventDefault();e.stopImmediatePropagation();
  },true);
  let linkClick=false;
  window.addEventListener('pointerdown',e=>{
    linkClick=e.button===0&&e.ctrlKey&&typeof build!=='undefined'&&build&&!eyedropper&&e.target===renderer.domElement;
    if(linkClick){e.preventDefault();e.stopImmediatePropagation();toggleMark();}
  },true);
  ['mousedown','pointerup','mouseup','click','contextmenu'].forEach(type=>window.addEventListener(type,e=>{
    if(linkClick){e.preventDefault();e.stopImmediatePropagation();}
  },true));

  // ======================= Rotules d'un assemblage tenu =======================
  const HELD_BALL_ZONE=.9;   // rayon (≈ 18 LDU) autour d'une boule engagée où les boîtes voxélisées des deux morceaux peuvent se chevaucher
  const isBallRecord=r=>isBallConn(r.connector);
  const heldBallRecords=()=>[ghost,...assemblyGhosts.map(e=>e.object)].filter(Boolean).flatMap(o=>connectorRecords(o).filter(isBallRecord));
  function placedBallRecords(){
    const out=[];
    placed.forEach(o=>{if((o.userData.partConnectors||[]).some(isBallConn))out.push(...connectorRecords(o).filter(isBallRecord));});
    return out;
  }
  let zoneCache={key:'',list:[]};
  function heldBallZones(){
    if(!pendingAssembly||!ghost)return [];
    ghost.updateMatrixWorld(true);
    const key=placementRevision+'|'+assemblyGhosts.length+'|'+ghost.matrixWorld.elements.map(v=>v.toFixed(3)).join();
    if(zoneCache.key!==key){
      const world=placedBallRecords();
      zoneCache={key,list:heldBallRecords().filter(h=>world.some(w=>isBallPair(h.connector,w.connector)&&h.position.distanceTo(w.position)<=BALL_LINK*2))
        .map(h=>({center:h.position,radius:HELD_BALL_ZONE*ballScale(h.connector)}))};
    }
    return zoneCache.list;
  }
  // Viser une boule (ou une coque) posée : n'importe quelle coque (ou boule) du morceau tenu peut s'y accrocher.
  // V : autre jonction du morceau tenu · R : quart de tour du morceau.
  let ballAsmCache={key:'',pose:null};
  function ballAssemblyCandidate(target){
    if(!target.object)return null;
    const aim=target.point||(target.hit&&target.hit.point);
    if(!aim)return null;
    const all=placedBallRecords();
    // une boule déjà logée dans une coque n'est plus proposée
    const free=t=>!all.some(o=>o.object!==t.object&&isBallPair(o.connector,t.connector)&&o.position.distanceTo(t.position)<=BALL_LINK);
    const spot=all.filter(r=>r.object===target.object&&free(r)).sort((a,b)=>a.position.distanceToSquared(aim)-b.position.distanceToSquared(aim))[0];
    if(!spot)return null;
    // connecteurs du morceau tenu, dans le repère d'origine de l'assemblage
    const held=[];
    [ghost,...assemblyGhosts.map(e=>e.object)].forEach((o,i)=>{
      const spec=pendingAssembly[i];if(!o||!spec)return;
      const m=new THREE.Matrix4().fromArray(spec.matrix);
      (o.userData.partConnectors||[]).forEach(c=>{if(isBallPair(c,spot.connector))held.push({c,connector:c,position:new THREE.Vector3(...c.position).applyMatrix4(m),axis:new THREE.Vector3(...c.axis).transformDirection(m)});});
    });
    if(!held.length)return null;
    const key=[selectedId,placementRevision,variantStep,rollStep,spot.position.toArray().map(v=>v.toFixed(2)),pendingAssembly.length,pl.x.toFixed(1),pl.z.toFixed(1)].join('|');
    const base=new THREE.Matrix4().fromArray(pendingAssembly[0].matrix),context=createCollisionContext();
    context.clearance=ASSEMBLY_CLEARANCE;
    const apply=(h,turn)=>{
      const q=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),turn*Math.PI/2);
      const shift=spot.position.clone().sub(h.position.clone().applyQuaternion(q));
      new THREE.Matrix4().compose(shift,q,new THREE.Vector3(1,1,1)).multiply(base).decompose(ghost.position,ghost.quaternion,ghost.scale);
      ghost.updateMatrixWorld(true);applyAssemblyGhosts();
    };
    let pose=ballAsmCache.key===key?ballAsmCache.pose:null;
    const place=x=>{
      new THREE.Matrix4().compose(x.position,x.quaternion,new THREE.Vector3(1,1,1)).multiply(base).decompose(ghost.position,ghost.quaternion,ghost.scale);
      ghost.updateMatrixWorld(true);applyAssemblyGhosts();
    };
    if(!pose){
      // 1) au moins deux rotules à la fois, avec l'orientation complète (le morceau peut être basculé)
      const span=held.reduce((v,a)=>held.reduce((w,b)=>Math.max(w,a.position.distanceTo(b.position)),v),0);
      const near=all.filter(t=>free(t)&&t.position.distanceTo(spot.position)<=Math.max(4,span+.5));
      const list=solveLinks(held,near,{canConnect:isBallPair,mode:()=>'ball',maxTilt:BALL_MAX_TILT})
        // x.position est la translation appliquée aux coordonnées d'origine de l'assemblage, pas un point de la scène :
        // on garde les poses dont l'une des rotules tenues tombe sur la boule / coque visée.
        .filter(x=>x.first&&held.some(h=>h.position.clone().applyQuaternion(x.quaternion).add(x.position).distanceTo(spot.position)<=.12))
        // cols les mieux alignés d'abord (le score général pouvait préférer une pose penchée de quelques degrés)
        .map(x=>({...x,neck:held.reduce((sum,h)=>{const p=h.position.clone().applyQuaternion(x.quaternion).add(x.position),t=near.find(n=>isBallPair(h.connector,n.connector)&&n.position.distanceTo(p)<=.12);
          return t?sum-h.axis.clone().applyQuaternion(x.quaternion).dot(t.axis):sum;},0)}))
        .sort((a,b)=>(b.links-a.links)||(Math.round(b.neck*1000)-Math.round(a.neck*1000))||(b.score-a.score)).slice(0,16);
      for(let n=0;n<list.length&&!pose;n++){
        const x=list[(variantStep+n)%list.length];place(x);
        if(!wholeAssemblyCollides(context))pose={x};
      }
      if(!pose&&list.length)pose={x:list[variantStep%list.length],blocked:true,reason:rejectReason};
    }
    if(!pose){
      for(let n=0;n<held.length&&!pose;n++){
        const h=held[(variantStep+n)%held.length];
        for(let t=0;t<4&&!pose;t++){apply(h,(rollStep+t)%4);if(!wholeAssemblyCollides(context))pose={h,turn:(rollStep+t)%4};}
      }
      if(!pose)pose={h:held[variantStep%held.length],turn:rollStep%4,blocked:true,reason:rejectReason};
    }
    ballAsmCache={key,pose};
    if(pose.x){
      place(pose.x);
      assemblyInfo='';assemblyDiag=pose.x.links+' rotules reliées · V = autre pose';
      return{parent:pose.x.first.target.connector,child:pose.x.first.child.connector,turn:0,smartAssembly:true,assemblyPart:0,collisionContext:context,
        blocked:!!pose.blocked,reason:pose.reason,usedTarget:{kind:'part',object:pose.x.first.target.object}};
    }
    apply(pose.h,pose.turn);
    assemblyInfo='';assemblyDiag='Rotule : V = autre jonction du morceau tenu · R = tourner';
    return{parent:spot.connector,child:pose.h.c,turn:pose.turn,smartAssembly:true,assemblyPart:0,collisionContext:context,
      blocked:!!pose.blocked,reason:pose.reason,usedTarget:{kind:'part',object:spot.object}};
  }

  // Gros ensemble tenu : tant que la souris / la caméra / le joueur bougent, on ne fait que DÉPLACER le fantôme (aucune recherche
  // d'accroche ni collision). Le calcul précis a lieu une seule fois, après BIG_IDLE_MS d'immobilité.
  const BIG_ASSEMBLY=30,BIG_IDLE_MS=140;
  let bigState='',bigMoved=0,bigOffset=null;
  function previewBigAssembly(){
    const target=anchorLock?lockedTarget():pickTarget();
    if(!target)return;
    const aim=target.point||target.hit&&target.hit.point;
    if(!aim)return;
    ghost.updateMatrixWorld(true);
    const key=[ghost.id,rot,assemblyGhosts.length,...ghost.quaternion.toArray().map(v=>v.toFixed(3))].join('|');
    if(!bigOffset||bigOffset.key!==key){
      applyAssemblyGhosts();
      const all=[...worldBoxes(ghost)];
      assemblyGhosts.forEach(e=>all.push(...worldBoxes(e.object)));
      const b=boundsOf(all),c=b.getCenter(new THREE.Vector3());
      bigOffset={key,v:ghost.position.clone().sub(new THREE.Vector3(c.x,b.min.y,c.z))};
    }
    ghost.position.copy(aim).add(bigOffset.v);
    ghost.updateMatrixWorld(true);applyAssemblyGhosts();
    ghost.visible=true;assemblyGhosts.forEach(e=>e.object.visible=true);
    lastCandidate=null;
    buildHint('Gros ensemble : immobilise la souris un instant pour l\u2019accrocher');
  }
  // F puis saisie d'un ensemble : TOUTES les connexions entre la pièce tenue (cliquée) et la pièce verrouillée.
  // La souris choisit le point de la pièce verrouillée (toutes faces), V / Maj+V fait défiler les poses à ce point.
  function lockedAssemblyCandidate(target){
    const owner=target.object,children=ghost.userData.partConnectors||[];
    const spots=[];
    for(const parent of owner.userData.partConnectors||[]){
      const mates=children.filter(c=>BrickConnectors.canConnect(parent,c));
      if(!mates.length)continue;
      const position=worldConnector(owner,parent).position;
      let spot=spots.find(x=>x.position.distanceTo(position)<.05);
      if(!spot)spots.push(spot={position,pairs:[]});
      mates.forEach(child=>spot.pairs.push({parent,child}));
    }
    if(!spots.length)return null;
    spots.sort((a,b)=>aimRay.distanceSqToPoint(a.position)-aimRay.distanceSqToPoint(b.position));
    const poses=[],seen=new Set();
    for(const {parent,child} of spots[0].pairs){
      for(const flip of (isSlidePair(parent,child)||isGripPair(parent,child))?[false,true]:[false])for(let roll=0;roll<4;roll++){
        BrickConnectors.connect(owner,parent,ghost,child,roll,flip);
        ghost.updateMatrixWorld(true);
        const id=ghost.matrixWorld.elements.map(v=>Math.round(v*50)).join(',');
        if(!seen.has(id)){seen.add(id);poses.push({parent,child,roll,position:ghost.position.clone(),quaternion:ghost.quaternion.clone()});}
      }
    }
    const context=createCollisionContext();context.freeGround=true;context.clearance=ASSEMBLY_CLEARANCE;
    const apply=pose=>{ghost.position.copy(pose.position);ghost.quaternion.copy(pose.quaternion);ghost.updateMatrixWorld(true);applyAssemblyGhosts();};
    const count=poses.length,start=((variantStep%count)+count)%count,step=variantStep<0?-1:1,limit=performance.now()+120;
    let index=start,blocked=true,reason='';
    // On saute les poses gênées (tout l'ensemble est testé) ; si aucune n'est libre, on montre la demandée en foncé.
    for(let n=0;n<count&&(n===0||performance.now()<limit);n++){
      const i=((start+n*step)%count+count)%count;
      apply(poses[i]);rejectReason='';
      if(!wholeAssemblyCollides(context)){index=i;blocked=false;break;}
      if(n===0)reason=rejectReason||'collision';
    }
    const pose=poses[index];apply(pose);
    assemblyDiag='';
    showVariantBadge('Connexion '+(index+1)+'/'+count+' sur ce point'+(blocked?' (gênée : '+reason+')':'')+' · V / Maj+V : suivante / précédente · souris : autre point');
    return {parent:pose.parent,child:pose.child,turn:pose.roll,smartAssembly:true,lockedAssembly:true,collisionContext:context,...(blocked?{blocked:true,reason}:{})};
  }
  // Plateaux tournants : viser (à peu près) une moitié posée avec un ensemble qui porte l'autre moitié suffit, quelle que soit la pièce cliquée.
  // R : quarts de tour. La paire est centrée exactement ; les contacts autour du pivot sont tolérés (boîtes de collision en escalier).
  const TURNTABLE_AIM=2.5;
  function turntableCandidate(){
    const members=assemblyMembers();
    if(!members)return null;
    const held=[];members.forEach(m=>(m.object.userData.partConnectors||[]).forEach(c=>{if(c.turntable)held.push({m,c});}));
    if(!held.length)return null;
    rc.setFromCamera(mouse,cam);
    let best=null;
    for(const owner of placed.values()){
      if(owner.parent!==scene||dynamicObjects.has(owner))continue;
      for(const parent of owner.userData.partConnectors||[]){
        if(!parent.turntable)continue;
        const world=worldConnector(owner,parent),distance=rc.ray.distanceToPoint(world.position);
        if(distance>TURNTABLE_AIM||(best&&distance>=best.distance))continue;
        const mate=held.find(h=>BrickConnectors.canConnect(parent,h.c));
        if(mate)best={owner,parent,world,distance,mate};
      }
    }
    if(!best)return null;
    const {owner,parent,world,mate}=best,child=mate.c,turn=(((Number(rot)||0)%4)+4)%4;
    BrickConnectors.connect(owner,parent,mate.m.object,child,turn);
    mate.m.object.updateMatrixWorld(true);
    poseAssembly(members,mate.m,mate.m.object.matrixWorld.clone());
    ghost.updateMatrixWorld(true);
    const exclude=new Set([owner]),hingeLine={point:world.position.clone(),dir:world.axis.clone().normalize(),radius:2.2};
    const context=createCollisionContext();
    Object.assign(context,{freeGround:true,clearance:ASSEMBLY_CLEARANCE,exclude,hingeLine});
    rejectReason='';
    const blocked=wholeAssemblyCollides(context),reason=blocked?rejectReason||'collision':'';
    assemblyDiag=blocked?'Plateau tournant : gêné par '+reason+' (R : tourner)':'';
    if(!blocked)showVariantBadge('Plateau tournant accroché · R : quart de tour');
    return {parent,child,turn,smartAssembly:true,turntableSnap:true,exclude,hingeLine,assemblyPart:mate.m.index,collisionContext:context,...(blocked?{blocked:true,reason}:{})};
  }
  function updateGhostImpl(){
    if(eyedropper){   // pipette armée : aucun fantôme, la visée sert à choisir une pièce
      if(!build)setEyedropper(false);
      else{if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);lastCandidate=null;buildHint(EYEDROPPER_HINT);return;}
    }
    if(slideDrag||ballDrag){if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);lastCandidate=null;return;}   // glissement Technic en cours
    const state=[
      build,linkRevision,selectedId,COLORS[color],rot,rollStep,gripFlipStep,variantStep,holeStep,manualOn?manualQ.x.toFixed(4)+','+manualQ.y.toFixed(4)+','+manualQ.z.toFixed(4)+','+manualQ.w.toFixed(4):'',placementRevision,anchorLock?'L'+(anchorLock.object.userData.placementId||'?'):'',
      mouse.x.toFixed(3),mouse.y.toFixed(3),
      cam.position.x.toFixed(3),cam.position.y.toFixed(3),cam.position.z.toFixed(3),
      cam.quaternion.x.toFixed(4),cam.quaternion.y.toFixed(4),
      cam.quaternion.z.toFixed(4),cam.quaternion.w.toFixed(4),
      cam.fov,cam.aspect,
      pl.x.toFixed(3),pl.y.toFixed(3),pl.z.toFixed(3),
      // Pièces en mouvement (assemblage qui tombe, véhicule) : la cible bouge sans que la souris ni la caméra bougent. Sans ce terme le
      // fantôme restait figé à l'ancienne position de la cible, puis « sautait » (plus haut / ailleurs) au prochain mouvement.
      (fallingAssemblies.size||activeDynamic.size)?Math.floor(performance.now()/GHOST_MAX_INTERVAL):0
    ].join('|');

    if(state===lastGhostState)return;

    const now=performance.now();
    if(build&&selected&&pendingAssembly&&!anchorLock&&ghost&&ghostKey===selectedId+'/'+COLORS[color]&&assemblyGhosts.length>=BIG_ASSEMBLY){
      if(state!==bigState){bigState=state;bigMoved=now;}
      if(now-bigMoved<BIG_IDLE_MS){previewBigAssembly();return;}
    }
    // Intervalle adaptatif : si le dernier recalcul a coûté X ms, on attend au moins ~2X avant le suivant
    // (≤ 1/3 du temps d'image consacré au fantôme), entre 30 et 160 ms. Sur un PC rapide rien ne change.
    if(now-lastGhostUpdate<Math.min(GHOST_MAX_INTERVAL,Math.max(GHOST_UPDATE_INTERVAL,ghostCost*2)))return;
    lastGhostUpdate=now;
    lastGhostState=state;
    ghostComputed=true;

    if(!build||!selected){
      if(anchorLock&&!build)setAnchorLock(null);
      if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
      lastCandidate=null;buildHint('');
      return;
    }

    if(linkMarks.size){
      [...linkMarks.keys()].forEach(o=>{if(placed.get(o.userData.placementId)!==o)unmark(o);});
      if(linkMarks.size>=2&&!pendingAssembly){assemblyGhosts.forEach(e=>e.object.visible=false);linkGhost();return;}
    }

    const tPick=performance.now();
    const target=anchorLock?lockedTarget():pickTarget();
    ghostPhases={pick:performance.now()-tPick,pièces_tenues:pendingAssembly?assemblyGhosts.length+1:1};

    if(!target){
      if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
      lastCandidate=null;
      return;
    }

    const key=selectedId+'/'+COLORS[color];

    if(!ghost||ghostKey!==key){
      if(ghost)disposeObject(ghost);

      ghost=clonePart(selected,COLORS[color],true);
      scene.add(ghost);
      ghostKey=key;
    }

    const tCandidate=performance.now();
    let candidate=null;
    const ghostSaved={p:ghost.position.clone(),q:ghost.quaternion.clone(),s:ghost.scale.clone()};
    searchDeadline=tCandidate+CANDIDATE_BUDGET_MS;
    try{
    if(pendingAssembly&&target.locked)candidate=lockedAssemblyCandidate(target);
    if(!candidate&&pendingAssembly&&!target.locked)candidate=turntableCandidate();
    if(!candidate&&manualOn&&!target.locked&&(target.kind==='terrain'||target.kind==='brick'))candidate=groundRestPose(target);   // orientation libre sur le sol / une brique du monde : posé dessus, jamais dedans
    if(!candidate&&pendingAssembly&&!target.locked&&target.kind==='part')candidate=ballAssemblyCandidate(target);
    if(!candidate&&pendingAssembly&&assemblyGhosts.length&&!target.locked)candidate=chooseAssemblyCandidate(target);   // accroche par la pièce de l'assemblage qui s'y prête (barre dans pince…)
    if(pendingAssembly&&assemblyInfo){showVariantBadge(candidate&&candidate.smartAssembly&&!candidate.blocked?assemblyDiag:assemblyInfo+(assemblyDiag?' — '+assemblyDiag:''));if(assemblyInfo!==assemblyInfoLogged){assemblyInfoLogged=assemblyInfo;console.info('[Construction] accroche d\u2019assemblage : '+assemblyInfo+(assemblyDiag?' — '+assemblyDiag:''));}}
    if(!candidate)candidate=target.locked?chooseCandidateCore(target,ghost):chooseCandidate(target,ghost);
    }catch(error){
      if(error!==SEARCH_TIMEOUT)throw error;
      ghost.position.copy(ghostSaved.p);ghost.quaternion.copy(ghostSaved.q);ghost.scale.copy(ghostSaved.s);ghost.updateMatrixWorld(true);
      candidate={parent:null,child:null,turn:0,free:true,blocked:true,reason:'recherche d\u2019accroche trop longue : bouge un peu la souris'};
      if(debugOn)console.info('[Construction] recherche d\u2019accroche interrompue après '+Math.round(performance.now()-tCandidate)+' ms (budget '+CANDIDATE_BUDGET_MS+' ms).');
    }finally{searchDeadline=Infinity;}
    ghostPhases.accroche=performance.now()-tCandidate;
    // Orientation libre : aucune accroche valable (ou bloquée) → l'objet se pose sur ce qu'on vise (pièce comprise) à sa hauteur d'appui exacte.
    if(manualOn&&!target.locked&&(!candidate||(candidate.blocked&&!candidate.groundRest))){const rest=groundRestPose(target);if(rest)candidate=rest;}
    // Aucun accrochage possible (ou accrochage bloqué) pour un ensemble tenu et visée sur le sol : on propose de le poser à plat sur le sol plutôt que d'afficher un fantôme foncé dans le relief.
    if(pendingAssembly){
      let wantRest=!candidate||(candidate.blocked&&!candidate.smartAssembly);
      // Accrochage valable, mais la face tenue (semelle d'un modèle construit à l'horizontale…) ne regarde pas vers le sol : l'ensemble se poserait sur son flanc ou sa queue.
      if(!wantRest&&candidate&&!candidate.smartAssembly&&!candidate.groundRest&&!target.locked&&(target.kind==='terrain'||target.kind==='brick')){
        const baseDirection=assemblyBaseDirection();
        if(baseDirection&&!baseFacesDown(baseDirection))wantRest=true;
      }
      if(wantRest){
        const rest=groundRestPose(target);
        if(rest)candidate=rest;
      }
    }
    assemblySmartOn=!!(candidate&&candidate.smartAssembly);
    ghostBall=candidate&&candidate.ball&&candidate.parent&&candidate.ballOwner?{owner:candidate.ballOwner,connector:candidate.parent,child:candidate.child}:null;   // molette : rotule courante du fantôme (même foncé)
    ghostHinge=candidate&&candidate.hinge&&candidate.parent&&candidate.hingeOwner?{owner:candidate.hingeOwner,connector:candidate.parent}:null;   // molette : charnière courante du fantôme (même foncé)
    ghostAxis=candidate&&candidate.slide&&candidate.parent?{target:candidate.usedTarget||target,candidate}:null;   // molette : accroche courante du fantôme (même foncé)   // R retourne l'assemblage tant que l'accroche intelligente est celle affichée (même si l'écran est resté immobile > 1,5 s)

    if(!candidate){
      ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
      lastCandidate=null;buildHint(pendingAssembly?assemblyDiag:'');
      if(debugOn){const text='aucune pose possible (dernier refus : '+(rejectReason||'aucun')+', cible : '+target.kind+')';if(text!==lastLogged){lastLogged=text;console.info('[Construction] '+text);}}
      return;
    }

    ghost.visible=true;
    if(candidate.blocked){
      // Placement possible en théorie, empêché par un obstacle : fantôme foncé, rien n'est posable.
      tintGhost(ghost,true);
      lastCandidate=null;buildHint('Pose impossible : '+(candidate.reason||'collision'));
      applyAssemblyGhosts();
      assemblyGhosts.forEach(entry=>tintGhost(entry.object,true));
      if(debugOn){const text='pose bloquée ('+candidate.reason+')';if(text!==lastLogged){lastLogged=text;console.info('[Construction] '+text);}}
      return;
    }
    tintGhost(ghost,false);buildHint(candidate.ball?BALL_HINT:(candidate.groundRest?(candidate.hint||GROUND_REST_HINT):(pendingAssembly&&!candidate.smartAssembly?assemblyDiag:'')));
    if(!candidate.smartAssembly&&!candidate.groundRest)settleOnGround(ghost);   // jamais enfoncée dans le relief / une brique du monde : elle repose exactement dessus
    assemblyGhosts.forEach(entry=>tintGhost(entry.object,false));
    lastCandidate={
      target:candidate.usedTarget||target,
      candidate,
      revision:placementRevision
    };
    applyAssemblyGhosts();
    let fitted=true;
    if(pendingAssembly&&assemblyGhosts.length){
      const tFit=performance.now();
      fitted=fitAssembly(candidate,candidate.collisionContext||createCollisionContext());
      ghostPhases.ajustement=performance.now()-tFit;
    }
    if(!fitted&&pendingAssembly&&!candidate.smartAssembly&&!candidate.groundRest){
      const rest=groundRestPose(target);
      if(rest){
        candidate=rest;fitted=true;
        tintGhost(ghost,false);assemblyGhosts.forEach(entry=>tintGhost(entry.object,false));
        lastCandidate={target,candidate,revision:placementRevision};
        buildHint(candidate.hint||GROUND_REST_HINT);
      }
    }
    if(!fitted){
      // Même après avoir remonté l'assemblage, une pièce reste bloquée : fantôme foncé (visible), rien n'est posable.
      tintGhost(ghost,true);assemblyGhosts.forEach(entry=>tintGhost(entry.object,true));
      lastCandidate=null;
      buildHint('Assemblage bloqué : '+(rejectReason||'collision')+(candidate.smartAssembly?' (accroche par la pièce n° '+(candidate.assemblyPart+1)+')':''));
      if(debugOn){const text='assemblage bloqué ('+(rejectReason||'collision')+')';if(text!==lastLogged){lastLogged=text;console.info('[Construction] '+text);}}
      return;
    }
  }

  function updateGhost(){
    const t=performance.now();
    ghostComputed=false;
    try{updateGhostImpl();}
    catch(error){console.error('[Construction] updateGhost a échoué :',error);throw error;}
    const d=performance.now()-t;
    if(ghostComputed)ghostCost=ghostCost*.5+d*.5;   // seulement quand un vrai recalcul a eu lieu (lissage : un pic isolé ne ralentit pas durablement)
    if(d>40&&t-(updateGhost.lastWarn||0)>1000){
      updateGhost.lastWarn=t;
      const detail=Object.entries(ghostPhases).map(([k,v])=>k+' '+(k==='pièces_tenues'?v:v.toFixed(0)+' ms')).join(', ');
      console.warn('[Construction] updateGhost lent : '+d.toFixed(0)+' ms (pièces posées : '+placed.size+(detail?' ; '+detail:'')+')');
    }
  }

  // ======================= Connexions, appuis et chute =======================
  // Les pièces reliées par des connecteurs forment un composant rigide. Un composant est « soutenu » s'il repose
  // sur le relief, une brique du monde ou un autre composant soutenu ; sinon il tombe tout droit (translation
  // pure) jusqu'au premier appui. La distance de chute est calculée une fois : pas d'intégration de rotation,
  // d'où des atterrissages exacts, alignés sur la grille.
  // Connecteurs en repère monde d'une pièce : recalculés seulement si sa matrice a changé depuis le dernier calcul
  // (avant : tous les connecteurs de TOUTES les pièces étaient reconstruits à chaque évaluation d'équilibre, donc à chaque pose).
  function cachedConnectorRecords(object){
    object.updateWorldMatrix(true,false);
    const data=placedDataFor(object),e=object.matrixWorld.elements,m=data.recordMatrix;
    if(data.records&&m){
      let same=true;
      for(let i=0;i<16;i++)if(m[i]!==e[i]){same=false;break;}
      if(same)return data.records;
    }
    data.records=connectorRecords(object);data.grid=recordGrid(data.records);data.recordMatrix=e.slice();
    return data.records;
  }
  // Creux rond posé au centre d'un carré de 4 tenons (1x1 round plate…, voir virtualGapRecords()) : aucune paire tenon / creux réelle ne le relie à la pièce
  // du dessous, donc le graphe de connexions le laissait seul. Posé seul il tenait (il repose sur la plaque), mais dès qu'une pièce se clipsait sur son tenon,
  // {pièce ronde + pièce du dessus} formait un composant sans appui, qui « sortait » comme déconnecté. On relie donc un creux rond aux 4 tenons qui
  // l'entourent (à √2 × 10 LDU, tenons tournés vers lui, sommet dans la hauteur d'un tenon) tant qu'aucun tenon ne l'emboîte réellement.
  // `link(a,b)` reçoit les deux pièces à solidariser.
  function linkGapSockets(records,grid,link){
    const unit=LDRAW_SCALE,studRadius=6*unit,diagonal=Math.SQRT2*10*unit,lateralTol=1*unit,realLateral=3*unit,rise=5*unit;
    const asStud={type:'stud',role:'output',radius:studRadius};
    const delta=new THREE.Vector3();
    records.forEach(s=>{
      const c=s.connector;
      if(c.type!=='socket'||c.role!=='input'||c.hole||c.rod||c.hollow||!BrickConnectors.canConnect(asStud,c))return;
      const found=[];let engaged=false;
      forNearbyRecords(grid,s.position,b=>{
        const k=b.connector;
        if(b.object===s.object||k.type!=='stud'||k.role!=='output'||k.rod||Math.abs(k.radius-studRadius)>.5*unit||b.axis.dot(s.axis)>-.9)return false;
        delta.copy(b.position).sub(s.position);
        const along=delta.dot(s.axis),lateral=Math.sqrt(Math.max(0,delta.lengthSq()-along*along));
        if(along>.1||along<-rise)return false;                       // sommet du tenon entre le plan du creux et une hauteur de tenon au-dessus
        if(lateral<realLateral){engaged=true;return true;}            // un vrai tenon l'emboîte : liaison ordinaire
        if(Math.abs(lateral-diagonal)<=lateralTol)found.push(b);
        return false;
      });
      if(engaged||found.length<4)return;
      found.forEach(b=>link(s.object,b.object));
    });
  }
  function connectedComponents(){
    const objects=[...placed.values()];
    const records=[];
    objects.forEach(object=>{const list=cachedConnectorRecords(object);for(let i=0;i<list.length;i++)records.push(list[i]);});
    const grid=recordGrid(records);
    const parent=new Map(objects.map(o=>[o,o]));
    const find=o=>{
      let root=o;
      while(parent.get(root)!==root)root=parent.get(root);
      while(parent.get(o)!==root){const next=parent.get(o);parent.set(o,root);o=next;}
      return root;
    };
    records.forEach(a=>forNearbyRecords(grid,a.position,b=>{
      if(a.object!==b.object&&recordsLinked(a,b,LINK_FLOOR,LINK_PAD)){
        const ra=find(a.object),rb=find(b.object);
        if(ra!==rb)parent.set(ra,rb);
      }
      return false;
    }));
    linkGapSockets(records,grid,(a,b)=>{const ra=find(a),rb=find(b);if(ra!==rb)parent.set(ra,rb);});
    // Liaisons coulissantes (axe / pion dans un trou) : une pièce enfilée sur un axe reste solidaire de lui, où qu'elle ait glissé.
    const rods=records.filter(r=>r.connector.rod),holes=records.filter(r=>r.connector.hole);
    if(rods.length&&holes.length)for(const r of rods)for(const h of holes){
      if(r.object===h.object)continue;
      const reach=(r.connector.depth||0)+(h.connector.depth||0)+.3;
      if(r.position.distanceToSquared(h.position)>reach*reach)continue;
      const ra=find(r.object),rb=find(h.object);
      if(ra!==rb&&slideEngaged(r,h))parent.set(ra,rb);
    }
    const groups=new Map();
    objects.forEach(o=>{const r=find(o);if(!groups.has(r))groups.set(r,[]);groups.get(r).push(o);});
    return [...groups.values()];
  }

  function connectedPartsOf(object){
    return connectedComponents().find(component=>component.includes(object))||[object];
  }

  // ---------- Surfaces portantes ----------
  // Hauteur du sol sous un point : relief (si includeTerrain), briques générées du monde, pièces posées de `grid`.
  // Seules comptent les surfaces situées au plus SUPPORT_MARGIN au-dessus du point : on ne « monte » pas sur le flanc d'une pièce.
  const SUPPORT_CELL=2,SUPPORT_MARGIN=.5;
  const supportKey=(cx,cz)=>(cx+2048)*4096+(cz+2048);   // clé numérique : plus de chaîne construite à chaque requête
  function gridOfBoxes(objects){
    const grid=new Map();
    objects.forEach(object=>{
      placedDataFor(object).boxes.forEach(box=>{
        const x1=Math.floor(box.max.x/SUPPORT_CELL),z1=Math.floor(box.max.z/SUPPORT_CELL);
        for(let x=Math.floor(box.min.x/SUPPORT_CELL);x<=x1;x++)for(let z=Math.floor(box.min.z/SUPPORT_CELL);z<=z1;z++){
          const key=supportKey(x,z);let bucket=grid.get(key);
          if(!bucket){bucket=[];grid.set(key,bucket);}
          bucket.push(box);
        }
      });
    });
    return grid;
  }
  function floorHeight(x,y,z,grid,includeTerrain){
    let floor=includeTerrain?terrainTop(x,z,x,z):-Infinity;
    if(typeof bricksNear==='function'){
      for(const b of bricksNear(x,z,x,z)){
        const top=b.y+b.h;
        if(top<=y+SUPPORT_MARGIN&&top>floor&&x>=b.x-b.w/2&&x<=b.x+b.w/2&&z>=b.z-b.d/2&&z<=b.z+b.d/2)floor=top;
      }
    }
    const bucket=grid&&grid.get(supportKey(Math.floor(x/SUPPORT_CELL),Math.floor(z/SUPPORT_CELL)));
    if(bucket)for(const box of bucket){
      const top=boxTopAt(box,x,z,y+SUPPORT_MARGIN);
      if(top>floor)floor=top;
    }
    return floor;
  }
  let supportIndex=null,supportRevision=-1;
  function currentSupportIndex(){
    if(supportRevision!==placementRevision||!supportIndex){
      supportIndex=gridOfBoxes([...placed.values()].filter(o=>o.parent===scene&&!dynamicObjects.has(o)));
      supportRevision=placementRevision;
    }
    return supportIndex;
  }

  // ---------- Monde de collision 3D pour les corps rigides ----------
  // Toutes les surfaces sont des boîtes alignées sur les axes : sol de base (y=0), colonnes du relief, briques du monde
  // et pièces posées (hors pièces en mouvement). contact() renvoie la face la plus proche d'un point : distance signée
  // et normale (verticale pour un sol, horizontale pour un mur ou le flanc d'une pièce).
  function makeWorld(grid){
    const tb={min:{x:0,y:0,z:0},max:{x:0,y:0,z:0}};
    function contact(x,y,z,margin){
      const best=RigidBody.newBest();
      if(y<=margin){best.score=y-1e-4;best.gap=y;best.nx=0;best.ny=1;best.nz=0;best.found=true;}
      // Un monde dérivé (voir vehicle.js) peut fournir terrainContact(x,y,z,marge,best) : le relief est alors une surface lissée
      // (marches adoucies en rampes) au lieu d'une colonne par case, dont chaque marche est un mur pour les points du châssis.
      const smooth=this&&this.terrainContact;
      if(smooth)smooth.call(this,x,y,z,margin,best);
      else{
        const i0=Math.floor(x-margin+HALF),i1=Math.floor(x+margin+HALF),j0=Math.floor(z-margin+HALF),j1=Math.floor(z+margin+HALF);
        for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){
          const level=cellL(i,j);if(!(level>=1))continue;
          tb.min.x=i-HALF;tb.min.y=-50;tb.min.z=j-HALF;tb.max.x=i+1-HALF;tb.max.y=level*P;tb.max.z=j+1-HALF;
          RigidBody.boxContact(tb,x,y,z,margin,best);
        }
      }
      if(typeof bricksNear==='function'){
        for(const b of bricksNear(x-margin,z-margin,x+margin,z+margin)){
          tb.min.x=b.x-b.w/2;tb.min.y=b.y;tb.min.z=b.z-b.d/2;tb.max.x=b.x+b.w/2;tb.max.y=b.y+b.h;tb.max.z=b.z+b.d/2;
          RigidBody.boxContact(tb,x,y,z,margin,best);
        }
      }
      if(grid){
        const x1=Math.floor((x+margin)/SUPPORT_CELL),z1=Math.floor((z+margin)/SUPPORT_CELL);
        for(let cx=Math.floor((x-margin)/SUPPORT_CELL);cx<=x1;cx++)for(let cz=Math.floor((z-margin)/SUPPORT_CELL);cz<=z1;cz++){
          const bucket=grid.get(supportKey(cx,cz));
          if(bucket)for(const box of bucket)RigidBody.boxContact(box,x,y,z,margin,best);
        }
      }
      return best.found?best:null;
    }
    // Hauteur de la surface portante la plus haute sous (x,z) qui ne dépasse pas maxY (le relief compte toujours).
    const floor=(x,maxY,z)=>floorHeight(x,maxY-SUPPORT_MARGIN,z,grid,true);
    return {contact,floor};
  }
  const currentWorld=()=>makeWorld(currentSupportIndex());

  // ---------- Points de contact d'une pièce (repère de la pièce) : 8 coins + 6 centres de faces de son volume ----------
  const sampleCache=new WeakMap();
  function samplePoints(object){
    const boxes=object.userData.partBoxes||[];
    let points=sampleCache.get(boxes);
    if(!points){
      const bounds=new THREE.Box3();
      boxes.forEach(b=>{bounds.expandByPoint(new THREE.Vector3(...b.min));bounds.expandByPoint(new THREE.Vector3(...b.max));});
      points=[];
      if(!bounds.isEmpty()){
        const c=bounds.getCenter(new THREE.Vector3());
        for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z])points.push(new THREE.Vector3(x,y,z));
        points.push(new THREE.Vector3(bounds.min.x,c.y,c.z),new THREE.Vector3(bounds.max.x,c.y,c.z),
          new THREE.Vector3(c.x,bounds.min.y,c.z),new THREE.Vector3(c.x,bounds.max.y,c.z),
          new THREE.Vector3(c.x,c.y,bounds.min.z),new THREE.Vector3(c.x,c.y,bounds.max.z));
      }
      sampleCache.set(boxes,points);
    }
    return points;
  }

  // Masse (volume des boîtes), centre de masse et dimensions d'un ensemble de pièces.
  function massOf(component){
    let mass=0;
    const com=new THREE.Vector3(),bounds=new THREE.Box3(),tmp=new THREE.Vector3(),size=new THREE.Vector3();
    component.forEach(object=>placedDataFor(object).boxes.forEach(box=>{
      box.getSize(size);
      const volume=Math.max(1e-6,size.x*size.y*size.z);
      box.getCenter(tmp);com.addScaledVector(tmp,volume);mass+=volume;bounds.union(box);
    }));
    if(mass>0)com.multiplyScalar(1/mass);
    return {mass,com,bounds};
  }

  // Points de contact représentatifs : doublons fusionnés, extrêmes dans 26 directions conservés en priorité
  // (un coin perdu ferait s'enfoncer le corps dans le sol), le reste réparti régulièrement.
  function reducePoints(points,limit){
    const seen=new Map();
    points.forEach(p=>{const key=Math.round(p[0]*20)+','+Math.round(p[1]*20)+','+Math.round(p[2]*20);if(!seen.has(key))seen.set(key,p);});
    const unique=[...seen.values()];
    if(unique.length<=limit)return unique;
    const chosen=new Set();
    for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(let c=-1;c<=1;c++){
      if(!a&&!b&&!c)continue;
      let best=null,bestScore=-Infinity;
      unique.forEach(p=>{const s=p[0]*a+p[1]*b+p[2]*c;if(s>bestScore){bestScore=s;best=p;}});
      if(best)chosen.add(best);
    }
    const rest=unique.filter(p=>!chosen.has(p)),stride=Math.max(1,Math.ceil(rest.length/Math.max(1,limit-chosen.size)));
    rest.forEach((p,i)=>{if(i%stride===0&&chosen.size<limit)chosen.add(p);});
    return [...chosen];
  }

  // Description physique d'un ensemble de pièces (repère monde) : masse, centre de masse, tenseur d'inertie 3×3
  // (somme des boîtes + théorème des axes parallèles) et points de contact relatifs au centre de masse.
  // `pointObjects` (facultatif) limite les points de contact à certaines pièces.
  function describeBody(objects,pointObjects,limit=320){
    const {mass,com,bounds}=massOf(objects);
    const I=[0,0,0,0,0,0,0,0,0],size=new THREE.Vector3(),c=new THREE.Vector3();
    objects.forEach(object=>placedDataFor(object).boxes.forEach(box=>{
      box.getSize(size);box.getCenter(c);
      const m=Math.max(1e-6,size.x*size.y*size.z),dx=c.x-com.x,dy=c.y-com.y,dz=c.z-com.z,d2=dx*dx+dy*dy+dz*dz;
      I[0]+=m*((size.y*size.y+size.z*size.z)/12+d2-dx*dx);I[4]+=m*((size.x*size.x+size.z*size.z)/12+d2-dy*dy);I[8]+=m*((size.x*size.x+size.y*size.y)/12+d2-dz*dz);
      I[1]-=m*dx*dy;I[3]-=m*dx*dy;I[2]-=m*dx*dz;I[6]-=m*dx*dz;I[5]-=m*dy*dz;I[7]-=m*dy*dz;
    }));
    const points=[],v=new THREE.Vector3();
    (pointObjects||objects).forEach(object=>{
      object.updateMatrixWorld(true);
      samplePoints(object).forEach(p=>{v.copy(p).applyMatrix4(object.matrixWorld);points.push([v.x-com.x,v.y-com.y,v.z-com.z]);});
    });
    return {mass,com:com.clone(),inertia:I,points:reducePoints(points,limit),bounds};
  }

  // ---------- Équilibre ----------
  function hull2D(points){
    const unique=[...new Map(points.map(p=>[p.x.toFixed(3)+','+p.z.toFixed(3),p])).values()].sort((a,b)=>a.x-b.x||a.z-b.z);
    if(unique.length<3)return unique;
    const cross=(o,a,b)=>(a.x-o.x)*(b.z-o.z)-(a.z-o.z)*(b.x-o.x);
    const lower=[],upper=[];
    unique.forEach(p=>{while(lower.length>=2&&cross(lower[lower.length-2],lower[lower.length-1],p)<=0)lower.pop();lower.push(p);});
    for(let i=unique.length-1;i>=0;i--){const p=unique[i];while(upper.length>=2&&cross(upper[upper.length-2],upper[upper.length-1],p)<=0)upper.pop();upper.push(p);}
    lower.pop();upper.pop();return lower.concat(upper);
  }
  function hullArea(hull){let a=0;for(let i=0;i<hull.length;i++){const p=hull[i],q=hull[(i+1)%hull.length];a+=p.x*q.z-q.x*p.z;}return Math.abs(a)*.5;}
  function insideHull(point,hull,margin){
    for(let i=0;i<hull.length;i++){
      const a=hull[i],b=hull[(i+1)%hull.length],dx=b.x-a.x,dz=b.z-a.z;
      if((dx*(point.z-a.z)-dz*(point.x-a.x))<-margin*Math.hypot(dx,dz))return false;
    }
    return true;
  }

  // Posé sur le relief (tenons du terrain) : un ensemble dont le dessous touche le sol est tenu en place.
  function touchesTerrain(component){
    for(const object of component){
      for(const box of placedDataFor(object).boxes){
        if(box.max.x-box.min.x<=2*EPS||box.max.z-box.min.z<=2*EPS)continue;
        const top=terrainTop(box.min.x+EPS,box.min.z+EPS,box.max.x-EPS,box.max.z-EPS);
        if(box.min.y-top<=PHYSICS.anchorTolerance)return true;   // top=0 au-dessus de l'eau : le fond (y=0) porte aussi
      }
    }
    return false;
  }
  // Posé sur d'autres pièces ou des briques du monde : il tient seulement si son centre de masse est au-dessus
  // de la surface de contact (enveloppe convexe des points d'appui). Sinon il bascule.
  function balancedOn(component,grid){
    const contacts=[],point=new THREE.Vector3();
    component.forEach(object=>{
      object.updateMatrixWorld(true);
      samplePoints(object).forEach(p=>{
        point.copy(p).applyMatrix4(object.matrixWorld);
        const gap=point.y-floorHeight(point.x,point.y,point.z,grid,false);
        if(gap<=.06&&gap>=-.2)contacts.push({x:point.x,z:point.z});
      });
    });
    const hull=hull2D(contacts);
    return hull.length>=3&&hullArea(hull)>.02&&insideHull(massOf(component).com,hull,.06);
  }

  // ======================= Chute : corps rigides =======================
  // Un ensemble instable devient un corps rigide (masse, centre de masse, rotation). Il tombe, touche le sol par un
  // coin, pivote autour de ce contact sous son poids et se couche ; au repos, ses pièces redeviennent des pièces posées.
  function dissolveAssembly(assembly){
    const body=assembly.userData.body,moving=body&&!body.rest;
    (assembly.userData.members||[]).forEach(object=>{
      if(object.parent!==assembly)return;                 // pièce retirée entre-temps
      if(moving){
        const origin=object.getWorldPosition(new THREE.Vector3());
        const offset=[origin.x-body.pos[0],origin.y-body.pos[1],origin.z-body.pos[2]];
        const spin=[body.w[1]*offset[2]-body.w[2]*offset[1],body.w[2]*offset[0]-body.w[0]*offset[2],body.w[0]*offset[1]-body.w[1]*offset[0]];
        object.userData.fallMotion={v:[body.v[0]+spin[0],body.v[1]+spin[1],body.v[2]+spin[2]],w:body.w.slice()};
      }
      placedCollisionData.delete(object);
      scene.attach(object);
      dynamicObjects.delete(object);
    });
    scene.remove(assembly);
    fallingAssemblies.delete(assembly);
    if(!moving)restExactly(assembly.userData.members||[]);   // arrivé au repos : posé exactement sur son appui, sans s'y enfoncer
  }

  function createAssembly(component){
    const desc=describeBody(component);                  // avant tout déplacement : les pièces sont encore dans la scène
    const {mass,com}=desc;
    if(!(mass>0)||!Number.isFinite(com.x+com.y+com.z)||!desc.points.length)return;
    const assembly=new THREE.Group();
    assembly.name='LEGO-Rigid-Assembly';
    assembly.position.copy(com);
    scene.add(assembly);assembly.updateMatrixWorld(true);

    let count=0;const velocity=[0,0,0],spin=[0,0,0];
    component.forEach(object=>{
      placedCollisionData.delete(object);
      assembly.attach(object);dynamicObjects.add(object);
      const motion=object.userData.fallMotion;
      if(motion){for(let i=0;i<3;i++){velocity[i]+=motion.v[i];spin[i]+=motion.w[i];}count++;delete object.userData.fallMotion;}
    });
    if(count){for(let i=0;i<3;i++){velocity[i]/=count;spin[i]/=count;}}   // une chute en cours garde son élan

    assembly.userData={legoRigidAssembly:true,members:component.slice(),
      body:RigidBody.create({position:[com.x,com.y,com.z],mass,inertia:desc.inertia,points:desc.points,velocity,angular:spin,contactAngularDamping:1.2,airAngularDamping:.05})};
    fallingAssemblies.add(assembly);
  }

  function detachUnsupportedAssemblies(){
    // Les chutes en cours sont recalculées : chaque retrait peut créer de nouveaux ensembles (leur élan est conservé).
    [...fallingAssemblies].forEach(dissolveAssembly);

    const components=connectedComponents();
    const stable=new Set(),supports=[];
    components.forEach(component=>{
      if(component.some(o=>dynamicObjects.has(o)))stable.add(component);                   // véhicule en conduite
      else if(touchesTerrain(component)){stable.add(component);supports.push(...component);}
    });
    let progress=true;
    while(progress){
      progress=false;
      const grid=gridOfBoxes(supports);
      components.forEach(component=>{
        if(stable.has(component))return;
        if(balancedOn(component,grid)){stable.add(component);supports.push(...component);progress=true;}
      });
    }
    components.forEach(component=>{
      if(stable.has(component))component.forEach(object=>{delete object.userData.fallMotion;});   // l'élan d'une chute interrompue ne doit pas survivre
      else createAssembly(component);
    });
    lastCandidate=null;lastGhostState='';placementRevision++;
  }

  function updatePhysics(dt){
    if(!fallingAssemblies.size)return;
    const total=Math.min(.05,Math.max(0,dt)),world=currentWorld(),landed=[];
    fallingAssemblies.forEach(assembly=>{
      const body=assembly.userData.body;
      // sous-pas : au moins 120 Hz, et jamais plus de ~15 cm de déplacement par sous-pas à haute vitesse
      const travel=(Math.hypot(body.v[0],body.v[1],body.v[2])+Math.hypot(body.w[0],body.w[1],body.w[2])*body.radius)*total;
      const steps=Math.min(10,Math.max(1,Math.ceil(total*120),Math.ceil(travel/.15))),h=total/steps;
      for(let i=0;i<steps&&!body.rest;i++)RigidBody.step(body,h,world);
      assembly.position.set(body.pos[0],body.pos[1],body.pos[2]);
      assembly.quaternion.set(body.q[0],body.q[1],body.q[2],body.q[3]);
      assembly.updateMatrixWorld(true);
      assembly.userData.members.forEach(object=>placedCollisionData.delete(object));
      if(body.rest)landed.push(assembly);
    });
    if(!landed.length)return;
    landed.forEach(dissolveAssembly);
    placementRevision++;lastCandidate=null;lastGhostState='';
  }

  // Après qu'un véhicule a roulé, ou si des pièces ont bougé hors du système de pose.
  function refreshObjects(objects){
    (objects||[...placed.values()]).forEach(object=>placedCollisionData.delete(object));
    placementRevision++;lastCandidate=null;lastGhostState='';
  }
  function setDynamic(objects,on){
    (objects||[]).forEach(object=>{
      if(on){dynamicObjects.add(object);activeDynamic.add(object);}
      else{dynamicObjects.delete(object);activeDynamic.delete(object);}
    });
    refreshObjects(objects);
  }
  function settle(){detachUnsupportedAssemblies();}
  // Choc sur une construction entière (voiture garée percutée) : elle devient un corps rigide avec l'élan donné.
  function pushAssembly(component,v,w){
    if(!component.length||component.some(o=>o.parent!==scene||dynamicObjects.has(o)))return false;
    component.forEach(o=>{o.userData.fallMotion={v:v.slice(),w:w.slice()};});
    createAssembly(component);
    placementRevision++;lastCandidate=null;lastGhostState='';
    return true;
  }

  // ======================= Impacts (impact.js) =======================
  // hits : [{object, shatter, v:[x,y,z], w:[x,y,z]}]. Une pièce « brisée » est retirée (comme removeAt) ; une pièce « lancée » devient seule un
  // corps rigide avec l'élan donné : elle vole, retombe, et redevient une pièce posée au repos (voir dissolveAssembly). Les pièces voisines
  // qui ne tiennent plus tombent (settle). Les pièces du véhicule en conduite et celles déjà en chute sont ignorées.
  // Retourne, pour chaque pièce traitée, sa boîte monde et sa couleur (impact.js en tire les éclats).
  function impactParts(hits){
    const report=[],launches=[],box=new THREE.Box3(),size=new THREE.Vector3(),center=new THREE.Vector3();
    (hits||[]).forEach(h=>{
      const object=h&&h.object;
      if(!object||object.parent!==scene||dynamicObjects.has(object)||placed.get(object.userData.placementId)!==object)return;
      object.updateWorldMatrix(true,true);
      box.setFromObject(object);if(box.isEmpty())return;
      box.getSize(size);box.getCenter(center);
      const info={object,shatter:!!h.shatter,x:center.x,y:center.y,z:center.z,sx:size.x,sy:size.y,sz:size.z,color:object.userData.partColor||0xffffff,name:object.userData.partName};
      if(h.shatter){placed.delete(object.userData.placementId);disposeObject(object);}
      else launches.push({object,v:h.v||[0,3,0],w:h.w||[0,0,0]});
      report.push(info);
    });
    if(!report.length)return report;
    placementRevision++;lastCandidate=null;lastGhostState='';
    detachUnsupportedAssemblies();   // d'abord : les voisins des pièces brisées tombent
    launches.forEach(({object,v,w})=>{
      if(object.parent!==scene||dynamicObjects.has(object))return;
      object.userData.fallMotion={v:v.slice(),w:w.slice()};
      createAssembly([object]);                      // la pièce seule, sans son ensemble (même si elle est tenue par ses connecteurs)
    });
    placementRevision++;
    return report;
  }


  // Un assemblage / morceau saisi posé : l'orientation libre repart de zéro ; pour une pièce seule on la garde (poses répétées).
  function place(){histMark(true);const wasAssembly=!!pendingAssembly,linked=!!(lastCandidate&&lastCandidate.candidate.linked),ok=placeImpl();if(ok&&linked)clearMarks();if(ok&&wasAssembly)resetOrient();return ok;}
  function placeImpl(){
    if(handEmpty&&!selected&&!pendingAssembly&&!grab){return !!grabAt(shiftHeld);}   // mains vides : le clic saisit le morceau visé
    if(pendingAssembly&&lastCandidate&&ghost&&ghost.visible){
      if(placed.size+pendingAssembly.length>MAX_PIECES)return false;
      {
        // Revalidation complète (le joueur a pu bouger) : toutes les pièces, pas seulement la première.
        const context=createCollisionContext(),pose=lastCandidate;
        context.freeGround=(!!pose.candidate.free&&!pose.candidate.surface)||!!pose.candidate.lifted;   // remonté : il ne repose plus sur le tenon visé
        // Même tolérance qu'à l'aperçu : sans elle, une accroche montrée libre (clic) était revalidée avec des boîtes plus strictes et refusée sans un mot.
        if(pose.candidate.smartAssembly)context.clearance=ASSEMBLY_CLEARANCE;
        if(pose.candidate.turntableSnap){context.exclude=pose.candidate.exclude;context.hingeLine=pose.candidate.hingeLine;}
        const refuse=()=>{console.warn('[Construction] pose d\u2019assemblage refusée : '+(rejectReason||'collision'));buildHint('Pose refusée : '+(rejectReason||'collision'),2500);return false;};
        rejectReason='';
        if(pose.candidate.smartAssembly){const prev=context.freeGround;context.freeGround=true;const bad=collides(ghost,null,null,null,context);context.freeGround=prev;if(bad)return refuse();}
        else if(collides(ghost,pose.target.object,pose.candidate.parent,pose.candidate.child,context))return refuse();
        if(assemblyCollides(context))return refuse();
      }
      ghost.updateMatrixWorld(true);
      const base=new THREE.Matrix4().fromArray(pendingAssembly[0].matrix);
      const delta=ghost.matrixWorld.clone().multiply(base.clone().invert());
      if(grab){   // morceau saisi : on replace les pièces d'origine, sans rien recréer
        const held=grab;grab=null;
        pendingAssembly=null;clearAssemblyGhosts();
        if(ghost)ghost.visible=false;
        reinsertGrab(held,delta);
        restoreHand(held);
        buildHint('',0);
        return true;
      }
      const specs=pendingAssembly.map(s=>{
        const matrix=delta.clone().multiply(new THREE.Matrix4().fromArray(s.matrix));
        return {kind:'part',id:s.id,color:s.color,matrix:matrix.toArray()};
      });
      const count=specs.length;
      pendingAssembly=null;clearAssemblyGhosts();
      if(ghost)ghost.visible=false;
      lastCandidate=null;lastGhostState='';
      histAsync++;
      addRemoteBatch(specs,{allowDuplicate:true}).finally(()=>histAsync--).then(results=>{
        const placedCount=results.filter(Boolean).length;
        if(placedCount!==count)console.error('[Construction] Assemblage incomplet : '+placedCount+'/'+count);
        placementRevision++;lastCandidate=null;lastGhostState='';
        settleSoon(60);
      }).catch(error=>console.error('[Construction] Import assemblage :',error));
      return true;
    }
    if(!lastCandidate||!ghost||!ghost.visible){
      return false;
    }
    if(placed.size>=MAX_PIECES){console.warn('[Construction] limite de '+MAX_PIECES+' pièces atteinte.');return false;}

    const placeStart=performance.now();
    const object=clonePart(selected,COLORS[color],false);
    const {target,candidate,revision}=lastCandidate;

    scene.add(object);

    // On reprend exactement la pose de la prévisualisation (y compris le soulèvement au-dessus du relief).
    ghost.updateMatrixWorld(true);
    object.position.copy(ghost.position);
    object.quaternion.copy(ghost.quaternion);
    object.scale.copy(ghost.scale);
    object.updateMatrix();
    object.updateMatrixWorld(true);

    // Réutilise les calculs de collision de la prévisualisation si rien n'a changé depuis.
    const collisionContext=(revision===placementRevision&&candidate.collisionContext)||createCollisionContext();
    if(candidate.smartAssembly)collisionContext.clearance=ASSEMBLY_CLEARANCE;   // même tolérance qu'à l'aperçu
    collisionContext.freeGround=!!candidate.free&&!candidate.surface;   // pose libre sur une PIÈCE : les tenons du terrain restent testés, comme dans l'aperçu

    // Le joueur peut avoir bougé depuis la dernière prévisualisation.
    collisionContext.playerBox.set(
      new THREE.Vector3(pl.x-.48,pl.y,pl.z-.48),
      new THREE.Vector3(pl.x+.48,pl.y+playerHeight()-.1,pl.z+.48)
    );

    if(collides(object,target.object,candidate.parent,candidate.child,collisionContext)){
      console.warn('[Construction] pose refusée : '+(rejectReason||'collision')+' ('+object.userData.partName+')');   // visible sans activer le mode debug
      buildHint('Pose refusée : '+(rejectReason||'collision'),2500);
      disposeObject(object);
      return false;
    }

    const id='p'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);

    object.userData.partColor=COLORS[color];
    object.userData.placementId=id;
    object.userData.partPlacement=true;

    placedCollisionData.set(object,placedDataFor(object));
    placed.set(id,object);
    placementRevision++;
    settleSoon(60);   // l'ajout peut déséquilibrer une structure (surplomb) : on réévalue

    lastCandidate=null;
    lastGhostState='';

    console.info('[Construction] pose de '+object.userData.partName+' en '+(performance.now()-placeStart).toFixed(1)+' ms');
    return true;
  }

  function destroyConnected(object){
    const root=rootPart(object)||object;
    if(!root||!placed.has(root.userData&&root.userData.placementId))return 0;
    const members=connectedPartsOf(root).filter(o=>placed.has(o.userData&&o.userData.placementId));
    if(!members.length)return 0;
    members.forEach(o=>{placed.delete(o.userData.placementId);disposeObject(o);});
    placementRevision++;
    lastCandidate=null;lastGhostState='';
    detachUnsupportedAssemblies();
    return members.length;
  }

  function removeAt(){
    histMark(true);
    rc.setFromCamera(mouse,cam);

    const roots=[...placed.values()];
    if(!roots.length)return false;

    const hit=rc.intersectObjects(roots,true)[0];
    if(!hit)return false;
    // Une pièce cachée derrière le relief ou un mur du monde ne se retire pas (même règle que pour la pose).
    const brickHit=rayWorldBricks(rc.ray,90),terrainHit=rayTerrain(rc.ray,90);
    if((brickHit&&brickHit.t<hit.distance-.02)||(terrainHit&&terrainHit.t<hit.distance-.02))return false;

    const object=rootPart(hit.object);
    if(!object)return false;

    const id=object.userData.placementId;

    placed.delete(id);
    placementRevision++;

    disposeObject(object);

    lastCandidate=null;
    detachUnsupportedAssemblies();

    return true;
  }
  function serialize(){
    scene.updateMatrixWorld(true);
    const list=[...placed.values()].map(object=>{
      object.updateWorldMatrix(true,false);
      return {kind:'part',uid:String(object.userData.remoteId||object.userData.placementId||''),id:object.userData.partId,color:object.userData.partColor||0xffffff,matrix:(object.userData.creature?crRestMatrix(object):object.matrixWorld).toArray(),   // créature vivante : pose de repos, à sa position actuelle
        moving:!!(object.parent&&object.parent.userData&&object.parent.userData.legoRigidAssembly)};   // en chute : le réseau n'envoie que la pose finale
    });
    // Morceau en main : ses pièces restent déclarées à leur pose d'origine (sinon le réseau et les sauvegardes les croiraient supprimées).
    if(grab)grab.members.forEach(member=>{
      if(member.removed)return;
      const o=member.object;
      list.push({kind:'part',uid:String(o.userData.remoteId||o.userData.placementId||''),id:o.userData.partId,color:o.userData.partColor||0xffffff,matrix:member.orig.slice(),moving:false});
    });
    return list;
  }

  async function addRemote(spec,options={}){
    if(!parts.length){
      await initialize();
    }

    if(
      !spec||
      spec.kind!=='part'||
      !parts.some(p=>p.id===spec.id)||
      !Number.isInteger(spec.color)||
      spec.color<0||
      spec.color>0xffffff||
      !Array.isArray(spec.matrix)||
      spec.matrix.length!==16||
      !spec.matrix.every(v=>Number.isFinite(v)&&Math.abs(v)<=50000)||
      Math.abs(spec.matrix[3])>1e-5||
      Math.abs(spec.matrix[7])>1e-5||
      Math.abs(spec.matrix[11])>1e-5||
      Math.abs(spec.matrix[15]-1)>1e-5||
      !isRigidMatrix(spec.matrix)
    ){
      return null;
    }
    if(placed.size>=MAX_PIECES)return null;

    const key=spec.id+'|'+spec.matrix.map(v=>Number(v).toFixed(4)).join(',');
    const remoteId=typeof spec.uid==='string'&&spec.uid.length<=100?spec.uid:null;
    if(remoteId){
      const existing=[...placed.values()].find(o=>o.userData.remoteId===remoteId);
      if(existing)return existing;
      if(remotePending.has(remoteId)||remoteRemoved.has(remoteId))return null;
      remotePending.add(remoteId);
    }else if(!options.allowDuplicate&&[...placed.values()].some(o=>o.userData.remoteKey===key))return null;

    let template;
    try{template=await loadPart(spec.id);}catch(error){if(remoteId)remotePending.delete(remoteId);throw error;}
    if(remoteId){remotePending.delete(remoteId);if(remoteRemoved.has(remoteId))return null;if(remoteLatest.has(remoteId)){spec=Object.assign({},spec,{matrix:remoteLatest.get(remoteId)});remoteLatest.delete(remoteId);}}
    const object=clonePart(template,spec.color,false);

    object.matrix.fromArray(spec.matrix);
    object.matrix.decompose(
      object.position,
      object.quaternion,
      object.scale
    );

    object.matrixAutoUpdate=true;

    object.userData.partColor=spec.color|0;
    object.userData.placementId=options.allowDuplicate?'assembly-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8):'remote-'+key;
    object.userData.remoteKey=key;
    object.userData.remoteId=remoteId;
    object.userData.partPlacement=true;

    scene.add(object);
    object.updateMatrixWorld(true);

    placedCollisionData.set(object,placedDataFor(object));
    placed.set(object.userData.placementId,object);
    placementRevision++;
    settleSoon(600);   // rafale de pièces distantes / restauration : un seul calcul d'équilibre, une fois la rafale terminée

    return object;
  }

  // ---------- Chargement groupé ----------
  // Charger un type de pièce (loadPart : .dat, analyse des connecteurs, scan exact, boîtes de collision) est le gros du temps. addRemote() pose
  // une pièce dès que SON type est prêt : appelée pièce par pièce (restauration d'une partie, objet venu du réseau), la scène se remplissait donc
  // au compte-gouttes, au rythme de la CPU, alors qu'un assemblage (prepareAssembly) charge tout avant de poser et apparaît d'un coup.
  // preloadParts : charge les types distincts en parallèle (au plus `limit` à la fois : l'analyse est synchrone, plus de parallélisme n'accélère rien).
  async function preloadParts(ids,limit=6){
    if(!parts.length)await initialize();
    const unique=[...new Set((ids||[]).filter(id=>typeof id==='string'))].filter(id=>!templates.has(id)&&parts.some(p=>p.id===id));
    let next=0;
    await Promise.all(Array.from({length:Math.min(limit,unique.length)},async()=>{
      while(next<unique.length){
        const id=unique[next++];
        try{await loadPart(id);}catch(error){console.warn('[Construction] préchargement impossible pour '+id+' :',error&&error.message||error);}
      }
    }));
  }
  // addRemoteBatch : charge d'abord TOUS les types, puis pose toutes les pièces dans le même tour (aucune image dessinée entre deux pièces,
  // un seul calcul d'équilibre à la fin). Grands lots : par tranches de BATCH_SLICE, pour ne pas figer l'écran plus d'un instant.
  const BATCH_SLICE=300;
  async function addRemoteBatch(specs,options={}){
    const list=Array.isArray(specs)?specs.slice():[];
    await preloadParts(list.map(s=>s&&s.id));
    const results=[];
    for(let i=0;i<list.length;i+=BATCH_SLICE){
      const slice=list.slice(i,i+BATCH_SLICE);
      results.push(...await Promise.all(slice.map(spec=>addRemote(spec,options).catch(error=>{console.error('[Construction] pièce ignorée :',error&&error.message||error);return null;}))));
      if(i+BATCH_SLICE<list.length)await new Promise(resolve=>requestAnimationFrame(resolve));
    }
    return results;
  }

  function updateRemote(spec){
    if(!spec||typeof spec.uid!=='string'||!isRigidMatrix(spec.matrix))return false;
    const object=[...placed.values()].find(o=>o.userData.remoteId===spec.uid);
    if(!object&&grab&&grab.members.some(m=>m.object.userData.remoteId===spec.uid))return true;   // tenue en main : le déplacement distant est ignoré
    if(!object){if(remotePending.has(spec.uid)){remoteLatest.set(spec.uid,spec.matrix.slice());return true;}return false;}
    // Pièce en train de tomber ici : sa matrice monde ne peut pas être appliquée dans le repère de l'ensemble.
    if(object.parent!==scene)return true;
    object.matrix.fromArray(spec.matrix);
    object.matrix.decompose(object.position,object.quaternion,object.scale);
    object.matrixAutoUpdate=true;
    object.updateMatrixWorld(true);
    placedCollisionData.set(object,placedDataFor(object));
    placementRevision++;lastCandidate=null;lastGhostState='';
    settleSoon(600);
    return true;
  }
  function removeRemote(spec){
    const remoteId=spec&&typeof spec.uid==='string'?spec.uid:null;
    if(remoteId){
      remoteRemoved.add(remoteId);remotePending.delete(remoteId);
      if(grab){const held=grab.members.find(m=>m.object.userData.remoteId===remoteId);if(held){held.removed=true;return true;}}
      for(const [id,object] of placed){
        if(object.userData.remoteId!==remoteId)continue;
        placed.delete(id);placementRevision++;disposeObject(object);
        lastCandidate=null;detachUnsupportedAssemblies();return true;
      }
      return false;
    }
    const key=spec.id+'|'+spec.matrix.map(v=>Number(v).toFixed(4)).join(',');
    for(const [id,object] of placed){if(object.userData.remoteKey===key){placed.delete(id);placementRevision++;disposeObject(object);lastCandidate=null;detachUnsupportedAssemblies();return true;}}
    return false;
  }

  function clear(){
    histReset();clearMarks();
    clearTimeout(settleTimer);settleTimer=0;settlePending=false;activeDynamic.clear();
    if(grab){grab.members.forEach(m=>disposeObject(m.object));grab=null;}   // la partie est vidée : rien à remettre
    cancelAssembly();
    remotePending.clear();remoteRemoved.clear();remoteLatest.clear();
    [...fallingAssemblies].forEach(assembly=>scene.remove(assembly));
    fallingAssemblies.clear();
    creatures.forEach(c=>scene.remove(c.R));creatures.clear();   // créatures vivantes : leurs pièces sont libérées juste après
    placed.forEach(disposeObject);
    placed.clear();
    placementRevision++;
    lastCandidate=null;
    if(ghost)ghost.visible=false;
  }

  // Index spatial des pièces posées pour le joueur (marche, murs, saut) : blocksPlayer() et groundHeight() sont appelés
  // plusieurs fois PAR IMAGE ; avant, chaque appel parcourait toutes les boîtes de toutes les pièces posées (O(pièces)).
  // L'index est reconstruit seulement quand les pièces changent (placementRevision). Les pièces hors du monde statique
  // (en chute, dans un assemblage) restent parcourues à part, comme avant, car leurs boîtes bougent sans changer de révision.
  let playerIndex=null,playerIndexRevision=-1,playerIndexSize=-1,playerQueryStamp=0;
  function currentPlayerIndex(){
    if(playerIndex&&playerIndexRevision===placementRevision&&playerIndexSize===placed.size)return playerIndex;
    const cells=new Map(),oversized=[],loose=[];
    for(const object of placed.values()){
      if(dynamicObjects.has(object))continue;
      if(object.parent!==scene){loose.push(object);continue;}
      for(const entry of placedDataFor(object).entries){
        const b=entry.box;
        const x0=Math.floor(b.min.x/SUPPORT_CELL),x1=Math.floor(b.max.x/SUPPORT_CELL),z0=Math.floor(b.min.z/SUPPORT_CELL),z1=Math.floor(b.max.z/SUPPORT_CELL);
        if(!Number.isFinite(x0)||!Number.isFinite(x1)||!Number.isFinite(z0)||!Number.isFinite(z1)||x1-x0>MAX_CELL_SPAN||z1-z0>MAX_CELL_SPAN){oversized.push(entry);continue;}
        for(let cx=x0;cx<=x1;cx++)for(let cz=z0;cz<=z1;cz++){
          const key=supportKey(cx,cz);let bucket=cells.get(key);
          if(!bucket){bucket=[];cells.set(key,bucket);}
          bucket.push(entry);
        }
      }
    }
    playerIndexRevision=placementRevision;playerIndexSize=placed.size;
    return playerIndex={cells,oversized,loose};
  }
  const _playerBox=new THREE.Box3();
  function blocksPlayer(x,y,z){
    const player=_playerBox;
    player.min.set(x-R,y+STEP,z-R);player.max.set(x+R,y+playerHeight(),z+R);
    const index=currentPlayerIndex(),stamp=++playerQueryStamp;
    const cx1=Math.floor((x+R)/SUPPORT_CELL),cz1=Math.floor((z+R)/SUPPORT_CELL);
    for(let cx=Math.floor((x-R)/SUPPORT_CELL);cx<=cx1;cx++)for(let cz=Math.floor((z-R)/SUPPORT_CELL);cz<=cz1;cz++){
      const bucket=index.cells.get(supportKey(cx,cz));
      if(bucket)for(const entry of bucket){if(entry.playerStamp===stamp)continue;entry.playerStamp=stamp;if(entry.shrunk.intersectsBox(player)&&orientedBoxIntersectsAABB(entry.box,player,.015))return true;}
    }
    for(const entry of index.oversized){if(entry.shrunk.intersectsBox(player)&&orientedBoxIntersectsAABB(entry.box,player,.015))return true;}
    for(const object of index.loose)for(const entry of placedDataFor(object).entries)if(entry.shrunk.intersectsBox(player)&&orientedBoxIntersectsAABB(entry.box,player,.015))return true;
    return false;
  }

  const _groundProbe=new THREE.Box3();
  function groundHeight(x,y,z,current){
    let top=current||0;
    const index=currentPlayerIndex(),stamp=++playerQueryStamp;
    const cx1=Math.floor((x+R)/SUPPORT_CELL),cz1=Math.floor((z+R)/SUPPORT_CELL);
    for(let cx=Math.floor((x-R)/SUPPORT_CELL);cx<=cx1;cx++)for(let cz=Math.floor((z-R)/SUPPORT_CELL);cz<=cz1;cz++){
      const bucket=index.cells.get(supportKey(cx,cz));
      if(bucket)for(const entry of bucket){
        if(entry.playerStamp===stamp)continue;entry.playerStamp=stamp;
        const box=entry.box;if(box.max.y>y+STEP+.001||box.max.y<=top||!(x+R>box.min.x&&x-R<box.max.x&&z+R>box.min.z&&z-R<box.max.z))continue;
        _groundProbe.min.set(x-R,box.max.y-.04,z-R);_groundProbe.max.set(x+R,box.max.y+.01,z+R);
        if(orientedBoxIntersectsAABB(box,_groundProbe,.015))top=box.max.y;
      }
    }
    for(const entry of index.oversized){
      const box=entry.box;if(box.max.y>y+STEP+.001||box.max.y<=top||!(x+R>box.min.x&&x-R<box.max.x&&z+R>box.min.z&&z-R<box.max.z))continue;
      _groundProbe.min.set(x-R,box.max.y-.04,z-R);_groundProbe.max.set(x+R,box.max.y+.01,z+R);
      if(orientedBoxIntersectsAABB(box,_groundProbe,.015))top=box.max.y;
    }
    for(const object of index.loose)for(const box of placedDataFor(object).boxes){
      if(box.max.y>y+STEP+.001||box.max.y<=top||!(x+R>box.min.x&&x-R<box.max.x&&z+R>box.min.z&&z-R<box.max.z))continue;
      _groundProbe.min.set(x-R,box.max.y-.04,z-R);_groundProbe.max.set(x+R,box.max.y+.01,z+R);
      if(orientedBoxIntersectsAABB(box,_groundProbe,.015))top=box.max.y;
    }
    return top;
  }

  // Copie colorée d'une pièce, hors du monde : sert aux miniatures du menu de construction (build-menu.js).
  async function previewObject(id,colorHex){
    return clonePart(await loadPreviewTemplate(id),colorHex,false);
  }


  // ======================= Glissement Technic (clic molette) =======================
  // Clic molette (maintenu) sur une pièce enfilée sur un axe / un pion, ou portant un trou où passe un axe : la pièce coulisse le long de
  // cette droite. Tout ce qui lui est rigidement lié (tenons, creux, liaisons non parallèles) suit. Le mouvement s'arrête :
  //  - quand l'axe est sur le point de sortir du trou (il reste au moins SLIDE_KEEP_OVERLAP de recouvrement) ;
  //  - au premier contact avec une pièce qui n'est pas son partenaire d'emboîtement, le joueur, le relief ou une brique du monde.
  // Si les pièces entraînées sont aussi retenues par une autre liaison coulissante non parallèle, ou forment une boucle fermée, rien ne bouge.
  const SLIDE_STEP=.2,SLIDE_RANGE=16,SLIDE_MAX_PARTS=300;
  let lastSlideReason='';   // dernière raison affichée par la molette (une seule fois dans la console)
  // État du geste « clic molette » en cours de choix (voir le gestionnaire pointerdown plus bas) :
  //  · active  : on est dans un clic molette (la liaison racine de l'ensemble est cherchée sans limite de distance) ; la molette de défilement garde son rayon limité ;
  //  · ownOnly : la pièce visée a SES PROPRES liaisons (rotule / axe / barre) : celles du groupe rigide ne doivent jamais les remplacer.
  const middleGesture={active:false,ownOnly:false};
  const gesturePickRadius=opts=>(opts&&opts.pickRadius!==undefined)?opts.pickRadius:(middleGesture.active?Infinity:MODULAR_PICK_RADIUS);
  const gestureOwnOnly=opts=>(opts&&opts.ownOnly!==undefined)?opts.ownOnly:middleGesture.ownOnly;
  const slideRaycaster=new THREE.Raycaster(),_sw=new THREE.Vector3();

  // Liaisons coulissantes entre pièces posées : {rodObject, holeObject, rod, hole, dir, rodAlong:[lo,hi], holeAlong:[lo,hi], mid}
  function slideEdgesOf(objects){
    const rods=[],holes=[];
    objects.forEach(object=>cachedConnectorRecords(object).forEach(r=>{if(r.connector.rod)rods.push(r);else if(r.connector.hole)holes.push(r);}));
    const edges=[],seen=new Set(),fmt=v=>Math.round(v*50),key3=p=>fmt(p.x)+','+fmt(p.y)+','+fmt(p.z);
    for(const r of rods)for(const h of holes){
      if(r.object===h.object)continue;
      const reach=(r.connector.depth||0)+(h.connector.depth||0)+.3;
      if(r.position.distanceToSquared(h.position)>reach*reach)continue;
      const span=slideSpan(r,h);
      if(!span||slideOverlap(span)<Math.min(SLIDE_LINK_OVERLAP,span.L,span.R)-1e-6)continue;
      const rodEnd=r.position.clone().addScaledVector(r.axis,-(r.connector.depth||0)),holeEnd=h.position.clone().addScaledVector(h.axis,-(h.connector.depth||0));
      // Les deux bouts d'un même axe et les deux entrées d'un même trou décrivent la même liaison.
      const id=r.object.id+'|'+h.object.id+'|'+[key3(r.position),key3(rodEnd)].sort().join('/')+'|'+[key3(h.position),key3(holeEnd)].sort().join('/');
      if(seen.has(id))continue;seen.add(id);
      const dir=h.axis.clone().normalize(),along=(a,b)=>[Math.min(a.dot(dir),b.dot(dir)),Math.max(a.dot(dir),b.dot(dir))];
      edges.push({rodObject:r.object,holeObject:h.object,rod:r,hole:h,dir,rodAlong:along(r.position,rodEnd),holeAlong:along(h.position,holeEnd),
        mid:h.position.clone().add(holeEnd).multiplyScalar(.5),holeEnds:[h.position.clone(),holeEnd]});
    }
    return edges;
  }

  const segmentDistance=(p,a,b)=>{
    const ab=b.clone().sub(a),len2=ab.lengthSq(),t=len2>1e-9?Math.max(0,Math.min(1,p.clone().sub(a).dot(ab)/len2)):0;
    return a.clone().addScaledVector(ab,t).distanceTo(p);
  };

  // Paramètre s du point de la droite (p0 + s·d) le plus proche du rayon de la souris ; null si l'axe est vu de bout.
  function axisParam(ray,p0,d){
    _sw.subVectors(p0,ray.origin);
    const b=d.dot(ray.direction),dd=d.dot(_sw),e=ray.direction.dot(_sw),den=1-b*b;
    return den<.02?null:(b*e-dd)/den;
  }

  // Un morceau est « fixé au sol » quand l'une de ses pièces est emboîtée sur un tenon du terrain (même repère que overlapsTerrainStud :
  // tenons au centre des cases, hauteur du relief). Un véhicule simplement posé sur ses roues n'est PAS fixé : ses roues peuvent coulisser.
  function anchoredToTerrain(component){
    for(const object of component){
      for(const r of cachedConnectorRecords(object)){
        const c=r.connector;
        if(c.type!=='socket'||c.role!=='input'||c.hole)continue;
        const p=r.position,x=Math.floor(p.x)+.5,z=Math.floor(p.z)+.5;
        if(Math.abs(p.x-x)>.12||Math.abs(p.z-z)>.12)continue;
        const top=terrainTop(x-.5,z-.5,x+.5,z+.5);
        if(Number.isFinite(top)&&top>0&&Math.abs(p.y-top)<.22)return true;
      }
      // Creux posé sur le dessus d'une brique générée du monde (décor fixe) : fixé lui aussi.
      if(typeof bricksNear==='function')for(const r of cachedConnectorRecords(object)){
        const c=r.connector;
        if(c.type!=='socket'||c.role!=='input'||c.hole)continue;
        const p=r.position;
        for(const b of bricksNear(p.x,p.z,p.x,p.z)){
          if(Math.abs(p.y-(b.y+b.h))<.22&&p.x>=b.x-b.w/2-.01&&p.x<=b.x+b.w/2+.01&&p.z>=b.z-b.d/2-.01&&p.z<=b.z+b.d/2+.01)return true;
        }
      }
    }
    return false;
  }
  // Prépare un glissement à partir d'un clic : renvoie l'état du glissement, ou {reason} si rien ne peut coulisser (show : la raison vaut d'être affichée).
  // Si le morceau visé est fixé au sol, c'est son partenaire LIBRE (la pièce enfilée sur lui) qui coulisse à sa place ; opts sert à cette redirection.
  // Pièces posées appartenant à un groupe rigide qui contient une liaison axe / trou (donc pouvant coulisser / tourner). Cache par état du modèle.
  let slideCapableCache={revision:-1,size:-1,set:null};
  function slideCapableSet(){
    if(slideCapableCache.set&&slideCapableCache.revision===placementRevision&&slideCapableCache.size===placed.size)return slideCapableCache.set;
    const objects=[...placed.values()].filter(o=>o.parent===scene&&!dynamicObjects.has(o)&&!activeDynamic.has(o));
    const set=new Set();
    try{
      const edges=slideEdgesOf(objects);
      if(edges.length){
        const records=[];objects.forEach(o=>cachedConnectorRecords(o).forEach(r=>records.push(r)));
        const grid=recordGrid(records),parent=new Map(objects.map(o=>[o,o]));
        const find=o=>{let r=o;while(parent.get(r)!==r)r=parent.get(r);while(parent.get(o)!==r){const n=parent.get(o);parent.set(o,r);o=n;}return r;};
        const join=(a,b)=>{const ra=find(a),rb=find(b);if(ra!==rb)parent.set(ra,rb);};
        records.forEach(a=>forNearbyRecords(grid,a.position,b=>{if(a.object!==b.object&&recordsLinked(a,b,LINK_FLOOR,LINK_PAD))join(a.object,b.object);return false;}));
        const roots=new Set();edges.forEach(e=>{roots.add(find(e.rodObject));roots.add(find(e.holeObject));});
        objects.forEach(o=>{if(roots.has(find(o)))set.add(o);});
      }
    }catch(error){console.warn('[Axe] calcul des pièces coulissantes :',error&&error.message||error);objects.forEach(o=>set.add(o));}   // en cas d'échec : on laisse planSlide trancher
    slideCapableCache={revision:placementRevision,size:placed.size,set};
    return set;
  }
  function planSlide(object,point,opts){
    opts=opts||{};
    const objects=[...placed.values()].filter(o=>o.parent===scene&&!dynamicObjects.has(o)&&!activeDynamic.has(o));
    if(!objects.includes(object))return {reason:'cette pièce est en mouvement'};
    // Union-find des liaisons RIGIDES (tenons, creux…), construite d'abord : la pièce visée n'a pas besoin d'être elle-même enfilée sur un axe,
    // il suffit qu'elle soit rigidement liée à un morceau qui l'est (plaque / brique posée sur un cadre Technic tenu par des pions, etc.).
    const records=[];objects.forEach(o=>cachedConnectorRecords(o).forEach(r=>records.push(r)));
    const grid=recordGrid(records),parent=new Map(objects.map(o=>[o,o]));
    const find=o=>{let r=o;while(parent.get(r)!==r)r=parent.get(r);while(parent.get(o)!==r){const n=parent.get(o);parent.set(o,r);o=n;}return r;};
    const join=(a,b)=>{const ra=find(a),rb=find(b);if(ra!==rb)parent.set(ra,rb);};
    // recordsLinked() est volontairement large : un simple frôlement soudait des pièces sans rapport (ou les deux bouts d'une liaison, d'où « boucle » et rien qui bouge).
    // Comme planPivot / rigidUnion : les liaisons nettes sont appliquées d'abord, les approximatives ensuite (voir plus bas), sans jamais souder les deux côtés d'une liaison coulissante.
    const sloppyLinks=[];
    records.forEach(a=>forNearbyRecords(grid,a.position,b=>{
      if(a.object!==b.object&&recordsLinked(a,b,LINK_FLOOR,LINK_PAD)){
        const q=linkSloppiness(a,b);
        if(q>FIRM_LINK)sloppyLinks.push({a:a.object,b:b.object,q});else join(a.object,b.object);
      }
      return false;
    }));
    const rigidRoot=find(object),group=new Set(objects.filter(o=>find(o)===rigidRoot));   // la pièce visée + tout ce qui lui est rigidement lié
    const edges=slideEdgesOf(objects);
    // Ses propres liaisons d'abord (comportement inchangé) ; à défaut, celles de son groupe rigide.
    const ownEdges=edges.filter(e=>e.rodObject===object||e.holeObject===object);
    // Pièce sans liaison propre : c'est la liaison RACINE de son ensemble rigide (la plus proche du point visé parmi celles qui le relient au reste) qui réagit.
    // Si la pièce a une liaison propre d'un autre type (rotule / barre), le groupe ne la remplace pas (ownOnly).
    const slideRadius=gesturePickRadius(opts);
    const groupEdges=(ownEdges.length||gestureOwnOnly(opts))?[]:edges.filter(e=>group.has(e.rodObject)!==group.has(e.holeObject));
    const mine=ownEdges.length?ownEdges:groupEdges.filter(e=>segmentDistance(point,e.holeEnds[0],e.holeEnds[1])<=slideRadius);
    if(opts.probe){
      if(!mine.length)return null;
      let d=Infinity;mine.forEach(e=>{d=Math.min(d,segmentDistance(point,e.holeEnds[0],e.holeEnds[1]));});
      return {probe:true,own:ownEdges.length>0,distance:d};
    }
    if(!mine.length&&groupEdges.length)return {reason:'aucun axe ni pion à proximité de l\u2019endroit visé'};   // la construction contient des liaisons coulissantes, mais pas ici
    if(!mine.length){
      // Un axe / pion tout près d'un trou sans liaison reconnue (désaligné, trop peu enfoncé) : on le dit, au lieu de rester muet.
      const own=cachedConnectorRecords(object).filter(r=>r.connector.rod||r.connector.hole);
      let near=false;
      for(const o of own.length?objects:[]){
        if(o===object)continue;
        for(const r of cachedConnectorRecords(o)){
          if(!(r.connector.rod||r.connector.hole))continue;
          for(const q of own){
            if(!((q.connector.rod&&r.connector.hole)||(q.connector.hole&&r.connector.rod)))continue;
            const reach=(q.connector.depth||0)+(r.connector.depth||0)+1.5;
            if(q.position.distanceToSquared(r.position)<=reach*reach){near=true;break;}
          }
          if(near)break;
        }
        if(near)break;
      }
      // Diagnostic (console) : pourquoi aucune liaison axe / trou n'est reconnue pour cette pièce.
      try{
        const rods=own.filter(r=>r.connector.rod).length,holes=own.filter(r=>r.connector.hole).length,lines=[];
        for(const o of own.length?objects:[]){
          if(o===object)continue;
          for(const r of cachedConnectorRecords(o))for(const q of own){
            const rod=q.connector.rod&&r.connector.hole?q:(q.connector.hole&&r.connector.rod?r:null),hole=rod===q?r:q;
            if(!rod||!(q.connector.rod&&r.connector.hole||q.connector.hole&&r.connector.rod))continue;
            const d=q.position.distanceTo(r.position);if(d>12)continue;
            const k=rod.axis.dot(hole.axis),diff=rod.position.clone().sub(hole.position),along=diff.dot(hole.axis),lat=diff.clone().addScaledVector(hole.axis,-along).length();
            lines.push((o.userData.partName||'?')+' : dist '+d.toFixed(2)+', axes·='+k.toFixed(3)+', écart latéral '+lat.toFixed(3)+', canConnect='+BrickConnectors.canConnect(rod.connector,hole.connector)+', profondeurs '+(rod.connector.depth||0)+'/'+(hole.connector.depth||0));
          }
        }
        console.info('[Glissement·diag] '+object.userData.partName+' : '+rods+' connecteur(s) axe/pion, '+holes+' trou(s), '+edges.length+' liaison(s) axe/trou dans le monde, groupe rigide de '+group.size+' pièce(s) ; connecteurs de la pièce : '+(()=>{const m=new Map();cachedConnectorRecords(object).forEach(r=>{const c=r.connector,k=c.type+'/'+c.role+(c.rod?'/rod':'')+(c.hole?'/hole':'')+' r'+(+c.radius).toFixed(1)+' d'+(+(c.depth||0)).toFixed(1);m.set(k,(m.get(k)||0)+1);});return [...m].map(([k,n])=>n+'×'+k).join(', ')||'aucun';})()+(lines.length?'\n  '+lines.slice(0,8).join('\n  '):'')+'.');
      }catch(err){console.info('[Glissement·diag] échec : '+err.message);}
      return near?{reason:'axe / pion proche mais liaison non reconnue (désaligné ou trop peu enfoncé)',show:true}:{reason:'cette pièce n\u2019est pas enfilée sur un axe ni un pion'};
    }
    // Liaison visée : celle dont le trou est le plus proche du point cliqué.
    const pool=opts.pair?mine.filter(e=>e.rodObject===opts.pair[0]&&e.holeObject===opts.pair[1]):[];
    const candidates=pool.length?pool:mine;
    let main=candidates[0],best=Infinity;
    candidates.forEach(e=>{const d=segmentDistance(point,e.holeEnds[0],e.holeEnds[1]);if(d<best){best=d;main=e;}});
    const dir=main.dir.clone();
    const parallel=e=>Math.abs(e.dir.dot(dir))>=SLIDE_PARALLEL;

    // Pièces entraînées : tout ce qui est rigidement lié (union-find ci-dessus), y compris par une liaison coulissante non parallèle (elle bloque le mouvement).
    edges.forEach(e=>{if(!parallel(e))join(e.rodObject,e.holeObject);});
    sloppyLinks.sort((x,y)=>x.q-y.q).forEach(l=>{
      const ra=find(l.a),rb=find(l.b);
      if(ra===rb)return;
      if(edges.some(e=>parallel(e)&&((find(e.rodObject)===ra&&find(e.holeObject)===rb)||(find(e.rodObject)===rb&&find(e.holeObject)===ra))))return;   // souderait les deux bouts d'une liaison coulissante
      join(l.a,l.b);
    });
    const root=find(object),moving=objects.filter(o=>find(o)===root),movingSet=new Set(moving);
    // Morceau fixé au sol : si une pièce LIBRE est enfilée dessus, c'est elle qui coulisse (le sol ne bouge pas). Sans partenaire libre (ou si celui-ci ne peut pas
    // coulisser), rien ne bouge : l'ancien repli faisait glisser la partie collée au sol.
    let anchoredWhy='';
    if(!opts.redirected&&anchoredToTerrain(moving)){
      anchoredWhy='cet ensemble est fixé au sol et aucune pièce libre n\u2019y est enfilée';
      let alt=null,altDistance=Infinity;
      for(const e of mine){
        if(!parallel(e))continue;
        const other=group.has(e.rodObject)?e.holeObject:e.rodObject;
        if(group.has(other)||movingSet.has(other))continue;
        const otherRoot=find(other);
        if(anchoredToTerrain(objects.filter(o=>find(o)===otherRoot)))continue;
        const d=segmentDistance(point,e.holeEnds[0],e.holeEnds[1]);
        if(d<altDistance){altDistance=d;alt={other,edge:e};}
      }
      if(alt){
        const redirected=planSlide(alt.other,point,{redirected:true,pair:[alt.edge.rodObject,alt.edge.holeObject]});
        if(!redirected.reason&&!redirected.noSlide){redirected.redirectedFrom=object;return redirected;}
        anchoredWhy='cet ensemble est fixé au sol ; la pièce libre enfilée dessus ne peut pas bouger ('+(redirected.reason||redirected.noSlide)+')';
      }
      return {reason:anchoredWhy,show:true};
    }
    if(moving.length>SLIDE_MAX_PARTS)return {reason:'trop de pièces liées ('+moving.length+')',show:true};

    // Liaisons parallèles : celles qui retiennent l'ensemble (un seul bout dans l'ensemble) fixent les bornes ; un bout de chaque côté = boucle.
    const holders=[];
    for(const e of edges){
      if(!parallel(e))continue;
      const rodIn=movingSet.has(e.rodObject),holeIn=movingSet.has(e.holeObject);
      if(rodIn&&holeIn)return {reason:'les pièces forment une boucle : rien ne peut coulisser',show:true};
      if(rodIn||holeIn)holders.push({e,rodIn});
    }
    if(!holders.length)return {reason:'aucune liaison coulissante',show:true};

    // Bornes d'engagement : par couple de pièces, le recouvrement axe / trou reste ≥ SLIDE_KEEP_OVERLAP (enveloppe des liaisons du couple :
    // un axe qui quitte un trou en rejoint un autre de la même pièce).
    const pairs=new Map();
    holders.forEach(({e,rodIn})=>{
      const R=e.rodAlong,H=e.holeAlong,ov=Math.min(SLIDE_KEEP_OVERLAP,R[1]-R[0],H[1]-H[0]);
      const lo=rodIn?H[0]+ov-R[1]:R[0]+ov-H[1],hi=rodIn?H[1]-ov-R[0]:R[1]-ov-H[0];
      const k=e.rodObject.id+'|'+e.holeObject.id,p=pairs.get(k);
      if(!p)pairs.set(k,{lo,hi});else{p.lo=Math.min(p.lo,lo);p.hi=Math.max(p.hi,hi);}
    });
    let tmin=-SLIDE_RANGE,tmax=SLIDE_RANGE,srcMin='plage maximale',srcMax='plage maximale';
    const fx=v=>(+v).toFixed(2),nm=o=>(o&&o.userData&&o.userData.partName)||'?';
    const tightenMin=(v,why)=>{if(v>tmin){tmin=v;srcMin=why+' ('+fx(v)+')';}},tightenMax=(v,why)=>{if(v<tmax){tmax=v;srcMax=why+' ('+fx(v)+')';}};
    // Détail des liaisons retenues (console) : permet de voir quelle borne limite le glissement.
    console.info('[Glissement·bornes] sens de glissement '+dir.toArray().map(fx).join(',')+' ; '+holders.map(({e,rodIn})=>nm(e.rodObject)+(e.rod.connector.stopped?' [butée]':'')+' → '+nm(e.holeObject)+' : axe '+fx(e.rodAlong[0])+'…'+fx(e.rodAlong[1])+', trou '+fx(e.holeAlong[0])+'…'+fx(e.holeAlong[1])+(rodIn?' (axe mobile)':' (trou mobile)')).join(' | '));
    pairs.forEach((p,k)=>{tightenMin(p.lo,'recouvrement axe/trou minimal avec '+k);tightenMax(p.hi,'recouvrement axe/trou minimal avec '+k);});
    // Axe à butée (Technic Axle … with Stop) : le disque de la butée est plus large que le trou et ne peut pas y entrer. Borne dure (pas une enveloppe) :
    // la face de la butée reste du côté d'où elle vient, contre l'entrée du trou. La butée n'est pas modélisée par les boîtes de collision (la brique
    // traversée est un partenaire, donc ignorée) : sans cette borne, la butée s'enfonçait dans la brique.
    holders.forEach(({e,rodIn})=>{
      if(!e.rod.connector.stopped)return;
      const R=e.rodAlong,H=e.holeAlong,tipS=e.rod.position.dot(e.dir),stopS=R[0]+R[1]-tipS,eps=.08;
      const w='butée contre '+nm(e.holeObject);
      // Trou de pion (LDraw peghole.dat) : l'ouverture est un lamage de rayon 8 et de 2 LDU de profondeur, où se loge le disque de la butée (rayon 8, 2 LDU) :
      // la face intérieure de la butée peut dépasser le plan d'entrée de cette profondeur. Trou d'axe en croix : pas de lamage.
      const recess=e.hole.connector.type==='socket'&&(e.rod.connector.stopRadius||8)<=8.3?2*LDRAW_SCALE+.01:0;
      if(stopS>=H[1]-eps-recess){if(rodIn)tightenMin(H[1]-stopS-recess,w);else tightenMax(stopS-H[1]+recess,w);}
      else if(stopS<=H[0]+eps+recess){if(rodIn)tightenMax(H[0]-stopS+recess,w);else tightenMin(stopS-H[0]-recess,w);}
    });
    tmin=Math.min(0,tmin);tmax=Math.max(0,tmax);       // la pose actuelle est toujours admise

    // Partenaires d'emboîtement : ne comptent pas comme obstacles pour la pièce qu'ils traversent (ou qui les traverse).
    const partners=new Map(moving.map(o=>[o,new Set()]));
    edges.forEach(e=>{
      if(!parallel(e))return;
      if(movingSet.has(e.rodObject)&&!movingSet.has(e.holeObject))partners.get(e.rodObject).add(e.holeObject);
      if(movingSet.has(e.holeObject)&&!movingSet.has(e.rodObject))partners.get(e.holeObject).add(e.rodObject);
    });
    const start=new Map(moving.map(o=>[o,o.position.clone()]));
    const base=createCollisionContext();
    const contexts=new Map(moving.map(o=>{const p=partners.get(o);return [o,{...base,freeGround:true,exclude:p.size?new Set([...movingSet,...p]):movingSet}];}));
    const moveTo=t=>{moving.forEach(o=>{o.position.copy(start.get(o)).addScaledVector(dir,t);o.updateMatrixWorld(true);});};
    const blockedAt=t=>{
      moveTo(t);
      for(const o of moving){rejectReason='';if(collides(o,null,null,null,contexts.get(o)))return rejectReason||'collision';}
      return '';
    };
    const baseline=blockedAt(0);
    moveTo(0);

    // Distance libre dans un sens : pas de SLIDE_STEP puis dichotomie sur la dernière case franchie.
    const limit=(sign,max)=>{
      let free=0,hit=null;
      for(let t=SLIDE_STEP;t<=max+1e-6;t+=SLIDE_STEP){if(blockedAt(sign*t)){hit=t;break;}free=t;}
      if(hit===null){if(free<max-1e-6&&!blockedAt(sign*max))free=max;return free;}
      let lo=free,hi=hit;
      for(let i=0;i<6;i++){const mid=(lo+hi)/2;if(blockedAt(sign*mid))hi=mid;else lo=mid;}
      return blockedAt(sign*lo)?0:lo;
    };
    const free={min:-limit(-1,-tmin),max:limit(1,tmax)};
    // Cause de chaque borne (console) : borne d'engagement / butée (calcul) ou collision (avec quoi).
    const limitWhy=sign=>{
      const reach=sign<0?-free.min:free.max,bound=sign<0?-tmin:tmax;
      if(reach>=bound-1e-3)return 'borne : '+(sign<0?srcMin:srcMax);
      moveTo(sign*(reach+SLIDE_STEP));let why='';
      for(const o of moving){rejectReason='';if(collides(o,null,null,null,contexts.get(o))){why=(rejectReason||'collision')+(moving.length>1?' [pièce : '+(o.userData.partName||'?')+']':'');break;}}
      return why||'aucune collision au pas suivant';
    };
    const whyMin=limitWhy(-1),whyMax=limitWhy(1);
    moveTo(0);
    // Aucune course de coulissement : le glissement à la souris est refusé (noSlide), mais la rotation à la molette (Maj) reste possible.
    const noSlide=(free.min>-0.01&&free.max<0.01)?(baseline?'bloquée par '+baseline+' dans les deux sens':'aucune course : un axe sortirait de son trou'):'';
    // Un cran de molette le long de l'axe : dans la course déjà calculée.
    const reachSlide=wanted=>{const t=Math.max(free.min,Math.min(free.max,wanted));moveTo(t);return t;};
    // Un cran de molette autour de l'axe (Maj) : toutes les pièces liées tournent autour de la droite de l'axe, jusqu'au premier contact.
    const startMatrices=new Map(moving.map(o=>[o,o.matrixWorld.clone()]));
    const pivotAt=main.mid.clone(),spin=new THREE.Matrix4(),spinTmp=new THREE.Matrix4();
    const spinTo=angle=>{
      spin.makeTranslation(pivotAt.x,pivotAt.y,pivotAt.z).multiply(spinTmp.makeRotationAxis(dir,angle)).multiply(spinTmp.clone().makeTranslation(-pivotAt.x,-pivotAt.y,-pivotAt.z));
      moving.forEach(o=>{spin.clone().multiply(startMatrices.get(o)).decompose(o.position,o.quaternion,o.scale);o.updateMatrix();o.updateMatrixWorld(true);});
    };
    const reachSpin=wanted=>{
      const sign=wanted<0?-1:1,max=Math.abs(wanted);let ok=0;spinBlock='';
      for(let a=PIVOT_STEP;a<=max+1e-6;a+=PIVOT_STEP){
        spinTo(sign*a);
        let bad=false;for(const o of moving){rejectReason='';if(collides(o,null,null,null,contexts.get(o))){bad=true;spinBlock=(rejectReason||'collision')+(moving.length>1?' [pièce : '+(o.userData.partName||'?')+']':'');break;}}
        if(bad)break;ok=a;
      }
      spinTo(sign*ok);return sign*ok;
    };
    let spinBlock='';
    return {objects:moving,start,dir,tmin:free.min,tmax:free.max,whyMin,whyMax,t:0,moveTo,point:point.clone(),main,reachSlide,reachSpin,noSlide,get spinBlock(){return spinBlock;}};
  }

  function beginSlide(event){
    if(typeof build==='undefined'||!build||slideDrag||!placed.size)return false;
    const el=typeof renderer!=='undefined'&&renderer.domElement;
    if(!el||event.target!==el)return false;
    const rect=el.getBoundingClientRect();
    slideRaycaster.setFromCamera(new THREE.Vector2(((event.clientX-rect.left)/rect.width)*2-1,-((event.clientY-rect.top)/rect.height)*2+1),cam);
    const hit=pickPartHit(slideRaycaster);
    if(!hit)return false;
    const brickHit=rayWorldBricks(slideRaycaster.ray,90),terrainHit=rayTerrain(slideRaycaster.ray,90);
    if((brickHit&&brickHit.t<hit.distance-.02)||(terrainHit&&terrainHit.t<hit.distance-.02))return false;
    const object=rootPart(hit.object);
    if(!object||object.parent!==scene)return false;
    const plan=planSlide(object,hit.point);
    // Maj + clic molette : rotation autour de l'axe (au lieu du glissement le long de l'axe) ; une pièce qui ne peut pas coulisser peut quand même tourner.
    const rotate=!!event.shiftKey;
    if(plan.reason||(plan.noSlide&&!rotate)){const why=plan.reason||plan.noSlide;hintHoldUntil=performance.now()+2200;buildHint(object.userData.partName+' : '+why,2200);console.info('[Glissement] '+object.userData.partName+' : '+why+'.');return false;}
    if(rotate){
      plan.rotateMode=true;plan.pivot=plan.main.mid.clone();plan.total=0;plan.applied=0;
      plan.angleLast=pivotAngle(slideRaycaster.ray,plan);   // null si l'axe est vu de bout : on prendra le premier angle exploitable
    }else plan.sGrab=axisParam(slideRaycaster.ray,plan.point,plan.dir);
    plan.pointerId=event.pointerId;
    slideDrag=plan;
    lastCandidate=null;lastGhostState='';
    if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
    el.style.cursor='grabbing';
    window.addEventListener('pointermove',onSlideMove,true);
    window.addEventListener('pointerup',onSlideUp,true);
    window.addEventListener('pointercancel',onSlideUp,true);
    window.addEventListener('blur',onSlideUp);
    console.info('[Glissement] '+object.userData.partName+' + '+(plan.objects.length-1)+' pièce(s) liée(s) : course '+plan.tmin.toFixed(2)+' … '+plan.tmax.toFixed(2)+' (limite basse : '+plan.whyMin+' ; limite haute : '+plan.whyMax+').');
    buildHint(rotate?'Rotation Technic : fais tourner la souris autour de l’axe':'Glissement Technic : déplace la souris le long de l’axe',2000);
    return true;
  }

  function onSlideMove(event){
    const drag=slideDrag;if(!drag)return;
    const el=renderer.domElement,rect=el.getBoundingClientRect();
    slideRaycaster.setFromCamera(new THREE.Vector2(((event.clientX-rect.left)/rect.width)*2-1,-((event.clientY-rect.top)/rect.height)*2+1),cam);
    if(drag.rotateMode){
      const angle=pivotAngle(slideRaycaster.ray,drag);
      if(angle===null)return;
      if(drag.angleLast===null||drag.angleLast===undefined){drag.angleLast=angle;return;}
      let delta=angle-drag.angleLast;
      if(delta>Math.PI)delta-=2*Math.PI;else if(delta<-Math.PI)delta+=2*Math.PI;
      drag.angleLast=angle;
      drag.total=Math.max(-Math.PI,Math.min(Math.PI,drag.total+delta));
      if(Math.abs(drag.total-drag.applied)<Math.PI/180)return;      // moins d'un degré : inutile de refaire les tests de collision
      const reached=drag.reachSpin(drag.total);
      drag.applied=reached;
      if(Math.abs(reached)<Math.abs(drag.total)-PIVOT_STEP-1e-6)drag.total=reached;   // bloqué : la souris repart de l'angle atteint (retour en arrière immédiat) ; sinon on garde les degrés cumulés (la rotation se fait par pas de 5°)
      drag.objects.forEach(o=>placedCollisionData.delete(o));
      placementRevision++;
      return;
    }
    const s=axisParam(slideRaycaster.ray,drag.point,drag.dir);
    let t;
    if(s===null){
      if(drag.lastY===undefined)drag.lastY=event.clientY;
      drag.fallback=(drag.fallback||0)+(drag.lastY-event.clientY)*.05;
      drag.lastY=event.clientY;
      t=Math.max(drag.tmin,Math.min(drag.tmax,drag.fallback));
    }else{
      drag.lastY=event.clientY;
      if(drag.sGrab===null||drag.sGrab===undefined)drag.sGrab=s-drag.t;                     // l'axe n'était pas visible au départ : on prend le premier angle exploitable, sans saut
      drag.fallback=s-drag.sGrab;
      t=Math.max(drag.tmin,Math.min(drag.tmax,s-drag.sGrab));
    }
    if(Math.abs(t-drag.t)<1e-4)return;
    drag.t=t;drag.moveTo(t);
    drag.objects.forEach(o=>placedCollisionData.delete(o));
    placementRevision++;
  }

  function onSlideUp(event){
    const drag=slideDrag;if(!drag)return;
    if(event&&event.type!=='blur'&&event.pointerId!==undefined&&event.pointerId!==drag.pointerId)return;
    slideDrag=null;
    window.removeEventListener('pointermove',onSlideMove,true);
    window.removeEventListener('pointerup',onSlideUp,true);
    window.removeEventListener('pointercancel',onSlideUp,true);
    window.removeEventListener('blur',onSlideUp);
    try{renderer.domElement.style.cursor='';}catch(_){}
    drag.objects.forEach(o=>placedCollisionData.delete(o));
    placementRevision++;lastCandidate=null;lastGhostState='';
    settleSoon(60);
  }

  // Capture : le clic molette n'est consommé que s'il démarre réellement un glissement ; sinon les autres commandes le reçoivent.
  // Choix de la liaison visée par un clic molette, sans exécuter aucun mouvement. Règles :
  //  1) la pièce cliquée a SES PROPRES liaisons (rotule, axe / trou, barre / pince / charnière) : seules celles-là comptent, la plus proche du point visé d'abord ;
  //  2) sinon (brique ordinaire d'un ensemble connecté) : la liaison racine de l'ensemble rigide, la plus proche du point visé, quel que soit son type et sa distance.
  // Avant, chaque type de liaison faisait son propre choix dans un ordre fixe (rotule, axe, barre) : la rotule ou l'axe du groupe passait avant la barre propre de la pièce
  // (mauvais morceaux déplacés), et la barre n'avait aucun repli sur le groupe (rien ne bougeait).
  function gestureKindsAt(event){
    if(typeof build==='undefined'||!build||!placed.size)return null;
    const el=typeof renderer!=='undefined'&&renderer.domElement;
    if(!el||event.target!==el)return null;
    const hit=(clientRay(event.clientX,event.clientY),pickPartHit(slideRaycaster));
    if(!hit)return null;
    const object=rootPart(hit.object);
    if(!object||object.parent!==scene)return null;
    const planners={ball:planBall,slide:planSlide,pivot:planPivot},probes=[];
    for(const kind of ['ball','slide','pivot']){
      let probe=null;
      try{probe=planners[kind](object,hit.point,{probe:true,ownOnly:false,pickRadius:Infinity});}
      catch(error){console.warn('[Molette] repérage '+kind+' :',error&&error.message||error);}
      if(probe&&probe.probe)probes.push({kind,own:probe.own,distance:probe.distance});
    }
    const own=probes.filter(p=>p.own);
    middleGesture.ownOnly=own.length>0;
    return (own.length?own:probes).sort((a,b)=>a.distance-b.distance).map(p=>p.kind);
  }
  window.addEventListener('pointerdown',event=>{
    if(event.button!==1)return;
    middleGesture.active=true;middleGesture.ownOnly=false;
    try{
      let kinds=null;
      try{kinds=gestureKindsAt(event);}catch(error){console.warn('[Molette] choix du geste :',error&&error.message||error);middleGesture.ownOnly=false;}
      const order=kinds&&kinds.length?kinds:['ball','slide','pivot'];   // aucune liaison repérée : ordre d'origine, pour que les messages d'explication restent affichés
      const starters={ball:beginBall,slide:beginSlide,pivot:beginPivot};
      for(const kind of order){
        const started=starters[kind](event);
        if(started==='stop')return;
        if(started){event.preventDefault();event.stopImmediatePropagation();return;}
      }
    }finally{middleGesture.active=false;middleGesture.ownOnly=false;}
  },true);
  window.addEventListener('mousedown',event=>{if(event.button===1&&(slideDrag||pivotDrag||ballDrag)){event.preventDefault();event.stopImmediatePropagation();}},true);
  window.addEventListener('auxclick',event=>{if(event.button===1&&(slideDrag||pivotDrag||ballDrag))event.preventDefault();},true);

  // ======================= Barre / pince : rotation et coulissement (molette) =======================
  // Une pièce accrochée à une barre (pince sur une poignée, poignée dans une pince : connecteurs « bar » / « clip ») a deux mouvements libres :
  //  · COULISSER le long de la barre, n'importe où sur sa longueur (pas forcément au centre) ;
  //  · TOURNER autour de la barre, comme un axe Technic dans son trou.
  // Le joueur choisit lui-même le mouvement, le jeu ne le devine pas : molette = coulisser, Maj + molette = tourner (par crans de PIVOT_WHEEL_STEP) ;
  // clic molette maintenu puis déplacement de la souris = coulisser, avec Maj enfoncée au clic = tourner.
  // Tout ce qui lui est rigidement lié suit. Le mouvement s'arrête au premier contact avec une autre pièce, le joueur, le relief ou une brique
  // du monde ; la pièce porteuse de la barre reste un obstacle (seul un « couloir » autour de la barre est libre, voir collides()).
  const PIVOT_STEP=Math.PI/36,PIVOT_RANGE=2*Math.PI,PIVOT_WHEEL_STEP=Math.PI/12,PIVOT_CORRIDOR=.6,PIVOT_MAX_PARTS=80;
  const FIRM_LINK=.08;   // décalage latéral maxi (unités du jeu, ≈ 1,6 LDU) d'un couple tenon / creux pour compter comme liaison nette ; au-delà : simple contact approximatif
  const PIVOT_START_PX=7;   // déplacement minimal de la souris (pixels) avant que le geste ne démarre
  let pivotDrag=null;
  const _pv=new THREE.Vector3();

  // Accroches barre / pince entre pièces posées : {barObject, clipObject, bar, clip, dir, point, ends}
  function pivotEdgesOf(objects){
    const bars=[],clips=[],fingers=[],forks=[];
    objects.forEach(object=>cachedConnectorRecords(object).forEach(r=>{
      const c=r.connector;
      if(c.type==='bar'&&c.role==='output')bars.push(r);
      else if(c.type==='clip'&&c.role==='input'&&!c.hollow)clips.push(r);
      else if(c.type==='finger'&&c.role==='output')fingers.push(r);
      else if(c.type==='fork'&&c.role==='input')forks.push(r);
    }));
    const edges=[],seen=new Set(),fmt=v=>Math.round(v*50);
    // Charnières à doigts engagées : même forme d'accroche qu'une barre / pince (barObject = pièce au doigt, clipObject = pièce à fourche), `dir` = axe de rotation, `point` = centre de l'axe.
    // Une charnière ne coulisse pas : planPivot() lui retire la course de glissement.
    for(const f of fingers)for(const k of forks){
      if(f.object===k.object||!hingeLinked(f,k))continue;
      const key='h|'+f.object.id+'|'+k.object.id+'|'+[fmt(k.position.x),fmt(k.position.y),fmt(k.position.z)].join(',');
      if(seen.has(key))continue;seen.add(key);
      const dir=f.hinge.clone().normalize();
      edges.push({barObject:f.object,clipObject:k.object,bar:f,clip:k,hinge:true,dir,point:k.position.clone(),
        ends:[k.position.clone().addScaledVector(dir,-HINGE_HALF_LENGTH),k.position.clone().addScaledVector(dir,HINGE_HALF_LENGTH)]});
    }
    for(const b of bars)for(const c of clips){
      if(b.object===c.object||!BrickConnectors.canConnect(b.connector,c.connector)||!gripLinked(b,c))continue;
      const key=b.object.id+'|'+c.object.id+'|'+[fmt(b.position.x),fmt(b.position.y),fmt(b.position.z)].join(',')+'|'+[fmt(c.position.x),fmt(c.position.y),fmt(c.position.z)].join(',');
      if(seen.has(key))continue;seen.add(key);
      const end=b.position.clone().addScaledVector(b.axis,-(b.connector.depth||0));
      edges.push({barObject:b.object,clipObject:c.object,bar:b,clip:c,dir:b.axis.clone().normalize(),point:c.position.clone(),ends:[b.position.clone(),end]});
    }
    return edges;
  }
  const samePivotLine=(a,b)=>Math.abs(a.dir.dot(b.dir))>=PIVOT_PARALLEL&&
    b.point.clone().sub(a.point).addScaledVector(a.dir,-b.point.clone().sub(a.point).dot(a.dir)).length()<=PIVOT_LATERAL;

  // Prépare un geste : renvoie l'état (modes 'rotate' / 'slide' à préparer avec prepare(mode)), ou {reason}.
  // Accroches barre / pince / charnière qui relient l'ensemble rigide de `object` au reste (hors accroches elles-mêmes) : l'ensemble réagit par sa liaison racine.
  function pivotGroupEdges(objects,edges,object){
    const records=[];objects.forEach(o=>cachedConnectorRecords(o).forEach(r=>records.push(r)));
    const grid=recordGrid(records),parent=new Map(objects.map(o=>[o,o]));
    const find=o=>{let r=o;while(parent.get(r)!==r)r=parent.get(r);while(parent.get(o)!==r){const n=parent.get(o);parent.set(o,r);o=n;}return r;};
    const join=(a,b)=>{const ra=find(a),rb=find(b);if(ra!==rb)parent.set(ra,rb);};
    const isGrip=c=>c.type==='bar'||(c.type==='clip'&&!c.hollow)||isHingeConn(c);
    records.forEach(a=>forNearbyRecords(grid,a.position,b=>{
      if(a.object===b.object||isGrip(a.connector)&&isGrip(b.connector))return false;
      if(recordsLinked(a,b,LINK_FLOOR,LINK_PAD)&&linkSloppiness(a,b)<=FIRM_LINK)join(a.object,b.object);
      return false;
    }));
    slideEdgesOf(objects).forEach(e=>join(e.rodObject,e.holeObject));
    const root=find(object);
    return edges.filter(e=>(find(e.barObject)===root)!==(find(e.clipObject)===root));
  }
  function planPivot(object,point,opts){
    opts=opts||{};
    const objects=[...placed.values()].filter(o=>o.parent===scene&&!dynamicObjects.has(o)&&!activeDynamic.has(o));
    const edges=pivotEdgesOf(objects),ownMine=edges.filter(e=>e.barObject===object||e.clipObject===object);
    let mine=ownMine;
    // Repli sur le groupe rigide : seulement pour un clic molette (la molette de défilement ne vole pas le zoom sur une pièce sans barre), et jamais si la pièce a une liaison propre.
    if(!mine.length&&edges.length&&!gestureOwnOnly(opts)&&gesturePickRadius(opts)===Infinity&&objects.includes(object))mine=pivotGroupEdges(objects,edges,object);
    if(opts.probe){
      if(!mine.length)return null;
      let d=Infinity;mine.forEach(e=>{d=Math.min(d,segmentDistance(point,e.ends[0],e.ends[1]));});
      return {probe:true,own:ownMine.length>0,distance:d};
    }
    if(!mine.length)return {reason:'cette pièce n\u2019est pas accrochée à une barre'};
    let main=mine[0],best=Infinity;
    mine.forEach(e=>{const d=segmentDistance(point,e.ends[0],e.ends[1]);if(d<best){best=d;main=e;}});
    const line=main,axisDir=main.dir.clone(),pivotPoint=main.point.clone();

    // Pièces entraînées : liaisons rigides (tenons / creux…), SANS les accroches barre / pince ; les accroches d'une autre droite et les
    // liaisons coulissantes sont traitées comme rigides (la pièce ne peut pas bouger librement si elle est aussi tenue ailleurs).
    const records=[];objects.forEach(o=>cachedConnectorRecords(o).forEach(r=>records.push(r)));
    const grid=recordGrid(records),parent=new Map(objects.map(o=>[o,o]));
    const find=o=>{let r=o;while(parent.get(r)!==r)r=parent.get(r);while(parent.get(o)!==r){const n=parent.get(o);parent.set(o,r);o=n;}return r;};
    const join=(a,b)=>{const ra=find(a),rb=find(b);if(ra!==rb)parent.set(ra,rb);};
    const isGrip=c=>c.type==='bar'||(c.type==='clip'&&!c.hollow)||isHingeConn(c);   // charnière : accroche articulée, jamais une liaison rigide   // un trou de tenon creux est une liaison rigide ordinaire
    // recordsLinked() est volontairement large (4,4 LDU, axes à ±25°) : deux pièces qui se frôlent passaient pour « rigidement liées ». Si ce faux contact reliait la pièce à SA pince
    // (ou à la pièce qui la porte), la pièce passait pour « bouclée » et la molette ne faisait plus rien, sans message, selon l'angle du moment (une aile bloquée, l'autre libre).
    // Comme pour les rotules (rigidUnion) : les liaisons nettes sont appliquées d'abord, puis les approximatives, de la plus nette à la plus lâche ; une approximative
    // qui souderait les deux côtés de l'accroche visée est refusée.
    const lineEdges=edges.filter(e=>samePivotLine(line,e)),sloppyLinks=[];
    records.forEach(a=>forNearbyRecords(grid,a.position,b=>{
      if(a.object===b.object||isGrip(a.connector)&&isGrip(b.connector))return false;
      if(recordsLinked(a,b,LINK_FLOOR,LINK_PAD)){
        const q=linkSloppiness(a,b);
        if(q>FIRM_LINK)sloppyLinks.push({a:a.object,b:b.object,q});else join(a.object,b.object);
      }
      return false;
    }));
    edges.forEach(e=>{if(!samePivotLine(line,e))join(e.barObject,e.clipObject);});
    slideEdgesOf(objects).forEach(e=>join(e.rodObject,e.holeObject));
    sloppyLinks.sort((x,y)=>x.q-y.q).forEach(l=>{
      const ra=find(l.a),rb=find(l.b);
      if(ra===rb||lineEdges.some(e=>{const x=find(e.barObject),y=find(e.clipObject);return (x===ra&&y===rb)||(x===rb&&y===ra);}))return;
      join(l.a,l.b);
    });
    // Un côté de l'articulation = un ensemble de pièces rigidement liées. Les accroches de la même droite qui n'ont qu'UN bout dans l'ensemble le
    // retiennent (`holders`) ; l'autre bout = pièces porteuses (`hosts`). Les deux côtés d'une charnière tournent l'un par rapport à l'autre de
    // façon équivalente : on fait donc tourner le côté le plus PETIT (la branche), jamais la voiture entière.
    const sideOf=root=>{
      const moving=objects.filter(o=>find(o)===root),movingSet=new Set(moving),hosts=new Set(),holders=[];
      let loop=false;
      for(const e of edges){
        if(!samePivotLine(line,e))continue;
        const barIn=movingSet.has(e.barObject),clipIn=movingSet.has(e.clipObject);
        if(barIn&&clipIn){loop=true;break;}
        if(barIn||clipIn){holders.push({e,clipIn});hosts.add(barIn?e.clipObject:e.barObject);}
      }
      return {root,moving,movingSet,hosts,holders,loop};
    };
    let side=sideOf(find(object));
    if(side.loop)return {reason:'les pièces forment une boucle : rien ne peut bouger',show:true};
    if(!side.hosts.size)return {reason:'aucune accroche à une barre',show:true};
    // Côté fixé au sol (ou à un décor) : il ne bouge jamais. C'est l'autre côté de l'accroche, s'il est libre, qui bouge à sa place ; si tout est fixé, rien ne bouge.
    if(anchoredToTerrain(side.moving)){
      let free=null;
      for(const hostRoot of new Set([...side.hosts].map(find))){
        if(hostRoot===side.root)continue;
        const alt=sideOf(hostRoot);
        if(alt.loop||!alt.hosts.size||anchoredToTerrain(alt.moving))continue;
        if(!free||alt.moving.length<free.moving.length)free=alt;
      }
      if(!free)return {reason:'cet ensemble est fixé au sol : rien ne peut bouger',show:true};
      side=free;
    }
    const {moving,movingSet,hosts,holders}=side;
    if(moving.length>PIVOT_MAX_PARTS)return {reason:'trop de pièces liées ('+moving.length+')',show:true};

    // Course le long de la barre : la pince doit rester dans le tronçon de la barre (union des moitiés ± d'une même pièce sur cette droite).
    const spans=new Map();
    objects.forEach(o=>cachedConnectorRecords(o).forEach(r=>{
      const c=r.connector;
      if(c.type!=='bar'||c.role!=='output'||Math.abs(r.axis.dot(axisDir))<PIVOT_PARALLEL)return;
      const diff=r.position.clone().sub(pivotPoint),along=diff.dot(axisDir);
      if(diff.addScaledVector(axisDir,-along).length()>PIVOT_LATERAL)return;
      const other=along-(c.depth||0)*r.axis.dot(axisDir),span=spans.get(o)||[Infinity,-Infinity];
      span[0]=Math.min(span[0],along,other);span[1]=Math.max(span[1],along,other);spans.set(o,span);
    }));
    let slideMin=-SLIDE_RANGE,slideMax=SLIDE_RANGE;
    holders.forEach(({e,clipIn})=>{
      const span=spans.get(e.barObject);if(!span)return;
      const ca=e.clip.position.clone().sub(pivotPoint).dot(axisDir);
      const lo=clipIn?span[0]+GRIP_END_MARGIN-ca:ca-span[1]+GRIP_END_MARGIN,hi=clipIn?span[1]-GRIP_END_MARGIN-ca:ca-span[0]-GRIP_END_MARGIN;
      slideMin=Math.max(slideMin,lo);slideMax=Math.min(slideMax,hi);
    });
    slideMin=Math.min(0,slideMin);slideMax=Math.max(0,slideMax);
    if(main.hinge){slideMin=0;slideMax=0;}   // une charnière tourne, elle ne coulisse pas

    const start=new Map(moving.map(o=>[o,o.matrixWorld.clone()]));
    const base=createCollisionContext();
    const makeContexts=radius=>{
      const corridor=new Map();
      if(radius>0)hosts.forEach(h=>corridor.set(h,{point:pivotPoint,dir:axisDir,radius}));
      return new Map(moving.map(o=>[o,{...base,freeGround:true,pivotCorridor:corridor,
        obstacles:base.obstacles.filter(ob=>!movingSet.has(ob.object)&&(radius>0||!hosts.has(ob.object)))}]));
    };
    let contexts=makeContexts(PIVOT_CORRIDOR);
    const matrix=new THREE.Matrix4(),motion=new THREE.Matrix4(),toOrigin=new THREE.Matrix4().makeTranslation(-pivotPoint.x,-pivotPoint.y,-pivotPoint.z),
      fromOrigin=new THREE.Matrix4().makeTranslation(pivotPoint.x,pivotPoint.y,pivotPoint.z);
    const place=m=>moving.forEach(o=>{
      m.clone().multiply(start.get(o)).decompose(o.position,o.quaternion,o.scale);
      o.updateMatrix();o.updateMatrixWorld(true);
    });
    const apply={
      rotate:angle=>{motion.makeRotationAxis(axisDir,angle);matrix.copy(fromOrigin).multiply(motion).multiply(toOrigin);place(matrix);},
      slide:distance=>{matrix.makeTranslation(axisDir.x*distance,axisDir.y*distance,axisDir.z*distance);place(matrix);}
    };
    const blockedAt=(mode,value)=>{
      apply[mode](value);
      for(const o of moving){rejectReason='';if(collides(o,null,null,null,contexts.get(o)))return rejectReason||'collision';}
      return '';
    };
    // Une pose « à la limite » peut déjà frôler la pièce porteuse : on élargit le couloir, puis, en dernier recours, on l'ignore.
    // Le couloir n'était élargi que si la pièce touchait déjà la pièce porteuse AU REPOS : deux ailes symétriques, dont l'une frôlait sa pince (couloir élargi, elle tournait)
    // et l'autre non (couloir étroit, bloquée dès le premier cran), se comportaient donc différemment. On élargit aussi quand la pose de départ est libre mais coincée
    // dans les deux sens ; on garde le couloir le plus étroit qui laisse au moins un sens libre, et à défaut le plus étroit dont la pose de départ est libre.
    let baseline='',firstFree=-1,chosen=-1;
    const radii=[PIVOT_CORRIDOR,PIVOT_CORRIDOR*1.6,0];
    for(let i=0;i<radii.length;i++){
      contexts=makeContexts(radii[i]);
      baseline=blockedAt('rotate',0);
      if(baseline)continue;
      if(firstFree<0)firstFree=i;
      if(!blockedAt('rotate',PIVOT_STEP)||!blockedAt('rotate',-PIVOT_STEP)){chosen=i;break;}
    }
    if(chosen<0)chosen=firstFree;
    if(chosen<0){apply.rotate(0);return {reason:'la pièce est déjà en contact avec '+baseline,show:true};}
    let limitWhy='';
    contexts=makeContexts(radii[chosen]);baseline=blockedAt('rotate',0);apply.rotate(0);
    const limit=(mode,sign,step,max)=>{
      let free=0,hit=null;
      limitWhy='';
      for(let t=step;t<=max+1e-6;t+=step){const why=blockedAt(mode,sign*t);if(why){hit=t;limitWhy=why;break;}free=t;}
      if(hit===null){if(free<max-1e-6&&!blockedAt(mode,sign*max))free=max;return free;}
      let lo=free,hi=hit;
      for(let i=0;i<6;i++){const mid=(lo+hi)/2;if(blockedAt(mode,sign*mid))hi=mid;else lo=mid;}
      return lo;
    };
    const plan={objects:moving,dir:axisDir,pivot:pivotPoint,point:point.clone(),main,hinge:!!main.hinge,mode:null,t:0,tmin:0,tmax:0,why:['',''],
      apply:null,
      // Calcule la course du mode choisi (coûteux : une collision par pas), puis remet la pièce en place.
      prepare(mode){
        const step=mode==='rotate'?PIVOT_STEP:SLIDE_STEP,max=mode==='rotate'?[PIVOT_RANGE,PIVOT_RANGE]:[-slideMin,slideMax];
        // Rotation : si un tour complet est libre dans un sens, il l'est aussi dans l'autre (même cercle de poses) et à l'infini : aucune borne.
        // Sinon la course s'arrête au premier obstacle, dans chaque sens, et non plus à une distance fixe.
        const measure=()=>{
          const hi=limit(mode,1,step,max[1]),whyHi=limitWhy;
          if(mode==='rotate'&&hi>=PIVOT_RANGE-1e-6)return {tmin:-Infinity,tmax:Infinity,why:['',''],score:Infinity};
          const lo=limit(mode,-1,step,max[0]);
          return {tmin:-lo,tmax:hi,why:[limitWhy,whyHi],score:lo+hi};
        };
        const res=measure();
        plan.tmin=res.tmin;plan.tmax=res.tmax;plan.why=res.why;
        if(mode==='rotate')console.info('[Barre] rotation : couloir '+radii[chosen].toFixed(2)+(res.why[0]||res.why[1]?' ; bloquée par '+(res.why[0]||'—')+' (−) / '+(res.why[1]||'—')+' (+)':' ; libre'));
        plan.apply=apply[mode];plan.apply(0);plan.mode=mode;plan.t=0;
      },
      // Un cran de molette : va vers `wanted` (tenons ou radians, signé) aussi loin que rien ne gêne, SANS calculer toute la course (3 essais environ).
      reach(mode,wanted){
        const sign=wanted<0?-1:1,step=mode==='rotate'?PIVOT_STEP:SLIDE_STEP;
        const bound=mode==='rotate'?PIVOT_RANGE:(sign<0?-slideMin:slideMax);
        const max=Math.min(Math.abs(wanted),Math.max(0,bound));
        const free=max>1e-6?limit(mode,sign,step,max):0;
        plan.why=[limitWhy,limitWhy];
        plan.apply=apply[mode];plan.mode=mode;plan.apply(sign*free);
        return sign*free;
      }};
    return plan;
  }

  // Angle (autour de la barre) du point où le rayon de la souris perce le plan perpendiculaire à la barre ; null si la barre est vue de profil.
  function pivotAngle(ray,drag){
    const denominator=ray.direction.dot(drag.dir);
    if(Math.abs(denominator)<.2)return null;
    const t=_pv.subVectors(drag.pivot,ray.origin).dot(drag.dir)/denominator;
    if(!(t>0))return null;
    const hit=ray.at(t,new THREE.Vector3()).sub(drag.pivot);
    if(!drag.u){
      drag.u=Math.abs(drag.dir.y)<.9?new THREE.Vector3(0,1,0).cross(drag.dir).normalize():new THREE.Vector3(1,0,0).cross(drag.dir).normalize();
      drag.w=new THREE.Vector3().crossVectors(drag.dir,drag.u).normalize();
    }
    return Math.atan2(hit.dot(drag.w),hit.dot(drag.u));
  }
  function commitPivot(plan){
    plan.objects.forEach(o=>placedCollisionData.delete(o));
    placementRevision++;lastCandidate=null;lastGhostState='';
  }
  function clientRay(x,y){
    const rect=renderer.domElement.getBoundingClientRect();
    slideRaycaster.setFromCamera(new THREE.Vector2(((x-rect.left)/rect.width)*2-1,-((y-rect.top)/rect.height)*2+1),cam);
    return slideRaycaster.ray;
  }
  function beginPivot(event){
    if(typeof build==='undefined'||!build||slideDrag||pivotDrag||!placed.size)return false;
    const el=typeof renderer!=='undefined'&&renderer.domElement;
    if(!el||event.target!==el)return false;
    const hit=(clientRay(event.clientX,event.clientY),pickPartHit(slideRaycaster));
    if(!hit)return false;
    const brickHit=rayWorldBricks(slideRaycaster.ray,90),terrainHit=rayTerrain(slideRaycaster.ray,90);
    if((brickHit&&brickHit.t<hit.distance-.02)||(terrainHit&&terrainHit.t<hit.distance-.02))return false;
    const object=rootPart(hit.object);
    if(!object||object.parent!==scene)return false;
    const plan=planPivot(object,hit.point);
    if(plan.reason){hintHoldUntil=performance.now()+2200;buildHint(object.userData.partName+' : '+plan.reason,2200);console.info('[Barre] '+object.userData.partName+' : '+plan.reason+'.');return false;}
    plan.startX=event.clientX;plan.startY=event.clientY;plan.pointerId=event.pointerId;
    plan.forcedMode=(event.shiftKey||plan.hinge)?'rotate':'slide';   // charnière : toujours une rotation
    pivotDrag=plan;
    console.info('[Barre] '+object.userData.partName+' : '+plan.objects.length+' pièce(s) mobile(s) autour de la barre.');
    lastCandidate=null;lastGhostState='';
    if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
    el.style.cursor='grabbing';
    window.addEventListener('pointermove',onPivotMove,true);
    window.addEventListener('pointerup',onPivotUp,true);
    window.addEventListener('pointercancel',onPivotUp,true);
    window.addEventListener('blur',onPivotUp);
    buildHint(plan.hinge?'Charnière : glisse pour faire pivoter · molette : pivoter':'Barre : glisse pour coulisser (Maj enfoncée au clic : tourner) · molette : coulisser · Maj + molette : tourner',3000);
    return true;
  }
  function onPivotMove(event){
    const drag=pivotDrag;if(!drag)return;
    if(!drag.mode){
      // Le mode a été fixé au clic (Maj : rotation, sinon coulissement) ; on attend seulement un premier mouvement franc.
      const dx=event.clientX-drag.startX,dy=event.clientY-drag.startY;
      if(Math.hypot(dx,dy)<PIVOT_START_PX)return;
      const mode=drag.forcedMode;
      drag.prepare(mode);
      const ray=clientRay(drag.startX,drag.startY);                        // références prises au point de départ : pas de saut
      if(mode==='slide')drag.sGrab=axisParam(ray,drag.point,drag.dir);
      else{drag.last=pivotAngle(ray,drag);drag.total=0;}
      buildHint(mode==='slide'?'Coulissement le long de la barre':'Rotation autour de la barre',1200);
      console.info('[Barre] '+(mode==='slide'?'coulissement':'rotation')+' : '+(mode==='slide'?drag.tmin.toFixed(2)+' … '+drag.tmax.toFixed(2)+' tenons':(isFinite(drag.tmin)?(drag.tmin*180/Math.PI).toFixed(0)+'°':'∞')+' … '+(isFinite(drag.tmax)?(drag.tmax*180/Math.PI).toFixed(0)+'°':'∞')));
    }
    const ray=clientRay(event.clientX,event.clientY);
    let t;
    if(drag.mode==='slide'){
      const s=axisParam(ray,drag.point,drag.dir);
      if(s===null)return;
      if(drag.sGrab===null||drag.sGrab===undefined){drag.sGrab=s;return;}
      t=s-drag.sGrab;
    }else{
      const angle=pivotAngle(ray,drag);
      if(angle===null)return;
      if(drag.last===null||drag.last===undefined){drag.last=angle;return;}
      let delta=angle-drag.last;                                           // cumul continu : pas de saut à ±180°
      if(delta>Math.PI)delta-=2*Math.PI;else if(delta<-Math.PI)delta+=2*Math.PI;
      drag.last=angle;drag.total+=delta;t=drag.total;
    }
    const raw=t;t=Math.max(drag.tmin,Math.min(drag.tmax,t));
    if(t!==raw&&drag.mode==='rotate'){const why=raw>t?drag.why[1]:drag.why[0];if(why)buildHint('Rotation bloquée par : '+why,700);}
    if(drag.mode==='rotate')drag.total=t;   // bloqué : le cumul repart de l'angle atteint (retour immédiat), sans « course morte »
    if(Math.abs(t-drag.t)<1e-4)return;
    drag.t=t;drag.apply(t);
    drag.objects.forEach(o=>placedCollisionData.delete(o));
    placementRevision++;
  }
  function onPivotUp(event){
    const drag=pivotDrag;if(!drag)return;
    if(event&&event.type!=='blur'&&event.pointerId!==undefined&&event.pointerId!==drag.pointerId)return;
    pivotDrag=null;
    window.removeEventListener('pointermove',onPivotMove,true);
    window.removeEventListener('pointerup',onPivotUp,true);
    window.removeEventListener('pointercancel',onPivotUp,true);
    window.removeEventListener('blur',onPivotUp);
    try{renderer.domElement.style.cursor='';}catch(_){}
    if(!drag.mode)drag.objects.forEach(o=>{o.updateMatrixWorld(true);});    // simple clic : rien n'a bougé
    commitPivot(drag);
    settleSoon(60);
  }


  // ======================= Rotules (ball joints) : basculer / tourner =======================
  // Une boule dans sa coque : le CENTRE est fixe, tout le reste est libre. Contrairement à un axe Technic (un seul mouvement le long de la droite, une seule rotation autour),
  // la pièce peut basculer dans TOUTES les directions autour de la boule (jusqu'à BALL_MAX_TILT) et tourner sur elle-même sans limite.
  //   molette            = basculer (dans le plan vertical de l'écran) ;
  //   Alt + molette      = basculer de côté (dans le plan horizontal de l'écran) — ou défilement horizontal du pavé tactile ;
  //   Maj + molette      = tourner la pièce sur elle-même (autour de son col / de l'axe de sa coque), par crans de PIVOT_WHEEL_STEP.
  // Mêmes règles que les autres liaisons : sur le fantôme, le réglage s'ajoute à la pose déduite (manualBall) ; sur une pièce posée, le mouvement est réel, entraîne tout ce qui lui est
  // rigidement lié et s'arrête au premier contact (relief, joueur, brique du monde, autre pièce).
  const BALL_HINT='Rotule : molette = haut / bas · Alt + molette = gauche / droite · Maj + molette = rotation Z';
  const deg=r=>Math.round(r*180/Math.PI);

  // ---- Trois angles indépendants ----
  // Orientation = inclinaison (X, Y) PUIS rotation sur soi-même (Z). Les axes X et Y sont attachés au côté fixe de la rotule (axe neutre n0), pas à la caméra :
  // changer X / Y ne vrille jamais la pièce, et revenir aux mêmes X / Y redonne exactement la même pose. a = axe actuel du côté mobile.
  //>>ball-math
  function ballFrame(n0){
    const up=Math.abs(n0.y)<.9?new THREE.Vector3(0,1,0):new THREE.Vector3(0,0,-1);
    const Y=up.addScaledVector(n0,-up.dot(n0)).normalize(),X=new THREE.Vector3().crossVectors(Y,n0).normalize();
    return {X,Y};
  }
  function ballSwing(n0,a,f){
    const q=new THREE.Quaternion().setFromUnitVectors(n0,a),r=ballAxisAngle(q),v=r.axis.multiplyScalar(r.angle);
    return {x:v.dot(f.X),y:v.dot(f.Y)};
  }
  function ballAxisAngle(q){
    const s=q.w<0?-1:1,w=Math.min(1,q.w*s),k=Math.sqrt(1-w*w);
    return {angle:2*Math.acos(w),axis:k<1e-6?new THREE.Vector3(1,0,0):new THREE.Vector3(q.x*s/k,q.y*s/k,q.z*s/k)};
  }
  // Rotation (monde) qui amène l'inclinaison actuelle à (x, y), limitée à la butée.
  function ballSwingDelta(n0,a,f,x,y){
    const k=Math.min(1,(BALL_MAX_TILT-1e-4)/(Math.hypot(x,y)||1));
    const v=f.X.clone().multiplyScalar(x*k).addScaledVector(f.Y,y*k),angle=v.length();
    const next=new THREE.Quaternion();if(angle>1e-9)next.setFromAxisAngle(v.divideScalar(angle),angle);
    return next.multiply(new THREE.Quaternion().setFromUnitVectors(n0,a).invert());
  }
  //<<ball-math
  // Quel angle (x ou y) suit la souris horizontale / verticale, et dans quel sens, vu de la caméra actuelle. lever = du centre de la boule vers la pièce.
  function ballScreenMap(f,lever){
    const right=new THREE.Vector3(1,0,0).applyQuaternion(cam.quaternion),up=new THREE.Vector3(0,1,0).applyQuaternion(cam.quaternion);
    const mx=new THREE.Vector3().crossVectors(f.X,lever),my=new THREE.Vector3().crossVectors(f.Y,lever);
    const yIsH=Math.abs(my.dot(right)*mx.dot(up))>=Math.abs(mx.dot(right)*my.dot(up));
    const h=yIsH?'y':'x',v=yIsH?'x':'y';
    return {h,v,hs:(yIsH?my:mx).dot(right)<0?-1:1,vs:(yIsH?mx:my).dot(up)<0?-1:1};
  }
  const ballLever=(object,center)=>new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()).sub(center);
  const ballLabel=(s,extra)=>'Rotule : X '+deg(s.x)+'° · Y '+deg(s.y)+'°'+(extra||'');
  // Un cran de molette : molette = haut / bas, Alt (ou défilement horizontal) = gauche / droite.
  // ======================= Maj + molette : charnière sur axe / pion =======================
  // Un pion dans un trou ne soude pas : on coupe UNE droite d'axe à la fois et on regarde si la pièce visée se détache du reste.
  // Si oui, c'est le plus petit morceau (mâchoire, capot…) qui tourne autour de cette droite, même sans axe ni trou sur la pièce visée.
  const HINGE_FREE_RADIUS=1.2;   // unités du jeu (24 LDU) : couvre un arrondi d'un tenon de large centré près de l'axe
  // Tout le recouvrement des deux boîtes tient-il à moins de HINGE_FREE_RADIUS de la droite {point, dir} ?
  function nearHingeLine(a,b,line){
    const o=a.clone().intersect(b),v=new THREE.Vector3();
    for(let i=0;i<8;i++){
      v.set(i&1?o.max.x:o.min.x,i&2?o.max.y:o.min.y,i&4?o.max.z:o.min.z).sub(line.point);
      v.addScaledVector(line.dir,-v.dot(line.dir));
      if(v.length()>(line.radius||HINGE_FREE_RADIUS))return false;
    }
    return true;
  }
  function planLineHinge(object,point){
    const objects=[...placed.values()].filter(o=>o.parent===scene&&!dynamicObjects.has(o)&&!activeDynamic.has(o));
    if(!objects.includes(object))return null;
    const lines=[];
    for(const e of slideEdgesOf(objects)){
      const mid=e.holeEnds[0].clone().add(e.holeEnds[1]).multiplyScalar(.5);
      let line=lines.find(l=>Math.abs(l.dir.dot(e.dir))>.999&&mid.clone().sub(l.point).cross(l.dir).length()<.1);
      if(!line)lines.push(line={dir:e.dir.clone().normalize(),point:mid,edges:[]});
      line.edges.push(e);
    }
    if(!lines.length)return null;
    const records=[];objects.forEach(o=>cachedConnectorRecords(o).forEach(r=>records.push(r)));
    const grid=recordGrid(records),links=[];
    records.forEach(a=>forNearbyRecords(grid,a.position,b=>{
      const slide=(a.connector.rod&&b.connector.hole)||(a.connector.hole&&b.connector.rod);
      if(a.object!==b.object&&!slide&&!isBallPair(a.connector,b.connector)&&recordsLinked(a,b,LINK_FLOOR,LINK_PAD))links.push({a:a.object,b:b.object,q:linkSloppiness(a,b)});
      return false;
    }));
    links.sort((x,y)=>x.q-y.q);
    const balls=ballEdgesOf(objects);
    let best=null;
    for(const line of lines){
      const parent=new Map(objects.map(o=>[o,o]));
      const find=o=>{while(parent.get(o)!==o){parent.set(o,parent.get(parent.get(o)));o=parent.get(o);}return o;};
      const join=(a,b)=>parent.set(find(a),find(b));
      const separates=(a,b)=>line.edges.some(e=>{const r=find(e.rodObject),h=find(e.holeObject);return (r===a&&h===b)||(r===b&&h===a);});
      lines.forEach(l=>{if(l!==line)l.edges.forEach(e=>join(e.rodObject,e.holeObject));});
      links.forEach(l=>{if(l.q<=FIRM_LINK||!separates(find(l.a),find(l.b)))join(l.a,l.b);});
      const roots=new Set([find(object)]),side=()=>objects.filter(o=>roots.has(find(o)));
      let moving=side();
      const set=new Set(moving);
      // La pièce visée doit tenir à cette droite, et un autre morceau percé doit rester de l'autre côté.
      if(!line.edges.some(e=>set.has(e.rodObject)||set.has(e.holeObject))||!line.edges.some(e=>!set.has(e.holeObject)))continue;
      // Ce qui pend du morceau par une rotule le suit.
      for(let grew=true;grew;){
        grew=false;
        for(const b of balls){const x=find(b.ballObject),y=find(b.socketObject);if(roots.has(x)!==roots.has(y)){roots.add(x);roots.add(y);grew=true;}}
      }
      moving=side();
      if(moving.length*2>objects.length||anchoredToTerrain(moving))continue;
      const offset=point.clone().sub(line.point),distance=offset.addScaledVector(line.dir,-offset.dot(line.dir)).length();
      if(!best||distance<best.distance)best={line,moving,distance};
    }
    if(!best)return null;
    const {line,moving}=best,movingSet=new Set(moving);
    const exclude=new Set([...moving,...line.edges.map(e=>e.rodObject)]);
    const start=new Map(moving.map(o=>[o,o.matrixWorld.clone()]));
    const base=createCollisionContext();
    const contexts=new Map(moving.map(o=>[o,{...base,freeGround:true,exclude,hingeLine:line}]));
    const setAngle=angle=>{
      const c=line.point,m=new THREE.Matrix4().makeTranslation(c.x,c.y,c.z)
        .multiply(new THREE.Matrix4().makeRotationAxis(line.dir,angle))
        .multiply(new THREE.Matrix4().makeTranslation(-c.x,-c.y,-c.z));
      moving.forEach(o=>{m.clone().multiply(start.get(o)).decompose(o.position,o.quaternion,o.scale);o.updateMatrix();o.updateMatrixWorld(true);});
    };
    const blocked=()=>{for(const o of moving){rejectReason='';if(collides(o,null,null,null,contexts.get(o)))return rejectReason||'collision';}return '';};
    // Les pièces percées de cette droite qui touchent déjà le morceau au départ ne sont pas des obstacles.
    setAngle(0);
    if(blocked())line.edges.forEach(e=>{if(!movingSet.has(e.holeObject))exclude.add(e.holeObject);});
    return {
      objects:moving,
      rotate(angle){
        let done=0,why='';
        const steps=Math.max(1,Math.ceil(Math.abs(angle)/BALL_TEST_STEP));
        for(let i=1;i<=steps;i++){const next=angle*i/steps;setAngle(next);why=blocked();if(why)break;done=next;}
        setAngle(done);
        return {moved:done,why};
      }
    };
  }

  function ballWheelTarget(event,sign,swing,map){
    const target={x:swing.x,y:swing.y};
    if(event.altKey||(!event.shiftKey&&Math.abs(event.deltaX)>Math.abs(event.deltaY)))target[map.h]+=sign*map.hs*BALL_WHEEL_STEP;
    else target[map.v]-=sign*map.vs*BALL_WHEEL_STEP;
    return target;
  }

  // Rotules engagées entre pièces posées : {ballObject, socketObject, ball, socket, center}
  function ballEdgesOf(objects){
    const balls=[],sockets=[];
    objects.forEach(o=>cachedConnectorRecords(o).forEach(r=>{
      if(r.connector.type==='ball'&&r.connector.role==='output')balls.push(r);
      else if(r.connector.type==='bsocket'&&r.connector.role==='input')sockets.push(r);
    }));
    const edges=[];
    for(const b of balls)for(const k of sockets){
      if(b.object===k.object||!BrickConnectors.canConnect(b.connector,k.connector)||b.position.distanceTo(k.position)>BALL_LINK)continue;
      edges.push({ballObject:b.object,socketObject:k.object,ball:b,socket:k,center:k.position.clone()});
    }
    return edges;
  }
  // Union-find des liaisons RIGIDES (tenons, creux, barre / pince, axe / trou), SANS les rotules : chaque côté d'une rotule est un ensemble de pièces rigidement liées.
  // Un côté de rotule = pièces rigidement liées. recordsLinked() est volontairement large (LINK_FLOOR = 4,4 LDU en 3D, axes à ±25°) : deux pièces articulées qui se frôlent
  // avec des tenons « à peu près » en face passaient pour liées, et la rotule était déclarée « rigide ». On garde donc la reconnaissance large (rien n'est perdu), mais les liaisons
  // sont appliquées de la plus nette (tenons exactement alignés, axes, barres) à la plus approximative, et une liaison qui souderait les deux côtés d'une même rotule
  // est refusée : la rotule est une jonction logique, un simple contact ne la rend pas rigide.
  const linkSloppiness=(a,b)=>{
    if(!isPlainJoint(a.connector,b.connector))return 0;
    const d=_s1.subVectors(b.position,a.position),along=d.dot(a.axis);
    return _s2.copy(d).addScaledVector(a.axis,-along).length();   // décalage latéral entre les deux connecteurs
  };
  function rigidUnion(objects,edges=[]){
    const records=[];objects.forEach(o=>cachedConnectorRecords(o).forEach(r=>records.push(r)));
    const grid=recordGrid(records),parent=new Map(objects.map(o=>[o,o]));
    const find=o=>{let r=o;while(parent.get(r)!==r)r=parent.get(r);while(parent.get(o)!==r){const n=parent.get(o);parent.set(o,r);o=n;}return r;};
    const separates=(ra,rb)=>edges.some(e=>{const x=find(e.ballObject),y=find(e.socketObject);return (x===ra&&y===rb)||(x===rb&&y===ra);});
    const join=(a,b)=>{const ra=find(a),rb=find(b);if(ra!==rb&&!separates(ra,rb))parent.set(ra,rb);};
    const links=[];
    records.forEach(a=>forNearbyRecords(grid,a.position,b=>{
      if(a.object!==b.object&&!isBallPair(a.connector,b.connector)&&recordsLinked(a,b,LINK_FLOOR,LINK_PAD))links.push({a:a.object,b:b.object,q:linkSloppiness(a,b)});
      return false;
    }));
    slideEdgesOf(objects).forEach(e=>links.push({a:e.rodObject,b:e.holeObject,q:0}));
    links.sort((x,y)=>x.q-y.q).forEach(l=>join(l.a,l.b));
    return {find,join};
  }
  // Pièces posées d'un groupe rigide qui touche une rotule (cache par état du modèle) : la molette peut les faire basculer.
  let ballCapableCache={revision:-1,size:-1,set:null};
  function ballCapableSet(){
    if(ballCapableCache.set&&ballCapableCache.revision===placementRevision&&ballCapableCache.size===placed.size)return ballCapableCache.set;
    const objects=[...placed.values()].filter(o=>o.parent===scene&&!dynamicObjects.has(o)&&!activeDynamic.has(o)),set=new Set();
    try{
      const edges=ballEdgesOf(objects);
      if(edges.length){
        const {find}=rigidUnion(objects,edges),roots=new Set();
        edges.forEach(e=>{roots.add(find(e.ballObject));roots.add(find(e.socketObject));});
        objects.forEach(o=>{if(roots.has(find(o)))set.add(o);});
      }
    }catch(error){console.warn('[Rotule] calcul des pièces sur rotule :',error&&error.message||error);}
    ballCapableCache={revision:placementRevision,size:placed.size,set};
    return set;
  }

  // Prépare un mouvement sur la rotule la plus proche du point visé : renvoie le plan (plan.rotate(axe, angle) / plan.spinAxis()), ou {reason}.
  function planBall(object,point,opts){
    opts=opts||{};
    const objects=[...placed.values()].filter(o=>o.parent===scene&&!dynamicObjects.has(o)&&!activeDynamic.has(o));
    if(!objects.includes(object))return {reason:'cette pièce est en mouvement'};
    const edges=ballEdgesOf(objects);
    if(!edges.length)return {reason:'cette pièce n\u2019est pas montée sur une rotule'};
    const {find}=rigidUnion(objects,edges),rootObject=find(object);
    const ownBalls=edges.filter(e=>e.ballObject===object||e.socketObject===object);
    const groupBalls=(ownBalls.length||gestureOwnOnly(opts))?[]:edges.filter(e=>find(e.ballObject)===rootObject||find(e.socketObject)===rootObject);
    const ballRadius=gesturePickRadius(opts);
    const mine=ownBalls.length?ownBalls:groupBalls.filter(e=>e.center.distanceTo(point)<=ballRadius);   // sa propre rotule d'abord ; sinon celle du groupe rigide la plus proche (clic molette : sans limite ; molette : près du point visé)
    if(opts.probe){
      if(!mine.length)return null;
      let d=Infinity;mine.forEach(e=>{d=Math.min(d,e.center.distanceTo(point));});
      return {probe:true,own:ownBalls.length>0,distance:d};
    }
    if(!mine.length)return {reason:groupBalls.length?'aucune rotule à proximité de l\u2019endroit visé':'cette pièce n\u2019est pas montée sur une rotule'};
    let main=mine[0],best=Infinity;
    mine.forEach(e=>{const d=e.center.distanceTo(point);if(d<best){best=d;main=e;}});
    const center=main.center.clone(),rootBall=find(main.ballObject),rootSocket=find(main.socketObject);
    if(rootBall===rootSocket)return {reason:'les deux côtés de la rotule sont rigidement liés : rien ne peut bouger',show:true};
    // Un côté de la rotule = son ensemble rigide PLUS toutes ses sous-parties : tout ce qui pend de lui par d'AUTRES rotules (autre centre) l'accompagne dans le mouvement.
    // Avant, une pièce qui portait elle-même une autre rotule (chaîne bras → avant-bras → main, tête sur le cou…) était refusée (« aussi tenue par une autre rotule »).
    // Seule une vraie boucle (la chaîne revient de l'autre côté de la rotule visée) interdit le mouvement.
    const isMainBall=e=>e.center.distanceTo(center)<=BALL_LINK;   // la rotule visée (et une éventuelle jumelle au même centre) n'est pas franchie
    const carriedRoots=start=>{
      const roots=new Set([start]);let grew=true;
      while(grew){
        grew=false;
        for(const e of edges){
          if(isMainBall(e))continue;
          const rb=find(e.ballObject),rs=find(e.socketObject),inB=roots.has(rb),inS=roots.has(rs);
          if(inB===inS)continue;
          roots.add(inB?rs:rb);grew=true;
        }
      }
      return roots;
    };
    const carriedBall=carriedRoots(rootBall),carriedSocket=carriedRoots(rootSocket);
    if(carriedBall.has(rootSocket)||carriedSocket.has(rootBall))return {reason:'les pièces forment une boucle (une autre rotule relie les deux côtés) : rien ne peut bouger',show:true};
    const side=roots=>objects.filter(o=>roots.has(find(o)));
    let movingIsBall=rootObject===rootBall,moving=side(movingIsBall?carriedBall:carriedSocket),other=side(movingIsBall?carriedSocket:carriedBall);
    // Côté qui bouge : celui de la pièce visée, sauf s'il est fixé au sol (le sol ne bouge pas) ou nettement plus grand que l'autre (la branche tourne, pas la voiture entière).
    const movingAnchored=anchoredToTerrain(moving),otherAnchored=anchoredToTerrain(other);
    if(movingAnchored&&otherAnchored)return {reason:'les deux côtés de la rotule sont fixés au sol',show:true};
    // Le côté de la pièce cliquée bouge par défaut. On bascule vers l'autre côté seulement si le côté cliqué
    // est fixé au sol (le sol ne bouge pas) ou, quand la pièce cliquée n'a pas ses propres connecteurs rotule
    // (fallback sur le groupe rigide), si l'autre côté est plus petit (la branche, pas la voiture entière).
    if(movingAnchored&&!otherAnchored){const t=moving;moving=other;other=t;movingIsBall=!movingIsBall;}
    else if(ownBalls.length===0&&!movingAnchored&&!otherAnchored&&other.length<moving.length){const t=moving;moving=other;other=t;movingIsBall=!movingIsBall;}
    if(moving.length>PIVOT_MAX_PARTS)return {reason:'trop de pièces liées ('+moving.length+')',show:true};
    const movingSet=new Set(moving);
    const neckStart=main.ball.axis.clone().normalize().negate(),openAxis=main.socket.axis.clone().normalize();
    const tiltAt=q=>{
      const neck=movingIsBall?neckStart.clone().applyQuaternion(q):neckStart,open=movingIsBall?openAxis:openAxis.clone().applyQuaternion(q);
      return Math.acos(Math.max(-1,Math.min(1,neck.dot(open))));
    };
    const start=new Map(moving.map(o=>[o,o.matrixWorld.clone()]));
    const cur=new THREE.Quaternion(),toCentre=new THREE.Matrix4().makeTranslation(-center.x,-center.y,-center.z),fromCentre=new THREE.Matrix4().makeTranslation(center.x,center.y,center.z),rot=new THREE.Matrix4(),all=new THREE.Matrix4();
    const setPose=q=>{
      all.copy(fromCentre).multiply(rot.makeRotationFromQuaternion(q)).multiply(toCentre);
      moving.forEach(o=>{all.clone().multiply(start.get(o)).decompose(o.position,o.quaternion,o.scale);o.updateMatrix();o.updateMatrixWorld(true);});
    };
    const base=createCollisionContext();
    const ballZone={center:center.clone(),radius:BALL_ZONE*ballScale(main.ball.connector||main.ball),objects:new Set([main.ballObject,main.socketObject])};
    const makeContexts=ignoreHost=>new Map(moving.map(o=>[o,{...base,freeGround:true,ballZone,
      obstacles:base.obstacles.filter(ob=>!movingSet.has(ob.object)&&(!ignoreHost||!(ob.object===main.ballObject||ob.object===main.socketObject)))}]));
    let contexts=makeContexts(false);
    const blockedNow=()=>{for(const o of moving){rejectReason='';if(collides(o,null,null,null,contexts.get(o)))return rejectReason||'collision';}return '';};
    // La pose actuelle peut déjà frôler la pièce porteuse (voxels de collision) : on ignore alors celle-ci, mais jamais les autres pièces.
    setPose(cur);
    let baseline=blockedNow();
    if(baseline){contexts=makeContexts(true);baseline=blockedNow();}
    if(baseline){setPose(cur);return {reason:'la pièce est déjà en contact avec '+baseline,show:true};}
    const spinStart=movingIsBall?neckStart:openAxis;
    return {
      objects:moving,center,movingIsBall,
      spinAxis:()=>spinStart.clone().applyQuaternion(cur),
      swing(){const n0=movingIsBall?openAxis:neckStart;return ballSwing(n0,this.spinAxis(),ballFrame(n0));},
      frame:()=>ballFrame(movingIsBall?openAxis:neckStart),
      swingTo(x,y){const n0=movingIsBall?openAxis:neckStart,r=ballAxisAngle(ballSwingDelta(n0,this.spinAxis(),ballFrame(n0),x,y));return this.rotate(r.axis,r.angle);},
      tilt:()=>tiltAt(cur),
      // Tourne de `angle` (radians, signé) autour de `axis` (monde) passant par le centre de la boule, aussi loin que rien ne gêne. Renvoie {moved, why, tilt}.
      rotate(axis,angle){
        const steps=Math.max(1,Math.ceil(Math.abs(angle)/BALL_TEST_STEP)),dq=new THREE.Quaternion().setFromAxisAngle(axis.clone().normalize(),angle/steps);
        let done=0,why='';
        for(let i=0;i<steps;i++){
          const next=dq.clone().multiply(cur),t=tiltAt(next);
          if(t>BALL_MAX_TILT+1e-6&&t>tiltAt(cur)+1e-6){why='butée de la rotule ('+deg(BALL_MAX_TILT)+'°)';break;}
          setPose(next);
          const bad=blockedNow();
          if(bad){why=bad;break;}
          cur.copy(next);done++;
        }
        setPose(cur);
        return {moved:done*angle/steps,why,tilt:tiltAt(cur)};
      }
    };
  }
  // Molette sur une pièce posée. Renvoie le plan refusé (avec reason) si rien n'a pu être préparé.
  let ballWheelLock=null;   // la pièce tourne sous le curseur : tant que la souris reste en place, les crans suivants visent la même
  function ballWheel(event,sign,object,point){
    const plan=planBall(object,point);
    if(plan.reason)return plan;
    event.preventDefault();event.stopImmediatePropagation();
    ballWheelLock={object,point:point.clone(),x:event.clientX,y:event.clientY,time:performance.now()};
    let result;
    if(event.shiftKey)result=plan.rotate(plan.spinAxis(),sign*PIVOT_WHEEL_STEP);
    else{
      const target=ballWheelTarget(event,sign,plan.swing(),ballScreenMap(plan.frame(),ballLever(object,plan.center)));
      result=plan.swingTo(target.x,target.y);
    }
    if(Math.abs(result.moved)<1e-4){hintHoldUntil=performance.now()+1200;buildHint('Rotule bloquée : '+(result.why||'butée'),1200);return plan;}
    commitPivot(plan);settleSoon(60);
    showVariantBadge(ballLabel(plan.swing(),event.shiftKey?' · Z '+(sign>0?'+':'−')+deg(PIVOT_WHEEL_STEP)+'°':''));
    return plan;
  }

  // Clic molette maintenu sur une rotule : la souris fait basculer la pièce autour du centre de la boule (Maj enfoncée au clic : rotation sur elle-même).
  // Renvoie true (geste démarré), false (pas de rotule ici : axes et barres prennent le relais) ou 'stop' (rotule bloquée : raison affichée, rien d'autre à essayer).
  const BALL_DRAG_SPEED=.007,BALL_SNAP=Math.PI/36;   // radians par pixel ; crans de 5°
  function beginBall(event){
    if(typeof build==='undefined'||!build||slideDrag||pivotDrag||ballDrag||!placed.size)return false;
    const el=typeof renderer!=='undefined'&&renderer.domElement;
    if(!el||event.target!==el)return false;
    const hit=(clientRay(event.clientX,event.clientY),pickPartHit(slideRaycaster));
    if(!hit)return false;
    const brickHit=rayWorldBricks(slideRaycaster.ray,90),terrainHit=rayTerrain(slideRaycaster.ray,90);
    if((brickHit&&brickHit.t<hit.distance-.02)||(terrainHit&&terrainHit.t<hit.distance-.02))return false;
    const object=rootPart(hit.object);
    if(!object||object.parent!==scene)return false;
    const connectors=object.userData.partConnectors||[],hasBall=connectors.some(isBallConn);
    if(!hasBall&&!ballCapableSet().has(object))return false;
    const plan=planBall(object,hit.point);
    if(plan.reason){
      const other=connectors.some(c=>c.type==='bar'||c.type==='clip'||c.rod||c.hole);
      if(other||(!plan.show&&!hasBall))return false;
      hintHoldUntil=performance.now()+2200;buildHint(object.userData.partName+' : '+plan.reason,2200);
      console.info('[Rotule] '+object.userData.partName+' : '+plan.reason+'.');
      return 'stop';
    }
    ballDrag={plan,spin:!!event.shiftKey,x:event.clientX,y:event.clientY,pointerId:event.pointerId,moved:false,
      start:plan.swing(),map:ballScreenMap(plan.frame(),ballLever(object,plan.center)),turned:0};
    lastCandidate=null;lastGhostState='';
    if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
    el.style.cursor='grabbing';
    window.addEventListener('pointermove',onBallMove,true);
    window.addEventListener('pointerup',onBallUp,true);
    window.addEventListener('pointercancel',onBallUp,true);
    window.addEventListener('blur',onBallUp);
    buildHint(event.shiftKey?'Rotule : déplace la souris à gauche / à droite pour tourner la pièce':'Rotule : déplace la souris pour incliner la pièce (X / Y)',2000);
    return true;
  }
  function onBallMove(event){
    const drag=ballDrag;if(!drag)return;
    // Déplacement total depuis le clic : revenir au point de départ remet la pièce comme avant.
    const dx=event.clientX-drag.x,dy=event.clientY-drag.y,plan=drag.plan,snap=v=>Math.round(v/BALL_SNAP)*BALL_SNAP;
    let result,note='';
    if(drag.spin){
      const wanted=snap(dx*BALL_DRAG_SPEED),step=wanted-drag.turned;
      if(!step)return;
      result=plan.rotate(plan.spinAxis(),step);drag.turned+=result.moved;note=' · Z '+deg(drag.turned)+'°';
    }else{
      const {h,v,hs,vs}=drag.map,target={x:drag.start.x,y:drag.start.y};
      if(Math.abs(dx)>6)target[h]=snap(drag.start[h]+hs*dx*BALL_DRAG_SPEED);
      if(Math.abs(dy)>6)target[v]=snap(drag.start[v]-vs*dy*BALL_DRAG_SPEED);
      result=plan.swingTo(target.x,target.y);
    }
    if(Math.abs(result.moved)>1e-4){drag.moved=true;plan.objects.forEach(o=>placedCollisionData.delete(o));placementRevision++;}
    showVariantBadge(ballLabel(plan.swing(),note+(result.why?' · '+result.why:'')));
  }
  function onBallUp(event){
    const drag=ballDrag;if(!drag)return;
    if(event&&event.type!=='blur'&&event.pointerId!==undefined&&event.pointerId!==drag.pointerId)return;
    ballDrag=null;
    window.removeEventListener('pointermove',onBallMove,true);
    window.removeEventListener('pointerup',onBallUp,true);
    window.removeEventListener('pointercancel',onBallUp,true);
    window.removeEventListener('blur',onBallUp);
    try{renderer.domElement.style.cursor='';}catch(_){}
    if(drag.moved){commitPivot(drag.plan);settleSoon(60);}
  }

  // Molette : le joueur commande lui-même le mouvement sur une barre ou un axe (le jeu n'a plus à le deviner).
  //   molette        = coulisser le long de la barre / de l'axe, par crans d'un demi-tenon ;
  //   Maj + molette  = tourner autour, par crans de PIVOT_WHEEL_STEP (15°).
  //  1) Un fantôme est accroché à une barre / un axe (même foncé) : le réglage s'ajoute à la pose déduite (voir manualFor).
  //  2) Sinon, une pièce posée accrochée à une barre (pince, poignée) ou enfilée sur un axe Technic est déplacée pour de bon, avec tout ce qui lui est lié,
  //     jusqu'au premier contact. Partout ailleurs la molette garde son rôle habituel.
  const wrapAngle=a=>{a=((a+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI;return Math.abs(a)<1e-6?0:a;};
  // Orientation libre de ce qu'on tient (voir manualQ). Phase de CAPTURE : passe avant le zoom de la caméra. Elle s'efface devant les rôles existants de la molette :
  // fantôme accroché à une rotule / charnière / barre / axe (réglage fin de l'accroche), ou curseur sur une pièce posée qui coulisse / pivote.
  const ORIENT_STEP=Math.PI/12,UPV=new THREE.Vector3(0,1,0),_ofw=new THREE.Vector3(),_ort=new THREE.Vector3();
  window.addEventListener('wheel',event=>{
    if(typeof build==='undefined'||!build||eyedropper||slideDrag||pivotDrag||ballDrag||event.ctrlKey||event.metaKey)return;
    if(!pendingAssembly)return;                                  // orientation libre à la molette : seulement pour un gros morceau (assemblage), jamais pour une pièce unique
    const el=typeof renderer!=='undefined'&&renderer.domElement;
    if(!el||event.target!==el)return;
    const raw=event.deltaY||event.deltaX;
    if(!raw)return;
    if(ghost&&ghost.visible&&(ghostBall||ghostHinge||ghostAxis))return;
    if(placed.size){
      const hit=(clientRay(event.clientX,event.clientY),pickPartHit(slideRaycaster));
      const object=hit&&rootPart(hit.object);
      if(object&&object.parent===scene&&placed.has(object.userData.placementId)){
        const cs=object.userData.partConnectors||[];
        if(cs.some(c=>c.type==='bar'||c.type==='clip'||isHingeConn(c)||c.rod||c.hole||isBallConn(c))||slideCapableSet().has(object)||ballCapableSet().has(object))return;
      }
    }
    // Axes dans le repère de la caméra : verticale (molette), horizontale latérale (Maj : basculer), horizontale dans le sens du regard (Alt : pencher).
    cam.getWorldDirection(_ofw);_ofw.y=0;
    if(_ofw.lengthSq()<1e-4){_ofw.set(0,1,0).applyQuaternion(cam.quaternion);_ofw.y=0;}   // regard presque vertical : on prend le haut de l'écran
    if(_ofw.lengthSq()<1e-4)_ofw.set(0,0,-1);
    _ofw.normalize();_ort.crossVectors(_ofw,UPV).normalize();
    const axis=event.altKey?_ofw:(event.shiftKey?_ort:UPV),sign=raw>0?1:-1;
    manualQ.premultiply(new THREE.Quaternion().setFromAxisAngle(axis,sign*ORIENT_STEP)).normalize();
    manualOn=Math.abs(manualQ.w)<.999999;
    if(!manualOn)manualQ.set(0,0,0,1);                           // revenu à l'orientation d'origine : les accroches reprennent la main
    event.preventDefault();event.stopImmediatePropagation();
    lastGhostState='';lastGhostUpdate=0;
    showVariantBadge(manualOn?'Orientation libre (molette : tourner · Maj : basculer · Alt : pencher · Retour arrière : réinitialiser)':'Orientation d\u2019origine : les accroches reprennent la main');
  },{capture:true,passive:false});

  window.addEventListener('wheel',event=>{
    if(typeof build==='undefined'||!build||eyedropper||slideDrag||pivotDrag||ballDrag||event.ctrlKey||event.metaKey)return;
    const el=typeof renderer!=='undefined'&&renderer.domElement;
    if(!el||event.target!==el)return;
    const raw=event.deltaY||event.deltaX;   // Maj + molette arrive en deltaX sur certains systèmes
    if(!raw)return;
    const sign=raw>0?1:-1,rotate=event.shiftKey;

    // 0) fantôme accroché à une rotule : basculer (molette / Alt + molette) ou tourner sur soi-même (Maj + molette)
    if(ghost&&ghost.visible&&ghostBall&&ghostBall.owner&&ghostBall.connector&&!ghostAxis){
      const wc=worldConnector(ghostBall.owner,ghostBall.connector),key=ballKeyOf(wc.position);
      if(manualBall.key!==key||!manualBall.quat||manualBall.revision!==placementRevision)manualBall={key,quat:new THREE.Quaternion(),revision:placementRevision};
      // n = axe de l'ouverture de la coque, pose neutre : le col (ou l'axe propre de la pièce posée) y est aligné tant qu'on n'a rien réglé.
      const n=(ghostBall.connector.type==='bsocket'?wc.axis.clone():wc.axis.clone().negate()).normalize();
      const own=n.clone().applyQuaternion(manualBall.quat),f=ballFrame(n);
      event.preventDefault();event.stopImmediatePropagation();
      let delta;
      if(rotate)delta=new THREE.Quaternion().setFromAxisAngle(own,sign*PIVOT_WHEEL_STEP);
      else{
        const target=ballWheelTarget(event,sign,ballSwing(n,own,f),ballScreenMap(f,ballLever(ghost,wc.position)));
        delta=ballSwingDelta(n,own,f,target.x,target.y);
      }
      manualBall.quat=delta.multiply(manualBall.quat).normalize();
      lastGhostState='';lastGhostUpdate=0;
      showVariantBadge(ballLabel(ballSwing(n,n.clone().applyQuaternion(manualBall.quat),f),' (molette : haut / bas · Alt : gauche / droite · Maj : rotation Z)'));
      return;
    }

    // 0 bis) fantôme accroché à une charnière : la molette (avec ou sans Maj) le fait pivoter autour de l'axe de charnière, par crans de 15°
    if(ghost&&ghost.visible&&ghostHinge&&ghostHinge.owner&&ghostHinge.connector&&!ghostAxis&&!ghostBall){
      const wc=worldConnector(ghostHinge.owner,ghostHinge.connector);
      if(wc.hinge){
        const key=lineKeyOf(wc.position,wc.hinge);
        if(manualHinge.key!==key||manualHinge.revision!==placementRevision)manualHinge={key,angle:0,revision:placementRevision};
        manualHinge.angle=wrapAngle(manualHinge.angle+sign*PIVOT_WHEEL_STEP);
        event.preventDefault();event.stopImmediatePropagation();
        lastGhostState='';lastGhostUpdate=0;
        showVariantBadge('Charnière : '+Math.round(manualHinge.angle*180/Math.PI)+'° autour de l\u2019axe (molette : pivoter)');
        return;
      }
    }

    // 1) fantôme accroché à une barre / un axe
    if(ghost&&ghost.visible&&ghostAxis&&ghostAxis.target&&ghostAxis.target.object&&ghostAxis.candidate.parent){
      const wc=worldConnector(ghostAxis.target.object,ghostAxis.candidate.parent),key=lineKeyOf(wc.position,wc.axis);
      if(manualSlide.key!==key||manualSlide.revision!==placementRevision)manualSlide={key,offset:0,angle:0,revision:placementRevision};
      if(rotate||ghostAxis.candidate.parent.turntable)manualSlide.angle=wrapAngle(manualSlide.angle+sign*PIVOT_WHEEL_STEP);   // plateau : la molette ne fait que tourner
      else manualSlide.offset=Math.max(-WHEEL_MANUAL_RANGE,Math.min(WHEEL_MANUAL_RANGE,manualSlide.offset+sign*WHEEL_SLIDE_STEP));
      event.preventDefault();event.stopImmediatePropagation();
      lastGhostState='';lastGhostUpdate=0;
      showVariantBadge('Réglage manuel : '+manualSlide.offset.toFixed(1)+' tenon(s) le long · '+Math.round(manualSlide.angle*180/Math.PI)+'° autour (molette : coulisser · Maj + molette : tourner)');
      return;
    }

    // 2) pièce posée sous le curseur
    if(!placed.size)return;
    const lock=ballWheelLock;
    if(lock&&performance.now()-lock.time<900&&Math.hypot(event.clientX-lock.x,event.clientY-lock.y)<6&&lock.object.parent===scene){
      if(!ballWheel(event,sign,lock.object,lock.point).reason)return;
    }
    const hit=(clientRay(event.clientX,event.clientY),pickPartHit(slideRaycaster));
    if(!hit)return;
    const object=rootPart(hit.object);
    if(!object||object.parent!==scene||!placed.has(object.userData.placementId))return;
    const connectors=object.userData.partConnectors||[];
    const onBar=connectors.some(c=>c.type==='bar'||c.type==='clip'||isHingeConn(c));let onAxle=connectors.some(c=>c.rod||c.hole);
    // Pièce sur une rotule, ou rigidement liée à un morceau qui l'est. Une pièce qui a SA PROPRE barre / pince / axe (une aile) fait d'abord jouer celle-ci : la rotule du
    // groupe rigide (reconnue parfois sur l'une des deux ailes seulement) lui volait la molette ; elle ne passe qu'en dernier recours (voir groupBallLate).
    const ownBall=connectors.some(isBallConn),groupBall=!ownBall&&ballCapableSet().has(object),groupBallLate=groupBall&&(onBar||onAxle);
    const onBall=ownBall||(groupBall&&!groupBallLate);
    if(!onBar&&!onAxle&&!onBall){
      // Pièce sans axe ni trou : elle peut quand même être rigidement liée à un morceau Technic enfilé. Le test (mis en cache par état du modèle) évite de
      // refaire toute la recherche de liaisons à chaque cran de molette sur une brique ordinaire, ce qui ralentissait aussi le zoom de la caméra.
      if(!rotate&&!slideCapableSet().has(object))return;
      onAxle=slideCapableSet().has(object);
    }
    const brickHit=rayWorldBricks(slideRaycaster.ray,90),terrainHit=rayTerrain(slideRaycaster.ray,90);
    if((brickHit&&brickHit.t<hit.distance-.02)||(terrainHit&&terrainHit.t<hit.distance-.02))return;
    const blocked=text=>{hintHoldUntil=performance.now()+1200;buildHint(text,1200);};
    if(rotate&&!onBar&&!connectors.some(c=>c.rod||isBallConn(c))){
      let plan=null;
      try{plan=planLineHinge(object,hit.point);}catch(error){console.warn('[Charnière axe] :',error&&error.message||error);}
      if(plan){
        event.preventDefault();event.stopImmediatePropagation();
        const result=plan.rotate(sign*PIVOT_WHEEL_STEP);
        if(!result.moved){blocked('Rotation bloquée par : '+result.why);return;}
        plan.objects.forEach(o=>placedCollisionData.delete(o));
        placementRevision++;lastCandidate=null;lastGhostState='';
        settleSoon(60);
        return;
      }
    }
    if(onBall){
      const plan=ballWheel(event,sign,object,hit.point);
      if(!plan.reason)return;
      if(plan.show){blocked('Rotule : '+plan.reason);if(!onBar&&!onAxle)return;}
      else if(!onBar&&!onAxle)return;
    }
    if(onBar){
      const plan=planPivot(object,hit.point);
      if(!plan.reason){
        event.preventDefault();event.stopImmediatePropagation();
        const turning=rotate||plan.hinge;   // une charnière ne fait que pivoter : la molette seule suffit
        const moved=plan.reach(turning?'rotate':'slide',sign*(turning?PIVOT_WHEEL_STEP:WHEEL_SLIDE_STEP));
        if(Math.abs(moved)<1e-4){plan.apply(0);blocked((turning?'Rotation bloquée par : ':'Coulissement bloqué par : ')+((plan.why&&plan.why[0])||'une autre pièce'));return;}
        commitPivot(plan);settleSoon(60);
        return;
      }
      if(plan.show&&!onAxle&&!groupBallLate){   // avant : silence total, sans aucune indication de la raison
        blocked('Barre : '+plan.reason);
        if(plan.reason!==lastSlideReason){lastSlideReason=plan.reason;console.info('[Barre] '+object.userData.partName+' : '+plan.reason+'.');}
      }
    }
    if(onAxle){
      const plan=planSlide(object,hit.point);
      if(plan.reason&&plan.show){   // la molette ne fait rien ici : on dit pourquoi (et une seule fois dans la console)
        blocked('Coulissement impossible : '+plan.reason);
        if(plan.reason!==lastSlideReason){lastSlideReason=plan.reason;console.info('[Axe] '+plan.reason);}
      }
      if(!plan.reason){
        event.preventDefault();event.stopImmediatePropagation();
        if(plan.redirectedFrom)buildHint('Partie fixée au sol : c\u2019est la pièce libre qui coulisse',900);
        let moved=0;
        if(rotate)moved=plan.reachSpin(sign*PIVOT_WHEEL_STEP);
        else if(plan.noSlide){blocked('Coulissement impossible : '+plan.noSlide);return;}
        else moved=plan.reachSlide(sign*WHEEL_SLIDE_STEP);
        if(Math.abs(moved)<1e-4){
          plan.moveTo(0);
          const why=rotate&&plan.spinBlock?plan.spinBlock:'une autre pièce';
          blocked((rotate?'Rotation':'Coulissement')+' bloqué(e) par '+why);
          if(rotate)console.info('[Axe] rotation bloquée par : '+why+' ('+object.userData.partName+', '+plan.objects.length+' pièce(s) entraînée(s)).');
          return;
        }
        plan.objects.forEach(o=>placedCollisionData.delete(o));
        placementRevision++;lastCandidate=null;lastGhostState='';
        settleSoon(60);
        return;
      }
    }
    if(groupBallLate){   // ni barre ni axe n'a pris la molette : la rotule du groupe rigide, en dernier recours
      const plan=ballWheel(event,sign,object,hit.point);
      if(plan.reason&&plan.show)blocked('Rotule : '+plan.reason);
    }
  },{capture:true,passive:false});

  // ======================= Pipette (touche I) =======================
  // I arme la pipette : le prochain clic sur une pièce posée, une brique du monde ou le relief sélectionne la même pièce
  // (une tuile 1×1 pour le relief) avec sa couleur, puis on revient tout de suite à la pose normale. I ou Échap annule.
  let eyedropper=false,eyedropperBusy=false,swallowing=false,swallowTimer=0;
  const EYEDROPPER_HINT='Pipette : clique sur une pièce ou une tuile pour la copier (I ou Échap pour annuler)';
  function setEyedropper(on){
    on=!!on;
    if(eyedropper===on)return;
    eyedropper=on;
    try{renderer.domElement.style.cursor=on?'crosshair':'';}catch(_){}
    lastCandidate=null;lastGhostState='';lastGhostUpdate=0;
    if(on){
      if(pendingAssembly)cancelAssembly();
      if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
      buildHint(EYEDROPPER_HINT);
    }else buildHint('');
  }

  // Numéros LDraw des pièces de base : le catalogue est cherché par numéro, puis par nom (« Brick 2 x 4 », « Tuile 1 x 1 »…).
  const BASE_PART_NUMBERS={
    brick:{'1x1':'3005','1x2':'3004','2x2':'3003','2x3':'3002','2x4':'3001','1x3':'3622','1x4':'3010','1x6':'3009','1x8':'3008','1x10':'6111','1x12':'6112','2x6':'2456','2x8':'3007'},
    plate:{'1x1':'3024','1x2':'3023','2x2':'3022','2x3':'3021','2x4':'3020','1x3':'3623','1x4':'3710','1x6':'3666','1x8':'3460','2x6':'3795','2x8':'3034','4x4':'3031','6x6':'3958'},
    tile:{'1x1':'3070','1x2':'3069','2x2':'3068','1x4':'2431'}
  };
  const KIND_WORDS={brick:/\b(brick|brique)\b/,plate:/\b(plate|plaque)\b/,tile:/\b(tile|tuile|carreau)\b/};
  const SPECIAL_SHAPES=/(slope|pente|round|rond|corner|angle|arch|arche|inverted|curved|wedge|hinge|technic|modified|modifi)/;
  function findPartByShape(w,d,kind){
    const key=Math.min(w,d)+'x'+Math.max(w,d),number=(BASE_PART_NUMBERS[kind]||{})[key];
    if(number){
      const re=new RegExp('^'+number+'(?![0-9])','i');
      const byId=parts.find(p=>re.test(String(p.id).replace(/^.*[\\/]/,'')));
      if(byId)return byId;
    }
    let best=null,bestScore=0;
    for(const part of parts){
      const name=String(part.name||'').toLowerCase();
      if(!KIND_WORDS[kind]||!KIND_WORDS[kind].test(name)||SPECIAL_SHAPES.test(name))continue;
      const m=name.match(/(\d+)\s*[x×]\s*(\d+)/);
      if(!m)continue;
      const a=+m[1],b=+m[2];
      if(!((a===w&&b===d)||(a===d&&b===w)))continue;
      const score=1+(a===w&&b===d?1:0)+(/\(|with|avec/.test(name)?0:2);   // la pièce la plus simple d'abord
      if(score>bestScore){best=part;bestScore=score;}
    }
    return best;
  }
  function rgbOfColor(value){
    let n=value;
    if(typeof n==='string')n=parseInt(n.replace(/^#|^0x/i,''),16);
    n=Number(n)||0;
    return [(n>>16)&255,(n>>8)&255,n&255];
  }
  function paletteIndexFor(value){   // couleur exacte de la palette si elle existe, sinon la plus proche
    if(!COLORS||!COLORS.length)return -1;
    const t=rgbOfColor(value);let best=-1,bestDistance=Infinity;
    for(let i=0;i<COLORS.length;i++){
      const c=rgbOfColor(COLORS[i]),dist=(c[0]-t[0])**2+(c[1]-t[1])**2+(c[2]-t[2])**2;
      if(dist&&typeof Palette!=='undefined'&&(Palette.isTransparent(COLORS[i])||Palette.isMetallic(COLORS[i])))continue;   // pipette : une couleur hors palette ne devient jamais « transparente » ni « métallique »
      if(dist<bestDistance){bestDistance=dist;best=i;if(!dist)break;}
    }
    return best;
  }

  // Ce qui est visé sous le curseur : pièce posée, brique du monde ou relief (le plus proche des trois).
  function eyedropperTarget(event){
    const el=renderer.domElement;
    let ndc=mouse;
    if(event&&document.pointerLockElement!==el&&typeof event.clientX==='number'){
      const rect=el.getBoundingClientRect();
      ndc=new THREE.Vector2(((event.clientX-rect.left)/rect.width)*2-1,-((event.clientY-rect.top)/rect.height)*2+1);
    }
    rc.setFromCamera(ndc,cam);
    const partHit=pickPartHit(rc),brickHit=rayWorldBricks(rc.ray,90),terrainHit=rayTerrain(rc.ray,90);
    const dp=partHit?partHit.distance:Infinity,db=brickHit?brickHit.t:Infinity,dt=terrainHit?terrainHit.t:Infinity;
    if(partHit&&dp<=db&&dp<=dt){
      const object=rootPart(partHit.object);
      if(object&&object.userData.partId)return {part:parts.find(p=>p.id===object.userData.partId)||{id:object.userData.partId,name:object.userData.partName},color:object.userData.partColor};
    }else if(brickHit&&db<=dt){
      const b=brickHit.brick,kind=b.h>P*1.5?'brick':'plate';
      return {part:findPartByShape(b.w,b.d,kind)||findPartByShape(b.w,b.d,kind==='brick'?'plate':'brick'),color:b.color};
    }else if(terrainHit){
      const ix=Math.floor(terrainHit.point.x+HALF),iz=Math.floor(terrainHit.point.z+HALF),level=cellL(ix,iz);
      return {part:findPartByShape(1,1,'tile')||findPartByShape(1,1,'plate'),color:typeof terrainHex==='function'?terrainHex(ix,iz,level):undefined};
    }
    return null;
  }

  async function pickWithEyedropper(event){
    const target=eyedropperTarget(event);
    if(!target)return;                       // visée dans le vide : la pipette reste armée
    setEyedropper(false);                    // retour immédiat à la pose normale
    let message='';
    try{
      if(target.part){
        if(target.part.id!==selectedId)await select(target.part.id);
        message=target.part.name||target.part.id;
      }else message='aucune pièce du catalogue ne correspond';
    }catch(error){
      console.warn('[Pipette] sélection impossible :',error);
      message='pièce indisponible';
    }
    if(target.color!==undefined&&target.color!==null){
      const index=paletteIndexFor(target.color);
      if(index>=0)color=index;
    }
    if(typeof ui==='function')ui();
    lastCandidate=null;lastGhostState='';lastGhostUpdate=0;
    const colorLabel=typeof NAMES!=='undefined'&&NAMES[color]?' · '+NAMES[color]:'';
    hintHoldUntil=performance.now()+2200;
    buildHint('Pipette : '+message+colorLabel,2200);
  }

  window.addEventListener('keydown',event=>{
    if(event.repeat||event.ctrlKey||event.metaKey||event.altKey)return;
    const t=event.target;
    if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.tagName==='SELECT'||t.isContentEditable))return;
    const key=String(event.key||'').toLowerCase();
    if(key==='backspace'&&build&&manualOn){resetOrient();showVariantBadge('Orientation réinitialisée');event.preventDefault();return;}
    if(key==='r'&&build&&!eyedropper&&manualOn){manualQ.premultiply(new THREE.Quaternion().setFromAxisAngle(UPV,Math.PI/2)).normalize();lastGhostState='';lastGhostUpdate=0;event.preventDefault();return;}   // R : quart de tour autour de la verticale
    if(key==='k'&&!eyedropper){crToggleAimed(event.shiftKey,event.altKey);event.preventDefault();return;}   // K : rendre vivante / figer la construction visée (Maj : inverser l'avant · Alt : essayer une autre orientation du haut)
    if(key==='v'&&build&&!eyedropper){variantStep+=event.shiftKey?-1:1;variantFlashUntil=performance.now()+2500;lastGhostState='';lastGhostUpdate=0;event.preventDefault();}
    if(key==='h'&&build&&!eyedropper){
      holeStep+=event.shiftKey?-1:1;holeFlashUntil=performance.now()+2500;lastGhostState='';lastGhostUpdate=0;event.preventDefault();
    }
    if(key==='a'&&build&&!eyedropper){   // A : mains vides / reprendre la pièce d'avant (mains vides, un clic saisit le morceau visé)
      toggleEmptyHand();event.preventDefault();event.stopImmediatePropagation();return;
    }
    if(key==='r'&&build&&!eyedropper){   // R : tourner la pièce / retourner l'accroche
      if((lastCandidate&&lastCandidate.candidate&&lastCandidate.candidate.slide)||(lastReport&&lastReport.slideMode&&Date.now()-lastReport.time<1500)||(pendingAssembly&&assemblySmartOn)){
        gripFlipStep^=1;
        buildHint('Axe / barre : '+(gripFlipStep?'à l\u2019envers':'à l\u2019endroit')+' · R pour inverser',1500);
      }else rollStep=(rollStep+1)&3;
      lastGhostState='';lastGhostUpdate=0;event.preventDefault();
    }
    if(key==='escape'&&grab&&!eyedropper){cancelGrab();event.preventDefault();event.stopImmediatePropagation();return;}
    if(key==='i'){
      if(!build&&!eyedropper)return;         // uniquement en mode construction
      setEyedropper(!eyedropper);event.preventDefault();
    }else if(key==='f'){
      if(!build||eyedropper)return;          // uniquement en mode construction
      toggleAnchorLock();event.preventDefault();event.stopImmediatePropagation();
    }else if(key==='escape'&&eyedropper)setEyedropper(false);
    else if(key==='escape'&&anchorLock)setAnchorLock(null);
  },true);

  // Capture : le clic de la pipette ne doit jamais poser (ni retirer, ni frapper) quoi que ce soit ; le reste du geste
  // (mousedown / pointerup / click qui suivent) est avalé aussi, sinon il tomberait sur la pose normale déjà rétablie.
  window.addEventListener('pointerdown',event=>{
    if(!eyedropper||event.button!==0||event.target!==renderer.domElement)return;
    event.preventDefault();event.stopImmediatePropagation();
    swallowing=true;clearTimeout(swallowTimer);
    swallowTimer=setTimeout(()=>{swallowing=false;},1500);   // garde-fou : un geste interrompu ne bloque jamais les clics suivants
    if(eyedropperBusy)return;
    eyedropperBusy=true;
    pickWithEyedropper(event).catch(error=>console.warn('[Pipette]',error)).finally(()=>{eyedropperBusy=false;});
  },true);
  ['mousedown','pointerup','pointercancel','mouseup','click','dblclick'].forEach(type=>window.addEventListener(type,event=>{
    if(!swallowing||event.button>0)return;
    event.preventDefault();event.stopImmediatePropagation();
    if(type==='click'||type==='pointercancel'){swallowing=false;clearTimeout(swallowTimer);}
    else if(type==='pointerup'){clearTimeout(swallowTimer);swallowTimer=setTimeout(()=>{swallowing=false;},120);}
  },true));

  window.addEventListener('pointerdown',event=>{shiftHeld=!!event.shiftKey;},true);   // saisie au clic : Maj = une seule pièce

  // ======================= Créatures vivantes (touche K) =======================
  // K sur une construction articulée (rotules / charnières) la rend VIVANTE : elle erre dans le monde comme un PNJ, mais faite de ses vraies briques.
  //
  // 1. ANALYSE (crAnalyze) — on repère les articulations (rotules, charnières barre/pince) et on coupe l'assemblage dessus : chaque morceau
  //    rigide restant est un « cluster » (corps, tête, bras, jambes…). Les clusters minuscules (1 pièce : une griffe, un œil) sont fondus dans
  //    leur voisin. Le cluster le plus connecté est le CORPS ; on en tire un arbre (corps → bras → avant-bras…).
  // 2. RÔLES (crAssign) — la position de chaque articulation par rapport au corps donne son rôle : tête (au-dessus, au centre), jambes
  //    (articulation basse, pendantes), bras (articulation haute, pendants ou sur le côté), queue (derrière, horizontale), oreilles / cornes
  //    (au-dessus, hors centre). Le sens « avant » vient de l'axe des membres + de la position des pieds ; à défaut, de la caméra. Maj+K l'inverse.
  // 3. VIE (crTick) — IA d'errance (repos / marche / demi-tour devant un mur ou un vide), marche procédurale : jambes et bras en opposition de
  //    phase (diagonales à 4 pattes), genoux / coudes qui fléchissent, pieds à plat, tronc qui se penche et se tord, tête qui suit le joueur.
  //    Le pas est calé sur la vitesse réelle (pieds qui ne glissent pas) et le corps s'abaisse pour que le pied le plus bas touche toujours le sol.
  // Les pièces restent de vraies pièces posées (placed) mais passent « dynamiques » (comme un véhicule) et sont rattachées à une hiérarchie de pivots.
  // K à nouveau (ou une pièce retirée) : la créature se fige et redevient une construction ordinaire, à l'endroit où elle s'est arrêtée.
  const creatures=new Set();
  const CRE={stepUp:.45,maxDrop:1.6,gravity:26,minLimbParts:2,legSwing:.55,armSwing:.7,maxSpeed:3.6,minSpeed:1,leash:30,tiltMin:.05};
  const crAngle=(x,z)=>Math.atan2(x,z);
  const crDiff=(a,b)=>{let d=(a-b)%(2*Math.PI);if(d>Math.PI)d-=2*Math.PI;if(d<-Math.PI)d+=2*Math.PI;return d;};
  const crApproach=(v,target,step)=>v<target?Math.min(target,v+step):Math.max(target,v-step);
  const _crQ=new THREE.Quaternion(),_crQ2=new THREE.Quaternion(),_crV=new THREE.Vector3();
  const crRot=(q,axis,angle)=>{if(angle)q.multiply(_crQ.setFromAxisAngle(axis,angle));};
  const crLen=c=>Math.max(c.d.length(),1e-3);

  // Points (monde) d'une pièce, et masse / centre de masse indépendants de l'orientation : on additionne le volume des boîtes LOCALES
  // (massOf utilise des boîtes alignées sur le monde, gonflées quand la pièce est penchée).
  function crWorldPoints(o){o.updateWorldMatrix(true,false);const m=o.matrixWorld;return samplePoints(o).map(p=>p.clone().applyMatrix4(m));}
  function crMass(parts){
    let mass=0;const com=new THREE.Vector3(),t=new THREE.Vector3();
    parts.forEach(o=>{
      o.updateWorldMatrix(true,false);
      (o.userData.partBoxes||[]).forEach(b=>{
        const v=Math.max(1e-6,(b.max[0]-b.min[0])*(b.max[1]-b.min[1])*(b.max[2]-b.min[2]));
        t.set((b.min[0]+b.max[0])/2,(b.min[1]+b.max[1])/2,(b.min[2]+b.max[2])/2).applyMatrix4(o.matrixWorld);
        com.addScaledVector(t,v);mass+=v;
      });
    });
    if(mass<=0){const m=massOf(parts);return {mass:m.mass,com:m.com.clone()};}
    return {mass,com:com.multiplyScalar(1/mass)};
  }
  // Les points les plus extrêmes (26 directions) d'une liste : suffisent pour les contacts au sol.
  function crExtremes(points){
    const out=new Set();
    for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(let c=-1;c<=1;c++){
      if(!a&&!b&&!c)continue;
      let best=null,bs=-Infinity;
      for(const p of points){const d=p.x*a+p.y*b+p.z*c;if(d>bs){bs=d;best=p;}}
      if(best)out.add(best);
    }
    return [...out];
  }

  // ---------- 0. Quel côté est le HAUT de la construction ? ----------
  // La construction peut être posée penchée, couchée ou à l'envers. Les axes des pièces du corps donnent les directions plausibles ; pour chacune on
  // simule le classement des membres (tête / jambes / bras) et on retient celle où la créature « tient debout » : jambes en bas et par paires,
  // une tête tout en haut, point le plus bas au bout d'une jambe, centre de masse au-dessus des pieds. À égalité, la moins penchée l'emporte.
  // Les tenons (studs) d'une construction pointent presque toujours vers le haut : leur direction moyenne départage le haut et le bas.
  function crStudVote(A){
    const V=new THREE.Vector3(),a=new THREE.Vector3();let n=0;
    A.clusters.forEach(c=>{
      const w=c===A.root?1:.4;
      c.parts.forEach(o=>{
        o.updateWorldMatrix(true,false);
        (o.userData.partConnectors||[]).forEach(k=>{
          if(k.type!=='stud'||k.role!=='output'||k.rod||!k.axis)return;
          a.set(k.axis[0],k.axis[1],k.axis[2]).transformDirection(o.matrixWorld);V.addScaledVector(a,w);n+=w;
        });
      });
    });
    return {V,n};
  }
  function crScoreUp(A,u,limbOf){
    const root=A.root;
    let rmin=Infinity,rmax=-Infinity;
    root.pts.forEach(p=>{const d=p.dot(u);if(d<rmin)rmin=d;if(d>rmax)rmax=d;});
    const rh=Math.max(rmax-rmin,.5),role=new Map(),d=new THREE.Vector3();
    root.children.forEach(c=>{
      d.copy(c.com).sub(c.joint);
      const L=Math.max(d.length(),1e-3),du=d.dot(u),relY=(c.joint.dot(u)-rmin)/rh,upward=L>.25&&du>.5*L;
      role.set(c,upward?(relY>=.5?'head':'ear'):(relY<.35&&du<-.3*L?'leg':'arm'));
    });
    const roles=[...role.values()],nLeg=roles.filter(r=>r==='leg').length,nHead=roles.filter(r=>r==='head').length;
    let score=(nLeg===2||nLeg===4)?3:(nLeg?1.5:0);
    score+=nHead===1?2:(nHead>1?1.2:0);
    let low=Infinity,lowC=null,high=-Infinity,highC=null;
    A.clusters.forEach(c=>c.pts.forEach(p=>{const s=p.dot(u);if(s<low){low=s;lowC=c;}if(s>high){high=s;highC=c;}}));
    const lowR=role.get(limbOf.get(lowC))||'body',highR=role.get(limbOf.get(highC))||'body';
    score+=lowR==='leg'?2:(lowR==='body'?(nLeg?0:.5):-2);
    score+=highR==='head'?1.5:(highR==='leg'?-2:(highR==='ear'?.3:0));
    if(nLeg){   // le centre de masse doit être au-dessus du polygone des pieds
      const tip=new THREE.Vector3(),com=new THREE.Vector3();let n=0,mass=0;
      A.clusters.forEach(c=>{com.addScaledVector(c.com,c.mass);mass+=c.mass;});com.multiplyScalar(1/Math.max(mass,1e-6));
      root.children.forEach(limb=>{
        if(role.get(limb)!=='leg')return;
        let lo=Infinity,lp=null;
        A.clusters.forEach(c=>{if(limbOf.get(c)!==limb)return;c.pts.forEach(p=>{const s=p.dot(u);if(s<lo){lo=s;lp=p;}});});
        if(lp){tip.add(lp);n++;}
      });
      if(n){
        tip.multiplyScalar(1/n);const off=com.clone().sub(tip);off.addScaledVector(u,-off.dot(u));
        score+=1-Math.min(1,off.length()/Math.max(.5,.25*A.bounds.getSize(new THREE.Vector3()).length()));
      }
    }
    // Les pièces du corps ont été assemblées « debout » : plus leurs axes s'alignent sur u, plus u est probablement le vrai haut.
    let aligned=0,total=0;
    root.parts.forEach(o=>{const e=o.matrixWorld.elements;total++;for(let k=0;k<3;k++)if(Math.abs(e[k*4]*u.x+e[k*4+1]*u.y+e[k*4+2]*u.z)>.98*Math.hypot(e[k*4],e[k*4+1],e[k*4+2])){aligned++;break;}});
    score+=1.2*aligned/Math.max(1,total);
    const sv=A.studVote;
    if(sv&&sv.n>6)score+=2.5*Math.max(-1,Math.min(1,sv.V.dot(u)/sv.n));
    return score+.15*Math.max(0,u.y);
  }
  function crFindUp(A){
    const limbOf=new Map();
    A.order.forEach(c=>{let l=c;while(l.parent&&l.parent!==A.root)l=l.parent;limbOf.set(c,l);});
    const cands=[];
    const add=v=>{v=v.clone().normalize();for(const c of cands)if(c.dot(v)>.985)return;cands.push(v);};
    add(UP);
    A.root.parts.forEach(o=>{
      o.updateWorldMatrix(true,false);const e=o.matrixWorld.elements;
      for(let k=0;k<3;k++){const ax=new THREE.Vector3(e[k*4],e[k*4+1],e[k*4+2]);if(ax.lengthSq()<1e-9)continue;add(ax);add(ax.clone().negate());}
    });
    A.studVote=crStudVote(A);
    const ranked=cands.map(u=>({u,score:crScoreUp(A,u,limbOf)})).sort((x,y)=>y.score-x.score);
    A.upScores=ranked.map(r=>r.u.toArray().map(v=>+v.toFixed(2)).join(',')+' → '+r.score.toFixed(2));
    A.upStuds=A.studVote.n>6?+(A.studVote.V.length()/A.studVote.n).toFixed(2):null;
    A.upCount=ranked.length;
    return ranked[(A.upIndex||0)%ranked.length].u.clone();
  }
  // Remet tout le repère de l'analyse « debout » : rotation de u vers +Y autour du centre de masse du corps.
  function crNormalize(A,u){
    const q=new THREE.Quaternion().setFromUnitVectors(u,UP),C0=A.root.com.clone();
    A.tilt=Math.acos(Math.max(-1,Math.min(1,u.y)));A.Qn=q;
    if(A.tilt<CRE.tiltMin){A.tilt=0;A.Qn=new THREE.Quaternion();A.Nm=new THREE.Matrix4();return;}
    A.Nm=new THREE.Matrix4().makeTranslation(C0.x,C0.y,C0.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeTranslation(-C0.x,-C0.y,-C0.z));
    A.clusters.forEach(c=>{
      c.com.applyMatrix4(A.Nm);if(c.joint)c.joint.applyMatrix4(A.Nm);
      c.pts.forEach(p=>p.applyMatrix4(A.Nm));c.bounds=new THREE.Box3().setFromPoints(c.pts);
    });
  }

  // ---------- 1. Analyse : clusters rigides, arbre d'articulations, rôles provisoires ----------
  function crAnalyze(component,upIndex){
    const objects=component.filter(o=>o&&o.parent===scene&&!dynamicObjects.has(o)&&!activeDynamic.has(o)&&placed.get(o.userData.placementId)===o);
    if(objects.length<2)return {reason:'construction trop petite'};
    scene.updateMatrixWorld(true);
    let A0=null;
    const joints=[];
    ballEdgesOf(objects).forEach(e=>joints.push({a:e.ballObject,b:e.socketObject,center:e.center.clone()}));
    pivotEdgesOf(objects).forEach(e=>joints.push({a:e.barObject,b:e.clipObject,center:e.point.clone()}));
    // rigidUnion refuse de souder les deux côtés d'une articulation : chaque classe restante est un morceau rigide.
    const {find}=rigidUnion(objects,joints.map(j=>({ballObject:j.a,socketObject:j.b})));
    const byRoot=new Map();
    objects.forEach(o=>{const r=find(o);let list=byRoot.get(r);if(!list){list=[];byRoot.set(r,list);}list.push(o);});
    let clusters=[...byRoot.values()].map(parts=>({parts,children:[],parent:null,depth:0}));
    const clusterOf=new Map();
    clusters.forEach(c=>c.parts.forEach(o=>clusterOf.set(o,c)));
    let links=joints.map(j=>({a:clusterOf.get(j.a),b:clusterOf.get(j.b),center:j.center})).filter(l=>l.a&&l.b&&l.a!==l.b);
    const measure=c=>{const m=crMass(c.parts);c.mass=m.mass;c.com=m.com;c.pts=[];c.parts.forEach(o=>crWorldPoints(o).forEach(p=>c.pts.push(p)));c.bounds=new THREE.Box3().setFromPoints(c.pts);};
    const merge=(into,from)=>{
      into.parts.push(...from.parts);from.parts.forEach(o=>clusterOf.set(o,into));
      clusters=clusters.filter(c=>c!==from);
      links.forEach(l=>{if(l.a===from)l.a=into;if(l.b===from)l.b=into;});
      links=links.filter(l=>l.a!==l.b);
    };
    clusters.forEach(measure);
    // Fonte des clusters minuscules (1 pièce : griffe, œil, antenne) dans leur plus gros voisin.
    for(;;){
      if(clusters.length<2)break;
      const tiny=clusters.filter(c=>c.parts.length<CRE.minLimbParts&&links.some(l=>l.a===c||l.b===c)).sort((x,y)=>x.parts.length-y.parts.length||x.mass-y.mass)[0];
      if(!tiny)break;
      let best=null,bestSize=-1;
      links.forEach(l=>{const o=l.a===tiny?l.b:(l.b===tiny?l.a:null);if(o&&o.parts.length>bestSize){best=o;bestSize=o.parts.length;}});
      merge(best,tiny);
    }
    clusters.forEach(measure);
    const neighbours=c=>{const s=new Set();links.forEach(l=>{if(l.a===c)s.add(l.b);else if(l.b===c)s.add(l.a);});return s;};
    const root=clusters.slice().sort((x,y)=>neighbours(y).size-neighbours(x).size||y.mass-x.mass)[0];
    // Arbre (largeur d'abord) : les clusters injoignables par une articulation sont soudés au corps.
    const seen=new Set([root]),queue=[root];
    while(queue.length){
      const c=queue.shift();
      neighbours(c).forEach(o=>{if(seen.has(o))return;seen.add(o);o.parent=c;o.depth=c.depth+1;c.children.push(o);queue.push(o);});
    }
    clusters.filter(c=>!seen.has(c)).forEach(c=>merge(root,c));
    clusters.forEach(measure);
    const order=[root];
    for(let i=0;i<order.length;i++)order.push(...order[i].children);
    order.forEach(c=>{
      if(!c.parent)return;
      const pts=links.filter(l=>(l.a===c&&l.b===c.parent)||(l.b===c&&l.a===c.parent)).map(l=>l.center);
      c.joint=pts.length?pts.reduce((s,p)=>s.add(p),new THREE.Vector3()).multiplyScalar(1/pts.length):c.com.clone();
    });

    A0={clusters,root,order,upIndex:upIndex||0};
    A0.Nm=new THREE.Matrix4();A0.Qn=new THREE.Quaternion();A0.tilt=0;
    if(clusters.length>=2){A0.bounds=new THREE.Box3().setFromPoints(root.pts);const u=crFindUp(A0);crNormalize(A0,u);}
    const all=new THREE.Box3();clusters.forEach(c=>all.union(c.bounds));
    const size=all.getSize(new THREE.Vector3());
    const A=Object.assign(A0,{objects,links,bounds:all,size,rigid:clusters.length<2,up:UP.clone()});
    if(A.rigid){root.role='body';root.baseRole='body';A.fwdAxis=new THREE.Vector3(0,0,1);A.footVote=new THREE.Vector3();A.legsBase=[];return A;}

    // Rôles provisoires des membres directs du corps (sans connaître encore l'avant).
    const c0=root.com.clone(),rb=root.bounds,rh=Math.max(rb.max.y-rb.min.y,.5);
    root.role='body';root.baseRole='body';root.rel=new THREE.Vector3();
    order.forEach(c=>{
      if(c===root)return;
      c.d=c.com.clone().sub(c.joint);
      c.rel=c.joint.clone().sub(c0);
      c.relY=(c.joint.y-rb.min.y)/rh;
      c.seed=Math.random()*Math.PI*2;
    });
    const heads=[];
    root.children.forEach(c=>{
      const L=crLen(c),upward=L>.25&&c.d.y>.5*L;
      if(upward&&c.relY>=.5)heads.push(c);
      else if(upward)c.baseRole='ear';
      else if(c.relY<.35&&c.d.y<-.3*L)c.baseRole='leg';
      else c.baseRole='arm';
    });
    heads.sort((x,y)=>Math.hypot(x.rel.x,x.rel.z)-Math.hypot(y.rel.x,y.rel.z));
    heads.forEach((c,i)=>{c.baseRole=i?'ear':'head';});
    const legs=root.children.filter(c=>c.baseRole==='leg');
    const spread=root.children.filter(c=>(c.baseRole==='leg'||c.baseRole==='arm')&&Math.hypot(c.rel.x,c.rel.z)>.05);
    const quad=legs.length>=3,src=quad?legs:spread;
    let sxx=0,szz=0,sxz=0;
    src.forEach(c=>{sxx+=c.rel.x*c.rel.x;szz+=c.rel.z*c.rel.z;sxz+=c.rel.x*c.rel.z;});
    const axis=new THREE.Vector3(1,0,0);
    if(src.length&&sxx+szz>1e-6){const a=.5*Math.atan2(2*sxz,sxx-szz);axis.set(Math.cos(a),0,Math.sin(a));}
    if(legs.length===2){   // bipède : l'axe gauche-droite est celui qui relie les deux hanches
      const h=legs[1].joint.clone().sub(legs[0].joint);h.y=0;
      if(h.length()>.3)axis.copy(h.normalize());
    }
    // À 4 pattes l'axe principal des hanches est le corps ; sinon c'est l'axe gauche-droite (épaules, hanches).
    A.fwdAxis=quad?axis.clone():new THREE.Vector3(-axis.z,0,axis.x);
    A.footVote=new THREE.Vector3();
    legs.forEach(c=>A.footVote.add(_crV.set(c.d.x,0,c.d.z)));
    A.legsBase=legs;
    return A;
  }

  // ---------- 2. Rôles définitifs, axes de balancement, phases de marche, vitesse ----------
  function crAssign(A,fwdIn){
    const fwd=fwdIn.clone().setY(0).normalize(),right=new THREE.Vector3().crossVectors(fwd,A.up).normalize();
    A.fwd=fwd;A.right=right;
    const {root,order}=A;
    const horizR=Math.max(.5*Math.max(A.size.x,A.size.z),.5);
    root.role='body';
    root.children.forEach(c=>{
      c.limb=c;c.chain=0;c.role=c.baseRole;
      if(c.baseRole==='arm'){
        const L=crLen(c);
        if(Math.abs(c.rel.dot(right))<.3*horizR&&c.d.dot(fwd)<-.5*L&&Math.abs(c.d.y)<.6*L)c.role='tail';
      }
    });
    // Sans tête « verticale » (animal : la tête dépasse vers l'avant), le membre central le plus avancé en fait office.
    if(!root.children.some(c=>c.role==='head')){
      const cand=root.children.filter(c=>c.role==='arm'&&c.relY>=.4&&Math.abs(c.rel.dot(right))<.3*horizR&&c.d.dot(fwd)>.5*crLen(c))
        .sort((x,y)=>y.d.dot(fwd)-x.d.dot(fwd))[0];
      if(cand)cand.role='head';
    }
    order.forEach(c=>{
      if(c===root||c.parent===root)return;
      c.limb=c.parent.limb;c.chain=c.depth-1;
      const lr=c.limb.role;
      c.role=lr==='leg'?(c.chain===1?'shin':'foot'):lr==='arm'?(c.chain===1?'forearm':'hand'):lr==='tail'?'tailtip':lr==='head'?'headpart':'eartip';
    });
    // Axe de balancement (le membre tourne vers l'avant pour un angle positif), côté, phase.
    order.forEach(c=>{
      if(c===root)return;
      const L=crLen(c),limb=c.limb;
      c.side=Math.abs(limb.rel.dot(right))<.08?0:Math.sign(limb.rel.dot(right));
      c.long=Math.abs(limb.rel.dot(fwd))<.08?0:Math.sign(limb.rel.dot(fwd));
      const ax=new THREE.Vector3().crossVectors(c.d,fwd);
      if(limb.role==='leg'||ax.length()<.35*L)ax.copy(right);
      c.axis=ax.normalize();
    });
    const legs=order.filter(c=>c.role==='leg');
    const quad=legs.length>=3;
    order.forEach(c=>{
      if(c===root)return;
      const limb=c.limb;
      if(limb.role==='leg')c.phase=quad?(((limb.side>0)!==(limb.long>0))?Math.PI:0):(limb.side<0?Math.PI:0);
      else if(limb.role==='arm')c.phase=limb.side>0?Math.PI:0;      // le bras part à l'opposé de la jambe du même côté
      else c.phase=0;
    });
    A.legs=legs;A.hasLegs=legs.length>0;
    // Longueur de jambe (articulation → point le plus bas de la chaîne) : règle la cadence pour des pieds qui ne glissent pas.
    let total=0;
    legs.forEach(leg=>{const box=new THREE.Box3();const walk=c=>{box.union(c.bounds);c.children.forEach(walk);};walk(leg);total+=Math.max(.4,leg.joint.y-box.min.y);});
    A.legLen=legs.length?total/legs.length:Math.max(.5,A.size.y*.25);
    if(A.hasLegs){
      const f0=Math.min(2.3,Math.max(.9,1.45/Math.sqrt(A.legLen/1.5)));
      A.vWalk=Math.min(CRE.maxSpeed,Math.max(CRE.minSpeed,4*A.legLen*Math.sin(CRE.legSwing)*f0));
      A.freq=A.vWalk/(4*A.legLen*Math.sin(CRE.legSwing));
    }else{A.vWalk=1.5;A.freq=1.3;}
    A.hopH=Math.max(.12,A.size.y*.07);
    A.radius=Math.min(3,Math.max(.5,.5*Math.max(A.size.x,A.size.z)*.8));
    return A;
  }

  // ---------- Éveil : hiérarchie de pivots, pieds de contact, état initial ----------
  function crAwaken(component,upIndex){
    if(component.some(o=>o.userData&&o.userData.creature))return {reason:'déjà vivante'};
    const A=crAnalyze(component,upIndex);
    if(A.reason)return A;
    const cam_=(typeof cam!=='undefined'&&cam)?cam.position:null;
    let sign=1;
    const fv=A.footVote.x*A.fwdAxis.x+A.footVote.z*A.fwdAxis.z;
    if(Math.abs(fv)>.35)sign=fv>0?1:-1;                    // les pieds dépassent vers l'avant
    else if(cam_)sign=((cam_.x-A.root.com.x)*A.fwdAxis.x+(cam_.z-A.root.com.z)*A.fwdAxis.z)>=0?1:-1;   // sinon : face au joueur
    crAssign(A,A.fwdAxis.clone().multiplyScalar(sign));

    const P0=new THREE.Vector3((A.bounds.min.x+A.bounds.max.x)/2,A.bounds.min.y,(A.bounds.min.z+A.bounds.max.z)/2);
    const R=new THREE.Group();R.name='LEGO-Living-Creature';R.position.copy(P0);scene.add(R);R.updateMatrixWorld(true);
    A.R=R;A.P0=P0;A.R0inv=R.matrixWorld.clone().invert();A.Mup=R.matrixWorld.clone();
    A.parts=A.objects.slice();
    A.parts.forEach(o=>{o.updateWorldMatrix(true,false);o.userData.crOrig=o.matrixWorld.clone();});   // pose d'origine (Alt+K : essayer une autre orientation)
    // Pose de repos DEBOUT : la pose posée par le joueur, remise d'aplomb par la rotation de normalisation (identité si elle était déjà droite).
    A.parts.forEach(o=>{o.updateWorldMatrix(true,false);o.userData.crRest=A.Nm.clone().multiply(o.matrixWorld);});
    A.COMl=A.root.com.clone().sub(P0);   // centre de masse dans le repère de la créature : pivot du redressement
    // Pivots : à l'articulation (au centre de masse pour le corps). Au repos toutes les rotations sont l'identité : local = différence de positions monde.
    A.order.forEach(c=>{
      c.pivot=new THREE.Group();
      c.pivotWorld=(c===A.root?c.com:c.joint).clone();
      const parentNode=c.parent?c.parent.pivot:R,parentWorld=c.parent?c.parent.pivotWorld:P0;
      parentNode.add(c.pivot);
      c.pivot.position.copy(c.pivotWorld).sub(parentWorld);
      c.restLocal=c.pivot.position.clone();
    });
    R.updateMatrixWorld(true);
    A.order.forEach(c=>{
      c.pivot.updateWorldMatrix(true,false);
      const inv=c.pivot.matrixWorld.clone().invert();
      c.parts.forEach(o=>{
        o.matrix.copy(inv).multiply(o.userData.crRest);o.matrix.decompose(o.position,o.quaternion,o.scale);
        if(o.parent)o.parent.remove(o);c.pivot.add(o);o.updateMatrixWorld(true);
      });
    });
    // Points extrêmes de chaque morceau (pour poser le corps sur le sol pendant le redressement).
    A.ext=[];
    A.order.forEach(c=>crExtremes(c.pts).forEach(p=>{const m=new THREE.Object3D();m.position.copy(p).sub(c.pivotWorld);c.pivot.add(m);A.ext.push(m);}));
    // Points de contact : le dessous des morceaux qui touchent le sol au repos (pieds).
    A.feet=[];
    const gmin=A.bounds.min.y;
    A.order.forEach(c=>{
      if(!A.hasLegs||c===A.root)return;   // sans jambes : pas de contrainte de pied (il sautille)
      if(c.role==='head'||c.role==='headpart'||c.role==='ear'||c.role==='eartip')return;
      if(c.bounds.min.y>gmin+.3)return;
      const b=c.bounds,cx=(b.min.x+b.max.x)/2,cz=(b.min.z+b.max.z)/2,k=.95;   // 4 points du dessous, à peine rentrés
      [[b.min.x,b.min.z],[b.max.x,b.min.z],[b.min.x,b.max.z],[b.max.x,b.max.z]].forEach(([x,z])=>{
        const m=new THREE.Object3D();
        m.position.set(cx+(x-cx)*k,b.min.y,cz+(z-cz)*k).sub(c.pivotWorld);
        c.pivot.add(m);m.userData.restY=b.min.y-P0.y;
        A.feet.push(m);
      });
    });
    A.samples=[[0,0],[.3*A.size.x,0],[-.3*A.size.x,0],[0,.3*A.size.z],[0,-.3*A.size.z]];
    // Enregistrement : pièces dynamiques (hors du monde statique, non saisissables, comptées par la synchro réseau).
    A.parts.forEach(o=>{
      placedCollisionData.delete(o);dynamicObjects.add(o);activeDynamic.add(o);o.userData.creature=A;
    });
    placementRevision++;lastCandidate=null;lastGhostState='';
    // État de vie.
    const world=currentWorld();
    A.x=P0.x;A.z=P0.z;A.heading=crAngle(A.fwd.x,A.fwd.z);A.target=A.heading;
    A.psi=0;A.t=0;A.phase=0;A.speed=0;A.vy=0;A.turnRate=0;A.blocked=0;A.home={x:P0.x,z:P0.z};
    A.intro={t:0,dur:A.tilt>CRE.tiltMin?Math.min(2.8,1.2+.55*A.tilt):0,from:A.Qn.clone().invert()};   // se redresse en ~1-3 s
    A.wake=0;A.ga=undefined;A.fe=undefined;
    A.state='idle';A.timer=.8+Math.random()*1.5;A.look=0;A.lookTarget=0;A.lookTimer=1;
    const g0=crGround(A,world,P0.y+CRE.stepUp);
    A.off=0;A.y=g0;   // le pied le plus bas est posé sur le sol (c.y) : le repère redressé ne garde pas la hauteur de la pose penchée
    creatures.add(A);crStart();
    crPose(A,0);   // pose initiale tout de suite (sinon une image de la pose redressée avant le premier tick)
    const n=r=>A.clusters.filter(c=>c.role===r).length;
    const bits=['corps'];
    if(n('head'))bits.push('tête');if(n('arm'))bits.push(n('arm')+' bras');if(n('leg'))bits.push(n('leg')+' jambe'+(n('leg')>1?'s':''));
    if(n('tail'))bits.push('queue');if(n('ear'))bits.push(n('ear')+' appendice'+(n('ear')>1?'s':''));
    if(A.upScores)console.info('[Créature] direction du haut (axe → score) :',A.upScores.join(' | '),'· inclinaison détectée',(A.tilt*57.3).toFixed(0)+'°','· choix n°'+((A.upIndex||0)%A.upCount+1)+'/'+A.upCount+' · tenons vers le haut : '+A.upStuds);
    A.label=A.rigid?'Vivant (bloc rigide, aucune articulation) : il avance en sautillant':'Vivant ! '+bits.join(' · ')+' ('+A.clusters.length+' morceaux, '+A.parts.length+' pièces)';
    console.info('[Créature] '+A.label,A.clusters.map(c=>({role:c.role,pieces:c.parts.length})));
    return A;
  }

  // ---------- Le sol sous la créature ----------
  // Hauteur du sol sous la créature : le point le plus haut de son empreinte qu'elle peut gravir (marche d'au plus stepUp). Un relief plus haut est
  // un mur, pas un sol : on l'ignore (world.floor() ne borne pas le relief par maxY). Si TOUT est plus haut (posée dans un bloc), on prend le plus haut.
  function crGround(c,world,maxY){
    const cs=Math.cos(c.psi||0),sn=Math.sin(c.psi||0);let h=-Infinity,any=-Infinity;
    for(const s of c.samples||[[0,0]]){
      const g=world.floor(c.x+s[0]*cs+s[1]*sn,maxY,c.z-s[0]*sn+s[1]*cs);
      if(g>any)any=g;
      if(g<=maxY+.02&&g>h)h=g;
    }
    return h>-Infinity?h:any;
  }
  // Peut-on faire un pas vers (nx,nz), cap h ? Refus : vide trop profond, marche trop haute, mur, autre créature.
  function crPassable(c,world,nx,nz,h){
    const dx=Math.sin(h),dz=Math.cos(h),r=c.radius,H=c.size.y,y=c.y;
    for(const [f,l] of [[0,0],[.8*r,0],[.5*r,.6*r],[.5*r,-.6*r]]){
      const px=nx+dx*f+dz*l,pz=nz+dz*f-dx*l;
      if(world.floor(px,y+CRE.stepUp,pz)<y-CRE.maxDrop)return false;                 // vide
      if(f>0&&world.floor(px,y+H,pz)>y+CRE.stepUp+.02)return false;                   // obstacle plus haut qu'une marche
    }
    for(const hs of [y+CRE.stepUp+.2,y+H*.55]){
      const k=world.contact(nx+dx*r*.5,hs,nz+dz*r*.5,r*.6);
      if(k&&Math.abs(k.ny)<.7&&(k.nx*dx+k.nz*dz)<-.15)return false;                    // mur de face
    }
    for(const o of creatures){
      if(o===c)continue;
      const ox=nx-o.x,oz=nz-o.z,min=(c.radius+o.radius)*.9;
      if(ox*ox+oz*oz<min*min&&ox*(c.x-o.x)+oz*(c.z-o.z)<ox*ox+oz*oz)return false;      // se rapproche d'une autre créature
    }
    return true;
  }

  // ---------- 3. IA d'errance ----------
  function crThink(c,dt,world){
    c.t+=dt;c.timer-=dt;c.lookTimer-=dt;
    if(c.intro&&c.intro.t<c.intro.dur){   // il se redresse : pas encore de marche
      c.intro.t+=dt;c.speed=0;c.turnRate=0;c.state='idle';c.timer=Math.max(c.timer,.5);
      crSettle(c,world,dt);return;
    }
    if(c.state==='idle'){
      if(c.timer<=0){
        c.state='walk';c.timer=2.5+Math.random()*5;
        const far=Math.hypot(c.x-c.home.x,c.z-c.home.z)>CRE.leash;   // trop loin de son point de départ : il rentre (le monde est infini)
        c.target=far?crAngle(c.home.x-c.x,c.home.z-c.z)+(Math.random()-.5)*1.2:c.heading+(Math.random()-.5)*4.2;
      }
    }else if(c.timer<=0){c.state='idle';c.timer=1+Math.random()*2.5;}
    const walking=c.state==='walk';
    const err=crDiff(c.target,c.heading);
    if(walking){const turn=Math.min(Math.abs(err),3*dt)*Math.sign(err);c.heading+=turn;c.turnRate=turn/Math.max(dt,1e-4);}
    else c.turnRate*=.85;
    const facing=walking?Math.max(0,1-Math.abs(crDiff(c.target,c.heading))/1.2):0;
    c.speed=crApproach(c.speed,walking?c.vWalk*facing:0,(walking?5:8)*dt);
    if(c.speed>.01){
      const step=c.speed*dt;let moved=false;
      for(const off of [0,.5,-.5,1,-1,1.6,-1.6]){
        const h=c.heading+off;
        if(crPassable(c,world,c.x+Math.sin(h)*step,c.z+Math.cos(h)*step,h)){
          c.x+=Math.sin(h)*step;c.z+=Math.cos(h)*step;
          if(off){c.heading+=Math.sign(off)*Math.min(Math.abs(off),4*dt);c.target=c.heading;}
          moved=true;break;
        }
      }
      if(moved)c.blocked=0;
      else{   // coincée : on s'arrête et on choisit une autre direction
        c.speed=0;c.blocked+=dt;
        if(c.blocked>.15){c.target=c.heading+(Math.random()<.5?-1:1)*(1.2+Math.random()*1.8);c.blocked=0;c.timer=Math.max(c.timer,1.5);}
      }
    }
    // Regard : vers le joueur quand il est près et que la créature se repose, sinon il flâne.
    let lookT=c.lookTarget;
    const cp=(typeof cam!=='undefined'&&cam)?cam.position:null;
    if(cp&&!walking&&(cp.x-c.x)*(cp.x-c.x)+(cp.z-c.z)*(cp.z-c.z)<18*18)lookT=Math.max(-.9,Math.min(.9,crDiff(crAngle(cp.x-c.x,cp.z-c.z),c.heading)));
    else if(c.lookTimer<=0){c.lookTarget=(Math.random()-.5)*1.1;c.lookTimer=1.2+Math.random()*2.5;lookT=c.lookTarget;}
    c.look+=(lookT-c.look)*Math.min(1,dt*4);
    crSettle(c,world,dt);
  }
  // Sol : on monte les marches, on tombe dans les trous.
  function crSettle(c,world,dt){
    const h=crGround(c,world,c.y+CRE.stepUp);
    if(h>c.y){c.y=Math.min(h,c.y+10*dt);c.vy=0;}
    else if(h<c.y-.002){c.vy-=CRE.gravity*dt;c.y+=c.vy*dt;if(c.y<h){c.y=h;c.vy=0;}}
    else{c.vy=0;c.y=h;}
  }

  // ---------- Animation : pose de chaque pivot, puis hauteur du corps pour que le pied le plus bas touche le sol ----------
  function crPose(c,dt){
    const t=c.t,w=Math.min(1,c.speed/Math.max(c.vWalk,1e-3));
    // Enveloppe de marche LENTE : l'amplitude monte et retombe doucement (départs, arrêts et à-coups de vitesse ne secouent plus les membres).
    const ampT=Math.min(1,w*1.6);
    c.ga=c.ga===undefined?ampT:crApproach(c.ga,ampT,(ampT>c.ga?1.8:1.5)*dt);
    const amp=c.ga;
    const wake=c.intro&&c.intro.t<c.intro.dur?Math.sin(Math.PI*c.intro.t/c.intro.dur):0;   // membres qui s'agitent pendant le redressement
    // Cadence : continue (pas de saut de formule), plafonnée, et qui change progressivement.
    const feT=c.hasLegs?Math.min(1.5,c.speed/(4*c.legLen*Math.sin(CRE.legSwing*Math.max(amp,.35)))):c.freq*w;
    c.fe=c.fe===undefined?feT:crApproach(c.fe,feT,1.2*dt);
    const fe=c.fe;
    // Chaque articulation suit sa consigne en douceur, avec une vitesse angulaire bornée.
    const sm=(cl,key,target)=>{const v=cl[key]===undefined?target:cl[key],d=target-v,lim=6*dt;cl[key]=v+Math.max(-lim,Math.min(lim,d*Math.min(1,dt*12)));return cl[key];};
    c.phase=(c.phase+2*Math.PI*fe*dt)%(2*Math.PI*1000);
    const P=c.phase,up=c.up;
    const rp=c.root.pivot;
    rp.position.copy(c.root.restLocal);rp.quaternion.identity();
    crRot(rp.quaternion,c.right,-.07*w);                                  // se penche vers l'avant
    crRot(rp.quaternion,up,.12*amp*Math.sin(P));                          // épaules et hanches se contrarient
    crRot(rp.quaternion,c.fwd,.04*amp*Math.sin(P+Math.PI/2)-.05*Math.max(-1,Math.min(1,c.turnRate*.3)));
    if(!c.hasLegs){                                                       // pas de jambes : il sautille / se dandine
      rp.position.y+=c.hopH*Math.abs(Math.sin(P))*amp;
      crRot(rp.quaternion,c.fwd,.1*amp*Math.sin(P));
    }
    for(const cl of c.order){
      if(cl===c.root)continue;
      const q=cl.pivot.quaternion;q.identity();cl.angle=0;
      switch(cl.role){
        case 'leg':{const a=sm(cl,'sa',CRE.legSwing*amp*Math.sin(P+cl.phase)+.3*wake*Math.sin(t*7+cl.seed));crRot(q,cl.axis,a);cl.cum=a;break;}
        case 'shin':{const k=sm(cl,'sa',-.95*amp*Math.max(0,Math.cos(P+cl.phase)));crRot(q,cl.axis,k);cl.cum=(cl.parent.cum||0)+k;break;}
        case 'foot':{const f=-.9*(cl.parent.cum||0);crRot(q,cl.axis,f);cl.cum=(cl.parent.cum||0)+f;break;}
        case 'arm':crRot(q,cl.axis,sm(cl,'sa',CRE.armSwing*amp*Math.sin(P+cl.phase)+.35*wake*Math.sin(t*5+cl.seed)+(1-amp)*.07*Math.sin(t*1.4+cl.seed)));break;
        case 'forearm':crRot(q,cl.axis,sm(cl,'sa',.18+.5*amp*(.5+.5*Math.sin(P+cl.phase+Math.PI/2))+(1-amp)*.05*Math.sin(t*1.9+cl.seed)));break;
        case 'hand':crRot(q,cl.axis,sm(cl,'sa',.25*amp*Math.sin(P+cl.seed)+.05*Math.sin(t*2.3+cl.seed)));break;
        case 'head':crRot(q,up,c.look);crRot(q,c.right,.05*amp*Math.sin(P*2)*.6+.04*Math.sin(t*.9+cl.seed));break;
        case 'headpart':crRot(q,up,.06*Math.sin(t*1.7+cl.seed));break;
        case 'tail':crRot(q,up,.45*(.3+.7*amp)*Math.sin(t*(2+2*amp)+cl.seed));crRot(q,c.right,.12*Math.sin(t*1.7+cl.seed));break;
        case 'tailtip':crRot(q,up,.35*(.3+.7*amp)*Math.sin(t*(2+2*amp)+cl.seed-.8));break;
        case 'ear':crRot(q,c.fwd,(cl.side||1)*(.18*(.3+.7*amp)*Math.sin(t*3+cl.seed)+.12*amp*Math.sin(2*P)));break;
        case 'eartip':crRot(q,c.fwd,(cl.side||1)*.2*(.3+.7*amp)*Math.sin(t*3+cl.seed-.7));break;
      }
    }
    c.psi=c.heading-crAngle(c.fwd.x,c.fwd.z);
    // 1) Pose debout (celle qui sert aux pieds, à la sauvegarde et au gel).
    c.R.quaternion.setFromAxisAngle(up,c.psi);c.R.position.set(c.x,0,c.z);c.R.updateMatrixWorld(true);
    let drop=0;
    if(c.feet.length){
      drop=Infinity;
      for(const m of c.feet){m.getWorldPosition(_crV);const delta=_crV.y-m.userData.restY;if(delta<drop)drop=delta;}
    }
    c.R.position.y=c.y+c.off-drop;c.R.updateMatrixWorld(true);
    c.Mup.copy(c.R.matrixWorld);
    // 2) Redressement : tant qu'il se relève, le corps tourne autour de son centre de masse, du « penché » vers le debout, en restant posé sur le sol.
    const it=c.intro;
    if(it&&it.t<it.dur){
      const k=it.t/it.dur,e=k*k*(3-2*k);
      const yaw=_crQ.clone().setFromAxisAngle(up,c.psi),qt=new THREE.Quaternion().copy(it.from).slerp(_crQ2.identity(),e),q=yaw.clone().multiply(qt);
      const com=c.COMl.clone().applyQuaternion(yaw).add(c.R.position);          // centre de masse debout
      c.R.quaternion.copy(q);c.R.position.copy(com).sub(c.COMl.clone().applyQuaternion(q));c.R.updateMatrixWorld(true);
      let lo=Infinity;
      for(const m of c.ext){m.getWorldPosition(_crV);if(_crV.y<lo)lo=_crV.y;}
      const w=Math.max(0,(k-.75)/.25),yFix=c.R.position.y+(c.y-lo);
      c.R.position.y=yFix*(1-w*w)+(c.Mup.elements[13])*(w*w);
      c.R.updateMatrixWorld(true);
    }
  }

  function crTick(c,dt,world){
    if(c.parts.some(o=>placed.get(o.userData.placementId)!==o)){crFreeze(c,true);return;}   // une pièce a été retirée : elle meurt
    crThink(c,dt,world);
    crPose(c,dt);
  }

  let crRaf=0,crLastTime=0;
  function crLoop(now){
    crRaf=creatures.size?requestAnimationFrame(crLoop):0;
    const dt=Math.min(.05,Math.max(0,(now-crLastTime)/1000)||.016);crLastTime=now;
    if(!creatures.size)return;
    const world=currentWorld();
    for(const c of [...creatures]){
      try{crTick(c,dt,world);}
      catch(error){console.warn('[Créature] arrêt sur erreur :',error);try{crFreeze(c,true);}catch(_){creatures.delete(c);}}
    }
  }
  function crStart(){if(!crRaf){crLastTime=performance.now();crRaf=requestAnimationFrame(crLoop);}}

  // ---------- Retour à une construction ordinaire ----------
  // Matrice monde d'une pièce de la créature en pose de REPOS (membres droits), à l'endroit et dans la direction actuels :
  // c'est ce qu'on sauvegarde et ce qu'on envoie au réseau (une pose de marche figée dans une sauvegarde n'aurait aucun sens).
  function crRestMatrix(object){
    const c=object.userData.creature;
    return new THREE.Matrix4().copy(c.Mup).multiply(c.R0inv).multiply(object.userData.crRest);
  }
  function crFreeze(c,_die,original){
    if(!creatures.has(c))return false;
    creatures.delete(c);
    scene.updateMatrixWorld(true);
    const T=new THREE.Matrix4().copy(c.Mup).multiply(c.R0inv);
    const alive=[];
    c.parts.forEach(o=>{
      const kept=placed.get(o.userData.placementId)===o;
      if(kept){
        o.matrix.copy(original?o.userData.crOrig:T.clone().multiply(o.userData.crRest));
        o.matrix.decompose(o.position,o.quaternion,o.scale);
        scene.add(o);o.updateMatrixWorld(true);alive.push(o);
      }
      dynamicObjects.delete(o);activeDynamic.delete(o);placedCollisionData.delete(o);
      delete o.userData.creature;delete o.userData.crRest;delete o.userData.crOrig;
    });
    scene.remove(c.R);
    if(alive.length&&!original)restExactly(alive);
    placementRevision++;lastCandidate=null;lastGhostState='';
    detachUnsupportedAssemblies();   // abîmée ou en équilibre précaire : les morceaux retombent normalement
    return true;
  }
  // Alt+K : la détection du haut s'est trompée. On remet la construction comme elle était et on la réveille avec l'orientation candidate suivante.
  function crNextUp(c){
    const index=(c.upIndex||0)+1,sample=c.parts[0];
    crFreeze(c,false,true);
    const component=connectedPartsOf(sample).filter(o=>o.parent===scene&&placed.get(o.userData.placementId)===o);
    return crAwaken(component,index);
  }
  function crFlip(c){crAssign(c,c.fwd.clone().negate());c.heading+=Math.PI;c.target=c.heading;}

  // ---------- Touche K ----------
  function crAimed(){
    const locked=document.pointerLockElement===renderer.domElement,sx=mouse.x,sy=mouse.y;
    if(locked)mouse.set(0,0);          // en vue à la première personne la visée est le centre de l'écran
    try{return aimedPlacedObject();}finally{mouse.set(sx,sy);}
  }
  function crToggleAimed(flip,next){
    if(grab||pendingAssembly)return;
    const root=crAimed();
    if(!root){buildHint('K : visez une construction articulée pour la rendre vivante',2400);return;}
    const alive=root.userData.creature;
    if(alive&&next){
      const r=crNextUp(alive);
      buildHint(r.reason?'Impossible : '+r.reason:'Autre orientation essayée ('+((r.upIndex||0)%r.upCount+1)+'/'+r.upCount+') · Alt + K : la suivante',3000);
      return;
    }
    if(alive){
      if(flip){crFlip(alive);buildHint('Créature retournée : l\u2019avant est de l\u2019autre côté',1800);}
      else{crFreeze(alive);buildHint('La créature se fige : c\u2019est de nouveau une construction · K pour la réveiller',2400);}
      return;
    }
    const component=connectedPartsOf(root).filter(o=>o.parent===scene&&placed.get(o.userData.placementId)===o);
    const result=crAwaken(component);
    if(result.reason)buildHint('Impossible de la rendre vivante : '+result.reason,3000);
    else buildHint(result.label+' · K : figer · Maj + K : inverser l\u2019avant',5000);
  }

  window.BrickBuilder=Object.freeze({
    initialize,list,select,selectIndex,selectedPart,previewObject,
    getPlacedObjects(){return [...placed.values()];},
    getConnectedParts:connectedPartsOf,destroyConnected,
    isSliding(){return !!(slideDrag||pivotDrag||ballDrag);},
    getStaticGroundHeight:staticGroundHeight,
    refreshObjects,setDynamic,settle,pushAssembly,impactParts,isDynamic:o=>!!o&&(dynamicObjects.has(o)||activeDynamic.has(o)),
    describeBody,getWorld:currentWorld,RigidBody,
    toggleEyedropper(){setEyedropper(!eyedropper);return eyedropper;},isEyedropper(){return eyedropper;},
    renderOptions,refreshOptions,updateGhost,updatePhysics,
    place,removeAt,serialize,addRemote,addRemoteBatch,preloadParts,updateRemote,removeRemote,prepareAssembly,cancelAssembly,mirrorAssembly,mirrorSpecs,clear,
    emptyHand,toggleEmptyHand,grab:single=>!!grabAt(!!single),cancelGrab,isEmptyHand(){return handEmpty;},isHolding(){return !!grab;},
    blocksPlayer,groundHeight,holdSettle,flushSettle,isRigidMatrix,
    // --- Créatures vivantes (touche K) ---
    awakenCreature(object){const root=object||crAimed();if(!root||root.userData.creature)return null;const r=crAwaken(connectedPartsOf(root).filter(o=>o.parent===scene&&placed.get(o.userData.placementId)===o));return r.reason?null:r;},
    freezeCreature(object){const c=object&&object.userData.creature;return c?crFreeze(c):false;},
    flipCreature(object){const c=object&&object.userData.creature;if(c)crFlip(c);return !!c;},
    getCreatures(){return [...creatures];},isCreature:o=>!!o&&!!o.userData.creature,
    setDebug(on){debugOn=!!on;lastLogged='';return debugOn;},
    debugAssembly(){return {info:assemblyInfo,diag:assemblyDiag,members:(assemblyMembers()||[]).map(m=>({index:m.index,id:m.object.userData.partId,special:m.special,grip:sumConnectors((m.object.userData.partConnectors||[]).filter(isGripLike))}))};},
    // --- Menu « Jonctions » (connector-debug.js) ---
    getDebugReport(){return lastReport;},
    getGhost(){return ghost;},
    getCatalogEntry(id){return parts.find(p=>p.id===id)||null;},
    // Gabarit chargé d'une pièce : connecteurs / boîtes (repère du jeu, unités du monde) + connecteurs déclarés au catalogue.
    async getPartInfo(id){
      const template=await loadPart(id),entry=parts.find(p=>p.id===id)||{};
      return {id,name:template.userData.partName,connectors:template.userData.partConnectors,boxes:template.userData.partBoxes,
        summary:template.userData.partConnectorSummary,declared:entry.connectors||null,connectorMode:entry.connectorMode||'add'};
    },
    // Compteur de version pour network.js : change à chaque pose / retrait / chute terminée, et à chaque lecture
    // tant qu'un véhicule déplace des pièces hors du système de pose (leurs matrices changent sans autre signal).
    get version(){if(activeDynamic.size)activeTick++;return placementRevision+activeTick;},
    get selectedId(){return selectedId;}
  });

})();
