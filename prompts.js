// Bouton d'action façon jeux LEGO, au-dessus du personnage. Il remplace la bulle de texte #vehicleHint.
// Autre script : ActionPrompt.show('F','Ramasser',2000) pour afficher une touche pendant un temps donné.
(()=>{
  const css=document.createElement('style');
  css.textContent='#vehicleHint,#interactHint{display:none!important}'+
    '#actPrompt{position:fixed;left:0;top:0;z-index:9000;display:flex;flex-direction:column;align-items:center;gap:4px;transform:translate(-50%,-100%);pointer-events:none}'+
    '#actPrompt[hidden]{display:none}'+
    '#actPrompt button{pointer-events:auto;display:block;padding:0;border:0;border-radius:50%;background:none;cursor:pointer;line-height:0}'+
    '#actPrompt span{max-width:220px;text-align:center;color:#fff;font:700 13px system-ui,sans-serif;text-shadow:0 1px 3px #000,0 0 2px #000}';
  const box=document.createElement('div');box.id='actPrompt';box.hidden=true;
  const btn=document.createElement('button'),label=document.createElement('span');btn.type='button';
  // Le dessin du bouton vient de brick-button.js, partagé avec la minimap.
  box.append(btn,label);document.head.append(css);document.body.append(box);
  // Au doigt ou à la souris : même effet que la touche.
  btn.addEventListener('click',()=>{const k=(btn.dataset.key||'').toLowerCase();btn.blur();
    for(const t of['keydown','keyup'])document.dispatchEvent(new KeyboardEvent(t,{key:k,code:'Key'+k.toUpperCase(),bubbles:true}));});

  let temp=null,near=false,checked=0,wasDriving=false;
  // VehicleSystem.canEnter() peut coûter des centaines de ms. On ne l'appelle que s'il y a quelque chose à côté (voiture du trafic
  // ou pièce posée). S'il s'est montré lent : seulement à l'arrêt, après un déplacement ou un changement de construction.
  let slow=false,movedAt=0,lx=NaN,lz=NaN,tx=NaN,tz=NaN,pieces=0,seenPieces=-1,scanned=0,around=false;
  function scan(){
    const BB=window.BrickBuilder,cars=window.BrickTraffic&&BrickTraffic.cars;
    let found=!!cars&&cars.some(c=>Math.hypot(c.x-pl.x,c.z-pl.z)<c.half+5);
    pieces=0;
    if(!BB||!BB.getPlacedObjects)return true;
    for(const o of BB.getPlacedObjects()){
      pieces++;const e=o.matrixWorld.elements;
      if(Math.abs(e[12]-pl.x)<16&&Math.abs(e[14]-pl.z)<16)found=true;
    }
    return found;
  }
  const show=(key,text,ms)=>{temp={key,text:text||'',until:performance.now()+(ms||2500)};};
  window.ActionPrompt=Object.freeze({show});

  // Les messages du jeu : « approche-toi » est ignoré, les vrais problèmes s'affichent brièvement.
  const hint=document.getElementById('vehicleHint');
  if(hint)new MutationObserver(()=>{
    const t=hint.textContent.trim();
    if(hint.hidden||!t)return;
    hint.hidden=true;
    if(/approche|^conduite|descendre$|alt\. /i.test(t)&&!/^pose le vaisseau/i.test(t))return;
    if(/doit avoir|impossible|pose le vaisseau/i.test(t))show('',t,3000);
    else if(/\(E\)|\bE\b\s*:/.test(t))show('E','',600);
  }).observe(hint,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['hidden']});

  // interaction.js écrit « E — Ouvrir la porte » dans #interactHint : on le crée ici (il le réutilise) pour le traduire en bouton.
  let ih=document.getElementById('interactHint');
  if(!ih){ih=document.createElement('div');ih.id='interactHint';ih.hidden=true;document.body.append(ih);}
  let action='';
  new MutationObserver(()=>{
    const t=ih.hidden?'':ih.textContent.trim(),m=/^([A-Z])\s+—/.exec(t);
    action=m?m[1]:'';
    if(t&&!m)show('',t,2200);
  }).observe(ih,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['hidden']});

  const v=new THREE.Vector3();
  (function loop(){
    requestAnimationFrame(loop);
    if(window.__worldLoading||typeof pl==='undefined'||typeof cam==='undefined')return;
    const now=performance.now(),VS=window.VehicleSystem,driving=!!(VS&&VS.isDriving());
    if(driving!==wasDriving){wasDriving=driving;temp=null;if(driving)show('E','Descendre',3000);}
    if(!(Math.hypot(pl.x-lx,pl.z-lz)<.05)){movedAt=now;lx=pl.x;lz=pl.z;}
    if(now-scanned>400){scanned=now;around=scan();}
    const away=Math.hypot(pl.x-tx,pl.z-tz);
    if(driving||action||!around){near=false;tx=NaN;}
    else{
      if(near&&away>3)near=false;   // on s'est éloigné du véhicule
      const due=!slow?now-checked>400:now-movedAt>300&&now-checked>1000&&(!(away<1)||pieces!==seenPieces);
      if(due){
        const t0=performance.now();try{near=!!(VS&&VS.canEnter());}catch(e){near=false;}
        checked=performance.now();tx=pl.x;tz=pl.z;seenPieces=pieces;
        if(!slow&&checked-t0>=30){slow=true;console.warn('[Invite] VehicleSystem.canEnter() a pris '+Math.round(checked-t0)+' ms (voir vehicle.js)');}
      }
    }
    const p=temp&&now<temp.until?temp:!driving&&(action||near)?{key:action||'E',text:''}:null;
    if(!p){box.hidden=true;return;}
    const d=window.getCharacterDimensions?getCharacterDimensions():{height:4.9};
    v.set(pl.x,pl.y+d.height+.6,pl.z).project(cam);
    const off=v.z>1||Math.abs(v.x)>1||Math.abs(v.y)>1;   // hors champ (1re personne) : bas de l'écran
    box.style.left=(off?innerWidth/2:(v.x+1)/2*innerWidth)+'px';
    box.style.top=(off?innerHeight*.75:Math.max(70,(1-v.y)/2*innerHeight))+'px';
    if(p.key&&btn.dataset.key!==p.key&&window.BrickButton){
      btn.dataset.key=p.key;btn.setAttribute('aria-label','Touche '+p.key);
      btn.replaceChildren(BrickButton.element(p.key,46));
    }
    btn.style.display=p.key?'':'none';
    if(label.textContent!==p.text)label.textContent=p.text;
    box.hidden=false;
  })();
})();
