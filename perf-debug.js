// ==========================================================================
// Menu de débogage des performances : F3 pour l'afficher / le masquer, F4 pour copier le rapport affiché (presse-papiers).
//
// Il répond à « qu'est-ce qui fait ramer ? » :
//   • Diagnostic    : limité par le CPU (JavaScript), le GPU ou le plafond de synchro verticale, et le principal suspect.
//   • Image         : temps JS (logique + soumission du rendu) contre attente (GPU / vsync), et détail par section du code
//                     (physique, PNJ, streaming des chunks, reflets, sauvegarde, HUD…).
//   • GPU par passe : ombres, scène principale, normales du SSAO, post-traitement, reflets — temps GPU réel (requêtes de minuterie,
//                     Chrome/Edge), appels de dessin et triangles de CHAQUE passe.
//   • Pics          : les dernières images lentes, avec la section responsable (ou « attente GPU »), et un soupçon de ramasse-miettes.
//   • Monde         : par niveau de détail, chunks / objets / objets dans le champ / triangles dans le champ + les 3 plus lourds.
//   • Mémoire       : géométries / textures en croissance (fuite ?), tas JS, cadence d'allocation et ramasse-miettes.
//
// Rien n'est mesuré ni accroché tant que le menu est masqué (aucun coût). À charger en dernier (après app.js).
// API : window.PerfDebug.toggle() / .show() / .hide() / .snapshot() / .copy().
// ==========================================================================
(()=>{
  'use strict';
  if(typeof renderer==='undefined'){console.warn('[Debug] renderer introuvable : charger perf-debug.js après app.js.');return;}
  const N=150,WIN=500;                           // N images pour la courbe ; fenêtre de moyenne de 500 ms
  const L_SHAD='Ombres',L_MAIN='Scène principale',L_NORM='SSAO · normales',L_POST='Post-traitement',L_ENV='Reflets (PMREM)';
  const PASSES=[L_SHAD,L_MAIN,L_NORM,L_POST,L_ENV];
  const C={ok:'#5fe08a',mid:'#ffd34d',bad:'#ff6a5a',dim:'#8da2c0',acc:'#7cc7ff',txt:'#e8f0ff'};

  // ---------- interface ----------
  const box=document.createElement('div');
  box.id='perfDebug';box.hidden=true;box.setAttribute('aria-hidden','true');
  Object.assign(box.style,{position:'fixed',left:'10px',top:'10px',zIndex:'60',pointerEvents:'none',padding:'10px 12px',borderRadius:'10px',
    background:'rgba(10,15,24,.90)',color:C.txt,font:'12px/1.45 system-ui,sans-serif',fontVariantNumeric:'tabular-nums',width:'320px',maxHeight:'calc(100vh - 20px)',overflow:'hidden'});
  const text=document.createElement('div'),graph=document.createElement('canvas');
  const GH=30;graph.width=N;graph.height=GH;
  Object.assign(graph.style,{display:'block',width:'100%',height:GH+'px',marginTop:'4px',imageRendering:'pixelated'});
  box.append(text,graph);document.body.appendChild(box);
  const gx=graph.getContext('2d');

  // ---------- état ----------
  const times=new Float32Array(N),jsT=new Float32Array(N);
  let head=0,filled=0,last=0,raf=0,open=false,textAt=0;
  let info=renderer.info;   // remplacé par three.js à chaque restauration du contexte
  let prevAutoReset=info.autoReset;
  const fmt=(v,d=1)=>(+v).toFixed(d);
  const num=v=>v>=1e6?fmt(v/1e6,2)+' M':v>=1e4?fmt(v/1e3,1)+' k':String(Math.round(v));
  const pad=(s,n)=>String(s).padStart(n);
  const col=(v,a,b)=>v<a?C.ok:v<b?C.mid:C.bad;
  const span=(c,t)=>'<span style="color:'+c+'">'+t+'</span>';
  const bar=(v,max)=>'█'.repeat(Math.max(0,Math.min(10,Math.round(v/max*10))));

  // mesures de l'image courante (remises à zéro à chaque image) et de l'image précédente (cause d'un pic observé à l'image suivante)
  let fr={},secF={},secC={},shadowN=0;
  let prevFr={},prevSecF={},prevJs=0;
  const mkWin=()=>({t0:performance.now(),n:0,ms:0,js:0,pass:{},sec:{},secN:{},gpu:{},gpuN:0,shUpd:0,gc:0,alloc:0,src:{}});
  let win=mkWin(),shown=null;
  let knownProg=new Set(),newProg=[];
  let spikes=[],prevDel={prog:0,geo:0,tex:0},progLast=-1,geoLast=-1,texLast=-1;
  let heapPrev=0,gcCount10=[],lastCensus=0,census=null,geoPrev=-1,texPrev=-1,growth={geo:0,tex:0};

  // ---------- temps GPU (requêtes de minuterie) ----------
  let gl=null,tq=null,gpuOn=false,activeQ=null,activeLabel=null;
  const pending=[],pool=[];
  // À rappeler après chaque perte de contexte : l'extension et les requêtes de l'ancien contexte ne sont plus valables.
  function initGPU(){
    gl=null;tq=null;gpuOn=false;activeQ=null;activeLabel=null;pending.length=0;pool.length=0;
    try{gl=renderer.getContext();if(gl&&gl.createQuery&&!gl.isContextLost()){tq=gl.getExtension('EXT_disjoint_timer_query_webgl2');gpuOn=!!tq;}}catch(e){gpuOn=false;}
  }
  initGPU();
  function startQ(label){
    if(!gpuOn||activeQ)return;
    try{const q=pool.pop()||gl.createQuery();gl.beginQuery(tq.TIME_ELAPSED_EXT,q);activeQ=q;activeLabel=label;}catch(e){gpuOn=false;activeQ=null;}
  }
  function endQ(){
    if(!activeQ)return;
    try{gl.endQuery(tq.TIME_ELAPSED_EXT);pending.push({q:activeQ,label:activeLabel});}catch(e){gpuOn=false;}
    activeQ=null;activeLabel=null;
  }
  function collect(){
    if(!gpuOn)return;
    try{
      const disjoint=gl.getParameter(tq.GPU_DISJOINT_EXT);
      while(pending.length){
        const p=pending[0];
        if(!gl.getQueryParameter(p.q,gl.QUERY_RESULT_AVAILABLE))break;
        pending.shift();
        const ns=gl.getQueryParameter(p.q,gl.QUERY_RESULT);pool.push(p.q);
        if(!disjoint){win.gpu[p.label]=(win.gpu[p.label]||0)+ns/1e6;if(p.label===L_MAIN)win.gpuN++;}
      }
      if(pending.length>400){while(pending.length>150)pool.push(pending.shift().q);}   // le GPU ne suit plus : on jette les plus anciennes
    }catch(e){gpuOn=false;}
  }

  // ---------- provenance des appels de dessin de la scène principale ----------
  let tiers=new Map();   // racine de chunk → niveau de détail (rafraîchi avec le recensement)
  function sourceOf(o){
    let top=o;while(top.parent&&top.parent!==scene)top=top.parent;
    if(top.userData.__brickChunkRoot)return 'Monde niveau '+(tiers.has(top)?tiers.get(top):'?')+(o.isInstancedMesh?' · pièces instanciées':' · maillages');
    if(top.userData.__brickChunkObject)return 'Monde · hors racine de chunk';
    if(top.userData.isTrafficVehicle)return 'Voitures IA';
    if(top.userData.brick)return 'Briques posées';
    return (top.name||top.type)+' '+top.uuid.slice(0,4);
  }
  const drawWrap=orig=>function(camera,s,geometry,material,object){
    if(open&&s===scene&&!scene.overrideMaterial){const k=sourceOf(object);win.src[k]=(win.src[k]||0)+1;}
    return orig.apply(this,arguments);
  };

  // ---------- accroches (installées à l'ouverture, retirées à la fermeture) ----------
  const hooks=[];
  function hook(obj,name,make){
    try{
      const orig=obj&&obj[name];if(typeof orig!=='function')return;
      const w=make(orig);obj[name]=w;if(obj[name]!==w)return;   // objet gelé : on laisse tomber
      hooks.push({obj,name,orig,w});
    }catch(e){}
  }
  function unhook(){
    while(hooks.length){const h=hooks.pop();try{if(h.obj[h.name]===h.w)h.obj[h.name]=h.orig;}catch(e){}}
  }
  const add=(label,ms,calls,tri)=>{const o=fr[label]||(fr[label]={ms:0,calls:0,tri:0});o.ms+=ms;o.calls+=calls;o.tri+=tri;};
  let curPass=null;
  const passWrap=orig=>function(s){
    if(!open)return orig.apply(this,arguments);
    const label=s===scene?(scene.overrideMaterial?L_NORM:L_MAIN):(typeof envScene!=='undefined'&&s===envScene?L_ENV:L_POST);
    const r=info.render,c0=r.calls,t0=r.triangles,ms0=performance.now();
    const rec={calls:0,tri:0,ms:0},prev=curPass;curPass=rec;
    const nested=!!activeQ;if(!nested)startQ(label);
    try{return orig.apply(this,arguments);}
    finally{
      if(!nested)endQ();
      add(label,performance.now()-ms0-rec.ms,r.calls-c0-rec.calls,r.triangles-t0-rec.tri);   // les ombres (dessinées DANS render) sont comptées à part
      curPass=prev;
    }
  };
  const shadowWrap=orig=>function(){
    const sm=this;
    if(!open||!(sm.enabled&&(sm.autoUpdate||sm.needsUpdate)))return orig.apply(this,arguments);
    const r=info.render,c0=r.calls,t0=r.triangles,ms0=performance.now();
    const parent=activeQ?activeLabel:null;if(activeQ)endQ();startQ(L_SHAD);
    try{return orig.apply(this,arguments);}
    finally{
      endQ();if(parent)startQ(parent);
      const ms=performance.now()-ms0,dc=r.calls-c0,dt=r.triangles-t0;
      if(dc>0){shadowN++;add(L_SHAD,ms,dc,dt);if(curPass){curPass.calls+=dc;curPass.tri+=dt;curPass.ms+=ms;}}
    }
  };
  const stack=[];
  const secWrap=label=>orig=>function(){
    if(!open)return orig.apply(this,arguments);
    const own=!isSub[label],f={child:0},t=performance.now();if(own)stack.push(f);
    try{return orig.apply(this,arguments);}
    finally{
      const d=performance.now()-t;
      if(own){stack.pop();if(stack.length)stack[stack.length-1].child+=d;}
      secF[label]=(secF[label]||0)+d-f.child;secC[label]=(secC[label]||0)+1;
    }
  };
  // sections du code (sub = incluse dans la ligne du dessus, non additionnée)
  const SECS=[
    {label:'Physique briques',obj:()=>window.BrickBuilder,fn:'updatePhysics'},
    {label:'Véhicules',obj:()=>window.VehicleSystem,fn:'update'},
    {label:'Tir',obj:()=>window.Shooter,fn:'update'},
    {label:'PNJ',obj:()=>window.NPCs,fn:'update'},
    {label:'Animaux',obj:()=>window.Animals,fn:'update'},
    {label:'Visibilité des chunks',obj:()=>window,fn:'updateChunkFrustumVisibility'},
    {label:'Eau : synchro',obj:()=>window,fn:'syncWaterChunks'},
    {label:'Chunks : synchro',obj:()=>window,fn:'syncExtensionChunks'},
    {label:'Chunks : construction',obj:()=>window,fn:'processChunkQueue'},
    {label:'créer chunk',obj:()=>window,fn:'createExtensionChunk',sub:true},
    {label:'décor',obj:()=>window,fn:'decorateChunk',sub:true},
    {label:'regroupement',obj:()=>window,fn:'flushChunkBatches',sub:true},
    {label:'libération',obj:()=>window,fn:'clearExtensionChunk',sub:true},
    {label:'masque d\'eau',obj:()=>window,fn:'waterMaskStep',sub:true},
    {label:'Fantôme de pose',obj:()=>window,fn:'updateGhost'},
    {label:'Argent',obj:()=>window,fn:'moneyUpdate'},
    {label:'Tenons visibles',obj:()=>window,fn:'updateStudVisibility'},
    {label:'Reflets : calcul',obj:()=>window,fn:'refreshEnvironment'},
    {label:'Sauvegarde',obj:()=>window,fn:'saveWorldNow'},
    {label:'HUD',obj:()=>window,fn:'hudRender'},
    {label:'Matrices de scène',obj:()=>typeof scene!=='undefined'?scene:null,fn:'updateMatrixWorld'},
    {label:'Caméra : collision',obj:()=>window,fn:'cameraClearDistance'},
    {label:'Sol : ground()',obj:()=>window,fn:'ground'},
    {label:'Collision : blocked()',obj:()=>window,fn:'blocked'},
    {label:'Composer (total)',obj:()=>typeof composer!=='undefined'?composer:null,fn:'render',sub:true},
    {label:'SSAO : échange géométries',obj:()=>window,fn:'aoNormalPassSwap',sub:true},
    {label:'SSAO : restauration',obj:()=>window,fn:'aoNormalPassRestore',sub:true}
  ];
  const isSub=Object.fromEntries(SECS.map(s=>[s.label,!!s.sub]));
  // Durée JS réelle de l'image = somme des callbacks requestAnimationFrame (la boucle du jeu) ; plus fiable que « now » (horodatage de l'image).
  const rafOrig=window.requestAnimationFrame.bind(window),rafWrappers=new WeakMap();let jsFrame=0,rafHooked=null,loops={};
  function hookRaf(){
    if(rafHooked)return;
    rafHooked=function(cb){
      let wrapped=rafWrappers.get(cb);if(wrapped)return rafOrig(wrapped);
      // qui demande cette image ? nom de la fonction + fichier:ligne de l'appel (la sonde elle-même est ignorée)
      const at=(String(new Error().stack).split('\n').slice(1).find(l=>!l.includes('perf-debug')&&/\.(js|html)/.test(l))||'').match(/([\w.-]+\.(?:js|html))[^:\s]*:(\d+):\d+/);
      const who=(cb.name||'anonyme')+' @ '+(at?at[1]+':'+at[2]:'?');
      wrapped=function(t){if(!open)return cb(t);const s=performance.now();try{return cb(t);}finally{
        const ms=performance.now()-s;jsFrame+=ms;const l=loops[who]||(loops[who]={total:0,max:0,n:0});l.total+=ms;l.n++;if(ms>l.max)l.max=ms;}};
      rafWrappers.set(cb,wrapped);
      return rafOrig(wrapped);
    };
    window.requestAnimationFrame=rafHooked;
  }
  function unhookRaf(){if(window.requestAnimationFrame===rafHooked)window.requestAnimationFrame=rafOrig;rafHooked=null;}
  // Les modules figés (Object.freeze) refusent l'instrumentation : leur temps finissait dans « Logique du jeu (reste) ».
  // On les remplace par une copie modifiable, qui conserve les accesseurs (get/set).
  function thaw(){
    for(const n of ['BrickBuilder','VehicleSystem','Shooter','NPCs','Animals']){
      const o=window[n];if(!o||!Object.isFrozen(o))continue;
      const d=Object.getOwnPropertyDescriptors(o);
      for(const k of Object.keys(d)){d[k].configurable=true;if('value' in d[k])d[k].writable=true;}
      try{window[n]=Object.create(Object.getPrototypeOf(o),d);}catch(e){}
    }
  }
  function install(){
    thaw();
    hookRaf();
    SECS.forEach(s=>{try{const o=s.obj();if(o)hook(o,s.fn,secWrap(s.label));}catch(e){}});
    hook(renderer,'renderBufferDirect',drawWrap);
    hook(renderer,'render',passWrap);
    hook(renderer.shadowMap,'render',shadowWrap);
  }

  // ---------- contexte WebGL perdu, restauré ou remplacé ----------
  function rebind(){
    if(open)unhook();
    info=renderer.info;initGPU();
    if(open){install();info.autoReset=false;info.reset();knownProg=new Set();progLast=geoLast=texLast=-1;geoPrev=-1;}
  }
  // En capture sur document : suit aussi le nouveau canvas créé par recreateRenderer().
  document.addEventListener('webglcontextlost',e=>{
    if(e.target!==renderer.domElement)return;
    gpuOn=false;activeQ=null;activeLabel=null;pending.length=0;pool.length=0;
  },true);
  document.addEventListener('webglcontextrestored',e=>{
    if(e.target===renderer.domElement)setTimeout(rebind,0);   // après three.js, qui recrée info et shadowMap
  },true);

  // ---------- images longues vues par le navigateur (Chrome/Edge) : nomme le script, même hors de la boucle du jeu ----------
  let longFrames=[],observer=null;
  function watchLong(){
    try{
      observer=new PerformanceObserver(list=>{
        for(const f of list.getEntries()){
          if(f.duration<100)continue;
          const who=Array.from(f.scripts||[]).sort((a,b)=>b.duration-a.duration).slice(0,3)
            .map(s=>Math.round(s.duration)+' ms '+(s.sourceFunctionName||s.invoker||'?')+' ('+(String(s.sourceURL).split('/').pop().split('?')[0]||'?')+')');
          longFrames.unshift(Math.round(f.duration)+' ms : '+(who.join(' · ')||'aucun script long (GPU, ramasse-miettes ou navigateur)'));
          if(longFrames.length>8)longFrames.length=8;
        }
      });
      observer.observe({type:'long-animation-frame'});
    }catch(e){observer=null;}
  }

  // ---------- recensement du monde (1 fois par seconde) ----------
  let frustum=null,pm=null,sph=null;
  function doCensus(){
    const out={tiers:{},top:[],kids:typeof scene!=='undefined'?scene.children.length:0,studs:typeof studMeshes!=='undefined'?studMeshes.size:0};
    if(typeof extensionChunks==='undefined'||typeof cam==='undefined'||!THREE.Frustum)return out;
    if(!frustum){frustum=new THREE.Frustum();pm=new THREE.Matrix4();sph=new THREE.Sphere();}
    cam.updateMatrixWorld();pm.copy(cam.matrixWorld).invert().premultiply(cam.projectionMatrix);frustum.setFromProjectionMatrix(pm);   // matrice recalculée ici : ne dépend pas de l'état interne de la caméra
    tiers=new Map();extensionChunks.forEach(c=>{if(c.root)tiers.set(c.root,c.tier);const o=c.replaces;if(o&&o.root)tiers.set(o.root,o.tier);});
    extensionChunks.forEach(c=>{
      const k=c.tier|0,t=out.tiers[k]||(out.tiers[k]={chunks:0,objs:0,vis:0,inst:0,tri:0,triAll:0,name:(typeof LOD_TIERS!=='undefined'&&LOD_TIERS[k]&&LOD_TIERS[k].name)||('niv '+k)});
      t.chunks++;
      const scan=a=>{
        if(!a)return;
        for(let i=0;i<a.length;i++){
          const m=a[i],g=m&&m.geometry;if(!g)continue;
          t.objs++;
          const n=m.isInstancedMesh?m.count:1,tr=(g.index?g.index.count:(g.attributes.position?g.attributes.position.count:0))/3*n;
          t.triAll+=tr;
          if(!m.visible)continue;
          if(!g.boundingSphere)g.computeBoundingSphere();
          sph.copy(g.boundingSphere).applyMatrix4(m.matrixWorld);
          if(!frustum.intersectsSphere(sph))continue;
          t.vis++;t.inst+=n;t.tri+=tr;
          if(out.top.length<3||tr>out.top[out.top.length-1].tr){
            out.top.push({tr,tier:k,n,mat:m.material&&m.material.type||'?',shadow:!!m.castShadow});
            out.top.sort((a,b)=>b.tr-a.tr);if(out.top.length>3)out.top.length=3;
          }
        }
      };
      scan(c.meshes);scan(c.batches);
    });
    // objets racine hors chunks : ce sont eux qui s'ajoutent à CHAQUE passe (ombres, normales, image)
    if(typeof scene!=='undefined'){
      const own=new Set();
      extensionChunks.forEach(c=>{if(c.root)own.add(c.root);(c.meshes||[]).forEach(m=>m&&own.add(m));(c.batches||[]).forEach(m=>m&&own.add(m));});
      const cats={};let total=0;
      const kids=scene.children;
      for(let i=0;i<kids.length;i++){
        const o=kids[i];if(own.has(o)||(o.userData&&o.userData.__brickChunkRoot)||!o.visible||o.isLight)continue;
        const key=o.userData&&o.userData.brick?'brique posée':o.isInstancedMesh?'instancié hors chunk':(o.name||o.type);
        o.traverse(m=>{
          if(!m.isMesh||!m.geometry)return;
          for(let p=m;p;p=p.parent)if(!p.visible)return;
          const g=m.geometry;if(!g.boundingSphere)g.computeBoundingSphere();
          sph.copy(g.boundingSphere).applyMatrix4(m.matrixWorld);if(!frustum.intersectsSphere(sph))return;
          const c=cats[key]||(cats[key]={meshes:0,cast:0,mats:new Set(),tri:0});
          c.meshes++;if(m.castShadow)c.cast++;c.mats.add(m.material&&m.material.uuid);
          c.tri+=(g.index?g.index.count:(g.attributes.position?g.attributes.position.count:0))/3*(m.isInstancedMesh?m.count:1);total++;
        });
      }
      out.others=Object.keys(cats).map(k=>({name:k,...cats[k],mats:cats[k].mats.size})).sort((a,b)=>b.meshes-a.meshes).slice(0,5);
      out.rootHeavy=[];
      for(let i=0;i<kids.length;i++){
        const o=kids[i];if(!o.visible||o.isLight||own.has(o)||(o.userData&&o.userData.__brickChunkRoot))continue;
        let meshes=0,tri=0,materials=new Set(),shadows=0;
        o.traverse(m=>{if(!m.isMesh||!m.geometry)return;meshes++;if(m.castShadow)shadows++;materials.add(m.material&&m.material.uuid);
          const g=m.geometry;tri+=(g.index?g.index.count:(g.attributes.position?g.attributes.position.count:0))/3*(m.isInstancedMesh?m.count:1);});
        if(meshes>=20){
          const childStats=[];
          for(const ch of o.children){let cm=0,ct=0,cs=0;ch.traverse(m=>{if(!m.isMesh||!m.geometry)return;cm++;if(m.castShadow)cs++;const g=m.geometry;ct+=(g.index?g.index.count:(g.attributes.position?g.attributes.position.count:0))/3*(m.isInstancedMesh?m.count:1);});
            if(cm)childStats.push({name:ch.name||ch.type,meshes:cm,tri:Math.round(ct),shadows:cs,ud:Object.keys(ch.userData||{}).slice(0,4).join(','),tag:ch.userData&&ch.userData.isTrafficDriver?'conducteur':ch.userData&&ch.userData.isTrafficVehicle?'voiture IA':''});}
          childStats.sort((a,b)=>b.tri-a.tri);
          out.rootHeavy.push({name:o.name||o.type,uuid:o.uuid.slice(0,8),type:o.type,meshes,materials:materials.size,shadows,tri:Math.round(tri),children:o.children.length,tag:o.userData&&o.userData.isTrafficVehicle?'voiture IA':o.userData&&o.userData.isTrafficDriver?'conducteur':'',
            x:+o.position.x.toFixed(1),y:+o.position.y.toFixed(1),z:+o.position.z.toFixed(1),userData:Object.keys(o.userData||{}).slice(0,8).join(','),
            childTop:childStats.slice(0,4).map(c=>(c.tag?c.tag+'/':'')+c.name+':'+c.meshes+'m/'+num(c.tri)+'t/'+c.shadows+'s'+(c.ud?' ['+c.ud+']':'')).join(' | ')});
        }
      }
      out.rootHeavy.sort((a,b)=>b.tri-a.tri);out.rootHeavy.length=Math.min(8,out.rootHeavy.length);
      out.othersTotal=total;
    }
    return out;
  }

  // ---------- fenêtre de moyennes ----------
  function closeWindow(now){
    const n=Math.max(1,win.n),gn=Math.max(1,win.gpuN||win.n);
    const s={n:win.n,ms:win.ms/n,js:Math.min(win.js,win.ms)/n,pass:{},sec:{},gpu:{},shUpd:win.shUpd/n,gc:win.gc,alloc:win.alloc,span:now-win.t0};
    for(const l in win.pass){const p=win.pass[l];s.pass[l]={ms:p.ms/n,calls:p.calls/n,tri:p.tri/n};}
    for(const l in win.sec)s.sec[l]=win.sec[l]/n;
    for(const l in win.gpu)s.gpu[l]=win.gpu[l]/gn;
    s.src=Object.entries(win.src).map(([k,v])=>[k,v/n]).sort((a,b)=>b[1]-a[1]).slice(0,10);
    s.gpuTotal=Object.values(s.gpu).reduce((a,b)=>a+b,0);
    s.gpuOk=gpuOn&&win.gpuN>0;
    shown=s;win=mkWin();
  }

  // ---------- courbe ----------
  function drawGraph(){
    gx.clearRect(0,0,N,GH);
    const y=ms=>GH-Math.min(GH,GH*ms/50);
    for(let i=0;i<filled;i++){
      const ms=times[(head-filled+i+N)%N];
      gx.fillStyle=ms<=TARGET_MS+1?C.ok:ms<=34?C.mid:C.bad;gx.fillRect(N-filled+i,y(ms),1,GH-y(ms));
    }
    gx.fillStyle='rgba(255,255,255,.7)';gx.fillRect(0,y(TARGET_MS),N,1);   // objectif
  }

  // ---------- statistiques d'images ----------
  function stats(){
    const n=filled;if(!n)return{avg:0,worst:0,low:0,over33:0,over50:0};
    const a=Array.from(times.subarray(0,n)).sort((x,y)=>x-y);
    let sum=0,o33=0,o50=0;for(let i=0;i<n;i++){sum+=a[i];if(a[i]>33.4)o33++;if(a[i]>50)o50++;}
    return{avg:sum/n,worst:a[n-1],low:a[Math.min(n-1,Math.floor(n*.99))],over33:o33,over50:o50};
  }

  // ---------- synthèse ----------
  const TARGET_FPS=70,TARGET_MS=1000/TARGET_FPS;
  const strip=h=>String(h).replace(/<[^>]*>/g,'');
  const GROUPS={'PNJ':'PNJ','Chunks : construction':'Chargement du monde','Chunks : synchro':'Chargement du monde','Visibilité des chunks':'Chargement du monde','Eau : synchro':'Chargement du monde',
    'Sol : ground()':'Sol et collisions','Collision : blocked()':'Sol et collisions','Caméra : collision':'Sol et collisions','HUD':'Interface',
    'Véhicules':'Véhicules','Physique briques':'Physique','Reflets : calcul':'Reflets'};
  const PASS_NAMES={[L_MAIN]:'Dessin de la scène',[L_NORM]:'SSAO',[L_SHAD]:'Ombres',[L_POST]:'Effets d’image',[L_ENV]:'Reflets'};
  function summary(){
    const s=shown,st=stats(),costs={},add=(k,v)=>{if(v>0)costs[k]=(costs[k]||0)+v;};
    let calls=0,tris=0,used=0;
    if(s){
      for(const l in s.pass){const p=s.pass[l];add(PASS_NAMES[l],p.ms);used+=p.ms;calls+=p.calls;tris+=p.tri;}
      for(const l in s.sec)if(!isSub[l]){add(GROUPS[l]||'Divers',s.sec[l]);used+=s.sec[l];}
      if(s.sec['Composer (total)']){
        const inside=[L_MAIN,L_NORM,L_POST,L_SHAD].reduce((a,l)=>a+(s.pass[l]?s.pass[l].ms:0),0),over=Math.max(0,s.sec['Composer (total)']-inside);
        add('Effets d’image',over);used+=over;
      }
      add('Logique du jeu (reste)',s.js-used);
    }
    const queue=typeof chunkQueue!=='undefined'?chunkQueue.length:0;
    const ssao=typeof fxApi!=='undefined'&&!!fxApi&&typeof useFX!=='undefined'&&useFX&&fxApi.stage===0;
    const list=Object.entries(costs).filter(e=>e[1]>=.3).sort((a,b)=>b[1]-a[1]);
    let verdict='Mesure en cours…';
    if(s){
      const gpu=s.gpuOk?s.gpuTotal:0;
      if(st.avg<=TARGET_MS+.5)verdict='Objectif atteint.';
      else if(s.js>=gpu&&s.js>TARGET_MS*.8)verdict='Le processeur limite : '+fmt(s.js)+' ms par image, pour '+fmt(TARGET_MS)+' visées.';
      else if(gpu>TARGET_MS*.8)verdict='La carte graphique limite : '+fmt(gpu)+' ms par image.';
      else verdict='Images en attente de l’écran : vérifier sa fréquence (70 i/s exige au moins 75 Hz).';
    }
    const tips=[];
    if(queue>50)tips.push('Monde en cours de chargement : attendre avant de juger les performances.');
    if(ssao&&st.avg>TARGET_MS)tips.push('Couper le SSAO : la scène est dessinée deux fois.');
    if(s&&(s.sec['PNJ']||0)>3)tips.push('Les PNJ coûtent cher : voir les saccades.');
    return{s,st,list,calls,tris,queue,ssao,verdict,tips};
  }
  const chunksReady=()=>typeof extensionChunks!=='undefined'?extensionChunks.size:0;
  const title=t=>'<div style="margin-top:8px;color:'+C.dim+'">'+t+'</div>';
  const row=(a,b)=>'<div style="display:flex;justify-content:space-between;gap:8px"><span>'+a+'</span><span>'+b+'</span></div>';

  // ---------- affichage ----------
  function render(){
    const d=summary(),st=d.st,fps=st.avg?1000/st.avg:0,max=d.list.length?d.list[0][1]:1;
    const color=fps>=TARGET_FPS-2?C.ok:fps>=45?C.mid:C.bad;
    let h=row('<b style="font-size:28px;color:'+color+'">'+fmt(fps,0)+'</b> images/s',fmt(st.avg)+' ms · 1 % lents : '+fmt(st.low,0)+' ms');
    h+='<div>'+d.verdict+'</div>';
    if(d.s){
      h+=title('Temps processeur par image (ms)');
      d.list.slice(0,6).forEach(([k,v])=>{h+=row(k,fmt(v))+'<div style="height:3px;width:'+Math.round(v/max*100)+'%;background:'+C.acc+'"></div>';});
      h+=title('Rendu')+row(Math.round(d.calls)+' appels · '+num(d.tris)+' triangles',d.s.gpuOk?'GPU '+fmt(d.s.gpuTotal)+' ms':'GPU non mesuré');
    }
    h+=title('Saccades récentes');
    if(!spikes.length)h+='<div>Aucune</div>';
    spikes.slice(0,3).forEach(p=>{h+=row(fmt(p.ms,0)+' ms',strip(p.why).split(' · ')[0]);});
    h+=title('Monde')+row(chunksReady()+' chunks prêts',d.queue?d.queue+' en attente':'chargement terminé');
    d.tips.slice(0,2).forEach(t=>{h+='<div style="margin-top:6px;color:'+C.mid+'">'+t+'</div>';});
    h+=title(performance.now()<copiedUntil?'Rapport copié':'F3 fermer · F4 copier le rapport complet');
    text.innerHTML=h;
  }
  let copiedUntil=0;

  // ---------- rapport copié (F4) ----------
  function report(){
    const d=summary(),s=d.s,st=d.st,L=[];
    L.push('PERFORMANCES : '+fmt(st.avg?1000/st.avg:0,0)+' i/s · '+fmt(st.avg)+' ms · 1 % lents '+fmt(st.low)+' ms · pire '+fmt(st.worst)+' ms · objectif '+TARGET_FPS+' i/s');
    L.push(d.verdict);
    d.tips.forEach(t=>L.push('! '+t));
    if(s){
      L.push('','Processeur (ms/image, JS total '+fmt(s.js)+')');
      d.list.forEach(([k,v])=>L.push('  '+k.padEnd(26)+pad(fmt(v),6)));
      L.push('','Passes (CPU ms · GPU ms · appels · triangles)');
      PASSES.forEach(l=>{const p=s.pass[l];if(p)L.push('  '+l.padEnd(20)+pad(fmt(p.ms),5)+' · '+pad(s.gpuOk&&s.gpu[l]!==undefined?fmt(s.gpu[l]):'n/d',5)+' · '+pad(Math.round(p.calls),5)+' · '+num(p.tri));});
    }
    if(s&&s.src.length){L.push('','Appels de la scène principale par source (par image)');s.src.forEach(([k,v])=>L.push('  '+k.padEnd(40)+pad(Math.round(v),5)));}
    L.push('','Boucles d’animation (ms par appel en moyenne · pire · appels)');
    Object.entries(loops).sort((a,b)=>b[1].total-a[1].total).slice(0,8).forEach(([k,l])=>L.push('  '+k+' : '+fmt(l.total/l.n)+' · '+fmt(l.max,0)+' · '+l.n));
    L.push('','Saccades');
    spikes.slice(0,5).forEach(p=>L.push('  '+fmt(p.ms,0)+' ms : '+strip(p.why)));
    if(longFrames.length){L.push('','Images longues (script responsable)');longFrames.forEach(t=>L.push('  '+t));}
    L.push('','Monde : '+chunksReady()+' chunks prêts · '+d.queue+' en attente · villes '+(typeof objectQueue!=='undefined'?objectQueue.length:0));
    if(census){
      Object.keys(census.tiers).sort().forEach(k=>{const t=census.tiers[k];L.push('  '+t.name.padEnd(8)+t.chunks+' chunks · '+t.objs+' objets · '+t.vis+' visibles · '+num(t.tri)+' / '+num(t.triAll)+' tri');});
      census.top.forEach(t=>L.push('  pièce lourde : niveau '+t.tier+' · '+num(t.tr)+' tri (×'+t.n+')'));
      const same=new Map();   // objets identiques regroupés sur une ligne
      (census.rootHeavy||[]).forEach(o=>{const k=(o.tag||o.name)+' · '+o.meshes+' maillages · '+o.materials+' matériaux · '+o.shadows+' ombres';const e=same.get(k)||{n:0,tri:o.tri,top:o.childTop};e.n++;same.set(k,e);});
      if(same.size)L.push('','Gros objets hors chunks');
      same.forEach((e,k)=>L.push('  '+e.n+'× '+k+' · '+num(e.tri)+' tri'+(e.top?' | '+e.top.split(' | ')[0]:'')));
    }
    const m=info.memory,size=renderer.getSize(new THREE.Vector2()),mem=performance.memory;
    L.push('','Réglages : '+size.x+'×'+size.y+' @'+fmt(renderer.getPixelRatio(),2)+'x · SSAO '+(d.ssao?'oui':'non')+(typeof sun!=='undefined'&&sun.shadow?' · ombres '+sun.shadow.mapSize.x:''));
    L.push('Mémoire : '+m.geometries+' géométries ('+growth.geo+'/s) · '+m.textures+' textures · '+(info.programs?info.programs.length:0)+' programmes'+(mem?' · JS '+fmt(mem.usedJSHeapSize/1048576,0)+' Mo · ramasse-miettes '+gcCount10.length+'/10 s':'')+(s?' · alloc '+fmt(s.alloc/1048576/(s.span/1000),0)+' Mo/s':''));
    if(newProg.length)L.push('Shaders compilés en jeu : '+newProg.map(n=>n.name).join(', '));
    if(typeof pl!=='undefined'&&pl)L.push('Position : '+fmt(pl.x)+' '+fmt(pl.y)+' '+fmt(pl.z));
    return L.join('\n');
  }
  const spikeLimit=()=>Math.max(40,Math.round(stats().avg*2));

  // ---------- boucle ----------
  function tick(now){
    if(!open)return;
    raf=rafOrig(tick);
    if(renderer.getContext()!==gl)rebind();   // renderer recréé (changement d'anti-aliasing)
    const t=performance.now();
    const js=jsFrame;jsFrame=0;let dt=0;
    if(last){dt=Math.min(300,now-last);times[head]=Math.min(200,dt);jsT[head]=Math.min(dt,js);head=(head+1)%N;filled=Math.min(N,filled+1);}
    last=now;
    collect();
    // tas JS : une chute brutale = passage du ramasse-miettes ; les hausses = allocations
    let gcNow=false;
    if(performance&&performance.memory){
      const u=performance.memory.usedJSHeapSize;
      if(heapPrev){if(u<heapPrev-1.5*1048576){gcNow=true;win.gc++;gcCount10.push(t);}else if(u>heapPrev)win.alloc+=u-heapPrev;}
      heapPrev=u;while(gcCount10.length&&t-gcCount10[0]>10000)gcCount10.shift();
    }
    // la saccade vue maintenant a été causée par l'image PRÉCÉDENTE (son travail a retardé celle-ci)
    if(dt){
      win.n++;win.ms+=dt;win.js+=js;win.shUpd+=shadowN?1:0;
      for(const l in fr){const o=fr[l],p=win.pass[l]||(win.pass[l]={ms:0,calls:0,tri:0});p.ms+=o.ms;p.calls+=o.calls;p.tri+=o.tri;}
      for(const l in secF){win.sec[l]=(win.sec[l]||0)+secF[l];win.secN[l]=(win.secN[l]||0)+secC[l];}
      if(dt>spikeLimit()&&filled>20){
        const parts=[];
        for(const l in prevSecF)if(!isSub[l]&&prevSecF[l]>1.5)parts.push([l,prevSecF[l]]);
        for(const l in prevFr)if(prevFr[l].ms>3)parts.push([l+' (soumission)',prevFr[l].ms]);
        parts.sort((a,b)=>b[1]-a[1]);
        const known=parts.reduce((a,b)=>a+b[1],0);
        let why=parts.slice(0,3).map(p=>p[0]+' '+fmt(p[1])).join(' · ');
        if(known<dt*.5)why+=(why?' · ':'')+span(C.mid,'non mesuré (GPU, navigateur ou autre script) '+fmt(dt-known,0)+' ms');
        if(prevDel.prog>0){const np=newProg[newProg.length-1];why+=' '+span(C.bad,'· +'+prevDel.prog+' programme(s) = compilation de shader'+(np?' ('+np.name+(np.tags?' '+np.tags:'')+')':''));}
        if(prevDel.geo>25)why+=' '+span(C.mid,'· +'+prevDel.geo+' géométries (envoi GPU)');
        if(prevDel.tex>0)why+=' '+span(C.mid,'· +'+prevDel.tex+' texture(s)');
        if(gcNow)why+=' '+span(C.mid,'· ramasse-miettes ?');
        spikes.unshift({at:t,ms:dt,why});if(spikes.length>8)spikes.length=8;
      }
    }
    const mi=info.memory,pc=info.programs?info.programs.length:0;
    const curDel={prog:progLast<0?0:pc-progLast,geo:geoLast<0?0:mi.geometries-geoLast,tex:texLast<0?0:mi.textures-texLast};
    if(info.programs&&pc!==progLast){
      info.programs.forEach(p=>{const k=p.cacheKey||p.id;if(!knownProg.has(k)){knownProg.add(k);if(progLast>=0){const ck=String(p.cacheKey||'');newProg.push({at:t,name:p.name||'?',tags:['instancing','instancingColor','vertexColors','transparent','glass','emissive','skinning'].filter(x=>ck.indexOf(x)>=0).join('+')});if(newProg.length>5)newProg.shift();}}});
    }
    progLast=pc;geoLast=mi.geometries;texLast=mi.textures;
    prevFr=fr;prevSecF=secF;prevJs=js;
    prevDel=curDel;
    fr={};secF={};secC={};shadowN=0;
    if(t-win.t0>=WIN)closeWindow(t);
    if(t-lastCensus>1000){
      lastCensus=t;census=doCensus();
      const mm=info.memory;if(geoPrev>=0){growth.geo=mm.geometries-geoPrev;growth.tex=mm.textures-texPrev;}geoPrev=mm.geometries;texPrev=mm.textures;
    }
    if(now-textAt>500){textAt=now;render();drawGraph();}
    info.reset();        // autoReset désactivé pendant l'affichage : les compteurs cumulent TOUTES les passes de l'image (ombre, SSAO, bloom…)
  }
  function show(){
    if(open)return;if(renderer.getContext()!==gl)rebind();info=renderer.info;open=true;box.hidden=false;prevAutoReset=info.autoReset;info.autoReset=false;info.reset();
    filled=0;head=0;last=0;textAt=0;win=mkWin();shown=null;spikes=[];census=null;geoPrev=-1;heapPrev=0;gcCount10=[];lastCensus=0;jsFrame=0;knownProg=new Set();newProg=[];
    fr={};secF={};secC={};prevFr={};prevSecF={};prevDel={prog:0,geo:0,tex:0};progLast=-1;
    longFrames=[];loops={};watchLong();install();raf=rafOrig(tick);
  }
  function hide(){
    if(!open)return;open=false;box.hidden=true;cancelAnimationFrame(raf);info.autoReset=prevAutoReset;
    endQ();unhook();unhookRaf();if(observer){observer.disconnect();observer=null;}
    while(pending.length)pool.push(pending.shift().q);
  }
  const toggle=()=>open?hide():show();
  function copy(){
    const t=report();copiedUntil=performance.now()+2000;
    try{navigator.clipboard.writeText(t).catch(()=>console.log(t));}catch(e){console.log(t);}
    render();return t;
  }
  addEventListener('keydown',e=>{
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key==='F3'){e.preventDefault();toggle();}          // F3 ouvre la recherche du navigateur par défaut
    else if(e.key==='F4'&&open){e.preventDefault();copy();}
  });
  window.PerfDebug=Object.freeze({show,hide,toggle,copy,snapshot:()=>({stats:stats(),window:shown,world:census,spikes:spikes.slice()}),get open(){return open;}});
})();
