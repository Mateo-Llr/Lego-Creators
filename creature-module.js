  // ======================= Créatures vivantes (touche K) =======================
  // K sur une construction articulée (rotules / charnières) la rend VIVANTE : elle erre dans le monde comme un PNJ, mais faite de ses vraies briques.
  //
  // 1. ANALYSE (crAnalyze) — on repère les articulations (rotules, charnières barre/pince) et on coupe l'assemblage dessus : chaque morceau
  //    rigide restant est un « cluster » (corps, tête, bras, jambes…). Les clusters minuscules (1 pièce : une griffe, un œil) sont fondus dans
  //    leur voisin. Le cluster le plus connecté est le CORPS ; on en tire un arbre (corps → bras → avant-bras…).
  // 2. RÔLES (crAssign) — la position de chaque articulation par rapport au corps donne son rôle : tête (au-dessus, au centre), jambes
  //    (articulation basse, pendantes), bras (articulation haute, pendants ou sur le côté), queue (derrière, horizontale), oreilles / cornes
  //    (au-dessus, hors centre). Le sens « avant » vient de l'axe des membres + de la position des pieds ; à défaut, de la caméra. Maj+K l'inverse.
  // 3. VIE (crTick) — IA d'errance (repos / marche / demi-tour devant un mur ou un vide), marche procédurale : jambes et bras en opposition de
  //    phase (diagonales à 4 pattes), genoux / coudes qui fléchissent, pieds à plat, tronc qui se penche et se tord, tête qui suit le joueur.
  //    Le pas est calé sur la vitesse réelle (pieds qui ne glissent pas) et le corps s'abaisse pour que le pied le plus bas touche toujours le sol.
  // Les pièces restent de vraies pièces posées (placed) mais passent « dynamiques » (comme un véhicule) et sont rattachées à une hiérarchie de pivots.
  // K à nouveau (ou une pièce retirée) : la créature se fige et redevient une construction ordinaire, à l'endroit où elle s'est arrêtée.
  const creatures=new Set();
  const CRE={stepUp:.45,maxDrop:1.6,gravity:26,minLimbParts:2,longPart:2.5,legSwing:.55,armSwing:.7,maxSpeed:3.6,minSpeed:1,leash:30,tiltMin:.05};
  const crAngle=(x,z)=>Math.atan2(x,z);
  const crDiff=(a,b)=>{let d=(a-b)%(2*Math.PI);if(d>Math.PI)d-=2*Math.PI;if(d<-Math.PI)d+=2*Math.PI;return d;};
  const crApproach=(v,target,step)=>v<target?Math.min(target,v+step):Math.max(target,v-step);
  const _crQ=new THREE.Quaternion(),_crQ2=new THREE.Quaternion(),_crV=new THREE.Vector3();
  const crRot=(q,axis,angle)=>{if(angle)q.multiply(_crQ.setFromAxisAngle(axis,angle));};
  const crLen=c=>Math.max(c.d.length(),1e-3);

  // Points (monde) d'une pièce, et masse / centre de masse indépendants de l'orientation : on additionne le volume des boîtes LOCALES
  // (massOf utilise des boîtes alignées sur le monde, gonflées quand la pièce est penchée).
  function crWorldPoints(o){o.updateWorldMatrix(true,false);const m=o.matrixWorld;return samplePoints(o).map(p=>p.clone().applyMatrix4(m));}
  function crMass(parts){
    let mass=0;const com=new THREE.Vector3(),t=new THREE.Vector3();
    parts.forEach(o=>{
      o.updateWorldMatrix(true,false);
      (o.userData.partBoxes||[]).forEach(b=>{
        const v=Math.max(1e-6,(b.max[0]-b.min[0])*(b.max[1]-b.min[1])*(b.max[2]-b.min[2]));
        t.set((b.min[0]+b.max[0])/2,(b.min[1]+b.max[1])/2,(b.min[2]+b.max[2])/2).applyMatrix4(o.matrixWorld);
        com.addScaledVector(t,v);mass+=v;
      });
    });
    if(mass<=0){const m=massOf(parts);return {mass:m.mass,com:m.com.clone()};}
    return {mass,com:com.multiplyScalar(1/mass)};
  }
  // Les points les plus extrêmes (26 directions) d'une liste : suffisent pour les contacts au sol.
  function crExtremes(points){
    const out=new Set();
    for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(let c=-1;c<=1;c++){
      if(!a&&!b&&!c)continue;
      let best=null,bs=-Infinity;
      for(const p of points){const d=p.x*a+p.y*b+p.z*c;if(d>bs){bs=d;best=p;}}
      if(best)out.add(best);
    }
    return [...out];
  }

  // Plus grande dimension d'une pièce (repère local) : distingue un détail (griffe, œil) d'un long segment de membre.
  function crExtent(o){
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    (o.userData.partBoxes||[]).forEach(b=>{for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],b.min[k]);hi[k]=Math.max(hi[k],b.max[k]);}});
    return Math.max(0,hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2]);
  }
  // Plan de symétrie gauche / droite : la normale pour laquelle le plus de pièces ont leur jumelle (même référence) en miroir.
  // Renvoie null si la construction n'est pas assez symétrique.
  function crMirror(parts,dirs){
    const items=parts.map(o=>({id:o.userData.partId,p:new THREE.Vector3().setFromMatrixPosition(o.matrixWorld)}));
    let best=null,bestScore=.6;
    const q=new THREE.Vector3();
    dirs.forEach(n=>{
      const along=items.map(i=>i.p.dot(n)).sort((a,b)=>a-b),mid=along[along.length>>1];
      let hit=0,offPlane=0;
      items.forEach(i=>{
        const d=i.p.dot(n)-mid;
        if(Math.abs(d)<.3)return;              // pièce sur le plan : ne prouve rien
        offPlane++;
        q.copy(i.p).addScaledVector(n,-2*d);
        if(items.some(j=>j.id===i.id&&j.p.distanceTo(q)<.45))hit++;
      });
      if(offPlane>=4&&hit/offPlane>bestScore){bestScore=hit/offPlane;best=n.clone();}
    });
    return best;
  }

  // ---------- 0. Quel côté est le HAUT de la construction ? ----------
  // La construction peut être posée penchée, couchée ou à l'envers. Les axes des pièces du corps donnent les directions plausibles ; pour chacune on
  // simule le classement des membres (tête / jambes / bras) et on retient celle où la créature « tient debout » : jambes en bas et par paires,
  // une tête tout en haut, point le plus bas au bout d'une jambe, centre de masse au-dessus des pieds. À égalité, la moins penchée l'emporte.
  function crScoreUp(A,u,limbOf,mirror){
    const root=A.root;
    let rmin=Infinity,rmax=-Infinity;
    root.pts.forEach(p=>{const d=p.dot(u);if(d<rmin)rmin=d;if(d>rmax)rmax=d;});
    const rh=Math.max(rmax-rmin,.5),role=new Map(),d=new THREE.Vector3();
    root.children.forEach(c=>{
      d.copy(c.com).sub(c.joint);
      const L=Math.max(d.length(),1e-3),du=d.dot(u),relY=(c.joint.dot(u)-rmin)/rh,upward=L>.25&&du>.5*L;
      role.set(c,upward?(relY>=.5?'head':'ear'):(relY<.35&&du<-.3*L?'leg':'arm'));
    });
    const roles=[...role.values()],nLeg=roles.filter(r=>r==='leg').length,nHead=roles.filter(r=>r==='head').length;
    let score=(nLeg===2||nLeg===4)?3:(nLeg>1?1.5:0);   // une « jambe » unique est le plus souvent un bras
    score+=nHead===1?2:(nHead>1?1.2:0);
    let low=Infinity,lowC=null,high=-Infinity,highC=null;
    A.clusters.forEach(c=>c.pts.forEach(p=>{const s=p.dot(u);if(s<low){low=s;lowC=c;}if(s>high){high=s;highC=c;}}));
    const lowR=role.get(limbOf.get(lowC))||'body',highR=role.get(limbOf.get(highC))||'body';
    score+=lowR==='leg'?2:(lowR==='body'?(nLeg?0:.5):-2);
    score+=highR==='head'?1.5:(highR==='leg'?-2:(highR==='ear'?.3:0));
    if(nLeg){   // le centre de masse doit être au-dessus du polygone des pieds
      const tip=new THREE.Vector3(),com=new THREE.Vector3();let n=0,mass=0;
      A.clusters.forEach(c=>{com.addScaledVector(c.com,c.mass);mass+=c.mass;});com.multiplyScalar(1/Math.max(mass,1e-6));
      root.children.forEach(limb=>{
        if(role.get(limb)!=='leg')return;
        let lo=Infinity,lp=null;
        A.clusters.forEach(c=>{if(limbOf.get(c)!==limb)return;c.pts.forEach(p=>{const s=p.dot(u);if(s<lo){lo=s;lp=p;}});});
        if(lp){tip.add(lp);n++;}
      });
      if(n){
        tip.multiplyScalar(1/n);const off=com.clone().sub(tip);off.addScaledVector(u,-off.dot(u));
        score+=1-Math.min(1,off.length()/Math.max(.5,.25*A.bounds.getSize(new THREE.Vector3()).length()));
      }
    }
    // Les tenons (+Y local) de la plupart des pièces pointent vers le haut de la construction : indice fort, et orienté.
    let studUp=0;
    A.clusters.forEach(c=>c.parts.forEach(o=>{const e=o.matrixWorld.elements;if((e[4]*u.x+e[5]*u.y+e[6]*u.z)>.95*Math.hypot(e[4],e[5],e[6]))studUp++;}));
    score+=4*studUp/Math.max(1,A.clusters.reduce((n,c)=>n+c.parts.length,0));
    // Le haut est contenu dans le plan de symétrie : une créature ne se tient pas sur son flanc.
    if(mirror)score-=8*Math.abs(u.dot(mirror));
    return score+.15*Math.max(0,u.y);
  }
  function crFindUp(A){
    const limbOf=new Map();
    A.order.forEach(c=>{let l=c;while(l.parent&&l.parent!==A.root)l=l.parent;limbOf.set(c,l);});
    const cands=[];
    const add=v=>{v=v.clone().normalize();for(const c of cands)if(c.dot(v)>.985)return;cands.push(v);};
    add(UP);
    A.root.parts.forEach(o=>{
      o.updateWorldMatrix(true,false);const e=o.matrixWorld.elements;
      for(let k=0;k<3;k++){const ax=new THREE.Vector3(e[k*4],e[k*4+1],e[k*4+2]);if(ax.lengthSq()<1e-9)continue;add(ax);add(ax.clone().negate());}
    });
    const mirror=crMirror(A.clusters.flatMap(c=>c.parts),cands);
    A.mirror=mirror;
    let best=UP,bestScore=-Infinity;const table=[];
    cands.forEach(u=>{const sc=crScoreUp(A,u,limbOf,mirror);table.push(u.toArray().map(v=>+v.toFixed(2)).join(',')+' → '+sc.toFixed(2));if(sc>bestScore+1e-6){bestScore=sc;best=u;}});
    A.upScores=table;
    return best.clone();
  }
  // Remet tout le repère de l'analyse « debout » : rotation de u vers +Y autour du centre de masse du corps.
  function crNormalize(A,u){
    const q=new THREE.Quaternion().setFromUnitVectors(u,UP),C0=A.root.com.clone();
    A.tilt=Math.acos(Math.max(-1,Math.min(1,u.y)));A.Qn=q;
    if(A.tilt<CRE.tiltMin){A.tilt=0;A.Qn=new THREE.Quaternion();A.Nm=new THREE.Matrix4();return;}
    A.Nm=new THREE.Matrix4().makeTranslation(C0.x,C0.y,C0.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeTranslation(-C0.x,-C0.y,-C0.z));
    A.clusters.forEach(c=>{
      c.com.applyMatrix4(A.Nm);if(c.joint)c.joint.applyMatrix4(A.Nm);
      c.pts.forEach(p=>p.applyMatrix4(A.Nm));c.bounds=new THREE.Box3().setFromPoints(c.pts);
    });
  }

  // ---------- 1. Analyse : clusters rigides, arbre d'articulations, rôles provisoires ----------
  function crAnalyze(component){
    const objects=component.filter(o=>o&&o.parent===scene&&!dynamicObjects.has(o)&&!activeDynamic.has(o)&&placed.get(o.userData.placementId)===o);
    if(objects.length<2)return {reason:'construction trop petite'};
    scene.updateMatrixWorld(true);
    let A0=null;
    const joints=[];
    ballEdgesOf(objects).forEach(e=>joints.push({a:e.ballObject,b:e.socketObject,center:e.center.clone()}));
    pivotEdgesOf(objects).forEach(e=>joints.push({a:e.barObject,b:e.clipObject,center:e.point.clone()}));
    // rigidUnion refuse de souder les deux côtés d'une articulation : chaque classe restante est un morceau rigide.
    const {find}=rigidUnion(objects,joints.map(j=>({ballObject:j.a,socketObject:j.b})));
    const byRoot=new Map();
    objects.forEach(o=>{const r=find(o);let list=byRoot.get(r);if(!list){list=[];byRoot.set(r,list);}list.push(o);});
    let clusters=[...byRoot.values()].map(parts=>({parts,children:[],parent:null,depth:0}));
    const clusterOf=new Map();
    clusters.forEach(c=>c.parts.forEach(o=>clusterOf.set(o,c)));
    let links=joints.map(j=>({a:clusterOf.get(j.a),b:clusterOf.get(j.b),center:j.center})).filter(l=>l.a&&l.b&&l.a!==l.b);
    const measure=c=>{const m=crMass(c.parts);c.mass=m.mass;c.com=m.com;c.pts=[];c.parts.forEach(o=>crWorldPoints(o).forEach(p=>c.pts.push(p)));c.bounds=new THREE.Box3().setFromPoints(c.pts);};
    const merge=(into,from)=>{
      into.parts.push(...from.parts);from.parts.forEach(o=>clusterOf.set(o,into));
      clusters=clusters.filter(c=>c!==from);
      links.forEach(l=>{if(l.a===from)l.a=into;if(l.b===from)l.b=into;});
      links=links.filter(l=>l.a!==l.b);
    };
    clusters.forEach(measure);
    // Fonte des clusters minuscules (1 pièce : griffe, œil, antenne) dans leur plus gros voisin.
    for(;;){
      if(clusters.length<2)break;
      const tiny=clusters.filter(c=>c.parts.length<CRE.minLimbParts&&c.parts.every(o=>crExtent(o)<CRE.longPart)&&links.some(l=>l.a===c||l.b===c)).sort((x,y)=>x.parts.length-y.parts.length||x.mass-y.mass)[0];
      if(!tiny)break;
      let best=null,bestSize=-1;
      links.forEach(l=>{const o=l.a===tiny?l.b:(l.b===tiny?l.a:null);if(o&&o.parts.length>bestSize){best=o;bestSize=o.parts.length;}});
      merge(best,tiny);
    }
    clusters.forEach(measure);
    const neighbours=c=>{const s=new Set();links.forEach(l=>{if(l.a===c)s.add(l.b);else if(l.b===c)s.add(l.a);});return s;};
    const root=clusters.slice().sort((x,y)=>neighbours(y).size-neighbours(x).size||y.mass-x.mass)[0];
    // Arbre (largeur d'abord) : les clusters injoignables par une articulation sont soudés au corps.
    const seen=new Set([root]),queue=[root];
    while(queue.length){
      const c=queue.shift();
      neighbours(c).forEach(o=>{if(seen.has(o))return;seen.add(o);o.parent=c;o.depth=c.depth+1;c.children.push(o);queue.push(o);});
    }
    clusters.filter(c=>!seen.has(c)).forEach(c=>merge(root,c));
    clusters.forEach(measure);
    const order=[root];
    for(let i=0;i<order.length;i++)order.push(...order[i].children);
    order.forEach(c=>{
      if(!c.parent)return;
      const pts=links.filter(l=>(l.a===c&&l.b===c.parent)||(l.b===c&&l.a===c.parent)).map(l=>l.center);
      c.joint=pts.length?pts.reduce((s,p)=>s.add(p),new THREE.Vector3()).multiplyScalar(1/pts.length):c.com.clone();
    });

    A0={clusters,root,order};
    A0.Nm=new THREE.Matrix4();A0.Qn=new THREE.Quaternion();A0.tilt=0;
    if(clusters.length>=2){A0.bounds=new THREE.Box3().setFromPoints(root.pts);const u=crFindUp(A0);crNormalize(A0,u);}
    const all=new THREE.Box3();clusters.forEach(c=>all.union(c.bounds));
    const size=all.getSize(new THREE.Vector3());
    const A=Object.assign(A0,{objects,links,bounds:all,size,rigid:clusters.length<2,up:UP.clone()});
    if(A.rigid){root.role='body';root.baseRole='body';A.fwdAxis=new THREE.Vector3(0,0,1);A.footVote=new THREE.Vector3();A.legsBase=[];return A;}

    // Rôles provisoires des membres directs du corps (sans connaître encore l'avant).
    const c0=root.com.clone(),rb=root.bounds,rh=Math.max(rb.max.y-rb.min.y,.5);
    root.role='body';root.baseRole='body';root.rel=new THREE.Vector3();
    order.forEach(c=>{
      if(c===root)return;
      c.d=c.com.clone().sub(c.joint);
      c.rel=c.joint.clone().sub(c0);
      c.relY=(c.joint.y-rb.min.y)/rh;
      c.seed=Math.random()*Math.PI*2;
    });
    const heads=[];
    root.children.forEach(c=>{
      const L=crLen(c),upward=L>.25&&c.d.y>.5*L;
      if(upward&&c.relY>=.5)heads.push(c);
      else if(upward)c.baseRole='ear';
      else if(c.relY<.35&&c.d.y<-.3*L)c.baseRole='leg';
      else c.baseRole='arm';
    });
    heads.sort((x,y)=>Math.hypot(x.rel.x,x.rel.z)-Math.hypot(y.rel.x,y.rel.z));
    heads.forEach((c,i)=>{c.baseRole=i?'ear':'head';});
    const legs=root.children.filter(c=>c.baseRole==='leg');
    const spread=root.children.filter(c=>(c.baseRole==='leg'||c.baseRole==='arm')&&Math.hypot(c.rel.x,c.rel.z)>.05);
    const quad=legs.length>=3,src=quad?legs:spread;
    let sxx=0,szz=0,sxz=0;
    src.forEach(c=>{sxx+=c.rel.x*c.rel.x;szz+=c.rel.z*c.rel.z;sxz+=c.rel.x*c.rel.z;});
    const axis=new THREE.Vector3(1,0,0);
    if(src.length&&sxx+szz>1e-6){const a=.5*Math.atan2(2*sxz,sxx-szz);axis.set(Math.cos(a),0,Math.sin(a));}
    if(legs.length===2){   // bipède : l'axe gauche-droite est celui qui relie les deux hanches
      const h=legs[1].joint.clone().sub(legs[0].joint);h.y=0;
      if(h.length()>.3)axis.copy(h.normalize());
    }
    // À 4 pattes l'axe principal des hanches est le corps ; sinon c'est l'axe gauche-droite (épaules, hanches).
    A.fwdAxis=quad?axis.clone():new THREE.Vector3(-axis.z,0,axis.x);
    // La symétrie, quand elle existe, donne l'axe gauche-droite bien plus sûrement que la position des hanches.
    if(A.mirror){
      const m=A.mirror.clone().applyQuaternion(A.Qn).setY(0);
      if(m.lengthSq()>.5){m.normalize();A.fwdAxis.set(-m.z,0,m.x);}
    }
    A.footVote=new THREE.Vector3();
    legs.forEach(c=>A.footVote.add(_crV.set(c.d.x,0,c.d.z)));
    A.legsBase=legs;
    return A;
  }

  // ---------- 2. Rôles définitifs, axes de balancement, phases de marche, vitesse ----------
  function crAssign(A,fwdIn){
    const fwd=fwdIn.clone().setY(0).normalize(),right=new THREE.Vector3().crossVectors(fwd,A.up).normalize();
    A.fwd=fwd;A.right=right;
    const {root,order}=A;
    const horizR=Math.max(.5*Math.max(A.size.x,A.size.z),.5);
    root.role='body';
    root.children.forEach(c=>{
      c.limb=c;c.chain=0;c.role=c.baseRole;
      if(c.baseRole==='arm'){
        const L=crLen(c);
        if(Math.abs(c.rel.dot(right))<.3*horizR&&c.d.dot(fwd)<-.5*L&&Math.abs(c.d.y)<.6*L)c.role='tail';
      }
    });
    // Sans tête « verticale » (animal : la tête dépasse vers l'avant), le membre central le plus avancé en fait office.
    if(!root.children.some(c=>c.role==='head')){
      const cand=root.children.filter(c=>c.role==='arm'&&c.relY>=.4&&Math.abs(c.rel.dot(right))<.3*horizR&&c.d.dot(fwd)>.5*crLen(c))
        .sort((x,y)=>y.d.dot(fwd)-x.d.dot(fwd))[0];
      if(cand)cand.role='head';
    }
    order.forEach(c=>{
      if(c===root||c.parent===root)return;
      c.limb=c.parent.limb;c.chain=c.depth-1;
      const lr=c.limb.role;
      c.role=lr==='leg'?(c.chain===1?'shin':'foot'):lr==='arm'?(c.chain===1?'forearm':'hand'):lr==='tail'?'tailtip':lr==='head'?'headpart':'eartip';
    });
    // Axe de balancement (le membre tourne vers l'avant pour un angle positif), côté, phase.
    order.forEach(c=>{
      if(c===root)return;
      const L=crLen(c),limb=c.limb;
      c.side=Math.abs(limb.rel.dot(right))<.08?0:Math.sign(limb.rel.dot(right));
      c.long=Math.abs(limb.rel.dot(fwd))<.08?0:Math.sign(limb.rel.dot(fwd));
      const ax=new THREE.Vector3().crossVectors(c.d,fwd);
      if(limb.role==='leg'||ax.length()<.35*L)ax.copy(right);
      c.axis=ax.normalize();
    });
    const legs=order.filter(c=>c.role==='leg');
    const quad=legs.length>=3;
    order.forEach(c=>{
      if(c===root)return;
      const limb=c.limb;
      if(limb.role==='leg')c.phase=quad?(((limb.side>0)!==(limb.long>0))?Math.PI:0):(limb.side<0?Math.PI:0);
      else if(limb.role==='arm')c.phase=limb.side>0?Math.PI:0;      // le bras part à l'opposé de la jambe du même côté
      else c.phase=0;
    });
    A.legs=legs;A.hasLegs=legs.length>0;
    // Longueur de jambe (articulation → point le plus bas de la chaîne) : règle la cadence pour des pieds qui ne glissent pas.
    let total=0;
    legs.forEach(leg=>{const box=new THREE.Box3();const walk=c=>{box.union(c.bounds);c.children.forEach(walk);};walk(leg);total+=Math.max(.4,leg.joint.y-box.min.y);});
    A.legLen=legs.length?total/legs.length:Math.max(.5,A.size.y*.25);
    if(A.hasLegs){
      const f0=Math.min(2.3,Math.max(.9,1.45/Math.sqrt(A.legLen/1.5)));
      A.vWalk=Math.min(CRE.maxSpeed,Math.max(CRE.minSpeed,4*A.legLen*Math.sin(CRE.legSwing)*f0));
      A.freq=A.vWalk/(4*A.legLen*Math.sin(CRE.legSwing));
    }else{A.vWalk=1.5;A.freq=1.3;}
    A.hopH=Math.max(.12,A.size.y*.07);
    A.radius=Math.min(3,Math.max(.5,.5*Math.max(A.size.x,A.size.z)*.8));
    return A;
  }

  // ---------- Éveil : hiérarchie de pivots, pieds de contact, état initial ----------
  function crAwaken(component){
    if(component.some(o=>o.userData&&o.userData.creature))return {reason:'déjà vivante'};
    const A=crAnalyze(component);
    if(A.reason)return A;
    const cam_=(typeof cam!=='undefined'&&cam)?cam.position:null;
    let sign=1;
    const fv=A.footVote.x*A.fwdAxis.x+A.footVote.z*A.fwdAxis.z;
    if(Math.abs(fv)>.35)sign=fv>0?1:-1;                    // les pieds dépassent vers l'avant
    else if(cam_)sign=((cam_.x-A.root.com.x)*A.fwdAxis.x+(cam_.z-A.root.com.z)*A.fwdAxis.z)>=0?1:-1;   // sinon : face au joueur
    crAssign(A,A.fwdAxis.clone().multiplyScalar(sign));

    const P0=new THREE.Vector3((A.bounds.min.x+A.bounds.max.x)/2,A.bounds.min.y,(A.bounds.min.z+A.bounds.max.z)/2);
    const R=new THREE.Group();R.name='LEGO-Living-Creature';R.position.copy(P0);scene.add(R);R.updateMatrixWorld(true);
    A.R=R;A.P0=P0;A.R0inv=R.matrixWorld.clone().invert();A.Mup=R.matrixWorld.clone();
    A.parts=A.objects.slice();
    // Pose de repos DEBOUT : la pose posée par le joueur, remise d'aplomb par la rotation de normalisation (identité si elle était déjà droite).
    A.parts.forEach(o=>{o.updateWorldMatrix(true,false);o.userData.crRest=A.Nm.clone().multiply(o.matrixWorld);});
    A.COMl=A.root.com.clone().sub(P0);   // centre de masse dans le repère de la créature : pivot du redressement
    // Pivots : à l'articulation (au centre de masse pour le corps). Au repos toutes les rotations sont l'identité : local = différence de positions monde.
    A.order.forEach(c=>{
      c.pivot=new THREE.Group();
      c.pivotWorld=(c===A.root?c.com:c.joint).clone();
      const parentNode=c.parent?c.parent.pivot:R,parentWorld=c.parent?c.parent.pivotWorld:P0;
      parentNode.add(c.pivot);
      c.pivot.position.copy(c.pivotWorld).sub(parentWorld);
      c.restLocal=c.pivot.position.clone();
    });
    R.updateMatrixWorld(true);
    A.order.forEach(c=>{
      c.pivot.updateWorldMatrix(true,false);
      const inv=c.pivot.matrixWorld.clone().invert();
      c.parts.forEach(o=>{
        o.matrix.copy(inv).multiply(o.userData.crRest);o.matrix.decompose(o.position,o.quaternion,o.scale);
        if(o.parent)o.parent.remove(o);c.pivot.add(o);o.updateMatrixWorld(true);
      });
    });
    // Points extrêmes de chaque morceau (pour poser le corps sur le sol pendant le redressement).
    A.ext=[];
    A.order.forEach(c=>crExtremes(c.pts).forEach(p=>{const m=new THREE.Object3D();m.position.copy(p).sub(c.pivotWorld);c.pivot.add(m);A.ext.push(m);}));
    // Points de contact : le dessous des morceaux qui touchent le sol au repos (pieds).
    A.feet=[];
    const gmin=A.bounds.min.y;
    A.order.forEach(c=>{
      if(!A.hasLegs||c===A.root)return;   // sans jambes : pas de contrainte de pied (il sautille)
      if(c.role==='head'||c.role==='headpart'||c.role==='ear'||c.role==='eartip')return;
      if(c.bounds.min.y>gmin+.3)return;
      const b=c.bounds,cx=(b.min.x+b.max.x)/2,cz=(b.min.z+b.max.z)/2,k=.95;   // 4 points du dessous, à peine rentrés
      [[b.min.x,b.min.z],[b.max.x,b.min.z],[b.min.x,b.max.z],[b.max.x,b.max.z]].forEach(([x,z])=>{
        const m=new THREE.Object3D();
        m.position.set(cx+(x-cx)*k,b.min.y,cz+(z-cz)*k).sub(c.pivotWorld);
        c.pivot.add(m);m.userData.restY=b.min.y-P0.y;
        A.feet.push(m);
      });
    });
    A.samples=[[0,0],[.3*A.size.x,0],[-.3*A.size.x,0],[0,.3*A.size.z],[0,-.3*A.size.z]];
    // Enregistrement : pièces dynamiques (hors du monde statique, non saisissables, comptées par la synchro réseau).
    A.parts.forEach(o=>{
      placedCollisionData.delete(o);dynamicObjects.add(o);activeDynamic.add(o);o.userData.creature=A;
    });
    placementRevision++;lastCandidate=null;lastGhostState='';
    // État de vie.
    const world=currentWorld();
    A.x=P0.x;A.z=P0.z;A.heading=crAngle(A.fwd.x,A.fwd.z);A.target=A.heading;
    A.psi=0;A.t=0;A.phase=0;A.speed=0;A.vy=0;A.turnRate=0;A.blocked=0;A.home={x:P0.x,z:P0.z};
    A.intro={t:0,dur:A.tilt>CRE.tiltMin?Math.min(2.8,1.2+.55*A.tilt):0,from:A.Qn.clone().invert()};   // se redresse en ~1-3 s
    A.wake=0;
    A.state='idle';A.timer=.8+Math.random()*1.5;A.look=0;A.lookTarget=0;A.lookTimer=1;
    const g0=crGround(A,world,P0.y+CRE.stepUp);
    A.off=0;A.y=g0;   // le pied le plus bas est posé sur le sol (c.y) : le repère redressé ne garde pas la hauteur de la pose penchée
    creatures.add(A);crStart();
    crPose(A,0);   // pose initiale tout de suite (sinon une image de la pose redressée avant le premier tick)
    const n=r=>A.clusters.filter(c=>c.role===r).length;
    const bits=['corps'];
    if(n('head'))bits.push('tête');if(n('arm'))bits.push(n('arm')+' bras');if(n('leg'))bits.push(n('leg')+' jambe'+(n('leg')>1?'s':''));
    if(n('tail'))bits.push('queue');if(n('ear'))bits.push(n('ear')+' appendice'+(n('ear')>1?'s':''));
    if(A.upScores)console.info('[Créature] direction du haut (axe → score) :',A.upScores.join(' | '),'· inclinaison détectée',(A.tilt*57.3).toFixed(0)+'°');
    A.label=A.rigid?'Vivant (bloc rigide, aucune articulation) : il avance en sautillant':'Vivant ! '+bits.join(' · ')+' ('+A.clusters.length+' morceaux, '+A.parts.length+' pièces)';
    console.info('[Créature] '+A.label,A.clusters.map(c=>({role:c.role,pieces:c.parts.length})));
    return A;
  }

  // ---------- Le sol sous la créature ----------
  // Hauteur du sol sous la créature : le point le plus haut de son empreinte qu'elle peut gravir (marche d'au plus stepUp). Un relief plus haut est
  // un mur, pas un sol : on l'ignore (world.floor() ne borne pas le relief par maxY). Si TOUT est plus haut (posée dans un bloc), on prend le plus haut.
  function crGround(c,world,maxY){
    const cs=Math.cos(c.psi||0),sn=Math.sin(c.psi||0);let h=-Infinity,any=-Infinity;
    for(const s of c.samples||[[0,0]]){
      const g=world.floor(c.x+s[0]*cs+s[1]*sn,maxY,c.z-s[0]*sn+s[1]*cs);
      if(g>any)any=g;
      if(g<=maxY+.02&&g>h)h=g;
    }
    return h>-Infinity?h:any;
  }
  // Peut-on faire un pas vers (nx,nz), cap h ? Refus : vide trop profond, marche trop haute, mur, autre créature.
  function crPassable(c,world,nx,nz,h){
    const dx=Math.sin(h),dz=Math.cos(h),r=c.radius,H=c.size.y,y=c.y;
    for(const [f,l] of [[0,0],[.8*r,0],[.5*r,.6*r],[.5*r,-.6*r]]){
      const px=nx+dx*f+dz*l,pz=nz+dz*f-dx*l;
      if(world.floor(px,y+CRE.stepUp,pz)<y-CRE.maxDrop)return false;                 // vide
      if(f>0&&world.floor(px,y+H,pz)>y+CRE.stepUp+.02)return false;                   // obstacle plus haut qu'une marche
    }
    for(const hs of [y+CRE.stepUp+.2,y+H*.55]){
      const k=world.contact(nx+dx*r*.5,hs,nz+dz*r*.5,r*.6);
      if(k&&Math.abs(k.ny)<.7&&(k.nx*dx+k.nz*dz)<-.15)return false;                    // mur de face
    }
    for(const o of creatures){
      if(o===c)continue;
      const ox=nx-o.x,oz=nz-o.z,min=(c.radius+o.radius)*.9;
      if(ox*ox+oz*oz<min*min&&ox*(c.x-o.x)+oz*(c.z-o.z)<ox*ox+oz*oz)return false;      // se rapproche d'une autre créature
    }
    return true;
  }

  // ---------- 3. IA d'errance ----------
  function crThink(c,dt,world){
    c.t+=dt;c.timer-=dt;c.lookTimer-=dt;
    if(c.intro&&c.intro.t<c.intro.dur){   // il se redresse : pas encore de marche
      c.intro.t+=dt;c.speed=0;c.turnRate=0;c.state='idle';c.timer=Math.max(c.timer,.5);
      crSettle(c,world,dt);return;
    }
    if(c.state==='idle'){
      if(c.timer<=0){
        c.state='walk';c.timer=2.5+Math.random()*5;
        const far=Math.hypot(c.x-c.home.x,c.z-c.home.z)>CRE.leash;   // trop loin de son point de départ : il rentre (le monde est infini)
        c.target=far?crAngle(c.home.x-c.x,c.home.z-c.z)+(Math.random()-.5)*1.2:c.heading+(Math.random()-.5)*4.2;
      }
    }else if(c.timer<=0){c.state='idle';c.timer=1+Math.random()*2.5;}
    const walking=c.state==='walk';
    const err=crDiff(c.target,c.heading);
    if(walking){const turn=Math.min(Math.abs(err),3*dt)*Math.sign(err);c.heading+=turn;c.turnRate=turn/Math.max(dt,1e-4);}
    else c.turnRate*=.85;
    const facing=walking?Math.max(0,1-Math.abs(crDiff(c.target,c.heading))/1.2):0;
    c.speed=crApproach(c.speed,walking?c.vWalk*facing:0,(walking?5:8)*dt);
    if(c.speed>.01){
      const step=c.speed*dt;let moved=false;
      for(const off of [0,.5,-.5,1,-1,1.6,-1.6]){
        const h=c.heading+off;
        if(crPassable(c,world,c.x+Math.sin(h)*step,c.z+Math.cos(h)*step,h)){
          c.x+=Math.sin(h)*step;c.z+=Math.cos(h)*step;
          if(off){c.heading+=Math.sign(off)*Math.min(Math.abs(off),4*dt);c.target=c.heading;}
          moved=true;break;
        }
      }
      if(moved)c.blocked=0;
      else{   // coincée : on s'arrête et on choisit une autre direction
        c.speed=0;c.blocked+=dt;
        if(c.blocked>.15){c.target=c.heading+(Math.random()<.5?-1:1)*(1.2+Math.random()*1.8);c.blocked=0;c.timer=Math.max(c.timer,1.5);}
      }
    }
    // Regard : vers le joueur quand il est près et que la créature se repose, sinon il flâne.
    let lookT=c.lookTarget;
    const cp=(typeof cam!=='undefined'&&cam)?cam.position:null;
    if(cp&&!walking&&(cp.x-c.x)*(cp.x-c.x)+(cp.z-c.z)*(cp.z-c.z)<18*18)lookT=Math.max(-.9,Math.min(.9,crDiff(crAngle(cp.x-c.x,cp.z-c.z),c.heading)));
    else if(c.lookTimer<=0){c.lookTarget=(Math.random()-.5)*1.1;c.lookTimer=1.2+Math.random()*2.5;lookT=c.lookTarget;}
    c.look+=(lookT-c.look)*Math.min(1,dt*4);
    crSettle(c,world,dt);
  }
  // Sol : on monte les marches, on tombe dans les trous.
  function crSettle(c,world,dt){
    const h=crGround(c,world,c.y+CRE.stepUp);
    if(h>c.y){c.y=Math.min(h,c.y+10*dt);c.vy=0;}
    else if(h<c.y-.002){c.vy-=CRE.gravity*dt;c.y+=c.vy*dt;if(c.y<h){c.y=h;c.vy=0;}}
    else{c.vy=0;c.y=h;}
  }

  // ---------- Animation : pose de chaque pivot, puis hauteur du corps pour que le pied le plus bas touche le sol ----------
  function crPose(c,dt){
    const t=c.t,w=Math.min(1,c.speed/Math.max(c.vWalk,1e-3)),amp=Math.min(1,w*1.6),ph=c.phase;
    const wake=c.intro&&c.intro.t<c.intro.dur?Math.sin(Math.PI*c.intro.t/c.intro.dur):0;   // membres qui s'agitent pendant le redressement
    let fe=c.freq*w;
    if(c.hasLegs&&amp>.05)fe=Math.min(3,c.speed/(4*c.legLen*Math.sin(CRE.legSwing*amp)));
    c.phase=(c.phase+2*Math.PI*fe*dt)%(2*Math.PI*1000);
    const P=c.phase,up=c.up;
    const rp=c.root.pivot;
    rp.position.copy(c.root.restLocal);rp.quaternion.identity();
    crRot(rp.quaternion,c.right,-.07*w);                                  // se penche vers l'avant
    crRot(rp.quaternion,up,.12*amp*Math.sin(P));                          // épaules et hanches se contrarient
    crRot(rp.quaternion,c.fwd,.04*amp*Math.sin(P+Math.PI/2)-.05*Math.max(-1,Math.min(1,c.turnRate*.3)));
    if(!c.hasLegs){                                                       // pas de jambes : il sautille / se dandine
      rp.position.y+=c.hopH*Math.abs(Math.sin(P))*amp;
      crRot(rp.quaternion,c.fwd,.1*amp*Math.sin(P));
    }
    for(const cl of c.order){
      if(cl===c.root)continue;
      const q=cl.pivot.quaternion;q.identity();cl.angle=0;
      switch(cl.role){
        case 'leg':{const a=CRE.legSwing*amp*Math.sin(P+cl.phase)+.3*wake*Math.sin(t*7+cl.seed);crRot(q,cl.axis,a);cl.cum=a;break;}
        case 'shin':{const k=-.95*amp*Math.max(0,Math.cos(P+cl.phase));crRot(q,cl.axis,k);cl.cum=(cl.parent.cum||0)+k;break;}
        case 'foot':{const f=-.9*(cl.parent.cum||0);crRot(q,cl.axis,f);cl.cum=(cl.parent.cum||0)+f;break;}
        case 'arm':crRot(q,cl.axis,CRE.armSwing*amp*Math.sin(P+cl.phase)+.6*wake*Math.sin(t*8+cl.seed)+(1-amp)*.07*Math.sin(t*1.4+cl.seed));break;
        case 'forearm':crRot(q,cl.axis,.18+.5*amp*(.5+.5*Math.sin(P+cl.phase+Math.PI/2))+(1-amp)*.05*Math.sin(t*1.9+cl.seed));break;
        case 'hand':crRot(q,cl.axis,.25*amp*Math.sin(2*P+cl.seed)+.05*Math.sin(t*2.3+cl.seed));break;
        case 'head':crRot(q,up,c.look);crRot(q,c.right,.05*amp*Math.sin(2*P)+.04*Math.sin(t*.9+cl.seed));break;
        case 'headpart':crRot(q,up,.06*Math.sin(t*1.7+cl.seed));break;
        case 'tail':crRot(q,up,.45*(.3+.7*amp)*Math.sin(t*(2+2*amp)+cl.seed));crRot(q,c.right,.12*Math.sin(t*1.7+cl.seed));break;
        case 'tailtip':crRot(q,up,.35*(.3+.7*amp)*Math.sin(t*(2+2*amp)+cl.seed-.8));break;
        case 'ear':crRot(q,c.fwd,(cl.side||1)*(.18*(.3+.7*amp)*Math.sin(t*3+cl.seed)+.12*amp*Math.sin(2*P)));break;
        case 'eartip':crRot(q,c.fwd,(cl.side||1)*.2*(.3+.7*amp)*Math.sin(t*3+cl.seed-.7));break;
      }
    }
    c.psi=c.heading-crAngle(c.fwd.x,c.fwd.z);
    // 1) Pose debout (celle qui sert aux pieds, à la sauvegarde et au gel).
    c.R.quaternion.setFromAxisAngle(up,c.psi);c.R.position.set(c.x,0,c.z);c.R.updateMatrixWorld(true);
    let drop=0;
    if(c.feet.length){
      drop=Infinity;
      for(const m of c.feet){m.getWorldPosition(_crV);const delta=_crV.y-m.userData.restY;if(delta<drop)drop=delta;}
    }
    c.R.position.y=c.y+c.off-drop;c.R.updateMatrixWorld(true);
    c.Mup.copy(c.R.matrixWorld);
    // 2) Redressement : tant qu'il se relève, le corps tourne autour de son centre de masse, du « penché » vers le debout, en restant posé sur le sol.
    const it=c.intro;
    if(it&&it.t<it.dur){
      const k=it.t/it.dur,e=k*k*(3-2*k);
      const yaw=_crQ.clone().setFromAxisAngle(up,c.psi),qt=new THREE.Quaternion().copy(it.from).slerp(_crQ2.identity(),e),q=yaw.clone().multiply(qt);
      const com=c.COMl.clone().applyQuaternion(yaw).add(c.R.position);          // centre de masse debout
      c.R.quaternion.copy(q);c.R.position.copy(com).sub(c.COMl.clone().applyQuaternion(q));c.R.updateMatrixWorld(true);
      let lo=Infinity;
      for(const m of c.ext){m.getWorldPosition(_crV);if(_crV.y<lo)lo=_crV.y;}
      const w=Math.max(0,(k-.75)/.25),yFix=c.R.position.y+(c.y-lo);
      c.R.position.y=yFix*(1-w*w)+(c.Mup.elements[13])*(w*w);
      c.R.updateMatrixWorld(true);
    }
  }

  function crTick(c,dt,world){
    if(c.parts.some(o=>placed.get(o.userData.placementId)!==o)){crFreeze(c,true);return;}   // une pièce a été retirée : elle meurt
    crThink(c,dt,world);
    crPose(c,dt);
  }

  let crRaf=0,crLastTime=0;
  function crLoop(now){
    crRaf=creatures.size?requestAnimationFrame(crLoop):0;
    const dt=Math.min(.05,Math.max(0,(now-crLastTime)/1000)||.016);crLastTime=now;
    if(!creatures.size)return;
    const world=currentWorld();
    for(const c of [...creatures]){
      try{crTick(c,dt,world);}
      catch(error){console.warn('[Créature] arrêt sur erreur :',error);try{crFreeze(c,true);}catch(_){creatures.delete(c);}}
    }
  }
  function crStart(){if(!crRaf){crLastTime=performance.now();crRaf=requestAnimationFrame(crLoop);}}

  // ---------- Retour à une construction ordinaire ----------
  // Matrice monde d'une pièce de la créature en pose de REPOS (membres droits), à l'endroit et dans la direction actuels :
  // c'est ce qu'on sauvegarde et ce qu'on envoie au réseau (une pose de marche figée dans une sauvegarde n'aurait aucun sens).
  function crRestMatrix(object){
    const c=object.userData.creature;
    return new THREE.Matrix4().copy(c.Mup).multiply(c.R0inv).multiply(object.userData.crRest);
  }
  function crFreeze(c){
    if(!creatures.has(c))return false;
    creatures.delete(c);
    scene.updateMatrixWorld(true);
    const T=new THREE.Matrix4().copy(c.Mup).multiply(c.R0inv);
    const alive=[];
    c.parts.forEach(o=>{
      const kept=placed.get(o.userData.placementId)===o;
      if(kept){
        o.matrix.copy(T).multiply(o.userData.crRest);
        o.matrix.decompose(o.position,o.quaternion,o.scale);
        scene.add(o);o.updateMatrixWorld(true);alive.push(o);
      }
      dynamicObjects.delete(o);activeDynamic.delete(o);placedCollisionData.delete(o);
      delete o.userData.creature;delete o.userData.crRest;
    });
    scene.remove(c.R);
    if(alive.length)restExactly(alive);
    placementRevision++;lastCandidate=null;lastGhostState='';
    detachUnsupportedAssemblies();   // abîmée ou en équilibre précaire : les morceaux retombent normalement
    return true;
  }
  function crFlip(c){crAssign(c,c.fwd.clone().negate());c.heading+=Math.PI;c.target=c.heading;}

  // ---------- Touche K ----------
  function crAimed(){
    const locked=document.pointerLockElement===renderer.domElement,sx=mouse.x,sy=mouse.y;
    if(locked)mouse.set(0,0);          // en vue à la première personne la visée est le centre de l'écran
    try{return aimedPlacedObject();}finally{mouse.set(sx,sy);}
  }
  function crToggleAimed(flip){
    if(grab||pendingAssembly)return;
    const root=crAimed();
    if(!root){buildHint('K : visez une construction articulée pour la rendre vivante',2400);return;}
    const alive=root.userData.creature;
    if(alive){
      if(flip){crFlip(alive);buildHint('Créature retournée : l\u2019avant est de l\u2019autre côté',1800);}
      else{crFreeze(alive);buildHint('La créature se fige : c\u2019est de nouveau une construction · K pour la réveiller',2400);}
      return;
    }
    const component=connectedPartsOf(root).filter(o=>o.parent===scene&&placed.get(o.userData.placementId)===o);
    const result=crAwaken(component);
    if(result.reason)buildHint('Impossible de la rendre vivante : '+result.reason,3000);
    else buildHint(result.label+' · K : figer · Maj + K : inverser l\u2019avant',5000);
  }

