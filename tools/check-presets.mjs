#!/usr/bin/env node
// Contrôle les pièces de personnage présentes dans assets/ avec LES MÊMES règles que le jeu (figure.js), puis écrit
// dans le bloc AUTO-DISPONIBILITÉ de character-presets.js la liste des pièces inutilisables. Le jeu masque alors ces
// pièces et les préréglages qui en dépendent, au lieu d'afficher des erreurs 404 / « pièce absente du modèle ».
//
//   node tools/check-presets.mjs             → contrôle + mise à jour du bloc
//   node tools/check-presets.mjs --dry-run   → contrôle seul, n'écrit rien
//   node tools/check-presets.mjs --verbose   → détaille aussi les avertissements des pièces valides
//
// Sont contrôlés : toutes les pièces du catalogue BRICKWORLD_PRESET_PARTS, toutes les pièces citées par un préréglage
// (même absentes du catalogue : torse de Steve, etc.) et tous les torses « 973* / 76382* » présents dans assets/body/.
//
// Une pièce est inutilisable si :
//   - son fichier est absent, vide, ou n'est pas du LDraw (page HTML d'erreur, stub « fallback ») ;
//   - TORSE : sa structure ne correspond pas à ce qu'attend installBodyModel() de figure.js. Le jeu lit les lignes de
//     PREMIER NIVEAU du fichier et exige exactement 5 pièces : un torse 973*, un bras 3818*, un bras 3819* et deux
//     mains 3820* (les variantes imprimées comme 3818pda2.dat sont acceptées) ;
//   - TORSE : l'une de ces 5 pièces de premier niveau est introuvable dans la bibliothèque.
// Les sous-pièces plus profondes manquantes (s/…, p/…) donnent seulement un avertissement.
// À lancer après tools/fetch-parts.mjs et tools/mirror-ldraw.mjs (update-assets.mjs enchaîne les trois).
import { readFile, writeFile, rename, readdir, access } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'assets');
const LDRAW = path.join(ASSETS, 'ldraw');
const PRESETS_FILE = path.join(ROOT, 'character-presets.js');
const ARGS = new Set(process.argv.slice(2));
const DRY = ARGS.has('--dry-run');
const VERBOSE = ARGS.has('--verbose') || ARGS.has('-v');
const exists = p => access(p).then(() => true, () => false);

// ---------------------------------------------------------------- lecture du catalogue
const source = await readFile(PRESETS_FILE, 'utf8');
const sandbox = { window: { BRICKWORLD_IGNORE_AVAILABILITY: true }, console };
try { vm.runInNewContext(source, sandbox, { filename: PRESETS_FILE }); }
catch (error) { console.error(`✗ Impossible de lire ${PRESETS_FILE} : ${error.message}`); process.exit(2); }
const parts = sandbox.window.BRICKWORLD_PRESET_PARTS || { heads: [], torsos: [], legs: [] };
const presets = sandbox.window.BRICKWORLD_PRESETS || [];

// ---------------------------------------------------------------- analyse LDraw (mêmes règles que mirror-ldraw / figure.js)
function candidates(ref, library) {
  const file = ref.toLowerCase();
  const channels = library === 'unofficial' ? ['unofficial', 'official'] : ['official', 'unofficial'];
  if (file.startsWith('s/')) return channels.map(c => `${c}/parts/${file}`);
  const primitive = !/^\d{3,}/.test(file) && !/^u\d/.test(file);
  if (file.startsWith('48/') || file.startsWith('8/')) return channels.map(c => `${c}/p/${file}`);
  if (file.startsWith('p/')) return channels.map(c => `${c}/${file}`);
  if (file.startsWith('parts/') || file.startsWith('models/')) return channels.map(c => `${c}/${file}`);
  return channels.flatMap(c => primitive ? [`${c}/p/${file}`, `${c}/parts/${file}`] : [`${c}/parts/${file}`, `${c}/p/${file}`]);
}
// Toutes les lignes de type 1 (références), dans l'ordre, SANS dédoublonnage : deux mains 3820.dat comptent pour deux.
const refList = text => text.split(/\r?\n/).flatMap(line => {
  if (!/^\s*1\s/.test(line)) return [];
  const f = line.trim().split(/\s+/);
  return f.length >= 15 ? [f.slice(14).join(' ').replace(/\\/g, '/')] : [];
});
const libraryOf = text => /!LDRAW_ORG\s+Unofficial/i.test(text) ? 'unofficial' : 'official';

