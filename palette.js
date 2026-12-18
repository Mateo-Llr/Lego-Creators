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

// ---------- 5. Composant d'interface : grille de briques ----------
const BRICK_RECTS=[   // [colonne, rangée, largeur, hauteur] sur une grille 8×4 entièrement remplie
  [0,0,1,1],[2,0,1,1],[3,0,1,1],[5,0,1,2],[6,0,1,1],
  [2,1,2,1],[4,1,1,1],[6,1,1,1],[7,1,1,1],
  [0,2,1,2],[1,2,2,1],[3,2,1,1],[4,2,1,2],[6,2,2,1],
  [1,3,3,1],[6,3,2,1],
  [1,0,1,1],[0,1,1,1],[1,1,1,1],[4,0,1,1],[7,0,1,1],[5,2,1,1],[5,3,1,1]
];
function makePalette(host,get,pick){
  const rects=COLORS.length===BRICK_RECTS.length?BRICK_RECTS:COLORS.map((_,i)=>[i%8,Math.floor(i/8),1,1]);
  host.classList.add('palette');
  host.style.setProperty('--rows',Math.max(...rects.map(r=>r[1]+r[3])));
  const grid=document.createElement('div');grid.className='pal-grid';grid.setAttribute('role','group');
  const label=document.createElement('div');label.className='pal-name';label.setAttribute('aria-live','polite');
  const show=i=>{label.textContent=NAMES[i];};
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
  return{refresh(){btns.forEach((b,i)=>{const on=i===get();b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});show(get());}};
}
