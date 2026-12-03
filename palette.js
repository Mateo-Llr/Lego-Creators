// ==========================================================================
// Palette GLOBALE (COLORS / NAMES de core.js) : un seul composant pour tous les menus
// (couleur de construction, couleur de peau…). Les couleurs sont des briques de tailles
// différentes, emboîtées comme dans une vue de dessus : chaque brique montre ses tenons.
// Usage : const p=makePalette(element, ()=>indexCourant, i=>choisir(i)); p.refresh();
// ==========================================================================
const BRICK_RECTS=[   // [colonne, rangée, largeur, hauteur] sur une grille 8×4 entièrement remplie
  [0,0,1,1],[2,0,1,1],[3,0,1,1],[5,0,1,2],[6,0,1,1],
  [2,1,2,1],[4,1,1,1],[6,1,1,1],[7,1,1,1],
  [0,2,1,2],[1,2,2,1],[3,2,1,1],[4,2,1,2],[6,2,2,1],
  [1,3,3,1],[6,3,2,1],
  [1,0,1,1],[0,1,1,1],[1,1,1,1],[4,0,1,1],[7,0,1,1],[5,2,1,1],[5,3,1,1]
];
function makePalette(host,get,pick){
  const rects=COLORS.length===BRICK_RECTS.length?BRICK_RECTS:COLORS.map((_,i)=>[i%8,Math.floor(i/8),1,1]);
  host.classList.add('palette');
  host.style.setProperty('--rows',Math.max(...rects.map(r=>r[1]+r[3])));
  const grid=document.createElement('div');grid.className='pal-grid';grid.setAttribute('role','group');
  const label=document.createElement('div');label.className='pal-name';label.setAttribute('aria-live','polite');
  const show=i=>{label.textContent=NAMES[i];};
  const btns=COLORS.map((c,i)=>{
    const [x,y,w,h]=rects[i],b=document.createElement('button');
    b.type='button';b.className='pal-brick';b.title=NAMES[i];b.setAttribute('aria-label',NAMES[i]);
    b.style.setProperty('--c','#'+c.toString(16).padStart(6,'0'));
    b.style.gridColumn=(x+1)+' / span '+w;b.style.gridRow=(y+1)+' / span '+h;
    b.onclick=()=>pick(i);
    b.onmouseenter=b.onfocus=()=>show(i);b.onmouseleave=b.onblur=()=>show(get());
    grid.appendChild(b);return b;
  });
  host.append(grid,label);
  return{refresh(){btns.forEach((b,i)=>{const on=i===get();b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});show(get());}};
}
