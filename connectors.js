(()=>{
  'use strict';

  // LDraw radii in LDU: 4 for bars, 6 for standard LEGO studs.
  const RADII=[4,6],RADIAL_TOLERANCE=.2,PLANE_TOLERANCE=.05;
  const compatibleTypes={stud:'socket',socket:'stud',bar:'clip',clip:'bar'};
  const axisNames=['x','y','z'];

  function detect(root){
    if(!root||typeof root.traverse!=='function')throw new Error('Un modèle 3D est nécessaire pour détecter les connecteurs.');
    root.updateWorldMatrix(true,true);
    const inverseRoot=root.matrixWorld.clone().invert(),vertices=[];
    const bounds=new THREE.Box3();
    root.traverse(node=>{
      if(!node.isMesh)return;
      const positions=node.geometry.attributes.position,normals=node.geometry.attributes.normal;
      if(!positions||!normals)return;
      const toRoot=inverseRoot.clone().multiply(node.matrixWorld);
      const normalMatrix=new THREE.Matrix3().getNormalMatrix(toRoot);
      for(let i=0;i<positions.count;i++){
        const point=new THREE.Vector3().fromBufferAttribute(positions,i).applyMatrix4(toRoot);
        const normal=new THREE.Vector3().fromBufferAttribute(normals,i).applyMatrix3(normalMatrix).normalize();
        vertices.push({point,normal});
        bounds.expandByPoint(point);
      }
    });
    if(!vertices.length)return [];

    const minimum=bounds.min.toArray(),maximum=bounds.max.toArray(),center=minimum.map((value,axis)=>(value+maximum[axis])/2),found=[];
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
              type,role,position,axis:direction,up,radius,diameter:radius*2,
              depth:measureDepth(vertices,position,direction,radialAxes,radius,role),
              confidence:Math.abs(radialNormal)*(angleBins.size/16)+candidate.support/100
            });
          });
        }
      }
    }
    found.push(...helpConnectors(root.userData.ldrawSourceText||''));
    return deduplicate(found);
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

  function connect(parent,parentConnector,child,childConnector){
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
    const targetFrame=parentFrame.multiply(insertion).multiply(new THREE.Matrix4().makeRotationY(Math.PI));
    const childWorld=targetFrame.multiply(connectorFrame(childConnector).invert());
    const childLocal=child.parent.matrixWorld.clone().invert().multiply(childWorld);
    childLocal.decompose(child.position,child.quaternion,child.scale);
    child.updateMatrix();
    child.updateMatrixWorld(true);
    return child;
  }

  window.BrickConnectors=Object.freeze({detect,canConnect,findCompatible,connect});
})();