// Détecte les fichiers qui ne sont pas du LDraw exploitable (téléchargement raté, page d'erreur, stub).
function invalidReason(text) {
  if (!text.trim()) return 'fichier vide';
  if (/^\s*</.test(text)) return 'le fichier contient du HTML (téléchargement raté ?)';
  if (!/^\s*0\s/.test(text)) return 'le fichier ne ressemble pas à du LDraw';
  const head = text.split(/\r?\n/).slice(0, 5).join('\n');
  if (/fallback/i.test(head)) return 'le fichier est un stub « fallback », pas la vraie pièce';
  if (!/^\s*[1-5]\s/m.test(text)) return 'le fichier ne contient ni référence ni géométrie';
  return '';
}

const resolveCache = new Map();
const localIndex = new Map();   // nom de fichier (minuscule) → chemin, pour tout ce qui est sous assets/ hors assets/ldraw/
async function indexAssets(dir) {
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (path.resolve(full) !== LDRAW) await indexAssets(full); }
    else if (!localIndex.has(e.name.toLowerCase())) localIndex.set(e.name.toLowerCase(), full);
  }
}
await indexAssets(ASSETS);

async function resolve(ref, library) {
  const key = `${library}|${ref.toLowerCase()}`;
  if (resolveCache.has(key)) return resolveCache.get(key);
  let found = null;
  for (const c of candidates(ref, library)) {
    const full = path.join(LDRAW, c);
    if (await exists(full)) { found = full; break; }
  }
  if (!found) {   // pièces posées à plat dans assets/ (le jeu les lit aussi là)
    for (const dir of ['heads', 'body', 'legs', 'tiles']) {
      const full = path.join(ASSETS, dir, ref.toLowerCase());
      if (await exists(full)) { found = full; break; }
    }
  }
  resolveCache.set(key, found);
  return found;
}

// Parcourt l'arbre : renvoie les sous-pièces introuvables ou invalides (toutes profondeurs).
async function walk(text, library) {
  const seen = new Set(), missing = new Set(), broken = new Set();
  async function visit(t, lib) {
    for (const ref of new Set(refList(t))) {
      const key = ref.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const found = await resolve(ref, lib);
      if (!found) { missing.add(ref); continue; }
      const sub = await readFile(found, 'utf8');
      const bad = invalidReason(sub);
      if (bad) { broken.add(`${ref} (${bad})`); continue; }
      await visit(sub, libraryOf(sub));
    }
  }
  await visit(text, library);
  return { missing, broken };
}

// ---------------------------------------------------------------- règle du torse : copie de installBodyModel (figure.js)
const RE_TORSO = /^973[^/\\]*\.dat$/i, RE_ARM_L = /^3818[^/\\]*\.dat$/i, RE_ARM_R = /^3819[^/\\]*\.dat$/i, RE_HAND = /^3820[^/\\]*\.dat$/i;
function torsoStructureProblems(top) {
  const lower = top.map(r => r.toLowerCase());
  const problems = [];
  if (lower.length !== 5) problems.push(`${lower.length} pièce(s) de premier niveau au lieu de 5 (${lower.join(', ') || 'aucune'})`);
  if (!lower.some(r => RE_TORSO.test(r))) problems.push('aucun torse 973*.dat');
  if (!lower.some(r => RE_ARM_L.test(r))) problems.push('aucun bras 3818*.dat');
  if (!lower.some(r => RE_ARM_R.test(r))) problems.push('aucun bras 3819*.dat');
  const hands = lower.filter(r => RE_HAND.test(r)).length;
  if (hands !== 2) problems.push(`${hands} main(s) 3820*.dat au lieu de 2`);
  return problems;
}

