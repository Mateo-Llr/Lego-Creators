// Catalogue des pièces constructibles. Les fichiers .dat sont placés dans assets/tiles/.
// Pour ajouter une pièce, ajouter une entrée dans assets/tiles/catalog.json.
(()=>{
  'use strict';
  const URL='assets/tiles/catalog.json?v=20261213-droid-v2';
  let cache=null,request=null;
  function validPart(p){
    return !!p&&typeof p==='object'&&/^[a-z0-9][a-z0-9_.-]{0,39}$/i.test(p.id||'')&&
      typeof p.name==='string'&&p.name.trim().length>0&&p.name.length<=512&&
      typeof p.file==='string'&&/^[a-z0-9_.-]+\.dat$/i.test(p.file)&&
      (!p.library||p.library==='official'||p.library==='unofficial');
  }
  const TYPES=['stud','socket','bar','clip','axle','axlehole','wpin','whole','tyre','rim'],AXES=['min','max','center'];
  const coord=v=>typeof v==='number'?Number.isFinite(v):AXES.includes(v);
  // Connecteurs déclarés à la main (en LDU, repère LDraw : Y vers le bas). Chaque coordonnée de position peut être
  // un nombre ou 'min' / 'max' / 'center' (boîte englobante de la pièce : 'max' en Y = le dessous).
  function cleanConnectors(list){
    if(!Array.isArray(list))return null;
    const out=list.filter(c=>c&&TYPES.includes(c.type)&&Array.isArray(c.position)&&c.position.length===3&&c.position.every(coord)&&
      (!c.axis||(Array.isArray(c.axis)&&c.axis.length===3&&c.axis.every(Number.isFinite)&&Math.hypot(...c.axis)>1e-8))&&
      (!c.up||(Array.isArray(c.up)&&c.up.length===3&&c.up.every(Number.isFinite)))&&
      (c.radius===undefined||(Number.isFinite(c.radius)&&c.radius>0&&c.radius<=64))&&
      (c.depth===undefined||(Number.isFinite(c.depth)&&c.depth>=0&&c.depth<=512))&&
      (!c.role||c.role==='input'||c.role==='output'))
      .slice(0,128).map(c=>Object.freeze({type:c.type,role:c.role,position:c.position.slice(),
        axis:c.axis&&c.axis.slice(),up:c.up&&c.up.slice(),radius:Number.isFinite(c.radius)?c.radius:undefined,
        depth:Number.isFinite(c.depth)?c.depth:undefined,hole:!!c.hole,rod:!!c.rod,fit:Number.isFinite(c.fit)?c.fit:undefined}));
    return out.length?Object.freeze(out):null;
  }
  async function load(){
    if(cache)return cache;
    if(request)return request;
    request=(async()=>{
      const response=await fetch(URL,{cache:'no-cache'});
      if(!response.ok)throw new Error('Catalogue des pièces introuvable ('+response.status+').');
      const data=await response.json();
      if(!data||!Array.isArray(data.parts))throw new Error('Format du catalogue invalide.');
      const ids=new Set(),parts=[];
      data.parts.forEach(part=>{
        if(!validPart(part)||ids.has(part.id))return;
        ids.add(part.id);
        parts.push(Object.freeze({id:part.id,name:part.name.trim(),category:part.category||'Autres',file:part.file,
          library:part.library||'official',url:'assets/tiles/'+part.file,
          connectors:cleanConnectors(part.connectors),connectorMode:part.connectorMode==='replace'?'replace':'add'}));
      });
      if(!parts.length)throw new Error('Aucune pièce valide dans le catalogue.');
      cache=Object.freeze(parts);return cache;
    })();
    try{return await request;}finally{request=null;}
  }
  window.BrickCatalog=Object.freeze({load});
})();
