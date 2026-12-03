// Dimensions réelles LEGO en mm, converties en "studs" (1 stud = 8 mm)
const MM=1/8, H=9.6*MM, P=3.2*MM, SR=2.4*MM, SH=1.7*MM;
// Palette LEGO : [ID LEGO, nom officiel, nom BrickLink, hex]
const PAL=[
  [1,'White','White',0xFFFFFF],[26,'Black','Black',0x1B2A34],[21,'Bright Red','Red',0xB40000],[23,'Bright Blue','Blue',0x1E5AA8],[24,'Bright Yellow','Yellow',0xFAC80A],[28,'Dark Green','Green',0x00852B],[106,'Bright Orange','Orange',0xD67923],[192,'Reddish Brown','Reddish Brown',0x5F3109],
  [194,'Medium Stone Grey','Light Bluish Gray',0x969696],[199,'Dark Stone Grey','Dark Bluish Gray',0x646464],[2,'Grey','Light Gray',0x8A928D],[27,'Dark Grey','Dark Gray',0x545955],[5,'Brick Yellow','Tan',0xD7BA8C],[138,'Sand Yellow','Dark Tan',0x897D62],[308,'Dark Brown','Dark Brown',0x352100],[312,'Medium Nougat','Medium Nougat',0xAA7D55],[18,'Nougat','Flesh / Nougat',0xBB805A],[283,'Light Nougat','Light Nougat',0xF6D7B3],
  [140,'Earth Blue','Dark Blue',0x19325A],[102,'Medium Blue','Medium Blue',0x7396C8],[322,'Medium Azur','Medium Azure',0x68C3E2],[321,'Dark Azur','Dark Azure',0x469BC3],[212,'Light Royal Blue','Bright Light Blue',0x9DC3F7],[135,'Sand Blue','Sand Blue',0x70819A],[107,'Bright Bluish Green','Dark Turquoise',0x008F9B],
  [141,'Earth Green','Dark Green',0x00451A],[37,'Bright Green','Bright Green',0x58AB41],[119,'Bright Yellowish Green','Lime',0xA5CA18],[326,'Spring Yellowish Green','Yellowish Green',0xE2F99A],[151,'Sand Green','Sand Green',0x708E7C],[330,'Olive Green','Olive Green',0x77774E],
  [154,'New Dark Red','Dark Red',0x720012],[353,'Vibrant Coral','Coral',0xFF6D77],[222,'Light Purple','Bright Pink',0xFF9ECD],[221,'Bright Purple','Dark Pink',0xC8509B],[124,'Bright Reddish Violet','Magenta',0x901F76],[268,'Medium Lilac','Dark Purple',0x441A91],[324,'Medium Lavender','Medium Lavender',0x9675B4],[325,'Lavender','Lavender',0xCDA4DE],
  [191,'Flame Yellowish Orange','Bright Light Orange',0xFCAC00],[226,'Cool Yellow','Bright Light Yellow',0xFFEC6C],[368,'Vibrant Yellow','Vibrant Yellow',0xEBD800],[38,'Dark Orange','Dark Orange',0xA83D15]
];
const COLORS=PAL.map(c=>c[3]), NAMES=PAL.map(c=>c[1]+ ' / '+c[2]+' ('+c[0]+')');
const lin=h=>new THREE.Color(h).convertSRGBToLinear();
const TYPES=[['Brique 1×1',1,1,H],['Brique 2×2',2,2,H],['Brique 2×4',4,2,H],['Plaque 2×4',4,2,P]];
const R=.45, STEP=.45, BASE=P, HALF=48;

