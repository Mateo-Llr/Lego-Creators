// ==========================================================================
// props.js — CATALOGUE « INTELLIGENT » DE PETITS BUILDS EN BRIQUES + PLACEMENT COHÉRENT DANS LES VILLES
// À charger après palette.js et core.js (core.js l'appelle au moment de générer un chunk de ville ; l'ordre exact importe peu).
//
// Les meubles et le mobilier urbain sont décrits dans assets/world-assets/catalog.json (parts ou specs ; « place » : zones, ancrage,
// dégagement, fréquence ; « pal » : variantes de couleurs). Ce fichier décide seulement où les poser.
//
// API  (window.BrickProps) :
//   catalog                      → tous les assets (nom → définition)
//   buildInterior(plan, put)     → dalles d'étages, escaliers, cloisons et mobilier d'un bâtiment (appelé par collectBuilding)
//   cityDecor(env, c, cx, cz, tier, put) → mobilier urbain (carrefours, trottoirs) et jardins / parcs d'un chunk de ville
//   place(name, opts, put, env)  → pose un asset isolé : opts = {x, z, y, facing 0-3, variant, seed}  (coordonnées monde, en tenons)
// ==========================================================================
(()=>{
  'use strict';
  const GLASS='GLASS',LIGHT='LIGHT';
  const gid=()=>typeof GLASS_ID!=='undefined'?GLASS_ID:0x0A3463;     // couleurs réservées : voir core.js (matériaux spéciaux)
  const lid=()=>typeof LAMP_ID!=='undefined'?LAMP_ID:0xFFE8A0;
  const hex=name=>name===GLASS?gid():name===LIGHT?lid():Palette.hex(name);

  // ---------- 1. Catalogue ----------
  let _tc=null;const GTC=()=>{if(!_tc||_tc.size>4000)_tc=new Map();return _tc;};   // cache de pavage partagé entre les chunks (les pièces disponibles ne changent plus après le chargement)
  // ---------- 2. Géométrie : rotation, découpage en briques, couleurs ----------
  function prng(seed){let a=seed>>>0;return()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};}
  const pickW=(list,r)=>{let t=0;list.forEach(a=>t+=a.w);r*=t;for(const a of list){r-=a.w;if(r<0)return a;}return list[list.length-1];};
  function rotRect(r,W,D,k){   // k quarts de tour horaires (vus de dessus) d'un pavé [x,z,w,d] dans une empreinte W×D
    let x=r[0],z=r[1],w=r[2],d=r[3];
    for(let i=0;i<k;i++){const nx=D-(z+d),nz=x,nw=d,nd=w;x=nx;z=nz;w=nw;d=nd;const t=W;W=D;D=t;}
    return[x,z,w,d];
  }
  const footRot=(a,f)=>f&1?[a.foot[1],a.foot[0]]:[a.foot[0],a.foot[1]];
  function layers(y,h){const o=[];const e=y+h;while(y<e){if(e-y>=3){o.push([y,3]);y+=3;}else{o.push([y,1]);y++;}}return o;}
  function shapesFor(env,kind){   // formes a×b réellement chargées (plus grandes d'abord)
    env._sh=env._sh||{};if(env._sh[kind])return env._sh[kind];
    const hh=kind==='b'?env.H:env.P,list=[];
    for(let a=1;a<=16;a++)for(let b=1;b<=16;b++)if(env.has(a,b,hh))list.push([a,b]);
    list.sort((p,q)=>(q[0]*q[1]-p[0]*p[1])||(q[0]-p[0]));
    return env._sh[kind]=list;
  }
  function tileRect(ctx,w,d,kind,alt){   // pavage glouton d'un rectangle w×d ; alt change le sens de balayage d'une couche à l'autre
    const key=w+'x'+d+kind+alt;let out=ctx.tc.get(key);if(out)return out;
    const cand=shapesFor(ctx.env,kind),used=new Uint8Array(w*d);out=[];
    const visit=(x,z)=>{
      if(used[z*w+x])return;
      for(const c of cand){
        const a=c[0],b=c[1];if(x+a>w||z+b>d)continue;
        let ok=true;for(let zz=z;zz<z+b&&ok;zz++)for(let xx=x;xx<x+a;xx++)if(used[zz*w+xx]){ok=false;break;}
        if(!ok)continue;
        for(let zz=z;zz<z+b;zz++)for(let xx=x;xx<x+a;xx++)used[zz*w+xx]=1;
        out.push([x,z,a,b]);return;
      }
      used[z*w+x]=1;   // aucune pièce ne convient : case laissée vide
    };
    if(alt){for(let x=0;x<w;x++)for(let z=0;z<d;z++)visit(x,z);}else{for(let z=0;z<d;z++)for(let x=0;x<w;x++)visit(x,z);}
    ctx.tc.set(key,out);return out;
  }
  // Une boîte monde (coin nord-ouest wx,wz ; w×d ; y et hauteur en plaques depuis baseY) → briques / plaques / vitre
  function boxWorld(ctx,wx,wz,w,d,baseY,yP,hP,color,alt){
    if(w<=0||d<=0||hP<=0)return;
    const env=ctx.env,P=env.P;
    if(color===gid()){ctx.put(w,d,hP*P,wx+w/2,baseY+yP*P,wz+d/2,color);return;}   // vitre : un seul panneau mince
    let li=0;
    for(const l of layers(yP,hP)){
      const kind=l[1]===3?'b':'p',hh=kind==='b'?env.H:P;
      for(const t of tileRect(ctx,w,d,kind,(alt===undefined?li:alt)&1))ctx.put(t[2],t[3],hh,wx+t[0]+t[2]/2,baseY+l[0]*P,wz+t[1]+t[3]/2,color);
      li++;
    }
  }
  function resolve(slot,variant,style){let n=variant[slot]||slot;if(style&&style[n])n=style[n];return hex(n);}   // emplacement → variante → style de la maison → nom BrickLink
  // Pose un asset : (X,Z) = coin nord-ouest de l'empreinte tournée de f quarts de tour ; wr convertit un pavé en coin monde
  function emitAsset(ctx,a,variant,style,f,X,Z,wr,baseY,lift){
    // LOD distant/horizon : un seul volume de silhouette par prop, fusionné ensuite
    // avec le chunk. Les assets détaillés restent inchangés à proximité.
    if(ctx.tier>=3||(ctx.tier>=1&&a.indoor)){   // le mobilier urbain garde sa forme jusqu'au niveau « far » (simplifiée par world-assets.js)
      const parts=a.external&&a.external.asset&&a.external.asset.parts||[];
      let h=ctx.env.H*2,col='Dark Bluish Gray';
      for(const p of parts){
        const ph=(Number(p.y)||0)+(Number(p.h)||ctx.env.H)*(Math.max(1,Number(p.repeat)||1));
        if(ph>h)h=ph;
        if(p.color&&!String(p.color).startsWith('@'))col=p.color;
      }
      h=Math.max(ctx.env.P,Math.min(h,ctx.env.H*10));
      const r=footRot(a,f),w=r[0],d=r[1],q=wr(X,Z,w,d);   // empreinte tournée comme à courte distance
      ctx.put(w,d,h,q[0]+w/2,baseY,q[1]+d/2,resolve(col,variant,style));
      return;
    }
    const specs=a.external.asset.specs,wa=window.BrickWorldAssets;
    if(a.indoor){
      const y=a.flat?0:lift||0;
      if(specs&&specs.length){   // construction importée : posée telle quelle
        const r=footRot(a,f),w=wr(X,Z,r[0],r[1]);
        wa.placeSpecs(a.name,w[0]+r[0]/2,baseY+y*ctx.env.P,w[1]+r[1]/2,(4-f-(ctx.flip?2:0)+4)%4,ctx.put);return;
      }
      for(const p of a.external.asset.parts){   // blocs du catalogue, pavés en vraies pièces
        if(p.model)continue;
        const rect=[Math.round(p.x-p.w/2+a.foot[0]/2),Math.round(p.z-p.d/2+a.foot[1]/2),p.w,p.d];
        const q=rotRect(rect,a.foot[0],a.foot[1],f),w=wr(X+q[0],Z+q[1],q[2],q[3]);
        const slot=p.color[0]==='@'?p.color.slice(1):p.color;
        boxWorld(ctx,w[0],w[1],q[2],q[3],baseY,Math.round(p.y/.4)+y,Math.round(p.h/.4)*(p.repeat||1),resolve(slot,variant,style),undefined);
      }
      return;
    }
    const w=wr(X,Z,a.foot[0],a.foot[1]);wa.emitCity(a.external,w[0],w[1],f,baseY,ctx.tier||0,ctx.put,ctx.env);
  }
  const STYLES=[
    {wood:'Reddish Brown',leg:'Dark Brown',cab:'White',top:'Dark Bluish Gray',rug:'Dark Red',rug2:'Tan',wall:'White'},
    {wood:'Dark Tan',leg:'Reddish Brown',cab:'Light Bluish Gray',top:'Reddish Brown',rug:'Dark Blue',rug2:'Light Bluish Gray',wall:'Tan'},
    {wood:'Dark Orange',leg:'Reddish Brown',cab:'Dark Red',top:'White',rug:'Dark Green',rug2:'Tan',wall:'Bright Light Yellow'},
    {wood:'Medium Nougat',leg:'Dark Brown',cab:'Dark Blue',top:'Light Bluish Gray',rug:'Medium Lavender',rug2:'White',wall:'Light Bluish Gray'}
  ];
  const OFFICE_STYLES=[{wood:'Light Bluish Gray',leg:'Dark Bluish Gray',cab:'Dark Bluish Gray',top:'White',rug:'Dark Bluish Gray',rug2:'Light Bluish Gray',wall:'White'},
    {wood:'Reddish Brown',leg:'Black',cab:'Dark Blue',top:'Light Bluish Gray',rug:'Dark Blue',rug2:'Medium Blue',wall:'Light Bluish Gray'}];

  // ---------- 3. Intérieurs : dalles, escaliers, cloisons, mobilier ----------
  // Repère « canonique » : la porte d'entrée est sur la face sud (+z) ; si elle est au nord, tout est tourné de 180° à l'émission.
  const ev=v=>2*Math.floor(v/2);
  function buildInterior(plan,put){
    const env=plan.env,P=env.P,S=plan.S,iw=plan.iw,id=plan.id,floors=Math.max(1,plan.floors),flip=!plan.doorSouth;
    const rnd=prng(plan.seed),FH=S*3;                           // FH : hauteur d'un étage en plaques
    const ctx={put,env,tc:GTC(),flip};
    const wr=(x,z,w,d)=>flip?[plan.ox+iw-x-w,plan.oz+id-z-d]:[plan.ox+x,plan.oz+z];
    const box=(x,z,w,d,yP,hP,color,alt)=>{if(w<=0||d<=0||hP<=0)return;const p=wr(x,z,w,d);boxWorld(ctx,p[0],p[1],w,d,plan.baseY,yP,hP,color,alt);};
    const slab=(x,z,w,d,s)=>{if(w<=0||d<=0)return;const p=wr(x,z,w,d);env.plates(p[0],p[1],w,d,plan.baseY+s*FH*P,plan.floorC,put);};
    const office=plan.kind!==2,style=(office?OFFICE_STYLES:STYLES)[Math.floor(rnd()*(office?OFFICE_STYLES:STYLES).length)];
    const stairX=t=>t%2===0?0:iw-4;                             // les escaliers alternent ouest / est d'un étage à l'autre
    const nSteps=FH-1;                                          // marches d'une plaque (0,4 tenon) : franchissables sans sauter
    // --- dalles d'étage (toujours, avec ou sans détail) ---
    for(let s=1;s<floors;s++){
      const hx=stairX(s-1),hz=id-18;                            // trou : le dessus de l'escalier qui monte jusqu'à cet étage
      slab(0,0,iw,hz,s);slab(0,hz,hx,14,s);slab(hx+4,hz,iw-hx-4,14,s);slab(0,id-4,iw,4,s);
    }
    // --- occupation des cases par étage : 0 libre · 1 structure / passage · 2 meuble · 3 dégagement · 4 tapis ---
    const F=[];for(let f=0;f<floors;f++)F.push({iw,id,occ:new Uint8Array(iw*id)});
    const setOcc=(fl,x,z,w,d,v)=>{for(let zz=Math.max(0,z);zz<Math.min(id,z+d);zz++)for(let xx=Math.max(0,x);xx<Math.min(iw,x+w);xx++)fl.occ[zz*iw+xx]=v;};
    const mapSpans=sp=>{   // spans réels (monde) → repère canonique
      const m=(arr,len)=>arr.map(s=>flip?[len-s[1],len-s[0]]:[s[0],s[1]]);
      return flip?{N:m(sp.S,iw),S:m(sp.N,iw),W:m(sp.E,id),E:m(sp.W,id)}:{N:m(sp.N,iw),S:m(sp.S,iw),W:m(sp.W,id),E:m(sp.E,id)};
    };
    const SP=mapSpans(plan.spans||{N:[],S:[],W:[],E:[]}),winLow=plan.winLow===undefined?6:plan.winLow;
    const doorA=flip?iw-plan.doorX1:plan.doorX0,doorB=flip?iw-plan.doorX0:plan.doorX1;
    const stairSteps=(t)=>{   // escalier qui monte de l'étage t à t+1 : marches pleines + garde-corps sur l'étage supérieur
      const sx=stairX(t),y0=t*FH+1;
      for(let k=0;k<nSteps;k++)box(sx,id-2-k,4,1,y0,k+1,plan.floorC,0);
      const rail=t%2===0?[4,id-18,1,14]:[sx-1,id-18,1,14];
      box(rail[0],rail[1],rail[2],rail[3],(t+1)*FH+1,3,plan.floorC,0);box(sx,id-4,4,1,(t+1)*FH+1,3,plan.floorC,0);
    };
    for(let t=0;t<floors-1;t++){
      stairSteps(t);
      const sx=stairX(t),mx=t%2===0?0:iw-5,mw=5;
      setOcc(F[t],mx,id-19,mw,19,1);                             // départ : l'escalier et son dégagement
      setOcc(F[t+1],mx,id-19,mw,17,1);                           // arrivée : le trou et ses garde-corps
    }
    setOcc(F[0],Math.max(0,doorA-1),id-5,doorB-doorA+2,5,1);     // devant la porte d'entrée
    // --- placement ---
    const inB=(fl,x,z,w,d)=>x>=0&&z>=0&&x+w<=fl.iw&&z+d<=fl.id;
    const winBlock=(x,z,w,d)=>{
      const hit=(arr,a,b)=>arr.some(s=>s[0]<b&&s[1]>a);
      return(x===0&&hit(SP.W,z,z+d))||(x+w===iw&&hit(SP.E,z,z+d))||(z===0&&hit(SP.N,x,x+w))||(z+d===id&&hit(SP.S,x,x+w));
    };
    const can=(fl,a,x,z,f)=>{   // −1 : impossible ; sinon décalage (0 ou 1 plaque si posé sur un tapis)
      if(!a)return -1;
      const r=footRot(a,f),rw=r[0],rd=r[1];if(!inB(fl,x,z,rw,rd))return -1;
      let lift=0;
      for(let zz=z;zz<z+rd;zz++)for(let xx=x;xx<x+rw;xx++){
        const v=fl.occ[zz*iw+xx];
        if(a.flat){if(v===1||v===2||v===4)return -1;}else{if(v===1||v===2)return -1;if(v===4)lift=1;}
      }
      if(a.clear){
        const c=a.clear,q=f===0?[x,z+rd,rw,c]:f===2?[x,z-c,rw,c]:f===1?[x-c,z,c,rd]:[x+rw,z,c,rd];
        if(!inB(fl,q[0],q[1],q[2],q[3]))return -1;
        for(let zz=q[1];zz<q[1]+q[3];zz++)for(let xx=q[0];xx<q[0]+q[2];xx++){const v=fl.occ[zz*iw+xx];if(v===1||v===2)return -1;}
      }
      if(a.h+lift>winLow&&winBlock(x,z,rw,rd))return -1;
      return lift;
    };
    const commit=(fl,fi,a,x,z,f,lift,variant)=>{
      const r=footRot(a,f),rw=r[0],rd=r[1];
      if(a.flat){for(let zz=z;zz<z+rd;zz++)for(let xx=x;xx<x+rw;xx++)fl.occ[zz*iw+xx]=4;}
      else{
        setOcc(fl,x,z,rw,rd,2);
        if(a.clear){const c=a.clear,q=f===0?[x,z+rd,rw,c]:f===2?[x,z-c,rw,c]:f===1?[x-c,z,c,rd]:[x+rw,z,c,rd];
          for(let zz=q[1];zz<q[1]+q[3];zz++)for(let xx=q[0];xx<q[0]+q[2];xx++)if(fl.occ[zz*iw+xx]===0)fl.occ[zz*iw+xx]=3;}
      }
      const vr=variant||a.pal[Math.floor(rnd()*a.pal.length)];
      emitAsset(ctx,a,vr,style,f,x,z,wr,plan.baseY+(fi*FH+1)*P,lift);
      return{x,z,rw,rd,f,vr};
    };
    const pickVariant=a=>a.pal[Math.floor(rnd()*a.pal.length)];
    const shuffle=arr=>{for(let i=arr.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));const t=arr[i];arr[i]=arr[j];arr[j]=t;}return arr;};
    const WALL_F={N:0,E:1,S:2,W:3};
    function against(fi,room,name,wall,o){   // dos contre le mur choisi de la pièce
      o=o||{};const a=propAsset(name),fl=F[fi],f=WALL_F[wall];if(!a)return null;const r=footRot(a,f),rw=r[0],rd=r[1],list=[];
      if(wall==='N'||wall==='S'){const z=wall==='N'?room.z:room.z+room.d-rd;for(let x=room.x;x+rw<=room.x+room.w;x++)list.push([x,z]);}
      else{const x=wall==='W'?room.x:room.x+room.w-rw;for(let z=room.z;z+rd<=room.z+room.d;z++)list.push([x,z]);}
      if(o.at==='end')list.reverse();else if(o.at==='mid'){const mx=room.x+room.w/2,mz=room.z+room.d/2;list.sort((p,q)=>Math.abs(p[0]+rw/2-mx)+Math.abs(p[1]+rd/2-mz)-Math.abs(q[0]+rw/2-mx)-Math.abs(q[1]+rd/2-mz));}
      else if(o.at!=='start')shuffle(list);
      for(const p of list){const lift=can(fl,a,p[0],p[1],f);if(lift>=0)return commit(fl,fi,a,p[0],p[1],f,lift,o.variant);}
      return null;
    }
    function best(fi,room,name,score,fs,o){   // meilleure position libre selon un score
      o=o||{};const a=propAsset(name),fl=F[fi];if(!a)return null;let bs=-1e9,bp=null;
      for(const f of(fs||[0])){const r=footRot(a,f),rw=r[0],rd=r[1];
        for(let z=room.z;z+rd<=room.z+room.d;z++)for(let x=room.x;x+rw<=room.x+room.w;x++){
          const lift=can(fl,a,x,z,f);if(lift<0)continue;const s=score(x,z,rw,rd);if(s>bs){bs=s;bp=[x,z,f,lift];}}}
      return bp?commit(fl,fi,a,bp[0],bp[1],bp[2],bp[3],o.variant):null;
    }
    const center=room=>(x,z,rw,rd)=>-(Math.abs(x+rw/2-room.x-room.w/2)+Math.abs(z+rd/2-room.z-room.d/2))+rnd()*.5;
    function front(fi,name,ref,gap,o){   // devant un meuble déjà posé (table basse devant un canapé…)
      const a=propAsset(name),fl=F[fi];if(!a)return null;const r=footRot(a,ref.f&1?1:0),rw=r[0],rd=r[1],f=ref.f&1?1:0;
      let x,z;
      if(ref.f===0){x=ref.x+((ref.rw-rw)>>1);z=ref.z+ref.rd+gap;}
      else if(ref.f===2){x=ref.x+((ref.rw-rw)>>1);z=ref.z-gap-rd;}
      else if(ref.f===1){x=ref.x-gap-rw;z=ref.z+((ref.rd-rd)>>1);}
      else{x=ref.x+ref.rw+gap;z=ref.z+((ref.rd-rd)>>1);}
      const lift=can(fl,a,x,z,f);return lift>=0?commit(fl,fi,a,x,z,f,lift,(o&&o.variant)||undefined):null;
    }
    function fill(fi,room,zone,n,skip){   // décor d'appoint choisi selon la zone ; chaque asset sait où se mettre
      const list=pool(zone).filter(a=>!(skip&&skip.has(a.name)));if(!list.length)return;
      for(let i=0;i<n;i++){
        const a=pickW(list,rnd());
        if(a.anchor==='free'){best(fi,room,a.name,center(room),[0,1,2,3]);continue;}
        const walls=shuffle(['N','E','S','W']);
        for(const w of walls){if(against(fi,room,a.name,w,{at:a.anchor==='corner'?(rnd()<.5?'start':'end'):undefined}))break;}
      }
    }
    // --- cloisons (maisons) ---
    const wallY=f=>f*FH+1,wallH=FH-1,doorH=15;                  // cloison : de la dalle au plafond ; porte de 15 plaques (6 tenons)
    function partition(fi,x,z,len,alongX,gaps){                  // gaps : [[début,fin]] ouvertures de porte le long de la cloison
      const w=alongX?len:1,d=alongX?1:len,segs=[];let pos=0;
      gaps.slice().sort((p,q)=>p[0]-q[0]).forEach(g=>{if(g[0]>pos)segs.push([pos,g[0]]);pos=g[1];});if(pos<len)segs.push([pos,len]);
      const col=hex(style.wall);
      const hh=gaps.length?doorH:wallH;                            // sans porte : cloison pleine hauteur
      segs.forEach(s=>{const l=s[1]-s[0];box(alongX?x+s[0]:x,alongX?z:z+s[0],alongX?l:1,alongX?1:l,wallY(fi),hh,col);});
      if(gaps.length)box(x,z,w,d,wallY(fi)+doorH,wallH-doorH,col);       // linteau au-dessus des portes
    }
    const rooms=[];
    if(!office){
      const bd=id-22,r1=ev(iw*.36),r2=ev(iw*.28),xa=r1,xb=r1+1+r2;
      const rm=[{x:0,z:0,w:r1,d:bd},{x:xa+1,z:0,w:r2,d:bd},{x:xb+1,z:0,w:iw-xb-1,d:bd}];
      const gapsH=rm.map(r=>{const g=r.x+((r.w-4)>>1);return[g,g+4];});
      for(let fi=0;fi<floors;fi++){
        partition(fi,0,bd,iw,true,gapsH);partition(fi,xa,0,bd,false,[]);partition(fi,xb,0,bd,false,[]);
        setOcc(F[fi],0,bd,iw,1,1);setOcc(F[fi],xa,0,1,bd,1);setOcc(F[fi],xb,0,1,bd,1);
        gapsH.forEach(g=>{setOcc(F[fi],g[0]-1,bd-3,6,3,1);setOcc(F[fi],g[0]-1,bd+1,6,3,1);});   // devant les portes
      }
      const frontRoom=()=>({x:0,z:bd+1,w:iw,d:id-bd-1});
      for(let fi=0;fi<floors;fi++){
        const types=fi===0?(floors>1?['kitchen','bath','dining']:['kitchen','bath','bed']):['bed','bath','bed'];
        shuffle(types);
        rm.forEach((r,i)=>furnishRoom(fi,r,types[i]));
        furnishRoom(fi,frontRoom(),fi===0?'living':'study');
      }
    }else{
      for(let fi=0;fi<floors;fi++)furnishRoom(fi,{x:0,z:0,w:iw,d:id},fi===0?'lobby':'open');
    }
    function furnishRoom(fi,R,type){
      if(type==='kitchen'){
        against(fi,R,'fridge','N',{at:'start'});against(fi,R,'stove','N',{at:'start'});against(fi,R,'sink_counter','N',{at:'start'});against(fi,R,'counter','N',{at:'start'});
        const t=best(fi,R,'dining_table',center(R),[0,1]);
        if(t){const a=propAsset('chair');[[t.x-2,t.z+((t.rd-2)>>1),3],[t.x+t.rw,t.z+((t.rd-2)>>1),1],[t.x+((t.rw-2)>>1),t.z-2,0],[t.x+((t.rw-2)>>1),t.z+t.rd,2]].forEach(c=>{
          const lift=can(F[fi],a,c[0],c[1],c[2]);if(lift>=0)commit(F[fi],fi,a,c[0],c[1],c[2],lift);});}
        fill(fi,R,'kitchen',1);
      }else if(type==='dining'){
        const t=best(fi,R,'dining_table',center(R),[0,1]);
        if(t){const a=propAsset('chair');[[t.x-2,t.z+((t.rd-2)>>1),3],[t.x+t.rw,t.z+((t.rd-2)>>1),1],[t.x+((t.rw-2)>>1),t.z-2,0],[t.x+((t.rw-2)>>1),t.z+t.rd,2]].forEach(c=>{
          const lift=can(F[fi],a,c[0],c[1],c[2]);if(lift>=0)commit(F[fi],fi,a,c[0],c[1],c[2],lift);});}
        against(fi,R,'bookshelf',rnd()<.5?'W':'E');fill(fi,R,'kitchen',2);
      }else if(type==='bath'){
        against(fi,R,'bathtub','N',{at:'mid'});against(fi,R,'toilet','W');against(fi,R,'bath_sink','E');
      }else if(type==='bed'){
        const b=against(fi,R,'bed','N');
        if(b){against(fi,{x:Math.max(R.x,b.x-3),z:R.z,w:3,d:R.d},'nightstand','N');against(fi,{x:b.x+b.rw,z:R.z,w:3,d:R.d},'nightstand','N');}
        against(fi,R,'wardrobe',rnd()<.5?'W':'E');fill(fi,R,'bed',2);
      }else if(type==='living'){
        const rug=best(fi,{x:R.x+5,z:R.z+1,w:R.w-6,d:R.d-2},'rug',center(R),[0,1]);
        const s=against(fi,R,'sofa','N',{at:'mid'});
        if(s)front(fi,'coffee_table',s,1);
        against(fi,R,'tv_stand','S',{at:'end'});
        against(fi,R,'armchair',rnd()<.5?'E':'W');against(fi,R,'bookshelf','E');
        fill(fi,R,'living',3);
      }else if(type==='study'){
        const d=against(fi,R,'desk','N');
        if(d){const a=propAsset('chair');const lift=can(F[fi],a,d.x+3,d.z+d.rd,2);if(lift>=0)commit(F[fi],fi,a,d.x+3,d.z+d.rd,2,lift);}
        against(fi,R,'bookshelf','E');against(fi,R,'bookshelf','N',{at:'end'});
        best(fi,{x:R.x+5,z:R.z+1,w:R.w-6,d:R.d-2},'rug',center(R),[0,1]);fill(fi,R,'study',2);
      }else if(type==='lobby'){
        against(fi,R,'reception','N',{at:'mid'});
        against(fi,R,'loveseat','W',{at:'mid'});against(fi,R,'loveseat','E',{at:'mid'});
        best(fi,{x:R.x+8,z:R.z+8,w:R.w-16,d:R.d-20},'rug',center(R),[0,1]);
        fill(fi,R,'lobby',4);
      }else if(type==='open'){
        for(let zz=3;zz+4<=id-20;zz+=10)for(let xx=3;xx+8<=iw-3;xx+=11){
          if(rnd()<.18)continue;
          const d=propAsset('desk'),lift=can(F[fi],d,xx,zz,0);if(lift<0)continue;
          commit(F[fi],fi,d,xx,zz,0,lift);
          const c=propAsset('chair'),cl=can(F[fi],c,xx+3,zz+4,2);if(cl>=0)commit(F[fi],fi,c,xx+3,zz+4,2,cl,{c:'Black'});
        }
        if(iw>=34&&id>=40&&rnd()<.5)best(fi,{x:4,z:id-34,w:iw-8,d:12},'conf_table',center({x:4,z:id-34,w:iw-8,d:12}),[0,1]);
        fill(fi,R,'office',5);
      }
    }
  }

  // ---------- 4. Ville : mobilier urbain, jardins, parcs ----------
  const STREET_STYLE={wood:'Reddish Brown',leg:'Dark Brown'};
  // Les MODÈLES viennent uniquement de assets/world-assets/catalog.json. Ici : seulement OÙ chaque identifiant a sa place, et à quelle fréquence (w).
  // Un identifiant absent du catalogue n'est pas posé. Un autre asset « ville » du catalogue va en bord de trottoir.
  const OUTDOOR={
    street_lamp:{zones:['kerb']},traffic_light:{zones:[]},bus_shelter:{zones:[]},fountain:{zones:[]},   // emplacements dédiés
    street_tree:{zones:['kerb'],w:1.2},bench:{zones:['wall','park','garden'],w:3},trash_bin:{zones:['kerb','wall','park'],w:1.5},
    mailbox:{zones:['wall']},hydrant:{zones:['corner']},bollard:{zones:['kerb'],w:.8},planter:{zones:['wall','garden'],w:2},
    garden_tree:{zones:['garden','park'],w:3},pine:{zones:['garden','park'],w:1.5},bush:{zones:['garden','park'],w:2},
    picnic_table:{zones:['park','garden']},doghouse:{zones:['garden'],w:.6}
  };
  const views=new WeakMap();
  function propAsset(name){
    const wa=window.BrickWorldAssets,a=wa&&wa.catalog.assets.find(x=>x.id===name);
    if(!a||!((a.parts&&a.parts.length)||(a.specs&&a.specs.length)))return null;
    const known=views.get(a);if(known&&known.specs===a.specs&&known.parts===a.parts)return known.view;
    const indoor=!!a.place,rule=a.place||OUTDOOR[name]||{},foot=[0,1].map(i=>Math.max(1,Math.round(Number(a.foot&&a.foot[i])||2)));
    // hauteur en plaques (sert à ne pas masquer les fenêtres)
    const sh=indoor&&a.specs&&a.specs.length?wa.heightOf(name):0;
    const h=!indoor?0:sh||(a.parts||[]).reduce((m,p)=>Math.max(m,Math.round(((p.y||0)+(p.h||0)*(p.repeat||1))/.4)),0);
    const view={name,indoor,zones:rule.zones||['kerb'],foot,anchor:rule.anchor||'free',clear:rule.clear||0,w:rule.w!==undefined?rule.w:Math.max(.05,Number(a.weight)||1),flat:!!rule.flat,pal:a.pal&&a.pal.length?a.pal:[{}],h,external:{id:name,asset:a,foot}};
    if(!(indoor&&a.specs&&a.specs.length&&!sh))views.set(a,{specs:a.specs,parts:a.parts,view});
    return view;
  }
  // Les listes sont recalculées seulement quand le catalogue change (elles sont demandées à chaque emplacement de trottoir).
  let poolMemo=new Map(),poolRev='';
  function pooled(key,make){
    const wa=window.BrickWorldAssets,rev=wa?wa.revision:'';if(rev!==poolRev){poolMemo=new Map();poolRev=rev;}
    let v=poolMemo.get(key);if(!v){v=make();poolMemo.set(key,v);}return v;
  }
  const outdoorPool=zone=>pooled('out:'+zone,()=>Object.keys(OUTDOOR).filter(n=>OUTDOOR[n].zones.includes(zone)).map(propAsset).filter(Boolean));

  const pool=zone=>((window.BrickWorldAssets&&BrickWorldAssets.catalog.assets)||[]).filter(a=>a.place&&a.place.zones.includes(zone)&&a.place.w>0).map(a=>propAsset(a.id)).filter(Boolean);
  const streetPool=(zone,skip)=>pooled('street:'+zone+':'+(skip||''),()=>buildStreetPool(zone,skip));
  function buildStreetPool(zone,skip){
    const out=outdoorPool(zone).filter(a=>a.name!==skip),wa=window.BrickWorldAssets;
    if(wa&&zone==='kerb')for(const e of wa.cityAssets())if(!OUTDOOR[e.id]&&e.id!==skip&&propAsset(e.id))out.push(propAsset(e.id));
    return out;
  }
  const rectsHit=(a,b)=>a[0]<b[0]+b[2]&&a[0]+a[2]>b[0]&&a[1]<b[1]+b[3]&&a[1]+a[3]>b[1];
  // Mobilier de rue d'une ville, calculé une fois : [objet, x, z, face] relatifs au centre, espacés globalement.
  const furnitureCache=new WeakMap();
  function furniture(graph,hash){
    let list=furnitureCache.get(graph);if(list)return list;
    list=[];const cells=new Map();
    const face=(x,z)=>Math.abs(z)>Math.abs(x)?(z>0?2:0):(x>0?1:3);
    const add=(id,x,z,f,gap)=>{
      const i=Math.floor(x/64),j=Math.floor(z/64);
      for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(const o of cells.get((i+a)*4096+j+b)||[]){
        const need=id==='street_lamp'&&o[0]===id?48:gap;if(Math.hypot(o[1]-x,o[2]-z)<need)return;}
      const item=[id,x,z,f],k=i*4096+j;list.push(item);if(!cells.has(k))cells.set(k,[]);cells.get(k).push(item);
    };
    const arms=n=>[...n.next].map(m=>{const l=Math.hypot(m.x-n.x,m.y-n.y);return [(m.x-n.x)/l,(m.y-n.y)/l,l,m];});
    for(const n of graph){   // carrefours d'abord : feux, puis une borne d'incendie
      if(n.next.size<3)continue;
      const all=arms(n);
      if(n.ch>=15)for(const [vx,vz] of all)add('traffic_light',n.x+vx*(n.ch+6)+vz*(n.ch+3),n.y+vz*(n.ch+6)-vx*(n.ch+3),face(vx,vz),16);
      const [vx,vz]=all[0];add('hydrant',n.x+vx*(n.ch+14)-vz*(n.ch+4),n.y+vz*(n.ch+14)+vx*(n.ch+4),face(-vz,vx),10);
    }
    const EXTRA=['bench','bench','bench','trash_bin','trash_bin','trash_bin','planter','mailbox','street_tree','street_tree'];
    for(const n of graph)for(const [vx,vz,l,m] of arms(n)){
      if(m.x<n.x||(m.x===n.x&&m.y<n.y))continue;   // chaque tronçon une seule fois
      for(let t=0;t<l;t+=8){
        const q=Math.round((n.x*vx+n.y*vz+t)/8),r=(q%8+8)%8;if(r!==0&&r!==4)continue;
        const x=n.x+vx*t,z=n.y+vz*t,h=hash(Math.round(x),Math.round(z),3300),s=r===0?((q&8)?1:-1):(h<.5?1:-1),nx=-vz*s,nz=vx*s;
        if(r===0)add('street_lamp',x+nx*(n.ch+4),z+nz*(n.ch+4),face(nx,nz),12);
        else if(h*7%1<.6){const id=EXTRA[Math.floor(h*97%1*EXTRA.length)],off=n.ch+5+Math.floor(h*31%1*4);add(id,x+nx*off,z+nz*off,face(nx,nz),18);}
      }
    }
    furnitureCache.set(graph,list);return list;
  }

  function doorBlocked(env,c,x0,z0,w,d,lotsAt){   // le rectangle (en cases) est-il devant la porte d'un bâtiment voisin ?
    const P=env.pitch,cix=c.cx+env.HALF,ciz=c.cz+env.HALF,r=[x0,z0,w,d];
    const bi0=Math.floor((x0-12-cix)/P),bi1=Math.floor((x0+w+12-cix)/P),bj0=Math.floor((z0-12-ciz)/P),bj1=Math.floor((z0+d+12-ciz)/P);
    for(let bj=bj0;bj<=bj1;bj++)for(let bi=bi0;bi<=bi1;bi++)for(const l of lotsAt(bi,bj)){
      const xc=l.x0+(l.door??(l.w>>1)),zf=l.doorSouth?l.z0+l.d:l.z0;
      if(rectsHit(r,[xc-7,l.doorSouth?zf-1:zf-12,14,13]))return true;
    }
    return false;
  }
  function* cityDecor(env,c,cx,cz,tier,put){
    const HALF=env.HALF,PI=env.pitch,HW=env.hw,CH=env.ch,CS=env.CS,B=env.block,Pl=env.P;
    const cix=c.cx+HALF,ciz=c.cz+HALF,sx=cx*CS,sz=cz*CS,ctx={put,env,tc:GTC(),tier},baseY=env.level*Pl,walkY=(env.walk===undefined?env.level:env.walk)*Pl;
    const lotCache=new Map(),lotsAt=(bi,bj)=>{const key=bi+','+bj;let lots=lotCache.get(key);if(!lots){lots=env.lots(c,bi,bj);lotCache.set(key,lots);}return lots;};
    const wr=(x,z)=>[x-HALF,z-HALF];
    const own=(x,z,w,d)=>{const mx=x+w/2,mz=z+d/2;return mx>=sx&&mx<sx+CS&&mz>=sz&&mz<sz+CS;};
    const cellsOk=(x,z,w,d,fn)=>{for(let zz=z;zz<z+d;zz++)for(let xx=x;xx<x+w;xx++)if(!fn(xx,zz))return false;return true;};   // TOUTES les cases de l'empreinte (plus d'échantillons : un prop ne déborde plus du trottoir)
    // pose l'asset si possible ; renvoie son pavé (ou null). La validité est identique dans tous les chunks : seul le propriétaire émet.
    function tryPut(a,x0,z0,f,variant,valid,placed,by){
      if(!a)return null;
      const r=footRot(a,f),rw=r[0],rd=r[1];
      // Positions calculées sur la trame droite, puis déplacées avec la rue courbe.
      const s=env.shift(x0+rw/2-cix,z0+rd/2-ciz);x0+=Math.round(s[0]);z0+=Math.round(s[1]);
      const rect=[x0,z0,rw,rd];
      if(placed.some(p=>rectsHit(p,rect)))return null;
      if(!cellsOk(x0,z0,rw,rd,valid))return null;
      if(doorBlocked(env,c,x0,z0,rw,rd,lotsAt))return null;
      placed.push(rect);
      if(own(x0,z0,rw,rd))emitAsset(ctx,a,variant,STREET_STYLE,f,x0,z0,wr,by===undefined?env.yAt(x0,z0):by,0);
      return rect;
    }
    const sidewalk=(ix,iz)=>env.sidewalk(ix,iz);
    const i0=Math.floor((sx-cix)/PI)-1,i1=Math.floor((sx+CS-cix)/PI)+1,j0=Math.floor((sz-ciz)/PI)-1,j1=Math.floor((sz+CS-ciz)/PI)+1;
    const hs=(a,b,k)=>Math.floor(env.hash(a*977+c.gx*31,b*1013+c.gz*17,k)*4294967295)>>>0;
          // Mobilier posé le long des routes du plan de ville.
      const rnd=prng(hs(Math.floor(sx/CS),Math.floor(sz/CS),3100)),placed=[],pickV=a=>a&&a.pal[Math.floor(rnd()*a.pal.length)];
      const putAt=(a,x,z,f)=>{if(!a||x<sx-12||x>=sx+CS+12||z<sz-12||z>=sz+CS+12)return;const r=footRot(a,f),px=Math.round(x-r[0]/2),pz=Math.round(z-r[1]/2);
        for(let i=-1;i<=r[0];i++)for(let j=-1;j<=r[1];j++)if(!sidewalk(px+i,pz+j))return;
        tryPut(a,px,pz,f,pickV(a),sidewalk,placed,walkY);};
      const face=(x,z)=>Math.abs(z)>Math.abs(x)?(z>0?2:0):(x>0?1:3);
      // Mobilier d'appoint : rare, adossé à un mur latéral d'un bâtiment (jamais côté porte), tourné vers l'extérieur.
      // Au plus un petit ensemble par bâtiment, sur environ un bâtiment sur six.
      for(let bj=Math.floor((sz-ciz)/PI);bj<=Math.floor((sz+CS-ciz)/PI);bj++)
        for(let bi=Math.floor((sx-cix)/PI);bi<=Math.floor((sx+CS-cix)/PI);bi++){
          for(const l of lotsAt(bi,bj)){
            if(l.x0>sx+CS+8||l.x0+l.w<sx-8||l.z0>sz+CS||l.z0+l.d<sz)continue;
            const r=prng(hs(l.x0,l.z0,3200));
            if(r()>.25)continue;
            const west=r()<.5,f=west?1:3,set=r()<.6?['bench','trash_bin']:['planter','planter'];
            let z=l.z0+6+Math.floor(r()*Math.max(1,l.d-24));
            for(const id of set){
              const a=propAsset(id);if(!a)continue;
              const fr=footRot(a,f);
              putAt(a,west?l.x0-1-fr[0]/2:l.x0+l.w+1+fr[0]/2,z+fr[1]/2,f);
              z+=fr[1]+1;
            }
            yield;
          }
        }
      let done=0;
      for(const [id,u,v,f] of furniture(env.graph(c),env.hash)){
        const x=cix+u,z=ciz+v;
        if(x<sx-12||x>=sx+CS+12||z<sz-12||z>=sz+CS+12)continue;
        putAt(propAsset(id),x,z,f);
        if(++done%4===0)yield;
      }
    // ---- îlots : parcs et jardins (hors des bâtiments, des trottoirs et des routes) ----
    const bi0=Math.floor((sx-cix)/PI)-1,bi1=Math.floor((sx+CS-cix)/PI)+1,bj0=Math.floor((sz-ciz)/PI)-1,bj1=Math.floor((sz+CS-ciz)/PI)+1;
    for(let bj=bj0;bj<=bj1;bj++)for(let bi=bi0;bi<=bi1;bi++){
      const lots=lotsAt(bi,bj),park=lots.length===0&&lots.pattern==='park';
      if(!park&&!lots.length)continue;
      const sample=prng(hs(bi,bj,3250));
      const keep=tier>=3?.05:tier===2?.16:tier===1?.5:1;
      if(sample()>keep)continue;
      const bx=cix+bi*PI+HW,bz=ciz+bj*PI+HW,rnd=prng(hs(bi,bj,3200)),placed=[];
      const ground=(ix,iz)=>env.ground(c,ix,iz);
      const hit=r=>lots.some(l=>rectsHit([r[0]-2,r[1]-2,r[2]+4,r[3]+4],[l.x0,l.z0,l.w,l.d]));
      const put2=(a,x0,z0,f)=>{
        if(!a)return null;
        const r=footRot(a,f),rect=[x0,z0,r[0],r[1]];
        if(x0<bx+1||z0<bz+1||x0+r[0]>bx+B-1||z0+r[1]>bz+B-1)return null;
        if(hit(rect))return null;
        return tryPut(a,x0,z0,f,a.pal[Math.floor(rnd()*a.pal.length)],ground,placed);
      };
      if(park){
        const fo=propAsset('fountain');if(fo)put2(fo,bx+((B-fo.foot[0])>>1),bz+((B-fo.foot[1])>>1),0);
        const zone=outdoorPool('park');
        for(let q=0;zone.length&&q<46;q++){const a=pickW(zone,rnd()),f=Math.floor(rnd()*4),r=footRot(a,f);put2(a,bx+1+Math.floor(rnd()*(B-2-r[0])),bz+1+Math.floor(rnd()*(B-2-r[1])),f);if((q&3)===3)yield;}
      }else{
        const tries=lots.pattern==='houses'||lots.pattern==='row'?16:9,zone=outdoorPool('garden');
        for(let q=0;zone.length&&q<tries;q++){const a=pickW(zone,rnd()),f=Math.floor(rnd()*4),r=footRot(a,f);put2(a,bx+1+Math.floor(rnd()*(B-2-r[0])),bz+1+Math.floor(rnd()*(B-2-r[1])),f);if((q&3)===3)yield;}
      }
      // Un îlot par tranche, sans retirer ni simplifier aucun élément.
      yield;
    }
  }
  // Pose un asset isolé (outil, essais, constructions du joueur) : coordonnées monde, y = hauteur du sol
  function place(name,o,put,env){
    const a=propAsset(name);if(!a)throw new Error('[Props] asset inconnu : '+name);
    const f=((o.facing||0)%4+4)%4,rnd=prng(o.seed||1),vr=o.variant||a.pal[Math.floor(rnd()*a.pal.length)];
    emitAsset({put,env,tc:GTC(),tier:0},a,vr,STREET_STYLE,f,Math.round(o.x),Math.round(o.z),(x,z)=>[x,z],o.y||0,0);
  }
  window.BrickProps=Object.freeze({get catalog(){return Object.fromEntries(((window.BrickWorldAssets&&BrickWorldAssets.catalog.assets)||[]).map(a=>[a.id,propAsset(a.id)]).filter(e=>e[1]));},buildInterior,cityDecor,place,footRot});
})();
