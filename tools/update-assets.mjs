#!/usr/bin/env node
// tools/update-assets.mjs
// Workflow unique :
//   node tools/update-assets.mjs
//   node tools/update-assets.mjs --force
//   node tools/update-assets.mjs --catalogs-only
//   node tools/update-assets.mjs --analyze
//   node tools/update-assets.mjs --write-connectors
//
// Node 18+. Pour --analyze / --write-connectors :
//   npm install three@0.128.0 --no-save

import {
  access, mkdir, readFile, readdir, writeFile
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..'
);
const ASSETS = path.join(ROOT, 'assets');
const LDrawOut = path.join(ASSETS, 'ldraw');
const LDrawBase = (
  process.env.LDRAW_BASE ||
  'https://library.ldraw.org/library/'
).replace(/\/?$/, '/');

const args = new Set(process.argv.slice(2));
const allowed = new Set([
  '--force',
  '--catalogs-only',
  '--analyze',
  '--write-connectors'
]);

for (const arg of args) {
  if (!allowed.has(arg)) {
    console.error(`Option inconnue : ${arg}`);
    console.error(
      'Utilisation : node tools/update-assets.mjs ' +
      '[--force] [--catalogs-only] [--analyze] [--write-connectors]'
    );
    process.exit(2);
  }
}

if (
  args.has('--catalogs-only') &&
  (args.has('--force') ||
   args.has('--analyze') ||
   args.has('--write-connectors'))
) {
  console.error(
    '--catalogs-only ne peut pas être combiné avec les autres options.'
  );
  process.exit(2);
}

if (args.has('--write-connectors')) {
  args.add('--analyze');
}

const FORCE = args.has('--force');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const exists = file => access(file).then(() => true, () => false);

// --------------------------------------------------------------------------
// Exécution des scripts spécialisés
// --------------------------------------------------------------------------

function runScript(relative, extra = []) {
  const file = path.join(ROOT, relative);

  console.log(
    `\n> node ${path.relative(ROOT, file).replace(/\\/g, '/')}` +
    (extra.length ? ' ' + extra.join(' ') : '')
  );

  const result = spawnSync(
    process.execPath,
    [file, ...extra],
    {
      cwd: ROOT,
      stdio: 'inherit'
    }
  );

  if (result.error) throw result.error;

  if (result.status !== 0) {
    throw new Error(
      `${relative} a échoué (` +
      (result.status === null
        ? 'arrêt par signal'
        : 'code ' + result.status) +
      ').'
    );
  }
}

// --------------------------------------------------------------------------
// Génération des catalogues et téléchargement des pièces du monde
// --------------------------------------------------------------------------

async function generateCatalogsAndFetchWorldParts() {
  runScript(
    path.join('scripts', 'generate-head-catalog.js')
  );

  runScript(
    path.join('tools', 'fetch-parts.mjs'),
    FORCE ? ['--force'] : []
  );
}

// --------------------------------------------------------------------------
// Ajout automatique des pièces constructibles
// --------------------------------------------------------------------------

function categoryFor(name) {
  if (/\bBrick\b/i.test(name)) return 'Briques';
  if (/\bPlate\b/i.test(name)) return 'Plaques';
  if (/\bTile\b/i.test(name)) return 'Tuiles';

  if (
    /\b(?:Bracket|Support|Holder)\b/i.test(name)
  ) {
    return 'Supports et équerres';
  }

  return 'Pièces spéciales';
}

