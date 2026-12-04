// ==========================================================================
// Tuile « Plate 1 x 1 Round » (assets/tiles/15570.dat, alias métallique de 6141) :
// la vraie forme de tenon / pièce, à la place des modèles générés.
// À charger APRÈS figure.js (il réutilise loadDatModel, LDRAW_SCALE, mergeGeos) et AVANT hud.js / money.js.
//
// API  (window.BrickTile) :
//   ready()            → Promise résolue quand la géométrie est prête (rejetée si le fichier est introuvable)
//   geometry           → BufferGeometry fusionnée (null tant que ce n'est pas prêt), en unités « tenons »,
//                        centrée sur l'origine, tenon vers le haut (+Y) : directement utilisable par un
//                        THREE.Mesh ou un THREE.InstancedMesh (une seule géométrie pour toutes les pièces)
//   size               → {x,y,z} dimensions de la géométrie (le diamètre vaut 1 tenon)
//   material(color)    → matériau métallique partagé (couleur sRGB en hexadécimal ou texte CSS)
//   coin(color)        → THREE.Mesh prêt à l'emploi (null tant que ce n'est pas prêt)
//   icon(color, size)  → URL d'image (data:) d'un rendu de la pièce, pour l'interface (null si pas prêt)
// ==========================================================================
(()=>{
  'use strict';
  if(typeof THREE==='undefined'||typeof loadDatModel!=='function'||typeof LDRAW_SCALE==='undefined'||typeof mergeGeos!=='function'||typeof renderer==='undefined'){
    console.warn('[Tuiles] dépendances manquantes : charger tiles.js après figure.js.');return;
  }
  const ASSET={url:'assets/tiles/15570.dat',file:'15570.dat',library:'official'};
  let geometry=null,size=null;

  async function loadGeometry(){
    const model=await loadDatModel(ASSET);
    model.rotation.x=Math.PI;                       // repère LDraw (Y vers le bas) → Y vers le haut
    model.scale.setScalar(LDRAW_SCALE);
    model.updateMatrixWorld(true);
    const parts=[];
    model.traverse(node=>{
      if(!node.isMesh)return;                       // les arêtes (lignes) sont ignorées
      const g=node.geometry.clone();g.applyMatrix4(node.matrixWorld);parts.push(g);
    });
    if(!parts.length)throw new Error('Le fichier ne contient aucune surface.');
    const merged=mergeGeos(parts);
    parts.forEach(g=>g.dispose());
    merged.computeBoundingBox();
    const c=new THREE.Vector3();merged.boundingBox.getCenter(c);
    merged.translate(-c.x,-c.y,-c.z);               // pivot au centre : la pièce peut tourner sur elle-même
    merged.computeBoundingBox();merged.computeBoundingSphere();
    const s=new THREE.Vector3();merged.boundingBox.getSize(s);
    size={x:s.x,y:s.y,z:s.z};
    return geometry=merged;
  }
  const ready=loadGeometry();
  ready.catch(error=>console.error('[Tuiles] chargement impossible :',ASSET.url,error));

  // ---------- matériaux métalliques partagés (une instance par couleur) ----------
  const materials=new Map();
  function material(color){
    const key=new THREE.Color(color).getHex();
    let m=materials.get(key);
    if(!m){
      m=new THREE.MeshPhysicalMaterial({color:lin(key),metalness:.9,roughness:.26,clearcoat:.35,clearcoatRoughness:.25,envMapIntensity:1.3});
      m.userData.shared=true;materials.set(key,m);
    }
    return m;
  }
  function coin(color){
    if(!geometry)return null;
    const mesh=new THREE.Mesh(geometry,material(color));mesh.castShadow=true;return mesh;
  }

  // ---------- rendu d'une icône (HUD) ----------
  const toSRGB=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){const v=i/255;toSRGB[i]=255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);}
  const iconCache=new Map(),hold=new THREE.Color();
  let iconScene=null,iconCam=null,iconMesh=null,iconRT=null,iconSize=0;
  function icon(color,px){
    if(!geometry)return null;
    px=px||96;
    const key=new THREE.Color(color).getHex()+'/'+px;
    if(iconCache.has(key))return iconCache.get(key);
    if(!iconScene){
      iconScene=new THREE.Scene();iconScene.environment=scene.environment;
      iconScene.add(new THREE.HemisphereLight(0xffffff,0x8899aa,.7));
      const sun=new THREE.DirectionalLight(0xfff4e0,1.7);sun.position.set(-2,3,3);iconScene.add(sun);
      iconCam=new THREE.PerspectiveCamera(30,1,.1,20);iconCam.position.set(0,1.1,2.6);iconCam.lookAt(0,0,0);   // vue 3/4 depuis le dessus : tenon et tranche visibles
      iconMesh=new THREE.Mesh(geometry,material(color));iconMesh.rotation.y=.5;iconScene.add(iconMesh);
    }
    iconMesh.material=material(color);
    if(!iconRT||iconSize!==px){
      if(iconRT)iconRT.dispose();
      iconRT=new THREE.WebGLRenderTarget(px,px,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});iconSize=px;
    }
    let url=null;
    const prevTarget=renderer.getRenderTarget(),prevAlpha=renderer.getClearAlpha();renderer.getClearColor(hold);
    try{
      renderer.setRenderTarget(iconRT);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(iconScene,iconCam);
      const data=new Uint8Array(px*px*4);renderer.readRenderTargetPixels(iconRT,0,0,px,px,data);
      const cv=document.createElement('canvas');cv.width=cv.height=px;
      const g=cv.getContext('2d'),img=g.createImageData(px,px);
      for(let y=0;y<px;y++){                         // rangée 0 en bas dans la texture ; linéaire → sRGB
        const s=(px-1-y)*px*4,t=y*px*4;
        for(let x=0;x<px*4;x+=4){img.data[t+x]=toSRGB[data[s+x]];img.data[t+x+1]=toSRGB[data[s+x+1]];img.data[t+x+2]=toSRGB[data[s+x+2]];img.data[t+x+3]=data[s+x+3];}
      }
      g.putImageData(img,0,0);url=cv.toDataURL('image/png');
    }catch(error){console.error('[Tuiles] rendu de l’icône impossible :',error);}
    finally{renderer.setRenderTarget(prevTarget);renderer.setClearColor(hold,prevAlpha);}
    if(url)iconCache.set(key,url);
    return url;
  }

  window.BrickTile=Object.freeze({
    ready:()=>ready,
    get geometry(){return geometry;},
    get size(){return size;},
    material,coin,icon
  });

  // ---------- icône d'argent du HUD : suit la couleur --stud (dernière pièce ramassée) ----------
  const studIcon=document.getElementById('studIcon');
  let lastStud='';
  function refreshStudIcon(){
    if(!studIcon||!geometry)return;
    const css=getComputedStyle(studIcon).getPropertyValue('--stud').trim()||'#cfd4da';
    if(css===lastStud)return;
    lastStud=css;
    try{
      const url=icon(css,96);
      if(url){studIcon.style.setProperty('--stud-img','url('+url+')');studIcon.classList.add('has-tile');}
    }catch(error){console.warn('[Tuiles] couleur d’icône invalide :',css,error);}
  }
  if(studIcon)new MutationObserver(refreshStudIcon).observe(studIcon,{attributes:true,attributeFilter:['style','class']});
  ready.then(refreshStudIcon).catch(()=>{});          // en cas d'échec, l'icône CSS d'origine reste affichée
})();