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
  let saved={};
  try{saved=JSON.parse(localStorage.getItem(KEY)||'{}')||{};}catch(e){}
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
    neckFile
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
      if(selected)save();
    }).catch(error=>{
      button.disabled=false;button.removeAttribute('aria-busy');
      button.title='Impossible de charger cette tête : voir la console.';
      console.error('Sélection de la tête impossible :',HEAD_MODELS[i].file,error);
    });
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
    if(spec.colors)paint(spec.colors);   // couleurs propres au préréglage, rétablies juste après la capture
    try{return await window.hudCapture(spec.size,spec.head,spec.hair,spec.options);}
    finally{if(spec.colors)paintAll();}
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

  const sk=()=>COLORS[skin],all=()=>[skin,hairColor,torsoColor,sleeveColor,legsColor,faceI].join(',');
  const headGallery=makeGallery('head',()=>String(sk()));
  const hairGallery=makeGallery('hair',()=>[COLORS[hairColor],sk(),faceI].join(','));hairGallery.skipIntegrated=true;
  const helmetGallery=makeGallery('helmet',()=>[COLORS[hairColor],sk(),faceI].join(','));helmetGallery.skipIntegrated=true;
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
  const PRESETS=Array.isArray(window.BRICKWORLD_PRESETS)?window.BRICKWORLD_PRESETS:[];
  const presetButtons=[];
  const presetColors=preset=>{
    const c=preset.colors||{},pick=(value,fallback)=>COLORS[colorIndex(value!=null?value:fallback)];
    const skinValue=pick(preset.skin,COLORS[skin]),torso=pick(c.torso,DEFAULT_BODY_COLOR);
    return {skin:skinValue,torso,sleeves:pick(c.sleeves,c.torso!=null?c.torso:DEFAULT_BODY_COLOR),legs:pick(c.legs,DEFAULT_BODY_COLOR)};
  };
  PRESETS.forEach((preset,index)=>{
    const b=document.createElement('button');b.type='button';b.className='preset-card';
    const preview=document.createElement('span');preview.className='preset-preview head-card-preview-pending';
    const name=document.createElement('strong');name.textContent=preset.name;
    const sub=document.createElement('small');sub.textContent=preset.subtitle;
    b.append(preview,name,sub);b.title='Appliquer '+preset.name;
    b.onclick=()=>applyPreset(index,b);presetOptions.appendChild(b);presetButtons.push(b);
    addItem(presetGallery,b,preview,()=>{
      const hi=HEAD_MODELS.findIndex(h=>h.file===preset.head),torso=TORSO_MODELS.find(t=>t.file===preset.torso),
            legs=LEG_MODELS.find(l=>l.file===preset.legs);
      if(hi<0||!torso||!legs)throw new Error('Modèle absent du catalogue : '+preset.name);
      // tête, torse et jambes du préréglage, SANS la coiffure / le casque actuels, avec les couleurs du préréglage
      return {size:144,head:hi,hair:'none',options:{torsoFile:torso.file,legsFile:legs.file,helmetFile:'none',neckFile:preset.neck||'none',fullCharacter:true},colors:presetColors(preset)};
    },'preset-preview');
  });
  function presetIsActive(preset){
    const hi=HEAD_MODELS.findIndex(h=>h.file===preset.head),c=presetColors(preset);
    return hi===faceI&&(TORSO_MODELS[torsoIndex]||{}).file===preset.torso&&(LEG_MODELS[legIndex]||{}).file===preset.legs&&
      COLORS[skin]===c.skin&&COLORS[torsoColor]===c.torso&&COLORS[sleeveColor]===c.sleeves&&COLORS[legsColor]===c.legs&&
      hairStyle==='none'&&helmetFile==='none'&&neckFile===(preset.neck||'none');
  }
  async function applyPreset(index,button){
    const preset=PRESETS[index];if(!preset)return;
    setBusy(button,true);
    try{
      const hi=HEAD_MODELS.findIndex(h=>h.file===preset.head),ti=TORSO_MODELS.findIndex(t=>t.file===preset.torso),li=LEG_MODELS.findIndex(l=>l.file===preset.legs);
      if(hi<0||ti<0||li<0)throw new Error('Une ou plusieurs pièces ne sont pas déclarées dans les catalogues.');
      const c=presetColors(preset);
      skin=colorIndex(c.skin);torsoColor=colorIndex(c.torso);sleeveColor=colorIndex(c.sleeves);legsColor=colorIndex(c.legs);
      paintAll();invalidateHud();   // les couleurs changent tout de suite, pendant que les modèles se chargent
      await setFace(hi);await setTorso(ti,false);await setLegs(li,false);
      setHairStyle('none',false);await setHelmet('none',false);await setNeck(preset.neck||'none',false);
      paintAll();save();refresh();invalidateHud();
    }catch(error){console.warn('[Préréglage] Application partielle de '+preset.name,error);}
    finally{setBusy(button,false);}
  }

  // ---------- Construction du menu ----------
  const cards=[],hairStyleButtons=[];
  FACES.forEach((name,i)=>{
    const {b,preview}=makeCard('head-card');
    b.title=name;b.setAttribute('aria-label',name);
    hoverTitle(b,name);b.onclick=()=>pickFace(i,b);
    headOptions.appendChild(b);cards.push(b);
    addItem(headGallery,b,preview,()=>({size:96,head:i}),'head-card-preview');
  });
  [['none','Aucune'],...HAIR_MODELS.map(hair=>[hair.file.replace(/\.dat$/i,''),hair.name])].forEach(([style,label])=>{
    const {b,preview}=makeCard('head-card');   // même carte que les têtes
    b.title=label;b.setAttribute('aria-label',label);
    hoverTitle(b,label);b.onclick=()=>setHairStyle(style);
    hairOptions.appendChild(b);hairStyleButtons.push([style,b]);
    addItem(hairGallery,b,preview,()=>({size:96,hair:style}),'head-card-preview');
  });
  [{file:'none',name:'Aucun casque'},...HELMET_MODELS].forEach(helmet=>{
    const {b,preview}=makeCard('head-card');
    b.title=helmet.name;b.setAttribute('aria-label',helmet.name);hoverTitle(b,helmet.name);
    bindAsync(b,()=>setHelmet(helmet.file),'ce casque',helmet.file);
    helmetOptions.appendChild(b);helmetButtons.push(b);
    addItem(helmetGallery,b,preview,()=>({size:96,options:{helmetFile:helmet.file}}),'head-card-preview');
  });
  [{file:'none',name:'Aucun accessoire'},...NECK_MODELS].forEach(part=>{
    const {b,preview}=makeCard('head-card');
    b.title=part.name;b.setAttribute('aria-label',part.name);hoverTitle(b,part.name);
    bindAsync(b,()=>setNeck(part.file),'cet accessoire de cou',part.file);
    neckOptions.appendChild(b);neckButtons.push(b);
    addItem(neckGallery,b,preview,()=>({size:96,options:{neckFile:part.file}}),'head-card-preview');
  });
  TORSO_MODELS.forEach((torso,i)=>{
    const {b,preview}=makeCard('head-card');
    b.title=torso.name;b.setAttribute('aria-label',torso.name);hoverTitle(b,torso.name);
    bindAsync(b,()=>setTorso(i),'ce torse',torso.file);
    torsoOptions.appendChild(b);torsoButtons.push(b);
    addItem(torsoGallery,b,preview,()=>({size:96,options:{torsoFile:torso.file}}),'head-card-preview');
  });
  LEG_MODELS.forEach((legs,i)=>{
    const {b,preview}=makeCard('head-card leg-card');
    b.title=legs.name;b.setAttribute('aria-label',legs.name);hoverTitle(b,legs.name);
    bindAsync(b,()=>setLegs(i),'ces jambes',legs.file);
    legOptions.appendChild(b);legButtons.push(b);
    addItem(legsGallery,b,preview,()=>({size:96,options:{legsFile:legs.file}}),'head-card-preview');
  });

  function refresh(){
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
  document.addEventListener('pointerdown',e=>{if(!bar.contains(e.target)&&!charPanel.contains(e.target))closeChar();});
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
