/**
 * Zplitz Service Worker
 * - Cache static assets (HTML, manifest, icons)
 * - Cache CDN assets (Tailwind, Lucide, Chart.js, Fonts)
 * - Network-only for Firebase Realtime Database calls (offline behavior handled in app code)
 *
 * Update CACHE_VERSION เมื่อ deploy ใหม่ที่มีการเปลี่ยนแปลง — browser จะ download ใหม่หมด
 */

const CACHE_VERSION = 'v4.71.09';
const CACHE_NAME = 'zplitz-' + CACHE_VERSION;
const STATIC_CACHE = 'zplitz-static-v1';

// Never activate a worker whose cached page still belongs to an older build.
const ROOT_URL = new URL('./', self.registration.scope);
const INDEX_URL = new URL('index.html', ROOT_URL);
const MANIFEST_URL = new URL('manifest.json', ROOT_URL);

async function fetchMatchingShell() {
  const source = new URL(INDEX_URL);
  source.searchParams.set('__zplitz_build', CACHE_VERSION);
  const response = await fetch(source, {cache: 'reload'});
  if (!response.ok || !((await response.clone().text()).includes(
      '<meta name="zplitz-build" content="' + CACHE_VERSION + '">'))) {
    throw new Error('Zplitz page build is not ready: ' + CACHE_VERSION);
  }
  return response;
}

const brandKey=new URL('current-logo',ROOT_URL).href;
self.addEventListener('message',event=>{
  if(event.data?.type!=='zp-brand'||!['classic','flow'].includes(event.data.value))return;
  event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.put(brandKey,new Response(event.data.value))));
});
async function notifyWithBrand(title,options){
  try{
    const cached=await (await caches.open(CACHE_NAME)).match(brandKey);
    if(!cached||await cached.text()!=='classic')options.icon=new URL('silk-orange-192.png?v=champagne1',ROOT_URL).href;
  }catch{}
  return self.registration.showNotification(title,options);
}
self.addEventListener('install', (event) => {
  // Create this version's cached shell only after the matching HTML is available.
  // Keep the previous worker active if Pages is still serving an older build.
  event.waitUntil((async () => {
    const shell = await fetchMatchingShell();
    const cache = await caches.open(CACHE_NAME);
    await cache.add(new Request(MANIFEST_URL, {cache: 'reload'}));
    await cache.addAll(["silk-orange.webmanifest","silk-orange-192.png?v=champagne1","silk-orange-512.png?v=champagne1","silk-orange-splash-poster.png?v=champagne1","icon-192.png","icon-512.png"].map(path=>new URL(path,ROOT_URL).href));
    await Promise.all([cache.put(ROOT_URL, shell.clone()), cache.put(INDEX_URL, shell)]);
    await cache.add(new URL('silk-champagne-frames.webp',ROOT_URL).href).catch(()=>{});
  })());
});

async function serveAppShell() {
  const cache = await caches.open(CACHE_NAME);
  const stored = await cache.match(INDEX_URL);
  if (stored) return stored;
  const shell = await fetchMatchingShell();
  await cache.put(INDEX_URL, shell.clone());
  return shell;
}

// รับคำสั่งจากแอป
self.addEventListener('message', (event) => {
  if (!event.data) return;
  // ผู้ใช้กด "อัปเดตเลย" → activate SW ใหม่ทันที
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  // แอปถามเวอร์ชันที่ทำงานอยู่จริง → ตอบกลับทาง port ที่ส่งมา
  if (event.data.type === 'GET_VERSION') {
    const port = event.ports && event.ports[0];
    if (port) port.postMessage({ version: CACHE_VERSION });
  }
});

// Activate event — ลบ cache เก่า
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => (k.startsWith('zplitz-') || k.startsWith('triptally-')) && k !== CACHE_NAME && k !== STATIC_CACHE)
            .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim()) // ควบคุม pages ที่เปิดอยู่ทันที
  );
});

