// scripts/chrome-scroll-performance-regression.js
const fs=require('node:fs');
const layout=fs.readFileSync('components/Layout.js','utf8');
const queue=fs.readFileSync('components/FirstTimerAttentionQueue.js','utf8');

function assert(condition,message){
  if(!condition)throw new Error('[CHROME SCROLL] '+message);
}

assert(!layout.includes("r.prefetch('/people')")&&!layout.includes("r.prefetch('/profile')"),
  'the global app must not eagerly download the People and Profile route bundles on startup.');
assert(!layout.includes("r.prefetch('/')"),
  'the global layout must not duplicate route prefetch work.');
assert((layout.match(/<Link prefetch=\{false\} href=/g)||[]).length>=3,
  'the persistent navigation links must opt out of automatic route prefetch.');
assert(layout.includes('.livingCanvas::before,.livingCanvas::after{animation:none!important;transform:none!important}'),
  'the full-screen background must not continuously animate while the user scrolls.');
assert(layout.includes('.livingCanvas::after{inset:0!important;filter:none!important;opacity:.62!important}'),
  'the full-screen ambient background must not run a full-viewport blur filter.');
assert(layout.includes('.fiducia-card{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}'),
  'repeated content cards must avoid backdrop-filter compositing.');

assert(!queue.includes('onWheel={onWheel}')&&!queue.includes('onTouchEnd={onTouchEnd}')&&
  !queue.includes('const onWheel=')&&!queue.includes('const onTouchEnd='),
  'ordinary page scroll and touch gestures must never expand the first-timer stack.');
assert(queue.includes('onClick={()=>{setExpanded(true);onExpand?.()}}'),
  'the full first-timer list must remain available through an explicit View all action.');
assert(queue.includes("limit='+(compact&&!showHistory&&!showAllItems?8:100)"),
  'the Home preview must fetch only eight rows until the operator explicitly opens the full list.');
assert(queue.includes('setInterval(poll,30000)')&&
  queue.includes("document.visibilityState!=='visible'")&&
  queue.includes('navigator.onLine===false'),
  'first-timer refresh polling must be slower and pause while hidden or offline.');
assert(queue.includes('.ftArrivalToast,.ftStackLayer,.ftStackFront,.ftVisitorNotification{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}'),
  'the first-timer stack and expanded rows must not create dozens of blurred compositing layers.');

console.log('[CHROME SCROLL] startup, stack expansion, polling and glass-layer regressions passed.');
