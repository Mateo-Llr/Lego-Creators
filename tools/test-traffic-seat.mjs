// Vérifie que le pivot d'assise d'une figurine IA suit son propre modèle de jambes.
// Usage : node tools/test-traffic-seat.mjs
import fs from 'node:fs';
import THREE from '../node_modules/three/build/three.js';

const source=fs.readFileSync(new URL('../vehicle.js',import.meta.url),'utf8');
const start=source.indexOf('function seatFigure(parent,figure,hipLocal){');
if(start<0)throw new Error('VehicleSystem.seatFigure introuvable');
const open=source.indexOf('{',start);let depth=0,end=-1;
for(let i=open;i<source.length;i++){
  if(source[i]==='{')depth++;
  else if(source[i]==='}'&&--depth===0){end=i+1;break;}
}
if(end<0)throw new Error('VehicleSystem.seatFigure incomplète');
const seatFigure=Function('characterDimensions','LEG_SIT',`return (${source.slice(start,end)});`)(()=>({hip:9}),-Math.PI/2);
const parent=new THREE.Group(),root=new THREE.Group(),legs=new THREE.Group();
parent.add(root);root.add(legs);legs.position.y=.65;
const figure={root,hipHeight:2.45,uAL:{value:0},uAR:{value:0}};
const target={x:2,y:8,z:-3},pivotInLegs=1.8;
const ok=(condition,message)=>{if(!condition)throw new Error(message);console.log('OK : '+message);};
ok(seatFigure(parent,figure,target),'place la figurine');
const pivotY=root.position.y+legs.position.y+pivotInLegs;
ok(Math.abs(pivotY-target.y)<1e-8,'le pivot des hanches du PNJ rejoint le point d’assise malgré l’alignement de ses jambes');
ok(figure.uAL.value===-Math.PI/2&&figure.uAR.value===-Math.PI/2,'plie les deux jambes en position assise');

// Régression : le calcul de cloneFigure doit conserver l’alignement propre aux jambes clonées.
const network=fs.readFileSync(new URL('../network.js',import.meta.url),'utf8');
ok(network.includes('legsCopy.position.y+uLegPivot.value'),'cloneFigure calcule le pivot depuis les jambes propres au PNJ');
