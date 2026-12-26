// ==========================================================================
// HUD à la LEGO (Traveller's Tales) : médaillon rond avec la vraie tête du
// personnage rendue en direct, et cœurs de vie (assets/heart_full / heart_empty).
//
// Principe : le personnage `fig` est aussi placé sur le calque 1. Une seconde
// caméra (calque 1 uniquement) le filme de près dans une texture, affichée dans
// un disque par-dessus le jeu. Le monde, le ciel et le soleil (calque 0) n'y
// apparaissent donc jamais, et le visage importé / changé avec F s'y voit tout seul.
// ==========================================================================
(()=>{
  // ---- Réglages de cadrage (à ajuster à l'œil) ----
  const TUNE={
    view:2.35,      // hauteur visible dans le rond, en tenons (plus petit = zoom)
    lift:.62,        // centre du rond au-dessus du cou, en tenons
    fov:26,         // champ de la caméra du médaillon
    yaw:0,          // 0 = visage pile de face ; Math.PI si on voyait le dos
    ring:13,         // épaisseur de l'anneau bleu en px (doit suivre le CSS)
    ss:1.6          // sur-échantillonnage de la texture (anti-crénelage)
  };


  const portrait=document.getElementById('portrait'),heartsEl=document.getElementById('hearts');
  if(!portrait||!heartsEl)return;

  // ================= HUD en miroir (en haut à gauche) =================
  // Le HUD garde exactement sa mise en page actuelle, symétrisée gauche <-> droite. La symétrie est calculée à partir du style réel
  // des éléments (position, flex, marges, paddings, arrondis, alignement du texte) : rien à recopier dans styles.css.
  // Pour revenir au côté d'origine : MIRROR=false.
  const MIRROR=true;
  let mirrorDone=false;const mirrorSaved=new Map();
  function hudRoot(){
    const r=document.getElementById('hud');if(r&&r.contains(portrait))return r;
    let a=portrait;while(a&&!a.contains(heartsEl))a=a.parentElement;
    return a&&a!==document.body&&a!==document.documentElement?a:portrait;
  }
  function mirrorHud(){
    const root=hudRoot();
    mirrorSaved.forEach((props,el)=>props.forEach((v,p)=>{if(v)el.style.setProperty(p,v);else el.style.removeProperty(p);}));
    mirrorSaved.clear();
    if(!root.getClientRects().length)return;                 // HUD masqué : on réessaiera à l'affichage
    const ops=[],W=document.documentElement.clientWidth;
    const set=(el,p,v)=>ops.push([el,p,v]);
    const swap=(el,cs,a,b)=>{if(cs[a]!==cs[b]){set(el,a.replace(/[A-Z]/g,m=>'-'+m.toLowerCase()),cs[b]);set(el,b.replace(/[A-Z]/g,m=>'-'+m.toLowerCase()),cs[a]);}};
    const FLIP={'flex-start':'flex-end','flex-end':'flex-start','left':'right','right':'left','start':'end','end':'start'};
    [root,...root.querySelectorAll('*')].forEach(el=>{
      if(!(el instanceof HTMLElement))return;
      const cs=getComputedStyle(el),parent=el.parentElement,pcs=parent&&el!==root?getComputedStyle(parent):null;
      // position : on réaccroche l'élément du côté opposé
      if(cs.position==='fixed'||cs.position==='absolute'){
        const right=parseFloat(cs.right);
        if(Number.isFinite(right)){set(el,'left',right+'px');set(el,'right','auto');}
      }else if(cs.position==='relative'){
        const l=parseFloat(cs.left),r=parseFloat(cs.right);
        if(l||r){set(el,'left',(-(l||-r))+'px');set(el,'right','auto');}
      }
      swap(el,cs,'marginLeft','marginRight');swap(el,cs,'paddingLeft','paddingRight');
      swap(el,cs,'borderTopLeftRadius','borderTopRightRadius');swap(el,cs,'borderBottomLeftRadius','borderBottomRightRadius');
      swap(el,cs,'borderLeftWidth','borderRightWidth');swap(el,cs,'borderLeftColor','borderRightColor');swap(el,cs,'borderLeftStyle','borderRightStyle');
      if(FLIP[cs.textAlign])set(el,'text-align',FLIP[cs.textAlign]);
      if(cs.display.includes('flex')){
        if(cs.flexDirection==='row')set(el,'flex-direction','row-reverse');
        else if(cs.flexDirection==='row-reverse')set(el,'flex-direction','row');
        else if(FLIP[cs.alignItems]&&cs.alignItems!=='start'&&cs.alignItems!=='end')set(el,'align-items',FLIP[cs.alignItems]);
        if(cs.justifyContent==='left'||cs.justifyContent==='right')set(el,'justify-content',FLIP[cs.justifyContent]);
      }
      if(pcs&&pcs.display.includes('flex')&&pcs.flexDirection.startsWith('column')&&(cs.alignSelf==='flex-start'||cs.alignSelf==='flex-end'))set(el,'align-self',FLIP[cs.alignSelf]);
      if(cs.float==='left'||cs.float==='right')set(el,'float',FLIP[cs.float]);
    });
    ops.forEach(([el,p,v])=>{
      let m=mirrorSaved.get(el);if(!m){m=new Map();mirrorSaved.set(el,m);}
      if(!m.has(p))m.set(p,el.style.getPropertyValue(p));
      el.style.setProperty(p,v);
    });
    mirrorDone=true;
  }
  let mirrorRaf=0;
  addEventListener('resize',()=>{
    if(!MIRROR||!mirrorDone||mirrorRaf)return;
    mirrorRaf=requestAnimationFrame(()=>{mirrorRaf=0;mirrorHud();layout();});
  });

  // ================= Cœurs =================
  const heartSVG=c=>'data:image/svg+xml,'+encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M16 29C5 21 2 15 2 10a7 7 0 0 1 14-3 7 7 0 0 1 14 3c0 5-3 11-14 19z" fill="'+c+'" stroke="#000" stroke-width="2.4" stroke-linejoin="round"/></svg>');
  let srcFull=heartSVG('#e3242b'),srcEmpty=heartSVG('#4d525a'),cur=4,max=4;window.__localHearts=cur;

  // cherche assets/<nom>.(png|webp|jpg|…) : on ne connaît pas l'extension exacte
  function probe(name){
    const ex=['png','webp','jpg','jpeg','svg','gif'];
    return new Promise(res=>{let i=0;(function next(){
      if(i>=ex.length)return res(null);
      const url='assets/'+name+'.'+ex[i++],im=new Image();im.onload=()=>res(url);im.onerror=next;im.src=url;
    })();});
  }
  function drawHearts(popFrom){
    while(heartsEl.children.length<max){const im=document.createElement('img');im.className='heart';im.alt='';im.draggable=false;heartsEl.appendChild(im);}
    while(heartsEl.children.length>max)heartsEl.lastChild.remove();
    [...heartsEl.children].forEach((im,i)=>{
      im.src=i<cur?srcFull:srcEmpty;im.classList.toggle('beat',i===cur-1);
      if(popFrom!==undefined&&i>=Math.min(cur,popFrom)&&i<Math.max(cur,popFrom)){im.classList.remove('pop');void im.offsetWidth;im.classList.add('pop');}
    });
    heartsEl.setAttribute('aria-label','Points de vie : '+cur+' sur '+max);
  }
  // API : setHearts(pleins, total?)  — ex. setHearts(3) quand le joueur perd un cœur
  window.setHearts=(n,m)=>{const old=cur;if(m)max=m;cur=Math.max(0,Math.min(max,n|0));window.__localHearts=cur;drawHearts(old);if(old>0&&cur===0&&typeof window.die==='function')window.die();};
  drawHearts();
  Promise.all([probe('heart_full'),probe('heart_empty')]).then(([f,e])=>{
    if(f)srcFull=f;if(e)srcEmpty=e;drawHearts();
  });

  // ================= Médaillon =================
  const hudScene=new THREE.Scene(),hudCam=new THREE.OrthographicCamera(0,1,1,0,-10,10);
  // fond : dégradé bleu nuit + étoiles, comme derrière les portraits des jeux
  const bgCanvas=document.createElement('canvas');bgCanvas.width=bgCanvas.height=256;
  (()=>{const g=bgCanvas.getContext('2d'),gr=g.createRadialGradient(140,148,20,128,128,128);
    gr.addColorStop(0,'#d6d6ff');gr.addColorStop(.62,'#cfcffc');gr.addColorStop(1,'#9c9cc9');g.fillStyle=gr;g.fillRect(0,0,256,256);})();
  const bgTex=new THREE.CanvasTexture(bgCanvas);bgTex.encoding=THREE.sRGBEncoding;
  const circ=new THREE.CircleGeometry(1,72);
  const bg=new THREE.Mesh(circ,new THREE.MeshBasicMaterial({map:bgTex,depthTest:false,depthWrite:false,toneMapped:false}));
  let rt=null,hudFace=null;
  hudScene.add(bg);

  // lumières propres au médaillon (calque 1 : n'éclairent pas le monde)
  const pcam=new THREE.PerspectiveCamera(TUNE.fov,1,.05,60);pcam.layers.set(1);
  const pHemi=new THREE.HemisphereLight(0xffffff,0x8a9ad0,.85),pKey=new THREE.DirectionalLight(0xfff4e0,1.5);
  pHemi.layers.set(1);pKey.layers.set(1);scene.add(pHemi,pKey,pKey.target);

  let cx=0,cy=0,R=0,frame=0,cal=null;
  function layout(){
    if(MIRROR&&!mirrorDone&&portrait.getClientRects().length)mirrorHud();
    const r=portrait.getBoundingClientRect();if(!r.width)return;
    cx=r.left+r.width/2;cy=innerHeight-(r.top+r.height/2);R=r.width/2-1;
    hudCam.right=innerWidth;hudCam.top=innerHeight;hudCam.updateProjectionMatrix();
    bg.position.set(cx,cy,0);bg.scale.set(R,R,1);
    const s=Math.max(64,Math.round(r.width*Math.min(devicePixelRatio||1,2)*TUNE.ss));
    if(!rt||rt.width!==s){
      if(rt)rt.dispose();
      rt=new THREE.WebGLRenderTarget(s,s,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
      if(!hudFace){hudFace=new THREE.Mesh(circ,new THREE.MeshBasicMaterial({transparent:true,depthTest:false,depthWrite:false,toneMapped:false}));hudScene.add(hudFace);}
      hudFace.material.map=rt.texture;hudFace.material.needsUpdate=true;
    }
    hudFace.position.set(cx,cy,1);hudFace.scale.set(R,R,1);
  }
  addEventListener('resize',layout);
  window.hudTune=TUNE;   // réglage en direct depuis la console : hudTune.view=2.6
  const hold=new THREE.Color();

  // ---- Pose figée : pendant le rendu du médaillon, le personnage est remis à l'origine,
  //      de face, droit, bras et jambes au repos. Rien de ce que fait le joueur n'y bouge. ----
  const limbs=()=>[].concat(typeof legs!=='undefined'?legs:[],typeof arms!=='undefined'?arms:[]);
  let snap=null,errLogged=false,errCount=0;
  // une erreur est signalée UNE fois dans la console (F12) ; le médaillon ne disparaît jamais à cause d'elle
  const fail=(where,e)=>{if(!errLogged){errLogged=true;console.error('[Médaillon] '+where+' :',e);}portrait.title='Médaillon : erreur ('+where+'), voir la console';};
  function pushPose(){
    snap={p:fig.position.clone(),r:fig.rotation.clone(),s:fig.scale.clone(),l:[]};
    try{snap.l=limbs().filter(o=>o&&o.rotation&&typeof o.rotation.clone==='function').map(o=>[o,o.rotation.clone()]);}catch(e){fail('membres',e);}
    fig.position.set(0,0,0);fig.rotation.set(0,TUNE.yaw,0);fig.scale.set(1,1,1);
    snap.l.forEach(([o])=>o.rotation.set(0,0,0));
    fig.updateMatrixWorld(true);
  }
  function popPose(){
    if(!snap)return;
    try{fig.position.copy(snap.p);fig.rotation.copy(snap.r);fig.scale.copy(snap.s);snap.l.forEach(([o,r])=>o.rotation.copy(r));}
    finally{snap=null;}
  }

  // ---- Calibrage : on mesure sur une image de profil le vrai sommet et le vrai bas du personnage ----
  const crt=new THREE.WebGLRenderTarget(256,256,{minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,format:THREE.RGBAFormat});
  const ocam=new THREE.OrthographicCamera(-1,1,1,-1,.1,100);ocam.layers.set(1);
  const buf=new Uint8Array(256*256*4);
  function scan(yc,ext){
    const D=ext*4;
    ocam.left=-ext;ocam.right=ext;ocam.top=ext;ocam.bottom=-ext;ocam.near=.1;ocam.far=D*2;ocam.updateProjectionMatrix();
    ocam.position.set(0,yc,D);ocam.lookAt(0,yc,0);
    renderer.getClearColor(hold);const ca=renderer.getClearAlpha();
    renderer.setRenderTarget(crt);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(scene,ocam);
    renderer.readRenderTargetPixels(crt,0,0,256,256,buf);
    renderer.setRenderTarget(null);renderer.setClearColor(hold,ca);
    let lo=-1,hi=-1;
    for(let r=0;r<256;r++){
      let any=false;for(let c=0;c<256;c++)if(buf[(r*256+c)*4+3]>24){any=true;break;}
      if(any){if(lo<0)lo=r;hi=r;}
    }
    if(lo<0)return null;
    const y=r=>yc-ext+r/256*2*ext;         // la rangée 0 est en bas
    return {bot:y(lo),top:y(hi+1)};
  }
  function calibrate(){
    let b=null;
    try{b=new THREE.Box3().setFromObject(fig);}catch(e){fail('boîte englobante',e);}
    const box=b&&isFinite(b.min.y)&&isFinite(b.max.y)&&b.max.y>b.min.y?b:null;
    let m=null;
    try{
      let yc=box?(box.min.y+box.max.y)/2:2,ext=box?Math.max(box.max.y-box.min.y,box.max.x-box.min.x,box.max.z-box.min.z)*.6:4;
      if(!(ext>.2&&ext<60)){yc=2;ext=4;}
      m=scan(yc,ext);
      if(m){yc=(m.top+m.bot)/2;ext=(m.top-m.bot)*.65;m=scan(yc,ext)||m;}   // 2e passe, plus précise
    }catch(e){fail('calibrage',e);m=null;renderer.setRenderTarget(null);}
    cal=(m&&m.top-m.bot>.3)?m:(box&&box.max.y-box.min.y>.3&&box.max.y-box.min.y<60?{bot:box.min.y,top:box.max.y}:{bot:0,top:5});
  }
  // ---- Première personne : figure.js masque la tête, la coiffure, le casque et le cou dans la vue principale. Le médaillon est une
  //      caméra indépendante : on dessine, à la matrice monde de chaque pièce, une COPIE de ce qui est porté. Ce qui est dessiné vient
  //      de l'état réel du personnage (tête, coiffure et casque choisis) et non de valeurs mémorisées à l'entrée en vue subjective,
  //      qui devenaient périmées (objet de tête qui « change », tête absente du médaillon). Les pièces déjà visibles ne sont pas copiées.
  //      explicit.{head,gear,neck} : la catégorie a déjà été réglée par l'appelant (aperçu d'une tête / coiffure / casque / cou précis).
  //      Renvoie une fonction de nettoyage, ou null si on n'est pas en première personne. ----
  const shownInScene=o=>{for(;o;o=o.parent)if(!o.visible)return false;return true;};
  function fpPortraitBegin(explicit){
    if(!document.body.classList.contains('first-person'))return null;
    explicit=explicit||{};
    const added=[],figWasVisible=fig.visible;
    const ghost=o=>{
      if(!o||shownInScene(o))return;
      o.updateWorldMatrix(true,false);
      const c=o.clone(true);
      c.matrixAutoUpdate=false;c.matrix.copy(o.matrixWorld);c.matrixWorld.copy(o.matrixWorld);c.visible=true;
      c.traverse(n=>n.layers.enable(1));
      scene.add(c);added.push(c);
    };
    fig.visible=true;
    const activeIndex=typeof faceI==='number'&&faceI<HEAD_MODELS.length?faceI:initialHeadIndex;
    const head=HEAD_MODELS[activeIndex],custom=!!(head&&head.customHead);
    const helmetOn=typeof selectedHelmetFile==='string'&&selectedHelmetFile!=='none';
    const hairOn=typeof selectedHairStyle==='string'&&selectedHairStyle!=='none'&&!helmetOn&&!custom;
    // tête
    if(explicit.head)headModels.forEach(m=>{if(m.visible)ghost(m);});
    else{
      ghost(headModels.get(activeIndex));
      [typeof face!=='undefined'?face:null,typeof backFace!=='undefined'?backFace:null].forEach(o=>{if(o&&o.userData&&o.userData.fpPreviousVisible===true)ghost(o);});
    }
    // coiffure et casque
    if(explicit.gear){
      hairGroups.forEach(g=>{if(g.visible&&g.userData.loaded)ghost(g);});
      helmetGroups.forEach(g=>{if(g.visible&&g.userData.loaded)ghost(g);});
    }else{
      if(hairOn){const g=hairGroups.get(selectedHairStyle);if(g&&g.userData.loaded)ghost(g);}
      if(helmetOn&&!custom){const g=helmetGroups.get(selectedHelmetFile);if(g&&g.userData.loaded)ghost(g);}
    }
    // cou
    if(typeof neckModels!=='undefined')neckModels.forEach(m=>{
      if(explicit.neck?m.visible:(m.userData&&m.userData.fpPreviousVisible===true))ghost(m);
    });
    return()=>{added.forEach(c=>scene.remove(c));added.length=0;fig.visible=figWasVisible;};
  }
  let drew=false,lastFace=null,nextShot=0;
  window.hudRender=function(dt){
    if(typeof fig==='undefined'||!fig)return;
    if(frame++%20===0){try{fig.traverse(o=>o.layers.enable(1));layout();}catch(e){fail('initialisation',e);}}   // le personnage apparaît sur le calque 1
    if(!rt||!R||frame<4)return;
    const ac=renderer.autoClear;renderer.getClearColor(hold);const ca=renderer.getClearAlpha();
    // Image figée : le médaillon n'est redessiné que si le personnage est à l'arrêt (donc jamais pendant la marche
    // ni le saut), au premier affichage, quand le visage change, et toutes les 1,5 s à l'arrêt (visage importé).
    const now=performance.now(),fi=(typeof faceI!=='undefined')?faceI:0;
    const still=(typeof vel==='undefined'||Math.hypot(vel.x,vel.z)<.3)&&(typeof pl==='undefined'||Math.abs(pl.vy)<.5);
    const due=!drew||(still&&(fi!==lastFace||now>=nextShot));
    if(errCount<60&&due){                             // après 60 échecs d'affilée, on cesse d'essayer
      let fpEnd=null;
      try{
        pushPose();
        fpEnd=fpPortraitBegin();   // première personne : tête et accessoires dessinés par copie (avant le calibrage, pour que le cadrage inclue la tête)
        if(!cal)calibrate();
        // Cadrage FIXE ancré sur le cou du minifig (hanches + 2,2 tenons) : cheveux, casques et grosses têtes
        // ne le déplacent jamais ; ce qui dépasse est simplement coupé, comme dans les jeux.
        const dim=window.getCharacterDimensions?window.getCharacterDimensions():null;
        const hy=((dim&&dim.hip)??1.45)+2.2+TUNE.lift;
        const vis=(R-TUNE.ring)/R,fh=TUNE.view/vis;
        const d=(fh/2)/Math.tan(THREE.MathUtils.degToRad(TUNE.fov/2));
        pcam.fov=TUNE.fov;pcam.updateProjectionMatrix();
        pcam.position.set(0,hy,d);pcam.lookAt(0,hy,0);          // caméra fixe, regard horizontal
        pKey.position.set(-d*.8,hy+d*.8,d*.6);pKey.target.position.set(0,hy,0);
        renderer.setRenderTarget(rt);renderer.setClearColor(0x000000,0);renderer.clear();
        renderer.render(scene,pcam);
        drew=true;errCount=0;lastFace=fi;nextShot=now+1500;
      }catch(e){errCount++;fail('rendu',e);}
      finally{
        try{if(fpEnd)fpEnd();}catch(e){fail('première personne',e);}
        try{popPose();}catch(e){fail('pose',e);}
        renderer.setRenderTarget(null);renderer.setClearColor(hold,ca);
      }
    }
    try{
      if(hudFace)hudFace.visible=drew;                // sans image valide : fond étoilé seul, jamais d'écran noir
      renderer.autoClear=false;renderer.clearDepth();
      renderer.render(hudScene,hudCam);
    }catch(e){fail('affichage',e);}
    finally{renderer.autoClear=ac;}
  };

  // ---- Rendu « propre » d'une tête (menu Personnage) : même cadrage que le médaillon, sur le fond étoilé,
  //      renvoyé sous forme de <canvas> rond. Utilisé par customize.js pour les vignettes de têtes. ----
  let capRT=null,capSize=0;
  const toSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;toSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  window.hudCapture=async function(size,headIndex,hairStyle,options={}){
    size=size||128;
    if(typeof fig==='undefined'||!fig||!fig.visible)return null;
    let requestedHead=null;
    if(Number.isInteger(headIndex)){
      if(headIndex<0||headIndex>=HEAD_MODELS.length)throw new RangeError('Index de tête invalide : '+headIndex);
      requestedHead=await loadHeadModel(headIndex);
      if(!requestedHead)return null;
    }
    const hairRequested=typeof hairStyle==='string';
    const helmetRequested=typeof options.helmetFile==='string';
    const helmetFile=helmetRequested?options.helmetFile:
      (hairRequested?'none':selectedHelmetFile);
    if(helmetRequested&&helmetFile!=='none'){
      if(!helmetGroups.has(helmetFile))throw new RangeError('Modèle de casque invalide : '+helmetFile);
      if(!await window.loadCharacterHelmet(helmetFile))return null;
    }
    const neckRequested=typeof options.neckFile==='string';
    const neckFile=neckRequested?options.neckFile:'none';
    const requestedNeck=neckRequested&&neckFile!=='none'?await window.loadCharacterNeck(neckFile):null;
    if(neckRequested&&neckFile!=='none'&&!requestedNeck)return null;
    const torsoRequested=typeof options.torsoFile==='string';
    const legsRequested=typeof options.legsFile==='string';
    const fullCharacter=options.fullCharacter===true;
    let requestedLegGroup=null;
    if(legsRequested){
      requestedLegGroup=await window.loadCharacterLegModel(options.legsFile);
      if(!requestedLegGroup)return null;
    }
    let requestedTorsoIndex=-1;
    if(torsoRequested){
      requestedTorsoIndex=TORSO_MODELS.findIndex(torso=>torso.file===options.torsoFile);
      if(requestedTorsoIndex<0)throw new RangeError('Modèle de torse invalide : '+options.torsoFile);
      if(!await window.loadCharacterTorso(options.torsoFile))return null;
    }
    const previewHairStyle=hairRequested?hairStyle:selectedHairStyle;
    const showPreviewHair=hairRequested||
      (helmetRequested&&helmetFile==='none'&&previewHairStyle!=='none');
    const previewHead=HEAD_MODELS[Number.isInteger(headIndex)?headIndex:faceI];
    // Aperçu d'un personnage complet (préréglage) : la coiffure / le casque demandés font partie de l'aperçu, même avec une tête explicite.
    // Pour les autres aperçus (une tête seule, etc.), une tête explicite masque toujours la coiffure du joueur.
    const ownGear=options.fullCharacter===true;
    const hideSeparateHair=(Number.isInteger(headIndex)&&!ownGear)||!!(previewHead&&previewHead.customHead)||helmetFile!=='none';
    if(showPreviewHair&&previewHairStyle!=='none'&&!hideSeparateHair){
      const hairGroup=await window.loadCharacterHair(previewHairStyle);
      if(!hairGroup)return null;
    }
    renderer.getClearColor(hold);const ca=renderer.getClearAlpha();
    if(!capRT||capSize!==size){
      if(capRT)capRT.dispose();
      capRT=new THREE.WebGLRenderTarget(size,size,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});capSize=size;
    }
    let out=null,fpEnd=null;
    const gearPending=[],gearPositions=[],headVisibility=[],hairVisibility=[],helmetVisibility=[],neckVisibility=[],torsoVisibility=[],figureVisibility=[];
    const previousNeckParent=requestedNeck&&requestedNeck.parent;
    const previewHeadModel=requestedHead||headModels.get(faceI<HEAD_MODELS.length?faceI:initialHeadIndex)||null;
    const saveTransform=object=>object?{position:object.position.clone(),quaternion:object.quaternion.clone(),scale:object.scale.clone()}:null;
    const restoreTransform=(object,saved)=>{if(object&&saved){object.position.copy(saved.position);object.quaternion.copy(saved.quaternion);object.scale.copy(saved.scale);object.updateMatrix();object.updateMatrixWorld(true);}};
    const previousNeckTransform=saveTransform(requestedNeck);
    const previousHeadTransform=saveTransform(previewHeadModel);
    const textureFaceVisible=face.visible,backFaceObject=typeof backFace!=='undefined'?backFace:null;
    const backFaceVisible=backFaceObject?backFaceObject.visible:null;
    const previousCalibration=cal;
    try{
      fig.traverse(o=>o.layers.enable(1));
      if(requestedHead){
        headModels.forEach(model=>{
          headVisibility.push([model,model.visible]);
          model.visible=model===requestedHead;
        });
        face.visible=false;if(backFaceObject)backFaceObject.visible=false;
      }
      if(Number.isInteger(headIndex)||hairRequested||helmetRequested){
        // La coiffure / le casque se posent sur la tête affichée dans l'aperçu (et non sur celle du joueur) ; position rétablie ensuite.
        const placeOnPreviewHead=group=>gearPending.push(group);   // posé plus bas, une fois le cou raccordé (la tête peut encore bouger)
        hairGroups.forEach((group,name)=>{
          hairVisibility.push([group,group.visible]);
          const show=!hideSeparateHair&&showPreviewHair&&name===previewHairStyle&&!!group.userData.loaded;
          if(show)placeOnPreviewHead(group);
          group.visible=show;
        });
        helmetGroups.forEach((group,file)=>{
          helmetVisibility.push([group,group.visible]);
          const show=(ownGear||(!Number.isInteger(headIndex)&&!hairRequested))&&helmetFile!=='none'&&
            file===helmetFile&&!!group.userData.loaded&&!(previewHead&&previewHead.customHead);
          if(show)placeOnPreviewHead(group);
          group.visible=show;
        });
      }
      if(legsRequested){
        if(fullCharacter){
          legModels.forEach(model=>{
            figureVisibility.push([model,model.visible]);
            model.visible=model===requestedLegGroup;
          });
        }else{
          fig.children.forEach(child=>{
            figureVisibility.push([child,child.visible]);
            child.visible=child===requestedLegGroup;
          });
        }
        requestedLegGroup.visible=true;
      }
      if(torsoRequested){
        bodyModels.forEach((rig,index)=>{
          torsoVisibility.push([rig.group,rig.group.visible]);
          rig.group.visible=index===requestedTorsoIndex;
        });
      }
      if(neckRequested){
        neckModels.forEach(model=>{
          neckVisibility.push([model,model.visible]);
          model.visible=model===requestedNeck;
        });
        if(requestedNeck){
          if(requestedNeck.parent)requestedNeck.parent.remove(requestedNeck);
          upperBody.add(requestedNeck);
          requestedNeck.visible=true;
        }
        if(window.connectCharacterNeckPreview){
          window.connectCharacterNeckPreview(requestedNeck,previewHeadModel);
        }
      }
      gearPending.forEach(group=>{
        gearPositions.push([group,group.position.clone()]);
        try{group.position.copy(window.getHairPositionForHead(previewHeadModel));}
        catch(e){try{snapLDrawHairToHead(group);}catch(error){}}
      });
      pushPose();
      if(requestedHead||torsoRequested||legsRequested||helmetRequested||hairRequested||neckRequested){cal=null;calibrate();}
      else if(!cal)calibrate();
      const Hh=cal.top-cal.bot,dim=window.getCharacterDimensions?window.getCharacterDimensions():null,hy=((dim&&dim.hip)??1.45)+2.2+TUNE.lift;   // même cadrage fixe que le médaillon
      const R=portrait.getBoundingClientRect().width/2;
      let targetY=hy,frameHeight=TUNE.view;
      if(legsRequested&&!fullCharacter){
        const box=new THREE.Box3().setFromObject(requestedLegGroup);
        if(!box.isEmpty()){
          const size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
          targetY=center.y;
          frameHeight=Math.max(size.x,size.y,size.z)*1.45;
        }
      }else if(torsoRequested){
        const rig=bodyModels.get(requestedTorsoIndex),box=rig&&new THREE.Box3().setFromObject(rig.group);
        const head=requestedHead||headModels.get(faceI<HEAD_MODELS.length?faceI:initialHeadIndex);
        if(box&&!box.isEmpty()){
          if(head)box.expandByObject(head);
          hairGroups.forEach(group=>{if(group.visible&&group.userData.loaded)box.expandByObject(group);});
          helmetGroups.forEach(group=>{if(group.visible&&group.userData.loaded)box.expandByObject(group);});
          if(fullCharacter&&requestedLegGroup)box.expandByObject(requestedLegGroup);
          const size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
          targetY=center.y;
          frameHeight=Math.max(size.x,size.y,size.z)*1.2;
        }
      }
      const fh=frameHeight/((R-TUNE.ring)/R),d=(fh/2)/Math.tan(THREE.MathUtils.degToRad(TUNE.fov/2));
      pcam.fov=TUNE.fov;pcam.updateProjectionMatrix();
      pcam.position.set(0,targetY,d);pcam.lookAt(0,targetY,0);
      pKey.position.set(-d*.8,targetY+d*.8,d*.6);pKey.target.position.set(0,targetY,0);
      // Première personne : même mécanisme que le médaillon (copies des pièces portées) ; les catégories réglées par la demande
      // (tête, coiffure / casque, cou précis) sont dessinées telles que cette fonction les a affichées.
      fpEnd=fpPortraitBegin({head:!!requestedHead,gear:Number.isInteger(headIndex)||hairRequested||helmetRequested,neck:neckRequested});
      renderer.setRenderTarget(capRT);renderer.setClearColor(0x000000,0);renderer.clear();
      renderer.render(scene,pcam);
      if(fpEnd){fpEnd();fpEnd=null;}
      const px=new Uint8Array(size*size*4);renderer.readRenderTargetPixels(capRT,0,0,size,size,px);
      const tmp=document.createElement('canvas');tmp.width=tmp.height=size;
      const tg=tmp.getContext('2d'),img=tg.createImageData(size,size);
      for(let y=0;y<size;y++){                       // la texture est à l'envers (rangée 0 en bas) ; on passe aussi de linéaire à sRGB
        const s=(size-1-y)*size*4,t=y*size*4;
        for(let x=0;x<size*4;x+=4){img.data[t+x]=toSRGB[px[s+x]];img.data[t+x+1]=toSRGB[px[s+x+1]];img.data[t+x+2]=toSRGB[px[s+x+2]];img.data[t+x+3]=px[s+x+3];}
      }
      tg.putImageData(img,0,0);
      const cv=document.createElement('canvas');cv.width=cv.height=size;
      const g=cv.getContext('2d');g.beginPath();g.arc(size/2,size/2,size/2,0,6.283);g.clip();
      g.drawImage(bgCanvas,0,0,size,size);g.drawImage(tmp,0,0);
      out=cv;
    }catch(e){fail('capture',e);}
    finally{
      try{if(fpEnd)fpEnd();}catch(e){fail('première personne',e);}
      try{popPose();}catch(e){fail('pose',e);}
      headVisibility.forEach(([model,visible])=>{model.visible=visible;});
      gearPositions.forEach(([group,position])=>group.position.copy(position));
      hairVisibility.forEach(([group,visible])=>{group.visible=visible;});
      helmetVisibility.forEach(([group,visible])=>{group.visible=visible;});
      neckVisibility.forEach(([model,visible])=>{model.visible=visible;});
      if(requestedNeck&&requestedNeck.parent!==previousNeckParent){if(requestedNeck.parent)requestedNeck.parent.remove(requestedNeck);if(previousNeckParent)previousNeckParent.add(requestedNeck);}
      restoreTransform(requestedNeck,previousNeckTransform);
      restoreTransform(previewHeadModel,previousHeadTransform);
      torsoVisibility.forEach(([group,visible])=>{group.visible=visible;});
      figureVisibility.forEach(([group,visible])=>{group.visible=visible;});
      face.visible=textureFaceVisible;if(backFaceObject)backFaceObject.visible=backFaceVisible;
      if(requestedHead||torsoRequested||legsRequested||helmetRequested||hairRequested||neckRequested)cal=previousCalibration;
      renderer.setRenderTarget(null);renderer.setClearColor(hold,ca);
    }
    return out;
  };
  window.hudInvalidate=recalibrate=>{
    if(recalibrate){cal=null;drew=false;}
    nextShot=0;
  };   // force le médaillon du HUD à se redessiner (ex. après un changement de peau)
  layout();

  // ================= Habillage façon jeux LEGO =================
  const css=document.createElement('style');
  css.textContent=`
  #portrait{width:104px!important;height:104px!important;box-sizing:border-box;flex:none;border:0!important;border-radius:50%!important;background:none!important;
    box-shadow:inset 0 0 0 3px #000,inset 0 0 0 11px #0a6cff,inset 0 0 0 14px #000!important}
  #portrait::before,#portrait::after,#studIcon::before,#studIcon::after{content:none!important}
  #hudLeft{display:flex!important;flex-direction:column!important;align-items:flex-start!important;gap:0!important}
  #studs{display:flex!important;flex-direction:row!important;align-items:center;gap:12px;background:none!important;border:0!important;box-shadow:none!important;padding:0!important}
  #studIcon{width:36px!important;height:36px!important;background:none!important;border:0!important;box-shadow:none!important;animation:none!important}
  #studCount{font:400 28px/1 'Lilita One',sans-serif!important;color:#f0b323!important;-webkit-text-stroke:5px #000;paint-order:stroke fill;text-shadow:none!important}
  #hearts{display:flex!important;flex-direction:row!important;align-items:center;gap:0!important}
  #hearts .heart{width:34px!important;height:34px!important;margin:0 -2px!important}
  #hearts .heart.beat{animation:beat 1s ease-in-out infinite}
  @keyframes beat{0%,60%,100%{transform:scale(1)}20%{transform:scale(1.2)}}`;
  document.head.appendChild(css);

  // Pièce du compteur : même géométrie et même matière métal que les pièces du monde.
  const METALS=['Metal Silver','Metal Gold','Metal Blue','Metal Purple'];
  const coinScene=new THREE.Scene(),coinCam=new THREE.PerspectiveCamera(20,1,.1,50),coin=new THREE.Mesh(),spinner=new THREE.Group();
  coin.rotation.x=Math.PI/2;spinner.add(coin);coinScene.add(spinner);
  // Mêmes lumières que le monde (copiées et recalées face à la caméra du joueur) et même environnement.
  let lights=null;const inv=new THREE.Quaternion(),aim=new THREE.Vector3();
  function syncLights(){
    if(!lights){
      lights=[];
      scene.traverse(o=>{if(o.isDirectionalLight||o.isHemisphereLight||o.isAmbientLight){const c=o.clone(false);c.castShadow=false;c.layers.set(0);coinScene.add(c);lights.push([o,c]);}});
    }
    inv.copy(cam.quaternion).invert();
    for(const [o,c] of lights){
      c.color.copy(o.color);c.intensity=o.intensity;c.visible=o.visible;
      if(o.groundColor)c.groundColor.copy(o.groundColor);
      if(o.isDirectionalLight)c.position.copy(o.position).sub(o.target.position).applyQuaternion(inv);
      else if(o.isHemisphereLight)c.position.copy(o.position).applyQuaternion(inv);
    }
  }
  let spin=0;
  const view=new THREE.Vector4();
  function drawStud(dt){
    const icon=document.getElementById('studIcon');
    if(!icon||!window.BrickTile||!BrickTile.geometry||!icon.getClientRects().length)return;
    const tier=window.studIconTier||0,r=icon.getBoundingClientRect();
    spin+=(dt||.016)*3.2;   // même vitesse de rotation que les pièces du monde
    syncLights();
    coin.geometry=BrickTile.geometry;coin.material=Palette.metalMaterial(Palette.hex(METALS[tier]));
    coinScene.environment=scene.environment;
    const size=BrickTile.size.x;coinCam.position.set(0,0,size*3.4);
    spinner.rotation.set(0,spin,0);
    const auto=renderer.autoClear;renderer.getViewport(view);
    renderer.autoClear=false;renderer.setRenderTarget(null);renderer.clearDepth();
    renderer.setViewport(r.left,innerHeight-r.bottom,r.width,r.height);
    renderer.render(coinScene,coinCam);
    renderer.setViewport(view);renderer.autoClear=auto;
  }
  const drawPortrait=window.hudRender;
  window.hudRender=function(dt){drawPortrait(dt);drawStud(dt);};
})();
