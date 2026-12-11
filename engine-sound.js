// Bruit de moteur procédural pour Brick World. Un seul fichier, aucune dépendance.
//
// Principe : le régime moteur n'est PAS simulé à part, il est déduit de la vitesse réelle des roues motrices à travers une
// boîte automatique virtuelle dont les rapports sont calés sur la vitesse de pointe du véhicule (state.spec.topSpeed). Le son
// suit donc exactement la voiture : mêmes accélérations, mêmes patinages (roues qui patinent = régime qui s'envole), mêmes
// décélérations. La taille du véhicule (volume) choisit l'architecture (3 cyl. → V12), la plage de régime et la longueur de
// l'échappement : une petite voiture est aiguë et vive, un gros engin est grave et lent.
//
// Synthèse (AudioWorklet, repli ScriptProcessor) : une impulsion de combustion par cylindre à chaque fois que le vilebrequin
// passe son angle d'allumage → tuyau d'échappement (peigne à retour filtré, un par rangée de cylindres) → silencieux (passe-bas
// qui s'ouvre avec le régime et la charge) → bruit d'admission → saturation douce.
//
// API : start({spec}) à l'entrée dans le véhicule, update(dt,état) à chaque image, stop() à la sortie.
(()=>{
  'use strict';
  if(window.EngineSound)return;

  const clamp=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0));

  // ---------------------------------------------------------------------------------------------------------------------
  // DSP : doit rester autonome (aucune variable extérieure) car la fonction est recopiée telle quelle dans le worklet.
  // ---------------------------------------------------------------------------------------------------------------------
  function createDsp(sr){
    const MASK=2047;
    let C=null,rpm=0,load=0,vol=0,ph=0,pop=0,seed=2463534242|0,wp=0,tauInv=.03,z1=0,z2=0,hx=0,hy=0,sl=0,sb=0,u1=0,u2=0;
    const T={rpm:0,load:0,vol:0},buf=[new Float32Array(2048),new Float32Array(2048)],dly=[8,8],lpb=[0,0],last=[],jit=[];
    const kr=1-Math.exp(-1/(sr*.02)),kl=1-Math.exp(-1/(sr*.07)),kv=1-Math.exp(-1/(sr*.06));
    const rnd=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)/4294967296;};
    return{
      msg(m){
        if(m.cfg){
          C=m.cfg;buf[0].fill(0);buf[1].fill(0);lpb[0]=lpb[1]=0;
          dly[0]=Math.max(8,Math.round(C.pipe*sr/1000));dly[1]=Math.max(8,Math.round(C.pipe*1.07*sr/1000));
          for(let i=0;i<C.fire.length;i++){last[i]=0;jit[i]=1;}
        }
        if(m.rpm!==undefined)T.rpm=m.rpm;
        if(m.load!==undefined)T.load=m.load;
        if(m.vol!==undefined)T.vol=m.vol;
        if(m.pop)pop=Math.max(pop,m.pop);
      },
      render(out){
        const n=out.length;
        if(!C||(vol<1e-4&&T.vol===0)){out.fill(0);return;}
        const fire=C.fire,bank=C.bank,nc=fire.length,two=C.two;
        // coefficients recalculés une fois par bloc
        const rn=Math.min(1.1,Math.max(0,(rpm-C.idle)/(C.red-C.idle))),lo=Math.min(1,Math.max(0,load));
        tauInv=1/(C.tau*(1.3-.5*lo));                                   // pulse plus sèche quand le moteur est chargé
        const fc=Math.min(sr*.3,(400+2300*rn)*(.45+.55*lo)*C.bright);   // silencieux
        const w=6.283185307*fc/sr,cs=Math.cos(w),al=Math.sin(w)/1.4,a0=1+al;
        const b0=(1-cs)/2/a0,b1=(1-cs)/a0,a1=-2*cs/a0,a2=(1-al)/a0;
        const sf=2*Math.sin(3.14159265*Math.min(.2*sr,250+1000*rn)/sr);  // bande du bruit d'admission
        const intake=C.intake*(.05+Math.pow(lo,1.3)*rn*rn);
        const amp=C.level*(1+.15*rn)*(.45+.55*lo),grit=.03+.05*lo;
        for(let i=0;i<n;i++){
          rpm+=(T.rpm-rpm)*kr;load+=(T.load-load)*kl;vol+=(T.vol-vol)*kv;
          ph+=rpm*6/sr;if(ph>=720)ph-=720;                              // 720° = un cycle 4 temps complet
          // chaque cylindre : impulsion lisse (x·e^(1-x)) qui démarre à son angle d'allumage
          let e0=0,e1=0;
          for(let k=0;k<nc;k++){
            let a=ph-fire[k];if(a<0)a+=720;
            if(a<last[k])jit[k]=1+(rnd()-.5)*2*C.rough;                 // chaque explosion est un peu différente
            last[k]=a;
            const x=a*tauInv;
            if(x<14){const v=jit[k]*x*Math.exp(1-x);if(bank[k])e1+=v;else e0+=v;}
          }
          const nz=rnd()*2-1;
          const g=1+grit*nz;                                            // grain de la combustion
          // échappement : chaque rangée a son tuyau (peigne avec filtre passe-bas dans la boucle)
          lpb[0]+=.4*(buf[0][(wp-dly[0])&MASK]-lpb[0]);
          const y0=e0*g+C.fb*lpb[0];buf[0][wp]=y0;
          let s=y0;
          if(two){
            lpb[1]+=.4*(buf[1][(wp-dly[1])&MASK]-lpb[1]);
            const q=e1*g+C.fb*lpb[1];buf[1][wp]=q;s+=q;
          }
          wp=(wp+1)&MASK;
          s+=nz*pop*2;pop*=.9993;                                       // pétarade
          const y1=b0*s+z1;z1=b1*s-a1*y1+z2;z2=b0*s-a2*y1;                // silencieux : 2 passe-bas biquad en série (24 dB/oct)
          const y=b0*y1+u1;u1=b1*y1-a1*y+u2;u2=b0*y1-a2*y;
          const h=y-hx+.996*hy;hx=y;hy=h;                               // retire la composante continue
          sl+=sf*sb;const sh=(rnd()*2-1)-sl-.9*sb;sb+=sf*sh;            // admission : bruit passe-bande
          const o=Math.tanh((h*amp+sb*intake)*C.drive)*vol;
          out[i]=o;
        }
      }
    };
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // Architectures moteur : angles d'allumage sur 720° de vilebrequin, rangée de chaque cylindre, régime de ralenti / limiteur
  // pour un véhicule « moyen », longueur d'échappement relative, irrégularité de combustion, brillance et gain de normalisation (lv).
  // ---------------------------------------------------------------------------------------------------------------------
  const even=(n,banks)=>({fire:Array.from({length:n},(_,i)=>i*720/n),bank:Array.from({length:n},(_,i)=>banks?i%2:0)});
  const ENGINES={
    i3:  {...even(3),            idle:850, red:6800,tau:56,pipe:.9, rough:.035,lv:1.1,bright:1.0},
    i4:  {...even(4),            idle:800, red:6800,tau:52,pipe:1.0,rough:.025,lv:1.2,bright:1.0},
    i6:  {...even(6),            idle:780, red:6600,tau:42,pipe:1.3,rough:.02,lv:1.8,bright:1.05},
    v6:  {...even(6,true),       idle:800, red:6800,tau:42,pipe:1.1,rough:.025,lv:1.7,bright:1.05},
    // V8 « cross-plane » : les rangées s'allument dans l'ordre G D D G D G G D → le fameux ronronnement irrégulier
    v8:  {fire:[0,90,180,270,360,450,540,630],bank:[0,1,1,0,1,0,0,1],idle:700,red:6400,tau:46,pipe:1.15,rough:.05,lv:1.6,bright:.95},
    v12: {...even(12,true),      idle:850, red:8200,tau:34,pipe:1.4, rough:.02,lv:2.8,bright:1.15}
  };

  // Profil complet d'un véhicule : moteur + boîte, déduits de ses dimensions et de sa vitesse de pointe.
  function makeProfile(info){
    info=info||{};
    const spec=info.spec||{},V=Number(spec.shape&&spec.shape.V)>0?Number(spec.shape.V):60,top=Number(spec.topSpeed)>0?Number(spec.topSpeed):30;
    const s=clamp(Math.log(V/18)/Math.log(170/18),0,1);   // 0 = tout petit, 1 = gros engin
    const sp=clamp((top-22)/28,0,1);                      // 0 = lent, 1 = très rapide
    let id=typeof info.engine==='string'&&ENGINES[info.engine]?info.engine:null;
    if(!id)id=s<.16?'i3':s<.38?'i4':s<.6?(sp>.45?'v6':'i6'):(sp>.85&&s<.85?'v12':'v8');
    const E=ENGINES[id];
    // Les gros engins tournent moins vite (grave), les petits plus haut.
    // Le régime maxi dépend du caractère sportif (vitesse de pointe), pas de la petitesse : une petite voiture lente reste
    // un moteur sage (~5 000 tr/min) ; les gros engins tournent plus bas encore.
    const red=clamp(E.red*(.76+.28*sp)*(1.04-.28*s),3500,9500),idle=clamp(E.idle*(1.05-.2*s),500,1100);
    // Boîte : 3 ou 4 rapports en progression géométrique (les véhicules accélèrent fort : plus de rapports serait frénétique).
    // Le dernier atteint ~92 % du régime maxi à la vitesse de pointe, ce qui laisse de la marge avant le limiteur.
    const N=Math.round(clamp(1.5+top/20,3,4)),vMax=top*1.08,r=Math.pow(.3,1/(N-1));
    const gears=Array.from({length:N},(_,g)=>vMax*Math.pow(r,N-1-g));
    return{
      id,idle,red,gears,N,sp,vRev:Math.max(4,Number(spec.topReverse)||10)*1.1,pops:sp>.3,
      cfg:{fire:E.fire,bank:E.bank,two:E.bank.includes(1)?1:0,idle,red,
        tau:E.tau*(.9+.4*s),pipe:(6+6*s)*E.pipe,fb:.4,rough:E.rough,bright:E.bright*(.8+.25*s+.2*sp),
        level:.55/Math.sqrt(E.fire.length)*E.lv,drive:1.1,intake:.025+.03*s}
    };
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // Audio : contexte, worklet (ou repli), volume
  // ---------------------------------------------------------------------------------------------------------------------
  const PREFS_KEY='brickworld.engineSound';
  const prefs=(()=>{try{return Object.assign({volume:.6,muted:false},JSON.parse(localStorage.getItem(PREFS_KEY)||'{}'));}catch(_){return{volume:.6,muted:false};}})();
  const savePrefs=()=>{try{localStorage.setItem(PREFS_KEY,JSON.stringify(prefs));}catch(_){}};

  let ctx=null,master=null,send=null,ready=null,P=null,running=false,wantsRun=false;
  const level=()=>prefs.muted?0:clamp(prefs.volume,0,1);
  const applyVolume=()=>{if(master&&running)master.gain.setTargetAtTime(level(),ctx.currentTime,.03);};

  function init(){
    if(ready)return ready;
    ready=(async()=>{
      ctx=new(window.AudioContext||window.webkitAudioContext)({latencyHint:'interactive'});
      master=ctx.createGain();master.gain.value=0;master.connect(ctx.destination);
      let node=null;
      if(ctx.audioWorklet&&window.AudioWorkletNode){
        try{
          const src=`${createDsp}\nregisterProcessor('brick-engine',class extends AudioWorkletProcessor{constructor(){super();this.d=createDsp(sampleRate);this.port.onmessage=e=>this.d.msg(e.data);}process(_,o){const c=o[0]&&o[0][0];if(c)this.d.render(c);return true;}});`;
          const url=URL.createObjectURL(new Blob([src],{type:'application/javascript'}));
          await ctx.audioWorklet.addModule(url);URL.revokeObjectURL(url);
          node=new AudioWorkletNode(ctx,'brick-engine',{numberOfInputs:0,outputChannelCount:[1]});
          send=m=>node.port.postMessage(m);
        }catch(_){node=null;}
      }
      if(!node){   // repli : même DSP sur le thread principal
        const d=createDsp(ctx.sampleRate);
        node=ctx.createScriptProcessor(1024,0,1);
        node.onaudioprocess=e=>d.render(e.outputBuffer.getChannelData(0));
        send=m=>d.msg(m);
      }
      node.connect(master);
    })();
    ready.catch(()=>{ready=null;});
    return ready;
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // Commande : régime = vitesse des roues motrices × rapport engagé
  // ---------------------------------------------------------------------------------------------------------------------
  let rpm=0,gear=0,shiftT=0,cut=0,thrPrev=0,popN=0;

  async function start(info){
    wantsRun=true;
    P=makeProfile(info);
    try{await init();await ctx.resume();}catch(err){console.warn('[EngineSound] audio indisponible :',err);return;}
    if(!wantsRun)return;
    rpm=P.idle*.35;gear=0;shiftT=0;cut=0;thrPrev=0;popN=0;   // le moteur démarre et monte au ralenti
    send({cfg:P.cfg,rpm,load:0,vol:1});
    running=true;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(level(),ctx.currentTime,.04);
  }

  function update(dt,s){
    if(!running||!P)return;
    s=s||{};dt=clamp(dt,0,.1);
    const pedal=Number(s.pedal)||0,vf=Number(s.vf)||0,hand=!!s.handbrake,grounded=(Number(s.grounded)||0)>0;
    const vw=Math.max(0,Number(s.driveSpeed)||0);            // vitesse des roues motrices au contact du sol (patinage compris)
    const rev=vf<-1.2||(pedal<0&&!s.braking);                // marche arrière
    const rawThr=s.braking?0:Math.abs(pedal);
    let thr=rawThr;
    if(cut>0){cut-=dt;thr=0;}

    // Boîte automatique virtuelle
    const gearRpm=()=>P.red*vw/(rev?P.vRev:P.gears[gear])*(rev?.7:1);
    shiftT=Math.max(0,shiftT-dt);
    let rg=gearRpm();
    if(!rev&&!hand&&grounded&&shiftT<=0){
      if(gear<P.N-1&&((rawThr>0&&rg>P.red*(.78+.12*P.sp))||rg>P.red*.97)){gear++;shiftT=.16;if(P.pops&&rawThr>0&&Math.random()<.5)popN++;}
      else if(gear>0&&rg<P.red*(rawThr>0?.42:.3)){gear--;shiftT=.1;}
      rg=gearRpm();
    }

    // Régime visé
    const span=P.red-P.idle,coupled=!hand&&grounded;
    let target,rate;
    if(coupled){
      // embrayé : le moteur suit les roues ; à basse vitesse en 1re / marche arrière, l'embrayage patine (régime de décollage)
      target=Math.max(rg,P.idle+((gear===0||rev)?thr*(.3+.15*P.sp)*span:0));
      rate=shiftT>0?9:26;
    }else{
      // débrayé (frein à main) ou en l'air : le moteur monte librement avec l'accélérateur
      target=P.idle+thr*span*.98;
      rate=target>rpm?3.5+9*thr:2.6;
    }
    rpm+=(target-rpm)*(1-Math.exp(-rate*dt));
    rpm=clamp(rpm,P.idle*.9,P.red*1.03);
    if(rawThr>0&&rpm>P.red*.985)cut=.06;                     // limiteur de régime

    // Pétarades quand on lâche l'accélérateur à haut régime (véhicules sportifs)
    if(P.pops){
      if(thrPrev>.5&&rawThr===0&&rpm>P.red*.55)popN+=2+Math.floor(Math.random()*3);
      if(popN>0&&Math.random()<dt*14){popN--;send({pop:.5+Math.random()*.5});}
    }
    thrPrev=rawThr;

    send({rpm,load:shiftT>0?.08:thr});
  }

  function stop(){
    wantsRun=false;
    if(!running)return;
    running=false;
    try{
      send({rpm:0,load:0,vol:0});                             // le moteur cale
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(0,ctx.currentTime,.07);
      setTimeout(()=>{if(!wantsRun&&ctx)ctx.suspend().catch(()=>{});},500);
    }catch(_){}
  }

  window.EngineSound={
    start,update,stop,
    setVolume(v){prefs.volume=clamp(v,0,1);savePrefs();applyVolume();},
    getVolume:()=>clamp(prefs.volume,0,1),
    setMuted(m){prefs.muted=!!m;savePrefs();applyVolume();},
    isMuted:()=>!!prefs.muted,
    isRunning:()=>running,
    supported:!!(window.AudioContext||window.webkitAudioContext),
    getState:()=>P?{engine:P.id,rpm,gear:gear+1,gears:P.N,idle:P.idle,redline:P.red}:null
  };
})();
