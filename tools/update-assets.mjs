#!/usr/bin/env node
// tools/update-assets.mjs
// Workflow unique (une seule commande pour tout télécharger et tout contrôler) :
//   node tools/update-assets.mjs
//     1. télécharge les pièces des personnages (têtes, torses, jambes) listées dans character-presets.js
//     2. régénère les catalogues (têtes…)
//     3. télécharge les pièces du monde
//     4. copie les sous-pièces et primitives LDraw dans assets/ldraw/ (tools/mirror-ldraw.mjs)
//     5. contrôle les préréglages et masque ceux qui ne peuvent pas s'afficher (tools/check-presets.mjs)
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
  const extra = FORCE ? ['--force'] : [];
  const fetchScript = path.join(ROOT, 'tools', 'fetch-parts.mjs');

  if (!(await exists(fetchScript))) {
    console.warn('\n[Assets] tools/fetch-parts.mjs absent : téléchargement des pièces ignoré.');
  } else {
    // Les pièces des personnages d'abord : le catalogue des têtes est généré à partir des fichiers présents.
    runScript(path.join('tools', 'fetch-parts.mjs'), ['--characters', ...extra]);
  }

  const catalogScript = path.join(ROOT, 'scripts', 'generate-head-catalog.js');
  if (await exists(catalogScript)) runScript(path.join('scripts', 'generate-head-catalog.js'));
  else console.warn('\n[Assets] scripts/generate-head-catalog.js absent : catalogue des têtes non régénéré.');

  if (await exists(fetchScript)) runScript(path.join('tools', 'fetch-parts.mjs'), ['--world', ...extra]);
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
// Miroir LDraw (sous-pièces, primitives, LDConfig.ldr) : délégué à tools/mirror-ldraw.mjs
// --------------------------------------------------------------------------

async function mirrorLDraw() {
  runScript(path.join('tools', 'mirror-ldraw.mjs'), FORCE ? ['--force'] : []);
}

// --------------------------------------------------------------------------
// Contrôle des préréglages : masque ceux dont une pièce manque ou est inutilisable
// --------------------------------------------------------------------------

function checkPresets() {
  runScript(path.join('tools', 'check-presets.mjs'));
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

  // Les pièces du catalogue et les têtes de figurines ont des connecteurs
  // différents : contrôler les têtes séparément évite de confondre le socket
  // supérieur (coiffure) avec le socket inférieur (cou).
  runScript(path.join('tools', 'analyze-heads.mjs'));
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

  checkPresets();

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
