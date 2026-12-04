#!/usr/bin/env node
// Télécharge dans assets/tiles/ les pièces LDraw officielles utilisées par le monde (voir world-parts.js).
//   node tools/fetch-parts.mjs               → toutes les pièces du monde (celles déjà présentes sont ignorées)
//   node tools/fetch-parts.mjs --force       → les retélécharge
//   node tools/fetch-parts.mjs 3070b 3068b   → en plus, ces pièces supplémentaires (numéro, avec ou sans .dat)
// Node 18+ (fetch intégré). Les primitives (stud.dat, 4-4edge.dat…) ne sont pas à télécharger : le jeu les
// charge depuis library.ldraw.org et les garde en cache, comme pour les têtes et les coiffures.
import {writeFile,mkdir,access} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Garder cette liste identique à PARTS dans world-parts.js (+ 15570 : les pièces du HUD / d'argent, déjà présente chez toi).
const WORLD_PARTS=[
  '3024',   // Plate 1 x 1        : cellule du terrain, de l'eau, fleurs ; son tenon sert au terrain
  '3005',   // Brick 1 x 1        : troncs, cactus, pièces du joueur
  '3003',   // Brick 2 x 2
  '3001',   // Brick 2 x 4        : murs des maisons
  '3002',   // Brick 2 x 3        : linteau de porte
  '2456',   // Brick 2 x 6        : linteau de porte
  '3020',   // Plate 2 x 4        : toits
  '15570',  // Plate 1 x 1 Round : pièce d'argent (alias métallique de 6141)
  '60474',  // Plate 4 x 4 Round with Hole and Snapstud : base des joysticks tactiles (touch.js)
  '14769'   // Tile 2 x 2 Round with Round Underside Stud : partie mobile des joysticks (touch.js)
];
const BASE='https://library.ldraw.org/library/official/parts/';
const dir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','assets','tiles');
const exists=p=>access(p).then(()=>true,()=>false);

const args=process.argv.slice(2),force=args.includes('--force');
const ids=[...new Set([...WORLD_PARTS,...args.filter(a=>!a.startsWith('--')).map(a=>a.replace(/\.dat$/i,'').toLowerCase())])];

await mkdir(dir,{recursive:true});
let ok=0,skipped=0,failed=0;
for(const id of ids){
  const target=path.join(dir,id+'.dat');
  if(!force&&await exists(target)){console.log('=',id+'.dat','(déjà présent)');skipped++;continue;}
  try{
    const res=await fetch(BASE+id+'.dat');
    if(!res.ok)throw new Error('HTTP '+res.status);
    const text=await res.text();
    if(!/^\s*0\s/.test(text))throw new Error('contenu inattendu (pas un fichier LDraw)');
    await writeFile(target,text);
    console.log('+',id+'.dat',' ',(text.split(/\r?\n/)[0]||'').replace(/^0\s+/,''));ok++;
  }catch(error){console.warn('!',id+'.dat','échec :',error.message);failed++;}
}
console.log('\n'+ok+' téléchargée(s), '+skipped+' déjà présente(s), '+failed+' en échec → '+dir);
process.exitCode=failed?1:0;
