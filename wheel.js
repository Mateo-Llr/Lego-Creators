// ==========================================================================
// Roue de commandes (remplace la barre du bas), façon LEGO Worlds.
//   · Maintenir R : la roue apparaît TOUJOURS au centre de l'écran ; relâcher sur un disque (ou autour) choisit la
//     catégorie ; relâcher au centre, trop loin ou sur un emplacement vide referme sans rien faire.
//   · Appui bref sur R : inchangé, la pièce tourne de 90° (le geste est rejoué vers l'ancien gestionnaire).
//   · Téléphone (pas de touche R) : une pastille ronde en bas ouvre la roue ; on touche ensuite un disque.
// Chaque bouton affiche un modèle 3D réel (brique 3003 pour Construction, tête 3626 pour Personnage, petit coffre
// généré pour Inventaire, pièce 69778 pour Options). Les emplacements libres sont un disque retourné.
// Seul le nom du disque visé s'affiche, au-dessus de la roue.
//
// À charger APRÈS app.js, build-menu.js, customize.js, network.js et touch.js.
// Modèles utilisés : 3003.dat (brique), 3626bp01.dat (tête), 69778.dat (pièce technique)
// Si un fichier manque : disque généré de remplacement.
// API : window.CommandWheel = { open(), close(), refresh() }
// ==========================================================================
(()=>{
  'use strict';
  if(typeof THREE==='undefined'||typeof renderer==='undefined'||typeof scene==='undefined'){
    console.warn('[Roue] dépendances manquantes : charger wheel.js après app.js.');return;
  }
  const $=id=>document.getElementById(id);
  const HOLD_MS=200;
  const TAU=Math.PI*2;
  const isBuild=()=>typeof build!=='undefined'&&!!build;
  const click=id=>{const b=$(id);if(b)b.click();};
  const enterBuild=()=>{if(!isBuild()&&typeof setBuildMode==='function')setBuildMode(true);};

  // ---------- modèles 3D pour les icônes (chargés et rendus en textures) ----------
  const ICON_MODELS={
    // Couleurs volontairement adoucies : les icônes doivent rester discrètes sur le fond de la roue.
    build:{file:'3003.dat',dir:'assets/ldraw/official/parts/',color:0xb5473f},      // brique rouge brique
    character:{file:'3626bp01.dat',dir:'assets/heads/',color:0xdcbc5e},               // tête minifig, jaune doux
    inventory:{file:'2524.dat',dir:'assets/neck/',color:0x58AB41},                  // tuile 1×2 (2524) pour l'inventaire, vert Bright Green de la palette
    settings:{file:'69778.dat',dir:'assets/tiles/',color:0x7d8696}                    // pièce technique
  };
  const iconTextures={};

  // ---------- catégories (sens horaire, la première en haut ; null = emplacement libre, pièce retournée) ----------
  const panelOpen=id=>{const p=$(id);return !!p&&!p.hidden;};
  const SLOTS=[
    {id:'build',name:()=>isBuild()&&panelOpen('buildPanel')?'Quitter la construction':'Construction',iconModel:'build',on:isBuild,
      run:()=>{
        if(isBuild()&&panelOpen('buildPanel')){if(typeof setBuildMode==='function')setBuildMode(false);return;}
        enterBuild();if(window.BuildMenu)BuildMenu.open('parts');
      }},
    {id:'inventory',name:()=>'Inventaire',iconModel:'inventory',on:()=>!!window.Inventory&&Inventory.isOpen(),
      run:()=>{if(window.Inventory)Inventory.toggle();}},
    {id:'character',name:()=>'Personnage',iconModel:'character',on:()=>panelOpen('charPanel'),run:()=>click('charBtn')},
    {id:'settings',name:()=>'Options',iconModel:'settings',on:()=>panelOpen('settingsPanel'),run:()=>click('settingsBtn')},
    null,null,null,null
  ];
  const N=SLOTS.length;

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
    el('span','wheel-disc',badge);el('span','wheel-icon',badge);
  }

  // ---------- rendu 3D des icônes (modèles LDraw réels) ----------
  const PX=256,SS=2,toSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;toSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  // Centre le modèle et l'inscrit dans une sphère de rayon .5 : quel que soit l'angle de vue, il tient entièrement
  // dans le cadre (avant, seule la plus grande largeur comptait : les pièces hautes ou vues en diagonale étaient rognées).
  const normalize=g=>{
    g.computeBoundingBox();
    const c=g.boundingBox.getCenter(new THREE.Vector3());
    g.translate(-c.x,-c.y,-c.z);
    g.computeBoundingSphere();
    const k=.5/Math.max(g.boundingSphere.radius,1e-6);
    g.scale(k,k,k);return g;
  };
  function fallbackGeometry(){
    const base=new THREE.CylinderGeometry(.5,.5,.16,64).translate(0,.08,0);
    const ring=new THREE.TorusGeometry(.15,.045,10,32).rotateX(Math.PI/2).translate(0,.18,0);
    return mergeGeos([base,ring]);
  }
  function loadAndNormalizeModel(file,dir){
    return (async()=>{
      try{
        if(typeof loadDatModel!=='function'||typeof mergeGeos!=='function'||typeof LDRAW_SCALE==='undefined')throw new Error('chargeur LDraw indisponible');
        const model=await loadDatModel({url:dir+file,file,library:'official'});
        model.rotation.x=Math.PI;model.scale.setScalar(LDRAW_SCALE);model.updateMatrixWorld(true);
        const parts=[];
        model.traverse(n=>{if(!n.isMesh)return;const g=n.geometry.clone();g.applyMatrix4(n.matrixWorld);parts.push(g);});
        if(!parts.length)throw new Error('aucune surface');
        const g=mergeGeos(parts);parts.forEach(p=>p.dispose());return normalize(g);
      }catch(error){
        console.warn('[Roue] '+dir+file+' indisponible, géométrie de secours utilisée :',error&&error.message||error);
        return normalize(fallbackGeometry());
      }
    })();
  }
  const hold=new THREE.Color();
  function snapshot(geo,hex){
    const s=new THREE.Scene();s.environment=scene.environment;
    // Éclairage doux et mat (pas de vernis ni de forte réflexion) : des icônes sobres, sans reflets criards.
    s.add(new THREE.HemisphereLight(0xffffff,0x8a93a3,.7));
    const sun=new THREE.DirectionalLight(0xfff4e8,1.05);sun.position.set(-1.6,3,1.8);s.add(sun);
    const mat=new THREE.MeshStandardMaterial({color:hex==null?0xffffff:lin(hex),vertexColors:hex==null,roughness:.62,metalness:0,envMapIntensity:.35});
    s.add(new THREE.Mesh(geo,mat));
    const cam=new THREE.OrthographicCamera(-.6,.6,.6,-.6,.1,20);
    cam.position.set(2.2,1.6,2.2);cam.lookAt(0,0,0);
    const RS=PX*SS;                                   // rendu en double résolution, réduit ensuite : bords lissés
    const rt=new THREE.WebGLRenderTarget(RS,RS,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
    const prevTarget=renderer.getRenderTarget(),prevAlpha=renderer.getClearAlpha();renderer.getClearColor(hold);
    let url=null;
    try{
      renderer.setRenderTarget(rt);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(s,cam);
      const data=new Uint8Array(RS*RS*4);renderer.readRenderTargetPixels(rt,0,0,RS,RS,data);
      const big=document.createElement('canvas');big.width=big.height=RS;
      const bg=big.getContext('2d'),img=bg.createImageData(RS,RS);
      for(let y=0;y<RS;y++){const a=(RS-1-y)*RS*4,b=y*RS*4;
        for(let x=0;x<RS*4;x+=4){img.data[b+x]=toSRGB[data[a+x]];img.data[b+x+1]=toSRGB[data[a+x+1]];img.data[b+x+2]=toSRGB[data[a+x+2]];img.data[b+x+3]=data[a+x+3];}}
      bg.putImageData(img,0,0);
      const cv=document.createElement('canvas');cv.width=cv.height=PX;
      const g=cv.getContext('2d');g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';g.drawImage(big,0,0,PX,PX);
      url=cv.toDataURL('image/png');
    }finally{renderer.setRenderTarget(prevTarget);renderer.setClearColor(hold,prevAlpha);rt.dispose();mat.dispose();}
    return url;
  }
  // Charger et rendre chaque modèle d'icône
  Promise.all(Object.entries(ICON_MODELS).map(async([key,{file,dir,color,make}])=>{
    const geo=make?normalize(make()):await loadAndNormalizeModel(file,dir);
    try{iconTextures[key]=snapshot(geo,make?null:color);}catch(error){console.warn('[Roue] rendu icône '+key+' impossible :',error);}
    finally{geo.dispose();}
  })).then(()=>{
    // Appliquer les textures aux boutons une fois prêtes
    plates.forEach((p,i)=>{
      const entry=SLOTS[i];
      if(entry&&entry.iconModel&&iconTextures[entry.iconModel]){
        p.icon.style.backgroundImage='url('+iconTextures[entry.iconModel]+')';
        p.icon.style.backgroundSize='contain';
        p.icon.style.backgroundRepeat='no-repeat';
        p.icon.style.backgroundPosition='center';
      }
    });
    if(badge&&iconTextures.build){const bi=badge.querySelector('.wheel-icon');if(bi)bi.style.backgroundImage='url('+iconTextures.build+')',bi.style.backgroundSize='contain',bi.style.backgroundRepeat='no-repeat',bi.style.backgroundPosition='center';}
  });

  // Rendu des icônes plus sobre (le style de la roue lui-même est dans styles.css).
  const tone=document.createElement('style');
  tone.textContent='#wheel .wheel-icon,#wheelBadge .wheel-icon{filter:saturate(.8) brightness(.96) drop-shadow(0 2px 3px rgba(0,0,0,.28));}';
  document.head.appendChild(tone);

  // Disque pour emplacements vides (généré)
  (async()=>{
    const geo=normalize(fallbackGeometry());
    try{
      const url=snapshot(geo,0xF4F5F7),flip=snapshot(geo.rotateX(Math.PI),0xF4F5F7),root=document.documentElement.style;
      if(url)root.setProperty('--empty-img','url('+url+')');
      if(flip)root.setProperty('--empty-flip-img','url('+flip+')');
      document.body.classList.add('wheel-ready');
    }catch(error){console.warn('[Roue] rendu disque vide impossible :',error);}
    finally{geo.dispose();}
  })();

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

  ['inventory:open','inventory:close'].forEach(n=>addEventListener(n,()=>{try{refresh();}catch(_){}}));

  window.CommandWheel=Object.freeze({open:(stickyMode=true)=>openWheel(stickyMode),close:closeWheel,refresh,
    controllerAim:(x,y)=>{if(!isOpen)return;layout();if(Math.hypot(x,y)<.22){setHover(-1);wheel.classList.remove('cancel');return;}const r=M.R*.72;updateHover(cx+x*r,cy+y*r);},
    controllerChoose:()=>{if(!isOpen)return;choose(hover);}});
})();