#!/usr/bin/env node
// Télécharge dans assets/ les pièces LDraw dont le jeu a besoin.
//
//   node tools/fetch-parts.mjs                 → TOUT : pièces du monde + pièces des personnages
//   node tools/fetch-parts.mjs --characters    → uniquement les pièces des personnages (têtes, torses, jambes, cous)
//   node tools/fetch-parts.mjs --world         → uniquement les pièces du monde (assets/tiles/)
//   node tools/fetch-parts.mjs --force         → retélécharge même ce qui est déjà présent
//   node tools/fetch-parts.mjs --dry-run       → affiche ce qui serait fait, sans rien écrire
//   node tools/fetch-parts.mjs 3070b 3068b     → en plus, ces pièces dans assets/tiles/
//   node tools/fetch-parts.mjs --dir heads 3626pb2287   → ces pièces dans assets/heads/
//   node tools/fetch-parts.mjs --dir auto 3626pb2287 973ptn 41879a   → dossier choisi selon le préfixe
//
// Ce que fait --characters (le cas normal) :
//   1. lit character-presets.js (catalogue de pièces + préréglages) ;
//   2. pour chaque pièce, cherche le fichier d'abord dans la bibliothèque officielle, puis dans la non officielle
//      (le champ « library » du catalogue n'est qu'une indication : on essaie les deux) ;
//   3. l'écrit dans assets/heads/, assets/body/ ou assets/legs/ ;
//   4. signale les pièces introuvables (référence erronée dans character-presets.js).
// Le contrôle final (torses sans bras, sous-pièces manquantes) et le masquage des personnages inutilisables
// sont faits ensuite par tools/check-presets.mjs, une fois les dépendances téléchargées.
//
// Node 18+ (fetch intégré). Les sous-pièces (s/…) et primitives (p/…) sont téléchargées ensuite par
// tools/mirror-ldraw.mjs (lancé par update-assets.mjs).
import { writeFile, readFile, mkdir, access, readdir } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'assets');
const PRESETS_FILE = path.join(ROOT, 'character-presets.js');
const BASE = (process.env.LDRAW_BASE || 'https://library.ldraw.org/library/').replace(/\/?$/, '/');

// Garder cette liste identique à PARTS dans world-parts.js (+ 15570 : pièces du HUD / d'argent).
const WORLD_PARTS = ['3024', '3005', '3003', '3001', '3002', '2456', '3020', '15570', '60474', '14769'];

// Classification automatique par préfixe LDraw (--dir auto).
const DIR_RULES = [
  { dir: 'heads', test: /^(19729|3626|12607|12611|13195|87769)/i },
  { dir: 'body',  test: /^(973|76382)/i },
  { dir: 'legs',  test: /^(97\d|73200|41879|3678)/i },
  { dir: 'tiles', test: /.*/ }
];
const classify = id => DIR_RULES.find(r => r.test.test(id)).dir;

// ---------------------------------------------------------------- arguments
const args = process.argv.slice(2);
const has = name => args.includes(name);
const FORCE = has('--force');
const DRY = has('--dry-run');
const ONLY_CHARACTERS = has('--characters');
const ONLY_WORLD = has('--world');
const optIndex = args.indexOf('--dir');
const dirSpec = optIndex >= 0 && args[optIndex + 1] && !args[optIndex + 1].startsWith('--') ? args[optIndex + 1] : null;
const extraIds = [...new Set(args
  .filter((a, i) => !a.startsWith('--') && i !== optIndex + 1)
  .map(a => a.replace(/\.dat$/i, '').toLowerCase())
  .filter(Boolean))];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const exists = p => access(p).then(() => true, () => false);

// ---------------------------------------------------------------- téléchargement (poli, avec reprises)
async function download(id) {
  // Retourne { text, library } ou null si la pièce n'existe dans aucune des deux bibliothèques.
  for (const library of ['official', 'unofficial']) {
    const url = `${BASE}${library}/parts/${id}.dat`;
    for (let attempt = 0; attempt < 5; attempt++) {
      await sleep(250);
      let res;
      try { res = await fetch(url); }
      catch (error) {
        if (attempt === 4) throw new Error(`réseau : ${error.message}`);
        await sleep(500 * 2 ** attempt);
        continue;
      }
      if (res.status === 404) break;                       // → essayer l'autre bibliothèque
      if (res.status === 429 || res.status >= 500) {       // → réessayer plus tard
        const wait = Number(res.headers.get('Retry-After')) * 1000 || Math.min(8000, 500 * 2 ** attempt);
        await sleep(wait);
        if (attempt === 4) throw new Error(`HTTP ${res.status} (serveur surchargé)`);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!/^\s*0\s/.test(text)) throw new Error('contenu inattendu (pas un fichier LDraw)');
      return { text, library };
    }
  }
  return null;
}

// ---------------------------------------------------------------- lecture du catalogue des personnages
async function loadCharacterCatalog() {
  if (!(await exists(PRESETS_FILE))) throw new Error('character-presets.js introuvable à la racine du projet.');
  const sandbox = { window: { BRICKWORLD_IGNORE_AVAILABILITY: true } };   // voir le filtre en bas de character-presets.js
  vm.runInNewContext(await readFile(PRESETS_FILE, 'utf8'), sandbox, { filename: PRESETS_FILE });
  const parts = sandbox.window.BRICKWORLD_PRESET_PARTS;
  const presets = sandbox.window.BRICKWORLD_PRESETS;
  if (!parts || !Array.isArray(presets)) throw new Error('BRICKWORLD_PRESET_PARTS / BRICKWORLD_PRESETS absents de character-presets.js.');
  return { parts, presets };
}

