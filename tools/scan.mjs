#!/usr/bin/env node
// ==========================================================================
// Outil unique d'analyse des pièces (remplace analyze-parts.mjs + inspect-part.mjs).
// Il utilise EXACTEMENT connectors.js, comme le jeu.
//
//   node tools/scan.mjs                    rapport sur tout assets/tiles/catalog.json (rien n'est modifié)
//   node tools/scan.mjs 12622 14769        seulement ces pièces (ids)
//   node tools/scan.mjs 12622 --detail     liste chaque connecteur (position, axe, profondeur)
//   node tools/scan.mjs 12622 --deps       arbre des fichiers LDraw référencés (manquants / invalides)
//   node tools/scan.mjs --write            écrit les connecteurs détectés dans catalog.json (sauvegarde .bak)
//   node tools/scan.mjs --root <dossier>   racine du projet (par défaut : parent de tools/)
//
// Prérequis : npm install three@0.128.0 --no-save   (sauf pour --deps, qui n'en a pas besoin)
//
// Contrôles automatiques (colonne « alertes ») :
//   aucun connecteur · sous-pièces manquantes · aucun tenon dessus (brique/plaque) · aucun creux dessous
//   tenons opposés superposés : deux tenons sur la même ligne, sens contraires (= un fantôme, tenon compté à l'envers)
//   tenon dans une boîte de collision : le tenon est pris dans le volume de collision, donc il gênera la pièce voisine
//   verrouillée : entrée "locked": true, jamais réécrite par --write
// ==========================================================================
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const args=process.argv.slice(2);
const has=n=>args.includes(n);
const opt=(n,d)=>{const i=args.indexOf(n);return i>=0&&args[i+1]&&!args[i+1].startsWith('--')?args[i+1]:d;};
const root=path.resolve(opt('--root',path.join(path.dirname(fileURLToPath(import.meta.url)),'..')));
const ids=args.filter((a,i)=>!a.startsWith('--')&&args[i-1]!=='--root').map(a=>a.replace(/\.dat$/i,'').toLowerCase());
const WRITE=has('--write'),DETAIL=has('--detail'),DEPS=has('--deps'),DEBUG=has('--debug');

const tilesDir=path.join(root,'assets','tiles'),catalogPath=path.join(tilesDir,'catalog.json');
const lib=path.join(root,'assets','ldraw'),channels=['official','unofficial'];
const libraryDirs=channels.map(c=>path.join(lib,c));
const fail=m=>{console.error('✗ '+m);process.exit(1);};
const round=(v,n=2)=>Math.round(v*10**n)/10**n;

// ---------- --deps : arbre des dépendances LDraw (même règles de résolution que mirror-ldraw.mjs / le jeu) ----------
const refsOf=t=>[...new Set(t.split(/\r?\n/).filter(l=>/^\s*1\s/.test(l)).map(l=>l.trim().split(/\s+/)).filter(f=>f.length>=15).map(f=>f.slice(14).join(' ').replace(/\\/g,'/').toLowerCase()))];
const candidates=ref=>{
  if(ref.startsWith('s/'))return channels.map(c=>c+'/parts/'+ref);
  const primitive=!/^\d{3,}/.test(ref)&&!/^u\d/.test(ref);
  if(ref.startsWith('48/')||ref.startsWith('8/'))return channels.map(c=>c+'/p/'+ref);
  return channels.flatMap(c=>primitive?[c+'/p/'+ref,c+'/parts/'+ref]:[c+'/parts/'+ref,c+'/p/'+ref]);
};
function inspectDeps(id){
  const start=path.join(tilesDir,id+'.dat');
  if(!fs.existsSync(start)){console.log('✗ introuvable : '+start);return 1;}
  const seen=new Set();let problems=0;
  const visit=(file,depth)=>{
    for(const ref of refsOf(fs.readFileSync(file,'utf8'))){
      if(seen.has(ref))continue;seen.add(ref);
      const found=candidates(ref).map(c=>path.join(lib,c)).find(p=>fs.existsSync(p))||['tiles','heads','body','legs'].map(d=>path.join(root,'assets',d,ref)).find(p=>fs.existsSync(p));
      if(!found){console.log('✗ MANQUANT  '+' '.repeat(Math.min(depth,6))+ref);problems++;continue;}
      const sub=fs.readFileSync(found,'utf8'),lines=sub.split(/\r?\n/);
      const bad=!sub.trim()||/^\s*</.test(sub)||!/^\s*0\s/.test(sub)||/fallback/i.test(lines.slice(0,5).join('\n'))||(lines[0]||'').trim().toLowerCase()==='0 '+path.basename(found).toLowerCase();
      if(bad)problems++;
      console.log((bad?'✗ SUSPECT   ':'✓           ')+' '.repeat(Math.min(depth,6))+path.relative(lib,found).replace(/\\/g,'/')+'  ('+sub.length+' o)');
      if(!bad)visit(found,depth+1);
    }
  };
  console.log('\nPièce : '+path.relative(root,start));visit(start,0);
  console.log(seen.size+' fichier(s) référencé(s), '+problems+' problème(s).');
  return problems;
}
if(DEPS){
  if(!ids.length)fail('--deps demande au moins un id (ex. node tools/scan.mjs 12622 --deps).');
  process.exit(ids.reduce((n,id)=>n+inspectDeps(id),0)?1:0);
}