const renderer=new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
renderer.shadowMap.enabled=true; renderer.outputEncoding=THREE.sRGBEncoding;
document.body.appendChild(renderer.domElement);
renderer.shadowMap.type=THREE.PCFSoftShadowMap;
const scene=new THREE.Scene(); scene.fog=new THREE.Fog(lin(0xd6ecff),160,320);
const cam=new THREE.PerspectiveCamera(55,1,.5,400);
// Ciel dégradé avec halo de soleil (comme les journées claires de Lego Worlds)
const skyMat=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,fog:false,uniforms:{sun:{value:new THREE.Vector3(24,38,16).normalize()}},
  vertexShader:'varying vec3 v;void main(){v=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:'varying vec3 v;uniform vec3 sun;void main(){float h=clamp(v.y,0.,1.);vec3 c=mix(vec3(.84,.93,1.),vec3(.27,.58,.93),pow(h,.55));float d=max(dot(v,sun),0.);c+=vec3(1.,.9,.7)*(pow(d,220.)*1.2+pow(d,8.)*.16);gl_FragColor=vec4(pow(c,vec3(2.2)),1.);\n#include <encodings_fragment>\n}'});
const skyMesh=new THREE.Mesh(new THREE.SphereGeometry(300,32,16),skyMat);skyMesh.frustumCulled=false;scene.add(skyMesh);
try{ // reflets doux du ciel sur le plastique
  const pm=new THREE.PMREMGenerator(renderer),es=new THREE.Scene();es.add(new THREE.Mesh(new THREE.SphereGeometry(100,32,16),skyMat));
  const sb=new THREE.Mesh(new THREE.PlaneGeometry(70,34),new THREE.MeshBasicMaterial({color:new THREE.Color(2.2,2,1.8),side:THREE.DoubleSide}));
  sb.position.set(32,62,20);sb.lookAt(0,0,0);es.add(sb);                 // boîte à lumière : reflets nets sur le plastique
  const gd=new THREE.Mesh(new THREE.CircleGeometry(300,24),new THREE.MeshBasicMaterial({color:0x4a6a30}));
  gd.rotation.x=-Math.PI/2;gd.position.y=-25;es.add(gd);                 // rebond vert de l'herbe
  scene.environment=pm.fromScene(es,.02).texture;
}catch(e){}
scene.add(new THREE.HemisphereLight(0xbfdcff,0x7d9a58,.45));
const sun=new THREE.DirectionalLight(0xffeccc,1.5); sun.position.set(24,38,16); sun.castShadow=true;
sun.shadow.mapSize.set(3072,3072); sun.shadow.bias=-.0004; sun.shadow.normalBias=.03; sun.shadow.radius=3;
Object.assign(sun.shadow.camera,{left:-28,right:28,top:28,bottom:-28,near:1,far:120});
scene.add(sun,sun.target);
const fill=new THREE.DirectionalLight(0x9cc8ff,.28);fill.position.set(-20,14,-18);scene.add(fill); // lumière de contre-jour froide
// Océan en tuiles LEGO instanciées + nuages bas-polygones qui dérivent
const cloudMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:1,flatShading:true,emissive:0xffffff,emissiveIntensity:.4});
const clouds=[];
for(let i=0;i<16;i++){const g=new THREE.Group(),n=3+Math.floor(Math.random()*3);
  for(let j=0;j<n;j++){const m=new THREE.Mesh(new THREE.IcosahedronGeometry(3+Math.random()*2.5,1),cloudMat);m.position.set(j*3.6-n*1.8,Math.random()*1.2,Math.random()*2-1);m.scale.y=.65;g.add(m);}
  g.position.set((Math.random()-.5)*240,32+Math.random()*12,(Math.random()-.5)*240);clouds.push(g);scene.add(g);}

