// Keeps the app shell on the device so it opens offline. The encrypted chanting is cached by app.js in "kunti-audio".
const VERSION='1d39e9da6d';
const SHELL='kunti-shell-'+VERSION;
const FILES=['./','index.html','style.css','app.js','manifest.webmanifest','data/vault.json','fonts/noto-deva-400.woff2','fonts/noto-deva-600.woff2','icons/icon-180.png','icons/icon-192.png','icons/icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(SHELL).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('kunti-shell-')&&n!==SHELL).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
  e.respondWith(caches.open(SHELL).then(c=>c.match(e.request.mode==='navigate'?'./':e.request,{ignoreSearch:true})).then(r=>r||fetch(e.request)));
});
