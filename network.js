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
//   · l'apparence de chaque joueur : tête, peau, coiffure ou casque, torse, jambes et objet tenu
//     (le visage importé depuis un PNG n'est pas transmis : les autres voient la tête par défaut)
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
  // PeerJS n'est chargé qu'au premier usage du multijoueur (n'alourdit plus le démarrage)
  const PEER_URL='https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';let peerLoad=null;
  const loadPeer=()=>window.Peer?Promise.resolve():(peerLoad||(peerLoad=new Promise((ok,ko)=>{
    const s=document.createElement('script');s.src=PEER_URL;s.onload=ok;s.onerror=()=>{peerLoad=null;ko(new Error('PeerJS'));};document.head.appendChild(s);})));
  const PEER_FAIL='Le module multijoueur (PeerJS) n’a pas pu être chargé : vérifie ta connexion.';
  const genCode=()=>{let s='';for(let i=0;i<6;i++)s+=ALPHABET[Math.floor(Math.random()*ALPHABET.length)];return s;};

  // ---------- état ----------
  let myName=cleanName(store.get('bw-name'))||'Joueur'+(10+Math.floor(Math.random()*90));
  nameIn.value=myName;
  let peer=null,role=null,code='',hostId='',myId='',hostConn=null,connecting=false,joinTimer=0,welcomed=false;
  const conns=new Map(),players=new Map();   // hôte : id -> connexion ; tous : id -> {id,name,av}
  let known=new Map(),applying=false,lastSeed=seed,needSync=false;

  // ---------- pièces posées par les joueurs ----------
  const matrixKey=m=>m.map(v=>Number(v).toFixed(4)).join(',');
  const specId=s=>s.kind==='part'?'part:'+s.id+'@'+matrixKey(s.matrix):s.w+'x'+s.d+'x'+(+s.h).toFixed(3)+'@'+(+s.x).toFixed(3)+','+(+s.y).toFixed(3)+','+(+s.z).toFixed(3);
  const pack=s=>s.kind==='part'?{kind:'part',id:s.id,color:s.color,matrix:s.matrix.slice()}:{w:s.w,d:s.d,h:s.h,x:s.x,y:s.y,z:s.z,color:s.color};
  function cleanBrick(b){
    if(!b||typeof b!=='object')return null;
    if(b.kind==='part'){
      if(typeof b.id!=='string'||!/^[a-z0-9][a-z0-9_.-]{0,39}$/i.test(b.id)||!num(b.color)||b.color<0||b.color>0xffffff||
        !Number.isInteger(b.color)||!Array.isArray(b.matrix)||b.matrix.length!==16||!b.matrix.every(v=>num(v)&&Math.abs(v)<=50000)||
        Math.abs(b.matrix[3])>1e-5||Math.abs(b.matrix[7])>1e-5||Math.abs(b.matrix[11])>1e-5||Math.abs(b.matrix[15]-1)>1e-5)return null;
      return {kind:'part',id:b.id,color:b.color|0,matrix:b.matrix.slice()};
    }
    if(![b.w,b.d,b.h,b.x,b.y,b.z,b.color].every(num))return null;
    if(b.w<1||b.w>16||b.d<1||b.d>16||b.h<=0||b.h>4||Math.abs(b.x)>5e4||Math.abs(b.z)>5e4||Math.abs(b.y)>300)return null;
    return {w:b.w,d:b.d,h:b.h,x:b.x,y:b.y,z:b.z,color:b.color|0};
  }
  function snapshotKnown(){
    const m=new Map();placedBricks.forEach(a=>a.forEach(s=>m.set(specId(s),s)));
    if(window.BrickBuilder)BrickBuilder.serialize().forEach(s=>m.set(specId(s),s));
    return m;
  }
  function remoteAdd(b){
    const id=specId(b);if(known.has(id))return;
    if(b.kind==='part'){
      const spec={kind:'part',id:b.id,color:b.color,matrix:b.matrix.slice()};known.set(id,spec);
      if(window.BrickBuilder)BrickBuilder.addRemote(spec).catch(error=>console.warn('Pièce distante impossible à charger :',error));
      return;
    }
    const spec={w:b.w,d:b.d,h:b.h,x:b.x,y:b.y,z:b.z,color:b.color,object:null},key=chunkKeyForWorld(spec.x,spec.z);
    let arr=placedBricks.get(key);if(!arr)placedBricks.set(key,arr=[]);arr.push(spec);known.set(id,spec);
  }
  function remoteRemove(b){
    const id=specId(b),s=known.get(id);if(!s)return;known.delete(id);
    if(s.kind==='part'){if(window.BrickBuilder)BrickBuilder.removeRemote(s);return;}
    placedBricks.forEach((arr,key)=>{const i=arr.indexOf(s);if(i>=0){arr.splice(i,1);if(!arr.length)placedBricks.delete(key);}});
    if(s.object)removeBrick(s.object);
  }
  let lastPV=-1,lastBV=null;
  function bricksChanged(){   // compteurs de version : on ne reconstruit les identifiants de toutes les pièces que si quelque chose a changé
    const builder=window.BrickBuilder,bv=builder?builder.version:null;
    if(builder&&typeof bv!=='number')return true;   // BrickBuilder sans compteur (BrickBuilder.version) : on scanne comme avant
    if(bv===lastBV&&placedVersion===lastPV)return false;
    lastBV=bv;lastPV=placedVersion;return true;
  }
  function scanBricks(){
    const cur=new Map();placedBricks.forEach(a=>a.forEach(s=>cur.set(specId(s),s)));
    if(window.BrickBuilder)BrickBuilder.serialize().forEach(s=>cur.set(specId(s),s));
    cur.forEach((s,id)=>{if(!known.has(id)){known.set(id,s);sendAll({t:'add',b:pack(s)});}});
    known.forEach((s,id)=>{if(!cur.has(id)){known.delete(id);sendAll({t:'rm',b:pack(s)});}});
  }
  function sendBricks(c){
    const list=[];placedBricks.forEach(a=>a.forEach(s=>list.push(pack(s))));
    if(window.BrickBuilder)BrickBuilder.serialize().forEach(s=>list.push(pack(s)));
    for(let i=0;i<list.length;i+=150)safeSend(c,{t:'bricks',list:list.slice(i,i+150)});
  }

  // ---------- monde ----------
  function applyWorld(s,list){
    applying=true;
    try{
      generateWorld(s|0);if(window.BrickBuilder)BrickBuilder.clear();known=new Map();
      (list||[]).forEach(b=>{b=cleanBrick(b);if(b)remoteAdd(b);});
      if(role==='guest'&&typeof pl!=='undefined'){pl.x+=(Math.random()-.5)*1.4;pl.z+=(Math.random()-.5)*1.4;}   // évite d'apparaître pile sur l'hôte
      if(typeof vel!=='undefined'){vel.x=vel.z=0;}
      if(typeof ST!=='undefined'&&typeof pl!=='undefined'){
        const dimensions=window.getCharacterDimensions?window.getCharacterDimensions():{offset:0};
        ST.camX=pl.x;ST.camY=pl.y+2.8+dimensions.offset;ST.camZ=pl.z;
      }
      lastSeed=seed;syncExtensionChunks(true);
    }finally{applying=false;}
  }

  // ---------- apparence (tête, peau, coiffure, casque, torse, jambes, objet tenu) ----------
  const DEFAULT_LOOK={skinColor:0xFAC80A,hairColor:0xD7BA8C,hairStyle:'none',helmetFile:'none',
    head:null,torsoFile:'76382.dat',legsFile:'73200b.dat',item:null};
  const hexOk=v=>Number.isInteger(v)&&v>=0&&v<=0xFFFFFF;
  const nameOk=(s,n)=>typeof s==='string'&&s.length<=n&&/^[\w.\-]+$/.test(s)?s:null;
  function cleanLook(l){   // données reçues du réseau : on ne garde que des noms de fichiers sûrs, qui servent à chercher dans NOS catalogues
    if(!l||typeof l!=='object')return null;
    const head=l.head&&typeof l.head==='object'&&nameOk(l.head.file,40)?{file:l.head.file,custom:!!l.head.custom}:null;
    const helmetFile=nameOk(l.helmetFile,40);
    const neckFile=nameOk(l.neckFile,40);
    const torsoFile=nameOk(l.torsoFile,40);
    return {skinColor:hexOk(l.skinColor)?l.skinColor:DEFAULT_LOOK.skinColor,hairColor:hexOk(l.hairColor)?l.hairColor:DEFAULT_LOOK.hairColor,
      hairStyle:nameOk(l.hairStyle,40)||'none',
      helmetFile:helmetFile&& (helmetFile==='none'||HELMET_MODELS.some(model=>model.file===helmetFile))?helmetFile:'none',
      neckFile:neckFile&&(neckFile==='none'||NECK_MODELS.some(model=>model.file===neckFile))?neckFile:'none',
      head,torsoFile:torsoFile&&TORSO_MODELS.some(model=>model.file===torsoFile)?torsoFile:DEFAULT_LOOK.torsoFile,
      legsFile:nameOk(l.legsFile,40)||DEFAULT_LOOK.legsFile,item:nameOk(l.item,40)};
  }
  const sRGBhex=col=>col.clone().convertLinearToSRGB().getHex();
  function myLook(){
    const ap=typeof window.getCharacterAppearance==='function'?window.getCharacterAppearance():{};
    let head=null,item=null;
    try{
      const h=HEAD_MODELS[faceI<HEAD_MODELS.length?faceI:initialHeadIndex];   // visage importé (PNG) : non transmis, tête par défaut
      if(h)head={file:h.file,custom:!!h.customHead};
      if(heldItemIndex>=0&&ITEM_MODELS[heldItemIndex])item=ITEM_MODELS[heldItemIndex].file;
    }catch(e){}
    return {
      skinColor:hexOk(ap.skinColor)?ap.skinColor:sRGBhex(headMaterial.color),
      hairColor:hexOk(ap.hairColor)?ap.hairColor:sRGBhex(hairMaterial.color),
      hairStyle:ap.helmetFile&&ap.helmetFile!=='none'?'none':
        (typeof ap.hairStyle==='string'?ap.hairStyle:(typeof selectedHairStyle==='string'?selectedHairStyle:'none')),
      helmetFile:nameOk(ap.helmetFile,40)||'none',neckFile:nameOk(ap.neckFile,40)||'none',
      head,torsoFile:nameOk(ap.torsoFile,40)||DEFAULT_LOOK.torsoFile,
      legsFile:nameOk(ap.legsFile,40)||DEFAULT_LOOK.legsFile,item
    };
  }
  let lastLookSig='';

  // ---------- avatars ----------
  function hairPosition(head){   // même calcul que snapLDrawHairToHead (figure.js), mais pour la tête de l'autre joueur
    head.updateMatrix();
    const m=(head.userData.legoConnectors||[]).filter(q=>q.type==='stud'&&q.role==='output').map(q=>({q,
      position:new THREE.Vector3(...q.position).applyMatrix4(head.matrix),
      axis:new THREE.Vector3(...q.axis).transformDirection(head.matrix)})).filter(q=>q.axis.y>.9).sort((x,y)=>y.position.y-x.position.y)[0];
    return m?m.position.clone().addScaledVector(m.axis,-m.q.depth*LDRAW_SCALE):null;
  }
  // Copie de la figurine locale, réduite à l'apparence distante : tête, coiffure ou casque, torse, jambes et objet ;
  // matériaux propres à l'avatar (couleurs de peau et de cheveux) ; jambes animées par des uniformes propres à l'avatar.
  function cloneFigure(look,assets){
    if(typeof fig==='undefined'||!fig)return null;
    const src=[];fig.traverse(o=>src.push(o));
    const root=fig.clone(true),dst=[];root.traverse(o=>dst.push(o));
    if(src.length!==dst.length)return null;
    const node=new Map(),origin=new Map();src.forEach((o,i)=>{node.set(o,dst[i]);origin.set(dst[i],o);});
    const drop=[face,backFace];
    headModels.forEach(m=>{if(m!==assets.head)drop.push(m);});
    hairGroups.forEach(g=>{if(g!==assets.hair)drop.push(g);});
    helmetGroups.forEach(g=>{if(g!==assets.helmet)drop.push(g);});
    if(typeof neckModels!=='undefined')neckModels.forEach(m=>{if(m!==assets.neck)drop.push(m);});
    heldItems.forEach(m=>{if(m!==assets.item)drop.push(m);});
    legModels.forEach(m=>{if(m!==assets.legs)drop.push(m);});
    bodyModels.forEach(rig=>{if(rig!==assets.torso)drop.push(rig.group);});
    drop.forEach(o=>{const d=node.get(o);if(d&&d.parent)d.parent.remove(d);});   // détachées : ni rendues, ni clonées, ni comptées dans la hauteur
    [assets.head,assets.hair,assets.helmet,assets.neck,assets.item,assets.legs,assets.torso&&assets.torso.group]
      .forEach(m=>{const d=m&&node.get(m);if(d)d.visible=true;});
    if(assets.neck&&assets.torso){
      const target=node.get(assets.torso.group);
      let neckCopy=node.get(assets.neck);
      if(!neckCopy)neckCopy=assets.neck.clone(true);
      if(neckCopy.parent)neckCopy.parent.remove(neckCopy);
      if(target)target.add(neckCopy);
      neckCopy.visible=true;
    }
    if((assets.hair||assets.helmet)&&assets.head){
      const pos=hairPosition(assets.head),d=node.get(assets.hair||assets.helmet);
      if(pos&&d)d.position.copy(pos);
    }
    const mats=new Map(),extra=[],legMeshes=[];
    const conv=m=>{if(!mats.has(m))mats.set(m,m.clone());return mats.get(m);};
    root.traverse(o=>{
      o.layers.set(0);                       // calque 0 seulement : ne doit jamais apparaître dans le médaillon (calque 1)
      if(!o.isMesh)return;
      const so=origin.get(o),sm=so?so.material:o.material;
      o.material=Array.isArray(sm)?sm.map(conv):conv(sm);
      if(so&&so.customDepthMaterial)legMeshes.push(o);
    });
    const flashing=typeof ST!=='undefined'&&ST.invuln>0;
    if(flashing&&typeof flashMaterials!=='undefined')mats.forEach((cl,orig)=>{const f=flashMaterials.find(q=>q.material===orig);if(f&&cl.color)cl.color.copy(f.color);});
    const skinC=lin(look.skinColor),hairC=lin(look.hairColor);
    (Array.isArray(window.characterSkinMaterials)?window.characterSkinMaterials:[headMaterial]).forEach(m=>{const cl=mats.get(m);if(cl)cl.color.copy(skinC);});
    const hm=mats.get(hairMaterial);if(hm)hm.color.copy(hairC);
    const uAL={value:0},uAR={value:0},legOffset=assets.legs?assets.legs.userData.legAnimationOffset||0:0,
      uLegMin={value:1.1+legOffset},uLegMax={value:1.7+legOffset},uLegPivot={value:1.45+legOffset},
      patch=(sh,norm)=>{
        legPatch(sh,norm);sh.uniforms.uAL=uAL;sh.uniforms.uAR=uAR;
        sh.uniforms.uLegMin=uLegMin;sh.uniforms.uLegMax=uLegMax;sh.uniforms.uLegPivot=uLegPivot;
      };
    const hips=mats.get(hipsMat);if(hips)hips.onBeforeCompile=sh=>patch(sh,true);
    if(legMeshes.length){
      const dm=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});dm.onBeforeCompile=sh=>patch(sh,false);
      legMeshes.forEach(o=>{o.customDepthMaterial=dm;});extra.push(dm);   // l'ombre des jambes suit aussi l'animation
    }
    const A=(assets.torso?assets.torso.arms:(typeof arms!=='undefined'?arms:[])).map(o=>node.get(o)).filter(Boolean);
    if(assets.item&&assets.torso){
      const itemObject=node.get(assets.item),hand=node.get(assets.torso.hands[0]);
      if(itemObject&&hand&&itemObject.parent!==hand){
        const grip=(hand.userData.legoConnectors||[]).find(connector=>
          connector.type==='clip'&&connector.role==='input');
        const match=grip&&BrickConnectors.findCompatible([grip],itemObject.userData.legoConnectors||[]);
        if(!match)throw new Error('Aucun raccord distant entre la main et l’objet tenu.');
        if(itemObject.parent)itemObject.parent.remove(itemObject);
        hand.add(itemObject);
        BrickConnectors.connect(hand,match.parent,itemObject,match.child);
      }
    }
    root.position.set(0,assets.legs?assets.legs.userData.characterYOffset||0:0,0);root.rotation.set(0,0,0);root.scale.set(1,1,1);root.visible=true;
    A.forEach(o=>o.rotation.set(0,0,0));
    let top=4.6;try{const bx=new THREE.Box3().setFromObject(root);if(isFinite(bx.max.y)&&bx.max.y>1&&bx.max.y<20)top=bx.max.y;}catch(e){}
    return {root,upper:node.get(upperBody),arms:A,uAL,uAR,top,mats:[...mats.values(),...extra]};
  }
  function makeAvatar(p){
    const col='hsl('+hue(p.id)+' 85% 64%)',g=new THREE.Group();g.rotation.order='YXZ';scene.add(g);
    const tag=document.createElement('div');tag.className='net-tag';tag.textContent=p.name;tag.style.color=col;tagsEl.appendChild(tag);
    return {g,root:null,arms:[],uAL:null,uAR:null,top:4.6,mats:[],tag,lookReq:0,
      tx:0,ty:0,tz:0,tr:0,air:false,dead:false,init:false,hv:0,phase:0,airK:0};
  }
  function makeBrickFallback(p){
    const root=new THREE.Group();
    const plastic=(hex)=>new THREE.MeshPhysicalMaterial({
      color:lin(hex),roughness:.5,clearcoat:.22,clearcoatRoughness:.28,envMapIntensity:.3
    });
    const skin=plastic(p.look&&p.look.skinColor!=null?p.look.skinColor:0xFAC80A);
    const torso=plastic(0x1E5AA8);
    const leg=plastic(0x1E5AA8);
    const mats=[skin,torso,leg];

    const legGeo=new THREE.BoxGeometry(.95,1.7,.95);
    [-.5,.5].forEach(x=>{
      const mesh=new THREE.Mesh(legGeo,leg);
      mesh.position.set(x,.85,0);mesh.castShadow=mesh.receiveShadow=true;root.add(mesh);
    });

    const torsoMesh=new THREE.Mesh(new THREE.BoxGeometry(2,1.75,1.15),torso);
    torsoMesh.position.y=2.625;torsoMesh.castShadow=torsoMesh.receiveShadow=true;root.add(torsoMesh);

    const arms=[];
    [-1,1].forEach(side=>{
      const pivot=new THREE.Group();
      pivot.position.set(side*1.25,3.32,0);pivot.rotation.order='XYZ';root.add(pivot);
      const arm=new THREE.Mesh(new THREE.BoxGeometry(.5,1.45,.75),torso);
      arm.position.y=-.725;arm.castShadow=arm.receiveShadow=true;pivot.add(arm);
      const hand=new THREE.Mesh(new THREE.SphereGeometry(.28,14,10),skin);
      hand.position.set(0,-1.35,.04);hand.scale.y=1.05;hand.castShadow=true;pivot.add(hand);
      arms.push(pivot);
    });

    const head=new THREE.Mesh(new THREE.CylinderGeometry(.68,.68,.85,36),skin);
    head.position.y=4.075;head.castShadow=head.receiveShadow=true;root.add(head);
    const stud=new THREE.Mesh(new THREE.CylinderGeometry(.3,.3,.17,20),skin);
    stud.position.y=4.585;stud.castShadow=true;root.add(stud);

    return {root,arms,uAL:null,uAR:null,top:4.9,mats};
  }
  function disposeBody(a){
    if(a.root)a.g.remove(a.root);
    a.mats.forEach(m=>{try{m.dispose();}catch(e){}});
    a.root=null;a.mats=[];a.arms=[];a.uAL=a.uAR=null;
  }
  function disposeAvatar(a){
    if(!a)return;a.lookReq++;scene.remove(a.g);disposeBody(a);a.tag.remove();
  }
  // (Re)construit le corps d'un joueur d'après son apparence, puis copie les modèles chargés dans la figurine.
  async function applyLook(p){
    const a=p.av;if(!a)return;
    const req=++a.lookReq,look=p.look||DEFAULT_LOOK;let part=null;
    try{
      await characterModelsPromise;
      let hi=look.head?HEAD_MODELS.findIndex(h=>h.file===look.head.file&&!!h.customHead===look.head.custom):-1;
      if(hi<0)hi=initialHeadIndex;
      const head=HEAD_MODELS.length?await loadHeadModel(hi):null;
      const torso=typeof window.loadCharacterTorso==='function'?await window.loadCharacterTorso(look.torsoFile):null;
      const legs=typeof window.loadCharacterLegModel==='function'?await window.loadCharacterLegModel(look.legsFile):null;
      const integrated=!!(HEAD_MODELS[hi]&&HEAD_MODELS[hi].customHead);
      const helmet=look.helmetFile!=='none'&&typeof window.loadCharacterHelmet==='function'?
        await window.loadCharacterHelmet(look.helmetFile):null;
      const hair=!helmet&&!integrated&&look.hairStyle!=='none'?await window.loadCharacterHair(look.hairStyle):null;
      const ii=look.item?ITEM_MODELS.findIndex(q=>q.file===look.item):-1;
      const item=ii>=0?await loadHeldItem(ii):null;
      if(p.av!==a||req!==a.lookReq)return;   // joueur parti ou apparence plus récente entre-temps
      const legoHead=head||headModels.get(initialHeadIndex)||null;
      const legoTorso=torso||bodyModels.get(0)||null;
      const legoLegs=legs||legModels.get(0)||null;
      if(legoHead||legoTorso||legoLegs){
        part=cloneFigure(look,{
          head:legoHead,hair,helmet,neck,item,
          torso:legoTorso,legs:legoLegs
        });
      }
    }catch(e){console.warn('[Multijoueur] apparence de '+p.name+' :',e);}
    if(p.av!==a||req!==a.lookReq)return;
    if(!part)part=makeBrickFallback(p);
    disposeBody(a);
    a.root=part.root;a.arms=part.arms;a.uAL=part.uAL;a.uAR=part.uAR;a.top=part.top;a.mats=part.mats;a.g.add(a.root);
  }
  window.createNpcFigure=async appearance=>{
    await characterModelsPromise;
    const look=Object.assign({},myLook(),appearance||{});
    let hi=look.head?HEAD_MODELS.findIndex(h=>h.file===look.head.file&&!!h.customHead===!!look.head.custom):-1;
    if(hi<0)hi=initialHeadIndex;
    const head=HEAD_MODELS.length?await loadHeadModel(hi):null;
    const torso=typeof window.loadCharacterTorso==='function'?await window.loadCharacterTorso(look.torsoFile):null;
    const legs=typeof window.loadCharacterLegModel==='function'?await window.loadCharacterLegModel(look.legsFile):null;
    const integrated=!!(HEAD_MODELS[hi]&&HEAD_MODELS[hi].customHead);
    const helmet=look.helmetFile!=='none'&&typeof window.loadCharacterHelmet==='function'?
      await window.loadCharacterHelmet(look.helmetFile):null;
    const hair=!helmet&&!integrated&&look.hairStyle!=='none'?await window.loadCharacterHair(look.hairStyle):null;
    const neck=look.neckFile!=='none'&&typeof window.loadCharacterNeck==='function'?
      await window.loadCharacterNeck(look.neckFile):null;
    const ii=look.item?ITEM_MODELS.findIndex(item=>item.file===look.item):-1;
    const item=ii>=0?await loadHeldItem(ii):null;
    const part=cloneFigure(look,{
      head:head||headModels.get(initialHeadIndex)||null,hair,helmet,neck,item,
      torso:torso||bodyModels.get(0)||null,legs:legs||legModels.get(0)||null
    });
    if(!part)throw new Error('Impossible de créer la figurine LEGO du PNJ.');
    return part;
  };
  function addPlayer(id,name,look){
    if(!id||id===myId)return null;if(players.has(id))return players.get(id);
    const p={id,name:cleanName(name)||'Joueur',look:cleanLook(look),av:null};p.av=makeAvatar(p);players.set(id,p);applyLook(p);return p;
  }
  function setLook(p,look){
    const l=cleanLook(look);if(!l||JSON.stringify(l)===JSON.stringify(p.look))return;
    p.look=l;applyLook(p);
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
      if(a.uAL){a.uAL.value=(sw*(1-A)-.6*A)*.62;a.uAR.value=(-sw*(1-A)+.4*A)*.62;}   // jambes (même facteur que app.js)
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
      if(a.tagV!==vis){a.tagV=vis;a.tag.style.display=vis?'':'none';}
      if(vis){const t='translate('+((tmp.x*.5+.5)*w).toFixed(1)+'px,'+((-tmp.y*.5+.5)*h).toFixed(1)+'px) translate(-50%,-100%)';if(a.tagT!==t){a.tagT=t;a.tag.style.transform=t;}}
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
      case 'look':{const p=players.get(id);if(p)setLook(p,m.look);return true;}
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
      const name=cleanName(m.name)||'Joueur',look=cleanLook(m.look),list=[{id:hostId,name:myName,look:myLook()}];
      players.forEach(p=>list.push({id:p.id,name:p.name,look:p.look}));
      safeSend(c,{t:'welcome',seed:seed,players:list});sendBricks(c);
      conns.set(id,c);broadcast({t:'join',id,name,look},id);
      addPlayer(id,name,look);toast(name+' a rejoint la partie');updateUI();return;
    }
    if(!players.has(id))return;
    if(applyMsg(m,id))broadcast(Object.assign({},m,{id}),id);   // l'hôte relaie aux autres invités
  }
  function onGuestData(m){
    if(!m||typeof m!=='object')return;
    switch(m.t){
      case 'welcome':{
        welcomed=true;clearTimeout(joinTimer);connecting=false;role='guest';
        (Array.isArray(m.players)?m.players:[]).forEach(q=>{if(q&&typeof q.id==='string')addPlayer(q.id,q.name,q.look);});
        applyWorld(Number.isInteger(m.seed)?m.seed:0,[]);
        const h=players.get(hostId);toast('Connecté'+(h?' à la partie de '+h.name:'')+' !');updateUI();return;}
      case 'bricks':if(Array.isArray(m.list)){m.list.forEach(b=>{b=cleanBrick(b);if(b)remoteAdd(b);});needSync=true;}return;
      case 'join':if(typeof m.id==='string'){const p=addPlayer(m.id,m.name,m.look);if(p)toast(p.name+' a rejoint la partie');updateUI();}return;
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
      loadPeer().then(attempt,()=>{connecting=false;toast(PEER_FAIL);resolve(false);});
    });
  }
  function joinRoom(raw){
    const c=normalizeCode(raw);
    if(!c){toast('Colle le lien d’invitation ou le code à 6 caractères de ton ami.');return;}
    if(!window.Peer){toast('Connexion à la partie '+c+'…',15000);loadPeer().then(()=>joinRoom(raw),()=>toast(PEER_FAIL));return;}
    if(role||peer)leave(true);
    connecting=true;welcomed=false;toast('Connexion à la partie '+c+'…',15000);updateUI();
    const p=new Peer(undefined,PEER_OPTS);peer=p;
    joinTimer=setTimeout(()=>{if(!welcomed){toast('Impossible de se connecter à la partie '+c+' (hôte absent ou réseau bloqué).');leave(true);}},JOIN_TIMEOUT);
    p.on('open',id=>{
      myId=id;hostId=PREFIX+c;code=c;
      const conn=p.connect(PREFIX+c,{reliable:true});
      conn.on('open',()=>{hostConn=conn;safeSend(conn,{t:'hi',name:myName,look:myLook()});});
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
    code='';hostId='';myId='';known=new Map();lastLookSig='';lastPV=-1;lastBV=null;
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
    ['buildPanel','settingsPanel','charPanel'].forEach(id=>{const el=$(id);if(el)el.hidden=true;});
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
    scanT+=dt*1000;
    if(scanT>=SCAN_MS){
      scanT=0;if(bricksChanged())scanBricks();
      try{const look=myLook(),sig=JSON.stringify(look);if(sig!==lastLookSig){lastLookSig=sig;sendAll({t:'look',look});}}   // apparence modifiée : on prévient les autres
      catch(e){}
    }
    updateAvatars(dt);updateTags();
  })(last);

  updateUI();
  // lien d'invitation ouvert : on rejoint automatiquement
  const auto=location.search.match(/[?&]join=([A-Za-z0-9]+)/);
  if(auto)setTimeout(()=>joinRoom(auto[1]),700);
})();
