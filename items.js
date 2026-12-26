// ==========================================================================
// Catalogue des items du jeu.
//
// Trois sortes d'items :
//   · 'assembly' : une construction EXPORTÉE depuis le jeu (fichier .json {kind:'assembly', specs:[…]}).
//                  Le fichier est utilisé TEL QUEL, sans conversion : on le dépose dans assets/items/builds/
//                  et on ajoute une ligne ci-dessous.
//   · 'part'     : une pièce LDraw individuelle (comme celles de assets/items/) : ItemCatalog.part('3003.dat', …)
//   · 'model'    : un modèle LDraw complet (.ldr / .mpd / .dat à sous-fichiers) : ItemCatalog.model('chateau.ldr', …)
//
// À charger AVANT inventory.js (ce fichier ne dépend pas de THREE).
//
// API : window.ItemCatalog = {
//   assembly(url, opts), part(file, opts), model(file, opts), parts({fichier:'Nom', …}, opts)   → déclarent un item
//   define(def)                       → déclaration complète
//   get(id) / all() / has(id)         → lecture
//   loadData(idOuItem)                → Promise : le JSON exporté d'un 'assembly', tel quel (pour un import par le jeu)
//   lootTables                        → tables de butin (voir plus bas) ; setLoot(id, entrées)
//   RARITIES                          → noms et couleurs des raretés
// }
// ==========================================================================
(()=>{
  'use strict';
  if(window.ItemCatalog)return;

  const BUILDS_DIR='assets/items/builds/';
  const ITEMS_DIR='assets/items/';

  const RARITIES=Object.freeze({
    common:   {name:'Commun',      color:'#9aa4b5'},
    uncommon: {name:'Peu commun',  color:'#5fd068'},
    rare:     {name:'Rare',        color:'#4aa3ff'},
    epic:     {name:'Épique',      color:'#b46bff'},
    legendary:{name:'Légendaire',  color:'#ffb52e'}
  });
  // Valeurs par défaut selon le type. category : onglet de l'inventaire ('build' ou 'part').
  const TYPES={
    assembly:{stack:1, category:'build', label:'Construction'},
    model:   {stack:1, category:'build', label:'Modèle'},
    part:    {stack:99,category:'part',  label:'Pièce'}
  };

  const items=new Map();
  const dataCache=new Map();          // id → Promise<json>
  const lootTables={};

  const baseName=path=>String(path).split('/').pop().replace(/\.[^.]+$/,'');
  const slug=s=>String(s).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');

  function define(def){
    if(!def||typeof def!=='object')throw new Error('[Items] définition invalide');
    const t=TYPES[def.type];
    if(!t)throw new Error('[Items] type inconnu : '+def.type+' (assembly | part | model)');
    const id=def.id||slug(def.type==='assembly'?baseName(def.url||def.file||''):baseName(def.file||''));
    if(!id)throw new Error('[Items] identifiant manquant');
    if(items.has(id))console.warn('[Items] « '+id+' » est redéfini.');
    const item=Object.assign({
      name:def.name||baseName(def.url||def.file||id),
      description:'',
      rarity:'common',
      stack:t.stack,
      tags:[]
    },def,{id,category:t.category,typeLabel:t.label});
    if(!RARITIES[item.rarity]){console.warn('[Items] rareté inconnue « '+item.rarity+' » pour '+id);item.rarity='common';}
    item.stack=Math.max(1,item.stack|0);
    if(item.type==='assembly'&&!item.url&&!item.data)throw new Error('[Items] « '+id+' » : url ou data requis');
    if(item.type!=='assembly'&&!item.file)throw new Error('[Items] « '+id+' » : file requis');
    items.set(id,item);
    return item;
  }

  // Aides de déclaration -----------------------------------------------------------------------------------------
  // url : chemin du .json exporté (relatif à la page, ou juste le nom du fichier : il est alors cherché dans assets/items/builds/)
  const assembly=(url,opts={})=>define(Object.assign({type:'assembly',url:/\//.test(url)?url:BUILDS_DIR+url},opts));
  // file : '3003.dat' ; dir : dossier imposé (sinon recherche dans assets/items/ puis les bibliothèques LDraw) ; color : hex sRGB
  const part=(file,opts={})=>define(Object.assign({type:'part',file:/\.\w+$/.test(file)?file:file+'.dat',color:0xC91A09},opts,
    opts.id?null:{id:'part-'+slug(baseName(file))}));
  const model=(file,opts={})=>define(Object.assign({type:'model',file},opts,opts.id?null:{id:'model-'+slug(baseName(file))}));
  // parts({'3003':'Brique 2×2','3001':'Brique 2×4'}, {color:0x0055BF}) → une pièce par entrée
  const parts=(map,common={})=>Object.entries(map).forEach(([file,name])=>part(file,Object.assign({name},common)));

  // Lecture du JSON exporté : renvoyé tel quel (même objet pour tous les appels).
  function loadData(ref){
    const item=typeof ref==='string'?items.get(ref):ref;
    if(!item||item.type!=='assembly')return Promise.reject(new Error('[Items] pas une construction : '+(item&&item.id||ref)));
    if(dataCache.has(item.id))return dataCache.get(item.id);
    const p=(item.data?Promise.resolve(item.data):fetch(item.url).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status+' pour '+item.url);return r.json();}))
      .then(json=>{
        if(!json||json.kind!=='assembly'||!Array.isArray(json.specs))throw new Error('[Items] '+item.id+' : ce n’est pas un export « assembly »');
        if(!item.nameLocked&&json.name&&item.name===baseName(item.url||item.id))item.name=json.name;
        return json;
      });
    p.catch(e=>{dataCache.delete(item.id);console.warn('[Items] chargement impossible :',e&&e.message||e);});
    dataCache.set(item.id,p);return p;
  }

  // Tables de butin : { identifiant: [ {item, chance (0-1), min, max}, … ] }. Chaque entrée est tirée séparément.
  const setLoot=(id,entries)=>{lootTables[id]=entries.map(e=>Object.assign({chance:1,min:1,max:1},e));};

  window.ItemCatalog=Object.freeze({
    RARITIES,TYPES,ITEMS_DIR,BUILDS_DIR,lootTables,
    define,assembly,part,model,parts,loadData,setLoot,
    get:id=>items.get(id),has:id=>items.has(id),all:()=>Array.from(items.values())
  });

  // ========================================================================
  //  CATALOGUE  (une ligne par item)
  // ========================================================================

  // Construction exportée du jeu : le fichier est copié tel quel dans assets/items/builds/.
  assembly('Minikit.json',{
    id:'minikit',name:'Minikit',nameLocked:true,rarity:'rare',carryStyle:'two-hand',stack:10,
    description:'Une petite machine à levier, avec son bouton vert et son bouton rouge. Se porte à deux mains.'
  });

  // Armes : elles sont aussi de vrais items d'inventaire (hotbar, sac et touche K).
  // Le chemin dir évite de les confondre avec les pièces homonymes des bibliothèques LDraw.
  model('2562.dat',{id:'pistol-2562',name:'Pistolet classique',dir:'assets/items/',color:null,stack:1,rarity:'uncommon',carryStyle:'one-hand',tags:['weapon','pistol']});
  model('6123.dat',{id:'pistol-6123',name:'Pistolet lance-projectile',dir:'assets/items/',color:null,stack:1,rarity:'uncommon',carryStyle:'one-hand',tags:['weapon','pistol']});
  model('13608.dat',{id:'pistol-13608',name:'Pistolet compact',dir:'assets/items/',color:null,stack:1,rarity:'rare',carryStyle:'one-hand',tags:['weapon','pistol']});
  model('95199.dat',{id:'pistol-95199',name:'Pistolet spatial',dir:'assets/items/',color:null,stack:1,rarity:'rare',carryStyle:'one-hand',tags:['weapon','pistol']});

  // Pièces individuelles (même format que les pièces de assets/items/) — exemples à décommenter / adapter :
  // part('3003.dat',{name:'Brique 2×2',color:0xC91A09});
  // part('3001.dat',{name:'Brique 2×4',color:0x0055BF,stack:50});
  // parts({'3022':'Plaque 2×2','3020':'Plaque 2×4'},{color:0xF2CD37});

  // Modèle LDraw complet :
  // model('chateau.ldr',{name:'Petit château',rarity:'epic'});

  // ========================================================================
  //  BUTIN
  // ========================================================================
  // Utilisation côté PNJ : window.dispatchEvent(new CustomEvent('npc:killed',{detail:{type:'pnj',x,y,z}}))
  //                    ou  Inventory.dropLoot('pnj',{x,y,z})   → objets posés au sol (jamais crédités directement)
  setLoot('pnj',[
    {item:'minikit',chance:.2}
  ]);
})();
