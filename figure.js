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
    headModelsByFile.set(key,Object.assign({directory:preset.directory||(preset.customHead?'custom_heads':'heads'),customHead:!!preset.customHead},preset));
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
// Plusieurs sources historiques peuvent déclarer la même pièce (catalog.js et
// BRICKWORLD_PRESET_PARTS). Une seule carte par fichier dans les menus.
function uniquePartModels(models){
  const seen=new Set();
  return models.filter(part=>{
    const key=String(part&&part.file||'').toLowerCase();
    if(!key||seen.has(key))return false;
    seen.add(key);return true;
  });
}
const TORSO_MODELS=uniquePartModels([
  {file:'76382.dat',name:'Minifig Torso with Arms and Hands',directory:'body',library:'official'},
  ...((window.BRICKWORLD_PRESET_PARTS&&window.BRICKWORLD_PRESET_PARTS.torsos)||[]),
  ...(Array.isArray(window.BRICKWORLD_TORSOS)?window.BRICKWORLD_TORSOS:[])
    .filter(torso=>torso&&torso.file!=='76382.dat'&&!(window.BRICKWORLD_PART_MISSING&&window.BRICKWORLD_PART_MISSING(torso.file,'torsos',torso.directory||'body'))&&typeof torso.file==='string'&&/\.dat$/i.test(torso.file)&&typeof torso.name==='string'&&torso.name.trim())
    .map(torso=>Object.assign({directory:'body'},torso))
]);
const NECK_MODELS=[...(Array.isArray(window.BRICKWORLD_NECKWEAR)?window.BRICKWORLD_NECKWEAR:[]),...((window.BRICKWORLD_PRESET_PARTS&&window.BRICKWORLD_PRESET_PARTS.necks)||[])]
  .filter((part,index,list)=>part&&typeof part.file==='string'&&/\.dat$/i.test(part.file)&&typeof part.name==='string'&&part.name.trim()&&list.findIndex(other=>other&&String(other.file).toLowerCase()===String(part.file).toLowerCase())===index)
  .map(part=>Object.assign({directory:'neck'},part));
// Objets tenus en main (touche I) : uniquement les pistolets de assets/items (la hache n'est plus proposée).
// Si le catalogue window.BRICKWORLD_ITEMS décrit déjà l'une de ces pièces (nom, point de prise gripConnector…), ses réglages sont conservés.
const GUN_FILES=['2562.dat','6123.dat','13608.dat','95199.dat'];
const ITEM_MODELS=GUN_FILES.map(file=>{
  const catalog=(Array.isArray(window.BRICKWORLD_ITEMS)?window.BRICKWORLD_ITEMS:[])
    .find(item=>item&&typeof item.file==='string'&&item.file.toLowerCase()===file);
  return Object.assign({library:'official',name:'Pistolet '+file.replace(/\.dat$/i,'')},catalog||{},{file,directory:'items'});
});
// Assemblages tenus en main (JSON exporté par le constructeur : { kind:'assembly', specs:[{id,color,matrix}…] }).
// Le Minikit est cherché dans assets/items/Minikit.json. D'autres assemblages : window.addHeldAssembly({name,url}) → index à passer à loadHeldItem.
ITEM_MODELS.push({kind:'assembly',library:'official',name:'Minikit',file:'Minikit.json',directory:'items'});
window.addHeldAssembly=({name,url,library})=>ITEM_MODELS.push({kind:'assembly',library:library||'official',name:name||'Assemblage',url,file:String(url||'').split('/').pop(),directory:'items'})-1;
const LEG_MODELS=uniquePartModels([
  {file:'73200b.dat',name:'Jambes standard',directory:'legs',library:'official'},   // dossier assets/legs comme tous les pantalons (avant : 'body', copie du torse par défaut)
  ...((window.BRICKWORLD_PRESET_PARTS&&window.BRICKWORLD_PRESET_PARTS.legs)||[]),
  ...(Array.isArray(window.BRICKWORLD_LEGS)?window.BRICKWORLD_LEGS:[])
    .filter(legs=>legs&&typeof legs.file==='string'&&/\.dat$/i.test(legs.file)&&typeof legs.name==='string'&&legs.name.trim())
    .map(legs=>Object.assign({directory:'legs'},legs))
]);
const FACES=HEAD_MODELS.map(head=>head.name);
const defaultHeadIndex=HEAD_MODELS.findIndex(head=>head.file.toLowerCase()==='3626bp01.dat');
if(!HEAD_MODELS.length)console.error('[Têtes] Aucun modèle trouvé dans les catalogues de têtes.');
const initialHeadIndex=defaultHeadIndex>=0?defaultHeadIndex:0;
let faceI=initialHeadIndex,requestedFaceI=initialHeadIndex,characterModelsPromise=null,headRequest=0,
    legIndex=0,legRequest=0,characterLegOffset=0,characterHeight=4.9,torsoBottomY=null,activeLegModel=null,
    torsoIndex=0,torsoRequest=0,selectedHelmetFile='none',selectedNeckFile='none',neckRequest=0,activeNeckModel=null;
const headModels=new Map(),headLoads=new Map(),legModels=new Map(),legLoads=new Map(),
    bodyModels=new Map(),bodyLoads=new Map(),neckModels=new Map(),neckLoads=new Map();
