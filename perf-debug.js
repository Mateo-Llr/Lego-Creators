// ==========================================================================
// Petit menu de débogage des performances : F3 pour l'afficher / le masquer.
// FPS, temps d'image (moyen, pire, « 1 % bas »), courbe des dernières images, compteurs de rendu (appels de dessin, triangles, géométries,
// textures, programmes), chunks du monde, mémoire JS (Chrome) et position. Rien n'est calculé tant que le menu est masqué.
// À charger en dernier (après app.js) : window.PerfDebug.toggle() / .show() / .hide().
// ==========================================================================
(()=>{
  'use strict';
  if(typeof renderer==='undefined'){console.warn('[Debug] renderer introuvable : charger perf-debug.js après app.js.');return;}
  const N=120;                                   // images mémorisées pour la courbe et les statistiques
  const box=document.createElement('div');
  box.id='perfDebug';box.hidden=true;box.setAttribute('aria-hidden','true');
  Object.assign(box.style,{position:'fixed',left:'8px',top:'8px',zIndex:'60',pointerEvents:'none',padding:'6px 8px',borderRadius:'8px',
    background:'rgba(8,12,20,.72)',color:'#e8f0ff',font:'11px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',whiteSpace:'pre',
    textShadow:'0 1px 1px #000',minWidth:'200px'});
  const text=document.createElement('div'),graph=document.createElement('canvas');
  graph.width=N;graph.height=26;Object.assign(graph.style,{display:'block',width:N+'px',height:'26px',marginTop:'4px',imageRendering:'pixelated'});
  box.append(text,graph);document.body.appendChild(box);
  const gx=graph.getContext('2d');

  const times=new Float32Array(N);let head=0,filled=0,last=0,raf=0,open=false,textAt=0;
  const info=renderer.info;
  let prevAutoReset=info.autoReset;
  const fmt=(v,d=1)=>v.toFixed(d);
  const num=v=>v>=1e6?fmt(v/1e6,2)+' M':v>=1e4?fmt(v/1e3,1)+' k':String(v);

  function stats(){
    const n=filled,a=Array.from(times.subarray(0,n)).sort((x,y)=>x-y);
    if(!n)return{avg:0,worst:0,low:0};
    let sum=0;for(let i=0;i<n;i++)sum+=a[i];
    return{avg:sum/n,worst:a[n-1],low:a[Math.min(n-1,Math.floor(n*.99))]};
  }
  function drawGraph(){
    gx.clearRect(0,0,N,26);
    // repères : 16,7 ms (60 i/s) et 33,3 ms (30 i/s) ; l'échelle va de 0 à 50 ms
    gx.fillStyle='rgba(255,255,255,.18)';gx.fillRect(0,26-26*16.7/50,N,1);gx.fillRect(0,26-26*33.3/50,N,1);
    for(let i=0;i<filled;i++){
      const idx=(head-filled+i+N)%N,ms=times[idx],h=Math.max(1,Math.min(26,26*ms/50));
      gx.fillStyle=ms<=18?'#5fe08a':ms<=34?'#ffd34d':'#ff6a5a';
      gx.fillRect(N-filled+i,26-h,1,h);
    }
  }
  function render(){
    const s=stats(),r=info.render,m=info.memory,p=typeof pl!=='undefined'?pl:null;
    const lines=[];
    lines.push(fmt(s.avg?1000/s.avg:0,0)+' i/s   '+fmt(s.avg)+' ms  (pire '+fmt(s.worst)+' · 1% bas '+fmt(s.low)+')');
    lines.push('Dessin   '+r.calls+' appels · '+num(r.triangles)+' tri · '+r.points+' pts');
    lines.push('Mémoire  '+m.geometries+' géométries · '+m.textures+' textures · '+(info.programs?info.programs.length:0)+' programmes');
    const size=renderer.getSize(new THREE.Vector2());
    lines.push('Écran    '+size.x+'×'+size.y+' @'+fmt(renderer.getPixelRatio(),2)+'x'+(typeof fxApi!=='undefined'&&fxApi?'  SSAO '+(fxApi.stage===0?'oui':'non'):''));
    if(typeof extensionChunks!=='undefined')lines.push('Chunks   '+extensionChunks.size+(typeof chunkQueue!=='undefined'?' · file '+chunkQueue.length:'')+(typeof disposeQueue!=='undefined'?' · à libérer '+disposeQueue.length:''));
    if(typeof scene!=='undefined')lines.push('Scène    '+scene.children.length+' objets racine');
    if(performance&&performance.memory)lines.push('JS       '+fmt(performance.memory.usedJSHeapSize/1048576,0)+' / '+fmt(performance.memory.jsHeapSizeLimit/1048576,0)+' Mo');
    if(p)lines.push('Position '+fmt(p.x)+' '+fmt(p.y)+' '+fmt(p.z));
    text.textContent=lines.join('\n');
  }
  function tick(now){
    if(!open)return;
    raf=requestAnimationFrame(tick);
    if(last){times[head]=Math.min(200,now-last);head=(head+1)%N;filled=Math.min(N,filled+1);}
    last=now;
    if(now-textAt>250){textAt=now;render();drawGraph();}
    info.reset();        // autoReset désactivé pendant l'affichage : les compteurs cumulent TOUTES les passes de l'image (ombre, SSAO, bloom…)
  }
  function show(){
    if(open)return;open=true;box.hidden=false;prevAutoReset=info.autoReset;info.autoReset=false;info.reset();
    filled=0;head=0;last=0;textAt=0;raf=requestAnimationFrame(tick);
  }
  function hide(){
    if(!open)return;open=false;box.hidden=true;cancelAnimationFrame(raf);info.autoReset=prevAutoReset;
  }
  const toggle=()=>open?hide():show();
  addEventListener('keydown',e=>{
    if(e.key!=='F3'||e.ctrlKey||e.metaKey||e.altKey)return;
    e.preventDefault();toggle();      // F3 ouvre la recherche du navigateur par défaut
  });
  window.PerfDebug=Object.freeze({show,hide,toggle,get open(){return open;}});
})();