const studGeo=new THREE.CylinderGeometry(SR,SR,SH,20);
// Brique réelle : parois de 1,2 mm, plafond de 1 mm, dessous creux avec tubes (⌀ 6,51 mm) et tenons de 4,8 mm.
// Les tenons de la brique du dessous entrent dans le creux : aucune pièce ne traverse l'autre.
const geoCache={};
function mergeGeos(list){
  const PA=[],NA=[];
  list.forEach(g=>{const n=g.index?g.toNonIndexed():g;PA.push(n.attributes.position.array);NA.push(n.attributes.normal.array);});
  const cat=a=>{let t=0;a.forEach(x=>t+=x.length);const o=new Float32Array(t);let k=0;a.forEach(x=>{o.set(x,k);k+=x.length;});return o;};
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(cat(PA),3));g.setAttribute('normal',new THREE.BufferAttribute(cat(NA),3));return g;
}
function brickGeo(w,d,h){
  const key=w+'x'+d+'x'+h;if(geoCache[key])return geoCache[key];
  const W=1.2*MM,T=1*MM,r=.05,iw=w/2-W,id=d/2-W,list=[];
  const x=w/2,y=d/2,out=new THREE.Shape();  // contour extérieur à coins arrondis
  out.moveTo(-x+r,-y);out.lineTo(x-r,-y);out.quadraticCurveTo(x,-y,x,-y+r);out.lineTo(x,y-r);out.quadraticCurveTo(x,y,x-r,y);
  out.lineTo(-x+r,y);out.quadraticCurveTo(-x,y,-x,y-r);out.lineTo(-x,-y+r);out.quadraticCurveTo(-x,-y,-x+r,-y);
  const hole=new THREE.Path();hole.moveTo(-iw,-id);hole.lineTo(-iw,id);hole.lineTo(iw,id);hole.lineTo(iw,-id);hole.closePath();out.holes.push(hole);
  const up=(g,dy)=>{g.rotateX(-Math.PI/2);g.translate(0,dy,0);return g;};
  list.push(up(new THREE.ExtrudeGeometry(out,{depth:h,bevelEnabled:false,curveSegments:3}),0));            // parois
  const top=new THREE.Shape();top.moveTo(-iw-.005,-id-.005);top.lineTo(iw+.005,-id-.005);top.lineTo(iw+.005,id+.005);top.lineTo(-iw-.005,id+.005);top.closePath();
  list.push(up(new THREE.ExtrudeGeometry(top,{depth:T,bevelEnabled:false}),h-T));                            // plafond
  if(w>=2&&d>=2)for(let i=1;i<w;i++)for(let j=1;j<d;j++)                                                    // tubes
    list.push(new THREE.CylinderGeometry(.407,.407,h-T,16).translate(-w/2+i,(h-T)/2,-d/2+j));
  for(let i=0;i<w;i++)for(let j=0;j<d;j++)list.push(studGeo.clone().translate(-w/2+i+.5,h+SH/2,-d/2+j+.5)); // tenons
  return geoCache[key]=mergeGeos(list);
}
function brickMesh(w,d,h,color,ghost){
  const g=new THREE.Group();
  const m=new THREE.MeshPhysicalMaterial({color:lin(color),roughness:.5,clearcoat:.22,clearcoatRoughness:.28,envMapIntensity:.3,transparent:!!ghost,opacity:ghost?.55:1});
  const b=new THREE.Mesh(brickGeo(w,d,h),m);b.castShadow=b.receiveShadow=true;g.add(b);
  return g;
}
const bricks=[];
const placedBricks=new Map();
let activeChunkBuild=null;
function chunkKeyForWorld(x,z){return Math.floor((x+HALF)/CHUNK_SIZE)+','+Math.floor((z+HALF)/CHUNK_SIZE);}
function addBrick(w,d,h,cx,y,cz,color,persisted=null){
  const g=brickMesh(w,d,h,color); g.position.set(cx,y,cz); scene.add(g);
  const b={g,x:cx,y,z:cz,w,d,h,persisted}; g.userData.brick=b; bricks.push(b);
  if(activeChunkBuild){b.chunkOwner=activeChunkBuild;activeChunkBuild.bricks.push(b);}
  if(persisted)persisted.object=b;
  return b;
}
// ================= Monde procédural (graine aléatoire à chaque partie, touche N = nouveau monde) =================
const GN=HALF*2,Lv=new Int8Array(GN*GN),Ty=new Uint8Array(GN*GN),occ=new Uint8Array(GN*GN);
let seed=0,rs=0,terrainMeshes=[];
const CHUNK_SIZE=32,DETAIL_RADIUS=1.5,RENDER_RADIUS=8.5,LOD_STEP=4,DISTANT_LOD_STEP=8;
const extensionChunks=new Map();let chunkQueue=[],lastChunkX=NaN,lastChunkZ=NaN;
const rnd=()=>{rs=rs+0x6D2B79F5|0;let t=Math.imul(rs^rs>>>15,1|rs);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
const hsh=(x,z,s)=>{let h=Math.imul(x|0,374761393)+Math.imul(z|0,668265263)+Math.imul(s|0,1442695041)|0;h=Math.imul(h^h>>>13,1274126177);return((h^h>>>16)>>>0)/4294967296;};
const vn=(x,z,s)=>{const xi=Math.floor(x),zi=Math.floor(z),xf=x-xi,zf=z-zi,u=xf*xf*(3-2*xf),v=zf*zf*(3-2*zf),
  a=hsh(xi,zi,s),b=hsh(xi+1,zi,s),c=hsh(xi,zi+1,s),d=hsh(xi+1,zi+1,s);return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v;};
const fbm=(x,z,s)=>{let a=.5,f=1,t=0,n=0;for(let o=0;o<4;o++){t+=vn(x*f,z*f,s+o*17)*a;n+=a;a*=.5;f*=2;}return t/n;};
const rawExtensionLevel=(ix,iz)=>{
  const wx=ix-HALF+.5,wz=iz-HALF+.5;
  const broad=fbm(wx*.022,wz*.022,seed),detail=fbm(wx*.07,wz*.07,seed+31);
  const level=Math.max(0,Math.min(14,Math.round(4+(broad-.5)*12+(detail-.5)*2)));
  const edge=Math.max(0,-ix,ix-(GN-1),-iz,iz-(GN-1)),fade=Math.min(1,edge/24);
  return Math.round(level*fade);
};
const NEIGHBORS=[[-1,0],[1,0],[0,-1],[0,1]];
const cellL=(ix,iz)=>{
  if(ix>=0&&iz>=0&&ix<GN&&iz<GN)return Lv[iz*GN+ix];
  let level=rawExtensionLevel(ix,iz);
  for(const [dx,dz] of NEIGHBORS){
    const x=ix+dx,z=iz+dz,neighbor=x>=0&&z>=0&&x<GN&&z<GN?Lv[z*GN+x]:rawExtensionLevel(x,z);
    level=Math.min(level,neighbor+1);
  }
  return level;
};   // niveau en plaques, calculé sans limite hors de l'île de départ
const moist=(wx,wz)=>fbm(wx*.03+50,wz*.03+50,seed+99);

function genTerrain(){   // île : bruit fractal + masque radial, puis lissage (pente max 1 plaque = toujours franchissable)
  const R0=HALF*.92;
  for(let z=0;z<GN;z++)for(let x=0;x<GN;x++){
    const wx=x-HALF+.5,wz=z-HALF+.5,m=Math.max(0,1-Math.pow(Math.hypot(wx,wz)/R0,2.6));
    const e=(fbm(wx*.04,wz*.04,seed)-.5)*1.25+m*.62;
    Lv[z*GN+x]=Math.max(0,Math.min(14,Math.round((e-.1)*10)));
  }
  for(let it=0;it<24;it++){let ch=false;
    for(let z=0;z<GN;z++)for(let x=0;x<GN;x++){const i=z*GN+x;let mn=Lv[i];
      for(const v of [cellL(x-1,z),cellL(x+1,z),cellL(x,z-1),cellL(x,z+1)])mn=Math.min(mn,v<0?0:v);
      if(Lv[i]>mn+1){Lv[i]=mn+1;ch=true;}}
    if(!ch)break;}
}
function classify(){   // biomes : 0 herbe · 1 sable · 2 roche · 3 neige
  for(let z=0;z<GN;z++)for(let x=0;x<GN;x++){const i=z*GN+x,L=Lv[i];if(L<1){Ty[i]=0;continue;}
    const mo=moist(x-HALF+.5,z-HALF+.5);Ty[i]=L>=10?3:L>=7?2:(L<=1||(mo<.32&&L<=4))?1:0;}
}
function cellHex(x,z,t){
  if(t===3)return 0xFFFFFF;if(t===2)return hsh(x,z,seed)>.5?0x646464:0x969696;if(t===1)return 0xD7BA8C;
  return fbm((x-HALF)*.15,(z-HALF)*.15,seed+5)>.55?0x00852B:0x58AB41;
}
function buildTerrain(){   // une brique-cellule par tenon (instanciée) + son tenon
  terrainMeshes.forEach(m=>{scene.remove(m);m.dispose();});terrainMeshes=[];
  let n=0;for(let i=0;i<GN*GN;i++)if(Lv[i]>=1)n++;
  const bg=new THREE.BoxGeometry(.998,1,.998);bg.translate(0,.5,0);
  bg.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,3,0),75);
  const sg=studGeo.clone();sg.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,3,0),75);
  const mat=new THREE.MeshPhysicalMaterial({color:0xffffff,roughness:.6,clearcoat:.2,clearcoatRoughness:.32,envMapIntensity:.3});
  const bx=new THREE.InstancedMesh(bg,mat,n),st=new THREE.InstancedMesh(sg,mat,n);
  const M=new THREE.Matrix4(),S=new THREE.Vector3(),Q=new THREE.Quaternion(),Pp=new THREE.Vector3();let k2=0;
  for(let z=0;z<GN;z++)for(let x=0;x<GN;x++){const i=z*GN+x,L=Lv[i];if(L<1)continue;
    const wx=x-HALF+.5,wz=z-HALF+.5,top=L*P,c=lin(cellHex(x,z,Ty[i]));
    M.compose(Pp.set(wx,0,wz),Q,S.set(1,top,1));bx.setMatrixAt(k2,M);
    M.compose(Pp.set(wx,top+SH/2,wz),Q,S.set(1,1,1));st.setMatrixAt(k2,M);
    bx.setColorAt(k2,c);st.setColorAt(k2,c);k2++;}
  [bx,st].forEach(m=>{m.castShadow=m.receiveShadow=true;m.frustumCulled=true;scene.add(m);terrainMeshes.push(m);});
}
const extBlockGeo=new THREE.BoxGeometry(.998,1,.998);
extBlockGeo.translate(0,.5,0);
const extTerrainMat=new THREE.MeshPhysicalMaterial({color:0xffffff,roughness:.58,clearcoat:.16,clearcoatRoughness:.3,envMapIntensity:.25});
const farTerrainMat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1});
const waterTileMat=new THREE.MeshPhysicalMaterial({color:lin(0x3aa6d8),roughness:.48,clearcoat:.18,clearcoatRoughness:.3,envMapIntensity:.25});
const waterChunks=new Map(),WATER_RADIUS=8;
let lastWaterChunkX=NaN,lastWaterChunkZ=NaN;
function terrainType(ix,iz,L){
  if(L<1)return 0;
  const mo=moist(ix-HALF+.5,iz-HALF+.5);
  return L>=10?3:L>=7?2:(L<=1||(mo<.32&&L<=4))?1:0;
}
function terrainHex(ix,iz,L){
  const t=terrainType(ix,iz,L);
  if(t===3)return 0xFFFFFF;
  if(t===2)return hsh(ix,iz,seed)>.5?0x646464:0x969696;
  if(t===1)return 0xD7BA8C;
  return fbm((ix-HALF)*.15,(iz-HALF)*.15,seed+5)>.55?0x00852B:0x58AB41;
}
function treeBricks(wx,baseY,wz,trunkHeight,leaf,trunk){
  const list=[];
  for(let k=0;k<trunkHeight;k++)list.push([1,1,H,wx,baseY+k*H,wz,trunk]);
  [6,4,2].forEach((size,i)=>list.push([size,size,H,wx+.5,baseY+(trunkHeight+i)*H,wz+.5,leaf]));
  return list;
}
function clearWaterChunk(chunk){
  chunk.meshes.forEach(m=>{scene.remove(m);m.geometry.dispose();});
}
function makeWaterChunk(cx,cz){
  const sx=cx*CHUNK_SIZE,sz=cz*CHUNK_SIZE;
  let count=0;
  for(let z=0;z<CHUNK_SIZE;z++)for(let x=0;x<CHUNK_SIZE;x++)if(cellL(sx+x,sz+z)<1)count++;
  if(!count)return null;
  const bounds=new THREE.Sphere(new THREE.Vector3(sx-HALF+CHUNK_SIZE/2,P,sz-HALF+CHUNK_SIZE/2),24);
  const blockGeo=extBlockGeo.clone(),waterStudGeo=studGeo.clone();
  blockGeo.boundingSphere=bounds.clone();waterStudGeo.boundingSphere=bounds.clone();
  const blocks=new THREE.InstancedMesh(blockGeo,waterTileMat,count);
  const studs=new THREE.InstancedMesh(waterStudGeo,waterTileMat,count);
  const M=new THREE.Matrix4(),S=new THREE.Vector3(),Q=new THREE.Quaternion(),Pp=new THREE.Vector3();let k=0;
  for(let z=0;z<CHUNK_SIZE;z++)for(let x=0;x<CHUNK_SIZE;x++){
    const ix=sx+x,iz=sz+z;if(cellL(ix,iz)>=1)continue;
    const wx=ix-HALF+.5,wz=iz-HALF+.5;
    M.compose(Pp.set(wx,-P/2,wz),Q,S.set(1,P,1));blocks.setMatrixAt(k,M);
    M.compose(Pp.set(wx,P+SH/2,wz),Q,S.set(1,1,1));studs.setMatrixAt(k,M);k++;
  }
  const meshes=[blocks,studs];
  meshes.forEach(m=>{m.castShadow=false;m.receiveShadow=true;m.frustumCulled=true;scene.add(m);});
  return{meshes};
}
function syncWaterChunks(force){
  if(force){
    waterChunks.forEach(clearWaterChunk);
    waterChunks.clear();
  }
  const centerX=Math.floor((pl.x+HALF)/CHUNK_SIZE),centerZ=Math.floor((pl.z+HALF)/CHUNK_SIZE);
  if(!force&&centerX===lastWaterChunkX&&centerZ===lastWaterChunkZ)return;
  lastWaterChunkX=centerX;lastWaterChunkZ=centerZ;
  const desired=new Set();
  for(let dz=-WATER_RADIUS;dz<=WATER_RADIUS;dz++)for(let dx=-WATER_RADIUS;dx<=WATER_RADIUS;dx++){
    if(Math.hypot(dx,dz)>WATER_RADIUS)continue;
    const cx=centerX+dx,cz=centerZ+dz,key=cx+','+cz;desired.add(key);
    if(!waterChunks.has(key)){
      const chunk=makeWaterChunk(cx,cz);
      if(chunk)waterChunks.set(key,chunk);
    }
  }
  waterChunks.forEach((chunk,key)=>{
    if(!desired.has(key)){clearWaterChunk(chunk);waterChunks.delete(key);}
  });
}
function isStartingChunk(cx,cz){return cx>=0&&cz>=0&&cx<GN/CHUNK_SIZE&&cz<GN/CHUNK_SIZE;}
function makeDetailedChunk(cx,cz,chunk){
  const sx=cx*CHUNK_SIZE,sz=cz*CHUNK_SIZE;let count=0;
  for(let z=0;z<CHUNK_SIZE;z++)for(let x=0;x<CHUNK_SIZE;x++)if(cellL(sx+x,sz+z)>=1)count++;
  if(!count)return;
  const bounds=new THREE.Sphere(new THREE.Vector3(sx-HALF+CHUNK_SIZE/2,3,sz-HALF+CHUNK_SIZE/2),26);
  const blockGeo=extBlockGeo.clone(),chunkStudGeo=studGeo.clone();
  blockGeo.boundingSphere=bounds.clone();chunkStudGeo.boundingSphere=bounds.clone();
  const blocks=new THREE.InstancedMesh(blockGeo,extTerrainMat,count);
  const studs=new THREE.InstancedMesh(chunkStudGeo,extTerrainMat,count);
  const M=new THREE.Matrix4(),S=new THREE.Vector3(),Q=new THREE.Quaternion(),Pp=new THREE.Vector3();let k=0;
  for(let z=0;z<CHUNK_SIZE;z++)for(let x=0;x<CHUNK_SIZE;x++){
    const ix=sx+x,iz=sz+z,L=cellL(ix,iz);if(L<1)continue;
    const top=L*P,c=lin(terrainHex(ix,iz,L));
    M.compose(Pp.set(ix-HALF+.5,0,iz-HALF+.5),Q,S.set(1,top,1));blocks.setMatrixAt(k,M);
    M.compose(Pp.set(ix-HALF+.5,top+SH/2,iz-HALF+.5),Q,S.set(1,1,1));studs.setMatrixAt(k,M);
    blocks.setColorAt(k,c);studs.setColorAt(k,c);k++;
  }
  [blocks,studs].forEach(m=>{m.castShadow=false;m.receiveShadow=true;m.frustumCulled=true;scene.add(m);chunk.meshes.push(m);});
  for(let z=4;z<CHUNK_SIZE-4;z++)for(let x=4;x<CHUNK_SIZE-4;x++){
    const ix=sx+x,iz=sz+z,L=cellL(ix,iz),type=terrainType(ix,iz,L);
    const top=L*P,wx=ix-HALF+.5,wz=iz-HALF+.5;
    const mo=moist(wx,wz),roll=hsh(ix,iz,seed+101);let list=null;
    if(type===0&&L>=2&&L<=9&&roll<(mo>.5?.004:mo>.38?.002:.0005)){
      const leaf=COLORS[hsh(ix,iz,seed+102)<.6?27:26],trunk=COLORS[14];
      const height=6+Math.floor(hsh(ix,iz,seed+103)*3);
      list=treeBricks(wx,top,wz,height,leaf,trunk);
    }else if(type===1&&mo<.32&&L<=4&&roll<.04){
      const n=2+Math.floor(hsh(ix,iz,seed+104)*3);list=[];
      for(let k=0;k<n;k++)list.push([1,1,H,wx,top+k*H,wz,COLORS[26]]);
    }
    if(list)tryBuild(list);
  }
}
function vertexLevel(ix,iz){
  if(ix===GN)ix=GN-1;if(iz===GN)iz=GN-1;
  return cellL(ix,iz);
}
function makeFarChunk(cx,cz,chunk){
  const sx=cx*CHUNK_SIZE,sz=cz*CHUNK_SIZE;
  const transition=cx===-1||cx===GN/CHUNK_SIZE||cz===-1||cz===GN/CHUNK_SIZE;
  const step=transition?1:chunk.lod==='distant'?DISTANT_LOD_STEP:LOD_STEP;
  const n=CHUNK_SIZE/step,side=n+1,positions=new Float32Array(side*side*3),colors=new Float32Array(side*side*3),indices=[];
  for(let z=0;z<=n;z++)for(let x=0;x<=n;x++){
    const ix=sx+x*step,iz=sz+z*step,i=(z*side+x)*3,L=vertexLevel(ix,iz);
    positions[i]=ix-HALF;positions[i+1]=L*P;positions[i+2]=iz-HALF;
    lin(terrainHex(ix,iz,L)).toArray(colors,i);
  }
  for(let z=0;z<n;z++)for(let x=0;x<n;x++){
    const a=z*side+x,b=a+1,c=a+side,d=c+1;
    indices.push(a,c,b,b,c,d);
  }
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(positions,3));
  geo.setAttribute('color',new THREE.BufferAttribute(colors,3));geo.setIndex(indices);geo.computeVertexNormals();geo.computeBoundingSphere();
  const mesh=new THREE.Mesh(geo,farTerrainMat);mesh.frustumCulled=true;mesh.receiveShadow=false;mesh.castShadow=false;
  scene.add(mesh);chunk.meshes.push(mesh);
}
function clearExtensionChunk(chunk){
  chunk.bricks.slice().forEach(removeBrick);
  chunk.meshes.forEach(m=>{scene.remove(m);m.geometry.dispose();});
}
function createExtensionChunk(cx,cz,lod){
  const chunk={cx,cz,lod,meshes:[],bricks:[]};
  if(lod==='detail'){
    activeChunkBuild=chunk;
    try{makeDetailedChunk(cx,cz,chunk);}finally{activeChunkBuild=null;}
  }else makeFarChunk(cx,cz,chunk);
  return chunk;
}
function syncExtensionChunks(force){
  const centerX=Math.floor((pl.x+HALF)/CHUNK_SIZE),centerZ=Math.floor((pl.z+HALF)/CHUNK_SIZE);
  if(!force&&centerX===lastChunkX&&centerZ===lastChunkZ)return;
  lastChunkX=centerX;lastChunkZ=centerZ;
  const desired=new Map();
  for(let dz=-Math.ceil(RENDER_RADIUS);dz<=Math.ceil(RENDER_RADIUS);dz++)for(let dx=-Math.ceil(RENDER_RADIUS);dx<=Math.ceil(RENDER_RADIUS);dx++){
    const cx=centerX+dx,cz=centerZ+dz;if(isStartingChunk(cx,cz))continue;
    const distance=Math.hypot(dx,dz);if(distance>RENDER_RADIUS)continue;
    const lod=distance<=DETAIL_RADIUS?'detail':distance<=4.5?'far':'distant',key=cx+','+cz;
    desired.set(key,{cx,cz,lod,distance});
  }
  extensionChunks.forEach((chunk,key)=>{
    if(!desired.has(key)){clearExtensionChunk(chunk);extensionChunks.delete(key);}
  });
  chunkQueue=Array.from(desired.entries()).filter(entry=>{
    const current=extensionChunks.get(entry[0]);return !current||current.lod!==entry[1].lod;
  }).map(entry=>({key:entry[0],...entry[1]})).sort((a,b)=>a.distance-b.distance);
  syncPlacedBricks(desired);
}
function processChunkQueue(budget){
  while(budget-->0&&chunkQueue.length){
    const job=chunkQueue.shift(),old=extensionChunks.get(job.key);
    if(old&&old.lod===job.lod)continue;
    const chunk=createExtensionChunk(job.cx,job.cz,job.lod);
    extensionChunks.set(job.key,chunk);if(old)clearExtensionChunk(old);
  }
}
// Outils de pose : une pièce n'est posée que si elle n'entre ni dans le relief ni dans une autre pièce
function terrMax(x0,z0,w,d){let m=0;
  for(let ix=Math.floor(x0+HALF+.001);ix<Math.ceil(x0+w+HALF-.001);ix++)for(let iz=Math.floor(z0+HALF+.001);iz<Math.ceil(z0+d+HALF-.001);iz++){
    const L=cellL(ix,iz);if(L<1)return Infinity;m=Math.max(m,L*P);}
  return m;}
