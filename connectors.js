(()=>{
  'use strict';

  // LDraw radii in LDU: 4 for bars, 6 for standard LEGO studs.
  const RADII=[4,6],RADIAL_TOLERANCE=.2,PLANE_TOLERANCE=.05;
  // Creux d'emboîtement (dessous des briques, plaques, tuiles…) : grille au pas de 20 LDU (= 8 mm).
  const PITCH=20,LATTICE_MAX=32,CAVITY_MIN_DEPTH=3.5,CAVITY_RING=3,STUD_RADIUS=6,RIM_DISTANCE=15;
  // 'wpin' / 'whole' : pion de roue (axe à tête, ex. 6157 / châssis 12622) et trou à encoche de jante (ex. 6014b).
  // Famille à part : un axe ordinaire (bar) ne doit pas se glisser dans un trou de roue, ni l'inverse.
  // 'tyre' (alésage d'un pneu) / 'rim' (flasque d'une jante) : famille à part, centrée sur l'axe de la roue (voir wheelSeats()).
  const compatibleTypes={stud:'socket',socket:'stud',bar:'clip',clip:'bar',wpin:'whole',whole:'wpin',tyre:'rim',rim:'tyre'};
  const MIN_WHEEL_RADIUS=9.5;   // plus petit pneu LEGO (3641, 30028b…) : posé sur une jante de 8 mm, soit un rayon de talon de 10 LDU ; en dessous : bagues, pions, tenons
  const WHEEL_RADIUS=4,WHEEL_TOLERANCE=.35;   // fût 4 LDU, tête 4.2–4.3 : la tolérance habituelle (0.2) coupait la tête du pion
  const axisNames=['x','y','z'];
  // Technic : un axe en croix ('axle', sortant) s'emboîte dans un trou d'axe ('axlehole') mais aussi dans un trou rond de pion
  // (socket marqué `hole`, l'axe y tourne librement) ; jamais dans un creux de grille de brique. Un pion rond ne va pas dans un trou d'axe.
  // `rod` (axe / pion) et `hole` (trou traversant) portent la longueur d'emboîtement dans `depth` : la pièce peut coulisser le long du trou.
  compatibleTypes.axle='axlehole';compatibleTypes.axlehole='axle';
  compatibleTypes.ball='bsocket';compatibleTypes.bsocket='ball';
  // Charnière à doigts (click-lock hinge : 44567b, 44302a…) : un doigt simple (`finger`, mâle, sortant) se glisse entre les deux doigts d'une fourche (`fork`, femelle, entrante).
  // Le point d'emboîtement est le centre de l'axe de charnière (là où les deux axes coïncident) ; `axis` = sens sortant du doigt (depuis la pièce), `hingeAxis` = axe de rotation
  // (perpendiculaire à `axis`), recopié dans `up` pour que connect() aligne les deux axes de charnière. La pièce reste libre de tourner autour de cet axe (voir part-builder : pivot).
  compatibleTypes.finger='fork';compatibleTypes.fork='finger';
  // Micro-liaisons : picot (bump, `nub`, sortant) ↔ petit trou rond (`dimple`, entrant). Voir smallFit().
  compatibleTypes.nub='dimple';compatibleTypes.dimple='nub';
  // Rotule (ball joint) : une boule (sortante) ne s'emboîte que dans une coque sphérique de même rayon (entrante). Le point d'emboîtement est le CENTRE de la boule ;
  // l'orientation autour de ce centre est libre (voir part-builder : molette = basculer, Maj + molette = tourner sur soi-même).
  function typesCompatible(first,second){
    if(compatibleTypes[first.type]===second.type)return true;
    if(first.type==='axle'&&second.type==='socket'&&second.hole)return true;
    if(second.type==='axle'&&first.type==='socket'&&first.hole)return true;
    return false;
  }

  function detect(root,precomputed){
    if(!root||typeof root.traverse!=='function')throw new Error('Un modèle 3D est nécessaire pour détecter les connecteurs.');
    const data=precomputed||collectGeometry(root),vertices=data.vertices,triangles=data.triangles;   // analyze() fournit déjà la géométrie : plus de seconde collecte
    if(!vertices.length)return [];

    const minimum=data.minimum,maximum=data.maximum,center=minimum.map((value,axis)=>(value+maximum[axis])/2),found=[];
    for(let axis=0;axis<3;axis++){
      const radialAxes=[(axis+1)%3,(axis+2)%3];
      for(const sign of [-1,1]){
        const endpoint=sign<0?minimum[axis]:maximum[axis];
        const slice=vertices.filter(({point})=>Math.abs(point.getComponent(axis)-endpoint)<=PLANE_TOLERANCE);
        if(!slice.length)continue;
        for(const radius of RADII){
          const candidates=findCircleCenters(slice,radialAxes,radius,center);
          candidates.forEach(candidate=>{
            let count=0,normalScore=0;
            const angleBins=new Set();
            for(const {point,normal} of slice){
              const u=point.getComponent(radialAxes[0])-candidate.center[0];
              const v=point.getComponent(radialAxes[1])-candidate.center[1];
              const distance=Math.hypot(u,v);
              if(Math.abs(distance-radius)>RADIAL_TOLERANCE)continue;
              count++;
              angleBins.add(Math.floor((Math.atan2(v,u)+Math.PI)*16/(2*Math.PI)));
              if(distance>1e-6){
                normalScore+=(normal.getComponent(radialAxes[0])*u+normal.getComponent(radialAxes[1])*v)/distance;
              }
            }
            const radialNormal=count?normalScore/count:0;
            // Certains tenons sont volontairement tronqués au bord de pièces courbes. Une couronne complète n'est donc pas toujours
            // présente, mais plusieurs points répartis autour de l'axe et orientés vers l'extérieur suffisent à confirmer le tenon.
            if(count<4||angleBins.size<4||Math.abs(radialNormal)<.35)return;
            const role=radialNormal>0?'output':'input';
            const type=radius===6?(role==='output'?'stud':'socket'):(role==='output'?'bar':'clip');
            const position=center.map((value,index)=>index===axis?endpoint:value);
            position[radialAxes[0]]=candidate.center[0];
            position[radialAxes[1]]=candidate.center[1];
            const direction=[0,0,0];direction[axis]=sign;
            const up=axis===1?[0,0,1]:[0,1,0];
            found.push({
              name:type+'-'+axisNames[axis]+'-'+(sign<0?'min':'max'),
              face:axis+':'+sign,
              type,role,position,axis:direction,up,radius,diameter:radius*2,
              // Un tenon ne dépasse jamais d'environ 4 LDU. measureDepth() mesure jusqu'aux sommets de cylindres de même rayon situés DERRIÈRE le tenon :
              // sur un tenon latéral (87609 : 4 tenons côte à côte), il lisait les autres tenons et rendait 36,3 LDU. connect() s'enfonce de min(profondeurs) :
              // la pièce posée entrait de 0,4 à 0,6 dans son support, d'où des collisions et seules des poses « à l'envers » survivaient.
              // Même plafond que pour les tenons intérieurs (stud-interior) plus bas.
              depth:(role==='output'&&radius===6)?Math.min(4.25,measureDepth(vertices,position,direction,radialAxes,radius,role)):measureDepth(vertices,position,direction,radialAxes,radius,role),
              confidence:Math.abs(radialNormal)*(angleBins.size/16)+candidate.support/100
            });
          });
        }
      }
    }
    // Vrais creux : positions de tenons sur la grille, vérifiées par rayons dans la cavité.
    // Les « creux » déduits des cercles (tubes centraux, entre les tenons) qui ne sont pas sur cette grille sont écartés.
    const lattice=latticeSockets(vertices,triangles,minimum,maximum,center);
    const latticeFaces=new Map();
    lattice.forEach(socket=>{
      if(!latticeFaces.has(socket.face))latticeFaces.set(socket.face,[]);
      latticeFaces.get(socket.face).push(socket);
    });
    const kept=found.filter(connector=>{
      if(connector.type!=='socket'||connector.role!=='input'||connector.radius!==STUD_RADIUS)return true;
      const sockets=latticeFaces.get(connector.face);
      // Les cavités de grille restent validées par latticeSockets(). Mais une vraie ouverture
      // circulaire hors-pas (trou isolé au bout d'une pièce asymétrique) ne doit pas être
      // supprimée simplement parce que la même face possède aussi des logements 2x2.
      const onLattice=!!sockets&&sockets.some(socket=>
        socket.position.every((value,axis)=>Math.abs(value-connector.position[axis])<1));
      if(onLattice)return true;
      const depth=Number(connector.depth)||0,confidence=Number(connector.confidence)||0;
      return depth>=CAVITY_MIN_DEPTH&&confidence>=.55;
    });
    kept.push(...lattice);
    kept.push(...helpConnectors(root.userData.ldrawSourceText||''));
    return deduplicate(kept);
  }

  // Premier triangle rencontré par un rayon parallèle à un axe : {t, front} (front : le rayon voit la face de face).
  function firstHit(vertices,triangles,axis,u1,u2,start,dir){
    const a1=(axis+1)%3,a2=(axis+2)%3;
    let best=null;
    for(const [ia,ib,ic] of triangles){
      const A=vertices[ia],B=vertices[ib],C=vertices[ic];
      const ax=A.point.getComponent(a1),ay=A.point.getComponent(a2);
      const bx=B.point.getComponent(a1),by=B.point.getComponent(a2);
      const cx=C.point.getComponent(a1),cy=C.point.getComponent(a2);
      const den=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
      if(Math.abs(den)<1e-9)continue;                                   // triangle parallèle au rayon
      const l1=((by-cy)*(u1-cx)+(cx-bx)*(u2-cy))/den,l2=((cy-ay)*(u1-cx)+(ax-cx)*(u2-cy))/den,l3=1-l1-l2;
      const e=-1e-6;
      if(l1<e||l2<e||l3<e)continue;
      const w=l1*A.point.getComponent(axis)+l2*B.point.getComponent(axis)+l3*C.point.getComponent(axis);
      const t=(w-start)*dir;
      if(t<=1e-6||(best&&t>=best.t))continue;
      best={t,front:A.normal.getComponent(axis)*dir<0};
    }
    return best;
  }

  function hasRim(vertices,axis,endpoint,u,v){
    const a1=(axis+1)%3,a2=(axis+2)%3;
    return vertices.some(({point})=>Math.abs(point.getComponent(axis)-endpoint)<=PLANE_TOLERANCE&&
      Math.hypot(point.getComponent(a1)-u,point.getComponent(a2)-v)<=RIM_DISTANCE);
  }

  // Dessous creux : pour chaque face de la boîte englobante, on teste les positions de la grille de 20 LDU
  // (centrée sur la pièce). Un creux existe si, en partant de l'ouverture, le rayon traverse du vide jusqu'à un
  // plafond d'au moins CAVITY_MIN_DEPTH, et si un petit cercle autour du centre est aussi dégagé (pas de paroi ni de tube).
  function latticeSockets(vertices,triangles,minimum,maximum,center){
    const result=[];
    for(let axis=0;axis<3;axis++){
      const a1=(axis+1)%3,a2=(axis+2)%3;
      const n1=Math.round((maximum[a1]-minimum[a1])/PITCH),n2=Math.round((maximum[a2]-minimum[a2])/PITCH);
      if(n1<1||n2<1||n1>LATTICE_MAX||n2>LATTICE_MAX)continue;
      for(const sign of [-1,1]){
        const endpoint=sign<0?minimum[axis]:maximum[axis],start=endpoint-sign*.1,dir=-sign;
        for(let i=0;i<n1;i++)for(let j=0;j<n2;j++){
          const u=center[a1]+(i-(n1-1)/2)*PITCH,v=center[a2]+(j-(n2-1)/2)*PITCH;
          const middle=firstHit(vertices,triangles,axis,u,v,start,dir);
          if(!middle||!middle.front||middle.t<CAVITY_MIN_DEPTH)continue;
          // L'ouverture doit donner sur le vide : à l'intérieur d'un tenon (creux par le dessous), le rayon sortant bute sur le dessus du tenon.
          if(firstHit(vertices,triangles,axis,u,v,start,-dir))continue;
          // ... et la pièce doit border l'ouverture : un bord de la face à moins de RIM_DISTANCE (sinon on est dans le vide, hors du contour).
          if(!hasRim(vertices,axis,endpoint,u,v))continue;
          let clear=true;
          for(let k=0;k<8&&clear;k++){
            const angle=k*Math.PI/4;
            const hit=firstHit(vertices,triangles,axis,u+Math.cos(angle)*CAVITY_RING,v+Math.sin(angle)*CAVITY_RING,start,dir);
            clear=!!hit&&hit.front&&hit.t>=CAVITY_MIN_DEPTH;
          }
          if(!clear)continue;
          // Un vrai creux est fermé latéralement : à mi-profondeur, un rayon dans chacune des 4 directions rencontre une paroi tournée vers lui.
          // Sans ce test, le dessus bombé d'une pièce (30165) ou un surplomb de pente passait pour des « creux ». Seuil mesuré : faux creux = 1 paroi, vrais creux de plaques (même à coin coupé, 2450) = 2 à 4.
          const midPoint=[0,0,0];midPoint[axis]=(endpoint+(start+middle.t*dir))/2;midPoint[a1]=u;midPoint[a2]=v;
          let walls=0;
          for(const lateral of [a1,a2])for(const direction of [-1,1]){
            const wall=firstHit(vertices,triangles,lateral,midPoint[(lateral+1)%3],midPoint[(lateral+2)%3],midPoint[lateral],direction);
            if(wall&&wall.front)walls++;
          }
          if(walls<2)continue;
          const position=[0,0,0];position[axis]=endpoint;position[a1]=u;position[a2]=v;
          const direction=[0,0,0];direction[axis]=sign;
          result.push({
            name:'socket-'+axisNames[axis]+'-'+(sign<0?'min':'max')+'-'+i+'-'+j,
            face:axis+':'+sign,type:'socket',role:'input',position,axis:direction,up:axis===1?[0,0,1]:[0,1,0],
            radius:STUD_RADIUS,diameter:STUD_RADIUS*2,depth:middle.t+.1,confidence:1
          });
        }
      }
    }
    return result;
  }

  // ---------- Analyse dédiée aux pièces du catalogue (mode construction) ----------
  // Contrairement au raccord de la figurine, une pièce peut porter des tenons sur des plans intérieurs
  // (ex. la face verticale de la 99207). On conserve detect() inchangé pour les modèles du personnage.
  function collectGeometry(root){
    root.updateWorldMatrix(true,true);
    const inverseRoot=root.matrixWorld.clone().invert(),vertices=[],triangles=[],bounds=new THREE.Box3();
    root.traverse(node=>{
      if(!node.isMesh)return;
      const positions=node.geometry.attributes.position,normals=node.geometry.attributes.normal;
      if(!positions||!normals)return;
      const toRoot=inverseRoot.clone().multiply(node.matrixWorld),normalMatrix=new THREE.Matrix3().getNormalMatrix(toRoot),base=vertices.length,index=node.geometry.index;
      if(index){for(let i=0;i+2<index.count;i+=3)triangles.push([base+index.getX(i),base+index.getX(i+1),base+index.getX(i+2)]);}
      else for(let i=0;i+2<positions.count;i+=3)triangles.push([base+i,base+i+1,base+i+2]);
      for(let i=0;i<positions.count;i++){
        const point=new THREE.Vector3().fromBufferAttribute(positions,i).applyMatrix4(toRoot);
        const normal=new THREE.Vector3().fromBufferAttribute(normals,i).applyMatrix3(normalMatrix).normalize();
        vertices.push({point,normal});bounds.expandByPoint(point);
      }
    });
    return {vertices,triangles,minimum:bounds.min.toArray(),maximum:bounds.max.toArray()};
  }

  // Tenons sur des plans intérieurs (plancher d'un habitacle, mur intérieur, flanc d'un châssis…).
  // Un tenon se reconnaît à ses ANNEAUX de rayon 6 (base et sommet) à paroi tournée vers l'extérieur. On regroupe les anneaux
  // coaxiaux d'une même saillie (niveaux espacés de 4,6 LDU au plus), puis on décide du sens par la MATIÈRE :
  // la base est l'extrémité où un rayon, parti vers l'extérieur du tenon, démarre à l'intérieur d'un solide (il rencontre
  // d'abord une face vue de dos) ; le sommet est l'autre extrémité. L'ancienne règle (« le tenon pointe vers l'extérieur
  // par rapport au centre de la pièce ») inversait les tenons d'un plancher situé sous le milieu de la pièce et ceux
  // d'un mur intérieur, et créait un tenon fantôme orienté vers le bas à la base de chaque tenon de plancher.
  const STUD_MAX_STEP=4.6,STUD_MAX_SPAN=8;
  function interiorStuds(data){
    const {vertices,triangles,minimum,maximum}=data,center=minimum.map((v,i)=>(v+maximum[i])/2),out=[];
    for(let axis=0;axis<3;axis++){
      const radialAxes=[(axis+1)%3,(axis+2)%3],levels=new Map(),groups=[];
      vertices.forEach(({point})=>{
        const level=Math.round(point.getComponent(axis)*20)/20;
        if(level<=minimum[axis]+PLANE_TOLERANCE||level>=maximum[axis]-PLANE_TOLERANCE)return;
        levels.set(level,(levels.get(level)||0)+1);
      });
      levels.forEach((total,level)=>{
        if(total<8)return;
        const slice=vertices.filter(v=>Math.abs(v.point.getComponent(axis)-level)<=PLANE_TOLERANCE);
        findCircleCenters(slice,radialAxes,STUD_RADIUS,center).forEach(candidate=>{
          let count=0,radial=0;const bins=new Set();
          slice.forEach(({point,normal})=>{
            const u=point.getComponent(radialAxes[0])-candidate.center[0],v=point.getComponent(radialAxes[1])-candidate.center[1],distance=Math.hypot(u,v);
            if(Math.abs(distance-STUD_RADIUS)>RADIAL_TOLERANCE||distance<1e-6)return;
            count++;bins.add(Math.floor((Math.atan2(v,u)+Math.PI)*16/(2*Math.PI)));
            radial+=(normal.getComponent(radialAxes[0])*u+normal.getComponent(radialAxes[1])*v)/distance;
          });
          const score=count?radial/count:0;
          if(count<4||bins.size<4||score<.35)return;          // couronne éventuellement tronquée ; paroi tournée vers l'extérieur uniquement (un creux n'est pas un tenon)
          let group=groups.find(g=>Math.abs(g.u-candidate.center[0])<.3&&Math.abs(g.v-candidate.center[1])<.3);
          if(!group)groups.push(group={u:candidate.center[0],v:candidate.center[1],rings:[]});
          if(!group.rings.some(r=>r.level===level))group.rings.push({level,confidence:score+bins.size/100});
        });
      });
      groups.forEach(group=>{
        group.rings.sort((x,y)=>x.level-y.level);
        const runs=[];
        group.rings.forEach(ring=>{
          const last=runs[runs.length-1];
          if(last&&ring.level-last[last.length-1].level<=STUD_MAX_STEP)last.push(ring);else runs.push([ring]);
        });
        runs.forEach(run=>{
          const lo=run[0].level,hi=run[run.length-1].level,span=hi-lo;
          // Un seul anneau : base d'un tenon dont le sommet est sur la boîte englobante (détecté par detect()) ou anneau isolé.
          // Plus de STUD_MAX_SPAN : pion long, traité par cylinderFeatures().
          if(span<1||span>STUD_MAX_SPAN)return;
          const solidBeyond=s=>{
            const hit=firstHit(vertices,triangles,axis,group.u,group.v,(s<0?lo:hi)+s*.1,s);
            return !!hit&&!hit.front;
          };
          const open=[-1,1].filter(s=>!solidBeyond(s));
          let sign=open.length===1?open[0]:0;
          if(!sign){                                           // ambigu (deux bouts libres ou deux bouts murés) : ancienne heuristique
            const mid=(lo+hi)/2;
            sign=mid>center[axis]+PLANE_TOLERANCE?1:mid<center[axis]-PLANE_TOLERANCE?-1:0;
          }
          if(!sign)return;
          const position=center.slice();position[axis]=sign>0?hi:lo;position[radialAxes[0]]=group.u;position[radialAxes[1]]=group.v;
          const direction=[0,0,0];direction[axis]=sign;
          out.push({name:'stud-interior-'+axisNames[axis]+'-'+(sign<0?'min':'max'),type:'stud',role:'output',position,axis:direction,
            up:axis===1?[0,0,1]:[0,1,0],radius:STUD_RADIUS,diameter:STUD_RADIUS*2,
            depth:Math.min(4.25,measureDepth(vertices,position,direction,radialAxes,STUD_RADIUS,'output')),
            confidence:Math.max(...run.map(r=>r.confidence))});
        });
      });
    }
    return out;
  }

  // Recherche des vraies cavités de grille. La phase vient des tenons de la face opposée quand ils existent,
  // plutôt que du centre de la boîte englobante (important pour les pièces en équerre et asymétriques).
  function buildSockets(data,studs){
    const {vertices,triangles,minimum,maximum}=data,result=[],RIM=RIM_DISTANCE;   // PITCH / RIM_DISTANCE : constantes du module (une seule source)
    const mod=v=>((v%PITCH)+PITCH)%PITCH;
    for(let axis=0;axis<3;axis++){
      const a1=(axis+1)%3,a2=(axis+2)%3;
      for(const sign of [-1,1]){
        const extreme=sign<0?minimum[axis]:maximum[axis];
        const endpoint=supportPlane(data,axis,sign,extreme);if(window.BRICK_SOCKET_DEBUG)console.info("[plan] axe "+axisNames[axis]+(sign<0?"-":"+")+" extreme="+extreme+" appui="+endpoint);   // dessous réel (≠ plan extrême si un appendice dépasse plus bas)
        const rim=vertices.filter(v=>Math.abs(v.point.getComponent(axis)-endpoint)<=PLANE_TOLERANCE)
          .map(v=>[v.point.getComponent(a1),v.point.getComponent(a2)]);
        // Plan d'appui ≠ plan extrême : la boîte de calage de la grille ne vient que du corps (voir mainFootprint), pas des appendices.
        const footprint=endpoint!==extreme?mainFootprint(data,axis,sign,endpoint):null;
        if(!rim.length)continue;
        const phases=new Map();
        studs.forEach(stud=>{
          if(stud.axis[axis]!==-sign)return;
          const pu=mod(stud.position[a1]),pv=mod(stud.position[a2]);
          phases.set(Math.round(pu*10)+','+Math.round(pv*10),[pu,pv]);
        });
        if(!phases.size&&studs.length)continue; // une face sans tenon opposé n'est pas automatiquement un dessous creux
        if(!phases.size){
          let u0=Infinity,u1=-Infinity,v0=Infinity,v1=-Infinity;
          (footprint&&footprint.length?footprint:rim).forEach(([u,v])=>{u0=Math.min(u0,u);u1=Math.max(u1,u);v0=Math.min(v0,v);v1=Math.max(v1,v);});
          // Sans tenon opposé pour donner la phase de la grille (tuiles, plaques lisses…), on teste deux grilles :
          // celle décalée d'un demi-pas (empreinte de largeur paire : creux à ±10, pas sur l'intersection centrale)
          // et celle centrée sur la pièce (creux central, ex. tube / tenon sous une tuile ronde).
          const cu=(u0+u1)/2,cv=(v0+v1)/2,half=PITCH/2;
          const nu=Math.round((u1-u0)/PITCH),nv=Math.round((v1-v0)/PITCH);
          phases.set('bounds',[mod(cu+(nu%2===0?half:0)),mod(cv+(nv%2===0?half:0))]);
          phases.set('centre',[mod(cu),mod(cv)]);
        }
        const taken=new Set(),start=endpoint-sign*.1,dir=-sign,found=[];
        // Plan d'ouverture RÉEL du creux. Le bord de la boîte englobante n'est pas l'ouverture quand quelque chose pend
        // plus bas (dent de la 15070, crochets, pinces…) : le creux était alors posé au bout de la dent et la pièce
        // s'enfonçait dans son support. On lance des rayons dans l'épaisseur de la paroi (axes de la grille, rayons 8,5 et 9,5) :
        // la face d'appui rencontrée en premier donne le plan de l'ouverture.
        const RING=[[1,0],[0,1],[-1,0],[0,-1]],RING_RADII=[8.5,9.5];
        const openingPlane=(u,v,ceiling)=>{
          const clusters=new Map();
          for(const [du,dv] of RING)for(const r of RING_RADII){
            const hit=firstHit(vertices,triangles,axis,u+du*r,v+dv*r,start,dir);
            if(!hit||!hit.front)continue;
            const coord=start+hit.t*dir,gap=Math.abs(coord-ceiling);
            if(gap<CAVITY_MIN_DEPTH)continue;                       // plafond / tube : ce n'est pas une paroi du creux
            const key=Math.round(coord*2);let c=clusters.get(key);
            if(!c)clusters.set(key,c={coord,gap,count:0});c.count++;
          }
          let best=null;
          clusters.forEach(c=>{if(c.count>=2&&(!best||c.count>best.count||(c.count===best.count&&c.gap<best.gap)))best=c;});
          if(best)return best.coord;
          // Repli : les rayons partent 0,1 LDU À L'INTÉRIEUR du plan limite, donc une paroi dont le dessous AFFLEURE ce plan est
          // invisible pour eux (le rayon démarre dans la matière). Un creux sans paroi mesurée héritait alors du plan d'un autre creux
          // (pièce à dessous étagé : la 11477 posait son creux bas au niveau du creux haut). On regarde donc depuis l'extérieur :
          // un dessous de paroi à ras du plan limite prouve que l'ouverture est à ce plan.
          const outside=endpoint+sign*.1;
          let flush=0;
          for(const [du,dv] of RING)for(const r of RING_RADII){
            const hit=firstHit(vertices,triangles,axis,u+du*r,v+dv*r,outside,dir);
            if(hit&&hit.front&&hit.t<=.15&&Math.abs(endpoint-ceiling)>=CAVITY_MIN_DEPTH)flush++;
          }
          return flush>=2?endpoint:null;
        };
        // Portée d'une paroi latérale : 100 LDU AU MINIMUM, mais jamais moins que la pièce entière. Avec 100 fixe, le rayon qui part d'un creux de
        // bout de plaque vers la paroi opposée mesurait 106 LDU sur une 2×6 (86 pour le creux suivant) : il « ne trouvait pas de paroi », le creux
        // comptait 3 côtés sur 4 et était refusé. Toute plaque d'au moins 6 tenons de long perdait ainsi ses deux creux de bout (87609, mais aussi
        // 2×6, 2×8, 1×8…). Dans la boîte englobante, une paroi tournée vers le creux est une paroi, quelle que soit sa distance.
        const POCKET_REACH=100;
        const pocketSides=(u,v,open,ceiling)=>{   // nombre de directions (sur 4) où une paroi tournée vers le creux est à portée, à mi-profondeur
          const point=[0,0,0];point[axis]=(open+ceiling)/2;point[a1]=u;point[a2]=v;
          let sides=0;
          for(const lateral of [a1,a2])for(const direction of [-1,1]){
            const hit=firstHit(vertices,triangles,lateral,point[(lateral+1)%3],point[(lateral+2)%3],point[lateral],direction);
            if(hit&&hit.front&&hit.t<=Math.max(POCKET_REACH,maximum[lateral]-minimum[lateral]+1))sides++;
          }
          return sides;
        };
        const pocketEnclosed=(u,v,open,ceiling)=>pocketSides(u,v,open,ceiling)===4;
        const rimCache=new Map();
        const rimAt=plane=>{
          const key=Math.round(plane*10);let list=rimCache.get(key);
          if(!list){list=vertices.filter(v=>Math.abs(v.point.getComponent(axis)-plane)<=PLANE_TOLERANCE).map(v=>[v.point.getComponent(a1),v.point.getComponent(a2)]);rimCache.set(key,list);}
          return list;
        };
        let lastFail='';const fail=code=>{lastFail=code;return null;};
        const valid=(u,v)=>{
          let middle=firstHit(vertices,triangles,axis,u,v,start,dir),ringDepth=0;
          // Plafond percé au centre (trou de pion, tube creux : pièce à tenon étoilé 11609…) : le rayon central traverse.
          // On se fie alors à l'anneau de rayon 3 pour mesurer le plafond.
          if(!middle||!middle.front||middle.t<CAVITY_MIN_DEPTH){
            // Anneau de rayon 3 : plafond percé d'un petit trou. Anneau de rayon 5 : creux sous un tenon OUVERT (35480, 77850, 85861…) :
            // l'alésage de ces tenons (Ø8, rayon 4) traverse la plaque de part en part, donc le rayon central ET l'anneau de rayon 3 passent dans le
            // trou sans rencontrer de plafond ; le vrai plafond est la couronne entre l'alésage (r 4) et la paroi du creux (r 6), à 5 LDU de l'axe.
            let n=0,sum=0;
            for(const ringRadius of [3,5]){
              n=0;sum=0;
              for(let k=0;k<8;k++){
                const a=k*Math.PI/4,h=firstHit(vertices,triangles,axis,u+Math.cos(a)*ringRadius,v+Math.sin(a)*ringRadius,start,dir);
                if(h&&h.front&&h.t>=CAVITY_MIN_DEPTH){n++;sum+=h.t;}
              }
              if(n>=8)break;
            }
            if(n<8||(middle&&middle.front===false&&middle.t<CAVITY_MIN_DEPTH))return fail('1');
            middle={t:sum/n,front:true};ringDepth=middle.t;
          }
          if(!ringDepth&&firstHit(vertices,triangles,axis,u,v,start,-dir))return fail('2');
          // Obstacle dans l'empreinte du tenon : la position vient de la phase des tenons opposés, mais un tube / une paroi qui affleure le plan
          // d'ouverture à moins de 5 LDU de l'axe empêcherait le tenon d'entrer (30165 : tube central Ø16 et tenons du dessus à z = 0 donnaient des
          // creux faux en (±10 ; 0) qui chassaient les vrais creux (±10 ; ±10) via phantomLattice).
          {
            const outsideStart=endpoint+sign*.1;
            for(let k=0;k<16;k++){
              const a=k*Math.PI/8,h=firstHit(vertices,triangles,axis,u+Math.cos(a)*5,v+Math.sin(a)*5,outsideStart,dir);
              if(h&&h.front&&h.t<=.3)return fail('3');
            }
          }
          const ceiling=start+middle.t*dir,plane=openingPlane(u,v,ceiling);
          // La pièce doit border l'ouverture : on cherche le bord sur le plan d'ouverture (et non sur le bord de la boîte englobante).
          if(!(plane===null?rim:rimAt(plane)).some(([x,y])=>Math.hypot(x-u,y-v)<=RIM))return fail('4');
          let r3=0,r5=0;
          for(let k=0;k<8;k++){
            const a=k*Math.PI/4;
            const h3=firstHit(vertices,triangles,axis,u+Math.cos(a)*3,v+Math.sin(a)*3,start,dir);
            const h5=firstHit(vertices,triangles,axis,u+Math.cos(a)*5,v+Math.sin(a)*5,start,dir);
            if(h3&&h3.front&&h3.t>=CAVITY_MIN_DEPTH)r3++;
            if(h5&&h5.front&&h5.t>=CAVITY_MIN_DEPTH)r5++;
          }
          // Les anneaux à 3/5 LDU tolèrent les chanfreins et parois fines. Un logement complet est fermé sur ses quatre côtés.
          // Sur certains tenons de bord volontairement tronqués (93604), un vrai demi-logement s'ouvre au contour de la pièce :
          // la phase vient alors de tenons opposés déjà détectés, et les deux côtés encore présents doivent confirmer la cavité.
          // Un vrai creux est fermé sur les côtés. Sans ce test, un point EN PLEIN AIR au-dessus d'un bout bas (rayon qui frôle une pente, bord
          // de la boîte à moins de RIM) passait pour un creux : connecteur fantôme (11477 : « socket » à 8 LDU au-dessus de l'extrémité basse).
          const sides=pocketSides(u,v,plane===null?endpoint:plane,ceiling);
          if(r3>=7&&r5>=3&&sides===4)return {middle,plane,ceiling};
          const edgeDistance=Math.min(u-minimum[a1],maximum[a1]-u,v-minimum[a2],maximum[a2]-v);
          if(edgeDistance<=RIM&&r3>=4&&r5>=2&&sides>=2)return {middle,plane,ceiling,partial:true};
          // Plafond ajouré (tuile « grille » 2412b, plaques à fentes) : les rayons de l'anneau traversent les fentes.
          // Le creux est accepté s'il est fermé latéralement : à mi-profondeur, un rayon dans chacune des 4 directions
          // du plan de la grille rencontre une paroi tournée vers le creux.
          return pocketEnclosed(u,v,plane===null?endpoint:plane,ceiling)?{middle,plane,ceiling}:fail('pocket');
        };
        phases.forEach(([pu,pv])=>{
          const u0=minimum[a1]+mod(pu-minimum[a1]),v0=minimum[a2]+mod(pv-minimum[a2]);
          for(let u=u0;u<=maximum[a1]+1e-6;u+=PITCH)for(let v=v0;v<=maximum[a2]+1e-6;v+=PITCH){
            const key=Math.round(u*10)+','+Math.round(v*10);if(taken.has(key))continue;
            const hit=valid(u,v);
            if(!hit){if(window.BRICK_SOCKET_DEBUG)console.info('[Creux] face '+axisNames[axis]+(sign<0?'-':'+')+' u='+u.toFixed(1)+' v='+v.toFixed(1)+' refusé (test '+lastFail+')');continue;}
            taken.add(key);
            found.push({u,v,hit});
          }
        });
        // Les creux dont le plan n'a pas pu être mesuré (cases intérieures d'une grille : pas de paroi à portée)
        // prennent le plan le plus courant des autres creux de la même face ; à défaut, le bord de la boîte englobante.
        const counts=new Map();
        found.forEach(({hit})=>{if(hit.plane!==null){const k=Math.round(hit.plane*2);const c=counts.get(k)||{plane:hit.plane,n:0};c.n++;counts.set(k,c);}});
        let common=endpoint,top=0;counts.forEach(c=>{if(c.n>top){top=c.n;common=c.plane;}});
        const measured=found.filter(f=>f.hit.plane!==null);
        const nearestPlane=(u,v)=>{
          let bestPlane=common,bestD=Infinity;
          measured.forEach(f=>{const d=Math.hypot(f.u-u,f.v-v);if(d<bestD-1e-6){bestD=d;bestPlane=f.hit.plane;}});
          return bestPlane;
        };
        found.forEach(({u,v,hit})=>{
          let plane=hit.plane!==null?hit.plane:nearestPlane(u,v);
          // Un écart de ≤ 2 LDU avec la boîte englobante est un liseré / chanfrein de bord (54200, 85984 : 1 LDU), pas un étagement :
          // la pièce repose sur son point le plus bas. Seuls les vrais étagements (≥ 4 LDU, ex. dessous à deux niveaux de la 11477) comptent.
          if(Math.abs(plane-endpoint)<=2)plane=endpoint;
          // Creux percé dans le plafond d'une cavité plus large (évidement central de 87609 : plafond à 12 LDU du dessous, poche montant à 4) :
          // openingPlane() y mesure le plan du plafond environnant (12), mais un tenon n'y arrive pas par le plafond, il monte depuis le dessous à
          // travers la cavité, qui est fermée sur ses quatre côtés entre le plan le plus bas et ce plafond. L'ouverture utile est donc le plan le plus
          // bas, comme pour les autres creux de la même plaque. Sinon connect() enfonçait de 4 LDU un tenon posé sur la poche, la plaque entrait dans
          // le mur de tenons et la pose était refusée ; seuls les creux au plan bas restaient, d'où des poses décalées d'un tenon à gauche ou à droite.
          // Un vrai dessous étagé (11477 : pièce basse d'un seul côté) n'est pas fermé sur ses quatre côtés à mi-hauteur : inchangé.
          else if(hit.plane!==null&&Math.abs(hit.plane-endpoint)>=CAVITY_MIN_DEPTH&&pocketSides(u,v,endpoint,hit.plane)===4)plane=endpoint;
          const position=[0,0,0],direction=[0,0,0];position[axis]=plane;position[a1]=u;position[a2]=v;direction[axis]=sign;
          result.push({name:'socket-build-'+axisNames[axis]+'-'+(sign<0?'min':'max')+'-'+result.length,
            face:axis+':'+sign,type:'socket',role:'input',position,axis:direction,up:axis===1?[0,0,1]:[0,1,0],
            radius:STUD_RADIUS,diameter:STUD_RADIUS*2,depth:Math.abs(plane-hit.ceiling),confidence:1});
        });
      }
    }
    return result;
  }

  // Plan d'appui RÉEL d'une face de la boîte englobante. Quand une pièce porte, côté dessous, un élément qui dépasse plus bas que le corps
  // (pinces horizontales de la 30350c : 2 LDU sous la tuile ; crochets, dents…), le plan extrême de la boîte englobante n'est plus le dessous de la
  // pièce mais le bout de cet élément. La phase de la grille de creux (calée sur les sommets de ce plan) était alors prise sur les seules pinces :
  // creux fantômes au milieu de la tuile et aucun creux à la place des vrais. Si les faces tournées vers l'extérieur du plan extrême sont une
  // fraction négligeable de celles d'un plan voisin (≤ SUPPORT_BAND LDU) ET débordent de l'emprise de celui-ci, ce plan voisin est le dessous réel.
  const SUPPORT_BAND=12,SUPPORT_MINOR=.25,SUPPORT_SIGNIFICANT=.2;
  function supportPlane(data,axis,sign,endpoint){
    const {vertices,triangles}=data,a1=(axis+1)%3,a2=(axis+2)%3,areas=new Map();
    for(const [ia,ib,ic] of triangles){
      const A=vertices[ia],B=vertices[ib],C=vertices[ic],pa=A.point,pb=B.point,pc=C.point;
      const level=Math.round(pa.getComponent(axis)*20)/20;
      if(Math.abs(pb.getComponent(axis)-pa.getComponent(axis))>1e-3||Math.abs(pc.getComponent(axis)-pa.getComponent(axis))>1e-3)continue;   // pas dans un plan perpendiculaire à l'axe
      if(A.normal.getComponent(axis)*sign<.5)continue;                                                                                          // tournée vers l'extérieur uniquement
      const distance=(endpoint-level)*sign;
      if(distance<-PLANE_TOLERANCE||distance>SUPPORT_BAND)continue;
      const area=Math.abs((pb.getComponent(a1)-pa.getComponent(a1))*(pc.getComponent(a2)-pa.getComponent(a2))-(pc.getComponent(a1)-pa.getComponent(a1))*(pb.getComponent(a2)-pa.getComponent(a2)))/2;
      areas.set(level,(areas.get(level)||0)+area);
    }
    // Le plan principal est le plus EXTÉRIEUR des plans significatifs (≥ SUPPORT_SIGNIFICANT du plus grand) : le rebord du dessous, et non le plafond
    // du creux (plus grand, mais tourné vers le même côté, plus en retrait).
    let maxArea=0,endArea=0;
    areas.forEach((area,level)=>{maxArea=Math.max(maxArea,area);if(Math.abs(level-endpoint)<=PLANE_TOLERANCE)endArea+=area;});
    let main=null,mainArea=0;
    areas.forEach((area,level)=>{
      if(area<SUPPORT_SIGNIFICANT*maxArea)return;
      if(main===null||(endpoint-level)*sign<(endpoint-main)*sign){main=level;mainArea=area;}
    });
    if(main===null||Math.abs(main-endpoint)<=PLANE_TOLERANCE||endArea>=SUPPORT_MINOR*mainArea)return endpoint;
    // Le plan extrême doit déborder de l'emprise du plan principal (sinon c'est un étage de la pièce, pas un appendice : 11477).
    // Emprise mesurée sur les FACES du plan principal (mainFootprint), pas sur tous les sommets à cette hauteur : le flanc d'un pion rond passe
    // souvent pile à la hauteur du dessous (4600 : pions de roue, y = 8) et élargissait l'emprise jusqu'à lui. Il ne « débordait » donc plus et
    // les creux étaient posés au bas des pions : la pièce flottait de 2 LDU au-dessus des tenons.
    const bounds=[Infinity,-Infinity,Infinity,-Infinity];
    (mainFootprint(data,axis,sign,main)||[]).forEach(([u,v])=>{
      bounds[0]=Math.min(bounds[0],u);bounds[1]=Math.max(bounds[1],u);bounds[2]=Math.min(bounds[2],v);bounds[3]=Math.max(bounds[3],v);
    });
    const outside=vertices.some(({point})=>{
      if(Math.abs(point.getComponent(axis)-endpoint)>PLANE_TOLERANCE)return false;
      const u=point.getComponent(a1),v=point.getComponent(a2);
      return u<bounds[0]-1||u>bounds[1]+1||v<bounds[2]-1||v>bounds[3]+1;
    });
    return outside?main:endpoint;
  }

  // Emprise du dessous proprement dit : sur le plan d'appui, plus grande composante connexe (par sommets partagés) de faces tournées vers l'extérieur.
  // Les appendices qui affleurent le même plan sans toucher le corps (embouts des pinces de la 30350c, à y = 8 comme le rebord de la tuile mais
  // 6 LDU plus loin) étiraient sinon la boîte de calage de la grille d'un tenon entier (74 LDU au lieu de 60 : parité inversée, grille décalée).
  function mainFootprint(data,axis,sign,plane){
    const {vertices,triangles}=data,a1=(axis+1)%3,a2=(axis+2)%3,parent=new Map(),area=new Map(),pts=new Map();
    const key=p=>Math.round(p.getComponent(a1)*20)+','+Math.round(p.getComponent(a2)*20);
    const find=k=>{let r=k;while(parent.get(r)!==r)r=parent.get(r);while(parent.get(k)!==r){const n=parent.get(k);parent.set(k,r);k=n;}return r;};
    const tris=[];
    for(const [ia,ib,ic] of triangles){
      const V=[vertices[ia],vertices[ib],vertices[ic]];
      if(V.some(({point})=>Math.abs(point.getComponent(axis)-plane)>PLANE_TOLERANCE)||V[0].normal.getComponent(axis)*sign<.5)continue;
      const [pa,pb,pc]=V.map(v=>v.point);
      const a=Math.abs((pb.getComponent(a1)-pa.getComponent(a1))*(pc.getComponent(a2)-pa.getComponent(a2))-(pc.getComponent(a1)-pa.getComponent(a1))*(pb.getComponent(a2)-pa.getComponent(a2)))/2;
      const keys=[pa,pb,pc].map(key);
      keys.forEach((k,i)=>{if(!parent.has(k)){parent.set(k,k);area.set(k,0);}pts.set(k,[[pa,pb,pc][i].getComponent(a1),[pa,pb,pc][i].getComponent(a2)]);});
      keys.slice(1).forEach(k=>{const x=find(keys[0]),y=find(k);if(x!==y)parent.set(y,x);});
      tris.push([keys[0],a]);
    }
    tris.forEach(([k,a])=>{const r=find(k);area.set(r,(area.get(r)||0)+a);});
    let best=null,bestArea=-1;
    area.forEach((a,r)=>{if(parent.get(r)===r&&a>bestArea){bestArea=a;best=r;}});
    if(best===null)return null;
    const rim=[];pts.forEach((uv,k)=>{if(find(k)===best)rim.push(uv);});
    return rim;
  }

  // Boîtes de collision voxelisées : on retire d'abord les surfaces des tenons sortants pour qu'ils puissent
  // pénétrer dans les sockets d'une autre pièce sans collision artificielle.
  function bodyBoxes(data,connectors){
    // Pièces Technic (axes, trous traversants) : cotes en multiples de 2 LDU et ajustements serrés (une brique de 20 LDU entre deux poutres
    // espacées de 20). Un pas de 4 LDU faisait déborder les boîtes jusqu'à 4 LDU et fermait ces passages : pas de 2 LDU pour ces pièces.
    const technic=connectors.some(c=>c.rod||c.hole||c.type==='axle'||c.type==='axlehole');
    const {vertices,triangles}=data,VOXEL=technic?2:4;
    const protrusions=connectors.filter(c=>c.role==='output'&&(c.type==='stud'||c.type==='bar')).map(c=>({
      position:new THREE.Vector3(...c.position),axis:new THREE.Vector3(...c.axis),depth:c.depth||4,radius:c.radius,mid:!!c.mid
    }));
    // Barre / poignée en pleine pièce (`mid`) : le connecteur est au centre, la barre s'étend des deux côtés (±depth).
    const inside=(c,p)=>{const offset=p.clone().sub(c.position),along=offset.dot(c.axis);
      if(c.mid?Math.abs(along)>c.depth+.1:(along>PLANE_TOLERANCE+.1||along<-(c.depth+.1)))return false;
      return offset.addScaledVector(c.axis,-along).length()<=c.radius+.4;};
    // Boule d'une rotule (type 'ball', position = centre de la boule, axe = du corps vers la boule) : la boule et son col n'ont pas de volume de collision propre,
    // sinon elles s'enfonceraient dans la coque de la pièce voisine (leurs boîtes voxelisées se chevaucheraient dès la pose). La coque (bsocket) garde ses parois.
    const balls=connectors.filter(c=>c.type==='ball'&&c.role==='output').map(c=>({
      center:new THREE.Vector3(...c.position),neck:new THREE.Vector3(...c.axis).negate().normalize(),radius:c.radius||8,length:c.neck||10
    }));
    const insideBall=(c,p)=>{const d=p.clone().sub(c.center);if(d.length()<=c.radius+.5)return true;
      const along=d.dot(c.neck);return along>=-.1&&along<=c.length+.1&&d.addScaledVector(c.neck,-along).length()<=Math.max(4.6,c.radius*.575);};   // col plus large sur les grosses rotules
    const kept=triangles.filter(tri=>!protrusions.some(c=>tri.every(i=>inside(c,vertices[i].point)))&&!balls.some(c=>tri.every(i=>insideBall(c,vertices[i].point))));
    if(!kept.length)return [];
    const rawMin=[Infinity,Infinity,Infinity],rawMax=[-Infinity,-Infinity,-Infinity];
    kept.forEach(tri=>tri.forEach(i=>{const p=vertices[i].point;for(let a=0;a<3;a++){rawMin[a]=Math.min(rawMin[a],p.getComponent(a));rawMax[a]=Math.max(rawMax[a],p.getComponent(a));}}));
    // Une cellule vide de marge autour de la géométrie permet de distinguer les cavités ouvertes
    // (habitacle, passage de roue, évidement de châssis) des volumes réellement enfermés.
    // Pièces Technic : grille alignée sur des multiples du pas (les faces réelles sont à des cotes paires), pas sur le coin de la pièce.
    // Phase de la grille, axe par axe : calée pour que le plus de FACES planes (pondérées par leur aire) tombent sur une limite de cellule.
    // Une face en milieu de cellule était gonflée jusqu'à une demi-cellule : une pose qui ne fait qu'effleurer la voisine était refusée
    // (18974 : face à z = 0 devenue z = 2,2 car le coin de la pièce est à z = -29,85, arche arrondie). Candidats : phase du coin de la pièce
    // (comportement historique, retenue à égalité) puis multiples de 1 LDU. Pièces Technic : inchangé.
    const gridPhase=axis=>{
      const planes=new Map();
      kept.forEach(([ia,ib,ic])=>{
        const A=vertices[ia].point,B=vertices[ib].point,C=vertices[ic].point;
        const n=new THREE.Vector3().subVectors(B,A).cross(new THREE.Vector3().subVectors(C,A)),area=n.length()/2;
        if(area<1e-6||Math.abs(n.getComponent(axis))<.999*n.length())return;
        const c=Math.round(A.getComponent(axis)*20)/20;
        planes.set(c,(planes.get(c)||0)+area);
      });
      const corner=(((rawMin[axis]-VOXEL)%VOXEL)+VOXEL)%VOXEL;
      const score=ph=>{let e=0;planes.forEach((area,c)=>{let d=(((c-ph)%VOXEL)+VOXEL)%VOXEL;d=Math.min(d,VOXEL-d);e+=area*d;});return e;};
      let best=corner,bestScore=score(corner);
      for(let k=0;k<VOXEL;k++){const sc=score(k);if(sc<bestScore-1e-6){best=k;bestScore=sc;}}
      return best;
    };
    const min=rawMin.map((v,a)=>{
      if(technic)return Math.floor((v-VOXEL)/VOXEL)*VOXEL;
      const ph=gridPhase(a);return Math.floor((v-VOXEL-ph)/VOXEL)*VOXEL+ph;
    }),max=rawMax.map(v=>v+VOXEL);
    const dims=[0,1,2].map(a=>Math.max(3,Math.ceil((max[a]-min[a]-1e-6)/VOXEL))),[nx,ny,nz]=dims;
    if(nx*ny*nz>180000)return [{min:rawMin,max:rawMax}];
    const total=nx*ny*nz,cell=new Uint8Array(total),id=(x,y,z)=>(y*nz+z)*nx+x;
    const mark=p=>{const x=Math.min(nx-1,Math.max(0,Math.floor((p.x-min[0])/VOXEL))),y=Math.min(ny-1,Math.max(0,Math.floor((p.y-min[1])/VOXEL))),z=Math.min(nz-1,Math.max(0,Math.floor((p.z-min[2])/VOXEL)));cell[id(x,y,z)]=1;};
    const tmp=new THREE.Vector3(),ab=new THREE.Vector3(),ac=new THREE.Vector3(),centroid=new THREE.Vector3(),toCentre=new THREE.Vector3();
    kept.forEach(([ia,ib,ic])=>{
      const A=vertices[ia].point,B=vertices[ib].point,C=vertices[ic].point,N=vertices[ia].normal;
      ab.subVectors(B,A);ac.subVectors(C,A);centroid.copy(A).add(B).add(C).multiplyScalar(1/3);
      const n=Math.min(120,Math.max(1,Math.ceil(Math.max(A.distanceTo(B),B.distanceTo(C),C.distanceTo(A))/(VOXEL/2))));
      for(let i=0;i<=n;i++)for(let j=0;j<=n-i;j++){
        tmp.copy(A).addScaledVector(ab,i/n).addScaledVector(ac,j/n).addScaledVector(N,-.05);
        // Un échantillon pile sur une limite de cellule (arête d'un flanc à y=8, par exemple) marquait la cellule voisine
        // et faisait déborder la boîte d'une cellule entière (4 LDU) : on le rentre de 0,05 LDU vers le centre du triangle.
        toCentre.copy(centroid).sub(tmp);toCentre.addScaledVector(N,-toCentre.dot(N));const len=toCentre.length();   // rappel dans le plan du triangle uniquement : le décalage vers la matière est conservé
        if(len>1e-9)tmp.addScaledVector(toCentre,Math.min(.05,len)/len);
        mark(tmp);
      }
    });
    // Marque les vides reliés à l'extérieur. Les cellules vides enfermées deviennent du volume solide,
    // mais les ouvertures qui débouchent réellement sur l'extérieur restent libres pour le joueur.
    const outside=new Uint8Array(total),queue=new Int32Array(total);let head=0,tail=0;
    const seed=index=>{if(!cell[index]&&!outside[index]){outside[index]=1;queue[tail++]=index;}};
    for(let y=0;y<ny;y++)for(let z=0;z<nz;z++){seed(id(0,y,z));seed(id(nx-1,y,z));}
    for(let x=0;x<nx;x++)for(let z=0;z<nz;z++){seed(id(x,0,z));seed(id(x,ny-1,z));}
    for(let x=0;x<nx;x++)for(let y=0;y<ny;y++){seed(id(x,y,0));seed(id(x,y,nz-1));}
    while(head<tail){const index=queue[head++],x=index%nx,z=Math.floor(index/nx)%nz,y=Math.floor(index/(nx*nz));
      if(x>0)seed(index-1);if(x+1<nx)seed(index+1);
      if(y>0)seed(index-nx*nz);if(y+1<ny)seed(index+nx*nz);
      if(z>0)seed(index-nx);if(z+1<nz)seed(index+nx);
    }
    for(let i=0;i<total;i++)if(!outside[i])cell[i]=1;
    const used=new Uint8Array(total),boxes=[];
    for(let y=0;y<ny;y++)for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
      if(!cell[id(x,y,z)]||used[id(x,y,z)])continue;
      let x1=x;while(x1+1<nx&&cell[id(x1+1,y,z)]&&!used[id(x1+1,y,z)])x1++;
      let z1=z;const rowFree=zz=>{for(let xx=x;xx<=x1;xx++)if(!cell[id(xx,y,zz)]||used[id(xx,y,zz)])return false;return true;};
      while(z1+1<nz&&rowFree(z1+1))z1++;
      let y1=y;const layerFree=yy=>{for(let zz=z;zz<=z1;zz++)for(let xx=x;xx<=x1;xx++)if(!cell[id(xx,yy,zz)]||used[id(xx,yy,zz)])return false;return true;};
      while(y1+1<ny&&layerFree(y1+1))y1++;
      for(let yy=y;yy<=y1;yy++)for(let zz=z;zz<=z1;zz++)for(let xx=x;xx<=x1;xx++)used[id(xx,yy,zz)]=1;
      // Bornées à la géométrie réelle (rawMin / rawMax) : une cellule de voxel mal attribuée (normale inversée, face
      // pile sur une limite de cellule) ne peut plus déborder de la pièce. Avant, une boîte pouvait dépasser de 0,2 tenon,
      // ce qui soulevait la pièce au-dessus du sol et la faisait « gêner » sa voisine alors qu'elles ne se touchaient pas.
      const lo=[min[0]+x*VOXEL,min[1]+y*VOXEL,min[2]+z*VOXEL].map((v,a)=>Math.max(rawMin[a],v));
      const hi=[min[0]+(x1+1)*VOXEL,min[1]+(y1+1)*VOXEL,min[2]+(z1+1)*VOXEL].map((v,a)=>Math.min(rawMax[a],v));
      if(hi[0]-lo[0]>1e-6&&hi[1]-lo[1]>1e-6&&hi[2]-lo[2]>1e-6)boxes.push({min:lo,max:hi});
    }
    return connectors.some(c=>c.swivel)?clearSwivel(boxes):boxes;
  }
  // Charnière pivotante (2429 / 2430) : les deux moitiés sont imbriquées autour de l'axe (x=0, z=0) et leurs voxels s'y chevauchent à tous les angles.
  // On retire des boîtes un carré de ±SWIVEL_CLEAR LDU autour de l'axe ; le reste de la plaque garde ses collisions (pliage du mauvais côté refusé).
  const SWIVEL_CLEAR=11;
  function clearSwivel(boxes){
    const out=[],c=SWIVEL_CLEAR;
    const push=(min,max)=>{if(max.every((v,i)=>v-min[i]>1e-6))out.push({min,max});};
    boxes.forEach(({min,max})=>{
      if(min[0]>=c||max[0]<=-c||min[2]>=c||max[2]<=-c){out.push({min,max});return;}
      push(min,[Math.min(max[0],-c),max[1],max[2]]);
      push([Math.max(min[0],c),min[1],min[2]],max);
      const x0=Math.max(min[0],-c),x1=Math.min(max[0],c);
      push([x0,min[1],min[2]],[x1,max[1],Math.min(max[2],-c)]);
      push([x0,min[1],Math.max(min[2],c)],[x1,max[1],max[2]]);
    });
    return out;
  }

  function analyze(root){return analyzeData(collectGeometry(root),root);}
  // Recalcule les boîtes de collision avec une liste de connecteurs DIFFÉRENTE de celle vue par le maillage dans analyzeData().
  // Les boîtes sont figées dès analyze() : tout tenon que le maillage n'a pas reconnu à ce moment-là (tenon ouvert stud2.dat pris pour un
  // creux ou un « pion », tenon que seule la lecture du .dat retrouve ensuite) n'est pas retiré du volume de collision. Son cylindre est alors
  // voxelisé comme du corps plein : la pièce paraît plus large / plus haute qu'elle ne l'est (87609 : 4 tenons latéraux = 4 blocs de 12×12×4 LDU
  // dépassant du flanc). `connectors` doit suivre la convention de bodyBoxes() : tenon = position au SOMMET, axe vers l'extérieur.
  function rebuildBoxes(root,connectors){
    const data=collectGeometry(root);
    return data.vertices.length?bodyBoxes(data,connectors):[];
  }
  function analyzeData(data,root){
    if(!data.vertices.length)return {connectors:[],boxes:[],bounds:null};
    const detected=detect(root,data),studs=detected.filter(c=>c.type==='stud'&&c.role==='output').concat(interiorStuds(data));
    const uniqueStuds=deduplicate(studs),gridSockets=buildSockets(data,uniqueStuds);
    // Ne pas jeter les sockets circulaires détectés hors grille : ils représentent notamment
    // les trous isolés / embouts ronds excentrés. Les logements de grille reconstruits plus
    // précisément gardent la priorité lorsqu'ils occupent le même emplacement.
    // Même cavité = même sens et même droite d'emboîtement, quel que soit le plan : sur une pièce à dessous étagé (11477), le creux grossier
    // de detect() (plan de la boîte englobante, profondeur jusqu'au plafond) n'est pas au même plan que le creux mesuré, et survivait.
    const sameCavity=(a,b)=>a.type===b.type&&a.role===b.role&&a.axis.every((v,i)=>Math.abs(v-b.axis[i])<1e-6)&&
      [0,1,2].every(i=>Math.abs(a.axis[i])>.5||Math.abs(a.position[i]-b.position[i])<1);
    const offGridCandidates=detected.filter(c=>c.type==='socket'&&c.role==='input'&&
      (Number(c.depth)||0)>=CAVITY_MIN_DEPTH&&
      !gridSockets.some(g=>sameCavity(g,c)));
    // Creux de la grille de la boîte englobante (latticeSockets) qui chevauche un vrai creux de tenon sans être sur le même axe : phantôme.
    // Sur une pièce à partie basse déportée (99781 : voile 12 LDU sous la plaque), la face basse de la boîte englobante est le bas du voile ;
    // la grille s'y centre sur la boîte entière et donne des « creux » à 4 LDU des vrais, 12 LDU trop bas, profonds de 16 : la pièce se posait
    // sur ces faux creux, décalée et flottante. Deux creux de tenons Ø12 ne peuvent pas être à moins de 12 LDU l'un de l'autre sans coïncider.
    const lateralGap=(a,b)=>Math.hypot(...[0,1,2].filter(i=>Math.abs(a.axis[i])<.5).map(i=>a.position[i]-b.position[i]));
    // Creux de grille (latticeSockets) centré sur la boîte englobante : un tenon qui dépasse d'un côté (tenons latéraux de 87609, z jusqu'à -14)
    // décale le centre, donc toute la grille, de quelques LDU (2 ici). Ses creux tombent à côté des vrais, qui sont sur la phase des tenons
    // opposés ; s'il n'y a pas de vrai creux voisin pour les chasser (bouts de plaque), ils restaient et ancraient la pièce 2 LDU hors grille.
    // Un creux de grille à moins de 4 LDU d'un nœud de la phase des tenons, sans être dessus, est un écart de centrage : fantôme.
    // (Un décalage d'un demi-tenon, plaque « jumper », est à 10 LDU : jamais touché.)
    const nearMissLattice=c=>{
      const m=/^socket-([xyz])-(min|max)-\d+-\d+$/.exec(c.name||'');if(!m)return false;
      const ai='xyz'.indexOf(m[1]),sign=m[2]==='max'?1:-1,a1=(ai+1)%3,a2=(ai+2)%3;
      const gap=(x,y)=>{const d=Math.abs(x-y)%PITCH;return Math.min(d,PITCH-d);};
      let near=false;
      for(const s of uniqueStuds){
        if(s.axis[ai]!==-sign)continue;
        const du=gap(c.position[a1],s.position[a1]),dv=gap(c.position[a2],s.position[a2]);
        if(du<=.5&&dv<=.5)return false;
        if(du<=4&&dv<=4)near=true;
      }
      return near;
    };
    const phantomLattice=c=>/^socket-[xyz]-(min|max)-\d+-\d+$/.test(c.name||'')&&(nearMissLattice(c)||gridSockets.some(g=>
      g.axis.every((v,i)=>Math.abs(v-c.axis[i])<1e-6)&&lateralGap(g,c)>=1&&lateralGap(g,c)<2*STUD_RADIUS));
    const offGridSockets=offGridCandidates.filter(c=>!phantomLattice(c));
    offGridSockets.forEach(c=>{c.offGrid=true;c.confidence=Math.max(.6,Number(c.confidence)||0);});
    const uniqueDetectedStuds=uniqueStuds.filter(c=>!detected.some(d=>d.type==='stud'&&d.position.every((v,i)=>Math.abs(v-c.position[i])<.1)));
    const connectors=detected.filter(c=>c.type!=='socket').concat(uniqueDetectedStuds,offGridSockets,gridSockets);
    // Tenons longs (axes, pions de spoiler…) et trous traversants / latéraux (trous de pion Technic) : voir cylinderFeatures().
    // (placés en tête : à position égale, le pion complet — profondeur réelle — l'emporte sur le « tenon » de 4 LDU de detect())
    const cross=crossFeatures(data);
    const cylinders=cylinderFeatures(data).filter(c=>!cross.covers(c));
    let final=mergeRodEchoes(collapseLines(deduplicate([...cross.connectors,...cylinders,...wheelSeats(data,cylinders),...connectors.filter(c=>!cross.covers(c))])));
    // Pinces (clip) et barres / poignées en pleine pièce : ajoutées APRÈS collapseLines(), qui ne garderait qu'un connecteur par droite\n    // (deux pinces alignées sur une même droite doivent rester deux pinces).
    const grips=barClipFeatures(data,final);
    if(grips.connectors.length)final=final.filter(c=>!grips.covers(c)).concat(grips.connectors);
    // Trou des tenons creux (3062b…) : reçoit le petit pion plein de rayon 4 du dessous des briques / plaques 1×N (voir hollowStudHoles()).
    // Posés APRÈS collapseLines() / barClipFeatures() : ils remplacent le `clip` grossier de detect() et les faux « trous de roue » qui occupent le même trou.
    const holes=hollowStudHoles(data,final);
    if(holes.length)final=final.filter(c=>!((c.type==='clip'||c.type==='whole')&&holes.some(h=>onHoleLine(h,c)))).concat(holes);
    final.forEach(c=>{if(c.type==='bar'&&c.role==='output'&&!c.mid)c.flush=isFlushPin(data,c);});
    // Un pneu n'a aucun autre point d'accroche : les « socket » issus de la bande de roulement (jusqu'à 44 sur 23798) sont des fantômes.
    if(final.some(c=>c.type==='tyre'))final=final.filter(c=>c.type==='tyre');
    final=final.concat(stubAxles(data));   // essieux fins (motos…), reconnus d'après la forme
    if(!final.length)final=fallbackSockets(data);   // dernier recours : rien détecté du tout
    return {connectors:final,boxes:bodyBoxes(data,final),bounds:{min:data.minimum,max:data.maximum}};
  }

  // ---------- Essieux fins (rayon 2 LDU) : motos ----------
  // Sans liste de modèles : on cherche des cylindres de rayon 2 alignés, en DEUX tronçons séparés de la largeur d'un moyeu (16 à 24 LDU).
  //  · parois creuses (fourche, bras arrière)      → `wpin` sortant : le châssis porte une roue ;
  //  · parois pleines, au centre d'une pièce ronde → `whole` entrant : la roue à essieux.
  // Le rayon 2 ne s'accouple qu'avec lui-même : les roues de voiture (rayon 4) ne sont pas concernées.
  const STUB_RADIUS=2;
  // Centres des arcs de ce rayon, à partir de cordes courtes : un DEMI-cylindre suffit (findCircleCenters exige des points diamétralement opposés).
  function arcCenters(walls,radial,radius){
    const unique=new Map();
    walls.forEach(({point})=>{const u=point.getComponent(radial[0]),v=point.getComponent(radial[1]);unique.set(Math.round(u*20)+','+Math.round(v*20),[u,v]);});
    const points=[...unique.values()],centers=new Map();
    if(points.length>600)return [];
    for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++){
      const [u1,v1]=points[i],[u2,v2]=points[j],du=u2-u1,dv=v2-v1,d=Math.hypot(du,dv);
      if(d<.5||d>radius*2+.05)continue;
      const h=Math.sqrt(Math.max(0,radius*radius-d*d/4))/d;
      for(const side of [1,-1]){
        const u=(u1+u2)/2-side*dv*h,v=(v1+v2)/2+side*du*h,key=Math.round(u*4)+','+Math.round(v*4);
        const entry=centers.get(key)||{u:0,v:0,n:0};
        entry.u+=u;entry.v+=v;entry.n++;centers.set(key,entry);
      }
    }
    return [...centers.values()].filter(c=>c.n>=4).map(c=>({center:[c.u/c.n,c.v/c.n]}));
  }
  function stubAxles(data){
    const {vertices,minimum,maximum}=data,center=minimum.map((v,i)=>(v+maximum[i])/2),size=maximum.map((v,i)=>v-minimum[i]),out=[];
    for(let axis=0;axis<3;axis++){
      const radial=[(axis+1)%3,(axis+2)%3],levels=new Map(),lines=[];
      vertices.forEach(vertex=>{
        const level=Math.round(vertex.point.getComponent(axis)*8)/8;
        let slice=levels.get(level);if(!slice)levels.set(level,slice=[]);
        slice.push(vertex);
      });
      levels.forEach((slice,level)=>{
        // Sommets à paroi radiale seulement (les couronnes et bouchons ne comptent pas).
        const walls=slice.filter(v=>Math.abs(v.normal.getComponent(axis))<.3);
        if(walls.length<5)return;
        arcCenters(walls,radial,STUB_RADIUS).forEach(candidate=>{
          let count=0,score=0;const bins=new Set();
          walls.forEach(({point,normal})=>{
            const u=point.getComponent(radial[0])-candidate.center[0],v=point.getComponent(radial[1])-candidate.center[1],d=Math.hypot(u,v);
            if(Math.abs(d-STUB_RADIUS)>.15)return;
            count++;bins.add(Math.floor((Math.atan2(v,u)+Math.PI+.01)*16/(2*Math.PI))%16);
            score+=(normal.getComponent(radial[0])*u+normal.getComponent(radial[1])*v)/d;
          });
          if(bins.size<5||Math.abs(score/count)<.7)return;
          let line=lines.find(l=>Math.abs(l.u-candidate.center[0])<.4&&Math.abs(l.v-candidate.center[1])<.4);
          if(!line)lines.push(line={u:candidate.center[0],v:candidate.center[1],hole:[],pin:[]});
          line[score<0?'hole':'pin'].push(level);
        });
      });
      const found=[];
      lines.forEach(line=>{
        for(const kind of ['hole','pin']){
          const low=line[kind].filter(l=>l<center[axis]),high=line[kind].filter(l=>l>center[axis]);
          if(low.length<2||high.length<2)continue;
          // Trou : on mesure l'écartement INTÉRIEUR (la place du moyeu). Essieu : la longueur HORS TOUT (ses racines sont noyées dans le moyeu).
          const a=kind==='hole'?Math.max(...low):Math.min(...low),b=kind==='hole'?Math.min(...high):Math.max(...high),span=b-a;
          if(span<(kind==='hole'?16:24)||span>(kind==='hole'?24.5:32)||Math.abs((a+b)/2-center[axis])>2)continue;
          if(kind==='hole'&&axis===1)continue;                         // un essieu de roulement est horizontal
          if(kind==='pin'){                                            // roue : essieu au centre d'un disque
            const centred=Math.abs(line.u-center[radial[0]])<1&&Math.abs(line.v-center[radial[1]])<1;
            const round=Math.abs(size[radial[0]]-size[radial[1]])<3&&size[radial[0]]>=24;
            if(!centred||!round)continue;
          }
          found.push({kind,line});
        }
      });
      found.forEach(({kind,line},index)=>{
        const position=[0,0,0];position[axis]=center[axis];position[radial[0]]=line.u;position[radial[1]]=line.v;
        for(const sign of [1,-1]){
          const direction=[0,0,0];direction[axis]=sign;
          out.push({name:'stub-'+kind+'-'+axisNames[axis]+'-'+index+(sign<0?'-min':'-max'),type:kind==='hole'?'wpin':'whole',
            role:kind==='hole'?'output':'input',position:position.slice(),axis:direction,up:axis===1?[0,0,1]:[0,1,0],
            radius:STUB_RADIUS,diameter:STUB_RADIUS*2,depth:0,confidence:1});
        }
      });
    }
    return out;
  }

  // ---------- Trou d'un tenon creux ↔ pion du dessous ----------
  // Un tenon creux (3062b, tenons « open stud ») est percé d'un trou de rayon 4. Il reçoit le petit pion plein de rayon 4 qu'on trouve sous les briques et
  // plaques 1×N (3023b : stud3.dat, qui affleure le plan du dessous). Côté pion, c'est un `bar` (sortant) ; côté trou, un `clip` (entrant) : les deux sont déjà
  // compatibles (typesCompatible). Ce qui manquait :
  //  - reconnaître le trou sur TOUT tenon, pas seulement sur le plan extrême de la boîte englobante (detect()), et sans le prendre pour un trou de roue ;
  //  - la profondeur de pose. Le trou descend sous le tenon (8 LDU pour le 3062b, il traverse la brique) et un pion de brique mesure 20 LDU (hauteur de la cavité) :
  //    connect() s'enfonçait de min(8, 20) = 8 LDU, alors que le pion AFFLEURE le dessous de la pièce : c'est le plan du dessous qui vient reposer sur le corps, soit
  //    la hauteur du tenon. Sur une plaque (pion de 4 LDU) les deux valeurs coïncidaient ; sous une brique (3004, 3010, 3622) la pièce entrait de 4 LDU dans le corps.
  //    Le trou porte donc `seat` (hauteur du tenon) et le pion `flush` (affleure son plan d'appui) ; connect() plafonne l'enfoncement à `seat` pour ce couple.
  //    Un pion qui dépasse réellement (antenne, tige : pas de face autour de son bout) n'est pas `flush` et s'enfonce comme avant, jusqu'au fond du trou.
  const HOLE_RADIUS=4,HOLE_TOLERANCE=.35;
  try{console.info('[connecteurs] hollowStudHoles v3 chargé (3 passes : stricte / tolérante / sommets)');}catch(e){}
  // Deux passes : une STRICTE (géométrie LDraw récente, parois propres) puis une TOLÉRANTE pour les modèles plus détaillés ou anciens
  // (3062b avec plusieurs sous-fichiers : couronne partiellement recouverte, normales inversées, paroi du trou facettée, plancher du trou à < 3,5 LDU…).
  // Un trou n'est accepté que si le trou de rayon 4 est PROUVÉ par au moins 3 directions sur 4 à rayon 4 ± tolérance ET un axe central dégagé :
  // un tenon plein (3023, 3001…) n'a ni l'un ni l'autre, donc aucun faux trou n'apparaît.
  const HOLE_PASSES=[
    {name:'strict',minClear:CAVITY_MIN_DEPTH,ringMiss:0,crownMin:7,crownT:.3,wallMin:4,wallTol:HOLE_TOLERANCE,needFront:true},
    {name:'tolerant',minClear:2,ringMiss:2,crownMin:4,crownT:.8,wallMin:3,wallTol:.7,needFront:false}
  ];
  function hollowStudHoles(data,connectors){
    const {vertices,triangles}=data,out=[];
    const debug=!!window.BRICK_HOLE_DEBUG;
    connectors.forEach(stud=>{
      if(stud.type!=='stud'||stud.role!=='output'||stud.rod||Math.abs(stud.radius-STUD_RADIUS)>.25)return;
      const axis=stud.axis.findIndex(v=>v);
      if(axis<0||stud.axis.some((v,i)=>i!==axis&&v))return;
      const sign=stud.axis[axis],inward=-sign,ra=[(axis+1)%3,(axis+2)%3],u=stud.position[ra[0]],v=stud.position[ra[1]],top=stud.position[axis];
      const start=top+sign*.1,height=Number(stud.depth)||4;
      // Un vrai tenon fait au plus STUD_MAX_STEP de haut ; la paroi extérieure d'un anneau long (pince du 4081b : rayon 6 sur 16 LDU, rayon 4 à l'intérieur) n'en est pas un.
      if(measureDepth(vertices,stud.position,stud.axis,ra,STUD_RADIUS,'output')>STUD_MAX_STEP)return;
      let accepted=null,lastWhy='';
      for(const pass of HOLE_PASSES){
        const why=testHollowStud(data,pass,axis,sign,inward,ra,u,v,start,top,height);
        if(why===true){accepted=pass;break;}
        lastWhy+=pass.name+': '+why+' · ';
      }
      // 3e passe, purement par sommets (insensible au sens des normales, à la facettisation et aux sous-fichiers du modèle).
      if(!accepted){
        const why=hollowByVertices(vertices,axis,sign,ra,u,v,top);
        if(why===true)accepted={name:'sommets'};else lastWhy+='sommets: '+why;
      }
      if(!accepted){if(debug)console.info('[tenon creux] refusé ('+stud.position.map(x=>+x.toFixed(1))+') '+lastWhy);return;}
      const position=stud.position.slice(),direction=stud.axis.slice();
      let depth=measureDepth(vertices,position,direction,ra,HOLE_RADIUS,'input');
      // Mesure impossible (paroi du trou en facettes / normales inversées) : on prend la profondeur dégagée sur l'axe, sinon la hauteur du tenon.
      if(!(depth>=1)){const hit=firstHit(vertices,triangles,axis,u,v,start,inward);depth=hit?Math.max(hit.t,height):Math.max(height,CAVITY_MIN_DEPTH*2);}
      console.info('[tenon creux] accepté ('+accepted.name+') en '+position.map(x=>+x.toFixed(1))+' profondeur '+depth);
      out.push({name:'hollow-'+axisNames[axis]+'-'+(sign<0?'min':'max'),face:axis+':'+sign,type:'clip',role:'input',hollow:true,position,axis:direction,up:stud.up.slice(),
        radius:HOLE_RADIUS,diameter:HOLE_RADIUS*2,depth,seat:Math.min(height,depth),confidence:1.2});
    });
    return out;
  }
  // Preuve par les sommets : un tenon creux a des sommets sur un cercle de rayon 4 (paroi du trou) dans les 10 premiers LDU sous son sommet, répartis sur tout le tour,
  // et AUCUN sommet à moins de 3,2 LDU de l'axe sur les 3,5 premiers LDU (un tenon plein a le centre de son disque au sommet).
  function hollowByVertices(vertices,axis,sign,ra,u,v,top){
    const bins=new Set();let plug=0;
    for(const {point} of vertices){
      const depth=(top-point.getComponent(axis))*sign;     // >0 : sous le sommet du tenon
      if(depth<-.2||depth>10)continue;
      const du=point.getComponent(ra[0])-u,dv=point.getComponent(ra[1])-v,r=Math.hypot(du,dv);
      if(depth<=3.5&&r<3.2)plug++;
      if(depth>=.5&&Math.abs(r-HOLE_RADIUS)<=.3)bins.add(Math.floor((Math.atan2(dv,du)+Math.PI)*8/(2*Math.PI)));
    }
    if(plug)return 'axe plein ('+plug+' sommets)';
    if(bins.size<6)return 'paroi r=4 absente ('+bins.size+'/8 secteurs)';
    return true;
  }
  // true si le tenon est creux, sinon le motif du refus.
  function testHollowStud(data,pass,axis,sign,inward,ra,u,v,start,top,height){
    const {vertices,triangles}=data;
    // 1. L'axe du tenon est dégagé (un tenon plein bute aussitôt sur son sommet) ; de même sur un cercle de rayon 3 (au plus `ringMiss` écarts).
    const clearAt=(du,dv)=>{const hit=firstHit(vertices,triangles,axis,u+du,v+dv,start,inward);return !hit||((hit.front||!pass.needFront)&&hit.t>=pass.minClear);};
    if(!clearAt(0,0))return 'axe central bouché';
    let miss=0;
    for(let k=0;k<8;k++)if(!clearAt(Math.cos(k*Math.PI/4)*3,Math.sin(k*Math.PI/4)*3))miss++;
    if(miss>pass.ringMiss)return 'anneau r=3 bouché ('+miss+'/8)';
    // 2. Couronne pleine entre le trou et la paroi du tenon (rayon 5) : sommet du tenon à ras du plan.
    let crown=0;
    for(let k=0;k<8;k++){
      const hit=firstHit(vertices,triangles,axis,u+Math.cos(k*Math.PI/4)*5,v+Math.sin(k*Math.PI/4)*5,start,inward);
      if(hit&&(hit.front||!pass.needFront)&&hit.t<=pass.crownT)crown++;
    }
    if(crown<pass.crownMin)return 'couronne r=5 absente ('+crown+'/8)';
    // 3. Paroi du trou à rayon 4, mesurée à mi-hauteur du tenon, dans les 4 directions.
    const mid=[0,0,0];mid[axis]=top+inward*Math.min(2,height/2);mid[ra[0]]=u;mid[ra[1]]=v;
    let walls=0;
    for(const lateral of ra)for(const direction of [-1,1]){
      const wall=firstHit(vertices,triangles,lateral,mid[(lateral+1)%3],mid[(lateral+2)%3],mid[lateral],direction);
      if(wall&&(wall.front||!pass.needFront)&&Math.abs(wall.t-HOLE_RADIUS)<=pass.wallTol)walls++;
    }
    if(walls<pass.wallMin)return 'paroi r=4 absente ('+walls+'/4)';
    return true;
  }
  // Le connecteur `other` est-il sur la droite du trou `hole`, dans sa longueur (± 0,5 LDU) ? (même axe, même position transversale à 0,6 LDU près)
  function onHoleLine(hole,other){
    const axis=hole.axis.findIndex(v=>v);
    if(axis<0||other.axis[axis]===0||other.axis.some((x,i)=>i!==axis&&x))return false;
    if([0,1,2].some(i=>i!==axis&&Math.abs(other.position[i]-hole.position[i])>=.6))return false;
    const far=hole.position[axis]-hole.axis[axis]*hole.depth,lo=Math.min(hole.position[axis],far)-.5,hi=Math.max(hole.position[axis],far)+.5;
    return other.position[axis]>=lo&&other.position[axis]<=hi;
  }
  // Pion qui affleure son plan d'appui : le rebord du dessous (parois d'une brique, d'une plaque) est à ras du bout du pion. Des rayons partis de l'extérieur, à
  // FLUSH_RINGS LDU de l'axe du pion dans les 4 directions de la grille, butent aussitôt sur une face tournée vers l'extérieur ; au moins 2 sur 8 (un pion 1×N est
  // flanqué de deux parois seulement, de part et d'autre). Les sommets seuls ne suffisent pas : le rebord d'une plaque est fait de grands quadrilatères dont les
  // coins sont à 17–22 LDU du pion. Une tige qui dépasse d'un socle (antenne) n'a rien à ras de son bout : le socle est plus loin sur l'axe.
  const FLUSH_RINGS=[8,9];
  function isFlushPin(data,connector){
    const {vertices,triangles}=data,axis=connector.axis.findIndex(v=>v);
    if(axis<0||connector.axis.some((x,i)=>i!==axis&&x))return false;
    const sign=connector.axis[axis],ra=[(axis+1)%3,(axis+2)%3],start=connector.position[axis]+sign*.1;
    let n=0;
    for(const r of FLUSH_RINGS)for(const [du,dv] of [[1,0],[0,1],[-1,0],[0,-1]]){
      const hit=firstHit(vertices,triangles,axis,connector.position[ra[0]]+du*r,connector.position[ra[1]]+dv*r,start,-sign);
      if(hit&&hit.front&&hit.t<=.25)n++;
    }
    return n>=2;
  }

  // ---------- Croix Technic : axes et trous d'axe ----------
  // Le profil en croix de LDraw (axlehol*.dat, aussi utilisé en négatif pour les axes pleins) est reconnu à sa structure, car ses variantes
  // diffèrent par le détail (coin intérieur à ±2 ou ±2,5, points intermédiaires le long des bras) : 4 pointes (±6, 0) / (0, ±6),
  // 8 épaules (±2, ±5,6) / (±5,6, ±2) et, dans chaque quadrant, un coin intérieur en diagonale à 1,9–2,7 de l'axe. Un cylindre rond n'a ni
  // épaules ni coins. Les parois (normales ⟂ axe) dont tous les sommets sont sur le profil forment un prisme en croix ; le sens des normales
  // (vers l'extérieur = axe plein, vers l'axe = trou) dit s'il s'agit d'un axe ('axle', sortant) ou d'un trou d'axe ('axlehole', entrant).
  const CROSS_TOL=.14;
  const CROSS_KEY=(()=>{
    const out=[[6,0],[-6,0],[0,6],[0,-6]];
    [[1,1],[1,-1],[-1,1],[-1,-1]].forEach(([x,y])=>out.push([x*2,y*5.6023],[x*5.6023,y*2]));
    return out;
  })();
  function onCross(a,b){
    const x=Math.abs(a),y=Math.abs(b);
    if(x<CROSS_TOL&&Math.abs(y-6)<=CROSS_TOL)return true;                       // pointes
    if(y<CROSS_TOL&&Math.abs(x-6)<=CROSS_TOL)return true;
    if(Math.abs(x-2)<=CROSS_TOL&&y>=1.85&&y<=5.65)return true;                   // flancs des bras (sommets intermédiaires compris)
    if(Math.abs(y-2)<=CROSS_TOL&&x>=1.85&&x<=5.65)return true;
    return Math.abs(x-y)<=CROSS_TOL&&x>=1.85&&x<=2.75;                           // coins intérieurs (diagonale)
  }

  function crossFeatures(data){
    const {vertices,triangles}=data,out=[],spansFound=[];
    for(let axis=0;axis<3;axis++){
      const ra=[(axis+1)%3,(axis+2)%3],cells=new Map(),unique=new Map();
      vertices.forEach(({point,normal})=>{
        if(Math.abs(normal.getComponent(axis))>.35)return;
        const a=point.getComponent(ra[0]),b=point.getComponent(ra[1]),key=Math.round(a*4)+','+Math.round(b*4);
        if(!cells.has(key)){cells.set(key,[[a,b]]);unique.set(key,[a,b]);}
        else if(!cells.get(key).some(p=>Math.abs(p[0]-a)<.03&&Math.abs(p[1]-b)<.03))cells.get(key).push([a,b]);
      });
      const has=(a,b)=>{
        const ia=Math.round(a*4),ib=Math.round(b*4);
        for(let i=ia-1;i<=ia+1;i++)for(let j=ib-1;j<=ib+1;j++){
          const list=cells.get(i+','+j);
          if(list&&list.some(p=>Math.abs(p[0]-a)<=CROSS_TOL&&Math.abs(p[1]-b)<=CROSS_TOL))return true;
        }
        return false;
      };
      // Coin intérieur en diagonale, dans chacun des 4 quadrants, autour du centre candidat.
      const hasCorners=(cu,cv)=>{
        const found=[false,false,false,false];
        for(let i=Math.round((cu-4)*4);i<=Math.round((cu+4)*4);i++)for(let j=Math.round((cv-4)*4);j<=Math.round((cv+4)*4);j++){
          const list=cells.get(i+','+j);if(!list)continue;
          for(const [a,b] of list){
            const x=a-cu,y=b-cv;
            if(Math.abs(Math.abs(x)-Math.abs(y))<=CROSS_TOL&&Math.abs(x)>=1.85&&Math.abs(x)<=2.75)found[(x>0?1:0)+(y>0?2:0)]=true;
          }
        }
        return found.every(Boolean);
      };
      // Centres candidats : un sommet est supposé être l'une des 4 pointes.
      const centers=new Map();
      unique.forEach(([a,b])=>{
        for(const [tx,ty] of [[6,0],[-6,0],[0,6],[0,-6]]){
          const cu=a-tx,cv=b-ty,key=Math.round(cu*10)+','+Math.round(cv*10);
          if(centers.has(key)||!has(cu-tx,cv-ty))continue;
          // Une pointe peut manquer (paroi voisine fusionnée dans la pièce) : 3 pointes sur 4 et 7 épaules sur 8 suffisent.
          const tips=CROSS_KEY.slice(0,4).filter(([x,y])=>has(cu+x,cv+y)).length,shoulders=CROSS_KEY.slice(4).filter(([x,y])=>has(cu+x,cv+y)).length;
          if(tips>=3&&shoulders>=7&&hasCorners(cu,cv))centers.set(key,[cu,cv]);
        }
      });
      centers.forEach(([cu,cv])=>{
        // Tronçons continus de paroi en croix + sens des normales.
        const spans=[];let score=0;
        for(const [ia,ib,ic] of triangles){
          const A=vertices[ia],B=vertices[ib],C=vertices[ic];
          let lo=Infinity,hi=-Infinity,ok=true,mu=0,mv=0;
          for(const V of [A,B,C]){
            const a=V.point.getComponent(ra[0])-cu,b=V.point.getComponent(ra[1])-cv;
            if(!onCross(a,b)){ok=false;break;}
            const along=V.point.getComponent(axis);lo=Math.min(lo,along);hi=Math.max(hi,along);mu+=a/3;mv+=b/3;
          }
          if(!ok||hi-lo<.1||Math.abs(A.normal.getComponent(axis))>.35)continue;
          spans.push([lo,hi]);
          const len=Math.hypot(mu,mv)||1;
          score+=(A.normal.getComponent(ra[0])*mu+A.normal.getComponent(ra[1])*mv)/len;
        }
        if(!spans.length)return;
        spans.sort((x,y)=>x[0]-y[0]);
        const runs=[];
        spans.forEach(([lo,hi])=>{const last=runs[runs.length-1];if(last&&lo<=last[1]+.2)last[1]=Math.max(last[1],hi);else runs.push([lo,hi]);});
        const isRod=score>0;
        runs.forEach(([lo,hi],index)=>{
          if(hi-lo<2)return;
          const freeEnd=(sign,from)=>!firstHit(vertices,triangles,axis,cu,cv,from+sign*.1,sign);
          const position=along=>{const p=[0,0,0];p[axis]=along;p[ra[0]]=cu;p[ra[1]]=cv;return p;};
          const direction=sign=>{const d=[0,0,0];d[axis]=sign;return d;};
          const up=axis===1?[0,0,1]:[0,1,0];
          spansFound.push({axis,u:cu,v:cv,lo,hi});
          if(!isRod){
            [-1,1].filter(sign=>freeEnd(sign,sign<0?lo:hi)).forEach(sign=>out.push({
              name:'axlehole-'+axisNames[axis]+'-'+(sign<0?'min':'max')+'-'+index,type:'axlehole',role:'input',hole:true,
              position:position(sign<0?lo:hi),axis:direction(sign),up,radius:6,diameter:12,depth:hi-lo,confidence:1.3
            }));
            return;
          }
          // Axe plein : le vrai bout dépasse de la dernière paroi (biseau de 2,5 LDU) ; la longueur d'emboîtement est celle de tout l'axe.
          const tipOf=sign=>{
            let tip=sign<0?lo:hi;
            vertices.forEach(({point})=>{
              const along=point.getComponent(axis);
              if(sign<0?(along>=lo-3.2&&along<tip):(along<=hi+3.2&&along>tip)){
                if(Math.hypot(point.getComponent(ra[0])-cu,point.getComponent(ra[1])-cv)<=6.6)tip=along;
              }
            });
            return tip;
          };
          const tips={'-1':tipOf(-1),'1':tipOf(1)};
          // Butée (axe « with Stop ») : un disque ou une collerette plus large que le trou (rayon > 6,8) collé contre la dernière paroi en croix. Ce bout ne peut
          // pas entrer dans un trou : ce n'est pas un connecteur insérable (avant, il en donnait un faux, jumeau du vrai, de profondeur différente). Le bout opposé
          // est marqué `stopped` : l'axe y est arrêté par la butée, qui reste contre l'entrée du trou (voir planSlide).
          const hasStop=sign=>{
            const wall=sign<0?lo:hi;let n=0;
            for(const {point} of vertices){
              if(Math.abs(point.getComponent(axis)-wall)>.6)continue;
              const d=Math.hypot(point.getComponent(ra[0])-cu,point.getComponent(ra[1])-cv);
              if(d>6.8&&d<=16)n++;
            }
            return n>=6;
          };
          const stop={'-1':hasStop(-1),'1':hasStop(1)};
          if(stop['-1']&&stop['1']){stop['-1']=false;stop['1']=false;}   // butée aux deux bouts : cas ambigu, comportement d'origine
          [-1,1].filter(sign=>!stop[sign]&&freeEnd(sign,tips[sign])).forEach(sign=>out.push({
            name:'axle-'+axisNames[axis]+'-'+(sign<0?'min':'max')+'-'+index,type:'axle',role:'output',rod:true,
            position:position(tips[sign]),axis:direction(sign),up,radius:6,diameter:12,depth:Math.abs(tips[sign]-(sign<0?hi:lo)),confidence:1.3,
            ...(stop[-sign]?{stopped:true}:{})
          }));
        });
      });
    }
    // Un connecteur rond (tenon d'extrémité, trou de pion) sur la même ligne qu'un tronçon en croix en est un faux écho : écarté.
    const covers=c=>{
      if(c.type==='axle'||c.type==='axlehole'||(c.type!=='stud'&&c.type!=='socket'))return false;
      const axis=c.axis.findIndex(v=>v);
      if(axis<0||c.axis.some((v,i)=>i!==axis&&v))return false;
      const ra=[(axis+1)%3,(axis+2)%3];
      return spansFound.some(s=>s.axis===axis&&Math.abs(c.position[ra[0]]-s.u)<.6&&Math.abs(c.position[ra[1]]-s.v)<.6&&
        c.position[axis]>=s.lo-4.5&&c.position[axis]<=s.hi+4.5);
    };
    return {connectors:out,covers};
  }

  // ---------- Pneu ↔ jante ----------
  // Un pneu se glisse sur une jante : aucun tenon ni creux de grille, seulement des cylindres coaxiaux. On les reconnaît à leur profil radial.
  //  - JANTE : paroi tournée vers l'extérieur, de rayon R1 = rayon maximal de la pièce (les flasques), avec une gorge un peu plus étroite
  //    (R2 entre R1-4 et R1-1) et un moyeu plein près de l'axe. Connecteur « rim » (sortant), un par sens de l'axe, au centre de la pièce.
  //  - PNEU : anneau creux (aucun sommet près de l'axe) dont l'alésage a deux niveaux : talons de rayon R1 sur les bords, rayon R2 plus
  //    étroit au milieu. Connecteur « tyre » (entrant) de rayon R1, au centre de la pièce.
  // Les deux se posent centre sur centre, axes opposés : même mécanique que les autres connecteurs (connect()).
  function wheelSeats(data,cylinders){
    const {vertices,triangles,minimum,maximum}=data,center=minimum.map((v,i)=>(v+maximum[i])/2),out=[];
    for(let axis=0;axis<3;axis++){
      const ra=[(axis+1)%3,(axis+2)%3],levels=new Map();
      let reach=0,nearest=Infinity;
      const axialSize=maximum[axis]-minimum[axis];
      // Un moyeu de jante / alésage de pneu traverse une part importante de la largeur axiale.
      // Une simple cavité courte sous une tuile ronde (ex. cinq logements de 14769) ne suffit pas.
      const fullWidth=e=>(e.hi-e.lo)>=Math.max(5,axialSize*.65);
      vertices.forEach(({point,normal})=>{
        const u=point.getComponent(ra[0])-center[ra[0]],v=point.getComponent(ra[1])-center[ra[1]],d=Math.hypot(u,v);
        reach=Math.max(reach,d);nearest=Math.min(nearest,d);
        if(Math.abs(normal.getComponent(axis))>.35||d<3)return;
        const key=Math.round(d*5)/5;let e=levels.get(key);
        if(!e){e={radius:d,count:0,score:0,bins:new Set(),lo:Infinity,hi:-Infinity};levels.set(key,e);}
        e.count++;e.score+=(normal.getComponent(ra[0])*u+normal.getComponent(ra[1])*v)/d;
        e.bins.add(Math.floor((Math.atan2(v,u)+Math.PI)*16/(2*Math.PI)));
        const along=point.getComponent(axis);e.lo=Math.min(e.lo,along);e.hi=Math.max(e.hi,along);
      });
      // Un pneu est un corps de révolution : ses points les plus éloignés de l'axe (bande de roulement) couvrent presque tout le tour.
      // Une poutre Technic a, elle aussi, un alésage à deux niveaux (trou de pion + lamage de rayon 8) et un centre creux, mais ses points
      // les plus éloignés ne sont qu'à une extrémité : ce n'est pas un pneu (faux « 2 pneus » sur les poutres et les connecteurs d'axe).
      const treadBins=new Set();
      vertices.forEach(({point})=>{
        const u=point.getComponent(ra[0])-center[ra[0]],v=point.getComponent(ra[1])-center[ra[1]];
        if(Math.hypot(u,v)>=reach-.8)treadBins.add(Math.floor((Math.atan2(v,u)+Math.PI)*16/(2*Math.PI)));
      });
      const roundBody=treadBins.size>=12;
      // Les clés de rayon (pas de 0,2) coupent parfois une même paroi en deux (37,46 / 37,54) : on fusionne les niveaux voisins (≤ 0,3 LDU).
      const sortedLevels=[...levels.values()].sort((p,q)=>p.radius-q.radius),merged=[];
      sortedLevels.forEach(e=>{
        const last=merged[merged.length-1];
        if(last&&e.radius-last.topRadius<=.3){
          last.count+=e.count;last.score+=e.score;last.sumRadius+=e.radius*e.count;last.topRadius=e.radius;
          e.bins.forEach(bin=>last.bins.add(bin));last.lo=Math.min(last.lo,e.lo);last.hi=Math.max(last.hi,e.hi);
        }else merged.push({radius:e.radius,count:e.count,score:e.score,bins:new Set(e.bins),lo:e.lo,hi:e.hi,topRadius:e.radius,sumRadius:e.radius*e.count});
      });
      merged.forEach(e=>{e.radius=e.sumRadius/e.count;});
      const walls=merged.filter(e=>e.count>=16&&e.bins.size>=12&&Math.abs(e.score/e.count)>.6&&e.hi-e.lo>=2);
      const outward=walls.filter(e=>e.score>0).sort((p,q)=>q.radius-p.radius),inward=walls.filter(e=>e.score<0).sort((p,q)=>p.radius-q.radius);   // inward : du plus petit au plus grand rayon
      const groups=merged.filter(e=>e.count>=16&&e.bins.size>=8);
      // Un talon / un flasque touche les DEUX bords de la pièce (et pas seulement le milieu).
      const edgeSpan=axialSize*.2,bothEdges=e=>e.lo<=minimum[axis]+edgeSpan&&e.hi>=maximum[axis]-edgeSpan;
      let type=null,R=0;
      // Centre : une jante a un moyeu (matière sur l'axe ou simple trou d'axe / de pion, jamais plus large que 7 LDU) ; un pneu est un anneau
      // dont l'alésage est plus large (rayon ≥ 7 : le plus petit pneu LEGO a un alésage de 8 LDU).
      const hollow=nearest>=7;
      if(roundBody&&!hollow){
        // JANTE : bord extérieur de la pièce (rayon ≈ rayon maximal) sur presque toute la largeur, avec une gorge juste en dessous (R-5 … R-0,8).
        // Les proportions écartent les pions (très longs), les engrenages et les plaques rondes (trop plats).
        // La gorge est centrée sur la largeur (les deux talons sont symétriques) : un tenon posé sur une face (brique ronde, plaque ronde) ne l'est pas.
        const lip=outward.filter(e=>e.radius>=Math.max(MIN_WHEEL_RADIUS,reach*.9)&&bothEdges(e)&&fullWidth(e))[0];
        const midPlane=(minimum[axis]+maximum[axis])/2;
        // Une jante est ÉCHANCRÉE au milieu : dans le plan médian, la surface extérieure est plus basse que les talons. Une brique ronde, une plaque
        // ronde ou une bague gardent le même rayon sur toute la hauteur (leur paroi interne à R-2 imite la gorge, mais pas ce profil extérieur).
        const outerAtMidPlane=()=>{
          let best=0;
          triangles.forEach(([i,j,k])=>{
            const ps=[vertices[i].point,vertices[j].point,vertices[k].point],side=ps.map(p=>p.getComponent(axis)-midPlane);
            if(Math.min(...side)>1e-6||Math.max(...side)<-1e-6)return;
            for(let n=0;n<3;n++){
              const p=ps[n],q=ps[(n+1)%3],sp=side[n],sq=side[(n+1)%3];
              if(Math.abs(sp)>1e-6&&(sp<0)===(sq<0))continue;
              const t=Math.abs(sp)<1e-6||Math.abs(sp-sq)<1e-9?0:sp/(sp-sq);
              best=Math.max(best,Math.hypot(p.getComponent(ra[0])+(q.getComponent(ra[0])-p.getComponent(ra[0]))*t-center[ra[0]],
                p.getComponent(ra[1])+(q.getComponent(ra[1])-p.getComponent(ra[1]))*t-center[ra[1]]));
            }
          });
          return best;
        };
        if(lip&&axialSize>=lip.radius*.5&&axialSize<=lip.radius*3&&
           groups.some(e=>e!==lip&&e.radius>=lip.radius-5&&e.radius<=lip.radius-.8&&e.hi-e.lo>=Math.max(3,axialSize*.1)&&Math.abs((e.lo+e.hi)/2-midPlane)<=axialSize*.15)&&outerAtMidPlane()<=lip.radius-.1){type='rim';R=lip.radius;}
      }else if(roundBody&&hollow){
        // PNEU : alésage (rayon ≈ nearest) plus étroit au milieu, puis TALONS un peu plus larges (+0,8 … +8 LDU) sur les deux bords.
        // Les cavités internes d'un gros pneu (rayon bien plus grand) ne comptent pas : seules les parois proches de l'alésage sont examinées.
        const bore=inward.find(e=>e.radius<=nearest+.8);
        const bead=bore&&inward.filter(e=>e.radius>bore.radius+.8&&e.radius<=bore.radius+8&&bothEdges(e)).sort((p,q)=>q.radius-p.radius)[0];
        if(bead&&bead.radius>=MIN_WHEEL_RADIUS&&reach>=bead.radius*1.3&&axialSize>=bead.radius*.35){type='tyre';R=bead.radius;}
      }
      if(globalThis.DBG)console.log('  => type',type,'R',R,'nearest',nearest.toFixed(2),'reach',reach.toFixed(2));
      if(!type)continue;
      [-1,1].forEach(sign=>{
        const direction=[0,0,0];direction[axis]=sign;
        out.push({name:type+'-'+axisNames[axis]+'-'+(sign<0?'min':'max'),type,role:type==='rim'?'output':'input',position:center.slice(),axis:direction,
          up:axis===1?[0,0,1]:[0,1,0],radius:R,diameter:R*2,depth:0,confidence:1.1});
      });
    }
    return out;
  }

  // Dernier recours (aucun connecteur détecté) : pièce lisse dont l'empreinte est un multiple de 20 LDU → creux de grille sous la pièce
  // (face max Y en LDraw). Confiance faible ; pièces sans empreinte de grille (accessoires, étoiles…) : liste vide, la pièce reste affichable.
  function fallbackSockets(data){
    const {minimum,maximum}=data,size=[0,1,2].map(a=>maximum[a]-minimum[a]);
    const n1=Math.round(size[0]/PITCH),n2=Math.round(size[2]/PITCH);
    if(n1<1||n2<1||n1>LATTICE_MAX||n2>LATTICE_MAX||Math.abs(size[0]-n1*PITCH)>4||Math.abs(size[2]-n2*PITCH)>4||size[1]<CAVITY_MIN_DEPTH)return [];
    // La face du dessous doit être réellement plane et couvrir l'empreinte (un pneu ou un cylindre ne touche son plan que par une ligne).
    const flat=data.vertices.filter(({point})=>Math.abs(point.y-maximum[1])<=PLANE_TOLERANCE);
    if(flat.length<4)return [];
    const spanOf=axis=>Math.max(...flat.map(v=>v.point.getComponent(axis)))-Math.min(...flat.map(v=>v.point.getComponent(axis)));
    if(spanOf(0)<size[0]*.8||spanOf(2)<size[2]*.8)return [];
    const center=minimum.map((v,i)=>(v+maximum[i])/2),out=[];
    for(let i=0;i<n1;i++)for(let j=0;j<n2;j++)out.push({
      name:'socket-fallback-'+i+'-'+j,face:'1:1',type:'socket',role:'input',
      position:[center[0]+(i-(n1-1)/2)*PITCH,maximum[1],center[2]+(j-(n2-1)/2)*PITCH],axis:[0,1,0],up:[0,0,1],
      radius:STUD_RADIUS,diameter:STUD_RADIUS*2,depth:Math.min(4,size[1]),confidence:.2
    });
    return out;
  }

  // ---------- Cylindres : pions longs et trous de pion ----------
  // Pourquoi : detect() ne cherche des cercles que sur les faces de la boîte englobante, et interiorStuds() ne voit que les
  // tenons (normales sortantes) ; les trous de pion creusés dans un flanc (ex. connhol3 de la 30643, à 8 LDU sous la face)
  // n'étaient jamais détectés, et un pion à nervures (30626) était vu comme plusieurs « tenons » de 4 LDU échelonnés.
  // Ici on ne regarde que les sommets de PAROI (normale perpendiculaire à l'axe) : les disques plats ne diluent plus le
  // score radial. Paroi tournée vers l'extérieur = pion ; vers l'intérieur = trou.
  function cylinderFeatures(data){
    const {vertices,triangles,minimum,maximum}=data,center=minimum.map((v,i)=>(v+maximum[i])/2),out=[];
    // Deux familles de cylindres : rayon 6 (pions Technic, trous de pion) et rayon 4 (pions de roue / trous à encoche).
    const FAMILIES=[
      {R:STUD_RADIUS,tol:RADIAL_TOLERANCE,minPin:5,minHole:3.5,wheel:false},   // minPin 5 (et non 3,5) : un tenon ordinaire (stud.dat) est un cylindre de rayon 6 et de hauteur 4 ; avec 3,5 chaque tenon était pris pour un « pion » (rod) qui, placé en tête de deduplicate(), remplaçait le vrai tenon (28 « pins » sur une plaque 2x14) ; un vrai pion Technic mesure ≥ 8 LDU. // un tenon creux (stud4) a une paroi intérieure de 4 LDU : ce n'est pas un trou de pion ; minHole 5,5 et non 6,5 : le trou central des poutres minces (6632) ne mesure que 6 LDU entre ses deux lamages de rayon 8
      {R:WHEEL_RADIUS,tol:WHEEL_TOLERANCE,minPin:6,minHole:6,wheel:true}
    ];
    for(const family of FAMILIES){
    const R=family.R,TOL=family.tol;
    for(let axis=0;axis<3;axis++){
      const ra=[(axis+1)%3,(axis+2)%3],levels=new Map();
      vertices.forEach(vertex=>{
        if(Math.abs(vertex.normal.getComponent(axis))>.35)return;
        const level=Math.round(vertex.point.getComponent(axis)*20)/20;
        let list=levels.get(level);if(!list){list=[];levels.set(level,list);}
        list.push(vertex);
      });
      const groups=new Map();
      levels.forEach((slice,level)=>{
        if(slice.length<8)return;
        findCircleCenters(slice,ra,R,center).filter(c=>c.support>=3).forEach(candidate=>{
          let count=0,radial=0;const bins=new Set();
          slice.forEach(({point,normal})=>{
            const u=point.getComponent(ra[0])-candidate.center[0],v=point.getComponent(ra[1])-candidate.center[1],distance=Math.hypot(u,v);
            if(Math.abs(distance-R)>TOL||distance<1e-6)return;
            count++;bins.add(Math.floor((Math.atan2(v,u)+Math.PI)*16/(2*Math.PI)));
            radial+=(normal.getComponent(ra[0])*u+normal.getComponent(ra[1])*v)/distance;
          });
          const score=count?radial/count:0;
          // Jante à encoche : la paroi du trou est interrompue 4 fois, on accepte donc moins de secteurs angulaires.
          if(count<8||bins.size<(family.wheel?6:8)||Math.abs(score)<.6)return;
          const kind=score>0?'pin':'hole',key=kind+'|'+Math.round(candidate.center[0]*10)+','+Math.round(candidate.center[1]*10);
          let group=groups.get(key);
          if(!group){group={kind,u:candidate.center[0],v:candidate.center[1],lo:level,hi:level};groups.set(key,group);}
          group.lo=Math.min(group.lo,level);group.hi=Math.max(group.hi,level);
        });
      });
      groups.forEach(group=>{
        // Tronçons réellement continus de paroi : intervalles des triangles posés sur ce cercle, fusionnés. Sans cela, deux trous
        // alignés (un à chaque bout de la pièce) étaient fusionnés en un seul trou de la longueur de la pièce.
        const spans=[];
        for(const [ia,ib,ic] of triangles){
          let lo=Infinity,hi=-Infinity,on=true,mu=0,mv=0;
          for(const i of [ia,ib,ic]){
            const point=vertices[i].point,along=point.getComponent(axis);
            if(Math.abs(Math.hypot(point.getComponent(ra[0])-group.u,point.getComponent(ra[1])-group.v)-R)>TOL){on=false;break;}
            lo=Math.min(lo,along);hi=Math.max(hi,along);mu+=point.getComponent(ra[0])-group.u;mv+=point.getComponent(ra[1])-group.v;
          }
          if(!on||hi-lo<=.1)continue;
          // Sens de la paroi (vers l'extérieur > 0, vers l'axe < 0), pondéré plus bas par la longueur du triangle : voir le vote par tronçon.
          const len=Math.hypot(mu,mv)||1,nrm=vertices[ia].normal;
          spans.push([lo,hi,(nrm.getComponent(ra[0])*mu+nrm.getComponent(ra[1])*mv)/len]);
        }
        spans.sort((x,y)=>x[0]-y[0]);
        // Tronçons : fusion des intervalles qui se touchent, avec la somme (sens × longueur) et la longueur cumulée de leurs triangles.
        const allRuns=[];
        spans.forEach(([lo,hi,facing])=>{
          const last=allRuns[allRuns.length-1],weight=hi-lo;
          if(last&&lo<=last[1]+.2){last[1]=Math.max(last[1],hi);last[2]+=facing*weight;last[3]+=weight;}else allRuns.push([lo,hi,facing*weight,weight]);
        });
        // Un tronçon dont la paroi est, en moyenne, NETTEMENT de sens opposé à celui du groupe n'en fait pas partie. Les groupes sont classés par niveau, or une paroi de même
        // rayon et de sens contraire peut se trouver sur la même droite (3062b : tige du tenon creux, y −4…0, puis logement du dessous, y 4…24 ; 3957a, 4073, 6141, 85861 :
        // même profil) : le logement du dessous devenait un « pion » de 20 LDU qui gagnait dans findCompatible(), et la tige un faux « trou ». Le vote se fait par TRONÇON
        // et non par triangle : les nervures de friction d'un pion (32054) mêlent des normales obliques dans un même tronçon, qui doit rester entier.
        const runs=allRuns.filter(run=>{const mean=run[2]/run[3];return group.kind==='pin'?mean>=-.3:mean<=.3;});
        runs.forEach(([lo0,hi0],runIndex)=>{
          let lo=lo0,hi=hi0;let length=hi-lo;
          if(length<(group.kind==='pin'?family.minPin:family.minHole))return;
          // Trou court (3,5–5,5 LDU) : accepté seulement s'il perce un renflement coaxial de rayon ≥ 7,5 (moyeu central d'une brique ronde, ex. 17485,
          // où un tenon unique se loge au centre). Sans ce garde-fou, le tube creux au centre des plaques et le creux des tenons creux devenaient de faux logements.
          if(!family.wheel&&group.kind==='hole'&&length<5.5){
            let boss=false;
            for(const {point,normal} of vertices){
              const along=point.getComponent(axis);
              if(along<lo-8||along>hi+.3)continue;
              const du=point.getComponent(ra[0])-group.u,dv=point.getComponent(ra[1])-group.v,d=Math.hypot(du,dv);
              if(d<7.5||d>8.6)continue;
              if((normal.getComponent(ra[0])*du+normal.getComponent(ra[1])*dv)/d>.6){boss=true;break;}
            }
            if(!boss)return;
            // …et seulement sur une pièce ronde centrée sur ce trou (les plaques rectangulaires ont aussi un tube creux central : pas un logement).
            let reachR=0;const rim=[];
            for(const {point} of vertices){
              const du=point.getComponent(ra[0])-group.u,dv=point.getComponent(ra[1])-group.v;
              rim.push([Math.hypot(du,dv),Math.floor((Math.atan2(dv,du)+Math.PI)*16/(2*Math.PI))]);
              if(rim[rim.length-1][0]>reachR)reachR=rim[rim.length-1][0];
            }
            const rimBins=new Set(rim.filter(([d])=>d>=reachR-.8).map(([,b])=>b));
            if(rimBins.size<12)return;
          }
          // Lamage (rayon 6,6–8,8, paroi tournée vers l'axe) prolongeant le trou jusqu'à la face de la pièce : sans lui, le trou central
          // d'une poutre mince (6632) s'arrêtait 2 LDU sous la face et le pion s'y enfonçait trop. Le trou s'étend jusqu'au fond du lamage.
          if(!family.wheel&&group.kind==='hole'){
            let a=lo,b=hi;const inner=lo,outer=hi;
            vertices.forEach(({point,normal})=>{
              const along=point.getComponent(axis);
              if(along>=inner-.01&&along<=outer+.01)return;
              if(along<inner-3.2||along>outer+3.2)return;
              const du=point.getComponent(ra[0])-group.u,dv=point.getComponent(ra[1])-group.v,d=Math.hypot(du,dv);
              if(d<6.6||d>8.8||(normal.getComponent(ra[0])*du+normal.getComponent(ra[1])*dv)/d>-.6)return;
              if(along<a)a=along;if(along>b)b=along;
            });
            lo=a;hi=b;length=hi-lo;
          }
          // Une extrémité est « libre » si un rayon qui en part vers l'extérieur ne rencontre aucune surface.
          const freeEnd=sign=>!firstHit(vertices,triangles,axis,group.u,group.v,(sign<0?lo:hi)+sign*.1,sign);
          // Famille « roue » : un cylindre de rayon 4 est aussi un simple axe (bar) ou un tube. On ne le prend pour un pion de roue /
          // un trou de jante que s'il porte la signature d'une roue : paroi à rayon 4.15–5.3 (tête du pion, collerette, encoche).
          if(family.wheel&&group.kind==='hole'&&isOpenClip(vertices,axis,ra,group,lo,hi,TOL))return;   // pince : voir barClipFeatures()
          if(family.wheel&&!wheelSignature(vertices,axis,ra,group,lo,hi,group.kind==='pin'?1:-1))return;
          if(family.wheel&&group.kind==='hole'&&!isCarvedHole(vertices,triangles,axis,ra,group,lo,hi))return;
          const make=(sign,type,role,tag,depth)=>{
            const position=center.slice();position[axis]=sign<0?lo:hi;position[ra[0]]=group.u;position[ra[1]]=group.v;
            const direction=[0,0,0];direction[axis]=sign;
            out.push({name:tag+'-'+axisNames[axis]+'-'+(sign<0?'min':'max'),type,role,position,axis:direction,up:axis===1?[0,0,1]:[0,1,0],
              radius:R,diameter:R*2,depth,confidence:1.2,fit:family.wheel?wallFit(vertices,axis,ra,group,lo,hi):0,
              ...(tag==='pin'?{rod:true}:tag==='hole'&&freeEnd(-1)&&freeEnd(1)?{hole:true}:{})});   // trou Technic = trou traversant (pas un tube de dessous de brique)
          };
          if(group.kind==='pin'){
            // Le bout du pion est l'extrémité dégagée la plus proche d'un bord de la pièce.
            const edge=sign=>sign<0?lo-minimum[axis]:maximum[axis]-hi;
            const options=[-1,1].filter(freeEnd).sort((x,y)=>edge(x)-edge(y));
            if(!options.length)return;
            if(family.wheel)make(options[0],'wpin','output','wpin',seatDepth(vertices,axis,ra,group,options[0]<0?lo:hi,options[0],length));
            else make(options[0],'stud','output','pin',length);
          }else{
            // Trou de roue en plusieurs tronçons coaxiaux (évidement central, rainure) : seules les deux ouvertures EXTÉRIEURES existent.
            // L'extrémité qui donne sur l'évidement n'est pas une entrée : à qualité égale elle passait avant la vraie et plaçait le pion au milieu.
            const outer=sign=>!(family.wheel&&runs.length>1&&(sign<0?runIndex>0:runIndex<runs.length-1));
            [-1,1].filter(freeEnd).filter(outer).forEach(sign=>{
              if(family.wheel)make(sign,'whole','input','whole',length);else make(sign,'socket','input','hole',length);
            });
          }
        });
      });
    }
    }
    return suppressNearDuplicates(out);
  }

  // ---------- Pinces (clip) et barres / poignées ----------
  // Un axe de rayon 4 qui dépasse au bout d'une pièce est déjà vu par detect() (type « bar », bout de l'axe). Mais deux cas restaient invisibles :
  //  - PINCE : un « C » de rayon intérieur 4 (ex. clip13.dat, plaque 44861) : paroi tournée vers l'axe sur ~225° seulement (une partie du cercle
  //    est ouverte), hauteur ≥ 5 LDU. Un vrai trou rond (cercle complet) n'est pas une pince. Connecteur « clip » (entrant) au centre de la
  //    pince, orienté selon l'axe du C ; `up` = sens de l'ouverture.
  //  - POIGNÉE / BARRE EN PLEIN MILIEU : cylindre plein de rayon 4, long d'au moins 8 LDU, qui n'est pas au bout de la pièce (ex. 48336, 4-4cylo.dat
  //    entre deux phandle1.dat). Connecteur « bar » (sortant) au centre de la barre ; `up` = sens de la pièce depuis la barre.
  // Une pince saisit la barre n'importe où le long de son axe et la barre peut y entrer dans les deux sens : un connecteur par sens (axe +/−).
  // Profondeur d'emboîtement : 0 pour la pince, donc la barre se centre sur la pince ; `depth` d'une barre = demi-longueur
  // (sert seulement à retirer la barre des boîtes de collision, voir bodyBoxes()).
  const GRIP_TOLERANCE=.3,GRIP_RADIUS=4,GRIP_MIN_BAR=8,GRIP_MIN_CLIP=5,CLIP_BINS_MIN=8,CLIP_BINS_MAX=14;
  function barClipFeatures(data,existing){
    const {vertices,triangles,minimum,maximum}=data,center=minimum.map((v,i)=>(v+maximum[i])/2),out=[],bars=[];
    // Un connecteur déjà trouvé (trou de roue, pince ou axe vu par detect() au bout de la pièce…) sur la même droite : on ne le double pas.
    const known=(types,axis,u,v,lo,hi,reach)=>{
      const ra=[(axis+1)%3,(axis+2)%3];
      return (existing||[]).some(c=>types.includes(c.type)&&c.axis[axis]!==0&&c.axis.every((x,i)=>i===axis||x===0)&&
        Math.abs(c.position[ra[0]]-u)<.6&&Math.abs(c.position[ra[1]]-v)<.6&&c.position[axis]>=lo-reach&&c.position[axis]<=hi+reach);
    };
    // Pion / trou de roue déjà créé par cylinderFeatures() sur (à ≤ 1,5 LDU près) la même droite : les centres candidats voisins (±0,16) et les
    // tronçons d'un même pion ne coïncident pas au 0,6 LDU près exigé par known().
    const wheelPinNear=(axis,ra,group)=>(existing||[]).some(c=>(c.type==='wpin'||c.type==='whole')&&c.axis[axis]!==0&&
      Math.abs(c.position[ra[0]]-group.u)<1.5&&Math.abs(c.position[ra[1]]-group.v)<1.5);
    // Barre dégagée : une pince doit pouvoir l'approcher. Rayons de 10 LDU depuis la surface, dans les 4 sens perpendiculaires, au milieu de la barre :
    // au moins 3 libres. Écarte le tube / pion du dessous d'une brique (enfermé dans sa cavité) et une barre noyée dans la pièce.
    const exposed=(axis,ra,u,v,mid)=>{
      const p=[0,0,0];p[axis]=mid;p[ra[0]]=u;p[ra[1]]=v;let free=0;
      for(const rayAxis of ra)for(const dir of [-1,1]){
        const a1=(rayAxis+1)%3,a2=(rayAxis+2)%3,hit=firstHit(vertices,triangles,rayAxis,p[a1],p[a2],p[rayAxis]+dir*(GRIP_RADIUS+.15),dir);
        if(!hit||hit.t>=10)free++;
      }
      return free>=3;
    };
    for(let axis=0;axis<3;axis++){
      const ra=[(axis+1)%3,(axis+2)%3],levels=new Map();
      vertices.forEach(vertex=>{
        if(Math.abs(vertex.normal.getComponent(axis))>.35)return;
        const level=Math.round(vertex.point.getComponent(axis)*20)/20;
        let list=levels.get(level);if(!list){list=[];levels.set(level,list);}
        list.push(vertex);
      });
      const groups=new Map();
      levels.forEach((slice,level)=>{
        if(slice.length<8)return;
        findCircleCenters(slice,ra,GRIP_RADIUS,center).filter(c=>c.support>=2).forEach(candidate=>{
          let count=0,radial=0;const bins=new Set();
          slice.forEach(({point,normal})=>{
            const u=point.getComponent(ra[0])-candidate.center[0],v=point.getComponent(ra[1])-candidate.center[1],distance=Math.hypot(u,v);
            if(Math.abs(distance-GRIP_RADIUS)>GRIP_TOLERANCE||distance<1e-6)return;
            count++;bins.add(Math.floor((Math.atan2(v,u)+Math.PI)*16/(2*Math.PI)));
            radial+=(normal.getComponent(ra[0])*u+normal.getComponent(ra[1])*v)/distance;
          });
          const score=count?radial/count:0;
          if(count<8||bins.size<CLIP_BINS_MIN||Math.abs(score)<.6)return;
          const kind=score>0?'bar':'clip',key=kind+'|'+Math.round(candidate.center[0]*10)+','+Math.round(candidate.center[1]*10);
          let group=groups.get(key);
          if(!group){group={kind,u:candidate.center[0],v:candidate.center[1],lo:level,hi:level};groups.set(key,group);}
          group.lo=Math.min(group.lo,level);group.hi=Math.max(group.hi,level);
        });
      });
      groups.forEach(group=>{
        // Tronçons continus de paroi sur ce cercle (comme cylinderFeatures()).
        const spans=[];
        for(const [ia,ib,ic] of triangles){
          let lo=Infinity,hi=-Infinity,on=true;
          for(const i of [ia,ib,ic]){
            const point=vertices[i].point,along=point.getComponent(axis);
            if(Math.abs(Math.hypot(point.getComponent(ra[0])-group.u,point.getComponent(ra[1])-group.v)-GRIP_RADIUS)>GRIP_TOLERANCE){on=false;break;}
            lo=Math.min(lo,along);hi=Math.max(hi,along);
          }
          if(on&&hi-lo>.1)spans.push([lo,hi]);
        }
        spans.sort((x,y)=>x[0]-y[0]);
        const runs=[];
        spans.forEach(([lo,hi])=>{const last=runs[runs.length-1];if(last&&lo<=last[1]+.2)last[1]=Math.max(last[1],hi);else runs.push([lo,hi]);});
        runs.forEach(([lo,hi])=>{
          const length=hi-lo;
          // Couverture angulaire de la paroi de ce tronçon (secteurs de 22,5°) : décide pince (C ouvert) / trou rond (cercle complet).
          const covered=new Set();
          vertices.forEach(({point,normal})=>{
            if(Math.abs(normal.getComponent(axis))>.35)return;
            const along=point.getComponent(axis);if(along<lo-.01||along>hi+.01)return;
            const u=point.getComponent(ra[0])-group.u,v=point.getComponent(ra[1])-group.v,distance=Math.hypot(u,v);
            if(Math.abs(distance-GRIP_RADIUS)>GRIP_TOLERANCE||distance<1e-6)return;
            const facing=(normal.getComponent(ra[0])*u+normal.getComponent(ra[1])*v)/distance;
            if(group.kind==='bar'?facing<.3:facing>-.3)return;
            covered.add(Math.floor((Math.atan2(v,u)+Math.PI)*16/(2*Math.PI)));
          });
          const position=along=>{const p=center.slice();p[axis]=along;p[ra[0]]=group.u;p[ra[1]]=group.v;return p;};
          const direction=sign=>{const d=[0,0,0];d[axis]=sign;return d;};
          const fallbackUp=axis===1?[0,0,1]:[0,1,0];
          if(group.kind==='clip'){
            if(length<GRIP_MIN_CLIP||covered.size<CLIP_BINS_MIN||covered.size>CLIP_BINS_MAX)return;   // cercle complet (≥ 15 secteurs) : trou rond, pas une pince
            if(known(['clip','whole'],axis,group.u,group.v,lo,hi,10))return;                          // trou de roue / pince déjà reconnus sur cette droite
            // Sens de l'ouverture : somme des directions des secteurs sans paroi.
            const open=[0,0];
            for(let b=0;b<16;b++)if(!covered.has(b)){const angle=-Math.PI+(b+.5)*2*Math.PI/16;open[0]+=Math.cos(angle);open[1]+=Math.sin(angle);}
            const up=[0,0,0];up[ra[0]]=open[0];up[ra[1]]=open[1];
            const mid=(lo+hi)/2;
            [-1,1].forEach(sign=>out.push({
              name:'clip-'+axisNames[axis]+'-'+(sign<0?'min':'max')+'-'+out.length,type:'clip',role:'input',
              position:position(mid),axis:direction(sign),up:Math.hypot(open[0],open[1])>.1?up:fallbackUp,
              radius:GRIP_RADIUS,diameter:GRIP_RADIUS*2,depth:0,confidence:1.2
            }));
          }else{
            if(length<GRIP_MIN_BAR||covered.size<12)return;
            // Un pion de roue (tête, collerette) est déjà géré par cylinderFeatures() : pas une barre.
            if(wheelSignature(vertices,axis,ra,group,lo,hi,1)&&wheelPinNear(axis,ra,group))return;   // tête / collerette ET pion de roue réellement reconnu sur cette droite (une barre à collerettes d'extrémité, ex. 98834, n'est pas une roue)
            if(known(['bar','wpin'],axis,group.u,group.v,lo,hi,.6))return;                            // axe déjà vu au bout par detect()
            if(!exposed(axis,ra,group.u,group.v,(lo+hi)/2))return;                                     // tube / pion enfermé dans une cavité
            const mid=(lo+hi)/2,toBody=[0,0,0];
            toBody[ra[0]]=center[ra[0]]-group.u;toBody[ra[1]]=center[ra[1]]-group.v;
            const up=Math.hypot(toBody[ra[0]],toBody[ra[1]])>1?toBody:fallbackUp;   // la pièce part de la barre vers son centre ; barre centrée : repère par défaut
            bars.push({axis,u:group.u,v:group.v,lo,hi});
            [-1,1].forEach(sign=>out.push({
              name:'bar-'+axisNames[axis]+'-'+(sign<0?'min':'max')+'-mid-'+out.length,type:'bar',role:'output',
              position:position(mid),axis:direction(sign),up,
              radius:GRIP_RADIUS,diameter:GRIP_RADIUS*2,depth:length/2,mid:true,confidence:1.2
            }));
          }
        });
      });
    }
    // Une barre déjà vue par detect() au bout d'un axe (même droite, bout dans le tronçon) est gardée telle quelle : le connecteur central s'y ajoute seulement
    // si la barre n'a pas déjà un connecteur central ; les doublons (positions < 0,1 LDU) sont éliminés par deduplicate().
    const connectors=deduplicate(out);
    // Faux « tenons » de rayon 6 aux extrémités d'une poignée (anneaux des coudes phandle*.dat) : sur la droite d'une barre, pas de vrai tenon.
    const covers=c=>{
      if(c.type!=='stud'||!bars.length)return false;
      const axis=c.axis.findIndex(v=>v);
      if(axis<0||c.axis.some((v,i)=>i!==axis&&v))return false;
      const ra=[(axis+1)%3,(axis+2)%3];
      return bars.some(b=>b.axis===axis&&Math.abs(c.position[ra[0]]-b.u)<.6&&Math.abs(c.position[ra[1]]-b.v)<.6&&
        c.position[axis]>=b.lo-8&&c.position[axis]<=b.hi+8);
    };
    return {connectors,covers};
  }

  // Nombre de sommets de paroi qui tombent pile sur le cercle de rayon 4 : départage les centres candidats voisins
  // (la tolérance élargie en laisse passer plusieurs, décalés de 0.3 à 1.2 LDU autour du vrai axe).
  function wallFit(vertices,axis,ra,group,lo,hi){
    let n=0;
    for(const {point,normal} of vertices){
      if(Math.abs(normal.getComponent(axis))>.35)continue;
      const along=point.getComponent(axis);
      if(along<lo-.2||along>hi+.2)continue;
      if(Math.abs(Math.hypot(point.getComponent(ra[0])-group.u,point.getComponent(ra[1])-group.v)-WHEEL_RADIUS)<=.12)n++;
    }
    return n;
  }

  // Deux pions (ou deux trous) de roue de même sens ne peuvent pas être à moins d'un diamètre l'un de l'autre :
  // on ne garde que le meilleur ajustement dans ce voisinage.
  function suppressNearDuplicates(list){
    const wheel=list.filter(c=>c.type==='wpin'||c.type==='whole').sort((a,b)=>b.fit-a.fit),kept=[];
    wheel.forEach(c=>{
      const axis=c.axis.findIndex(v=>v),same=kept.some(k=>k.type===c.type&&k.axis[axis]===c.axis[axis]&&
        [0,1,2].filter(i=>i!==axis).every(i=>Math.abs(k.position[i]-c.position[i])<WHEEL_RADIUS*2));
      if(!same)kept.push(c);
    });
    return list.filter(c=>(c.type!=='wpin'&&c.type!=='whole')||kept.includes(c));
  }

  // Nombre de surfaces traversées par un rayon parallèle à un axe (les croisements confondus, au niveau d'une arête partagée, ne comptent qu'une fois).
  function countHits(vertices,triangles,axis,origin,dir){
    const a1=(axis+1)%3,a2=(axis+2)%3,u1=origin[a1],u2=origin[a2],start=origin[axis],found=new Set();
    for(const [ia,ib,ic] of triangles){
      const A=vertices[ia],B=vertices[ib],C=vertices[ic];
      const ax=A.point.getComponent(a1),ay=A.point.getComponent(a2),bx=B.point.getComponent(a1),by=B.point.getComponent(a2),cx=C.point.getComponent(a1),cy=C.point.getComponent(a2);
      const den=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
      if(Math.abs(den)<1e-9)continue;
      const l1=((by-cy)*(u1-cx)+(cx-bx)*(u2-cy))/den,l2=((cy-ay)*(u1-cx)+(ax-cx)*(u2-cy))/den,l3=1-l1-l2;
      if(l1<-1e-6||l2<-1e-6||l3<-1e-6)continue;
      const t=((l1*A.point.getComponent(axis)+l2*B.point.getComponent(axis)+l3*C.point.getComponent(axis))-start)*dir;
      if(t>1e-6)found.add(Math.round(t*20));
    }
    return found.size;
  }

  // Un vrai trou de jante est creusé dans de la matière : depuis son axe, un rayon radial traverse la paroi puis la matière
  // jusqu'à l'extérieur (au moins 2 surfaces). Un pion plein ou un axe dont les normales sont inversées n'a qu'une surface.
  // Pince ou trou de jante ? Un trou de jante à encoches a sa paroi interrompue en plusieurs endroits (4 encoches) ; une pince est un « C » :
  // UNE seule ouverture (au moins 2 secteurs de 22,5° consécutifs sans paroi), le reste de la paroi (8 secteurs ou plus) tourné vers l'axe.
  // Sans ce test, la pince de clip7.dat (paroi de rayon 4 + rainures à 5,5) était prise pour un trou de jante : « trou de roue » incompatible
  // avec une barre, et barClipFeatures() renonçait à la droite parce qu'un « trou de roue » y était déjà reconnu.
  function isOpenClip(vertices,axis,ra,group,lo,hi,tol){
    // Le centre candidat d'un trou de roue peut être décalé de 0,3–0,4 LDU du vrai axe de la pince (tolérance élargie, voir cylinderFeatures) :
    // on teste donc aussi quelques centres voisins avec une tolérance radiale serrée.
    const T=Math.min(tol,.25);
    for(const du of [0,-.2,.2,-.4,.4])for(const dv of [0,-.2,.2,-.4,.4]){
      const covered=new Set();
      for(const {point,normal} of vertices){
        if(Math.abs(normal.getComponent(axis))>.35)continue;
        const along=point.getComponent(axis);
        if(along<lo-.01||along>hi+.01)continue;
        const u=point.getComponent(ra[0])-group.u-du,v=point.getComponent(ra[1])-group.v-dv,d=Math.hypot(u,v);
        if(d<1e-6||Math.abs(d-GRIP_RADIUS)>T)continue;
        if((normal.getComponent(ra[0])*u+normal.getComponent(ra[1])*v)/d>-.3)continue;
        covered.add(Math.floor((Math.atan2(v,u)+Math.PI)*16/(2*Math.PI)));
      }
      if(covered.size<CLIP_BINS_MIN||covered.size>CLIP_BINS_MAX)continue;
      const gaps=[];let current=0;                 // ouvertures circulaires de la paroi
      for(let i=0;i<16;i++){if(!covered.has(i))current++;else if(current){gaps.push(current);current=0;}}
      if(current){if(gaps.length&&!covered.has(0))gaps[0]+=current;else gaps.push(current);}
      if(gaps.length===1&&gaps[0]>=2)return true;
    }
    return false;
  }
  function isCarvedHole(vertices,triangles,axis,ra,group,lo,hi){
    const level=lo+(hi-lo)*.37;let solid=0;
    for(const rayAxis of ra)for(const dir of [-1,1]){
      const origin=[0,0,0];origin[axis]=level;origin[ra[0]]=group.u+.013;origin[ra[1]]=group.v+.011;
      if(countHits(vertices,triangles,rayAxis,origin,dir)>=2)solid++;
    }
    return solid>=2;
  }

  // Signature d'un pion de roue ou d'un trou de jante : des parois (normales ⟂ axe) à rayon 4.15–5.3 autour du même axe,
  // dans la longueur du cylindre — tête du pion (4.2–4.3), collerette (5), encoches du trou. Un axe lisse n'en a pas.
  // facing : +1 pour un pion (parois vers l'extérieur), −1 pour un trou (parois vers l'axe).
  function wheelSignature(vertices,axis,ra,group,lo,hi,facing){
    let count=0;
    for(const {point,normal} of vertices){
      if(Math.abs(normal.getComponent(axis))>.35)continue;
      const along=point.getComponent(axis);
      if(along<lo-.2||along>hi+.2)continue;
      const u=point.getComponent(ra[0])-group.u,v=point.getComponent(ra[1])-group.v,d=Math.hypot(u,v);
      // Pion : tête 4,2–4,3, collerette ~5. Trou : encoches et évidement de la jante vont bien plus loin (11208 : évidement central à 5,75,
      // encoches à 6,5) ; la fenêtre étroite (5,3) faisait rejeter ce trou, ensuite vu comme une simple pince incompatible avec le pion 6157.
      if(d<=WHEEL_RADIUS+.15||d>(facing<0?6.9:5.3))continue;
      // Parois de la tête / collerette tournées vers l'extérieur (pion) ou parois d'encoche tournées vers l'axe (trou).
      if((normal.getComponent(ra[0])*u+normal.getComponent(ra[1])*v)/d*facing<.2)continue;
      if(++count>=4)return true;
    }
    return false;
  }

  // Profondeur d'emboîtement d'un pion de roue : du bout jusqu'à la première face large (épaulement, paroi de garde-boue) qui lui fait
  // face, et non jusqu'à la base du fût. Sans cela la roue entrait dans le garde-boue de quelques LDU.
  function seatDepth(vertices,axis,ra,group,tip,sign,fallback){
    let seat=null;
    for(const {point,normal} of vertices){
      if(normal.getComponent(axis)*sign<.5)continue;                  // face tournée vers le bout du pion
      const d=Math.hypot(point.getComponent(ra[0])-group.u,point.getComponent(ra[1])-group.v);
      if(d<WHEEL_RADIUS+.6||d>14)continue;                             // collerette ou paroi autour du pion, pas le pion lui-même
      const back=(tip-point.getComponent(axis))*sign;                  // distance sous le bout
      if(back<2||back>fallback+.2)continue;
      if(seat===null||back<seat)seat=back;
    }
    return seat===null?fallback:seat;
  }

  // Sur une même ligne (même axe, même sens, même type / rôle / rayon, même position transversale) un seul connecteur a un sens
  // physique : le plus extérieur (bout du pion, ouverture du trou). Les autres viennent de nervures et d'anneaux intermédiaires.
  // Les nervures de friction d'un pion (confricrib) font trouver plusieurs cercles de rayon 6 décalés de ±0,3 LDU : le même pion apparaissait
  // 5 fois, et seuls ceux décalés du trou de plus de 0,12 LDU n'étaient pas reconnus comme « engagés » (pose refusée, budget d'essais gaspillé).
  // Les connecteurs de même type / sens / axe dont les positions diffèrent de moins de 0,6 LDU sont fondus en un seul, à leur position moyenne.
  function mergeRodEchoes(list){
    const out=[],groups=[];
    list.forEach(c=>{
      if(!c.rod&&!c.hole){out.push(c);return;}
      const group=groups.find(g=>g.c.type===c.type&&g.c.role===c.role&&g.c.rod===c.rod&&g.c.hole===c.hole&&Math.abs(g.c.radius-c.radius)<.2&&
        g.c.axis.every((v,i)=>v===c.axis[i])&&g.c.position.every((v,i)=>Math.abs(v-c.position[i])<.6));
      if(group){group.n++;group.sum=group.sum.map((v,i)=>v+c.position[i]);if((c.depth||0)>(group.c.depth||0))group.c.depth=c.depth;return;}
      const g={c,n:1,sum:c.position.slice()};groups.push(g);out.push(c);
    });
    groups.forEach(g=>{if(g.n>1)g.c.position=g.sum.map(v=>v/g.n);});
    return out;
  }

  function collapseLines(list){
    const best=new Map();
    list.forEach(c=>{
      const a=c.axis,along=c.position[0]*a[0]+c.position[1]*a[1]+c.position[2]*a[2];
      // Un creux ordinaire (ni trou de pion, ni axe) n'est pas « une droite » : deux creux alignés mais à des plans différents
      // (dessous étagé) sont deux emboîtements distincts ; le plus extérieur ne doit pas écraser l'autre.
      const plain=c.type==='socket'&&!c.hole&&!c.rod;
      const k=[c.type,c.role,a.map(v=>Math.round(v)).join(','),Math.round(c.radius*10),
        ...[0,1,2].filter(i=>!a[i]).map(i=>Math.round(c.position[i]*2)),plain?'p'+Math.round(along*2):''].join('|');
      const cur=best.get(k);
      if(!cur||along>cur.along+1e-6||(Math.abs(along-cur.along)<=1e-6&&(c.depth||0)>(cur.c.depth||0)))best.set(k,{c,along});
    });
    const keep=new Set([...best.values()].map(e=>e.c));
    return list.filter(c=>keep.has(c));
  }

  function findCircleCenters(slice,radialAxes,radius,defaultCenter){
    const points=new Map();
    slice.forEach(({point})=>{
      const u=point.getComponent(radialAxes[0]),v=point.getComponent(radialAxes[1]);
      points.set(Math.round(u*20)+','+Math.round(v*20),[u,v]);
    });
    const unique=[...points.values()],centers=new Map();
    for(let i=0;i<unique.length;i++){
      for(let j=i+1;j<unique.length;j++){
        const first=unique[i],second=unique[j];
        if(Math.abs(Math.hypot(first[0]-second[0],first[1]-second[1])-radius*2)>.4)continue;
        const u=(first[0]+second[0])/2,v=(first[1]+second[1])/2,key=Math.round(u*4)+','+Math.round(v*4);
        const candidate=centers.get(key)||{center:[0,0],support:0};
        candidate.center[0]+=u;candidate.center[1]+=v;candidate.support++;
        centers.set(key,candidate);
      }
    }
    const detected=[...centers.values()].filter(candidate=>candidate.support>=3).map(candidate=>({
      center:candidate.center.map(value=>value/candidate.support),support:candidate.support
    }));
    detected.push({center:[defaultCenter[radialAxes[0]],defaultCenter[radialAxes[1]]],support:0});
    return detected.sort((a,b)=>b.support-a.support).slice(0,128);
  }

  function helpConnectors(source){
    const match=source.match(/!HELP\s+The\s+cent(?:re|er)\s+of\s+the\s+grip\s+is\s+at\s+x,\s*y\s+(-?(?:\d+(?:\.\d+)?|\.\d+)),\s*z\s+(-?(?:\d+(?:\.\d+)?|\.\d+))/i);
    if(!match)return [];
    // LDraw's grip hint gives the bar centre; its variable x is the bar axis.
    return [{
      name:'bar-grip',type:'clip',role:'input',
      position:[0,Number(match[1]),Number(match[2])],axis:[1,0,0],up:[0,1,0],
      radius:4,diameter:8,depth:0,confidence:1
    }];
  }

  function measureDepth(vertices,position,direction,radialAxes,radius,role){
    const origin=new THREE.Vector3(...position),axis=new THREE.Vector3(...direction);
    let depth=0;
    vertices.forEach(({point,normal})=>{
      const offset=point.clone().sub(origin),along=offset.dot(axis);
      if(along>=-PLANE_TOLERANCE)return;
      const radial=offset.addScaledVector(axis,-along),distance=radial.length();
      if(Math.abs(distance-radius)>RADIAL_TOLERANCE||distance<1e-6)return;
      const normalDot=normal.getComponent(radialAxes[0])*radial.getComponent(radialAxes[0])/distance+
        normal.getComponent(radialAxes[1])*radial.getComponent(radialAxes[1])/distance;
      if(role==='output'?normalDot>.35:normalDot<-.35)depth=Math.max(depth,-along);
    });
    return depth;
  }

  function deduplicate(connectors){
    return connectors.filter((connector,index)=>connectors.findIndex(other=>
      other.type===connector.type&&other.role===connector.role&&other.axis.every((value,axis)=>value===connector.axis[axis])&&
      other.position.every((value,axis)=>Math.abs(value-connector.position[axis])<.1)&&Math.abs(other.radius-connector.radius)<.1
    )===index);
  }

  function radiusTolerance(first,second){
    // Les interfaces pneu/jante sont des ajustements de talon, pas des cylindres rigides
    // de même rayon : le rayon de la lèvre de jante peut différer légèrement du rayon
    // mesuré sur l'alésage du pneu. Les autres familles gardent la tolérance précise.
    return (first.type==='tyre'&&second.type==='rim')||(first.type==='rim'&&second.type==='tyre')?1.5:.25;
  }
  // Pivots génériques (charnière lue dans le .dat : picots d'un battant ↔ demi-pions du support, voir ldraw-scan.js) : pas de rayon identique exigé,
  // mais une LARGEUR identique (écart entre picots = écart entre bouts de pions) et un picot qui tient dans le pion (ni plus gros, ni trop petit).
  function pivotFit(first,second){
    const finger=first.type==='finger'?first:second,fork=first.type==='finger'?second:first;
    const reasons=[];
    if(!(first.pivot&&second.pivot)){reasons.push('charnière à primitives (clh) ≠ charnière à picots / demi-pions');return reasons;}
    if(Math.abs((finger.span||0)-(fork.span||0))>1)reasons.push('largeurs différentes ('+(finger.span||0).toFixed(1)+' / '+(fork.span||0).toFixed(1)+' LDU entre picots / pions)');
    const nub=finger.nubRadius||finger.radius,pin=fork.pinRadius||fork.radius;
    if(nub>pin+.25)reasons.push('picot trop gros pour le pion ('+nub.toFixed(2)+' > '+pin.toFixed(2)+')');
    else if(nub<pin*.6)reasons.push('picot trop petit pour le pion ('+nub.toFixed(2)+' / '+pin.toFixed(2)+')');
    return reasons;
  }
  // Picot ↔ petit trou : le picot doit tenir dans le trou (rayon ≤ rayon du trou, pas plus petit que 60 %), et si la liaison est une PAIRE, les écarts doivent
  // concorder au jeu près (2 × (rayon du trou − rayon du picot), plus 1 LDU de souplesse du picot) : 65 LDU entre picots dans 64 LDU entre trous de Ø5 passe avec des picots de Ø4.
  function smallFit(first,second){
    const nub=first.type==='nub'?first:second,hole=first.type==='nub'?second:first,reasons=[];
    if(nub.radius>hole.radius+.25)reasons.push('picot trop gros pour le trou ('+nub.radius.toFixed(2)+' > '+hole.radius.toFixed(2)+')');
    else if(nub.radius<hole.radius*.6)reasons.push('picot trop petit pour le trou ('+nub.radius.toFixed(2)+' / '+hole.radius.toFixed(2)+')');
    if(!!nub.pair!==!!hole.pair)reasons.push(nub.pair?'paire de picots / trou isolé':'picot isolé / paire de trous');
    else if(nub.pair){
      const play=2*Math.max(0,hole.radius-nub.radius)+1.05;   // + 0,5 LDU par côté : un picot (bump) est une nervure qui s'écrase légèrement
      if(Math.abs((nub.span||0)-(hole.span||0))>play)reasons.push('écarts différents ('+(nub.span||0).toFixed(1)+' entre picots / '+(hole.span||0).toFixed(1)+' entre trous, jeu '+play.toFixed(2)+')');
    }
    return reasons;
  }
  const isSmallFit=(a,b)=>(a.small||b.small)&&((a.type==='nub'&&b.type==='dimple')||(a.type==='dimple'&&b.type==='nub'));
  const isPivotPair=(a,b)=>(a.pivot||b.pivot)&&((a.type==='finger'&&b.type==='fork')||(a.type==='fork'&&b.type==='finger'));
  function canConnect(first,second){
    const oppositeRoles=(first.role==='output'&&second.role==='input')||(first.role==='input'&&second.role==='output');
    if(!!first.swivel!==!!second.swivel)return false;   // 2429 ↔ 2430 uniquement
    // Un trou de tenon reçoit le BOUT d'une barre, jamais sa prise centrale.
    if((first.hollow&&second.holdable&&second.mid)||(second.hollow&&first.holdable&&first.mid))return false;
    if(isSmallFit(first,second))return oppositeRoles&&smallFit(first,second).length===0;
    if(isPivotPair(first,second))return oppositeRoles&&pivotFit(first,second).length===0;
    return oppositeRoles&&typesCompatible(first,second)&&Math.abs(first.radius-second.radius)<=radiusTolerance(first,second);
  }

  // Pourquoi deux connecteurs ne s'emboîtent pas (liste vide = compatibles). Mêmes critères que canConnect().
  function explain(first,second){
    const reasons=[];
    if(first.role===second.role)reasons.push('deux connecteurs « '+first.role+' »');
    if(!!first.swivel!==!!second.swivel)reasons.push('charnière pivotante 2429 / 2430 ≠ autre liaison');
    if(!typesCompatible(first,second))reasons.push('types incompatibles ('+first.type+' / '+second.type+')');
    if(isSmallFit(first,second))return reasons.concat(smallFit(first,second));
    if(isPivotPair(first,second))return reasons.concat(pivotFit(first,second));
    if(Math.abs(first.radius-second.radius)>radiusTolerance(first,second))reasons.push('rayons différents ('+first.radius.toFixed(3)+' / '+second.radius.toFixed(3)+')');
    return reasons;
  }

  // Un connecteur rond peut aussi s'emboîter dans l'interstice au centre
  // d'un carré de quatre tenons LEGO (pas de 20 LDU). Ces points virtuels
  // sont calculés depuis la géométrie des tenons : aucune pièce à référencer.
  const GAP_PITCH=PITCH,GAP_TOLERANCE=.35;
  function interstitialStuds(connectors){
    const studs=connectors.filter(c=>c.type==='stud'&&c.role==='output'&&c.axis&&c.position);
    const virtual=[],seen=new Set();
    for(let i=0;i<studs.length;i++){
      const a=studs[i];
      for(let j=0;j<studs.length;j++){
        if(j===i)continue;
        const b=studs[j];
        if(!a.axis.every((v,k)=>Math.abs(v-b.axis[k])<.01))continue;
        const axis=a.axis.findIndex(v=>Math.abs(v)>.99);
        if(axis<0||Math.abs(a.position[axis]-b.position[axis])>GAP_TOLERANCE)continue;
        const radial=[0,1,2].filter(k=>k!==axis);
        if(Math.abs(b.position[radial[0]]-a.position[radial[0]]-GAP_PITCH)>GAP_TOLERANCE||
           Math.abs(b.position[radial[1]]-a.position[radial[1]])>GAP_TOLERANCE)continue;
        const c=studs.find(d=>d!==a&&d!==b&&d.axis.every((v,k)=>Math.abs(v-a.axis[k])<.01)&&
          Math.abs(d.position[axis]-a.position[axis])<=GAP_TOLERANCE&&
          Math.abs(d.position[radial[0]]-a.position[radial[0]])<=GAP_TOLERANCE&&
          Math.abs(d.position[radial[1]]-a.position[radial[1]]-GAP_PITCH)<=GAP_TOLERANCE);
        if(!c)continue;
        const d=studs.find(e=>e!==a&&e!==b&&e!==c&&e.axis.every((v,k)=>Math.abs(v-a.axis[k])<.01)&&
          Math.abs(e.position[axis]-a.position[axis])<=GAP_TOLERANCE&&
          Math.abs(e.position[radial[0]]-a.position[radial[0]]-GAP_PITCH)<=GAP_TOLERANCE&&
          Math.abs(e.position[radial[1]]-a.position[radial[1]]-GAP_PITCH)<=GAP_TOLERANCE);
        if(!d)continue;
        const position=a.position.slice();
        position[radial[0]]+=GAP_PITCH/2;position[radial[1]]+=GAP_PITCH/2;
        const key=[axis,...position.map(v=>Math.round(v*10))].join(':');
        if(seen.has(key))continue;seen.add(key);
        virtual.push({name:'stud-interstice-'+key,type:'stud',role:'output',position,axis:a.axis.slice(),
          up:a.up?a.up.slice():(axis===1?[0,0,1]:[0,1,0]),radius:6,diameter:12,
          depth:Math.min(a.depth||0,b.depth||0,c.depth||0,d.depth||0),confidence:0,interstice:true});
      }
    }
    // Interstices à partir de paires de tenons adjacents (pas seulement des carrés complets de 4).
    // Couvre les pièces dont la surface n'expose que 2 tenons (ex. équerres, brackets) : le
    // point médian entre deux tenons écartés d'un pas constitue un logement valide pour un
    // creux rond (plaque 1x1 round, etc.) qui vient se poser entre eux.
    for(let i=0;i<studs.length;i++){
      const a=studs[i];
      for(let j=i+1;j<studs.length;j++){
        const b=studs[j];
        if(!a.axis.every((v,k)=>Math.abs(v-b.axis[k])<.01))continue;
        const axis=a.axis.findIndex(v=>Math.abs(v)>.99);
        if(axis<0||Math.abs(a.position[axis]-b.position[axis])>GAP_TOLERANCE)continue;
        const radial=[0,1,2].filter(k=>k!==axis);
        const d0=Math.abs(b.position[radial[0]]-a.position[radial[0]]);
        const d1=Math.abs(b.position[radial[1]]-a.position[radial[1]]);
        if(!(Math.abs(d0-GAP_PITCH)<=GAP_TOLERANCE&&d1<=GAP_TOLERANCE)&&
           !(Math.abs(d1-GAP_PITCH)<=GAP_TOLERANCE&&d0<=GAP_TOLERANCE))continue;
        const position=[(a.position[0]+b.position[0])/2,(a.position[1]+b.position[1])/2,(a.position[2]+b.position[2])/2];
        const key=[axis,...position.map(v=>Math.round(v*10))].join(':');
        if(seen.has(key))continue;seen.add(key);
        virtual.push({name:'stud-interstice-pair-'+key,type:'stud',role:'output',position,axis:a.axis.slice(),
          up:a.up?a.up.slice():(axis===1?[0,0,1]:[0,1,0]),radius:6,diameter:12,
          depth:Math.min(a.depth||0,b.depth||0),confidence:0,interstice:true});
      }
    }
    return virtual;
  }
  function findCompatible(parentConnectors,childConnectors){
    const matches=[];
    parentConnectors.concat(interstitialStuds(parentConnectors)).forEach(parent=>{
      childConnectors.forEach(child=>{
        if(canConnect(parent,child))matches.push({parent,child,score:Math.abs(parent.radius-child.radius)-parent.confidence-child.confidence});
      });
    });
    matches.sort((a,b)=>a.score-b.score);
    return matches[0]||null;
  }

  function connectorFrame(connector){
    const position=new THREE.Vector3(...connector.position);
    const axis=new THREE.Vector3(...connector.axis);
    if(axis.lengthSq()<1e-8)throw new Error('Axe de connecteur invalide : '+connector.name+'.');
    axis.normalize();
    const up=new THREE.Vector3(...connector.up);
    up.addScaledVector(axis,-up.dot(axis));
    if(up.lengthSq()<1e-8)throw new Error('Orientation du connecteur invalide : '+connector.name+'.');
    up.normalize();
    const right=up.clone().cross(axis).normalize();
    up.crossVectors(axis,right).normalize();
    const rotation=new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(right,up,axis)
    );
    return new THREE.Matrix4().compose(position,rotation,new THREE.Vector3(1,1,1));
  }

  function connect(parent,parentConnector,child,childConnector,quarterTurns=0,flipLongitudinal=false,hingeAngle=0){
    if(!canConnect(parentConnector,childConnector)){
      throw new Error('Connecteurs incompatibles : '+parentConnector.type+' ('+parentConnector.role+') / '+
        childConnector.type+' ('+childConnector.role+').');
    }
    if(!child.parent)throw new Error('La pièce à connecter doit déjà appartenir à un groupe.');
    parent.updateWorldMatrix(true,false);
    child.parent.updateWorldMatrix(true,false);
    const parentFrame=parent.matrixWorld.clone().multiply(connectorFrame(parentConnector));
    // Trou de tenon creux ↔ pion qui affleure le dessous : la pièce repose sur le corps, l'enfoncement est la hauteur du tenon (`seat`), pas la longueur du pion.
    const seatCap=(hole,pin)=>hole.hollow&&pin.flush&&Number.isFinite(hole.seat)?hole.seat:Infinity;
    const insertionDepth=Math.min(parentConnector.depth||0,childConnector.depth||0,seatCap(parentConnector,childConnector),seatCap(childConnector,parentConnector));
    const insertion=new THREE.Matrix4().makeTranslation(0,0,-insertionDepth);
    const roll=new THREE.Matrix4().makeRotationZ(((quarterTurns|0)%4)*Math.PI/2);
    // Demi-tour longitudinal autour de X, perpendiculaire à l'axe Z de la barre.
    // Le point d'accrochage reste fixe, mais l'extrémité avant/arrière de la pièce s'inverse.
    const flip=flipLongitudinal?new THREE.Matrix4().makeRotationX(Math.PI):new THREE.Matrix4();
    // Charnière : `hingeAngle` (degrés) fait tourner l'enfant autour de l'axe (`up` du connecteur), borné par `hingeRange` du parent.
    const range=parentConnector.hingeRange;
    const angle=range?Math.min(range[1],Math.max(range[0],hingeAngle)):hingeAngle;
    const swing=new THREE.Matrix4().makeRotationY(parentConnector.hinge?angle*Math.PI/180:0);
    const targetFrame=parentFrame.multiply(insertion).multiply(swing).multiply(new THREE.Matrix4().makeRotationY(Math.PI)).multiply(roll).multiply(flip);
    const childWorld=targetFrame.multiply(connectorFrame(childConnector).invert());
    const childLocal=child.parent.matrixWorld.clone().invert().multiply(childWorld);
    childLocal.decompose(child.position,child.quaternion,child.scale);
    child.updateMatrix();
    child.updateMatrixWorld(true);
    return child;
  }

  window.BrickConnectors=Object.freeze({detect,analyze,analyzeData,rebuildBoxes,canConnect,explain,findCompatible,connect,interstitialStuds});
})();
