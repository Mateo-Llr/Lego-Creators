#!/usr/bin/env node
// ==========================================================================
// Teste chaque pièce de assets/tiles/catalog.json avec la MÊME analyse que le jeu (connectors.js),
// affiche un rapport (tenons / creux / barres / pinces) et peut mettre à jour le catalogue.
//
//   node tools/analyze-parts.mjs                 rapport seul (rien n'est modifié)
//   node tools/analyze-parts.mjs --only 14769    une ou plusieurs pièces (ids séparés par des virgules)
//   node tools/analyze-parts.mjs --write         écrit les connecteurs détectés dans catalog.json
//   node tools/analyze-parts.mjs --root <dossier>   racine du projet (par défaut : dossier parent de tools/)
//
// Prérequis (une fois, à la racine du projet) :  npm install three@0.128.0 --no-save
//
// --write : pour chaque pièce, enregistre la liste complète des connecteurs détectés (connectorMode "replace").
// Le jeu n'a alors plus qu'à les lire, et tu peux les corriger à la main. Une entrée avec "locked": true est ignorée
// (à utiliser pour une pièce dont tu as réglé les connecteurs toi-même).
// ==========================================================================
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const args=process.argv.slice(2);
const has=name=>args.includes(name);
const opt=(name,fallback)=>{const i=args.indexOf(name);return i>=0&&args[i+1]&&!args[i+1].startsWith('--')?args[i+1]:fallback;};
const root=path.resolve(opt('--root',path.join(path.dirname(fileURLToPath(import.meta.url)),'..')));
const only=opt('--only','').split(',').map(s=>s.trim()).filter(Boolean);
const write=has('--write');

const catalogPath=path.join(root,'assets','tiles','catalog.json');
const tilesDir=path.join(root,'assets','tiles');
const libraryDirs=['official','unofficial'].map(name=>path.join(root,'assets','ldraw',name));

function fail(message){console.error('✗ '+message);process.exit(1);}

// ---------- three.js r128 + LDrawLoader (mêmes versions que la page) ----------
const req=createRequire(path.join(root,'package.json'));
let THREE;
try{THREE=req('three');}catch(_){fail('three.js introuvable. Dans le dossier du projet : npm install three@0.128.0 --no-save');}
globalThis.THREE=THREE;
globalThis.window=globalThis.window||globalThis;
try{req('three/examples/js/loaders/LDrawLoader.js');}
catch(error){fail('LDrawLoader introuvable ('+error.message+'). Il faut three@0.128.0 (les fichiers examples/js ont disparu des versions récentes).');}
if(!THREE.LDrawLoader)fail('THREE.LDrawLoader non défini après chargement.');

// ---------- connectors.js : exactement le fichier du jeu ----------
const connectorsFile=path.join(root,'connectors.js');
if(!fs.existsSync(connectorsFile))fail('connectors.js introuvable dans '+root);
vm.runInThisContext(fs.readFileSync(connectorsFile,'utf8'),{filename:connectorsFile});
const BrickConnectors=globalThis.BrickConnectors||(globalThis.window&&globalThis.window.BrickConnectors);
if(!BrickConnectors)fail('connectors.js n’a pas défini BrickConnectors.');

// ---------- lecture des fichiers .dat depuis le disque (à la place de fetch) ----------
THREE.FileLoader.prototype.load=function(url,onLoad,onProgress,onError){
  const base=String(this.path||'').replace(/\\/g,'/');
  const rel=String(url).replace(/\\/g,'/');
  const candidates=[base+rel,...libraryDirs.map(dir=>dir.replace(/\\/g,'/')+'/'+rel)];
  setImmediate(()=>{
    for(const file of candidates){
      try{if(fs.existsSync(file)&&fs.statSync(file).isFile()){onLoad(fs.readFileSync(file,'utf8'));return;}}catch(_){}
    }
    if(onError)onError(new Error('Fichier introuvable : '+rel));
  });
};

async function loadModel(entry){
  const library=path.join(root,'assets','ldraw',entry.library||'official').replace(/\\/g,'/');
  const officialLibrary=path.join(root,'assets','ldraw','official').replace(/\\/g,'/');
  const config=path.join(officialLibrary,'LDConfig.ldr');
  const partFile=path.join(tilesDir,entry.file);
  if(!fs.existsSync(partFile))throw new Error('fichier '+entry.file+' absent de assets/tiles/');
  if(!fs.existsSync(config))throw new Error('LDConfig.ldr introuvable : '+config);
  const text=fs.readFileSync(partFile,'utf8');
  const loader=new THREE.LDrawLoader();
  loader.setFileMap({});                              // parse() seul ne l'initialise pas (load() le fait)
  // Three.js r128 n'expose pas preloadMaterials(). Parser LDConfig.ldr
  // remplit loader.materials ; setMaterials() les installe dans le scope
  // racine pour qu'ils restent disponibles pendant l'analyse de la pièce.
  const configText=fs.readFileSync(config,'utf8');
  await new Promise((resolve,reject)=>{
    try{loader.parse(configText,officialLibrary+'/',resolve);}catch(error){reject(error);}
  });
  loader.setMaterials(loader.materials.slice());
  loader.setPath(library+'/');
  const missing=[],warn=console.warn;
  console.warn=(...a)=>{const m=a.join(' ');if(/could not be found/.test(m))missing.push(m.replace(/^LDrawLoader: /,''));else warn(...a);};
  try{
    const model=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('délai dépassé pendant le chargement')),30000);
      loader.parse(text,library+'/',group=>{clearTimeout(timer);resolve(group);});
    });
    model.userData.ldrawSourceText=text;
    return {model,missing};
  }finally{console.warn=warn;}
}

