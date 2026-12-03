// ==========================================================================
// Multijoueur pair-à-pair (WebRTC) pour Brick World : fonctionne sur GitHub Pages,
// aucun serveur de jeu à héberger.
//
// - 👥 Inviter    : crée une partie (tu deviens l'hôte) et copie le lien d'invitation.
// - 🚪 Rejoindre  : colle le lien ou le code à 6 caractères d'un ami.
//
// Technique : PeerJS (courtier gratuit pour la mise en relation, puis les données
// passent directement de navigateur à navigateur). Topologie en étoile : l'hôte
// relaie les messages aux autres joueurs.
//
// Ce qui est synchronisé :
//   · le monde (même graine => même île, maisons, arbres, relief)
//   · la position / l'animation de chaque joueur (avatars + pseudo au-dessus)
//   · les pièces posées / retirées par les joueurs (placedBricks)
//   · « nouveau monde » (touche N / bouton 🎲) : tout le monde change de monde
// Pas synchronisé : l'argent ramassé, les vies, les effets de mort.
// ==========================================================================
(()=>{
  'use strict';
  if(typeof THREE==='undefined'||typeof scene==='undefined'||typeof cam==='undefined')return;
  const $=id=>document.getElementById(id);
  const bar=$('bar'),inviteBtn=$('inviteBtn'),joinBtn=$('joinBtn'),panel=$('netPanel'),nameIn=$('netName'),
        codeIn=$('netCode'),goBtn=$('netGo'),statusEl=$('netStatus'),toastEl=$('netToast'),tagsEl=$('netTags');
  if(!bar||!inviteBtn||!joinBtn||!panel||!nameIn||!codeIn||!goBtn||!statusEl||!toastEl||!tagsEl)return;

  const PREFIX='brickworld-',ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ23456789',MAX_PLAYERS=8,
        SEND_MS=75,SCAN_MS=200,JOIN_TIMEOUT=15000;
  const PEER_OPTS={debug:0,config:{iceServers:[
    {urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'},{urls:'stun:global.stun.twilio.com:3478'}]}};

  // ---------- utilitaires ----------
  const store={get(k){try{return localStorage.getItem(k);}catch(e){return null;}},set(k,v){try{localStorage.setItem(k,v);}catch(e){}}};
  const cleanName=s=>String(s==null?'':s).replace(/[\u0000-\u001f<>]/g,'').trim().slice(0,16);
  const num=v=>typeof v==='number'&&isFinite(v);
  const r2=v=>Math.round(v*100)/100;
  const hue=id=>{let h=0;for(let i=0;i<id.length;i++)h=(h*31+id.charCodeAt(i))>>>0;return h%360;};
  const lerpK=(r,dt)=>1-Math.exp(-r*dt);
  const safeSend=(c,m)=>{try{if(c&&c.open)c.send(m);}catch(e){}};
  let toastT=0;
  function toast(msg,ms){toastEl.textContent=msg;toastEl.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>{toastEl.hidden=true;},ms||4200);}
  async function copyText(t){
    try{await navigator.clipboard.writeText(t);return true;}
    catch(e){try{const ta=document.createElement('textarea');ta.value=t;ta.style.cssText='position:fixed;opacity:0;top:0';document.body.appendChild(ta);ta.select();const ok=document.execCommand('copy');ta.remove();return ok;}catch(e2){return false;}}
  }
  function normalizeCode(s){
    s=String(s||'');const m=s.match(/[?&]join=([A-Za-z0-9]+)/);
    const c=(m?m[1]:s.trim()).toUpperCase().replace(/[^A-Z0-9]/g,'');
    return c.length>=4&&c.length<=12?c:'';
  }
  const genCode=()=>{let s='';for(let i=0;i<6;i++)s+=ALPHABET[Math.floor(Math.random()*ALPHABET.length)];return s;};

  // ---------- état ----------
  let myName=cleanName(store.get('bw-name'))||'Joueur'+(10+Math.floor(Math.random()*90));
  nameIn.value=myName;
  let peer=null,role=null,code='',hostId='',myId='',hostConn=null,connecting=false,joinTimer=0,welcomed=false;
  const conns=new Map(),players=new Map();   // hôte : id -> connexion ; tous : id -> {id,name,av}
  let known=new Map(),applying=false,lastSeed=seed,needSync=false;

  // ---------- pièces posées par les joueurs ----------
  const specId=s=>s.w+'x'+s.d+'x'+(+s.h).toFixed(3)+'@'+(+s.x).toFixed(3)+','+(+s.y).toFixed(3)+','+(+s.z).toFixed(3);
  const pack=s=>({w:s.w,d:s.d,h:s.h,x:s.x,y:s.y,z:s.z,color:s.color});
  function cleanBrick(b){
    if(!b||![b.w,b.d,b.h,b.x,b.y,b.z,b.color].every(num))return null;
    if(b.w<1||b.w>16||b.d<1||b.d>16||b.h<=0||b.h>4||Math.abs(b.x)>5e4||Math.abs(b.z)>5e4||Math.abs(b.y)>300)return null;
    return {w:b.w,d:b.d,h:b.h,x:b.x,y:b.y,z:b.z,color:b.color|0};
  }
  function snapshotKnown(){const m=new Map();placedBricks.forEach(a=>a.forEach(s=>m.set(specId(s),s)));return m;}
  function remoteAdd(b){
    const id=specId(b);if(known.has(id))return;
    const spec={w:b.w,d:b.d,h:b.h,x:b.x,y:b.y,z:b.z,color:b.color,object:null},key=chunkKeyForWorld(spec.x,spec.z);
    let arr=placedBricks.get(key);if(!arr)placedBricks.set(key,arr=[]);arr.push(spec);known.set(id,spec);
  }
  function remoteRemove(b){
    const id=specId(b),s=known.get(id);if(!s)return;known.delete(id);
    placedBricks.forEach((arr,key)=>{const i=arr.indexOf(s);if(i>=0){arr.splice(i,1);if(!arr.length)placedBricks.delete(key);}});
    if(s.object)removeBrick(s.object);
  }
  function scanBricks(){   // compare ce que le joueur a posé / retiré depuis la dernière fois
    const cur=new Map();placedBricks.forEach(a=>a.forEach(s=>cur.set(specId(s),s)));
    cur.forEach((s,id)=>{if(!known.has(id)){known.set(id,s);sendAll({t:'add',b:pack(s)});}});
    known.forEach((s,id)=>{if(!cur.has(id)){known.delete(id);sendAll({t:'rm',b:pack(s)});}});
  }
  function sendBricks(c){
    const list=[];placedBricks.forEach(a=>a.forEach(s=>list.push(pack(s))));
    for(let i=0;i<list.length;i+=150)safeSend(c,{t:'bricks',list:list.slice(i,i+150)});
  }

  // ---------- monde ----------
  function applyWorld(s,list){
    applying=true;
    try{
      generateWorld(s|0);known=new Map();
      (list||[]).forEach(b=>{b=cleanBrick(b);if(b)remoteAdd(b);});
      if(role==='guest'&&typeof pl!=='undefined'){pl.x+=(Math.random()-.5)*1.4;pl.z+=(Math.random()-.5)*1.4;}   // évite d'apparaître pile sur l'hôte
      if(typeof vel!=='undefined'){vel.x=vel.z=0;}
      if(typeof ST!=='undefined'&&typeof pl!=='undefined'){ST.camX=pl.x;ST.camY=pl.y+2.8;ST.camZ=pl.z;}
      lastSeed=seed;syncExtensionChunks(true);
    }finally{applying=false;}
  }

  // ---------- avatars ----------
  function cloneFigure(){
    if(typeof fig==='undefined'||!fig)return null;
    const src=[];fig.traverse(o=>src.push(o));
    const root=fig.clone(true),dst=[];root.traverse(o=>dst.push(o));
    if(src.length!==dst.length)return null;
    const mats=new Map(),flashing=typeof ST!=='undefined'&&ST.invuln>0;
    dst.forEach((o,i)=>{
      o.layers.set(0);                       // calque 0 seulement : ne doit jamais apparaître dans le médaillon (calque 1)
      if(!o.isMesh)return;
      const conv=m=>{if(!mats.has(m))mats.set(m,m.clone());return mats.get(m);},sm=src[i].material;
      o.material=Array.isArray(sm)?sm.map(conv):conv(sm);
    });
    if(flashing&&typeof flashMaterials!=='undefined')mats.forEach((c,orig)=>{const f=flashMaterials.find(q=>q.material===orig);if(f&&c.color)c.color.copy(f.color);});
    const map=o=>{const i=src.indexOf(o);return i>=0?dst[i]:null;};
    const L=(typeof legs!=='undefined'?legs:[]).map(map).filter(Boolean),A=(typeof arms!=='undefined'?arms:[]).map(map).filter(Boolean);
    root.position.set(0,0,0);root.rotation.set(0,0,0);root.scale.set(1,1,1);root.visible=true;
    L.concat(A).forEach(o=>o.rotation.set(0,0,0));
    let top=4.6;try{const b=new THREE.Box3().setFromObject(root);if(isFinite(b.max.y)&&b.max.y>1&&b.max.y<20)top=b.max.y;}catch(e){}
    return {root,legs:L,arms:A,top,mats:[...mats.values()]};
  }
  function makeAvatar(p){
    const col='hsl('+hue(p.id)+' 85% 64%)',g=new THREE.Group();g.rotation.order='YXZ';
    let part=null;try{part=cloneFigure();}catch(e){console.warn('[Multijoueur] avatar :',e);}
    if(!part){   // plan B : simple bonhomme en briques si la figurine n'a pas pu être copiée
      const m=new THREE.Mesh(new THREE.BoxGeometry(.9,2.4,.9),new THREE.MeshStandardMaterial({color:new THREE.Color().setHSL(hue(p.id)/360,.7,.55)}));
      m.position.y=1.2;m.castShadow=true;part={root:m,legs:[],arms:[],top:2.6,mats:[m.material]};
    }
    g.add(part.root);scene.add(g);
    const tag=document.createElement('div');tag.className='net-tag';tag.textContent=p.name;tag.style.color=col;tagsEl.appendChild(tag);
    return {g,root:part.root,legs:part.legs,arms:part.arms,top:part.top,mats:part.mats,tag,
      tx:0,ty:0,tz:0,tr:0,air:false,dead:false,init:false,hv:0,phase:0,airK:0};
  }
  function disposeAvatar(a){
    if(!a)return;scene.remove(a.g);a.mats.forEach(m=>{try{m.dispose();}catch(e){}});a.tag.remove();
  }
  function addPlayer(id,name){
    if(!id||id===myId)return null;if(players.has(id))return players.get(id);
    const p={id,name:cleanName(name)||'Joueur',av:null};p.av=makeAvatar(p);players.set(id,p);return p;
  }
  function removePlayer(id){const p=players.get(id);if(!p)return null;disposeAvatar(p.av);players.delete(id);return p;}
  function setState(id,m){
    const p=players.get(id);if(!p||!p.av||![m.x,m.y,m.z,m.r].every(num))return;
    const a=p.av;a.tx=m.x;a.ty=m.y;a.tz=m.z;a.tr=m.r;a.air=!!m.a;a.dead=!!m.d;
  }
  function updateAvatars(dt){
    const k=lerpK(16,dt);
    players.forEach(p=>{
      const a=p.av;if(!a)return;
      if(!a.init){a.g.position.set(a.tx,a.ty,a.tz);a.g.rotation.y=a.tr;a.init=true;}
      const ox=a.g.position.x,oz=a.g.position.z;
      if(Math.hypot(a.tx-ox,a.tz-oz)>20||Math.abs(a.ty-a.g.position.y)>20)a.g.position.set(a.tx,a.ty,a.tz);   // téléportation (réapparition, nouveau monde)
      else{a.g.position.x+=(a.tx-ox)*k;a.g.position.y+=(a.ty-a.g.position.y)*k;a.g.position.z+=(a.tz-oz)*k;}
      const inst=Math.hypot(a.g.position.x-ox,a.g.position.z-oz)/Math.max(dt,.001);
      a.hv+=(Math.min(inst,14)-a.hv)*lerpK(10,dt);
      const d=Math.atan2(Math.sin(a.tr-a.g.rotation.y),Math.cos(a.tr-a.g.rotation.y));a.g.rotation.y+=d*lerpK(14,dt);
      const sf=Math.min(1.45,a.hv/6.8);
      a.airK+=((a.air?1:0)-a.airK)*lerpK(12,dt);const A=a.airK;
      if(!a.air)a.phase+=a.hv*dt*1.25;
      const sw=Math.sin(a.phase)*sf;
      if(a.legs[0])a.legs[0].rotation.x=sw*(1-A)-.6*A;
      if(a.legs[1])a.legs[1].rotation.x=-sw*(1-A)+.4*A;
      if(a.arms[0]){a.arms[0].rotation.x=-sw*.85*(1-A)-1.2*A;a.arms[0].rotation.z=-.4*A;}
      if(a.arms[1]){a.arms[1].rotation.x=sw*.85*(1-A)-1.2*A;a.arms[1].rotation.z=.4*A;}
      a.g.rotation.x=a.hv*.016;
      a.g.visible=!a.dead;
    });
  }
  const tmp=new THREE.Vector3();
  function updateTags(){
    const w=innerWidth,h=innerHeight;
    players.forEach(p=>{
      const a=p.av;if(!a)return;
      tmp.set(a.g.position.x,a.g.position.y+a.top+.9,a.g.position.z);
      const dist=tmp.distanceTo(cam.position);tmp.project(cam);
      const vis=a.g.visible&&tmp.z<1&&dist<150&&Math.abs(tmp.x)<1.2&&Math.abs(tmp.y)<1.2;
      a.tag.style.display=vis?'':'none';
      if(vis)a.tag.style.transform='translate('+((tmp.x*.5+.5)*w).toFixed(1)+'px,'+((-tmp.y*.5+.5)*h).toFixed(1)+'px) translate(-50%,-100%)';
    });
  }

  // ---------- messages ----------
  function broadcast(m,except){conns.forEach((c,id)=>{if(id!==except)safeSend(c,m);});}
  function sendAll(m){   // de moi vers tous les autres joueurs
    if(role==='host')broadcast(Object.assign({id:myId},m));
    else if(role==='guest')safeSend(hostConn,m);
  }
  function applyMsg(m,id){   // messages communs à l'hôte et aux invités
    switch(m.t){
      case 'p':setState(id,m);return true;
      case 'add':{const b=cleanBrick(m.b);if(b){remoteAdd(b);needSync=true;}return true;}
      case 'rm':{const b=cleanBrick(m.b);if(b)remoteRemove(b);return true;}
      case 'name':{const p=players.get(id);if(p){p.name=cleanName(m.name)||p.name;if(p.av)p.av.tag.textContent=p.name;}return true;}
      case 'world':if(Number.isInteger(m.seed))applyWorld(m.seed,[]);return true;
    }
    return false;
  }
  function onHostData(c,m){
    if(!m||typeof m!=='object')return;
    const id=c.peer;
    if(m.t==='hi'){
      if(players.has(id))return;
      if(players.size+1>=MAX_PLAYERS){safeSend(c,{t:'full'});setTimeout(()=>{try{c.close();}catch(e){}},500);return;}
      const name=cleanName(m.name)||'Joueur',list=[{id:hostId,name:myName}];
      players.forEach(p=>list.push({id:p.id,name:p.name}));
      safeSend(c,{t:'welcome',seed:seed,players:list});sendBricks(c);
      conns.set(id,c);broadcast({t:'join',id,name},id);
      addPlayer(id,name);toast(name+' a rejoint la partie');updateUI();return;
    }
    if(!players.has(id))return;
    if(applyMsg(m,id))broadcast(Object.assign({},m,{id}),id);   // l'hôte relaie aux autres invités
  }
  function onGuestData(m){
    if(!m||typeof m!=='object')return;
    switch(m.t){
      case 'welcome':{
        welcomed=true;clearTimeout(joinTimer);connecting=false;role='guest';
        (Array.isArray(m.players)?m.players:[]).forEach(q=>{if(q&&typeof q.id==='string')addPlayer(q.id,q.name);});
        applyWorld(Number.isInteger(m.seed)?m.seed:0,[]);
        const h=players.get(hostId);toast('Connecté'+(h?' à la partie de '+h.name:'')+' !');updateUI();return;}
      case 'bricks':if(Array.isArray(m.list)){m.list.forEach(b=>{b=cleanBrick(b);if(b)remoteAdd(b);});needSync=true;}return;
      case 'join':if(typeof m.id==='string'){const p=addPlayer(m.id,m.name);if(p)toast(p.name+' a rejoint la partie');updateUI();}return;
      case 'leave':{const p=removePlayer(m.id);if(p)toast(p.name+' a quitté la partie');updateUI();return;}
      case 'full':toast('Cette partie est pleine ('+MAX_PLAYERS+' joueurs max).');leave(true);return;
      default:if(typeof m.id==='string')applyMsg(m,m.id);
    }
  }
  function dropGuest(id){
    conns.delete(id);const p=removePlayer(id);
    if(p){broadcast({t:'leave',id});toast(p.name+' a quitté la partie');updateUI();}
  }

  // ---------- créer / rejoindre / quitter ----------
  function startHost(){
    return new Promise(resolve=>{
      if(!window.Peer){toast('Le module multijoueur (PeerJS) n’a pas pu être chargé : vérifie ta connexion.');return resolve(false);}
      if(connecting)return resolve(false);
      connecting=true;let tries=0;
      const attempt=()=>{
        const c=genCode(),p=new Peer(PREFIX+c,PEER_OPTS);let opened=false;
        p.on('open',id=>{
          opened=true;peer=p;role='host';code=c;hostId=id;myId=id;connecting=false;known=snapshotKnown();
          p.on('connection',conn=>{
            conn.on('data',m=>onHostData(conn,m));
            conn.on('close',()=>dropGuest(conn.peer));conn.on('error',()=>dropGuest(conn.peer));
          });
          p.on('disconnected',()=>{try{p.reconnect();}catch(e){}});   // le courtier a coupé : les joueurs déjà connectés ne sont pas affectés
          updateUI();resolve(true);
        });
        p.on('error',e=>{
          if(!opened){
            try{p.destroy();}catch(x){}
            if(e.type==='unavailable-id'&&tries++<4)return attempt();
            connecting=false;toast('Impossible de créer la partie (serveur d’invitation injoignable ?).');resolve(false);
          }else if(e.type!=='peer-unavailable')console.warn('[Multijoueur]',e);
        });
      };
      attempt();
    });
  }
  function joinRoom(raw){
    const c=normalizeCode(raw);
    if(!c){toast('Colle le lien d’invitation ou le code à 6 caractères de ton ami.');return;}
    if(!window.Peer){toast('Le module multijoueur (PeerJS) n’a pas pu être chargé : vérifie ta connexion.');return;}
    if(role||peer)leave(true);
    connecting=true;welcomed=false;toast('Connexion à la partie '+c+'…',15000);updateUI();
    const p=new Peer(undefined,PEER_OPTS);peer=p;
    joinTimer=setTimeout(()=>{if(!welcomed){toast('Impossible de se connecter à la partie '+c+' (hôte absent ou réseau bloqué).');leave(true);}},JOIN_TIMEOUT);
    p.on('open',id=>{
      myId=id;hostId=PREFIX+c;code=c;
      const conn=p.connect(PREFIX+c,{reliable:true});
      conn.on('open',()=>{hostConn=conn;safeSend(conn,{t:'hi',name:myName});});
      conn.on('data',onGuestData);
      const lost=()=>{if(role==='guest'){toast('L’hôte a quitté la partie.');leave(true);}};
      conn.on('close',lost);conn.on('error',lost);
    });
    p.on('error',e=>{
      if(peer!==p)return;
      toast(e.type==='peer-unavailable'?'Aucune partie ne correspond au code '+c+'.':'Erreur de connexion ('+e.type+').');
      leave(true);
    });
  }
  function leave(quiet){
    const was=role;role=null;connecting=false;welcomed=false;clearTimeout(joinTimer);
    conns.forEach(c=>{try{c.close();}catch(e){}});conns.clear();
    if(hostConn){try{hostConn.close();}catch(e){}hostConn=null;}
    if(peer){try{peer.destroy();}catch(e){}peer=null;}
    players.forEach(p=>disposeAvatar(p.av));players.clear();
    code='';hostId='';myId='';known=new Map();
    updateUI();
    if(!quiet&&was)toast('Tu as quitté la partie. Le monde reste sur ton écran.');
  }

  // ---------- interface ----------
  const link=()=>location.href.split(/[?#]/)[0]+'?join='+code;
  async function shareLink(){
    const url=link();
    if(navigator.share&&matchMedia('(pointer:coarse)').matches){
      try{await navigator.share({title:'Brick World',text:'Rejoins-moi sur Brick World !',url});return;}
      catch(e){if(e&&e.name==='AbortError')return;}
    }
    const ok=await copyText(url);
    toast(ok?'Lien copié ! Envoie-le à ton ami (code : '+code+').':'Code de la partie : '+code+' — clique sur le badge en haut pour copier le lien.',6000);
  }
  function setBtn(btn,ico,lbl,title){btn.querySelector('.ico').textContent=ico;btn.querySelector('.lbl').textContent=lbl;btn.title=title;btn.setAttribute('aria-label',title);}
  function updateUI(){
    const inRoom=!!role;
    setBtn(joinBtn,'🚪',inRoom?' Quitter':' Rejoindre',inRoom?'Quitter la partie':'Rejoindre la partie d’un ami');
    setBtn(inviteBtn,'👥',' Inviter',inRoom?'Copier le lien d’invitation':'Créer une partie et inviter un ami');
    statusEl.hidden=!inRoom;
    if(inRoom){const n=players.size+1;statusEl.textContent='👥 '+n+' joueur'+(n>1?'s':'')+' · '+code;if(!panel.hidden)closePanel();}
    inviteBtn.disabled=connecting;
  }
  function closePanel(){panel.hidden=true;joinBtn.setAttribute('aria-expanded','false');}
  function openPanel(){
    ['settingsPanel','charPanel'].forEach(id=>{const el=$(id);if(el)el.hidden=true;});
    ['settingsBtn','charBtn'].forEach(id=>{const el=$(id);if(el)el.setAttribute('aria-expanded','false');});
    panel.hidden=false;joinBtn.setAttribute('aria-expanded','true');codeIn.focus();
  }
  inviteBtn.onclick=async()=>{
    if(connecting)return;
    if(!role){toast('Création de la partie…',8000);const ok=await startHost();if(!ok)return;}
    shareLink();
  };
  joinBtn.onclick=()=>{
    if(role){leave(false);return;}
    if(panel.hidden)openPanel();else closePanel();
  };
  goBtn.onclick=()=>{const c=codeIn.value;if(!normalizeCode(c)){toast('Colle le lien d’invitation ou le code à 6 caractères de ton ami.');return;}closePanel();joinRoom(c);codeIn.value='';};
  statusEl.onclick=async()=>{if(!role)return;const ok=await copyText(link());toast(ok?'Lien copié !':'Code de la partie : '+code);};
  nameIn.addEventListener('change',()=>{
    myName=cleanName(nameIn.value)||myName;nameIn.value=myName;store.set('bw-name',myName);
    if(role)sendAll({t:'name',name:myName});
  });
  // les touches tapées dans les champs ne doivent pas piloter le jeu (B, N, R, ZQSD…)
  [nameIn,codeIn].forEach(inp=>{
    inp.addEventListener('keydown',e=>{
      e.stopPropagation();
      if(e.key==='Escape'){closePanel();joinBtn.focus();}
      else if(e.key==='Enter'){if(inp===codeIn)goBtn.click();else inp.blur();}
    });
    inp.addEventListener('keyup',e=>e.stopPropagation());
    inp.addEventListener('focus',()=>{if(typeof k!=='undefined')Object.keys(k).forEach(x=>k[x]=0);});
  });
  document.addEventListener('pointerdown',e=>{
    if(panel.hidden)return;
    if(!bar.contains(e.target)||e.target.closest('#settingsBtn,#charBtn'))closePanel();
  });
  addEventListener('pagehide',()=>{try{if(peer)peer.destroy();}catch(e){}});

  // ---------- boucle réseau (indépendante de la boucle de rendu) ----------
  let last=performance.now(),sendT=0,scanT=0;
  (function tick(now){
    requestAnimationFrame(tick);
    const dt=Math.min(.1,Math.max(.001,(now-last)/1000));last=now;
    if(!role){lastSeed=seed;return;}
    if(!applying&&seed!==lastSeed){lastSeed=seed;known=new Map();sendAll({t:'world',seed:seed});}   // « nouveau monde » local : on prévient les autres
    if(needSync){needSync=false;syncExtensionChunks(true);}
    sendT+=dt*1000;
    if(sendT>=SEND_MS&&typeof pl!=='undefined'&&typeof fig!=='undefined'){
      sendT=0;
      const st=typeof ST!=='undefined'?ST:null;
      sendAll({t:'p',x:r2(pl.x),y:r2(pl.y),z:r2(pl.z),r:r2(fig.rotation.y),a:st&&st.airK>.5?1:0,d:st&&st.dead?1:0});
    }
    scanT+=dt*1000;if(scanT>=SCAN_MS){scanT=0;scanBricks();}
    updateAvatars(dt);updateTags();
  })(last);

  updateUI();
  // lien d'invitation ouvert : on rejoint automatiquement
  const auto=location.search.match(/[?&]join=([A-Za-z0-9]+)/);
  if(auto)setTimeout(()=>joinRoom(auto[1]),700);
})();
