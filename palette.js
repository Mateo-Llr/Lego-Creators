// ==========================================================================
// PALETTE UNIQUE DU JEU — LE SEUL FICHIER OÙ SE DÉFINISSENT LES COULEURS
// À charger EN PREMIER (avant core.js) : aucune dépendance, ni THREE ni le DOM (sauf makePalette).
//
// Contenu :
//   1. PAL / COLORS / NAMES    la palette LEGO (anciennement dans core.js ; mêmes noms, même ordre)
//   2. Palette.*               outils : recherche, plus proche couleur, conversions, distances
//   3. Palette.game            couleurs « nommées » du jeu (terrain, nature, effets) — plus aucun hexadécimal en dur ailleurs
//   4. Palette.defaults        couleurs par défaut du personnage
//   5. makePalette()           composant d'interface (grille de briques) utilisé par tous les menus
//
// Pour changer une couleur du jeu : modifier ICI, et nulle part ailleurs.
// Les couleurs sont référencées par leur NOM BrickLink (3e colonne de PAL), jamais par leur indice :
// ajouter ou réordonner des couleurs dans PAL ne casse donc plus rien.
// ==========================================================================

// ---------- 1. Palette LEGO : [ID LEGO, nom officiel, nom BrickLink, hex] ----------
const PAL=[
  [1,'White','White',0xF4F4F4],[26,'Black','Black',0x1B2A34],[21,'Bright Red','Red',0xB40000],[23,'Bright Blue','Blue',0x1E5AA8],[24,'Bright Yellow','Yellow',0xFAC80A],[28,'Dark Green','Green',0x00852B],[106,'Bright Orange','Orange',0xD67923],[192,'Reddish Brown','Reddish Brown',0x5F3109],
  [194,'Medium Stone Grey','Light Bluish Gray',0x969696],[199,'Dark Stone Grey','Dark Bluish Gray',0x646464],[2,'Grey','Light Gray',0x8A928D],[27,'Dark Grey','Dark Gray',0x545955],[5,'Brick Yellow','Tan',0xD7BA8C],[138,'Sand Yellow','Dark Tan',0x897D62],[308,'Dark Brown','Dark Brown',0x352100],[312,'Medium Nougat','Medium Nougat',0xAA7D55],[18,'Nougat','Flesh / Nougat',0xBB805A],[283,'Light Nougat','Light Nougat',0xFFC995],
  [140,'Earth Blue','Dark Blue',0x19325A],[102,'Medium Blue','Medium Blue',0x7396C8],[322,'Medium Azur','Medium Azure',0x68C3E2],[321,'Dark Azur','Dark Azure',0x469BC3],[212,'Light Royal Blue','Bright Light Blue',0x9DC3F7],[135,'Sand Blue','Sand Blue',0x70819A],[107,'Bright Bluish Green','Dark Turquoise',0x069D9F],
  [141,'Earth Green','Dark Green',0x00451A],[37,'Bright Green','Bright Green',0x58AB41],[119,'Bright Yellowish Green','Lime',0xA5CA18],[326,'Spring Yellowish Green','Yellowish Green',0xE2F99A],[151,'Sand Green','Sand Green',0x708E7C],[330,'Olive Green','Olive Green',0x77774E],
  [154,'New Dark Red','Dark Red',0x720012],[353,'Vibrant Coral','Coral',0xFF6D77],[222,'Light Purple','Bright Pink',0xFF9ECD],[221,'Bright Purple','Dark Pink',0xD3359D],[124,'Bright Reddish Violet','Magenta',0x901F76],[268,'Medium Lilac','Dark Purple',0x441A91],[324,'Medium Lavender','Medium Lavender',0xA06EB9],[325,'Lavender','Lavender',0xCDA4DE],
  [191,'Flame Yellowish Orange','Bright Light Orange',0xFCAC00],[226,'Cool Yellow','Bright Light Yellow',0xFFEC6C],[368,'Vibrant Yellow','Vibrant Yellow',0xEDFF21],[38,'Dark Orange','Dark Orange',0x91501C],
  // Couleurs solides supplémentaires issues de LDConfig.ldr (LDraw Official Library, mise à jour 2024-04-05).
  [45,'Light Blue','Light Blue',0x97CBD9],[6,'Light Green','Light Green',0xADD9A8],[3,'Light Yellow','Light Yellow',0xFFD67F],
  [39,'Light Bluish Violet','Light Violet',0xAFBED6],[104,'Bright Violet','Purple',0x671F81],[196,'Dark Royal Blue','Dark Blue Violet',0x0E3E9A],
  [29,'Medium Green','Medium Green',0x7FC475],[223,'Light Pink','Light Pink',0xFECCCF],[217,'Brown','Light Brown',0x7B5D41],
  [100,'Light Red','Light Salmon',0xF9B7A5],[110,'Bright Bluish Violet','Violet',0x26469A],[112,'Medium Bluish Violet','Medium Violet',0x4861AC],
  [115,'Medium Yellowish Green','Medium Lime',0xB7D425],[118,'Light Bluish Green','Aqua',0x9CD6CC],[120,'Light Yellowish Green','Light Lime',0xDEEA92],
  [125,'Light Orange','Light Orange',0xF9A777],[128,'Dark Nougat','Dark Nougat',0xAD6140],[208,'Light Stone Grey','Very Light Bluish Gray',0xC8C8C8],
  [216,'Rust','Rust',0x872B17],[218,'Reddish Lilac','Reddish Lilac',0x8E5597],[219,'Lilac','Lilac',0x564E9D],
  [232,'Dove Blue','Sky Blue',0x77C9D8],[295,'Flamingo Pink','Flamingo Pink',0xFF94C2],[11,'Maersk Blue','Maersk Blue',0xABD9FF],
  [153,'Sand Red','Sand Red',0x88605E],[16,'Medium Dark Pink','Medium Dark Pink',0xF785B1],[12,'Earth Orange','Earth Orange',0xD86D2C],
  [370,'Medium Brown','Medium Brown',0x755945],[371,'Warm Tan','Medium Tan',0xCCA373],[136,'Sand Violet','Sand Purple',0x75657D],
  [402,'Reddish Orange','Reddish Orange',0xCA4C0B],
  [422,'Sienna Brown','Sienna Brown',0x915C3C],[432,'Umber Brown','Umber Brown',0x543F33],[4,'Fabuland Brown','Fabuland Brown',0xD27744],
  [105,'Bright Yellowish Orange','Medium Orange',0xF58624],[103,'Light Grey','Very Light Gray',0xBCB4A5],
  [13,'Red Orange','Fabuland Red',0xFF8014],[19,'Light Brown','Fabuland Orange',0xCF8A47],[14,'Pastel Green','Fabuland Lime',0x78FC78],
  // Couleurs TRANSPARENTES (LDConfig.ldr, codes 33-57) : 5e colonne = opacité. Elles sont en fin de liste : les indices des couleurs existantes ne
  // bougent pas. La teinte (hex) reste l'identifiant : le jeu mémorise et transmet les couleurs par valeur, la transparence se déduit donc de la valeur
  // (Palette.alpha). Aucune de ces teintes ne doit être identique à une couleur pleine (sinon l'une masquerait l'autre) : vérifié au chargement.
  [40,'Transparent','Trans-Clear',0xFCFCFC,.30],[41,'Transparent Red','Trans-Red',0xC91A09,.55],[182,'Transparent Bright Orange','Trans-Orange',0xF08F1C,.55],
  [44,'Transparent Yellow','Trans-Yellow',0xF5CD2F,.55],[311,'Transparent Bright Green','Trans-Bright Green',0x56E646,.55],[48,'Transparent Green','Trans-Green',0x237841,.55],
  [42,'Transparent Light Blue','Trans-Light Blue',0xAEE9EF,.50],[43,'Transparent Blue','Trans-Dark Blue',0x0020A0,.55],[126,'Transparent Bright Bluish Violet','Trans-Purple',0xA5A5CB,.55],
  [113,'Transparent Medium Reddish Violet','Trans-Dark Pink',0xDF6695,.55],[47,'Transparent Fluorescent Reddish Orange','Trans-Neon Orange',0xFF800D,.55],
  [49,'Transparent Fluorescent Green','Trans-Neon Green',0xC0FF00,.55],[111,'Transparent Brown','Trans-Black',0x635F52,.60],
  [229,'Transparent Very Light Blue','Trans-Very Light Blue',0xC1DFF0,.50],
  [293,'Transparent Light Royal Blue','Trans-Light Royal Blue',0x6BABE4,.50],
  // Couleurs MÉTALLIQUES (mêmes teintes que les tenons-monnaie) : 6e colonne = teinte de rendu passée à BrickTile.material().
  // La valeur hex reste l'identifiant unique : le bleu métal vaut 0x1E5AA9 pour ne pas se confondre avec le bleu plein (0x1E5AA8).
  [null,'Metallic Silver','Metal Silver',0xC8CCD4,undefined,'#c8ccd4'],
  [null,'Metallic Gold','Metal Gold',0xE8B92E,undefined,'#e8b92e'],
  [null,'Metallic Blue','Metal Blue',0x1E5AA9,undefined,'#1e5aa8'],
  [null,'Metallic Purple','Metal Purple',0xA23FD0,undefined,'#a23fd0'],
  [297,'Warm Gold','Pearl Gold',0xAA7F2E,undefined,'#aa7f2e'],
  [315,'Silver Metallic','Flat Silver',0x898788,undefined,'#898788'],
  [316,'Titanium Metallic','Pearl Dark Gray',0x3E3C39,undefined,'#3e3c39'],
  [147,'Metallic Sand Yellow','Flat Dark Gold',0x83724F,undefined,'#83724f'],
  [334,'Gold Ink','Metallic Gold',0xB8860B,undefined,'#b8860b'],
  [131,'Silver','Metallic Silver',0xA5A9B4,undefined,'#a5a9b4'],
  [298,'Cool Silver Drum Lacq','Chrome Silver',0xE0E0E0,undefined,'#e0e0e0'],
  [299,'Warm Gold Drum Lacq','Chrome Gold',0xE6C229,undefined,'#e6c229']
];
const COLORS=PAL.map(c=>c[3]), NAMES=PAL.map(c=>c[1]+' / '+c[2]+(c[0]===null?'':' ('+c[0]+')'));
// Opacité par teinte (1 = pleine). Les teintes doivent être uniques dans la palette.
const TRANSPARENT=new Map(PAL.filter(c=>c[4]!==undefined).map(c=>[c[3],c[4]]));
// Teinte de rendu des couleurs métalliques.
const METALLIC_CSS=new Map(PAL.filter(c=>c[5]!==undefined).map(c=>[c[3],c[5]]));
if(new Set(COLORS).size!==COLORS.length)console.error('[Palette] deux couleurs ont la même teinte : la transparence ou l\'indice serait ambigu(ë).');

