// Bouton rond rouge, reconstruit d'après la capture de référence. UN SEUL rendu pour tout le jeu :
//   BrickButton.draw(ctx,'N',x,y,diamètre)   dans un canvas (minimap)
//   BrickButton.element('E')                 élément prêt à insérer dans la page (interaction)
(()=>{
'use strict';
const SIZE=34;   // diamètre à l'écran, en px CSS, commun aux deux affichages
// Dégradé et reflet : polynôme de degré 4 ajusté sur les pixels de la capture (un jeu de coefficients par canal R, V, B).
const FILL=[[171.1,-23.9,-37.6,73.8,87.2,40.6,-12.1,60.5,36.2,23.2,-43.7,63.1,-54.2,-20.5,-9.6],[42.9,-36.8,-51.5,112.7,145.7,115.2,-46.1,16.3,-45.3,-18.9,-10.9,-11.2,-34.4,-65.4,-20.8],[30.0,-51.5,-53.3,46.0,141.5,88.0,-37.1,-16.6,-73.7,-35.8,70.8,-14.9,1.9,-82.6,-7.1]];
// Lettres en centièmes du rayon, proportions du B relevées sur la capture.
const GLYPHS={
  B:'M-34 -55H9C29 -55 39 -43 39 -27C39 -15 34 -7 25 -3C37 1 44 12 44 29C44 49 30 60 9 60H-34ZM-11 -39V-14H4C12 -14 15 -19 15 -27C15 -35 12 -39 4 -39ZM-11 8V41H6C15 41 19 35 19 24C19 13 15 8 6 8Z',
  E:'M-30 -55H36V-35H-7V-8H30V11H-7V40H38V60H-30Z',
  F:'M-30 -55H36V-35H-7V-6H30V14H-7V60H-30Z',
  N:'M-37 60V-55H-13L17 4V-55H40V60H16L-14 1V60Z'};
let fill=null;
function fillImage(){
  if(fill)return fill;
  const n=128,cv=document.createElement('canvas');cv.width=cv.height=n;
  const g=cv.getContext('2d'),img=g.createImageData(n,n);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    let u=((x+.5)/n*2-1)*.92,v=((y+.5)/n*2-1)*.92;
    const r=Math.hypot(u,v);if(r>.86){u*=.86/r;v*=.86/r;}   // pas d'extrapolation sous le cerclage
    const t=[];for(let d=0;d<5;d++)for(let j=0;j<=d;j++)t.push(u**(d-j)*v**j);
    const p=(y*n+x)*4;
    for(let k=0;k<3;k++)img.data[p+k]=FILL[k].reduce((s,c,i)=>s+c*t[i],0);
    img.data[p+3]=255;
  }
  g.putImageData(img,0,0);return fill=cv;
}
const sprites=new Map();
function sprite(letter,D){   // D : diamètre en pixels réels
  const key=letter+D;let cv=sprites.get(key);if(cv)return cv;
  cv=document.createElement('canvas');cv.width=cv.height=Math.ceil(D*1.3);
  const g=cv.getContext('2d'),R=D/2,c=cv.width/2;
  g.translate(c,c);g.scale(R/100,R/100);
  const disc=r=>{g.beginPath();g.arc(0,0,r,0,7);};
  // cerclage brun très sombre + ombre portée
  const sh=g.createRadialGradient(3,9,88,3,9,116);sh.addColorStop(0,'rgba(0,0,0,.45)');sh.addColorStop(1,'rgba(0,0,0,0)');
  g.fillStyle=sh;g.beginPath();g.arc(3,9,116,0,7);g.fill();
  g.fillStyle='#2b0f05';disc(100);g.fill();
  // face bombée
  g.save();disc(90);g.clip();g.drawImage(fillImage(),-92,-92,184,184);
  const edge=g.createRadialGradient(0,0,74,0,0,91);edge.addColorStop(0,'rgba(60,12,0,0)');edge.addColorStop(1,'rgba(60,12,0,.55)');
  g.fillStyle=edge;g.fillRect(-100,-100,200,200);g.restore();
  // lettre : liseré flou olive sombre, puis corps presque noir
  const path=GLYPHS[letter]&&new Path2D(GLYPHS[letter]);
  g.lineJoin='round';g.strokeStyle='rgba(50,22,10,.55)';g.lineWidth=9;g.shadowColor='rgba(40,15,5,.6)';g.shadowBlur=D*.05;if(path)g.stroke(path);
  else{g.font='bold 160px "Arial Narrow",Arial,sans-serif';g.textAlign='center';g.textBaseline='middle';g.strokeText(letter,2,8);}
  g.shadowColor='transparent';g.fillStyle='#24140c';
  if(path)g.fill(path,'evenodd');else g.fillText(letter,2,8);   // autres touches (F, R…) : police grasse
  sprites.set(key,cv);return cv;
}
const ratio=()=>Math.min(3,window.devicePixelRatio||1);
function draw(ctx,letter,x,y,d){
  const s=sprite(letter,Math.max(8,Math.round(d)));
  ctx.drawImage(s,x-s.width/2,y-s.width/2);
}
function element(letter,size=SIZE){
  const D=Math.round(size*ratio()),cv=document.createElement('canvas');
  cv.width=cv.height=Math.ceil(D*1.3);
  draw(cv.getContext('2d'),letter,cv.width/2,cv.width/2,D);
  const css=cv.width/ratio()+'px';cv.style.width=cv.style.height=css;
  cv.setAttribute('role','img');cv.setAttribute('aria-label',letter);
  return cv;
}
window.BrickButton=Object.freeze({SIZE,draw,element,ratio});
})();
