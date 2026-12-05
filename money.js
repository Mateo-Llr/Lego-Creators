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
  const TARGET=14,RMIN=4,RMAX=20,DESPAWN=46,PICK=1.3,FLIGHT_DURATION=.28,SFX_VOLUME=.25;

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

  function spawnAt(x,z,tier){
    const g=ground(x,pl.y+STEP+.01,z);if(typeof g!=='number'||!isFinite(g))return;
    const m=new THREE.Group(),tile=tileState==='ok',coin=new THREE.Mesh(tile?BrickTile.geometry:coinGeo,tierMat(tier)),y=g+(tile?BrickTile.size.x/2:4*MM)+.1;
    coin.castShadow=true;coin.receiveShadow=true;coin.rotation.x=Math.PI/2;m.add(coin);m.position.set(x,y,z);m.rotation.y=Math.random()*6.283;scene.add(m);items.push({m,coin,tier,y,ph:Math.random()*6.283});
  }
  window.spawnStudDrop=(x,y,z,amount)=>{
    let left=Math.max(0,Math.min(2000,Math.floor(amount/10)*10));const tiers=[1000,100,10];
    tiers.forEach((v,i)=>{while(left>=v){
      // Dispersion radiale : les tenons forment un vrai petit champ de butin
      // autour de la figurine, au lieu de se superposer au même endroit.
      const angle=Math.random()*Math.PI*2,radius=.75+Math.random()*3.1;
      const dropX=x+Math.cos(angle)*radius,dropZ=z+Math.sin(angle)*radius;
      spawnAt(dropX,dropZ,2-i);left-=v;
    }});
  };
  function trySpawn(){
    const a=Math.random()*6.283,r=RMIN+Math.random()*(RMAX-RMIN),x=pl.x+Math.cos(a)*r,z=pl.z+Math.sin(a)*r;
    const g=ground(x,pl.y+STEP+.01,z);
    if(typeof g!=='number'||!isFinite(g)||g>pl.y+STEP*2.5||g<pl.y-6)return;            // surface atteignable seulement
    if(blocked(x,g+.1,z))return;                                                       // pas dans une brique
    const tier=pickTier(),m=new THREE.Group(),tile=tileState==='ok',
          coin=new THREE.Mesh(tile?BrickTile.geometry:coinGeo,tierMat(tier)),y=g+(tile?BrickTile.size.x/2:4*MM)+.1;   // pièce debout : hauteur = diamètre
    coin.castShadow=true;coin.receiveShadow=true;coin.rotation.x=Math.PI/2;
    m.add(coin);m.position.set(x,y,z);m.rotation.y=Math.random()*6.283;scene.add(m);
    items.push({m,coin,tier,y,ph:Math.random()*6.283});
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
    if(spawnT<=0&&items.length<TARGET&&tileState!=='wait'){spawnT=.12;try{trySpawn();}catch(e){}}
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
      const dx=m.position.x-pl.x,dz=m.position.z-pl.z,d2=dx*dx+dz*dz;
      if(d2>DESPAWN*DESPAWN){remove(i);continue;}
      m.rotation.y+=dt*3.2;m.position.y=it.y+Math.sin(t*3+it.ph)*.08;
      if(d2<PICK*PICK&&Math.abs(it.y-(pl.y+1))<2.8){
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