// ---------------------------------------------------------------- contrôle d'une pièce
const DEFAULT_DIR = { heads: 'heads', torsos: 'body', legs: 'legs' };
const verdict = new Map();   // fichier (minuscule) → { ok, reason, warn }
async function locate(category, file, directory) {
  const direct = path.join(ASSETS, directory || DEFAULT_DIR[category], file);
  if (await exists(direct)) return direct;
  return localIndex.get(file.toLowerCase()) || null;
}
async function checkPart(category, file, directory, library) {
  const key = file.toLowerCase();
  if (verdict.has(key)) return verdict.get(key);
  let v;
  const full = await locate(category, file, directory);
  if (!full) v = { ok: false, reason: 'fichier absent (non téléchargé ou référence inexistante)' };
  else {
    const text = await readFile(full, 'utf8');
    const bad = invalidReason(text);
    if (bad) v = { ok: false, reason: bad };
    else {
      const lib = library || libraryOf(text);
      if (category === 'torsos') {
        const top = refList(text);
        const problems = torsoStructureProblems(top);
        const lost = [];
        for (const ref of new Set(top)) if (!(await resolve(ref, lib))) lost.push(ref);
        if (lost.length) problems.push(`pièce(s) de premier niveau introuvable(s) : ${lost.join(', ')}`);
        v = problems.length ? { ok: false, reason: 'torse inutilisable — ' + problems.join(' ; ') } : { ok: true };
      } else v = { ok: true };
      if (v.ok) {
        const { missing, broken } = await walk(text, lib);
        const notes = [];
        if (missing.size) notes.push(`${missing.size} sous-pièce(s) introuvable(s) : ${[...missing].slice(0, 4).join(', ')}${missing.size > 4 ? '…' : ''}`);
        if (broken.size) notes.push(`${broken.size} sous-pièce(s) invalide(s) : ${[...broken].slice(0, 3).join(', ')}${broken.size > 3 ? '…' : ''}`);
        v.warn = notes.join(' ; ');
      }
    }
  }
  verdict.set(key, v);
  return v;
}

// ---------------------------------------------------------------- inventaire
const catalog = { heads: new Map(), torsos: new Map(), legs: new Map() };
for (const cat of Object.keys(catalog)) for (const e of parts[cat] || []) catalog[cat].set(e.file.toLowerCase(), e);

const unavailable = new Set();
const reasons = new Map();
async function judge(cat, file, entry) {
  const v = await checkPart(cat, file, entry?.directory, entry?.library);
  if (!v.ok) { unavailable.add(file.toLowerCase()); reasons.set(file.toLowerCase(), v.reason); }
  return v;
}

for (const cat of Object.keys(catalog)) for (const e of catalog[cat].values()) await judge(cat, e.file, e);

// Pièces citées par un préréglage mais absentes du catalogue (Steve, etc.).
for (const p of presets) {
  for (const [field, cat] of [['head', 'heads'], ['torso', 'torsos'], ['legs', 'legs']]) {
    if (p[field] && !catalog[cat].has(p[field].toLowerCase())) await judge(cat, p[field], null);
  }
}

// Tous les torses du dossier assets/body (ils alimentent aussi la galerie et les PNJ via BRICKWORLD_TORSOS).
const bodyExtras = [];
for (const name of (await readdir(path.join(ASSETS, 'body')).catch(() => [])).sort()) {
  if (!/^(973|76382)[^/\\]*\.dat$/i.test(name) || catalog.torsos.has(name.toLowerCase())) continue;
  const v = await checkPart('torsos', name, 'body', null);
  if (name.toLowerCase() === '76382.dat') {   // torse par défaut : codé en dur dans figure.js, jamais masqué
    if (!v.ok) console.log(`⚠ 76382.dat (torse par défaut) est inutilisable : ${v.reason}`);
    continue;
  }
  if (!v.ok) { unavailable.add(name.toLowerCase()); reasons.set(name.toLowerCase(), v.reason); }
  bodyExtras.push({ name, v });
}

