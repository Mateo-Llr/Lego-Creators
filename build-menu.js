// ==========================================================================
// Menu de construction : même présentation que le menu Personnage (panneau .side-panel, onglets .char-tab, médaillons
// .head-card, palette de briques de palette.js), avec une vraie miniature 3D de chaque pièce dans la couleur choisie.
// À charger APRÈS app.js. Dépend de : THREE, renderer, scene, COLORS, NAMES, BrickBuilder (previewObject), globales `color` et `ui()`.
//
// API (window.BuildMenu) : toggle(onglet) · open(onglet) · close() · refresh() · build()
// Les miniatures sont rendues une par une, dans l'ordre d'affichage, seulement quand le menu est ouvert ; elles sont
// refaites (cartes estompées en attendant) quand la couleur change.
// ==========================================================================
(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const panel=$('buildPanel'),pieceBtn=$('pieceBtn'),colorBtn=$('colorBtn'),typeHost=$('typeOptions'),
        caption=$('buildCaption'),closeBtn=$('buildClose'),dot=$('buildTabDot'),bar=$('bar');
  if(!panel||!typeHost||typeof THREE==='undefined'||typeof renderer==='undefined'||!window.BrickBuilder||typeof BrickBuilder.previewObject!=='function'){
    console.warn('[Menu construction] dépendances manquantes.');return;
  }
  const body=panel.querySelector('.char-body'),
        tabs=[...panel.querySelectorAll('.char-tab')],groups=[...panel.querySelectorAll('.option-group')];
  const items=[];                      // { part, button, slot, img, key, failed, error }
  let tab='parts',built=false;
  const hexOf=i=>'#'+COLORS[i].toString(16).padStart(6,'0');
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));

  // ---------- rendu des miniatures (même méthode que tiles.js : cible hors écran, linéaire → sRGB) ----------
  const PX=160,toSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;toSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  const VIEW=new THREE.Vector3(.62,.66,1).normalize(),hold=new THREE.Color();
  let stage=null,cam=null,target=null,canvas=null;
  function ensureStage(){
    if(stage)return;
    stage=new THREE.Scene();stage.environment=scene.environment;
    stage.add(new THREE.HemisphereLight(0xffffff,0x8899aa,.8));
    const sun=new THREE.DirectionalLight(0xfff4e0,1.6);sun.position.set(-1.5,3,2.5);stage.add(sun);
    cam=new THREE.PerspectiveCamera(30,1,.01,100);
    target=new THREE.WebGLRenderTarget(PX,PX,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
    canvas=document.createElement('canvas');canvas.width=canvas.height=PX;
  }
  function snapshot(object){
    ensureStage();
    object.rotation.set(0,-.55,0);
    stage.add(object);object.updateMatrixWorld(true);
    const box=new THREE.Box3().setFromObject(object),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
    const radius=Math.max(size.length()/2,.05),dist=radius/Math.sin(THREE.MathUtils.degToRad(cam.fov/2))*1.05;
    cam.position.copy(center).addScaledVector(VIEW,dist);
    cam.near=Math.max(.005,dist-radius*1.5);cam.far=dist+radius*3;cam.updateProjectionMatrix();cam.lookAt(center);
    let url=null;
    const prevTarget=renderer.getRenderTarget(),prevAlpha=renderer.getClearAlpha();renderer.getClearColor(hold);
    try{
      renderer.setRenderTarget(target);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(stage,cam);
      const data=new Uint8Array(PX*PX*4);renderer.readRenderTargetPixels(target,0,0,PX,PX,data);
      const g=canvas.getContext('2d'),img=g.createImageData(PX,PX);
      for(let y=0;y<PX;y++){
        const s=(PX-1-y)*PX*4,t=y*PX*4;
        for(let x=0;x<PX*4;x+=4){img.data[t+x]=toSRGB[data[s+x]];img.data[t+x+1]=toSRGB[data[s+x+1]];img.data[t+x+2]=toSRGB[data[s+x+2]];img.data[t+x+3]=data[s+x+3];}
      }
      g.putImageData(img,0,0);url=canvas.toDataURL('image/png');
    }finally{
      renderer.setRenderTarget(prevTarget);renderer.setClearColor(hold,prevAlpha);
      stage.remove(object);
    }
    return url;
  }
  async function renderPart(id,hex){
    const object=await BrickBuilder.previewObject(id,hex);
    try{return snapshot(object);}
    finally{   // matériaux clonés pour la miniature ; les géométries appartiennent au modèle et restent
      object.traverse(node=>{if(node.isMesh)(Array.isArray(node.material)?node.material:[node.material]).forEach(m=>m&&m.dispose());});
    }
  }

  // ---------- file d'attente des miniatures ----------
  let running=false;
  const showing=()=>!panel.hidden&&tab==='parts';
  function nextStale(hex){
    const stale=items.filter(item=>!item.failed&&item.key!==hex);
    if(!stale.length)return null;
    const box=body.getBoundingClientRect();
    return stale.find(item=>{const r=item.button.getBoundingClientRect();return r.bottom>box.top&&r.top<box.bottom;})||stale[0];   // cartes visibles d'abord
  }
  async function runPreviews(){
    if(running||!showing())return;
    running=true;
    try{
      while(showing()){
        const hex=COLORS[color],item=nextStale(hex);
        if(!item)break;
        try{
          const url=await renderPart(item.part.id,hex);
          if(hex!==COLORS[color])continue;   // la couleur a changé pendant le rendu : image périmée
          if(!item.img){
            item.img=document.createElement('img');item.img.className='head-card-preview';item.img.alt='';item.img.setAttribute('aria-hidden','true');item.img.draggable=false;
            item.slot.replaceWith(item.img);item.slot=item.img;
          }
          item.img.src=url;item.key=hex;item.button.classList.remove('stale');
        }catch(error){
          console.warn('[Menu construction] miniature impossible :',item.part.name,error);
          item.failed=true;item.error=String(error&&error.message||error);
          item.slot.classList.remove('head-card-preview-pending');item.slot.classList.add('head-card-preview-error');
          item.button.classList.remove('stale');item.button.title=item.part.name+' — indisponible : '+item.error;
        }
        await frame();
      }
    }finally{running=false;}
    if(showing()&&nextStale(COLORS[color]))runPreviews();
  }

  // ---------- légende (nom de la pièce survolée ou choisie) ----------
  function describe(part,error){
    const sel=BrickBuilder.selectedPart(),c=sel&&sel.id===part.id?sel.connectors:null;
    const info=error?('Indisponible : '+error):(c?c.studs+' tenons · '+c.sockets+' creux · '+c.bars+' axes · '+c.clips+' clips':'');
    caption.textContent='';
    const name=document.createElement('strong');name.textContent=part.name;caption.appendChild(name);
    if(info){const small=document.createElement('small');small.textContent=info;caption.append(document.createElement('br'),small);}
  }
  function showCaption(item){
    if(!built)return;
    if(item){describe(item.part,item.failed?item.error:'');return;}
    const sel=BrickBuilder.selectedPart();
    if(sel)describe(sel);else caption.textContent='Chargement des pièces…';
  }

  // ---------- construction des cartes ----------
  function build(){
    if(built)return;
    const parts=BrickBuilder.list();if(!parts.length)return;
    built=true;typeHost.textContent='';items.length=0;
    const byCategory=new Map();
    parts.forEach(part=>{if(!byCategory.has(part.category))byCategory.set(part.category,[]);byCategory.get(part.category).push(part);});
    byCategory.forEach((list,category)=>{
      if(byCategory.size>1){const label=document.createElement('span');label.className='group-label';label.textContent=category;typeHost.appendChild(label);}
      const grid=document.createElement('div');grid.className='card-grid';typeHost.appendChild(grid);
      list.forEach(part=>{
        const button=document.createElement('button');button.type='button';button.className='head-card build-card';
        button.title=part.name;button.setAttribute('aria-label',part.name);
        const slot=document.createElement('span');slot.className='head-card-preview head-card-preview-pending';slot.setAttribute('aria-hidden','true');
        button.appendChild(slot);grid.appendChild(button);
        const item={part,button,slot,img:null,key:'',failed:false,error:''};items.push(item);
        button.onclick=()=>{
          button.disabled=true;button.setAttribute('aria-busy','true');
          BrickBuilder.select(part.id).then(()=>{if(typeof ui==='function')ui();})
            .catch(error=>{console.error('Chargement de la pièce impossible :',error);item.failed=true;item.error=String(error&&error.message||error);showCaption(item);})
            .finally(()=>{button.disabled=false;button.removeAttribute('aria-busy');});
        };
        button.onmouseenter=button.onfocus=()=>showCaption(item);
        button.onmouseleave=button.onblur=()=>showCaption(null);
      });
    });
    if(window.BrickLibrary&&typeof window.BrickLibrary.mount==='function')window.BrickLibrary.mount(typeHost);
    refresh();
  }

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
  document.addEventListener('pointerdown',e=>{if(!panel.hidden&&!bar.contains(e.target)&&!panel.contains(e.target))close();});   // les boutons de la barre gèrent eux-mêmes l'ouverture / fermeture
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!panel.hidden){close();pieceBtn.focus();}});
  // après un clic souris, le bouton rend le focus (sinon Espace / flèches resteraient captés par lui)
  panel.addEventListener('click',e=>{const b=e.target.closest('button');if(b&&e.detail>0)b.blur();});

  // ---------- mise à jour (appelée par ui()) ----------
  function refresh(){
    if(!built)return;
    const selected=BrickBuilder.selectedId,hex=COLORS[color];
    items.forEach(item=>{
      const on=item.part.id===selected;
      item.button.classList.toggle('on',on);item.button.setAttribute('aria-pressed',String(on));
      item.button.classList.toggle('stale',!!item.img&&item.key!==hex);
    });
    if(dot)dot.style.backgroundColor=hexOf(color);
    showCaption(null);
    if(showing())runPreviews();
  }

  window.BuildMenu=Object.freeze({toggle,open,close,refresh,build});
  showTab('parts');
  BrickBuilder.initialize().then(()=>{build();if(typeof ui==='function')ui();}).catch(()=>{});   // l'erreur est déjà affichée par app.js
})();
