#!/usr/bin/env node
// ============================================================================================================
//  ldraw-tool.mjs — l'outil unique pour les assets LDraw du jeu (remplace fetch-parts, fetch-parts2, mirror-ldraw,
//  check-presets, update-assets et les tests ldraw-scan*_test.mjs : plus aucun autre script nécessaire). Node 18+, aucune dépendance.
//
//  À placer dans tools/ (ou à la racine du projet : le dossier assets/ est trouvé tout seul).
//
//    node tools/ldraw-tool.mjs                 → menu interactif (flèches inutiles : tape le numéro)
//    node tools/ldraw-tool.mjs all             → TOUT : pièces, catalogue, sous-pièces, contrôle, rapport
//    node tools/ldraw-tool.mjs fetch           → télécharge les pièces (personnages + monde + catalogue de construction)
//    node tools/ldraw-tool.mjs fetch 3070b 2412b          → en plus : ces pièces dans assets/tiles/
//    node tools/ldraw-tool.mjs fetch --dir auto 3626pb2287 973ptn   → dossier choisi selon le préfixe
//    node tools/ldraw-tool.mjs catalog         → ajoute à assets/tiles/catalog.json les .dat pas encore listés
//    node tools/ldraw-tool.mjs mirror          → copie sous-pièces, primitives et LDConfig dans assets/ldraw/
//    node tools/ldraw-tool.mjs check           → contrôle les préréglages de personnages et masque les inutilisables
//    node tools/ldraw-tool.mjs doctor          → diagnostic de TOUTES les pièces de construction (arbre des dépendances)
//    node tools/ldraw-tool.mjs doctor 11609    → diagnostic détaillé d'une pièce : on voit quel fichier profond manque
//    node tools/ldraw-tool.mjs scan 3001       → connecteurs lus dans la structure du .dat (ldraw-scan.js)
//    node tools/ldraw-tool.mjs test            → tests du scanner + de connectors.js (aucun réseau ; --online : complète avec le miroir GitHub)
//    node tools/ldraw-tool.mjs report          → écrit ldraw-report.html (vue d'ensemble, à ouvrir dans le navigateur)
//
//  Numéros d'élément LEGO (6289797…) : fetch --elements 6289797 302321   ou   fetch --list pieces.txt  (format « 2x 6289797 1x 302321 »)
//  La table élément → moule est assets/tiles/element-map.json (un numéro absent de la table est pris tel quel comme Design ID).
//
//  Options : --force (retélécharge tout) · --dry-run (n'écrit rien) · --strict (code 1 si un fichier reste introuvable)
//            --verbose / -v · --no-color · --root <dossier> · --dir <heads|body|legs|tiles|auto>
//            --characters / --world (pour fetch) · --no-report (all : ne génère pas le rapport HTML)
//
//  Variables d'environnement : LDRAW_BASE (miroir de la bibliothèque), LDRAW_DELAY (pause entre requêtes, ms).
//  Les fichiers LDraw sont sous licence CC BY 4.0 (https://library.ldraw.org/).
// ============================================================================================================
import { readFile, writeFile, mkdir, access, readdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import readline from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

// ------------------------------------------------------------------------------------------------ arguments
const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const LDrawScan = require('./ldraw-scan.js');
const argv = process.argv.slice(2);
const flag = (...names) => names.some(n => argv.includes(n));
const optValue = name => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('-') ? argv[i + 1] : null; };
const ROOT = optValue('--root') ? path.resolve(optValue('--root')) : existsSync(path.join(HERE, 'assets')) ? HERE : path.resolve(HERE, '..');
const ASSETS = path.join(ROOT, 'assets');
const LDRAW = path.join(ASSETS, 'ldraw');
const CATALOG_FILE = path.join(ASSETS, 'tiles', 'catalog.json');
const PRESETS_FILE = path.join(ROOT, 'character-presets.js');
const REPORT_FILE = path.join(ROOT, 'ldraw-report.html');
const BASE = (process.env.LDRAW_BASE || 'https://library.ldraw.org/library/').replace(/\/?$/, '/');
const DELAY = Number(process.env.LDRAW_DELAY) || 400;
const FORCE = flag('--force'), DRY = flag('--dry-run'), STRICT = flag('--strict'), VERBOSE = flag('--verbose', '-v');
const positional = argv.filter((a, i) => !a.startsWith('-') && !['--root', '--dir', '--list'].includes(argv[i - 1]));
const COMMAND = positional[0] && ['all', 'fetch', 'catalog', 'mirror', 'check', 'doctor', 'scan', 'test', 'report', 'help'].includes(positional[0]) ? positional.shift() : null;   // la commande est retirée des arguments restants

// Pièces du monde : garder identique à PARTS dans world-parts.js (+ 15570 : HUD / argent).
const WORLD_PARTS = ['3024', '3005', '3003', '3001', '3002', '2456', '3020', '15570', '60474', '14769'];
const DIR_RULES = [
  { dir: 'heads', test: /^(19729|3626|12607|12611|13195|87769)/i },
  { dir: 'body', test: /^(973|76382)/i },
  { dir: 'legs', test: /^(97\d|73200|41879|3678)/i },
  { dir: 'tiles', test: /.*/ }
];
const classify = id => DIR_RULES.find(r => r.test.test(id)).dir;

// ------------------------------------------------------------------------------------------------ affichage
const COLOR = !flag('--no-color') && !process.env.NO_COLOR && process.stdout.isTTY;
const paint = code => s => COLOR ? `\x1b[${code}m${s}\x1b[0m` : String(s);
const C = { b: paint(1), dim: paint(2), red: paint(31), green: paint(32), yellow: paint(33), blue: paint(34), mag: paint(35), cyan: paint(36) };
const LIVE = !!process.stdout.isTTY;
let liveLine = '';
const clearLive = () => { if (LIVE && liveLine) process.stdout.write('\r\x1b[K'); };
const say = (...a) => { clearLive(); console.log(...a); if (LIVE && liveLine) process.stdout.write(liveLine); };
const warn = (...a) => { clearLive(); console.warn(...a); if (LIVE && liveLine) process.stdout.write(liveLine); };
const strip = s => String(s).replace(/\x1b\[[0-9;]*m/g, '');
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - strip(s).length));
function bar(done, total, width = 26) {
  const ratio = total ? Math.min(1, done / total) : 1, full = Math.round(ratio * width);
  return C.cyan('█'.repeat(full)) + C.dim('░'.repeat(width - full)) + ' ' + String(Math.round(ratio * 100)).padStart(3) + '%';
}
function progress(label, done, total) {
  if (!LIVE) { if (done === total || done % 25 === 0) console.log(`  ${label} ${done}/${total}`); return; }
  liveLine = `  ${bar(done, total)}  ${C.dim(`${done}/${total}`)} ${label}`.slice(0, 160);
  process.stdout.write('\r\x1b[K' + liveLine);
  if (done >= total) endProgress();
}
function endProgress() { if (LIVE && liveLine) { process.stdout.write('\r\x1b[K'); liveLine = ''; } }
function title(text) {
  const line = '═'.repeat(Math.max(8, 70 - strip(text).length));
  console.log('\n' + C.b(C.cyan('╔═ ' + text + ' ' + line)));
}
function box(heading, rows) {
  const width = Math.max(strip(heading).length, ...rows.map(r => strip(r).length)) + 2;
  console.log('\n' + C.cyan('┌' + '─'.repeat(width + 2) + '┐'));
  console.log(C.cyan('│ ') + pad(C.b(heading), width) + C.cyan(' │'));
  console.log(C.cyan('├' + '─'.repeat(width + 2) + '┤'));
  rows.forEach(r => console.log(C.cyan('│ ') + pad(r, width) + C.cyan(' │')));
  console.log(C.cyan('└' + '─'.repeat(width + 2) + '┘'));
}
const OK = C.green('✓'), BAD = C.red('✗'), WARN = C.yellow('⚠'), NEW = C.green('+'), SAME = C.dim('=');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const exists = p => access(p).then(() => true, () => false);
const rel = p => path.relative(ROOT, p).replace(/\\/g, '/');
const readText = p => readFile(p, 'utf8');
const eolOf = text => text.includes('\r\n') ? '\r\n' : '\n';

