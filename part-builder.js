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
  const fallingAssemblies=new Set();
  const remotePending=new Set(),remoteRemoved=new Set(),remoteLatest=new Map();
  const PHYSICS={gravity:26,maxFall:40,connectorTolerance:.22,supportTolerance:.06,maxLift:2.4,anchorTolerance:.3};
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

  function bakeModel(raw,analysis,entry){
    raw.updateMatrixWorld(true);

    const group=new THREE.Group();
    group.name='LDrawPart-'+entry.id;
    group.userData.partId=entry.id;

    // Fusion par matériau : un mesh LDraw par sous-fichier = des centaines d'appels de rendu (rendu + ombres)
    // et de raycasts par pièce. On regroupe tout par matériau (quelques meshes par pièce).
    const buckets=new Map();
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

    console.info('[Construction] '+entry.name+' : '+sourceMeshes+' meshes LDraw → '+group.children.length+' après fusion.');

    const connectors=analysis.connectors.map(c=>({
      ...c,
      position:toGamePoint(c.position).toArray(),
      axis:toGameDirection(c.axis).toArray(),
      up:toGameDirection(c.up).toArray(),
      radius:c.radius*LDRAW_SCALE,
      diameter:c.diameter*LDRAW_SCALE,
      depth:(c.depth||0)*LDRAW_SCALE
    }));

    const boxes=analysis.boxes.map(b=>{
      const box=new THREE.Box3(
        new THREE.Vector3(...b.min),
        new THREE.Vector3(...b.max)
      ).applyMatrix4(baseMatrix);

      return {min:box.min.toArray(),max:box.max.toArray()};
    });

    const summary={
      studs:connectors.filter(c=>c.type==='stud'&&c.role==='output').length,
      sockets:connectors.filter(c=>c.type==='socket'&&c.role==='input').length,
      bars:connectors.filter(c=>c.type==='bar'&&c.role==='output').length,
      clips:connectors.filter(c=>c.type==='clip'&&c.role==='input').length,
      wheelPins:connectors.filter(c=>c.type==='wpin'&&c.role==='output').length,
      wheelHoles:connectors.filter(c=>c.type==='whole'&&c.role==='input').length,
      tyres:connectors.filter(c=>c.type==='tyre').length,
      rims:connectors.filter(c=>c.type==='rim').length,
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

        if(isColor16(m)&&m.color)m.color.copy(lin(color));

        if(ghostMode){
          node.castShadow=false;
          m.transparent=true;
          m.opacity=.52;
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
      // Sous-fichiers LDraw manquants (assets/ldraw/…) : le maillage est alors presque vide et aucun tenon / creux n'est
      // détecté. Les connecteurs du catalogue masquaient ce problème (ex. 4 « barres » sur le Car Base) : on le signale.
      const sourceText=String(raw.userData&&raw.userData.ldrawSourceText||'');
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
    const added=declared.map((c,i)=>{
      const d=defaults[c.type],axis=c.axis||d.axis,radius=c.radius||d.radius;
      return {
        name:'catalog-'+c.type+'-'+i,face:'catalog',type:c.type,role:c.role||d.role,
        position:c.position.map(pick),axis,up:Math.abs(axis[1])>.5?[0,0,1]:[0,1,0],
        radius,diameter:radius*2,depth:c.depth===undefined?4:c.depth,confidence:1
      };
    });
    if(entry.connectorMode==='replace'){
      // "replace" remplace uniquement les familles explicitement décrites dans le catalogue.
      // Les autres familles restent détectées depuis le vrai maillage LDraw : par exemple
      // 30643 déclare ses quatre axes, mais ses tenons supérieurs et ses creux inférieurs
      // doivent continuer à être récupérés automatiquement depuis 30643.dat.
      const replacedTypes=new Set(added.map(c=>c.type));
      analysis.connectors=analysis.connectors.filter(c=>!replacedTypes.has(c.type));
      analysis.connectors.push(...added);
      return;
    }
    added.forEach(a=>{
      const same=analysis.connectors.some(c=>c.type===a.type&&c.role===a.role&&
        c.position.every((v,i)=>Math.abs(v-a.position[i])<.5)&&c.axis.every((v,i)=>Math.abs(v-a.axis[i])<1e-6));
      if(!same)analysis.connectors.push(a);
    });
  }

  function worldConnector(object,connector){
    object.updateMatrixWorld(true);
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
    object.updateMatrixWorld(true);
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

    if(!data){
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
      placedCollisionData.set(object,data);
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
    object.updateMatrixWorld(true);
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
  function recordsLinked(a,b,floor,pad){
    if(a.object===b.object||!BrickConnectors.canConnect(a.connector,b.connector))return false;
    if(a.axis.dot(b.axis)>-.72)return false;
    // connect() enfonce les deux connecteurs d'une profondeur commune : on tolère précisément cette profondeur.
    const insertion=Math.min(a.connector.depth||0,b.connector.depth||0);
    return a.position.distanceTo(b.position)<=Math.max(floor,insertion*1.35+pad);
  }
  function placedRecords(object){
    const data=placedDataFor(object);
    if(!data.records){data.records=connectorRecords(object);data.grid=recordGrid(data.records);data.recordMatrix=object.matrixWorld.elements.slice();}
    return data;
  }
  function hasPhysicalConnectorEngagement(obstacleObject,childRecords){
    const data=placedRecords(obstacleObject);
    // Un connecteur à plus de CONN_CELL de la pièce ne peut pas s'y emboîter : inutile de fouiller la grille.
    if(!data.linkBounds)data.linkBounds=data.bounds.clone().expandByScalar(CONN_CELL+.5);
    const zone=data.linkBounds;
    return childRecords.some(child=>zone.containsPoint(child.position)&&forNearbyRecords(data.grid,child.position,other=>recordsLinked(other,child,.28,.10)));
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

  function terrainHeightForBox(box,cache){
    const key=[
      box.min.x,box.min.z,
      box.max.x,box.max.z
    ].map(v=>Math.round(v*1000)).join('|');

    if(cache.has(key))return cache.get(key);

    const height=terrainTop(box.min.x,box.min.z,box.max.x,box.max.z);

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
      .filter(c=>c.type==='socket'&&c.role==='input')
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

    // Pneu : les boîtes de collision sont voxelisées par pas de 4 LDU et débordent donc de la vraie surface (jusqu'à 1 voxel de chaque côté).
    // Un pneu qui tourne dans un passage de roue, quelques LDU sous le garde-boue, était pris pour une collision : on rogne donc
    // ses boîtes (et celles des obstacles) d'une marge qui compense ce débordement. Le garde-boue ne peut être traversé que de ~3 LDU.
    const tyre=!!childConnector&&childConnector.type==='tyre';
    const marginSelf=tyre?tyreClearance():EPS,marginOther=tyre?tyreClearance()*.75:.015;

    // Autres pièces posées.
    let childRecords=null;
    const shrunkCandidates=[];
    for(const obstacle of context.obstacles){
      if(!candidateBounds.intersectsBox(obstacle.bounds))continue;
      // Un emboîtement compatible et réellement aligné est une liaison mécanique : les boîtes de collision
      // remplissent les creux, on ne rejette donc pas la pose à cause de la pièce qui la supporte.
      if(!childRecords)childRecords=connectorRecords(object);
      if(hasPhysicalConnectorEngagement(obstacle.object,childRecords))continue;
      for(let bi=0;bi<candidateBoxes.length;bi++){
        const box=candidateBoxes[bi];
        if(!box.intersectsBox(obstacle.bounds))continue;
        const shrunkBox=shrunkCandidates[bi]||(shrunkCandidates[bi]=shrink(box));
        for(const entry of nearbyObstacleBoxes(shrunkBox,obstacle.cells,obstacle.oversized)){
          if(!shrunkBox.intersectsBox(entry.shrunk))continue;
          // OBB contre OBB : exact quel que soit l'angle du modèle porteur (voir orientedBoxesIntersect).
          const exact=orientedBoxesIntersect(box,entry.box,marginSelf,marginOther);
          if(exact===null?!orientedBoxIntersectsAABB(entry.box,shrunkBox,.015):!exact)continue;
          if(jointAxis&&obstacle.object===parentObject){
            let penetration;
            if(exact===null){
              const size=shrunkBox.clone().intersect(entry.shrunk).getSize(new THREE.Vector3());
              penetration=Math.abs(jointAxis.x)*size.x+Math.abs(jointAxis.y)*size.y+Math.abs(jointAxis.z)*size.z;
            }else penetration=orientedOverlapAlong(box,entry.box,jointAxis,EPS,.015);
            if(penetration<=jointDepth)continue;
          }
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

  function pickTarget(){
    rc.setFromCamera(mouse,cam);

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
      if(Math.abs(n.y)<.5){
        const nearConnector=connectors.some(c=>new THREE.Vector3(...c.position).applyMatrix4(object.matrixWorld).distanceTo(hit.point)<.45);
        if(!nearConnector)return sideTarget(hit.point,n,'terrain');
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

  // Soulève une pièce posée sur le relief pour qu'elle repose sur la case la PLUS HAUTE de son empreinte
  // (avant, un 4x10 était refusé dès que le sol n'était pas plat).
  function liftAboveTerrain(ghostObject,context){
    let need=0;
    for(const box of worldBoxes(ghostObject)){
      need=Math.max(need,terrainHeightForBox(box,context.terrainCache)-box.min.y);
    }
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
  function chooseCandidate(target,ghostObject){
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
      parents=[worldConnector(target.object,target.connector)];
    }else{
      // Seuls les connecteurs de la face visée sont candidats. Sans ce filtre, la pose « brique branchée sous la base »
      // (dans le sol, donc toujours refusée) était plus proche du curseur que la pose « brique sur la base » et
      // épuisait la liste d'essais avant que la bonne ne soit testée.
      const records=target.connectors.map(c=>worldConnector(target.object,c.connector));
      const face=aimedFace(target,records,aim);
      let list=records;
      if(face){
        const facing=records.filter(r=>r.axis.dot(face)>.5);
        if(facing.length)list=facing;
        report.notes.push('face visée : '+face.toArray().map(v=>v.toFixed(2)).join(', ')+' → '+facing.length+' connecteur(s) de la cible sur cette face');
      }else report.notes.push('aucune face déterminée sur la cible');
      parents=list.sort((a,b)=>a.position.distanceToSquared(aim)-b.position.distanceToSquared(aim)).slice(0,32);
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
    const poses=[];
    parents.forEach(parent=>childConnectors.forEach(child=>{
      if(!BrickConnectors.canConnect(parent.connector,child))return;
      BrickConnectors.connect(target.object,parent.connector,ghostObject,child,turn);
      const up=UP.clone().transformDirection(ghostObject.matrixWorld);
      poses.push({
        parent:parent.connector,child,
        tilt:up.y>.9?0:up.y>-.2?1:2,                                  // 0 = à l'endroit, 1 = sur le côté, 2 = à l'envers
        distance:localCentre.clone().applyMatrix4(ghostObject.matrixWorld).distanceTo(aim)
          -(parent.connector.confidence||0)*.01-(child.confidence||0)*.01
      });
    }));
    report.poses=poses.length;
    if(!poses.length){
      const context=createCollisionContext();
      return fromFree(freePose(context));
    }

    // 2) …puis n'essayer que l'orientation la plus naturelle disponible, la pose la plus proche du curseur d'abord.
    const bestTilt=Math.min(...poses.map(p=>p.tilt));
    const ordered=poses.filter(p=>p.tilt===bestTilt).sort((a,b)=>a.distance-b.distance);
    const context=createCollisionContext();
    let firstBlocked=null;
    const poseStart=performance.now();
    let tried=0;
    for(const pose of ordered.slice(0,96)){
      // Garde-fou pour les pièces complexes : on a déjà un emboîtement « bloqué » à afficher et le budget est dépassé.
      if(firstBlocked&&tried>=POSE_MIN_TRIES&&performance.now()-poseStart>POSE_BUDGET_MS){report.notes.push('essais interrompus (budget de temps) après '+tried+' poses');break;}
      tried++;
      BrickConnectors.connect(target.object,pose.parent,ghostObject,pose.child,turn);
      if(onTerrain&&!liftAboveTerrain(ghostObject,context)){
        rejectReason='relief trop haut';
        if(report.tried.length<12)report.tried.push({parent:pose.parent.name,child:pose.child.name,reason:rejectReason});
        if(!firstBlocked)firstBlocked={parent:pose.parent,child:pose.child,reason:rejectReason,pos:ghostObject.position.clone(),quat:ghostObject.quaternion.clone()};
        continue;
      }
      rejectReason='';
      if(collides(ghostObject,target.object,pose.parent,pose.child,context)){
        if(report.tried.length<12)report.tried.push({parent:pose.parent.name,child:pose.child.name,reason:rejectReason||'collision'});
        if(!firstBlocked)firstBlocked={parent:pose.parent,child:pose.child,reason:rejectReason||'collision',pos:ghostObject.position.clone(),quat:ghostObject.quaternion.clone()};
        continue;
      }
      // Le tenon le plus proche du curseur est refusé : on ne « saute » pas vers un autre tenon plus loin (la pièce apparaissait
      // à côté de la croix visée). Une pose de repli n'est acceptée que si la pièce recouvre encore le point visé (une grande
      // pièce décalée d'un cran, par exemple) ; sinon la pose visée reste affichée en foncé, avec sa raison.
      if(firstBlocked&&!ghostCoversAim(ghostObject,aim)){
        if(report.notes.length<20)report.notes.push('pose écartée (ne recouvre plus la cible) : '+pose.parent.name+' ↔ '+pose.child.name);
        continue;
      }
      report.notes.push(ordered.length+' pose(s) essayée(s) au total, retenue : '+pose.parent.name+' ↔ '+pose.child.name);
      return finish({parent:pose.parent,child:pose.child,turn,collisionContext:context},'ok');
    }
    const free=freePose(context);
    if(free&&!free.blocked)return fromFree(free);
    // Rien de posable : on montre (en foncé) l'emboîtement le plus proche du curseur, c'est celui que le joueur visait.
    const blocked=firstBlocked||(free&&free.blocked?{parent:free.parent,child:free.child,reason:free.reason,free}:null);
    if(blocked&&blocked.pos){
      ghostObject.position.copy(blocked.pos);ghostObject.quaternion.copy(blocked.quat);ghostObject.scale.set(1,1,1);ghostObject.updateMatrixWorld(true);
      return finish({parent:blocked.parent,child:blocked.child,turn,blocked:true,reason:blocked.reason,collisionContext:context},'blocked',blocked.reason);
    }
    return fromFree(free);
  }

  // Pose libre sur une face supérieure : utile pour les tuiles, pièces lisses et éléments
  // dont la face de contact ne possède pas de connecteur détectable. La grille reste alignée
  // sur les tenons LEGO et la collision conserve le contrôle des chevauchements.
  function freeSurfacePose(target,ghostObject,aim,turn,context){
    if(!target||target.kind!=='part'||!target.hit||!target.hit.face)return null;
    const normal=target.hit.face.normal.clone()
      .transformDirection(target.hit.object.matrixWorld).normalize();
    if(normal.y<.65)return null;

    ghostObject.position.set(0,0,0);
    ghostObject.quaternion.setFromAxisAngle(UP,(turn%4)*Math.PI/2);
    ghostObject.scale.set(1,1,1);
    ghostObject.updateMatrixWorld(true);

    const initial=boundsOf(worldBoxes(ghostObject));
    if(initial.isEmpty())return null;
    const size=initial.getSize(new THREE.Vector3());
    const centre=initial.getCenter(new THREE.Vector3());
    const snap=(value,extent)=>Math.round(extent)%2?Math.floor(value)+.5:Math.round(value);

    // Niveau : dessus du CORPS de la pièce visée sous le point (les boîtes n'incluent pas les tenons). Viser un tenon
    // donnait aim.y = sommet du tenon, donc une pièce suspendue 1,7 mm au-dessus de la surface.
    let surface=aim.y;
    for(const box of placedDataFor(target.object).boxes){
      if(aim.x>=box.min.x-.01&&aim.x<=box.max.x+.01&&aim.z>=box.min.z-.01&&aim.z<=box.max.z+.01&&box.max.y<=aim.y+.05&&box.max.y>surface-.5&&(surface===aim.y||box.max.y>surface))surface=box.max.y;
    }
    ghostObject.position.set(
      snap(aim.x,size.x)-centre.x,
      surface-initial.min.y,
      snap(aim.z,size.z)-centre.z
    );
    ghostObject.updateMatrixWorld(true);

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
    const snap=(value,extent)=>Math.round(extent)%2?Math.floor(value)+.5:Math.round(value);
    // Cible virtuelle (relief, dessus ou flanc d'une brique du monde) : on s'aligne sur son tenon et son niveau.
    const anchored=target&&target.object&&target.object.userData.terrainAnchor;
    const ref=anchored?target.object.position:aim;
    ghostObject.position.set(snap(ref.x,size.x)-centre.x,0,snap(ref.z,size.z)-centre.z);
    ghostObject.updateMatrixWorld(true);
    const placedBounds=boundsOf(worldBoxes(ghostObject));
    const ground=terrainTop(placedBounds.min.x,placedBounds.min.z,placedBounds.max.x,placedBounds.max.z);
    ghostObject.position.y+=Math.max(ground,anchored?target.object.position.y:0)-placedBounds.min.y;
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

  function updateGhostImpl(){
    const state=[
      build,selectedId,COLORS[color],rot,placementRevision,
      mouse.x.toFixed(3),mouse.y.toFixed(3),
      cam.position.x.toFixed(3),cam.position.y.toFixed(3),cam.position.z.toFixed(3),
      cam.quaternion.x.toFixed(4),cam.quaternion.y.toFixed(4),
      cam.quaternion.z.toFixed(4),cam.quaternion.w.toFixed(4),
      cam.fov,cam.aspect,
      pl.x.toFixed(3),pl.y.toFixed(3),pl.z.toFixed(3)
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
      if(ghost)ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
      lastCandidate=null;
      return;
    }

    const target=pickTarget();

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

    const candidate=chooseCandidate(target,ghost);

    if(!candidate){
      ghost.visible=false;assemblyGhosts.forEach(e=>e.object.visible=false);
      lastCandidate=null;
      if(debugOn){const text='aucune pose possible (dernier refus : '+(rejectReason||'aucun')+', cible : '+target.kind+')';if(text!==lastLogged){lastLogged=text;console.info('[Construction] '+text);}}
      return;
    }

    ghost.visible=true;
    if(candidate.blocked){
      // Placement possible en théorie, empêché par un obstacle : fantôme foncé, rien n'est posable.
      tintGhost(ghost,true);
      lastCandidate=null;
      applyAssemblyGhosts();
      assemblyGhosts.forEach(entry=>tintGhost(entry.object,true));
      if(debugOn){const text='pose bloquée ('+candidate.reason+')';if(text!==lastLogged){lastLogged=text;console.info('[Construction] '+text);}}
      return;
    }
    tintGhost(ghost,false);
    assemblyGhosts.forEach(entry=>tintGhost(entry.object,false));
    lastCandidate={
      target,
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
      if(a.object!==b.object&&recordsLinked(a,b,PHYSICS.connectorTolerance,.055)){
        const ra=find(a.object),rb=find(b.object);
        if(ra!==rb)parent.set(ra,rb);
      }
      return false;
    }));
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
      if(box.max.y<=y+SUPPORT_MARGIN&&box.max.y>floor&&x>=box.min.x&&x<=box.max.x&&z>=box.min.z&&z<=box.max.z)floor=box.max.y;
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
      const i0=Math.floor(x-margin+HALF),i1=Math.floor(x+margin+HALF),j0=Math.floor(z-margin+HALF),j1=Math.floor(z+margin+HALF);
      for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){
        const level=cellL(i,j);if(!(level>=1))continue;
        tb.min.x=i-HALF;tb.min.y=-50;tb.min.z=j-HALF;tb.max.x=i+1-HALF;tb.max.y=level*P;tb.max.z=j+1-HALF;
        RigidBody.boxContact(tb,x,y,z,margin,best);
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


  function place(){
    if(pendingAssembly&&lastCandidate&&ghost&&ghost.visible){
      if(placed.size+pendingAssembly.length>MAX_PIECES)return false;
      {
        // Revalidation complète (le joueur a pu bouger) : toutes les pièces, pas seulement la première.
        const context=createCollisionContext(),pose=lastCandidate;
        context.freeGround=!!pose.candidate.free||!!pose.candidate.lifted;   // remonté : il ne repose plus sur le tenon visé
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
      Promise.all(specs.map(spec=>addRemote(spec,{allowDuplicate:true}))).then(results=>{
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
    collisionContext.freeGround=!!candidate.free;

    // Le joueur peut avoir bougé depuis la dernière prévisualisation.
    collisionContext.playerBox.set(
      new THREE.Vector3(pl.x-.48,pl.y,pl.z-.48),
      new THREE.Vector3(pl.x+.48,pl.y+playerHeight()-.1,pl.z+.48)
    );

    if(collides(object,target.object,candidate.parent,candidate.child,collisionContext)){
      console.warn('[Construction] pose refusée : '+(rejectReason||'collision')+' ('+object.userData.partName+')');   // visible sans activer le mode debug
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
    return clonePart(await loadPart(id),colorHex,false);
  }

  window.BrickBuilder=Object.freeze({
    initialize,list,select,selectIndex,selectedPart,previewObject,
    getPlacedObjects(){return [...placed.values()];},
    getConnectedParts:connectedPartsOf,
    getStaticGroundHeight:staticGroundHeight,
    refreshObjects,setDynamic,settle,
    describeBody,getWorld:currentWorld,RigidBody,
    renderOptions,refreshOptions,updateGhost,updatePhysics,
    place,removeAt,serialize,addRemote,updateRemote,removeRemote,prepareAssembly,cancelAssembly,clear,
    blocksPlayer,groundHeight,holdSettle,isRigidMatrix,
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
