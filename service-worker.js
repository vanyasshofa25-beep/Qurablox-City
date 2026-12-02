/* Tuntasia City (dulu Qurablox City) — Service Worker (PWA offline cache)
 * Aktif hanya bila aplikasi dibuka lewat https:// atau http://localhost (bukan file://).
 * Strategi:
 *  - Halaman HTML: network-first, jatuh ke salinan cache saat offline.
 *  - Berkas lokal (manifest, ikon): cache-first.
 *  - Library CDN (Three.js, FontAwesome, Google Fonts; CSS Tailwind sudah tertanam di index.html): stale-while-revalidate,
 *    disimpan saat pertama kali dimuat online sehingga game tetap bisa dibuka offline.
 *  - Halaman mengirim daftar berkas CDN yang sudah dimuat (pesan "warm") agar ikon & huruf
 *    yang terunduh sebelum Service Worker aktif ikut tersimpan untuk mode offline.
 *  - API Supabase (/rest/v1, /auth/v1): TIDAK pernah di-cache (selalu jaringan).
 */
const VERSION = "qurablox-v13-tuntasia-city-2026-12-02";
const CORE_CACHE = `${VERSION}-core`;
const RUNTIME_CACHE = `${VERSION}-runtime`;
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/logo.svg"
];
const CDN_ASSETS = [
  "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css",
  "https://fonts.googleapis.com/css2?family=Amiri:ital,wght@0,400;0,700;1,400&family=Fredoka:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&family=Scheherazade+New:wght@400;700&family=JetBrains+Mono:wght@400;700&display=swap"
];
// Huruf ikon diminta browser dengan mode CORS, jadi disimpan dengan CORS juga (bukan opaque)
const CDN_CORS_ASSETS = [
  "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-solid-900.woff2",
  "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-regular-400.woff2",
  "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-brands-400.woff2"
];
const GFONT_SUBSETS = ["latin", "latin-ext", "arabic"];
const CDN_HOSTS = ["cdnjs.cloudflare.com", "cdn.tailwindcss.com", "fonts.googleapis.com", "fonts.gstatic.com", "cdn.jsdelivr.net"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const core = await caches.open(CORE_CACHE);
    await Promise.all(CORE_ASSETS.map(u => core.add(new Request(u, { cache: "reload" })).catch(() => null)));
    const rt = await caches.open(RUNTIME_CACHE);
    await Promise.all(CDN_ASSETS.map(async (u) => {
      try {
        const res = await fetch(u, { mode: "no-cors" });
        if (res && (res.ok || res.type === "opaque")) await rt.put(u, res);
      } catch (e) { /* offline saat instal: akan dicoba lagi saat runtime */ }
    }));
    await Promise.all(CDN_CORS_ASSETS.map(async (u) => {
      try {
        const res = await fetch(u, { mode: "cors", credentials: "omit" });
        if (res && res.ok) await rt.put(u, res);
      } catch (e) { /* dicoba lagi saat runtime */ }
    }));
    await self.skipWaiting();
  })());
});

// Ambil daftar berkas huruf dari CSS Google Fonts (subset latin & arab saja)
async function googleFontFiles() {
  const out = [];
  try {
    const cssUrl = CDN_ASSETS.find(u => u.startsWith("https://fonts.googleapis.com/"));
    const res = await fetch(cssUrl, { mode: "cors", credentials: "omit" });
    if (!res || !res.ok) return out;
    const css = await res.text();
    const re = /\/\*\s*([a-z-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g;
    let m;
    while ((m = re.exec(css))) {
      if (!GFONT_SUBSETS.includes(m[1])) continue;
      const u = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/.exec(m[2]);
      if (u && !out.includes(u[1])) out.push(u[1]);
    }
  } catch (e) {}
  return out;
}

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith("qurablox-") && !k.startsWith(VERSION)).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

function isApi(url) {
  return url.pathname.startsWith("/rest/v1/") || url.pathname.startsWith("/auth/v1/") || url.pathname.startsWith("/functions/v1/") || url.hostname.endsWith(".supabase.co");
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (isApi(url)) return; // selalu ke jaringan
  if (url.pathname.endsWith("qurablox-backend.json")) return; // konfigurasi penerapan selalu segar

  if (req.mode === "navigate") {
    event.respondWith((async () => {
      try {
        // Selalu cek versi terbaru di server (bukan cache HTTP browser) supaya pembaruan game langsung sampai
        const fresh = await fetch(req.url, { cache: "no-cache", credentials: "same-origin" });
        const cache = await caches.open(CORE_CACHE);
        cache.put(req, fresh.clone()).catch(() => {});
        return fresh;
      } catch (e) {
        const cached = await caches.match(req, { ignoreSearch: true }) || await caches.match("./index.html") || await caches.match("./");
        return cached || new Response("<h1>Tuntasia City</h1><p>Sedang offline dan game belum tersimpan di perangkat ini. Buka sekali saat ada internet.</p>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
    })());
    return;
  }

  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith((async () => {
      const cache = await caches.open(RUNTIME_CACHE);
      const cached = await cache.match(req, { ignoreVary: true });
      const network = fetch(req).then(res => { if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone()).catch(() => {}); return res; }).catch(() => null);
      return cached || (await network) || new Response("", { status: 504 });
    })());
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res && res.ok) { const cache = await caches.open(RUNTIME_CACHE); cache.put(req, res.clone()).catch(() => {}); }
        return res;
      } catch (e) { return new Response("", { status: 504 }); }
    })());
  }
});

// Halaman mengirim daftar berkas CDN (ikon, huruf) yang sudah dipakai: simpan yang belum ada di cache.
self.addEventListener("message", (event) => {
  const d = event.data || {};
  if (d.type !== "warm" || !Array.isArray(d.urls)) return;
  event.waitUntil((async () => {
    const rt = await caches.open(RUNTIME_CACHE);
    let added = 0;
    const list = d.urls.slice(0, 120).concat(CDN_CORS_ASSETS, await googleFontFiles());
    for (const u of Array.from(new Set(list)).slice(0, 200)) {
      try {
        if (!CDN_HOSTS.includes(new URL(u).hostname)) continue;
        if (await rt.match(u, { ignoreVary: true })) continue;
        let res = null;
        try { res = await fetch(u, { mode: "cors", credentials: "omit" }); } catch (e) { res = null; }
        if (!res || !res.ok) { try { res = await fetch(u, { mode: "no-cors" }); } catch (e) { res = null; } }
        if (res && (res.ok || res.type === "opaque")) { await rt.put(u, res); added++; }
      } catch (e) { /* lewati berkas yang gagal */ }
    }
    if (event.source) event.source.postMessage({ type: "warmed", added });
  })());
});
