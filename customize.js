// ==========================================================================
// Menu « Personnage » : préréglages, peau, têtes, coiffures, casques, torses (+ manches) et jambes, avec couleurs.
// À charger APRÈS app.js (il réutilise fig, FACES, faceI, flashMaterials, ui, bar…).
// v12 : couleurs du torse / manches / jambes / casque, aperçus toujours à jour (invalidation par dépendances),
//       préréglages affichés avec leurs vraies couleurs.
// ==========================================================================
(()=>{
  'use strict';
  if(typeof fig==='undefined'||typeof FACES==='undefined'||typeof nextFace!=='function')return;

  const LEGACY_SKINS=[0xFAC80A,0xF6D7B3,0xBB805A,0xAA7D55,0x5F3109,0x352100,
    0xD7BA8C,0x969696,0xA5CA18,0x469BC3,0xCDA4DE,0xC8509B];
  const KEY='brickworld.character',DEFAULT_HAIR_COLOR=0xD7BA8C,DEFAULT_BODY_COLOR=0x1E5AA8;
  const $=id=>document.getElementById(id);
  const charBtn=$('charBtn'),charPanel=$('charPanel'),
        skinOptions=$('skinOptions'),headOptions=$('headOptions'),
        hairOptions=$('hairOptions'),hairColorOptions=$('hairColorOptions'),
        helmetOptions=$('helmetOptions'),neckOptions=$('neckOptions'),torsoOptions=$('torsoOptions'),
        legOptions=$('legsOptions'),presetOptions=$('presetOptions'),
        helmetColorOptions=$('helmetColorOptions'),torsoColorOptions=$('torsoColorOptions'),
        sleeveColorOptions=$('sleeveColorOptions'),legsColorOptions=$('legsColorOptions'),
        skinNote=$('skinNote');
  if(!charBtn||!charPanel)return;

  // ---------- Onglets + bandeau de titre (en haut de l'écran) ----------
  const charTabs=$('charTabs'),charClose=$('charClose'),charKicker=$('charKicker'),charName=$('charName');
  const charBody=charPanel.querySelector('.char-body');
  const groups={};charPanel.querySelectorAll('.option-group[data-tab]').forEach(g=>{groups[g.dataset.tab]=g;});
  const tabButtons=[...charTabs.querySelectorAll('.char-tab')];
  const KICKERS={presets:'Personnages complets',skin:'Couleur de peau',head:'Tête',hair:'Coiffure',hairColor:'Cheveux et casque',
    helmet:'Casque',neck:'Accessoires de cou',torso:'Torse et manches',legs:'Jambes'};
  const legButtons=[],helmetButtons=[],neckButtons=[],torsoButtons=[];
  let tab='head',hoverText=null;
  const hex=value=>'#'+value.toString(16).padStart(6,'0');
  function currentName(){
    if(tab==='skin')return PAL[skin][1];
    if(tab==='hairColor')return PAL[hairColor][1];
    if(tab==='head')return faceI<FACES.length?FACES[faceI]:'Visage importé';
    if(tab==='helmet')return helmetFile==='none'?'Aucun casque':(HELMET_MODELS.find(helmet=>helmet.file===helmetFile)||{}).name||helmetFile;
    if(tab==='neck')return neckFile==='none'?'Aucun accessoire':(NECK_MODELS.find(part=>part.file===neckFile)||{}).name||neckFile;
     if(tab==='torso')return (TORSO_MODELS[torsoIndex]||TORSO_MODELS[0]||{}).name||'Torse';
    if(tab==='legs')return (LEG_MODELS[legIndex]||LEG_MODELS[0]||{}).name||'Jambes';
    if(tab==='presets')return 'Choisir un personnage';
    const hair=HAIR_MODELS.find(h=>h.file.replace(/\.dat$/i,'')===hairStyle);
    return hairStyle==='none'?'Aucune':(hair?hair.name:hairStyle);
  }
  function updateTitle(){charKicker.textContent=KICKERS[tab];charName.textContent=hoverText!==null?hoverText:currentName();}
  function hoverTitle(el,text){   // survol / focus d'un médaillon : son nom s'affiche en haut ; sinon, la sélection actuelle
    const on=()=>{hoverText=text;updateTitle();},off=()=>{hoverText=null;updateTitle();};
    el.addEventListener('pointerenter',on);el.addEventListener('pointerleave',off);el.addEventListener('focus',on);el.addEventListener('blur',off);
  }
  function applyTab(){
    const integrated=!!(HEAD_MODELS[faceI]&&HEAD_MODELS[faceI].customHead);   // tête moulée : pas de coiffure ni de casque séparé
    tabButtons.forEach(b=>{
      if(b.dataset.tab==='hair'||b.dataset.tab==='hairColor'||b.dataset.tab==='helmet')b.hidden=integrated;
    });
    if(integrated&&(tab==='hair'||tab==='hairColor'||tab==='helmet'))tab='head';
    Object.keys(groups).forEach(n=>{groups[n].hidden=n!==tab;});
    tabButtons.forEach(b=>{const on=b.dataset.tab===tab;b.classList.toggle('on',on);b.setAttribute('aria-selected',String(on));});
    const sd=charTabs.querySelector('.tab-skin'),hd=charTabs.querySelector('.tab-hairc');
    if(sd)sd.style.backgroundColor=hex(COLORS[skin]);
    if(hd)hd.style.backgroundColor=hex(COLORS[hairColor]);
    updateTitle();
    renderDefaultsDock();
  }
  function showTab(name){
    tab=name;hoverText=null;applyTab();
    if(charPanel.hidden)return;
    refreshGallery(galleries[tab]);   // les aperçus ne sont (re)rendus que pour l'onglet affiché, et seulement s'ils sont périmés
    const selected=tab==='head'?cards[faceI]:tab==='legs'?legButtons[legIndex]:tab==='hair'?(hairStyleButtons.find(([style])=>style===hairStyle)||[])[1]:
      tab==='helmet'?helmetButtons.find((button,index)=>index===(helmetFile==='none'?0:HELMET_MODELS.findIndex(helmet=>helmet.file===helmetFile)+1)):
      tab==='torso'?torsoButtons[torsoIndex]:tab==='neck'?neckButtons.find((button,index)=>index===(neckFile==='none'?0:NECK_MODELS.findIndex(part=>part.file===neckFile)+1)):null;
    if(selected)requestAnimationFrame(()=>selected.scrollIntoView({block:'nearest'}));
  }

  // ---------- État : couleurs (indices dans COLORS) ----------
  const colorIndex=value=>{   // couleur hors palette : on prend la plus proche
    const exact=COLORS.indexOf(value);if(exact>=0)return exact;
    const r=value>>16&255,g=value>>8&255,b=value&255;let best=0,bestD=Infinity;
    COLORS.forEach((c,i)=>{const d=(r-(c>>16&255))**2+(g-(c>>8&255))**2+(b-(c&255))**2;if(d<bestD){bestD=d;best=i;}});
    return best;
  };
  let defaultsRev=0,defaultsDock=null;   // defaultsRev : invalide les aperçus quand les couleurs par défaut changent (mode dev)
  let saved={};
  try{saved=JSON.parse(localStorage.getItem(KEY)||'{}')||{};}catch(e){}
  if(saved.zones&&typeof window.setCharacterZoneOverrides==='function')window.setCharacterZoneOverrides(saved.zones);   // couleurs par zone (avant le chargement des pièces)
  const savedSkinColor=Number.isInteger(saved.skinColor)?saved.skinColor:
    (Number.isInteger(saved.skin)&&saved.skin>=0&&saved.skin<LEGACY_SKINS.length?LEGACY_SKINS[saved.skin]:null);
  const savedColor=(value,fallback)=>colorIndex(Number.isInteger(value)&&COLORS.includes(value)?value:fallback);
  let skin=COLORS.indexOf(0xFAC80A);
  if(savedSkinColor!==null&&COLORS.includes(savedSkinColor))skin=COLORS.indexOf(savedSkinColor);
  let hairColor=savedColor(saved.hairColor,DEFAULT_HAIR_COLOR),
      torsoColor=savedColor(saved.torsoColor,DEFAULT_BODY_COLOR),
      sleeveColor=savedColor(Number.isInteger(saved.sleeveColor)?saved.sleeveColor:saved.torsoColor,DEFAULT_BODY_COLOR),
      legsColor=savedColor(saved.legsColor,DEFAULT_BODY_COLOR);
  const availableHairStyles=new Set(hairAssets.map(([style])=>style));
  let hairStyle=availableHairStyles.has(saved.hairStyle)?saved.hairStyle:'none';
  const availableHelmetFiles=new Set(HELMET_MODELS.map(helmet=>helmet.file));
  const savedHelmetFile=availableHelmetFiles.has(saved.helmetFile)?saved.helmetFile:'none';
  let helmetFile='none';
  const availableNeckFiles=new Set(NECK_MODELS.map(part=>part.file));
  let neckFile=availableNeckFiles.has(saved.neckFile)?saved.neckFile:'none';
  if(savedHelmetFile!=='none')hairStyle='none';
  const availableTorsoIndex=typeof saved.torsoFile==='string'?TORSO_MODELS.findIndex(torso=>torso.file===saved.torsoFile):-1;
  const save=()=>{try{localStorage.setItem(KEY,JSON.stringify({
    skinColor:COLORS[skin],face:faceI,headFile:(HEAD_MODELS[faceI]||HEAD_MODELS[initialHeadIndex]||{}).file,
    headType:HEAD_MODELS[faceI]&&HEAD_MODELS[faceI].customHead?'custom':'standard',
    hairStyle,hairColor:COLORS[hairColor],helmetFile,
    torsoColor:COLORS[torsoColor],sleeveColor:COLORS[sleeveColor],legsColor:COLORS[legsColor],
    torsoFile:(TORSO_MODELS[torsoIndex]||TORSO_MODELS[0]||{}).file,
    legsFile:(LEG_MODELS[legIndex]||LEG_MODELS[0]||{}).file,
    neckFile,
    zones:typeof window.getCharacterZoneOverrides==='function'?window.getCharacterZoneOverrides():{}
  }));}catch(e){}};

  window.getCharacterAppearance=()=>({skinColor:COLORS[skin],hairColor:COLORS[hairColor],hairStyle,
    helmetFile,neckFile,torsoColor:COLORS[torsoColor],sleeveColor:COLORS[sleeveColor],legsColor:COLORS[legsColor],
    torsoFile:(TORSO_MODELS[torsoIndex]||TORSO_MODELS[0]||{}).file,
    legsFile:(LEG_MODELS[legIndex]||LEG_MODELS[0]||{}).file});   // lu par network.js (les champs de couleur ajoutés en v12 sont optionnels)

  // ---------- Matériaux colorés ----------
  // Détection : matériaux de la figurine dont la couleur est le jaune LEGO (tête…). Les mains suivent toujours la peau.
  // Si la détection ne convient pas, définissez window.SKIN_PARTS=()=>[materiaux] avant le chargement de ce fichier.
  const hsl={};
  function findSkinMaterials(){
    if(typeof window.SKIN_PARTS==='function')return window.SKIN_PARTS();
    const seen=new Set(),out=[];
    fig.traverse(m=>{
      if(!m.isMesh)return;
      (Array.isArray(m.material)?m.material:[m.material]).forEach(mat=>{
        if(!mat||!mat.color||seen.has(mat))return;seen.add(mat);
        if(mat.map||mat.vertexColors)return;
        mat.color.clone().convertLinearToSRGB().getHSL(hsl);
        if(hsl.h>.10&&hsl.h<.19&&hsl.s>.6&&hsl.l>.45&&hsl.l<.7)out.push(mat);
      });
    });
    return out;
  }
  const skinMats=findSkinMaterials();
  if(!skinMats.includes(headMaterial))skinMats.push(headMaterial);
  if(typeof bodyHandMaterial!=='undefined'&&!skinMats.includes(bodyHandMaterial))skinMats.push(bodyHandMaterial);
  window.characterSkinMaterials=skinMats;   // lu par network.js : matériaux « peau » à recolorer sur les avatars des autres joueurs
  if(!skinMats.length){
    console.warn('[Personnage] aucune partie « peau » détectée : définissez window.SKIN_PARTS=()=>[matériaux] pour l’indiquer.');
    skinNote.hidden=false;
  }
  const partMats={   // couleur de base (code LDraw 16) de chaque vêtement : matériaux partagés par tous les modèles
    torso:typeof bodyTorsoMaterial!=='undefined'?[bodyTorsoMaterial]:[],
    sleeves:typeof bodySleeveMaterial!=='undefined'?[bodySleeveMaterial]:[],
    legs:typeof hipsMat!=='undefined'?[hipsMat]:[],
    hair:typeof hairMaterial!=='undefined'?[hairMaterial]:[]
  };
  function setMat(mat,value){
    const c=lin(value);
    mat.color.copy(c);
    const f=flashMaterials.find(o=>o.material===mat);   // sinon le clignotement d'invincibilité remettrait l'ancienne couleur
    if(f)f.color.copy(c);
  }
  // Applique une couleur à un groupe de matériaux. `colors` : {skin,torso,sleeves,legs,hair} en 0xRRGGBB (champs facultatifs).
  function paint(colors){
    if(colors.skin!=null)skinMats.forEach(m=>setMat(m,colors.skin));
    ['torso','sleeves','legs','hair'].forEach(part=>{if(colors[part]!=null)partMats[part].forEach(m=>setMat(m,colors[part]));});
  }
  const currentColors=()=>({skin:COLORS[skin],torso:COLORS[torsoColor],sleeves:COLORS[sleeveColor],legs:COLORS[legsColor],hair:COLORS[hairColor]});
  const paintAll=()=>paint(currentColors());
  const invalidateHud=()=>{if(window.hudInvalidate)window.hudInvalidate(true);};
  function colorsChanged(persist){
    paintAll();
    if(persist)save();
    refresh();
    invalidateHud();
  }
  const setSkin=(i,persist=true)=>{skin=i;colorsChanged(persist);};
  const setHairColor=(i,persist=true)=>{hairColor=i;colorsChanged(persist);};
  function setTorsoColor(i,persist=true){
    const previous=torsoColor;torsoColor=i;
    if(sleeveColor===previous)sleeveColor=i;   // manches liées au torse tant qu'on ne les a pas choisies à part
    colorsChanged(persist);
  }
  const setSleeveColor=(i,persist=true)=>{sleeveColor=i;colorsChanged(persist);};
  const setLegsColor=(i,persist=true)=>{legsColor=i;colorsChanged(persist);};

  function setHairStyle(style,persist=true){
    hairStyle=style;
    helmetFile='none';
    window.setCharacterHairStyle(style);
    if(persist)save();
    refresh();
    invalidateHud();
  }
  async function setLegs(i,persist=true){
    const selected=await window.setCharacterLegs(i);
    if(!selected)return false;
    if(persist)save();
    refresh();
    return true;
  }
  async function setHelmet(file,persist=true){
    if(file!=='none'&&HEAD_MODELS[faceI]&&HEAD_MODELS[faceI].customHead)return false;
    const selected=await window.setCharacterHelmet(file);
    if(!selected)return false;
    helmetFile=file;
    hairStyle='none';
    if(persist)save();
    refresh();
    invalidateHud();
    return true;
  }
  async function setNeck(file,persist=true){
    const selected=await window.setCharacterNeck(file);
    if(!selected)return false;
    neckFile=file;
    if(persist)save();
    refresh();
    invalidateHud();
    return true;
  }
  async function setTorso(i,persist=true){
    const selected=await window.setCharacterTorso(i);
    if(!selected)return false;
    if(persist)save();
    refresh();
    return true;
  }
  async function setFace(i){
    const selected=await window.setCharacterHead(i);
    if(selected&&HEAD_MODELS[i]&&HEAD_MODELS[i].customHead){
      helmetFile='none';
      hairStyle='none';
      save();
    }
    if(selected)refresh();   // la tête a changé : les aperçus qui en dépendent sont périmés
    return selected;
  }
  function pickFace(i,button){
    button.disabled=true;button.setAttribute('aria-busy','true');
    setFace(i).then(selected=>{
      button.disabled=false;button.removeAttribute('aria-busy');
      if(selected){save();applyItemDefaults('head',(HEAD_MODELS[i]||{}).file);}
    }).catch(error=>{
      button.disabled=false;button.removeAttribute('aria-busy');
      button.title='Impossible de charger cette tête : voir la console.';
      console.error('Sélection de la tête impossible :',HEAD_MODELS[i].file,error);
    });
  }

  // ---------- Couleurs par défaut des éléments (voir item-colors.js) ----------
  // Un élément qui a des couleurs par défaut les propose en pastilles (onglet de l'élément) ; le joueur choisit lesquelles appliquer.
  const ITEM_REGIONS={head:['head'],hair:['hair'],helmet:['helmet'],neck:['neck'],torso:['torso','sleeves'],legs:['legs']};
  const itemDefaults=(kind,file)=>window.BrickItemColors&&file?window.BrickItemColors.get(kind,file):null;
  // couleurs de base d'un élément, sous la forme attendue par paint() (aperçus) ; undefined s'il n'en a pas
  function previewColors(kind,file){
    const d=itemDefaults(kind,file);if(!d)return undefined;
    const out={};
    ['skin','torso','sleeves','legs','hair'].forEach(k=>{if(d[k]!=null)out[k]=COLORS[colorIndex(d[k])];});
    if(out.torso!=null&&out.sleeves==null)out.sleeves=out.torso;   // manches liées au torse tant qu'on ne les a pas choisies à part
    return Object.keys(out).length?out:undefined;
  }
  // Pastilles « couleurs de l'élément » : affichées en haut de l'onglet, le joueur choisit lesquelles appliquer.
  const REGION_LABEL={head:'Tête',hair:'Cheveux',helmet:'Casque',neck:'Cou',torso:'Torse',sleeves:'Manches',legs:'Jambes'};
  const currentZoneColor=(region,file,id)=>{
    const zone=(typeof window.getCharacterColorZones==='function'?window.getCharacterColorZones(region,file):[]).find(z=>z.id===id);
    return zone?zone.color:null;
  };
  function defaultChips(kind,file,d){
    const ci=value=>colorIndex(value),chips=[];
    if(d.skin!=null)chips.push({label:'Peau',hex:d.skin,on:()=>skin===ci(d.skin),apply:()=>{skin=ci(d.skin);}});
    if(d.hair!=null)chips.push({label:kind==='helmet'?'Casque':'Cheveux',hex:d.hair,on:()=>hairColor===ci(d.hair),apply:()=>{hairColor=ci(d.hair);}});
    if(d.torso!=null){
      const same=d.sleeves==null||d.sleeves===d.torso;
      chips.push({label:same?'Torse et manches':'Torse',hex:d.torso,
        on:()=>torsoColor===ci(d.torso)&&(!same||sleeveColor===ci(d.torso)),
        apply:()=>{const linked=sleeveColor===torsoColor;torsoColor=ci(d.torso);if(same||linked)sleeveColor=torsoColor;}});
      if(!same)chips.push({label:'Manches',hex:d.sleeves,on:()=>sleeveColor===ci(d.sleeves),apply:()=>{sleeveColor=ci(d.sleeves);}});
    }else if(d.sleeves!=null)chips.push({label:'Manches',hex:d.sleeves,on:()=>sleeveColor===ci(d.sleeves),apply:()=>{sleeveColor=ci(d.sleeves);}});
    if(d.legs!=null)chips.push({label:'Jambes',hex:d.legs,on:()=>legsColor===ci(d.legs),apply:()=>{legsColor=ci(d.legs);}});
    Object.keys(d.zones||{}).forEach(region=>Object.keys(d.zones[region]).forEach((id,n)=>{
      const value=d.zones[region][id];
      chips.push({label:REGION_LABEL[region]+' · zone '+(n+1),hex:value,on:()=>currentZoneColor(region,file,id)===value,
        apply:()=>{if(typeof window.setCharacterZoneColor==='function')window.setCharacterZoneColor(region,file,id,value);}});
    }));
    return chips;
  }
  function applyAllItemColors(kind,file,chips){   // retour aux couleurs de base de la pièce, puis toutes ses couleurs par défaut
    if(typeof window.setCharacterZoneColor==='function'&&typeof window.getCharacterZoneOverrides==='function'){
      const current=window.getCharacterZoneOverrides();
      (ITEM_REGIONS[kind]||[]).forEach(region=>Object.keys(current[region+':'+file]||{}).forEach(id=>window.setCharacterZoneColor(region,file,id,null)));
    }
    chips.forEach(chip=>chip.apply());
    colorsChanged(true);
  }
  // Choisir un élément applique AUTOMATIQUEMENT ses couleurs par défaut (comme « Tout appliquer »). Les personnages complets
  // (applyPresetData) n'y passent pas : ils portent leurs propres couleurs. Sans couleurs par défaut, rien ne change.
  function applyItemDefaults(kind,file){
    if(!file||file==='none')return;
    const d=itemDefaults(kind,file);if(!d)return;
    const chips=defaultChips(kind,file,d);if(!chips.length)return;
    applyAllItemColors(kind,file,chips);
  }
  // les couleurs actuelles du personnage, limitées à ce que l'élément porte (mode dev : « Fixer les couleurs actuelles »)
  function snapshotColors(kind,file){
    const out={};
    if(kind==='head')out.skin=COLORS[skin];
    if(kind==='hair'||kind==='helmet')out.hair=COLORS[hairColor];
    if(kind==='torso'){out.torso=COLORS[torsoColor];out.sleeves=COLORS[sleeveColor];}
    if(kind==='legs')out.legs=COLORS[legsColor];
    const all=typeof window.getCharacterZoneOverrides==='function'?window.getCharacterZoneOverrides():{},zones={};
    (ITEM_REGIONS[kind]||[]).forEach(region=>{const z=all[region+':'+file];if(z&&Object.keys(z).length)zones[region]=z;});
    if(Object.keys(zones).length)out.zones=zones;
    return out;
  }
  // Élément choisi dans l'onglet affiché (null : rien de choisi ; undefined : onglet sans élément, pas de dock)
  const headItem=()=>({kind:'head',file:(HEAD_MODELS[faceI]||{}).file});
  const hairItem=()=>hairStyle!=='none'?{kind:'hair',file:hairStyle}:null;
  const helmetItem=()=>helmetFile!=='none'?{kind:'helmet',file:helmetFile}:null;
  function dockItem(){
    switch(tab){
      case 'head':case 'skin':return headItem();
      case 'hair':return hairItem();
      case 'hairColor':return helmetItem()||hairItem();
      case 'helmet':return helmetItem();
      case 'neck':return neckFile!=='none'?{kind:'neck',file:neckFile}:null;
      case 'torso':return {kind:'torso',file:(TORSO_MODELS[torsoIndex]||{}).file};
      case 'legs':return {kind:'legs',file:(LEG_MODELS[legIndex]||{}).file};
      default:return undefined;
    }
  }
  // Placement du dock : dans la zone libre à droite de la barre d'outils quand il y a la place (mode « inline », aligné sur la barre) ;
  // sinon juste au-dessus de la barre (mode empilé). Dans les deux cas la fenêtre « Personnage » s'arrête juste au-dessus
  // (variable CSS --panel-bottom), pour que les deux restent visibles ensemble.
  function layoutDock(){
    const dock=defaultsDock,root=document.documentElement.style;
    const barRect=bar.getBoundingClientRect(),vw=window.innerWidth,vh=window.innerHeight,gap=10;
    const barReserve=Math.max(0,vh-barRect.top);   // du bas de l'écran au haut de la barre
    if(!dock||dock.el.hidden){root.setProperty('--panel-bottom',(barReserve+gap)+'px');return;}
    const rightInset=Math.max(0,vw-charPanel.getBoundingClientRect().right);
    const free=vw-rightInset-(barRect.right+12);
    const inline=free>=(dock.dev?430:340);
    dock.el.classList.toggle('inline',inline);
    root.setProperty('--bar-h',barRect.height+'px');
    root.setProperty('--dock-max',Math.max(0,free)+'px');
    const bottom=inline?Math.max(0,vh-barRect.bottom):barReserve+gap;
    root.setProperty('--dock-bottom',bottom+'px');
    const dockH=dock.el.offsetHeight;
    root.setProperty('--panel-bottom',(inline?Math.max(barReserve,bottom+dockH)+gap:bottom+dockH+gap)+'px');
  }
  function buildDock(){
    const el=document.createElement('section');el.id='charDock';el.hidden=true;el.setAttribute('aria-label','Couleurs de l’élément choisi');
    const head=document.createElement('div');head.className='dock-head';
    const title=document.createElement('span');title.className='dock-title';title.textContent='Couleurs';
    const all=document.createElement('button');all.type='button';all.className='dock-all';all.textContent='Tout appliquer';
    all.title='Appliquer toutes les couleurs de cet élément';
    head.append(title,all);
    const row=document.createElement('div');row.className='dock-row';
    const main=document.createElement('div');main.className='dock-main';main.append(head,row);
    el.append(main);
    const dock={el,main,head,row,all,dev:null,sig:'',chips:[],buttons:[],item:null};
    all.onclick=()=>{if(dock.item&&dock.chips.length)applyAllItemColors(dock.item.kind,dock.item.file,dock.chips);};
    if(window.BRICKWORLD_DEV&&window.BrickItemColors){   // mode développeur : régler les couleurs par défaut sans quitter l'onglet
      const box=document.createElement('div');box.className='dock-dev';
      const info=document.createElement('span');info.className='dock-dev-info';
      const mk=(text,tip,fn)=>{const b=document.createElement('button');b.type='button';b.className='dock-dev-btn';b.textContent=text;b.title=tip;b.setAttribute('aria-label',tip);b.onclick=fn;return b;};   // icône seule : le bloc reste étroit, le texte est dans l'infobulle
      const fix=mk('📌','Fixer les couleurs actuelles : les enregistrer comme couleurs par défaut de cet élément',()=>{
        const it=dock.item;if(!it||!it.file)return;
        window.BrickItemColors.set(it.kind,it.file,snapshotColors(it.kind,it.file));defaultsRev++;refresh();
      });
      const clear=mk('∅','Aucune couleur par défaut : retirer celles de cet élément (le joueur garde ses couleurs)',()=>{
        const it=dock.item;if(!it||!it.file)return;
        window.BrickItemColors.clear(it.kind,it.file);defaultsRev++;refresh();
      });
      const exp=mk('⬇','Exporter le code à coller dans item-colors.js pour rendre les réglages définitifs',()=>window.BrickItemColors.openExport());
      box.append(info,fix,clear,exp);el.appendChild(box);
      dock.dev={box,info,fix,clear};
    }
    // après un clic souris, le bouton rend le focus (sinon Espace / flèches resteraient captés par lui)
    el.addEventListener('click',e=>{const b=e.target.closest('button');if(b&&e.detail>0)b.blur();});
    document.body.appendChild(el);
    new MutationObserver(()=>renderDefaultsDock()).observe(charPanel,{attributes:true,attributeFilter:['hidden']});   // fermé par n'importe quel moyen : le dock suit
    if(typeof ResizeObserver==='function'){const ro=new ResizeObserver(layoutDock);ro.observe(el);ro.observe(bar);}
    window.addEventListener('resize',layoutDock);
    return dock;
  }
  defaultsDock=buildDock();
  const STATUS_TEXT={explicit:'définies',derived:'déduites d’un préréglage',none:'aucune'};
  function renderDefaultsDock(){
    const dock=defaultsDock;if(!dock)return;
    const item=charPanel.hidden?undefined:dockItem();
    const d=item&&item.file?itemDefaults(item.kind,item.file):null;
    if(item===undefined||(!d&&!dock.dev)){dock.el.hidden=true;dock.item=null;dock.sig='';layoutDock();return;}
    dock.item=item||null;
    dock.main.hidden=!d;
    if(d){
      const sig=item.kind+':'+item.file+':'+JSON.stringify(d)+':'+defaultsRev;
      if(sig!==dock.sig){
        dock.sig=sig;dock.chips=defaultChips(item.kind,item.file,d);
        dock.all.hidden=dock.chips.length<2;
        dock.row.textContent='';
        dock.buttons=dock.chips.map(chip=>{
          const b=document.createElement('button');b.type='button';b.className='dock-sw';
          const dot=document.createElement('i');dot.style.backgroundColor=hex(chip.hex);
          const text=document.createElement('span');text.textContent=chip.label;
          b.append(dot,text);
          const colorName=PAL[colorIndex(chip.hex)][1];b.title=chip.label+' : '+colorName;b.setAttribute('aria-label',chip.label+' : '+colorName);
          b.onclick=()=>{chip.apply();colorsChanged(true);};
          dock.row.appendChild(b);return b;
        });
      }
      dock.buttons.forEach((b,i)=>{const on=!!dock.chips[i].on();b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
    }else{dock.chips=[];dock.buttons=[];dock.sig='';}
    if(dock.dev){
      const file=item&&item.file,status=file?window.BrickItemColors.status(item.kind,file):'none';
      dock.dev.fix.disabled=!file;dock.dev.clear.disabled=!file||status==='none';
      dock.dev.info.textContent='Dev · '+(file?STATUS_TEXT[status]:'aucun élément');
      dock.dev.info.title='Couleurs par défaut de cet élément : '+(file?STATUS_TEXT[status]:'choisis d’abord un élément');
    }
    dock.el.hidden=false;layoutDock();
  }

  // ---------- Aperçus 3D : file d'attente unique + invalidation par dépendances ----------
  // Chaque galerie déclare de quoi dépend son rendu (deps). Un aperçu est refait seulement si cette clé a changé depuis
  // son dernier rendu ; les cartes périmées sont estompées (classe .stale) et les cartes visibles sont refaites en premier.
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const warmedHeads=new Set();
  let captureChain=Promise.resolve();
  async function preload(spec){   // charge les modèles AVANT de colorer : la capture ne dure alors qu'un instant (pas de scintillement)
    const o=spec.options||{},jobs=[];
    if(o.torsoFile&&window.loadCharacterTorso)jobs.push(window.loadCharacterTorso(o.torsoFile));
    if(o.legsFile&&window.loadCharacterLegModel)jobs.push(window.loadCharacterLegModel(o.legsFile));
    if(o.helmetFile&&o.helmetFile!=='none'&&window.loadCharacterHelmet)jobs.push(window.loadCharacterHelmet(o.helmetFile));
    if(o.neckFile&&o.neckFile!=='none'&&window.loadCharacterNeck)jobs.push(window.loadCharacterNeck(o.neckFile));
    if(spec.hair&&spec.hair!=='none'&&window.loadCharacterHair)jobs.push(window.loadCharacterHair(spec.hair));
    await Promise.all(jobs.map(job=>Promise.resolve(job).catch(()=>null)));
    if(spec.colors&&Number.isInteger(spec.head)&&!warmedHeads.has(spec.head)){
      warmedHeads.add(spec.head);
      try{await window.hudCapture(8,spec.head,spec.hair,spec.options);}catch(error){}   // charge la tête hors couleurs temporaires
    }
  }
  async function captureNow(spec){
    if(typeof window.hudCapture!=='function')throw new Error('Capture des aperçus indisponible.');
    await preload(spec);
    // un préréglage s'affiche avec SES couleurs : les réglages de zones du joueur sont suspendus le temps de la capture
    const keepZones=spec.colors&&typeof window.getCharacterZoneOverrides==='function'?window.getCharacterZoneOverrides():null;
    if(keepZones)window.setCharacterZoneOverrides({});
    if(spec.colors)paint(spec.colors);   // couleurs propres au préréglage, rétablies juste après la capture
    // Une coiffure / un casque est posé selon la tête du JOUEUR (snapLDrawHairToHead). Dans l'aperçu d'un préréglage, la tête
    // est celle du préréglage : on repose donc, le temps de la capture, la coiffure sur cette tête-là (puis on la remet).
    const o=spec.options||{},moved=[];
    if(Number.isInteger(spec.head)&&spec.head!==faceI&&typeof window.getHairPositionForHead==='function'){
      const headModel=headModels.get(spec.head);
      [spec.hair&&spec.hair!=='none'?hairGroups.get(spec.hair):null,o.helmetFile&&o.helmetFile!=='none'?helmetGroups.get(o.helmetFile):null]
        .filter(Boolean).forEach(group=>{
          if(!headModel)return;
          try{const position=window.getHairPositionForHead(headModel);moved.push([group,group.position.clone()]);group.position.copy(position);}
          catch(error){console.warn('[Aperçu] position de la coiffure :',error);}
        });
    }
    try{return await window.hudCapture(spec.size,spec.head,spec.hair,spec.options);}
    finally{moved.forEach(([group,position])=>group.position.copy(position));if(spec.colors)paintAll();if(keepZones)window.setCharacterZoneOverrides(keepZones);}
  }
  function capture(spec){   // une seule capture à la fois : le rendu hors écran et les couleurs temporaires sont partagés
    const run=()=>captureNow(spec);
    const result=captureChain.then(run,run);
    captureChain=result.catch(()=>{});
    return result;
  }
  const galleries={};
  function makeGallery(tabName,deps){const g={tab:tabName,deps,items:[],running:false};galleries[tabName]=g;return g;}
  function addItem(g,button,slot,spec,className){
    g.items.push({button,slot,spec,className,key:'',failed:false});
  }
  const inView=(item,box)=>{const r=item.button.getBoundingClientRect();return r.bottom>box.top&&r.top<box.bottom;};
  function nextStale(g,key){
    const stale=g.items.filter(item=>item.key!==key);
    if(!stale.length)return null;
    const box=charBody.getBoundingClientRect();
    return stale.find(item=>inView(item,box))||stale[0];
  }
  const canRun=g=>!charPanel.hidden&&tab===g.tab&&!(g.skipIntegrated&&HEAD_MODELS[faceI]&&HEAD_MODELS[faceI].customHead);
  async function refreshGallery(g){
    if(!g||!canRun(g)||g.running)return;
    g.running=true;
    try{
      let key=g.deps();
      g.items.forEach(item=>{if(item.key!==key&&!item.slot.classList.contains('head-card-preview-pending'))item.button.classList.add('stale');});
      while(canRun(g)){
        key=g.deps();
        const item=nextStale(g,key);
        if(!item)break;
        try{
          const preview=await capture(item.spec());
          if(!preview)throw new Error('La capture a échoué.');
          if(g.deps()!==key)continue;   // la sélection a changé pendant le rendu : cette image est déjà périmée
          preview.className=item.className;preview.setAttribute('aria-hidden','true');
          item.slot.replaceWith(preview);item.slot=preview;
          item.key=key;item.failed=false;item.button.classList.remove('stale');
        }catch(error){
          console.warn('[Aperçu] impossible :',g.tab,error);
          item.slot.classList.remove('head-card-preview-pending');item.slot.classList.add('head-card-preview-error');
          item.button.classList.remove('stale');item.key=key;item.failed=true;   // réessayé au prochain changement de clé
        }
        await frame();
      }
    }finally{g.running=false;}
    if(canRun(g)&&nextStale(g,g.deps()))refreshGallery(g);
  }
  let galleryTimer=0;
  function scheduleGalleries(){
    clearTimeout(galleryTimer);
    if(charPanel.hidden)return;
    const g=galleries[tab];
    if(g)galleryTimer=setTimeout(()=>refreshGallery(g),60);
  }

  const zsig=()=>(typeof window.getCharacterZoneOverrides==='function'?JSON.stringify(window.getCharacterZoneOverrides()):'')+'#'+defaultsRev;
  const sk=()=>COLORS[skin],all=()=>[skin,hairColor,torsoColor,sleeveColor,legsColor,faceI].join(',')+'|'+zsig();
  const headGallery=makeGallery('head',()=>String(sk())+'|'+zsig());
  const hairGallery=makeGallery('hair',()=>[COLORS[hairColor],sk(),faceI].join(',')+'|'+zsig());hairGallery.skipIntegrated=true;
  const helmetGallery=makeGallery('helmet',()=>[COLORS[hairColor],sk(),faceI].join(',')+'|'+zsig());helmetGallery.skipIntegrated=true;
  const neckGallery=makeGallery('neck',()=>all()+','+legIndex+','+torsoIndex);
  const torsoGallery=makeGallery('torso',()=>all()+','+legIndex);
  const legsGallery=makeGallery('legs',()=>all()+','+torsoIndex);
  const presetGallery=makeGallery('presets',()=>'static');   // chaque préréglage porte ses propres couleurs

  function makeCard(className){
    const b=document.createElement('button');b.type='button';b.className=className;
    const preview=document.createElement('span');preview.className='head-card-preview head-card-preview-pending';
    preview.setAttribute('aria-hidden','true');
    b.append(preview);
    return {b,preview};
  }
  function setBusy(b,on){b.disabled=on;if(on)b.setAttribute('aria-busy','true');else b.removeAttribute('aria-busy');}
  function bindAsync(b,action,label,name){
    b.onclick=()=>{
      setBusy(b,true);
      action().then(selected=>{setBusy(b,false);if(selected)save();}).catch(error=>{
        setBusy(b,false);b.title='Impossible de charger '+label+' : voir la console.';
        console.error('Sélection impossible :',name,error);
      });
    };
  }

  // ---------- Personnages complets ----------
  let PRESETS=Array.isArray(window.BRICKWORLD_PRESETS)?window.BRICKWORLD_PRESETS:[];
  const presetButtons=[];
  const presetColors=preset=>{
    const c=preset.colors||{},pick=(value,fallback)=>COLORS[colorIndex(value!=null?value:fallback)];
    const skinValue=pick(preset.skin,COLORS[skin]),torso=pick(c.torso,DEFAULT_BODY_COLOR);
    const out={skin:skinValue,torso,sleeves:pick(c.sleeves,c.torso!=null?c.torso:DEFAULT_BODY_COLOR),legs:pick(c.legs,DEFAULT_BODY_COLOR)};
    if(c.hair!=null)out.hair=pick(c.hair);   // cheveux ET casque ; absent : la couleur actuelle du joueur est conservée
    return out;
  };
  // Coiffure OU casque d'un préréglage ('none' si absent, introuvable au catalogue, ou si la tête est moulée : cheveux intégrés).
  function presetHeadgear(preset){
    const head=HEAD_MODELS.find(h=>h.file===preset.head);
    if(!head||head.customHead)return {hair:'none',helmet:'none'};
    const helmet=preset.helmet&&availableHelmetFiles.has(preset.helmet)?preset.helmet:'none';
    const style=preset.hair?String(preset.hair).replace(/\.dat$/i,''):'none';
    return {helmet,hair:helmet==='none'&&availableHairStyles.has(style)?style:'none'};
  }
  function buildPresetCards(){   // reconstruit les cartes (aussi appelé par l'éditeur de préréglages après un enregistrement)
    presetOptions.textContent='';presetButtons.length=0;presetGallery.items.length=0;
    PRESETS.forEach((preset,index)=>{
      const b=document.createElement('button');b.type='button';b.className='preset-card';
      const preview=document.createElement('span');preview.className='preset-preview head-card-preview-pending';
      const name=document.createElement('strong');name.textContent=preset.name;
      const sub=document.createElement('small');sub.textContent=preset.subtitle||'';
      b.append(preview,name,sub);b.title='Appliquer '+preset.name;
      b.onclick=()=>applyPreset(index,b);presetOptions.appendChild(b);presetButtons.push(b);
      addItem(presetGallery,b,preview,()=>{
        const hi=HEAD_MODELS.findIndex(h=>h.file===preset.head),torso=TORSO_MODELS.find(t=>t.file===preset.torso),
              legs=LEG_MODELS.find(l=>l.file===preset.legs),gear=presetHeadgear(preset);
        if(hi<0||!torso||!legs)throw new Error('Modèle absent du catalogue : '+preset.name);
        // tête, torse, jambes et coiffure / casque du préréglage, avec ses couleurs (et non ceux du joueur)
        return {size:144,head:hi,hair:gear.hair,options:{torsoFile:torso.file,legsFile:legs.file,helmetFile:gear.helmet,neckFile:preset.neck||'none',fullCharacter:true},colors:presetColors(preset)};
      },'preset-preview');
    });
  }
  buildPresetCards();
  function presetIsActive(preset){
    const hi=HEAD_MODELS.findIndex(h=>h.file===preset.head),c=presetColors(preset),gear=presetHeadgear(preset);
    return hi===faceI&&(TORSO_MODELS[torsoIndex]||{}).file===preset.torso&&(LEG_MODELS[legIndex]||{}).file===preset.legs&&
      COLORS[skin]===c.skin&&COLORS[torsoColor]===c.torso&&COLORS[sleeveColor]===c.sleeves&&COLORS[legsColor]===c.legs&&
      (c.hair==null||COLORS[hairColor]===c.hair)&&
      hairStyle===gear.hair&&helmetFile===gear.helmet&&neckFile===(preset.neck||'none');
  }
  async function applyPresetData(preset,button){
    if(!preset)return;
    if(button)setBusy(button,true);
    try{
      const hi=HEAD_MODELS.findIndex(h=>h.file===preset.head),ti=TORSO_MODELS.findIndex(t=>t.file===preset.torso),li=LEG_MODELS.findIndex(l=>l.file===preset.legs);
      if(hi<0||ti<0||li<0)throw new Error('Une ou plusieurs pièces ne sont pas déclarées dans les catalogues.');
      const c=presetColors(preset),gear=presetHeadgear(preset);
      if(typeof window.setCharacterZoneOverrides==='function')window.setCharacterZoneOverrides({});   // un personnage complet repart de ses couleurs d'origine
      skin=colorIndex(c.skin);torsoColor=colorIndex(c.torso);sleeveColor=colorIndex(c.sleeves);legsColor=colorIndex(c.legs);
      if(c.hair!=null)hairColor=colorIndex(c.hair);
      paintAll();invalidateHud();   // les couleurs changent tout de suite, pendant que les modèles se chargent
      await setFace(hi);await setTorso(ti,false);await setLegs(li,false);
      // coiffure OU casque (les deux s'excluent) : on retire d'abord l'un puis l'autre avant de poser celui du préréglage
      if(gear.helmet!=='none')await setHelmet(gear.helmet,false);
      else{await setHelmet('none',false);setHairStyle(gear.hair,false);}
      await setNeck(preset.neck||'none',false);
      paintAll();save();refresh();invalidateHud();
    }catch(error){console.warn('[Préréglage] Application partielle de '+preset.name,error);}
    finally{if(button)setBusy(button,false);}
  }
  const applyPreset=(index,button)=>applyPresetData(PRESETS[index],button);

  // ---------- Construction du menu ----------
  const cards=[],hairStyleButtons=[];
  FACES.forEach((name,i)=>{
    const {b,preview}=makeCard('head-card');
    b.title=name;b.setAttribute('aria-label',name);
    hoverTitle(b,name);b.onclick=()=>pickFace(i,b);
    headOptions.appendChild(b);cards.push(b);
    addItem(headGallery,b,preview,()=>({size:96,head:i,colors:previewColors('head',(HEAD_MODELS[i]||{}).file)}),'head-card-preview');
  });
  [['none','Aucune'],...HAIR_MODELS.map(hair=>[hair.file.replace(/\.dat$/i,''),hair.name])].forEach(([style,label])=>{
    const {b,preview}=makeCard('head-card');   // même carte que les têtes
    b.title=label;b.setAttribute('aria-label',label);
    hoverTitle(b,label);b.onclick=()=>{setHairStyle(style);applyItemDefaults('hair',style);};
    hairOptions.appendChild(b);hairStyleButtons.push([style,b]);
    addItem(hairGallery,b,preview,()=>({size:96,hair:style,colors:previewColors('hair',style)}),'head-card-preview');
  });
  [{file:'none',name:'Aucun casque'},...HELMET_MODELS].forEach(helmet=>{
    const {b,preview}=makeCard('head-card');
    b.title=helmet.name;b.setAttribute('aria-label',helmet.name);hoverTitle(b,helmet.name);
    bindAsync(b,()=>setHelmet(helmet.file).then(ok=>{if(ok)applyItemDefaults('helmet',helmet.file);return ok;}),'ce casque',helmet.file);
    helmetOptions.appendChild(b);helmetButtons.push(b);
    addItem(helmetGallery,b,preview,()=>({size:96,options:{helmetFile:helmet.file},colors:previewColors('helmet',helmet.file)}),'head-card-preview');
  });
  [{file:'none',name:'Aucun accessoire'},...NECK_MODELS].forEach(part=>{
    const {b,preview}=makeCard('head-card');
    b.title=part.name;b.setAttribute('aria-label',part.name);hoverTitle(b,part.name);
    bindAsync(b,()=>setNeck(part.file).then(ok=>{if(ok)applyItemDefaults('neck',part.file);return ok;}),'cet accessoire de cou',part.file);
    neckOptions.appendChild(b);neckButtons.push(b);
    addItem(neckGallery,b,preview,()=>({size:96,options:{neckFile:part.file}}),'head-card-preview');
  });
  TORSO_MODELS.forEach((torso,i)=>{
    const {b,preview}=makeCard('head-card');
    b.title=torso.name;b.setAttribute('aria-label',torso.name);hoverTitle(b,torso.name);
    bindAsync(b,()=>setTorso(i).then(ok=>{if(ok)applyItemDefaults('torso',torso.file);return ok;}),'ce torse',torso.file);
    torsoOptions.appendChild(b);torsoButtons.push(b);
    addItem(torsoGallery,b,preview,()=>({size:96,options:{torsoFile:torso.file},colors:previewColors('torso',torso.file)}),'head-card-preview');
  });
  LEG_MODELS.forEach((legs,i)=>{
    const {b,preview}=makeCard('head-card leg-card');
    b.title=legs.name;b.setAttribute('aria-label',legs.name);hoverTitle(b,legs.name);
    bindAsync(b,()=>setLegs(i).then(ok=>{if(ok)applyItemDefaults('legs',legs.file);return ok;}),'ces jambes',legs.file);
    legOptions.appendChild(b);legButtons.push(b);
    addItem(legsGallery,b,preview,()=>({size:96,options:{legsFile:legs.file},colors:previewColors('legs',legs.file)}),'head-card-preview');
  });


  // ---------- Palettes par zone de couleur ----------
  // Une pièce LDraw porte souvent plusieurs couleurs. Chaque couleur significative (au-delà de la couleur principale, déjà
  // réglée par les palettes ci-dessus) reçoit sa propre palette. Le nombre de palettes suit le nombre de couleurs de la pièce ;
  // la taille de chacune s'adapte : une seule zone → toute la palette ; plusieurs zones → les teintes proches d'abord.
  const zoneStyle=document.createElement('style');
  zoneStyle.textContent=`.zone-box{margin:6px 0 12px;padding:8px 10px;border-radius:12px;background:rgba(127,127,127,.12)}
.zone-box[hidden]{display:none}
.zone-title{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px}
.zone-row{margin:8px 0}
.zone-head{display:flex;align-items:center;gap:8px;font-size:13px}
.zone-chip{width:18px;height:18px;border-radius:50%;border:2px solid rgba(0,0,0,.3);flex:none}
.zone-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.zone-reset{font:inherit;font-size:12px;padding:2px 8px;border-radius:8px;border:1px solid rgba(127,127,127,.5);background:transparent;color:inherit;cursor:pointer}
.zone-reset:disabled{opacity:.35;cursor:default}
.zone-swatches{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}
.zone-sw{width:26px;height:26px;padding:0;border-radius:8px;border:2px solid rgba(0,0,0,.28);cursor:pointer}
.zone-sw.orig{border-style:dashed;border-color:rgba(255,255,255,.85);box-shadow:0 0 0 1px rgba(0,0,0,.45)}
.zone-sw.on{outline:3px solid #1b72f2;outline-offset:1px}
.zone-more>summary{cursor:pointer;font-size:12px;opacity:.75;margin-top:6px}`;
  document.head.appendChild(zoneStyle);

  const rgbOf=value=>[value>>16&255,value>>8&255,value&255];
  const colorDistance=(a,b)=>{const p=rgbOf(a),q=rgbOf(b);return (p[0]-q[0])**2+(p[1]-q[1])**2+(p[2]-q[2])**2;};
  function toneVariants(value){   // nuances plus sombres / plus claires de la couleur d'origine
    const color=new THREE.Color(value),hsl={};color.getHSL(hsl);
    return [-.24,-.12,.12,.24].map(delta=>new THREE.Color().setHSL(hsl.h,hsl.s,Math.min(.95,Math.max(.05,hsl.l+delta))).getHex());
  }
  function zoneSwatches(zone,zoneCount){
    const shown=new Set([zone.defaultColor]),primary=[{hex:zone.defaultColor,orig:true}];
    toneVariants(zone.defaultColor).forEach(hex=>{if(!shown.has(hex)){shown.add(hex);primary.push({hex});}});
    // palette du jeu triée par proximité avec la couleur d'origine : les bons choix d'abord
    const sorted=COLORS.filter(hex=>!shown.has(hex)).sort((a,b)=>colorDistance(a,zone.defaultColor)-colorDistance(b,zone.defaultColor));
    const near=zoneCount<=1?sorted.length:zoneCount<=3?14:8;
    sorted.slice(0,near).forEach(hex=>primary.push({hex}));
    return {primary,more:sorted.slice(near).map(hex=>({hex}))};
  }
  const zoneMount=[];
  const zoneFile=(list,index)=>(list[index]||list[0]||{}).file;
  const ZONE_SECTIONS=[
    {tab:'head',region:'head',title:'Couleurs de la tête',file:()=>(HEAD_MODELS[faceI]||HEAD_MODELS[initialHeadIndex]||{}).file,anchor:headOptions,mode:'before'},
    {tab:'hair',region:'hair',title:'Couleurs de la coiffure',file:()=>hairStyle!=='none'?hairStyle:null,anchor:hairOptions,mode:'before'},
    {tab:'hairColor',region:'hair',title:'Couleurs de la coiffure',file:()=>hairStyle!=='none'?hairStyle:null,anchor:hairColorOptions,mode:'after'},
    {tab:'hairColor',region:'helmet',title:'Couleurs du casque',file:()=>helmetFile!=='none'?helmetFile:null,anchor:'previous',mode:'after'},
    {tab:'helmet',region:'helmet',title:'Couleurs du casque',file:()=>helmetFile!=='none'?helmetFile:null,anchor:helmetColorOptions,mode:'after'},
    {tab:'neck',region:'neck',title:'Couleurs de l’accessoire',file:()=>neckFile!=='none'?neckFile:null,anchor:neckOptions,mode:'before'},
    {tab:'torso',region:'torso',title:'Autres couleurs du torse',file:()=>zoneFile(TORSO_MODELS,torsoIndex),anchor:torsoColorOptions,mode:'after'},
    {tab:'torso',region:'sleeves',title:'Autres couleurs des manches',file:()=>zoneFile(TORSO_MODELS,torsoIndex),anchor:sleeveColorOptions,mode:'after'},
    {tab:'legs',region:'legs',title:'Autres couleurs des jambes',file:()=>zoneFile(LEG_MODELS,legIndex),anchor:legsColorOptions,mode:'after'}
  ];
  let previousBox=null;
  ZONE_SECTIONS.forEach(section=>{
    const box=document.createElement('div');box.className='zone-box';box.hidden=true;section.box=box;section.sig='';
    const anchor=section.anchor==='previous'?previousBox:section.anchor;
    if(anchor){if(section.mode==='before')anchor.before(box);else anchor.after(box);previousBox=box;}
    else section.box=null;
  });
  function buildZoneSection(section,file,zones){
    const box=section.box;box.textContent='';
    const title=document.createElement('div');title.className='group-label zone-title';
    const label=document.createElement('span');label.textContent=section.title+' ('+zones.length+')';title.appendChild(label);
    if(zones.length>1){
      const all=document.createElement('button');all.type='button';all.className='zone-reset';all.textContent='↺ Tout';all.title='Retrouver toutes les couleurs d’origine';
      all.onclick=()=>{zones.forEach(zone=>window.setCharacterZoneColor(section.region,file,zone.id,null));save();refresh();invalidateHud();};
      title.appendChild(all);
    }
    box.appendChild(title);
    section.rows=zones.map((zone,index)=>{
      const row=document.createElement('div');row.className='zone-row';
      const head=document.createElement('div');head.className='zone-head';
      const chip=document.createElement('span');chip.className='zone-chip';
      const name=document.createElement('span');name.className='zone-name';
      name.textContent='Zone '+(index+1)+' · '+PAL[colorIndex(zone.defaultColor)][1];
      const reset=document.createElement('button');reset.type='button';reset.className='zone-reset';reset.textContent='↺';reset.title='Couleur d’origine';
      reset.onclick=()=>{window.setCharacterZoneColor(section.region,file,zone.id,null);save();refresh();invalidateHud();};
      head.append(chip,name,reset);row.appendChild(head);
      const {primary,more}=zoneSwatches(zone,zones.length),buttons=[];
      const makeSwatch=item=>{
        const b=document.createElement('button');b.type='button';b.className='zone-sw'+(item.orig?' orig':'');
        b.style.backgroundColor=hex(item.hex);b.dataset.hex=String(item.hex);
        const colorName=item.orig?'Couleur d’origine':PAL[colorIndex(item.hex)][1];
        b.title=colorName;b.setAttribute('aria-label',name.textContent+' : '+colorName);
        b.onclick=()=>{
          window.setCharacterZoneColor(section.region,file,zone.id,item.hex===zone.defaultColor?null:item.hex);
          save();refresh();invalidateHud();
        };
        buttons.push(b);return b;
      };
      const rowOne=document.createElement('div');rowOne.className='zone-swatches';primary.forEach(item=>rowOne.appendChild(makeSwatch(item)));
      row.appendChild(rowOne);
      if(more.length){
        const details=document.createElement('details');details.className='zone-more';
        const summary=document.createElement('summary');summary.textContent='Toutes les couleurs';details.appendChild(summary);
        const rowTwo=document.createElement('div');rowTwo.className='zone-swatches';more.forEach(item=>rowTwo.appendChild(makeSwatch(item)));
        details.appendChild(rowTwo);row.appendChild(details);
      }
      box.appendChild(row);
      return {id:zone.id,chip,reset,buttons};
    });
  }
  function renderZoneSections(){
    const read=typeof window.getCharacterColorZones==='function'?window.getCharacterColorZones:null;
    ZONE_SECTIONS.forEach(section=>{
      if(!section.box)return;
      const file=read?section.file():null,zones=file?read(section.region,file):[];
      if(!zones.length){section.box.hidden=true;section.sig='';return;}
      section.box.hidden=false;
      const sig=section.region+':'+file+':'+zones.map(zone=>zone.id).join(',');
      if(sig!==section.sig){section.sig=sig;buildZoneSection(section,file,zones);}
      zones.forEach(zone=>{   // état : pastille, bouton « origine », swatch sélectionné
        const row=section.rows.find(item=>item.id===zone.id);if(!row)return;
        row.chip.style.backgroundColor=hex(zone.color);
        row.reset.disabled=zone.color===zone.defaultColor;
        row.buttons.forEach(b=>{const on=Number(b.dataset.hex)===zone.color;b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
      });
    });
  }
  window.addEventListener('brickworld:zones',()=>{try{renderZoneSections();}catch(error){console.warn('[Zones] affichage impossible :',error);}});

  function refresh(){
    renderZoneSections();
    skinPalette.refresh();hairColorPalette.refresh();helmetColorPalette.refresh();
    torsoColorPalette.refresh();sleeveColorPalette.refresh();legsColorPalette.refresh();
    presetButtons.forEach((b,i)=>{const on=presetIsActive(PRESETS[i]);b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
    cards.forEach((b,i)=>{b.classList.toggle('on',i===faceI);b.setAttribute('aria-pressed',String(i===faceI));});
    helmetButtons.forEach((b,i)=>{
      const on=(i===0?helmetFile==='none':HELMET_MODELS[i-1].file===helmetFile);
      b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));
    });
    neckButtons.forEach((b,i)=>{const on=(i===0?neckFile==='none':NECK_MODELS[i-1].file===neckFile);b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
    torsoButtons.forEach((b,i)=>{b.classList.toggle('on',i===torsoIndex);b.setAttribute('aria-pressed',String(i===torsoIndex));});
    legButtons.forEach((b,i)=>{b.classList.toggle('on',i===legIndex);b.setAttribute('aria-pressed',String(i===legIndex));});
    applyTab();
    hairStyleButtons.forEach(([style,b])=>{
      const on=style===hairStyle;b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));
    });
    renderDefaultsDock();
    scheduleGalleries();
  }
  const palette=(container,get,set)=>container?makePalette(container,get,set):{refresh(){}};   // tolère un index.html plus ancien
  const skinPalette=palette(skinOptions,()=>skin,i=>setSkin(i));
  const hairColorPalette=palette(hairColorOptions,()=>hairColor,i=>setHairColor(i));
  const helmetColorPalette=palette(helmetColorOptions,()=>hairColor,i=>setHairColor(i));   // le casque partage la couleur des cheveux
  const torsoColorPalette=palette(torsoColorOptions,()=>torsoColor,i=>setTorsoColor(i));
  const sleeveColorPalette=palette(sleeveColorOptions,()=>sleeveColor,i=>setSleeveColor(i));
  const legsColorPalette=palette(legsColorOptions,()=>legsColor,i=>setLegsColor(i));

  // ---------- Ouverture / fermeture ----------
  const closeChar=()=>{charPanel.hidden=true;charBtn.setAttribute('aria-expanded','false');};
  charBtn.onclick=()=>{
    const open=charPanel.hidden;
    charPanel.hidden=!open;charBtn.setAttribute('aria-expanded',String(open));
    if(open){
      buildPanel.hidden=true;
      settingsPanel.hidden=true;settingsBtn.setAttribute('aria-expanded','false');
      const np=$('netPanel'),jb=$('joinBtn');
      if(np&&!np.hidden){np.hidden=true;if(jb)jb.setAttribute('aria-expanded','false');}
      refresh();
      showTab(tab);
    }
  };
  settingsBtn.addEventListener('click',()=>{if(!settingsPanel.hidden)closeChar();});
  document.addEventListener('pointerdown',e=>{if(!bar.contains(e.target)&&!charPanel.contains(e.target)&&!(defaultsDock&&defaultsDock.el.contains(e.target)))closeChar();});
  tabButtons.forEach(b=>{b.onclick=()=>showTab(b.dataset.tab);});
  charClose.onclick=closeChar;
  // après un clic souris, le bouton rend le focus (sinon Espace / flèches resteraient captés par lui)
  charPanel.addEventListener('click',e=>{const b=e.target.closest('button');if(b&&e.detail>0)b.blur();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!charPanel.hidden){closeChar();charBtn.focus();}});

  // la barre d'outils (bouton ☺, touche F, import d'un PNG…) change aussi le visage : on garde le menu à jour
  if(typeof ui==='function'){
    const baseUi=ui;
    window.ui=function(){baseUi.apply(this,arguments);refresh();};
  }

  // ---------- Mode développeur : éditeur de préréglages (?dev=1, voir character-presets.js) ----------
  if(window.BRICKWORLD_DEV&&typeof window.BRICKWORLD_SAVE_PRESETS_DEV==='function'){
    window.BrickPresetDev={
      catalogs:()=>({heads:HEAD_MODELS,torsos:TORSO_MODELS,legs:LEG_MODELS,necks:NECK_MODELS,hairs:HAIR_MODELS,helmets:HELMET_MODELS,colors:COLORS}),
      source:()=>JSON.parse(JSON.stringify(window.BRICKWORLD_PRESETS_SOURCE||PRESETS)),
      commit(list){PRESETS=window.BRICKWORLD_SAVE_PRESETS_DEV(list);buildPresetCards();refresh();return PRESETS.length;},
      reset(){window.BRICKWORLD_RESET_PRESETS_DEV();location.reload();},
      apply:preset=>applyPresetData(preset,null),
      snapshot(){   // le personnage actuellement affiché, sous forme de préréglage
        const head=HEAD_MODELS[faceI]||{},torso=TORSO_MODELS[torsoIndex]||{},legs=LEG_MODELS[legIndex]||{};
        const p={name:'Nouveau personnage',subtitle:'',head:head.file,torso:torso.file,legs:legs.file,skin:COLORS[skin],
          colors:{torso:COLORS[torsoColor],sleeves:COLORS[sleeveColor],legs:COLORS[legsColor],hair:COLORS[hairColor]}};
        if(neckFile!=='none')p.neck=neckFile;
        if(!head.customHead){if(helmetFile!=='none')p.helmet=helmetFile;else if(hairStyle!=='none')p.hair=hairStyle+'.dat';}
        return p;
      }
    };
    const editBtn=document.createElement('button');editBtn.type='button';editBtn.className='zone-reset';
    editBtn.textContent='✎ Éditer les préréglages (dev)';editBtn.style.cssText='margin:0 0 8px;padding:4px 10px';
    presetOptions.parentNode.insertBefore(editBtn,presetOptions);
    editBtn.onclick=()=>{
      if(window.BrickPresetEditor)return window.BrickPresetEditor.open();
      const s=document.createElement('script');s.src='preset-editor.js';
      s.onload=()=>window.BrickPresetEditor&&window.BrickPresetEditor.open();
      s.onerror=()=>alert('preset-editor.js est introuvable : il doit être à côté des autres fichiers .js.');
      document.head.appendChild(s);
    };
  }

  // ---------- Restauration de la dernière sélection ----------
  paintAll();
  setHairStyle(hairStyle,false);
  let savedHeadIndex=typeof saved.headFile==='string'?HEAD_MODELS.findIndex(head=>
    head.file===saved.headFile&&(!saved.headType||(saved.headType==='custom')===head.customHead)):-1;
  if(savedHeadIndex<0&&typeof saved.headFile==='string'){
    savedHeadIndex=HEAD_MODELS.findIndex(head=>head.file===saved.headFile);
  }
  if(savedHeadIndex<0&&typeof saved.headFile!=='string'&&Number.isInteger(saved.face)&&saved.face>=0&&saved.face<FACES.length){
    savedHeadIndex=saved.face;
  }
  // Older profiles saved the integrated Yeti head as a separate hairstyle.
  const migratedHairHeadIndex=typeof saved.hairStyle==='string'?HEAD_MODELS.findIndex(head=>
    head.customHead&&head.file.toLowerCase()===(saved.hairStyle+'.dat').toLowerCase()):-1;
  if(migratedHairHeadIndex>=0&&(savedHeadIndex<0||!HEAD_MODELS[savedHeadIndex].customHead)){
    savedHeadIndex=migratedHairHeadIndex;
  }
  const savedHeadIsCustom=savedHeadIndex>=0&&savedHeadIndex<FACES.length&&!!HEAD_MODELS[savedHeadIndex].customHead;
  helmetFile=savedHeadIsCustom?'none':savedHelmetFile;
  const restoreHead=savedHeadIndex>=0&&savedHeadIndex<FACES.length&&savedHeadIndex!==faceI
    ?setFace(savedHeadIndex).catch(error=>{console.error('Restauration de la tête impossible :',error);return false;})
    :Promise.resolve(true);
  const savedLegIndex=typeof saved.legsFile==='string'?LEG_MODELS.findIndex(legs=>legs.file===saved.legsFile):-1;
  if(savedLegIndex>=0&&savedLegIndex!==legIndex){
    setLegs(savedLegIndex,false)
      .catch(error=>console.error('Restauration des jambes impossible :',error));
  }
  const restoreTorso=availableTorsoIndex>=0&&availableTorsoIndex!==torsoIndex
    ?setTorso(availableTorsoIndex,false).catch(error=>{console.error('Restauration du torse impossible :',error);return false;})
    :Promise.resolve(true);
  if(savedHelmetFile!=='none'&&!savedHeadIsCustom){
    setHelmet(savedHelmetFile,false).catch(error=>console.error('Restauration du casque impossible :',error));
  }
  if(neckFile!=='none'){
    Promise.all([restoreHead,restoreTorso]).then(()=>setNeck(neckFile,false))
      .catch(error=>console.error('Restauration de l’accessoire de cou impossible :',error));
  }
  refresh();
})();