// ---------- 2. Outils ----------
const Palette=(()=>{
  const byName=new Map(PAL.map(c=>[c[2].toLowerCase(),c[3]]));
  const rgb=v=>[v>>16&255,v>>8&255,v&255];
  const distance=(a,b)=>{const p=rgb(a),q=rgb(b);return (p[0]-q[0])**2+(p[1]-q[1])**2+(p[2]-q[2])**2;};
  // Couleur par nom BrickLink (« Tan », « Dark Bluish Gray »…). Un nom inconnu est signalé, jamais ignoré en silence.
  const hex=name=>{
    const v=byName.get(String(name).toLowerCase());
    if(v===undefined){console.error('[Palette] couleur inconnue :',name);return 0xFF00FF;}
    return v;
  };
  const index=value=>COLORS.indexOf(value);                       // indice exact, -1 si hors palette
  const has=value=>COLORS.includes(value);
  const alpha=value=>TRANSPARENT.has(value)?TRANSPARENT.get(value):1;   // opacité de la couleur (1 = pleine)
  const isTransparent=value=>TRANSPARENT.has(value);
  const isMetallic=value=>METALLIC_CSS.has(value);
  const metalCss=value=>METALLIC_CSS.get(value);
  // Matière métallique UNIQUE du jeu (celle des tenons-monnaie). Matière partagée : la cloner avant de la modifier.
  const fallbackMetals=new Map();                                 // repli si tiles.js est absent
  const metalMaterial=value=>{
    const tint=METALLIC_CSS.get(value);
    if(window.BrickTile)return window.BrickTile.material(tint);
    if(!fallbackMetals.has(value))fallbackMetals.set(value,new THREE.MeshStandardMaterial({color:new THREE.Color(tint).convertSRGBToLinear(),metalness:.55,roughness:.32}));
    return fallbackMetals.get(value);
  };
  const nearest=value=>{                                          // indice de la couleur la plus proche (jamais « arrondie » vers une transparente ou une métallique)
    const exact=COLORS.indexOf(value);if(exact>=0)return exact;
    let best=0,bestD=Infinity;
    COLORS.forEach((c,i)=>{if(TRANSPARENT.has(c)||METALLIC_CSS.has(c))return;const d=distance(value,c);if(d<bestD){bestD=d;best=i;}});
    return best;
  };
  const solidColors=COLORS.filter(c=>!TRANSPARENT.has(c)&&!METALLIC_CSS.has(c));
  const randomSolid=()=>solidColors[Math.floor(Math.random()*solidColors.length)];   // tirages aléatoires (vêtements des PNJ…) : jamais de couleur transparente
  // Pastille d'une couleur : pleine = aplat ; transparente = teinte semi-transparente sur damier (comme dans les logiciels de dessin).
  const paint=(el,value)=>{
    const a=alpha(value),s=el.style;
    if(METALLIC_CSS.has(value)){   // reflet diagonal sur la teinte de rendu
      s.backgroundColor=METALLIC_CSS.get(value);
      s.backgroundImage='linear-gradient(135deg,rgba(255,255,255,.75),rgba(255,255,255,0) 40%,rgba(0,0,0,.35) 70%,rgba(255,255,255,.35))';
      s.backgroundSize='';s.backgroundPosition='';return;
    }
    if(a>=1){s.backgroundColor=css(value);s.backgroundImage='';s.backgroundSize='';s.backgroundPosition='';return;}
    const [r,g,b]=rgb(value),tint='rgba('+r+','+g+','+b+','+Math.min(1,a+.12).toFixed(2)+')';
    s.backgroundColor='#ffffff';
    s.backgroundImage='linear-gradient('+tint+','+tint+'),conic-gradient(#9aa3b5 25%,#e8ecf5 0 50%,#9aa3b5 0 75%,#e8ecf5 0)';
    s.backgroundSize='auto,10px 10px';s.backgroundPosition='0 0,0 0';
  };
  const css=value=>'#'+value.toString(16).padStart(6,'0');        // 0xRRGGBB → '#rrggbb'
  const officialName=value=>PAL[nearest(value)][1];
  const sortedByDistance=(target,exclude)=>COLORS.filter(c=>!(exclude&&exclude.has(c))).sort((a,b)=>distance(a,target)-distance(b,target));

  // ---------- 3. Couleurs nommées du jeu ----------
  // Celles qui sont dans la palette LEGO sont résolues par nom ; les autres (teintes de rendu) sont écrites ici, une seule fois.
  const game=Object.freeze({
    // terrain
    grass:hex('Bright Green'), grassDark:0x4AA23B,                // 2e vert du terrain : même famille franche que le vert clair (pas d'olive terne)
    sand:hex('Tan'), sandRed:hex('Sand Red'), sandDark:hex('Dark Tan'), rockLight:hex('Light Bluish Gray'), rockDark:hex('Dark Bluish Gray'), snow:hex('White'),
    // terrain lointain (simplifié, évite le scintillement)
    farTone:.94,                                                // terrain lointain : coloré par la MOYENNE des vraies couleurs du terrain ci-dessus, × ce facteur (≈ ombrage des tenons et de l'occlusion ambiante du terrain détaillé ; 1 = plus clair)
    water:0x3AA6D8, groundBounce:0x4A6A30,                        // eau ; rebond vert de l'herbe dans les reflets
    // nature
    leafLight:hex('Lime'), leafDark:hex('Bright Green'), trunk:hex('Dark Brown'), cactus:hex('Bright Green'),
    // effets et interface 3D
    dust:hex('Tan'), ghostInvalid:0xFF2222, hitFlash:0xFF1717,
    itemDefault:0x929292
  });
  // Couleurs de maisons et de fleurs (listes de choix pour la génération du monde)
  const lists=Object.freeze({
    walls:['Red','Tan','Flesh / Nougat','Dark Red','Coral','Dark Orange','Dark Blue'].map(hex),
    roofs:['Dark Red','Dark Bluish Gray','Dark Blue','Dark Tan','Dark Brown'].map(hex),
    flowers:['Red','Green','Bright Pink','Blue','Dark Turquoise'].map(hex)
  });

  // ---------- 4. Personnage ----------
  const defaults=Object.freeze({
    skin:hex('Yellow'), hair:hex('Tan'), body:hex('Blue'), hand:hex('Red'), head:hex('White')
  });
  // Anciens enregistrements : la peau était un indice dans cette liste
  const legacySkins=Object.freeze([0xFAC80A,0xF6D7B3,0xBB805A,0xAA7D55,0x5F3109,0x352100,0xD7BA8C,0x969696,0xA5CA18,0x469BC3,0xCDA4DE,0xC8509B]);

  return Object.freeze({hex,hexes:names=>names.map(n=>hex(n)),index,has,nearest,css,rgb,distance,officialName,sortedByDistance,alpha,isTransparent,isMetallic,metalCss,metalMaterial,randomSolid,paint,game,lists,defaults,legacySkins});
})();

