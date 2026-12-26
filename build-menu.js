// ==========================================================================
// Menu de construction (panneau .side-panel du menu Personnage, onglets .char-tab, palette de briques de palette.js).
//   · Onglet Pièces : recherche, filtres par catégorie (+ « Récentes »). Plus de cartes ni de cases : chaque pièce est posée
//     directement sur le plateau à tenons, rendue avec la même caméra que le plateau, à une taille qui suit celle de la vraie pièce.
//     Les pièces sont rangées par étagères (triées par hauteur, rangées centrées, aucun trou inutile). Au survol (ou au focus clavier),
//     un halo suit la silhouette de la pièce ; la pièce choisie garde son halo. Le nom et le détail sont dans la légende du bas.
//     Échelle exacte : un tenon de la pièce = un tenon du plateau ; l'empreinte de chaque pièce est calée sur la grille de tenons.
//   · Le menu ne se ferme JAMAIS tout seul : ni au clic dans le monde (on peut poser des pièces menu ouvert), ni ailleurs.
//     On le ferme avec ✕, Échap, ou le bouton de la barre.
//   · La molette fait défiler le menu et ne zoome plus la caméra tant que le curseur est dessus.
// Tout le menu est « monté en briques » avec la méthode du menu d'inventaire (inventory.js) : vraies pièces LDraw (plaques à tenons,
// tiles lisses, lignes 1×N du cadre), même matière, même lumière, même caméra ; le texte, les vignettes et les boutons sont du HTML posé
// par-dessus, calé sur la grille de tenons. Un survol éclaircit la tuile, un clic l'enfonce. La palette de palette.js repose sur le même plateau.
// Le style est injecté ici (balise <style id="buildMenuStyle">) : aucun changement de styles.css n'est nécessaire.
// À charger APRÈS app.js. Dépend de : THREE, renderer, scene, COLORS, NAMES, BrickBuilder (previewObject), globales `color` et `ui()`.
//
// API (window.BuildMenu) : toggle(onglet) · open(onglet) · close() · refresh() · build()
// Les miniatures sont rendues une par une, cartes visibles d'abord, seulement quand le menu est ouvert ; elles sont
// refaites (cartes estompées en attendant) quand la couleur change.
// ==========================================================================
(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const panel=$('buildPanel'),pieceBtn=$('pieceBtn'),colorBtn=$('colorBtn'),typeHost=$('typeOptions'),toolsHost=$('buildToolsHost'),
        caption=$('buildCaption'),closeBtn=$('buildClose'),dot=$('buildTabDot'),bar=$('bar');
  if(!panel||!typeHost||typeof THREE==='undefined'||typeof renderer==='undefined'||!window.BrickBuilder||typeof BrickBuilder.previewObject!=='function'){
    console.warn('[Menu construction] dépendances manquantes.');return;
  }
  const body=panel.querySelector('.char-body'),
        tabs=[...panel.querySelectorAll('.char-tab')],groups=[...panel.querySelectorAll('.option-group')];
  const items=[],byId=new Map(),sections=[];   // items : { part, button, slot, img, key, failed, error, hidden, hay, home }
  let tab='parts',built=false,category='all',query='',lastSelected=null;
  const hexOf=i=>'#'+COLORS[i].toString(16).padStart(6,'0');
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));

  // ---------- préférences (pièces récentes, tailles mesurées) ----------
  const PREFS_KEY='brickworld.buildMenu',MAX_RECENT=12;
  const prefs=(()=>{try{return JSON.parse(localStorage.getItem(PREFS_KEY)||'{}')||{};}catch(_){return {};}})();
  if(!Array.isArray(prefs.recent))prefs.recent=[];
  const savePrefs=()=>{try{localStorage.setItem(PREFS_KEY,JSON.stringify(prefs));}catch(_){}};
  // Taille à l'écran de chaque pièce, en tenons (largeur, hauteur) : mesurée une fois, mémorisée, pour ranger la liste sans attendre les images.
  // Changer DIM_V si la façon de mesurer change.
  const DIM_V=3;
  if(prefs.dv!==DIM_V||!prefs.dims||typeof prefs.dims!=='object'){prefs.dims={};prefs.dv=DIM_V;}
  let saveTimer=0;const saveSoon=()=>{clearTimeout(saveTimer);saveTimer=setTimeout(savePrefs,1200);};
  function setDim(item,dim){   // vrai si la taille est nouvelle ou a changé
    if(!dim||!(dim.w>0)||!(dim.h>0)||!(dim.d>0))return false;
    const w=Math.round(dim.w*100)/100,h=Math.round(dim.h*100)/100,d=Math.round(dim.d*100)/100,old=item.dim;
    item.dim={w,h,d};prefs.dims[item.part.id]=[w,h,d];saveSoon();
    return !old||Math.abs(old.w-w)>.02||Math.abs(old.h-h)>.02||Math.abs(old.d-d)>.02;
  }


  // ---------- style : uniquement la disposition, le texte et les boutons transparents posés sur les briques 3D ----------
  // (toutes les briques, plaques, tiles et cadres sont de vraies pièces LDraw rendues par le moteur plus bas : aucun faux relief en CSS)
  // Côté de l'écran où le menu est collé : 'right' ou 'left'.
  const SIDE='right',OPP=SIDE==='right'?'left':'right',SLIDE=SIDE==='right'?'28px':'-28px',SGN=SIDE==='right'?-1:1;
  const CSS=`
#buildPanel.side-panel{position:fixed;top:0;bottom:0;${SIDE}:0;${OPP}:auto;height:auto;max-height:none;margin:0;transform:none;
  width:min(92vw,clamp(340px,32vw,580px));max-width:none;box-sizing:border-box;z-index:40;overflow:hidden;
  padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px);border:0;border-radius:0;text-align:left;
  background:#4B4F55;box-shadow:${SGN*14}px 0 36px rgba(0,0,0,.5)}
#buildPanel.side-panel:not([hidden]){display:flex;flex-direction:column;animation:bm-in .22s ease-out}
#buildPanel.side-panel>*{flex:none}
#buildPanel.side-panel>.char-body{flex:1 1 auto;min-height:0;max-height:none;overflow-y:auto;overflow-x:hidden;padding:0;margin:0;overscroll-behavior:contain;touch-action:pan-y;scrollbar-width:none}
#buildPanel .char-body::-webkit-scrollbar{display:none}
#buildPanel .option-group{margin:0;padding:0;border:0}
#buildPanel .option-group>.group-label{display:none}
#buildPanel #typeOptions{display:block;margin:0;padding:0;gap:0}
@keyframes bm-in{from{transform:translateX(${SLIDE});opacity:0}to{transform:none;opacity:1}}

/* plateaux : canvas par tranches (le rendu 3D) + calque HTML par-dessus */
.bm-board{position:relative;width:100%;background:#4B4F55;
  --bm-rest:drop-shadow(0 calc(var(--st,12px)*.14) calc(var(--st,12px)*.16) rgba(0,0,0,.5));
  --bm-halo:drop-shadow(0 0 1.5px #fff) drop-shadow(0 0 calc(var(--st,12px)*.5) rgba(242,205,55,.95)) drop-shadow(0 0 calc(var(--st,12px)*1.2) rgba(242,205,55,.5))}
.bm-head,.bm-foot{position:relative;width:100%}
.bm-cv{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.bm-chunk{position:absolute;left:0;width:100%;display:block}
.bm-lay{position:absolute;inset:0}
.bm-abs{position:absolute;box-sizing:border-box}

/* boutons : transparents, posés exactement sur la face supérieure de leur tuile ; la tuile 3D change de teinte et s'enfonce */
#buildPanel .bm-hit{position:absolute;box-sizing:border-box;margin:0;padding:0;border:0;border-radius:0;background:none;box-shadow:none;transform:none;
  color:#fff;font:inherit;cursor:pointer;display:flex;align-items:center;justify-content:center;-webkit-appearance:none;appearance:none;transition:none;
  -webkit-tap-highlight-color:transparent}
#buildPanel .bm-hit:hover,#buildPanel .bm-hit:active{background:none;transform:none;color:#fff}
#buildPanel .bm-hit:focus-visible{outline:3px solid #F2CD37;outline-offset:2px}
#buildPanel .bm-hit[hidden]{display:none}
#buildPanel .bm-hit.on,#buildPanel .bm-hit.on:hover{color:#0A3463;text-shadow:none}
#buildPanel .bm-hit .bm-in{display:flex;align-items:center;justify-content:center;gap:calc(var(--st)*.4);pointer-events:none}
#buildPanel .char-tab,#buildPanel .char-close{border-radius:50%;overflow:hidden}
#buildPanel .char-tab{font-size:calc(var(--st)*1.25);line-height:1}
#buildPanel .char-tab>*{max-width:calc(var(--st)*1.45);max-height:calc(var(--st)*1.45);flex:none}
#buildPanel .char-tab img,#buildPanel .char-tab svg{width:calc(var(--st)*1.4);height:calc(var(--st)*1.4);object-fit:contain}
#buildPanel .char-tab .tab-dot{width:calc(var(--st)*1.25);height:calc(var(--st)*1.25);border:2px solid #000;box-shadow:0 0 0 1px #fff}
#buildPanel .char-close{font-size:calc(var(--st)*1.1);font-weight:700}
#buildPanel .char-close>*{max-width:calc(var(--st)*1.4);max-height:calc(var(--st)*1.4)}

/* textes imprimés sur les tuiles */
.bm-t{position:absolute;display:flex;align-items:center;box-sizing:border-box;margin:0;overflow:hidden;white-space:nowrap;pointer-events:none;line-height:1.1;color:#fff;
  font-size:calc(var(--st)*var(--fs,1))}
.bm-hd{font-family:'Lilita One','Bree Serif',sans-serif;font-weight:400;letter-spacing:.3px;transform:skewX(-6deg);transform-origin:left center}
.bm-cat{--fs:1.75;padding-left:calc(var(--st)*1.2);color:#0A3463;text-shadow:none}
.bm-cat small{margin-left:calc(var(--st)*.6);font:600 calc(var(--st)*1.05) 'Bree Serif',serif;opacity:.75}
.bm-empty{--fs:1.2;justify-content:center;text-align:center;white-space:normal;font-family:'Bree Serif',serif;font-weight:600;color:#cfe0ff;padding:0 calc(var(--st)*1)}

/* recherche : champ posé sur une tuile sombre */
.bm-bar{position:absolute;inset:0;pointer-events:none}
.bm-bar>*{pointer-events:auto}
.bm-bar[hidden]{display:none}
.bm-search{position:absolute;box-sizing:border-box;display:flex;align-items:center;margin:0}
.bm-search svg{position:absolute;left:calc(var(--st)*.8);width:calc(var(--st)*1.1);height:calc(var(--st)*1.1);pointer-events:none;opacity:.85;color:#cfe0ff}
.bm-search input{width:100%;height:100%;box-sizing:border-box;padding:0 calc(var(--st)*2) 0 calc(var(--st)*2.5);border:0;border-radius:0;background:none;color:#fff;outline:none;
  font:600 max(12px,calc(var(--st)*1.05)) 'Bree Serif',Georgia,serif;-webkit-appearance:none;appearance:none;text-shadow:none}
.bm-search input::placeholder{color:#8fa4d8}
.bm-search input::-webkit-search-cancel-button{display:none}
.bm-clear{position:absolute;right:calc(var(--st)*.5);top:50%;translate:0 -50%;width:calc(var(--st)*1.5);height:calc(var(--st)*1.5);padding:0;border:0;background:none;color:#cfe0ff;cursor:pointer;font:700 calc(var(--st)*1)/1 sans-serif;text-shadow:none}
.bm-clear:hover{color:#fff;background:none}
.bm-clear[hidden]{display:none}
#buildPanel .bm-chip{font:600 max(10px,calc(var(--sz)*1.02))/1 'Bree Serif',Georgia,serif;white-space:nowrap}   /* 1 rangée = --sz px de haut : le texte tient sur la tuile */
.bm-chip .bm-in{line-height:1}
.bm-chip small{opacity:.7;font-size:.85em}
.bm-chip[aria-pressed="true"]{color:#0A3463;text-shadow:none}

/* pièces : posées directement sur le plateau, sans carte ni nom ; le bouton est transparent et épouse l'image de la pièce */
#buildPanel .bm-pc{display:block;padding:0;overflow:visible;border-radius:0;z-index:1}
#buildPanel .bm-pc:hover,#buildPanel .bm-pc:focus-visible,#buildPanel .bm-pc.on{z-index:3}
#buildPanel .bm-pc:focus-visible{outline:none}
.bm-pc[aria-busy="true"]{cursor:progress}
.bm-pc .bm-thumb{position:absolute;display:block;overflow:visible}   /* position et taille posées par placePiece (échelle exacte) */
.bm-thumb img{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;transform-origin:50% 62%;pointer-events:none;-webkit-user-drag:none;
  transition:transform .14s cubic-bezier(.2,.8,.3,1.25),filter .14s,opacity .2s}
.bm-pc.near .bm-thumb img{filter:var(--bm-rest)}
.bm-pc.stale .bm-thumb img{opacity:.35}
/* halo : au survol, au focus clavier, et en permanence pour la pièce choisie */
.bm-pc:hover .bm-thumb img,.bm-pc:focus-visible .bm-thumb img{filter:var(--bm-halo);transform:translateY(-4%) scale(1.08)}
.bm-pc.on .bm-thumb img{filter:var(--bm-halo);transform:scale(1.04)}
.bm-pc.on:hover .bm-thumb img{transform:translateY(-4%) scale(1.1)}
.bm-pc:active .bm-thumb img,.bm-pc.on:active .bm-thumb img{transform:translateY(2%) scale(.97);transition-duration:.05s}
/* en attendant l'image : une ombre discrète qui respire, aux dimensions de la pièce */
.bm-thumb.pending::after{content:"";position:absolute;inset:6%;border-radius:24%;background:linear-gradient(110deg,rgba(255,255,255,.05) 30%,rgba(255,255,255,.16) 50%,rgba(255,255,255,.05) 70%);background-size:220% 100%}
.bm-pc.near .bm-thumb.pending::after{animation:bm-shimmer 1.3s linear infinite}
.bm-thumb.error{display:grid;place-items:center;color:#ffd0d0;font:700 26px sans-serif}
.bm-thumb.error::before{content:"!"}
.bm-pc[hidden],.bm-cat[hidden],.bm-empty[hidden]{display:none!important}
@keyframes bm-shimmer{from{background-position:100% 0}to{background-position:-100% 0}}

/* légende au pied du menu */
#buildCaption.bm-cap{position:absolute;box-sizing:border-box;margin:0;padding:0 calc(var(--st)*1);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:calc(var(--st)*.2);
  border:0;background:none;text-align:center;overflow:hidden;min-height:0;color:#fff}
#buildCaption strong{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:400 calc(var(--st)*1.5)/1.1 'Lilita One','Bree Serif',sans-serif;color:#fff}
#buildCaption .bm-tags{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:600 calc(var(--st)*.95)/1.2 'Bree Serif',serif;color:#cfe0ff}
#buildCaption .bm-tag{display:inline}
#buildCaption .bm-tag+.bm-tag::before{content:" · ";opacity:.6}
#buildCaption .bm-hint{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:600 calc(var(--st)*.95)/1.2 'Bree Serif',serif;color:#8fa4d8;text-shadow:none}

/* onglet Couleur : la palette 3D est posée sur le plateau, à la même échelle de tenons */
#buildPanel .pal-stage{margin:0;border:0;background:none;box-shadow:none}
#buildPanel .pal-name{display:block;margin:calc(var(--st)*.5) 0 0;padding:0;background:none;border:0;box-shadow:none;text-align:center;font:600 calc(var(--st)*1.2) 'Bree Serif',serif;color:#fff;min-height:1.2em}

/* onglet Outils */
#buildToolsHost{padding:0;margin:0}
#buildPanel .library-launch{margin:0 0 var(--sz)!important}
#buildPanel .library-tools{margin:0;padding:0;border:0;background:none}
/* contenu HTML des modules (bibliothèque, assets) : plus de fond ni de bordure, la tuile 3D est dessous */
#buildPanel .bm-sk{background:none!important;border:0!important;box-shadow:none!important;border-radius:0!important;filter:none!important;transform:none!important;color:#fff;box-sizing:border-box;cursor:pointer;text-shadow:var(--outline)}
#buildPanel .bm-sk:hover,#buildPanel .bm-sk:active,#buildPanel .bm-sk:focus{background:none!important;transform:none!important;filter:none!important}
#buildPanel .bm-sk::after,#buildPanel .bm-sk::before{display:none!important}
#buildPanel .bm-sk-txt{display:flex;align-items:center;justify-content:center;text-align:center;padding:0 calc(var(--st)*.5);font-weight:600}
#buildPanel .bm-sk-on,#buildPanel .bm-sk-on *{color:#0A3463!important;text-shadow:none!important}
#buildPanel .bm-sk img,#buildPanel .bm-sk canvas,#buildPanel .bm-sk svg,#buildPanel .bm-sk [class*="preview"]{background:none!important;border:0!important;border-radius:0!important;box-shadow:none!important}
#buildToolsHost input,#buildToolsHost select,#buildToolsHost textarea,#buildAssetsHost input,#buildAssetsHost select,#buildAssetsHost textarea{background:#0A3463;color:#fff;border:0;border-radius:0;box-shadow:none}
#buildToolsHost h3,#buildToolsHost h4,#buildAssetsHost h3,#buildAssetsHost h4{color:#fff}
:is(#buildToolsHost,#buildAssetsHost) :is([class*="panel"],[class*="row"],[class*="head"]):not(.bm-sk){background:none!important;border:0!important;border-radius:0!important;box-shadow:none!important;padding-left:0!important;padding-right:0!important}
/* un tenon d'écart entre les tuiles (colonnes) et une rangée entre les lignes, comme sur le plateau des pièces */
:is(#buildToolsHost,#buildAssetsHost) :is([class*="grid"],[class*="list"],[class*="actions"]){display:grid;gap:var(--sz) var(--st)!important;padding:0!important;margin:0 0 var(--sz)!important;grid-template-columns:repeat(auto-fill,minmax(calc(var(--st)*9),1fr))}
/* barre d'actions fixe, sous les catégories : hors de la zone qui défile, visible dans tous les onglets */
#buildPanel #buildActions{display:grid;grid-template-columns:repeat(auto-fit,minmax(112px,1fr));gap:6px;box-sizing:border-box;margin:0;padding:8px 10px;background:#05131D;border-bottom:4px solid #1E5AA8;max-height:40vh;overflow-y:auto}
#buildPanel #buildActions button{position:static;box-sizing:border-box;width:auto;min-width:0;height:auto;min-height:40px;margin:0;padding:4px 6px;border:0;border-radius:4px;background:#6074A1;box-shadow:none;transform:none;color:#fff;font:400 14px/1.15 'Lilita One','Bree Serif',sans-serif;white-space:normal;text-align:center;cursor:pointer}
#buildPanel #buildActions button:hover{background:#3A82E0}
#buildPanel #buildActions button:focus-visible{outline:3px solid #F2CD37;outline-offset:1px}
#buildPanel #buildActions .bm-destroy{background:#C91A09}
#buildPanel #buildActions .bm-destroy.active{background:#F2CD37;color:#0A3463}
#buildPanel #buildActions .bm-mirror{background:#1E5AA8;color:#fff}
#buildActions p{grid-column:1/-1;order:1;margin:0;color:#cfe0ff;font:600 12px/1.35 'Bree Serif',serif}
#buildActions p:empty,#buildActions p[hidden]{display:none}
/* la barre n'existe que dans les catégories Outils et Assets du monde ; chacune n'y montre que ses boutons */
#buildPanel #buildActions:not([data-tab="tools"]):not([data-tab="assets"]),
#buildPanel #buildActions[data-tab="tools"] button.for-assets,
#buildPanel #buildActions[data-tab="assets"] button.for-tools{display:none}
/* cartes : les trois boutons remplissent toute la tranche du bas, à parts égales */
#buildPanel :is(#buildToolsHost,#buildAssetsHost) .lib-actions{display:flex!important;gap:0!important;width:100%;margin:0!important;padding:0!important}
#buildPanel :is(#buildToolsHost,#buildAssetsHost) .lib-actions>.lib-btn{position:static;flex:1 1 0;box-sizing:border-box;width:auto;min-width:0;height:40px;margin:0;padding:0;border:0;border-left:2px solid #05131D;border-radius:0;background:#6074A1;box-shadow:none;transform:none;color:#fff;text-shadow:none}
#buildPanel :is(#buildToolsHost,#buildAssetsHost) .lib-actions>.lib-btn:first-child{border-left:0}
#buildPanel :is(#buildToolsHost,#buildAssetsHost) .lib-actions>.lib-btn.use{background:#1E5AA8}
#buildPanel :is(#buildToolsHost,#buildAssetsHost) .lib-actions>.lib-btn:hover{background:#3A82E0}
#buildPanel :is(#buildToolsHost,#buildAssetsHost) .lib-actions>.lib-btn.del:hover{background:#C91A09}
@media (prefers-reduced-motion:reduce){#buildPanel.side-panel:not([hidden]){animation:none}.bm-pc.near .bm-thumb.pending::after{animation:none}.bm-thumb img{transition:none}}
`;
  if(!$('buildMenuStyle')){const s=document.createElement('style');s.id='buildMenuStyle';s.textContent=CSS;document.head.appendChild(s);}

  const el=(tag,cls,parent)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(parent)parent.appendChild(n);return n;};

  // ==========================================================================
  //  PLATEAUX EN BRIQUES : exactement la méthode du menu d'inventaire (inventory.js)
  //  · vraies pièces LDraw : plaques à tenons (sol, plateaux), tiles lisses (boutons, cartes), lignes 1×N (cadre) ;
  //  · même matière (plastique satiné sans vernis), même lumière, même caméra orthographique légèrement inclinée ;
  //  · rendu hors écran → canvas 2D (cible linéaire → sRGB), comme les icônes ;
  //  · le texte, les icônes, les champs et les vrais boutons sont du HTML posé par-dessus, calé sur la grille de tenons.
  //  Comme la liste est longue et défile, le plateau est rendu par tranches (« chunks ») de 512 px, seulement près de l'écran ;
  //  un survol ou un clic ne redessine que la carte concernée.
  // ==========================================================================
  const PH=.4,TILT=.5,SIN=Math.sin(TILT),COS=Math.cos(TILT),YMAX=1.5,DIP_DEPTH=.15,CHUNK=512;
  const COL={floor:0x4B4F55,mid:0x6074A1,edge:0x1E5AA8,edgeTop:0x3A82E0,panel:0x0A3463,tray:0x05131D,slotEmpty:0x1B3158,
    light:0x9FC3E9,red:0xC91A09,yellow:0xF2CD37,green:0x237841,grey:0x6C6E68,orange:0xFE8A18,ink:'#0A3463'};
  const lighten=(c,t)=>{const f=v=>Math.round(v+(255-v)*t);return(f(c>>16&255)<<16)|(f(c>>8&255)<<8)|f(c&255);};
  // Références LDraw officielles (mêmes que l'inventaire). a × b = empreinte en tenons, a ≥ b, grand côté sur x.
  const PLATE=[['41539',8,8],['3033',10,6],['3036',8,6],['3958',6,6],['3030',10,4],['3035',8,4],['3032',6,4],['3031',4,4],['3034',8,2],['3795',6,2],['3020',4,2],
    ['3021',3,2],['3022',2,2],['4477',10,1],['3460',8,1],['3666',6,1],['3710',4,1],['3623',3,1],['3023',2,1],['3024',1,1]]
    .map(([f,a,b])=>({f,a,b,round:false,stud:true}));
  const TILE=[['69729',6,2],['87079',4,2],['26603',3,2],['3068b',2,2],['4162',8,1],['6636',6,1],['2431',4,1],['63864',3,1],['3069b',2,1],['3070b',1,1]]
    .map(([f,a,b])=>({f,a,b,round:false,stud:false}));
  const pick=(list,files)=>files.map(f=>list.find(p=>p.f===f)).filter(Boolean);
  const R_TILE_2={f:'14769',a:2,b:2,round:true,stud:false};   // tile ronde 2×2 (même pièce que l'inventaire)
  const S_FLOOR=pick(PLATE,['3033','3036','3035','3032','3031','3034','3795','3020','3022','4477','3460','3710','3623','3023','3024']);
  const S_TILE=pick(TILE,['69729','87079','26603','3068b','4162','6636','2431','63864','3069b','3070b']);
  const S_LINE_PL=pick(PLATE,['4477','3460','3666','3710','3623','3023','3024']);   // plates 1×N (cadre)
  const S_LINE_TI=pick(TILE,['4162','6636','2431','63864','3069b','3070b']);       // tiles lisses 1×N (dessus du cadre)
  const ALL_DEFS=Array.from(new Set([...S_FLOOR,...S_TILE,...S_LINE_PL,...S_LINE_TI,R_TILE_2]));

  // Remplit un rectangle avec de grosses pièces, sans trou ni chevauchement (copie de tiler() de l'inventaire).
  function tileOnce(rect,set,vert){
    const{x,z,w,d}=rect,occ=new Uint8Array(w*d),out=[];
    for(let j=0;j<d;j++)for(let i=0;i<w;i++){
      if(occ[j*w+i])continue;
      let done=false;
      for(const def of set){
        let dims=def.a===def.b?[[def.a,def.b]]:[[def.a,def.b],[def.b,def.a]];
        if(vert&&dims.length>1)dims=dims.reverse();
        for(const[pw,pd]of dims){
          if(i+pw>w||j+pd>d)continue;
          let ok=true;
          for(let q=0;q<pd&&ok;q++)for(let p=0;p<pw;p++)if(occ[(j+q)*w+i+p]){ok=false;break;}
          if(!ok)continue;
          for(let q=0;q<pd;q++)for(let p=0;p<pw;p++)occ[(j+q)*w+i+p]=1;
          out.push({def,x:x+i,z:z+j,w:pw,d:pd});done=true;break;
        }
        if(done)break;
      }
      if(!done)occ[j*w+i]=1;
    }
    return out;
  }
  function tiler(rect,set){
    let best=null;const tries=Math.min(6,set.length);
    for(let k=0;k<tries;k++){
      const order=[set[k]].concat(set.filter((_,i)=>i!==k));
      for(const vert of[false,true]){const r=tileOnce(rect,order,vert);if(!best||r.length<best.length)best=r;}
    }
    return best||[];
  }
  // Les pavages ne dépendent que de la taille : on les calcule une fois (toutes les cartes de même taille partagent le même).
  const patCache=new Map();
  function pattern(set,w,d){
    const key=(set.key||(set.key=set.map(s=>s.f).join(',')))+'|'+w+'x'+d;let p=patCache.get(key);
    if(!p){if(patCache.size>400)patCache.clear();p=tiler({x:0,z:0,w,d},set);patCache.set(key,p);}
    return p;
  }
  // Plan d'un plateau (données pures). lvl = hauteur du dessus de la pièce, en plates.
  function Plan(){
    const pls=[],elems=[];
    const put=(def,x,z,w,d,lvl,color,e,dyn)=>{const p={def,x,z,w,d,lvl,color,dyn:!!dyn,obj:null,e:e||null};pls.push(p);if(e)e.parts.push(p);return p;};
    const fill=(r,set,lvl,color,e,dyn)=>{if(r.w<=0||r.d<=0)return;for(const t of pattern(set,r.w,r.d))put(t.def,r.x+t.x,r.z+t.z,t.w,t.d,lvl,color,e,dyn);};
    const floor=(BW,BD)=>{for(let z=0;z<BD;z+=12)fill({x:0,z,w:BW,d:Math.min(12,BD-z)},S_FLOOR,1,COL.floor);};
    const elem=(rect,props)=>{const e=Object.assign({rect,parts:[],cur:-1,dip:0,dv:0,dt:0,hover:false,pressed:false,topLvl:3,nodes:[],board:null,col:()=>COL.mid},props);elems.push(e);return e;};
    // cadre bleu : plates bleues dessous, tiles lisses bleu clair dessus (les joints se croisent, comme dans l'inventaire)
    const frame=(BW,BD,o)=>{
      const L=o.left?1:0,T=o.top?1:0,Bt=o.bottom?1:0;
      if(o.top)fill({x:0,z:0,w:BW,d:1},S_LINE_PL,2,COL.edge);
      if(o.bottom)fill({x:0,z:BD-1,w:BW,d:1},S_LINE_PL,2,COL.edge);
      if(o.left)fill({x:0,z:T,w:1,d:BD-T-Bt},S_LINE_PL,2,COL.edge);
      if(o.left)fill({x:0,z:0,w:1,d:BD},S_LINE_TI,3,COL.edgeTop);
      if(o.top)fill({x:L,z:0,w:BW-L,d:1},S_LINE_TI,3,COL.edgeTop);
      if(o.bottom)fill({x:L,z:BD-1,w:BW-L,d:1},S_LINE_TI,3,COL.edgeTop);
    };
    // bouton : socle sombre (plate) + tile qui change de teinte et s'enfonce
    const button=(r,e,color)=>{fill(r,S_TILE,2,COL.panel,e);fill(r,S_TILE,3,color,e,true);e.topLvl=3;};
    // bouton rond : tile ronde 2×2 sur son socle rond
    const roundButton=(r,e,color)=>{put(R_TILE_2,r.x,r.z,2,2,2,COL.panel,e);put(R_TILE_2,r.x,r.z,2,2,3,color,e,true);e.topLvl=3;};
    return{pls,elems,put,fill,floor,elem,frame,button,roundButton};
  }

  // ---------- pièces : vrai LDraw, sinon pièce de secours aux mêmes dimensions ----------
  const PART_DIRS=(window.InventoryConfig&&window.InventoryConfig.partDirs)||['assets/items/','assets/ldraw/official/parts/','assets/tiles/','assets/heads/'];
  const PART_LIB=(window.InventoryConfig&&window.InventoryConfig.library)||'official';
  const wraps=new Map(),protos=new Map();
  function loadLDraw(file){
    if(wraps.has(file))return wraps.get(file);
    const p=(async()=>{
      if(typeof loadDatModel!=='function'||typeof LDRAW_SCALE==='undefined')return null;
      for(const dir of PART_DIRS){
        try{
          const m=await loadDatModel({url:dir+file,file,library:PART_LIB});
          if(!m)continue;
          let meshes=0;m.traverse(n=>{if(n.isMesh)meshes++;});
          if(!meshes)continue;
          const inner=m.clone(true);inner.rotation.x=Math.PI;inner.scale.setScalar(LDRAW_SCALE);   // même convention que wheel.js
          const wrap=new THREE.Group();wrap.add(inner);return wrap;
        }catch(_){/* dossier suivant */}
      }
      console.warn('[Menu construction] pièce introuvable :',file);
      return null;
    })();
    wraps.set(file,p);
    return p;
  }
  // Matière du plateau : plastique satiné SANS vernis (le vernis des icônes reflète le ciel et « laiterait » les grandes surfaces vues de dessus).
  const BOARD_LIGHT={hemi:.5,sun:.8,env:.2,rough:.42};
  const boardMats=new Map();
  function boardMat(color){
    let m=boardMats.get(color);if(m)return m;
    m=new THREE.MeshStandardMaterial({color:(typeof lin==='function'?lin(color):new THREE.Color(color)),roughness:BOARD_LIGHT.rough,metalness:0,envMapIntensity:BOARD_LIGHT.env});
    boardMats.set(color,m);return m;
  }
  function paintObj(o,color){
    const m=boardMat(color);
    o.traverse(n=>{
      if(n.isMesh){n.material=m;n.castShadow=false;n.receiveShadow=false;}
      else if(n.isLine||n.isLineSegments||n.isPoints)n.visible=false;   // traits de contour LDraw : ils crénelaient les tenons
    });
  }
  function fallbackPart(def){
    const g=new THREE.Group(),mat=boardMat(0xffffff);
    const add=(geo,x,y,z)=>{const m=new THREE.Mesh(geo,mat);m.position.set(x,y,z);g.add(m);};
    add(new THREE.BoxGeometry(def.a-.02,PH,def.b-.02),0,-PH/2,0);
    if(def.stud){const sg=new THREE.CylinderGeometry(.3,.3,.2,16);for(let i=0;i<def.a;i++)for(let j=0;j<def.b;j++)add(sg,i-(def.a-1)/2,.1,j-(def.b-1)/2);}
    g.userData.fallback=true;return g;
  }
  let protosReady=false,protoTries=0;
  function loadProtos(){
    return Promise.all(ALL_DEFS.map(async def=>{
      const w=await loadLDraw(def.f+'.dat');
      if(w){const g=new THREE.Group(),c=w.clone(true);c.scale.setScalar(1/(20*LDRAW_SCALE));g.add(c);protos.set(def.f,g);}   // 20 LDU = 1 tenon
      else protos.set(def.f,fallbackPart(def));
    })).then(()=>{
      protosReady=true;
      // chargeur de pièces pas encore prêt (pièces de secours) : on retente un peu plus tard
      if(ALL_DEFS.some(d=>protos.get(d.f).userData.fallback)&&protoTries<3){
        protoTries++;protosReady=false;setTimeout(()=>{wraps.clear();protos.clear();boards.forEach(b=>b.dropObjects());loadProtos();},4000);
      }
      boards.forEach(b=>b.pump());
    });
  }

  // ---------- scène, caméra et rendu (hors écran → canvas 2D) ----------
  const bscene=new THREE.Scene();
  bscene.add(new THREE.HemisphereLight(0xffffff,0x8899aa,BOARD_LIGHT.hemi));
  {const sun=new THREE.DirectionalLight(0xfff4e0,BOARD_LIGHT.sun);sun.position.set(-1.6,3,1.8);bscene.add(sun);}
  const bcam=new THREE.OrthographicCamera(-1,1,1,-1,1,400),bhold=new THREE.Color(),kits=new Map();
  function kitFor(rw,rh){
    const key=rw+'x'+rh;let k=kits.get(key);
    if(k){kits.delete(key);kits.set(key,k);return k;}
    let rt;
    try{rt=new THREE.WebGLRenderTarget(rw,rh,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat,samples:4});}
    catch(_){rt=new THREE.WebGLRenderTarget(rw,rh,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});}
    const big=document.createElement('canvas');big.width=rw;big.height=rh;const bg=big.getContext('2d');
    k={rt,big,bg,img:bg.createImageData(rw,rh),buf:new Uint8Array(rw*rh*4)};kits.set(key,k);
    if(kits.size>6){const first=kits.keys().next().value;kits.get(first).rt.dispose();kits.delete(first);}
    return k;
  }
  // Rend la zone [x0,x1]×[y0,y1] (px CSS, repère du plateau). Projection : y_écran = ((YMAX − hauteur)·sinT + z·cosT) · st.
  // La caméra est simplement décalée le long de z pour viser la zone : chaque tranche est exactement ce que verrait le plateau entier.
  function renderRegion(B,x0,y0,x1,y1){
    const w=x1-x0,h=y1-y0,rw=Math.max(2,Math.round(w*B.pr*B.ss)),rh=Math.max(2,Math.round(h*B.pr*B.ss));
    const k=kitFor(rw,rh),st=B.st,cx=B.BW/2;
    const zc=(((y0+y1)/2)/st-YMAX*SIN)/COS,vo=YMAX*SIN+zc*COS;
    bcam.left=x0/st-cx;bcam.right=x1/st-cx;bcam.top=vo-y0/st;bcam.bottom=vo-y1/st;
    bcam.position.set(cx,90*COS,zc+90*SIN);bcam.up.set(0,1,0);bcam.lookAt(cx,0,zc);bcam.updateProjectionMatrix();bcam.updateMatrixWorld(true);
    boards.forEach(b=>{b.root.visible=b===B;});
    if(scene&&scene.environment)bscene.environment=scene.environment;
    const prevT=renderer.getRenderTarget(),prevA=renderer.getClearAlpha();renderer.getClearColor(bhold);
    try{
      renderer.setRenderTarget(k.rt);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(bscene,bcam);
      renderer.readRenderTargetPixels(k.rt,0,0,rw,rh,k.buf);
      const d=k.buf,o=k.img.data,W4=rw*4;
      for(let y=0;y<rh;y++){const a=(rh-1-y)*W4,b=y*W4;
        for(let x=0;x<W4;x+=4){o[b+x]=toSRGB[d[a+x]];o[b+x+1]=toSRGB[d[a+x+1]];o[b+x+2]=toSRGB[d[a+x+2]];o[b+x+3]=d[a+x+3];}}
      k.bg.putImageData(k.img,0,0);
    }catch(e){console.warn('[Menu construction] rendu du plateau impossible :',e&&e.message||e);}
    finally{renderer.setRenderTarget(prevT);renderer.setClearColor(bhold,prevA);}
    return k.big;
  }
  const boards=[];
  const panelOpen=()=>!panel.hidden;

  // ---------- un plateau : canvas par tranches + calque HTML ----------
  function createBoard(host,opts){
    const view=opts&&opts.view;
    const B={host,BW:0,BD:0,W:0,H:0,st:12,pr:1,ss:1,pls:[],elems:[],root:new THREE.Group(),chunks:[],dirty:new Map(),raf:0,draf:0};
    B.root.visible=false;bscene.add(B.root);
    host.classList.add('bm-board');
    B.cv=el('div','bm-cv',host);B.lay=el('div','bm-lay',host);
    B.geometry=(BW,W)=>{
      B.BW=BW;B.W=W;B.st=W/BW;B.pr=Math.max(1,Math.min(2,Math.round(window.devicePixelRatio||1)));B.ss=B.pr>=2?1:2;
      host.style.setProperty('--st',B.st+'px');host.style.setProperty('--sz',(B.st*COS)+'px');
    };
    // rectangle du plateau (tenons) → px CSS dans le repère du plateau, à la hauteur y du dessus de la pièce
    B.rect=(r,y)=>({l:r.x*B.st,t:((YMAX-y)*SIN+r.z*COS)*B.st,w:r.w*B.st,h:r.d*COS*B.st});
    B.place=(n,r,y)=>{const p=B.rect(r,y);n.style.left=p.l+'px';n.style.top=p.t+'px';n.style.width=p.w+'px';n.style.height=p.h+'px';};
    B.heightFor=BD=>Math.ceil((BD*COS+YMAX*SIN)*B.st);
    B.dropObjects=()=>{for(const p of B.pls)if(p.obj){B.root.remove(p.obj);p.obj=null;}B.chunks.forEach(c=>{c.state=0;});};
    B.setPlan=(plan,BD)=>{
      B.dropObjects();
      B.pls=plan.pls;B.elems=plan.elems;B.BD=BD;B.H=B.heightFor(BD);
      plan.elems.forEach(e=>{e.board=B;});
      host.style.height=B.H+'px';
      const n=Math.max(1,Math.ceil(B.H/CHUNK));
      while(B.chunks.length<n){const c=document.createElement('canvas');c.className='bm-chunk';B.cv.appendChild(c);B.chunks.push({cv:c,state:0,top:0,h:0});}
      while(B.chunks.length>n){B.chunks.pop().cv.remove();}
      B.chunks.forEach((c,i)=>{c.top=i*CHUNK;c.h=Math.min(CHUNK,B.H-c.top);c.state=0;c.cv.style.top=c.top+'px';c.cv.style.height=c.h+'px';});
      B.pump();
    };
    B.live=()=>protosReady&&panelOpen()&&B.W>0&&B.pls.length&&host.offsetParent!==null;
    // objets 3D créés seulement près de la zone dessinée (une liste de plusieurs centaines de cartes = des milliers de pièces)
    B.sync=(y0,y1)=>{
      for(const p of B.pls){
        const a=((YMAX-p.lvl*PH-.2)*SIN+p.z*COS)*B.st,b=((YMAX-(p.lvl-1)*PH)*SIN+(p.z+p.d)*COS)*B.st,inn=b>=y0&&a<=y1;
        if(inn&&!p.obj){
          const proto=protos.get(p.def.f);if(!proto)continue;
          const o=proto.clone(true),turn=!p.def.round&&p.def.a!==p.def.b&&p.w!==p.def.a;   // grand côté sur x, sauf si l'emplacement est tourné
          o.position.set(p.x+p.w/2,p.lvl*PH-(p.dyn&&p.e?p.e.dip*DIP_DEPTH:0),p.z+p.d/2);
          if(turn)o.rotation.y=Math.PI/2;
          paintObj(o,p.color);o.matrixAutoUpdate=false;o.updateMatrix();
          p.obj=o;B.root.add(o);
        }else if(!inn&&p.obj&&(b<y0-CHUNK*2||a>y1+CHUNK*2)){B.root.remove(p.obj);p.obj=null;}
      }
    };
    B.renderChunk=c=>{
      B.sync(c.top-CHUNK,c.top+c.h+CHUNK);
      const img=renderRegion(B,0,c.top,B.W,c.top+c.h),pw=Math.round(B.W*B.pr),ph=Math.round(c.h*B.pr);
      if(c.cv.width!==pw||c.cv.height!==ph){c.cv.width=pw;c.cv.height=ph;}
      const g=c.cv.getContext('2d');g.clearRect(0,0,pw,ph);g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';
      g.drawImage(img,0,0,img.width,img.height,0,0,pw,ph);c.state=1;
    };
    B.pump=()=>{if(B.raf)return;B.raf=requestAnimationFrame(()=>{B.raf=0;B.step();});};
    B.step=()=>{
      if(!B.live())return;
      const v=view?view():{t:0,b:B.H},mid=(v.t+v.b)/2;let best=null,bd=1e9;
      for(const c of B.chunks){
        const dist=Math.abs(c.top+c.h/2-mid),far=c.top+c.h<v.t-CHUNK*.75||c.top>v.b+CHUNK*.75;
        if(far){if(c.state&&dist>CHUNK*3){c.cv.width=c.cv.height=0;c.state=0;}continue;}
        if(c.state===0&&dist<bd){bd=dist;best=c;}
      }
      if(best){B.renderChunk(best);B.pump();}   // une tranche par image : le défilement reste fluide
    };
    // un élément change de teinte ou s'enfonce : on ne redessine que sa zone
    B.touch=e=>{B.dirty.set(e,1);if(!B.draf)B.draf=requestAnimationFrame(()=>{B.draf=0;B.flush();});};
    B.region=e=>{
      const r=e.rect,st=B.st,top=e.topLvl*PH;
      const x0=Math.max(0,Math.floor(r.x*st)-5),x1=Math.min(B.W,Math.ceil((r.x+r.w)*st)+5);
      const y0=Math.max(0,Math.floor(((YMAX-top-.25)*SIN+r.z*COS)*st)-5),y1=Math.min(B.H,Math.ceil(((YMAX-(top-2*PH))*SIN+(r.z+r.d)*COS)*st)+5);
      return{x0,y0,x1,y1};
    };
    B.flush=()=>{
      if(!B.live()){B.dirty.clear();return;}
      const regs=[];for(const e of B.dirty.keys())regs.push(B.region(e));B.dirty.clear();
      for(const r of regs){
        if(r.x1-r.x0<2||r.y1-r.y0<2)continue;
        const hit=B.chunks.filter(c=>c.state===1&&c.top<r.y1&&c.top+c.h>r.y0);if(!hit.length)continue;
        B.sync(r.y0-CHUNK,r.y1+CHUNK);
        const img=renderRegion(B,r.x0,r.y0,r.x1,r.y1),pr=B.pr;
        for(const c of hit){
          const g=c.cv.getContext('2d'),dx=r.x0*pr,dy=(r.y0-c.top)*pr,dw=(r.x1-r.x0)*pr,dh=(r.y1-r.y0)*pr;
          g.save();g.beginPath();g.rect(0,0,c.cv.width,c.cv.height);g.clip();
          g.clearRect(dx,dy,dw,dh);g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';g.drawImage(img,0,0,img.width,img.height,dx,dy,dw,dh);g.restore();
        }
      }
    };
    boards.push(B);return B;
  }

  // ---------- état visuel des éléments : même couleur, plus claire au survol et au clic ; les tuiles s'enfoncent ----------
  const REDUCED=!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
  const DIP_K=900,DIP_C=34,animSet=new Set();let animRaf=0,animLast=0;
  function setColor(e,c){
    if(e.cur===c)return false;e.cur=c;
    for(const p of e.parts)if(p.dyn){p.color=c;if(p.obj)paintObj(p.obj,c);}
    return true;
  }
  function paintElem(e){
    let c=e.col();c=e.pressed?lighten(c,.46):e.hover?lighten(c,.28):c;
    if(setColor(e,c)&&e.board)e.board.touch(e);
  }
  function applyDip(e){
    const d=Math.abs(e.dip)<.001?0:e.dip,B=e.board;if(!B)return;
    for(const p of e.parts)if(p.dyn&&p.obj){p.obj.position.y=p.lvl*PH-d*DIP_DEPTH;p.obj.updateMatrix();}
    const px=d*DIP_DEPTH*SIN*B.st;
    for(const n of e.nodes){n.style.translate=d?'0 '+px.toFixed(2)+'px':'';n.style.scale=d?String((1-.06*d).toFixed(4)):'';}
    B.touch(e);
  }
  function animTick(now){
    animRaf=0;const dt=Math.min(.034,Math.max(.001,(now-animLast)/1000));animLast=now;
    for(const e of Array.from(animSet)){
      e.dv+=(-DIP_K*(e.dip-e.dt)-DIP_C*e.dv)*dt;e.dip+=e.dv*dt;
      if(Math.abs(e.dip-e.dt)<.004&&Math.abs(e.dv)<.05){e.dip=e.dt;e.dv=0;animSet.delete(e);}
      applyDip(e);
    }
    if(animSet.size)animRaf=requestAnimationFrame(animTick);
  }
  function setPressed(e,on){
    e.pressed=on;e.dt=on?1:0;paintElem(e);
    if(REDUCED||!e.board){e.dip=e.dt;e.dv=0;applyDip(e);return;}
    animSet.add(e);if(!animRaf){animLast=performance.now();animRaf=requestAnimationFrame(animTick);}
  }
  // branche un nœud HTML (bouton transparent posé sur la tuile) à son élément 3D courant (node.__bmEl, remplacé à chaque mise en page)
  function bindNode(node){
    const E=()=>node.__bmEl;
    node.addEventListener('pointerenter',()=>{const e=E();if(e){e.hover=true;paintElem(e);}});
    node.addEventListener('pointerleave',()=>{const e=E();if(e){e.hover=false;if(e.pressed)setPressed(e,false);else paintElem(e);}});
    node.addEventListener('pointerdown',()=>{const e=E();if(e&&!node.disabled)setPressed(e,true);});
    for(const t of['pointerup','pointercancel'])node.addEventListener(t,()=>{const e=E();if(e&&e.pressed)setPressed(e,false);});
    node.addEventListener('focus',()=>{const e=E();if(e){e.hover=true;paintElem(e);}});
    node.addEventListener('blur',()=>{const e=E();if(e){e.hover=false;paintElem(e);}});
  }
  function attach(node,e,B,y){   // nœud ↔ élément : position, enfoncement, état
    node.__bmEl=e;e.node=node;
    e.nodes=node.querySelectorAll(':scope>.bm-in').length?[...node.querySelectorAll(':scope>.bm-in')]:(node.children.length?[...node.children]:[node]);
    B.place(node,e.rect,y===undefined?e.topLvl*PH:y);
    for(const n of e.nodes){n.style.translate='';n.style.scale='';}
    e.hover=node.matches(':hover');
    paintElem(e);
  }

  // ---------- rendu des miniatures (même méthode que tiles.js : cible hors écran, linéaire → sRGB) ----------
  const toSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;toSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  const hold=new THREE.Color();
  let stage=null,cam=null;
  function ensureStage(){
    if(stage)return;
    stage=new THREE.Scene();stage.environment=scene.environment;
    stage.add(new THREE.HemisphereLight(0xffffff,0x8899aa,.8));
    const sun=new THREE.DirectionalLight(0xfff4e0,1.6);sun.position.set(-1.5,3,2.5);stage.add(sun);
    // Caméra orthographique inclinée comme celle du plateau (même angle, même projection) : la pièce a exactement la perspective des tenons sous elle.
    cam=new THREE.OrthographicCamera(-1,1,1,-1,.001,10);
  }
  // Échelle : DENS_MAX texels par tenon (moins pour les très grandes pièces, l'image ne dépasse jamais ~500 px). L'image est affichée à
  // (texels / densité) tenons, donc exactement à l'échelle du plateau. Les images carrées de rendu ont une taille parmi SNAP_SIZES.
  const DENS_MAX=40,DENS_BUDGET=496,SNAP_SIZES=[64,128,256,512];
  const densFor=(w,h)=>Math.max(6,Math.min(DENS_MAX,DENS_BUDGET/(Math.max(w,h)+.2)));
  const cropPx=(w,h)=>{const d=densFor(w,h);return{d,cw:Math.round(w*d)+2,ch:Math.round(h*d)+2};};   // image découpée : emprise + 1 px de bord
  const sprKits=new Map();
  function snapKit(S){
    let k=sprKits.get(S);if(k)return k;
    const opts={minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat};let target;
    try{target=new THREE.WebGLRenderTarget(S,S,Object.assign({samples:4},opts));}   // bords lissés
    catch(_){target=new THREE.WebGLRenderTarget(S,S,opts);}
    const canvas=document.createElement('canvas');canvas.width=canvas.height=S;const ctx=canvas.getContext('2d');
    k={target,canvas,ctx,img:ctx.createImageData(S,S),buf:new Uint8Array(S*S*4)};sprKits.set(S,k);return k;
  }
  // Cadrage au plus près : on projette les sommets réels de la pièce sur le plan de la caméra, on recentre sur leur emprise
  // et on recule juste assez pour que le plus excentré tienne dans le champ. (Avant : sphère englobante → pièces longues minuscules.)
  // pts : x,y,z successifs relatifs à un pivot ; r, u, b : axes droite / haut / vers la caméra (tableaux de 3).
  function fitView(pts,r,u,b,tan){
    const n=pts.length/3,px=new Float32Array(n),py=new Float32Array(n),pz=new Float32Array(n);
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    for(let i=0;i<n;i++){
      const x=pts[3*i],y=pts[3*i+1],z=pts[3*i+2];
      const a=x*r[0]+y*r[1]+z*r[2],c=x*u[0]+y*u[1]+z*u[2];
      px[i]=a;py[i]=c;pz[i]=x*b[0]+y*b[1]+z*b[2];
      if(a<x0)x0=a;if(a>x1)x1=a;if(c<y0)y0=c;if(c>y1)y1=c;
    }
    const cx=(x0+x1)/2,cy=(y0+y1)/2;let need=0;
    for(let i=0;i<n;i++)need=Math.max(need,pz[i]+Math.max(Math.abs(px[i]-cx),Math.abs(py[i]-cy))/tan);
    return {cx,cy,distance:need};
  }
  // ----- pièces vues comme le plateau : orientation, mesure, rendu -----
  // Axes de la caméra du plateau : droite = x ; haut écran = (0, sin, −cos) ; vers la caméra = (0, cos, sin).
  // Une pièce est tournée (0 ou 90° autour de y) pour que son grand côté soit sur x, comme les plaques du plateau.
  const unit=()=>(typeof LDRAW_SCALE==='number'&&LDRAW_SCALE>0)?20*LDRAW_SCALE:1;   // 1 tenon = 20 LDU, à l'échelle du monde
  function orient(object){
    object.rotation.set(0,0,0);object.updateMatrixWorld(true);
    const s=new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());
    object.rotation.set(0,s.z>s.x*1.08?Math.PI/2:0,0);object.updateMatrixWorld(true);
  }
  function gather(object){
    const pts=[],v=new THREE.Vector3();
    object.traverse(node=>{
      const a=node.isMesh&&node.geometry&&node.geometry.attributes.position;if(!a)return;
      const step=Math.max(1,Math.ceil(a.count/8000));   // grosses pièces : un sommet sur step suffit
      for(let i=0;i<a.count;i+=step){v.fromBufferAttribute(a,i).applyMatrix4(node.matrixWorld);pts.push(v.x,v.y,v.z);}
    });
    return pts;
  }
  function extentsOf(pts){
    const n=pts.length/3;if(!n)return null;
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity,z0=Infinity,z1=-Infinity,r0=Infinity,r1=-Infinity;
    for(let i=0;i<n;i++){
      const x=pts[3*i],y=pts[3*i+1],z=pts[3*i+2],c=y*SIN-z*COS,b=y*COS+z*SIN;
      if(x<x0)x0=x;if(x>x1)x1=x;if(c<y0)y0=c;if(c>y1)y1=c;if(b<z0)z0=b;if(b>z1)z1=b;if(z<r0)r0=z;if(z>r1)r1=z;
    }
    return{x0,x1,y0,y1,z0,z1,r0,r1};   // x, hauteur écran y, profondeur de caméra z ; r = profondeur de l'empreinte (axe z du monde)
  }
    // Taille à l'écran de la pièce (en tenons), sans la rendre : sert à ranger la liste avant que les images existent.
