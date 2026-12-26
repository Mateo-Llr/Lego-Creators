// Fiches des pièces de la moto. À charger APRÈS part-traits.js et AVANT part-builder.js et vehicle.js.
// Coordonnées en LDU, repère du fichier .dat (-Y = haut, -Z = avant de la moto).
(()=>{
  'use strict';
  // Les deux sens d'un même axe : la pièce s'emboîte quelle que soit son orientation de départ.
  const both=(c,axis)=>[1,-1].map(s=>({...c,axis:axis.map(v=>v*s),depth:0}));
  // Rayons 2 (essieux) et 1,5 (carénage) : réservés à la moto, incompatibles avec les roues de voiture (rayon 4).
  const axleMount=z=>both({type:'wpin',role:'output',position:[0,-10,z],radius:2},[1,0,0]);
  const SHEETS={
    '18896':{bike:{seat:[0,-32,8]},                       // châssis ; seat = point d'assise du pilote
      connectors:[...axleMount(-70),...axleMount(50),
        {type:'wpin',role:'output',position:[0,0,0],axis:[0,-1,0],up:[0,0,-1],radius:1.5,depth:0}]},
    '18895':{                                              // carénage : même origine que le châssis
      connectors:[{type:'whole',role:'input',position:[0,0,0],axis:[0,1,0],up:[0,0,-1],radius:1.5,depth:0}]},
    '50862':{wheel:{axis:[0,0,1],radius:18},               // jante à essieux
      connectors:[...both({type:'whole',role:'input',position:[0,0,0],radius:2},[0,0,1]),
        ...both({type:'rim',role:'output',position:[0,0,0],radius:18},[0,0,1])]},
    '50861':{wheel:{axis:[0,0,1],radius:27}},              // pneu
    '30031':{steering:true,handlebar:{grips:[[-24,-14,8],[24,-14,8]]}}
  };
  const base=window.PartTraits;
  const idOf=x=>String(typeof x==='string'?x:(x&&x.userData&&x.userData.partId)||(x&&x.id)||'').toLowerCase().replace(/^.*[\\/]/,'').replace(/\.dat$/,'');
  const get=x=>{
    const own=base&&base.get?base.get(x)||{}:{},extra=SHEETS[idOf(x)];
    if(!extra)return own;
    const out={...own,...extra};
    if(extra.connectors&&Array.isArray(own.connectors))out.connectors=own.connectors.concat(extra.connectors);
    return out;
  };
  const has=(x,name)=>{const e=SHEETS[idOf(x)];return !!(e&&e[name])||!!(base&&base.has&&base.has(x,name));};
  window.PartTraits={...(base||{}),get,has};
})();
