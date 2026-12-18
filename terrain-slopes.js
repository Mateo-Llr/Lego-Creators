// ==========================================================================
// Briques de pente (slopes) pour le relief : chargement, MESURE et mise à disposition du générateur de terrain.
// À charger APRÈS figure.js / brick-catalog.js et AVANT la génération du monde si possible (sinon le monde est
// reconstruit une fois les pentes prêtes).
//
// Principe : aucune forme n'est devinée. Chaque pièce « Slope » du catalogue est chargée, puis sa vraie géométrie est
// MESURÉE : empreinte (w × d tenons) et hauteur du dessus aux coins de chaque case, en plaques. Le terrain décrit
// de son côté la hauteur de chaque coin de case ; il ne reste qu'à trouver la pièce dont le profil épouse ce relief
// (quatre rotations testées). Une pièce qui n'a pas le bon profil n'est simplement jamais choisie.
//
// API (window.BrickSlopes) :
//   ready()    → Promise résolue quand les pièces sont mesurées et enregistrées dans geoCache ('SLOPE:id:rotation')
//   pieces     → variantes utilisables (tableau trié par surface décroissante), voir makeVariant()
//   available()→ true quand au moins une variante est utilisable
//   report()   → affiche dans la console ce qui a été retenu / rejeté et pourquoi
// ==========================================================================
(()=>{
  'use strict';
  if(typeof THREE==='undefined'||typeof loadDatModel!=='function'||typeof LDRAW_SCALE==='undefined'||typeof mergeGeos!=='function'||typeof geoCache==='undefined'||!window.BrickCatalog){
    console.warn('[Pentes] dépendances manquantes : charger terrain-slopes.js après figure.js et brick-catalog.js.');
    window.BrickSlopes=Object.freeze({ready:()=>Promise.resolve([]),pieces:[],available:()=>false,report(){}});
    return;
  }
  const PLATE=3.2/8;                       // une plaque, en tenons (identique à P dans core.js)
  const MAX_FOOTPRINT=8,MAX_PARTS=48,MAX_RISE=3;
  // Pièces qui ne sont jamais du relief : on ne les charge même pas.
  // Pièces qui ne sont jamais du relief (dessous incliné, courbes, pièces à fonction) : on ne les charge même pas.
  // Le catalogue peut être en français ou en anglais ; la mesure de la géométrie reste le vrai juge.
  const EXCLUDE=/inverted|invers|curved|courb|arrondi|hinge|charni|technic|round|rond|cone|c[oô]ne|arch|bow|print|pattern|trans|sticker|window|fen[eê]tre|door|porte|cutout|grille|wedge|windscreen|pare-brise|biseau/i;
  const NAME=/slope|pente|cheese|convex|concave/i;
  // Pentes connues (numéro de fichier) : retenues même si le nom du catalogue ne dit pas « pente ».
  const KNOWN=new Set(['3040b','3040','3039','3037','3038','3298','3297','4286','4287','54200','60477','3044','3045','3046','3675','3676','32739','3041','13548','78886','2449','3048']);
  const pieces=[],log=[];
  let ok=false;

  // ---------- mesure ----------
  // Hauteur du dessus de la géométrie (repère y vers le haut, bas à y = 0, centrée en x/z) au point (x,z) :
  // plus haut des triangles tournés vers le haut qui contiennent le point (frontières comprises).
  function topAt(pos,nor,x,z){
    let best=-Infinity;const eps=1e-3;
    for(let i=0;i<pos.length;i+=9){
      if(nor[i+1]<.05)continue;
      const ax=pos[i],az=pos[i+2],bx=pos[i+3],bz=pos[i+5],cx=pos[i+6],cz=pos[i+8];
      const d=(bz-cz)*(ax-cx)+(cx-bx)*(az-cz);if(Math.abs(d)<1e-9)continue;
      const u=((bz-cz)*(x-cx)+(cx-bx)*(z-cz))/d,v=((cz-az)*(x-cx)+(ax-cx)*(z-cz))/d,w=1-u-v;
      if(u<-eps||v<-eps||w<-eps)continue;
      const y=u*pos[i+1]+v*pos[i+4]+w*pos[i+7];if(y>best)best=y;
    }
    return best;
  }
  const roundPlate=r=>Math.ceil(r-.5-1e-6)+0;   // 0,5 → 0 (la petite lèvre du pied d'une pente), 2,5 → 2, 3 → 3
  // Profil d'une géométrie : w, d et, pour chaque case (rangée par rangée), la hauteur des 4 coins [NO, NE, SO, SE] en plaques entières.
  function measure(geo){
    geo.computeBoundingBox();const bb=geo.boundingBox,sx=bb.max.x-bb.min.x,sz=bb.max.z-bb.min.z;
    const w=Math.round(sx),d=Math.round(sz);
    if(w<1||d<1||w>MAX_FOOTPRINT||d>MAX_FOOTPRINT)return{error:'empreinte '+sx.toFixed(2)+'×'+sz.toFixed(2)+' hors limites'};
    if(Math.abs(sx-w)>.12||Math.abs(sz-d)>.12)return{error:'empreinte non entière '+sx.toFixed(2)+'×'+sz.toFixed(2)};
    const pos=geo.attributes.position.array,nor=geo.attributes.normal.array;
    const H=[];                                                    // sommets du quadrillage (w+1)×(d+1)
    for(let j=0;j<=d;j++)for(let i=0;i<=w;i++){
      const px=bb.min.x+i*sx/w,pz=bb.min.z+j*sz/d,cxm=(bb.min.x+bb.max.x)/2,czm=(bb.min.z+bb.max.z)/2;
      let h=topAt(pos,nor,px,pz);
      // coin découpé (angle à 45°, empreinte non rectangulaire) : on lit la hauteur un peu plus à l'intérieur ; un vrai trou reste refusé
      for(const f of [.04,.1,.2])if(!isFinite(h))h=topAt(pos,nor,px+(cxm-px)*f,pz+(czm-pz)*f);
      if(!isFinite(h))return{error:'coin sans surface (profil non quadrillé)'};
      H.push(h/PLATE);
    }
    const cells=[];let lo=Infinity,hi=-Infinity;
    for(let j=0;j<d;j++)for(let i=0;i<w;i++){
      const a=H[j*(w+1)+i],b=H[j*(w+1)+i+1],c=H[(j+1)*(w+1)+i],e=H[(j+1)*(w+1)+i+1];
      const t=[roundPlate(a),roundPlate(b),roundPlate(c),roundPlate(e)];
      for(const v of t){if(v<lo)lo=v;if(v>hi)hi=v;}
      cells.push(t);
    }
    return{w,d,cells,lo,hi};
  }
  const sig=m=>m.w+'x'+m.d+':'+m.cells.map(c=>c.join(',')).join('|');

  // ---------- chargement ----------
  async function loadPart(part){
    const model=await loadDatModel({url:part.url,file:part.file,library:part.library});
    model.rotation.x=Math.PI;model.scale.setScalar(LDRAW_SCALE);model.updateMatrixWorld(true);
    const parts=[];
    model.traverse(n=>{if(!n.isMesh)return;const g=n.geometry.clone();g.applyMatrix4(n.matrixWorld);parts.push(g);});
    if(!parts.length)throw new Error('aucune surface');
    const merged=mergeGeos(parts);parts.forEach(g=>g.dispose());
    merged.computeBoundingBox();const bb=merged.boundingBox;
    merged.translate(-(bb.min.x+bb.max.x)/2,-bb.min.y,-(bb.min.z+bb.max.z)/2);   // centré en x/z, posé sur y = 0 (comme les briques du monde)
    merged.computeBoundingBox();merged.computeBoundingSphere();
    return merged;
  }
  function register(part,base){
    const seen=new Set();let added=0;
    for(let r=0;r<4;r++){
      const g=base.clone();g.rotateY(r*Math.PI/2);g.computeBoundingBox();g.computeBoundingSphere();
      const m=measure(g);if(m.error){if(r===0)return m.error;continue;}
      if(m.lo<0||m.hi-m.lo<1||m.hi>MAX_RISE+.5||m.hi-m.lo>MAX_RISE)return 'profil hors terrain (hauteur '+m.lo+'…'+m.hi+')';
      const s=sig(m);if(seen.has(s)){g.dispose();continue;}seen.add(s);
      const key='SLOPE:'+part.id+':'+r;geoCache[key]=g;
      pieces.push(Object.freeze({id:part.id,name:part.name,rot:r,key,w:m.w,d:m.d,cells:m.cells,area:m.w*m.d,
        flat:m.cells.map(c=>c[0]===c[1]&&c[1]===c[2]&&c[2]===c[3])}));
      added++;
    }
    return added?null:'aucune variante';
  }
  const ready=(async()=>{
    const catalog=await BrickCatalog.load();
    const cand=catalog.filter(p=>!EXCLUDE.test(p.name)&&(NAME.test(p.name+' '+p.category)||KNOWN.has(p.file.replace(/\.dat$/i,'').toLowerCase()))).slice(0,MAX_PARTS);
    await Promise.all(cand.map(async p=>{
      try{
        const geo=await loadPart(p),err=register(p,geo);
        log.push({id:p.id,name:p.name,ok:!err,why:err||''});
      }catch(e){log.push({id:p.id,name:p.name,ok:false,why:String(e&&e.message||e)});}
    }));
    // plus grandes empreintes d'abord (le pavage retient la première correspondance), puis les plus « informatives »
    pieces.sort((a,b)=>b.area-a.area||a.id.localeCompare(b.id)||a.rot-b.rot);
    ok=pieces.length>0;
    console.info('[Pentes] '+new Set(pieces.map(p=>p.id)).size+' pièces retenues ('+pieces.length+' variantes) sur '+cand.length+' candidates.');
    if(ok&&typeof worldReady!=='undefined'&&worldReady&&typeof BrickWorldRefreshDecor==='function')BrickWorldRefreshDecor();   // le monde existait déjà : on le rebâtit avec les pentes
    return pieces;
  })();
  ready.catch(e=>console.warn('[Pentes] chargement impossible, terrain en plaques seulement :',e));

  window.BrickSlopes=Object.freeze({
    ready:()=>ready,pieces,available:()=>ok,log,   // log : une entrée par pièce candidate {id,name,ok,why}
   
    report(){console.table(log.map(l=>({id:l.id,nom:l.name,retenue:l.ok,raison:l.why})));console.table(pieces.map(p=>({id:p.id,rot:p.rot,taille:p.w+'x'+p.d,profil:p.cells.map(c=>'['+c.join(' ')+']').join(' ')})));}
  });
})();