function measureObject(object){
    orient(object);const e=extentsOf(gather(object));if(!e)return null;
    const u=unit();return{w:(e.x1-e.x0)/u,h:(e.y1-e.y0)/u,d:(e.r1-e.r0)/u};   // largeur, hauteur à l'écran, profondeur de l'empreinte (tenons)
  }
    const cropCv=document.createElement('canvas'),cropCtx=cropCv.getContext('2d');
function snapshot(object){
    ensureStage();
    orient(object);
    const e=extentsOf(gather(object));if(!e)throw new Error('pièce vide');
    const u=unit(),sw=(e.x1-e.x0)/u,sh=(e.y1-e.y0)/u,cp=cropPx(sw,sh),dens=cp.d;
    const S=SNAP_SIZES.find(v=>v>=Math.max(cp.cw,cp.ch)+2)||512,kit=snapKit(S),target=kit.target;
    stage.add(object);object.updateMatrixWorld(true);
    const half=S/(2*dens)*u;   // demi-côté du cadre, en unités du monde : S texels = S/dens tenons
    const dz=(e.z1-e.z0)/2+1e-6,a=(e.x0+e.x1)/2,c=(e.y0+e.y1)/2,b=(e.z0+e.z1)/2;
    const pivot=new THREE.Vector3(a,c*SIN+b*COS,-c*COS+b*SIN),dist=dz*3+half;
    cam.position.copy(pivot).addScaledVector(new THREE.Vector3(0,COS,SIN),dist);cam.up.set(0,1,0);cam.lookAt(pivot);
    cam.left=-half;cam.right=half;cam.top=half;cam.bottom=-half;cam.near=Math.max(1e-5,dist-dz*1.5);cam.far=dist+dz*1.5;
    cam.updateProjectionMatrix();cam.updateMatrixWorld(true);
    let pending=null;
    const prevTarget=renderer.getRenderTarget(),prevAlpha=renderer.getClearAlpha();renderer.getClearColor(hold);
    try{
      renderer.setRenderTarget(target);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(stage,cam);
      renderer.readRenderTargetPixels(target,0,0,S,S,kit.buf);
      const data=kit.buf,out=kit.img.data;let any=false;
      for(let y=0;y<S;y++){
        const s0=(S-1-y)*S*4,t=y*S*4;
        for(let x=0;x<S;x++){
          const i=s0+x*4,o=t+x*4,al=data[i+3];
          if(!al){out[o]=out[o+1]=out[o+2]=out[o+3]=0;continue;}
          any=true;
          const k=al<255?255/al:1;   // bords lissés (MSAA) : couleurs prémultipliées par la couverture, on les rétablit pour éviter un liseré sombre
          out[o]=toSRGB[Math.min(255,(data[i]*k+.5)|0)];out[o+1]=toSRGB[Math.min(255,(data[i+1]*k+.5)|0)];out[o+2]=toSRGB[Math.min(255,(data[i+2]*k+.5)|0)];out[o+3]=al;
        }
      }
      if(!any)throw new Error('vignette vide');
      kit.ctx.putImageData(kit.img,0,0);
      // Image découpée autour du centre du cadre (= centre de la pièce) : emprise exacte + 1 px de bord. La mise en page recalcule la même taille
      // (cropPx) et affiche l'image à (texels / densité) tenons : échelle exacte du plateau.
      const cw=Math.min(cp.cw,S),ch=Math.min(cp.ch,S),cx0=Math.round(S/2-cw/2),cy0=Math.round(S/2-ch/2);
      cropCv.width=cw;cropCv.height=ch;cropCtx.drawImage(kit.canvas,cx0,cy0,cw,ch,0,0,cw,ch);
      // PNG encodé hors du fil principal (toBlob) puis servi par une URL d'objet. toBlob prend l'image du canvas au moment de l'appel :
      // le canvas est réutilisable tout de suite.
      pending=new Promise(resolve=>{
        const fallback=()=>({url:cropCv.toDataURL('image/png'),blob:null});   // seulement si toBlob échoue
        try{cropCv.toBlob(blob=>resolve(blob?{url:URL.createObjectURL(blob),blob}:fallback()),'image/png');}
        catch(_){resolve(fallback());}
      });
    }finally{
      renderer.setRenderTarget(prevTarget);renderer.setClearColor(hold,prevAlpha);
      stage.remove(object);
    }
    return{pending,dim:{w:sw,h:sh,d:(e.r1-e.r0)/u}};
  }
  // Démarre la vignette : charge la pièce, la rend dans la cible hors écran (synchrone), libère aussitôt les matériaux, et renvoie {pending},
  // la promesse du PNG. L'encodage (toBlob) se termine en arrière-plan : avant, on l'attendait avant de commencer la vignette suivante, ce qui
  // sérialisait tout (charger → rendre → encoder → pièce suivante). toBlob prend l'image du canvas au moment de l'appel : le canvas est réutilisable
  // tout de suite. On renvoie un objet (et non la promesse seule) pour qu'un `await` n'attende pas l'encodage.
  async function renderPart(id,hex){
    const key=id+'|'+hex,pre=prefetched.get(key);prefetched.delete(key);
    const object=await(pre?pre.p:BrickBuilder.previewObject(id,hex));
    try{return snapshot(object);}   // {pending, dim}
    finally{disposeObject(object);}
  }
  // matériaux clonés pour la miniature ; les géométries appartiennent au modèle et restent
  function disposeObject(object){object.traverse(node=>{if(node.isMesh)(Array.isArray(node.material)?node.material:[node.material]).forEach(m=>m&&m.dispose());});}

  // Préchargement : le chargement / l'analyse du fichier .dat de plusieurs pièces à venir se fait en parallèle pendant que la vignette
  // courante est rendue (avant : une pièce à la fois, le rendu attendait chaque chargement). Les objets préchargés devenus inutiles
  // (couleur changée) sont libérés.
  // Cache persistant des vignettes (Cache API du navigateur) : une vignette déjà rendue pour (pièce, couleur) s'affiche instantanément aux
  // ouvertures suivantes, sans recharger ni reconstruire la pièce. Pour tout invalider (modèle .dat modifié), changer THUMB_CACHE.
  const THUMB_CACHE='brickworld-thumbs-v3';   // v3 : pièces à l'échelle exacte du plateau
  let thumbCache=null;
  function openThumbCache(){
    if(thumbCache)return thumbCache;
    const ok=typeof caches!=='undefined'&&/^https?:$/.test(location.protocol);
    if(ok)['brickworld-thumbs-v1','brickworld-thumbs-v2'].forEach(n=>caches.delete(n).catch(()=>{}));   // anciennes vignettes (autre cadrage) : inutiles
    return thumbCache=(ok?caches.open(THUMB_CACHE):Promise.resolve(null)).catch(()=>null);
  }
  const thumbReq=(id,hex)=>location.origin+'/__thumbs/d'+DENS_MAX+'/'+encodeURIComponent(id)+'/'+String(hex).replace(/[^0-9a-z]/gi,'');
  async function readThumb(id,hex){
    const cache=await openThumbCache();if(!cache)return null;
    try{const r=await cache.match(thumbReq(id,hex));return r?await r.blob():null;}catch(_){return null;}
  }
  function writeThumb(id,hex,blob){
    if(!blob)return;
    openThumbCache().then(cache=>cache&&cache.put(thumbReq(id,hex),new Response(blob,{headers:{'Content-Type':'image/png'}}))).catch(()=>{});
  }
  function showThumb(item,url,hex){
    if(!item.img){
      item.img=document.createElement('img');item.img.alt='';item.img.setAttribute('aria-hidden','true');item.img.draggable=false;
      item.slot.appendChild(item.img);item.slot.classList.remove('pending');
    }
    if(item.url&&item.url.startsWith('blob:'))URL.revokeObjectURL(item.url);
    item.img.src=url;item.url=url;item.key=hex;item.button.classList.remove('stale');
  }
  // Affiche depuis le cache les cartes qui y sont ; renvoie les autres (à rendre), dans l'ordre d'origine.
  async function serveFromCache(list,hex){
    await Promise.all(list.map(async it=>{
      if(it.cacheMiss===hex)return;
      const blob=await readThumb(it.part.id,hex);
      if(hex!==COLORS[color])return;
      if(blob)showThumb(it,URL.createObjectURL(blob),hex);else it.cacheMiss=hex;
    }));
    return list.filter(it=>it.cacheMiss===hex&&it.key!==hex);
  }
  const prefetched=new Map(),PREFETCH=12;   // chargements .dat en parallèle ; la file ci-dessous rend ensuite plusieurs vignettes par image
  function prefetch(item,hex){
    const key=item.part.id+'|'+hex;
    if(prefetched.has(key))return;
    const p=Promise.resolve(BrickBuilder.previewObject(item.part.id,hex));
    p.catch(()=>{});
    prefetched.set(key,{hex,p});
  }
  function dropStalePrefetch(hex){
    prefetched.forEach((entry,key)=>{
      if(entry.hex===hex)return;
      prefetched.delete(key);
      entry.p.then(object=>object.traverse(node=>{if(node.isMesh)(Array.isArray(node.material)?node.material:[node.material]).forEach(m=>m&&m.dispose());})).catch(()=>{});
    });
  }
  function failThumb(item,error){
    console.warn('[Menu construction] miniature impossible :',item.part.name,error);
    item.failed=true;item.error=String(error&&error.message||error);
    item.slot.classList.remove('pending');item.slot.classList.add('error');
    item.button.classList.remove('stale');item.button.title=item.part.name+' — indisponible : '+item.error;
  }
  // ---------- file d'attente des miniatures ----------
  let running=false;
  const showing=()=>!panel.hidden&&tab==='parts';
  // Seules les cartes visibles (+ une marge) sont rendues : avant, TOUTES les vignettes de la liste étaient refaites à chaque ouverture
  // et à chaque changement de couleur. Les autres se feront au fil du défilement (le gestionnaire de défilement relance la file).
  // « near » est tenu à jour par un IntersectionObserver (aucune lecture de mise en page, donc pas de recalcul forcé).
  const HAS_IO=typeof IntersectionObserver==='function';
  let observer=null,observerVis=null;
  // Jusqu'à `max` cartes à (re)dessiner : d'abord celles réellement à l'écran, puis celles de la marge.
  function candidates(hex,max){
    const out=[];
    if(HAS_IO){
      for(const flag of ['vis','near'])for(let i=0;i<items.length&&out.length<max;i++){
        const it=items[i];if(it[flag]&&!it.failed&&!it.hidden&&it.key!==hex&&!out.includes(it))out.push(it);
      }
      return out;
    }
    const stale=items.filter(item=>!item.failed&&!item.hidden&&item.key!==hex);   // sans IntersectionObserver : comme avant
    if(!stale.length)return out;
    const box=body.getBoundingClientRect();
    out.push(stale.find(item=>{const r=item.button.getBoundingClientRect();return r.bottom>box.top&&r.top<box.bottom;})||stale[0]);
    return out;
  }
  // Laisse respirer le jeu : une image d'attente au minimum, davantage si les images deviennent lentes (moyenne lissée de la boucle principale).
  async function pace(){
    await frame();
    const t=typeof perfEma==='number'?perfEma:0;
    if(t>.030){await frame();await frame();}else if(t>.022)await frame();
  }
  async function runPreviews(){
    if(running||!showing())return;
    running=true;
    try{
      let t0=performance.now();
      while(showing()){
        const hex=COLORS[color];
        dropStalePrefetch(hex);
        const list=candidates(hex,PREFETCH);
        if(!list.length)break;
        const misses=await serveFromCache(list,hex);
        if(!misses.length)continue;            // tout venait du cache (ou la couleur a changé) : on recalcule la liste
        // Vignettes déjà rendues dont le PNG s'encode encore : à ne pas refaire (sinon elles seraient reprises à chaque tour).
        const todo=misses.filter(it=>it.rendering!==hex);
        if(!todo.length){await pace();continue;}
        todo.forEach(it=>prefetch(it,hex));   // tout le lot se charge en parallèle pendant qu'on rend les premières
        // Plusieurs vignettes par passage (budget ~8 ms par image) : avant, une seule était rendue puis on recalculait la liste (lectures du cache
        // comprises) : les vignettes arrivaient au compte-gouttes.
        for(const item of todo){
          if(!showing()||hex!==COLORS[color])break;
          item.rendering=hex;
          try{
            const {pending,dim}=await renderPart(item.part.id,hex);
            if(dim&&setDim(item,dim))queueListRelayout();   // taille réelle connue : le rangement se met à jour
            pending.then(result=>{
              writeThumb(item.part.id,hex,result.blob);
              if(hex!==COLORS[color]){if(result.url.startsWith('blob:'))URL.revokeObjectURL(result.url);return;}   // la couleur a changé pendant le rendu : image périmée
              showThumb(item,result.url,hex);
            }).catch(error=>failThumb(item,error));
          }catch(error){failThumb(item,error);}
          // Jeu fluide : on enchaîne les vignettes dans un budget d'environ 8 ms par image ; sinon on rend la main (une image ou plus).
          if((typeof perfEma==='number'&&perfEma>.022)||performance.now()-t0>8){await pace();t0=performance.now();}
        }
      }
    }finally{running=false;}
    if(showing()&&candidates(COLORS[color],1).length)runPreviews();
  }
  let scrollTimer=0;
  body.addEventListener('scroll',()=>{clearTimeout(scrollTimer);scrollTimer=setTimeout(runPreviews,80);},{passive:true});   // de nouvelles cartes deviennent visibles

  // ---------- mesure des pièces (sans rendu) : par petits lots, quand le navigateur est disponible ----------
  let measuring=false;
  const idle=()=>new Promise(resolve=>{if(typeof requestIdleCallback==='function')requestIdleCallback(()=>resolve(),{timeout:250});else setTimeout(resolve,16);});
  async function measureAll(){
    if(measuring||!built)return;
    measuring=true;let changed=false,lastFlush=performance.now();
    try{
      for(;;){
        const todo=items.filter(it=>!it.dim&&!it.dimFail).slice(0,4);
        if(!todo.length)break;
        const hex=COLORS[color];
        await Promise.all(todo.map(async it=>{
          try{
            const object=await BrickBuilder.previewObject(it.part.id,hex);
            try{if(setDim(it,measureObject(object)))changed=true;else if(!it.dim)it.dimFail=true;}
            finally{disposeObject(object);}
          }catch(_){it.dimFail=true;}   // pièce illisible : elle garde une taille par défaut
        }));
        if(changed&&performance.now()-lastFlush>800){changed=false;lastFlush=performance.now();queueListRelayout();}
        await idle();
      }
    }finally{measuring=false;}
    if(changed)queueListRelayout();
  }

    // ---------- légende (nom de la pièce survolée ou choisie) ----------
  const count=(v,one,many)=>v>0?v+' '+(v>1?many:one):'';
  function describe(part,error,hovered){
    const sel=BrickBuilder.selectedPart(),c=sel&&sel.id===part.id?sel.connectors:null;
    caption.textContent='';
    const name=document.createElement('strong');name.textContent=part.name;caption.appendChild(name);
    if(error){const h=document.createElement('span');h.className='bm-hint';h.textContent='Indisponible : '+error;caption.appendChild(h);return;}
    if(c){
      const tags=[count(c.studs,'tenon','tenons'),count(c.sockets,'creux','creux'),count(c.bars,'axe','axes'),count(c.axles,'axe Technic','axes Technic'),count(c.axleHoles,'trou d\u2019axe','trous d\u2019axe'),count(c.pinHoles,'trou rond','trous ronds'),count(c.pins,'pion Technic','pions Technic'),count(c.clips,'clip','clips'),
        count(c.wheelPins,'pion de roue','pions de roue'),count(c.wheelHoles,'trou de roue','trous de roue'),count(c.tyres,'pneu','pneus'),count(c.rims,'jante','jantes')].filter(Boolean);
      if(tags.length){const box=document.createElement('div');box.className='bm-tags';tags.forEach(t=>{const s=document.createElement('span');s.className='bm-tag';s.textContent=t;box.appendChild(s);});caption.appendChild(box);}
    }else if(hovered){const h=document.createElement('span');h.className='bm-hint';h.textContent='Cliquer pour choisir cette pièce';caption.appendChild(h);}
  }
  function showCaption(item){
    if(!built)return;
    if(item){describe(item.part,item.failed?item.error:'',true);return;}
    const sel=BrickBuilder.selectedPart();
    if(sel)describe(sel);else caption.textContent='Chargement des pièces…';
  }

  // ==========================================================================
  //  MISE EN PAGE : tout est calculé en tenons (grille entière), puis posé en briques
  //  Largeur du menu = BW tenons (29 par défaut : la palette 3D de palette.js fait 8 × 3 = 24 tenons + marges).
  //  Hauteurs : 1 tenon en profondeur = cos(TILT) × la largeur d'un tenon à l'écran.
  // ==========================================================================
  const palCols=Math.max(2,(window.PaletteConfig&&+window.PaletteConfig.cols)||8);
  const colorHost=$('colorOptions');
  const partsGroup=typeHost.closest('.option-group'),
        colorGroup=panel.querySelector('.option-group[data-tab="color"]'),
        toolsGroup=toolsHost?toolsHost.closest('.option-group'):null;

  // barre d'actions : entre les catégories et la zone qui défile
  const actionBar=el('div');actionBar.id='buildActions';body.parentNode.insertBefore(actionBar,body);
  el('p','bar-status',actionBar).setAttribute('role','status');
  const headHost=el('div','bm-head');panel.insertBefore(headHost,panel.firstChild);
  const footHost=el('div','bm-foot');panel.appendChild(footHost);
  const headBoard=createBoard(headHost),footBoard=createBoard(footHost);
  const partsBoard=createBoard(typeHost,{view:()=>{const t=body.getBoundingClientRect().top-typeHost.getBoundingClientRect().top;return{t,b:t+body.clientHeight};}});
  const colorBoard=colorGroup?createBoard(colorGroup):null,toolsBoard=toolsGroup?createBoard(toolsGroup):null;
  const assetsHost=$('buildAssetsHost'),assetsGroup=panel.querySelector('.option-group[data-tab="assets"]')||(assetsHost?assetsHost.closest('.option-group'):null);
  const assetsBoard=(assetsGroup&&assetsHost)?createBoard(assetsGroup):null;

  // les onglets et le ✕ existants deviennent des boutons transparents posés sur des tuiles 3D
  const tabParent=tabs.length?tabs[0].parentElement:null;
  tabs.forEach(b=>{b.classList.add('bm-hit');headBoard.lay.appendChild(b);bindNode(b);});
  closeBtn.classList.add('bm-hit');headBoard.lay.appendChild(closeBtn);bindNode(closeBtn);
  if(tabParent&&tabParent!==panel&&tabParent!==headHost&&!tabParent.children.length)tabParent.style.display='none';
  caption.classList.add('bm-cap');footBoard.lay.appendChild(caption);
  if(colorHost&&colorBoard){colorHost.classList.add('bm-abs');colorBoard.lay.appendChild(colorHost);}
  if(toolsHost&&toolsBoard){toolsHost.classList.add('bm-abs');toolsBoard.lay.appendChild(toolsHost);}
  if(assetsHost&&assetsBoard){assetsHost.classList.add('bm-abs');assetsBoard.lay.appendChild(assetsHost);}
  const bandLabel=(board,text)=>{const h=el('h3','bm-t bm-hd bm-cat',board.lay);h.textContent=text;return h;};
  const colorHead=colorBoard?bandLabel(colorBoard,'Couleur'):null,toolsHead=toolsBoard?bandLabel(toolsBoard,'Outils'):null;
  const assetsTitle=(assetsGroup&&assetsGroup.querySelector('.group-label')&&assetsGroup.querySelector('.group-label').textContent.trim())||'Assets du monde';
  const assetsHead=assetsBoard?bandLabel(assetsBoard,assetsTitle):null;

  let gBW=Math.max(29,palCols*3+5),gW=0,gH=0,gSt=12;
  function geometry(){
    const W=panel.clientWidth;if(!W)return false;
    gW=W;gH=panel.clientHeight;gSt=W/gBW;
    [headBoard,footBoard,partsBoard,colorBoard,toolsBoard,assetsBoard].forEach(b=>b&&b.geometry(gBW,W));
    return true;
  }
  // petits écrans : boutons plus hauts (zones tactiles)
  const metrics=()=>gSt<11.5?{chip:2}:{chip:1};   // puces de catégorie : 1 rangée de tenons de haut (2 sur petits écrans, zones tactiles)

  // ---------- en-tête : onglets (+ recherche, tailles, catégories sur l'onglet Pièces) ----------
  let barBox=null,searchWrap=null,searchInput=null,clearBtn=null,searchFocus=false,emptyEl=null,recentHead=null;
  const chips=new Map();   // chips : clé → bouton
  function layoutHead(){
    const B=headBoard,BW=gBW,P=Plan(),M=metrics(),onParts=tab==='parts'&&built,nodes=[];
    tabs.filter(b=>!b.hidden).forEach((b,i)=>{
      const r={x:2+i*3,z:2,w:2,d:2};
      const e=P.elem(r,{kind:'tab',id:b.dataset.tab});e.col=()=>tab===b.dataset.tab?COL.light:COL.mid;P.roundButton(r,e,e.col());nodes.push([b,e]);
    });
    {const r={x:BW-3,z:2,w:2,d:2},e=P.elem(r,{kind:'close'});e.col=()=>COL.red;P.roundButton(r,e,COL.red);nodes.push([closeBtn,e]);}
    let end=2+2+1;
    if(barBox)barBox.hidden=!onParts;
    if(onParts){
      const z=end,sw=BW-4,sr={x:2,z,w:sw,d:2};   // la recherche occupe toute la largeur
      const se=P.elem(sr,{kind:'search',topLvl:2});se.col=()=>searchFocus?COL.panel:COL.tray;P.fill(sr,S_TILE,2,se.col(),se,true);nodes.push([searchWrap,se,2*PH]);
      end=z+2+1;
      let x=2,cz=end,any=false;
      chips.forEach((b,key)=>{
        if(b.hidden)return;
        b.style.width='auto';
        const w=Math.max(4,Math.ceil(b.offsetWidth/gSt+1.6));
        if(x+w>BW-1&&x>2){x=2;cz+=M.chip+1;}
        const r={x,z:cz,w,d:M.chip},e=P.elem(r,{kind:'chip'});e.col=()=>category===key?COL.yellow:COL.mid;P.button(r,e,e.col());nodes.push([b,e]);
        x+=w+1;any=true;
      });
      if(any)end=cz+M.chip+1;
    }
    const BD=end+1;
    P.floor(BW,BD);P.frame(BW,BD,{left:true,top:true,bottom:true});
    B.setPlan(P,BD);
    nodes.forEach(([n,e,y])=>attach(n,e,B,y));
    if(onParts&&searchWrap)searchWrap.style.setProperty('--sw',(searchWrap.offsetWidth)+'px');
    headHost.dataset.tab=tab;actionBar.dataset.tab=tab;
  }

  // ---------- légende : plateau sombre de tiles lisses, au pied du menu ----------
  function layoutFoot(){
    const B=footBoard,BW=gBW,P=Plan(),BD=7,tr={x:2,z:2,w:BW-3,d:4};
    P.floor(BW,BD);P.frame(BW,BD,{left:true,top:true});P.fill(tr,S_TILE,2,COL.tray);
    B.setPlan(P,BD);B.place(caption,tr,2*PH);
  }

  // ---------- recherche et ordre des pièces ----------
  //>>search
  const norm=t=>String(t).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const NUM='\\d+(?:[.,/]\\d+)?',DIM_RE=new RegExp(NUM+'(?:\\s*[x×*]\\s*'+NUM+')+','g');
  const dimsOf=t=>(norm(t).match(DIM_RE)||[]).map(g=>g.split(/\s*[x×*]\s*/).map(v=>v.replace(',','.')));
  // français ↔ anglais : les noms LDraw sont en anglais
  const SYN=[['brique','brick'],['plaque','plate'],['tuile','lisse','tile'],['pente','slope'],['rond','ronde','round'],['roue','wheel'],['pneu','tyre','tire'],
    ['axe','axle'],['poutre','liftarm','beam'],['charniere','hinge'],['porte','door'],['fenetre','window'],['vitre','glass'],['arche','arch'],['coin','wedge','corner'],
    ['panneau','panel'],['equerre','bracket'],['plateau','turntable'],['barre','bar'],['pince','clip'],['cylindre','cylinder'],['engrenage','gear'],['siege','seat']];
  const variants=w=>{const w1=w.length>3?w.replace(/s$/,''):w,g=SYN.find(l=>l.includes(w1));return g||[w1];};
  function parseQuery(q){
    const dims=dimsOf(q);
    return{dims,words:norm(q).replace(DIM_RE,' ').split(/\s+/).filter(w=>w&&!/^[x×*]$/.test(w)).map(variants)};
  }
  // taille demandée 1 x 2 : « 1 x 2 » (ou 2 x 1) d'abord, puis les « 1 x 2 x n » ; jamais « 1 x 12 »
  function dimRank(want,groups){
    let best=Infinity;
    groups.forEach((g,i)=>{
      if(g.length<want.length)return;
      const same=want.length===2?[g[0],g[1]].sort().join()===[...want].sort().join():want.every((v,k)=>g[k]===v);
      if(same)best=Math.min(best,(g.length>want.length?1:0)+(i?2:0));
    });
    return best;
  }
  // score d'une pièce (plus petit = meilleur), Infinity = écartée
  function scoreOf(it,q){
    let score=0;
    for(const want of q.dims)score+=dimRank(want,it.sizes)*100;
    for(const alt of q.words){
      let best=Infinity;
      for(const w of alt){
        if(/^\d+$/.test(w)){                              // nombre seul : référence ou cote
          if(it.ref===w)best=0;else if(it.sizes.some(g=>g.includes(w)))best=Math.min(best,2);else if(w.length>2&&it.ref.startsWith(w))best=Math.min(best,3);
        }else if((' '+it.hay).includes(' '+w))best=0;else if(it.hay.includes(w))best=Math.min(best,5);
      }
      score+=best;
    }
    return score+it.hay.split(' ').length*.01;               // à égalité : la pièce la plus simple d'abord
  }
  //<<search
  const rank=(a,b)=>a.score-b.score||bySize(a,b);
  // de la plus petite à la plus grande : empreinte, grand côté, hauteur, nom (les pièces pas encore mesurées à la fin)
  function sizeKey(it){
    const d=it.dim;
    if(d){const w=Math.max(1,Math.round(d.w)),p=Math.max(1,Math.round(d.d));return[w*p,Math.max(w,p),Math.round(d.h*2)];}
    return[1e9,0,0];
  }
  function bySize(a,b){const x=sizeKey(a),y=sizeKey(b);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2]||a.part.name.localeCompare(b.part.name,undefined,{numeric:true});}

  // ---------- onglet Pièces : bandeaux de catégorie, puis les pièces posées directement sur le plateau à tenons ----------
  // Échelle exacte : un tenon de la pièce fait exactement un tenon du plateau (même caméra, mêmes px par tenon). L'empreinte de chaque pièce
  // (largeur × profondeur en tenons entiers) est posée sur des cases entières : ses tenons tombent sur ceux du plateau. Le bas de l'image est
  // le bord avant de l'empreinte ; la pièce dépasse vers le haut de l'écran de sa hauteur, comme sur le plateau.
  // Seule entorse : une pièce plus large que le menu est réduite pour y tenir.
  const PAD_GAP=1,HIT=26,DEF_DIM={w:2,h:2.4,d:2};
  // Si l'échelle du monde n'est pas celle d'un tenon de 20 LDU, on recale d'après la taille médiane des pièces (garde-fou).
  function unitFix(){
    const ls=[];for(const it of items)if(it.dim)ls.push(Math.max(it.dim.w,it.dim.d));
    if(ls.length<8)return 1;
    ls.sort((a,b)=>a-b);const med=ls[ls.length>>1];
    return(med<.6||med>40)?4/med:1;
  }
  // Rangement par étagères, sur la grille. list : [{it,wc,hc}] (cases, 1 de marge à droite et au-dessus incluse), A : largeur en cases.
  // Tri par hauteur puis largeur décroissantes ; chaque pièce prend la première rangée où elle tient (sans rangée beaucoup plus haute
  // qu'elle) ; les pièces d'une rangée reposent sur la même ligne (bas aligné) ; chaque rangée est centrée, ses vides répartis (2 cases au plus).
  function packGroup(list,A,keepOrder){
    const src=list.map((o,i)=>({it:o.it,wc:o.wc,hc:o.hc,i,hb:Math.ceil(o.hc/2)}));
    if(!keepOrder)src.sort((a,b)=>b.hb-a.hb||b.wc-a.wc||a.i-b.i);
    const rows=[];
    for(const o of src){
      let row=null;
      if(keepOrder){const last=rows[rows.length-1];if(last&&last.used+o.wc<=A)row=last;}
      else for(const r of rows){if(r.used+o.wc<=A&&r.h<=o.hc*2+2){row=r;break;}}
      if(!row){row={items:[],used:0,h:0};rows.push(row);}
      row.items.push(o);row.used+=o.wc;row.h=Math.max(row.h,o.hc);
    }
    const placed=[];let z=0;
    for(const r of rows){
      const n=r.items.length,g=n>1?Math.min(2,Math.floor((A-r.used)/(n-1))):0;
      let x=Math.floor((A-(r.used+g*(n-1)))/2);
      for(const o of r.items){placed.push({it:o.it,x,z:z+(r.h-o.hc),w:o.wc,d:o.hc});x+=o.wc+g;}
      z+=r.h;
    }
    return{placed,depth:z};
  }
  function currentGroups(){
    if(category==='recent'){
      const list=prefs.recent.map(id=>byId.get(id)).filter(it=>it&&!it.hidden);
      return list.length?[{head:recentHead,items:list,showHead:true,keepOrder:true}]:[];   // récentes : dans l'ordre d'utilisation
    }
    if(query.trim()){   // recherche : une seule liste, meilleurs résultats en premier
      const list=items.filter(i=>!i.hidden).sort(rank);
      return list.length?[{head:recentHead,items:list,showHead:false,keepOrder:true}]:[];
    }
    return sections.map(s=>({head:s.head,items:s.items.filter(i=>!i.hidden).sort(bySize),showHead:category==='all',keepOrder:true})).filter(g=>g.items.length);
  }
  // r = empreinte de la pièce en cases (x, z, largeur, profondeur). Le bouton (zone de clic, agrandie pour les petites pièces) entoure l'image ;
  // l'image (slot) est posée à l'échelle exacte : (texels / densité) tenons × px par tenon.
  function placePiece(it,r){
    const p=partsBoard.rect(r,PH),d=it.dim||DEF_DIM,kx=gSt*it.k;
    const sw=d.w*kx,sh=d.h*kx,cx=p.l+p.w/2,bottom=p.t+p.h,hp=Math.max(0,(HIT-sw)/2),vp=Math.max(0,(HIT-sh)/2);
    const s=it.button.style;
    it.y=bottom-sh-vp;
    s.left=(cx-sw/2-hp)+'px';s.top=it.y+'px';s.width=(sw+2*hp)+'px';s.height=(sh+2*vp)+'px';
    const c=cropPx(d.w,d.h),W=c.cw/c.d*kx,H=c.ch/c.d*kx,t=it.slot.style;
    t.left=(hp+(sw-W)/2)+'px';t.top=(vp+(sh-H)/2)+'px';t.width=W+'px';t.height=H+'px';
  }
  // Quand les tailles arrivent après coup, on garde à l'écran la pièce qui était en haut de la liste.
  const listBase=()=>typeHost.getBoundingClientRect().top-body.getBoundingClientRect().top+body.scrollTop;
  function anchorGet(){
    if(body.scrollTop<4)return null;
    const top=body.scrollTop-listBase();let best=null;
    for(const it of items)if(!it.hidden&&it.y!==undefined&&it.y<=top+1&&(!best||it.y>best.y))best=it;
    return best?{it:best,off:top-best.y}:null;
  }
  function anchorSet(a){if(a&&!a.it.hidden&&a.it.y!==undefined)body.scrollTop=a.it.y+a.off+listBase();}
  let listTimer=0;
  function queueListRelayout(){
    if(!built||!panelOpen()||tab!=='parts')return;   // menu fermé : le rangement se refait à l'ouverture
    clearTimeout(listTimer);
    listTimer=setTimeout(()=>{if(!built||!panelOpen()||tab!=='parts')return;const a=anchorGet();layoutList();anchorSet(a);},250);
  }
  function layoutList(){
    if(!built)return;
    const B=partsBoard,BW=gBW,P=Plan(),groups=currentGroups(),later=[],A=BW-5,X0=3,fix=unitFix();
    sections.forEach(s=>{s.head.hidden=true;});recentHead.hidden=true;
    items.forEach(it=>{it.e=null;it.y=undefined;});
    let z=1;
    groups.forEach(g=>{
      if(g.showHead){const r={x:2,z,w:BW-3,d:3};P.fill(r,S_TILE,2,COL.light);later.push(()=>{B.place(g.head,r,2*PH);g.head.hidden=false;});z+=4;}
      const boxes=g.items.map(it=>{
        const d=it.dim||DEF_DIM;let k=fix;
        if(d.w*k>A)k=A/d.w;                                    // seule entorse à l'échelle : plus large que le menu
        const fw=Math.max(1,Math.round(d.w*k)),fd=Math.max(1,Math.round(d.d*k));
        const up=Math.max(fd,Math.ceil(d.h*k/COS-1e-6));      // rangées couvertes par l'image (empreinte + hauteur de la pièce)
        it.k=k;it.fw=fw;it.fd=fd;
        return{it,wc:fw+PAD_GAP,hc:up+PAD_GAP};
      });
      const pk=packGroup(boxes,A+PAD_GAP,g.keepOrder);
      pk.placed.forEach(o=>{const it=o.it,r={x:X0+o.x,z:z+o.z+(o.d-it.fd),w:it.fw,d:it.fd};later.push(()=>placePiece(it,r));});
      z+=pk.depth+1;
    });
    if(!groups.length){const r={x:2,z:1,w:BW-3,d:5};P.fill(r,S_TILE,2,COL.tray);later.push(()=>{B.place(emptyEl,r,2*PH);});z=7;}
    emptyEl.hidden=groups.length>0;
    const BD=fillBD(z+1);
    P.floor(BW,BD);P.frame(BW,BD,{left:true});   // le plateau gris à tenons, sans bac : les pièces reposent directement dessus
    B.setPlan(P,BD);
    later.forEach(f=>f());
  }

  // ---------- onglet Couleur : la palette 3D de palette.js repose sur un plateau de tiles lisses, à la même échelle de tenons ----------
  function layoutColor(){
    if(!colorBoard)return;
    const B=colorBoard,BW=gBW,P=Plan(),pw=palCols*3,band={x:2,z:1,w:BW-3,d:3},zT=5;
    P.fill(band,S_TILE,2,COL.light);
    colorHost.style.width=(pw*gSt)+'px';
    const rows=Math.ceil((colorHost.offsetHeight||0)/(COS*gSt)),trayD=rows+2;
    P.fill({x:2,z:zT,w:BW-3,d:trayD},S_TILE,2,COL.tray);
    const BD=fillBD(zT+trayD+1);P.floor(BW,BD);P.frame(BW,BD,{left:true});
    B.setPlan(P,BD);B.place(colorHead,band,2*PH);
    colorHost.style.left=((2+1+Math.floor((BW-5-pw)/2))*gSt)+'px';colorHost.style.top=(((YMAX-2*PH)*SIN+(zT+1)*COS)*gSt)+'px';
  }

  // ---------- onglet Outils : bouton Détruire en tuile 3D, puis le contenu HTML (aide, bibliothèque) sur un plateau de tiles ----------
  let destroyElem=null;
  // ---------- contenu HTML habillé en briques : chaque bouton / carte reçoit sa tuile 3D, calée sur la grille de tenons ----------
  // (mesuré dans le DOM : le texte et les images restent là où le module les a mis, la tuile se place exactement dessous)
  const SK_SEL='button:not(.lib-btn),[role="button"],.preset-card,.asset-card';
  const skSelected=n=>n.matches('.on,.active,.selected,.sel,[aria-pressed="true"],[aria-selected="true"],[aria-current="true"]');
  const skDanger=n=>n===destroyButton||/danger|delete|remove|suppr|detru|destroy/i.test(String(n.className)+' '+(n.dataset&&n.dataset.action||''));
  function skinTargets(host){
    const out=[];
    host.querySelectorAll(SK_SEL).forEach(n=>{
      if(n.hidden||n.closest('[hidden]')||!n.getClientRects().length)return;
      if(out.some(o=>o.contains(n)))return;          // seul le bouton extérieur reçoit une tuile
      out.push(n);
    });
    return out;
  }
  let flowMO=null;
  function layoutFlow(B,head,host){
    const BW=gBW,P=Plan(),band={x:2,z:1,w:BW-3,d:3},zT=5,st=gSt,sz=COS*gSt;
    P.fill(band,S_TILE,2,COL.light);
    host.style.width=((BW-5)*st)+'px';host.style.left=(3*st)+'px';host.style.top=(((YMAX-3*PH)*SIN+(zT+1)*COS)*st)+'px';
    // 0) les grilles du module : colonnes d'un nombre ENTIER de tenons (même nombre de colonnes qu'avant), un tenon d'écart
    host.querySelectorAll('[class*="grid"],[class*="list"],[class*="actions"]').forEach(g=>{
      g.style.gridTemplateColumns='';g.style.justifyContent='';
      const cs=getComputedStyle(g);if(cs.display!=='grid')return;
      const n=Math.max(1,cs.gridTemplateColumns.split(' ').filter(Boolean).length),W=Math.floor(g.getBoundingClientRect().width/st+.02);
      const cw=Math.max(2,Math.floor((W+1)/n)-1);
      g.style.gridTemplateColumns='repeat('+n+','+(cw*st)+'px)';g.style.justifyContent='start';
    });
    // 1) hauteurs en rangées entières (jamais plus petites que le contenu), puis mesure
    const nodes=skinTargets(host);
    nodes.forEach(n=>{n.style.left='';n.style.top='';if(n!==destroyButton)n.style.height='';});
    const hs=nodes.map(n=>n.getBoundingClientRect().height);
    nodes.forEach((n,i)=>{if(n!==destroyButton){n.style.boxSizing='border-box';n.style.height=(Math.max(1,Math.ceil(hs[i]/sz-.05))*sz)+'px';}});
    const hr=host.getBoundingClientRect(),rects=nodes.map(n=>n.getBoundingClientRect()),made=[];
    nodes.forEach((n,i)=>{
      const r=rects[i],rl=r.left-hr.left,rt=r.top-hr.top;
      const x=Math.round(rl/st),z=Math.round(rt/sz),w=Math.max(1,Math.round(r.width/st)),d=Math.max(1,Math.round(r.height/sz));
      const rect={x:3+x,z:zT+1+z,w,d};
      const e=P.elem(rect,{kind:'skin'});e.col=()=>skDanger(n)?(skSelected(n)?COL.yellow:COL.red):skSelected(n)?COL.light:COL.mid;
      P.button(rect,e,e.col());made.push([n,e,x*st+w*st/2-(rl+r.width/2),z*sz+d*sz/2-(rt+r.height/2)]);
    });
    const rows=Math.ceil((host.offsetHeight||0)/sz),trayD=1+Math.max(rows,4)+1;
    P.fill({x:2,z:zT,w:BW-3,d:trayD},S_TILE,2,COL.tray);
    const BD=fillBD(zT+trayD+1);P.floor(BW,BD);P.frame(BW,BD,{left:true});
    B.setPlan(P,BD);B.place(head,band,2*PH);
    // 2) lien nœud ↔ tuile, et recalage fin (≤ ½ tenon) pour que le texte soit pile au centre de sa tuile
    made.forEach(([n,e,dx,dy])=>{
      if(!n.classList.contains('bm-sk'))n.classList.add('bm-sk');
      const txt=!n.children.length;if(txt!==n.classList.contains('bm-sk-txt'))n.classList.toggle('bm-sk-txt',txt);
      const on=skSelected(n);if(on!==n.classList.contains('bm-sk-on'))n.classList.toggle('bm-sk-on',on);
      const cs=getComputedStyle(n);
      if(cs.position==='static'){n.style.position='relative';}
      if(cs.position!=='absolute'&&cs.position!=='fixed'&&cs.position!=='sticky'){n.style.left=dx.toFixed(2)+'px';n.style.top=dy.toFixed(2)+'px';}
      n.__bmEl=e;e.node=n;e.nodes=n.children.length?[...n.children]:[n];
      for(const c of e.nodes){c.style.translate='';c.style.scale='';}
      if(n===destroyButton)destroyElem=e;
      if(!n.__bmBound){n.__bmBound=1;bindNode(n);}
      e.hover=n.matches(':hover');paintElem(e);
    });
    if(flowMO)flowMO.takeRecords();     // nos propres changements de classe / de style ne relancent pas la mise en page
  }
  function layoutTools(){if(toolsBoard){layoutFlow(toolsBoard,toolsHead,toolsHost);}}
  function layoutAssets(){if(assetsBoard)layoutFlow(assetsBoard,assetsHead,assetsHost);}

  // un plateau est toujours au moins aussi haut que la zone visible : jamais d'aplat gris sous un contenu court
  const fillBD=BD=>Math.max(BD,Math.ceil((body.clientHeight/gSt-YMAX*SIN)/COS));
  function relayout(){
    if(!panelOpen()||!geometry())return;
    layoutHead();layoutFoot();
    if(tab==='parts')layoutList();else if(tab==='color')layoutColor();else if(tab==='tools')layoutTools();else if(tab==='assets')layoutAssets();
  }
  let relayoutRaf=0;
  const queueRelayout=()=>{if(relayoutRaf)return;relayoutRaf=requestAnimationFrame(()=>{relayoutRaf=0;relayout();});};
  if(typeof ResizeObserver==='function'){
    new ResizeObserver(()=>{if(panelOpen()&&panel.clientWidth&&(panel.clientWidth!==gW||panel.clientHeight!==gH))queueRelayout();}).observe(panel);
    if(colorHost)new ResizeObserver(()=>{if(panelOpen()&&tab==='color')queueRelayout();}).observe(colorHost);
    if(toolsHost)new ResizeObserver(()=>{if(panelOpen()&&tab==='tools')queueRelayout();}).observe(toolsHost);
    if(assetsHost&&assetsBoard)new ResizeObserver(()=>{if(panelOpen()&&tab==='assets')queueRelayout();}).observe(assetsHost);
  }
  // les modules (bibliothèque, assets) redessinent leur contenu quand ils veulent : on suit leurs changements pour recaler les tuiles
  if(typeof MutationObserver==='function'){
    flowMO=new MutationObserver(()=>{if(panelOpen()&&(tab==='tools'||tab==='assets'))queueRelayout();});
    [toolsHost,assetsHost].forEach(h=>{if(h)flowMO.observe(h,{childList:true,subtree:true,attributes:true,attributeFilter:['class','hidden','disabled','aria-pressed','aria-selected','aria-current']});});
  }
  if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>{if(panelOpen())queueRelayout();});
  body.addEventListener('scroll',()=>partsBoard.pump(),{passive:true});

  // ---------- recherche, catégories, pièces récentes ----------
  function rememberRecent(id){
    if(!id)return;
    prefs.recent=[id,...prefs.recent.filter(x=>x!==id)].slice(0,MAX_RECENT);savePrefs();syncChips();
  }
  function syncChips(){
    if(!chips.size)return;
    const recentCount=prefs.recent.filter(id=>byId.has(id)).length,rc=chips.get('recent');
    const rcWas=rc&&rc.hidden;
    if(rc){rc.hidden=!recentCount;rc.querySelector('small').textContent=String(recentCount);}
    if(category==='recent'&&!recentCount)category='all';
    if(rc&&rcWas!==rc.hidden)queueRelayout();   // le chip apparaît ou disparaît : l'en-tête est recalé
    chips.forEach((b,key)=>b.setAttribute('aria-pressed',String(key===category)));
  }
  function apply(){
    if(!built)return;
    const searching=!!query.trim(),q=parseQuery(query),recentMode=category==='recent';
    items.forEach(it=>{
      const okCat=category==='all'||(recentMode?prefs.recent.includes(it.part.id):it.part.category===category);
      it.score=searching?scoreOf(it,q):0;
      it.hidden=!(okCat&&it.score<Infinity);
      it.button.hidden=it.hidden;
    });
    if(clearBtn)clearBtn.hidden=!query;
    syncChips();
    relayout();
  }
  function setCategory(key){category=key;apply();body.scrollTop=0;runPreviews();}
  // ---------- construction des cartes ----------
  const SVG_SEARCH='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>';
  function build(){
    if(built)return;
    const parts=BrickBuilder.list();if(!parts.length)return;
    built=true;items.length=0;byId.clear();sections.length=0;chips.clear();
    if(observer){observer.disconnect();observer=null;}
    if(observerVis){observerVis.disconnect();observerVis=null;}
    if(HAS_IO){
      observerVis=new IntersectionObserver(entries=>{
        let gained=false;
        for(const e of entries){const it=e.target.__bmItem;if(!it)continue;it.vis=e.isIntersecting;if(it.vis)gained=true;}
        if(gained&&showing())runPreviews();
      },{root:body,rootMargin:'0px'});
      observer=new IntersectionObserver(entries=>{
        let gained=false;
        for(const e of entries){const it=e.target.__bmItem;if(!it)continue;it.near=e.isIntersecting;it.button.classList.toggle('near',it.near);if(it.near)gained=true;}
        if(gained&&showing())runPreviews();
      },{root:body,rootMargin:'360px 0px'});
    }

    // barre d'outils (dans l'en-tête, sous les onglets) : champ de recherche, tailles, catégories
    barBox=el('div','bm-bar',headBoard.lay);
    searchWrap=el('label','bm-search',barBox);searchWrap.insertAdjacentHTML('beforeend',SVG_SEARCH);
    searchInput=el('input','',searchWrap);searchInput.type='search';searchInput.placeholder='Rechercher…';searchInput.setAttribute('aria-label','Rechercher une pièce');
    searchInput.autocomplete='off';searchInput.spellcheck=false;
    clearBtn=el('button','bm-clear',searchWrap);clearBtn.type='button';clearBtn.textContent='✕';clearBtn.title='Effacer la recherche';clearBtn.setAttribute('aria-label','Effacer la recherche');clearBtn.hidden=true;
    // les touches tapées dans la recherche ne doivent pas déclencher les raccourcis du jeu
    ['keydown','keyup','keypress'].forEach(type=>searchInput.addEventListener(type,e=>e.stopPropagation()));
    searchInput.addEventListener('input',()=>{query=searchInput.value;if(query.trim())category='all';apply();body.scrollTop=0;runPreviews();});
    searchInput.addEventListener('keydown',e=>{
      if(e.key==='Escape'){if(searchInput.value){searchInput.value='';query='';apply();}else searchInput.blur();}
      else if(e.key==='Enter'){const first=items.filter(i=>!i.hidden).sort(rank)[0];if(first){first.button.click();searchInput.blur();}}
    });
    const focusPaint=()=>{if(searchWrap.__bmEl)paintElem(searchWrap.__bmEl);};
    searchInput.addEventListener('focus',()=>{searchFocus=true;focusPaint();});
    searchInput.addEventListener('blur',()=>{searchFocus=false;focusPaint();});
    clearBtn.onclick=()=>{searchInput.value='';query='';apply();searchInput.focus();};

    // sections par catégorie
    const byCategory=new Map();
    parts.forEach(part=>{if(!byCategory.has(part.category))byCategory.set(part.category,[]);byCategory.get(part.category).push(part);});
    const addChip=(key,label,n)=>{
      const b=el('button','bm-hit bm-chip',barBox);b.type='button';b.setAttribute('aria-pressed','false');
      const inner=el('span','bm-in',b);inner.append(label);const s=el('small','',inner);s.textContent=n===undefined?'':String(n);
      b.onclick=()=>setCategory(key);bindNode(b);chips.set(key,b);return b;
    };
    addChip('all','Toutes',parts.length);
    addChip('recent','Récentes',0).hidden=true;
    const lay=partsBoard.lay;
    recentHead=el('h3','bm-t bm-hd bm-cat',lay);recentHead.textContent='Récentes';recentHead.hidden=true;
    byCategory.forEach((list,name)=>{
      addChip(name,name,list.length);
      const head=el('h3','bm-t bm-hd bm-cat',lay);head.append(name);el('small','',head).textContent=String(list.length);head.hidden=true;
      const section={head,items:[]};sections.push(section);
      list.forEach(part=>{
        const button=el('button','bm-hit bm-pc',lay);button.type='button';
        button.title=part.name;button.setAttribute('aria-label',part.name);
        const slot=el('span','bm-thumb pending',button);slot.setAttribute('aria-hidden','true');
        const dm=prefs.dims[part.id],item={part,button,slot,img:null,key:'',failed:false,error:'',hidden:false,e:null,box:null,y:undefined,dim:dm&&dm.length>=3?{w:dm[0],h:dm[1],d:dm[2]}:null,hay:norm(part.name+' '+part.id+' '+part.category).replace(/\s+/g,' '),sizes:dimsOf(part.name),ref:norm(part.id).replace(/\.dat$/,'')};
        items.push(item);byId.set(part.id,item);section.items.push(item);
        button.__bmItem=item;if(observer)observer.observe(button);if(observerVis)observerVis.observe(button);
        button.onclick=()=>{
          button.disabled=true;button.setAttribute('aria-busy','true');
          BrickBuilder.select(part.id).then(()=>{rememberRecent(part.id);if(typeof ui==='function')ui();})
            .catch(error=>{console.error('Chargement de la pièce impossible :',error);item.failed=true;item.error=String(error&&error.message||error);showCaption(item);})
            .finally(()=>{button.disabled=false;button.removeAttribute('aria-busy');});
        };
        button.addEventListener('mouseenter',()=>showCaption(item));button.addEventListener('focus',()=>showCaption(item));
        button.addEventListener('mouseleave',()=>showCaption(null));button.addEventListener('blur',()=>showCaption(null));
      });
    });
    emptyEl=el('p','bm-t bm-empty',lay);emptyEl.textContent='Aucune pièce ne correspond à cette recherche.';emptyEl.hidden=true;
    mountDestroyTool();   // avant la bibliothèque : l'aide de l'outil passe en premier
    if(window.BrickLibrary&&typeof window.BrickLibrary.mount==='function')window.BrickLibrary.mount(toolsHost,actionBar);
    const assetsTab=$('buildAssetsTab');
    if(!window.BRICKWORLD_DEV){if(assetsTab)assetsTab.hidden=true;if(assetsGroup)assetsGroup.hidden=true;}
    else if(window.BrickWorldAssets&&assetsHost)window.BrickWorldAssets.mount(assetsHost,actionBar);
    apply();
    refresh();
    setTimeout(measureAll,1200);   // tailles des pièces : mesurées en arrière-plan, bien avant la première ouverture du menu
  }

  // ---------- outil de destruction : contour de silhouette en espace écran ----------
  // Un seul raycast par frame pendant le déplacement, et la géométrie du contour n'est
  // reconstruite que lorsque la racine survolée change. Aucun Box3Helper / volume 3D.
  let destroyMode=false,destroyOutline=[],destroyOutlineMaterials=[],destroyedHoverRoot=null;
  let destroyButton=null,destroyHint=null,destroyMoveRaf=0,destroyPointerEvent=null;
  const destroyRaycaster=new THREE.Raycaster();
  const destroyMouse=new THREE.Vector2();
  const destroyResolution=new THREE.Vector2(1,1);
  const destroyOutlineVertex=`
    uniform float outlinePixels;
    uniform vec2 resolution;
    void main(){
      vec4 clip=projectionMatrix*modelViewMatrix*vec4(position,1.0);
      vec3 viewNormal=normalize(normalMatrix*normal);
      vec2 direction=(projectionMatrix*vec4(viewNormal,0.0)).xy;
      float len=length(direction);
      if(len>0.0001) direction/=len;
      clip.xy += direction * (outlinePixels*2.0/resolution) * clip.w;
      gl_Position=clip;
    }`;
  const destroyOutlineFragment=`
    uniform vec3 outlineColor;
    uniform float outlineAlpha;
    void main(){ gl_FragColor=vec4(outlineColor,outlineAlpha); }`;
  function clearDestroyOutline(){
    for(const mesh of destroyOutline)if(mesh.parent)mesh.parent.remove(mesh);
    destroyOutline.length=0;
    for(const material of destroyOutlineMaterials)material.dispose();
    destroyOutlineMaterials.length=0;
    destroyedHoverRoot=null;
  }
  function setDestroyMode(on){
    destroyMode=!!on;
    if(!destroyMode){
      clearDestroyOutline();destroyPointerEvent=null;
      if(destroyMoveRaf){cancelAnimationFrame(destroyMoveRaf);destroyMoveRaf=0;}
    }
    if(destroyButton){destroyButton.classList.toggle('active',destroyMode);destroyButton.setAttribute('aria-pressed',String(destroyMode));destroyButton.textContent=destroyMode?'✕  Désactiver la destruction':'✖  Détruire une structure';
      if(destroyButton.__bmEl)paintElem(destroyButton.__bmEl);}
    if(destroyHint)destroyHint.hidden=!destroyMode;
    if(destroyHint)destroyHint.textContent=destroyMode?'Mode actif : clique gauche sur une structure pour détruire tout l’assemblage. Échap, un clic dans le monde ou ce bouton désactive l’outil.':'Active l’outil, puis clique sur une structure dans le monde pour la supprimer en entier.';
  }
  function mountDestroyTool(){
    if(!toolsHost||toolsHost.dataset.destroyMounted)return;
    toolsHost.dataset.destroyMounted='1';
    destroyButton=el('button','bm-destroy',actionBar);destroyButton.type='button';
    destroyButton.onclick=()=>setDestroyMode(!destroyMode);
    destroyHint=el('p','',actionBar);
    const mirrorButton=el('button','bm-mirror for-tools',actionBar);mirrorButton.type='button';
    mirrorButton.textContent='Inverser en miroir';
    mirrorButton.title='Inverse la construction tenue en main (gauche ↔ droite)';
    mirrorButton.onclick=()=>{
      mirrorButton.disabled=true;
      Promise.resolve(BrickBuilder.mirrorAssembly()).finally(()=>{mirrorButton.disabled=false;if(typeof ui==='function')ui();});
    };
    setDestroyMode(false);
  }
  function destroyRayFromEvent(e){
    const rect=renderer.domElement.getBoundingClientRect();
    if(!rect.width||!rect.height||e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)return null;
    destroyMouse.set(((e.clientX-rect.left)/rect.width)*2-1,-((e.clientY-rect.top)/rect.height)*2+1);
    const worldCamera=window.worldCamera;
    if(!worldCamera)return null;
    // Les matrices de la scène sont actualisées dans la boucle principale du jeu.
    worldCamera.updateMatrixWorld(true);
    destroyRaycaster.setFromCamera(destroyMouse,worldCamera);
    return destroyRaycaster;
  }
  function destroyHit(e){
    const raycaster=destroyRayFromEvent(e);if(!raycaster)return null;
    const roots=BrickBuilder.getPlacedObjects();if(!roots||!roots.length)return null;
    const rootSet=new Set(roots);
    const hits=raycaster.intersectObjects(roots,true);
    for(const hit of hits){
      let root=hit.object;
      while(root&&!rootSet.has(root))root=root.parent;
      if(root&&root.userData&&root.userData.partPlacement)return {root,hit,raycaster};
    }
    return null;
  }
  function isDestroyWorldEvent(e){
    const rect=renderer.domElement.getBoundingClientRect();
    if(!rect.width||!rect.height||e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)return false;
    const target=e.target;
    if(target&&target!==renderer.domElement&&typeof target.closest==='function'&&
       target.closest('#buildPanel,#bar,#hud,#touchControls,button,input,textarea,select,a,[role="button"]'))return false;
    return true;
  }
  function makeDestroyOutlineMaterial(pixels,color,alpha){
    const size=renderer.getDrawingBufferSize(destroyResolution);
    const material=new THREE.ShaderMaterial({
      uniforms:{outlinePixels:{value:pixels*Math.max(1,renderer.getPixelRatio?renderer.getPixelRatio():1)},resolution:{value:size.clone()},outlineColor:{value:new THREE.Color(color)},outlineAlpha:{value:alpha}},
      vertexShader:destroyOutlineVertex,fragmentShader:destroyOutlineFragment,
      side:THREE.BackSide,depthTest:true,depthWrite:false,transparent:alpha<1,toneMapped:false
    });
    destroyOutlineMaterials.push(material);return material;
  }
  function buildDestroyOutline(root){
    clearDestroyOutline();if(!root)return;
    const members=BrickBuilder.getConnectedParts(root);
    if(!members||!members.length)return;
    // Deux couches en pixels écran : halo rouge doux, puis trait corail net et épais.
    const halo=makeDestroyOutlineMaterial(8.5,0xff1028,.34);
    const edge=makeDestroyOutlineMaterial(4.8,0xff4050,1);
    for(const member of members){
      if(!member||!member.traverse)continue;
      member.traverse(source=>{
        if(!source.isMesh||!source.visible||!source.geometry||!source.geometry.attributes.normal)return;
        for(const material of [halo,edge]){
          const outline=new THREE.Mesh(source.geometry,material);
          outline.name='__destroyScreenOutline';outline.frustumCulled=source.frustumCulled;
          outline.matrixAutoUpdate=false;outline.matrix.copy(source.matrixWorld);outline.matrixWorld.copy(source.matrixWorld);
          outline.matrixWorldNeedsUpdate=false;outline.renderOrder=material===halo?997:998;
          outline.castShadow=false;outline.receiveShadow=false;outline.raycast=()=>{};
          // Le contour suit les véhicules et assemblages mobiles sans mettre à jour toute la scène.
          outline.onBeforeRender=()=>{outline.matrix.copy(source.matrixWorld);outline.matrixWorld.copy(source.matrixWorld);};
          scene.add(outline);destroyOutline.push(outline);
        }
      });
    }
    destroyedHoverRoot=root;
    if(!destroyOutline.length)clearDestroyOutline();
  }
  function processDestroyHover(){
    destroyMoveRaf=0;
    const e=destroyPointerEvent;destroyPointerEvent=null;
    if(!destroyMode||!e)return;
    if(!isDestroyWorldEvent(e)){if(destroyedHoverRoot)clearDestroyOutline();return;}
    const picked=destroyHit(e),nextRoot=picked&&picked.root;
    if(nextRoot===destroyedHoverRoot)return;
    if(!nextRoot){clearDestroyOutline();return;}
    buildDestroyOutline(nextRoot);
  }
  function updateDestroyOutline(e){
    if(!destroyMode)return;
    destroyPointerEvent={clientX:e.clientX,clientY:e.clientY,target:e.target};
    if(!destroyMoveRaf)destroyMoveRaf=requestAnimationFrame(processDestroyHover);
  }
  renderer.domElement.addEventListener('pointermove',updateDestroyOutline,{capture:true,passive:true});
  function onDestroyPointer(e){
    if(!destroyMode||e.button!==0||!isDestroyWorldEvent(e))return;
    if(e.pointerType==='touch'&&window.touchInput&&touchInput.active)return;
    e.preventDefault();e.stopImmediatePropagation();
    const picked=destroyHit(e);
    if(!picked){
      if(destroyHint)destroyHint.textContent='Aucune brique construite détectée sous le curseur. Réessaie au centre d’une pièce.';
      setDestroyMode(false);return;
    }
    const removed=BrickBuilder.destroyConnected(picked.root);
    if(!removed)console.warn('[Outil Détruire] aucune pièce supprimée : assemblage non reconnu.',picked.root);
    else console.info('[Outil Détruire] assemblage supprimé : '+removed+' pièce(s).');
    setDestroyMode(false);
  }
  window.addEventListener('pointerdown',onDestroyPointer,true);
  // ---------- onglets, ouverture / fermeture ----------
  function showTab(name){
    tab=name;
    tabs.forEach(b=>{const on=b.dataset.tab===name;b.classList.toggle('on',on);b.setAttribute('aria-selected',String(on));});
    groups.forEach(g=>{g.hidden=g.dataset.tab!==name;});
    syncButtons();
    body.scrollTop=0;
    relayout();
    if(name==='parts'){runPreviews();measureAll();}
  }
  function syncButtons(){
    const open=!panel.hidden;
    pieceBtn.setAttribute('aria-expanded',String(open&&tab==='parts'));
    colorBtn.setAttribute('aria-expanded',String(open&&tab==='color'));
  }
  function open(name){
    if(panel.hidden&&typeof closeTransientPanels==='function')closeTransientPanels();   // un seul menu à la fois
    panel.hidden=false;showTab(name||tab);refresh();
  }
  function close(){panel.hidden=true;}
  function toggle(name){if(!panel.hidden&&tab===name)close();else open(name);}
  new MutationObserver(()=>{syncButtons();if(!panel.hidden){relayout();runPreviews();}}).observe(panel,{attributes:true,attributeFilter:['hidden']});   // fermé par n'importe quel moyen : les boutons suivent

  tabs.forEach(b=>{b.onclick=()=>showTab(b.dataset.tab);});
  closeBtn.onclick=()=>{close();pieceBtn.focus();};
  // Plus de fermeture au clic ailleurs : en construction on clique sans arrêt dans le monde. Fermeture : ✕, Échap, bouton de la barre.
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&destroyMode){setDestroyMode(false);e.stopPropagation();}if(e.key==='Escape'&&!panel.hidden){close();pieceBtn.focus();}});
  // après un clic souris, le bouton rend le focus (sinon Espace / flèches resteraient captés par lui) ; la recherche garde le sien
  panel.addEventListener('click',e=>{const b=e.target.closest('button');if(b&&e.detail>0)b.blur();});

  // La molette défile le menu et ne zoome pas la caméra : l'événement est arrêté avant les gestionnaires du jeu (capture sur window,
  // enregistré tôt) et à la sortie du panneau. Le défilement natif n'est pas empêché ; overscroll-behavior retient la fin de course.
  window.addEventListener('wheel',e=>{if(!panel.hidden&&panel.contains(e.target))e.stopImmediatePropagation();},{capture:true,passive:true});
  panel.addEventListener('wheel',e=>e.stopPropagation(),{passive:true});

  // ---------- mise à jour (appelée par ui()) ----------
  let lastSel,lastHex=null;
  const mark=(item,on)=>{item.button.classList.toggle('on',on);item.button.setAttribute('aria-pressed',String(on));if(item.e)paintElem(item.e);};   // la tuile 3D passe en bleu clair quand la pièce est choisie
  function refresh(){
    if(!built)return;
    const selected=BrickBuilder.selectedId,hex=COLORS[color];
    if(selected&&selected!==lastSelected){if(lastSelected!==null)rememberRecent(selected);lastSelected=selected;}   // aussi quand la pièce change au clavier (1-4)
    // seules les cartes concernées sont touchées (avant : toutes les cartes à chaque appel de ui())
    if(selected!==lastSel){
      const was=lastSel&&byId.get(lastSel),now=selected&&byId.get(selected);
      if(was)mark(was,false);
      if(now)mark(now,true);
      lastSel=selected;
    }
    if(hex!==lastHex){
      items.forEach(item=>item.button.classList.toggle('stale',!!item.img&&item.key!==hex));
      lastHex=hex;
    }
    if(dot)Palette.paint(dot,COLORS[color]);   // pastille de couleur (damier pour les couleurs transparentes)
    showCaption(null);
    if(showing())runPreviews();
  }

  window.BuildMenu=Object.freeze({toggle,open,close,refresh,build,_fitView:fitView});
  showTab('parts');
  loadProtos();   // pièces LDraw du plateau (sol, plateaux, tiles, cadre) : chargées une fois, rendu dès qu'elles sont prêtes
  BrickBuilder.initialize().then(()=>{build();if(typeof ui==='function')ui();}).catch(()=>{});   // l'erreur est déjà affichée par app.js
})();

