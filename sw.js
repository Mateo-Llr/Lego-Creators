// Cache du jeu. Pièces (.dat), images et bibliothèques : servies depuis le cache. Code, pages et JSON : réseau d'abord.
// Après avoir modifié ou ajouté des pièces ou des images, changer VERSION pour vider le cache.
const VERSION='jeu-v1';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(caches.keys()
  .then(keys=>Promise.all(keys.filter(k=>k!==VERSION).map(k=>caches.delete(k))))
  .then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const req=e.request,url=new URL(req.url);
  if(req.method!=='GET'||!url.protocol.startsWith('http')||req.headers.has('range'))return;
  const part=/\.(dat|ldr|mpd)$/i.test(url.pathname);
  const fixed=part||/\.(png|jpe?g|webp|glb|woff2?)$/i.test(url.pathname)||/cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net/.test(url.host);
  e.respondWith((async()=>{
    const cache=await caches.open(VERSION);
    if(fixed){const hit=await cache.match(req);if(hit)return hit;}
    try{
      // Code et JSON : revalidés auprès du serveur, pour ne pas recevoir une ancienne copie du cache HTTP du navigateur.
      const res=await fetch(req,fixed?undefined:{cache:'no-cache'});
      // Serveur en panne : la dernière copie connue vaut mieux qu'une page d'erreur.
      if(res.status>=500){const hit=await cache.match(req);if(hit)return hit;}
      // Les 404 des pièces sont gardés aussi : le chargeur LDraw essaie plusieurs dossiers à chaque partie.
      if(res.status===200||res.type==='opaque'||(part&&res.status===404))e.waitUntil(cache.put(req,res.clone()).catch(()=>{}));
      return res;
    }catch(err){const hit=await cache.match(req);if(hit)return hit;throw err;}
  })());
});
