// ==========================================================================
// Fiches de données des pièces : « cette pièce est une roue », « celle-ci est un volant »…
// UN SEUL endroit à éditer : le tableau TRAITS ci-dessous. Les véhicules (vehicle.js) et tout futur système
// (grue, hélice, porte…) interrogent ce registre au lieu de tenir leurs propres listes d'identifiants.
//
// À charger AVANT vehicle.js (et après part-builder.js si l'on veut aussi lire les traits du catalogue).
//
// ── Ajouter une pièce spéciale ───────────────────────────────────────────────────────────────────────────────
//   1. Ici, dans TRAITS :           '12345':{wheel:true}            (id exact, sans « .dat », insensible à la casse)
//                                   '12345*':{wheel:true}           (« * » final = toutes les variantes : 12345c01, 12345b…)
//   2. Ou dans assets/tiles/catalog.json, sur l'entrée de la pièce :   "traits":["wheel"]   ou   "traits":{"wheel":true}
//   3. Ou à chaud (console, autre module) :   PartTraits.define('12345',{wheel:true})
//   Priorité (la plus forte en dernier) : préfixes (du plus court au plus long) < id exact < catalog.json < define().
//   Une valeur explicite l'emporte toujours sur la détection automatique : {wheel:false} retire une pièce
//   discoïde que vehicle.js prendrait sinon pour une roue.
//
// ── Traits connus ────────────────────────────────────────────────────────────────────────────────────────────
//   wheel     true | false | {axis:[x,y,z], radius:LDU}
//                            jante, pneu ou jante+pneu : tourne sur son axe quand le véhicule roule.
//                            `axis` = axe de rotation dans le repère du fichier .dat (ex. [0,0,1] = Z). À déclarer quand la roue est
//                            aussi large que haute (nom « 8 x 8 » : largeur x diamètre) : la détection automatique prend alors le mauvais axe.
//                            `radius` = rayon extérieur en LDU (pneu : à lire dans le .dat) ; sinon mesuré, avec un léger surplus.
//   bike      {} | {hip:[x,y,z], legs:DEGRÉS} châssis de moto : deux roues en ligne, équilibre automatique, inclinaison en virage. L'avant est le -Z du .dat.
//                            La pose du pilote est trouvée en
//                            scannant le châssis (vehicle.js) ; `hip` (LDU, repère du .dat) et `legs` (0 = droites, 90 = horizontales) ne servent qu'à la forcer.
//   handlebar {grips:[[x,y,z],[x,y,z]]}  guidon (avec steering) : les deux points où le pilote pose les mains.
//   mount     {on:id, radius:LDU}  emplacement unique sur une autre pièce (carénage sur son châssis), désigné par le rayon de son connecteur.
//   windscreen true         pare-brise : hitbox légèrement réduite pour compenser la voxelisation des pièces transparentes.
//   steering  true | false   volant : poste de conduite d'un véhicule
//   thruster  true | {power:nombre}
//                            réacteur (ex. 4868) : un assemblage relié à un volant ET à au moins un réacteur ne roule plus, il VOLE
//                            comme un vaisseau (voir « VAISSEAU » dans vehicle.js) : Z/S avancer, Q/D pivoter, Espace monter, Maj descendre.
//                            Le pilote s'assoit devant le volant, comme dans une voiture. Le nez est du côté du volant par rapport aux réacteurs.
//                            `power` (défaut 1) : puissance ; la vitesse de pointe croît avec la puissance totale et baisse avec la taille.
//   door      true | {axis:[x,y,z], pivot:[x,y,z], angle:DEGRÉS}
//                            vantail de porte : E à côté de lui l'ouvre, E de nouveau le referme (voir interaction.js). Il pivote autour d'une
//                            charnière verticale, du côté libre (ni mur, ni pièce, ni relief, ni joueur dans le passage ; sinon le plus loin du joueur).
//                            `axis` = direction de la charnière, `pivot` = un point de cette droite, tous deux en coordonnées LDraw du fichier .dat
//                            (Y vers le bas ; unités LDU). Par défaut : axe [0,1,0] et pivot [0,0,0] (l'origine de la pièce), ce qui convient aux
//                            vantaux 4181 / 4182. `angle` = ouverture maximale (défaut 90°) ; la porte s'arrête avant si quelque chose la gêne.
//                            Pour ajouter une porte : lire son .dat, repérer l'axe du cylindre de charnière (ex. 1-4cyli à x=0, z=0) → {door:{pivot:[x,0,z]}}.
//   connectors [{type,position,…}]  connecteurs ajoutés à la pièce, même format que le champ « connectors » de catalog.json
//                            (type : stud, socket, bar, clip, wpin, whole, tyre, rim ; position en coordonnées LDraw, « mid » = milieu).
//                            Ex. un pneu : {type:'tyre',position:['mid','mid','mid'],depth:0} ; il se pose alors sur une jante qui porte un « rim ».
//
// API (window.PartTraits) :
//   get(pièce)          → traits figés ({} si aucun). `pièce` = identifiant ('6014b', '6014b.dat') ou objet posé (userData.partId)
//   has(pièce, nom)     → true si le trait existe et n'est ni false, ni 0, ni vide
//   define(clé, traits) → ajoute / complète une fiche (clé exacte ou à préfixe « * ») ; les valeurs fusionnent
//   list()              → [{key, traits}] : toutes les fiches enregistrées ici (pas celles du catalogue)
//   interactiveKinds(pièce) → ['door', …] : catégories d'objets interactifs (celles de INTERACTIVE ci-dessous) que la pièce possède
//   INTERACTIVE         → liste des traits qui rendent une pièce utilisable avec E (interaction.js y ajoute ses propres catégories via register())
// ==========================================================================
(()=>{
  'use strict';

  // ======================================================================
  //  LA FICHE : seul endroit à éditer
  // ======================================================================
  // Moto : les deux sens d'un même axe, pour que la pièce s'emboîte quelle que soit son orientation de départ.
  const both=(c,axis)=>[1,-1].map(s=>Object.assign({},c,{axis:axis.map(v=>v*s),depth:0}));
  const TRAITS={
    // ---- Roues (jantes, pneus, assemblages) : les préfixes couvrent 30285c01, 6014bc01, etc. ----
    '6014b*':{wheel:{axis:[0,0,1]}},
    // Jante 12 x 11 à trou rond : le maillage seul ne sait pas distinguer ce logement
    // circulaire d'un simple évidement. Le trou reçoit le pion de roue (wpin) des
    // supports 6157 / 12622, comme la variante à encoche 6014b.
    '6014a':{wheel:{axis:[0,0,1]},connectors:[{
      type:'whole',role:'input',position:[0,0,8],axis:[0,0,1],up:[0,1,0],
      radius:4,depth:9,confidence:1
    }]},
    '30285*':{wheel:true},
    '30391*':{wheel:true},
    '6015':{wheel:{axis:[0,0,1]}},
    '72206':{wheel:true},
    '105162p*':{wheel:true},
    '4624*':{wheel:true},
    "11208":{wheel:true},
    "56902c01":{wheel:true},
    "4720":{wheel:true},
    "55981":{wheel:true},
    // Jante 8 x 8 : aussi large que haute, l'axe (Z dans le .dat) ne se devine pas. Son connecteur « rim » reçoit le pneu.
    // Son trou à encoche (« whole ») reçoit un pion de roue. Deux entrées : par le dos (+Z, sens normal) et par la face (-Z, sens utilisé
    // par le modèle « Mini Smart Car »).
    '74967*':{wheel:{axis:[0,0,1]},connectors:[
      {type:'rim',position:['mid','mid','mid'],depth:0},
      {type:'whole',position:[0,0,10],axis:[0,0,1],radius:4,depth:12},
      {type:'whole',position:[0,0,-12],axis:[0,0,-1],radius:4,depth:12}
    ]},
    // Pneu 8/40 x 8 : axe Z, rayon extérieur 18 LDU, alésage 10 LDU (= rayon par défaut d'un connecteur « tyre »).
    '30028b*':{wheel:{axis:[0,0,1],radius:18},connectors:[{type:'tyre',position:['mid','mid','mid'],depth:0}]},

    // Pneus et jantes des voitures du jeu qui n'avaient pas de fiche (le connecteur tyre / rim les relie entre eux).
    '11209*':{wheel:true,connectors:[{type:'tyre',position:['mid','mid','mid'],depth:0}]},   // pneu 10/32 x 14
    '89201*':{wheel:true,connectors:[{type:'tyre',position:['mid','mid','mid'],depth:0}]},   // pneu 14/26 x 18
    '18977*':{wheel:true,connectors:[{type:'tyre',position:['mid','mid','mid'],depth:0}]},   // pneu 11.2/28 x 17.6
    '55982*':{wheel:true,connectors:[{type:'rim',position:['mid','mid','mid'],depth:0}]},    // jante 14 x 18 à trou d'axe
    '66727*':{wheel:true,connectors:[{type:'rim',position:['mid','mid','mid'],depth:0}]},    // jante 11 x 18
    '18976*':{wheel:true,connectors:[{type:'rim',position:['mid','mid','mid'],depth:0}]},    // jante 11 x 18, disque ventilé

    // Pare-brise : leur hitbox voxelisée déborde légèrement sur les pièces du capot / de la cabine voisines.
    '57783':{windscreen:true},
    '3384':{windscreen:true},
    '24607':{windscreen:true},
    '41751':{windscreen:true},
    '64453':{windscreen:true},
    '4176':{windscreen:true},

    // ---- Portes (E : ouvrir / fermer) : vantaux de train 1 x 4 x 5, gauche et droit (miroirs). Charnière = l'axe vertical de la pièce (origine du .dat) ----
    '4181':{door:{axis:[0,1,0],pivot:[0,0,0],angle:90}},
    '4182':{door:{axis:[0,1,0],pivot:[0,0,0],angle:90}},

    // ---- Réacteurs : un volant relié à une 4868 = un vaisseau (il vole au lieu de rouler) ----
    '4868*':{thruster:true},

    // ---- Volants ----
    '3829c01':{steering:true},
    '3829a':{steering:true},
    '3828':{steering:true},

    // ---- Moto : châssis 18896, carénage 18895, guidon 30031, jantes 50862, pneus 50861 ----
    '18896':{bike:{},connectors:[{type:'wpin',role:'output',position:[0,0,0],axis:[0,-1,0],up:[0,0,-1],radius:1.5,depth:0}]},   // reçoit le carénage
    '18895':{mount:{on:'18896',radius:1.5},connectors:[{type:'whole',role:'input',position:[0,0,0],axis:[0,1,0],up:[0,0,-1],radius:1.5,depth:0}]},   // même origine que le châssis
    '50862':{wheel:{axis:[0,0,1],radius:18},connectors:[
      ...both({type:'rim',role:'output',position:[0,0,0],radius:18},[0,0,1])]},
    '50861':{wheel:{axis:[0,0,1],radius:27}},
    '30031':{steering:true,handlebar:{grips:[[-24,-14,8],[24,-14,8]]}}
  };
  // ======================================================================

  // Traits qui font d'une pièce un objet INTERACTIF (utilisable avec E). Un nouveau type d'objet (coffre, levier, tiroir…) : l'ajouter ici,
  // puis lui donner un comportement dans interaction.js (Interactions.register).
  const INTERACTIVE=Object.freeze(['door']);
  const norm=id=>String(id==null?'':id).trim().toLowerCase().replace(/\.dat$/,'');
  const rawIdOf=x=>typeof x==='string'||typeof x==='number'?String(x):String(x&&x.userData&&x.userData.partId||'');
  const exact=new Map(),prefixes=new Map();
  // Cache : get() est appelé pour chaque pièce posée par les systèmes qui scrutent la scène (indication « E », véhicule…).
  // Les préfixes triés et les résultats sont mémorisés ; le cache est vidé à chaque define() et toutes les 3 s
  // (le catalogue peut se charger après le premier appel).
  const EMPTY=Object.freeze({}),cache=new Map();
  let sortedPrefixes=[],cacheAt=0;
  const invalidate=()=>{sortedPrefixes=[...prefixes.keys()].sort((a,b)=>a.length-b.length);cache.clear();};

  function check(traits,key){
    if(!traits||typeof traits!=='object'||Array.isArray(traits))throw new TypeError('[Fiches] « '+key+' » : les traits doivent être un objet, ex. {wheel:true}.');
    const d=traits.door;
    if(d&&d!==true){
      const vec=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
      if(typeof d!=='object'||(d.axis!==undefined&&(!vec(d.axis)||!d.axis.some(Boolean)))||(d.pivot!==undefined&&!vec(d.pivot))||(d.angle!==undefined&&!(d.angle>0&&d.angle<=180)))
        throw new TypeError('[Fiches] « '+key+' » : door doit être true ou {axis:[x,y,z], pivot:[x,y,z], angle:1–180}.');
    }
  }
  function checkThruster(traits,key){
    const t=traits.thruster;
    if(!t||t===true)return;
    if(typeof t!=='object'||(t.power!==undefined&&!(t.power>0)))throw new TypeError('[Fiches] « '+key+' » : thruster doit être true ou {power:nombre > 0}.');
  }
  function define(key,traits){
    const k=norm(key);
    if(!k||k==='*')throw new TypeError('[Fiches] clé de pièce invalide : '+key);
    check(traits,key);checkThruster(traits,key);
    const star=k.endsWith('*'),name=star?k.slice(0,-1):k,map=star?prefixes:exact;
    map.set(name,Object.assign({},map.get(name),traits));
    invalidate();
  }
  Object.keys(TRAITS).forEach(key=>define(key,TRAITS[key]));

  // Traits portés par l'entrée du catalogue : tableau de noms (["wheel"]) ou objet ({wheel:true}).
  function catalogTraits(raw,id){
    try{
      if(!window.BrickBuilder||typeof BrickBuilder.getCatalogEntry!=='function')return null;
      const entry=BrickBuilder.getCatalogEntry(raw)||BrickBuilder.getCatalogEntry(id);
      const t=entry&&entry.traits;
      if(!t)return null;
      if(Array.isArray(t)){const o={};t.forEach(n=>{o[String(n)]=true;});return o;}
      return typeof t==='object'?t:null;
    }catch(_){return null;}
  }

  function get(piece){
    const raw=rawIdOf(piece);
    if(!raw)return EMPTY;
    const now=Date.now();
    if(now-cacheAt>3000){cache.clear();cacheAt=now;}
    const hit=cache.get(raw);
    if(hit)return hit;
    const id=norm(raw);
    if(!id)return EMPTY;
    const merged={};
    for(let i=0;i<sortedPrefixes.length;i++){const p=sortedPrefixes[i];if(id.startsWith(p))Object.assign(merged,prefixes.get(p));}
    if(exact.has(id))Object.assign(merged,exact.get(id));
    Object.assign(merged,catalogTraits(raw,id));
    const out=Object.freeze(merged);
    cache.set(raw,out);
    return out;
  }
  const has=(piece,name)=>!!get(piece)[name];
  const list=()=>[
    ...[...prefixes].map(([k,v])=>({key:k+'*',traits:Object.assign({},v)})),
    ...[...exact].map(([k,v])=>({key:k,traits:Object.assign({},v)}))
  ];

  const interactiveKinds=piece=>{const t=get(piece);return INTERACTIVE.filter(k=>!!t[k]);};

  window.PartTraits=Object.freeze({get,has,define,list,interactiveKinds,INTERACTIVE});
})();
