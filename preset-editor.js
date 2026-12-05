// ==========================================================================
// Éditeur de préréglages (mode développeur : ouvrir le jeu avec ?dev=1).
// Chargé à la demande par customize.js (bouton « ✎ Éditer les préréglages » de l'onglet Personnages complets).
// Permet d'ajouter, dupliquer, supprimer, réordonner et modifier les préréglages en choisissant chaque pièce
// (tête, cou, torse, jambes, coiffure ou casque) et chaque couleur dans des listes, de les essayer sur son personnage,
// puis de les enregistrer dans le navigateur ou d'exporter le code à coller dans character-presets.js.
// ==========================================================================
(()=>{
  'use strict';
  if(window.BrickPresetEditor)return;
  const API=()=>window.BrickPresetDev;

  // ---------- petits utilitaires ----------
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
  const stop=e=>e.stopPropagation();

  // Code d'un préréglage, dans le même format que character-presets.js.
  function codeFor(p){
    const f=['name:'+q(p.name||'Sans nom'),'subtitle:'+q(p.subtitle||'')];
    if(p.disabled){f.push('disabled:true');if(p.disabledReason)f.push('disabledReason:'+q(p.disabledReason));}
    ['neck','head','torso','legs','hair','helmet'].forEach(k=>{if(p[k])f.push(k+':'+q(p[k]));});
    const c=p.colors||{},cs=['torso','sleeves','legs','hair'].filter(k=>c[k]!=null).map(k=>k+':'+H(c[k]));
    return '  {'+f.join(',')+',\n    skin:'+H(p.skin!=null?p.skin:0xFAC80A)+',colors:{'+cs.join(',')+'}}';
  }
  const exportCode=list=>'// === PRESETS:DÉBUT ===\nwindow.BRICKWORLD_PRESETS=[\n'+list.map(codeFor).join(',\n')+'\n];\n// === PRESETS:FIN ===\n';

  // ---------- état ----------
  let list=[],sel=0,dirty=false,root=null,els={};

  const css=`
.pe-root{position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;font:14px/1.35 system-ui,sans-serif}
.pe-win{width:min(960px,96vw);height:min(680px,92vh);background:#20242b;color:#e9edf2;border-radius:14px;display:flex;flex-direction:column;box-shadow:0 12px 48px rgba(0,0,0,.6);overflow:hidden}
.pe-top{display:flex;align-items:center;gap:10px;padding:10px 14px;background:#2b313a;border-bottom:1px solid #3a424e}
.pe-top h2{margin:0;font-size:16px;flex:1}
.pe-status{font-size:12px;opacity:.8}
.pe-main{flex:1;display:flex;min-height:0}
.pe-side{width:270px;display:flex;flex-direction:column;border-right:1px solid #3a424e;min-height:0}
.pe-list{flex:1;overflow:auto;padding:6px}
.pe-item{display:block;width:100%;text-align:left;padding:7px 9px;margin:0 0 4px;border-radius:8px;border:1px solid transparent;background:#2b313a;color:inherit;cursor:pointer;font:inherit}
.pe-item small{display:block;opacity:.65;font-size:11px}
.pe-item.on{border-color:#4a8cff;background:#26344d}
.pe-tools{display:flex;flex-wrap:wrap;gap:5px;padding:8px;border-top:1px solid #3a424e}
.pe-form{flex:1;overflow:auto;padding:12px 16px}
.pe-form label{display:block;margin:10px 0 3px;font-size:12px;opacity:.75}
.pe-form input[type=text],.pe-form select,.pe-code{width:100%;box-sizing:border-box;padding:6px 8px;border-radius:7px;border:1px solid #4a5361;background:#171a1f;color:inherit;font:inherit}
.pe-row{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}
.pe-btn{font:inherit;font-size:13px;padding:5px 10px;border-radius:8px;border:1px solid #4a5361;background:#323a46;color:inherit;cursor:pointer}
.pe-btn:hover{background:#3d4756}.pe-btn:disabled{opacity:.4;cursor:default}
.pe-btn.pri{background:#2f6fdc;border-color:#2f6fdc}.pe-btn.dan{border-color:#a34}
.pe-sw{display:flex;flex-wrap:wrap;gap:4px}
.pe-sw button{width:24px;height:24px;padding:0;border-radius:6px;border:2px solid rgba(0,0,0,.4);cursor:pointer}
.pe-sw button.on{outline:3px solid #4a8cff;outline-offset:1px}
.pe-sw button.none{background:transparent;color:inherit;font-size:13px;border-color:#6a7482}
.pe-warn{color:#ffb454;font-size:12px;margin-top:6px}
.pe-picker{margin:12px 0}.pe-picker-head{display:flex;align-items:center;gap:8px}.pe-picker-head label{margin:0;flex:1;font-weight:700;opacity:1}.pe-picker-search{max-width:230px}.pe-picker-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:7px;margin-top:7px;max-height:230px;overflow:auto;padding:3px}.pe-part-card{display:flex;flex-direction:column;align-items:center;gap:5px;min-width:0;padding:7px;border:1px solid #46505e;border-radius:9px;background:#292f38;color:inherit;cursor:pointer;font:inherit}.pe-part-card:hover{border-color:#72aaff;background:#303d50}.pe-part-card.on{border-color:#65a2ff;background:#263d5e;box-shadow:0 0 0 1px #65a2ff}.pe-part-card img,.pe-part-thumb{width:72px;height:72px;object-fit:contain;border-radius:7px;background:#171c23}.pe-part-card span{font-size:11px;line-height:1.2;text-align:center;overflow-wrap:anywhere}.pe-picker-empty{font-size:12px;opacity:.65;padding:8px}.pe-note{opacity:.65;font-size:12px;margin-top:4px}
.pe-code{flex:1;min-height:0;font:12px/1.4 ui-monospace,monospace;white-space:pre;resize:none}
.pe-exp{flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;padding:12px 16px}
.pe-exp[hidden],.pe-main[hidden]{display:none}
.pe-hint{flex:none;padding:8px 16px 10px;border-top:1px solid #3a424e}
`;

  // ---------- champs ----------
  function selectField(label,items,current,onChange,noneLabel){
    const s=el('select');
    if(noneLabel!=null)s.append(el('option',{value:'',textContent:noneLabel}));
    const known=new Set();
    items.forEach(it=>{known.add(it.file);s.append(el('option',{value:it.file,textContent:it.name+'  ('+it.file+')'}));});
    if(current&&!known.has(current))s.append(el('option',{value:current,textContent:'⚠ '+current+' (indisponible)'}));
    s.value=current||'';
    s.onchange=()=>{onChange(s.value||undefined);dirty=true;renderForm();renderList();};
    return el('div',null,el('label',{textContent:label}),s);
  }
  function colorField(label,current,onChange,noneLabel){
    const colors=API().catalogs().colors,box=el('div',{className:'pe-sw'});
    if(noneLabel){
      const n=el('button',{type:'button',className:'none'+(current==null?' on':''),textContent:'✕',title:noneLabel});
      n.onclick=()=>{onChange(undefined);dirty=true;renderForm();};box.append(n);
    }
    colors.forEach(value=>{
      const b=el('button',{type:'button',className:value===current?'on':'',title:hex(value)});
      b.style.background=hex(value);
      b.onclick=()=>{onChange(value);dirty=true;renderForm();};box.append(b);
    });
    const outside=current!=null&&!colors.includes(current);
    return el('div',null,el('label',{textContent:label+(current!=null?'  '+hex(current):'  — '+noneLabel)}),box,
      outside?el('div',{className:'pe-warn',textContent:'Cette couleur n’est pas dans la palette : la plus proche sera utilisée.'}):null);
  }

  // Sélecteur visuel de pièces : miniatures 3D cohérentes avec les cartes des autres menus.
  const previewCache=new Map();
  let previewStage=null,previewCamera=null,previewTarget=null,previewCanvas=null;
  function previewPart(item){
    const key=(item.directory||'')+'/'+item.file;
    if(previewCache.has(key))return previewCache.get(key);
    const promise=(async()=>{
      if(typeof loadDatModel!=='function'||typeof renderer==='undefined')throw new Error('Prévisualisation indisponible');
      const model=await loadDatModel({format:'dat',url:'assets/'+(item.directory||'heads')+'/'+item.file,file:item.file,library:item.library||'official'});
      if(!previewStage){previewStage=new THREE.Scene();previewStage.add(new THREE.HemisphereLight(0xffffff,0x8996a8,.9));const light=new THREE.DirectionalLight(0xfff0d8,1.7);light.position.set(-2,3,4);previewStage.add(light);previewCamera=new THREE.PerspectiveCamera(32,1,.01,200);previewTarget=new THREE.WebGLRenderTarget(112,112,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});previewCanvas=document.createElement('canvas');previewCanvas.width=previewCanvas.height=112;}
      model.rotation.set(0,-.55,0);previewStage.add(model);model.updateMatrixWorld(true);
      const box=new THREE.Box3().setFromObject(model),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3()),radius=Math.max(size.length()/2,.05),dist=radius/Math.sin(THREE.MathUtils.degToRad(previewCamera.fov/2))*1.18;
      previewCamera.position.copy(center).add(new THREE.Vector3(.65,.65,1).normalize().multiplyScalar(dist));previewCamera.near=Math.max(.005,dist-radius*2);previewCamera.far=dist+radius*4;previewCamera.updateProjectionMatrix();previewCamera.lookAt(center);
      const oldTarget=renderer.getRenderTarget(),oldAlpha=renderer.getClearAlpha(),oldColor=new THREE.Color();renderer.getClearColor(oldColor);
      try{renderer.setRenderTarget(previewTarget);renderer.setClearColor(0x171c23,1);renderer.clear();renderer.render(previewStage,previewCamera);const data=new Uint8Array(112*112*4);renderer.readRenderTargetPixels(previewTarget,0,0,112,112,data);const ctx=previewCanvas.getContext('2d'),img=ctx.createImageData(112,112);for(let y=0;y<112;y++)for(let x=0;x<112;x++){const a=(y*112+x)*4,b=((111-y)*112+x)*4;img.data[a]=data[b];img.data[a+1]=data[b+1];img.data[a+2]=data[b+2];img.data[a+3]=data[b+3];}ctx.putImageData(img,0,0);return previewCanvas.toDataURL('image/png');}
      finally{renderer.setRenderTarget(oldTarget);renderer.setClearColor(oldColor,oldAlpha);previewStage.remove(model);}
    })().catch(error=>{previewCache.delete(key);throw error;});
    previewCache.set(key,promise);return promise;
  }
  function partPicker(label,items,current,onChange,noneLabel){
    const wrap=el('section',{className:'pe-picker'}),head=el('div',{className:'pe-picker-head'}),title=el('label',{textContent:label}),search=el('input',{type:'text',className:'pe-picker-search',placeholder:'Rechercher…','aria-label':'Rechercher '+label});
    const grid=el('div',{className:'pe-picker-grid'});head.append(title,search);wrap.append(head,grid);
    function draw(){grid.textContent='';const term=search.value.trim().toLocaleLowerCase();let shown=0;
      if(noneLabel){const b=el('button',{type:'button',className:'pe-part-card'+(!current?' on':'')},el('span',{textContent:'∅'}),el('span',{textContent:noneLabel}));b.onclick=()=>{onChange(undefined);dirty=true;renderForm();renderList();};grid.append(b);}
      items.filter(item=>(item.name+' '+item.file).toLocaleLowerCase().includes(term)).forEach(item=>{shown++;const b=el('button',{type:'button',className:'pe-part-card'+(item.file===current?' on':'') ,title:item.name+' · '+item.file});const thumb=el('span',{className:'pe-part-thumb',textContent:'…'}),name=el('span',{textContent:item.name});b.append(thumb,name);b.onclick=()=>{onChange(item.file);dirty=true;renderForm();renderList();};grid.append(b);previewPart(item).then(src=>{if(thumb.isConnected){const img=el('img',{src,alt:''});thumb.replaceWith(img);}}).catch(()=>{if(thumb.isConnected)thumb.textContent='Aperçu indisponible';});});
      if(!shown&&term)grid.append(el('div',{className:'pe-picker-empty',textContent:'Aucune pièce ne correspond à cette recherche.'}));
    }
    search.oninput=draw;draw();return wrap;
  }

  // ---------- rendu ----------
  function problems(p){   // pièces absentes des catalogues du jeu
    const cat=API().catalogs(),has=(arr,f)=>arr.some(x=>x.file===f),out=[];
    if(!has(cat.heads,p.head))out.push('tête');
    if(!has(cat.torsos,p.torso))out.push('torse');
    if(!has(cat.legs,p.legs))out.push('jambes');
    if(p.neck&&!has(cat.necks,p.neck))out.push('cou');
    if(p.hair&&!has(cat.hairs,p.hair))out.push('coiffure');
    if(p.helmet&&!has(cat.helmets,p.helmet))out.push('casque');
    return out;
  }
  function renderList(){
    els.list.textContent='';
    list.forEach((p,i)=>{
      const bad=problems(p),b=el('button',{type:'button',className:'pe-item'+(i===sel?' on':'')},
        el('span',{textContent:(bad.length||p.disabled?'⚠ ':'')+(p.name||'Sans nom')}),
        el('small',{textContent:(p.subtitle||'')+(p.disabled?' · désactivé':'')}));
      b.onclick=()=>{sel=i;renderList();renderForm();};
      els.list.append(b);
    });
    els.status.textContent=(dirty?'● modifications non enregistrées':'enregistré')+' · '+list.length+' préréglage'+(list.length>1?'s':'');
    els.up.disabled=sel<=0;els.down.disabled=sel>=list.length-1;
    [els.dup,els.del,els.try].forEach(b=>b.disabled=!list.length);
  }
  function renderForm(){
    els.form.textContent='';
    const p=list[sel];
    if(!p){els.form.append(el('p',{textContent:'Aucun préréglage. Utilisez « ＋ Nouveau » ou « Depuis mon personnage ».'}));return;}
    const cat=API().catalogs(),c=p.colors=p.colors||{};
    const headDef=cat.heads.find(h=>h.file===p.head),molded=!!(headDef&&headDef.customHead);

    const name=el('input',{type:'text',value:p.name||''});name.oninput=()=>{p.name=name.value;dirty=true;renderList();};
    const sub=el('input',{type:'text',value:p.subtitle||''});sub.oninput=()=>{p.subtitle=sub.value;dirty=true;renderList();};
    els.form.append(el('div',{className:'pe-row'},
      el('div',null,el('label',{textContent:'Nom'}),name),
      el('div',null,el('label',{textContent:'Sous-titre (univers, série…)'}),sub)));

    els.form.append(partPicker('Tête',cat.heads,p.head,v=>{p.head=v;const h=cat.heads.find(x=>x.file===v);if(h&&h.customHead){delete p.hair;delete p.helmet;}}));
    els.form.append(el('div',{className:'pe-row'},
      partPicker('Torse',cat.torsos,p.torso,v=>{p.torso=v;}),
      partPicker('Jambes',cat.legs,p.legs,v=>{p.legs=v;})));
    els.form.append(partPicker('Accessoire de cou',cat.necks,p.neck,v=>{if(v)p.neck=v;else delete p.neck;},'— Aucun —'));

    // coiffure / casque : exclusifs, et sans effet sur une tête moulée
    if(molded){
      els.form.append(el('div',{className:'pe-note',textContent:'Tête moulée : cheveux intégrés, donc ni coiffure ni casque.'}));
    }else{
      els.form.append(el('div',{className:'pe-row'},
        partPicker('Coiffure',cat.hairs,p.hair,v=>{if(v){p.hair=v;delete p.helmet;}else delete p.hair;},'— Aucune —'),
        partPicker('Casque / chapeau',cat.helmets,p.helmet,v=>{if(v){p.helmet=v;delete p.hair;}else delete p.helmet;},'— Aucun —')));
      els.form.append(el('div',{className:'pe-note',textContent:'Une coiffure et un casque ne se portent pas ensemble : choisir l’un retire l’autre.'}));
    }

    els.form.append(
      colorField('Peau',p.skin,v=>{p.skin=v!=null?v:0xFAC80A;}),
      colorField('Torse',c.torso,v=>{if(v!=null)c.torso=v;else delete c.torso;},'couleur par défaut'),
      colorField('Manches',c.sleeves,v=>{if(v!=null)c.sleeves=v;else delete c.sleeves;},'comme le torse'),
      colorField('Jambes',c.legs,v=>{if(v!=null)c.legs=v;else delete c.legs;},'couleur par défaut'));
    if(!molded&&(p.hair||p.helmet))els.form.append(colorField('Cheveux / casque',c.hair,v=>{if(v!=null)c.hair=v;else delete c.hair;},'couleur actuelle du joueur'));

    const bad=problems(p);
    if(bad.length)els.form.append(el('div',{className:'pe-warn',textContent:'⚠ Introuvable(s) dans les catalogues : '+bad.join(', ')+'. Ce préréglage ne s’affichera pas dans le jeu tant que ce n’est pas corrigé.'}));
    if(p.disabled)els.form.append(el('div',{className:'pe-warn',textContent:'Marqué « disabled » dans character-presets.js'+(p.disabledReason?' : '+p.disabledReason:'')+'.'}));
  }

  // ---------- actions ----------
  const newPreset=()=>{
    const cat=API().catalogs();
    return {name:'Nouveau personnage',subtitle:'',head:(cat.heads[0]||{}).file,torso:(cat.torsos[0]||{}).file,legs:(cat.legs[0]||{}).file,
      skin:0xFAC80A,colors:{torso:0x1E5AA8,sleeves:0x1E5AA8,legs:0x1E5AA8}};
  };
  const add=p=>{list.push(p);sel=list.length-1;dirty=true;renderList();renderForm();els.listBox.scrollTop=1e6;};
  function move(d){const j=sel+d;if(j<0||j>=list.length)return;[list[sel],list[j]]=[list[j],list[sel]];sel=j;dirty=true;renderList();}
  function save(){
    const empty=list.find(p=>!String(p.name||'').trim());
    if(empty){alert('Chaque préréglage doit avoir un nom.');return false;}
    const n=API().commit(clone(list));dirty=false;renderList();
    els.status.textContent='enregistré dans ce navigateur · '+n+' affiché'+(n>1?'s':'')+' dans le menu · pensez à exporter le code';
    return true;
  }
  function showExport(){
    els.main.hidden=true;els.exportBox.hidden=false;   // l'export remplace le formulaire le temps de la copie
    els.code.value=exportCode(list);els.code.focus();els.code.select();
  }
  async function copy(){
    try{await navigator.clipboard.writeText(els.code.value);els.copyBtn.textContent='Copié ✓';}
    catch(e){els.code.select();document.execCommand&&document.execCommand('copy');els.copyBtn.textContent='Copié ✓';}
    setTimeout(()=>{els.copyBtn.textContent='Copier';},1500);
  }
  function download(){
    const a=el('a',{href:URL.createObjectURL(new Blob([els.code.value],{type:'text/javascript'})),download:'presets-export.js'});
    document.body.append(a);a.click();a.remove();
  }
  function close(){
    if(dirty&&!confirm('Fermer sans enregistrer les modifications ?'))return;
    root.hidden=true;
  }

  // ---------- construction ----------
  function build(){
    const style=el('style',{textContent:css});document.head.append(style);
    const btn=(text,fn,cls)=>el('button',{type:'button',className:'pe-btn'+(cls?' '+cls:''),textContent:text,onclick:fn});

    els.status=el('span',{className:'pe-status'});
    els.up=btn('▲',()=>move(-1));els.down=btn('▼',()=>move(1));
    els.dup=btn('⧉ Dupliquer',()=>{const p=clone(list[sel]);p.name+=' (copie)';add(p);});
    els.del=btn('🗑 Supprimer',()=>{if(!list[sel]||!confirm('Supprimer « '+list[sel].name+' » ?'))return;list.splice(sel,1);sel=Math.max(0,Math.min(sel,list.length-1));dirty=true;renderList();renderForm();},'dan');
    els.try=btn('▶ Essayer sur mon personnage',()=>{if(list[sel])API().apply(list[sel]);});

    els.list=el('div',{className:'pe-list'});els.listBox=els.list;
    els.form=el('div',{className:'pe-form'});

    els.code=el('textarea',{className:'pe-code',readOnly:true,spellcheck:false});
    els.copyBtn=btn('Copier',copy,'pri');
    els.exportBox=el('div',{className:'pe-exp',hidden:true},
      el('div',{textContent:'Collez ce bloc dans character-presets.js à la place du bloc existant (entre les deux lignes « === PRESETS »).'}),
      els.code,el('div',{style:'margin-top:8px;display:flex;gap:6px'},els.copyBtn,btn('Télécharger',download),btn('Retour à l’édition',()=>{els.exportBox.hidden=true;els.main.hidden=false;})));

    const side=el('div',{className:'pe-side'},els.list,
      el('div',{className:'pe-tools'},
        btn('＋ Nouveau',()=>add(newPreset())),
        btn('Depuis mon personnage',()=>add(API().snapshot())),
        els.dup,els.up,els.down,els.del));

    els.main=el('div',{className:'pe-main'},side,el('div',{style:'flex:1;display:flex;flex-direction:column;min-width:0'},els.form,
      el('div',{className:'pe-hint'},els.try)));
    const win=el('div',{className:'pe-win'},
      el('div',{className:'pe-top'},el('h2',{textContent:'Éditeur de préréglages (mode développeur)'}),els.status,
        btn('Enregistrer',save,'pri'),btn('Exporter le code',showExport),
        btn('Revenir au fichier',()=>{if(confirm('Abandonner toutes les modifications faites avec l’éditeur et revenir au contenu de character-presets.js ? (la page se recharge)'))API().reset();},'dan'),
        btn('Fermer',close)),
      els.main,els.exportBox);
    root=el('div',{className:'pe-root',hidden:true},win);
    // le jeu écoute le clavier et la souris : l'éditeur les garde pour lui (sinon « G » basculerait les effets, WASD déplacerait le joueur…)
    ['keydown','keyup','keypress','pointerdown','mousedown','wheel'].forEach(t=>root.addEventListener(t,stop));
    root.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
    root.addEventListener('pointerdown',e=>{if(e.target===root)close();});
    document.body.append(root);
  }

  window.BrickPresetEditor={
    open(){
      if(!API())return;
      if(!root)build();
      list=API().source();sel=Math.min(sel,Math.max(0,list.length-1));dirty=false;
      els.exportBox.hidden=true;els.main.hidden=false;root.hidden=false;renderList();renderForm();
    }
  };
})();
