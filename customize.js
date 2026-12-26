// ==========================================================================
// Menu « Personnage » : préréglages, peau, têtes, coiffures, casques, torses (+ manches) et jambes, avec couleurs.
// À charger APRÈS app.js (il réutilise fig, FACES, faceI, flashMaterials, ui, bar…).
// v17 : dock des couleurs sur UNE seule ligne (pastilles du préréglage + boutons dev), sans titre ni cadre séparé.
// v16 : panneau pleine hauteur collé au bord droit (comme le menu de construction) ; le dock des couleurs devient le pied du panneau.
// v15 : logo agrandi sans bulle propre, motif de fond choisi par catégorie (`pattern`, aucun par défaut), pas de nom sous le personnage seul. Bannières refaites (CSS réparé, sol + ombres, filigrane du logo, plus de trou logo / personnages), poses héros / secondaires orientées vers le centre, échelle constante d'une pose à l'autre.
// v14 : onglet « Personnages complets » = bannières par franchise (logo à gauche, 1 à 3 personnages en pose à droite, débordant en haut).
// v13 : mains et hanches recolorables séparément, palettes de zones compactes et sans doublon, couleurs sauvegardées jamais perdues.
// v12 : couleurs du torse / manches / jambes / casque, aperçus toujours à jour (invalidation par dépendances),
//       préréglages affichés avec leurs vraies couleurs.
// ==========================================================================
(()=>{
  'use strict';
  if(typeof fig==='undefined'||typeof FACES==='undefined'||typeof nextFace!=='function')return;
  if(window.__brickCustomizeLoaded){console.warn('[Personnage] customize.js est chargé deux fois : le second chargement est ignoré (il dupliquait les palettes).');return;}
  window.__brickCustomizeLoaded=true;
  { // diagnostic : une couleur déclarée deux fois dans COLORS donne deux pastilles identiques dans toutes les palettes
    const dup=COLORS.filter((c,i)=>COLORS.indexOf(c)!==i);
    if(dup.length)console.warn('[Palette] couleurs en double dans COLORS (pastilles identiques) :',[...new Set(dup)].map(c=>'#'+c.toString(16).padStart(6,'0')).join(', '));
  }

  const LEGACY_SKINS=Palette.legacySkins;
  const KEY='brickworld.character',DEFAULT_HAIR_COLOR=Palette.defaults.hair,DEFAULT_BODY_COLOR=Palette.defaults.body;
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

  // ---------- Panneau pleine hauteur collé au bord droit (même schéma que le menu de construction) ----------
  // Aucune bordure ni arrondi côté écran ; seul le côté qui donne sur le monde a un liseré. `#charPanel#charPanel` : priorité sur styles.css.
  { const st=document.createElement('style');st.id='charSideStyle';
    st.textContent=`#charPanel#charPanel{position:fixed;top:0;bottom:0;right:0;left:auto;height:auto;max-height:none;margin:0;transform:none;
  width:min(92vw,clamp(340px,32vw,580px));max-width:none;box-sizing:border-box;z-index:40;overflow:hidden;
  padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);
  border:0;border-left:3px solid #1e5aa8;border-radius:0;
  background:linear-gradient(180deg,#141d58 0%,#0c1340 55%,#0a1033 100%);box-shadow:-14px 0 36px rgba(0,0,0,.5)}
#charPanel#charPanel[hidden]{display:none}
#charPanel#charPanel:not([hidden]){display:flex;flex-direction:column;animation:cm-in .22s ease-out}
#charPanel#charPanel>*{flex:none}
#charPanel#charPanel>.char-body{flex:1 1 auto;min-height:0;max-height:none;overflow-y:auto;padding-left:10px;padding-right:10px;overscroll-behavior:contain;touch-action:pan-y;scrollbar-width:thin;scrollbar-color:#2c6fe0 transparent}
#charPanel #charTabs{max-width:100%;overflow-x:auto;scrollbar-width:none;touch-action:pan-x}
#charPanel #charTabs::-webkit-scrollbar{display:none}
@keyframes cm-in{from{transform:translateX(28px);opacity:0}to{transform:none;opacity:1}}
/* le dock des couleurs de l'élément est le pied du panneau (plus de position flottante à calculer) */
#charPanel #charDock{position:static!important;inset:auto!important;transform:none!important;width:auto!important;max-width:none!important;margin:0!important;box-sizing:border-box;min-height:0!important;height:auto!important;
  display:flex!important;flex-direction:row;flex-wrap:wrap;align-items:center;gap:6px 10px;
  border:0!important;border-top:3px solid #1e5aa8!important;border-radius:0!important;box-shadow:none!important;padding:6px 10px calc(6px + env(safe-area-inset-bottom,0px))!important;background:rgba(10,16,51,.98)}
#charPanel #charDock[hidden]{display:none!important}
/* une seule ligne : couleurs par défaut de l'élément (préréglage) à gauche, boutons dev à droite au même niveau */
#charPanel #charDock .dock-main{display:flex;flex:1 1 200px;flex-wrap:wrap;align-items:center;gap:6px 8px;min-width:0;min-height:0!important;margin:0!important;padding:0!important;width:auto;max-width:none}
#charPanel #charDock .dock-main[hidden],#charPanel #charDock .dock-all[hidden]{display:none!important}
#charPanel #charDock .dock-row{display:flex;flex-wrap:wrap;gap:6px;overflow:visible;max-height:none;min-height:0;min-width:0;margin:0;padding:0}
#charPanel #charDock .dock-sw{height:32px!important;min-height:0!important;padding:2px 12px 2px 4px!important;gap:6px!important;font-size:13px!important;margin:0!important}
#charPanel #charDock .dock-sw i{width:22px!important;height:22px!important}
#charPanel #charDock .dock-all{height:32px;min-height:0;margin:0;padding:0 10px;font-size:12px}
#charPanel #charDock .dock-dev{display:flex!important;flex:none!important;flex-direction:row!important;flex-wrap:nowrap!important;align-items:center!important;gap:6px!important;
  width:auto!important;min-width:0!important;min-height:0!important;height:auto!important;margin:0 0 0 auto!important;padding:0!important;box-sizing:border-box;
  border:0!important;border-radius:0!important;background:none!important;box-shadow:none!important}
#charPanel #charDock .dock-dev-info{flex:none!important;margin:0!important;padding:1px 7px;border-radius:8px;background:rgba(245,201,40,.16);font-size:11px!important;line-height:1.4;cursor:help}
#charPanel #charDock .dock-dev-btn{flex:none!important;width:32px!important;height:32px!important;font-size:15px!important;margin:0!important}
#charPanel#charPanel .char-part-search-input{padding-left:42px!important}
@media (prefers-reduced-motion:reduce){#charPanel#charPanel:not([hidden]){animation:none}}`;
    document.head.appendChild(st);
  }
  // La molette fait défiler le menu et ne zoome plus la caméra tant que le curseur est dessus.
  window.addEventListener('wheel',e=>{if(!charPanel.hidden&&charPanel.contains(e.target))e.stopImmediatePropagation();},{capture:true,passive:true});
  charPanel.addEventListener('wheel',e=>e.stopPropagation(),{passive:true});

  // ---------- Onglets + bandeau de titre (en haut de l'écran) ----------
  const charTabs=$('charTabs'),charClose=$('charClose'),charKicker=$('charKicker'),charName=$('charName');
  const charBody=charPanel.querySelector('.char-body');
  const groups={};charPanel.querySelectorAll('.option-group[data-tab]').forEach(g=>{groups[g.dataset.tab]=g;});
  const tabButtons=[...charTabs.querySelectorAll('.char-tab')];
  const KICKERS={presets:'Personnages complets',skin:'Couleur de peau',head:'Tête',hair:'Coiffure',hairColor:'Cheveux et casque',
    helmet:'Casque',neck:'Accessoires de cou',torso:'Torse, manches et mains',legs:'Jambes et hanches'};
  const legButtons=[],helmetButtons=[],neckButtons=[],torsoButtons=[];
  let tab='presets',hoverText=null;
  const hex=Palette.css;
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
  const colorIndex=Palette.nearest;   // couleur hors palette : la plus proche (palette.js)
  let defaultsRev=0,defaultsDock=null;   // defaultsRev : invalide les aperçus quand les couleurs par défaut changent (mode dev)
  let saved={};
  try{saved=JSON.parse(localStorage.getItem(KEY)||'{}')||{};}catch(e){}
  if(saved.zones&&typeof window.setCharacterZoneOverrides==='function')window.setCharacterZoneOverrides(saved.zones);   // couleurs par zone (avant le chargement des pièces)
  const savedSkinColor=Number.isInteger(saved.skinColor)?saved.skinColor:
    (Number.isInteger(saved.skin)&&saved.skin>=0&&saved.skin<LEGACY_SKINS.length?LEGACY_SKINS[saved.skin]:null);
  const savedColor=(value,fallback)=>colorIndex(Number.isInteger(value)?value:fallback);   // hors palette : la plus proche, pas le défaut
  let skin=Palette.index(Palette.defaults.skin);
  if(savedSkinColor!==null)skin=colorIndex(savedSkinColor);
  let hairColor=savedColor(saved.hairColor,DEFAULT_HAIR_COLOR),
      torsoColor=savedColor(saved.torsoColor,DEFAULT_BODY_COLOR),
      sleeveColor=savedColor(Number.isInteger(saved.sleeveColor)?saved.sleeveColor:saved.torsoColor,DEFAULT_BODY_COLOR),
      legsColor=savedColor(saved.legsColor,DEFAULT_BODY_COLOR);
  // Mains et hanches : liées à la peau / aux jambes tant qu'on ne les a pas choisies à part (comme les manches avec le torse).
  let handColor=Number.isInteger(saved.handColor)?colorIndex(saved.handColor):skin,
      hipsColor=Number.isInteger(saved.hipsColor)?colorIndex(saved.hipsColor):legsColor;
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
    torsoColor:COLORS[torsoColor],sleeveColor:COLORS[sleeveColor],legsColor:COLORS[legsColor],handColor:COLORS[handColor],hipsColor:COLORS[hipsColor],
    torsoFile:(TORSO_MODELS[torsoIndex]||TORSO_MODELS[0]||{}).file,
    legsFile:(LEG_MODELS[legIndex]||LEG_MODELS[0]||{}).file,
    neckFile,
    zones:typeof window.getCharacterZoneOverrides==='function'?window.getCharacterZoneOverrides():{}
  }));}catch(e){}};

  window.getCharacterAppearance=()=>({skinColor:COLORS[skin],hairColor:COLORS[hairColor],hairStyle,
    helmetFile,neckFile,torsoColor:COLORS[torsoColor],sleeveColor:COLORS[sleeveColor],legsColor:COLORS[legsColor],
    handColor:COLORS[handColor],hipsColor:COLORS[hipsColor],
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
  const partMats={   // couleur de base (code LDraw 16) de chaque vêtement : matériaux partagés par tous les modèles
    torso:typeof bodyTorsoMaterial!=='undefined'?[bodyTorsoMaterial]:[],
    sleeves:typeof bodySleeveMaterial!=='undefined'?[bodySleeveMaterial]:[],
    hands:typeof bodyHandMaterial!=='undefined'?[bodyHandMaterial]:[],
    legs:typeof hipsMat!=='undefined'?[hipsMat].concat(typeof battleDroidLegMat!=='undefined'?[battleDroidLegMat]:[]):[],
    hips:typeof hipsPlateMat!=='undefined'?[hipsPlateMat]:[],
    hair:typeof hairMaterial!=='undefined'?[hairMaterial]:[]
  };
  const clothingMats=[].concat(partMats.torso,partMats.sleeves,partMats.hands,partMats.legs,partMats.hips,partMats.hair);
  // La détection par teinte jaune attrapait aussi les mains (jaunes par défaut) : elles restaient collées à la peau.
  const skinMats=findSkinMaterials().filter(m=>!clothingMats.includes(m));
  if(!skinMats.includes(headMaterial))skinMats.push(headMaterial);
  // network.js (non modifié) recolore ces matériaux avec la peau sur les avatars distants : on garde les mains dedans pour lui.
  window.characterSkinMaterials=skinMats.concat(partMats.hands);
  if(!skinMats.length){
    console.warn('[Personnage] aucune partie « peau » détectée : définissez window.SKIN_PARTS=()=>[matériaux] pour l’indiquer.');
    skinNote.hidden=false;
  }
  function setMat(mat,value){
    const c=lin(value);
    mat.color.copy(c);
    const f=flashMaterials.find(o=>o.material===mat);   // sinon le clignotement d'invincibilité remettrait l'ancienne couleur
    if(f)f.color.copy(c);
  }
  // Applique une couleur à un groupe de matériaux. `colors` : {skin,torso,sleeves,legs,hair} en 0xRRGGBB (champs facultatifs).
  function paint(colors){
    if(colors.skin!=null)skinMats.forEach(m=>setMat(m,colors.skin));
    const hands=colors.hands!=null?colors.hands:colors.skin,hips=colors.hips!=null?colors.hips:colors.legs;   // non précisées : elles suivent la peau / les jambes
    if(hands!=null)partMats.hands.forEach(m=>setMat(m,hands));
    if(hips!=null)partMats.hips.forEach(m=>setMat(m,hips));
    ['torso','sleeves','legs','hair'].forEach(part=>{if(colors[part]!=null)partMats[part].forEach(m=>setMat(m,colors[part]));});
  }
  const currentColors=()=>({skin:COLORS[skin],hands:COLORS[handColor],torso:COLORS[torsoColor],sleeves:COLORS[sleeveColor],legs:COLORS[legsColor],hips:COLORS[hipsColor],hair:COLORS[hairColor]});
  const paintAll=()=>paint(currentColors());
  const invalidateHud=()=>{if(window.hudInvalidate)window.hudInvalidate(true);};
  function colorsChanged(persist){
    paintAll();
    if(persist)save();
    refresh();
    invalidateHud();
  }
  function setSkin(i,persist=true){
    const previous=skin;skin=i;
    if(handColor===previous)handColor=i;   // mains liées à la peau tant qu'on ne les a pas choisies à part
    colorsChanged(persist);
  }
  const setHairColor=(i,persist=true)=>{hairColor=i;colorsChanged(persist);};
  function setTorsoColor(i,persist=true){
    const previous=torsoColor;torsoColor=i;
    if(sleeveColor===previous)sleeveColor=i;   // manches liées au torse tant qu'on ne les a pas choisies à part
    colorsChanged(persist);
  }
  const setSleeveColor=(i,persist=true)=>{sleeveColor=i;colorsChanged(persist);};
  function setLegsColor(i,persist=true){
    const previous=legsColor;legsColor=i;
    if(hipsColor===previous)hipsColor=i;   // hanches liées aux jambes tant qu'on ne les a pas choisies à part
    colorsChanged(persist);
  }
  const setHandColor=(i,persist=true)=>{handColor=i;colorsChanged(persist);};
  const setHipsColor=(i,persist=true)=>{hipsColor=i;colorsChanged(persist);};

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
    const previous={torso:torsoIndex,legs:legIndex,head:faceI};
    const selected=await window.setCharacterTorso(i);
    if(!selected)return false;
    const target=TORSO_MODELS[i];
    let compatible=true;
    if(target&&target.file==='30375ps3.dat'){
      // Un torse mécanique impose ses trois pièces dédiées : les bras sont montés dans le rig,
      // les jambes et la tête sont sélectionnées ici dans leurs catégories habituelles.
      const li=LEG_MODELS.findIndex(part=>part.file==='30376.dat');
      const hi=HEAD_MODELS.findIndex(part=>part.file==='30378.dat');
      compatible=li>=0&&hi>=0&&await setLegs(li,false)&&await setFace(hi);
    }else{
      if((LEG_MODELS[legIndex]||{}).file==='30376.dat'){
        const fallbackLegs=LEG_MODELS.findIndex(part=>part.file==='73200b.dat');
        compatible=fallbackLegs>=0&&await setLegs(fallbackLegs,false);
      }
      if(compatible&&(HEAD_MODELS[faceI]||{}).file==='30378.dat')compatible=await setFace(initialHeadIndex);
    }
    if(!compatible){
      // Retour arrière atomique : une connexion mécanique manquante ne laisse pas un personnage à moitié assemblé.
      await window.setCharacterTorso(previous.torso);
      await window.setCharacterLegs(previous.legs);
      await window.setCharacterHead(previous.head);
      return false;
    }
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
  const ITEM_REGIONS={head:['head'],hair:['hair'],helmet:['helmet'],neck:['neck'],torso:['torso','sleeves','hands'],legs:['legs']};
  const itemDefaults=(kind,file)=>window.BrickItemColors&&file?window.BrickItemColors.get(kind,file):null;
  // couleurs de base d'un élément, sous la forme attendue par paint() (aperçus) ; undefined s'il n'en a pas
  function previewColors(kind,file){
    const d=itemDefaults(kind,file);if(!d)return undefined;
    const out={};
    ['skin','hands','torso','sleeves','legs','hips','hair'].forEach(k=>{if(d[k]!=null)out[k]=COLORS[colorIndex(d[k])];});
    if(out.torso!=null&&out.sleeves==null)out.sleeves=out.torso;   // manches liées au torse tant qu'on ne les a pas choisies à part
    return Object.keys(out).length?out:undefined;
  }
  // Pastilles « couleurs de l'élément » : affichées en haut de l'onglet, le joueur choisit lesquelles appliquer.
  const REGION_LABEL={head:'Tête',hair:'Cheveux',helmet:'Casque',neck:'Cou',torso:'Torse',sleeves:'Manches',hands:'Mains',legs:'Jambes'};
  const currentZoneColor=(region,file,id)=>{
    const zone=(typeof window.getCharacterColorZones==='function'?window.getCharacterColorZones(region,file):[]).find(z=>z.id===id);
    return zone?zone.color:null;
  };
  function defaultChips(kind,file,d){
    const ci=value=>colorIndex(value),chips=[];
    if(d.skin!=null)chips.push({label:'Peau',hex:d.skin,on:()=>skin===ci(d.skin),apply:()=>{const linked=handColor===skin;skin=ci(d.skin);if(linked&&d.hands==null)handColor=skin;}});
    if(d.hands!=null)chips.push({label:'Mains',hex:d.hands,on:()=>handColor===ci(d.hands),apply:()=>{handColor=ci(d.hands);}});
    if(d.hair!=null)chips.push({label:kind==='helmet'?'Casque':'Cheveux',hex:d.hair,on:()=>hairColor===ci(d.hair),apply:()=>{hairColor=ci(d.hair);}});
    if(d.torso!=null){
      const same=d.sleeves==null||d.sleeves===d.torso;
      chips.push({label:same?'Torse et manches':'Torse',hex:d.torso,
        on:()=>torsoColor===ci(d.torso)&&(!same||sleeveColor===ci(d.torso)),
        apply:()=>{const linked=sleeveColor===torsoColor;torsoColor=ci(d.torso);if(same||linked)sleeveColor=torsoColor;}});
      if(!same)chips.push({label:'Manches',hex:d.sleeves,on:()=>sleeveColor===ci(d.sleeves),apply:()=>{sleeveColor=ci(d.sleeves);}});
    }else if(d.sleeves!=null)chips.push({label:'Manches',hex:d.sleeves,on:()=>sleeveColor===ci(d.sleeves),apply:()=>{sleeveColor=ci(d.sleeves);}});
    if(d.legs!=null)chips.push({label:'Jambes',hex:d.legs,on:()=>legsColor===ci(d.legs),apply:()=>{const linked=hipsColor===legsColor;legsColor=ci(d.legs);if(linked&&d.hips==null)hipsColor=legsColor;}});
    if(d.hips!=null)chips.push({label:'Hanches',hex:d.hips,on:()=>hipsColor===ci(d.hips),apply:()=>{hipsColor=ci(d.hips);}});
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
    if(kind==='torso'){out.torso=COLORS[torsoColor];out.sleeves=COLORS[sleeveColor];out.hands=COLORS[handColor];}
    if(kind==='legs'){out.legs=COLORS[legsColor];out.hips=COLORS[hipsColor];}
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
  // Le dock est le pied du panneau (voir #charSideStyle) : plus rien à positionner.
  function layoutDock(){if(defaultsDock)defaultsDock.el.classList.remove('inline');}
  // Boutons dev (📌 ∅ ⬇) : créés dès que BrickItemColors existe (item-colors.js peut se charger APRÈS ce fichier : avant, le bloc n'était jamais créé).
  function ensureDevBox(dock){
    if(dock.dev||window.BRICKWORLD_DEV!==true||!window.BrickItemColors)return;
    const el=dock.el;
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
  function buildDock(){
    const el=document.createElement('section');el.id='charDock';el.hidden=true;el.setAttribute('aria-label','Couleurs de l’élément choisi');
    const all=document.createElement('button');all.type='button';all.className='dock-all';all.textContent='Tout appliquer';
    all.title='Appliquer toutes les couleurs de cet élément';
    const row=document.createElement('div');row.className='dock-row';
    const main=document.createElement('div');main.className='dock-main';main.append(row,all);
    el.append(main);
    const dock={el,main,row,all,dev:null,sig:'',chips:[],buttons:[],item:null};
    all.onclick=()=>{if(dock.item&&dock.chips.length)applyAllItemColors(dock.item.kind,dock.item.file,dock.chips);};
    ensureDevBox(dock);
    // après un clic souris, le bouton rend le focus (sinon Espace / flèches resteraient captés par lui)
    el.addEventListener('click',e=>{const b=e.target.closest('button');if(b&&e.detail>0)b.blur();});
    charPanel.appendChild(el);
    new MutationObserver(()=>renderDefaultsDock()).observe(charPanel,{attributes:true,attributeFilter:['hidden']});   // fermé par n'importe quel moyen : le dock suit
    return dock;
  }
  { const st=document.createElement('style');st.id='charDockDevStyle';
    st.textContent=`#charDock .dock-dev{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 8px;border-top:2px dotted rgba(255,255,255,.22)}
#charDock .dock-dev[hidden]{display:none}
#charDock .dock-dev-info{margin-right:auto;font:600 12px/1.2 'Bree Serif',Georgia,serif;color:#f5c928}
#charDock .dock-dev-btn{display:grid;place-items:center;width:32px;height:32px;padding:0;border-radius:9px;border:3px solid #1e5aa8;background:#0a1033;color:#fff;font-size:17px;line-height:1;cursor:pointer}
#charDock .dock-dev-btn:hover:not(:disabled){border-color:#f5c928}
#charDock .dock-dev-btn:disabled{opacity:.35;cursor:default}`;
    document.head.appendChild(st); }
  defaultsDock=buildDock();
  const STATUS_TEXT={explicit:'définies',derived:'déduites d’un préréglage',none:'aucune'};
  function renderDefaultsDock(){
    const dock=defaultsDock;if(!dock)return;
    if(window.BRICKWORLD_DEV!==true&&dock.dev){dock.dev.box.remove();dock.dev=null;}   // hors mode développeur : aucune trace de la dev box
    ensureDevBox(dock);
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
          const colorName=Palette.officialName(chip.hex);b.title=chip.label+' : '+colorName;b.setAttribute('aria-label',chip.label+' : '+colorName);
          b.onclick=()=>{chip.apply();colorsChanged(true);};
          dock.row.appendChild(b);return b;
        });
      }
      dock.buttons.forEach((b,i)=>{const on=!!dock.chips[i].on();b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
    }else{dock.chips=[];dock.buttons=[];dock.sig='';}
    if(dock.dev){
      const file=item&&item.file,status=file?window.BrickItemColors.status(item.kind,file):'none';
      dock.dev.fix.disabled=!file;dock.dev.clear.disabled=!file||status==='none';
      dock.dev.info.textContent='Dev';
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
    if(spec.posed){const hi=HEAD_MODELS.findIndex(h=>h.file===spec.posed.preset.head);if(hi>=0)jobs.push(Promise.resolve(loadHeadModel(hi)).catch(()=>null));}
    await Promise.all(jobs.map(job=>Promise.resolve(job).catch(()=>null)));
    if(spec.colors&&!spec.posed&&o.torsoFile!=='30375ps3.dat'&&Number.isInteger(spec.head)&&!warmedHeads.has(spec.head)){
      warmedHeads.add(spec.head);
      try{await window.hudCapture(8,spec.head,spec.hair,spec.options);}catch(error){}   // charge la tête hors couleurs temporaires
    }
  }
  // ---------- Aperçu d'UNE pièce (torse + bras + mains, jambes, accessoire de cou, coiffure) ----------
  // Au lieu de photographier le personnage entier : on copie légèrement l'objet 3D de la pièce (géométries et matériaux PARTAGÉS,
  // donc aux couleurs actuelles), on le pose seul sur une scène hors écran et on cadre au plus près de ses sommets.
  const PART_PX=2,PART_FILL=1.16,PART_VIEWS={torso:[.42,.28,1],legs:[.42,.2,1],neck:[.5,.5,1],hair:[.5,.38,1]};
  const partSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;partSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  let partStage=null,partCam=null;const partTargets=new Map(),partHold=new THREE.Color();
  function partLightClone(src){   // sans userData (les pièces LDraw y gardent leur source texte) ni lignes
    let o;
    if(src.isMesh)o=new THREE.Mesh(src.geometry,src.material);
    else if(src.isLine||src.isPoints||src.isLight||src.isCamera)return null;
    else o=new THREE.Group();
    o.position.copy(src.position);o.quaternion.copy(src.quaternion);o.scale.copy(src.scale);o.visible=src.visible;
    if(src.userData&&src.userData.armPivot)o.userData.armPivot=true;
    src.children.forEach(child=>{const c=partLightClone(child);if(c)o.add(c);});
    return o;
  }
  function partSnapshot(kind,file,size){
    const source=typeof window.getCharacterPartObject==='function'?window.getCharacterPartObject(kind,file):null;
    if(!source)throw new Error('pièce non chargée : '+kind+' '+file);
    const px=Math.max(96,Math.round((size||96)*PART_PX));
    if(!partStage){
      partStage=new THREE.Scene();partStage.environment=scene.environment;
      partStage.add(new THREE.HemisphereLight(0xffffff,0x8899aa,.8));
      const sun=new THREE.DirectionalLight(0xfff4e0,1.6);sun.position.set(-1.5,3,2.5);partStage.add(sun);
      partCam=new THREE.PerspectiveCamera(30,1,.01,100);partCam.layers.enableAll();
    }
    let target=partTargets.get(px);
    if(!target){target=new THREE.WebGLRenderTarget(px,px,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});partTargets.set(px,target);}
    const holder=new THREE.Group(),object=partLightClone(source);
    object.visible=true;
    object.traverse(node=>{if(node.userData.armPivot)node.rotation.set(0,0,0);});   // bras le long du corps, pas en pleine marche
    holder.add(object);holder.rotation.y=-.5;partStage.add(holder);holder.updateMatrixWorld(true);
    const pts=[],v=new THREE.Vector3(),box=new THREE.Box3().setFromObject(holder);
    if(box.isEmpty()){partStage.remove(holder);throw new Error('pièce vide');}
    const center=box.getCenter(new THREE.Vector3());
    holder.traverse(node=>{
      const a=node.isMesh&&node.geometry&&node.geometry.attributes.position;if(!a)return;
      const step=Math.max(1,Math.ceil(a.count/6000));
      for(let i=0;i<a.count;i+=step){v.fromBufferAttribute(a,i).applyMatrix4(node.matrixWorld).sub(center);pts.push(v.x,v.y,v.z);}
    });
    const dir=new THREE.Vector3(...(PART_VIEWS[kind]||[.5,.4,1])).normalize(),tan=Math.tan(THREE.MathUtils.degToRad(15));
    partCam.position.copy(center).addScaledVector(dir,10);partCam.lookAt(center);partCam.updateMatrixWorld(true);
    const m=partCam.matrixWorld.elements,right=new THREE.Vector3(m[0],m[1],m[2]),up=new THREE.Vector3(m[4],m[5],m[6]),back=new THREE.Vector3(m[8],m[9],m[10]);
    let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
    for(let i=0;i<pts.length;i+=3){const a=pts[i]*right.x+pts[i+1]*right.y+pts[i+2]*right.z,c=pts[i]*up.x+pts[i+1]*up.y+pts[i+2]*up.z;
      if(a<x0)x0=a;if(a>x1)x1=a;if(c<y0)y0=c;if(c>y1)y1=c;}
    const cx=(x0+x1)/2,cy=(y0+y1)/2;let need=0.05;
    for(let i=0;i<pts.length;i+=3){
      const a=pts[i]*right.x+pts[i+1]*right.y+pts[i+2]*right.z,c=pts[i]*up.x+pts[i+1]*up.y+pts[i+2]*up.z,z=pts[i]*back.x+pts[i+1]*back.y+pts[i+2]*back.z;
      need=Math.max(need,z+Math.max(Math.abs(a-cx),Math.abs(c-cy))/tan);
    }
    const dist=need*PART_FILL,pivot=center.clone().addScaledVector(right,cx).addScaledVector(up,cy);
    partCam.position.copy(pivot).addScaledVector(back,dist);partCam.lookAt(pivot);
    let radius=0;for(let i=0;i<pts.length;i+=3)radius=Math.max(radius,Math.hypot(pts[i],pts[i+1],pts[i+2]));
    partCam.near=Math.max(.005,dist-radius*1.5);partCam.far=dist+radius*3;partCam.updateProjectionMatrix();
    const legU=window.__brickLegAnimationUniforms,legSaved=legU?[legU.uAL.value,legU.uAR.value]:null;
    if(legU){legU.uAL.value=0;legU.uAR.value=0;}   // jambes droites, même si le joueur marche
    const prevTarget=renderer.getRenderTarget(),prevAlpha=renderer.getClearAlpha(),data=new Uint8Array(px*px*4);
    renderer.getClearColor(partHold);
    try{
      renderer.setRenderTarget(target);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(partStage,partCam);
      renderer.readRenderTargetPixels(target,0,0,px,px,data);
    }finally{
      renderer.setRenderTarget(prevTarget);renderer.setClearColor(partHold,prevAlpha);
      if(legU){legU.uAL.value=legSaved[0];legU.uAR.value=legSaved[1];}
      partStage.remove(holder);
    }
    const canvas=document.createElement('canvas');canvas.width=canvas.height=px;
    const ctx=canvas.getContext('2d'),image=ctx.createImageData(px,px),out=image.data;
    for(let y=0;y<px;y++){const si=(px-1-y)*px*4,ti=y*px*4;
      for(let x=0;x<px*4;x+=4){out[ti+x]=partSRGB[data[si+x]];out[ti+x+1]=partSRGB[data[si+x+1]];out[ti+x+2]=partSRGB[data[si+x+2]];out[ti+x+3]=data[si+x+3];}}
    ctx.putImageData(image,0,0);
    return canvas;
  }
  // ---------- Aperçu d'un personnage complet EN POSE (vrai modèle 3D, fond transparent) ----------
  // Principe : en un seul bloc synchrone (aucune image du jeu ne peut être dessinée entre-temps), on monte le préréglage sur la figurine
  // réelle avec les fonctions de figure.js, on en copie légèrement les objets 3D (géométries et matériaux PARTAGÉS), on remet tout comme avant,
  // puis on plie les bras / jambes de la COPIE et on la photographie seule sur une scène hors écran.
  // Convention des articulations = celle de la marche du jeu (app.js) : bras .x < 0 = levé vers l'avant / le haut, .z écarte le bras
  // (bras gauche < 0, bras droit > 0) ; jambes .x > 0 = vers l'arrière. `yaw` : quart de tour du corps entier (rad).
  // Poses : héros (au centre / devant) et personnages secondaires. `yaw` = quart de tour vers la DROITE de l'écran ; pour un personnage placé
  // à droite la pose est miroitée (bras / jambes échangés, yaw inversé) : tout le monde regarde vers le centre de la bannière.
  const POSES_HERO=[
    {name:'fier',     L:{x:.12,z:-.30}, R:{x:.12,z:.30},   legs:[0,0],      yaw:-.20},
    {name:'victoire', L:{x:-2.45,z:-.70},R:{x:-2.45,z:.70}, legs:[.2,-.08],  yaw:0},
    {name:'salut',    L:{x:.12,z:-.22}, R:{x:-2.55,z:.40}, legs:[.05,-.05], yaw:-.25},
    {name:'pointe',   L:{x:.2,z:-.28},  R:{x:-1.50,z:.10}, legs:[.12,-.14], yaw:-.40},
    {name:'garde',    L:{x:-1.05,z:-.15},R:{x:-1.30,z:.15},legs:[-.28,.36], yaw:.30},
    {name:'course',   L:{x:-1.0,z:-.12},R:{x:.95,z:.12},   legs:[.75,-.70], yaw:.35}
  ];
  const POSES_SIDE=[
    {name:'detendu',  L:{x:.2,z:-.22},  R:{x:-.45,z:.40},  legs:[0,.12],    yaw:.50},
    {name:'marche',   L:{x:-.5,z:-.12}, R:{x:.5,z:.12},    legs:[.5,-.5],   yaw:.40},
    {name:'curieux',  L:{x:.15,z:-.35}, R:{x:-.95,z:.20},  legs:[.1,-.1],   yaw:.45},
    {name:'surpris',  L:{x:-.7,z:-.75}, R:{x:-.7,z:.75},   legs:[.05,-.05], yaw:.30},
    {name:'cool',     L:{x:.1,z:-.18},  R:{x:.1,z:.18},    legs:[.08,-.08], yaw:.55},
    {name:'coucou',   L:{x:.12,z:-.20}, R:{x:-2.2,z:.50},  legs:[0,.08],    yaw:.40}
  ];
  function pickPose(list,seed,used){   // pose stable pour un personnage donné, sans doublon dans une même bannière
    let i=seed%list.length;
    for(let n=0;n<list.length&&used.has(list[i].name);n++)i=(i+1)%list.length;
    used.add(list[i].name);return list[i];
  }
  function orientPose(pose,side){   // side : -1 = à gauche (regarde à droite), +1 = à droite (miroir, regarde à gauche), 0 = centre
    if(side>0)return {name:pose.name,L:{x:pose.R.x,z:-pose.R.z},R:{x:pose.L.x,z:-pose.L.z},legs:[pose.legs[1],pose.legs[0]],yaw:-Math.abs(pose.yaw)};
    if(side<0)return Object.assign({},pose,{yaw:Math.abs(pose.yaw)});
    return pose;
  }
  // Le jeu dessine à l'écran AVEC le tonemapping du renderer ; dans une cible hors écran three n'en applique aucun, d'où des couleurs bien plus
  // vives. On le rejoue ici, pixel par pixel, avec les mêmes formules que three.js.
  function toneMapPixel(out,i,mode,exposure){
    let r=out[i]/255*exposure,g=out[i+1]/255*exposure,b=out[i+2]/255*exposure;
    if(mode===2){r=r/(1+r);g=g/(1+g);b=b/(1+b);}
    else if(mode===3){const f=c=>{c=Math.max(0,c-.004);return (c*(6.2*c+.5))/(c*(6.2*c+1.7)+.06);};r=f(r);g=f(g);b=f(b);}
    else if(mode===4){
      r/=.6;g/=.6;b/=.6;
      const r1=.59719*r+.35458*g+.04823*b,g1=.076*r+.90834*g+.01566*b,b1=.0284*r+.13383*g+.83777*b;
      const fit=v=>(v*(v+.0245786)-.000090537)/(v*(.983729*v+.432951)+.238081);
      const r2=fit(r1),g2=fit(g1),b2=fit(b1);
      r=1.60475*r2-.53108*g2-.07367*b2;g=-.10208*r2+1.10813*g2-.00605*b2;b=-.00327*r2-.07276*g2+1.07602*b2;
    }
    out[i]=Math.max(0,Math.min(255,Math.round(r*255)));out[i+1]=Math.max(0,Math.min(255,Math.round(g*255)));out[i+2]=Math.max(0,Math.min(255,Math.round(b*255)));
  }
  const POSE_W=.84,POSE_SS=2,POSE_FILL=.74;   // largeur / hauteur de l'image ; suréchantillonnage (anti-crénelage)
  let poseStage=null,poseCam=null,poseTarget=null,poseTargetPx=0;
  function posedClone(src,skip,seen,forced,inside){   // copie légère : seulement ce qui est visible, sans lignes ni lumières ; marque les pivots de bras
    // `forced` : pièces du personnage à photographier (tête, torse, jambes, cou, coiffure, casque). À l'intérieur d'une de ces pièces, la
    // visibilité propre des mailles est ignorée : elles étaient masquées (visible=false) au moment de la capture, d'où des aperçus sans
    // tête, sans jambes ou sans torse alors que la vraie figurine, elle, s'affiche normalement.
    if(skip.has(src))return null;
    if(!inside&&!src.visible)return null;
    if(forced&&forced.has(src))inside=true;
    let o;
    if(src.isMesh){o=new THREE.Mesh(src.geometry,src.material);o.frustumCulled=false;o.renderOrder=src.renderOrder;}   // jamais éliminé : les jambes sont déformées par le shader, leur sphère englobante ne suit pas
    else if(src.isLine||src.isPoints||src.isLight||src.isCamera||src.isSprite)return null;
    else o=new THREE.Group();
    o.position.copy(src.position);o.quaternion.copy(src.quaternion);o.scale.copy(src.scale);
    if(src.matrixAutoUpdate===false){src.updateMatrix();src.matrix.decompose(o.position,o.quaternion,o.scale);}   // matrice figée : position / échelle ne la reflètent pas forcément
    if(src.userData&&src.userData.armPivot)o.userData.armPivot=true;
    if(seen)seen.add(src);
    src.children.forEach(child=>{const c=posedClone(child,skip,seen,forced,inside);if(c)o.add(c);});
    return o;
  }
  // Monte l'état voulu sur la figurine réelle (même enchaînement que les setters de figure.js, mais sans attente).
  function applyCharacterState(st){
    activateTorsoModel(st.ti,bodyModels.get(st.ti));
    activateLegModel(st.li,legModels.get(st.li));
    if(legModels.get(st.li).userData&&legModels.get(st.li).userData.battleDroidLegs&&!legModels.get(st.li).visible)
      throw new Error('Les jambes mécaniques du droïde ne sont pas raccordées.');
    if(activeNeckModel&&activeNeckModel!==st.neck&&activeNeckModel.parent)activeNeckModel.parent.remove(activeNeckModel);
    activeNeckModel=st.neck;selectedNeckFile=st.neckFile;
    if(st.neck){if(st.neck.parent!==upperBody)upperBody.add(st.neck);connectCharacterPart(torsoConnectorRoot,st.neck);st.neck.position.y-=NECK_OFFSET_LDU*LDRAW_SCALE;st.neck.updateMatrix();st.neck.updateMatrixWorld(true);}
    faceI=st.faceI;requestedFaceI=st.requestedFaceI;
    const head=headModels.get(faceI<HEAD_MODELS.length?faceI:initialHeadIndex);
    if(head)connectHeadToSupport(head);
    headModels.forEach(h=>{h.visible=(h===head);});
    selectedHairStyle=st.hair;selectedHelmetFile=st.helmet;
    updateHairVisibility();
    const hg=hairGroups.get(st.hair);
    if(hg&&hg.userData.loaded)try{snapLDrawHairToHead(hg);}catch(error){}
  }
  function renderPosedPreset(preset,pose,size){
    const hi=HEAD_MODELS.findIndex(h=>h.file===preset.head),ti=TORSO_MODELS.findIndex(t=>t.file===preset.torso),li=LEG_MODELS.findIndex(l=>l.file===preset.legs);
    const gear=presetHeadgear(preset),neckFile=preset.neck&&preset.neck!=='none'?preset.neck:'none';
    const neck=neckFile==='none'?null:neckModels.get(neckFile);
    if(hi<0||ti<0||li<0||!headModels.get(hi)||!bodyModels.get(ti)||!legModels.get(li)||(neckFile!=='none'&&!neck))throw new Error('pièces non chargées');
    const wanted={ti,li,neck,neckFile,faceI:hi,requestedFaceI:hi,hair:gear.hair,helmet:gear.helmet};
    const previous={ti:torsoIndex,li:legIndex,neck:activeNeckModel,neckFile:selectedNeckFile,faceI,requestedFaceI,hair:selectedHairStyle,helmet:selectedHelmetFile};
    // visibilités à restaurer à l'identique (la vue subjective les masque par un autre biais, d'où la sauvegarde directe)
    // Vue subjective : les pièces de tête sont masquées sur la vraie figurine (userData.fpPreviousVisible). On les rend d'abord à leur
    // état réel, sinon l'aperçu perd la tête / le cou / la coiffure (« corps seul ») puis les visibilités restaurées se désynchronisent.
    const fpWas=window.__fpVisual===true&&typeof window.setCharacterFirstPerson==='function';
    if(fpWas)window.setCharacterFirstPerson(false);
    const flags=[];const keep=o=>{if(o)flags.push([o,o.visible]);};
    keep(upperBody);
    headModels.forEach(keep);hairGroups.forEach(keep);helmetGroups.forEach(keep);bodyModels.forEach(m=>keep(m.group));legModels.forEach(keep);neckModels.forEach(keep);keep(face);if(typeof backFace!=='undefined')keep(backFace);
    const hold=window.hudInvalidate,fpFlag=window.__fpVisual;
    let root;
    window.hudInvalidate=()=>{};window.__fpVisual=false;
    try{
      applyCharacterState(wanted);
      face.visible=false;if(typeof backFace!=='undefined')backFace.visible=false;
      // tête, torse et jambes du préréglage DOIVENT être visibles, eux et leurs parents (jusqu'à la figurine), et rattachés à celle-ci
      const must=[headModels.get(hi),bodyModels.get(ti).group,legModels.get(li)];if(neck)must.push(neck);
      must.forEach(part=>{
        let n=part;while(n&&n!==fig){n.visible=true;n=n.parent;}
        if(n!==fig)throw new Error('pièce détachée de la figurine');
      });
      root=new THREE.Group();
      const skip=new Set(heldItems.values());   // l'objet que tient éventuellement le joueur n'apparaît pas
      const seen=new Set();
      const forced=new Set(must);
      hairGroups.forEach(g=>{if(g.visible)forced.add(g);});helmetGroups.forEach(g=>{if(g.visible)forced.add(g);});
      fig.children.forEach(child=>{const c=posedClone(child,skip,seen,forced,false);if(c)root.add(c);});
      if(!must.every(part=>seen.has(part)))throw new Error('partie du personnage manquante dans la copie');   // plutôt un aperçu standard qu'un personnage coupé
    }finally{
      try{applyCharacterState(previous);}catch(error){console.error('[Aperçu] restauration de la figurine impossible :',error);}
      flags.forEach(([o,v])=>{o.visible=v;});
      window.hudInvalidate=hold;window.__fpVisual=fpFlag;
      if(fpWas)window.setCharacterFirstPerson(true);   // la vraie figurine retrouve son état de vue subjective
    }
    // ----- scène hors écran -----
    const pivots=[];root.traverse(n=>{if(n.userData.armPivot)pivots.push(n);});
    pivots.sort((a,b)=>a.position.x-b.position.x);
    const px=Math.max(160,Math.round(size||320)),W=Math.round(px*POSE_W*POSE_SS),H=px*POSE_SS;
    if(!poseStage){
      poseStage=new THREE.Scene();poseStage.environment=scene.environment;
      poseStage.add(new THREE.HemisphereLight(0xffffff,0x8899aa,.6));
      const sun=new THREE.DirectionalLight(0xfff4e0,1.15);sun.position.set(-1.6,3,3);poseStage.add(sun);
      const fill=new THREE.DirectionalLight(0xaec8ff,.22);fill.position.set(2.5,1,1.5);poseStage.add(fill);
      const rim=new THREE.DirectionalLight(0xffffff,.4);rim.position.set(1.8,2.2,-2.6);poseStage.add(rim);   // contre-jour léger : détache la silhouette du fond coloré
      poseCam=new THREE.PerspectiveCamera(24,POSE_W,.01,200);poseCam.layers.enableAll();
    }
    if(!poseTarget||poseTargetPx!==px){
      if(poseTarget)poseTarget.dispose();
      poseTarget=new THREE.WebGLRenderTarget(W,H,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});poseTargetPx=px;
    }
    // Cadrage calculé sur le personnage DEBOUT (bras le long du corps, de face) puis conservé tel quel pour la pose : l'échelle est
    // la même quelle que soit la pose (un bras levé ou écarté ne rapetisse plus le corps) et les poses ne sont jamais rognées.
    pivots.forEach(p=>p.rotation.set(0,0,0));root.rotation.y=0;
    const holder=new THREE.Group();holder.add(root);poseStage.add(holder);holder.updateMatrixWorld(true);
    const v=new THREE.Vector3();
    let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9,z0=1e9,z1=-1e9;
    const diag={meshes:0,withPos:0,verts:0,nonFinite:0,hiddenAncestors:0};
    holder.traverse(node=>{
      if(node.isMesh)diag.meshes++;
      const a=node.isMesh&&node.geometry&&node.geometry.attributes.position;if(!a)return;
      diag.withPos++;
      const step=Math.max(1,Math.ceil(a.count/5000));
      for(let i=0;i<a.count;i+=step){
        v.fromBufferAttribute(a,i).applyMatrix4(node.matrixWorld);
        diag.verts++;
        if(!(Number.isFinite(v.x)&&Number.isFinite(v.y)&&Number.isFinite(v.z))){diag.nonFinite++;continue;}   // sommet NaN : ignoré (il ruinait tout le cadrage)
        if(v.x<x0)x0=v.x;if(v.x>x1)x1=v.x;if(v.y<y0)y0=v.y;if(v.y>y1)y1=v.y;if(v.z<z0)z0=v.z;if(v.z>z1)z1=v.z;
      }
    });
    if(x1<x0){poseStage.remove(holder);throw new Error('personnage vide '+JSON.stringify(diag)+' · '+preset.name);}
    const center=new THREE.Vector3((x0+x1)/2,(y0+y1)/2,(z0+z1)/2);
    const tanV=Math.tan(THREE.MathUtils.degToRad(12)),hv=(y1-y0)/2,hd=Math.max(x1-x0,z1-z0)/2;
    const dist=hv/(POSE_FILL*tanV)+hd,reach=Math.hypot(hv,hd)*2,refFrac=hv/(dist*tanV);   // refFrac : part de la hauteur de l'image occupée par le personnage debout
    poseCam.position.copy(center).addScaledVector(new THREE.Vector3(0,.1,1).normalize(),dist);poseCam.lookAt(center);
    poseCam.near=Math.max(.01,dist-reach);poseCam.far=dist+reach*2;poseCam.updateProjectionMatrix();
    // ----- pose (sur la copie uniquement) -----
    if(pivots[0])pivots[0].rotation.set(pose.L.x,0,pose.L.z);
    if(pivots[1])pivots[1].rotation.set(pose.R.x,0,pose.R.z);
    root.rotation.y=pose.yaw;
    const legU=window.__brickLegAnimationUniforms,legSaved=legU?[legU.uAL.value,legU.uAR.value]:null;
    if(legU){legU.uAL.value=pose.legs[0]*.62;legU.uAR.value=pose.legs[1]*.62;}   // même facteur que le jeu (app.js)
    const prevTarget=renderer.getRenderTarget(),prevAlpha=renderer.getClearAlpha(),data=new Uint8Array(W*H*4);
    renderer.getClearColor(partHold);
    try{
      renderer.setRenderTarget(poseTarget);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(poseStage,poseCam);
      renderer.readRenderTargetPixels(poseTarget,0,0,W,H,data);
    }finally{
      renderer.setRenderTarget(prevTarget);renderer.setClearColor(partHold,prevAlpha);
      if(legU){legU.uAL.value=legSaved[0];legU.uAR.value=legSaved[1];}
      poseStage.remove(holder);
    }
    const big=document.createElement('canvas');big.width=W;big.height=H;
    const bctx=big.getContext('2d'),image=bctx.createImageData(W,H),out=image.data;
    const toneMode=renderer.toneMapping||0,exposure=renderer.toneMappingExposure||1,mapped=[0,0,0];
    for(let y=0;y<H;y++){const si=(H-1-y)*W*4,ti2=y*W*4;
      for(let x=0;x<W*4;x+=4){
        if(!data[si+x+3]){out[ti2+x+3]=0;continue;}   // pixel vide
        mapped[0]=data[si+x];mapped[1]=data[si+x+1];mapped[2]=data[si+x+2];
        if(toneMode>=2)toneMapPixel(mapped,0,toneMode,exposure);
        else if(toneMode===1)for(let c=0;c<3;c++)mapped[c]=Math.min(255,Math.round(mapped[c]*exposure));
        out[ti2+x]=partSRGB[mapped[0]];out[ti2+x+1]=partSRGB[mapped[1]];out[ti2+x+2]=partSRGB[mapped[2]];out[ti2+x+3]=data[si+x+3];}}
    bctx.putImageData(image,0,0);
    const canvas=document.createElement('canvas');canvas.width=Math.round(px*POSE_W);canvas.height=px;
    const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(big,0,0,canvas.width,canvas.height);
    canvas.__ref=refFrac;   // hauteur du personnage debout / hauteur de l'image : sert à garder la même échelle d'une pose à l'autre
    return canvas;
  }
  async function captureNow(spec){
    if(typeof window.hudCapture!=='function')throw new Error('Capture des aperçus indisponible.');
    await preload(spec);
    // un préréglage s'affiche avec SES couleurs : les réglages de zones du joueur sont suspendus le temps de la capture
    const keepZones=spec.colors&&typeof window.getCharacterZoneOverrides==='function'?window.getCharacterZoneOverrides():null;
    if(keepZones)window.setCharacterZoneOverrides({});
    if(spec.colors)paint(spec.colors);   // couleurs propres au préréglage, rétablies juste après la capture
    // La coiffure / le casque sont posés sur la tête de l'aperçu par hudCapture lui-même (options.fullCharacter).
    try{
      if(spec.posed){   // personnage complet, vrai modèle 3D en pose, fond transparent ; en cas d'échec : ancien aperçu
        try{return renderPosedPreset(spec.posed.preset,spec.posed.pose,spec.size);}
        catch(error){console.warn('[Aperçu] pose impossible, aperçu standard :',spec.posed.preset.name,error);}
      }
      if(spec.part){   // pièce seule ; si elle est introuvable, on retombe sur l'ancien aperçu
        try{return partSnapshot(spec.part.kind,spec.part.file,spec.size);}
        catch(error){console.warn('[Aperçu] pièce seule impossible, aperçu complet :',spec.part.kind,spec.part.file,error);}
      }
      return await window.hudCapture(spec.size,spec.head,spec.hair,spec.options);
    }
    finally{if(spec.colors)paintAll();if(keepZones)window.setCharacterZoneOverrides(keepZones);}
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
    const stale=g.items.filter(item=>item.key!==key&&!item.button.hidden);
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
          if(item.render)item.render(preview);   // rendu personnalisé (portraits des bannières : recadrage + mise en place)
          else{preview.className=item.className;preview.setAttribute('aria-hidden','true');
            item.slot.replaceWith(preview);item.slot=preview;}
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
  const sk=()=>COLORS[skin],all=()=>[skin,hairColor,torsoColor,sleeveColor,legsColor,handColor,hipsColor,faceI].join(',')+'|'+zsig();
  const headGallery=makeGallery('head',()=>String(sk())+'|'+zsig());
  const hairGallery=makeGallery('hair',()=>String(COLORS[hairColor])+'|'+zsig());hairGallery.skipIntegrated=true;
  const helmetGallery=makeGallery('helmet',()=>[COLORS[hairColor],sk(),faceI].join(',')+'|'+zsig());helmetGallery.skipIntegrated=true;
  const neckGallery=makeGallery('neck',()=>'neck|'+zsig());
  const torsoGallery=makeGallery('torso',()=>[torsoColor,sleeveColor,handColor].join(',')+'|'+zsig());
  const legsGallery=makeGallery('legs',()=>[legsColor,hipsColor].join(',')+'|'+zsig());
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
    const legsValue=pick(c.legs,DEFAULT_BODY_COLOR);
    const out={skin:skinValue,torso,sleeves:pick(c.sleeves,c.torso!=null?c.torso:DEFAULT_BODY_COLOR),legs:legsValue,
      hands:pick(c.hands,skinValue),hips:pick(c.hips,legsValue)};   // mains / hanches non précisées : peau / jambes
    if(c.hair!=null)out.hair=pick(c.hair);   // cheveux ET casque ; absent : la couleur actuelle du joueur est conservée
    if(c.neck!=null)out.neck=pick(c.neck);   // cou : absent = couleur actuelle conservée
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
  // Description d'aperçu d'un personnage complet : tête, torse, jambes, cou, coiffure OU casque, avec SES couleurs (pas celles du joueur).
  function presetSpec(preset,size){
    const hi=HEAD_MODELS.findIndex(h=>h.file===preset.head),torso=TORSO_MODELS.find(t=>t.file===preset.torso),
          legs=LEG_MODELS.find(l=>l.file===preset.legs),gear=presetHeadgear(preset);
    if(hi<0||!torso||!legs)throw new Error('Modèle absent du catalogue : '+(preset.name||'?'));
    return {size:size||144,head:hi,hair:gear.hair,
      options:{torsoFile:torso.file,legsFile:legs.file,helmetFile:gear.helmet,neckFile:preset.neck||'none',fullCharacter:true},
      colors:presetColors(preset)};
  }
  // ---------- Bannières de franchise ----------
  // Le préréglage déclare sa catégorie dans l'un de ces champs (le premier trouvé gagne) : ajoutez-en un ici si le vôtre porte un autre nom.
  const CATEGORY_FIELDS=['category','franchise','theme','universe','series','license','collection','group'];
  const UNCATEGORIZED='Autres personnages',LOGO_DIR='assets/logos/',PORTRAIT_PX=360,MAX_CAST=3;
  const CATEGORY_GUESS=/categor|franch|th[eè]me|theme|univers|s[eé]rie|series|licen|collection|gamme|range|line|lego|group|marque|brand|saga/i;
  const CATEGORY_ALIASES={'tortue ninja':'Tortues Ninja','tortues ninja':'Tortues Ninja','ice planet':'Space','system - space':'Space','spongebob squarepants':'Spongebob Squarepants'};
  const categoryKey=value=>String(value||'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ');
  const canonicalPresetCategory=value=>{const raw=String(value||'').trim();if(!raw)return null;const key=categoryKey(raw);return CATEGORY_ALIASES[key]||raw;};
  const presetCategory=preset=>{
    if(!preset)return null;
    const candidates=[];
    for(const f of CATEGORY_FIELDS){const v=preset[f];if(typeof v==='string'&&v.trim())candidates.push(v);}
    for(const f of Object.keys(preset)){const v=preset[f];if(CATEGORY_GUESS.test(f)&&typeof v==='string'&&v.trim())candidates.push(v);}   // champ au nom voisin
    if(typeof preset.subtitle==='string'&&preset.subtitle.trim())candidates.push(preset.subtitle);
    // Une ancienne sauvegarde peut contenir category:'Autres personnages' :
    // ne jamais laisser cette valeur écraser un sous-titre correspondant au catalogue actuel.
    const usable=candidates.map(canonicalPresetCategory).filter(v=>v&&categoryKey(v)!==categoryKey(UNCATEGORIZED));
    const catalog=categoryCatalog();
    for(const candidate of usable){
      const match=catalog.find(entry=>categoryKey(entry.name)===categoryKey(candidate));
      if(match)return match.name;
    }
    return usable[0]||null;
  };
    const slugify=text=>String(text).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
  const hashText=text=>{let h=7;for(let i=0;i<text.length;i++)h=(h*31+text.charCodeAt(i))>>>0;return h;};
  // Personnalisation facultative, sans toucher au code : window.BRICKWORLD_CATEGORY_STYLES={'Star Wars':{logo:'assets/logos/sw.png',color:'#1b2a5c'}}
  // Catalogue des catégories (character-presets.js, maintenu par `update-assets categories`) : {name, logo?, color?}. L'ordre du catalogue = l'ordre des bannières.
  const categoryCatalog=()=>Array.isArray(window.BRICKWORLD_CATEGORIES)?window.BRICKWORLD_CATEGORIES.filter(c=>c&&typeof c.name==='string'):[];
  const categoryStyle=cat=>Object.assign({},categoryCatalog().find(c=>c.name===cat)||{},(window.BRICKWORLD_CATEGORY_STYLES&&window.BRICKWORLD_CATEGORY_STYLES[cat])||{});
  const logoCache=new Map();
  function logoCandidates(cat,firstPreset){   // assets/logos/<categorie>.(png|svg|webp|jpg), avec ou sans accents / tirets
    const list=[],custom=categoryStyle(cat).logo||(firstPreset&&firstPreset.logo);
    if(typeof custom==='string')list.push(/[\/]/.test(custom)?custom:LOGO_DIR+custom);
    const s1=slugify(cat);
    [...new Set([s1,s1.replace(/-/g,'_'),s1.replace(/-/g,'')])].forEach(base=>['png','svg','webp','jpg'].forEach(ext=>list.push(LOGO_DIR+base+'.'+ext)));
    return [...new Set(list)];
  }
  function attachLogo(host,cat,firstPreset){
    const textFallback=()=>{const t=document.createElement('span');t.className='fr-logo-text';t.textContent=cat;host.replaceChildren(t);};
    const cached=logoCache.get(cat),cands=cached?[cached]:logoCandidates(cat,firstPreset);
    const img=new Image();img.className='fr-logo-img';img.alt=cat;img.decoding='async';img.draggable=false;
    let i=0;
    const next=()=>{if(i>=cands.length){logoCache.delete(cat);textFallback();return;}img.src=cands[i++];};
    img.onload=()=>{
      logoCache.set(cat,img.getAttribute('src'));host.replaceChildren(img);
      const block=host.closest('.fr-block');if(block)block.style.setProperty('--logo-url','url("'+(img.currentSrc||img.src)+'")');   // même logo en filigrane à droite de la bannière
    };
    img.onerror=next;
    next();
  }
  // Rogne les marges transparentes de la capture : le personnage touche ainsi le haut et les bords de son cadre.
  function trimCanvas(src){
    try{
      const w=src.width,h=src.height,ctx=src.getContext('2d');if(!ctx)return src;
      const data=ctx.getImageData(0,0,w,h).data;let x0=w,x1=-1,y0=h,y1=-1;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(data[(y*w+x)*4+3]>12){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
      if(x1<0||(x0===0&&y0===0&&x1===w-1&&y1===h-1))return src;
      const out=document.createElement('canvas');out.width=x1-x0+1;out.height=y1-y0+1;
      out.getContext('2d').drawImage(src,x0,y0,out.width,out.height,0,0,out.width,out.height);
      return out;
    }catch(error){return src;}
  }
  // Rôles selon le nombre de personnages (de gauche à droite) : le premier du préréglage est le « héros », devant.
  // h : hauteur du personnage debout (px à pleine échelle) ; lift : remontée des pieds (effet de profondeur) ; side : sens du regard.
  const CAST_LAYOUT={
    1:[{o:0,h:172,lift:0,z:3,side:0}],
    2:[{o:1,h:152,lift:0,z:2,side:-1},{o:0,h:170,lift:0,z:3,side:1}],
    3:[{o:1,h:142,lift:7,z:1,side:-1},{o:0,h:168,lift:0,z:3,side:0},{o:2,h:146,lift:7,z:2,side:1}]
  };
  const presetBlocks=[];
  // Réduit uniformément les personnages d'une bannière si leur ensemble dépasse la largeur disponible (--fit), sans jamais les superposer.
  function fitCast(cast){
    if(!cast||!cast.isConnected)return;
    const kids=[...cast.children];if(!kids.length)return;
    const cs=getComputedStyle(cast),avail=cast.clientWidth-(parseFloat(cs.paddingLeft)||0)-(parseFloat(cs.paddingRight)||0);
    if(avail<=0)return;
    const gap=parseFloat(cs.columnGap)||0,total=kids.reduce((sum,el)=>sum+el.getBoundingClientRect().width,0)+gap*(kids.length-1);
    if(!total)return;
    const fit0=parseFloat(cast.style.getPropertyValue('--fit'))||1,fit=Math.max(.5,Math.min(1,fit0*avail/total));
    if(Math.abs(fit-fit0)>.004)cast.style.setProperty('--fit',fit.toFixed(3));
  }
  function makePortrait(index,role,pose,cast){
    const preset=PRESETS[index];
    const b=document.createElement('button');b.type='button';b.className='fr-pc';
    b.title='Appliquer '+preset.name;b.setAttribute('aria-label',preset.name);
    b.style.cssText='--ph:'+role.h+';--pl:'+role.lift+';--pz:'+role.z;
    const fig=document.createElement('span');fig.className='fr-fig fr-pending';fig.setAttribute('aria-hidden','true');
    b.appendChild(fig);hoverTitle(b,preset.name);
    b.onclick=()=>applyPreset(index,b);
    presetButtons[index]=b;
    addItem(presetGallery,b,fig,()=>Object.assign(presetSpec(preset,PORTRAIT_PX),{posed:{preset,pose}}),'fr-img');
    presetGallery.items[presetGallery.items.length-1].render=canvas=>{
      const out=trimCanvas(canvas);out.className='fr-img';out.setAttribute('aria-hidden','true');
      // échelle : le personnage DEBOUT mesure toujours role.h ; une pose bras levés rend l'image plus haute, pas le corps plus petit
      const ref=canvas.__ref?canvas.__ref*canvas.height:0;
      b.style.setProperty('--k',ref?Math.max(.72,Math.min(1.3,out.height/ref)).toFixed(3):'1');
      fig.classList.remove('fr-pending');fig.replaceChildren(out);
      fitCast(cast);
    };
    return b;
  }
  function makeRosterCard(index){
    const preset=PRESETS[index];
    const b=document.createElement('button');b.type='button';b.className='preset-card';
    const preview=document.createElement('span');preview.className='preset-preview head-card-preview-pending';
    const name=document.createElement('strong');name.textContent=preset.name;
    const sub=document.createElement('small');sub.textContent=preset.subtitle&&preset.subtitle!==presetCategory(preset)?preset.subtitle:'';
    b.append(preview,name,sub);b.title='Appliquer '+preset.name;
    b.onclick=()=>applyPreset(index,b);presetButtons[index]=b;
    addItem(presetGallery,b,preview,()=>presetSpec(preset,144),'preset-preview');
    return b;
  }
  // Motifs de fond : `pattern` dans l'info de la catégorie (BRICKWORLD_CATEGORIES, comme `color`). Aucun motif par défaut.
  // Ex. {name:'Space',logo:'space.png',color:'#243b8a',pattern:'stars'}. Ajoutez le vôtre : window.BRICKWORLD_BANNER_PATTERNS={nom:{img:'<image CSS>',size:'24px 24px'}}.
  const BANNER_PATTERNS={
    studs:   {img:'radial-gradient(circle at 11px 11px,rgba(255,255,255,.09) 0 4.5px,transparent 5.5px)',size:'22px 22px'},
    dots:    {img:'radial-gradient(circle,rgba(255,255,255,.14) 0 1.8px,transparent 2.4px)',size:'14px 14px'},
    stripes: {img:'repeating-linear-gradient(90deg,rgba(255,255,255,.07) 0 10px,transparent 10px 20px)',size:'auto'},
    diagonal:{img:'repeating-linear-gradient(135deg,rgba(255,255,255,.08) 0 8px,transparent 8px 18px)',size:'auto'},
    grid:    {img:'conic-gradient(from 90deg at 1px 1px,transparent 90deg,rgba(255,255,255,.11) 0)',size:'24px 24px'},
    checker: {img:'conic-gradient(rgba(255,255,255,.07) 25%,transparent 0 50%,rgba(255,255,255,.07) 0 75%,transparent 0)',size:'32px 32px'},
    pixels:  {img:'conic-gradient(rgba(255,255,255,.06) 25%,rgba(0,0,0,.09) 0 50%,rgba(255,255,255,.06) 0 75%,rgba(0,0,0,.09) 0)',size:'20px 20px'},
    waves:   {img:'radial-gradient(circle at 50% 100%,transparent 0 8px,rgba(255,255,255,.1) 9px 11px,transparent 12px)',size:'24px 12px'},
    rays:    {img:'repeating-conic-gradient(from 0deg at 30% 135%,rgba(255,255,255,.08) 0 5deg,transparent 5deg 10deg)',size:'auto'},
    stars:   {img:'radial-gradient(circle,rgba(255,255,255,.75) 0 1px,transparent 1.6px),radial-gradient(circle,rgba(255,255,255,.45) 0 .8px,transparent 1.3px)',size:'67px 53px,41px 37px'}
  };
  function applyBannerPattern(block,custom){
    const name=String(custom.pattern||custom.motif||'none').trim().toLowerCase();
    if(!name||name==='none')return;
    const pat=Object.assign({},BANNER_PATTERNS,window.BRICKWORLD_BANNER_PATTERNS||{})[name];
    if(!pat||!pat.img){console.warn('[Bannières] motif inconnu :',name,'— disponibles :',Object.keys(BANNER_PATTERNS).join(', '));return;}
    block.style.setProperty('--pat-img',pat.img);block.style.setProperty('--pat-size',pat.size||'auto');
  }
  function makeBanner(cat,indexes){
    const custom=categoryStyle(cat),hue=hashText(cat)%360;
    const block=document.createElement('section');block.className='fr-block';block.setAttribute('aria-label',cat);
    block.style.setProperty('--c1',custom.color||'hsl('+hue+' 62% 42%)');
    block.style.setProperty('--c2',custom.color?'color-mix(in srgb, '+custom.color+' 52%, #000)':'hsl('+((hue+24)%360)+' 68% 22%)');
    applyBannerPattern(block,custom);
    const banner=document.createElement('div');banner.className='fr-banner';
    const bg=document.createElement('div');bg.className='fr-bg';
    const left=document.createElement('div');left.className='fr-left';
    const cast=document.createElement('div');cast.className='fr-cast';
    banner.append(bg,left,cast);block.appendChild(banner);
    attachLogo(left,cat,indexes.length?PRESETS[indexes[0]]:null);
    const featured=indexes.slice(0,MAX_CAST),extra=indexes.slice(MAX_CAST);
    // Chaque catégorie du catalogue possède sa bannière, même si aucun personnage n'y est encore associé.
    // Poses choisies en groupe (pas de doublon dans une même composition) et orientées vers le centre de la bannière.
    if(featured.length){
      const layout=CAST_LAYOUT[featured.length]||CAST_LAYOUT[3],usedPoses=new Set();
      layout.forEach(role=>{
        const presetIndex=featured[role.o],preset=PRESETS[presetIndex];
        const seed=hashText(cat+'|'+(preset.name||presetIndex));
        const pose=orientPose(pickPose(role.o===0?POSES_HERO:POSES_SIDE,seed,usedPoses),role.side);
        cast.appendChild(makePortrait(presetIndex,role,pose,cast));
      });
    }else{
      block.classList.add('fr-empty');
      const empty=document.createElement('span');empty.className='fr-empty-category';
      empty.textContent='Aucun personnage pour le moment';cast.appendChild(empty);
    }
    let chip;
    if(extra.length){
      const roster=document.createElement('div');roster.className='fr-roster';roster.hidden=true;
      extra.forEach(index=>roster.appendChild(makeRosterCard(index)));
      chip=document.createElement('button');chip.type='button';chip.className='fr-chip';
      const label=open=>{chip.textContent=open?'Réduire ▴':'+ '+extra.length+' autre'+(extra.length>1?'s':'')+' ▾';};
      label(false);chip.setAttribute('aria-expanded','false');
      chip.onclick=()=>{roster.hidden=!roster.hidden;chip.setAttribute('aria-expanded',String(!roster.hidden));label(!roster.hidden);};
      block.appendChild(roster);
    }else{
      chip=document.createElement('span');chip.className='fr-chip';
      chip.textContent=indexes.length+' personnage'+(indexes.length>1?'s':'');
    }
    banner.appendChild(chip);
    presetBlocks.push({el:block,indexes,cast});
    return block;
  }
  function buildPresetCards(){   // reconstruit les bannières (aussi appelé par l'éditeur de préréglages après un enregistrement)
    presetOptions.textContent='';presetButtons.length=0;presetGallery.items.length=0;presetBlocks.length=0;
    presetOptions.classList.add('fr-mode');
    const byCat=new Map(),catalog=categoryCatalog();
    // Initialiser depuis BRICKWORLD_CATEGORIES, et non depuis les personnages : une catégorie nouvellement
    // publiée par update-assets doit immédiatement avoir sa bannière, même avec zéro préréglage.
    catalog.forEach(entry=>{
      const cat=entry.name.trim();
      if(cat&&!byCat.has(cat))byCat.set(cat,[]);
    });
    PRESETS.forEach((preset,index)=>{
      const cat=presetCategory(preset)||UNCATEGORIZED;
      if(!byCat.has(cat))byCat.set(cat,[]);
      byCat.get(cat).push(index);
    });
    if(PRESETS.length&&byCat.size===1&&byCat.has(UNCATEGORIZED))console.warn('[Bannières] aucun champ de catégorie reconnu. Champs du premier préréglage :',Object.keys(PRESETS[0]).join(', '),'— ajoutez le bon nom à CATEGORY_FIELDS dans customize.js.');
    const catalogNames=catalog.map(entry=>entry.name.trim()).filter(Boolean);
    const order=[...new Set(catalogNames),... [...byCat.keys()].filter(cat=>!catalogNames.includes(cat)&&cat!==UNCATEGORIZED)];
    if(byCat.has(UNCATEGORIZED))order.push(UNCATEGORIZED);   // « Autres » toujours en dernier
    order.forEach(cat=>presetOptions.appendChild(makeBanner(cat,byCat.get(cat)||[])));
  }
  buildPresetCards();
  function presetIsActive(preset){
    const hi=HEAD_MODELS.findIndex(h=>h.file===preset.head),c=presetColors(preset),gear=presetHeadgear(preset);
    return hi===faceI&&(TORSO_MODELS[torsoIndex]||{}).file===preset.torso&&(LEG_MODELS[legIndex]||{}).file===preset.legs&&
      COLORS[skin]===c.skin&&COLORS[torsoColor]===c.torso&&COLORS[sleeveColor]===c.sleeves&&COLORS[legsColor]===c.legs&&
      COLORS[handColor]===c.hands&&COLORS[hipsColor]===c.hips&&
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
      handColor=colorIndex(c.hands);hipsColor=colorIndex(c.hips);
      if(c.hair!=null)hairColor=colorIndex(c.hair);
      paintAll();invalidateHud();   // les couleurs changent tout de suite, pendant que les modèles se chargent
      if(!await setTorso(ti,false))throw new Error('Le torse du préréglage n’a pas pu être assemblé.');
      if(!await setLegs(li,false))throw new Error('Les jambes du préréglage n’ont pas pu être raccordées.');
      if(!await setFace(hi))throw new Error('La tête du préréglage n’a pas pu être raccordée.');
      // coiffure OU casque (les deux s'excluent) : on retire d'abord l'un puis l'autre avant de poser celui du préréglage
      if(gear.helmet!=='none')await setHelmet(gear.helmet,false);
      else{await setHelmet('none',false);setHairStyle(gear.hair,false);}
      await setNeck(preset.neck||'none',false);
      paintAll();   // couleurs du préréglage (y compris le cou)
      if(c.neck!=null&&typeof window.getCharacterColorZones==='function'&&neckFile!=='none'){
        window.getCharacterColorZones('neck',neckFile).forEach(zone=>window.setCharacterZoneColor('neck',neckFile,zone.id,c.neck));
      }
      save();refresh();invalidateHud();
    }catch(error){console.warn('[Préréglage] Application partielle de '+preset.name,error);}
    finally{if(button)setBusy(button,false);}
  }
  const applyPreset=(index,button)=>applyPresetData(PRESETS[index],button);

  // ---------- Construction du menu ----------
  const cards=[],hairStyleButtons=[];
  FACES.forEach((name,i)=>{
    const {b,preview}=makeCard('head-card');
    b.title=name;b.setAttribute('aria-label',name);b.dataset.search=[HEAD_MODELS[i]?.name,HEAD_MODELS[i]?.file,HEAD_MODELS[i]?.directory,HEAD_MODELS[i]?.library,HEAD_MODELS[i]?.description].filter(Boolean).join(' ');
    hoverTitle(b,name);b.onclick=()=>pickFace(i,b);
    headOptions.appendChild(b);cards.push(b);
    addItem(headGallery,b,preview,()=>({size:96,head:i,colors:previewColors('head',(HEAD_MODELS[i]||{}).file)}),'head-card-preview');
  });
  [['none','Aucune'],...HAIR_MODELS.map(hair=>[hair.file.replace(/\.dat$/i,''),hair.name])].forEach(([style,label])=>{
    const {b,preview}=makeCard('head-card');   // même carte que les têtes
    b.title=label;b.setAttribute('aria-label',label);b.dataset.search=[label,style,HAIR_MODELS.find(h=>h.file.replace(/\.dat$/i,'')===style)?.file,HAIR_MODELS.find(h=>h.file.replace(/\.dat$/i,'')===style)?.directory].filter(Boolean).join(' ');
    hoverTitle(b,label);b.onclick=()=>{setHairStyle(style);applyItemDefaults('hair',style);};
    hairOptions.appendChild(b);hairStyleButtons.push([style,b]);
    addItem(hairGallery,b,preview,()=>({size:96,hair:style,colors:previewColors('hair',style),part:style==='none'?undefined:{kind:'hair',file:style}}),'head-card-preview');
  });
  [{file:'none',name:'Aucun casque'},...HELMET_MODELS].forEach(helmet=>{
    const {b,preview}=makeCard('head-card');
    b.title=helmet.name;b.setAttribute('aria-label',helmet.name);b.dataset.search=[helmet.name,helmet.file,helmet.directory,helmet.library,helmet.description].filter(Boolean).join(' ');hoverTitle(b,helmet.name);
    bindAsync(b,()=>setHelmet(helmet.file).then(ok=>{if(ok)applyItemDefaults('helmet',helmet.file);return ok;}),'ce casque',helmet.file);
    helmetOptions.appendChild(b);helmetButtons.push(b);
    addItem(helmetGallery,b,preview,()=>({size:96,options:{helmetFile:helmet.file},colors:previewColors('helmet',helmet.file)}),'head-card-preview');
  });
  [{file:'none',name:'Aucun accessoire'},...NECK_MODELS].forEach(part=>{
    const {b,preview}=makeCard('head-card');
    b.title=part.name;b.setAttribute('aria-label',part.name);b.dataset.search=[part.name,part.file,part.directory,part.library,part.description].filter(Boolean).join(' ');hoverTitle(b,part.name);
    bindAsync(b,()=>setNeck(part.file).then(ok=>{if(ok)applyItemDefaults('neck',part.file);return ok;}),'cet accessoire de cou',part.file);
    neckOptions.appendChild(b);neckButtons.push(b);
    addItem(neckGallery,b,preview,()=>({size:96,options:{neckFile:part.file},part:part.file==='none'?undefined:{kind:'neck',file:part.file}}),'head-card-preview');
  });
  TORSO_MODELS.forEach((torso,i)=>{
    const {b,preview}=makeCard('head-card');
    b.title=torso.name;b.setAttribute('aria-label',torso.name);b.dataset.search=[torso.name,torso.file,torso.directory,torso.library,torso.description].filter(Boolean).join(' ');hoverTitle(b,torso.name);
    bindAsync(b,()=>setTorso(i).then(ok=>{if(ok)applyItemDefaults('torso',torso.file);return ok;}),'ce torse',torso.file);
    torsoOptions.appendChild(b);torsoButtons.push(b);
    addItem(torsoGallery,b,preview,()=>({size:96,options:{torsoFile:torso.file},colors:previewColors('torso',torso.file),part:{kind:'torso',file:torso.file}}),'head-card-preview');
  });
  LEG_MODELS.forEach((legs,i)=>{
    const {b,preview}=makeCard('head-card leg-card');
    b.title=legs.name;b.setAttribute('aria-label',legs.name);b.dataset.search=[legs.name,legs.file,legs.directory,legs.library,legs.description].filter(Boolean).join(' ');hoverTitle(b,legs.name);
    bindAsync(b,()=>setLegs(i).then(ok=>{if(ok)applyItemDefaults('legs',legs.file);return ok;}),'ces jambes',legs.file);
    legOptions.appendChild(b);legButtons.push(b);
    addItem(legsGallery,b,preview,()=>({size:96,options:{legsFile:legs.file},colors:previewColors('legs',legs.file),part:{kind:'legs',file:legs.file}}),'head-card-preview');
  });


  // ---------- Style des bannières ----------
  // Géométrie (à pleine échelle, × --s) : bannière 128 px ; sol = 14 px sous les pieds ; les personnages dépassent librement en haut.
  { const st=document.createElement('style');st.id='charBannerStyle';
    st.textContent=`#presetOptions.fr-mode{display:block!important;grid-template-columns:none!important;padding:2px 0 0}
#presetOptions .fr-block{position:relative;margin:calc(84px*var(--s,1)) 2px calc(12px*var(--s,1))}
#presetOptions .fr-block.fr-empty{margin-top:calc(14px*var(--s,1))}
#presetOptions .fr-banner{position:relative;display:flex;align-items:stretch;height:calc(128px*var(--s,1))}
#presetOptions .fr-bg{position:absolute;inset:0;border-radius:20px;overflow:hidden;
background-image:var(--pat-img,none),linear-gradient(180deg,rgba(255,255,255,.13),rgba(255,255,255,0) 44%,rgba(0,0,0,.18)),linear-gradient(112deg,var(--c1),var(--c2));background-size:var(--pat-size,auto),100% 100%,100% 100%;background-repeat:repeat;background-position:0 0;
box-shadow:0 6px 0 rgba(0,0,0,.4),inset 0 0 0 2px rgba(255,255,255,.14),inset 0 3px 0 rgba(255,255,255,.26)}
#presetOptions .fr-bg::before{content:"";position:absolute;left:0;right:0;bottom:0;height:calc(24px*var(--s,1));background:linear-gradient(180deg,rgba(0,0,0,.04),rgba(0,0,0,.3));border-top:2px solid rgba(255,255,255,.1)}
#presetOptions .fr-bg::after{content:"";position:absolute;inset:0;background-image:var(--logo-url,none);background-repeat:no-repeat;background-position:96% 46%;background-size:auto 78%;opacity:.09;filter:grayscale(1) brightness(2.2);pointer-events:none}
#presetOptions .fr-block.has-on .fr-bg{box-shadow:0 0 0 3px #f5c928,0 6px 0 rgba(0,0,0,.4),inset 0 3px 0 rgba(255,255,255,.26)}
#presetOptions .fr-left{position:relative;z-index:2;flex:0 0 40%;box-sizing:border-box;display:flex;align-items:center;justify-content:center;padding:calc(10px*var(--s,1)) calc(10px*var(--s,1)) calc(30px*var(--s,1)) calc(16px*var(--s,1))}
#presetOptions .fr-logo-img{display:block;width:100%;height:100%;object-fit:contain;filter:drop-shadow(0 3px 3px rgba(0,0,0,.45))}
#presetOptions .fr-logo-text{font:700 clamp(15px,calc(23px*var(--s,1)),23px)/1.05 'Bree Serif',Georgia,serif;text-align:center;color:#fff;text-shadow:0 3px 0 rgba(0,0,0,.4);overflow-wrap:anywhere}
#presetOptions .fr-chip{position:absolute;z-index:3;left:calc(16px*var(--s,1));bottom:calc(9px*var(--s,1));margin:0;padding:2px 10px;border:1px solid rgba(255,255,255,.16);border-radius:10px;background:rgba(0,0,0,.36);color:#fff;font:600 11.5px/1.5 'Bree Serif',Georgia,serif}
#presetOptions button.fr-chip{cursor:pointer;background:rgba(0,0,0,.5)}
#presetOptions button.fr-chip:hover,#presetOptions button.fr-chip:focus-visible{background:rgba(255,255,255,.9);color:#1a1a1a;outline:none}
#presetOptions .fr-cast{position:relative;z-index:2;flex:1 1 0;min-width:0;box-sizing:border-box;display:flex;align-items:flex-end;justify-content:center;gap:calc(10px*var(--s,1)*var(--fit,1));padding:0 calc(12px*var(--s,1)) calc(14px*var(--s,1)) calc(4px*var(--s,1));pointer-events:none}
#presetOptions .fr-empty-category{align-self:center;margin:0 0 calc(-8px*var(--s,1)) auto;padding:7px 12px;border-radius:12px;background:rgba(0,0,0,.2);color:rgba(255,255,255,.82);font:600 11px/1.3 'Bree Serif',Georgia,serif;text-align:right;max-width:70%}
#presetOptions .fr-pc{flex:none;position:relative;height:calc(var(--ph)*var(--s,1)*var(--k,1)*var(--fit,1)*1px);margin:0 0 calc(var(--pl,0)*var(--s,1)*1px);padding:0;border:0;background:none;color:inherit;z-index:var(--pz);pointer-events:auto;cursor:pointer;transition:transform .15s ease}
#presetOptions .fr-pc::after{content:"";position:absolute;z-index:-1;left:4%;right:4%;bottom:calc(-5px*var(--s,1));height:calc(11px*var(--s,1));border-radius:50%;background:radial-gradient(closest-side,rgba(0,0,0,.5),rgba(0,0,0,0));pointer-events:none}
#presetOptions .fr-pc:hover,#presetOptions .fr-pc:focus-visible{z-index:9;outline:none;transform:translateY(-3px)}
#presetOptions .fr-pc:hover .fr-img,#presetOptions .fr-pc:focus-visible .fr-img{filter:drop-shadow(0 0 2px #fff) drop-shadow(0 5px 4px rgba(0,0,0,.4)) brightness(1.08)}
#presetOptions .fr-pc.on .fr-img{filter:drop-shadow(0 0 2px #fff) drop-shadow(0 0 6px rgba(255,255,255,.55)) drop-shadow(0 5px 4px rgba(0,0,0,.4))}
#presetOptions .fr-pc:disabled{cursor:progress;opacity:.7}
#presetOptions .fr-fig{display:block;height:100%}
#presetOptions .fr-img{display:block;height:100%;width:auto;filter:drop-shadow(0 5px 4px rgba(0,0,0,.38))}
#presetOptions .fr-fig.fr-pending{width:calc(var(--ph)*var(--s,1)*.5px);height:100%;border-radius:46% 46% 14% 14%;background:linear-gradient(180deg,rgba(255,255,255,.2),rgba(255,255,255,.08))}
#presetOptions .fr-pc:has(.head-card-preview-error){display:none}
#presetOptions .fr-roster{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:8px;margin-top:14px;padding:10px;border-radius:14px;background:rgba(255,255,255,.05);border:2px dotted rgba(255,255,255,.18)}
#presetOptions .fr-roster[hidden]{display:none}`;
    document.head.appendChild(st);
    // échelle (--s) : les bannières rétrécissent avec la largeur du menu (téléphone) ; au-delà de 520 px elles restent à taille pleine
    if(typeof ResizeObserver==='function')new ResizeObserver(()=>{
      const w=presetOptions.clientWidth;
      if(w)presetOptions.style.setProperty('--s',String(Math.max(.62,Math.min(1,w/520)).toFixed(3)));
      presetBlocks.forEach(block=>fitCast(block.cast));
    }).observe(presetOptions);
  }

  // ---------- Recherche dans les catégories de pièces ----------
  // Barre sur toute la largeur, intégrée à la grille sans recouvrir les cartes.
  function addPartSearch(container, label){
    if(!container)return;
    const wrap=document.createElement('div');wrap.className='char-part-search';
    const field=document.createElement('div');field.className='char-part-search-field';
    const icon=document.createElement('span');icon.className='char-part-search-icon';icon.setAttribute('aria-hidden','true');icon.textContent='⌕';
    const input=document.createElement('input');input.type='search';input.className='char-part-search-input';
    input.placeholder='Rechercher '+label+'…';input.setAttribute('aria-label','Rechercher '+label);input.autocomplete='off';input.spellcheck=false;input.enterKeyHint='search';
    const clear=document.createElement('button');clear.type='button';clear.className='char-part-search-clear';clear.textContent='✕';clear.title='Effacer la recherche';clear.setAttribute('aria-label','Effacer la recherche');clear.hidden=true;
    const count=document.createElement('span');count.className='char-part-search-count';count.setAttribute('aria-live','polite');
    field.append(icon,input,clear);wrap.append(field,count);container.insertBefore(wrap,container.firstChild);
    const empty=document.createElement('div');empty.className='char-part-search-empty';empty.textContent='Aucun résultat';empty.hidden=true;
    wrap.after(empty);
    const cards=[...container.querySelectorAll(':scope > button')];
    const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase();
    const hays=new Map(cards.map(card=>[card,normalize([card.title,card.getAttribute('aria-label'),card.dataset.search].filter(Boolean).join(' '))]));   // calculé une fois
    let timer=0;
    const update=()=>{
      const terms=normalize(input.value).trim().split(/\s+/).filter(Boolean);let shown=0;
      cards.forEach(card=>{const match=terms.every(term=>hays.get(card).includes(term));card.hidden=!match;if(match)shown++;});
      clear.hidden=!input.value;count.textContent=terms.length?shown+' / '+cards.length:'';
      empty.hidden=!terms.length||shown>0;
    };
    const apply=()=>{update();scheduleGalleries();};   // les cartes qui viennent d'apparaître doivent recevoir leur aperçu
    input.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(apply,90);});
    ['keydown','keyup','keypress'].forEach(type=>input.addEventListener(type,event=>event.stopPropagation()));
    input.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();input.value='';apply();input.blur();}
      else if(event.key==='Enter'){const first=cards.find(card=>!card.hidden&&!card.disabled);if(first){event.preventDefault();first.click();}}   // Entrée : choisit le premier résultat
    });
    clear.addEventListener('click',()=>{input.value='';apply();input.focus();});
    update();
  }
  const searchStyle=document.createElement('style');searchStyle.id='charSearchStyle';
  searchStyle.textContent=`#charPanel .char-part-search{position:sticky;top:0;z-index:4;grid-column:1/-1;display:flex;align-items:center;gap:8px;box-sizing:border-box;width:100%;margin:0 0 6px;padding:6px 2px 8px;background:rgba(12,19,64,.97);border-bottom:2px dotted rgba(255,255,255,.18)}
#charPanel .char-part-search-field{position:relative;flex:1;min-width:0;display:flex;align-items:center}
#charPanel .char-part-search-icon{position:absolute;left:13px;top:50%;transform:translateY(-52%);font:700 20px/1 sans-serif;color:#cfe0ff;opacity:.85;pointer-events:none}
#charPanel .char-part-search-input{width:100%;box-sizing:border-box;height:40px;padding:0 40px 0 38px;border-radius:20px;border:3px solid #1e5aa8;background:#0a1033;color:#fff;font:600 15px/1 'Bree Serif',Georgia,serif;outline:none;-webkit-appearance:none;appearance:none}
#charPanel .char-part-search-input::placeholder{color:#8fa4d8}
#charPanel .char-part-search-input::-webkit-search-cancel-button{display:none}
#charPanel .char-part-search-input:focus{border-color:#f5c928;box-shadow:0 0 0 3px rgba(245,201,40,.28)}
#charPanel .char-part-search-clear{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:26px;height:26px;padding:0;border:0;border-radius:50%;background:#d3181e;color:#fff;font:700 13px/1 sans-serif;cursor:pointer}
#charPanel .char-part-search-clear[hidden]{display:none}
#charPanel .char-part-search-count{flex:none;min-width:3.2em;text-align:right;font:600 13px 'Bree Serif',Georgia,serif;color:#8fa4d8}
#charPanel .char-part-search-count:empty{display:none}
#charPanel .char-part-search-empty{grid-column:1/-1;margin:18px 8px;text-align:center;font:600 15px/1.4 'Bree Serif',Georgia,serif;color:#8fa4d8}
#charPanel .char-part-search-empty[hidden]{display:none}`;
  document.head.appendChild(searchStyle);
  [[headOptions,'une tête'],[hairOptions,'une coiffure'],[helmetOptions,'un casque'],[neckOptions,'un accessoire de cou'],[torsoOptions,'un torse'],[legOptions,'des jambes']]
    .forEach(([container,label])=>addPartSearch(container,label));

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
  zoneStyle.textContent+=`
.zone-fold>summary{cursor:pointer;list-style:none;user-select:none}
.zone-fold>summary::-webkit-details-marker{display:none}
.zone-fold>summary>span:first-child::before{content:"▸";display:inline-block;margin-right:6px;transition:transform .15s}
.zone-fold[open]>summary>span:first-child::before{transform:rotate(90deg)}
.zone-title .zone-dots{display:inline-flex;gap:3px;margin:0 auto 0 8px}
.zone-dots i{width:12px;height:12px;border-radius:50%;border:1.5px solid rgba(0,0,0,.4)}`;
  document.head.appendChild(zoneStyle);

  const colorDistance=Palette.distance;
  function toneVariants(value){   // nuances plus sombres / plus claires de la couleur d'origine
    const color=new THREE.Color(value),hsl={};color.getHSL(hsl);
    return [-.24,-.12,.12,.24].map(delta=>new THREE.Color().setHSL(hsl.h,hsl.s,Math.min(.95,Math.max(.05,hsl.l+delta))).getHex());
  }
  function zoneSwatches(zone,zoneCount){
    const shown=new Set([zone.defaultColor]),primary=[{hex:zone.defaultColor,orig:true}];
    toneVariants(zone.defaultColor).forEach(hex=>{if(!shown.has(hex)){shown.add(hex);primary.push({hex});}});
    // palette du jeu triée par proximité avec la couleur d'origine : les bons choix d'abord
    const seen=new Set(shown);   // dédoublonnage : une couleur déclarée deux fois dans la palette ne donne qu'une pastille
    const sorted=Palette.sortedByDistance(zone.defaultColor,shown).filter(hex=>!seen.has(hex)&&seen.add(hex));
    const near=zoneCount<=1?18:zoneCount<=3?12:8;   // jamais la palette entière : elle serait la copie de la palette principale juste au-dessus ; le reste est dans « Toutes les couleurs »
    sorted.slice(0,near).forEach(hex=>primary.push({hex}));
    return {primary,more:sorted.slice(near).map(hex=>({hex}))};
  }
  const zoneMount=[];
  // Palettes ajoutées par ce fichier : Mains (onglet Torse) et Hanches (onglet Jambes). Insérées juste après la palette voisine.
  function makeExtraGroup(after,id,label,relinkText,relinkTip){
    if(!after)return null;
    const group=document.createElement('div');group.id=id+'Group';
    const title=document.createElement('div');title.className='group-label zone-title';
    const text=document.createElement('span');text.textContent=label;
    const relink=document.createElement('button');relink.type='button';relink.className='zone-reset';relink.textContent=relinkText;relink.title=relinkTip;
    title.append(text,relink);
    const host=document.createElement('div');host.id=id;host.className=after.className;
    group.append(title,host);after.after(group);
    return {group,host,relink};
  }
  const handsGroup=makeExtraGroup(sleeveColorOptions,'handColorOptions','Mains','↺ Comme la peau','Les mains reprennent la couleur de la peau');
  const hipsGroup=makeExtraGroup(legsColorOptions,'hipsColorOptions','Hanches','↺ Comme les jambes','Les hanches reprennent la couleur des jambes');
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
    {tab:'torso',region:'hands',title:'Autres couleurs des mains',file:()=>zoneFile(TORSO_MODELS,torsoIndex),anchor:handsGroup?handsGroup.group:sleeveColorOptions,mode:'after'},
    {tab:'legs',region:'legs',title:'Autres couleurs des jambes',file:()=>zoneFile(LEG_MODELS,legIndex),anchor:hipsGroup?hipsGroup.group:legsColorOptions,mode:'after'}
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
    const fold=document.createElement('details');fold.className='zone-fold';   // repliées par défaut : la plupart des pièces n'ont rien d'important à changer ici
    const title=document.createElement('summary');title.className='group-label zone-title';
    const label=document.createElement('span');label.textContent=section.title+' ('+zones.length+')';title.appendChild(label);
    const dots=document.createElement('span');dots.className='zone-dots';zones.forEach(()=>dots.appendChild(document.createElement('i')));title.appendChild(dots);   // aperçu des couleurs actuelles, repliées ou non
    if(zones.length>1){
      const all=document.createElement('button');all.type='button';all.className='zone-reset';all.textContent='↺ Tout';all.title='Retrouver toutes les couleurs d’origine';
      all.onclick=e=>{e.preventDefault();e.stopPropagation();zones.forEach(zone=>window.setCharacterZoneColor(section.region,file,zone.id,null));save();refresh();invalidateHud();};
      title.appendChild(all);
    }
    fold.appendChild(title);box.appendChild(fold);
    fold.open=section.open!==undefined?section.open:zones.some(zone=>zone.color!==zone.defaultColor);   // ouvertes seulement si le joueur y a déjà touché
    fold.addEventListener('toggle',()=>{section.open=fold.open;});
    section.rows=zones.map((zone,index)=>{
      const row=document.createElement('div');row.className='zone-row';
      const head=document.createElement('div');head.className='zone-head';
      const chip=document.createElement('span');chip.className='zone-chip';
      const name=document.createElement('span');name.className='zone-name';
      name.textContent='Zone '+(index+1)+' · '+Palette.officialName(zone.defaultColor)+' · '+Math.max(1,Math.round(zone.coverage*100))+' % de la pièce';   // le pourcentage aide à repérer de quoi il s'agit
      const reset=document.createElement('button');reset.type='button';reset.className='zone-reset';reset.textContent='↺';reset.title='Couleur d’origine';
      reset.onclick=()=>{window.setCharacterZoneColor(section.region,file,zone.id,null);save();refresh();invalidateHud();};
      head.append(chip,name,reset);row.appendChild(head);
      const {primary,more}=zoneSwatches(zone,zones.length),buttons=[];
      const makeSwatch=item=>{
        const b=document.createElement('button');b.type='button';b.className='zone-sw'+(item.orig?' orig':'');
        b.style.backgroundColor=hex(item.hex);b.dataset.hex=String(item.hex);
        const colorName=item.orig?'Couleur d’origine':Palette.officialName(item.hex);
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
      fold.appendChild(row);
      return {id:zone.id,chip,reset,buttons,dot:dots.children[index]};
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
        if(row.dot)row.dot.style.backgroundColor=hex(zone.color);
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
    handColorPalette.refresh();hipsColorPalette.refresh();
    if(handsGroup)handsGroup.relink.disabled=handColor===skin;
    if(hipsGroup){
      const hasHips=typeof window.characterHasHips==='function'?window.characterHasHips():true;   // jambes sans plaque de hanches séparée : rien à régler
      hipsGroup.group.hidden=!hasHips;hipsGroup.relink.disabled=hipsColor===legsColor;
    }
    presetButtons.forEach((b,i)=>{const on=presetIsActive(PRESETS[i]);b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
    presetBlocks.forEach(({el,indexes})=>el.classList.toggle('has-on',indexes.some(i=>presetButtons[i]&&presetButtons[i].classList.contains('on'))));   // la bannière du personnage choisi est cerclée d'or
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
  const handColorPalette=palette(handsGroup&&handsGroup.host,()=>handColor,i=>setHandColor(i));
  const hipsColorPalette=palette(hipsGroup&&hipsGroup.host,()=>hipsColor,i=>setHipsColor(i));
  if(handsGroup)handsGroup.relink.onclick=()=>setHandColor(skin);
  if(hipsGroup)hipsGroup.relink.onclick=()=>setHipsColor(legsColor);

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
      preview:(preset,size)=>capture(presetSpec(preset,size||220)),   // canvas rond d'aperçu (ou lève une erreur si une pièce manque)
      palette:()=>PAL.map(c=>({hex:c[3],name:c[1]})),
      snapshot(){   // le personnage actuellement affiché, sous forme de préréglage
        const head=HEAD_MODELS[faceI]||{},torso=TORSO_MODELS[torsoIndex]||{},legs=LEG_MODELS[legIndex]||{};
        const p={name:'Nouveau personnage',subtitle:'',head:head.file,torso:torso.file,legs:legs.file,skin:COLORS[skin],
          colors:{torso:COLORS[torsoColor],sleeves:COLORS[sleeveColor],legs:COLORS[legsColor],hands:COLORS[handColor],hips:COLORS[hipsColor],neck:DEFAULT_BODY_COLOR,hair:COLORS[hairColor]}};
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
