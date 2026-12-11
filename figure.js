const STANDARD_HEAD_MODELS=(Array.isArray(window.BRICKWORLD_HEADS)?window.BRICKWORLD_HEADS:[])
  .filter(head=>head&&typeof head.file==='string'&&/\.dat$/i.test(head.file)&&typeof head.name==='string'&&head.name.trim())
  .map(head=>Object.assign({directory:'heads',customHead:false},head));
const CUSTOM_HEAD_MODELS=(Array.isArray(window.BRICKWORLD_CUSTOM_HEADS)?window.BRICKWORLD_CUSTOM_HEADS:[])
  .filter(head=>head&&typeof head.file==='string'&&/\.dat$/i.test(head.file)&&typeof head.name==='string'&&head.name.trim())
  .map(head=>Object.assign({directory:'custom_heads',customHead:true},head));
const PRESET_HEADS=(window.BRICKWORLD_PRESET_PARTS&&window.BRICKWORLD_PRESET_PARTS.heads)||[];
const headModelsByFile=new Map();
STANDARD_HEAD_MODELS.forEach(head=>headModelsByFile.set(head.file.toLowerCase(),head));
CUSTOM_HEAD_MODELS.forEach(head=>headModelsByFile.set(head.file.toLowerCase(),head));
PRESET_HEADS.forEach(preset=>{
  const key=preset.file.toLowerCase(),existing=headModelsByFile.get(key);
  if(!existing){
    headModelsByFile.set(key,Object.assign({directory:'heads',customHead:false},preset));
  }else if(preset.customHead){
    const merged=Object.assign({},existing,{customHead:true});
    if(Array.isArray(preset.connectorPosition))merged.connectorPosition=preset.connectorPosition;
    headModelsByFile.set(key,merged);
  }
});
const HEAD_MODELS=[...headModelsByFile.values()];
const HAIR_MODELS=(Array.isArray(window.BRICKWORLD_HAIRS)?window.BRICKWORLD_HAIRS:[])
  .filter(hair=>hair&&typeof hair.file==='string'&&/\.dat$/i.test(hair.file)&&typeof hair.name==='string'&&hair.name.trim());
const HELMET_MODELS=(Array.isArray(window.BRICKWORLD_HELMETS)?window.BRICKWORLD_HELMETS:[])
  .filter(helmet=>helmet&&typeof helmet.file==='string'&&/\.dat$/i.test(helmet.file)&&typeof helmet.name==='string'&&helmet.name.trim())
  .map(helmet=>Object.assign({directory:'helmet'},helmet));
const TORSO_MODELS=[
  {file:'76382.dat',name:'Minifig Torso with Arms and Hands',directory:'body',library:'official'},
  ...((window.BRICKWORLD_PRESET_PARTS&&window.BRICKWORLD_PRESET_PARTS.torsos)||[]),
  ...(Array.isArray(window.BRICKWORLD_TORSOS)?window.BRICKWORLD_TORSOS:[])
    .filter(torso=>torso&&torso.file!=='76382.dat'&&!(window.BRICKWORLD_PART_MISSING&&window.BRICKWORLD_PART_MISSING(torso.file))&&typeof torso.file==='string'&&/\.dat$/i.test(torso.file)&&typeof torso.name==='string'&&torso.name.trim())
    .map(torso=>Object.assign({directory:'body'},torso))
];
const NECK_MODELS=(Array.isArray(window.BRICKWORLD_NECKWEAR)?window.BRICKWORLD_NECKWEAR:[])
  .filter(part=>part&&typeof part.file==='string'&&/\.dat$/i.test(part.file)&&typeof part.name==='string'&&part.name.trim())
  .map(part=>Object.assign({directory:'neck'},part));
const ITEM_MODELS=(Array.isArray(window.BRICKWORLD_ITEMS)?window.BRICKWORLD_ITEMS:[])
  .filter(item=>item&&typeof item.file==='string'&&/\.dat$/i.test(item.file)&&typeof item.name==='string'&&item.name.trim())
  .map(item=>Object.assign({directory:'items'},item));
const LEG_MODELS=[
  {file:'73200b.dat',name:'Jambes standard',directory:'body',library:'official'},
  ...((window.BRICKWORLD_PRESET_PARTS&&window.BRICKWORLD_PRESET_PARTS.legs)||[]),
  ...(Array.isArray(window.BRICKWORLD_LEGS)?window.BRICKWORLD_LEGS:[])
    .filter(legs=>legs&&typeof legs.file==='string'&&/\.dat$/i.test(legs.file)&&typeof legs.name==='string'&&legs.name.trim())
    .map(legs=>Object.assign({directory:'legs'},legs))
];
const FACES=HEAD_MODELS.map(head=>head.name);
const defaultHeadIndex=HEAD_MODELS.findIndex(head=>head.file.toLowerCase()==='3626bp01.dat');
if(!HEAD_MODELS.length)console.error('[Têtes] Aucun modèle trouvé dans les catalogues de têtes.');
const initialHeadIndex=defaultHeadIndex>=0?defaultHeadIndex:0;
let faceI=initialHeadIndex,requestedFaceI=initialHeadIndex,characterModelsPromise=null,headRequest=0,
    legIndex=0,legRequest=0,characterLegOffset=0,characterHeight=4.9,torsoBottomY=null,activeLegModel=null,
    torsoIndex=0,torsoRequest=0,selectedHelmetFile='none',selectedNeckFile='none',neckRequest=0,activeNeckModel=null;
const headModels=new Map(),headLoads=new Map(),legModels=new Map(),legLoads=new Map(),
    bodyModels=new Map(),bodyLoads=new Map(),neckModels=new Map(),neckLoads=new Map();
window.getCharacterDimensions=()=>{
  // hip : hauteur (repère de la figurine) du pivot des hanches, utile pour asseoir le personnage (voiture, siège…)
  let hip=1.45;try{hip=(activeLegModel?activeLegModel.position.y:0)+hipsU.uLegPivot.value;}catch(_){}
  return {height:characterHeight,offset:characterLegOffset,hip,waist:torsoBottomY};   // waist : jonction torse/hanches (repère de la figurine), null si inconnue
};
// Fait tourner `obj` autour d'un point (repère de son parent) au lieu de son origine : `obj.quaternion` est déjà réglé, `rest` est la
// position de repos de l'objet. Sert aux articulations : le buste se penche et se tord depuis la taille, pas depuis un point arbitraire.
const _pivotTmp=new THREE.Vector3();
window.rotateAboutPivot=(obj,rest,pivot)=>{obj.position.copy(_pivotTmp.copy(rest).sub(pivot).applyQuaternion(obj.quaternion).add(pivot));};
const fc=document.createElement('canvas');
const faceTexture=new THREE.CanvasTexture(fc);faceTexture.encoding=THREE.sRGBEncoding;faceTexture.anisotropy=8;
const face=new THREE.Mesh(new THREE.CylinderGeometry(.675,.675,.65,48,1,true,-.4,.8),
  new THREE.MeshBasicMaterial({map:faceTexture,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));
face.position.set(0,4.275,-.025);
const backFace=new THREE.Mesh(new THREE.CylinderGeometry(.675,.675,.65,48,1,true,-.4,.8),
  new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));
