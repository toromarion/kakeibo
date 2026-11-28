// toromarion.github.io は他のアプリと同じオリジンを共有する。
// キャッシュ名は必ず "kakeibo/sw-" で始め、消すのも自分の古いキャッシュだけにする。
const PREFIX = "kakeibo/sw-";
const CACHE = `${PREFIX}v15`;
// このファイルが置かれたフォルダ（例: /kakeibo/）。これより下のURLだけを扱う。
const BASE = new URL("./", self.location.href).pathname;
const ASSETS = ["./", "./index.html", "./styles.css", "./app.js", "./db.js", "./finance.js", "./csvzip.js", "./manifest.webmanifest", "./icon-180.png", "./icon-512.png"];
self.addEventListener("install", event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener("activate", event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  event.respondWith(caches.open(CACHE).then(cache => cache.match(event.request).then(cached => cached || fetch(event.request).then(response => { if (response.ok) cache.put(event.request, response.clone()); return response; }).catch(() => cache.match("./index.html")))));
});
