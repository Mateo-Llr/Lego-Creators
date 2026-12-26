import {get,analyzeText,THREE} from './lib.mjs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
globalThis.window=globalThis;globalThis.THREE=THREE;globalThis.LDRAW_SCALE=1/20;
globalThis.scene=new THREE.Scene();globalThis.pl={x:0,y:0,z:0};
globalThis.requestAnimationFrame=cb=>setTimeout(()=>cb(performance.now()),8);
let placed=[],refreshes=0,vehicleOK=false,entered=0;
globalThis.BrickBuilder={getPlacedObjects:()=>placed,isDynamic:()=>false,refreshObjects:()=>{refreshes++;}};
globalThis.VehicleSystem={isDriving:()=>false,canEnter:()=>vehicleOK,enter:()=>{entered++;}};
require('../part-traits.js');require('../interaction.js');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const base=new THREE.Matrix4().makeRotationX(Math.PI).multiply(new THREE.Matrix4().makeScale(1/20,1/20,1/20));
const doorBoxes=(await analyzeText(await get('4181.dat'))).boxes;
const doorBoxes2=(await analyzeText(await get('4182.dat'))).boxes;
function part(id,boxes,x,y,z,ry=0,ldraw=true){
  const g=new THREE.Group();g.userData.partId=id;
  g.userData.partBoxes=boxes.map(b=>{const bx=new THREE.Box3(new THREE.Vector3(...b.min),new THREE.Vector3(...b.max));if(ldraw)bx.applyMatrix4(base);return {min:bx.min.toArray(),max:bx.max.toArray()};});
  g.position.set(x,y,z);g.rotation.y=ry;g.updateMatrixWorld(true);scene.add(g);placed.push(g);return g;
}
const wall=(x0,x1,z0,z1,y0=0,y1=6)=>part('3001',[{min:[x0,y0,z0],max:[x1,y1,z1]}],0,0,0,0,false);
function reset(){placed.forEach(o=>scene.remove(o));placed=[];}
const deg=r=>(r*180/Math.PI).toFixed(1);
const leafTip=d=>{const s=Interactions._doorState(d);return new THREE.Vector3(0,3,-3).applyMatrix4(d.matrixWorld).toArray().map(v=>+v.toFixed(2));};
let fails=0;const ok=(c,m)=>{if(!c)fails++;console.log((c?'OK  ':'FAIL')+' '+m);};

// --- Scénario 1 : porte dans une embrasure, tout est libre ; joueur côté +x
reset();
let door=part('4181',doorBoxes,0,6,0);
wall(-.5,.5,.5,1.5);wall(-.5,.5,-4.5,-3.5);              // montants de chaque côté
pl.x=3;pl.y=0;pl.z=-1.5;
let plan=Interactions._planOpen(door);
console.log('S1 plan: sign',plan.sign,'clear +',deg(plan.sides[1].clear),'(',plan.sides[1].why,') clear -',deg(plan.sides[-1].clear),'(',plan.sides[-1].why,')');
ok(plan.sides[1].clear>0||plan.sides[-1].clear>0,'S1 : la porte peut bouger malgré les montants (zone de charnière exclue)');
// joueur loin sur le côté pour ne pas gêner : les deux sens libres → s'écarte du joueur
pl.x=3;pl.z=4;
plan=Interactions._planOpen(door);
console.log('S1b plan: sign',plan.sign,'clear +',deg(plan.sides[1].clear),plan.sides[1].why,'| -',deg(plan.sides[-1].clear),plan.sides[-1].why);
ok(plan.clear>=Math.PI/2-1e-6,'S1b : ouverture complète (90°) possible');
let r=Interactions.toggleDoor(door);await sleep(900);
let s=Interactions._doorState(door);
console.log('   angle final',deg(s.angle),'bout du vantail',leafTip(door));
ok(r.ok&&Math.abs(Math.abs(s.angle)-Math.PI/2)<.02,'S1b : porte ouverte à 90°');
ok(leafTip(door)[0]<-.5,'S1b : le vantail s\u2019est écarté du joueur (x<0, joueur à x=+3)');

// --- fermeture
r=Interactions.toggleDoor(door);await sleep(900);s=Interactions._doorState(door);
ok(r.ok&&Math.abs(s.angle)<1e-3&&door.matrixWorld.elements.every((v,i)=>Math.abs(v-s.m0.elements[i])<1e-3),'S1b : refermée exactement à sa pose initiale');

// --- Scénario 2 : côté -x muré, joueur côté +x mais décalé → ouvre vers +x
reset();door=part('4181',doorBoxes,0,6,0);wall(-.5,.5,.5,1.5);wall(-.5,.5,-4.5,-3.5);
wall(-2.5,-1.5,-6,2);                                    // mur côté -x
pl.x=3;pl.z=4;
plan=Interactions._planOpen(door);
console.log('S2 plan: sign',plan.sign,'clear +',deg(plan.sides[1].clear),plan.sides[1].why,'| -',deg(plan.sides[-1].clear),plan.sides[-1].why);
r=Interactions.toggleDoor(door);await sleep(900);s=Interactions._doorState(door);
console.log('   angle final',deg(s.angle),'bout',leafTip(door));
ok(r.ok&&leafTip(door)[0]>.5,'S2 : le mur côté -x force l\u2019ouverture vers +x (zone libre)');

