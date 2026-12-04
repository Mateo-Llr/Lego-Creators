// Run after adding or removing DAT files in the model asset folders.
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

function createCatalog(directory,label,includeConnectorPosition=false){
  const files=fs.readdirSync(directory,{withFileTypes:true})
    .filter(entry=>entry.isFile()&&entry.name.toLowerCase().endsWith('.dat'))
    .map(entry=>entry.name)
    .sort((a,b)=>a.toLowerCase().localeCompare(b.toLowerCase()));
  if(!files.length)throw new Error('Aucun modèle .dat trouvé dans assets/'+label+'.');
  return files.map(file=>{
    const contents=fs.readFileSync(path.join(directory,file),'utf8');
    const description=contents.split(/\r?\n/).find(line=>/^0\s+(?!Name:|Author:|!|\/\/)/i.test(line));
    if(!description)throw new Error('Description LDraw absente dans assets/'+label+'/'+file);
    const organization=contents.split(/\r?\n/).find(line=>/^0\s+!LDRAW_ORG\s+/i.test(line))||'';
    const catalogEntry={
      file,
      name:description.replace(/^0\s+/,'').replace(/^=\s*/,'').trim(),
      library:/\bUnofficial(?:_|$)/i.test(organization)?'unofficial':'official'
    };
    if(includeConnectorPosition){
      // Integrated head parts place the neck socket at the primary sub-part origin.
      const firstPart=contents.split(/\r?\n/).find(line=>/^1\s/.test(line));
      if(firstPart){
        const fields=firstPart.trim().split(/\s+/);
        const position=fields.slice(2,5).map(Number);
        if(position.length===3&&position.every(Number.isFinite))catalogEntry.connectorPosition=position;
      }
    }
    return catalogEntry;
  });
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
const heads=createCatalog(headsDirectory,'heads');
const customHeads=createCatalog(customHeadsDirectory,'custom_heads',true);
const hairs=createCatalog(hairsDirectory,'hairs');
const items=createCatalog(itemsDirectory,'items').map(item=>{
  const gripConnector=itemGripConnectors[item.file.toLowerCase()];
  return gripConnector?Object.assign({},item,{gripConnector}):item;
});
writeCatalog(headsDirectory,'BRICKWORLD_HEADS',heads);
writeCatalog(customHeadsDirectory,'BRICKWORLD_CUSTOM_HEADS',customHeads);
writeCatalog(hairsDirectory,'BRICKWORLD_HAIRS',hairs);
writeCatalog(itemsDirectory,'BRICKWORLD_ITEMS',items);
console.log('Catalogues générés : '+heads.length+' tête(s), '+customHeads.length+
  ' tête(s) à moule personnalisé, '+hairs.length+' coiffure(s) et '+items.length+' item(s).');
