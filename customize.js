// ==========================================================================
// Menu « Personnage » : couleur de peau (briques) + choix de la tête (vignettes rendues en direct).
// À charger APRÈS app.js (il réutilise fig, FACES, faceI, nextFace, flashMaterials, ui, bar…).
// ==========================================================================
(()=>{
  'use strict';
  if(typeof fig==='undefined'||typeof FACES==='undefined'||typeof nextFace!=='function')return;

  const LEGACY_SKINS=[0xFAC80A,0xF6D7B3,0xBB805A,0xAA7D55,0x5F3109,0x352100,
    0xD7BA8C,0x969696,0xA5CA18,0x469BC3,0xCDA4DE,0xC8509B];
  const THUMB=144,KEY='brickworld.character',DEFAULT_HAIR_COLOR=0xD7BA8C;
  const charBtn=document.getElementById('charBtn'),charPanel=document.getElementById('charPanel'),
        skinOptions=document.getElementById('skinOptions'),headOptions=document.getElementById('headOptions'),
        hairOptions=document.getElementById('hairOptions'),hairColorOptions=document.getElementById('hairColorOptions'),
        skinNote=document.getElementById('skinNote');
  if(!charBtn||!charPanel)return;

  let skin=COLORS.indexOf(0xFAC80A),saved={};
  try{saved=JSON.parse(localStorage.getItem(KEY)||'{}')||{};}catch(e){}
  const savedSkinColor=Number.isInteger(saved.skinColor)?saved.skinColor:
    (Number.isInteger(saved.skin)&&saved.skin>=0&&saved.skin<LEGACY_SKINS.length?LEGACY_SKINS[saved.skin]:null);
  if(savedSkinColor!==null&&COLORS.includes(savedSkinColor))skin=COLORS.indexOf(savedSkinColor);
  let hairStyle=['first','25379','64798'].includes(saved.hairStyle)?saved.hairStyle:'none';
  const storedHairColor=Number.isInteger(saved.hairColor)&&COLORS.includes(saved.hairColor)?saved.hairColor:DEFAULT_HAIR_COLOR;
  let hairColor=COLORS.indexOf(storedHairColor);
  const save=()=>{try{localStorage.setItem(KEY,JSON.stringify({
    skinColor:COLORS[skin],face:faceI,hairStyle,hairColor:COLORS[hairColor]
  }));}catch(e){}};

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
    scheduleHeads(80);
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

  function setFace(i){
    let guard=0;
    while(faceI!==i&&guard++<FACES.length+3)nextFace();
  }
  function pickFace(i){setFace(i);save();if(typeof ui==='function')ui();if(window.hudInvalidate)window.hudInvalidate();}

  // ---------- Construction du menu ----------
  const thumbs=[],cards=[],hairStyleButtons=[];
  FACES.forEach((name,i)=>{
    const b=document.createElement('button');b.type='button';b.className='head-card';
    const cv=document.createElement('canvas');cv.width=cv.height=THUMB;
    const lab=document.createElement('span');lab.textContent=name;
    b.append(cv,lab);b.onclick=()=>pickFace(i);
    headOptions.appendChild(b);thumbs.push(cv);cards.push(b);
  });
  [['none','Aucune'],['first','Short Combed Hair'],['25379','Flat Top with Straight Even Sections (25379)'],['64798',"Hair Swept Back with Widow's Peak (64798)"]].forEach(([style,label])=>{
    const b=document.createElement('button');b.type='button';b.className='hair-option';
    b.textContent=label;b.onclick=()=>setHairStyle(style);
    hairOptions.appendChild(b);hairStyleButtons.push([style,b]);
  });

  function refresh(){
    skinPalette.refresh();
    cards.forEach((b,i)=>{b.classList.toggle('on',i===faceI);b.setAttribute('aria-pressed',String(i===faceI));});
    hairStyleButtons.forEach(([style,b])=>{
      const on=style===hairStyle;b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));
    });
    hairColorPalette.refresh();
  }
  const skinPalette=makePalette(skinOptions,()=>skin,i=>setSkin(i));
  const hairColorPalette=makePalette(hairColorOptions,()=>hairColor,i=>setHairColor(i));

  // ---------- Vignettes : chaque tête est rendue par le jeu, avec la peau choisie ----------
  let timer=0;
  function renderHeads(){
    if(charPanel.hidden||!window.hudCapture||(typeof ST!=='undefined'&&ST.dead))return;
    const keep=faceI;
    try{
      FACES.forEach((n,i)=>{
        setFace(i);
        const cv=window.hudCapture(THUMB);
        if(cv){const g=thumbs[i].getContext('2d');g.clearRect(0,0,THUMB,THUMB);g.drawImage(cv,0,0);}
      });
    }finally{setFace(keep);if(typeof ui==='function')ui();}
  }
  function scheduleHeads(ms){clearTimeout(timer);timer=setTimeout(renderHeads,ms);}

  // ---------- Ouverture / fermeture ----------
  const closeChar=()=>{charPanel.hidden=true;charBtn.setAttribute('aria-expanded','false');};
  charBtn.onclick=()=>{
    const open=charPanel.hidden;
    charPanel.hidden=!open;charBtn.setAttribute('aria-expanded',String(open));
    if(open){
      settingsPanel.hidden=true;settingsBtn.setAttribute('aria-expanded','false');
      refresh();renderHeads();
      setTimeout(renderHeads,400);setTimeout(renderHeads,1400);   // relances : textures de visage chargées en retard
    }
  };
  settingsBtn.addEventListener('click',()=>{if(!settingsPanel.hidden)closeChar();});
  document.addEventListener('pointerdown',e=>{if(!bar.contains(e.target))closeChar();});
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
  if(Number.isInteger(saved.face)&&saved.face>=0&&saved.face<FACES.length&&saved.face!==faceI){setFace(saved.face);ui();}
  refresh();
})();
