// Test Node : node ldraw-scan.test.mjs  (télécharge les .dat depuis un miroir GitHub de la bibliothèque LDraw)
import {createRequire} from 'module';const require=createRequire(import.meta.url);
const S=require('./ldraw-scan.js');
const BASE='https://raw.githubusercontent.com/gkjohnson/ldraw-parts-library/master/complete/ldraw/',memo=new Map();
async function get(ref){ref=ref.replace(/\\/g,'/').toLowerCase();
  const dirs=ref.startsWith('s/')?['parts/']:/^\d/.test(ref)&&!/^\d+-\d+/.test(ref)?['parts/','p/']:['p/','parts/'];
  for(const d of dirs){const k=d+ref;if(!memo.has(k))memo.set(k,fetch(BASE+k).then(r=>r.ok?r.text():null).catch(()=>null));const t=await memo.get(k);if(t)return t;}return null;}
let fail=0;const ok=(c,m)=>{if(!c){fail++;console.log('ÉCHEC',m);}else console.log('ok   ',m);};
const count=(r,f)=>r.connectors.filter(f).length;
const T=async id=>S.scan(await get(id+'.dat'),get);
let r;
r=await T('3001');ok(count(r,c=>c.type==='stud')===8,'3001 : 8 tenons');
r=await T('3003');ok(count(r,c=>c.type==='stud')===4,'3003 : 4 tenons');
r=await T('3068b');ok(r.connectors.length===0,'3068b (tuile) : aucun tenon');
r=await T('3010');ok(count(r,c=>c.type==='stud')===4,'3010 : 4 tenons');
r=await T('3460');ok(count(r,c=>c.type==='stud')===8,'3460 : 8 tenons');
r=await T('3741');ok(true,'3741 lu sans erreur');
r=await T('87087');ok(count(r,c=>c.type==='stud'&&c.axis[1]===-1)===1&&count(r,c=>c.type==='stud'&&c.axis[1]===0)===1,'87087 : 1 tenon dessus + 1 latéral (SNOT)');
r=await T('4733');ok(count(r,c=>c.type==='stud')===5,'4733 : 5 tenons');
r=await T('3705');ok(count(r,c=>c.type==='axle'&&Math.abs(c.depth-80)<.01)===2,'3705 : axe de 80 LDU, 2 bouts');
r=await T('3673');ok(count(r,c=>c.type==='stud'&&c.rod&&Math.abs(c.depth-20)<.01)===2,'3673 : pion, 2 bouts de 20 LDU');
r=await T('6558');ok(count(r,c=>c.rod)===2,'6558 : pion long, pas d’écho');
r=await T('3895');ok(count(r,c=>c.type==='socket'&&c.hole&&Math.abs(c.depth-20)<.01)===22,'3895 : 11 trous traversants de 20 LDU');
r=await T('3647');ok(count(r,c=>c.type==='axlehole')===2,'3647 : trou d’axe traversant');
r=await T('6589');ok(count(r,c=>c.type==='axlehole')===2,'6589 : trou d’axe (dents)');
// fusion
const mesh={connectors:[
  {type:'stud',role:'output',position:[0,-4,0],axis:[0,-1,0],radius:6,depth:4,confidence:.8},
  {type:'stud',role:'output',position:[30,-4,0],axis:[0,-1,0],radius:6,depth:4,confidence:.8},   // fantôme
  {type:'socket',role:'input',position:[0,24,0],axis:[0,1,0],radius:6,depth:20,confidence:1}      // creux de grille : conservé
]};
r=await T('3005');S.merge(mesh,r);
ok(mesh.connectors.filter(c=>c.type==='stud').length===1&&mesh.connectors.some(c=>c.type==='socket'&&!c.hole),'fusion : fantôme retiré, creux conservé');
console.log(fail?fail+' échec(s)':'tous les tests passent');process.exit(fail?1:0);