// ---------- three.js r128 + LDrawLoader + connectors.js (comme la page) ----------
const req=createRequire(path.join(root,'package.json'));
let THREE;
try{THREE=req('three');}catch(_){fail('three.js introuvable. Dans le dossier du projet : npm install three@0.128.0 --no-save');}
globalThis.THREE=THREE;globalThis.window=globalThis.window||globalThis;
try{req('three/examples/js/loaders/LDrawLoader.js');}catch(e){fail('LDrawLoader introuvable ('+e.message+'). Il faut three@0.128.0.');}
if(!THREE.LDrawLoader)fail('THREE.LDrawLoader non défini.');
const connectorsFile=path.join(root,'connectors.js');
if(!fs.existsSync(connectorsFile))fail('connectors.js introuvable dans '+root);
vm.runInThisContext(fs.readFileSync(connectorsFile,'utf8'),{filename:connectorsFile});
const BrickConnectors=globalThis.BrickConnectors;
if(!BrickConnectors)fail('connectors.js n’a pas défini BrickConnectors.');

THREE.FileLoader.prototype.load=function(url,onLoad,_p,onError){
  const base=String(this.path||'').replace(/\\/g,'/'),rel=String(url).replace(/\\/g,'/');
  const list=[base+rel,...libraryDirs.map(d=>d.replace(/\\/g,'/')+'/'+rel)];
  setImmediate(()=>{
    for(const f of list){try{if(fs.existsSync(f)&&fs.statSync(f).isFile()){onLoad(fs.readFileSync(f,'utf8'));return;}}catch(_){}}
    if(onError)onError(new Error('Fichier introuvable : '+rel));
  });
};
async function loadModel(entry){
  const library=path.join(lib,entry.library||'official').replace(/\\/g,'/'),official=path.join(lib,'official').replace(/\\/g,'/');
  const config=path.join(official,'LDConfig.ldr'),partFile=path.join(tilesDir,entry.file);
  if(!fs.existsSync(partFile))throw new Error('fichier '+entry.file+' absent de assets/tiles/');
  if(!fs.existsSync(config))throw new Error('LDConfig.ldr introuvable : '+config);
  const text=fs.readFileSync(partFile,'utf8'),loader=new THREE.LDrawLoader();
  loader.setFileMap({});
  await new Promise((res,rej)=>{try{loader.parse(fs.readFileSync(config,'utf8'),official+'/',res);}catch(e){rej(e);}});
  loader.setMaterials(loader.materials.slice());loader.setPath(library+'/');
  const missing=[],warn=console.warn;
  console.warn=(...a)=>{const m=a.join(' ');if(/could not be found/.test(m))missing.push(m.replace(/^LDrawLoader: /,''));else warn(...a);};
  try{
    const model=await new Promise((res,rej)=>{const t=setTimeout(()=>rej(new Error('délai dépassé')),30000);loader.parse(text,library+'/',g=>{clearTimeout(t);res(g);});});
    model.userData.ldrawSourceText=text;return {model,missing};
  }finally{console.warn=warn;}
}

// ---------- rapport ----------
const faceName=a=>{const i=a.findIndex(v=>Math.abs(v)>.5),s=a[i]>0;return i===1?(s?'bas':'haut'):(s?'+':'-')+'xyz'[i];};
const countBy=(list,f)=>{const m={};list.forEach(c=>{const k=f(c);m[k]=(m[k]||0)+1;});return m;};
const fmt=m=>Object.entries(m).map(([k,v])=>k+':'+v).join(' ');
const inBox=(p,b,eps=.3)=>p.every((v,i)=>v>b.min[i]+eps&&v<b.max[i]-eps);

if(!fs.existsSync(catalogPath))fail('catalogue introuvable : '+catalogPath);
const catalog=JSON.parse(fs.readFileSync(catalogPath,'utf8'));
if(!catalog||!Array.isArray(catalog.parts))fail('catalog.json : format invalide.');
const selected=catalog.parts.filter(p=>!ids.length||ids.includes(String(p.id).toLowerCase()));
if(!selected.length)fail('aucune pièce ne correspond à : '+ids.join(', '));

