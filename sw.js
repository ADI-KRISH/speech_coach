// Keeps a copy of the app on the device. Bump VERSION (and js/version.js) to ship an update.
const VERSION = "1.0.0";
const CACHE = `speech-coach-${VERSION}`;
const FILES = [
  "./", "./index.html", "./manifest.webmanifest", "./css/style.css",
  "./js/app.js", "./js/api.js", "./js/audio.js", "./js/metrics.js", "./js/report.js",
  "./js/storage.js", "./js/version.js", "./icons/icon-192.png", "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) =>
    c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("speech-coach-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("message", (event) => {
  if (event.data === "update") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin) return; // AI calls go straight out
  event.respondWith(caches.open(CACHE).then(async (c) =>
    (await c.match(event.request, { ignoreSearch: true })) || fetch(event.request)));
});
