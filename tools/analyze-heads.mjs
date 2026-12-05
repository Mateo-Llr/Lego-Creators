#!/usr/bin/env node
// Vérifie l'orientation des connecteurs de cou de toutes les têtes LDraw.
// Repère LDraw : +Y pointe vers le bas ; le connecteur du cou doit donc être
// situé près de maxY et son axe doit pointer vers +Y.
// Usage : node tools/analyze-heads.mjs [--only 3626cp0d.dat]

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const root = path.resolve(opt('--root', path.join(path.dirname(fileURLToPath(import.meta.url)), '..')));
const only = opt('--only', '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const headsDir = path.join(root, 'assets', 'heads');
const catalogFile = path.join(headsDir, 'catalog.js');
const libraryDirs = ['official', 'unofficial'].map(name => path.join(root, 'assets', 'ldraw', name));

function fail(message) { console.error('✗ ' + message); process.exit(1); }
if (!fs.existsSync(catalogFile)) fail('assets/heads/catalog.js introuvable. Exécute generate-head-catalog.js avant cette analyse.');

const require = createRequire(path.join(root, 'package.json'));
let THREE;
try { THREE = require('three'); }
catch { fail('three.js introuvable. À la racine du projet : npm install three@0.128.0 --no-save'); }
globalThis.THREE = THREE;
globalThis.window = globalThis.window || globalThis;
try { require('three/examples/js/loaders/LDrawLoader.js'); }
catch (error) { fail('LDrawLoader introuvable : ' + error.message + '. Cette analyse requiert three@0.128.0.'); }
if (!THREE.LDrawLoader) fail('THREE.LDrawLoader non défini.');
const connectorsFile = path.join(root, 'connectors.js');
if (!fs.existsSync(connectorsFile)) fail('connectors.js introuvable.');
vm.runInThisContext(fs.readFileSync(connectorsFile, 'utf8'), { filename: connectorsFile });
if (!globalThis.BrickConnectors) fail('BrickConnectors non défini par connectors.js.');

const sandbox = { window: {}, Object };
vm.runInNewContext(fs.readFileSync(catalogFile, 'utf8'), sandbox, { filename: catalogFile });
const entries = sandbox.window.BRICKWORLD_HEADS;
if (!Array.isArray(entries)) fail('BRICKWORLD_HEADS absent du catalogue.');

THREE.FileLoader.prototype.load = function(url, onLoad, onProgress, onError) {
  const base = String(this.path || '').replace(/\\/g, '/');
  const rel = String(url).replace(/\\/g, '/');
  const candidates = [base + rel, ...libraryDirs.map(dir => dir.replace(/\\/g, '/') + '/' + rel)];
  setImmediate(() => {
    for (const file of candidates) {
      try { if (fs.existsSync(file) && fs.statSync(file).isFile()) { onLoad(fs.readFileSync(file, 'utf8')); return; } } catch {}
    }
    if (onError) onError(new Error('Fichier LDraw introuvable : ' + rel));
  });
};

async function loadHead(entry) {
  const file = path.join(headsDir, entry.file);
  if (!fs.existsSync(file)) throw new Error('fichier absent : ' + entry.file);
  const library = path.join(root, 'assets', 'ldraw', entry.library || 'official').replace(/\\/g, '/');
  const officialLibrary = path.join(root, 'assets', 'ldraw', 'official').replace(/\\/g, '/');
  const config = path.join(officialLibrary, 'LDConfig.ldr');
  if (!fs.existsSync(config)) throw new Error('LDConfig.ldr introuvable : ' + config);

  const loader = new THREE.LDrawLoader();
  loader.setFileMap({});

  // Three.js r128 n'expose pas preloadMaterials(). On parse donc le fichier
  // de palette avec le loader, puis on transfère ses matériaux dans le scope
  // racine pour qu'ils restent disponibles pendant l'analyse de la pièce.
  const configText = fs.readFileSync(config, 'utf8');
  await new Promise((resolve, reject) => {
    try { loader.parse(configText, officialLibrary + '/', resolve); }
    catch (error) { reject(error); }
  });
  loader.setMaterials(loader.materials.slice());
  loader.setPath(library + '/');

  const text = fs.readFileSync(file, 'utf8');
  const model = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('délai dépassé')), 30000);
    loader.parse(text, library + '/', group => { clearTimeout(timer); resolve(group); });
  });
  return model;
}

function localBounds(model) {
  model.updateWorldMatrix(true, true);
  const inverse = model.matrixWorld.clone().invert();
  const bounds = new THREE.Box3().makeEmpty();
  model.traverse(node => {
    if (!node.isMesh || !node.geometry) return;
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
    if (node.geometry.boundingBox) bounds.union(node.geometry.boundingBox.clone().applyMatrix4(inverse.clone().multiply(node.matrixWorld)));
  });
  return bounds;
}

const selected = entries.filter(entry => !only.length || only.includes(entry.file.toLowerCase()) || only.includes(path.parse(entry.file).name.toLowerCase()));
if (!selected.length) fail('Aucune tête ne correspond à --only ' + only.join(', '));
const rows = [];
for (const entry of selected) {
  const row = { file: entry.file, name: entry.name, status: 'OK' };
  try {
    const model = await loadHead(entry);
    const bounds = localBounds(model);
    if (bounds.isEmpty()) throw new Error('géométrie vide');
    const minY = bounds.min.y, maxY = bounds.max.y, height = Math.max(.001, maxY - minY);
    const connectors = globalThis.BrickConnectors.detect(model);
    const sockets = connectors.filter(c => c.type === 'socket' && c.role === 'input' && Math.abs(c.axis[1]) > .8);
    const neckCandidates = sockets.filter(c => c.position[1] >= maxY - height * .42)
      .sort((a, b) => b.position[1] - a.position[1] || (b.confidence || 0) - (a.confidence || 0));
    const neck = neckCandidates[0];
    row.boundsY = [Number(minY.toFixed(2)), Number(maxY.toFixed(2))];
    row.verticalSockets = sockets.length;
    row.neckY = neck ? Number(neck.position[1].toFixed(2)) : null;
    row.neckAxisY = neck ? Number(neck.axis[1].toFixed(2)) : null;
    if (!neck) row.status = 'À VÉRIFIER : aucun socket dans la zone basse (+Y LDraw)';
    else if (neck.axis[1] < 0) row.status = 'AXE INVERSÉ : le runtime doit normaliser vers +Y';
  } catch (error) {
    row.status = 'ÉCHEC : ' + (error?.message || error);
  }
  rows.push(row);
}

console.log('\nContrôle des connecteurs de cou — repère LDraw : +Y vers le bas\n');
console.table(rows);
const bad = rows.filter(row => row.status !== 'OK').length;
console.log(`\n${rows.length} tête(s) contrôlée(s), ${bad} avertissement(s).`);
if (bad) process.exitCode = 1;