async function addNewBuildParts() {
  const directory = path.join(ASSETS, 'tiles');
  const catalogPath = path.join(directory, 'catalog.json');

  const catalog = JSON.parse(
    await readFile(catalogPath, 'utf8')
  );

  if (!catalog || !Array.isArray(catalog.parts)) {
    throw new Error(
      'assets/tiles/catalog.json doit contenir un tableau « parts ».'
    );
  }

  const knownFiles = new Set(
    catalog.parts
      .filter(part => part && typeof part.file === 'string')
      .map(part => part.file.toLowerCase())
  );

  const knownIds = new Set(
    catalog.parts
      .filter(part => part && part.id != null)
      .map(part => String(part.id).toLowerCase())
  );

  const entries = (
    await readdir(directory, { withFileTypes: true })
  )
    .filter(entry =>
      entry.isFile() && /\.dat$/i.test(entry.name)
    )
    .map(entry => entry.name)
    .sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' })
    );

  const additions = [];

  for (const file of entries) {
    if (knownFiles.has(file.toLowerCase())) continue;

    const contents = await readFile(
      path.join(directory, file),
      'utf8'
    );

    const lines = contents.split(/\r?\n/);

    const organization =
      lines.find(line =>
        /^0\s+!LDRAW_ORG\s+/i.test(line)
      ) || '';

    if (/\b(?:Subpart|Primitive)\b/i.test(organization)) {
      continue;
    }

    const description = lines.find(line =>
      /^0\s+(?!Name:|Author:|!|\/\/)/i.test(line)
    );

    if (!description) {
      throw new Error(
        `Description LDraw absente dans assets/tiles/${file}.`
      );
    }

    const id = path.parse(file).name;

    const name = description
      .replace(/^0\s+/, '')
      .replace(/^=\s*/, '')
      .trim();

    if (!/^[a-z0-9][a-z0-9_.-]{0,39}$/i.test(id)) {
      throw new Error(
        `Identifiant invalide dérivé de ${file}.`
      );
    }

    if (knownIds.has(id.toLowerCase())) {
      throw new Error(
        `Identifiant « ${id} » déjà utilisé.`
      );
    }

    if (!name || name.length > 100) {
      throw new Error(
        `Nom LDraw absent ou trop long : ${file}.`
      );
    }

    additions.push({
      id,
      name,
      category: categoryFor(name),
      file,
      library: /\bUnofficial(?:_|$)/i.test(organization)
        ? 'unofficial'
        : 'official'
    });

    knownFiles.add(file.toLowerCase());
    knownIds.add(id.toLowerCase());
  }

  if (!additions.length) {
    console.log(
      '\nPièces constructibles : aucune nouvelle entrée.'
    );
    return;
  }

  catalog.parts.push(...additions);

  await writeFile(
    catalogPath,
    JSON.stringify(catalog, null, 2) + '\n',
    'utf8'
  );

  console.log(
    `\n${additions.length} nouvelle(s) pièce(s) ajoutée(s) : ` +
    additions.map(part => part.file).join(', ')
  );
}

// --------------------------------------------------------------------------
// Lecture des dépendances LDraw
// --------------------------------------------------------------------------

function references(text) {
  const refs = new Set();

  for (const line of text.split(/\r?\n/)) {
    if (!/^\s*1\s/.test(line)) continue;

    const fields = line.trim().split(/\s+/);

    if (fields.length >= 15) {
      refs.add(
        fields.slice(14).join(' ').replace(/\\/g, '/')
      );
    }
  }

  return [...refs];
}

