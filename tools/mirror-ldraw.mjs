#!/usr/bin/env node
// Copie dans assets/ldraw/ tout ce que les modèles du jeu demandent à la bibliothèque LDraw :
// sous-pièces (parts/s/…), primitives (p/…), pièces référencées (973.dat…) et LDConfig.ldr.
// Le navigateur ne peut pas les lire sur library.ldraw.org depuis un autre site (blocage CORS) : le jeu les lit donc
// dans assets/ldraw/ (voir LDRAW_LIBRARY dans figure.js). Même arborescence que le site : assets/ldraw/official/p/stud.dat…
//
//   node tools/mirror-ldraw.mjs           → analyse tous les .dat de assets/ (hors assets/ldraw), télécharge ce qui manque
//   node tools/mirror-ldraw.mjs --force   → retélécharge tout
//   node tools/mirror-ldraw.mjs --strict  → code de sortie 1 si une référence reste introuvable (par défaut : avertissement)
// Workflow complet après ajout de modèles/pièces : node tools/update-assets.mjs. Node 18+.
// Les fichiers LDraw sont sous licence CC BY 4.0 (crédit déjà présent dans le jeu).
import {readdir,readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const assets=path.join(root,'assets'),out=path.join(assets,'ldraw');
const BASE=(process.env.LDRAW_BASE||'https://library.ldraw.org/library/').replace(/\/?$/,'/');
const force=process.argv.includes('--force'),strict=process.argv.includes('--strict');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// ---- mêmes règles que figure.js (ldrawReferences / dependencyPaths) ----
function references(text){
  const refs=new Set();
  text.split(/\r?\n/).forEach(line=>{
    if(!/^\s*1\s/.test(line))return;
    const f=line.trim().split(/\s+/);
    if(f.length>=15)refs.add(f.slice(14).join(' ').replace(/\\/g,'/'));
  });
  return [...refs];
}
function dependencyPaths(ref,library){
  const file=ref.toLowerCase(),channels=library==='unofficial'?['unofficial','official']:['official','unofficial'];
  if(file.startsWith('s/'))return channels.map(c=>c+'/parts/'+file);
  const primitive=!/^\d{3,}/.test(file)&&!/^u\d/.test(file),pc=library==='unofficial'?['official','unofficial']:channels;
  if(file.startsWith('48/'))return pc.map(c=>c+'/p/'+file);
  if(file.startsWith('p/'))return pc.map(c=>c+'/'+file);
  if(file.startsWith('parts/')||file.startsWith('models/'))return channels.map(c=>c+'/'+file);
  return (primitive?pc:channels).flatMap(c=>primitive?[c+'/p/'+file,c+'/parts/'+file]:[c+'/parts/'+file,c+'/p/'+file]);
}

// ---- téléchargement (une requête à la fois, reprise sur 429/5xx) ----
let active=0;const waiting=[];
const slot=()=>new Promise(res=>{const go=()=>{if(active<1){active++;res();}else waiting.push(go);};go();});
const release=()=>{active--;const n=waiting.shift();if(n)n();};
const memo=new Map();let downloaded=0,reused=0,aliased=0;
function retryDelay(response,attempt){
  const retryAfter=response.headers.get('Retry-After');
  const seconds=Number(retryAfter);
  if(Number.isFinite(seconds)&&seconds>0)return seconds*1000;
  const date=Date.parse(retryAfter||'');
  if(Number.isFinite(date))return Math.max(0,date-Date.now());
  return Math.min(8000,500*2**attempt);
}
function get(rel){   // texte du fichier, ou null s'il n'existe pas (404) sur le site
  if(!memo.has(rel))memo.set(rel,(async()=>{
    const target=path.join(out,rel);
    if(!force){try{
      const t=await readFile(target,'utf8');
      // fichier de remplacement local (« local fallback », ou 1re ligne = son propre nom) : à retélécharger
      const stub=/fallback/i.test(t.split(/\r?\n/).slice(0,5).join('\n'))||t.split(/\r?\n/)[0].trim().toLowerCase()==='0 '+path.basename(rel).toLowerCase();
      if(!stub){reused++;return t;}
      console.log('fichier de remplacement remplacé : '+rel);
    }catch{}}
    await slot();
    try{
      for(let attempt=0;attempt<6;attempt++){
        let res;
        await sleep(1000);
        try{res=await fetch(BASE+rel);}catch(error){if(attempt===5)throw error;await sleep(500*2**attempt);continue;}
        if(res.status===404)return null;
        if(res.status===429||res.status>=500){await sleep(retryDelay(res,attempt));continue;}
        if(!res.ok)throw new Error('HTTP '+res.status+' pour '+rel);
        const text=await res.text();
        await mkdir(path.dirname(target),{recursive:true});await writeFile(target,text);downloaded++;
        return text;
      }
      throw new Error('trop de tentatives pour '+rel);
    }finally{release();}
  })());
  return memo.get(rel);
}

const missing=new Set();
async function crawl(text,library,origin,seen){
  await Promise.all(references(text).map(async ref=>{
    const key=ref.toLowerCase();if(seen.has(key))return;seen.add(key);
    let found=null;
    const candidates=dependencyPaths(ref,library);
    for(const candidate of candidates){
      found=await get(candidate);
      if(found!==null){
        const sub=p=>p.replace(/^(official|unofficial)\//,'');
        if(candidate!==candidates[0]&&sub(candidate)===sub(candidates[0])){   // même sous-chemin, autre canal
          const alias=path.join(out,candidates[0]);
          try{await readFile(alias,'utf8');}catch{await mkdir(path.dirname(alias),{recursive:true});await writeFile(alias,found);aliased++;}
        }
        break;
      }
    }
    if(found===null){missing.add(ref+'  (demandé par '+origin+')');return;}
    await crawl(found,library,origin,seen);
  }));
}
async function* walk(dir){
  for(const e of await readdir(dir,{withFileTypes:true})){
    const p=path.join(dir,e.name);
    if(e.isDirectory()){if(p!==out)yield* walk(p);}
    else if(/\.dat$/i.test(e.name))yield p;
  }
}

const roots=[];
try{for await(const f of walk(assets))roots.push(f);}catch(error){console.error('Dossier assets/ introuvable :',error.message);process.exit(1);}
console.log(roots.length+' fichier(s) .dat à analyser dans assets/');
if(!await get('official/LDConfig.ldr')){console.error('LDConfig.ldr introuvable sur '+BASE);process.exit(1);}
for(const file of roots){
  const text=await readFile(file,'utf8');
  const library=/!LDRAW_ORG\s+Unofficial/i.test(text)?'unofficial':'official';   // un fichier « Unofficial_Part » se résout d'abord côté non officiel, comme dans le jeu
  await crawl(text,library,path.relative(root,file).replace(/\\/g,'/'),new Set());
}
await mkdir(out,{recursive:true});
await writeFile(path.join(out,'README.txt'),'Copie des fichiers de la bibliothèque LDraw (https://library.ldraw.org/) nécessaires au jeu, générée par tools/mirror-ldraw.mjs.\nLicence CC BY 4.0 : https://creativecommons.org/licenses/by/4.0/\n');
console.log('\n'+downloaded+' fichier(s) téléchargé(s), '+reused+' déjà présent(s)'+(aliased?', '+aliased+' copie(s) de secours (canal unofficial)':'')+' → '+path.relative(root,out)+'/');
if(missing.size){
  console.warn('\n'+missing.size+' référence(s) introuvable(s) dans les bibliothèques officielle et non officielle :');
  [...missing].sort().forEach(m=>console.warn('  - '+m));
  console.warn('  → le modèle concerné s\'affiche sans ces morceaux (le jeu tentera en vain de les charger : erreurs 404 dans la console).');
  console.warn('    Ces fichiers n\'existent pas sur library.ldraw.org : vérifie la référence de la pièce qui les demande.');
  if(strict)process.exitCode=1;
}
