/**
 * Zplitz Service Worker
 * - Cache static assets (HTML, manifest, icons)
 * - Cache CDN assets (Tailwind, Lucide, Chart.js, Fonts)
 * - Network-only for Firebase Realtime Database calls (offline behavior handled in app code)
 *
 * Update CACHE_VERSION เมื่อ deploy ใหม่ที่มีการเปลี่ยนแปลง — browser จะ download ใหม่หมด
 */

const CACHE_VERSION = 'v4.34';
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

self.addEventListener('install', (event) => {
  // Create this version's cached shell only after the matching HTML is available.
  // Keep the previous worker active if Pages is still serving an older build.
  event.waitUntil((async () => {
    const shell = await fetchMatchingShell();
    const cache = await caches.open(CACHE_NAME);
    await cache.add(new Request(MANIFEST_URL, {cache: 'reload'}));
    await Promise.all([cache.put(ROOT_URL, shell.clone()), cache.put(INDEX_URL, shell)]);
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
