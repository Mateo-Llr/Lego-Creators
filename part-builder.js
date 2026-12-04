
// Construction par connecteurs LDraw : catalogue, prévisualisation, accrochage et collisions.
// Chargé après figure.js (loadDatModel / LDRAW_SCALE) et avant app.js.
(()=>{
  'use strict';

  const placed=new Map(),templates=new Map();
  const placedCollisionData=new WeakMap();
  let placementRevision=0;
  let lastGhostUpdate=0;
  let lastGhostState='';
  let parts=[],selectedId=null,selected=null,ghost=null,ghostKey='',lastCandidate=null,loading=new Map();

  const EPS=.025;
  const COLLISION_CELL_SIZE=2;
  const GHOST_UPDATE_INTERVAL=30;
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
      clips:connectors.filter(c=>c.type==='clip'&&c.role==='input').length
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
      applyCatalogConnectors(entry,analysis);

      if(!analysis.connectors.length){
        throw new Error('Aucun connecteur détecté sur '+entry.name+'.');
      }

      const template=bakeModel(raw,analysis,entry);

      template.userData.partConnectors.forEach(c=>{
        if(!Number.isFinite(c.radius)||c.radius<=0){
          throw new Error('Connecteur invalide dans '+entry.name+'.');
        }
      });

      console.info('[Construction] '+entry.name+' : connecteurs',template.userData.partConnectorSummary,'boîtes de collision :',template.userData.partBoxes.length);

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

  // Connecteurs déclarés dans catalog.json (voir README) : complètent ou remplacent la détection automatique.
  function applyCatalogConnectors(entry,analysis){
    if(!entry.connectors||!entry.connectors.length)return;
    const b=analysis.bounds||{min:[0,0,0],max:[0,0,0]};
    const pick=(v,i)=>typeof v==='number'?v:v==='min'?b.min[i]:v==='max'?b.max[i]:(b.min[i]+b.max[i])/2;
    const defaults={
      stud:{role:'output',radius:6,axis:[0,-1,0]},
      socket:{role:'input',radius:6,axis:[0,1,0]},
      bar:{role:'output',radius:4,axis:[0,-1,0]},
      clip:{role:'input',radius:4,axis:[0,1,0]}
    };
    const added=entry.connectors.map((c,i)=>{
      const d=defaults[c.type],axis=c.axis||d.axis,radius=c.radius||d.radius;
      return {
        name:'catalog-'+c.type+'-'+i,face:'catalog',type:c.type,role:c.role||d.role,
        position:c.position.map(pick),axis,up:Math.abs(axis[1])>.5?[0,0,1]:[0,1,0],
        radius,diameter:radius*2,depth:c.depth===undefined?4:c.depth,confidence:1
      };
    });
    if(entry.connectorMode==='replace'){
      analysis.connectors=added;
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

    return {
      connector,
      position:new THREE.Vector3(...connector.position)
        .applyMatrix4(object.matrixWorld)
    };
  }

  function worldBoxes(object){
    object.updateMatrixWorld(true);

    return (object.userData.partBoxes||[]).map(b=>
      new THREE.Box3(
        new THREE.Vector3(...b.min),
        new THREE.Vector3(...b.max)
      ).applyMatrix4(object.matrixWorld)
    );
  }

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
      const entries=boxes.map(box=>({box,shrunk:shrink(box)}));
      const cells=new Map();

      const oversized=[];
      entries.forEach(entry=>{
        const r=cellRange(entry.box);
        if(!r){oversized.push(entry);return;}
        for(let x=r[0];x<=r[1];x++){
          for(let y=r[2];y<=r[3];y++){
            for(let z=r[4];z<=r[5];z++){
              const key=x+','+y+','+z;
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
          const bucket=cells.get(x+','+y+','+z);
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

  function jointOverlap(intersection,parentObject,parentConnector,childObject,childConnector){
    const parent=worldConnector(parentObject,parentConnector);

    const axis=new THREE.Vector3(...parentConnector.axis)
      .transformDirection(parentObject.matrixWorld);

    const center=intersection.getCenter(new THREE.Vector3());
    const delta=center.sub(parent.position);
    const along=delta.dot(axis);

    delta.addScaledVector(axis,-along);

    const radius=Math.max(
      parentConnector.radius,
      childConnector.radius
    )*1.45;

    return delta.length()<=radius&&along>=-.28&&along<=.32;
  }

  // Prépare une seule fois les volumes des obstacles pour une recherche complète.
  function createCollisionContext(){
    const obstacles=[];

    for(const object of placed.values()){
      obstacles.push({object,...placedDataFor(object)});
    }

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

    const width=Math.max(.05,box.max.x-box.min.x);
    const depth=Math.max(.05,box.max.z-box.min.z);

    const height=terrMax(
      box.min.x,
      box.min.z,
      width,
      depth
    );

    cache.set(key,height);

    return height;
  }

  // Les tenons du terrain sont des volumes physiques indépendants : ils ne font
  // pas partie des boîtes du relief. Vérifie donc qu'aucun tenon voisin ne traverse
  // le corps de la pièce. Seul le tenon qui réalise l'accrochage courant est exempté.
  const TERRAIN_STUD_RADIUS=.3;
  const TERRAIN_STUD_HEIGHT=1.7/8;
  function overlapsTerrainStud(box,parentObject,parentConnector,childObject){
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
    const minX=Math.ceil(box.min.x-.5),maxX=Math.floor(box.max.x-.5);
    const minZ=Math.ceil(box.min.z-.5),maxZ=Math.floor(box.max.z-.5);

    for(let ix=minX;ix<=maxX;ix++){
      const x=ix+.5;
      for(let iz=minZ;iz<=maxZ;iz++){
        const z=iz+.5;
        const top=terrMax(x-.5,z-.5,1,1);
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

  function collides(object,parentObject,parentConnector,childConnector,context=null){
    if(!context)context=createCollisionContext();

    const candidateBoxes=worldBoxes(object);

    if(!candidateBoxes.length)return false;

    const candidateBounds=boundsOf(candidateBoxes);

    // Test global contre le joueur.
    if(candidateBounds.intersectsBox(context.playerBox)){
      for(const box of candidateBoxes){
        if(shrink(box).intersectsBox(context.playerBox)){
          return true;
        }
      }
    }

    // Test du terrain avec cache par colonne de volumes.
    for(const box of candidateBoxes){
      const terrain=terrainHeightForBox(box,context.terrainCache);

      if(Number.isFinite(terrain)&&box.min.y<terrain-.04){
        return true;
      }

      if(overlapsTerrainStud(box,parentObject,parentConnector,object)){
        return true;
      }
    }

    // Test contre les autres pièces.
    for(const obstacle of context.obstacles){
      if(!candidateBounds.intersectsBox(obstacle.bounds)){
        continue;
      }

      for(const box of candidateBoxes){
        if(!box.intersectsBox(obstacle.bounds)){
          continue;
        }

        const shrunkBox=shrink(box);

        for(const entry of nearbyObstacleBoxes(shrunkBox,obstacle.cells,obstacle.oversized)){
          if(!shrunkBox.intersectsBox(entry.box)){
            continue;
          }

          const intersection=shrunkBox.clone()
            .intersect(entry.shrunk);

          if(intersection.isEmpty())continue;

          if(
            parentObject===obstacle.object&&
            jointOverlap(
              intersection,
              parentObject,
              parentConnector,
              object,
              childConnector
            )
          ){
            continue;
          }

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

  function terrainTarget(hit){
    // Les tenons du terrain sont au centre des cases (ix-HALF+.5) : on s'accroche au centre de la case visée.
    const x=snapToStud(hit.point.x);
    const z=snapToStud(hit.point.z);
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

  function pickTarget(){
    rc.setFromCamera(mouse,cam);

    const partRoots=[...placed.values()];

    const partHit=partRoots.length
      ?rc.intersectObjects(partRoots,true)[0]
      :null;

    const brickHit=rc.intersectObjects(rayBrickGroups(rc.ray),true)[0]||null;
    const terrainHit=rayTerrain(rc.ray,90);

    let hit=null,kind='';

    const distanceOfTerrain=terrainHit?terrainHit.t:Infinity;
    const partDistance=partHit?partHit.distance:Infinity;
    const brickDistance=brickHit?brickHit.distance:Infinity;

    if(partDistance<=brickDistance&&partDistance<=distanceOfTerrain){
      hit=partHit;
      kind='part';
    }else if(brickDistance<=distanceOfTerrain){
      hit=brickHit;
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
      return {hit,...terrainTarget(hit),kind};
    }

    if(kind==='brick'){
      let node=hit.object;

      while(node&&!node.userData.brick){
        node=node.parent;
      }

      const brick=node&&node.userData.brick;
      if(!brick)return null;

      const normal=hit.face.normal.clone();

      if(normal.y<.5)return null;

      const anchor=new THREE.Group();

      anchor.position.set(
        snapToStud(hit.point.x),
        brick.y+brick.h,
        snapToStud(hit.point.z)
      );

      anchor.updateMatrixWorld(true);

      return {
        hit,
        ...terrainTarget({point:anchor.position}),
        point:hit.point,
        kind:'brick',
        brick
      };
    }

    const object=rootPart(hit.object);
    if(!object)return null;

    const connectors=object.userData.partConnectors||[];

    object.updateMatrixWorld(true);
    const targetConnectors=connectors
      .map(c=>({connector:c,position:new THREE.Vector3(...c.position).applyMatrix4(object.matrixWorld)}))
      .sort((a,b)=>
        a.position.distanceToSquared(hit.point)-
        b.position.distanceToSquared(hit.point)
      )
      .slice(0,12);

    return {
      hit,
      object,
      connectors:targetConnectors,
      kind:'part',
      point:hit.point
    };
  }

  function chooseCandidate(target,ghostObject){
    if(!selected)return null;

    const childConnectors=ghostObject.userData.partConnectors||[];

    const parents=target.kind==='part'
      ?target.connectors
      :[worldConnector(target.object,target.connector)];

    const candidates=[];

    parents.forEach(parent=>{
      childConnectors.forEach(child=>{
        if(!BrickConnectors.canConnect(parent.connector,child)){
          return;
        }

        const distance=parent.position.distanceTo(
          target.point||target.hit.point
        );

        candidates.push({
          parent:parent.connector,
          child,
          score:distance-
            (parent.connector.confidence||0)*.015-
            (child.confidence||0)*.015
        });
      });
    });

    candidates.sort((a,b)=>a.score-b.score);

    // Un seul contexte pour tous les candidats de cette prévisualisation.
    const context=createCollisionContext();
    const centred=target.kind!=='part';   // terrain / brique : on centre la pièce sous le curseur
    const aim=target.point||target.hit.point;
    let best=null,bestDistance=Infinity;

    for(const candidate of candidates.slice(0,48)){
      for(const turn of [rot?1:0]){
        BrickConnectors.connect(
          target.object,
          candidate.parent,
          ghostObject,
          candidate.child,
          turn
        );

        if(collides(
          ghostObject,
          target.object,
          candidate.parent,
          candidate.child,
          context
        )){
          continue;
        }

        if(!centred){
          return {
            ...candidate,
            turn,
            collisionContext:context
          };
        }

        const centre=boundsOf(worldBoxes(ghostObject)).getCenter(new THREE.Vector3());
        const distance=Math.hypot(centre.x-aim.x,centre.z-aim.z);

        if(distance<bestDistance){
          bestDistance=distance;
          best={...candidate,turn,collisionContext:context};
        }
      }
    }

    if(best){
      // Replace la pièce sur le meilleur candidat (la boucle l'a laissée sur le dernier essayé).
      BrickConnectors.connect(target.object,best.parent,ghostObject,best.child,best.turn);
    }

    return best;
  }

  function disposeObject(object){
    if(!object)return;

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
      markPartError(id,null);
    }catch(error){
      console.error('[Construction] chargement impossible de '+entry.name+' :',error);
      markPartError(id,error);
      throw error;
    }

    selectedId=id;
    selected=template;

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
    if(now-lastGhostUpdate<GHOST_UPDATE_INTERVAL)return;
    lastGhostUpdate=now;
    lastGhostState=state;

    if(!build||!selected){
      if(ghost)ghost.visible=false;
      lastCandidate=null;
      return;
    }

    const target=pickTarget();

    if(!target){
      if(ghost)ghost.visible=false;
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
      ghost.visible=false;
      lastCandidate=null;
      return;
    }

    ghost.visible=true;
    lastCandidate={
      target,
      candidate,
      revision:placementRevision
    };

    ghost.traverse(node=>{
      if(node.isMesh){
        node.castShadow=false;
      }
    });
  }

  function updateGhost(){
    const t=performance.now();
    try{updateGhostImpl();}
    catch(error){console.error('[Construction] updateGhost a échoué :',error);throw error;}
    const d=performance.now()-t;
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

  function place(){
    if(!lastCandidate||!ghost||!ghost.visible){
      return false;
    }

    const placeStart=performance.now();
    renderStats('avant pose');

    const object=clonePart(selected,COLORS[color],false);
    const {target,candidate,revision}=lastCandidate;

    scene.add(object);

    try{
      BrickConnectors.connect(
        target.object,
        candidate.parent,
        object,
        candidate.child,
        candidate.turn
      );
    }catch(error){
      console.error('Pose impossible :',error);
      disposeObject(object);
      lastCandidate=null;
      lastGhostState='';
      return false;
    }

    // Réutilise les calculs de collision de la prévisualisation
    // si aucune pièce n'a été ajoutée ou retirée depuis.
    const context=revision===placementRevision
      ?candidate.collisionContext
      :null;

    const collisionContext=context||createCollisionContext();

    // Le joueur peut avoir bougé depuis la dernière prévisualisation.
    collisionContext.playerBox.set(
      new THREE.Vector3(pl.x-.48,pl.y,pl.z-.48),
      new THREE.Vector3(pl.x+.48,pl.y+playerHeight()-.1,pl.z+.48)
    );

    if(collides(
      object,
      target.object,
      candidate.parent,
      candidate.child,
      collisionContext
    )){
      disposeObject(object);
      return false;
    }

    const id='p'+Date.now().toString(36)+
      Math.random().toString(36).slice(2,7);

    object.userData.partColor=COLORS[color];
    object.userData.placementId=id;
    object.userData.partPlacement=true;

    object.updateMatrix();
    object.updateMatrixWorld(true);

    placedCollisionData.set(object,placedDataFor(object));
    placed.set(id,object);
    placementRevision++;

    lastCandidate=null;
    lastGhostState='';

    console.info('[Construction] pose de '+object.userData.partName+' en '+(performance.now()-placeStart).toFixed(1)+' ms');
    setTimeout(()=>renderStats('1 s après la pose'),1000);
    setTimeout(()=>renderStats('3 s après la pose'),3000);

    return true;
  }

  function removeAt(){
    rc.setFromCamera(mouse,cam);

    const roots=[...placed.values()];
    if(!roots.length)return false;

    const hit=rc.intersectObjects(roots,true)[0];
    if(!hit)return false;

    const object=rootPart(hit.object);
    if(!object)return false;

    const id=object.userData.placementId;

    placed.delete(id);
    placementRevision++;

    disposeObject(object);

    lastCandidate=null;

    return true;
  }

  function serialize(){
    return [...placed.values()].map(object=>({
      kind:'part',
      id:object.userData.partId,
      color:object.userData.partColor||0xffffff,
      matrix:object.matrix.toArray()
    }));
  }

  async function addRemote(spec){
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
      Math.abs(spec.matrix[15]-1)>1e-5
    ){
      return null;
    }

    const key=spec.id+'|'+
      spec.matrix.map(v=>Number(v).toFixed(4)).join(',');

    if([...placed.values()].some(o=>o.userData.remoteKey===key)){
      return null;
    }

    const template=await loadPart(spec.id);
    const object=clonePart(template,spec.color,false);

    object.matrix.fromArray(spec.matrix);
    object.matrix.decompose(
      object.position,
      object.quaternion,
      object.scale
    );

    object.matrixAutoUpdate=true;

    object.userData.partColor=spec.color|0;
    object.userData.placementId='remote-'+key;
    object.userData.remoteKey=key;
    object.userData.partPlacement=true;

    scene.add(object);
    object.updateMatrixWorld(true);

    placedCollisionData.set(object,placedDataFor(object));
    placed.set(object.userData.placementId,object);
    placementRevision++;

    return object;
  }

  function removeRemote(spec){
    const key=spec.id+'|'+
      spec.matrix.map(v=>Number(v).toFixed(4)).join(',');

    for(const [id,object] of placed){
      if(object.userData.remoteKey===key){
        placed.delete(id);
        placementRevision++;

        disposeObject(object);
        lastCandidate=null;

        return true;
      }
    }

    return false;
  }

  function clear(){
    placed.forEach(disposeObject);
    placed.clear();
    placementRevision++;

    lastCandidate=null;

    if(ghost){
      ghost.visible=false;
    }
  }

  function blocksPlayer(x,y,z){
    const player=new THREE.Box3(
      new THREE.Vector3(x-R,y+STEP,z-R),
      new THREE.Vector3(x+R,y+playerHeight(),z+R)
    );

    for(const object of placed.values()){
      for(const entry of placedDataFor(object).entries){
        if(entry.shrunk.intersectsBox(player)){
          return true;
        }
      }
    }

    return false;
  }

  function groundHeight(x,y,z,current){
    let top=current||0;

    for(const object of placed.values()){
      for(const box of placedDataFor(object).boxes){
        if(box.max.y>y+STEP+.001||box.max.y<=top){
          continue;
        }

        if(
          x+R>box.min.x&&
          x-R<box.max.x&&
          z+R>box.min.z&&
          z-R<box.max.z
        ){
          top=box.max.y;
        }
      }
    }

    return top;
  }

  window.BrickBuilder=Object.freeze({
    initialize,
    list,
    select,
    selectIndex,
    selectedPart,
    renderOptions,
    refreshOptions,
    updateGhost,
    place,
    removeAt,
    serialize,
    addRemote,
    removeRemote,
    clear,
    blocksPlayer,
    groundHeight,
    get selectedId(){
      return selectedId;
    }
  });

})();