// ---------- 5. Composant d'interface : palette de VRAIES briques LDraw ----------
// Même principe que le plateau de l'inventaire : de vraies pièces LDraw (plaques 2×2 à tenons) posées sur une grille, vues de dessus
// avec un léger angle, rendues avec le moteur du jeu. Entre deux briques : une tuile (1 tenon) de marge, pour que les couleurs ne se touchent pas. Chaque brique porte sa vraie couleur : pleine (plastique satiné),
// transparente (verre teinté sur damier) ou métallique (matière métal du jeu, la même que les tenons-monnaie).
// Le rendu 3D est fait UNE fois (puis à chaque changement de taille) ; survol et sélection sont des cadres HTML par-dessus.
// Tant que les briques ne sont pas prêtes (ou si le moteur 3D / la pièce est introuvable), l'ancienne grille plate sert de repli.
// Réglages facultatifs : window.PaletteConfig = {part:'3022', cols:8, gap:1, partDirs:[…], library:'official'}   (gap : marge entre briques, en tenons ; 0 = briques collées).
const BRICK_RECTS=[   // repli plat : [colonne, rangée, largeur, hauteur] sur une grille 8×4 entièrement remplie
  [0,0,1,1],[2,0,1,1],[3,0,1,1],[5,0,1,2],[6,0,1,1],
  [2,1,2,1],[4,1,1,1],[6,1,1,1],[7,1,1,1],
  [0,2,1,2],[1,2,2,1],[3,2,1,1],[4,2,1,2],[6,2,2,1],
  [1,3,3,1],[6,3,2,1],
  [1,0,1,1],[0,1,1,1],[1,1,1,1],[4,0,1,1],[7,0,1,1],[5,2,1,1],[5,3,1,1]
];
const PaletteBricks=(()=>{
  const CFG=()=>Object.assign({part:'3022',cols:8,gap:1,library:'official',
    partDirs:['assets/tiles/','assets/ldraw/official/parts/','assets/items/','assets/heads/']},window.PaletteConfig||{});
  const PH=.4,BRICK=2,TILT=.5;                                   // 1 plaque = 0,4 tenon ; brique 2×2 = 2 tenons de côté
  const toSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;toSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  const ready=()=>typeof THREE!=='undefined'&&typeof renderer!=='undefined'&&typeof scene!=='undefined'&&
    typeof loadDatModel==='function'&&typeof LDRAW_SCALE==='number'&&LDRAW_SCALE>0;
  const linear=c=>typeof lin==='function'?lin(c):new THREE.Color(c).convertSRGBToLinear();

  // --- pièce LDraw partagée (chargée une seule fois, à l'échelle « 1 tenon = 1 unité ») ---
  let protoPromise=null;
  function loadProto(){
    if(protoPromise)return protoPromise;
    const cfg=CFG(),file=cfg.part+'.dat';
    protoPromise=(async()=>{
      if(!ready())return null;
      for(const dir of cfg.partDirs){
        try{
          const m=await loadDatModel({url:dir+file,file,library:cfg.library});
          if(!m)continue;
          let meshes=0;m.traverse(n=>{if(n.isMesh)meshes++;});
          if(!meshes)continue;
          const inner=m.clone(true);inner.rotation.x=Math.PI;inner.scale.setScalar(LDRAW_SCALE);   // même convention que l'inventaire
          const wrap=new THREE.Group();wrap.add(inner);wrap.scale.setScalar(1/(20*LDRAW_SCALE));   // 20 LDU = 1 tenon
          const g=new THREE.Group();g.add(wrap);return g;
        }catch(_){/* dossier suivant */}
      }
      return null;
    })();
    protoPromise.then(p=>{if(!p)setTimeout(()=>{protoPromise=null;},4000);});   // chargeur pas encore prêt : on retentera
    return protoPromise;
  }

  // --- environnement de studio pour les métaux : ciel dégradé + quelques boîtes à lumière, dont une dans la direction que
  //     reflètent les dessus de plaques vus d'en haut (haut et vers l'arrière). Sans lui, un métal n'a rien à refléter et paraît noir. ---
  let envTex=null,envTried=false;
  function studioEnv(){
    if(envTex||envTried)return envTex;
    envTried=true;
    try{
      const s=new THREE.Scene(),geo=new THREE.SphereGeometry(20,32,16),pos=geo.attributes.position,col=new Float32Array(pos.count*3),c=new THREE.Color();
      for(let i=0;i<pos.count;i++){
        const t=pos.getY(i)/20;                                    // -1 (bas) … 1 (haut)
        if(t>=0)c.setRGB(.55,.58,.64).lerp(new THREE.Color(.95,.97,1),Math.pow(t,.8));   // horizon gris-bleu → zénith clair
        else c.setRGB(.55,.58,.64).lerp(new THREE.Color(.12,.13,.16),Math.min(1,-t*1.6)); // sol sombre
        col[3*i]=c.r;col[3*i+1]=c.g;col[3*i+2]=c.b;
      }
      geo.setAttribute('color',new THREE.BufferAttribute(col,3));
      s.add(new THREE.Mesh(geo,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.BackSide})));
      [[0,16,-8,12,6,3.2],[-14,10,8,8,5,2.2],[14,8,-6,8,5,2.2],[0,5,18,14,3,1.6]].forEach(([x,y,z,w,h,i])=>{   // boîtes à lumière
        const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({color:new THREE.Color().setScalar(i),side:THREE.DoubleSide}));
        m.position.set(x,y,z);m.lookAt(0,0,0);s.add(m);
      });
      const gen=new THREE.PMREMGenerator(renderer);
      envTex=gen.fromScene(s,.03).texture;gen.dispose();
    }catch(e){console.warn('[Palette] environnement de studio impossible :',e&&e.message||e);envTex=null;}
    return envTex;
  }

  // --- matières : une par couleur, partagées entre toutes les palettes ---
  const mats=new Map();
  function material(c){
    let m=mats.get(c);if(m)return m;
    if(Palette.isMetallic(c)){   // métal : réfléchit un petit « studio » à lui (la matière du jeu ne reflète que l'environnement du monde → noire vue de dessus)
      const env=studioEnv();
      m=new THREE.MeshPhysicalMaterial({color:linear(parseInt(Palette.metalCss(c).slice(1),16)),metalness:.82,roughness:.26,
        clearcoat:.25,clearcoatRoughness:.2,envMapIntensity:1.25});
      if(env)m.envMap=env;
    }
    else if(Palette.isTransparent(c))                                       // verre teinté : opacité de la palette, vernis brillant
      m=new THREE.MeshPhysicalMaterial({color:linear(c),transparent:true,opacity:Math.min(1,Palette.alpha(c)+.12),roughness:.1,
        metalness:0,clearcoat:1,clearcoatRoughness:.04,envMapIntensity:1.1,depthWrite:false});
    else m=new THREE.MeshPhysicalMaterial({color:linear(c),roughness:.4,clearcoat:.18,clearcoatRoughness:.3,envMapIntensity:.55});
    mats.set(c,m);return m;
  }
  function paintBrick(o,c){
    const m=material(c);
    o.traverse(n=>{
      if(n.isMesh){n.material=m;n.castShadow=false;n.receiveShadow=false;n.frustumCulled=false;}
      else if(n.isLine||n.isLineSegments||n.isPoints)n.visible=false;    // les traits de contour crénelaient les tenons
    });
  }

  function attach(host,grid,get,pick,show){
    const cfg=CFG(),cols=Math.max(2,cfg.cols|0),n=COLORS.length,rows=Math.ceil(n/cols);
    const GAP=Math.max(0,Number.isFinite(+cfg.gap)?+cfg.gap:1),PITCH=BRICK+GAP;      // pas entre deux briques = brique + marge
    const BW=cols*PITCH-GAP,BD=rows*PITCH-GAP;                                         // plateau : marge seulement ENTRE les briques
    const css=document.createElement('style');
    if(!document.getElementById('paletteBricksStyle')){
      css.id='paletteBricksStyle';
      css.textContent=`
.pal-stage{position:relative;width:100%;margin:0 auto;touch-action:manipulation;cursor:pointer;-webkit-tap-highlight-color:transparent;outline:none;user-select:none}
.pal-stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none}
.pal-chk{position:absolute;pointer-events:none;border-radius:3px;
  background:#fff conic-gradient(#9aa3b5 25%,#e8ecf5 0 50%,#9aa3b5 0 75%,#e8ecf5 0) 0 0/10px 10px}
.pal-ring{position:absolute;pointer-events:none;box-sizing:border-box;border-radius:7px;display:none}
.pal-ring.hov{border:2px solid rgba(255,255,255,.85);box-shadow:0 0 0 1px rgba(10,16,51,.6)}
.pal-ring.sel{border:3px solid #f5c928;box-shadow:0 0 0 2px rgba(10,16,51,.7),0 0 14px 3px rgba(245,201,40,.55)}
.pal-stage:focus-visible .pal-ring.hov{border-color:#3d86ff}
`;document.head.appendChild(css);
    }
    const stage=document.createElement('div');stage.className='pal-stage';stage.style.display='none';
    stage.tabIndex=0;stage.setAttribute('role','group');stage.setAttribute('aria-label','Palette de couleurs');
    const canvas=document.createElement('canvas');
    const ringHov=document.createElement('div'),ringSel=document.createElement('div');ringHov.className='pal-ring hov';ringSel.className='pal-ring sel';
    host.insertBefore(stage,grid);

    // caméra orthographique presque verticale (comme le plateau de l'inventaire)
    const tmp=new THREE.Vector3(),camera=new THREE.OrthographicCamera(-1,1,1,-1,1,200);
    camera.position.set(0,90*Math.cos(TILT),90*Math.sin(TILT));camera.up.set(0,1,0);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
    const inv=new THREE.Matrix4().copy(camera.matrixWorld).invert();
    {let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
      for(let k=0;k<8;k++){tmp.set(k&1?BW/2:-BW/2,k&2?PH*2.2:0,k&4?BD/2:-BD/2).applyMatrix4(inv);
        x0=Math.min(x0,tmp.x);x1=Math.max(x1,tmp.x);y0=Math.min(y0,tmp.y);y1=Math.max(y1,tmp.y);}
      const pad=Math.max(.25,GAP/2);   // demi-marge tout autour : chaque brique a la même respiration que ses voisines
      camera.left=x0-pad;camera.right=x1+pad;camera.top=y1+pad;camera.bottom=y0-pad;camera.updateProjectionMatrix();}
    const aspect=(camera.right-camera.left)/(camera.top-camera.bottom);
    const cell=i=>({x:(i%cols)*PITCH,z:Math.floor(i/cols)*PITCH,w:BRICK,d:BRICK});   // emprise de la brique elle-même (sans la marge)
    const project=(r,y)=>{     // rectangle du plateau (tenons) → pourcentages de la scène
      const pt=(px,pz)=>{tmp.set(px-BW/2,y,pz-BD/2).applyMatrix4(inv);return[(tmp.x-camera.left)/(camera.right-camera.left)*100,(camera.top-tmp.y)/(camera.top-camera.bottom)*100];};
      const a=pt(r.x,r.z),b=pt(r.x+r.w,r.z+r.d);
      return{l:Math.min(a[0],b[0]),t:Math.min(a[1],b[1]),w:Math.abs(b[0]-a[0]),h:Math.abs(b[1]-a[1])};
    };
    const place=(el,r,y,grow)=>{const p=project(r,y),g=grow||0;
      el.style.left=(p.l-g)+'%';el.style.top=(p.t-g*aspect)+'%';el.style.width=(p.w+2*g)+'%';el.style.height=(p.h+2*g*aspect)+'%';};

    // scène : une brique par couleur
    const bscene=new THREE.Scene();bscene.environment=scene.environment;
    bscene.add(new THREE.HemisphereLight(0xffffff,0x8899aa,.6));
    const sun=new THREE.DirectionalLight(0xfff4e0,1.1);sun.position.set(-1.6,3,1.8);bscene.add(sun);

    let built=false,building=null,tries=0,rt=null,work=null,pxKey='',drawn=false,raf=0,hover=-1,kb=-1;
    async function build(){
      const proto=await loadProto();if(!proto)throw new Error('pièce introuvable');
      COLORS.forEach((c,i)=>{
        const o=proto.clone(true),r=cell(i);
        o.position.set(r.x+BRICK/2-BW/2,PH,r.z+BRICK/2-BD/2);paintBrick(o,c);bscene.add(o);
        if(Palette.isTransparent(c)){const k=document.createElement('div');k.className='pal-chk';place(k,r,PH*.5,-.5);stage.appendChild(k);}   // damier sous les briques transparentes
      });
      stage.appendChild(canvas);stage.appendChild(ringHov);stage.appendChild(ringSel);
      built=true;
    }
    function ensure(){
      if(built||building||tries>=4||!ready())return;
      tries++;
      building=build().catch(e=>{console.warn('[Palette] briques 3D indisponibles (grille plate conservée) :',e&&e.message||e);})
        .finally(()=>{building=null;if(built)after();else if(tries<4)setTimeout(ensure,1500*tries);});
    }

    function size(){
      const w=Math.round(host.clientWidth||grid.clientWidth||0);if(w<60)return null;
      const h=Math.round(w/aspect),pr=Math.min(window.devicePixelRatio||1,2);
      let dw=Math.round(w*pr),dh=Math.round(h*pr);
      if(dw*dh>2.2e6){const f=Math.sqrt(2.2e6/(dw*dh));dw=Math.round(dw*f);dh=Math.round(dh*f);}
      const ss=Math.max(1,Math.min(2,Math.sqrt(4e6/(dw*dh))));
      return{w,h,dw,dh,rw:Math.round(dw*ss),rh:Math.round(dh*ss)};
    }
    function renderNow(){
      raf=0;if(!built)return;
      const s=size();if(!s)return;
      stage.style.height=s.h+'px';
      const key=s.dw+'x'+s.dh+'x'+s.rw+'x'+s.rh;
      if(key===pxKey&&drawn)return;   // même taille : l'image est déjà à jour (survol et sélection ne demandent aucun rendu)
      if(key!==pxKey){
        drawn=false;
        if(rt)rt.dispose();
        try{rt=new THREE.WebGLRenderTarget(s.rw,s.rh,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat,samples:4});}
        catch(_){rt=new THREE.WebGLRenderTarget(s.rw,s.rh,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});}
        const big=document.createElement('canvas');big.width=s.rw;big.height=s.rh;const bg=big.getContext('2d');
        canvas.width=s.dw;canvas.height=s.dh;
        work={big,bg,img:bg.createImageData(s.rw,s.rh),buf:new Uint8Array(s.rw*s.rh*4),hold:new THREE.Color(),g:canvas.getContext('2d')};
        pxKey=key;
      }
      if(scene.environment)bscene.environment=scene.environment;   // l'environnement du monde peut arriver après la création de la palette
      const prevT=renderer.getRenderTarget(),prevA=renderer.getClearAlpha();renderer.getClearColor(work.hold);
      try{
        renderer.setRenderTarget(rt);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(bscene,camera);
        renderer.readRenderTargetPixels(rt,0,0,s.rw,s.rh,work.buf);
        const d=work.buf,o=work.img.data,W4=s.rw*4;
        for(let y=0;y<s.rh;y++){const a=(s.rh-1-y)*W4,b=y*W4;
          for(let x=0;x<W4;x+=4){
            const al=d[a+x+3];
            if(al===0){o[b+x]=o[b+x+1]=o[b+x+2]=o[b+x+3]=0;continue;}
            const k=al<255?255/al:1;   // le fondu des matières transparentes arrive prémultiplié : on le défait avant putImageData
            o[b+x]=toSRGB[Math.min(255,d[a+x]*k)|0];o[b+x+1]=toSRGB[Math.min(255,d[a+x+1]*k)|0];o[b+x+2]=toSRGB[Math.min(255,d[a+x+2]*k)|0];o[b+x+3]=al;
          }}
        work.bg.putImageData(work.img,0,0);
        work.g.clearRect(0,0,s.dw,s.dh);work.g.imageSmoothingEnabled=true;work.g.imageSmoothingQuality='high';work.g.drawImage(work.big,0,0,s.dw,s.dh);drawn=true;
      }catch(e){console.warn('[Palette] rendu des briques impossible :',e&&e.message||e);}
      finally{renderer.setRenderTarget(prevT);renderer.setClearColor(work.hold,prevA);}
    }
    const schedule=()=>{if(!raf)raf=requestAnimationFrame(renderNow);};

    // cadres de survol / sélection (HTML : aucun nouveau rendu 3D)
    function rings(){
      const s=get();
      if(s>=0&&s<n){place(ringSel,cell(s),PH,.35);ringSel.style.display='block';}else ringSel.style.display='none';
      const h=hover>=0?hover:kb;
      if(h>=0&&h<n&&h!==s){place(ringHov,cell(h),PH,.35);ringHov.style.display='block';}else ringHov.style.display='none';
    }
    function after(){
      if(!built)return;
      stage.style.display='';grid.style.display='none';
      const s=size();if(s)stage.style.height=s.h+'px';
      schedule();rings();
    }

    // sélection à la souris : rayon de la caméra orthographique → plan du dessus des plaques
    const dir=new THREE.Vector3(),org=new THREE.Vector3();
    function cellAt(e){
      const r=stage.getBoundingClientRect();if(!r.width)return -1;
      const fx=(e.clientX-r.left)/r.width,fy=(e.clientY-r.top)/r.height;
      org.set(camera.left+fx*(camera.right-camera.left),camera.top-fy*(camera.top-camera.bottom),0).applyMatrix4(camera.matrixWorld);
      dir.set(0,0,-1).transformDirection(camera.matrixWorld);
      if(Math.abs(dir.y)<1e-6)return -1;
      const t=(PH-org.y)/dir.y,px=org.x+t*dir.x+BW/2,pz=org.z+t*dir.z+BD/2;
      const col=Math.floor((px+GAP/2)/PITCH),row=Math.floor((pz+GAP/2)/PITCH);   // la marge est partagée à égalité entre les deux briques voisines : le clic ou le toucher ne tombe jamais « dans le vide »
      if(col<0||col>=cols||row<0||row>=rows)return -1;
      const i=row*cols+col;return i<n?i:-1;
    }
    stage.addEventListener('pointermove',e=>{if(e.pointerType==='touch')return;const i=cellAt(e);if(i!==hover){hover=i;kb=-1;rings();show(i>=0?i:get());}});
    stage.addEventListener('pointerleave',()=>{if(hover>=0){hover=-1;rings();show(get());}});
    stage.addEventListener('click',e=>{const i=cellAt(e);if(i>=0){hover=-1;pick(i);rings();}});
    stage.addEventListener('focus',()=>{if(kb<0)kb=Math.max(0,get());rings();show(kb);});
    stage.addEventListener('blur',()=>{kb=-1;rings();show(get());});
    stage.addEventListener('keydown',e=>{
      const k=e.key;let i=kb<0?Math.max(0,get()):kb;
      if(k==='ArrowRight')i=Math.min(n-1,i+1);else if(k==='ArrowLeft')i=Math.max(0,i-1);
      else if(k==='ArrowDown')i=Math.min(n-1,i+cols);else if(k==='ArrowUp')i=Math.max(0,i-cols);
      else if(k==='Home')i=0;else if(k==='End')i=n-1;
      else if(k==='Enter'||k===' '){e.preventDefault();pick(i);return;}
      else return;
      e.preventDefault();kb=i;hover=-1;rings();show(i);
    });

    // visibilité / taille : le menu est souvent caché au chargement
    if(typeof ResizeObserver==='function')new ResizeObserver(()=>{if(!built)ensure();else{after();}}).observe(host);
    ensure();
    return{refresh(){if(!built)ensure();else{rings();if(stage.style.display==='none')after();}}};
  }
  return Object.freeze({attach,ready});
})();

