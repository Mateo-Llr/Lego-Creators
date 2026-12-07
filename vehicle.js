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
    up:.8,               // course de compression au-delà de la pose de construction
    down:.35,            // course de détente (roue qui pend en l'air)
    damping:.7,          // taux d'amortissement de la suspension (1 = critique)
    engine:30,           // accélération maxi (u/s²), avant la courbe de puissance
    engineReverse:14,
    topSpeed:40,topReverse:14,   // le joueur court à 11
    frontDrive:.35,      // part de la motricité sur l'essieu avant (le reste à l'arrière : propulsion à tendance survireuse)
    brake:42,            // freinage (u/s²), borné par l'adhérence
    coast:1.2,           // résistance au roulement quand on lâche l'accélérateur
    drag:.0035,          // traînée aérodynamique (u/s² par (u/s)²)
    hold:22,             // frein de parking à l'arrêt
    grip:1.7,            // adhérence des pneus (coefficient de frottement)
    rearGrip:.93,        // l'arrière accroche un peu moins : le train arrière décroche avant l'avant (drift facile à provoquer)
    slideLoss:.3,        // perte d'adhérence latérale quand le pneu glisse franchement (le frottement dynamique est plus faible)
    handbrakeGrip:.28,   // adhérence latérale des roues arrière avec le frein à main (Espace)
    lateralRelax:.85,    // fraction du glissement latéral annulée à chaque sous-pas
    roll:.55,            // 0 = forces de pneu appliquées au sol (le véhicule se renverse très vite), 1 = à la hauteur du centre de masse
    downforce:.007,      // appui aérodynamique (u/s² par (u/s)²) : colle la voiture à grande vitesse
    wallRatio:0,         // un obstacle n'est un MUR que s'il dépasse le moyeu moins ce multiple du rayon de roue
    maxSteer:.62,
    counterSteer:.9,     // contre-braquage automatique : les roues avant se tournent vers la direction réelle du mouvement
    yawAssist:7,         // aide à la rotation (1/s) : le lacet suit le braquage, sans bloquer les glissades
    yawAssistMax:30,     // accélération angulaire maxi de l'aide (rad/s²)
    maxYawRate:3.4,
    spinSpeed:14,        // vitesse de rotation visuelle supplémentaire d'une roue qui patine
    flipTime:1.6         // temps retourné et immobile avant la remise sur roues
  };
  const SIT_LIFT=.38;     // le pivot des hanches est au-dessus de la surface d'assise
  const LEG_SIT=-1.32;    // angle des jambes assises (cuisses presque horizontales)
  const state={root:null,objects:[],wheels:[],seat:null,forward:new THREE.Vector3(0,0,1),heading0:0,
    body:null,comLocal:new THREE.Vector3(),world:null,fwdLocal:[0,0,1],driverSitting:false,
    input:{forward:false,reverse:false,handbrake:false},steer:0,steerAngle:0,steerVisual:0,steerRig:null,leftLocal:new THREE.Vector3(1,0,0),qBase:new THREE.Quaternion(),supportBoxes:[],fallbackHip:new THREE.Vector3(),seatHip:null,driverRig:null,camHold:0,lastYaw:0,slide:0,wheelbase:3.2,driving:false,flipped:0,spinRate:0};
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
  // ----- Points de jonction -----
  // Une pièce qui tourne doit tourner autour de son axe réel (le connecteur qui la retient), pas autour du centre de sa boîte.
  // Les positions des connecteurs sont dans le repère local de la pièce ; on vérifie qu'elles tombent bien sur la pièce
  // (sinon on essaie l'échelle LDraw), faute de quoi on renonce et on garde le centre.
  function connectorWorld(o,c){
    if(!c||!Array.isArray(c.position)||c.position.length<3)return null;
    o.updateWorldMatrix(true,false);
    const box=boxOf(o).expandByScalar(.35),raw=new THREE.Vector3(c.position[0],c.position[1],c.position[2]);
    let p=o.localToWorld(raw.clone());
    if(box.containsPoint(p))return p;
    if(typeof LDRAW_SCALE!=='undefined'){p=o.localToWorld(raw.clone().multiplyScalar(LDRAW_SCALE));if(box.containsPoint(p))return p;}
    return null;
  }
  // Droite d'axe `dir` (monde) passant par un connecteur de ces pièces, la plus proche de `center` (monde) à moins de `maxOffset` :
  // renvoie le point de cette droite le plus proche de `center`.
  function junctionLine(objects,dir,center,maxOffset){
    let best=null,bestD=maxOffset;
    objects.forEach(o=>connectorsOf(o).forEach(c=>{
      if(!Array.isArray(c.axis)||c.axis.length<3)return;
      const p=connectorWorld(o,c);if(!p)return;
      const a=new THREE.Vector3(c.axis[0],c.axis[1],c.axis[2]).transformDirection(o.matrixWorld);
      if(Math.abs(a.dot(dir))<.85)return;
      const off=center.clone().sub(p),along=off.dot(dir),radial=off.clone().addScaledVector(dir,-along).length();
      if(radial<bestD){bestD=radial;best=p.clone().addScaledVector(dir,along);}
    }));
    return best;
  }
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
      // Le moyeu est sur l'axe réel de la roue (trou de la jante / pion), à la position axiale du centre : la roue tourne autour de
      // son essieu, même si sa boîte englobante n'est pas centrée dessus.
      {
        const axisW=axis.clone().transformDirection(root.matrixWorld),centerW=root.localToWorld(localCenter.clone());
        const hubW=junctionLine(cl.objects,axisW,centerW,radius*.35);
        if(hubW)localCenter.copy(root.worldToLocal(hubW));
      }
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

    // Poste de conduite. Le repère du conducteur (X = sa gauche, Y = haut, Z = avant) est fixé ici ; l'assise exacte est calculée à
    // l'entrée (computeSeat) car elle dépend des proportions du personnage actif (longueur des bras, hauteur des hanches).
    const leftDir=new THREE.Vector3().crossVectors(UPV,forward).normalize();
    state.leftLocal=leftDir.clone();
    state.qBase.setFromRotationMatrix(new THREE.Matrix4().makeBasis(leftDir,UPV.clone(),forward.clone()));
    const rootInv=root.matrixWorld.clone().invert();
    const toRootBox=wb=>{const r=new THREE.Box3().makeEmpty();for(let ix=0;ix<2;ix++)for(let iy=0;iy<2;iy++)for(let iz=0;iz<2;iz++)
      r.expandByPoint(new THREE.Vector3(ix?wb.max.x:wb.min.x,iy?wb.max.y:wb.min.y,iz?wb.max.z:wb.min.z).applyMatrix4(rootInv));return r;};
    // Surfaces où le conducteur peut poser les hanches (tout sauf les roues et le volant).
    state.supportBoxes=members.filter(o=>!wheelObjects.has(o)&&o!==candidate.steering).map(o=>toRootBox(boxOf(o)));
    // Position de repli (véhicule sans volant) : sur le dessus de la caisse, au milieu des roues.
    {
      const body=new THREE.Box3().makeEmpty();state.supportBoxes.forEach(bx=>body.union(bx));
      const top=body.isEmpty()?wheelCentroid.y+.4:body.max.y;
      state.fallbackHip.set(wheelCentroid.x,top+SIT_LIFT,wheelCentroid.z);
    }
    // Volant : pivot visuel (il tourne avec le braquage) et points de prise des deux mains sur la jante.
    state.steerRig=null;state.steerVisual=0;
    if(!candidate.virtual&&candidate.steering.parent===root){
      const so=candidate.steering;so.updateMatrixWorld(true);
      const toRoot=rootInv.clone().multiply(so.matrixWorld),lb=new THREE.Box3().makeEmpty();
      (so.userData.partBoxes||[]).forEach(pb=>lb.union(new THREE.Box3(new THREE.Vector3(...pb.min),new THREE.Vector3(...pb.max))));
      if(lb.isEmpty()&&so.geometry){if(!so.geometry.boundingBox)so.geometry.computeBoundingBox();if(so.geometry.boundingBox)lb.copy(so.geometry.boundingBox);}
      let axis=null;
      if(!lb.isEmpty()){
        const d=lb.getSize(new THREE.Vector3()),arr=[d.x,d.y,d.z],order=[0,1,2].sort((i,j)=>arr[i]-arr[j]);
        if(arr[order[0]]<.7*arr[order[1]]){          // pièce plate : sa plus petite dimension est l'axe de la colonne de direction
          const la=new THREE.Vector3();la.setComponent(order[0],1);axis=la.transformDirection(toRoot).normalize();
          if(axis.dot(forward)>0)axis.negate();       // l'axe pointe vers le conducteur
        }
      }
      let pivotPoint=steerLocal.clone();   // le volant tourne autour de sa colonne (connecteur), pas du centre de sa boîte
      if(axis){
        const hubW=junctionLine([so],axis.clone().transformDirection(root.matrixWorld),root.localToWorld(steerLocal.clone()),1.5);
        if(hubW)pivotPoint=root.worldToLocal(hubW);
      }
      const size=toRootBox(steeringBox).getSize(new THREE.Vector3());
      const ext=.5*(Math.abs(leftDir.x)*size.x+Math.abs(leftDir.y)*size.y+Math.abs(leftDir.z)*size.z);
      const radius=clamp(ext*.85,.25,1.1);
      const rim=[-1,1].map(sgn=>{
        const base=leftDir.clone().multiplyScalar(sgn);
        if(axis){base.addScaledVector(axis,-base.dot(axis));if(base.lengthSq()<.04)base.copy(new THREE.Vector3().crossVectors(axis,UPV).multiplyScalar(sgn));}
        return base.normalize().multiplyScalar(radius);
      });
      const group=new THREE.Group();group.name='SteeringWheelPivot';group.position.copy(pivotPoint);root.add(group);
      root.updateMatrixWorld(true);group.attach(so);
      state.steerRig={center:pivotPoint.clone(),axis,radius,rim,group};
    }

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
      const hy=hub[1]-TUNE.wallRatio*r;
      [[f,r],[f,-r],[a,hw],[a,-hw]].forEach(([d,len])=>points.push([hub[0]+d[0]*len,hy+d[1]*len,hub[2]+d[2]*len]));
      w.hardRel=[hub[0],hub[1]+TUNE.up,hub[2]];          // point d'attache de la suspension, tout en haut de sa course
      w.axisLocal=[a[0],a[1],a[2]];
    });
    state.physical=physical;
    {   // répartition de la motricité : propulsion biaisée (une part sur l'avant), ou égale si un seul essieu
      const nF=physical.filter(w=>w.isFront).length,nR=physical.length-nF;
      physical.forEach(w=>{w.drive=nF&&nR?(w.isFront?TUNE.frontDrive/nF:(1-TUNE.frontDrive)/nR):1/physical.length;w.slide=0;w.smokeT=0;w.contact=null;});
    }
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
    state.driving=true;state.steer=0;state.steerAngle=0;state.steerVisual=0;state.camHold=0;state.lastYaw=typeof yaw==='number'?yaw:0;
    computeSeat();
    // L'entrée en conduite ne doit pas écraser le cap de caméra du joueur.
    dist=Math.min(dist,13);
    message('Conduite : Z avancer · S reculer · Q/D tourner · Espace frein à main (drift) · E descendre');
    return true;
  }

  function exit(){
    if(!state.driving)return false;
    const root=state.root,objects=state.objects,body=state.body;
    state.driving=false;state.steer=0;
    syncRoot();
    root.updateMatrixWorld(true);
    // Le conducteur descend côté gauche, à côté de la caisse (et non au milieu des briques).
    let out=null;
    if(state.seatHip&&state.hitBox){
      const hc=state.hitBox.getCenter(new THREE.Vector3()),sz=state.hitBox.getSize(new THREE.Vector3()),l=state.leftLocal;
      const half=.5*(Math.abs(l.x)*sz.x+Math.abs(l.y)*sz.y+Math.abs(l.z)*sz.z),lc=state.seatHip.clone().sub(hc).dot(l);
      out=root.localToWorld(state.seatHip.clone().addScaledVector(l,Math.max(1.2,half-lc+1.1)));
    }
    // Réinitialise les transformations ANIMÉES avant de détacher les pièces (braquage, roulement, volant, bras du conducteur).
    state.wheels.forEach(w=>{
      w.steerPivot.rotation.set(0,0,0);
      w.steerPivot.position.copy(w.localCenter);
      w.spinPivot.rotation.set(0,0,0);
      w.spinPivot.quaternion.identity();
      w.visualOffset=0;w.offset=0;w.rolling=0;w.rate=0;
    });
    if(state.steerRig&&state.steerRig.group)state.steerRig.group.quaternion.identity();
    if(typeof arms!=='undefined')arms.forEach(a=>{if(a&&a.quaternion)a.quaternion.identity();});
    root.updateMatrixWorld(true);
    // Calculer les vitesses après la remise à zéro : elles correspondent ainsi exactement aux positions finales des pièces détachées.
    const tmp=new THREE.Vector3();
    objects.forEach(o=>{
      const p=o.getWorldPosition(tmp),v=BrickBuilder.RigidBody.pointVelocity(body,[p.x-body.pos[0],p.y-body.pos[1],p.z-body.pos[2]]);
      o.userData.fallMotion={v,w:body.w.slice()};
    });
    objects.forEach(o=>scene.attach(o));
    if(root&&root.parent)root.parent.remove(root);
    state.root=null;state.objects=[];state.wheels=[];state.physical=[];state.seatHip=null;state.steerRig=null;state.body=null;state.world=null;state.driverRig=null;
    vel.x=vel.z=0;pl.vy=0;
    if(out){pl.x=out.x;pl.z=out.z;pl.y=out.y+.6;}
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
  const RAMP_SLOPE=.4,RAMP_REACH=2,RAMP_LIFT=.4,heightCache=new Map();   // RAMP_LIFT : la rampe ne dépasse jamais d'une marche le vrai relief (sinon le véhicule flotte sur les pentes)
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
    return Math.min(best,h0+RAMP_LIFT);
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
    // Points de collision du châssis : le relief est la même surface lissée que pour les roues (et non une colonne par case dont
    // chaque marche est un mur). La surface ne passe jamais sous le vrai relief ; briques et pièces posées gardent leurs boîtes.
    w.terrainContact=function(x,y,z,margin,best){
      const s=smoothTerrain(x,z),vertical=y-s;
      if(vertical>margin)return;
      const e=.3,gx=(smoothTerrain(x+e,z)-smoothTerrain(x-e,z))/(2*e),gz=(smoothTerrain(x,z+e)-smoothTerrain(x,z-e))/(2*e);
      const inv=1/Math.hypot(gx,1,gz),gap=vertical*inv,score=gap-1e-4;
      if(score<best.score){best.score=score;best.gap=gap;best.nx=-gx*inv;best.ny=inv;best.nz=-gz*inv;best.found=true;}
    };
    smoothWorlds.set(world,w);return w;
  }

  // ---------- forces des roues (appelé à chaque sous-pas par le corps rigide) ----------
  // Modèle de pneu « arcade réaliste » : suspension à ressort amorti, puis cercle d'adhérence. La poussée longitudinale a la
  // priorité, le latéral n'a que le reste : une propulsion qui accélère fort en virage perd donc l'arrière (survirage de
  // puissance). Le glissement latéral (angle de dérive du pneu) fait baisser l'adhérence, le frein à main (Espace) bloque
  // les roues arrière : le drift s'initie à volonté, et le contre-braquage automatique le rend tenable.
  const SAMPLES=[-.9,-.45,0,.45,.9],LATERAL=[-.5,0,.5];
  const smooth01=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
  function wheelForces(b,h){
    const RB=BrickBuilder.RigidBody,R=b.R,world=state.world,wheels=state.physical,n=wheels.length;
    const up=[R[1],R[4],R[7]],fwd=RB.mulMV(R,state.fwdLocal);
    const vf=dot(b.v,fwd);                                   // vitesse le long de l'avant du véhicule
    const speed=Math.hypot(b.v[0],b.v[2]);
    const fh0=norm([fwd[0],0,fwd[2]]),lh0=[fh0[2],0,-fh0[0]];
    const hand=state.input.handbrake;
    // intention du conducteur : freiner si on demande le sens inverse du mouvement
    let throttle=0,braking=false;
    if(state.input.forward){if(vf<-1.5)braking=true;else throttle=1;}
    else if(state.input.reverse){if(vf>1.5)braking=true;else throttle=-1;}
    const share=b.mass/n,k=b.mass*b.gravity/(n*TUNE.sag),c=2*TUNE.damping*Math.sqrt(k*share);
    const maxForce=share*b.gravity*6;
    const upright=up[1]>.3;                                 // retourné ou couché : les roues ne touchent plus le sol, seul le châssis est en contact
    let groundedCount=0,slideSum=0;
    for(const w of wheels){
      const hardRel=RB.rotate(b.q,w.hardRel),hard=[b.pos[0]+hardRel[0],b.pos[1]+hardRel[1],b.pos[2]+hardRel[2]];
      const f=w.isFront&&state.steerAngle?rotateAbout(up,fwd,-state.steerAngle):fwd;
      const fh=norm([f[0],0,f[2]]),lh=[fh[2],0,-fh[0]];
      const hub=[hard[0]-up[0]*(TUNE.up+w.offset),hard[1]-up[1]*(TUNE.up+w.offset),hard[2]-up[2]*(TUNE.up+w.offset)];
      // Profil du sol sous la roue : hauteur de moyeu minimale qui évite de la faire pénétrer le sol (la roue monte les petits obstacles).
      let bestY=-Infinity,bestS=0,bestG=0,bestRoot=0;
      for(const sf of SAMPLES){
        const s=sf*w.radius,root=Math.sqrt(Math.max(0,w.radius*w.radius-s*s));
        for(const lf of LATERAL){
          const lat=lf*w.width*.8,x=hub[0]+fh[0]*s+lh[0]*lat,z=hub[2]+fh[2]*s+lh[2]*lat;
          const g=world.floor(x,hub[1],z),need=g+root;
          if(g>hub[1]-TUNE.wallRatio*w.radius)continue;       // plus haut que le moyeu : un mur, pas un sol
          if(need>bestY){bestY=need;bestS=s;bestG=g;bestRoot=root;}
        }
      }
      w.grounded=false;w.load=0;w.slide=0;
      if(!upright||bestY===-Infinity){w.offset=TUNE.down;continue;}
      const o=(hard[1]-bestY)/Math.max(up[1],.3)-TUNE.up;       // décalage du moyeu par rapport à sa pose de construction
      if(o>TUNE.down){w.offset=TUNE.down;continue;}              // roue en l'air
      w.grounded=true;groundedCount++;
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
      w.contact=P;
      const nd=dot(rP,N)*TUNE.roll,rApp=[rP[0]-N[0]*nd,rP[1]-N[1]*nd,rP[2]-N[2]*nd];
      const fg=norm([f[0]-N[0]*dot(f,N),f[1]-N[1]*dot(f,N),f[2]-N[2]*dot(f,N)]),lg=cross(N,fg);
      const vc=RB.pointVelocity(b,rApp),vLong=dot(vc,fg),vLat=dot(vc,lg);
      const kf=RB.effectiveInverseMass(b,rApp,fg),kl=RB.effectiveInverseMass(b,rApp,lg);
      const rear=!w.isFront,locked=hand&&rear;
      // --- longitudinal ---
      const rr=(TUNE.coast+TUNE.drag*speed*speed)*share*h;      // roulement + traînée
      const resistance=clamp(-vLong/kf,-rr,rr);
      let jLong;
      if(locked){jLong=-vLong/kf;}                                // roue bloquée : seul le frottement (borné plus bas) la freine
      else if(throttle){
        const ratio=throttle>0?vf/TUNE.topSpeed:-vf/TUNE.topReverse,power=Math.max(0,1-Math.pow(Math.max(0,ratio),1.5));
        jLong=throttle*(throttle>0?TUNE.engine:TUNE.engineReverse)*power*b.mass*w.drive*h+resistance;
      }else{
        const holding=clamp(1-Math.abs(vf)/3,0,1);              // à l'arrêt ou presque, le véhicule se tient en pente
        const limit=(braking?TUNE.brake:TUNE.coast+(TUNE.hold-TUNE.coast)*holding)*share*h;
        jLong=clamp(-vLong/kf,-limit,limit);
      }
      // --- cercle d'adhérence : le longitudinal d'abord, le latéral prend le reste ---
      const slipR=Math.abs(vLat)/(Math.abs(vLong)+3),slide=smooth01(.14,.6,slipR);
      const mu=TUNE.grip*(rear?TUNE.rearGrip:1),cap=mu*Fs*h;
      let spinning=false;
      if(Math.abs(jLong)>cap){jLong=jLong<0?-cap:cap;spinning=true;}
      let latCap=Math.sqrt(Math.max(0,cap*cap-jLong*jLong));
      latCap=Math.max(latCap,cap*.3)*(1-TUNE.slideLoss*slide);
      if(locked)latCap*=TUNE.handbrakeGrip;
      const jLat=clamp(-vLat/kl*TUNE.lateralRelax,-latCap,latCap);
      RB.applyImpulse(b,rApp,[fg[0]*jLong+lg[0]*jLat,fg[1]*jLong+lg[1]*jLat,fg[2]*jLong+lg[2]*jLat]);
      // indications visuelles : rotation de la roue (patinage, blocage) et intensité de glisse (fumée)
      w.rolling=locked?vLong*.12:(spinning&&throttle?vLong+throttle*TUNE.spinSpeed:vLong);
      w.slide=Math.max(slide*Math.min(1,speed/5),spinning&&throttle?.7:0,locked?Math.min(1,Math.abs(vLong)/6):0);
      slideSum+=slide;
    }

    // Appui aérodynamique : plaque la voiture au sol quand elle va vite.
    if(speed>4){const dn=b.mass*TUNE.downforce*speed*speed*h;RB.applyImpulse(b,[0,0,0],[-up[0]*dn,-up[1]*dn,-up[2]*dn]);}

    // Aide au lacet : couple pur (deux impulsions opposées avant/arrière, sans poussée nette) qui rapproche la vitesse de rotation
    // de celle d'un véhicule qui braque sans glisser. Elle s'efface quand l'arrière décroche, pour laisser le drift se développer.
    if(upright&&groundedCount>=Math.ceil(n/2)&&Math.abs(vf)>.8){
      const gf=groundedCount/n,slideAvg=slideSum/groundedCount;
      const yawRate=dot(b.w,up),target=clamp(-vf*Math.tan(state.steerAngle)/state.wheelbase,-TUNE.maxYawRate,TUNE.maxYawRate);
      const gain=TUNE.yawAssist*gf*(1-.8*slideAvg)*(hand?.25:1);
      const dw=clamp((target-yawRate)*Math.min(1,gain*h),-TUNE.yawAssistMax*h,TUNE.yawAssistMax*h);
      const d=state.wheelbase*.5,rA=[fh0[0]*d,0,fh0[2]*d],ang=RB.effectiveInverseMass(b,rA,lh0)-1/b.mass;
      if(ang>1e-6&&Math.abs(dw)>1e-5){
        const J=d*dw/(2*ang);
        RB.applyImpulse(b,rA,[lh0[0]*J,0,lh0[2]*J]);
        RB.applyImpulse(b,[-rA[0],0,-rA[2]],[-lh0[0]*J,0,-lh0[2]*J]);
      }
    }
    state.slide=groundedCount?slideSum/groundedCount:0;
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

  // ---------- fumée de dérapage / patinage ----------
  const smoke=[];let smokeGeo=null,smokeMat=null;
  function emitSmoke(x,y,z,vx,vz,strength){
    if(!smokeGeo){smokeGeo=new THREE.BoxGeometry(.32,.32,.32);
      for(let i=0;i<30;i++){const m=new THREE.Mesh(smokeGeo,new THREE.MeshBasicMaterial({color:0xe6e9ee,transparent:true,depthWrite:false}));m.visible=false;scene.add(m);smoke.push({m,life:0,max:1,vx:0,vy:0,vz:0});}}
    const p=smoke.find(q=>q.life<=0);if(!p)return;
    p.life=p.max=.45+Math.random()*.35;p.m.position.set(x+(Math.random()-.5)*.3,y+.15,z+(Math.random()-.5)*.3);
    p.vx=vx*.15+(Math.random()-.5)*.8;p.vz=vz*.15+(Math.random()-.5)*.8;p.vy=.7+Math.random()*.8*strength;
    p.m.visible=true;p.m.rotation.set(Math.random()*3,Math.random()*3,0);
  }
  function updateSmoke(dt){
    smoke.forEach(p=>{
      if(p.life<=0)return;p.life-=dt;
      if(p.life<=0){p.m.visible=false;return;}
      const a=p.life/p.max;p.m.position.x+=p.vx*dt;p.m.position.y+=p.vy*dt;p.m.position.z+=p.vz*dt;
      p.m.material.opacity=a*.55;p.m.scale.setScalar(.7+(1-a)*1.9);
    });
  }

  const angDiff=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
  function update(dt){
    updateSmoke(dt);
    if(!state.driving||!state.root||!state.body)return;
    const b=state.body,RB=BrickBuilder.RigidBody;
    state.input.forward=!!(k.z||k.w||k.arrowup);state.input.reverse=!!(k.s||k.arrowdown);state.input.handbrake=!!k[' '];
    const steerInput=(k.d||k.arrowright?1:0)-(k.q||k.arrowleft?1:0);
    heightCache.clear();                                   // les cellules peuvent changer d'une image à l'autre (chunks, pose de pièces)
    state.world=smoothWorld(BrickBuilder.getWorld());

    // --- braquage ---
    const fwd=RB.mulMV(b.R,state.fwdLocal),fh=norm([fwd[0],0,fwd[2]]),lh=[fh[2],0,-fh[0]];
    const speed=Math.hypot(b.v[0],b.v[2]),vf=dot(b.v,fh),vl=dot(b.v,lh);
    // le volant se tourne vite, et revient plus vite encore ; plus lentement à grande vitesse (précision)
    const rate=(steerInput===0||steerInput*state.steer<0?13:9)/(1+speed/45);
    state.steer+=(steerInput-state.steer)*Math.min(1,dt*rate);
    // angle maxi = ce que l'adhérence permet (rayon de virage v²/(μg)), avec une marge pour pouvoir sur-braquer et glisser
    const gripAngle=Math.atan(state.wheelbase*TUNE.grip*b.gravity*1.05/(speed*speed+4));
    const maxAngle=state.input.handbrake?TUNE.maxSteer:clamp(gripAngle*2.1,.14,TUNE.maxSteer);
    // contre-braquage automatique : l'avant se tourne vers la direction réelle du mouvement (angle de dérive β > 0 : l'arrière est parti à droite)
    let assist=0;
    if(vf>2.5){
      const beta=clamp(Math.atan2(vl,vf),-1.1,1.1);
      assist=-TUNE.counterSteer*(state.input.handbrake?.45:1)*beta*smooth01(4,10,speed);
    }
    state.steerAngle=clamp(state.steer*maxAngle+assist,-TUNE.maxSteer*1.15,TUNE.maxSteer*1.15);
    state.steerVisual+=(-state.steer*1.0-state.steerVisual)*Math.min(1,dt*14);

    const total=Math.min(.05,Math.max(0,dt)),steps=Math.min(8,Math.max(1,Math.ceil(total*120),Math.ceil(speed*total/.12))),h=total/steps;
    for(let i=0;i<steps;i++)RB.step(b,h,state.world,wheelForces);
    if(!Number.isFinite(b.pos[0]+b.pos[1]+b.pos[2]+b.q[0]+b.q[3])){exit();return;}   // garde-fou : ne jamais laisser un NaN contaminer la scène
    if(b.pos[1]<-30){b.pos[1]=20;b.v=[0,0,0];b.w=[0,0,0];}
    syncRoot();

    // Retourné et immobile : remis sur ses roues (cap conservé) après quelques secondes.
    const R=b.R,upY=R[4],speed3=Math.hypot(b.v[0],b.v[1],b.v[2]);
    if(upY<.25&&speed3<2.5)state.flipped+=dt;else state.flipped=0;
    if(state.flipped>TUNE.flipTime){
      const f=RB.mulMV(R,state.fwdLocal),a=Math.atan2(f[0],f[2])-state.heading0;
      b.q=[0,Math.sin(a/2),0,Math.cos(a/2)];b.pos[1]+=2;b.v=[0,0,0];b.w=[0,0,0];state.flipped=0;
      RB.updateFrame(b);syncRoot();
    }

    // Roues : suspension visible, braquage, rotation selon la vitesse réelle de la roue sur le sol, fumée si elle glisse.
    const k1=1-Math.exp(-dt*30);
    state.wheels.forEach(w=>{
      if(w.grounded||w.hardRel)w.visualOffset+=((w.hardRel?w.offset:0)-w.visualOffset)*k1;
      w.steerPivot.position.set(w.localCenter.x,w.localCenter.y-w.visualOffset,w.localCenter.z);
      if(w.isFront)w.steerPivot.rotation.y=-state.steerAngle;
      const r=w.grounded?w.rolling:(w.rate||0)*.98;
      w.rate=r;
      w.spinPivot.rotateOnAxis(w.axis,w.spinSign*r*dt/Math.max(.18,w.radius));
      if(w.grounded&&w.contact&&w.slide>.4){
        w.smokeT-=dt;
        if(w.smokeT<=0){w.smokeT=.045;emitSmoke(w.contact[0],w.contact[1],w.contact[2],b.v[0],b.v[2],w.slide);}
      }
    });
    if(state.steerRig&&state.steerRig.group&&state.steerRig.axis)state.steerRig.group.quaternion.setFromAxisAngle(state.steerRig.axis,state.steerVisual);

    // Caméra de poursuite : se place doucement derrière la voiture (cap + un peu de la direction réelle, pour voir la glisse).
    // Si le joueur touche à la caméra (A, souris, joystick), on s'efface un instant.
    if(typeof yaw==='number'){
      if(Math.abs(angDiff(yaw,state.lastYaw))>1e-4)state.camHold=1.4;
      state.camHold=Math.max(0,state.camHold-dt);
      if(!state.camHold&&speed>2&&vf>-1){
        const mix=Math.min(.45,Math.max(0,(speed-6)/24)),vdx=b.v[0]/speed,vdz=b.v[2]/speed;
        const dx=fh[0]*(1-mix)+vdx*mix,dz=fh[2]*(1-mix)+vdz*mix;
        const target=Math.atan2(-dx,-dz),pace=1.5+Math.min(2.5,speed/12);
        yaw+=angDiff(target,yaw)*(1-Math.exp(-pace*dt));
      }
      state.lastYaw=yaw;
    }
  }

  // Pour la caméra (app.js) : anticipation selon la vitesse et ouverture du champ de vision.
  function cameraLead(){
    const b=state.body;
    if(!state.driving||!b)return null;
    const sp=Math.hypot(b.v[0],b.v[2]);
    return {x:b.v[0],z:b.v[2],fov:Math.min(1,sp/TUNE.topSpeed)*11+state.slide*2};
  }

  // ---------- conducteur : assis, mains sur le volant ----------
  const _v1=new THREE.Vector3(),_v2=new THREE.Vector3(),_q1=new THREE.Quaternion(),_q2=new THREE.Quaternion();
  // Mesure le personnage actif (bras, épaules) dans sa pose neutre, sans que cela se voie.
  function measureDriver(){
    if(typeof arms==='undefined'||arms.length<2||!arms[0]||!arms[1]||!arms[0].parent||!arms[1].parent)return null;
    const sp=fig.position.clone(),sq=fig.quaternion.clone(),ss=fig.scale.clone(),aq=arms.map(a=>a.quaternion.clone());
    fig.position.set(0,0,0);fig.quaternion.identity();fig.scale.set(1,1,1);arms.forEach(a=>a.quaternion.identity());
    fig.updateMatrixWorld(true);
    const shoulders=[],v0=[],lengths=[];
    for(let i=0;i<2;i++){
      const sh=arms[i].getWorldPosition(new THREE.Vector3()),hand=typeof characterHands!=='undefined'?characterHands[i]:null;
      let hc=null;
      if(hand){const bx=new THREE.Box3().setFromObject(hand);if(!bx.isEmpty())hc=bx.getCenter(new THREE.Vector3());}
      if(!hc)hc=sh.clone().add(new THREE.Vector3(0,-1.6,0));
      shoulders.push(sh);lengths.push(hc.distanceTo(sh));v0.push(arms[i].worldToLocal(hc.clone()).normalize());
    }
    fig.position.copy(sp);fig.quaternion.copy(sq);fig.scale.copy(ss);arms.forEach((a,i)=>a.quaternion.copy(aq[i]));
    fig.updateMatrixWorld(true);
    return {shoulderMid:shoulders[0].clone().add(shoulders[1]).multiplyScalar(.5),halfSpan:Math.abs(shoulders[0].x-shoulders[1].x)/2,
      length:(lengths[0]+lengths[1])/2,v0};
  }
  const surfaceAt=(x,z,maxY)=>{let best=null;for(const bx of state.supportBoxes){
    if(x<bx.min.x-.1||x>bx.max.x+.1||z<bx.min.z-.1||z>bx.max.z+.1||bx.max.y>maxY)continue;
    if(best===null||bx.max.y>best)best=bx.max.y;}return best;};
  // Place les hanches : le conducteur s'assoit sur la surface la plus haute sous lui, et assez près du volant pour l'atteindre
  // avec ses bras (rigides, comme ceux d'une minifigurine).
  function computeSeat(){
    const rig=measureDriver(),dims=characterDimensions(),hipH=dims.hip!==undefined?dims.hip:1.45,sr=state.steerRig;
    state.driverRig=rig;
    if(!sr||!rig){state.seatHip=state.fallbackHip.clone();return;}
    const L=Math.max(.8,rig.length*.97),shRoot=rig.shoulderMid.clone().sub(new THREE.Vector3(0,hipH,0)).applyQuaternion(state.qBase);
    const lat=Math.abs(rig.halfSpan-sr.radius),fwd=state.forward;
    let b=.5*L,a=.75*L;const hip=new THREE.Vector3();
    for(let it=0;it<3;it++){
      hip.copy(sr.center).addScaledVector(fwd,-a).addScaledVector(UPV,b).sub(shRoot);
      const top=surfaceAt(hip.x,hip.z,hip.y+.9);
      if(top!==null&&Math.abs(top+SIT_LIFT-hip.y)<1.6)b=clamp(top+SIT_LIFT+shRoot.y-sr.center.y,-.3*L,.9*L);
      a=Math.sqrt(Math.max(.05,L*L-b*b-lat*lat));
    }
    hip.copy(sr.center).addScaledVector(fwd,-a).addScaledVector(UPV,b).sub(shRoot);
    state.seatHip=hip;
  }
  function applyDriverPose(){
    if(!state.driving||!state.root||!state.seatHip)return;
    const root=state.root;root.updateMatrixWorld(true);
    const dims=characterDimensions(),hipH=dims.hip!==undefined?dims.hip:1.45;
    // Le conducteur est solidaire du siège : il penche et roule avec la voiture.
    fig.quaternion.copy(root.quaternion).multiply(state.qBase);
    fig.scale.set(1,1,1);
    const hipW=root.localToWorld(state.seatHip.clone());
    _v1.set(0,1,0).applyQuaternion(fig.quaternion);
    fig.position.copy(hipW).addScaledVector(_v1,-hipH);
    pl.x=fig.position.x;pl.y=fig.position.y-dims.offset;pl.z=fig.position.z;pl.vy=0;vel.x=vel.z=0;
    // Jambes assises (le décalage est lu par le shader des jambes : on met aussi à jour ses uniformes, app.js les a déjà copiés)
    if(typeof legs!=='undefined'&&legs.length>=2){legs[0].rotation.x=LEG_SIT;legs[1].rotation.x=LEG_SIT;}
    const U=window.__brickLegAnimationUniforms;if(U){U.uAL.value=LEG_SIT;U.uAR.value=LEG_SIT;}
    if(typeof upperBody!=='undefined'){upperBody.rotation.set(0,0,0);upperBody.position.y=.25;}
    fig.updateMatrixWorld(true);
    const sr=state.steerRig,rig=state.driverRig;
    if(typeof arms==='undefined'||arms.length<2)return;
    if(!sr||!rig){arms[0].rotation.set(-1.28,0,-.28);arms[1].rotation.set(-1.28,0,.28);return;}
    // Mains sur la jante : chaque bras pointe de l'épaule vers son point de prise (qui tourne avec le volant).
    for(let i=0;i<2;i++){
      const arm=arms[i];
      _v1.copy(sr.rim[i]);if(sr.axis)_v1.applyAxisAngle(sr.axis,state.steerVisual);
      _v1.add(sr.center);root.localToWorld(_v1);                       // point de prise, monde
      arm.getWorldPosition(_v2);_v1.sub(_v2);                           // épaule → prise
      arm.parent.getWorldQuaternion(_q1).invert();
      _v1.applyQuaternion(_q1).normalize();
      arm.quaternion.setFromUnitVectors(rig.v0[i],_v1);
    }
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
  window.VehicleSystem=Object.freeze({toggle,enter,exit,update,applyDriverPose,getHazards,cameraLead,isDriving:()=>state.driving});
})();