backFace.position.set(0,4.275,.025);backFace.rotation.y=Math.PI;
let customImg=null,fscale=1;
function loadFace(file){
  if(!file||!file.type.startsWith('image/'))return;
  const r=new FileReader();
  r.onload=()=>{const im=new Image();im.onload=()=>{customImg=im;selectCharacterHead(initialHeadIndex,true);};im.src=r.result;};
  r.readAsDataURL(file);
}
const fileInput=document.createElement('input');fileInput.type='file';fileInput.accept='image/*';fileInput.onchange=()=>loadFace(fileInput.files[0]);
addEventListener('dragover',e=>e.preventDefault());
addEventListener('drop',e=>{e.preventDefault();loadFace(e.dataTransfer.files[0]);});
function drawImageFace(image,crop=null,patchHeight=.65){
  const [x,y,width,height]=crop||[0,0,image.width,image.height];
  fc.width=width;fc.height=height;
  const context=fc.getContext('2d');context.clearRect(0,0,width,height);
  context.drawImage(image,x,y,width,height,0,0,width,height);
  faceTexture.needsUpdate=true;
  face.material.map=faceTexture;face.material.needsUpdate=true;
  const h=patchHeight*fscale,th=Math.min(1.3,width/height*h/2/.675);
  face.geometry.dispose();face.geometry=new THREE.CylinderGeometry(.675,.675,h,48,1,true,-th,2*th);
}
// Visibilité des éléments de tête : en première personne ils restent masqués (la caméra est DANS la tête) et la valeur voulue est mémorisée
// pour la sortie de ce mode. Avant, un changement de tête / coiffure / casque, ou la fin d'un chargement, pendant la vue subjective
// rendait l'objet visible devant la caméra (« l'objet sur la tête qui change »).
function setVisFp(object,visible){
  if(!object)return;
  if(window.__fpVisual===true){object.userData.fpPreviousVisible=visible;object.visible=false;}else object.visible=visible;
}
function drawFace(){
  const activeHead=faceI<FACES.length?faceI:initialHeadIndex;
  headModels.forEach((model,index)=>setVisFp(model,index===activeHead));
  const imported=faceI>=FACES.length&&!!customImg;
  setVisFp(face,imported);setVisFp(backFace,false);
  if(imported)drawImageFace(customImg);
}
async function selectCharacterHead(index,imported=false){
  if(index<0||index>=HEAD_MODELS.length){
    console.error('[Têtes] Index de tête invalide :',index);
    return false;
  }
  const request=++headRequest;
  requestedFaceI=imported?FACES.length:index;
  if(characterModelsPromise)await characterModelsPromise;
  const model=await loadHeadModel(index);
  if(!model||request!==headRequest)return false;
  try{connectHeadToSupport(model);}catch(error){
    console.error('[Têtes] Raccord de la tête au cou impossible :',HEAD_MODELS[index].file,error);
    return false;
  }
  headModels.forEach(head=>setVisFp(head,false));
  setVisFp(model,true);
  faceI=requestedFaceI=imported?FACES.length:index;
  // Les têtes moulées (cheveux/forme intégrés) ne sont pas compatibles avec les casques.
  // Désélectionne aussi le casque actif : le menu et le personnage restent synchronisés.
  if(hasIntegratedHeadHair())selectedHelmetFile='none';
  updateHairVisibility();
  setVisFp(face,!!imported);setVisFp(backFace,false);
  if(imported)drawImageFace(customImg);
  if(window.hudInvalidate){
    window.hudInvalidate(true);
    setTimeout(()=>window.hudInvalidate(true),1000);
  }
  if(typeof ui==='function')ui();
  return true;
}
window.setCharacterHead=index=>selectCharacterHead(index);
function nextFace(){
  const count=FACES.length+(customImg?1:0);
  if(!count)return;
  const next=(requestedFaceI+1)%count;
  if(next===FACES.length)selectCharacterHead(initialHeadIndex,true);
  else selectCharacterHead(next);
}
function nextTexture(){nextFace();}
const plastic=c=>new THREE.MeshPhysicalMaterial({color:lin(c),roughness:.5,clearcoat:LOOK.clearcoat,clearcoatRoughness:LOOK.clearcoatRoughness,envMapIntensity:LOOK.envMap});
const fig=new THREE.Group(); scene.add(fig);
const upperBody=new THREE.Group();upperBody.position.y=.25;fig.add(upperBody);
const headMaterial=plastic(Palette.defaults.head);
function smoothObjNormals(geometry){
  // Même résultat que l'ancienne version (mêmes clés de position, même ordre de sommation, même normalisation), mais sans aucun
  // THREE.Vector3 par triangle / par sommet : tout passe par des tableaux typés (un seul maillage = des milliers d'allocations en moins).
  const g=geometry.index?geometry.toNonIndexed():geometry;
  if(g!==geometry)geometry.dispose();
  const pos=g.attributes.position,n=pos.count,keys=new Array(n);
  const faceN=new Float64Array(Math.floor(n/3)*3),buckets=new Map();                          // buckets : clé de position -> indices de triangles
  for(let i=0;i<n;i++)keys[i]=Math.round(pos.getX(i)*1e5)+','+Math.round(pos.getY(i)*1e5)+','+Math.round(pos.getZ(i)*1e5);
  const tris=Math.floor(n/3);
  for(let t=0;t<tris;t++){
    const i=t*3,ax=pos.getX(i),ay=pos.getY(i),az=pos.getZ(i);
    const ux=pos.getX(i+1)-ax,uy=pos.getY(i+1)-ay,uz=pos.getZ(i+1)-az,vx=pos.getX(i+2)-ax,vy=pos.getY(i+2)-ay,vz=pos.getZ(i+2)-az;
    let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
    const inv=1/(Math.sqrt(nx*nx+ny*ny+nz*nz)||1);nx*=inv;ny*=inv;nz*=inv;
    faceN[t*3]=nx;faceN[t*3+1]=ny;faceN[t*3+2]=nz;
    for(let j=0;j<3;j++){let l=buckets.get(keys[i+j]);if(!l)buckets.set(keys[i+j],l=[]);l.push(t);}
  }
  const normals=new Float32Array(n*3);
  for(let i=0;i<n;i++){
    const t=(i/3)|0,fx=faceN[t*3],fy=faceN[t*3+1],fz=faceN[t*3+2],list=buckets.get(keys[i]);
    let sx=0,sy=0,sz=0;
    for(let k=0;k<list.length;k++){const o=list[k]*3;if(faceN[o]*fx+faceN[o+1]*fy+faceN[o+2]*fz>.5){sx+=faceN[o];sy+=faceN[o+1];sz+=faceN[o+2];}}
    const inv=1/(Math.sqrt(sx*sx+sy*sy+sz*sz)||1);
    normals[i*3]=sx*inv;normals[i*3+1]=sy*inv;normals[i*3+2]=sz*inv;
  }
  g.setAttribute('normal',new THREE.BufferAttribute(normals,3));
  return g;
}
// Animation des jambes sur le maillage LDraw, sans découpe à la jonction.
const hipsU={uAL:{value:0},uAR:{value:0},uLegMin:{value:1.1},uLegMax:{value:1.7},uLegPivot:{value:1.45}};
const legPatch=(sh,norm,withEnable=false)=>{Object.assign(sh.uniforms,hipsU);
  if(withEnable)sh.uniforms.uLegEnabled={value:0};
  sh.vertexShader=sh.vertexShader.replace('#include <common>',`#include <common>
uniform float uAL;uniform float uAR;uniform float uLegMin;uniform float uLegMax;uniform float uLegPivot;${withEnable?'uniform float uLegEnabled;':''}
float legAng(vec3 p){return ${withEnable?'uLegEnabled*':''}(1.-smoothstep(uLegMin,uLegMax,p.y))*mix(uAL,uAR,smoothstep(-.06,.06,p.x));}`)
  .replace('#include <begin_vertex>',`float a_=legAng(position);float ca_=cos(a_),sa_=sin(a_);
vec3 transformed=vec3(position.x,uLegPivot+(position.y-uLegPivot)*ca_-position.z*sa_,(position.y-uLegPivot)*sa_+position.z*ca_);`);
  if(norm)sh.vertexShader=sh.vertexShader.replace('#include <beginnormal_vertex>',`float an_=legAng(position);float cn_=cos(an_),sn_=sin(an_);
vec3 objectNormal=vec3(normal.x,normal.y*cn_-normal.z*sn_,normal.y*sn_+normal.z*cn_);`);};
// SSAOPass utilise un MeshNormalMaterial de remplacement : customDepthMaterial ne
// suffit donc pas. On expose le même patch pour que la passe de normales suive
// exactement la pose animée des jambes (sinon elle dessine leur ancienne silhouette).
window.__brickLegAnimationPatch=shader=>legPatch(shader,true,true);
window.__brickLegAnimationUniforms=hipsU;
// Cause du « fantôme » SSAO : le matériau de remplacement (MeshNormalMaterial) est partagé par tous les objets de la
// passe ; three.js ne renvoie ses uniformes au GPU qu'une fois par passe (changement de matériau), donc basculer
// uLegEnabled dans onBeforeRender n'avait aucun effet et les jambes restaient dans leur pose de repos.
// On fournit donc un ShaderMaterial équivalent (mêmes shaders que MeshNormalMaterial) dont les uniformes sont
// renvoyés à chaque objet via uniformsNeedUpdate ; l'activation se fait par l'attribut de sommet aLegMask.
window.__brickMakeSSAOMaterial=kind=>{   // kind : 'normal' (normales vue) ou 'depth' (profondeur empaquetée RGBA)
  const lib=THREE.ShaderLib[kind];
  const material=new THREE.ShaderMaterial({
    uniforms:THREE.UniformsUtils.clone(lib.uniforms),
    vertexShader:lib.vertexShader,fragmentShader:lib.fragmentShader
  });
  if(kind==='depth')material.defines={DEPTH_PACKING:3201};   // RGBADepthPacking, comme le MeshDepthMaterial de SSAOPass
  Object.assign(material.uniforms,{uAL:{value:0},uAR:{value:0},uLegMin:{value:1.1},uLegMax:{value:1.7},uLegPivot:{value:1.45}});   // propres au matériau : recopiés depuis chaque mesh de jambes
  material.userData.brickLegUniforms=material.uniforms;
  material.vertexShader=material.vertexShader.replace('#include <common>',`#include <common>
attribute float aLegMask;
uniform float uAL;uniform float uAR;uniform float uLegMin;uniform float uLegMax;uniform float uLegPivot;
float legAng(vec3 p){return aLegMask*(1.-smoothstep(uLegMin,uLegMax,p.y))*mix(uAL,uAR,smoothstep(-.06,.06,p.x));}`)
  .replace('#include <beginnormal_vertex>',`float an_=legAng(position);float cn_=cos(an_),sn_=sin(an_);
vec3 objectNormal=vec3(normal.x,normal.y*cn_-normal.z*sn_,normal.y*sn_+normal.z*cn_);`)
  .replace('#include <begin_vertex>',`float a_=legAng(position);float ca_=cos(a_),sa_=sin(a_);
vec3 transformed=vec3(position.x,uLegPivot+(position.y-uLegPivot)*ca_-position.z*sa_,(position.y-uLegPivot)*sa_+position.z*ca_);`);
  return material;
};
window.__brickMakeSSAONormalMaterial=()=>window.__brickMakeSSAOMaterial('normal');
// À chaque mesh de jambes (joueur, PNJ, joueurs distants) : `mesh.brickLegUniforms` = {uAL,uAR,uLegMin,uLegMax,uLegPivot}
// de CETTE figurine. Avant de dessiner le mesh dans la passe SSAO, on les recopie dans le matériau partagé
// et on force leur renvoi au GPU : chaque figurine est ainsi déformée selon ses propres jambes.
window.__brickLegSSAOBeforeRender=function(renderer,scene,camera,geometry,material){
  const u=material&&material.userData&&material.userData.brickLegUniforms,s=this.brickLegUniforms;
  if(!u||!s)return;
  u.uAL.value=s.uAL.value;u.uAR.value=s.uAR.value;
  u.uLegMin.value=s.uLegMin.value;u.uLegMax.value=s.uLegMax.value;u.uLegPivot.value=s.uLegPivot.value;
  material.uniformsNeedUpdate=true;
};
const hipsMat=plastic(Palette.defaults.body);hipsMat.onBeforeCompile=sh=>legPatch(sh,true);
function hipsDepthMaterial(){
  const material=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
  material.onBeforeCompile=sh=>legPatch(sh,false);
  return material;
}
// Décalques courbes des faces avant (+Z) et arrière (-Z).
upperBody.add(face,backFace);drawFace();
const mkArm=()=>{const g=new THREE.Group();upperBody.add(g);return g;};
const legs=[{rotation:{x:0}},{rotation:{x:0}}], arms=[mkArm(),mkArm()];
const bodyTorsoMaterial=plastic(Palette.defaults.body);
const bodySleeveMaterial=plastic(Palette.defaults.body),bodyHandMaterial=plastic(Palette.defaults.hand);
const hairMaterial=plastic(Palette.defaults.hair),itemMaterial=plastic(Palette.game.itemDefault),hairGroups=new Map(),helmetGroups=new Map();
const characterHands=[];
const heldItems=new Map(),heldItemLoads=new Map();
let heldItemIndex=-1,heldItemRequest=0;
let torsoConnectorRoot=null;
function hasIntegratedHeadHair(){
  return !!(HEAD_MODELS[faceI]&&HEAD_MODELS[faceI].customHead);
}
function updateHairVisibility(){
  const showHair=!hasIntegratedHeadHair();
  hairGroups.forEach((group,name)=>{
    setVisFp(group,showHair&&selectedHelmetFile==='none'&&group.userData.loaded&&name===selectedHairStyle);
  });
  helmetGroups.forEach((group,file)=>{
    if(file===selectedHelmetFile&&group.userData.loaded)try{snapLDrawHairToHead(group);}catch(error){
      console.warn('Raccord du casque impossible :',file,error);
    }
    setVisFp(group,group.userData.loaded&&file===selectedHelmetFile);
  });
}
let firstPersonVisual=false;
window.setCharacterFirstPerson=active=>{
  active=!!active;firstPersonVisual=active;window.__fpVisual=active;
  const set=object=>{if(!object)return;if(active){if(!Object.prototype.hasOwnProperty.call(object.userData,'fpPreviousVisible'))object.userData.fpPreviousVisible=object.visible;object.visible=false;}else if(Object.prototype.hasOwnProperty.call(object.userData,'fpPreviousVisible')){object.visible=object.userData.fpPreviousVisible;delete object.userData.fpPreviousVisible;}};
  headModels.forEach(set);
  neckModels.forEach(set);
  hairGroups.forEach(set);
  helmetGroups.forEach(set);
  set(face);set(backFace);
};
const hairAssets=HAIR_MODELS.map(hair=>[
  hair.file.replace(/\.dat$/i,''),
  {format:'dat',url:'assets/hairs/'+hair.file,file:hair.file,library:hair.library||'official'}
]);
const helmetAssets=HELMET_MODELS.map(helmet=>[
  helmet.file,
  {format:'dat',url:'assets/'+helmet.directory+'/'+helmet.file,file:helmet.file,library:helmet.library||'official'}
]);
let selectedHairStyle='none',ldrawMaterialsPromise,lastLDrawRequest=0,ldrawActiveRequests=0,ldrawQueueTimer=null;
// Bibliothèque LDraw COPIÉE dans assets/ldraw/ (node tools/mirror-ldraw.mjs) : library.ldraw.org bloque les requêtes d'un autre site (CORS).
// Pour revenir au site officiel (ex. en local), mettre 'https://library.ldraw.org/library/'.
const LDRAW_LIBRARY='assets/ldraw/',LDRAW_LOCAL=!/^https?:/.test(LDRAW_LIBRARY),ldrawTextCache=new Map();
const ldrawRequestQueue=[];
let ldrawPersistentCachePromise;

