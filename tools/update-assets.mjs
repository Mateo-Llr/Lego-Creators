#!/usr/bin/env node
// ============================================================================================================
//  ldraw-tool.mjs — l'outil unique pour les assets LDraw du jeu (remplace fetch-parts, mirror-ldraw,
//  check-presets et update-assets : plus aucun autre script nécessaire). Node 18+, aucune dépendance.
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
//    node tools/ldraw-tool.mjs report          → écrit ldraw-report.html (vue d'ensemble, à ouvrir dans le navigateur)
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
import { fileURLToPath } from 'node:url';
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
const positional = argv.filter((a, i) => !a.startsWith('-') && !['--root', '--dir'].includes(argv[i - 1]));
const COMMAND = positional[0] && ['all', 'fetch', 'catalog', 'mirror', 'check', 'doctor', 'scan', 'report', 'help'].includes(positional[0]) ? positional.shift() : null;   // la commande est retirée des arguments restants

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
function invalidReason(text) {
  if (!text.trim()) return 'fichier vide';
  if (/^\s*</.test(text)) return 'contient du HTML (téléchargement raté ?)';
  if (!/^\s*0\s/.test(text)) return 'ne ressemble pas à du LDraw';
  if (/fallback/i.test(text.split(/\r?\n/).slice(0, 5).join('\n'))) return 'stub « fallback », pas la vraie pièce';
  if (!/^\s*[1-5]\s/m.test(text)) return 'ni référence ni géométrie';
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
    const description = lines.find(l => /^0\s+(?!Name:|Author:|!|\/\/)/i.test(l));
    const id = path.parse(file).name, name = (description || '').replace(/^0\s+/, '').replace(/^=\s*/, '').trim();
    if (!description || !name || name.length > 100) { warn(`${WARN} ${file} : description LDraw absente ou trop longue, ignorée.`); continue; }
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
      const state = report.problem ? C.red(report.problem) : report.missing.size || report.broken.size ? C.yellow(`${report.missing.size} manquant(s), ${report.broken.size} invalide(s)`) : '';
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
  ${C.cyan('fetch')} [ids…]        télécharge les pièces (--characters / --world / --dir <dossier|auto>)
  ${C.cyan('catalog')}             ajoute à catalog.json les .dat pas encore listés
  ${C.cyan('mirror')}              copie sous-pièces et primitives dans assets/ldraw/
  ${C.cyan('check')}               contrôle les personnages et masque les préréglages inutilisables
  ${C.cyan('doctor')} [id…]        diagnostic des pièces de construction (arbre des dépendances)
  ${C.cyan('scan')} [id…]          calcule les connecteurs depuis les primitives LDraw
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
    case 'fetch': return cmdFetch({ characters: flag('--characters'), world: !flag('--characters') });
    case 'catalog': return cmdCatalog();
    case 'mirror': return cmdMirror();
    case 'check': return cmdCheck();
    case 'doctor': return cmdDoctor(positional);
    case 'scan': return cmdScan(positional);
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
