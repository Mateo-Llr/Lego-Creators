// ==========================================================================
// Réglages de performance (panneau « Paramètres » → section « Performances »).
// Chaque option peut être activée / désactivée séparément ; trois préréglages en regroupent les combinaisons habituelles.
// Les choix sont mémorisés dans ce navigateur (localStorage « brickworld.gfx.v1 »).
// Les valeurs par défaut reproduisent exactement le rendu d'origine du jeu.
//
// À charger APRÈS app.js (utilise renderer, sun, setShadowSize, resize, fxApi, bloomPass, setCoat, gfxAuto, gfxEnv).
// API : window.GFX = { state, apply(partiel), sync() }
// ==========================================================================
(()=>{
  'use strict';
  if(typeof renderer==='undefined'||typeof sun==='undefined'||typeof setShadowSize!=='function'){
    console.warn('[Performances] dépendances manquantes : charger gfx-settings.js après app.js.');return;
  }
  const KEY='brickworld.gfx.v1';
  const DEFAULTS={res:'high',renderDistance:24,ssao:true,bloom:true,coat:true,shadows:'high',env:true,auto:true,aa:false};
  const PRESETS={
    high:{...DEFAULTS},
    balanced:{res:'normal',ssao:true,bloom:true,coat:false,shadows:'normal',env:true,auto:true,aa:false},
    eco:{res:'normal',ssao:false,bloom:false,coat:false,shadows:'normal',env:false,auto:true,aa:false}
  };
  const RES={high:1.2,normal:1,low:.75};          // plafond du ratio de pixels (jamais au-dessus de celui de l'écran)
  const SHADOW_SIZE={high:1536,normal:1024};
  const RENDER_DISTANCES=[8,12,16,20,24];
  const $=id=>document.getElementById(id);
  const ui={preset:$('gfxPreset'),res:$('gfxRes'),renderDistance:$('gfxRenderDistance'),shadows:$('gfxShadows'),ssao:$('gfxSSAO'),bloom:$('gfxBloom'),coat:$('gfxCoat'),env:$('gfxEnv'),auto:$('gfxAuto')};

  const valid=(k,v)=>k==='res'?v in RES:k==='renderDistance'?RENDER_DISTANCES.includes(Number(v)):k==='shadows'?(v==='off'||v in SHADOW_SIZE):typeof v==='boolean';
  let state={...DEFAULTS};
  try{
    const saved=JSON.parse(localStorage.getItem(KEY)||'null');
    if(saved&&typeof saved==='object')Object.keys(DEFAULTS).forEach(k=>{if(valid(k,saved[k]))state[k]=saved[k];});
  }catch(_){}
  const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(state));}catch(_){}};

  // ---------- application des réglages au moteur ----------
  function applyEngine(s){
    // résolution de rendu
    const ratio=Math.min(window.devicePixelRatio||1,RES[s.res]);
    if(Math.abs(renderer.getPixelRatio()-ratio)>1e-3){renderer.setPixelRatio(ratio);if(typeof resize==='function')resize(true);}
    if(typeof window.BrickWorldSetRenderDistance==='function')window.BrickWorldSetRenderDistance(s.renderDistance);
    // occlusion ambiante : le niveau 0 de fxApi est « SSAO + étalonnage + bloom + FXAA », le niveau 1 retire le SSAO seul
    if(typeof fxApi!=='undefined'&&fxApi){fxApi.set(s.ssao?0:1);if(typeof perfSlow!=='undefined')perfSlow=0;}
    // lueur
    if(typeof bloomPass!=='undefined'&&bloomPass)bloomPass.enabled=s.bloom;
    // vernis brillant (terrain, bâtiments, eau)
    if(typeof setCoat==='function')setCoat(s.coat);
    // ombres : désactivées = la carte d'ombres n'est plus dessinée ni échantillonnée et sa mémoire est libérée
    if(s.shadows==='off'){
      sun.castShadow=false;
      const sh=sun.shadow;
      if(sh.map){sh.map.dispose();sh.map=null;}
      if(sh.mapPass){sh.mapPass.dispose();sh.mapPass=null;}
    }else{
      sun.castShadow=true;setShadowSize(SHADOW_SIZE[s.shadows]);renderer.shadowMap.needsUpdate=true;
    }
    // anti-aliasing : option du contexte WebGL, figée à la création du renderer. La valeur est stockée et prise en compte au prochain chargement (ou immédiatement via window.recreateRenderer() depuis la console).
    if(typeof window.__brickAA!=='undefined')window.__brickAA=s.aa===true;
    gfxEnv=s.env;gfxAuto=s.auto;
  }

  // ---------- interface ----------
  function presetOf(s){
    for(const name of Object.keys(PRESETS)){const p=PRESETS[name];if(Object.keys(p).filter(k=>k!=='renderDistance').every(k=>p[k]===s[k]))return name;}
    return 'custom';
  }
  function show(s){
    if(ui.preset)ui.preset.value=presetOf(s);
    if(ui.res)ui.res.value=s.res;
    if(ui.renderDistance)ui.renderDistance.value=String(s.renderDistance);
    if(ui.shadows)ui.shadows.value=s.shadows;
    ['ssao','bloom','coat','env','auto','aa'].forEach(k=>{if(ui[k])ui[k].checked=!!s[k];});
  }
  function set(partial){
    state={...state,...partial};
    applyEngine(state);save();show(state);
    const a=document.activeElement;   // un champ resté actif capterait les flèches / Espace / lettres destinées au jeu
    if(a&&a.matches&&a.matches('#gfxSection select,#gfxSection input'))a.blur();
  }
  // Remet l'affichage en accord avec l'état réel du moteur (la coupure automatique du SSAO peut avoir changé le niveau).
  function sync(){
    const shown={...state};
    if(typeof fxApi!=='undefined'&&fxApi)shown.ssao=fxApi.stage===0;
    show(shown);
  }

  if(ui.preset)ui.preset.onchange=()=>{const p=PRESETS[ui.preset.value];if(p)set({...p,renderDistance:state.renderDistance});};
  if(ui.res)ui.res.onchange=()=>set({res:ui.res.value});
  if(ui.renderDistance)ui.renderDistance.onchange=()=>set({renderDistance:Number(ui.renderDistance.value)});
  if(ui.shadows)ui.shadows.onchange=()=>set({shadows:ui.shadows.value});
  [['ssao','gfxSSAO'],['bloom','gfxBloom'],['coat','gfxCoat'],['env','gfxEnv'],['auto','gfxAuto'],['aa','gfxAA']].forEach(([k])=>{
    if(ui[k])ui[k].onchange=()=>set({[k]:ui[k].checked});
  });
  // Sans pile d'effets (SSAO / lueur indisponibles sur ce navigateur), ces deux options n'ont aucun effet : on les grise.
  if(typeof fxApi==='undefined'||!fxApi){if(ui.ssao)ui.ssao.disabled=true;}
  if(typeof bloomPass==='undefined'||!bloomPass){if(ui.bloom)ui.bloom.disabled=true;}

  applyEngine(state);show(state);
  window.GFX=Object.freeze({get state(){return {...state};},apply:set,sync});
})();
