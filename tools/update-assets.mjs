#!/usr/bin/env node
// ============================================================================================================
//  ldraw-tool.mjs — l'outil unique pour les assets LDraw du jeu (remplace fetch-parts, fetch-parts2, mirror-ldraw,
//  check-presets, update-assets et les tests ldraw-scan*_test.mjs : plus aucun autre script nécessaire). Node 18+, aucune dépendance.
//
//  À placer dans tools/ (ou à la racine du projet : le dossier assets/ est trouvé tout seul).
//
//    node tools/ldraw-tool.mjs                 → menu plein écran (↑↓ ou n° + Entrée), adapté à la taille du terminal (--plain : ancien menu texte)
//    node tools/ldraw-tool.mjs all             → TOUT : pièces, catalogue, sous-pièces, contrôle, rapport
//    node tools/ldraw-tool.mjs fetch           → télécharge les pièces (personnages + monde + catalogue de construction)
//    node tools/ldraw-tool.mjs fetch 3070b 2412b          → en plus : ces pièces dans assets/tiles/
//    node tools/ldraw-tool.mjs fetch --dir auto 3626pb2287 973ptn   → dossier choisi selon le préfixe
//    node tools/ldraw-tool.mjs catalog         → ajoute à assets/tiles/catalog.json les .dat pas encore listés
//    node tools/ldraw-tool.mjs heads           → synchronise TOUS les catalogues de personnage avec leurs dossiers : têtes (BRICKWORLD_HEADS / BRICKWORLD_CUSTOM_HEADS ↔ assets/heads, assets/custom_heads) et torses, jambes… (BRICKWORLD_PRESET_PARTS ↔ assets/body, assets/legs…) : ajoute les .dat non listés, retire les entrées sans fichier (--keep-orphans : les garde)
//    node tools/ldraw-tool.mjs mirror          → copie sous-pièces, primitives et LDConfig dans assets/ldraw/
//    node tools/ldraw-tool.mjs categories      → catégories des personnages : classe les préréglages, crée les catégories manquantes, détecte les logos (assets/logos/)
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
//            --characters / --world (pour fetch) · --no-report (all : ne génère pas le rapport HTML) · --plain (sortie classique, sans interface plein écran)
//
//  Variables d'environnement : LDRAW_BASE (miroir de la bibliothèque), LDRAW_DELAY (pause entre requêtes, ms).
//  Les fichiers LDraw sont sous licence CC BY 4.0 (https://library.ldraw.org/).
// ============================================================================================================
import { readFile, writeFile, mkdir, access, readdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import readline from 'node:readline/promises';
import { emitKeypressEvents } from 'node:readline';
import { format as fmt } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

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
let FORCE = flag('--force'), DRY = flag('--dry-run'), STRICT = flag('--strict'), VERBOSE = flag('--verbose', '-v');   // modifiables depuis le menu (d f s v)
const positional = argv.filter((a, i) => !a.startsWith('-') && !['--root', '--dir', '--list'].includes(argv[i - 1]));
const COMMAND = positional[0] && ['all', 'fetch', 'catalog', 'heads', 'mirror', 'check', 'categories', 'doctor', 'scan', 'test', 'report', 'help'].includes(positional[0]) ? positional.shift() : null;   // la commande est retirée des arguments restants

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
const C = { b: paint(1), dim: paint(2), red: paint(31), green: paint(32), yellow: paint(33), blue: paint(34), mag: paint(35), cyan: paint(36), sel: paint('30;46') };
const LIVE = !!process.stdout.isTTY;
// Interface plein écran (menu à flèches, tableau de bord, lecteur de résultats) : seulement dans un vrai terminal ; --plain = sortie classique.
const FULLSCREEN = !!process.stdout.isTTY && !!process.stdin.isTTY && !flag('--plain') && !process.env.CI;
const termW = () => Math.max(20, process.stdout.columns || 100);
const termH = () => Math.max(6, process.stdout.rows || 30);
const avail = () => Math.max(30, termW() - 5);   // largeur utile d'une ligne dans le lecteur (cadre + gouttière)
const SELF = path.basename(fileURLToPath(import.meta.url));
let liveLine = '';
const clearLive = () => { if (LIVE && liveLine) process.stdout.write('\r\x1b[K'); };
const say = (...a) => { clearLive(); console.log(...a); if (LIVE && liveLine) process.stdout.write(liveLine); };
const warn = (...a) => { clearLive(); console.warn(...a); if (LIVE && liveLine) process.stdout.write(liveLine); };
const strip = s => String(s).replace(/\x1b\[[0-9;]*m/g, '');
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - strip(s).length));

// --- outils ANSI (texte coloré : longueur visible, découpe, césure) ---
const RST = '\x1b[0m';
const tokens = s => String(s).match(/\x1b\[[0-9;]*m|[\s\S]/gu) || [];
const isSgr = t => t.length > 1 && t.charCodeAt(0) === 27;
const vlen = s => { let n = 0; for (const t of tokens(s)) if (!isSgr(t)) n++; return n; };
const padTo = (s, n) => s + ' '.repeat(Math.max(0, n - vlen(s)));
function clip(s, n) {   // coupe à n colonnes visibles, avec « … »
  if (n <= 0) return '';
  const t = tokens(s);
  if (t.reduce((k, x) => k + (isSgr(x) ? 0 : 1), 0) <= n) return s;
  let w = 0, o = '';
  for (const x of t) { if (isSgr(x)) { o += x; continue; } if (w < n - 1) { o += x; w++; } }
  return o + '…' + (COLOR ? RST : '');
}
function sliceAnsi(s, from, width) {   // fenêtre horizontale [from, from+width)
  let o = '', w = 0, seen = 0;
  for (const x of tokens(s)) {
    if (isSgr(x)) { o += x; continue; }
    if (seen++ < from) continue;
    if (w < width) { o += x; w++; }
  }
  return o + (COLOR ? RST : '');
}
const sgrAfter = (toks, st) => { for (const x of toks) if (isSgr(x)) st = /^\x1b\[0?m$/.test(x) ? '' : st + x; return st; };
function wrapAnsi(s, width, hangOverride) {   // césure aux espaces, couleurs conservées, retrait d'accroche
  width = Math.max(8, width);
  const plain = strip(s);
  if ([...plain].length <= width) return [s];
  const hang = hangOverride ?? Math.min(plain.match(/^ */)[0].length + 2, Math.floor(width / 4));
  const pre = ' '.repeat(hang).split('');
  const rows = []; let buf = [], w = 0, brk = 0, start = '';
  const emit = toks => rows.push(start + toks.join('') + (sgrAfter(toks, start) && COLOR ? RST : ''));
  for (const x of tokens(s)) {
    if (isSgr(x)) { buf.push(x); continue; }
    if (w >= width) {
      const cut = brk > 0 ? brk : buf.length, head = buf.slice(0, cut), tail = buf.slice(cut);
      const state = sgrAfter(head, start);
      while (head.length && head[head.length - 1] === ' ') head.pop();
      emit(head); start = state;
      buf = [...pre, ...tail]; w = hang + tail.filter(t => !isSgr(t)).length; brk = 0;
    }
    buf.push(x); w++;
    if (x === ' ') brk = buf.length;
  }
  emit(buf);
  return rows;
}

// --- capture : en plein écran, tout ce que les commandes affichent est mis en mémoire (journal) ---
const ui = { on: false, lines: [], ok: 0, warn: 0, bad: 0, prog: null, stage: '', plan: null };
const nativeLog = console.log.bind(console), nativeWarn = console.warn.bind(console), nativeError = console.error.bind(console);
function pushLines(text) {
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw.trim() && (!ui.lines.length || !strip(ui.lines[ui.lines.length - 1]).trim())) continue;   // pas de blancs doublés
    ui.lines.push(raw);
    const s = strip(raw);
    if (/^[│┌├└╔╭╰]/.test(s)) continue;
    if (s.includes('✗')) ui.bad++; else if (s.includes('⚠')) ui.warn++; else if (s.includes('✓')) ui.ok++;
  }
  if (ui.lines.length > 60000) ui.lines.splice(0, 10000);
}
function capture(on) {
  ui.on = on;
  if (on) { console.log = (...a) => pushLines(fmt(...a)); console.warn = console.error = (...a) => pushLines(fmt(...a)); }
  else { console.log = nativeLog; console.warn = nativeWarn; console.error = nativeError; }
}

