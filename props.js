// ==========================================================================
// props.js — CATALOGUE « INTELLIGENT » DE PETITS BUILDS EN BRIQUES + PLACEMENT COHÉRENT DANS LES VILLES
// À charger après palette.js et core.js (core.js l'appelle au moment de générer un chunk de ville ; l'ordre exact importe peu).
//
// Un asset = une liste de boîtes [x, z, largeur, profondeur, y, hauteur, couleur] en tenons / plaques, dans un repère local :
//   · x, z : coin du pavé, l'origine est le coin nord-ouest de l'EMPREINTE (foot) ; la FACE AVANT de l'objet est du côté +z ;
//   · y, hauteur : en PLAQUES (3 plaques = 1 brique) ; la couleur est un « emplacement » (slot) résolu par la variante choisie,
//     puis par le style de la maison, puis directement par son nom BrickLink (palette.js). 'GLASS' = vitre transparente, 'LIGHT' = lampe.
//   · chaque boîte est découpée en VRAIES briques / plaques LDraw réellement chargées (jamais une pièce absente).
// Un asset sait aussi OÙ il a sa place : zones (kerb = bord du trottoir, wall = côté façade, corner = angle de carrefour, garden,
// park, living, kitchen, bath, bed, study, lobby, office), ancrage (wall = dos au mur, corner, free), dégagement devant lui (clear),
// et s'il est trop haut pour masquer une fenêtre (déduit de sa hauteur).
//
// API  (window.BrickProps) :
//   catalog                      → tous les assets (nom → définition)
//   buildInterior(plan, put)     → dalles d'étages, escaliers, cloisons et mobilier d'un bâtiment (appelé par collectBuilding)
//   cityDecor(env, c, cx, cz, tier, put) → mobilier urbain (carrefours, trottoirs) et jardins / parcs d'un chunk de ville
//   place(name, opts, put, env)  → pose un asset isolé : opts = {x, z, y, facing 0-3, variant, seed}  (coordonnées monde, en tenons)
// ==========================================================================
(()=>{
  'use strict';
  const GLASS='GLASS',LIGHT='LIGHT';
  const gid=()=>typeof GLASS_ID!=='undefined'?GLASS_ID:0x0A3463;     // couleurs réservées : voir core.js (matériaux spéciaux)
  const lid=()=>typeof LAMP_ID!=='undefined'?LAMP_ID:0xFFE8A0;
  const hex=name=>name===GLASS?gid():name===LIGHT?lid():Palette.hex(name);

  // ---------- 1. Catalogue ----------
  const CAT=Object.create(null);
  function def(name,o){
    const a=Object.assign({name,zones:[],anchor:'free',clear:0,w:1,lod:0,flat:false,pal:[{}]},o);
    a.h=a.parts.reduce((m,p)=>Math.max(m,p[4]+p[5]),0);
    CAT[name]=Object.freeze(a);
  }
  const WOODS=[{wood:'Reddish Brown'},{wood:'Dark Tan'},{wood:'Dark Orange'}];

  // ---- mobilier urbain ----
  def('street_lamp',{zones:['kerb'],foot:[2,2],lod:1,pal:[{base:'Dark Bluish Gray',pole:'Black'},{base:'Black',pole:'Dark Green'},{base:'Dark Gray',pole:'Dark Blue'}],
    parts:[[0,0,2,2,0,2,'base'],[0,0,1,1,2,28,'pole'],[0,0,1,5,30,1,'pole'],[0,4,1,1,27,3,'LIGHT']]});   // le bras dépasse de l'empreinte : il surplombe la chaussée
  def('traffic_light',{foot:[3,2],lod:1,parts:[[0,0,2,2,0,1,'pole'],[0,0,1,1,1,29,'pole'],
    [0,0,1,1,30,9,'Black'],[0,1,1,1,31,2,'Red'],[0,1,1,1,34,2,'Yellow'],[0,1,1,1,37,2,'Green'],
    [1,0,1,1,30,9,'Black'],[2,0,1,1,31,2,'Red'],[2,0,1,1,34,2,'Yellow'],[2,0,1,1,37,2,'Green']],pal:[{pole:'Dark Bluish Gray'}]});
  def('street_tree',{zones:['kerb'],foot:[6,6],w:1.2,lod:1,pal:[{leaf:'Bright Green'},{leaf:'Lime'},{leaf:'Green'}],
    parts:[[1,1,4,4,0,2,'Dark Tan'],[2,2,2,2,2,1,'Dark Brown'],[2,2,2,2,3,15,'Dark Brown'],[0,0,6,6,18,3,'leaf'],[1,1,4,4,21,3,'leaf'],[2,2,2,2,24,2,'leaf']]});
  def('bench',{zones:['wall','park','garden'],foot:[8,3],anchor:'wall',clear:3,w:3,pal:[{seat:'Reddish Brown',leg:'Dark Bluish Gray'},{seat:'Dark Tan',leg:'Black'},{seat:'Dark Green',leg:'Dark Bluish Gray'}],
    parts:[[0,0,8,3,2,1,'seat'],[0,0,8,1,3,3,'seat'],[0,0,1,3,0,2,'leg'],[7,0,1,3,0,2,'leg'],[0,1,1,2,3,2,'leg'],[7,1,1,2,3,2,'leg']]});
  def('trash_bin',{zones:['kerb','wall','park'],foot:[2,2],w:1.5,pal:[{body:'Dark Green',lid:'Dark Bluish Gray'},{body:'Dark Bluish Gray',lid:'Black'},{body:'Blue',lid:'Dark Blue'}],
    parts:[[0,0,2,2,0,5,'body'],[0,0,2,2,5,1,'lid']]});
  def('mailbox',{zones:['wall'],foot:[2,2],pal:[{box:'Blue'},{box:'Red'},{box:'Yellow'}],
    parts:[[0,0,2,2,0,4,'Dark Bluish Gray'],[0,0,2,2,4,3,'box'],[0,0,1,1,7,1,'Red']]});
  def('hydrant',{zones:['corner'],foot:[2,2],parts:[[0,0,2,2,0,1,'Dark Red'],[0,0,2,2,1,5,'Red'],[0,0,2,2,6,1,'Yellow']]});
  def('bollard',{zones:['kerb'],foot:[1,1],w:.8,parts:[[0,0,1,1,0,5,'Yellow'],[0,0,1,1,5,1,'Black']]});
  def('planter',{zones:['wall','garden'],foot:[6,2],w:2,pal:[{f1:'Red',f2:'Yellow'},{f1:'Bright Pink',f2:'White'},{f1:'Orange',f2:'Bright Light Blue'}],
    parts:[[0,0,6,2,0,3,'Dark Tan'],[0,0,6,2,3,2,'Green'],[1,0,1,1,5,1,'f1'],[3,1,1,1,5,1,'f2'],[5,0,1,1,5,1,'f1']]});
  def('bus_shelter',{foot:[14,5],anchor:'wall',lod:1,pal:[{roof:'Dark Bluish Gray',post:'Black',seat:'Dark Tan'}],
    parts:[[0,0,14,5,30,1,'roof'],[0,0,1,1,0,30,'post'],[13,0,1,1,0,30,'post'],[1,0,12,1,4,26,'GLASS'],[0,1,1,3,4,26,'GLASS'],[13,1,1,3,4,26,'GLASS'],
      [2,1,10,2,2,1,'seat'],[2,1,1,2,0,2,'post'],[11,1,1,2,0,2,'post']]});
  // ---- jardins et parcs ----
  def('garden_tree',{zones:['garden','park'],foot:[8,8],w:3,lod:1,pal:[{leaf:'Bright Green'},{leaf:'Lime'},{leaf:'Green'}],
    parts:[[3,3,2,2,0,18,'Dark Brown'],[0,0,8,8,18,3,'leaf'],[1,1,6,6,21,3,'leaf'],[2,2,4,4,24,3,'leaf'],[3,3,2,2,27,2,'leaf']]});
  def('pine',{zones:['garden','park'],foot:[6,6],w:1.5,lod:1,parts:[[2,2,2,2,0,6,'Dark Brown'],[0,0,6,6,6,3,'Dark Green'],[1,1,4,4,9,3,'Dark Green'],[2,2,2,2,12,3,'Dark Green']]});
  def('bush',{zones:['garden','park'],foot:[4,4],w:2,pal:[{leaf:'Green'},{leaf:'Bright Green'},{leaf:'Dark Green'}],parts:[[0,0,4,4,0,3,'leaf'],[1,1,2,2,3,2,'leaf']]});
  def('picnic_table',{zones:['park','garden'],foot:[8,6],parts:[[0,1,8,4,5,1,'wood'],[1,1,1,4,0,5,'leg'],[6,1,1,4,0,5,'leg'],[0,0,8,1,3,1,'wood'],[0,5,8,1,3,1,'wood'],
    [1,0,1,1,0,3,'leg'],[6,0,1,1,0,3,'leg'],[1,5,1,1,0,3,'leg'],[6,5,1,1,0,3,'leg']],pal:[{wood:'Reddish Brown',leg:'Dark Brown'},{wood:'Dark Tan',leg:'Dark Bluish Gray'}]});
  def('doghouse',{zones:['garden'],foot:[6,6],w:.6,pal:[{wall:'Tan',roof:'Red'},{wall:'White',roof:'Dark Blue'}],
    parts:[[0,0,1,6,0,6,'wall'],[5,0,1,6,0,6,'wall'],[1,0,4,1,0,6,'wall'],[1,5,4,1,4,2,'wall'],[0,0,6,6,6,1,'roof'],[1,1,4,4,7,1,'roof'],[2,2,2,2,8,1,'roof']]});
  def('fountain',{foot:[10,10],lod:1,pal:[{water:'Medium Azure'},{water:'Bright Light Blue'}],
    parts:[[0,0,10,1,0,4,'Light Bluish Gray'],[0,9,10,1,0,4,'Light Bluish Gray'],[0,1,1,8,0,4,'Light Bluish Gray'],[9,1,1,8,0,4,'Light Bluish Gray'],
      [1,1,8,8,0,2,'water'],[4,4,2,2,2,8,'Light Bluish Gray'],[3,3,4,4,10,1,'Light Bluish Gray'],[4,4,2,2,11,3,'water']]});

  // ---- séjour / chambre / cuisine / salle de bain / bureau ----
  def('sofa',{zones:['living'],foot:[12,5],anchor:'wall',clear:3,w:0,pal:[{fab:'Dark Blue',cush:'Medium Blue'},{fab:'Dark Red',cush:'Coral'},{fab:'Dark Green',cush:'Bright Green'},{fab:'Dark Bluish Gray',cush:'Light Bluish Gray'}],
    parts:[[0,0,12,1,0,9,'fab'],[0,1,1,4,0,6,'fab'],[11,1,1,4,0,6,'fab'],[1,1,10,4,0,4,'fab'],[1,1,10,4,4,1,'cush']]});
  def('loveseat',{zones:['lobby'],foot:[8,5],anchor:'wall',clear:3,w:0,pal:[{fab:'Dark Blue',cush:'Medium Blue'},{fab:'Dark Bluish Gray',cush:'Light Bluish Gray'}],
    parts:[[0,0,8,1,0,9,'fab'],[0,1,1,4,0,6,'fab'],[7,1,1,4,0,6,'fab'],[1,1,6,4,0,4,'fab'],[1,1,6,4,4,1,'cush']]});
  def('armchair',{zones:['living'],foot:[5,5],anchor:'wall',clear:2,pal:[{fab:'Dark Red',cush:'Coral'},{fab:'Dark Blue',cush:'Medium Blue'},{fab:'Dark Orange',cush:'Bright Light Orange'}],
    parts:[[0,0,5,1,0,9,'fab'],[0,1,1,4,0,6,'fab'],[4,1,1,4,0,6,'fab'],[1,1,3,4,0,4,'fab'],[1,1,3,4,4,1,'cush']]});
  def('coffee_table',{foot:[8,4],parts:[[0,0,8,4,3,1,'wood'],[0,0,1,1,0,3,'leg'],[7,0,1,1,0,3,'leg'],[0,3,1,1,0,3,'leg'],[7,3,1,1,0,3,'leg']]});
  def('tv_stand',{foot:[10,3],anchor:'wall',clear:5,parts:[[0,0,10,3,0,4,'wood'],[1,0,8,1,4,7,'Black'],[1,1,8,1,4,7,'Dark Blue']]});
  def('bookshelf',{zones:['living','study'],foot:[8,2],anchor:'wall',clear:2,w:1.5,
    parts:[[0,0,8,1,0,14,'wood'],[0,1,1,1,0,14,'wood'],[7,1,1,1,0,14,'wood'],[1,1,6,1,0,1,'wood'],[1,1,6,1,4,1,'wood'],[1,1,6,1,8,1,'wood'],[1,1,6,1,13,1,'wood'],
      [1,1,2,1,1,3,'Red'],[3,1,2,1,1,3,'Blue'],[5,1,2,1,1,3,'Yellow'],[1,1,3,1,5,3,'Dark Green'],[4,1,3,1,5,3,'Orange'],[1,1,2,1,9,3,'Dark Blue'],[3,1,3,1,9,3,'Red']]});
  def('dining_table',{foot:[6,4],parts:[[0,0,6,4,5,1,'wood'],[0,0,1,1,0,5,'leg'],[5,0,1,1,0,5,'leg'],[0,3,1,1,0,5,'leg'],[5,3,1,1,0,5,'leg']]});
  def('chair',{foot:[2,2],pal:[{c:'wood'},{c:'Black'}],parts:[[0,0,2,2,0,3,'c'],[0,0,2,1,3,4,'c']]});
  def('rug',{flat:true,foot:[10,8],parts:[[0,0,10,2,0,1,'rug'],[0,6,10,2,0,1,'rug'],[0,2,2,4,0,1,'rug'],[8,2,2,4,0,1,'rug'],[2,2,6,4,0,1,'rug2']]});
  def('plant',{zones:['living','kitchen','bed','study','lobby','office'],foot:[3,3],anchor:'corner',w:2,pal:[{pot:'Reddish Brown',leaf:'Green'},{pot:'Dark Bluish Gray',leaf:'Bright Green'},{pot:'White',leaf:'Dark Green'}],
    parts:[[0,0,3,3,0,3,'pot'],[0,0,3,3,3,3,'leaf'],[1,1,1,1,6,3,'leaf']]});
  def('floor_lamp',{zones:['living','bed','study','lobby'],foot:[2,2],anchor:'corner',parts:[[0,0,2,2,0,1,'Black'],[0,0,1,1,1,12,'Black'],[0,0,2,2,13,3,'LIGHT']]});
  def('bed',{zones:[],foot:[7,10],anchor:'wall',clear:2,pal:[{sheet:'White',blanket:'Blue'},{sheet:'White',blanket:'Dark Red'},{sheet:'Bright Light Yellow',blanket:'Dark Green'},{sheet:'White',blanket:'Medium Lavender'}],
    parts:[[0,0,7,10,0,3,'wood'],[0,0,7,1,3,6,'wood'],[0,1,7,9,3,2,'sheet'],[1,1,2,2,5,1,'White'],[4,1,2,2,5,1,'White'],[0,4,7,6,5,1,'blanket']]});
  def('nightstand',{zones:[],foot:[3,3],anchor:'wall',parts:[[0,0,3,3,0,5,'wood'],[1,1,1,1,5,3,'LIGHT']]});
  def('wardrobe',{foot:[8,3],anchor:'wall',clear:3,parts:[[0,0,8,2,0,15,'wood'],[0,2,3,1,0,15,'wood'],[5,2,3,1,0,15,'wood'],[3,2,2,1,0,15,'Black']]});
  def('desk',{zones:[],foot:[8,4],anchor:'wall',clear:3,parts:[[0,0,8,4,5,1,'wood'],[0,0,1,4,0,5,'leg'],[7,0,1,4,0,5,'leg'],[3,0,3,1,6,4,'Black'],[3,1,3,1,6,4,'Dark Blue'],[3,2,3,1,6,1,'Dark Bluish Gray']]});
  def('bathtub',{foot:[10,5],anchor:'wall',clear:3,parts:[[0,0,10,5,0,5,'White'],[1,1,8,3,5,1,'Medium Azure']]});
  def('toilet',{foot:[3,4],anchor:'wall',clear:3,parts:[[0,0,3,1,0,6,'White'],[0,1,3,3,0,3,'White'],[0,1,3,3,3,1,'Light Bluish Gray']]});
  def('bath_sink',{foot:[4,3],anchor:'wall',clear:3,parts:[[1,0,2,2,0,5,'White'],[0,0,4,3,5,2,'White'],[1,0,2,1,7,2,'Light Bluish Gray']]});
  def('fridge',{foot:[4,4],anchor:'wall',clear:3,pal:[{f:'White'},{f:'Light Bluish Gray'}],parts:[[0,0,4,3,0,14,'f'],[1,3,1,1,5,5,'Dark Bluish Gray']]});
  def('stove',{foot:[4,3],anchor:'wall',clear:3,parts:[[0,0,4,3,0,7,'White'],[0,0,4,3,7,1,'Black'],[1,1,2,1,8,1,'Dark Bluish Gray']]});
  def('counter',{foot:[4,3],anchor:'wall',clear:3,parts:[[0,0,4,3,0,7,'cab'],[0,0,4,3,7,1,'top']]});
  def('sink_counter',{foot:[4,3],anchor:'wall',clear:3,parts:[[0,0,4,3,0,7,'cab'],[0,0,4,1,7,1,'top'],[0,2,4,1,7,1,'top'],[0,1,1,1,7,1,'top'],[3,1,1,1,7,1,'top'],[1,1,2,1,7,1,'Light Bluish Gray'],[1,0,2,1,8,2,'Light Bluish Gray']]});
  def('reception',{foot:[16,4],anchor:'wall',clear:3,parts:[[0,0,16,3,0,6,'cab'],[0,0,16,4,6,1,'top'],[2,1,3,1,7,3,'Black'],[2,2,3,1,7,1,'Dark Bluish Gray']]});
  def('filing_cabinet',{zones:['office'],foot:[3,3],anchor:'wall',clear:2,w:2,parts:[[0,0,3,3,0,10,'Light Bluish Gray'],[0,0,3,3,10,1,'Dark Bluish Gray']]});
  def('copier',{zones:['office'],foot:[4,3],anchor:'wall',clear:3,parts:[[0,0,4,3,0,8,'Light Bluish Gray'],[0,0,4,3,8,1,'Dark Bluish Gray'],[0,1,4,1,9,1,'White']]});
  def('water_cooler',{zones:['office','lobby'],foot:[2,2],anchor:'corner',parts:[[0,0,2,2,0,8,'White'],[0,0,2,2,8,5,'Medium Azure']]});
  def('vending',{zones:['lobby'],foot:[4,3],anchor:'wall',clear:3,w:.7,parts:[[0,0,4,2,0,14,'Red'],[0,2,3,1,3,9,'Dark Blue'],[3,2,1,1,3,9,'Black'],[0,2,4,1,0,3,'Red'],[0,2,4,1,12,2,'Red']]});
  def('conf_table',{foot:[14,6],parts:[[0,0,14,6,5,1,'wood'],[2,1,2,4,0,5,'leg'],[10,1,2,4,0,5,'leg']]});

  let _tc=null;const GTC=()=>{if(!_tc||_tc.size>4000)_tc=new Map();return _tc;};   // cache de pavage partagé entre les chunks (les pièces disponibles ne changent plus après le chargement)
  // ---------- 2. Géométrie : rotation, découpage en briques, couleurs ----------
  function prng(seed){let a=seed>>>0;return()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};}
  const pickW=(list,r)=>{let t=0;list.forEach(a=>t+=a.w);r*=t;for(const a of list){r-=a.w;if(r<0)return a;}return list[list.length-1];};
  const pool=(zone)=>Object.values(CAT).filter(a=>a.zones.includes(zone)&&a.w>0);
  function rotRect(r,W,D,k){   // k quarts de tour horaires (vus de dessus) d'un pavé [x,z,w,d] dans une empreinte W×D
    let x=r[0],z=r[1],w=r[2],d=r[3];
    for(let i=0;i<k;i++){const nx=D-(z+d),nz=x,nw=d,nd=w;x=nx;z=nz;w=nw;d=nd;const t=W;W=D;D=t;}
    return[x,z,w,d];
  }
  const footRot=(a,f)=>f&1?[a.foot[1],a.foot[0]]:[a.foot[0],a.foot[1]];
  function layers(y,h){const o=[];const e=y+h;while(y<e){if(e-y>=3){o.push([y,3]);y+=3;}else{o.push([y,1]);y++;}}return o;}
  function shapesFor(env,kind){   // formes a×b réellement chargées (plus grandes d'abord)
    env._sh=env._sh||{};if(env._sh[kind])return env._sh[kind];
    const hh=kind==='b'?env.H:env.P,list=[];
    for(let a=1;a<=16;a++)for(let b=1;b<=16;b++)if(env.has(a,b,hh))list.push([a,b]);
    list.sort((p,q)=>(q[0]*q[1]-p[0]*p[1])||(q[0]-p[0]));
    return env._sh[kind]=list;
  }
  function tileRect(ctx,w,d,kind,alt){   // pavage glouton d'un rectangle w×d ; alt change le sens de balayage d'une couche à l'autre
    const key=w+'x'+d+kind+alt;let out=ctx.tc.get(key);if(out)return out;
    const cand=shapesFor(ctx.env,kind),used=new Uint8Array(w*d);out=[];
    const visit=(x,z)=>{
      if(used[z*w+x])return;
      for(const c of cand){
        const a=c[0],b=c[1];if(x+a>w||z+b>d)continue;
        let ok=true;for(let zz=z;zz<z+b&&ok;zz++)for(let xx=x;xx<x+a;xx++)if(used[zz*w+xx]){ok=false;break;}
        if(!ok)continue;
        for(let zz=z;zz<z+b;zz++)for(let xx=x;xx<x+a;xx++)used[zz*w+xx]=1;
        out.push([x,z,a,b]);return;
      }
      used[z*w+x]=1;   // aucune pièce ne convient : case laissée vide
    };
    if(alt){for(let x=0;x<w;x++)for(let z=0;z<d;z++)visit(x,z);}else{for(let z=0;z<d;z++)for(let x=0;x<w;x++)visit(x,z);}
    ctx.tc.set(key,out);return out;
  }
  // Une boîte monde (coin nord-ouest wx,wz ; w×d ; y et hauteur en plaques depuis baseY) → briques / plaques / vitre
  function boxWorld(ctx,wx,wz,w,d,baseY,yP,hP,color,alt){
    if(w<=0||d<=0||hP<=0)return;
    const env=ctx.env,P=env.P;
    if(color===gid()){ctx.put(w,d,hP*P,wx+w/2,baseY+yP*P,wz+d/2,color);return;}   // vitre : un seul panneau mince
    let li=0;
    for(const l of layers(yP,hP)){
      const kind=l[1]===3?'b':'p',hh=kind==='b'?env.H:P;
      for(const t of tileRect(ctx,w,d,kind,(alt===undefined?li:alt)&1))ctx.put(t[2],t[3],hh,wx+t[0]+t[2]/2,baseY+l[0]*P,wz+t[1]+t[3]/2,color);
      li++;
    }
  }
  function resolve(slot,variant,style){let n=variant[slot]||slot;if(style&&style[n])n=style[n];return hex(n);}   // emplacement → variante → style de la maison → nom BrickLink
  // Pose un asset : (X,Z) = coin nord-ouest de l'empreinte tournée de f quarts de tour ; wr convertit un pavé en coin monde
  function emitAsset(ctx,a,variant,style,f,X,Z,wr,baseY,lift){
    if(a.external){   // asset du catalogue (world-assets.js) : pièces, modèle LDraw ou assemblage, avec collision
      const w=wr(X,Z,a.foot[0],a.foot[1]);BrickWorldAssets.emitCity(a.external,w[0],w[1],f,baseY,ctx.tier||0,ctx.put,ctx.env);return;
    }
    const W=a.foot[0],D=a.foot[1];
    for(const p of a.parts){
      const r=rotRect([p[0],p[1],p[2],p[3]],W,D,f),w=wr(X+r[0],Z+r[1],r[2],r[3]);
      boxWorld(ctx,w[0],w[1],r[2],r[3],baseY,p[4]+(a.flat?0:lift||0),p[5],resolve(p[6],variant,style),undefined);
    }
  }
  const STYLES=[
    {wood:'Reddish Brown',leg:'Dark Brown',cab:'White',top:'Dark Bluish Gray',rug:'Dark Red',rug2:'Tan',wall:'White'},
    {wood:'Dark Tan',leg:'Reddish Brown',cab:'Light Bluish Gray',top:'Reddish Brown',rug:'Dark Blue',rug2:'Light Bluish Gray',wall:'Tan'},
    {wood:'Dark Orange',leg:'Reddish Brown',cab:'Dark Red',top:'White',rug:'Dark Green',rug2:'Tan',wall:'Bright Light Yellow'},
    {wood:'Medium Nougat',leg:'Dark Brown',cab:'Dark Blue',top:'Light Bluish Gray',rug:'Medium Lavender',rug2:'White',wall:'Light Bluish Gray'}
  ];
  const OFFICE_STYLES=[{wood:'Light Bluish Gray',leg:'Dark Bluish Gray',cab:'Dark Bluish Gray',top:'White',rug:'Dark Bluish Gray',rug2:'Light Bluish Gray',wall:'White'},
    {wood:'Reddish Brown',leg:'Black',cab:'Dark Blue',top:'Light Bluish Gray',rug:'Dark Blue',rug2:'Medium Blue',wall:'Light Bluish Gray'}];

  // ---------- 3. Intérieurs : dalles, escaliers, cloisons, mobilier ----------
  // Repère « canonique » : la porte d'entrée est sur la face sud (+z) ; si elle est au nord, tout est tourné de 180° à l'émission.
  const ev=v=>2*Math.floor(v/2);
  function buildInterior(plan,put){
    const env=plan.env,P=env.P,S=plan.S,iw=plan.iw,id=plan.id,floors=Math.max(1,plan.floors),flip=!plan.doorSouth;
    const rnd=prng(plan.seed),FH=S*3;                           // FH : hauteur d'un étage en plaques
    const ctx={put,env,tc:GTC()};
    const wr=(x,z,w,d)=>flip?[plan.ox+iw-x-w,plan.oz+id-z-d]:[plan.ox+x,plan.oz+z];
    const box=(x,z,w,d,yP,hP,color,alt)=>{if(w<=0||d<=0||hP<=0)return;const p=wr(x,z,w,d);boxWorld(ctx,p[0],p[1],w,d,plan.baseY,yP,hP,color,alt);};
    const slab=(x,z,w,d,s)=>{if(w<=0||d<=0)return;const p=wr(x,z,w,d);env.plates(p[0],p[1],w,d,plan.baseY+s*FH*P,plan.floorC,put);};
    const office=plan.kind!==2,style=(office?OFFICE_STYLES:STYLES)[Math.floor(rnd()*(office?OFFICE_STYLES:STYLES).length)];
    const stairX=t=>t%2===0?0:iw-4;                             // les escaliers alternent ouest / est d'un étage à l'autre
    const nSteps=FH-1;                                          // marches d'une plaque (0,4 tenon) : franchissables sans sauter
    // --- dalles d'étage (toujours, avec ou sans détail) ---
    for(let s=1;s<floors;s++){
      if(plan.lod>0){slab(0,0,iw,id,s);continue;}
      const hx=stairX(s-1),hz=id-18;                            // trou : le dessus de l'escalier qui monte jusqu'à cet étage
      slab(0,0,iw,hz,s);slab(0,hz,hx,14,s);slab(hx+4,hz,iw-hx-4,14,s);slab(0,id-4,iw,4,s);
    }
    if(plan.lod>0)return;
    // --- occupation des cases par étage : 0 libre · 1 structure / passage · 2 meuble · 3 dégagement · 4 tapis ---
    const F=[];for(let f=0;f<floors;f++)F.push({iw,id,occ:new Uint8Array(iw*id)});
    const setOcc=(fl,x,z,w,d,v)=>{for(let zz=Math.max(0,z);zz<Math.min(id,z+d);zz++)for(let xx=Math.max(0,x);xx<Math.min(iw,x+w);xx++)fl.occ[zz*iw+xx]=v;};
    const mapSpans=sp=>{   // spans réels (monde) → repère canonique
      const m=(arr,len)=>arr.map(s=>flip?[len-s[1],len-s[0]]:[s[0],s[1]]);
      return flip?{N:m(sp.S,iw),S:m(sp.N,iw),W:m(sp.E,id),E:m(sp.W,id)}:{N:m(sp.N,iw),S:m(sp.S,iw),W:m(sp.W,id),E:m(sp.E,id)};
    };
    const SP=mapSpans(plan.spans||{N:[],S:[],W:[],E:[]}),winLow=plan.winLow===undefined?6:plan.winLow;
    const doorA=flip?iw-plan.doorX1:plan.doorX0,doorB=flip?iw-plan.doorX0:plan.doorX1;
    const stairSteps=(t)=>{   // escalier qui monte de l'étage t à t+1 : marches pleines + garde-corps sur l'étage supérieur
      const sx=stairX(t),y0=t*FH+1;
      for(let k=0;k<nSteps;k++)box(sx,id-2-k,4,1,y0,k+1,plan.floorC,0);
      const rail=t%2===0?[4,id-18,1,14]:[sx-1,id-18,1,14];
      box(rail[0],rail[1],rail[2],rail[3],(t+1)*FH+1,3,plan.floorC,0);box(sx,id-4,4,1,(t+1)*FH+1,3,plan.floorC,0);
    };
    for(let t=0;t<floors-1;t++){
      stairSteps(t);
      const sx=stairX(t),mx=t%2===0?0:iw-5,mw=5;
      setOcc(F[t],mx,id-19,mw,19,1);                             // départ : l'escalier et son dégagement
      setOcc(F[t+1],mx,id-19,mw,17,1);                           // arrivée : le trou et ses garde-corps
    }
    setOcc(F[0],Math.max(0,doorA-1),id-5,doorB-doorA+2,5,1);     // devant la porte d'entrée
    // --- placement ---
    const inB=(fl,x,z,w,d)=>x>=0&&z>=0&&x+w<=fl.iw&&z+d<=fl.id;
    const winBlock=(x,z,w,d)=>{
      const hit=(arr,a,b)=>arr.some(s=>s[0]<b&&s[1]>a);
      return(x===0&&hit(SP.W,z,z+d))||(x+w===iw&&hit(SP.E,z,z+d))||(z===0&&hit(SP.N,x,x+w))||(z+d===id&&hit(SP.S,x,x+w));
    };
    const can=(fl,a,x,z,f)=>{   // −1 : impossible ; sinon décalage (0 ou 1 plaque si posé sur un tapis)
      const r=footRot(a,f),rw=r[0],rd=r[1];if(!inB(fl,x,z,rw,rd))return -1;
      let lift=0;
      for(let zz=z;zz<z+rd;zz++)for(let xx=x;xx<x+rw;xx++){
        const v=fl.occ[zz*iw+xx];
        if(a.flat){if(v===1||v===2||v===4)return -1;}else{if(v===1||v===2)return -1;if(v===4)lift=1;}
      }
      if(a.clear){
        const c=a.clear,q=f===0?[x,z+rd,rw,c]:f===2?[x,z-c,rw,c]:f===1?[x-c,z,c,rd]:[x+rw,z,c,rd];
        if(!inB(fl,q[0],q[1],q[2],q[3]))return -1;
        for(let zz=q[1];zz<q[1]+q[3];zz++)for(let xx=q[0];xx<q[0]+q[2];xx++){const v=fl.occ[zz*iw+xx];if(v===1||v===2)return -1;}
      }
      if(a.h+lift>winLow&&winBlock(x,z,rw,rd))return -1;
      return lift;
    };
    const commit=(fl,fi,a,x,z,f,lift,variant)=>{
      const r=footRot(a,f),rw=r[0],rd=r[1];
      if(a.flat){for(let zz=z;zz<z+rd;zz++)for(let xx=x;xx<x+rw;xx++)fl.occ[zz*iw+xx]=4;}
      else{
        setOcc(fl,x,z,rw,rd,2);
        if(a.clear){const c=a.clear,q=f===0?[x,z+rd,rw,c]:f===2?[x,z-c,rw,c]:f===1?[x-c,z,c,rd]:[x+rw,z,c,rd];
          for(let zz=q[1];zz<q[1]+q[3];zz++)for(let xx=q[0];xx<q[0]+q[2];xx++)if(fl.occ[zz*iw+xx]===0)fl.occ[zz*iw+xx]=3;}
      }
      const vr=variant||a.pal[Math.floor(rnd()*a.pal.length)];
      emitAsset(ctx,a,vr,style,f,x,z,wr,plan.baseY+(fi*FH+1)*P,lift);
      return{x,z,rw,rd,f,vr};
    };
    const pickVariant=a=>a.pal[Math.floor(rnd()*a.pal.length)];
    const shuffle=arr=>{for(let i=arr.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));const t=arr[i];arr[i]=arr[j];arr[j]=t;}return arr;};
    const WALL_F={N:0,E:1,S:2,W:3};
    function against(fi,room,name,wall,o){   // dos contre le mur choisi de la pièce
      o=o||{};const a=CAT[name],fl=F[fi],f=WALL_F[wall],r=footRot(a,f),rw=r[0],rd=r[1],list=[];
      if(wall==='N'||wall==='S'){const z=wall==='N'?room.z:room.z+room.d-rd;for(let x=room.x;x+rw<=room.x+room.w;x++)list.push([x,z]);}
      else{const x=wall==='W'?room.x:room.x+room.w-rw;for(let z=room.z;z+rd<=room.z+room.d;z++)list.push([x,z]);}
      if(o.at==='end')list.reverse();else if(o.at==='mid'){const mx=room.x+room.w/2,mz=room.z+room.d/2;list.sort((p,q)=>Math.abs(p[0]+rw/2-mx)+Math.abs(p[1]+rd/2-mz)-Math.abs(q[0]+rw/2-mx)-Math.abs(q[1]+rd/2-mz));}
      else if(o.at!=='start')shuffle(list);
      for(const p of list){const lift=can(fl,a,p[0],p[1],f);if(lift>=0)return commit(fl,fi,a,p[0],p[1],f,lift,o.variant);}
      return null;
    }
    function best(fi,room,name,score,fs,o){   // meilleure position libre selon un score
      o=o||{};const a=CAT[name],fl=F[fi];let bs=-1e9,bp=null;
      for(const f of(fs||[0])){const r=footRot(a,f),rw=r[0],rd=r[1];
        for(let z=room.z;z+rd<=room.z+room.d;z++)for(let x=room.x;x+rw<=room.x+room.w;x++){
          const lift=can(fl,a,x,z,f);if(lift<0)continue;const s=score(x,z,rw,rd);if(s>bs){bs=s;bp=[x,z,f,lift];}}}
      return bp?commit(fl,fi,a,bp[0],bp[1],bp[2],bp[3],o.variant):null;
    }
    const center=room=>(x,z,rw,rd)=>-(Math.abs(x+rw/2-room.x-room.w/2)+Math.abs(z+rd/2-room.z-room.d/2))+rnd()*.5;
    function front(fi,name,ref,gap,o){   // devant un meuble déjà posé (table basse devant un canapé…)
      const a=CAT[name],fl=F[fi],r=footRot(a,ref.f&1?1:0),rw=r[0],rd=r[1],f=ref.f&1?1:0;
      let x,z;
      if(ref.f===0){x=ref.x+((ref.rw-rw)>>1);z=ref.z+ref.rd+gap;}
      else if(ref.f===2){x=ref.x+((ref.rw-rw)>>1);z=ref.z-gap-rd;}
      else if(ref.f===1){x=ref.x-gap-rw;z=ref.z+((ref.rd-rd)>>1);}
      else{x=ref.x+ref.rw+gap;z=ref.z+((ref.rd-rd)>>1);}
      const lift=can(fl,a,x,z,f);return lift>=0?commit(fl,fi,a,x,z,f,lift,(o&&o.variant)||undefined):null;
    }
    function fill(fi,room,zone,n,skip){   // décor d'appoint choisi selon la zone ; chaque asset sait où se mettre
      const list=pool(zone).filter(a=>!(skip&&skip.has(a.name)));if(!list.length)return;
      for(let i=0;i<n;i++){
        const a=pickW(list,rnd());
        if(a.anchor==='free'){best(fi,room,a.name,center(room),[0,1,2,3]);continue;}
        const walls=shuffle(['N','E','S','W']);
        for(const w of walls){if(against(fi,room,a.name,w,{at:a.anchor==='corner'?(rnd()<.5?'start':'end'):undefined}))break;}
      }
    }
    // --- cloisons (maisons) ---
    const wallY=f=>f*FH+1,wallH=FH-1,doorH=15;                  // cloison : de la dalle au plafond ; porte de 15 plaques (6 tenons)
    function partition(fi,x,z,len,alongX,gaps){                  // gaps : [[début,fin]] ouvertures de porte le long de la cloison
      const w=alongX?len:1,d=alongX?1:len,segs=[];let pos=0;
      gaps.slice().sort((p,q)=>p[0]-q[0]).forEach(g=>{if(g[0]>pos)segs.push([pos,g[0]]);pos=g[1];});if(pos<len)segs.push([pos,len]);
      const col=hex(style.wall);
      const hh=gaps.length?doorH:wallH;                            // sans porte : cloison pleine hauteur
      segs.forEach(s=>{const l=s[1]-s[0];box(alongX?x+s[0]:x,alongX?z:z+s[0],alongX?l:1,alongX?1:l,wallY(fi),hh,col);});
      if(gaps.length)box(x,z,w,d,wallY(fi)+doorH,wallH-doorH,col);       // linteau au-dessus des portes
    }
    const rooms=[];
    if(!office){
      const bd=id-22,r1=ev(iw*.36),r2=ev(iw*.28),xa=r1,xb=r1+1+r2;
      const rm=[{x:0,z:0,w:r1,d:bd},{x:xa+1,z:0,w:r2,d:bd},{x:xb+1,z:0,w:iw-xb-1,d:bd}];
      const gapsH=rm.map(r=>{const g=r.x+((r.w-4)>>1);return[g,g+4];});
      for(let fi=0;fi<floors;fi++){
        partition(fi,0,bd,iw,true,gapsH);partition(fi,xa,0,bd,false,[]);partition(fi,xb,0,bd,false,[]);
        setOcc(F[fi],0,bd,iw,1,1);setOcc(F[fi],xa,0,1,bd,1);setOcc(F[fi],xb,0,1,bd,1);
        gapsH.forEach(g=>{setOcc(F[fi],g[0]-1,bd-3,6,3,1);setOcc(F[fi],g[0]-1,bd+1,6,3,1);});   // devant les portes
      }
      const frontRoom=()=>({x:0,z:bd+1,w:iw,d:id-bd-1});
      for(let fi=0;fi<floors;fi++){
        const types=fi===0?(floors>1?['kitchen','bath','dining']:['kitchen','bath','bed']):['bed','bath','bed'];
        shuffle(types);
        rm.forEach((r,i)=>furnishRoom(fi,r,types[i]));
        furnishRoom(fi,frontRoom(),fi===0?'living':'study');
      }
    }else{
      for(let fi=0;fi<floors;fi++)furnishRoom(fi,{x:0,z:0,w:iw,d:id},fi===0?'lobby':'open');
    }
    function furnishRoom(fi,R,type){
      if(type==='kitchen'){
        against(fi,R,'fridge','N',{at:'start'});against(fi,R,'stove','N',{at:'start'});against(fi,R,'sink_counter','N',{at:'start'});against(fi,R,'counter','N',{at:'start'});
        const t=best(fi,R,'dining_table',center(R),[0,1]);
        if(t){const a=CAT.chair;[[t.x-2,t.z+((t.rd-2)>>1),3],[t.x+t.rw,t.z+((t.rd-2)>>1),1],[t.x+((t.rw-2)>>1),t.z-2,0],[t.x+((t.rw-2)>>1),t.z+t.rd,2]].forEach(c=>{
          const lift=can(F[fi],a,c[0],c[1],c[2]);if(lift>=0)commit(F[fi],fi,a,c[0],c[1],c[2],lift);});}
        fill(fi,R,'kitchen',1);
      }else if(type==='dining'){
        const t=best(fi,R,'dining_table',center(R),[0,1]);
        if(t){const a=CAT.chair;[[t.x-2,t.z+((t.rd-2)>>1),3],[t.x+t.rw,t.z+((t.rd-2)>>1),1],[t.x+((t.rw-2)>>1),t.z-2,0],[t.x+((t.rw-2)>>1),t.z+t.rd,2]].forEach(c=>{
          const lift=can(F[fi],a,c[0],c[1],c[2]);if(lift>=0)commit(F[fi],fi,a,c[0],c[1],c[2],lift);});}
        against(fi,R,'bookshelf',rnd()<.5?'W':'E');fill(fi,R,'kitchen',2);
      }else if(type==='bath'){
        against(fi,R,'bathtub','N',{at:'mid'});against(fi,R,'toilet','W');against(fi,R,'bath_sink','E');
      }else if(type==='bed'){
        const b=against(fi,R,'bed','N');
        if(b){against(fi,{x:Math.max(R.x,b.x-3),z:R.z,w:3,d:R.d},'nightstand','N');against(fi,{x:b.x+b.rw,z:R.z,w:3,d:R.d},'nightstand','N');}
        against(fi,R,'wardrobe',rnd()<.5?'W':'E');fill(fi,R,'bed',2);
      }else if(type==='living'){
        const rug=best(fi,{x:R.x+5,z:R.z+1,w:R.w-6,d:R.d-2},'rug',center(R),[0,1]);
        const s=against(fi,R,'sofa','N',{at:'mid'});
        if(s)front(fi,'coffee_table',s,1);
        against(fi,R,'tv_stand','S',{at:'end'});
        against(fi,R,'armchair',rnd()<.5?'E':'W');against(fi,R,'bookshelf','E');
        fill(fi,R,'living',3);
      }else if(type==='study'){
        const d=against(fi,R,'desk','N');
        if(d){const a=CAT.chair;const lift=can(F[fi],a,d.x+3,d.z+d.rd,2);if(lift>=0)commit(F[fi],fi,a,d.x+3,d.z+d.rd,2,lift);}
        against(fi,R,'bookshelf','E');against(fi,R,'bookshelf','N',{at:'end'});
        best(fi,{x:R.x+5,z:R.z+1,w:R.w-6,d:R.d-2},'rug',center(R),[0,1]);fill(fi,R,'study',2);
      }else if(type==='lobby'){
        against(fi,R,'reception','N',{at:'mid'});
        against(fi,R,'loveseat','W',{at:'mid'});against(fi,R,'loveseat','E',{at:'mid'});
        best(fi,{x:R.x+8,z:R.z+8,w:R.w-16,d:R.d-20},'rug',center(R),[0,1]);
        fill(fi,R,'lobby',4);
      }else if(type==='open'){
        for(let zz=3;zz+4<=id-20;zz+=10)for(let xx=3;xx+8<=iw-3;xx+=11){
          if(rnd()<.18)continue;
          const d=CAT.desk,lift=can(F[fi],d,xx,zz,0);if(lift<0)continue;
          commit(F[fi],fi,d,xx,zz,0,lift);
          const c=CAT.chair,cl=can(F[fi],c,xx+3,zz+4,2);if(cl>=0)commit(F[fi],fi,c,xx+3,zz+4,2,cl,{c:'Black'});
        }
        if(iw>=34&&id>=40&&rnd()<.5)best(fi,{x:4,z:id-34,w:iw-8,d:12},'conf_table',center({x:4,z:id-34,w:iw-8,d:12}),[0,1]);
        fill(fi,R,'office',5);
      }
    }
  }

  // ---------- 4. Ville : mobilier urbain, jardins, parcs ----------
  const STREET_STYLE={wood:'Reddish Brown',leg:'Dark Brown'};
  // Le catalogue JSON (assets/world-assets/catalog.json) a priorité sur le built-in du même nom (street_lamp, trash_bin…) ;
  // ses autres assets « ville » rejoignent le mobilier de bord de trottoir. UN SEUL système place tout : plus de doublons.
  const WA=()=>window.BrickWorldAssets&&typeof BrickWorldAssets.cityAsset==='function'?BrickWorldAssets:null;
  function virtual(name,ext,base){
    return{name,zones:base?base.zones:['kerb'],foot:ext.foot,anchor:'free',clear:0,w:base?base.w:Math.max(.05,Number(ext.weight)||1),lod:1,flat:false,pal:[{}],parts:[],h:0,external:ext};
  }
  function streetAsset(name){const base=CAT[name],wa=WA(),ext=wa&&wa.cityAsset(name);return ext?virtual(name,ext,base):(base||null);}
  function streetPool(zone,skip){
    const out=pool(zone).filter(a=>a.name!==skip).map(a=>streetAsset(a.name));
    const wa=WA();if(wa&&zone==='kerb')for(const e of wa.cityAssets())if(!CAT[e.id]&&e.id!==skip)out.push(virtual(e.id,e,null));
    return out;
  }
  const rectsHit=(a,b)=>a[0]<b[0]+b[2]&&a[0]+a[2]>b[0]&&a[1]<b[1]+b[3]&&a[1]+a[3]>b[1];
  function doorBlocked(env,c,x0,z0,w,d){   // le rectangle (en cases) est-il devant la porte d'un bâtiment voisin ?
    const P=env.pitch,cix=c.cx+env.HALF,ciz=c.cz+env.HALF,r=[x0,z0,w,d];
    const bi0=Math.floor((x0-12-cix)/P),bi1=Math.floor((x0+w+12-cix)/P),bj0=Math.floor((z0-12-ciz)/P),bj1=Math.floor((z0+d+12-ciz)/P);
    for(let bj=bj0;bj<=bj1;bj++)for(let bi=bi0;bi<=bi1;bi++)for(const l of env.lots(c,bi,bj)){
      const xc=l.x0+(l.w>>1),zf=l.doorSouth?l.z0+l.d:l.z0;
      if(rectsHit(r,[xc-7,l.doorSouth?zf-1:zf-12,14,13]))return true;
    }
    return false;
  }
  function cityDecor(env,c,cx,cz,tier,put){
    const HALF=env.HALF,PI=env.pitch,HW=env.hw,CH=env.ch,CS=env.CS,B=env.block,Pl=env.P;
    const cix=c.cx+HALF,ciz=c.cz+HALF,sx=cx*CS,sz=cz*CS,ctx={put,env,tc:GTC(),tier},baseY=env.level*Pl,walkY=(env.walk===undefined?env.level:env.walk)*Pl;
    const wr=(x,z)=>[x-HALF,z-HALF];
    const own=(x,z,w,d)=>{const mx=x+w/2,mz=z+d/2;return mx>=sx&&mx<sx+CS&&mz>=sz&&mz<sz+CS;};
    const cellsOk=(x,z,w,d,fn)=>{for(let zz=z;zz<z+d;zz++)for(let xx=x;xx<x+w;xx++)if(!fn(xx,zz))return false;return true;};   // TOUTES les cases de l'empreinte (plus d'échantillons : un prop ne déborde plus du trottoir)
    // pose l'asset si possible ; renvoie son pavé (ou null). La validité est identique dans tous les chunks : seul le propriétaire émet.
    function tryPut(a,x0,z0,f,variant,valid,placed,by){
      const r=footRot(a,f),rw=r[0],rd=r[1],rect=[x0,z0,rw,rd];
      if(placed.some(p=>rectsHit(p,rect)))return null;
      if(!cellsOk(x0,z0,rw,rd,valid))return null;
      if(doorBlocked(env,c,x0,z0,rw,rd))return null;
      placed.push(rect);
      if(own(x0,z0,rw,rd)&&(tier===0||a.lod>0))emitAsset(ctx,a,variant,STREET_STYLE,f,x0,z0,wr,by===undefined?baseY:by,0);
      return rect;
    }
    const sidewalk=(ix,iz)=>env.sidewalk(ix,iz);
    const i0=Math.floor((sx-cix)/PI)-1,i1=Math.floor((sx+CS-cix)/PI)+1,j0=Math.floor((sz-ciz)/PI)-1,j1=Math.floor((sz+CS-ciz)/PI)+1;
    const hs=(a,b,k)=>Math.floor(env.hash(a*977+c.gx*31,b*1013+c.gz*17,k)*4294967295)>>>0;
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
      const u0=cix+i*PI,v0=ciz+j*PI,rnd=prng(hs(i,j,3100)),placed=[];
      const pickV=a=>a.pal[Math.floor(rnd()*a.pal.length)];
      // ---- angles du carrefour : feu tricolore au bord du trottoir, borne d'incendie ou poubelle côté façade ----
      for(const szn of[-1,1])for(const sxn of[-1,1]){
        const tl=streetAsset('traffic_light'),r=footRot(tl,szn>0?0:2);   // positions paires : alignées sur la trame des tuiles 2x2 du trottoir
        tryPut(tl,sxn>0?u0+CH+2:u0-CH-2-r[0],szn>0?v0+CH+2:v0-CH-2-r[1],szn>0?0:2,pickV(tl),sidewalk,placed,walkY);
        const a=pickW(streetPool('corner'),rnd()),f=rnd()<.5?0:2,rr=footRot(a,f);
        tryPut(a,sxn>0?u0+HW-rr[0]:u0-HW,szn>0?v0+HW-rr[1]:v0-HW,f,pickV(a),sidewalk,placed,walkY);
      }
      // ---- les deux rues qui partent de ce carrefour (vers l'est : axe x ; vers le sud : axe z), côtés nord/ouest (−1) et sud/est (+1) ----
      for(const axis of['x','z'])for(const s of[-1,1]){
        const frontF=axis==='x'?(s>0?2:0):(s>0?1:3);               // face avant tournée vers la chaussée
        const lampSlot=n=>((n+(s>0?1:0))&1)===0;
        const shelterAt=rnd()<.22?1+Math.floor(rnd()*2):-1;
        for(let n=0;n<4;n++){
          const t=10+24*n+2*Math.floor(rnd()*2);                    // position le long de la rue (cases depuis le carrefour)
          const put1=(a,lane)=>{                                    // lane : 'kerb' (bord de chaussée) ou 'wall' (côté façade)
            const f=frontF,r=footRot(a,f),rw=r[0],rd=r[1];let x0,z0;
            if(axis==='x'){x0=u0+HW+t;z0=lane==='kerb'?(s>0?v0+CH+2:v0-CH-2-rd):(s>0?v0+HW-rd:v0-HW);}
            else{z0=v0+HW+t;x0=lane==='kerb'?(s>0?u0+CH+2:u0-CH-2-rw):(s>0?u0+HW-rw:u0-HW);}
            return tryPut(a,x0,z0,f,pickV(a),sidewalk,placed,walkY);
          };
          if(n===shelterAt){put1(streetAsset('bus_shelter'),'wall');continue;}
          if(lampSlot(n))put1(streetAsset('street_lamp'),'kerb');
          else{const k=pickW(streetPool('kerb','street_lamp'),rnd());if(rnd()<.4)put1(k,'kerb');}   // mobilier d'appoint : plus rare, pour des trottoirs lisibles
          if(rnd()<.3){const w=pickW(streetPool('wall'),rnd());put1(w,'wall');}
        }
      }
    }
    // ---- îlots : parcs et jardins (hors des bâtiments, des trottoirs et des routes) ----
    const bi0=Math.floor((sx-cix)/PI)-1,bi1=Math.floor((sx+CS-cix)/PI)+1,bj0=Math.floor((sz-ciz)/PI)-1,bj1=Math.floor((sz+CS-ciz)/PI)+1;
    for(let bj=bj0;bj<=bj1;bj++)for(let bi=bi0;bi<=bi1;bi++){
      const lots=env.lots(c,bi,bj),park=lots.length===0&&lots.pattern==='park';
      if(!park&&!lots.length)continue;
      const bx=cix+bi*PI+HW,bz=ciz+bj*PI+HW,rnd=prng(hs(bi,bj,3200)),placed=[];
      const ground=(ix,iz)=>env.ground(c,ix,iz);
      const hit=r=>lots.some(l=>rectsHit([r[0]-2,r[1]-2,r[2]+4,r[3]+4],[l.x0,l.z0,l.w,l.d]));
      const put2=(a,x0,z0,f)=>{
        const r=footRot(a,f),rect=[x0,z0,r[0],r[1]];
        if(x0<bx+1||z0<bz+1||x0+r[0]>bx+B-1||z0+r[1]>bz+B-1)return null;
        if(hit(rect))return null;
        return tryPut(a,x0,z0,f,a.pal[Math.floor(rnd()*a.pal.length)],ground,placed);
      };
      if(park){
        const fo=CAT.fountain;put2(fo,bx+((B-10)>>1),bz+((B-10)>>1),0);
        const zone=pool('park');
        for(let q=0;q<46;q++){const a=pickW(zone,rnd()),f=Math.floor(rnd()*4),r=footRot(a,f);put2(a,bx+1+Math.floor(rnd()*(B-2-r[0])),bz+1+Math.floor(rnd()*(B-2-r[1])),f);}
      }else{
        const tries=lots.pattern==='houses'||lots.pattern==='row'?16:9,zone=pool('garden');
        for(let q=0;q<tries;q++){const a=pickW(zone,rnd()),f=Math.floor(rnd()*4),r=footRot(a,f);put2(a,bx+1+Math.floor(rnd()*(B-2-r[0])),bz+1+Math.floor(rnd()*(B-2-r[1])),f);}
      }
    }
  }
  // Pose un asset isolé (outil, essais, constructions du joueur) : coordonnées monde, y = hauteur du sol
  function place(name,o,put,env){
    const a=CAT[name];if(!a)throw new Error('[Props] asset inconnu : '+name);
    const f=((o.facing||0)%4+4)%4,rnd=prng(o.seed||1),vr=o.variant||a.pal[Math.floor(rnd()*a.pal.length)];
    emitAsset({put,env,tc:GTC(),tier:0},a,vr,STREET_STYLE,f,Math.round(o.x),Math.round(o.z),(x,z)=>[x,z],o.y||0,0);
  }
  window.BrickProps=Object.freeze({catalog:CAT,buildInterior,cityDecor,place,footRot});
})();
