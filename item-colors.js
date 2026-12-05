// ==========================================================================
// Couleurs par défaut des éléments du menu « Personnage ».
// Quand le joueur choisit une tête, une coiffure, un casque, un accessoire de cou, un torse ou des jambes, ses couleurs
// par défaut apparaissent en pastilles en haut de l'onglet : un clic applique une couleur, « Tout appliquer » les applique
// toutes. Les palettes restent disponibles pour choisir autre chose. Rien n'est changé automatiquement.
// Un élément sans entrée ici (ni dans un préréglage) n'affiche rien : le joueur garde ses couleurs.
//
// Format d'une entrée (tous les champs sont facultatifs, couleurs en 0xRRGGBB, de préférence dans la palette PAL) :
//   head   : { skin }                       peau (tête + mains)
//   hair   : { hair }                       cheveux            (clé = nom du fichier, avec ou sans « .dat »)
//   helmet : { hair }                       casque (même teinte que les cheveux)
//   torso  : { torso, sleeves }             couleur de base du torse et des manches (sleeves absent = comme torso)
//   legs   : { legs }
//   neck   : (aucune couleur de base)
//   zones  : { torso:{c4:0xFF0000}, ... }   couleurs des zones secondaires de la pièce, par région (voir le menu)
// Une entrée vide {} signifie « aucune couleur par défaut » (même si un préréglage utilise cette pièce).
//
// À défaut d'entrée ici, les couleurs sont déduites des préréglages de character-presets.js
// (la peau de la tête du préréglage, la couleur de son torse, de ses jambes, de ses cheveux / casque).
//
// Pour les modifier sans toucher au code : ouvrir le jeu avec ?dev=1, ouvrir l'onglet de l'élément, régler ses couleurs
// avec les palettes puis « 📌 Fixer les couleurs actuelles » ; « Exporter le code » produit le bloc ci-dessous à coller ici.
// ==========================================================================
// === ITEM-COLORS:DÉBUT ===
window.BRICKWORLD_ITEM_COLORS={
  head:{
    '107179p01.dat':{skin:0xFFFFFF},
    '14396p02.dat':{skin:0xBB805A},
    '14396p03.dat':{skin:0xBB805A},
    '14396p04.dat':{skin:0xBB805A},
    '14397p02c01.dat':{skin:0xBB805A},
    '14397p03c01.dat':{skin:0xBB805A},
    '14397p04c01.dat':{skin:0xBB805A},
    '15662p01.dat':{skin:0xFFFFFF},
    '19729p02.dat':{skin:0x5F3109},
    '19729p08.dat':{skin:0x1B2A34},
    '21970p01.dat':{skin:0x969696},
    '26049p01.dat':{skin:0xD67923},
    '26051p01.dat':{skin:0x1E5AA8},
    '26056px0.dat':{skin:0x5F3109},
    '27956px1.dat':{skin:0xAA7D55},
    '28621p03.dat':{skin:0xFAC80A},
    '28621p04.dat':{skin:0xFAC80A},
    '28621p08.dat':{skin:0xFAC80A},
    '28621p09.dat':{skin:0xFAC80A},
    '28621p0a.dat':{skin:0xFAC80A},
    '28621p11.dat':{skin:0xFAC80A},
    '28621p1c.dat':{skin:0xFAC80A},
    '28621p1e.dat':{skin:0xFAC80A},
    '28621p1j.dat':{skin:0xFAC80A},
    '28621pct3.dat':{skin:0xFAC80A},
    '28946.dat':{skin:0xF6D7B3},
    '28948.dat':{skin:0xF6D7B3},
    '28949.dat':{skin:0xF6D7B3},
    '30371.dat':{skin:0xD7BA8C},
    '3626bp01.dat':{skin:0xFAC80A},
    '3626bp04.dat':{skin:0xFAC80A},
    '3626bp05.dat':{skin:0xFAC80A},
    '3626bp06.dat':{skin:0xFAC80A},
    '3626bp07.dat':{skin:0xFAC80A},
    '3626bp08.dat':{skin:0xFAC80A},
    '3626bp09.dat':{skin:0xFAC80A},
    '3626bp0b.dat':{skin:0xFAC80A},
    '3626bp0c.dat':{skin:0xFAC80A},
    '3626bp0e.dat':{skin:0xFAC80A},
    '3626bp0f.dat':{skin:0xFAC80A},
    '3626bp0g.dat':{skin:0xFAC80A},
    '3626bp0h.dat':{skin:0xFAC80A},
    '3626bp0i.dat':{skin:0xFAC80A},
    '3626bp35.dat':{skin:0xFAC80A},
    '3626bp36.dat':{skin:0xFAC80A},
    '3626bp3e.dat':{skin:0xFAC80A},
    '3626bp7b.dat':{skin:0xFAC80A},
    '3626bp86.dat':{skin:0xFAC80A},
    '3626bp8d.dat':{skin:0xFAC80A},
    '3626bp8h.dat':{skin:0xFAC80A},
    '3626bp8p (1).dat':{skin:0xFAC80A},
    '3626bp8p.dat':{skin:0xFAC80A},
    '3626bpaq.dat':{skin:0xFAC80A},
    '3626bpc14.dat':{skin:0xFAC80A},
    '3626bpc7c.dat':{skin:0xFAC80A},
    '3626bpc94.dat':{skin:0xFAC80A},
    '3626bph7.dat':{skin:0xFAC80A},
    '3626bph8.dat':{skin:0xFAC80A},
    '3626bpn3.dat':{skin:0xFAC80A},
    '3626bpn6.dat':{skin:0xFAC80A},
    '3626bpn7.dat':{skin:0xFAC80A},
    '3626cp0d.dat':{skin:0xFAC80A},
    '3626cp0e.dat':{skin:0xFAC80A},
    '3626cp0g.dat':{skin:0xFAC80A},
    '3626cp0h.dat':{skin:0xFAC80A},
    '3626cp0u.dat':{skin:0xFAC80A},
    '3626cp0w.dat':{skin:0xFAC80A},
    '3626cp0z.dat':{skin:0xFAC80A},
    '3626cp10.dat':{skin:0xFAC80A},
    '3626cp18.dat':{skin:0xFAC80A},
    '3626cp1u.dat':{skin:0xFAC80A},
    '3626cp1v.dat':{skin:0xFAC80A},
    '3626cp1w.dat':{skin:0xFAC80A},
    '3626cp1x.dat':{skin:0xFAC80A},
    '3626cp1y.dat':{skin:0xFAC80A},
    '3626cpap.dat':{skin:0xFAC80A},
    '3626cpm5.dat':{skin:0xFAC80A},
    '3626cpq0.dat':{skin:0xFAC80A},
    '3626cpsc.dat':{skin:0xFAC80A},
    '3626cpsj.dat':{skin:0xFAC80A},
    '3626cpxe.dat':{skin:0xA5CA18},
    '41880.dat':{skin:0x708E7C},
    '54872p01.dat':{skin:0xFAC80A},
    '64767px1.dat':{skin:0x708E7C},
    '70564p01.dat':{skin:0x1E5AA8},
    '70575p01.dat':{skin:0xFCAC00},
    '70600p01.dat':{skin:0xB40000},
    '75005p01.dat':{skin:0x1B2A34},
    '87769p04.dat':{skin:0xA5CA18}
  },
  hair:{},
  helmet:{
    '16175p01.dat':{hair:0xD67923}
  },
  neck:{},
  torso:{},
  legs:{}
};
// === ITEM-COLORS:FIN ===