// ------------------------------------------------------------------------------------------------ règles LDraw (communes à tout l'outil)
// Lignes de type 1 : références vers d'autres fichiers (même règle que le jeu : figure.js / part-builder.js).
function refList(text) {
  return text.split(/\r?\n/).flatMap(line => {
    if (!/^\s*1\s/.test(line)) return [];
    const f = line.trim().split(/\s+/);
    return f.length >= 15 ? [f.slice(14).join(' ').replace(/\\/g, '/')] : [];
  });
}
const libraryOf = text => /!LDRAW_ORG\s+Unofficial/i.test(text) ? 'unofficial' : 'official';
// Chemins possibles (relatifs à assets/ldraw/ ou à la bibliothèque) d'une référence, dans l'ordre d'essai.
function candidates(ref, library) {
  const file = ref.toLowerCase(), channels = library === 'unofficial' ? ['unofficial', 'official'] : ['official', 'unofficial'];
  if (file.startsWith('s/')) return channels.map(c => `${c}/parts/${file}`);
  if (file.startsWith('48/') || file.startsWith('8/')) return channels.map(c => `${c}/p/${file}`);
  if (file.startsWith('p/')) return channels.map(c => `${c}/${file}`);
  if (file.startsWith('parts/') || file.startsWith('models/')) return channels.map(c => `${c}/${file}`);
  const primitive = !/^\d{3,}/.test(file) && !/^u\d/.test(file);
  return channels.flatMap(c => primitive ? [`${c}/p/${file}`, `${c}/parts/${file}`] : [`${c}/parts/${file}`, `${c}/p/${file}`]);
}
// Fichier inutilisable (téléchargement raté, page d'erreur HTML, stub « fallback »). '' = valide.
// empty.dat : fichier LDraw volontairement vide (en-tête seul), référencé par des pièces courbes : il est valide.
const EMPTY_OK = /^\s*0\s+[^\r\n]*\bempty\b/i;
function invalidReason(text) {
  if (!text.trim()) return 'fichier vide';
  if (/^\s*</.test(text)) return 'contient du HTML (téléchargement raté ?)';
  if (!/^\s*0\s/.test(text)) return 'ne ressemble pas à du LDraw';
  if (/fallback/i.test(text.split(/\r?\n/).slice(0, 5).join('\n'))) return 'stub « fallback », pas la vraie pièce';
  if (!/^\s*[1-5]\s/m.test(text) && !EMPTY_OK.test(text.split(/\r?\n/)[0])) return 'ni référence ni géométrie';
  return '';
}
const isStub = (text, name) => /fallback/i.test(text.split(/\r?\n/).slice(0, 5).join('\n')) || text.split(/\r?\n/)[0].trim().toLowerCase() === '0 ' + name.toLowerCase();