const fits=(w,d,h,cx,y,cz)=>y>=terrMax(cx-w/2,cz-d/2,w,d)-.001&&!bricks.some(b=>overlap({x:cx,y,z:cz,w,d,h},b));
function removeBrick(b){
  scene.remove(b.g);b.g.traverse(o=>{if(o.isMesh&&o.material)o.material.dispose();});
  const i=bricks.indexOf(b);if(i>=0)bricks.splice(i,1);
  if(b.chunkOwner){const j=b.chunkOwner.bricks.indexOf(b);if(j>=0)b.chunkOwner.bricks.splice(j,1);b.chunkOwner=null;}
  if(b.persisted)b.persisted.object=null;
}
function forgetPlacedBrick(b){
  if(!b.persisted)return;
  const key=chunkKeyForWorld(b.x,b.z),items=placedBricks.get(key);
  if(items){const i=items.indexOf(b.persisted);if(i>=0)items.splice(i,1);if(!items.length)placedBricks.delete(key);}
  b.persisted.object=null;b.persisted=null;
}
function syncPlacedBricks(desired){
  placedBricks.forEach((items,key)=>{
    const parts=key.split(',').map(Number),wanted=desired.get(key);
    const keep=isStartingChunk(parts[0],parts[1])||!!wanted&&wanted.lod==='detail';
    items.forEach(spec=>{
      if(keep&&!spec.object)addBrick(spec.w,spec.d,spec.h,spec.x,spec.y,spec.z,spec.color,spec);
      else if(!keep&&spec.object)removeBrick(spec.object);
    });
  });
}
function tryBuild(list){const added=[];
  for(const a of list){if(!fits(a[0],a[1],a[2],a[3],a[4],a[5])){added.forEach(removeBrick);return false;}added.push(addBrick(...a));}
  return true;}
