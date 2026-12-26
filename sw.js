// Offline-Funktion: legt alle Dateien der App auf dem Gerät ab, damit sie auch ohne Empfang startet.
// VERSION muss sich bei jeder Änderung an der App ändern, sonst behalten Handys den alten Stand.
// "node test/test.js" prüft das und nennt den richtigen Wert.
'use strict';
const VERSION = '533a5fc30a88';
const PREFIX = 'zuschnitt-optimierer-';
const CACHE = PREFIX + VERSION;
const ASSETS = [
  './',
  'css/style.css',
  'js/packer2d.js',
  'js/packer1d.js',
  'js/app.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
];
const urls = ASSETS.map((a) => new URL(a, self.registration.scope).href);

self.addEventListener('install', (e) => {
  // cache: 'reload' umgeht den Browser-Zwischenspeicher, damit nie alte und neue Dateien gemischt werden
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(urls.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  // Nur eigene alte Stände löschen: Unter derselben Internetadresse können weitere Apps liegen
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  let key = url.origin + url.pathname;
  if (key === urls[0] + 'index.html') key = urls[0];
  if (!urls.includes(key)) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(key);
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok) await cache.put(key, res.clone());
    return res;
  }));
});
