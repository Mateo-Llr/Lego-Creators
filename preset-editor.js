// ==========================================================================
// Éditeur de préréglages (mode développeur : ouvrir le jeu avec ?dev=1).
// Chargé à la demande par customize.js (bouton « ✎ Éditer les préréglages »).
//
// v3 — nouvelle interface, même contrat avec customize.js (window.BrickPresetDev) :
//   • trois colonnes : liste des préréglages · pièces et couleurs (pleine hauteur) · aperçu 3D et identité ;
//   • liste : silhouette colorée de chaque personnage, filtres (tous / à corriger / masqués), glisser-déposer pour réordonner ;
//   • pièces : noms raccourcis, taille des miniatures réglable, filtre « classiques / moulées » pour les têtes ;
//   • couleurs : une zone à la fois (peau, corps entier, torse, manches, jambes, cheveux) et UNE seule palette avec recherche ;
//     pastilles de l'aperçu = raccourci vers la zone ; « couleurs déjà utilisées » pour réappliquer une teinte en un clic ;
//   • suppression sans confirmation mais annulable (message « Annuler »), Ctrl+D duplique, ↑/↓ changent de préréglage ;
//   • toujours : un seul sélecteur construit à la demande, miniatures chargées à la vue, annuler / rétablir, Ctrl+S.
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
  const plural=(n,one,many)=>n+' '+(n>1?many:one);
  // « Minifig Head with Standard Grin Pattern » → « Standard Grin » (le nom complet reste dans l'infobulle).
  const shortName=n=>{
    const s=String(n||'').replace(/^~/,'').replace(/^Minifig\s+(?:Head|Hair|Helmet|Headwear|Neckwear|Torso|Legs|Hips and Legs)?\s*/i,'')
      .replace(/^with\s+/i,'').replace(/\s+Pattern$/i,'').replace(/\s{2,}/g,' ').trim();
    return s?s[0].toUpperCase()+s.slice(1):String(n||'');
  };

  const ICONS={
    plus:'M12 5v14M5 12h14',copy:'M9 9h10v10H9zM5 15V5h10',trash:'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6',
    undo:'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',redo:'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',close:'M6 6l12 12M18 6 6 18',
    more:'M5 12h.01M12 12h.01M19 12h.01',grip:'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
    user:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',play:'M8 5l11 7-11 7z',warn:'M12 4 2.5 20h19zM12 10v4.5M12 17.5h.01'
  };
  const ico=(name,size)=>{
    const s=el('span',{className:'pe-ico'}),n=size||16;
    s.innerHTML='<svg viewBox="0 0 24 24" width="'+n+'" height="'+n+'" fill="none" stroke="currentColor" stroke-width="'+(name==='more'||name==='grip'?3:2)+'" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+ICONS[name]+'"/></svg>';
    return s;
  };

  // Code d'un préréglage, au même format que character-presets.js.
  function codeFor(p){
    const f=['name:'+q(p.name||'Sans nom'),'subtitle:'+q(p.subtitle||'')];
    if(p.disabled){f.push('disabled:true');if(p.disabledReason)f.push('disabledReason:'+q(p.disabledReason));}
    ['neck','head','torso','legs','hair','helmet'].forEach(k=>{if(p[k])f.push(k+':'+q(p[k]));});
    const c=p.colors||{},cs=['torso','sleeves','legs','hands','hips','neck','hair'].filter(k=>c[k]!=null).map(k=>k+':'+H(c[k]));
    return '  {'+f.join(',')+',\n    skin:'+H(p.skin!=null?p.skin:Palette.defaults.skin)+',colors:{'+cs.join(',')+'}}';
  }
  const exportCode=list=>'// === PRESETS:DÉBUT ===\nwindow.BRICKWORLD_PRESETS=[\n'+list.map(codeFor).join(',\n')+'\n];\n// === PRESETS:FIN ===\n';

  // ---------- définition des pièces et des zones de couleur ----------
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
  const MIXED={};   // « corps entier » : torse, manches et jambes n'ont pas la même couleur
  const allSame=p=>{const c=p.colors;return c.torso===c.sleeves&&c.sleeves===c.legs;};
  const ZONES=[
    {id:'skin',   label:'Peau',             get:p=>p.skin,           set:(p,v)=>{p.skin=v!=null?v:Palette.defaults.skin;}},
    {id:'body',   label:'Corps entier',     sub:'torse, manches et jambes',combo:true,
      get:p=>allSame(p)?p.colors.torso:MIXED,set:(p,v)=>{['torso','sleeves','legs'].forEach(k=>setC(p,k,v));},none:'couleurs par défaut'},
    {id:'torso',  label:'Torse',            get:p=>p.colors.torso,   set:(p,v)=>setC(p,'torso',v),   none:'couleur par défaut'},
    {id:'sleeves',label:'Manches',          get:p=>p.colors.sleeves, set:(p,v)=>setC(p,'sleeves',v), none:'comme le torse'},
    {id:'hands',  label:'Mains',            get:p=>p.colors.hands,   set:(p,v)=>setC(p,'hands',v),   none:'comme la peau'},
    {id:'legs',   label:'Jambes',           get:p=>p.colors.legs,    set:(p,v)=>setC(p,'legs',v),    none:'couleur par défaut'},
    {id:'hips',   label:'Hanches (bassin)', get:p=>p.colors.hips,    set:(p,v)=>setC(p,'hips',v),    none:'comme les jambes'},
    {id:'neck',   label:'Cou',              get:p=>p.colors.neck,      set:(p,v)=>setC(p,'neck',v),      none:'couleur par défaut'},
    {id:'hair',   label:'Cheveux et casque',get:p=>p.colors.hair,    set:(p,v)=>setC(p,'hair',v),    none:'couleur actuelle du joueur',gear:true}
  ];
  const zoneOf=id=>ZONES.find(z=>z.id===id)||ZONES[0];

  // ---------- état ----------
  let list=[],sel=0,dirty=false,root=null,tab='head',filter='',view='all',colorZone='skin',cardSize=118;
  let undoStack=[],redoStack=[],lastKey=null,dragFrom=-1,dropAt=-1;
  const els={},pickers={};
  let colorsBuilt=false,zoneRows=[],swatches=[],noneSwatch=null,colorUi=null,paletteInfo=new Map();

  const cur=()=>list[sel];
  const cat=()=>API().catalogs();
  const isMolded=p=>{const h=p&&cat().heads.find(x=>x.file===p.head);return !!(h&&h.customHead);};
  const gearActive=p=>!!p&&!isMolded(p)&&!!(p.hair||p.helmet);
  const nameOf=(catName,file)=>{const it=cat()[catName].find(x=>x.file===file);return shortName(it?it.name:file);};
  const colorName=v=>v===MIXED?'différentes selon la pièce':v==null?'par défaut':(paletteInfo.get(v)||'hors palette');
  const dot=v=>{
    const d=el('span',{className:'pe-dot'});
    if(v==null||v===MIXED)d.classList.add(v===MIXED?'mixed':'none');else d.style.background=hex(v);
    return d;
  };

  // ---------- historique ----------
  const snapshot=()=>JSON.stringify({list,sel});
  function pushHistory(key){
    if(key&&key===lastKey)return;   // frappes successives dans un même champ : une seule étape d'annulation
    undoStack.push(snapshot());if(undoStack.length>100)undoStack.shift();
    redoStack=[];lastKey=key||null;
  }
  function restore(json){const s=JSON.parse(json);list=s.list;sel=Math.min(s.sel,Math.max(0,list.length-1));dirty=true;lastKey=null;refreshAll();scrollListToSelection();}
  function undo(){if(!undoStack.length)return;redoStack.push(snapshot());restore(undoStack.pop());}
  function redo(){if(!redoStack.length)return;undoStack.push(snapshot());restore(redoStack.pop());}

  // Toute modification passe par mutate(). opts.text : champ de texte (on ne reconstruit pas le formulaire, pour garder le focus).
  function mutate(fn,key,opts){
    const p=cur();if(!p)return;
    pushHistory(key);fn(p);dirty=true;
    if(opts&&opts.text){renderList();renderTabs();renderChips();updateStatus();schedulePreview();return;}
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
  const needsFix=p=>problems(p).length>0;

  // ---------- messages brefs (avec action facultative) ----------
  function toast(text,action){
    const t=el('div',{className:'pe-toast',role:'status'},el('span',{textContent:text}));
    if(action){const b=el('button',{type:'button',className:'pe-toast-btn',textContent:action.label});b.onclick=()=>{t.remove();action.run();};t.append(b);}
    els.toasts.append(t);
    while(els.toasts.children.length>3)els.toasts.firstChild.remove();
    setTimeout(()=>t.remove(),action?7000:3500);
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
        }catch(error){job.thumb.textContent='pas d’aperçu';job.thumb.classList.add('err');}
        job.done=true;
        await nextFrame();   // on laisse respirer le navigateur entre deux miniatures
      }
    }finally{pumping=false;}
  }

  // ---------- sélecteurs de pièces (un par onglet, construit à la première ouverture) ----------
  const sizeInputs=[];
  function buildPicker(slot){
    const items=cat()[slot.cat]||[];
    let kind='all';
    const search=el('input',{type:'search',className:'pe-input pe-psearch',placeholder:'Rechercher parmi '+plural(items.length,'pièce','pièces')+'…','aria-label':'Rechercher'});
    const count=el('span',{className:'pe-count'});
    const size=el('input',{type:'range',className:'pe-size',min:84,max:190,step:2,value:cardSize,title:'Taille des miniatures','aria-label':'Taille des miniatures'});
    size.oninput=()=>{cardSize=+size.value;els.pane.style.setProperty('--pe-card',cardSize+'px');sizeInputs.forEach(s=>{if(s!==size)s.value=cardSize;});};
    sizeInputs.push(size);
    const grid=el('div',{className:'pe-grid'});
    const note=el('div',{className:'pe-locked-note',textContent:'Tête moulée : les cheveux sont intégrés, donc ni coiffure ni casque.',hidden:true});
    const hint=el('div',{className:'pe-hint',textContent:slot.gear?'Une coiffure et un casque ne se portent pas ensemble : en choisir un retire l’autre.':''});
    const bar=el('div',{className:'pe-pbar'},search,count,el('span',{className:'pe-spacer'}),size);
    const cards=[];

    if(slot.id==='head'){
      const seg=el('div',{className:'pe-seg',role:'group','aria-label':'Type de tête'});
      [['all','Toutes'],['std','Classiques'],['molded','Moulées']].forEach(([k,label])=>{
        const b=el('button',{type:'button',className:'pe-segbtn'+(k==='all'?' on':''),textContent:label});
        b.onclick=()=>{kind=k;[...seg.children].forEach(x=>x.classList.toggle('on',x===b));apply();};seg.append(b);
      });
      bar.insertBefore(seg,count);
    }

    const observer=new IntersectionObserver(entries=>entries.forEach(en=>{
      const job=en.target._job;if(!job)return;
      if(en.isIntersecting)enqueue(job);else dequeue(job);
    }),{root:els.pane,rootMargin:'160px'});

    const make=item=>{
      const thumb=el('span',{className:'pe-thumb',textContent:item?'…':'∅'});
      const label=el('span',{className:'pe-cardname',textContent:item?shortName(item.name):slot.none});
      const b=el('button',{type:'button',className:'pe-card',title:item?item.name+'\n'+item.file+(item.customHead?'\nTête moulée':''):slot.none},thumb,label);
      b.dataset.file=item?item.file:'';
      b._search=norm(item?item.name+' '+item.file:slot.none);
      b._molded=!!(item&&item.customHead);
      if(item){b._job={item,slot,thumb,done:false};observer.observe(b);}
      else b.classList.add('none');
      b.onclick=()=>choose(slot,item?item.file:null);
      grid.append(b);cards.push(b);
    };
    if(slot.none)make(null);
    items.forEach(make);

    function apply(){
      const t=norm(search.value.trim());let n=0;
      cards.forEach(c=>{
        const isNone=c.classList.contains('none');
        let show=!t||(!isNone&&c._search.includes(t));
        if(show&&kind!=='all'&&!isNone)show=(kind==='molded')===c._molded;
        c.hidden=!show;if(show&&!isNone)n++;
      });
      const filtered=!!t||kind!=='all';
      count.textContent=filtered?plural(n,'résultat','résultats'):'';
      if(filtered&&!n)grid.dataset.empty='Aucune pièce ne correspond.';else delete grid.dataset.empty;
    }
    search.oninput=apply;
    const pane=el('div',{className:'pe-picker',hidden:true},bar,note,hint,grid);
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

  // ---------- onglet couleurs : une zone à la fois, une seule palette ----------
  function buildColors(){
    colorsBuilt=true;
    const palette=API().palette();paletteInfo=new Map(palette.map(c=>[c.hex,c.name]));
    const pane=el('div',{className:'pe-picker pe-colors',hidden:true});

    const zones=el('div',{className:'pe-zones',role:'tablist','aria-label':'Zone à colorer'});
    ZONES.forEach(z=>{
      const d=el('span',{className:'pe-dotslot'}),val=el('small',{className:'pe-zval'});
      const b=el('button',{type:'button',className:'pe-zone',role:'tab',title:z.sub||''},d,el('span',{className:'pe-zt'},el('span',{textContent:z.label}),val));
      b.onclick=()=>{colorZone=z.id;syncColors();};
      zones.append(b);zoneRows.push({z,b,d,val});
    });

    const title=el('h3',{className:'pe-ptitle'}),value=el('span',{className:'pe-pvalue'});
    const used=el('div',{className:'pe-used'});
    const search=el('input',{type:'search',className:'pe-input pe-psearch',placeholder:'Rechercher une couleur…','aria-label':'Rechercher une couleur'});
    const box=el('div',{className:'pe-sw'});
    noneSwatch=el('button',{type:'button',className:'pe-swatch none',textContent:'✕'});
    noneSwatch.onclick=()=>mutate(p=>zoneOf(colorZone).set(p,null));
    box.append(noneSwatch);
    palette.forEach(c=>{
      const b=el('button',{type:'button',className:'pe-swatch',title:c.name+'  '+hex(c.hex)});
      b._hex=c.hex;b._search=norm(c.name+' '+hex(c.hex));b.style.background=hex(c.hex);
      b.onclick=()=>mutate(p=>zoneOf(colorZone).set(p,c.hex));
      box.append(b);swatches.push(b);
    });
    search.oninput=()=>{const t=norm(search.value.trim());swatches.forEach(s=>{s.hidden=!!t&&!s._search.includes(t);});};
    const warn=el('div',{className:'pe-warn',hidden:true});
    const hint=el('div',{className:'pe-hint',textContent:'Les motifs imprimés gardent leurs propres couleurs : seules les zones unies prennent celles-ci. Une couleur hors palette est remplacée par la plus proche.'});
    const pal=el('section',{className:'pe-pal'},el('div',{className:'pe-phead'},title,value),used,search,box,warn,hint);
    pane.append(zones,pal);
    els.pane.append(pane);
    pickers.colors={pane};colorUi={title,value,used,warn};
  }
  function syncColors(){
    const p=cur();if(!p||!colorsBuilt)return;
    const gearOn=gearActive(p);
    zoneRows.forEach(r=>{
      const v=r.z.get(p);
      r.b.hidden=!!(r.z.gear&&!gearOn);
      r.d.replaceChildren(dot(v));
      r.val.textContent=colorName(v);
    });
    if(zoneOf(colorZone).gear&&!gearOn)colorZone='skin';
    const z=zoneOf(colorZone),v=z.get(p);
    zoneRows.forEach(r=>{const on=r.z.id===z.id;r.b.classList.toggle('on',on);r.b.setAttribute('aria-selected',String(on));});
    colorUi.title.textContent=z.label+(z.sub?' ('+z.sub+')':'');
    colorUi.value.textContent=v===MIXED?'couleurs différentes':v==null?'— '+(z.none||'par défaut'):colorName(v)+'  '+hex(v);
    noneSwatch.hidden=!z.none;noneSwatch.title='Aucune : '+(z.none||'');
    noneSwatch.classList.toggle('on',v==null);noneSwatch.setAttribute('aria-pressed',String(v==null));
    swatches.forEach(s=>{const on=s._hex===v;s.classList.toggle('on',on);s.setAttribute('aria-pressed',String(on));});
    const out=typeof v==='number'&&!paletteInfo.has(v);colorUi.warn.hidden=!out;
    if(out)colorUi.warn.textContent='Cette couleur n’est pas dans la palette du jeu : la plus proche sera utilisée.';
    // couleurs déjà utilisées par ce personnage : un clic pour les réappliquer à la zone choisie
    const seen=[];[p.skin,p.colors.torso,p.colors.sleeves,p.colors.legs,p.colors.hands,p.colors.hips,p.colors.neck,p.colors.hair].forEach(c=>{if(typeof c==='number'&&!seen.includes(c))seen.push(c);});
    colorUi.used.hidden=seen.length<2;colorUi.used.textContent='';
    if(seen.length>1){
      colorUi.used.append(el('span',{className:'pe-usedlabel',textContent:'Déjà utilisées'}));
      seen.forEach(c=>{
        const b=el('button',{type:'button',className:'pe-usedchip',title:colorName(c)+'  '+hex(c)},dot(c));
        b.onclick=()=>mutate(q2=>z.set(q2,c));colorUi.used.append(b);
      });
    }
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
      const canvas=await API().preview(clone(p),300);
      if(token!==pvToken)return;
      if(!canvas)throw new Error('aperçu indisponible');
      canvas.className='pe-pv-canvas';els.pvHolder.replaceChildren(canvas);els.pvMsg.hidden=true;
    }catch(error){
      if(token!==pvToken)return;
      els.pvHolder.replaceChildren();els.pvMsg.hidden=false;
      els.pvMsg.textContent=/catalogue/i.test(error.message)?'Une pièce de ce préréglage est absente des catalogues.':'Aperçu impossible : '+error.message;
    }finally{if(token===pvToken)els.pv.classList.remove('busy');}
  }

  // ---------- liste des préréglages ----------
  // Silhouette : tête (peau), torse, manches, jambes ; un bonnet de la couleur des cheveux si coiffure ou casque.
  function figure(p){
    const c=p.colors||{},fill=v=>v!=null?hex(v):'#7b8594',torso=fill(c.torso!=null?c.torso:Palette.defaults.body);
    const sleeves=c.sleeves!=null?fill(c.sleeves):torso,legs=fill(c.legs!=null?c.legs:Palette.defaults.body);
    const hands=fill(c.hands!=null?c.hands:p.skin);
    const hair=gearActive(p)?'<rect x="7.2" y="0.6" width="9.6" height="4.6" rx="2.2" fill="'+fill(c.hair!=null?c.hair:Palette.defaults.hair)+'"/>':'';
    const s=el('span',{className:'pe-fig'});
    s.innerHTML='<svg viewBox="0 0 24 32" width="24" height="32" aria-hidden="true" stroke="rgba(255,255,255,.28)" stroke-width=".6">'+
      '<rect x="8" y="1.5" width="8" height="8" rx="2.2" fill="'+fill(p.skin)+'"/>'+hair+
      '<rect x="6" y="10.5" width="12" height="10" rx="1.4" fill="'+torso+'"/>'+
      '<rect x="2" y="10.5" width="4" height="9" rx="1.4" fill="'+sleeves+'"/><rect x="18" y="10.5" width="4" height="9" rx="1.4" fill="'+sleeves+'"/>'+
      '<rect x="2" y="19" width="4" height="2" rx="1" fill="'+hands+'"/><rect x="18" y="19" width="4" height="2" rx="1" fill="'+hands+'"/>'+
      '<rect x="6.5" y="21" width="11" height="10" rx="1.4" fill="'+legs+'"/></svg>';
    return s;
  }
  const filtering=()=>!!norm(filter.trim())||view!=='all';
  function setView(k){view=k;if(els.segs)Object.entries(els.segs).forEach(([id,b])=>b.classList.toggle('on',id===k));}
  function renderList(){
    els.list.textContent='';
    const t=norm(filter.trim());let shown=0;
    const nBad=list.filter(needsFix).length,nOff=list.filter(p=>p.disabled).length;
    els.segs.all.lastChild.textContent=String(list.length);
    els.segs.bad.lastChild.textContent=String(nBad);els.segs.off.lastChild.textContent=String(nOff);
    els.segs.bad.disabled=!nBad&&view!=='bad';els.segs.off.disabled=!nOff&&view!=='off';
    list.forEach((p,i)=>{
      const text=!t||norm((p.name||'')+' '+(p.subtitle||'')).includes(t);
      const kindOk=view==='all'||(view==='bad'&&needsFix(p))||(view==='off'&&p.disabled);
      if(!(text&&kindOk)&&i!==sel)return;
      shown++;
      const fix=problems(p);
      const b=el('button',{type:'button',className:'pe-item'+(i===sel?' on':'')+(p.disabled?' off':''),draggable:!filtering()},
        el('span',{className:'pe-grip',title:'Glisser pour réordonner'},ico('grip',14)),
        figure(p),
        el('span',{className:'pe-itxt'},el('strong',{textContent:p.name||'Sans nom'}),el('small',{textContent:p.subtitle||'—'})),
        p.disabled?el('span',{className:'pe-tag',textContent:'Masqué'}):null,
        fix.length?el('span',{className:'pe-badge',title:'Absent des catalogues : '+fix.join(', ')},ico('warn',15)):null);
      b.onclick=()=>select(i);
      b.onkeydown=e=>{
        if(e.altKey||e.ctrlKey||e.metaKey)return;
        const d=e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0;
        if(!d)return;
        e.preventDefault();
        const j=Math.max(0,Math.min(list.length-1,i+d));
        if(j!==sel){select(j);const on=els.list.querySelector('.pe-item.on');if(on)on.focus();}
      };
      bindDrag(b,i);els.list.append(b);
    });
    if(!shown)els.list.append(el('div',{className:'pe-empty'},
      el('div',{textContent:list.length?'Aucun résultat.':'Aucun préréglage.'}),
      list.length?null:el('small',{textContent:'Créez-en un avec « Nouveau » ou « Depuis mon personnage ».'})));
  }
  const scrollListToSelection=()=>{const on=els.list.querySelector('.pe-item.on');if(on)on.scrollIntoView({block:'nearest'});};
  function select(i){
    if(i===sel)return;sel=i;lastKey=null;refreshAll();scrollListToSelection();
  }
  // glisser-déposer : un trait indique où le préréglage sera inséré (désactivé tant qu'un filtre masque une partie de la liste)
  function clearDrop(){els.list.querySelectorAll('.drop-before,.drop-after,.drag').forEach(n=>n.classList.remove('drop-before','drop-after','drag'));}
  function bindDrag(b,i){
    b.addEventListener('dragstart',e=>{
      if(filtering()){e.preventDefault();return;}
      dragFrom=i;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(i));b.classList.add('drag');
    });
    b.addEventListener('dragend',()=>{dragFrom=-1;dropAt=-1;clearDrop();});
    b.addEventListener('dragover',e=>{
      if(dragFrom<0)return;
      e.preventDefault();e.dataTransfer.dropEffect='move';
      const r=b.getBoundingClientRect(),after=e.clientY>r.top+r.height/2;
      dropAt=i+(after?1:0);
      els.list.querySelectorAll('.drop-before,.drop-after').forEach(n=>n.classList.remove('drop-before','drop-after'));
      b.classList.add(after?'drop-after':'drop-before');
    });
    b.addEventListener('drop',e=>{
      if(dragFrom<0)return;
      e.preventDefault();const from=dragFrom,to=dropAt;dragFrom=-1;dropAt=-1;clearDrop();reorder(from,to);
    });
  }
  function reorder(from,to){
    if(from<0||to<0||to===from||to===from+1)return;
    pushHistory();
    const [p]=list.splice(from,1),at=to>from?to-1:to;
    list.splice(at,0,p);sel=at;dirty=true;refreshAll();scrollListToSelection();
  }

  // ---------- panneau de droite : aperçu et identité ----------
  function renderChips(){
    const p=cur();els.chips.textContent='';
    if(!p)return;
    const gearOn=gearActive(p);
    ZONES.filter(z=>!z.combo&&(!z.gear||gearOn)).forEach(z=>{
      const b=el('button',{type:'button',className:'pe-chip',title:'Changer la couleur : '+z.label.toLowerCase()},dot(z.get(p)),el('span',{textContent:z.label}));
      b.onclick=()=>{colorZone=z.id;showTab('colors');};
      els.chips.append(b);
    });
  }
  function renderIdentity(){
    const p=cur();
    els.side.classList.toggle('empty',!p);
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
    issues.forEach(m=>els.issues.append(el('div',{textContent:m})));
  }

  // ---------- onglets ----------
  function renderTabs(){
    const p=cur();
    els.tabs.forEach(({btn,slot,value})=>{
      if(slot==='colors'){
        value.textContent='';
        if(p){value.append(dot(p.skin));value.append(dot(p.colors.torso));value.append(dot(p.colors.legs));}
        return;
      }
      const s=SLOTS.find(x=>x.id===slot),has=p?p[s.field]:null,molded=!!(p&&s.gear&&isMolded(p));
      value.textContent=!p?'—':molded?'intégrée à la tête':has?nameOf(s.cat,has):(s.none||'—');
      btn.title=s.label+' : '+value.textContent;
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
      if(on)requestAnimationFrame(()=>on.scrollIntoView({block:'center'}));
    }
    els.pane.scrollTop=0;
  }
  function updateStatus(){
    const n=list.length;
    els.status.textContent=dirty?'Modifications non enregistrées':'Enregistré';
    els.status.classList.toggle('dirty',dirty);
    els.saveBtn.disabled=!dirty;
    els.undo.disabled=!undoStack.length;els.redo.disabled=!redoStack.length;
    const has=!!cur();
    [els.dup,els.del,els.try].forEach(b=>{b.disabled=!has;});
    els.count.textContent=plural(n,'préréglage','préréglages');
  }
  // met à jour uniquement ce qui a changé : aucun sélecteur n'est reconstruit
  function refreshAll(){
    renderList();renderIdentity();renderTabs();renderChips();updateStatus();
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
    filter='';setView('all');els.filter.value='';
    refreshAll();scrollListToSelection();
    els.name.focus();els.name.select();
  }
  function duplicate(){
    const p=cur();if(!p)return;
    const c=clone(p);c.name=(p.name||'Sans nom')+' (copie)';add(c,sel+1);
  }
  function move(d){
    const j=sel+d;if(j<0||j>=list.length||filtering())return;
    pushHistory();[list[sel],list[j]]=[list[j],list[sel]];sel=j;dirty=true;refreshAll();scrollListToSelection();
  }
  function remove(){
    const p=cur();if(!p)return;
    const name=p.name||'Sans nom';
    pushHistory();list.splice(sel,1);sel=Math.max(0,Math.min(sel,list.length-1));dirty=true;refreshAll();
    toast('« '+name+' » supprimé.',{label:'Annuler',run:undo});
  }
  function save(){
    const empty=list.findIndex(p=>!String(p.name||'').trim());
    if(empty>=0){setView('all');filter='';els.filter.value='';sel=empty;refreshAll();toast('Chaque préréglage doit avoir un nom.');els.name.focus();return false;}
    const n=API().commit(clone(list));dirty=false;updateStatus();
    toast('Enregistré dans ce navigateur : '+plural(n,'préréglage affiché','préréglages affichés')+' dans le menu.');
    return true;
  }
  function showExport(){
    els.code.value=exportCode(list);els.exportInfo.textContent='Collez ce bloc dans character-presets.js à la place du bloc existant (entre les deux lignes « === PRESETS »). '+plural(list.length,'préréglage','préréglages')+'.';
    els.exportBox.hidden=false;els.code.focus();els.code.select();
  }
  async function copy(){
    try{await navigator.clipboard.writeText(els.code.value);}
    catch(e){els.code.select();try{document.execCommand('copy');}catch(error){}}
    els.copyBtn.textContent='Copié';setTimeout(()=>{els.copyBtn.textContent='Copier le code';},1500);
  }
  function download(){
    const a=el('a',{href:URL.createObjectURL(new Blob([els.code.value],{type:'text/javascript'})),download:'presets-export.js'});
    document.body.append(a);a.click();a.remove();
  }
  function close(){
    if(dirty&&!confirm('Fermer sans enregistrer les modifications ?'))return;
    root.hidden=true;queue.length=0;clearTimeout(pvTimer);pvToken++;
  }
  const toggleMenu=force=>{els.menu.hidden=force!=null?!force:!els.menu.hidden;};

  // ---------- styles ----------
  const CSS=`
.pe-root{--bg:#12161c;--panel:#1a2029;--raised:#232b37;--raised2:#2c3544;--line:#303a4a;--text:#e8ecf2;--mute:#9aa6b8;--accent:#3d8bfd;--accent-soft:rgba(61,139,253,.17);--warn:#f2b24c;--danger:#ff8a98;
  position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(5,7,10,.72);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--text)}
.pe-root[hidden],.pe-root [hidden]{display:none!important}
.pe-root *{box-sizing:border-box}
.pe-ico{display:inline-flex;flex:none}
.pe-spacer{flex:1}
.pe-win{position:relative;width:min(1380px,98vw);height:min(880px,96vh);display:grid;grid-template-rows:auto minmax(0,1fr);background:var(--bg);border:1px solid var(--line);border-radius:14px;overflow:hidden;box-shadow:0 20px 70px rgba(0,0,0,.7)}
.pe-top{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:10px 14px;background:var(--panel);border-bottom:1px solid var(--line)}
.pe-title{margin:0 4px 0 0;font-size:15px;font-weight:650}
.pe-status{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;color:var(--mute)}
.pe-status::before{content:'';width:8px;height:8px;border-radius:50%;background:#54c995}
.pe-status.dirty{color:var(--warn)}.pe-status.dirty::before{background:var(--warn)}
.pe-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:32px;padding:0 12px;font:inherit;font-size:13px;color:inherit;background:var(--raised);border:1px solid var(--line);border-radius:8px;cursor:pointer;white-space:nowrap}
.pe-btn:hover:not(:disabled){background:var(--raised2)}.pe-btn:disabled{opacity:.4;cursor:default}
.pe-btn.icon{width:32px;padding:0}
.pe-btn.pri{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}.pe-btn.pri:hover:not(:disabled){background:#5a9dff}
.pe-btn.pri:disabled{background:var(--raised);border-color:var(--line);color:var(--mute);font-weight:400}
.pe-btn.dan{color:var(--danger)}
.pe-btn:focus-visible,.pe-card:focus-visible,.pe-item:focus-visible,.pe-tab:focus-visible,.pe-swatch:focus-visible,.pe-zone:focus-visible,.pe-chip:focus-visible,.pe-segbtn:focus-visible,.pe-usedchip:focus-visible{outline:2px solid #7fb2ff;outline-offset:1px}
.pe-input{width:100%;height:34px;padding:0 10px;font:inherit;color:inherit;background:#0f1318;border:1px solid var(--line);border-radius:8px}
.pe-input:focus{outline:2px solid var(--accent);outline-offset:-1px;border-color:transparent}
.pe-body{display:grid;grid-template-columns:272px minmax(0,1fr) 340px;grid-template-areas:"left main side";min-height:0}
.pe-left{grid-area:left;display:flex;flex-direction:column;min-height:0;background:var(--panel);border-right:1px solid var(--line)}
.pe-main{grid-area:main;display:flex;flex-direction:column;min-width:0;min-height:0}
.pe-side{grid-area:side;display:flex;flex-direction:column;gap:14px;min-height:0;overflow:auto;padding:16px;background:var(--panel);border-left:1px solid var(--line)}
.pe-left-head{display:flex;flex-direction:column;gap:8px;padding:12px 12px 8px}
.pe-seg{display:flex;gap:4px;flex-wrap:wrap}
.pe-segbtn{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;font:inherit;font-size:12.5px;color:var(--mute);background:transparent;border:1px solid var(--line);border-radius:99px;cursor:pointer}
.pe-segbtn em{font-style:normal;font-size:11.5px;opacity:.8}
.pe-segbtn:hover:not(:disabled){color:var(--text);background:var(--raised)}
.pe-segbtn.on{color:var(--text);background:var(--accent-soft);border-color:var(--accent)}
.pe-segbtn:disabled{opacity:.35;cursor:default}
.pe-list{flex:1;min-height:0;overflow:auto;padding:2px 8px 8px}
.pe-item{position:relative;display:flex;align-items:center;gap:8px;width:100%;margin:0 0 2px;padding:6px 8px 6px 2px;text-align:left;font:inherit;color:inherit;background:transparent;border:1px solid transparent;border-radius:9px;cursor:pointer}
.pe-item:hover{background:var(--raised)}.pe-item.on{background:var(--accent-soft);border-color:var(--accent)}
.pe-item.off .pe-itxt,.pe-item.off .pe-fig{opacity:.5}
.pe-item.drag{opacity:.4}
.pe-item.drop-before::before,.pe-item.drop-after::after{content:'';position:absolute;left:6px;right:6px;height:3px;border-radius:2px;background:var(--accent)}
.pe-item.drop-before::before{top:-3px}.pe-item.drop-after::after{bottom:-3px}
.pe-grip{display:inline-flex;flex:none;width:16px;justify-content:center;color:var(--mute);opacity:0;cursor:grab}
.pe-item:hover .pe-grip{opacity:.7}
.pe-fig{display:inline-flex;flex:none;width:28px;justify-content:center}
.pe-itxt{flex:1;min-width:0;display:flex;flex-direction:column}
.pe-itxt strong{font-weight:600;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pe-itxt small{font-size:12px;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pe-tag{flex:none;padding:1px 7px;font-size:11.5px;color:var(--mute);border:1px solid var(--line);border-radius:99px}
.pe-badge{display:inline-flex;flex:none;color:var(--warn)}
.pe-empty{padding:28px 12px;text-align:center;color:var(--mute);font-size:13px}.pe-empty small{display:block;margin-top:6px;font-size:12px}
.pe-tools{display:flex;gap:6px;padding:10px 12px;border-top:1px solid var(--line)}
.pe-tools .pri{flex:1}
.pe-count{font-size:12px;color:var(--mute)}
.pe-listcount{padding:0 14px 8px;font-size:12px;color:var(--mute)}
.pe-tabs{display:flex;gap:2px;padding:8px 14px 0;overflow-x:auto;background:var(--panel);border-bottom:1px solid var(--line);scrollbar-width:thin}
.pe-tab{flex:1 1 0;min-width:100px;max-width:210px;padding:7px 12px 8px;text-align:left;font:inherit;color:inherit;background:transparent;border:1px solid transparent;border-bottom:none;border-radius:9px 9px 0 0;cursor:pointer;position:relative;top:1px}
.pe-tab:hover{background:var(--raised)}
.pe-tab.on{background:var(--bg);border-color:var(--line)}
.pe-tab.on::after{content:'';position:absolute;left:10px;right:10px;top:0;height:2px;border-radius:2px;background:var(--accent)}
.pe-tab b{display:block;font-size:12px;font-weight:500;color:var(--mute)}
.pe-tab span{display:block;min-height:20px;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pe-tab .pe-dot{display:inline-block;margin-right:3px}
.pe-tab.dim{opacity:.5}.pe-tab.warn b::after{content:' ⚠';color:var(--warn)}
.pe-pane{--pe-card:118px;position:relative;flex:1;min-height:0;overflow:auto;padding:14px 18px 20px;background:var(--bg)}
.pe-nopreset{padding:48px 20px;text-align:center;color:var(--mute)}
.pe-pbar{position:sticky;top:-14px;z-index:2;display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:-14px -18px 12px;padding:10px 18px;background:var(--bg);border-bottom:1px solid var(--line)}
.pe-psearch{width:300px;max-width:100%}
.pe-size{width:110px;accent-color:var(--accent)}
.pe-hint{margin:0 0 10px;font-size:12.5px;color:var(--mute)}.pe-hint:empty{display:none}
.pe-locked-note{margin:0 0 12px;padding:9px 12px;border-radius:8px;background:rgba(242,178,76,.1);border:1px solid rgba(242,178,76,.35);color:#ffc77d;font-size:13px}
.pe-picker.locked .pe-grid{opacity:.35;pointer-events:none}
.pe-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(var(--pe-card),1fr));gap:8px}
.pe-grid[data-empty]::after{content:attr(data-empty);grid-column:1/-1;padding:24px;text-align:center;color:var(--mute)}
.pe-card{content-visibility:auto;contain-intrinsic-size:auto 160px;display:flex;flex-direction:column;align-items:center;gap:6px;min-width:0;padding:7px;font:inherit;color:inherit;background:var(--raised);border:1px solid var(--line);border-radius:10px;cursor:pointer}
.pe-card:hover{border-color:#6ea6ff;background:var(--raised2)}
.pe-card.on{border-color:var(--accent);background:var(--accent-soft);box-shadow:0 0 0 1px var(--accent)}
.pe-thumb{display:flex;align-items:center;justify-content:center;width:100%;aspect-ratio:1;border-radius:7px;background:#0f1318;font-size:11.5px;color:var(--mute);text-align:center;overflow:hidden}
.pe-thumb img{width:100%;height:100%;object-fit:contain}.pe-thumb.err{padding:4px;font-size:11px}
.pe-card.none .pe-thumb{font-size:26px}
.pe-cardname{width:100%;font-size:12px;line-height:1.25;text-align:center;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
.pe-colors{display:grid;grid-template-columns:232px minmax(0,1fr);gap:22px;align-items:start}
.pe-colors[hidden]{display:none}
.pe-zones{display:flex;flex-direction:column;gap:3px;position:sticky;top:0}
.pe-zone{display:flex;align-items:center;gap:10px;padding:8px 10px;text-align:left;font:inherit;color:inherit;background:transparent;border:1px solid transparent;border-radius:9px;cursor:pointer}
.pe-zone:hover{background:var(--raised)}.pe-zone.on{background:var(--accent-soft);border-color:var(--accent)}
.pe-zt{display:flex;flex-direction:column;min-width:0;font-size:13.5px}
.pe-zval{font-size:12px;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pe-dotslot{display:inline-flex;flex:none}
.pe-dot{display:inline-block;flex:none;width:18px;height:18px;border-radius:50%;border:1px solid rgba(255,255,255,.3);vertical-align:middle}
.pe-dot.none{background:transparent;border:1.5px dashed #7b8594}
.pe-dot.mixed{background:conic-gradient(#d33 0 33%,#3a7 0 66%,#38d 0)}
.pe-zone .pe-dot{width:24px;height:24px}
.pe-phead{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin-bottom:10px}
.pe-ptitle{margin:0;font-size:16px;font-weight:650}
.pe-pvalue{font-size:13px;color:var(--mute)}
.pe-used{display:flex;align-items:center;gap:6px;margin-bottom:12px;flex-wrap:wrap}
.pe-usedlabel{margin-right:4px;font-size:12.5px;color:var(--mute)}
.pe-usedchip{display:inline-flex;padding:3px;background:transparent;border:1px solid var(--line);border-radius:99px;cursor:pointer}
.pe-usedchip:hover{border-color:#6ea6ff}
.pe-pal .pe-psearch{margin-bottom:12px}
.pe-sw{display:flex;flex-wrap:wrap;gap:6px}
.pe-swatch{width:36px;height:36px;padding:0;border-radius:8px;border:2px solid rgba(0,0,0,.45);cursor:pointer;font:inherit;color:inherit}
.pe-swatch:hover{transform:scale(1.1)}
.pe-swatch.on{outline:3px solid #7fb2ff;outline-offset:2px}
.pe-swatch.none{background:transparent;border:2px dashed #7b8594;font-size:14px}
.pe-warn{margin-top:10px;font-size:12.5px;color:var(--warn)}
.pe-pal .pe-hint{margin-top:16px}
.pe-pv{position:relative;align-self:center;width:min(100%,280px);aspect-ratio:1;border-radius:50%;background:radial-gradient(circle at 50% 38%,#2b3544,#10141a 72%);border:1px solid var(--line);overflow:hidden}
.pe-pvholder{width:100%;height:100%}
.pe-pv-canvas{display:block;width:100%;height:100%}
.pe-pv.busy::after{content:'';position:absolute;inset:0;background:rgba(16,20,26,.55)}
.pe-pv.busy::before{content:'';position:absolute;z-index:1;top:50%;left:50%;width:28px;height:28px;margin:-14px 0 0 -14px;border:3px solid #4a5361;border-top-color:#7fb2ff;border-radius:50%;animation:pe-spin .7s linear infinite}
@keyframes pe-spin{to{transform:rotate(360deg)}}
.pe-pvmsg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:28px;text-align:center;font-size:12.5px;color:var(--warn)}
.pe-mid{display:flex;flex-direction:column;gap:14px;min-width:0}
.pe-chips{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.pe-chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px 0 5px;font:inherit;font-size:12.5px;color:inherit;background:var(--raised);border:1px solid var(--line);border-radius:99px;cursor:pointer}
.pe-chip:hover{border-color:#6ea6ff;background:var(--raised2)}
.pe-chip .pe-dot{width:16px;height:16px}
.pe-fields{display:flex;flex-direction:column;gap:12px}
.pe-flabel{display:block;margin:0 0 4px;font-size:12.5px;color:var(--mute)}
.pe-switch{display:flex;align-items:center;gap:10px;font-size:13px;cursor:pointer}
.pe-switch input{appearance:none;-webkit-appearance:none;flex:none;position:relative;width:34px;height:20px;margin:0;border-radius:99px;background:#3a4455;cursor:pointer;transition:background .15s}
.pe-switch input::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .15s}
.pe-switch input:checked{background:var(--accent)}.pe-switch input:checked::after{transform:translateX(14px)}
.pe-switch input:focus-visible{outline:2px solid #7fb2ff;outline-offset:2px}
.pe-issues{display:flex;flex-direction:column;gap:4px;padding:9px 11px;border-radius:8px;background:rgba(242,178,76,.1);border:1px solid rgba(242,178,76,.35);color:#ffc77d;font-size:12.5px}
.pe-side.empty>*{display:none}
.pe-menu{position:absolute;z-index:6;top:50px;right:52px;width:300px;padding:6px;background:var(--raised);border:1px solid var(--line);border-radius:10px;box-shadow:0 12px 36px rgba(0,0,0,.5)}
.pe-menuitem{display:block;width:100%;padding:8px 10px;text-align:left;font:inherit;font-size:13px;color:inherit;background:transparent;border:0;border-radius:7px;cursor:pointer}
.pe-menuitem:hover{background:var(--raised2)}.pe-menuitem.dan{color:var(--danger)}
.pe-keys{margin:6px 0 0;padding:10px 10px 6px;border-top:1px solid var(--line);font-size:12.5px;color:var(--mute)}
.pe-keys div{display:flex;justify-content:space-between;gap:12px;margin-bottom:5px}
.pe-keys kbd{font:11.5px ui-monospace,Menlo,monospace;color:var(--text)}
.pe-toasts{position:absolute;z-index:8;left:50%;bottom:18px;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;pointer-events:none}
.pe-toast{display:flex;align-items:center;gap:14px;max-width:min(560px,92vw);padding:9px 14px;font-size:13px;background:#0b0e12;border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.5);pointer-events:auto}
.pe-toast-btn{font:inherit;font-size:13px;font-weight:600;color:#7fb2ff;background:transparent;border:0;cursor:pointer}
.pe-export{position:absolute;inset:0;z-index:7;display:flex;flex-direction:column;gap:12px;padding:20px 22px;background:var(--bg)}
.pe-export h3{margin:0;font-size:16px}
.pe-export p{margin:0;font-size:13px;color:var(--mute)}
.pe-code{flex:1;min-height:0;width:100%;resize:none;padding:12px;border-radius:8px;border:1px solid var(--line);background:#0b0e12;color:inherit;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre}
.pe-export-bar{display:flex;gap:8px}
@media (max-width:1180px){
  .pe-body{grid-template-columns:248px minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);grid-template-areas:"left side" "left main"}
  .pe-side{flex-direction:row;align-items:center;gap:16px;padding:12px 16px;overflow:visible;border-left:none;border-bottom:1px solid var(--line)}
  .pe-pv{width:150px;flex:none;align-self:center}
  .pe-mid{flex:1;gap:10px}
  .pe-chips{justify-content:flex-start}
  .pe-colors{grid-template-columns:1fr}.pe-zones{position:static;flex-direction:row;flex-wrap:wrap}
}
@media (max-width:760px){
  .pe-win{width:100vw;height:100vh;border-radius:0}
  .pe-body{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(110px,24vh) minmax(0,1fr);grid-template-areas:"side" "left" "main"}
  .pe-left{border-right:none;border-bottom:1px solid var(--line)}
  .pe-side{flex-wrap:wrap;gap:10px;padding:10px 12px}
  .pe-pv{width:84px}
  .pe-mid{flex:1 1 220px}
  .pe-chips,.pe-fields .pe-switch,.pe-fields>div:nth-child(2){display:none}
  .pe-top .pe-title,.pe-status{display:none}
  .pe-psearch{width:100%}
}
@media (prefers-reduced-motion:reduce){.pe-pv.busy::before{animation:none}.pe-swatch:hover{transform:none}.pe-switch input,.pe-switch input::after{transition:none}}
`;

  // ---------- construction de la fenêtre ----------
  function build(){
    document.head.append(el('style',{textContent:CSS}));
    const btn=(label,fn,cls,title,icon)=>{
      const b=el('button',{type:'button',className:'pe-btn'+(cls?' '+cls:''),title:title||'',onclick:fn});
      if(icon)b.append(ico(icon));
      if(label)b.append(el('span',{textContent:label}));
      else if(title)b.setAttribute('aria-label',title);
      return b;
    };

    // barre du haut
    els.status=el('span',{className:'pe-status',role:'status'});
    els.undo=btn('',undo,'icon','Annuler (Ctrl+Z)','undo');els.redo=btn('',redo,'icon','Rétablir (Ctrl+Y)','redo');
    els.saveBtn=btn('Enregistrer',()=>save(),'pri','Enregistrer dans ce navigateur (Ctrl+S)');
    els.more=btn('',()=>toggleMenu(),'icon','Plus d’actions','more');
    const top=el('header',{className:'pe-top'},
      el('h2',{className:'pe-title',textContent:'Éditeur de préréglages'}),els.status,el('span',{className:'pe-spacer'}),
      els.undo,els.redo,els.saveBtn,
      btn('Exporter le code',showExport,'','Générer le bloc à coller dans character-presets.js'),
      els.more,btn('',close,'icon','Fermer (Échap)','close'));

    // menu « plus d'actions » : retour au fichier + rappel des raccourcis
    const revert=el('button',{type:'button',className:'pe-menuitem dan',textContent:'Revenir au fichier d’origine…'});
    revert.onclick=()=>{toggleMenu(false);if(confirm('Abandonner toutes les modifications faites avec l’éditeur et revenir au contenu de character-presets.js ? (la page se recharge)'))API().reset();};
    const key=(k,t)=>el('div',null,el('span',{textContent:t}),el('kbd',{textContent:k}));
    els.menu=el('div',{className:'pe-menu',hidden:true,role:'menu'},revert,
      el('div',{className:'pe-keys'},key('Ctrl+S','Enregistrer'),key('Ctrl+Z / Ctrl+Y','Annuler / rétablir'),key('Ctrl+D','Dupliquer'),
        key('↑ / ↓','Préréglage précédent / suivant'),key('Alt+↑ / Alt+↓','Déplacer dans la liste'),key('Échap','Fermer')));

    // colonne de gauche : liste
    els.filter=el('input',{type:'search',className:'pe-input',placeholder:'Filtrer les préréglages…','aria-label':'Filtrer les préréglages'});
    els.filter.oninput=()=>{filter=els.filter.value;renderList();};
    els.segs={};
    const seg=el('div',{className:'pe-seg',role:'group','aria-label':'Afficher'});
    [['all','Tous'],['bad','À corriger'],['off','Masqués']].forEach(([k,label])=>{
      const b=el('button',{type:'button',className:'pe-segbtn'+(k==='all'?' on':'')},el('span',{textContent:label}),el('em',{textContent:'0'}));
      b.onclick=()=>{setView(k);renderList();};
      seg.append(b);els.segs[k]=b;
    });
    els.count=el('div',{className:'pe-listcount'});
    els.list=el('div',{className:'pe-list'});
    els.dup=btn('',duplicate,'icon','Dupliquer (Ctrl+D)','copy');
    els.del=btn('',remove,'icon dan','Supprimer (annulable)','trash');
    const left=el('div',{className:'pe-left'},
      el('div',{className:'pe-left-head'},els.filter,seg),els.count,els.list,
      el('div',{className:'pe-tools'},
        btn('Nouveau',()=>add(newPreset()),'pri','Créer un préréglage','plus'),
        btn('',()=>add(API().snapshot()),'icon','Créer depuis mon personnage (copie le personnage affiché dans le jeu)','user'),
        els.dup,els.del));

    // colonne centrale : onglets de pièces + contenu
    els.tabs=[];
    const tabBar=el('div',{className:'pe-tabs',role:'tablist','aria-label':'Pièces du personnage'});
    [...SLOTS.map(s=>({id:s.id,label:s.label})),{id:'colors',label:'Couleurs'}].forEach(t=>{
      const value=el('span',{textContent:'—'});
      const b=el('button',{type:'button',className:'pe-tab',role:'tab'},el('b',{textContent:t.label}),value);
      b.onclick=()=>showTab(t.id);tabBar.append(b);
      els.tabs.push({btn:b,slot:t.id,value});
    });
    els.pane=el('div',{className:'pe-pane'});
    els.noPreset=el('div',{className:'pe-nopreset',textContent:'Aucun préréglage à modifier. Créez-en un avec « Nouveau », ou copiez votre personnage actuel.',hidden:true});
    els.pane.append(els.noPreset);
    const main=el('div',{className:'pe-main'},tabBar,els.pane);

    // colonne de droite : aperçu et identité
    els.pvHolder=el('div',{className:'pe-pvholder'});els.pvMsg=el('div',{className:'pe-pvmsg',hidden:true});
    els.pv=el('div',{className:'pe-pv'},els.pvHolder,els.pvMsg);
    els.chips=el('div',{className:'pe-chips'});
    els.name=el('input',{type:'text',className:'pe-input',maxLength:40,'aria-label':'Nom'});
    els.name.oninput=()=>mutate(p=>{p.name=els.name.value;},'name'+sel,{text:true});
    els.sub=el('input',{type:'text',className:'pe-input',maxLength:40,'aria-label':'Sous-titre'});
    els.sub.oninput=()=>mutate(p=>{p.subtitle=els.sub.value;},'sub'+sel,{text:true});
    els.disabled=el('input',{type:'checkbox'});
    els.disabled.onchange=()=>mutate(p=>{if(els.disabled.checked)p.disabled=true;else{delete p.disabled;delete p.disabledReason;}});
    els.reason=el('input',{type:'text',className:'pe-input',placeholder:'Raison (facultatif)','aria-label':'Raison du masquage'});
    els.reason.oninput=()=>mutate(p=>{if(els.reason.value)p.disabledReason=els.reason.value;else delete p.disabledReason;},'reason'+sel,{text:true});
    els.try=btn('Essayer sur mon personnage',()=>{if(cur()){API().apply(clone(cur()));toast('Appliqué à votre personnage.');}},'pri','Applique ce préréglage au personnage du jeu','play');
    els.issues=el('div',{className:'pe-issues',hidden:true});
    const lab=(t,input)=>el('div',null,el('span',{className:'pe-flabel',textContent:t}),input);
    const fields=el('div',{className:'pe-fields'},
      lab('Nom',els.name),lab('Sous-titre (univers, série…)',els.sub),els.try,
      el('label',{className:'pe-switch'},els.disabled,el('span',{textContent:'Masquer dans le jeu'})),els.reason,els.issues);
    els.side=el('aside',{className:'pe-side'},els.pv,el('div',{className:'pe-mid'},els.chips,fields));

    // fenêtre d'export
    els.code=el('textarea',{className:'pe-code',readOnly:true,spellcheck:false,'aria-label':'Code à coller'});
    els.exportInfo=el('p');
    els.copyBtn=btn('Copier le code',copy,'pri');
    els.exportBox=el('div',{className:'pe-export',hidden:true},
      el('h3',{textContent:'Exporter pour rendre les préréglages définitifs'}),els.exportInfo,
      els.code,el('div',{className:'pe-export-bar'},els.copyBtn,btn('Télécharger',download),btn('Retour à l’édition',()=>{els.exportBox.hidden=true;})));
    els.toasts=el('div',{className:'pe-toasts'});

    const win=el('div',{className:'pe-win'},top,el('div',{className:'pe-body'},left,main,els.side),els.menu,els.exportBox,els.toasts);
    root=el('div',{className:'pe-root',hidden:true,role:'dialog','aria-modal':'true','aria-label':'Éditeur de préréglages'},win);

    // Le jeu écoute clavier, souris et molette : l'éditeur les garde pour lui.
    ['keydown','keyup','keypress','pointerdown','mousedown','wheel','touchstart'].forEach(t=>root.addEventListener(t,e=>e.stopPropagation(),{passive:true}));
    const inField=e=>/^(INPUT|TEXTAREA)$/.test(e.target.tagName)&&e.target.type!=='range';
    root.addEventListener('keydown',e=>{
      const mod=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
      if(e.key==='Escape'){e.preventDefault();if(!els.menu.hidden)toggleMenu(false);else if(!els.exportBox.hidden)els.exportBox.hidden=true;else close();}
      else if(mod&&k==='s'){e.preventDefault();save();}
      else if(mod&&k==='d'&&els.exportBox.hidden){e.preventDefault();duplicate();}
      else if(mod&&k==='z'&&!e.shiftKey&&!inField(e)){e.preventDefault();undo();}
      else if(mod&&(k==='y'||(k==='z'&&e.shiftKey))&&!inField(e)){e.preventDefault();redo();}
      else if(e.altKey&&e.key==='ArrowUp'){e.preventDefault();move(-1);}
      else if(e.altKey&&e.key==='ArrowDown'){e.preventDefault();move(1);}
    });
    root.addEventListener('pointerdown',e=>{
      if(!els.menu.hidden&&!els.menu.contains(e.target)&&!els.more.contains(e.target))toggleMenu(false);
      if(e.target===root)close();
    });
    document.body.append(root);
  }

  window.BrickPresetEditor={
    open(){
      if(!API())return;
      if(!root)build();
      list=API().source();sel=Math.min(sel,Math.max(0,list.length-1));
      dirty=false;undoStack=[];redoStack=[];lastKey=null;filter='';setView('all');els.filter.value='';els.exportBox.hidden=true;els.menu.hidden=true;
      root.hidden=false;
      refreshAll();showTab(tab);scrollListToSelection();
    }
  };
})();