// Retrouve un fichier déjà présent n'importe où sous assets/ (hors assets/ldraw/).
async function findLocal(file) {
  const wanted = file.toLowerCase();
  const stack = [ASSETS];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (path.resolve(full) !== path.join(ASSETS, 'ldraw')) stack.push(full); }
      else if (e.name.toLowerCase() === wanted) return full;
    }
  }
  return null;
}

// ---------------------------------------------------------------- tâches
const CATEGORY = { heads: 'heads', torsos: 'body', legs: 'legs' };
const tasks = new Map();        // clé "dir/id" → { id, dir, origin }
const addTask = (id, dir, origin, loose = false) => {
  id = id.replace(/\.dat$/i, '').toLowerCase();
  const key = `${dir}/${id}`;
  if (!tasks.has(key)) tasks.set(key, { id, dir, origin: new Set(), loose });
  else if (!loose) tasks.get(key).loose = false;
  tasks.get(key).origin.add(origin);
};

let catalog = null;
if (!ONLY_WORLD) {
  if (!dirSpec && extraIds.length && !ONLY_CHARACTERS) {
    // pièces ponctuelles seulement : pas besoin de lire le catalogue
  } else {
    catalog = await loadCharacterCatalog();
    for (const [category, dir] of Object.entries(CATEGORY)) {
      for (const p of catalog.parts[category] || []) addTask(p.file, p.directory || dir, p.name);
    }
    // pièces citées par un préréglage mais absentes du catalogue (cherchées partout sous assets/ avant de télécharger)
    for (const preset of catalog.presets) {
      if (preset.disabled) continue;
      for (const [field, dir] of [['head', 'heads'], ['torso', 'body'], ['legs', 'legs']]) {
        if (preset[field]) addTask(preset[field], dir, `préréglage ${preset.name}`, true);
      }
    }
  }
}
if (!ONLY_CHARACTERS) {
  if (!dirSpec && !extraIds.length) for (const id of WORLD_PARTS) addTask(id, 'tiles', 'monde');
  for (const id of extraIds) {
    const dir = !dirSpec ? 'tiles' : dirSpec === 'auto' ? classify(id) : dirSpec.split(',').map(s => s.trim()).filter(Boolean).includes(classify(id)) ? classify(id) : dirSpec.split(',')[0].trim();
    addTask(id, dir, 'ligne de commande');
  }
}

console.log(`\n${tasks.size} pièce(s) à traiter${DRY ? ' (simulation)' : ''} :\n`);

// ---------------------------------------------------------------- exécution
const result = { ok: [], present: [], failed: [], notFound: [] };

for (const t of tasks.values()) {
  const target = path.join(ASSETS, t.dir, t.id + '.dat');
  const rel = path.relative(ROOT, target).replace(/\\/g, '/');

  if (!FORCE) {
    // déjà là, dans son dossier ou ailleurs sous assets/ ?
    const local = (await exists(target)) ? target : (t.loose ? await findLocal(t.id + '.dat') : null);
    if (local) {
      const head = (await readFile(local, 'utf8')).split(/\r?\n/).slice(0, 5).join('\n');
      const stub = /fallback/i.test(head);
      if (!stub) {
        console.log('=', t.id + '.dat', `(déjà présent : ${path.relative(ROOT, local).replace(/\\/g, '/')})`);
        result.present.push(t);
        continue;
      }
      console.log('~', t.id + '.dat', 'fichier de remplacement détecté → retéléchargement');
    }
  }
  if (DRY) { console.log('→', t.id + '.dat', '→', rel); continue; }

  try {
    const got = await download(t.id);
    if (!got) {
      console.warn('✗', t.id + '.dat', `introuvable (ni official, ni unofficial) — ${[...t.origin].join(', ')}`);
      result.notFound.push(t);
      continue;
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, got.text);
    const title = (got.text.split(/\r?\n/)[0] || '').replace(/^0\s+/, '');
    console.log('+', t.id + '.dat', `(${t.dir}/, ${got.library})`, title);
    result.ok.push(t);
  } catch (error) {
    console.warn('!', t.id + '.dat', 'échec :', error.message);
    result.failed.push({ ...t, error: error.message });
  }
}

// ---------------------------------------------------------------- bilan
console.log('\n──────── Résumé ────────');
console.log(`  ${result.ok.length} téléchargée(s), ${result.present.length} déjà présente(s), ` +
  `${result.notFound.length} introuvable(s), ${result.failed.length} en échec réseau`);

if (result.notFound.length) {
  console.log('\nPièces qui n\'existent dans aucune bibliothèque LDraw (référence probablement erronée) :');
  for (const t of result.notFound) console.log(`  - ${t.id}.dat  ← ${[...t.origin].join(', ')}`);
  console.log('  → vérifie la référence sur https://library.ldraw.org (recherche par nom), corrige character-presets.js.');
  console.log('    Les personnages concernés seront masqués tant que la pièce manque.');
}
if (result.failed.length) {
  console.log('\nÉchecs réseau (relance la commande, les pièces déjà téléchargées seront ignorées) :');
  for (const f of result.failed) console.log(`  - ${f.id}.dat : ${f.error}`);
  process.exitCode = 1;
}

// L'écriture du bloc de disponibilité se fait dans tools/check-presets.mjs, une fois les dépendances
// (bras 3818/3819, sous-pièces) téléchargées par mirror-ldraw.mjs.
if (!DRY && (result.ok.length || result.notFound.length) && !ONLY_WORLD) {
  console.log('\nÉtape suivante : node tools/update-assets.mjs   (sous-pièces, primitives, puis contrôle des préréglages)');
}