// ---------------------------------------------------------------- rapport
console.log('\n──────── Préréglages ────────');
let shown = 0, hidden = 0;
for (const p of presets) {
  const problems = [];
  if (p.disabled) problems.push(`désactivé : ${p.disabledReason || 'voir character-presets.js'}`);
  for (const field of ['head', 'torso', 'legs']) {
    if (!p[field]) { problems.push(`${field} non défini`); continue; }
    const v = verdict.get(p[field].toLowerCase());
    if (v && !v.ok) problems.push(`${field} ${p[field]} : ${v.reason}`);
  }
  const warns = ['head', 'torso', 'legs'].map(f => p[f] && verdict.get(p[f].toLowerCase())?.warn).filter(Boolean);
  if (problems.length) { hidden++; console.log(`✗ ${p.name} (${p.subtitle}) — masqué\n    ${problems.join('\n    ')}`); }
  else { shown++; console.log(`✓ ${p.name} (${p.subtitle})` + (warns.length && VERBOSE ? `\n    ⚠ ${warns.join(' | ')}` : warns.length ? ' ⚠' : '')); }
  if (p.neck && !localIndex.has(p.neck.toLowerCase())) { unavailable.add(p.neck.toLowerCase()); reasons.set(p.neck.toLowerCase(), 'absent'); console.log(`    ⚠ cou ${p.neck} introuvable : préréglage affiché sans accessoire de cou`); }
  for (const key of ['hair', 'helmet']) {
    if (p[key] && !localIndex.has(p[key].toLowerCase())) { unavailable.add(p[key].toLowerCase()); reasons.set(p[key].toLowerCase(), 'absent'); console.log(`    ⚠ ${key} ${p[key]} introuvable : préréglage affiché sans cet élément`); }
  }
}
console.log(`\n${shown} préréglage(s) utilisable(s), ${hidden} masqué(s).`);
if (!VERBOSE && [...verdict.values()].some(v => v.ok && v.warn)) console.log('(⚠ = sous-pièces secondaires manquantes ; relance avec --verbose pour le détail)');

const badExtras = bodyExtras.filter(e => !e.v.ok);
if (bodyExtras.length) {
  console.log(`\n──────── Autres torses de assets/body (${bodyExtras.length}) ────────`);
  for (const { name, v } of bodyExtras) if (!v.ok) console.log(`✗ ${name} — ${v.reason}`);
  console.log(`${bodyExtras.length - badExtras.length} utilisable(s), ${badExtras.length} masqué(s).`);
}

// ---------------------------------------------------------------- écriture du bloc (atomique, tolérante aux fins de ligne)
const list = [...unavailable].sort();
const block = `// === AUTO-DISPONIBILITÉ:DÉBUT (généré par tools/check-presets.mjs — ne pas modifier à la main) ===\n` +
  `window.BRICKWORLD_UNAVAILABLE_PARTS=${JSON.stringify(list)};\n` +
  `// === AUTO-DISPONIBILITÉ:FIN ===`;
const re = /\/\/ === AUTO-DISPONIBILITÉ:DÉBUT[\s\S]*?\/\/ === AUTO-DISPONIBILITÉ:FIN ===/;
if (!re.test(source)) {
  console.error('\n✗ Bloc AUTO-DISPONIBILITÉ introuvable dans character-presets.js (utilise la version fournie).');
  process.exitCode = 2;
} else if (DRY) {
  console.log('\n(simulation) pièces inutilisables : ' + (list.join(', ') || 'aucune'));
} else {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const next = source.replace(re, () => block.replace(/\n/g, eol));
  if (next === source) console.log('\ncharacter-presets.js déjà à jour.');
  else {
    const tmp = PRESETS_FILE + '.tmp';
    await writeFile(tmp, next, 'utf8');
    await rename(tmp, PRESETS_FILE);
    console.log(`\ncharacter-presets.js mis à jour : ${list.length} pièce(s) inutilisable(s)` + (list.length ? ' → ' + list.join(', ') : '.'));
  }
}
