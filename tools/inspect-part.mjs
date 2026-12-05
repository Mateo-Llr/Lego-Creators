#!/usr/bin/env node
// Diagnostic : liste récursivement les fichiers LDraw dont dépend une pièce, avec leur chemin, taille et première ligne.
//   node tools/inspect-part.mjs 30643          (depuis la racine du projet)
// Signale les fichiers manquants, vides, ou qui ne ressemblent pas à du LDraw (page HTML d'erreur, etc.).
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const id=(process.argv[2]||'30643').replace(/\.dat$/i,'');
const lib=path.join(root,'assets','ldraw');
const channels=['official','unofficial'];
const refsOf=t=>[...new Set(t.split(/\r?\n/).filter(l=>/^\s*1\s/.test(l)).map(l=>l.trim().split(/\s+/)).filter(f=>f.length>=15).map(f=>f.slice(14).join(' ').replace(/\\/g,'/').toLowerCase()))];
const candidates=ref=>{
  if(ref.startsWith('s/'))return channels.map(c=>c+'/parts/'+ref);
  const primitive=!/^\d{3,}/.test(ref)&&!/^u\d/.test(ref);
  if(ref.startsWith('48/')||ref.startsWith('8/'))return channels.map(c=>c+'/p/'+ref);
  return channels.flatMap(c=>primitive?[c+'/p/'+ref,c+'/parts/'+ref]:[c+'/parts/'+ref,c+'/p/'+ref]);
};
const start=path.join(root,'assets','tiles',id+'.dat');
if(!fs.existsSync(start)){console.log('✗ introuvable : '+start);process.exit(1);}
const seen=new Set();let problems=0;
function visit(file,depth){
  const text=fs.readFileSync(file,'utf8');
  for(const ref of refsOf(text)){
    if(seen.has(ref))continue;seen.add(ref);
    const found=candidates(ref).map(c=>path.join(lib,c)).find(p=>fs.existsSync(p));
    if(!found){console.log('✗ MANQUANT  '+ref);problems++;continue;}
    const sub=fs.readFileSync(found,'utf8');
    const first=(sub.split(/\r?\n/).find(l=>l.trim())||'').slice(0,70);
    const stub=/fallback/i.test(sub.split(/\r?\n/).slice(0,5).join('\n'))||(sub.split(/\r?\n/)[0]||'').trim().toLowerCase()==='0 '+path.basename(found).toLowerCase();
    const bad=stub||!sub.trim()||/^\s*</.test(sub)||!/^\s*0\s/.test(sub);
    if(bad)problems++;
    console.log((bad?'✗ SUSPECT   ':'✓ ')+' '.repeat(Math.min(depth,6))+path.relative(lib,found).replace(/\\/g,'/')+'  ('+sub.length+' o)  « '+first+' »');
    if(!bad)visit(found,depth+1);
  }
}
console.log('Pièce : '+path.relative(root,start)+'\n');
visit(start,0);
console.log('\n'+seen.size+' fichier(s) référencé(s), '+problems+' problème(s).');