(()=>{
  'use strict';
  if(window.BrickItemColors)return;
  const KINDS=['head','hair','helmet','neck','torso','legs'];
  const COLOR_KEYS=['skin','torso','sleeves','legs','hair'];
  const LIST_KEY='brickworld.itemcolors.dev';
  const clone=v=>JSON.parse(JSON.stringify(v));
  const isColor=v=>Number.isInteger(v)&&v>=0&&v<=0xFFFFFF;
  const norm=f=>String(f).toLowerCase().replace(/\.dat$/,'');   // « 76382pta.dat » et « 76382pta » désignent la même pièce
  const ZONE_REGION_RE=/^(head|hair|helmet|neck|legs|torso|sleeves)$/,ZONE_ID_RE=/^c\d{1,4}$/;

  function sanitizeEntry(data){
    const out={};
    if(!data||typeof data!=='object')return out;
    COLOR_KEYS.forEach(k=>{if(isColor(data[k]))out[k]=data[k];});
    if(data.zones&&typeof data.zones==='object'){
      const zones={};
      Object.keys(data.zones).forEach(region=>{
        if(!ZONE_REGION_RE.test(region)||!data.zones[region]||typeof data.zones[region]!=='object')return;
        const z={};
        Object.keys(data.zones[region]).slice(0,12).forEach(id=>{if(ZONE_ID_RE.test(id)&&isColor(data.zones[region][id]))z[id]=data.zones[region][id];});
        if(Object.keys(z).length)zones[region]=z;
      });
      if(Object.keys(zones).length)out.zones=zones;
    }
    return out;
  }
  function sanitizeTable(raw){
    const table={};
    KINDS.forEach(kind=>{
      table[kind]={};
      const src=raw&&raw[kind];
      if(src&&typeof src==='object')Object.keys(src).forEach(file=>{if(/^[A-Za-z0-9._\- ]{1,60}$/.test(file))table[kind][file]=sanitizeEntry(src[file]);});
    });
    return table;
  }

  let dev=false;try{dev=!!window.BRICKWORLD_DEV;}catch(e){}
  let table=sanitizeTable(window.BRICKWORLD_ITEM_COLORS);
  if(dev){   // en mode développeur, les réglages de l'éditeur (gardés dans ce navigateur) remplacent ceux de ce fichier
    try{
      const saved=JSON.parse(localStorage.getItem(LIST_KEY)||'null');
      if(saved&&typeof saved==='object')table=sanitizeTable(saved);
    }catch(e){}
  }
  const persist=()=>{try{localStorage.setItem(LIST_KEY,JSON.stringify(table));}catch(e){}};

  // Couleurs déduites des préréglages (la première occurrence d'une pièce l'emporte).
  function derivedTable(){
    const out={};KINDS.forEach(k=>{out[k]={};});
    const list=window.BRICKWORLD_PRESETS_SOURCE||window.BRICKWORLD_PRESETS||[];
    const add=(kind,file,data)=>{if(!file)return;const key=norm(file);if(!out[kind][key])out[kind][key]=data;};
    list.forEach(p=>{
      if(!p||p.disabled)return;
      const c=p.colors||{};
      if(p.head&&isColor(p.skin))add('head',p.head,{skin:p.skin});
      if(p.torso&&isColor(c.torso)){const d={torso:c.torso};if(isColor(c.sleeves))d.sleeves=c.sleeves;add('torso',p.torso,d);}
      if(p.legs&&isColor(c.legs))add('legs',p.legs,{legs:c.legs});
      if(isColor(c.hair)){if(p.helmet)add('helmet',p.helmet,{hair:c.hair});else if(p.hair)add('hair',p.hair,{hair:c.hair});}
    });
    return out;
  }
  const findKey=(kind,file)=>{const n=norm(file);return Object.keys(table[kind]||{}).find(k=>norm(k)===n);};

  const api={
    kinds:KINDS,
    // Couleurs par défaut d'un élément, ou null s'il n'en a pas.
    get(kind,file){
      if(!table[kind]||!file||file==='none')return null;
      const key=findKey(kind,file);
      let entry=key!==undefined?table[kind][key]:derivedTable()[kind][norm(file)];
      if(!entry||!Object.keys(entry).length)return null;
      return clone(entry);
    },
    // 'explicit' (ce fichier / éditeur), 'derived' (déduit d'un préréglage) ou 'none'.
    status(kind,file){
      if(!table[kind]||!file||file==='none')return 'none';
      const key=findKey(kind,file);
      if(key!==undefined)return Object.keys(table[kind][key]).length?'explicit':'none';
      return derivedTable()[kind][norm(file)]?'derived':'none';
    },
    // Écriture : mode développeur seulement.
    set(kind,file,data){
      if(!dev||!table[kind]||!file)return false;
      const key=findKey(kind,file);if(key!==undefined)delete table[kind][key];
      table[kind][file]=sanitizeEntry(data);persist();return true;
    },
    clear(kind,file){   // entrée vide : plus aucune couleur par défaut, même déduite d'un préréglage
      return api.set(kind,file,{});
    },
    resetDev(){try{localStorage.removeItem(LIST_KEY);}catch(e){}location.reload();},
    exportCode(){
      const H=v=>'0x'+(v>>>0).toString(16).toUpperCase().padStart(6,'0');
      const q=s=>"'"+String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'")+"'";
      const entryCode=d=>{
        const f=[];
        COLOR_KEYS.forEach(k=>{if(d[k]!=null)f.push(k+':'+H(d[k]));});
        if(d.zones){
          const z=Object.keys(d.zones).map(r=>r+':{'+Object.keys(d.zones[r]).map(id=>id+':'+H(d.zones[r][id])).join(',')+'}');
          if(z.length)f.push('zones:{'+z.join(',')+'}');
        }
        return '{'+f.join(',')+'}';
      };
      const body=KINDS.map(kind=>{
        const files=Object.keys(table[kind]).sort();
        if(!files.length)return '  '+kind+':{}';
        return '  '+kind+':{\n'+files.map(f=>'    '+q(f)+':'+entryCode(table[kind][f])).join(',\n')+'\n  }';
      }).join(',\n');
      return '// === ITEM-COLORS:DÉBUT ===\nwindow.BRICKWORLD_ITEM_COLORS={\n'+body+'\n};\n// === ITEM-COLORS:FIN ===\n';
    },
    openExport(){
      const root=document.createElement('div');
      root.style.cssText='position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;font:14px/1.35 system-ui,sans-serif';
      const win=document.createElement('div');
      win.style.cssText='width:min(760px,94vw);max-height:90vh;background:#20242b;color:#e9edf2;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:8px;box-shadow:0 12px 48px rgba(0,0,0,.6)';
      const title=document.createElement('strong');title.textContent='Couleurs par défaut des éléments : code à coller dans item-colors.js';
      const hint=document.createElement('small');hint.style.opacity='.7';
      hint.textContent='Remplacez le bloc compris entre « ITEM-COLORS:DÉBUT » et « ITEM-COLORS:FIN » en tête du fichier. Les couleurs déduites des préréglages ne sont pas incluses : elles restent automatiques.';
      const area=document.createElement('textarea');area.readOnly=true;area.value=api.exportCode();
      area.style.cssText='width:100%;height:46vh;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid #4a5361;background:#171a1f;color:inherit;font:12px/1.4 ui-monospace,Menlo,Consolas,monospace';
      const row=document.createElement('div');row.style.cssText='display:flex;gap:6px;flex-wrap:wrap';
      const btn=(text,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=text;
        b.style.cssText='font:inherit;font-size:13px;padding:5px 10px;border-radius:8px;border:1px solid #4a5361;background:#323a46;color:inherit;cursor:pointer';b.onclick=fn;row.appendChild(b);return b;};
      const copy=btn('Copier',()=>{
        area.select();
        const done=()=>{copy.textContent='Copié ✓';setTimeout(()=>{copy.textContent='Copier';},1500);};
        if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(area.value).then(done,()=>{try{document.execCommand('copy');done();}catch(e){}});
        else{try{document.execCommand('copy');done();}catch(e){}}
      });
      btn('Télécharger',()=>{
        const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([area.value],{type:'text/javascript'}));a.download='item-colors-export.js';
        document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
      });
      btn('Annuler mes modifications (dev)',()=>{if(confirm('Effacer les réglages de ce navigateur et revenir à ceux du fichier ?'))api.resetDev();});
      btn('Fermer',()=>root.remove());
      ['keydown','keyup','keypress'].forEach(type=>root.addEventListener(type,e=>{e.stopPropagation();if(type==='keydown'&&e.key==='Escape')root.remove();}));
      win.append(title,hint,area,row);root.appendChild(win);document.body.appendChild(root);area.focus();area.select();
    }
  };
  window.BrickItemColors=api;
})();
