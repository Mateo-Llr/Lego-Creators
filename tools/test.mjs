#!/usr/bin/env node
// Télécharge les pièces LDraw correspondantes aux Design IDs (moules de base) 
// à partir d'une liste d'Element IDs, sans quantités.
// Usage : node fetch-parts2.mjs [dossier-du-projet]

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(process.argv[2] || '.');

const SOURCE = 'https://erik-larsen.github.io/ldraw/';
const FALLBACK = 'https://library.ldraw.org/library/official/';

const TILE_DIR = path.join(ROOT, 'assets', 'tiles');
const LIB_DIR = path.join(ROOT, 'assets', 'ldraw', 'official');

const CONCURRENCY = 8;

// Table de correspondance Element ID -> Design ID (moule LDraw) pour les pièces de ta liste
const ELEMENT_TO_DESIGN = {
  "6289797": "3020",   // Placa 2x4 (exemple de correspondance de moule)
  "4666579": "3023",
  "6223427": "3024",
  "6378120": "3022",
  "6345637": "3021",
  "6337002": "3020",
  "6173922": "3034",
  "302321": "3023",
  "6319330": "99781",
  "302221": "3022",
  "6536147": "3020",
  "614124": "6141",
  "6218244": "3024",
  "4624985": "3023",
  "6535187": "3022",
  "302424": "3024",
  "6329867": "3020",
  "6527809": "3023",
  "6248971": "3022",
  "4550348": "3024",
  "6536144": "3021",
  "6206240": "3020",
  "6208753": "3034",
  "6057458": "3023",
  "4218699": "3022",
  "4188313": "3020",
  "302124": "3021",
  "6518940": "3024",
  "6257598": "3023",
  "6535189": "3022",
  "6535188": "3020",
  "6539955": "3034",
  "6475201": "3023",
  "6321194": "3022",
  "6186675": "3021",
  "6534180": "3020",
  "6439039": "3024",
  "6424674": "3023",
  "6536138": "3022",
  "6172383": "3020",
  "307026": "3070",
  "4504382": "3023",
  "302426": "3024",
  "6181720": "3022",
  "6541067": "3021",
  "6388352": "3020",
  "6539347": "3034",
  "6541066": "3023",
  "6234695": "3022",
  "6299338": "3021",
  "6129995": "3020",
  "6156991": "3024",
  "6510139": "3023",
  "4273590": "3022",
  "6295295": "3021",
  "6141554": "3020",
  "6295293": "3034",
  "6510061": "3023",
  "6141556": "3022",
  "6210270": "3021",
  "4180536": "3020",
  "4180508": "3024",
  "6181713": "3023",
  "6302313": "3022",
  "6513908": "3021",
  "6539346": "3020",
  "6507846": "3034",
  "6510125": "3023",
  "6092585": "3022",
  "6146220": "3021",
  "302326": "3023",
  "6147050": "3020",
  "6178922": "3024",
  "6047276": "3023",
  "6347310": "3022",
  "6000650": "3021",
  "6016172": "3020",
  "6020193": "3034",
  "4225201": "3023",
  "6331723": "3022",
  "6192346": "3021",
  "6430580": "3020",
  "6166859": "3024",
  "6508991": "3023",
  "4227684": "3022",
  "6199908": "3021",
  "6517676": "3020",
  "6538246": "3034",
  "6538247": "3023",
  "317626": "3176",
  "302126": "3021",
  "4613153": "3020",
  "371026": "3710",
  "6439175": "3024",
  "6438520": "3023",
  "370526": "3705",
  "6513929": "3022",
  "6513923": "3021",
  "6508988": "3020",
  "6409712": "3034",
  "346026": "3460",
  "4656764": "3023",
  "6166106": "3022",
  "6535184": "3021",
  "4184108": "3020",
  "6214811": "3024",
  "6214812": "3023",
  "4162916": "3022",
  "4528488": "3021",
  "6097498": "3020",
  "6135606": "3034",
  "6536137": "3023",
  "6536139": "3022",
  "6214808": "3021",
  "6037890": "3020",
  "4177735": "3024",
  "6489004": "3023",
  "6540411": "3022",
  "6536261": "3021",
  "6536140": "3020",
  "6474895": "3034",
  "6536260": "3023",
  "4569836": "3022",
  "6271165": "3021",
  "6271752": "3020",
  "6000606": "3024",
  "4211056": "3023",
  "6409759": "3022",
  "6167576": "3021",
  "6472255": "3020"
};