// --- barres et progression ---
function bar(done, total, width = 26) {
  const ratio = total ? Math.min(1, done / total) : 1, full = Math.round(ratio * width);
  return C.cyan('█'.repeat(full)) + C.dim('░'.repeat(width - full)) + ' ' + String(Math.round(ratio * 100)).padStart(3) + '%';
}
function smoothBar(ratio, width) {   // barre à 1/8 de case : avance fluide
  const eighths = Math.round(Math.max(0, Math.min(1, ratio)) * width * 8), full = Math.floor(eighths / 8), rem = eighths % 8;
  const part = rem ? ' ▏▎▍▌▋▊▉'[rem] : '';
  const col = ratio >= 1 ? C.green : C.cyan;
  return col('█'.repeat(full) + part) + C.dim('░'.repeat(Math.max(0, width - full - (part ? 1 : 0))));
}
function sweep(width, now) {   // barre « indéterminée » : un bloc qui fait l'aller-retour
  const seg = Math.max(4, Math.floor(width / 5)), span = Math.max(1, width - seg), t = Math.floor(now / 45) % (2 * span), p = t < span ? t : 2 * span - t;
  return C.dim('░'.repeat(p)) + C.cyan('▓'.repeat(1) + '█'.repeat(Math.max(0, seg - 2)) + '▓') + C.dim('░'.repeat(Math.max(0, width - p - seg)));
}
function progress(label, done, total) {
  if (ui.on) {
    if (!ui.prog || done < ui.prog.done || total !== ui.prog.total) ui.prog = { t0: Date.now() };
    Object.assign(ui.prog, { label, done, total, finished: done >= total });
    return;
  }
  if (!LIVE) { if (done === total || done % 25 === 0) console.log(`  ${label} ${done}/${total}`); return; }
  liveLine = `  ${bar(done, total)}  ${C.dim(`${done}/${total}`)} ${label}`.slice(0, 160);
  process.stdout.write('\r\x1b[K' + liveLine);
  if (done >= total) endProgress();
}
function endProgress() { if (ui.on) { if (ui.prog) ui.prog.finished = true; return; } if (LIVE && liveLine) { process.stdout.write('\r\x1b[K'); liveLine = ''; } }
function title(text) {
  ui.stage = text; ui.prog = null;
  const line = '═'.repeat(ui.on ? Math.max(3, Math.min(avail(), 110) - strip(text).length - 4) : Math.max(8, 70 - strip(text).length));
  console.log((ui.on ? '' : '\n') + C.b(C.cyan('╔═ ' + text + ' ' + line)));
}
function box(heading, rows) {   // tableau encadré : jamais plus large que le terminal (lignes trop longues coupées par « … »)
  const maxW = ui.on ? avail() - 4 : Infinity;
  const width = Math.min(maxW, Math.max(strip(heading).length, ...rows.map(r => strip(r).length)));
  const fit = s => padTo(clip(s, width), width);
  console.log((ui.on ? '' : '\n') + C.cyan('╭' + '─'.repeat(width + 2) + '╮'));
  console.log(C.cyan('│ ') + fit(C.b(heading)) + C.cyan(' │'));
  console.log(C.cyan('├' + '─'.repeat(width + 2) + '┤'));
  rows.forEach(r => console.log(C.cyan('│ ') + fit(r) + C.cyan(' │')));
  console.log(C.cyan('╰' + '─'.repeat(width + 2) + '╯'));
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
  const categories = Array.isArray(sandbox.window.BRICKWORLD_CATEGORIES) ? sandbox.window.BRICKWORLD_CATEGORIES : [];
  return { parts, presets, categories };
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
  for (const dir of ['animals', 'tiles', 'heads', 'custom_heads', 'body', 'legs', 'hairs', 'helmet', 'neck']) { const full = path.join(ASSETS, dir, ref.toLowerCase()); if (await exists(full)) return full; }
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
      for (const [category, dir] of Object.entries({ heads: 'heads', torsos: 'body', legs: 'legs', hairs: 'hairs', helmets: 'helmet', necks: 'neck' }))
        for (const p of catalog.parts[category] || []) addTask(p.file, p.directory || dir, p.name);
      for (const preset of catalog.presets) {
        if (preset.disabled) continue;
        for (const [field, dir] of [['head', preset.customHead ? 'custom_heads' : 'heads'], ['torso', 'body'], ['legs', 'legs'], ['hair', 'hairs'], ['helmet', 'helmet'], ['neck', 'neck']]) if (preset[field]) addTask(preset[field], dir, `préréglage ${preset.name}`, true);
      }
    }
  }
  if (world && !flag('--characters')) {
    if (!extraIds.length) {
      WORLD_PARTS.forEach(id => addTask(id, 'tiles', 'monde'));
      ['95342p01', '87621p01', '64779p01c01', '64835p02c01', '4494c01', '4492p02'].forEach(id => addTask(id + '.dat', 'animals', 'animaux'));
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

// ------------------------------------------------------------------------------------------------ 2 bis. CATALOGUES DES PIÈCES DE PERSONNALISATION
// Le menu « Tête » n'affiche que les têtes DÉCLARÉES dans les deux catalogues (figure.js : BRICKWORLD_HEADS + BRICKWORLD_CUSTOM_HEADS).
// Un .dat posé dans assets/heads/ ou assets/custom_heads/ sans entrée au catalogue reste donc invisible : cette commande l'ajoute
// (nom = première ligne descriptive du .dat, library = official / unofficial d'après !LDRAW_ORG) ; il RETIRE aussi les entrées dont le .dat n'existe plus
// dans le dossier (fichier supprimé ou déplacé) — sinon le menu garde des cartes sans aperçu ni pièce. --keep-orphans désactive ce nettoyage. Puis il réécrit le catalogue.
// Les catalogues sont repérés par leur variable (window.BRICKWORLD_HEADS = …) ; --heads-catalog <fichier> / --custom-catalog <fichier> les imposent.
// Position du socket de cou d'une tête custom, recalculée depuis son .dat (même règle que
// scripts/generate-head-catalog.js) : position de la première sous-pièce, plus — pour les têtes
// cuboïdes, dont l'ouverture du cou est sur le plan de bord de la sous-pièce et non à son origine
// (19729s01 Minecraft à y=30 ; 23766s01 Iron Golem, corps plus haut, à y=33.5) — ce décalage local
// transformé par la matrice du type 1. Forcer [0,0,0] ici plaçait ces têtes 30 LDU trop bas.
const LOCAL_HEAD_SOCKET_POSITIONS = {
  '19729s01.dat': [0, 30, 0],
  '23766s01.dat': [0, 33.5, 0],
};
function getHeadConnectorPosition(text) {
  const firstPart = text.split(/\r?\n/).find(line => /^1\s/.test(line));
  if (!firstPart) return null;
  const fields = firstPart.trim().split(/\s+/);
  const position = fields.slice(2, 5).map(Number);
  if (position.length !== 3 || !position.every(Number.isFinite)) return null;
  const partName = (fields.slice(14).join(' ').split(/[\\/]/).pop() || '').toLowerCase();
  const localPosition = LOCAL_HEAD_SOCKET_POSITIONS[partName];
  if (!localPosition) return position;
  const matrix = fields.slice(5, 14).map(Number);
  if (matrix.length !== 9 || !matrix.every(Number.isFinite)) return position;
  return [0, 1, 2].map(i => position[i] + matrix[i * 3] * localPosition[0] + matrix[i * 3 + 1] * localPosition[1] + matrix[i * 3 + 2] * localPosition[2]);
}
const HEAD_CATALOGS = [
  { label: 'têtes classiques', variable: 'BRICKWORLD_HEADS', dir: 'heads', option: '--heads-catalog', extra: () => ({}) },
  { label: 'têtes custom', variable: 'BRICKWORLD_CUSTOM_HEADS', dir: 'custom_heads', option: '--custom-catalog', extra: text => ({ connectorPosition: getHeadConnectorPosition(text) || [0, 0, 0] }) },
  // Ces deux bibliothèques étaient chargées par figure.js mais jamais synchronisées :
  // les .dat présents dans leurs dossiers restaient donc invisibles dans les menus.
  { label: 'coiffures', variable: 'BRICKWORLD_HAIRS', dir: 'hairs', option: '--hairs-catalog', extra: () => ({}) },
  { label: 'casques', variable: 'BRICKWORLD_HELMETS', dir: 'helmet', option: '--helmets-catalog', extra: () => ({}) },
  { label: 'accessoires de cou', variable: 'BRICKWORLD_NECKWEAR', dir: 'neck', option: '--neck-catalog', extra: () => ({}) }
];
async function findHeadCatalog(c) {
  const given = optValue(c.option);
  if (given) return path.resolve(given);
  const re = new RegExp(`window\\.${c.variable}\\s*=`);
  for (const dir of [path.join(ASSETS, c.dir), ASSETS, ROOT, path.join(ROOT, 'js'), HERE])
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => []))
      if (e.isFile() && /\.js$/i.test(e.name) && re.test(await readText(path.join(dir, e.name)).catch(() => ''))) return path.join(dir, e.name);
  return null;
}
async function cmdHeadCatalogs() {
  title('Catalogues des pièces de personnalisation');
  const folders = {};
  for (const c of HEAD_CATALOGS)
    folders[c.dir] = (await readdir(path.join(ASSETS, c.dir), { withFileTypes: true }).catch(() => [])).filter(e => e.isFile() && /\.dat$/i.test(e.name)).map(e => e.name)
      .sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1);
  const declared = {}, summary = [], PRUNE = !flag('--keep-orphans');
  let added = 0, removedTotal = 0;
  for (const c of HEAD_CATALOGS) {
    const catalogFile = await findHeadCatalog(c);
    if (!catalogFile) { say(`${WARN} ${c.label} : catalogue ${c.variable} introuvable (indique-le avec ${c.option} <fichier>).`); continue; }
    const source = await readText(catalogFile), sandbox = { window: {}, console };
    vm.runInNewContext(source, sandbox, { filename: catalogFile });
    if (!Array.isArray(sandbox.window[c.variable])) throw new Error(`${c.variable} n'est pas un tableau dans ${rel(catalogFile)}.`);
    const entries = sandbox.window[c.variable].map(e => ({ ...e }));
    const known = new Set(entries.map(e => String(e.file).toLowerCase())), inFolder = new Set(folders[c.dir].map(f => f.toLowerCase()));
    declared[c.variable] = known;
    console.log(`\n${C.b(c.label)} — ${rel(catalogFile)} · dossier assets/${c.dir}/ : ${folders[c.dir].length} fichier(s) .dat, ${entries.length} entrée(s) au catalogue`);

    const additions = [];
    for (const file of folders[c.dir]) {
      if (known.has(file.toLowerCase())) continue;
      if (/[\s()]/.test(file)) { warn(`${WARN} ${file} : nom de fichier avec espace ou parenthèse (copie de téléchargement ?), ignoré — renomme ou supprime ce fichier.`); continue; }
      const text = await readText(path.join(ASSETS, c.dir, file)), bad = invalidReason(text);
      if (bad) { warn(`${WARN} ${file} : ${bad}, ignoré.`); continue; }
      const lines = text.split(/\r?\n/), organization = lines.find(l => /^0\s+!LDRAW_ORG\s+/i.test(l)) || '';
      if (/\b(?:Subpart|Primitive)\b/i.test(organization)) continue;
      const description = lines.find(l => /^0\s+(?!Name:|Author:|!|\/\/|BFC\b)/i.test(l));
      const name = (description || '').replace(/^0\s+/, '').trim();
      if (!name) { warn(`${WARN} ${file} : description LDraw absente, ignoré.`); continue; }
      additions.push({ file, name, library: libraryOf(text), ...c.extra(text) });
    }
    additions.forEach(e => say(`${NEW} ${C.b(e.file)}  ${e.name}  ${C.dim('(' + e.library + ')')}`));
    if (!additions.length) say(`${SAME} aucune tête à ajouter.`);

    // Les entrées déjà cataloguées ne sont pas réécrites ci-dessus : or les têtes custom ajoutées par
    // une version où connectorPosition valait [0,0,0] en dur (les cuboïdes 19729p00/p01/p03-p07 et
    // 23766p01) se plaçaient de travers. On recalcule la valeur depuis le .dat et on corrige tout écart.
    const corrected = [];
    if (c.variable === 'BRICKWORLD_CUSTOM_HEADS') {
      for (const e of entries) {
        if (!inFolder.has(String(e.file).toLowerCase())) continue;
        const computed = getHeadConnectorPosition(await readText(path.join(ASSETS, c.dir, e.file)));
        if (computed && JSON.stringify(computed) !== JSON.stringify(e.connectorPosition)) {
          say(`${NEW} ${C.b(e.file)}  connectorPosition ${JSON.stringify(e.connectorPosition)} → ${JSON.stringify(computed)}`);
          e.connectorPosition = computed; corrected.push(e.file);
        }
      }
    }

    const orphans = entries.filter(e => !inFolder.has(String(e.file).toLowerCase()));
    const elsewhere = HEAD_CATALOGS.filter(o => o !== c).flatMap(o => folders[o.dir].map(f => [f.toLowerCase(), o.dir]));
    orphans.forEach(e => {
      const other = elsewhere.find(([f]) => f === String(e.file).toLowerCase());
      const where = other ? `présent dans assets/${other[1]}/, pas dans ${c.dir}/` : `absent de assets/${c.dir}/`;
      if (PRUNE) say(`${C.red('−')} ${C.b(e.file)}  retiré du catalogue ${C.dim('(' + where + ')')}`);
      else warn(`${WARN} ${e.file} : déclaré mais ${where} (garde-le avec --keep-orphans, ou relance sans pour le retirer).`);
    });
    const removed = PRUNE ? orphans : [];
    entries.filter(e => /[\s()]/.test(e.file)).forEach(e => warn(`${WARN} ${e.file} : nom suspect dans le catalogue (espace ou parenthèse).`));

    if ((additions.length || removed.length || corrected.length) && !DRY) {
      const next = [...entries.filter(e => !removed.includes(e)), ...additions].sort((a, b) => a.file.toLowerCase() < b.file.toLowerCase() ? -1 : 1);
      const eol = eolOf(source), shape = new RegExp(`^([\\s\\S]*?window\\.${c.variable}\\s*=\\s*Object\\.freeze\\()\\s*\\[[\\s\\S]*\\]\\s*(\\)\\s*;?[\\s\\S]*)$`).exec(source);
      if (!shape) warn(`${BAD} ${rel(catalogFile)} : format inattendu (attendu : window.${c.variable} = Object.freeze([...]);), fichier non modifié. À ajouter :\n${JSON.stringify(additions, null, 2)}\nÀ retirer : ${removed.map(e => e.file).join(', ') || 'rien'}`);
      else {
        await writeFile(catalogFile + '.tmp', (shape[1] + JSON.stringify(next, null, 2) + shape[2]).replace(/\r?\n/g, eol), 'utf8');
        await rename(catalogFile + '.tmp', catalogFile);
        say(`${OK} ${rel(catalogFile)} : ${additions.length} ajoutée(s), ${removed.length} retirée(s), ${corrected.length} corrigée(s) (${next.length} au total).`);
        added += additions.length; removedTotal += removed.length;
      }
    } else if (additions.length || removed.length || corrected.length) { say(C.yellow('(simulation) catalogue non modifié.')); added += additions.length; removedTotal += removed.length; }
    summary.push(`${pad(c.label, 18)} ${folders[c.dir].length} fichier(s) · ${entries.length + (DRY ? 0 : additions.length - removed.length)} au catalogue · ${additions.length ? C.green('+' + additions.length) : C.dim('+0')}${removed.length ? ' ' + C.red('−' + removed.length) : ''}${orphans.length && !PRUNE ? '  ' + C.yellow(orphans.length + ' sans fichier') : ''}`);
  }
  const std = declared.BRICKWORLD_HEADS, custom = declared.BRICKWORLD_CUSTOM_HEADS;
  if (std && custom) {
    const both = [...std].filter(f => custom.has(f));
    if (both.length) say(`\n${WARN} ${both.length} tête(s) déclarée(s) dans les DEUX catalogues (la version custom écrase la classique : tête moulée, lue dans custom_heads/) : ${both.join(', ')}`);
    summary.push(`${C.b(new Set([...std, ...custom]).size)} tête(s) distinctes dans le menu (hors têtes ajoutées par les préréglages)`);
  }
  if (summary.length) box('Bilan des catalogues de personnalisation', summary);
  return { added, removed: removedTotal };
}

