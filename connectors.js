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
  const WHEEL_RADIUS=4,WHEEL_TOLERANCE=.35;   // fût 4 LDU, tête 4.2–4.3 : la tolérance habituelle (0.2) coupait la tête du pion
  const axisNames=['x','y','z'];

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
            if(count<8||angleBins.size<8||Math.abs(radialNormal)<.35)return;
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
              depth:measureDepth(vertices,position,direction,radialAxes,radius,role),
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
      if(!sockets)return true;
      return sockets.some(socket=>socket.position.every((value,axis)=>Math.abs(value-connector.position[axis])<1));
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
          if(count<8||bins.size<8||score<.35)return;          // paroi tournée vers l'extérieur uniquement (un creux n'est pas un tenon)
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
    const {vertices,triangles,minimum,maximum}=data,result=[],PITCH=20,SAMPLE=2,RIM=15;
    const mod=v=>((v%PITCH)+PITCH)%PITCH;
    for(let axis=0;axis<3;axis++){
      const a1=(axis+1)%3,a2=(axis+2)%3;
      for(const sign of [-1,1]){
        const endpoint=sign<0?minimum[axis]:maximum[axis];
        const rim=vertices.filter(v=>Math.abs(v.point.getComponent(axis)-endpoint)<=PLANE_TOLERANCE)
          .map(v=>[v.point.getComponent(a1),v.point.getComponent(a2)]);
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
          rim.forEach(([u,v])=>{u0=Math.min(u0,u);u1=Math.max(u1,u);v0=Math.min(v0,v);v1=Math.max(v1,v);});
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
          return best?best.coord:null;
        };
        const POCKET_REACH=100;
        const pocketEnclosed=(u,v,open,ceiling)=>{
          const point=[0,0,0];point[axis]=(open+ceiling)/2;point[a1]=u;point[a2]=v;
          for(const lateral of [a1,a2])for(const direction of [-1,1]){
            const hit=firstHit(vertices,triangles,lateral,point[(lateral+1)%3],point[(lateral+2)%3],point[lateral],direction);
            if(!hit||!hit.front||hit.t>POCKET_REACH)return false;
          }
          return true;
        };
        const rimCache=new Map();
        const rimAt=plane=>{
          const key=Math.round(plane*10);let list=rimCache.get(key);
          if(!list){list=vertices.filter(v=>Math.abs(v.point.getComponent(axis)-plane)<=PLANE_TOLERANCE).map(v=>[v.point.getComponent(a1),v.point.getComponent(a2)]);rimCache.set(key,list);}
          return list;
        };
        const valid=(u,v)=>{
          let middle=firstHit(vertices,triangles,axis,u,v,start,dir),ringDepth=0;
          // Plafond percé au centre (trou de pion, tube creux : pièce à tenon étoilé 11609…) : le rayon central traverse.
          // On se fie alors à l'anneau de rayon 3 pour mesurer le plafond.
          if(!middle||!middle.front||middle.t<CAVITY_MIN_DEPTH){
            let n=0,sum=0;
            for(let k=0;k<8;k++){
              const a=k*Math.PI/4,h=firstHit(vertices,triangles,axis,u+Math.cos(a)*3,v+Math.sin(a)*3,start,dir);
              if(h&&h.front&&h.t>=CAVITY_MIN_DEPTH){n++;sum+=h.t;}
            }
            if(n<8||(middle&&middle.front===false&&middle.t<CAVITY_MIN_DEPTH))return null;
            middle={t:sum/n,front:true};ringDepth=middle.t;
          }
          if(!ringDepth&&firstHit(vertices,triangles,axis,u,v,start,-dir))return null;
          const ceiling=start+middle.t*dir,plane=openingPlane(u,v,ceiling);
          // La pièce doit border l'ouverture : on cherche le bord sur le plan d'ouverture (et non sur le bord de la boîte englobante).
          if(!(plane===null?rim:rimAt(plane)).some(([x,y])=>Math.hypot(x-u,y-v)<=RIM))return null;
          let r3=0,r5=0;
          for(let k=0;k<8;k++){
            const a=k*Math.PI/4;
            const h3=firstHit(vertices,triangles,axis,u+Math.cos(a)*3,v+Math.sin(a)*3,start,dir);
            const h5=firstHit(vertices,triangles,axis,u+Math.cos(a)*5,v+Math.sin(a)*5,start,dir);
            if(h3&&h3.front&&h3.t>=CAVITY_MIN_DEPTH)r3++;
            if(h5&&h5.front&&h5.t>=CAVITY_MIN_DEPTH)r5++;
          }
          // Tolérance légère : les bords chanfreinés et les parois fines de certaines pièces ne forment pas
          // un anneau parfaitement continu à 3/5 LDU (cas de la 99207).
          if(r3>=7&&r5>=3)return {middle,plane,ceiling};
          // Plafond ajouré (tuile « grille » 2412b, plaques à fentes) : les rayons de l'anneau traversent les fentes.
          // Le creux est accepté s'il est fermé latéralement : à mi-profondeur, un rayon dans chacune des 4 directions
          // du plan de la grille rencontre une paroi tournée vers le creux.
          return pocketEnclosed(u,v,plane===null?endpoint:plane,ceiling)?{middle,plane,ceiling}:null;
        };
        phases.forEach(([pu,pv])=>{
          const u0=minimum[a1]+mod(pu-minimum[a1]),v0=minimum[a2]+mod(pv-minimum[a2]);
          for(let u=u0;u<=maximum[a1]+1e-6;u+=PITCH)for(let v=v0;v<=maximum[a2]+1e-6;v+=PITCH){
            const key=Math.round(u*10)+','+Math.round(v*10);if(taken.has(key))continue;
            const hit=valid(u,v);if(!hit)continue;taken.add(key);
            found.push({u,v,hit});
          }
        });
        // Les creux dont le plan n'a pas pu être mesuré (cases intérieures d'une grille : pas de paroi à portée)
        // prennent le plan le plus courant des autres creux de la même face ; à défaut, le bord de la boîte englobante.
        const counts=new Map();
        found.forEach(({hit})=>{if(hit.plane!==null){const k=Math.round(hit.plane*2);const c=counts.get(k)||{plane:hit.plane,n:0};c.n++;counts.set(k,c);}});
        let common=endpoint,top=0;counts.forEach(c=>{if(c.n>top){top=c.n;common=c.plane;}});
        found.forEach(({u,v,hit})=>{
          const plane=hit.plane!==null?hit.plane:common;
          const position=[0,0,0],direction=[0,0,0];position[axis]=plane;position[a1]=u;position[a2]=v;direction[axis]=sign;
          result.push({name:'socket-build-'+axisNames[axis]+'-'+(sign<0?'min':'max')+'-'+result.length,
            face:axis+':'+sign,type:'socket',role:'input',position,axis:direction,up:axis===1?[0,0,1]:[0,1,0],
            radius:STUD_RADIUS,diameter:STUD_RADIUS*2,depth:Math.abs(plane-hit.ceiling),confidence:1});
        });
      }
    }
    return result;
  }

  // Boîtes de collision voxelisées : on retire d'abord les surfaces des tenons sortants pour qu'ils puissent
  // pénétrer dans les sockets d'une autre pièce sans collision artificielle.
  function bodyBoxes(data,connectors){
    const {vertices,triangles}=data,VOXEL=4;
    const protrusions=connectors.filter(c=>c.role==='output'&&(c.type==='stud'||c.type==='bar')).map(c=>({
      position:new THREE.Vector3(...c.position),axis:new THREE.Vector3(...c.axis),depth:c.depth||4,radius:c.radius
    }));
    const inside=(c,p)=>{const offset=p.clone().sub(c.position),along=offset.dot(c.axis);
      if(along>PLANE_TOLERANCE+.1||along<-(c.depth+.1))return false;
      return offset.addScaledVector(c.axis,-along).length()<=c.radius+.4;};
    const kept=triangles.filter(tri=>!protrusions.some(c=>tri.every(i=>inside(c,vertices[i].point))));
    if(!kept.length)return [];
    const rawMin=[Infinity,Infinity,Infinity],rawMax=[-Infinity,-Infinity,-Infinity];
    kept.forEach(tri=>tri.forEach(i=>{const p=vertices[i].point;for(let a=0;a<3;a++){rawMin[a]=Math.min(rawMin[a],p.getComponent(a));rawMax[a]=Math.max(rawMax[a],p.getComponent(a));}}));
    // Une cellule vide de marge autour de la géométrie permet de distinguer les cavités ouvertes
    // (habitacle, passage de roue, évidement de châssis) des volumes réellement enfermés.
    const min=rawMin.map(v=>v-VOXEL),max=rawMax.map(v=>v+VOXEL);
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
    return boxes;
  }

  function analyze(root){return analyzeData(collectGeometry(root),root);}
  function analyzeData(data,root){
    if(!data.vertices.length)return {connectors:[],boxes:[],bounds:null};
    const detected=detect(root,data),studs=detected.filter(c=>c.type==='stud'&&c.role==='output').concat(interiorStuds(data));
    const uniqueStuds=deduplicate(studs),connectors=detected.filter(c=>c.type!=='socket').concat(uniqueStuds.filter(c=>!detected.some(d=>d.type==='stud'&&d.position.every((v,i)=>Math.abs(v-c.position[i])<.1))));
    connectors.push(...buildSockets(data,uniqueStuds));
    // Tenons longs (axes, pions de spoiler…) et trous traversants / latéraux (trous de pion Technic) : voir cylinderFeatures().
    // (placés en tête : à position égale, le pion complet — profondeur réelle — l'emporte sur le « tenon » de 4 LDU de detect())
    const cylinders=cylinderFeatures(data);
    let final=collapseLines(deduplicate([...cylinders,...wheelSeats(data,cylinders),...connectors]));
    if(!final.length)final=fallbackSockets(data);   // dernier recours : rien détecté du tout
    return {connectors:final,boxes:bodyBoxes(data,final),bounds:{min:data.minimum,max:data.maximum}};
  }

  // ---------- Pneu ↔ jante ----------
  // Un pneu se glisse sur une jante : aucun tenon ni creux de grille, seulement des cylindres coaxiaux. On les reconnaît à leur profil radial.
  //  - JANTE : paroi tournée vers l'extérieur, de rayon R1 = rayon maximal de la pièce (les flasques), avec une gorge un peu plus étroite
  //    (R2 entre R1-4 et R1-1) et un moyeu plein près de l'axe. Connecteur « rim » (sortant), un par sens de l'axe, au centre de la pièce.
  //  - PNEU : anneau creux (aucun sommet près de l'axe) dont l'alésage a deux niveaux : talons de rayon R1 sur les bords, rayon R2 plus
  //    étroit au milieu. Connecteur « tyre » (entrant) de rayon R1, au centre de la pièce.
  // Les deux se posent centre sur centre, axes opposés : même mécanique que les autres connecteurs (connect()).
  function wheelSeats(data,cylinders){
    const {vertices,minimum,maximum}=data,center=minimum.map((v,i)=>(v+maximum[i])/2),out=[];
    for(let axis=0;axis<3;axis++){
      const ra=[(axis+1)%3,(axis+2)%3],levels=new Map();
      let reach=0,nearest=Infinity;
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
      const walls=[...levels.values()].filter(e=>e.count>=16&&e.bins.size>=12&&Math.abs(e.score/e.count)>.6&&e.hi-e.lo>=2);
      const outward=walls.filter(e=>e.score>0).sort((a,b)=>b.radius-a.radius),inward=walls.filter(e=>e.score<0).sort((a,b)=>b.radius-a.radius);
      // Alésage en deux niveaux (talons / milieu) : un niveau de rayon R1-4…R1-1 doit exister (parois mêlées comprises : sur une jante, la gorge
      // porte des parois dans les deux sens, son score radial moyen est donc faible).
      const stepped=R1=>[...levels.values()].some(e=>e.radius>=R1-4&&e.radius<=R1-1&&e.count>=16&&e.bins.size>=8);
      // Une jante porte toujours le trou à encoche du châssis (« whole ») ou le pion de roue sur son axe : cela la distingue d'une brique ronde.
      const notched=cylinders.some(c=>(c.type==='whole'||c.type==='wpin')&&c.axis[axis]!==0);
      let type=null,R=0;
      if(notched&&outward.length&&Math.abs(outward[0].radius-reach)<=.3&&outward[0].radius>=5&&nearest<outward[0].radius*.5){type='rim';R=outward[0].radius;}
      else if(inward.length&&inward[0].radius>=5&&nearest>=inward[0].radius*.5&&reach>=inward[0].radius*1.4&&stepped(inward[0].radius)){type='tyre';R=inward[0].radius;}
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
      {R:STUD_RADIUS,tol:RADIAL_TOLERANCE,minPin:3.5,minHole:6.5,wheel:false},   // un tenon creux (stud4) a une paroi intérieure de 4 LDU : ce n'est pas un trou de pion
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
          let lo=Infinity,hi=-Infinity,on=true;
          for(const i of [ia,ib,ic]){
            const point=vertices[i].point,along=point.getComponent(axis);
            if(Math.abs(Math.hypot(point.getComponent(ra[0])-group.u,point.getComponent(ra[1])-group.v)-R)>TOL){on=false;break;}
            lo=Math.min(lo,along);hi=Math.max(hi,along);
          }
          if(on&&hi-lo>.1)spans.push([lo,hi]);
        }
        spans.sort((x,y)=>x[0]-y[0]);
        const runs=[];
        spans.forEach(([lo,hi])=>{
          const last=runs[runs.length-1];
          if(last&&lo<=last[1]+.2)last[1]=Math.max(last[1],hi);else runs.push([lo,hi]);
        });
        runs.forEach(([lo,hi])=>{
          const length=hi-lo;
          if(length<(group.kind==='pin'?family.minPin:family.minHole))return;
          // Une extrémité est « libre » si un rayon qui en part vers l'extérieur ne rencontre aucune surface.
          const freeEnd=sign=>!firstHit(vertices,triangles,axis,group.u,group.v,(sign<0?lo:hi)+sign*.1,sign);
          // Famille « roue » : un cylindre de rayon 4 est aussi un simple axe (bar) ou un tube. On ne le prend pour un pion de roue /
          // un trou de jante que s'il porte la signature d'une roue : paroi à rayon 4.15–5.3 (tête du pion, collerette, encoche).
          if(family.wheel&&!wheelSignature(vertices,axis,ra,group,lo,hi,group.kind==='pin'?1:-1))return;
          if(family.wheel&&group.kind==='hole'&&!isCarvedHole(vertices,triangles,axis,ra,group,lo,hi))return;
          const make=(sign,type,role,tag,depth)=>{
            const position=center.slice();position[axis]=sign<0?lo:hi;position[ra[0]]=group.u;position[ra[1]]=group.v;
            const direction=[0,0,0];direction[axis]=sign;
            out.push({name:tag+'-'+axisNames[axis]+'-'+(sign<0?'min':'max'),type,role,position,axis:direction,up:axis===1?[0,0,1]:[0,1,0],
              radius:R,diameter:R*2,depth,confidence:1.2,fit:family.wheel?wallFit(vertices,axis,ra,group,lo,hi):0});
          };
          if(group.kind==='pin'){
            // Le bout du pion est l'extrémité dégagée la plus proche d'un bord de la pièce.
            const edge=sign=>sign<0?lo-minimum[axis]:maximum[axis]-hi;
            const options=[-1,1].filter(freeEnd).sort((x,y)=>edge(x)-edge(y));
            if(!options.length)return;
            if(family.wheel)make(options[0],'wpin','output','wpin',seatDepth(vertices,axis,ra,group,options[0]<0?lo:hi,options[0],length));
            else make(options[0],'stud','output','pin',length);
          }else{
            [-1,1].filter(freeEnd).forEach(sign=>{
              if(family.wheel)make(sign,'whole','input','whole',length);else make(sign,'socket','input','hole',length);
            });
          }
        });
      });
    }
    }
    return suppressNearDuplicates(out);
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
      if(d<=WHEEL_RADIUS+.15||d>5.3)continue;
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
  function collapseLines(list){
    const best=new Map();
    list.forEach(c=>{
      const a=c.axis,k=[c.type,c.role,a.map(v=>Math.round(v)).join(','),Math.round(c.radius*10),
        ...[0,1,2].filter(i=>!a[i]).map(i=>Math.round(c.position[i]*2))].join('|');
      const along=c.position[0]*a[0]+c.position[1]*a[1]+c.position[2]*a[2],cur=best.get(k);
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

  function canConnect(first,second){
    const oppositeRoles=(first.role==='output'&&second.role==='input')||(first.role==='input'&&second.role==='output');
    return oppositeRoles&&compatibleTypes[first.type]===second.type&&Math.abs(first.radius-second.radius)<=.25;
  }

  // Pourquoi deux connecteurs ne s'emboîtent pas (liste vide = compatibles). Mêmes critères que canConnect().
  function explain(first,second){
    const reasons=[];
    if(first.role===second.role)reasons.push('deux connecteurs « '+first.role+' »');
    if(compatibleTypes[first.type]!==second.type)reasons.push('types incompatibles ('+first.type+' / '+second.type+')');
    if(Math.abs(first.radius-second.radius)>.25)reasons.push('rayons différents ('+first.radius.toFixed(3)+' / '+second.radius.toFixed(3)+')');
    return reasons;
  }

  function findCompatible(parentConnectors,childConnectors){
    const matches=[];
    parentConnectors.forEach(parent=>{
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

  function connect(parent,parentConnector,child,childConnector,quarterTurns=0){
    if(!canConnect(parentConnector,childConnector)){
      throw new Error('Connecteurs incompatibles : '+parentConnector.type+' ('+parentConnector.role+') / '+
        childConnector.type+' ('+childConnector.role+').');
    }
    if(!child.parent)throw new Error('La pièce à connecter doit déjà appartenir à un groupe.');
    parent.updateWorldMatrix(true,false);
    child.parent.updateWorldMatrix(true,false);
    const parentFrame=parent.matrixWorld.clone().multiply(connectorFrame(parentConnector));
    const insertionDepth=Math.min(parentConnector.depth||0,childConnector.depth||0);
    const insertion=new THREE.Matrix4().makeTranslation(0,0,-insertionDepth);
    const roll=new THREE.Matrix4().makeRotationZ(((quarterTurns|0)%4)*Math.PI/2);
    const targetFrame=parentFrame.multiply(insertion).multiply(new THREE.Matrix4().makeRotationY(Math.PI)).multiply(roll);
    const childWorld=targetFrame.multiply(connectorFrame(childConnector).invert());
    const childLocal=child.parent.matrixWorld.clone().invert().multiply(childWorld);
    childLocal.decompose(child.position,child.quaternion,child.scale);
    child.updateMatrix();
    child.updateMatrixWorld(true);
    return child;
  }

  window.BrickConnectors=Object.freeze({detect,analyze,analyzeData,canConnect,explain,findCompatible,connect});
})();
