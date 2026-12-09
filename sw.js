const CACHE='era-archive-shell-v4';
const ROOT=new URL('./',self.location.href);
const SHELL=['./','./index.html','./cloud-v7.js'];
const PATHS=new Set(SHELL.map(p=>new URL(p,ROOT).pathname));
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const c=await caches.open(CACHE);
  await c.addAll(SHELL.map(p=>new Request(new URL(p,ROOT),{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await Promise.all((await caches.keys()).filter(k=>k.startsWith('era-archive-shell-')&&k!==CACHE).map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const req=event.request,u=new URL(req.url);
  if(req.method!=='GET'||u.origin!==ROOT.origin||!PATHS.has(u.pathname))return;
  event.respondWith((async()=>{
    const c=await caches.open(CACHE);
    try{
      const response=await fetch(req,{cache:'reload'});
      if(!response.ok)throw Error('HTTP '+response.status);
      try{await c.put(req,response.clone());}catch{}
      return response;
    }catch{
      return await c.match(req)||await c.match(req,{ignoreSearch:true})||(req.mode==='navigate'?await c.match(new URL('index.html',ROOT).href):null)||Response.error();
    }
  })());
});