const markOcc=(ix,iz,r)=>{for(let z=iz-r;z<=iz+r;z++)for(let x=ix-r;x<=ix+r;x++)if(x>=0&&z>=0&&x<GN&&z<GN)occ[z*GN+x]=1;};

function buildHouse(x0,z0,y0,wc,rc){   // 12×8 tenons, porte de 4 tenons × 5 briques (assez haute pour la figurine), linteau, toit en gradins
  const W=12,D=8,L=[];
  for(let l=0;l<7;l++){const y=y0+l*H;
    for(let i=0;i<3;i++)L.push([4,2,H,x0+2+i*4,y,z0+D-1,wc]);
    L.push([2,4,H,x0+1,y,z0+D/2,wc],[2,4,H,x0+W-1,y,z0+D/2,wc]);
    if(l<5)L.push([4,2,H,x0+2,y,z0+1,wc],[4,2,H,x0+W-2,y,z0+1,wc]);
    else if(l===5)L.push([3,2,H,x0+1.5,y,z0+1,wc],[6,2,H,x0+W/2,y,z0+1,wc],[3,2,H,x0+W-1.5,y,z0+1,wc]);
    else for(let i=0;i<3;i++)L.push([4,2,H,x0+2+i*4,y,z0+1,wc]);}
  const yr=y0+7*H;
  for(let i=0;i<6;i++)L.push([2,4,P,x0+1+i*2,yr,z0+2,rc],[2,4,P,x0+1+i*2,yr,z0+6,rc]);
  for(let i=0;i<3;i++)L.push([4,2,P,x0+2+i*4,yr+P,z0+3,rc],[4,2,P,x0+2+i*4,yr+P,z0+5,rc]);
  L.push([4,2,P,x0+4,yr+2*P,z0+4,rc],[4,2,P,x0+8,yr+2*P,z0+4,rc],[4,2,P,x0+6,yr+3*P,z0+4,rc]);
  return tryBuild(L);
}
function relax(lock){   // raccord du terrain autour des zones aplanies : pente max d'une plaque (déblai / remblai)
  for(let it=0;it<40;it++){let ch=false;
    for(let z=0;z<GN;z++)for(let x=0;x<GN;x++){const i=z*GN+x;if(lock[i])continue;
      let mn=99,mx=-1;for(const v of [cellL(x-1,z),cellL(x+1,z),cellL(x,z-1),cellL(x,z+1)]){const u=v<0?0:v;mn=Math.min(mn,u);mx=Math.max(mx,u);}
      let L=Lv[i];if(L>mn+1)L=mn+1;else if(L<mx-1&&L>=1)L=mx-1;
      if(L!==Lv[i]){Lv[i]=L;ch=true;}}
    if(!ch)break;}
}
function flatSpot(w,d,m){   // zone presque plate (±2 plaques) sur terre ferme, loin de la côte, hors zones occupées
  const ex=m+4;
  for(let t=0;t<600;t++){
    const ix=ex+2+Math.floor(rnd()*(GN-w-2*ex-4)),iz=ex+2+Math.floor(rnd()*(GN-d-2*ex-4));let ok=true,mn=99,mx=-1;
    for(let z=iz-ex;z<iz+d+ex&&ok;z++)for(let x=ix-ex;x<ix+w+ex;x++){const L=cellL(x,z);if(L<1||occ[z*GN+x]){ok=false;break;}
      if(x>=ix-m&&x<ix+w+m&&z>=iz-m&&z<iz+d+m){if(L<2){ok=false;break;}mn=Math.min(mn,L);mx=Math.max(mx,L);}}
    if(ok&&mx-mn<=4)return{ix,iz,L:Math.round((mn+mx)/2)};}
  return null;
}
function pickSpawn(){
  const c=[];for(let z=0;z<GN;z++)for(let x=0;x<GN;x++){const L=Lv[z*GN+x];if(L>=2&&L<=5&&!occ[z*GN+x])c.push([Math.hypot(x-HALF,z-HALF),x,z]);}
  c.sort((a,b)=>a[0]-b[0]);let pick=c[0];
  for(const q of c){let ok=true;const L=Lv[q[2]*GN+q[1]];
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){const v=cellL(q[1]+dx,q[2]+dz);if(v<1||Math.abs(v-L)>1)ok=false;}
    if(ok){pick=q;break;}}
  if(!pick){let b=0;for(let i=0;i<GN*GN;i++)if(Lv[i]>=1){b=i;break;}pick=[0,b%GN,Math.floor(b/GN)];}
  pl.x=pick[1]-HALF+.5;pl.z=pick[2]-HALF+.5;pl.y=Lv[pick[2]*GN+pick[1]]*P;pl.vy=0;markOcc(pick[1],pick[2],3);
}
function generateWorld(newSeed){
  extensionChunks.forEach(clearExtensionChunk);extensionChunks.clear();chunkQueue=[];lastChunkX=NaN;lastChunkZ=NaN;
  seed=newSeed;rs=seed;bricks.slice().forEach(removeBrick);placedBricks.clear();occ.fill(0);genTerrain();
  const lock=new Uint8Array(GN*GN),wallC=[2,12,16,31,32,42,18],roofC=[31,9,18,13,14],hs=[];
  const nh=1+Math.floor(rnd()*3);
  for(let h=0;h<nh;h++){const sp=flatSpot(12,8,3);if(!sp)break;
    for(let z=sp.iz-3;z<sp.iz+8+3;z++)for(let x=sp.ix-3;x<sp.ix+12+3;x++){Lv[z*GN+x]=sp.L;occ[z*GN+x]=1;lock[z*GN+x]=1;}
    relax(lock);   // terrassement + rampes
    hs.push([sp.ix-HALF,sp.iz-HALF,sp.L*P,wallC[Math.floor(rnd()*wallC.length)],roofC[Math.floor(rnd()*roofC.length)]]);}
  pickSpawn();classify();buildTerrain();
  hs.forEach(a=>buildHouse(a[0],a[1],a[2],COLORS[a[3]],COLORS[a[4]]));
  let rocks=0;
  for(let t=0;t<400&&rocks<14;t++){const x=2+Math.floor(rnd()*(GN-4)),z=2+Math.floor(rnd()*(GN-4)),i=z*GN+x;
    if(Lv[i]<3||Ty[i]===1||occ[i])continue;
    const cx=x-HALF,cz=z-HALF,y0=terrMax(cx-2,cz-2,4,4);if(!isFinite(y0))continue;
    const dx=rnd()<.5?-1:1,sz=rnd()<.5?-1:1,g=COLORS[rnd()<.5?8:9],g2=COLORS[rnd()<.5?8:9];
    if(tryBuild([[4,4,H,cx,y0,cz,g],[2,4,H,cx+dx,y0+H,cz,g2],[2,2,H,cx+dx,y0+2*H,cz+sz,g]])){rocks++;markOcc(x,z,2);}}
  let trees=0;
  for(let t=0;t<1400&&trees<55;t++){const x=Math.floor(rnd()*GN),z=Math.floor(rnd()*GN),i=z*GN+x,L=Lv[i];
    if(L<2||occ[i])continue;
    const wx=x-HALF+.5,wz=z-HALF+.5,mo=moist(wx,wz),y0=L*P;let list=null;
    if(Ty[i]===0&&L<=9){
      if(rnd()>(mo>.5?.5:mo>.38?.1:.015))continue;
      const leaf=COLORS[rnd()<.6?27:26],trunk=COLORS[14];
      const height=6+Math.floor(rnd()*3);list=treeBricks(wx,y0,wz,height,leaf,trunk);
    }else if(Ty[i]===1&&mo<.32&&L<=4&&rnd()<.04){   // cactus du désert
      const n=2+Math.floor(rnd()*3);list=[];for(let k=0;k<n;k++)list.push([1,1,H,wx,y0+k*H,wz,COLORS[26]]);
    }
    if(list&&tryBuild(list)){trees++;markOcc(x,z,Ty[i]===0?6:2);}}
  let fl=0;const fc=[2,5,33,3,24];
  for(let t=0;t<600&&fl<80;t++){const x=Math.floor(rnd()*GN),z=Math.floor(rnd()*GN),i=z*GN+x,L=Lv[i];
    if(Ty[i]!==0||L<2||L>7||occ[i])continue;
    if(tryBuild([[1,1,P,x-HALF+.5,L*P,z-HALF+.5,COLORS[fc[Math.floor(rnd()*fc.length)]]]]))fl++;}
  syncWaterChunks(true);
  const el=document.getElementById('seed');if(el)el.textContent='Graine du monde : '+seed;
}
// Raycast du relief (marche le long du rayon) : renvoie le point d'impact et la face touchée
function rayTerrain(ray,maxD){
  const o=ray.origin,dr=ray.direction;let pix=-9,piz=-9,py=0;
  for(let t=0;t<maxD;t+=.12){
    const x=o.x+dr.x*t,y=o.y+dr.y*t,z=o.z+dr.z*t,ix=Math.floor(x+HALF),iz=Math.floor(z+HALF),L=cellL(ix,iz);
    if(L>=1&&y<=L*P){
      const n=new THREE.Vector3(0,1,0);
      if(py<=L*P&&(pix!==ix||piz!==iz)){if(pix!==ix)n.set(pix<ix?-1:1,0,0);else n.set(0,0,piz<iz?-1:1);}
      const p=new THREE.Vector3(x,y,z);if(n.y>.5)p.y=L*P;
      return{t,point:p,normal:n};}
    pix=ix;piz=iz;py=y;}
  return null;
}