const summarize=list=>({
  studs:list.filter(c=>c.type==='stud'&&c.role==='output').length,
  sockets:list.filter(c=>c.type==='socket'&&c.role==='input').length,
  bars:list.filter(c=>c.type==='bar'&&c.role==='output').length,
  clips:list.filter(c=>c.type==='clip'&&c.role==='input').length
});
const round=(v,n=2)=>Math.round(v*10**n)/10**n;

// ---------- catalogue ----------
if(!fs.existsSync(catalogPath))fail('catalogue introuvable : '+catalogPath);
const catalog=JSON.parse(fs.readFileSync(catalogPath,'utf8'));
if(!catalog||!Array.isArray(catalog.parts))fail('catalog.json : format invalide.');
const selected=catalog.parts.filter(p=>!only.length||only.includes(p.id));
if(!selected.length)fail('aucune pièce ne correspond à --only '+only.join(','));

const rows=[],notes=[];
let updated=0;
for(const entry of selected){
  const row={id:entry.id,nom:entry.name};
  try{
    const {model,missing}=await loadModel(entry);
    if(missing.length)notes.push('['+entry.id+'] sous-pièces absentes : '+[...new Set(missing)].join(' ; '));
    const analysis=BrickConnectors.analyze(model);
    const connectors=analysis.connectors;
    Object.assign(row,summarize(connectors));
    if(analysis.bounds){
      const {min,max}=analysis.bounds;
      const nx=Math.round((max[0]-min[0])/20),nz=Math.round((max[2]-min[2])/20);
      row.grille=nx+'x'+nz;
      row.dessous=connectors.filter(c=>c.type==='socket'&&c.axis[1]>.5).length;   // creux ouverts vers le bas (Y LDraw vers le bas)
      row.attendu=nx*nz;
    }
    row.boites=analysis.boxes.length;
    const flags=[];
    if(!connectors.length)flags.push('aucun connecteur');
    if(missing.length)flags.push('sous-pièces manquantes');
    if(row.attendu&&row.dessous!==undefined&&['Briques','Plaques','Tuiles'].includes(entry.category)&&row.dessous<row.attendu&&row.dessous===0)flags.push('aucun creux dessous');
    if(entry.locked)flags.push('verrouillée');
    row.alertes=flags.join(', ');
    if(write&&!entry.locked&&connectors.length){
      entry.connectors=connectors.map(c=>({
        type:c.type,role:c.role,position:c.position.map(v=>round(v)),axis:c.axis.map(v=>round(v,3)),
        radius:round(c.radius),depth:round(c.depth||0)
      }));
      entry.connectorMode='replace';
      updated++;
    }
  }catch(error){
    row.alertes='ÉCHEC : '+(error&&error.message||error);
    if(has('--debug'))console.error(error);
  }
  rows.push(row);
}

console.log('\nAnalyse de '+rows.length+' pièce(s) — dossier : '+root+'\n');
console.table(rows.map(r=>({
  id:r.id,pièce:(r.nom||'').slice(0,34),tenons:r.studs,creux:r.sockets,barres:r.bars,pinces:r.clips,
  'creux dessous / grille':r.grille?r.dessous+' / '+r.attendu+' ('+r.grille+')':'',boîtes:r.boites,alertes:r.alertes||''
})));
notes.forEach(n=>console.log('• '+n));

if(write){
  fs.writeFileSync(catalogPath+'.bak',fs.readFileSync(catalogPath));
  fs.writeFileSync(catalogPath,JSON.stringify(catalog,null,2)+'\n');
  console.log('\n✓ '+updated+' pièce(s) mise(s) à jour dans '+path.relative(root,catalogPath)+' (sauvegarde : catalog.json.bak).');
  console.log('  Mets "locked": true sur une entrée pour la protéger d’une prochaine écriture.');
}else{
  console.log('\n(Rien n’a été modifié. Ajoute --write pour enregistrer les connecteurs détectés dans catalog.json.)');
}
