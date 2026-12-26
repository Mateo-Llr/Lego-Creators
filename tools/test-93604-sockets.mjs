import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.THREE = require('three');
globalThis.window = globalThis;
require('../node_modules/three/examples/js/loaders/LDrawLoader.js');
require('../connectors.js');

const rootPath = 'assets/tiles/93604.dat';
const cache = {};
const fileMap = {};
const visited = new Set();

function resolve(ref) {
  const normalized = ref.replace(/\\/g, '/').toLowerCase();
  const candidates = [
    path.join('assets/tiles', path.basename(normalized)),
    path.join('assets/ldraw/official/parts', normalized),
    path.join('assets/ldraw/official/parts', path.basename(normalized)),
    path.join('assets/ldraw/official/p', normalized),
    path.join('assets/ldraw/official/p', path.basename(normalized))
  ];
  return candidates.find(candidate => fs.existsSync(candidate)) || null;
}

async function preload(file) {
  const identity = file.toLowerCase();
  if (visited.has(identity)) return;
  visited.add(identity);
  const text = fs.readFileSync(file, 'utf8');
  const relative = file.replace(/^assets\\ldraw\\official\\/, '').replace(/^assets\\tiles\\/, '');
  for (const key of [file, relative, path.basename(file)]) cache[key.toLowerCase()] = text;
  for (const key of [relative, path.basename(file)]) fileMap[key] = key.toLowerCase();

  for (const line of text.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields[0] !== '1' || fields.length < 15) continue;
    const ref = fields.slice(14).join(' ');
    const dependency = resolve(ref);
    if (!dependency) throw new Error(`Sous-pièce introuvable : ${ref}`);
    const key = ref.replace(/\\/g, '/').toLowerCase();
    cache[key] = fs.readFileSync(dependency, 'utf8');
    fileMap[ref] = key;
    fileMap[key] = key;
    await preload(dependency);
  }
}

await preload(rootPath);
const loader = new THREE.LDrawLoader();
loader.setFileMap(fileMap);
loader.subobjectCache = Object.assign(loader.subobjectCache, cache);
const model = await new Promise((resolveModel, reject) => {
  try { loader.parse(cache['93604.dat'], '93604.dat', resolveModel); }
  catch (error) { reject(error); }
});

const analysis = BrickConnectors.analyze(model);
const sockets = analysis.connectors.filter(c => c.type === 'socket' && c.axis[1] > .9);
const halfSockets = [[-30, 0], [30, 0]];
for (const [x, z] of halfSockets) {
  const found = sockets.some(c => Math.abs(c.position[0] - x) < .1 && Math.abs(c.position[2] - z) < .1);
  if (!found) throw new Error(`Demi-creux manquant à x=${x}, z=${z}`);
}
if (sockets.length !== 12) throw new Error(`93604 : 12 creux attendus, ${sockets.length} détectés`);
console.log(`93604 : ${sockets.length} creux détectés, dont les deux demi-creux de bord.`);
