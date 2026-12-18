// Assets du monde : catalogue JSON éditable, tags de spawn et outils développeur.
(()=>{
  'use strict';
  const ASSET_URL='assets/world-assets/catalog.json';
  const LOCAL_KEY='brickworld.worldAssets.catalog.v1';
  const __DEFAULT_CATALOG__={"version":1,"assets":[{"id":"street_lamp","name":"Lampadaire","tags":["ville"],"zones":["trottoir"],"foot":[2,2],"parts":[{"w":2,"d":2,"h":0.4,"x":0,"y":0,"z":0,"color":"Dark Bluish Gray"},{"w":1,"d":1,"h":1.2,"x":0,"y":0.4,"z":0,"color":"Black","repeat":3},{"w":1,"d":4,"h":0.4,"x":0,"y":4.0,"z":1.0,"color":"Black"},{"w":1,"d":1,"h":0.4,"x":0,"y":4.0,"z":2.5,"color":"Yellow"}],"specs":[],"weight":1,"kind":"assembly","created":0},{"id":"trash_bin","name":"Poubelle","tags":["ville"],"zones":["trottoir"],"foot":[2,2],"parts":[{"model":"92926.dat","x":0,"y":0,"z":0,"color":"Dark Green"}],"specs":[],"weight":1,"kind":"assembly","created":0},{"id":"tree","name":"Arbre feuillu","tags":["forêt"],"zones":["sol naturel"],"foot":[6,6],"parts":[{"w":1,"d":1,"h":1.2,"x":0,"y":0,"z":0,"color":"Dark Brown","role":"trunk"},{"w":6,"d":6,"h":0.4,"x":0,"y":0,"z":0,"color":"Bright Green","role":"canopy","level":0},{"w":4,"d":4,"h":0.4,"x":0,"y":0,"z":0,"color":"Green","role":"canopy","level":1},{"w":2,"d":2,"h":0.4,"x":0,"y":0,"z":0,"color":"Bright Green","role":"canopy","level":2}],"specs":[],"weight":6,"kind":"assembly","created":0},{"id":"pine","name":"Conifère","tags":["forêt"],"zones":["sol naturel"],"foot":[6,6],"parts":[{"w":1,"d":1,"h":1.2,"x":0,"y":0,"z":0,"color":"Dark Brown","role":"trunk"},{"w":6,"d":6,"h":0.4,"x":0,"y":0,"z":0,"color":"Dark Green","role":"canopy","level":0},{"w":4,"d":4,"h":0.4,"x":0,"y":0,"z":0,"color":"Dark Green","role":"canopy","level":1},{"w":2,"d":2,"h":0.4,"x":0,"y":0,"z":0,"color":"Dark Green","role":"canopy","level":2}],"specs":[],"weight":2,"kind":"assembly","created":0},{"id":"bush","name":"Buisson","tags":["forêt"],"zones":["sol naturel"],"foot":[4,4],"parts":[{"w":4,"d":4,"h":1.2,"x":0,"y":0,"z":0,"color":"Green"},{"w":2,"d":2,"h":1.2,"x":0,"y":1.2,"z":0,"color":"Bright Green"}],"specs":[],"weight":1,"kind":"assembly","created":0},{"id":"furniture_bed","name":"Lit","tags":["meuble"],"zones":["intérieur"],"foot":[4,6],"parts":[{"w":4,"d":6,"h":1.2,"x":0.0,"y":0,"z":0.0,"color":"@wood"},{"w":4,"d":1,"h":1.2,"x":0.0,"y":1.2,"z":-2.5,"color":"@wood","repeat":2},{"w":4,"d":5,"h":0.4,"x":0.0,"y":1.2,"z":0.5,"color":"@fabric"},{"w":4,"d":1,"h":0.4,"x":0.0,"y":1.6,"z":-1.5,"color":"White"}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":true,"free":false,"rooms":{"bedroom":[1]}}},{"id":"furniture_wardrobe","name":"Armoire","tags":["meuble"],"zones":["intérieur"],"foot":[4,2],"parts":[{"w":4,"d":2,"h":1.2,"x":0.0,"y":0,"z":0.0,"color":"@wood","repeat":5}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":true,"free":false,"rooms":{"bedroom":[2]}}},{"id":"furniture_sofa","name":"Canapé","tags":["meuble"],"zones":["intérieur"],"foot":[6,2],"parts":[{"w":6,"d":2,"h":1.2,"x":0.0,"y":0,"z":0.0,"color":"@fabric"},{"w":6,"d":1,"h":1.2,"x":0.0,"y":1.2,"z":-0.5,"color":"@fabric"},{"w":1,"d":1,"h":1.2,"x":-2.5,"y":1.2,"z":0.5,"color":"@fabric"},{"w":1,"d":1,"h":1.2,"x":2.5,"y":1.2,"z":0.5,"color":"@fabric"}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":false,"free":false,"rooms":{"living":[1],"study":[4]}}},{"id":"furniture_tv","name":"Meuble TV","tags":["meuble"],"zones":["intérieur"],"foot":[4,1],"parts":[{"w":4,"d":1,"h":1.2,"x":0.0,"y":0,"z":0.0,"color":"@wood"},{"w":4,"d":1,"h":1.2,"x":0.0,"y":1.2,"z":0.0,"color":"Black","repeat":2}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":true,"free":false,"rooms":{"living":[3]}}},{"id":"furniture_bookcase","name":"Bibliothèque","tags":["meuble"],"zones":["intérieur"],"foot":[6,1],"parts":[{"w":2,"d":1,"h":1.2,"x":-2.0,"y":0.0,"z":0.0,"color":"@books"},{"w":1,"d":1,"h":1.2,"x":-0.5,"y":0.0,"z":0.0,"color":"@books"},{"w":3,"d":1,"h":1.2,"x":1.5,"y":0.0,"z":0.0,"color":"@books"},{"w":1,"d":1,"h":1.2,"x":-2.5,"y":1.2,"z":0.0,"color":"@books"},{"w":2,"d":1,"h":1.2,"x":-1.0,"y":1.2,"z":0.0,"color":"@books"},{"w":1,"d":1,"h":1.2,"x":0.5,"y":1.2,"z":0.0,"color":"@books"},{"w":2,"d":1,"h":1.2,"x":2.0,"y":1.2,"z":0.0,"color":"@books"},{"w":3,"d":1,"h":1.2,"x":-1.5,"y":2.4,"z":0.0,"color":"@books"},{"w":1,"d":1,"h":1.2,"x":0.5,"y":2.4,"z":0.0,"color":"@books"},{"w":2,"d":1,"h":1.2,"x":2.0,"y":2.4,"z":0.0,"color":"@books"},{"w":1,"d":1,"h":1.2,"x":-2.5,"y":3.6,"z":0.0,"color":"@books"},{"w":1,"d":1,"h":1.2,"x":-1.5,"y":3.6,"z":0.0,"color":"@books"},{"w":2,"d":1,"h":1.2,"x":0.0,"y":3.6,"z":0.0,"color":"@books"},{"w":2,"d":1,"h":1.2,"x":2.0,"y":3.6,"z":0.0,"color":"@books"},{"w":2,"d":1,"h":1.2,"x":-2.0,"y":4.8,"z":0.0,"color":"@books"},{"w":2,"d":1,"h":1.2,"x":0.0,"y":4.8,"z":0.0,"color":"@books"},{"w":2,"d":1,"h":1.2,"x":2.0,"y":4.8,"z":0.0,"color":"@books"}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":true,"free":false,"rooms":{"living":[4],"bedroom":[5],"study":[2,3]}}},{"id":"furniture_plant","name":"Plante d’intérieur","tags":["meuble"],"zones":["intérieur"],"foot":[1,1],"parts":[{"w":1,"d":1,"h":1.2,"x":0.0,"y":0,"z":0.0,"color":"@wood"},{"w":1,"d":1,"h":1.2,"x":0.0,"y":1.2,"z":0.0,"color":"Green","repeat":2}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":true,"free":false,"rooms":{"living":[5,6],"kitchen":[5],"bedroom":[4],"study":[5],"bath":[4]}}},{"id":"furniture_desk","name":"Bureau et chaise","tags":["meuble"],"zones":["intérieur"],"foot":[4,4],"parts":[{"w":1,"d":1,"h":1.2,"x":-1.5,"y":0,"z":-1.5,"color":"@wood","repeat":2},{"w":1,"d":1,"h":1.2,"x":1.5,"y":0,"z":-1.5,"color":"@wood","repeat":2},{"w":1,"d":1,"h":1.2,"x":-1.5,"y":0,"z":-0.5,"color":"@wood","repeat":2},{"w":1,"d":1,"h":1.2,"x":1.5,"y":0,"z":-0.5,"color":"@wood","repeat":2},{"w":4,"d":2,"h":0.4,"x":0.0,"y":2.4,"z":-1.0,"color":"@wood"},{"w":2,"d":1,"h":1.2,"x":0.0,"y":0,"z":0.5,"color":"@fabric"},{"w":2,"d":1,"h":1.2,"x":0.0,"y":0,"z":1.5,"color":"@fabric","repeat":2}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":false,"free":false,"rooms":{"bedroom":[3],"study":[1]}}},{"id":"furniture_rug","name":"Tapis et table basse","tags":["meuble"],"zones":["intérieur"],"foot":[6,4],"parts":[{"w":6,"d":4,"h":0.4,"x":0.0,"y":0,"z":0.0,"color":"@fabric","tile":true},{"w":2,"d":2,"h":1.2,"x":0.0,"y":0.4,"z":0.0,"color":"@wood"},{"w":2,"d":2,"h":0.4,"x":0.0,"y":1.6,"z":0.0,"color":"White","tile":true}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":false,"free":true,"rooms":{"living":[2]}}},{"id":"furniture_dining","name":"Table à manger","tags":["meuble"],"zones":["intérieur"],"foot":[6,4],"parts":[{"w":1,"d":1,"h":1.2,"x":-1.5,"y":0,"z":-0.5,"color":"@wood","repeat":2},{"w":1,"d":1,"h":1.2,"x":1.5,"y":0,"z":-0.5,"color":"@wood","repeat":2},{"w":1,"d":1,"h":1.2,"x":-1.5,"y":0,"z":0.5,"color":"@wood","repeat":2},{"w":1,"d":1,"h":1.2,"x":1.5,"y":0,"z":0.5,"color":"@wood","repeat":2},{"w":4,"d":2,"h":0.4,"x":0.0,"y":2.4,"z":0.0,"color":"@wood"},{"w":1,"d":1,"h":1.2,"x":-1.5,"y":0,"z":-1.5,"color":"@fabric"},{"w":1,"d":1,"h":1.2,"x":1.5,"y":0,"z":-1.5,"color":"@fabric"},{"w":1,"d":1,"h":1.2,"x":-1.5,"y":0,"z":1.5,"color":"@fabric"},{"w":1,"d":1,"h":1.2,"x":1.5,"y":0,"z":1.5,"color":"@fabric"}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":false,"free":true,"rooms":{"kitchen":[3]}}},{"id":"furniture_counter","name":"Plan de travail","tags":["meuble"],"zones":["intérieur"],"foot":[8,2],"parts":[{"w":8,"d":2,"h":1.2,"x":0.0,"y":0,"z":0.0,"color":"@cabinet","repeat":2},{"w":8,"d":2,"h":0.4,"x":0.0,"y":2.4,"z":0.0,"color":"White","tile":true},{"w":2,"d":2,"h":0.4,"x":2.0,"y":2.8,"z":0.0,"color":"Black","tile":true}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":false,"free":false,"rooms":{"kitchen":[1,4]}}},{"id":"furniture_fridge","name":"Réfrigérateur","tags":["meuble"],"zones":["intérieur"],"foot":[2,2],"parts":[{"w":2,"d":2,"h":1.2,"x":0.0,"y":0,"z":0.0,"color":"White","repeat":2},{"w":2,"d":2,"h":1.2,"x":0.0,"y":2.4,"z":0.0,"color":"Light Bluish Gray"},{"w":2,"d":2,"h":1.2,"x":0.0,"y":3.6,"z":0.0,"color":"White","repeat":2}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":true,"free":false,"rooms":{"kitchen":[2]}}},{"id":"furniture_tub","name":"Baignoire","tags":["meuble"],"zones":["intérieur"],"foot":[6,3],"parts":[{"w":6,"d":3,"h":1.2,"x":0.0,"y":0,"z":0.0,"color":"White"},{"w":4,"d":1,"h":0.4,"x":0.0,"y":1.2,"z":0.0,"color":"Medium Azure"}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":false,"free":false,"rooms":{"bath":[1]}}},{"id":"furniture_toilet","name":"Toilettes","tags":["meuble"],"zones":["intérieur"],"foot":[2,2],"parts":[{"w":2,"d":2,"h":1.2,"x":0.0,"y":0,"z":0.0,"color":"White"},{"w":2,"d":1,"h":1.2,"x":0.0,"y":1.2,"z":-0.5,"color":"White","repeat":2}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":false,"free":false,"rooms":{"bath":[2]}}},{"id":"furniture_sink","name":"Lavabo","tags":["meuble"],"zones":["intérieur"],"foot":[2,2],"parts":[{"w":2,"d":2,"h":1.2,"x":0.0,"y":0,"z":0.0,"color":"White","repeat":2},{"w":2,"d":2,"h":0.4,"x":0.0,"y":2.4,"z":0.0,"color":"Light Bluish Gray","tile":true}],"specs":[],"weight":1,"kind":"assembly","created":0,"interior":{"tall":false,"free":false,"rooms":{"bath":[3]}}}]};
  // Meubles des maisons : vivent dans le catalogue (tag « meuble », champ « interior »). Ceux du catalogue du projet / du navigateur qui manquent sont ajoutés automatiquement (par id), sans toucher aux assets existants.
  const BUILTIN_FURNITURE=__DEFAULT_CATALOG__.assets.filter(a=>a.tags.includes('meuble'));
  function withDefaults(cat){const ids=new Set(cat.assets.map(a=>a.id));for(const f of BUILTIN_FURNITURE)if(!ids.has(f.id))cat.assets.push(JSON.parse(JSON.stringify(f)));return cat;}
  let catalog=__DEFAULT_CATALOG__,loading=null,lastSignature='',mounted=false,root=null,localDirty=false,hasLocalOverride=false,statusText='Choisis un asset à éditer ou à capturer.';
  const modelGeometries=new Map(),modelLoading=new Map(),failedModels=new Set();
  const BASE_KEY='brickworld.worldAssets.base.v1';   // empreinte du catalog.json du projet au moment où le catalogue local a été créé
  let projectSig='',refreshTimer=null;
  const hashStr=t=>{let h=5381;for(let i=0;i<t.length;i++)h=((h<<5)+h+t.charCodeAt(i))|0;return String(h>>>0)+':'+t.length;};
  const cleanNumber=n=>{n=Number(n);if(!Number.isFinite(n))return n;if(Math.abs(n)<1e-10)return 0;const rounded=Math.round(n);return Math.abs(n-rounded)<1e-10?rounded:Number(n.toFixed(6));};
  function cleanSpecs(input){if(!Array.isArray(input))return[];const specs=input.map(q=>{if(!q||typeof q.id!=='string'||!/^\d+[a-z0-9]*$/i.test(q.id)||!Number.isInteger(Number(q.color))||Number(q.color)<0||Number(q.color)>0xffffff||!Array.isArray(q.matrix)||q.matrix.length!==16||!q.matrix.every(v=>Number.isFinite(Number(v))))throw new Error('Chaque pièce doit avoir id, couleur RGB et une matrice de 16 nombres.');return{kind:'part',id:String(q.id),color:Number(q.color),matrix:q.matrix.map(cleanNumber)};});if(!specs.length)return specs;const base=new THREE.Matrix4().fromArray(specs[0].matrix),det=base.determinant();if(!Number.isFinite(det)||Math.abs(det)<1e-12)throw new Error('La matrice de la première pièce est invalide.');const inverse=base.clone().invert();for(const q of specs){const m=inverse.clone().multiply(new THREE.Matrix4().fromArray(q.matrix));q.matrix=m.toArray().map(cleanNumber);}return specs;}
  const validAsset=a=>a&&/^[a-z0-9_-]{1,48}$/i.test(a.id||'')&&typeof a.name==='string'&&Array.isArray(a.tags)&&Array.isArray(a.parts)&&a.parts.every(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z)&&typeof p.color==='string'&&(typeof p.model==='string'&&/^[a-z0-9_.-]+\.dat$/i.test(p.model)||['w','d','h'].every(k=>Number.isFinite(p[k]))))&&(!a.specs||Array.isArray(a.specs)&&a.specs.every(q=>q&&typeof q.id==='string'&&Number.isInteger(q.color)&&Array.isArray(q.matrix)&&q.matrix.length===16&&q.matrix.every(Number.isFinite)));
  function slug(name){return String(name||'asset_importe').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9_-]+/g,'_').replace(/^_|_$/g,'').slice(0,48)||'asset_importe';}
  // Un export du builder ({kind:'assembly', name, specs}) ne porte NI id, NI tags, NI zones, NI « interior », NI empreinte. Collé tel quel dans le catalogue, il devenait un asset « ville » de
  // trottoir à empreinte 2 x 2 (les toilettes ne sortaient plus comme meuble de maison, et leur volume réel dépassait l'empreinte réservée). On retrouve donc l'asset du catalogue par défaut
  // du même nom (ou du même id) pour en reprendre les métadonnées : seules les pièces (specs) sont remplacées.
  const metaKey=t=>String(t||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'');
  function templateFor(raw){
    if(!raw)return null;const byName=metaKey(raw.name),byId=metaKey(raw.id);if(!byName&&!byId)return null;
    return __DEFAULT_CATALOG__.assets.find(a=>(byId&&metaKey(a.id)===byId)||(byName&&metaKey(a.name)===byName)||(byName&&metaKey(a.id.replace(/^furniture_/,''))===byName))||null;
  }
  function assemblyToAsset(parsed,template,tags){const name=String(parsed.name||template&&template.name||'Asset importé').slice(0,64),specs=cleanSpecs(parsed.specs||(parsed.spec?[parsed.spec]:[]));if(!specs.length)throw new Error('Cet assemblage ne contient aucune pièce dans specs.');const id=template&&template.id||slug(name);return{...(template||{}),kind:'assembly',id,name,created:Number(parsed.created)||Date.now(),tags:[...(tags||template&&template.tags||['ville'])],zones:[...(template&&template.zones||['trottoir'])],foot:[...(template&&template.foot||[2,2])],footAuto:true,parts:[],specs,weight:Number(template&&template.weight)||1};}
  function normalize(data){if(!data||!Array.isArray(data.assets))throw new Error('Le catalogue doit contenir un tableau assets.');const ids=new Set(),assets=[];for(const raw of data.assets){let a=raw;if(a&&a.kind==='assembly'&&(!Array.isArray(a.parts)||!a.id||!Array.isArray(a.tags)))try{const tpl=templateFor(a);a=assemblyToAsset(a,tpl,a.tags);console.info('[Assets] assemblage « '+a.name+' » sans id / tags : '+(tpl?'métadonnées reprises de « '+tpl.id+' » (tags '+tpl.tags.join(', ')+')':'aucun asset du même nom, posé comme asset de ville (tags « ville », zone « trottoir »)')+' ; empreinte recalculée d\u2019après les pièces.');}catch(e){console.warn('[Assets] assemblage ignoré :',e.message);continue;}if(!validAsset(a)||ids.has(a.id))continue;ids.add(a.id);assets.push({...a,tags:[...new Set(a.tags.map(String))],parts:a.parts.slice(0,600).map(p=>({...p})),specs:a.specs?cleanSpecs(a.specs):[]});}return{version:Number(data.version)||1,assets};}
  function restoreLocalCatalog(){try{const raw=localStorage.getItem(LOCAL_KEY);if(!raw)return false;const restored=normalize(JSON.parse(raw));if(!restored.assets.length)throw new Error('Catalogue local vide ou invalide');catalog=withDefaults(restored);touch();hasLocalOverride=true;localDirty=true;statusText='Catalogue personnel restauré depuis ce navigateur ('+catalog.assets.length+' assets).';console.info('[Assets du monde] catalogue personnel restauré :',catalog.assets.length);return true;}catch(e){console.warn('[Assets du monde] sauvegarde locale illisible :',e.message);statusText='La sauvegarde locale est illisible ; chargement du catalogue du projet.';return false;}}
  function saveCatalog(){touch();try{const raw=JSON.stringify(catalog);localStorage.setItem(LOCAL_KEY,raw);if(projectSig)localStorage.setItem(BASE_KEY,projectSig);hasLocalOverride=true;localDirty=true;statusText='Catalogue sauvegardé dans ce navigateur ('+catalog.assets.length+' assets). Il sera restauré après actualisation.';return true;}catch(e){console.error('[Assets du monde] sauvegarde impossible :',e);statusText='ÉCHEC de sauvegarde : stockage du navigateur indisponible ou saturé. Exporte le catalogue pour ne pas perdre tes modifications.';return false;}}
  const modelKey=(file,library='official',url)=>String(library||'official')+'|'+String(url||('assets/tiles/'+file));
  async function loadModel(file,library='official',url,raw=false){const key=(raw?'raw|':'')+modelKey(file,library,url);if(modelGeometries.has(key))return modelGeometries.get(key);if(modelLoading.has(key))return modelLoading.get(key);const task=(async()=>{if(typeof loadDatModel!=='function'||typeof mergeGeos!=='function')throw new Error('Chargeur LDraw indisponible');const model=await loadDatModel({url:url||'assets/tiles/'+file,file,library});model.rotation.x=Math.PI;model.scale.setScalar(LDRAW_SCALE);model.updateMatrixWorld(true);const parts=[];model.traverse(n=>{if(n.isMesh){const g=n.geometry.clone();g.applyMatrix4(n.matrixWorld);parts.push(g);}});if(!parts.length)throw new Error('Géométrie vide : '+file);const geo=mergeGeos(parts);parts.forEach(g=>g.dispose());geo.computeBoundingBox();if(!raw){const center=geo.boundingBox.getCenter(new THREE.Vector3());geo.translate(-center.x,-geo.boundingBox.min.y,-center.z);geo.computeBoundingBox();}geo.computeBoundingSphere();modelGeometries.set(key,geo);return geo;})();modelLoading.set(key,task);try{return await task;}finally{modelLoading.delete(key);}}
  async function prepareModels(){
    const jobs=[],add=(file,library,url,raw=false)=>{const key=(raw?'raw|':'')+modelKey(file,library,url);if(modelGeometries.has(key)||failedModels.has(key))return;jobs.push(loadModel(file,library,url,raw).catch(e=>{failedModels.add(key);console.warn('[Assets LDraw]',e.message);}));};
    const withFacade=catalog.assets.some(isFacadeAsset)?catalog.assets:[...catalog.assets,builtinFacade()].filter(Boolean);
    for(const a of withFacade){for(const p of a.parts)if(p.model)add(p.model,'official');if(a.specs&&window.BrickBuilder)for(const spec of a.specs){const entry=BrickBuilder.getCatalogEntry(spec.id);if(entry)add(entry.file,entry.library,entry.url,true);}}   // pièces d'assemblage : origine LDraw native, comme le builder
    await Promise.all(jobs);try{refreshFoots();}catch(e){console.warn('[Assets du monde] empreintes non recalculées :',e.message);}return jobs.length;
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
      catalog=withDefaults(normalize(JSON.parse(raw)));touch();lastSignature=raw;localDirty=false;failedModels.clear();if(force){try{localStorage.removeItem(LOCAL_KEY);localStorage.removeItem(BASE_KEY);}catch(_){}hasLocalOverride=false;}await prepareModels();if(!silent)console.info('[Assets du monde] catalogue actualisé :',catalog.assets.length);if(mounted)render();if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();return true;}catch(e){if(!silent)console.warn('[Assets du monde]',e.message);return false;}})();try{return await loading;}finally{loading=null;}}
  const byId=id=>catalog.assets.find(a=>a.id===id)||null;
  const NAMED_FALLBACK={'White':0xF2F3F2,'Light Bluish Gray':0xA0A5A9,'Black':0x1B2A34,'Medium Azure':0x36AEBF,'Green':0x237841};
  const colorOf=name=>{if(typeof name==='string'&&/^#[0-9a-f]{6}$/i.test(name))return parseInt(name.slice(1),16);if(name==='LIGHT'&&typeof LAMP_ID!=='undefined')return LAMP_ID;if(name==='GLASS'&&typeof GLASS_ID!=='undefined')return GLASS_ID;try{const v=Palette.hex(name);if(v!=null&&!Number.isNaN(v))return v;}catch(_){}return NAMED_FALLBACK[name]!=null?NAMED_FALLBACK[name]:0x777777;};
  function worldParts(id,x,y,z){const a=byId(id);if(!a)return null;const out=[];for(const p of a.parts){const count=Math.max(1,Math.min(16,Number(p.repeat)||1));for(let k=0;k<count;k++)out.push([p.w,p.d,p.h,x+p.x,y+p.y+k*p.h,z+p.z,colorOf(p.color)]);}return out;}
  // ---------- Constructions du builder (specs) posées comme des pièces du monde ----------
  // Un asset peut porter une construction (specs : pièces LDraw + matrices relatives, comme les builds du joueur). Chaque pièce devient une
  // « forme » de geoCache (origine au centre-dessous de sa boîte) posée par put(w,d,h,x,y,z,couleur,clé) : elle passe donc par le même circuit que
  // les briques du décor (instanciation, collisions, LOD, reconstruction du chunk). L'avant du build est son côté +z.
  let specRev=0;const specCache=new Map();
  function touch(){specRev++;specCache.clear();}
  const snapH=h=>Math.abs(h-H)<1e-6?H:Math.abs(h-P)<1e-6?P:h;
  const r4=n=>Math.round(n*1e4)/1e4;
  function specRaw(a){
    if(!window.BrickBuilder||!a.specs||!a.specs.length)return null;
    // Pièce inconnue du builder ou modèle en échec : ignorée (avertissement unique) au lieu de faire tomber TOUT l'asset sur ses anciens blocs ; pièce encore en chargement : on attend.
    const out=[],missing=[];
    for(const q of a.specs){
      const e=BrickBuilder.getCatalogEntry(q.id),key=e&&('raw|'+modelKey(e.file,e.library,e.url));
      if(!e||failedModels.has(key)){missing.push(q.id);continue;}
      const g=modelGeometries.get(key);if(!g)return null;out.push([g,q]);
    }
    if(missing.length)warnMissingSpecs(a,missing);
    return out.length?out:null;
  }
  const warnedSpecs=new Set();
  function warnMissingSpecs(a,missing){const k=a.id+'|'+[...new Set(missing)].sort().join(',');if(warnedSpecs.has(k))return;warnedSpecs.add(k);console.warn('[Assets du monde] « '+a.name+' » : pièce(s) ignorée(s) car absente(s) du catalogue du builder ou en échec de chargement : '+[...new Set(missing)].join(', ')+' (le reste de la construction est posé).');}
  function specPending(a){   // des modèles sont encore en cours de chargement (et aucun n'a échoué)
    if(!window.BrickBuilder||!a.specs)return false;
    let pending=false;
    for(const q of a.specs){const e=BrickBuilder.getCatalogEntry(q.id);if(!e)continue;const key='raw|'+modelKey(e.file,e.library,e.url);if(failedModels.has(key))continue;if(!modelGeometries.has(key))pending=true;}
    return pending;
  }
  function buildSpecPlan(a,k,register){
    const raw=specRaw(a);if(!raw)return null;
    const rot=new THREE.Matrix4().makeRotationY(k*Math.PI/2),box=new THREE.Box3(),tmp=[];
    for(const [g,q] of raw){const geo=g.clone();geo.applyMatrix4(new THREE.Matrix4().fromArray(q.matrix).premultiply(rot));geo.computeBoundingBox();box.union(geo.boundingBox);tmp.push([geo,q]);}
    if(box.isEmpty())return null;
    const items=[];
    if(register){
      // Une seule géométrie par couleur (au lieu d'une par pièce) : un meuble de 10 pièces de 2 couleurs coûte 2 appels de dessin / 2 briques du monde
      // au lieu de 10, dans le rendu comme dans les ombres. L'aspect est identique ; seule la boîte de collision devient celle du groupe de couleur.
      const byColor=new Map();
      for(const [geo,q] of tmp){let l=byColor.get(q.color);if(!l)byColor.set(q.color,l=[]);l.push(geo);}
      let i=0;
      byColor.forEach((list,color)=>{
        const gb=new THREE.Box3();for(const g of list)gb.union(g.boundingBox);
        const cx=(gb.min.x+gb.max.x)/2,cz=(gb.min.z+gb.max.z)/2,minY=gb.min.y,sz=gb.getSize(new THREE.Vector3());
        for(const g of list)g.translate(-cx,-minY,-cz);
        let geo=list[0];
        if(list.length>1){geo=mergeGeos(list);list.forEach(g=>g.dispose());}   // mergeGeos : fonction globale de core.js (déjà requise par loadModel)
        geo.computeBoundingBox();geo.computeBoundingSphere();
        const key='SPEC:'+a.id+':'+specRev+':'+k+':'+(i++);geoCache[key]=geo;
        items.push({w:r4(sz.x),d:r4(sz.z),h:r4(sz.y),dx:r4(cx-box.min.x),dy:r4(minY-box.min.y),dz:r4(cz-box.min.z),color,key});
      });
    }else tmp.forEach(([geo])=>geo.dispose());
    const size=box.getSize(new THREE.Vector3());
    return{sx:size.x,sz:size.z,items};
  }
  // Pièces à poser pour l'asset a, tourné de k quarts de tour, centré en (cx,cz), posé sur y : [[w,d,h,x,y,z,couleur,null,clé]] ou null si les modèles ne sont pas prêts.
  function specEntries(a,cx,y,cz,k=0){
    k=((Math.round(k)%4)+4)%4;
    const ck=a.id+'|'+k;let plan=specCache.get(ck);
    if(!plan){plan=buildSpecPlan(a,k,true);if(!plan)return null;specCache.set(ck,plan);}
    const x0=Math.round(cx-plan.sx/2),z0=Math.round(cz-plan.sz/2);   // coin du volume recalé sur la grille des tenons
    return plan.items.map(it=>[it.w,it.d,it.h,x0+it.dx,y+it.dy,z0+it.dz,it.color,null,it.key]);
  }
  function specFoot(a){const plan=buildSpecPlan(a,0,false);return plan?[Math.max(1,Math.ceil(plan.sx-FOOT_OVERHANG)),Math.max(1,Math.ceil(plan.sz-FOOT_OVERHANG))]:null;}   // un dépassement d'au plus 0,25 tenon (tige, bord de cuvette) ne réserve pas une case de plus
  const FOOT_OVERHANG=.25;
  // Empreinte réelle des constructions : celle du JSON (2 x 2 par défaut) ne correspond presque jamais au volume importé.
  function refreshFoots(){
    for(const a of catalog.assets){
      if(!(a.specs&&a.specs.length))continue;
      const real=specFoot(a);if(!real)continue;
      const cur=footOf(a);
      if(a.footAuto){if(cur[0]!==real[0]||cur[1]!==real[1]){a.foot=real;console.info('[Assets du monde] « '+a.name+' » : empreinte recalculée '+cur.join(' x ')+' → '+real.join(' x ')+' d\u2019après les pièces.');}}
      else if(real[0]>cur[0]||real[1]>cur[1])console.warn('[Assets du monde] « '+a.name+' » : la construction mesure '+real.join(' x ')+' tenons mais l\u2019empreinte déclarée est '+cur.join(' x ')+' : elle déborde sur les murs / voisins. Corrige « foot » dans le catalogue ou importe via l\u2019outil (empreinte automatique).');
    }
  }
  function assetParts(a,x,y,z,height,leaf,trunk){if(!a)return null;
    if(a.specs&&a.specs.length){const e=specEntries(a,x,y,z,0);if(e)return e;if(specPending(a))scheduleRefresh();if(!a.parts.length)return null;}   // construction importée du builder, sinon briques simples
    const out=[],n=Math.max(3,Math.min(14,height||7));for(const p of a.parts){if(p.role==='trunk'){for(let k=0;k<n;k++)out.push([p.w,p.d,p.h,x+p.x,y+p.y+k*p.h,z+p.z,trunk||colorOf(p.color)]);}else if(p.role==='canopy'){const level=Number(p.level)||0;out.push([p.w,p.d,p.h,x+p.x,y+(n+level)*H,z+p.z,leaf&&a.id==='tree'?leaf:colorOf(p.color)]);}else{const count=Math.max(1,Math.min(16,Number(p.repeat)||1));for(let k=0;k<count;k++)out.push([p.w,p.d,p.h,x+p.x,y+p.y+k*p.h,z+p.z,colorOf(p.color)]);}}return out;}
  function treeParts(x,y,z,height,leaf,trunk,id='tree'){return assetParts(byId(id),x,y,z,height,leaf,trunk);}
  function forestParts(x,y,z,height,leaf,trunk,roll){const choices=catalog.assets.filter(a=>a.tags.includes('forêt')&&(a.parts.length||a.specs&&a.specs.length));if(!choices.length)return null;const total=choices.reduce((n,a)=>n+Math.max(.01,Number(a.weight)||1),0);let pick=Math.max(0,Math.min(.999999,roll||0))*total,a=choices[0];for(const item of choices){pick-=Math.max(.01,Number(item.weight)||1);if(pick<0){a=item;break;}}return assetParts(a,x,y,z,height,leaf,trunk);}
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
  // ---- Meubles des maisons ----
  // Un meuble = asset « meuble » avec foot [U,V] (U : largeur le long du mur, V : profondeur depuis le mur) et « interior » : {tall, free, rooms:{pièce:[rangs]}}.
  //  · parts : mêmes champs que les autres assets (w, d, h, x, y, z, color, repeat) ; x / z = décalage du CENTRE de la pièce par rapport au centre de l'empreinte, z croissant = en s'éloignant du mur ;
  //    « tile »: true pose une tuile lisse ; couleur « @wood » / « @fabric » / « @cabinet » / « @books » = teinte propre à la pièce de la maison (bois, tissu, façades de placard, livres variés), sinon nom de la palette ou « #RRGGBB ».
  //  · interior.tall : meuble haut (jamais devant une vitre) · interior.free : se pose au milieu de la pièce (tapis, table) au lieu d'être contre un mur.
  //  · interior.rooms : pièces où il apparaît (living, kitchen, bedroom, study, bath) et rang(s) dans la liste de la pièce (rang 1 = placé en premier ; plusieurs rangs = plusieurs exemplaires).
  const BOOK_FALLBACK=[0xC91A09,0x0A3464,0x184632,0xF2CD37,0x582A12,0xA95500];
  function interiorItems(){
    const snap=h=>typeof H!=='undefined'&&Math.abs(h-H)<1e-6?H:typeof P!=='undefined'&&Math.abs(h-P)<1e-6?P:h;
    return catalog.assets.filter(a=>a.interior&&a.tags.includes('meuble')&&(a.parts.length||a.specs&&a.specs.length)).map(a=>{
      const [U,V]=footOf(a),it=a.interior,rooms={};
      for(const r of Object.keys(it.rooms||{})){const s=[].concat(it.rooms[r]).map(Number).filter(Number.isFinite);if(s.length)rooms[r]=s;}
      return{id:a.id,name:a.name,U,V,tall:!!it.tall,free:!!it.free,rooms,
        entries(cx,cz,y,k){if(!(a.specs&&a.specs.length))return null;const e=specEntries(a,cx,y,cz,k);if(!e&&specPending(a))scheduleRefresh();return e;},   // construction importée : pièces prêtes à poser (null → repli sur draw)
        draw(f,c,rng){
          a.parts.forEach((p,i)=>{
            if(p.model)return;
            let col;
            if(typeof p.color==='string'&&p.color[0]==='@'){
              const role=p.color.slice(1);
              if(role==='books'){const list=c.books||BOOK_FALLBACK;col=list[Math.floor(rng(i*13+5)*list.length)%list.length];}
              else col=c[role]!=null?c[role]:colorOf('Dark Brown');
            }else col=colorOf(p.color);
            f(Math.round(p.x-p.w/2+U/2),Math.round(p.z-p.d/2+V/2),p.w,p.d,p.y,snap(p.h),col,Math.max(1,Math.min(16,Number(p.repeat)||1)),!!p.tile);
          });
        }};
    });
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
      const geos=[],missing=[];let ok=true;
      for(const q of asset.specs){
        const e=BrickBuilder.getCatalogEntry(q.id),key=e&&('raw|'+modelKey(e.file,e.library,e.url));
        if(!e||failedModels.has(key)){missing.push(q.id);continue;}
        const g=modelGeometries.get(key);if(!g){ok=false;pending=true;break;}
        geos.push([g,q]);
      }
      if(missing.length)warnMissingSpecs(asset,missing);
      if(ok&&!geos.length)ok=false;
      if(ok){
        // Les pièces gardent l'origine LDraw native et les matrices relatives du builder (aucun recentrage par pièce) : les coordonnées
        // sont donc exactement celles de la construction. Seul l'ensemble est posé : sa pièce la plus basse touche le sol (baseY).
        const rot=new THREE.Matrix4().makeRotationY(-k*Math.PI/2),box=new THREE.Box3(),meshes=[];
        for(const [g,q] of geos){const geo=g.clone();geo.applyMatrix4(new THREE.Matrix4().fromArray(q.matrix).premultiply(rot));geo.computeBoundingBox();geo.computeBoundingSphere();box.union(geo.boundingBox);meshes.push([geo,q]);}
        const lift=box.isEmpty()?0:-box.min.y,bcx=box.isEmpty()?0:(box.min.x+box.max.x)/2,bcz=box.isEmpty()?0:(box.min.z+box.max.z)/2;   // l'ensemble est centré (boîte englobante) sur l'empreinte, et non son ancre = origine de la 1re pièce
        for(const [geo,q] of meshes){
          const mesh=new THREE.Mesh(geo,richChunkMat(q.color));mesh.castShadow=mesh.receiveShadow=tier===0;
          // même étiquetage que les pièces posées par le builder : pipette et outils de sélection y lisent id et couleur
          mesh.userData.partPlacement=true;mesh.userData.partId=q.id;mesh.userData.partColor=q.color;mesh.userData.worldAsset=asset.id;
          BrickWorldAddMesh(mesh,cx-bcx,baseY+lift,cz-bcz);
          if(window.BrickWorldAddCollider){const b=geo.boundingBox,sz=b.getSize(new THREE.Vector3()),ce=b.getCenter(new THREE.Vector3());if(sz.x>.05&&sz.z>.05)BrickWorldAddCollider(sz.x,sz.z,sz.y,cx-bcx+ce.x,baseY+lift+b.min.y,cz-bcz+ce.z,q.color);}   // une boîte par pièce (couleur incluse)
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
  // ---------- Import / export : mêmes fichiers que les constructions du joueur ----------
  // Export : { kind:'assembly', version:1, name, created, specs:[{kind:'part', id, color, matrix}] } (matrices relatives à la première pièce).
  // Import sur un asset : le fichier de construction remplace le modèle de l'asset (son empreinte est recalculée) ; le monde est reconstruit.
  const readFileText=file=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(r.error||new Error('lecture du fichier impossible'));r.readAsText(file);});
  async function parseJSONFile(file){
    const text=(await readFileText(file)).replace(/^\uFEFF/,'');
    try{return JSON.parse(text);}catch(e){throw new Error('« '+file.name+' » n’est pas un fichier JSON valide ('+e.message+').');}
  }
  function parseBuild(parsed){   // construction du builder → {name, specs} ; erreur claire si le fichier n'en est pas une
    let src=parsed;
    if(Array.isArray(parsed))src={specs:parsed};
    else if(parsed&&Array.isArray(parsed.assets)&&parsed.assets.length===1)src=parsed.assets[0];
    if(!src||typeof src!=='object')throw new Error('format non reconnu : ce fichier n’est pas une construction.');
    const specs=cleanSpecs(src.specs||(src.spec?[src.spec]:[]));
    if(!specs.length)throw new Error('ce fichier ne contient aucune pièce (champ « specs » vide ou absent).');
    if(!window.BrickBuilder)throw new Error('le constructeur de pièces n’est pas disponible.');
    const unknown=[...new Set(specs.filter(q=>!BrickBuilder.getCatalogEntry(q.id)).map(q=>q.id))];
    if(unknown.length)throw new Error('pièces inconnues du constructeur : '+unknown.join(', ')+'.');
    return{name:typeof src.name==='string'?src.name:'',specs};
  }
  // Asset fait de briques simples (parts) → pièces LDraw du builder : chaque boîte est pavée avec les plaques / briques / tuiles chargées.
  async function partsToSpecs(a){
    if(!window.BrickBuilder)throw new Error('le constructeur de pièces n’est pas disponible.');
    const WP=window.WorldParts;if(WP&&WP.ready){try{await WP.ready();}catch(_){}}
    const shapes=(WP&&WP.shapes?WP.shapes():[]).filter(s=>BrickBuilder.getCatalogEntry(s.id));
    const rolePal={wood:0x582A12,fabric:0x6074A1,cabinet:0x184632,books:0xC91A09};
    const colorFor=name=>typeof name==='string'&&name[0]==='@'?(rolePal[name.slice(1)]!=null?rolePal[name.slice(1)]:colorOf('Dark Brown')):colorOf(name);
    const trunkN=7,specs=[];let skipped=0;
    const add=(id,color,rotated,x,yTop,z)=>{const m=new THREE.Matrix4().makeRotationY(rotated?Math.PI/2:0);m.setPosition(x,yTop,z);specs.push({kind:'part',id,color,matrix:m.toArray()});};
    for(const p of a.parts){
      const role=p.role,count=role==='trunk'?trunkN:role==='canopy'?1:Math.max(1,Math.min(16,Number(p.repeat)||1));
      const y0=role==='canopy'?(trunkN+(Number(p.level)||0))*H:Number(p.y)||0,color=colorFor(p.color);
      if(p.model){
        const id=p.model.replace(/\.dat$/i,'');
        try{
          if(!BrickBuilder.getCatalogEntry(id))throw new Error('absente du constructeur');
          const g=await loadModel(p.model,'official',undefined,true),bb=g.boundingBox,c=bb.getCenter(new THREE.Vector3());
          const m=new THREE.Matrix4().makeTranslation(p.x-c.x,p.y-bb.min.y,p.z-c.z);specs.push({kind:'part',id,color,matrix:m.toArray()});
        }catch(e){skipped++;console.warn('[Assets du monde] export : '+p.model+' ignorée :',e.message);}
        continue;
      }
      const w=Math.round(p.w),d=Math.round(p.d),h=snapH(Number(p.h)),tile=!!p.tile,opts=[];
      for(const s of shapes){if(s.tile!==tile||Math.abs(s.h-h)>1e-6)continue;opts.push([s.w,s.d,false,s.id]);if(s.w!==s.d)opts.push([s.d,s.w,true,s.id]);}
      opts.sort((u,v)=>v[0]*v[1]-u[0]*u[1]||v[0]-u[0]);
      if(!(w>=1&&d>=1)||!opts.length){skipped++;continue;}
      const mask=new Uint8Array(w*d).fill(1),cells=[];
      for(let j=0;j<d;j++)for(let i=0;i<w;i++){
        if(!mask[j*w+i])continue;
        const o=opts.find(([sw,sd])=>{if(i+sw>w||j+sd>d)return false;for(let b=0;b<sd;b++)for(let c=0;c<sw;c++)if(!mask[(j+b)*w+i+c])return false;return true;});
        if(!o){mask[j*w+i]=0;skipped++;continue;}
        for(let b=0;b<o[1];b++)for(let c=0;c<o[0];c++)mask[(j+b)*w+i+c]=0;
        cells.push([i,j,o]);
      }
      for(let r=0;r<count;r++)for(const [i,j,o] of cells)add(o[3],color,o[2],p.x-p.w/2+i+o[0]/2,y0+r*h+h,p.z-p.d/2+j+o[1]/2);   // l'origine d'une pièce LDraw est sur sa face supérieure
    }
    return{specs,skipped};
  }
  async function exportAsset(a){
    try{
      let specs=a.specs&&a.specs.length?a.specs:null,skipped=0;
      if(!specs){const r=await partsToSpecs(a);specs=r.specs;skipped=r.skipped;}
      if(!specs.length)throw new Error('aucune pièce exportable dans cet asset.');
      exportJSON({kind:'assembly',version:1,name:a.name,created:Date.now(),specs:cleanSpecs(specs)},a.id);
      statusText='« '+a.name+' » exporté ('+specs.length+' pièces) : '+a.id+'.json, importable dans le constructeur ou sur un autre asset.'+(skipped?' Attention : '+skipped+' élément(s) sans pièce équivalente ont été ignorés.':'');
    }catch(e){statusText='Export impossible : '+e.message;}
    render();
  }
  async function importIntoAsset(asset,file){
    const previous={specs:asset.specs,foot:asset.foot};
    try{
      const build=parseBuild(await parseJSONFile(file));
      asset.specs=build.specs;touch();
      statusText='Chargement des pièces de « '+file.name+' »…';render();
      await prepareModels();
      if(!specRaw(asset))throw new Error('certaines pièces n’ont pas pu être chargées (voir la console).');
      const foot=specFoot(asset);if(foot)asset.foot=foot;
      if(!saveCatalog())throw new Error(statusText);
      statusText='« '+asset.name+' » : construction importée depuis '+file.name+' ('+build.specs.length+' pièces, empreinte '+asset.foot[0]+' x '+asset.foot[1]+').';
      render();if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();
    }catch(e){asset.specs=previous.specs;asset.foot=previous.foot;touch();statusText='Import impossible sur « '+asset.name+' » : '+e.message;render();}
  }
  async function importCatalogFile(file){   // catalogue complet (remplace), asset isolé ou construction (ajoutés / remplacés par id)
    try{
      const parsed=await parseJSONFile(file);
      let next,newAsset=null;
      const isCatalog=parsed&&Array.isArray(parsed.assets)&&!(parsed.assets.length===1&&parsed.assets[0]&&parsed.assets[0].kind==='assembly');
      if(isCatalog){
        next=normalize(parsed);if(!next.assets.length)throw new Error('aucun asset valide dans ce catalogue.');
        if(!confirm('Remplacer le catalogue actuel ('+catalog.assets.length+' assets) par celui de « '+file.name+' » ('+next.assets.length+' assets) ?'))return;
      }else{
        if(parsed&&parsed.id&&Array.isArray(parsed.parts)){newAsset=normalize({version:1,assets:[parsed]}).assets[0];if(!newAsset)throw new Error('asset invalide (id, name, tags et parts requis).');}
        else{
          const build=parseBuild(parsed);
          const tags=(prompt('Tags de spawn pour ce nouvel asset (ville, forêt, meuble…) :','ville')||'').split(',').map(t=>t.trim()).filter(Boolean);
          if(!tags.length)return;
          newAsset=assemblyToAsset({name:build.name||file.name.replace(/\.json$/i,''),specs:build.specs,created:Date.now()},null,tags);
        }
        next={version:catalog.version,assets:catalog.assets.filter(x=>x.id!==newAsset.id).concat([newAsset])};
      }
      const previous=catalog;catalog=withDefaults(next);lastSignature='';touch();
      if(!saveCatalog()){catalog=previous;touch();throw new Error(statusText);}
      await prepareModels();
      if(newAsset&&newAsset.specs&&newAsset.specs.length){const foot=specFoot(newAsset);if(foot){newAsset.foot=foot;saveCatalog();}}
      statusText=newAsset?'Asset « '+newAsset.name+' » ajouté au catalogue.':'Catalogue importé : '+catalog.assets.length+' assets.';
      render();if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();
    }catch(e){statusText='Import impossible : '+e.message;render();}
  }
  async function useAssembly(asset){
    try{
      const specs=asset.specs&&asset.specs.length?asset.specs:(await partsToSpecs(asset)).specs;
      if(!specs.length)throw new Error('aucune pièce à poser.');
      if(typeof window.setBuildMode==='function')window.setBuildMode(true);
      const ok=await BrickBuilder.prepareAssembly(cleanSpecs(specs));
      statusText=ok?'Assemblage prêt : déplace le curseur puis clique pour le poser.':'Import impossible : vérifie les pièces de cet asset.';
    }catch(e){statusText='Erreur : '+e.message;}
    render();
  }
  const pickFile=cb=>{const i=document.createElement('input');i.type='file';i.accept='.json,application/json';i.onchange=()=>{if(i.files[0])cb(i.files[0]);};i.click();};
  function render(){
    if(!root)return;root.textContent='';
    const mk=(tag,cls,text,parent)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;if(parent)parent.append(e);return e;};
    const btn=(parent,label,cls,fn)=>{const b=mk('button','library-button '+cls,label,parent);b.type='button';b.onclick=fn;return b;};
    mk('h3','','Assets du monde',root);
    mk('p','','Même fonctionnement que les constructions : « Exporter » crée un fichier de construction que le constructeur sait relire ; « Importer » charge un fichier de construction sur cet asset (il remplace son modèle et ajuste son empreinte). Les modifications sont sauvegardées dans ce navigateur ; pour les transférer dans le projet, exporte le catalogue puis remplace assets/world-assets/catalog.json.',root);
    mk('p','library-status',statusText,root);
    const actions=mk('div','library-actions',null,root);
    btn(actions,'Exporter le catalogue','secondary',()=>exportJSON(catalog,'world-assets-catalog'));
    btn(actions,'Importer un catalogue ou une construction','secondary',()=>pickFile(importCatalogFile));
    btn(actions,'Recharger le catalogue du projet','secondary',()=>{if(confirm('Remplacer le catalogue personnel de ce navigateur par le fichier catalog.json du projet ? Cette action effacera la sauvegarde locale.'))reload(false,true);});
    const list=mk('div','library-list',null,root);
    catalog.assets.forEach(a=>{
      const row=mk('article','library-row',null,list),info=mk('div','library-info',null,row);
      mk('strong','',a.name,info);
      mk('small','','Tags : '+a.tags.join(', ')+' · '+(a.specs&&a.specs.length?'construction : '+a.specs.length+' pièces':a.parts.length+' éléments simples')+' · empreinte '+footOf(a).join(' x '),info);
      btn(row,'Exporter','secondary',()=>exportAsset(a));
      btn(row,'Importer','primary',()=>pickFile(f=>importIntoAsset(a,f)));
      btn(row,'Utiliser','secondary',()=>useAssembly(a));
    });
  }
  function mount(host){if(!host||mounted)return;mounted=true;root=document.createElement('section');root.className='world-assets-tools';host.append(root);render();}
  window.BrickWorldAssets=Object.freeze({reload,worldParts,interiorItems,treeParts,forestParts,cityDecor,cityAsset,cityAssets,emitCity,emitFacades,mount,get catalog(){return catalog;},exportJSON});restoreLocalCatalog();prepareModels();reload(true);setInterval(()=>reload(true),4000);
})();
