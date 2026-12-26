const colorPalette=makePalette(colorOptions,()=>color,i=>{color=i;ui();});   // palette globale (palette.js)
function closeTransientPanels(){
  buildPanel.hidden=true;
  settingsPanel.hidden=true;settingsBtn.setAttribute('aria-expanded','false');
  const cp=document.getElementById('charPanel'),cb=document.getElementById('charBtn'),np=document.getElementById('netPanel'),jb=document.getElementById('joinBtn');
  if(cp)cp.hidden=true;if(cb)cb.setAttribute('aria-expanded','false');
  if(np&&!np.hidden){np.hidden=true;if(jb)jb.setAttribute('aria-expanded','false');}
}
function setBuildMode(enabled){
  if(build===enabled)return;
  build=enabled;
  closeTransientPanels();
  if(build){if(document.pointerLockElement&&document.exitPointerLock)document.exitPointerLock();}   // construction : curseur libre
  else if(typeof requestGameLock==='function')requestGameLock();                                    // retour au jeu : souris recapturée
  ui();
}
modeBtn.onclick=()=>setBuildMode(!build);
// Menu de construction : voir build-menu.js (ouvre / referme le panneau, un seul menu à la fois)
pieceBtn.onclick=()=>{if(window.BuildMenu)BuildMenu.toggle('parts');};
colorBtn.onclick=()=>{if(window.BuildMenu)BuildMenu.toggle('color');};
// après un clic souris, le bouton garde le focus : Espace (saut) le réactiverait et les touches de déplacement seraient ignorées
bar.addEventListener('click',e=>{const b=e.target.closest('button');if(b&&e.detail>0)b.blur();});
document.getElementById('newWorldBtn').onclick=()=>{
  settingsPanel.hidden=true;settingsBtn.setAttribute('aria-expanded','false');newWorld();
};
const firstPersonFovInput=document.getElementById('firstPersonFov');
const firstPersonFovValue=document.getElementById('firstPersonFovValue');
let firstPersonFov=85;
try{const savedFov=Number(localStorage.getItem('lego.firstPersonFov'));if(Number.isFinite(savedFov)&&savedFov>=60&&savedFov<=115)firstPersonFov=savedFov;}catch(e){}
if(firstPersonFovInput){
  firstPersonFovInput.value=String(firstPersonFov);
  if(firstPersonFovValue)firstPersonFovValue.textContent=firstPersonFov+'°';
  firstPersonFovInput.addEventListener('input',()=>{
    firstPersonFov=Math.max(60,Math.min(115,Number(firstPersonFovInput.value)||85));
    if(firstPersonFovValue)firstPersonFovValue.textContent=firstPersonFov+'°';
    try{localStorage.setItem('lego.firstPersonFov',String(firstPersonFov));}catch(e){}
  });
}
settingsBtn.onclick=()=>{
  const open=settingsPanel.hidden;
  if(open)closeTransientPanels();
  settingsPanel.hidden=!open;
  settingsBtn.setAttribute('aria-expanded',String(!settingsPanel.hidden));
};
fxToggle.onchange=()=>{useFX=fxToggle.checked;if(useFX&&fxApi)fxApi.set(0);perfSlow=0;ui();};
rotationToggle.onchange=()=>{rot=rotationToggle.checked?1:0;ui();};
document.addEventListener('pointerdown',e=>{
  if(!bar.contains(e.target)){
    settingsPanel.hidden=true;settingsBtn.setAttribute('aria-expanded','false');
  }
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!settingsPanel.hidden){settingsPanel.hidden=true;settingsBtn.setAttribute('aria-expanded','false');settingsBtn.focus();}
});
function ui(){
  if(window.syncLockHint)syncLockHint();
  modeName.textContent=build?'Construction':'Classique';
  modeBtn.title='Passer en mode '+(build?'Classique':'Construction');
  modeBtn.setAttribute('aria-label',modeBtn.title);
  modeBtn.classList.toggle('on',build);modeBtn.setAttribute('aria-pressed',String(build));
  buildTools.hidden=!build;classicTools.hidden=build;
  const selectedPart=window.BrickBuilder&&BrickBuilder.selectedPart();
  pieceName.textContent=selectedPart?selectedPart.name:'Chargement des pièces…';   // le détail des connecteurs est dans la légende du menu
  if(window.BuildMenu)BuildMenu.refresh();
  colorName.textContent=NAMES[color];Palette.paint(colorChip,COLORS[color]);
  fxToggle.checked=useFX;fxToggle.disabled=!composer;
  rotationToggle.checked=!!rot;
  colorPalette.refresh();
}
var gradePass=null,fxApi=null,bloomPass=null;
// Réglages de performance (voir gfx-settings.js) : gfxAuto = coupure automatique des effets si la machine est lente ; gfxEnv = recalcul périodique des reflets.
var gfxAuto=true,gfxEnv=true;
// SSAO à demi-résolution (passe de normales, calcul et flou) : l'occlusion est un effet doux et déjà flouté, la différence est
// imperceptible, mais le coût en pixels est divisé par 4 (c'est de loin l'effet le plus cher). L'image de base reste en pleine résolution.
const SSAO_HALF=true;
const SSAO_AUTORISE=true;    // les réglages graphiques et le préréglage Élevé gardent le SSAO actif
const DAYFX={envT:99,white:new THREE.Color(.98,.91,.79),dusk:new THREE.Color(1,.52,.26),moon:new THREE.Color(.50,.64,1),
  skyDusk:new THREE.Color(1,.74,.72),skyNight:new THREE.Color(.20,.28,.56),ground:new THREE.Color(0x9bb26a),groundDusk:new THREE.Color(.62,.44,.34),
  fillDusk:new THREE.Color(.70,.55,.95),fogWarm:new THREE.Color(0xFFB27F),fogNight:new THREE.Color(0x080D24).convertSRGBToLinear(),
  a:new THREE.Vector3(),b:new THREE.Vector3(),c:new THREE.Vector3(),d:new THREE.Vector3(),e:new THREE.Vector3(),f:new THREE.Vector3(),
  envSun:new THREE.Vector3(),envNight:0,envWarm:0,envFirst:true};
