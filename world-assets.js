// Assets du monde : catalogue JSON éditable, tags de spawn et outils développeur.
(()=>{
  'use strict';
  const ASSET_URL='assets/world-assets/catalog.json';
  const LOCAL_KEY='brickworld.worldAssets.catalog.v1';
  const __DEFAULT_CATALOG__={"version":1,"assets":[{"id":"street_lamp","name":"Lampadaire","tags":["ville"],"zones":["trottoir"],"foot":[2,2],"parts":[{"w":2,"d":2,"h":0.4,"x":0,"y":0,"z":0,"color":"Dark Bluish Gray"},{"w":1,"d":1,"h":1.2,"x":0,"y":0.4,"z":0,"color":"Black","repeat":3},{"w":1,"d":4,"h":0.4,"x":0,"y":4.0,"z":1.0,"color":"Black"},{"w":1,"d":1,"h":0.4,"x":0,"y":4.0,"z":2.5,"color":"Yellow"}],"specs":[],"weight":1,"kind":"assembly","created":0},{"id":"trash_bin","name":"Poubelle","tags":["ville"],"zones":["trottoir"],"foot":[2,2],"parts":[{"model":"92926.dat","x":0,"y":0,"z":0,"color":"Dark Green"}],"specs":[],"weight":1,"kind":"assembly","created":0},{"id":"tree","name":"Arbre feuillu","tags":["forêt"],"zones":["sol naturel"],"foot":[6,6],"parts":[{"w":1,"d":1,"h":1.2,"x":0,"y":0,"z":0,"color":"Dark Brown","role":"trunk"},{"w":6,"d":6,"h":0.4,"x":0,"y":0,"z":0,"color":"Bright Green","role":"canopy","level":0},{"w":4,"d":4,"h":0.4,"x":0,"y":0,"z":0,"color":"Green","role":"canopy","level":1},{"w":2,"d":2,"h":0.4,"x":0,"y":0,"z":0,"color":"Bright Green","role":"canopy","level":2}],"specs":[],"weight":6,"kind":"assembly","created":0},{"id":"pine","name":"Conifère","tags":["forêt"],"zones":["sol naturel"],"foot":[6,6],"parts":[{"w":1,"d":1,"h":1.2,"x":0,"y":0,"z":0,"color":"Dark Brown","role":"trunk"},{"w":6,"d":6,"h":0.4,"x":0,"y":0,"z":0,"color":"Dark Green","role":"canopy","level":0},{"w":4,"d":4,"h":0.4,"x":0,"y":0,"z":0,"color":"Dark Green","role":"canopy","level":1},{"w":2,"d":2,"h":0.4,"x":0,"y":0,"z":0,"color":"Dark Green","role":"canopy","level":2}],"specs":[],"weight":2,"kind":"assembly","created":0},{"id":"bush","name":"Buisson","tags":["forêt"],"zones":["sol naturel"],"foot":[4,4],"parts":[{"w":4,"d":4,"h":1.2,"x":0,"y":0,"z":0,"color":"Green"},{"w":2,"d":2,"h":1.2,"x":0,"y":1.2,"z":0,"color":"Bright Green"}],"specs":[],"weight":1,"kind":"assembly","created":0}]};
  let catalog=__DEFAULT_CATALOG__,loading=null,lastSignature='',mounted=false,root=null,localDirty=false,hasLocalOverride=false,captureAssetId=null,statusText='Choisis un asset à éditer ou à capturer.';
  const modelGeometries=new Map(),modelLoading=new Map(),failedModels=new Set();
  const BASE_KEY='brickworld.worldAssets.base.v1';   // empreinte du catalog.json du projet au moment où le catalogue local a été créé
  let projectSig='',refreshTimer=null;
  const hashStr=t=>{let h=5381;for(let i=0;i<t.length;i++)h=((h<<5)+h+t.charCodeAt(i))|0;return String(h>>>0)+':'+t.length;};
  const cleanNumber=n=>{n=Number(n);if(!Number.isFinite(n))return n;if(Math.abs(n)<1e-10)return 0;const rounded=Math.round(n);return Math.abs(n-rounded)<1e-10?rounded:Number(n.toFixed(6));};
  function cleanSpecs(input){if(!Array.isArray(input))return[];const specs=input.map(q=>{if(!q||typeof q.id!=='string'||!/^\d+[a-z0-9]*$/i.test(q.id)||!Number.isInteger(Number(q.color))||Number(q.color)<0||Number(q.color)>0xffffff||!Array.isArray(q.matrix)||q.matrix.length!==16||!q.matrix.every(v=>Number.isFinite(Number(v))))throw new Error('Chaque pièce doit avoir id, couleur RGB et une matrice de 16 nombres.');return{kind:'part',id:String(q.id),color:Number(q.color),matrix:q.matrix.map(cleanNumber)};});if(!specs.length)return specs;const base=new THREE.Matrix4().fromArray(specs[0].matrix),det=base.determinant();if(!Number.isFinite(det)||Math.abs(det)<1e-12)throw new Error('La matrice de la première pièce est invalide.');const inverse=base.clone().invert();for(const q of specs){const m=inverse.clone().multiply(new THREE.Matrix4().fromArray(q.matrix));q.matrix=m.toArray().map(cleanNumber);}return specs;}
  const validAsset=a=>a&&/^[a-z0-9_-]{1,48}$/i.test(a.id||'')&&typeof a.name==='string'&&Array.isArray(a.tags)&&Array.isArray(a.parts)&&a.parts.every(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z)&&typeof p.color==='string'&&(typeof p.model==='string'&&/^[a-z0-9_.-]+\.dat$/i.test(p.model)||['w','d','h'].every(k=>Number.isFinite(p[k]))))&&(!a.specs||Array.isArray(a.specs)&&a.specs.every(q=>q&&typeof q.id==='string'&&Number.isInteger(q.color)&&Array.isArray(q.matrix)&&q.matrix.length===16&&q.matrix.every(Number.isFinite)));
  function slug(name){return String(name||'asset_importe').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9_-]+/g,'_').replace(/^_|_$/g,'').slice(0,48)||'asset_importe';}
  function assemblyToAsset(parsed,template,tags){const name=String(parsed.name||template&&template.name||'Asset importé').slice(0,64),specs=cleanSpecs(parsed.specs||(parsed.spec?[parsed.spec]:[]));if(!specs.length)throw new Error('Cet assemblage ne contient aucune pièce dans specs.');const id=template&&template.id||slug(name);return{...(template||{}),kind:'assembly',id,name,created:Number(parsed.created)||Date.now(),tags:[...(tags||template&&template.tags||['ville'])],zones:[...(template&&template.zones||['trottoir'])],foot:[...(template&&template.foot||[2,2])],parts:[],specs,weight:Number(template&&template.weight)||1};}
  function normalize(data){if(!data||!Array.isArray(data.assets))throw new Error('Le catalogue doit contenir un tableau assets.');const ids=new Set(),assets=[];for(const raw of data.assets){let a=raw;if(a&&a.kind==='assembly'&&(!Array.isArray(a.parts)||!a.id||!Array.isArray(a.tags)))try{a=assemblyToAsset(a,null,a.tags);}catch(e){console.warn('[Assets] assemblage ignoré :',e.message);continue;}if(!validAsset(a)||ids.has(a.id))continue;ids.add(a.id);assets.push({...a,tags:[...new Set(a.tags.map(String))],parts:a.parts.slice(0,600).map(p=>({...p})),specs:a.specs?cleanSpecs(a.specs):[]});}return{version:Number(data.version)||1,assets};}
  function restoreLocalCatalog(){try{const raw=localStorage.getItem(LOCAL_KEY);if(!raw)return false;const restored=normalize(JSON.parse(raw));if(!restored.assets.length)throw new Error('Catalogue local vide ou invalide');catalog=restored;hasLocalOverride=true;localDirty=true;statusText='Catalogue personnel restauré depuis ce navigateur ('+catalog.assets.length+' assets).';console.info('[Assets du monde] catalogue personnel restauré :',catalog.assets.length);return true;}catch(e){console.warn('[Assets du monde] sauvegarde locale illisible :',e.message);statusText='La sauvegarde locale est illisible ; chargement du catalogue du projet.';return false;}}
  function saveCatalog(){try{const raw=JSON.stringify(catalog);localStorage.setItem(LOCAL_KEY,raw);if(projectSig)localStorage.setItem(BASE_KEY,projectSig);hasLocalOverride=true;localDirty=true;statusText='Catalogue sauvegardé dans ce navigateur ('+catalog.assets.length+' assets). Il sera restauré après actualisation.';return true;}catch(e){console.error('[Assets du monde] sauvegarde impossible :',e);statusText='ÉCHEC de sauvegarde : stockage du navigateur indisponible ou saturé. Exporte le catalogue pour ne pas perdre tes modifications.';return false;}}
  const modelKey=(file,library='official',url)=>String(library||'official')+'|'+String(url||('assets/tiles/'+file));
  async function loadModel(file,library='official',url,raw=false){const key=(raw?'raw|':'')+modelKey(file,library,url);if(modelGeometries.has(key))return modelGeometries.get(key);if(modelLoading.has(key))return modelLoading.get(key);const task=(async()=>{if(typeof loadDatModel!=='function'||typeof mergeGeos!=='function')throw new Error('Chargeur LDraw indisponible');const model=await loadDatModel({url:url||'assets/tiles/'+file,file,library});model.rotation.x=Math.PI;model.scale.setScalar(LDRAW_SCALE);model.updateMatrixWorld(true);const parts=[];model.traverse(n=>{if(n.isMesh){const g=n.geometry.clone();g.applyMatrix4(n.matrixWorld);parts.push(g);}});if(!parts.length)throw new Error('Géométrie vide : '+file);const geo=mergeGeos(parts);parts.forEach(g=>g.dispose());geo.computeBoundingBox();if(!raw){const center=geo.boundingBox.getCenter(new THREE.Vector3());geo.translate(-center.x,-geo.boundingBox.min.y,-center.z);geo.computeBoundingBox();}geo.computeBoundingSphere();modelGeometries.set(key,geo);return geo;})();modelLoading.set(key,task);try{return await task;}finally{modelLoading.delete(key);}}
  async function prepareModels(){
    const jobs=[],add=(file,library,url,raw=false)=>{const key=(raw?'raw|':'')+modelKey(file,library,url);if(modelGeometries.has(key)||failedModels.has(key))return;jobs.push(loadModel(file,library,url,raw).catch(e=>{failedModels.add(key);console.warn('[Assets LDraw]',e.message);}));};
    const withFacade=catalog.assets.some(isFacadeAsset)?catalog.assets:[...catalog.assets,builtinFacade()].filter(Boolean);
    for(const a of withFacade){for(const p of a.parts)if(p.model)add(p.model,'official');if(a.specs&&window.BrickBuilder)for(const spec of a.specs){const entry=BrickBuilder.getCatalogEntry(spec.id);if(entry)add(entry.file,entry.library,entry.url,true);}}   // pièces d'assemblage : origine LDraw native, comme le builder
    await Promise.all(jobs);return jobs.length;
  }
  // Un asset de ville dont un modèle n'était pas encore chargé n'apparaissait JAMAIS (le chunk était déjà construit) : on reconstruit le décor une fois les modèles prêts.
  function scheduleRefresh(){if(refreshTimer)return;refreshTimer=setTimeout(async()=>{refreshTimer=null;try{await prepareModels();}catch(_){}if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();},250);}
  async function reload(silent=false,force=false){if(loading)return loading;loading=(async()=>{try{const r=await fetch(ASSET_URL+'?v='+Date.now(),{cache:'no-store'});if(!r.ok)throw new Error('HTTP '+r.status);const raw=await r.text();projectSig=hashStr(raw);
      if(hasLocalOverride&&!force){
        let base=null;try{base=localStorage.getItem(BASE_KEY);}catch(_){}
        if(base===null){try{localStorage.setItem(BASE_KEY,projectSig);}catch(_){}lastSignature=raw;return false;}   // ancienne sauvegarde : on adopte la version actuelle du projet comme référence
        if(base===projectSig){lastSignature=raw;return false;}                                                      // catalog.json inchangé : la sauvegarde locale reste prioritaire
        // catalog.json a été modifié depuis la création de la sauvegarde locale : la sauvegarde masquait silencieusement le nouveau fichier. Le projet reprend la main ; l'ancienne version est gardée.
        try{const old=localStorage.getItem(LOCAL_KEY);if(old)localStorage.setItem(LOCAL_KEY+'.backup',old);localStorage.removeItem(LOCAL_KEY);localStorage.removeItem(BASE_KEY);}catch(_){}
        hasLocalOverride=false;localDirty=false;statusText='catalog.json a changé : le catalogue du projet remplace la sauvegarde du navigateur (copie conservée sous '+LOCAL_KEY+'.backup).';console.warn('[Assets du monde] '+statusText);
      }else if(raw===lastSignature&&!force)return false;
      catalog=normalize(JSON.parse(raw));lastSignature=raw;localDirty=false;failedModels.clear();if(force){try{localStorage.removeItem(LOCAL_KEY);localStorage.removeItem(BASE_KEY);}catch(_){}hasLocalOverride=false;}await prepareModels();if(!silent)console.info('[Assets du monde] catalogue actualisé :',catalog.assets.length);if(mounted)render();if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();return true;}catch(e){if(!silent)console.warn('[Assets du monde]',e.message);return false;}})();try{return await loading;}finally{loading=null;}}
  const byId=id=>catalog.assets.find(a=>a.id===id)||null;
  const colorOf=name=>{if(name==='LIGHT'&&typeof LAMP_ID!=='undefined')return LAMP_ID;if(name==='GLASS'&&typeof GLASS_ID!=='undefined')return GLASS_ID;try{return Palette.hex(name);}catch(_){return 0x777777;}};
  function worldParts(id,x,y,z){const a=byId(id);if(!a)return null;const out=[];for(const p of a.parts){const count=Math.max(1,Math.min(16,Number(p.repeat)||1));for(let k=0;k<count;k++)out.push([p.w,p.d,p.h,x+p.x,y+p.y+k*p.h,z+p.z,colorOf(p.color)]);}return out;}
  function assetParts(a,x,y,z,height,leaf,trunk){if(!a)return null;const out=[],n=Math.max(3,Math.min(14,height||7));for(const p of a.parts){if(p.role==='trunk'){for(let k=0;k<n;k++)out.push([p.w,p.d,p.h,x+p.x,y+p.y+k*p.h,z+p.z,trunk||colorOf(p.color)]);}else if(p.role==='canopy'){const level=Number(p.level)||0;out.push([p.w,p.d,p.h,x+p.x,y+(n+level)*H,z+p.z,leaf&&a.id==='tree'?leaf:colorOf(p.color)]);}else{const count=Math.max(1,Math.min(16,Number(p.repeat)||1));for(let k=0;k<count;k++)out.push([p.w,p.d,p.h,x+p.x,y+p.y+k*p.h,z+p.z,colorOf(p.color)]);}}return out;}
  function treeParts(x,y,z,height,leaf,trunk,id='tree'){return assetParts(byId(id),x,y,z,height,leaf,trunk);}
  function forestParts(x,y,z,height,leaf,trunk,roll){const choices=catalog.assets.filter(a=>a.tags.includes('forêt')&&a.parts.length);if(!choices.length)return null;const total=choices.reduce((n,a)=>n+Math.max(.01,Number(a.weight)||1),0);let pick=Math.max(0,Math.min(.999999,roll||0))*total,a=choices[0];for(const item of choices){pick-=Math.max(.01,Number(item.weight)||1);if(pick<0){a=item;break;}}return assetParts(a,x,y,z,height,leaf,trunk);}
  // ---- Assets de ville : le PLACEMENT est fait par props.js (rues, trottoirs, emplacements alignés sur la trame, sans chevauchement) ----
  // Ici : seulement la définition (cityAsset / cityAssets) et l'émission d'un asset à un emplacement donné (emitCity).
  const facadeWarned=new Set();   // messages déjà affichés (une fois chacun)
  const isFacadeAsset=a=>!!a&&(a.id==='facade'||(a.tags||[]).some(t=>/^fa[cç]ade$/i.test(String(t))));
  const isCityAsset=a=>a&&!isFacadeAsset(a)&&a.tags.includes('ville')&&(a.parts.length||a.specs&&a.specs.length);
  // Mobilier de trottoir de SECOURS. props.js reste le système normal (zones kerb / wall / corner) ; mais s'il n'a encore posé aucun asset du catalogue
  // (appelé APRÈS lui par core.js), on pose ici les assets « ville » de zone « trottoir » : lampadaires tous les 16 tenons, poubelles entre deux,
  // à 2 cases de la chaussée (derrière la bordure), face à la route, sur la dalle du trottoir. Dès que props.js pose quelque chose, ce repli se tait.
  function cityDecor(env,cx,cz,tier,put){
    if(externalEmits>0||tier>1||!env||typeof env.sidewalkInfo!=='function'||typeof put!=='function')return;
    const items=catalog.assets.filter(a=>isCityAsset(a)&&(a.zones||[]).includes('trottoir')).map(cityView);
    if(!items.length)return;
    if(!facadeWarned.has('fallback')){facadeWarned.add('fallback');console.warn('[Assets de ville] props.js n’a posé aucun mobilier : repli sur le placement de world-assets.js.');}
    const lamps=items.filter(v=>/lamp|lumi|light|eclair/i.test(v.id)),others=items.filter(v=>!lamps.includes(v));
    const pick=(list,r)=>{if(!list.length)return null;const tot=list.reduce((n,v)=>n+v.weight,0);let t=Math.min(.999999,r)*tot;for(const v of list){t-=v.weight;if(t<0)return v;}return list[list.length-1];};
    const CS=env.CS,x0=cx*CS,z0=cz*CS,baseY=env.walk*env.P;
    for(let iz=z0;iz<z0+CS;iz+=2)for(let ix=x0;ix<x0+CS;ix+=2){
      const i0=env.sidewalkInfo(ix,iz);
      if(!i0||i0.axis==='corner'||i0.dist<2||i0.dist>3)continue;
      const m=((i0.along%16)+16)%16;
      let view=null;
      if(m===4)view=pick(lamps.length?lamps:others,env.hash(ix,iz,3301));
      else if(m===12&&env.hash(ix,iz,3302)<.6)view=pick(others.length?others:lamps,env.hash(ix,iz,3303));
      if(!view||view.foot[0]!==2||view.foot[1]!==2)continue;
      let ok=env.sidewalk(ix,iz);
      for(const [dx,dz] of [[1,0],[0,1],[1,1]]){if(!ok)break;const q=env.sidewalkInfo(ix+dx,iz+dz);ok=!!q&&q.axis===i0.axis&&q.side===i0.side&&q.dist>=2&&q.dist<=3&&env.sidewalk(ix+dx,iz+dz);}
      if(!ok)continue;
      const f=i0.axis==='z'?(i0.side<0?3:1):(i0.side<0?0:2);   // l'avant de l'asset regarde la chaussée
      try{emitCityInner(view,ix-env.HALF,iz-env.HALF,f,baseY,tier,put,env);}catch(e){console.error('[Mobilier de trottoir]',view.id,e);}
    }
  }
  const footOf=a=>{const f=Array.isArray(a.foot)?a.foot:[2,2];return[Math.max(1,Math.round(Number(f[0])||2)),Math.max(1,Math.round(Number(f[1])||2))];};
  const cityView=a=>({id:a.id,name:a.name,foot:footOf(a),weight:Math.max(.05,Number(a.weight)||1),asset:a});
  function cityAsset(id){const a=byId(id);return isCityAsset(a)?cityView(a):null;}
  function cityAssets(){return catalog.assets.filter(isCityAsset).map(cityView);}
  // Rotation de f quarts de tour (même convention que props.js : la face avant +z passe vers -x à f=1)
  function rotRect(x,z,w,d,W,D,k){for(let i=0;i<k;i++){const nx=D-(z+d),nz=x,nw=d,nd=w;x=nx;z=nz;w=nw;d=nd;const t=W;W=D;D=t;}return[x,z,w,d];}
  function rotXZ(x,z,k){for(let i=0;i<k;i++){const nx=-z;z=x;x=nx;}return[x,z];}
  // (X,Z) = coin nord-ouest, en coordonnées monde, de l'empreinte DÉJÀ tournée ; le point d'ancrage de l'asset est le centre de l'empreinte.
  // Les pièces sont recalées sur la grille des tenons relativement au coin de l'empreinte : une base 2x2 et un mât 1x1 restent alignés
  // sur les tuiles du trottoir quelle que soit la façon dont x / z ont été écrits dans le JSON.
  function emitCityInner(view,X,Z,f,baseY,tier,put,env){
    const asset=view.asset||view,[fw,fd]=footOf(asset),k=((f|0)%4+4)%4,rw=k&1?fd:fw,rd=k&1?fw:fd,cx=X+rw/2,cz=Z+rd/2,P=env.P,H=env.H;
    const snapH=h=>Math.abs(h-P)<1e-6?P:Math.abs(h-H)<1e-6?H:h;
    let pending=false;
    if(asset.specs&&asset.specs.length&&window.BrickBuilder&&window.BrickWorldAddMesh){
      if(tier>0)return;   // assemblages LDraw : seulement autour du joueur
      const geos=[];let ok=true;
      for(const q of asset.specs){
        const e=BrickBuilder.getCatalogEntry(q.id),key=e&&('raw|'+modelKey(e.file,e.library,e.url));
        if(!e||failedModels.has(key)){ok=false;break;}
        const g=modelGeometries.get(key);if(!g){ok=false;pending=true;break;}
        geos.push([g,q]);
      }
      if(ok){
        // Les pièces gardent l'origine LDraw native et les matrices relatives du builder (aucun recentrage par pièce) : les coordonnées
        // sont donc exactement celles de la construction. Seul l'ensemble est posé : sa pièce la plus basse touche le sol (baseY).
        const rot=new THREE.Matrix4().makeRotationY(-k*Math.PI/2),box=new THREE.Box3(),meshes=[];
        for(const [g,q] of geos){const geo=g.clone();geo.applyMatrix4(new THREE.Matrix4().fromArray(q.matrix).premultiply(rot));geo.computeBoundingBox();geo.computeBoundingSphere();box.union(geo.boundingBox);meshes.push([geo,q]);}
        const lift=box.isEmpty()?0:-box.min.y;
        for(const [geo,q] of meshes){
          const mesh=new THREE.Mesh(geo,richChunkMat(q.color));mesh.castShadow=mesh.receiveShadow=tier===0;
          // même étiquetage que les pièces posées par le builder : pipette et outils de sélection y lisent id et couleur
          mesh.userData.partPlacement=true;mesh.userData.partId=q.id;mesh.userData.partColor=q.color;mesh.userData.worldAsset=asset.id;
          BrickWorldAddMesh(mesh,cx,baseY+lift,cz);
          if(window.BrickWorldAddCollider){const b=geo.boundingBox,sz=b.getSize(new THREE.Vector3()),ce=b.getCenter(new THREE.Vector3());if(sz.x>.05&&sz.z>.05)BrickWorldAddCollider(sz.x,sz.z,sz.y,cx+ce.x,baseY+lift+b.min.y,cz+ce.z,q.color);}   // une boîte par pièce (couleur incluse)
        }
        return;
      }
      if(pending)scheduleRefresh();
      if(!asset.parts.length)return;
    }
    for(const p of asset.parts){
      if(p.model){
        const key=modelKey(p.model,'official'),g=modelGeometries.get(key);
        if(!g){if(!failedModels.has(key))scheduleRefresh();continue;}
        if(tier>0||!window.BrickWorldAddMesh)continue;
        const geo=g.clone();if(k)geo.rotateY(-k*Math.PI/2);geo.computeBoundingBox();geo.computeBoundingSphere();
        const o=rotXZ(p.x,p.z,k),mesh=new THREE.Mesh(geo,richChunkMat(colorOf(p.color)));mesh.castShadow=mesh.receiveShadow=true;
        BrickWorldAddMesh(mesh,cx+o[0],baseY+p.y,cz+o[1]);
        const sz=geo.boundingBox.getSize(new THREE.Vector3());
        if(window.BrickWorldAddCollider)BrickWorldAddCollider(Math.max(.5,sz.x),Math.max(.5,sz.z),sz.y,cx+o[0],baseY+p.y,cz+o[1]);
        continue;
      }
      const h=snapH(p.h),count=Math.max(1,Math.min(16,Number(p.repeat)||1));
      const gx=Math.round(p.x-p.w/2+fw/2),gz=Math.round(p.z-p.d/2+fd/2);   // coin de la pièce sur la grille, relatif au coin de l'empreinte non tournée
      const r=rotRect(gx,gz,p.w,p.d,fw,fd,k),pw=r[2],pd=r[3];
      if(!env.has(pw,pd,h)){if(!failedModels.has('missing:'+pw+'x'+pd+'x'+h)){failedModels.add('missing:'+pw+'x'+pd+'x'+h);console.warn('[Assets de ville] pièce '+pw+'x'+pd+'x'+h+' absente de assets/tiles : élément ignoré ('+asset.id+').');}continue;}
      for(let n=0;n<count;n++)put(pw,pd,h,X+r[0]+pw/2,baseY+p.y+n*h,Z+r[1]+pd/2,colorOf(p.color));
    }
  }
  // Façade du projet (Façade.json) : utilisée tant que le catalogue ne contient pas d'asset « facade » / tag « façade ». Matrices du builder : cleanSpecs() les rend relatives à la première pièce.
  const FACADE_RAW=[["3004",9868950,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,114.0,4.4,-96.5,1.0]],["98283",12288090,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,114.0,5.6,-96.5,1.0]],["35480",11362624,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,114.0,6.0,-96.5,1.0]],["98283",12288090,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,114.0,7.2,-96.5,1.0]],["98283",12288090,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,114.0,8.4,-96.5,1.0]],["35480",11362624,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,114.0,8.8,-96.5,1.0]],["98283",12288090,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,114.0,10.0,-96.5,1.0]],["98283",12288090,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,114.0,11.2,-96.5,1.0]],["35480",11362624,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,114.0,11.6,-96.5,1.0]],["12939",12288090,[1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,1.0,0.0,117.0,14.0,-96.5,1.0]],["35480",11362624,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,120.0,11.6,-96.5,1.0]],["98283",12288090,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,120.0,11.2,-96.5,1.0]],["98283",12288090,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,120.0,10.0,-96.5,1.0]],["35480",11362624,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,120.0,8.8,-96.5,1.0]],["98283",12288090,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,120.0,8.4,-96.5,1.0]],["98283",12288090,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,120.0,7.2,-96.5,1.0]],["35480",11362624,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,120.0,6.0,-96.5,1.0]],["98283",12288090,[-1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,-1.0,0.0,120.0,5.6,-96.5,1.0]],["3004",9868950,[1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,1.0,0.0,120.0,4.4,-96.5,1.0]],["12939",12288090,[1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,1.0,0.0,123.0,14.0,-96.5,1.0]],["12939",12288090,[1.0,0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0,0.0,1.0,0.0,111.0,14.0,-96.5,1.0]]];
  let facadeBuiltin=null;
  function builtinFacade(){if(facadeBuiltin)return facadeBuiltin;try{return facadeBuiltin={kind:'assembly',id:'facade',name:'Façade',tags:['façade'],zones:['mur'],foot:[6,1],parts:[],weight:1,created:0,specs:cleanSpecs(FACADE_RAW.map(r=>({kind:'part',id:r[0],color:r[1],matrix:r[2]})))};}catch(e){console.warn('[Façades] façade intégrée invalide :',e.message);return null;}}
  const facadeWarn=(k,msg)=>{if(!facadeWarned.has(k)){facadeWarned.add(k);console.warn('[Façades] '+msg);}};
  // ---- Façades répétées ----
  // L'assemblage « façade » (id « facade » ou tag « façade ») décrit UN module : deux piliers (colonnes) et l'arche qui les relie, plus les arches de
  // raccord débordant de chaque côté. Un mur est fait de plusieurs modules mis bout à bout : les piliers sont partagés tous les « pas » tenons et
  // chaque arche relie deux piliers voisins. Les arches de raccord (hors de l'intervalle entre les deux piliers) ne servent donc qu'à montrer
  // la connexion : elles sont omises, ce qui supprime automatiquement l'arche « vers le vide » aux deux extrémités d'un mur.
  // Les matrices des specs sont relatives à la première pièce (cf. cleanSpecs) ; la face avant du module est le côté -z de ce repère.
  function facadeModel(){
    const a=catalog.assets.find(isFacadeAsset)||builtinFacade();
    if(!a||!a.specs||!a.specs.length)return null;
    if(!window.BrickBuilder||typeof mergeGeos!=='function'){facadeWarn('dep','BrickBuilder ou mergeGeos indisponible : pas de façades.');return null;}
    const items=[];let pending=false;
    for(const q of a.specs){
      const e=BrickBuilder.getCatalogEntry(q.id);if(!e){facadeWarn('e'+q.id,'pièce '+q.id+' absente du catalogue du constructeur : pas de façades.');return null;}
      const key='raw|'+modelKey(e.file,e.library,e.url);
      if(failedModels.has(key)){facadeWarn('f'+q.id,'modèle '+q.id+' non chargé : pas de façades.');return null;}
      const g=modelGeometries.get(key);if(!g){pending=true;continue;}
      const mat=new THREE.Matrix4().fromArray(q.matrix),box=g.boundingBox.clone().applyMatrix4(mat);
      items.push({g,q,mat,box,x:mat.elements[12],y:mat.elements[13]});
    }
    if(pending){scheduleRefresh();return null;}
    const minY=Math.min(...items.map(i=>i.box.min.y)),top=Math.max(...items.map(i=>i.box.max.y));
    const baseXs=[...new Set(items.filter(i=>Math.abs(i.box.min.y-minY)<.05).map(i=>Math.round(i.x*100)/100))].sort((p,q)=>p-q);
    if(baseXs.length<2)return null;
    const left=baseXs[0],pitch=baseXs[baseXs.length-1]-left;
    if(!(pitch>=2))return null;
    const col=[],span=[];
    for(const it of items){
      const dx=it.x-left;
      if(Math.abs(dx)<.05)col.push(it);                 // pilier de gauche : répété à chaque pas
      else if(dx>.05&&dx<pitch-.05)span.push(it);       // arche entre les deux piliers : répétée à chaque travée
      // pilier de droite (doublon du suivant) et arches de raccord : omis
    }
    const colTop=Math.max(...col.map(i=>i.box.max.y));
    return{col,span,left,pitch,minY,height:top-minY,colHeight:colTop-minY};
  }
  // Pose les façades sur les murs extérieurs d'un lot (cases) : un module tous les `pitch` tenons, sauf sur le mur de la porte et pour les bâtiments trop bas.
  function emitFacades(lot,env,tier){
    if(tier>0||!lot||!window.BrickWorldAddMesh)return;
    const m0=facadeModel();if(!m0)return;
    // Bâtiment plus bas que la façade : on ne garde que les pièces qui tiennent sous le toit (piliers seuls pour une maison basse, sans les arches).
    const maxY=lot.courses*env.H+1e-6,fit=it=>it.box.max.y-m0.minY<=maxY;
    const col=m0.col.filter(fit);if(!col.length)return;
    const m={...m0,col,span:m0.span.filter(fit),colHeight:Math.max(...col.map(i=>i.box.max.y))-m0.minY};
    const doorN=!lot.doorSouth,doorS=!!lot.doorSouth;
    const {x0,z0,w,d}=lot,HALF=env.HALF;
    // k : quarts de tour (avant +z → vers l'extérieur du mur) ; ax/az : direction du mur ; (px,pz) : début de la plage ; len : longueur ; (ox,oz) : décalage vers l'extérieur
    const walls=[
      {k:0,skip:doorS,ax:1,az:0,px:x0,pz:z0+d+.5,len:w},
      {k:2,skip:doorN,ax:1,az:0,px:x0,pz:z0-.5,len:w},
      {k:1,skip:false,ax:0,az:1,px:x0-.5,pz:z0,len:d},
      {k:3,skip:false,ax:0,az:1,px:x0+w+.5,pz:z0,len:d}
    ];
    const groups=new Map();
    const add=(it,M)=>{const g=it.g.clone();g.applyMatrix4(M);let l=groups.get(it.q.color);if(!l)groups.set(it.q.color,l=[]);l.push(g);};
    const colliders=[];
    for(const W of walls){
      if(W.skip)continue;
      const n=Math.floor((W.len-2)/m.pitch);if(n<1)continue;
      const off=Math.floor((W.len-2-n*m.pitch)/2);
      const kk=(W.k+2)%4,rot=new THREE.Matrix4().makeRotationY(-kk*Math.PI/2);
      const dirX=new THREE.Vector3(1,0,0).applyMatrix4(rot),sgn=(dirX.x*W.ax+dirX.z*W.az)>0?1:-1;
      // centre du premier pilier : du côté d'où part l'axe local +x
      const start=sgn>0?1+off:W.len-1-off;
      const sx=W.px+(W.ax?start:0),sz=W.pz+(W.az?start:0);
      const place=(it,i)=>{
        const M=new THREE.Matrix4().makeTranslation(sx-HALF,env.base,sz-HALF).multiply(rot)
          .multiply(new THREE.Matrix4().makeTranslation(i*m.pitch,-m.minY,0))
          .multiply(new THREE.Matrix4().makeTranslation(-m.left,0,0)).multiply(it.mat);
        add(it,M);
      };
      for(let i=0;i<=n;i++){
        m.col.forEach(it=>place(it,i));
        const wx=sx+(W.ax?sgn*i*m.pitch:0),wz=sz+(W.az?sgn*i*m.pitch:0);
        colliders.push([W.ax?2:1,W.az?2:1,m.colHeight,wx-HALF,env.base,wz-HALF,m.col[0].q.color]);
      }
      for(let i=0;i<n;i++)m.span.forEach(it=>place(it,i));
    }
    for(const [color,list] of groups){
      const geo=mergeGeos(list);list.forEach(g=>g.dispose());geo.computeBoundingBox();geo.computeBoundingSphere();
      const mesh=new THREE.Mesh(geo,richChunkMat(color));mesh.castShadow=mesh.receiveShadow=true;mesh.userData.partPlacement=true;mesh.userData.partId='facade';mesh.userData.partColor=color;mesh.userData.worldAsset='facade';BrickWorldAddMesh(mesh,0,0,0);
    }
    if(window.BrickWorldAddCollider)for(const c of colliders)BrickWorldAddCollider(...c);
  }
  let externalEmits=0;   // nombre de poses demandées par props.js : à 0, props.js ne pose rien et cityDecor() prend le relais
  function emitCity(view,X,Z,f,baseY,tier,put,env){
    externalEmits++;
    try{return emitCityInner(view,X,Z,f,baseY,tier,put,env);}
    catch(e){const id=view&&(view.id||view.asset&&view.asset.id);if(!facadeWarned.has('emit'+id)){facadeWarned.add('emit'+id);console.error('[Assets de ville] pose impossible :',id,e);}}   // une erreur d'un asset ne doit plus faire perdre tout le décor du chunk
  }
  function exportJSON(data,name){const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=(name||'world-assets')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
  function importJSON(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>{try{const parsed=JSON.parse(r.result);let source=parsed;if(parsed&&parsed.kind==='assembly'){const defaultTags=(prompt('Tags de spawn (ville, forêt, ou autre) :','ville')||'ville').split(',').map(x=>x.trim()).filter(Boolean);source={version:1,assets:[assemblyToAsset(parsed,null,defaultTags)]};}else if(parsed&&parsed.id&&Array.isArray(parsed.parts))source={version:1,assets:[parsed]};const next=normalize(source);if(!next.assets.length)throw new Error('Aucun asset valide trouvé.');const previous=catalog;catalog=next;lastSignature='';if(!saveCatalog()){catalog=previous;throw new Error(statusText);}prepareModels().then(()=>{render();if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();});resolve(next);}catch(e){reject(e);}};r.onerror=()=>reject(r.error||new Error('Lecture impossible'));r.readAsText(file);});}
  function useAssembly(asset){if(!asset.specs||!asset.specs.length){statusText='Aucune construction enregistrée dans '+asset.name+'.';render();return;}if(typeof window.setBuildMode==='function')window.setBuildMode(true);BrickBuilder.prepareAssembly(asset.specs).then(ok=>{statusText=ok?'Assemblage prêt : déplace le curseur puis clique pour le poser.':'Import impossible : vérifie les pièces et matrices de cet asset.';render();}).catch(e=>{statusText='Erreur d’import : '+e.message;render();});}
  function captureAssembly(asset){captureAssetId=asset.id;statusText='Clique sur une pièce construite dans le monde pour enregistrer son assemblage dans « '+asset.name+' ».';render();}
  function onCapturePick(e){if(!captureAssetId||!renderer||e.button!==0||e.target!==renderer.domElement)return;e.preventDefault();e.stopPropagation();const rc=new THREE.Raycaster(),mouse=new THREE.Vector2(e.clientX/innerWidth*2-1,-(e.clientY/innerHeight)*2+1);rc.setFromCamera(mouse,cam);const roots=BrickBuilder.getPlacedObjects(),hit=rc.intersectObjects(roots,true)[0];if(!hit){statusText='Aucune construction détectée. Réessaie sur une brique posée.';render();return;}let object=hit.object;while(object&&!object.userData.partPlacement)object=object.parent;if(!object){statusText='Cette pièce ne fait pas partie d’un assemblage éditable.';render();return;}const members=BrickBuilder.getConnectedParts(object),unique=[...new Set((members&&members.length?members:[object]).filter(o=>o&&o.userData&&o.userData.partId))];if(!unique.length){statusText='Aucune pièce valide dans cet assemblage.';render();return;}scene.updateMatrixWorld(true);const specs=unique.map(o=>{o.updateWorldMatrix(true,false);return{kind:'part',id:o.userData.partId,color:o.userData.partColor==null?0xffffff:o.userData.partColor,matrix:o.matrixWorld.toArray()};});const base=new THREE.Matrix4().fromArray(specs[0].matrix).invert();specs.forEach(q=>{q.matrix=base.clone().multiply(new THREE.Matrix4().fromArray(q.matrix)).toArray();});const asset=byId(captureAssetId);if(asset){const previous=asset.specs;asset.specs=specs;if(!saveCatalog()){asset.specs=previous;}}captureAssetId=null;prepareModels().then(()=>{render();if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();});}
  function render(){if(!root)return;root.textContent='';const title=document.createElement('h3');title.textContent='Assets du monde';root.append(title);const note=document.createElement('p');note.textContent='Les modifications sont sauvegardées dans ce navigateur et restaurées après actualisation. Pour les transférer dans le projet ou sur un autre appareil, exporte le catalogue puis remplace assets/world-assets/catalog.json.';root.append(note);const status=document.createElement('p');status.className='library-status';status.textContent=statusText;root.append(status);const actions=document.createElement('div');actions.className='library-actions';root.append(actions);const btn=(label,fn)=>{const b=document.createElement('button');b.type='button';b.className='library-button secondary';b.textContent=label;b.onclick=fn;actions.append(b);};btn('Exporter le catalogue',()=>exportJSON(catalog,'world-assets-catalog'));btn('Importer un catalogue',()=>{const i=document.createElement('input');i.type='file';i.accept='.json,application/json';i.onchange=()=>i.files[0]&&importJSON(i.files[0]).catch(e=>alert('Catalogue invalide : '+e.message));i.click();});btn('Recharger le catalogue du projet',()=>{if(confirm('Remplacer le catalogue personnel de ce navigateur par le fichier catalog.json du projet ? Cette action effacera la sauvegarde locale.'))reload(false,true);});btn('Nouvel asset',()=>editAsset({id:'nouvel_asset',name:'Nouvel asset',tags:['ville'],zones:['trottoir'],foot:[2,2],parts:[{w:2,d:2,h:0.4,x:0,y:0,z:0,color:'Dark Bluish Gray'}],specs:[]}));const list=document.createElement('div');list.className='library-list';root.append(list);catalog.assets.forEach(a=>{const row=document.createElement('article');row.className='library-row';const info=document.createElement('div');info.className='library-info';const name=document.createElement('strong');name.textContent=a.name;const meta=document.createElement('small');meta.textContent='Tags : '+a.tags.join(', ')+' · '+a.parts.length+' éléments simples · '+(a.specs||[]).length+' briques LDraw';info.append(name,meta);row.append(info);const exp=document.createElement('button');exp.className='library-button secondary';exp.textContent='Exporter';exp.onclick=()=>exportJSON({version:1,assets:[a]},a.id);row.append(exp);const edit=document.createElement('button');edit.className='library-button primary';edit.textContent='Éditer JSON';edit.onclick=()=>editAsset(a);row.append(edit);const capture=document.createElement('button');capture.className='library-button secondary';capture.textContent='Capturer une construction';capture.onclick=()=>captureAssembly(a);row.append(capture);if(a.specs&&a.specs.length){const use=document.createElement('button');use.className='library-button primary';use.textContent='Utiliser';use.onclick=()=>useAssembly(a);row.append(use);}list.append(row);});}
  function editAsset(asset){const editor=document.createElement('div');editor.className='world-asset-editor';const ta=document.createElement('textarea');ta.value=JSON.stringify(asset,null,2);ta.rows=22;ta.spellcheck=false;ta.placeholder='Colle ici un asset ou un export de construction (kind: assembly, specs: [...]).';editor.append(ta);const actions=document.createElement('div');actions.className='library-actions';const rewrite=document.createElement('button');rewrite.className='library-button secondary';rewrite.textContent='Lire et réécrire proprement';rewrite.onclick=()=>{try{const parsed=JSON.parse(ta.value);let a;if(parsed&&parsed.kind==='assembly')a=assemblyToAsset(parsed,asset,asset.tags);else if(parsed&&parsed.id&&Array.isArray(parsed.parts))a={...parsed,specs:parsed.specs?cleanSpecs(parsed.specs):[]};else if(parsed&&Array.isArray(parsed.specs))a=assemblyToAsset({...parsed,kind:'assembly'},asset,asset.tags);else throw new Error('Format non reconnu : colle un export assembly avec specs, ou un asset complet.');if(!validAsset(a))throw new Error('Asset invalide : vérifie id, name, tags, parts et specs.');ta.value=JSON.stringify(a,null,2);statusText='Format reconnu : '+(a.specs||[]).length+' briques LDraw. Les matrices ont été recentrées et nettoyées. Clique sur « Appliquer » pour enregistrer.';const status=root.querySelector('.library-status');if(status)status.textContent=statusText;}catch(e){alert('Lecture impossible : '+e.message);}};actions.append(rewrite);const save=document.createElement('button');save.className='library-button primary';save.textContent='Appliquer les modifications';save.onclick=()=>{try{let a=JSON.parse(ta.value);if(a&&a.kind==='assembly')a=assemblyToAsset(a,asset,asset.tags);else if(a&&Array.isArray(a.specs))a={...a,specs:cleanSpecs(a.specs)};if(!validAsset(a))throw new Error('id, name, tags et parts sont requis. Pour un export brut, utilise « Lire et réécrire proprement ».');ta.value=JSON.stringify(a,null,2);const i=catalog.assets.findIndex(x=>x.id===asset.id),previous=i<0?null:catalog.assets[i];if(i<0)catalog.assets.push(a);else catalog.assets[i]=a;if(!saveCatalog()){if(i<0)catalog.assets.pop();else catalog.assets[i]=previous;throw new Error(statusText);}statusText='Asset « '+a.name+' » enregistré durablement avec '+(a.specs||[]).length+' briques LDraw.';prepareModels().then(()=>{render();if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();});}catch(e){alert('Asset invalide : '+e.message);}};actions.append(save);editor.append(actions);root.append(editor);}
  function mount(host){if(!host||mounted)return;mounted=true;root=document.createElement('section');root.className='world-assets-tools';host.append(root);render();if(renderer&&renderer.domElement)renderer.domElement.addEventListener('pointerup',onCapturePick,true);}
  window.BrickWorldAssets=Object.freeze({reload,worldParts,treeParts,forestParts,cityDecor,cityAsset,cityAssets,emitCity,emitFacades,mount,get catalog(){return catalog;},exportJSON});restoreLocalCatalog();prepareModels();reload(true);setInterval(()=>reload(true),4000);
})();