// ------------------------------------------------------------------------------------------------ 2 ter. CATALOGUES DES AUTRES PARTIES DU CORPS (torses, jambes, …)
// Ces catalogues vivent dans window.BRICKWORLD_PRESET_PARTS (character-presets.js) : { torsos: [...], legs: [...], … }. Même principe que pour les têtes :
// un .dat posé dans assets/body/ ou assets/legs/ sans entrée reste invisible dans les menus. Chaque catégorie du tableau (sauf « heads », gérée plus haut)
// est synchronisée avec son dossier : ajout des .dat non listés, retrait des entrées sans fichier (--keep-orphans les garde).
// Dossier d'une catégorie : torsos → body, legs → legs, autre → champ « directory » le plus courant de ses entrées, sinon le nom de la catégorie.
// Pour ne pas défigurer le fichier, un simple ajout est inséré en fin de tableau (le reste du texte est conservé) ; seul un retrait réécrit le tableau.
const PART_DIR = { torsos: 'body', legs: 'legs', hairs: 'hairs', helmets: 'helmet', necks: 'neck' };
const PART_ACCEPT = {   // fichiers pris pour une pièce COMPLÈTE de la catégorie (le dossier contient aussi bras, mains, hanches… qui sont des sous-pièces)
  torsos: f => /^(973|76382|16360|104176|84638)/i.test(f),
  legs: f => /^(97\d|73200|41879|3678|21019|37364|3815c|99131)/i.test(f),
  hairs: f => /\.dat$/i.test(f), helmets: f => /\.dat$/i.test(f), necks: f => /\.dat$/i.test(f)
};
const PART_DESC = {   // repli quand le nom ne correspond pas à PART_ACCEPT : la description LDraw d'une pièce COMPLÈTE (les sous-pièces disent « Minifig Hips », « Minifig Left Leg »…)
  torsos: /^\W*Minifig (?:Torso|Body)\b/i,
  legs: /^\W*Minifig Hips and Legs\b/i
};
function arrayRange(source, key) {   // position de « key: [ … ] » dans BRICKWORLD_PRESET_PARTS (crochets appariés, chaînes et commentaires ignorés)
  const anchor = source.indexOf('BRICKWORLD_PRESET_PARTS');
  if (anchor < 0) return null;
  const m = new RegExp(`[\\s{,]["']?${key}["']?\\s*:\\s*\\[`).exec(source.slice(anchor));
  if (!m) return null;
  const open = anchor + m.index + m[0].length - 1;
  let depth = 0, quote = null;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '/' && source[i + 1] === '/') { i = source.indexOf('\n', i); if (i < 0) break; continue; }
    if (ch === '/' && source[i + 1] === '*') { i = source.indexOf('*/', i) + 1; if (i < 1) break; continue; }
    if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) return { open, close: i };
  }
  return null;
}
async function cmdPartCatalogs() {
  title('Catalogues de toutes les parties du personnage');
  const catalog = await loadCharacterCatalog().catch(error => { warn(`${WARN} character-presets.js illisible : ${error.message}`); return null; });
  if (!catalog) { say(`${SAME} character-presets.js absent ou illisible : rien à synchroniser.`); return { added: 0, removed: 0 }; }
  await indexAssets();
  let source = await readText(PRESETS_FILE);
  const eol = eolOf(source), PRUNE = !flag('--keep-orphans'), summary = [];
  let added = 0, removedTotal = 0, changed = false;
  for (const [key, list] of Object.entries(catalog.parts)) {
    if (key === 'heads' || !Array.isArray(list)) continue;   // les têtes standard/moulées ont leurs catalogues dédiés (cmdHeadCatalogs)
    const counts = {};
    list.forEach(e => { if (e && e.directory) counts[e.directory] = (counts[e.directory] || 0) + 1; });
    const dir = PART_DIR[key] || Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || key;
    const folder = path.join(ASSETS, dir);
    if (!(await exists(folder))) { say(`${SAME} ${key} : dossier assets/${dir}/ absent, ignoré.`); continue; }
    const accept = PART_ACCEPT[key] || (() => true);
    const files = (await readdir(folder, { withFileTypes: true })).filter(e => e.isFile() && /\.dat$/i.test(e.name)).map(e => e.name)
      .sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1);
    const entries = list.map(e => ({ ...e })), known = new Set(entries.map(e => String(e.file).toLowerCase())), inFolder = new Set(files.map(f => f.toLowerCase()));
    console.log(`\n${C.b(key)} — dossier assets/${dir}/ : ${files.length} fichier(s) .dat, ${entries.length} entrée(s) au catalogue`);

    const additions = [], ignored = [];
    for (const file of files) {
      if (known.has(file.toLowerCase())) continue;
      if (/[\s()]/.test(file)) { warn(`${WARN} ${file} : nom de fichier avec espace ou parenthèse (copie de téléchargement ?), ignoré — renomme ou supprime ce fichier.`); continue; }
      const text = await readText(path.join(folder, file)), bad = invalidReason(text);
      if (bad) { warn(`${WARN} ${file} : ${bad}, ignoré.`); continue; }
      const lines = text.split(/\r?\n/), organization = lines.find(l => /^0\s+!LDRAW_ORG\s+/i.test(l)) || '';
      if (/\b(?:Subpart|Primitive)\b/i.test(organization)) continue;
      const description = lines.find(l => /^0\s+(?!Name:|Author:|!|\/\/|BFC\b)/i.test(l));
      const name = (description || '').replace(/^0\s+/, '').trim();
      if (!name) { warn(`${WARN} ${file} : description LDraw absente, ignoré.`); continue; }
      if (!accept(file) && !(PART_DESC[key] && PART_DESC[key].test(name))) { ignored.push(file); continue; }
      const entry = { file, name, library: libraryOf(text) };
      if (entries.length && entries.every(e => e.directory)) entry.directory = dir;
      additions.push(entry);
    }
    additions.forEach(e => say(`${NEW} ${C.b(e.file)}  ${e.name}  ${C.dim('(' + e.library + ')')}`));
    if (!additions.length) say(`${SAME} aucune pièce à ajouter.`);
    if (ignored.length && VERBOSE) say(C.dim(`  ${ignored.length} fichier(s) non reconnus comme ${key} (sous-pièces ?) : ${ignored.join(', ')}`));
    else if (ignored.length) say(C.dim(`  ${ignored.length} autre(s) fichier(s) du dossier ne ressemblent pas à des ${key} complets (sous-pièces) — --verbose pour la liste.`));

    // Entrée sans fichier : orpheline seulement si le .dat n'existe ni dans son dossier ni ailleurs sous assets/.
    const orphans = entries.filter(e => {
      const f = String(e.file).toLowerCase(), own = e.directory ? path.join(ASSETS, e.directory, f) : null;
      return !inFolder.has(f) && !(own && existsSync(own)) && !localIndex.has(f);
    });
    orphans.forEach(e => {
      if (PRUNE) say(`${C.red('−')} ${C.b(e.file)}  retiré du catalogue ${C.dim('(absent de assets/)')}`);
      else warn(`${WARN} ${e.file} : déclaré mais absent de assets/ (garde-le avec --keep-orphans, ou relance sans pour le retirer).`);
    });
    const removed = PRUNE ? orphans : [];

    if ((additions.length || removed.length) && !DRY) {
      const range = arrayRange(source, key);
      if (!range) warn(`${BAD} ${key} : tableau introuvable dans ${rel(PRESETS_FILE)} (attendu : ${key}: [ … ] dans BRICKWORLD_PRESET_PARTS), fichier non modifié. À ajouter :\n${JSON.stringify(additions, null, 2)}\nÀ retirer : ${removed.map(e => e.file).join(', ') || 'rien'}`);
      else {
        let replacement;
        if (!removed.length) {   // ajout seul : on conserve tout le texte existant
          const inner = source.slice(range.open + 1, range.close), tail = /(\r?\n[ \t]*)$/.exec(inner)?.[1] || '', body = inner.slice(0, inner.length - tail.length);
          const comma = body.trim() && !/,\s*$/.test(body) ? ',' : '';
          replacement = '[' + body + comma + eol + additions.map(e => '    ' + JSON.stringify(e)).join(',' + eol) + (tail || eol + '  ') + ']';
        } else {
          const next = entries.filter(e => !removed.includes(e)).concat(additions);
          replacement = '[' + eol + next.map(e => '    ' + JSON.stringify(e)).join(',' + eol) + eol + '  ]';
        }
        source = source.slice(0, range.open) + replacement + source.slice(range.close + 1);
        changed = true;
        say(`${OK} ${key} : ${additions.length} ajoutée(s), ${removed.length} retirée(s) (${entries.length + additions.length - removed.length} au total).`);
        added += additions.length; removedTotal += removed.length;
      }
    } else if (additions.length || removed.length) { say(C.yellow('(simulation) catalogue non modifié.')); added += additions.length; removedTotal += removed.length; }
    summary.push(`${pad(key, 10)} ${files.length} fichier(s) · ${entries.length + (DRY ? 0 : additions.length - removed.length)} au catalogue · ${additions.length ? C.green('+' + additions.length) : C.dim('+0')}${removed.length ? ' ' + C.red('−' + removed.length) : ''}${orphans.length && !PRUNE ? '  ' + C.yellow(orphans.length + ' sans fichier') : ''}`);
  }
  if (changed) { await writeFile(PRESETS_FILE + '.tmp', source, 'utf8'); await rename(PRESETS_FILE + '.tmp', PRESETS_FILE); say(`\n${OK} ${rel(PRESETS_FILE)} réécrit.`); }
  if (summary.length) box('Bilan de toutes les parties du personnage', summary);
  return { added, removed: removedTotal };
}