function dependencyCandidates(ref, preferredLibrary) {
  const file = ref.toLowerCase();

  const channels = preferredLibrary === 'unofficial'
    ? ['unofficial', 'official']
    : ['official', 'unofficial'];

  const primitiveChannels = preferredLibrary === 'unofficial'
    ? ['official', 'unofficial']
    : channels;

  if (file.startsWith('s/')) {
    return channels.map(channel => ({
      path: `${channel}/parts/${file}`,
      library: channel
    }));
  }

  if (file.startsWith('48/')) {
    return primitiveChannels.map(channel => ({
      path: `${channel}/p/${file}`,
      library: channel
    }));
  }

  if (file.startsWith('p/')) {
    return primitiveChannels.map(channel => ({
      path: `${channel}/${file}`,
      library: channel
    }));
  }

  if (
    file.startsWith('parts/') ||
    file.startsWith('models/')
  ) {
    return channels.map(channel => ({
      path: `${channel}/${file}`,
      library: channel
    }));
  }

  const isPrimitive =
    !/^\d{3,}/.test(file) &&
    !/^u\d/.test(file);

  const order = isPrimitive
    ? primitiveChannels
    : channels;

  return order.flatMap(channel =>
    isPrimitive
      ? [
          {
            path: `${channel}/p/${file}`,
            library: channel
          },
          {
            path: `${channel}/parts/${file}`,
            library: channel
          }
        ]
      : [
          {
            path: `${channel}/parts/${file}`,
            library: channel
          },
          {
            path: `${channel}/p/${file}`,
            library: channel
          }
        ]
  );
}

// --------------------------------------------------------------------------
// Téléchargement avec cache, limitation à une requête simultanée et reprises
// --------------------------------------------------------------------------

let active = 0;
const waiting = [];

async function acquireSlot() {
  if (active < 1) {
    active++;
    return;
  }

  await new Promise(resolve => waiting.push(resolve));
  active++;
}

function releaseSlot() {
  active--;
  waiting.shift()?.();
}

const memo = new Map();

let downloaded = 0;
let reused = 0;

function retryDelay(response, attempt) {
  const retryAfter = response.headers.get('Retry-After');
  const seconds = Number(retryAfter);

  if (Number.isFinite(seconds) && seconds > 0) {
    return seconds * 1000;
  }

  const date = Date.parse(retryAfter || '');

  if (Number.isFinite(date)) {
    return Math.max(0, date - Date.now());
  }

  return Math.min(8000, 500 * 2 ** attempt);
}

async function getLDrawFile(relativePath) {
  if (memo.has(relativePath)) {
    return memo.get(relativePath);
  }

  const promise = (async () => {
    const target = path.join(LDrawOut, relativePath);

    if (!FORCE && await exists(target)) {
      reused++;
      return await readFile(target, 'utf8');
    }

    await acquireSlot();

    try {
      for (let attempt = 0; attempt < 6; attempt++) {
        await sleep(350);

        let response;

        try {
          response = await fetch(
            LDrawBase + relativePath
          );
        } catch (error) {
          if (attempt === 5) throw error;

          await sleep(500 * 2 ** attempt);
          continue;
        }

        if (response.status === 404) {
          return null;
        }

        if (
          response.status === 429 ||
          response.status >= 500
        ) {
          await sleep(retryDelay(response, attempt));
          continue;
        }

        if (!response.ok) {
          throw new Error(
            `HTTP ${response.status} pour ${relativePath}`
          );
        }

        const contents = await response.text();

        await mkdir(
          path.dirname(target),
          { recursive: true }
        );

        await writeFile(
          target,
          contents,
          'utf8'
        );

        downloaded++;

        return contents;
      }

      throw new Error(
        `Trop de tentatives pour ${relativePath}.`
      );
    } finally {
      releaseSlot();
    }
  })();

  memo.set(relativePath, promise);

  return promise;
}

// --------------------------------------------------------------------------
// Parcours récursif des dépendances
// --------------------------------------------------------------------------

const missing = new Set();

async function crawlDependencies(
  text,
  preferredLibrary,
  origin,
  seen
) {
  const jobs = references(text).map(async ref => {
    const key = ref.toLowerCase();

    if (seen.has(key)) return;

    seen.add(key);

    let found = null;
    let actualLibrary = preferredLibrary;

    for (
      const candidate of dependencyCandidates(
        ref,
        preferredLibrary
      )
    ) {
      found = await getLDrawFile(candidate.path);

      if (found !== null) {
        actualLibrary = candidate.library;
        break;
      }
    }

    if (found === null) {
      missing.add(
        `${ref} (demandé par ${origin})`
      );
      return;
    }

    // On poursuit avec la bibliothèque dans laquelle
    // le fichier a réellement été trouvé.
    await crawlDependencies(
      found,
      actualLibrary,
      origin,
      seen
    );
  });

  await Promise.all(jobs);
}