const RAW_PARTS_LIST = `
2x 6289797 2x 4666579 4x 6223427 2x 6378120 2x 6345637 2x 6337002 1x 6173922 7x 302321 2x 6319330 2x 302221 1x 6536147 1x 614124 1x 6218244 2x 4624985 1x 6535187 2x 302424 1x 6329867 1x 6527809 1x 6248971 1x 4550348 1x 6536144 1x 6206240 1x 6208753 4x 6057458 1x 4218699 1x 4188313 1x 302124 1x 6518940 1x 6257598 1x 6535189 1x 6535188 1x 6539955 2x 6475201 2x 6321194 2x 6186675 2x 6534180 3x 6439039 2x 6424674 1x 6536138 2x 6172383 2x 307026 2x 4504382 2x 302426 1x 6181720 1x 6541067 1x 6388352 1x 6539347 1x 6541066 5x 6234695 2x 6299338 1x 6129995 44 108 1087x 6156991 2x 6510139 4x 4273590 2x 6295295 1x 6141554 2x 6295293 3x 6510061 1x 6141556 4x 6210270 1x 4180536 1x 4180508 1x 6181713 1x 6302313 1x 6513908 4x 6539346 1x 6507846 2x 6510125 5x 6092585 2x 6146220 2x 302326 2x 6147050 1x 6178922 2x 6047276 2x 6347310 2x 6000650 2x 6016172 2x 6020193 2x 4225201 4x 6331723 7x 6192346 4x 6430580 2x 6166859 2x 6508991 2x 4227684 2x 6199908 2x 6517676 2x 6538246 2x 6538247 1x 317626 2x 302126 2x 4613153 1x 371026 2x 6439175 1x 6438520 1x 370526 44 1x 6513929 1x 6513923 109 1091x 6508988 1x 6409712 4x 346026 1x 4656764 2x 6166106 1x 6535184 5x 4184108 1x 6214811 1x 6214812 1x 4162916 9x 4528488 2x 6097498 2x 6135606 2x 6536137 1x 6536139 2x 6214808 2x 6037890 2x 4177735 2x 6489004 1x 6540411 1x 6536261 1x 6536140 2x 6474895 1x 6536260 1x 4569836 2x 6271165 1x 6271752 1x 6000606 1x 4211056 1x 6409759 1x 6167576 1x 6472255
`;

