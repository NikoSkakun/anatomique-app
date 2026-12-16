/* eslint-disable */
// Anatomique service worker. Template: the build injects the precache list and
// the version (see vite.config.ts). Plain JS on purpose: it is copied, not bundled.
//
// Strategies:
//   app shell (hashed JS/CSS, index.html, icons, manifest) — precached, cache-first;
//   atlas JSON (data/**/*.json)                            — network-first, cache fallback;
//   atlas binaries (GLB etc.)                              — cache-first + background
//                                                            revalidation with ETag (cheap 304).

const VERSION = "264a0d579573";
const PRECACHE = [
  "./",
  "./app/BodyPanel-DXRDkBZR.css",
  "./app/BodyPanel-DuOm5nxh.js",
  "./app/CardOrgan-B6Ru78v1.js",
  "./app/CardOrgan-DTR7DNKo.css",
  "./app/CardRelations-CJmaKOKd.js",
  "./app/CardRelations-Dta0zE0O.css",
  "./app/JointCard-BI1fc6Lz.css",
  "./app/JointCard-Ord6ErAj.js",
  "./app/LayerPanel--uRjsPRq.js",
  "./app/LayerPanel-rJ8TqN82.css",
  "./app/MotionPanel-9OGryOEc.js",
  "./app/MotionPanel-BMgDe_aT.css",
  "./app/MusclePanel-BI4ao-au.css",
  "./app/MusclePanel-JtpQNGgM.js",
  "./app/MuscleReadout-CBUSeTQK.js",
  "./app/MuscleReadout-DoKxmTWk.css",
  "./app/PhysicalCard-3Ywmy55r.css",
  "./app/PhysicalCard-DXek8z7t.js",
  "./app/body-data-D_gON_GN.js",
  "./app/body-kit-CfNpduIx.js",
  "./app/engine-BzrgZZd5.js",
  "./app/examples-D3Cy5Z5b.js",
  "./app/fk-C56zNudv.js",
  "./app/hold-worker-pzJcJhaT.js",
  "./app/index-0Stv10sp.js",
  "./app/index-B_o46Bsw.css",
  "./app/layers-kit-9KByFhKi.js",
  "./app/motion-kit-DueZLCNN.js",
  "./app/muscle-kit-YGyv_jX5.js",
  "./app/organ-presets-C7Z1o-1L.js",
  "./app/organ-ui-x8c9ZJIz.js",
  "./app/physical-DQwoUs2w.js",
  "./app/random-DEn0dQLZ.js",
  "./app/shape-layout-D0Hzr-k_.js",
  "./icons/icon-128.png",
  "./icons/icon-16.png",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-256.png",
  "./icons/icon-32.png",
  "./icons/icon-48.png",
  "./icons/icon-512.png",
  "./icons/icon-64.png",
  "./icons/icon-maskable-512.png",
  "./icons/icon.svg",
  "./manifest.webmanifest",
  "./index.html"
];
const SHELL_CACHE = `anatomique-shell-${VERSION}`;
const DATA_CACHE = 'anatomique-data-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' })));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const old = keys.filter((k) => k.startsWith('anatomique-shell-') && k !== SHELL_CACHE);
      await Promise.all(old.map((k) => caches.delete(k)));
      await self.clients.claim();
      // An update (not the first install): pages that are open still run the previous shell. They decide
      // themselves when to reload (src/pwa/update.ts).
      if (old.length) {
        const pages = await self.clients.matchAll({ type: 'window' });
        for (const p of pages) p.postMessage({ type: 'shell-updated', version: VERSION });
      }
    })(),
  );
});

const scope = new URL(self.registration.scope);
const precacheUrls = new Set(PRECACHE.map((u) => new URL(u, scope).href));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  if (req.headers.has('range')) return;

  if (req.mode === 'navigate') {
    event.respondWith(shellFirst(new URL('./index.html', scope).href, req));
    return;
  }
  const clean = url.origin + url.pathname;
  if (precacheUrls.has(clean)) {
    event.respondWith(shellFirst(clean, req));
    return;
  }
  const rel = url.pathname.slice(scope.pathname.length);
  // The published version is only meaningful from the network.
  if (rel === 'version.json') return;
  if (rel.endsWith('.json')) {
    event.respondWith(networkFirst(req));
    return;
  }
  if (rel.startsWith('data/') || rel.startsWith('assets/') || rel.startsWith('fixture/')) {
    event.respondWith(cacheFirstRevalidate(req, event));
  }
});

// The page sends the atlas URLs after its first load (made before this worker
// controlled it) so the data is available offline from the first visit.
self.addEventListener('message', (event) => {
  const msg = event.data;
  // The page asks which shell serves it, to compare with the published version (src/pwa/update.ts).
  if (msg && msg.type === 'get-version') {
    event.ports?.[0]?.postMessage({ version: VERSION });
    return;
  }
  if (!msg || msg.type !== 'cache-data' || !Array.isArray(msg.urls)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(DATA_CACHE);
      for (const u of msg.urls) {
        if (typeof u !== 'string') continue;
        const url = new URL(u, scope);
        if (url.origin !== scope.origin) continue;
        if (await cache.match(url.href)) continue;
        try {
          const res = await fetch(url.href);
          if (res.ok) await cache.put(url.href, res);
        } catch {
          // Offline or missing: try again on the next visit.
        }
      }
      event.source?.postMessage({ type: 'cache-data-done' });
    })(),
  );
});

async function shellFirst(key, req) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(key);
  if (hit) return hit;
  return fetch(req);
}

async function networkFirst(req) {
  const cache = await caches.open(DATA_CACHE);
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) await cache.put(req, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(req);
    if (hit) return hit;
    throw e;
  }
}

async function cacheFirstRevalidate(req, event) {
  const cache = await caches.open(DATA_CACHE);
  const hit = await cache.match(req);
  if (hit) {
    event.waitUntil(revalidate(cache, req, hit));
    return hit;
  }
  const res = await fetch(req);
  if (res.ok) await cache.put(req, res.clone());
  return res;
}

async function revalidate(cache, req, cached) {
  try {
    const headers = {};
    const etag = cached.headers.get('etag');
    const lastModified = cached.headers.get('last-modified');
    if (etag) headers['If-None-Match'] = etag;
    else if (lastModified) headers['If-Modified-Since'] = lastModified;
    const res = await fetch(req.url, { headers, cache: 'no-store' });
    if (res.status === 200) await cache.put(req, res);
  } catch {
    // Offline: keep the cached copy.
  }
}
