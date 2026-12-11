// ==========================================================================
// Menu de construction (panneau .side-panel du menu Personnage, onglets .char-tab, palette de briques de palette.js).
//   · Onglet Pièces : recherche, filtres par catégorie (+ « Récentes »), vignettes 3D cadrées au plus près de la pièce,
//     trois tailles de cartes (mémorisées), nom lisible sous chaque vignette, légende détaillée de la pièce choisie.
//   · Le menu ne se ferme JAMAIS tout seul : ni au clic dans le monde (on peut poser des pièces menu ouvert), ni ailleurs.
//     On le ferme avec ✕, Échap, ou le bouton de la barre.
//   · La molette fait défiler le menu et ne zoome plus la caméra tant que le curseur est dessus.
// Le style est injecté ici (balise <style id="buildMenuStyle">) : aucun changement de styles.css n'est nécessaire.
// À charger APRÈS app.js. Dépend de : THREE, renderer, scene, COLORS, NAMES, BrickBuilder (previewObject), globales `color` et `ui()`.
//
// API (window.BuildMenu) : toggle(onglet) · open(onglet) · close() · refresh() · build()
// Les miniatures sont rendues une par une, cartes visibles d'abord, seulement quand le menu est ouvert ; elles sont
// refaites (cartes estompées en attendant) quand la couleur change.
// ==========================================================================
(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const panel=$('buildPanel'),pieceBtn=$('pieceBtn'),colorBtn=$('colorBtn'),typeHost=$('typeOptions'),toolsHost=$('buildToolsHost'),
        caption=$('buildCaption'),closeBtn=$('buildClose'),dot=$('buildTabDot'),bar=$('bar');
  if(!panel||!typeHost||typeof THREE==='undefined'||typeof renderer==='undefined'||!window.BrickBuilder||typeof BrickBuilder.previewObject!=='function'){
    console.warn('[Menu construction] dépendances manquantes.');return;
  }
  const body=panel.querySelector('.char-body'),
        tabs=[...panel.querySelectorAll('.char-tab')],groups=[...panel.querySelectorAll('.option-group')];
  const items=[],byId=new Map(),sections=[];   // items : { part, button, slot, img, key, failed, error, hidden, hay, home }
  let tab='parts',built=false,category='all',query='',lastSelected=null;
  const hexOf=i=>'#'+COLORS[i].toString(16).padStart(6,'0');
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));

  // ---------- préférences (taille des cartes, pièces récentes) ----------
  const PREFS_KEY='brickworld.buildMenu',MAX_RECENT=12;
  const prefs=(()=>{try{return JSON.parse(localStorage.getItem(PREFS_KEY)||'{}')||{};}catch(_){return {};}})();
  if(!['s','m','l'].includes(prefs.size))prefs.size='m';
  if(!Array.isArray(prefs.recent))prefs.recent=[];
  const savePrefs=()=>{try{localStorage.setItem(PREFS_KEY,JSON.stringify(prefs));}catch(_){}};

  // ---------- style ----------
  // Côté de l'écran où le menu est collé : 'right' ou 'left'.
  const SIDE='right',OPP=SIDE==='right'?'left':'right',SLIDE=SIDE==='right'?'28px':'-28px';
  const CSS=`
/* Panneau pleine hauteur, collé au bord de l'écran. Aucune bordure ni arrondi côté écran (gain de place) :
   seul le côté qui donne sur le monde a un liseré. */
#buildPanel.side-panel{position:fixed;top:0;bottom:0;${SIDE}:0;${OPP}:auto;height:auto;max-height:none;margin:0;transform:none;
  width:min(92vw,clamp(340px,32vw,580px));max-width:none;box-sizing:border-box;z-index:40;overflow:hidden;
  padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);
  border:0;border-${OPP}:3px solid #1e5aa8;border-radius:0;
  background:linear-gradient(180deg,#141d58 0%,#0c1340 55%,#0a1033 100%);
  box-shadow:${SIDE==='right'?'-14px':'14px'} 0 36px rgba(0,0,0,.5)}
#buildPanel.side-panel:not([hidden]){display:flex;flex-direction:column;animation:bm-in .22s ease-out}
#buildPanel.side-panel>*{flex:none}
#buildPanel.side-panel>.char-body{flex:1 1 auto;min-height:0;max-height:none;overflow-y:auto}
@keyframes bm-in{from{transform:translateX(${SLIDE});opacity:0}to{transform:none;opacity:1}}
#buildPanel[data-size="s"]{--bm-card:84px}
#buildPanel[data-size="m"]{--bm-card:116px}
#buildPanel[data-size="l"]{--bm-card:156px}
#buildPanel .char-body{padding-left:10px;padding-right:10px;overscroll-behavior:contain;touch-action:pan-y;scrollbar-width:thin;scrollbar-color:#2c6fe0 transparent}
.bm-tools{position:sticky;top:0;z-index:3;display:flex;flex-direction:column;gap:8px;padding:8px 4px 10px;margin:0 -4px 4px;
  background:rgba(10,16,51,.97);border-bottom:2px dotted rgba(255,255,255,.2)}
.bm-row{display:flex;gap:8px;align-items:center}
.bm-search{flex:1;min-width:0;position:relative;display:flex;align-items:center}
.bm-search svg{position:absolute;left:13px;width:18px;height:18px;pointer-events:none;opacity:.8;color:#cfe0ff}
.bm-search input{width:100%;box-sizing:border-box;height:42px;padding:0 40px 0 40px;border-radius:21px;border:3px solid #1e5aa8;
  background:#0a1033;color:#fff;font:600 16px/1 'Bree Serif',Georgia,serif;outline:none;-webkit-appearance:none;appearance:none}
.bm-search input::placeholder{color:#8fa4d8}
.bm-search input::-webkit-search-cancel-button{display:none}
.bm-search input:focus{border-color:#f5c928;box-shadow:0 0 0 3px rgba(245,201,40,.28)}
.bm-clear{position:absolute;right:7px;width:28px;height:28px;border-radius:50%;border:0;padding:0;background:#d3181e;color:#fff;cursor:pointer;font:700 14px/1 sans-serif}
.bm-clear:hover{filter:brightness(1.15)}
.bm-size{display:flex;gap:4px;flex:none}
.bm-size button{width:38px;height:38px;border-radius:11px;border:3px solid #1e5aa8;background:#0a1033;color:#cfe0ff;cursor:pointer;display:grid;place-items:center;padding:0}
.bm-size button svg{width:18px;height:18px}
.bm-size button:hover{border-color:#3d86ff}
.bm-size button[aria-pressed="true"]{border-color:#f5c928;background:#1c2a6e;color:#f5c928}
.bm-chips{display:flex;flex-wrap:wrap;gap:5px;padding:1px;max-height:34vh;overflow-y:auto;scrollbar-width:none;overscroll-behavior:contain}
.bm-chips::-webkit-scrollbar{display:none}
.bm-chip{flex:none;border:3px solid #1e5aa8;background:#0a1033;color:#dfe8ff;border-radius:999px;padding:2px 10px;
  font:600 13px/1.25 'Bree Serif',Georgia,serif;cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s,transform .12s}
.bm-chip small{opacity:.6;margin-left:5px;font-size:11px}
.bm-chip:hover{border-color:#3d86ff;transform:translateY(-1px)}
.bm-chip[aria-pressed="true"]{background:#f5c928;border-color:#f5c928;color:#1b2030}
.bm-cat{position:sticky;top:var(--bm-tools-h,0px);z-index:2;margin:0 -4px;padding:12px 8px 6px;background:rgba(12,19,64,.96);font:400 20px/1.1 'Lilita One','Bree Serif',sans-serif;color:#f5c928;letter-spacing:.3px;text-align:left}
.bm-cat small{margin-left:8px;font:600 13px 'Bree Serif',serif;color:#8fa4d8;letter-spacing:0}
.bm-grid{display:grid;gap:10px;padding-top:6px;grid-template-columns:repeat(auto-fill,minmax(var(--bm-card,116px),1fr));padding-bottom:6px}
.bm-card{appearance:none;-webkit-appearance:none;display:flex;flex-direction:column;gap:6px;padding:7px 7px 8px;border-radius:18px;
  border:3px solid #1e5aa8;background:rgba(255,255,255,.05);color:#fff;font:inherit;text-align:center;cursor:pointer;position:relative;
  transition:transform .12s ease,border-color .12s ease,background .12s ease,box-shadow .12s ease}
.bm-card:hover{transform:translateY(-2px);border-color:#3d86ff;background:rgba(61,134,255,.14)}
.bm-card:focus-visible{outline:3px solid #f5c928;outline-offset:2px}
.bm-card.on{border-color:#f5c928;background:rgba(245,201,40,.13);box-shadow:0 0 0 3px rgba(245,201,40,.28),0 6px 16px rgba(0,0,0,.35)}
.bm-card.on::after{content:"\\2713";position:absolute;top:-7px;right:-7px;width:24px;height:24px;border-radius:50%;background:#f5c928;color:#1b2030;font:700 15px/24px sans-serif;text-align:center;box-shadow:0 2px 6px rgba(0,0,0,.4)}
.bm-card[aria-busy="true"]{cursor:progress;opacity:.8}
.bm-thumb{position:relative;display:block;aspect-ratio:1/1;border-radius:13px;overflow:hidden;
  background:radial-gradient(circle at 50% 30%,#33489f,#1c2a6e 55%,#0a1033 100%)}
.bm-thumb img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;padding:4px;box-sizing:border-box;transition:opacity .2s,filter .2s;pointer-events:none;-webkit-user-drag:none}
.bm-card.stale .bm-thumb img{opacity:.4;filter:saturate(.5)}
.bm-thumb.pending::after{content:"";position:absolute;top:0;bottom:0;left:0;width:220%;background:linear-gradient(110deg,transparent 30%,rgba(255,255,255,.14) 50%,transparent 70%);transform:translateX(-65.45%)}
.bm-card.near .bm-thumb.pending::after{animation:bm-shimmer 1.3s linear infinite;will-change:transform}
.bm-thumb.error{display:grid;place-items:center;color:#ff8a8a;font:700 26px sans-serif}
.bm-thumb.error::before{content:"!"}
.bm-name{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.3em;
  font:600 12.5px/1.15 'Bree Serif',Georgia,serif;color:#eaf1ff;word-break:break-word}
#buildPanel[data-size="s"] .bm-name{font-size:11px;min-height:2.3em}
#buildPanel[data-size="l"] .bm-name{font-size:14px}
.bm-empty{margin:28px 12px;text-align:center;font:600 15px/1.4 'Bree Serif',serif;color:#8fa4d8}
.bm-card[hidden],.bm-cat[hidden],.bm-grid[hidden],.bm-empty[hidden],.bm-clear[hidden],.bm-chip[hidden]{display:none!important}
#buildToolsHost{padding:8px 2px 14px}
.bm-tool-action{display:flex;align-items:center;justify-content:center;width:100%;min-height:46px;margin:8px 0;padding:10px 14px;border:3px solid #1e5aa8;border-radius:14px;background:#14245f;color:#fff;font:700 16px 'Bree Serif',serif;cursor:pointer}
.bm-tool-action:hover{border-color:#3d86ff;background:#20377f}
.bm-tool-action.danger{border-color:#b51f2b;background:#7d1721}
.bm-tool-action.danger.active{border-color:#ff5964;background:#c51f2b;box-shadow:0 0 0 3px rgba(255,60,70,.28)}
.bm-tool-hint{margin:8px 4px;color:#aebde5;font:600 13px/1.4 'Bree Serif',serif}
#buildCaption{padding:10px 14px 12px;text-align:center;border-top:2px dotted rgba(255,255,255,.18);background:rgba(0,0,0,.22)}
#buildCaption strong{display:block;font:400 17px/1.15 'Lilita One','Bree Serif',sans-serif;color:#fff}
#buildCaption .bm-tags{display:flex;flex-wrap:wrap;gap:5px;justify-content:center;margin-top:6px}
#buildCaption .bm-tag{padding:2px 9px;border-radius:999px;background:#1c2a6e;color:#cfe0ff;font:600 12px 'Bree Serif',serif}
#buildCaption .bm-hint{display:block;margin-top:4px;color:#8fa4d8;font:600 12px 'Bree Serif',serif}
@keyframes bm-shimmer{from{transform:translateX(-65.45%)}to{transform:translateX(65.45%)}}
@media (prefers-reduced-motion:reduce){#buildPanel.side-panel:not([hidden]){animation:none}.bm-chip,.bm-card,.bm-thumb img{transition:none}.bm-card.near .bm-thumb.pending::after{animation:none}}
`;
  if(!$('buildMenuStyle')){const s=document.createElement('style');s.id='buildMenuStyle';s.textContent=CSS;document.head.appendChild(s);}

  // ---------- rendu des miniatures (même méthode que tiles.js : cible hors écran, linéaire → sRGB) ----------
  const PX=128,FOV=30,TAN=Math.tan(THREE.MathUtils.degToRad(FOV/2)),FILL=1.07,toSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;toSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  const VIEW=new THREE.Vector3(.62,.66,1).normalize(),hold=new THREE.Color();
  let stage=null,cam=null,target=null,canvas=null,ctx2d=null,imgData=null;
  const readBuf=new Uint8Array(PX*PX*4);   // réutilisé : avant, 256 Ko alloués à chaque miniature
  function ensureStage(){
    if(stage)return;
    stage=new THREE.Scene();stage.environment=scene.environment;
    stage.add(new THREE.HemisphereLight(0xffffff,0x8899aa,.8));
    const sun=new THREE.DirectionalLight(0xfff4e0,1.6);sun.position.set(-1.5,3,2.5);stage.add(sun);
    cam=new THREE.PerspectiveCamera(FOV,1,.01,100);
    target=new THREE.WebGLRenderTarget(PX,PX,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
    canvas=document.createElement('canvas');canvas.width=canvas.height=PX;
  }
  // Cadrage au plus près : on projette les sommets réels de la pièce sur le plan de la caméra, on recentre sur leur emprise
  // et on recule juste assez pour que le plus excentré tienne dans le champ. (Avant : sphère englobante → pièces longues minuscules.)
  // pts : x,y,z successifs relatifs à un pivot ; r, u, b : axes droite / haut / vers la caméra (tableaux de 3).
  function fitView(pts,r,u,b,tan){
    const n=pts.length/3,px=new Float32Array(n),py=new Float32Array(n),pz=new Float32Array(n);
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    for(let i=0;i<n;i++){
      const x=pts[3*i],y=pts[3*i+1],z=pts[3*i+2];
      const a=x*r[0]+y*r[1]+z*r[2],c=x*u[0]+y*u[1]+z*u[2];
      px[i]=a;py[i]=c;pz[i]=x*b[0]+y*b[1]+z*b[2];
      if(a<x0)x0=a;if(a>x1)x1=a;if(c<y0)y0=c;if(c>y1)y1=c;
    }
    const cx=(x0+x1)/2,cy=(y0+y1)/2;let need=0;
    for(let i=0;i<n;i++)need=Math.max(need,pz[i]+Math.max(Math.abs(px[i]-cx),Math.abs(py[i]-cy))/tan);
    return {cx,cy,distance:need};
  }
  function snapshot(object){
    ensureStage();
    object.rotation.set(0,-.55,0);
    stage.add(object);object.updateMatrixWorld(true);
    const center=new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
    // base de la caméra (axes droite / haut / arrière) avant de chercher la bonne distance
    cam.position.copy(center).addScaledVector(VIEW,10);cam.lookAt(center);cam.updateMatrixWorld(true);
    const m=cam.matrixWorld.elements,right=[m[0],m[1],m[2]],up=[m[4],m[5],m[6]],back=[m[8],m[9],m[10]];
    const pts=[],v=new THREE.Vector3();
    object.traverse(node=>{
      const a=node.isMesh&&node.geometry&&node.geometry.attributes.position;if(!a)return;
      const step=Math.max(1,Math.ceil(a.count/8000));   // grosses pièces : un sommet sur step suffit pour le cadrage
      for(let i=0;i<a.count;i+=step){v.fromBufferAttribute(a,i).applyMatrix4(node.matrixWorld).sub(center);pts.push(v.x,v.y,v.z);}
    });
    let near=.01,far=100;
    if(pts.length){
      const fit=fitView(pts,right,up,back,TAN),dist=Math.max(.05,fit.distance*FILL);
      const pivot=center.clone().addScaledVector(new THREE.Vector3(...right),fit.cx).addScaledVector(new THREE.Vector3(...up),fit.cy);
      cam.position.copy(pivot).addScaledVector(new THREE.Vector3(...back),dist);cam.lookAt(pivot);
      let radius=0;for(let i=0;i<pts.length;i+=3)radius=Math.max(radius,Math.hypot(pts[i],pts[i+1],pts[i+2]));
      near=Math.max(.005,dist-radius*1.5);far=dist+radius*3;
    }
    cam.near=near;cam.far=far;cam.updateProjectionMatrix();
    let pending=null;
    const prevTarget=renderer.getRenderTarget(),prevAlpha=renderer.getClearAlpha();renderer.getClearColor(hold);
    try{
      renderer.setRenderTarget(target);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(stage,cam);
      renderer.readRenderTargetPixels(target,0,0,PX,PX,readBuf);
      if(!ctx2d){ctx2d=canvas.getContext('2d');imgData=ctx2d.createImageData(PX,PX);}
      const data=readBuf,out=imgData.data;
      for(let y=0;y<PX;y++){
        const s=(PX-1-y)*PX*4,t=y*PX*4;
        for(let x=0;x<PX*4;x+=4){out[t+x]=toSRGB[data[s+x]];out[t+x+1]=toSRGB[data[s+x+1]];out[t+x+2]=toSRGB[data[s+x+2]];out[t+x+3]=data[s+x+3];}
      }
      ctx2d.putImageData(imgData,0,0);
      // PNG encodé hors du fil principal (toBlob) puis servi par une URL d'objet : avant, toDataURL bloquait l'image pendant l'encodage
      // et chaque vignette pesait ~100 Ko de texte en mémoire. Même image, sans perte.
      pending=new Promise(resolve=>{
        const fallback=()=>({url:canvas.toDataURL('image/png'),blob:null});   // seulement si toBlob échoue
        try{canvas.toBlob(blob=>resolve(blob?{url:URL.createObjectURL(blob),blob}:fallback()),'image/png');}
        catch(_){resolve(fallback());}
      });
    }finally{
      renderer.setRenderTarget(prevTarget);renderer.setClearColor(hold,prevAlpha);
      stage.remove(object);
    }
    return pending;
  }
  // Démarre la vignette : charge la pièce, la rend dans la cible hors écran (synchrone), libère aussitôt les matériaux, et renvoie {pending},
  // la promesse du PNG. L'encodage (toBlob) se termine en arrière-plan : avant, on l'attendait avant de commencer la vignette suivante, ce qui
  // sérialisait tout (charger → rendre → encoder → pièce suivante). toBlob prend l'image du canvas au moment de l'appel : le canvas est réutilisable
  // tout de suite. On renvoie un objet (et non la promesse seule) pour qu'un `await` n'attende pas l'encodage.
  async function renderPart(id,hex){
    const key=id+'|'+hex,pre=prefetched.get(key);prefetched.delete(key);
    const object=await(pre?pre.p:BrickBuilder.previewObject(id,hex));
    try{return {pending:snapshot(object)};}
    finally{   // matériaux clonés pour la miniature ; les géométries appartiennent au modèle et restent
      object.traverse(node=>{if(node.isMesh)(Array.isArray(node.material)?node.material:[node.material]).forEach(m=>m&&m.dispose());});
    }
  }

  // Préchargement : le chargement / l'analyse du fichier .dat de plusieurs pièces à venir se fait en parallèle pendant que la vignette
  // courante est rendue (avant : une pièce à la fois, le rendu attendait chaque chargement). Les objets préchargés devenus inutiles
  // (couleur changée) sont libérés.
  // Cache persistant des vignettes (Cache API du navigateur) : une vignette déjà rendue pour (pièce, couleur) s'affiche instantanément aux
  // ouvertures suivantes, sans recharger ni reconstruire la pièce. Pour tout invalider (modèle .dat modifié), changer THUMB_CACHE.
  const THUMB_CACHE='brickworld-thumbs-v1';
  let thumbCache=null;
  function openThumbCache(){
    return thumbCache||(thumbCache=((typeof caches!=='undefined'&&/^https?:$/.test(location.protocol))?caches.open(THUMB_CACHE):Promise.resolve(null)).catch(()=>null));
  }
  const thumbReq=(id,hex)=>location.origin+'/__thumbs/'+PX+'/'+encodeURIComponent(id)+'/'+String(hex).replace(/[^0-9a-z]/gi,'');
  async function readThumb(id,hex){
    const cache=await openThumbCache();if(!cache)return null;
    try{const r=await cache.match(thumbReq(id,hex));return r?await r.blob():null;}catch(_){return null;}
  }
  function writeThumb(id,hex,blob){
    if(!blob)return;
    openThumbCache().then(cache=>cache&&cache.put(thumbReq(id,hex),new Response(blob,{headers:{'Content-Type':'image/png'}}))).catch(()=>{});
  }
  function showThumb(item,url,hex){
    if(!item.img){
      item.img=document.createElement('img');item.img.alt='';item.img.setAttribute('aria-hidden','true');item.img.draggable=false;
      item.slot.appendChild(item.img);item.slot.classList.remove('pending');
    }
    if(item.url&&item.url.startsWith('blob:'))URL.revokeObjectURL(item.url);
    item.img.src=url;item.url=url;item.key=hex;item.button.classList.remove('stale');
  }
  // Affiche depuis le cache les cartes qui y sont ; renvoie les autres (à rendre), dans l'ordre d'origine.
  async function serveFromCache(list,hex){
    await Promise.all(list.map(async it=>{
      if(it.cacheMiss===hex)return;
      const blob=await readThumb(it.part.id,hex);
      if(hex!==COLORS[color])return;
      if(blob)showThumb(it,URL.createObjectURL(blob),hex);else it.cacheMiss=hex;
    }));
    return list.filter(it=>it.cacheMiss===hex&&it.key!==hex);
  }
  const prefetched=new Map(),PREFETCH=12;   // chargements .dat en parallèle ; la file ci-dessous rend ensuite plusieurs vignettes par image
  function prefetch(item,hex){
    const key=item.part.id+'|'+hex;
    if(prefetched.has(key))return;
    const p=Promise.resolve(BrickBuilder.previewObject(item.part.id,hex));
    p.catch(()=>{});
    prefetched.set(key,{hex,p});
  }
  function dropStalePrefetch(hex){
    prefetched.forEach((entry,key)=>{
      if(entry.hex===hex)return;
      prefetched.delete(key);
      entry.p.then(object=>object.traverse(node=>{if(node.isMesh)(Array.isArray(node.material)?node.material:[node.material]).forEach(m=>m&&m.dispose());})).catch(()=>{});
    });
  }
  function failThumb(item,error){
    console.warn('[Menu construction] miniature impossible :',item.part.name,error);
    item.failed=true;item.error=String(error&&error.message||error);
    item.slot.classList.remove('pending');item.slot.classList.add('error');
    item.button.classList.remove('stale');item.button.title=item.part.name+' — indisponible : '+item.error;
  }
  // ---------- file d'attente des miniatures ----------
  let running=false;
  const showing=()=>!panel.hidden&&tab==='parts';
  // Seules les cartes visibles (+ une marge) sont rendues : avant, TOUTES les vignettes de la liste étaient refaites à chaque ouverture
  // et à chaque changement de couleur. Les autres se feront au fil du défilement (le gestionnaire de défilement relance la file).
  // « near » est tenu à jour par un IntersectionObserver (aucune lecture de mise en page, donc pas de recalcul forcé).
  const HAS_IO=typeof IntersectionObserver==='function';
  let observer=null,observerVis=null;
  // Jusqu'à `max` cartes à (re)dessiner : d'abord celles réellement à l'écran, puis celles de la marge.
  function candidates(hex,max){
    const out=[];
    if(HAS_IO){
      for(const flag of ['vis','near'])for(let i=0;i<items.length&&out.length<max;i++){
        const it=items[i];if(it[flag]&&!it.failed&&!it.hidden&&it.key!==hex&&!out.includes(it))out.push(it);
      }
      return out;
    }
    const stale=items.filter(item=>!item.failed&&!item.hidden&&item.key!==hex);   // sans IntersectionObserver : comme avant
    if(!stale.length)return out;
    const box=body.getBoundingClientRect();
    out.push(stale.find(item=>{const r=item.button.getBoundingClientRect();return r.bottom>box.top&&r.top<box.bottom;})||stale[0]);
    return out;
  }
  // Laisse respirer le jeu : une image d'attente au minimum, davantage si les images deviennent lentes (moyenne lissée de la boucle principale).
  async function pace(){
    await frame();
    const t=typeof perfEma==='number'?perfEma:0;
    if(t>.030){await frame();await frame();}else if(t>.022)await frame();
  }
  async function runPreviews(){
    if(running||!showing())return;
    running=true;
    try{
      let t0=performance.now();
      while(showing()){
        const hex=COLORS[color];
        dropStalePrefetch(hex);
        const list=candidates(hex,PREFETCH);
        if(!list.length)break;
        const misses=await serveFromCache(list,hex);
        if(!misses.length)continue;            // tout venait du cache (ou la couleur a changé) : on recalcule la liste
        // Vignettes déjà rendues dont le PNG s'encode encore : à ne pas refaire (sinon elles seraient reprises à chaque tour).
        const todo=misses.filter(it=>it.rendering!==hex);
        if(!todo.length){await pace();continue;}
        todo.forEach(it=>prefetch(it,hex));   // tout le lot se charge en parallèle pendant qu'on rend les premières
        // Plusieurs vignettes par passage (budget ~8 ms par image) : avant, une seule était rendue puis on recalculait la liste (lectures du cache
        // comprises) : les vignettes arrivaient au compte-gouttes.
        for(const item of todo){
          if(!showing()||hex!==COLORS[color])break;
          item.rendering=hex;
          try{
            const {pending}=await renderPart(item.part.id,hex);
            pending.then(result=>{
              writeThumb(item.part.id,hex,result.blob);
              if(hex!==COLORS[color]){if(result.url.startsWith('blob:'))URL.revokeObjectURL(result.url);return;}   // la couleur a changé pendant le rendu : image périmée
              showThumb(item,result.url,hex);
            }).catch(error=>failThumb(item,error));
          }catch(error){failThumb(item,error);}
          // Jeu fluide : on enchaîne les vignettes dans un budget d'environ 8 ms par image ; sinon on rend la main (une image ou plus).
          if((typeof perfEma==='number'&&perfEma>.022)||performance.now()-t0>8){await pace();t0=performance.now();}
        }
      }
    }finally{running=false;}
    if(showing()&&candidates(COLORS[color],1).length)runPreviews();
  }
  let scrollTimer=0;
  body.addEventListener('scroll',()=>{clearTimeout(scrollTimer);scrollTimer=setTimeout(runPreviews,80);},{passive:true});   // de nouvelles cartes deviennent visibles

  // ---------- légende (nom de la pièce survolée ou choisie) ----------
  const count=(v,one,many)=>v>0?v+' '+(v>1?many:one):'';
  function describe(part,error,hovered){
    const sel=BrickBuilder.selectedPart(),c=sel&&sel.id===part.id?sel.connectors:null;
    caption.textContent='';
    const name=document.createElement('strong');name.textContent=part.name;caption.appendChild(name);
    if(error){const h=document.createElement('span');h.className='bm-hint';h.textContent='Indisponible : '+error;caption.appendChild(h);return;}
    if(c){
      const tags=[count(c.studs,'tenon','tenons'),count(c.sockets,'creux','creux'),count(c.bars,'axe','axes'),count(c.axles,'axe Technic','axes Technic'),count(c.axleHoles,'trou d\u2019axe','trous d\u2019axe'),count(c.pinHoles,'trou rond','trous ronds'),count(c.pins,'pion Technic','pions Technic'),count(c.clips,'clip','clips'),
        count(c.wheelPins,'pion de roue','pions de roue'),count(c.wheelHoles,'trou de roue','trous de roue'),count(c.tyres,'pneu','pneus'),count(c.rims,'jante','jantes')].filter(Boolean);
      if(tags.length){const box=document.createElement('div');box.className='bm-tags';tags.forEach(t=>{const s=document.createElement('span');s.className='bm-tag';s.textContent=t;box.appendChild(s);});caption.appendChild(box);}
    }else if(hovered){const h=document.createElement('span');h.className='bm-hint';h.textContent='Cliquer pour choisir cette pièce';caption.appendChild(h);}
  }
  function showCaption(item){
    if(!built)return;
    if(item){describe(item.part,item.failed?item.error:'',true);return;}
    const sel=BrickBuilder.selectedPart();
    if(sel)describe(sel);else caption.textContent='Chargement des pièces…';
  }

  // ---------- recherche, catégories, pièces récentes ----------
  let searchInput=null,clearBtn=null,chipsHost=null,emptyEl=null,recentHead=null,recentGrid=null;
  const chips=new Map();   // clé → bouton
  function rememberRecent(id){
    if(!id)return;
    prefs.recent=[id,...prefs.recent.filter(x=>x!==id)].slice(0,MAX_RECENT);savePrefs();syncChips();
  }
  function syncChips(){
    if(!chipsHost)return;
    const recentCount=prefs.recent.filter(id=>byId.has(id)).length,rc=chips.get('recent');
    if(rc){rc.hidden=!recentCount;rc.querySelector('small').textContent=String(recentCount);}
    if(category==='recent'&&!recentCount)category='all';
    chips.forEach((b,key)=>b.setAttribute('aria-pressed',String(key===category)));
  }
  function apply(){
    if(!built)return;
    const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean),recentMode=category==='recent';
    // « Récentes » : les mêmes cartes, déplacées dans l'ordre d'usage (puis remises à leur place d'origine)
    if(recentMode){prefs.recent.forEach(id=>{const it=byId.get(id);if(it)recentGrid.appendChild(it.button);});}
    else items.forEach(it=>{if(it.button.parentNode!==it.home)it.home.appendChild(it.button);});
    let visible=0;
    items.forEach(it=>{
      const okCat=category==='all'||(recentMode?prefs.recent.includes(it.part.id):it.part.category===category);
      it.hidden=!(okCat&&words.every(w=>it.hay.includes(w)));
      it.button.hidden=it.hidden;if(!it.hidden)visible++;
    });
    sections.forEach(s=>{
      const any=s.items.some(i=>!i.hidden);
      s.grid.hidden=recentMode||!any;s.head.hidden=recentMode||!any||category!=='all';
    });
    recentHead.hidden=recentGrid.hidden=!recentMode||!visible;
    emptyEl.hidden=visible>0;
    clearBtn.hidden=!query;
    syncChips();
  }
  function setCategory(key){category=key;apply();body.scrollTop=0;runPreviews();}
  function setSize(size){
    prefs.size=size;savePrefs();panel.dataset.size=size;
    panel.querySelectorAll('.bm-size button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.size===size)));
    runPreviews();
  }
  panel.dataset.size=prefs.size;

  // ---------- construction des cartes ----------
  const SVG_SEARCH='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>';
  const SVG_SIZE={
    s:'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="2" y="2" width="5.4" height="5.4" rx="1.2"/><rect x="9.3" y="2" width="5.4" height="5.4" rx="1.2"/><rect x="16.6" y="2" width="5.4" height="5.4" rx="1.2"/><rect x="2" y="9.3" width="5.4" height="5.4" rx="1.2"/><rect x="9.3" y="9.3" width="5.4" height="5.4" rx="1.2"/><rect x="16.6" y="9.3" width="5.4" height="5.4" rx="1.2"/><rect x="2" y="16.6" width="5.4" height="5.4" rx="1.2"/><rect x="9.3" y="16.6" width="5.4" height="5.4" rx="1.2"/><rect x="16.6" y="16.6" width="5.4" height="5.4" rx="1.2"/></svg>',
    m:'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="2.5" y="2.5" width="8.6" height="8.6" rx="1.8"/><rect x="12.9" y="2.5" width="8.6" height="8.6" rx="1.8"/><rect x="2.5" y="12.9" width="8.6" height="8.6" rx="1.8"/><rect x="12.9" y="12.9" width="8.6" height="8.6" rx="1.8"/></svg>',
    l:'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/></svg>'
  };
  const SIZE_LABEL={s:'Petites vignettes',m:'Vignettes moyennes',l:'Grandes vignettes'};
  const el=(tag,cls,parent)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(parent)parent.appendChild(n);return n;};
  function build(){
    if(built)return;
    const parts=BrickBuilder.list();if(!parts.length)return;
    built=true;typeHost.textContent='';items.length=0;byId.clear();sections.length=0;chips.clear();
    if(observer){observer.disconnect();observer=null;}
    if(observerVis){observerVis.disconnect();observerVis=null;}
    if(HAS_IO){
      observerVis=new IntersectionObserver(entries=>{
        let gained=false;
        for(const e of entries){const it=e.target.__bmItem;if(!it)continue;it.vis=e.isIntersecting;if(it.vis)gained=true;}
        if(gained&&showing())runPreviews();
      },{root:body,rootMargin:'0px'});
      observer=new IntersectionObserver(entries=>{
        let gained=false;
        for(const e of entries){const it=e.target.__bmItem;if(!it)continue;it.near=e.isIntersecting;it.button.classList.toggle('near',it.near);if(it.near)gained=true;}
        if(gained&&showing())runPreviews();
      },{root:body,rootMargin:'360px 0px'});
    }

    // barre d'outils (collante en haut du défilement)
    const tools=el('div','bm-tools',typeHost),row=el('div','bm-row',tools);
    if(typeof ResizeObserver==='function')new ResizeObserver(()=>body.style.setProperty('--bm-tools-h',tools.offsetHeight+'px')).observe(tools);
    const search=el('label','bm-search',row);search.insertAdjacentHTML('beforeend',SVG_SEARCH);
    searchInput=el('input','',search);searchInput.type='search';searchInput.placeholder='Rechercher une pièce…';searchInput.setAttribute('aria-label','Rechercher une pièce');
    searchInput.autocomplete='off';searchInput.spellcheck=false;
    clearBtn=el('button','bm-clear',search);clearBtn.type='button';clearBtn.textContent='✕';clearBtn.title='Effacer la recherche';clearBtn.setAttribute('aria-label','Effacer la recherche');clearBtn.hidden=true;
    const sizes=el('div','bm-size',row);sizes.setAttribute('role','group');sizes.setAttribute('aria-label','Taille des vignettes');
    ['s','m','l'].forEach(k=>{const b=el('button','',sizes);b.type='button';b.dataset.size=k;b.title=SIZE_LABEL[k];b.setAttribute('aria-label',SIZE_LABEL[k]);b.innerHTML=SIZE_SVG(k);b.onclick=()=>setSize(k);});
    chipsHost=el('div','bm-chips',tools);chipsHost.setAttribute('role','group');chipsHost.setAttribute('aria-label','Catégories');

    // les touches tapées dans la recherche ne doivent pas déclencher les raccourcis du jeu
    ['keydown','keyup','keypress'].forEach(type=>searchInput.addEventListener(type,e=>e.stopPropagation()));
    searchInput.addEventListener('input',()=>{query=searchInput.value;apply();body.scrollTop=0;runPreviews();});
    searchInput.addEventListener('keydown',e=>{
      if(e.key==='Escape'){if(searchInput.value){searchInput.value='';query='';apply();}else searchInput.blur();}
      else if(e.key==='Enter'){const first=items.find(i=>!i.hidden);if(first){first.button.click();searchInput.blur();}}
    });
    clearBtn.onclick=()=>{searchInput.value='';query='';apply();searchInput.focus();};

    // sections par catégorie
    const byCategory=new Map();
    parts.forEach(part=>{if(!byCategory.has(part.category))byCategory.set(part.category,[]);byCategory.get(part.category).push(part);});
    const addChip=(key,label,n)=>{
      const b=el('button','bm-chip',chipsHost);b.type='button';b.setAttribute('aria-pressed','false');
      b.append(label);const s=el('small','',b);s.textContent=n===undefined?'':String(n);b.onclick=()=>setCategory(key);chips.set(key,b);return b;
    };
    addChip('all','Toutes',parts.length);
    addChip('recent','Récentes',0).hidden=true;
    const results=el('div','bm-results',typeHost);
    recentHead=el('h3','bm-cat',results);recentHead.textContent='Récentes';recentHead.hidden=true;
    recentGrid=el('div','bm-grid',results);recentGrid.hidden=true;
    byCategory.forEach((list,name)=>{
      addChip(name,name,list.length);
      const head=el('h3','bm-cat',results);head.textContent=name;el('small','',head).textContent=String(list.length);
      const grid=el('div','bm-grid',results),section={head,grid,items:[]};sections.push(section);
      list.forEach(part=>{
        const button=el('button','bm-card',grid);button.type='button';
        button.title=part.name;button.setAttribute('aria-label',part.name);
        const slot=el('span','bm-thumb pending',button);slot.setAttribute('aria-hidden','true');
        el('span','bm-name',button).textContent=part.name;
        const item={part,button,slot,img:null,key:'',failed:false,error:'',hidden:false,home:grid,hay:(part.name+' '+part.id+' '+part.category).toLowerCase()};
        items.push(item);byId.set(part.id,item);section.items.push(item);
        button.__bmItem=item;if(observer)observer.observe(button);if(observerVis)observerVis.observe(button);
        button.onclick=()=>{
          button.disabled=true;button.setAttribute('aria-busy','true');
          BrickBuilder.select(part.id).then(()=>{rememberRecent(part.id);if(typeof ui==='function')ui();})
            .catch(error=>{console.error('Chargement de la pièce impossible :',error);item.failed=true;item.error=String(error&&error.message||error);showCaption(item);})
            .finally(()=>{button.disabled=false;button.removeAttribute('aria-busy');});
        };
        button.onmouseenter=button.onfocus=()=>showCaption(item);
        button.onmouseleave=button.onblur=()=>showCaption(null);
      });
    });
    emptyEl=el('p','bm-empty',typeHost);emptyEl.textContent='Aucune pièce ne correspond à cette recherche.';emptyEl.hidden=true;
    if(window.BrickLibrary&&typeof window.BrickLibrary.mount==='function')window.BrickLibrary.mount(toolsHost);
    const assetsTab=$('buildAssetsTab'),assetsHost=$('buildAssetsHost');
    if(!window.BRICKWORLD_DEV){if(assetsTab)assetsTab.hidden=true;const assetsGroup=panel.querySelector('.option-group[data-tab="assets"]');if(assetsGroup)assetsGroup.hidden=true;}
    else if(window.BrickWorldAssets&&assetsHost)window.BrickWorldAssets.mount(assetsHost);
    mountDestroyTool();
    setSize(prefs.size);
    apply();
    refresh();
  }
  function SIZE_SVG(k){return SIZE_SVG_TABLE[k];}
  const SIZE_SVG_TABLE=SVG_SIZE;

  // ---------- outil de destruction : contour de silhouette en espace écran ----------
  // Un seul raycast par frame pendant le déplacement, et la géométrie du contour n'est
  // reconstruite que lorsque la racine survolée change. Aucun Box3Helper / volume 3D.
  let destroyMode=false,destroyOutline=[],destroyOutlineMaterials=[],destroyedHoverRoot=null;
  let destroyButton=null,destroyHint=null,destroyMoveRaf=0,destroyPointerEvent=null;
  const destroyRaycaster=new THREE.Raycaster();
  const destroyMouse=new THREE.Vector2();
  const destroyResolution=new THREE.Vector2(1,1);
  const destroyOutlineVertex=`
    uniform float outlinePixels;
    uniform vec2 resolution;
    void main(){
      vec4 clip=projectionMatrix*modelViewMatrix*vec4(position,1.0);
      vec3 viewNormal=normalize(normalMatrix*normal);
      vec2 direction=(projectionMatrix*vec4(viewNormal,0.0)).xy;
      float len=length(direction);
      if(len>0.0001) direction/=len;
      clip.xy += direction * (outlinePixels*2.0/resolution) * clip.w;
      gl_Position=clip;
    }`;
  const destroyOutlineFragment=`
    uniform vec3 outlineColor;
    uniform float outlineAlpha;
    void main(){ gl_FragColor=vec4(outlineColor,outlineAlpha); }`;
  function clearDestroyOutline(){
    for(const mesh of destroyOutline)if(mesh.parent)mesh.parent.remove(mesh);
    destroyOutline.length=0;
    for(const material of destroyOutlineMaterials)material.dispose();
    destroyOutlineMaterials.length=0;
    destroyedHoverRoot=null;
  }
  function setDestroyMode(on){
    destroyMode=!!on;
    if(!destroyMode){
      clearDestroyOutline();destroyPointerEvent=null;
      if(destroyMoveRaf){cancelAnimationFrame(destroyMoveRaf);destroyMoveRaf=0;}
    }
    if(destroyButton){destroyButton.classList.toggle('active',destroyMode);destroyButton.setAttribute('aria-pressed',String(destroyMode));destroyButton.textContent=destroyMode?'✕  Désactiver la destruction':'✖  Détruire une structure';}
    if(destroyHint)destroyHint.textContent=destroyMode?'Mode actif : clique gauche sur une structure pour détruire tout l’assemblage. Échap, un clic dans le monde ou ce bouton désactive l’outil.':'Active l’outil, puis clique sur une structure dans le monde pour la supprimer en entier.';
  }
  function mountDestroyTool(){
    if(!toolsHost||toolsHost.dataset.destroyMounted)return;
    toolsHost.dataset.destroyMounted='1';
    destroyButton=el('button','bm-tool-action danger',toolsHost);destroyButton.type='button';
    destroyButton.onclick=()=>setDestroyMode(!destroyMode);
    destroyHint=el('p','bm-tool-hint',toolsHost);
    setDestroyMode(false);
  }
  function destroyRayFromEvent(e){
    const rect=renderer.domElement.getBoundingClientRect();
    if(!rect.width||!rect.height||e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)return null;
    destroyMouse.set(((e.clientX-rect.left)/rect.width)*2-1,-((e.clientY-rect.top)/rect.height)*2+1);
    const worldCamera=window.worldCamera;
    if(!worldCamera)return null;
    // Les matrices de la scène sont actualisées dans la boucle principale du jeu.
    worldCamera.updateMatrixWorld(true);
    destroyRaycaster.setFromCamera(destroyMouse,worldCamera);
    return destroyRaycaster;
  }
  function destroyHit(e){
    const raycaster=destroyRayFromEvent(e);if(!raycaster)return null;
    const roots=BrickBuilder.getPlacedObjects();if(!roots||!roots.length)return null;
    const rootSet=new Set(roots);
    const hits=raycaster.intersectObjects(roots,true);
    for(const hit of hits){
      let root=hit.object;
      while(root&&!rootSet.has(root))root=root.parent;
      if(root&&root.userData&&root.userData.partPlacement)return {root,hit,raycaster};
    }
    return null;
  }
  function isDestroyWorldEvent(e){
    const rect=renderer.domElement.getBoundingClientRect();
    if(!rect.width||!rect.height||e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)return false;
    const target=e.target;
    if(target&&target!==renderer.domElement&&typeof target.closest==='function'&&
       target.closest('#buildPanel,#bar,#hud,#touchControls,button,input,textarea,select,a,[role="button"]'))return false;
    return true;
  }
  function makeDestroyOutlineMaterial(pixels,color,alpha){
    const size=renderer.getDrawingBufferSize(destroyResolution);
    const material=new THREE.ShaderMaterial({
      uniforms:{outlinePixels:{value:pixels*Math.max(1,renderer.getPixelRatio?renderer.getPixelRatio():1)},resolution:{value:size.clone()},outlineColor:{value:new THREE.Color(color)},outlineAlpha:{value:alpha}},
      vertexShader:destroyOutlineVertex,fragmentShader:destroyOutlineFragment,
      side:THREE.BackSide,depthTest:true,depthWrite:false,transparent:alpha<1,toneMapped:false
    });
    destroyOutlineMaterials.push(material);return material;
  }
  function buildDestroyOutline(root){
    clearDestroyOutline();if(!root)return;
    const members=BrickBuilder.getConnectedParts(root);
    if(!members||!members.length)return;
    // Deux couches en pixels écran : halo rouge doux, puis trait corail net et épais.
    const halo=makeDestroyOutlineMaterial(8.5,0xff1028,.34);
    const edge=makeDestroyOutlineMaterial(4.8,0xff4050,1);
    for(const member of members){
      if(!member||!member.traverse)continue;
      member.traverse(source=>{
        if(!source.isMesh||!source.visible||!source.geometry||!source.geometry.attributes.normal)return;
        for(const material of [halo,edge]){
          const outline=new THREE.Mesh(source.geometry,material);
          outline.name='__destroyScreenOutline';outline.frustumCulled=source.frustumCulled;
          outline.matrixAutoUpdate=false;outline.matrix.copy(source.matrixWorld);outline.matrixWorld.copy(source.matrixWorld);
          outline.matrixWorldNeedsUpdate=false;outline.renderOrder=material===halo?997:998;
          outline.castShadow=false;outline.receiveShadow=false;outline.raycast=()=>{};
          // Le contour suit les véhicules et assemblages mobiles sans mettre à jour toute la scène.
          outline.onBeforeRender=()=>{outline.matrix.copy(source.matrixWorld);outline.matrixWorld.copy(source.matrixWorld);};
          scene.add(outline);destroyOutline.push(outline);
        }
      });
    }
    destroyedHoverRoot=root;
    if(!destroyOutline.length)clearDestroyOutline();
  }
  function processDestroyHover(){
    destroyMoveRaf=0;
    const e=destroyPointerEvent;destroyPointerEvent=null;
    if(!destroyMode||!e)return;
    if(!isDestroyWorldEvent(e)){if(destroyedHoverRoot)clearDestroyOutline();return;}
    const picked=destroyHit(e),nextRoot=picked&&picked.root;
    if(nextRoot===destroyedHoverRoot)return;
    if(!nextRoot){clearDestroyOutline();return;}
    buildDestroyOutline(nextRoot);
  }
  function updateDestroyOutline(e){
    if(!destroyMode)return;
    destroyPointerEvent={clientX:e.clientX,clientY:e.clientY,target:e.target};
    if(!destroyMoveRaf)destroyMoveRaf=requestAnimationFrame(processDestroyHover);
  }
  renderer.domElement.addEventListener('pointermove',updateDestroyOutline,{capture:true,passive:true});
  function onDestroyPointer(e){
    if(!destroyMode||e.button!==0||!isDestroyWorldEvent(e))return;
    if(e.pointerType==='touch'&&window.touchInput&&touchInput.active)return;
    e.preventDefault();e.stopImmediatePropagation();
    const picked=destroyHit(e);
    if(!picked){
      if(destroyHint)destroyHint.textContent='Aucune brique construite détectée sous le curseur. Réessaie au centre d’une pièce.';
      setDestroyMode(false);return;
    }
    const removed=BrickBuilder.destroyConnected(picked.root);
    if(!removed)console.warn('[Outil Détruire] aucune pièce supprimée : assemblage non reconnu.',picked.root);
    else console.info('[Outil Détruire] assemblage supprimé : '+removed+' pièce(s).');
    setDestroyMode(false);
  }
  window.addEventListener('pointerdown',onDestroyPointer,true);
  // ---------- onglets, ouverture / fermeture ----------
  function showTab(name){
    tab=name;
    tabs.forEach(b=>{const on=b.dataset.tab===name;b.classList.toggle('on',on);b.setAttribute('aria-selected',String(on));});
    groups.forEach(g=>{g.hidden=g.dataset.tab!==name;});
    syncButtons();
    body.scrollTop=0;
    if(name==='parts')runPreviews();
  }
  function syncButtons(){
    const open=!panel.hidden;
    pieceBtn.setAttribute('aria-expanded',String(open&&tab==='parts'));
    colorBtn.setAttribute('aria-expanded',String(open&&tab==='color'));
  }
  function open(name){
    if(panel.hidden&&typeof closeTransientPanels==='function')closeTransientPanels();   // un seul menu à la fois
    panel.hidden=false;showTab(name||tab);refresh();
  }
  function close(){panel.hidden=true;}
  function toggle(name){if(!panel.hidden&&tab===name)close();else open(name);}
  new MutationObserver(()=>{syncButtons();if(!panel.hidden)runPreviews();}).observe(panel,{attributes:true,attributeFilter:['hidden']});   // fermé par n'importe quel moyen : les boutons suivent

  tabs.forEach(b=>{b.onclick=()=>showTab(b.dataset.tab);});
  closeBtn.onclick=()=>{close();pieceBtn.focus();};
  // Plus de fermeture au clic ailleurs : en construction on clique sans arrêt dans le monde. Fermeture : ✕, Échap, bouton de la barre.
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&destroyMode){setDestroyMode(false);e.stopPropagation();}if(e.key==='Escape'&&!panel.hidden){close();pieceBtn.focus();}});
  // après un clic souris, le bouton rend le focus (sinon Espace / flèches resteraient captés par lui) ; la recherche garde le sien
  panel.addEventListener('click',e=>{const b=e.target.closest('button');if(b&&e.detail>0)b.blur();});

  // La molette défile le menu et ne zoome pas la caméra : l'événement est arrêté avant les gestionnaires du jeu (capture sur window,
  // enregistré tôt) et à la sortie du panneau. Le défilement natif n'est pas empêché ; overscroll-behavior retient la fin de course.
  window.addEventListener('wheel',e=>{if(!panel.hidden&&panel.contains(e.target))e.stopImmediatePropagation();},{capture:true,passive:true});
  panel.addEventListener('wheel',e=>e.stopPropagation(),{passive:true});

  // ---------- mise à jour (appelée par ui()) ----------
  let lastSel,lastHex=null;
  const mark=(item,on)=>{item.button.classList.toggle('on',on);item.button.setAttribute('aria-pressed',String(on));};
  function refresh(){
    if(!built)return;
    const selected=BrickBuilder.selectedId,hex=COLORS[color];
    if(selected&&selected!==lastSelected){if(lastSelected!==null)rememberRecent(selected);lastSelected=selected;}   // aussi quand la pièce change au clavier (1-4)
    // seules les cartes concernées sont touchées (avant : toutes les cartes à chaque appel de ui())
    if(selected!==lastSel){
      const was=lastSel&&byId.get(lastSel),now=selected&&byId.get(selected);
      if(was)mark(was,false);
      if(now)mark(now,true);
      lastSel=selected;
    }
    if(hex!==lastHex){
      items.forEach(item=>item.button.classList.toggle('stale',!!item.img&&item.key!==hex));
      lastHex=hex;
    }
    if(dot)Palette.paint(dot,COLORS[color]);   // pastille de couleur (damier pour les couleurs transparentes)
    showCaption(null);
    if(showing())runPreviews();
  }

  window.BuildMenu=Object.freeze({toggle,open,close,refresh,build,_fitView:fitView});
  showTab('parts');
  BrickBuilder.initialize().then(()=>{build();if(typeof ui==='function')ui();}).catch(()=>{});   // l'erreur est déjà affichée par app.js
})();
