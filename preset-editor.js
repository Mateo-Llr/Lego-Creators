// ==========================================================================
// Éditeur de préréglages (mode développeur : ouvrir le jeu avec ?dev=1).
// Chargé à la demande par customize.js (bouton « ✎ Éditer les préréglages »).
//
// v2 — refonte complète :
//   • disposition en 3 zones : liste des préréglages · aperçu 3D en direct + identité · onglets par pièce ;
//   • UN seul sélecteur affiché à la fois (onglet), construit à la demande et jamais reconstruit : un clic
//     ne fait que changer une classe CSS (fini les centaines de miniatures recréées à chaque modification) ;
//   • miniatures 3D chargées seulement quand elles deviennent visibles (IntersectionObserver), une à la fois,
//     avec mise en cache : plus de rafale de requêtes ni de blocage de l'interface ;
//   • aperçu du personnage complet (avec coiffure / casque) via le même rendu que le menu du jeu ;
//   • annuler / rétablir (Ctrl+Z / Ctrl+Y), enregistrer (Ctrl+S), recherche dans la liste et dans chaque catalogue.
// ==========================================================================
(()=>{
  'use strict';
  if(window.BrickPresetEditor)return;
  const API=()=>window.BrickPresetDev;

  // ---------- utilitaires ----------
  const el=(tag,props,...kids)=>{
    const e=document.createElement(tag);
    if(props)Object.assign(e,props);
    kids.forEach(k=>{if(k!=null)e.append(k);});
    return e;
  };
  const hex=v=>'#'+(v>>>0).toString(16).padStart(6,'0');
  const H=v=>'0x'+(v>>>0).toString(16).toUpperCase().padStart(6,'0');
  const q=s=>"'"+String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'")+"'";
  const clone=v=>JSON.parse(JSON.stringify(v));
  const nextFrame=()=>new Promise(r=>requestAnimationFrame(r));
  const norm=s=>String(s||'').toLocaleLowerCase();

  // Code d'un préréglage, au même format que character-presets.js.
  function codeFor(p){
    const f=['name:'+q(p.name||'Sans nom'),'subtitle:'+q(p.subtitle||'')];
    if(p.disabled){f.push('disabled:true');if(p.disabledReason)f.push('disabledReason:'+q(p.disabledReason));}
    ['neck','head','torso','legs','hair','helmet'].forEach(k=>{if(p[k])f.push(k+':'+q(p[k]));});
    const c=p.colors||{},cs=['torso','sleeves','legs','hair'].filter(k=>c[k]!=null).map(k=>k+':'+H(c[k]));
    return '  {'+f.join(',')+',\n    skin:'+H(p.skin!=null?p.skin:Palette.defaults.skin)+',colors:{'+cs.join(',')+'}}';
  }
  const exportCode=list=>'// === PRESETS:DÉBUT ===\nwindow.BRICKWORLD_PRESETS=[\n'+list.map(codeFor).join(',\n')+'\n];\n// === PRESETS:FIN ===\n';

  // ---------- définition des pièces et des couleurs ----------
  // dirs : dossiers essayés dans l'ordre pour charger la miniature (le dossier propre à la pièce passe en premier).
  const SLOTS=[
    {id:'head',  label:'Tête',    cat:'heads',   field:'head',   dirs:['heads','custom_heads']},
    {id:'hair',  label:'Coiffure',cat:'hairs',   field:'hair',   dirs:['hairs'],  none:'Aucune',gear:true},
    {id:'helmet',label:'Casque',  cat:'helmets', field:'helmet', dirs:['helmet'], none:'Aucun', gear:true},
    {id:'neck',  label:'Cou',     cat:'necks',   field:'neck',   dirs:['neck'],   none:'Aucun'},
    {id:'torso', label:'Torse',   cat:'torsos',  field:'torso',  dirs:['body']},
    {id:'legs',  label:'Jambes',  cat:'legs',    field:'legs',   dirs:['legs','body']}
  ];
  function setC(p,k,v){if(v!=null)p.colors[k]=v;else delete p.colors[k];}
  const COLOR_FIELDS=[
    {id:'skin',   label:'Peau',             get:p=>p.skin,           set:(p,v)=>{p.skin=v!=null?v:Palette.defaults.skin;}},
    {id:'torso',  label:'Torse',            get:p=>p.colors.torso,   set:(p,v)=>setC(p,'torso',v),   none:'couleur par défaut'},
    {id:'sleeves',label:'Manches',          get:p=>p.colors.sleeves, set:(p,v)=>setC(p,'sleeves',v), none:'comme le torse'},
    {id:'legs',   label:'Jambes',           get:p=>p.colors.legs,    set:(p,v)=>setC(p,'legs',v),    none:'couleur par défaut'},
    {id:'hair',   label:'Cheveux / casque', get:p=>p.colors.hair,    set:(p,v)=>setC(p,'hair',v),    none:'couleur actuelle du joueur',gear:true}
  ];

  // ---------- état ----------
  let list=[],sel=0,dirty=false,root=null,tab='head',filter='';
  let undoStack=[],redoStack=[],lastKey=null;
  const els={},pickers={};
  let colorsBuilt=false,colorRows=[],paletteInfo=null;

  const cur=()=>list[sel];
  const cat=()=>API().catalogs();
  const isMolded=p=>{const h=p&&cat().heads.find(x=>x.file===p.head);return !!(h&&h.customHead);};
  const nameOf=(catName,file)=>{const it=cat()[catName].find(x=>x.file===file);return it?it.name:file;};

  // ---------- historique ----------
  const snapshot=()=>JSON.stringify({list,sel});
  function pushHistory(key){
    if(key&&key===lastKey)return;   // frappes successives dans un même champ : une seule étape d'annulation
    undoStack.push(snapshot());if(undoStack.length>100)undoStack.shift();
    redoStack=[];lastKey=key||null;
  }
  function restore(json){const s=JSON.parse(json);list=s.list;sel=Math.min(s.sel,Math.max(0,list.length-1));dirty=true;lastKey=null;refreshAll();}
  function undo(){if(!undoStack.length)return;redoStack.push(snapshot());restore(undoStack.pop());}
  function redo(){if(!redoStack.length)return;undoStack.push(snapshot());restore(redoStack.pop());}

  // Toute modification passe par mutate(). opts.text : champ de texte (on ne reconstruit pas le formulaire, pour garder le focus).
  function mutate(fn,key,opts){
    const p=cur();if(!p)return;
    pushHistory(key);fn(p);dirty=true;
    if(opts&&opts.text){renderList();renderTabs();updateStatus();schedulePreview();return;}
    refreshAll();
  }

  // ---------- anomalies ----------
  function problems(p){
    const c=cat(),has=(arr,f)=>arr.some(x=>x.file===f),out=[];
    if(!has(c.heads,p.head))out.push('tête');
    if(!has(c.torsos,p.torso))out.push('torse');
    if(!has(c.legs,p.legs))out.push('jambes');
    if(p.neck&&!has(c.necks,p.neck))out.push('cou');
    if(p.hair&&!has(c.hairs,p.hair))out.push('coiffure');
    if(p.helmet&&!has(c.helmets,p.helmet))out.push('casque');
    return out;
  }

  // ---------- miniatures 3D : file d'attente unique, chargement à la demande ----------
  const thumbCache=new Map();   // clé → Promise<dataURL>
  let stage=null,camera=null,target=null,work=null;
  const TS=96;
  const toSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;toSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  function ensureStage(){
    if(stage)return;
    stage=new THREE.Scene();
    stage.add(new THREE.HemisphereLight(0xffffff,0x8996a8,.9));
    const light=new THREE.DirectionalLight(0xfff0d8,1.7);light.position.set(-2,3,4);stage.add(light);
    camera=new THREE.PerspectiveCamera(32,1,.01,200);
    target=new THREE.WebGLRenderTarget(TS,TS,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
    work=document.createElement('canvas');work.width=work.height=TS;
  }
  async function loadPart(item,slot){
    let lastError=null;
    const dirs=[item.directory,...slot.dirs].filter((d,i,a)=>d&&a.indexOf(d)===i);
    for(const dir of dirs){
      try{return await loadDatModel({format:'dat',url:'assets/'+dir+'/'+item.file,file:item.file,library:item.library||'official'});}
      catch(error){lastError=error;}
    }
    throw lastError||new Error('Pièce introuvable');
  }
  function thumbnail(item,slot){
    const key=slot.id+'/'+item.file;
    if(thumbCache.has(key))return thumbCache.get(key);
    const promise=(async()=>{
      if(typeof loadDatModel!=='function'||typeof renderer==='undefined')throw new Error('indisponible');
      const model=await loadPart(item,slot);
      ensureStage();
      model.rotation.set(0,-.55,0);stage.add(model);model.updateMatrixWorld(true);
      const box=new THREE.Box3().setFromObject(model),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
      const radius=Math.max(size.length()/2,.05),dist=radius/Math.sin(THREE.MathUtils.degToRad(camera.fov/2))*1.15;
      camera.position.copy(center).add(new THREE.Vector3(.65,.65,1).normalize().multiplyScalar(dist));
      camera.near=Math.max(.005,dist-radius*2);camera.far=dist+radius*4;camera.updateProjectionMatrix();camera.lookAt(center);
      const oldTarget=renderer.getRenderTarget(),oldAlpha=renderer.getClearAlpha(),oldColor=new THREE.Color();renderer.getClearColor(oldColor);
      try{
        renderer.setRenderTarget(target);renderer.setClearColor(0x161a20,1);renderer.clear();renderer.render(stage,camera);
        const data=new Uint8Array(TS*TS*4);renderer.readRenderTargetPixels(target,0,0,TS,TS,data);
        const ctx=work.getContext('2d'),img=ctx.createImageData(TS,TS);
        for(let y=0;y<TS;y++)for(let x=0;x<TS;x++){
          const a=(y*TS+x)*4,b=((TS-1-y)*TS+x)*4;
          img.data[a]=toSRGB[data[b]];img.data[a+1]=toSRGB[data[b+1]];img.data[a+2]=toSRGB[data[b+2]];img.data[a+3]=255;
        }
        ctx.putImageData(img,0,0);return work.toDataURL('image/png');
      }finally{
        renderer.setRenderTarget(oldTarget);renderer.setClearColor(oldColor,oldAlpha);
        stage.remove(model);
        model.traverse(n=>{if(n.geometry)n.geometry.dispose();});   // libère la mémoire GPU : les matériaux restent partagés
      }
    })();
    thumbCache.set(key,promise);return promise;
  }
  const queue=[];let pumping=false;
  function enqueue(job){if(!job.done&&!queue.includes(job)){queue.push(job);pump();}}
  function dequeue(job){const i=queue.indexOf(job);if(i>=0)queue.splice(i,1);}
  async function pump(){
    if(pumping)return;pumping=true;
    try{
      while(queue.length){
        const job=queue.shift();
        if(job.done||!job.thumb.isConnected)continue;
        try{
          const src=await thumbnail(job.item,job.slot);
          job.thumb.replaceChildren(el('img',{src,alt:'',draggable:false}));
        }catch(error){job.thumb.textContent='aperçu indisponible';job.thumb.classList.add('err');}
        job.done=true;
        await nextFrame();   // on laisse respirer le navigateur entre deux miniatures
      }
    }finally{pumping=false;}
  }

  // ---------- sélecteurs de pièces (un par onglet, construit à la première ouverture) ----------
  function buildPicker(slot){
    const items=cat()[slot.cat]||[];
    const search=el('input',{type:'search',className:'pe-input pe-psearch',placeholder:'Rechercher parmi '+items.length+' pièce'+(items.length>1?'s':'')+'…','aria-label':'Rechercher'});
    const count=el('span',{className:'pe-count'});
    const grid=el('div',{className:'pe-grid'});
    const note=el('div',{className:'pe-locked-note',textContent:'Tête moulée : cheveux intégrés, donc ni coiffure ni casque.',hidden:true});
    const hint=el('div',{className:'pe-hint',textContent:slot.gear?'Une coiffure et un casque ne se portent pas ensemble : en choisir un retire l’autre.':''});
    const pane=el('div',{className:'pe-picker',hidden:true},el('div',{className:'pe-pbar'},search,count),note,hint,grid);
    const cards=[];

    const observer=new IntersectionObserver(entries=>entries.forEach(en=>{
      const job=en.target._job;if(!job)return;
      if(en.isIntersecting)enqueue(job);else dequeue(job);
    }),{root:els.pane,rootMargin:'160px'});

    const make=item=>{
      const thumb=el('span',{className:'pe-thumb',textContent:item?'…':'∅'});
      const label=el('span',{className:'pe-cardname',textContent:item?item.name:slot.none});
      const b=el('button',{type:'button',className:'pe-card',title:item?item.name+' · '+item.file+(item.customHead?' · tête moulée':''):slot.none},thumb,label);
      b.dataset.file=item?item.file:'';
      b._search=norm(item?item.name+' '+item.file:slot.none);
      if(item){b._job={item,slot,thumb,done:false};observer.observe(b);}
      else b.classList.add('none');
      b.onclick=()=>choose(slot,item?item.file:null);
      grid.append(b);cards.push(b);
    };
    if(slot.none)make(null);
    items.forEach(make);

    search.oninput=()=>{
      const t=norm(search.value.trim());let n=0;
      cards.forEach(c=>{
        const isNone=c.classList.contains('none'),show=!t||(!isNone&&c._search.includes(t));
        c.hidden=!show;if(show&&!isNone)n++;
      });
      count.textContent=t?n+' résultat'+(n>1?'s':''):'';
      if(t&&!n)grid.dataset.empty='Aucune pièce ne correspond.';else delete grid.dataset.empty;
    };
    els.pane.append(pane);
    return pickers[slot.id]={slot,pane,cards,note};
  }
  function choose(slot,file){
    mutate(p=>{
      if(slot.id==='head'){p.head=file;if(isMolded(p)){delete p.hair;delete p.helmet;}}
      else if(slot.id==='hair'){if(file){p.hair=file;delete p.helmet;}else delete p.hair;}
      else if(slot.id==='helmet'){if(file){p.helmet=file;delete p.hair;}else delete p.helmet;}
      else if(file)p[slot.field]=file;else delete p[slot.field];
    });
  }
  function syncPicker(pk){
    const p=cur(),value=p?p[pk.slot.field]||'':'';
    const locked=!!(p&&pk.slot.gear&&isMolded(p));
    pk.pane.classList.toggle('locked',locked);pk.note.hidden=!locked;
    pk.cards.forEach(c=>{const on=c.dataset.file===value;c.classList.toggle('on',on);c.setAttribute('aria-pressed',String(on));});
  }

  // ---------- onglet couleurs ----------
  function buildColors(){
    colorsBuilt=true;
    const palette=API().palette();paletteInfo=new Map(palette.map(c=>[c.hex,c.name]));
    const pane=el('div',{className:'pe-picker pe-colors',hidden:true});
    COLOR_FIELDS.forEach(f=>{
      const title=el('span',{className:'pe-clabel'}),value=el('span',{className:'pe-cvalue'}),warn=el('div',{className:'pe-warn',hidden:true});
      const box=el('div',{className:'pe-sw'}),buttons=[];
      if(f.none){
        const n=el('button',{type:'button',className:'pe-swatch none',textContent:'✕',title:'Aucune : '+f.none});
        n.onclick=()=>mutate(p=>f.set(p,null));box.append(n);buttons.push([n,null]);
      }
      palette.forEach(c=>{
        const b=el('button',{type:'button',className:'pe-swatch',title:c.name+' · '+hex(c.hex)});
        b.style.background=hex(c.hex);b.onclick=()=>mutate(p=>f.set(p,c.hex));box.append(b);buttons.push([b,c.hex]);
      });
      const row=el('section',{className:'pe-crow'},el('div',{className:'pe-chead'},title,value),box,warn);
      pane.append(row);colorRows.push({f,row,title,value,warn,buttons});
    });
    pane.append(el('div',{className:'pe-hint',textContent:'Les motifs imprimés des pièces gardent leurs propres couleurs : seules les zones unies prennent celles-ci. Une couleur hors palette est remplacée par la plus proche.'}));
    els.pane.append(pane);
    pickers.colors={pane};
  }
  function syncColors(){
    const p=cur();if(!p||!colorsBuilt)return;
    const gearOn=!isMolded(p)&&!!(p.hair||p.helmet);
    colorRows.forEach(r=>{
      const v=r.f.get(p);
      r.row.hidden=!!(r.f.gear&&!gearOn);
      r.title.textContent=r.f.label;
      r.value.textContent=v==null?'— '+r.f.none:(paletteInfo.get(v)||'hors palette')+'  '+hex(v);
      r.buttons.forEach(([b,val])=>{const on=val===v;b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
      const out=v!=null&&!paletteInfo.has(v);r.warn.hidden=!out;
      if(out)r.warn.textContent='Cette couleur n’est pas dans la palette du jeu : la plus proche sera utilisée.';
    });
  }

  // ---------- aperçu en direct ----------
  let pvToken=0,pvTimer=0;
  function schedulePreview(){
    clearTimeout(pvTimer);
    if(!root||root.hidden)return;
    els.pv.classList.add('busy');
    pvTimer=setTimeout(runPreview,260);
  }
  async function runPreview(){
    const token=++pvToken,p=cur();
    if(!p){els.pvHolder.replaceChildren();els.pv.classList.remove('busy');return;}
    try{
      const canvas=await API().preview(clone(p),220);
      if(token!==pvToken)return;
      if(!canvas)throw new Error('aperçu indisponible');
      canvas.className='pe-pv-canvas';els.pvHolder.replaceChildren(canvas);els.pvMsg.hidden=true;
    }catch(error){
      if(token!==pvToken)return;
      els.pvHolder.replaceChildren();els.pvMsg.hidden=false;
      els.pvMsg.textContent=/catalogue/i.test(error.message)?'Une pièce de ce préréglage est absente des catalogues.':'Aperçu impossible : '+error.message;
    }finally{if(token===pvToken)els.pv.classList.remove('busy');}
  }

  // ---------- rendu ----------
  function updateStatus(){
    const n=list.length;
    els.status.textContent=(dirty?'● non enregistré':'✓ enregistré')+' · '+n+' préréglage'+(n>1?'s':'');
    els.status.classList.toggle('dirty',dirty);
    els.undo.disabled=!undoStack.length;els.redo.disabled=!redoStack.length;
    const has=!!cur();
    els.up.disabled=!has||sel<=0;els.down.disabled=!has||sel>=n-1;
    [els.dup,els.del,els.try].forEach(b=>b.disabled=!has);
  }
  function renderList(){
    els.list.textContent='';
    const t=norm(filter.trim());let shown=0;
    list.forEach((p,i)=>{
      if(t&&!norm((p.name||'')+' '+(p.subtitle||'')).includes(t)&&i!==sel)return;
      shown++;
      const flagged=problems(p).length||p.disabled;
      const b=el('button',{type:'button',className:'pe-item'+(i===sel?' on':'')+(p.disabled?' off':'')},
        el('span',{className:'pe-idx',textContent:String(i+1)}),
        el('span',{className:'pe-itxt'},el('strong',{textContent:p.name||'Sans nom'}),el('small',{textContent:(p.subtitle||'—')+(p.disabled?' · désactivé':'')})),
        flagged?el('span',{className:'pe-badge',textContent:'⚠',title:p.disabled?'Désactivé':'Pièce absente des catalogues'}):null);
      b.onclick=()=>select(i);els.list.append(b);
    });
    if(!shown)els.list.append(el('div',{className:'pe-empty',textContent:list.length?'Aucun résultat.':'Aucun préréglage.'}));
  }
  const scrollListToSelection=()=>{const on=els.list.querySelector('.pe-item.on');if(on)on.scrollIntoView({block:'nearest'});};
  function select(i){
    if(i===sel)return;sel=i;lastKey=null;refreshAll();scrollListToSelection();
  }
  function renderIdentity(){
    const p=cur();
    els.ident.hidden=!p;
    if(!p)return;
    if(document.activeElement!==els.name)els.name.value=p.name||'';
    if(document.activeElement!==els.sub)els.sub.value=p.subtitle||'';
    els.disabled.checked=!!p.disabled;
    els.reason.hidden=!p.disabled;
    if(document.activeElement!==els.reason)els.reason.value=p.disabledReason||'';
    const issues=[],bad=problems(p);
    if(bad.length){
      issues.push('Introuvable dans les catalogues : '+bad.join(', ')+'.');
      issues.push('Ce préréglage ne s’affichera pas dans le jeu tant que ce n’est pas corrigé.');
    }
    if(p.hair&&p.helmet)issues.push('Coiffure et casque sont tous deux définis : seul le casque sera utilisé.');
    els.issues.textContent='';els.issues.hidden=!issues.length;
    issues.forEach(m=>els.issues.append(el('div',{textContent:'⚠ '+m})));
  }
  function renderTabs(){
    const p=cur();
    els.tabs.forEach(({btn,slot,value})=>{
      if(slot==='colors'){return;}
      const s=SLOTS.find(x=>x.id===slot),has=p?p[s.field]:null,molded=!!(p&&s.gear&&isMolded(p));
      value.textContent=!p?'—':molded?'(intégrée)':has?nameOf(s.cat,has):(s.none||'—');
      btn.classList.toggle('dim',molded);
      btn.classList.toggle('warn',!!p&&!!has&&!cat()[s.cat].some(x=>x.file===has));
    });
  }
  function showTab(id){
    tab=id;
    els.tabs.forEach(({btn,slot})=>{const on=slot===id;btn.classList.toggle('on',on);btn.setAttribute('aria-selected',String(on));});
    Object.values(pickers).forEach(pk=>{pk.pane.hidden=true;});
    els.noPreset.hidden=!!cur();
    if(!cur()){els.pane.scrollTop=0;return;}
    if(id==='colors'){
      if(!colorsBuilt)buildColors();
      syncColors();pickers.colors.pane.hidden=false;
    }else{
      const slot=SLOTS.find(s=>s.id===id);
      const pk=pickers[id]||buildPicker(slot);
      syncPicker(pk);pk.pane.hidden=false;
      const on=pk.cards.find(c=>c.classList.contains('on'));
      if(on)requestAnimationFrame(()=>on.scrollIntoView({block:'nearest'}));
    }
    els.pane.scrollTop=0;
  }
  // met à jour uniquement ce qui a changé : aucun sélecteur n'est reconstruit
  function refreshAll(){
    renderList();renderIdentity();renderTabs();updateStatus();
    els.noPreset.hidden=!!cur();
    Object.values(pickers).forEach(pk=>{if(pk.slot)syncPicker(pk);});
    syncColors();
    if(!cur())Object.values(pickers).forEach(pk=>{pk.pane.hidden=true;});
    else if(pickers[tab]&&pickers[tab].pane.hidden)showTab(tab);
    schedulePreview();
  }

  // ---------- actions ----------
  const newPreset=()=>{
    const c=cat();
    return {name:'Nouveau personnage',subtitle:'',head:(c.heads[0]||{}).file,torso:(c.torsos[0]||{}).file,legs:(c.legs[0]||{}).file,
      skin:Palette.defaults.skin,colors:{torso:Palette.defaults.body,sleeves:Palette.defaults.body,legs:Palette.defaults.body}};
  };
  function add(p,at){
    pushHistory();
    const index=at==null?list.length:at;
    list.splice(index,0,p);sel=index;dirty=true;
    filter='';els.filter.value='';
    refreshAll();scrollListToSelection();
    els.name.focus();els.name.select();
  }
  function move(d){
    const j=sel+d;if(j<0||j>=list.length)return;
    pushHistory();[list[sel],list[j]]=[list[j],list[sel]];sel=j;dirty=true;refreshAll();scrollListToSelection();
  }
  function remove(){
    const p=cur();if(!p||!confirm('Supprimer « '+(p.name||'Sans nom')+' » ?'))return;
    pushHistory();list.splice(sel,1);sel=Math.max(0,Math.min(sel,list.length-1));dirty=true;refreshAll();
  }
  function save(){
    const empty=list.findIndex(p=>!String(p.name||'').trim());
    if(empty>=0){select(empty);alert('Chaque préréglage doit avoir un nom.');els.name.focus();return false;}
    const n=API().commit(clone(list));dirty=false;updateStatus();
    els.status.textContent='✓ enregistré dans ce navigateur · '+n+' affiché'+(n>1?'s':'')+' dans le menu';
    els.status.classList.remove('dirty');
    return true;
  }
  function showExport(){
    els.code.value=exportCode(list);els.exportBox.hidden=false;els.code.focus();els.code.select();
  }
  async function copy(){
    try{await navigator.clipboard.writeText(els.code.value);}
    catch(e){els.code.select();try{document.execCommand('copy');}catch(error){}}
    els.copyBtn.textContent='Copié ✓';setTimeout(()=>{els.copyBtn.textContent='Copier';},1500);
  }
  function download(){
    const a=el('a',{href:URL.createObjectURL(new Blob([els.code.value],{type:'text/javascript'})),download:'presets-export.js'});
    document.body.append(a);a.click();a.remove();
  }
  function close(){
    if(dirty&&!confirm('Fermer sans enregistrer les modifications ?'))return;
    root.hidden=true;queue.length=0;clearTimeout(pvTimer);pvToken++;
  }

  // ---------- styles ----------
  const CSS=`
.pe-root{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(6,8,12,.74);font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e8ecf2}
.pe-root[hidden],.pe-root [hidden]{display:none!important}
.pe-root *{box-sizing:border-box}
.pe-win{position:relative;width:min(1280px,98vw);height:min(860px,96vh);display:grid;grid-template-rows:auto minmax(0,1fr);background:#1a1e25;border:1px solid #333b47;border-radius:14px;overflow:hidden;box-shadow:0 18px 60px rgba(0,0,0,.65)}
.pe-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:9px 14px;background:#222831;border-bottom:1px solid #333b47}
.pe-title{margin:0 8px 0 0;font-size:15px;font-weight:700}
.pe-status{font-size:12px;opacity:.75;margin-right:auto}.pe-status.dirty{color:#ffb454;opacity:1}
.pe-btn{font:inherit;font-size:13px;line-height:1;padding:7px 11px;border-radius:8px;border:1px solid #444e5c;background:#2d3541;color:inherit;cursor:pointer;white-space:nowrap}
.pe-btn:hover:not(:disabled){background:#38424f}.pe-btn:disabled{opacity:.38;cursor:default}
.pe-btn:focus-visible,.pe-card:focus-visible,.pe-item:focus-visible,.pe-tab:focus-visible,.pe-swatch:focus-visible{outline:2px solid #6aa5ff;outline-offset:1px}
.pe-btn.pri{background:#2f6fdc;border-color:#2f6fdc}.pe-btn.pri:hover:not(:disabled){background:#3a7cf0}
.pe-btn.dan{border-color:#8a3342;color:#ffb3bd}
.pe-body{display:grid;grid-template-columns:272px minmax(0,1fr);min-height:0}
.pe-left{display:flex;flex-direction:column;min-height:0;background:#1e232b;border-right:1px solid #333b47}
.pe-left-head{padding:10px}
.pe-input{width:100%;font:inherit;padding:7px 10px;border-radius:8px;border:1px solid #444e5c;background:#14181d;color:inherit}
.pe-input:focus{outline:2px solid #4a8cff;outline-offset:-1px;border-color:transparent}
.pe-list{flex:1;min-height:0;overflow:auto;padding:0 8px 8px}
.pe-item{display:flex;align-items:center;gap:9px;width:100%;margin:0 0 3px;padding:7px 8px;text-align:left;font:inherit;color:inherit;background:transparent;border:1px solid transparent;border-radius:9px;cursor:pointer}
.pe-item:hover{background:#262d37}.pe-item.on{background:#25344f;border-color:#4a8cff}.pe-item.off{opacity:.55}
.pe-idx{flex:none;width:22px;text-align:center;font-size:11px;opacity:.5}
.pe-itxt{flex:1;min-width:0;display:flex;flex-direction:column}.pe-itxt strong{font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pe-itxt small{font-size:11px;opacity:.6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pe-badge{flex:none;color:#ffb454}
.pe-empty{padding:16px 8px;text-align:center;opacity:.6;font-size:13px}
.pe-tools{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:10px;border-top:1px solid #333b47;background:#222831}
.pe-right{display:flex;flex-direction:column;min-width:0;min-height:0}
.pe-ident{display:grid;grid-template-columns:176px minmax(0,1fr);gap:18px;padding:14px 18px;border-bottom:1px solid #333b47;background:#1e232b}
.pe-pv{position:relative;width:176px;height:176px;border-radius:50%;background:#14181d;border:1px solid #333b47;overflow:hidden}
.pe-pv-canvas{display:block;width:100%;height:100%}
.pe-pv.busy::after{content:'';position:absolute;inset:0;background:rgba(20,24,29,.55)}
.pe-pv.busy::before{content:'';position:absolute;z-index:1;top:50%;left:50%;width:26px;height:26px;margin:-13px 0 0 -13px;border:3px solid #4a5361;border-top-color:#6aa5ff;border-radius:50%;animation:pe-spin .7s linear infinite}
@keyframes pe-spin{to{transform:rotate(360deg)}}
.pe-pvmsg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:18px;text-align:center;font-size:12px;color:#ffb454}
.pe-fields{display:flex;flex-direction:column;justify-content:center;gap:10px;min-width:0}
.pe-frow{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.pe-flabel{display:block;margin:0 0 3px;font-size:11px;text-transform:uppercase;letter-spacing:.05em;opacity:.65}
.pe-fline{display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.pe-check{display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer}
.pe-issues{padding:8px 10px;border-radius:8px;background:rgba(255,180,84,.1);border:1px solid rgba(255,180,84,.35);color:#ffc77d;font-size:12px}
.pe-tabs{display:flex;gap:4px;padding:8px 14px 0;overflow-x:auto;background:#1e232b;border-bottom:1px solid #333b47;scrollbar-width:thin}
.pe-tab{flex:1 1 0;min-width:104px;max-width:200px;padding:7px 11px;text-align:left;font:inherit;color:inherit;background:transparent;border:1px solid transparent;border-bottom:none;border-radius:9px 9px 0 0;cursor:pointer;position:relative;top:1px}
.pe-tab:hover{background:#262d37}.pe-tab.on{background:#272e39;border-color:#333b47}
.pe-tab b{display:block;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;opacity:.6}
.pe-tab span{display:block;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pe-tab.dim{opacity:.5}.pe-tab.warn b::after{content:' ⚠';color:#ffb454}
.pe-pane{position:relative;flex:1;min-height:0;overflow:auto;padding:12px 18px 18px;background:#272e39}
.pe-nopreset{padding:40px;text-align:center;opacity:.7}
.pe-pbar{position:sticky;top:-12px;z-index:2;display:flex;align-items:center;gap:10px;margin:-12px -18px 10px;padding:10px 18px;background:#272e39;border-bottom:1px solid #333b47}
.pe-psearch{max-width:340px}.pe-count{font-size:12px;opacity:.65}
.pe-hint{margin:0 0 10px;font-size:12px;opacity:.65}.pe-hint:empty{display:none}
.pe-locked-note{margin:0 0 10px;padding:9px 12px;border-radius:8px;background:rgba(255,180,84,.1);border:1px solid rgba(255,180,84,.35);color:#ffc77d;font-size:13px}
.pe-picker.locked .pe-grid{opacity:.35;pointer-events:none}
.pe-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:8px}
.pe-grid[data-empty]::after{content:attr(data-empty);grid-column:1/-1;padding:20px;text-align:center;opacity:.6}
.pe-card{content-visibility:auto;contain-intrinsic-size:auto 150px;display:flex;flex-direction:column;align-items:center;gap:5px;min-width:0;padding:7px;font:inherit;color:inherit;background:#2e3541;border:1px solid #444e5c;border-radius:10px;cursor:pointer}
.pe-card:hover{border-color:#72aaff;background:#344052}
.pe-card.on{border-color:#6aa5ff;background:#27406a;box-shadow:0 0 0 1px #6aa5ff}
.pe-thumb{display:flex;align-items:center;justify-content:center;width:100%;aspect-ratio:1;border-radius:7px;background:#161a20;font-size:11px;opacity:.95;text-align:center;overflow:hidden}
.pe-thumb img{width:100%;height:100%;object-fit:contain}.pe-thumb.err{opacity:.5;padding:4px}
.pe-card.none .pe-thumb{font-size:26px;opacity:.6}
.pe-cardname{width:100%;font-size:11.5px;line-height:1.2;text-align:center;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
.pe-crow{margin:0 0 18px}
.pe-chead{display:flex;align-items:baseline;gap:10px;margin-bottom:7px}
.pe-clabel{font-weight:700}.pe-cvalue{font-size:12px;opacity:.7}
.pe-sw{display:flex;flex-wrap:wrap;gap:5px}
.pe-swatch{width:30px;height:30px;padding:0;border-radius:7px;border:2px solid rgba(0,0,0,.45);cursor:pointer;font:inherit;color:inherit}
.pe-swatch:hover{transform:scale(1.12)}
.pe-swatch.on{outline:3px solid #6aa5ff;outline-offset:2px}
.pe-swatch.none{background:transparent;border-color:#6a7482;font-size:14px}
.pe-warn{margin-top:6px;font-size:12px;color:#ffb454}
.pe-export{position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;gap:10px;padding:16px 18px;background:#1a1e25}
.pe-code{flex:1;min-height:0;width:100%;resize:none;padding:10px;border-radius:8px;border:1px solid #444e5c;background:#14181d;color:inherit;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre}
.pe-export-bar{display:flex;gap:8px}
@media (max-width:860px){
  .pe-win{width:100vw;height:100vh;border-radius:0}
  .pe-body{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr)}
  .pe-left{max-height:30vh;border-right:none;border-bottom:1px solid #333b47}
  .pe-tools{grid-template-columns:repeat(3,1fr)}
  .pe-ident{grid-template-columns:120px minmax(0,1fr);gap:12px;padding:10px 12px}
  .pe-pv{width:120px;height:120px}
  .pe-frow{grid-template-columns:1fr}
}
@media (prefers-reduced-motion:reduce){.pe-pv.busy::before{animation:none}.pe-swatch:hover{transform:none}}
`;

  // ---------- construction de la fenêtre ----------
  function build(){
    document.head.append(el('style',{textContent:CSS}));
    const btn=(text,fn,cls,title)=>el('button',{type:'button',className:'pe-btn'+(cls?' '+cls:''),textContent:text,onclick:fn,title:title||''});

    els.status=el('span',{className:'pe-status',role:'status'});
    els.undo=btn('↶',undo,'','Annuler (Ctrl+Z)');els.redo=btn('↷',redo,'','Rétablir (Ctrl+Y)');
    const top=el('div',{className:'pe-top'},
      el('h2',{className:'pe-title',textContent:'Éditeur de préréglages'}),els.status,
      els.undo,els.redo,
      btn('Enregistrer',()=>save(),'pri','Enregistrer dans ce navigateur (Ctrl+S)'),
      btn('Exporter le code',showExport,'','Générer le bloc à coller dans character-presets.js'),
      btn('Revenir au fichier',()=>{if(confirm('Abandonner toutes les modifications faites avec l’éditeur et revenir au contenu de character-presets.js ? (la page se recharge)'))API().reset();},'dan'),
      btn('✕ Fermer',close));

    // colonne de gauche : liste
    els.filter=el('input',{type:'search',className:'pe-input',placeholder:'Filtrer les préréglages…','aria-label':'Filtrer les préréglages'});
    els.filter.oninput=()=>{filter=els.filter.value;renderList();};
    els.list=el('div',{className:'pe-list'});
    els.up=btn('▲ Monter',()=>move(-1));els.down=btn('▼ Descendre',()=>move(1));
    els.dup=btn('⧉ Dupliquer',()=>{const p=clone(cur());p.name=(p.name||'')+' (copie)';add(p,sel+1);});
    els.del=btn('🗑 Supprimer',remove,'dan');
    const left=el('div',{className:'pe-left'},
      el('div',{className:'pe-left-head'},els.filter),els.list,
      el('div',{className:'pe-tools'},
        btn('＋ Nouveau',()=>add(newPreset()),'pri'),btn('Depuis mon perso',()=>add(API().snapshot()),'','Copier le personnage actuellement affiché'),
        els.dup,els.del,els.up,els.down));

    // colonne de droite : identité + aperçu, onglets, contenu
    els.pvHolder=el('div',{style:'width:100%;height:100%'});els.pvMsg=el('div',{className:'pe-pvmsg',hidden:true});
    els.pv=el('div',{className:'pe-pv'},els.pvHolder,els.pvMsg);
    els.name=el('input',{type:'text',className:'pe-input',maxLength:40,'aria-label':'Nom'});
    els.name.oninput=()=>mutate(p=>{p.name=els.name.value;},'name'+sel,{text:true});
    els.sub=el('input',{type:'text',className:'pe-input',maxLength:40,'aria-label':'Sous-titre'});
    els.sub.oninput=()=>mutate(p=>{p.subtitle=els.sub.value;},'sub'+sel,{text:true});
    els.disabled=el('input',{type:'checkbox'});
    els.disabled.onchange=()=>mutate(p=>{if(els.disabled.checked)p.disabled=true;else{delete p.disabled;delete p.disabledReason;}});
    els.reason=el('input',{type:'text',className:'pe-input',placeholder:'Raison (facultatif)','aria-label':'Raison de la désactivation',style:'flex:1;min-width:160px;width:auto'});
    els.reason.oninput=()=>mutate(p=>{if(els.reason.value)p.disabledReason=els.reason.value;else delete p.disabledReason;},'reason'+sel,{text:true});
    els.try=btn('▶ Essayer sur mon personnage',()=>{if(cur())API().apply(clone(cur()));},'pri','Applique ce préréglage au personnage du jeu');
    els.issues=el('div',{className:'pe-issues',hidden:true});
    const fields=el('div',{className:'pe-fields'},
      el('div',{className:'pe-frow'},
        el('div',null,el('span',{className:'pe-flabel',textContent:'Nom'}),els.name),
        el('div',null,el('span',{className:'pe-flabel',textContent:'Sous-titre (univers, série…)'}),els.sub)),
      el('div',{className:'pe-fline'},els.try,el('label',{className:'pe-check'},els.disabled,'Désactiver (masqué dans le jeu)'),els.reason),
      els.issues);
    els.ident=el('div',{className:'pe-ident'},els.pv,fields);

    els.tabs=[];
    const tabBar=el('div',{className:'pe-tabs',role:'tablist','aria-label':'Pièces du personnage'});
    [...SLOTS.map(s=>({id:s.id,label:s.label})),{id:'colors',label:'Couleurs'}].forEach(t=>{
      const value=el('span',{textContent:t.id==='colors'?'Peau, torse, jambes…':'—'});
      const b=el('button',{type:'button',className:'pe-tab',role:'tab'},el('b',{textContent:t.label}),value);
      b.onclick=()=>showTab(t.id);tabBar.append(b);
      els.tabs.push({btn:b,slot:t.id,value});
    });
    els.pane=el('div',{className:'pe-pane'});
    els.noPreset=el('div',{className:'pe-nopreset',textContent:'Aucun préréglage. Utilisez « ＋ Nouveau » ou « Depuis mon perso ».',hidden:true});
    els.pane.append(els.noPreset);
    const right=el('div',{className:'pe-right'},els.ident,tabBar,els.pane);

    // export
    els.code=el('textarea',{className:'pe-code',readOnly:true,spellcheck:false});
    els.copyBtn=btn('Copier',copy,'pri');
    els.exportBox=el('div',{className:'pe-export',hidden:true},
      el('div',{textContent:'Collez ce bloc dans character-presets.js à la place du bloc existant (entre les deux lignes « === PRESETS »).'}),
      els.code,el('div',{className:'pe-export-bar'},els.copyBtn,btn('Télécharger',download),btn('← Retour à l’édition',()=>{els.exportBox.hidden=true;})));

    const win=el('div',{className:'pe-win'},top,el('div',{className:'pe-body'},left,right),els.exportBox);
    root=el('div',{className:'pe-root',hidden:true,role:'dialog','aria-modal':'true','aria-label':'Éditeur de préréglages'},win);

    // Le jeu écoute clavier, souris et molette : l'éditeur les garde pour lui.
    ['keydown','keyup','keypress','pointerdown','mousedown','wheel','touchstart'].forEach(t=>root.addEventListener(t,e=>e.stopPropagation(),{passive:true}));
    const inField=e=>/^(INPUT|TEXTAREA)$/.test(e.target.tagName);
    root.addEventListener('keydown',e=>{
      const mod=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
      if(e.key==='Escape'){e.preventDefault();if(!els.exportBox.hidden)els.exportBox.hidden=true;else close();}
      else if(mod&&k==='s'){e.preventDefault();save();}
      else if(mod&&k==='z'&&!e.shiftKey&&!inField(e)){e.preventDefault();undo();}
      else if(mod&&(k==='y'||(k==='z'&&e.shiftKey))&&!inField(e)){e.preventDefault();redo();}
      else if(e.altKey&&e.key==='ArrowUp'){e.preventDefault();move(-1);}
      else if(e.altKey&&e.key==='ArrowDown'){e.preventDefault();move(1);}
    });
    root.addEventListener('pointerdown',e=>{if(e.target===root)close();});
    document.body.append(root);
  }

  window.BrickPresetEditor={
    open(){
      if(!API())return;
      if(!root)build();
      list=API().source();sel=Math.min(sel,Math.max(0,list.length-1));
      dirty=false;undoStack=[];redoStack=[];lastKey=null;filter='';els.filter.value='';els.exportBox.hidden=true;
      root.hidden=false;
      refreshAll();showTab(tab);scrollListToSelection();
    }
  };
})();
