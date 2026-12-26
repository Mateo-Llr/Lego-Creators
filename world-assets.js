// Assets du monde : catalogue JSON éditable, tags de spawn et outils développeur.
(()=>{
  'use strict';
  const ASSET_URL='assets/world-assets/catalog.json';
  const LOCAL_KEY='brickworld.worldAssets.catalog.v1';
  let catalog={version:1,assets:[]},loading=null,lastSignature='',mounted=false,root=null,hasDraft=false,statusText='',barStatus=null,shownStatus='';
  const modelGeometries=new Map(),modelLoading=new Map(),failedModels=new Set();
  let projectSig='',refreshTimer=null;
  const hashStr=t=>{let h=5381;for(let i=0;i<t.length;i++)h=((h<<5)+h+t.charCodeAt(i))|0;return String(h>>>0)+':'+t.length;};
  const cleanNumber=n=>{n=Number(n);if(!Number.isFinite(n))return n;if(Math.abs(n)<1e-10)return 0;const rounded=Math.round(n);return Math.abs(n-rounded)<1e-10?rounded:Number(n.toFixed(6));};
  function cleanSpecs(input){if(!Array.isArray(input))return[];const specs=input.map(q=>{if(!q||typeof q.id!=='string'||!/^\d+[a-z0-9]*$/i.test(q.id)||!Number.isInteger(Number(q.color))||Number(q.color)<0||Number(q.color)>0xffffff||!Array.isArray(q.matrix)||q.matrix.length!==16||!q.matrix.every(v=>Number.isFinite(Number(v))))throw new Error('Chaque pièce doit avoir id, couleur RGB et une matrice de 16 nombres.');return{kind:'part',id:String(q.id),color:Number(q.color),matrix:q.matrix.map(cleanNumber)};});if(!specs.length)return specs;const base=new THREE.Matrix4().fromArray(specs[0].matrix),det=base.determinant();if(!Number.isFinite(det)||Math.abs(det)<1e-12)throw new Error('La matrice de la première pièce est invalide.');const inverse=base.clone().invert();for(const q of specs){const m=inverse.clone().multiply(new THREE.Matrix4().fromArray(q.matrix));q.matrix=m.toArray().map(cleanNumber);}return specs;}
  const validAsset=a=>a&&/^[a-z0-9_-]{1,48}$/i.test(a.id||'')&&typeof a.name==='string'&&Array.isArray(a.tags)&&Array.isArray(a.parts)&&a.parts.every(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z)&&typeof p.color==='string'&&(typeof p.model==='string'&&/^[a-z0-9_.-]+\.dat$/i.test(p.model)||['w','d','h'].every(k=>Number.isFinite(p[k]))))&&(!a.specs||Array.isArray(a.specs)&&a.specs.every(q=>q&&typeof q.id==='string'&&Number.isInteger(q.color)&&Array.isArray(q.matrix)&&q.matrix.length===16&&q.matrix.every(Number.isFinite)));
  function slug(name){return String(name||'asset_importe').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9_-]+/g,'_').replace(/^_|_$/g,'').slice(0,48)||'asset_importe';}
  // Un export du builder ({kind:'assembly', name, specs}) ne porte NI id, NI tags, NI zones, NI « interior », NI empreinte. Collé tel quel dans le catalogue, il devenait un asset « ville » de
  // trottoir à empreinte 2 x 2 (les toilettes ne sortaient plus comme meuble de maison, et leur volume réel dépassait l'empreinte réservée). On retrouve donc l'asset du catalogue par défaut
  // déjà au catalogue sous le même nom (ou le même id) pour en reprendre les métadonnées : seules les pièces (specs) sont remplacées.
  const metaKey=t=>String(t||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'');
  function templateFor(raw){
    if(!raw)return null;const byName=metaKey(raw.name),byId=metaKey(raw.id);if(!byName&&!byId)return null;
    return catalog.assets.find(a=>(byId&&metaKey(a.id)===byId)||(byName&&metaKey(a.name)===byName)||(byName&&metaKey(a.id.replace(/^furniture_/,''))===byName))||null;
  }
  function assemblyToAsset(parsed,template,tags){const name=String(parsed.name||template&&template.name||'Asset importé').slice(0,64),specs=cleanSpecs(parsed.specs||(parsed.spec?[parsed.spec]:[]));if(!specs.length)throw new Error('Cet assemblage ne contient aucune pièce dans specs.');const id=template&&template.id||slug(name);return{...(template||{}),kind:'assembly',id,name,created:Number(parsed.created)||Date.now(),tags:[...(tags||template&&template.tags||['ville'])],zones:[...(template&&template.zones||['trottoir'])],foot:[...(template&&template.foot||[2,2])],footAuto:true,parts:[],specs,weight:Number(template&&template.weight)||1};}
  function normalize(data){if(!data||!Array.isArray(data.assets))throw new Error('Le catalogue doit contenir un tableau assets.');const ids=new Set(),assets=[];for(const raw of data.assets){let a=raw;if(a&&a.kind==='assembly'&&(!Array.isArray(a.parts)||!a.id||!Array.isArray(a.tags)))try{const tpl=templateFor(a);a=assemblyToAsset(a,tpl,a.tags);console.info('[Assets] assemblage « '+a.name+' » sans id / tags : '+(tpl?'métadonnées reprises de « '+tpl.id+' » (tags '+tpl.tags.join(', ')+')':'aucun asset du même nom, posé comme asset de ville (tags « ville », zone « trottoir »)')+' ; empreinte recalculée d\u2019après les pièces.');}catch(e){console.warn('[Assets] assemblage ignoré :',e.message);continue;}if(!validAsset(a)||ids.has(a.id))continue;ids.add(a.id);assets.push({...a,tags:[...new Set(a.tags.map(String))],parts:a.parts.slice(0,600).map(p=>({...p})),specs:a.specs?cleanSpecs(a.specs):[]});}return{version:Number(data.version)||1,assets};}
  // ---------- publication ----------
  // La version officielle est assets/world-assets/catalog.json. Le navigateur ne garde qu'un BROUILLON, le temps qu'il soit écrit
  // dans ce fichier. Il n'est relu qu'en mode développeur (mount).
  const canWrite=typeof window.showDirectoryPicker==='function';
  let projectDir=null;
  const handleStore=(mode,fn)=>new Promise(res=>{try{
    const open=indexedDB.open('brickworld-dev',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('handles');
    open.onerror=()=>res(null);
    open.onsuccess=()=>{const db=open.result;try{const tx=db.transaction('handles',mode),rq=fn(tx.objectStore('handles'));tx.oncomplete=()=>{db.close();res(rq.result);};tx.onerror=tx.onabort=()=>{db.close();res(null);};}catch(_){db.close();res(null);}};
  }catch(_){res(null);}});
  function restoreDraft(){
    try{const raw=localStorage.getItem(LOCAL_KEY);if(!raw)return false;const d=normalize(JSON.parse(raw));if(!d.assets.length)return false;
      catalog=d;touch();hasDraft=true;statusText='Modifications non publiées ('+catalog.assets.length+' assets). Publie-les pour mettre à jour les props officiels.';return true;
    }catch(e){console.warn('[Assets du monde] brouillon illisible :',e.message);return false;}
  }
  function dropDraft(){hasDraft=false;try{localStorage.removeItem(LOCAL_KEY);}catch(_){}}
  function saveCatalog(){
    touch();hasDraft=true;
    try{localStorage.setItem(LOCAL_KEY,JSON.stringify(catalog));}
    catch(e){console.error('[Assets du monde] brouillon impossible :',e);statusText='Stockage du navigateur saturé : exporte le catalogue pour ne rien perdre.';return false;}
    statusText='Modification non publiée.';return true;
  }
  async function writeCatalog(){
    if(!catalog.assets.length)throw new Error('catalogue vide : rien n’est écrit.');
    const dir=await(await projectDir.getDirectoryHandle('assets')).getDirectoryHandle('world-assets',{create:true});
    const file=await dir.getFileHandle('catalog.json',{create:true});
    const put=async(handle,text)=>{const w=await handle.createWritable();await w.write(text);await w.close();};
    const old=await(await file.getFile()).text();
    if(old)await put(await dir.getFileHandle('catalog.backup.json',{create:true}),old);
    const raw=JSON.stringify(catalog,null,2);
    await put(file,raw);
    dropDraft();lastSignature=raw;
    // Les copies laissées par les anciennes versions ne servent plus une fois le fichier écrit.
    try{localStorage.removeItem(LOCAL_KEY+'.backup');localStorage.removeItem('brickworld.worldAssets.base.v1');}catch(_){}
    let served=null;try{served=await(await fetch(ASSET_URL+'?v='+Date.now(),{cache:'no-store'})).text();}catch(_){}
    statusText=served===raw?'Publié : catalog.json est à jour ('+catalog.assets.length+' assets). Il reste à déployer ce fichier si ton jeu est en ligne.'
      :'catalog.json est écrit, mais le jeu en cours en lit un autre : vérifie que tu as choisi le bon dossier.';
    if(served!==raw)projectDir=null;
  }
  // Après un changement : écriture immédiate si le dossier est déjà autorisé (aucune fenêtre).
  async function autoPublish(){
    try{if(projectDir&&projectSig&&await projectDir.queryPermission({mode:'readwrite'})==='granted')await writeCatalog();}
    catch(e){statusText='Publication impossible : '+e.message;}
  }
  // Clic sur « Publier » : demande le dossier du projet (une seule fois), puis écrit.
  async function publish(){
    if(!canWrite){exportJSON(catalog,'catalog');statusText='Ce navigateur ne peut pas écrire dans le projet. Remplace assets/world-assets/catalog.json par le fichier téléchargé (ou utilise Chrome ou Edge).';render();return;}
    try{
      if(!projectDir||await projectDir.requestPermission({mode:'readwrite'})!=='granted'){
        projectDir=await window.showDirectoryPicker({mode:'readwrite'});
      }
      await projectDir.getDirectoryHandle('assets');   // refuse un dossier qui n'est pas la racine du projet
      await handleStore('readwrite',st=>st.put(projectDir,'project'));
      await writeCatalog();
    }catch(e){
      if(e.name==='NotFoundError'){projectDir=null;statusText='Choisis la racine du projet (le dossier qui contient « assets »).';}
      else if(e.name!=='AbortError')statusText='Publication impossible : '+e.message;
    }
    render();
  }
  const modelKey=(file,library='official',url)=>String(library||'official')+'|'+String(url||('assets/tiles/'+file));
  async function loadModel(file,library='official',url,raw=false){const key=(raw?'raw|':'')+modelKey(file,library,url);if(modelGeometries.has(key))return modelGeometries.get(key);if(modelLoading.has(key))return modelLoading.get(key);const task=(async()=>{if(typeof loadDatModel!=='function'||typeof mergeGeos!=='function')throw new Error('Chargeur LDraw indisponible');const model=await loadDatModel({url:url||'assets/tiles/'+file,file,library});model.rotation.x=Math.PI;model.scale.setScalar(LDRAW_SCALE);model.updateMatrixWorld(true);const parts=[];model.traverse(n=>{if(n.isMesh){const g=n.geometry.clone();g.applyMatrix4(n.matrixWorld);parts.push(g);}});if(!parts.length)throw new Error('Géométrie vide : '+file);const geo=mergeGeos(parts);parts.forEach(g=>g.dispose());geo.computeBoundingBox();if(!raw){const center=geo.boundingBox.getCenter(new THREE.Vector3());geo.translate(-center.x,-geo.boundingBox.min.y,-center.z);geo.computeBoundingBox();}geo.computeBoundingSphere();modelGeometries.set(key,geo);return geo;})();modelLoading.set(key,task);try{return await task;}finally{modelLoading.delete(key);}}
  let builderReady=false;
  async function prepareModels(){
    // Sans catalogue du constructeur, les pièces des « specs » sont introuvables : on l'attend avant de les charger.
    if(!builderReady&&window.BrickBuilder){try{if(typeof BrickBuilder.initialize==='function')await BrickBuilder.initialize();}catch(e){console.warn('[Assets du monde] constructeur de pièces :',e.message);}builderReady=true;}
    const jobs=[],add=(file,library,url,raw=false)=>{const key=(raw?'raw|':'')+modelKey(file,library,url);if(modelGeometries.has(key)||failedModels.has(key))return;jobs.push(loadModel(file,library,url,raw).catch(e=>{failedModels.add(key);console.warn('[Assets LDraw]',e.message);}));};
    for(const a of catalog.assets){for(const p of a.parts)if(p.model)add(p.model,'official');if(a.specs&&window.BrickBuilder)for(const spec of a.specs){const entry=BrickBuilder.getCatalogEntry(spec.id);if(entry)add(entry.file,entry.library,entry.url,true);}}   // pièces d'assemblage : origine LDraw native, comme le builder
    await Promise.all(jobs);try{refreshFoots();}catch(e){console.warn('[Assets du monde] empreintes non recalculées :',e.message);}generation++;return jobs.length;
  }
  // Un asset de ville dont un modèle n'était pas encore chargé n'apparaissait JAMAIS (le chunk était déjà construit) : on reconstruit le décor une fois les modèles prêts.
  function scheduleRefresh(){if(refreshTimer)return;refreshTimer=setTimeout(async()=>{refreshTimer=null;try{await prepareModels();}catch(_){}if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();},250);}
  async function reload(silent=false,force=false){if(loading)return loading;loading=(async()=>{try{const r=await fetch(ASSET_URL+'?v='+Date.now(),{cache:'no-store'});if(!r.ok)throw new Error('HTTP '+r.status);const raw=await r.text();projectSig=hashStr(raw);
      if(hasDraft&&!force){
        const official=normalize(JSON.parse(raw)),known=new Set(catalog.assets.map(a=>a.id)),added=official.assets.filter(a=>!known.has(a.id));lastSignature=raw;
        if(!added.length)return false;
        catalog={version:Math.max(catalog.version,official.version),assets:catalog.assets.concat(added)};touch();
        try{localStorage.setItem(LOCAL_KEY,JSON.stringify(catalog));}catch(e){console.warn('[Assets du monde] nouveaux assets ajoutes au brouillon, mais non sauvegardes :',e);}
        statusText=added.length+' nouvel(s) asset(s) du projet ajoute(s) au brouillon.';failedModels.clear();await prepareModels();if(mounted)render();if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();return true;
      }
      if(raw===lastSignature&&!force)return false;
      catalog=normalize(JSON.parse(raw));touch();lastSignature=raw;failedModels.clear();if(force){dropDraft();statusText='Catalogue du projet rechargé.';}await prepareModels();if(!silent)console.info('[Assets du monde] catalogue actualisé :',catalog.assets.length);if(mounted)render();if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();return true;}catch(e){if(!silent||!projectSig)console.warn('[Assets du monde] '+ASSET_URL+' illisible :',e.message);if(!projectSig&&!hasDraft){statusText='catalog.json est introuvable ou invalide : aucun prop chargé.';if(mounted)render();}return false;}})();try{return await loading;}finally{loading=null;}}
  // Listes dérivées du catalogue : calculées une fois par version, pas à chaque emplacement du monde.
  let memo=new Map(),memoRev='',generation=0;
  const revision=()=>specRev+':'+generation+':'+catalog.assets.length;
  function cached(key,make){
    const rev=revision();if(rev!==memoRev){memo=new Map();memoRev=rev;}
    let v=memo.get(key);if(v===undefined){v=make();memo.set(key,v);}return v;
  }
  const byId=id=>cached('ids',()=>new Map(catalog.assets.map(a=>[a.id,a]))).get(id)||null;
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
  const FRAMES=new Set(['60596']);   // pièces ouvertes : core.js traite une forme « FRAME: » comme un encadrement traversable
  function buildSpecPlan(a,k,register,mode=false){   // mode : false = pièce par pièce ; 0, 1, 2… = fusion par couleur pour ce niveau de détail
    const raw=specRaw(a);if(!raw)return null;
    const rot=new THREE.Matrix4().makeRotationY(k*Math.PI/2),box=new THREE.Box3(),tmp=[];
    for(const [g,q] of raw){const geo=(mode>0?lowOf(g,mode):g).clone();geo.applyMatrix4(new THREE.Matrix4().fromArray(q.matrix).premultiply(rot));geo.computeBoundingBox();box.union(geo.boundingBox);tmp.push([geo,q]);}
    if(box.isEmpty())return null;
    const items=[];
    if(register&&mode!==false){
      // Dessin : une géométrie par couleur (peu d'appels de dessin), simplifiée au loin. Aucune collision ici.
      const byColor=new Map();
      for(const [geo,q] of tmp){let l=byColor.get(q.color);if(!l)byColor.set(q.color,l=[]);l.push(geo);}
      let i=0;
      byColor.forEach((list,color)=>{
        const gb=new THREE.Box3();for(const g of list)gb.union(g.boundingBox);
        const cx=(gb.min.x+gb.max.x)/2,cz=(gb.min.z+gb.max.z)/2,minY=gb.min.y,sz=gb.getSize(new THREE.Vector3());
        for(const g of list)g.translate(-cx,-minY,-cz);
        let geo=list[0];
        if(list.length>1){geo=mergeGeos(list);list.forEach(g=>g.dispose());}
        geo.computeBoundingBox();geo.computeBoundingSphere();
        const key='SPEC:'+(mode===0?'VIS:':'')+a.id+':'+specRev+':'+k+':'+mode+':'+(i++);geoCache[key]=geo;
        items.push({w:r4(sz.x),d:r4(sz.z),h:r4(sz.y),dx:r4(cx-box.min.x),dy:r4(minY-box.min.y),dz:r4(cz-box.min.z),color,key});
      });
    }else if(register){
      // UNE entrée par pièce : sa collision est sa propre boîte (on entre sous un abribus comme dans une construction du joueur).
      // Les pièces identiques (même modèle, même orientation) partagent une géométrie : core.js les instancie, le rendu reste léger.
      for(const [geo,q] of tmp){
        const b=geo.boundingBox,cx=(b.min.x+b.max.x)/2,cz=(b.min.z+b.max.z)/2,minY=b.min.y,sz=b.getSize(new THREE.Vector3());
        const m=q.matrix,key=(FRAMES.has(q.id)?'FRAME:':'')+'SPEC:'+specRev+':'+q.id+':'+k+':'+[0,1,2,4,5,6,8,9,10].map(n=>r4(m[n])).join(',');
        items.push({w:r4(sz.x),d:r4(sz.z),h:r4(sz.y),dx:r4(cx-box.min.x),dy:r4(minY-box.min.y),dz:r4(cz-box.min.z),color:q.color,key});
        if(geoCache[key]){geo.dispose();continue;}
        geo.translate(-cx,-minY,-cz);geo.computeBoundingBox();geo.computeBoundingSphere();geoCache[key]=geo;
      }
    }else tmp.forEach(([geo])=>geo.dispose());
    const size=box.getSize(new THREE.Vector3());
    return{sx:size.x,sy:size.y,sz:size.z,items};
  }
  // Pièces à poser pour l'asset a, tourné de k quarts de tour, centré en (cx,cz), posé sur y : [[w,d,h,x,y,z,couleur,null,clé]] ou null si les modèles ne sont pas prêts.
  function specEntries(a,cx,y,cz,k=0,mode=false){
    k=((Math.round(k)%4)+4)%4;
    const ck=a.id+'|'+k+'|'+mode;let plan=specCache.get(ck);
    if(!plan){plan=buildSpecPlan(a,k,true,mode);if(!plan)return null;specCache.set(ck,plan);}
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
    if(a.specs&&a.specs.length){const e=specEntries(a,x,y,z,0);if(e)return e;if(specPending(a)||window.BrickBuilder&&!builderReady)scheduleRefresh();return[];}   // la construction « specs » fait foi ; « parts » n'est lu que sans elle
    const out=[],n=Math.max(3,Math.min(14,height||7));for(const p of a.parts){if(p.role==='trunk'){for(let k=0;k<n;k++)out.push([p.w,p.d,p.h,x+p.x,y+p.y+k*p.h,z+p.z,trunk||colorOf(p.color)]);}else if(p.role==='canopy'){const level=Number(p.level)||0;out.push([p.w,p.d,p.h,x+p.x,y+(n+level)*H,z+p.z,leaf&&a.id==='tree'?leaf:colorOf(p.color)]);}else{const count=Math.max(1,Math.min(16,Number(p.repeat)||1));for(let k=0;k<count;k++)out.push([p.w,p.d,p.h,x+p.x,y+p.y+k*p.h,z+p.z,colorOf(p.color)]);}}return out;}
  function treeParts(x,y,z,height,leaf,trunk,id='tree'){return assetParts(byId(id),x,y,z,height,leaf,trunk);}
  // bias (optionnel) : multiplicateurs de poids par identifiant d'asset, ex. {tree:1.2,pine:2.5,bush:.6} : le monde favorise les conifères en altitude / au frais, les buissons au sec, les feuillus au humide.
  // Un asset absent de bias garde son poids ; sans bias le tirage est celui d'origine.
  function forestParts(x,y,z,height,leaf,trunk,roll,bias){const choices=cached('forest',()=>catalog.assets.filter(a=>a.tags.includes('forêt')&&(a.parts.length||a.specs&&a.specs.length)));if(!choices.length)return null;const wt=a=>{let n=Math.max(.01,Number(a.weight)||1);const b=bias&&bias[a.id];if(typeof b==='number'&&b>=0)n*=b;return Math.max(.01,n);};const total=choices.reduce((n,a)=>n+wt(a),0);let pick=Math.max(0,Math.min(.999999,roll||0))*total,a=choices[0];for(const item of choices){pick-=wt(item);if(pick<0){a=item;break;}}return assetParts(a,x,y,z,height,leaf,trunk);}
  // ---- Assets de ville : le PLACEMENT est fait par props.js (rues, trottoirs, emplacements alignés sur la trame, sans chevauchement) ----
  // Ici : seulement la définition (cityAsset / cityAssets) et l'émission d'un asset à un emplacement donné (emitCity).
  const warned=new Set();   // messages déjà affichés (une fois chacun)
  const isCityAsset=a=>a&&a.tags.includes('ville')&&(a.parts.length||a.specs&&a.specs.length);
  // ---- Meubles des maisons ----
  // Un meuble = asset « meuble » avec foot [U,V] (U : largeur le long du mur, V : profondeur depuis le mur) et « interior » : {tall, free, rooms:{pièce:[rangs]}}.
  //  · parts : mêmes champs que les autres assets (w, d, h, x, y, z, color, repeat) ; x / z = décalage du CENTRE de la pièce par rapport au centre de l'empreinte, z croissant = en s'éloignant du mur ;
  //    « tile »: true pose une tuile lisse ; couleur « @wood » / « @fabric » / « @cabinet » / « @books » = teinte propre à la pièce de la maison (bois, tissu, façades de placard, livres variés), sinon nom de la palette ou « #RRGGBB ».
  //  · interior.tall : meuble haut (jamais devant une vitre) · interior.free : se pose au milieu de la pièce (tapis, table) au lieu d'être contre un mur.
  //  · interior.rooms : pièces où il apparaît (living, kitchen, bedroom, study, bath) et rang(s) dans la liste de la pièce (rang 1 = placé en premier ; plusieurs rangs = plusieurs exemplaires).
  const BOOK_FALLBACK=[0xC91A09,0x0A3464,0x184632,0xF2CD37,0x582A12,0xA95500];
  function interiorItems(){return cached('interiors',buildInteriorItems);}
  function buildInteriorItems(){
    const snap=h=>typeof H!=='undefined'&&Math.abs(h-H)<1e-6?H:typeof P!=='undefined'&&Math.abs(h-P)<1e-6?P:h;
    return catalog.assets.filter(a=>a.interior&&a.tags.includes('meuble')&&(a.parts.length||a.specs&&a.specs.length)).map(a=>{
      const [U,V]=footOf(a),it=a.interior,rooms={};
      for(const r of Object.keys(it.rooms||{})){const s=[].concat(it.rooms[r]).map(Number).filter(Number.isFinite);if(s.length)rooms[r]=s;}
      return{id:a.id,name:a.name,U,V,tall:!!it.tall,free:!!it.free,rooms,
        entries(cx,cz,y,k){if(!(a.specs&&a.specs.length))return null;const e=specEntries(a,cx,y,cz,k);if(!e&&specPending(a))scheduleRefresh();return e;},   // construction importée : pièces prêtes à poser (null → repli sur draw)
        draw(f,c,rng){
          if(a.specs&&a.specs.length)return;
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
  function cityAssets(){return cached('city',()=>catalog.assets.filter(isCityAsset).map(cityView));}
  // Rotation de f quarts de tour (même convention que props.js : la face avant +z passe vers -x à f=1)
  function rotRect(x,z,w,d,W,D,k){for(let i=0;i<k;i++){const nx=D-(z+d),nz=x,nw=d,nd=w;x=nx;z=nz;w=nw;d=nd;const t=W;W=D;D=t;}return[x,z,w,d];}
  function rotXZ(x,z,k){for(let i=0;i<k;i++){const nx=-z;z=x;x=nx;}return[x,z];}
  // (X,Z) = coin nord-ouest, en coordonnées monde, de l'empreinte DÉJÀ tournée ; le point d'ancrage de l'asset est le centre de l'empreinte.
  // Les pièces sont recalées sur la grille des tenons relativement au coin de l'empreinte : une base 2x2 et un mât 1x1 restent alignés
  // sur les tuiles du trottoir quelle que soit la façon dont x / z ont été écrits dans le JSON.
  // Modèles du catalogue : même règle que les pièces du monde (voir core.js, LOD_TIERS). Niveau 0 : maillage complet ; 1 : simplifié ; ≥ 2 : fusionné
  // dans le maillage du chunk. La version simplifiée d'un modèle n'est calculée qu'une fois par niveau.
  const lowCache=new WeakMap();
  const lowOf=(g,tier)=>{let m=lowCache.get(g);if(!m)lowCache.set(g,m={});return m[tier]||(m[tier]=window.lowDetailGeo?lowDetailGeo(g,tier):g);};
  function addModel(geo,color,x,y,z,tier,tag){
    if(tier>=2&&window.BrickWorldAddFar&&BrickWorldAddFar(geo,color,x,y,z))return null;
    const mat=richChunkMat(color);
    const mesh=new THREE.Mesh(geo,mat);
    const glass=!!(mat.userData&&mat.userData.glass);
    mesh.castShadow=!glass&&tier===0;
    mesh.receiveShadow=!glass&&tier===0;
    if(glass)mesh.renderOrder=3;
    if(tag)Object.assign(mesh.userData,tag);
    BrickWorldAddMesh(mesh,x,y,z);return mesh;
  }
  // Feux : les trois lentilles (transparentes dans le catalogue) sont posées en plastique opaque FONCÉ, avec le rendu normal des
  // briques. On retient leur emplacement pour que traffic.js y pose la couleur VIVE de la lentille allumée.
  const SIGNAL_LENSES={   // couleur dans le catalogue → état (0 vert, 1 orange, 2 rouge), éteinte, allumée
    0x56E646:{state:0,off:'Dark Green',on:'Bright Green'},
    0xF5CD2F:{state:1,off:'Dark Orange',on:'Yellow'},
    0xC91A09:{state:2,off:'Dark Red',on:'Red'}};
  function signalEntries(cx,cz,f,entries){
    if(typeof Palette==='undefined')return entries;
    const lenses=[],out=entries.map(e=>{
      const l=SIGNAL_LENSES[e[6]];if(!l)return e;
      lenses.push({x:e[3],y:e[4],z:e[5],state:l.state,color:Palette.hex(l.on),geo:geoCache[e[8]]});
      const dark=e.slice();dark[6]=Palette.hex(l.off);return dark;
    });
    (window.BrickSignalLenses=window.BrickSignalLenses||new Map()).set(cx+','+cz,{x:cx,z:cz,f,seed,lenses});
    return out;
  }
  function emitCityInner(view,X,Z,f,baseY,tier,put,env){
    const asset=view.asset||view,[fw,fd]=footOf(asset),k=((f|0)%4+4)%4,rw=k&1?fd:fw,rd=k&1?fw:fd,cx=X+rw/2,cz=Z+rd/2,P=env.P,H=env.H;
    const snapH=h=>Math.abs(h-P)<1e-6?P:Math.abs(h-H)<1e-6?H:h;
    if(asset.specs&&asset.specs.length){
      const turn=(4-k)%4,draw=specEntries(asset,cx,baseY,cz,turn,tier||0);
      if(!draw){if(specPending(asset)||!builderReady)scheduleRefresh();return;}
      putEntries(asset.id==='traffic_light'?signalEntries(cx,cz,k,draw):draw,put);
      if(!tier&&window.BrickWorldAddCollider)addColliders(specEntries(asset,cx,baseY,cz,turn));
      return;
    }
    for(const p of asset.parts){
      if(p.model){
        const key=modelKey(p.model,'official'),g=modelGeometries.get(key);
        if(!g){if(!failedModels.has(key))scheduleRefresh();continue;}
        if(!window.BrickWorldAddMesh)continue;
        const geo=(tier>0?lowOf(g,tier):g).clone();if(k)geo.rotateY(-k*Math.PI/2);geo.computeBoundingBox();geo.computeBoundingSphere();
        const o=rotXZ(p.x,p.z,k);addModel(geo,colorOf(p.color),cx+o[0],baseY+p.y,cz+o[1],tier);
        const sz=geo.boundingBox.getSize(new THREE.Vector3());
        if(tier===0&&window.BrickWorldAddCollider)BrickWorldAddCollider(Math.max(.5,sz.x),Math.max(.5,sz.z),sz.y,cx+o[0],baseY+p.y,cz+o[1]);
        continue;
      }
      const h=snapH(p.h),count=Math.max(1,Math.min(16,Number(p.repeat)||1));
      const gx=Math.round(p.x-p.w/2+fw/2),gz=Math.round(p.z-p.d/2+fd/2);   // coin de la pièce sur la grille, relatif au coin de l'empreinte non tournée
      const r=rotRect(gx,gz,p.w,p.d,fw,fd,k),pw=r[2],pd=r[3];
      if(!env.has(pw,pd,h)){if(!failedModels.has('missing:'+pw+'x'+pd+'x'+h)){failedModels.add('missing:'+pw+'x'+pd+'x'+h);console.warn('[Assets de ville] pièce '+pw+'x'+pd+'x'+h+' absente de assets/tiles : élément ignoré ('+asset.id+').');}continue;}
      for(let n=0;n<count;n++)put(pw,pd,h,X+r[0]+pw/2,baseY+p.y+n*h,Z+r[1]+pd/2,colorOf(p.color));
    }
  }
  function emitCity(view,X,Z,f,baseY,tier,put,env){
    try{return emitCityInner(view,X,Z,f,baseY,tier,put,env);}
    catch(e){const id=view&&(view.id||view.asset&&view.asset.id);if(!warned.has('emit'+id)){warned.add('emit'+id);console.error('[Assets de ville] pose impossible :',id,e);}}   // une erreur d'un asset ne doit plus faire perdre tout le décor du chunk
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
    const slots={wood:'Reddish Brown',leg:'Dark Brown',cab:'White',top:'Dark Bluish Gray',rug:'Dark Red',rug2:'Tan',wall:'White',...(a.pal&&a.pal[0])};
    const colorFor=name=>{if(typeof name!=='string'||name[0]!=='@')return colorOf(name);let v=slots[name.slice(1)];if(v==null)return rolePal[name.slice(1)]!=null?rolePal[name.slice(1)]:colorOf('Dark Brown');return colorOf(slots[v]||v);};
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
      statusText='« '+asset.name+' » mis à jour depuis '+file.name+', pas encore publié.';
      await autoPublish();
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
      const previous=catalog;catalog=next;lastSignature='';touch();
      if(!saveCatalog()){catalog=previous;touch();throw new Error(statusText);}
      await prepareModels();
      if(newAsset&&newAsset.specs&&newAsset.specs.length){const foot=specFoot(newAsset);if(foot){newAsset.foot=foot;saveCatalog();}}
      statusText=newAsset?'Asset « '+newAsset.name+' » ajouté, pas encore publié.':'Catalogue importé, pas encore publié.';
      await autoPublish();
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
  // Miniatures : même moteur que la bibliothèque du joueur, une à la fois.
  const thumbs=new Map();let thumbChain=Promise.resolve(),observer=null;
  const CATEGORY_KEY='brickworld.worldAssets.categories.v1';
  const CATEGORY_NAMES={ville:'Ville','forêt':'Forêt',meuble:'Meubles',magasin:'Magasins'};
  let categoryOpen=null;
  function categoryState(){
    if(categoryOpen)return categoryOpen;
    try{categoryOpen=JSON.parse(localStorage.getItem(CATEGORY_KEY))||{};}catch(_){categoryOpen={};}
    return categoryOpen;
  }
  function categoryFor(a){
    const tag=(a.tags||[]).find(t=>String(t).trim());
    if(!tag)return'Autres';
    const key=String(tag).trim().toLocaleLowerCase();
    return CATEGORY_NAMES[key]||key[0].toLocaleUpperCase()+key.slice(1);
  }
  function saveCategoryState(){try{localStorage.setItem(CATEGORY_KEY,JSON.stringify(categoryState()));}catch(_){}}
  function thumbOf(a){
    const key=hashStr(JSON.stringify([a.specs,a.parts]));
    if(!thumbs.has(key)){
      const job=thumbChain.then(async()=>{
        const specs=a.specs&&a.specs.length?a.specs:(await partsToSpecs(a)).specs;
        return URL.createObjectURL(await window.BrickLibrary.thumbnail(specs));
      }).catch(e=>{thumbs.delete(key);console.warn('[Assets du monde] miniature impossible pour « '+a.name+' » :',e.message);return null;});
      thumbs.set(key,job);thumbChain=job;
    }
    return thumbs.get(key);
  }
  function render(){
    if(!root)return;
    if(observer)observer.disconnect();
    root.textContent='';
    const mk=(tag,cls,text,parent)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;if(parent)parent.append(e);return e;};
    const btn=(parent,label,cls,fn)=>{const b=mk('button',cls,label,parent);b.type='button';b.onclick=fn;return b;};
    if(barStatus&&statusText!==shownStatus)barStatus.textContent=shownStatus=statusText;
    const groups=new Map([['Ville',[]],['Forêt',[]],['Meubles',[]],['Magasins',[]],['Autres',[]]]);
    catalog.assets.forEach(a=>{const name=categoryFor(a);if(!groups.has(name))groups.set(name,[]);groups.get(name).push(a);});
    observer='IntersectionObserver' in window?new IntersectionObserver(entries=>entries.forEach(en=>{if(en.isIntersecting){observer.unobserve(en.target);en.target._load();}}),{rootMargin:'160px'}):null;
    if(!catalog.assets.length)mk('p','library-empty lib-wide','Aucun asset dans le catalogue.',root);
    for(const [category,assets] of groups){
      if(!assets.length)continue;
      const section=mk('details','wa-category',null,root),state=categoryState();section.open=state[category]!==false;
      const summary=mk('summary','wa-category-summary',null,section);
      mk('span','wa-category-name',category,summary);mk('span','wa-category-count',String(assets.length),summary);
      section.addEventListener('toggle',()=>{categoryState()[category]=section.open;saveCategoryState();});
      const list=mk('div','library-list lib-grid wa-category-grid',null,section);
      assets.forEach(a=>{
      const card=mk('article','lib-card',null,list),thumb=mk('div','lib-thumb',null,card),ph=mk('span','lib-ph','▦',thumb);
      const n=a.specs&&a.specs.length?a.specs.length:a.parts.length;
      mk('span','lib-badge',n+(n>1?' briques':' brique'),thumb);
      const meta=mk('div','lib-meta',null,card),name=mk('strong','lib-name',a.name,meta);name.title=a.name;
      mk('small','lib-date',a.tags.join(', ')+' · '+footOf(a).join(' x '),meta);
      const actions=mk('div','lib-actions',null,card);
      [['▶','Utiliser','use',()=>useAssembly(a)],['⤓','Exporter','exp',()=>exportAsset(a)],['⤒','Importer','imp',()=>pickFile(f=>importIntoAsset(a,f))]].forEach(([glyph,label,cls,fn])=>{
        const b=btn(actions,null,'lib-btn '+cls,fn);b.title=label+' « '+a.name+' »';b.setAttribute('aria-label',label+' '+a.name);
        mk('span','ic',glyph,b).setAttribute('aria-hidden','true');
      });
      card._load=()=>thumbOf(a).then(url=>{
        if(!card.isConnected)return;
        if(!url){ph.textContent='?';ph.title='Miniature indisponible';return;}
        const img=document.createElement('img');img.className='lib-img';img.alt='';img.src=url;img.onload=()=>ph.replaceWith(img);
      });
      if(observer)observer.observe(card);else card._load();
      });
    }
  }
  // Boutons généraux du catalogue : créés une seule fois, dans la barre fixe du menu.
  function mountActions(bar){
    const add=(label,fn)=>{const b=document.createElement('button');b.type='button';b.className='for-assets';b.textContent=label;b.onclick=fn;bar.append(b);};
    barStatus=bar.querySelector('.bar-status');
    if(!barStatus){barStatus=document.createElement('p');barStatus.className='bar-status';bar.prepend(barStatus);}
    add('Importer un asset',()=>pickFile(importCatalogFile));
    add('Exporter le catalogue',()=>exportJSON(catalog,'catalog'));
    add(canWrite?'Publier dans le projet':'Télécharger catalog.json',()=>{
      if(!hasDraft||confirm('Remplacer le catalog.json du projet par le catalogue affiché ('+catalog.assets.length+' assets) ?'))publish();
    });
    add('Recharger le projet',()=>{if(!hasDraft||confirm('Abandonner les modifications non publiées et recharger catalog.json ?'))reload(false,true);});
  }
  function mount(host,actions){if(!host||mounted)return;mounted=true;root=document.createElement('section');root.className='world-assets-tools';host.append(root);mountActions(actions||host);
    if(!document.getElementById('worldAssetsCategoriesStyle')){const style=document.createElement('style');style.id='worldAssetsCategoriesStyle';style.textContent=`#buildPanel .wa-category{display:block;width:100%;margin:0 0 9px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.035)}#buildPanel .wa-category-summary{display:flex;align-items:center;gap:8px;min-height:38px;padding:0 10px;cursor:pointer;list-style:none;user-select:none;background:rgba(96,116,161,.3);color:#fff}#buildPanel .wa-category-summary::-webkit-details-marker{display:none}#buildPanel .wa-category-name{flex:1;font-weight:700;letter-spacing:.03em}#buildPanel .wa-category-name:before{content:'▸';display:inline-block;margin-right:8px;transition:transform .15s}#buildPanel .wa-category[open] .wa-category-name:before{transform:rotate(90deg)}#buildPanel .wa-category-count{min-width:22px;padding:2px 6px;border-radius:10px;background:rgba(0,0,0,.24);text-align:center;font-size:11px}#buildPanel .wa-category-grid{padding:8px!important;margin:0!important}`;document.head.append(style);}
    if(restoreDraft()){prepareModels().then(()=>{render();if(window.BrickWorldRefreshDecor)window.BrickWorldRefreshDecor();});reload(true);}
    render();
    if(canWrite)handleStore('readonly',st=>st.get('project')).then(h=>{if(h)projectDir=h;});
  }
  // Pour props.js : hauteur (en plaques) et pose d'une construction importée.
  // Une boîte par pièce ; un encadrement ne bloque que par ses deux montants.
  function addColliders(list){
    for(const q of list||[]){
      const [w,d,h,x,y,z,color]=q;
      if(!String(q[8]).startsWith('FRAME:'))BrickWorldAddCollider(w,d,h,x,y,z,color);
      else for(const s of [-1,1])w>=d?BrickWorldAddCollider(.5,d,h,x+s*(w/2-.25),y,z,color):BrickWorldAddCollider(w,.5,h,x,y,z+s*(d/2-.25),color);
    }
  }
  const putEntries=(e,put)=>{for(const q of e)put(q[0],q[1],q[2],q[3],q[4],q[5],q[6],q[8]);};
  const heights=new Map();
  function heightOf(id){
    const a=byId(id);if(!a)return 0;const key=id+'|'+specRev;
    if(!heights.has(key)){const plan=buildSpecPlan(a,0,false);if(!plan)return 0;heights.set(key,Math.ceil(plan.sy/.4-.05));}
    return heights.get(key);
  }
  function placeSpecs(id,cx,y,cz,k,put){const a=byId(id);if(!a)return;const e=specEntries(a,cx,y,cz,k);if(e)putEntries(e,put);else if(specPending(a)||!builderReady)scheduleRefresh();}
  window.BrickWorldAssets=Object.freeze({get revision(){return revision();},heightOf,placeSpecs,reload,worldParts,interiorItems,treeParts,forestParts,cityAsset,cityAssets,emitCity,mount,get catalog(){return catalog;},exportJSON});prepareModels();reload(true);setInterval(()=>{if(mounted)reload(true);},4000);   // relecture périodique : mode développeur seulement
})();
