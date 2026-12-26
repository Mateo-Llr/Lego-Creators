// Conduite des véhicules LEGO construits par le joueur.
// Les pièces reliées entre elles (connecteurs) sont regroupées temporairement en un châssis ; les roues (jante + pneu)
// tournent sur leurs pivots. Le châssis est un vrai corps rigide (masse, inertie, collisions 3D avec le relief, les briques
// et les pièces posées) ; chaque roue est un « raycast » : suspension à ressort amorti + adhérence du pneu (frottement
// longitudinal et latéral borné par le cercle d'adhérence). Le véhicule tangue, penche dans les virages, dérape, saute
// les rampes, peut se retourner et garde son élan quand le joueur en descend. À la sortie, les pièces retournent dans le
// système de pose (et tombent si elles ne sont plus soutenues).
// Les performances ne sont plus les mêmes pour tous : à la construction, la forme du véhicule est analysée (voir analyzeShape) et
// donne sa surface frontale, son coefficient de traînée, l'appui de ses ailerons, la taille de ses roues, la largeur de ses pneus.
// La vitesse de pointe, l'accélération, la tenue de route à haute vitesse et le comportement en virage en découlent.
// VAISSEAU : si l'assemblage relié au volant porte au moins un RÉACTEUR (trait « thruster », ex. la pièce 4868), il ne roule plus : il vole
// (voir la section « VAISSEAU » plus bas). Le poste de conduite est strictement le même que pour une voiture : le pilote s'assoit devant le
// volant, mains sur la jante, le volant tourne avec la direction. Les roues éventuelles ne sont alors que des pièces de la coque.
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
    topSpeed:40,topReverse:14,   // valeurs de repli (le joueur court à 11) : la vitesse de pointe réelle vient de state.spec
    frontDrive:.35,      // part de la motricité sur l'essieu avant (le reste à l'arrière : propulsion à tendance survireuse)
    brake:42,            // freinage (u/s²), borné par l'adhérence
    coast:1.2,           // résistance au roulement quand on lâche l'accélérateur (pour une roue de rayon rollRef)
    rollRef:1.5,         // rayon de roue de référence : une grande roue roule mieux, une petite freine plus
    revSpeed:36,         // régime maxi des roues motrices : vitesse maxi sans air = revSpeed × rayon^0,75 (de plus grandes roues vont plus vite, sans excès)
    airDrag:.07,         // traînée de l'air : décélération = airDrag × (Cx·S / volume) × v², Cx·S et volume venant de analyzeShape
    airDownforce:1.2,     // appui des ailerons : accélération vers le sol = airDownforce × (Cz·S / volume) × v²
    groundEffect:.003,   // appui de base du plancher, pour toute voiture (u/s² par (u/s)²) : tient la route à vitesse élevée
    tireWidthRef:1.4,    // largeur de pneu de référence : plus large = un peu plus d'adhérence (racine quatrième, bornée)
    hold:22,             // frein de parking à l'arrêt
    grip:1.7,            // adhérence des pneus (coefficient de frottement)
    rearGrip:.93,        // l'arrière accroche un peu moins : le train arrière décroche avant l'avant (drift facile à provoquer)
    slideLoss:.3,        // perte d'adhérence latérale quand le pneu glisse franchement (le frottement dynamique est plus faible)
    handbrakeGrip:.28,   // adhérence latérale des roues arrière avec le frein à main (Espace)
    lateralRelax:.85,    // fraction du glissement latéral annulée à chaque sous-pas
    roll:.55,            // 0 = forces de pneu appliquées au sol (le véhicule se renverse très vite), 1 = à la hauteur du centre de masse
    wallRatio:0,         // un obstacle n'est un MUR que s'il dépasse le moyeu moins ce multiple du rayon de roue
    maxSteer:.62,
    counterSteer:.9,     // contre-braquage automatique : les roues avant se tournent vers la direction réelle du mouvement
    yawAssist:7,         // aide à la rotation (1/s) : le lacet suit le braquage, sans bloquer les glissades
    yawAssistMax:30,     // accélération angulaire maxi de l'aide (rad/s²)
    maxYawRate:3.4,
    spinSpeed:14,        // vitesse de rotation visuelle supplémentaire d'une roue qui patine
    flipTime:1.6         // temps retourné et immobile avant la remise sur roues
  };
  // MOTO : châssis portant le trait « bike » (voir moto-parts.js). La physique la tient droite ; l'inclinaison en virage est ajoutée au rendu.
  const BIKE={balance:12,maxLean:.6,leanRate:7,frontTurn:.25,barTurn:.45,driverLean:.45};
  const isBikeFrame=o=>!!traitsOf(o).bike;
  // Châssis à essieux fins (reconnus par connectors.js) : deux roues suffisent, il n'en attend pas quatre.
  const hasStubMount=o=>connectorsOf(o).some(c=>c.type==='wpin'&&c.role==='output'&&Math.abs(c.radius-2*LDRAW_SCALE)<1e-3);
  const riderTuning={};

  // ---------- MOTO : « essayage » du pilote ----------
  // Aucun réglage par modèle. On coupe le châssis (carénage compris) par des plans verticaux pour obtenir son profil plein, puis on y fait
  // glisser des hanches et des jambes de minifig à tous les angles. La bonne pose est celle où rien ne traverse, avec le plus de matière
  // qui les soutient : berceau sous les hanches, appui sous les pieds, cuisses calées contre le réservoir ou le carénage.
  // Coordonnées en LDU : y vers le BAS, z vers l'ARRIÈRE, origine au milieu des deux moyeux.
  const SCAN_PLANES=[-5.987,-2.987,3.013,6.013];
  const SIDE_PLANES=[-16.013,-11.013,11.013,16.013],SEAT_MIN_CONTACT=12;
  function sideProfile(triangles,y0,z0,height,width,planes=SCAN_PLANES){
    const occupied=new Uint8Array(height*width),votes=new Uint8Array(height*width);
    for(const plane of planes){
      const segments=[];
      for(const t of triangles){
        const points=[];
        for(let i=0;i<3;i++){
          const a=i*3,b=((i+1)%3)*3,sa=t[a]-plane,sb=t[b]-plane;
          if((sa<0)!==(sb<0)){const k=sa/(sa-sb);points.push(t[a+1]+(t[b+1]-t[a+1])*k,t[a+2]+(t[b+2]-t[a+2])*k);}
        }
        if(points.length===4)segments.push(points);
      }
      // Plein = parité impaire dans les DEUX directions de balayage (les .dat ne sont pas parfaitement fermés).
      votes.fill(0);
      for(const across of [0,1]){
        const rows=across?width:height,cells=across?height:width,origin=across?z0:y0,start=across?y0:z0;
        for(let r=0;r<rows;r++){
          const line=origin+r+.517,hits=[];
          for(const s of segments){
            const a=s[across],b=s[2+across];
            if((a<line)!==(b<line))hits.push(s[1-across]+(line-a)/(b-a)*(s[3-across]-s[1-across]));
          }
          hits.sort((x,y)=>x-y);
          for(let c=0,n=0;c<cells;c++){
            const at=start+c+.519;
            while(n<hits.length&&hits[n]<at)n++;
            if(n%2)votes[across?c*width+r:r*width+c]++;
          }
        }
      }
      for(let i=0;i<votes.length;i++)if(votes[i]===2)occupied[i]=1;
    }
    return occupied;
  }
  function bestRiderPose(triangles,half,hubY,legLength){
    const y0=Math.floor(hubY)-110,z0=Math.floor(-half)-50,height=170,width=Math.ceil(2*half)+110;
    const profile=sideProfile(triangles,y0,z0,height,width);
    // Plans latéraux : c'est là que se trouvent les repose-pieds et les logements de jambes (invisibles sur les plans du centre).
    const flanks=sideProfile(triangles,y0,z0,height,width,SIDE_PLANES);
    // Pour chaque angle : les cases occupées par le corps (interdites) et celles qui doivent le soutenir, relatives à la hanche.
    const shapes=[];
    for(let angle=0;angle<=90;angle+=5){
      const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180),shape={angle,body:[],leg:[],seat:[],rest:[],side:[]};
      for(let dy=-44.5;dy<45;dy++)for(let dz=-44.5;dz<45;dz++){
        const along=dy*c-dz*s,across=dy*s+dz*c,r=Math.hypot(dy,dz),offset=(dy-.5)*width+(dz-.5);
        if(r<8.5||(dy<-6&&dy>-36&&Math.abs(dz)<7))shape.body.push(offset);   // hanches et buste
        else if(along>0&&along<legLength-1.5&&Math.abs(across)<8.5)shape.leg.push(offset);
        if(r>=8.5&&r<13&&dy>3)shape.seat.push(offset);
        if(along>=legLength-2&&along<legLength+5&&Math.abs(across)<10)shape.rest.push(offset);
        if(along>2&&along<legLength-2&&Math.abs(across)>=8.5&&Math.abs(across)<12.5)shape.side.push(offset);
      }
      shapes.push(shape);
    }
    const count=(list,base,grid=profile)=>{let n=0;for(let i=0;i<list.length;i++)n+=grid[base+list[i]];return n;};
    let best=null;
    for(let z=Math.ceil(-half+30);z<=half+8;z+=2)for(let y=Math.round(hubY)-55;y<=hubY-5;y+=2){
      const base=(y-y0)*width+(z-z0);
      for(const shape of shapes){
        const seat=count(shape.seat,base);
        if(seat<SEAT_MIN_CONTACT)continue;   // les hanches doivent reposer sur quelque chose
        const score=seat+.8*Math.min(count(shape.rest,base,flanks),60)+.3*count(shape.side,base)   // assise, pieds, cuisses calées
          -4*count(shape.body,base)-2.5*count(shape.leg,base)-1.5*count(shape.leg,base,flanks)    // rien ne doit traverser
          +3*y-3*Math.max(0,shape.angle-50);   // y vers le bas : on s'assoit au plus bas ; jambes tendues en dernier recours
        if(!best||score>best.score)best={score,y,z,angle:shape.angle};
      }
    }
    return best;
  }
  function scanRider(root,body,physical){
    const fwd=state.forward.clone(),left=new THREE.Vector3().crossVectors(UPV,fwd).normalize();
    const middle=physical[0].localCenter.clone().add(physical[1].localCenter).multiplyScalar(.5);
    const half=Math.abs(physical[0].localCenter.clone().sub(physical[1].localCenter).dot(fwd))/2/LDRAW_SCALE;
    const frameRot=new THREE.Matrix4().makeBasis(left,UPV,fwd).setPosition(middle);
    root.updateMatrixWorld(true);
    const toBike=frameRot.clone().invert().multiply(root.matrixWorld.clone().invert()),triangles=[],point=new THREE.Vector3();
    body.filter(o=>!isSteeringPart(o)).forEach(o=>{
      o.updateWorldMatrix(true,true);
      o.traverse(node=>{
        const position=node.isMesh&&node.geometry&&node.geometry.attributes.position;
        if(!position)return;
        const index=node.geometry.index,total=index?index.count:position.count,matrix=toBike.clone().multiply(node.matrixWorld);
        for(let i=0;i+2<total;i+=3){
          const t=[];
          for(let k=0;k<3;k++){
            point.fromBufferAttribute(position,index?index.getX(i+k):i+k).applyMatrix4(matrix);
            t.push(point.x/LDRAW_SCALE,-point.y/LDRAW_SCALE,-point.z/LDRAW_SCALE);
          }
          triangles.push(t);
        }
      });
    });
    const dims=typeof characterDimensions==='function'?characterDimensions():{};
    const legLength=clamp((dims.hip!==undefined?dims.hip:1.45)/LDRAW_SCALE-1,20,40);
    const found=bestRiderPose(triangles,half,0,legLength)||{y:-24,z:0,angle:45,score:0};
    // Guidon moulé avec la fourche (pas de pièce volant) : les extrémités les plus écartées, devant et au-dessus des hanches.
    if(!state.steerRig){
      const reach=[];
      for(const t of triangles)for(let i=0;i<9;i+=3)if(Math.abs(t[i])>18&&t[i+2]<found.z-10&&t[i+1]<found.y-2&&t[i+1]>found.y-52)reach.push([t[i],t[i+1],t[i+2]]);
      const out=reach.reduce((m,p)=>Math.max(m,Math.abs(p[0])),0),ends=reach.filter(p=>Math.abs(p[0])>out-5);
      if(ends.some(p=>p[0]>0)&&ends.some(p=>p[0]<0)){
        const mean=a=>ends.reduce((sum,p)=>sum+p[a],0)/ends.length,y=mean(1),z=mean(2);
        const center=ldu([0,y,z]).applyMatrix4(frameRot);
        const rim=[-1,1].map(side=>ldu([side*(out-3),y,z]).applyMatrix4(frameRot).sub(center));
        state.steerRig={bar:true,fixed:true,center,axis:UPV.clone(),radius:(out-3)*LDRAW_SCALE,rim,group:null,split:null};
      }
    }
    try{console.info('[Moto] pose du pilote trouvée : hanches y',found.y,'z',found.z,'· jambes',found.angle,'°');}catch(_){}
    return {kind:'auto',legs:found.angle,hip:[0,found.y,found.z],frameRot};
  }
   // essais en direct depuis la console : VehicleSystem.rider({legs,height,back})
  const ldu=a=>new THREE.Vector3(a[0],-a[1],-a[2]).multiplyScalar(LDRAW_SCALE);   // coordonnées .dat → repère local de la pièce en jeu
  const SIT_LIFT=.23;     // le pivot des hanches est au-dessus de la surface d'assise (était .38 : le conducteur flottait légèrement au-dessus du siège)
  const LEG_SIT=-Math.PI/2; // angle des jambes assises : cuisses exactement horizontales, à 90° du buste (était -1,32 rad ≈ 76°)
  // Le conducteur garde sa place d'origine (distance au volant et jambes réglées par computeSeat / fitSeatToLegs) : buste presque droit (≈ 6° maxi), pas de glissement
  // (MAX_DRIVER_SLIDE = 0 ; sinon les pieds traversent le tableau de bord). Ce sont les points de prise (GRIP_ARC) qui rapprochent les mains.
  const GRIP_ARC=.85,GRIP_INSET=.94;   // prise : arc vers le bas depuis le point latéral de la jante (rad) / fraction du rayon
  const DRIVER_HAND_REACH=.2;     // les doigts dépassent du centre de la main : il suffit que le CENTRE de la main arrive à cette distance de la jante
  const DRIVER_ARM_SPLAY_MAX=.8;   // rapprochement latéral maxi des bras vers la jante (rad)
  const MAX_DRIVER_LEAN=.1,MAX_DRIVER_SLIDE=0,_leanRest=new THREE.Vector3(),_leanPivot=new THREE.Vector3(),_slideDir=new THREE.Vector3();
  const SEAT_SETBACK=.35;   // recul supplémentaire du conducteur par rapport au volant (trop dedans auparavant)
  const state={root:null,objects:[],wheels:[],seat:null,forward:new THREE.Vector3(0,0,1),heading0:0,
    body:null,comLocal:new THREE.Vector3(),world:null,fwdLocal:[0,0,1],driverSitting:false,
    input:{forward:false,reverse:false,handbrake:false},steer:0,steerAngle:0,steerVisual:0,steerRig:null,leftLocal:new THREE.Vector3(1,0,0),qBase:new THREE.Quaternion(),levelQ:null,drv:{left:new THREE.Vector3(1,0,0),up:new THREE.Vector3(0,1,0),fwd:new THREE.Vector3(0,0,1),fromWheel:false},supportBoxes:[],fallbackHip:new THREE.Vector3(),seatHip:null,driverRig:null,camHold:0,lastYaw:0,slide:0,wheelbase:3.2,driving:false,flipped:0,spinRate:0,spec:null,ship:false,flight:null,thrusterPts:[],prevDist:null};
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
    // Jante (trou de roue) OU pneu (alésage de pneu, connecteur 'tyre') : les deux doivent faire partie de la roue. Avant, seule la jante était
    // reconnue : le pneu restait fixé au châssis (« root ») pendant que la jante suivait la suspension, le braquage et la rotation, d'où des pneus
    // qui se décollaient dès l'entrée dans la voiture. Même chose pour toute pièce qui s'emboîte sur la jante par le connecteur 'rim'.
    return connectorsOf(o).some(c=>(c.type==='whole'||c.type==='tyre')&&c.role==='input')&&isDiscShaped(o);
  }
  const isSteeringPart=o=>!!traitsOf(o).steering;
  const isThrusterPart=o=>!!traitsOf(o).thruster;   // réacteur (4868…) : fait voler l'assemblage
  const thrusterPower=o=>{const t=traitsOf(o).thruster;return t&&t.power>0?Number(t.power):1;};
  // Axe de rotation d'une roue, dans le repère local de la pièce (0 = X, 1 = Y, 2 = Z ; les axes du jeu sont ceux de LDraw, aux signes près).
  // 1) la fiche le déclare : {wheel:{axis:[0,0,1]}} (coordonnées LDraw de la pièce) ; 2) sinon la plus petite dimension, ce qui suppose une
  // roue plus étroite que large. Une jante « 8 x 8 » (largeur = diamètre) rend cette règle ambiguë : on le signale pour qu'elle soit déclarée.
  const warnedAxis=new Set();
  function wheelAxisIndex(o,dims){
    const declared=traitsOf(o).wheel,axis=declared&&declared.axis;
    // Priorité au repère mécanique réellement décrit dans le .dat : l'axe des alésages
    // tyre / rim / whole est l'axe de l'essieu. Cela évite de déduire l'axe d'une boîte
    // englobante, qui peut être faussée par les lèvres, nervures ou sous-pièces.
    let source=Array.isArray(axis)&&axis.length===3?axis:null;
    if(!source){
      const interfaces=connectorsOf(o).filter(c=>['tyre','rim','whole'].includes(c.type)&&Array.isArray(c.axis)&&c.axis.length===3);
      if(interfaces.length)source=interfaces[0].axis;
    }
    if(source){
      const a=source.map(v=>Math.abs(Number(v))||0),m=Math.max(...a);
      if(m>1e-5)return a.indexOf(m);
    }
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
    // Rattrapage : une roue dont le pion ou l'axe n'est pas reconnu reste « non reliée ». Si le groupe en a moins de 4, on adopte
    // les roues libres qui touchent son emprise, dans sa moitié basse.
    if(members.length&&clusterWheels(members.filter(isWheelPart)).length<(members.some(o=>isBikeFrame(o)||hasStubMount(o))?2:4)){
      const hull=new THREE.Box3();members.forEach(m=>hull.union(boxOf(m)));
      const limit=(hull.min.y+hull.max.y)/2,reach=hull.clone().expandByScalar(.6);
      all.forEach(o=>{
        if(!members.includes(o)&&o.parent===scene&&isWheelPart(o)&&centerOf(o).y<limit&&reach.intersectsBox(boxOf(o)))members.push(o);
      });
    }
    // Une entrée par ROUE (jante + pneu = une seule), et non par pièce : « au moins deux roues » ne doit pas être satisfait par une seule jante et son pneu.
    const wheels=clusterWheels(members.filter(isWheelPart)).map(cl=>cl.objects[0]);
    // Vaisseau = un volant (poste de conduite obligatoire) + au moins un réacteur relié à lui.
    const thrusters=members.filter(isThrusterPart),virtual=!isSteeringPart(steering);
    return {steering,origin,members,wheels,virtual,thrusters,ship:!virtual&&thrusters.length>0};
  }
  const isUsable=c=>!!c&&(c.ship||c.wheels.length>=2);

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

  // ---------- analyse aérodynamique de la forme ----------
  // Fonction pure (aucune dépendance à THREE) : on lui donne les pièces dans le repère du véhicule (x = latéral, y = haut, z = avant)
  // et elle renvoie les grandeurs qui comptent pour l'air. Le véhicule est voxélisé (0,2 u : une plaque = 2 voxels), puis :
  //  · surface frontale A = silhouette vue de l'avant (pas la boîte englobante : un nez effilé ou un toit bas comptent) ;
  //  · traînée de forme : le nez est lu sur la carte de profondeur (impact newtonien : une face qui regarde droit vers l'avant
  //    freine, une face inclinée dévie l'air), l'arrière de même (culot : un arrière tronqué crée un sillage, une queue effilée non),
  //    les roues à l'air libre comptent comme des cylindres, et le frottement croît avec la surface mouillée ;
  //  · ailerons : plaques fines, dégagées, avec de l'air qui passe dessous. Appui = incidence (géométrique + incidence de base, une
  //    plaque LEGO ne s'incline pas toujours) × surface, limité par le décrochage, réduit par l'allongement (une aile courte et
  //    large porte mal), avec la traînée induite qui va avec : plus d'appui coûte de la vitesse de pointe.
  // parts : [{m:[16 valeurs, matrice colonne→ « repère véhicule ← repère pièce »], boxes:[{min:[x,y,z],max:[x,y,z]}], wheel:bool}]
  const AERO={
    pitch:.2,
    window:2,           // demi-fenêtre (en voxels) pour lire une pente : lisse les escaliers que font les briques
    noseCd:.55,         // traînée d'une face plane qui regarde droit vers l'avant
    wheelCd:.7,         // roue à l'air libre (cylindre qui tourne), rapportée à sa surface frontale
    baseCd:.22,         // culot : arrière plat
    skin:.0022,         // frottement : × surface mouillée / surface frontale
    wingMaxThick:1.05,  // épaisseur maxi d'une aile (u) : une plaque, deux au plus
    wingSlot:.8,        // fente maxi entre deux plans d'une aile à plusieurs éléments (u)
    wingMaxStack:2.4,   // épaisseur totale maxi de l'empilement (u)
    wingMinGap:.5,      // vide mini sous l'aile (u)
    wingMinArea:1.2,
    wingMinChord:.6,    // corde mini (u) : une bordure d'une brique de large n'est pas une aile
    axleMargin:.15,     // une aile se trouve en porte-à-faux : au-delà des essieux (moins cette part de l'empattement), pas entre eux (toit)    // surface mini d'une aile (u²)
    wingBase:.14,       // incidence de base d'une plaque plate (rad)
    wingStall:.3,       // incidence de décrochage (rad)
    wingCl:1.4,         // portance maxi d'un profil (sans l'allongement)
    wingE:.8            // efficacité d'envergure (traînée induite)
  };
  function analyzeShape(parts,opt){
    const cfg=Object.assign({},AERO,opt||{});
    const tx=(m,p)=>[m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]];
    // boîtes dans le repère véhicule
    const mn=[Infinity,Infinity,Infinity],mx=[-Infinity,-Infinity,-Infinity];
    parts.forEach(pt=>{
      pt.bb=pt.boxes.map(b=>{
        const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
        for(let c=0;c<8;c++){
          const w=tx(pt.m,[c&1?b.max[0]:b.min[0],c&2?b.max[1]:b.min[1],c&4?b.max[2]:b.min[2]]);
          for(let a=0;a<3;a++){if(w[a]<lo[a])lo[a]=w[a];if(w[a]>hi[a])hi[a]=w[a];}
        }
        for(let a=0;a<3;a++){if(lo[a]<mn[a])mn[a]=lo[a];if(hi[a]>mx[a])mx[a]=hi[a];}
        return {lo,hi};
      });
    });
    if(!isFinite(mn[0]))return null;
    let s=cfg.pitch;
    while(((mx[0]-mn[0])/s+2)*((mx[1]-mn[1])/s+2)*((mx[2]-mn[2])/s+2)>6e6)s*=1.25;   // garde-fou mémoire pour les très grands véhicules
    const nx=Math.ceil((mx[0]-mn[0])/s)+1,ny=Math.ceil((mx[1]-mn[1])/s)+1,nz=Math.ceil((mx[2]-mn[2])/s)+1;
    const occ=new Uint8Array(nx*ny*nz),at=(i,j,k)=>(i*ny+j)*nz+k;
    const set=(i,j,k,l)=>{if(i<0||j<0||k<0||i>=nx||j>=ny||k>=nz)return;const q=at(i,j,k);if(occ[q]<l)occ[q]=l;};
    const range=(lo,hi,o)=>{let a=Math.ceil((lo-o)/s-.5),b=Math.floor((hi-o)/s-.5);if(b<a){a=b=Math.round(((lo+hi)/2-o)/s-.5);}return [a,b];};
    // pose les voxels de chaque boîte (les boîtes inclinées sont testées voxel par voxel dans leur repère)
    parts.forEach(pt=>{
      const m=pt.m,label=pt.wheel?2:1;
      const a=m[0],b=m[4],c=m[8],d=m[1],e=m[5],f=m[9],g=m[2],h=m[6],i=m[10];
      const det=a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);
      const inv=Math.abs(det)>1e-9?[(e*i-f*h)/det,(c*h-b*i)/det,(b*f-c*e)/det,(f*g-d*i)/det,(a*i-c*g)/det,(c*d-a*f)/det,(d*h-e*g)/det,(b*g-a*h)/det,(a*e-b*d)/det]:null;
      const aligned=[a,b,c,d,e,f,g,h,i].every(v=>Math.abs(v)<.02||Math.abs(Math.abs(v)-1)<.02);
      pt.boxes.forEach((box,n)=>{
        const bb=pt.bb[n],[i0,i1]=range(bb.lo[0],bb.hi[0],mn[0]),[j0,j1]=range(bb.lo[1],bb.hi[1],mn[1]),[k0,k1]=range(bb.lo[2],bb.hi[2],mn[2]);
        for(let ii=i0;ii<=i1;ii++)for(let jj=j0;jj<=j1;jj++)for(let kk=k0;kk<=k1;kk++){
          if(!aligned&&inv){
            const px=mn[0]+(ii+.5)*s-m[12],py=mn[1]+(jj+.5)*s-m[13],pz=mn[2]+(kk+.5)*s-m[14];
            const lx=inv[0]*px+inv[1]*py+inv[2]*pz,ly=inv[3]*px+inv[4]*py+inv[5]*pz,lz=inv[6]*px+inv[7]*py+inv[8]*pz;
            const t=s*.5;
            if(lx<box.min[0]-t||lx>box.max[0]+t||ly<box.min[1]-t||ly>box.max[1]+t||lz<box.min[2]-t||lz>box.max[2]+t)continue;
          }
          set(ii,jj,kk,label);
        }
      });
    });
    // ----- silhouette, profondeur avant/arrière (le long de z), volume, surface mouillée -----
    const NONE=-1,sil=new Uint8Array(nx*ny),zf=new Int16Array(nx*ny).fill(NONE),zr=new Int16Array(nx*ny).fill(NONE),lf=new Uint8Array(nx*ny);
    let voxels=0,faces=0;
    for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){
      let first=NONE,last=NONE;
      for(let k=0;k<nz;k++)if(occ[at(i,j,k)]){if(first===NONE)first=k;last=k;}
      if(first!==NONE){sil[i*ny+j]=1;zr[i*ny+j]=first;zf[i*ny+j]=last;lf[i*ny+j]=occ[at(i,j,last)];}
    }
    for(let i=0;i<nx;i++)for(let j=0;j<ny;j++)for(let k=0;k<nz;k++){
      if(!occ[at(i,j,k)])continue;voxels++;
      if(i===0||!occ[at(i-1,j,k)])faces++;if(i===nx-1||!occ[at(i+1,j,k)])faces++;
      if(j===0||!occ[at(i,j-1,k)])faces++;if(j===ny-1||!occ[at(i,j+1,k)])faces++;
      if(k===0||!occ[at(i,j,k-1)])faces++;if(k===nz-1||!occ[at(i,j,k+1)])faces++;
    }
    let cells=0;for(let q=0;q<sil.length;q++)cells+=sil[q];
    if(!cells)return null;
    const A=cells*s*s,V=voxels*s*s*s,wet=faces*s*s;
    let cyS=0;for(let i=0;i<nx;i++)for(let j=0;j<ny;j++)if(sil[i*ny+j])cyS+=mn[1]+(j+.5)*s;
    const centroidY=cyS/cells;     // hauteur du centre de poussée de la traînée
    // pente locale d'une carte de profondeur (cellules de silhouette seulement ; différence centrée, sinon unilatérale)
    const W=cfg.window;
    const slope=(arr,i,j,di,dj)=>{
      const c=arr[i*ny+j],ia=i+di*W,ja=j+dj*W,ib=i-di*W,jb=j-dj*W;
      const va=ia>=0&&ja>=0&&ia<nx&&ja<ny&&sil[ia*ny+ja]?arr[ia*ny+ja]:null,vb=ib>=0&&jb>=0&&ib<nx&&jb<ny&&sil[ib*ny+jb]?arr[ib*ny+jb]:null;
      if(va!==null&&vb!==null)return (va-vb)/(2*W);
      if(va!==null)return (va-c)/W;
      if(vb!==null)return (c-vb)/W;
      return 0;
    };
    let front=0,base=0,wheelCells=0;
    for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){
      const q=i*ny+j;if(!sil[q])continue;
      const gx=slope(zf,i,j,1,0),gy=slope(zf,i,j,0,1),rx=slope(zr,i,j,1,0),ry=slope(zr,i,j,0,1);
      front+=lf[q]===2?(wheelCells++,cfg.wheelCd/cfg.noseCd):1/(1+gx*gx+gy*gy);
      base+=1/(1+rx*rx+ry*ry);
    }
    const CdFront=cfg.noseCd*front/cells,CdBase=cfg.baseCd*base/cells,CdSkin=cfg.skin*wet/A;
    const CdBody=CdFront+CdBase+CdSkin;

    // ----- ailerons -----
    // plus bas voxel de roue = le sol (sinon le bas du véhicule)
    let groundJ=0;
    {let lowest=ny;for(let i=0;i<nx;i++)for(let j=0;j<ny&&j<lowest;j++)for(let k=0;k<nz;k++)if(occ[at(i,j,k)]===2){lowest=j;break;}groundJ=lowest<ny?lowest:0;}
    const top=new Int16Array(nx*nz).fill(NONE),cand=new Uint8Array(nx*nz),elem=new Uint8Array(nx*nz),maxT=Math.round(cfg.wingMaxThick/s),minGap=Math.round(cfg.wingMinGap/s),slot=Math.round(cfg.wingSlot/s),maxStack=Math.round(cfg.wingMaxStack/s);
    for(let i=0;i<nx;i++)for(let k=0;k<nz;k++){
      let j=ny-1;while(j>=0&&!occ[at(i,j,k)])j--;
      if(j<0)continue;
      top[i*nz+k]=j;
      // empilement d'éléments minces séparés de fentes étroites (aile à plusieurs plans) : on descend jusqu'à de l'air franc
      let elements=0,total=0,jj=j,ok=true;
      for(;;){
        let t=0;while(jj>=0&&occ[at(i,jj,k)]){t++;jj--;}
        if(t>maxT){ok=false;break;}
        elements++;total+=t;
        let gap=0,g=jj;while(g>=groundJ&&!occ[at(i,g,k)]){gap++;g--;}
        if(gap>=minGap)break;                       // de l'air franc sous l'aile
        if(g<groundJ||gap>slot||elements>=3){ok=false;break;}
        jj=g;
      }
      if(!ok||total>maxStack)continue;
      elem[i*nz+k]=elements;
      // de l'air doit passer sous l'aile : rien derrière ou rien devant, sur la rangée juste dessous
      const row=i*ny+jj;
      if(zr[row]!==NONE&&zr[row]<k&&zf[row]>k)continue;     // quelque chose sous l'aile des deux côtés : c'est un toit, pas une aile
      if(zr[row]!==NONE&&zr[row]<k&&zf[row]===NONE)continue;
      if(cfg.axles){   // seulement dans les porte-à-faux avant / arrière
        const zc=mn[2]+(k+.5)*s,wb=cfg.axles[1]-cfg.axles[0],m=cfg.axleMargin*wb;
        if(zc<cfg.axles[1]-m&&zc>cfg.axles[0]+m)continue;
      }
      cand[i*nz+k]=1;
    }
    // composantes connexes (4-voisinage, marche de hauteur ≤ 3 voxels)
    const comp=new Int32Array(nx*nz).fill(-1),comps=[];
    for(let i=0;i<nx;i++)for(let k=0;k<nz;k++){
      if(!cand[i*nz+k]||comp[i*nz+k]>=0)continue;
      const id=comps.length,stack=[[i,k]],cellsC=[];comp[i*nz+k]=id;
      while(stack.length){
        const [ci,ck]=stack.pop();cellsC.push([ci,ck]);
        for(const [di,dk] of [[1,0],[-1,0],[0,1],[0,-1]]){
          const ni=ci+di,nk=ck+dk;if(ni<0||nk<0||ni>=nx||nk>=nz)continue;
          const q=ni*nz+nk;if(!cand[q]||comp[q]>=0||Math.abs(top[q]-top[ci*nz+ck])>3)continue;
          comp[q]=id;stack.push([ni,nk]);
        }
      }
      comps.push(cellsC);
    }
    let ClS=0,wingDragArea=0,wingArea=0,wings=0;const cp=[0,0,0];let cpw=0;
    comps.forEach((cellsC,id)=>{
      const area=cellsC.length*s*s;if(area<cfg.wingMinArea)return;
      let imin=1e9,imax=-1e9;cellsC.forEach(([ci])=>{if(ci<imin)imin=ci;if(ci>imax)imax=ci;});
      const span=Math.max(.5,(imax-imin+1)*s),AR=span*span/area,fAR=AR/(AR+2);
      if(area/span<cfg.wingMinChord)return;
      let sum=0,cx=0,cy=0,cz=0,cw=0;
      cellsC.forEach(([ci,ck])=>{
        const h0=top[ci*nz+ck],at2=kk=>{const q=ci*nz+kk;return kk>=0&&kk<nz&&comp[q]===id?top[q]:null;};
        const a=at2(ck+W),b=at2(ck-W);
        const dh=a!==null&&b!==null?(a-b)/(2*W):a!==null?(a-h0)/W:b!==null?(h0-b)/W:0;   // pente de l'extrados le long de z
        const alpha=-Math.atan(dh)+cfg.wingBase,x=Math.min(1,Math.abs(alpha)/cfg.wingStall);
        let cl=cfg.wingCl*(1+.45*(elem[ci*nz+ck]-1))*Math.sin(x*Math.PI/2)*Math.sign(alpha);
        if(Math.abs(alpha)>cfg.wingStall)cl*=1-.5*Math.min(1,(Math.abs(alpha)-cfg.wingStall)/(2*cfg.wingStall));   // décrochage : l'appui retombe
        const w=cl*s*s;sum+=w;
        cx+=w*(mn[0]+(ci+.5)*s);cy+=w*(mn[1]+(h0+.5)*s);cz+=w*(mn[2]+(ck+.5)*s);cw+=w;
      });
      const cls=sum*fAR;
      ClS+=cls;wingArea+=area;wings++;
      wingDragArea+=cls*cls/(Math.PI*span*span*cfg.wingE)+.03*area;                       // traînée induite + traînée de profil
      if(Math.abs(cw)>1e-9){const wgt=cls;cp[0]+=wgt*cx/cw;cp[1]+=wgt*cy/cw;cp[2]+=wgt*cz/cw;cpw+=wgt;}
    });
    if(Math.abs(cpw)>1e-9){cp[0]/=cpw;cp[1]/=cpw;cp[2]/=cpw;}
    return {
      A,V,wet,centroidY,Cd:CdBody,CdFront,CdBase,CdSkin,wheelShare:wheelCells/cells,
      wingArea,wings,ClS,wingDragArea,cp:cpw?cp:null,
      CdA:CdBody*A+wingDragArea,
      size:[(nx)*s,(ny)*s,(nz)*s],origin:mn,pitch:s,groundY:mn[1]+groundJ*s
    };
  }

  // Profil de performance du véhicule, calculé une fois à la construction : forme (analyzeShape) + roues + masse.
  function computeSpec(root,members,wheelObjects,physical,forward,leftDir,comLocal,hitBox){
    root.updateMatrixWorld(true);
    const carFromRoot=new THREE.Matrix4().makeBasis(leftDir,UPV.clone(),forward.clone()).invert(),rootInv=root.matrixWorld.clone().invert(),parts=[];
    members.forEach(o=>{
      o.updateMatrixWorld(true);
      let boxes=(o.userData.partBoxes||[]).map(b=>({min:[b.min[0],b.min[1],b.min[2]],max:[b.max[0],b.max[1],b.max[2]]}));
      if(!boxes.length&&o.geometry){
        if(!o.geometry.boundingBox)o.geometry.computeBoundingBox();
        const g=o.geometry.boundingBox;if(g)boxes=[{min:g.min.toArray(),max:g.max.toArray()}];
      }
      if(!boxes.length)return;
      parts.push({m:carFromRoot.clone().multiply(rootInv).multiply(o.matrixWorld).elements.slice(),boxes,wheel:wheelObjects.has(o)});
    });
    const axleZ=physical.map(w=>w.localCenter.dot(forward));
    let a=null;
    try{a=analyzeShape(parts,{axles:axleZ.length?[Math.min(...axleZ),Math.max(...axleZ)]:null});}
    catch(e){console.warn('[Véhicule] analyse aérodynamique impossible, valeurs par défaut :',e);}
    if(!a){   // repli : une caisse moyenne
      const sz=hitBox.getSize(new THREE.Vector3());
      a={A:Math.max(1,sz.x*sz.y*.75),V:Math.max(1,sz.x*sz.y*sz.z*.5),Cd:.5,ClS:0,wingArea:0,wings:0,cp:null,centroidY:comLocal.y,wheelShare:0};
      a.CdA=a.Cd*a.A;
    }
    const V=Math.max(1,a.V);
    let R=physical.reduce((s,w)=>s+w.radius*w.drive,0);R=clamp(R,.3,8);
    const dragK=clamp(TUNE.airDrag*a.CdA/V,.0008,.03);
    const wingK=clamp(TUNE.airDownforce*a.ClS/V,-.004,.02),floorK=TUNE.groundEffect;
    // Centre de poussée de l'appui : décalage avant/arrière par rapport au centre de masse (les ailerons avant chargent l'avant, etc.)
    const cpRel=new THREE.Vector3();
    if(a.cp)cpRel.copy(leftDir).multiplyScalar(a.cp[0]).addScaledVector(UPV,a.cp[1]).addScaledVector(forward,a.cp[2]).sub(comLocal);
    cpRel.addScaledVector(leftDir,-cpRel.dot(leftDir));   // pas de décalage latéral : l'appui ne doit pas faire rouler la voiture
    const dragRel=new THREE.Vector3(0,clamp(a.centroidY-comLocal.y,-3,3),0);
    const vRev=TUNE.revSpeed*Math.pow(R,.75),coast=TUNE.coast*clamp(Math.sqrt(TUNE.rollRef/R),.6,1.5);
    // vitesse de pointe : là où la poussée du moteur (qui s'éteint vers vRev) égale roulement + traînée
    let lo=0,hi=vRev;
    for(let i=0;i<40;i++){const v=(lo+hi)/2;if(TUNE.engine*(1-Math.pow(v/vRev,1.5))-coast-dragK*v*v>0)lo=v;else hi=v;}
    const spec={shape:a,mass:0,R,vRev,topSpeed:Math.max(4,lo),topReverse:clamp(.3*vRev,5,16),coast,dragK,wingK,floorK,downK:wingK+floorK,
      cpRel:[cpRel.x,cpRel.y,cpRel.z],dragRel:[dragRel.x,dragRel.y,dragRel.z]};
    if(typeof console!=='undefined'&&console.info)console.info('[Véhicule] profil : S='+a.A.toFixed(1)+' Cx='+a.Cd.toFixed(2)+' (Cx·S/volume='+(a.CdA/V).toFixed(3)+') ailerons='+(a.wings||0)+
      ' appui à vitesse maxi='+(spec.downK*spec.topSpeed*spec.topSpeed/26).toFixed(2)+' g · roues R='+R.toFixed(2)+' → vitesse maxi ≈ '+spec.topSpeed.toFixed(0)+' u/s');
    return spec;
  }

  // ----- Volant 3829c01 = socle (3829a) + volant (3828) : deux pièces, mais UN seul objet 3D -----
  // Quand le volant braque, seul le volant (3828) doit tourner ; le socle (3829a) reste fixé à la caisse. Comme l'objet 3D de la pièce
  // complète regroupe les deux, on le sépare à l'entrée en conduite (splitSteeringWheel) et on remet la pièce d'origine à la sortie
  // (restoreSteeringSplit). Les triangles sont répartis par leur position dans le repère du volant, calculé à partir de 3829c01.dat :
  //   3829c01 = 3829a à l'identité + 3828 posé en (0,-26.32,-0.24) avec la matrice [0 0 1 / -0.8 0.6 0 / -0.6 -0.8 0],
  //   donc l'axe du volant (l'axe Y de 3828) est (0,0.6,-0.8) dans le repère de la pièce complète. Valeurs en LDU.
  // Le tube du socle (r ≤ 4) pénètre dans le moyeu du volant et l'anneau du moyeu (r 4 à 6, plan y = 6) reste côté socle : ce sont des
  // surfaces de révolution complètes autour de l'axe, que la rotation ne rend pas visibles. On évite le plan y = 6 : la bande plate du
  // haut de la colonne du socle (12 de large) s'y trouve, elle ne doit surtout pas tourner.
  const STEER_SPLIT={
    box:[[-20,-38.72,-10.24],[20,8,10]],   // boîte englobante de 3829c01 (sert à estimer l'échelle et à centrer)
    origin:[0,-26.32,-.24],                // centre du volant
    axis:[0,.6,-.8],                       // axe du volant
    rim:14,                                // rayon extérieur de la jante (3828 : 4-4edge × 14)
    yMin:-3,yMax:5.5,rMax:15.5             // volume du volant le long de son axe et en rayon (le volant va de -2 à 6, jusqu'à r = 14)
  };
  // Cherche si `so` (pièce ou groupe de pièces) a la forme de 3829c01, dans quelle échelle / orientation / position (le repère local peut
  // être celui de LDraw, retourné en Y et Z, mis à l'échelle LDRAW_SCALE, voire recentré), puis sépare chaque maillage en deux. Renvoie
  // null (rien n'est modifié) si la pièce n'est pas reconnue : l'ancien comportement (toute la pièce tourne) s'applique alors.
  function splitSteeringWheel(so){
    const C=STEER_SPLIT;
    so.updateWorldMatrix(true,true);
    const soInv=so.matrixWorld.clone().invert(),entries=[];
    so.traverse(n=>{
      if(!n.isMesh||n.isInstancedMesh||n.isSkinnedMesh||!n.geometry||!n.geometry.attributes||!n.geometry.attributes.position)return;
      entries.push({mesh:n,toSo:soInv.clone().multiply(n.matrixWorld)});
    });
    if(!entries.length)return null;
    // 1) sommets dans le repère local de la pièce
    const v=new THREE.Vector3(),bb=new THREE.Box3();
    entries.forEach(e=>{
      const p=e.mesh.geometry.attributes.position;e.pos=new Float32Array(p.count*3);
      for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i).applyMatrix4(e.toSo);e.pos[3*i]=v.x;e.pos[3*i+1]=v.y;e.pos[3*i+2]=v.z;bb.expandByPoint(v);}
    });
    if(bb.isEmpty())return null;
    const size=bb.getSize(new THREE.Vector3()),cen=bb.getCenter(new THREE.Vector3());
    const ref=[0,1,2].map(i=>C.box[1][i]-C.box[0][i]),refC=[0,1,2].map(i=>(C.box[1][i]+C.box[0][i])/2);
    // 2) hypothèses : échelle k, signes de Y et de Z, origine. On compte les sommets qui tombent sur la jante (cercles de rayon 14 à ±2 de
    //    l'axe) ; la bonne hypothèse en trouve une centaine, les autres presque aucun.
    const ks=[];
    if(typeof LDRAW_SCALE!=='undefined'&&LDRAW_SCALE>0)ks.push(LDRAW_SCALE);
    ks.push((size.x/ref[0]+size.y/ref[1]+size.z/ref[2])/3,1);
    const A=C.axis,O=C.origin;
    // coordonnées LDraw (repère de la pièce complète) d'un sommet local, selon l'hypothèse
    const ldu=(a,i,k,sy,sz,o,out)=>{out[0]=(a[i]-o[0])/k;out[1]=sy*(a[i+1]-o[1])/k;out[2]=sz*(a[i+2]-o[2])/k;};
    const rimHits=(k,sy,sz,o,tol,visit)=>{
      let n=0;const q=[0,0,0];
      entries.forEach(e=>{const a=e.pos;for(let i=0;i<a.length;i+=3){
        ldu(a,i,k,sy,sz,o,q);
        const dx=q[0]-O[0],dy=q[1]-O[1],dz=q[2]-O[2],h=dx*A[0]+dy*A[1]+dz*A[2];
        const r=Math.hypot(dx-h*A[0],dy-h*A[1],dz-h*A[2]);
        if(Math.abs(r-C.rim)<=tol&&Math.abs(Math.abs(h)-2)<=tol){n++;if(visit)visit(a[i],a[i+1],a[i+2]);}
      }});
      return n;
    };
    let best=null;
    ks.forEach(k=>{
      if(!(k>0)||!isFinite(k))return;
      [1,-1].forEach(sy=>[1,-1].forEach(sz=>{
        const centered=[cen.x-k*refC[0],cen.y-sy*k*refC[1],cen.z-sz*k*refC[2]];
        [[0,0,0],centered].forEach(o=>{
          const n=rimHits(k,sy,sz,o,.5);
          if(!best||n>best.n)best={n,k,sy,sz,o:o.slice()};
        });
      }));
    });
    if(!best||best.n<40)return null;
    // 3) affinage de l'origine : le centre des sommets de la jante est le centre du volant
    for(let pass=0;pass<2;pass++){
      const c=new THREE.Vector3();let n=0;
      rimHits(best.k,best.sy,best.sz,best.o,.8,(x,y,z)=>{c.x+=x;c.y+=y;c.z+=z;n++;});
      if(n<40)break;
      c.multiplyScalar(1/n);
      best.o=[c.x-best.k*O[0],c.y-best.sy*best.k*O[1],c.z-best.sz*best.k*O[2]];
    }
    const {k,sy,sz,o}=best;
    // 4) répartition des triangles : volant = dans le volume du volant autour de son axe
    const q=[0,0,0],isWheelTri=(a,i0,i1,i2)=>{
      const m=[(a[3*i0]+a[3*i1]+a[3*i2])/3,(a[3*i0+1]+a[3*i1+1]+a[3*i2+1])/3,(a[3*i0+2]+a[3*i1+2]+a[3*i2+2])/3];
      ldu(m,0,k,sy,sz,o,q);
      const dx=q[0]-O[0],dy=q[1]-O[1],dz=q[2]-O[2],h=dx*A[0]+dy*A[1]+dz*A[2];
      if(h<C.yMin||h>C.yMax)return false;
      return Math.hypot(dx-h*A[0],dy-h*A[1],dz-h*A[2])<=C.rMax;
    };
    const attrGet=(a,i,c)=>a.isInterleavedBufferAttribute?a.data.array[i*a.data.stride+a.offset+c]:a.array[i*a.itemSize+c];
    const buildGeometry=(src,vi,groups)=>{
      const g=new THREE.BufferGeometry(),n=vi.length;
      for(const name in src.attributes){
        const a=src.attributes[name],s=a.itemSize,arr=new (a.isInterleavedBufferAttribute?a.data.array.constructor:a.array.constructor)(n*s);
        for(let i=0;i<n;i++)for(let c=0;c<s;c++)arr[i*s+c]=attrGet(a,vi[i],c);
        g.setAttribute(name,new THREE.BufferAttribute(arr,s,a.normalized));
      }
      groups.forEach(x=>g.addGroup(x.start,x.count,x.materialIndex));
      return g;
    };
    let wheelTris=0;
    entries.forEach(e=>{
      const geo=e.mesh.geometry,idx=geo.index,total=idx?idx.count:geo.attributes.position.count,tris=Math.floor(total/3);
      const grouped=!!(geo.groups&&geo.groups.length),groups=grouped?geo.groups:[{start:0,count:tris*3,materialIndex:0}];
      const out=[{vi:[],gr:[]},{vi:[],gr:[]}];
      groups.forEach(g=>{
        const first=Math.ceil(g.start/3),last=Math.min(tris,Math.floor((g.start+g.count)/3)),from=[-1,-1];
        for(let t=first;t<last;t++){
          const i0=idx?idx.getX(3*t):3*t,i1=idx?idx.getX(3*t+1):3*t+1,i2=idx?idx.getX(3*t+2):3*t+2;
          const side=isWheelTri(e.pos,i0,i1,i2)?1:0,s=out[side];
          if(from[side]<0)from[side]=s.vi.length;
          s.vi.push(i0,i1,i2);
        }
        [0,1].forEach(side=>{if(from[side]>=0&&grouped)out[side].gr.push({start:from[side],count:out[side].vi.length-from[side],materialIndex:g.materialIndex});});
      });
      e.out=out;wheelTris+=out[1].vi.length/3;e.geo=geo;
    });
    if(wheelTris<100)return null;       // pas de volant reconnu dans ces maillages : on ne touche à rien
    // 5) tout est validé : on fabrique les géométries (la géométrie d'origine, éventuellement partagée entre pièces identiques, n'est pas modifiée)
    const parts=[];
    entries.forEach(e=>{
      if(!e.out[1].vi.length)return;
      parts.push({mesh:e.mesh,original:e.geo,standGeo:buildGeometry(e.geo,e.out[0].vi,e.out[0].gr),wheelGeo:buildGeometry(e.geo,e.out[1].vi,e.out[1].gr)});
    });
    return {
      parts,
      pivot:new THREE.Vector3(o[0]+k*O[0],o[1]+sy*k*O[1],o[2]+sz*k*O[2]),   // centre du volant, repère local de la pièce
      axis:new THREE.Vector3(A[0],sy*A[1],sz*A[2]).normalize(),               // axe du volant, repère local de la pièce
      // Repère d'origine du poste de conduite, dans le repère local de la pièce : en LDraw le haut est -Y et l'avant est -Z. Le volant
      // est toujours posé de sorte que le conducteur soit droit : c'est lui, et non le haut du monde, qui donne l'orientation du conducteur.
      up:new THREE.Vector3(0,-sy,0),fwd:new THREE.Vector3(0,0,-sz),
      rim:k*C.rim
    };
  }
  // Remet la pièce complète d'origine (en conduite, le socle et le volant sont deux maillages distincts).
  function restoreSteeringSplit(rig){
    if(!rig||!rig.split)return;
    rig.split.forEach(p=>{
      if(p.wheelMesh&&p.wheelMesh.parent)p.wheelMesh.parent.remove(p.wheelMesh);
      p.mesh.geometry=p.original;
      p.standGeo.dispose();p.wheelGeo.dispose();
    });
    rig.split=null;
  }

  function buildVehicle(candidate){
    const members=candidate.members.filter(o=>o.parent===scene);
    const bounds=new THREE.Box3();members.forEach(o=>bounds.union(boxOf(o)));
    const pivotOrigin=bounds.isEmpty()?candidate.origin.clone():bounds.getCenter(new THREE.Vector3());
    const steeringBox=boxOf(candidate.steering),steeringCenter=steeringBox.getCenter(new THREE.Vector3());
    const ship=!!candidate.ship;   // vaisseau : pas de roues motrices, les roues éventuelles restent de simples pièces de la coque
    const wheelClusters=ship?[]:clusterWheels(members.filter(isWheelPart));
    if(!ship&&wheelClusters.length<2)return false;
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
    const wheelCentroid=ship?root.worldToLocal(bounds.getCenter(new THREE.Vector3())):wheelData.reduce((s,w)=>s.add(w.localCenter),new THREE.Vector3()).multiplyScalar(1/wheelData.length);
    const steerLocal=root.worldToLocal(steeringCenter.clone());
    const side=steerLocal.clone().sub(wheelCentroid).dot(forward);
    // Indice de direction donné par la colonne du volant : un volant est incliné, sa face regarde le conducteur, donc vers l'arrière ET vers le haut.
    // Le critère « le volant est devant le centre des roues » est faux quand le volant est entre les essieux ou au-dessus de l'essieu arrière
    // (le conducteur se retrouvait alors dos au volant, « à l'envers dans la voiture »). La colonne tranche quand elle est nettement inclinée.
    let columnForward=null,columnAxis=null;   // columnAxis : axe horizontal de la colonne, de sens incertain (colonne presque horizontale)
    if(!candidate.virtual){
      try{
        const so=candidate.steering;so.updateMatrixWorld(true);
        const lb=new THREE.Box3().makeEmpty();
        (so.userData.partBoxes||[]).forEach(pb=>lb.union(new THREE.Box3(new THREE.Vector3(...pb.min),new THREE.Vector3(...pb.max))));
        if(!lb.isEmpty()){
          const d=lb.getSize(new THREE.Vector3()),arr=[d.x,d.y,d.z],order=[0,1,2].sort((i,j)=>arr[i]-arr[j]);
          if(arr[order[0]]<.7*arr[order[1]]){
            const la=new THREE.Vector3();la.setComponent(order[0],1);
            const toRootS=root.matrixWorld.clone().invert().multiply(so.matrixWorld);
            const col=la.transformDirection(toRootS).normalize();
            if(col.y<0)col.negate();                                   // la face du volant regarde vers le haut (vers le visage du conducteur)
            const hz2=Math.hypot(col.x,col.z);
            if(hz2>.3)columnAxis=new THREE.Vector3(col.x,0,col.z).divideScalar(hz2);
            if(col.y>=.2&&col.y<=.92&&hz2>.3)columnForward=new THREE.Vector3(-col.x,0,-col.z).divideScalar(hz2);   // le conducteur est derrière : l'avant est à l'opposé
          }
        }
      }catch(_){columnForward=null;}
    }
    if(ship){
      // Vaisseau : même principe que la voiture, où l'avant se déduit du POSTE DE CONDUITE (colonne du volant) et non de la forme de la caisse.
      //  1) colonne du volant inclinée : le pilote est derrière, l'avant est à l'opposé (règle exacte des voitures) ;
      //  2) colonne presque horizontale : son axe donne la droite sur laquelle se trouve l'avant, le sens est celui des réacteurs vers le volant ;
      //  3) sinon : les réacteurs sont à l'arrière, le nez est du côté du volant ; la direction est alignée sur l'axe de la pièce « volant » le plus proche
      //     (jamais une diagonale : un réacteur décalé de côté ne doit pas faire pivoter le pilote) ;
      //  4) à défaut, le regard du joueur.
      const tc=new THREE.Vector3();candidate.thrusters.forEach(t=>tc.add(root.worldToLocal(centerOf(t))));tc.multiplyScalar(1/candidate.thrusters.length);
      const d=steerLocal.clone().sub(tc);d.y=0;
      const hasD=d.length()>.9;if(hasD)d.normalize();
      let rule='regard';
      if(columnForward){forward.copy(columnForward);rule='colonne du volant';}
      else if(columnAxis&&hasD){forward.copy(columnAxis);if(forward.dot(d)<0)forward.negate();rule='axe de la colonne + réacteurs';}
      else if(hasD){
        let best=null,bestDot=0;
        const so=candidate.steering;so.updateMatrixWorld(true);
        const toRootS=root.matrixWorld.clone().invert().multiply(so.matrixWorld);
        [[1,0,0],[0,1,0],[0,0,1]].forEach(a=>{
          const v=new THREE.Vector3(a[0],a[1],a[2]).transformDirection(toRootS);v.y=0;
          if(v.length()<.7)return;v.normalize();
          const dd=v.dot(d);if(Math.abs(dd)>Math.abs(bestDot)){bestDot=dd;best=v;}
        });
        if(best){forward.copy(best);if(bestDot<0)forward.negate();}else forward.copy(d);
        rule='axe du volant + réacteurs';
      }else{const view=typeof yaw==='number'?new THREE.Vector3(-Math.sin(yaw),0,-Math.cos(yaw)):new THREE.Vector3(0,0,1);forward.copy(view);}
      try{console.info('[Vaisseau] avant déterminé par : '+rule,'· réacteurs',candidate.thrusters.length);}catch(_){}
    }else if(candidate.virtual){
      // Pas de volant : l'avant est le sens dans lequel le joueur regarde (axe des roues ⟂ à ce sens).
      const view=typeof yaw==='number'?new THREE.Vector3(-Math.sin(yaw),0,-Math.cos(yaw)):new THREE.Vector3(0,0,1);
      if(forward.dot(view)<0)forward.negate();
    }else if(columnForward&&Math.abs(side)<.6&&Math.abs(forward.dot(columnForward))>.35){
      if(forward.dot(columnForward)<0)forward.negate();
    }else if(side<-.15)forward.negate();
    else if(Math.abs(side)<=.15&&forward.z<0)forward.negate();
    // MOTO = deux roues EN LIGNE (l'une derrière l'autre), quel que soit le modèle. Deux roues côte à côte sur un essieu n'en sont pas une.
    let frame=null,frameRot=null,bike=false;
    if(!ship&&wheelClusters.length===2){
      const [first,second]=wheelClusters.map(cl=>cl.objects.reduce((sum,o)=>sum.add(root.worldToLocal(centerOf(o))),new THREE.Vector3()).multiplyScalar(1/cl.objects.length));
      const line=first.clone().sub(second);line.y=0;
      const flat=forward.clone().setY(0).normalize();
      bike=line.length()>1&&Math.abs(line.clone().normalize().dot(flat))>.85;
      if(bike){
        frame=members.find(isBikeFrame)||null;
        if(frame){   // fiche : l'avant est celui du châssis
          frame.updateMatrixWorld(true);
          frameRot=root.matrixWorld.clone().invert().multiply(frame.matrixWorld);
          forward=new THREE.Vector3(0,0,1).transformDirection(frameRot);
        }else{       // sans fiche : l'avant est du côté du guidon, sinon du côté le plus haut (fourche, carénage)
          line.normalize();
          const middle=first.clone().add(second).multiplyScalar(.5);
          const bar=members.find(isSteeringPart);
          let side=bar?root.worldToLocal(centerOf(bar)).sub(middle).dot(line):0;
          if(Math.abs(side)<.3){
            let top=-Infinity;
            members.filter(o=>!wheelObjects.has(o)).forEach(o=>{
              // Les vrais sommets : une moto d'une seule pièce a la même boîte englobante à l'avant et à l'arrière.
              o.updateWorldMatrix(true,true);
              o.traverse(node=>{
                const position=node.isMesh&&node.geometry&&node.geometry.attributes.position;
                if(!position)return;
                const point=new THREE.Vector3(),toRoot=root.matrixWorld.clone().invert().multiply(node.matrixWorld);
                for(let i=0;i<position.count;i++){
                  point.fromBufferAttribute(position,i).applyMatrix4(toRoot);
                  const along=point.clone().sub(middle).dot(line);
                  if(Math.abs(along)>.5&&point.y>top+1e-3){top=point.y;side=along;}
                }
              });
            });
          }
          forward=line.multiplyScalar(side<0?-1:1);
        }
      }
    }
    state.bike=bike;state.lean=0;state.bikeRider=null;
    // Repère du conducteur strictement orthonormé et direct (gauche, haut, avant) : un « avant » légèrement penché (axe de roue pas tout à fait
    // horizontal) donnait une base oblique, donc un quaternion déformé : personnage couché ou retourné.
    forward.addScaledVector(UPV,-forward.dot(UPV));
    if(forward.lengthSq()<1e-6)forward.set(0,0,1);
    forward.normalize();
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
    // Repère du CONDUCTEUR (gauche, haut, avant), dans le repère du véhicule. Par défaut : celui du véhicule (haut du monde, avant du véhicule).
    // Si le volant est reconnu, il fait foi : la pièce est toujours posée de sorte que le conducteur soit droit devant elle, donc son
    // orientation réelle (quelle que soit son inclinaison : voiture penchée, vaisseau cabré, sur le côté…) donne le haut et l'avant du conducteur.
    // Les roues et la physique gardent le repère du véhicule ci-dessus.
    let earlySplit=null;
    const drv=state.drv;drv.left.copy(leftDir);drv.up.copy(UPV);drv.fwd.copy(forward);drv.fromWheel=false;
    if(!bike&&!candidate.virtual&&candidate.steering.parent===root){
      try{earlySplit=splitSteeringWheel(candidate.steering);}catch(error){console.warn('[Véhicule] séparation du volant et du socle impossible, toute la pièce tournera :',error);earlySplit=null;}
      if(earlySplit){
        const so=candidate.steering;so.updateMatrixWorld(true);
        const rot=new THREE.Matrix4().extractRotation(root.matrixWorld.clone().invert().multiply(so.matrixWorld));
        const u=earlySplit.up.clone().transformDirection(rot).normalize(),f=earlySplit.fwd.clone().transformDirection(rot);
        f.addScaledVector(u,-f.dot(u));
        if(f.lengthSq()>1e-6&&isFinite(u.x+u.y+u.z+f.x+f.y+f.z)){
          f.normalize();drv.up.copy(u);drv.fwd.copy(f);drv.left.crossVectors(u,f).normalize();drv.fromWheel=true;
        }
      }
    }
    state.qBase.setFromRotationMatrix(new THREE.Matrix4().makeBasis(drv.left,drv.up.clone(),drv.fwd.clone()));
    // Vaisseau : le poste de conduite fait foi pour tout le vaisseau. Son avant est celui du volant, et levelQ est la rotation qui ramène le repère
    // du conducteur (gauche, haut, avant) sur celui du monde : le vol remet le vaisseau d'aplomb à l'entrée, quelle que soit son inclinaison de pose.
    state.levelQ=null;
    if(ship&&drv.fromWheel){
      forward.copy(drv.fwd);state.forward.copy(forward);state.fwdLocal=[forward.x,forward.y,forward.z];state.heading0=Math.atan2(forward.x,forward.z);
      state.leftLocal=drv.left.clone();
      const ql=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(drv.left,drv.up,drv.fwd)).invert();
      state.levelQ=[ql.x,ql.y,ql.z,ql.w];
    }
    const rootInv=root.matrixWorld.clone().invert();
    const toRootBox=wb=>{const r=new THREE.Box3().makeEmpty();for(let ix=0;ix<2;ix++)for(let iy=0;iy<2;iy++)for(let iz=0;iz<2;iz++)
      r.expandByPoint(new THREE.Vector3(ix?wb.max.x:wb.min.x,iy?wb.max.y:wb.min.y,iz?wb.max.z:wb.min.z).applyMatrix4(rootInv));return r;};
    // Surfaces où le conducteur peut poser les hanches (tout sauf les roues et le volant).
    state.supportObjects=members.filter(o=>!wheelObjects.has(o)&&o!==candidate.steering);
    state.supportBoxes=state.supportObjects.map(o=>toRootBox(boxOf(o)));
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
          if(axis.dot(drv.fwd)>0)axis.negate();       // l'axe pointe vers le conducteur
        }
      }
      // 3829c01 (socle 3829a + volant 3828) : on sépare les deux, seul le volant tournera. L'axe, le centre et le rayon du volant sont alors
      // ceux du volant lui-même (et non plus déduits de la boîte de toute la pièce).
      let split=null,rimRadius=0;
      const bar=bike&&traitsOf(so).handlebar;
      if(bar)axis=UPV.clone().multiplyScalar(44).addScaledVector(state.forward,-20).normalize();   // axe de la fourche
      split=earlySplit;
      if(split){
        axis=split.axis.clone().transformDirection(toRoot);
        if(drv.fromWheel){if(axis.dot(drv.fwd)>0)axis.negate();}   // l'axe pointe vers le conducteur (derrière le volant, dans SON repère)
        else if(axis.dot(forward)>0)axis.negate();
        rimRadius=split.rim*new THREE.Vector3().setFromMatrixScale(toRoot).x;
      }
      let pivotPoint=steerLocal.clone();   // le volant tourne autour de sa colonne (connecteur), pas du centre de sa boîte
      if(split)pivotPoint=split.pivot.clone().applyMatrix4(toRoot);
      else if(axis&&!bar){
        const hubW=junctionLine([so],axis.clone().transformDirection(root.matrixWorld),root.localToWorld(steerLocal.clone()),1.5);
        if(hubW)pivotPoint=root.worldToLocal(hubW);
      }
      const size=toRootBox(steeringBox).getSize(new THREE.Vector3());
      const ext=.5*(Math.abs(drv.left.x)*size.x+Math.abs(drv.left.y)*size.y+Math.abs(drv.left.z)*size.z);
      const radius=split?clamp(rimRadius*.93,.25,1.1):clamp(ext*.85,.25,1.1);   // avec le volant isolé : les mains sur la jante
      if(bar)pivotPoint=new THREE.Vector3().setFromMatrixPosition(toRoot);
      let rim=[-1,1].map(sgn=>{
        const base=drv.left.clone().multiplyScalar(sgn);
        if(axis){base.addScaledVector(axis,-base.dot(axis));if(base.lengthSq()<.04)base.copy(new THREE.Vector3().crossVectors(axis,drv.up).multiplyScalar(sgn));}
        return base.normalize().multiplyScalar(radius);
      });
      if(bar)rim=bar.grips.map(g=>ldu(g).applyMatrix4(toRoot).sub(pivotPoint));
      const group=new THREE.Group();group.name='SteeringWheelPivot';group.position.copy(pivotPoint);root.add(group);
      root.updateMatrixWorld(true);
      if(split){
        // Le socle reste fixé à la caisse (l'objet de la pièce ne garde que le socle) ; le volant devient un maillage à part, rattaché au pivot.
        split.parts.forEach(part=>{
          const m=part.mesh,w=new THREE.Mesh(part.wheelGeo,m.material);
          w.name='SteeringWheelRim';w.castShadow=m.castShadow;w.receiveShadow=m.receiveShadow;w.renderOrder=m.renderOrder;w.frustumCulled=m.frustumCulled;w.layers.mask=m.layers.mask;
          w.raycast=()=>{};                                // la sélection de la pièce passe toujours par la pièce elle-même
          m.updateWorldMatrix(true,false);
          rootInv.clone().multiply(m.matrixWorld).decompose(w.position,w.quaternion,w.scale);
          root.add(w);m.geometry=part.standGeo;part.wheelMesh=w;
        });
        root.updateMatrixWorld(true);
        split.parts.forEach(part=>group.attach(part.wheelMesh));
      }else group.attach(so);
      state.steerRig={bar:!!bar,center:pivotPoint.clone(),axis,radius,rim,group,split:split?split.parts:null};
    }

    // ----- Corps rigide : repère du corps = repère local du groupe, origine au centre de masse -----
    const com=description.com;
    state.comLocal.copy(root.worldToLocal(com.clone()));
    const points=description.points.map(p=>p.slice());
    // Roues à axe horizontal = roues motrices / suspendues. Elles apportent aussi quelques points de collision
    // à hauteur du moyeu (avant, arrière, côtés) : un obstacle plus haut que la roue arrête le véhicule.
    const physical=wheelData.filter(w=>Math.abs(w.axis.y)<.5);
    if(!ship&&physical.length<2){                            // aucune suspension possible : on défait le regroupement
      restoreSteeringSplit(state.steerRig);state.steerRig=null;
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
    if(bike){
      const pose=frame?traitsOf(frame).bike:null;
      if(pose&&Array.isArray(pose.hip)){   // fiche : pose imposée (facultatif)
        state.bikeRider={kind:'fiche',legs:pose.legs,hip:pose.hip.slice(),frameRot};
      }else{
        state.bikeRider=scanRider(root,members.filter(o=>!wheelObjects.has(o)),physical);
      }
      const tuned=riderTuning[state.bikeRider.kind];
      if(tuned){state.bikeRider.legs=tuned.legs;state.bikeRider.hip=tuned.hip.slice();}
      state.bikeHeight=state.comLocal.y-Math.min(...physical.map(w=>w.localCenter.y-w.radius));
    }
    {   // répartition de la motricité : propulsion biaisée (une part sur l'avant), ou égale si un seul essieu
      const nF=physical.filter(w=>w.isFront).length,nR=physical.length-nF;
      physical.forEach(w=>{w.drive=nF&&nR?(w.isFront?TUNE.frontDrive/nF:(1-TUNE.frontDrive)/nR):1/physical.length;w.slide=0;w.smokeT=0;w.contact=null;
      w.grip=TUNE.grip*(state.bike?1:clamp(Math.pow(Math.max(.2,w.width)/TUNE.tireWidthRef,.25),.85,1.25));});
    }
    state.body=BrickBuilder.RigidBody.create({
      position:[com.x,com.y,com.z],mass:description.mass,inertia:description.inertia,points,
      friction:ship?.25:.45,restitution:ship?.05:.1,gravity:ship?0:undefined,noSleep:true
    });

    state.root=root;state.objects=members;state.wheels=wheelData;state.steer=0;state.steerAngle=0;state.flipped=0;state.spinRate=0;
    if(window.BrickBuilder&&BrickBuilder.setDynamic)BrickBuilder.setDynamic(members,true);
    // Volume englobant du châssis (repère local) : sert aux PNJ pour savoir s'ils sont touchés (voir getHazards).
    const hitInv=root.matrixWorld.clone().invert(),hitBox=new THREE.Box3().makeEmpty();
    members.forEach(o=>{const wb=boxOf(o);for(let ix=0;ix<2;ix++)for(let iy=0;iy<2;iy++)for(let iz=0;iz<2;iz++)
      hitBox.expandByPoint(new THREE.Vector3(ix?wb.max.x:wb.min.x,iy?wb.max.y:wb.min.y,iz?wb.max.z:wb.min.z).applyMatrix4(hitInv));});
    state.hitBox=hitBox;
    state.world=smoothWorld(BrickBuilder.getWorld());
    state.ship=ship;state.flight=null;state.thrusterPts=[];
    if(ship){
      // Performances : plus de réacteurs = plus vite ; plus le vaisseau est grand, plus il est lent et lourd à manœuvrer.
      const sz=bounds.getSize(new THREE.Vector3()),span=Math.hypot(sz.x,sz.z),power=candidate.thrusters.reduce((s,t)=>s+thrusterPower(t),0);
      const top=clamp(12+8*Math.sqrt(power)-span*.2,10,45);
      state.spec={topSpeed:top,topReverse:top*SHIP.reverseRatio,mass:state.body.mass,downK:0,ship:true};
      state.flight=newFlight(top,span);
      candidate.thrusters.forEach(t=>{   // point d'émission des flammes : arrière de chaque réacteur
        const tb=toRootBox(boxOf(t)),c=tb.getCenter(new THREE.Vector3()),s=tb.getSize(new THREE.Vector3());
        state.thrusterPts.push(c.addScaledVector(forward,-.5*(Math.abs(forward.x)*s.x+Math.abs(forward.y)*s.y+Math.abs(forward.z)*s.z)));
      });
    }else{
      state.spec=computeSpec(root,members,wheelObjects,physical,forward,leftDir,state.comLocal,hitBox);
      state.spec.mass=state.body.mass;
    }
    return true;
  }

  // Le volant n'est plus obligatoire : s'il y en a un à portée, il sert de poste de conduite (comportement d'origine) ; sinon
  // on prend le groupe de pièces reliées le plus proche du joueur, du moment qu'il porte au moins deux roues.
  // locateVehicle() ne modifie rien et n'affiche rien : {candidate} si un véhicule est utilisable, sinon {message} (raison à montrer au joueur).
  // findVehicle() l'utilise pour construire le véhicule ; canEnter() permet à interaction.js de savoir, SANS effet de bord, si E peut monter.
  function locateVehicle(){
    const all=getPlaced();
    const here=new THREE.Vector3(pl.x,pl.y,pl.z);
    let best=null,bestDistance=Infinity;
    all.filter(isSteeringPart).forEach(steering=>{
      const distance=centerOf(steering).distanceTo(here);
      if(distance<bestDistance){best=steering;bestDistance=distance;}
    });
    let candidate=null;
    if(best&&bestDistance<=5)candidate=makeCandidate(best,all);
    if(!isUsable(candidate)){
      // Sans volant (ou volant sans roues) : pièces à portée, la plus proche d'abord ; on retient la première dont le groupe a 2 roues.
      const near=all.filter(o=>o.parent===scene).map(o=>({o,d:boxOf(o).distanceToPoint(here)})).filter(e=>e.d<=4).sort((x,y)=>x.d-y.d);
      const tried=new Set();let found=null;
      for(const {o} of near.slice(0,40)){
        if(tried.has(o))continue;
        const c=makeCandidate(o,all);c.members.forEach(m=>tried.add(m));
        // Le volant fait peut-être partie de ce groupe (le joueur est simplement à plus de 5 de lui) : on l'utilise comme poste de conduite.
        // Sans cela, on passait en mode « sans volant » : avant déduit de la caméra (conducteur dans le sens où l'on regarde) et siège de repli
        // au milieu des roues (en l'air), alors que le véhicule a bien un volant.
        const wheelOfGroup=c.members.find(isSteeringPart);
        if(wheelOfGroup){
          const c2=makeCandidate(wheelOfGroup,all);
          if(isUsable(c2)){found=c2;break;}
        }
        c.virtual=true;
        if(isUsable(c)){found=c;break;}
      }
      if(found)candidate=found;
      else if(!near.length&&!best)return {message:'Approche-toi du véhicule pour prendre le contrôle (E).'};
      else if(best&&bestDistance>5&&!near.length)return {message:'Approche-toi du véhicule pour prendre le contrôle (E).'};
    }
    if(!isUsable(candidate))return {message:'Le véhicule doit avoir au moins deux roues reliées entre elles (jante à trou de roue + pion de roue, ou 30285.dat + pneu 30391.dat), ou un volant relié à un réacteur (4868) pour voler.'};
    return {candidate};
  }
  function findVehicle(){
    const found=locateVehicle();
    if(!found.candidate){message(found.message);return null;}
    if(!buildVehicle(found.candidate)){message('Impossible de regrouper les pièces du véhicule. Vérifie leurs connexions.');return null;}
    return state.root;
  }
  // Un véhicule est-il utilisable depuis la position du joueur ? (aucun message, aucune construction : sert à choisir entre « monter » et une autre interaction)
  function canEnter(){
    if(state.driving||state.root)return true;
    try{return !!locateVehicle().candidate;}catch(_){return false;}
  }

  const worldForward=()=>BrickBuilder.RigidBody.mulMV(state.body.R,state.fwdLocal);

  // Cap (angle autour de la verticale) du nez du vaisseau tel qu'il est posé à l'entrée. Nez presque vertical : le cap est donné par le haut du pilote.
  function shipEntryHeading(){
    if(!state.levelQ||!state.root)return 0;
    const root=state.root;root.updateMatrixWorld(true);
    const nose=state.drv.fwd.clone().transformDirection(root.matrixWorld),up=state.drv.up.clone().transformDirection(root.matrixWorld);
    let hx=nose.x,hz=nose.z;
    if(Math.hypot(hx,hz)<.25){const sg=nose.y>0?-1:1;hx=sg*up.x;hz=sg*up.z;}
    return Math.hypot(hx,hz)>1e-3?Math.atan2(hx,hz):0;
  }
  function enter(){
    if(state.driving)return true;
    if(!state.root&&!findVehicle())return false;
    state.driving=true;state.steer=0;state.steerAngle=0;state.steerVisual=0;state.camHold=0;state.lastYaw=typeof yaw==='number'?yaw:0;
    computeSeat();
    // L'entrée en conduite ne doit pas écraser le cap de caméra du joueur.
    if(state.ship){
      if(state.flight)state.flight.heading=shipEntryHeading();   // le vaisseau se redresse sur place : seul son inclinaison change, pas son cap
      state.prevDist=typeof dist==='number'?dist:null;
      if(typeof dist==='number'){const sz=state.hitBox.getSize(new THREE.Vector3());dist=Math.max(dist,Math.min(30,9+Math.hypot(sz.x,sz.z)*.9));}
      state.lastYaw=typeof yaw==='number'?yaw:0;
      message(SHIP_CONTROLS);
    }else{
      dist=Math.min(dist,13);
      message('Conduite : Z avancer · S reculer · Q/D tourner · Espace frein à main (drift) · E descendre');
    }
    return true;
  }

  function exit(force){
    if(!state.driving)return false;
    if(state.ship&&!shipPrepareExit(force===true))return false;   // vaisseau : doit être (presque) posé ; remis à plat
    const root=state.root,objects=state.objects,body=state.body;
    state.driving=false;state.steer=0;
    state.lean=0;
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
    restoreSteeringSplit(state.steerRig);   // le volant redevient une seule pièce avec son socle
    if(typeof arms!=='undefined')arms.forEach(a=>{if(a&&a.quaternion)a.quaternion.identity();});
    state.driverLean=null;state.driverSlide=null;state.driverDiagAt=0;
    if(typeof upperBody!=='undefined'){upperBody.rotation.set(0,0,0);upperBody.position.set(0,.25,0);}   // buste redressé (il était penché vers le volant)
    root.updateMatrixWorld(true);
    // Calculer les vitesses après la remise à zéro : elles correspondent ainsi exactement aux positions finales des pièces détachées.
    const tmp=new THREE.Vector3();
    objects.forEach(o=>{
      const p=o.getWorldPosition(tmp),v=BrickBuilder.RigidBody.pointVelocity(body,[p.x-body.pos[0],p.y-body.pos[1],p.z-body.pos[2]]);
      o.userData.fallMotion={v,w:body.w.slice()};
    });
    objects.forEach(o=>scene.attach(o));
    if(root&&root.parent)root.parent.remove(root);
    if(state.ship&&state.prevDist!==null&&typeof dist==='number')dist=state.prevDist;
    state.ship=false;state.flight=null;state.levelQ=null;state.thrusterPts=[];state.prevDist=null;
    state.bike=false;state.bikeRider=null;state.spec=null;state.root=null;state.objects=[];state.wheels=[];state.physical=[];state.seatHip=null;state.steerRig=null;state.body=null;state.world=null;state.driverRig=null;
    vel.x=vel.z=0;pl.vy=0;
    // Le conducteur avait la matrice de la voiture (penchée, roulée, retournée) : on le remet debout en gardant seulement son cap, et on
    // redresse jambes et buste, sinon il restait assis ou couché en descendant.
    try{
      _v1.set(0,0,1).applyQuaternion(fig.quaternion);
      const heading=Math.hypot(_v1.x,_v1.z)>1e-3?Math.atan2(_v1.x,_v1.z):0;
      fig.quaternion.setFromAxisAngle(UPV,heading);fig.scale.set(1,1,1);
      if(typeof legs!=='undefined'&&legs.length>=2){legs[0].rotation.x=0;legs[1].rotation.x=0;}
      const U=window.__brickLegAnimationUniforms;if(U){U.uAL.value=0;U.uAR.value=0;}
      fig.updateMatrixWorld(true);
    }catch(_){}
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
    const RB=BrickBuilder.RigidBody,R=b.R,world=state.world,wheels=state.physical,n=wheels.length,spec=state.spec;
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
      const rr=spec.coast*share*h;                              // roulement (la traînée de l'air s'applique au véhicule entier, plus bas)
      const resistance=clamp(-vLong/kf,-rr,rr);
      let jLong;
      if(locked){jLong=-vLong/kf;}                                // roue bloquée : seul le frottement (borné plus bas) la freine
      else if(throttle){
        const ratio=throttle>0?vf/spec.vRev:-vf/spec.topReverse,power=Math.max(0,1-Math.pow(Math.max(0,ratio),1.5));
        jLong=throttle*(throttle>0?TUNE.engine:TUNE.engineReverse)*power*b.mass*w.drive*h+resistance;
      }else{
        const holding=clamp(1-Math.abs(vf)/3,0,1);              // à l'arrêt ou presque, le véhicule se tient en pente
        const limit=(braking?TUNE.brake:TUNE.coast+(TUNE.hold-TUNE.coast)*holding)*share*h;
        jLong=clamp(-vLong/kf,-limit,limit);
      }
      // --- cercle d'adhérence : le longitudinal d'abord, le latéral prend le reste ---
      const slipR=Math.abs(vLat)/(Math.abs(vLong)+3),slide=smooth01(.14,.6,slipR);
      const mu=w.grip*(rear?TUNE.rearGrip:1),cap=mu*Fs*h;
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

    // Air : traînée (opposée à la vitesse, appliquée à hauteur du centre de poussée : à fond, elle fait un peu plonger le nez) et
    // appui (ailerons au centre de poussée de leur surface, plancher au centre de masse). Tout est proportionnel à v² et à
    // la masse, les coefficients viennent de l'analyse de forme faite à la construction (state.spec).
    if(speed>.5){
      const dr=-b.mass*spec.dragK*speed*h;
      RB.applyImpulse(b,RB.rotate(b.q,spec.dragRel),[b.v[0]*dr,0,b.v[2]*dr]);
      if(upright&&speed>2){
        const q2=b.mass*speed*speed*h;
        if(spec.wingK)RB.applyImpulse(b,RB.rotate(b.q,spec.cpRel),[-up[0]*q2*spec.wingK,-up[1]*q2*spec.wingK,-up[2]*q2*spec.wingK]);
        RB.applyImpulse(b,[0,0,0],[-up[0]*q2*spec.floorK,-up[1]*q2*spec.floorK,-up[2]*q2*spec.floorK]);
      }
    }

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

  // Moto : deux roues en ligne n'ont aucun appui latéral. On annule le roulis du corps rigide (le tangage et le lacet restent libres).
  function bikeForces(b,h){
    wheelForces(b,h);
    const RB=BrickBuilder.RigidBody,f=RB.mulMV(b.R,state.fwdLocal),up=[b.R[1],b.R[4],b.R[7]],fh=norm([f[0],0,f[2]]);
    const error=up[0]*fh[2]-up[2]*fh[0],delta=(BIKE.balance*error-dot(b.w,f))*Math.min(1,h*60);
    for(let i=0;i<3;i++)b.w[i]+=f[i]*delta;
  }

  // Place le groupe visuel d'après le corps rigide (le groupe est positionné par son origine, pas par le centre de masse).
  const quat=new THREE.Quaternion(),offset=new THREE.Vector3();
  function syncRoot(){
    const b=state.body,root=state.root;
    quat.set(b.q[0],b.q[1],b.q[2],b.q[3]);
    root.quaternion.copy(quat);
    offset.copy(state.comLocal).applyQuaternion(quat);
    root.position.set(b.pos[0]-offset.x,b.pos[1]-offset.y,b.pos[2]-offset.z);
    if(state.bike&&state.lean){   // inclinaison autour de la ligne de contact des pneus
      const axis=new THREE.Vector3(...state.fwdLocal).applyQuaternion(quat).normalize();
      const ground=new THREE.Vector3(0,-state.bikeHeight,0).applyQuaternion(quat).add(new THREE.Vector3(...b.pos));
      const lean=new THREE.Quaternion().setFromAxisAngle(axis,state.lean);
      root.position.sub(ground).applyQuaternion(lean).add(ground);
      root.quaternion.premultiply(lean);
    }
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
    updateSmoke(dt);updateExhaust(dt);
    if(!state.driving||!state.root||!state.body)return;
    if(state.ship){updateShip(dt);return;}
    const b=state.body,RB=BrickBuilder.RigidBody;
    const GP=window.GamepadState,hasPad=!!(GP&&GP.connected);
    state.input.forward=!!(k.z||k.w||k.arrowup)||(hasPad&&GP.moveY<-.2)||(hasPad&&GP.accelerate);state.input.reverse=!!(k.s||k.arrowdown)||(hasPad&&GP.moveY>.2)||(hasPad&&GP.reverse);state.input.handbrake=!!k[' ']||(hasPad&&GP.handbrake);
    const keySteer=(k.d||k.arrowright?1:0)-(k.q||k.arrowleft?1:0);const steerInput=Math.max(-1,Math.min(1,keySteer+(hasPad?GP.moveX:0)));
    heightCache.clear();                                   // les cellules peuvent changer d'une image à l'autre (chunks, pose de pièces)
    state.world=smoothWorld(BrickBuilder.getWorld());

    // --- braquage ---
    const fwd=RB.mulMV(b.R,state.fwdLocal),fh=norm([fwd[0],0,fwd[2]]),lh=[fh[2],0,-fh[0]];
    const speed=Math.hypot(b.v[0],b.v[2]),vf=dot(b.v,fh),vl=dot(b.v,lh);
    // le volant se tourne vite, et revient plus vite encore ; plus lentement à grande vitesse (précision)
    const rate=(steerInput===0||steerInput*state.steer<0?13:9)/(1+speed/45);
    state.steer+=(steerInput-state.steer)*Math.min(1,dt*rate);
    // angle maxi = ce que l'adhérence permet (rayon de virage v²/(μg)), avec une marge pour pouvoir sur-braquer et glisser
    const gripAngle=Math.atan(state.wheelbase*TUNE.grip*(b.gravity+Math.max(0,state.spec.downK)*speed*speed)*1.05/(speed*speed+4));   // l'appui permet de braquer plus à haute vitesse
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
    // Le trafic n'est pas un mur pour ce véhicule : traffic.js résout ces chocs avec transfert d'élan.
    window.__vehicleStepping=true;
    try{for(let i=0;i<steps;i++)RB.step(b,h,state.world,state.bike?bikeForces:wheelForces);}finally{window.__vehicleStepping=false;}
    if(!Number.isFinite(b.pos[0]+b.pos[1]+b.pos[2]+b.q[0]+b.q[3])){exit();return;}   // garde-fou : ne jamais laisser un NaN contaminer la scène
    if(b.pos[1]<-30){b.pos[1]=20;b.v=[0,0,0];b.w=[0,0,0];}
    if(state.bike){   // on se penche vers l'intérieur du virage, selon la vitesse et la vitesse de rotation
      const target=clamp(Math.atan(-dot(b.w,[b.R[1],b.R[4],b.R[7]])*vf/b.gravity),-BIKE.maxLean,BIKE.maxLean);
      state.lean+=(target-state.lean)*Math.min(1,dt*BIKE.leanRate);
    }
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
      if(w.isFront)w.steerPivot.rotation.y=state.bike?-clamp(state.steerAngle,-BIKE.frontTurn,BIKE.frontTurn):-state.steerAngle;
      const r=w.grounded?w.rolling:(w.rate||0)*.98;
      w.rate=r;
      w.spinPivot.rotateOnAxis(w.axis,w.spinSign*r*dt/Math.max(.18,w.radius));
      if(w.grounded&&w.contact&&w.slide>.4){
        w.smokeT-=dt;
        if(w.smokeT<=0){w.smokeT=.045;emitSmoke(w.contact[0],w.contact[1],w.contact[2],b.v[0],b.v[2],w.slide);}
      }
    });
    if(state.steerRig&&state.steerRig.group&&state.steerRig.axis)state.steerRig.group.quaternion.setFromAxisAngle(state.steerRig.axis,state.steerVisual*(state.steerRig.bar?BIKE.barTurn:1));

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

  // ======================================================================================================
  //  VAISSEAU : un assemblage relié au volant ET à un réacteur (trait « thruster », ex. 4868) vole au lieu de rouler.
  //  Z/S avancer · Q/D pivoter · Espace monter · Maj descendre. Pas de gravité : il flotte, garde son altitude, se tient un peu
  //  au-dessus du sol, s'incline dans les virages. C'est le même corps rigide que la voiture (collisions avec le relief, les briques et
  //  les pièces posées) ; seules les forces changent : le hook ci-dessous remplace wheelForces.
  // ======================================================================================================
  const SHIP={hover:.9,exitAlt:3.5,ceiling:170,reverseRatio:.4,climbRatio:.5,glide:.5,lateralDamp:2.4,vertAccel:22,attitudeGain:7,attitudeRate:14,maxSpin:3.2};
  const SHIP_CONTROLS='Vaisseau : Z/S avancer · Q/D pivoter · Espace monter · Maj descendre · E descendre';
  const qMul=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
  const qAxis=(ax,ang)=>{const s=Math.sin(ang/2);return [ax[0]*s,ax[1]*s,ax[2]*s,Math.cos(ang/2)];};
  function newFlight(top,span){
    return {heading:0,fwdS:0,yawS:0,vS:0,alt:99,t:0,msgT:0,exitMsg:0,turn:clamp(2-span*.04,.9,1.9),
      ctl:{fwdIn:0,vIn:0,fh:[0,0,1],lh:[1,0,0],qT:[0,0,0,1],top,rev:top*SHIP.reverseRatio,accel:top*.9,climb:Math.max(6,top*SHIP.climbRatio),alt:99}};
  }
  function groundAt(world,x,y,z){
    try{if(world&&typeof world.floor==='function'){const f=world.floor(x,y,z);if(Number.isFinite(f))return f;}}catch(_){}
    if(typeof cellL==='function'&&typeof HALF!=='undefined'&&typeof P!=='undefined'){const L=cellL(Math.floor(x+HALF),Math.floor(z+HALF));return L>=1?L*P:0;}
    return 0;
  }
  const _sp=new THREE.Vector3();
  // Garde au sol : point le plus bas de la boîte du vaisseau (4 coins + centre du dessous) au-dessus du sol qui lui fait face.
  function shipAltitude(){
    const root=state.root,hb=state.hitBox;if(!root||!hb)return 99;
    const world=BrickBuilder.getWorld();root.updateMatrixWorld(true);
    const cx=(hb.min.x+hb.max.x)/2,cy=(hb.min.y+hb.max.y)/2,cz=(hb.min.z+hb.max.z)/2;let alt=Infinity;
    // 8 coins + centre de chaque face : le vaisseau peut être incliné (redressement à l'entrée), son « dessous » n'est plus forcément le bas de la boîte
    const pts=[];
    [hb.min.x,hb.max.x].forEach(x=>[hb.min.y,hb.max.y].forEach(y=>[hb.min.z,hb.max.z].forEach(z=>pts.push([x,y,z]))));
    pts.push([hb.min.x,cy,cz],[hb.max.x,cy,cz],[cx,hb.min.y,cz],[cx,hb.max.y,cz],[cx,cy,hb.min.z],[cx,cy,hb.max.z]);
    pts.forEach(([x,y,z])=>{_sp.set(x,y,z);root.localToWorld(_sp);alt=Math.min(alt,_sp.y-groundAt(world,_sp.x,_sp.y+.3,_sp.z));});
    return Number.isFinite(alt)?alt:99;
  }
  // Appelé à chaque sous-pas par RigidBody.step (avant la gravité, nulle ici) : modifie directement les vitesses.
  function shipHook(b,h){
    const fl=state.flight,c=fl.ctl,q=b.q;
    // 1) assiette : rappel vers l'orientation voulue (cap + inclinaison), le vaisseau ne bascule jamais
    let e=qMul(c.qT,[-q[0],-q[1],-q[2],q[3]]);if(e[3]<0)e=[-e[0],-e[1],-e[2],-e[3]];
    let wx=2*SHIP.attitudeGain*e[0],wy=2*SHIP.attitudeGain*e[1],wz=2*SHIP.attitudeGain*e[2];
    const m=Math.hypot(wx,wy,wz);if(m>SHIP.maxSpin){const s=SHIP.maxSpin/m;wx*=s;wy*=s;wz*=s;}
    const kk=1-Math.exp(-h*SHIP.attitudeRate);
    b.w[0]+=(wx-b.w[0])*kk;b.w[1]+=(wy-b.w[1])*kk;b.w[2]+=(wz-b.w[2])*kk;
    // 2) horizontal : poussée le long du cap, glissement latéral vite amorti, glissade douce quand on lâche tout
    const fh=c.fh,lh=c.lh;
    let vF=b.v[0]*fh[0]+b.v[2]*fh[2],vL=b.v[0]*lh[0]+b.v[2]*lh[2];
    if(c.fwdIn!==0){const target=c.fwdIn>0?c.top:-c.rev,a=c.accel*h;vF+=clamp(target-vF,-a*1.4,a);}
    else vF*=Math.exp(-SHIP.glide*h);
    vL*=Math.exp(-SHIP.lateralDamp*h);
    b.v[0]=fh[0]*vF+lh[0]*vL;b.v[2]=fh[2]*vF+lh[2]*vL;
    // 3) vertical : montée / descente (ralentie près du sol), sinon vol stationnaire avec une très légère ondulation
    let vyT;
    if(c.vIn>.05)vyT=c.vIn*c.climb;
    else if(c.vIn<-.05)vyT=Math.max(c.vIn*c.climb,-(.7+Math.max(0,c.alt)*1.6));
    else vyT=c.alt<SHIP.hover?(SHIP.hover-c.alt)*2.5:Math.sin(fl.t*1.6)*.07;
    if(b.pos[1]>SHIP.ceiling&&vyT>0)vyT=0;
    const ay=SHIP.vertAccel*h;b.v[1]+=clamp(vyT-b.v[1],-ay,ay);
  }
  function updateShip(dt){
    const b=state.body,RB=BrickBuilder.RigidBody,fl=state.flight,c=fl.ctl;
    fl.t+=dt;
    const GP=window.GamepadState,hasPad=!!(GP&&GP.connected);
    const fwdIn=hasPad?(GP.moveY<-.2||GP.accelerate?1:GP.moveY>.2||GP.reverse?-1:0):(k.z||k.w||k.arrowup?1:0)-(k.s||k.arrowdown?1:0);
    const yawIn=hasPad?GP.moveX:(k.d||k.arrowright?1:0)-(k.q||k.arrowleft?1:0);
    const vIn=(k[' ']?1:0)-(k.shift?1:0);
    c.fwdIn=fwdIn;c.vIn=vIn;
    fl.fwdS+=(fwdIn-fl.fwdS)*Math.min(1,dt*6);fl.yawS+=(yawIn-fl.yawS)*Math.min(1,dt*5);fl.vS+=(vIn-fl.vS)*Math.min(1,dt*6);
    fl.alt=shipAltitude();c.alt=fl.alt;
    // cap : tourner à droite (D) fait décroître l'angle (sens trigonométrique autour de Y), comme pour la direction de la voiture
    fl.heading-=fl.yawS*fl.turn*dt;
    const f0=state.levelQ?[0,0,1]:state.fwdLocal,cs=Math.cos(fl.heading),sn=Math.sin(fl.heading);   // levelQ : l'avant du pilote, une fois le vaisseau redressé, est +Z
    c.fh=[f0[0]*cs+f0[2]*sn,0,-f0[0]*sn+f0[2]*cs];c.lh=[c.fh[2],0,-c.fh[0]];
    // inclinaison : nez vers le bas en accélérant, vers le haut en montant, penché dans les virages ; effacée près du sol (la coque ne racle pas)
    const speedH=Math.hypot(b.v[0],b.v[2]),frac=clamp(speedH/c.top,0,1),ground=clamp((fl.alt-.3)/1.5,0,1);
    const pitchA=clamp(.13*fl.fwdS-.018*b.v[1],-.35,.3)*ground,rollA=clamp(.5*fl.yawS*(.35+.65*frac),-.5,.5)*ground;
    c.qT=qMul(qAxis([0,1,0],fl.heading),qMul(qAxis([f0[2],0,-f0[0]],pitchA),qAxis(f0,rollA)));
    if(state.levelQ)c.qT=qMul(c.qT,state.levelQ);   // d'abord redresser le vaisseau (repère du pilote → repère du monde)
    // volant : il tourne avec la direction, exactement comme en voiture
    state.steer+=(yawIn-state.steer)*Math.min(1,dt*9);
    state.steerVisual+=(-state.steer-state.steerVisual)*Math.min(1,dt*14);
    state.input.forward=fwdIn>0;state.input.reverse=fwdIn<0;state.input.handbrake=false;

    state.world=BrickBuilder.getWorld();
    const total=Math.min(.05,Math.max(0,dt)),steps=Math.min(8,Math.max(1,Math.ceil(total*120),Math.ceil(speedH*total/.12))),h=total/steps;
    window.__vehicleStepping=true;try{for(let i=0;i<steps;i++)RB.step(b,h,state.world,shipHook);}finally{window.__vehicleStepping=false;}
    if(!Number.isFinite(b.pos[0]+b.pos[1]+b.pos[2]+b.q[0]+b.q[3])){exit(true);return;}   // garde-fou : jamais de NaN dans la scène
    if(b.pos[1]<-30){b.pos[1]=20;b.v=[0,0,0];b.w=[0,0,0];}
    if(b.pos[1]>SHIP.ceiling+4){b.pos[1]=SHIP.ceiling+4;if(b.v[1]>0)b.v[1]=0;}
    syncRoot();
    if(state.steerRig&&state.steerRig.group&&state.steerRig.axis)state.steerRig.group.quaternion.setFromAxisAngle(state.steerRig.axis,state.steerVisual);

    // caméra de poursuite : derrière le vaisseau ; elle s'efface un instant si le joueur la manipule
    if(typeof yaw==='number'){
      if(Math.abs(angDiff(yaw,state.lastYaw))>1e-4)state.camHold=1.4;
      state.camHold=Math.max(0,state.camHold-dt);
      if(!state.camHold){
        const nose=RB.mulMV(b.R,state.fwdLocal);
        if(Math.hypot(nose[0],nose[2])>.2)yaw+=angDiff(Math.atan2(-nose[0],-nose[2]),yaw)*(1-Math.exp(-1.6*dt));
      }
      state.lastYaw=yaw;
    }
    emitExhaust(dt,b,fwdIn,vIn);
    fl.exitMsg=Math.max(0,fl.exitMsg-dt);fl.msgT-=dt;
    if(fl.msgT<=0&&!fl.exitMsg){fl.msgT=.25;message(SHIP_CONTROLS+'  —  alt. '+Math.max(0,fl.alt).toFixed(0)+' · vitesse '+speedH.toFixed(0));}
  }
  // Sortie : le vaisseau doit être (presque) posé ; il est remis à plat (seul le cap est gardé) et se pose exactement sur le sol, pour que ses pièces
  // redeviennent des pièces posées. `force` (changement de monde, garde-fou) : on sort quoi qu'il arrive.
  function shipPrepareExit(force){
    const RB=BrickBuilder.RigidBody,b=state.body,fl=state.flight;
    if(!force&&fl&&fl.alt>SHIP.exitAlt){message('Pose le vaisseau pour en descendre (Maj : descendre).');fl.exitMsg=2.2;return false;}
    if(Number.isFinite(b.q[0]+b.q[1]+b.q[2]+b.q[3])){
      const nose=RB.mulMV(RB.toMatrix(b.q),state.fwdLocal);
      if(state.levelQ){   // posé d'aplomb pour le pilote (volant droit), cap conservé
        const a=Math.hypot(nose[0],nose[2])>.05?Math.atan2(nose[0],nose[2]):(fl?fl.heading:0);
        b.q=qMul(qAxis([0,1,0],a),state.levelQ);RB.updateFrame(b);
      }else{
        const a=Math.atan2(nose[0],nose[2])-Math.atan2(state.fwdLocal[0],state.fwdLocal[2]);
        b.q=[0,Math.sin(a/2),0,Math.cos(a/2)];RB.updateFrame(b);
      }
    }
    b.v=[0,0,0];b.w=[0,0,0];syncRoot();
    const gap=shipAltitude();if(gap>.02&&gap<SHIP.exitAlt+1){b.pos[1]-=gap-.02;syncRoot();}
    return true;
  }
  // Flammes des réacteurs (une gerbe à l'arrière de chaque pièce « thruster »).
  const FX=[];let fxGeo=null,emitT=0;
  function emitParticle(pos,v,life,size){
    if(!fxGeo){
      fxGeo=new THREE.BoxGeometry(1,1,1);
      for(let i=0;i<64;i++){
        const m=new THREE.Mesh(fxGeo,new THREE.MeshBasicMaterial({color:0xa8e4ff,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}));
        m.visible=false;m.frustumCulled=false;m.raycast=()=>{};scene.add(m);FX.push({m,life:0,max:1,v:new THREE.Vector3(),size:.3});
      }
    }
    const p=FX.find(q=>q.life<=0);if(!p)return;
    p.life=p.max=life;p.size=size;p.v.copy(v);p.m.position.copy(pos);p.m.visible=true;p.m.scale.setScalar(size);
  }
  function emitExhaust(dt,b,fwdIn,vIn){
    emitT-=dt;if(emitT>0||!state.thrusterPts.length)return;
    const thrust=fwdIn>0||vIn>0;emitT=thrust?.03:.12;
    const nose=BrickBuilder.RigidBody.mulMV(b.R,state.fwdLocal),push=thrust?7:2;
    state.thrusterPts.slice(0,6).forEach(pt=>{
      _sp.copy(pt);state.root.localToWorld(_sp);
      const v=new THREE.Vector3(b.v[0]*.4-nose[0]*push+(Math.random()-.5)*1.2,b.v[1]*.4-nose[1]*push-(vIn>0?3:0)+(Math.random()-.5)*1.2,b.v[2]*.4-nose[2]*push+(Math.random()-.5)*1.2);
      emitParticle(_sp,v,thrust?.4:.28,thrust?.42:.22);
    });
  }
  function updateExhaust(dt){
    FX.forEach(p=>{
      if(p.life<=0)return;p.life-=dt;
      if(p.life<=0){p.m.visible=false;return;}
      const a=p.life/p.max;p.m.position.addScaledVector(p.v,dt);
      p.m.scale.setScalar(p.size*(.4+a*.9));p.m.material.opacity=a*.85;p.m.material.color.setHex(a>.55?0xa8e4ff:0xffa24d);
    });
  }

  // Pour la caméra (app.js) : anticipation selon la vitesse et ouverture du champ de vision.
  function cameraLead(){
    const b=state.body;
    if(!state.driving||!b)return null;
    const sp=Math.hypot(b.v[0],b.v[2]);
    return {x:b.v[0],z:b.v[2],fov:Math.min(1,sp/(state.spec?state.spec.topSpeed:TUNE.topSpeed))*11+state.slide*2};
  }

  // ---------- conducteur : assis, mains sur le volant ----------
  const _v1=new THREE.Vector3(),_v2=new THREE.Vector3(),_q1=new THREE.Quaternion(),_q2=new THREE.Quaternion();
  // Mesure le personnage actif (bras, épaules) dans sa pose neutre, sans que cela se voie.
  function measureDriver(){
    if(typeof arms==='undefined'||arms.length<2||!arms[0]||!arms[1]||!arms[0].parent||!arms[1].parent)return null;
    const sp=fig.position.clone(),sq=fig.quaternion.clone(),ss=fig.scale.clone(),aq=arms.map(a=>a.quaternion.clone());
    // Buste au repos pendant la mesure : en pleine course il est penché / tordu, et les épaules mesurées étaient décalées.
    const ub=typeof upperBody!=='undefined'?upperBody:null,ubR=ub&&ub.rotation.clone(),ubP=ub&&ub.position.clone();
    if(ub){ub.rotation.set(0,0,0);ub.position.y=.25;}
    fig.position.set(0,0,0);fig.quaternion.identity();fig.scale.set(1,1,1);arms.forEach(a=>a.quaternion.identity());
    fig.updateMatrixWorld(true);
    const shoulders=[],v0=[],lengths=[];
    for(let i=0;i<2;i++){
      const sh=arms[i].getWorldPosition(new THREE.Vector3()),hand=typeof characterHands!=='undefined'?characterHands[i]:null;
      let hc=null;
      if(hand){const bx=new THREE.Box3().setFromObject(hand);if(!bx.isEmpty())hc=bx.getCenter(new THREE.Vector3());}
      if(!hc)hc=sh.clone().add(new THREE.Vector3(0,-1.6,0));
      // Direction épaule → main dans le repère du bras. Un bras de minifig pend verticalement : si la mesure s'en écarte beaucoup (objet tenu qui
      // agrandit la boîte de la main…), elle est fausse et tordrait le bras à la pose : on prend alors la verticale.
      // « Vers le bas » dans le repère LOCAL du bras : le torse LDraw est retourné (Y local = bas dans le monde), l'ancien (0,-1,0) fixe
      // pointait donc vers le HAUT : c'est ce qui inversait les bras du conducteur.
      const down=arms[i].worldToLocal(sh.clone().add(new THREE.Vector3(0,-1,0))).normalize();
      let dir=arms[i].worldToLocal(hc.clone()).normalize();
      if(!isFinite(dir.x+dir.y+dir.z)||dir.dot(down)<.88)dir=down;
      shoulders.push(sh);lengths.push(Math.min(hc.distanceTo(sh),2.4));v0.push(dir);
    }
    // Jambes au repos (même repère que les épaules) : leur boîte donne, une fois assis, l'encombrement réel des cuisses (voir legVolume).
    let legBox=null;
    try{if(typeof activeLegModel!=='undefined'&&activeLegModel){const bx=new THREE.Box3().setFromObject(activeLegModel);if(!bx.isEmpty()&&isFinite(bx.min.x+bx.max.x+bx.min.y+bx.max.y+bx.min.z+bx.max.z))legBox=bx;}}catch(_){}
    if(ub){ub.rotation.copy(ubR);ub.position.copy(ubP);}
    fig.position.copy(sp);fig.quaternion.copy(sq);fig.scale.copy(ss);arms.forEach((a,i)=>a.quaternion.copy(aq[i]));
    fig.updateMatrixWorld(true);
    return {shoulderMid:shoulders[0].clone().add(shoulders[1]).multiplyScalar(.5),halfSpan:Math.abs(shoulders[0].x-shoulders[1].x)/2,
      length:(lengths[0]+lengths[1])/2,v0,legBox};
  }
  const surfaceAt=(x,z,maxY)=>{let best=null;for(const bx of state.supportBoxes){
    if(x<bx.min.x-.1||x>bx.max.x+.1||z<bx.min.z-.1||z>bx.max.z+.1||bx.max.y>maxY)continue;
    if(best===null||bx.max.y>best)best=bx.max.y;}return best;};
  // Place les hanches : le conducteur s'assoit sur la surface la plus haute sous lui, et assez près du volant pour l'atteindre
  // avec ses bras (rigides, comme ceux d'une minifigurine).
  // Dessus le plus haut sous une petite empreinte (les hanches occupent de la place, pas un point) : un siège plus étroit que le point exact
  // visé ne fait plus « manquer » la surface. `below` : profondeur de recherche sous les hanches ; `above` : tolérance au-dessus.
  const FOOT=.32,SEAT_MIN_BACK=.72;
  // Surfaces VRAIES du véhicule sous un point (x,z) du repère du véhicule : un rayon vertical lancé sur la géométrie des pièces renvoie la hauteur
  // de chaque face orientée vers le haut (assise, plancher, tableau de bord, toit…), de la plus haute à la plus basse. Les boîtes englobantes
  // (state.supportBoxes) ne servent plus que de secours : une grande pièce de carrosserie a une boîte qui monte jusqu'au toit, et le conducteur
  // s'asseyait alors DESSUS, à l'extérieur, pendant que le volant restait dans l'habitacle.
  const _FWD=new THREE.Vector3(0,0,1);   // avant du conducteur dans son propre repère
  const _rc=new THREE.Raycaster(),_ro=new THREE.Vector3(),_rd=new THREE.Vector3(),_rn=new THREE.Vector3(),_rp=new THREE.Vector3();
  // Tout ce qui suit (boxColumn, rayColumn, columnAt, seatTopAt, cabinHip, fitSeatToLegs, computeSeat) travaille dans le repère du CONDUCTEUR :
  // x = sa gauche, y = son haut, z = son avant (origine = celle du véhicule). Pour un véhicule posé droit et sans volant reconnu, c'est le repère du véhicule.
  const seatM=new THREE.Matrix4(),seatMinv=new THREE.Matrix4();let seatBoxes=[],seatHit=null;
  function boxColumn(x,z){
    const out=[];
    for(const bx of seatBoxes){
      if(x<bx.min.x-.05||x>bx.max.x+.05||z<bx.min.z-.05||z>bx.max.z+.05)continue;
      if(!out.some(v=>Math.abs(v-bx.max.y)<.02))out.push(bx.max.y);
    }
    return out.sort((p,q)=>q-p);
  }
  function rayColumn(x,z){
    const root=state.root,list=state.supportObjects;
    if(!root||!list||!list.length||!seatHit)return null;
    const top=seatHit.max.y+1.5,depth=top-seatHit.min.y+1.5;
    root.updateMatrixWorld(true);
    _ro.set(x,top,z).applyMatrix4(seatM);root.localToWorld(_ro);_rd.set(0,-1,0).transformDirection(seatM).transformDirection(root.matrixWorld);
    const upW=_rn.set(0,1,0).transformDirection(seatM).transformDirection(root.matrixWorld).clone();
    _rc.set(_ro,_rd);_rc.near=0;_rc.far=depth;
    const out=[];
    for(const h of _rc.intersectObjects(list,true)){
      if(!h.face)continue;   // lignes, points : pas des surfaces
      const n=_rp.copy(h.face.normal).transformDirection(h.object.matrixWorld);
      if(n.dot(upW)<.5)continue;   // seulement les faces tournées vers le haut
      const y=root.worldToLocal(h.point.clone()).applyMatrix4(seatMinv).y;
      if(isFinite(y)&&!out.some(v=>Math.abs(v-y)<.02))out.push(y);
    }
    return out.sort((p,q)=>q-p);
  }
  let colCache=new Map(),colRays=true;
  function columnAt(x,z){
    const key=Math.round(x*10)+','+Math.round(z*10);let c=colCache.get(key);
    if(c)return c;
    if(colRays){try{c=rayColumn(x,z);}catch(error){colRays=false;console.warn('[Véhicule] lancer de rayons impossible, boîtes englobantes utilisées :',error);c=null;}}
    if(!c||!c.length)c=boxColumn(x,z);   // secours : rayons indisponibles ou rien touché ici
    colCache.set(key,c);return c;
  }
  function seatTopAt(x,z,hipY,below,above,maxTop=Infinity){   // maxTop : jamais une surface plus haute (le toit est au-dessus du volant, pas sous le conducteur)
    // Choisir la surface la plus proche de la hauteur d'assise attendue, pas simplement la plus haute (un capot / tableau de bord peut dépasser le siège).
    const target=hipY-SIT_LIFT,probes=[[0,0],[FOOT,0],[-FOOT,0],[0,FOOT],[0,-FOOT]];
    let best=null,bestScore=Infinity;
    for(const [dx,dz] of probes){
      for(const top of columnAt(x+dx,z+dz)){
        if(top>hipY+above||top<target-below||top>maxTop)continue;
        const score=Math.abs(top-target)+Math.hypot(dx,dz)*.35;
        if(score<bestScore){bestScore=score;best=top;}
      }
    }
    return best;
  }
  // Repli quand aucune surface n'est trouvée au poste prévu : la plus haute surface SOUS le centre du volant, à quelques distances derrière lui
  // (jamais le toit, qui est au-dessus du volant). Renvoie des hanches ou null.
  function cabinHip(sr){
    const fwd=_FWD;
    for(const back of [1.5,1.2,1.9,.95,2.4]){
      const x=sr.center.x-fwd.x*back,z=sr.center.z-fwd.z*back;
      for(const top of columnAt(x,z)){
        if(top>sr.center.y-.3)continue;
        if(top<sr.center.y-3.2)break;
        return new THREE.Vector3(x,top+SIT_LIFT,z);
      }
    }
    return null;
  }
  // ---------- Jambes : ni dans le volant, ni dans le vide ----------
  // Assis, les jambes (LEG_SIT = -90°) forment deux planches horizontales qui partent des hanches vers l'avant. Leur volume, dans le repère
  // du conducteur (gauche / haut / avant, origine = pivot des hanches), se déduit de la boîte des jambes au repos : le pivot tourne de -90°
  // autour de X, donc  avant = -(y relatif)  ·  haut = z relatif  ·  gauche = x.  Si la mesure est impossible, on prend des valeurs de minifig.
  function legVolume(legBox,hipH){
    const dflt={fMin:-.25,fMax:hipH+.1,uMin:-.3,uMax:.45,lMin:-.55,lMax:.55};
    if(!legBox)return dflt;
    const v={fMin:hipH-legBox.max.y,fMax:hipH-legBox.min.y,uMin:legBox.min.z,uMax:legBox.max.z,lMin:legBox.min.x,lMax:legBox.max.x};
    const ok=Object.values(v).every(Number.isFinite)&&v.fMax-v.fMin>.5&&v.fMax-v.fMin<4&&v.uMax-v.uMin>.2&&v.uMax-v.uMin<2&&v.lMax-v.lMin>.3&&v.lMax-v.lMin<3;
    return ok?v:dflt;
  }
  // Cherche, parmi plusieurs reculs derrière le volant et plusieurs surfaces d'assise (plus basses : volant haut ; plus hautes : volant bas),
  // la place où le conducteur : (1) ne plonge aucune cuisse ni son buste dans le volant ou sa colonne ; (2) a ses jambes posées sur un plancher
  // (dessus de pièce juste sous elles) et non dans le vide, ni enfoncées dans une pièce ; (3) reste le plus près possible de sa place idéale
  // (portée des bras, hauteur choisie par computeSeat). Renvoie les nouvelles hanches (repère du véhicule), ou null si rien de mieux.
  const SEAT_FIT={maxBack:1.6,backStep:.1,below:2.2,above:.6,margin:.06,floatTol:.18,contactTol:.12};
  function fitSeatToLegs(o){
    const {hip,shRoot,center,fwd,left,col,leg,armL}=o,UP=UPV,maxTop=center.y-.3;
    const n=(o.axis&&o.axis.lengthSq()>.1)?o.axis.clone().normalize():fwd.clone();
    const e1=new THREE.Vector3().crossVectors(n,UP);if(e1.lengthSq()<.04)e1.copy(left);e1.normalize();
    const e2=new THREE.Vector3().crossVectors(n,e1).normalize(),R=o.radius+.14,pts=[center.clone()];
    for(const k of [.5,1])for(let i=0;i<12;i++){const t=i/12*Math.PI*2;pts.push(center.clone().addScaledVector(e1,Math.cos(t)*R*k).addScaledVector(e2,Math.sin(t)*R*k));}
    for(let i=1;i<=4;i++)pts.push(center.clone().addScaledVector(n,-i*.25));            // colonne de direction (vers le tableau de bord)
    const m=SEAT_FIT.margin,shU=shRoot.dot(UP),H=new THREE.Vector3(),d=new THREE.Vector3(),sh=new THREE.Vector3();
    const lc=(leg.lMin+leg.lMax)/2,q=(leg.lMax-leg.lMin)*.25,SAMPLES=7;
    const probes=[[0,0],[FOOT,0],[-FOOT,0],[0,FOOT],[0,-FOOT]];
    const evaluate=(s,top)=>{
      H.copy(hip).addScaledVector(fwd,-s);H.y=top+SIT_LIFT;
      let legHits=0,torsoHits=0;
      for(const p of pts){
        d.copy(p).sub(H);const f=d.dot(fwd),u=d.dot(UP),l=d.dot(left);
        if(f>leg.fMin-m&&f<leg.fMax+m&&u>leg.uMin-m&&u<leg.uMax+m&&l>leg.lMin-m&&l<leg.lMax+m)legHits++;
        else if(f>-.55&&f<.5&&u>.15&&u<shU+.4&&l>-.8&&l<.8)torsoHits++;
      }
      let cost=0;
      if(legHits)cost+=100+100*legHits/pts.length;
      if(torsoHits)cost+=60+60*torsoHits/pts.length;
      // appui sous les jambes : sol juste sous la face inférieure, sans pièce qui entre dans le volume des cuisses
      const bottom=H.y+leg.uMin,topY=H.y+leg.uMax;let float=0,pen=0,cnt=0;
      for(let k=0;k<SAMPLES;k++){
        const f=leg.fMin+(leg.fMax-leg.fMin)*(k+.5)/SAMPLES;
        for(const l of [lc-q,lc+q]){
          const x=H.x+left.x*l+fwd.x*f,z=H.z+left.z*l+fwd.z*f;let floor=null,deep=0;cnt++;
          for(const t of col(x,z)){
            if(t<=bottom+SEAT_FIT.contactTol){if(floor===null||t>floor)floor=t;}
            else if(t<topY-.1)deep=Math.max(deep,Math.min(1.2,t-bottom));
          }
          float+=Math.max(0,(floor===null?2.5:Math.min(2.5,bottom-floor))-SEAT_FIT.floatTol);pen+=deep;
        }
      }
      cost+=14*float/cnt+18*pen/cnt;
      // bassin et buste : jamais à l’intérieur d’une pièce plus haute que la surface choisie (siège voisin, pilier…) jusqu’à hauteur d’épaules
      for(const [px,pz] of probes){
        const x=H.x+left.x*px+fwd.x*pz,z=H.z+left.z*px+fwd.z*pz;
        if(col(x,z).some(t=>t>top+.06&&t<H.y+Math.max(.6,shU-.2)))cost+=120;
      }
      sh.copy(H).add(shRoot);cost+=40*Math.max(0,sh.distanceTo(center)-1.05*armL);    // les mains doivent encore atteindre le volant
      return cost+3*s+1.2*Math.abs(H.y-hip.y);
    };
    let best=null,bestCost=Infinity,base=Infinity;
    for(let s=0;s<=SEAT_FIT.maxBack+1e-6;s+=SEAT_FIT.backStep){
      const x=hip.x-fwd.x*s,z=hip.z-fwd.z*s,tops=[],nominal=hip.y-SIT_LIFT;
      for(const t of col(x,z)){
        if(t<nominal-SEAT_FIT.below||t>nominal+SEAT_FIT.above||t>maxTop)continue;
        if(!tops.some(v=>Math.abs(v-t)<.02))tops.push(t);
      }
      for(const t of tops){
        const c=evaluate(s,t);
        if(s===0&&Math.abs(t-(hip.y-SIT_LIFT))<.02)base=c;
        if(c<bestCost){bestCost=c;best=[s,t];}
      }
    }
    if(!best||bestCost>=base-1e-6)return null;
    const out=hip.clone().addScaledVector(fwd,-best[0]);out.y=best[1]+SIT_LIFT;return out;
  }
  function computeSeat(){
    const rig=measureDriver(),dims=characterDimensions(),hipH=dims.hip!==undefined?dims.hip:1.45,sr0=state.steerRig;
    state.driverRig=rig;colCache=new Map();colRays=true;
    if(state.bikeRider){placeRider();return;}   // moto : hanches sur la selle, position fixée par la fiche du châssis
    // Repère du conducteur : root ← conducteur = base (gauche, haut, avant) déduite du volant.
    const drv=state.drv;
    seatM.makeBasis(drv.left,drv.up,drv.fwd);seatMinv.copy(seatM).invert();
    const toSeatBox=bx=>{const r=new THREE.Box3().makeEmpty();for(let ix=0;ix<2;ix++)for(let iy=0;iy<2;iy++)for(let iz=0;iz<2;iz++)
      r.expandByPoint(new THREE.Vector3(ix?bx.max.x:bx.min.x,iy?bx.max.y:bx.min.y,iz?bx.max.z:bx.min.z).applyMatrix4(seatMinv));return r;};
    seatBoxes=state.supportBoxes.map(toSeatBox);seatHit=state.hitBox?toSeatBox(state.hitBox):null;
    const fallbackD=state.fallbackHip.clone().applyMatrix4(seatMinv);
    const sr=sr0?{center:sr0.center.clone().applyMatrix4(seatMinv),axis:sr0.axis?sr0.axis.clone().transformDirection(seatMinv):null,radius:sr0.radius}:null;
    if(!sr0){state.seatHip=state.fallbackHip.clone();return;}
    if(!rig){
      // Si les bras ne sont pas encore disponibles (chargement du personnage / preset),
      // ne pas placer le conducteur au centre du toit : utiliser le poste de conduite.
      const hip=sr.center.clone().addScaledVector(_FWD,-(SEAT_MIN_BACK+sr.radius+.85)).addScaledVector(UPV,-.15);
      const top=seatTopAt(hip.x,hip.z,hip.y,3,.65,sr.center.y-.3);
      if(top!==null)hip.y=top+SIT_LIFT;
      else{const c=cabinHip(sr);if(c)hip.copy(c);}
      state.seatHip=hip.applyMatrix4(seatM);
      return;
    }
    const L=Math.max(.8,rig.length*.97),shRoot=rig.shoulderMid.clone().sub(new THREE.Vector3(0,hipH,0));   // dans le repère du conducteur : pas de rotation
    const lat=Math.abs(rig.halfSpan-sr.radius),fwd=_FWD;
    let b=.5*L,a=.75*L;const hip=new THREE.Vector3();
    for(let it=0;it<3;it++){
      hip.copy(sr.center).addScaledVector(fwd,-a).addScaledVector(UPV,b).sub(shRoot);
      const top=seatTopAt(hip.x,hip.z,hip.y,1.6,.9,sr.center.y-.3);
      if(top!==null)b=clamp(top+SIT_LIFT+shRoot.y-sr.center.y,-.3*L,.9*L);
      // Distance hanches ↔ volant : portée des bras, mais jamais moins que l'épaisseur du buste devant le volant (SEAT_MIN_BACK) :
      // quand le siège est haut par rapport au volant, b grandit et a tombait à ~0,2 : le conducteur était assis DANS le volant.
      a=Math.max(SEAT_MIN_BACK+.3*sr.radius,Math.sqrt(Math.max(.05,L*L-b*b-lat*lat)))+SEAT_SETBACK;
    }
    hip.copy(sr.center).addScaledVector(fwd,-a).addScaledVector(UPV,b).sub(shRoot);
    // Garde-fous : le conducteur doit être POSÉ sur quelque chose, dans la voiture.
    //  1) la portée des bras (clamp ci-dessus) ou une surface plus basse que 1,6 le laissait en l'air : on cherche plus bas et on s'assoit dessus
    //     (les bras pointent simplement vers le volant, ils n'ont pas besoin d'atteindre exactement) ;
    //  2) rien du tout sous lui : siège de repli (dessus de la caisse) ;
    //  3) hors de la caisse (boîte englobante élargie) : siège de repli.
    let top=seatTopAt(hip.x,hip.z,hip.y,4,.9,sr.center.y-.3),cabinHipTmp=null;
    if(top!==null){hip.y=top+SIT_LIFT;}
    else if(isFinite(hip.x+hip.y+hip.z)&&(top=null,cabinHipTmp=cabinHip(sr))){hip.copy(cabinHipTmp);}   // pas de surface au poste prévu : la plus haute surface SOUS le volant, jamais le toit
    else{
      const box=seatHit;
      const inside=box&&hip.x>=box.min.x-.6&&hip.x<=box.max.x+.6&&hip.z>=box.min.z-.6&&hip.z<=box.max.z+.6&&hip.y>=box.min.y-.6&&hip.y<=box.max.y+1.2;
      if(!seatBoxes.length||!inside||!isFinite(hip.x+hip.y+hip.z)){
        hip.copy(fallbackD);
      }else{
        // Dessus le plus proche, même un peu à côté : on glisse les hanches dessus plutôt que de rester en l'air.
        let near=null,bestD=Infinity;
        seatBoxes.forEach(bx=>{
          const cx=clamp(hip.x,bx.min.x,bx.max.x),cz=clamp(hip.z,bx.min.z,bx.max.z),d=Math.hypot(cx-hip.x,cz-hip.z)+Math.abs(bx.max.y+SIT_LIFT-hip.y)*.5;
          if(d<bestD&&bx.max.y<=hip.y+.9){bestD=d;near={cx,cz,top:bx.max.y};}
        });
        if(near&&bestD<2.5){hip.x=near.cx;hip.z=near.cz;hip.y=near.top+SIT_LIFT;}else hip.copy(fallbackD);
      }
    }
    // Jambes : on vérifie que les cuisses ne traversent pas le volant et reposent sur un plancher ; sinon on recule / on change de surface d'assise.
    if((seatBoxes.length||colRays)&&!hip.equals(fallbackD)){
      try{
        const fitted=fitSeatToLegs({hip,shRoot,center:sr.center,axis:sr.axis,radius:sr.radius,fwd,left:new THREE.Vector3(1,0,0),col:columnAt,
          leg:legVolume(rig.legBox,hipH),armL:L});
        if(fitted)hip.copy(fitted);
      }catch(error){console.warn('[Véhicule] ajustement des jambes impossible :',error);}
    }
    state.seatHip=hip.clone().applyMatrix4(seatM);   // retour dans le repère du véhicule
    try{   // diagnostic : à joindre si le conducteur est encore mal placé
      const sh=hip.clone().add(shRoot),g=sr.center,reach=Math.hypot(sh.x-g.x,sh.y-g.y,sh.z-g.z);
      console.info('[Véhicule] siège : hanches',hip.toArray().map(v=>+v.toFixed(2)),'volant',g.toArray().map(v=>+v.toFixed(2)),'rayon',+sr.radius.toFixed(2),'bras',+L.toFixed(2),'distance épaule-volant',+reach.toFixed(2),'avant (conducteur)',drv.fwd.toArray().map(v=>+v.toFixed(2)),state.virtualMode?'(sans volant)':'');
    }catch(_){}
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
    if(!isFinite(fig.position.x+fig.position.y+fig.position.z)||!isFinite(fig.quaternion.x+fig.quaternion.y+fig.quaternion.z+fig.quaternion.w)){   // repère dégénéré : jamais de personnage perdu ou retourné
      fig.quaternion.setFromAxisAngle(UPV,state.heading0);fig.position.copy(root.localToWorld(state.fallbackHip.clone())).addScaledVector(UPV,-hipH);
    }
    pl.x=fig.position.x;pl.y=fig.position.y-dims.offset;pl.z=fig.position.z;pl.vy=0;vel.x=vel.z=0;
    // Jambes assises (le décalage est lu par le shader des jambes : on met aussi à jour ses uniformes, app.js les a déjà copiés)
    const legAngle=state.bikeRider?-state.bikeRider.legs*Math.PI/180:LEG_SIT;   // moto : jambes pliées vers l'avant, dans le carénage
    if(typeof legs!=='undefined'&&legs.length>=2){legs[0].rotation.x=legAngle;legs[1].rotation.x=legAngle;}
    const U=window.__brickLegAnimationUniforms;if(U){U.uAL.value=legAngle;U.uAR.value=legAngle;}
    if(typeof upperBody!=='undefined'){upperBody.rotation.set(0,0,0);upperBody.position.set(0,.25,0);}
    fig.updateMatrixWorld(true);
    const sr=state.steerRig,rig=state.driverRig;
    if(typeof arms==='undefined'||arms.length<2)return;
    if(!sr||!rig){arms[0].rotation.set(-1.28,0,0);arms[1].rotation.set(-1.28,0,0);return;}
    // Mains sur la jante : chaque bras pointe de l'épaule vers son point de prise (qui tourne avec le volant).
    root.updateMatrixWorld(true);
    const grips=[0,1].map(i=>{
      const g=sr.rim[i].clone();
      // Les mains prennent la jante vers 4 h / 8 h, pas sur les points latéraux hauts.
      // Le décalage vertical est projeté dans le plan du volant (important pour une colonne inclinée),
      // puis tourne avec le volant : la cible reste réellement sur la jante pendant le braquage.
      const down=state.drv.up.clone().negate();
      if(sr.axis){
        down.addScaledVector(sr.axis,-down.dot(sr.axis));
        if(down.lengthSq()<1e-5)down.copy(state.drv.up).negate();
        else down.normalize();
        if(sr.bar)return root.localToWorld(g.applyAxisAngle(sr.axis,sr.fixed?0:state.steerVisual*BIKE.barTurn).add(sr.center));
        g.applyAxisAngle(sr.axis,state.steerVisual);
        down.applyAxisAngle(sr.axis,state.steerVisual);
      }
      // Point de prise SUR le cercle de la jante : on tourne le point latéral vers le bas d'un arc (GRIP_ARC) au lieu de le décaler en ligne droite
      // (ce qui l'éloignait du centre, donc des mains trop écartées), et on le rentre un peu vers l'intérieur (GRIP_INSET) : la main enserre la jante.
      const rimLen=g.length();
      if(rimLen>1e-4){
        const gn=g.clone().divideScalar(rimLen),tang=down.clone().addScaledVector(gn,-down.dot(gn));
        if(tang.lengthSq()>1e-5){
          tang.normalize();
          g.copy(gn).multiplyScalar(Math.cos(GRIP_ARC)).addScaledVector(tang,Math.sin(GRIP_ARC)).multiplyScalar(rimLen*GRIP_INSET);
        }else g.addScaledVector(down,sr.radius*.36);
      }else g.addScaledVector(down,sr.radius*.36);
      return root.localToWorld(g.add(sr.center));
    });
    let shoulderW=arms.slice(0,2).map(a=>a.getWorldPosition(new THREE.Vector3()));
    const leftW=state.drv.left.clone().transformDirection(root.matrixWorld);
    // La main de gauche va sur le côté gauche du volant : si l'ordre des points de prise est inversé par rapport à celui des épaules
    // (volant retourné, figurine mesurée dans l'autre sens), les bras se croisaient et l'un partait en arrière.
    if((shoulderW[0].clone().sub(shoulderW[1]).dot(leftW))*(grips[0].clone().sub(grips[1]).dot(leftW))<0)grips.reverse();
    // Un bras de minifig ne s'allonge pas et ne tourne que sur un axe : il pointe vers la jante mais s'arrête à sa longueur, et la main restait
    // dans le vide dès que les hanches étaient plus loin (recul SEAT_SETBACK, jambes à dégager…). Le conducteur se penche donc vers le volant,
    // depuis la taille, juste assez pour que ses mains atteignent la jante (rien si elles l'atteignent déjà).
    if(typeof upperBody!=='undefined'&&typeof rotateAboutPivot==='function'){
      const waistY=Number.isFinite(dims.waist)?dims.waist:hipH,reach=rig.length+DRIVER_HAND_REACH;
      const pivotW=fig.localToWorld(new THREE.Vector3(0,waistY,0)),axisW=new THREE.Vector3(1,0,0).applyQuaternion(fig.quaternion).normalize();
      const gap=phi=>{let m=0;for(let i=0;i<2;i++){_v2.copy(shoulderW[i]).sub(pivotW).applyAxisAngle(axisW,phi).add(pivotW);m=Math.max(m,_v2.distanceTo(grips[i]));}return m;};
      let target=0;
      if(gap(0)>reach){
        const dir=gap(.25)<gap(-.25)?1:-1;   // sens du buste qui rapproche les épaules du volant (indépendant de l'orientation du repère)
        let best=0,bestGap=gap(0);
        for(let phi=.02;phi<=(state.bike?BIKE.driverLean:MAX_DRIVER_LEAN)+1e-6;phi+=.02){
          const g=gap(dir*phi);
          if(g<bestGap){bestGap=g;best=phi;}
          if(g<=reach){best=phi;break;}
        }
        target=dir*best;
      }
      state.driverLean=(state.driverLean===null||state.driverLean===undefined)?target:state.driverLean+(target-state.driverLean)*.3;
      if(Math.abs(state.driverLean)>1e-3){
        upperBody.rotation.set(state.driverLean,0,0);
        rotateAboutPivot(upperBody,_leanRest.set(0,.25,0),_leanPivot.set(0,waistY,0));
        fig.updateMatrixWorld(true);
        shoulderW=arms.slice(0,2).map(a=>a.getWorldPosition(new THREE.Vector3()));
      }
      // Portée encore insuffisante malgré le buste (presque) droit : tout le conducteur glisse vers le volant, à plat, de ce qui manque
      // (plafonné : il reste assis sur son siège). Les bras font le reste en pointant vers la jante.
      _slideDir.copy(grips[0]).add(grips[1]).multiplyScalar(.5).sub(fig.position);
      _v1.set(0,1,0).applyQuaternion(fig.quaternion);_slideDir.addScaledVector(_v1,-_slideDir.dot(_v1));
      let slide=0;
      if(_slideDir.lengthSq()>1e-6){
        _slideDir.normalize();
        const slideGap=t=>{let m=0;for(let i=0;i<2;i++){_v2.copy(shoulderW[i]).addScaledVector(_slideDir,t);m=Math.max(m,_v2.distanceTo(grips[i]));}return m;};
        if(slideGap(0)>reach){
          let bestT=0,bestG=slideGap(0);
          for(let t=.02;t<=MAX_DRIVER_SLIDE+1e-6;t+=.02){const g=slideGap(t);if(g<bestG){bestG=g;bestT=t;}if(g<=reach){bestT=t;break;}}
          slide=bestT;
        }
        state.driverSlide=(state.driverSlide===null||state.driverSlide===undefined)?slide:state.driverSlide+(slide-state.driverSlide)*.3;
        if(state.driverSlide>1e-3){
          fig.position.addScaledVector(_slideDir,state.driverSlide);
          pl.x=fig.position.x;pl.z=fig.position.z;
          fig.updateMatrixWorld(true);
          shoulderW=arms.slice(0,2).map(a=>a.getWorldPosition(new THREE.Vector3()));
        }
      }
      const now=performance.now();
      if(!state.driverDiagAt||now-state.driverDiagAt>4000){   // diagnostic (toutes les 4 s) : à joindre si les mains sont encore mal placées
        state.driverDiagAt=now;
        try{console.info('[Véhicule] mains : portée bras',+reach.toFixed(2),'distance épaules-jante restante',+gap(0).toFixed(2),'inclinaison',+(state.driverLean||0).toFixed(2),'rad, glissement',+(state.driverSlide||0).toFixed(2));}catch(_){}
      }
    }
    for(let i=0;i<2;i++){
      const arm=arms[i];
      // La main vise réellement son point de prise sur la jante. On transforme le vecteur épaule → poignée dans le repère
      // du pivot, puis on résout la rotation autour de X (seul axe mobile d'un bras de minifigurine).
      // Cette résolution autorise une prise située AU-DESSUS de l'épaule, contrairement à l'ancien angle borné sous l'horizontale.
      _v1.copy(grips[i]).sub(shoulderW[i]);
      const len=_v1.length();
      if(!isFinite(len)||len<.12){arm.rotation.set(-.35,0,0);continue;}
      _v1.multiplyScalar(1/len);
      arm.parent.getWorldQuaternion(_q1).invert();
      _v1.applyQuaternion(_q1);
      const v0=rig.v0[i];
      const targetYZ=Math.hypot(_v1.y,_v1.z),restYZ=Math.hypot(v0.y,v0.z);
      if(!isFinite(targetYZ+restYZ)||targetYZ<.08||restYZ<.08){arm.rotation.set(-.35,0,0);continue;}
      let theta=Math.atan2(_v1.z,_v1.y)-Math.atan2(v0.z,v0.y);
      theta=Math.atan2(Math.sin(theta),Math.cos(theta));
      theta=clamp(theta,-2.45,2.45); // limite mécanique : ne retourne pas le bras hors de portée
      arm.rotation.set(theta,0,0);
      // Rapprochement latéral : la rotation avant / arrière ci-dessus ignore la composante gauche-droite de la cible, donc la main restait à la
      // largeur des épaules, souvent plus large que le volant (bras écartés). On ajoute la petite rotation qui amène la direction du bras
      // sur la cible, limitée à DRIVER_ARM_SPLAY_MAX.
      _v2.copy(v0).applyEuler(arm.rotation).normalize();
      _q2.setFromUnitVectors(_v2,_v1);
      const splay=2*Math.acos(Math.min(1,Math.abs(_q2.w)));
      if(splay>DRIVER_ARM_SPLAY_MAX)_q1.identity().slerp(_q2,DRIVER_ARM_SPLAY_MAX/splay),_q2.copy(_q1);
      arm.quaternion.premultiply(_q2);
    }
  }

  // Danger pour les PNJ : le véhicule conduit, avec son volume (boîte orientée), sa vitesse et la vitesse en tout point (rotation comprise).
  const hz={center:new THREE.Vector3(),radius:1,halfWidth:1,speed:0,box:null,inv:new THREE.Matrix4(),
    toLocal(x,y,z,out){return out.set(x,y,z).applyMatrix4(this.inv);},
    velocityAt(x,y,z){const b=state.body;return b?BrickBuilder.RigidBody.pointVelocity(b,[x-b.pos[0],y-b.pos[1],z-b.pos[2]]):[0,0,0];}};
  function getHazards(){
    const b=state.body,root=state.root;
    if(!state.driving||!b||!root||!state.hitBox)return [];
    if(state.ship&&state.flight&&state.flight.alt>2.5)return [];   // en vol, le vaisseau ne renverse personne
    root.updateMatrixWorld(true);
    hz.inv.copy(root.matrixWorld).invert();
    hz.box=state.hitBox;
    state.hitBox.getCenter(hz.center).applyMatrix4(root.matrixWorld);
    const size=state.hitBox.getSize(new THREE.Vector3());
    hz.radius=Math.hypot(size.x,size.z)*.5;hz.halfWidth=Math.min(size.x,size.z)*.5;
    hz.speed=Math.hypot(b.v[0],b.v[2]);
    return [hz];
  }
  // Corps rigide du véhicule conduit, pour les chocs avec le trafic.
  function getBody(){
    if(!state.driving||!state.body||!state.root||!state.hitBox)return null;
    return {body:state.body,root:state.root,hitBox:state.hitBox,forward:state.fwdLocal,objects:state.objects};
  }
  window.VehicleBody=getBody;   // accès direct : d'autres scripts recopient VehicleSystem et perdraient cette fonction
  // Pose d'assise partagée : même convention de pivot des hanches et même hauteur que le conducteur joueur.
  // Utilisée aussi par les conducteurs du trafic afin d'éviter une seconde convention de placement.
  function seatFigure(parent,figure,hipLocal){
    if(!parent||!figure||!figure.root||!hipLocal)return false;
    const dims=characterDimensions(),hipH=Number.isFinite(figure.hipHeight)?figure.hipHeight:(dims.hip!==undefined?dims.hip:1.45);
    figure.root.position.set(hipLocal.x,hipLocal.y-hipH,hipLocal.z);
    figure.root.rotation.set(0,0,0);
    figure.root.scale.set(1,1,1);
    if(figure.uAL)figure.uAL.value=LEG_SIT;
    if(figure.uAR)figure.uAR.value=LEG_SIT;
    if(typeof figure.root.updateMatrix==='function')figure.root.updateMatrix();
    return true;
  }
  function placeRider(){
    const r=state.bikeRider;
    state.seatHip=ldu(r.hip).applyMatrix4(r.frameRot);
  }
  // Réglage à l'œil, moto en route : legs = angle des jambes en degrés (0 = droites, 90 = à l'horizontale),
  // height = hauteur des hanches en LDU (plus grand = plus haut), back = recul des hanches en LDU (plus grand = plus en arrière).
  function rider(change={}){
    const r=state.bikeRider;
    if(!r)return 'Montez d’abord sur la moto (E).';
    if(Number.isFinite(change.legs))r.legs=change.legs;
    if(Number.isFinite(change.height))r.hip[1]=-change.height;
    if(Number.isFinite(change.back))r.hip[2]=change.back;
    riderTuning[r.kind]={legs:r.legs,hip:r.hip.slice()};
    placeRider();state.driverLean=null;
    return `${r.kind==='fiche'?'bike:{hip:['+r.hip.join(',')+'],legs:'+r.legs+'}  ':'moto sans fiche  '}(réglage actuel : legs ${r.legs}, height ${-r.hip[1]}, back ${r.hip[2]})`;
  }

  window.VehicleSystem=Object.freeze({rider,getBody,toggle,enter,exit:()=>exit(true),isFlying:()=>state.driving&&state.ship,canEnter,update,applyDriverPose,seatFigure,getHazards,cameraLead,isDriving:()=>state.driving,getSpec:()=>state.spec});
})();