// Fetch event — strategy ต่างกันตาม URL
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // 1. Firebase API calls — network only, ไม่ cache
  //    (ข้อมูลต้องสด, app code มี localStorage cache ของตัวเองอยู่แล้ว)
  //    (ระบุโดเมนของ Firebase ให้ชัด — อย่าใช้ googleapis.com กว้างๆ เพราะ fonts.googleapis.com ต้องผ่านกลยุทธ์ cache ด้านล่าง ไม่งั้นฟอนต์ไทยไม่โหลดตอนออฟไลน์)
  if (url.hostname.includes('firebaseio.com') ||
      url.hostname.includes('firebasedatabase.app') ||
      url.hostname === 'identitytoolkit.googleapis.com' ||
      url.hostname === 'securetoken.googleapis.com' ||
      url.hostname === 'firebaseinstallations.googleapis.com') {
    return; // ปล่อยให้ browser handle ตามปกติ
  }

  // 2. POST requests — network only (เช่นไม่น่าจะ cache POST อยู่แล้ว แต่ guard ไว้)
  if (event.request.method !== 'GET') return;

  // An invite query still needs the same verified app shell. Its URL is preserved.
  if (event.request.mode === 'navigate' && url.origin === ROOT_URL.origin &&
      (url.pathname === ROOT_URL.pathname || url.pathname === INDEX_URL.pathname)) {
    event.respondWith(serveAppShell());
    return;
  }

  // iOS video byte-range requests must reach the origin unchanged.
  if(url.origin===ROOT_URL.origin &&
    ['flow-enabled.txt','silk-orange-splash.mp4','silk-orange-loop.mp4','silk-gold-splash.mp4','silk-gold-cycle.mp4','silk-gold-waterdrop.mp4','silk-light-waterdrop.mp4','silk-bright-waterdrop.mp4','silk-pale-waterdrop.mp4','silk-pale-waterdrop-fast.mp4','silk-pale-waterdrop-2s.mp4','silk-pale-waterdrop-1p5s.mp4','silk-pale-waterdrop-1p5s-ease.mp4','silk-pale-waterdrop-1p5s-ease2.mp4','silk-pale-waterdrop-1p5s-ease3.mp4','silk-champagne-waterdrop-1p5s-ease3.mp4'].some(path=>url.pathname===new URL(path,ROOT_URL).pathname))return;
  // 3. Other same-origin assets → cache-first
  if (url.origin === location.origin) {
    event.respondWith(cacheFirst(event.request));
    return;
  }

  // 4. CDN assets (Tailwind, Lucide, Chart.js, Google Fonts) → stale-while-revalidate
  //    ใช้ของใน cache ก่อน + fetch ใหม่ background → user รู้สึกเร็ว แต่ไม่ค้างเวอร์ชันเก่านาน
  if (url.hostname.includes('cdn.tailwindcss.com') ||
      url.hostname.includes('unpkg.com') ||
      url.hostname.includes('cdn.jsdelivr.net') ||
      url.hostname.includes('fonts.googleapis.com') ||
      url.hostname.includes('fonts.gstatic.com') ||
      url.hostname.includes('www.gstatic.com')) {   // Firebase SDK
    event.respondWith(staleWhileRevalidate(event));
    return;
  }

  // 5. อื่นๆ — network first, fallback cache
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// ===== Strategies =====
async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const fresh = await fetch(request);
    // เก็บ cache ถ้า response ok
    if (fresh && fresh.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, fresh.clone());
    }
    return fresh;
  } catch (err) {
    // offline + ไม่มี cache → fallback to index.html (SPA pattern)
    const indexFallback = await caches.match('./index.html');
    if (indexFallback) return indexFallback;
    throw err;
  }
}

function staleWhileRevalidate(event) {
  const request=event.request;
  const open=caches.open(STATIC_CACHE);
  const refresh=fetch(request).then(async response=>{
    if(response?.ok || response?.type==='opaque'){
      try{await (await open).put(request,response.clone());}catch(_){}
    }
    return response;
  }).catch(()=>null);
  event.waitUntil(refresh.then(()=>{}));
  return open.then(cache=>cache.match(request)).then(async stored=>
    stored || await caches.match(request) || await refresh || Response.error());
}