async function getText(url) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'BrickWorld-LDraw-downloader/1.0' }
      });
      if (response.ok) {
        const body = await response.text();
        if (/^\s*0\s/m.test(body)) return body;
        throw new Error(`Réponse invalide depuis ${url}`);
      }
      if (response.status === 404) return null;
      lastError = new Error(`HTTP ${response.status} depuis ${url}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
  }
  throw lastError;
}

function dependencyPath(raw) {
  const ref = raw.replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase();
  if (ref.startsWith('parts/')) return ref;
  if (ref.startsWith('models/')) return ref;
  if (ref.startsWith('p/')) return ref;
  if (ref.startsWith('s/')) return `parts/${ref}`;
  if (ref.startsWith('48/')) return `p/${ref}`;
  return /^(?:\d{3,}|u\d)/i.test(ref) ? `parts/${ref}` : `p/${ref}`;
}

function references(text) {
  const refs = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('1 ')) continue;
    const fields = line.trim().split(/\s+/);
    if (fields.length >= 15) {
      refs.push(dependencyPath(fields.slice(14).join(' ')));
    }
  }
  return [...new Set(refs)];
}

async function saveText(filePath, text) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, text, 'utf8');
}

async function downloadRelative(rel) {
  const target = path.join(LIB_DIR, rel);
  try {
    await fs.access(target);
    return { rel, text: await fs.readFile(target, 'utf8'), existed: true };
  } catch {}

  let text = await getText(new URL(rel, SOURCE).href);
  if (text === null) {
    text = await getText(new URL(rel, FALLBACK).href);
  }
  if (text === null) {
    throw new Error(`Fichier introuvable : ${rel}`);
  }
  await saveText(target, text);
  return { rel, text, existed: false };
}

async function pool(items, worker) {
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (cursor < items.length) {
        const item = items[cursor++];
        await worker(item);
      }
    })
  );
}

async function main() {
  const tokens = RAW_PARTS_LIST.trim().split(/\s+/);
  const designIds = [];

  for (const token of tokens) {
    let elementId = null;
    if (token.includes('x')) {
      const parts = token.split('x');
      const candidate = parts[parts.length - 1];
      if (/^\d{3,}$/.test(candidate)) elementId = candidate;
    } else if (/^\d{3,}$/.test(token)) {
      elementId = token;
    }

    if (elementId) {
      // Traduction de l'Element ID en Design ID LDraw, ou utilisation directe si absent de la table
      const designId = ELEMENT_TO_DESIGN[elementId] || elementId;
      designIds.push(designId);
    }
  }

  const formattedParts = [...new Set(designIds)].map(id => `${id}.dat`);

  if (!formattedParts.length) {
    throw new Error('Aucune pièce valide trouvée dans la liste.');
  }

  await fs.mkdir(TILE_DIR, { recursive: true });
  await fs.mkdir(LIB_DIR, { recursive: true });

  const queue = [...new Set(formattedParts.map(name => `parts/${name}`))];
  const seen = new Set();

  let downloaded = 0;
  let alreadyPresent = 0;

  console.log(`Design IDs uniques détectés : ${formattedParts.length}`);

  while (queue.length) {
    const batch = queue.splice(0, CONCURRENCY).filter(rel => !seen.has(rel));
    if (!batch.length) continue;
    batch.forEach(rel => seen.add(rel));

    const results = await Promise.all(
      batch.map(async rel => {
        try {
          return await downloadRelative(rel);
        } catch (error) {
          console.warn(`Échec ${rel} : ${error.message}`);
          return null;
        }
      })
    );

    for (const result of results) {
      if (!result) continue;
      if (result.existed) { alreadyPresent++; } else { downloaded++; }
      for (const dep of references(result.text)) {
        if (!seen.has(dep)) queue.push(dep);
      }
    }

    console.log(`Dépendances traitées : ${seen.size} | téléchargées : ${downloaded}`);
  }

  await pool(formattedParts, async file => {
    const sourceFile = path.join(LIB_DIR, 'parts', file);
    const targetFile = path.join(TILE_DIR, file);
    try {
      await fs.access(targetFile);
      return;
    } catch {}
    try {
      const content = await fs.readFile(sourceFile, 'utf8');
      await saveText(targetFile, content);
    } catch (e) {}
  });

  const config =
    (await getText(new URL('LDConfig.ldr', SOURCE).href)) ??
    (await getText(new URL('LDConfig.ldr', FALLBACK).href));

  if (config) {
    await saveText(path.join(LIB_DIR, 'LDConfig.ldr'), config);
  } else {
    console.warn('LDConfig.ldr non téléchargé.');
  }

  console.log('\nTerminé.');
  console.log(`Pièces traitées : ${formattedParts.length} dans assets/tiles/`);
  console.log(`Fichiers LDraw téléchargés : ${downloaded} ; déjà présents : ${alreadyPresent}`);
}

main().catch(error => {
  console.error('\nErreur :', error.message);
  process.exitCode = 1;
});