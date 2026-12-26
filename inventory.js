// ==========================================================================
// Inventaire + barre d'accès rapide (hotbar).
//
//   · Menu d'inventaire (s'ouvre uniquement depuis la roue des commandes via window.Inventory.open() / toggle() ; ni touche I ni bouton dédié) : un PLATEAU LEGO vu de dessus,
//     monté avec de vraies pièces LDraw (plates, tiles lisses, plates rondes…) posées sur la grille de tenons. Cases du sac,
//     glisser-déposer, onglets, tri, fiche détaillée (nom, rareté, description, « Mettre en main », « Jeter ») : tout est en briques.
//     Les boutons sont des tiles lisses qui s'éclaircissent (même couleur, teinte plus claire) au survol et au clic.
//   · Tant qu'un menu est ouvert, la souris n'est plus verrouillée au centre de l'écran (voir isMenuOpen / menuSelectors).
//   · Hotbar en bas : touches 1-9 ou clic / toucher sur une case = l'item de la case passe dans la main du personnage
//     (c'est elle qui remplace le choix de l'item par la touche I).
//   · Items : voir items.js (constructions exportées, pièces individuelles, modèles LDraw). Les icônes sont de vrais rendus 3D,
//     faits avec le moteur du jeu (même méthode que les icônes de la roue des commandes).
//   · Butin : un PNJ tué peut laisser tomber des items (tables de butin dans items.js), posés au sol
//     à l'endroit du décès : jamais crédités directement dans l'inventaire du joueur.
//
// À charger APRÈS app.js et wheel.js, et APRÈS items.js :
//   items.js → inventory.js
//
// ---------- Réglages (facultatif : définir window.InventoryConfig AVANT le chargement de ce fichier) ----------
//   hotbarSize / backpackSize   9 / 30
//   openKey                     null         (touche physique pour ouvrir le menu ; null = aucune, on passe par la roue)
//   isMenuOpen                  () => true si un AUTRE menu (ex. menu de build) est ouvert : la souris n'est alors pas verrouillée
//   menuSelectors               sélecteurs CSS de menus HTML : visibles ⇒ souris libre (ex. ['#buildMenu'])
//   numberKeys                  true         (touches 1-9 pour la hotbar ; ignorées en mode construction)
//   wheelSelect                 false        (molette de la souris = case suivante / précédente)
//   startItems                  [{id:'minikit',n:1}]   (donnés au tout premier lancement)
//   partDirs                    dossiers où chercher les pièces LDraw des constructions et des items « pièce »
//   getHandAnchor               () => THREE.Object3D | null : l'objet de la main du personnage. Sans lui, l'item est
//                               affiché devant la caméra (vue « arme en main »).
//   heldOffset / heldYaw / heldViewSize   position, orientation et taille de l'item en mode caméra
//   heldScale                   échelle en mode « main du personnage » (1 = taille réelle)
//   isBlocked                   () => true pour suspendre les raccourcis clavier (chat, menu plein écran…)
//
// ---------- Branchement du jeu ----------
//   Événements (sur window) :
//     'inventory:equip'   {item, slot, object}   l'item en main change (item = null : main vide). `object` est un
//                         THREE.Object3D centré, à taille réelle. cancelable : appeler e.preventDefault() pour fixer
//                         `object` soi-même à la main du personnage (l'inventaire n'affiche alors rien de plus).
//     'inventory:change'  le contenu a changé          'inventory:open' / 'inventory:close'
//     'inventory:loot'    {table, items:[{id,n}], dropped}   butin généré (dropped : déposé au sol)
//   Entrées :
//     window.dispatchEvent(new CustomEvent('npc:killed',{detail:{type:'pnj',x,y,z}}))   → tire la table de butin 'pnj' au sol
//   API : window.Inventory = {
//     open, close, toggle, isOpen,
//     give(id,n), take(id,n), count(id), has(id), dropLoot(tableId,position),
//     select(i), held() → {id,n}|null, heldItem() → définition de l'item en main,
//     heldData() → Promise du JSON exporté (tel quel) si l'item en main est une construction,
//     createObject(id) → Promise<Object3D|null>   (modèle 3D de n'importe quel item, taille réelle)
//   }
// ==========================================================================
(()=>{
  'use strict';
  if(window.Inventory)return;
  const Catalog=window.ItemCatalog;
  if(!Catalog){console.warn('[Inventaire] items.js doit être chargé avant inventory.js.');return;}
  const HAS3D=typeof THREE!=='undefined'&&typeof renderer!=='undefined'&&typeof scene!=='undefined'&&typeof cam!=='undefined';
  if(!HAS3D)console.warn('[Inventaire] moteur 3D introuvable : les icônes seront des images de remplacement (charger après app.js).');

  const CFG=Object.assign({
    hotbarSize:9,backpackSize:30,columns:6,
    openKey:null,numberKeys:true,isMenuOpen:null,
    menuSelectors:['#buildMenu','#build-menu','#buildPanel','#build-panel','.build-menu','.build-panel','[data-game-menu]'],wheelSelect:false,
    storageKey:'lego-inventory-v1',
    startItems:[{id:'minikit',n:1}],
    partDirs:['assets/tiles/','assets/ldraw/official/parts/','assets/items/','assets/heads/'],
    library:'official',
    getHandAnchor:null,isBlocked:null,
    heldOffset:{x:.62,y:-.52,z:-1.4},heldYaw:-.55,heldViewSize:.62,heldScale:1,
    iconPx:256
  },window.InventoryConfig||{});

  const HB=CFG.hotbarSize,SIZE=HB+CFG.backpackSize;
  const RAR=Catalog.RARITIES;
  const $=id=>document.getElementById(id);
  const el=(tag,cls,parent)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(parent)parent.appendChild(n);return n;};
  const emit=(name,detail,cancelable)=>{const ev=new CustomEvent(name,{detail,cancelable:!!cancelable});window.dispatchEvent(ev);return ev;};
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const frame=()=>new Promise(r=>requestAnimationFrame(r));
  const typing=t=>t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.tagName==='SELECT'||t.isContentEditable);
  const isBuild=()=>{try{return typeof build!=='undefined'&&!!build;}catch(_){return false;}};
  const def=id=>Catalog.get(id);
  const maxStack=id=>{const d=def(id);return d?d.stack:1;};

  // ==========================================================================
  //  1. Données : cases 0..HB-1 = hotbar, le reste = sac
  // ==========================================================================
  const slots=new Array(SIZE).fill(null);          // {id, n} | null
  let sel=0,inspected=0,filter='all',open=false;
  let heldId=null;

  function add(id,n){
    const d=def(id);n=Math.max(0,n|0);if(!d)return n;
    const touched=[];
    for(let i=0;i<SIZE&&n>0;i++){const s=slots[i];if(s&&s.id===id&&s.n<d.stack){const k=Math.min(n,d.stack-s.n);s.n+=k;n-=k;touched.push(i);}}
    for(let i=0;i<SIZE&&n>0;i++){if(!slots[i]){const k=Math.min(n,d.stack);slots[i]={id,n:k};n-=k;touched.push(i);}}
    if(touched.length)changed(touched);
    return n;                                        // quantité qui n'a pas pu entrer
  }
  function removeAt(i,n){
    const s=slots[i];if(!s)return 0;
    const k=Math.min(Math.max(1,n|0),s.n);s.n-=k;if(s.n<=0)slots[i]=null;
    changed([i]);return k;
  }
  function take(id,n){
    let left=Math.max(0,n|0);
    for(let i=SIZE-1;i>=0&&left>0;i--)if(slots[i]&&slots[i].id===id)left-=removeAt(i,left);
    return (n|0)-left;
  }
  const count=id=>slots.reduce((t,s)=>t+(s&&s.id===id?s.n:0),0);
  function move(a,b){
    if(a===b||a<0||b<0||a>=SIZE||b>=SIZE)return;
    const A=slots[a],B=slots[b];if(!A)return;
    if(B&&B.id===A.id){
      const k=Math.min(A.n,maxStack(A.id)-B.n);
      if(k>0){B.n+=k;A.n-=k;if(A.n<=0)slots[a]=null;changed([a,b]);return;}
    }
    slots[a]=B;slots[b]=A;changed([a,b]);
  }
  function sortBackpack(){
    const merged=new Map();
    for(let i=HB;i<SIZE;i++){const s=slots[i];if(s){merged.set(s.id,(merged.get(s.id)||0)+s.n);slots[i]=null;}}
    const list=Array.from(merged.keys()).map(id=>def(id)).filter(Boolean)
      .sort((a,b)=>(a.category===b.category?0:a.category==='build'?-1:1)||a.name.localeCompare(b.name,'fr'));
    let p=HB;
    list.forEach(d=>{let n=merged.get(d.id);while(n>0&&p<SIZE){const k=Math.min(n,d.stack);slots[p++]={id:d.id,n:k};n-=k;}});
    changed(Array.from({length:SIZE-HB},(_,k)=>HB+k));
  }

  // ---------- sauvegarde ----------
  let saveTimer=0;
  const scheduleSave=()=>{clearTimeout(saveTimer);saveTimer=setTimeout(save,400);};
  function save(){try{localStorage.setItem(CFG.storageKey,JSON.stringify({v:1,sel,slots:slots.map(s=>s?[s.id,s.n]:0)}));}catch(_){}}
  function load(){
    try{
      const raw=localStorage.getItem(CFG.storageKey);if(!raw)return false;
      const o=JSON.parse(raw);if(!o||o.v!==1||!Array.isArray(o.slots))return false;
      o.slots.forEach((s,i)=>{if(i<SIZE&&Array.isArray(s)&&def(s[0]))slots[i]={id:s[0],n:clamp(s[1]|0,1,maxStack(s[0]))};});
      sel=clamp(o.sel|0,0,HB-1);return true;
    }catch(_){return false;}
  }
  addEventListener('pagehide',save);

  // ==========================================================================
  //  2. Modèles 3D : pièces, modèles LDraw, constructions exportées
  // ==========================================================================
  const FALLBACK_ICON='data:image/svg+xml;utf8,'+encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="10" y="28" width="44" height="24" rx="4" fill="#c91a09"/>'+
    '<rect x="10" y="28" width="44" height="7" rx="3" fill="#fff" opacity=".22"/><circle cx="22" cy="22" r="5.5" fill="#d93a28"/><circle cx="42" cy="22" r="5.5" fill="#d93a28"/></svg>');

  const partWraps=new Map();                         // clé → Promise<Group|null> : pièce LDraw orientée comme dans le jeu
  function loadLDraw(file,dirs){
    const key=dirs.join('|')+'|'+file;
    if(partWraps.has(key))return partWraps.get(key);
    const p=(async()=>{
      if(!HAS3D||typeof loadDatModel!=='function'||typeof LDRAW_SCALE==='undefined')return null;
      for(const dir of dirs){
        try{
          const m=await loadDatModel({url:dir+file,file,library:CFG.library});
          if(!m)continue;
          let meshes=0;m.traverse(n=>{if(n.isMesh)meshes++;});
          if(!meshes)continue;
          const inner=m.clone(true);inner.rotation.x=Math.PI;inner.scale.setScalar(LDRAW_SCALE);   // même convention que wheel.js
          const wrap=new THREE.Group();wrap.add(inner);return wrap;
        }catch(_){/* dossier suivant */}
      }
      console.warn('[Inventaire] pièce introuvable :',file);
      return null;
    })();
    partWraps.set(key,p);
    p.then(w=>{if(!w)setTimeout(()=>partWraps.delete(key),4000);});   // on retentera plus tard (chargeur pas encore prêt)
    return p;
  }

  const matCache=[new Map(),new Map()];              // [0] icônes, [1] monde
  function matFor(color,world){
    try{
      if(typeof GLASS_ID!=='undefined'&&color===GLASS_ID&&typeof glassMat==='function')return glassMat();
      if(typeof LAMP_ID!=='undefined'&&color===LAMP_ID&&typeof lampMat==='function')return lampMat();
    }catch(_){}
    const cache=matCache[world?1:0];let m=cache.get(color);if(m)return m;
    m=new THREE.MeshPhysicalMaterial(world
      ?{color:lin(color),roughness:.4,clearcoat:.25,clearcoatRoughness:.3}
      :{color:lin(color),roughness:.36,clearcoat:.3,clearcoatRoughness:.28,envMapIntensity:.95});
    if(world&&typeof coatPatch==='function')m=coatPatch(m)||m;
    cache.set(color,m);return m;
  }
  function colorize(obj,color,world){
    obj.traverse(n=>{if(n.isMesh){n.material=matFor(color,world);n.castShadow=false;n.receiveShadow=false;}});
  }

  // Objet 3D d'un item, à taille réelle (unités du jeu), tel que le jeu le poserait. world=true : matériaux du monde.
  async function buildObject(item,world){
    if(!HAS3D||!item)return null;
    if(item.type==='assembly'){
      // Les assemblages doivent rester en LDU jusqu’à leur pose dans la pince.
      // Le chargeur générique de l’inventaire mettait chaque pièce à l’échelle
      // indépendamment et perdait les barres tenables ; on réutilise le chargeur
      // natif qui transforme correctement les matrices et scanne les prises.
      if(typeof window.loadInventoryAssemblyModel==='function'){
        try{return await window.loadInventoryAssemblyModel(item,!!world);}
        catch(error){console.warn('[Inventaire] chargeur natif d’assemblage indisponible :',error);return null;}
      }
      let data;try{data=await Catalog.loadData(item);}catch(_){return null;}
      const specs=data.specs.filter(s=>s&&s.kind==='part'&&Array.isArray(s.matrix)&&s.matrix.length===16);
      const ids=Array.from(new Set(specs.map(s=>s.id)));
      await Promise.all(ids.map(id=>loadLDraw(id+'.dat',CFG.partDirs)));
      const group=new THREE.Group();let placed=0;
      for(const s of specs){
        const w=await loadLDraw(s.id+'.dat',CFG.partDirs);if(!w)continue;
        const inst=w.clone(true);colorize(inst,s.color!=null?s.color:0xA0A5A9,world);
        const holder=new THREE.Group();                       // matrice du spec = matrice monde de la pièce, comme dans l'export
        // Les matrices exportées stockent les translations en LDU, tandis que
        // loadLDraw a déjà converti la géométrie en unités du monde (LDRAW_SCALE).
        // Convertir aussi les translations : sans cela, les pièces sont dispersées
        // à des dizaines/centaines d'unités et chaque élément paraît minuscule.
        // Les matrices des builds sont déjà exprimées dans les unités du monde
        // du constructeur. La géométrie LDraw interne reçoit seule LDRAW_SCALE.
        // Multiplier aussi les translations par LDRAW_SCALE écrase les écarts
        // entre pièces et réduit l'assemblage à un minuscule amas.
        holder.matrix.fromArray(s.matrix);
        holder.matrix.decompose(holder.position,holder.quaternion,holder.scale);
        // Les connecteurs de chaque pièce doivent aussi exister au niveau de l'assemblage :
        // c'est indispensable pour rechercher une prise mécanique avec la pince de la main.
        // Les connecteurs détectés par figure.js sont souvent portés par les
        // sous-groupes du modèle LDraw, pas par le wrapper racine.
        inst.updateMatrixWorld(true);
        if(!group.userData.legoConnectors)group.userData.legoConnectors=[];
        inst.traverse(node=>{
          const partConnectors=node.userData&&Array.isArray(node.userData.legoConnectors)?node.userData.legoConnectors:[];
          for(const c of partConnectors){
            if(!Array.isArray(c.position)||!Array.isArray(c.axis))continue;
            // node.matrixWorld inclut déjà la transformation du holder et de la
            // géométrie (LDRAW_SCALE + conversion d'axe). Il est exprimé dans le
            // repère du groupe d'assemblage.
            const p=new THREE.Vector3(...c.position).applyMatrix4(node.matrixWorld);
            const a=new THREE.Vector3(...c.axis).transformDirection(node.matrixWorld);
            group.userData.legoConnectors.push(Object.assign({},c,{position:p.toArray(),axis:a.toArray()}));
          }
        });
        holder.add(inst);group.add(holder);placed++;
      }
      if(placed<specs.length)console.warn('[Inventaire] '+item.id+' : '+(specs.length-placed)+' pièce(s) manquante(s) sur '+specs.length+'.');
      if(placed===0){
        // Aucune pièce LDraw disponible : représentation de secours (boîte simple) pour que l'item
        // puisse quand même être équipé et tenu en main.
        const geo=new THREE.BoxGeometry(.6,.6,.6);const mat=new THREE.MeshStandardMaterial({color:0x58AB41,roughness:.5,metalness:0});
        const box=new THREE.Mesh(geo,mat);box.castShadow=true;box.receiveShadow=true;
        return box;
      }
      return placed?group:null;
    }
    const w=await loadLDraw(item.file,item.dir?[item.dir]:CFG.partDirs);if(!w)return null;
    const o=w.clone(true);
    if(item.type==='part'||item.color!=null)colorize(o,item.color!=null?item.color:0xC91A09,world);
    return o;
  }

  // ---------- rendu des icônes (même technique que wheel.js : cible hors écran + conversion sRGB) ----------
  const PX=CFG.iconPx,toSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;toSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  let ic=null;                                       // matériel de rendu créé à la demande
  function iconKit(){
    if(ic)return ic;
    const s=new THREE.Scene();s.environment=scene.environment;
    s.add(new THREE.HemisphereLight(0xffffff,0x8899aa,.85));
    const sun=new THREE.DirectionalLight(0xfff4e0,1.7);sun.position.set(-1.6,3,1.8);s.add(sun);
    const rt=new THREE.WebGLRenderTarget(PX,PX,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
    const cv=document.createElement('canvas');cv.width=cv.height=PX;
    const g=cv.getContext('2d');
    ic={scene:s,rt,cv,g,img:g.createImageData(PX,PX),buf:new Uint8Array(PX*PX*4),cam:new THREE.OrthographicCamera(-1,1,1,-1,1,120),hold:new THREE.Color()};
    return ic;
  }
  function snapshot(obj){
    const k=iconKit();
    const holder=new THREE.Group();holder.add(obj);
    holder.updateMatrixWorld(true);
    const box=new THREE.Box3().setFromObject(holder);
    if(box.isEmpty())return null;
    const c=box.getCenter(new THREE.Vector3());
    holder.position.copy(c).negate();holder.updateMatrixWorld(true);   // l'item est centré sur l'origine
    const dir=new THREE.Vector3(1,.82,1.1).normalize();
    k.cam.position.copy(dir).multiplyScalar(40);k.cam.up.set(0,1,0);k.cam.lookAt(0,0,0);k.cam.updateMatrixWorld(true);
    const inv=new THREE.Matrix4();if(inv.invert)inv.copy(k.cam.matrixWorld).invert();else inv.getInverse(k.cam.matrixWorld);
    // cadrage serré : les 8 coins de la boîte englobante projetés dans la vue
    let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;const v=new THREE.Vector3();
    for(let i=0;i<8;i++){
      v.set(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z).sub(c).applyMatrix4(inv);
      x0=Math.min(x0,v.x);x1=Math.max(x1,v.x);y0=Math.min(y0,v.y);y1=Math.max(y1,v.y);
    }
    const half=Math.max(x1-x0,y1-y0)/2*1.08,cx=(x0+x1)/2,cy=(y0+y1)/2;
    k.cam.left=cx-half;k.cam.right=cx+half;k.cam.top=cy+half;k.cam.bottom=cy-half;k.cam.updateProjectionMatrix();
    k.scene.add(holder);
    const prevTarget=renderer.getRenderTarget(),prevAlpha=renderer.getClearAlpha();renderer.getClearColor(k.hold);
    let url=null;
    try{
      renderer.setRenderTarget(k.rt);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(k.scene,k.cam);
      renderer.readRenderTargetPixels(k.rt,0,0,PX,PX,k.buf);
      const d=k.buf,o=k.img.data;
      for(let y=0;y<PX;y++){const a=(PX-1-y)*PX*4,b=y*PX*4;
        for(let x=0;x<PX*4;x+=4){o[b+x]=toSRGB[d[a+x]];o[b+x+1]=toSRGB[d[a+x+1]];o[b+x+2]=toSRGB[d[a+x+2]];o[b+x+3]=d[a+x+3];}}
      k.g.putImageData(k.img,0,0);url=k.cv.toDataURL('image/png');
    }finally{
      renderer.setRenderTarget(prevTarget);renderer.setClearColor(k.hold,prevAlpha);
      k.scene.remove(holder);holder.remove(obj);
    }
    return url;
  }

  const iconUrls=new Map(),iconCache=new Map(),iconTries=new Map();
  let iconQueue=Promise.resolve();
  async function thumbOrFallback(item){
    if(item.type==='assembly'){
      try{const j=await Catalog.loadData(item);if(j&&typeof j.thumb==='string'&&j.thumb.indexOf('data:image')===0)return j.thumb;}catch(_){}
    }
    return FALLBACK_ICON;
  }
  async function makeIcon(item){
    await frame();
    // Icône embarquée (data:image) : l'utiliser directement sans charger les pièces 3D.
    // Évite les 404 sur les pièces LDraw manquantes et le rendu inutile.
    if(item.type==='assembly'){
      try{
        const j=await Catalog.loadData(item);
        if(j&&typeof j.thumb==='string'&&j.thumb.indexOf('data:image')===0)
          return{url:j.thumb,real:false};
      }catch(_){}
    }
    let url=null;
    try{const obj=await buildObject(item,false);if(obj)url=snapshot(obj);}catch(e){console.warn('[Inventaire] rendu de l’icône impossible pour '+item.id+' :',e&&e.message||e);}
    if(url)return{url,real:true};
    return{url:await thumbOrFallback(item),real:false};
  }
  function requestIcon(item){
    if(iconUrls.has(item.id)&&iconCache.get(item.id)!==undefined&&iconUrls.get(item.id)!==null)return;
    if(iconCache.has(item.id))return;
    const p=iconQueue.then(()=>makeIcon(item));iconQueue=p.catch(()=>{});iconCache.set(item.id,p);
    p.then(r=>{
      iconUrls.set(item.id,r.url);repaintId(item.id);
      if(!r.real&&HAS3D){                           // le chargeur de pièces n'était peut-être pas prêt : nouvel essai (3 maximum)
        const t=(iconTries.get(item.id)||0)+1;iconTries.set(item.id,t);
        if(t<=3)setTimeout(()=>{iconCache.delete(item.id);requestIcon(item);},2500*t);
      }
    });
  }

  // ---------- objet tenu en main ----------
  let heldObj=null,heldMode='none',heldSince=0,heldToken=0;
  const tmpP=HAS3D?new THREE.Vector3():null,tmpQ=HAS3D?new THREE.Quaternion():null,tmpE=HAS3D?new THREE.Euler():null;
  function clearHeld(){if(heldObj){if(heldObj.parent)heldObj.parent.remove(heldObj);heldObj=null;}heldMode='none';}
  async function equipVisual(){
    const token=++heldToken;clearHeld();
    const s=slots[sel];heldId=s?s.id:null;
    if(!s){emit('inventory:equip',{item:null,slot:sel,object:null});return;}
    const item=def(s.id);
    const raw=await buildObject(item,true);
    if(token!==heldToken)return;
    if(!raw){emit('inventory:equip',{item,slot:sel,object:null});return;}
    if(item.type!=='assembly'&&typeof window.prepareInventoryItemForHand==='function'){
      try{await window.prepareInventoryItemForHand(item,raw);}catch(error){console.warn('[Inventaire] Préparation de la prise impossible :',error);}
    }
    raw.updateMatrixWorld(true);
    const box=new THREE.Box3().setFromObject(raw),ctr=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
    // Les coordonnées des connecteurs doivent suivre le recentrage appliqué au modèle.
    if(raw.userData&&Array.isArray(raw.userData.legoConnectors)){
      for(const c of raw.userData.legoConnectors)if(Array.isArray(c.position)&&c.position.length===3){
        c.position=[c.position[0]-ctr.x,c.position[1]-ctr.y,c.position[2]-ctr.z];
      }
    }
    if(raw.userData&&raw.userData.gripBar&&Array.isArray(raw.userData.gripBar.center)){
      raw.userData.gripBar.center=raw.userData.gripBar.center.map((v,i)=>v-[ctr.x,ctr.y,ctr.z][i]);
    }
    raw.position.sub(ctr);
    const pivot=new THREE.Group();pivot.add(raw);
    pivot.userData.legoConnectors=raw.userData&&Array.isArray(raw.userData.legoConnectors)?raw.userData.legoConnectors:[];
    pivot.traverse(n=>{n.frustumCulled=false;});
    const ev=emit('inventory:equip',{item,slot:sel,object:pivot},true);
    if(ev.defaultPrevented)return;                   // le jeu s'occupe lui-même de la main
    const anchor=typeof CFG.getHandAnchor==='function'?CFG.getHandAnchor():null;
    heldObj=pivot;heldSince=performance.now();
    if(anchor){
      heldMode='anchor';pivot.scale.setScalar(1);
      // Réutilise le système de prise mécanique du personnage (barre/pince),
      // avec repli sur le placement centré si l'assemblage n'a pas de prise compatible.
      if(typeof window.attachInventoryItemToHand==='function'){
        try{window.attachInventoryItemToHand(anchor,pivot);}
        catch(error){console.warn('[Inventaire] prise mécanique indisponible, placement direct :',error);anchor.add(pivot);}
      }else anchor.add(pivot);
    }
    else{
      heldMode='camera';pivot.scale.setScalar(1);
      pivot.matrixAutoUpdate=false;scene.add(pivot);
    }
  }
  function syncHeld(){
    const o=heldObj;if(!o)return;
    o.visible=!isBuild();
    if(heldMode==='camera'){
      const anchor=typeof CFG.getHandAnchor==='function'?CFG.getHandAnchor():null;
      if(anchor){
        // La main du personnage est maintenant disponible : passer l'objet dans la main (mode anchor)
        scene.remove(o);
        anchor.add(o);
        heldMode='anchor';
        o.scale.setScalar(1);
        o.matrixAutoUpdate=true;
        if(o.parent)o.parent.updateWorldMatrix(true,false);
        o.updateMatrixWorld(true);
        return;
      }
      cam.updateMatrixWorld();
      const t=(performance.now()-heldSince)/1000,e=1-Math.pow(1-Math.min(1,t/.24),3),h=CFG.heldOffset;
      tmpP.set(h.x,h.y-(1-e)*.7+Math.sin(t*1.7)*.012,h.z);
      tmpQ.setFromEuler(tmpE.set(.1+Math.sin(t*1.1)*.012,CFG.heldYaw+Math.sin(t*.8)*.05,0));
      o.matrix.compose(tmpP,tmpQ,o.scale).premultiply(cam.matrixWorld);
      o.matrixWorld.copy(o.matrix);o.matrixWorldNeedsUpdate=false;
      for(let i=0;i<o.children.length;i++)o.children[i].updateMatrixWorld(true);
    }else if(heldMode==='anchor'){
      // Le rig du personnage peut remplacer ses mains après un changement de torse,
      // de tête ou de modèle. Ne jamais conserver l'objet sur une ancienne main détachée.
      const currentAnchor=typeof CFG.getHandAnchor==='function'?CFG.getHandAnchor():null;
      if(currentAnchor && o.parent!==currentAnchor){
        if(o.parent)o.parent.remove(o);
        currentAnchor.add(o);
        o.position.set(0,0,0);
        o.quaternion.identity();
        o.scale.setScalar(1);
        o.visible=true;
      }
      if(o.parent)o.parent.updateWorldMatrix(true,false);
      o.updateMatrixWorld(true);
    }
  }
  if(HAS3D){   // la scène n'est plus mise à jour automatiquement (core.js) : on place l'objet juste avant chaque rendu du monde
    const prev=renderer.render;
    renderer.render=function(s){if(s===scene&&heldObj){try{syncHeld();}catch(_){}}return prev.apply(this,arguments);};
  }

  // ==========================================================================
  //  3. Interface
  //     · hotbar (HUD) : cases HTML classiques, en bas de l'écran ;
  //     · menu d'inventaire : un PLATEAU LEGO vu de dessus, monté avec de vraies pièces LDraw
  //       (plates, tiles lisses, plates rondes…) posées sur la grille de tenons, rendu avec le moteur du jeu.
  // ==========================================================================
  const css=`
  #invHotbar,#invBoard,#invToasts,.inv-ghost{--inv-ink:#fff;--inv-mute:rgba(255,255,255,.72);font-family:var(--ui,'Bree Serif',Georgia,serif);font-weight:400;letter-spacing:.02em;color:var(--inv-ink);-webkit-user-select:none;user-select:none;box-sizing:border-box}
  #invHotbar *,#invBoard *,#invToasts *,.inv-ghost *{box-sizing:border-box}
  .inv-slot{position:relative;width:var(--s);height:var(--s);padding:0;margin:0;cursor:pointer;touch-action:none;color:inherit;font:inherit;
    border:0;border-radius:12px;background:transparent;transition:background .12s ease,opacity .12s ease,transform .22s cubic-bezier(.3,1.8,.5,1)}
  .inv-slot:active{transform:scale(.88);transition-duration:.08s,.08s,.08s}   /* pression puis rebond au relâchement */
  .inv-slot.empty{background:rgba(255,255,255,.1)}
  .inv-slot:hover{background:rgba(255,255,255,.22)}
  .inv-slot:focus-visible{outline:2px solid #fff;outline-offset:1px}
  .inv-slot.dim{opacity:.32}
  .inv-slot.dragging{opacity:.35}
  .inv-slot.drop{background:rgba(255,255,255,.4)}
  .inv-slot.insp,.inv-slot.sel{background:#fff}
  .inv-slot.sel .inv-count,.inv-slot.insp .inv-count{color:#16376e;text-shadow:none}
  .inv-slot.sel .inv-key,.inv-slot.insp .inv-key{color:#16376e}
  .inv-img{position:absolute;inset:2px;background:center/contain no-repeat;pointer-events:none}
  .inv-slot.loading:not(.empty)::after{content:'';position:absolute;left:50%;top:50%;width:40%;height:40%;margin:-20% 0 0 -20%;border-radius:50%;
    border:3px solid rgba(255,255,255,.25);border-top-color:#fff;animation:invspin .8s linear infinite}
  @keyframes invspin{to{transform:rotate(360deg)}}
  .inv-count{position:absolute;right:5px;bottom:3px;font-weight:400;font-size:calc(var(--s)*.26);line-height:1.1;pointer-events:none;text-shadow:0 1px 2px rgba(0,0,0,.6)}
  .inv-key{position:absolute;left:6px;top:3px;font-weight:400;font-size:calc(var(--s)*.22);color:var(--inv-mute);pointer-events:none}

  /* barre d'accès rapide */
  #invHotbar{--s:clamp(44px,5.2vw,60px);position:fixed;left:50%;bottom:max(14px,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:40;display:flex;flex-direction:column;align-items:center;gap:8px}
  body.inv-open #invHotbar{z-index:70}
  #invHeldName{min-height:1.5em;font-weight:400;font-size:15px;opacity:0;transition:opacity .2s;pointer-events:none;white-space:nowrap;text-shadow:0 1px 3px rgba(0,0,0,.7)}
  #invHeldName.show{opacity:1}
  .inv-row{display:flex;gap:6px;align-items:flex-end}
  #invHotbar .inv-slot{background:rgba(29,79,159,.6)}
  #invHotbar .inv-slot.empty{background:rgba(29,79,159,.35)}
  #invHotbar .inv-slot:hover{background:rgba(29,79,159,.8)}
  #invHotbar .inv-slot.sel{background:#fff}

  /* plateau Lego (menu) */
  #invBoard{position:fixed;inset:0;z-index:60;display:none;overflow:auto;overscroll-behavior:contain;padding:12px 12px 112px;background:rgba(6,14,32,.5)}
  #invBoard.open{display:flex}
  .inv-stage{position:relative;flex:none;margin:auto;--st:20px}
  .inv-stage canvas{display:block;width:100%;height:100%;touch-action:none}
  .inv-lay{position:absolute;inset:0;pointer-events:none}
  .inv-lay>*{position:absolute}
  .inv-t{display:flex;align-items:center;justify-content:center;text-align:center;font-weight:400;line-height:1.1;white-space:nowrap;
    font-size:calc(var(--st)*var(--fs,1));color:#fff;overflow:hidden;letter-spacing:.02em;text-shadow:var(--outline,none)}   /* contour noir du jeu ; les textes sombres sur tuile claire le retirent (voir tint) */
    .inv-t.hd{font-family:var(--logo-font,'Lilita One','Bree Serif',sans-serif);font-weight:400;letter-spacing:.02em;transform:skewX(-6deg)}   /* titres et boutons : police et inclinaison des titres du jeu */
  .inv-t.wrap{white-space:normal}
  .inv-t.left{justify-content:flex-start;text-align:left}
  .inv-t.top{align-items:flex-start}
  .inv-i{background:center/contain no-repeat}
  .inv-n{display:flex;align-items:flex-end;justify-content:flex-end;font-weight:400;font-size:calc(var(--st)*.6);line-height:1;padding:0 .12em .05em 0;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.7)}
  .inv-load{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-weight:400;font-size:18px;text-shadow:0 1px 3px rgba(0,0,0,.7)}
  .inv-stage.ready .inv-load{display:none}
  .inv-ghost{position:fixed;left:0;top:0;width:var(--gs,60px);height:var(--gs,60px);z-index:200;pointer-events:none;background:center/contain no-repeat;will-change:transform}
  body.inv-dragging,body.inv-dragging *{cursor:grabbing!important}

  /* notifications de butin */
  #invToasts{position:fixed;left:16px;bottom:max(96px,env(safe-area-inset-bottom));z-index:75;display:flex;flex-direction:column;gap:6px;pointer-events:none}
  .inv-toast{display:flex;align-items:center;gap:10px;padding:5px 14px 5px 5px;border-radius:10px;background:rgba(29,79,159,.9);
    font-weight:400;font-size:14px;animation:invtoast 2.9s ease forwards}
  .inv-toast i{width:40px;height:40px;background:center/contain no-repeat}
  @keyframes invtoast{0%{opacity:0}8%{opacity:1}86%{opacity:1}100%{opacity:0}}
  @media (prefers-reduced-motion:reduce){.inv-slot,.inv-toast{transition:none!important;animation-duration:.01s!important}}
  `;
  const style=el('style','',document.head);style.textContent=css;

  // ---------- DOM ----------
  const hotbar=el('div','',document.body);hotbar.id='invHotbar';
  const heldName=el('div','',hotbar);heldName.id='invHeldName';heldName.setAttribute('aria-live','polite');
  const row=el('div','inv-row',hotbar);row.setAttribute('role','toolbar');row.setAttribute('aria-label','Barre d’accès rapide');
  const toasts=el('div','',document.body);toasts.id='invToasts';

  const slotUI=[];                                   // uniquement la hotbar (0..HB-1) : le sac est dans le plateau 3D
  function makeSlot(i,parent){
    const b=el('button','inv-slot empty',parent);b.type='button';b.dataset.i=i;
    const img=el('span','inv-img',b);
    const key=el('span','inv-key',b);key.textContent=String(i+1);
    const cnt=el('span','inv-count',b);
    b.addEventListener('pointerdown',e=>onDown(e,i));
    b.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();activate(i);if(e.key==='Enter')equipAction(i);}});
    b.addEventListener('contextmenu',e=>e.preventDefault());
    slotUI[i]={root:b,img,cnt};
  }
  for(let i=0;i<HB;i++)makeSlot(i,row);

  const overlay=el('div','',document.body);overlay.id='invBoard';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-label','Inventaire');
  const stage=el('div','inv-stage',overlay);
  const canvas=el('canvas','',stage);
  const lay=el('div','inv-lay',stage);
  const loadMsg=el('div','inv-load',stage);loadMsg.textContent='Montage du plateau…';

  // le jeu ne doit pas réagir aux clics / à la molette faits sur nos éléments
  [hotbar,overlay].forEach(n=>['pointerdown','mousedown','touchstart','click','dblclick','wheel','contextmenu'].forEach(t=>n.addEventListener(t,e=>e.stopPropagation(),{passive:true})));

  // ==========================================================================
  //  3b. Le plateau : vraies pièces Lego sur une grille de tenons
  //      1 tenon = 1 unité ; 1 plate = 0,4 ; x vers la droite, z vers le bas de l'écran (vue de dessus).
  // ==========================================================================
  const BW=37,BD=25,PH=.4;                           // plateau : 37 × 25 tenons (un seul grand plateau, cadre bleu sur tout le pourtour)
  // floor : plaques de base (gris foncé) ; edge / edgeTop : cadres bleus (plates, puis tiles lisses par-dessus) ; mid : tiles d'accent (ancien « floor »)
  const COL={floor:0x4B4F55,mid:0x6074A1,edge:0x1E5AA8,edgeTop:0x3A82E0,panel:0x0A3463,tray:0x05131D,slot:0x6074A1,slotEmpty:0x1B3158,slotDim:0x12203B,slotDrag:0x0A2A55,
    light:0x9FC3E9,white:0xF2F3F2,red:0xC91A09,yellow:0xF2CD37,green:0x237841,grey:0x6C6E68,orange:0xFE8A18,ink:'#0A3463'};
  const tint=(n,c)=>{n.style.color=c;n.style.textShadow=c===COL.ink?'none':'';};   // encre sombre sur tuile claire : sans contour ; sinon contour du jeu
  const lighten=(c,t)=>{const f=v=>Math.round(v+(255-v)*t);return(f(c>>16&255)<<16)|(f(c>>8&255)<<8)|f(c&255);};

  // Références LDraw officielles. a × b = empreinte en tenons (a ≥ b, grand côté sur x comme dans LDraw).
  const PLATE=[['41539',8,8],['3033',10,6],['3036',8,6],['3958',6,6],['3030',10,4],['3035',8,4],['3032',6,4],['3031',4,4],['3034',8,2],['3795',6,2],['3020',4,2],
    ['3021',3,2],['3022',2,2],['4477',10,1],['3460',8,1],['3666',6,1],['3710',4,1],['3623',3,1],['3023',2,1],['3024',1,1]]
    .map(([f,a,b])=>({f,a,b,round:false,stud:true}));
  const TILE=[['69729',6,2],['87079',4,2],['26603',3,2],['3068b',2,2],['4162',8,1],['6636',6,1],['2431',4,1],['63864',3,1],['3069b',2,1],['3070b',1,1]]
    .map(([f,a,b])=>({f,a,b,round:false,stud:false}));
  const R_PLATE_1=({f:'15570',a:1,b:1,round:true,stud:true}),R_PLATE_2=({f:'4032',a:2,b:2,round:true,stud:true});
  const R_TILE_1=({f:'98138',a:1,b:1,round:true,stud:false}),R_TILE_2=({f:'14769',a:2,b:2,round:true,stud:false});
  const PL=(a,b)=>PLATE.find(p=>p.a===Math.max(a,b)&&p.b===Math.min(a,b));
  const TI=(a,b)=>TILE.find(p=>p.a===Math.max(a,b)&&p.b===Math.min(a,b));
  const pick=(list,files)=>files.map(f=>list.find(p=>p.f===f)).filter(Boolean);
  const S_FLOOR=pick(PLATE,['3033','3036','3035','3032','3031','3034','3795','3020','3022','4477','3460','3710','3623','3023','3024']);
  const S_PANEL=pick(PLATE,['3036','3035','3032','3031','3021','3034','3795','3020','3022','4477','3460','3666','3710','3623','3023','3024']);
  const S_TRAY=pick(PLATE,['3035','3032','3031','3021','3020','3022','3023','3024']);
  const S_TILE=pick(TILE,['69729','87079','26603','3068b','3069b','3070b']);
  const S_LINE_PL=pick(PLATE,['4477','3460','3666','3710','3623','3023','3024']);   // plates lignes 1×N (cadre)
  const S_LINE_TI=pick(TILE,['4162','6636','2431','63864','3069b','3070b']);       // tiles lisses 1×N (dessus du cadre)

  // Remplit un rectangle avec de grosses pièces, sans trou ni chevauchement. Plusieurs ordres de préférence
  // (et les deux sens de pose) sont essayés ; on garde le pavage qui utilise le moins de pièces.
  function tileOnce(rect,set,vert,skip){
    const{x,z,w,d}=rect,occ=new Uint8Array(w*d),out=[];
    if(skip)for(const r of skip)for(let j=0;j<r.d;j++)for(let i=0;i<r.w;i++){const xx=r.x+i-x,zz=r.z+j-z;if(xx>=0&&xx<w&&zz>=0&&zz<d)occ[zz*w+xx]=1;}   // zones déjà occupées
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
  function tiler(rect,set,skip){
    let best=null;
    const tries=Math.min(6,set.length);
    for(let k=0;k<tries;k++){
      const order=[set[k]].concat(set.filter((_,i)=>i!==k));
      for(const vert of[false,true]){
        const r=tileOnce(rect,order,vert,skip);
        if(!best||r.length<best.length)best=r;
      }
    }
    return best;
  }

  // Plan du menu (données pures). lvl = hauteur du dessus de la pièce, en plates.
  function layoutBoard(){
    const pls=[],elems=[],labels=[];
    // Le contenu est dessiné avec les coordonnées du plan d'origine puis recalé (sx / sz) pour toucher directement le cadre :
    // plus aucune marge de sol entre le cadre et les éléments. Bloc de gauche : décalé de 1 tenon ; bloc de droite : de 2 (écart central = 2 tenons).
    const sx=x=>x<22?x-1:x-2,sz=z=>z-1;
    const putAbs=(def,x,z,w,d,lvl,color,e,dyn)=>{const p={def,x,z,w,d,lvl,color,dyn:!!dyn,obj:null};pls.push(p);if(e)e.parts.push(p);return p;};
    const fillAbs=(rect,set,lvl,color,e,dyn,skip)=>tiler(rect,set,skip).forEach(t=>putAbs(t.def,t.x,t.z,t.w,t.d,lvl,color,e,dyn));
    const put=(def,x,z,w,d,lvl,color,e,dyn)=>putAbs(def,sx(x),sz(z),w,d,lvl,color,e,dyn);
    const fill=(rect,set,lvl,color,e,dyn,skip)=>fillAbs({x:sx(rect.x),z:sz(rect.z),w:rect.w,d:rect.d},set,lvl,color,e,dyn,skip&&skip.map(r=>({x:sx(r.x),z:sz(r.z),w:r.w,d:r.d})));
    const mk=(kind,rect,lvl,extra)=>{const r={x:sx(rect.x),z:sz(rect.z),w:rect.w,d:rect.d,abs:true};const e=Object.assign({kind,rect:r,top:lvl*PH,parts:[],cur:-1},extra);elems.push(e);return e;};
    const lab=(key,text,rect,lvl,size,cls)=>labels.push({key,text,rect:rect.abs?rect:{x:sx(rect.x),z:sz(rect.z),w:rect.w,d:rect.d},top:lvl*PH,size,cls:cls||''});   // rect.abs : rectangle d'un élément mk(), déjà recalé

    // Niveau 1 : plaques de base gris foncé sur tout le plateau (plus de grandes plaques posées par-dessus).
    // Niveau 2 : UN SEUL cadre bleu en plates lignes 1×N sur tout le pourtour du plateau ; niveau 3 : tiles lisses 1×N par-dessus.
    // Les joints se croisent aux angles (plates : haut/bas entiers ; tiles : côtés entiers) comme sur une vraie construction.
    // Les éléments du menu posent directement sur les plaques de base (niveaux 2 et 3).
    fillAbs({x:0,z:0,w:BW,d:BD},S_FLOOR,1,COL.floor);
    const frame=(x,z,w,d)=>{
      const top={x,z,w,d:1},bot={x,z:z+d-1,w,d:1},lft={x,z:z+1,w:1,d:d-2},rgt={x:x+w-1,z:z+1,w:1,d:d-2};
      [top,bot,lft,rgt].forEach((r,k)=>{if(k<2||r.d>0)fillAbs(r,S_LINE_PL,2,COL.edge);});               // plates : haut et bas entiers
      const topT={x:x+1,z,w:w-2,d:1},botT={x:x+1,z:z+d-1,w:w-2,d:1},lftT={x,z,w:1,d},rgtT={x:x+w-1,z,w:1,d};
      [topT,botT,lftT,rgtT].forEach(r=>fillAbs(r,S_LINE_TI,3,COL.edgeTop));                              // tiles : côtés entiers
    };
    frame(0,0,BW,BD);

    // ----- partie gauche : titre, compteur, onglets, bac de cases -----
    put(TI(6,2),2,2,6,2,2,COL.light);put(TI(6,2),8,2,6,2,2,COL.light);lab('title','INVENTAIRE',{x:2,z:2,w:12,d:2},2,1.35,'hd');
    put(TI(4,2),16,2,4,2,2,COL.mid);lab('cap','',{x:16,z:2,w:4,d:2},2,.95);
    [['all','Tout'],['build','Constructions'],['part','Pièces']].forEach(([id,text],k)=>{
      const x=2+k*6,e=mk('tab',{x,z:5,w:6,d:2},3,{id});
      put(TI(6,2),x,5,6,2,2,COL.panel,e);put(TI(6,2),x,5,6,2,3,COL.mid,e,true);
      lab('tab_'+id,text,{x,z:5,w:6,d:2},3,.6,'hd');
    });
    // Sous chaque case : une tuile lisse (sans tenons), pour que les tenons ne dépassent pas de la case quand elle s'enfonce ; le reste du bac garde ses tenons.
    const slotRects=Array.from({length:SIZE-HB},(_,k)=>({x:3+(k%6)*3,z:9+Math.floor(k/6)*3,w:2,d:2}));
    fill({x:2,z:8,w:19,d:16},S_TRAY,2,COL.tray,null,false,slotRects);
    slotRects.forEach(r=>put(TI(2,2),r.x,r.z,2,2,2,COL.tray));
    for(let k=0;k<SIZE-HB;k++){
      const x=3+(k%6)*3,z=9+Math.floor(k/6)*3,e=mk('slot',{x,z,w:2,d:2},3,{i:HB+k,k});
      put(TI(2,2),x,z,2,2,3,COL.slotEmpty,e,true);
    }

    // ----- partie droite : fiche de l'objet -----
    const bSort=mk('btn',{x:24,z:2,w:4,d:2},3,{id:'sort'});
    put(TI(4,2),24,2,4,2,2,COL.panel,bSort);put(TI(4,2),24,2,4,2,3,COL.yellow,bSort,true);lab('sort','Trier',bSort.rect,3,1,'hd');
    put(TI(4,2),29,2,4,2,2,COL.mid);lab('qty','',{x:29,z:2,w:4,d:2},2,1);
    const bClose=mk('btn',{x:36,z:2,w:2,d:2},3,{id:'close'});
    put(R_TILE_2,36,2,2,2,2,COL.panel,bClose);put(R_TILE_2,36,2,2,2,3,COL.red,bClose,true);lab('close','✕',bClose.rect,3,1.2);

    put(PL(6,6),24,5,6,6,2,COL.panel);
    for(let q=0;q<3;q++)put(TI(6,2),24,5+q*2,6,2,3,COL.light);
    lab('dicon','',{x:24.4,z:5.4,w:5.2,d:5.2},3,1,'inv-i');
    fill({x:30,z:5,w:8,d:6},S_TILE,2,COL.tray);
    lab('name','',{x:30.3,z:5.2,w:7.4,d:3},2,.8,'wrap hd');
    lab('rar','',{x:30.3,z:8.2,w:7.4,d:1.2},2,.58,'left');
    lab('type','',{x:30.3,z:9.4,w:7.4,d:1.6},2,.5,'wrap left top');
    fill({x:24,z:12,w:14,d:7},S_TILE,2,COL.light);
    lab('desc','',{x:24.4,z:12.3,w:13.2,d:6.4},2,.52,'wrap left top');

    const bEquip=mk('btn',{x:24,z:20,w:8,d:2},3,{id:'equip'});
    put(TI(4,2),24,20,4,2,2,COL.panel,bEquip);put(TI(4,2),28,20,4,2,2,COL.panel,bEquip);
    put(TI(4,2),24,20,4,2,3,COL.green,bEquip,true);put(TI(4,2),28,20,4,2,3,COL.green,bEquip,true);lab('equip','',bEquip.rect,3,.85,'hd');
    const bDrop=mk('btn',{x:33,z:20,w:4,d:2},3,{id:'drop'});
    put(TI(4,2),33,20,4,2,2,COL.panel,bDrop);put(TI(4,2),33,20,4,2,3,COL.red,bDrop,true);lab('drop','Jeter',bDrop.rect,3,.8,'hd');

    // frise décorative de plates rondes (à l'intérieur du cadre : x 24 → 37)
    const deco=[COL.yellow,COL.red,COL.white,COL.green,COL.light];
    for(let i=0;i<14;i++){put(R_PLATE_1,24+i,23,1,1,2,deco[i%5]);put(R_TILE_1,24+i,24,1,1,2,deco[(i+2)%5]);}
    return{pls,elems,labels};
  }
  const LAY=layoutBoard();

  // ---------- caméra (presque verticale : un léger angle laisse voir le relief des plaques) ----------
  const TILT=.5,tmpV=HAS3D?new THREE.Vector3():null;
  let camInv=null;
  function makeCam(){
    const c=new THREE.OrthographicCamera(-1,1,1,-1,1,200);
    c.position.set(0,90*Math.cos(TILT),90*Math.sin(TILT));c.up.set(0,1,0);c.lookAt(0,0,0);c.updateMatrixWorld(true);
    camInv=new THREE.Matrix4();if(camInv.invert)camInv.copy(c.matrixWorld).invert();else camInv.getInverse(c.matrixWorld);
    let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
    for(let i=0;i<8;i++){
      tmpV.set(i&1?BW/2:-BW/2,i&2?2.4:0,i&4?BD/2:-BD/2).applyMatrix4(camInv);
      x0=Math.min(x0,tmpV.x);x1=Math.max(x1,tmpV.x);y0=Math.min(y0,tmpV.y);y1=Math.max(y1,tmpV.y);
    }
    const pad=.6;c.left=x0-pad;c.right=x1+pad;c.top=y1+pad;c.bottom=y0-pad;c.updateProjectionMatrix();
    return c;
  }
  const CAM=HAS3D?makeCam():null;
  const camAspect=CAM?(CAM.right-CAM.left)/(CAM.top-CAM.bottom):BW/BD;
  // rectangle du plateau (tenons) → pourcentages du canvas
  function project(rect,y){
    const pt=(px,pz)=>{tmpV.set(px-BW/2,y,pz-BD/2).applyMatrix4(camInv);return[(tmpV.x-CAM.left)/(CAM.right-CAM.left)*100,(CAM.top-tmpV.y)/(CAM.top-CAM.bottom)*100];};
    const a=pt(rect.x,rect.z),b=pt(rect.x+rect.w,rect.z+rect.d);
    return{l:Math.min(a[0],b[0]),t:Math.min(a[1],b[1]),w:Math.abs(b[0]-a[0]),h:Math.abs(b[1]-a[1])};
  }
  function place(n,rect,y){const p=project(rect,y);n.style.left=p.l+'%';n.style.top=p.t+'%';n.style.width=p.w+'%';n.style.height=p.h+'%';}

  // ---------- étiquettes imprimées sur les tiles (HTML par-dessus le rendu 3D) ----------
  const L={},slotIcon=[];
  if(CAM){
    LAY.labels.forEach(l=>{
      const n=el('div',(l.cls.indexOf('inv-i')>=0?'':'inv-t ')+l.cls,lay);
      n.style.setProperty('--fs',l.size);if(l.text)n.textContent=l.text;place(n,l.rect,l.top);L[l.key]=n;
    });
    LAY.elems.filter(e=>e.kind==='slot').forEach(e=>{
      const ic=el('div','inv-i',lay);place(ic,{x:e.rect.x-.1,z:e.rect.z-.1,w:2.2,d:2.2},e.top);   // l'objet déborde un peu de sa tuile (2,2 tenons pour 2)
      const n=el('div','inv-n',lay);place(n,e.rect,e.top);
      slotIcon[e.i]={ic,n,url:'',txt:''};
    });
    LAY.elems.forEach(e=>{e.nodes=e.kind==='slot'?[slotIcon[e.i].ic,slotIcon[e.i].n]:[L[e.kind==='tab'?'tab_'+e.id:e.id]].filter(Boolean);e.dip=0;e.dv=0;e.dt=0;});
  }

  // ---------- pièces : vrai LDraw, sinon pièce de secours aux mêmes dimensions ----------
  const protoCache=new Map();
  function fallbackPart(def){
    const g=new THREE.Group(),mat=boardMat(0xffffff);
    const add=(geo,x,y,z)=>{const m=new THREE.Mesh(geo,mat);m.position.set(x,y,z);g.add(m);};
    if(def.round){
      add(new THREE.CylinderGeometry(def.a/2-.02,def.a/2-.02,PH,32),0,-PH/2,0);
      if(def.stud)add(new THREE.CylinderGeometry(.3,.3,.2,16),0,.1,0);
    }else{
      add(new THREE.BoxGeometry(def.a-.02,PH,def.b-.02),0,-PH/2,0);
      if(def.stud){const sg=new THREE.CylinderGeometry(.3,.3,.2,16);
        for(let i=0;i<def.a;i++)for(let j=0;j<def.b;j++)add(sg,i-(def.a-1)/2,.1,j-(def.b-1)/2);}
    }
    g.userData.fallback=true;return g;
  }
  function partProto(def){
    if(protoCache.has(def.f))return protoCache.get(def.f);
    const p=(async()=>{
      if(typeof LDRAW_SCALE==='number'&&LDRAW_SCALE>0){
        const w=await loadLDraw(def.f+'.dat',CFG.partDirs);
        if(w){const g=new THREE.Group(),c=w.clone(true);c.scale.setScalar(1/(20*LDRAW_SCALE));g.add(c);return g;}   // 20 LDU = 1 tenon
      }
      return fallbackPart(def);
    })();
    protoCache.set(def.f,p);return p;
  }
  // Rendu du plateau : plastique satiné SANS vernis. Le vernis des icônes reflète le ciel ; sur de grandes surfaces plates
  // vues de dessus il laiterait les couleurs sombres (effet « voile »). Réglages : BOARD_LIGHT.
  // Les traits de contour des modèles LDraw (lignes de 1 px) sont masqués : sur le plateau ils crénelaient les tenons.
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
      else if(n.isLine||n.isLineSegments||n.isPoints)n.visible=false;
    });
  }

  let B=null,boardBuilding=null,boardTries=0;       // B : {root, cam, hits, elems}
  const bscene=HAS3D?new THREE.Scene():null;
  if(bscene){
    bscene.environment=scene.environment;
    bscene.add(new THREE.HemisphereLight(0xffffff,0x8899aa,BOARD_LIGHT.hemi));
    const sun=new THREE.DirectionalLight(0xfff4e0,BOARD_LIGHT.sun);sun.position.set(-1.6,3,1.8);bscene.add(sun);
  }
  async function buildBoard(){
    const defs=Array.from(new Set(LAY.pls.map(p=>p.def)));
    const protos=new Map();
    await Promise.all(defs.map(async d=>protos.set(d,await partProto(d))));
    const root=new THREE.Group();let fb=0;
    for(const p of LAY.pls){
      const proto=protos.get(p.def);if(!proto)continue;
      if(proto.userData.fallback)fb++;
      const o=proto.clone(true),turn=!p.def.round&&p.def.a!==p.def.b&&p.w!==p.def.a;   // grand côté de la pièce sur x, sauf si l'emplacement est tourné
      o.position.set(p.x+p.w/2-BW/2,p.lvl*PH,p.z+p.d/2-BD/2);
      if(turn)o.rotation.y=Math.PI/2;
      paintObj(o,p.color);p.obj=o;root.add(o);
    }
    root.traverse(n=>{n.frustumCulled=false;});
    const hits=LAY.elems.slice().sort((a,b)=>b.top-a.top);
    hits.forEach(e=>{e.world={x0:e.rect.x-BW/2,x1:e.rect.x+e.rect.w-BW/2,z0:e.rect.z-BD/2,z1:e.rect.z+e.rect.d-BD/2};e.cur=-1;});
    return{root,cam:CAM,hits,elems:LAY.elems,fallbacks:fb};
  }
  function ensureBoard(){
    if(!HAS3D)return Promise.resolve(null);
    // si le chargeur de pièces n'était pas encore prêt (pièces de secours), on retente à l'ouverture suivante
    if(B&&B.fallbacks&&boardTries<3){bscene.remove(B.root);B=null;}
    if(B)return Promise.resolve(B);
    if(boardBuilding)return boardBuilding;
    boardTries++;
    boardBuilding=buildBoard().then(b=>{B=b;bscene.add(b.root);stage.classList.add('ready');return b;})
      .catch(e=>{console.warn('[Inventaire] plateau impossible :',e);return null;})
      .finally(()=>{boardBuilding=null;});
    return boardBuilding;
  }

  // ---------- rendu du plateau → canvas 2D (même méthode que les icônes) ----------
  let bk=null,bkF=null,rafId=0,animRaf=0;
  function boardKit(fast){
    const{w,h,rw,rh}=stagePx;
    if(fast){   // pendant une animation : image 0,62× sans suréchantillonnage ni anticrénelage (la dernière image est refaite en pleine qualité)
      const fw=Math.max(2,Math.round(w*.62)),fh=Math.max(2,Math.round(h*.62));
      if(bkF&&bkF.rw===fw&&bkF.rh===fh&&bkF.w===w&&bkF.h===h)return bkF;
      if(bkF)bkF.rt.dispose();
      const rt=new THREE.WebGLRenderTarget(fw,fh,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
      const big=document.createElement('canvas');big.width=fw;big.height=fh;const bg=big.getContext('2d');
      bkF={w,h,rw:fw,rh:fh,rt,big,bg,g:canvas.getContext('2d'),img:bg.createImageData(fw,fh),buf:new Uint8Array(fw*fh*4),hold:new THREE.Color()};
      return bkF;
    }
    if(bk&&bk.rw===rw&&bk.rh===rh&&bk.w===w&&bk.h===h)return bk;
    if(bk)bk.rt.dispose();
    let rt;
    try{rt=new THREE.WebGLRenderTarget(rw,rh,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat,samples:4});}
    catch(_){rt=new THREE.WebGLRenderTarget(rw,rh,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});}
    canvas.width=w;canvas.height=h;
    const big=document.createElement('canvas');big.width=rw;big.height=rh;
    const bg=big.getContext('2d');
    bk={w,h,rw,rh,rt,big,bg,g:canvas.getContext('2d'),img:bg.createImageData(rw,rh),buf:new Uint8Array(rw*rh*4),hold:new THREE.Color()};
    return bk;
  }
  let stagePx={w:0,h:0,rw:0,rh:0};
  function needRender(){if(!open||!B||rafId||animRaf)return;   // pendant une animation, c'est elle qui redessine
    rafId=requestAnimationFrame(()=>{rafId=0;renderBoard();});}
  function renderBoard(fast){
    if(!open||!B||!stagePx.w)return;
    if(fast&&!(bk&&bk.w===stagePx.w&&bk.h===stagePx.h))fast=false;   // pas d'image rapide avant la première image complète
    const k=boardKit(!!fast);
    const prevT=renderer.getRenderTarget(),prevA=renderer.getClearAlpha();renderer.getClearColor(k.hold);
    try{
      renderer.setRenderTarget(k.rt);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(bscene,B.cam);
      renderer.readRenderTargetPixels(k.rt,0,0,k.rw,k.rh,k.buf);
      const d=k.buf,o=k.img.data,W4=k.rw*4;
      for(let y=0;y<k.rh;y++){const a=(k.rh-1-y)*W4,b=y*W4;
        for(let x=0;x<W4;x+=4){o[b+x]=toSRGB[d[a+x]];o[b+x+1]=toSRGB[d[a+x+1]];o[b+x+2]=toSRGB[d[a+x+2]];o[b+x+3]=d[a+x+3];}}
      k.bg.putImageData(k.img,0,0);
      k.g.clearRect(0,0,k.w,k.h);k.g.imageSmoothingEnabled=true;k.g.imageSmoothingQuality='high';k.g.drawImage(k.big,0,0,k.w,k.h);
    }catch(e){console.warn('[Inventaire] rendu du plateau impossible :',e&&e.message||e);}
    finally{renderer.setRenderTarget(prevT);renderer.setClearColor(k.hold,prevA);}
  }
  function fitStage(){
    const aw=Math.max(320,innerWidth-24),ah=Math.max(240,innerHeight-24-112);
    let w=Math.min(1320,aw,ah*camAspect);w=Math.max(w,640);
    const h=w/camAspect,pr=Math.min(window.devicePixelRatio||1,2);
    stage.style.width=w+'px';stage.style.height=h+'px';
    stage.style.setProperty('--st',(w/(CAM.right-CAM.left))+'px');
    let dw=Math.round(w*pr),dh=Math.round(h*pr);
    if(dw*dh>2.6e6){const f=Math.sqrt(2.6e6/(dw*dh));dw=Math.round(dw*f);dh=Math.round(dh*f);}
    const ss=Math.max(1,Math.min(2,Math.sqrt(4.2e6/(dw*dh))));       // sur-échantillonnage (anticrénelage)
    stagePx={w:dw,h:dh,rw:Math.round(dw*ss),rh:Math.round(dh*ss)};
    needRender();
  }
  addEventListener('resize',()=>{if(open&&B)fitStage();});

  // ---------- état visuel : chaque pièce « dynamique » change de teinte (même couleur, plus claire au survol) ----------
  let hover=null,pressed=null,boardDrop=-1;
  const state=(e,c)=>pressed===e?lighten(c,.46):hover===e?lighten(c,.28):c;
  const piecesInfo=new Map();
  function setColor(e,c){
    if(e.cur===c)return;e.cur=c;
    for(const p of e.parts)if(p.dyn&&p.obj)paintObj(p.obj,c);
    return true;
  }
  // ---------- « juice » : les tuiles s'enfoncent au clic et remontent avec un petit rebond ----------
  // Chaque élément a un enfoncement dip (0 = repos, 1 = enfoncé) piloté par un ressort amorti (léger dépassement à la remontée).
  // La tuile 3D descend réellement ; l'étiquette, l'icône et le compteur (HTML) descendent et se compriment avec elle.
  const REDUCED=!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
  const DIP_DEPTH=.32,DIP_K=900,DIP_C=34,SIN_TILT=Math.sin(TILT),animSet=new Set();
  let animLast=0;
  function applyDip(e){
    const d=Math.abs(e.dip)<.001?0:e.dip;
    for(const p of e.parts)if(p.dyn&&p.obj)p.obj.position.y=p.lvl*PH-d*DIP_DEPTH;
    if(!e.nodes)return;
    const st=parseFloat(stage.style.getPropertyValue('--st'))||30,px=d*DIP_DEPTH*SIN_TILT*st;
    for(const n of e.nodes){n.style.translate=d?'0 '+px.toFixed(2)+'px':'';n.style.scale=d?String((1-.07*d).toFixed(4)):'';}
  }
  function animTick(now){
    animRaf=0;
    const dt=Math.min(.034,Math.max(.001,(now-animLast)/1000));animLast=now;
    for(const e of Array.from(animSet)){
      e.dv+=(-DIP_K*(e.dip-e.dt)-DIP_C*e.dv)*dt;e.dip+=e.dv*dt;
      if(Math.abs(e.dip-e.dt)<.004&&Math.abs(e.dv)<.05){e.dip=e.dt;e.dv=0;animSet.delete(e);}
      applyDip(e);
    }
    if(animSet.size){renderBoard(true);animRaf=requestAnimationFrame(animTick);}
    else renderBoard(false);   // dernière image : pleine qualité
  }
  function syncDip(){
    let go=false;
    for(const e of(B?B.elems:LAY.elems)){
      e.dt=pressed===e?1:0;
      if(e.dt===e.dip&&!e.dv)continue;
      if(!open||REDUCED||!B){e.dip=e.dt;e.dv=0;animSet.delete(e);applyDip(e);continue;}
      animSet.add(e);go=true;
    }
    if(go&&!animRaf){animLast=performance.now();animRaf=requestAnimationFrame(animTick);}
  }
  function shake(e){   // bouton désactivé : petit refus
    if(REDUCED||!e.nodes)return;
    e.nodes.forEach(n=>{if(n.animate)n.animate([{translate:'0 0'},{translate:'-5px 0'},{translate:'5px 0'},{translate:'-3px 0'},{translate:'0 0'}],{duration:230,easing:'ease-out'});});
  }
  let lastInsp=null;
  function refreshBoard(){
    if(!CAM)return;
    const s=slots[inspected],d=s&&def(s.id),held=inspected===sel;
    const filled=slots.slice(HB).filter(Boolean).length;
    L.cap.textContent=filled+' / '+CFG.backpackSize;tint(L.title,COL.ink);
    L.qty.textContent=s?'×'+s.n:'';
    // fiche de l'objet
    L.name.textContent=d?d.name:'Aucun objet';tint(L.name,d?RAR[d.rarity].color:'rgba(255,255,255,.6)');
    L.rar.textContent=d?RAR[d.rarity].name:'';tint(L.rar,d?RAR[d.rarity].color:'');
    const np=d&&piecesInfo.get(d.id);
    L.type.textContent=d?d.typeLabel+(np?' · '+np+' pièce'+(np>1?'s':''):''):'';
    L.desc.textContent=d&&d.description?d.description:'';tint(L.desc,COL.ink);
    const u=d&&iconUrls.get(d.id);L.dicon.style.backgroundImage=u?'url(\"'+u+'\")':'';
    const iid=d?d.id:null;
    if(iid!==lastInsp){lastInsp=iid;if(open&&!REDUCED&&L.dicon.animate)L.dicon.animate([{scale:.7,opacity:.25},{scale:1.1,opacity:1,offset:.6},{scale:1}],{duration:300,easing:'cubic-bezier(.2,.7,.3,1)'});}
    if(d&&d.type==='assembly'&&!piecesInfo.has(d.id)){
      piecesInfo.set(d.id,0);
      Catalog.loadData(d).then(j=>{piecesInfo.set(d.id,j.specs.length);refreshBoard();}).catch(()=>{});
    }
    L.equip.textContent=!d?'Mettre en main':held?'En main':inspected<HB?'Prendre en main':'Mettre en main';
    L.drop.textContent=dropArmed?'Confirmer ?':'Jeter';L.drop.style.setProperty('--fs',dropArmed?.55:.8);
    // cases du sac
    for(const e of B?B.elems:LAY.elems){
      let c,txt=null;
      if(e.kind==='slot'){
        const t=slots[e.i],dd=t&&def(t.id),I=slotIcon[e.i];
        if(drag&&drag.active&&drag.i===e.i)c=COL.slotDrag;
        else if(boardDrop===e.i)c=COL.yellow;
        else if(!dd)c=state(e,COL.slotEmpty);
        else c=state(e,open&&e.i===inspected?COL.light:(filter!=='all'&&dd.category!==filter?COL.slotDim:COL.slot));
        const url=dd?(iconUrls.get(dd.id)||''):'',cnt=t&&t.n>1?String(t.n):'';
        if(I.url!==url){I.url=url;I.ic.style.backgroundImage=url?'url(\"'+url+'\")':'';}
        if(I.txt!==cnt){I.txt=cnt;I.n.textContent=cnt;}
        I.ic.style.opacity=dd&&filter!=='all'&&dd.category!==filter?.35:1;
      }else if(e.kind==='tab'){
        const on=filter===e.id;c=state(e,on?COL.light:COL.mid);
        tint(L['tab_'+e.id],on?COL.ink:'#fff');
      }else{
        const off=(e.id==='equip'&&(!d||held))||(e.id==='drop'&&!d);
        const base={sort:COL.yellow,close:COL.red,equip:COL.green,drop:dropArmed?COL.orange:COL.red}[e.id];
        c=off?COL.grey:state(e,base);
        e.disabled=off;
        tint(L[e.id],(e.id==='sort'||(e.id==='drop'&&dropArmed))?COL.ink:(off?'rgba(255,255,255,.65)':'#fff'));
      }
      if(B)setColor(e,c);
    }
    stage.style.cursor=hover&&!hover.disabled?'pointer':'default';
    syncDip();
    needRender();
  }
  let rq=false;
  function queueRefresh(){if(rq)return;rq=true;Promise.resolve().then(()=>{rq=false;refreshBoard();});}

  // ---------- souris sur le plateau ----------
  const rc=HAS3D?new THREE.Raycaster():null,ndc=HAS3D?new THREE.Vector2():null;
  function hitAt(cx,cy){
    if(!B)return null;
    const r=canvas.getBoundingClientRect();
    if(!r.width||cx<r.left||cx>r.right||cy<r.top||cy>r.bottom)return null;
    ndc.set((cx-r.left)/r.width*2-1,-((cy-r.top)/r.height*2-1));
    rc.setFromCamera(ndc,B.cam);
    const o=rc.ray.origin,dv=rc.ray.direction;
    for(const e of B.hits){
      const t=(e.top-o.y)/dv.y,px=o.x+dv.x*t,pz=o.z+dv.z*t,w=e.world;
      if(px>=w.x0&&px<=w.x1&&pz>=w.z0&&pz<=w.z1)return e;
    }
    return null;
  }
  canvas.addEventListener('pointermove',e=>{const h=hitAt(e.clientX,e.clientY);if(h!==hover){hover=h;refreshBoard();}});
  canvas.addEventListener('pointerleave',()=>{if(hover){hover=null;refreshBoard();}});
  canvas.addEventListener('contextmenu',e=>e.preventDefault());
  canvas.addEventListener('pointerdown',e=>{
    if(e.pointerType==='mouse'&&e.button!==0)return;
    const h=hitAt(e.clientX,e.clientY);if(!h)return;
    hover=h;
    if(h.kind==='slot'){pressed=h;onDown(e,h.i);refreshBoard();return;}
    if(h.disabled){shake(h);return;}
    pressed=h;refreshBoard();
    const up=ev=>{
      removeEventListener('pointerup',up);removeEventListener('pointercancel',up);
      const p=pressed,at=hitAt(ev.clientX,ev.clientY);pressed=null;
      if(p&&at===p&&ev.type==='pointerup')runButton(p);
      hover=at;refreshBoard();
    };
    addEventListener('pointerup',up);addEventListener('pointercancel',up);
  });
  function runButton(e){
    if(e.kind==='tab'){filter=e.id;paintAll();return;}
    if(e.id==='sort')sortBackpack();
    else if(e.id==='close')closePanel();
    else if(e.id==='equip')equipAction(inspected);
    else if(e.id==='drop')dropAction();
  }
  let dropArmed=0;
  function disarm(){clearTimeout(dropArmed);dropArmed=0;}
  function dropAction(){
    const s=slots[inspected];if(!s)return;
    if(!dropArmed){dropArmed=setTimeout(()=>{disarm();refreshBoard();},2600);refreshBoard();return;}
    disarm();const d=def(s.id);removeAt(inspected,s.n);toast('Jeté : '+(d?d.name:s.id),d);
  }

  // ---------- affichage de la hotbar ----------
  const repaintId=id=>{for(let i=0;i<SIZE;i++)if(slots[i]&&slots[i].id===id)paint(i);if(open)refreshBoard();flushToasts(id);};
  function paint(i){
    const s=slots[i],d=s&&def(s.id);
    if(i>=HB){if(d&&!iconUrls.get(d.id))requestIcon(d);queueRefresh();return;}
    const U=slotUI[i];
    U.root.classList.toggle('empty',!d);
    U.root.classList.toggle('sel',i===sel);
    U.root.classList.toggle('insp',open&&i===inspected);
    U.root.classList.toggle('dim',!!d&&filter!=='all'&&d.category!==filter);
    U.cnt.textContent=s&&s.n>1?String(s.n):'';
    U.root.setAttribute('aria-label',d?d.name+(s.n>1?' ×'+s.n:'')+' (case '+(i+1)+')':'Case vide');
    U.root.title=d?d.name:'';
    if(d){const u=iconUrls.get(d.id);U.img.style.backgroundImage=u?'url(\"'+u+'\")':'';U.root.classList.toggle('loading',!u);if(!u)requestIcon(d);}
    else{U.img.style.backgroundImage='';U.root.classList.remove('loading');}
  }
  function paintAll(){for(let i=0;i<SIZE;i++)paint(i);refreshBoard();}
  function renderDetail(){disarm();refreshBoard();}

  // ---------- sélection, ouverture ----------
  let nameTimer=0;
  function flashName(){
    const s=slots[sel],d=s&&def(s.id);
    clearTimeout(nameTimer);
    if(!d){heldName.classList.remove('show');return;}
    heldName.textContent=d.name;heldName.style.color=RAR[d.rarity].color;heldName.classList.add('show');
    nameTimer=setTimeout(()=>heldName.classList.remove('show'),1800);
  }
  function select(i,quiet){
    i=clamp(i|0,0,HB-1);
    const was=sel;sel=i;
    if(open)inspected=i;
    paint(was);paint(i);
    if(open)renderDetail();
    equipVisual();if(!quiet)flashName();scheduleSave();
  }
  function activate(i){
    inspected=i;
    if(i<HB&&i!==sel){select(i);return;}
    for(let k=0;k<HB;k++)slotUI[k].root.classList.toggle('insp',open&&k===inspected);
    renderDetail();
  }
  function equipAction(i){
    if(!slots[i])return;
    if(i<HB){select(i);return;}
    move(i,sel);                                     // échange avec la case de la hotbar actuellement en main
    inspected=sel;renderDetail();flashName();
  }

  // ---------- souris : jamais verrouillée au centre quand un menu est ouvert ----------
  function extraMenuOpen(){
    try{if(typeof CFG.isMenuOpen==='function'&&CFG.isMenuOpen())return true;}catch(_){}
    for(const sel of CFG.menuSelectors||[]){
      const n=document.querySelector(sel);
      if(n&&n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden')return true;
    }
    return false;
  }
  const menuActive=()=>open||extraMenuOpen();
  if(!window.__invPointerLockGuard&&typeof Element.prototype.requestPointerLock==='function'){
    const orig=Element.prototype.requestPointerLock;
    Element.prototype.requestPointerLock=function(){if(menuActive())return Promise.resolve();return orig.apply(this,arguments);};
    window.__invPointerLockGuard=true;
  }
  setInterval(()=>{if(document.pointerLockElement&&menuActive()){try{document.exitPointerLock();}catch(_){}}},120);

  function openPanel(){
    if(open)return;open=true;
    try{if(document.exitPointerLock)document.exitPointerLock();}catch(_){}
    if(!slots[inspected])inspected=sel;
    overlay.classList.add('open');document.body.classList.add('inv-open');
    paintAll();
    stage.classList.toggle('ready',!!B);
    ensureBoard().then(b=>{if(!open||!b)return;stage.classList.add('ready');fitStage();B.elems.forEach(e=>{e.cur=-1;});refreshBoard();});
    emit('inventory:open');
  }
  function closePanel(){
    if(!open)return;open=false;cancelDrag();disarm();hover=pressed=null;
    overlay.classList.remove('open');document.body.classList.remove('inv-open');
    paintAll();emit('inventory:close');
    if(document.activeElement&&overlay.contains(document.activeElement))document.activeElement.blur();
  }
  function toggle(){open?closePanel():openPanel();}
  function close(){closePanel();}

  // ---------- changements de contenu ----------
  function changed(list){
    list.forEach(paint);
    const idNow=slots[sel]?slots[sel].id:null;
    if(idNow!==heldId)equipVisual().then(()=>{if(idNow)flashName();});
    if(open){if(!slots[inspected]&&slots[sel])inspected=inspected<HB?inspected:sel;renderDetail();}
    scheduleSave();emit('inventory:change',{slots:slots.map(s=>s&&{id:s.id,n:s.n})});
  }

  // ---------- glisser-déposer (hotbar HTML + cases du plateau) ----------
  let drag=null,lastTap={i:-1,t:0};
  function onDown(e,i){
    if(e.pointerType==='mouse'&&e.button!==0)return;
    drag={i,x:e.clientX,y:e.clientY,active:false,ghost:null,id:e.pointerId};
    addEventListener('pointermove',onMove);addEventListener('pointerup',onUp);addEventListener('pointercancel',cancelDrag);
  }
  function onMove(e){
    if(!drag||e.pointerId!==drag.id)return;
    if(!drag.active){
      if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<7)return;
      const s=slots[drag.i];if(!s){cancelDrag();return;}
      drag.active=true;
      const g=el('div','inv-ghost',document.body);const u=iconUrls.get(s.id);if(u)g.style.backgroundImage='url(\"'+u+'\")';
      const size=slotUI[drag.i]?slotUI[drag.i].root.offsetWidth:Math.round(parseFloat(stage.style.getPropertyValue('--st'))*2.2)||60;
      g.style.setProperty('--gs',size+'px');drag.ghost=g;
      if(slotUI[drag.i])slotUI[drag.i].root.classList.add('dragging');
      document.body.classList.add('inv-dragging');refreshBoard();
    }
    const w=drag.ghost.offsetWidth;
    drag.ghost.style.transform='translate('+(e.clientX-w/2)+'px,'+(e.clientY-w/2)+'px) scale(1.12) rotate(-4deg)';
    const t=slotAt(e.clientX,e.clientY);
    slotUI.forEach((U,k)=>U.root.classList.toggle('drop',k===t&&k!==drag.i));
    const bd=t>=HB&&t!==drag.i?t:-1;if(bd!==boardDrop){boardDrop=bd;refreshBoard();}
  }
  function slotAt(x,y){
    const n=document.elementFromPoint(x,y),b=n&&n.closest&&n.closest('.inv-slot');
    if(b)return +b.dataset.i;
    if(n===canvas){const h=hitAt(x,y);if(h&&h.kind==='slot')return h.i;}
    return -1;
  }
  function onUp(e){
    if(!drag||e.pointerId!==drag.id)return;
    const d=drag;endDrag();
    if(d.active){const t=slotAt(e.clientX,e.clientY);if(t>=0)move(d.i,t);return;}
    const now=performance.now();
    if(lastTap.i===d.i&&now-lastTap.t<340){lastTap={i:-1,t:0};equipAction(d.i);return;}   // double clic = prendre en main
    lastTap={i:d.i,t:now};activate(d.i);
  }
  function endDrag(){
    if(!drag)return;
    removeEventListener('pointermove',onMove);removeEventListener('pointerup',onUp);removeEventListener('pointercancel',cancelDrag);
    if(drag.ghost)drag.ghost.remove();
    slotUI.forEach(U=>U.root.classList.remove('dragging','drop'));document.body.classList.remove('inv-dragging');
    drag=null;boardDrop=-1;pressed=null;refreshBoard();
  }
  function cancelDrag(){endDrag();}
  addEventListener('blur',cancelDrag);

  // ---------- notifications ----------
  const pendingToasts=new Map();
  function toast(text,d,n){
    const t=el('div','inv-toast',toasts);t.style.setProperty('--rar',d?RAR[d.rarity].color:'#fac80a');
    const i=el('i','',t);const label=el('span','',t);label.textContent=text+(n>1?' ×'+n:'');
    const u=d&&iconUrls.get(d.id);
    if(u)i.style.backgroundImage='url(\"'+u+'\")';
    else if(d){pendingToasts.set(d.id,(pendingToasts.get(d.id)||[]).concat(i));i.style.display='none';requestIcon(d);}
    else i.style.display='none';
    setTimeout(()=>{t.remove();},3000);
    while(toasts.children.length>4)toasts.firstChild.remove();
  }
  function flushToasts(id){
    const list=pendingToasts.get(id);if(!list)return;pendingToasts.delete(id);
    const u=iconUrls.get(id);list.forEach(i=>{if(i.isConnected&&u){i.style.backgroundImage='url(\"'+u+'\")';i.style.display='';}});
  }

  // ==========================================================================
  //  4. Butin, clavier
  // ==========================================================================
  function give(id,n){
    n=n==null?1:n;const d=def(id);
    if(!d){console.warn('[Inventaire] item inconnu :',id);return 0;}
    const left=add(id,n),got=n-left;
    if(got>0)toast('+ '+d.name,d,got);
    if(left>0)toast('Inventaire plein');
    return got;
  }
  function dropLoot(tableId,position){
    const table=Catalog.lootTables[tableId],got=[];
    if(!table)return got;
    // Le butin est toujours posé dans le monde (à l'endroit du décès, ou aux pieds
    // du joueur si la position manque) : jamais crédité directement à l'inventaire.
    const spot=position&&Number.isFinite(position.x)&&Number.isFinite(position.z)?position:
      (typeof pl!=='undefined'?{x:pl.x,y:pl.y,z:pl.z}:null);
    for(const e of table){
      if(!def(e.item)||Math.random()>=e.chance)continue;
      const n=e.min+Math.floor(Math.random()*(e.max-e.min+1));
      if(spot){
        for(let i=0;i<n;i++)spawnWorldDrop(e.item,spot);
        got.push({id:e.item,n});
      }
    }
    if(got.length)emit('inventory:loot',{table:tableId,items:got,dropped:!!spot});
    return got;
  }
  addEventListener('npc:killed',e=>{const d=e.detail||{},t=d.loot||d.type;if(t)dropLoot(t,d);});

  // Objets lâchés : K dépose un véritable modèle dans le monde. E permet
  // ensuite de le ramasser, avec la même définition/catalogue que l'inventaire.
  const worldDrops=[];
  async function spawnWorldDrop(id,worldPosition){
    const item=def(id);if(!item||!HAS3D||typeof pl==='undefined')return false;
    const token={id,item,object:null,ready:false};worldDrops.push(token);
    try{
      const object=await buildObject(item,true);
      if(!object){worldDrops.splice(worldDrops.indexOf(token),1);return false;}
      token.object=object;
      // Le chargeur natif des assemblages (Minikit, etc.) conserve volontairement
      // les coordonnées LDU pour que la prise mécanique en main reste exacte.
      // Un objet déposé dans le monde doit, lui, convertir ces LDU en unités du jeu.
      // Les pièces simples sont déjà mises à l'échelle par loadLDraw : ne pas les
      // réduire une seconde fois.
      if(item.type==='assembly'&&typeof LDRAW_SCALE==='number'&&Number.isFinite(LDRAW_SCALE)){
        object.scale.multiplyScalar(LDRAW_SCALE);
      }
      object.updateMatrixWorld(true);
      const box=new THREE.Box3().setFromObject(object),center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
      // Les pièces isolées ont souvent leur origine sur un tenon, contrairement
      // aux assemblages centrés : normaliser le pivot pour poser chaque item au sol.
      object.position.sub(center);
      const yaw=worldPosition?Math.random()*Math.PI*2:(typeof fig!=='undefined'&&fig.rotation?fig.rotation.y:0);
      if(worldPosition){
        const px=worldPosition.x+(Math.random()-.5)*.8,pz=worldPosition.z+(Math.random()-.5)*.8;
        const floor=typeof ground==='function'?ground(px,worldPosition.y||0,pz):(worldPosition.y||0);
        object.position.add(new THREE.Vector3(px,floor+Math.max(.12,size.y*.5),pz));
      }else{
        const distance=1.35;
        object.position.add(new THREE.Vector3(pl.x+Math.sin(yaw)*distance,pl.y+Math.max(.18,size.y*.5),pl.z+Math.cos(yaw)*distance));
      }
      object.rotation.set(0,yaw,0);
      object.userData=object.userData||{};object.userData.inventoryWorldDrop=true;
      scene.add(object);object.updateMatrixWorld(true);token.ready=true;
      return true;
    }catch(error){worldDrops.splice(worldDrops.indexOf(token),1);console.warn('[Inventaire] Dépôt impossible :',error);return false;}
  }
  if(window.Interactions&&typeof window.Interactions.register==='function'){
    // Nettoyage des dépôts très éloignés : les PNJ tués par des véhicules générés
    // sur la map peuvent laisser des objets partout ; on ne garde que ceux à portée de marche.
    const DROP_DESPAWN=215,_dp=new THREE.Vector3();
    window.Interactions.register({id:'inventory-drop',priority:180,find(ctx){
      let best=null;
      for(let i=worldDrops.length-1;i>=0;i--){
        const d=worldDrops[i];
        if(!d.ready||!d.object||d.object.parent!==scene){worldDrops.splice(i,1);continue;}
        const p=d.object.getWorldPosition(_dp),dist=p.distanceTo(ctx.player);
        if(dist>DROP_DESPAWN){scene.remove(d.object);worldDrops.splice(i,1);continue;}
        if(dist<=3.2&&(!best||dist<best.distance))best={drop:d,distance:dist,label:'Ramasser '+d.item.name};
      }
      return best?[{kind:'inventory-drop',distance:best.distance,label:best.label,run(){
        const got=give(best.drop.id,1);if(got<1)return false;
        if(best.drop.object.parent)best.drop.object.parent.remove(best.drop.object);
        const i=worldDrops.indexOf(best.drop);if(i>=0)worldDrops.splice(i,1);
        return true;
      }}]:[];
    }});
  }
  addEventListener('inventory:drop',e=>{
    const d=e.detail||{};if(d.id)spawnWorldDrop(d.id);
  });

  addEventListener('keydown',e=>{
    if(typing(e.target)||e.ctrlKey||e.metaKey||e.altKey)return;
    if(typeof CFG.isBlocked==='function'&&CFG.isBlocked())return;
    if(e.key==='Escape'&&open){e.stopImmediatePropagation();e.preventDefault();closePanel();return;}
    // K jette un exemplaire de l'item sélectionné (armes comprises), au lieu de
    // donner systématiquement un Minikit comme dans l'ancien raccourci de test.
    if(e.key.toLowerCase()==='k'&&!e.repeat&&!isBuild()){
      const slot=slots[sel];if(slot){e.stopImmediatePropagation();e.preventDefault();const item=def(slot.id);removeAt(sel,1);emit('inventory:drop',{item, id:slot.id, quantity:1, slot:sel});toast('Jeté : '+(item?item.name:slot.id),item);return;}
    }
    if(CFG.openKey&&e.code===CFG.openKey){e.stopImmediatePropagation();e.preventDefault();if(!e.repeat)toggle();return;}   // remplace l'ancien choix de l'item par la touche I
    if(CFG.numberKeys&&/^Digit[1-9]$/.test(e.code)&&!isBuild()){
      const i=+e.code.charAt(5)-1;
      if(i<HB){e.stopImmediatePropagation();e.preventDefault();select(i);}
    }
  },true);
  addEventListener('wheel',e=>{
    if(!CFG.wheelSelect||open||isBuild()||!e.deltaY)return;
    e.preventDefault();select((sel+(e.deltaY>0?1:HB-1))%HB);
  },{passive:false});

  // ==========================================================================
  //  5. Démarrage
  // ==========================================================================
  if(!load()){
    CFG.startItems.forEach(s=>{if(def(s.id))add(s.id,s.n||1);else console.warn('[Inventaire] item de départ inconnu :',s.id);});
    // la première pièce reçue est tenue en main
    sel=0;
  }
  paintAll();renderDetail();
  setTimeout(()=>{equipVisual();flashName();},0);

  // Préchargement du plateau : avant, les ~25 pièces LDraw étaient chargées et les ~200 briques montées SEULEMENT à la première
  // ouverture (d'où « Montage du plateau… »). On les prépare maintenant, hors de la première image, dès que le chargeur de pièces
  // est prêt ; on compile aussi les shaders. À l'ouverture il ne reste plus qu'à dessiner une image.
  let preloadTries=0;
  function preloadBoard(){
    if(!HAS3D||B||boardBuilding||preloadTries++>40)return;
    if(typeof loadDatModel!=='function'||typeof LDRAW_SCALE==='undefined'){setTimeout(preloadBoard,1000);return;}   // chargeur pas encore prêt
    ensureBoard().then(b=>{
      if(!b)return;
      if(b.fallbacks){setTimeout(preloadBoard,1500);return;}   // pièces de secours : on retentera avec les vraies
      try{renderer.compile(bscene,b.cam);}catch(_){}
    });
  }
  const idle=window.requestIdleCallback||(f=>setTimeout(f,300));
  setTimeout(()=>idle(preloadBoard,{timeout:4000}),1200);

  window.Inventory=Object.freeze({
    open:openPanel,close:closePanel,toggle,isOpen:()=>open,menuActive,
    give,take,count,has:id=>count(id)>0,dropLoot,spawnWorldDrop,
    select:i=>select(i),held:()=>slots[sel]?{id:slots[sel].id,n:slots[sel].n}:null,
    heldItem:()=>slots[sel]?def(slots[sel].id):null,
    heldData:()=>{const d=slots[sel]&&def(slots[sel].id);return d&&d.type==='assembly'?Catalog.loadData(d):Promise.resolve(null);},
    createObject:id=>buildObject(def(id),true),
    slots:()=>slots.map(s=>s&&{id:s.id,n:s.n}),
    catalog:Catalog
  });
})();
