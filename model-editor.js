// Éditeur de modèles. API : ModelEditor.open(model, async ({name,specs}) => bool)
(()=>{
  'use strict';
  const FRONT=new THREE.Vector3(0,0,1);   // sens « avant » montré par la flèche
  const AX=['X','Y','Z'],RAD=Math.PI/180;
  const css=document.createElement('style');
  css.textContent=`
.me{width:min(960px,96vw);height:min(640px,94vh);padding:0;border:0;border-radius:8px;background:#0A3463;color:#fff;font:13px system-ui,sans-serif}
.me[open]{display:grid;grid-template-columns:1fr 280px;grid-template-rows:minmax(0,1fr)}
.me::backdrop{background:rgba(0,0,0,.6)}
.me canvas{width:100%;height:100%;display:block;background:#1a2132;touch-action:none;cursor:grab}
.me aside{overflow:auto;padding:12px}
.me fieldset{border:0;border-top:1px solid #6074A1;margin:12px 0 0;padding:8px 0 0}
.me .r{display:flex;gap:4px;align-items:center;margin:4px 0}
.me input,.me button{font:inherit;border:0;border-radius:4px;padding:6px;min-width:0}
.me input{flex:1;width:100%}.me input[type=color]{height:30px;padding:0}
.me button{background:#6074A1;color:#fff;cursor:pointer}.me button.ok{background:#237841;flex:1}
@media(max-width:640px){.me[open]{grid-template-columns:1fr;grid-template-rows:45% 55%}}`;
  document.head.appendChild(css);

  // Mise à plat : la verticale (tenons) partagée par le plus de pièces redevient la verticale du monde.
  function analyze(specs){
    const V=()=>new THREE.Vector3(),Y=new THREE.Vector3(0,1,0);
    const list=specs.filter(s=>Array.isArray(s.matrix)&&s.matrix.length===16).map(s=>{
      const m=new THREE.Matrix4().fromArray(s.matrix);
      return {x:V().setFromMatrixColumn(m,0).normalize(),up:V().setFromMatrixColumn(m,1).normalize()};
    });
    const none={tilt:0,q:new THREE.Quaternion(),specs};
    if(!list.length)return none;
    const mode=(arr,same)=>{let best,n=0;arr.forEach(a=>{const c=arr.filter(b=>same(a,b)).length;if(c>n){n=c;best=a;}});return {best,n};};
    const {best:up,n}=mode(list.map(p=>p.up),(a,b)=>a.dot(b)>.9995);
    // Sans nette majorité, on ne bascule jamais le modèle sur une autre face : on redresse vers l'axe le plus proche.
    let target=Y;
    if(n/list.length<.6){
      const k=[0,1,2].sort((a,b)=>Math.abs(up.getComponent(b))-Math.abs(up.getComponent(a)))[0];
      target=V().setComponent(k,Math.sign(up.getComponent(k)));
    }
    const q=new THREE.Quaternion().setFromUnitVectors(up,target);
    // Puis on recale le cap sur le quart de tour le plus proche.
    const quarter=Math.PI/2,yaws=list.filter(p=>p.up.dot(up)>.9995).map(p=>{
      const x=p.x.clone().applyQuaternion(q),t=target.y?Math.atan2(-x.z,x.x):target.x?Math.atan2(-x.y,x.z):Math.atan2(-x.x,x.y);
      return t-Math.round(t/quarter)*quarter;
    });
    const yaw=mode(yaws,(a,b)=>Math.abs(a-b)<.01).best||0;
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(target,-yaw));
    const tilt=2*Math.acos(Math.min(1,Math.abs(q.w)))*180/Math.PI;
    if(tilt<.5)return none;
    const p=V().setFromMatrixPosition(new THREE.Matrix4().fromArray(specs[0].matrix));
    const T=new THREE.Matrix4().makeTranslation(p.x,p.y,p.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q))
      .multiply(new THREE.Matrix4().makeTranslation(-p.x,-p.y,-p.z));
    const out=specs.map(s=>Array.isArray(s.matrix)&&s.matrix.length===16?{...s,matrix:T.clone().multiply(new THREE.Matrix4().fromArray(s.matrix)).toArray()}:s);
    out[0]={...out[0],oriented:true};
    return {tilt,q,specs:out};
  }

  async function open(model,onSave){
    const source=JSON.parse(JSON.stringify(model.specs||[model.spec]));
    let items=[];
    const d=document.createElement('dialog');d.className='me';
    const row=(key,label,step)=>`<div class="r"><b>${label}</b>${AX.map((a,i)=>`<input type="number" step="${step}" data-k="${key}" data-i="${i}" aria-label="${label} ${a}" title="${a}">`).join('')}</div>`;
    const quick=AX.map((a,i)=>`<button data-q="${i}">${a} +90°</button>`).join('');
    d.innerHTML=`<canvas></canvas><aside>
<input class="name" maxlength="64" aria-label="Nom du modèle">
<p>La flèche jaune indique l’avant. Tourne le modèle pour l’aligner dessus.</p>
<fieldset><legend>Modèle entier</legend><div class="r"><button data-a="level">Mettre à plat</button><button data-a="mirror">Inverser en miroir</button></div>${row('g','Rotation (X Y Z)',1)}<div class="r">${quick}</div></fieldset>
<fieldset><legend>Pièces choisies : <span class="n">0</span></legend>
<p>Clic : choisir. Maj + clic : ajouter.</p>
<div class="r"><button data-a="same">Toutes les identiques</button><button data-a="none">Aucune</button></div>
${row('r','Rotation',1)}${row('t','Position',.1)}
<div class="r">Couleur <input type="color" data-k="c"></div></fieldset>
<fieldset><div class="r"><button data-a="reset">Réinitialiser</button><button data-a="orig">Modèle d’origine</button></div>
<div class="r"><button data-a="cancel">Annuler</button><button class="ok" data-a="save">Enregistrer</button></div><p class="msg"></p></fieldset></aside>`;
    document.body.appendChild(d);
    const q=s=>d.querySelector(s),canvas=q('canvas'),msg=t=>q('.msg').textContent=t;
    q('.name').value=model.name||'';
    ['pointerdown','pointerup','mousedown','mouseup','click','wheel','contextmenu','touchstart'].forEach(t=>d.addEventListener(t,e=>e.stopPropagation()));
    const keys=e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();close();}};
    addEventListener('keydown',keys,true);
    d.showModal();

    const gl=new THREE.WebGLRenderer({canvas,antialias:true});
    if(typeof renderer!=='undefined'&&'outputEncoding' in renderer)gl.outputEncoding=renderer.outputEncoding;
    const scene=new THREE.Scene(),cam=new THREE.PerspectiveCamera(35,1,.1,2000),group=new THREE.Group();
    const sun=new THREE.DirectionalLight(0xffffff,.8);sun.position.set(-1,2,1);
    scene.add(new THREE.HemisphereLight(0xffffff,0x334466,.7),sun,group);
    const center=new THREE.Vector3(),g=[0,0,0],sel=new Set();
    let yaw=.7,pitch=.5,dist=20,helpers=[],grid=null,arrow=null,closed=false;

    function close(){
      if(closed)return;closed=true;
      removeEventListener('keydown',keys,true);
      items.forEach(it=>it.mats.forEach(m=>m.dispose()));
      gl.dispose();gl.forceContextLoss();d.remove();
    }
    function draw(){
      if(closed)return;
      const w=canvas.clientWidth,h=canvas.clientHeight;
      gl.setPixelRatio(Math.min(devicePixelRatio,2));gl.setSize(w,h,false);cam.aspect=w/h;cam.updateProjectionMatrix();
      cam.position.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)).multiplyScalar(dist).add(center);
      cam.lookAt(center);gl.render(scene,cam);
    }
    const euler=a=>new THREE.Euler(a[0]*RAD,a[1]*RAD,a[2]*RAD);
    const about=(c,a)=>new THREE.Matrix4().makeTranslation(c.x,c.y,c.z)
      .multiply(new THREE.Matrix4().makeRotationFromEuler(euler(a)))
      .multiply(new THREE.Matrix4().makeTranslation(-c.x,-c.y,-c.z));
    // matrice finale = rotation globale · déplacement · rotation propre · origine
    function update(){
      const G=about(center,g);
      items.forEach(it=>{
        it.o.matrix.copy(G).multiply(new THREE.Matrix4().makeTranslation(...it.t)).multiply(about(it.c,it.r)).multiply(it.m0);
        it.o.matrixWorldNeedsUpdate=true;
      });
      group.updateMatrixWorld(true);
      helpers.forEach(h=>scene.remove(h));
      helpers=[...sel].map(it=>{const h=new THREE.BoxHelper(it.o,0xF2CD37);scene.add(h);return h;});
      const box=new THREE.Box3().setFromObject(group),size=box.getSize(new THREE.Vector3()),span=Math.max(size.x,size.z,4);
      if(grid)scene.remove(grid,arrow);
      const n=Math.ceil(span)*2+4;
      grid=new THREE.GridHelper(n,n,0x6074A1,0x34415c);grid.position.set(center.x,box.min.y,center.z);
      arrow=new THREE.ArrowHelper(FRONT,grid.position,span*.5+3,0xF2CD37,1.5,1);
      scene.add(grid,arrow);draw();
    }
    function fields(){
      const first=[...sel][0];
      d.querySelectorAll('input[data-k]').forEach(f=>{
        const k=f.dataset.k;
        f.disabled=k!=='g'&&!first;
        if(k==='c')f.value='#'+(first?first.color:0).toString(16).padStart(6,'0');
        else f.value=k==='g'?g[f.dataset.i]:first?first[k][f.dataset.i]:'';
      });
      q('.n').textContent=sel.size;
    }
    async function makeObject(it){
      const o=await BrickBuilder.previewObject(it.spec.id,it.color),mats=[];
      o.traverse(n=>{if(n.isMesh)mats.push(...[].concat(n.material));});
      o.matrixAutoUpdate=false;o.userData.item=it;
      return {o,mats};
    }
    async function load(specs){
      items.forEach(it=>{group.remove(it.o);it.mats.forEach(m=>m.dispose());});
      items=[];sel.clear();g.fill(0);
      for(const spec of specs){
        const it={spec,color:spec.color??0xffffff,m0:new THREE.Matrix4().fromArray(spec.matrix),r:[0,0,0],t:[0,0,0]};
        Object.assign(it,await makeObject(it));
        if(closed)return;
        it.o.matrix.copy(it.m0);it.o.updateMatrixWorld(true);
        it.c=new THREE.Box3().setFromObject(it.o).getCenter(new THREE.Vector3());
        items.push(it);group.add(it.o);
      }
      const box=new THREE.Box3().setFromObject(group);
      box.getCenter(center);dist=box.getSize(new THREE.Vector3()).length()*1.8+8;
      fields();update();
      const tilt=analyze(specs).tilt;
      msg(tilt?'Ce modèle penche de '+tilt.toFixed(1)+'°. « Mettre à plat » le redresse.':'');
    }
    async function recolor(hex){
      for(const it of sel){
        it.color=hex;
        const next=await makeObject(it);
        if(closed)return;
        group.remove(it.o);it.mats.forEach(m=>m.dispose());
        Object.assign(it,next);group.add(it.o);
      }
      update();
    }
    d.addEventListener('input',e=>{
      const k=e.target.dataset.k,i=+e.target.dataset.i,v=Number(e.target.value);
      if(!k||k==='c'||!Number.isFinite(v))return;
      if(k==='g')g[i]=v;else sel.forEach(it=>it[k][i]=v);
      update();
    });
    q('[data-k=c]').addEventListener('change',e=>recolor(parseInt(e.target.value.slice(1),16)));
    d.addEventListener('click',async e=>{
      const b=e.target.closest('button');if(!b)return;
      const a=b.dataset.a;
      if(b.dataset.q){
        // quart de tour autour d'un axe du monde, même si le modèle est déjà incliné
        const axis=new THREE.Vector3().setComponent(+b.dataset.q,1);
        const next=new THREE.Quaternion().setFromAxisAngle(axis,Math.PI/2).multiply(new THREE.Quaternion().setFromEuler(euler(g)));
        const n=new THREE.Euler().setFromQuaternion(next);
        [n.x,n.y,n.z].forEach((x,i)=>g[i]=Math.round(x/RAD*100)/100);
      }
      if(a==='level'){
        const r=analyze(items.map(it=>({matrix:it.o.matrix.toArray()})));
        const n=new THREE.Euler().setFromQuaternion(r.q.clone().multiply(new THREE.Quaternion().setFromEuler(euler(g))));
        [n.x,n.y,n.z].forEach((x,i)=>g[i]=Math.round(x/RAD*1000)/1000);
        msg(r.tilt?'Modèle redressé de '+r.tilt.toFixed(1)+'°.':'Le modèle est déjà à plat.');
      }
      if(a==='cancel')return close();
      if(a==='mirror'){
        // on inverse ce qui est affiché (retouches comprises) ; « Réinitialiser » revient en arrière
        const save=q('[data-a=save]'),current=items.map(it=>({...it.spec,color:it.color,matrix:it.o.matrix.toArray()}));
        b.disabled=save.disabled=true;msg('Inversion…');
        try{
          const {specs,doubtful}=await BrickBuilder.mirrorSpecs(current);
          if(closed)return;
          await load(specs);
          msg('Modèle inversé (gauche ↔ droite).'+(doubtful?' '+doubtful+' pièce(s) sans jumelle exacte : à vérifier.':''));
          save.disabled=false;
        }catch(err){msg('Miroir impossible : '+err.message);save.disabled=false;}
        b.disabled=false;
        return;
      }
      if(a==='none')sel.clear();
      if(a==='same'){const ids=new Set([...sel].map(it=>it.spec.id));items.forEach(it=>ids.has(it.spec.id)&&sel.add(it));}
      if(a==='reset')return load(source).catch(err=>msg(err.message));
      if(a==='orig')return load(model.original||source).catch(err=>msg(err.message));
      if(a==='save'){
        b.disabled=true;msg('Enregistrement…');
        const specs=items.map(it=>({...it.spec,color:it.color,matrix:it.o.matrix.toArray()}));
        specs[0].oriented=true;   // le placement respecte cette orientation
        if(await onSave({name:q('.name').value.trim()||model.name,specs}))close();
        else{b.disabled=false;msg('Échec de l’enregistrement.');}
        return;
      }
      fields();update();
    });
    let drag=null;
    canvas.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,moved:0};canvas.setPointerCapture(e.pointerId);};
    canvas.onpointermove=e=>{
      if(!drag)return;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      drag.x=e.clientX;drag.y=e.clientY;drag.moved+=Math.abs(dx)+Math.abs(dy);
      yaw-=dx*.01;pitch=Math.max(-1.5,Math.min(1.5,pitch+dy*.01));draw();
    };
    canvas.onpointerup=e=>{
      const click=drag&&drag.moved<5;drag=null;
      if(!click)return;
      const r=canvas.getBoundingClientRect(),ray=new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),cam);
      let n=(ray.intersectObjects(group.children,true)[0]||{}).object;
      while(n&&!n.userData.item)n=n.parent;
      if(!e.shiftKey)sel.clear();
      if(n)sel.add(n.userData.item);
      fields();update();
    };
    canvas.onwheel=e=>{e.preventDefault();dist=Math.max(3,dist*(e.deltaY>0?1.1:.9));draw();};
    try{await load(source);}catch(err){msg('Chargement impossible : '+err.message);q('[data-a=save]').disabled=true;}
  }
  window.ModelEditor={open,analyze};
})();
