const CACHE_NAME = "blocks-web-v8";
const ASSETS = [
  "/",
  "/logo.png",
  "/logo-192.png",
  "/logo-512.png",
  "/manifest.json",
  "/web/blocks.css?v=8",
  "/web/app.mjs?v=8",
  "/web/game.mjs?v=8",
];
const cachedPaths = new Set(ASSETS);

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(ASSETS.map(path => new Request(path, { cache: "reload" })));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    // blocks-v1 could serve the legacy HTML and WASM indefinitely.
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => name === "blocks-v1" || /^blocks-web-v[2-7]$/.test(name))
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;

  if (event.request.mode === "navigate" && ["/", "/index.html"].includes(url.pathname)) {
    event.respondWith((async () => {
      try {
        return await fetch(event.request);
      } catch {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match("/")) ?? Response.error();
      }
    })());
  } else if (cachedPaths.has(url.pathname + url.search)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match(event.request)) ?? fetch(event.request);
    })());
  }
});
