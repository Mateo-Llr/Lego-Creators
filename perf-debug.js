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
  Object.assign(box.style,{position:'fixed',left:'8px',top:'8px',zIndex:'60',pointerEvents:'none',padding:'6px 8px',borderRadius:'8px',
    background:'rgba(8,12,20,.80)',color:C.txt,font:'11px/1.33 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',whiteSpace:'pre',
    textShadow:'0 1px 1px #000',minWidth:'330px',maxHeight:'calc(100vh - 16px)',overflow:'hidden'});
  const text=document.createElement('div'),graph=document.createElement('canvas');
  const GH=34;graph.width=N;graph.height=GH;
  Object.assign(graph.style,{display:'block',width:(N*2)+'px',height:GH+'px',marginTop:'4px',imageRendering:'pixelated'});
  box.append(text,graph);document.body.appendChild(box);
  const gx=graph.getContext('2d');

  // ---------- état ----------
  const times=new Float32Array(N),jsT=new Float32Array(N);
  let head=0,filled=0,last=0,raf=0,open=false,textAt=0;
  const info=renderer.info;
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
  const mkWin=()=>({t0:performance.now(),n:0,ms:0,js:0,pass:{},sec:{},secN:{},gpu:{},gpuN:0,shUpd:0,gc:0,alloc:0});
  let win=mkWin(),shown=null;
  let knownProg=new Set(),newProg=[];
  let spikes=[],prevDel={prog:0,geo:0,tex:0},progLast=-1,geoLast=-1,texLast=-1;
  let heapPrev=0,gcCount10=[],lastCensus=0,census=null,geoPrev=-1,texPrev=-1,growth={geo:0,tex:0};

  // ---------- temps GPU (requêtes de minuterie) ----------
  let gl=null,tq=null,gpuOn=false,activeQ=null,activeLabel=null;
  const pending=[],pool=[];
  try{gl=renderer.getContext();if(gl&&gl.createQuery){tq=gl.getExtension('EXT_disjoint_timer_query_webgl2');gpuOn=!!tq;}}catch(e){gpuOn=false;}
  const gpuAvailable=gpuOn;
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
  const secWrap=label=>orig=>function(){
    if(!open)return orig.apply(this,arguments);
    const t=performance.now();
    try{return orig.apply(this,arguments);}
    finally{const d=performance.now()-t;secF[label]=(secF[label]||0)+d;secC[label]=(secC[label]||0)+1;}
  };
  // sections du code (sub = incluse dans la ligne du dessus, non additionnée)
  const SECS=[
    {label:'Physique briques',obj:()=>window.BrickBuilder,fn:'updatePhysics'},
    {label:'Véhicules',obj:()=>window.VehicleSystem,fn:'update'},
    {label:'Tir',obj:()=>window.Shooter,fn:'update'},
    {label:'PNJ',obj:()=>window.NPCs,fn:'update'},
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
  const rafOrig=window.requestAnimationFrame.bind(window);let jsFrame=0,rafHooked=null;
  function hookRaf(){
    if(rafHooked)return;
    rafHooked=function(cb){return rafOrig(function(t){if(!open)return cb(t);const s=performance.now();try{return cb(t);}finally{jsFrame+=performance.now()-s;}});};
    window.requestAnimationFrame=rafHooked;
  }
  function unhookRaf(){if(window.requestAnimationFrame===rafHooked)window.requestAnimationFrame=rafOrig;rafHooked=null;}
  function install(){
    hookRaf();
    SECS.forEach(s=>{try{const o=s.obj();if(o)hook(o,s.fn,secWrap(s.label));}catch(e){}});
    hook(renderer,'render',passWrap);
    hook(renderer.shadowMap,'render',shadowWrap);
  }

  // ---------- recensement du monde (1 fois par seconde) ----------
  let frustum=null,pm=null,sph=null;
  function doCensus(){
    const out={tiers:{},top:[],kids:typeof scene!=='undefined'?scene.children.length:0,studs:typeof studMeshes!=='undefined'?studMeshes.size:0};
    if(typeof extensionChunks==='undefined'||typeof cam==='undefined'||!THREE.Frustum)return out;
    if(!frustum){frustum=new THREE.Frustum();pm=new THREE.Matrix4();sph=new THREE.Sphere();}
    cam.updateMatrixWorld();pm.copy(cam.matrixWorld).invert().premultiply(cam.projectionMatrix);frustum.setFromProjectionMatrix(pm);   // matrice recalculée ici : ne dépend pas de l'état interne de la caméra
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
    for(const l in win.sec)s.sec[l]={ms:win.sec[l]/n,n:win.secN[l]/n};
    for(const l in win.gpu)s.gpu[l]=win.gpu[l]/gn;
    s.gpuTotal=Object.values(s.gpu).reduce((a,b)=>a+b,0);
    s.gpuOk=gpuOn&&win.gpuN>0;
    shown=s;win=mkWin();
  }

  // ---------- courbe ----------
  function drawGraph(){
    gx.clearRect(0,0,N,GH);
    gx.fillStyle='rgba(255,255,255,.18)';gx.fillRect(0,GH-GH*16.7/50,N,1);gx.fillRect(0,GH-GH*33.3/50,N,1);   // repères 60 i/s et 30 i/s ; échelle 0–50 ms
    for(let i=0;i<filled;i++){
      const idx=(head-filled+i+N)%N,ms=times[idx],h=Math.max(1,Math.min(GH,GH*ms/50)),hj=Math.max(0,Math.min(h,GH*jsT[idx]/50));
      gx.fillStyle=ms<=18?C.ok:ms<=34?C.mid:C.bad;gx.fillRect(N-filled+i,GH-h,1,h);
      gx.fillStyle='rgba(70,150,255,.9)';gx.fillRect(N-filled+i,GH-hj,1,hj);                  // bleu = part JavaScript de l'image
    }
  }

  // ---------- statistiques d'images ----------
  function stats(){
    const n=filled;if(!n)return{avg:0,worst:0,low:0,over33:0,over50:0};
    const a=Array.from(times.subarray(0,n)).sort((x,y)=>x-y);
    let sum=0,o33=0,o50=0;for(let i=0;i<n;i++){sum+=a[i];if(a[i]>33.4)o33++;if(a[i]>50)o50++;}
    return{avg:sum/n,worst:a[n-1],low:a[Math.min(n-1,Math.floor(n*.99))],over33:o33,over50:o50};
  }

  // ---------- diagnostic ----------
  function diagnose(s,st){
    if(!s)return span(C.dim,'mesure en cours…');
    const f=s.ms||st.avg;if(!f)return span(C.dim,'mesure en cours…');
    const cpuRender=PASSES.reduce((a,l)=>a+(s.pass[l]?s.pass[l].ms:0),0);
    const items=[];
    for(const l in s.sec)if(!isSub[l])items.push([l+' (CPU)',s.sec[l].ms]);
    items.push(['soumission du rendu (CPU)',cpuRender]);
    const gpuItems=s.gpuOk?Object.keys(s.gpu).map(l=>[l+' (GPU)',s.gpu[l]]):[];
    const best=a=>a.sort((x,y)=>y[1]-x[1])[0];
    let head,sus;
    if(s.gpuOk&&s.gpuTotal>f*.8){head=span(C.bad,'GPU')+' limite : '+fmt(s.gpuTotal)+' ms de GPU sur '+fmt(f)+' ms';sus=best(gpuItems);}
    else if(s.js>f*.8){head=span(C.bad,'CPU')+' limite : '+fmt(s.js)+' ms de JS sur '+fmt(f)+' ms';sus=best(items.concat([]));}
    else if(f<17.5){head=span(C.ok,'OK')+' : 60 i/s tenus ('+fmt(s.js)+' ms JS'+(s.gpuOk?' · '+fmt(s.gpuTotal)+' ms GPU':'')+')';}
    else{head=span(C.mid,'Plafond / vsync')+' : JS '+fmt(s.js)+' ms'+(s.gpuOk?' · GPU '+fmt(s.gpuTotal)+' ms':'')+' pour '+fmt(f)+' ms';if(s.gpuOk&&gpuItems.length)sus=best(gpuItems);}
    return head+(sus&&sus[1]>.3?'\n  suspect n°1 : '+span(C.acc,sus[0])+' '+fmt(sus[1])+' ms':'');
  }

  // ---------- affichage ----------
  function render(){
    const st=stats(),s=shown,r=info.render,m=info.memory,L=[];
    const fps=st.avg?1000/st.avg:0;
    L.push(span(col(st.avg,18,34),fmt(fps,0)+' i/s   '+fmt(st.avg)+' ms')+'  (pire '+fmt(st.worst)+' · 1% bas '+fmt(st.low)+')   '+span(st.over33?C.mid:C.dim,'>33 ms : '+st.over33+'/'+filled)+(st.over50?span(C.bad,'  >50 ms : '+st.over50):''));
    L.push('Diagnostic  '+diagnose(s,st));
    if(s){
      // --- Image : JS contre attente, puis le détail
      const cpuRender=PASSES.reduce((a,l)=>a+(s.pass[l]?s.pass[l].ms:0),0);
      let secSum=0;for(const l in s.sec)if(!isSub[l])secSum+=s.sec[l].ms;
      const compS=s.sec['Composer (total)'],compOver=compS?Math.max(0,compS.ms-[L_MAIN,L_NORM,L_POST,L_SHAD].reduce((x,l)=>x+(s.pass[l]?s.pass[l].ms:0),0)):0;
      const other=Math.max(0,s.js-cpuRender-secSum-compOver),wait=Math.max(0,s.ms-s.js);
      L.push(span(C.dim,'── Image (ms, moyenne) · courbe : bleu = JS, couleur = attente GPU/vsync'));
      L.push('JS total '+pad(fmt(s.js),5)+' '+span(C.acc,bar(s.js,s.ms||1))+'   attente '+pad(fmt(wait),5));
      L.push('  rendu (soumission)  '+pad(fmt(cpuRender),5)+' '+span(C.acc,bar(cpuRender,s.ms||1)));
      Object.keys(s.sec).sort((a,b)=>(isSub[a]-isSub[b])||0).filter(l=>!isSub[l]).sort((a,b)=>s.sec[b].ms-s.sec[a].ms).forEach(l=>{
        const v=s.sec[l].ms;if(v<.02)return;
        L.push('  '+(l+'                       ').slice(0,21)+pad(fmt(v,2),5)+' '+span(C.acc,bar(v,s.ms||1))+(l==='Chunks : construction'?subLines(s):''));
      });
      const comp=s.sec['Composer (total)'];
      if(comp){
        const inside=[L_MAIN,L_NORM,L_POST,L_SHAD].reduce((a,l)=>a+(s.pass[l]?s.pass[l].ms:0),0),over=Math.max(0,comp.ms-inside);
        L.push('  composer : surcoût     '+pad(fmt(over,2),5)+' '+span(C.acc,bar(over,s.ms||1))+span(C.dim,'  (hors dessin)'));
        const sw=(s.sec['SSAO : échange géométries']?s.sec['SSAO : échange géométries'].ms:0)+(s.sec['SSAO : restauration']?s.sec['SSAO : restauration'].ms:0);
        if(sw>=.02)L.push('      └ échange géom. SSAO '+pad(fmt(sw,2),5)+' ms');
      }
      L.push('  autre (logique, caméra, ciel…) '+pad(fmt(other),4));
      // --- GPU / passes
      L.push(span(C.dim,'── Passes de rendu  (GPU ms · CPU ms · appels · triangles)'+(gpuAvailable?'':'  [minuterie GPU indisponible]')));
      let tc=0,tt=0,tg=0;
      PASSES.forEach(l=>{
        const p=s.pass[l];if(!p)return;
        const g=s.gpuOk&&s.gpu[l]!==undefined?s.gpu[l]:null;tc+=p.calls;tt+=p.tri;if(g!==null)tg+=g;
        L.push((l+'                  ').slice(0,17)+' '+(g!==null?span(col(g,4,9),pad(fmt(g),5)):span(C.dim,'  n/d'))+' · '+pad(fmt(p.ms),5)+' · '+pad(Math.round(p.calls),4)+' · '+pad(num(p.tri),7)+(g!==null?' '+span(col(g,4,9),bar(g,s.ms||1)):''));
      });
      L.push('Total             '+(s.gpuOk?pad(fmt(tg),5):'  n/d')+' ·       · '+pad(Math.round(tc),4)+' · '+pad(num(tt),7)+'   '+span(C.dim,'ombres recalculées '+fmt(s.shUpd,1)+'×/image'));
    }
    // --- Pics
    L.push(span(C.dim,'── Dernières saccades (images > '+spikeLimit()+' ms)'));
    if(!spikes.length)L.push(span(C.dim,'  aucune'));
    spikes.slice(0,4).forEach(sp=>L.push('  il y a '+pad(fmt((performance.now()-sp.at)/1000,0),3)+' s  '+span(col(sp.ms,34,60),pad(fmt(sp.ms,0),3)+' ms')+'  '+sp.why));
    // --- Monde
    L.push(span(C.dim,'── Monde'));
    const q=[];
    if(typeof extensionChunks!=='undefined')q.push(extensionChunks.size+' chunks');
    if(typeof chunkQueue!=='undefined')q.push('file '+chunkQueue.length);
    if(typeof objectQueue!=='undefined')q.push('villes '+objectQueue.length);
    if(typeof decorQueue!=='undefined')q.push('décor '+decorQueue.length);
    if(typeof waterQueue!=='undefined')q.push('eau '+waterQueue.length);
    if(typeof disposeQueue!=='undefined')q.push('à libérer '+disposeQueue.length);
    L.push(q.join(' · '));
    const lastTask=window.__brickLastChunkTask;
    if(lastTask)L.push(span(C.dim,'  dernière étape : ')+lastTask.kind+' '+fmt(lastTask.ms,1)+' ms'+(lastTask.key?' · '+lastTask.key:'')+(lastTask.tier>=0?' · niv '+lastTask.tier:''));
    if(census){
      L.push(span(C.dim,' niveau        chunks  objets  visibles  tri dans le champ / total'));
      Object.keys(census.tiers).sort().forEach(k=>{const t=census.tiers[k];
        L.push((' '+k+' '+t.name+'              ').slice(0,15)+pad(t.chunks,6)+pad(t.objs,8)+pad(t.vis,9)+'  '+pad(num(t.tri),7)+' / '+num(t.triAll));});
      census.top.forEach(t=>L.push(span(C.dim,'  lourd : niv '+t.tier+' · ')+num(t.tr)+' tri (×'+t.n+') '+span(C.dim,t.mat.replace('Mesh','')+(t.shadow?' · ombre':''))));
      L.push('Scène '+census.kids+' objets racine · '+census.studs+' groupes de tenons');
      if(census.others){
        L.push(span(C.dim,'── Hors chunks, dans le champ : '+census.othersTotal+' appels de dessin PAR passe'));
        census.others.forEach(o=>L.push('  '+(o.name+'                          ').slice(0,26)+pad(o.meshes,4)+' maillages · '+pad(o.mats,3)+' matériaux · '+span(C.dim,o.cast+' ombres · '+num(o.tri)+' tri')));
        if(census.rootHeavy)census.rootHeavy.forEach(o=>{L.push('  ROOT '+(o.tag?o.tag+' ':'')+o.name+' ['+o.uuid+'] '+o.meshes+' maillages · '+o.materials+' mat. · '+o.shadows+' ombres · '+num(o.tri)+' tri · '+o.children+' enfants · '+o.x+','+o.y+','+o.z);if(o.childTop)L.push('    enfants lourds : '+o.childTop);});
      }
    }
    // --- Mémoire
    L.push(span(C.dim,'── Mémoire & écran'));
    if(newProg.length)L.push(span(C.dim,'Programmes compilés en jeu : ')+newProg.map(n=>n.name+(n.tags?'['+n.tags+']':'')).join(', '));
    L.push(m.geometries+' géométries '+growthTxt(growth.geo)+' · '+m.textures+' textures '+growthTxt(growth.tex)+' · '+(info.programs?info.programs.length:0)+' programmes');
    if(performance&&performance.memory){
      const gcs=gcCount10.length;
      L.push('JS '+fmt(performance.memory.usedJSHeapSize/1048576,0)+' / '+fmt(performance.memory.jsHeapSizeLimit/1048576,0)+' Mo · '+span(gcs>6?C.mid:C.dim,'ramasse-miettes '+gcs+'/10 s')+(s?' · alloc '+fmt(s.alloc/1048576/(s.span/1000),1)+' Mo/s':''));
    }
    const size=renderer.getSize(new THREE.Vector2());
    let fx='';if(typeof useFX!=='undefined'&&typeof fxApi!=='undefined'){fx=!useFX||!fxApi?'  effets : non':'  SSAO '+(fxApi.stage===0?'oui':'non');}
    let sh='';if(typeof sun!=='undefined'&&sun.shadow)sh='  ombres '+sun.shadow.mapSize.x+'²';
    L.push(size.x+'×'+size.y+' @'+fmt(renderer.getPixelRatio(),2)+'x'+fx+sh);
    if(typeof pl!=='undefined'&&pl)L.push('Position '+fmt(pl.x)+' '+fmt(pl.y)+' '+fmt(pl.z));
    L.push(span(C.dim,'F3 masquer · F4 copier le rapport'));
    text.innerHTML=L.join('\n');
  }
  function subLines(s){
    let out='';
    ['créer chunk','décor','regroupement','libération','masque d\'eau'].forEach(l=>{const v=s.sec[l];if(v&&v.ms>=.05)out+='\n      └ '+(l+'            ').slice(0,14)+pad(fmt(v.ms,2),5)+' ms';});
    return out;
  }
  const growthTxt=v=>v>0?span(v>20?C.bad:C.mid,'(+'+v+'/s)'):v<0?span(C.dim,'('+v+'/s)'):'';
  const spikeLimit=()=>Math.max(40,Math.round(stats().avg*2));

  // ---------- boucle ----------
  function tick(now){
    if(!open)return;
    raf=rafOrig(tick);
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
        if(known<dt*.5)why+=(why?' · ':'')+span(C.mid,'attente GPU / système '+fmt(dt-known,0)+' ms');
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
    if(now-textAt>250){textAt=now;render();drawGraph();}
    info.reset();        // autoReset désactivé pendant l'affichage : les compteurs cumulent TOUTES les passes de l'image (ombre, SSAO, bloom…)
  }
  function show(){
    if(open)return;open=true;box.hidden=false;prevAutoReset=info.autoReset;info.autoReset=false;info.reset();
    filled=0;head=0;last=0;textAt=0;win=mkWin();shown=null;spikes=[];census=null;geoPrev=-1;heapPrev=0;gcCount10=[];lastCensus=0;jsFrame=0;knownProg=new Set();newProg=[];
    fr={};secF={};secC={};prevFr={};prevSecF={};prevDel={prog:0,geo:0,tex:0};progLast=-1;
    install();raf=rafOrig(tick);
  }
  function hide(){
    if(!open)return;open=false;box.hidden=true;cancelAnimationFrame(raf);info.autoReset=prevAutoReset;
    endQ();unhook();unhookRaf();
    while(pending.length)pool.push(pending.shift().q);
  }
  const toggle=()=>open?hide():show();
  function copy(){
    const t=text.innerText||text.textContent;
    try{navigator.clipboard.writeText(t);}catch(e){console.log(t);}
    return t;
  }
  addEventListener('keydown',e=>{
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key==='F3'){e.preventDefault();toggle();}          // F3 ouvre la recherche du navigateur par défaut
    else if(e.key==='F4'&&open){e.preventDefault();copy();}
  });
  window.PerfDebug=Object.freeze({show,hide,toggle,copy,snapshot:()=>({stats:stats(),window:shown,world:census,spikes:spikes.slice()}),get open(){return open;}});
})();
