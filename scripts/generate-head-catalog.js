// Première étape de node tools/update-assets.mjs (génère les catalogues des modèles).
'use strict';

const fs=require('fs');
const path=require('path');

const assetsDirectory=path.resolve(__dirname,'..','assets');
const itemGripConnectors={
  // Grip the clear shaft near its free end, away from the head and cross-pieces.
  '6123.dat':{
    name:'minifig-polearm-grip',type:'bar',role:'output',
    position:[0,52,0],axis:[1,0,0],up:[0,1,0],
    radius:4,diameter:8,depth:0,confidence:1
  }
};
const localHeadSocketPositions={
  // Cuboid minifig heads place the neck opening on the subpart's bottom rim plane,
  // not at its origin: 30 LDU below for 19729 (Minecraft), 33.5 for the taller 23766 (Iron Golem).
  '19729s01.dat':[0,30,0],
  '23766s01.dat':[0,33.5,0]
};

function getHeadConnectorPosition(contents){
  const firstPart=contents.split(/\r?\n/).find(line=>/^1\s/.test(line));
  if(!firstPart)return null;
  const fields=firstPart.trim().split(/\s+/);
  const position=fields.slice(2,5).map(Number);
  if(position.length!==3||!position.every(Number.isFinite))return null;
  const partName=(fields.slice(14).join(' ').split(/[\\/]/).pop()||'').toLowerCase();
  const localPosition=localHeadSocketPositions[partName];
  if(!localPosition)return position;
  const matrix=fields.slice(5,14).map(Number);
  if(matrix.length!==9||!matrix.every(Number.isFinite))return position;
  return [
    position[0]+matrix[0]*localPosition[0]+matrix[1]*localPosition[1]+matrix[2]*localPosition[2],
    position[1]+matrix[3]*localPosition[0]+matrix[4]*localPosition[1]+matrix[5]*localPosition[2],
    position[2]+matrix[6]*localPosition[0]+matrix[7]*localPosition[1]+matrix[8]*localPosition[2]
  ];
}

function createCatalog(directory,label,includeConnectorPosition=false,includeEntry=()=>true){
  const files=fs.readdirSync(directory,{withFileTypes:true})
    .filter(entry=>entry.isFile()&&entry.name.toLowerCase().endsWith('.dat'))
    .map(entry=>entry.name)
    .sort((a,b)=>a.toLowerCase().localeCompare(b.toLowerCase()));
  if(!files.length)throw new Error('Aucun modèle .dat trouvé dans assets/'+label+'.');
  const entries=files.map(file=>{
    const contents=fs.readFileSync(path.join(directory,file),'utf8');
    const description=contents.split(/\r?\n/).find(line=>/^0\s+(?!Name:|Author:|!|\/\/)/i.test(line));
    if(!description)throw new Error('Description LDraw absente dans assets/'+label+'/'+file);
    const organization=contents.split(/\r?\n/).find(line=>/^0\s+!LDRAW_ORG\s+/i.test(line))||'';
    if(/\bSubpart\b/i.test(organization))return null;
    const catalogEntry={
      file,
      name:description.replace(/^0\s+/,'').replace(/^=\s*/,'').trim(),
      library:/\bUnofficial(?:_|$)/i.test(organization)?'unofficial':'official'
    };
    if(!includeEntry(catalogEntry))return null;
    if(includeConnectorPosition){
      const connectorPosition=getHeadConnectorPosition(contents);
      if(connectorPosition)catalogEntry.connectorPosition=connectorPosition;
    }
    return catalogEntry;
  }).filter(Boolean);
  if(!entries.length)throw new Error('Aucun modèle .dat valide trouvé dans assets/'+label+'.');
  return entries;
}

function writeCatalog(directory,globalName,entries){
  fs.writeFileSync(
    path.join(directory,'catalog.js'),
    'window.'+globalName+' = Object.freeze('+JSON.stringify(entries,null,2)+');\n',
    'utf8'
  );
}

const headsDirectory=path.join(assetsDirectory,'heads');
const customHeadsDirectory=path.join(assetsDirectory,'custom_heads');
const hairsDirectory=path.join(assetsDirectory,'hairs');
const itemsDirectory=path.join(assetsDirectory,'items');
const legsDirectory=path.join(assetsDirectory,'legs');
const helmetDirectory=path.join(assetsDirectory,'helmet');
const neckDirectory=path.join(assetsDirectory,'neck');
const bodyDirectory=path.join(assetsDirectory,'body');
const heads=createCatalog(headsDirectory,'heads');
const customHeads=createCatalog(customHeadsDirectory,'custom_heads',true);
const hairs=createCatalog(hairsDirectory,'hairs');
const items=createCatalog(itemsDirectory,'items').map(item=>{
  const gripConnector=itemGripConnectors[item.file.toLowerCase()];
  return gripConnector?Object.assign({},item,{gripConnector}):item;
});
const legs=createCatalog(legsDirectory,'legs');
const helmets=createCatalog(helmetDirectory,'helmet');
const neckwear=createCatalog(neckDirectory,'neck');
const torsos=createCatalog(bodyDirectory,'body',false,torso=>
  /^Minifig Torso with Arms and Hands\b/i.test(torso.name)
);
writeCatalog(headsDirectory,'BRICKWORLD_HEADS',heads);
writeCatalog(customHeadsDirectory,'BRICKWORLD_CUSTOM_HEADS',customHeads);
writeCatalog(hairsDirectory,'BRICKWORLD_HAIRS',hairs);
writeCatalog(itemsDirectory,'BRICKWORLD_ITEMS',items);
writeCatalog(legsDirectory,'BRICKWORLD_LEGS',legs);
writeCatalog(helmetDirectory,'BRICKWORLD_HELMETS',helmets);
writeCatalog(neckDirectory,'BRICKWORLD_NECKWEAR',neckwear);
writeCatalog(bodyDirectory,'BRICKWORLD_TORSOS',torsos);
console.log('Catalogues générés : '+heads.length+' tête(s), '+customHeads.length+
  ' tête(s) à moule personnalisé, '+hairs.length+' coiffure(s), '+items.length+' item(s) et '+
  legs.length+' modèle(s) de jambes, '+helmets.length+' casque(s), '+neckwear.length+' accessoire(s) de cou et '+torsos.length+' torse(s).');
