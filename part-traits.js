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
//   windscreen true         pare-brise : hitbox légèrement réduite pour compenser la voxelisation des pièces transparentes.
//   steering  true | false   volant : poste de conduite d'un véhicule
//   connectors [{type,position,…}]  connecteurs ajoutés à la pièce, même format que le champ « connectors » de catalog.json
//                            (type : stud, socket, bar, clip, wpin, whole, tyre, rim ; position en coordonnées LDraw, « mid » = milieu).
//                            Ex. un pneu : {type:'tyre',position:['mid','mid','mid']} ; il se pose alors sur une jante qui porte un « rim ».
//
// API (window.PartTraits) :
//   get(pièce)          → traits figés ({} si aucun). `pièce` = identifiant ('6014b', '6014b.dat') ou objet posé (userData.partId)
//   has(pièce, nom)     → true si le trait existe et n'est ni false, ni 0, ni vide
//   define(clé, traits) → ajoute / complète une fiche (clé exacte ou à préfixe « * ») ; les valeurs fusionnent
//   list()              → [{key, traits}] : toutes les fiches enregistrées ici (pas celles du catalogue)
// ==========================================================================
(()=>{
  'use strict';

  // ======================================================================
  //  LA FICHE : seul endroit à éditer
  // ======================================================================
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
    "66727":{wheel:true}, 
    "4720":{wheel:true},
    // Jante 8 x 8 : aussi large que haute, l'axe (Z dans le .dat) ne se devine pas. Son connecteur « rim » reçoit le pneu.
    '74967*':{wheel:{axis:[0,0,1]},connectors:[{type:'rim',position:['mid','mid','mid']}]},
    // Pneu 8/40 x 8 : axe Z, rayon extérieur 18 LDU, alésage 10 LDU (= rayon par défaut d'un connecteur « tyre »).
    '30028b*':{wheel:{axis:[0,0,1],radius:18},connectors:[{type:'tyre',position:['mid','mid','mid']}]},

    // Pare-brise : leur hitbox voxelisée déborde légèrement sur les pièces du capot / de la cabine voisines.
    '57783':{windscreen:true},
    '3384':{windscreen:true},
    '24607':{windscreen:true},
    '41751':{windscreen:true},
    '64453':{windscreen:true},
    '4176':{windscreen:true},

    // ---- Volants ----
    '3829c01':{steering:true},
    '3829a':{steering:true},
    '3828':{steering:true}
  };
  // ======================================================================

  const norm=id=>String(id==null?'':id).trim().toLowerCase().replace(/\.dat$/,'');
  const rawIdOf=x=>typeof x==='string'||typeof x==='number'?String(x):String(x&&x.userData&&x.userData.partId||'');
  const exact=new Map(),prefixes=new Map();

  function check(traits,key){
    if(!traits||typeof traits!=='object'||Array.isArray(traits))throw new TypeError('[Fiches] « '+key+' » : les traits doivent être un objet, ex. {wheel:true}.');
  }
  function define(key,traits){
    const k=norm(key);
    if(!k||k==='*')throw new TypeError('[Fiches] clé de pièce invalide : '+key);
    check(traits,key);
    const star=k.endsWith('*'),name=star?k.slice(0,-1):k,map=star?prefixes:exact;
    map.set(name,Object.assign({},map.get(name),traits));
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
    const raw=rawIdOf(piece),id=norm(raw);
    if(!id)return Object.freeze({});
    const merged={};
    [...prefixes.keys()].filter(p=>id.startsWith(p)).sort((a,b)=>a.length-b.length)
      .forEach(p=>Object.assign(merged,prefixes.get(p)));
    if(exact.has(id))Object.assign(merged,exact.get(id));
    Object.assign(merged,catalogTraits(raw,id));
    return Object.freeze(merged);
  }
  const has=(piece,name)=>!!get(piece)[name];
  const list=()=>[
    ...[...prefixes].map(([k,v])=>({key:k+'*',traits:Object.assign({},v)})),
    ...[...exact].map(([k,v])=>({key:k,traits:Object.assign({},v)}))
  ];

  window.PartTraits=Object.freeze({get,has,define,list});
})();