const rows=[],notes=[];let updated=0;
for(const entry of selected){
  const row={id:entry.id,pièce:(entry.name||'').slice(0,30)},flags=[];
  try{
    const {model,missing}=await loadModel(entry);
    if(missing.length){notes.push('['+entry.id+'] sous-pièces absentes : '+[...new Set(missing)].join(' ; '));flags.push('sous-pièces manquantes');}
    const analysis=BrickConnectors.analyze(model),cs=analysis.connectors,studs=cs.filter(c=>c.type==='stud'&&c.role==='output');
    const sockets=cs.filter(c=>c.type==='socket'&&c.role==='input');
    row.tenons=studs.length;row['tenons par face']=fmt(countBy(studs,c=>faceName(c.axis)));
    row.creux=sockets.length;row.barres=cs.filter(c=>c.type==='bar').length;row.pinces=cs.filter(c=>c.type==='clip').length;
    row.roues=cs.filter(c=>c.type==='wpin'||c.type==='whole').length;
    if(analysis.bounds){
      const {min,max}=analysis.bounds,nx=Math.round((max[0]-min[0])/20),nz=Math.round((max[2]-min[2])/20);
      row.grille=nx+'x'+nz;row['creux dessous']=sockets.filter(c=>c.axis[1]>.5).length;
      if(['Briques','Plaques','Tuiles'].includes(entry.category)&&!row['creux dessous'])flags.push('aucun creux dessous');
    }
    if(['Briques','Plaques'].includes(entry.category)&&!studs.some(c=>c.axis[1]<-.5))flags.push('aucun tenon dessus');
    // tenons opposés superposés : même ligne, sens contraires
    const lines=new Map();
    studs.forEach(c=>{const a=c.axis.findIndex(v=>Math.abs(v)>.5),k=a+'|'+[0,1,2].filter(i=>i!==a).map(i=>Math.round(c.position[i]*2)).join(',');
      (lines.get(k)||lines.set(k,[]).get(k)).push(Math.sign(c.axis[a]));});
    const opposed=[...lines.values()].filter(s=>s.includes(1)&&s.includes(-1)).length;
    if(opposed)flags.push('tenons opposés superposés : '+opposed);
    // tenon pris dans une boîte de collision
    const stuck=studs.filter(c=>{const mid=c.position.map((v,i)=>v-c.axis[i]*Math.min(2,(c.depth||4)/2));return analysis.boxes.some(b=>inBox(mid,b));}).length;
    if(stuck)flags.push('tenon dans une boîte de collision : '+stuck);
    if(!cs.length)flags.push('aucun connecteur');
    if(entry.locked)flags.push('verrouillée');
    if(DETAIL){
      console.log('\n── '+entry.id+' : '+cs.length+' connecteur(s) ──');
      cs.forEach(c=>console.log('  '+c.type.padEnd(6)+c.role.padEnd(7)+'pos['+c.position.map(v=>round(v,1)).join(', ')+'] axe['+c.axis.map(v=>round(v,2)).join(', ')+'] r='+round(c.radius,1)+' prof='+round(c.depth||0,1)));
    }
    if(WRITE&&!entry.locked&&cs.length){
      entry.connectors=cs.map(c=>({type:c.type,role:c.role,position:c.position.map(v=>round(v)),axis:c.axis.map(v=>round(v,3)),radius:round(c.radius),depth:round(c.depth||0)}));
      entry.connectorMode='replace';updated++;
    }
  }catch(e){flags.push('ÉCHEC : '+(e&&e.message||e));if(DEBUG)console.error(e);}
  row.alertes=flags.join(' ; ');rows.push(row);
}
console.log('\nAnalyse de '+rows.length+' pièce(s) — '+root+'\n');
console.table(rows);notes.forEach(n=>console.log('• '+n));
const bad=rows.filter(r=>r.alertes&&!/^verrouillée$/.test(r.alertes)).length;
console.log('\n'+rows.length+' pièce(s), '+bad+' avec alerte(s).');
if(WRITE){
  fs.writeFileSync(catalogPath+'.bak',fs.readFileSync(catalogPath));
  fs.writeFileSync(catalogPath,JSON.stringify(catalog,null,2)+'\n');
  console.log('✓ '+updated+' pièce(s) mise(s) à jour (sauvegarde : catalog.json.bak). "locked": true protège une entrée.');
}else console.log('(Rien n’a été modifié. --write enregistre les connecteurs dans catalog.json.)');
if(bad)process.exitCode=1;