function makePalette(host,get,pick){
  const rects=COLORS.length===BRICK_RECTS.length?BRICK_RECTS:COLORS.map((_,i)=>[i%8,Math.floor(i/8),1,1]);
  host.classList.add('palette');
  host.style.setProperty('--rows',Math.max(...rects.map(r=>r[1]+r[3])));
  const grid=document.createElement('div');grid.className='pal-grid';grid.setAttribute('role','group');
  const label=document.createElement('div');label.className='pal-name';label.setAttribute('aria-live','polite');
  const show=i=>{label.textContent=NAMES[i];};
  // Grille plate : repli tant que les briques 3D ne sont pas prêtes (ou si le moteur 3D est absent)
  const btns=COLORS.map((c,i)=>{
    const [x,y,w,h]=rects[i],b=document.createElement('button');
    b.type='button';b.className='pal-brick';b.title=NAMES[i];b.setAttribute('aria-label',NAMES[i]);
    b.style.setProperty('--c','#'+c.toString(16).padStart(6,'0'));
    if(Palette.isMetallic(c)){b.classList.add('pal-metal');b.style.setProperty('--c',Palette.metalCss(c));Palette.paint(b,c);}
    if(Palette.isTransparent(c)){b.classList.add('pal-trans');Palette.paint(b,c);}   // brique transparente : teinte sur damier (le fond inline l'emporte sur la feuille de style)
    b.style.gridColumn=(x+1)+' / span '+w;b.style.gridRow=(y+1)+' / span '+h;
    b.onclick=()=>pick(i);
    b.onmouseenter=b.onfocus=()=>show(i);b.onmouseleave=b.onblur=()=>show(get());
    grid.appendChild(b);return b;
  });
  host.append(grid,label);
  let bricks=null;
  try{if(PaletteBricks.ready()||typeof THREE!=='undefined')bricks=PaletteBricks.attach(host,grid,get,pick,show);}
  catch(e){console.warn('[Palette] briques 3D désactivées :',e&&e.message||e);}
  return{refresh(){
    btns.forEach((b,i)=>{const on=i===get();b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
    show(get());if(bricks)bricks.refresh();
  }};
}
