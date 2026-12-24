// scripts/low-network-startup-regression.js
const fs=require('node:fs');
const field=fs.readFileSync('components/FieldModeRuntime.js','utf8');
const home=fs.readFileSync('pages/index.js','utf8');
const serviceWorker=fs.readFileSync('public/sw.js','utf8');

function assert(condition,message){if(!condition)throw new Error(message)}

assert(field.includes('registerServiceWorker();'),'The global runtime must actually register the service worker.');
assert(serviceWorker.includes("const CACHE='nyeocare-static-v10'"),'The offline cache must rotate for this recovery release.');
assert(serviceWorker.includes("event.request.mode==='navigate'&&url.pathname==='/'"),'The cached application shell must be limited to the Home route.');
assert(serviceWorker.includes('setTimeout(()=>resolve(null),3500)'),'A slow navigation must fall back to the cached shell instead of waiting indefinitely.');
assert(serviceWorker.includes("STATIC_PREFIXES=['/_next/static/','/icons/']"),'Only static assets may use the service-worker asset cache.');
assert(!serviceWorker.includes("url.pathname.startsWith('/api/')"),'Authenticated API responses must never be cached by the service worker.');
assert(!home.includes('if(loading)return <Layout>'),'Home must not hide every tool behind an indefinite loading screen.');
assert(!home.includes('if(!data)return <Layout>'),'A failed Home bootstrap must not replace the application with a dead-end screen.');
assert(home.includes("{data&&<WorkToday"),'ARIA Today must remain conditional on successfully loaded data.');
assert(home.includes("!data&&<section role=\"status\" aria-live=\"polite\""),'A degraded connection must be explained without hiding core tools.');
assert(home.includes('ActionButton title={live?\'Attendance · LIVE\':\'Attendance\'}'),'Attendance must remain reachable while the Home bootstrap is unavailable.');

console.log('[LOW NETWORK STARTUP] regression checks passed.');
