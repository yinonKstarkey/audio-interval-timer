// Offline support: precache everything, serve cache-first.
// The deploy workflow replaces "dev" with the commit hash, so each release gets a
// fresh, complete cache. It takes over once every tab of the old version is closed.
const CACHE = 'interval-timer-dev';
const FILES = [
  './', 'index.html', 'style.css', 'app.js', 'engine.js', 'native-engine.js', 'clock.js', 'schedule.js', 'presets.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k.startsWith('interval-timer-') && k !== CACHE).map((k) => caches.delete(k)),
  )));
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(caches.open(CACHE)
    .then((cache) => cache.match(event.request, { ignoreSearch: true }))
    .then((hit) => hit ?? fetch(event.request)));
});
