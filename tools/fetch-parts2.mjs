#!/usr/bin/env node
// Télécharge les modèles de world-parts.js et toutes leurs dépendances LDraw.
// Usage : node fetch-parts.mjs [dossier-du-projet]

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(process.argv[2] || '.');

const SOURCE = 'https://erik-larsen.github.io/ldraw/';
const FALLBACK = 'https://library.ldraw.org/library/official/';

const TILE_DIR = path.join(ROOT, 'assets', 'tiles');
const LIB_DIR = path.join(ROOT, 'assets', 'ldraw', 'official');

const CONCURRENCY = 8;

async function getText(url) {
  let lastError;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'BrickWorld-LDraw-downloader/1.0'
        }
      });

      if (response.ok) {
        const body = await response.text();

        if (/^\s*0\s/m.test(body)) return body;

        throw new Error(`Réponse invalide depuis ${url}`);
      }

      if (response.status === 404) return null;

      lastError = new Error(
        `HTTP ${response.status} depuis ${url}`
      );
    } catch (error) {
      lastError = error;
    }

    await new Promise(resolve =>
      setTimeout(resolve, 350 * (attempt + 1))
    );
  }

  throw lastError;
}

function dependencyPath(raw) {
  const ref = raw
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .toLowerCase();

  if (ref.startsWith('parts/')) return ref;
  if (ref.startsWith('models/')) return ref;
  if (ref.startsWith('p/')) return ref;

  if (ref.startsWith('s/')) return `parts/${ref}`;
  if (ref.startsWith('48/')) return `p/${ref}`;

  return /^(?:\d{3,}|u\d)/i.test(ref)
    ? `parts/${ref}`
    : `p/${ref}`;
}

function references(text) {
  const refs = [];

  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('1 ')) continue;

    const fields = line.trim().split(/\s+/);

    if (fields.length >= 15) {
      refs.push(
        dependencyPath(fields.slice(14).join(' '))
      );
    }
  }

  return [...new Set(refs)];
}

async function saveText(filePath, text) {
  await fs.mkdir(path.dirname(filePath), {
    recursive: true
  });

  await fs.writeFile(filePath, text, 'utf8');
}

async function downloadRelative(rel) {
  const target = path.join(LIB_DIR, rel);

  try {
    await fs.access(target);

    return {
      rel,
      text: await fs.readFile(target, 'utf8'),
      existed: true
    };
  } catch {}

  let text = await getText(
    new URL(rel, SOURCE).href
  );

  if (text === null) {
    text = await getText(
      new URL(rel, FALLBACK).href
    );
  }

  if (text === null) {
    throw new Error(`Fichier introuvable : ${rel}`);
  }

  await saveText(target, text);

  return {
    rel,
    text,
    existed: false
  };
}

async function pool(items, worker) {
  let cursor = 0;

  await Promise.all(
    Array.from(
      { length: Math.min(CONCURRENCY, items.length) },
      async () => {
        while (cursor < items.length) {
          const item = items[cursor++];
          await worker(item);
        }
      }
    )
  );
}

async function main() {
  const worldPartsPath = path.join(
    ROOT,
    'world-parts.js'
  );

  const source = await fs
    .readFile(worldPartsPath, 'utf8')
    .catch(() => null);

  if (!source) {
    throw new Error(
      `world-parts.js introuvable dans ${ROOT}`
    );
  }

  const block = source.match(
    /const\s+PARTS\s*=\s*\[([\s\S]*?)\n\s*\];/
  );

  if (!block) {
    throw new Error(
      'Impossible de lire la liste PARTS dans world-parts.js'
    );
  }

  const mainParts = [
    ...block[1].matchAll(/\['([^']+\.dat)'/g)
  ].map(match => match[1].toLowerCase());

  if (!mainParts.length) {
    throw new Error(
      'Aucune pièce .dat trouvée dans PARTS'
    );
  }

  await fs.mkdir(TILE_DIR, { recursive: true });
  await fs.mkdir(LIB_DIR, { recursive: true });

  const queue = [
    ...new Set(mainParts.map(name => `parts/${name}`))
  ];

  const seen = new Set();

  let downloaded = 0;
  let alreadyPresent = 0;

  console.log(
    `Pièces de terrain détectées : ${mainParts.length}`
  );

  while (queue.length) {
    const batch = queue
      .splice(0, CONCURRENCY)
      .filter(rel => !seen.has(rel));

    if (!batch.length) continue;

    batch.forEach(rel => seen.add(rel));

    const results = await Promise.all(
      batch.map(async rel => {
        try {
          return await downloadRelative(rel);
        } catch (error) {
          console.warn(
            `Échec ${rel} : ${error.message}`
          );
          return null;
        }
      })
    );

    for (const result of results) {
      if (!result) continue;

      if (result.existed) {
        alreadyPresent++;
      } else {
        downloaded++;
      }

      for (const dep of references(result.text)) {
        if (!seen.has(dep)) queue.push(dep);
      }
    }

    console.log(
      `Dépendances traitées : ${seen.size} | téléchargées : ${downloaded}`
    );
  }

  // Copie les modèles principaux dans le dossier
  // attendu par world-parts.js.

  await pool(mainParts, async file => {
    const sourceFile = path.join(
      LIB_DIR,
      'parts',
      file
    );

    const targetFile = path.join(
      TILE_DIR,
      file
    );

    try {
      await fs.access(targetFile);
      return;
    } catch {}

    const content = await fs.readFile(
      sourceFile,
      'utf8'
    );

    await saveText(targetFile, content);
  });

  const config =
    await getText(
      new URL('LDConfig.ldr', SOURCE).href
    ) ??
    await getText(
      new URL('LDConfig.ldr', FALLBACK).href
    );

  if (config) {
    await saveText(
      path.join(LIB_DIR, 'LDConfig.ldr'),
      config
    );
  } else {
    console.warn(
      'LDConfig.ldr non téléchargé : les couleurs LDraw distantes/locales peuvent manquer.'
    );
  }

  console.log('\nTerminé.');

  console.log(
    `Pièces terrain : ${mainParts.length} dans assets/tiles/`
  );

  console.log(
    `Fichiers LDraw nouveaux : ${downloaded} ; déjà présents : ${alreadyPresent}`
  );

  console.log(
    'Bibliothèque locale : assets/ldraw/official/'
  );

  console.log(
    'Relance ensuite ton serveur et recharge le jeu.'
  );
}

main().catch(error => {
  console.error('\nErreur :', error.message);
  process.exitCode = 1;
});
