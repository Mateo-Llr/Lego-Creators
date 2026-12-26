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
// PARTIE TENABLE (option { holdable:true }) : la main d'un personnage est une pince (clip) de rayon 4 : elle serre une BARRE Ø8 (3,2 mm).
//   Les armes, outils et accessoires se tiennent par une telle barre : un cylindre plein de rayon 4 (4-4cyli, ou ses quarts 1-4cyli…).
//   Le scan la lit dans la structure du .dat (position, axe, longueur exacts), fusionne les segments alignés et renvoie :
//     · result.bars       : [{id,start,end,center,axis,length,radius}]  (repère du fichier LDraw)
//     · result.connectors : + 2 connecteurs { type:'bar', role:'output', rod:true, holdable:true, bar:id } par barre (un par sens, au centre),
//                           au même format que les barres détectées par le maillage (98834…) : la pince de la main s'y raccorde.
//   CHARNIÈRES À DOIGTS (click-lock hinge, primitives clh4 / clh5 / clh7 / clh10 / clh11 / clh14 = fourche à deux doigts ; clh1 / clh6 / clh6u / clh6d = doigt simple) :
//     le scan renvoie un connecteur `fork` (entrant, femelle) ou `finger` (sortant, mâle) au centre de l'axe de rotation, avec `axis` = sens sortant et `hingeAxis` = axe de rotation.
//   LDrawScan.pickGrip(bars) choisit la barre à serrer (rayon 4 ; de préférence la plus courte entre 12 et 64 LDU : une poignée, pas un fût).
//   Sans l'option, le scan est strictement inchangé.
//
// Repère : celui du fichier LDraw (Y vers le bas), identique à celui de BrickConnectors.analyze().
// Convention (identique à connectors.js) : un tenon / axe est positionné à son BOUT, axe sortant ;
// un trou à son OUVERTURE, axe sortant ; `depth` = longueur d'emboîtement.
//
// Tenon OUVERT (stud2 / stud2a : 35480, 77850, 85861…) : son alésage Ø8 traverse la plaque, donc le maillage ne voit sous le tenon aucun
// plafond au centre de la position de grille et la détection par rayons (connectors.js) rejette le creux d'emboîtement. Le .dat, lui,
// le décrit sans ambiguïté : un cylindre de rayon 6 INVERTI (0 BFC INVERTNEXT + n-4cylo / n-4cyli), coaxial au tenon et situé derrière
// sa base = la paroi du creux. Il donne l'ouverture, le sens et la profondeur exacts du creux (voir `pockets` dans scan()).
//
// TENON OUVERT = DEUX LIAISONS EN UNE : l'EXTÉRIEUR (Ø12) reçoit les grosses pièces (creux de grille, tubes), l'INTÉRIEUR (alésage Ø8) reçoit les petites (barres, pions de rayon 4).
//   Le scan renvoie donc, pour chaque stud2 / stud2a, le tenon `stud` (sortant, rayon 6) ET un trou `clip` { hollow:true, role:'input', radius:4 } au sommet du tenon, même sens sortant.
//   Profondeur du trou = hauteur du tenon + longueur des parois d'alésage de rayon 4 qui le prolongent derrière sa base (cylindres inversés coaxiaux, ou tenon ouvert en vis-à-vis :
//   la pince 4081b traverse ainsi de bout en bout) ; `seat` = hauteur du tenon (enfoncement plafonné pour un pion qui affleure). Même format que BrickConnectors (hollowStudHoles).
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
  const AXLE_LEAF=/^axle$/;
  // Bibliothèque LDraw 2025-09 : les axes (3705, 3706…) ne sont plus un axle.dat étiré mais DEUX embouts biseautés axleend2.dat (un à chaque bout,
  // origine = bout de l'axe, fût vers +Y local) + un axlehol8.dat étiré (arêtes seules). La longueur de l'axe = distance entre les deux embouts.
  const AXLEEND_LEAF=/^axleend2$/;                                    // axe en croix, Y 0→1 (à l'échelle de la longueur)
  const AXLEHOLE_LEAF=/^(axlehole|axlehol4|axlehol5|axl2hole|axl3hole|axl4hole)$/;   // trou d'axe, Y 0→1 (axlehol2/3/6/7/8/9 = simples arêtes décoratives)
  const AXLETOOTH_LEAF=/^axlehol6$/;                           // dent seule : un trou d'axe est tracé par ≥ 3 dents (engrenages coniques 6589…)
  const PEGHOLE_LEAF=/^peghole$/;                              // lamage d'un trou de pion (ouverture), creuse vers +Y
  const OPEN_STUD_LEAF=/^stud2a?$/;                              // tenon OUVERT (alésage Ø8) : le creux situé derrière lui est décrit par un cylindre inversé (voir pockets)
  const POCKET_WALL_LEAF=/^\d-\dcyl[io]$/;                       // paroi cylindrique n/4 de tour ; inversée (INVERTNEXT) = face vers l'axe = creux
  const HOLE_WALL_LEAF=/^\d+-\d+cyl[io]$/,HOLE_RADIUS=4,HOLE_RADIUS_TOL=.1,HOLE_AXIS_TOL=.5;   // paroi d'alésage Ø8 (rayon 4) d'un tenon ouvert : cylindre dont la face regarde vers l'axe
  const POCKET_RADIUS=6,POCKET_MIN_DEPTH=3.5,POCKET_MAX_GAP=12;   // creux de tenon Ø12 ; profondeur mini ; distance maxi entre la base du tenon et le haut du creux
  const UNDERSIDE_TUBE_LEAF=/^stud4a?$/;                        // tube creux System sous la pièce : ouverture à y=-4, fût vers +Y local
  // Rotules (ball joints) : joint8ball.dat = boule Ø16 (rayon 8) centrée à l'origine, col Ø8 de 10 LDU vers +Z (vers le corps de la pièce) ;
  // joint8socket1 / joint8socket3 = coque sphérique de rayon 8 centrée à l'origine, ouverte vers -Z (le col de la boule sort par l'ouverture).
  // Dans les deux cas l'axe sortant du connecteur est donc -Z local et le centre de la boule est le point d'emboîtement.
  const BALL_LEAF=/^joint8ball$/;
  // Certaines pièces (ex. 15456, 2736) modélisent la boule avec la primitive sphérique 8-8sphe.dat plutôt qu'avec joint8ball.dat.
  // Sa matrice porte le rayon, mais PAS le sens : une sphère n'a pas d'axe. L'ancien code supposait que son axe local -Z pointait du corps vers la boule
  // (vrai pour 15456, où la sphère est tournée en conséquence) ; sur 2736 la sphère n'est pas tournée (matrice 8·I) alors que le col est le long de X :
  // l'axe de la rotule était à 90° du col, donc la pièce se posait de travers (axe Technic parti sur le côté au lieu d'être dans le prolongement
  // de l'ouverture de la coque). Le sens est maintenant lu sur le COL : le cylindre Ø8 coaxial qui part de la surface de la boule (voir sphereNeckDirection()).
  // -Z local ne sert plus que de repli quand aucun col cylindrique n'est trouvé (journal d'avertissement).
  const BALL_SPHERE_LEAF=/^8-8sphe$/;
  const NECK_CYL_LEAF=/^\d+-\d+cyl[ioc]$/;                         // cylindres pleins / paroi : candidats au col de la boule
  const NECK_MIN_RADIUS=2.5,NECK_MAX_RATIO=.8,NECK_AXIS_TOL=.6,NECK_START_SLACK=1.5;   // col Ø8 (rayon 4) pour une boule de rayon 8
  const BSOCKET_LEAF=/^joint8socket[13]$/;
  // Charnières à doigts (click-lock hinge, primitives clh*.dat). Repère local des primitives (vérifié sur leur géométrie) :
  //  · demi-fourche (clh4, clh7, clh10, clh11 : axe à z=4 ; clh5, clh14 : axe à z=10) : le doigt part vers +Z, l'axe de rotation est X local, au point (0,0,zc).
  //    Il en faut DEUX moitiés tournées de 180° (miroir en X) : les deux donnent le même point et le même sens sortant, elles sont fusionnées en une seule fourche.
  //  · doigt simple (clh1, clh6, clh6u, clh6d, clh3) : le doigt part vers -Z, axe de rotation X local, au point (0,0,-10).
  //  · doigt simple pour dessus de plaque (clh2, clh9, clh13) : le doigt part vers +Y, axe de rotation X local, au point (0,-7,0).
  // Fourche = `fork` (entrant, femelle) ; doigt = `finger` (sortant, mâle). Rayon 5,25 = rayon du bout arrondi des doigts.
  // Les autres primitives clh (clh8, 12 : doigts « dessus de plaque », « bras »…) ont un autre repère : volontairement non reconnues ici.
  const HINGE_FORK_LEAF=/^clh(4|5|7|10|11|14)$/,HINGE_FINGER_LEAF=/^clh(1|6|6u|6d|3|2|9|13)$/;
  const HINGE_FORK_AXIS_Z={clh4:4,clh7:4,clh10:4,clh11:4,clh5:10,clh14:10};
  const HINGE_FINGER_CENTER={clh1:[0,0,-10],clh6:[0,0,-10],clh6u:[0,0,-10],clh6d:[0,0,-10],clh3:[0,0,-10],clh2:[0,-7,0],clh9:[0,-7,0],clh13:[0,-7,0]};
  const HINGE_FINGER_DIR={clh1:[0,0,-1],clh6:[0,0,-1],clh6u:[0,0,-1],clh6d:[0,0,-1],clh3:[0,0,-1],clh2:[0,1,0],clh9:[0,1,0],clh13:[0,1,0]};
  const HINGE_RADIUS=5.25,HINGE_ZONE=14;
  // Charnière PIVOTANTE à axe vertical (plaque-charnière 1×4) : 2429 (base, trou Ø8) + 2430 (dessus, pion). Aucune primitive clh ne la décrit : on la déclare par pièce.
  // Les deux fichiers partagent le même repère : assemblées à plat, origine sur origine, l'axe de rotation est Y en (0,0).
  // `hingeRange` (degrés) = angle permis de l'AUTRE pièce autour de `hingeAxis`, 0 = plaque 1×4 droite.
  const SWIVEL_PARTS={
    '2429':{type:'fork',role:'input',axis:[1,0,0],hingeRange:[0,180]},
    '2430':{type:'finger',role:'output',axis:[-1,0,0],hingeRange:[-180,0]}
  };
  const SWIVEL_RADIUS=4,SWIVEL_ZONE=9,SWIVEL_Y=[-1,9];
  const onSwivel=c=>Math.hypot(c.position[0],c.position[2])<=SWIVEL_ZONE&&c.position[1]>=SWIVEL_Y[0]&&c.position[1]<=SWIVEL_Y[1];
  const partName=text=>{const m=/^0\s+Name:\s*(\S+?)\.dat/im.exec(String(text));return m?m[1].toLowerCase():'';};
  const BALL_RADIUS=8,BALL_NECK=10,BALL_ZONE=13;                 // LDU ; BALL_ZONE : rayon autour du centre où les connecteurs vus dans le maillage sont des échos du col / de la coque
  // Grosses rotules (rayon 12,81 LDU) : modélisées sans primitive dédiée, donc déclarées ici (nom de fichier → centre et axe locaux, en LDU).
  // Mêmes types 'ball' / 'bsocket' que les petites : canConnect() refuse de mélanger les deux tailles grâce au rayon.
  const BIG_BALL_RADIUS=12.81;
  const BIG_BALLS={
    '57909':{type:'ball',role:'output',position:[40,10,0],axis:[1,0,0],neck:20},
    '67696s01':{type:'bsocket',role:'input',position:[40,10,0],axis:[1,0,0],neck:0}   // demi-coque (utilisée deux fois en miroir : dédoublonnée)
  };
  const PIN_LEAF=/^(connect\d*|confric\w*)$/;                  // demi-pion Technic (collerette en y=0, bout en y<0)
  // Décor / volumes seuls : inutile d'y descendre (aucun connecteur dedans).
  const GEOMETRY_ONLY=/^(\d+-\d+\w*|box\w*|rect\w*|ring\w*|rin\w*|disc\w*|ndis\w*|cyli\w*|edge\w*|tri\w*|sphe\w*|tang\w*|chrd\w*|cone\w*|con\d\w*|tor\w*|t\d\w*|npeghol\w*|stud3\w*|stud4\w*|stud5|stud7|stud8|stud11|stud12|stud14|stud16|stud19|stud20|stud21|logo\w*|tooth\w*|cylj\w*|beamhol\w*x|wpinhol\w*)$/;
  // Primitives « tenon » connues mais volontairement ignorées (tubes de dessous, Duplo, Scala…) : pas des tenons Ø12 System.
  const KNOWN_NON_STUD=/^(stud3\w*|stud4\w*|stud5|stud7|stud8|stud11|stud12|stud14|stud16|stud19|stud20|stud21|stud18a?)$/;

  // Partie tenable : primitive cylindre n/m de tour (4-4cyli = cylindre complet), rayon 4 = barre Ø8 serrée par la pince de la main.
  const HOLD_CYL_LEAF=/^(\d)-(\d+)cyl[ioc]$/;   // cyli / cylo, et cylc (cylindre fermé : hampe du 6123, poignée du 95199), face vers l'extérieur comme cyli
  const HOLD_RADIUS=4,HOLD_RADIUS_TOL=.25,HOLD_MIN_LENGTH=8,HOLD_MIN_COVERAGE=.7,HOLD_GRIP_RANGE=[12,64];

  // ---------- PIVOTS GÉNÉRIQUES (charnières sans primitive clh) ----------
  // Beaucoup de portes, volets et trappes LDraw n'utilisent pas les primitives clh* : leur charnière est faite de
  //  · deux demi-pions cylindriques (n-mcyli, tour partiel) alignés, de part et d'autre de la pièce porteuse  → FOURCHE (`fork`, entrante)
  //  · deux picots `bump*.dat` qui se font face sur une même droite, à la largeur des demi-pions            → DOIGT   (`finger`, sortant)
  // Plutôt qu'un cas par pièce, on lit ces deux familles de formes dans la structure du .dat et on ne les apparie que si
  // la LARGEUR coïncide (`span` : écart entre bouts de pions = écart entre picots) et si le picot tient dans le pion (rayon du picot ≤ rayon du pion).
  const BUMP_LEAF=/^bump\d*$/,PIVOT_CYL_LEAF=/^(\d)-(\d+)cyl[io]$/;
  const PIVOT_R_MIN=1.5,PIVOT_R_MAX=8,PIVOT_COVER=[.2,.9],PIVOT_LINE_TOL=.6,PIVOT_MIN_SPAN=8,PIVOT_MAX_SPAN=96,PIVOT_MAX_PAIRS=4;   // au-delà de PIVOT_MAX_PAIRS paires, c'est du décor (feuillage, tiges) et non une charnière
  // ---------- PETITS TROUS / PICOTS (rayon < 4) ----------
  // Tenons Ø12, barres Ø8 et axes ont leurs familles. Restent les micro-liaisons : picots `bump*.dat` (vitres, volets, languettes) et petits trous ronds
  // (cylindre concave de rayon 1–3,5) dans lesquels ils s'enclenchent. Un picot / un trou isolé ne suffit pas à positionner une pièce ; on les lit donc PAR PAIRES
  // (même sens, même plan, écart `span`) : la liaison est la paire entière, centrée, et il suffit que les écarts concordent à leur jeu près
  // (jeu = 2 × (rayon du trou − rayon du picot)). Un trou traversant est utilisable par ses deux faces : une ouverture est émise pour chaque extrémité.
  const SMALL_R=[1,3.5],SMALL_HOLE_MIN_DEPTH=1,SMALL_MAX_FEATURES=16,SMALL_MAX_PAIRS=8,SMALL_PAIR_SPAN=[6,140];
  const sameLine=(a,b)=>{
    const dot=a.axis[0]*b.axis[0]+a.axis[1]*b.axis[1]+a.axis[2]*b.axis[2];
    if(Math.abs(Math.abs(dot)-1)>1e-3)return false;
    const d=a.position.map((v,i)=>v-b.position[i]),along=d[0]*a.axis[0]+d[1]*a.axis[1]+d[2]*a.axis[2];
    return len(d.map((v,i)=>v-along*a.axis[i]))<1;
  };

  const baseName=ref=>ref.replace(/\\/g,'/').split('/').pop().replace(/\.dat$/i,'').toLowerCase();

  function parse(text){
    const out=[];let invert=false;                                  // « 0 BFC INVERTNEXT » : la référence suivante est retournée (face vers l'intérieur)
    for(const raw of String(text).split(/\r?\n/)){
      const f=raw.trim().split(/\s+/);
      if(f[0]==='0'){if(f[1]==='BFC'&&f.includes('INVERTNEXT'))invert=true;continue;}
      if(f[0]!=='1'||f.length<15)continue;
      const n=f.slice(2,14).map(Number);
      if(n.some(x=>!Number.isFinite(x))){invert=false;continue;}
      out.push({m:n,ref:f.slice(14).join(' '),invert});invert=false;
    }
    return out;
  }

  // Facettes cylindriques → barres. Une facette = un morceau de cylindre n/m de tour sur un segment [p0,p1] de rayon r.
  //  1. facettes de même droite, même rayon, même segment : leurs fractions s'additionnent (4 quarts = un cylindre) ; il faut ≥ 70 % de tour ;
  //  2. cylindres de même droite et de même rayon qui se touchent ou se recouvrent : fusionnés en une seule barre.
  function buildBars(facets,minLength){
    const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    const groups=[];
    for(const f of facets){
      const d=sub(f.p1,f.p0),L=len(d);if(L<1e-6)continue;
      const axis=d.map(x=>x/L);
      let g=groups.find(o=>sameLine({axis:o.axis,position:o.origin},{axis,position:f.p0})&&Math.abs(o.r-f.r)<.1);
      if(!g){g={axis,origin:f.p0,r:f.r,pieces:[]};groups.push(g);}
      const s0=dot(sub(f.p0,g.origin),g.axis),s1=dot(sub(f.p1,g.origin),g.axis),lo=Math.min(s0,s1),hi=Math.max(s0,s1);
      let piece=g.pieces.find(p=>Math.abs(p.lo-lo)<.2&&Math.abs(p.hi-hi)<.2);
      if(!piece){piece={lo,hi,frac:0};g.pieces.push(piece);}
      piece.frac+=f.frac;
    }
    const bars=[];
    for(const g of groups){
      const solid=g.pieces.filter(p=>p.frac>=HOLD_MIN_COVERAGE).sort((a,b)=>a.lo-b.lo);
      const runs=[];
      for(const p of solid){
        const last=runs[runs.length-1];
        if(last&&p.lo<=last.hi+.5)last.hi=Math.max(last.hi,p.hi);else runs.push({lo:p.lo,hi:p.hi});
      }
      for(const run of runs){
        const length=run.hi-run.lo;if(length<minLength)continue;
        const at=s=>g.origin.map((v,i)=>v+g.axis[i]*s);
        bars.push({axis:g.axis,start:at(run.lo),end:at(run.hi),center:at((run.lo+run.hi)/2),length,radius:Math.round(g.r*100)/100});
      }
    }
    return bars;
  }
  // Barre à serrer : rayon 4, de préférence une poignée (la plus courte entre 12 et 64 LDU) ; sinon la plus longue disponible.
  function pickGrip(bars,options={}){
    const radius=options.radius||HOLD_RADIUS,range=options.range||HOLD_GRIP_RANGE;
    const list=(bars||[]).filter(b=>Math.abs(b.radius-radius)<HOLD_RADIUS_TOL);
    if(!list.length)return null;
    const handles=list.filter(b=>b.length>=range[0]&&b.length<=range[1]).sort((a,b)=>a.length-b.length);
    return handles[0]||list.slice().sort((a,b)=>b.length-a.length)[0];
  }

  // Direction CENTRE DE LA BOULE → CORPS, lue sur le col : un cylindre (n-4cyli / cylo / cylc) de rayon 2,5 … 0,8·R, coaxial au centre de la boule
  // (à NECK_AXIS_TOL près) et situé ENTIÈREMENT hors de la sphère, d'un seul côté (il commence à la surface, au plus NECK_START_SLACK en deçà). Les cylindres
  // qui traversent la sphère (4-4cyl1sph2 de 2736 : de son centre vers l'autre côté) et les disques plus larges que le col (4-4cylc, rayon 8) sont écartés.
  // Plusieurs candidats (col en plusieurs tronçons, anneaux) : le plus proche de la sphère l'emporte. null si aucun.
  function sphereNeckDirection(ball,cylinders){
    const R=ball.radius,c=ball.position;let best=null;
    for(const cyl of cylinders){
      if(cyl.r<NECK_MIN_RADIUS||cyl.r>R*NECK_MAX_RATIO)continue;
      const along=[cyl.p1[0]-cyl.p0[0],cyl.p1[1]-cyl.p0[1],cyl.p1[2]-cyl.p0[2]],L=len(along);
      if(L<.5)continue;
      const a=unit(along),rel=[cyl.p0[0]-c[0],cyl.p0[1]-c[1],cyl.p0[2]-c[2]],s0=rel[0]*a[0]+rel[1]*a[1]+rel[2]*a[2];
      if(len(rel.map((v,i)=>v-s0*a[i]))>NECK_AXIS_TOL)continue;      // pas sur l'axe de la boule
      const s1=s0+L,lo=Math.min(s0,s1),hi=Math.max(s0,s1);
      let side,gap;
      if(lo>=R-NECK_START_SLACK){side=1;gap=lo;}                     // tout le cylindre du côté +a de la boule
      else if(hi<=-(R-NECK_START_SLACK)){side=-1;gap=-hi;}           // tout le cylindre du côté -a
      else continue;                                                 // il traverse la sphère : pas le col
      if(!best||gap<best.gap-1e-6)best={gap,dir:a.map(x=>x*side)};
    }
    return best?best.dir:null;
  }

  // Demi-pions convexes alignés → paires (fourche). Picots face à face → paires (doigt).
  function findPivots(facets,nubs){
    const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    const lateral=(p,o,a)=>{const d=sub(p,o);return len(d.map((v,i)=>v-dot(d,a)*a[i]));};
    // 1. facettes convexes → groupes (même droite, même rayon, même tronçon) ; leurs fractions de tour s'additionnent (2 quarts = 1 demi-pion)
    const groups=[];
    for(const f of facets){
      if(!f.convex)continue;
      const d=sub(f.p1,f.p0),L=len(d);if(L<1e-6)continue;
      let axis=d.map(x=>x/L);
      const firstNeg=axis.find(v=>Math.abs(v)>1e-6)<0;if(firstNeg)axis=axis.map(x=>-x);   // axe orienté de façon canonique
      const s0=dot(f.p0,axis),s1=dot(f.p1,axis),lo=Math.min(s0,s1),hi=Math.max(s0,s1);
      let g=groups.find(o=>Math.abs(dot(o.axis,axis))>.999&&Math.abs(o.r-f.r)<.1&&lateral(f.p0,o.origin,o.axis)<PIVOT_LINE_TOL&&Math.abs(o.lo-lo)<.3&&Math.abs(o.hi-hi)<.3);
      if(!g){g={axis,origin:f.p0,r:f.r,lo,hi,frac:0,bulge:[0,0,0]};groups.push(g);}
      g.frac+=f.frac;g.bulge=g.bulge.map((v,i)=>v+f.mid[i]*f.frac);
    }
    const pins=groups.filter(g=>g.frac>=PIVOT_COVER[0]&&g.frac<=PIVOT_COVER[1]&&len(g.bulge)>.05).map(g=>({...g,bulge:unit(g.bulge)}));
    const pinPairs=[];
    for(let i=0;i<pins.length;i++)for(let j=i+1;j<pins.length;j++){
      const a=pins[i],b=pins[j];
      if(Math.abs(dot(a.axis,b.axis))<.999||Math.abs(a.r-b.r)>.1||lateral(b.origin,a.origin,a.axis)>PIVOT_LINE_TOL||dot(a.bulge,b.bulge)<.9)continue;
      const gap=Math.max(a.lo,b.lo)-Math.min(a.hi,b.hi);if(gap<2)continue;                 // deux pions distincts, séparés
      if(Math.abs((a.hi-a.lo)-(b.hi-b.lo))>.5)continue;                                    // les deux pions d'une charnière sont identiques (symétrie)
      const lo=Math.min(a.lo,b.lo),hi=Math.max(a.hi,b.hi),span=hi-lo;
      if(span<PIVOT_MIN_SPAN||span>PIVOT_MAX_SPAN)continue;
      const s=(lo+hi)/2-dot(a.origin,a.axis),center=a.origin.map((v,k)=>v+a.axis[k]*s);
      pinPairs.push({kind:'pins',center,hingeAxis:a.axis,span,pinRadius:a.r,bulge:unit(a.bulge.map((v,k)=>v+b.bulge[k])),cover:a.frac});
    }
    // 2. picots qui se font face (même droite, sens opposés, même rayon)
    const nubPairs=[];
    for(let i=0;i<nubs.length;i++)for(let j=i+1;j<nubs.length;j++){
      const a=nubs[i],b=nubs[j];
      if(dot(a.axis,b.axis)>-.99||Math.abs(a.radius-b.radius)>.1)continue;
      const d=sub(b.base,a.base),span=len(d);if(span<PIVOT_MIN_SPAN||span>PIVOT_MAX_SPAN)continue;
      let h=d.map(x=>x/span);if(lateral(b.base,a.base,h)>PIVOT_LINE_TOL||Math.abs(dot(h,a.axis))<.99)continue;
      const facing=dot(a.axis,h)>0;                                                          // true : les picots pointent l'un vers l'autre (languettes qui enserrent les pions)
      if(!facing)continue;
      if(h.find(v=>Math.abs(v)>1e-6)<0)h=h.map(x=>-x);
      nubPairs.push({kind:'nubs',center:a.base.map((v,k)=>(v+b.base[k])/2),hingeAxis:h,span,nubRadius:a.radius});
      a.hinge=b.hinge=true;                                                                // ces picots sont déjà pris par une charnière
    }
    const keepNubPairs=nubPairs.length<=PIVOT_MAX_PAIRS;
    if(!keepNubPairs)nubs.forEach(n=>{n.hinge=false;});
    return {pins:pinPairs.length<=PIVOT_MAX_PAIRS?pinPairs:[],nubs:keepNubPairs?nubPairs:[]};
  }

  // Picots (bump) et petits trous ronds → paires de même sens (ou éléments isolés s'il n'y a aucune paire).
  function findSmallFits(nubs,holes){
    const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    const nubFeatures=nubs.filter(n=>!n.hinge).map(n=>({kind:'nub',pos:n.base.map((v,k)=>v+n.axis[k]*n.height),axis:n.axis,radius:n.radius,depth:n.height}));
    const holeFeatures=[];
    holes.forEach(h=>{
      const d=sub(h.p1,h.p0),L=len(d);if(L<1e-6)return;const a=d.map(x=>x/L);
      // trou traversant : une ouverture à chaque bout, axe sortant de la pièce ; profondeur = longueur du cylindre
      holeFeatures.push({kind:'hole',pos:h.p0,axis:a.map(x=>-x),radius:h.r,depth:L});
      holeFeatures.push({kind:'hole',pos:h.p1,axis:a,radius:h.r,depth:L});
    });
    const pairUp=list=>{
      const pairs=[];
      for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
        const a=list[i],b=list[j];
        if(dot(a.axis,b.axis)<.999||Math.abs(a.radius-b.radius)>.1)continue;
        const d=sub(b.pos,a.pos),span=len(d);
        if(span<SMALL_PAIR_SPAN[0]||span>SMALL_PAIR_SPAN[1]||Math.abs(dot(d,a.axis))>.3)continue;     // même plan d'ouverture
        let line=d.map(x=>x/span);if(line.find(v=>Math.abs(v)>1e-6)<0)line=line.map(x=>-x);
        pairs.push({kind:a.kind,pair:true,pos:a.pos.map((v,k)=>(v+b.pos[k])/2),axis:a.axis,lineAxis:line,span,radius:a.radius,depth:Math.min(a.depth,b.depth)});
      }
      return pairs;
    };
    const out=[];
    [nubFeatures,holeFeatures].forEach(list=>{
      if(!list.length||list.length>SMALL_MAX_FEATURES*2)return;                              // trop d'éléments : décor, pas une liaison
      const pairs=pairUp(list);
      if(pairs.length>SMALL_MAX_PAIRS)return;
      if(pairs.length)out.push(...pairs);
      else if(list.length<=SMALL_MAX_FEATURES&&list[0].kind==='nub')out.push(...list.map(f=>({...f,pair:false,lineAxis:null,span:0})));
    });
    return out;
  }

  // Direction « vers la masse » de la pièce, perpendiculaire à l'axe de charnière (et au bombé des pions s'il y en a), ramenée à l'axe principal le plus proche si l'écart est < 25°.
  function bodyDirection(center,hingeAxis,bounds,bulge){
    const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    const fallback=Math.abs(hingeAxis[1])<.9?[0,-1,0]:[0,0,-1];
    if(!bounds)return fallback;
    let v=[0,1,2].map(i=>(bounds.min[i]+bounds.max[i])/2-center[i]);
    const strip=axis=>{const k=dot(v,axis);v=v.map((x,i)=>x-k*axis[i]);};
    strip(hingeAxis);if(bulge)strip(bulge);
    if(len(v)<2)return null;
    v=unit(v);
    let best=null;
    for(let i=0;i<3;i++)for(const sgn of [-1,1]){const e=[0,0,0];e[i]=sgn;const c=dot(v,e);if(!best||c>best.c)best={c,e};}
    return best.c>=Math.cos(25*Math.PI/180)?best.e:v;
  }

  // Transforme les paires de pivots en connecteurs `finger` / `fork` (famille « charnière » de part-builder : pivotement libre autour de hingeAxis).
  // Doigt (porte, volet) = sortant, axe = vers sa masse ; fourche (support) = entrante, axe opposé à la position FERMÉE du battant :
  // le battant ferme dans le plan du mur d'où sortent les pions, donc perpendiculairement au bombé des pions.
  function pivotConnectors(pivots,bounds){
    const out=[];
    (pivots&&pivots.nubs||[]).forEach(p=>{
      const axis=bodyDirection(p.center,p.hingeAxis,bounds,null);if(!axis)return;
      out.push({type:'finger',role:'output',hinge:true,pivot:true,hingeAxis:p.hingeAxis,position:p.center,axis,radius:p.nubRadius,nubRadius:p.nubRadius,span:p.span,depth:0,source:'pivot-nubs'});
    });
    (pivots&&pivots.pins||[]).forEach(p=>{
      let body=bodyDirection(p.center,p.hingeAxis,bounds,p.bulge);
      const axis=body?body.map(x=>-x):p.bulge;                                              // repli : battant ouvert, dans le prolongement du bombé
      out.push({type:'fork',role:'input',hinge:true,pivot:true,hingeAxis:p.hingeAxis,position:p.center,axis,radius:p.pinRadius,pinRadius:p.pinRadius,span:p.span,depth:0,source:'pivot-pins'});
    });
    return out;
  }

  async function scan(text,resolve,options={}){
    const maxDepth=options.maxDepth||14,cache=new Map(),bboxCache=new Map();
    const pivotFacets=[],pivotNubs=[],smallHoles=[],pegholes=[],found=[],unknown=new Set(),teeth=new Map(),axleEnds=[],openStuds=[],pocketWalls=[],rodFacets=[],neckCylinders=[],holeWalls=[];
    const holdable=!!options.holdable,minBarLength=options.minBarLength||HOLD_MIN_LENGTH;
    let studCount=0;

    const lines=async ref=>{
      const key=ref.replace(/\\/g,'/').toLowerCase();
      if(cache.has(key))return cache.get(key);
      let t=null;try{t=await resolve(ref);}catch(_){}
      const p=t?parse(t):null;cache.set(key,p);if(!p)unknown.add(key);return p;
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

    async function visit(ls,M,depth,inv=false){
      if(depth>maxDepth)return;
      for(const l of ls){
        const C=mul(M,[l.m[0],l.m[1],l.m[2],...l.m.slice(3)]);
        const name=baseName(l.ref);
        const sy=len(dir(C,0,1,0));
  const big=BIG_BALLS[name];
        if(big)found.push({type:big.type,role:big.role,ball:true,position:point(C,...big.position),axis:unit(dir(C,...big.axis)),
          radius:BIG_BALL_RADIUS,depth:0,neck:big.neck,source:name});
        const flip=inv!==!!l.invert;                                  // face vers l'intérieur : nombre impair de INVERTNEXT sur le chemin (une matrice miroir ne change pas le côté physique)
        if(BUMP_LEAF.test(name)){
          // picot : rayon = échelle de la primitive (rayon 1), hauteur = 0,5 × échelle en Y ; il s'élève vers -Y local
          const rx=len(dir(C,1,0,0)),rz=len(dir(C,0,0,1));
          if(Math.abs(rx-rz)<.05&&rx>=.5&&rx<=6)pivotNubs.push({base:point(C,0,0,0),axis:unit(dir(C,0,-1,0)),radius:rx,height:.5*sy});
          continue;
        }
        if(PIVOT_CYL_LEAF.test(name)){
          const pm=PIVOT_CYL_LEAF.exec(name),rx=len(dir(C,1,0,0)),rz=len(dir(C,0,0,1)),turns=Number(pm[1])/Number(pm[2]);
          if(turns===1&&Math.abs(rx-rz)<.05&&rx>=SMALL_R[0]&&rx<=SMALL_R[1]&&sy>=SMALL_HOLE_MIN_DEPTH&&name.endsWith('i')===flip)
            smallHoles.push({p0:point(C,0,0,0),p1:point(C,0,1,0),r:rx,length:sy});   // cylindre plein tourné vers son axe = paroi d'un petit trou rond
          if(Math.abs(rx-rz)<.05&&rx>=PIVOT_R_MIN&&rx<=PIVOT_R_MAX&&turns>0&&turns<1&&sy>=1){
            const half=Math.PI*turns,mid=unit(dir(C,Math.cos(half),0,Math.sin(half)));   // direction du milieu de l'arc (les arcs LDraw partent de +X local vers +Z local)
            pivotFacets.push({p0:point(C,0,0,0),p1:point(C,0,1,0),r:rx,frac:turns,mid,convex:(name.endsWith('i')!==flip)});
          }
        }
        if(HOLE_WALL_LEAF.test(name)&&Math.abs(len(dir(C,1,0,0))-HOLE_RADIUS)<HOLE_RADIUS_TOL&&Math.abs(len(dir(C,0,0,1))-HOLE_RADIUS)<HOLE_RADIUS_TOL&&((name.endsWith('i')===flip)))
          holeWalls.push({p0:point(C,0,0,0),p1:point(C,0,1,0)});   // face vers l'axe (cylo, ou cyli inversé) : paroi d'un alésage, pas une barre ; pas exclusif
        if(NECK_CYL_LEAF.test(name))neckCylinders.push({p0:point(C,0,0,0),p1:point(C,0,1,0),r:(len(dir(C,1,0,0))+len(dir(C,0,0,1)))/2});   // pas exclusif : sert seulement à orienter une boule 8-8sphe
        if(holdable&&HOLD_CYL_LEAF.test(name)&&Math.abs(len(dir(C,1,0,0))-HOLD_RADIUS)<HOLD_RADIUS_TOL&&Math.abs(len(dir(C,0,0,1))-HOLD_RADIUS)<HOLD_RADIUS_TOL){
          // cylindre de rayon 4 : une barre si sa face regarde vers l'extérieur (cyli, ou cylo inversé) ; sinon alésage / paroi de creux : ignoré
          const part=HOLD_CYL_LEAF.exec(name);
          if(((name.endsWith('i')||name.endsWith('c'))!==flip)&&Number(part[2])>0)rodFacets.push({p0:point(C,0,0,0),p1:point(C,0,1,0),r:len(dir(C,1,0,0)),frac:Number(part[1])/Number(part[2])});
        }else if(STUD_LEAVES.test(name)){
          studCount++;
          found.push({type:'stud',role:'output',position:point(C,0,-4,0),axis:unit(dir(C,0,-1,0)),radius:6,depth:4*Math.min(1,sy),source:name});   // tenon étiré (sy>1) : le surplus est noyé dans un creux, seuls 4 LDU s'emboîtent
          if(OPEN_STUD_LEAF.test(name))openStuds.push({base:point(C,0,0,0),tip:point(C,0,-4,0),axis:unit(dir(C,0,-1,0)),height:4*Math.min(1,sy)});
        }else if(POCKET_WALL_LEAF.test(name)&&flip&&Math.abs(len(dir(C,1,0,0))-POCKET_RADIUS)<.05&&Math.abs(len(dir(C,0,0,1))-POCKET_RADIUS)<.05){
          pocketWalls.push({p0:point(C,0,0,0),p1:point(C,0,1,0),length:sy});
        }else if(name==='box5'&&flip&&Math.abs(len(dir(C,1,0,0))-6)<.05&&Math.abs(len(dir(C,0,0,1))-6)<.05&&sy>=3.5){
          // Creux carré 12×12 sous un tenon (4081b…) : repli utilisé par merge() seulement si le maillage ne l'a pas vu.
          found.push({type:'socket',role:'input',position:point(C,0,0,0),axis:unit(dir(C,0,-1,0)),radius:6,depth:Math.min(4,sy),source:'box-pocket'});
        }else if(BALL_LEAF.test(name)||BSOCKET_LEAF.test(name)||(BALL_SPHERE_LEAF.test(name)&&((len(dir(C,1,0,0))+len(dir(C,0,0,1)))/2)>=7&&((len(dir(C,1,0,0))+len(dir(C,0,0,1)))/2)<=9)){
          const isBall=BALL_LEAF.test(name)||BALL_SPHERE_LEAF.test(name),k=(len(dir(C,1,0,0))+len(dir(C,0,0,1)))/2||1;
          found.push({type:isBall?'ball':'bsocket',role:isBall?'output':'input',ball:true,position:point(C,0,0,0),axis:unit(dir(C,0,0,-1)),
            radius:BALL_SPHERE_LEAF.test(name)?k:BALL_RADIUS*k,depth:0,neck:isBall?(BALL_SPHERE_LEAF.test(name)?BALL_NECK:BALL_NECK*k):0,source:name,sphere:isBall&&BALL_SPHERE_LEAF.test(name)});
        }else if(HINGE_FORK_LEAF.test(name)||HINGE_FINGER_LEAF.test(name)){
          // Charnière : on ne descend pas dans la primitive (ses facettes ne sont que du décor). Point = centre de l'axe de rotation, axe = sens sortant du doigt.
          const isFork=HINGE_FORK_LEAF.test(name);
          const center=isFork?[0,0,HINGE_FORK_AXIS_Z[name]]:HINGE_FINGER_CENTER[name];
          const fingerDir=isFork?[0,0,1]:HINGE_FINGER_DIR[name];
          const hingeDir=unit(dir(C,fingerDir[0],fingerDir[1],fingerDir[2]));
          let hingeAxis=unit(dir(C,1,0,0));
          // Le signe de l'axe de rotation est arbitraire (les deux moitiés d'une fourche sont en miroir) mais il décide du côté « haut » du repère du connecteur dans connect().
          // On le fixe pour que (axe de rotation × sens sortant) pointe vers le BAS de la pièce (+Y LDraw) : deux plaques posées à plat bout à bout sont alors toujours le roulis 2 de connect()
          // (roulis 0 = pièce posée retournée). Doigt / fourche à axe vertical : signe laissé tel quel.
          const down=hingeAxis[2]*hingeDir[0]-hingeAxis[0]*hingeDir[2];
          if(Math.abs(down)>.5&&down<0)hingeAxis=hingeAxis.map(x=>-x);
          found.push({type:isFork?'fork':'finger',role:isFork?'input':'output',hinge:true,hingeAxis,position:point(C,center[0],center[1],center[2]),axis:hingeDir,radius:HINGE_RADIUS,depth:0,source:name});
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
          if(sub)await visit(sub,C,depth+1,flip);
        }
      }
    }
    await visit(parse(text),IDENT,0);
    {
      const big=BIG_BALLS[partName(text)];
      if(big)found.push({type:big.type,role:big.role,ball:true,position:point(IDENT,...big.position),axis:unit(dir(IDENT,...big.axis)),
        radius:BIG_BALL_RADIUS,depth:0,neck:big.neck,source:partName(text)});
    }

    // Boules modélisées par une sphère : le sens du connecteur (du corps vers la boule) est celui du col, pas -Z local.
    for(const ball of found){
      if(!ball.sphere)continue;
      const toBody=sphereNeckDirection(ball,neckCylinders);
      if(!toBody){
        console.warn('[LDrawScan] boule '+ball.source+' en ('+ball.position.map(v=>Math.round(v*10)/10).join(', ')+') : aucun col cylindrique coaxial trouvé, axe -Z local conservé par défaut (à vérifier si la pièce se pose de travers).');
        continue;
      }
      const axis=toBody.map(x=>-x);                                  // axe sortant : du corps vers la boule
      if(axis.some((v,i)=>Math.abs(v-ball.axis[i])>1e-3))console.info('[LDrawScan] boule '+ball.source+' : axe corrigé de ('+ball.axis.map(v=>Math.round(v*1e3)/1e3).join(', ')+') à ('+axis.map(v=>Math.round(v*1e3)/1e3).join(', ')+') d\u2019après le col.');
      ball.axis=axis;
    }

    // Creux sous un tenon ouvert : paroi cylindrique inversée de rayon 6, coaxiale au tenon et DERRIÈRE sa base.
    // L'ouverture est l'extrémité de la paroi la plus éloignée de la base du tenon ; elle regarde à l'opposé du tenon ; profondeur = hauteur de la paroi.
    const dot3=(u,v)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2];
    for(const o of openStuds)for(const w of pocketWalls){
      const wa=unit([w.p1[0]-w.p0[0],w.p1[1]-w.p0[1],w.p1[2]-w.p0[2]]);
      if(Math.abs(Math.abs(dot3(wa,o.axis))-1)>1e-3||w.length<POCKET_MIN_DEPTH)continue;
      const rel=[w.p0[0]-o.base[0],w.p0[1]-o.base[1],w.p0[2]-o.base[2]],s0=dot3(rel,o.axis);
      if(len(rel.map((v,i)=>v-s0*o.axis[i]))>.5)continue;                       // pas sur l'axe du tenon
      const s1=s0+dot3(wa,o.axis)*w.length,near=Math.max(s0,s1),far=Math.min(s0,s1);
      if(near>.5||near<-POCKET_MAX_GAP)continue;                                // devant la base ou trop loin derrière : pas le creux de ce tenon
      found.push({type:'socket',role:'input',position:o.base.map((v,i)=>v+o.axis[i]*far),axis:o.axis.map(x=>-x),radius:6,depth:w.length,source:'open-stud-pocket'});
    }

    // Alésage intérieur des tenons ouverts : un trou Ø8 (`clip` creux, entrant) au sommet du tenon, même sens sortant. Il part du sommet, traverse le tenon (hauteur), puis se prolonge
    // tant qu'une paroi d'alésage de rayon 4 coaxiale (ou le tenon ouvert d'en face) le continue derrière la base : on accroche les segments bout à bout en reculant.
    for(const o of openStuds){
      const along=p=>dot3([p[0]-o.base[0],p[1]-o.base[1],p[2]-o.base[2]],o.axis);                // distance signée à la base, > 0 vers le sommet
      const onLine=p=>{const rel=[p[0]-o.base[0],p[1]-o.base[1],p[2]-o.base[2]],a=dot3(rel,o.axis);return len(rel.map((v,i)=>v-a*o.axis[i]))<=HOLE_AXIS_TOL;};
      const segments=[];
      for(const w of holeWalls){
        const wa=[w.p1[0]-w.p0[0],w.p1[1]-w.p0[1],w.p1[2]-w.p0[2]];
        if(len(wa)<.05||Math.abs(Math.abs(dot3(unit(wa),o.axis))-1)>1e-3||!onLine(w.p0))continue;
        const a0=along(w.p0),a1=along(w.p1);segments.push({lo:Math.min(a0,a1),hi:Math.max(a0,a1)});
      }
      for(const q of openStuds){                                                                 // tenon ouvert en vis-à-vis (sens opposé, même droite) : son trou prolonge celui-ci
        if(q===o||dot3(q.axis,o.axis)>-.999||!onLine(q.base))continue;
        const b=along(q.base);segments.push({lo:b-q.height,hi:b});
      }
      let back=0;
      for(let guard=0;guard<32;guard++){
        const next=segments.find(g=>g.hi>=back-.5&&g.lo<back-.05);
        if(!next)break;back=next.lo;
      }
      const depth=Math.round((o.height-back)*1e3)/1e3;
      found.push({type:'clip',role:'input',hollow:true,position:o.tip,axis:o.axis,radius:HOLE_RADIUS,depth,seat:Math.min(o.height,depth),source:'open-stud-hole'});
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

    // Partie tenable : facettes de cylindre de rayon 4 → barres (regroupement des quarts, puis fusion des tronçons alignés bout à bout).
    const bars=holdable?buildBars(rodFacets,minBarLength):[];
    bars.forEach((b,id)=>{
      b.id=id;
      const base={type:'bar',role:'output',rod:true,holdable:true,bar:id,length:b.length,radius:b.radius,source:'holdable-bar'},back=b.axis.map(x=>-x);
      // Convention du jeu : une barre est positionnée à son BOUT (axe sortant), `depth` = longueur en arrière du bout. C'est ce qui sert à l'enfoncer dans un trou.
      found.push({...base,position:b.end,axis:b.axis,depth:b.length},{...base,position:b.start,axis:back,depth:b.length});
      // Prise par le milieu (pince de la main) : `mid`, depth = demi-longueur, même convention que connectors.js.
      found.push({...base,mid:true,position:b.center,axis:b.axis,depth:b.length/2},{...base,mid:true,position:b.center,axis:back,depth:b.length/2});
    });

    // Normalisation + dédoublonnage (même type, même position, même axe).
    const connectors=[];
    found.forEach(c=>{
      const position=round(c.position,1e3),axis=round(c.axis,1e3);
      const dup=connectors.find(o=>o.type===c.type&&o.role===c.role&&!!o.rod===!!c.rod&&o.axis.every((v,i)=>Math.abs(v-axis[i])<1e-3)&&o.position.every((v,i)=>Math.abs(v-position[i])<.15));
      if(dup){if((c.depth||0)>(dup.depth||0))dup.depth=c.depth;return;}
      connectors.push({name:'src-'+c.type+'-'+connectors.length,face:'source',type:c.type,role:c.role,rod:!!c.rod,hole:!!c.hole,blind:!!c.blind,
        position,axis,up:upFor(axis),radius:c.radius,diameter:c.radius*2,depth:Math.round((c.depth||0)*1e3)/1e3,confidence:2,undersideTube:!!c.undersideTube,fromSource:true,
        ...(c.holdable?{holdable:true,bar:c.bar,length:Math.round(c.length*1e3)/1e3,...(c.mid?{mid:true}:{})}:{}),
        ...(c.hollow?{hollow:true,seat:Math.round((c.seat||0)*1e3)/1e3}:{}),
        ...(c.ball?{ball:true,neck:Math.round((c.neck||0)*1e3)/1e3,source:c.source||'scan'}:{source:c.source||'scan'}),
        ...(c.hinge?{hinge:true,hingeAxis:round(c.hingeAxis,1e3),up:round(c.hingeAxis,1e3)}:{})});
    });
    // Pions empilés sur une même droite et dans le même sens (ex. 6558 : confric6 + confric8) : seul le plus long a un sens physique.
    const kept=connectors.filter(c=>!c.rod||c.type!=='stud'||!connectors.some(o=>o!==c&&o.rod&&o.type==='stud'&&
      o.axis.every((v,i)=>Math.abs(v-c.axis[i])<1e-3)&&sameLine(o,c)&&(o.depth>c.depth+1e-6||(Math.abs(o.depth-c.depth)<=1e-6&&connectors.indexOf(o)<connectors.indexOf(c)))));
    const swivel=SWIVEL_PARTS[partName(text)];
    if(swivel){
      // Le pion connect2 de 2430 n'est pas un pion Technic : tout ce qui est sur l'axe est remplacé par la charnière.
      for(let i=kept.length-1;i>=0;i--)if(onSwivel(kept[i]))kept.splice(i,1);
      kept.push({name:'src-'+swivel.type+'-swivel',face:'source',type:swivel.type,role:swivel.role,rod:false,hole:false,blind:false,
        position:[0,4,0],axis:swivel.axis.slice(),up:[0,1,0],hinge:true,hingeAxis:[0,1,0],swivel:true,hingeRange:swivel.hingeRange.slice(),
        radius:SWIVEL_RADIUS,diameter:SWIVEL_RADIUS*2,depth:0,confidence:2,undersideTube:false,fromSource:true,source:'swivel-hinge'});
    }
    const pivots=findPivots(pivotFacets,pivotNubs);
    pivots.small=findSmallFits(pivotNubs,smallHoles);
    return {connectors:kept,pivots,unknown:[...unknown],studCount,bars:bars.map(b=>({id:b.id,start:round(b.start,1e3),end:round(b.end,1e3),center:round(b.center,1e3),axis:round(b.axis,1e3),length:Math.round(b.length*1e3)/1e3,radius:b.radius}))};
  }

  // ---------- Fusion avec l'analyse par maillage ----------
  // Règle : la source fait foi pour ce qu'elle décrit exactement (tenons ronds, axes, trous d'axe, pions, trous de pion).
  //  1. Tout connecteur du maillage sur la même droite, de même famille, est remplacé (la source donne la bonne profondeur / le bon sens).
  //  2. Les « tenons » du maillage que la source ne confirme pas sont des fantômes (anneaux de nervures, bases de tenons…) et sont retirés,
  //     SAUF si un sous-fichier n'a pas pu être lu (alors la source est incomplète et on ne supprime rien).
  // Tous les sockets appartiennent à la même famille de fusion : le maillage peut omettre `hole`
  // alors que la source LDraw le renseigne. Le type + l'axe + la droite suffisent pour rapprocher les deux.
  const HOLE_ECHO_ZONE=6;   // LDU : hauteur du tenon (4) + marge
  const FAMILY=c=>c.type==='ball'?'ball':c.type==='bsocket'?'bsocket':c.type==='bar'?'bar':c.type==='axle'?'axle':c.type==='axlehole'?'axlehole':c.type==='stud'&&c.rod?'pin':c.type==='stud'?'stud':c.type==='socket'?'hole':null;
  function merge(analysis,result){
    if(analysis&&result&&result.pivots){
      // Pivots génériques (demi-pions / picots) : ajoutés d'abord, hors des filtres de fusion (ils n'ont pas d'écho dans le maillage).
      const have=analysis.connectors||(analysis.connectors=[]);
      pivotConnectors(result.pivots,analysis.bounds).forEach((c,i)=>{
        const round3=v=>v.map(x=>Math.round(x*1e3)/1e3+0);
        have.push({name:'src-'+c.type+'-pivot-'+i,face:'source',type:c.type,role:c.role,rod:false,hole:false,blind:false,
          position:round3(c.position),axis:round3(c.axis),up:round3(c.hingeAxis),hinge:true,hingeAxis:round3(c.hingeAxis),pivot:true,
          radius:c.radius,diameter:c.radius*2,depth:0,confidence:2,undersideTube:false,fromSource:true,source:c.source,
          span:Math.round(c.span*1e3)/1e3,...(c.nubRadius?{nubRadius:c.nubRadius}:{}),...(c.pinRadius?{pinRadius:c.pinRadius}:{})});
      });
    }
    if(analysis&&result&&result.pivots&&result.pivots.small&&result.pivots.small.length){
      const have=analysis.connectors||(analysis.connectors=[]),r3=v=>v.map(x=>Math.round(x*1e3)/1e3+0);
      result.pivots.small.forEach((f,i)=>{
        const nub=f.kind==='nub',up=f.lineAxis||upFor(f.axis);
        have.push({name:'src-'+(nub?'nub':'dimple')+(f.pair?'-pair-':'-')+i,face:'source',type:nub?'nub':'dimple',role:nub?'output':'input',rod:false,hole:!nub,blind:false,
          position:r3(f.pos),axis:r3(f.axis),up:r3(up),radius:f.radius,diameter:f.radius*2,depth:Math.round(f.depth*1e3)/1e3,confidence:2,undersideTube:false,
          fromSource:true,source:nub?'bump-nub':'small-hole',small:true,pair:!!f.pair,span:Math.round((f.span||0)*1e3)/1e3});
      });
    }
    if(!analysis||!result||!result.connectors.length)return analysis;
    // Creux lus dans un box5 : ignorés si le maillage a déjà un creux au même endroit (les pièces qui marchent ne changent pas).
    const seen=(s,m)=>m.type==='socket'&&m.role==='input'&&sameLine(s,m)&&s.axis.every((v,i)=>Math.abs(v-m.axis[i])<1e-3);
    result={...result,connectors:result.connectors.filter(s=>s.source!=='box-pocket'||!analysis.connectors.concat(result.connectors).some(m=>m!==s&&m.source!=='box-pocket'&&seen(s,m)))};
    const complete=result.unknown.length===0;
    const fams=new Set(result.connectors.map(FAMILY));
    const sourceStuds=result.connectors.filter(c=>FAMILY(c)==='stud');
    // Tenon ouvert (stud2a…) : le maillage voit le trou du sommet comme un « pion » (rod) et un « clip » de rayon 4.
    // La source décrit un vrai tenon sur cette droite : ces échos sont retirés (sauf déclarations du catalogue).
    if(complete&&sourceStuds.length){
      analysis.connectors=analysis.connectors.filter(m=>{
        if(m.face==='catalog')return true;
        const onStud=sourceStuds.some(s=>sameLine(s,m));
        if(m.type==='stud'&&m.rod&&onStud)return false;
        // Écho du trou du tenon (au sommet du tenon, à ≤ HOLE_ECHO_ZONE LDU de lui) : remplacé par le trou exact du .dat (`hollow`). Une AUTRE pince sur la même droite
        // (le C de la pince 4081b, au milieu de deux tenons ouverts en vis-à-vis) n'est pas un écho : elle reste.
        if(m.type==='clip'&&sourceStuds.some(s=>sameLine(s,m)&&Math.hypot(s.position[0]-m.position[0],s.position[1]-m.position[1],s.position[2]-m.position[2])<=HOLE_ECHO_ZONE)){
          const exact=result.connectors.some(h=>h.hollow&&sameLine(h,m));
          if(m.hollow?exact:true)return false;                                               // trou du maillage déjà donné par la source : remplacé ; autre écho : retiré comme avant
        }
        return true;
      });
    }
    analysis.connectors=analysis.connectors.filter(m=>{
      const fam=FAMILY(m);if(!fam)return true;
      const twin=result.connectors.find(s=>FAMILY(s)===fam&&sameLine(s,m)&&(fam==='stud'||fam==='pin'||fam==='axle'||fam==='axlehole'||fam==='hole'||fam==='bar'));
      if(twin)return false;                                                                    // remplacé par la version exacte
      // Un connecteur « pion » ou « tenon » du maillage proche d'une droite source de la même famille est un écho.
      if(fam==='stud'&&complete&&sourceStuds.length&&m.role==='output'&&(m.depth||0)<=4.5&&m.face!=='catalog')return false;
      if((fam==='axle'||fam==='axlehole')&&complete&&fams.has(fam)&&m.face!=='catalog')return false;
      return true;
    });
    // Trous borgnes : on garde la profondeur mesurée par le maillage sur la même droite si la source n'en a pas.
    result.connectors.forEach(s=>{if(s.blind&&!s.depth)s.depth=4;});
    // Rotule : le col Ø8 et la coque sphérique ressemblent, dans le maillage, à une barre / une pince / un creux. Ces échos (non confirmés par le .dat) sont retirés.
    const balls=result.connectors.filter(c=>c.ball);
    if(balls.length){
      const near=m=>balls.some(b=>Math.hypot(b.position[0]-m.position[0],b.position[1]-m.position[1],b.position[2]-m.position[2])<=BALL_ZONE*Math.max(1,(b.radius||BALL_RADIUS)/BALL_RADIUS));
      analysis.connectors=analysis.connectors.filter(m=>m.fromSource||m.face==='catalog'||m.ball||!near(m));
    }
    // Charnière à doigts : le bout arrondi des doigts et leurs trous de clic ressemblent, dans le maillage, à des barres / pinces de rayon 4. Ces échos sont retirés.
    const hinges=result.connectors.filter(c=>c.hinge);
    if(hinges.length){
      const nearHinge=m=>hinges.some(h=>Math.hypot(h.position[0]-m.position[0],h.position[1]-m.position[1],h.position[2]-m.position[2])<=HINGE_ZONE);
      analysis.connectors=analysis.connectors.filter(m=>m.fromSource||m.face==='catalog'||m.hinge||!((m.type==='bar'||m.type==='clip')&&nearHinge(m)));
    }
    // Charnière pivotante : tout ce que le maillage voit sur l'axe (trou, pion, faux « trou de roue »…) est un écho.
    if(result.connectors.some(c=>c.swivel))analysis.connectors=analysis.connectors.filter(m=>m.face==='catalog'||m.swivel||!onSwivel(m));
    analysis.connectors.push(...result.connectors);
    analysis.sourceScan={studs:result.studCount,unknown:result.unknown,complete};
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

  const api=Object.freeze({scan,merge,makeResolver,pickGrip});
  if(typeof window!=='undefined')window.LDrawScan=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})();