window.characterHasHips=()=>!!(activeLegModel&&activeLegModel.userData&&activeLegModel.userData.hasHipsPlate);   // les jambes actuelles ont-elles une plaque de hanches séparée ?
window.characterPartMaterials={get hands(){return [bodyHandMaterial];},get hips(){return [hipsPlateMat];},get legs(){return [hipsMat,battleDroidLegMat];}};   // lu par network.js pour recolorer les avatars distants
// Objet 3D déjà chargé d'une pièce (aperçus du menu : une pièce seule, sans le reste du personnage). null si pas encore chargée.
window.getCharacterPartObject=(kind,file)=>{
  if(kind==='torso'){const i=TORSO_MODELS.findIndex(t=>t.file===file),rig=i<0?null:bodyModels.get(i);return rig?rig.group:null;}
  if(kind==='legs'){const i=LEG_MODELS.findIndex(l=>l.file===file);return i<0?null:(legModels.get(i)||null);}
  if(kind==='neck')return neckModels.get(file)||null;
  if(kind==='hair'){const g=hairGroups.get(file);return g&&g.userData.loaded?g:null;}
  return null;
};
window.getCharacterDimensions=()=>{
  // hip : hauteur (repère de la figurine) du pivot des hanches, utile pour asseoir le personnage (voiture, siège…)
  let hip=1.45;try{hip=(activeLegModel?activeLegModel.position.y:0)+(activeLegModel&&activeLegModel.userData.battleDroidLegs?droidLegU:hipsU).uLegPivot.value;}catch(_){}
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
  setVisFp(face,imported);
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
  const droidTorso=isBattleDroidTorso(TORSO_MODELS[torsoIndex]);
  const mechanicalHead=HEAD_MODELS[index].file==='30378.dat';
  const compatible=droidTorso===mechanicalHead;
  headModels.forEach(head=>setVisFp(head,false));
  if(compatible){
    try{connectHeadToSupport(model);}catch(error){
      console.error('[Têtes] Raccord de la tête au cou impossible :',HEAD_MODELS[index].file,error);
      return false;
    }
    setVisFp(model,true);
    model.userData.awaitingBattleDroidTorso=false;
  }else{
    // Les deux familles de têtes restent sélectionnables pendant les changements
    // de personnage, mais une tête incompatible attend le torse correspondant.
    // Cela évite de tenter un raccord mécanique sur un tenon standard (ou inversement).
    model.visible=false;
    model.userData.awaitingBattleDroidTorso=mechanicalHead;
    connectHeadToReferenceTorso(model);
  }
  faceI=requestedFaceI=imported?FACES.length:index;
  // Les têtes moulées (cheveux/forme intégrés) ne sont pas compatibles avec les casques.
  // Désélectionne aussi le casque actif : le menu et le personnage restent synchronisés.
  if(hasIntegratedHeadHair())selectedHelmetFile='none';
  updateHairVisibility();
  setVisFp(face,!!imported);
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
const legPatch=(sh,norm,withEnable=false,u=hipsU)=>{Object.assign(sh.uniforms,u);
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
// Jambes du droïde : uniformes PROPRES (seuils/pivot de leur géométrie), qui partagent seulement les angles uAL/uAR avec hipsU.
// Les seuils ne doivent jamais passer par hipsU : ce serait l'état global de toutes les figurines (aperçus du menu compris).
const droidLegU={uAL:hipsU.uAL,uAR:hipsU.uAR,uLegMin:{value:1.1},uLegMax:{value:1.7},uLegPivot:{value:1.45}};
const hipsMat=plastic(Palette.defaults.body);hipsMat.onBeforeCompile=sh=>legPatch(sh,true);
// Jambes mécaniques 30376 : mêmes uniformes d'animation que les jambes classiques, mais pivot et seuils propres au droïde
// (réglés dans alignLegsToTorso) ; la partie haute (clip + pont) reste fixe, chaque jambe pivote autour de la barre de hanches.
const battleDroidLegMat=plastic(Palette.defaults.body);battleDroidLegMat.onBeforeCompile=sh=>legPatch(sh,true,false,droidLegU);
// Plaque de hanches (3815*) : matériau animé identique aux jambes, mais recolorable séparément (menu Personnage > Jambes).
const hipsPlateMat=plastic(Palette.defaults.body);hipsPlateMat.onBeforeCompile=sh=>legPatch(sh,true);
function hipsDepthMaterial(u=hipsU){
  const material=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
  material.onBeforeCompile=sh=>legPatch(sh,false,false,u);
  return material;
}
// Décalques courbes des faces avant (+Z) et arrière (-Z).
upperBody.add(face);drawFace();
const mkArm=()=>{const g=new THREE.Group();upperBody.add(g);return g;};
const legs=[{rotation:{x:0}},{rotation:{x:0}}], arms=[mkArm(),mkArm()];
const bodyTorsoMaterial=plastic(Palette.defaults.body);
const bodySleeveMaterial=plastic(Palette.defaults.body),bodyHandMaterial=plastic(Palette.defaults.hand);
const hairMaterial=plastic(Palette.defaults.hair),itemMaterial=plastic(Palette.game.itemDefault),hairGroups=new Map(),helmetGroups=new Map();
const characterHands=[];
window.getCharacterRightHand=()=>characterHands[0]||null;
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
  set(face);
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
  fetch(LDRAW_LIBRARY+request.path,{cache:LDRAW_LOCAL?'no-store':'default'}).then(request.resolve,request.reject).finally(()=>{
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
        const remoteUrls=[];   // library.ldraw.org refuse les requêtes d'un autre site (CORS) : miroir GitHub Pages seulement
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
            const remoteUrls=[];   // library.ldraw.org : bloqué par CORS depuis localhost, inutile d'essayer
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
    // Avec separateObjects, LDrawLoader ne crée un groupe enfant QUE pour les sous-fichiers qui ne sont ni « Primitive » ni « Subpart »
    // (même test que isPrimitiveType du chargeur) : les autres sont fusionnés dans la géométrie du fichier racine, qui devient un maillage
    // enfant supplémentaire. Les torses imprimés « nus » (973p20, 973prf…) n'ont donc AUCUN groupe : avant, le décompte ne pouvait pas coïncider.
    const isObjectRef=ref=>{
      const sourceText=subobjectCache[String(resolved.get(ref)||'').toLowerCase()],header=sourceText&&/^\s*0\s+!LDRAW_ORG\s+(\S+)/m.exec(sourceText);
      return !header||!(/primitive/i.test(header[1])||header[1]==='Subpart');
    };
    const instances=ldrawInstances(text).filter(isObjectRef),groups=model.children.filter(child=>child.isGroup);
    if(groups.length!==instances.length){
      throw new Error('Le nombre de sous-pièces LDraw ne correspond pas aux références du modèle ('+groups.length+' groupes pour '+instances.length+' références).');
    }
    model.userData.ldrawPartInstances=instances.map((part,index)=>{
      groups[index].userData.ldrawPart=part;
      const sourcePath=resolved.get(part);
      if(sourcePath)groups[index].userData.ldrawSourceText=subobjectCache[sourcePath.toLowerCase()]||'';
      groups[index].userData.legoConnectors=BrickConnectors.detect(groups[index]);
      return {part,object:groups[index]};
    });
    if(!instances.length)model.userData.legoConnectors=BrickConnectors.detect(model);   // pièce simple : le modèle entier est la pièce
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
const ZONE_KEY_RE=/^(head|hair|helmet|neck|legs|torso|sleeves|hands):[A-Za-z0-9._\- ]{1,60}$/,ZONE_ID_RE=/^c\d{1,4}$/;
const zoneHex=color=>color.clone().convertLinearToSRGB().getHex();
function paintZone(zone,hex){
  if(hex==null)zone.material.color.copy(zone.base);else zone.material.color.copy(lin(hex));
  if(zone.material.userData&&zone.material.userData.ink){   // noir d'origine : mat ; recoloré : plastique brillant comme les autres couleurs
    zone.material.envMapIntensity=hex==null?0:LOOK.envMap;zone.material.roughness=hex==null?1:.5;
  }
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
// Noir « encre » : le code LDraw 0 est un gris bleuté foncé (#1B2A34) qui, avec les reflets du plastique, ne rend jamais un vrai noir.
// Toutes les pièces du corps (tête, torse, bras, mains, jambes, hanches, cou, coiffures, casques) reçoivent donc une copie noire mate de ce matériau.
const INK_CACHE=new WeakMap();
function blackInk(source){
  let ink=INK_CACHE.get(source);
  if(!ink){
    ink=source.clone();
    ink.color.set(0x000000);
    ink.envMapIntensity=0;
    ink.roughness=1;
    ink.metalness=0;
    ink.userData.ink=true;   // paintZone() lui rend un aspect plastique si le joueur la recolore
    INK_CACHE.set(source,ink);
  }
  return ink;
}
const isInkSource=source=>!!(source&&source.userData&&String(source.userData.code)==='0');
function prepareCharacterModel(object,material){
  const lines=[];
  let meshCount=0;
  object.traverse(node=>{
    if(node.isLine){lines.push(node);return;}
    if(!node.isMesh)return;
    meshCount++;
    // material : matériau du code 16 (null : on le laisse tel quel, ex. accessoires de cou). Les objets tenus (itemMaterial) gardent leur noir d'origine.
    const recolor=source=>{
      if(!source||!source.userData)return source;
      if(material&&String(source.userData.code)==='16')return material;
      if(material!==itemMaterial&&isInkSource(source))return blackInk(source);
      return source;
    };
    node.material=Array.isArray(node.material)?node.material.map(recolor):recolor(node.material);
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
// ======================================================================================================================
// OBJET TENU (pistolets, hache…) : UNE seule règle pour tous les objets.
//   La main est une PINCE de rayon 4 (connecteur « clip ») ; l'objet est serré par une BARRE Ø8 (lue dans le .dat par ldraw-scan.js, sinon détectée par maillage).
//   1. Prise : l'axe de la pince est MESURÉ sur le maillage de la main (anneau en C : plan par analyse en composantes principales, centre par ajustement
//      d'un cercle) au lieu d'être déduit des conventions d'un connecteur. La barre de l'objet est posée au centre de l'anneau, son axe dans l'axe de l'anneau.
//   2. Roulis : la pince peut tourner autour de la barre. On essaie les deux sens de la barre × 24 roulis et on garde la prise où l'objet ne traverse ni la main
//      ni le bras, puis celle qui, BRAS LEVÉ À L'HORIZONTALE (pose de visée), met le pointeur vers l'avant et la poignée vers le bas.
//   3. L'objet est ensuite SOLIDAIRE de la main, comme dans la réalité : la main n'est JAMAIS tournée ni inclinée (elle reste emboîtée dans le bras),
//      l'objet ne bouge pas dans la pince. Au repos le bras pend. En visée, c'est l'ÉPAULE qui oriente tout le bras (3 axes) pour que le pointeur de l'objet
//      (bouche, pointe) regarde exactement le viseur, poignée vers le bas.
//   Repli (aucune barre) : placement géométrique d'après les axes de l'objet (mode « free »).
// ======================================================================================================================
const GUN_REST_DOWN=.26;   // inclinaison du pointeur vers le bas au repos (rad)
const _gm=new THREE.Matrix4();
function gunBasis(a,b){const V=THREE.Vector3,x=a.clone().normalize(),z=new V().crossVectors(x,b).normalize(),y=new V().crossVectors(z,x).normalize();return new THREE.Matrix4().makeBasis(x,y,z);}
// rotation qui amène le repère (a1,b1) sur le repère (a2,b2) : directions orthonormalisées, a prioritaire
function gunTurn(a1,b1,a2,b2){return new THREE.Quaternion().setFromRotationMatrix(_gm.multiplyMatrices(gunBasis(a2,b2),gunBasis(a1,b1).transpose()));}
// directions du haut du corps (bras pendant) → repère de la main
function neutralHandFrame(hand,pivot){
  const saved=pivot.rotation.clone();
  pivot.rotation.set(0,0,0);fig.updateMatrixWorld(true);
  const upInv=new THREE.Matrix4().copy(upperBody.matrixWorld).invert(),handUp=new THREE.Matrix4().multiplyMatrices(upInv,hand.matrixWorld);
  pivot.rotation.copy(saved);fig.updateMatrixWorld(true);
  return handUp.invert();
}
function gunRestDirs(neutral){
  const V=THREE.Vector3,s=Math.sin(GUN_REST_DOWN),c=Math.cos(GUN_REST_DOWN);
  return{F:new V(0,-s,c).transformDirection(neutral),D:new V(0,-c,-s).transformDirection(neutral)};   // pointeur vers l'avant (un peu vers le bas), bas vers le bas
}
// directions de visée (monde) : pointeur = direction de la caméra, bas = le bas du monde perpendiculaire à la visée
function gunAimDirs(){
  const V=THREE.Vector3;
  const F=new V(-Math.sin(yaw)*Math.cos(pitch),-Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch)).normalize();
  const D=new V(0,-1,0);D.addScaledVector(F,-D.dot(F));
  if(D.lengthSq()<1e-4)D.set(Math.sin(yaw),0,Math.cos(yaw));
  return{F,D:D.normalize()};
}

// ---------- Géométrie de l'objet : pointeur (bouche, pointe) et bas (poignée) ----------
//   · axe du pointeur = la plus grande dimension ; axe du bas = celui des deux autres dont les extrémités ont les sections (le long du pointeur) les plus différentes ;
//   · le bas est l'extrémité à la section la plus étroite (poignée) ; le pointeur est l'extrémité du grand axe la plus éloignée de la prise.
function analyzeGunGeometry(model){
  const V=THREE.Vector3;
  model.updateMatrixWorld(true);
  const inv=new THREE.Matrix4().copy(model.matrixWorld).invert(),m4=new THREE.Matrix4(),pts=[],tmp=new V();
  model.traverse(node=>{
    if(!node.isMesh||!node.geometry||!node.geometry.attributes.position)return;
    const pos=node.geometry.attributes.position,step=Math.max(1,Math.floor(pos.count/4000));
    m4.multiplyMatrices(inv,node.matrixWorld);
    for(let i=0;i<pos.count;i+=step)pts.push(tmp.fromBufferAttribute(pos,i).applyMatrix4(m4).clone());
  });
  if(pts.length<4)return null;
  const lb=new THREE.Box3().setFromPoints(pts),size=lb.getSize(new V()),center=lb.getCenter(new V()),axes=['x','y','z'];
  const order=[0,1,2].sort((p,q)=>size[axes[q]]-size[axes[p]]),ab=axes[order[0]];
  const span=(ah,a,b,axis)=>{const lo=lb.min[ah],range=(lb.max[ah]-lo)||1;let mn=Infinity,mx=-Infinity;
    for(const p of pts){const t=(p[ah]-lo)/range;if(t>=a&&t<=b){if(p[axis]<mn)mn=p[axis];if(p[axis]>mx)mx=p[axis];}}return mx>=mn?[mn,mx]:null;};
  const contrast=ah=>{const l=span(ah,0,.3,ab),h=span(ah,.7,1,ab);if(!l||!h)return{ratio:1,low:true};
    const el=l[1]-l[0],eh=h[1]-h[0];return{ratio:Math.min(el,eh)/(Math.max(el,eh)||1),low:el<=eh};};
  const c1=contrast(axes[order[1]]),c2=contrast(axes[order[2]]);
  let ah=axes[order[1]],ch=c1;
  if(c2.ratio<c1.ratio-.08){ah=axes[order[2]];ch=c2;}
  const at=axes.find(a=>a!==ab&&a!==ah);
  let handleLow=ch.low;
  if(ch.ratio>.9){let mean=0;for(const p of pts)mean+=p[ah];handleLow=mean/pts.length>=center[ah];}
  const lo=lb.min[ah],range=(lb.max[ah]-lo)||1,band=handleLow?[0,.4]:[.6,1],hb=span(ah,band[0],band[1],ab),ht=span(ah,band[0],band[1],at);
  const grip=new V();   // milieu estimé de la poignée (sert seulement au repli sans barre)
  grip[ab]=hb?(hb[0]+hb[1])/2:center[ab];grip[at]=ht?(ht[0]+ht[1])/2:center[at];grip[ah]=handleLow?lo+.2*range:lb.max[ah]-.2*range;
  // axes pour une prise donnée : le pointeur s'éloigne de la prise
  const axesForBBox=g=>{
    const sb=(lb.max[ab]-g[ab])>=(g[ab]-lb.min[ab])?1:-1,eB=new V(),eH=new V();eB[ab]=sb;eH[ah]=handleLow?-1:1;
    const muzzle=center.clone();muzzle[ab]=sb>0?lb.max[ab]:lb.min[ab];muzzle[ah]=handleLow?lb.max[ah]-.25*range:lb.min[ah]+.25*range;
    return{eB,eH,muzzle};
  };
  const stride=Math.max(1,Math.floor(pts.length/600));
  // Axes d'une prise donnée. Avec la BARRE tenue (axe + longueur lus dans le .dat), l'axe du pointeur n'est plus deviné sur la boîte englobante
  // (qui prenait la poignée pour le canon du 2562 : 42 de haut contre 39 de long) :
  //   · barre longue (≥ 64 LDU, ou ≥ 60 % de la plus grande dimension) = arme d'hast : le pointeur est l'axe de la barre, côté le plus éloigné de la prise ;
  //   · sinon pistolet : le pointeur est PERPENDICULAIRE à la barre (la poignée), côté le plus éloigné de la prise ; le bas est le long de la barre, côté le plus court.
  const axesFor=(g,bar)=>{
    const old=axesForBBox(g);
    if(!bar||!Array.isArray(bar.axis)||bar.axis.length!==3)return old;
    const a=new V(...bar.axis).normalize(),L=bar.length||bar.depth||0,longest=Math.max(size.x,size.y,size.z),rel=new V();
    const ext=d=>{let lo=Infinity,hi=-Infinity;for(const p of pts){const t=rel.copy(p).sub(g).dot(d);if(t<lo)lo=t;if(t>hi)hi=t;}return[lo,hi];};
    const pole=L>=64||L>=.6*longest;
    let eB,eH;
    if(pole){
      const e=ext(a);eB=a.clone().multiplyScalar(e[1]>=-e[0]?1:-1);
      eH=old.eH.clone().addScaledVector(eB,-old.eH.dot(eB));
      if(eH.lengthSq()<.04){const c=Math.abs(eB.x)<.9?new V(1,0,0):new V(0,1,0);eH=c.addScaledVector(eB,-c.dot(eB));}
      eH.normalize();
    }else{
      let best=null;
      for(const c of [new V(1,0,0),new V(0,1,0),new V(0,0,1)]){
        const d=c.clone().addScaledVector(a,-c.dot(a));if(d.lengthSq()<.25)continue;d.normalize();
        const e=ext(d),far=Math.max(e[1],-e[0]);
        if(!best||far>best.far+1e-6)best={d,far,sign:e[1]>=-e[0]?1:-1};
      }
      if(!best)return old;
      eB=best.d.multiplyScalar(best.sign);
      const e=ext(a);eH=a.clone().multiplyScalar(e[1]<=-e[0]?1:-1);   // bas = côté de la barre le plus court (la crosse), le corps de l'arme est de l'autre côté
    }
    const tip=ext(eB)[1],muzzle=center.clone();
    muzzle.addScaledVector(eB,tip-rel.copy(center).sub(g).dot(eB));
    const eh=ext(eH);muzzle.addScaledVector(eH,eh[0]+.25*(eh[1]-eh[0])-rel.copy(muzzle).sub(g).dot(eH));
    return{eB,eH,muzzle,pole};
  };
  return{lb,center,size,grip,axesFor,samples:pts.filter((p,i)=>i%stride===0)};
}

// ---------- Choix de la prise : sens de la barre × roulis, sans traverser la main ----------
// Points de la main dans son repère (sans l'objet).
function handSamples(hand){
  const inv=new THREE.Matrix4().copy(hand.matrixWorld).invert(),m4=new THREE.Matrix4(),pts=[],tmp=new THREE.Vector3();
  hand.traverse(node=>{
    if(!node.isMesh||!node.geometry||!node.geometry.attributes.position)return;
    const pos=node.geometry.attributes.position,step=Math.max(1,Math.floor(pos.count/500));
    m4.multiplyMatrices(inv,node.matrixWorld);
    for(let i=0;i<pos.count;i+=step)pts.push(tmp.fromBufferAttribute(pos,i).applyMatrix4(m4).clone());
  });
  return pts;
}
// Nombre de points de l'objet qui touchent la main, hors de la barre elle-même (là où la pince la serre).
function gunHandOverlap(model,handPts,barAxisHand,barCenterHand,samples){
  const V=THREE.Vector3,p=new V(),rel=new V(),R2=3.5*3.5,BAR2=7*7;let n=0;
  for(const s of samples){
    p.copy(s).applyMatrix4(model.matrix);
    rel.copy(p).sub(barCenterHand);rel.addScaledVector(barAxisHand,-rel.dot(barAxisHand));
    if(rel.lengthSq()<BAR2)continue;   // c'est la barre / sa poignée
    for(const h of handPts){if(p.distanceToSquared(h)<R2){n++;break;}}
  }
  return n;
}
// Fait tourner l'objet autour de l'axe de la barre (rotation libre de la pince), centre de la barre immobile.
function rollGunAboutBar(model,bar,angle){
  const V=THREE.Vector3,a=new V(...bar.axis).transformDirection(model.matrix),pc=new V(...bar.position).applyMatrix4(model.matrix);
  const q=new THREE.Quaternion().setFromAxisAngle(a,angle);
  model.quaternion.premultiply(q);model.position.sub(pc).applyQuaternion(q).add(pc);model.updateMatrix();
}

// ---------- Repli : placement géométrique (aucune barre / aucun connecteur compatible) ----------
function gunQuatFor(model,handInv,worldF,worldD){
  const g=model.userData.gun;
  const Fh=worldF.clone().transformDirection(handInv),Dh=worldD.clone().transformDirection(handInv);
  return gunTurn(g.eB.clone().multiply(model.scale),g.eH.clone().multiply(model.scale),Fh,Dh);
}
function placeGun(model,q){
  const g=model.userData.gun;
  model.quaternion.copy(q);
  model.position.copy(g.grip).multiply(model.scale).applyQuaternion(q).negate().add(g.gripHand);   // le milieu de la poignée reste dans la main
  model.updateMatrix();
}
function orientHeldGun(hand,model,gripHand){
  const side=characterHands.indexOf(hand),pivot=side>=0?arms[side]:null;
  if(!pivot)return;
  fig.updateMatrixWorld(true);
  const geo=analyzeGunGeometry(model);if(!geo)return;
  const grip=geo.grip.clone(),bar=model.userData.gripBar;
  if(bar&&Array.isArray(bar.center))grip.set(...bar.center);   // la barre lue dans le .dat remplace l'estimation de la poignée
  const ax=geo.axesFor(grip);
  model.userData.muzzleLocal=ax.muzzle;
  model.userData.gun={mode:'free',grip,eB:ax.eB,eH:ax.eH,gripHand:gripHand.clone(),restQuat:null,atRest:false};
  const rest=gunRestDirs(neutralHandFrame(hand,pivot));
  model.userData.gun.restQuat=gunTurn(ax.eB.clone().multiply(model.scale),ax.eH.clone().multiply(model.scale),rest.F,rest.D);
  placeGun(model,model.userData.gun.restQuat);model.userData.gun.atRest=true;
  model.updateMatrixWorld(true);
}

// ---------- Prise par la pince : mouvements autorisés (angle du bras, rotation du poignet sur son axe, roulis dans la pince) ----------
// Axe et centre de rotation du poignet : le « minifig-wrist-post » de la main (position/axe dans le repère de la main).
function wristPostOf(hand){
  const post=(hand.userData.legoConnectors||[]).find(c=>c.name==='minifig-wrist-post');
  if(!post||!Array.isArray(post.axis))return null;
  return{axis:new THREE.Vector3(...post.axis).normalize(),pos:new THREE.Vector3(...(post.position||[0,0,0]))};
}
const _cqa=new THREE.Quaternion(),_cqq=new THREE.Quaternion(),_cqt=new THREE.Quaternion(),_cqd=new THREE.Quaternion(),_cvb=new THREE.Vector3(),_cvh=new THREE.Vector3();
const POLE_REST_WEIGHT=2;   // poids (rad) du pointeur « vers l'avant au repos » pour les armes d'hast
const _angle=(u,v)=>Math.acos(Math.max(-1,Math.min(1,u.dot(v))));
// Erreur d'orientation de l'objet pour (angle du bras alpha, rotation du poignet theta, roulis dphi) : écart du pointeur à la cible + 0,4 × écart du bas + petite préférence pour les mouvements courts.
//   rotation monde de l'objet = Rot(axe épaule, alpha) · Q0 · Rot(axe poignet, theta) · Rot(axe barre, dphi)
function clipGunCost(c,alpha,theta,dphi){
  const q=_cqq.setFromAxisAngle(c.axisW,alpha).multiply(c.Q0);
  if(c.postAxis)q.multiply(_cqt.setFromAxisAngle(c.postAxis,theta));
  q.multiply(_cqd.setFromAxisAngle(c.aH,dphi));
  _cvb.copy(c.B0).applyQuaternion(q);_cvh.copy(c.H0).applyQuaternion(q);
  return _angle(_cvb,c.F)+.4*_angle(_cvh,c.D)+.25*Math.abs(alpha-c.alpha0)+.15*Math.abs(theta)+.04*Math.abs(dphi);
}
// Applique (rotation du poignet, roulis) : la barre reste dans la pince, la main reste emboîtée dans le bras (rotation autour de l'axe du poignet seulement).
function applyClipState(model,hand,g,theta,dphi){
  model.position.copy(g.baseP);model.quaternion.copy(g.baseQ);model.scale.copy(g.baseS);model.updateMatrix();
  if(Math.abs(dphi)>1e-6)rollGunAboutBar(model,g.bar,dphi);
  hand.quaternion.copy(g.wristQ);hand.position.copy(g.wristP);
  if(g.post&&Math.abs(theta)>1e-6){
    hand.quaternion.multiply(_cqt.setFromAxisAngle(g.post.axis,theta));
    if(g.post.pos.lengthSq()>1e-8){   // le centre de rotation reste en place (cas d'un poignet décalé de l'origine de la main)
      const w=g.post.pos.clone().multiply(hand.scale);
      hand.position.add(w.clone().applyQuaternion(g.wristQ)).sub(w.clone().applyQuaternion(hand.quaternion));
    }
  }
  hand.updateMatrix();
}

// Pose de l'objet pour l'image courante : k = 0 (repos) … 1 (visée complète).
function poseHeldGun(model,hand,k){
  const g=model&&model.userData.gun;if(!g)return;
  const e=k*k*(3-2*k);
  if(g.mode==='clip'){
    const pivot=arms[characterHands.indexOf(hand)];
    if(k<=.001){   // repos : main et objet au poignet d'origine, bras libre (pendant / balancement)
      if(!g.atRest){applyClipState(model,hand,g,0,0);g.atRest=true;}
      if(pivot.rotation.y!==0)pivot.rotation.y=0;
      return;
    }
    g.atRest=false;
    // 1) bras tel que l'animation l'a posé (y remis à zéro : il n'appartient qu'à la visée)
    pivot.rotation.y=0;
    const qAnimated=pivot.quaternion.clone();
    // 2) directions de l'objet dans le repère du parent de l'épaule, bras à l'identité et main non tournée
    pivot.rotation.set(0,0,0);hand.quaternion.copy(g.wristQ);hand.position.copy(g.wristP);hand.updateMatrix();hand.updateWorldMatrix(true,false);
    const parentInv=pivot.parent.getWorldQuaternion(new THREE.Quaternion()).invert(),aim=gunAimDirs();
    const Bp=g.B0.clone().transformDirection(hand.matrixWorld).applyQuaternion(parentInv),Hp=g.H0.clone().transformDirection(hand.matrixWorld).applyQuaternion(parentInv);
    const target=gunTurn(Bp,Hp,aim.F.clone().applyQuaternion(parentInv),aim.D.clone().applyQuaternion(parentInv));   // rotation d'épaule : pointeur → viseur, bas → bas
    const recoil=window.Shooter?Shooter.recoil:0;
    if(recoil>0)target.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),-.18*recoil));
    pivot.quaternion.copy(qAnimated).slerp(target,e);
    applyClipState(model,hand,g,0,0);   // la main reste dans sa position d'origine : jamais tournée
    return;
  }
  if(!g.restQuat)return;
  if(k<=.001){if(!g.atRest){placeGun(model,g.restQuat);g.atRest=true;}return;}
  g.atRest=false;
  hand.updateWorldMatrix(true,false);
  const handInv=new THREE.Matrix4().copy(hand.matrixWorld).invert(),aim=gunAimDirs();
  placeGun(model,new THREE.Quaternion().copy(g.restQuat).slerp(gunQuatFor(model,handInv,aim.F,aim.D),e));
}
// La main au repos (poignet d'origine) : à rétablir quand on range / change d'objet.
function resetWrist(){
  const hand=characterHands[0];
  if(hand&&hand.userData.wristRest){hand.quaternion.copy(hand.userData.wristRest);if(hand.userData.wristRestPos)hand.position.copy(hand.userData.wristRestPos);hand.updateMatrix();}
}

// ---------- Mesure de la pince sur le maillage de la main ----------
// Valeurs/vecteurs propres d'une matrice symétrique 3×3 (Jacobi).
function symmetricEigen3(m){
  const a=[[m[0],m[1],m[2]],[m[1],m[3],m[4]],[m[2],m[4],m[5]]],v=[[1,0,0],[0,1,0],[0,0,1]];
  for(let sweep=0;sweep<24;sweep++){
    let off=0;for(let i=0;i<3;i++)for(let j=i+1;j<3;j++)off+=a[i][j]*a[i][j];
    if(off<1e-18)break;
    for(let p=0;p<2;p++)for(let q=p+1;q<3;q++){
      if(Math.abs(a[p][q])<1e-14)continue;
      const theta=(a[q][q]-a[p][p])/(2*a[p][q]),t=Math.sign(theta||1)/(Math.abs(theta)+Math.sqrt(theta*theta+1)),c=1/Math.sqrt(t*t+1),s=t*c;
      for(let k=0;k<3;k++){const akp=a[k][p],akq=a[k][q];a[k][p]=c*akp-s*akq;a[k][q]=s*akp+c*akq;}
      for(let k=0;k<3;k++){const apk=a[p][k],aqk=a[q][k];a[p][k]=c*apk-s*aqk;a[q][k]=s*apk+c*aqk;}
      for(let k=0;k<3;k++){const vkp=v[k][p],vkq=v[k][q];v[k][p]=c*vkp-s*vkq;v[k][q]=s*vkp+c*vkq;}
    }
  }
  const out=[0,1,2].map(i=>({value:a[i][i],vector:new THREE.Vector3(v[0][i],v[1][i],v[2][i]).normalize()}));
  return out.sort((x,y)=>x.value-y.value);   // du plus petit au plus grand
}
// Prises EXACTES des mains connues (repère de la pièce LDraw). 3820.dat, en-tête : « The centre of the grip is at x, y -.8229, z -9.8948 » et « The Hand angle is 14.5 degrees » :
// l'axe de la prise (axe du cylindre de la main) est Y incliné de 14,5° autour de X. Le maillage ne permet pas de le retrouver : aucun anneau plan ni de rayon 4 (mesuré sur la pièce).
const HAND_GRIPS=[{re:/^3820/i,center:[0,-.8229,-9.8948],axis:[0,Math.cos(14.5*Math.PI/180),Math.sin(14.5*Math.PI/180)]}];
const CLIP_SNAP_DEG=12;   // tolérance (°) pour caler la normale mesurée de la pince sur un axe exact de la main ; 0 = désactivé
// Anneau de la pince (repère de la main) : { center, normal } ; normal = axe de la barre qui passe dans la pince (signe arbitraire).
function clipFrameOf(hand,handGrip){
  const V=THREE.Vector3;
  hand.updateWorldMatrix(true,true);
  const inv=new THREE.Matrix4().copy(hand.matrixWorld).invert(),m4=new THREE.Matrix4(),all=[],tmp=new V();
  hand.traverse(node=>{
    if(!node.isMesh||!node.geometry||!node.geometry.attributes.position)return;
    const pos=node.geometry.attributes.position,step=Math.max(1,Math.floor(pos.count/6000));
    m4.multiplyMatrices(inv,node.matrixWorld);
    for(let i=0;i<pos.count;i+=step)all.push(tmp.fromBufferAttribute(pos,i).applyMatrix4(m4).clone());
  });
  const known=HAND_GRIPS.find(g=>g.re.test(String(hand.userData.ldrawPart||'')));
  if(known){
    console.info('[Item] Pince de la main '+hand.userData.ldrawPart+' : prise exacte de l’en-tête LDraw (axe incliné de 14,5°).');
    return{center:new V(...known.center),normal:new V(...known.axis).normalize(),points:0,radius:0,exact:true};
  }
  const hasPos=Array.isArray(handGrip.position)&&handGrip.position.length===3&&handGrip.position.every(Number.isFinite);
  const c0=hasPos?new V(...handGrip.position):(all.length?new THREE.Box3().setFromPoints(all).getCenter(new V()):null);
  if(!c0)return null;
  const baseR=Math.max(8,(handGrip.radius||4)*3.5);
  for(const R of [baseR*.75,baseR,baseR*1.2,baseR*1.6]){   // anneau = sommets proches du point de serrage ; on élargit tant que ce n'est pas assez plan / fourni
    const near=all.filter(p=>p.distanceTo(c0)<R);
    if(near.length<40)continue;
    const mean=near.reduce((s,p)=>s.add(p),new V()).multiplyScalar(1/near.length);
    let xx=0,xy=0,xz=0,yy=0,yz=0,zz=0;
    for(const p of near){const d=p.clone().sub(mean);xx+=d.x*d.x;xy+=d.x*d.y;xz+=d.x*d.z;yy+=d.y*d.y;yz+=d.y*d.z;zz+=d.z*d.z;}
    const eig=symmetricEigen3([xx,xy,xz,yy,yz,zz]);
    if(eig[0].value>eig[1].value*.35)continue;   // pas assez plan : ce n'est pas un anneau isolé
    const nMeasured=eig[0].vector;
    // 1) NORMALE : l'ACP sur des sommets mêlés au reste de la main est biaisée de quelques degrés (c'est ce qui inclinait toute l'arme).
    //    Les pièces LDraw sont modélisées alignées sur leurs axes : si la normale mesurée est à moins de CLIP_SNAP_DEG d'un axe de la main
    //    (axe du connecteur déclaré, sinon X / Y / Z), on prend cet axe exact. Sinon la mesure est conservée (pince volontairement inclinée).
    let n=nMeasured.clone(),snapDeg=null;
    if(CLIP_SNAP_DEG>0){
      const cands=[];
      if(Array.isArray(handGrip.axis)&&handGrip.axis.length===3&&handGrip.axis.every(Number.isFinite)&&new V(...handGrip.axis).lengthSq()>1e-6)cands.push(new V(...handGrip.axis).normalize());
      cands.push(new V(1,0,0),new V(0,1,0),new V(0,0,1));
      let bestC=null,bestA=Infinity;
      for(const c of cands){const ang=Math.acos(Math.min(1,Math.abs(c.dot(nMeasured))))*180/Math.PI;if(ang<bestA-1e-6){bestA=ang;bestC=c;}}
      snapDeg=bestA;
      if(bestC&&bestA<=CLIP_SNAP_DEG){n=bestC.clone();if(n.dot(nMeasured)<0)n.negate();}
    }
    // repère du plan de l'anneau, orthonormé autour de la normale retenue
    let u=eig[2].vector.clone().addScaledVector(n,-eig[2].vector.dot(n));if(u.lengthSq()<1e-8)u=new V(n.y||n.z?1:0,0,n.y||n.z?0:1).addScaledVector(n,-n.x);
    u.normalize();const w=new V().crossVectors(n,u).normalize();
    // 2) CENTRE : détection de cercle (Hough) dans le plan, sur la face intérieure de la pince (rayon = rayon de la barre serrée).
    //    L'ancien ajustement de Kåsa mêlait aux points de l'anneau ceux du reste de la main et pouvait se décaler de plusieurs LDU
    //    (l'anneau n'a que 4 LDU de rayon) : l'arme passait à côté du centre de la pince.
    const rho0=handGrip.radius||4,pts2=near.map(p=>{const d=p.clone().sub(c0);return[d.dot(u),d.dot(w)];});
    const score=(cx,cy,rho)=>{let k=0;for(const q of pts2){if(Math.abs(Math.hypot(q[0]-cx,q[1]-cy)-rho)<.35)k++;}return k;};
    let best={k:-1,cx:0,cy:0,rho:rho0};
    for(let rho=rho0-.6;rho<=rho0+.61;rho+=.2)for(let cx=-3;cx<=3.001;cx+=.25)for(let cy=-3;cy<=3.001;cy+=.25){const k=score(cx,cy,rho);if(k>best.k)best={k,cx,cy,rho};}
    const k0=score(0,0,rho0);
    let center=c0.clone(),fitted=false;
    if(best.k>=20&&best.k>=k0*1.25){center=c0.clone().addScaledVector(u,best.cx).addScaledVector(w,best.cy);fitted=true;}
    console.info('[Item] Anneau de la pince : normale mesurée à '+(snapDeg===null?'?':snapDeg.toFixed(1))+'° de l’axe le plus proche'+
      (snapDeg!==null&&snapDeg<=CLIP_SNAP_DEG?' → calée dessus':' → conservée')+' ; centre '+(fitted?'recalé de '+Math.hypot(best.cx,best.cy).toFixed(2)+' LDU (score '+best.k+' contre '+k0+')':'= point de serrage du connecteur')+'.');
    return{center,normal:n.clone(),points:near.length,radius:R,snapDeg,fitted};
  }
  // Aucun anneau plan mesurable : on prend le connecteur de la pince tel quel (axe + position) plutôt que de renoncer à la prise.
  if(hasPos&&Array.isArray(handGrip.axis)&&handGrip.axis.length===3&&handGrip.axis.every(Number.isFinite)&&new V(...handGrip.axis).lengthSq()>1e-6){
    console.warn('[Item] Anneau de la pince non mesurable : connecteur de la pince utilisé tel quel.');
    return{center:c0.clone(),normal:new V(...handGrip.axis).normalize(),points:0,radius:0,fromConnector:true};
  }
  return null;
}
// Points de la main ET du bras (repère de la main), pour que l'objet ne traverse ni l'un ni l'autre.
function holderSamples(hand){
  const inv=new THREE.Matrix4().copy(hand.matrixWorld).invert(),m4=new THREE.Matrix4(),pts=[],tmp=new THREE.Vector3();
  const collect=root=>root.traverse(node=>{
    if(!node.isMesh||!node.geometry||!node.geometry.attributes.position)return;
    const pos=node.geometry.attributes.position,step=Math.max(1,Math.floor(pos.count/500));
    m4.multiplyMatrices(inv,node.matrixWorld);
    for(let i=0;i<pos.count;i+=step)pts.push(tmp.fromBufferAttribute(pos,i).applyMatrix4(m4).clone());
  });
  collect(hand);
  const arm=hand.parent;
  if(arm)arm.traverse(node=>{   // le bras sans la main
    if(node===hand){return;}
    let p=node;while(p&&p!==arm){if(p===hand)return;p=p.parent;}
    if(!node.isMesh||!node.geometry||!node.geometry.attributes.position)return;
    const pos=node.geometry.attributes.position,step=Math.max(1,Math.floor(pos.count/500));
    m4.multiplyMatrices(inv,node.matrixWorld);
    for(let i=0;i<pos.count;i+=step)pts.push(tmp.fromBufferAttribute(pos,i).applyMatrix4(m4).clone());
  });
  return pts;
}
// Pose l'objet : centre de la barre au centre de l'anneau, axe de la barre dans l'axe de l'anneau (sens = ±), puis roulis autour de cet axe.
function placeOnClip(model,bar,frame,sense,roll){
  const V=THREE.Vector3;
  model.quaternion.identity();model.position.set(0,0,0);model.updateMatrix();   // l'échelle d'origine du modèle est conservée
  const a0=new V(...bar.axis).transformDirection(model.matrix),t=frame.normal.clone().multiplyScalar(sense);
  const q=new THREE.Quaternion().setFromUnitVectors(a0,t);
  q.premultiply(new THREE.Quaternion().setFromAxisAngle(t,roll));
  model.quaternion.copy(q);
  model.position.copy(frame.center).sub(new V(...bar.position).multiply(model.scale).applyQuaternion(q));
  model.updateMatrix();
}

function attachHeldItemToHand(hand,model){
  if(model.parent===hand)return;
  const handGrip=(hand.userData.legoConnectors||[]).find(connector=>
    connector.type==='clip'&&connector.role==='input'
  );
  if(!handGrip)throw new Error('Le point de prise de la main droite est indisponible.');
  if(!hand.userData.wristRest){hand.userData.wristRest=hand.quaternion.clone();hand.userData.wristRestPos=hand.position.clone();}   // poignet d'origine (avant toute rotation)
  hand.quaternion.copy(hand.userData.wristRest);hand.position.copy(hand.userData.wristRestPos);hand.updateMatrix();
  const connectors=model.userData.legoConnectors||[];
  const side=characterHands.indexOf(hand),pivot=side>=0?arms[side]:null;
  const previousParent=model.parent;
  const mount=()=>{if(model.parent!==hand){if(model.parent)model.parent.remove(model);hand.add(model);}};
  const unmount=()=>{if(model.parent===hand)hand.remove(model);if(previousParent)previousParent.add(model);};
  // 1) Barres tenables (lue dans le .dat, sinon barres du maillage), dédoublonnées : un sens et son contraire ne font qu'une barre
  const gripBar=model.userData.gripBar,bars=connectors.filter(c=>c.type==='bar');
  const pool=gripBar?bars.filter(c=>c.bar===gripBar.id):bars;
  const seen=new Set(),barList=[];
  for(const c of pool){
    if(!Array.isArray(c.axis)||!Array.isArray(c.position))continue;
    const ax=c.axis.map(v=>Math.round(v*100)/100),sgn=(ax.find(v=>v!==0)||1)<0?-1:1,key=c.position.map(v=>Math.round(v)).join(',')+'|'+ax.map(v=>v*sgn).join(',');
    if(!seen.has(key)){seen.add(key);barList.push(c);}
  }
  if(gripBar&&!barList.length&&Array.isArray(gripBar.center)&&Array.isArray(gripBar.axis))   // la barre lue dans le .dat fait foi
    barList.push({type:'bar',bar:gripBar.id,position:gripBar.center,axis:gripBar.axis,radius:gripBar.radius,length:gripBar.length});
  const frame=barList.length&&pivot?clipFrameOf(hand,handGrip):null;
  if(!frame)console.warn('[Item] Prise par la pince impossible pour',model.name,':',!barList.length?'aucune barre tenable (gripBar='+(gripBar?'oui':'non')+')':!pivot?'bras introuvable':'anneau de la pince non mesurable sur la main');
  const geo=frame?analyzeGunGeometry(model):null;
  if(frame&&geo){
    fig.updateMatrixWorld(true);
    const V=THREE.Vector3,holder=holderSamples(hand),post=wristPostOf(hand);
    // référence du repos : rotation monde de la main, bras pendant (angle 0), poignet neutre ; directions cibles du repos dans le monde
    const savedRot=pivot.rotation.clone();pivot.rotation.set(0,0,0);fig.updateMatrixWorld(true);
    const Q0=hand.getWorldQuaternion(new THREE.Quaternion());
    pivot.rotation.copy(savedRot);fig.updateMatrixWorld(true);
    // critère de roulis : pose de visée = bras levé à l'horizontale (alpha = -90°), pointeur vers l'avant, poignée vers le bas
    const figQ=fig.getWorldQuaternion(new THREE.Quaternion()),refF=new V(0,0,1).applyQuaternion(figQ),refD=new V(0,-1,0);
    refF.y=0;refF.normalize();
    const axisW=new V(1,0,0).applyQuaternion(pivot.parent.getWorldQuaternion(new THREE.Quaternion())),alphaRef=-Math.PI/2;
    mount();
    const candidates=[],ROLLS=24;
    const evalGrip=(bar,sense,roll,ax)=>{   // pose l'objet sur la pince pour (barre, sens, roulis) et mesure recouvrement + coût d'orientation
      placeOnClip(model,bar,frame,sense,roll);
      const aH=new V(...bar.axis).transformDirection(model.matrix),pc=new V(...bar.position).applyMatrix4(model.matrix);
      const B0=ax.eB.clone().transformDirection(model.matrix),H0=ax.eH.clone().transformDirection(model.matrix);
      const c={Q0,axisW,B0,H0,aH,postAxis:null,F:refF,D:refD,alpha0:alphaRef};
      let cost=clipGunCost(c,alphaRef,0,0);
      // Arme d'hast (pointeur = axe de la barre) : le roulis ne change pas le pointeur, seul le SENS d'insertion le décide. Le coût de visée seul
      // préfère le sens où le pointeur est vers l'ARRIÈRE au repos (bras pendant) ; on exige aussi un pointeur vers l'avant au repos.
      if(ax.pole)cost+=POLE_REST_WEIGHT*_angle(B0.clone().applyQuaternion(Q0),refF);
      return{cost,B0,H0,aH,pc,ax,bar,sense,roll,baseP:model.position.clone(),baseQ:model.quaternion.clone(),baseS:model.scale.clone()};
    };
    for(const bar of barList)for(const sense of [1,-1]){
      const ax=model.userData.upright?uprightAxes(model,bar,geo):geo.axesFor(new V(...bar.position),bar);
      for(let r=0;r<ROLLS;r++){
        const e=evalGrip(bar,sense,r*2*Math.PI/ROLLS,ax);
        e.overlap=gunHandOverlap(model,holder,e.aH,e.pc,geo.samples);
        candidates.push(e);
      }
    }
    const minOverlap=Math.min(...candidates.map(c=>c.overlap)),maxOverlap=minOverlap*1.15+3;
    const ok=candidates.filter(c=>c.overlap<=maxOverlap);          // les prises où l'objet ne traverse ni la main ni le bras…
    let best=ok.reduce((a,b)=>b.cost<a.cost?b:a);                  // …puis celle dont l'objet est le mieux orienté en pose de visée
    // Affinage : le roulis n'est qu'au pas de 360/24 = 15° (jusqu'à 7,5° d'erreur sur l'axe). Recherche locale continue autour du meilleur pas,
    // acceptée seulement si l'objet ne traverse toujours pas la main.
    {
      let r=best.roll,cur=best,step=Math.PI/ROLLS;
      for(let it=0;it<8;it++){
        for(const d of [-step,step]){const e=evalGrip(best.bar,best.sense,r+d,best.ax);if(e.cost<cur.cost-1e-9){cur=e;r=r+d;}}
        step/=2;
      }
      if(cur!==best){
        cur.overlap=gunHandOverlap(model,holder,cur.aH,cur.pc,geo.samples);
        if(cur.overlap<=Math.max(best.overlap,maxOverlap))best=cur;
      }
    }
    console.info('[Item] Prise par la pince :',model.name,'— roulis retenu parmi',ok.length,'/',candidates.length,'prises, roulis affiné à',(best.roll*180/Math.PI%360).toFixed(1)+'°, recouvrement',best.overlap,'(min',minOverlap+')');
    if(!model.userData.upright)model.userData.muzzleLocal=best.ax.muzzle;
    model.userData.gun={mode:'clip',eB:best.ax.eB,eH:best.ax.eH,B0:best.B0,H0:best.H0,aH:best.aH,bar:best.bar,baseP:best.baseP,baseQ:best.baseQ,baseS:best.baseS,
      wristQ:hand.userData.wristRest,wristP:hand.userData.wristRestPos,post,atRest:false};
    applyClipState(model,hand,model.userData.gun,0,0);
    model.updateMatrixWorld(true);
    return;
  }
  // 2) Repli : pas de barre exploitable → placement géométrique, point de serrage de la main (clip) ou centre de la main
  let gripHand=null;
  if(Array.isArray(handGrip.position)&&handGrip.position.length===3&&handGrip.position.every(Number.isFinite))gripHand=new THREE.Vector3(...handGrip.position);
  else{hand.updateWorldMatrix(true,true);const hb=new THREE.Box3().setFromObject(hand);if(!hb.isEmpty())gripHand=hand.worldToLocal(hb.getCenter(new THREE.Vector3()));}
  console.warn('[Item] Aucune barre tenable compatible avec la pince pour',model.name,': placement géométrique.');
  mount();model.position.set(0,0,0);model.rotation.set(0,0,0);
  hand.updateMatrixWorld(true);
  const box=new THREE.Box3().setFromObject(model);
  if(!box.isEmpty()){const c=box.getCenter(new THREE.Vector3());hand.worldToLocal(c);model.position.sub(c);}
  try{if(gripHand)orientHeldGun(hand,model,gripHand);}catch(error){console.warn('[Item] Orientation de l’objet impossible :',error);}
}
// Pont public pour l'inventaire : conserve exactement le même raccord mécanique
// que les objets tenus nativement par le personnage.
window.attachInventoryItemToHand=(hand,model)=>attachHeldItemToHand(hand,model);

// Un modèle de torse peut être de trois sortes (toutes se retrouvent dans assets/body) :
//   · assemblage standard (76382, 973c01…) : torse 973*, bras 3818*/3819*, deux mains 3820* ;
//   · assemblage à bras « dual mould » (16360p…) : bras 16000/16001 ; ou à main crochet (84638p…) : une main 3820 + une 2531 ;
//   · torse NU (973p20, 973prf…, aucun sous-fichier de type pièce) : seul le torse est fourni, les bras et les mains viennent alors
//     de l'assemblage standard (le torse 76382 de référence), exactement à la même place.
const BODY_TORSO_RE=/^973[^/\\]*\.dat$/i,BODY_ARM_RE=/^(3818|3819|16000|16001)[^/\\]*\.dat$/i,BODY_HAND_RE=/^(3820|2531)[^/\\]*\.dat$/i;
function splitBodyModel(model){
  const instances=model.userData.ldrawPartInstances||[],byX=(a,b)=>a.position.x-b.position.x;
  if(!instances.length)return {torso:model,arms:[],hands:[],extras:[]};   // torse nu : le modèle entier
  const arms=instances.filter(item=>BODY_ARM_RE.test(item.part));
  const rest=instances.filter(item=>!arms.includes(item));
  let torsoItem=rest.find(item=>BODY_TORSO_RE.test(item.part));
  // Ni torse 973*, ni bras, ni main reconnaissables (ex. 104176p01, corps d'une seule pièce dont les sous-fichiers sont « Unofficial_Subpart ») :
  // c'est une pièce unique, le modèle entier est le torse.
  if(!torsoItem&&!arms.length&&!rest.some(item=>BODY_HAND_RE.test(item.part)))return {torso:model,arms:[],hands:[],extras:[]};
  if(!torsoItem){   // pièce de torse sous un autre nom : la plus volumineuse qui n'est pas une main
    model.updateMatrixWorld(true);
    const size=new THREE.Vector3();
    let best=-1;
    rest.filter(item=>!BODY_HAND_RE.test(item.part)).forEach(item=>{
      const box=new THREE.Box3().setFromObject(item.object);
      if(box.isEmpty())return;
      box.getSize(size);const volume=size.x*size.y*size.z;
      if(volume>best){best=volume;torsoItem=item;}
    });
  }
  if(!torsoItem)throw new Error('Le modèle du torse ne contient aucune pièce de torse.');
  const others=rest.filter(item=>item!==torsoItem);
  const hands=others.length===2?others:others.filter(item=>BODY_HAND_RE.test(item.part));
  return {torso:torsoItem.object,arms:arms.map(item=>item.object).sort(byX),hands:hands.map(item=>item.object).sort(byX),
    extras:others.filter(item=>!hands.includes(item)).map(item=>item.object)};
}
const bodyPartsComplete=parts=>parts.arms.length===2&&parts.hands.length===2;
// Assemblage standard rechargé À CHAQUE FOIS (ses objets sont déplacés dans le nouveau personnage : on ne peut pas les partager).
function loadBodyDonor(){
  const reference=TORSO_MODELS[0];
  return loadCharacterAsset(
    {url:'assets/'+reference.directory+'/'+reference.file,file:reference.file,library:reference.library||'official',separateObjects:true},
    'des bras et mains de référence'
  );
}
async function bodyDonorFor(model){return bodyPartsComplete(splitBodyModel(model))?null:loadBodyDonor();}
function isBattleDroidTorso(definition){return !!definition&&definition.file==='30375ps3.dat';}
function isBattleDroidLegs(definition){return !!definition&&definition.file==='30376.dat';}
// ─────────────────────────────────────────────────────────────────────────────
// Droïde de combat (torse 30375ps3, bras 30377, tête 30378, jambes 30376)
//
// Ces pièces s'emboîtent par des CLIPS sur des BARRES horizontales (axe X) du torse.
// Plutôt que de deviner ces raccords par détection de connecteurs, on les place
// explicitement : les cotes ci-dessous ont été relevées dans les fichiers LDraw
// (repère LDraw du torse : Y vers le bas, avant = -Z, unités LDU).
//
//   barre d'épaules (y=-32, z=0)  : segments extérieurs x∈[11.5;20] → un bras de chaque côté,
//                                   segment central   x∈[-6;6]    → clip de la tête
//   barre de hanches (y=0, z=0)   : x∈[-6;6]                      → clip des jambes
//   centre du clip de la tête  (30378) = origine de la pièce  (clip ouvert vers le bas)
//   centre du clip du bras     (30377) = origine de la pièce  (clip ouvert vers le haut, bras pendant, coude vers l'avant)
//   centre du clip des jambes  (30376) = (0,-38,0)            (clip ouvert vers le haut)
// ─────────────────────────────────────────────────────────────────────────────
const DROID_SHOULDER_Y=-32,DROID_SHOULDER_X=15.75,DROID_NECK_Y=-32,DROID_HIP_BAR_Y=0,DROID_LEG_CLIP_Y=-38;
const DROID_HEAD_TOP_LDU=33.7;      // sommet de la tête 30378 au-dessus du centre de son clip
const DROID_LEG_PIVOT_Y=-29;                       // haut des tubes de jambes (LDraw) : articulation des deux jambes, juste sous le pont
const DROID_LEG_FULL_Y=-27,DROID_LEG_NONE_Y=-30;   // en dessous de FULL la jambe bouge entièrement, au-dessus de NONE (pont + clip) elle reste fixe
const DROID_FOOT_ZONE_Y=-5;                        // au-dessus de cette cote LDraw (donc vers le bas) : plaques des pieds
const UPPER_BODY_REST_Y=.25;        // position de repos de upperBody (voir sa création)
// Le modèle 30376 est d'une seule pièce : ses deux pieds sont reliés par des polygones qui traversent le plan x=0
// (plaque arrière, cale centrale…). Chaque jambe bougeant seule, ces polygones étaient étirés entre les deux pieds.
// On découpe donc tout triangle des pieds qui chevauche la bande centrale |x|<keepX et on supprime la partie
// située dans cette bande : chaque pied garde ses faces, sans plus aucun lien avec l'autre.
function splitDroidFeet(geometry,keepX,zoneY){
  const g=geometry.index?geometry.toNonIndexed():geometry;
  const names=Object.keys(g.attributes),attrs=names.map(n=>g.attributes[n]),posIdx=names.indexOf('position');
  const read=(a,i)=>{const v=[];for(let k=0;k<a.itemSize;k++)v.push(a.array[i*a.itemSize+k]);return v;};
  const total=g.attributes.position.count,out=attrs.map(()=>[]);let outCount=0;
  const emit=tri=>{tri.forEach(vertex=>vertex.forEach((value,ai)=>{for(const x of value)out[ai].push(x);}));outCount+=3;};
  const clip=(poly,distance)=>{   // Sutherland-Hodgman : garde la partie où distance>=0
    const result=[];
    for(let i=0;i<poly.length;i++){
      const a=poly[i],b=poly[(i+1)%poly.length],da=distance(a),db=distance(b);
      if(da>=0)result.push(a);
      if((da>=0)!==(db>=0)){const t=da/(da-db);result.push(a.map((va,ai)=>va.map((x,k)=>x+(b[ai][k]-x)*t)));}
    }
    return result;
  };
  const hasGroups=g.groups&&g.groups.length>0;
  const ranges=hasGroups?g.groups.map(x=>({start:x.start,count:x.count,materialIndex:x.materialIndex})):[{start:0,count:g.attributes.position.count,materialIndex:0}];
  const newGroups=[];let removed=0;
  for(const range of ranges){
    const begin=outCount;
    const end=Math.min(range.start+range.count,total);   // un groupe peut déclarer count=Infinity
    for(let i=range.start;i<end;i+=3){
      const tri=[0,1,2].map(k=>attrs.map(a=>read(a,i+k)));
      const xs=tri.map(v=>v[posIdx][0]),ys=tri.map(v=>v[posIdx][1]);
      const inFeet=ys.every(y=>y<zoneY),overlaps=Math.min(...xs)<keepX&&Math.max(...xs)>-keepX;
      if(!inFeet||!overlaps){emit(tri);continue;}
      removed++;
      for(const sign of [1,-1]){
        const poly=clip(tri,v=>sign*v[posIdx][0]-keepX);
        for(let k=1;k+1<poly.length;k++)emit([poly[0],poly[k],poly[k+1]]);
      }
    }
    newGroups.push({start:begin,count:outCount-begin,materialIndex:range.materialIndex});
  }
  if(!removed)return geometry;
  const result=new THREE.BufferGeometry();
  names.forEach((n,ai)=>{const a=attrs[ai];result.setAttribute(n,new THREE.BufferAttribute(new a.array.constructor(out[ai]),a.itemSize,a.normalized));});
  if(hasGroups)newGroups.forEach(x=>result.addGroup(x.start,x.count,x.materialIndex));
  return result;
}
// Matrice qui amène le repère local du torse dans le repère de upperBody (sans l'animation de upperBody).
function torsoToUpperBodyMatrix(torso){
  if(!torso)throw new Error('Torse du droïde indisponible.');
  const m=new THREE.Matrix4();let node=torso;
  while(node&&node!==upperBody){node.updateMatrix();m.premultiply(node.matrix);node=node.parent;}
  if(node!==upperBody)throw new Error('Le torse du droïde n’est pas rattaché au haut du corps.');
  return m;
}
// Point du repère du torse (LDU) exprimé dans le repère de la figurine, pose de repos.
function droidTorsoPointInFig(torso,x,y,z){
  return new THREE.Vector3(x,y,z).applyMatrix4(torsoToUpperBodyMatrix(torso)).add(new THREE.Vector3(0,UPPER_BODY_REST_Y,0));
}
function installBattleDroidBodyModel(model,index){
  const parts=splitBodyModel(model),torso=parts.torso;
  torso.userData=torso.userData||{};torso.userData.battleDroidTorso=true;
  parts.extras.forEach(extra=>torso.add(extra));
  prepareCharacterModel(torso,bodyTorsoMaterial);
  registerColorZones(torso,'torso',TORSO_MODELS[index].file,bodyTorsoMaterial);
  const body=new THREE.Group();
  body.name='LDrawBody-'+TORSO_MODELS[index].file;
  body.position.y=3.05;body.rotation.x=Math.PI;body.scale.setScalar(LDRAW_SCALE);body.visible=false;
  upperBody.add(body);body.add(torso);
  [bodyTorsoMaterial,bodySleeveMaterial,bodyHandMaterial].forEach(registerFigureMaterial);
  return {group:body,arms:[],hands:[],torso,battleDroid:true};
}
// Les deux bras sont clipsés sur les barres d'épaules, chacun dans un pivot animé par app.js
// (arms[0] = côté -X, arms[1] = côté +X, comme pour un torse classique) : ils se balancent donc à la marche.
async function attachBattleDroidArms(rig){
  const source=await loadCharacterAsset({url:'assets/arms/30377.dat',file:'30377.dat',library:'official'},'un bras mécanique à doubles clips du droïde');
  if(!source)throw new Error('La pièce 30377.dat (bras à clips) est indisponible.');
  const torso=rig.torso,pivots=[],created=[];
  torso.updateMatrix();
  try{
    for(let side=0;side<2;side++){
      const arm=side===0?source:source.clone(true);
      arm.userData=Object.assign({},arm.userData,{characterPartFile:'30377.dat'});
      prepareCharacterModel(arm,bodySleeveMaterial);
      registerColorZones(arm,'sleeves','30377.dat',bodySleeveMaterial);
      arm.name=side===0?'BattleDroid-Left-Arm':'BattleDroid-Right-Arm';
      arm.position.set(0,0,0);arm.quaternion.identity();arm.scale.set(1,1,1);arm.updateMatrix();   // centre du clip = origine de la pièce
      const shoulder=new THREE.Matrix4().multiplyMatrices(torso.matrix,
        new THREE.Matrix4().makeTranslation(side===0?-DROID_SHOULDER_X:DROID_SHOULDER_X,DROID_SHOULDER_Y,0));
      const pivot=new THREE.Group();pivot.userData.armPivot=true;pivot.name=arm.name+'-Pivot';   // repéré par les aperçus du menu
      const restPose=new THREE.Group();   // porte l'éventuelle orientation du torse : pivot.rotation reste libre pour l'animation
      const q=new THREE.Quaternion(),p=new THREE.Vector3(),sc=new THREE.Vector3();
      shoulder.decompose(p,q,sc);
      pivot.position.copy(p);restPose.quaternion.copy(q);restPose.scale.copy(sc);
      pivot.add(restPose);restPose.add(arm);
      rig.group.add(pivot);created.push(pivot);
      pivots[side]=pivot;
    }
    rig.arms=pivots;rig.clippedArms=pivots;
    registerFigureMaterial(bodySleeveMaterial);
    return pivots;
  }catch(error){
    created.forEach(pivot=>{if(pivot.parent)pivot.parent.remove(pivot);});
    throw error;
  }
}
// La tête 30378 : centre de son clip posé sur le segment central de la barre d'épaules. Elle garde l'orientation
// du torse (face vers l'avant, dôme vers le haut) : plus aucune rotation « de rattrapage ».
function connectBattleDroidHead(torso,head){
  const m=torsoToUpperBodyMatrix(torso).multiply(new THREE.Matrix4().makeTranslation(0,DROID_NECK_Y,0));
  m.decompose(head.position,head.quaternion,head.scale);
  head.updateMatrix();head.updateMatrixWorld(true);
  return head;
}
function installBodyModel(model,index,donor){
  if(isBattleDroidTorso(TORSO_MODELS[index]))return installBattleDroidBodyModel(model,index);
  const parts=splitBodyModel(model);
  if(!bodyPartsComplete(parts)){
    if(!donor)throw new Error('Bras ou mains manquants et aucun modèle de référence pour les compléter.');
    const reference=splitBodyModel(donor);
    if(parts.arms.length!==2)parts.arms=reference.arms;
    if(parts.hands.length!==2)parts.hands=reference.hands;
    if(!bodyPartsComplete(parts))throw new Error('Le modèle de référence ne contient pas deux bras et deux mains.');
  }
  const torso=parts.torso,armParts=parts.arms,handParts=parts.hands;
  parts.extras.forEach(extra=>{prepareCharacterModel(extra,bodyTorsoMaterial);torso.add(extra);});   // accessoires fournis avec le torse (cape, col…)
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
    registerColorZones(hand,'hands',TORSO_MODELS[index].file,bodyHandMaterial);   // gants, motifs… : zones recolorables comme le reste
    const armMatrix=new THREE.Matrix4().compose(arm.position,arm.quaternion,arm.scale);
    const handMatrix=new THREE.Matrix4().compose(hand.position,hand.quaternion,hand.scale);
    const handRelative=armMatrix.clone().invert().multiply(handMatrix);
    const pivot=new THREE.Group();pivot.userData.armPivot=true;   // repéré par les aperçus du menu (bras remis à plat)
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
    // Seule la paire standard (bras 3818/3819 + main 3820) est raccordée par ses connecteurs. Les autres (bras 16000/16001, main crochet 2531…)
    // gardent exactement la pose de l'assemblage LDraw, déjà appliquée ci-dessus (handRelative) : les connecteurs de la main standard
    // ne s'appliquent pas à leur géométrie.
    if(/^38(18|19)/i.test(arm.userData.ldrawPart||'')&&/^3820/i.test(hand.userData.ldrawPart||'')){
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
    }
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
  torsoConnectorRoot=rig.torso;
  torsoBottomY=measureTorsoBottomY(rig.torso);
  alignLegsToTorso();
  const activeHead=headModels.get(faceI<HEAD_MODELS.length?faceI:initialHeadIndex);
  if(activeHead&&(isBattleDroidTorso(TORSO_MODELS[index])||activeHead.userData.characterPartFile==='30378.dat')){
    const compatible=isBattleDroidTorso(TORSO_MODELS[index])
      ?activeHead.userData.characterPartFile==='30378.dat'
      :activeHead.userData.characterPartFile!=='30378.dat';
    if(compatible){
      try{connectHeadToSupport(activeHead);setVisFp(activeHead,true);}
      catch(error){setVisFp(activeHead,false);console.warn('[Têtes] Raccord mécanique à rétablir après changement de torse :',error.message);}
    }else{
      // Les têtes d'une autre famille restent chargées pour les vignettes du menu,
      // mais ne sont jamais raccordées au mauvais torse ni affichées à sa place.
      setVisFp(activeHead,false);
    }
  }
  syncIncompatibleHeads();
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
    let rig=null;
    try{
      const droid=isBattleDroidTorso(torso);
      rig=installBodyModel(model,index,droid?null:await bodyDonorFor(model));
      if(droid)await attachBattleDroidArms(rig);
      bodyModels.set(index,rig);
      syncIncompatibleHeads();   // un nouveau torse de référence est disponible pour les têtes de l'autre famille
      return rig;
    }catch(error){
      if(rig&&rig.group&&rig.group.parent)rig.group.parent.remove(rig.group);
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
      next.position.y-=NECK_OFFSET_LDU*LDRAW_SCALE;
      NECK_OFFSET_APPLIED=NECK_OFFSET_LDU;
      next.updateMatrix();next.updateMatrixWorld(true);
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
        previous.position.y-=NECK_OFFSET_LDU*LDRAW_SCALE;
        NECK_OFFSET_APPLIED=NECK_OFFSET_LDU;
        previous.updateMatrix();previous.updateMatrixWorld(true);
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
  const droidLegs=isBattleDroidLegs(LEG_MODELS[index]);
  const legBaseMaterial=droidLegs?battleDroidLegMat:hipsMat;
  const legUniforms=droidLegs?droidLegU:hipsU;
  if(droidLegs){   // seuils propres au droïde (repère local de la géométrie convertie)
    droidLegU.uLegPivot.value=LEG_CONTACT_Y-DROID_LEG_PIVOT_Y*LDRAW_SCALE;
    droidLegU.uLegMin.value=LEG_CONTACT_Y-DROID_LEG_FULL_Y*LDRAW_SCALE;
    droidLegU.uLegMax.value=LEG_CONTACT_Y-DROID_LEG_NONE_Y*LDRAW_SCALE;
  }
  prepareCharacterModel(model,legBaseMaterial);
  const hipsNodes=new Set();   // maillages de la plaque de hanches : ils reçoivent hipsPlateMat au lieu de hipsMat
  (model.userData.ldrawPartInstances||[]).filter(instance=>/^3815[^/\\]*\.dat$/i.test(instance.part))
    .forEach(instance=>instance.object.traverse(node=>{if(node.isMesh)hipsNodes.add(node);}));
  const toPlate=source=>source===hipsMat?hipsPlateMat:source;
  hipsNodes.forEach(node=>{node.material=Array.isArray(node.material)?node.material.map(toPlate):toPlate(node.material);});
  model.userData.hasHipsPlate=hipsNodes.size>0;
  const meshes=[],bounds=new THREE.Box3().makeEmpty();
  model.updateMatrixWorld(true);
  model.traverse(node=>{
    if(!node.isMesh)return;
    meshes.push({node,matrix:node.matrixWorld.clone()});
  });
  const partOrientation=new THREE.Matrix4();
  partOrientation.makeRotationX(Math.PI);   // LDraw a Y vers le bas : on retourne l'assemblage (valable aussi pour 30376 : pieds vers le bas)
  const conversion=new THREE.Matrix4().makeTranslation(0,LEG_CONTACT_Y,0)
    .multiply(new THREE.Matrix4().makeScale(LDRAW_SCALE,LDRAW_SCALE,LDRAW_SCALE))
    .multiply(partOrientation);
  meshes.forEach(({node,matrix})=>{
    const transform=conversion.clone().multiply(matrix);
    node.geometry=node.geometry.clone();
    node.geometry.applyMatrix4(transform);
    if(transform.determinant()<0)reverseGeometryWinding(node.geometry);
    if(droidLegs)node.geometry=splitDroidFeet(node.geometry,Math.max(LDRAW_SCALE,.08),LEG_CONTACT_Y-DROID_FOOT_ZONE_Y*LDRAW_SCALE);
    node.parent.remove(node);
    node.position.set(0,0,0);
    node.quaternion.identity();
    node.scale.set(1,1,1);
    model.add(node);
    node.geometry.computeBoundingBox();
    node.geometry.computeBoundingSphere();
    bounds.union(node.geometry.boundingBox);
    node.customDepthMaterial=hipsDepthMaterial(legUniforms);
    node.userData.brickAnimatedLegMesh=true;
    // Masque de sommets + uniformes lus par la passe SSAO : jambes articulées (classiques et mécaniques).
    node.geometry.setAttribute('aLegMask',new THREE.BufferAttribute(new Float32Array(node.geometry.attributes.position.count).fill(1),1));
    node.brickLegUniforms=legUniforms;node.onBeforeRender=window.__brickLegSSAOBeforeRender;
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
      if(source===hipsMat||source===hipsPlateMat||source===battleDroidLegMat)return source;
      if(animatedMaterials.has(source))return animatedMaterials.get(source);
      const material=source.clone();
      const previousCompile=material.onBeforeCompile;
      material.onBeforeCompile=shader=>{
        if(typeof previousCompile==='function')previousCompile(shader);
        legPatch(shader,true,false,legUniforms);
      };
      material.customProgramCacheKey=()=> 'brickworld-animated-legs-v1';
      animatedMaterials.set(source,material);
      registerFigureMaterial(material);
      return material;
    };
    node.material=Array.isArray(node.material)?node.material.map(animate):animate(node.material);
    node.customDepthMaterial=hipsDepthMaterial(legUniforms);
  });
  // Le positionnement vertical n'est plus décidé ici : il dépend du torse actif
  // (voir alignLegsToTorso). On ne garde que le pied, dans le repère local de la géométrie.
  registerColorZones(model,'legs',LEG_MODELS[index].file,legBaseMaterial,{ownsMaterials:true});
  model.userData.battleDroidLegs=droidLegs;
  // Centre (repère local du modèle converti) du clip qui s'accroche à la barre de hanches du torse.
  model.userData.legTopLocalY=droidLegs?LEG_CONTACT_Y-DROID_LEG_CLIP_Y*LDRAW_SCALE:LEG_CONTACT_Y;
  model.userData.footLocalY=bounds.min.y;
  model.name='LDrawLegs';
  model.visible=false;
  fig.add(model);
  registerFigureMaterial(legBaseMaterial);registerFigureMaterial(hipsMat);registerFigureMaterial(hipsPlateMat);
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
  const droidTorsoActive=isBattleDroidTorso(TORSO_MODELS[torsoIndex]);
  if(droidTorsoActive&&!(model.userData&&model.userData.battleDroidLegs)){
    model.visible=false;characterLegOffset=0;characterHeight=4.9;
    return;
  }
  if(model.userData&&model.userData.battleDroidLegs){
    if(!droidTorsoActive||!torsoConnectorRoot){
      model.visible=false;characterLegOffset=0;characterHeight=4.9;
      return;
    }
    try{
      // Le centre du clip des jambes (30376) est posé exactement sur l'axe de la barre de hanches du torse.
      // Tout est calculé dans le repère de la figurine : le sol n'est donc plus décalé par la position du personnage dans le monde.
      const s=LDRAW_SCALE;
      const bar=droidTorsoPointInFig(torsoConnectorRoot,0,DROID_HIP_BAR_Y,0);
      if(!Number.isFinite(model.userData.legTopLocalY)||!Number.isFinite(model.userData.footLocalY))
        throw new Error('Dimensions des jambes du droïde invalides.');
      model.position.set(bar.x,bar.y-model.userData.legTopLocalY,bar.z);
      model.visible=true;
      const footY=model.userData.footLocalY+model.position.y;
      const headTop=droidTorsoPointInFig(torsoConnectorRoot,0,DROID_NECK_Y-DROID_HEAD_TOP_LDU,0).y;
      characterLegOffset=-footY;characterHeight=Math.max(.5,headTop-footY);
      if(window.hudInvalidate)window.hudInvalidate(true);
    }catch(error){
      model.visible=false;characterLegOffset=0;characterHeight=4.9;
      console.error('[Droïde] Raccord des jambes mécaniques impossible :',error);
    }
    return;
  }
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
  if(isBattleDroidTorso(TORSO_MODELS[torsoIndex])&&!(model.userData&&model.userData.battleDroidLegs))return false;
  if(model.userData&&model.userData.battleDroidLegs&&!model.visible)return false;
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
let HEAD_OFFSET_STANDARD_LDU=15,HEAD_OFFSET_MOLDED_LDU=-9,NECK_OFFSET_LDU=6,NECK_OFFSET_APPLIED=0;
// Réglage en direct depuis la console : setHeadOffsets(15,-9) (classiques, moulées, en LDU ; + = vers le haut).
// setNeckOffset(12) abaisse l'accessoire de cou pour le poser juste au-dessus du plat du torse (LDU ; + = vers le bas).
// Re-raccorde la tête affichée et affiche les valeurs à reporter ci-dessus.
window.setHeadOffsets=(standard,molded)=>{
  if(Number.isFinite(standard))HEAD_OFFSET_STANDARD_LDU=standard;
  if(Number.isFinite(molded))HEAD_OFFSET_MOLDED_LDU=molded;
  const head=headModels.get(faceI<HEAD_MODELS.length?faceI:initialHeadIndex);
  if(head)connectHeadToSupport(head);
  if(!isBattleDroidTorso(TORSO_MODELS[torsoIndex]))headModels.forEach(h=>{if(h!==head&&h.parent===upperBody)try{connectHeadToSupport(h);}catch(e){}});
  console.log('[Têtes] décalages : classiques',HEAD_OFFSET_STANDARD_LDU,'LDU, moulées',HEAD_OFFSET_MOLDED_LDU,'LDU');
};
window.setNeckOffset=(ldu)=>{
  if(Number.isFinite(ldu))NECK_OFFSET_LDU=ldu;
  const n=activeNeckModel;
  if(n){
    n.position.y+=NECK_OFFSET_APPLIED*LDRAW_SCALE;      // annule l'offset précédent
    n.position.y-=NECK_OFFSET_LDU*LDRAW_SCALE;          // applique le nouvel offset
    NECK_OFFSET_APPLIED=NECK_OFFSET_LDU;
    n.updateMatrix();n.updateMatrixWorld(true);
  }
  console.log('[Accessoires de cou] décalage :',NECK_OFFSET_LDU,'LDU');
};
// Une tête de l'autre famille que le torse actif (têtes classiques quand le joueur est le droïde, ou l'inverse) reste masquée,
// mais sa matrice doit rester VALIDE : les PNJ et les joueurs distants copient les têtes chargées. Non raccordée, elle gardait
// l'origine du repère (donc le niveau des jambes). On la raccorde à un torse de référence de sa propre famille, déjà chargé.
function connectHeadToReferenceTorso(head){
  if(!head)return false;
  const mechanical=head.userData&&head.userData.characterPartFile==='30378.dat';
  let reference=null;
  for(const rig of bodyModels.values())if(!!rig.battleDroid===mechanical){reference=rig.torso;break;}
  if(!reference)return false;
  const waiting=head.userData.awaitingBattleDroidTorso,visible=head.visible;
  try{connectHeadToSupport(head,reference);}
  catch(error){console.warn('[Têtes] Raccord de référence impossible :',error.message);return false;}
  head.userData.awaitingBattleDroidTorso=waiting;head.visible=visible;
  return true;
}
function syncIncompatibleHeads(){
  const droidTorso=isBattleDroidTorso(TORSO_MODELS[torsoIndex]);
  headModels.forEach(head=>{
    const mechanical=head.userData&&head.userData.characterPartFile==='30378.dat';
    if(droidTorso!==mechanical)connectHeadToReferenceTorso(head);
  });
}
function connectHeadToSupport(head,support=torsoConnectorRoot){
  if(!head)throw new Error('La tête sélectionnée est indisponible pour le raccord.');
  if(!support)throw new Error('Le tenon du cou sur le torse est indisponible.');
  if(head.parent!==upperBody)upperBody.add(head);
  const droidSupport=!!(support.userData&&support.userData.battleDroidTorso);
  if(droidSupport){
    if(head.userData.characterPartFile!=='30378.dat')throw new Error('Le torse mécanique 30375ps3.dat exige la tête à clip 30378.dat.');
    if(support===torsoConnectorRoot)head.userData.awaitingBattleDroidTorso=false;
    return connectBattleDroidHead(support,head);
  }
  if(head.userData.characterPartFile==='30378.dat')throw new Error('La tête mécanique 30378.dat est réservée au torse de droïde 30375ps3.dat.');

  // Le torse est retourné dans le repère du personnage (rotation X = PI).
  // Son tenon pointe donc vers -Y dans le monde. Le socket local de la tête
  // doit être orienté +Y pour que le sommet de la tête reste vers le haut.
  // Un axe -Y retournait les têtes classiques sous le cou.
  const parentConnectors=verticalConnectors(support,'stud','output',1);
  const childConnectors=verticalConnectors(head,'socket','input',1);
  const match=BrickConnectors.findCompatible(parentConnectors,childConnectors);
  if(!match)throw new Error('Aucun raccord vertical compatible entre le tenon du torse et le socket de tête.');

  // L'algorithme de connexion calcule l'insertion avec le MINIMUM des deux
  // profondeurs. Le tenon du torse ayant souvent une profondeur détectée nulle,
  // modifier uniquement `depth` ne changeait donc pas la hauteur réelle.
  // On raccorde d'abord les axes mécaniques, puis on applique un décalage explicite
  // dans le repère vertical du personnage (1 LDU = LDRAW_SCALE unités du jeu).
  BrickConnectors.connect(support,match.parent,head,match.child);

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
  const droidTorso=isBattleDroidTorso(TORSO_MODELS[torsoIndex]);
  if(neck){
    if(neck.parent!==upperBody)upperBody.add(neck);
    if(droidTorso){
      // Le torse 30375ps3.dat n'a pas de tenon vertical standard : les
      // accessoires de cou classiques sont donc exclus de son aperçu.
      neck.visible=false;
    }else{
      connectCharacterPart(torsoConnectorRoot,neck);
      neck.position.y-=NECK_OFFSET_LDU*LDRAW_SCALE;
      NECK_OFFSET_APPLIED=NECK_OFFSET_LDU;
      neck.visible=true;
      neck.updateMatrix();neck.updateMatrixWorld(true);
    }
  }
  if(head){
    const droidTorso=isBattleDroidTorso(TORSO_MODELS[torsoIndex]);
    const compatible=droidTorso?head.userData.characterPartFile==='30378.dat':head.userData.characterPartFile!=='30378.dat';
    if(compatible)connectHeadToSupport(head);
    else{head.visible=false;head.userData.awaitingBattleDroidTorso=head.userData.characterPartFile==='30378.dat';connectHeadToReferenceTorso(head);}
  }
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
  model.userData.characterPartFile=head.file;
  model.rotation.x=Math.PI;
  model.scale.setScalar(LDRAW_SCALE);

  const detectedConnectors=BrickConnectors.detect(model);

  // Conserver les tenons du sommet pour les cheveux et les casques.
  model.userData.accessoryStuds=detectedConnectors.filter(connector=>
    connector.type==='stud'&&connector.role==='output'
  );

  let neckConnectors;

  if(head.file==='30378.dat'){
    const mechanical=BrickConnectors.analyze(model).connectors;
    model.userData.legoConnectors=mechanical;
    if(!mechanical.length)throw new Error('Aucun clip mécanique détecté sur la tête 30378.dat.');
    neckConnectors=model.userData.legoConnectors;
  }else if(head.customHead){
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
    const droidTorso=isBattleDroidTorso(TORSO_MODELS[torsoIndex]);
    const compatible=droidTorso?head.file==='30378.dat':head.file!=='30378.dat';
    if(!compatible){
      model.visible=false;model.userData.awaitingBattleDroidTorso=head.file==='30378.dat';
      connectHeadToReferenceTorso(model);
    }else connectHeadToSupport(model);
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
// ---------- Assemblages tenus en main (Minikit…) ----------
// Un assemblage est un groupe de pièces LDraw posées par le constructeur. Pour le tenir comme un pistolet, on le reconstruit dans le repère LDU
// d'un objet tenu normal (y vers le bas), puis on lit la BARRE tenable de chaque pièce (poignée de la 2540…) et on la ramène dans ce repère.
// Hypothèse sur le fichier : matrix = pose de la pièce dans le monde du jeu SANS le retournement (x,-y,-z) ni l'échelle LDRAW_SCALE, que le constructeur
// applique à l'intérieur de chaque pièce (c'est ce que montrent les matrices du Minikit : rotations pures, unités = tenons).
const assemblyPartLoads=new Map(),assemblyScans=new Map();
function loadAssemblyPart(id,library){
  const key=library+'/'+id.toLowerCase();
  if(!assemblyPartLoads.has(key))assemblyPartLoads.set(key,(async()=>{
    const file=id+'.dat',dirs=['assets/ldraw/'+library+'/parts/','assets/items/','assets/tiles/','assets/ldraw/official/parts/'];
    for(const dir of dirs){
      try{const part=await loadDatModel({url:dir+file,file,library});if(part)return part;}catch(_){}
    }
    console.warn('[Item] Pièce d’assemblage introuvable :',file);return null;
  })());
  return assemblyPartLoads.get(key);
}
function tintAssemblyPart(part,hex,world=false){   // couleur de la pièce posée = code 16 ; les autres couleurs (impressions) restent
  const lines=[];
  part.traverse(node=>{
    if(node.isLine){lines.push(node);return;}
    if(!node.isMesh)return;
    const recolor=m=>{
      if(!m||!m.userData||String(m.userData.code)!=='16'||!Number.isFinite(hex))return m;
      let c;
      if(world){
        // Même famille de matériau que les briques du monde (liteMatShared) :
        // teinte linéaire, rugosité et intensité d'environnement identiques.
        c=new THREE.MeshStandardMaterial({color:typeof lin==='function'?lin(hex):hex,roughness:.48,envMapIntensity:typeof LOOK!=='undefined'?LOOK.envMap:1,transparent:!!m.transparent,opacity:Number.isFinite(m.opacity)?m.opacity:1,depthWrite:m.depthWrite});
        c.side=m.side;c.vertexColors=m.vertexColors;c.userData=Object.assign({},m.userData||{});
      }else{c=m.clone();c.color.setHex(hex);c.userData=Object.assign({},m.userData);}
      return c;
    };
    node.material=Array.isArray(node.material)?node.material.map(recolor):recolor(node.material);
    node.castShadow=node.receiveShadow=true;
  });
  lines.forEach(line=>line.parent&&line.parent.remove(line));
}
function scanAssemblyPart(api,id,source,library){   // barres tenables d'une pièce (repère de la pièce), une seule lecture par référence
  const key=library+'/'+id.toLowerCase();
  if(!assemblyScans.has(key))assemblyScans.set(key,(async()=>{
    const text=source.userData.ldrawSourceText;
    if(!text)return null;
    const result=await api.scan(text,api.makeResolver({library}),{holdable:true});
    if(!result||!result.bars||!result.bars.length)return null;
    const box=new THREE.Box3().setFromObject(source).expandByScalar(12);   // même contrôle de repère que scanHoldablePart
    const bars=result.bars.filter(b=>Array.isArray(b.center)&&box.containsPoint(new THREE.Vector3(...b.center)));
    return bars.length?{bars,connectors:(result.connectors||[]).filter(c=>c.type==='bar')}:null;
  })().catch(error=>{console.warn('[Item] Lecture de la partie tenable impossible pour',id,':',error);return null;}));
  return assemblyScans.get(key);
}
async function loadAssemblyModel(item,world=false){
  const url=item.url||('assets/'+item.directory+'/'+item.file);
  const response=await fetch(url);
  if(!response.ok)throw new Error('HTTP '+response.status+' pour '+url);
  const data=await response.json();
  const specs=(Array.isArray(data&&data.specs)?data.specs:[]).filter(sp=>sp&&sp.kind==='part'&&typeof sp.id==='string'&&Array.isArray(sp.matrix)&&sp.matrix.length===16&&sp.matrix.every(Number.isFinite));
  if(!specs.length)throw new Error('Assemblage vide ou illisible : '+url);
  const V=THREE.Vector3,M=THREE.Matrix4,library=item.library||'official';
  const poses=specs.map(sp=>new M().fromArray(sp.matrix));
  const centre=new V();poses.forEach(m=>centre.add(new V().setFromMatrixPosition(m)));centre.multiplyScalar(1/poses.length);
  const refInv=new M().makeTranslation(centre.x,centre.y,centre.z).invert();
  const C=new M().makeScale(LDRAW_SCALE,-LDRAW_SCALE,-LDRAW_SCALE),Cinv=new M().copy(C).invert();   // LDU → jeu : (x,-y,-z)·échelle
  const api=await ensureLDrawScan();
  const group=new THREE.Group(),connectors=[],allBars=[];
  const mapVec=(a,L,dir)=>{const v=new V(...a);return(dir?v.transformDirection(L):v.applyMatrix4(L)).toArray();};
  let placed=0;
  for(let i=0;i<specs.length;i++){
    const sp=specs[i],source=await loadAssemblyPart(sp.id,library);
    if(!source){console.warn('[Item] Pièce « '+sp.id+' » introuvable : ignorée dans',item.name);continue;}
    const L=new M().copy(Cinv).multiply(refInv).multiply(poses[i]).multiply(C);   // pose de la pièce dans le repère LDU de l'assemblage
    const part=source.clone(true);part.userData={ldrawPart:sp.id};
    tintAssemblyPart(part,sp.color,world);
    L.decompose(part.position,part.quaternion,part.scale);part.updateMatrix();
    group.add(part);placed++;
    if(api&&typeof api.scan==='function'){
      const scan=await scanAssemblyPart(api,sp.id,source,library);
      if(scan){
        const tag=id=>i+':'+id;   // un identifiant de barre par exemplaire de pièce
        scan.bars.forEach(b=>allBars.push(Object.assign({},b,{id:tag(b.id),center:mapVec(b.center,L),axis:mapVec(b.axis,L,true)})));
        scan.connectors.forEach(c=>{if(Array.isArray(c.position)&&Array.isArray(c.axis))connectors.push(Object.assign({},c,{bar:tag(c.bar),position:mapVec(c.position,L),axis:mapVec(c.axis,L,true)}));});
      }
    }
  }
  if(!placed)throw new Error('Aucune pièce de l’assemblage « '+item.name+' » n’a pu être chargée.');
  group.name='LDrawAssembly-'+(item.name||'item');
  group.userData.upright=true;   // objet à porter (pas une arme) : debout au repos, jamais de mode tir
  group.userData.legoConnectors=connectors;
  const best=api&&typeof api.pickGrip==='function'&&allBars.length?api.pickGrip(allBars):null;
  if(best)group.userData.gripBar={id:best.id,center:best.center,axis:best.axis,length:best.length,radius:best.radius};
  console.info('[Item] Assemblage « '+item.name+' » :',placed+'/'+specs.length,'pièces,',allBars.length,'barre(s) tenable(s)',best?'(prise : '+best.id+')':'(aucune : placement géométrique)');
  return group;
}
// L’inventaire réutilise le chargeur natif des assemblages : mêmes repères LDU,
// même conversion d’axes et même détection des barres tenables que les objets du personnage.
window.loadInventoryAssemblyModel=(item,world=false)=>loadAssemblyModel(item,world);
// Axes d'un objet porté : le bas est le bas de l'assemblage (+Y en LDU), l'avant est perpendiculaire à la barre tenue.
function uprightAxes(model,bar,geo){
  const V=THREE.Vector3,a=new V(...bar.axis).normalize(),eH=new V(0,1,0);
  const eB=new V().crossVectors(eH,a);
  if(eB.lengthSq()<.04)eB.set(0,0,1);   // barre verticale : sens d'« avant » arbitraire
  return{eB:eB.normalize(),eH,muzzle:geo.center.clone(),pole:false};
}
async function loadHeldItem(index){
  if(heldItems.has(index))return heldItems.get(index);
  if(heldItemLoads.has(index))return heldItemLoads.get(index);
  const item=ITEM_MODELS[index];
  const request=(async()=>{
    await characterModelsPromise;
    const isAssembly=item.kind==='assembly';
    let model=null;
    try{
      model=isAssembly?await loadAssemblyModel(item):await loadCharacterAsset(
        {url:'assets/'+item.directory+'/'+item.file,file:item.file,library:item.library||'official'},
        '« '+item.name+' »'
      );
    }catch(error){console.error('Chargement de l’item « '+item.name+' » impossible :',error);}
    if(!model)return null;
    try{
      if(!isAssembly)prepareCharacterModel(model,itemMaterial);   // un assemblage garde les couleurs de ses pièces (voir loadAssemblyModel)
      const hand=characterHands[0];
      if(!hand)throw new Error('La main droite du personnage est indisponible.');
      if(!isAssembly){
      model.userData.legoConnectors=item.gripConnector?[item.gripConnector]:BrickConnectors.detect(model);
      await scanHoldablePart(item,model);   // toujours : la prise par la pince a besoin de la BARRE lue dans le .dat, même si le catalogue fournit un gripConnector
      }   // (assemblage : connecteurs et barre tenable déjà posés par loadAssemblyModel)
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
// Lit dans le .dat de l'objet la BARRE tenable (cylindre de rayon 4 que la pince de la main serre) et la fusionne aux connecteurs de l'objet.
let ldrawScanPromise=null;
function ensureLDrawScan(){
  if(window.LDrawScan)return Promise.resolve(window.LDrawScan);
  if(!ldrawScanPromise)ldrawScanPromise=new Promise(resolve=>{   // ldraw-scan.js n'est pas déjà dans la page : on le charge
    const script=document.createElement('script');script.src='ldraw-scan.js';
    script.onload=()=>resolve(window.LDrawScan||null);script.onerror=()=>resolve(null);document.head.appendChild(script);
  });
  return ldrawScanPromise;
}
async function scanHoldablePart(item,model){
  try{
    const api=await ensureLDrawScan();
    if(!api||typeof api.scan!=='function'||typeof api.pickGrip!=='function')return;
    const response=await fetch('assets/'+item.directory+'/'+item.file,{cache:'force-cache'});
    if(!response.ok)return;
    const result=await api.scan(await response.text(),api.makeResolver({library:item.library||'official'}),{holdable:true});
    if(!result.bars||!result.bars.length)return;
    // contrôle du repère : le centre de la barre lue dans le .dat doit se trouver dans la boîte du modèle chargé
    const geo=analyzeGunGeometry(model),best=api.pickGrip(result.bars);
    if(!best)return;
    if(geo){
      const box=geo.lb.clone().expandByScalar(12),c=new THREE.Vector3(...best.center);
      if(!box.containsPoint(c)){console.warn('[Item] Barre du .dat hors du modèle (repère différent) : ignorée pour',item.file);return;}
    }
    const analysis={connectors:model.userData.legoConnectors||[]};
    api.merge(analysis,{connectors:result.connectors.filter(c=>c.type==='bar'),unknown:result.unknown,studCount:0});
    model.userData.legoConnectors=analysis.connectors;
    model.userData.gripBar={id:best.id,center:best.center,axis:best.axis,length:best.length,radius:best.radius};
  }catch(error){console.warn('[Item] Lecture de la partie tenable impossible pour',item.file,':',error);}
}
// Prépare les pièces LDraw du catalogue d'inventaire avec le même scanner de
// barres tenables que les armes natives (pour une prise par la pince, pas un
// simple centrage dans la paume).
window.prepareInventoryItemForHand=async(item,model)=>{
  if(!item||!model)return;
  model.userData.legoConnectors=model.userData.legoConnectors||[];
  if(item.gripConnector)model.userData.legoConnectors.push(item.gripConnector);
  await scanHoldablePart({file:item.file,directory:'items',library:item.library||'official'},model);
};

async function cycleHeldItem(){
  if(!ITEM_MODELS.length)return;
  const request=++heldItemRequest;
  const next=heldItemIndex+1<ITEM_MODELS.length?heldItemIndex+1:-1;
  heldItems.forEach(model=>{model.visible=false;});
  if(window.Shooter)Shooter.onItemChange();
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
      const recolor=material=>material&&material.userData&&String(material.userData.code)==='16'?hairMaterial:(isInkSource(material)?blackInk(material):material);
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
// Mode classique : la souris est capturée (déplacer la souris oriente la caméra, plus besoin de glisser). Échap la libère (menus), un clic sur la scène la recapture.
// Le mode construction garde le curseur libre. Un verrouillage ne peut être demandé que depuis un geste de l'utilisateur (clic, touche).
// Menus : tant qu'un menu est ouvert (Personnalisation, Réglages, Construction, Réseau, roue…), la souris reste LIBRE (curseur visible,
// la caméra ne tourne plus). Un menu s'ouvrant au clavier (ex. R) libère aussi la capture en cours. Pour un menu ajouté ailleurs
// (roue, etc.) : lui donner l'attribut data-game-menu (visible = ouvert) ou mettre la classe « menu-open » sur <body>.
const MENU_IDS=['charPanel','settingsPanel','buildPanel','netPanel'];
function menuOpen(){
  if(document.body&&document.body.classList.contains('menu-open'))return true;
  const wheel=document.getElementById('wheel');   // roue de commandes (wheel.js) : R maintenu
  if(wheel&&wheel.classList.contains('open'))return true;
  for(const id of MENU_IDS){const el=document.getElementById(id);if(el&&!el.hidden&&el.getClientRects().length)return true;}
  const extra=document.querySelectorAll('[data-game-menu]');
  for(const el of extra)if(!el.hidden&&el.getClientRects().length)return true;
  return false;
}
let relockPending=false;
function releaseLockForMenu(){
  if(menuOpen()){
    if(document.pointerLockElement&&document.exitPointerLock){relockPending=true;try{document.exitPointerLock();}catch(e){}}
  }else if(relockPending){   // plus aucun menu à l'écran : la souris est recapturée (sinon, un clic sur la scène suffit)
    relockPending=false;
    if(!build&&document.pointerLockElement!==renderer.domElement)requestGameLock();
  }
}
window.GameMenus={isOpen:menuOpen,sync:releaseLockForMenu};
(function watchMenus(){
  const start=()=>{
    const mo=new MutationObserver(releaseLockForMenu);
    MENU_IDS.forEach(id=>{const el=document.getElementById(id);if(el)mo.observe(el,{attributes:true,attributeFilter:['hidden','class','style']});});
    mo.observe(document.body,{attributes:true,attributeFilter:['class']});
    const watchWheel=()=>{const w=document.getElementById('wheel');if(w)mo.observe(w,{attributes:true,attributeFilter:['class']});};
    watchWheel();
    new MutationObserver(()=>{watchWheel();releaseLockForMenu();}).observe(document.body,{childList:true});   // menus ajoutés après coup (roue…)
    document.querySelectorAll('[data-game-menu]').forEach(el=>mo.observe(el,{attributes:true,attributeFilter:['hidden','class','style']}));
  };
  if(document.body)start();else addEventListener('DOMContentLoaded',start);
})();
document.addEventListener('keydown',()=>{setTimeout(releaseLockForMenu,0);},true);   // menu ouvert par une touche
document.addEventListener('keyup',()=>{setTimeout(releaseLockForMenu,0);},true);     // R relâchée : la roue se referme puis la souris revient (geste utilisateur encore valide)
function requestGameLock(){
  if(build||menuOpen()||document.pointerLockElement===renderer.domElement||!renderer.domElement.requestPointerLock)return;
  try{const result=renderer.domElement.requestPointerLock();if(result&&typeof result.catch==='function')result.catch(()=>{});}catch(e){}
}
function requestFirstPersonLock(){requestGameLock();}   // nom conservé (appelé ailleurs)
const lockHint=document.createElement('div');lockHint.id='lockHint';
lockHint.textContent='Cliquez sur la scène pour capturer la souris · Échap pour la libérer';
const lockStyle=document.createElement('style');
lockStyle.textContent='#lockHint{position:fixed;left:50%;top:14px;transform:translateX(-50%);padding:5px 12px;border-radius:999px;background:rgba(0,0,0,.5);color:#fff;font:12px system-ui,sans-serif;pointer-events:none;z-index:6;display:none}'
  +'body.mouse-free:not(.aiming) #lockHint{display:block}@media (pointer:coarse){#lockHint{display:none!important}}';
(function(){const mount=()=>{document.head.appendChild(lockStyle);document.body.appendChild(lockHint);};if(document.body)mount();else addEventListener('DOMContentLoaded',mount);})();
window.syncLockHint=()=>{document.body.classList.toggle('mouse-free',!build&&document.pointerLockElement!==renderer.domElement);};
document.addEventListener('pointerlockchange',()=>window.syncLockHint());
// Le navigateur replace le curseur à la sortie du pointer lock. Ne pas traiter
// ce déplacement comme la suite d'un glissement caméra commencé avant la capture.
let escapeView=null;
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&document.pointerLockElement===renderer.domElement)escapeView={yaw,pitch};
},true);
document.addEventListener('pointerlockchange',()=>{
  down=null;
  if(document.pointerLockElement!==renderer.domElement&&escapeView){yaw=escapeView.yaw;pitch=escapeView.pitch;escapeView=null;}
});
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
addEventListener('wheel',e=>{if(window.Shooter&&Shooter.active)return;if(e.target instanceof Element&&e.target.closest('#bar,#help,#charPanel'))return;dist=Math.max(.08,Math.min(40,dist+e.deltaY*.02));syncFirstPersonVisual();},{passive:true});
// API de zoom pour les gâchettes de manette : delta positif = zoom avant.
window.GamepadZoom=delta=>{if(!Number.isFinite(delta))return;dist=Math.max(.08,Math.min(40,dist-delta));syncFirstPersonVisual();};   // le zoom active/désactive la première personne et son verrouillage souris
addEventListener('contextmenu',e=>e.preventDefault());
let down=null;const mouse=new THREE.Vector2(),rc=new THREE.Raycaster();
renderer.domElement.addEventListener('pointerdown',e=>{if(window.Shooter&&Shooter.handlePointerDown(e)){down=null;return;}mouse.set(e.clientX/innerWidth*2-1,-(e.clientY/innerHeight)*2+1);if(!build&&e.pointerType!=='touch'){if(menuOpen())setTimeout(()=>{if(!menuOpen())requestGameLock();},0);else requestGameLock();down=null;return;}down={x:e.clientX,y:e.clientY,b:e.button,m:0};});   // clic dans la vue subjective : capture de la souris
addEventListener('pointermove',e=>{
  mouse.set(e.clientX/innerWidth*2-1,-(e.clientY/innerHeight)*2+1);
  if(document.pointerLockElement===renderer.domElement){if(menuOpen()){releaseLockForMenu();return;}yaw-=e.movementX*.0026;pitch=clampPitch(pitch+e.movementY*.0026);return;}
  if(down){const dx=e.clientX-down.x,dy=e.clientY-down.y;down.m+=Math.abs(dx)+Math.abs(dy);
    yaw-=dx*.006;pitch=clampPitch(pitch+dy*.005);down.x=e.clientX;down.y=e.clientY;}});
addEventListener('pointercancel',()=>{down=null;});
addEventListener('pointerup',()=>{
  if(down&&down.m<6&&build){down.b===2?removeAt():place();} down=null;});

// ---------- Mode tir (clic droit avec un pistolet en main) ----------
// Clic droit MAINTENU : mode tir tant que le bouton est enfoncé (caméra par-dessus l'épaule droite, personnage à gauche de l'écran, viseur au centre).
// Clic gauche (maintenu) : tire. Le tir part de l'arme et file droit vers le centre de l'écran (hitscan).
// Se désactive tout seul si l'on change d'objet (I), passe en construction (B), monte en véhicule, meurt ou perd le verrouillage de la souris (Échap).
const Shooter=(()=>{
  const BACK=8.5,SIDE=2.8,FOV=58,FIRE_DELAY=.2,RANGE=160;
  const st={active:false,ready:0,k:0,cooldown:0,recoil:0,firing:false,hitFlash:0,hadLock:false};
  const heldModel=()=>heldItemIndex>=0?heldItems.get(heldItemIndex):null;
  const hasGun=()=>{const m=heldModel();return !!(m&&m.visible&&!m.userData.upright);};
  const blockedNow=()=>build||menuOpen()||(typeof ST!=='undefined'&&ST.dead)||!!(window.VehicleSystem&&VehicleSystem.isDriving&&VehicleSystem.isDriving());
  // --- interface : viseur ---
  const style=document.createElement('style');
  style.textContent='#crosshair{position:fixed;left:50%;top:50%;width:0;height:0;pointer-events:none;z-index:6;opacity:0;transition:opacity .15s}'
    +'body.aiming #crosshair,body.aiming #aimHint{opacity:1}'
    +'#crosshair i{position:absolute;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.6)}'
    +'#crosshair .h{width:10px;height:2px;top:-1px}#crosshair .l{left:-20px}#crosshair .r{left:10px}'
    +'#crosshair .v{width:2px;height:10px;left:-1px}#crosshair .t{top:-20px}#crosshair .b{top:10px}'
    +'#crosshair .d{width:3px;height:3px;left:-1.5px;top:-1.5px;border-radius:50%}'
    +'#crosshair.hit i{background:#ff4b3a}'
    +'#aimHint{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);padding:5px 12px;border-radius:999px;background:rgba(0,0,0,.45);color:#fff;font:12px system-ui,sans-serif;pointer-events:none;z-index:6;opacity:0;transition:opacity .15s}';
  const cross=document.createElement('div');cross.id='crosshair';
  cross.innerHTML='<i class="h l"></i><i class="h r"></i><i class="v t"></i><i class="v b"></i><i class="d"></i>';
  const hint=document.createElement('div');hint.id='aimHint';hint.textContent='Clic gauche : tirer · Relâcher le clic droit : quitter la visée';
  const mount=()=>{document.head.appendChild(style);document.body.appendChild(cross);document.body.appendChild(hint);};
  if(document.body)mount();else addEventListener('DOMContentLoaded',mount);
  // --- son (synthétisé : aucun fichier requis) ---
  let ac=null;
  function shotSound(){
    try{
      ac=ac||new (window.AudioContext||window.webkitAudioContext)();if(ac.state==='suspended')ac.resume();
      const len=.14,buf=ac.createBuffer(1,Math.floor(ac.sampleRate*len),ac.sampleRate),ch=buf.getChannelData(0);
      for(let i=0;i<ch.length;i++)ch[i]=(Math.random()*2-1)*Math.pow(1-i/ch.length,3);
      const src=ac.createBufferSource(),flt=ac.createBiquadFilter(),gain=ac.createGain();
      src.buffer=buf;flt.type='lowpass';flt.frequency.value=2600;gain.gain.value=.3;
      src.connect(flt);flt.connect(gain);gain.connect(ac.destination);src.start();
    }catch(e){}
  }
  // --- effets : traînées, éclair de bouche, étincelles d'impact ---
  const tracerGeo=new THREE.BoxGeometry(1,1,1),sparkGeo=new THREE.BoxGeometry(.16,.16,.16);
  const tracers=[],sparks=[];
  for(let i=0;i<8;i++){
    const m=new THREE.Mesh(tracerGeo,new THREE.MeshBasicMaterial({color:0xffe28a,transparent:true,depthWrite:false,fog:false}));
    m.visible=false;m.frustumCulled=false;scene.add(m);tracers.push({m,life:0});
  }
  for(let i=0;i<20;i++){
    const m=new THREE.Mesh(sparkGeo,new THREE.MeshBasicMaterial({color:0xfff0b0,transparent:true,fog:false}));
    m.visible=false;scene.add(m);sparks.push({m,life:0,vx:0,vy:0,vz:0});
  }
  const flash=new THREE.Mesh(new THREE.SphereGeometry(.35,8,6),new THREE.MeshBasicMaterial({color:0xffd070,transparent:true,fog:false}));
  flash.visible=false;scene.add(flash);let flashLife=0;
  const _o=new THREE.Vector3(),_d=new THREE.Vector3(),_p=new THREE.Vector3(),_end=new THREE.Vector3(),_mz=new THREE.Vector3(),_sz=new THREE.Vector3();
  const shotRay=new THREE.Raycaster();
  function spawnTracer(from,to){
    const t=tracers.find(q=>q.life<=0);if(!t)return;
    const len=from.distanceTo(to);if(len<.5)return;
    t.life=.09;t.m.visible=true;t.m.material.opacity=1;
    t.m.position.copy(from).add(to).multiplyScalar(.5);t.m.scale.set(.07,.07,len);t.m.lookAt(to);
  }
  function spawnSparks(at,n){
    for(let i=0;i<n;i++){
      const s=sparks.find(q=>q.life<=0);if(!s)return;
      s.life=.3+Math.random()*.15;s.m.visible=true;s.m.position.copy(at);
      s.vx=(Math.random()-.5)*7;s.vy=Math.random()*5+1;s.vz=(Math.random()-.5)*7;
    }
  }
  function muzzlePoint(dir,out){
    const model=heldModel();
    if(!model)return out.copy(cam.position);
    if(model.userData.muzzleLocal){model.updateWorldMatrix(true,false);return out.copy(model.userData.muzzleLocal).applyMatrix4(model.matrixWorld);}
    const box=new THREE.Box3().setFromObject(model);
    if(box.isEmpty())return out.copy(cam.position);
    box.getCenter(out);box.getSize(_sz);
    return out.addScaledVector(dir,Math.max(_sz.x,_sz.y,_sz.z)*.5);   // bouche estimée : centre de l'arme décalé vers l'avant
  }
  // --- tir ---
  function fire(){
    if(!st.active||st.cooldown>0||!hasGun())return;
    st.cooldown=FIRE_DELAY;st.recoil=1;
    cam.updateMatrixWorld();
    _o.copy(cam.position);cam.getWorldDirection(_d);
    // on ignore ce qui se trouve entre la caméra et le personnage
    fig.getWorldPosition(_p);_p.y+=3;
    const t0=Math.max(0,_p.clone().sub(_o).dot(_d));
    let tEnd=RANGE;
    shotRay.set(_o,_d);shotRay.near=t0;shotRay.far=RANGE;
    const bh=shotRay.intersectObjects(rayBrickGroups(shotRay.ray),true)[0];
    if(bh)tEnd=Math.min(tEnd,bh.distance);
    const th=rayTerrain(shotRay.ray,Math.min(tEnd,RANGE));
    if(th&&th.t>=t0*.5)tEnd=Math.min(tEnd,th.t);
    // PNJ : on avance le long du rayon jusqu'au premier touché (hauteur contrôlée : le tir passe au-dessus d'un PNJ trop bas/haut)
    let hitNpc=false;
    if(window.NPCs&&typeof NPCs.damageAt==='function'){
      for(let t=Math.max(t0,1);t<=tEnd;t+=.7){
        _p.copy(_o).addScaledVector(_d,t);
        const g=ground(_p.x,_p.y,_p.z);
        if(_p.y<g-.3||_p.y>g+5.4)continue;
        if(NPCs.damageAt(_p.x,_p.z,1,1.1)){tEnd=t;hitNpc=true;break;}
      }
    }
    _end.copy(_o).addScaledVector(_d,tEnd);
    muzzlePoint(_d,_mz);
    spawnTracer(_mz,_end);
    flash.position.copy(_mz);flash.visible=true;flashLife=.05;
    if(tEnd<RANGE)spawnSparks(_end,hitNpc?6:4);
    if(hitNpc){st.hitFlash=.14;cross.classList.add('hit');}
    pitch=clampPitch(pitch-.012);   // léger recul de la visée
    shotSound();
  }
  function setAim(on){
    if(on===st.active)return;
    if(on){
      if(!hasGun()||blockedNow())return;
      st.active=true;st.hadLock=false;   // la vue (1re ou 3e personne) ne change pas : seule la 3e personne passe par-dessus l'épaule
      document.body.classList.add('aiming');
      requestAnimationFrame(()=>{if(document.pointerLockElement===renderer.domElement)return;try{const r=renderer.domElement.requestPointerLock();if(r&&r.catch)r.catch(()=>{});}catch(e){}});
    }else{
      st.active=false;st.firing=false;st.hadLock=false;
      document.body.classList.remove('aiming');
      if(build&&document.pointerLockElement===renderer.domElement)document.exitPointerLock();
    }
  }
  document.addEventListener('pointerlockchange',()=>{
    if(document.pointerLockElement===renderer.domElement)st.hadLock=true;
    else if(st.active&&st.hadLock)setAim(false);   // Échap : on quitte aussi le mode tir
  });
  addEventListener('pointerup',e=>{if(e.button===0)st.firing=false;else if(e.button===2&&st.active)setAim(false);});
  // Un 2e bouton pressé pendant que le 1er est maintenu ne génère PAS de pointerdown : on suit donc aussi mousedown / mouseup et l'état des boutons.
  addEventListener('mousedown',e=>{
    if(e.button===0&&st.active){st.firing=true;fire();}
    else if(e.button===2&&!st.active&&e.target===renderer.domElement&&hasGun()&&!blockedNow())setAim(true);
  });
  addEventListener('mouseup',e=>{if(e.button===0)st.firing=false;else if(e.button===2&&st.active)setAim(false);});
  addEventListener('pointermove',e=>{if(!st.active||e.pointerType==='touch')return;st.firing=!!(e.buttons&1);if(!(e.buttons&2))setAim(false);});   // relâcher le clic droit : fin de la visée
  addEventListener('pointercancel',()=>{if(st.active)setAim(false);});
  addEventListener('blur',()=>{st.firing=false;if(st.active)setAim(false);});
  return{
    get active(){return st.active;},get k(){return st.k;},get recoil(){return st.recoil;},get ready(){return st.ready;},
    back:BACK,side:SIDE,fov:FOV,
    hasGun,setAim,fire,
    poseGun(){const m=heldModel();if(m&&m.visible&&characterHands[0])poseHeldGun(m,characterHands[0],st.k);},
    onItemChange(){if(st.active)setAim(false);resetWrist();},
    // renvoie true si le clic est consommé par le mode tir
    handlePointerDown(e){
      if(e.pointerType==='touch')return false;
      if(e.button===2){   // clic droit MAINTENU : on vise tant que le bouton reste enfoncé
        if(st.active)return true;
        if(hasGun()&&!blockedNow()){setAim(true);return true;}
        return false;
      }
      if(st.active){if(e.button===0){st.firing=true;fire();}return true;}
      return false;
    },
    update(dt){
      if(st.active&&(!hasGun()||blockedNow()))setAim(false);
      st.ready+=((hasGun()?1:0)-st.ready)*lerpK(8,dt);
      st.k+=((st.active?1:0)-st.k)*lerpK(10,dt);if(!st.active&&st.k<.004)st.k=0;
      st.cooldown=Math.max(0,st.cooldown-dt);
      st.recoil=Math.max(0,st.recoil-dt*7);
      if(st.active&&st.firing&&st.cooldown<=0)fire();
      if(st.hitFlash>0){st.hitFlash-=dt;if(st.hitFlash<=0)cross.classList.remove('hit');}
      if(flashLife>0){flashLife-=dt;flash.scale.setScalar(.7+Math.random()*.6);if(flashLife<=0)flash.visible=false;}
      for(const t of tracers)if(t.life>0){t.life-=dt;t.m.material.opacity=Math.max(0,t.life/.09);if(t.life<=0)t.m.visible=false;}
      for(const s of sparks)if(s.life>0){
        s.life-=dt;s.vy-=16*dt;s.m.position.x+=s.vx*dt;s.m.position.y+=s.vy*dt;s.m.position.z+=s.vz*dt;
        s.m.material.opacity=Math.max(0,s.life/.3);if(s.life<=0)s.m.visible=false;
      }
    }
  };
})();
window.Shooter=Shooter;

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
// PERF : la visée du fantôme (lancer de rayon) n'est refaite que si quelque chose a changé, au plus 20 fois/s ; à l'arrêt, ~7 fois/s.
const ghostSig=new Float64Array(14),ghostNow=new Float64Array(14);let ghostT=0;
function ghostDue(){
  const t=performance.now(),p=cam.position,q=cam.quaternion,n=ghostNow;
  n[0]=p.x;n[1]=p.y;n[2]=p.z;n[3]=q.x;n[4]=q.y;n[5]=q.z;n[6]=q.w;n[7]=mouse.x;n[8]=mouse.y;
  n[9]=+build;n[10]=+rot;n[11]=+type;n[12]=+color;n[13]=bricks.length;
  let urgent=false,moved=false;
  for(let i=0;i<14;i++)if(Math.abs(n[i]-ghostSig[i])>1e-4){moved=true;if(i>=9&&i<=12)urgent=true;}
  if(!urgent&&t-ghostT<(moved?50:150))return false;
  ghostT=t;ghostSig.set(n);return true;
}
function updateGhost(){
  if(window.BrickBuilder){if(ghostDue())window.BrickBuilder.updateGhost();return;}
  const a=build&&aim();
  if(!a){if(ghost)ghost.visible=false;return;}
  const b=a.box,key=[b.w,b.d,b.h,color,a.ok].join();
  if(key!==gKey){if(ghost)scene.remove(ghost);ghost=brickMesh(b.w,b.d,b.h,a.ok?COLORS[color]:Palette.game.ghostInvalid,true);
    ghost.traverse(o=>o.castShadow=false);scene.add(ghost);gKey=key;}
  ghost.visible=true;ghost.position.set(b.x,b.y,b.z);
}

// Collisions
const collisionBrickScratch=[];
function blocked(x,y,z){
  if(window.BrickBuilder&&BrickBuilder.blocksPlayer(x,y,z))return true;
  for(let ix=Math.floor(x-R+HALF);ix<=Math.floor(x+R+HALF);ix++)for(let iz=Math.floor(z-R+HALF);iz<=Math.floor(z+R+HALF);iz++){
    const L=cellL(ix,iz);if(L*P>y+STEP+.001)return true;}   // pente trop haute
  const candidates=bricksNear(x-R,z-R,x+R,z+R,collisionBrickScratch);
  for(let i=0;i<candidates.length;i++){const b=candidates[i];if(x+R>b.x-b.w/2&&x-R<b.x+b.w/2&&z+R>b.z-b.d/2&&z-R<b.z+b.d/2&&b.y+b.h>y+STEP&&b.y<y+characterHeight)return true;}
  return false;
}
function staticGroundHeight(x,y,z){let g=0;
  for(let ix=Math.floor(x-R+HALF);ix<=Math.floor(x+R+HALF);ix++)for(let iz=Math.floor(z-R+HALF);iz<=Math.floor(z+R+HALF);iz++){
    const L=cellL(ix,iz);if(L>=1&&L*P<=y+STEP+.001&&L*P>g)g=L*P;}
  const candidates=bricksNear(x-R,z-R,x+R,z+R,collisionBrickScratch);
  for(let i=0;i<candidates.length;i++){const b=candidates[i],t=b.y+b.h;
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
