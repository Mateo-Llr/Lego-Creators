// ==========================================================================
// Menu développeur « Jonctions » : montre ce que le jeu considère comme jonctions (connecteurs) sur chaque pièce,
// dit pourquoi deux pièces ne s'emboîtent pas, et explique en direct le dernier refus de pose.
//
//   Ouvrir / fermer : bouton 🔧 de la barre (mode construction), ou Alt+J, ou BrickDebug.toggle() dans la console.
//   Marqueurs 3D (visibles à travers les pièces) :
//     vert    = tenon / pion       (stud,   sortant)    disque plein
//     orange  = creux / trou       (socket, entrant)    anneau
//     cyan    = axe                (bar,    sortant)    disque plein
//     magenta = pince              (clip,   entrant)    anneau
//     flèche  = axe du connecteur (sens de sortie) ; trait fin vers l'intérieur = profondeur d'emboîtement.
//
// À charger APRÈS app.js et part-builder.js (après build-menu.js). Dépend de : THREE, scene, cam, pl, color, COLORS,
// BrickBuilder, BrickConnectors. N'ajoute aucune ressource : tout le panneau est créé ici.
// ==========================================================================
(()=>{
  'use strict';
  if(typeof THREE==='undefined'||typeof scene==='undefined'||!window.BrickBuilder||!window.BrickConnectors){
    console.warn('[Jonctions] dépendances manquantes : charger connector-debug.js après part-builder.js et app.js.');return;
  }
  const SCALE=typeof LDRAW_SCALE!=='undefined'?LDRAW_SCALE:.05;
  const TYPE_COLOR={stud:0x3ddc84,socket:0xff9f1a,bar:0x35c7ff,clip:0xff4fd8,wpin:0xffe347,whole:0xa66bff};
  const TYPE_LABEL={stud:'tenon / pion',socket:'creux / trou',bar:'axe',clip:'pince',wpin:'pion de roue',whole:'trou de roue'};
  const hex=n=>'#'+n.toString(16).padStart(6,'0');
  // `color`, `pl`, `build` sont des variables globales de script (let / var), pas des propriétés de window.
  const curColor=()=>typeof color!=='undefined'&&typeof COLORS!=='undefined'?COLORS[color]:0xcccccc;
  const player=()=>typeof pl!=='undefined'&&pl?pl:{x:0,z:0};
  const el=(tag,cls,parent,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;if(parent)parent.appendChild(n);return n;};

  const state={open:false,ghost:true,placed:false,numbers:false,types:{stud:true,socket:true,bar:true,clip:true,wpin:true,whole:true},
    partA:'',partB:'',info:new Map(),inspector:null,highlight:null};

  // ---------- marqueurs 3D ----------
  const disc=new THREE.CircleGeometry(1,24),ring=new THREE.RingGeometry(.72,1,24),dot=new THREE.SphereGeometry(.05,10,8),
        cone=new THREE.ConeGeometry(.07,.18,10).rotateX(Math.PI/2),halo=new THREE.RingGeometry(1.25,1.5,24);
  const materials=new Map();
  function material(type,kind){
    const key=type+'/'+kind;let m=materials.get(key);
    if(!m){
      m=kind==='line'?new THREE.LineBasicMaterial({color:TYPE_COLOR[type],transparent:true,opacity:.95,depthTest:false,depthWrite:false})
        :new THREE.MeshBasicMaterial({color:kind==='halo'?0xffffff:TYPE_COLOR[type],transparent:true,opacity:kind==='halo'?.95:.8,side:THREE.DoubleSide,depthTest:false,depthWrite:false});
      m.userData.shared=true;materials.set(key,m);
    }
    return m;
  }
  const mark=o=>{o.userData.debugMarker=true;o.raycast=()=>{};o.renderOrder=999;o.castShadow=false;o.receiveShadow=false;return o;};   // jamais visés par la souris
  const spriteMaterials=new Map();
  function numberSprite(text){
    let m=spriteMaterials.get(text);
    if(!m){
      const c=document.createElement('canvas');c.width=64;c.height=32;const g=c.getContext('2d');
      g.font='bold 24px sans-serif';g.textAlign='center';g.textBaseline='middle';g.lineWidth=5;g.strokeStyle='#000';g.fillStyle='#fff';
      g.strokeText(text,32,17);g.fillText(text,32,17);
      m=new THREE.SpriteMaterial({map:new THREE.CanvasTexture(c),transparent:true,depthTest:false,depthWrite:false});
      spriteMaterials.set(text,m);
    }
    const s=mark(new THREE.Sprite(m));s.scale.set(.34,.17,1);return s;
  }
  const Z=new THREE.Vector3(0,0,1);
  function buildMarkers(object){
    const root=new THREE.Group();root.userData.debugMarker=true;root.name='ConnectorDebug';
    (object.userData.partConnectors||[]).forEach((c,index)=>{
      const g=new THREE.Group();g.userData.debugMarker=true;g.userData.index=index;g.userData.type=c.type;
      g.position.fromArray(c.position);
      const axis=new THREE.Vector3(...c.axis).normalize();
      g.quaternion.setFromUnitVectors(Z,axis);
      const r=Math.max(.04,c.radius),output=c.role==='output';
      const face=mark(new THREE.Mesh(output?disc:ring,material(c.type,'fill')));face.scale.setScalar(r);g.add(face);
      g.add(mark(new THREE.Mesh(dot,material(c.type,'fill'))));
      const depth=Math.max(0,c.depth||0);
      const line=mark(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0,0,0),new THREE.Vector3(0,0,.5),new THREE.Vector3(0,0,0),new THREE.Vector3(0,0,-depth)]),material(c.type,'line')));
      g.add(line);
      const tip=mark(new THREE.Mesh(cone,material(c.type,'fill')));tip.position.z=.5;g.add(tip);
      const h=mark(new THREE.Mesh(halo,material(c.type,'halo')));h.scale.setScalar(r);h.visible=false;h.name='halo';g.add(h);
      if(state.numbers){const s=numberSprite(String(index));s.position.set(0,0,.72);s.name='number';g.add(s);}
      root.add(g);
    });
    object.add(root);object.userData.debugOverlay=root;
    return root;
  }
  function removeMarkers(object){
    const root=object&&object.userData.debugOverlay;
    if(!root)return;
    root.traverse(n=>{if(n.isLineSegments&&n.geometry)n.geometry.dispose();});   // géométries de ligne propres à chaque marqueur ; le reste est partagé
    if(root.parent)root.parent.remove(root);
    object.userData.debugOverlay=null;
  }
  function applyFilters(object){
    const root=object&&object.userData.debugOverlay;
    if(!root)return;
    root.children.forEach(g=>{
      g.visible=!!state.types[g.userData.type];
      const on=state.highlight&&state.highlight.object===object&&state.highlight.index===g.userData.index;
      const h=g.getObjectByName('halo');if(h)h.visible=!!on;
      g.scale.setScalar(on?1.6:1);
    });
  }
  function ensure(object,wanted){
    if(!object)return;
    if(wanted&&!object.userData.debugOverlay)buildMarkers(object);
    else if(!wanted&&object.userData.debugOverlay)removeMarkers(object);
    if(wanted)applyFilters(object);
  }
  function refreshAll(){            // numéros / filtres modifiés : on reconstruit
    const all=new Set([BrickBuilder.getGhost(),state.inspector,...inspected,...BrickBuilder.getPlacedObjects()]);
    all.forEach(o=>{if(o&&o.userData.debugOverlay){removeMarkers(o);}});
    sync(true);
  }

  // ---------- synchronisation (chaque image tant que le menu est ouvert, avec le fantôme ; pièces posées : à intervalle) ----------
  const inspected=new Set();       // objets d'inspection (toujours marqués)
  let lastPlacedSync=0;
  function sync(force){
    const ghost=BrickBuilder.getGhost();
    ensure(ghost,state.open&&state.ghost);
    inspected.forEach(o=>ensure(o,state.open));
    const now=performance.now();
    if(force||now-lastPlacedSync>400){
      lastPlacedSync=now;
      const placed=BrickBuilder.getPlacedObjects();
      if(state.open&&state.placed){
        // Au plus 30 pièces, les plus proches du joueur : une base de 200 connecteurs × des centaines de pièces ferait ramer.
        const px=player().x,pz=player().z;
        const near=placed.map(o=>({o,d:Math.hypot(o.position.x-px,o.position.z-pz)})).sort((a,b)=>a.d-b.d).slice(0,30);
        const keep=new Set(near.map(e=>e.o));
        placed.forEach(o=>ensure(o,keep.has(o)));
      }else placed.forEach(o=>{if(o.userData.debugOverlay)removeMarkers(o);});
    }
  }
  let raf=0;
  function loop(){raf=0;if(!state.open)return;try{sync(false);}catch(e){console.warn('[Jonctions]',e);}raf=requestAnimationFrame(loop);}

  // ---------- panneau ----------
  const panel=el('section','',document.body);panel.id='connDebug';panel.setAttribute('aria-label','Jonctions des pièces (développeur)');panel.hidden=true;
  const head=el('div','cd-head',panel);
  el('strong','',head,'🔧 Jonctions (dev)');
  const closeBtn=el('button','cd-x',head,'✕');closeBtn.type='button';closeBtn.title='Fermer (Alt+J)';
  const body=el('div','cd-body',panel);

  function check(parent,label,value,onChange,color){
    const l=el('label','cd-check',parent);const i=el('input','',l);i.type='checkbox';i.checked=value;
    const s=el('span','',l,label);if(color)s.style.setProperty('--c',color);
    i.onchange=()=>onChange(i.checked);return i;
  }
  function section(title){const s=el('div','cd-sec',body);el('h3','',s,title);return s;}

  // 1. affichage
  const secShow=section('Affichage 3D');
  const checks=el('div','cd-checks',secShow);
  check(checks,'Fantôme (pièce en main)',state.ghost,v=>{state.ghost=v;sync(true);});
  check(checks,'Pièces posées proches',state.placed,v=>{state.placed=v;sync(true);});
  check(checks,'Numéros',state.numbers,v=>{state.numbers=v;refreshAll();});
  const types=el('div','cd-checks',secShow);
  Object.keys(TYPE_COLOR).forEach(t=>check(types,TYPE_LABEL[t],true,v=>{state.types[t]=v;sync(true);},hex(TYPE_COLOR[t])));
  el('p','cd-note',secShow,'Disque plein = sortant (tenon, axe) · anneau = entrant (creux, pince). La flèche donne le sens, le trait fin la profondeur d’emboîtement.');

  // 2. pourquoi (live)
  const secLive=section('Pourquoi ça ne se pose pas ? (en direct)');
  const live=el('div','cd-live',secLive);

  // 3. inspecteur d'une pièce
  const secPart=section('Inspecter une pièce');
  const selA=el('select','cd-select',secPart);selA.setAttribute('aria-label','Pièce à inspecter');
  const rowBtn=el('div','cd-row',secPart);
  const btnInspect=el('button','cd-btn',rowBtn,'Poser un exemplaire devant moi');btnInspect.type='button';
  const btnClear=el('button','cd-btn',rowBtn,'Retirer');btnClear.type='button';
  const btnCopy=el('button','cd-btn',rowBtn,'Copier (JSON)');btnCopy.type='button';
  const infoA=el('div','cd-info',secPart);
  const tableA=el('div','cd-table',secPart);

  // 4. comparaison de deux pièces
  const secCmp=section('Deux pièces : peuvent-elles s’emboîter ?');
  const selB1=el('select','cd-select',secCmp),selB2=el('select','cd-select',secCmp);
  selB1.setAttribute('aria-label','Pièce A (reçoit)');selB2.setAttribute('aria-label','Pièce B (se branche)');
  const btnCmp=el('button','cd-btn cd-wide',secCmp,'Comparer A ← B');btnCmp.type='button';
  const cmpOut=el('div','cd-info',secCmp);

  // ---------- données ----------
  async function infoOf(id){
    if(state.info.has(id))return state.info.get(id);
    const info=await BrickBuilder.getPartInfo(id);state.info.set(id,info);return info;
  }
  const axisLabel=a=>{
    const v=a.map(x=>Math.abs(x)<1e-3?0:x),i=v.findIndex(x=>Math.abs(x)>.95);
    if(i>=0)return (v[i]>0?'+':'−')+'XYZ'[i];
    return '('+a.map(x=>x.toFixed(2)).join(',')+')';
  };
  const origin=c=>/^catalog-/.test(c.name)?'catalogue':/^(pin|hole)-/.test(c.name)?'cylindre':/^socket-build/.test(c.name)?'grille':/^stud-interior/.test(c.name)?'intérieur':/^bar-grip/.test(c.name)?'!HELP':'plan';
  const fmt=v=>(+v).toFixed(2);

  function summarize(info){
    const out={};
    info.connectors.forEach(c=>{
      const key=TYPE_LABEL[c.type]+' ('+(c.role==='output'?'sortant':'entrant')+') '+axisLabel(c.axis)+' r='+fmt(c.radius/SCALE)+' LDU';
      out[key]=(out[key]||0)+1;
    });
    return out;
  }

  function renderTable(info,object){
    tableA.textContent='';
    const t=el('table','',tableA);
    const h=el('tr','',t);['#','type','axe','position (tenons)','r (LDU)','prof. (LDU)','origine'].forEach(x=>el('th','',h,x));
    info.connectors.forEach((c,i)=>{
      if(!state.types[c.type])return;
      const r=el('tr','',t);
      el('td','',r,String(i));
      const td=el('td','',r);const dotEl=el('span','cd-dot',td);dotEl.style.background=hex(TYPE_COLOR[c.type]);dotEl.classList.toggle('ring',c.role==='input');
      td.append(' '+TYPE_LABEL[c.type]);
      el('td','',r,axisLabel(c.axis));
      el('td','',r,c.position.map(fmt).join(' · '));
      el('td','',r,fmt(c.radius/SCALE));
      el('td','',r,fmt((c.depth||0)/SCALE));
      el('td','',r,origin(c));
      r.onmouseenter=()=>{state.highlight=object?{object,index:i}:null;if(object)applyFilters(object);};
      r.onmouseleave=()=>{state.highlight=null;if(object)applyFilters(object);};
    });
  }

  async function showInfo(id,object){
    infoA.textContent='Chargement…';tableA.textContent='';
    try{
      const info=await infoOf(id);
      infoA.textContent='';
      el('strong','',infoA,info.name+' ('+id+') — '+info.connectors.length+' jonctions · '+info.boxes.length+' boîtes de collision');
      const ul=el('ul','',infoA);
      Object.entries(summarize(info)).sort().forEach(([k,n])=>el('li','',ul,n+' × '+k));
      if(info.declared&&info.declared.length)el('p','cd-note',infoA,info.declared.length+' connecteur(s) déclaré(s) dans catalog.json (mode « '+info.connectorMode+' »).');
      else el('p','cd-note',infoA,'Aucun connecteur déclaré dans catalog.json : tout vient de la détection automatique.');
      renderTable(info,object||null);
    }catch(error){infoA.textContent='Impossible de charger '+id+' : '+(error&&error.message||error);}
  }

  async function spawnInspector(id){
    removeInspector();
    const object=await BrickBuilder.previewObject(id,curColor());
    const dir=new THREE.Vector3();cam.getWorldDirection(dir);dir.y=0;if(dir.lengthSq()<1e-6)dir.set(0,0,-1);dir.normalize();
    const x=player().x+dir.x*7,z=player().z+dir.z*7;
    const ground=typeof BrickBuilder.getStaticGroundHeight==='function'?BrickBuilder.getStaticGroundHeight(x,100,z):0;
    object.userData.partPlacement=false;object.userData.debugInspector=true;
    object.position.set(x,ground,z);
    scene.add(object);object.updateMatrixWorld(true);
    // pose la pièce sur le sol, quelle que soit son orientation d'origine
    const box=new THREE.Box3();(object.userData.partBoxes||[]).forEach(b=>box.union(new THREE.Box3(new THREE.Vector3(...b.min),new THREE.Vector3(...b.max)).applyMatrix4(object.matrixWorld)));
    if(!box.isEmpty())object.position.y+=ground+.3-box.min.y;
    object.updateMatrixWorld(true);
    state.inspector=object;inspected.add(object);ensure(object,true);
    return object;
  }
  function removeInspector(){
    [...inspected].forEach(o=>{removeMarkers(o);if(o.parent)o.parent.remove(o);o.traverse(n=>{if(n.isMesh&&n.material)(Array.isArray(n.material)?n.material:[n.material]).forEach(m=>m.dispose());});});
    inspected.clear();state.inspector=null;state.highlight=null;
  }

  btnInspect.onclick=async()=>{
    const id=selA.value;if(!id)return;
    try{const object=await spawnInspector(id);await showInfo(id,object);}catch(e){infoA.textContent='Erreur : '+(e&&e.message||e);}
  };
  btnClear.onclick=()=>{removeInspector();tableA.textContent='';infoA.textContent='';};
  btnCopy.onclick=async()=>{
    const id=selA.value;if(!id)return;
    const info=await infoOf(id);
    const data={id,name:info.name,declared:info.declared,connectorMode:info.connectorMode,connectors:info.connectors.map((c,i)=>({i,name:c.name,type:c.type,role:c.role,
      axis:c.axis.map(v=>+v.toFixed(3)),position_tenons:c.position.map(v=>+v.toFixed(3)),radius_ldu:+(c.radius/SCALE).toFixed(2),depth_ldu:+((c.depth||0)/SCALE).toFixed(2)})),report:BrickBuilder.getDebugReport()};
    const text=JSON.stringify(data,null,1);
    try{await navigator.clipboard.writeText(text);btnCopy.textContent='Copié ✔';setTimeout(()=>btnCopy.textContent='Copier (JSON)',1400);}
    catch(_){console.log(text);btnCopy.textContent='Voir la console';}
  };
  selA.onchange=()=>{state.partA=selA.value;showInfo(selA.value,state.inspector&&state.inspector.userData.partId===selA.value?state.inspector:null);};

  // ---------- comparaison ----------
  const family=c=>TYPE_LABEL[c.type]+' '+(c.role==='output'?'sortant':'entrant')+' '+axisLabel(c.axis)+' r'+fmt(c.radius/SCALE);
  async function compare(){
    cmpOut.textContent='Analyse…';
    try{
      const [A,B]=await Promise.all([infoOf(selB1.value),infoOf(selB2.value)]);
      cmpOut.textContent='';
      el('strong','',cmpOut,'A = '+A.name+' · B = '+B.name);
      const pairs=new Map();let total=0;
      A.connectors.forEach((a,ia)=>B.connectors.forEach((b,ib)=>{
        if(!BrickConnectors.canConnect(a,b))return;
        total++;
        const key=family(a)+'  ←  '+family(b);
        let p=pairs.get(key);if(!p){p={n:0,ia,ib};pairs.set(key,p);}p.n++;
      }));
      el('p','',cmpOut,total?total+' couple(s) de jonctions compatibles, en '+pairs.size+' famille(s) :':'Aucun couple de jonctions compatibles.');
      const ul=el('ul','cd-pairs',cmpOut);
      [...pairs.entries()].sort((x,y)=>y[1].n-x[1].n).slice(0,24).forEach(([key,p])=>{
        const li=el('li','',ul);el('span','',li,p.n+' × '+key+' ');
        const b=el('button','cd-mini',li,'Voir');b.type='button';
        b.onclick=()=>showPair(A,B,p.ia,p.ib);
      });
      // Explications : pour chaque jonction de B, de quoi A aurait besoin.
      const lack=new Map();
      B.connectors.forEach(b=>{
        if(A.connectors.some(a=>BrickConnectors.canConnect(a,b)))return;
        const need={stud:'socket',socket:'stud',bar:'clip',clip:'bar',wpin:'whole',whole:'wpin'}[b.type],role=b.role==='output'?'entrant':'sortant';
        const key='B a un(e) '+family(b)+' → A n’a aucun(e) '+TYPE_LABEL[need]+' '+role+' de rayon ≈ '+fmt(b.radius/SCALE)+' LDU';
        lack.set(key,(lack.get(key)||0)+1);
      });
      if(lack.size){el('p','cd-warn',cmpOut,'Jonctions de B sans équivalent chez A :');const l2=el('ul','',cmpOut);lack.forEach((n,k)=>el('li','',l2,n+' × '+k));}
      const unmatchedA=new Map();
      A.connectors.forEach(a=>{
        if(B.connectors.some(b=>BrickConnectors.canConnect(a,b)))return;
        const k=family(a);unmatchedA.set(k,(unmatchedA.get(k)||0)+1);
      });
      if(unmatchedA.size){el('p','cd-note',cmpOut,'Jonctions de A que B ne peut pas utiliser :');const l3=el('ul','',cmpOut);unmatchedA.forEach((n,k)=>el('li','',l3,n+' × '+k));}
      el('p','cd-note',cmpOut,'Le jeu ne relie que des jonctions de sens opposés : l’axe d’un tenon doit faire face à l’axe du creux (le sens est donné par la flèche).');
    }catch(error){cmpOut.textContent='Erreur : '+(error&&error.message||error);}
  }
  btnCmp.onclick=compare;

  // « Voir » : assemble A et B dans l'inspecteur exactement comme chooseCandidate() le ferait (BrickConnectors.connect).
  async function showPair(A,B,ia,ib){
    try{
      const a=await spawnInspector(A.id);
      const b=await BrickBuilder.previewObject(B.id,curColor());
      b.userData.partPlacement=false;b.userData.debugInspector=true;scene.add(b);
      BrickConnectors.connect(a,a.userData.partConnectors[ia],b,b.userData.partConnectors[ib],0);
      b.updateMatrixWorld(true);
      inspected.add(b);ensure(b,true);
      state.inspector=a;
      cmpOut.insertAdjacentHTML('beforeend','<p class="cd-note">Assemblage affiché devant le joueur (jonctions de A et de B visibles). Il n’est pas posé dans le monde.</p>');
    }catch(error){cmpOut.insertAdjacentHTML('beforeend','<p class="cd-warn">'+String(error&&error.message||error)+'</p>');}
  }

  // ---------- rapport en direct ----------
  const REASON={
    'joueur':'le joueur occupe la place',
    'relief':'le relief (terrain) gêne',
    'relief trop haut':'le relief est trop haut sous la pièce',
    'tenon du terrain':'un tenon du terrain traverse la pièce',
    'brique du monde':'une brique du décor (maison, arbre…) gêne',
    'pièce posée':'une pièce déjà posée gêne',
    'collision':'un obstacle gêne'
  };
  function renderLive(){
    live.textContent='';
    if(typeof build!=='undefined'&&!build){el('p','cd-note',live,'Passe en mode Construction (B) et vise le monde : le bilan s’affiche ici.');return;}
    const r=BrickBuilder.getDebugReport();
    if(!r){el('p','cd-note',live,'Aucune visée pour l’instant.');return;}
    const badge={ok:['ok','✔ Posable (emboîtement trouvé)'],free:['free','◻ Posable à plat, sans emboîtement'],blocked:['blocked','◼ Emboîtement possible mais gêné — fantôme foncé'],none:['none','✖ Aucune pose possible ici']}[r.result]||['none',r.result];
    el('div','cd-badge '+badge[0],live,badge[1]);
    if(r.reason)el('p','',live,'Cause : '+(REASON[r.reason]||r.reason));
    el('p','cd-note',live,'Cible : '+r.targetKind+' · jonctions de la pièce en main : '+r.childConnectors+' · jonctions visées : '+r.parents+' · compatibles : '+r.compatibleParents+' · poses essayées : '+r.poses);
    if(!r.compatibleParents&&r.targetKind==='part')el('p','cd-warn',live,'Aucune jonction compatible sur la face visée : voir « Deux pièces » ci-dessous, ou survole la bonne face.');
    r.notes.forEach(n=>el('p','cd-note',live,n));
    if(r.tried.length){const ul=el('ul','',live);r.tried.slice(0,8).forEach(t=>el('li','',ul,t.parent+' ↔ '+t.child+' : '+t.reason));}
  }
  let timer=0;
  function startTimer(){clearInterval(timer);timer=setInterval(()=>{if(state.open)renderLive();},250);}

  // ---------- ouverture / fermeture ----------
  function fillSelects(){
    const list=BrickBuilder.list();
    [selA,selB1,selB2].forEach((sel,i)=>{
      const previous=sel.value;sel.textContent='';
      list.forEach(p=>{const o=el('option','',sel,p.id+' — '+p.name);o.value=p.id;});
      if(previous&&list.some(p=>p.id===previous))sel.value=previous;
      else if(i===2&&list.length>1)sel.selectedIndex=1;
    });
    const cur=BrickBuilder.selectedId;if(cur){selA.value=cur;selB1.value=cur;}
  }
  function open(){
    if(state.open)return;
    state.open=true;panel.hidden=false;btn.setAttribute('aria-expanded','true');
    BrickBuilder.initialize().then(()=>{fillSelects();return showInfo(selA.value,null);}).catch(()=>{});
    renderLive();startTimer();sync(true);if(!raf)raf=requestAnimationFrame(loop);
  }
  function close(){
    state.open=false;panel.hidden=true;btn.setAttribute('aria-expanded','false');clearInterval(timer);
    sync(true);                                            // retire les marqueurs du fantôme et des pièces posées
    state.highlight=null;
  }
  const toggle=()=>state.open?close():open();
  closeBtn.onclick=close;

  // bouton dans la barre, côté outils de construction
  const tools=document.getElementById('buildTools');
  const btn=el('button','',null);btn.type='button';btn.id='connDebugBtn';btn.title='Jonctions des pièces (dev) — Alt+J';btn.setAttribute('aria-label','Jonctions des pièces (développeur)');
  btn.setAttribute('aria-expanded','false');btn.setAttribute('aria-controls','connDebug');btn.innerHTML='<span aria-hidden="true">🔧</span>';
  if(tools)tools.appendChild(btn);else{const bar=document.getElementById('bar');if(bar)bar.appendChild(btn);}
  btn.onclick=toggle;
  document.addEventListener('keydown',e=>{
    if(e.altKey&&!e.ctrlKey&&!e.metaKey&&(e.key==='j'||e.key==='J'||e.code==='KeyJ')){e.preventDefault();toggle();}
    else if(e.key==='Escape'&&state.open&&panel.contains(document.activeElement))close();
  });
  panel.addEventListener('click',e=>{const b=e.target.closest('button');if(b&&e.detail>0)b.blur();});   // le focus ne doit pas capter Espace / flèches

  window.BrickDebug=Object.freeze({open,close,toggle,inspect:async id=>{open();selA.value=id;return spawnInspector(id);},clear:removeInspector,
    connectors:async id=>(await infoOf(id)).connectors});
})();
