// ==========================================================================
// Roue de commandes (remplace la barre du bas), façon LEGO Worlds.
//   · Maintenir R : la roue apparaît TOUJOURS au centre de l'écran ; relâcher sur un disque (ou autour) choisit la
//     catégorie ; relâcher au centre, trop loin ou sur un emplacement vide referme sans rien faire.
//   · Appui bref sur R : inchangé, la pièce tourne de 90° (le geste est rejoué vers l'ancien gestionnaire).
//   · Téléphone (pas de touche R) : une pastille ronde en bas ouvre la roue ; on touche ensuite un disque.
// Chaque bouton est une vraie pièce 3D rendue hors écran (tuile ronde 2×2, comme les joysticks de touch.js) ;
// le dessin de la catégorie est imprimé dessus. Les emplacements libres sont la même pièce retournée (dessous
// visible) : rien à choisir pour l'instant. Seul le nom du disque visé s'affiche, au-dessus de la roue.
//
// À charger APRÈS app.js, build-menu.js, customize.js, network.js et touch.js.
// Pièce utilisée : PLATE_FILE dans assets/tiles/ (14769.dat est déjà fourni pour touch.js ; pour une « Plate 2 x 2
// Round » ou une tuile à tenon ouvert, déposer 4032.dat / 4150.dat dans assets/tiles/ et changer la constante).
// Si le fichier manque : disque généré de remplacement.
// API : window.CommandWheel = { open(), close(), refresh() }
// ==========================================================================
(()=>{
  'use strict';
  if(typeof THREE==='undefined'||typeof renderer==='undefined'||typeof scene==='undefined'){
    console.warn('[Roue] dépendances manquantes : charger wheel.js après app.js.');return;
  }
  const $=id=>document.getElementById(id);
  const PLATE_FILE='14769.dat',PLATE_DIR='assets/tiles/';
  const HOLD_MS=200;                                   // appui plus court = rotation de la pièce
  const TAU=Math.PI*2,INK='#1b2030',GOLD='#f5c928',RED='#d3181e',BLUE='#1e5aa8',YELLOW='#ffd500';
  const isBuild=()=>typeof build!=='undefined'&&!!build;
  const click=id=>{const b=$(id);if(b)b.click();};
  const enterBuild=()=>{if(!isBuild()&&typeof setBuildMode==='function')setBuildMode(true);};

  // ---------- dessins imprimés sur les disques (SVG plats, trois couleurs au plus, contour encre) ----------
  const S=(inner)=>'<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">'+inner+'</svg>';
  const st=`stroke="${INK}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"`;
  function gearPath(){
    const pts=[];
    for(let k=0;k<8;k++){
      const a=k*Math.PI/4,at=(d,r)=>{const t=a+d*Math.PI/180;return(16+r*Math.cos(t)).toFixed(2)+' '+(16+r*Math.sin(t)).toFixed(2);};
      pts.push(at(-17,9.2),at(-9,12.6),at(9,12.6),at(17,9.2));
    }
    return 'M'+pts.join('L')+'Z';
  }
  const ICONS={
    head:()=>S(`<rect x="12" y="3.6" width="8" height="5.4" rx="1.4" fill="${YELLOW}" ${st}/><rect x="7.5" y="7.5" width="17" height="20" rx="5.5" fill="${YELLOW}" ${st}/><circle cx="12.6" cy="16" r="1.5" fill="${INK}"/><circle cx="19.4" cy="16" r="1.5" fill="${INK}"/><path d="M11.4 21.2Q16 25.6 20.6 21.2" fill="none" ${st}/>`),
    brick:()=>S(`<rect x="8" y="8.4" width="6.4" height="4.4" rx="1.1" fill="${RED}" ${st}/><rect x="17.6" y="8.4" width="6.4" height="4.4" rx="1.1" fill="${RED}" ${st}/><rect x="4" y="12.4" width="24" height="14" rx="1.8" fill="${RED}" ${st}/><path d="M7 16H25" stroke="#fff" stroke-opacity=".38" stroke-width="1.8" stroke-linecap="round"/>`),
    parts:()=>S(`<rect x="3.4" y="17.4" width="12.2" height="8.6" rx="1.2" fill="${BLUE}" ${st}/><rect x="16.4" y="17.4" width="12.2" height="8.6" rx="1.2" fill="${GOLD}" ${st}/><rect x="9.8" y="8.6" width="12.4" height="8.6" rx="1.2" fill="${RED}" ${st}/><rect x="12" y="5.8" width="3.2" height="2.8" rx=".8" fill="${RED}" ${st}/><rect x="16.8" y="5.8" width="3.2" height="2.8" rx=".8" fill="${RED}" ${st}/>`),
    invite:()=>S(`<path d="M14.4 27v-2.6a7.2 7.2 0 0 1 14.4 0V27Z" fill="${RED}" ${st}/><circle cx="21.6" cy="13" r="4" fill="${YELLOW}" ${st}/><path d="M3.2 27v-3a7.6 7.6 0 0 1 15.2 0v3Z" fill="${BLUE}" ${st}/><circle cx="10.8" cy="11.4" r="4.4" fill="${YELLOW}" ${st}/>`),
    join:()=>S(`<rect x="16.4" y="4.6" width="11.4" height="22.8" rx="1.6" fill="${GOLD}" ${st}/><circle cx="23.6" cy="16.2" r="1.4" fill="${INK}"/><path d="M3.6 16H13.4M9.6 11.8L13.8 16L9.6 20.2" fill="none" stroke="${RED}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>`),
    gear:()=>S(`<path fill-rule="evenodd" d="${gearPath()} M16 12.2a3.8 3.8 0 1 0 .01 0Z" fill="#8a93a3" ${st}/>`),
    dots:()=>S(Array.from({length:8},(_,i)=>`<circle cx="${(16+10.4*Math.cos(i*Math.PI/4-Math.PI/2)).toFixed(2)}" cy="${(16+10.4*Math.sin(i*Math.PI/4-Math.PI/2)).toFixed(2)}" r="2.4" fill="${INK}"/>`).join(''))
  };

  // ---------- catégories (sens horaire, la première en haut ; null = emplacement libre, pièce retournée) ----------
  const panelOpen=id=>{const p=$(id);return !!p&&!p.hidden;};
  const SLOTS=[
    {id:'build',name:()=>isBuild()&&panelOpen('buildPanel')?'Quitter la construction':'Construction',icon:'brick',on:isBuild,
      run:()=>{
        if(isBuild()&&panelOpen('buildPanel')){if(typeof setBuildMode==='function')setBuildMode(false);return;}   // menu déjà ouvert : on sort du mode
        enterBuild();if(window.BuildMenu)BuildMenu.open('parts');
      }},
    {id:'character',name:()=>'Personnage',icon:'head',on:()=>panelOpen('charPanel'),run:()=>click('charBtn')},
    {id:'invite',name:()=>'Inviter',icon:'invite',run:()=>click('inviteBtn')},
    {id:'join',name:()=>'Rejoindre',icon:'join',on:()=>panelOpen('netPanel'),run:()=>click('joinBtn')},
    {id:'settings',name:()=>'Options',icon:'gear',on:()=>panelOpen('settingsPanel'),run:()=>click('settingsBtn')},
    null,null,null
  ];
  const N=SLOTS.length;
  const iconOf=e=>ICONS[typeof e.icon==='function'?e.icon():e.icon]();

  // ---------- DOM ----------
  const el=(tag,cls,parent)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(parent)parent.appendChild(n);return n;};
  const wheel=el('div','',document.body);wheel.id='wheel';wheel.setAttribute('role','menu');wheel.setAttribute('aria-label','Commandes');
  const core=el('div','',wheel);core.id='wheelCore';
  const title=el('div','',wheel);title.id='wheelTitle';title.setAttribute('aria-live','polite');
  const plates=SLOTS.map((entry,i)=>{
    const b=el('button','wheel-plate'+(entry?'':' empty'),wheel);b.type='button';b.setAttribute('role','menuitem');b.tabIndex=-1;
    el('span','wheel-disc',b);const icon=el('span','wheel-icon',b);
    if(!entry){b.disabled=true;b.setAttribute('aria-hidden','true');}
    b.style.setProperty('--delay',(i*22)+'ms');
    b.addEventListener('contextmenu',e=>e.preventDefault());
    b.addEventListener('click',e=>{if(e.detail===0){e.preventDefault();choose(i);}});   // clavier (Entrée / Espace) ; la souris et le doigt passent par pointerup
    return {button:b,icon};
  });

  // Pas de touche R sur téléphone : une pastille ronde ouvre la roue (inutile, donc absente, sur ordinateur).
  let badge=null;
  if(document.body.classList.contains('touch')){
    badge=el('button','',document.body);badge.id='wheelBadge';badge.type='button';
    badge.setAttribute('aria-label','Roue des commandes');badge.setAttribute('aria-haspopup','menu');badge.setAttribute('aria-expanded','false');
    el('span','wheel-disc',badge);el('span','wheel-icon',badge).innerHTML=ICONS.dots();
  }

  // ---------- rendu 3D des disques ----------
  const PX=256,toSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;toSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  const normalize=g=>{
    g.computeBoundingBox();
    const s=g.boundingBox.getSize(new THREE.Vector3()),c=g.boundingBox.getCenter(new THREE.Vector3()),k1=1/Math.max(s.x,s.z,1e-6);
    g.translate(-c.x,-c.y,-c.z);g.scale(k1,k1,k1);return g;
  };
  function fallbackGeometry(){                           // disque lisse + anneau (tenon ouvert) si le .dat est absent
    const base=new THREE.CylinderGeometry(.5,.5,.16,64).translate(0,.08,0);
    const ring=new THREE.TorusGeometry(.15,.045,10,32).rotateX(Math.PI/2).translate(0,.18,0);
    return mergeGeos([base,ring]);
  }
  let geometryPromise=null;
  function plateGeometry(){
    if(geometryPromise)return geometryPromise;
    geometryPromise=(async()=>{
      try{
        if(typeof loadDatModel!=='function'||typeof mergeGeos!=='function'||typeof LDRAW_SCALE==='undefined')throw new Error('chargeur LDraw indisponible');
        const model=await loadDatModel({url:PLATE_DIR+PLATE_FILE,file:PLATE_FILE,library:'official'});
        model.rotation.x=Math.PI;model.scale.setScalar(LDRAW_SCALE);model.updateMatrixWorld(true);
        const parts=[];
        model.traverse(n=>{if(!n.isMesh)return;const g=n.geometry.clone();g.applyMatrix4(n.matrixWorld);parts.push(g);});
        if(!parts.length)throw new Error('aucune surface');
        const g=mergeGeos(parts);parts.forEach(p=>p.dispose());return normalize(g);
      }catch(error){
        console.warn('[Roue] '+PLATE_DIR+PLATE_FILE+' indisponible, disque généré utilisé :',error&&error.message||error);
        return normalize(fallbackGeometry());
      }
    })();
    return geometryPromise;
  }
  const hold=new THREE.Color();
  function snapshot(geo,hex){
    const s=new THREE.Scene();s.environment=scene.environment;
    s.add(new THREE.HemisphereLight(0xffffff,0x8899aa,.85));
    const sun=new THREE.DirectionalLight(0xfff4e0,1.7);sun.position.set(-1.6,3,1.8);s.add(sun);
    const mat=new THREE.MeshPhysicalMaterial({color:lin(hex),roughness:.36,clearcoat:.3,clearcoatRoughness:.28,envMapIntensity:.95});
    s.add(new THREE.Mesh(geo,mat));
    const cam=new THREE.OrthographicCamera(-.58,.58,.58,-.58,.1,20);cam.position.set(0,4,.95);cam.lookAt(0,0,0);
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
  plateGeometry().then(geo=>{
    const flipped=geo.clone().rotateX(Math.PI);          // même pièce retournée : emplacements libres
    try{
      const url=snapshot(geo,0xF4F5F7),flip=snapshot(flipped,0xF4F5F7),root=document.documentElement.style;
      if(url){root.setProperty('--plate-img','url('+url+')');document.body.classList.add('plate-ready');}
      if(flip)root.setProperty('--plate-flip-img','url('+flip+')');
    }catch(error){console.warn('[Roue] rendu des disques impossible, dessin CSS conservé :',error);}
    finally{geo.dispose();flipped.dispose();}
  });

  // ---------- géométrie de la roue : toujours centrée à l'écran, quel que soit le curseur ----------
  let isOpen=false,sticky=false,hover=-1,cx=0,cy=0,M={size:92,R:160},lastX=innerWidth/2,lastY=innerHeight/2,closeTimer=0;
  function metrics(){const m=Math.min(innerWidth,innerHeight),size=Math.max(66,Math.min(104,m*.13));return{size,R:size*1.78};}
  function layout(){
    M=metrics();
    cx=innerWidth/2;cy=innerHeight/2+Math.min(18,innerHeight*.03);   // léger décalage vers le bas : la place du nom, au-dessus
    wheel.style.setProperty('--cx',cx+'px');wheel.style.setProperty('--cy',cy+'px');
    wheel.style.setProperty('--size',M.size+'px');wheel.style.setProperty('--R',M.R+'px');
    plates.forEach((p,i)=>{
      const a=-Math.PI/2+i*TAU/N;
      p.button.style.setProperty('--tx',(Math.cos(a)*M.R).toFixed(1)+'px');
      p.button.style.setProperty('--ty',(Math.sin(a)*M.R).toFixed(1)+'px');
    });
  }
  function slotAt(x,y){
    const dx=x-cx,dy=y-cy,r=Math.hypot(dx,dy);
    if(r<M.R*.46||r>M.R+M.size*1.05)return -1;           // centre ou trop loin : aucun choix
    const a=((Math.atan2(dy,dx)+Math.PI/2)%TAU+TAU)%TAU;  // 0 = haut, sens horaire
    const i=Math.round(a/(TAU/N))%N;
    return SLOTS[i]?i:-1;                                  // emplacement libre : rien à choisir
  }
  function setHover(i){
    if(i===hover)return;
    hover=i;
    plates.forEach((p,k)=>p.button.classList.toggle('hover',k===i));
    wheel.classList.toggle('has-hover',i>=0);
    if(i>=0){title.textContent=SLOTS[i].name();title.classList.remove('pop');void title.offsetWidth;title.classList.add('pop');if(navigator.vibrate&&sticky)navigator.vibrate(6);}
    else title.textContent='';
  }
  function updateHover(x,y){
    if(!isOpen)return;
    const i=slotAt(x,y);setHover(i);
    wheel.classList.toggle('cancel',i<0&&Math.hypot(x-cx,y-cy)<M.R*.46);
  }
  function refresh(){
    SLOTS.forEach((e,i)=>{
      if(!e)return;
      const p=plates[i];
      p.icon.innerHTML=iconOf(e);
      const name=e.name();p.button.setAttribute('aria-label',name);
      p.button.classList.toggle('active',!!(e.on&&e.on()));
    });
    if(badge)badge.classList.toggle('is-build',isBuild());
  }
  function openWheel(stickyMode){
    if(isOpen)return;
    clearTimeout(closeTimer);
    refresh();layout();
    isOpen=true;sticky=!!stickyMode;hover=-1;title.textContent='';
    plates.forEach(p=>p.button.classList.remove('hover'));wheel.classList.remove('has-hover','cancel');
    plates.forEach(p=>{p.button.tabIndex=sticky?0:-1;});
    wheel.classList.add('open','opening');if(badge)badge.setAttribute('aria-expanded','true');
    closeTimer=setTimeout(()=>wheel.classList.remove('opening'),420);
    updateHover(lastX,lastY);
    if(sticky)plates[0].button.focus({preventScroll:true});
  }
  function closeWheel(){
    if(!isOpen)return;
    isOpen=false;sticky=false;hover=-1;
    wheel.classList.remove('open','opening','has-hover','cancel');
    plates.forEach(p=>{p.button.classList.remove('hover');p.button.tabIndex=-1;});
    if(badge)badge.setAttribute('aria-expanded','false');
    if(document.activeElement&&wheel.contains(document.activeElement))document.activeElement.blur();
  }
  function choose(i){
    closeWheel();
    if(i<0||i>=N)return;
    try{SLOTS[i].run();}catch(error){console.warn('[Roue] action impossible :',SLOTS[i].id,error);}
    refresh();
  }

  // ---------- souris / doigt ----------
  addEventListener('pointermove',e=>{lastX=e.clientX;lastY=e.clientY;if(isOpen)updateHover(lastX,lastY);},{capture:true,passive:true});
  wheel.addEventListener('pointerdown',e=>{lastX=e.clientX;lastY=e.clientY;updateHover(lastX,lastY);e.preventDefault();});
  wheel.addEventListener('pointerup',e=>{
    if(!isOpen)return;
    e.preventDefault();e.stopPropagation();
    choose(slotAt(e.clientX,e.clientY));                  // hors des disques : referme simplement
  });
  wheel.addEventListener('contextmenu',e=>e.preventDefault());
  if(badge){
    badge.addEventListener('click',()=>{if(isOpen)closeWheel();else openWheel(true);});
    badge.addEventListener('contextmenu',e=>e.preventDefault());
  }
  addEventListener('resize',()=>{if(isOpen){layout();updateHover(lastX,lastY);}});
  addEventListener('blur',()=>{cancelHold();closeWheel();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelHold();closeWheel();}});

  // ---------- touche R : maintenir = roue, appui bref = rotation (rejouée vers l'ancien gestionnaire) ----------
  let rDown=false,rTimer=0,rOpened=false,replaying=false;
  const isR=e=>e.code==='KeyR'||e.key==='r'||e.key==='R';
  const typing=t=>t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.tagName==='SELECT'||t.isContentEditable);
  function cancelHold(){clearTimeout(rTimer);rDown=false;rOpened=false;}
  function replayTap(){
    replaying=true;
    try{
      const target=document.activeElement&&document.activeElement!==document.body?document.activeElement:document;
      ['keydown','keyup'].forEach(type=>target.dispatchEvent(new KeyboardEvent(type,{key:'r',code:'KeyR',keyCode:82,which:82,bubbles:true,cancelable:true})));
    }finally{replaying=false;}
  }
  addEventListener('keydown',e=>{
    if(replaying)return;
    if(e.key==='Escape'&&isOpen){closeWheel();e.stopImmediatePropagation();return;}
    if(!isR(e)||e.ctrlKey||e.metaKey||e.altKey||typing(e.target))return;
    if(document.body.classList.contains('touch')&&!document.body.classList.contains('touch-playing'))return;
    e.stopImmediatePropagation();e.preventDefault();
    if(e.repeat||rDown)return;
    rDown=true;rOpened=false;
    rTimer=setTimeout(()=>{rOpened=true;openWheel(false);},HOLD_MS);
  },true);
  addEventListener('keyup',e=>{
    if(replaying||!isR(e)||!rDown)return;
    e.stopImmediatePropagation();
    const opened=rOpened,i=hover;
    cancelHold();
    if(opened){if(isOpen&&!sticky)choose(i);}             // relâcher : choix du disque visé, ou fermeture
    else replayTap();                                      // appui bref : tourner la pièce
  },true);

  // ---------- état : suit ui() (changement de mode, de couleur…) ----------
  try{
    const original=window.ui;
    if(typeof original==='function')window.ui=function(){const r=original.apply(this,arguments);try{refresh();}catch(_){}return r;};
  }catch(_){}
  refresh();

  window.CommandWheel=Object.freeze({open:()=>openWheel(true),close:closeWheel,refresh});
})();