function ldrawReferences(text){
  const refs=new Set();
  text.split(/\r?\n/).forEach(line=>{
    if(!/^\s*1\s/.test(line))return;
    const fields=line.trim().split(/\s+/);
    if(fields.length>=15)refs.add(fields.slice(14).join(' ').replace(/\\/g,'/'));
  });
  return [...refs];
}
function ldrawInstances(text){
  return text.split(/\r?\n/).flatMap(line=>{
    if(!/^\s*1\s/.test(line))return [];
    const fields=line.trim().split(/\s+/);
    return fields.length>=15?[fields.slice(14).join(' ').replace(/\\/g,'/').toLowerCase()]:[];
  });
}
function processLDrawRequestQueue(){
  if(ldrawActiveRequests>=(LDRAW_LOCAL?8:1)||!ldrawRequestQueue.length)return;   // fichiers locaux : pas de limite de débit à respecter
  const delay=LDRAW_LOCAL?0:Math.max(0,180-(Date.now()-lastLDrawRequest));
  if(delay){
    if(!ldrawQueueTimer)ldrawQueueTimer=setTimeout(()=>{
      ldrawQueueTimer=null;processLDrawRequestQueue();
    },delay);
    return;
  }
  const request=ldrawRequestQueue.shift();
  ldrawActiveRequests++;
  lastLDrawRequest=Date.now();
  fetch(LDRAW_LIBRARY+request.path).then(request.resolve,request.reject).finally(()=>{
    ldrawActiveRequests--;
    processLDrawRequestQueue();
  });
  processLDrawRequestQueue();
}
function requestLDrawText(path){
  return new Promise((resolve,reject)=>{
    ldrawRequestQueue.push({path,resolve,reject});
    processLDrawRequestQueue();
  });
}
async function loadCachedLDrawResponse(path){
  let cache=null;
  if(typeof caches!=='undefined'&&!LDRAW_LOCAL){   // inutile en local, et évite de servir d'anciens fichiers après une mise à jour
    if(!ldrawPersistentCachePromise){
      ldrawPersistentCachePromise=caches.open('brick-world-ldraw-v1').catch(error=>{
        console.warn('Cache LDraw indisponible :',error);
        return null;
      });
    }
    cache=await ldrawPersistentCachePromise;
  }
  const url=LDRAW_LIBRARY+path;
  if(cache){
    const cached=await cache.match(url);
    if(cached)return cached;
  }
  const response=await requestLDrawText(path);
  if(cache&&response.ok){
    cache.put(url,response.clone()).catch(error=>console.warn('Mise en cache LDraw impossible :',error));
  }
  return response;
}
function fetchLDrawText(path){
  if(!ldrawTextCache.has(path)){
    const request=(async()=>{
      for(let attempt=0;attempt<6;attempt++){
        const response=await loadCachedLDrawResponse(path);
        if(response.status===404)return null;
        if(response.status===429&&attempt<5){
          const retryAfter=Number(response.headers.get('Retry-After'));
          const delay=Number.isFinite(retryAfter)&&retryAfter>0?retryAfter*1000:Math.min(8000,500*2**attempt);
          await new Promise(resolve=>setTimeout(resolve,delay));
          continue;
        }
        if(!response.ok)throw new Error('HTTP '+response.status+' pour '+path);
        return response.text();
      }
      throw new Error('Trop de requêtes vers la bibliothèque LDraw pour '+path);
    })();
    ldrawTextCache.set(path,request);
    request.catch(()=>{if(ldrawTextCache.get(path)===request)ldrawTextCache.delete(path);});
  }
  return ldrawTextCache.get(path);
}
function loadLDrawMaterials(){
  if(!ldrawMaterialsPromise){
    ldrawMaterialsPromise=(async()=>{
      const text=await fetchLDrawText('official/LDConfig.ldr');
      if(!text)throw new Error('Configuration des couleurs LDraw introuvable.');
      const loader=new THREE.LDrawLoader();
      loader.setFileMap({});
      await new Promise((resolve,reject)=>{
        try{loader.parse(text,'official/LDConfig.ldr',resolve);}catch(error){reject(error);}
      });
      return loader.materials;
    })();
  }
  return ldrawMaterialsPromise;
}
function dependencyPaths(ref,library){
  const file=ref.toLowerCase(),channels=library==='unofficial'?['unofficial','official']:['official','unofficial'];
  if(file.startsWith('s/'))return channels.map(channel=>channel+'/parts/'+file);
  const primitive=!/^\d{3,}/.test(file)&&!/^u\d/.test(file),primitiveChannels=library==='unofficial'?['official','unofficial']:channels;
  if(file.startsWith('48/'))return primitiveChannels.map(channel=>channel+'/p/'+file);
  if(file.startsWith('p/'))return primitiveChannels.map(channel=>channel+'/'+file);
  if(file.startsWith('parts/')||file.startsWith('models/'))return channels.map(channel=>channel+'/'+file);
  return (primitive?primitiveChannels:channels).flatMap(channel=>primitive?
    [channel+'/p/'+file,channel+'/parts/'+file]:
    [channel+'/parts/'+file,channel+'/p/'+file]);
}
async function loadDatModel(asset){
  // Certains fichiers importés depuis Windows portent un suffixe de doublon
  // (« (1) ») qui n'existe pas dans la bibliothèque LDraw. On essaie d'abord
  // le chemin fourni, puis le nom LDraw normalisé et enfin la bibliothèque.
  const originalFile=String(asset.file||'').replace(/\\/g,'/').split('/').pop();
  const normalizedFile=originalFile.replace(/\s+\(\d+\)(?=\.dat$)/i,'');
  let text=null,lastRootError=null,rootUrl=asset.url;
  const urls=[asset.url];
  if(normalizedFile&&normalizedFile!==originalFile){
    urls.push(String(asset.url).replace(originalFile,normalizedFile));
    asset.file=normalizedFile;
  }
  for(const url of [...new Set(urls)]){
    try{
      const response=await fetch(url);
      if(response.ok){text=await response.text();rootUrl=url;break;}
      lastRootError=new Error('HTTP '+response.status+' pour '+url);
    }catch(error){lastRootError=error;}
  }
  // Si la copie locale du modèle manque, récupération du fichier racine dans
  // le miroir LDraw ou sur la bibliothèque officielle, comme pour ses sous-pièces.
  if(text===null&&asset.file){
    for(const candidate of dependencyPaths(asset.file,asset.library||'official')){
      try{
        const localText=await fetchLDrawText(candidate);
        if(localText!==null){text=localText;rootUrl=LDRAW_LIBRARY+candidate;break;}
      }catch(error){lastRootError=error;}
      if(LDRAW_LOCAL){
        const remoteUrls=['https://library.ldraw.org/library/'+candidate];
        if(candidate.startsWith('official/'))remoteUrls.push('https://erik-larsen.github.io/ldraw/'+candidate.slice('official/'.length));
        for(const url of remoteUrls){
          try{
            const response=await fetch(url);
            if(response.ok){const remoteText=await response.text();if(/^\s*0\s/m.test(remoteText)){text=remoteText;rootUrl=url;break;}}
          }catch(error){lastRootError=error;}
        }
      }
      if(text!==null)break;
    }
  }
  if(text===null)throw lastRootError||new Error('Modèle LDraw introuvable : '+asset.file);
  const fileMap=Object.create(null),subobjectCache=Object.create(null),resolved=new Map();
  const dependencyLoads=new Map(),traversed=new Set();
  async function addDependency(ref){
    const key=ref.toLowerCase();
    let dependency=dependencyLoads.get(key);
    if(!dependency){
      dependency=(async()=>{
        let path=null,dependencyText=null;
        const candidates=dependencyPaths(ref,asset.library);
        for(const candidate of candidates){
          try{dependencyText=await fetchLDrawText(candidate);}
          catch(error){if(!LDRAW_LOCAL)throw error;continue;}
          if(dependencyText!==null){path=candidate;break;}
        }
        // Chercher dans tous les canaux locaux avant le fallback distant : une primitive
        // non officielle peut exister localement même si son chemin officiel est absent.
        if(!path&&LDRAW_LOCAL){
          for(const candidate of candidates){
            const remoteUrls=['https://library.ldraw.org/library/'+candidate];
            if(candidate.startsWith('official/')){
              remoteUrls.push('https://erik-larsen.github.io/ldraw/'+candidate.slice('official/'.length));
            }
            for(const url of remoteUrls){
              try{
                const response=await fetch(url);
                if(response.ok){
                  const remoteText=await response.text();
                  if(/^\s*0\s/m.test(remoteText)){dependencyText=remoteText;path=candidate;break;}
                }
              }catch(_){}
            }
            if(path)break;
          }
        }
        if(!path)throw new Error('Sous-pièce LDraw introuvable : '+ref+' (recherchée dans official/unofficial, local et bibliothèque distante).');
        resolved.set(key,path);
        subobjectCache[path.toLowerCase()]=dependencyText;
        return {path,text:dependencyText};
      })();
      dependencyLoads.set(key,dependency);
    }
    const {path:dependencyPath,text:dependencyText}=await dependency;
    // LDrawLoader r128 cherche les noms de sous-fichiers en minuscules et normalise
    // les séparateurs. En local, une clé conservant la casse ou le chemin d'origine
    // laisse passer le chargement réseau et provoque des 404 sur parts/s/*.dat.
    const normalized=ref.replace(/\\/g,'/').toLowerCase();
    const resolvedPath=resolved.get(key)||dependencyPath;
    fileMap[normalized]=resolvedPath;
    fileMap[ref]=resolvedPath; // compatibilité avec les références originales
    fileMap[normalized.replace(/^parts\//,'')]=resolvedPath;
    fileMap[normalized.split('/').pop()]=resolvedPath;
    subobjectCache[normalized]=dependencyText;
    subobjectCache[normalized.replace(/^parts\//,'')]=dependencyText;
    subobjectCache[normalized.split('/').pop()]=dependencyText;
    subobjectCache[resolvedPath.toLowerCase()]=dependencyText;
    if(traversed.has(key))return;
    traversed.add(key);
    await Promise.all(ldrawReferences(dependencyText).map(addDependency));
  }
  await Promise.all(ldrawReferences(text).map(addDependency));
  const loader=new THREE.LDrawLoader();
  loader.separateObjects=!!asset.separateObjects;
  loader.setFileMap(fileMap).setMaterials(await loadLDrawMaterials()).setPath(LDRAW_LIBRARY);
  loader.subobjectCache=Object.assign(loader.subobjectCache||{},subobjectCache);
  const model=await new Promise((resolve,reject)=>{
    try{loader.parse(text,asset.library+'/parts/'+asset.file,resolve);}catch(error){reject(error);}
  });
  model.userData.ldrawPart=asset.file.toLowerCase();
  // Source exacte conservée pour l'analyse des primitives/connecteurs et le diagnostic.
  model.userData.ldrawSourceText=text;
  model.userData.ldrawResolvedFiles=Object.fromEntries(resolved);
  if(asset.separateObjects){
    const instances=ldrawInstances(text);
    if(model.children.length!==instances.length){
      throw new Error('Le nombre de sous-pièces LDraw ne correspond pas aux références du modèle.');
    }
    model.userData.ldrawPartInstances=instances.map((part,index)=>{
      model.children[index].userData.ldrawPart=part;
      const sourcePath=resolved.get(part);
      if(sourcePath)model.children[index].userData.ldrawSourceText=subobjectCache[sourcePath.toLowerCase()]||'';
      model.children[index].userData.legoConnectors=BrickConnectors.detect(model.children[index]);
      return {part,object:model.children[index]};
    });
  }
  return model;
}
const LDRAW_SCALE=MM*.4;
function registerFigureMaterial(material){
  if(typeof flashMaterials!=='undefined'&&typeof seenMaterials!=='undefined'&&!seenMaterials.has(material)){
    seenMaterials.add(material);flashMaterials.push({material,color:material.color.clone()});
  }
}

// ---------- Zones de couleur : plusieurs couleurs modifiables par pièce ----------
// Une pièce LDraw mêle souvent plusieurs couleurs (code 16 = couleur « principale » + codes explicites : bandeau, boucle,
// motif…). Le code 16 reste géré par les matériaux partagés historiques (torse, manches, jambes, cheveux/casque, peau).
// Chaque AUTRE couleur significative d'une pièce devient une « zone » : le matériau LDraw (partagé par toute la bibliothèque)
// est cloné pour cette pièce seule, puis recoloré indépendamment. Les réglages sont indexés par « région:fichier ».
const COLOR_ZONES=new Map(),ZONE_OVERRIDES={},ZONE_MIN_COVERAGE=.02,ZONE_MAX=6;
const ZONE_KEY_RE=/^(head|hair|helmet|neck|legs|torso|sleeves):[A-Za-z0-9._\- ]{1,60}$/,ZONE_ID_RE=/^c\d{1,4}$/;
const zoneHex=color=>color.clone().convertLinearToSRGB().getHex();
function paintZone(zone,hex){
  if(hex==null)zone.material.color.copy(zone.base);else zone.material.color.copy(lin(hex));
  if(typeof flashMaterials!=='undefined'){   // sinon le clignotement d'invincibilité remettrait l'ancienne couleur
    const entry=flashMaterials.find(item=>item.material===zone.material);
    if(entry)entry.color.copy(zone.material.color);
  }
}
function zoneOverride(key,id){
  const o=ZONE_OVERRIDES[key];
  return o&&Number.isInteger(o[id])?o[id]:null;
}
function registerColorZones(object,region,file,main,options){
  options=options||{};
  if(!object||!file)return;
  const key=region+':'+file,skip=new Set(options.skipCodes||[]);
  let entry=COLOR_ZONES.get(key);
  const first=!entry;
  if(first){entry={key,region,file,hasMain:!!main,zones:new Map(),objects:[]};COLOR_ZONES.set(key,entry);}
  entry.objects.push(object);
  const usage=new Map(),meshes=[];let total=0;
  object.traverse(node=>{
    if(!node.isMesh)return;
    const list=Array.isArray(node.material)?node.material:[node.material];
    const position=node.geometry&&node.geometry.attributes&&node.geometry.attributes.position,
      groups=node.geometry&&node.geometry.groups||[],count=position?position.count:0;
    meshes.push(node);
    list.forEach((material,slot)=>{   // poids = sommets réellement rendus avec ce matériau (groupes de géométrie si plusieurs matériaux)
      const weight=list.length>1&&groups.length?groups.reduce((sum,group)=>sum+(group.materialIndex===slot?group.count:0),0):count/list.length;
      total+=weight;
      if(!material||!material.userData||material.userData.code===undefined||!material.color)return;
      const code=String(material.userData.code);
      if(skip.has(code)||code==='24')return;   // 24 = couleur d'arête
      const item=usage.get(code)||{code,source:material,weight:0};item.weight+=weight;usage.set(code,item);
    });
  });
  if(first){
    // seules les couleurs qui couvrent une part visible de la pièce deviennent des zones (les autres gardent leur teinte d'origine)
    [...usage.values()].filter(item=>total>0&&item.weight/total>=ZONE_MIN_COVERAGE)
      .sort((a,b)=>b.weight-a.weight).slice(0,ZONE_MAX).forEach(item=>{
        const material=options.ownsMaterials?item.source:item.source.clone();   // jambes : déjà un clone propre à ce modèle
        entry.zones.set(item.code,{id:'c'+item.code,code:item.code,material,base:material.color.clone(),
          defaultHex:zoneHex(material.color),coverage:item.weight/total});
        registerFigureMaterial(material);
      });
  }
  if(!entry.zones.size)return;
  const swap=material=>{
    const zone=material&&material.userData&&material.userData.code!==undefined&&entry.zones.get(String(material.userData.code));
    return zone?zone.material:material;
  };
  meshes.forEach(node=>{node.material=Array.isArray(node.material)?node.material.map(swap):swap(node.material);});
  entry.zones.forEach(zone=>paintZone(zone,zoneOverride(key,zone.id)));
  try{window.dispatchEvent(new CustomEvent('brickworld:zones',{detail:{key}}));}catch(error){}
}
window.getCharacterColorZones=(region,file)=>{
  const entry=COLOR_ZONES.get(region+':'+file);
  if(!entry)return [];
  return [...entry.zones.values()].sort((a,b)=>b.coverage-a.coverage).map(zone=>{
    const override=zoneOverride(entry.key,zone.id);
    return {id:zone.id,code:zone.code,coverage:zone.coverage,defaultColor:zone.defaultHex,color:override===null?zone.defaultHex:override};
  });
};
window.getCharacterZoneMaterials=(region,file)=>{   // pour les copies de figurine (PNJ, joueurs distants)
  const entry=COLOR_ZONES.get(region+':'+file);
  return entry?[...entry.zones.values()].map(zone=>({id:zone.id,material:zone.material,base:zone.base.clone()})):[];
};
window.setCharacterZoneColor=(region,file,id,hex)=>{   // hex null : retrouve la couleur d'origine
  const key=region+':'+file;
  if(!ZONE_KEY_RE.test(key)||!ZONE_ID_RE.test(id))return false;
  if(hex===null||hex===undefined){
    const o=ZONE_OVERRIDES[key];
    if(o){delete o[id];if(!Object.keys(o).length)delete ZONE_OVERRIDES[key];}
  }else if(Number.isInteger(hex)&&hex>=0&&hex<=0xFFFFFF){
    (ZONE_OVERRIDES[key]=ZONE_OVERRIDES[key]||{})[id]=hex;
  }else return false;
  const entry=COLOR_ZONES.get(key);
  if(entry)entry.zones.forEach(zone=>{if(zone.id===id)paintZone(zone,zoneOverride(key,id));});
  return true;
};
window.getCharacterZoneOverrides=()=>JSON.parse(JSON.stringify(ZONE_OVERRIDES));
window.setCharacterZoneOverrides=data=>{
  Object.keys(ZONE_OVERRIDES).forEach(key=>delete ZONE_OVERRIDES[key]);
  if(data&&typeof data==='object')Object.keys(data).forEach(key=>{
    if(!ZONE_KEY_RE.test(key)||!data[key]||typeof data[key]!=='object')return;
    Object.keys(data[key]).slice(0,ZONE_MAX*2).forEach(id=>{
      const value=data[key][id];
      if(ZONE_ID_RE.test(id)&&Number.isInteger(value)&&value>=0&&value<=0xFFFFFF)(ZONE_OVERRIDES[key]=ZONE_OVERRIDES[key]||{})[id]=value;
    });
  });
  COLOR_ZONES.forEach(entry=>entry.zones.forEach(zone=>paintZone(zone,zoneOverride(entry.key,zone.id))));
  try{window.dispatchEvent(new CustomEvent('brickworld:zones',{detail:{key:'*'}}));}catch(error){}
};
function prepareCharacterModel(object,material){
  const lines=[];
  let meshCount=0;
  const faceInks=new Map();
  object.traverse(node=>{
    if(node.isLine){lines.push(node);return;}
    if(!node.isMesh)return;
    meshCount++;
    if(material){
      const recolor=source=>{
        if(!source||!source.userData)return source;
        const code=String(source.userData.code);
        if(code==='16')return material;
        if(material===headMaterial&&code==='0'){
          if(!faceInks.has(source)){
            const ink=source.clone();
            ink.color.set(0x000000);
            ink.envMapIntensity=0;
            ink.roughness=1;
            ink.metalness=0;
            faceInks.set(source,ink);
          }
          return faceInks.get(source);
        }
        return source;
      };
      node.material=Array.isArray(node.material)?node.material.map(recolor):recolor(node.material);
    }
    node.castShadow=node.receiveShadow=true;
  });
  lines.forEach(line=>line.parent.remove(line));
  if(!meshCount)throw new Error('Le fichier ne contient aucune surface de personnage.');
}
async function loadCharacterAsset(asset,label){
  try{
    return await loadDatModel(asset);
  }catch(error){
    console.error('Chargement du modèle '+label+' impossible :',asset.url,error);
    return null;
  }
}
async function loadHeadModel(index){
  if(index<0||index>=HEAD_MODELS.length){
    console.error('[Têtes] Index de tête invalide :',index);
    return null;
  }
  if(headModels.has(index))return headModels.get(index);
  if(headLoads.has(index))return headLoads.get(index);
  const head=HEAD_MODELS[index];
  const request=(async()=>{
    const model=await loadCharacterAsset(
    {url:'assets/'+head.directory+'/'+head.file,file:head.file,library:head.library||'official'},
      '« '+head.name+' »'
    );
    if(!model)return null;
    try{
      model.visible=false;
      installHeadModel(model,head);
      headModels.set(index,model);
      // Une tête chargée après l'activation de la vue subjective doit être masquée elle aussi.
      if(firstPersonVisual&&window.setCharacterFirstPerson)window.setCharacterFirstPerson(true);
      return model;
    }catch(error){
      console.error('Installation de la tête « '+head.name+' » impossible :',error);
      return null;
    }
  })();
  headLoads.set(index,request);
  try{return await request;}
  finally{headLoads.delete(index);}
}
function requireLDrawPart(model,partId,label){
  const matches=partId instanceof RegExp?(instance=>partId.test(instance.part)):(instance=>instance.part===String(partId).toLowerCase());
  const part=(model.userData.ldrawPartInstances||[]).find(matches);
  if(!part)throw new Error('La pièce LDraw '+(label||partId)+' est absente du modèle du personnage.');
  return part.object;
}
function reverseGeometryWinding(geometry){
  if(geometry.index){
    const index=geometry.index;
    for(let i=0;i<index.count;i+=3){
      const second=index.getX(i+1),third=index.getX(i+2);
      index.setX(i+1,third);index.setX(i+2,second);
    }
    index.needsUpdate=true;
    return;
  }
  Object.values(geometry.attributes).forEach(attribute=>{
    const array=attribute.array,stride=attribute.itemSize;
    for(let i=0;i<attribute.count;i+=3){
      for(let component=0;component<stride;component++){
        const second=(i+1)*stride+component,third=(i+2)*stride+component,value=array[second];
        array[second]=array[third];array[third]=value;
      }
    }
    attribute.needsUpdate=true;
  });
}
function attachHeldItemToHand(hand,model){
  if(model.parent===hand)return;
  const handGrip=(hand.userData.legoConnectors||[]).find(connector=>
    connector.type==='clip'&&connector.role==='input'
  );
  if(!handGrip)throw new Error('Le point de prise de la main droite est indisponible.');
  const connectors=model.userData.legoConnectors||[];
  const match=BrickConnectors.findCompatible([handGrip],connectors);
  if(!match)throw new Error('Aucun point de prise compatible avec la main droite.');
  const previousParent=model.parent;
  if(previousParent)previousParent.remove(model);
  hand.add(model);
  try{
    BrickConnectors.connect(hand,match.parent,model,match.child);
  }catch(error){
    hand.remove(model);
    if(previousParent)previousParent.add(model);
    throw error;
  }
}
function installBodyModel(model,index){
  const instances=model.userData.ldrawPartInstances||[];
  if(instances.length!==5||instances.some(instance=>!instance.object.isGroup)){
    throw new Error('Le modèle du torse ne contient pas les cinq pièces attendues.');
  }
  const torsoInstance=instances.find(instance=>/^973[^/\\]*\.dat$/i.test(instance.part));
  if(!torsoInstance)throw new Error('Le modèle du torse ne contient aucune pièce de torse 973.');
  const torso=torsoInstance.object;
  // Variantes imprimées acceptées (ex. 3818pda2.dat) : on cherche le préfixe de la pièce, pas le nom exact.
  const armParts=[requireLDrawPart(model,/^3818[^/\\]*\.dat$/i,'3818*.dat'),requireLDrawPart(model,/^3819[^/\\]*\.dat$/i,'3819*.dat')].sort((a,b)=>a.position.x-b.position.x);
  const handParts=instances.filter(instance=>/^3820[^/\\]*\.dat$/i.test(instance.part)).map(instance=>instance.object).sort((a,b)=>a.position.x-b.position.x);
  if(handParts.length!==2)throw new Error('Le modèle du torse ne contient pas les deux mains attendues.');
  prepareCharacterModel(torso,bodyTorsoMaterial);
  registerColorZones(torso,'torso',TORSO_MODELS[index].file,bodyTorsoMaterial);
  const body=new THREE.Group();
  body.name='LDrawBody-'+TORSO_MODELS[index].file;
  body.position.y=3.05;
  body.rotation.x=Math.PI;
  body.scale.setScalar(LDRAW_SCALE);
  body.visible=false;
  upperBody.add(body);body.add(torso);
  const pivots=[],hands=[];

  [[0,armParts[0],handParts[0]],[1,armParts[1],handParts[1]]].forEach(([side,arm,hand])=>{
    prepareCharacterModel(arm,bodySleeveMaterial);
    registerColorZones(arm,'sleeves',TORSO_MODELS[index].file,bodySleeveMaterial);
    prepareCharacterModel(hand,bodyHandMaterial);
    const armMatrix=new THREE.Matrix4().compose(arm.position,arm.quaternion,arm.scale);
    const handMatrix=new THREE.Matrix4().compose(hand.position,hand.quaternion,hand.scale);
    const handRelative=armMatrix.clone().invert().multiply(handMatrix);
    const pivot=new THREE.Group();
    if(arms[side]&&arms[side].parent===upperBody)upperBody.remove(arms[side]);
    pivot.position.copy(arm.position);
    pivot.rotation.set(0,0,0);
    pivot.quaternion.identity();
    pivot.scale.set(1,1,1);
    body.add(pivot);
    const restPose=new THREE.Group();
    pivot.add(restPose);
    arm.position.set(0,0,0);
    restPose.add(arm);
    handRelative.decompose(hand.position,hand.quaternion,hand.scale);
    arm.add(hand);
    // The 3818 wrist socket comes from its hand-hole geometry; 3819 mirrors it on X.
    const wristSide=/^3818/i.test(arm.userData.ldrawPart||'')?-1:1;
    const wristSocket={
      name:'minifig-wrist-socket',type:'socket',role:'input',
      position:[wristSide*5,18.9,-9.9],axis:[0,Math.SQRT1_2,-Math.SQRT1_2],up:[1,0,0],
      radius:7.5,diameter:15,depth:0,confidence:1
    };
    const wristPost={
      name:'minifig-wrist-post',type:'stud',role:'output',
      position:[0,0,0],axis:[0,0,1],up:[1,0,0],
      radius:7.5,diameter:15,depth:0,confidence:1
    };
    arm.userData.legoConnectors.push(wristSocket);
    hand.userData.legoConnectors.push(wristPost);
    const wristMatch=BrickConnectors.findCompatible([wristSocket],[wristPost]);
    if(!wristMatch)throw new Error('Aucun raccord géométrique compatible entre la manche et la main.');
    BrickConnectors.connect(arm,wristMatch.parent,hand,wristMatch.child);
    pivots[side]=pivot;
    hands[side]=hand;
  });
  if(index===0)torsoConnectorRoot=torso;
  [bodyTorsoMaterial,bodySleeveMaterial,bodyHandMaterial].forEach(registerFigureMaterial);
  return {group:body,arms:pivots,hands,torso};
}
function activateTorsoModel(index,rig){
  bodyModels.forEach(model=>{model.group.visible=false;});
  rig.group.visible=true;
  torsoIndex=index;
  torsoBottomY=measureTorsoBottomY(rig.torso);
  alignLegsToTorso();
  rig.arms.forEach((arm,side)=>{
    arms[side]=arm;
    characterHands[side]=rig.hands[side];
  });
  heldItems.forEach(model=>{
    try{attachHeldItemToHand(characterHands[0],model);}
    catch(error){console.error('Reconnexion de l’objet tenu impossible :',error);}
  });
}
async function loadTorsoModel(index){
  if(!Number.isInteger(index)||index<0||index>=TORSO_MODELS.length)return null;
  if(bodyModels.has(index))return bodyModels.get(index);
  if(bodyLoads.has(index))return bodyLoads.get(index);
  const torso=TORSO_MODELS[index];
  const request=(async()=>{
    await characterModelsPromise;
    if(bodyModels.has(index))return bodyModels.get(index);
    const model=await loadCharacterAsset(
      {url:'assets/'+torso.directory+'/'+torso.file,file:torso.file,library:torso.library||'official',separateObjects:true},
      '« '+torso.name+' »'
    );
    if(!model)return null;
    try{
      const rig=installBodyModel(model,index);
      bodyModels.set(index,rig);
      return rig;
    }catch(error){
      console.error('Installation du torse « '+torso.name+' » impossible :',error);
      return null;
    }
  })();
  bodyLoads.set(index,request);
  try{return await request;}
  finally{bodyLoads.delete(index);}
}
window.loadCharacterTorso=async file=>{
  const index=TORSO_MODELS.findIndex(torso=>torso.file===file);
  return index<0?null:loadTorsoModel(index);
};
window.setCharacterTorso=async index=>{
  if(!Number.isInteger(index)||index<0||index>=TORSO_MODELS.length){
    console.error('[Torses] Index de modèle invalide :',index);
    return false;
  }
  const request=++torsoRequest,rig=await loadTorsoModel(index);
  if(!rig||request!==torsoRequest)return false;
  activateTorsoModel(index,rig);
  if(window.hudInvalidate){
    window.hudInvalidate(true);
    setTimeout(()=>window.hudInvalidate(true),1000);
  }
  if(typeof ui==='function')ui();
  return true;
};
async function loadNeckModel(file){
  const definition=NECK_MODELS.find(part=>part.file===file);
  if(!definition)return Promise.resolve(null);
  if(neckModels.has(file))return Promise.resolve(neckModels.get(file));
  if(neckLoads.has(file))return neckLoads.get(file);
  const request=(async()=>{
    const object=await loadCharacterAsset(
      {url:'assets/'+definition.directory+'/'+definition.file,file:definition.file,library:definition.library||'official'},
      '« '+definition.name+' »'
    );
    if(!object)return null;
    try{
      prepareNeckwearModel(object,definition);
      neckModels.set(file,object);
      return object;
    }catch(error){
      console.error('Installation mécanique de l’accessoire de cou « '+definition.name+' » impossible :',error);
      return null;
    }
  })();
  neckLoads.set(file,request);
  try{return await request;}
  finally{neckLoads.delete(file);}
}
window.loadCharacterNeck=async file=>{
  if(file==='none')return null;
  return loadNeckModel(file);
};
window.setCharacterNeck=async file=>{
  if(file!=='none'&&!NECK_MODELS.some(part=>part.file===file)){
    console.error('[Accessoires de cou] Modèle inconnu :',file);
    return false;
  }
  const request=++neckRequest;
  const next=file==='none'?null:await loadNeckModel(file);
  if(file!=='none'&&!next)return false;
  if(request!==neckRequest)return false;
  const previous=activeNeckModel;
  const head=headModels.get(faceI<HEAD_MODELS.length?faceI:initialHeadIndex)||null;
  try{
    if(previous&&previous.parent)previous.parent.remove(previous);
    activeNeckModel=next;
    if(next){
      if(next.parent!==upperBody)upperBody.add(next);
      connectCharacterPart(torsoConnectorRoot,next);
    }
    if(head)connectHeadToSupport(head);
    selectedNeckFile=file;
  }catch(error){
    console.error('[Accessoires de cou] Raccord mécanique impossible :',file,error);
    if(next&&next.parent)next.parent.remove(next);
    activeNeckModel=previous;
    try{
      if(previous){
        if(previous.parent!==upperBody)upperBody.add(previous);
        connectCharacterPart(torsoConnectorRoot,previous);
      }
      if(head)connectHeadToSupport(head);
    }catch(restoreError){
      console.error('[Accessoires de cou] Restauration du raccord précédent impossible :',restoreError);
    }
    return false;
  }
  if(window.hudInvalidate){
    window.hudInvalidate(true);
    setTimeout(()=>window.hudInvalidate(true),1000);
  }
  if(typeof ui==='function')ui();
  return true;
};

function installLegsModel(model,index){
  prepareCharacterModel(model,hipsMat);
  const meshes=[],bounds=new THREE.Box3().makeEmpty();
  model.updateMatrixWorld(true);
  model.traverse(node=>{
    if(!node.isMesh)return;
    meshes.push({node,matrix:node.matrixWorld.clone()});
  });
  const conversion=new THREE.Matrix4().makeTranslation(0,LEG_CONTACT_Y,0)
    .multiply(new THREE.Matrix4().makeScale(LDRAW_SCALE,LDRAW_SCALE,LDRAW_SCALE))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI));
  meshes.forEach(({node,matrix})=>{
    const transform=conversion.clone().multiply(matrix);
    node.geometry=node.geometry.clone();
    node.geometry.applyMatrix4(transform);
    if(transform.determinant()<0)reverseGeometryWinding(node.geometry);
    node.parent.remove(node);
    node.position.set(0,0,0);
    node.quaternion.identity();
    node.scale.set(1,1,1);
    model.add(node);
    node.geometry.computeBoundingBox();
    node.geometry.computeBoundingSphere();
    bounds.union(node.geometry.boundingBox);
    node.customDepthMaterial=hipsDepthMaterial();
    node.userData.brickAnimatedLegMesh=true;
    // Masque de sommets : la passe de normales SSAO ne déforme que les jambes (les autres objets n'ont pas l'attribut, lu à 0).
    node.geometry.setAttribute('aLegMask',new THREE.BufferAttribute(new Float32Array(node.geometry.attributes.position.count).fill(1),1));
    // Passe SSAO : les angles de jambes du joueur (hipsU) sont renvoyés au GPU pour CE mesh.
    node.brickLegUniforms=hipsU;node.onBeforeRender=window.__brickLegSSAOBeforeRender;
  });
  if(!meshes.length)throw new Error('Le fichier ne contient aucune surface de jambes.');
  if(!Number.isFinite(bounds.min.y)||!Number.isFinite(bounds.max.y))throw new Error('Les dimensions du modèle de jambes sont invalides.');

  // Certaines jambes LDraw utilisent des matériaux explicites (couleurs 1, 4, 14…)
  // au lieu du code 16. Ils échappaient alors au matériau animé hipsMat et restaient
  // visibles comme une seconde paire de jambes immobiles. On conserve leur couleur,
  // mais on applique le même déplacement de sommets à chaque matériau du modèle.
  const animatedMaterials=new Map();
  model.traverse(node=>{
    if(!node.isMesh)return;
    const animate=source=>{
      if(!source)return source;
      if(source===hipsMat)return source;
      if(animatedMaterials.has(source))return animatedMaterials.get(source);
      const material=source.clone();
      const previousCompile=material.onBeforeCompile;
      material.onBeforeCompile=shader=>{
        if(typeof previousCompile==='function')previousCompile(shader);
        legPatch(shader,true);
      };
      material.customProgramCacheKey=()=> 'brickworld-animated-legs-v1';
      animatedMaterials.set(source,material);
      registerFigureMaterial(material);
      return material;
    };
    node.material=Array.isArray(node.material)?node.material.map(animate):animate(node.material);
    node.customDepthMaterial=hipsDepthMaterial();
  });
  // Le positionnement vertical n'est plus décidé ici : il dépend du torse actif
  // (voir alignLegsToTorso). On ne garde que le pied, dans le repère local de la géométrie.
  registerColorZones(model,'legs',LEG_MODELS[index].file,hipsMat,{ownsMaterials:true});
  model.userData.footLocalY=bounds.min.y;
  model.name='LDrawLegs';
  model.visible=false;
  fig.add(model);
  registerFigureMaterial(hipsMat);
  return model;
}
function activateLegModel(index,model){
  legModels.forEach(legs=>{legs.visible=false;});
  model.visible=true;
  legIndex=index;
  activeLegModel=model;
  alignLegsToTorso();
}
// Contact hanches/torse, calculé à partir de la géométrie réelle des deux pièces.
// Convention LDraw : l'origine d'un assemblage hanches+jambes est le DESSUS de la plaque des hanches
// (3815*, y=0 ; les tenons de hanche dépassent au-dessus, jusqu'à y=-4). Après `conversion`
// (translation 2, échelle, symétrie Y), ce plan vaut LEG_CONTACT_Y dans l'espace local du modèle.
// Le dessous du torse est mesuré sur sa géométrie : les deux plans sont donc confondus pour
// n'importe quel pantalon ou torse, sans constante réglée à la main.
const LEG_CONTACT_Y=2;
function measureTorsoBottomY(torso){
  fig.updateMatrixWorld(true);
  const figInverse=new THREE.Matrix4().copy(fig.matrixWorld).invert(),box=new THREE.Box3().makeEmpty(),part=new THREE.Box3();
  torso.traverse(node=>{
    if(!node.isMesh||!node.geometry)return;
    if(!node.geometry.boundingBox)node.geometry.computeBoundingBox();
    part.copy(node.geometry.boundingBox).applyMatrix4(figInverse.clone().multiply(node.matrixWorld));
    box.union(part);
  });
  return Number.isFinite(box.min.y)?box.min.y:null;
}
function alignLegsToTorso(){
  const model=activeLegModel;
  if(!model)return;
  const alignY=torsoBottomY===null?0:torsoBottomY-LEG_CONTACT_Y,footY=model.userData.footLocalY+alignY;
  model.position.y=alignY;
  characterLegOffset=-footY;
  characterHeight=Math.max(.5,4.9-footY);
  // Le shader lit `position` dans l'espace LOCAL de la géométrie (sans model.position.y) :
  // ses seuils ne doivent donc PAS suivre alignY, sinon le pivot de la hanche se décale.
  hipsU.uLegMin.value=1.1;hipsU.uLegMax.value=1.7;hipsU.uLegPivot.value=1.45;
  if(window.hudInvalidate)window.hudInvalidate(true);
}
window.getHipContact=()=>{   // diagnostic : un recouvrement > 0 signifie que la plaque entre dans le torse
  if(!activeLegModel||torsoBottomY===null)return null;
  const hipTop=activeLegModel.position.y+LEG_CONTACT_Y;
  return {torsoBottom:torsoBottomY,hipPlateTop:hipTop,overlap:hipTop-torsoBottomY};
};
async function loadLegModel(index){
  if(!Number.isInteger(index)||index<0||index>=LEG_MODELS.length)return null;
  if(legModels.has(index))return legModels.get(index);
  if(legLoads.has(index))return legLoads.get(index);
  const definition=LEG_MODELS[index];
  const request=(async()=>{
    await characterModelsPromise;
    if(legModels.has(index))return legModels.get(index);
    const model=await loadCharacterAsset(
      {url:'assets/'+definition.directory+'/'+definition.file,file:definition.file,library:definition.library||'official',separateObjects:true},
      '« '+definition.name+' »'
    );
    if(!model)return null;
    try{
      installLegsModel(model,index);
      legModels.set(index,model);
      return model;
    }catch(error){
      console.error('Installation des jambes « '+definition.name+' » impossible :',error);
      return null;
    }
  })();
  legLoads.set(index,request);
  try{return await request;}
  finally{legLoads.delete(index);}
}
window.setCharacterLegs=async index=>{
  if(!Number.isInteger(index)||index<0||index>=LEG_MODELS.length){
    console.error('[Jambes] Index de modèle invalide :',index);
    return false;
  }
  const request=++legRequest,model=await loadLegModel(index);
  if(!model||request!==legRequest)return false;
  activateLegModel(index,model);
  if(window.hudInvalidate){
    window.hudInvalidate(true);
    setTimeout(()=>window.hudInvalidate(true),1000);
  }
  if(typeof ui==='function')ui();
  return true;
};
window.loadCharacterLegModel=async file=>{
  const index=LEG_MODELS.findIndex(legs=>legs.file===file);
  return index<0?null:loadLegModel(index);
};
// Lissage des normales d'une tête LDraw : le chargeur donne des normales PLATES (une par triangle), ce qui laisse voir les facettes
// des têtes à maillage grossier (ex. Squidward). Ici chaque sommet reçoit la moyenne (pondérée par l'angle) des faces voisines
// dont la normale diffère de moins de HEAD_SMOOTH_ANGLE : les courbes deviennent lisses, les vraies arêtes restent vives.
// Le lissage traverse tous les maillages de la tête (sinon des coutures apparaissent entre matériaux).
// Réglage : angle plus grand = plus lisse (arêtes douces) ; un modèle peut s'exclure avec `smoothNormals:false` dans son catalogue.
const HEAD_SMOOTH_ANGLE=60;
function smoothModelNormals(object,angleDeg=HEAD_SMOOTH_ANGLE){
  const minDot=Math.cos(angleDeg*Math.PI/180),meshes=[];
  object.traverse(node=>{if(node.isMesh&&node.geometry&&node.geometry.attributes.position)meshes.push(node);});
  const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),e1=new THREE.Vector3(),e2=new THREE.Vector3(),
        e3=new THREE.Vector3(),n=new THREE.Vector3(),ref=new THREE.Vector3();
  const bucket=new Map(),data=[];                       // bucket : position -> [nx,ny,nz,poids, …] de toutes les faces qui la touchent
  const corner=(u,v)=>{const l=u.length()*v.length();return l>1e-12?Math.acos(Math.max(-1,Math.min(1,u.dot(v)/l))):0;};
  meshes.forEach(mesh=>{
    let geometry=mesh.geometry;
    if(geometry.index){geometry=geometry.toNonIndexed();mesh.geometry=geometry;}   // l'ancienne géométrie n'est pas libérée : elle peut être partagée
    const position=geometry.attributes.position,old=geometry.attributes.normal,count=position.count,keys=new Array(count);
    for(let i=0;i<count;i++)keys[i]=Math.round(position.getX(i)*1e3)+','+Math.round(position.getY(i)*1e3)+','+Math.round(position.getZ(i)*1e3);
    const faces=new Float32Array(count*3);              // normale de chaque triangle, répétée sur ses 3 sommets
    for(let i=0;i+2<count;i+=3){
      a.fromBufferAttribute(position,i);b.fromBufferAttribute(position,i+1);c.fromBufferAttribute(position,i+2);
      e1.subVectors(b,a);e2.subVectors(c,a);n.crossVectors(e1,e2);
      if(n.lengthSq()<1e-18)continue;                   // triangle dégénéré
      n.normalize();
      if(old){ref.fromBufferAttribute(old,i);if(ref.lengthSq()>0&&n.dot(ref)<0)n.negate();}   // même sens que les normales d'origine (gère les faces retournées)
      const w=[corner(e1,e2),corner(e3.subVectors(a,b),e2.subVectors(c,b)),corner(e1.subVectors(a,c),e2.subVectors(b,c))];
      for(let j=0;j<3;j++){
        const o=(i+j)*3;faces[o]=n.x;faces[o+1]=n.y;faces[o+2]=n.z;
        let list=bucket.get(keys[i+j]);if(!list)bucket.set(keys[i+j],list=[]);
        list.push(n.x,n.y,n.z,w[j]);
      }
    }
    data.push({geometry,keys,faces,count});
  });
  data.forEach(({geometry,keys,faces,count})=>{
    const normals=new Float32Array(count*3);
    for(let i=0;i<count;i++){
      const fx=faces[i*3],fy=faces[i*3+1],fz=faces[i*3+2],o=i*3;
      if(fx===0&&fy===0&&fz===0){const old=geometry.attributes.normal;if(old){normals[o]=old.getX(i);normals[o+1]=old.getY(i);normals[o+2]=old.getZ(i);}continue;}
      const list=bucket.get(keys[i]);let sx=0,sy=0,sz=0;
      for(let k=0;k<list.length;k+=4){
        if(list[k]*fx+list[k+1]*fy+list[k+2]*fz>minDot){const w=list[k+3]||1e-6;sx+=list[k]*w;sy+=list[k+1]*w;sz+=list[k+2]*w;}
      }
      const l=Math.hypot(sx,sy,sz);
      if(l>1e-9){normals[o]=sx/l;normals[o+1]=sy/l;normals[o+2]=sz/l;}else{normals[o]=fx;normals[o+1]=fy;normals[o+2]=fz;}
    }
    geometry.setAttribute('normal',new THREE.BufferAttribute(normals,3));
  });
}

function verticalConnectors(model,type,role,preferredY){
  const connectors=model&&model.userData&&Array.isArray(model.userData.legoConnectors)
    ?model.userData.legoConnectors:[];
  const matching=connectors.filter(connector=>
    connector.type===type&&connector.role===role&&Math.abs(connector.axis[1])>.8
  );
  const preferred=matching.filter(connector=>connector.axis[1]*preferredY>.8);
  return preferred.length?preferred:matching;
}
function connectCharacterPart(parent,child,parentRole='stud'){
  if(!parent||!child)throw new Error('Une pièce nécessaire au raccord du cou est indisponible.');
  const parentConnectors=verticalConnectors(parent,'stud','output',1);
  const childConnectors=verticalConnectors(child,'socket','input',-1);
  const parentTop=parentConnectors.slice().sort((a,b)=>b.position[1]-a.position[1])[0];
  const childBottom=childConnectors.slice().sort((a,b)=>a.position[1]-b.position[1])[0];
  const match=(parentTop&&childBottom&&BrickConnectors.canConnect(parentTop,childBottom)
    ?{parent:parentTop,child:childBottom}
    :BrickConnectors.findCompatible(parentConnectors,childConnectors));
  if(!match){
    throw new Error('Aucun raccord mécanique vertical compatible entre '+(parent.name||'la pièce support')+
      ' et '+(child.name||'la pièce à assembler')+'. Connecteurs support : '+parentConnectors.length+
      ', connecteurs pièce : '+childConnectors.length+'.');
  }
  BrickConnectors.connect(parent,match.parent,child,match.child);
  return match;
}
let HEAD_OFFSET_STANDARD_LDU=15,HEAD_OFFSET_MOLDED_LDU=-9;
// Réglage en direct depuis la console : setHeadOffsets(15,-9) (classiques, moulées, en LDU ; + = vers le haut).
// Re-raccorde la tête affichée et affiche les valeurs à reporter ci-dessus.
window.setHeadOffsets=(standard,molded)=>{
  if(Number.isFinite(standard))HEAD_OFFSET_STANDARD_LDU=standard;
  if(Number.isFinite(molded))HEAD_OFFSET_MOLDED_LDU=molded;
  const head=headModels.get(faceI<HEAD_MODELS.length?faceI:initialHeadIndex);
  if(head)connectHeadToSupport(head);
  headModels.forEach(h=>{if(h!==head&&h.parent===upperBody)try{connectHeadToSupport(h);}catch(e){}});
  console.log('[Têtes] décalages : classiques',HEAD_OFFSET_STANDARD_LDU,'LDU, moulées',HEAD_OFFSET_MOLDED_LDU,'LDU');
};
function connectHeadToSupport(head){
  if(!head)throw new Error('La tête sélectionnée est indisponible pour le raccord.');
  if(!torsoConnectorRoot)throw new Error('Le tenon du cou sur le torse est indisponible.');
  if(head.parent!==upperBody)upperBody.add(head);

  // Le torse est retourné dans le repère du personnage (rotation X = PI).
  // Son tenon pointe donc vers -Y dans le monde. Le socket local de la tête
  // doit être orienté +Y pour que le sommet de la tête reste vers le haut.
  // Un axe -Y retournait les têtes classiques sous le cou.
  const parentConnectors=verticalConnectors(torsoConnectorRoot,'stud','output',1);
  const childConnectors=verticalConnectors(head,'socket','input',1);
  const match=BrickConnectors.findCompatible(parentConnectors,childConnectors);
  if(!match)throw new Error('Aucun raccord vertical compatible entre le tenon du torse et le socket de tête.');

  // L'algorithme de connexion calcule l'insertion avec le MINIMUM des deux
  // profondeurs. Le tenon du torse ayant souvent une profondeur détectée nulle,
  // modifier uniquement `depth` ne changeait donc pas la hauteur réelle.
  // On raccorde d'abord les axes mécaniques, puis on applique un décalage explicite
  // dans le repère vertical du personnage (1 LDU = LDRAW_SCALE unités du jeu).
  BrickConnectors.connect(torsoConnectorRoot,match.parent,head,match.child);

  // Les pièces standard du dossier assets/heads ont leur col légèrement trop bas
  // par rapport au point de connexion détecté : on remonte le modèle entier.
  // Les têtes moulées (assets/custom_heads) ont au contraire leur base plus haute :
  // on les descend légèrement. Ces offsets sont indépendants des profondeurs
  // déclarées par les connecteurs et fonctionnent même si celles-ci valent zéro.
  // Réglage fin (en LDU, + = vers le haut) : classiques +15, moulées -9.
  const verticalOffsetLDU=head.userData.moldedHead?HEAD_OFFSET_MOLDED_LDU:HEAD_OFFSET_STANDARD_LDU;
  head.position.y+=verticalOffsetLDU*LDRAW_SCALE;
  head.updateMatrix();
  head.updateMatrixWorld(true);
  return head;
}

function prepareNeckwearModel(object,definition){
  object.name='LDrawNeckwear-'+definition.file;
  object.rotation.x=Math.PI;
  object.scale.setScalar(LDRAW_SCALE);
  prepareCharacterModel(object,null);
  registerColorZones(object,'neck',definition.file,null);
  // Les pièces 12609/12610 sont des accessoires traversés par la tige du cou.
  // Leur anneau de maintien est centré à l'origine, entre y=0 et y=-3 LDU.
  // Il ne porte pas de tenon supérieur : la tête utilise le tenon du torse au-dessus.
  object.userData.legoConnectors=[{
    name:'ninja-turtle-neck-ring',
    type:'socket',role:'input',
    position:[0,0,0],axis:[0,1,0],up:[0,0,1],
    radius:6,diameter:12,depth:12,confidence:1
  }];
  return object;
}
window.connectCharacterNeckPreview=(neck,head)=>{
  if(!torsoConnectorRoot)throw new Error('Le support du cou est indisponible.');
  if(neck){
    if(neck.parent!==upperBody)upperBody.add(neck);
    connectCharacterPart(torsoConnectorRoot,neck);
  }
  if(head)connectHeadToSupport(head);
  return true;
};

function installHeadModel(model,head){
  if(!torsoConnectorRoot){
    throw new Error('Impossible de raccorder la tête : le connecteur du torse est indisponible.');
  }

  prepareCharacterModel(model,headMaterial);
  registerColorZones(model,'head',head.file,headMaterial,{skipCodes:['0']});   // le noir (code 0) reste l'encre du visage
  model.name=head.customHead?'LDrawCustomHead':'LDrawHead';
  model.userData.moldedHead=!!head.customHead;
  model.rotation.x=Math.PI;
  model.scale.setScalar(LDRAW_SCALE);

  const detectedConnectors=BrickConnectors.detect(model);

  // Conserver les tenons du sommet pour les cheveux et les casques.
  model.userData.accessoryStuds=detectedConnectors.filter(connector=>
    connector.type==='stud'&&connector.role==='output'
  );

  let neckConnectors;

  if(head.customHead){
    const connectorPosition=
      Array.isArray(head.connectorPosition)&&
      head.connectorPosition.length===3&&
      head.connectorPosition.every(Number.isFinite)
        ?head.connectorPosition
        :[0,0,0];

    // Les connecteurs personnalisés gardent leur position déclarée, mais utilisent
    // le même sens vertical que le standard du personnage.
    const neckSocket={
      name:'custom-head-neck-socket',type:'socket',role:'input',
      position:connectorPosition,axis:[0,1,0],up:[0,0,1],
      radius:6,diameter:12,depth:4,confidence:1
    };
    model.userData.legoConnectors=[neckSocket];
    neckConnectors=model.userData.legoConnectors;
  }else{
    // Les têtes classiques LDraw, notamment les familles 3626 et 28621, partagent
    // le même raccord mécanique : origine au centre du col, ouverture au plan y=0.
    // La détection automatique par anneaux échoue fréquemment sur les variantes
    // imprimées (géométrie découpée en sous-pièces) ou choisit un faux socket.
    // Un connecteur canonique garantit une position et une orientation cohérentes.
    const neckSocket={
      name:'standard-minifig-head-neck-socket',
      type:'socket',role:'input',
      position:[0,0,0],axis:[0,1,0],up:[0,0,1],
      radius:6,diameter:12,depth:4,confidence:1
    };
    model.userData.legoConnectors=[neckSocket];
    neckConnectors=model.userData.legoConnectors;
  }

  upperBody.add(model);

  try{
    connectHeadToSupport(model);
  }catch(error){
    upperBody.remove(model);
    throw error;
  }

  registerFigureMaterial(headMaterial);

  // Lisser après la détection : celle-ci utilise les normales d'origine.
  if(head.smoothNormals!==false){
    try{
      smoothModelNormals(model);
    }catch(error){
      console.warn(
        'Lissage des normales impossible pour « '+head.name+' » :',
        error
      );
    }
  }
}
async function loadCharacterModels(){
  const [bodyModel,legsModel]=await Promise.all([
    loadCharacterAsset(
      {url:'assets/'+TORSO_MODELS[0].directory+'/'+TORSO_MODELS[0].file,
        file:TORSO_MODELS[0].file,library:TORSO_MODELS[0].library||'official',separateObjects:true},
      'du torse'
    ),
    loadCharacterAsset(
      {url:'assets/'+LEG_MODELS[0].directory+'/'+LEG_MODELS[0].file,file:LEG_MODELS[0].file,library:LEG_MODELS[0].library,separateObjects:true},
      'des hanches et des jambes'
    )
  ]);
  if(bodyModel){
    try{
      const rig=installBodyModel(bodyModel,0);
      bodyModels.set(0,rig);
      activateTorsoModel(0,rig);
    }
    catch(error){console.error('Installation du modèle du torse impossible :',error);}
  }
  if(legsModel){
    try{
      installLegsModel(legsModel,0);
      legModels.set(0,legsModel);
      activateLegModel(0,legsModel);
    }
    catch(error){console.error('Installation du modèle des hanches et des jambes impossible :',error);}
  }
  if(HEAD_MODELS.length){
    const headModel=await loadHeadModel(initialHeadIndex);
    if(headModel){
      setVisFp(headModel,true);
      faceI=requestedFaceI=initialHeadIndex;
      drawFace();
      updateHairVisibility();
    }
  }
  if(window.hudInvalidate)window.hudInvalidate(true);
}
characterModelsPromise=loadCharacterModels();
async function loadHeldItem(index){
  if(heldItems.has(index))return heldItems.get(index);
  if(heldItemLoads.has(index))return heldItemLoads.get(index);
  const item=ITEM_MODELS[index];
  const request=(async()=>{
    await characterModelsPromise;
    const model=await loadCharacterAsset(
      {url:'assets/'+item.directory+'/'+item.file,file:item.file,library:item.library||'official'},
      '« '+item.name+' »'
    );
    if(!model)return null;
    try{
      prepareCharacterModel(model,itemMaterial);
      const hand=characterHands[0];
      if(!hand)throw new Error('La main droite du personnage est indisponible.');
      model.userData.legoConnectors=item.gripConnector?[item.gripConnector]:BrickConnectors.detect(model);
      model.name='LDrawItem-'+item.file;
      model.visible=false;
      attachHeldItemToHand(hand,model);
      model.traverse(node=>{if(node.isMesh)node.castShadow=node.receiveShadow=true;});
      heldItems.set(index,model);
      registerFigureMaterial(itemMaterial);
      return model;
    }catch(error){
      console.error('Installation de l’item « '+item.name+' » impossible :',error);
      return null;
    }
  })();
  heldItemLoads.set(index,request);
  try{return await request;}
  finally{heldItemLoads.delete(index);}
}
async function cycleHeldItem(){
  if(!ITEM_MODELS.length)return;
  const request=++heldItemRequest;
  const next=heldItemIndex+1<ITEM_MODELS.length?heldItemIndex+1:-1;
  heldItems.forEach(model=>{model.visible=false;});
  heldItemIndex=next;
  if(next<0){
    if(typeof ui==='function')ui();
    return;
  }
  const model=await loadHeldItem(next);
  if(request!==heldItemRequest)return;
  if(!model){
    heldItemIndex=-1;
    if(typeof ui==='function')ui();
    return;
  }
  model.visible=true;
  if(typeof ui==='function')ui();
}
function registerHairMaterial(){
  if(typeof flashMaterials!=='undefined'&&typeof seenMaterials!=='undefined'&&!seenMaterials.has(hairMaterial)){
    seenMaterials.add(hairMaterial);flashMaterials.push({material:hairMaterial,color:hairMaterial.color.clone()});
  }
}
function prepareHairObject(style,object){
  let meshCount=0;
  const lines=[];
  object.traverse(mesh=>{
    if(mesh.isLine){lines.push(mesh);return;}
    if(!mesh.isMesh)return;
    meshCount++;
    if(mesh.material){
      const recolor=material=>material&&material.userData&&String(material.userData.code)==='16'?hairMaterial:material;
      mesh.material=Array.isArray(mesh.material)?mesh.material.map(recolor):recolor(mesh.material);
    }
    if(style==='first'||style==='25379'||style==='64798')mesh.geometry=smoothObjNormals(mesh.geometry);
    mesh.castShadow=mesh.receiveShadow=true;
  });
  lines.forEach(line=>line.parent.remove(line));
  if(!meshCount)throw new Error('Le fichier ne contient aucune surface visible.');
  registerHairMaterial();
}
function loadHairStyle(style){
  const asset=hairAssets.find(([name])=>name===style);
  if(!asset)return;
  const group=new THREE.Group();
  group.position.y=4.72;group.scale.setScalar(MM);
  group.visible=false;
  upperBody.add(group);hairGroups.set(style,group);
}
// Position (repère de upperBody) où une coiffure ou un casque se pose sur une tête donnée.
// Calcul unique, partagé avec les PNJ et les joueurs distants (network.js) : leur tête n'est pas celle du joueur local.
function hairPositionForHead(activeHead){
  if(!activeHead)throw new Error('Impossible de raccorder la coiffure : la tête sélectionnée est indisponible.');
  upperBody.updateMatrixWorld(true);
  activeHead.updateMatrixWorld(true);
  const connector=(activeHead.userData.accessoryStuds||activeHead.userData.legoConnectors||[])
    .filter(candidate=>candidate.type==='stud'&&candidate.role==='output')
    .map(candidate=>({
      candidate,
      position:new THREE.Vector3(...candidate.position).applyMatrix4(activeHead.matrix),
      axis:new THREE.Vector3(...candidate.axis).transformDirection(activeHead.matrix)
    }))
    .filter(match=>match.axis.y>.9)
    .sort((a,b)=>b.position.y-a.position.y)[0];
  if(connector){
    // Tête standard : raccord mécanique précis sur le tenon supérieur.
    return connector.position.clone()
      .addScaledVector(connector.axis,-connector.candidate.depth*LDRAW_SCALE);
  }

  // Les têtes moulées (cheveux/forme intégrés) n'ont généralement pas de tenon
  // supérieur. Leur seul connecteur est celui du cou : on ajuste donc le casque
  // sur le sommet réel de la géométrie au lieu de le laisser à une hauteur fixe.
  const upperInverse=upperBody.matrixWorld.clone().invert();
  const headBounds=new THREE.Box3().makeEmpty();
  activeHead.traverse(node=>{
    if(!node.isMesh||!node.geometry) return;
    if(!node.geometry.boundingBox)node.geometry.computeBoundingBox();
    if(!node.geometry.boundingBox)return;
    const toUpper=upperInverse.clone().multiply(node.matrixWorld);
    headBounds.union(node.geometry.boundingBox.clone().applyMatrix4(toUpper));
  });
  if(headBounds.isEmpty())throw new Error('Impossible de calculer le sommet de la tête moulée.');
  return new THREE.Vector3(
    (headBounds.min.x+headBounds.max.x)*.5,
    headBounds.max.y-.025,
    (headBounds.min.z+headBounds.max.z)*.5
  );
}
window.getHairPositionForHead=hairPositionForHead;
function snapLDrawHairToHead(group){
  group.position.copy(hairPositionForHead(headModels.get(faceI<HEAD_MODELS.length?faceI:initialHeadIndex)));
}
hairAssets.forEach(([style])=>loadHairStyle(style));
function loadHelmetStyle(file){
  const group=new THREE.Group();
  group.position.y=4.72;group.scale.setScalar(MM);
  group.visible=false;
  upperBody.add(group);helmetGroups.set(file,group);
}
helmetAssets.forEach(([file])=>loadHelmetStyle(file));
function ensureHairLoaded(style){
  const group=hairGroups.get(style),entry=hairAssets.find(([name])=>name===style),asset=entry&&entry[1];
  if(!group||!asset)return Promise.resolve(null);
  if(group.userData.loaded)return Promise.resolve(group);
  if(group.userData.promise)return group.userData.promise;
  group.userData.loading=true;
  const load=asset.format==='dat'?loadDatModel(asset):new Promise((resolve,reject)=>{
    new THREE.OBJLoader().load(asset.url,resolve,undefined,reject);
  });
  group.userData.promise=load.then(async object=>{
    if(asset.format==='dat'){
      await characterModelsPromise;
      object.rotation.x=Math.PI;
      group.scale.setScalar(LDRAW_SCALE);
      snapLDrawHairToHead(group);
    }
    prepareHairObject(style,object);
    registerColorZones(object,'hair',style,hairMaterial);
    group.add(object);
    group.userData.loaded=true;group.userData.loading=false;
    setVisFp(group,selectedHairStyle===style&&!hasIntegratedHeadHair());
    return group;
  }).catch(error=>{
    group.userData.loading=false;group.userData.promise=null;
    console.error('Chargement du modèle de cheveux impossible :',asset.url,error);
    return null;
  });
  return group.userData.promise;
}
window.loadCharacterHair=ensureHairLoaded;   // précharge une coiffure sans la sélectionner (aperçus du menu)
window.setCharacterHairStyle=style=>{
  selectedHelmetFile='none';
  selectedHairStyle=style;
  updateHairVisibility();
  const group=hairGroups.get(style);
  if(group&&group.userData.loaded){
    try{snapLDrawHairToHead(group);}catch(e){}   // la tête a pu changer depuis le chargement
    return;
  }
  ensureHairLoaded(style);
};
async function ensureHelmetLoaded(file){
  const group=helmetGroups.get(file),entry=helmetAssets.find(([name])=>name===file),asset=entry&&entry[1];
  if(!group||!asset)return null;
  if(group.userData.loaded)return group;
  if(group.userData.promise)return group.userData.promise;
  group.userData.loading=true;
  group.userData.promise=loadDatModel(asset).then(async object=>{
    await characterModelsPromise;
    object.rotation.x=Math.PI;
    group.scale.setScalar(LDRAW_SCALE);
    try{snapLDrawHairToHead(group);}catch(error){
      group.position.set(0,4.72,0);
      console.warn('Raccord du casque impossible, placement standard utilisé :',file,error);
    }
    prepareHairObject('helmet',object);
    registerColorZones(object,'helmet',file,hairMaterial);
    group.add(object);
    group.userData.loaded=true;group.userData.loading=false;
    setVisFp(group,selectedHelmetFile===file);
    return group;
  }).catch(error=>{
    group.userData.loading=false;group.userData.promise=null;
    console.error('Chargement du casque impossible :',asset.url,error);
    return null;
  });
  return group.userData.promise;
}
window.loadCharacterHelmet=ensureHelmetLoaded;
window.setCharacterHelmet=async file=>{
  // Refus explicite : aucun casque ne doit pouvoir être équipé sur une tête moulée.
  if(file!=='none'&&hasIntegratedHeadHair())return false;
  if(file!=='none'&&!helmetGroups.has(file)){
    console.error('[Casques] Modèle inconnu :',file);
    return false;
  }
  if(file!=='none'&&!await ensureHelmetLoaded(file))return false;
  // La tête peut avoir changé pendant le chargement asynchrone du casque.
  if(file!=='none'&&hasIntegratedHeadHair())return false;
  selectedHelmetFile=file;
  selectedHairStyle='none';
  updateHairVisibility();
  if(window.hudInvalidate)window.hudInvalidate(true);
  return true;
};
window.setCharacterHairColor=color=>{
  const c=lin(color);
  hairMaterial.color.copy(c);
  if(typeof flashMaterials!=='undefined'){
    const entry=flashMaterials.find(item=>item.material===hairMaterial);
    if(entry)entry.color.copy(c);
  }
};
const pl={x:0,y:BASE,z:6,vy:0,heading:0,walk:0};

// Contrôles
const k={};let yaw=0.4,pitch=.45,dist=16,build=false,type=1,color=0,rot=false,firstPersonVisualActive=false;
const FIRST_PERSON_DIST=1.02;
// Plage d'inclinaison de la caméra, partagée par la souris (glisser ou verrouillage), le tactile et le clavier (app.js).
// pitch > 0 : on regarde vers le bas (3e personne : caméra au-dessus) · pitch < 0 : on regarde vers le haut (caméra sous la tête).
// ±1,5 rad (≈ ±86°) : la verticale exacte est évitée pour ne pas perdre le lacet. Avant : 3e personne 0,05…1,4 (impossible de passer
// sous l'horizontale) et 1re personne ±1,35.
const CAM_PITCH_MIN=-1.5,CAM_PITCH_MAX=1.5;
const clampPitch=p=>Math.max(CAM_PITCH_MIN,Math.min(CAM_PITCH_MAX,p));
const isFirstPerson=()=>dist<=FIRST_PERSON_DIST;
function syncFirstPersonVisual(){const active=isFirstPerson();firstPersonVisualActive=active;if(window.setCharacterFirstPerson)window.setCharacterFirstPerson(active);document.body.classList.toggle('first-person',active);}
function requestFirstPersonLock(){if(isFirstPerson()&&document.pointerLockElement!==renderer.domElement&&renderer.domElement.requestPointerLock){try{const result=renderer.domElement.requestPointerLock();if(result&&typeof result.catch==='function')result.catch(()=>{});}catch(e){}}}
document.addEventListener('pointerlockchange',()=>{if(document.pointerLockElement===renderer.domElement){down=null;releaseKeys();}});
let composer=null,fxaa=null,useFX=true;
addEventListener('keydown',e=>{const c=e.key.toLowerCase();
  if(e.target instanceof HTMLElement&&e.target.closest('#bar,#charPanel'))return;
  if(e.ctrlKey||e.metaKey||e.altKey)return;   // Ctrl+R / Ctrl+F… ne doivent pas casser le personnage ni changer de visage
  k[c]=1;
  if(c==='e'&&!e.repeat&&window.VehicleSystem)window.VehicleSystem.toggle();
  if(c===' ')e.preventDefault();
  if(c==='b')setBuildMode(!build);
  if(c==='c')color=(color+1)%COLORS.length,ui();
  if(c==='i'&&!e.repeat)cycleHeldItem().catch(error=>console.error('Changement d’item impossible :',error));
  if(c==='r'&&!e.repeat&&build){rot=((Number(rot)||0)+1)%4;if(typeof ui==='function')ui();}
  if(c==='t'&&!e.repeat)nextTexture();
  if(c==='f'&&!e.repeat)nextFace();
  if(c==='g')useFX=!useFX,ui();
  if(c==='n')newWorld();
  if(c==='+'||c==='=')fscale=Math.min(1.8,fscale+.1),drawFace();
  if(c==='-')fscale=Math.max(.5,fscale-.1),drawFace();
  const digit=/^(?:Digit|Numpad)([1-4])$/.exec(e.code);   // e.code : marche aussi en AZERTY (où 1-4 exigent Maj, donc « courir »)
  if(digit){if(window.BrickBuilder)window.BrickBuilder.selectIndex(+digit[1]-1).then(()=>{if(typeof ui==='function')ui();}).catch(error=>console.warn('Sélection de pièce impossible :',error));else type=+digit[1]-1,ui();}});
addEventListener('keyup',e=>k[e.key.toLowerCase()]=0);
const releaseKeys=()=>Object.keys(k).forEach(key=>k[key]=0);   // fenêtre perdue (Alt+Tab…) : plus de touche « coincée »
addEventListener('blur',releaseKeys);document.addEventListener('visibilitychange',()=>{if(document.hidden)releaseKeys();});
addEventListener('wheel',e=>{if(e.target instanceof Element&&e.target.closest('#bar,#help,#charPanel'))return;dist=Math.max(.08,Math.min(40,dist+e.deltaY*.02));syncFirstPersonVisual();if(isFirstPerson())requestFirstPersonLock();else if(document.pointerLockElement===renderer.domElement)document.exitPointerLock();},{passive:true});   // le zoom active/désactive la première personne et son verrouillage souris
addEventListener('contextmenu',e=>e.preventDefault());
let down=null;const mouse=new THREE.Vector2(),rc=new THREE.Raycaster();
renderer.domElement.addEventListener('pointerdown',e=>{mouse.set(e.clientX/innerWidth*2-1,-(e.clientY/innerHeight)*2+1);if(isFirstPerson()&&e.pointerType!=='touch'){requestFirstPersonLock();down=null;return;}down={x:e.clientX,y:e.clientY,b:e.button,m:0};});   // clic dans la vue subjective : capture de la souris
addEventListener('pointermove',e=>{
  mouse.set(e.clientX/innerWidth*2-1,-(e.clientY/innerHeight)*2+1);
  if(document.pointerLockElement===renderer.domElement){yaw-=e.movementX*.0026;pitch=clampPitch(pitch+e.movementY*.0026);return;}
  if(down){const dx=e.clientX-down.x,dy=e.clientY-down.y;down.m+=Math.abs(dx)+Math.abs(dy);
    yaw-=dx*.006;pitch=clampPitch(pitch+dy*.005);down.x=e.clientX;down.y=e.clientY;}});
addEventListener('pointercancel',()=>{down=null;});
addEventListener('pointerup',()=>{
  if(down&&down.m<6&&build){down.b===2?removeAt():place();} down=null;});

function overlap(a,b){const e=.01;return a.x-a.w/2<b.x+b.w/2-e&&a.x+a.w/2>b.x-b.w/2+e&&a.z-a.d/2<b.z+b.d/2-e&&a.z+a.d/2>b.z-b.d/2+e&&a.y<b.y+b.h-e&&a.y+a.h>b.y+e;}
const rayBox=new THREE.Box3();
function rayBrickGroups(ray){   // pré-filtre : seules les pièces dont la boîte est traversée par le rayon sont testées (avant : tous les maillages, à chaque image)
  const out=[];
  for(const b of bricks){
    rayBox.min.set(b.x-b.w/2,b.y,b.z-b.d/2);rayBox.max.set(b.x+b.w/2,b.y+b.h+SH,b.z+b.d/2);
    if(ray.intersectsBox(rayBox))out.push(b.g);
  }
  return out;
}
function aim(){
  rc.setFromCamera(mouse,cam);
  const hb0=rc.intersectObjects(rayBrickGroups(rc.ray),true)[0],tr=rayTerrain(rc.ray,90);
  let h=null;if(hb0&&(!tr||hb0.distance<=tr.t))h=hb0;else if(tr)h={point:tr.point,face:{normal:tr.normal},object:null};
  if(!h)return null;
  const [,w0,d0,hh]=TYPES[type], w=rot?d0:w0, d=rot?w0:d0;
  const nrm=h.face.normal.clone();let ho=h.object;while(ho&&!ho.userData.brick)ho=ho.parent;const hb=ho&&ho.userData.brick;
  if(hb&&h.point.y>hb.y+hb.h+.02&&Math.abs(nrm.y)<.9)nrm.set(0,1,0);  // flanc d'un tenon = dessus de la brique
  const p=h.point.clone();
  if(nrm.y<.5){p.x+=nrm.x*w/2;p.z+=nrm.z*d/2;}
  const cx=Math.round(p.x-w/2)+w/2, cz=Math.round(p.z-d/2)+d/2;
  const y=nrm.y>.5?(hb?hb.y+hb.h:Math.round(h.point.y/P)*P):Math.floor((h.point.y+.01)/P)*P;
  const box={x:cx,y,z:cz,w,d,h:hh};
  const ok=y>=terrMax(cx-w/2,cz-d/2,w,d)-.001&&!bricksNear(cx-w/2,cz-d/2,cx+w/2,cz+d/2).some(b=>overlap(box,b))&&
    !(overlap(box,{x:pl.x,z:pl.z,w:1,d:1,y:pl.y,h:characterHeight-.1}));
  return {box,ok,hit:h};
}
function place(){if(window.BrickBuilder){window.BrickBuilder.place();return;}const a=aim();if(a&&a.ok){
  const b=a.box,spec={w:b.w,d:b.d,h:b.h,x:b.x,y:b.y,z:b.z,color:COLORS[color]},key=chunkKeyForWorld(b.x,b.z);
  if(!placedBricks.has(key))placedBricks.set(key,[]);
  placedBricks.get(key).push(spec);placedVersion++;addBrick(b.w,b.d,b.h,b.x,b.y,b.z,COLORS[color],spec);
}}
function removeAt(){
  if(window.BrickBuilder&&window.BrickBuilder.removeAt())return;
  rc.setFromCamera(mouse,cam);const h=rc.intersectObjects(rayBrickGroups(rc.ray),true)[0];if(!h)return;
  let o=h.object;while(o&&!o.userData.brick)o=o.parent;if(!o)return;
  const b=o.userData.brick;forgetPlacedBrick(b);removeBrick(b);
}
let ghost=null,gKey='';
function updateGhost(){
  if(window.BrickBuilder){window.BrickBuilder.updateGhost();return;}
  const a=build&&aim();
  if(!a){if(ghost)ghost.visible=false;return;}
  const b=a.box,key=[b.w,b.d,b.h,color,a.ok].join();
  if(key!==gKey){if(ghost)scene.remove(ghost);ghost=brickMesh(b.w,b.d,b.h,a.ok?COLORS[color]:Palette.game.ghostInvalid,true);
    ghost.traverse(o=>o.castShadow=false);scene.add(ghost);gKey=key;}
  ghost.visible=true;ghost.position.set(b.x,b.y,b.z);
}

// Collisions
function blocked(x,y,z){
  if(window.BrickBuilder&&BrickBuilder.blocksPlayer(x,y,z))return true;
  for(let ix=Math.floor(x-R+HALF);ix<=Math.floor(x+R+HALF);ix++)for(let iz=Math.floor(z-R+HALF);iz<=Math.floor(z+R+HALF);iz++){
    const L=cellL(ix,iz);if(L*P>y+STEP+.001)return true;}   // pente trop haute
  return bricksNear(x-R,z-R,x+R,z+R).some(b=>x+R>b.x-b.w/2&&x-R<b.x+b.w/2&&z+R>b.z-b.d/2&&z-R<b.z+b.d/2&&b.y+b.h>y+STEP&&b.y<y+characterHeight);
}
function staticGroundHeight(x,y,z){let g=0;
  for(let ix=Math.floor(x-R+HALF);ix<=Math.floor(x+R+HALF);ix++)for(let iz=Math.floor(z-R+HALF);iz<=Math.floor(z+R+HALF);iz++){
    const L=cellL(ix,iz);if(L>=1&&L*P<=y+STEP+.001&&L*P>g)g=L*P;}
  for(const b of bricksNear(x-R,z-R,x+R,z+R)){const t=b.y+b.h;
    if(t<=y+STEP&&t>g&&x+R>b.x-b.w/2&&x-R<b.x+b.w/2&&z+R>b.z-b.d/2&&z-R<b.z+b.d/2)g=t;}
  return g;}
window.getStaticGroundHeight=staticGroundHeight;
function ground(x,y,z){let g=staticGroundHeight(x,y,z);
  if(window.BrickBuilder)g=BrickBuilder.groundHeight(x,y,z,g);
  return g;}

// Interface
const bar=document.getElementById('bar');
const modeBtn=document.getElementById('modeBtn'),modeName=document.getElementById('modeName'),
      buildTools=document.getElementById('buildTools'),classicTools=document.getElementById('classicTools'),
      buildPanel=document.getElementById('buildPanel'),colorBtn=document.getElementById('colorBtn');
const colorChip=document.getElementById('colorChip'),colorName=document.getElementById('colorName');
const pieceBtn=document.getElementById('pieceBtn'),pieceName=document.getElementById('pieceName');
const settingsBtn=document.getElementById('settingsBtn');
const settingsPanel=document.getElementById('settingsPanel'),fxToggle=document.getElementById('fxToggle');
const rotationToggle=document.getElementById('rotationToggle');
const typeOptions=document.getElementById('typeOptions'),colorOptions=document.getElementById('colorOptions');
const typeButtons=[],colorButtons=[];
// Diagnostic de performance des personnages : dans la console, `__charStats()` affiche pour le joueur (et `__charStats(objet3D)` pour
// n'importe quelle figurine) le nombre de maillages visibles, d'appels de dessin (un par groupe de matériau), de triangles et de
// matériaux, plus les compteurs du dernier rendu (renderer.info). Un appel de dessin de figurine est payé à chaque passe : ombre,
// image, normales SSAO (et profondeur selon la version de three.js).
window.__charStats=function(root){
  root=root||(typeof fig!=='undefined'?fig:null);
  if(!root){console.warn('[Perf] aucune figurine.');return null;}
  const shown=o=>{for(;o;o=o.parent){if(!o.visible)return false;if(o===root)return true;}return true;};
  const materials=new Set();let meshes=0,calls=0,tris=0;
  root.traverse(o=>{
    if(!o.isMesh||!shown(o))return;
    meshes++;const g=o.geometry,count=g.index?g.index.count:g.attributes.position.count;
    const groups=Array.isArray(o.material)?(g.groups&&g.groups.length?g.groups.length:o.material.length):1;
    calls+=groups;tris+=count/3;
    (Array.isArray(o.material)?o.material:[o.material]).forEach(m=>materials.add(m));
  });
  const r=renderer.info.render,out={maillages:meshes,appelsParPasse:calls,triangles:Math.round(tris),materiaux:materials.size,
    sceneDernierRendu:{appels:r.calls,triangles:r.triangles},geometries:renderer.info.memory.geometries,programmes:renderer.info.programs?renderer.info.programs.length:0};
  console.table(out);return out;
};
