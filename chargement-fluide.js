// Prépare à l'avance, par petites tranches, le calcul le plus lourd du chargement en ville :
// le relief demandé par le découpage des parcelles (cityLots → groundIsCityLevel → cellL).
// Sans cela il est fait d'un seul bloc dans createExtensionChunk(), d'où les « [Zone lente] terrain ».
(()=>{
'use strict';
const BUDGET=3;   // ms par image
function* warm(cx,cz){
  const sx=cx*CS,sz=cz*CS;
  for(const c of chunkCities(cx,cz)){
    const cix=c.cx+HALF,ciz=c.cz+HALF;
    for(let bj=Math.floor((sz-ciz)/CITY_PITCH)-1;bj<=Math.floor((sz+CS-ciz)/CITY_PITCH)+1;bj++)
      for(let bi=Math.floor((sx-cix)/CITY_PITCH)-1;bi<=Math.floor((sx+CS-cix)/CITY_PITCH)+1;bi++){
        if(cityLotMemo.has(c.gx+','+c.gz+','+bi+','+bj))continue;
        const x0=cix+bi*CITY_PITCH,z0=ciz+bj*CITY_PITCH;
        for(let z=z0>>5;z<=(z0+CITY_PITCH)>>5;z++)for(let x=x0>>5;x<=(x0+CITY_PITCH)>>5;x++)
          if(!levelCache.has((x+32768)*65536+(z+32768))){extLevels(x,z);yield;}
        cityLots(c,bi,bj);yield;
      }
  }
}
const done=new Set();let task=null;
function loop(){
  requestAnimationFrame(loop);
  if(!worldReady||!cacheOn||window.__worldLoading)return;
  const end=performance.now()+BUDGET;
  while(performance.now()<end){
    if(!task){
      // les prochaines zones de la file, en laissant la première au chargement en cours
      const job=chunkQueue.slice(1,16).find(j=>!done.has(j.key));if(!job)return;
      if(done.size>3000)done.clear();
      done.add(job.key);task=warm(job.cx,job.cz);
    }
    if(task.next().done)task=null;
  }
}
requestAnimationFrame(loop);
})();
