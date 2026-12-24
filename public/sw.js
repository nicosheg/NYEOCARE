const CACHE='nyeocare-static-v10',APP_SHELL='/',STATIC_PREFIXES=['/_next/static/','/icons/'],OFFLINE_PATHS=['/offline.html','/manifest.json'];
self.addEventListener('install',event=>{event.waitUntil((async()=>{const cache=await caches.open(CACHE);await cache.addAll([...OFFLINE_PATHS,APP_SHELL]);await self.skipWaiting()})())});
self.addEventListener('activate',event=>{event.waitUntil((async()=>{const keys=await caches.keys();await Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)));await self.clients.claim()})())});
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET')return;
 const url=new URL(event.request.url);if(url.origin!==self.location.origin)return;
 if(event.request.mode==='navigate'&&url.pathname==='/'){
  const network=fetch(event.request).then(async response=>{
   if(response.ok){const cache=await caches.open(CACHE);await cache.put(APP_SHELL,response.clone())}
   return response;
  }).catch(()=>null);
  event.waitUntil(network.then(()=>undefined));
  event.respondWith((async()=>{
   const cached=await caches.match(APP_SHELL);
   const response=await Promise.race([network,new Promise(resolve=>setTimeout(()=>resolve(null),3500))]);
   if(response)return response;
   if(cached)return cached;
   return (await caches.match('/offline.html'))||new Response('NYEOCARE is offline. Reconnect and try again.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
  })());
  return;
 }
 if(event.request.mode==='navigate'){
  event.respondWith((async()=>{try{return await fetch(event.request)}catch{return (await caches.match('/offline.html'))||new Response('NYEOCARE is offline.',{status:503})}})());
  return;
 }
 if(url.pathname==='/manifest.json'||STATIC_PREFIXES.some(prefix=>url.pathname.startsWith(prefix))){
  event.respondWith((async()=>{const cache=await caches.open(CACHE),cached=await cache.match(event.request);if(cached)return cached;const response=await fetch(event.request);if(response.ok)await cache.put(event.request,response.clone());return response})());
 }
});