// ------------------------------------------------------------------------------------------------ réseau poli (une requête à la fois, reprises)
const stats = { downloaded: 0, reused: 0, aliased: 0, requests: 0 };
async function httpGet(relative) {   // texte, ou null si 404 ; lève une erreur après 6 échecs
  for (let attempt = 0; attempt < 6; attempt++) {
    await sleep(DELAY); stats.requests++;
    let res;
    try { res = await fetch(BASE + relative); }
    catch (error) { if (attempt === 5) throw new Error(`réseau : ${error.message}`); await sleep(500 * 2 ** attempt); continue; }
    if (res.status === 404) return null;
    if (res.status === 429 || res.status >= 500) {
      const retry = res.headers.get('Retry-After'), seconds = Number(retry), date = Date.parse(retry || '');
      await sleep(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Number.isFinite(date) ? Math.max(0, date - Date.now()) : Math.min(8000, 500 * 2 ** attempt));
      if (attempt === 5) throw new Error(`HTTP ${res.status} (serveur surchargé) pour ${relative}`);
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} pour ${relative}`);
    return res.text();
  }
  throw new Error('trop de tentatives pour ' + relative);
}

// Lecture d'un fichier de assets/ldraw/ ; téléchargé s'il manque (sauf si network === false ou --dry-run).
const memo = new Map();
function ldrawFile(relative, network = true) {
  const key = relative + '|' + network;
  if (!memo.has(key)) memo.set(key, (async () => {
    const target = path.join(LDRAW, relative);
    if (!FORCE || !network) {
      try {
        const text = await readText(target);
        if (!isStub(text, path.basename(relative))) { stats.reused++; return text; }
        if (network) say(`${C.yellow('~')} fichier de remplacement : ${relative} → retéléchargement`);
      } catch { /* absent */ }
    }
    if (!network || DRY) return null;
    const text = await httpGet(relative);
    if (text === null) return null;
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text);
    stats.downloaded++;
    return text;
  })());
  return memo.get(key);
}

// ------------------------------------------------------------------------------------------------ lecture des catalogues
async function loadCharacterCatalog() {
  if (!(await exists(PRESETS_FILE))) return null;
  const sandbox = { window: { BRICKWORLD_IGNORE_AVAILABILITY: true }, console };
  vm.runInNewContext(await readText(PRESETS_FILE), sandbox, { filename: PRESETS_FILE });
  const parts = sandbox.window.BRICKWORLD_PRESET_PARTS, presets = sandbox.window.BRICKWORLD_PRESETS;
  if (!parts || !Array.isArray(presets)) throw new Error('BRICKWORLD_PRESET_PARTS / BRICKWORLD_PRESETS absents de character-presets.js.');
  return { parts, presets };
}
async function loadBuildCatalog() {
  if (!(await exists(CATALOG_FILE))) return { data: { parts: [] }, parts: [] };
  const data = JSON.parse(await readText(CATALOG_FILE));
  if (!data || !Array.isArray(data.parts)) throw new Error('assets/tiles/catalog.json doit contenir un tableau « parts ».');
  return { data, parts: data.parts.filter(p => p && typeof p.file === 'string') };
}

// Numéros d'élément LEGO → Design ID (moule LDraw). Table dans assets/tiles/element-map.json ; absent de la table = pris tel quel.
async function elementMap() {
  const file = path.join(ASSETS, 'tiles', 'element-map.json');
  return (await exists(file)) ? JSON.parse(await readText(file)) : {};
}
// Identifiants à télécharger : arguments (+ --elements : traduction élément → moule) et --list <fichier> (« 2x 6289797 1x 302321 »).
async function fetchIds() {
  const map = flag('--elements') || optValue('--list') ? await elementMap() : {};
  const design = id => map[id] || id;
  let ids = flag('--elements') ? positional.map(design) : [...positional];
  const list = optValue('--list');
  if (list) {
    const text = await readText(path.resolve(list));
    ids.push(...[...text.matchAll(/\b\d+x\s+(\d{3,})\b/g)].map(m => design(m[1])));   // « quantité x numéro » : les nombres isolés (pages d'une notice…) sont ignorés
  }
  return [...new Set(ids)];
}

// Index des .dat posés à plat sous assets/ (hors assets/ldraw/) : le jeu les lit aussi là.
const localIndex = new Map();
async function indexAssets(dir = ASSETS) {
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (path.resolve(full) !== LDRAW) await indexAssets(full); }
    else if (!localIndex.has(e.name.toLowerCase())) localIndex.set(e.name.toLowerCase(), full);
  }
}

// Résout une référence : fichier local déjà présent (assets/ldraw/ puis pièces à plat). Jamais de réseau ici.
async function resolveLocal(ref, library) {
  for (const c of candidates(ref, library)) { const full = path.join(LDRAW, c); if (await exists(full)) return full; }
  for (const dir of ['tiles', 'heads', 'body', 'legs']) { const full = path.join(ASSETS, dir, ref.toLowerCase()); if (await exists(full)) return full; }
  return null;
}

// ------------------------------------------------------------------------------------------------ 1. TÉLÉCHARGEMENT DES PIÈCES
async function downloadPart(id) {   // { text, library } | null
  for (const library of ['official', 'unofficial']) {
    const text = await httpGet(`${library}/parts/${id}.dat`);
    if (text === null) continue;
    if (!/^\s*0\s/.test(text)) throw new Error('contenu inattendu (pas un fichier LDraw)');
    return { text, library };
  }
  return null;
}
async function findLocal(file) { await indexAssets(); return localIndex.get(file.toLowerCase()) || null; }

async function cmdFetch({ characters = false, world = true, extra = positional, dirSpec = optValue('--dir') } = {}) {
  title('Téléchargement des pièces');
  const tasks = new Map();
  const addTask = (id, dir, origin, loose = false) => {
    id = id.replace(/\.dat$/i, '').toLowerCase();
    const key = `${dir}/${id}`;
    if (!tasks.has(key)) tasks.set(key, { id, dir, origin: new Set(), loose });
    else if (!loose) tasks.get(key).loose = false;
    tasks.get(key).origin.add(origin);
  };
  const extraIds = [...new Set(extra.map(a => a.replace(/\.dat$/i, '').toLowerCase()).filter(Boolean))];

  if (characters && !(extraIds.length && !flag('--characters'))) {
    const catalog = await loadCharacterCatalog();
    if (!catalog) say(`${WARN} character-presets.js absent : pièces des personnages ignorées.`);
    else {
      for (const [category, dir] of Object.entries({ heads: 'heads', torsos: 'body', legs: 'legs' }))
        for (const p of catalog.parts[category] || []) addTask(p.file, p.directory || dir, p.name);
      for (const preset of catalog.presets) {
        if (preset.disabled) continue;
        for (const [field, dir] of [['head', 'heads'], ['torso', 'body'], ['legs', 'legs']]) if (preset[field]) addTask(preset[field], dir, `préréglage ${preset.name}`, true);
      }
    }
  }
  if (world && !flag('--characters')) {
    if (!extraIds.length) {
      WORLD_PARTS.forEach(id => addTask(id, 'tiles', 'monde'));
      (await loadBuildCatalog()).parts.forEach(p => addTask(p.file, 'tiles', 'catalogue de construction'));
    }
    for (const id of extraIds) {
      const dir = !dirSpec ? 'tiles' : dirSpec === 'auto' ? classify(id) : dirSpec.split(',')[0].trim();
      addTask(id, dir, 'ligne de commande');
    }
  }

  const list = [...tasks.values()], result = { ok: [], present: [], failed: [], notFound: [] };
  say(`${C.b(list.length)} pièce(s) à traiter${DRY ? C.yellow(' (simulation)') : ''}\n`);
  let n = 0;
  for (const t of list) {
    progress(t.id + '.dat', ++n, list.length);
    const target = path.join(ASSETS, t.dir, t.id + '.dat');
    if (!FORCE) {
      const local = (await exists(target)) ? target : (t.loose ? await findLocal(t.id + '.dat') : null);
      if (local) {
        const head = (await readText(local)).split(/\r?\n/).slice(0, 5).join('\n');
        if (!/fallback/i.test(head)) { result.present.push(t); if (VERBOSE) say(`${SAME} ${t.id}.dat ${C.dim('déjà présent : ' + rel(local))}`); continue; }
        say(`${C.yellow('~')} ${t.id}.dat fichier de remplacement détecté → retéléchargement`);
      }
    }
    if (DRY) { say(`${C.dim('→')} ${t.id}.dat → ${rel(target)}`); continue; }
    try {
      const got = await downloadPart(t.id);
      if (!got) { warn(`${BAD} ${t.id}.dat introuvable (ni official, ni unofficial) — ${[...t.origin].join(', ')}`); result.notFound.push(t); continue; }
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, got.text);
      say(`${NEW} ${C.b(t.id + '.dat')} ${C.dim(`(${t.dir}/, ${got.library})`)} ${(got.text.split(/\r?\n/)[0] || '').replace(/^0\s+/, '')}`);
      result.ok.push(t);
    } catch (error) { warn(`${BAD} ${t.id}.dat échec : ${error.message}`); result.failed.push({ ...t, error: error.message }); }
  }
  endProgress();
  box('Résumé du téléchargement', [
    `${C.green(result.ok.length)} téléchargée(s)   ${C.dim(result.present.length + ' déjà présente(s)')}`,
    `${result.notFound.length ? C.red(result.notFound.length) : 0} introuvable(s)   ${result.failed.length ? C.red(result.failed.length) : 0} en échec réseau`
  ]);
  if (result.notFound.length) {
    console.log('\nPièces absentes des deux bibliothèques (référence probablement erronée) :');
    result.notFound.forEach(t => console.log(`  ${BAD} ${t.id}.dat  ← ${[...t.origin].join(', ')}`));
    console.log(C.dim('  → cherche le nom sur https://library.ldraw.org et corrige la référence.'));
  }
  if (result.failed.length) { console.log('\nÉchecs réseau (relance, les pièces déjà téléchargées seront ignorées) :'); result.failed.forEach(f => console.log(`  ${BAD} ${f.id}.dat : ${f.error}`)); process.exitCode = 1; }
  return result;
}

// ------------------------------------------------------------------------------------------------ 2. CATALOGUE DES PIÈCES DE CONSTRUCTION
function categoryFor(name) {
  if (/\bBrick\b/i.test(name)) return 'Briques';
  if (/\bPlate\b/i.test(name)) return 'Plaques';
  if (/\bTile\b/i.test(name)) return 'Tuiles';
  if (/\b(?:Bracket|Support|Holder)\b/i.test(name)) return 'Supports et équerres';
  return 'Pièces spéciales';
}
async function cmdCatalog() {
  title('Catalogue des pièces de construction');
  const dir = path.join(ASSETS, 'tiles');
  const { data, parts } = await loadBuildCatalog();
  const knownFiles = new Set(parts.map(p => p.file.toLowerCase())), knownIds = new Set(data.parts.filter(p => p && p.id != null).map(p => String(p.id).toLowerCase()));
  const files = (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter(e => e.isFile() && /\.dat$/i.test(e.name)).map(e => e.name).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  const additions = [];
  for (const file of files) {
    if (knownFiles.has(file.toLowerCase())) continue;
    const lines = (await readText(path.join(dir, file))).split(/\r?\n/);
    const organization = lines.find(l => /^0\s+!LDRAW_ORG\s+/i.test(l)) || '';
    if (/\b(?:Subpart|Primitive)\b/i.test(organization)) continue;
    // La première ligne descriptive LDraw n'a pas de limite applicative de 100 caractères.
    // Certains fichiers officiels (notamment des Shortcuts récents) ont une description
    // nettement plus longue : elle reste valide et doit être conservée intégralement.
    // On ignore les lignes de métadonnées et les directives BFC si la description est absente.
    const description = lines.find(l => /^0\s+(?!Name:|Author:|!|\/\/|BFC\b)/i.test(l));
    const id = path.parse(file).name;
    const name = (description || '').replace(/^0\s+/, '').replace(/^=\s*/, '').trim();
    if (!description || !name) { warn(`${WARN} ${file} : description LDraw absente, ignorée.`); continue; }
    if (!/^[a-z0-9][a-z0-9_.-]{0,39}$/i.test(id) || knownIds.has(id.toLowerCase())) { warn(`${WARN} ${file} : identifiant « ${id} » invalide ou déjà utilisé, ignoré.`); continue; }
    additions.push({ id, name, category: categoryFor(name), file, library: /\bUnofficial(?:_|$)/i.test(organization) ? 'unofficial' : 'official' });
    knownFiles.add(file.toLowerCase()); knownIds.add(id.toLowerCase());
  }
  if (!additions.length) { say(`${SAME} aucune nouvelle pièce (${parts.length} dans le catalogue).`); return additions; }
  additions.forEach(p => say(`${NEW} ${C.b(p.file)}  ${p.name}  ${C.dim('→ ' + p.category)}`));
  if (DRY) { say(C.yellow('(simulation) catalog.json non modifié.')); return additions; }
  data.parts.push(...additions);
  await mkdir(dir, { recursive: true });
  await writeFile(CATALOG_FILE, JSON.stringify(data, null, 2) + '\n', 'utf8');
  say(`${OK} ${additions.length} pièce(s) ajoutée(s) à assets/tiles/catalog.json`);
  return additions;
}

// ------------------------------------------------------------------------------------------------ 3. MIROIR LDRAW (sous-pièces, primitives)
async function* walkDats(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (path.resolve(p) !== LDRAW) yield* walkDats(p); }
    else if (/\.dat$/i.test(e.name)) yield p;
  }
}
async function cmdMirror() {
  title('Miroir LDraw : sous-pièces et primitives');
  const roots = [];
  try { for await (const f of walkDats(ASSETS)) roots.push(f); } catch (error) { console.error(`${BAD} Dossier assets/ introuvable : ${error.message}`); process.exitCode = 1; return { missing: new Set() }; }
  say(`${C.b(roots.length)} fichier(s) .dat à analyser dans assets/`);
  if (!(await ldrawFile('official/LDConfig.ldr')) && !DRY) { console.error(`${BAD} LDConfig.ldr introuvable sur ${BASE}`); process.exitCode = 1; return { missing: new Set() }; }
  const missing = new Set();
  async function crawl(text, library, origin, seen) {
    for (const ref of new Set(refList(text))) {
      const key = ref.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const list = candidates(ref, library);
      let found = null;
      for (const candidate of list) {
        found = await ldrawFile(candidate);
        if (found === null) continue;
        const sub = p => p.replace(/^(official|unofficial)\//, '');
        if (candidate !== list[0] && sub(candidate) === sub(list[0])) {   // même sous-chemin, autre canal : copie de secours
          const alias = path.join(LDRAW, list[0]);
          if (!(await exists(alias)) && !DRY) { await mkdir(path.dirname(alias), { recursive: true }); await writeFile(alias, found); stats.aliased++; }
        }
        break;
      }
      if (found === null) { if (!DRY) missing.add(`${ref}  (demandé par ${origin})`); continue; }
      await crawl(found, library, origin, seen);
    }
  }
  let n = 0;
  for (const file of roots) {
    progress(path.basename(file), ++n, roots.length);
    const text = await readText(file);
    await crawl(text, libraryOf(text), rel(file), new Set());
  }
  endProgress();
  if (!DRY) {
    await mkdir(LDRAW, { recursive: true });
    await writeFile(path.join(LDRAW, 'README.txt'), 'Copie des fichiers de la bibliothèque LDraw (https://library.ldraw.org/) nécessaires au jeu, générée par tools/ldraw-tool.mjs.\nLicence CC BY 4.0 : https://creativecommons.org/licenses/by/4.0/\n');
  }
  box('Résumé du miroir', [
    `${C.green(stats.downloaded)} téléchargé(s)   ${C.dim(stats.reused + ' déjà présent(s)')}${stats.aliased ? C.dim('   ' + stats.aliased + ' copie(s) de secours') : ''}`,
    `${missing.size ? C.red(missing.size) : C.green(0)} référence(s) introuvable(s)`
  ]);
  if (missing.size) {
    [...missing].sort().forEach(m => warn(`  ${BAD} ${m}`));
    warn(C.dim('  → ces fichiers n\'existent pas sur library.ldraw.org : vérifie la référence de la pièce qui les demande (node tools/ldraw-tool.mjs doctor <id>).'));
    if (STRICT) process.exitCode = 1;
  }
  return { missing };
}

// ------------------------------------------------------------------------------------------------ 4. DIAGNOSTIC (arbre des dépendances, toutes profondeurs)
// Parcourt un fichier et tous ses sous-fichiers SANS réseau : indique précisément lequel manque ou est cassé.
async function walkTree(text, library, { depth = 0, seen = new Set(), maxDepth = 12 } = {}) {
  const nodes = [];
  for (const ref of new Set(refList(text))) {
    const found = await resolveLocal(ref, library);
    if (!found) { nodes.push({ ref, status: 'missing', children: [] }); continue; }
    const key = found.toLowerCase();
    const sub = await readText(found), bad = invalidReason(sub);
    if (bad) { nodes.push({ ref, status: 'broken', reason: bad, children: [] }); continue; }
    if (seen.has(key) || depth >= maxDepth) { nodes.push({ ref, status: 'ok', repeated: true, children: [] }); continue; }
    seen.add(key);
    nodes.push({ ref, status: 'ok', path: rel(found), children: (await walkTree(sub, libraryOf(sub), { depth: depth + 1, seen, maxDepth })).nodes });
  }
  const flat = (list, acc = { missing: new Set(), broken: new Set() }) => {
    list.forEach(n => { if (n.status === 'missing') acc.missing.add(n.ref); else if (n.status === 'broken') acc.broken.add(`${n.ref} (${n.reason})`); flat(n.children, acc); });
    return acc;
  };
  return { nodes, ...flat(nodes) };
}
function printTree(nodes, prefix = '', onlyProblems = false) {
  const visible = nodes.filter(n => !onlyProblems || n.status !== 'ok' || hasProblem(n));
  visible.forEach((n, i) => {
    const last = i === visible.length - 1, branch = prefix + (last ? '└─ ' : '├─ ');
    const mark = n.status === 'ok' ? OK : n.status === 'missing' ? BAD : WARN;
    const note = n.status === 'missing' ? C.red(' MANQUANT') : n.status === 'broken' ? C.yellow(' ' + n.reason) : n.repeated ? C.dim(' (déjà vu)') : '';
    console.log(branch + mark + ' ' + (n.status === 'ok' ? n.ref : C.b(n.ref)) + note);
    printTree(n.children, prefix + (last ? '   ' : '│  '), onlyProblems);
  });
}
const hasProblem = n => n.status !== 'ok' || n.children.some(hasProblem);

async function inspectPart(file, library) {
  const full = (await exists(file)) ? file : null;
  if (!full) return { present: false, problem: 'fichier absent', missing: new Set(), broken: new Set(), nodes: [] };
  const text = await readText(full), bad = invalidReason(text);
  if (bad) return { present: true, problem: bad, missing: new Set(), broken: new Set(), nodes: [] };
  const tree = await walkTree(text, library || libraryOf(text));
  return { present: true, problem: '', ...tree, studs: /stu[dg]/i.test(text), lines: text.split(/\r?\n/).length };
}

async function cmdDoctor(ids = positional) {
  title('Diagnostic des pièces de construction');
  const { parts } = await loadBuildCatalog();
  const wanted = ids.map(i => i.replace(/\.dat$/i, '').toLowerCase());
  const selection = wanted.length ? parts.filter(p => wanted.includes(String(p.id).toLowerCase()) || wanted.includes(p.file.replace(/\.dat$/i, '').toLowerCase())) : parts;
  for (const id of wanted) if (!selection.some(p => String(p.id).toLowerCase() === id || p.file.toLowerCase() === id + '.dat')) {
    const file = path.join(ASSETS, 'tiles', id + '.dat');
    if (await exists(file)) selection.push({ id, name: '(hors catalogue)', file: id + '.dat', library: 'official' });
    else say(`${BAD} ${id} : ni dans le catalogue ni dans assets/tiles/`);
  }
  const rows = [];
  let n = 0;
  for (const p of selection) {
    if (!wanted.length) progress(p.id, ++n, selection.length);
    const report = await inspectPart(path.join(ASSETS, 'tiles', p.file), p.library);
    rows.push({ p, report });
    if (wanted.length) {
      console.log(`\n${C.b(p.id)} — ${p.name}  ${C.dim(rel(path.join(ASSETS, 'tiles', p.file)))}`);
      if (report.problem) console.log(`  ${BAD} ${report.problem}`);
      else if (!report.nodes.length) console.log(`  ${OK} aucune sous-pièce (géométrie directe)`);
      else printTree(report.nodes, '  ', !VERBOSE && report.missing.size + report.broken.size > 0);
      if (!report.problem) console.log(report.missing.size + report.broken.size
        ? `  ${BAD} ${report.missing.size} fichier(s) manquant(s), ${report.broken.size} invalide(s) → ${C.b('node tools/ldraw-tool.mjs mirror')} (ou fetch --force)`
        : `  ${OK} dépendances complètes${report.studs ? '' : ''}`);
    }
  }
  endProgress();
  if (!wanted.length) {
    const bad = rows.filter(r => r.report.problem || r.report.missing.size || r.report.broken.size);
    rows.forEach(({ p, report }) => {
      const state = report.problem ? C.red(report.problem) : report.missing.size || report.broken.size ? C.yellow(`${report.missing.size} manquant(s), ${report.broken.size} invalide(s)${report.broken.size ? ' : ' + [...report.broken][0] : ''}${report.missing.size ? ' : ' + [...report.missing][0] : ''}`) : '';
      if (state || VERBOSE) console.log(`${report.problem || report.missing.size || report.broken.size ? BAD : OK} ${pad(C.b(p.id), 14)} ${pad(p.name.slice(0, 44), 46)} ${state}`);
    });
    box('Bilan', [`${C.green(rows.length - bad.length)} pièce(s) complète(s)   ${bad.length ? C.red(bad.length) : 0} avec problème`,
      bad.length ? C.dim('Détail : node tools/ldraw-tool.mjs doctor <id>   ·   réparer : node tools/ldraw-tool.mjs mirror') : C.dim('Les connecteurs sont détectés dans le navigateur (console : « [Construction] … connecteurs »).')]);
  }
  return rows;
}


// ------------------------------------------------------------------------------------------------ 4 bis. CONTRÔLE STRUCTUREL DES CONNECTEURS
// Contrairement à « doctor », cette commande lit les primitives LDraw et calcule les positions.
async function cmdScan(ids = positional) {
  title('Scan structurel des connecteurs LDraw');
  const { parts } = await loadBuildCatalog();
  const wanted = ids.map(i => i.replace(/\.dat$/i, '').toLowerCase());
  const selection = wanted.length
    ? parts.filter(p => wanted.includes(String(p.id).toLowerCase()) || wanted.includes(p.file.replace(/\.dat$/i, '').toLowerCase()))
    : parts;
  if (!selection.length) throw new Error('Aucune pièce sélectionnée. Vérifie assets/tiles/catalog.json ou donne un identifiant.');
  const resolve = async ref => {
    const full = await resolveLocal(ref, 'official');
    return full ? readText(full) : null;
  };
  let errors = 0;
  for (const p of selection) {
    const file = path.join(ASSETS, 'tiles', p.file);
    if (!(await exists(file))) { say(`${BAD} ${p.id} : fichier pièce absent (${rel(file)})`); errors++; continue; }
    const source = await readText(file);
    const result = await LDrawScan.scan(source, resolve);
    const counts = result.connectors.reduce((a, c) => (a[c.type] = (a[c.type] || 0) + 1, a), {});
    const summary = Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' · ') || 'aucun connecteur';
    say(`${result.unknown.length ? WARN : OK} ${C.b(p.id)} — ${p.name} : ${summary}${result.unknown.length ? ` · ${result.unknown.length} référence(s) non résolue(s)` : ''}`);
    if (VERBOSE || wanted.length) result.connectors.forEach(c => {
      say(`   ${c.type.padEnd(9)} pos=[${c.position.map(v => Number(v.toFixed(2))).join(', ')}] axe=[${c.axis.map(v => Number(v.toFixed(2))).join(', ')}] prof=${c.depth} ${c.source || ''}`);
    });
    if (result.unknown.length) {
      errors++;
      if (VERBOSE || wanted.length) result.unknown.forEach(ref => say(`   ${WARN} non résolu : ${ref}`));
    }
  }
  if (errors) { console.log(`\n${WARN} ${errors} pièce(s) avec fichier absent ou référence LDraw non résolue.`); process.exitCode = 1; }
  else console.log(`\n${OK} Scan structurel terminé : aucune dépendance manquante pour les pièces analysées.`);
}

// ------------------------------------------------------------------------------------------------ 5. CONTRÔLE DES PERSONNAGES (copie fidèle des règles de figure.js)
const RE_TORSO = /^973[^/\\]*\.dat$/i, RE_ARM_L = /^3818[^/\\]*\.dat$/i, RE_ARM_R = /^3819[^/\\]*\.dat$/i, RE_HAND = /^3820[^/\\]*\.dat$/i;
function torsoProblems(top) {
  const lower = top.map(r => r.toLowerCase()), problems = [];
  if (lower.length !== 5) problems.push(`${lower.length} pièce(s) de premier niveau au lieu de 5 (${lower.join(', ') || 'aucune'})`);
  if (!lower.some(r => RE_TORSO.test(r))) problems.push('aucun torse 973*.dat');
  if (!lower.some(r => RE_ARM_L.test(r))) problems.push('aucun bras 3818*.dat');
  if (!lower.some(r => RE_ARM_R.test(r))) problems.push('aucun bras 3819*.dat');
  const hands = lower.filter(r => RE_HAND.test(r)).length;
  if (hands !== 2) problems.push(`${hands} main(s) 3820*.dat au lieu de 2`);
  return problems;
}
async function cmdCheck() {
  title('Contrôle des préréglages de personnages');
  const catalog = await loadCharacterCatalog();
  if (!catalog) { say(`${SAME} character-presets.js absent : rien à contrôler.`); return null; }
  await indexAssets();
  const { parts, presets } = catalog, source = await readText(PRESETS_FILE);
  const DEFAULT_DIR = { heads: 'heads', torsos: 'body', legs: 'legs' };
  const verdict = new Map(), unavailable = new Set(), reasons = new Map();
  const locate = async (category, file, directory) => {
    const direct = path.join(ASSETS, directory || DEFAULT_DIR[category], file);
    return (await exists(direct)) ? direct : localIndex.get(file.toLowerCase()) || null;
  };
  async function checkPart(category, file, directory, library) {
    const key = file.toLowerCase();
    if (verdict.has(key)) return verdict.get(key);
    let v;
    const full = await locate(category, file, directory);
    if (!full) v = { ok: false, reason: 'fichier absent (non téléchargé ou référence inexistante)' };
    else {
      const text = await readText(full), bad = invalidReason(text);
      if (bad) v = { ok: false, reason: bad };
      else {
        const lib = library || libraryOf(text);
        if (category === 'torsos') {
          const top = refList(text), problems = torsoProblems(top), lost = [];
          for (const ref of new Set(top)) if (!(await resolveLocal(ref, lib))) lost.push(ref);
          if (lost.length) problems.push(`pièce(s) de premier niveau introuvable(s) : ${lost.join(', ')}`);
          v = problems.length ? { ok: false, reason: 'torse inutilisable — ' + problems.join(' ; ') } : { ok: true };
        } else v = { ok: true };
        if (v.ok) {
          const tree = await walkTree(text, lib), notes = [];
          if (tree.missing.size) notes.push(`${tree.missing.size} sous-pièce(s) introuvable(s) : ${[...tree.missing].slice(0, 4).join(', ')}${tree.missing.size > 4 ? '…' : ''}`);
          if (tree.broken.size) notes.push(`${tree.broken.size} sous-pièce(s) invalide(s) : ${[...tree.broken].slice(0, 3).join(', ')}`);
          v.warn = notes.join(' ; ');
        }
      }
    }
    verdict.set(key, v);
    return v;
  }
  const catalogByCat = { heads: new Map(), torsos: new Map(), legs: new Map() };
  for (const cat of Object.keys(catalogByCat)) for (const e of parts[cat] || []) catalogByCat[cat].set(e.file.toLowerCase(), e);
  const judge = async (cat, file, entry) => {
    const v = await checkPart(cat, file, entry?.directory, entry?.library);
    if (!v.ok) { unavailable.add(file.toLowerCase()); reasons.set(file.toLowerCase(), v.reason); }
  };
  for (const cat of Object.keys(catalogByCat)) for (const e of catalogByCat[cat].values()) await judge(cat, e.file, e);
  for (const p of presets) for (const [field, cat] of [['head', 'heads'], ['torso', 'torsos'], ['legs', 'legs']])
    if (p[field] && !catalogByCat[cat].has(p[field].toLowerCase())) await judge(cat, p[field], null);
  const extras = [];
  for (const name of (await readdir(path.join(ASSETS, 'body')).catch(() => [])).sort()) {
    if (!/^(973|76382)[^/\\]*\.dat$/i.test(name) || catalogByCat.torsos.has(name.toLowerCase())) continue;
    const v = await checkPart('torsos', name, 'body', null);
    if (name.toLowerCase() === '76382.dat') { if (!v.ok) say(`${WARN} 76382.dat (torse par défaut) est inutilisable : ${v.reason}`); continue; }
    if (!v.ok) { unavailable.add(name.toLowerCase()); reasons.set(name.toLowerCase(), v.reason); }
    extras.push({ name, v });
  }

  let shown = 0, hidden = 0;
  const rows = [];
  for (const p of presets) {
    const problems = [];
    if (p.disabled) problems.push(`désactivé : ${p.disabledReason || 'voir character-presets.js'}`);
    for (const field of ['head', 'torso', 'legs']) {
      if (!p[field]) { problems.push(`${field} non défini`); continue; }
      const v = verdict.get(p[field].toLowerCase());
      if (v && !v.ok) problems.push(`${field} ${p[field]} : ${v.reason}`);
    }
    const warns = ['head', 'torso', 'legs'].map(f => p[f] && verdict.get(p[f].toLowerCase())?.warn).filter(Boolean);
    for (const [key, label] of [['neck', 'cou'], ['hair', 'hair'], ['helmet', 'helmet']])
      if (p[key] && !localIndex.has(p[key].toLowerCase())) { unavailable.add(p[key].toLowerCase()); reasons.set(p[key].toLowerCase(), 'absent'); warns.push(`${label} ${p[key]} introuvable`); }
    rows.push({ preset: p, problems, warns });
    if (problems.length) { hidden++; console.log(`${BAD} ${C.b(p.name)} ${C.dim('(' + p.subtitle + ')')} — masqué\n     ${C.red(problems.join('\n     '))}`); }
    else { shown++; if (VERBOSE || warns.length === 0) console.log(`${OK} ${p.name} ${C.dim('(' + p.subtitle + ')')}`); else console.log(`${OK} ${p.name} ${C.dim('(' + p.subtitle + ')')} ${WARN}`); if (VERBOSE) warns.forEach(w => console.log('     ' + C.yellow(w))); }
  }
  box('Bilan des personnages', [`${C.green(shown)} préréglage(s) utilisable(s)   ${hidden ? C.red(hidden) : 0} masqué(s)`,
    extras.length ? C.dim(`${extras.length} autre(s) torse(s) dans assets/body, dont ${extras.filter(e => !e.v.ok).length} masqué(s)`) : '']);
  extras.filter(e => !e.v.ok).forEach(e => console.log(`${BAD} ${e.name} — ${e.v.reason}`));

  const list = [...unavailable].sort();
  const block = `// === AUTO-DISPONIBILITÉ:DÉBUT (généré par tools/ldraw-tool.mjs — ne pas modifier à la main) ===\nwindow.BRICKWORLD_UNAVAILABLE_PARTS=${JSON.stringify(list)};\n// === AUTO-DISPONIBILITÉ:FIN ===`;
  const re = /\/\/ === AUTO-DISPONIBILITÉ:DÉBUT[\s\S]*?\/\/ === AUTO-DISPONIBILITÉ:FIN ===/;
  if (!re.test(source)) { console.error(`\n${BAD} Bloc AUTO-DISPONIBILITÉ introuvable dans character-presets.js.`); process.exitCode = 2; }
  else if (DRY) say(`\n${C.yellow('(simulation)')} pièces inutilisables : ${list.join(', ') || 'aucune'}`);
  else {
    const next = source.replace(re, () => block.replace(/\n/g, eolOf(source)));
    if (next === source) say(`\n${SAME} character-presets.js déjà à jour.`);
    else { await writeFile(PRESETS_FILE + '.tmp', next, 'utf8'); await rename(PRESETS_FILE + '.tmp', PRESETS_FILE); say(`\n${OK} character-presets.js mis à jour : ${list.length} pièce(s) inutilisable(s)${list.length ? ' → ' + list.join(', ') : ''}`); }
  }
  return { rows, reasons, extras };
}

// ------------------------------------------------------------------------------------------------ 6. RAPPORT HTML
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function cmdReport(precomputed = {}) {
  title('Rapport HTML');
  const { parts } = await loadBuildCatalog();
  const build = precomputed.doctor || await (async () => {   // même analyse que « doctor », sans affichage
    const rows = [];
    for (const p of parts) rows.push({ p, report: await inspectPart(path.join(ASSETS, 'tiles', p.file), p.library) });
    return rows;
  })();
  const catalog = await loadCharacterCatalog().catch(() => null);
  let characters = precomputed.check ? precomputed.check.rows : null;
  if (catalog && !characters) {
    await indexAssets();
    characters = [];
    for (const p of catalog.presets) {
      const problems = [];
      for (const [field, dir] of [['head', 'heads'], ['torso', 'body'], ['legs', 'legs']]) {
        if (!p[field]) { problems.push(`${field} non défini`); continue; }
        if (!(await exists(path.join(ASSETS, dir, p[field]))) && !localIndex.has(p[field].toLowerCase())) problems.push(`${field} ${p[field]} : fichier absent`);
      }
      characters.push({ preset: p, problems, warns: [] });
    }
  }
  const okBuild = build.filter(r => !r.report.problem && !r.report.missing.size && !r.report.broken.size).length;
  const okChars = (characters || []).filter(r => !r.problems.length).length;
  const ldrawCount = await (async () => { let n = 0; const stack = [LDRAW]; while (stack.length) { const d = stack.pop(); for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) e.isDirectory() ? stack.push(path.join(d, e.name)) : n++; } return n; })();
  const pill = (good, text) => `<span class="pill ${good ? 'ok' : 'bad'}">${esc(text)}</span>`;
  const buildRows = build.map(({ p, report }) => {
    const bad = report.problem || report.missing.size || report.broken.size;
    const detail = report.problem ? esc(report.problem) : [...report.missing].map(m => `<code>${esc(m)}</code>`).concat([...report.broken].map(b => `<code>${esc(b)}</code>`)).join(' ');
    return `<tr data-state="${bad ? 'bad' : 'ok'}"><td>${esc(p.id)}</td><td>${esc(p.name)}</td><td>${esc(p.category || '')}</td><td>${pill(!bad, bad ? 'à réparer' : 'complète')}</td><td>${detail}</td></tr>`;
  }).join('\n');
  const charRows = (characters || []).map(({ preset, problems }) =>
    `<tr data-state="${problems.length ? 'bad' : 'ok'}"><td>${esc(preset.name)}</td><td>${esc(preset.subtitle || '')}</td><td>${pill(!problems.length, problems.length ? 'masqué' : 'utilisable')}</td><td>${problems.map(x => esc(x)).join('<br>')}</td></tr>`).join('\n');
  const html = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Rapport des assets LDraw</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--text:#1d2330;--muted:#667085;--line:#e3e6ec;--ok:#12805c;--okbg:#dff5ec;--bad:#b42318;--badbg:#fde4e1;--accent:#2563eb}
@media (prefers-color-scheme:dark){:root{--bg:#10141b;--card:#181e28;--text:#e6eaf2;--muted:#98a2b3;--line:#2a3342;--ok:#47d1a0;--okbg:#12362b;--bad:#ff8a80;--badbg:#3d1c19;--accent:#7aa2ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,Segoe UI,sans-serif;padding:24px}
main{max-width:1100px;margin:auto}h1{margin:0 0 4px}.sub{color:var(--muted);margin:0 0 20px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:24px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}.card b{font-size:28px;display:block}.card span{color:var(--muted)}
.meter{height:8px;border-radius:99px;background:var(--badbg);overflow:hidden;margin-top:8px}.meter i{display:block;height:100%;background:var(--ok)}
section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:20px;overflow-x:auto}
h2{margin:0 0 10px;font-size:18px}.tools{display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap}
button,input{font:inherit;color:var(--text);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:6px 10px}button.on{border-color:var(--accent);color:var(--accent)}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:600;font-size:13px}
.pill{padding:2px 9px;border-radius:99px;font-size:12px;font-weight:600;white-space:nowrap}.pill.ok{background:var(--okbg);color:var(--ok)}.pill.bad{background:var(--badbg);color:var(--bad)}
code{background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:1px 6px;font-size:12px;margin-right:4px;display:inline-block}
.hint{color:var(--muted);font-size:13px;margin-top:10px}tr[hidden]{display:none}
</style></head><body><main>
<h1>Assets LDraw</h1><p class="sub">Généré le ${new Date().toLocaleString('fr-FR')} par ldraw-tool.mjs</p>
<div class="cards">
 <div class="card"><b>${okBuild}/${build.length}</b><span>pièces de construction complètes</span><div class="meter"><i style="width:${build.length ? Math.round(okBuild / build.length * 100) : 100}%"></i></div></div>
 <div class="card"><b>${characters ? okChars + '/' + characters.length : '—'}</b><span>préréglages de personnages utilisables</span><div class="meter"><i style="width:${characters && characters.length ? Math.round(okChars / characters.length * 100) : 100}%"></i></div></div>
 <div class="card"><b>${ldrawCount}</b><span>fichiers dans assets/ldraw/</span></div>
</div>
<section><h2>Pièces de construction</h2>
<div class="tools"><input id="q" placeholder="Filtrer (id, nom…)"><button class="on" data-f="all">Toutes</button><button data-f="bad">À réparer</button><button data-f="ok">Complètes</button></div>
<table id="build"><thead><tr><th>Id</th><th>Nom</th><th>Catégorie</th><th>État</th><th>Fichiers manquants</th></tr></thead><tbody>
${buildRows}
</tbody></table>
<p class="hint">Réparer : <code>node tools/ldraw-tool.mjs mirror</code> · détail d'une pièce : <code>node tools/ldraw-tool.mjs doctor &lt;id&gt;</code></p></section>
${characters ? `<section><h2>Personnages</h2><table><thead><tr><th>Préréglage</th><th>Description</th><th>État</th><th>Problèmes</th></tr></thead><tbody>\n${charRows}\n</tbody></table></section>` : ''}
</main>
<script>
(function(){var rows=[].slice.call(document.querySelectorAll('#build tbody tr')),state='all',q=document.getElementById('q');
function apply(){var t=q.value.toLowerCase();rows.forEach(function(r){r.hidden=(state!=='all'&&r.dataset.state!==state)||(t&&r.textContent.toLowerCase().indexOf(t)<0);});}
q.addEventListener('input',apply);
[].forEach.call(document.querySelectorAll('button[data-f]'),function(b){b.addEventListener('click',function(){state=b.dataset.f;[].forEach.call(document.querySelectorAll('button[data-f]'),function(x){x.classList.toggle('on',x===b);});apply();});});})();
</script></body></html>`;
  if (DRY) { say(C.yellow('(simulation) rapport non écrit.')); return; }
  await writeFile(REPORT_FILE, html, 'utf8');
  say(`${OK} Rapport écrit : ${C.b(rel(REPORT_FILE))}  ${C.dim('(ouvre-le dans ton navigateur)')}`);
}

// ------------------------------------------------------------------------------------------------ 6 bis. TESTS (scanner de structure + détection par maillage)
// Résolution : assets/ local d'abord ; --online complète avec le miroir GitHub de la bibliothèque (pas de réseau sinon).
const MIRROR = 'https://raw.githubusercontent.com/erik-larsen/ldraw/master/', mirrorMemo = new Map();   // bibliothèque officielle récente (2025-09), même source que `fetch`
async function mirrorGet(ref) {
  const r = ref.replace(/\\/g, '/').toLowerCase();
  const dirs = r.startsWith('s/') ? ['parts/'] : r.startsWith('48/') || r.startsWith('8/') ? ['p/'] : /^\d{3,}/.test(r) ? ['parts/', 'p/'] : ['p/', 'parts/'];
  for (const d of dirs) {
    if (!mirrorMemo.has(d + r)) mirrorMemo.set(d + r, fetch(MIRROR + d + r).then(x => x.ok ? x.text() : null).catch(() => null));
    const text = await mirrorMemo.get(d + r);
    if (text) return text;
  }
  return null;
}
const testResolve = async ref => { const full = await resolveLocal(ref, 'official'); return full ? readText(full) : flag('--online') ? mirrorGet(ref) : null; };

// Maillage triangulé d'un .dat (BFC : CW / INVERTNEXT / matrice miroir) pour exécuter connectors.js hors navigateur.
async function flattenDat(text, M, invert, resolve, triangles) {
  const mul = (P, Q) => { const [px, py, pz, a, b, c, d, e, f, g, h, i] = P, [x, y, z, A, B, C2, D, E, F, G, H, I] = Q;
    return [a * x + b * y + c * z + px, d * x + e * y + f * z + py, g * x + h * y + i * z + pz,
      a * A + b * D + c * G, a * B + b * E + c * H, a * C2 + b * F + c * I, d * A + e * D + f * G, d * B + e * E + f * H, d * C2 + e * F + f * I,
      g * A + h * D + i * G, g * B + h * E + i * H, g * C2 + h * F + i * I]; };
  const at = (P, x, y, z) => [P[3] * x + P[4] * y + P[5] * z + P[0], P[6] * x + P[7] * y + P[8] * z + P[1], P[9] * x + P[10] * y + P[11] * z + P[2]];
  let cw = false, invertNext = false;
  for (const raw of text.split(/\r?\n/)) {
    const f = raw.trim().split(/\s+/);
    if (f[0] === '0') { if (f[1] === 'BFC') { if (f.includes('INVERTNEXT')) invertNext = true; else if (f.includes('CW')) cw = true; else if (f.includes('CCW')) cw = false; } continue; }
    if (f[0] === '1' && f.length >= 15) {
      const n = f.slice(2, 14).map(Number), det = n[3] * (n[7] * n[11] - n[8] * n[10]) - n[4] * (n[6] * n[11] - n[8] * n[9]) + n[5] * (n[6] * n[10] - n[7] * n[9]);
      const sub = await resolve(f.slice(14).join(' '));
      if (sub) await flattenDat(sub, mul(M, n), invert !== ((det < 0) !== invertNext), resolve, triangles);
      invertNext = false;
    } else if (f[0] === '3' || f[0] === '4') {
      const n = f.slice(2).map(Number), ps = [];
      for (let i = 0; i + 2 < n.length; i += 3) ps.push(at(M, n[i], n[i + 1], n[i + 2]));
      const q = (invert !== cw) ? ps.slice().reverse() : ps;
      if (q.length >= 3) triangles.push([q[0], q[1], q[2]]);
      if (q.length === 4) triangles.push([q[0], q[2], q[3]]);
      invertNext = false;
    }
  }
}
let meshEnv;   // { THREE, analyze } | null
async function loadMeshEnv() {
  if (meshEnv !== undefined) return meshEnv;
  meshEnv = null;
  const file = [ROOT, path.join(ROOT, 'js'), HERE, path.resolve(HERE, '..')].map(d => path.join(d, 'connectors.js')).find(existsSync);
  if (!file) return meshEnv;
  let THREE = await import('three').catch(() => null);
  if (!THREE) { try { THREE = await import(pathToFileURL(createRequire(path.join(ROOT, 'package.json')).resolve('three')).href); } catch { /* absent */ } }
  if (!THREE) return meshEnv;
  globalThis.THREE = THREE; globalThis.window = globalThis;
  require(file);
  meshEnv = { THREE, file, analyze: async text => {
    const triangles = [], missing = new Set();
    await flattenDat(text, [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], false, async ref => (await testResolve(ref)) ?? (missing.add(ref), null), triangles);
    if (missing.size) return null;   // sous-pièces absentes : le maillage serait faux → test ignoré (node tools/ldraw-tool.mjs mirror, ou --online)
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(triangles.flat(2), 3));
    geometry.computeVertexNormals();
    const group = new THREE.Group(); group.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()));
    return globalThis.BrickConnectors.analyze(group);
  } };
  return meshEnv;
}

async function cmdTest() {
  title('Tests du scanner LDraw et de la détection de connecteurs');
  let failures = 0, skipped = 0;
  const ok = (cond, msg) => { if (!cond) { failures++; console.log(`${BAD} ${msg}`); } else console.log(`${OK} ${msg}`); };
  const skip = msg => { skipped++; console.log(`${C.dim('-')} ${C.dim(msg + ' (ignoré)')}`); };
  const count = (r, f) => r.connectors.filter(typeof f === 'string' ? c => c.type === f : f).length;
  const near = (a, b) => Math.abs(a - b) < .01;

  // A. Fixtures autonomes (aucun fichier requis).
  console.log(C.b('\nA. Fixtures autonomes'));
  let r = await LDrawScan.scan('1 16 0 12 0 1 0 0 0 -1 0 0 0 1 stud4.dat', async ref => ref.toLowerCase() === 'stud4.dat' ? '0 fixture\n' : null);
  let s = r.connectors.find(c => c.type === 'socket');
  ok(!!s && s.position[1] === 16 && s.axis[1] === 1 && s.depth === 4 && s.undersideTube, 'stud4 sous transformation : ouverture y=16, axe +Y, profondeur 4');
  r = await LDrawScan.scan('1 16 0 0 0 1 0 0 0 0 1 0 -1 0 stud4a.dat', async () => null);
  s = r.connectors.find(c => c.type === 'socket');
  ok(!!s && s.position[2] === 4 && s.axis[2] === 1 && s.depth === 4, 'stud4a tourné : ouverture z=4, axe +Z, profondeur 4');
  const analysis = { connectors: [
    { type: 'socket', role: 'input', position: [20, 8, 0], axis: [0, 1, 0], radius: 6, depth: 99, confidence: 1 },
    { type: 'stud', role: 'output', position: [0, -4, 0], axis: [0, -1, 0], radius: 6, depth: 4, confidence: 1 }] };
  LDrawScan.merge(analysis, await LDrawScan.scan('1 16 20 12 0 1 0 0 0 -1 0 0 0 1 stud4.dat', async () => null));
  ok(analysis.connectors.filter(c => c.type === 'socket' && c.fromSource).length === 1 && !analysis.connectors.some(c => c.type === 'socket' && !c.fromSource),
    'fusion : socket du .dat remplace l\u2019approximation du maillage (même sans `hole`)');
  ok(analysis.connectors.some(c => c.type === 'stud'), 'fusion : les tenons du maillage sont conservés');

  // Tenon ouvert (stud2a) : le creux dessous est la paroi de rayon 6 inversée (INVERTNEXT), coaxiale et derrière la base du tenon.
  const openStud = '1 16 10 0 0 0 0 1 0 1 0 -1 0 0 stud2a.dat\n', pocket = '1 16 10 4 0 0 0 6 0 4 0 -6 0 0 2-4cylo.dat\n';
  const sockets = res => res.connectors.filter(c => c.type === 'socket');
  r = await LDrawScan.scan(openStud + '0 BFC INVERTNEXT\n' + pocket, async () => null);
  s = sockets(r)[0];
  ok(sockets(r).length === 1 && !!s && s.position.join() === '10,8,0' && s.axis.join() === '0,1,0' && s.depth === 4 && !s.hole && s.fromSource,
    'tenon ouvert + paroi inversée : creux ouvert en y=8, axe +Y, profondeur 4 (socket ordinaire)');
  ok(sockets(await LDrawScan.scan(openStud + pocket, async () => null)).length === 0, 'tenon ouvert + cylindre NON inversé (volume plein) : aucun creux');
  ok(sockets(await LDrawScan.scan(openStud, async () => null)).length === 0, 'tenon ouvert sans paroi : aucun creux inventé');
  ok(sockets(await LDrawScan.scan('1 16 0 0 0 1 0 0 0 1 0 0 0 1 stud.dat\n0 BFC INVERTNEXT\n' + pocket.replace('10 4 0', '0 4 0'), async () => null)).length === 0, 'tenon plein : aucun creux déduit (règle réservée à stud2 / stud2a)');
  ok(sockets(await LDrawScan.scan(openStud + '0 BFC INVERTNEXT\n' + pocket.replace('10 4 0', '30 4 0'), async () => null)).length === 0, 'paroi inversée non coaxiale : ignorée');
  ok(sockets(await LDrawScan.scan(openStud + '0 BFC INVERTNEXT\n' + pocket.replace('6 0 4 0 -6', '4 0 4 0 -4'), async () => null)).length === 0, 'paroi inversée de rayon 4 (alésage) : ignorée');

  // B. Pièces réelles (assets/ local, ou --online).
  console.log(C.b('\nB. Pièces réelles (structure du .dat)'));
  const scanned = new Map();
  const T = async id => { if (!scanned.has(id)) { const t = await testResolve(id + '.dat'); scanned.set(id, t ? await LDrawScan.scan(t, testResolve) : null); } return scanned.get(id); };
  const REAL = [
    ['3001', r => count(r, 'stud') === 8 && count(r, 'socket') === 3 && r.connectors.filter(c => c.type === 'socket').every(c => c.position[1] === 24 && c.depth === 20), '3001 : 8 tenons + 3 tubes (y=24, prof. 20)'],
    ['3003', r => count(r, 'stud') === 4, '3003 : 4 tenons'],
    ['3010', r => count(r, 'stud') === 4, '3010 : 4 tenons'],
    ['3460', r => count(r, 'stud') === 8, '3460 : 8 tenons'],
    ['4733', r => count(r, 'stud') === 5, '4733 : 5 tenons'],
    ['3068b', r => count(r, 'stud') === 0 && count(r, 'socket') === 1 && r.connectors[0].position.join() === '0,8,0', '3068b (tuile) : aucun tenon, 1 tube central dessous'],
    ['3020', r => count(r, 'stud') === 8 && count(r, 'socket') === 3 && r.connectors.filter(c => c.type === 'socket').map(c => c.position[0]).sort((a, b) => a - b).join() === '-20,0,20', '3020 : 8 tenons, 3 tubes aux centres -20/0/20'],
    ['2419', r => count(r, 'socket') === 8, '2419 : 8 tubes'],
    ['87609', r => count(r, 'socket') === 5 && r.connectors.filter(c => c.type === 'socket').every(c => c.axis[1] === 1 && c.position[1] === 16), '87609 : 5 tubes, repère local respecté'],
    ['87087', r => count(r, c => c.type === 'stud' && c.axis[1] === -1) === 1 && count(r, c => c.type === 'stud' && c.axis[1] === 0) === 1, '87087 : 1 tenon dessus + 1 latéral (SNOT)'],
    ['3706', r => count(r, c => c.type === 'axle' && near(c.depth, 120)) === 2, '3706 : axe de 120 LDU, 2 bouts'],
    ['3705', r => count(r, c => c.type === 'axle' && near(c.depth, 80)) === 2, '3705 : axe de 80 LDU, 2 bouts'],
    ['3673', r => count(r, c => c.type === 'stud' && c.rod && near(c.depth, 20)) === 2, '3673 : pion, 2 bouts de 20 LDU'],
    ['6558', r => count(r, c => c.rod) === 2, '6558 : pion long, pas d\u2019écho'],
    ['3895', r => count(r, c => c.type === 'socket' && c.hole && near(c.depth, 20)) === 22, '3895 : 11 trous traversants de 20 LDU'],
    ['3647', r => count(r, 'axlehole') === 2, '3647 : trou d\u2019axe traversant'],
    ['6589', r => count(r, 'axlehole') === 2, '6589 : trou d\u2019axe (dents)'],
    ['35480', r => count(r, 'stud') === 2 && count(r, 'socket') === 2 && r.connectors.filter(c => c.type === 'socket').every(c => c.position[1] === 8 && c.axis[1] === 1 && c.depth === 4 && !c.hole)
      && r.connectors.filter(c => c.type === 'socket').map(c => c.position[0]).sort((a, b) => a - b).join() === '-10,10', '35480 (plaque 1x2 à bouts ronds, 2 tenons ouverts) : 2 tenons + 2 creux dessous (x=±10, y=8, prof. 4)']
  ];
  for (const [id, test, label] of REAL) { const res = await T(id); if (!res) skip(label); else ok(test(res), label); }
  const plate = await T('3005');
  if (plate) {
    const mesh = { connectors: [
      { type: 'stud', role: 'output', position: [0, -4, 0], axis: [0, -1, 0], radius: 6, depth: 4, confidence: .8 },
      { type: 'stud', role: 'output', position: [30, -4, 0], axis: [0, -1, 0], radius: 6, depth: 4, confidence: .8 },   // fantôme
      { type: 'socket', role: 'input', position: [0, 24, 0], axis: [0, 1, 0], radius: 6, depth: 20, confidence: 1 }] };
    LDrawScan.merge(mesh, plate);
    ok(mesh.connectors.filter(c => c.type === 'stud').length === 1 && mesh.connectors.some(c => c.type === 'socket' && !c.hole), '3005 : fusion — fantôme retiré, creux de grille conservé');
  } else skip('3005 : fusion');

  // C. Détection par maillage (connectors.js, nécessite le paquet npm « three » : npm i three).
  console.log(C.b('\nC. Détection par maillage (connectors.js)'));
  const env = await loadMeshEnv();
  if (!env) skip('connectors.js ou paquet « three » introuvable (npm i three)');
  else {
    const M = async id => { const t = await testResolve(id + '.dat'); return t ? env.analyze(t) : null; };
    const types = a => a.connectors.reduce((o, c) => (o[c.type] = (o[c.type] || 0) + 1, o), {});
    let a = await M('98834');
    if (!a) skip('98834 : barre de poignée'); else {
      const bars = a.connectors.filter(c => c.type === 'bar');
      ok(bars.length === 2 && bars.every(c => c.role === 'output' && Math.abs(c.axis[0]) === 1 && c.position.every(v => Math.abs(v) < .5)),
        '98834 : barre Ø8 à collerettes détectée (2 sens, axe X) — non confondue avec un pion de roue');
      const scan = await T('98834'); if (scan) { LDrawScan.merge(a, scan); ok(a.connectors.filter(c => c.type === 'bar').length === 2, '98834 : la fusion avec le scan ne supprime pas la barre'); }
    }
    a = await M('6157'); if (!a) skip('6157 : pion de roue'); else ok(types(a).wpin === 2 && (types(a).bar || 0) <= 4, '6157 : 2 pions de roue, pas de barres parasites');
    a = await M('3001'); if (!a) skip('3001 : brique'); else ok(!types(a).bar && !types(a).wpin, '3001 : ni barre ni pion de roue');
    a = await M('48336'); if (!a) skip('48336 : poignée'); else ok((types(a).bar || 0) >= 2, '48336 : poignée toujours détectée');
    // Tuile à pinces (30350c / 30350b) : les pinces pendent 2 LDU sous le dessous (y = 10 contre 8). La grille de creux était calée sur ces seules pinces
    // (2 faux creux à x = 0) au lieu du dessous 2×3 : il faut 6 creux (x = ±10, z = -20 / 0 / 20) à y = 8, comme une plaque 2×3.
    for (const id of ['30350c', '30350b']) {
      a = await M(id); if (!a) { skip(id + ' : tuile à pinces'); continue; }
      const under = a.connectors.filter(c => c.type === 'socket' && c.axis[1] === 1 && !c.undersideTube && c.position[1] === 8);
      ok(under.length === 6 && under.map(c => c.position[0] + ':' + c.position[2]).sort().join() === '-10:-20,-10:0,-10:20,10:-20,10:0,10:20',
        id + ' (tuile 2×3 à pinces) : 6 creux dessous aux nœuds de la grille 2×3 (x=±10, z=-20/0/20, y=8)');
    }
  }

  if (failures) { console.log(`\n${BAD} ${failures} test(s) échoué(s)${skipped ? `, ${skipped} ignoré(s)` : ''}`); process.exitCode = 1; }
  else console.log(`\n${OK} Tous les tests exécutés passent${skipped ? C.dim(` (${skipped} ignoré(s) : pièces absentes de assets/ — ajoute --online)`) : ''}.`);
}

// ------------------------------------------------------------------------------------------------ 7. TOUT, D'UN COUP
async function cmdAll() {
  const t0 = Date.now();
  const steps = [];
  const step = async (name, fn) => {
    const start = Date.now();
    try { const value = await fn(); steps.push({ name, ok: true, ms: Date.now() - start }); return value; }
    catch (error) { console.error(`\n${BAD} ${name} : ${error?.stack || error?.message || error}`); steps.push({ name, ok: false, ms: Date.now() - start }); process.exitCode = 1; return null; }
  };
  await step('Pièces (personnages, monde, catalogue)', () => cmdFetch());
  await step('Catalogue de construction', () => cmdCatalog());
  await step('Miroir LDraw', () => cmdMirror());
  await step('Tests du scanner', () => cmdTest());
  const check = await step('Contrôle des personnages', () => cmdCheck());
  const doctor = await step('Diagnostic des pièces de construction', async () => { memo.clear(); return cmdDoctor([]); });
  if (!flag('--no-report')) await step('Rapport HTML', () => cmdReport({ doctor, check }));
  box('Mise à jour terminée', steps.map(s => `${s.ok ? OK : BAD} ${pad(s.name, 44)} ${C.dim((s.ms / 1000).toFixed(1) + ' s')}`).concat('', C.dim(`Durée totale : ${((Date.now() - t0) / 1000).toFixed(1)} s · ${stats.requests} requête(s) réseau`)));
}

// ------------------------------------------------------------------------------------------------ menu interactif
function help() {
  console.log(`
${C.b('ldraw-tool.mjs')} — outil unique pour les assets LDraw

  ${C.cyan('all')}                 tout : pièces, catalogue, sous-pièces, contrôle, diagnostic, rapport
  ${C.cyan('fetch')} [ids…]        télécharge les pièces (--characters / --world / --dir <dossier|auto> / --elements / --list <fichier>)
  ${C.cyan('catalog')}             ajoute à catalog.json les .dat pas encore listés
  ${C.cyan('mirror')}              copie sous-pièces et primitives dans assets/ldraw/
  ${C.cyan('check')}               contrôle les personnages et masque les préréglages inutilisables
  ${C.cyan('doctor')} [id…]        diagnostic des pièces de construction (arbre des dépendances)
  ${C.cyan('scan')} [id…]          calcule les connecteurs depuis les primitives LDraw
  ${C.cyan('test')} [--online]     tests du scanner et de connectors.js (miroir GitHub avec --online)
  ${C.cyan('report')}              écrit ldraw-report.html

Options : --force  --dry-run  --strict  --verbose  --no-color  --root <dossier>  --no-report
`);
}
async function menu() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const entries = [
    ['Tout mettre à jour (recommandé)', () => cmdAll()],
    ['Télécharger les pièces manquantes', () => cmdFetch()],
    ['Synchroniser le catalogue de construction', () => cmdCatalog()],
    ['Copier les sous-pièces et primitives LDraw', () => cmdMirror()],
    ['Contrôler les personnages', () => cmdCheck()],
    ['Diagnostiquer toutes les pièces de construction', () => cmdDoctor([])],
    ['Diagnostiquer UNE pièce (arbre des dépendances)', async () => { const id = (await rl.question('  Identifiant de la pièce (ex. 11609) : ')).trim(); if (id) await cmdDoctor([id]); }],
    ['Ajouter une ou plusieurs pièces par leur numéro', async () => { const ids = (await rl.question('  Numéros séparés par des espaces (ex. 3070b 2412b) : ')).trim().split(/\s+/).filter(Boolean); if (ids.length) { await cmdFetch({ extra: ids, characters: false }); await cmdCatalog(); await cmdMirror(); } }],
    ['Lancer les tests du scanner', () => cmdTest()],
    ['Générer le rapport HTML', () => cmdReport()],
    ['Quitter', null]
  ];
  for (;;) {
    console.log('\n' + C.b(C.cyan('╔══ LDraw tool ══════════════════════════════════════════')));
    console.log(C.dim(`   projet : ${ROOT}${DRY ? '   [simulation]' : ''}${FORCE ? '   [force]' : ''}`));
    entries.forEach(([label], i) => console.log(`   ${C.cyan(String(i + 1).padStart(2))}  ${label}`));
    const answer = (await rl.question('\n  Ton choix : ')).trim();
    const entry = entries[Number(answer) - 1];
    if (!answer || !entry || !entry[1]) break;
    memo.clear();
    try { await entry[1](); } catch (error) { console.error(`\n${BAD} ${error?.message || error}`); }
  }
  rl.close();
}

// ------------------------------------------------------------------------------------------------ point d'entrée
async function main() {
  if (!existsSync(ASSETS) && COMMAND !== 'help') { console.error(`${BAD} Dossier assets/ introuvable dans ${ROOT} (utilise --root <dossier du projet>).`); process.exit(2); }
  switch (COMMAND) {
    case 'all': return cmdAll();
    case 'fetch': return cmdFetch({ characters: flag('--characters'), world: !flag('--characters'), extra: await fetchIds() });
    case 'catalog': return cmdCatalog();
    case 'mirror': return cmdMirror();
    case 'check': return cmdCheck();
    case 'doctor': return cmdDoctor(positional);
    case 'scan': return cmdScan(positional);
    case 'test': return cmdTest();
    case 'report': return cmdReport();
    case 'help': return help();
    default:
      if (flag('--help', '-h')) return help();
      if (positional.length) { console.error(`${BAD} Commande inconnue : ${positional[0]}`); help(); process.exitCode = 2; return; }
      if (!process.stdin.isTTY) return help();
      return menu();
  }
}
main().catch(error => { endProgress(); console.error(`\n${BAD} ${error?.stack || error?.message || error}`); process.exitCode = 1; });
