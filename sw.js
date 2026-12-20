// Copia en el celular para abrir sin señal. Datos: primero la red y, si no hay, la copia.
// Sube VERSION cuando cambie el HTML, el CSS o el JS.
const VERSION = 'california-2027-v11';
const BASE = ['./', 'index.html', 'estilos.css', 'app.js', 'motor.js', 'manifest.webmanifest', 'icono.svg',
  'datos/plan.json', 'datos/sitios.json', 'datos/lugares.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => Promise.allSettled(BASE.map((u) => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const url = new URL(r.url);
  // Fuentes y la librería del mapa también quedan guardadas (los mosaicos del mapa no: pesan mucho).
  const fuentes = ['fonts.googleapis.com', 'fonts.gstatic.com', 'unpkg.com'].includes(url.host);
  if (url.origin !== location.origin && !fuentes) return;
  e.respondWith(
    // Mismo sitio: siempre preguntar al servidor si hay versión nueva (no usar la caché del navegador).
    fetch(url.origin === location.origin ? new Request(r.url, { cache: 'no-cache', credentials: 'same-origin' }) : r).then((res) => {
      if (res.ok || res.type === 'opaque') { const copia = res.clone(); caches.open(VERSION).then((c) => c.put(r, copia)); }
      return res;
    }).catch(() => caches.match(r, { ignoreSearch: true }).then((m) => m || (r.mode === 'navigate' ? caches.match('index.html') : Response.error()))),
  );
});
