// ==========================================================================
// Mode tactile (téléphone) : écran de démarrage « Jouer » (plein écran + portrait), joystick gauche
// (déplacement) et droit (caméra), bouton de saut, pincement = zoom, appui long = retirer une pièce (mode construction).
//   base du joystick     : 60474.dat  (Plate 4 x 4 Round with Hole and Snapstud)
//   partie qui bouge     : 14769.dat  (Tile 2 x 2 Round with Round Underside Stud)
// Les deux pièces sont rendues en images (vue de dessus légèrement inclinée) puis affichées en CSS avec une
// légère transparence. Si un fichier manque, un dessin CSS de secours prend le relais.
//
// À charger APRÈS app.js (renderer, scene, k, dist, down, removeAt, loadDatModel, mergeGeos, lin…).
// Lit par app.js : window.touchInput = {active,x,z,run,look,lx,ly}.
// Forcer / désactiver (tests sur ordinateur) : ?touch=1 / ?touch=0
// ==========================================================================
(()=>{
  'use strict';
  const flag=new URLSearchParams(location.search).get('touch');
  const coarse=matchMedia('(pointer:coarse)').matches||(navigator.maxTouchPoints>0&&'ontouchstart' in window);
  if(flag==='0'||(flag!=='1'&&!coarse))return;
  if(typeof THREE==='undefined'||typeof renderer==='undefined'||typeof scene==='undefined'||typeof k==='undefined'||typeof loadDatModel!=='function'){
    console.warn('[Tactile] dépendances manquantes : charger touch.js après app.js.');return;
  }
  document.body.classList.add('touch');

  const BASE_PART='60474.dat',KNOB_PART='14769.dat',PART_DIR='assets/tiles/';
  const BASE_COLOR=0x5F6670,KNOB_COLOR=0xC91A09;     // gris bleuté foncé, rouge vif
  const DEAD=.12,RUN_AT=.9;                           // zone morte ; au-delà de 90 % de la course : on court

  const input=window.touchInput={active:false,x:0,z:0,run:false,look:false,lx:0,ly:0};
  const el=(tag,cls,parent,html)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(html)n.innerHTML=html;if(parent)parent.appendChild(n);return n;};

  // ---------- Écran de démarrage ----------
  const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  const standalone=matchMedia('(display-mode: fullscreen)').matches||matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
  const start=el('div','',document.body);start.id='touchStart';
  start.innerHTML='<div class="touch-title">Brick World</div>'+
    '<p>Plein écran, en mode portrait.<br>Joystick gauche : marcher · joystick droit : caméra.</p>'+
    '<button type="button" class="touch-play">Jouer</button>'+
    (ios&&!standalone?'<small>Sur iPhone : touche Partager, puis « Sur l’écran d’accueil », pour jouer en plein écran.</small>':'');
  const root=el('div','',document.body);root.id='touchControls';root.setAttribute('aria-label','Commandes tactiles');
  let playing=false,wake=null;
  async function keepAwake(){try{if('wakeLock' in navigator)wake=await navigator.wakeLock.request('screen');}catch(_){}}
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&playing)keepAwake();});
  async function enter(){
    playing=true;start.hidden=true;document.body.classList.add('touch-playing');
    const d=document.documentElement;
    try{   // doit être appelé directement dans le geste de l'utilisateur
      if(!document.fullscreenElement&&!standalone){
        if(d.requestFullscreen)await d.requestFullscreen({navigationUI:'hide'});
        else if(d.webkitRequestFullscreen)d.webkitRequestFullscreen();
      }
    }catch(_){}
    try{if(screen.orientation&&screen.orientation.lock)await screen.orientation.lock('portrait');}catch(_){}
    keepAwake();
    dispatchEvent(new Event('resize'));
  }
  start.querySelector('.touch-play').addEventListener('click',enter);

  // ---------- Joysticks ----------
  function makeStick(side,onChange){
    const base=el('div','touch-stick touch-'+side,root),knob=el('div','touch-knob',base);
    let id=null,cx=0,cy=0,W=1;
    function move(e){
      let nx=(e.clientX-cx)/(W*.4),ny=(e.clientY-cy)/(W*.4);
      const len=Math.hypot(nx,ny);if(len>1){nx/=len;ny/=len;}
      knob.style.setProperty('--dx',(nx*W*.3).toFixed(1)+'px');knob.style.setProperty('--dy',(ny*W*.3).toFixed(1)+'px');
      const m=Math.hypot(nx,ny);
      if(m<DEAD){onChange(0,0,0);return;}
      const mag=(m-DEAD)/(1-DEAD),s=mag/m;
      onChange(nx*s,ny*s,mag);
    }
    function end(e){
      if(e&&e.pointerId!==id)return;
      id=null;base.classList.remove('on');
      knob.style.setProperty('--dx','0px');knob.style.setProperty('--dy','0px');onChange(0,0,0);
    }
    base.addEventListener('pointerdown',e=>{
      if(id!==null)return;id=e.pointerId;
      try{base.setPointerCapture(id);}catch(_){}
      const r=base.getBoundingClientRect();cx=r.left+r.width/2;cy=r.top+r.height/2;W=r.width;
      base.classList.add('on');move(e);e.preventDefault();
    });
    base.addEventListener('pointermove',e=>{if(e.pointerId===id){move(e);e.preventDefault();}});
    base.addEventListener('pointerup',end);base.addEventListener('pointercancel',end);base.addEventListener('lostpointercapture',end);
    base.addEventListener('contextmenu',e=>e.preventDefault());
    return{base,knob};
  }
  const left=makeStick('left',(x,y,mag)=>{input.x=x;input.z=-y;input.active=mag>0;input.run=mag>=RUN_AT;});
  const right=makeStick('right',(x,y,mag)=>{input.lx=x;input.ly=y;input.look=mag>0;});

  // ---------- Bouton de saut (maintenir = sauter plus haut) ----------
  const jump=el('button','touch-jump',root,'<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M5 15l7-7 7 7" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 21h14" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/></svg>');
  jump.type='button';jump.setAttribute('aria-label','Sauter');
  jump.addEventListener('pointerdown',e=>{e.preventDefault();k[' ']=1;jump.classList.add('on');try{jump.setPointerCapture(e.pointerId);}catch(_){}});
  const jumpEnd=()=>{k[' ']=0;jump.classList.remove('on');};
  jump.addEventListener('pointerup',jumpEnd);jump.addEventListener('pointercancel',jumpEnd);jump.addEventListener('lostpointercapture',jumpEnd);
  jump.addEventListener('contextmenu',e=>e.preventDefault());
  const resetAll=()=>{input.active=input.look=input.run=false;input.x=input.z=input.lx=input.ly=0;jumpEnd();};
  addEventListener('blur',resetAll);document.addEventListener('visibilitychange',()=>{if(document.hidden)resetAll();});

  // ---------- Sur la scène : pincement = zoom, appui long = retirer (mode construction) ----------
  const canvas=renderer.domElement,pointers=new Map();let pinch=0,pressTimer=0;
  const pinchDistance=()=>{const [a,b]=[...pointers.values()];return Math.hypot(a.x-b.x,a.y-b.y);};
  canvas.addEventListener('pointerdown',e=>{
    if(e.pointerType!=='touch')return;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    clearTimeout(pressTimer);
    if(pointers.size===2){down=null;pinch=pinchDistance();}   // down=null : le pincement ne fait pas tourner la caméra
    else if(pointers.size===1&&build){
      pressTimer=setTimeout(()=>{if(down&&down.m<6&&pointers.size===1){down=null;removeAt();if(navigator.vibrate)navigator.vibrate(18);}},520);
    }
  });
  addEventListener('pointermove',e=>{
    const p=pointers.get(e.pointerId);if(!p)return;
    p.x=e.clientX;p.y=e.clientY;
    if(pointers.size===2){const d=pinchDistance();dist=Math.max(.08,Math.min(40,dist-(d-pinch)*.045));pinch=d;}
  });
  const lift=e=>{pointers.delete(e.pointerId);clearTimeout(pressTimer);};
  addEventListener('pointerup',lift);addEventListener('pointercancel',lift);

  // ---------- Images des pièces LDraw ----------
  const toSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;toSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  async function geometryOf(file){
    const model=await loadDatModel({url:PART_DIR+file,file,library:'official'});
    model.rotation.x=Math.PI;model.scale.setScalar(LDRAW_SCALE);model.updateMatrixWorld(true);
    const parts=[];
    model.traverse(n=>{if(!n.isMesh)return;const g=n.geometry.clone();g.applyMatrix4(n.matrixWorld);parts.push(g);});
    if(!parts.length)throw new Error('aucune surface');
    const g=mergeGeos(parts);parts.forEach(p=>p.dispose());
    g.computeBoundingBox();
    const s=g.boundingBox.getSize(new THREE.Vector3()),c=g.boundingBox.getCenter(new THREE.Vector3()),k1=1/Math.max(s.x,s.z,1e-6);
    g.translate(-c.x,-c.y,-c.z);g.scale(k1,k1,k1);     // diamètre = 1, centré
    return g;
  }
  const PX=320,hold=new THREE.Color();
  function snapshot(geo,hex){
    const s=new THREE.Scene();s.environment=scene.environment;
    s.add(new THREE.HemisphereLight(0xffffff,0x8899aa,.75));
    const sun=new THREE.DirectionalLight(0xfff4e0,1.6);sun.position.set(-1.5,3,2);s.add(sun);
    const mat=new THREE.MeshPhysicalMaterial({color:lin(hex),roughness:.42,clearcoat:.25,clearcoatRoughness:.3,envMapIntensity:.9});
    s.add(new THREE.Mesh(geo,mat));
    const cam=new THREE.OrthographicCamera(-.56,.56,.56,-.56,.1,20);cam.position.set(0,4,1.25);cam.lookAt(0,0,0);   // vue de dessus, légèrement inclinée : on voit la tranche
    const rt=new THREE.WebGLRenderTarget(PX,PX,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
    const prevTarget=renderer.getRenderTarget(),prevAlpha=renderer.getClearAlpha();renderer.getClearColor(hold);
    let url=null;
    try{
      renderer.setRenderTarget(rt);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(s,cam);
      const data=new Uint8Array(PX*PX*4);renderer.readRenderTargetPixels(rt,0,0,PX,PX,data);
      const cv=document.createElement('canvas');cv.width=cv.height=PX;
      const g=cv.getContext('2d'),img=g.createImageData(PX,PX);
      for(let y=0;y<PX;y++){const a=(PX-1-y)*PX*4,b=y*PX*4;
        for(let x=0;x<PX*4;x+=4){img.data[b+x]=toSRGB[data[a+x]];img.data[b+x+1]=toSRGB[data[a+x+1]];img.data[b+x+2]=toSRGB[data[a+x+2]];img.data[b+x+3]=data[a+x+3];}}
      g.putImageData(img,0,0);url=cv.toDataURL('image/png');
    }finally{renderer.setRenderTarget(prevTarget);renderer.setClearColor(hold,prevAlpha);rt.dispose();mat.dispose();}
    return url;
  }
  async function applyImage(file,hex,variable,targets){
    const geo=await geometryOf(file),url=snapshot(geo,hex);geo.dispose();
    if(!url)throw new Error('rendu impossible');
    root.style.setProperty(variable,'url('+url+')');targets.forEach(t=>t.classList.add('has-img'));
  }
  applyImage(BASE_PART,BASE_COLOR,'--base-img',[left.base,right.base])
    .catch(error=>console.warn('[Tactile] base du joystick ('+BASE_PART+') indisponible, dessin CSS utilisé :',error.message||error));
  applyImage(KNOB_PART,KNOB_COLOR,'--knob-img',[left.knob,right.knob])
    .catch(error=>console.warn('[Tactile] manette du joystick ('+KNOB_PART+') indisponible, dessin CSS utilisé :',error.message||error));
})();
