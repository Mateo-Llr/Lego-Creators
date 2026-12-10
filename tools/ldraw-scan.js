// ==========================================================================
// ldraw-scan.js — scanner de connecteurs lisant la STRUCTURE des fichiers .dat (et non le maillage aplati).
//
// Pourquoi : LDraw construit chaque pièce à partir de primitives normalisées (stud.dat, stug-2x2.dat, axle.dat,
// axlehole.dat, peghole.dat, connect.dat, confric*.dat…). Leur présence, leur matrice et leur échelle donnent
// la position, l'axe, la longueur et le sens EXACTS de chaque tenon / axe / trou / pion — y compris sur les
// faces latérales (SNOT) et à l'intérieur de la pièce — sans rayons, sans tolérances, sans cas particuliers.
//
// API (navigateur ou Node) :
//   LDrawScan.scan(text, resolve) -> Promise<{connectors, unknown, studCount}>
//     text    : contenu du .dat de la pièce
//     resolve : async (ref) => texte | null   (ref = nom tel qu'écrit dans le .dat, ex. 's\\3001s01.dat')
//   LDrawScan.merge(analysis, result) : fusionne dans l'analyse de connectors.js (voir plus bas)
//   LDrawScan.makeResolver(entry, base='assets/ldraw/') : résolveur navigateur (même arborescence que part-builder)
//
// Repère : celui du fichier LDraw (Y vers le bas), identique à celui de BrickConnectors.analyze().
// Convention (identique à connectors.js) : un tenon / axe est positionné à son BOUT, axe sortant ;
// un trou à son OUVERTURE, axe sortant ; `depth` = longueur d'emboîtement.
// ==========================================================================
(()=>{
  'use strict';

  // ---------- Algèbre minimale : matrice LDraw = [x,y,z, a,b,c, d,e,f, g,h,i] ----------
  const IDENT=[0,0,0,1,0,0,0,1,0,0,0,1];
  const mul=(P,C)=>{
    const [px,py,pz,a,b,c,d,e,f,g,h,i]=P,[cx,cy,cz,A,B,C2,D,E,F,G,H,I2]=C;
    return [a*cx+b*cy+c*cz+px,d*cx+e*cy+f*cz+py,g*cx+h*cy+i*cz+pz,
      a*A+b*D+c*G,a*B+b*E+c*H,a*C2+b*F+c*I2,
      d*A+e*D+f*G,d*B+e*E+f*H,d*C2+e*F+f*I2,
      g*A+h*D+i*G,g*B+h*E+i*H,g*C2+h*F+i*I2];
  };
  const point=(M,x,y,z)=>[M[3]*x+M[4]*y+M[5]*z+M[0],M[6]*x+M[7]*y+M[8]*z+M[1],M[9]*x+M[10]*y+M[11]*z+M[2]];
  const dir=(M,x,y,z)=>[M[3]*x+M[4]*y+M[5]*z,M[6]*x+M[7]*y+M[8]*z,M[9]*x+M[10]*y+M[11]*z];
  const len=v=>Math.hypot(v[0],v[1],v[2]);
  const unit=v=>{const l=len(v)||1;return v.map(x=>x/l);};
  const round=(v,k=1e4)=>v.map(x=>Math.round(x*k)/k+0);
  const upFor=axis=>Math.abs(axis[1])>.9?[0,0,1]:[0,1,0];

  // ---------- Primitives reconnues ----------
  const STUD_LEAVES=/^(stud|stud2|stud2a|stud6|stud6a|stud9|stud10|stud13|stud15|stud17)$/;   // tenon rond Ø12 (hauteur 4) : plein, ouvert, tronqué
  const OPEN_STUD_LEAF=/^stud2a?$/;                              // tenon OUVERT : son alésage (rayon 4) traverse la plaque de part en part → creux de dessous à déclarer (voir « creux sous tenon ouvert »)
  const AXLE_LEAF=/^axle$/;
// Bibliothèque LDraw 2025-09 : les axes (3705, 3706…) ne sont plus un axle.dat étiré mais DEUX embouts biseautés axleend2.dat (un à chaque bout,
// origine = bout de l'axe, fût vers +Y local) + un axlehol8.dat étiré (arêtes seules). La longueur de l'axe = distance entre les deux embouts.
const AXLEEND_LEAF=/^axleend2$/;                                    // axe en croix, Y 0→1 (à l'échelle de la longueur)
  const AXLEHOLE_LEAF=/^(axlehole|axlehol4|axlehol5|axl2hole|axl3hole|axl4hole)$/;
const AXLETOOTH_LEAF=/^axlehol6$/;                           // dent seule : un trou d'axe est tracé par ≥ 3 dents (engrenages coniques 6589…)        // trou d'axe, Y 0→1 (axlehol2/3/6/7/8/9 = simples arêtes décoratives)
  const PEGHOLE_LEAF=/^peghole$/;                              // lamage d'un trou de pion (ouverture), creuse vers +Y
  const UNDERSIDE_TUBE_LEAF=/^stud4a?$/;                        // tube creux System sous la pièce : ouverture à y=-4, fût vers +Y local
  const PIN_LEAF=/^(connect\d*|confric\w*)$/;                  // demi-pion Technic (collerette en y=0, bout en y<0)
  // Décor / volumes seuls : inutile d'y descendre (aucun connecteur dedans).
  const GEOMETRY_ONLY=/^(\d+-\d+\w*|box\w*|rect\w*|ring\w*|rin\w*|disc\w*|ndis\w*|cyli\w*|edge\w*|tri\w*|sphe\w*|tang\w*|chrd\w*|cone\w*|con\d\w*|tor\w*|t\d\w*|npeghol\w*|stud3\w*|stud4\w*|stud5|stud7|stud8|stud11|stud12|stud14|stud16|stud19|stud20|stud21|logo\w*|tooth\w*|cylj\w*|beamhol\w*x|wpinhol\w*)$/;
  // Primitives « tenon » connues mais volontairement ignorées (tubes de dessous, Duplo, Scala…) : pas des tenons Ø12 System.
  const KNOWN_NON_STUD=/^(stud3\w*|stud4\w*|stud5|stud7|stud8|stud11|stud12|stud14|stud16|stud19|stud20|stud21|stud18a?)$/;

  const sameLine=(a,b)=>{
    const dot=a.axis[0]*b.axis[0]+a.axis[1]*b.axis[1]+a.axis[2]*b.axis[2];
    if(Math.abs(Math.abs(dot)-1)>1e-3)return false;
    const d=a.position.map((v,i)=>v-b.position[i]),along=d[0]*a.axis[0]+d[1]*a.axis[1]+d[2]*a.axis[2];
    return len(d.map((v,i)=>v-along*a.axis[i]))<1;
  };

  const baseName=ref=>ref.replace(/\\/g,'/').split('/').pop().replace(/\.dat$/i,'').toLowerCase();

  function parse(text){
    const out=[];
    for(const raw of String(text).split(/\r?\n/)){
      const f=raw.trim().split(/\s+/);
      if(f[0]!=='1'||f.length<15)continue;
      const n=f.slice(2,14).map(Number);
      if(n.some(x=>!Number.isFinite(x)))continue;
      out.push({m:n,ref:f.slice(14).join(' ')});
    }
    return out;
  }

  async function scan(text,resolve,options={}){
    const maxDepth=options.maxDepth||14,cache=new Map(),bboxCache=new Map();
    const pegholes=[],found=[],unknown=new Set(),teeth=new Map(),axleEnds=[],openStuds=[],texts=new Map();
    let studCount=0;

    const lines=async ref=>{
      const key=ref.replace(/\\/g,'/').toLowerCase();
      if(cache.has(key))return cache.get(key);
      let t=null;try{t=await resolve(ref);}catch(_){}
      const p=t?parse(t):null;cache.set(key,p);if(!p)unknown.add(key);else texts.set(key,t);return p;
    };

    // Bout d'un pion (y minimal de la primitive), mesuré une fois par primitive.
    async function pinTip(ref){
      const key=baseName(ref);if(bboxCache.has(key))return bboxCache.get(key);
      let tip=0;
      const walk=async(r,M,depth)=>{
        if(depth>8)return;
        const ls=await lines(r);if(!ls)return;
        for(const l of ls){
          const C=mul(M,[l.m[0],l.m[1],l.m[2],...l.m.slice(3)]);
          const name=baseName(l.ref);
          // Le fût est un cylindre 4-4cyli de rayon 6 : on mesure le sommet de tout 4-4cyli / 3-8cyli ≥ rayon 3 sous l'axe Y local.
          if(/^(\d)-(\d)cyli$/.test(name)){
            const p0=point(C,0,0,0),p1=point(C,0,1,0);
            const r=Math.hypot(C[3],C[6],C[9]);
            if(r>=3.5)tip=Math.min(tip,p0[1],p1[1]);
          }else if(!GEOMETRY_ONLY.test(name))await walk(l.ref,C,depth+1);
        }
      };
      await walk(ref,IDENT,0);
      if(tip>=-1)tip=-20;                                            // repli : demi-pion standard de 20 LDU
      bboxCache.set(key,tip);return tip;
    }

    async function visit(ls,M,depth){
      if(depth>maxDepth)return;
      for(const l of ls){
        const C=mul(M,[l.m[0],l.m[1],l.m[2],...l.m.slice(3)]);
        const name=baseName(l.ref);
        const sy=len(dir(C,0,1,0));
        if(STUD_LEAVES.test(name)){
          studCount++;
          found.push({type:'stud',role:'output',position:point(C,0,-4,0),axis:unit(dir(C,0,-1,0)),radius:6,depth:4*sy,source:name});
          if(OPEN_STUD_LEAF.test(name))openStuds.push({base:point(C,0,0,0),up:unit(dir(C,0,-1,0))});   // creux de dessous décidé après le scan (voir plus bas)
        }else if(AXLE_LEAF.test(name)){
          const L=sy,a=unit(dir(C,0,1,0));
          found.push({type:'axle',role:'output',rod:true,position:point(C,0,0,0),axis:a.map(x=>-x),radius:6,depth:L,source:name});
          found.push({type:'axle',role:'output',rod:true,position:point(C,0,1,0),axis:a,radius:6,depth:L,source:name});
        }else if(AXLEEND_LEAF.test(name)){
          axleEnds.push({position:point(C,0,0,0),axis:unit(dir(C,0,-1,0))});
        }else if(AXLEHOLE_LEAF.test(name)){
          const L=sy,a=unit(dir(C,0,1,0));
          found.push({type:'axlehole',role:'input',hole:true,position:point(C,0,0,0),axis:a.map(x=>-x),radius:6,depth:L,source:name});
          found.push({type:'axlehole',role:'input',hole:true,position:point(C,0,1,0),axis:a,radius:6,depth:L,source:name});
        }else if(AXLETOOTH_LEAF.test(name)){
          const a=unit(dir(C,0,1,0)),p0=point(C,0,0,0),key=a.map(v=>Math.round(Math.abs(v))).join()+'|'+[0,1,2].filter(i=>Math.abs(a[i])<.5).map(i=>Math.round(p0[i])).join();
          const e=teeth.get(key)||{n:0,a,p0,L:sy};e.n++;teeth.set(key,e);
        }else if(PEGHOLE_LEAF.test(name)){
          pegholes.push({position:point(C,0,0,0),axis:unit(dir(C,0,-1,0))});
        }else if(UNDERSIDE_TUBE_LEAF.test(name)){
          // stud4 / stud4a est un tube creux de 4 LDU orienté vers -Y dans son repère local.
          // Son ouverture est donc au point y=-4 ; toutes les translations/rotations/échelles
          // parentes sont déjà incluses dans C. Le vecteur sortant de l'ouverture est -Y local.
          const axis=unit(dir(C,0,-1,0));
          found.push({type:'socket',role:'input',hole:true,undersideTube:true,position:point(C,0,-4,0),axis,radius:6,depth:4*sy,source:name});
        }else if(PIN_LEAF.test(name)){
          const tip=await pinTip(l.ref);
          found.push({type:'stud',role:'output',rod:true,position:point(C,0,tip,0),axis:unit(dir(C,0,-1,0)),radius:6,depth:-tip*sy,source:name});
        }else if(KNOWN_NON_STUD.test(name)||GEOMETRY_ONLY.test(name)&&!/^s[\\/]/i.test(l.ref)){
          // rien : tube, Duplo, volume, décor
        }else{
          const sub=await lines(l.ref);
          if(sub)await visit(sub,C,depth+1);
        }
      }
    }
    await visit(parse(text),IDENT,0);

    // Creux sous tenon ouvert (35480, 77850, 85861…) : l'alésage du tenon traverse la plaque, le maillage ne voit alors aucun plafond sous lui
    // et rejette le creux. On ne le déclare QUE si la pièce est une plaque simple, vérifiée sur sa géométrie réelle : tous les sommets (hors tenons)
    // tiennent sur 8 LDU le long de l'axe du tenon, et la base du tenon est sur la face la plus haute. Sinon (fond de 4 LDU d'un châssis, tenon latéral
    // sur une paroi, tenon à mi-hauteur…) le « dessous » n'est pas à 8 LDU et un creux déclaré serait faux (3385 : 42 faux creux, poses refusées).
    // Géométrie illisible (sous-fichier manquant) : on ne déclare rien. Marqué « underStud » : merge() ne le garde que si le maillage n'a rien trouvé.
    if(openStuds.length&&!unknown.size){
      const verts=[],seen=new Set();
      const geo=async(ref,M,depth)=>{
        if(depth>maxDepth)return;
        const key=ref&&ref.replace(/\\/g,'/').toLowerCase();
        if(ref&&!cache.has(key))await lines(ref);
        const t=ref?texts.get(key):text;if(!t)return;
        for(const raw of t.split(/\r?\n/)){
          const f=raw.trim().split(/\s+/),k=f[0];
          if(k==='1'&&f.length>=15){
            const n=f.slice(2,14).map(Number);if(n.some(x=>!Number.isFinite(x)))continue;
            const r=f.slice(14).join(' '),b=baseName(r);
            if(STUD_LEAVES.test(b)||UNDERSIDE_TUBE_LEAF.test(b)||PIN_LEAF.test(b))continue;   // tenons, tubes, pions : pas la coque de la plaque
            await geo(r,mul(M,n),depth+1);
          }else if(k==='2'||k==='3'||k==='4'||k==='5'){
            const nv=k==='2'||k==='5'?2:+k;
            const c=f.slice(2,2+3*nv).map(Number);
            if(c.length===3*nv&&c.every(Number.isFinite))for(let i=0;i<nv;i++)verts.push(point(M,c[3*i],c[3*i+1],c[3*i+2]));
          }
        }
      };
      await geo(null,IDENT,0);
      openStuds.forEach(o=>{
        const k=[0,1,2].find(i=>Math.abs(Math.abs(o.up[i])-1)<1e-3);if(k===undefined||!verts.length)return;
        const sg=o.up[k],ts=verts.map(v=>v[k]*sg),top=Math.max(...ts),bottom=Math.min(...ts),baseT=o.base[k]*sg;
        if(Math.abs(baseT-top)>.5||Math.abs((top-bottom)-8)>.5)return;
        const down=o.up.map(x=>-x);
        found.push({type:'socket',role:'input',hole:true,underStud:true,position:o.base.map((v,i)=>v+down[i]*8),axis:down,radius:6,depth:4,source:'stud2-underside'});
      });
    }

    // Embouts d'axe : profondeur = distance jusqu'à l'embout opposé, aligné et tourné en sens inverse (axe complet) ; sans vis-à-vis : 8 LDU par défaut.
    for(const e of axleEnds){
      let depth=0;
      for(const o of axleEnds){
        if(o===e)continue;
        const d=o.position.map((v,i)=>v-e.position[i]),along=-(d[0]*e.axis[0]+d[1]*e.axis[1]+d[2]*e.axis[2]);
        const side=d.map((v,i)=>v+along*e.axis[i]);
        if(along>1&&len(side)<.5&&o.axis.every((v,i)=>Math.abs(v+e.axis[i])<1e-3))depth=Math.max(depth,along);
      }
      found.push({type:'axle',role:'output',rod:true,position:e.position,axis:e.axis,radius:6,depth:depth||8,source:'axleend2'});
    }
    teeth.forEach(e=>{if(e.n<3)return;
      found.push({type:'axlehole',role:'input',hole:true,position:e.p0,axis:e.a.map(x=>-x),radius:6,depth:e.L,source:'axlehol6'});
      found.push({type:'axlehole',role:'input',hole:true,position:e.p0.map((v,i)=>v+e.a[i]*e.L),axis:e.a,radius:6,depth:e.L,source:'axlehol6'});});
    // Trous de pion : chaque peghole est une ouverture ; la profondeur est la distance à l'ouverture opposée
    // alignée (trou traversant). Sans vis-à-vis : trou borgne, profondeur laissée à la détection par maillage.
    for(const h of pegholes){
      let depth=0;
      for(const o of pegholes){
        if(o===h)continue;
        const d=o.position.map((v,i)=>v-h.position[i]),along=d[0]*h.axis[0]+d[1]*h.axis[1]+d[2]*h.axis[2];
        const side=d.map((v,i)=>v-along*h.axis[i]);
        if(along<-1&&len(side)<.5&&o.axis.every((v,i)=>Math.abs(v+h.axis[i])<1e-3))depth=Math.max(depth,-along);
      }
      found.push({type:'socket',role:'input',hole:true,position:h.position,axis:h.axis,radius:6,depth:depth||0,blind:!depth,source:'peghole'});
    }

    // Normalisation + dédoublonnage (même type, même position, même axe).
    const connectors=[];
    found.forEach(c=>{
      const position=round(c.position,1e3),axis=round(c.axis,1e3);
      const dup=connectors.find(o=>o.type===c.type&&o.role===c.role&&!!o.rod===!!c.rod&&o.axis.every((v,i)=>Math.abs(v-axis[i])<1e-3)&&o.position.every((v,i)=>Math.abs(v-position[i])<.15));
      if(dup){if((c.depth||0)>(dup.depth||0))dup.depth=c.depth;return;}
      connectors.push({name:'src-'+c.type+'-'+connectors.length,face:'source',type:c.type,role:c.role,rod:!!c.rod,hole:!!c.hole,blind:!!c.blind,
        position,axis,up:upFor(axis),radius:c.radius,diameter:c.radius*2,depth:Math.round((c.depth||0)*1e3)/1e3,confidence:2,undersideTube:!!c.undersideTube,underStud:!!c.underStud,fromSource:true});
    });
    // Pions empilés sur une même droite et dans le même sens (ex. 6558 : confric6 + confric8) : seul le plus long a un sens physique.
    const kept=connectors.filter(c=>!c.rod||c.type!=='stud'||!connectors.some(o=>o!==c&&o.rod&&o.type==='stud'&&
      o.axis.every((v,i)=>Math.abs(v-c.axis[i])<1e-3)&&sameLine(o,c)&&(o.depth>c.depth+1e-6||(Math.abs(o.depth-c.depth)<=1e-6&&connectors.indexOf(o)<connectors.indexOf(c)))));
    return {connectors:kept,unknown:[...unknown],studCount};
  }

  // ---------- Fusion avec l'analyse par maillage ----------
  // Règle : la source fait foi pour ce qu'elle décrit exactement (tenons ronds, axes, trous d'axe, pions, trous de pion).
  //  1. Tout connecteur du maillage sur la même droite, de même famille, est remplacé (la source donne la bonne profondeur / le bon sens).
  //  2. Les « tenons » du maillage que la source ne confirme pas sont des fantômes (anneaux de nervures, bases de tenons…) et sont retirés,
  //     SAUF si un sous-fichier n'a pas pu être lu (alors la source est incomplète et on ne supprime rien).
  // Tous les sockets appartiennent à la même famille de fusion : le maillage peut omettre `hole`
  // alors que la source LDraw le renseigne. Le type + l'axe + la droite suffisent pour rapprocher les deux.
  const FAMILY=c=>c.type==='axle'?'axle':c.type==='axlehole'?'axlehole':c.type==='stud'&&c.rod?'pin':c.type==='stud'?'stud':c.type==='socket'?'hole':null;
  function merge(analysis,result){
    if(!analysis||!result||!result.connectors.length)return analysis;
    const complete=result.unknown.length===0;
    // Creux sous tenon ouvert : simple repli, jamais prioritaire sur le maillage (traité en fin de fonction).
    const fallbacks=result.connectors.filter(c=>c.underStud);
    result={...result,connectors:result.connectors.filter(c=>!c.underStud)};
    const fams=new Set(result.connectors.map(FAMILY));
    const sourceStuds=result.connectors.filter(c=>FAMILY(c)==='stud');
    // Tenon ouvert (stud2a…) : le maillage voit le trou du sommet comme un « pion » (rod) et un « clip » de rayon 4.
    // La source décrit un vrai tenon sur cette droite : ces échos sont retirés (sauf déclarations du catalogue).
    if(complete&&sourceStuds.length){
      analysis.connectors=analysis.connectors.filter(m=>{
        if(m.face==='catalog')return true;
        const onStud=sourceStuds.some(s=>sameLine(s,m));
        if(m.type==='stud'&&m.rod&&onStud)return false;
        if(m.type==='clip'&&onStud)return false;
        return true;
      });
    }
    analysis.connectors=analysis.connectors.filter(m=>{
      const fam=FAMILY(m);if(!fam)return true;
      const twin=result.connectors.find(s=>FAMILY(s)===fam&&sameLine(s,m)&&(fam==='stud'||fam==='pin'||fam==='axle'||fam==='axlehole'||fam==='hole'));
      if(twin)return false;                                                                    // remplacé par la version exacte
      // Un connecteur « pion » ou « tenon » du maillage proche d'une droite source de la même famille est un écho.
      if(fam==='stud'&&complete&&sourceStuds.length&&m.role==='output'&&(m.depth||0)<=4.5&&m.face!=='catalog')return false;
      if((fam==='axle'||fam==='axlehole')&&complete&&fams.has(fam)&&m.face!=='catalog')return false;
      return true;
    });
    // Trous borgnes : on garde la profondeur mesurée par le maillage sur la même droite si la source n'en a pas.
    result.connectors.forEach(s=>{if(s.blind&&!s.depth)s.depth=4;});
    analysis.connectors.push(...result.connectors);
    // Creux sous tenon ouvert : ajouté seulement si le maillage (ou le catalogue) n'a aucun creux à cette ouverture (±5 LDU le long de l'axe ;
    // le trou du sommet du tenon, 12 LDU plus loin, ne compte pas). Ainsi les pièces déjà bien détectées ne changent pas.
    let underStud=0;
    fallbacks.forEach(f=>{
      const covered=analysis.connectors.some(m=>(m.type==='socket'||m.role==='input'&&m.hole)&&sameLine(f,m)&&
        Math.abs(m.position.reduce((t,v,i)=>t+(v-f.position[i])*f.axis[i],0))<5);
      if(!covered){analysis.connectors.push(f);underStud++;}
    });
    analysis.sourceScan={studs:result.studCount,unknown:result.unknown,complete,underStud};
    return analysis;
  }

  // ---------- Résolveur navigateur (même arborescence que part-builder.missingDependencies) ----------
  function makeResolver(entry,base='assets/ldraw/'){
    const channels=entry&&entry.library==='unofficial'?['unofficial','official']:['official','unofficial'];
    const cache=new Map();
    return async ref=>{
      const r=ref.replace(/\\/g,'/').toLowerCase();
      if(cache.has(r))return cache.get(r);
      const primitive=!/^\d{3,}/.test(r)&&!/^u\d/.test(r)&&!r.startsWith('s/');
      const paths=r.startsWith('s/')?channels.map(c=>c+'/parts/'+r)
        :channels.flatMap(c=>primitive?[c+'/p/'+r,c+'/parts/'+r]:[c+'/parts/'+r,c+'/p/'+r]);
      for(const p of paths){
        try{const res=await fetch(base+p,{cache:'force-cache'});if(res.ok){const t=await res.text();cache.set(r,t);return t;}}catch(_){}
      }
      cache.set(r,null);return null;
    };
  }

  const api=Object.freeze({scan,merge,makeResolver});
  if(typeof window!=='undefined')window.LDrawScan=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})();
