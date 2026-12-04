// ==========================================================================
// Menu « Personnage » : couleur de peau (briques) + modèles de tête disponibles.
// À charger APRÈS app.js (il réutilise fig, FACES, faceI, nextFace, flashMaterials, ui, bar…).
// ==========================================================================
(()=>{
  'use strict';
  if(typeof fig==='undefined'||typeof FACES==='undefined'||typeof nextFace!=='function')return;

  const LEGACY_SKINS=[0xFAC80A,0xF6D7B3,0xBB805A,0xAA7D55,0x5F3109,0x352100,
    0xD7BA8C,0x969696,0xA5CA18,0x469BC3,0xCDA4DE,0xC8509B];
  const KEY='brickworld.character',DEFAULT_HAIR_COLOR=0xD7BA8C;
  const charBtn=document.getElementById('charBtn'),charPanel=document.getElementById('charPanel'),
        skinOptions=document.getElementById('skinOptions'),headOptions=document.getElementById('headOptions'),
        hairOptions=document.getElementById('hairOptions'),hairColorOptions=document.getElementById('hairColorOptions'),
        skinNote=document.getElementById('skinNote');
  if(!charBtn||!charPanel)return;

  // ---------- Onglets + bandeau de titre (en haut de l'écran) ----------
  const charTabs=document.getElementById('charTabs'),charClose=document.getElementById('charClose'),
        charKicker=document.getElementById('charKicker'),charName=document.getElementById('charName');
  const groups={};charPanel.querySelectorAll('.option-group[data-tab]').forEach(g=>{groups[g.dataset.tab]=g;});
  const tabButtons=[...charTabs.querySelectorAll('.char-tab')];
  const KICKERS={skin:'Couleur de peau',head:'Tête',hair:'Coiffure',hairColor:'Couleur des cheveux'};
  let tab='head',hoverText=null;
  const hex=value=>'#'+value.toString(16).padStart(6,'0');
  function currentName(){
    if(tab==='skin')return PAL[skin][1];
    if(tab==='hairColor')return PAL[hairColor][1];
    if(tab==='head')return faceI<FACES.length?FACES[faceI]:'Visage importé';
    const hair=HAIR_MODELS.find(h=>h.file.replace(/\.dat$/i,'')===hairStyle);
    return hairStyle==='none'?'Aucune':(hair?hair.name:hairStyle);
  }
  function updateTitle(){charKicker.textContent=KICKERS[tab];charName.textContent=hoverText!==null?hoverText:currentName();}
  function hoverTitle(el,text){   // survol / focus d'un médaillon : son nom s'affiche en haut ; sinon, la sélection actuelle
    const on=()=>{hoverText=text;updateTitle();},off=()=>{hoverText=null;updateTitle();};
    el.addEventListener('pointerenter',on);el.addEventListener('pointerleave',off);el.addEventListener('focus',on);el.addEventListener('blur',off);
  }
  function applyTab(){
    const integrated=!!(HEAD_MODELS[faceI]&&HEAD_MODELS[faceI].customHead);   // tête avec cheveux intégrés : pas de coiffure séparée
    tabButtons.forEach(b=>{if(b.dataset.tab==='hair'||b.dataset.tab==='hairColor')b.hidden=integrated;});
    if(integrated&&(tab==='hair'||tab==='hairColor'))tab='head';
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
    if(tab==='head')loadHeadPreviews();
    if(tab==='hair')loadHairPreviews();   // les aperçus ne sont rendus que pour l'onglet affiché
    const selected=tab==='head'?cards[faceI]:tab==='hair'?(hairStyleButtons.find(([style])=>style===hairStyle)||[])[1]:null;
    if(selected)requestAnimationFrame(()=>selected.scrollIntoView({block:'nearest'}));
  }

  let skin=COLORS.indexOf(0xFAC80A),saved={};
  try{saved=JSON.parse(localStorage.getItem(KEY)||'{}')||{};}catch(e){}
  const savedSkinColor=Number.isInteger(saved.skinColor)?saved.skinColor:
    (Number.isInteger(saved.skin)&&saved.skin>=0&&saved.skin<LEGACY_SKINS.length?LEGACY_SKINS[saved.skin]:null);
  if(savedSkinColor!==null&&COLORS.includes(savedSkinColor))skin=COLORS.indexOf(savedSkinColor);
  const availableHairStyles=new Set(hairAssets.map(([style])=>style));
  let hairStyle=availableHairStyles.has(saved.hairStyle)?saved.hairStyle:'none';
  const storedHairColor=Number.isInteger(saved.hairColor)&&COLORS.includes(saved.hairColor)?saved.hairColor:DEFAULT_HAIR_COLOR;
  let hairColor=COLORS.indexOf(storedHairColor);
  const save=()=>{try{localStorage.setItem(KEY,JSON.stringify({
    skinColor:COLORS[skin],face:faceI,headFile:(HEAD_MODELS[faceI]||HEAD_MODELS[initialHeadIndex]||{}).file,
    headType:HEAD_MODELS[faceI]&&HEAD_MODELS[faceI].customHead?'custom':'standard',
    hairStyle,hairColor:COLORS[hairColor]
  }));}catch(e){}};

  window.getCharacterAppearance=()=>({skinColor:COLORS[skin],hairColor:COLORS[hairColor],hairStyle});   // lu par network.js

  // ---------- Parties « peau » du personnage ----------
  // Détection : matériaux de la figurine dont la couleur est le jaune LEGO (tête, mains…).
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
  window.characterSkinMaterials=skinMats;   // lu par network.js : matériaux « peau » à recolorer sur les avatars des autres joueurs
  if(!skinMats.length){
    console.warn('[Personnage] aucune partie « peau » détectée : définissez window.SKIN_PARTS=()=>[matériaux] pour l’indiquer.');
    skinNote.hidden=false;
  }

  function setSkin(i,persist=true){
    skin=i;const c=lin(COLORS[i]);
    skinMats.forEach(mat=>{
      mat.color.copy(c);
      const f=flashMaterials.find(o=>o.material===mat);   // sinon le clignotement d'invincibilité remettrait l'ancienne couleur
      if(f)f.color.copy(c);
    });
    if(persist)save();
    refresh();
    if(window.hudInvalidate)window.hudInvalidate();
  }
  function setHairStyle(style,persist=true){
    hairStyle=style;
    window.setCharacterHairStyle(style);
    if(persist)save();
    refresh();
    if(window.hudInvalidate)window.hudInvalidate();
  }
  function setHairColor(i,persist=true){
    hairColor=i;
    window.setCharacterHairColor(COLORS[i]);
    if(persist)save();
    refresh();
    if(window.hudInvalidate)window.hudInvalidate();
  }

  function setFace(i){return window.setCharacterHead(i);}
  let headPreviewsPromise=null;
  function loadHeadPreviews(){
    if(headPreviewsPromise)return headPreviewsPromise;
    headPreviewsPromise=(async()=>{
      if(typeof window.hudCapture!=='function'){
        console.error('[Personnage] Capture des aperçus de tête indisponible.');
        return;
      }
      for(let i=0;i<cards.length;i++){
        const card=cards[i],placeholder=card.querySelector('.head-card-preview-pending');
        if(!placeholder)continue;
        try{
          const preview=await window.hudCapture(96,i);
          if(!preview)throw new Error('La capture de la tête a échoué.');
          preview.className='head-card-preview';
          preview.setAttribute('aria-hidden','true');
          placeholder.replaceWith(preview);
        }catch(error){
          placeholder.classList.remove('head-card-preview-pending');
          placeholder.classList.add('head-card-preview-error');
          console.error('Aperçu de la tête impossible :',HEAD_MODELS[i].file,error);
        }
      }
    })().finally(()=>{headPreviewsPromise=null;});
    return headPreviewsPromise;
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

  // ---------- Construction du menu ----------
  const cards=[],hairStyleButtons=[];
  FACES.forEach((name,i)=>{
    const b=document.createElement('button');b.type='button';b.className='head-card';
    b.title=name;b.setAttribute('aria-label',name);
    const preview=document.createElement('span');preview.className='head-card-preview head-card-preview-pending';
    preview.setAttribute('aria-hidden','true');
    b.append(preview);hoverTitle(b,name);b.onclick=()=>pickFace(i,b);
    headOptions.appendChild(b);cards.push(b);
  });
  [['none','Aucune'],...HAIR_MODELS.map(hair=>[hair.file.replace(/\.dat$/i,''),hair.name])].forEach(([style,label])=>{
    const b=document.createElement('button');b.type='button';b.className='head-card';   // même carte que les têtes
    b.title=label;b.setAttribute('aria-label',label);
    const preview=document.createElement('span');preview.className='head-card-preview head-card-preview-pending';
    preview.setAttribute('aria-hidden','true');
    b.append(preview);hoverTitle(b,label);b.onclick=()=>setHairStyle(style);
    hairOptions.appendChild(b);hairStyleButtons.push([style,b]);
  });

  // Aperçus des coiffures : rendus avec la tête, la peau et la couleur de cheveux actuelles ;
  // ils sont refaits (après un court délai) quand l'un de ces trois éléments change.
  let hairPreviewsPromise=null,hairPreviewKey='',hairPreviewTimer=0;
  const hairKey=()=>[COLORS[hairColor],COLORS[skin],faceI].join(',');
  function loadHairPreviews(){
    if(HEAD_MODELS[faceI]&&HEAD_MODELS[faceI].customHead)return Promise.resolve();
    const key=hairKey();
    if(hairPreviewsPromise||key===hairPreviewKey)return hairPreviewsPromise;
    hairPreviewKey=key;
    hairPreviewsPromise=(async()=>{
      if(typeof window.hudCapture!=='function'){console.error('[Personnage] Capture des aperçus de coiffure indisponible.');return;}
      for(const [style,b] of hairStyleButtons){
        if(hairKey()!==key)break;                       // la sélection a changé : on recommencera
        const current=b.querySelector('.head-card-preview,.head-card-preview-pending');
        try{
          const preview=await window.hudCapture(96,undefined,style);
          if(!preview)throw new Error('La capture de la coiffure a échoué.');
          preview.className='head-card-preview';
          preview.setAttribute('aria-hidden','true');
          current.replaceWith(preview);
        }catch(error){
          current.classList.remove('head-card-preview-pending');
          current.classList.add('head-card-preview-error');
          console.error('Aperçu de la coiffure impossible :',style,error);
        }
      }
    })().finally(()=>{
      hairPreviewsPromise=null;
      if(!charPanel.hidden&&tab==='hair'&&hairKey()!==hairPreviewKey)loadHairPreviews();
    });
    return hairPreviewsPromise;
  }
  function scheduleHairPreviews(){
    clearTimeout(hairPreviewTimer);
    if(!charPanel.hidden&&tab==='hair')hairPreviewTimer=setTimeout(loadHairPreviews,350);
  }

  function refresh(){
    skinPalette.refresh();
    cards.forEach((b,i)=>{b.classList.toggle('on',i===faceI);b.setAttribute('aria-pressed',String(i===faceI));});
    applyTab();
    hairStyleButtons.forEach(([style,b])=>{
      const on=style===hairStyle;b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));
    });
    hairColorPalette.refresh();
    scheduleHairPreviews();
  }
  const skinPalette=makePalette(skinOptions,()=>skin,i=>setSkin(i));
  const hairColorPalette=makePalette(hairColorOptions,()=>hairColor,i=>setHairColor(i));

  // ---------- Ouverture / fermeture ----------
  const closeChar=()=>{charPanel.hidden=true;charBtn.setAttribute('aria-expanded','false');};
  charBtn.onclick=()=>{
    const open=charPanel.hidden;
    charPanel.hidden=!open;charBtn.setAttribute('aria-expanded',String(open));
    if(open){
      settingsPanel.hidden=true;settingsBtn.setAttribute('aria-expanded','false');
      const np=document.getElementById('netPanel'),jb=document.getElementById('joinBtn');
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
  setSkin(savedSkinColor!==null&&COLORS.includes(savedSkinColor)?COLORS.indexOf(savedSkinColor):skin,false);
  setHairColor(hairColor,false);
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
  if(savedHeadIndex>=0&&savedHeadIndex<FACES.length&&savedHeadIndex!==faceI){
    setFace(savedHeadIndex).then(applied=>{if(applied)save();})
      .catch(error=>console.error('Restauration de la tête impossible :',error));
  }else if((typeof saved.headFile==='string'&&savedHeadIndex<0)||saved.hairStyle!==hairStyle){
    save();
  }
  refresh();
})();
