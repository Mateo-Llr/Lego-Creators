// Tests locaux du scanner LDraw : aucun accès réseau requis.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const Scan=require('./ldraw-scan.js');
const here=path.dirname(fileURLToPath(import.meta.url));
const assets=path.resolve(here,'../assets');
async function resolve(ref){
  const r=String(ref).replace(/\\/g,'/').toLowerCase();
  const candidates=r.startsWith('s/')
    ?[path.join(assets,'ldraw/official/parts',r),path.join(assets,'ldraw/unofficial/parts',r)]
    :/^\d{3,}/.test(r)
      ?[path.join(assets,'tiles',r),path.join(assets,'ldraw/official/parts',r),path.join(assets,'ldraw/unofficial/parts',r)]
      :[path.join(assets,'ldraw/official/p',r),path.join(assets,'ldraw/official/parts',r),path.join(assets,'ldraw/unofficial/p',r),path.join(assets,'ldraw/unofficial/parts',r)];
  for(const file of candidates){try{return await readFile(file,'utf8');}catch{}}
  return null;
}
let failures=0;
function ok(condition,message){if(!condition){failures++;console.error('FAIL',message);}else console.log('ok  ',message);}
const scanPart=async id=>Scan.scan(await resolve(id+'.dat'),resolve);
const count=(r,type)=>r.connectors.filter(c=>c.type===type).length;

// Régression autonome : le tube stud4 est imbriqué sous une translation et un miroir Y.
// L'ouverture doit être à y=16 (12 + 4), orientée +Y, profondeur 4 LDU.
const fixture='1 16 0 12 0 1 0 0 0 -1 0 0 0 1 stud4.dat';
let r=await Scan.scan(fixture,async ref=>ref.toLowerCase()==='stud4.dat'?'0 primitive stud4 fixture\n':null);
const fixtureSocket=r.connectors.find(c=>c.type==='socket');
ok(!!fixtureSocket&&fixtureSocket.position[1]===16&&fixtureSocket.axis[1]===1&&fixtureSocket.depth===4&&fixtureSocket.undersideTube,
  'stud4 sous transformation : ouverture y=16, axe +Y, profondeur 4 LDU');
const rotatedFixture='1 16 0 0 0 1 0 0 0 0 1 0 -1 0 stud4a.dat';
r=await Scan.scan(rotatedFixture,async()=>null);
const rotatedFixtureSocket=r.connectors.find(c=>c.type==='socket');
ok(!!rotatedFixtureSocket&&rotatedFixtureSocket.position[2]===4&&rotatedFixtureSocket.axis[2]===1&&rotatedFixtureSocket.depth===4,
  'stud4a tourné : ouverture z=4, axe +Z, profondeur 4 LDU');

// Test de fusion autonome : certains connecteurs du maillage n'ont pas le booléen `hole`.
// Ils doivent tout de même être rapprochés des sockets explicitement détectés dans LDraw.
const mergeAnalysis={connectors:[
  {type:'socket',role:'input',position:[20,8,0],axis:[0,1,0],radius:6,depth:99,confidence:1},
  {type:'stud',role:'output',position:[0,-4,0],axis:[0,-1,0],radius:6,depth:4,confidence:1}
]};
const mergeSource=await Scan.scan('1 16 20 12 0 1 0 0 0 -1 0 0 0 1 stud4.dat',async()=>null);
Scan.merge(mergeAnalysis,mergeSource);
ok(mergeAnalysis.connectors.filter(c=>c.type==='socket'&&c.fromSource).length===1,
  'fusion autonome : socket explicite LDraw conservé');
ok(!mergeAnalysis.connectors.some(c=>c.type==='socket'&&!c.fromSource),
  'fusion autonome : approximation maillage sans `hole` remplacée');
ok(mergeAnalysis.connectors.some(c=>c.type==='stud'),
  'fusion autonome : les tenons restent présents');

// Les tests de pièces réelles sont exécutés si le miroir assets/ldraw est présent.
if(await resolve('3020.dat')){
r=await scanPart('3020');
ok(count(r,'stud')===8,'3020 : 8 tenons supérieurs');
ok(count(r,'socket')===3,'3020 : 3 tubes creux inférieurs explicites');
ok(r.connectors.filter(c=>c.type==='socket').every(c=>c.axis[1]===1&&c.position[1]===8&&c.depth===4&&c.undersideTube),'3020 : axes, ouvertures et profondeur LDraw exacts');
ok(r.connectors.filter(c=>c.type==='socket').map(c=>c.position[0]).sort((a,b)=>a-b).join(',')==='-20,0,20','3020 : centres de tubes exacts sur la grille');

r=await scanPart('3001');
ok(count(r,'stud')===8&&count(r,'socket')===3,'3001 : sous-pièce récursive, 8 tenons et 3 tubes');
ok(r.connectors.filter(c=>c.type==='socket').every(c=>c.position[1]===24&&c.depth===20),'3001 : tubes allongés, profondeur 20 LDU');

r=await scanPart('2419');
ok(count(r,'socket')===8,'2419 : les 8 tubes sous la plaque sont détectés');

r=await scanPart('87609');
ok(count(r,'socket')===5,'87609 : primitives stud4a détectées dans la transformation de la pièce');
ok(r.connectors.filter(c=>c.type==='socket').every(c=>c.axis[1]===1&&c.position[1]===16),'87609 : transformation du repère local respectée');


// Une primitive de tube tournée sur une face latérale doit conserver son axe et son ouverture.
const rotatedTube='1 16 0 0 0 1 0 0 0 0 1 0 -1 0 stud4.dat';
r=await Scan.scan(rotatedTube,resolve);
const rotatedSocket=r.connectors.find(c=>c.type==='socket');
ok(!!rotatedSocket&&rotatedSocket.axis[2]===1&&rotatedSocket.position[2]===4,'stud4 tourné : axe Z et centre d’ouverture transformés');

// La source doit remplacer un socket de maillage sur la même droite, sans supprimer les autres familles.
const source=await scanPart('3020');
const analysis={connectors:[
  {type:'socket',role:'input',position:[20,8,0],axis:[0,1,0],radius:6,depth:99,confidence:1},
  {type:'stud',role:'output',position:[0,-4,0],axis:[0,-1,0],radius:6,depth:4,confidence:1}
]};
Scan.merge(analysis,source);
ok(analysis.connectors.filter(c=>c.type==='socket'&&c.fromSource).length===3,'fusion : sockets explicites du fichier conservés');
ok(!analysis.connectors.some(c=>c.type==='socket'&&!c.fromSource&&c.position[0]===20),'fusion : approximation maillage remplacée par la source');
ok(analysis.connectors.some(c=>c.type==='stud'),'fusion : les tenons restent présents');

}else{
  console.log('INFO tests sur pièces réelles ignorés : assets/ldraw/ ou assets/tiles/ absent.');
}

if(failures){console.error(`${failures} test(s) échoué(s)`);process.exit(1);}
console.log('Tous les tests locaux exécutables passent.');
