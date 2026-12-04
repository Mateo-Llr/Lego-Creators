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
  const TARGET=14,RMIN=4,RMAX=20,DESPAWN=46,PICK=1.3;

  // ================= Compteur (HUD) =================
  const studsEl=document.getElementById('studs'),iconEl=document.getElementById('studIcon'),countEl=document.getElementById('studCount');
  let total=0,shown=0;
  const fmt=n=>Math.round(n).toLocaleString('fr-FR');
  function setIcon(tier){iconEl.style.setProperty('--stud',TIERS[tier].css);iconEl.classList.remove('pop');void iconEl.offsetWidth;iconEl.classList.add('pop');}
  window.addStuds=(n,tier)=>{total=Math.max(0,total+(n|0));if(tier!==undefined)setIcon(tier);};
  window.getStuds=()=>total;
  iconEl.style.setProperty('--stud',TIERS[0].css);
  countEl.textContent='0';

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

  function trySpawn(){
    const a=Math.random()*6.283,r=RMIN+Math.random()*(RMAX-RMIN),x=pl.x+Math.cos(a)*r,z=pl.z+Math.sin(a)*r;
    const g=ground(x,pl.y+STEP+.01,z);
    if(typeof g!=='number'||!isFinite(g)||g>pl.y+STEP*2.5||g<pl.y-6)return;            // surface atteignable seulement
    if(blocked(x,g+.1,z))return;                                                       // pas dans une brique
    const tier=pickTier(),m=new THREE.Group(),tile=tileState==='ok',
          coin=new THREE.Mesh(tile?BrickTile.geometry:coinGeo,tierMat(tier)),y=g+(tile?BrickTile.size.x/2:4*MM)+.1;   // pièce debout : hauteur = diamètre
    coin.castShadow=true;coin.receiveShadow=true;coin.rotation.x=Math.PI/2;
    m.add(coin);m.position.set(x,y,z);m.rotation.y=Math.random()*6.283;scene.add(m);
    items.push({m,coin,tier,y,ph:Math.random()*6.283,life:-1});
  }
  function remove(i){scene.remove(items[i].m);items.splice(i,1);}

  window.moneyUpdate=function(dt){
    if(typeof pl==='undefined'||typeof ground!=='function'||typeof blocked!=='function')return;
    t+=dt;
    spawnT-=dt;
    if(spawnT<=0&&items.length<TARGET&&tileState!=='wait'){spawnT=.12;try{trySpawn();}catch(e){}}
    for(let i=items.length-1;i>=0;i--){
      const it=items[i],m=it.m;
      if(it.life>=0){                                                                  // animation de ramassage
        it.life-=dt;m.position.y+=dt*7;m.rotation.y+=dt*18;m.scale.setScalar(Math.max(.001,it.life/.25));
        if(it.life<=0)remove(i);continue;
      }
      const dx=m.position.x-pl.x,dz=m.position.z-pl.z,d2=dx*dx+dz*dz;
      if(d2>DESPAWN*DESPAWN){remove(i);continue;}
      m.rotation.y+=dt*3.2;m.position.y=it.y+Math.sin(t*3+it.ph)*.08;
      if(d2<PICK*PICK&&Math.abs(it.y-(pl.y+1))<2.8){it.life=.25;addStuds(TIERS[it.tier].v,it.tier);}
    }
    // le chiffre « roule » vers le total, comme dans les jeux
    if(shown!==total){
      const diff=total-shown;shown+=Math.abs(diff)<1?diff:diff*Math.min(1,dt*9);
      if(Math.abs(total-shown)<.5)shown=total;
      countEl.textContent=fmt(shown);
    }
  };
})();