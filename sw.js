const CACHE='era-archive-shell-v3';
const SHELL=['./','./index.html','./cloud.js'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('era-archive-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const req=event.request,u=new URL(req.url);
  if(req.method!=='GET'||u.origin!==self.location.origin)return;
  const root=new URL('./',self.location.href);
  if(![root.pathname,new URL('index.html',root).pathname,new URL('cloud.js',root).pathname].includes(u.pathname))return;
  event.respondWith(fetch(req).then(response=>{if(response.ok){const clone=response.clone();event.waitUntil(caches.open(CACHE).then(c=>c.put(req,clone)));}return response;}).catch(async()=>await caches.match(req)||await caches.match(req,{ignoreSearch:true})||(req.mode==='navigate'?await caches.match(new URL('index.html',root).href):null)||Response.error()));
});