// --------------------------------------------------------------------------
// Recherche de tous les .dat de assets/, hors miroir LDraw
// --------------------------------------------------------------------------

async function* walkDatFiles(directory) {
  for (
    const entry of await readdir(
      directory,
      { withFileTypes: true }
    )
  ) {
    const fullPath = path.join(
      directory,
      entry.name
    );

    if (entry.isDirectory()) {
      if (
        path.resolve(fullPath) !==
        path.resolve(LDrawOut)
      ) {
        yield* walkDatFiles(fullPath);
      }
    } else if (
      entry.isFile() &&
      /\.dat$/i.test(entry.name)
    ) {
      yield fullPath;
    }
  }
}

// --------------------------------------------------------------------------
// Miroir LDraw complet
// --------------------------------------------------------------------------

async function mirrorLDraw() {
  const roots = [];

  for await (const file of walkDatFiles(ASSETS)) {
    roots.push(file);
  }

  console.log(
    `\n${roots.length} fichier(s) .dat à analyser dans assets/`
  );

  const config = await getLDrawFile(
    'official/LDConfig.ldr'
  );

  if (config === null) {
    throw new Error(
      `LDConfig.ldr introuvable sur ${LDrawBase}`
    );
  }

  for (const file of roots) {
    const text = await readFile(file, 'utf8');

    const library =
      /!LDRAW_ORG\s+Unofficial/i.test(text)
        ? 'unofficial'
        : 'official';

    const origin = path.relative(
      ROOT,
      file
    ).replace(/\\/g, '/');

    await crawlDependencies(
      text,
      library,
      origin,
      new Set()
    );
  }

  await mkdir(
    LDrawOut,
    { recursive: true }
  );

  await writeFile(
    path.join(LDrawOut, 'README.txt'),
    'Copie des fichiers de la bibliothèque LDraw (https://library.ldraw.org/) nécessaires au jeu, générée par tools/update-assets.mjs.\n' +
    'Licence CC BY 4.0 : https://creativecommons.org/licenses/by/4.0/\n',
    'utf8'
  );

  console.log(
    `\nMiroir LDraw : ${downloaded} téléchargé(s), ` +
    `${reused} déjà présent(s).`
  );

  if (missing.size) {
    console.warn(
      `\n${missing.size} référence(s) introuvable(s) :`
    );

    [...missing]
      .sort()
      .forEach(item => console.warn('  - ' + item));

    throw new Error(
      'Certaines dépendances LDraw sont introuvables. ' +
      'Voir la liste ci-dessus.'
    );
  }
}

// --------------------------------------------------------------------------
// Analyse facultative des connecteurs
// --------------------------------------------------------------------------

async function analyzeConnectors() {
  const option = args.has('--write-connectors')
    ? ['--write']
    : [];

  runScript(
    path.join('tools', 'analyze-parts.mjs'),
    option
  );
}

// --------------------------------------------------------------------------
// Programme principal
// --------------------------------------------------------------------------

async function main() {
  console.log('=== Mise à jour des assets LEGO ===');

  await generateCatalogsAndFetchWorldParts();

  await addNewBuildParts();

  if (args.has('--catalogs-only')) {
    console.log(
      '\nCatalogues actualisés. ' +
      'Dépendances LDraw non vérifiées.'
    );
    return;
  }

  await mirrorLDraw();

  if (args.has('--analyze')) {
    await analyzeConnectors();
  }

  console.log('\n✓ Mise à jour terminée.');
}

main().catch(error => {
  console.error(
    '\n[Mise à jour des assets] ' +
    (error?.stack || error?.message || error)
  );

  process.exitCode = 1;
});
