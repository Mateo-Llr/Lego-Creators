// Conduite des véhicules LEGO construits par le joueur.
// Les pièces reliées entre elles (connecteurs) sont regroupées temporairement en un châssis ; les roues (jante + pneu)
// tournent sur leurs pivots. Le châssis est un vrai corps rigide (masse, inertie, collisions 3D avec le relief, les briques
// et les pièces posées) ; chaque roue est un « raycast » : suspension à ressort amorti + adhérence du pneu (frottement
// longitudinal et latéral borné par le cercle d'adhérence). Le véhicule tangue, penche dans les virages, dérape, saute
// les rampes, peut se retourner et garde son élan quand le joueur en descend. À la sortie, les pièces retournent dans le
// système de pose (et tombent si elles ne sont plus soutenues).
(()=>{
  'use strict';

  // Quelles pièces sont des roues / des volants : fiches de données dans part-traits.js (window.PartTraits), à charger avant ce
  // fichier. Pour déclarer une nouvelle roue, on n'édite plus ce fichier : voir l'en-tête de part-traits.js.
  if(!window.PartTraits)console.warn('[Véhicule] part-traits.js absent : seules les roues détectées automatiquement (jante à trou de roue) et aucun volant seront reconnus. Charger part-traits.js avant vehicle.js.');
  const traitsOf=o=>window.PartTraits?PartTraits.get(o):{};
  const UPV=new THREE.Vector3(0,1,0);
  // Réglages (unités = tenons, secondes ; la gravité du monde est 26).
  const TUNE={
    sag:.2,              // affaissement au repos : le véhicule retrouve sa pose de construction
    up:.45,              // course de compression au-delà de la pose de construction (une marche de terrain = 0,4 : la suspension l'absorbe)
    down:.35,            // course de détente (roue qui pend en l'air)
    damping:.75,         // taux d'amortissement de la suspension (1 = critique)
    engine:24,           // accélération maxi (u/s²)
    engineReverse:12,
    topSpeed:28,topReverse:10,   // le joueur court à 11 : une voiture est désormais bien plus rapide (avant : 13)
    brake:34,            // freinage (u/s²), borné par l'adhérence
    coast:1.5,           // résistance au roulement quand on lâche l'accélérateur
    hold:22,             // frein de parking à l'arrêt
    grip:1.25,           // adhérence des pneus (coefficient de frottement)
    lateralRelax:.6,     // fraction du glissement latéral annulée à chaque sous-pas (évite les oscillations)
    roll:.8,             // 0 = forces de pneu appliquées au sol (le véhicule se renverse très vite), 1 = à la hauteur du centre de masse
    maxSteer:.5,
    flipTime:1.6         // temps retourné et immobile avant la remise sur roues
  };
  const state={root:null,objects:[],wheels:[],seat:null,forward:new THREE.Vector3(0,0,1),heading0:0,
    body:null,comLocal:new THREE.Vector3(),world:null,fwdLocal:[0,0,1],driverSitting:false,
    input:{forward:false,reverse:false},steer:0,steerAngle:0,wheelbase:3.2,driving:false,flipped:0,spinRate:0};
  const hint=document.getElementById('vehicleHint');
  const boxOf=o=>{o.updateWorldMatrix(true,true);return new THREE.Box3().setFromObject(o);};
  const centerOf=o=>boxOf(o).getCenter(new THREE.Vector3());
  const connectorsOf=o=>(o&&o.userData&&o.userData.partConnectors)||[];
  // Pièce de forme discoïde (une dimension nettement plus petite que les deux autres, qui sont presque égales).
  function isDiscShaped(o){
    const box=new THREE.Box3().makeEmpty();
    (o.userData.partBoxes||[]).forEach(b=>box.union(new THREE.Box3(new THREE.Vector3(...b.min),new THREE.Vector3(...b.max))));
    if(box.isEmpty())return false;
    const d=box.getSize(new THREE.Vector3()).toArray().sort((a,b)=>a-b);
    return d[2]>.6&&d[2]-d[1]<=.25*d[2]&&d[0]<=.8*d[1];
  }
  // Roue : d'abord la fiche de la pièce (trait « wheel », true ou false : elle fait foi), sinon détection automatique d'une
  // pièce discoïde qui porte un trou de roue (jante à encoche).
  function isWheelPart(o){
    const declared=traitsOf(o).wheel;
    if(declared!==undefined)return !!declared;
    return connectorsOf(o).some(c=>c.type==='whole'&&c.role==='input')&&isDiscShaped(o);
  }
  const isSteeringPart=o=>!!traitsOf(o).steering;
  // Axe de rotation d'une roue, dans le repère local de la pièce (0 = X, 1 = Y, 2 = Z ; les axes du jeu sont ceux de LDraw, aux signes près).
  // 1) la fiche le déclare : {wheel:{axis:[0,0,1]}} (coordonnées LDraw de la pièce) ; 2) sinon la plus petite dimension, ce qui suppose une
  // roue plus étroite que large. Une jante « 8 x 8 » (largeur = diamètre) rend cette règle ambiguë : on le signale pour qu'elle soit déclarée.
  const warnedAxis=new Set();
  function wheelAxisIndex(o,dims){
    const declared=traitsOf(o).wheel,axis=declared&&declared.axis;
    if(Array.isArray(axis)&&axis.length===3){const a=axis.map(v=>Math.abs(Number(v))||0);return a.indexOf(Math.max(...a));}
    const sorted=dims.slice().sort((a,b)=>a-b),id=String(o.userData&&o.userData.partId||'');
    if(sorted[1]<sorted[0]*1.25&&!warnedAxis.has(id)){
      warnedAxis.add(id);
      console.warn('[Véhicule] axe de roue ambigu pour '+id+' (dimensions '+dims.map(v=>v.toFixed(2)).join(' × ')+') : la roue risque de tourner autour du mauvais axe. Déclarer dans part-traits.js : \''+id+'\':{wheel:{axis:[x,y,z]}} (axe de la jante dans le fichier .dat).');
    }
    return dims.indexOf(sorted[0]);
  }
  // Pièce capable de tenir une roue (châssis, essieu, plaque à pions) : elle porte au moins un pion de roue. Aucun châssis
  // particulier n'est exigé : n'importe quel assemblage de telles pièces, ou même des roues seules reliées, suffit.
  const isWheelHolder=o=>connectorsOf(o).some(c=>c.type==='wpin'&&c.role==='output');
  function message(text,show=true){if(!hint)return;hint.textContent=text;hint.hidden=!show;}
  function getPlaced(){return window.BrickBuilder&&BrickBuilder.getPlacedObjects?BrickBuilder.getPlacedObjects():[];}

  // petits outils vectoriels sur tableaux [x,y,z]
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const norm=a=>{const l=Math.hypot(a[0],a[1],a[2])||1;return [a[0]/l,a[1]/l,a[2]/l];};
  const clamp=(v,lo,hi)=>v<lo?lo:v>hi?hi:v;
  function rotateAbout(axis,v,angle){            // Rodrigues
    const c=Math.cos(angle),s=Math.sin(angle),d=dot(axis,v)*(1-c),x=cross(axis,v);
    return [v[0]*c+x[0]*s+axis[0]*d,v[1]*c+x[1]*s+axis[1]*d,v[2]*c+x[2]*s+axis[2]*d];
  }

  // Le véhicule = toutes les pièces reliées au volant par des connecteurs (+ les roues posées contre un essieu
  // sans être reliées : un pneu sur sa jante, par exemple).
  function makeCandidate(steering,all){
    const origin=centerOf(steering);
    let members=window.BrickBuilder&&BrickBuilder.getConnectedParts?BrickBuilder.getConnectedParts(steering).slice():null;
    if(!members||members.length<2)members=all.filter(o=>centerOf(o).distanceTo(origin)<12);
    members=members.filter(o=>o.parent===scene);
    const wheelCenters=members.filter(isWheelPart).map(centerOf);
    all.forEach(o=>{
      if(members.includes(o)||o.parent!==scene||!isWheelPart(o))return;
      const c=centerOf(o);
      if(wheelCenters.some(w=>w.distanceTo(c)<1.2)){members.push(o);wheelCenters.push(c);}
    });
    const wheels=members.filter(isWheelPart);
    return {steering,origin,members,wheels,virtual:!isSteeringPart(steering)};
  }

  // Regroupe jante + pneu (centres quasi confondus) en une seule roue.
  function clusterWheels(objects){
    const clusters=[];
    objects.forEach(o=>{
      const c=centerOf(o);
      const found=clusters.find(cl=>cl.centers.some(p=>p.distanceTo(c)<.6));
      if(found){found.objects.push(o);found.centers.push(c);}
      else clusters.push({objects:[o],centers:[c]});
    });
    return clusters;
  }

  function buildVehicle(candidate){
    const members=candidate.members.filter(o=>o.parent===scene);
    const bounds=new THREE.Box3();members.forEach(o=>bounds.union(boxOf(o)));
    const pivotOrigin=bounds.isEmpty()?candidate.origin.clone():bounds.getCenter(new THREE.Vector3());
    const steeringBox=boxOf(candidate.steering),steeringCenter=steeringBox.getCenter(new THREE.Vector3());
    const wheelClusters=clusterWheels(members.filter(isWheelPart));
    if(wheelClusters.length<2)return false;
    if(!window.BrickBuilder||!BrickBuilder.describeBody||!BrickBuilder.getWorld||!BrickBuilder.RigidBody)return false;

    // Description physique AVANT de déplacer les pièces : masse, centre de masse, inertie, points de contact du châssis (sans les roues).
    const wheelObjects=new Set();wheelClusters.forEach(cl=>cl.objects.forEach(o=>wheelObjects.add(o)));
    const description=BrickBuilder.describeBody(members,members.filter(o=>!wheelObjects.has(o)));

    const root=new THREE.Group();root.name='BrickWorldVehicle';root.userData.isVehicle=true;root.position.copy(pivotOrigin);scene.add(root);
    scene.updateMatrixWorld(true);
    members.forEach(o=>root.attach(o));
    root.updateMatrixWorld(true);

    // Roues : axe = plus petite dimension de la boîte, rayon = demi-diamètre moyen des deux autres.
    const wheelData=[];
    wheelClusters.forEach(cl=>{
      // Mesure chaque pièce dans SON repère local, puis transforme ses coins dans le repère du châssis.
      // Ne jamais passer par une AABB monde : une roue diagonale devient sinon artificiellement épaisse
      // et son axe est confondu avec un axe X/Z global.
      const b=new THREE.Box3().makeEmpty(),rootInverse=root.matrixWorld.clone().invert();
      const axleVectors=[],centers=[],radialSizes=[],axleWidths=[];
      cl.objects.forEach(o=>{
        o.updateMatrixWorld(true);
        const objectToRoot=rootInverse.clone().multiply(o.matrixWorld);
        const localBox=new THREE.Box3().makeEmpty();
        (o.userData.partBoxes||[]).forEach(partBox=>localBox.union(new THREE.Box3(
          new THREE.Vector3(...partBox.min),new THREE.Vector3(...partBox.max))));
        if(localBox.isEmpty()&&o.geometry){
          if(!o.geometry.boundingBox)o.geometry.computeBoundingBox();
          if(o.geometry.boundingBox)localBox.copy(o.geometry.boundingBox);
        }
        if(localBox.isEmpty())return;
        const dims=localBox.getSize(new THREE.Vector3()),axisIndex=wheelAxisIndex(o,[dims.x,dims.y,dims.z]);
        const localAxis=new THREE.Vector3(axisIndex===0?1:0,axisIndex===1?1:0,axisIndex===2?1:0);
        const axis=localAxis.transformDirection(objectToRoot);
        if(axis.y<0)axis.negate();
        axleVectors.push(axis);
        axleWidths.push([dims.x,dims.y,dims.z][axisIndex]);
        const radial=[dims.x,dims.y,dims.z].filter((_,i)=>i!==axisIndex);
        radialSizes.push(radial);
        const center=localBox.getCenter(new THREE.Vector3()).applyMatrix4(objectToRoot);
        centers.push(center);
        for(let ix=0;ix<2;ix++)for(let iy=0;iy<2;iy++)for(let iz=0;iz<2;iz++){
          b.expandByPoint(new THREE.Vector3(ix?localBox.max.x:localBox.min.x,iy?localBox.max.y:localBox.min.y,iz?localBox.max.z:localBox.min.z).applyMatrix4(objectToRoot));
        }
      });
      if(b.isEmpty())return;
      const center=centers.reduce((sum,v)=>sum.add(v),new THREE.Vector3()).multiplyScalar(1/Math.max(1,centers.length));
      const localCenter=center.clone();
      let axis=new THREE.Vector3();
      axleVectors.forEach(v=>{if(axis.lengthSq()&&axis.dot(v)<0)v.negate();axis.add(v);});
      if(axis.lengthSq()<1e-8)axis.set(1,0,0);else axis.normalize();
      // Les dimensions radiales sont prises dans les géométries avant rotation, donc restent stables en diagonale.
      // Rayon extérieur = celui de la plus grande pièce du groupe (le pneu, pas la jante) : une moyenne jante/pneu enfonçait le pneu
      // dans le sol. Les boîtes de collision sont voxelisées et débordent un peu : la fiche peut donc imposer le rayon exact,
      // {wheel:{radius:18}} (en LDU, rayon extérieur lu dans le .dat).
      const declaredRadii=cl.objects.map(o=>{const w=traitsOf(o).wheel,r=w&&Number(w.radius);return r>0&&typeof LDRAW_SCALE!=='undefined'?r*LDRAW_SCALE:0;}).filter(r=>r>0);
      const measuredRadii=radialSizes.map(r=>(r[0]+r[1])*.25);
      const radius=Math.max(.18,declaredRadii.length?Math.max(...declaredRadii):measuredRadii.length?Math.max(...measuredRadii):.5);
      const steerPivot=new THREE.Group();steerPivot.name='WheelSteerPivot';steerPivot.position.copy(localCenter);root.add(steerPivot);
      const spinPivot=new THREE.Group();spinPivot.name='WheelSpinPivot';steerPivot.add(spinPivot);
      cl.objects.forEach(o=>spinPivot.attach(o));
      wheelData.push({steerPivot,spinPivot,axis,radius,width:axleWidths.reduce((a,v)=>a+v,0)/Math.max(1,axleWidths.length),localCenter:localCenter.clone(),
        offset:0,visualOffset:0,load:0,rolling:0,grounded:false});
    });
    root.updateMatrixWorld(true);

    // Avant du véhicule : perpendiculaire à l'essieu. Le volant est devant le conducteur, donc plutôt vers l'avant :
    // on oriente l'avant du côté où se trouve le volant par rapport au centre des roues.
    const horizontal=wheelData.find(w=>Math.abs(w.axis.y)<.5);
    const axle=horizontal?horizontal.axis.clone():new THREE.Vector3(1,0,0);
    let forward=new THREE.Vector3().crossVectors(UPV,axle).normalize();
    const wheelCentroid=wheelData.reduce((s,w)=>s.add(w.localCenter),new THREE.Vector3()).multiplyScalar(1/wheelData.length);
    const steerLocal=root.worldToLocal(steeringCenter.clone());
    const side=steerLocal.clone().sub(wheelCentroid).dot(forward);
    if(candidate.virtual){
      // Pas de volant : l'avant est le sens dans lequel le joueur regarde (axe des roues ⟂ à ce sens).
      const view=typeof yaw==='number'?new THREE.Vector3(-Math.sin(yaw),0,-Math.cos(yaw)):new THREE.Vector3(0,0,1);
      if(forward.dot(view)<0)forward.negate();
    }else if(side<-.15)forward.negate();
    else if(Math.abs(side)<=.15&&forward.z<0)forward.negate();
    state.forward.copy(forward);
    state.heading0=Math.atan2(forward.x,forward.z);
    state.fwdLocal=[forward.x,forward.y,forward.z];

    const along=wheelData.map(w=>w.localCenter.dot(forward));
    const median=(Math.min(...along)+Math.max(...along))*.5;
    wheelData.forEach((w,i)=>w.isFront=along[i]>=median);
    state.wheelbase=Math.max(1.5,Math.max(...along)-Math.min(...along));
    // Sens de rotation des roues : roule vers l'avant ⇔ rotation autour de (haut × avant).
    const rollAxis=new THREE.Vector3().crossVectors(UPV,forward);
    wheelData.forEach(w=>{w.spinSign=w.axis.dot(rollAxis)>=0?1:-1;});

    // Siège : légèrement derrière et sous le volant.
    if(candidate.virtual){
      const rootInv=root.matrixWorld.clone().invert(),body=new THREE.Box3().makeEmpty();
      members.forEach(o=>{if(!wheelObjects.has(o)){const wb=boxOf(o);for(let ix=0;ix<2;ix++)for(let iy=0;iy<2;iy++)for(let iz=0;iz<2;iz++)
        body.expandByPoint(new THREE.Vector3(ix?wb.max.x:wb.min.x,iy?wb.max.y:wb.min.y,iz?wb.max.z:wb.min.z).applyMatrix4(rootInv));}});
      const top=body.isEmpty()?wheelCentroid.y+.4:body.max.y;
      state.seat=new THREE.Vector3(wheelCentroid.x,top+.2,wheelCentroid.z);
    }else state.seat=steerLocal.clone()
      .addScaledVector(UPV,-Math.max(.05,(steeringBox.max.y-steeringBox.min.y)*.45))
      .addScaledVector(forward,-.85);
    // Mesure les obstacles réellement au-dessus de la zone de la tête, pas la hauteur globale
    // du véhicule : un volant placé devant le conducteur ne doit pas forcer une pose assise.
    const rootInverse=root.matrixWorld.clone().invert();let overhead=Infinity;
    members.forEach(o=>{const wb=boxOf(o),local=new THREE.Box3().makeEmpty();
      for(let ix=0;ix<2;ix++)for(let iy=0;iy<2;iy++)for(let iz=0;iz<2;iz++)local.expandByPoint(new THREE.Vector3(ix?wb.max.x:wb.min.x,iy?wb.max.y:wb.min.y,iz?wb.max.z:wb.min.z).applyMatrix4(rootInverse));
      if(local.max.y>state.seat.y+.65&&Math.abs(local.getCenter(new THREE.Vector3()).x-state.seat.x)<.48&&Math.abs(local.getCenter(new THREE.Vector3()).z-state.seat.z)<.48){
        overhead=Math.min(overhead,Math.max(state.seat.y,local.min.y));
      }
    });
    const driverHeight=window.getCharacterDimensions?window.getCharacterDimensions().height:4.9;
    state.driverSitting=overhead-state.seat.y<driverHeight-.2;

    // ----- Corps rigide : repère du corps = repère local du groupe, origine au centre de masse -----
    const com=description.com;
    state.comLocal.copy(root.worldToLocal(com.clone()));
    const points=description.points.map(p=>p.slice());
    // Roues à axe horizontal = roues motrices / suspendues. Elles apportent aussi quelques points de collision
    // à hauteur du moyeu (avant, arrière, côtés) : un obstacle plus haut que la roue arrête le véhicule.
    const physical=wheelData.filter(w=>Math.abs(w.axis.y)<.5);
    if(physical.length<2){                                   // aucune suspension possible : on défait le regroupement
      members.forEach(o=>scene.attach(o));scene.remove(root);
      return false;
    }
    physical.forEach(w=>{
      const hub=[w.localCenter.x-state.comLocal.x,w.localCenter.y-state.comLocal.y,w.localCenter.z-state.comLocal.z];
      const f=[forward.x,forward.y,forward.z],a=[w.axis.x,w.axis.y,w.axis.z],r=w.radius,hw=w.width/2;
      const hy=hub[1]-.3*r;
      [[f,r],[f,-r],[a,hw],[a,-hw]].forEach(([d,len])=>points.push([hub[0]+d[0]*len,hy+d[1]*len,hub[2]+d[2]*len]));
      w.hardRel=[hub[0],hub[1]+TUNE.up,hub[2]];          // point d'attache de la suspension, tout en haut de sa course
      w.axisLocal=[a[0],a[1],a[2]];
    });
    state.physical=physical;
    state.body=BrickBuilder.RigidBody.create({
      position:[com.x,com.y,com.z],mass:description.mass,inertia:description.inertia,points,
      friction:.45,restitution:.1,noSleep:true
    });

    state.root=root;state.objects=members;state.wheels=wheelData;state.steer=0;state.steerAngle=0;state.flipped=0;state.spinRate=0;
    if(window.BrickBuilder&&BrickBuilder.setDynamic)BrickBuilder.setDynamic(members,true);
    // Volume englobant du châssis (repère local) : sert aux PNJ pour savoir s'ils sont touchés (voir getHazards).
    const hitInv=root.matrixWorld.clone().invert(),hitBox=new THREE.Box3().makeEmpty();
    members.forEach(o=>{const wb=boxOf(o);for(let ix=0;ix<2;ix++)for(let iy=0;iy<2;iy++)for(let iz=0;iz<2;iz++)
      hitBox.expandByPoint(new THREE.Vector3(ix?wb.max.x:wb.min.x,iy?wb.max.y:wb.min.y,iz?wb.max.z:wb.min.z).applyMatrix4(hitInv));});
    state.hitBox=hitBox;
    state.world=smoothWorld(BrickBuilder.getWorld());
    return true;
  }

  // Le volant n'est plus obligatoire : s'il y en a un à portée, il sert de poste de conduite (comportement d'origine) ; sinon
  // on prend le groupe de pièces reliées le plus proche du joueur, du moment qu'il porte au moins deux roues.
  function findVehicle(){
    const all=getPlaced();
    const here=new THREE.Vector3(pl.x,pl.y,pl.z);
    let best=null,bestDistance=Infinity;
    all.filter(isSteeringPart).forEach(steering=>{
      const distance=centerOf(steering).distanceTo(here);
      if(distance<bestDistance){best=steering;bestDistance=distance;}
    });
    let candidate=null;
    if(best&&bestDistance<=5)candidate=makeCandidate(best,all);
    if(!candidate||candidate.wheels.length<2){
      // Sans volant (ou volant sans roues) : pièces à portée, la plus proche d'abord ; on retient la première dont le groupe a 2 roues.
      const near=all.filter(o=>o.parent===scene).map(o=>({o,d:boxOf(o).distanceToPoint(here)})).filter(e=>e.d<=4).sort((x,y)=>x.d-y.d);
      const tried=new Set();let found=null;
      for(const {o} of near.slice(0,40)){
        if(tried.has(o))continue;
        const c=makeCandidate(o,all);c.virtual=true;c.members.forEach(m=>tried.add(m));
        if(c.wheels.length>=2){found=c;break;}
      }
      if(found)candidate=found;
      else if(!near.length&&!best){message('Approche-toi du véhicule pour prendre le contrôle (E).');return null;}
      else if(best&&bestDistance>5&&!near.length){message('Approche-toi du véhicule pour prendre le contrôle (E).');return null;}
    }
    if(!candidate||candidate.wheels.length<2){message('Le véhicule doit avoir au moins deux roues reliées entre elles (jante à trou de roue + pion de roue, ou 30285.dat + pneu 30391.dat).');return null;}
    if(!buildVehicle(candidate)){message('Impossible de regrouper les pièces du véhicule. Vérifie leurs connexions.');return null;}
    return state.root;
  }

  const worldForward=()=>BrickBuilder.RigidBody.mulMV(state.body.R,state.fwdLocal);

  function enter(){
    if(state.driving)return true;
    if(!state.root&&!findVehicle())return false;
    state.driving=true;state.steer=0;state.steerAngle=0;
    // L'entrée en conduite ne doit pas écraser le cap de caméra du joueur.
    // Le personnage et les roues suivent le repère local du véhicule ; la caméra garde son yaw/pitch.
    dist=Math.min(dist,13);
    message('Conduite : Z avancer · S reculer · Q/D tourner · E descendre');
    return true;
  }

  function exit(){
    if(!state.driving)return false;
    const root=state.root,objects=state.objects,body=state.body;
    state.driving=false;state.steer=0;
    syncRoot();
    root.updateMatrixWorld(true);
    // Réinitialise les transformations ANIMÉES avant de détacher les pièces.
    // Les rotations de braquage et de roulement sont des poses temporaires : elles ne doivent
    // jamais devenir la nouvelle orientation de référence lors d'une prochaine entrée.
    // L'orientation du châssis (root) est, elle, conservée : le véhicule garde bien sa pose physique.
    state.wheels.forEach(w=>{
      w.steerPivot.rotation.set(0,0,0);
      w.steerPivot.position.copy(w.localCenter);
      w.spinPivot.rotation.set(0,0,0);
      w.spinPivot.quaternion.identity();
      w.visualOffset=0;w.offset=0;w.rolling=0;w.rate=0;
    });
    root.updateMatrixWorld(true);
    // Calculer les vitesses après la remise à zéro : elles correspondent ainsi exactement
    // aux positions finales des pièces détachées (y compris les roues redressées).
    const tmp=new THREE.Vector3();
    objects.forEach(o=>{
      const p=o.getWorldPosition(tmp),v=BrickBuilder.RigidBody.pointVelocity(body,[p.x-body.pos[0],p.y-body.pos[1],p.z-body.pos[2]]);
      o.userData.fallMotion={v,w:body.w.slice()};
    });
    // attach() conserve alors les transformations du véhicule, mais sans braquage/rotation résiduelle.
    objects.forEach(o=>scene.attach(o));
    if(root&&root.parent)root.parent.remove(root);
    state.root=null;state.objects=[];state.wheels=[];state.physical=[];state.seat=null;state.body=null;state.world=null;state.driverSitting=false;
    vel.x=vel.z=0;pl.vy=0;
    if(window.BrickBuilder){
      if(BrickBuilder.setDynamic)BrickBuilder.setDynamic(objects,false);
      if(BrickBuilder.settle)BrickBuilder.settle();   // pièces laissées en l'air (talus, bord d'eau) : elles tombent
    }
    objects.forEach(o=>{if(o.userData)delete o.userData.fallMotion;});
    message('',false);
    return true;
  }
  function toggle(){if(state.driving)return exit();return enter();}

  // ---------- relief lissé ----------
  // Le terrain est fait de plaques : chaque cellule est une marche de 0,4 (P) par rapport à sa voisine. Pour une roue, la
  // moindre ondulation devenait donc un petit mur (poussée arrière + butée de suspension) et le véhicule s'arrêtait net.
  // Là où le sol porteur est le terrain lui-même, on remplace la marche par une rampe d'une à deux cellules : la surface
  // reste TOUJOURS au-dessus ou à égalité du vrai terrain (on ne s'enfonce jamais), seuls les angles vifs sont comblés. Les
  // vraies falaises (plus de 2 marches), les briques et les pièces posées gardent leur hitbox d'origine.
  const RAMP_SLOPE=.4,RAMP_REACH=2,heightCache=new Map();
  const cellH=(ix,iz)=>{
    const key=ix*65599+iz;let v=heightCache.get(key);
    if(v===undefined){const L=typeof cellL==='function'?cellL(ix,iz):0;v=L>=1?L*P:0;heightCache.set(key,v);}
    return v;
  };
  function smoothTerrain(x,z){
    const ix=Math.floor(x+HALF),iz=Math.floor(z+HALF),h0=cellH(ix,iz);let best=h0;
    for(let dx=-RAMP_REACH;dx<=RAMP_REACH;dx++)for(let dz=-RAMP_REACH;dz<=RAMP_REACH;dz++){
      if(!dx&&!dz)continue;
      const h=cellH(ix+dx,iz+dz);if(h<=best)continue;
      const cx=ix+dx-HALF,cz=iz+dz-HALF,ex=Math.max(0,cx-x,x-(cx+1)),ez=Math.max(0,cz-z,z-(cz+1)),v=h-RAMP_SLOPE*Math.hypot(ex,ez);
      if(v>best)best=v;
    }
    return best;
  }
  const smoothWorlds=new WeakMap();
  function smoothWorld(world){
    if(!world||typeof world.floor!=='function'||typeof cellL!=='function'||typeof HALF==='undefined'||typeof P==='undefined')return world;
    let w=smoothWorlds.get(world);if(w)return w;
    w=Object.create(world);
    w.floor=function(x,y,z){
      const f=world.floor(x,y,z),ix=Math.floor(x+HALF),iz=Math.floor(z+HALF);
      if(Math.abs(f-cellH(ix,iz))>.002)return f;       // brique, pièce posée ou autre : hitbox inchangée
      const s=smoothTerrain(x,z);
      return s<=y+.001?s:f;                              // la rampe ne remonte jamais au-dessus du point interrogé (pas de plafond fantôme)
    };
    smoothWorlds.set(world,w);return w;
  }

  // ---------- forces des roues (appelé à chaque sous-pas par le corps rigide) ----------
  const SAMPLES=[-.9,-.45,0,.45,.9],LATERAL=[-.5,0,.5];
  function wheelForces(b,h){
    const RB=BrickBuilder.RigidBody,R=b.R,world=state.world,wheels=state.physical,n=wheels.length;
    const up=[R[1],R[4],R[7]],fwd=RB.mulMV(R,state.fwdLocal);
    const vf=dot(b.v,fwd);                                   // vitesse le long de l'avant du véhicule
    // intention du conducteur : freiner si on demande le sens inverse du mouvement
    let throttle=0,braking=false;
    if(state.input.forward){if(vf<-1.5)braking=true;else throttle=1;}
    else if(state.input.reverse){if(vf>1.5)braking=true;else throttle=-1;}
    const share=b.mass/n,k=b.mass*b.gravity/(n*TUNE.sag),c=2*TUNE.damping*Math.sqrt(k*share);
    const maxForce=share*b.gravity*6;
    const upright=up[1]>.3;                                 // retourné ou couché : les roues ne touchent plus le sol, seul le châssis est en contact
    let rolling=0;
    for(const w of wheels){
      const hardRel=RB.rotate(b.q,w.hardRel),hard=[b.pos[0]+hardRel[0],b.pos[1]+hardRel[1],b.pos[2]+hardRel[2]];
      const f=w.isFront&&state.steerAngle?rotateAbout(up,fwd,-state.steerAngle):fwd;
      const fh=norm([f[0],0,f[2]]),lh=[fh[2],0,-fh[0]];
      const hub=[hard[0]-up[0]*(TUNE.up+w.offset),hard[1]-up[1]*(TUNE.up+w.offset),hard[2]-up[2]*(TUNE.up+w.offset)];
      // Profil du sol sous la roue : on cherche la hauteur de moyeu minimale qui évite de la faire pénétrer le sol
      // (un cercle posé sur des marches : la roue monte les petits obstacles). Les obstacles dont le sommet dépasse
      // le moyeu de plus de 0,3 rayon sont laissés aux points de collision du châssis, placés à cette même hauteur.
      let bestY=-Infinity,bestS=0,bestG=0,bestRoot=0;
      for(const sf of SAMPLES){
        const s=sf*w.radius,root=Math.sqrt(Math.max(0,w.radius*w.radius-s*s));
        for(const lf of LATERAL){
          const lat=lf*w.width*.8,x=hub[0]+fh[0]*s+lh[0]*lat,z=hub[2]+fh[2]*s+lh[2]*lat;
          const g=world.floor(x,hub[1],z),need=g+root;
          if(g>hub[1]-.3*w.radius)continue;                  // plus haut que le moyeu (moins 0,3 rayon) : un mur, pas un sol
          if(need>bestY){bestY=need;bestS=s;bestG=g;bestRoot=root;}
        }
      }
      w.grounded=false;w.load=0;
      if(!upright||bestY===-Infinity){w.offset=TUNE.down;continue;}
      const o=(hard[1]-bestY)/Math.max(up[1],.3)-TUNE.up;       // décalage du moyeu par rapport à sa pose de construction
      if(o>TUNE.down){w.offset=TUNE.down;continue;}              // roue en l'air
      w.grounded=true;
      const compression=Math.max(o,-TUNE.up);
      const vh=dot(RB.pointVelocity(b,hardRel),up);
      let Fs=k*(TUNE.sag-compression)-c*vh;
      if(o<-TUNE.up)Fs+=k*4*(-TUNE.up-o);                        // butée de fin de course
      Fs=clamp(Fs,0,maxForce);
      w.offset=compression;w.load=Fs;
      // normale du contact : celle du cercle de la roue en appui sur le point le plus haut
      const N=norm([-fh[0]*bestS,bestRoot,-fh[2]*bestS]);
      const transmit=Fs/Math.max(.6,dot(N,up));
      RB.applyImpulse(b,hardRel,[N[0]*transmit*h,N[1]*transmit*h,N[2]*transmit*h]);
      if(Fs<=0)continue;

      // Pneu : le point d'application est ramené vers la hauteur du centre de masse (limite le renversement).
      const P=[hub[0]+fh[0]*bestS,bestG,hub[2]+fh[2]*bestS],rP=[P[0]-b.pos[0],P[1]-b.pos[1],P[2]-b.pos[2]];
      const nd=dot(rP,N)*TUNE.roll,rApp=[rP[0]-N[0]*nd,rP[1]-N[1]*nd,rP[2]-N[2]*nd];
      const fg=norm([f[0]-N[0]*dot(f,N),f[1]-N[1]*dot(f,N),f[2]-N[2]*dot(f,N)]),lg=cross(N,fg);
      const vc=RB.pointVelocity(b,rApp),vLong=dot(vc,fg),vLat=dot(vc,lg);
      const kf=RB.effectiveInverseMass(b,rApp,fg),kl=RB.effectiveInverseMass(b,rApp,lg);
      let jLong;
      const resistance=clamp(-vLong/kf,-TUNE.coast*share*h,TUNE.coast*share*h);
      if(throttle){
        const ratio=throttle>0?vf/TUNE.topSpeed:-vf/TUNE.topReverse;
        jLong=throttle*(throttle>0?TUNE.engine:TUNE.engineReverse)*Math.max(0,1-Math.max(0,ratio))*share*h+resistance;
      }else{
        const holding=clamp(1-Math.abs(vf)/3,0,1);              // à l'arrêt ou presque, le véhicule se tient en pente
        const limit=(braking?TUNE.brake:TUNE.coast+(TUNE.hold-TUNE.coast)*holding)*share*h;
        jLong=clamp(-vLong/kf,-limit,limit);
      }
      let jLat=-vLat/kl*TUNE.lateralRelax;
      const cap=TUNE.grip*(w.isFront?1:.95)*Fs*h,len=Math.hypot(jLong,jLat);
      if(len>cap){jLong*=cap/len;jLat*=cap/len;}
      RB.applyImpulse(b,rApp,[fg[0]*jLong+lg[0]*jLat,fg[1]*jLong+lg[1]*jLat,fg[2]*jLong+lg[2]*jLat]);
      w.rolling=vLong;rolling+=vLong;
    }
  }

  // Place le groupe visuel d'après le corps rigide (le groupe est positionné par son origine, pas par le centre de masse).
  const quat=new THREE.Quaternion(),offset=new THREE.Vector3();
  function syncRoot(){
    const b=state.body,root=state.root;
    quat.set(b.q[0],b.q[1],b.q[2],b.q[3]);
    root.quaternion.copy(quat);
    offset.copy(state.comLocal).applyQuaternion(quat);
    root.position.set(b.pos[0]-offset.x,b.pos[1]-offset.y,b.pos[2]-offset.z);
    root.updateMatrixWorld(true);
  }

  function update(dt){
    if(!state.driving||!state.root||!state.body)return;
    const b=state.body;
    state.input.forward=!!(k.z||k.w||k.arrowup);state.input.reverse=!!(k.s||k.arrowdown);
    const steerInput=(k.d||k.arrowright?1:0)-(k.q||k.arrowleft?1:0);
    state.steer+=(steerInput-state.steer)*Math.min(1,dt*7);
    heightCache.clear();                                   // les cellules peuvent changer d'une image à l'autre (chunks, pose de pièces)
    state.world=smoothWorld(BrickBuilder.getWorld());
    // braquage réduit avec la vitesse (le véhicule reste contrôlable et ne se renverse pas en virage)
    const speed=Math.hypot(b.v[0],b.v[1],b.v[2]);
    state.steerAngle=state.steer*TUNE.maxSteer/(1+(speed/24)*(speed/24));

    const total=Math.min(.05,Math.max(0,dt)),steps=Math.min(8,Math.max(1,Math.ceil(total*120),Math.ceil(speed*total/.12))),h=total/steps;
    for(let i=0;i<steps;i++)BrickBuilder.RigidBody.step(b,h,state.world,wheelForces);
    if(!Number.isFinite(b.pos[0]+b.pos[1]+b.pos[2]+b.q[0]+b.q[3])){exit();return;}   // garde-fou : ne jamais laisser un NaN contaminer la scène
    if(b.pos[1]<-30){b.pos[1]=20;b.v=[0,0,0];b.w=[0,0,0];}
    syncRoot();

    // Retourné et immobile : remis sur ses roues (cap conservé) après quelques secondes.
    const R=b.R,upY=R[4];
    if(upY<.25&&speed<2.5)state.flipped+=dt;else state.flipped=0;
    if(state.flipped>TUNE.flipTime){
      const f=BrickBuilder.RigidBody.mulMV(R,state.fwdLocal),a=Math.atan2(f[0],f[2])-state.heading0;
      b.q=[0,Math.sin(a/2),0,Math.cos(a/2)];b.pos[1]+=2;b.v=[0,0,0];b.w=[0,0,0];state.flipped=0;
      BrickBuilder.RigidBody.updateFrame(b);syncRoot();
    }

    // Roues : suspension visible, braquage, rotation selon la vitesse réelle de la roue sur le sol.
    const k1=1-Math.exp(-dt*30);
    state.wheels.forEach(w=>{
      if(w.grounded||w.hardRel)w.visualOffset+=((w.hardRel?w.offset:0)-w.visualOffset)*k1;
      w.steerPivot.position.set(w.localCenter.x,w.localCenter.y-w.visualOffset,w.localCenter.z);
      if(w.isFront)w.steerPivot.rotation.y=-state.steerAngle;
      const rate=w.grounded?w.rolling:(w.rate||0)*.98;
      w.rate=rate;
      w.spinPivot.rotateOnAxis(w.axis,w.spinSign*rate*dt/Math.max(.18,w.radius));
    });
  }

  function applyDriverPose(){
    if(!state.driving||!state.root||!state.seat)return;
    state.root.updateMatrixWorld(true);
    const p=state.root.localToWorld(state.seat.clone());
    const sitDrop=state.driverSitting?.62:0;
    pl.x=p.x;pl.y=p.y-sitDrop;pl.z=p.z;pl.vy=0;vel.x=vel.z=0;
    fig.position.set(p.x,p.y-sitDrop+characterDimensions().offset,p.z);
    // Le conducteur est aligné sur l'axe avant déterminé par les essieux, dans le repère du châssis.
    const localForward=state.forward.clone().normalize();
    const driverForward=localForward.applyQuaternion(state.root.quaternion).setY(0).normalize();
    fig.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),driverForward);
    if(typeof arms!=='undefined'&&arms.length>=2){arms[0].rotation.set(state.driverSitting?-1.28:-1.08,0,-.28);arms[1].rotation.set(state.driverSitting?-1.28:-1.08,0,.28);}
    if(typeof legs!=='undefined'&&legs.length>=2){legs[0].rotation.x=state.driverSitting?-1.05:-.12;legs[1].rotation.x=state.driverSitting?-1.05:-.12;}
  }

  // Danger pour les PNJ : le véhicule conduit, avec son volume (boîte orientée), sa vitesse et la vitesse en tout point (rotation comprise).
  const hz={center:new THREE.Vector3(),radius:1,halfWidth:1,speed:0,box:null,inv:new THREE.Matrix4(),
    toLocal(x,y,z,out){return out.set(x,y,z).applyMatrix4(this.inv);},
    velocityAt(x,y,z){const b=state.body;return b?BrickBuilder.RigidBody.pointVelocity(b,[x-b.pos[0],y-b.pos[1],z-b.pos[2]]):[0,0,0];}};
  function getHazards(){
    const b=state.body,root=state.root;
    if(!state.driving||!b||!root||!state.hitBox)return [];
    root.updateMatrixWorld(true);
    hz.inv.copy(root.matrixWorld).invert();
    hz.box=state.hitBox;
    state.hitBox.getCenter(hz.center).applyMatrix4(root.matrixWorld);
    const size=state.hitBox.getSize(new THREE.Vector3());
    hz.radius=Math.hypot(size.x,size.z)*.5;hz.halfWidth=Math.min(size.x,size.z)*.5;
    hz.speed=Math.hypot(b.v[0],b.v[2]);
    return [hz];
  }
  window.VehicleSystem=Object.freeze({toggle,enter,exit,update,applyDriverPose,getHazards,isDriving:()=>state.driving});
})();
