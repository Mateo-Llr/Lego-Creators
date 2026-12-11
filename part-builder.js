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

  function step(b,h,world,hook){
    if(b.rest)return;
    updateFrame(b);
    if(hook){hook(b,h);}
    const invM=b.invMass,n=b.points.length;
    b.v[1]-=b.gravity*h;
    const speed0=Math.hypot(b.v[0],b.v[1],b.v[2])+Math.hypot(b.w[0],b.w[1],b.w[2])*b.radius;
    const margin=Math.max(.04,speed0*h*2+.04);
    const active=[];let contacts=0;
    for(let i=0;i<n;i++){
      const r=rotate(b.q,b.points[i]);
      const c=world.contact(b.pos[0]+r[0],b.pos[1]+r[1],b.pos[2]+r[2],margin);
      if(!c)continue;
      if(c.gap<.03)contacts++;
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
    const lin=1-.05*h,ang=contacts?1-4*h:1-.4*h;
    b.v[0]*=lin;b.v[1]*=lin;b.v[2]*=lin;b.w[0]*=ang;b.w[1]*=ang;b.w[2]*=ang;
    b.time+=h;
    if(b.noSleep)return;
    // repos : au contact, quasi immobile pendant REST_TIME
    const speed=Math.hypot(b.v[0],b.v[1],b.v[2]),spin=Math.hypot(b.w[0],b.w[1],b.w[2]);
    if(contacts>=2&&speed<.2&&spin<.35)b.still+=h;else b.still=0;
    if(b.still>=REST_TIME||b.time>10){b.rest=true;b.v=[0,0,0];b.w=[0,0,0];}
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
  let slideDrag=null;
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

  const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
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


  // ---------- Hitbox réelle des pièces à vide traversant (arches, garde-boue, passages de roue, trou d'un pneu…) ----------
  // Les boîtes issues de BrickConnectors.analyze sont voxelisées grossièrement et « remplissent » les creux : sous une arche ou un garde-boue,
  // tout le vide était donc compté comme matière et une roue posée dessous était refusée (« Pose impossible : pièce posée (…) »)
  // sans toucher la pièce. On rasterise ici la VRAIE surface (les triangles) sur une grille fine, et on retire des boîtes tout vide
  // qui traverse la pièce de part en part le long d'un axe (tunnel d'au moins 3×3 cases). Les creux borgnes (dessous d'une brique,
  // logement d'un tenon) ne sont volontairement pas touchés : l'emboîtement, le calage en hauteur (seatInfo) et la physique en dépendent.
  // Si rien n'est à retirer, les boîtes d'origine sont renvoyées telles quelles ; en cas d'erreur aussi.
  const VOID_CELL_LDU=2,VOID_MAX_CELLS=300000,VOID_MIN_CARVED=6,VOID_MAX_BOXES=600;
  function carveThroughVoids(coarseBoxes,triangleArrays){
    try{
      if(!coarseBoxes.length||!triangleArrays||!triangleArrays.length)return coarseBoxes;
      const total=new THREE.Box3().makeEmpty();
      coarseBoxes.forEach(b=>{total.expandByPoint(new THREE.Vector3(...b.min));total.expandByPoint(new THREE.Vector3(...b.max));});
      if(total.isEmpty())return coarseBoxes;
      const size=total.getSize(new THREE.Vector3());
      let cell=VOID_CELL_LDU*LDRAW_SCALE;
      const volume=Math.max(size.x,cell)*Math.max(size.y,cell)*Math.max(size.z,cell);
      if(volume/(cell*cell*cell)>VOID_MAX_CELLS)cell=Math.cbrt(volume/VOID_MAX_CELLS);
      const origin=total.min.clone().subScalar(cell);                                  // 1 case de marge de chaque côté
      const nx=Math.ceil(size.x/cell)+3,ny=Math.ceil(size.y/cell)+3,nz=Math.ceil(size.z/cell)+3;
      const index=(x,y,z)=>(x*ny+y)*nz+z;
      const surface=new Uint8Array(nx*ny*nz);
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
      // Une ligne de cases est « libre » si elle ne rencontre aucune surface de bout en bout.
      const freeX=new Uint8Array(ny*nz).fill(1),freeY=new Uint8Array(nx*nz).fill(1),freeZ=new Uint8Array(nx*ny).fill(1);
      for(let x=0;x<nx;x++)for(let y=0;y<ny;y++)for(let z=0;z<nz;z++){
        if(!surface[index(x,y,z)])continue;
        freeX[y*nz+z]=0;freeY[x*nz+z]=0;freeZ[x*ny+y]=0;
      }
      const tunnelAround=(free,a,b,A,B)=>{      // la ligne (a,b) et ses 8 voisines sont libres : passage d'au moins 3×3 cases
        for(let da=-1;da<=1;da++)for(let db=-1;db<=1;db++){
          const ia=a+da,ib=b+db;
          if(ia<0||ib<0||ia>=A||ib>=B||!free[ia*B+ib])return false;
        }
        return true;
      };
      const carved=new Uint8Array(nx*ny*nz);
      let carvedCount=0;
      for(let x=0;x<nx;x++)for(let y=0;y<ny;y++)for(let z=0;z<nz;z++){
        if(surface[index(x,y,z)])continue;
        if(tunnelAround(freeX,y,z,ny,nz)||tunnelAround(freeY,x,z,nx,nz)||tunnelAround(freeZ,x,y,nx,ny)){carved[index(x,y,z)]=1;carvedCount++;}
      }
      if(carvedCount<VOID_MIN_CARVED)return coarseBoxes;

      // Les boîtes qui touchent un vide sont redécoupées (fusion gloutonne des cases pleines, bords d'origine conservés) ; les autres restent intactes.
      const result=[];
      const cellMin=(i,axis)=>origin[axis]+i*cell;
      for(const b of coarseBoxes){
        const x0=clamp(Math.floor((b.min[0]-origin.x)/cell),0,nx-1),x1=clamp(Math.floor((b.max[0]-origin.x-1e-9)/cell),0,nx-1);
        const y0=clamp(Math.floor((b.min[1]-origin.y)/cell),0,ny-1),y1=clamp(Math.floor((b.max[1]-origin.y-1e-9)/cell),0,ny-1);
        const z0=clamp(Math.floor((b.min[2]-origin.z)/cell),0,nz-1),z1=clamp(Math.floor((b.max[2]-origin.z-1e-9)/cell),0,nz-1);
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
          result.push({
            min:[Math.max(b.min[0],cellMin(x,'x')),Math.max(b.min[1],cellMin(y,'y')),Math.max(b.min[2],cellMin(z,'z'))],
            max:[Math.min(b.max[0],cellMin(ex+1,'x')),Math.min(b.max[1],cellMin(ey+1,'y')),Math.min(b.max[2],cellMin(ez+1,'z'))]
          });
        }
      }
      if(!result.length||result.length>VOID_MAX_BOXES)return coarseBoxes;   // pièce trop fragmentée : on garde l'ancien comportement
      return result.filter(r=>r.max[0]-r.min[0]>1e-6&&r.max[1]-r.min[1]>1e-6&&r.max[2]-r.min[2]>1e-6);
    }catch(error){
      console.warn('[Construction] affinage des boîtes de collision impossible :',error&&error.message||error);
      return coarseBoxes;
    }
  }

  function bakeModel(raw,analysis,entry,quiet){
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
      depth:(c.depth||0)*LDRAW_SCALE
    }));

    const coarseBoxes=analysis.boxes.map(b=>{
      const box=new THREE.Box3(
        new THREE.Vector3(...b.min),
        new THREE.Vector3(...b.max)
      ).applyMatrix4(baseMatrix);

      return {min:box.min.toArray(),max:box.max.toArray()};
    });
    const boxes=carveThroughVoids(coarseBoxes,surfaceTriangles);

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
      tyres:wheelSeatCount('tyre'),
      rims:wheelSeatCount('rim'),
      total:connectors.length
    };

    group.userData.partConnectors=connectors;
    group.userData.partBoxes=boxes;
    group.userData.partName=entry.name;
    group.userData.partConnectorSummary=summary;

    return group;
  }

  function recolor(group,color,ghostMode){
    group.traverse(node=>{
      if(!node.isMesh)return;

      const apply=material=>{
        if(!material)return material;

        const m=material.clone();

        const alpha=typeof Palette!=='undefined'?Palette.alpha(color):1;   // couleur transparente de la palette (Trans-Clear, Trans-Red…)

        if(isColor16(m)&&m.color){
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
  function ensureLDrawScan(){
    if(window.LDrawScan)return Promise.resolve(true);
    if(scanLoading)return scanLoading;
    const candidates=[SCAN_BASE+'ldraw-scan.js','ldraw-scan.js','js/ldraw-scan.js','tools/ldraw-scan.js'].filter((v,i,a)=>a.indexOf(v)===i);
    scanLoading=(async()=>{
      for(const url of candidates){
        const ok=await new Promise(resolve=>{
          const tag=document.createElement('script');
          tag.src=url+(url.includes('?')?'&':'?')+'v=20261209';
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
          const exact=await LDrawScan.scan(sourceText,LDrawScan.makeResolver(entry));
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
      let incomplete='';
      if(/stu[dg]/i.test(sourceText)&&!analysis.connectors.some(c=>c.type==='stud'||c.type==='socket')){
        const absent=await missingDependencies(entry,sourceText);
        // Seules les sous-pièces réellement absentes bloquent : si tout répond, la pièce est complète et c'est la détection qui n'a
        // rien trouvé (accessoire sans tenon ni creux de grille) : la pièce reste affichable (miniature) au lieu de lever une erreur.
        if(absent.length)throw new Error('modèle LDraw incomplet ('+entry.url+') ; le navigateur ne trouve pas : '+absent.slice(0,8).join(', ')+(absent.length>8?'…':'')+' → lance « node tools/ldraw-tool.mjs mirror » (réparer)');
      }
      applyCatalogConnectors(entry,analysis);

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
  function studSitesFromSource(text){
    const sites=[];
    String(text||'').split(/\r?\n/).forEach(line=>{
      const t=line.trim().split(/\s+/);
      if(t[0]!=='1'||t.length<15)return;
      const n=t.slice(2,14).map(Number);
      if(n.some(v=>!Number.isFinite(v)))return;
      const file=t.slice(14).join(' ').replace(/\\/g,'/').split('/').pop().toLowerCase();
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
      locals.forEach(p=>sites.push({
        position:[a*p[0]+b*p[1]+c*p[2]+x,d*p[0]+e*p[1]+f*p[2]+y,g*p[0]+h*p[1]+i*p[2]+z],
        axis:ax,open:/stug2|stud2/.test(file)
      }));
    });
    return sites;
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
    if(!missing.length)return;
    const extra=missing.map((site,k)=>({
      name:'dat-stud-body-'+k,face:'dat',type:'stud',role:'output',radius:6,diameter:12,depth:STUD_HEIGHT,confidence:1,
      position:site.position.map((v,i)=>v+site.axis[i]*STUD_HEIGHT),axis:site.axis
    }));
    const boxes=BrickConnectors.rebuildBoxes(raw,meshConnectors.concat(extra));
    if(!boxes.length)return;   // analyse vide : on garde les boîtes d'origine
    console.info('[Construction] '+entry.name+' : '+extra.length+' tenon(s) du .dat absent(s) du maillage retiré(s) des boîtes de collision ('+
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
        confidence:Number.isFinite(c.confidence)?c.confidence:1,hole:!!c.hole,rod:!!c.rod,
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
    return {connector,position,axis};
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
  function worldBoxes(object){
    object.updateWorldMatrix(true,true);   // idem : sans cela, la matrice du parent (assemblage physique) pouvait avoir une image de retard
    const matrix=object.matrixWorld.clone();
    return localBoxesOf(object).map(localBox=>{
      const worldBox=localBox.clone().applyMatrix4(matrix);
      // L'AABB ne sert qu'au broad-phase. On conserve aussi la boîte orientée d'origine
      // pour que les tests précis ne remplissent pas artificiellement les vides d'une pièce tournée.
      worldBox._oriented={localBox,matrix};
      return worldBox;
    });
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
    const lowest=boundsOf(boxes).min.y,plain={seat:lowest,hang:false,hangBoxes:[]};
    const cols=connectorRecords(object).filter(r=>{
      const c=r.connector;
      return c.type==='socket'&&c.role==='input'&&!c.hole&&Math.abs(r.axis.y)>.9;
    });
    if(!cols.length)return plain;
    let seat=Infinity;
    for(const p of cols)for(const b of boxes){const y=boxBottomAt(b,p.position.x,p.position.z,.01);if(y<seat)seat=y;}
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

  function nearbyObstacleBoxes(box,cells,oversized){
    const found=new Set();
    if(oversized)oversized.forEach(entry=>found.add(entry));
    const r=cellRange(box);
    if(!r)return found;
    for(let x=r[0];x<=r[1];x++){
      for(let y=r[2];y<=r[3];y++){
        for(let z=r[4];z<=r[5];z++){
          const bucket=cells.get(cellKey(x,y,z));
          if(bucket)bucket.forEach(entry=>found.add(entry));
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
      axis:new THREE.Vector3(...connector.axis).transformDirection(object.matrixWorld).normalize()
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
  const isSlidePair=(a,b)=>!!((a.rod&&b.hole)||(a.hole&&b.rod));
  // Barre / pince (poignée dans une pince) : la pince saisit la barre n'importe où le long de son axe et tourne librement autour d'elle.
  const PIVOT_PARALLEL=.985,PIVOT_LATERAL=.12,GRIP_END_MARGIN=.1,GRIP_CENTER_SNAP=.12;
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

  function recordsLinked(a,b,floor,pad){
    if(a.object===b.object||!BrickConnectors.canConnect(a.connector,b.connector))return false;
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
        if(isPlainJoint(other.connector,child.connector))found.joints.push({axis:other.axis,depth:Math.min(other.connector.depth||0,child.connector.depth||0)});
        else found.loose=true;
        return false;
      });
    }
    return found;
  }
  const _jSize=new THREE.Vector3();
  // Ce recouvrement est-il celui d'un tenon dans son creux (court, le long de l'axe de la liaison) ?
  function jointAllows(box,entryBox,exact,shrunkBox,entryShrunk,joints){
    for(const j of joints){
      let penetration;
      if(exact===null){shrunkBox.clone().intersect(entryShrunk).getSize(_jSize);penetration=Math.abs(j.axis.x)*_jSize.x+Math.abs(j.axis.y)*_jSize.y+Math.abs(j.axis.z)*_jSize.z;}
      else penetration=orientedOverlapAlong(box,entryBox,j.axis,EPS,.015);
      if(penetration<=j.depth+JOINT_SLACK)return true;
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
        if(cr&&o.connector.hole&&slideEngaged(c,o))return true;
        if(ch&&o.connector.rod&&slideEngaged(o,c))return true;
      }
    }
    return false;
  }

  let obstacleCache=null,obstacleCacheRevision=-1;
  function collisionObstacles(){
    // Pièces en mouvement : leurs boîtes changent sans que la révision bouge, on ne met rien en cache dans ce cas.
    if(!activeDynamic.size&&obstacleCache&&obstacleCacheRevision===placementRevision&&obstacleCache.size===placed.size)return obstacleCache.list;
    const list=[];
    for(const object of placed.values()){
      if(!dynamicObjects.has(object))list.push({object,...placedDataFor(object)});
    }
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
  function collides(object,parentObject,parentConnector,childConnector,context=null){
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
    for(const box of candidateBoxes){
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
    const marginSelf=tyre||wheel||windscreen?tyreClearance():EPS,marginOther=tyre||wheel?tyreClearance()*.75:.015;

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
    for(const obstacle of obstacles){
      if(!candidateBounds.intersectsBox(obstacle.bounds))continue;
      // Un emboîtement compatible et réellement aligné est une liaison mécanique : les boîtes de collision
      // remplissent les creux, on ne rejette donc pas la pose à cause de la pièce qui la supporte.
      if(!childRecords)childRecords=connectorRecords(object);
      const engagement=connectorEngagement(obstacle.object,childRecords,obstacle);
      // Pièce qui pivote autour d'une barre (voir planPivot) : la pièce porteuse reste un obstacle ; seul le « couloir » autour de la barre est libre.
      const corridor=context.pivotCorridor?context.pivotCorridor.get(obstacle.object):null;
      if(!corridor&&((engagement&&engagement.loose)||slideEngagedWith(obstacle.object,childRecords,obstacle)))continue;   // barre / pince / axe : liaison à recouvrement libre
      const joints=engagement&&engagement.joints.length?engagement.joints:null;   // tenons / creux : recouvrement borné par la profondeur
      for(let bi=0;bi<candidateBoxes.length;bi++){
        const box=candidateBoxes[bi];
        if(!box.intersectsBox(obstacle.bounds))continue;
        const shrunkBox=shrunkCandidates[bi]||(shrunkCandidates[bi]=shrink(box));
        for(const entry of nearbyObstacleBoxes(shrunkBox,obstacle.cells,obstacle.oversized)){
          if(!shrunkBox.intersectsBox(entry.shrunk))continue;
          // OBB contre OBB : exact quel que soit l'angle du modèle porteur (voir orientedBoxesIntersect).
          const exact=orientedBoxesIntersect(box,entry.box,marginSelf,marginOther);
          if(exact===null?!orientedBoxIntersectsAABB(entry.box,shrunkBox,.015):!exact)continue;
          if(joints&&jointAllows(box,entry.box,exact,shrunkBox,entry.shrunk,joints))continue;
          if(jointAxis&&obstacle.object===parentObject){
            let penetration;
            if(exact===null){
              const size=shrunkBox.clone().intersect(entry.shrunk).getSize(new THREE.Vector3());
              penetration=Math.abs(jointAxis.x)*size.x+Math.abs(jointAxis.y)*size.y+Math.abs(jointAxis.z)*size.z;
            }else penetration=orientedOverlapAlong(box,entry.box,jointAxis,EPS,.015);
            if(penetration<=jointDepth)continue;
          }
          if(corridor&&insideCorridor(shrunkBox,entry.shrunk,corridor))continue;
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
    // Les tenons du terrain sont au centre des cases (ix-HALF+.5) : on s'accroche au centre de la case visée.
    // `exact` : le point est déjà la position d'un tenon (réseau de tenons d'une brique du monde ou case voisine).
    const x=exact?hit.point.x:snapToStud(hit.point.x);
    const z=exact?hit.point.z:snapToStud(hit.point.z);
    const y=hit.point.y;

    const anchor=new THREE.Group();
    anchor.position.set(x,y,z);
    anchor.userData.terrainAnchor=true;
    anchor.updateMatrixWorld(true);

    return {
      object:anchor,
      connector:{
        name:'terrain-stud',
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
      const hit=raycaster.intersectObject(c.object,true)[0];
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
  let variantStep=0,variantOwner=null,variantFlashUntil=0,variantBadge=null;   // touche V : toutes les orientations possibles, une par une
  function showVariantBadge(text){
    if(!variantBadge){
      variantBadge=document.createElement('div');
      variantBadge.style.cssText='position:fixed;left:50%;bottom:120px;transform:translateX(-50%);z-index:40;padding:5px 12px;border-radius:8px;'+
        'background:rgba(20,20,24,.82);color:#bfe3ff;font:13px/1.3 system-ui,sans-serif;pointer-events:none;text-align:center';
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
    for(const box of worldBoxes(object)){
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
    if(hung&&need>needSeat+.02){rejectReason='partie basse sous le relief';return false;}
    if(need>PHYSICS.maxLift)return false;
    if(need>.0005){ghostObject.position.y+=need;ghostObject.updateMatrixWorld(true);}
    return true;
  }

  // Face visée sur une pièce déjà posée : si un connecteur est tout près du point touché (on vise un tenon,
  // dont le flanc est vertical), son axe fait foi ; sinon, la normale de la surface touchée.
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
  function chooseCandidate(target,ghostObject){
    const result=chooseCandidateBase(target,ghostObject);
    if(!selected||!target||target.neighbour||target.kind!=='part')return result;
    if(result&&!result.blocked&&!result.free)return result;      // vrai emboîtement déjà trouvé : rien à changer
    const childConnectors=ghostObject.userData.partConnectors||[];
    const alt=neighbourTarget(target,ghostObject);
    if(!alt||!alt.connectors.some(r=>childConnectors.some(c=>BrickConnectors.canConnect(r.connector,c))))return result;
    const saved={p:ghostObject.position.clone(),q:ghostObject.quaternion.clone(),s:ghostObject.scale.clone()};
    const near=chooseCandidateCore(alt,ghostObject);
    const aim=(target.point||target.hit.point);
    if(near&&!near.blocked&&!near.free&&near.parent&&near.child&&ghostCoversAim(ghostObject,aim)){
      if(lastReport)lastReport.notes.push('ancrage sur un tenon voisin : '+near.parent.name+' ↔ '+near.child.name);
      return near;
    }
    // rien de mieux : on rétablit l'état du fantôme et on rend le résultat d'origine
    ghostObject.position.copy(saved.p);ghostObject.quaternion.copy(saved.q);ghostObject.scale.copy(saved.s);ghostObject.updateMatrixWorld(true);
    return chooseCandidateBase(target,ghostObject);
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
    if(!aimRay||!childConnectors.some(c=>c.rod||c.hole))return [];
    const out=[];
    for(const object of placed.values()){
      if(object.parent!==scene||dynamicObjects.has(object))continue;
      const bounds=placedDataFor(object).bounds;
      if(bounds.isEmpty()||!aimRay.intersectsBox(bounds.clone().expandByScalar(SLIDE_AIM_RADIUS)))continue;
      cachedConnectorRecords(object).forEach(r=>{
        const c=r.connector,depth=c.depth||0;
        if(!(c.rod||c.hole)||!(depth>0)||
          !childConnectors.some(cc=>isSlidePair(c,cc)&&BrickConnectors.canConnect(c,cc)))return;
        const near=raySegmentDistance(aimRay,r.position,r.position.clone().addScaledVector(r.axis,-depth));
        if(near.distance>SLIDE_AIM_RADIUS||near.lambda>aimHitDistance+.75)return;
        out.push({connector:c,position:r.position,axis:r.axis,object,aimDistance:near.distance,slideAim:true});
      });
    }
    return out.sort((a,b)=>a.aimDistance-b.aimDistance).slice(0,8);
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
    return {n,variants,aimPoint};
  }
  // Deux poses coulissantes sur le même axe : même pièce support, connecteurs support alignés sur la même droite (les deux bouts d'un axe, les deux
  // entrées d'un trou), et connecteurs de la pièce posée alignés sur la même droite, de même nature (même axe physique, sens opposés).
  const TWIN_TOLERANCE=.06;
  function onSameLine(pa,aa,pb,ab){
    if(Math.abs(aa.dot(ab))<.99)return false;
    const d=_twinD.subVectors(pb,pa);return d.addScaledVector(aa,-d.dot(aa)).length()<=TWIN_TOLERANCE;
  }
  const _twinD=new THREE.Vector3();
  function slideTwin(p,lead){
    if(p===lead)return true;
    if(p.record.object!==lead.record.object)return false;
    const pc=p.parent,lc=lead.parent,cc=p.child,lcc=lead.child;
    if(pc.type!==lc.type||!!pc.rod!==!!lc.rod||!!pc.hole!==!!lc.hole||cc.type!==lcc.type||!!cc.rod!==!!lcc.rod||!!cc.hole!==!!lcc.hole)return false;
    if(Math.abs((pc.radius||0)-(lc.radius||0))>.01||Math.abs((cc.radius||0)-(lcc.radius||0))>.01)return false;
    if(!onSameLine(lead.record.position,lead.record.axis.clone().normalize(),p.record.position,p.record.axis.clone().normalize()))return false;
    return onSameLine(new THREE.Vector3(...lcc.position),new THREE.Vector3(...lcc.axis).normalize(),new THREE.Vector3(...cc.position),new THREE.Vector3(...cc.axis).normalize());
  }
  function slidePlan(parent,child,ghostObject,aim){
    if(isGripPair(parent.connector,child)&&parent.connector.type==='bar')return gripPlan(parent,child,ghostObject,aim);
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
    const fromFree=pose=>pose?finish(pose,pose.blocked?'blocked':'free',pose.blocked?pose.reason:'pose libre (sans emboîtement)'):finish(null,'none',target.kind==='part'?'aucune surface posable ici':'cible invalide');

    let parents;
    if(onTerrain){
      parents=[{...worldConnector(target.object,target.connector),object:target.object}];
    }else{
      // Seuls les connecteurs de la face visée sont candidats. Sans ce filtre, la pose « brique branchée sous la base »
      // (dans le sol, donc toujours refusée) était plus proche du curseur que la pose « brique sur la base » et
      // épuisait la liste d'essais avant que la bonne ne soit testée.
      const records=target.connectors.map(c=>({...worldConnector(c.object||target.object,c.connector),object:c.object||target.object}));   // c.object : tenon d'une pièce VOISINE (voir neighbourTarget)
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
    if(slideParents.length){parents=parents.concat(slideParents);report.notes.push(slideParents.length+' axe(s) / trou(s) coulissant(s) sous le curseur');}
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
      if(!cache){cache=new Map();linkCountCache.set(owner,cache);}
      if(cache.has(key))return cache.get(key);
      let support=supportRecordCache.get(owner);
      if(!support){support=connectorRecords(owner);supportRecordCache.set(owner,support);}
      const child=connectorRecords(ghostObject),matched=new Map();
      const assign=(parentIndex,seen)=>{
        for(let childIndex=0;childIndex<child.length;childIndex++){
          if(seen.has(childIndex)||!recordsLinked(support[parentIndex],child[childIndex],LINK_FLOOR,LINK_PAD))continue;
          seen.add(childIndex);
          if(!matched.has(childIndex)||assign(matched.get(childIndex),seen)){
            matched.set(childIndex,parentIndex);return true;
          }
        }
        return false;
      };
      let count=0;
      for(let parentIndex=0;parentIndex<support.length;parentIndex++)if(assign(parentIndex,new Set()))count++;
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
      const owner=parent.object||target.object,slide=isSlidePair(parent.connector,child)||(isGripPair(parent.connector,child)&&parent.connector.type==='bar');
      if(parent.slideAim&&!slide)return;
      // Axe / trou : toutes les orientations autour de l'axe sont possibles (le choix de l'utilisateur, `turn`, départage) et la pièce coulisse.
      const sideways=!slide&&Math.abs(parent.axis.y)<.9;   // connecteur support horizontal : les 4 quarts de tour sont des poses distinctes
      (slide||sideways?[0,1,2,3]:[turn]).forEach(roll=>{
        // Le roll autour de la barre est choisi automatiquement. R commande l'autre degré de liberté :
        // un demi-tour longitudinal autour d'un axe perpendiculaire à la barre.
        (slide?[0,1]:[0]).forEach(flip=>{
        BrickConnectors.connect(owner,parent.connector,ghostObject,child,roll,!!flip);
        const plan=slide?slidePlan(parent,child,ghostObject,aim):null;
        const rotKey=quatKey(ghostObject.quaternion);let studUp=0;
        if(sideways||slide){if(!studUpCache.has(rotKey))studUpCache.set(rotKey,studUpScore(ghostObject));studUp=studUpCache.get(rotKey);}
        if(slide&&!plan)return;
        const bonus=(parent.connector.confidence||0)*.01+(child.confidence||0)*.01;
        (plan?plan.variants:[{delta:0,penalty:0}]).forEach(variant=>{
          if(plan){ghostObject.position.addScaledVector(plan.n,variant.delta);ghostObject.updateMatrixWorld(true);}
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
            parent:parent.connector,child,owner,roll,flip:!!flip,record:parent,slide:plan?{n:plan.n,delta:variant.delta,aimPoint:plan.aimPoint}:null,
            base,sideways,rotKey,studUp,linkCount:simultaneousLinks(owner,linkKey),quat:ghostObject.quaternion.clone(),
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
          if(plan){ghostObject.position.addScaledVector(plan.n,-variant.delta);ghostObject.updateMatrixWorld(true);}
        });
        });
      });
    }));
    report.poses=poses.length;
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
      if(pose.slide){ghostObject.position.addScaledVector(pose.slide.n,pose.slide.delta);ghostObject.updateMatrixWorld(true);}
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
      const pair=poses.filter(p=>p.slide&&slideTwin(p,leadPose));
      // une orientation (rotKey) = une pose candidate : les jumeaux qui donnent la même orientation sont des doublons
      const byRotation=new Map();
      pair.forEach(p=>{const k=p.rotKey||('r'+(p.roll&3));if(!byRotation.has(k))byRotation.set(k,[]);byRotation.get(k).push(p);});
      const leadAxis=leadPose.record.axis.clone().normalize(),leadChildAxis=new THREE.Vector3(...leadPose.child.axis).normalize();
      const valid=[];
      byRotation.forEach(group=>{
        const list=group.sort((a,b)=>a.distance-b.distance);
        let blockedBefore=false;
        for(const pose of list){
          applyPose(pose);rejectReason='';
          if(collides(ghostObject,pose.owner,pose.parent,pose.child,context)){blockedBefore=true;continue;}
          // un décalage le long de l'axe n'est accepté que s'il recouvre encore le point visé
          if(blockedBefore&&!ghostCoversAim(ghostObject,pose.slide.aimPoint))continue;
          // sens de la pièce le long de l'axe : où pointe, dans le monde, le connecteur de départ de la pièce posée
          ghostObject.updateMatrixWorld(true);
          pose.facing=new THREE.Vector3(...pose.child.axis).transformDirection(ghostObject.matrixWorld).dot(leadAxis)>0?1:0;
          pose.quat=ghostObject.quaternion.clone();
          valid.push(pose);break;
        }
      });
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
      if(pose.slide){ghostObject.position.addScaledVector(pose.slide.n,pose.slide.delta);ghostObject.updateMatrixWorld(true);}
      rejectReason='';
      if(onTerrain&&!pose.slide&&!liftAboveTerrain(ghostObject,context)){
        rejectReason=rejectReason||'relief trop haut';
        if(report.tried.length<12)report.tried.push({parent:pose.parent.name,child:pose.child.name,reason:rejectReason});
        if(!firstBlocked)firstBlocked={parent:pose.parent,child:pose.child,owner:pose.owner,reason:rejectReason,body:pose.bodyDistance,pos:ghostObject.position.clone(),quat:ghostObject.quaternion.clone()};
        continue;   // verrou F : on tente la pose libre voisine (voir LOCK_SLIDE_MAX) ; si aucune, la pose visée reste montrée en foncé
      }
      rejectReason='';
      if(collides(ghostObject,pose.owner,pose.parent,pose.child,context)){
        if(report.tried.length<12)report.tried.push({parent:pose.parent.name,child:pose.child.name,reason:rejectReason||'collision'});
        if(!firstBlocked)firstBlocked={parent:pose.parent,child:pose.child,owner:pose.owner,reason:rejectReason||'collision',body:pose.bodyDistance,pos:ghostObject.position.clone(),quat:ghostObject.quaternion.clone()};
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
      return finish({parent:pose.parent,child:pose.child,turn:pose.roll,slide:!!pose.slide,flip:!!pose.flip,collisionContext:context,
        usedTarget:pose.owner!==target.object?{...target,object:pose.owner,connector:pose.parent}:undefined},'ok');
    }
    const free=(firstBlocked&&target.lockObject)?null:freePose(context);   // verrouillé : une pose emboîtée bloquée ne cède pas la place à une pose libre
    if(free&&!free.blocked)return fromFree(free);
    // Rien de posable : on montre (en foncé) l'emboîtement le plus proche du curseur, c'est celui que le joueur visait.
    const blocked=firstBlocked||(free&&free.blocked?{parent:free.parent,child:free.child,reason:free.reason,free}:null);
    if(blocked&&blocked.pos){
      ghostObject.position.copy(blocked.pos);ghostObject.quaternion.copy(blocked.quat);ghostObject.scale.set(1,1,1);ghostObject.updateMatrixWorld(true);
      return finish({parent:blocked.parent,child:blocked.child,turn,blocked:true,reason:blocked.reason,collisionContext:context,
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

    if(!selectedId&&parts.length){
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
  function applyAssemblyGhosts(){
    if(!pendingAssembly||!ghost||!ghost.visible)return;
    ghost.updateMatrixWorld(true);
    const base=new THREE.Matrix4().fromArray(pendingAssembly[0].matrix);
    const inverse=base.clone().invert();
    const delta=ghost.matrixWorld.clone().multiply(inverse);
    assemblyGhosts.forEach(entry=>{
      const matrix=delta.clone().multiply(new THREE.Matrix4().fromArray(entry.spec.matrix));
      matrix.decompose(entry.object.position,entry.object.quaternion,entry.object.scale);
      entry.object.updateMatrix();
      entry.object.updateMatrixWorld(true);
      entry.object.visible=true;
    });
  }
  // Les pièces d'un assemblage en attente (hors la première, déjà validée par chooseCandidate) doivent, elles aussi,
  // ne rien traverser : relief, briques du monde, joueur, pièces posées.
  function assemblyCollides(context){
    const previous=context.freeGround;
    context.freeGround=true;   // les tenons du terrain ne bloquent que l'accroche principale
    try{return assemblyGhosts.some(entry=>entry.object&&collides(entry.object,null,null,null,context));}
    finally{context.freeGround=previous;}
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
    if(!assemblyCollides(context))return true;                 // rien ne gêne : pose telle quelle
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
  function cancelAssembly(){
    pendingAssembly=null;clearAssemblyGhosts();
    lastCandidate=null;lastGhostState='';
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

  function updateGhostImpl(){
    if(eyedropper){   // pipette armée : aucun fantôme, la visée sert à choisir une pièce
      if(!build)setEyedropper(false);
      else{if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);lastCandidate=null;buildHint(EYEDROPPER_HINT);return;}
    }
    if(slideDrag){if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);lastCandidate=null;return;}   // glissement Technic en cours
    const state=[
      build,selectedId,COLORS[color],rot,rollStep,gripFlipStep,variantStep,placementRevision,anchorLock?'L'+(anchorLock.object.userData.placementId||'?'):'',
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

    const target=anchorLock?lockedTarget():pickTarget();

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

    const candidate=target.locked?chooseCandidateCore(target,ghost):chooseCandidate(target,ghost);

    if(!candidate){
      ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
      lastCandidate=null;buildHint('');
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
    tintGhost(ghost,false);buildHint('');
    settleOnGround(ghost);   // jamais enfoncée dans le relief / une brique du monde : elle repose exactement dessus
    assemblyGhosts.forEach(entry=>tintGhost(entry.object,false));
    lastCandidate={
      target:candidate.usedTarget||target,
      candidate,
      revision:placementRevision
    };
    applyAssemblyGhosts();
    if(pendingAssembly&&assemblyGhosts.length&&!fitAssembly(candidate,candidate.collisionContext||createCollisionContext())){
      // Même après avoir remonté l'assemblage, une pièce reste bloquée : fantôme foncé (visible), rien n'est posable.
      tintGhost(ghost,true);assemblyGhosts.forEach(entry=>tintGhost(entry.object,true));
      lastCandidate=null;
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
      console.warn('[Construction] updateGhost lent : '+d.toFixed(0)+' ms (pièces posées : '+placed.size+')');
    }
  }

  function renderStats(label){
    try{
      const i=renderer.info;
      console.info('[Construction] '+label+' — appels:'+i.render.calls+' triangles:'+i.render.triangles+
        ' géométries:'+i.memory.geometries+' textures:'+i.memory.textures+' programmes:'+i.programs.length);
    }catch(_){}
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

  const overlap2D=(a,b,margin=0)=>a.max.x-margin>b.min.x&&a.min.x+margin<b.max.x&&a.max.z-margin>b.min.z&&a.min.z+margin<b.max.z;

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
      body:RigidBody.create({position:[com.x,com.y,com.z],mass,inertia:desc.inertia,points:desc.points,velocity,angular:spin})};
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


  function place(){
    if(pendingAssembly&&lastCandidate&&ghost&&ghost.visible){
      if(placed.size+pendingAssembly.length>MAX_PIECES)return false;
      {
        // Revalidation complète (le joueur a pu bouger) : toutes les pièces, pas seulement la première.
        const context=createCollisionContext(),pose=lastCandidate;
        context.freeGround=(!!pose.candidate.free&&!pose.candidate.surface)||!!pose.candidate.lifted;   // remonté : il ne repose plus sur le tenon visé
        if(collides(ghost,pose.target.object,pose.candidate.parent,pose.candidate.child,context))return false;
        if(assemblyCollides(context))return false;
      }
      ghost.updateMatrixWorld(true);
      const base=new THREE.Matrix4().fromArray(pendingAssembly[0].matrix);
      const delta=ghost.matrixWorld.clone().multiply(base.clone().invert());
      const specs=pendingAssembly.map(s=>{
        const matrix=delta.clone().multiply(new THREE.Matrix4().fromArray(s.matrix));
        return {kind:'part',id:s.id,color:s.color,matrix:matrix.toArray()};
      });
      const count=specs.length;
      pendingAssembly=null;clearAssemblyGhosts();
      if(ghost)ghost.visible=false;
      lastCandidate=null;lastGhostState='';
      addRemoteBatch(specs,{allowDuplicate:true}).then(results=>{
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
    return [...placed.values()].map(object=>{
      object.updateWorldMatrix(true,false);
      return {kind:'part',uid:String(object.userData.remoteId||object.userData.placementId||''),id:object.userData.partId,color:object.userData.partColor||0xffffff,matrix:object.matrixWorld.toArray(),
        moving:!!(object.parent&&object.parent.userData&&object.parent.userData.legoRigidAssembly)};   // en chute : le réseau n'envoie que la pose finale
    });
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
    clearTimeout(settleTimer);settleTimer=0;settlePending=false;activeDynamic.clear();
    cancelAssembly();
    remotePending.clear();remoteRemoved.clear();remoteLatest.clear();
    [...fallingAssemblies].forEach(assembly=>scene.remove(assembly));
    fallingAssemblies.clear();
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
  let playerIndex=null,playerIndexRevision=-1,playerIndexSize=-1;
  function currentPlayerIndex(){
    if(playerIndex&&playerIndexRevision===placementRevision&&playerIndexSize===placed.size)return playerIndex;
    const cells=new Map(),oversized=[],loose=[];
    for(const object of placed.values()){
      if(dynamicObjects.has(object))continue;
      if(object.parent!==scene){loose.push(object);continue;}
      for(const entry of placedDataFor(object).entries){
        const b=entry.box;
        const x0=Math.floor(b.min.x/SUPPORT_CELL),x1=Math.floor(b.max.x/SUPPORT_CELL),z0=Math.floor(b.min.z/SUPPORT_CELL),z1=Math.floor(b.max.z/SUPPORT_CELL);
        if(![x0,x1,z0,z1].every(Number.isFinite)||x1-x0>MAX_CELL_SPAN||z1-z0>MAX_CELL_SPAN){oversized.push(entry);continue;}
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
    const index=currentPlayerIndex();
    const hits=entry=>entry.shrunk.intersectsBox(player)&&orientedBoxIntersectsAABB(entry.box,player,.015);
    const cx1=Math.floor((x+R)/SUPPORT_CELL),cz1=Math.floor((z+R)/SUPPORT_CELL);
    for(let cx=Math.floor((x-R)/SUPPORT_CELL);cx<=cx1;cx++)for(let cz=Math.floor((z-R)/SUPPORT_CELL);cz<=cz1;cz++){
      const bucket=index.cells.get(supportKey(cx,cz));
      if(bucket)for(const entry of bucket)if(hits(entry))return true;
    }
    for(const entry of index.oversized)if(hits(entry))return true;
    for(const object of index.loose)for(const entry of placedDataFor(object).entries)if(hits(entry))return true;
    return false;
  }

  const _groundProbe=new THREE.Box3();
  function groundHeight(x,y,z,current){
    let top=current||0;
    const index=currentPlayerIndex();
    const test=box=>{
      if(box.max.y>y+STEP+.001||box.max.y<=top)return;
      if(!(x+R>box.min.x&&x-R<box.max.x&&z+R>box.min.z&&z-R<box.max.z))return;   // broad-phase : AABB monde
      // Phase précise : comme blocksPlayer(), on teste la boîte ORIENTÉE. L'AABB d'une pièce tournée déborde sur les
      // vides voisins (creux d'une voiture inclinée) et créait un faux « sol » invisible qui soulevait le joueur.
      // On cherche si l'empreinte du joueur touche la face supérieure réelle (fine tranche sous max.y).
      _groundProbe.min.set(x-R,box.max.y-.04,z-R);_groundProbe.max.set(x+R,box.max.y+.01,z+R);
      if(orientedBoxIntersectsAABB(box,_groundProbe,.015))top=box.max.y;
    };
    const cx1=Math.floor((x+R)/SUPPORT_CELL),cz1=Math.floor((z+R)/SUPPORT_CELL);
    for(let cx=Math.floor((x-R)/SUPPORT_CELL);cx<=cx1;cx++)for(let cz=Math.floor((z-R)/SUPPORT_CELL);cz<=cz1;cz++){
      const bucket=index.cells.get(supportKey(cx,cz));
      if(bucket)for(const entry of bucket)test(entry.box);
    }
    for(const entry of index.oversized)test(entry.box);
    for(const object of index.loose)for(const box of placedDataFor(object).boxes)test(box);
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
  const SLIDE_STEP=.2,SLIDE_RANGE=16,SLIDE_MAX_PARTS=80;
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

  // Prépare un glissement à partir d'un clic : renvoie l'état du glissement, ou {reason} si rien ne peut coulisser.
  function planSlide(object,point){
    const objects=[...placed.values()].filter(o=>o.parent===scene&&!dynamicObjects.has(o)&&!activeDynamic.has(o));
    const edges=slideEdgesOf(objects),mine=edges.filter(e=>e.rodObject===object||e.holeObject===object);
    if(!mine.length)return {reason:'cette pièce n\u2019est pas enfilée sur un axe ni un pion'};
    // Liaison visée : celle dont le trou est le plus proche du point cliqué.
    let main=mine[0],best=Infinity;
    mine.forEach(e=>{const d=segmentDistance(point,e.holeEnds[0],e.holeEnds[1]);if(d<best){best=d;main=e;}});
    const dir=main.dir.clone();
    const parallel=e=>Math.abs(e.dir.dot(dir))>=SLIDE_PARALLEL;

    // Pièces entraînées : tout ce qui est rigidement lié, y compris par une liaison coulissante non parallèle (elle bloque le mouvement).
    const records=[];objects.forEach(o=>cachedConnectorRecords(o).forEach(r=>records.push(r)));
    const grid=recordGrid(records),parent=new Map(objects.map(o=>[o,o]));
    const find=o=>{let r=o;while(parent.get(r)!==r)r=parent.get(r);while(parent.get(o)!==r){const n=parent.get(o);parent.set(o,r);o=n;}return r;};
    const join=(a,b)=>{const ra=find(a),rb=find(b);if(ra!==rb)parent.set(ra,rb);};
    records.forEach(a=>forNearbyRecords(grid,a.position,b=>{if(a.object!==b.object&&recordsLinked(a,b,LINK_FLOOR,LINK_PAD))join(a.object,b.object);return false;}));
    edges.forEach(e=>{if(!parallel(e))join(e.rodObject,e.holeObject);});
    const root=find(object),moving=objects.filter(o=>find(o)===root),movingSet=new Set(moving);
    if(moving.length>SLIDE_MAX_PARTS)return {reason:'trop de pièces liées ('+moving.length+')'};

    // Liaisons parallèles : celles qui retiennent l'ensemble (un seul bout dans l'ensemble) fixent les bornes ; un bout de chaque côté = boucle.
    const holders=[];
    for(const e of edges){
      if(!parallel(e))continue;
      const rodIn=movingSet.has(e.rodObject),holeIn=movingSet.has(e.holeObject);
      if(rodIn&&holeIn)return {reason:'les pièces forment une boucle : rien ne peut coulisser'};
      if(rodIn||holeIn)holders.push({e,rodIn});
    }
    if(!holders.length)return {reason:'aucune liaison coulissante'};

    // Bornes d'engagement : par couple de pièces, le recouvrement axe / trou reste ≥ SLIDE_KEEP_OVERLAP (enveloppe des liaisons du couple :
    // un axe qui quitte un trou en rejoint un autre de la même pièce).
    const pairs=new Map();
    holders.forEach(({e,rodIn})=>{
      const R=e.rodAlong,H=e.holeAlong,ov=Math.min(SLIDE_KEEP_OVERLAP,R[1]-R[0],H[1]-H[0]);
      const lo=rodIn?H[0]+ov-R[1]:R[0]+ov-H[1],hi=rodIn?H[1]-ov-R[0]:R[1]-ov-H[0];
      const k=e.rodObject.id+'|'+e.holeObject.id,p=pairs.get(k);
      if(!p)pairs.set(k,{lo,hi});else{p.lo=Math.min(p.lo,lo);p.hi=Math.max(p.hi,hi);}
    });
    let tmin=-SLIDE_RANGE,tmax=SLIDE_RANGE;
    pairs.forEach(p=>{tmin=Math.max(tmin,p.lo);tmax=Math.min(tmax,p.hi);});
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
    const contexts=new Map(moving.map(o=>[o,{...base,freeGround:true,obstacles:base.obstacles.filter(ob=>!movingSet.has(ob.object)&&!partners.get(o).has(ob.object))}]));
    const moveTo=t=>{moving.forEach(o=>{o.position.copy(start.get(o)).addScaledVector(dir,t);o.updateMatrixWorld(true);});};
    const blockedAt=t=>{
      moveTo(t);
      for(const o of moving){rejectReason='';if(collides(o,null,null,null,contexts.get(o)))return rejectReason||'collision';}
      return '';
    };
    const baseline=blockedAt(0);
    if(baseline){moveTo(0);return {reason:'la pièce est déjà en contact avec '+baseline};}

    // Distance libre dans un sens : pas de SLIDE_STEP puis dichotomie sur la dernière case franchie.
    const limit=(sign,max)=>{
      let free=0,hit=null;
      for(let t=SLIDE_STEP;t<=max+1e-6;t+=SLIDE_STEP){if(blockedAt(sign*t)){hit=t;break;}free=t;}
      if(hit===null){if(free<max-1e-6&&!blockedAt(sign*max))free=max;return free;}
      let lo=free,hi=hit;
      for(let i=0;i<6;i++){const mid=(lo+hi)/2;if(blockedAt(sign*mid))hi=mid;else lo=mid;}
      return lo;
    };
    const free={min:-limit(-1,-tmin),max:limit(1,tmax)};
    moveTo(0);
    return {objects:moving,start,dir,tmin:free.min,tmax:free.max,t:0,moveTo,point:point.clone(),main};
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
    if(plan.reason){console.info('[Glissement] '+object.userData.partName+' : '+plan.reason+'.');return false;}
    plan.sGrab=axisParam(slideRaycaster.ray,plan.point,plan.dir);
    plan.pointerId=event.pointerId;
    slideDrag=plan;
    lastCandidate=null;lastGhostState='';
    if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
    el.style.cursor='grabbing';
    window.addEventListener('pointermove',onSlideMove,true);
    window.addEventListener('pointerup',onSlideUp,true);
    window.addEventListener('pointercancel',onSlideUp,true);
    window.addEventListener('blur',onSlideUp);
    console.info('[Glissement] '+object.userData.partName+' + '+(plan.objects.length-1)+' pièce(s) liée(s) : course '+plan.tmin.toFixed(2)+' … '+plan.tmax.toFixed(2)+'.');
    return true;
  }

  function onSlideMove(event){
    const drag=slideDrag;if(!drag)return;
    const el=renderer.domElement,rect=el.getBoundingClientRect();
    slideRaycaster.setFromCamera(new THREE.Vector2(((event.clientX-rect.left)/rect.width)*2-1,-((event.clientY-rect.top)/rect.height)*2+1),cam);
    const s=axisParam(slideRaycaster.ray,drag.point,drag.dir);
    if(s===null||drag.sGrab===null){
      if(drag.sGrab===null&&s!==null)drag.sGrab=s;                     // l'axe n'était pas visible au départ : on prend le premier angle exploitable
      return;
    }
    const t=Math.max(drag.tmin,Math.min(drag.tmax,s-drag.sGrab));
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
  window.addEventListener('pointerdown',event=>{
    if(event.button!==1)return;
    if(beginSlide(event)||beginPivot(event)){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  window.addEventListener('mousedown',event=>{if(event.button===1&&(slideDrag||pivotDrag)){event.preventDefault();event.stopImmediatePropagation();}},true);
  window.addEventListener('auxclick',event=>{if(event.button===1&&(slideDrag||pivotDrag))event.preventDefault();},true);

  // ======================= Barre / pince : rotation et coulissement (molette) =======================
  // Une pièce accrochée à une barre (pince sur une poignée, poignée dans une pince : connecteurs « bar » / « clip ») a deux mouvements libres :
  //  · COULISSER le long de la barre, n'importe où sur sa longueur (pas forcément au centre) ;
  //  · TOURNER autour de la barre, comme un axe Technic dans son trou.
  // Clic molette maintenu sur la pièce, puis on bouge la souris : si le mouvement suit la direction de la barre à l'écran, la pièce coulisse ;
  // sinon elle tourne. Le défilement de la molette au-dessus de la pièce la fait tourner par crans de PIVOT_WHEEL_STEP.
  // Tout ce qui lui est rigidement lié suit. Le mouvement s'arrête au premier contact avec une autre pièce, le joueur, le relief ou une brique
  // du monde ; la pièce porteuse de la barre reste un obstacle (seul un « couloir » autour de la barre est libre, voir collides()).
  const PIVOT_STEP=Math.PI/36,PIVOT_RANGE=Math.PI,PIVOT_WHEEL_STEP=Math.PI/12,PIVOT_CORRIDOR=.6,PIVOT_MAX_PARTS=80;
  const PIVOT_DECIDE_PX=7,PIVOT_AXIS_COS=.7;   // seuil de décision (pixels) et cosinus minimal entre le geste et la barre à l'écran pour coulisser
  let pivotDrag=null;
  const _pv=new THREE.Vector3();

  // Accroches barre / pince entre pièces posées : {barObject, clipObject, bar, clip, dir, point, ends}
  function pivotEdgesOf(objects){
    const bars=[],clips=[];
    objects.forEach(object=>cachedConnectorRecords(object).forEach(r=>{
      const c=r.connector;
      if(c.type==='bar'&&c.role==='output')bars.push(r);
      else if(c.type==='clip'&&c.role==='input')clips.push(r);
    }));
    const edges=[],seen=new Set(),fmt=v=>Math.round(v*50);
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
  function planPivot(object,point){
    const objects=[...placed.values()].filter(o=>o.parent===scene&&!dynamicObjects.has(o)&&!activeDynamic.has(o));
    const edges=pivotEdgesOf(objects),mine=edges.filter(e=>e.barObject===object||e.clipObject===object);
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
    const isGrip=c=>c.type==='bar'||c.type==='clip';
    records.forEach(a=>forNearbyRecords(grid,a.position,b=>{
      if(a.object===b.object||isGrip(a.connector)&&isGrip(b.connector))return false;
      if(recordsLinked(a,b,LINK_FLOOR,LINK_PAD))join(a.object,b.object);
      return false;
    }));
    edges.forEach(e=>{if(!samePivotLine(line,e))join(e.barObject,e.clipObject);});
    slideEdgesOf(objects).forEach(e=>join(e.rodObject,e.holeObject));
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
    if(side.loop)return {reason:'les pièces forment une boucle : rien ne peut bouger'};
    if(!side.hosts.size)return {reason:'aucune accroche à une barre'};
    // Pièce cliquée rigidement liée à un grand ensemble (ex. une voiture) : si l'autre côté de la barre est une branche plus petite, c'est elle qui tourne.
    for(const hostRoot of new Set([...side.hosts].map(find))){
      if(hostRoot===side.root)continue;
      const alt=sideOf(hostRoot);
      if(!alt.loop&&alt.hosts.size&&alt.moving.length<side.moving.length)side=alt;
    }
    const {moving,movingSet,hosts,holders}=side;
    if(moving.length>PIVOT_MAX_PARTS)return {reason:'trop de pièces liées ('+moving.length+')'};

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
    let baseline=blockedAt('rotate',0);
    if(baseline){contexts=makeContexts(PIVOT_CORRIDOR*1.6);baseline=blockedAt('rotate',0);}
    if(baseline){contexts=makeContexts(0);baseline=blockedAt('rotate',0);}
    if(baseline){apply.rotate(0);return {reason:'la pièce est déjà en contact avec '+baseline};}
    const limit=(mode,sign,step,max)=>{
      let free=0,hit=null;
      for(let t=step;t<=max+1e-6;t+=step){if(blockedAt(mode,sign*t)){hit=t;break;}free=t;}
      if(hit===null){if(free<max-1e-6&&!blockedAt(mode,sign*max))free=max;return free;}
      let lo=free,hi=hit;
      for(let i=0;i<6;i++){const mid=(lo+hi)/2;if(blockedAt(mode,sign*mid))hi=mid;else lo=mid;}
      return lo;
    };
    const plan={objects:moving,dir:axisDir,pivot:pivotPoint,point:point.clone(),main,mode:null,t:0,tmin:0,tmax:0,
      apply:null,
      // Calcule la course du mode choisi (coûteux : une collision par pas), puis remet la pièce en place.
      prepare(mode){
        const step=mode==='rotate'?PIVOT_STEP:SLIDE_STEP,max=mode==='rotate'?[PIVOT_RANGE,PIVOT_RANGE]:[-slideMin,slideMax];
        plan.tmin=-limit(mode,-1,step,max[0]);plan.tmax=limit(mode,1,step,max[1]);
        plan.apply=apply[mode];plan.apply(0);plan.mode=mode;plan.t=0;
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
  // Le geste (dx, dy en pixels) suit-il la direction de la barre à l'écran ? Barre vue de bout : non (on tourne).
  function followsAxis(drag,dx,dy){
    const rect=renderer.domElement.getBoundingClientRect();
    const toPixels=p=>{const q=p.clone().project(cam);return [(q.x+1)/2*rect.width,(1-q.y)/2*rect.height];};
    const a=toPixels(drag.point),b=toPixels(drag.point.clone().add(drag.dir));
    const ax=b[0]-a[0],ay=b[1]-a[1],axisLength=Math.hypot(ax,ay),moveLength=Math.hypot(dx,dy);
    if(axisLength<6||moveLength<1e-6)return false;
    return Math.abs(dx*ax+dy*ay)/(axisLength*moveLength)>=PIVOT_AXIS_COS;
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
    if(plan.reason){console.info('[Barre] '+object.userData.partName+' : '+plan.reason+'.');return false;}
    plan.startX=event.clientX;plan.startY=event.clientY;plan.pointerId=event.pointerId;
    pivotDrag=plan;
    console.info('[Barre] '+object.userData.partName+' : '+plan.objects.length+' pièce(s) mobile(s) autour de la barre.');
    lastCandidate=null;lastGhostState='';
    if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
    el.style.cursor='grabbing';
    window.addEventListener('pointermove',onPivotMove,true);
    window.addEventListener('pointerup',onPivotUp,true);
    window.addEventListener('pointercancel',onPivotUp,true);
    window.addEventListener('blur',onPivotUp);
    buildHint('Barre : suis la barre pour coulisser, va en travers pour tourner',2500);
    return true;
  }
  function onPivotMove(event){
    const drag=pivotDrag;if(!drag)return;
    if(!drag.mode){
      // Décision : la direction du premier mouvement franc fixe le mode pour tout le geste.
      const dx=event.clientX-drag.startX,dy=event.clientY-drag.startY;
      if(Math.hypot(dx,dy)<PIVOT_DECIDE_PX)return;
      const mode=followsAxis(drag,dx,dy)?'slide':'rotate';
      drag.prepare(mode);
      const ray=clientRay(drag.startX,drag.startY);                        // références prises au point de départ : pas de saut
      if(mode==='slide')drag.sGrab=axisParam(ray,drag.point,drag.dir);
      else{drag.last=pivotAngle(ray,drag);drag.total=0;}
      buildHint(mode==='slide'?'Coulissement le long de la barre':'Rotation autour de la barre',1200);
      console.info('[Barre] '+(mode==='slide'?'coulissement':'rotation')+' : '+(mode==='slide'?drag.tmin.toFixed(2)+' … '+drag.tmax.toFixed(2)+' tenons':(drag.tmin*180/Math.PI).toFixed(0)+'° … '+(drag.tmax*180/Math.PI).toFixed(0)+'°'));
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
    t=Math.max(drag.tmin,Math.min(drag.tmax,t));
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

  // Molette (défilement) au-dessus d'une pièce accrochée à une barre : rotation par crans. Les autres pièces laissent la molette aux autres commandes.
  window.addEventListener('wheel',event=>{
    if(typeof build==='undefined'||!build||eyedropper||slideDrag||pivotDrag||event.ctrlKey||event.metaKey||!placed.size)return;
    const el=typeof renderer!=='undefined'&&renderer.domElement;
    if(!el||event.target!==el||!event.deltaY)return;
    const hit=(clientRay(event.clientX,event.clientY),pickPartHit(slideRaycaster));
    if(!hit)return;
    const object=rootPart(hit.object);
    if(!object||object.parent!==scene||!placed.has(object.userData.placementId))return;
    if(!(object.userData.partConnectors||[]).some(c=>c.type==='bar'||c.type==='clip'))return;     // vérification bon marché avant de planifier
    const brickHit=rayWorldBricks(slideRaycaster.ray,90),terrainHit=rayTerrain(slideRaycaster.ray,90);
    if((brickHit&&brickHit.t<hit.distance-.02)||(terrainHit&&terrainHit.t<hit.distance-.02))return;
    const plan=planPivot(object,hit.point);
    if(plan.reason)return;                                                                       // pas accrochée : la molette garde son rôle habituel
    event.preventDefault();event.stopImmediatePropagation();
    plan.prepare('rotate');
    const wanted=(event.deltaY>0?1:-1)*PIVOT_WHEEL_STEP,t=Math.max(plan.tmin,Math.min(plan.tmax,wanted));
    if(Math.abs(t)<1e-4){plan.apply(0);hintHoldUntil=performance.now()+1200;buildHint('Rotation bloquée par une autre pièce',1200);return;}
    plan.apply(t);commitPivot(plan);settleSoon(60);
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
      if(dist&&typeof Palette!=='undefined'&&Palette.isTransparent(COLORS[i]))continue;   // pipette : une couleur pleine hors palette ne devient jamais « transparente »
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
    if(key==='v'&&build&&!eyedropper){variantStep++;variantFlashUntil=performance.now()+2500;lastGhostState='';lastGhostUpdate=0;event.preventDefault();}
    if(key==='r'&&build&&!eyedropper){
      if((lastCandidate&&lastCandidate.candidate&&lastCandidate.candidate.slide)||(lastReport&&lastReport.slideMode&&Date.now()-lastReport.time<1500)){
        gripFlipStep^=1;
        buildHint('Axe / barre : '+(gripFlipStep?'à l\u2019envers':'à l\u2019endroit')+' · R pour inverser',1500);
      }else rollStep=(rollStep+1)&3;
      lastGhostState='';lastGhostUpdate=0;event.preventDefault();
    }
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

  window.BrickBuilder=Object.freeze({
    initialize,list,select,selectIndex,selectedPart,previewObject,
    getPlacedObjects(){return [...placed.values()];},
    getConnectedParts:connectedPartsOf,destroyConnected,
    isSliding(){return !!(slideDrag||pivotDrag);},
    getStaticGroundHeight:staticGroundHeight,
    refreshObjects,setDynamic,settle,impactParts,isDynamic:o=>!!o&&(dynamicObjects.has(o)||activeDynamic.has(o)),
    describeBody,getWorld:currentWorld,RigidBody,
    toggleEyedropper(){setEyedropper(!eyedropper);return eyedropper;},isEyedropper(){return eyedropper;},
    renderOptions,refreshOptions,updateGhost,updatePhysics,
    place,removeAt,serialize,addRemote,addRemoteBatch,preloadParts,updateRemote,removeRemote,prepareAssembly,cancelAssembly,clear,
    blocksPlayer,groundHeight,holdSettle,flushSettle,isRigidMatrix,
    setDebug(on){debugOn=!!on;lastLogged='';return debugOn;},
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
