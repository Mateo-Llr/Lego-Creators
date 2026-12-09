// ==========================================================================
// Système d'argent à la LEGO : des tenons ronds (briques 1×1 rondes) flottent dans le monde,
// code couleur selon la valeur, et le compteur du HUD (au-dessus des cœurs) les additionne.
//   gris argent = 10 · or = 100 · bleu = 1 000 · violet = 10 000
// API : addStuds(n) pour gagner de l'argent, getStuds() pour le lire.
// ==========================================================================
(()=>{
  // Couleurs de plastique LEGO ; les pièces restent mates, sans effet métallique.
  const TIERS=[
    {v:10,    css:'#c8ccd4',hex:0xA5A9B4,rough:.42,w:72},
    {v:100,   css:'#e8b92e',hex:0xE1B22F,rough:.4,w:22},
    {v:1000,  css:'#1e5aa8',hex:0x1E5AA8,rough:.4,w:5.5},
    {v:10000, css:'#a23fd0',hex:0x8A2BC0,rough:.4,w:.5}
  ];
  // Apparition sur toute la zone visible (cf. npc.js) : avant, 14 tenons dans un rayon de 20 autour du joueur, qui réapparaissaient dès qu'on en ramassait,
  // à quelques pas devant lui. Maintenant tirage UNIFORME PAR SURFACE jusqu'à RMAX (densité identique partout, donc moins de tenons par endroit),
  // retrait seulement au-delà de DESPAWN, et jamais d'apparition à l'écran en deçà de NEAR_POP.
  const TARGET=40,RMIN=8,RMAX=170,DESPAWN=215,NEAR_POP=45,PICK=1.3,FLIGHT_DURATION=.28,SFX_VOLUME=.25;

  // ================= Compteur (HUD) =================
  const studsEl=document.getElementById('studs'),iconEl=document.getElementById('studIcon'),countEl=document.getElementById('studCount');
  let total=0,shown=0;
  const MONEY_KEY='brickworld.money.v1';
  try{const saved=Number(localStorage.getItem(MONEY_KEY));if(Number.isFinite(saved)&&saved>=0)total=Math.floor(saved);}catch(e){}
  const nf=new Intl.NumberFormat('fr-FR'),fmt=n=>nf.format(Math.round(n));let lastTxt='0';
  const coinSounds=Array.from({length:6},(_,i)=>new Audio('assets/sounds/coin'+(i+1)+'.WAV'));
  const blueCoinSound=new Audio('assets/sounds/coinblue.WAV');
  const purpleCoinSound=new Audio('assets/sounds/coinpurple.WAV');
  const counterSound=new Audio('assets/sounds/counter1.WAV');
  const blueCounterSound=new Audio('assets/sounds/counterblue.WAV');
  [...coinSounds,blueCoinSound,purpleCoinSound,counterSound,blueCounterSound].forEach(sound=>{sound.preload='auto';});
  function playSound(sound,label){
    const playback=sound.cloneNode();
    playback.volume=SFX_VOLUME;
    playback.play().catch(error=>console.warn('Lecture du son '+label+' impossible :',error));
  }
  function playPickupSound(tier){
    if(tier===2)playSound(blueCoinSound,'coinblue');
    else if(tier===3)playSound(purpleCoinSound,'coinpurple');
    else playSound(coinSounds[Math.floor(Math.random()*coinSounds.length)],'coin');
  }
  function playCounterSound(tier){
    if(tier===2)playSound(blueCounterSound,'counterblue');
    else playSound(counterSound,'counter1');
  }
  function hudTarget(){
    const r=iconEl.getBoundingClientRect(),x=(r.left+r.width/2)/innerWidth*2-1,y=1-(r.top+r.height/2)/innerHeight*2;
    const distance=12,halfHeight=Math.tan(THREE.MathUtils.degToRad(cam.fov/2))*distance;
    const direction=cam.getWorldDirection(new THREE.Vector3());
    const right=new THREE.Vector3(1,0,0).applyQuaternion(cam.quaternion);
    const up=new THREE.Vector3(0,1,0).applyQuaternion(cam.quaternion);
    return cam.position.clone().addScaledVector(direction,distance)
      .addScaledVector(right,x*halfHeight*cam.aspect).addScaledVector(up,y*halfHeight);
  }
  function setIcon(tier){iconEl.style.setProperty('--stud',TIERS[tier].css);iconEl.classList.remove('pop');void iconEl.offsetWidth;iconEl.classList.add('pop');}
  const persistMoney=()=>{try{localStorage.setItem(MONEY_KEY,String(total));}catch(e){console.warn('[Sauvegarde] Argent indisponible :',e);}};
  window.addStuds=(n,tier)=>{total=Math.max(0,total+(n|0));persistMoney();if(tier!==undefined)setIcon(tier);};
  window.getStuds=()=>total;
  window.spendStuds=n=>{const amount=Math.max(0,Math.min(total,n|0));total-=amount;persistMoney();return amount;};
  iconEl.style.setProperty('--stud',TIERS[0].css);
  countEl.textContent=fmt(total);

  // ================= Tenons dans le monde =================
  // Plaque ronde LEGO 1×1 (part 6141), aux cotes réelles :
  // Ø 8 mm, hauteur 3,2 mm (P), tenon Ø 4,8 mm × 1,7 mm (SR, SH), dessous creux.
  // MM, P, SR et SH viennent de core.js : la pièce a exactement l'échelle des briques du jeu.
  function roundPlate1x1(){
    const ro=4*MM,ri=ro-1.2*MM,roof=P-1*MM,bevel=.02;
    const profile=[
      new THREE.Vector2(0,roof),new THREE.Vector2(ri,roof),new THREE.Vector2(ri,0),
      new THREE.Vector2(ro-bevel,0),new THREE.Vector2(ro,bevel),new THREE.Vector2(ro,.06),
      new THREE.Vector2(ro-.025,.08),new THREE.Vector2(ro-.025,P-bevel),
      new THREE.Vector2(ro,P),
      new THREE.Vector2(SR,P),new THREE.Vector2(SR,P+SH-bevel),
      new THREE.Vector2(SR-bevel,P+SH),new THREE.Vector2(.23,P+SH),
      new THREE.Vector2(.2,P+SH-.025),new THREE.Vector2(0,P+SH-.025),
      new THREE.Vector2(0,roof)
    ];
    const g=new THREE.LatheGeometry(profile,40);
    g.translate(0,-(P+SH)/2,0);                       // centrée pour tourner et flotter autour de son milieu
    return g;
  }
  const coinGeo=roundPlate1x1();
  // Forme : la vraie tuile LDraw 15570 (tiles.js). L'ancien modèle généré ne sert plus que de repli si le fichier est introuvable.
  // Matière : METALLIC=true → encre métallique de la tuile (même couleur que l'icône du HUD) ; false → plastique mat d'origine.
  const METALLIC=true;
  const plain=TIERS.map(t=>new THREE.MeshStandardMaterial({color:t.hex,roughness:t.rough}));
  const tierMat=i=>METALLIC&&window.BrickTile?BrickTile.material(TIERS[i].css):plain[i];
  let tileState=window.BrickTile?'wait':'fail';   // aucune pièce n'apparaît tant que la tuile charge : jamais le mauvais modèle à l'écran
  if(window.BrickTile)BrickTile.ready().then(()=>{tileState='ok';},()=>{tileState='fail';});
  const items=[];let t=0,spawnT=0;
  const pickTier=()=>{const sum=TIERS.reduce((a,x)=>a+x.w,0);let r=Math.random()*sum;for(let i=0;i<TIERS.length;i++){r-=TIERS[i].w;if(r<=0)return i;}return 0;};

  // Butin : chaque tenon jaillit de l'entité (avec un léger décalage entre deux pièces), rebondit sur le sol puis se pose
  // et se met à flotter comme les autres. Un délai de ramassage évite de les rattraper aussitôt (et plus longtemps pour
  // celui qui vient de mourir : opts.owner==='player').
  const GRAV=36,BOUNCE=.5,PLAYER_LOCK=2.8,DROP_LOCK=.55;
  function launchCoin(x,y,z,tier,opts,index){
    const tile=tileState==='ok',coin=new THREE.Mesh(tile?BrickTile.geometry:coinGeo,tierMat(tier)),m=new THREE.Group(),
      h=(tile?BrickTile.size.x/2:4*MM)+.1,ang=Math.random()*6.283,sp=2.4+Math.random()*4.4,py=y+1.5;
    coin.castShadow=true;coin.receiveShadow=true;coin.rotation.x=Math.PI/2;m.add(coin);
    m.position.set(x,py,z);m.rotation.y=Math.random()*6.283;m.visible=false;scene.add(m);
    items.push({m,coin,tier,y:py,h,ph:Math.random()*6.283,drop:true,px:x,py,pz:z,
      vx:Math.cos(ang)*sp,vy:6+Math.random()*5.5,vz:Math.sin(ang)*sp,spin:12+Math.random()*8,wob:Math.random()*6.283,
      wait:Math.min(.7,index*.045+Math.random()*.07),lock:opts.lock!==undefined?opts.lock:(opts.owner==='player'?PLAYER_LOCK:DROP_LOCK),
      blinkOwner:opts.owner==='player'});
  }
  window.spawnStudDrop=(x,y,z,amount,opts)=>{
    opts=opts||{};let left=Math.max(0,Math.min(2000,Math.floor(amount/10)*10)),n=0;
    [1000,100,10].forEach((v,i)=>{while(left>=v){launchCoin(x,y,z,2-i,opts,n++);left-=v;}});
  };
  function stepDrop(it,dt){
    it.vy-=GRAV*dt;
    const nx=it.px+it.vx*dt,nz=it.pz+it.vz*dt,inside=blocked(it.px,it.py,it.pz);
    if(inside||!blocked(nx,it.py,it.pz))it.px=nx;else it.vx*=-.35;      // rebondit contre les murs
    if(inside||!blocked(it.px,it.py,nz))it.pz=nz;else it.vz*=-.35;
    const prev=it.py;it.py+=it.vy*dt;
    const g=ground(it.px,Math.max(prev,it.py),it.pz);
    if(typeof g!=='number'||!isFinite(g)||it.py<pl.y-45)return false;   // tombé dans le vide
    if(it.vy<=0&&it.py<=g+it.h){
      const impact=-it.vy;it.py=g+it.h;
      if(impact>2.6){it.vy=impact*BOUNCE;it.vx*=.72;it.vz*=.72;it.spin=14;}   // rebond de plus en plus bas
      else{it.drop=false;it.y=it.py;it.ph=-t*3;it.vx=it.vy=it.vz=0;}           // posé : il flotte désormais normalement
    }
    it.m.position.set(it.px,it.py,it.pz);
    it.spin+=(3.2-it.spin)*Math.min(1,dt*1.6);
    it.m.rotation.y+=dt*it.spin;
    it.m.rotation.x=Math.sin(t*17+it.wob)*.4*Math.min(1,Math.abs(it.vy)/6+.25);   // petit tournoiement en l'air
    return true;
  }
  const _p=typeof THREE!=='undefined'?new THREE.Vector3():null;
  const onScreen=(x,y,z)=>{if(!_p||typeof cam==='undefined')return false;_p.set(x,y,z).project(cam);return _p.z<1&&Math.abs(_p.x)<1.15&&Math.abs(_p.y)<1.15;};
  // Terre ferme (pas d'eau) : près du joueur on exige en plus une surface qu'il peut atteindre ; au loin le relief varie de plusieurs niveaux,
  // ce filtre aurait rejeté presque tous les points, et le tenon est ramassable quand on s'en approche.
  function landHeight(x,z){   // hauteur du relief si c'est de la terre ferme (aucune case d'eau voisine), sinon null
    if(typeof cellL!=='function'||typeof HALF==='undefined')return pl.y+STEP+.01;
    const ix=Math.floor(x+HALF),iz=Math.floor(z+HALF),L=cellL(ix,iz);
    if(L<1||cellL(ix+1,iz)<1||cellL(ix-1,iz)<1||cellL(ix,iz+1)<1||cellL(ix,iz-1)<1)return null;
    return L*P+.01;
  }
  function trySpawn(){
    // Distance tirée par SURFACE : tirer r uniformément entassait les tenons près du joueur (densité ∝ 1/r).
    const a=Math.random()*6.283,r=Math.sqrt(RMIN*RMIN+Math.random()*(RMAX*RMAX-RMIN*RMIN)),x=pl.x+Math.cos(a)*r,z=pl.z+Math.sin(a)*r;
    const y0=landHeight(x,z);if(y0===null)return false;                               // pas dans l'eau
    const g=ground(x,r<30?pl.y+STEP+.01:y0,z);                                         // loin : on part du relief du point, pas de la hauteur du joueur
    if(typeof g!=='number'||!isFinite(g))return false;
    if(r<30&&(g>pl.y+STEP*2.5||g<pl.y-6))return false;                                 // près : surface atteignable seulement
    if(blocked(x,g+.1,z))return false;                                                 // pas dans une brique
    if(r<NEAR_POP&&onScreen(x,g+1,z))return false;                                     // jamais un tenon qui surgit sous les yeux du joueur
    const tier=pickTier(),m=new THREE.Group(),tile=tileState==='ok',
          coin=new THREE.Mesh(tile?BrickTile.geometry:coinGeo,tierMat(tier)),y=g+(tile?BrickTile.size.x/2:4*MM)+.1;   // pièce debout : hauteur = diamètre
    coin.castShadow=true;coin.receiveShadow=true;coin.rotation.x=Math.PI/2;
    m.add(coin);m.position.set(x,y,z);m.rotation.y=Math.random()*6.283;scene.add(m);
    items.push({m,coin,tier,y,ph:Math.random()*6.283});
    return true;
  }
  function remove(i){
    const it=items[i];
    scene.remove(it.m);
    if(it.flightMaterial)it.flightMaterial.dispose();
    items.splice(i,1);
  }

  window.moneyUpdate=function(dt){
    if(typeof pl==='undefined'||typeof ground!=='function'||typeof blocked!=='function')return;
    t+=dt;
    spawnT-=dt;
    if(spawnT<=0&&items.length<TARGET&&tileState!=='wait'){
      spawnT=items.length<TARGET*.6?.04:.12;   // zone vaste : remplissage rapide au début, puis au goutte-à-goutte
      try{for(let k=0;k<6;k++)if(trySpawn())break;}catch(e){}   // au loin beaucoup de points tombent dans l'eau ou un mur : plusieurs essais par tour
    }
    for(let i=items.length-1;i>=0;i--){
      const it=items[i],m=it.m;
      if(it.flight!==undefined){
        it.flight+=dt;
        const progress=Math.min(1,it.flight/FLIGHT_DURATION),ease=progress*progress*(3-2*progress);
        m.position.copy(it.start).lerp(hudTarget(),ease);
        m.position.addScaledVector(cam.up,Math.sin(progress*Math.PI)*2);
        m.rotation.y+=dt*18;
        m.scale.copy(it.startScale).multiplyScalar(Math.max(.01,1-ease*.8));
        if(progress>=1){
          addStuds(TIERS[it.tier].v,it.tier);
          playCounterSound(it.tier);
          remove(i);
        }
        continue;
      }
      if(it.wait>0){it.wait-=dt;if(it.wait<=0){m.visible=true;m.position.set(it.px,it.py,it.pz);}continue;}   // décalage entre deux pièces du butin
      if(it.lock>0)it.lock-=dt;
      if(it.drop){if(!stepDrop(it,dt)){remove(i);continue;}}
      else{m.rotation.y+=dt*3.2;m.position.y=it.y+Math.sin(t*3+it.ph)*.08;m.rotation.x*=Math.exp(-10*dt);}
      if(it.blinkOwner&&it.lock>0)m.visible=it.lock>.9||Math.floor(t*16)%2===0;else m.visible=true;   // clignote juste avant de redevenir ramassable
      const dx=m.position.x-pl.x,dz=m.position.z-pl.z,d2=dx*dx+dz*dz;
      if(d2>DESPAWN*DESPAWN){remove(i);continue;}
      if(!(it.lock>0)&&d2<PICK*PICK&&Math.abs((it.drop?it.py:it.y)-(pl.y+1))<2.8){
        it.flight=0;it.start=m.position.clone();it.startScale=m.scale.clone();
        playPickupSound(it.tier);
        it.flightMaterial=it.coin.material.clone();
        it.coin.material=it.flightMaterial;it.flightMaterial.depthTest=false;it.flightMaterial.depthWrite=false;
        it.coin.renderOrder=1000;it.coin.castShadow=false;it.coin.receiveShadow=false;
      }
    }
    // le chiffre « roule » vers le total, comme dans les jeux
    if(shown!==total){
      const diff=total-shown;shown+=Math.abs(diff)<1?diff:diff*Math.min(1,dt*9);
      if(Math.abs(total-shown)<.5)shown=total;
      const txt=fmt(shown);if(txt!==lastTxt){lastTxt=txt;countEl.textContent=txt;}
    }
  };
})();