(()=>{
  'use strict';

  // LDraw radii in LDU: 4 for bars, 6 for standard LEGO studs.
  const RADII=[4,6],RADIAL_TOLERANCE=.2,PLANE_TOLERANCE=.05;
  // Creux d'emboîtement (dessous des briques, plaques, tuiles…) : grille au pas de 20 LDU (= 8 mm).
  const PITCH=20,LATTICE_MAX=32,CAVITY_MIN_DEPTH=3.5,CAVITY_RING=3,STUD_RADIUS=6,RIM_DISTANCE=15;
  const compatibleTypes={stud:'socket',socket:'stud',bar:'clip',clip:'bar'};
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

  function interiorStuds(data){
    const {vertices,minimum,maximum}=data,center=minimum.map((v,i)=>(v+maximum[i])/2),out=[];
    for(let axis=0;axis<3;axis++){
      const levels=new Map();
      vertices.forEach(({point})=>{
        const level=Math.round(point.getComponent(axis)*20)/20;
        if(level<=minimum[axis]+PLANE_TOLERANCE||level>=maximum[axis]-PLANE_TOLERANCE)return;
        levels.set(level,(levels.get(level)||0)+1);
      });
      levels.forEach((count,level)=>{
        if(count<8)return;
        const radialAxes=[(axis+1)%3,(axis+2)%3],slice=vertices.filter(v=>Math.abs(v.point.getComponent(axis)-level)<=PLANE_TOLERANCE);
        const candidates=findCircleCenters(slice,radialAxes,STUD_RADIUS,center);
        candidates.forEach(candidate=>{
          let count=0,radial=0,axial=0;const bins=new Set();
          slice.forEach(({point,normal})=>{
            const u=point.getComponent(radialAxes[0])-candidate.center[0],v=point.getComponent(radialAxes[1])-candidate.center[1],distance=Math.hypot(u,v);
            if(Math.abs(distance-STUD_RADIUS)>RADIAL_TOLERANCE||distance<1e-6)return;
            count++;bins.add(Math.floor((Math.atan2(v,u)+Math.PI)*16/(2*Math.PI)));
            radial+=(normal.getComponent(radialAxes[0])*u+normal.getComponent(radialAxes[1])*v)/distance;
            axial+=normal.getComponent(axis);
          });
          const score=count?radial/count:0;
          // Les cylindres des tenons LDraw ont des normales radiales sur leur flanc :
          // la somme de leurs normales axiales vaut donc souvent zéro. Déduire le sens
          // du tenon de sa position dans le volume de la pièce, et non de ces normales.
          // Pour un tenon intérieur, le côté extérieur est celui qui pointe vers la
          // face extrême la plus proche sur cet axe.
          const sign=level>center[axis]+PLANE_TOLERANCE?1:
            level<center[axis]-PLANE_TOLERANCE?-1:Math.sign(axial);
          if(count<8||bins.size<8||score<.35||!sign)return;
          const position=center.slice();position[axis]=level;position[radialAxes[0]]=candidate.center[0];position[radialAxes[1]]=candidate.center[1];
          const direction=[0,0,0];direction[axis]=sign;
          out.push({name:'stud-interior-'+axisNames[axis]+'-'+(sign<0?'min':'max'),type:'stud',role:'output',position,axis:direction,
            up:axis===1?[0,0,1]:[0,1,0],radius:STUD_RADIUS,diameter:STUD_RADIUS*2,
            depth:Math.min(4.25,measureDepth(vertices,position,direction,radialAxes,STUD_RADIUS,'output')),confidence:Math.abs(score)+bins.size/100});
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
        const taken=new Set(),start=endpoint-sign*.1,dir=-sign;
        const valid=(u,v)=>{
          const middle=firstHit(vertices,triangles,axis,u,v,start,dir);
          if(!middle||!middle.front||middle.t<CAVITY_MIN_DEPTH)return null;
          if(firstHit(vertices,triangles,axis,u,v,start,-dir))return null;
          if(!rim.some(([x,y])=>Math.hypot(x-u,y-v)<=RIM))return null;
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
          return r3>=7&&r5>=3?middle:null;
        };
        phases.forEach(([pu,pv])=>{
          const u0=minimum[a1]+mod(pu-minimum[a1]),v0=minimum[a2]+mod(pv-minimum[a2]);
          for(let u=u0;u<=maximum[a1]+1e-6;u+=PITCH)for(let v=v0;v<=maximum[a2]+1e-6;v+=PITCH){
            const key=Math.round(u*10)+','+Math.round(v*10);if(taken.has(key))continue;
            const hit=valid(u,v);if(!hit)continue;taken.add(key);
            const position=[0,0,0],direction=[0,0,0];position[axis]=endpoint;position[a1]=u;position[a2]=v;direction[axis]=sign;
            result.push({name:'socket-build-'+axisNames[axis]+'-'+(sign<0?'min':'max')+'-'+result.length,
              face:axis+':'+sign,type:'socket',role:'input',position,axis:direction,up:axis===1?[0,0,1]:[0,1,0],
              radius:STUD_RADIUS,diameter:STUD_RADIUS*2,depth:hit.t+.1,confidence:1});
          }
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
    const tmp=new THREE.Vector3(),ab=new THREE.Vector3(),ac=new THREE.Vector3();
    kept.forEach(([ia,ib,ic])=>{
      const A=vertices[ia].point,B=vertices[ib].point,C=vertices[ic].point,N=vertices[ia].normal;
      ab.subVectors(B,A);ac.subVectors(C,A);
      const n=Math.min(120,Math.max(1,Math.ceil(Math.max(A.distanceTo(B),B.distanceTo(C),C.distanceTo(A))/(VOXEL/2))));
      for(let i=0;i<=n;i++)for(let j=0;j<=n-i;j++){
        tmp.copy(A).addScaledVector(ab,i/n).addScaledVector(ac,j/n).addScaledVector(N,-.05);mark(tmp);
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
      boxes.push({min:[min[0]+x*VOXEL,min[1]+y*VOXEL,min[2]+z*VOXEL],max:[Math.min(max[0],min[0]+(x1+1)*VOXEL),Math.min(max[1],min[1]+(y1+1)*VOXEL),Math.min(max[2],min[2]+(z1+1)*VOXEL)]});
    }
    return boxes;
  }

  function analyze(root){
    const data=collectGeometry(root);
    if(!data.vertices.length)return {connectors:[],boxes:[],bounds:null};
    const detected=detect(root,data),studs=detected.filter(c=>c.type==='stud'&&c.role==='output').concat(interiorStuds(data));
    const uniqueStuds=deduplicate(studs),connectors=detected.filter(c=>c.type!=='socket').concat(uniqueStuds.filter(c=>!detected.some(d=>d.type==='stud'&&d.position.every((v,i)=>Math.abs(v-c.position[i])<.1))));
    connectors.push(...buildSockets(data,uniqueStuds));
    const final=deduplicate(connectors);
    return {connectors:final,boxes:bodyBoxes(data,final),bounds:{min:data.minimum,max:data.maximum}};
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

  window.BrickConnectors=Object.freeze({detect,analyze,canConnect,findCompatible,connect});
})();