function setupFX(){
  try{
    if(!(THREE.EffectComposer&&THREE.RenderPass&&THREE.SSAOPass&&THREE.ShaderPass&&THREE.UnrealBloomPass&&THREE.FXAAShader))return;
    composer=new THREE.EffectComposer(renderer);

    // Ambient occlusion d'origine, avec la passe de normales synchronisée sur
    // l'animation des jambes pour éviter l'ancienne silhouette fantôme.
    const ssao=new THREE.SSAOPass(scene,cam,innerWidth,innerHeight);
    ssao.kernelRadius=1.5;
    ssao.minDistance=.0006;
    ssao.maxDistance=.008;
    // Fondu de l'occlusion avec la distance : à mi-distance la passe (demi-résolution, normales simplifiées) ne résout plus les joints de briques,
    // et l'occlusion devient des taches en quadrillage sur les murs. On l'atténue entre SSAO_FADE_NEAR et SSAO_FADE_FAR (unités monde) : elle
    // disparaît avant la zone où les chunks sont exclus de la passe (SSAO_SKIP_TIER), donc aucune cassure visible. Sans effet (avec avertissement)
    // si cette version de three.js a un shader SSAO différent.
    const SSAO_FADE_NEAR=14,SSAO_FADE_FAR=38;
    let ssaoFadeOn=false;   // vrai seulement si le fondu est bien installé : le tri par distance de la passe de normales en dépend
    try{
      const sm=ssao.ssaoMaterial,tail=/gl_FragColor\s*=\s*vec4\(\s*vec3\(\s*1\.0\s*-\s*occlusion\s*\)\s*,\s*1\.0\s*\)\s*;/;
      if(sm&&tail.test(sm.fragmentShader)&&/float\s+viewZ\s*=/.test(sm.fragmentShader)){
        sm.fragmentShader='uniform vec2 uFade;\n'+sm.fragmentShader.replace(tail,'occlusion*=1.0-smoothstep(uFade.x,uFade.y,-viewZ);\n\t\tgl_FragColor = vec4( vec3( 1.0 - occlusion ), 1.0 );');
        sm.uniforms.uFade={value:new THREE.Vector2(SSAO_FADE_NEAR,SSAO_FADE_FAR)};sm.needsUpdate=true;ssaoFadeOn=true;
      }else console.warn('[Rendu] SSAO : fondu avec la distance non appliqué (shader inattendu, three r'+THREE.REVISION+')');
    }catch(err){console.warn('[Rendu] SSAO : fondu avec la distance ignoré :',err);}
    if(window.__brickMakeSSAOMaterial){
      // Selon la version de three.js, SSAOPass dessine aussi une passe de profondeur séparée (depthMaterial) :
      // elle doit suivre la pose animée des jambes au même titre que la passe de normales.
      const swap=(name,kind)=>{
        const old=ssao[name];if(!old)return null;
        const m=window.__brickMakeSSAOMaterial(kind);m.blending=old.blending;
        old.dispose();ssao[name]=m;return m;
      };
      window.__brickSSAONormalMaterial=swap('normalMaterial','normal');
      swap('depthMaterial','depth');
      console.info('[Rendu] SSAO : three r'+THREE.REVISION+', passe de profondeur séparée : '+(ssao.depthMaterial?'oui':'non'));
    }
    // La passe de normales du SSAO redessine TOUTE la scène une seconde fois. Au-delà de SSAO_SKIP_TIER (valeur actuelle 1 : tout ce qui est plus loin que le niveau de détail le plus proche ; 6,5 chunks = ancienne valeur) l'occlusion ambiante est invisible (noyau de 2 unités, brume déjà présente) : ces chunks sont masqués pour cette passe seulement,
    // ce qui retire des centaines d'appels de dessin. Leurs pixels sont traités comme le ciel (pas d'occlusion) ; l'image principale reste identique.
    // Mettre 1 pour gagner davantage (le terrain à pastilles « mid » perd alors aussi son occlusion), 99 pour désactiver.
    const SSAO_SKIP_TIER=1;
    // PERF (le goulot est le CPU : ~7 µs par appel de dessin, et la passe de normales redessine le décor une 2e fois). Quand le fondu ci-dessus est
    // installé, l'occlusion vaut exactement 0 au-delà de SSAO_FADE_FAR en profondeur de vue ; un pixel proche n'est influencé que par des occluseurs situés à
    // moins de kernelRadius + maxDistance·(far−near) derrière lui. Tout objet entièrement plus loin que SSAO_CULL_DEPTH ne peut donc rien changer
    // au résultat : on ne le dessine pas dans cette passe (image identique, centaines d'appels en moins). Les bâtiments instanciés (batches) des
    // chunks exclus étaient jusqu'ici redessinés : ils sont désormais masqués aussi. Sans le fondu, comportement d'origine (meshes seulement).
    const SSAO_CULL_DEPTH=()=>SSAO_FADE_FAR+ssao.kernelRadius+ssao.maxDistance*(cam.far-cam.near)+1;
    window.__aoSwapMaxTier=1;   // seuls les chunks encore dessinés dans la passe ont besoin de la variante légère (voir core.js)
    if(typeof ssao.renderOverride==='function'){
      const baseOverride=ssao.renderOverride,hiddenMeshes=[];
      // vrai si le mesh est entièrement au-delà de `lim` devant la caméra (profondeur de vue) ; sans sphère fiable : on le garde (faux)
      const beyond=(m,px,py,pz,fx,fy,fz,lim)=>{
        const s=m.isInstancedMesh?m.boundingSphere:(m.geometry&&m.geometry.boundingSphere);if(!s)return false;
        const e=m.matrixWorld.elements,c=s.center;
        const x=e[0]*c.x+e[4]*c.y+e[8]*c.z+e[12],y=e[1]*c.x+e[5]*c.y+e[9]*c.z+e[13],z=e[2]*c.x+e[6]*c.y+e[10]*c.z+e[14];
        const k=Math.max(Math.sqrt(e[0]*e[0]+e[1]*e[1]+e[2]*e[2]),Math.sqrt(e[4]*e[4]+e[5]*e[5]+e[6]*e[6]),Math.sqrt(e[8]*e[8]+e[9]*e[9]+e[10]*e[10]));
        return (x-px)*fx+(y-py)*fy+(z-pz)*fz-s.radius*k>lim;
      };
      const standaloneCull={px:0,py:0,pz:0,fx:0,fy:0,fz:0,lim:0};
      const cullStandalone=m=>{
        if(!m.isMesh||!m.visible||(m.userData&&m.userData.__brickChunkObject))return;
        if(beyond(m,standaloneCull.px,standaloneCull.py,standaloneCull.pz,standaloneCull.fx,standaloneCull.fy,standaloneCull.fz,standaloneCull.lim)){
          m.visible=false;hiddenMeshes.push(m);SS.hiddenStandalone++;
        }
      };
      const SS={frames:0,hiddenTier:0,hiddenDepth:0,hiddenStandalone:0,keptTier0:0,calls:0,tris:0,ms:0,cullDepth:0,fadeOn:ssaoFadeOn};   // mesure réelle de CETTE passe : window.BrickSSAOStats()
      window.BrickSSAOStats=()=>{console.table(SS);return SS;};
      const hideList=(list,far,px,py,pz,fx,fy,fz,lim)=>{
        if(!list)return;
        for(let i=0;i<list.length;i++){const m=list[i];if(!m)continue;
          if(!m.visible)continue;
          if(far){m.visible=false;hiddenMeshes.push(m);SS.hiddenTier++;}
          else if(beyond(m,px,py,pz,fx,fy,fz,lim)){m.visible=false;hiddenMeshes.push(m);SS.hiddenDepth++;}
          else SS.keptTier0++;}
      };
      ssao.renderOverride=function(){
        hiddenMeshes.length=0;SS.hiddenTier=SS.hiddenDepth=SS.hiddenStandalone=SS.keptTier0=0;
        const chunks=window.__brickChunks||(typeof extensionChunks!=='undefined'?extensionChunks:null);
        SS.chunks=chunks?chunks.size:-1;
        window.__aoSwapMaxTier=(chunks&&ssaoFadeOn)?SSAO_SKIP_TIER-1:1;   // sans tri fiable, on garde l'échange d'origine (niveaux 0 et 1)
        const e=cam.matrixWorld.elements,fx=-e[8],fy=-e[9],fz=-e[10],px=e[12],py=e[13],pz=e[14],lim=ssaoFadeOn?SSAO_CULL_DEPTH():Infinity;
        standaloneCull.px=px;standaloneCull.py=py;standaloneCull.pz=pz;standaloneCull.fx=fx;standaloneCull.fy=fy;standaloneCull.fz=fz;standaloneCull.lim=lim;
        // zones lointaines regroupées (core.js) : exclues de la passe de normales, comme leurs chunks
        if(window.__brickFarRegions)for(const r of window.__brickFarRegions.values())if(r.mesh&&r.mesh.visible){r.mesh.visible=false;hiddenMeshes.push(r.mesh);}
        if(chunks){
          for(const c of chunks.values()){
            if(c.tier>=SSAO_SKIP_TIER){hideList(c.meshes,true);if(ssaoFadeOn)hideList(c.batches,true);}
            else if(ssaoFadeOn){hideList(c.meshes,false,px,py,pz,fx,fy,fz,lim);hideList(c.batches,false,px,py,pz,fx,fy,fz,lim);}
          }
        }
        // Le fondu du SSAO vaut zéro au-delà de lim. Appliquer le même test aux
        // objets hors chunks (assemblages et trafic) évite de les redessiner dans
        // la passe de normales, tout en les gardant intacts dans l'image principale.
        if(ssaoFadeOn&&chunks){
          const roots=scene.children;
          for(let i=0;i<roots.length;i++){
            const root=roots[i],ud=root.userData||{};
            if(!root.visible||root.isLight||ud.__brickChunkRoot||ud.__brickChunkObject)continue;
            root.traverse(cullStandalone);
          }
        }
        if(typeof aoNormalPassSwap==='function')aoNormalPassSwap();   // pièces instanciées en variante légère pendant cette passe seulement (voir core.js)
        const inf=renderer.info,c0=inf.render.calls,t0=inf.render.triangles,p0=performance.now();
        try{return baseOverride.apply(this,arguments);}
        finally{
          SS.ms=performance.now()-p0;SS.frames++;SS.cullDepth=ssaoFadeOn?SSAO_CULL_DEPTH():0;
          SS.calls=inf.autoReset?inf.render.calls:inf.render.calls-c0;SS.tris=inf.autoReset?inf.render.triangles:inf.render.triangles-t0;   // autoReset : le dernier render() ne compte que cette passe
          if(typeof aoNormalPassRestore==='function')aoNormalPassRestore();for(let i=0;i<hiddenMeshes.length;i++)hiddenMeshes[i].visible=true;hiddenMeshes.length=0;
        }
      };
    }
    // SSAOPass parcourt TOUTE la scène (≈ 2 900 objets racine) deux fois par image (overrideVisibility / restoreVisibility) pour masquer les lignes et
    // les points, et remplit puis vide une Map de 2 900 entrées (temps + ramasse-miettes). Les meshes feuilles (chunks, pièces instanciées) ne sont
    // ni des lignes ni des points : leur visibilité n'est jamais modifiée par cette passe, on les saute. Résultat strictement identique.
    // Sans effet si cette version de three.js n'a pas ces méthodes (aucune modification dans ce cas).
    if(ssao._visibilityCache instanceof Map&&typeof ssao.overrideVisibility==='function'){
      ssao.overrideVisibility=function(){
        const cache=this._visibilityCache,sc=this.scene;
        const walk=o=>{
          if(o.isMesh&&o.children.length===0)return;
          cache.set(o,o.visible);if(o.isPoints||o.isLine)o.visible=false;
          const c=o.children;for(let i=0;i<c.length;i++)walk(c[i]);
        };
        walk(sc);
      };
    }
    if(SSAO_HALF){
      const baseSetSize=ssao.setSize.bind(ssao);
      ssao.setSize=function(w,h){baseSetSize(Math.max(1,Math.ceil(w/2)),Math.max(1,Math.ceil(h/2)));this.beautyRenderTarget.setSize(w,h);this.width=w;this.height=h;};
    }
    // Anti-aliasing matériel (MSAA 4x) de l'image de base : avec le compositeur, l'option « antialias » du renderer ne lisse pas la scène.
    const beauty=ssao.beautyRenderTarget;
    if(window.__brickAA===true&&renderer.capabilities.isWebGL2&&THREE.WebGLMultisampleRenderTarget&&beauty&&!beauty.depthTexture){
      const msaa=new THREE.WebGLMultisampleRenderTarget(beauty.width,beauty.height,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
      msaa.samples=4;beauty.dispose();ssao.beautyRenderTarget=msaa;
    }
    // Passe de secours : sur une machine trop lente on retire d'abord le SSAO seul (étalonnage, bloom et FXAA restent : l'image
    // garde ses couleurs) ; avant, on coupait TOUS les effets d'un coup, ce qui changeait complètement l'image.
    const sceneFallback=new THREE.RenderPass(scene,cam);sceneFallback.enabled=false;
    composer.addPass(sceneFallback);
    composer.addPass(ssao);
    fxApi={stage:0,set(n){this.stage=n;ssao.enabled=n===0;sceneFallback.enabled=n>=1;}};
    if(!SSAO_AUTORISE)fxApi.set(1);

    // Étalonnage final : épaule douce sur le canal le plus fort (la teinte est conservée, contrairement à l'ACES par canal qui
    // désaturait), gamma, saturation, léger contraste en S, ombres froides / lumières chaudes, vignettage discret.
    gradePass=new THREE.ShaderPass({uniforms:{tDiffuse:{value:null},night:{value:0},warm:{value:0},glow:{value:0},aspect:{value:1},sunUV:{value:new THREE.Vector2(.5,.5)}},
      vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:`uniform sampler2D tDiffuse;uniform float night,warm,glow,aspect;uniform vec2 sunUV;varying vec2 vUv;
float hh(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){vec3 c=texture2D(tDiffuse,vUv).rgb*${LOOK.exposure.toFixed(3)};
vec2 sd=(vUv-sunUV)*vec2(aspect,1.);float sr=length(sd);
c+=vec3(1.,.72,.42)*(exp(-sr*sr*14.)*.05+exp(-sr*2.2)*.05)*glow;           // voile chaud discret (le gros de la lueur est dans le ciel : il est masqué par le relief)
c*=mix(vec3(1.),vec3(1.06,.97,.87),warm);                                    // heure dorée : lumières plus chaudes
float ln=dot(c,vec3(.2126,.7152,.0722));
c=mix(c,vec3(ln)*vec3(.60,.80,1.28),night*.55);c*=1.+night*.5;               // nuit : teinte lunaire bleutée, un peu relevée
float m=max(c.r,max(c.g,c.b));float k=${LOOK.knee.toFixed(3)};
if(m>k){float t=k+(1.-k)*(1.-exp(-(m-k)/(1.-k)));c*=t/m;}
c=pow(c,vec3(1./2.2));
float l=dot(c,vec3(.299,.587,.114));c=clamp(mix(vec3(l),c,${LOOK.saturation.toFixed(3)}),0.,1.);
c+=(c*c*(3.-2.*c)-c)*${LOOK.contrast.toFixed(3)};
l=dot(c,vec3(.299,.587,.114));float hi=smoothstep(.45,1.,l),lo=1.-smoothstep(0.,.45,l);
c+=(vec3(.025,.012,-.012)*hi+vec3(-.02,-.004,.05)*lo)*${LOOK.split.toFixed(3)};
vec2 q=vUv-.5;c*=1.-dot(q,q)*.16;
c+=(hh(gl_FragCoord.xy)-.5)/255.;                                            // tramage : plus de bandes dans les dégradés du ciel
gl_FragColor=vec4(clamp(c,0.,1.),1.);}`});
    composer.addPass(gradePass);

    // Bloom conservé avec ses réglages d'origine : il n'était pas nécessaire
    // de le supprimer pour corriger le décalage de la passe SSAO.
    bloomPass=new THREE.UnrealBloomPass(new THREE.Vector2(Math.ceil(innerWidth/2),Math.ceil(innerHeight/2)),.17,.55,.96);
    composer.addPass(bloomPass);
    fxaa=new THREE.ShaderPass(THREE.FXAAShader);
    composer.addPass(fxaa);
  }catch(e){
    console.error('[Rendu] Initialisation des effets impossible :',e);
    composer=null;
    window.__brickSSAONormalMaterial=null;
  }
  window.__brickRecreateFX=function(){setupFX();resize();};   // recréer le compositeur (nouveau renderer, nouveaux rendertargets) après un changement d'anti-aliasing
}
function resize(ratioChanged){   // ratioChanged : composer.setPixelRatio redimensionne déjà les cibles (avant : deux réallocations à chaque ajustement)
  renderer.setSize(innerWidth,innerHeight);cam.aspect=innerWidth/innerHeight;cam.updateProjectionMatrix();
  if(composer){
    if(ratioChanged===true&&composer.setPixelRatio)composer.setPixelRatio(renderer.getPixelRatio());else composer.setSize(innerWidth,innerHeight);
    const pr=renderer.getPixelRatio();fxaa.material.uniforms['resolution'].value.set(1/(innerWidth*pr),1/(innerHeight*pr));
  }
}
addEventListener('resize',()=>resize());resize();setupFX();resize();ui();
const WORLD_SAVE_KEY='brickworld.world.v1';
// Une sauvegarde valide existe-t-elle ? Alors on ne génère PAS de monde aléatoire au démarrage : restoreWorldSave() générera
// directement le bon monde (avant : monde aléatoire + chunks + spawn, puis régénération et téléportation = lag de quelques secondes).
const initialSeed=(()=>{try{const d=JSON.parse(localStorage.getItem(WORLD_SAVE_KEY)||'null');return d&&d.version===1&&Number.isFinite(d.seed)&&window.BrickBuilder?d.seed:null;}catch(e){return null;}})();
window.__worldLoading=initialSeed!==null;
let worldSaveReady=false,worldSaveClock=0,lastWorldSave='';
const orphanSpecs=[];
// Sauvegarde incrémentale. Avant : toutes les 2 s, sérialisation de TOUTES les pièces (+ parcours de la scène entière) puis
// réécriture d'un blob localStorage de plusieurs centaines de Ko dès que le joueur avait bougé : un accroc régulier,
// de plus en plus long à mesure que le monde se remplit. Maintenant : le blob des pièces n'est reconstruit et réécrit
// que si les pièces (ou la graine) ont changé ; la position du joueur est écrite à part, dans une toute petite entrée.
const WORLD_PLAYER_KEY=WORLD_SAVE_KEY+'.player';
let savedPartsKey='',savedPlayerJson='';
function saveWorldNow(){
  if(!worldSaveReady||!window.BrickBuilder)return;
  try{
    const seedValue=typeof seed==='number'?seed:null;
    const player={x:pl.x,y:pl.y,z:pl.z,heading:pl.heading||0};
    const key=BrickBuilder.version+'|'+orphanSpecs.length+'|'+seedValue;
    if(key!==savedPartsKey){
      const parts=BrickBuilder.serialize().map(({moving,...spec})=>spec).concat(orphanSpecs);   // + pièces de la sauvegarde qu'on n'a pas pu charger : jamais perdues
      const json='{"version":1,"seed":'+JSON.stringify(seedValue)+',"player":'+JSON.stringify(player)+',"parts":'+JSON.stringify(parts)+'}';
      if(json!==lastWorldSave){localStorage.setItem(WORLD_SAVE_KEY,json);lastWorldSave=json;}
      savedPartsKey=key;   // seulement après une écriture réussie : en cas d'échec (quota…), on réessaie au prochain tour
    }
    const playerJson=JSON.stringify({seed:seedValue,x:player.x,y:player.y,z:player.z,heading:player.heading});
    if(playerJson!==savedPlayerJson){localStorage.setItem(WORLD_PLAYER_KEY,playerJson);savedPlayerJson=playerJson;}
  }catch(error){console.warn('[Sauvegarde] Monde non sauvegardé :',error);}
}
// Restauration des pièces du joueur. Avant : « for … await addRemote(spec) » = une pièce à la fois, chacune attendant le chargement de son
// type (.dat, connecteurs, scan, boîtes de collision) avant que la suivante ne démarre → maisons et véhicules apparaissaient pièce par pièce,
// avec un accroc à chaque ajout. Maintenant, comme prepareAssembly :
//  1) preloadParts : tous les types distincts sont chargés d'abord (en parallèle, sans rien poser) ;
//  2) les pièces sont posées par tranches : dans une tranche, aucune image n'est dessinée entre deux pièces (les types sont en cache) ;
//  3) flushSettle : l'équilibre de la structure est évalué une seule fois, ici, et non en pleine partie après le chargement.
// L'ordre des pièces non chargées (orphanSpecs) reste celui de la sauvegarde. Progression : window.__worldLoadProgress = {done,total}.
const RESTORE_SLICE=40;
async function restoreParts(specs){
  const total=specs.length,failed=[];window.__worldLoadProgress={done:0,total};
  try{await BrickBuilder.preloadParts(specs.map(spec=>spec&&spec.id));}
  catch(error){console.warn('[Sauvegarde] Préchargement des pièces incomplet :',error&&error.message||error);}
  for(let i=0;i<total;i+=RESTORE_SLICE){
    const slice=specs.slice(i,i+RESTORE_SLICE);
    let results;
    try{results=await BrickBuilder.addRemoteBatch(slice);}
    catch(error){console.warn('[Sauvegarde] Tranche non chargée (conservée dans la sauvegarde) :',error&&error.message||error);results=[];}
    slice.forEach((spec,j)=>{if(!results[j]&&spec&&spec.kind==='part')failed.push(spec);});
    window.__worldLoadProgress.done=Math.min(total,i+slice.length);
    await new Promise(resolve=>requestAnimationFrame(resolve));   // une image entre deux tranches : l'écran reste vivant
  }
  failed.forEach(spec=>orphanSpecs.push(spec));
  if(typeof BrickBuilder.flushSettle==='function')BrickBuilder.flushSettle();
}
async function restoreWorldSave(){
  let data;try{data=JSON.parse(localStorage.getItem(WORLD_SAVE_KEY)||'null');}catch(e){return;}
  if(!data||data.version!==1)return;
  try{   // position la plus récente (entrée séparée) : valable seulement pour le même monde
    const latest=JSON.parse(localStorage.getItem(WORLD_PLAYER_KEY)||'null');
    if(latest&&latest.seed===(typeof data.seed==='number'?data.seed:null)&&[latest.x,latest.y,latest.z].every(Number.isFinite))data.player={x:latest.x,y:latest.y,z:latest.z,heading:latest.heading};
  }catch(e){}
  try{
    if(Number.isFinite(data.seed)){bootStage(.6,'Création du relief et des villes');await bootPaint();generateWorld(data.seed);}
    // Le joueur est placé (et figé, voir la boucle) dès que le bon monde existe : plus de passage par un spawn aléatoire.
    if(data.player&&[data.player.x,data.player.y,data.player.z].every(Number.isFinite)){
      pl.x=data.player.x;pl.y=data.player.y;pl.z=data.player.z;pl.vy=0;if(Number.isFinite(data.player.heading))pl.heading=data.player.heading;
      window.__loadPos={x:pl.x,y:pl.y,z:pl.z};
      ST.camX=pl.x;ST.camY=pl.y+2.8+characterDimensions().offset;ST.camZ=pl.z;
      syncExtensionChunks(true);
    }
    if(Array.isArray(data.parts)){
      // Chaque pièce est chargée isolément : un fichier .dat manquant n'interrompt plus la restauration. Les pièces non
      // chargées sont gardées (orphanSpecs) et réécrites à chaque sauvegarde, au lieu d'être effacées.
      bootStage(.8,'Reconstruction de tes constructions ('+data.parts.length+' pièces)');await bootPaint();
      BrickBuilder.holdSettle(true);   // pas de chute pendant que la structure se reconstruit
      try{
        await restoreParts(data.parts);
      }finally{BrickBuilder.holdSettle(false);}   // puis les pièces restées en l'air tombent
    }
    if(data.player&&[data.player.x,data.player.y,data.player.z].every(Number.isFinite)){pl.x=data.player.x;pl.y=data.player.y;pl.z=data.player.z;if(Number.isFinite(data.player.heading))pl.heading=data.player.heading;}
    syncExtensionChunks(true);
    lastWorldSave=JSON.stringify(data);
  }catch(error){console.warn('[Sauvegarde] Restauration partielle :',error);}
}
if(window.BrickBuilder){
  BrickBuilder.initialize().then(async()=>{window.__builderReady=true;bootStage(.35,'Chargement des pièces du monde');await partsReady;await restoreWorldSave();worldSaveReady=true;window.__worldLoading=false;ui();saveWorldNow();})
    .catch(error=>{window.__trafficProgress={done:0,total:0};console.error('Catalogue de construction indisponible :',error);typeOptions.textContent='Impossible de charger les pièces : '+error.message;
      window.__worldLoading=false;if(!worldReady&&typeof startRandomWorld==='function')partsReady.then(()=>startRandomWorld()).catch(()=>{});});   // secours : jamais de page sans monde
}
window.addEventListener('beforeunload',saveWorldNow);
window.addEventListener('pagehide',saveWorldNow);   // iOS / PWA : beforeunload n'est pas déclenché de façon fiable
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')saveWorldNow();});   // requestAnimationFrame s'arrête en arrière-plan : la sauvegarde périodique (2 s) aussi
renderer.shadowMap.autoUpdate=true;   // recalcul des ombres à chaque image pour suivre les animations sans saccades
// Qualité FIXE (pas d'adaptatif qui floute l'écran)
  const PR_MAX=Math.min(devicePixelRatio,1.2);
  renderer.setPixelRatio(PR_MAX);
  const SHADOW_SIZE=1536;
  function setShadowSize(n){
    const s=sun.shadow;if(s.mapSize.x===n)return;
    s.mapSize.set(n,n);
    s.normalBias=.03*1536/n;
    if(s.map){s.map.dispose();s.map=null;}
    if(s.mapPass){s.mapPass.dispose();s.mapPass=null;}
    renderer.shadowMap.needsUpdate=true;
  }
  setShadowSize(SHADOW_SIZE);
  let frameN=0;

  // ---------- Mouvement : inertie, course, saut variable, animations procédurales ----------
// Le monde n'est plus généré qu'avec de vraies pièces LDraw (world-parts.js) : on attend leur chargement avant la première génération.
const partsReady=window.WorldParts?WorldParts.ready():Promise.reject(new Error('world-parts.js non chargé'));
function startRandomWorld(){generateWorld((Math.random()*2147483647)|0);syncExtensionChunks(true);}
partsReady.then(async()=>{if(initialSeed===null){bootStage(.6,'Création du relief et des villes');await bootPaint();startRandomWorld();}})
  .catch(error=>{window.__worldLoading=false;console.error('[Monde] Pièces LDraw indisponibles, monde non généré :',error);const el=document.getElementById('seed');if(el)el.textContent='Pièces LDraw introuvables : lancer node tools/fetch-parts.mjs';});
const vel={x:0,z:0},lerpK=(r,dt)=>1-Math.exp(-r*dt);
const characterDimensions=()=>window.getCharacterDimensions?window.getCharacterDimensions():{height:4.9,offset:0};
const ST={coyote:0,buf:0,held:false,cut:false,sq:0,st:0,lean:0,roll:0,step:0,shake:0,phase:0,airK:0,wasG:true,dust:0,t:0,
  camX:pl.x,camY:pl.y+2.8+characterDimensions().offset,camZ:pl.z,fov:55,dead:false,deadTimer:0,invuln:0,deathDebris:[]};
var flashMaterials=[],seenMaterials=new Set(),hitRedMaterial=new THREE.Color(Palette.game.hitFlash);
fig.traverse(mesh=>{
  if(!mesh.isMesh)return;
  const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
  materials.forEach(material=>{
    if(material.color&&!seenMaterials.has(material)){
      seenMaterials.add(material);flashMaterials.push({material,color:material.color.clone()});
    }
  });
});
// Petits éclats de brique (atterrissage, course)
const dustGeo=new THREE.BoxGeometry(.18,.18,.18),dust=[];
for(let i=0;i<20;i++){const m=new THREE.Mesh(dustGeo,new THREE.MeshStandardMaterial({color:lin(Palette.game.dust),roughness:.6,transparent:true}));
  m.visible=false;scene.add(m);dust.push({m,life:0,max:1,vx:0,vy:0,vz:0});}
const deathSound=new Audio('assets/break.mp3');
deathSound.preload='auto';
function puff(n,spread,up){
  for(let i=0;i<n;i++){const o=dust.find(q=>q.life<=0);if(!o)return;const a=Math.random()*6.283,sp=spread*(.4+Math.random());
    o.life=o.max=.45+Math.random()*.25;o.m.position.set(pl.x+Math.cos(a)*.4,pl.y+.12,pl.z+Math.sin(a)*.4);
    o.vx=Math.cos(a)*sp;o.vz=Math.sin(a)*sp;o.vy=up*(.5+Math.random());o.m.visible=true;o.m.rotation.set(Math.random()*3,Math.random()*3,0);}
}
function die(){
  if(ST.dead)return;
  const wallet=typeof window.getStuds==='function'?window.getStuds():0;const dropped=Math.min(2000,Math.floor(wallet/2/10)*10);
  if(dropped>0){if(window.spendStuds)window.spendStuds(dropped);if(window.spawnStudDrop)window.spawnStudDrop(pl.x,pl.y,pl.z,dropped,{owner:'player'});}
  fig.updateMatrixWorld(true);
  const isVisibleInFigure=object=>{
    for(let current=object;current;current=current.parent){
      if(!current.visible)return false;
      if(current===fig)return true;
    }
    return false;
  };
  fig.traverse(mesh=>{
    if(!mesh.isMesh||!isVisibleInFigure(mesh))return;
    const center=new THREE.Vector3();
    mesh.geometry.computeBoundingBox();
    mesh.geometry.boundingBox.getCenter(center);
    const part=mesh.clone();
    part.geometry=mesh.geometry.clone();if(part.geometry.attributes.aLegMask)part.geometry.deleteAttribute('aLegMask');
    part.geometry.translate(-center.x,-center.y,-center.z);
    part.material=Array.isArray(mesh.material)?mesh.material.map(material=>material.clone()):mesh.material.clone();
    (Array.isArray(part.material)?part.material:[part.material]).forEach(material=>{
      material.transparent=true;material.depthWrite=false;
    });
    part.layers.set(0);part.customDepthMaterial=undefined;   // hors du calque du médaillon ; ombre standard (le shader des jambes déformerait l'ombre des éclats)
    part.position.copy(center.applyMatrix4(mesh.matrixWorld));
    mesh.matrixWorld.decompose(new THREE.Vector3(),part.quaternion,part.scale);
    scene.add(part);
    ST.deathDebris.push({mesh:part,vx:(part.position.x-pl.x)*1.5+(Math.random()-.5)*4,
      vy:3+Math.random()*4,vz:(part.position.z-pl.z)*1.5+(Math.random()-.5)*4,
      rx:(Math.random()-.5)*12,ry:(Math.random()-.5)*12,rz:(Math.random()-.5)*12,life:3,settled:false});
  });
  fig.visible=false;ST.dead=true;ST.deadTimer=1;
  vel.x=vel.z=pl.vy=0;
  Object.keys(k).forEach(key=>k[key]=0);
  deathSound.currentTime=0;
  deathSound.play().catch(error=>console.warn('Lecture du son de mort impossible :',error));
}
function updateDeath(dt){
  if(ST.dead){
    ST.deadTimer-=dt;
    if(ST.deadTimer<=0){
      ST.dead=false;ST.invuln=2.4;fig.visible=true;pl.vy=0;if(typeof window.setHearts==='function')window.setHearts(4);
      const g=ground(pl.x,pl.y,pl.z);if(pl.y<g)pl.y=g;
    }
  }
  for(let i=ST.deathDebris.length-1;i>=0;i--){
    const o=ST.deathDebris[i],m=o.mesh;
    o.life-=dt;
    if(!o.settled){
      o.vy-=22*dt;
      m.position.x+=o.vx*dt;m.position.y+=o.vy*dt;m.position.z+=o.vz*dt;
      m.rotation.x+=o.rx*dt;m.rotation.y+=o.ry*dt;m.rotation.z+=o.rz*dt;
      const floor=ground(m.position.x,m.position.y,m.position.z)+.16;
      if(m.position.y<floor){
        m.position.y=floor;o.vy=Math.max(0,-o.vy*.22);o.vx*=.72;o.vz*=.72;
        if(o.vy<1.1){o.settled=true;o.vx=o.vy=o.vz=o.rx=o.ry=o.rz=0;}
      }
    }
    const materials=Array.isArray(m.material)?m.material:[m.material];
    if(o.life<.5)materials.forEach(material=>material.opacity=Math.max(0,o.life/.5));
    if(o.life<=0){
      scene.remove(m);m.geometry.dispose();
      new Set(materials).forEach(material=>material.dispose());
      ST.deathDebris.splice(i,1);
    }
  }
}
// ---- Combat LEGO : clic/tap sur la scène pour donner un coup ----
let attackCooldown=0,attackTime=0;
let playerHitFlash=0,playerKnockX=0,playerKnockZ=0;
window.applyPlayerHit=(x,z)=>{if(ST.dead||ST.invuln>0)return;playerHitFlash=.34;const dx=pl.x-x,dz=pl.z-z,len=Math.hypot(dx,dz)||1;playerKnockX=dx/len*7;playerKnockZ=dz/len*7;if(typeof window.setHearts==='function'&&typeof window.__localHearts==='number')window.setHearts(window.__localHearts-1);};
function doAttack(){
  if(ST.dead||build||attackCooldown>0)return;
  attackCooldown=.28;attackTime=.28;
  // Animation de bras en arc, superposée à la marche pendant quelques images.
  const fx=fig.rotation.y,ax=pl.x+Math.sin(fx)*1.45,az=pl.z+Math.cos(fx)*1.45;
  let hit=false;
  if(window.NPCs&&typeof NPCs.damageAt==='function')hit=NPCs.damageAt(ax,az,1,2.25);
  if(window.Animals&&Animals.damageAt(ax,az,1,2.25))hit=true;
  if(window.BrickNetwork&&typeof BrickNetwork.attack==='function')BrickNetwork.attack(pl.x,pl.z,fx);
  if(hit&&typeof puff==='function')puff(3,1.4,1);
}
renderer.domElement.addEventListener('pointerdown',e=>{
  if(e.button!==0||e.pointerType==='touch'&&window.touchInput&&touchInput.active)return;
  if(e.target!==renderer.domElement)return;
  if(window.Shooter&&Shooter.active)return;   // mode tir : le clic gauche tire (voir figure.js)
  if(e.pointerType!=='touch'&&document.pointerLockElement!==renderer.domElement)return;   // clic de capture de la souris : pas d'attaque
  doAttack();
},{passive:true});
function newWorld(){
  if(!window.WorldParts)return;
  if(document.pointerLockElement&&document.exitPointerLock)document.exitPointerLock();   // la boîte de confirmation exige un curseur libre
  let count=window.BrickBuilder?BrickBuilder.serialize().length:0;placedBricks.forEach(list=>{count+=list.length;});
  if(count>0&&!confirm('Créer un nouveau monde ?\nLes '+count+' pièces posées seront effacées (une copie de secours reste dans ce navigateur).'))return;
  try{const saved=localStorage.getItem(WORLD_SAVE_KEY);if(saved)localStorage.setItem(WORLD_SAVE_KEY+'.backup',saved);}catch(error){console.warn('[Sauvegarde] Copie de secours impossible :',error);}
  orphanSpecs.length=0;
  if(window.VehicleSystem&&VehicleSystem.isDriving())VehicleSystem.exit();if(window.BrickBuilder)BrickBuilder.clear();generateWorld((Math.random()*2147483647)|0);syncExtensionChunks(true);vel.x=vel.z=0;ST.camX=pl.x;ST.camY=pl.y+2.8+characterDimensions().offset;ST.camZ=pl.z;
}
// ---------- Caméra : bornes d'inclinaison et collision avec le décor ----------
// cameraClearDistance() lance un rayon de la tête du personnage vers la position voulue de la caméra et renvoie la distance
// libre : relief (colonnes de plaques) et briques (murs, arbres, toits) sont testés ; la caméra est ramenée juste devant l'obstacle.
// pitch > 0 : on regarde vers le bas (3e personne : caméra au-dessus) · pitch < 0 : on regarde vers le haut (caméra sous la tête).
// Plage presque verticale dans les deux sens (±1,50 rad ≈ ±86°, la verticale exacte est évitée pour ne pas perdre le lacet) :
// à la première personne on peut lever la tête jusqu'au ciel et la baisser jusqu'aux pieds ; à la troisième, la caméra peut
// passer très bas (le relief la ramène devant lui via cameraClearDistance) ou presque à la verticale du personnage.
const CAM_MARGIN=.4,CAM_MIN_LEN=.5;   // CAM_PITCH_MIN / CAM_PITCH_MAX sont définis dans figure.js (avec la souris)
// Intersection rayon / boîte (méthode des dalles), sans aucune allocation : renvoie la distance d'entrée, ou -1 si le rayon manque la boîte.
function rayBoxEntry(ox,oy,oz,dx,dy,dz,x0,y0,z0,x1,y1,z1){
  let tmin=-Infinity,tmax=Infinity,t1,t2,t;
  if(Math.abs(dx)<1e-7){if(ox<x0||ox>x1)return -1;}else{t1=(x0-ox)/dx;t2=(x1-ox)/dx;if(t1>t2){t=t1;t1=t2;t2=t;}if(t1>tmin)tmin=t1;if(t2<tmax)tmax=t2;if(tmin>tmax)return -1;}
  if(Math.abs(dy)<1e-7){if(oy<y0||oy>y1)return -1;}else{t1=(y0-oy)/dy;t2=(y1-oy)/dy;if(t1>t2){t=t1;t1=t2;t2=t;}if(t1>tmin)tmin=t1;if(t2<tmax)tmax=t2;if(tmin>tmax)return -1;}
  if(Math.abs(dz)<1e-7){if(oz<z0||oz>z1)return -1;}else{t1=(z0-oz)/dz;t2=(z1-oz)/dz;if(t1>t2){t=t1;t1=t2;t2=t;}if(t1>tmin)tmin=t1;if(t2<tmax)tmax=t2;if(tmin>tmax)return -1;}
  return tmax<0?-1:Math.max(0,tmin);
}
function cameraClearDistance(ox,oy,oz,dx,dy,dz,maxLen){
  let free=maxLen;
  // relief : échantillonnage tous les 0,35 tenon le long du rayon
  const step=.35;
  for(let s=step;s<=maxLen;s+=step){
    const x=ox+dx*s,y=oy+dy*s,z=oz+dz*s,L=cellL(Math.floor(x+HALF),Math.floor(z+HALF));
    if(L>=1&&y<L*P+CAM_MARGIN*.7){free=Math.max(0,s-step);break;}
  }
  // briques : rayon contre les boîtes agrandies de la marge (la boîte qui contient déjà la tête est ignorée).
  // Les pièces sont indexées par cellule d'après leurs vraies dimensions : une marge de 0,6 autour du segment suffit
  // (avant : 4 de plus de chaque côté, soit plusieurs fois plus de pièces à tester, avec 4 tableaux alloués par pièce et par image).
  const ex=ox+dx*free,ez=oz+dz*free,m=CAM_MARGIN+.2,M=CAM_MARGIN;
  const list=bricksNear(Math.min(ox,ex)-m,Math.min(oz,ez)-m,Math.max(ox,ex)+m,Math.max(oz,ez)+m);
  for(let i=0;i<list.length;i++){
    const b=list[i];if(b.moving||b.noCameraCollision)continue;
    const hx=b.w/2,hz=b.d/2,y0=b.y,y1=b.y+b.h;
    if(ox>b.x-hx&&ox<b.x+hx&&oy>y0&&oy<y1&&oz>b.z-hz&&oz<b.z+hz)continue;   // la tête est dans la pièce : on ne s'y bloque pas
    const hit=rayBoxEntry(ox,oy,oz,dx,dy,dz,b.x-hx-M,y0-M,b.z-hz-M,b.x+hx+M,y1+M,b.z+hz+M);
    if(hit>=0&&hit<free)free=hit;
  }
  return free;
}
let perfSlow=0,perfEma=.016;const clock=new THREE.Clock();
const _pvRest=new THREE.Vector3(),_pvPivot=new THREE.Vector3();   // pivot du buste : réutilisés (avant : 2 Vector3 alloués par image)
const _v1=new THREE.Vector3(),_v2=new THREE.Vector3(),_v3=new THREE.Vector3(),_v4=new THREE.Vector3(),_v5=new THREE.Vector3(),_v6=new THREE.Vector3();   // vecteurs réutilisés par la caméra (avant : 6 allocations par image)

// Inclinaison de la caméra au clavier, indépendante du code qui lit la souris : Page ↑ / Page ↓ (maintenir), Origine = remettre à l'horizontale.
// Elles écrivent directement `pitch` avec la plage complète ci-dessus (±1,5 rad) : tout en bas = caméra au ras du sol, regard relevé ;
// tout en haut = caméra à la verticale du personnage, regard vers le sol.
const camKey={up:false,down:false};
addEventListener('keydown',e=>{
  if(e.key==='F6'){jourFige=!jourFige;e.preventDefault();}
  else if(e.key==='PageUp'){camKey.up=true;e.preventDefault();}
  else if(e.key==='PageDown'){camKey.down=true;e.preventDefault();}
  else if(e.key==='Home'){pitch=.25;e.preventDefault();}
});
addEventListener('keyup',e=>{if(e.key==='PageUp')camKey.up=false;else if(e.key==='PageDown')camKey.down=false;});
addEventListener('blur',()=>{camKey.up=camKey.down=false;});
let jourFige=false;
window.jourFige=()=>jourFige;
// Mesure : taper perfReport() dans la console du navigateur. Affiche les appels de dessin / triangles de la dernière passe et le nombre de chunks par niveau.
window.perfReport=function(){
  const i=renderer.info,tiers={};
  if(typeof extensionChunks!=='undefined')extensionChunks.forEach(c=>{const t=tiers[c.lod]||(tiers[c.lod]={chunks:0,meshes:0});t.chunks++;t.meshes+=c.meshes.length+(c.batches?c.batches.length:0);});
  console.log('[Perf] appels de dessin (dernière passe) :',i.render.calls,'· triangles :',i.render.triangles,'· géométries :',i.memory.geometries,'· textures :',i.memory.textures,'· programmes :',i.programs?i.programs.length:'?');
  console.table(tiers);return {calls:i.render.calls,triangles:i.render.triangles,tiers};
};
// Cache des pièces et bibliothèques entre deux parties (voir sw.js ; localhost ou https seulement).
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(e=>console.warn('[Cache] indisponible :',e.message));

// ---------- Chargement ----------
// Pas de menu : le jeu s'affiche tout de suite. Le joueur reste en place (caméra libre) tant que le sol proche n'est pas prêt,
// et un petit indicateur discret montre le travail qui continue en fond.
const BOOT={hold:true,busy:true,start:performance.now(),ui:0,max:0,shown:0,key:null,pos:null,view:new THREE.Vector3(),el:document.createElement('div')};
window.__bootLoading=true;
const bootCss=document.createElement('style');
bootCss.textContent='#loadPill{position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 8px);transform:translateX(-50%);z-index:9998;display:flex;align-items:center;gap:8px;padding:5px 12px 5px 8px;border-radius:99px;background:#14202ecc;color:#fff;font:12px system-ui,sans-serif;white-space:nowrap;pointer-events:none;transition:opacity .6s}#loadPill i{width:10px;height:10px;border-radius:50%;border:3px solid #ffcf3344;border-top-color:#ffcf33;animation:loadSpin .8s linear infinite}@keyframes loadSpin{to{transform:rotate(360deg)}}';
BOOT.el.id='loadPill';BOOT.el.setAttribute('role','status');
BOOT.el.innerHTML='<i></i><span>Chargement des pièces…</span>';
document.head.append(bootCss);document.body.append(BOOT.el);
function bootText(t){const el=BOOT.el.lastChild;if(el.textContent!==t)el.textContent=t;}
function bootUpdate(){
  const now=performance.now();if(now-BOOT.ui<250)return;BOOT.ui=now;
  const jobs=chunkQueue.concat(objectQueue,decorQueue),view=cam.getWorldDirection(BOOT.view);view.y=0;const len=Math.hypot(view.x,view.z)||1;
  const near=jobs.filter(j=>{const c=j.chunk||j;return c.tier<2&&chunkPropsInView(c,view.x/len,view.z/len);}).length;
  const ready=worldReady&&!window.__worldLoading&&extensionChunks.size>0;
  const close=jobs.some(j=>{const c=j.chunk||j;return c.tier<1&&chunkPropsInView(c,view.x/len,view.z/len);});
  if(BOOT.hold&&ready&&(!close||now-BOOT.start>45000)){
    const floor=ground(pl.x,pl.y,pl.z);
    if(Number.isFinite(floor)&&pl.y<floor+.08)pl.y=floor+.08;
    pl.vy=0;BOOT.pos=[pl.x,pl.y,pl.z];BOOT.hold=false;
  }
  window.__bootLoading=BOOT.hold;
  if(BOOT.busy){
    BOOT.max=Math.max(BOOT.max,near);
    if(ready&&!near)BOOT.busy=false;   // les voitures arrivent en fond : elles ne retiennent pas le chargement
    BOOT.shown=ready&&!near?100:Math.max(BOOT.shown,ready&&BOOT.max?Math.floor(100*(1-Math.min(BOOT.max,near)/BOOT.max)):0);
    bootText(BOOT.hold?(window.__bootText||'Chargement des pièces')+'…':'Le monde se construit… '+BOOT.shown+' %');
  }
  if(!BOOT.busy){BOOT.el.style.opacity=0;}   // indicateur réservé au démarrage
}
function bootStage(p,text){window.__bootText=text;bootText(text+'…');}
function bootPaint(){return new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));}   // laisse l'indicateur s'afficher avant un long calcul
function streamBudget(dt){
  bootUpdate();
  if(BOOT.hold)return 14;   // joueur en attente : on avance vite, la caméra reste fluide
  const moving=Math.hypot(vel.x,vel.z)>1;
  if(BOOT.busy)return moving?6:14;   // chargement initial : finir vite, même si les images ralentissent
  if(dt>.045)return 4;
  return moving?2:5;
}
// Garde le joueur en place tant que le sol n'est pas prêt (nouvelle capture quand le monde vient d'être généré).
function bootFreeze(){
  if(!BOOT.hold)return;
  if(BOOT.key!==worldReady){BOOT.key=worldReady;BOOT.pos=[pl.x,pl.y,pl.z];}
  if(!window.__worldLoading){pl.x=BOOT.pos[0];pl.y=BOOT.pos[1];pl.z=BOOT.pos[2];}
  pl.vy=0;vel.x=vel.z=0;
}
const headBrickScratch=[];
(function loop(){
  requestAnimationFrame(loop);const rawDt=clock.getDelta(),dt=Math.min(.05,rawDt);
  if(window.__worldLoading&&window.__loadPos){pl.x=__loadPos.x;pl.y=__loadPos.y;pl.z=__loadPos.z;pl.vy=0;vel.x=vel.z=0;}
  bootFreeze();
ST.t+=dt;perfEma+=(Math.min(.2,rawDt)-perfEma)*.04;worldSaveClock+=dt;if(worldSaveClock>=2){worldSaveClock=0;saveWorldNow();}
attackCooldown=Math.max(0,attackCooldown-dt);attackTime=Math.max(0,attackTime-dt);
  if(window.BrickBuilder&&typeof BrickBuilder.updatePhysics==='function')BrickBuilder.updatePhysics(dt);
  if(window.VehicleSystem)VehicleSystem.update(dt);

  if(camKey.up)pitch=Math.max(CAM_PITCH_MIN,pitch-1.6*dt);if(camKey.down)pitch=Math.min(CAM_PITCH_MAX,pitch+1.6*dt);   // Page ↑ : camera vers le bas (regard relevé) · Page ↓ : caméra vers le haut (regard vers le sol)
  if(window.touchInput&&touchInput.look){yaw-=touchInput.lx*2.6*dt;pitch=Math.max(CAM_PITCH_MIN,Math.min(CAM_PITCH_MAX,pitch+touchInput.ly*1.5*dt));}   // joystick tactile droit : caméra
  const GP=window.GamepadState;if(GP&&GP.connected){yaw-=GP.lookX*2.6*dt;pitch=Math.max(CAM_PITCH_MIN,Math.min(CAM_PITCH_MAX,pitch+GP.lookY*1.5*dt));}
  if(window.Shooter)Shooter.update(dt);
  const aiming=!!(window.Shooter&&Shooter.active),aimS=window.Shooter?Shooter.k:0;
  let ix=(k.d||k.arrowright?1:0)-(k.q||k.arrowleft?1:0), iz=(k.z||k.w||k.arrowup?1:0)-(k.s||k.arrowdown?1:0);
  if((window.VehicleSystem&&VehicleSystem.isDriving()||window.Animals&&Animals.isRiding()))ix=iz=0;
  const TI=window.touchInput,ta=!!(TI&&TI.active);if(ta){ix=TI.x;iz=TI.z;}if(GP&&GP.connected&&Math.hypot(GP.moveX,GP.moveY)>.18){ix=GP.moveX;iz=-GP.moveY;}if((window.VehicleSystem&&VehicleSystem.isDriving()||window.Animals&&Animals.isRiding()))ix=iz=0;   // joystick gauche : déplacement analogique
  const sy=Math.sin(yaw),cy=Math.cos(yaw);
  let mx=-sy*iz+cy*ix, mz=-cy*iz-sy*ix;const il=Math.hypot(mx,mz);if(il>0){mx/=il;mz/=il;}
  const run=!!k.shift||(ta&&TI.run)||(GP&&GP.connected&&GP.run), maxV=!ST.dead&&il>0?(run?11:6.8)*(ta?Math.min(1,il/.8):1):0, y0=pl.y;
  let g=ground(pl.x,pl.y,pl.z);
  const grounded=pl.y<=g+.02&&pl.vy<=0;
  ST.coyote=grounded?.1:ST.coyote-dt;
  // accélération progressive au sol, élan conservé en l'air
  const kk=lerpK(grounded?(il>0?14:11):(il>0?3.5:.6),dt);
  vel.x+=(mx*maxV-vel.x)*kk;vel.z+=(mz*maxV-vel.z)*kk;
  const nx=pl.x+vel.x*dt;if(!blocked(nx,pl.y,pl.z))pl.x=nx;else vel.x=0;   // glisse le long des murs
  const nz=pl.z+vel.z*dt;if(!blocked(pl.x,pl.y,nz))pl.z=nz;else vel.z=0;
  g=ground(pl.x,pl.y,pl.z);
  // saut : tampon d'appui, coyote time, hauteur variable
  const jd=!((window.VehicleSystem&&VehicleSystem.isDriving()||window.Animals&&Animals.isRiding()))&&!ST.dead&&(!!k[' ']||!!(GP&&GP.connected&&GP.jump));if(jd&&!ST.held)ST.buf=.12;ST.held=jd;ST.buf-=dt;
  if(ST.buf>0&&ST.coyote>0){pl.vy=10.5;ST.buf=0;ST.coyote=0;ST.cut=false;puff(4,2.2,1.2);}
  if(!jd&&pl.vy>0&&!ST.cut){pl.vy*=.5;ST.cut=true;}
  if(ST.wasG&&pl.vy<=0&&g<pl.y&&pl.y-g<=STEP+.01)pl.y=g;                                          // descente de marche : on reste collé au sol
  pl.vy-=(pl.vy>0?26:40)*dt;pl.vy=Math.max(pl.vy,-34);pl.y+=pl.vy*dt;
   const _cd=characterDimensions();const characterHeight=_cd.height;
  if(pl.vy>0){const candidates=bricksNear(pl.x-R,pl.z-R,pl.x+R,pl.z+R,headBrickScratch);for(let i=0;i<candidates.length;i++){const b=candidates[i];if(pl.x+R>b.x-b.w/2&&pl.x-R<b.x+b.w/2&&pl.z+R>b.z-b.d/2&&pl.z-R<b.z+b.d/2&&b.y>=pl.y+characterHeight-.4&&b.y<pl.y+characterHeight-.1+pl.vy*dt){pl.vy=0;break;}}}
  let hit=0;if(pl.y<=g){hit=-pl.vy;pl.y=g;pl.vy=0;}
  const onG=pl.y<=g+.02;
  if(hit>6){ST.sq=-Math.min(.2,hit*.012);ST.shake=Math.min(.12,hit*.004);puff(hit>12?9:5,3,1.6);}
  const dy=pl.y-y0;if(ST.wasG&&onG&&Math.abs(dy)>.01&&Math.abs(dy)<=STEP+.02)ST.step-=dy;     // marches lissées visuellement
  ST.wasG=onG;ST.step+=(0-ST.step)*lerpK(16,dt);
  // ---- animation ----
  const hv=Math.hypot(vel.x,vel.z),sf=Math.min(1.45,hv/6.8),air=!onG;
  if(!air)ST.phase+=hv*dt*1.25;
  const sw=Math.sin(ST.phase)*sf;
  ST.airK+=((air?1:0)-ST.airK)*lerpK(12,dt);const A=ST.airK;
  // pose en l'air : mélange continu entre « montée » (u=1) et « chute » (u=0), sans changement brusque au sommet du saut
  const u0=Math.max(0,Math.min(1,(pl.vy+4)/12)),u=u0*u0*(3-2*u0),mix=(r,f)=>f+(r-f)*u;
  const idle=Math.sin(ST.t*1.9)*.05*(1-Math.min(1,sf));
  legs[0].rotation.x=sw*(1-A)+mix(-.9,-.35)*A;legs[1].rotation.x=-sw*(1-A)+mix(.5,.35)*A;
  arms[0].rotation.x=-sw*.85*(1-A)+mix(-1.5,-1.0)*A+idle;arms[1].rotation.x=sw*.85*(1-A)+mix(-1.5,-1.0)*A-idle;
  arms[0].rotation.z=-.4*A;arms[1].rotation.z=.4*A;
   if(attackTime>0){const punch=Math.sin((1-attackTime/.28)*Math.PI);arms[1].rotation.x=-2.65*punch;arms[1].rotation.z=-.22*punch;}
  // ---- animation du haut du corps : torsion opposée aux jambes, respiration, coup de poing, réception de saut ----
  ST.land=Math.max(0,(ST.land||0)-dt*2.6);if(hit>6)ST.land=Math.min(1,hit/16);
  if(attackTime>0){const punchK=Math.sin((1-attackTime/.28)*Math.PI);arms[0].rotation.x+=.7*punchK;}
  arms[0].rotation.z+=-.55*ST.land;arms[1].rotation.z+=.55*ST.land;                  // bras écartés à la réception
  if(window.Shooter&&Shooter.ready>.001)arms[0].rotation.x*=1-.6*Shooter.ready;   // pistolet en main (hors visée) : le bras pend, balancement réduit pour que l'arme reste stable
  if(aimS>.001){   // mode tir : le bras armé se lève et suit l'inclinaison de la visée
    const aimX=Math.max(-2.0,Math.min(-.45,-Math.PI/2+pitch*.9))-Shooter.recoil*.18;
    arms[0].rotation.x+=(aimX-arms[0].rotation.x)*aimS;arms[0].rotation.z+=(0-arms[0].rotation.z)*aimS;
  }
  // Les items volumineux se portent comme un carton : les deux bras restent
  // légèrement en avant et ne prennent jamais le balancement de la marche.
  const heldDef=window.Inventory&&typeof Inventory.heldItem==='function'?Inventory.heldItem():null;
  if(heldDef&&heldDef.carryStyle==='two-hand'){
    const carryX=-0.86; // avant, mais légèrement plus bas : portage d'un carton volumineux
    arms[0].rotation.set(carryX,0,-.10);
    arms[1].rotation.set(carryX,0,.10);
  }
  if(typeof upperBody!=='undefined'&&!((window.VehicleSystem&&VehicleSystem.isDriving()||window.Animals&&Animals.isRiding()))){
    const punchTw=attackTime>0?Math.sin((1-attackTime/.28)*Math.PI)*.55:0;
    ST.twist=(ST.twist||0)+((-sw*.16*(1-A)*Math.min(1,sf)+punchTw)-(ST.twist||0))*lerpK(16,dt);
    upperBody.rotation.y=ST.twist;
    upperBody.rotation.x=ST.land*.28+Math.sin(ST.t*1.9)*.012*(1-Math.min(1,sf))+(run&&!air?.05:0)*Math.min(1,sf);
    upperBody.position.y=.25+Math.sin(ST.t*1.9)*.012*(1-Math.min(1,sf))-ST.land*.05;
    {const wy=_cd.waist;if(typeof wy==='number'&&window.rotateAboutPivot)window.rotateAboutPivot(upperBody,_pvRest.set(0,upperBody.position.y,0),_pvPivot.set(0,wy,0));}   // se penche / se tord depuis la taille
  }
  hipsU.uAL.value=legs[0].rotation.x*.62;hipsU.uAR.value=legs[1].rotation.x*.62;
  let dh=0;
  if(aiming){let d=yaw+Math.PI-fig.rotation.y;dh=Math.atan2(Math.sin(d),Math.cos(d));fig.rotation.y+=dh*lerpK(20,dt);}   // mode tir : le personnage regarde là où l'on vise
  else if(hv>.4){let d=Math.atan2(vel.x,vel.z)-fig.rotation.y;dh=Math.atan2(Math.sin(d),Math.cos(d));fig.rotation.y+=dh*lerpK(air?8:16,dt);}
  fig.rotation.order='YXZ';
  ST.lean+=((hv*.016+(run&&!air?.04:0))-ST.lean)*lerpK(9,dt);                      // penche vers l'avant selon la vitesse
  ST.roll+=(Math.max(-.12,Math.min(.12,-dh*.1*sf))-ST.roll)*lerpK(8,dt);           // se couche dans les virages
  fig.rotation.x=ST.lean;fig.rotation.z=ST.roll+Math.sin(ST.phase)*.035*sf*(1-A);
  ST.sq+=(0-ST.sq)*lerpK(11,dt);ST.st+=(Math.max(-.07,Math.min(.09,pl.vy*.008))-ST.st)*lerpK(14,dt);
  const sc=ST.sq+ST.st+Math.sin(ST.t*2)*.006*(1-Math.min(1,sf));
  fig.scale.set(1-sc*.5,1+sc,1-sc*.5);
  fig.position.set(pl.x,pl.y+_cd.offset+ST.step+Math.abs(Math.sin(ST.phase))*.07*sf*(1-A),pl.z);
  if(window.VehicleSystem&&VehicleSystem.isDriving())VehicleSystem.applyDriverPose();
  if(window.Animals)Animals.applyRiderPose(dt);
  if(window.Shooter)Shooter.poseGun();   // pistolet : repos dans la main ou calé sur la visée
  updateDeath(dt);
  if(!ST.dead){
    fig.visible=true;
    if(playerHitFlash>0){playerHitFlash=Math.max(0,playerHitFlash-dt);const t=playerHitFlash/.34;flashMaterials.forEach(o=>o.material.color.copy(o.color).lerp(hitRedMaterial,Math.min(1,t*1.7)));}else if(!ST.flashing)flashMaterials.forEach(o=>o.material.color.copy(o.color));
    if(playerKnockX||playerKnockZ){pl.x+=playerKnockX*dt;pl.z+=playerKnockZ*dt;playerKnockX*=Math.exp(-7*dt);playerKnockZ*=Math.exp(-7*dt);if(Math.abs(playerKnockX)+Math.abs(playerKnockZ)<.08)playerKnockX=playerKnockZ=0;}
    if(ST.invuln>0){
      ST.invuln=Math.max(0,ST.invuln-dt);ST.flashing=true;
      const tone=Math.sin(ST.t*24)>0?1:.3;
      flashMaterials.forEach(o=>o.material.color.copy(o.color).multiplyScalar(tone));
    }else if(ST.flashing){ST.flashing=false;flashMaterials.forEach(o=>o.material.color.copy(o.color));}   // restauration une seule fois, à la fin du clignotement
  }
  if(!air&&hv>8){ST.dust-=dt;if(ST.dust<=0){puff(1,1.2,.8);ST.dust=.11;}}
  dust.forEach(o=>{if(o.life>0){o.life-=dt;o.vy-=6*dt;o.m.position.x+=o.vx*dt;o.m.position.z+=o.vz*dt;o.m.position.y+=o.vy*dt;
    const a=Math.max(0,o.life/o.max);o.m.material.opacity=a;o.m.scale.setScalar(.6+a*.8);if(o.life<=0)o.m.visible=false;}});
  // ---- caméra souple : suivi amorti, anticipation, FOV dynamique, léger tremblement à l'atterrissage ----
  const lk=lerpK(9,dt);
  const lead=window.VehicleSystem&&VehicleSystem.cameraLead?VehicleSystem.cameraLead():null;   // en voiture : anticipation selon la vitesse
  ST.camX+=(pl.x+(vel.x+(lead?lead.x:0))*.12-ST.camX)*lk;ST.camZ+=(pl.z+(vel.z+(lead?lead.z:0))*.12-ST.camZ)*lk;ST.camY+=((pl.y+2.8+_cd.offset)-ST.camY)*lerpK(air?4:9,dt);
  const firstPersonActive=typeof isFirstPerson==='function'&&isFirstPerson();
  const f0=firstPersonActive?firstPersonFov:55+Math.min(1,hv/11)*7+(lead?lead.fov:0),f=f0+((window.Shooter&&!firstPersonActive?Shooter.fov:f0)-f0)*aimS;ST.fov+=(f-ST.fov)*lerpK(4,dt);if(Math.abs(cam.fov-ST.fov)>.05){cam.fov=ST.fov;cam.updateProjectionMatrix();}
  ST.shake*=Math.exp(-9*dt);const sh=Math.sin(ST.t*70)*ST.shake;
  const tx=ST.camX,ty=ST.camY,tz=ST.camZ;
  pitch=Math.max(CAM_PITCH_MIN,Math.min(CAM_PITCH_MAX,pitch));   // bornes d'inclinaison (souris, tactile, manette)
  // Bras de la caméra : l'angle n'est plus limité par le sol. Si le terrain gêne, cameraClearDistance() raccourcit simplement le bras : la caméra
  // se rapproche du personnage en frôlant le sol (comme vers le haut sous un plafond) au lieu de s'arrêter net. Elle revient en douceur dès que
  // la voie est libre. Plus elle est basse, plus on vise le milieu du personnage (qui reste centré) plutôt que sa tête.
  const armPitch=pitch;
  const cdx=Math.sin(yaw)*Math.cos(armPitch),cdy=Math.sin(armPitch),cdz=Math.cos(yaw)*Math.cos(armPitch);
  // distance libre jusqu'au premier obstacle : la caméra se rapproche aussitôt, puis revient en douceur quand la voie est libre
  const wantLen=Math.max(Math.min(dist,CAM_MIN_LEN),Math.min(dist,cameraClearDistance(tx,ty,tz,cdx,cdy,cdz,dist)));
  if(ST.camLen===undefined||wantLen<ST.camLen)ST.camLen=wantLen;else ST.camLen+=(wantLen-ST.camLen)*lerpK(3,dt);
  ST.camLen=Math.min(ST.camLen,dist);
  const orbitPos=_v1.set(tx+cdx*ST.camLen,ty+cdy*ST.camLen+sh,tz+cdz*ST.camLen);
  // À courte distance, la caméra glisse naturellement vers les yeux du personnage.
  // Le zoom reste continu : en dézoomant, on retrouve exactement la caméra orbitale.
  const fpT=Math.max(0,Math.min(1,(2.35-dist)/1.45));
  const fp=fpT*fpT*(3-2*fpT);
  fig.updateMatrixWorld(true);
  const eye=_v2.set(0,4.48,0).applyMatrix4(fig.matrixWorld);
  const viewDir=_v3.set(-Math.sin(yaw)*Math.cos(pitch),-Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch)).normalize();
  const firstPos=_v4.copy(eye).addScaledVector(viewDir,.78);
  const firstTarget=_v5.copy(eye).addScaledVector(viewDir,12);
  cam.position.copy(orbitPos.lerp(firstPos,fp));
  const lookTarget=_v6.set(tx,ty,tz).lerp(firstTarget,fp);
  if(armPitch<0)lookTarget.y-=Math.min(1.4,-armPitch*3.5)*(1-fp);   // caméra basse : on vise le milieu du personnage, pas sa tête
  if(aimS>.001){
    // Mode tir : caméra derrière et à droite du personnage (il apparaît à gauche), regard parallèle à la visée, viseur au centre de l'écran.
    const as=aimS*aimS*(3-2*aimS)*(1-fp),apx=pl.x,apy=pl.y+_cd.offset+3.4,apz=pl.z;
    const aimWant=Math.max(1.2,Math.min(Shooter.back,cameraClearDistance(apx,apy,apz,cdx,cdy,cdz,Shooter.back)));
    if(ST.aimLen===undefined||aimWant<ST.aimLen)ST.aimLen=aimWant;else ST.aimLen+=(aimWant-ST.aimLen)*lerpK(3,dt);
    const side=Shooter.side*(ST.aimLen/Shooter.back);
    _v1.set(apx+cdx*ST.aimLen+Math.cos(yaw)*side,apy+cdy*ST.aimLen+sh,apz+cdz*ST.aimLen-Math.sin(yaw)*side);
    _v2.copy(_v1).addScaledVector(viewDir,30);
    cam.position.lerp(_v1,as);lookTarget.lerp(_v2,as);
  }
  cam.lookAt(lookTarget);
  // Cycle complet de 8 minutes : soleil blanc-chaud en journée, heure dorée (soleil orangé, brume rose),
  // puis la lune prend le relais comme source d'ombres, ciel étoilé, reflets du plastique recalculés.
  const dayAngle=((ST.t+LOOK.dayStart)/480)*Math.PI*2-Math.PI/2;
  let sA=Math.sin(dayAngle),cA=Math.cos(dayAngle);
  if(jourFige){sA=1;cA=0;}   // F6 : verrouille le monde en plein jour (soleil au zénith) jusqu'au prochain appui sur F6
  const ss=(e0,e1,x)=>{const t=Math.max(0,Math.min(1,(x-e0)/(e1-e0)));return t*t*(3-2*t);};
  const day=Math.max(0,sA),daylight=.10+.90*Math.pow(day,.55);
  const nightK=1-ss(-.18,.12,sA);                      // vraie obscurité (0 = jour, 1 = nuit profonde)
  const warm=Math.exp(-Math.pow((sA-.05)/.2,2));       // intensité de l'heure dorée
  // Une seule direction du soleil pour le disque du ciel, la lumière, les ombres et la boîte de reflets (avant : trois directions différentes,
  // donc des ombres qui ne partaient pas de l'endroit où le soleil était dessiné). La lumière n'est pas descendue sous ~8° pour éviter
  // des ombres démesurées et de l'acné d'ombre ; le disque, lui, rejoint bien l'horizon.
  const sunDir=DAYFX.d.set(cA,sA,.25).normalize();
  const lightDir=(sgn,minEl)=>{const el=Math.max(sgn*sunDir.y,minEl),hz=Math.hypot(sunDir.x,sunDir.z)||1,k=Math.sqrt(1-el*el)/hz;return [sgn*sunDir.x*k*62,el*62,sgn*sunDir.z*k*62];};
  let lx,ly,lz;
  if(sA>.02){                                          // soleil
    const f=Math.pow(ss(.02,.28,sA),.7);
    [lx,ly,lz]=lightDir(1,.14);
    sun.intensity=LOOK.sun*f;
    sun.color.copy(DAYFX.dusk).lerp(DAYFX.white,Math.pow(ss(.02,.5,sA),.55));
  }else{                                                 // lune : lumière froide et douce, ombres longues
    [lx,ly,lz]=lightDir(-1,.2);
    sun.intensity=.30*ss(.02,-.14,sA);sun.color.copy(DAYFX.moon);
  }
  // Ombres calées sur la grille de texels de la carte d'ombres : plus de scintillement quand le joueur avance.
  const texel=56/sun.shadow.mapSize.x,Lv=DAYFX.a.set(lx,ly,lz).normalize();
  const rg=DAYFX.b.set(0,1,0).cross(Lv).normalize(),upv=DAYFX.c.crossVectors(Lv,rg);
  const pa=tx*rg.x+tz*rg.z,pb=tx*upv.x+tz*upv.z;
  const ka=Math.round(pa/texel)*texel-pa,kb=Math.round(pb/texel)*texel-pb;
  const snx=tx+rg.x*ka+upv.x*kb,snz=tz+rg.z*ka+upv.z*kb,sny=(ty-2)+rg.y*ka+upv.y*kb;   // la cible suit la hauteur du joueur : avant elle restait à y=0 et les ombres disparaissaient en altitude
  sun.target.position.set(snx,sny,snz);sun.position.set(snx+lx,sny+ly,snz+lz);
  hemi.intensity=.2+(LOOK.hemi-.1)*daylight;
  hemi.color.setHSL(.57,.34,.66+daylight*.12).lerp(DAYFX.skyDusk,warm*.45).lerp(DAYFX.skyNight,nightK*.8);
  hemi.groundColor.copy(DAYFX.ground).lerp(DAYFX.groundDusk,warm*.4).multiplyScalar(1-nightK*.6);
  fill.intensity=LOOK.fill*(1-nightK*.55);fill.color.set(0xdde9ff).lerp(DAYFX.fillDusk,warm*.6);
  // brume = couleur de l'horizon du ciel (chaude à l'heure dorée, bleu nuit la nuit) : aucune cassure à l'horizon
  scene.fog.color.set(LOOK.fogDay).lerp(DAYFX.fogWarm,warm*.5).convertSRGBToLinear().lerp(DAYFX.fogNight,nightK*.94);
  skyMat.uniforms.sun.value.set(cA,sA,.25).normalize();skyMat.uniforms.night.value=nightK;skyMat.uniforms.warm.value=warm;// Le ciel est rendu en direction de caméra (sans translation) : aucune poursuite de position, donc aucun saut/parallaxe.
  skyMat.uniforms.time.value=ST.t;   // dérive des nuages procéduraux (shader du ciel)
  if(gradePass){                     // éblouissement du soleil, heure dorée et nuit dans l'étalonnage final
    const u=gradePass.uniforms;cam.updateMatrixWorld();
    DAYFX.d.set(cA,sA,.25).normalize();cam.getWorldDirection(DAYFX.e);
    const facing=DAYFX.e.dot(DAYFX.d);
    DAYFX.f.copy(cam.position).addScaledVector(DAYFX.d,400).project(cam);
    u.sunUV.value.set(DAYFX.f.x*.5+.5,DAYFX.f.y*.5+.5);
    u.glow.value=facing>0?Math.pow(facing,3)*ss(-.04,.16,sA)*(1-nightK):0;
    u.night.value=nightK;u.warm.value=warm;u.aspect.value=innerWidth/innerHeight;
  }
  if(envBox){                        // reflets du plastique : la boîte à lumière suit le soleil, la carte est recalculée toutes les ~3,5 s
    envBox.position.set(sunDir.x*62,Math.max(sunDir.y,.2)*62,sunDir.z*62);envBox.lookAt(0,0,0);
    envBox.material.color.copy(sun.color).multiplyScalar(sA>.02?2.4*Math.pow(ss(.02,.28,sA),.7):0);
    // La carte est régénérée (6 faces + convolution) : coûteux sur une petite machine, donc plus rare quand les images sont lentes.
    // Le soleil ne bouge que de 0,75° par seconde : l'écart reste invisible.
    const envEvery=perfEma>.030?10:perfEma>.020?6:3.5;
    // Recalcul seulement si le ciel a réellement changé depuis la dernière carte (soleil déplacé, heure dorée, nuit) : en pleine nuit ou
    // quand le temps est figé, on évite le micro-saccade de la convolution. Les reflets restent à jour là où l'œil peut le voir.
    if(gfxEnv&&(DAYFX.envT+=dt)>envEvery&&dt<.030){
      const ang=DAYFX.envSun.dot(sunDir)>=1?0:Math.acos(Math.max(-1,DAYFX.envSun.dot(sunDir)));
      if(DAYFX.envFirst||ang>(nightK>.97?.14:.025)||Math.abs(nightK-DAYFX.envNight)>.03||Math.abs(warm-DAYFX.envWarm)>.03){
        DAYFX.envT=0;DAYFX.envFirst=false;DAYFX.envSun.copy(sunDir);DAYFX.envNight=nightK;DAYFX.envWarm=warm;refreshEnvironment();
      }else DAYFX.envT=envEvery*.5;   // rien n'a changé : on re-teste dans un moment
    }
  }

  syncWaterChunks();syncExtensionChunks();
  // Streaming anti-saccades : ne lance aucun travail de chunk après une image déjà lente ;
  // réduit le budget sur les images intermédiaires et laisse au plus 1 étape lourde sur les images rapides.
  // Un chunk reste indivisible, mais on évite d'enchaîner terrain + objets + décor dans la même image.
  processChunkQueue(streamBudget(dt));
  updateGhost();
  moneyUpdate(dt);
  if(window.NPCs&&!window.__worldLoading){const streamingBusy=!!window.__bootLoading;NPCs.update(dt,streamingBusy);}
  if(window.Animals&&!window.__worldLoading)Animals.update(dt);   // simulation PNJ continue pendant le streaming ; apparitions et pathfinding sont différés
  frameN++;
  if((frameN&3)===0)updateStudVisibility();
  updateChunkFrustumVisibility();
  // PERF : scene.updateMatrixWorld() visitait ~3 000 objets statiques par image pour ne rien faire (matrixAutoUpdate=false, aucun changement en attente).
  // On ne descend que dans les objets qui peuvent changer : même résultat, sans le parcours.
  if(scene.matrixWorldNeedsUpdate||scene.matrixAutoUpdate)scene.updateMatrixWorld();
  else{const ch=scene.children;for(let i=0;i<ch.length;i++){const o=ch[i];if(o.visible&&(o.matrixAutoUpdate||o.matrixWorldNeedsUpdate||(o.children.length&&!o.userData.__brickChunkRoot)))o.updateMatrixWorld(false);}}
  sceneMatricesFresh=true;   // unique mise à jour des matrices pour le rendu principal (voir core.js)
  if(!SSAO_AUTORISE&&fxApi&&fxApi.stage===0)fxApi.set(1);
  if(composer&&useFX){
    try{composer.render(dt);}catch(e){composer=null;ui();renderer.render(scene,cam);}
    // Machine lente (moyenne lissée sous ~28 i/s pendant plus de 1,2 s après le démarrage, hors chargement) : d'abord on retire le SSAO seul, puis, si
    // cela ne suffit pas, tous les effets. Une machine rapide ne passe jamais ici. Réactiver « effets » repart du niveau complet.
    if(gfxAuto&&ST.t>1.5&&!window.__worldLoading&&!BOOT.busy&&chunkQueue.length+objectQueue.length+decorQueue.length+interiorQueue.length<20){
      perfSlow=perfEma>(fxApi&&fxApi.stage===0?.022:.036)?   // SSAO gardé tant que le jeu tient environ 45 i/s
        perfSlow+rawDt:Math.max(0,perfSlow-rawDt*2);
      if(perfSlow>1.2){
        perfSlow=0;perfEma=.025;
        if(fxApi&&fxApi.stage===0){fxApi.set(1);if(window.GFX)GFX.sync();console.info('[Rendu] machine lente : SSAO retiré (étalonnage conservé).');}
        else if(useFX){useFX=false;ui();console.info('[Rendu] machine lente : effets coupés.');}
      }
    }
  }else renderer.render(scene,cam);
  sceneMatricesFresh=false;   // les rendus suivants (médaillon…) recalculent leurs matrices
  hudRender(dt);
})();
