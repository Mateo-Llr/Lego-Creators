// Minimap : vue de dessus tournant avec la caméra. M (ou clic) : change le zoom.
// Le décor est recalculé depuis le générateur procédural (core.js), donc visible bien au-delà des chunks chargés.
// À charger après core.js, traffic.js et app.js.
(()=>{
'use strict';
const ZOOMS=[{r:90,s:1},{r:220,s:2},{r:560,s:5},{r:1300,s:12}];   // r : rayon visible en cases · s : cases par échantillon
const N=64,PX=2,MAX_TILES=260;
let zoom=1;try{const z=localStorage.getItem('lego.minimapZoom');if(z!==null&&ZOOMS[+z])zoom=+z;}catch(e){}
const css=document.createElement('style');
css.textContent=`#minimap{position:fixed;z-index:20;right:calc(env(safe-area-inset-right,0px) + 12px);top:calc(env(safe-area-inset-top,0px) + 12px);width:clamp(132px,26vmin,224px);aspect-ratio:1;padding:0;border:5px solid #14202e;border-radius:50%;background:#14202e;box-shadow:0 0 0 2px #ffcf33,0 8px 22px #0006;cursor:pointer;touch-action:manipulation}
#minimap canvas{display:block;width:100%;height:100%;border-radius:50%}#minimap[hidden]{display:none}
#minimap:focus-visible{outline:3px solid #fff;outline-offset:4px}`;
document.head.append(css);
const box=document.createElement('button'),cv=document.createElement('canvas'),g=cv.getContext('2d');
box.id='minimap';box.type='button';box.title='Carte : changer le zoom (M)';box.setAttribute('aria-label',box.title);box.hidden=true;
box.append(cv);document.body.append(box);
const nextZoom=()=>{zoom=(zoom+1)%ZOOMS.length;try{localStorage.setItem('lego.minimapZoom',zoom);}catch(e){}};
box.addEventListener('click',()=>{nextZoom();box.blur();});
box.addEventListener('pointerdown',e=>e.stopPropagation());
addEventListener('keydown',e=>{if(!e.repeat&&!e.ctrlKey&&!e.metaKey&&e.key.toLowerCase()==='m'&&!/INPUT|SELECT|TEXTAREA/.test(e.target.tagName))nextZoom();});

const css6=h=>'#'+((REAL_PLASTIC[h]??h)&0xffffff).toString(16).padStart(6,'0');
const rgb=h=>[h>>16&255,h>>8&255,h&255];
const C={water:rgb(0x2390df),shore:rgb(0x55cfd4),grass:rgb(0x58ab46),sand:rgb(0xdfc47e),rock:rgb(0x8b8f86),snow:rgb(0xf2f6f8),
  road:rgb(CITY_ASPHALT),line:rgb(0xf2cd37),cross:rgb(0xe8eaec),walk:rgb(CITY_SIDEWALK)};

// ---------- Tuiles de décor, construites progressivement ----------
const tiles=new Map();let tileSeed=null;
const lotMemo=new Map();
// Même règle que groundIsCityLevel() du jeu, mais sur une case sur quatre (bords) ou sur huit (intérieur).
function groundOk(x0,z0,w,d,level){
  for(let j=0;;j+=4){const z=Math.min(j,d-1),edge=z===0||z===d-1;
    for(let i=0;;i+=4){const x=Math.min(i,w-1);
      if((edge||x===0||x===w-1||!(i%8||j%8))&&farLevel(x0+x,z0+z)!==level)return false;
      if(x===w-1)break;}
    if(z===d-1)break;}
  for(const a of [0,w>>1,w-1])for(const b of [0,d>>1,d-1])if(cityRoadClassRaw(x0+a,z0+b))return false;
  return true;
}
function lotsOf(c,bi,bj){
  const key=c.gx+','+c.gz+','+bi+','+bj;
  const known=cityLotMemo.get(key);if(known)return known;   // îlot déjà construit par le jeu : exactement les mêmes lots
  let v=lotMemo.get(key);if(v)return v;
  const real=groundIsCityLevel;
  try{groundIsCityLevel=groundOk;v=genLots(c,bi,bj);}finally{groundIsCityLevel=real;}
  lotMemo.set(key,v);if(lotMemo.size>3000)lotMemo.delete(lotMemo.keys().next().value);
  return v;
}
function blockAt(c,ix,iz){const [u,v]=cityUnwarp(ix-(c.cx+HALF),iz-(c.cz+HALF));return lotsOf(c,Math.floor(u/CITY_PITCH),Math.floor(v/CITY_PITCH));}
// Sol de ville, comme cityRoadKind() : au centre, tout ce qui entoure les immeubles est pavé (sauf les parcs).
function paving(ix,iz,L){
  if(L!==CITY_LEVEL&&L!==CITY_WALK_LEVEL)return 0;
  const k=cityRoadClassRaw(ix,iz),walk=L===CITY_WALK_LEVEL;
  if(k)return (k===2||k===5)===walk?k:0;
  if(!walk)return 0;
  const c=cityInfo(ix-HALF+.5,iz-HALF+.5);
  if(!c||cellBlockT(c,ix,iz)>=CITY_MID)return 0;
  return blockAt(c,ix,iz).pattern==='park'?0:5;
}
// Comme cityBlocksNature() : pas d'arbres sauvages en ville.
function noTree(ix,iz){
  const wx=ix-HALF+.5,wz=iz-HALF+.5;
  if(highwayDist(wx,wz)<HIGHWAY_HALF+8)return true;
  const c=cityInfo(wx,wz);if(!c)return false;
  return Math.hypot(wx-c.cx,wz-c.cz)<c.radius*CITY_RURAL||!!cityRoadClassRaw(ix,iz)||blockAt(c,ix,iz).length>0;
}
function drawLot(t,l,x0,z0,s){
  const k=PX/s,x=(l.x0-x0)*k,y=(l.z0-z0)*k,w=l.w*k,h=l.d*k;
  if(x>N*PX+30||y>N*PX+30||x+w<-30||y+h<-30)return;
  if(l.kind===4){   // parking : même tracé que collectCarLot()
    t.fillStyle=css6(CITY_ASPHALT);t.fillRect(x,y,w,h);if(s>5)return;
    t.fillStyle='#e4e7ea';
    const n=Math.floor((l.w-16)/10),ox=(l.w-n*10)>>1,m=Math.floor((l.d+8)/52),oz=(l.d-m*44-(m-1)*8)>>1,line=Math.max(.7,k);
    for(let a=0;a<m;a++)for(let row=0;row<2;row++){const z=oz+a*52+(row?28:0);
      for(let i=0;i<=n;i++)t.fillRect(x+(ox+i*10)*k,y+z*k,line,16*k);
      t.fillRect(x+ox*k,y+(row?z+15:z)*k,(n*10+1)*k,line);}
    return;
  }
  const off=Math.min(18,3+l.courses*.6)*k;
  t.fillStyle='rgba(10,20,35,.32)';t.fillRect(x+off,y+off,w,h);   // ombre portée selon la hauteur
  if(l.kind===2){   // maison : toit à deux pans et faîtage
    t.fillStyle=css6(l.roof);t.fillRect(x,y,w,h);
    t.fillStyle='rgba(255,255,255,.2)';const along=w>=h;t.fillRect(x,y,along?w:w/2,along?h/2:h);
    t.fillStyle='rgba(0,0,0,.45)';along?t.fillRect(x,y+h/2-.5,w,1):t.fillRect(x+w/2-.5,y,1,h);
  }else{   // immeuble ou garage : acrotère couleur des murs, toit plat
    const m=Math.max(1,2*k);
    t.fillStyle=css6(l.wall);t.fillRect(x,y,w,h);
    t.fillStyle=css6(l.roof);t.fillRect(x+m,y+m,w-2*m,h-2*m);
    if(l.kind===1){t.fillStyle='#aab1b9';t.fillRect(x+w*.22,y+h*.22,w*.22,h*.18);t.fillRect(x+w*.6,y+h*.58,w*.16,h*.16);}
  }
  if(w<8)return;
  t.strokeStyle='rgba(10,20,35,.6)';t.lineWidth=1;t.strokeRect(x+.5,y+.5,w-1,h-1);
}
function* buildTile(tile,tx,tz,s){
  const t=tile.cv.getContext('2d'),x0=tx*N*s,z0=tz*N*s,W=N+1;
  const low=document.createElement('canvas');low.width=low.height=N;
  const lg=low.getContext('2d'),img=lg.createImageData(N,N),lv=new Int16Array(W*W),trees=[];
  for(let j=-1;j<N;j++){
    for(let i=-1;i<N;i++){
      const ix=x0+i*s+(s>>1),iz=z0+j*s+(s>>1),L=farLevel(ix,iz);
      lv[(j+1)*W+i+1]=L;
      if(i<0||j<0)continue;
      const west=lv[(j+1)*W+i],north=lv[j*W+i+1];
      let col,shade=1;
      if(L<1)col=west>=1||north>=1?C.shore:C.water;
      else{
        const road=paving(ix,iz,L);
        if(road)col=road===2||road===5?C.walk:s>1||road===1?C.road:road===3?C.line:C.cross;
        else{
          const ty=terrainType(ix,iz,L===CITY_LEVEL||L===CITY_WALK_LEVEL?10:L);
          col=[C.grass,C.sand,C.rock,C.snow][ty]||C.grass;
          shade=Math.max(.68,Math.min(1.28,1+(2*L-west-north)*.045+(L-12)*.003));
          if(ty===0&&s<3&&L>=2&&L<=9){
            for(let dz=0;dz<s;dz++)for(let dx=0;dx<s;dx++)
              {const a=(ix+dx)&31,b=(iz+dz)&31,mo=climateAt(ix+dx-HALF+.5,iz+dz-HALF+.5).moisture;
              if(a>=4&&a<28&&b>=4&&b<28&&hsh(ix+dx,iz+dz,seed+101)<(mo>.5?.018:mo>.38?.01:.004)&&!noTree(ix+dx,iz+dz))trees.push((ix+dx-x0)*PX/s,(iz+dz-z0)*PX/s);}
          }
        }
      }
      const p=(j*N+i)*4;img.data[p]=col[0]*shade;img.data[p+1]=col[1]*shade;img.data[p+2]=col[2]*shade;img.data[p+3]=255;
    }
    yield;
  }
  lg.putImageData(img,0,0);t.imageSmoothingEnabled=false;t.drawImage(low,0,0,N*PX,N*PX);
  const r=Math.max(1.5,3*PX/s);
  for(let i=0;i<trees.length;i+=2){
    t.fillStyle='rgba(10,30,20,.3)';t.beginPath();t.arc(trees[i]+r*.6,trees[i+1]+r*.6,r,0,7);t.fill();
    t.fillStyle='#23713a';t.beginPath();t.arc(trees[i],trees[i+1],r,0,7);t.fill();
  }
  tile.ready=true;yield;
  // Bâtiments : îlots dont les lots peuvent toucher la tuile (marge pour les rues décalées)
  const span=N*s,mx=x0+span/2-HALF,mz=z0+span/2-HALF,c=cityInfo(mx,mz);
  if(c){
    const u0=x0-c.cx-HALF,v0=z0-c.cz-HALF,M=CITY_PITCH/2;
    for(let bj=Math.floor((v0-M)/CITY_PITCH);bj<=Math.floor((v0+span+M)/CITY_PITCH);bj++)
      for(let bi=Math.floor((u0-M)/CITY_PITCH);bi<=Math.floor((u0+span+M)/CITY_PITCH);bi++){
        const lots=lotsOf(c,bi,bj);
        for(const l of lots)drawLot(t,l,x0,z0,s);
        if(!lots.length&&lots.pattern==='park'&&s<=5){   // fontaine au milieu du parc
          const k=PX/s,cx=(c.cx+HALF+bi*CITY_PITCH+CITY_PITCH/2-x0),cz=(c.cz+HALF+bj*CITY_PITCH+CITY_PITCH/2-z0),[ox,oz]=cityShift(bi*CITY_PITCH+CITY_PITCH/2,bj*CITY_PITCH+CITY_PITCH/2);
          t.fillStyle='#c9ced3';t.beginPath();t.arc((cx+ox)*k,(cz+oz)*k,7*k,0,7);t.fill();
          t.fillStyle='#4bb4e8';t.beginPath();t.arc((cx+ox)*k,(cz+oz)*k,4.5*k,0,7);t.fill();
        }
        yield;
      }
  }
}
let job=null;
function work(wanted,ms){
  const end=performance.now()+ms;
  while(performance.now()<end){
    if(!job){
      const w=wanted.find(o=>!tiles.has(o.key));if(!w)return;
      const tile={cv:document.createElement('canvas'),ready:false};tile.cv.width=tile.cv.height=N*PX;
      tiles.set(w.key,tile);job=buildTile(tile,w.tx,w.tz,w.s);
      if(tiles.size>MAX_TILES)tiles.delete(tiles.keys().next().value);
    }
    if(job.next().done)job=null;
  }
}

// ---------- Constructions posées (hors décor des chunks) ----------
let built=[],builtAt=0;
function refreshBuilt(now){
  if(now-builtAt<1000)return;builtAt=now;
  built=bricks.filter(b=>!b.chunkOwner&&!b.moving&&Math.abs(b.x-pl.x)<1400&&Math.abs(b.z-pl.z)<1400).sort((a,b)=>a.y+a.h-b.y-b.h);
}

// ---------- Placement : haut droit, sous le médaillon s'il occupe déjà ce coin ----------
let placedAt=0;
function place(now){
  if(now-placedAt<500)return;placedAt=now;
  const p=document.getElementById('portrait'),r=p&&p.getBoundingClientRect();
  box.style.top=r&&r.width&&r.right>innerWidth*.6&&r.top<120?Math.round(r.bottom+12)+'px':'';
  const open=id=>{const e=document.getElementById(id);return e&&!e.hidden;};
  box.hidden=open('charPanel')||open('buildPanel')||open('settingsPanel');
}

let frame=0,radius=ZOOMS[zoom].r;
function draw(now){
  requestAnimationFrame(draw);
  if(!worldReady||window.__worldLoading)return;
  place(now);if(box.hidden)return;
  if(tileSeed!==seed){tileSeed=seed;tiles.clear();lotMemo.clear();job=null;}
  const {r,s}=ZOOMS[zoom],span=N*s,ci=pl.x+HALF,cj=pl.z+HALF,wanted=[];
  for(let tz=Math.floor((cj-r)/span);tz<=Math.floor((cj+r)/span);tz++)for(let tx=Math.floor((ci-r)/span);tx<=Math.floor((ci+r)/span);tx++){
    const d=Math.hypot((tx+.5)*span-ci,(tz+.5)*span-cj);
    if(d<r+span*.71)wanted.push({tx,tz,s,d,key:s+':'+tx+':'+tz});
  }
  wanted.sort((a,b)=>a.d-b.d);
  work(wanted,window.__bootLoading?1:3);
  if(++frame&1)return;   // affichage à ~30 images/s
  const size=Math.round(cv.clientWidth*Math.min(2,devicePixelRatio||1));if(!size)return;
  if(cv.width!==size)cv.width=cv.height=size;
  radius+=(r-radius)*.25;
  const h=size/2,k=h/radius;
  g.setTransform(1,0,0,1,0,0);g.fillStyle='#24384d';g.fillRect(0,0,size,size);
  g.save();g.translate(h,h);g.rotate(yaw);g.scale(k,k);g.translate(-pl.x,-pl.z);
  g.imageSmoothingEnabled=true;
  for(const w of wanted){const t=tiles.get(w.key);if(t&&t.ready)g.drawImage(t.cv,w.tx*span-HALF,w.tz*span-HALF,span+.6/k,span+.6/k);}
  refreshBuilt(now);
  for(const b of built){g.fillStyle=css6(b.color);g.fillRect(b.x-b.w/2,b.z-b.d/2,b.w,b.d);}
  const cars=window.BrickTraffic&&BrickTraffic.cars||[];
  for(const c of cars){const m=c.mesh;if(!m||!m.parent)continue;
    g.fillStyle='#fff';g.strokeStyle='#14202e';g.lineWidth=1.2/k;g.beginPath();g.arc(m.position.x,m.position.z,Math.max(3,2.4/k),0,7);g.fill();g.stroke();}
  g.restore();
  const u=size/200;
  // cône de vision (la carte tourne : on regarde toujours vers le haut)
  const cone=g.createRadialGradient(h,h,0,h,h,h*.55);cone.addColorStop(0,'rgba(255,255,255,.38)');cone.addColorStop(1,'rgba(255,255,255,0)');
  g.fillStyle=cone;g.beginPath();g.moveTo(h,h);g.arc(h,h,h*.55,-Math.PI/2-.55,-Math.PI/2+.55);g.fill();
  // joueur
  g.save();g.translate(h,h);g.rotate(yaw+Math.PI-fig.rotation.y);g.scale(u,u);
  g.beginPath();g.moveTo(0,-11);g.lineTo(8,8);g.lineTo(0,4);g.lineTo(-8,8);g.closePath();
  g.lineJoin='round';g.lineWidth=4;g.strokeStyle='#14202e';g.stroke();g.fillStyle='#ffcf33';g.fill();g.restore();
  // nord
  if(window.BrickButton){
    const d=BrickButton.SIZE*.8*size/cv.clientWidth,m=d/2+3*u;   // même rendu que l'indication d'interaction
    BrickButton.draw(g,'N',h+Math.sin(yaw)*(h-m),h-Math.cos(yaw)*(h-m),d);
  }
}
requestAnimationFrame(draw);
})();
