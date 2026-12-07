// Bibliothèque de modèles : montée par BuildMenu après la création du catalogue.
(()=>{
  'use strict';
  const KEY='brickworld.models.v2';
  let models=[];try{const v=JSON.parse(localStorage.getItem(KEY)||'[]');if(Array.isArray(v))models=v;}catch(_){}
  let host=null,root=null,mode=null,pointA=null;
  const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(models));return true;}catch(e){console.error('[Bibliothèque]',e);alert('Stockage local saturé : impossible de sauvegarder ce modèle.');return false;}};
  const button=(label,fn,cls='')=>{const b=document.createElement('button');b.type='button';b.className='library-button '+cls;b.textContent=label;b.addEventListener('click',fn);return b;};
  function mount(target){
    if(!target||root&&root.isConnected)return;
    host=target;
    root=document.createElement('section');root.className='library-tools';
    const launch=button('▣  Ma bibliothèque · sauvegarder / importer',()=>{panel.hidden=!panel.hidden;if(!panel.hidden){render();say('Choisis une action ou importe un modèle existant.');}},'library-launch');
    const panel=document.createElement('div');panel.className='library-panel';panel.hidden=true;
    panel.innerHTML='<div class="library-head"><div><h3>Ma bibliothèque de modèles</h3><p>Conserve des objets physiques ou des zones de terrain dans ce navigateur.</p></div></div><div class="library-actions"></div><p class="library-status" role="status" aria-live="polite">Choisis une action.</p><div class="library-list"></div>';
    root.append(launch,panel);target.append(root);
    const actions=panel.querySelector('.library-actions'),status=panel.querySelector('.library-status'),list=panel.querySelector('.library-list');
    const say=t=>status.textContent=t;
    actions.append(button('＋ Sauvegarder un objet physique',()=>{mode='part';pointA=null;say('Clique directement sur une pièce construite dans le monde.');},'primary'),button('▧ Sauvegarder une zone de terrain',()=>{mode='terrain';pointA=null;say('Clique sur le terrain pour définir le point A, puis clique sur le point B.');},'primary'),button('Terminer la sélection',()=>{mode=null;pointA=null;say('Sélection terminée.');}),button('Fermer',()=>{panel.hidden=true;mode=null;pointA=null;}));
    function render(){list.textContent='';if(!models.length){const empty=document.createElement('p');empty.className='library-empty';empty.textContent='Aucun modèle sauvegardé pour le moment.';list.append(empty);return;}
      models.forEach((m,i)=>{const row=document.createElement('article');row.className='library-row';const info=document.createElement('div');info.className='library-info';const title=document.createElement('strong');title.textContent=m.name;const meta=document.createElement('small');meta.textContent=(m.kind==='assembly'||m.kind==='part'?'Assemblage · '+(m.specs?m.specs.length:1)+' briques':'Zone de terrain')+' · '+new Date(m.created||Date.now()).toLocaleDateString();info.append(title,meta);row.append(info,button('Utiliser',()=>importModel(m), 'primary'),button('Exporter',()=>exportModel(m),'secondary'),button('Supprimer',()=>{if(!confirm('Supprimer « '+m.name+' » de la bibliothèque ?'))return;models.splice(i,1);save();render();},'danger'));list.append(row);});
const importBtn=button('Importer un fichier',()=>importFromFile(),'primary');importBtn.style.background='#2e7d32';importBtn.style.borderColor='#2e7d32';list.append(importBtn);
function exportModel(m){const blob=new Blob([JSON.stringify(m,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=(m.name||'modele')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
function importFromFile(){const inp=document.createElement('input');inp.type='file';inp.accept='application/json,.json';inp.onchange=()=>{const f=inp.files&&inp.files[0];if(!f)return;const r=new FileReader();r.onload=()=>{try{const m=JSON.parse(r.result);if(!m||typeof m!=='object')throw new Error('invalid');models.push(m);if(save()){render();say('Modèle importé : '+(m.name||'sans nom'));}}catch(e){say('Import impossible : fichier invalide.');}};r.readAsText(f);};inp.click();}
    }
    function askName(fallback){const value=prompt('Nom du modèle :',fallback);return value&&value.trim()?value.trim().slice(0,64):null;}
    function savePart(object){
      const members=window.BrickBuilder&&typeof BrickBuilder.getConnectedParts==='function'
        ?BrickBuilder.getConnectedParts(object):[object];
      const unique=[...new Set((members&&members.length?members:[object]).filter(o=>o&&o.userData&&o.userData.partId))];
      if(!unique.length){say('Aucune brique de construction valide dans cet assemblage.');return;}
      scene.updateMatrixWorld(true);
      const specs=unique.map(o=>{
        o.updateWorldMatrix(true,false);
        return {kind:'part',id:o.userData.partId,color:(o.userData.partColor==null?0xffffff:o.userData.partColor),matrix:o.matrixWorld.toArray()};
      });
      const name=askName(unique.length>1?'Assemblage ('+unique.length+' briques)':(unique[0].userData.partName||unique[0].userData.partId));
      if(!name)return;
      models.push({kind:'assembly',name,created:Date.now(),specs});
      if(save()){render();say('Assemblage sauvegardé : '+unique.length+' briques.');}
      mode=null;
    }
    function groundPoint(ray){if(typeof rayTerrain==='function')return rayTerrain(ray,500);return null;}
    function saveTerrain(a,b){const minX=Math.min(a.x,b.x),maxX=Math.max(a.x,b.x),minZ=Math.min(a.z,b.z),maxZ=Math.max(a.z,b.z);if(maxX-minX<.1||maxZ-minZ<.1){say('La zone est trop petite : éloigne davantage les points A et B.');return;}const step=.5,w=Math.min(101,Math.max(2,Math.ceil((maxX-minX)/step)+1)),h=Math.min(101,Math.max(2,Math.ceil((maxZ-minZ)/step)+1)),heights=[];for(let z=0;z<h;z++)for(let x=0;x<w;x++){const wx=minX+(maxX-minX)*x/(w-1),wz=minZ+(maxZ-minZ)*z/(h-1);heights.push(typeof BrickBuilder.getStaticGroundHeight==='function'?BrickBuilder.getStaticGroundHeight(wx,0,wz):a.y);}const name=askName('Morceau de terrain');if(!name)return;models.push({kind:'terrain',name,created:Date.now(),terrain:{minX,minZ,maxX,maxZ,w,h,heights}});if(save()){render();say('Zone de terrain sauvegardée.');}mode=null;pointA=null;}
    function importModel(m){
      if(m.kind==='assembly'||m.kind==='part'){
        const specs=JSON.parse(JSON.stringify(m.specs||(m.spec?[m.spec]:[])));
        if(!specs.length){say('Ce modèle ne contient aucune brique.');return;}
        if(!window.BrickBuilder||typeof BrickBuilder.prepareAssembly!=='function'){
          say('Le système de placement des assemblages est indisponible.');return;
        }
        // Le prévisualiseur d'assemblage est piloté par le mode construction :
        // l'activer avant de préparer le ghost évite un import silencieux hors mode B.
        if(typeof window.setBuildMode==='function')window.setBuildMode(true);
        const importButton=list.querySelectorAll('.library-row button.primary');
        importButton.forEach(b=>b.disabled=true);
        say('Préparation de '+specs.length+' briques…');
        BrickBuilder.prepareAssembly(specs).then(ok=>{
          importButton.forEach(b=>b.disabled=false);
          if(ok){
            mode=null;pointA=null;
            say('Modèle prêt : '+specs.length+' briques. Déplace la souris dans le monde puis clique pour poser tout l’assemblage. Le panneau peut rester ouvert.');
          }else{
            const missing=specs.filter(s=>!BrickBuilder.list().some(p=>p.id===s.id)).map(s=>s.id);
            say(missing.length?'Import impossible : pièces absentes du catalogue ('+missing.join(', ')+').':'Import impossible : vérifie les identifiants, couleurs et matrices du modèle.');
          }
        }).catch(e=>{importButton.forEach(b=>b.disabled=false);say('Erreur de préparation : '+(e&&e.message||e));console.error('[Bibliothèque] import',e);});
      }
      else{const t=m.terrain,g=new THREE.BufferGeometry(),v=[],idx=[],x0=(window.pl&&pl.x||0)+3,z0=(window.pl&&pl.z||0)+3;for(let z=0;z<t.h;z++)for(let x=0;x<t.w;x++)v.push(x0+(t.maxX-t.minX)*x/(t.w-1),t.heights[z*t.w+x],z0+(t.maxZ-t.minZ)*z/(t.h-1));for(let z=0;z<t.h-1;z++)for(let x=0;x<t.w-1;x++){const a=z*t.w+x,b=a+1,c=a+t.w,d=c+1;idx.push(a,c,b,b,c,d);}g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));g.setIndex(idx);g.computeVertexNormals();const mesh=new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:0x58ab41,roughness:1,side:THREE.DoubleSide}));mesh.receiveShadow=true;mesh.userData.savedTerrain=true;scene.add(mesh);say('Zone importée sous forme de relief visuel. Les collisions de terrain sauvegardé ne sont pas encore prises en charge.');}}
    function onPick(e){if(!mode||panel.hidden||e.button!==0||e.target!==renderer.domElement)return;e.preventDefault();e.stopPropagation();const rc=new THREE.Raycaster(),mouse=new THREE.Vector2(e.clientX/innerWidth*2-1,-(e.clientY/innerHeight)*2+1);rc.setFromCamera(mouse,cam);
      if(mode==='part'){const roots=BrickBuilder.getPlacedObjects(),hit=rc.intersectObjects(roots,true)[0];if(!hit){say('Aucun objet physique touché. Clique sur une pièce construite.');return;}let object=hit.object;while(object&&!object.userData.partPlacement)object=object.parent;if(!object){say('Objet non sauvegardable individuellement.');return;}savePart(object);}
      else{const hit=groundPoint(rc.ray);if(!hit){say('Clique sur le terrain pour définir les points.');return;}const p=hit.point.clone();if(!pointA){pointA=p;say('Point A enregistré. Clique maintenant sur le point B.');}else saveTerrain(pointA,p);}}
    renderer.domElement.addEventListener('pointerup',onPick,true);
    render();
  }
  window.BrickLibrary=Object.freeze({mount});
  // BuildMenu crée le catalogue de façon asynchrone ; si le script arrive après, il attend l'appel mount.
})();