// Single writer for the iOS badge: personal transfers + trips with unread pushes.
// Keep this cache separate from the versioned page cache; contents never include text.
(() => {
  const stateCache='zp-notice-state-v1';
  const badgeURL=new URL('.notice-state',self.registration.scope);
  const appURL=new URL(self.registration.scope);
  const scopeRE=/^[A-Za-z0-9_-]{43}$/, messageRE=/^[A-Za-z0-9_-]{20}$/;
  const ledgerRE=/^(?:\d{13}_[A-Za-z0-9]{1,12}|(?:mix|pay)_[A-Za-z0-9_-]{1,92})$/;
  const pushAge=2*86400000;
  let ops=Promise.resolve();
  const empty=()=>({settlement:0,rooms:{},read:{}});
  function sameClient(source){
    try {
      const u=new URL(source.url);
      return u.origin===appURL.origin && (u.pathname===appURL.pathname||u.pathname===appURL.pathname+'index.html');
    }catch{return false;}
  }
  function valid(v,re){return typeof v==='string'&&re.test(v);}
  async function load(cache){
    try{
      const row=await (await cache.match(badgeURL))?.json();
      return row?.rooms&&row?.read&&Number.isSafeInteger(row.settlement)?row:empty();
    }catch{return empty();}
  }
  async function paint(state){
    const count=Math.min(99,Math.max(0,state.settlement)+Object.keys(state.rooms).length);
    try {
      if(count)await self.navigator?.setAppBadge?.(count);
      else await self.navigator?.clearAppBadge?.();
    }catch{}
  }
  function transact(fn){
    const current=ops.then(async()=>{
      const cache=await caches.open(stateCache), state=await load(cache), now=Date.now();
      for(const [s,value] of Object.entries(state.rooms))if(value.at<now-pushAge)delete state.rooms[s];
      for(const [s,value] of Object.entries(state.read))if(value.at<now-pushAge)delete state.read[s];
      const answer=await fn(state,now);
      await cache.put(badgeURL,new Response(JSON.stringify(state),{headers:{'Content-Type':'application/json'}}));
      await paint(state);
      return answer;
    });
    ops=current.catch(()=>{});
    return current;
  }
  function bounded(obj,limit){
    const keys=Object.keys(obj);
    if(keys.length>limit)keys.sort((a,b)=>obj[a].at-obj[b].at).slice(0,keys.length-limit).forEach(key=>delete obj[key]);
  }
  function oneLine(value){
    return typeof value==='string' && value.length<=80 ? value.replace(/\s+/g,' ').trim() : '';
  }
  function noticeBody(firstLine,body){
    return [firstLine,body].filter(Boolean).join('\n');
  }
  function notice(data){
    const p=data.preview;
    const preview=p && typeof p.title==='string' && p.title.length>0 && p.title.length<=80 &&
      typeof p.body==='string' && p.body.length>0 && p.body.length<=160?p:null;
    const sender=oneLine(preview?.title);
    const title=sender||(data.lang==='en'?'New message in trip chat':'มีข้อความใหม่ในแชททริป');
    // Use a meaningful title so iOS need not substitute the app name.
    return notifyWithBrand(title,{body:sender?preview.body:'',
      icon:new URL('icon-192.png',appURL).href,tag:'zplitz-chat-'+data.scope,
      data:{kind:'zplitz-chat-v1',scope:data.scope}});
  }
  self.addEventListener('push',event=>{
    let data;
    try{data=event.data?.json();}catch{}
    if(data?.kind==='zplitz-ledger-v1'){
      if(!valid(data.scope,scopeRE)||!valid(data.id,ledgerRE)||!['Expense','Repayment'].includes(data.type)||
        typeof data.title!=='string'||data.title.length>80||typeof data.body!=='string'||data.body.length>160)return;
      // Ledger pushes may only supply an event label, not a verified sender.
      // Keep the label when there is no sender; never display it as a name.
      const sender=oneLine(data.sender), label=oneLine(data.title);
      const title=label||(data.lang==='en'?'Trip activity':'รายการในทริป');
      const body=noticeBody(sender,data.body);
      event.waitUntil(notifyWithBrand(title,{body,
        icon:new URL('icon-192.png',appURL).href,tag:'zplitz-ledger-'+data.type+'-'+data.scope,
        data:{kind:data.kind,scope:data.scope,id:data.id}}));
      return;
    }
    if(data?.kind!=='zplitz-chat-v1'||!valid(data.scope,scopeRE)||!valid(data.id,messageRE))return;
    // Always produce the user-visible notification required by Web Push on iOS.
    const write=transact((state,now)=>{
      if(state.read[data.scope]?.ids?.includes(data.id))return;
      const entry=state.rooms[data.scope];
      const ids=Array.from(new Set([...(entry?.ids||[]),data.id])).slice(-60);
      state.rooms[data.scope]={ids,at:now};bounded(state.rooms,24);
    });
    event.waitUntil(Promise.allSettled([notice(data),write]));
  });
  self.addEventListener('message',event=>{
    if(!sameClient(event.source))return;
    const d=event.data, port=event.ports?.[0];
    if(d?.type==='ZP_SETTLE_BADGE'&&Number.isSafeInteger(d.count)&&d.count>=0){
      event.waitUntil(transact(state=>{state.settlement=Math.min(99,d.count);}).then(()=>port?.postMessage({ok:true}),()=>port?.postMessage({ok:false})));
    }else if(d?.type==='ZP_READ_MESSAGES'&&valid(d.scope,scopeRE)&&Array.isArray(d.ids)&&d.ids.length<=150){
      const ids=new Set(d.ids.filter(id=>valid(id,messageRE)));
      event.waitUntil(transact((state,now)=>{
        state.read[d.scope]={at:now,ids:Array.from(ids)};
        bounded(state.read,24);
        if(state.rooms[d.scope]){
          state.rooms[d.scope].ids=state.rooms[d.scope].ids.filter(id=>!ids.has(id));
          if(!state.rooms[d.scope].ids.length){delete state.rooms[d.scope];return true;}
        }
        return false;
      }).then(closed=>closed?closeNotice(d.scope):null));
    }else if(d?.type==='ZP_HIDE_LEDGER'&&valid(d.scope,scopeRE)){
      event.waitUntil(Promise.all(['Expense','Repayment'].map(async type=>{
        const records=await self.registration.getNotifications({tag:'zplitz-ledger-'+type+'-'+d.scope});
        records.forEach(n=>n.close());
      })));
    }else if(d?.type==='ZP_HIDE_PREVIEW'&&valid(d.scope,scopeRE)){
      event.waitUntil(closeNotice(d.scope));
    }else if(d?.type==='ZP_MUTE_TRIP'&&valid(d.scope,scopeRE)){
      event.waitUntil(transact(state=>{delete state.rooms[d.scope];delete state.read[d.scope];}).then(()=>closeNotice(d.scope)));
    }
  });
  async function closeNotice(scope){
    const notifications=await self.registration.getNotifications({tag:'zplitz-chat-'+scope});
    notifications.forEach(n=>n.close());
  }
  self.addEventListener('notificationclick',event=>{
    const data=event.notification.data;
    const ledger=data?.kind==='zplitz-ledger-v1'&&valid(data.id,ledgerRE);
    if((!ledger&&data?.kind!=='zplitz-chat-v1')||!valid(data.scope,scopeRE))return;
    event.notification.close();
    event.waitUntil((async()=>{
      for(const client of await self.clients.matchAll({type:'window',includeUncontrolled:true})){
        if(!sameClient(client))continue;
        try{await client.focus();
          client.postMessage(ledger?{type:'ZP_OPEN_LEDGER',scope:data.scope,id:data.id}:{type:'ZP_OPEN_CHAT',scope:data.scope});return;
        }catch{}
      }
      const target=new URL(appURL);
      target.hash=ledger?'zledger-'+data.scope+'.'+data.id:'zchat-'+data.scope;
      await self.clients.openWindow(target.href);
    })());
  });
})();
