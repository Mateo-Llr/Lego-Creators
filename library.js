// Bibliothèque de modèles : montée par BuildMenu après la création du catalogue.
//
// Affichage en grille de cartes : une grande miniature en haut, puis les trois boutons
// (Utiliser / Exporter / Supprimer) sur la tranche du bas.
//
// Miniatures :
//   - elles sont rendues en WebGL (384 × 288, WebP), avec un vrai moteur 3D (profondeur, lumière, anti-aliasing) ;
//   - à la sauvegarde d'un assemblage, on photographie les VRAIS objets de la scène (clones des meshes) ;
//   - elles sont stockées dans IndexedDB (blobs), à part des modèles : plus de gros JSON dans localStorage,
//     plus de recalcul à chaque ouverture, et l'affichage passe par des blob: URL mises en cache ;
//   - l'export JSON embarque la miniature, l'import la récupère : le modèle arrive avec sa jolie image ;
//   - les anciens modèles (sans image) en reçoivent une une seule fois, calculée en arrière-plan puis mémorisée.
(()=>{
  'use strict';
  const KEY='brickworld.models.v2',OLD_THUMB_KEY='brickworld.thumbs.v1';
  const TW=384,TH=288,MAX_BOXES=6000,DB_NAME='brickworld-thumbs',STORE='thumbs';

  // ---------- modèles ----------
  const newId=()=>'m'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
  let models=[];try{const v=JSON.parse(localStorage.getItem(KEY)||'[]');if(Array.isArray(v))models=v.filter(m=>m&&typeof m==='object');}catch(_){}
  // Chaque modèle porte un identifiant : il sert de clé à sa miniature.
  if(models.some(m=>!m.id)){models.forEach(m=>{if(!m.id)m.id=newId();});try{localStorage.setItem(KEY,JSON.stringify(models));}catch(_){}}
  const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(models));return true;}catch(e){console.error('[Bibliothèque]',e);alert('Stockage local saturé : impossible de sauvegarder ce modèle.');return false;}};
  const specsOf=m=>m.specs||(m.spec?[m.spec]:[]);
  // Les anciennes miniatures (128×96, base64 dans localStorage) sont abandonnées : elles pesaient lourd et étaient floues.
  try{localStorage.removeItem(OLD_THUMB_KEY);}catch(_){}

  // ---------- miniatures : stockage (IndexedDB + cache mémoire) ----------
  // Miniatures calculées faute de mieux à partir des boîtes de collision (aspect « voxel ») : elles seront refaites
  // dès que la vraie géométrie des pièces est accessible.
  const APPROX_KEY='brickworld.thumbs.approx';
  let approx=new Set();try{approx=new Set(JSON.parse(localStorage.getItem(APPROX_KEY)||'[]'));}catch(_){}
  const saveApprox=()=>{try{localStorage.setItem(APPROX_KEY,JSON.stringify([...approx]));}catch(_){}};
  const mem=new Map();      // id -> Blob (cache ; sert aussi de secours si IndexedDB est indisponible)
  const urls=new Map();     // id -> blob: URL déjà créée
  let dbp=null;
  function openDb(){
    if(dbp)return dbp;
    dbp=new Promise(res=>{
      if(!window.indexedDB)return res(null);
      try{
        const rq=indexedDB.open(DB_NAME,1);
        rq.onupgradeneeded=()=>rq.result.createObjectStore(STORE);
        rq.onsuccess=()=>res(rq.result);
        rq.onerror=rq.onblocked=()=>res(null);
      }catch(_){res(null);}
    });
    return dbp;
  }
  const idb=(mode,fn)=>openDb().then(db=>db?new Promise(res=>{
    try{const tx=db.transaction(STORE,mode),rq=fn(tx.objectStore(STORE));tx.oncomplete=()=>res(rq&&rq.result);tx.onerror=tx.onabort=()=>res(undefined);}
    catch(_){res(undefined);}
  }):undefined);
  const revokeUrl=id=>{const u=urls.get(id);if(u){URL.revokeObjectURL(u);urls.delete(id);}};
  async function putThumb(id,blob){mem.set(id,blob);revokeUrl(id);await idb('readwrite',s=>s.put(blob,id));}
  function dropThumb(id){revokeUrl(id);mem.delete(id);if(approx.delete(id))saveApprox();idb('readwrite',s=>s.delete(id));}
  async function thumbUrl(id){
    if(urls.has(id))return urls.get(id);
    let b=mem.get(id);
    if(!b){b=await idb('readonly',s=>s.get(id));if(!(b instanceof Blob))return null;mem.set(id,b);}
    if(urls.has(id))return urls.get(id);
    const u=URL.createObjectURL(b);urls.set(id,u);return u;
  }
  // Nettoyage : supprime les miniatures orphelines (modèles supprimés ailleurs).
  idb('readonly',s=>s.getAllKeys()).then(keys=>(keys||[]).forEach(k=>{if(!models.some(m=>m.id===k))idb('readwrite',s=>s.delete(k));}));

  const blobToDataUrl=b=>new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(b);});
  function dataUrlToBlob(u){const i=u.indexOf(','),mime=u.slice(5,u.indexOf(';')),bin=atob(u.slice(i+1)),a=new Uint8Array(bin.length);for(let k=0;k<bin.length;k++)a[k]=bin.charCodeAt(k);return new Blob([a],{type:mime});}
  const toBlob=(c,type,q)=>new Promise(res=>c.toBlob(b=>res(b),type,q));

  // ---------- miniatures : rendu WebGL ----------
  // Un seul renderer hors écran, créé à la demande, aux mêmes réglages colorimétriques que le rendu principal.
  let tr=null;
  function getRenderer(){
    if(tr)return tr;
    const r=new THREE.WebGLRenderer({antialias:true,alpha:true});
    r.setPixelRatio(1);r.setSize(TW,TH,false);r.setClearColor(0x000000,0);
    const R=typeof renderer!=='undefined'?renderer:null;
    if(R){
      if('outputColorSpace' in R)r.outputColorSpace=R.outputColorSpace;else if('outputEncoding' in R)r.outputEncoding=R.outputEncoding;
      if('toneMapping' in R){r.toneMapping=R.toneMapping;r.toneMappingExposure=R.toneMappingExposure;}
      if('useLegacyLights' in R)r.useLegacyLights=R.useLegacyLights;
      if('physicallyCorrectLights' in R)r.physicallyCorrectLights=R.physicallyCorrectLights;
    }
    r.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();tr=null;});
    return tr=r;
  }
  function makeLights(r){
    const k=(parseInt(THREE.REVISION)>=165||r.useLegacyLights===false)?Math.PI:1;   // unités de lumière selon la version de three
    const key=new THREE.DirectionalLight(0xffffff,.8*k),fill=new THREE.DirectionalLight(0xbcd0ff,.12*k);
    key.position.set(-.7,1,.5);fill.position.set(.9,.2,-.5);
    return [new THREE.HemisphereLight(0xdfe6f5,0x2a3040,.38*k),key,fill];
  }
  // Cadre la caméra serrée autour de la boîte englobante, objet centré à l'écran.
  function fit(cam,box,el){
    const AZ=Math.PI/4,c=box.getCenter(new THREE.Vector3()),rad=box.getBoundingSphere(new THREE.Sphere()).radius||1;
    const dir=new THREE.Vector3(Math.sin(AZ)*Math.cos(el),Math.sin(el),Math.cos(AZ)*Math.cos(el));
    const pts=[];for(let i=0;i<8;i++)pts.push(new THREE.Vector3(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z));
    const tgt=c.clone(),v=new THREE.Vector3(),X=new THREE.Vector3(),Y=new THREE.Vector3(),Z=new THREE.Vector3();
    const tanH=Math.tan(cam.fov*Math.PI/360);
    let dist=rad*3;
    const place=()=>{cam.position.copy(tgt).addScaledVector(dir,dist);cam.near=Math.max(.01,dist-rad*2);cam.far=dist+rad*2;cam.lookAt(tgt);cam.updateProjectionMatrix();cam.updateMatrixWorld(true);};
    for(let k=0;k<6;k++){
      place();
      let a=Infinity,b=-Infinity,c2=Infinity,d=-Infinity;
      pts.forEach(p=>{v.copy(p).project(cam);if(v.x<a)a=v.x;if(v.x>b)b=v.x;if(v.y<c2)c2=v.y;if(v.y>d)d=v.y;});
      const cx=(a+b)/2,cy=(c2+d)/2,ex=(b-a)/2,ey=(d-c2)/2,hh=dist*tanH,hw=hh*cam.aspect;
      cam.matrixWorld.extractBasis(X,Y,Z);
      tgt.addScaledVector(X,cx*hw).addScaledVector(Y,cy*hh);
      dist=Math.max(rad*1.2,dist*Math.max(ex,ey,1e-3)/.88);
    }
    place();
  }
  async function snapshot(group,box,{el=.52,own=[]}={}){
    if(box.isEmpty())throw new Error('géométrie vide');
    const r=getRenderer(),sc=new THREE.Scene();
    makeLights(r).forEach(l=>sc.add(l));sc.add(group);
    try{
      const cam=new THREE.PerspectiveCamera(26,TW/TH,.01,1000);
      fit(cam,box,el);
      r.render(sc,cam);
      const c=document.createElement('canvas');c.width=TW;c.height=TH;
      c.getContext('2d').drawImage(r.domElement,0,0);                               // copie immédiate (avant que le navigateur ne vide le buffer)
      let b=await toBlob(c,'image/webp',.92);if(!b)b=await toBlob(c,'image/png');
      if(!b)throw new Error('encodage impossible');
      return b;
    }finally{sc.remove(group);own.forEach(o=>{try{o.dispose&&o.dispose();}catch(_){}});}
  }

  // (a) À partir des vrais objets de la scène : clones des meshes, placés à leur matrice monde.
  function snapshotObjects(objs){
    const g=new THREE.Group();
    objs.forEach(o=>{
      o.updateWorldMatrix(true,false);
      const c=o.clone(true);c.matrixAutoUpdate=false;c.matrix.copy(o.matrixWorld);c.matrixWorldNeedsUpdate=true;
      g.add(c);
    });
    g.updateMatrixWorld(true);
    return snapshot(g,new THREE.Box3().setFromObject(g));
  }

  // (b) À partir des specs seules (anciens modèles, fichiers importés sans image) : boîtes de collision en 3D éclairée.
  const partBoxCache=new Map();
  function boxesOf(id){
    if(!partBoxCache.has(id))partBoxCache.set(id,(async()=>{try{const info=await BrickBuilder.getPartInfo(id);return info&&info.boxes||[];}catch(_){return null;}})());
    return partBoxCache.get(id);
  }
  // Vraies pièces : BrickBuilder.previewObject(id,couleur) renvoie une copie colorée (avec la transparence / le métal de la palette)
  // hors du monde. On la place à la matrice sauvegardée, exactement comme dans la construction.
  const hasReal=()=>!!(window.BrickBuilder&&typeof BrickBuilder.previewObject==='function');
  async function snapshotReal(specs){
    if(!hasReal())return null;
    const g=new THREE.Group(),mats=[];let n=0;
    const freeMats=()=>mats.forEach(m=>{try{m.dispose();}catch(_){}});
    try{
      for(const s of specs){
        if(!Array.isArray(s.matrix)||s.matrix.length!==16)continue;
        const c=await BrickBuilder.previewObject(s.id,s.color==null?0xffffff:s.color);
        c.traverse(o=>{if(o.isMesh)(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>m&&mats.push(m));});   // matériaux propres à cette copie
        c.matrixAutoUpdate=false;c.matrix.fromArray(s.matrix);c.matrixWorldNeedsUpdate=true;g.add(c);n++;
      }
      if(!n){freeMats();return null;}
      g.updateMatrixWorld(true);
      return await snapshot(g,new THREE.Box3().setFromObject(g),{own:[{dispose:freeMats}]});
    }catch(e){freeMats();console.warn('[Bibliothèque] rendu réel impossible, repli sur les boîtes :',e&&e.message||e);return null;}
  }
  async function snapshotSpecs(specs){
    if(!window.BrickBuilder||typeof BrickBuilder.getPartInfo!=='function')throw new Error('BrickBuilder indisponible');
    if(typeof BrickBuilder.initialize==='function')await BrickBuilder.initialize();
    const real=await snapshotReal(specs);
    if(real)return {blob:real,approx:false};
    return {blob:await snapshotBoxes(specs),approx:true};
  }
  async function snapshotBoxes(specs){
    if(!window.BrickBuilder||typeof BrickBuilder.getPartInfo!=='function')throw new Error('BrickBuilder indisponible');
    if(typeof BrickBuilder.initialize==='function')await BrickBuilder.initialize();
    const m4=new THREE.Matrix4(),items=[];
    for(const s of specs){
      if(!Array.isArray(s.matrix)||s.matrix.length!==16)continue;
      const local=await boxesOf(s.id);
      m4.fromArray(s.matrix);
      const list=local&&local.length?local:[{min:[-.5,0,-.5],max:[.5,1.2,.5]}];      // pièce inconnue : simple pavé
      const n=Number(s.color),col=new THREE.Color(Number.isFinite(n)?n:0x9aa3b2);
      for(const b of list){
        const sz=[0,1,2].map(k=>Math.abs(b.max[k]-b.min[k])||.001),ctr=[0,1,2].map(k=>(b.max[k]+b.min[k])/2);
        const m=new THREE.Matrix4().compose(new THREE.Vector3(ctr[0],ctr[1],ctr[2]),new THREE.Quaternion(),new THREE.Vector3(sz[0],sz[1],sz[2])).premultiply(m4);
        if(m.elements.every(Number.isFinite))items.push({m,col,vol:sz[0]*sz[1]*sz[2]});
      }
    }
    if(!items.length)throw new Error('aucune brique dessinable');
    if(items.length>MAX_BOXES){items.sort((a,b)=>b.vol-a.vol);items.length=MAX_BOXES;}
    const geo=new THREE.BoxGeometry(1,1,1),mat=new THREE.MeshStandardMaterial({roughness:.55,metalness:.05});
    const inst=new THREE.InstancedMesh(geo,mat,items.length);inst.frustumCulled=false;
    const box=new THREE.Box3(),p=new THREE.Vector3();
    items.forEach((it,i)=>{
      inst.setMatrixAt(i,it.m);inst.setColorAt(i,it.col);
      for(let k=0;k<8;k++)box.expandByPoint(p.set(k&1?.5:-.5,k&2?.5:-.5,k&4?.5:-.5).applyMatrix4(it.m));
    });
    inst.instanceMatrix.needsUpdate=true;if(inst.instanceColor)inst.instanceColor.needsUpdate=true;
    const g=new THREE.Group();g.add(inst);
    return snapshot(g,box,{own:[geo,mat,inst]});
  }

  // Maillage d'une zone de terrain (utilisé pour l'import dans le monde ET pour la miniature).
  function buildTerrain(t,x0,z0,shaded){
    const g=new THREE.BufferGeometry(),v=[],idx=[],col=[];
    let lo=Infinity,hi=-Infinity;t.heights.forEach(h=>{if(h<lo)lo=h;if(h>hi)hi=h;});
    const range=hi-lo;
    for(let z=0;z<t.h;z++)for(let x=0;x<t.w;x++){
      const h=t.heights[z*t.w+x];
      v.push(x0+(t.maxX-t.minX)*x/(t.w-1),h,z0+(t.maxZ-t.minZ)*z/(t.h-1));
      if(shaded){const k=range>1e-6?(h-lo)/range:.5;col.push((60+90*k)/255,(115+75*k)/255,(50+40*k)/255);}
    }
    for(let z=0;z<t.h-1;z++)for(let x=0;x<t.w-1;x++){const a=z*t.w+x,b=a+1,c=a+t.w,d=c+1;idx.push(a,c,b,b,c,d);}
    g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));
    if(shaded)g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
    g.setIndex(idx);g.computeVertexNormals();
    const mat=new THREE.MeshStandardMaterial(shaded?{vertexColors:true,roughness:1,side:THREE.DoubleSide}:{color:0x58ab41,roughness:1,side:THREE.DoubleSide});
    return new THREE.Mesh(g,mat);
  }
  function snapshotTerrain(t){
    if(!t||!t.w||!t.h||!Array.isArray(t.heights))throw new Error('terrain invalide');
    const mesh=buildTerrain(t,0,0,true),g=new THREE.Group();g.add(mesh);g.updateMatrixWorld(true);
    return snapshot(g,new THREE.Box3().setFromObject(g),{el:.9,own:[mesh.geometry,mesh.material]});
  }
  const makeThumb=async m=>m.kind==='terrain'?{blob:await snapshotTerrain(m.terrain),approx:false}:snapshotSpecs(specsOf(m));

  // ---------- miniatures : génération différée (anciens modèles / imports sans image) ----------
  // Une seule à la fois, pendant les temps morts, seulement pour les cartes visibles ; le résultat est mémorisé.
  const pending=new Map(),failed=new Set(),upgradeTried=new Set();
  let chain=Promise.resolve();
  const idle=()=>new Promise(r=>{if(window.requestIdleCallback)requestIdleCallback(()=>r(),{timeout:250});else setTimeout(r,30);});
  async function realAvailable(m){return hasReal();}
  function ensureThumb(m){
    return thumbUrl(m.id).then(async u=>{
      const upgrade=!!u&&approx.has(m.id)&&m.kind!=='terrain'&&!upgradeTried.has(m.id)&&await realAvailable(m);
      if(u&&!upgrade)return u;
      if(upgrade)upgradeTried.add(m.id);
      if(!u&&failed.has(m.id))return null;
      if(!pending.has(m.id)){
        const p=chain=chain.then(async()=>{
          await idle();
          if(!models.includes(m))return u||null;                                    // supprimé entre-temps
          const r=await makeThumb(m);
          if(!models.includes(m))return null;
          await putThumb(m.id,r.blob);
          if(r.approx)approx.add(m.id);else approx.delete(m.id);saveApprox();
          return thumbUrl(m.id);
        }).catch(e=>{if(!u)failed.add(m.id);console.warn('[Bibliothèque] miniature impossible pour « '+m.name+' » :',e&&e.message||e);return u||null;})
          .finally(()=>pending.delete(m.id));
        pending.set(m.id,p);
      }
      return pending.get(m.id);
    });
  }

  // ---------- styles de la grille ----------
  if(!document.getElementById('libraryGridStyle')){
    const style=document.createElement('style');style.id='libraryGridStyle';
    style.textContent=`
.library-list.lib-grid{display:grid!important;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:10px;align-items:start}
.lib-card{container-type:inline-size;display:flex;flex-direction:column;min-width:0;overflow:hidden;border:1px solid rgba(127,127,127,.4);border-radius:10px;background:rgba(127,127,127,.1)}
.lib-thumb{position:relative;aspect-ratio:4/3;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 38%,#34415c,#1a2132);overflow:hidden}
.lib-img{display:block;width:100%;height:100%;object-fit:contain}
.lib-ph{font-size:28px;opacity:.45}
.lib-badge{position:absolute;left:6px;top:6px;padding:3px 7px;border-radius:99px;background:rgba(0,0,0,.62);color:#fff;font:600 11px/1 system-ui,sans-serif}
.lib-meta{padding:6px 9px 6px;min-width:0}
.lib-name{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lib-date{display:block;opacity:.6;font-size:11px}
.lib-actions{display:flex;border-top:1px solid rgba(127,127,127,.4)}
.lib-btn{flex:1 1 0;min-width:0;display:flex;align-items:center;justify-content:center;gap:4px;padding:9px 2px;border:0;border-left:1px solid rgba(127,127,127,.4);background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer}
.lib-btn:first-child{border-left:0}
.lib-btn:hover{background:rgba(127,127,127,.25)}
.lib-btn:focus-visible{outline:2px solid #5aa2ff;outline-offset:-2px}
.lib-btn:disabled{opacity:.5;cursor:wait}
.lib-btn.use{background:var(--library-accent,#2f6fe4);color:#fff;font-weight:600}
.lib-btn.use:hover{filter:brightness(1.12)}
.lib-btn.del:hover{background:rgba(214,64,64,.9);color:#fff}
.lib-btn .ic{font-size:17px;line-height:1}
.lib-wide{grid-column:1/-1}
.lib-bar{position:sticky;top:0;z-index:30;display:flex;flex-direction:column;gap:6px;box-sizing:border-box;padding:8px 10px;margin:0 0 8px;background:rgba(12,20,44,.96);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);border-bottom:1px solid rgba(127,127,127,.4);box-shadow:0 4px 10px rgba(0,0,0,.35)}
.lib-bar[hidden]{display:none}
.lib-bar-row{display:flex;gap:8px}
.lib-bar-row>button{flex:1 1 0;min-width:0;margin:0}
.lib-bar .library-status{margin:0;font-size:12px;opacity:.85}
.lib-import{padding:8px;border-radius:8px;border:1px solid #2e7d32;background:#2e7d32;color:#fff;font:inherit;cursor:pointer}
.lib-import:hover{filter:brightness(1.12)}
`;
    document.head.appendChild(style);
  }

  // ---------- panneau ----------
  let host=null,root=null,mode=null,holding=false;   // mode='part' : en attente d'un clic sur une pièce ; holding : un assemblage est « en main »
  const button=(label,fn,cls='')=>{const b=document.createElement('button');b.type='button';b.className='library-button '+cls;b.textContent=label;b.addEventListener('click',fn);return b;};
  async function exportModel(m){
    const {id,...data}=m;                                                      // l'identifiant interne n'a pas à voyager dans le fichier
    try{if(await ensureThumb(m)){const b=mem.get(m.id);if(b)data.thumb=await blobToDataUrl(b);}}catch(_){}   // la miniature voyage avec le modèle
    const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=(m.name||'modele')+'.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  function mount(target){
    if(!target||root&&root.isConnected)return;
    host=target;
    root=document.createElement('section');root.className='library-tools';
    const panel=document.createElement('div');panel.className='library-panel';
    panel.innerHTML='<div class="library-head"><div><h3>Ma bibliothèque de modèles</h3><p>Conserve des objets physiques dans ce navigateur.</p></div></div><div class="library-list lib-grid"></div>';
    root.append(panel);target.append(root);
    const list=panel.querySelector('.library-list');

    // Barre fixe en haut du menu : toujours visible quel que soit le défilement.
    // Elle est posée en tête du conteneur qui défile (ou, à défaut, en tête de la bibliothèque).
    const old=document.getElementById('libraryStickyBar');if(old)old.remove();
    const bar=document.createElement('div');bar.id='libraryStickyBar';bar.className='lib-bar';
    const row=document.createElement('div');row.className='lib-bar-row';
    const status=document.createElement('p');status.className='library-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.textContent='Choisis une action.';
    bar.append(row,status);
    const say=t=>status.textContent=t;
    let scroller=null;
    for(let el=target;el&&el!==document.body&&el!==document.documentElement;el=el.parentElement){if(/(auto|scroll|overlay)/.test(getComputedStyle(el).overflowY)){scroller=el;break;}}
    if(scroller)scroller.prepend(bar);else root.prepend(bar);
    if(scroller){   // la barre recouvre les marges internes du conteneur : plus d'écart où l'on verrait défiler le contenu
      const cs=getComputedStyle(scroller),pt=parseFloat(cs.paddingTop)||0,pl=parseFloat(cs.paddingLeft)||0,pr=parseFloat(cs.paddingRight)||0;
      bar.style.top=(-pt)+'px';bar.style.margin=(-pt)+'px '+(-pr)+'px 8px '+(-pl)+'px';
      bar.style.padding=(8+pt)+'px '+(10+pr)+'px 8px '+(10+pl)+'px';
    }
    if(window.ResizeObserver)new ResizeObserver(()=>{bar.hidden=!root.offsetWidth;}).observe(root);   // la barre se cache avec la bibliothèque

    row.append(button('Sauvegarder un objet',()=>{mode='part';say('Clique directement sur une pièce construite dans le monde. Échap pour annuler.');},'primary'));

    // « Détruire une structure » existe déjà dans le menu de construction : on déplace ce bouton (avec son comportement) dans la barre.
    // S'il est introuvable, un bouton équivalent est créé (destruction de toute la structure connectée à la pièce cliquée).
    const findDestroy=()=>[...document.querySelectorAll('button')].find(b=>!bar.contains(b)&&/d[ée]truire/i.test(b.textContent||'')&&/structure/i.test(b.textContent||''));
    const stripEmoji=el=>{const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);for(let n=w.nextNode();n;n=w.nextNode())n.nodeValue=n.nodeValue.replace(/[\p{Extended_Pictographic}\uFE0F\u200D\u2716\uFF0B]/gu,'').replace(/^\s+/,'');};
    const adopt=b=>{stripEmoji(b);row.append(b);b.style.flex='1 1 0';b.style.minWidth='0';b.style.margin='0';};
    const first=findDestroy();
    if(first)adopt(first);
    else{
      const mo=new MutationObserver(()=>{const b=findDestroy();if(b){mo.disconnect();clearTimeout(timer);adopt(b);}});
      mo.observe(document.body,{childList:true,subtree:true});
      const timer=setTimeout(()=>{mo.disconnect();if(!findDestroy()&&!row.querySelector('.lib-own-destroy'))row.append(button('Détruire une structure',()=>{mode='destroy';say('Clique sur une pièce : toute la structure connectée sera détruite. Échap pour annuler.');},'lib-own-destroy'));},6000);
    }

    // Carte d'un modèle : miniature, nom, puis les trois boutons sur la tranche du bas.
    const observer='IntersectionObserver' in window?new IntersectionObserver(entries=>entries.forEach(en=>{
      if(en.isIntersecting){observer.unobserve(en.target);if(en.target._load)en.target._load();}
    }),{rootMargin:'160px'}):null;
    function card(m,i){
      const el=document.createElement('article');el.className='lib-card';
      const thumb=document.createElement('div');thumb.className='lib-thumb';
      const ph=document.createElement('span');ph.className='lib-ph';ph.textContent=m.kind==='terrain'?'⛰':'▦';thumb.append(ph);
      const badge=document.createElement('span');badge.className='lib-badge';
      badge.textContent=m.kind==='terrain'?'Terrain':(specsOf(m).length||1)+' brique'+((specsOf(m).length||1)>1?'s':'');
      thumb.append(badge);
      const meta=document.createElement('div');meta.className='lib-meta';
      const name=document.createElement('strong');name.className='lib-name';name.textContent=m.name;name.title=m.name;
      const date=document.createElement('small');date.className='lib-date';date.textContent=new Date(m.created||Date.now()).toLocaleDateString();
      meta.append(name,date);
      const bar=document.createElement('div');bar.className='lib-actions';
      const act=(glyph,label,cls,fn)=>{
        const b=document.createElement('button');b.type='button';b.className='lib-btn '+cls;b.title=label+' « '+m.name+' »';b.setAttribute('aria-label',label+' '+m.name);
        const g=document.createElement('span');g.className='ic';g.setAttribute('aria-hidden','true');g.textContent=glyph;
        b.append(g);b.addEventListener('click',fn);return b;
      };
      bar.append(
        act('▶','Utiliser','use',()=>importModel(m)),
        act('⤓','Exporter','exp',()=>exportModel(m)),
        act('🗑','Supprimer','del',()=>{if(!confirm('Supprimer « '+m.name+' » de la bibliothèque ?'))return;models.splice(models.indexOf(m),1);dropThumb(m.id);save();render();}));
      el.append(thumb,meta,bar);
      el._load=()=>ensureThumb(m).then(url=>{
        if(!el.isConnected)return;
        if(!url){ph.textContent='?';ph.title='Miniature indisponible';return;}
        const img=document.createElement('img');img.className='lib-img';img.alt='';img.decoding='async';img.src=url;
        img.onload=()=>{ph.remove();thumb.insertBefore(img,badge);};
      });
      if(observer)observer.observe(el);else el._load();
      return el;
    }
    function importFromFile(){
      const inp=document.createElement('input');inp.type='file';inp.accept='application/json,.json';
      inp.onchange=()=>{const f=inp.files&&inp.files[0];if(!f)return;const r=new FileReader();
        r.onload=async()=>{try{
          const m=JSON.parse(r.result);
          if(!m||typeof m!=='object'||Array.isArray(m))throw new Error('invalid');
          if(m.kind==='terrain'?!m.terrain:!specsOf(m).length)throw new Error('invalid');
          const t=m.thumb;delete m.thumb;m.id=newId();models.push(m);
          if(!save()){models.pop();return;}
          if(typeof t==='string'&&/^data:image\/(webp|png|jpeg);base64,/.test(t)&&t.length<900000){try{await putThumb(m.id,dataUrlToBlob(t));}catch(_){}}
          render();say('Modèle importé : '+(m.name||'sans nom'));
        }catch(e){say('Import impossible : fichier invalide.');}};
        r.readAsText(f);};
      inp.click();
    }
    function render(){
      if(observer)observer.disconnect();
      list.textContent='';
      if(!models.length){const empty=document.createElement('p');empty.className='library-empty lib-wide';empty.textContent='Aucun modèle sauvegardé pour le moment.';list.append(empty);}
      models.forEach((m,i)=>list.append(card(m,i)));
      const importBtn=document.createElement('button');importBtn.type='button';importBtn.className='lib-import lib-wide';importBtn.textContent='Importer un fichier';
      importBtn.addEventListener('click',importFromFile);list.append(importBtn);
    }
    function askName(fallback){const value=prompt('Nom du modèle :',fallback);return value&&value.trim()?value.trim().slice(0,64):null;}
    async function savePart(object){
      const members=window.BrickBuilder&&typeof BrickBuilder.getConnectedParts==='function'
        ?BrickBuilder.getConnectedParts(object):[object];
      const unique=[...new Set((members&&members.length?members:[object]).filter(o=>o&&o.userData&&o.userData.partId))];
      if(!unique.length){say('Aucune brique de construction valide dans cet assemblage.');return;}
      scene.updateMatrixWorld(true);
      const specs=unique.map(o=>{
        o.updateWorldMatrix(true,false);
        return {kind:'part',id:o.userData.partId,color:(o.userData.partColor==null?0xffffff:o.userData.partColor),matrix:o.matrixWorld.toArray()};
      });
      const name=askName(unique.length>1?'Assemblage ('+unique.length+' briques)':(unique[0].userData.partName||unique[0].userData.partId));
      if(!name)return;
      mode=null;
      const model={id:newId(),kind:'assembly',name,created:Date.now(),specs};
      // Photo prise maintenant, à partir des vrais objets de la scène, et rangée à part du modèle.
      try{await putThumb(model.id,await snapshotObjects(unique));approx.delete(model.id);saveApprox();}
      catch(e){console.warn('[Bibliothèque] photo directe impossible, miniature calculée plus tard :',e&&e.message||e);}
      models.push(model);
      if(save()){render();say('Assemblage sauvegardé : '+unique.length+' briques.');}
      else{models.pop();dropThumb(model.id);}
    }
    function importModel(m){
      if(m.kind==='assembly'||m.kind==='part'){
        const specs=JSON.parse(JSON.stringify(m.specs||(m.spec?[m.spec]:[])));
        if(!specs.length){say('Ce modèle ne contient aucune brique.');return;}
        if(!window.BrickBuilder||typeof BrickBuilder.prepareAssembly!=='function'){
          say('Le système de placement des assemblages est indisponible.');return;
        }
        // Le prévisualiseur d'assemblage est piloté par le mode construction :
        // l'activer avant de préparer le ghost évite un import silencieux hors mode B.
        if(typeof window.setBuildMode==='function')window.setBuildMode(true);
        const useButtons=list.querySelectorAll('.lib-btn.use');
        useButtons.forEach(b=>b.disabled=true);
        say('Préparation de '+specs.length+' briques…');
        BrickBuilder.prepareAssembly(specs).then(ok=>{
          useButtons.forEach(b=>b.disabled=false);
          if(ok){
            mode=null;holding=true;
            say('Modèle prêt : '+specs.length+' briques. Déplace la souris dans le monde puis clique pour poser tout l’assemblage. Échap pour l’annuler. Le panneau peut rester ouvert.');
          }else{
            const missing=specs.filter(s=>!BrickBuilder.list().some(p=>p.id===s.id)).map(s=>s.id);
            say(missing.length?'Import impossible : pièces absentes du catalogue ('+missing.join(', ')+').':'Import impossible : vérifie les identifiants, couleurs et matrices du modèle.');
          }
        }).catch(e=>{useButtons.forEach(b=>b.disabled=false);say('Erreur de préparation : '+(e&&e.message||e));console.error('[Bibliothèque] import',e);});
      }
      else{
        const t=m.terrain,x0=(window.pl&&pl.x||0)+3,z0=(window.pl&&pl.z||0)+3;
        const mesh=buildTerrain(t,x0,z0,false);mesh.receiveShadow=true;mesh.userData.savedTerrain=true;scene.add(mesh);
        say('Zone importée sous forme de relief visuel. Les collisions de terrain sauvegardé ne sont pas encore prises en charge.');
      }}
    function onPick(e){
      if((mode!=='part'&&mode!=='destroy')||panel.hidden||e.button!==0||e.target!==renderer.domElement)return;
      e.preventDefault();e.stopPropagation();
      const rc=new THREE.Raycaster(),mouse=new THREE.Vector2(e.clientX/innerWidth*2-1,-(e.clientY/innerHeight)*2+1);rc.setFromCamera(mouse,cam);
      const hit=rc.intersectObjects(BrickBuilder.getPlacedObjects(),true)[0];
      if(!hit){say('Aucun objet physique touché. Clique sur une pièce construite.');return;}
      let object=hit.object;while(object&&!object.userData.partPlacement)object=object.parent;
      if(!object){say('Objet non '+(mode==='destroy'?'destructible.':'sauvegardable individuellement.'));return;}
      if(mode==='destroy'){const n=BrickBuilder.destroyConnected(object);mode=null;say(n?'Structure détruite ('+n+' pièce'+(n>1?'s':'')+').':'Rien à détruire ici.');return;}
      savePart(object);
    }
    // Lâche l'assemblage tenu en main (sans effet s'il a déjà été posé).
    function dropHeld(){
      const B=window.BrickBuilder;
      if(!B||typeof B.cancelAssembly!=='function')return false;
      try{B.cancelAssembly();return true;}catch(err){console.warn('[Bibliothèque] cancelAssembly a échoué',err);return false;}
    }
    addEventListener('keydown',e=>{
      if(e.key!=='Escape')return;
      if(mode){mode=null;say('Sélection annulée.');}
      if(holding){holding=false;say(dropHeld()?'Modèle reposé : rien n’est plus en main.':'Impossible de lâcher le modèle automatiquement.');}
    });
    renderer.domElement.addEventListener('pointerup',onPick,true);
    render();
  }
  window.BrickLibrary=Object.freeze({mount});
  // BuildMenu crée le catalogue de façon asynchrone ; si le script arrive après, il attend l'appel mount.
})();
