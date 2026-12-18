// ==========================================================================
// Interactions avec E : un seul point d'entrée pour tout ce qu'on peut « utiliser » dans le monde.
//
// Avant : E ne servait qu'à monter dans un véhicule. Maintenant, E regarde TOUT ce qui est utilisable à portée (portes, véhicule, et
// ce qu'on enregistrera plus tard : coffre, levier…), choisit la meilleure interaction et l'exécute.
//   • Priorité : une porte à portée passe avant un véhicule. On ne monte dans un véhicule que si aucune autre interaction n'est possible.
//   • En conduite, E redescend (inchangé : c'est vehicle.js qui s'en occupe).
//
// ── Portes ───────────────────────────────────────────────────────────────────────────────────────────────────────
//   Une pièce est une porte si sa fiche (part-traits.js) porte le trait « door » : 4181 / 4182 (vantaux de train 1 x 4 x 5).
//   E à côté d'elle l'ouvre ; E de nouveau (à côté) la referme. Elle pivote autour de sa charnière, du côté LIBRE :
//     1. on essaie les deux sens ; un sens est bloqué par tout ce que le vantail heurterait en tournant : autres pièces posées, briques
//        du monde, relief, et le joueur lui-même (jamais de porte qui traverse quelqu'un) ;
//     2. on retient le sens qui s'ouvre le plus ; à égalité, celui qui s'écarte du joueur (on pousse la porte, on ne la reçoit pas) ;
//     3. si la porte ne peut pas s'ouvrir d'au moins MIN_OPEN, elle reste fermée et un message l'explique ;
//        si elle ne peut s'ouvrir que partiellement (mur à 60°), elle s'ouvre jusque-là.
//     Deux vantaux côte à côte (4181 + 4182) à portée s'ouvrent ensemble, chacun vers son côté libre.
//   La fermeture refait le chemin inverse et s'arrête si quelqu'un se tient dans le passage.
//
// ── Ajouter un type d'objet interactif ───────────────────────────────────────────────────────────────────────────
//   Interactions.register({
//     id:'chest', priority:50,                       // plus grand = passe avant (porte 100, véhicule 0)
//     find(ctx){ return [{distance:…, label:'Ouvrir le coffre', run(){ … }}]; }   // ctx = {player:Vector3, placed:[objets posés]}
//   });
//
// API (window.Interactions) :
//   interact(opts)      → true si une interaction a été exécutée. opts.deferNative : si la meilleure est « native » (véhicule), ne rien faire
//                         et renvoyer false pour que le gestionnaire existant de E (VehicleSystem.toggle) s'en charge.
//   candidates()        → toutes les interactions possibles, meilleure d'abord (sans rien exécuter)
//   toggleDoor(objet)   → ouvre / ferme une porte précise (retourne {ok,message})
//   register(def) · config (distances, marges) · setEnabled(bool)
//
// Branchement : charger APRÈS part-traits.js / vehicle.js et AVANT app.js. Le module écoute lui-même la touche E (phase de capture) et ne
// consomme l'événement que s'il a une interaction « non native » à faire ; sinon l'ancien gestionnaire garde la main. Aucun changement dans
// app.js n'est requis. Pour brancher à la main : Interactions.config.autoBind=false avant le chargement (window.INTERACTIONS_NO_BIND=true), puis
// appeler Interactions.interact() depuis le gestionnaire de E.
// ==========================================================================
(()=>{
  'use strict';
  if(typeof THREE==='undefined'){console.warn('[Interaction] THREE absent : interaction.js non chargé.');return;}

  const SCALE=typeof LDRAW_SCALE!=='undefined'?LDRAW_SCALE:1/20;      // unités du monde par LDU (20 LDU = 1 tenon)
  const traitsOf=o=>window.PartTraits?PartTraits.get(o):{};
  // PartTraits.get() fusionne préfixes + catalogue à chaque appel : trop cher pour toutes les pièces posées à chaque rafraîchissement.
  // On mémorise, par identifiant de pièce, seulement ce dont les interactions ont besoin (vidé toutes les 5 s : PartTraits.define() reste pris en compte).
  const traitCache=new Map();let traitCacheAt=0;
  function kindsOf(o){
    const id=o.userData&&o.userData.partId;
    if(!id)return NO_KINDS;
    const now=performance.now();
    if(now-traitCacheAt>5000){traitCache.clear();traitCacheAt=now;}
    let k=traitCache.get(id);
    if(!k){const t=traitsOf(o);k={door:!!t.door,wheel:!!t.wheel,steering:!!t.steering};traitCache.set(id,k);}
    return k;
  }
  const NO_KINDS=Object.freeze({door:false,wheel:false,steering:false});
  const getPlaced=()=>window.BrickBuilder&&BrickBuilder.getPlacedObjects?BrickBuilder.getPlacedObjects():[];
  const V3=THREE.Vector3,M4=THREE.Matrix4;
  const DEG=Math.PI/180;

  const config={
    autoBind:!window.INTERACTIONS_NO_BIND,
    doorReach:1.8,          // distance maxi (monde) entre le joueur et le vantail pour l'utiliser
    playerRadius:.45,       // rayon du joueur pour ne pas lui fermer / ouvrir la porte dessus
    tolerance:.12,          // pénétration tolérée entre le vantail et un voisin : une pièce qui AFFLEURE (ou frôle) ne bloque pas, une vraie paroi si
    margin:.2,              // tolérance de contact avec le relief
    hingeClear:.6,          // zone de charnière (distance à l'axe) exclue du test : le bout arrondi de la charnière tourne sur lui-même
    step:5*DEG,             // pas d'échantillonnage de l'arc d'ouverture
    minOpen:40*DEG,         // en dessous, la porte est jugée bloquée et reste fermée
    duration:.55,           // durée d'une ouverture de 90° (s)
    hintEvery:300           // période de contrôle de l'indication à l'écran (ms) ; le calcul n'a lieu que si le joueur a bougé ou chaque seconde
  };
  let enabled=true;

  // ---------------------------------------------------------------- géométrie : boîtes orientées
  const boxCache=new WeakMap();
  function localBoxes(o){
    const raw=o.userData&&o.userData.partBoxes;
    if(!raw)return [];
    let list=boxCache.get(raw);
    if(!list){list=raw.map(b=>new THREE.Box3(new V3(...b.min),new V3(...b.max)));boxCache.set(raw,list);}
    return list;
  }
  function obb(box,matrix){
    const c=box.getCenter(new V3()).applyMatrix4(matrix),h=box.getSize(new V3()).multiplyScalar(.5),e=matrix.elements;
    const a=[0,1,2].map(i=>new V3(e[i*4],e[i*4+1],e[i*4+2])),s=a.map(v=>v.length()||1);
    a.forEach((v,i)=>v.multiplyScalar(1/s[i]));
    return {c,h:[h.x*s[0],h.y*s[1],h.z*s[2]],a};
  }
  const AXES_WORLD=[new V3(1,0,0),new V3(0,1,0),new V3(0,0,1)];
  function aabbAsObb(min,max){
    return {c:new V3((min.x+max.x)/2,(min.y+max.y)/2,(min.z+max.z)/2),h:[(max.x-min.x)/2,(max.y-min.y)/2,(max.z-min.z)/2],a:AXES_WORLD};
  }
  // Test de l'axe séparateur (SAT, 15 axes). `eps` : deux boîtes qui ne font que se toucher ne se recouvrent pas.
  const _t=new V3(),_l=new V3();
  function obbHit(A,B,eps=1e-3){
    _t.subVectors(B.c,A.c);
    const separated=L=>{
      const len=L.length();if(len<1e-6)return false;
      _l.copy(L).multiplyScalar(1/len);
      let ra=0,rb=0;
      for(let i=0;i<3;i++){ra+=A.h[i]*Math.abs(A.a[i].dot(_l));rb+=B.h[i]*Math.abs(B.a[i].dot(_l));}
      return Math.abs(_t.dot(_l))>=ra+rb-eps;
    };
    const L=new V3();
    for(let i=0;i<3;i++){if(separated(A.a[i])||separated(B.a[i]))return false;}
    for(let i=0;i<3;i++)for(let j=0;j<3;j++){if(separated(L.crossVectors(A.a[i],B.a[j])))return false;}
    return true;
  }
  const cap=(v,lo,hi)=>v<lo?lo:v>hi?hi:v;

  // ---------------------------------------------------------------- état d'une porte
  // Repère : les fiches donnent axe et pivot en coordonnées LDraw (Y vers le bas) ; le groupe de la pièce est dans le repère du jeu
  // (rotation X de π puis échelle LDRAW_SCALE : x, -y, -z).
  const toGame=(a)=>new V3(a[0],-a[1],-a[2]);
  function doorConfig(o){
    const d=traitsOf(o).door;
    if(!d)return null;
    const c=d===true?{}:d;
    return {axis:c.axis||[0,1,0],pivot:c.pivot||[0,0,0],angle:(c.angle>0?c.angle:90)*DEG};
  }
  function matrixAt(s,theta){
    const R=new M4().makeRotationAxis(s.axis,theta);
    return new M4().makeTranslation(s.pivot.x,s.pivot.y,s.pivot.z).multiply(R).multiply(new M4().makeTranslation(-s.pivot.x,-s.pivot.y,-s.pivot.z)).multiply(s.m0);
  }
  const sameMatrix=(a,b)=>a.elements.every((v,i)=>Math.abs(v-b.elements[i])<2e-3);

  function makeState(o,cfg){
    o.updateWorldMatrix(true,false);
    const m0=o.matrixWorld.clone();
    const pivotL=toGame(cfg.pivot).multiplyScalar(SCALE),axisL=toGame(cfg.axis).normalize();
    const s={m0,pivotL,axisL,pivot:pivotL.clone().applyMatrix4(m0),axis:axisL.clone().transformDirection(m0).normalize(),
      angle:0,max:cfg.angle,moving:false,boxes:[],centerL:new V3()};
    const all=localBoxes(o);
    if(!all.length)return s;
    const union=new THREE.Box3();all.forEach(b=>union.union(b));
    union.getCenter(s.centerL);
    // Sens de la porte : de la charnière vers le milieu du vantail, perpendiculairement à l'axe, ramené à l'axe local le plus proche.
    const d=s.centerL.clone().sub(pivotL);d.addScaledVector(axisL,-d.dot(axisL));
    const comp=[d.x,d.y,d.z],idx=comp.map(Math.abs).indexOf(Math.max(...comp.map(Math.abs))),sign=comp[idx]>=0?1:-1,key=['x','y','z'][idx];
    const hinge=pivotL[key];
    all.forEach(b=>{
      const t=b.clone();
      // Le bout de charnière (arrondi, centré sur l'axe) tourne sur lui-même : on ne teste que le vantail au-delà de hingeClear.
      if(sign>0)t.min[key]=Math.max(t.min[key],hinge+config.hingeClear);else t.max[key]=Math.min(t.max[key],hinge-config.hingeClear);
      if(!t.isEmpty())s.boxes.push(t);
    });
    return s;
  }
  // État mémorisé sur la pièce ; si la pièce a été déplacée / reposée / mise à jour par le réseau depuis, on repart d'un état fermé.
  function stateOf(o){
    const cfg=doorConfig(o);if(!cfg)return null;
    o.updateWorldMatrix(true,false);
    let s=o.userData.doorState;
    if(s&&!sameMatrix(matrixAt(s,s.angle),o.matrixWorld))s=null;
    if(!s)o.userData.doorState=s=makeState(o,cfg);
    return s;
  }
  const isOpen=s=>Math.abs(s.angle)>2*DEG;

  // ---------------------------------------------------------------- obstacles
  function playerBox(){
    const h=window.getCharacterDimensions?window.getCharacterDimensions().height:4.9,r=config.playerRadius;
    return aabbAsObb(new V3(pl.x-r,pl.y+.25,pl.z-r),new V3(pl.x+r,pl.y+h,pl.z+r));
  }
  function sweepRadius(s){
    let r=0;
    s.boxes.forEach(b=>{for(let i=0;i<8;i++){
      const p=new V3(i&1?b.max.x:b.min.x,i&2?b.max.y:b.min.y,i&4?b.max.z:b.min.z).applyMatrix4(s.m0);
      r=Math.max(r,p.distanceTo(s.pivot));
    }});
    return r+config.tolerance+.3;
  }
  // Tout ce que le vantail peut heurter autour de sa charnière (hors lui-même). Calculé une fois par action, pas à chaque angle.
  function gatherObstacles(door,s){
    const reach=sweepRadius(s),out=[];
    for(const o of getPlaced()){
      if(o===door||o.parent!==scene)continue;
      if(window.BrickBuilder&&BrickBuilder.isDynamic&&BrickBuilder.isDynamic(o))continue;
      o.updateWorldMatrix(true,false);
      const p=_p.setFromMatrixPosition(o.matrixWorld);
      if(p.distanceTo(s.pivot)>reach+16)continue;           // grande pièce : 16 de marge sur la position de son origine
      localBoxes(o).forEach(b=>{
        const x=obb(b,o.matrixWorld);
        if(x.c.distanceTo(s.pivot)<=reach+Math.hypot(x.h[0],x.h[1],x.h[2]))out.push(x);
      });
    }
    // Briques générées du monde (maisons, troncs…) : boîtes alignées sur les axes.
    if(typeof bricksNear==='function'){
      try{
        for(const b of bricksNear(s.pivot.x-reach,s.pivot.z-reach,s.pivot.x+reach,s.pivot.z+reach)){
          out.push(aabbAsObb(new V3(b.x-b.w/2,b.y,b.z-b.d/2),new V3(b.x+b.w/2,b.y+b.h,b.z+b.d/2)));
        }
      }catch(_){}
    }
    return out;
  }
  const _p=new V3(),_pp=new V3();

  // Le vantail, tourné de `theta`, heurte-t-il quelque chose ? (obstacles, relief, joueur)
  function blockedAt(s,theta,obstacles,withPlayer=true){
    const M=matrixAt(s,theta),boxes=s.boxes.map(b=>obb(b,M));
    for(const b of boxes)for(const o of obstacles)if(obbHit(b,o,config.tolerance))return 'obstacle';
    if(typeof window.getStaticGroundHeight==='function'){
      for(const b of boxes){
        const corners=[];
        for(let i=0;i<8;i++)corners.push(b.c.clone().addScaledVector(b.a[0],i&1?b.h[0]:-b.h[0]).addScaledVector(b.a[1],i&2?b.h[1]:-b.h[1]).addScaledVector(b.a[2],i&4?b.h[2]:-b.h[2]));
        const low=Math.min(...corners.map(p=>p.y));
        for(const p of corners.filter(p=>p.y<low+.05).concat([b.c.clone().setY(low)])){
          if(window.getStaticGroundHeight(p.x,low+config.margin+.3,p.z)>low+config.margin+.12)return 'terrain';
        }
      }
    }
    if(withPlayer){const pb=playerBox();for(const b of boxes)if(obbHit(b,pb,.02))return 'player';}
    return null;
  }

  // ---------------------------------------------------------------- choix du sens d'ouverture
  function planOpen(door,s){
    const obstacles=gatherObstacles(door,s),result={};
    for(const sign of [1,-1]){
      let clear=0,why=null;
      for(let a=config.step;a<=s.max+1e-6;a+=config.step){
        why=blockedAt(s,sign*a,obstacles);
        if(why)break;
        clear=a;
      }
      result[sign]={clear,why};
    }
    // Tie-break : s'écarter du joueur. Position du milieu du vantail à 60° de chaque côté, projetée sur la direction du joueur.
    const c0=s.centerL.clone().applyMatrix4(s.m0),toPlayer=new V3(pl.x-s.pivot.x,0,pl.z-s.pivot.z);
    if(toPlayer.lengthSq()>1e-6)toPlayer.normalize();
    const awayScore=sign=>{
      const q=new THREE.Quaternion().setFromAxisAngle(s.axis,sign*60*DEG),v=c0.clone().sub(s.pivot).applyQuaternion(q);
      return v.x*toPlayer.x+v.z*toPlayer.z;               // plus petit = plus loin du joueur
    };
    const a=result[1],b=result[-1];
    let sign;
    if(Math.abs(a.clear-b.clear)>1e-6)sign=a.clear>b.clear?1:-1;
    else sign=awayScore(1)<=awayScore(-1)?1:-1;
    return {sign,clear:result[sign].clear,why:result[sign].why||result[-sign].why,sides:result};
  }
  // Fermeture : on revient vers 0 par le même chemin ; on s'arrête avant ce qui gêne (typiquement : le joueur dans l'embrasure).
  function planClose(door,s){
    const obstacles=gatherObstacles(door,s),sign=Math.sign(s.angle)||1;
    let reach=Math.abs(s.angle),why=null;
    for(let a=Math.abs(s.angle)-config.step;a>-config.step/2;a-=config.step){
      const ang=Math.max(0,a);
      why=blockedAt(s,sign*ang,obstacles);
      if(why)break;
      reach=ang;
      if(ang===0)break;
    }
    return {sign,reach,why};
  }

  // ---------------------------------------------------------------- animation
  const active=new Map();let raf=0;
  const ease=p=>p<.5?2*p*p:1-Math.pow(-2*p+2,2)/2;
  function refresh(o){if(window.BrickBuilder&&BrickBuilder.refreshObjects)BrickBuilder.refreshObjects([o]);}
  function applyAngle(o,s,theta){
    matrixAt(s,theta).decompose(o.position,o.quaternion,o.scale);
    o.updateMatrixWorld(true);
    s.angle=theta;
  }
  function tick(now){
    raf=0;
    active.forEach((s,o)=>{
      const p=cap((now-s.t0)/s.dur,0,1),theta=s.from+(s.to-s.from)*ease(p);
      // Quelqu'un entre dans le passage pendant le mouvement : la porte s'arrête là, elle ne traverse personne.
      if(p<1&&Math.abs(theta)>Math.abs(s.angle)-1e-9&&s.boxes.length&&hitsPlayer(s,theta)){s.to=s.angle;s.blockedByPlayer=true;finish(o,s);return;}
      applyAngle(o,s,p>=1?s.to:theta);
      if(now-(s.lastRefresh||0)>150){refresh(o);s.lastRefresh=now;}
      if(p>=1)finish(o,s);
    });
    if(active.size)raf=requestAnimationFrame(tick);
  }
  function hitsPlayer(s,theta){
    const M=matrixAt(s,theta),pb=playerBox();
    return s.boxes.some(b=>obbHit(obb(b,M),pb,.02));
  }
  function finish(o,s){
    active.delete(o);s.moving=false;
    if(Math.abs(s.angle)<1e-4)applyAngle(o,s,0);
    refresh(o);
    if(s.blockedByPlayer){s.blockedByPlayer=false;say('La porte s\u2019arrête : quelqu\u2019un est dans le passage.');}
  }
  function animate(o,s,to){
    s.from=s.angle;s.to=to;s.t0=performance.now();
    s.dur=Math.max(220,Math.abs(to-s.angle)/(Math.PI/2)*config.duration*1000);
    s.moving=true;active.set(o,s);
    if(!raf)raf=requestAnimationFrame(tick);
  }

  // ---------------------------------------------------------------- message / indication à l'écran
  let hintEl=null,messageUntil=0;
  function hintNode(){
    if(hintEl||typeof document==='undefined')return hintEl;
    hintEl=document.getElementById('interactHint');
    if(!hintEl){
      hintEl=document.createElement('div');hintEl.id='interactHint';hintEl.hidden=true;
      hintEl.style.cssText='position:fixed;left:50%;bottom:18%;transform:translateX(-50%);padding:6px 14px;border-radius:8px;background:rgba(20,20,24,.78);color:#fff;font:600 14px/1.3 system-ui,sans-serif;pointer-events:none;z-index:30;white-space:nowrap';
      (document.body||document.documentElement).appendChild(hintEl);
    }
    return hintEl;
  }
  let hintText=null;
  function showHint(text){
    if(text===hintText)return;                                   // ne touche pas au DOM si rien n'a changé
    const n=hintNode();if(!n)return;
    hintText=text;
    if(text){n.textContent=text;n.hidden=false;}else n.hidden=true;
  }
  function say(text,ms=2200){messageUntil=performance.now()+ms;showHint(text);}

  // ---------------------------------------------------------------- porte : action
  function doorDistance(o,s){
    const chest=new V3(pl.x,pl.y+1.6,pl.z);let best=Infinity;
    const poses=[o.matrixWorld,s.m0];
    for(const M of poses){
      const inv=M.clone().invert(),local=chest.clone().applyMatrix4(inv);
      localBoxes(o).forEach(b=>{best=Math.min(best,b.distanceToPoint(local)*(M.getMaxScaleOnAxis()||1));});
    }
    return best;
  }
  function toggleDoor(o){
    const s=o&&stateOf(o);
    if(!s)return {ok:false,message:'Ce n\u2019est pas une porte.'};
    if(s.moving)return {ok:false,message:''};
    if(isOpen(s)){
      const plan=planClose(o,s);
      if(plan.reach>=Math.abs(s.angle)-1e-6)return {ok:false,message:plan.why==='player'?'Dégage le passage pour fermer la porte.':'Quelque chose empêche de fermer la porte.'};
      animate(o,s,plan.reach<1e-6?0:plan.sign*plan.reach);
      // Fermeture partielle : la porte va jusqu'à l'obstacle (joueur dans l'embrasure…) et le dit, au lieu de rester muette à moitié ouverte.
      return {ok:true,message:plan.reach<1e-6?'':plan.why==='player'?'Dégage le passage pour fermer complètement la porte.':'Quelque chose empêche de fermer complètement la porte.'};
    }
    const plan=planOpen(o,s);
    if(plan.clear<config.minOpen)
      return {ok:false,message:plan.why==='player'?'Recule un peu : tu gênes l\u2019ouverture de la porte.':plan.why==='terrain'?'Le sol empêche la porte de s\u2019ouvrir.':'Il n\u2019y a pas assez de place pour ouvrir la porte.'};
    animate(o,s,plan.sign*Math.min(plan.clear,s.max));
    const target=Math.min(plan.clear,s.max);
    return {ok:true,message:target<s.max-config.step/2?'La porte ne s\u2019ouvre que partiellement : manque de place.':''};
  }

  // ---------------------------------------------------------------- catégories d'interactions
  const kinds=new Map();
  function register(def){
    if(!def||!def.id||typeof def.find!=='function')throw new TypeError('[Interaction] register({id, find(ctx)→[{distance,label,run}] , priority?}) attendu.');
    kinds.set(def.id,Object.assign({priority:0,native:false},def));
  }

  register({id:'door',priority:100,find(ctx){
    const doors=[];
    for(const o of ctx.near(14)){
      if(o.parent!==scene||!kindsOf(o).door)continue;
      if(window.BrickBuilder&&BrickBuilder.isDynamic&&BrickBuilder.isDynamic(o))continue;
      const s=stateOf(o);if(!s)continue;
      const d=doorDistance(o,s);
      if(d<=config.doorReach)doors.push({o,s,d});
    }
    if(!doors.length)return [];
    doors.sort((a,b)=>a.d-b.d);
    const nearest=doors[0],open=isOpen(nearest.s);
    // Toutes les portes à portée dans le même état que la plus proche : un double battant s'ouvre / se ferme d'un coup.
    const group=doors.filter(e=>isOpen(e.s)===open&&!e.s.moving);
    if(!group.length)return [];
    return [{kind:'door',distance:nearest.d,label:open?'Fermer la porte':'Ouvrir la porte',objects:group.map(e=>e.o),
      run(){
        let msg='',any=false;
        group.forEach(e=>{const r=toggleDoor(e.o);if(r.ok)any=true;if(r.message)msg=r.message;});
        if(msg)say(msg);
        return true;
      }}];
  }});

  // Véhicule : catégorie « native » (c'est vehicle.js qui monte / descend) et de plus basse priorité. Vérification bon marché d'abord
  // (une roue ou un volant à proximité), puis canEnter() de vehicle.js, mis en cache un instant.
  let vehicleProbe={t:0,ok:false,x:NaN,z:NaN};
  register({id:'vehicle',priority:0,native:true,find(ctx){
    if(!window.VehicleSystem||typeof VehicleSystem.canEnter!=='function')return [];
    const near=ctx.near(9).some(o=>{const k=kindsOf(o);return o.parent===scene&&(k.wheel||k.steering);});
    if(!near)return [];
    // canEnter() reconstruit les groupes de pièces connectées : coûteux. Pour l'indication à l'écran on se contente de « une roue / un volant
    // est à côté » ; la vraie vérification n'a lieu qu'à l'appui sur E (hint=false), puis est mise en cache un instant.
    if(!ctx.hint){
      const now=performance.now();
      if(now-vehicleProbe.t>1500||Math.hypot(ctx.player.x-vehicleProbe.x,ctx.player.z-vehicleProbe.z)>.5)
        vehicleProbe={t:now,ok:VehicleSystem.canEnter(),x:ctx.player.x,z:ctx.player.z};
      if(!vehicleProbe.ok)return [];
    }
    return [{kind:'vehicle',distance:0,label:'Monter dans le véhicule',run(){VehicleSystem.enter();return true;}}];
  }});

  const driving=()=>!!(window.VehicleSystem&&VehicleSystem.isDriving&&VehicleSystem.isDriving());
  function candidates(opts={}){
    if(typeof pl==='undefined'||typeof scene==='undefined')return [];
    const placed=getPlaced(),player=new V3(pl.x,pl.y,pl.z);
    // Pièces posées dans un rayon (position de leur origine) : filtre bon marché avant tout calcul ; mémorisé par rayon pour cet appel.
    // Un seul balayage de toutes les pièces (rayon max demandé = 14) ; les rayons plus petits se déduisent de cette courte liste.
    let base=null;
    const near=r=>{
      if(!base){
        base=[];const e=_pp,r2=14*14;
        for(const o of placed){
          const m=o.matrixWorld.elements,dx=m[12]-player.x,dy=m[13]-player.y,dz=m[14]-player.z,d2=dx*dx+dy*dy+dz*dz;
          if(d2<=r2)base.push({o,d2});
        }
      }
      const r2=r*r;
      return base.filter(e=>e.d2<=r2).map(e=>e.o);
    };
    const ctx={player,placed,near,hint:!!opts.hint},list=[];
    kinds.forEach(def=>{
      let found=[];
      try{found=def.find(ctx)||[];}catch(error){console.warn('[Interaction] « '+def.id+' » :',error);}
      found.forEach(c=>list.push(Object.assign({kind:def.id,priority:def.priority,native:def.native},c)));
    });
    return list.sort((a,b)=>b.priority-a.priority||a.distance-b.distance);
  }
  // E peut arriver par deux chemins (l'écouteur ci-dessous, et VehicleSystem.toggle appelé par l'ancien gestionnaire) : une même pression ne doit
  // exécuter qu'UNE interaction, sinon la porte s'ouvrirait puis se refermerait aussitôt.
  let lastRun=-1e9;
  function interact(opts={}){
    if(!enabled||driving())return false;
    if(performance.now()-lastRun<250)return true;          // même pression de touche, déjà traitée
    const best=candidates()[0];
    if(!best)return false;
    if(best.native&&opts.deferNative)return false;
    lastRun=performance.now();
    best.run();
    return true;
  }
  // Diagnostic : Interactions.explain() dans la console, à côté d'une porte.
  function explain(){
    const rows=getPlaced().filter(o=>traitsOf(o).door).map(o=>{
      const s=stateOf(o);
      return {id:o.userData.partId,dansLaScene:o.parent===scene,distance:s?+doorDistance(o,s).toFixed(2):null,portee:config.doorReach,ouverte:s?isOpen(s):null};
    });
    console.table(rows.length?rows:[{info:'aucune pièce avec le trait « door » parmi les pièces posées'}]);
    console.info('[Interaction] possibles :',candidates().map(c=>c.kind+' — '+c.label));
    return rows;
  }

  // ---------------------------------------------------------------- touche E + indication
  function onKey(e){
    if(!config.autoBind||!enabled||e.code!=='KeyE'||e.repeat||e.ctrlKey||e.metaKey||e.altKey)return;
    const t=e.target;if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.tagName==='SELECT'||t.isContentEditable))return;
    if(interact({deferNative:true})){e.preventDefault();e.stopImmediatePropagation();}
  }
  const hintLast={x:NaN,z:NaN,t:0,n:-1};
  let vehicleHintEl=null;
  function refreshHint(){
    const now=performance.now();
    if(!enabled||now<messageUntil)return;
    if(!vehicleHintEl&&typeof document!=='undefined')vehicleHintEl=document.getElementById('vehicleHint');
    if(driving()||(vehicleHintEl&&!vehicleHintEl.hidden)){showHint('');return;}
    if(typeof pl==='undefined')return;
    // Rien n'a bougé (ni le joueur, ni le nombre de pièces) depuis moins d'une seconde : le résultat serait le même.
    const n=getPlaced().length;
    if(Math.hypot(pl.x-hintLast.x,pl.z-hintLast.z)<.15&&n===hintLast.n&&now-hintLast.t<1000&&!active.size)return;
    hintLast.x=pl.x;hintLast.z=pl.z;hintLast.n=n;hintLast.t=now;
    const best=candidates({hint:true})[0];
    showHint(best?'E \u2014 '+best.label:'');
  }
  if(typeof window.addEventListener==='function')window.addEventListener('keydown',onKey,true);
  if(typeof setInterval==='function'&&typeof document!=='undefined')setInterval(()=>{try{refreshHint();}catch(_){}},config.hintEvery);

  console.info('[Interaction] chargé : E ouvre les portes (trait « door ») avant de monter dans un véhicule.');
  window.Interactions=Object.freeze({interact,candidates,toggleDoor,register,config,explain,setEnabled:v=>{enabled=!!v;if(!enabled)showHint('');},
    // pour les tests / outils
    _doorState:stateOf,_planOpen:(o)=>planOpen(o,stateOf(o)),_planClose:(o)=>planClose(o,stateOf(o))});
})();