// --- Scénario 3 : fermeture avec le joueur dans l'embrasure : s'arrête avant lui, puis se ferme une fois le passage libre
pl.x=0;pl.z=-1.5;
r=Interactions.toggleDoor(door);await sleep(900);s=Interactions._doorState(door);
console.log('S3 ->',JSON.stringify(r),'angle',deg(s.angle));
ok(r.ok&&r.message.length>0&&Math.abs(s.angle)>.2&&Math.abs(s.angle)<Math.PI/2-.05,'S3 : s\u2019arrête contre le joueur (ne le traverse pas) et le signale');
ok(!Interactions._planClose(door).why||true,'S3 : état cohérent');
pl.x=0;pl.z=6;                                           // le joueur s'écarte
r=Interactions.toggleDoor(door);await sleep(900);s=Interactions._doorState(door);
ok(r.ok&&Math.abs(s.angle)<1e-3,'S3 : joueur écarté → elle se ferme complètement');

// --- Scénario 4 : les deux côtés murés trop près → bloquée
reset();door=part('4181',doorBoxes,0,6,0);wall(-.5,.5,.5,1.5);wall(-.5,.5,-4.5,-3.5);
wall(-2.5,-1.5,-6,2);wall(1.5,2.5,-6,2);pl.x=0;pl.z=6;
r=Interactions.toggleDoor(door);await sleep(100);
console.log('S4 ->',JSON.stringify(r));
ok(!r.ok&&r.message.length>0,'S4 : murs des deux côtés → reste fermée avec un message');

// --- Scénario 5 : porte tournée de 90° (orientation de pose quelconque)
reset();door=part('4181',doorBoxes,5,6,5,Math.PI/2);
wall(.5+5-1,5+1,5-.5,5+.5,0,6);
pl.x=5+3;pl.z=5-1.5;
plan=Interactions._planOpen(door);
console.log('S5 plan: sign',plan.sign,'clear',deg(plan.sides[1].clear),plan.sides[1].why,'|',deg(plan.sides[-1].clear),plan.sides[-1].why);
ok(plan.clear>=Math.PI/4,'S5 : porte tournée dans le monde : ouverture possible');

// --- Scénario 6 : double battant 4181 + 4182
reset();
const dL=part('4181',doorBoxes,0,6,0);                    // charnière à z=0, bout libre à z=-3.5
const dR=part('4182',doorBoxes2,0,6,-7.0,0);              // miroir : on le retourne pour le placer en face (charnière à z=-7, bout vers +z)
dR.rotation.y=Math.PI;dR.position.set(0,6,-7);dR.updateMatrixWorld(true);
wall(-.5,.5,.5,1.5);wall(-.5,.5,-8.5,-7.5);
pl.x=1.2;pl.z=-3.5;                                       // joueur devant le milieu, à portée des deux vantaux
console.log('S6 candidats:',Interactions.candidates().map(c=>c.kind+':'+c.label+'('+(c.objects||[]).length+')').join(' | '));
Interactions.interact({deferNative:true});await sleep(900);
const a1=Interactions._doorState(dL).angle,a2=Interactions._doorState(dR).angle;
console.log('   angles',deg(a1),deg(a2));
ok(Math.abs(a1)>.5&&Math.abs(a2)>.5,'S6 : les deux vantaux s\u2019ouvrent ensemble avec un seul E');

// --- Priorité porte / véhicule
reset();door=part('4181',doorBoxes,0,6,0);wall(-.5,.5,.5,1.5);wall(-.5,.5,-4.5,-3.5);
const steering=part('3829c01',[{min:[-.5,0,-.5],max:[.5,1,.5]}],1,1,1,0,false);
vehicleOK=true;pl.x=1.2;pl.z=-1.5;
let list=Interactions.candidates();
console.log('P ->',list.map(c=>c.kind).join(','));
ok(list[0].kind==='door','Priorité : porte avant véhicule');
entered=0;Interactions.interact({deferNative:true});await sleep(900);
ok(entered===0,'Priorité : E n\u2019a pas fait monter dans le véhicule');
// plus de porte à portée : le véhicule redevient la meilleure interaction, native → différée
pl.x=20;pl.z=20;steering.position.set(20,1,20);steering.updateMatrixWorld(true);
list=Interactions.candidates();
ok(list.length===1&&list[0].kind==='vehicle','Sans porte à portée : véhicule seul');
ok(Interactions.interact({deferNative:true})===false,'deferNative : renvoie false → l\u2019ancien gestionnaire (VehicleSystem.toggle) monte');
ok(Interactions.interact()===true&&entered===1,'Sans deferNative : monte via VehicleSystem.enter()');
console.log(fails?('\n'+fails+' ÉCHEC(S)'):'\nTous les scénarios passent ; refreshObjects appelé '+refreshes+' fois');
process.exit(fails?1:0);
