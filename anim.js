// ==========================================================================
// anim.js : animation partagée des figurines (joueur, PNJ, joueurs distants) + tampon d'interpolation réseau.
// À charger AVANT app.js, npc.js et network.js (aucune dépendance : fonctionne sans THREE, sauf rigHead).
//
//   CharAnim.createBrain(opts)  → « cerveau » d'animation d'une figurine :
//        brain.update(dt, hv, heading, air, swing, busy) → pose additive (voir FIELDS), à ajouter à la pose de marche :
//          · respiration, transfert d'appui, micro-mouvements de la tête (au repos)
//          · gestes d'attente aléatoires (regarder autour, se balancer, taper du pied, hausser les épaules, s'étirer…)
//          · emotes jouables à la demande (coucou, danse, joie, applaudissements, salut)
//          · mouvement : bras qui pompent à la course, inclinaison à l'accélération / au freinage, buste qui suit les virages
//        brain.play(nom|id) · brain.remote(id, seq) (rejoue l'emote d'un autre joueur) · brain.id / brain.seq (à diffuser)
//   CharAnim.SnapshotBuffer     → interpolation temporelle des positions reçues (retard adaptatif, extrapolation bornée,
//                                 détection des téléportations) : plus de saccades ni de glissades chez les autres joueurs.
//   CharAnim.rigHead(n)         → pivot de tête (cou) pour une figurine {root, upper, head, hair, helmet}.
// ==========================================================================
(function(root){
  'use strict';
  const TAU=Math.PI*2;
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;
  const K=(r,dt)=>1-Math.exp(-r*dt);
  const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
  const sst=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
  const FIELDS=['aLx','aLz','aRx','aRz','lL','lR','upX','upY','upZ','hdX','hdY','hdZ','bodyY','bodyPitch','bodyRoll','sq'];
  // aL/aR : bras gauche/droit (x = avant/arrière, z = écart latéral) · lL/lR : jambes · up : haut du corps · hd : tête
  // bodyY : hauteur (hop) · bodyPitch/bodyRoll : inclinaison de toute la figurine · sq : étirement/écrasement
  // Conventions du jeu : bras x<0 = vers l'avant/le haut ; écart vers l'extérieur : z<0 pour le bras 0, z>0 pour le bras 1 ; upX>0 = penché en avant.
  const zeroPose=()=>{const o={};FIELDS.forEach(f=>o[f]=0);return o;};
  const ZERO=Object.freeze(zeroPose());

  // ---------- emotes ----------
  // fn(t, o) écrit la pose absolue à l'instant t (secondes) ; le moteur applique l'enveloppe d'entrée / sortie.
  // ambient > 0 : peut être joué tout seul quand la figurine attend (poids du tirage).
  const EMOTES=[null,
    {name:'look',dur:3.4,ambient:3,fn(t,o){const y=Math.sin(t*1.8)*.9;o.hdY=y;o.upY=y*.18;o.hdX=Math.sin(t*2.6)*.1-.05;o.hdZ=-y*.06;}},
    {name:'sway',dur:3.6,ambient:2.5,fn(t,o){const s=Math.sin(t*1.5);o.bodyRoll=s*.06;o.upZ=-s*.05;o.aLx=s*.3;o.aRx=-s*.3;o.hdZ=s*.06;o.bodyY=-Math.abs(s)*.03;}},
    {name:'tap',dur:2.8,ambient:2,fn(t,o){const p=Math.max(0,Math.sin(t*9));o.lR=p*.55;o.hdX=Math.sin(t*9)*.03;o.upZ=Math.sin(t*4.5)*.03;o.hdZ=.08;o.aLx=-.15;o.hdY=Math.sin(t*1.1)*.25;}},
    {name:'shrug',dur:2,ambient:1,fn(t,o){o.aLz=-.45;o.aRz=.45;o.aLx=-.5;o.aRx=-.5;o.hdZ=.14;o.hdY=-.3*Math.sin(t*3.1);o.upY=-.1*Math.sin(t*3.1);o.bodyY=Math.max(0,Math.sin(t*6))*.04;}},
    {name:'stretch',dur:3,ambient:1.2,fn(t,o){o.aLx=-2.9+Math.sin(t*2.2)*.12;o.aRx=-2.9-Math.sin(t*2.2)*.12;o.aLz=-.35;o.aRz=.35;o.upX=-.12;o.hdX=-.32;o.bodyPitch=-.04;}},
    {name:'bounce',dur:1.5,ambient:.6,fn(t,o){const b=Math.abs(Math.sin(t*TAU*.78));o.bodyY=b*.55;o.sq=b*.05;o.aLx=-b*.8;o.aRx=-b*.8;o.aLz=-b*.3;o.aRz=b*.3;o.lL=-b*.25;o.lR=b*.2;}},
    {name:'wave',dur:2.6,ambient:0,fn(t,o){o.aRx=-2.7;o.aRz=Math.sin(t*11)*.35;o.aLx=-.1;o.hdZ=.1;o.hdY=Math.sin(t*1.4)*.2;o.upZ=-.03;}},
    {name:'dance',dur:5.2,ambient:0,fn(t,o){
      const s=Math.sin(TAU*.95*t),hop=Math.abs(Math.sin(Math.PI*1.9*t));
      o.bodyY=hop*.28;o.upY=s*.4;o.bodyRoll=s*.07;o.aLx=-1.7+s*.9;o.aRx=-1.7-s*.9;o.aLz=-.4;o.aRz=.4;
      o.lL=s*.5;o.lR=-s*.5;o.hdZ=s*.14;o.hdX=hop*.08;}},
    {name:'cheer',dur:2.8,ambient:0,fn(t,o){
      const hop=Math.abs(Math.sin(Math.PI*2.2*t));
      o.bodyY=hop*.7;o.sq=hop*.06;o.aLx=-2.9+Math.sin(t*14)*.15;o.aRx=-2.9-Math.sin(t*14)*.15;o.aLz=-.5;o.aRz=.5;o.hdX=-.25;o.lL=-.4*hop;o.lR=.3*hop;}},
    {name:'bow',dur:2.3,ambient:0,fn(t,o){
      let b=Math.sin(clamp(t/2.3,0,1)*Math.PI);if(b<.001)b=0;
      o.upX=.75*Math.min(1,b*1.6);o.aLx=o.aRx=.3*b;o.hdX=.12*b;o.bodyY=-.05*b;}},
    {name:'clap',dur:2.8,ambient:0,fn(t,o){
      const c=.62+.4*Math.max(0,Math.sin(t*13));o.aLx=o.aRx=-1.5;o.aLz=c;o.aRz=-c;o.hdX=.05;o.bodyY=Math.abs(Math.sin(t*6.5))*.05;}}
  ];
  const BY_NAME={};EMOTES.forEach((e,i)=>{if(e)BY_NAME[e.name]=i;});
  const AMBIENT=[];EMOTES.forEach((e,i)=>{if(e&&e.ambient>0)AMBIENT.push([i,e.ambient]);});
  const emoteId=v=>typeof v==='number'?(EMOTES[v]?v:0):(BY_NAME[String(v||'').toLowerCase()]||0);
  const emoteName=id=>EMOTES[id]?EMOTES[id].name:'';

  // ---------- cerveau d'animation ----------
  function createBrain(opts){
    opts=opts||{};
    const rnd=opts.random||Math.random,rand=(a,b)=>a+rnd()*(b-a);
    const b={
      auto:opts.auto!==false,waitMin:opts.waitMin||3.5,waitMax:opts.waitMax||8,
      id:0,seq:0,rseq:null,t:0,dur:0,kill:0,still:0,wait:0,clock:rnd()*100,breath:rnd()*TAU,
      runK:0,turn:0,acc:0,prevH:null,prevHv:0,last:0,pose:zeroPose(),tmp:zeroPose(),
      onStart:null
    };
    b.wait=rand(opts.firstMin||2,opts.firstMax||b.waitMax*.7);
    function start(id){
      b.id=id;b.t=0;b.dur=EMOTES[id].dur;b.kill=0;b.still=0;
      if(typeof b.onStart==='function')try{b.onStart(id);}catch(e){}
    }
    function end(){b.id=0;b.kill=0;b.still=0;b.wait=rand(b.waitMin,b.waitMax);}
    b.play=function(v,force){
      const id=emoteId(v);if(!id)return 0;
      if(b.id===id&&!force)return id;
      b.seq=(b.seq+1)&0xffff;start(id);return id;
    };
    b.cancel=function(){if(b.id)end();};
    // emote d'un autre joueur : on ne rejoue que si le numéro de séquence change (une annulation locale n'est pas relancée)
    b.remote=function(id,seq){
      if(seq===b.rseq)return;
      b.rseq=seq;
      if(id>0&&EMOTES[id]){b.seq=seq;start(id);}
    };
    b.update=function(dt,hv,heading,air,swing,busy){
      dt=Math.max(1e-4,Math.min(.1,dt));
      b.clock+=dt;
      const o=b.pose;FIELDS.forEach(f=>o[f]=0);
      const sf=Math.min(1.45,hv/6.8),moving=sf>.12,A=clamp(air||0,0,1),sw=swing||0;
      // --- mouvement : course, virages, accélération ---
      b.runK+=((hv>8.5&&A<.5?1:0)-b.runK)*K(8,dt);
      const tr=b.prevH===null?0:wrap(heading-b.prevH)/dt;b.prevH=heading;
      b.turn+=(clamp(tr,-9,9)-b.turn)*K(10,dt);
      const ac=(hv-b.prevHv)/dt;b.prevHv=hv;b.acc+=(clamp(ac,-60,60)-b.acc)*K(8,dt);
      const gw=(1-A)*Math.min(1,sf*1.6);                       // poids « en marche »
      if(gw>0){
        o.aLx+=(-sw*.3-.35)*b.runK*gw;o.aRx+=(sw*.3-.35)*b.runK*gw;   // bras qui pompent, plus en avant
        o.lL+=sw*.2*b.runK*gw;o.lR+=-sw*.2*b.runK*gw;                 // foulées plus amples
        o.upY+=clamp(-b.turn*.05,-.32,.32)*gw;o.hdY+=clamp(b.turn*.06,-.4,.4)*gw;   // le buste suit le virage avec retard, la tête le devance
      }
      o.bodyPitch+=clamp(b.acc*.0042,-.09,.11)*(1-A);          // se penche en démarrant, se redresse en freinant
      // --- repos : respiration, transfert d'appui, micro-mouvements de la tête ---
      const iw=busy?0:(1-A)*(1-clamp(sf*1.8,0,1));
      if(iw>0){
        const s=Math.sin(b.clock*.45+b.breath*3);
        o.bodyRoll+=s*.018*iw;o.upZ+=-s*.03*iw;o.lL+=Math.max(0,s)*.07*iw;o.lR+=Math.max(0,-s)*.07*iw;
        o.hdY+=Math.sin(b.clock*.37+b.breath)*.07*iw;o.hdX+=Math.sin(b.clock*.51+b.breath*2)*.03*iw;
        o.upX+=Math.sin(b.clock*1.9+b.breath)*.006*iw;
      }
      // --- gestes ---
      if(b.id){
        if(moving||A>.35||busy)b.kill+=(1-b.kill)*K(12,dt);
        b.t+=dt;
        if(b.kill>.92||b.t>=b.dur)end();
        else{
          const w=Math.min(sst(b.t/.22),sst((b.dur-b.t)/.3))*(1-b.kill),tm=b.tmp;
          FIELDS.forEach(f=>tm[f]=0);EMOTES[b.id].fn(b.t,tm);
          FIELDS.forEach(f=>{o[f]+=tm[f]*w;});
        }
      }else{
        b.kill=0;
        if(!moving&&A<.2&&!busy)b.still+=dt;else b.still=0;
        if(b.auto&&b.still>b.wait&&AMBIENT.length){
          let tot=0;AMBIENT.forEach(a=>{if(a[0]!==b.last)tot+=a[1];});
          let r=rnd()*tot,pick=AMBIENT[0][0];
          for(const a of AMBIENT){if(a[0]===b.last)continue;r-=a[1];if(r<=0){pick=a[0];break;}}
          b.last=pick;b.seq=(b.seq+1)&0xffff;start(pick);
        }
      }
      return o;
    };
    return b;
  }

  // ---------- tampon d'interpolation (positions réseau) ----------
  // Chaque échantillon : {x,y,z,r,vx,vy,vz,f,...} horodaté par l'EXPÉDITEUR (ms). L'écart d'horloge est estimé par le plus petit
  // délai observé (le minimum suit la latence réelle, avec une dérive lente tolérée). On affiche le joueur « un peu dans le passé »
  // (retard adaptatif à la gigue) : on interpole alors entre deux vrais échantillons au lieu de deviner.
  function SnapshotBuffer(){this.s=[];this.base=null;this.jit=0;this.lastRecv=0;this.lastTs=0;}
  SnapshotBuffer.prototype.push=function(ts,smp,now){
    const s=this.s;
    if(s.length&&ts<=s[s.length-1].t)return false;             // paquet en retard ou dupliqué
    const off=now-ts;
    if(this.base===null)this.base=off;
    else{const d=off-this.base;this.base+=d<0?d*.3:d*.0025;}
    if(s.length){const gap=Math.abs((now-this.lastRecv)-(ts-this.lastTs));this.jit+=(Math.min(gap,400)-this.jit)*.1;}
    this.lastRecv=now;this.lastTs=ts;smp.t=ts;s.push(smp);
    while(s.length>2&&(s.length>48||s[s.length-1].t-s[0].t>2500))s.shift();
    return true;
  };
  SnapshotBuffer.prototype.delay=function(){return clamp(90+this.jit*2.2,90,320);};
  SnapshotBuffer.prototype.clear=function(){this.s.length=0;this.base=null;this.jit=0;};
  SnapshotBuffer.prototype.sample=function(now,out){
    const s=this.s;if(!s.length)return false;
    const T=now-this.base-this.delay(),last=s[s.length-1];
    if(T>=last.t){                                              // plus récent que le dernier paquet : extrapolation courte (≤ 0,22 s)
      const dt=Math.min(T-last.t,220)/1000,air=last.f&1;
      Object.assign(out,last);
      out.x=last.x+last.vx*dt;out.z=last.z+last.vz*dt;
      out.y=last.y+(air?last.vy*dt-14*dt*dt:0);
      return true;
    }
    if(T<=s[0].t){Object.assign(out,s[0]);return true;}
    let i=s.length-2;while(i>0&&s[i].t>T)i--;
    const a=s[i],c=s[i+1];let al=(T-a.t)/Math.max(1e-6,c.t-a.t);
    if(Math.hypot(c.x-a.x,c.z-a.z)>12||Math.abs(c.y-a.y)>12)al=0;   // téléportation : on reste sur l'ancien point jusqu'au nouveau
    Object.assign(out,al<.5?a:c);
    out.x=a.x+(c.x-a.x)*al;out.y=a.y+(c.y-a.y)*al;out.z=a.z+(c.z-a.z)*al;
    out.r=a.r+wrap(c.r-a.r)*al;
    out.vx=a.vx+(c.vx-a.vx)*al;out.vy=a.vy+(c.vy-a.vy)*al;out.vz=a.vz+(c.vz-a.vz)*al;
    return true;
  };

  // ---------- tête articulée (même méthode que npc.js) ----------
  function rigHead(n){
    try{
      if(typeof THREE==='undefined'||!n.head||!n.upper||n.headPivot)return;
      n.root.updateMatrixWorld(true);
      const box=new THREE.Box3().setFromObject(n.head);if(box.isEmpty())return;
      const c=new THREE.Vector3((box.min.x+box.max.x)/2,box.min.y+(box.max.y-box.min.y)*.12,(box.min.z+box.max.z)/2);
      n.upper.worldToLocal(c);
      const pivot=new THREE.Group();pivot.rotation.order='YXZ';pivot.position.copy(c);n.upper.add(pivot);pivot.updateMatrixWorld(true);
      [n.head,n.hair,n.helmet].forEach(o=>{if(o)pivot.attach(o);});
      n.headPivot=pivot;
    }catch(e){console.warn('[Anim] tête articulée indisponible :',e);}
  }

  root.CharAnim={createBrain,SnapshotBuffer,rigHead,emoteId,emoteName,FIELDS,ZERO,EMOTES:EMOTES.filter(Boolean).map(e=>e.name),wrap,
    EMOTE_BAR:[['wave','👋','Coucou'],['dance','💃','Danser'],['cheer','🎉','Joie'],['clap','👏','Applaudir'],['bow','🙇','Saluer']]};
})(typeof window!=='undefined'?window:globalThis);
