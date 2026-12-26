// Vérifie que tous les fichiers LDraw référencés par les animaux se résolvent
// dès le premier candidat (aucun 404 de recherche). Usage : node tools/test-animals-paths.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(ROOT, 'animals.js'), 'utf8');

// Extrait SPECIES, ANIMAL_PARTS et readCandidates tels quels, sans le reste du module (qui dépend du moteur 3D).
const speciesBlock = src.match(/const SPECIES=\[[\s\S]*?\];/)[0];
const animalPartsBlock = src.match(/const ANIMAL_PARTS=new Set\([^;]*\);/)[0];
const candidatesBlock = src.match(/function readCandidates\(name\)\{[\s\S]*?\n\}/)[0];
const sandbox = { Set, String, console, hex: n => n };
vm.createContext(sandbox);
const expected = vm.runInContext(speciesBlock + '\n' + animalPartsBlock + '\n' + candidatesBlock + '\n({SPECIES,readCandidates,ANIMAL_PARTS})', sandbox);

const seen = new Map();   // chemin → nombre de références
let fails = 0;
const ok = (cond, msg) => { if (!cond) fails++; console.log((cond ? 'OK  : ' : 'FAIL: ') + msg); };

function resolve(name) {
  const list = expected.readCandidates(name);
  const first = list[0];
  const exists = fs.existsSync(path.join(ROOT, first));
  seen.set(first, (seen.get(first) || 0) + 1);
  if (!exists) {
    ok(false, `${name} → premier candidat absent : ${first} (candidats : ${list.join(', ')})`);
    return null;
  }
  return first;
}

const queue = [];
for (const s of expected.SPECIES) {
  queue.push(s.part + '.dat');
  if (s.neck) queue.push(s.neck + '.dat');
}
const visited = new Set();
while (queue.length) {
  const name = queue.shift().toLowerCase().replace(/\\/g, '/');
  if (visited.has(name)) continue;
  visited.add(name);
  const file = resolve(name);
  if (!file) continue;
  for (const line of fs.readFileSync(path.join(ROOT, file), 'utf8').split(/\r?\n/)) {
    const t = line.trim().split(/\s+/);
    if (t[0] === '1') queue.push(t.slice(14).join(' ').toLowerCase().replace(/\\/g, '/'));
  }
}
ok(fails === 0, `aucun 404 de recherche (${visited.size} fichiers LDraw distincts, ${Array.from(seen.values()).reduce((a, b) => a + b, 0)} références)`);
console.log('Fichiers utilisés :');
for (const [f, n] of Array.from(seen.entries()).sort()) console.log(`  ${n}× ${f}`);
console.log(fails ? fails + ' échec(s)' : 'TOUT EST OK');
process.exit(fails ? 1 : 0);