// Les catalogues sont des scripts classiques : après une mise à jour sur disque, un navigateur
// peut conserver l'ancienne réponse. Le hash du contenu rend chaque URL immuable et force le
// rechargement uniquement lorsqu'un fichier a réellement changé.
async function refreshCatalogCacheVersions() {
  const htmlFile = path.join(ROOT, 'index.html');
  if (!(await exists(htmlFile))) return;
  let html = await readText(htmlFile), changed = false;
  const files = [
    'assets/heads/catalog.js', 'assets/custom_heads/catalog.js',
    'assets/hairs/catalog.js', 'assets/helmet/catalog.js',
    'assets/body/catalog.js', 'assets/legs/catalog.js',
    'assets/neck/catalog.js', 'assets/items/catalog.js',
    'character-presets.js', 'figure.js'
  ];
  for (const relative of files) {
    const full = path.join(ROOT, relative);
    if (!(await exists(full))) continue;
    const content = await readFile(full);
    const version = createHash('sha256').update(content).digest('hex').slice(0, 12);
    const escaped = relative.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('(<script\\b[^>]*\\bsrc="' + escaped + '(?:\\?v=[^"]*)?"[^>]*>)', 'g');
    html = html.replace(re, tag => {
      const next = tag.replace(new RegExp('("' + escaped + '(?:\\?v=[^"]*)?")'), '"' + relative + '?v=' + version + '"');
      if (next !== tag) changed = true;
      return next;
    });
  }
  if (changed && !DRY) {
    await writeFile(htmlFile + '.tmp', html, 'utf8');
    await rename(htmlFile + '.tmp', htmlFile);
    say(`${OK} index.html : versions de cache des catalogues actualisées.`);
  } else if (changed) say(`${C.yellow('(simulation)')} index.html : versions de cache à actualiser.`);
}

// Têtes + torses + jambes + cheveux + casques + accessoires : tout ce que les menus affichent.
async function cmdHeads() {
  const heads = await cmdHeadCatalogs(), parts = await cmdPartCatalogs();
  await refreshCatalogCacheVersions();
  return { added: heads.added + parts.added, removed: heads.removed + parts.removed };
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
    const result = await LDrawScan.scan(source, resolve, { holdable: true });   // + barres Ø8 tenables par la main (pince de rayon 4)
    const counts = result.connectors.reduce((a, c) => (a[c.type] = (a[c.type] || 0) + 1, a), {});
    const summary = Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' · ') || 'aucun connecteur';
    say(`${result.unknown.length ? WARN : OK} ${C.b(p.id)} — ${p.name} : ${summary}${result.unknown.length ? ` · ${result.unknown.length} référence(s) non résolue(s)` : ''}`);
    if ((VERBOSE || wanted.length) && result.bars.length) {
      const grip = LDrawScan.pickGrip(result.bars);
      result.bars.forEach(b => say(`   barre     Ø${b.radius * 2} L=${b.length} centre=[${b.center.map(v => Number(v.toFixed(2))).join(', ')}] axe=[${b.axis.map(v => Number(v.toFixed(2))).join(', ')}]${grip && grip.id === b.id ? ' ← serrée par la main' : ''}`));
    }
    if (VERBOSE || wanted.length) result.connectors.filter(c => !c.holdable).forEach(c => {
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
// torsoProblems reflète splitBodyModel/installBodyModel (figure.js) : assemblage standard (973* + 3818/3819 + 2× 3820),
// dual mould (bras 16000/16001) ou main crochet (3820 + 2531), et torse nu/monobloc (973p20, 104176p01…) dont les
// bras/mains viennent du donneur 76382. Seul un modèle sans pièce de torse extractible (bras/mains seuls) est inutilisable.
const RE_TORSO = /^973[^/\\]*\.dat$/i, RE_ARM = /^(3818|3819|16000|16001)[^/\\]*\.dat$/i, RE_HAND = /^(3820|2531)[^/\\]*\.dat$/i;
function torsoProblems(top) {
  const lower = top.map(r => r.toLowerCase());
  const arms = lower.filter(r => RE_ARM.test(r));
  const rest = lower.filter(r => !RE_ARM.test(r));
  const hands = rest.filter(r => RE_HAND.test(r));
  if (!rest.some(r => RE_TORSO.test(r)) && !arms.length && !hands.length) return [];   // pièce unique / torse nu : le modèle entier est le torse, bras et mains du donneur
  if (!rest.some(r => RE_TORSO.test(r)) && !rest.some(r => !RE_HAND.test(r))) return ['aucune pièce de torse reconnaissable'];
  return [];
}
async function cmdCheck() {
  title('Contrôle des préréglages de personnages');
  const catalog = await loadCharacterCatalog();
  if (!catalog) { say(`${SAME} character-presets.js absent : rien à contrôler.`); return null; }
  await indexAssets();
  const { parts, presets } = catalog, source = await readText(PRESETS_FILE);
  const DEFAULT_DIR = { heads: 'heads', torsos: 'body', legs: 'legs', hairs: 'hairs', helmets: 'helmet', necks: 'neck' };
  const verdict = new Map(), unavailable = new Map(), reasons = new Map();
  const locate = async (category, file, directory) => {
    const preferred = directory || DEFAULT_DIR[category];
    const directories = category === 'heads'
      ? [...new Set([preferred, 'heads', 'custom_heads'].filter(Boolean))]
      : [preferred];
    for (const dir of directories) {
      const direct = path.join(ASSETS, dir, file);
      if (await exists(direct)) return direct;
      // Résolution stricte dans le dossier du rôle : aucun homonyme d'une autre famille.
      const indexed = localIndex.get(file.toLowerCase());
      if (indexed && path.dirname(indexed).toLowerCase() === path.join(ASSETS, dir).toLowerCase()) return indexed;
    }
    return null;
  };
  const actualDirectory = async (category, file, directory) => {
    const full = await locate(category, file, directory);
    return full ? path.basename(path.dirname(full)) : (directory || DEFAULT_DIR[category] || '');
  };
  async function checkPart(category, file, directory, library) {
    const resolvedDirectory = await actualDirectory(category, file, directory);
    const key = `${category}|${resolvedDirectory.toLowerCase()}|${file.toLowerCase()}`;
    if (verdict.has(key)) return verdict.get(key);
    let v;
    const full = await locate(category, file, resolvedDirectory);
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
  const catalogByCat = Object.fromEntries(Object.keys(DEFAULT_DIR).map(cat => [cat, new Map()]));
  for (const cat of Object.keys(catalogByCat)) for (const e of parts[cat] || []) catalogByCat[cat].set(e.file.toLowerCase(), e);
  const availabilityKey = (cat, file, directory) => `${cat}|${(directory || DEFAULT_DIR[cat] || '').toLowerCase()}|${file.toLowerCase()}`;
  const judge = async (cat, file, entry) => {
    const directory = await actualDirectory(cat, file, entry?.directory || DEFAULT_DIR[cat] || '');
    const v = await checkPart(cat, file, directory, entry?.library);
    if (!v.ok) {
      const key = availabilityKey(cat, file, directory);
      unavailable.set(key, { category: cat, directory, file, reason: v.reason });
      reasons.set(key, v.reason);
    }
  };
  for (const cat of Object.keys(catalogByCat)) for (const e of catalogByCat[cat].values()) await judge(cat, e.file, e);
  for (const p of presets) for (const [field, cat] of [['head', 'heads'], ['torso', 'torsos'], ['legs', 'legs'], ['hair', 'hairs'], ['helmet', 'helmets'], ['neck', 'necks']])
    if (p[field] && !catalogByCat[cat].has(p[field].toLowerCase())) await judge(cat, p[field], null);
  const extras = [];
  for (const name of (await readdir(path.join(ASSETS, 'body')).catch(() => [])).sort()) {
    if (!/^(973|76382|16360|104176|84638)[^/\\]*\.dat$/i.test(name) || catalogByCat.torsos.has(name.toLowerCase())) continue;
    const v = await checkPart('torsos', name, 'body', null);
    if (name.toLowerCase() === '76382.dat') { if (!v.ok) say(`${WARN} 76382.dat (torse par défaut) est inutilisable : ${v.reason}`); continue; }
    if (!v.ok) {
      const key = availabilityKey('torsos', name, 'body');
      unavailable.set(key, { category: 'torsos', directory: 'body', file: name, reason: v.reason });
      reasons.set(key, v.reason);
    }
    extras.push({ name, v });
  }

  let shown = 0, hidden = 0;
  const rows = [];
  for (const p of presets) {
    const problems = [];
    if (p.disabled) problems.push(`désactivé : ${p.disabledReason || 'voir character-presets.js'}`);
    for (const field of ['head', 'torso', 'legs']) {
      if (!p[field]) { problems.push(`${field} non défini`); continue; }
      const category = field === 'head' ? 'heads' : field === 'torso' ? 'torsos' : 'legs';
      const entry = catalogByCat[category].get(p[field].toLowerCase());
      const directory = await actualDirectory(category, p[field], entry?.directory || DEFAULT_DIR[category] || '');
      const key = `${category}|${directory.toLowerCase()}|${p[field].toLowerCase()}`;
      const v = verdict.get(key);
      if (v && !v.ok) problems.push(`${field} ${p[field]} : ${v.reason}`);
    }
    const warns = [];
    for (const f of ['head', 'torso', 'legs']) {
      if (!p[f]) continue;
      const category = f === 'head' ? 'heads' : f === 'torso' ? 'torsos' : 'legs';
      const entry = catalogByCat[category].get(p[f].toLowerCase());
      const directory = await actualDirectory(category, p[f], entry?.directory || DEFAULT_DIR[category] || '');
      const warning = verdict.get(`${category}|${directory.toLowerCase()}|${p[f].toLowerCase()}`)?.warn;
      if (warning) warns.push(warning);
    }
    for (const [field, cat, label] of [['neck', 'necks', 'accessoire de cou'], ['hair', 'hairs', 'cheveux'], ['helmet', 'helmets', 'casque']]) {
      if (!p[field]) continue;
      const entry = catalogByCat[cat].get(p[field].toLowerCase());
      const directory = await actualDirectory(cat, p[field], entry?.directory || DEFAULT_DIR[cat]);
      const v = verdict.get(`${cat}|${directory.toLowerCase()}|${p[field].toLowerCase()}`);
      if (!v || !v.ok) warns.push(`${label} ${p[field]} introuvable${v?.reason ? ' : ' + v.reason : ''}`);
    }
    rows.push({ preset: p, problems, warns });
    if (problems.length) { hidden++; console.log(`${BAD} ${C.b(p.name)} ${C.dim('(' + p.subtitle + ')')} — masqué\n     ${C.red(problems.join('\n     '))}`); }
    else { shown++; if (VERBOSE || warns.length === 0) console.log(`${OK} ${p.name} ${C.dim('(' + p.subtitle + ')')}`); else console.log(`${OK} ${p.name} ${C.dim('(' + p.subtitle + ')')} ${WARN}`); if (VERBOSE) warns.forEach(w => console.log('     ' + C.yellow(w))); }
  }
  box('Bilan des personnages', [`${C.green(shown)} préréglage(s) utilisable(s)   ${hidden ? C.red(hidden) : 0} masqué(s)`,
    extras.length ? C.dim(`${extras.length} autre(s) torse(s) dans assets/body, dont ${extras.filter(e => !e.v.ok).length} masqué(s)`) : '']);
  extras.filter(e => !e.v.ok).forEach(e => console.log(`${BAD} ${e.name} — ${e.v.reason}`));

  const list = [...unavailable.values()].sort((a, b) => `${a.category}|${a.directory}|${a.file}`.localeCompare(`${b.category}|${b.directory}|${b.file}`));
  const block = `// === AUTO-DISPONIBILITÉ:DÉBUT (généré par tools/update-assets.mjs — ne pas modifier à la main) ===\nwindow.BRICKWORLD_UNAVAILABLE_PARTS=${JSON.stringify(list)};\n// === AUTO-DISPONIBILITÉ:FIN ===`;
  const re = /\/\/ === AUTO-DISPONIBILITÉ:DÉBUT[\s\S]*?\/\/ === AUTO-DISPONIBILITÉ:FIN ===/;
  if (!re.test(source)) { console.error(`\n${BAD} Bloc AUTO-DISPONIBILITÉ introuvable dans character-presets.js.`); process.exitCode = 2; }
  else if (DRY) say(`\n${C.yellow('(simulation)')} pièces inutilisables : ${list.map(v => `${v.file} [${v.category}/${v.directory}]`).join(', ') || 'aucune'}`);
  else {
    const next = source.replace(re, () => block.replace(/\n/g, eolOf(source)));
    if (next === source) say(`\n${SAME} character-presets.js déjà à jour.`);
    else { await writeFile(PRESETS_FILE + '.tmp', next, 'utf8'); await rename(PRESETS_FILE + '.tmp', PRESETS_FILE); say(`\n${OK} character-presets.js mis à jour : ${list.length} pièce(s) inutilisable(s)${list.length ? ' → ' + list.map(v => `${v.file} [${v.category}/${v.directory}]`).join(', ') : ''}`); }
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
    `<tr data-state="${problems.length ? 'bad' : 'ok'}"><td>${esc(preset.name)}</td><td>${esc(preset.category || preset.subtitle || '')}</td><td>${pill(!problems.length, problems.length ? 'masqué' : 'utilisable')}</td><td>${problems.map(x => esc(x)).join('<br>')}</td></tr>`).join('\n');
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

  // Partie tenable (option { holdable: true }) : la main est une pince de rayon 4, elle serre une barre Ø8 lue dans la structure du .dat.
  const hbar = (x, len, r = 4, name = '4-4cyli.dat') => `1 16 ${x} 0 0 0 ${len} 0 ${r} 0 0 0 0 ${r} ${name}\n`;
  const hold = text => LDrawScan.scan(text, async () => null, { holdable: true });
  r = await hold(hbar(-15, 30));
  ok(r.bars.length === 1 && near(r.bars[0].length, 30) && r.bars[0].center.join() === '0,0,0' && r.bars[0].axis.join() === '1,0,0' && r.bars[0].radius === 4,
    'barre Ø8 (4-4cyli rayon 4) : 1 barre de 30 LDU, centre à l\u2019origine, axe X');
  const barConns = r.connectors.filter(c => c.type === 'bar' && c.mid);
  ok(barConns.length === 2 && barConns.every(c => c.role === 'output' && c.holdable && c.bar === 0 && c.position.join() === '0,0,0') && barConns.map(c => c.axis.join()).sort().join('|') === '-1,0,0|1,0,0',
    'barre : 2 connecteurs « bar » (un par sens, au centre), même format que la détection par maillage');
  r = await LDrawScan.scan(hbar(-15, 30), async () => null);
  ok(r.bars.length === 0 && r.connectors.length === 0, 'sans l\u2019option holdable : le scan est inchangé (aucune barre)');
  let quarters = ''; for (let i = 0; i < 4; i++) { const t = i * Math.PI / 2, c = (Math.cos(t) * 4).toFixed(4), s = (Math.sin(t) * 4).toFixed(4); quarters += `1 16 -15 0 0 0 30 0 ${c} 0 ${-s} ${s} 0 ${c} 1-4cyli.dat\n`; }
  r = await hold(quarters);
  ok(r.bars.length === 1 && near(r.bars[0].length, 30), 'barre faite de 4 quarts de cylindre (1-4cyli) : une seule barre');
  ok((await hold(quarters.split('\n')[0] + '\n')).bars.length === 0, 'un seul quart de cylindre : pas une barre');
  ok((await hold(hbar(-15, 30, 6))).bars.length === 0, 'cylindre de rayon 6 (pion / axe) : pas une barre Ø8');
  ok((await hold(hbar(-15, 30, 4, '4-4cylo.dat'))).bars.length === 0, 'cylindre dont la face regarde vers l\u2019intérieur (alésage) : ignoré');
  ok((await hold('0 BFC INVERTNEXT\n' + hbar(-15, 30, 4, '4-4cyli.dat'))).bars.length === 0, 'cyli inversé (INVERTNEXT) : alésage, ignoré');
  ok((await hold('0 BFC INVERTNEXT\n' + hbar(-15, 30, 4, '4-4cylo.dat'))).bars.length === 1, 'cylo inversé (INVERTNEXT) : face extérieure, une barre');
  r = await hold(hbar(-20, 20) + hbar(0, 20));
  ok(r.bars.length === 1 && near(r.bars[0].length, 40), 'deux tronçons alignés bout à bout : fusionnés en une barre de 40 LDU');
  ok((await hold(hbar(-2, 4))).bars.length === 0, 'tronçon de 4 LDU (trop court pour être serré) : ignoré');
  r = await LDrawScan.scan('1 16 0 10 0 1 0 0 0 1 0 0 0 1 sub.dat\n', async ref => ref === 'sub.dat' ? hbar(-15, 30) : null, { holdable: true });
  ok(r.bars.length === 1 && r.bars[0].center.join() === '0,10,0', 'barre dans un sous-fichier : position composée avec la matrice parente');
  r = await hold('1 16 0 -5 0 4 0 0 0 20 0 0 0 4 4-4cyli.dat\n' + hbar(10, 60));
  const pick = LDrawScan.pickGrip(r.bars);
  ok(r.bars.length === 2 && !!pick && near(pick.length, 20), 'poignée (20) + fût (60) : la poignée est la barre serrée (pickGrip)');
  ok(LDrawScan.pickGrip([{ id: 0, length: 90, radius: 4 }, { id: 1, length: 100, radius: 4 }]).id === 1, 'aucune poignée de longueur usuelle : la plus longue barre est serrée');
  ok(LDrawScan.pickGrip([{ id: 0, length: 20, radius: 6 }]) === null, 'seules des barres de rayon 6 : rien à serrer');
  const holdMesh = { connectors: [
    { type: 'bar', role: 'output', position: [0, 0, 0], axis: [1, 0, 0], radius: 4, depth: 3, confidence: 1 },
    { type: 'bar', role: 'output', position: [0, 0, 0], axis: [-1, 0, 0], radius: 4, depth: 3, confidence: 1 },
    { type: 'bar', role: 'output', position: [0, 40, 0], axis: [0, 1, 0], radius: 4, depth: 3, confidence: 1 }] };
  LDrawScan.merge(holdMesh, { connectors: (await hold(hbar(-15, 30))).connectors.filter(c => c.type === 'bar'), unknown: [], studCount: 0 });
  ok(holdMesh.connectors.filter(c => c.type === 'bar' && c.fromSource).length === 4 && holdMesh.connectors.filter(c => c.type === 'bar').length === 5,
    'fusion : les barres du .dat remplacent celles du maillage sur la même droite, les autres sont conservées');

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
// ------------------------------------------------------------------------------------------------ 5b. CATÉGORIES (bannières du menu Personnage)
// Chaque préréglage appartient à une catégorie (franchise) : `category:'Star Wars'`. Le menu affiche une bannière par catégorie, avec le logo
// assets/logos/<nom>.png. Cette commande : (1) donne une catégorie aux préréglages qui n'en ont pas (déduite de leur sous-titre), (2) crée dans le
// bloc BRICKWORLD_CATEGORIES les catégories qui n'y sont pas encore, (3) repère le logo de chacune (assets/logos/), (4) signale ce qui manque.
const LOGOS_DIR = path.join(ASSETS, 'logos');
const LOGO_EXTS = ['png', 'svg', 'webp', 'jpg'];
const CATEGORIES_HEADER = '// === CATEGORIES:DÉBUT (maintenu par `update-assets categories` : ajoute les catégories manquantes, détecte les logos ; ordre et couleurs modifiables à la main) ===\n// Logos : assets/logos/<nom-de-la-catégorie>.png (ou .svg / .webp / .jpg) — ex. star-wars.png. `logo` est renseigné automatiquement dès que le fichier existe.';
const CATEGORIES_FOOTER = '// === CATEGORIES:FIN ===';
const slugify = text => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// Écritures voisines → nom officiel de la catégorie (clé : sous-titre « slugifié »). Une franchise inconnue devient une NOUVELLE catégorie telle quelle.
const CATEGORY_ALIASES = {
  'tortue-ninja': 'Tortues Ninja', 'tortues-ninja': 'Tortues Ninja', 'tmnt': 'Tortues Ninja', 'teenage-mutant-ninja-turtles': 'Tortues Ninja',
  'lego-movie': 'LEGO Movie', 'the-lego-movie': 'LEGO Movie', 'la-grande-aventure-lego': 'LEGO Movie',
  'chima': 'Chima', 'legends-of-chima': 'Chima', 'legend-of-chima': 'Chima',
  'system-space': 'Space', 'space': 'Space', 'classic-space': 'Space', 'ice-planet': 'Space', 'space-police': 'Space',
  'star-wars': 'Star Wars', 'toy-story': 'Toy Story', 'ninjago': 'Ninjago', 'minecraft': 'Minecraft'
};
const canonicalCategory = text => { const t = String(text || '').trim(); return t ? (CATEGORY_ALIASES[slugify(t)] || t) : null; };
const jsString = v => "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
const jsKey = k => /^[A-Za-z_$][\w$]*$/.test(k) ? k : jsString(k);
const jsValue = v => typeof v === 'string' ? jsString(v) : JSON.stringify(v);
const categoryLiteral = entry => '  {' + [['name'], ['logo'], ['color']].map(([k]) => k).concat(Object.keys(entry).filter(k => !['name', 'logo', 'color'].includes(k)))
  .filter(k => entry[k] !== undefined && entry[k] !== null && entry[k] !== '').map(k => `${jsKey(k)}:${jsValue(entry[k])}`).join(',') + '}';
async function findLogo(entry) {   // nom de fichier présent dans assets/logos/, ou null
  const base = slugify(entry.name), names = [];
  if (entry.logo) names.push(String(entry.logo).replace(/^.*[\\/]/, ''));
  for (const stem of new Set([base, base.replace(/-/g, '_'), base.replace(/-/g, ''), entry.name.toLowerCase()])) for (const ext of LOGO_EXTS) names.push(`${stem}.${ext}`);
  const present = new Map((await readdir(LOGOS_DIR).catch(() => [])).map(f => [f.toLowerCase(), f]));   // insensible à la casse
  for (const n of names) if (present.has(n.toLowerCase())) return present.get(n.toLowerCase());
  return null;
}
async function cmdCategories() {
  title('Catégories des personnages (bannières du menu)');
  if (!(await exists(PRESETS_FILE))) { say(`${SAME} character-presets.js absent : rien à faire.`); return null; }
  const catalog = await loadCharacterCatalog();
  let source = await readText(PRESETS_FILE);
  const eol = eolOf(source), original = source;
  const startTag = '// === PRESETS:DÉBUT ===', endTag = '// === PRESETS:FIN ===';
  const a = source.indexOf(startTag), b = source.indexOf(endTag);
  if (a < 0 || b < a) { console.error(`${BAD} Bloc PRESETS introuvable dans character-presets.js (marqueurs « ${startTag} » / « ${endTag} »).`); process.exitCode = 2; return null; }

  // 1. catégorie de chaque préréglage ; ceux qui n'en ont pas la reçoivent (écrite dans le fichier)
  let block = source.slice(a, b), filled = 0;
  const unresolved = [], perPreset = [];
  for (const p of catalog.presets) {
    let cat = canonicalCategory(p.category);
    if (!cat) {
      cat = canonicalCategory(p.subtitle);
      if (!cat) { unresolved.push(p.name); perPreset.push({ preset: p, cat: null }); continue; }
      const re = new RegExp(`\\{\\s*name\\s*:\\s*(['"])${String(p.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1\\s*,`);
      if (!re.test(block)) { warn(`${WARN} ${p.name} : ligne introuvable dans le bloc PRESETS, catégorie « ${cat} » à ajouter à la main (category:${jsString(cat)},).`); perPreset.push({ preset: p, cat }); continue; }
      block = block.replace(re, m => `${m}category:${jsString(cat)},`);
      filled++;
      say(`${NEW} ${C.b(p.name)} → ${C.cyan(cat)} ${C.dim(p.subtitle ? `(sous-titre « ${p.subtitle} »)` : '')}`);
    } else if (cat !== String(p.category).trim()) say(`${WARN} ${p.name} : category « ${p.category} » s'écrit « ${cat} » dans le catalogue (à corriger à la main si voulu).`);
    perPreset.push({ preset: p, cat });
  }
  source = source.slice(0, a) + block + source.slice(b);
  unresolved.forEach(n => say(`${WARN} ${n} : ni category ni sous-titre → affiché sous « Autres personnages ».`));

  // 2. catalogue des catégories : on garde l'existant (ordre, couleurs…), on ajoute les nouvelles
  const entries = catalog.categories.filter(c => c && typeof c.name === 'string').map(c => ({ ...c }));
  const known = new Set(entries.map(e => e.name)), used = new Map();
  for (const { cat } of perPreset) if (cat) used.set(cat, (used.get(cat) || 0) + 1);
  for (const cat of used.keys()) if (!known.has(cat)) { entries.push({ name: cat }); say(`${NEW} nouvelle catégorie ${C.b(cat)}`); }
  for (const e of entries) if (!used.has(e.name)) say(`${WARN} catégorie « ${e.name} » : aucun préréglage (conservée).`);

  // 3. logos
  if (!existsSync(LOGOS_DIR)) { if (DRY) say(`${C.yellow('(simulation)')} ${rel(LOGOS_DIR)}/ serait créé.`); else { await mkdir(LOGOS_DIR, { recursive: true }); say(`${NEW} dossier ${rel(LOGOS_DIR)}/ créé`); } }
  const missing = [];
  for (const e of entries) {
    const found = await findLogo(e);
    if (found) { if (e.logo !== found) { e.logo = found; say(`${OK} logo de « ${e.name} » : ${C.cyan(found)}`); } }
    else { if (e.logo) say(`${WARN} logo « ${e.logo} » de « ${e.name} » introuvable dans ${rel(LOGOS_DIR)}/`); delete e.logo; missing.push(e); }
  }

  // 4. écriture du bloc BRICKWORLD_CATEGORIES
  const text = `${CATEGORIES_HEADER}\nwindow.BRICKWORLD_CATEGORIES=[\n${entries.map(categoryLiteral).join(',\n')}\n];\n${CATEGORIES_FOOTER}`;
  const re = /\/\/ === CATEGORIES:DÉBUT[\s\S]*?\/\/ === CATEGORIES:FIN ===/;
  if (re.test(source)) source = source.replace(re, () => text.replace(/\n/g, eol));
  else source = source.replace(startTag, () => text.replace(/\n/g, eol) + eol + eol + startTag);
  if (source === original) say(`\n${SAME} character-presets.js déjà à jour.`);
  else if (DRY) say(`\n${C.yellow('(simulation)')} character-presets.js serait mis à jour (${filled} préréglage(s) classé(s), ${entries.length} catégorie(s)).`);
  else { await writeFile(PRESETS_FILE + '.tmp', source, 'utf8'); await rename(PRESETS_FILE + '.tmp', PRESETS_FILE); say(`\n${OK} ${rel(PRESETS_FILE)} réécrit : ${filled} préréglage(s) classé(s), ${entries.length} catégorie(s).`); }

  box('Bilan des catégories', entries.map(e => `${e.logo ? OK : WARN} ${pad(e.name, 22)} ${pad(String(used.get(e.name) || 0) + ' perso.', 10)} ${e.logo ? C.dim(rel(path.join(LOGOS_DIR, e.logo))) : C.yellow('logo manquant → ' + rel(path.join(LOGOS_DIR, slugify(e.name) + '.png')))}`));
  return { entries, missing };
}

async function cmdAll() {
  const t0 = Date.now();
  const steps = [];
  const S = { fetch: 'Pièces (personnages, monde, catalogue)', catalog: 'Catalogue de construction', heads: 'Catalogues de toutes les parties du personnage', mirror: 'Miroir LDraw', test: 'Tests du scanner', cats: 'Catégories des personnages', check: 'Contrôle des personnages', doctor: 'Diagnostic des pièces de construction', report: 'Rapport HTML' };
  ui.plan = Object.values(S).filter(n => n !== S.report || !flag('--no-report')).map(name => ({ name, state: 'wait', ms: 0 }));   // alimente le tableau de bord plein écran
  const step = async (name, fn) => {
    const start = Date.now(), item = ui.plan.find(p => p.name === name);
    if (item) { item.state = 'run'; item.t0 = start; }
    ui.stage = name; ui.prog = null;
    try { const value = await fn(); steps.push({ name, ok: true, ms: Date.now() - start }); if (item) { item.state = 'ok'; item.ms = Date.now() - start; } return value; }
    catch (error) { console.error(`\n${BAD} ${name} : ${error?.stack || error?.message || error}`); steps.push({ name, ok: false, ms: Date.now() - start }); if (item) { item.state = 'fail'; item.ms = Date.now() - start; } process.exitCode = 1; return null; }
  };
  await step(S.fetch, () => cmdFetch({ characters: true, world: true }));
  await step(S.catalog, () => cmdCatalog());
  await step(S.heads, () => cmdHeads());
  await step(S.mirror, () => cmdMirror());
  await step(S.test, () => cmdTest());
  await step(S.cats, () => cmdCategories());
  const check = await step(S.check, () => cmdCheck());
  const doctor = await step(S.doctor, async () => { memo.clear(); return cmdDoctor([]); });
  if (!flag('--no-report')) await step(S.report, () => cmdReport({ doctor, check }));
  box('Mise à jour terminée', steps.map(s => `${s.ok ? OK : BAD} ${pad(s.name, 44)} ${C.dim((s.ms / 1000).toFixed(1) + ' s')}`).concat('', C.dim(`Durée totale : ${((Date.now() - t0) / 1000).toFixed(1)} s · ${stats.requests} requête(s) réseau`)));
}


// ------------------------------------------------------------------------------------------------ interface plein écran
//  Tout est dessiné dans l'écran alternatif du terminal et s'adapte à sa taille (lignes × colonnes) : rien ne déborde,
//  rien ne défile dans ta petite fenêtre. À la fin on revient exactement où tu étais.
const out = s => process.stdout.write(s);
const SPIN = (process.platform === 'win32' && !process.env.WT_SESSION && !process.env.TERM_PROGRAM) ? ['|', '/', '-', '\\'] : ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const fmtMs = ms => ms >= 60000 ? `${Math.floor(ms / 60000)} min ${String(Math.floor(ms / 1000) % 60).padStart(2, '0')} s` : (ms / 1000).toFixed(1) + ' s';
const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const statusIcon = s => s === 'ok' ? OK : s === 'warn' ? WARN : BAD;
const hints = list => list.map(([k, l]) => C.b(k) + ' ' + C.dim(l)).join(C.dim(' · '));

let screenOn = false, waiter = null, needClear = false;
const queue = [];
function onKey(str, key = {}) {
  const k = { str: str || '', name: key.name, ctrl: !!key.ctrl, meta: !!key.meta, shift: !!key.shift };
  if (k.ctrl && k.name === 'c') { leaveScreen(); process.exit(130); }
  if (waiter) { const w = waiter; waiter = null; w(k); } else queue.push(k);
}
const onResize = () => { needClear = true; onKey('', { name: 'resize' }); };
const nextKey = () => queue.length ? Promise.resolve(queue.shift()) : new Promise(r => { waiter = r; });
function enterScreen() {
  if (screenOn) return;
  screenOn = true;
  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.on('keypress', onKey);
  process.stdout.on('resize', onResize);
  out('\x1b[?1049h\x1b[2J\x1b[?25l');
}
function leaveScreen() {
  if (!screenOn) return;
  screenOn = false;
  process.stdout.off('resize', onResize); process.stdin.off('keypress', onKey);
  try { process.stdin.setRawMode(false); } catch {}
  process.stdin.pause();
  out('\x1b[?25h\x1b[?1049l');
}
process.on('exit', leaveScreen);
process.on('SIGTERM', () => { leaveScreen(); process.exit(143); });

function draw(lines) {
  out('\x1b[?25l' + (needClear ? '\x1b[2J' : '') + lines.map((l, i) => `\x1b[${i + 1};1H${l}\x1b[K`).join(''));
  needClear = false;
}
// Cadre plein écran : titre en haut, corps (coupé proprement à la largeur), barre de défilement, aide en bas.
function frame({ title: ttl = '', right = '', body = [], footer = '', scroll = null }) {
  const W = termW(), H = termH(), iw = W - 4, B = H - 2, tone = C.cyan;
  const rightS = right ? ' ' + right + ' ' : '';
  const left = ' ' + clip(ttl, Math.max(4, W - 8 - vlen(rightS))) + ' ';
  const L = [tone('╭─') + C.b(left) + tone('─'.repeat(Math.max(0, W - 4 - vlen(left) - vlen(rightS)))) + rightS + tone('─╮')];
  let t0 = -1, t1 = -1;
  if (scroll && scroll.total > B) { const th = Math.max(1, Math.round(B * B / scroll.total)); t0 = Math.round(scroll.top / Math.max(1, scroll.total - B) * (B - th)); t1 = t0 + th; }
  const track = scroll && scroll.total > B ? C.dim('│') : tone('│');
  for (let i = 0; i < B; i++) L.push(tone('│') + ' ' + padTo(clip(body[i] ?? '', iw), iw) + ' ' + (i >= t0 && i < t1 ? C.cyan('┃') : track));
  const f = footer ? ' ' + clip(footer, W - 6) + ' ' : '';
  L.push(tone('╰─') + f + tone('─'.repeat(Math.max(0, W - 4 - vlen(f)))) + tone('─╯'));
  return L;
}
const tooSmall = () => termW() < 44 || termH() < 9;
function drawTooSmall() { draw(['', ' ' + C.yellow('Terminal trop petit'), ' ' + C.dim(`${termW()}×${termH()} — agrandis-le (min. 44×9)`)]); }

// --- exécution d'une commande avec tableau de bord en direct ---
function renderRunning(job) {
  if (tooSmall()) return drawTooSmall();
  const W = termW(), H = termH(), iw = W - 4, now = Date.now(), spin = SPIN[Math.floor(now / 80) % SPIN.length];
  const body = [`${C.cyan(spin)} ${C.b(ui.stage || job.label)}`];
  const p = ui.prog, barW = Math.max(10, Math.min(50, iw - 40));
  if (p) {
    const ratio = p.total ? p.done / p.total : 1, el = now - p.t0, rate = el > 800 ? p.done / (el / 1000) : 0;
    const eta = rate > 0 && p.total > p.done ? ` · reste ${clock((p.total - p.done) / rate * 1000)}` : '';
    body.push(`${smoothBar(ratio, barW)} ${C.b(String(Math.round(ratio * 100)).padStart(3) + '%')} ${C.dim(`${p.done}/${p.total}${rate ? ` · ${rate.toFixed(1)}/s` : ''}${eta}`)}`);
    body.push(C.dim('  ' + p.label));
  } else { body.push(`${sweep(barW, now)} ${C.dim('en cours…')}`); body.push(''); }
  body.push(`${OK} ${ui.ok}   ${WARN} ${ui.warn}   ${BAD} ${ui.bad}   ${C.dim(`· ${ui.lines.length} ligne(s) · ${stats.requests} requête(s) réseau`)}`);
  if (ui.plan) {
    if (H >= 24 && ui.plan.length + 9 <= H - 2) {
      body.push(C.dim('─ étapes ' + '─'.repeat(Math.max(0, iw - 9))));
      for (const s of ui.plan) {
        const icon = s.state === 'ok' ? OK : s.state === 'fail' ? BAD : s.state === 'run' ? C.cyan(spin) : C.dim('·');
        const time = s.state === 'run' ? fmtMs(now - s.t0) : s.state === 'wait' ? '' : fmtMs(s.ms);
        const name = clip(s.name, iw - 12);
        body.push(`${icon} ${padTo(s.state === 'wait' ? C.dim(name) : s.state === 'run' ? C.b(name) : name, iw - 12)} ${C.dim(time.padStart(9))}`);
      }
    } else {
      const done = ui.plan.filter(s => s.state === 'ok' || s.state === 'fail').length;
      body.push(C.dim(`étape ${Math.min(done + 1, ui.plan.length)}/${ui.plan.length}`));
    }
  }
  const room = H - 2 - body.length - 1;
  if (room >= 2) {
    body.push(C.dim('─ journal ' + '─'.repeat(Math.max(0, iw - 10))));
    const tail = [];
    for (let i = ui.lines.length - 1; i >= 0 && tail.length < room; i--) if (strip(ui.lines[i]).trim()) tail.unshift(ui.lines[i]);
    body.push(...tail);
  }
  draw(frame({ title: `LDraw tool · ${job.label}`, right: `${C.cyan(spin)} ${clock(now - job.t0)}`, body, footer: hints([['Ctrl+C', 'interrompre']]) + (DRY ? '  ' + C.yellow('[simulation]') : '') }));
}
async function runCaptured(label, fn) {
  Object.assign(ui, { lines: [], ok: 0, warn: 0, bad: 0, prog: null, stage: '', plan: null });
  queue.length = 0;
  const job = { label, t0: Date.now() };
  process.exitCode = 0;
  capture(true);
  const timer = setInterval(() => renderRunning(job), 80);
  renderRunning(job);
  let error = null;
  try { await fn(); } catch (e) { error = e; pushLines(`${BAD} ${e?.stack || e?.message || e}`); }
  clearInterval(timer); capture(false);
  const code = Number(process.exitCode) || 0;
  return { label, ms: Date.now() - job.t0, code, status: error || code ? 'fail' : ui.bad || ui.warn ? 'warn' : 'ok', ok: ui.ok, warn: ui.warn, bad: ui.bad, lines: ui.lines };
}

// --- lecteur de résultats : défilement, filtre, recherche, césure ---
function pagerRows(run, view, bodyW) {
  const rows = [], q = view.query.toLowerCase();
  let attach = false;
  for (const raw of run.lines) {
    const s = strip(raw), blank = !s.trim(), head = s.startsWith('╔'), boxy = /^[│╭├╰]/.test(s);
    if (view.filter) {
      const bad = s.includes('✗'), hit = view.filter === 2 ? bad : bad || s.includes('⚠');
      if (hit) attach = true;
      else if (attach && !blank && /^\s{3,}\S/.test(s) && !/[✓+=~→]/.test(s.trim()[0])) { /* suite d'une ligne à problème */ }
      else { attach = false; if (!head) continue; }
    }
    if (blank && view.compact) continue;
    if (head && view.filter && rows.length && rows[rows.length - 1].head) rows.pop();
    const hit = !!q && s.toLowerCase().includes(q);
    const parts = view.wrap && !boxy && !head ? wrapAnsi(raw, bodyW) : [raw];
    parts.forEach((t, i) => rows.push({ t, hit: hit && i === 0, head: head && i === 0 }));
  }
  return rows;
}
async function pager(run) {
  const view = { top: Infinity, x: 0, wrap: true, compact: true, filter: 0, query: '', cur: -1, input: null, toast: '' };
  const FILTERS = ['', ' · filtre ⚠ ✗', ' · filtre ✗'];
  let rows = [], sig = '';
  queue.length = 0;
  for (;;) {
    if (tooSmall()) { drawTooSmall(); const k = await nextKey(); if (k.name === 'q' || k.str === 'q') return; continue; }
    const W = termW(), H = termH(), bodyW = W - 5, B = H - 2;
    const key = [W, view.wrap, view.compact, view.filter, view.query].join('|');
    if (key !== sig) { sig = key; rows = pagerRows(run, view, bodyW); }
    const maxTop = Math.max(0, rows.length - B);
    view.top = Math.min(Math.max(0, view.top), maxTop);
    const hits = [], heads = [];
    rows.forEach((r, i) => { if (r.hit) hits.push(i); if (r.head) heads.push(i); });
    const body = rows.slice(view.top, view.top + B).map((r, i) => {
      const gut = r.hit ? (view.top + i === view.cur ? C.yellow('▌') : C.dim('▌')) : ' ';
      return gut + (view.wrap ? r.t : sliceAnsi(r.t, view.x, bodyW));
    });
    const pos = `${rows.length ? view.top + 1 : 0}-${Math.min(rows.length, view.top + B)}/${rows.length}`;
    const footer = view.input !== null ? `${C.b('/')} ${view.input}${C.cyan('▏')}   ${C.dim('⏎ valider · Échap annuler')}`
      : view.toast ? view.toast
      : C.dim(pos) + C.dim(' · ') + hints([['↑↓', 'défiler'], ...(view.wrap ? [] : [['←→', 'côté']]), ['f', 'filtre'], ['/', 'chercher'], ['w', 'césure'], ['s', 'sauver'], ['q', 'retour']]);
    draw(frame({
      title: `${statusIcon(run.status)} ${run.label}${FILTERS[view.filter]}`,
      right: `${OK} ${run.ok}  ${WARN} ${run.warn}  ${BAD} ${run.bad} ${C.dim('· ' + fmtMs(run.ms))}`,
      body, footer, scroll: { top: view.top, total: rows.length }
    }));
    const k = await nextKey();
    view.toast = '';
    if (k.name === 'resize') continue;
    const jump = dir => {
      if (!hits.length) { view.toast = C.yellow('aucun résultat'); return; }
      view.cur = dir > 0 ? (hits.find(x => x > view.cur) ?? hits[0]) : ([...hits].reverse().find(x => x < view.cur) ?? hits[hits.length - 1]);
      view.top = Math.max(0, view.cur - Math.floor(B / 3));
    };
    if (view.input !== null) {
      if (k.name === 'return') {
        view.query = view.input; view.input = null; view.cur = -1;
        sig = ''; rows = pagerRows(run, view, bodyW);
        const h = []; rows.forEach((r, i) => { if (r.hit) h.push(i); });
        if (!view.query) continue;
        if (!h.length) { view.toast = C.yellow('aucun résultat pour « ' + view.query + ' »'); continue; }
        view.cur = h.find(i => i >= view.top) ?? h[0]; view.top = Math.max(0, view.cur - Math.floor(B / 3));
      } else if (k.name === 'escape') view.input = null;
      else if (k.name === 'backspace') view.input = view.input.slice(0, -1);
      else if (k.ctrl && k.name === 'u') view.input = '';
      else if (!k.ctrl && !k.meta && [...k.str].length === 1 && k.str >= ' ' && k.str !== '\x7f') view.input += k.str;
      continue;
    }
    if (k.name === 'up' || k.str === 'k') view.top--;
    else if (k.name === 'down' || k.str === 'j') view.top++;
    else if (k.name === 'pageup') view.top -= B - 1;
    else if (k.name === 'pagedown' || k.name === 'space') view.top += B - 1;
    else if (k.name === 'home' || k.str === 'g') view.top = 0;
    else if (k.name === 'end' || k.str === 'G') view.top = Infinity;
    else if (k.name === 'left' && !view.wrap) view.x = Math.max(0, view.x - 8);
    else if (k.name === 'right' && !view.wrap) view.x += 8;
    else if (k.str === 'f') { view.filter = (view.filter + 1) % 3; view.top = 0; view.cur = -1; }
    else if (k.str === 'w') { view.wrap = !view.wrap; view.x = 0; }
    else if (k.str === 'b') view.compact = !view.compact;
    else if (k.str === '/') view.input = '';
    else if (k.str === 'n') jump(1);
    else if (k.str === 'N') jump(-1);
    else if (k.str === '[') { const t = [...heads].reverse().find(i => i < view.top); if (t !== undefined) view.top = t; }
    else if (k.str === ']') { const t = heads.find(i => i > view.top); if (t !== undefined) view.top = t; }
    else if (k.str === 's') {
      try { const f = path.join(ROOT, 'ldraw-last-run.log'); await writeFile(f, run.lines.map(strip).join('\n') + '\n', 'utf8'); view.toast = `${OK} journal enregistré : ${rel(f)}`; }
      catch (e) { view.toast = `${BAD} ${e.message}`; }
    }
    else if (k.str === 'q' || k.name === 'escape' || k.name === 'return') return;
  }
}

// --- saisie d'une ligne (identifiants de pièces…) ---
async function askLine(question) {
  let text = '';
  queue.length = 0;
  for (;;) {
    draw(frame({ title: 'LDraw tool', body: ['', ' ' + C.b(question), '', ` ${C.cyan('›')} ${text}${C.cyan('▏')}`], footer: hints([['⏎', 'valider'], ['Échap', 'annuler']]) }));
    const k = await nextKey();
    if (k.name === 'resize') continue;
    if (k.name === 'return') return text;
    if (k.name === 'escape') return null;
    if (k.name === 'backspace') text = text.slice(0, -1);
    else if (k.ctrl && k.name === 'u') text = '';
    else if (!k.ctrl && !k.meta && [...k.str].length === 1 && k.str >= ' ' && k.str !== '\x7f') text += k.str;
  }
}

// --- menu ---
function help() {
  console.log(`
${C.b(SELF)} — outil unique pour les assets LDraw

  ${C.cyan('all')}                 tout : pièces, catalogue, sous-pièces, contrôle, diagnostic, rapport
  ${C.cyan('fetch')} [ids…]        télécharge les pièces (--characters / --world / --dir <dossier|auto> / --elements / --list <fichier>)
  ${C.cyan('catalog')}             ajoute à catalog.json les .dat pas encore listés
  ${C.cyan('heads')}               synchronise les catalogues de têtes, têtes moulées, cheveux, casques et accessoires de cou, puis les torses et jambes avec leurs dossiers (ajoute les .dat non listés, retire les entrées sans fichier ; --keep-orphans)
  ${C.cyan('mirror')}              copie sous-pièces et primitives dans assets/ldraw/
  ${C.cyan('categories')}          range les personnages par catégorie (bannières) : classe les préréglages, crée les catégories manquantes, repère les logos dans assets/logos/
  ${C.cyan('check')}               contrôle les personnages et masque les préréglages inutilisables
  ${C.cyan('doctor')} [id…]        diagnostic des pièces de construction (arbre des dépendances)
  ${C.cyan('scan')} [id…]          calcule les connecteurs depuis les primitives LDraw
  ${C.cyan('test')} [--online]     tests du scanner et de connectors.js (miroir GitHub avec --online)
  ${C.cyan('report')}              écrit ldraw-report.html

Options : --force  --dry-run  --strict  --verbose  --no-color  --root <dossier>  --no-report
          --plain  (désactive l'interface plein écran : sortie classique, sans défilement interactif)
`);
}
function menuEntries() {
  const ids = a => a.split(/\s+/).filter(Boolean);
  return [
    { label: 'Tout mettre à jour (recommandé)', cli: 'all', desc: 'Enchaîne toutes les étapes : pièces, catalogue de construction, catalogues de personnage, miroir LDraw, tests, catégories, contrôle, diagnostic et rapport HTML.', run: () => cmdAll() },
    { label: 'Télécharger les pièces manquantes', cli: 'fetch', desc: 'Télécharge depuis library.ldraw.org les pièces absentes (personnages + monde + catalogue de construction). Les pièces déjà présentes sont ignorées ; l\'option force retélécharge tout.', run: () => cmdFetch({ characters: true, world: true }) },
    { label: 'Synchroniser le catalogue de construction', cli: 'catalog', desc: 'Ajoute à assets/tiles/catalog.json les fichiers .dat qui ne sont pas encore listés.', run: () => cmdCatalog() },
    { label: 'Synchroniser les catalogues de personnage', cli: 'heads', desc: 'Aligne têtes, cheveux, casques, torses, jambes… sur leurs dossiers : ajoute les .dat non listés et retire les entrées sans fichier.', run: () => cmdHeads() },
    { label: 'Copier sous-pièces et primitives LDraw', cli: 'mirror', desc: 'Copie dans assets/ldraw/ toutes les sous-pièces, primitives et le LDConfig nécessaires aux pièces présentes.', run: () => cmdMirror() },
    { label: 'Ranger les personnages par catégorie', cli: 'categories', desc: 'Classe les préréglages, crée les catégories manquantes (bannières) et repère les logos dans assets/logos/.', run: () => cmdCategories() },
    { label: 'Contrôler les personnages', cli: 'check', desc: 'Vérifie chaque préréglage de personnage et masque ceux qui sont inutilisables.', run: () => cmdCheck() },
    { label: 'Diagnostiquer toutes les pièces', cli: 'doctor', desc: 'Parcourt l\'arbre des dépendances de toutes les pièces de construction et signale les fichiers manquants ou invalides.', run: () => cmdDoctor([]) },
    { label: 'Diagnostiquer UNE pièce', cli: 'doctor <id>', ask: 'Identifiant de la pièce (ex. 11609)', desc: 'Arbre détaillé d\'une seule pièce : on voit quel fichier profond manque.', run: a => cmdDoctor(ids(a).slice(0, 1)) },
    { label: 'Ajouter des pièces par leur numéro', cli: 'fetch <ids…>', ask: 'Numéros séparés par des espaces (ex. 3070b 2412b)', desc: 'Télécharge les pièces indiquées dans assets/tiles/, puis met à jour le catalogue et le miroir.', run: async a => { await cmdFetch({ extra: ids(a), characters: false }); await cmdCatalog(); await cmdMirror(); } },
    { label: 'Lancer les tests du scanner', cli: 'test', desc: 'Tests du scanner de structure et de connectors.js (aucun réseau sans l\'option --online).', run: () => cmdTest() },
    { label: 'Générer le rapport HTML', cli: 'report', desc: 'Écrit ldraw-report.html : vue d\'ensemble à ouvrir dans le navigateur.', run: () => cmdReport() },
    { label: 'Quitter', cli: '', quit: true, desc: 'Ferme l\'outil.' }
  ];
}
async function tuiMenu(entries) {
  enterScreen();
  const results = new Map(), history = [];
  let sel = 0, top = 0, numBuf = '', numAt = 0;
  const flagOn = v => v ? C.yellow('ON ') : C.dim('off');
  for (;;) {
    if (tooSmall()) { drawTooSmall(); const k = await nextKey(); if (k.str === 'q') break; continue; }
    const W = termW(), H = termH(), iw = W - 4, B = H - 2, wide = W >= 100;
    const head = [C.dim('projet : ') + ROOT, `${C.b('d')} simulation ${flagOn(DRY)}  ${C.b('f')} force ${flagOn(FORCE)}  ${C.b('s')} strict ${flagOn(STRICT)}  ${C.b('v')} détails ${flagOn(VERBOSE)}`, C.dim('─'.repeat(iw))];
    const narrowDesc = !wide && H >= 22;
    const room = Math.max(3, B - head.length - (narrowDesc ? 4 : 0));
    const lw = wide ? Math.min(56, Math.floor(iw * 0.52)) : iw;
    if (sel < top) top = sel;
    if (sel >= top + room) top = sel - room + 1;
    top = Math.max(0, Math.min(top, Math.max(0, entries.length - room)));
    const left = [];
    for (let i = top; i < Math.min(entries.length, top + room); i++) {
      const e = entries[i], r = results.get(e.label), badge = r ? `${statusIcon(r.status)} ${fmtMs(r.ms)}` : '';
      const base = `${i === sel ? '▸' : ' '} ${C.cyan(String(i + 1).padStart(2))}  ${e.label}`, w = lw - (badge ? vlen(badge) + 2 : 0);
      const row = padTo(clip(base, w), w) + (badge ? ' ' + badge + ' ' : '');
      left.push(i === sel ? C.sel(padTo(strip(row), lw)) : row);
    }
    const e = entries[sel], r = results.get(e.label);
    const body = [...head];
    if (wide) {
      const rw = iw - lw - 3, side = [C.b(e.label), '', ...wrapAnsi(e.desc, rw, 0)];
      if (e.cli) side.push('', C.dim('Équivalent') + '  ' + C.cyan(`node ${SELF} ${e.cli}`));
      if (r) side.push('', C.dim('Dernier lancement'), `${statusIcon(r.status)} ${r.status === 'ok' ? 'OK' : r.status === 'warn' ? 'avertissements' : 'échec'} · ${fmtMs(r.ms)}`, `${OK} ${r.ok}  ${WARN} ${r.warn}  ${BAD} ${r.bad}`);
      if (history.length) { side.push('', C.dim('─ historique de la session ─')); history.slice(-4).reverse().forEach(h => side.push(`${statusIcon(h.status)} ${clip(h.label, rw - 12)} ${C.dim(fmtMs(h.ms))}`)); }
      for (let i = 0; i < room; i++) body.push(padTo(left[i] ?? '', lw) + C.dim(' │ ') + (side[i] ?? ''));
    } else {
      left.forEach(l => body.push(l));
      for (let i = left.length; i < room; i++) body.push('');
      if (narrowDesc) { body.push(C.dim('─'.repeat(iw))); wrapAnsi(e.desc, iw, 0).slice(0, 3).forEach(l => body.push(l)); }
    }
    draw(frame({
      title: 'LDraw tool', right: DRY ? C.yellow('simulation') : '', body,
      scroll: { top, total: entries.length > room ? entries.length : 0 },
      footer: numBuf ? `${C.b('n° ' + numBuf)} ${C.dim('· ⏎ lancer')}` : hints([['↑↓', 'choisir'], ['n°', 'sélection'], ['⏎', 'lancer'], ['d f s v', 'options'], ['q', 'quitter']])
    }));
    const k = await nextKey();
    if (k.name === 'resize') continue;
    const now = Date.now();
    if (/^[0-9]$/.test(k.str) && !k.ctrl && !k.meta) {   // « 1 » puis Entrée, ou « 1 », « 2 » pour le n° 12
      if (now - numAt > 1000) numBuf = '';
      numAt = now;
      let nb = numBuf + k.str;
      if (!(Number(nb) >= 1 && Number(nb) <= entries.length)) nb = k.str;
      if (Number(nb) >= 1 && Number(nb) <= entries.length) { numBuf = nb; sel = Number(nb) - 1; }
      continue;
    }
    numBuf = '';
    if (k.name === 'up' || k.str === 'k') sel = (sel - 1 + entries.length) % entries.length;
    else if (k.name === 'down' || k.str === 'j') sel = (sel + 1) % entries.length;
    else if (k.name === 'home') sel = 0;
    else if (k.name === 'end') sel = entries.length - 1;
    else if (k.name === 'pageup') sel = Math.max(0, sel - room);
    else if (k.name === 'pagedown') sel = Math.min(entries.length - 1, sel + room);
    else if (k.str === 'd') DRY = !DRY;
    else if (k.str === 'f') FORCE = !FORCE;
    else if (k.str === 's') STRICT = !STRICT;
    else if (k.str === 'v') VERBOSE = !VERBOSE;
    else if (k.str === 'q' || k.name === 'escape') break;
    else if (k.name === 'return' || k.name === 'right' || k.name === 'space') {
      if (e.quit) break;
      let answer;
      if (e.ask) { answer = await askLine(e.ask); if (answer == null || !answer.trim()) continue; answer = answer.trim(); }
      memo.clear();
      const run = await runCaptured(e.label, () => e.run(answer));
      process.exitCode = 0;
      results.set(e.label, run); history.push(run);
      await pager(run);
    }
  }
  leaveScreen();
}
async function menuPlain(entries) {   // ancien menu texte (--plain)
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  for (;;) {
    console.log('\n' + C.b(C.cyan('╔══ LDraw tool ══════════════════════════════════════════')));
    console.log(C.dim(`   projet : ${ROOT}${DRY ? '   [simulation]' : ''}${FORCE ? '   [force]' : ''}`));
    entries.forEach((e, i) => console.log(`   ${C.cyan(String(i + 1).padStart(2))}  ${e.label}`));
    const answer = (await rl.question('\n  Ton choix : ')).trim();
    const e = entries[Number(answer) - 1];
    if (!answer || !e || e.quit) break;
    let arg;
    if (e.ask) { arg = (await rl.question(`  ${e.ask} : `)).trim(); if (!arg) continue; }
    memo.clear();
    try { await e.run(arg); } catch (error) { console.error(`\n${BAD} ${error?.message || error}`); }
  }
  rl.close();
}
// Commande donnée en ligne de commande : même tableau de bord, puis lecteur si la sortie dépasse l'écran.
async function runCli(label, fn) {
  enterScreen();
  const run = await runCaptured(label, fn);
  const fits = run.lines.length <= termH() - 3;
  if (!fits) await pager(run);
  leaveScreen();
  if (fits) run.lines.forEach(l => nativeLog(l));
  else {
    const lastBox = run.lines.map(strip).map(l => l.startsWith('╭')).lastIndexOf(true);
    if (lastBox >= 0 && run.lines.length - lastBox <= 22) run.lines.slice(lastBox).forEach(l => nativeLog(l));
  }
  nativeLog(`\n${statusIcon(run.status)} ${C.b(label)} — ${fmtMs(run.ms)}   ${OK} ${run.ok}  ${WARN} ${run.warn}  ${BAD} ${run.bad}`);
}

// ------------------------------------------------------------------------------------------------ point d'entrée
async function dispatch() {
  switch (COMMAND) {
    case 'all': return cmdAll();
    case 'fetch': return cmdFetch({ characters: flag('--characters'), world: !flag('--characters'), extra: await fetchIds() });
    case 'catalog': return cmdCatalog();
    case 'heads': return cmdHeads();
    case 'mirror': return cmdMirror();
    case 'check': return cmdCheck();
    case 'categories': return cmdCategories();
    case 'doctor': return cmdDoctor(positional);
    case 'scan': return cmdScan(positional);
    case 'test': return cmdTest();
    case 'report': return cmdReport();
  }
}
async function main() {
  if (!existsSync(ASSETS) && COMMAND !== 'help') { console.error(`${BAD} Dossier assets/ introuvable dans ${ROOT} (utilise --root <dossier du projet>).`); process.exit(2); }
  if (COMMAND === 'help') return help();
  if (COMMAND) return FULLSCREEN ? runCli([COMMAND, ...positional].join(' '), dispatch) : dispatch();
  if (flag('--help', '-h')) return help();
  if (positional.length) { console.error(`${BAD} Commande inconnue : ${positional[0]}`); help(); process.exitCode = 2; return; }
  if (!process.stdin.isTTY) return help();
  return FULLSCREEN ? tuiMenu(menuEntries()) : menuPlain(menuEntries());
}
main().catch(error => { leaveScreen(); capture(false); endProgress(); console.error(`\n${BAD} ${error?.stack || error?.message || error}`); process.exitCode = 1; });
