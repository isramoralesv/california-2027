// Copia en el celular para abrir sin señal.
// - La página y los datos: primero la red (máx. 4 s) y, si no hay o tarda, la copia guardada.
// - Librería del mapa y fuentes: se guardan al instalar.
// - Mosaicos del mapa y miniaturas de videos: se guardan los que ya se vieron (con tope), nunca en masa.
// Sube VERSION cuando cambie el HTML, el CSS o el JS.
const VERSION = 'california-2027-v45';
const EXTRAS = 'california-2027-extras'; // mosaicos y miniaturas: sobreviven a las versiones nuevas
const TOPE_EXTRAS = 1500;
const BASE = ['./', 'index.html', 'estilos.css', 'app.js', 'motor.js', 'gastos.js', 'hechas.js', 'confirmar.js', 'sesion.js', 'compras.js', 'manifest.webmanifest', 'icono.svg',
  'icono-180.png', 'icono-512.png', 'datos/plan.json', 'datos/sitios.json', 'datos/lugares.json'];
const LEAFLET = ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'];
const FUENTES_CSS = 'https://fonts.googleapis.com/css2?family=Sora:wght@600;800&family=Nunito+Sans:wght@400;600;800&display=swap';

async function guardarFuentes(c) {
  const res = await fetch(FUENTES_CSS);
  if (!res.ok) return;
  await c.put(FUENTES_CSS, res.clone());
  const urls = [...(await res.text()).matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => m[1]);
  await Promise.allSettled(urls.map((u) => c.add(new Request(u, { mode: 'cors' }))));
}

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => Promise.allSettled([
    ...BASE.map((u) => c.add(new Request(u, { cache: 'reload' }))),
    ...LEAFLET.map((u) => c.add(u)),
    guardarFuentes(c),
  ])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== EXTRAS).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// La red, pero sin esperar más de `ms`: con señal débil se usa la copia.
function redConTope(req, ms) {
  return new Promise((ok, mal) => {
    const t = setTimeout(() => mal(new Error('lento')), ms);
    fetch(req).then((r) => { clearTimeout(t); ok(r); }, (e) => { clearTimeout(t); mal(e); });
  });
}

async function recortar(c) {
  const ks = await c.keys();
  for (let i = 0; i < ks.length - TOPE_EXTRAS; i++) await c.delete(ks[i]);
}

self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const url = new URL(r.url);

  // Mosaicos del mapa y miniaturas: primero la copia (no cambian), si no, la red y se guarda.
  if (url.host.endsWith('tile.openstreetmap.org') || url.host === 'i.ytimg.com') {
    e.respondWith(caches.open(EXTRAS).then(async (c) => {
      const m = await c.match(r);
      if (m) return m;
      const res = await fetch(r);
      if (res.ok || res.type === 'opaque') { await c.put(r, res.clone()); recortar(c); }
      return res;
    }));
    return;
  }

  // Librería del mapa y fuentes: primero la copia (las URL tienen versión).
  if (['fonts.googleapis.com', 'fonts.gstatic.com', 'unpkg.com'].includes(url.host)) {
    e.respondWith(caches.match(r).then((m) => m || fetch(r).then((res) => {
      if (res.ok || res.type === 'opaque') { const copia = res.clone(); caches.open(VERSION).then((c) => c.put(r, copia)); }
      return res;
    })));
    return;
  }

  if (url.origin !== location.origin) return;
  // Mismo sitio: preguntar al servidor si hay versión nueva; si no contesta en 4 s, la copia.
  const copiaGuardada = () => caches.match(r, { ignoreSearch: true })
    .then((m) => m || (r.mode === 'navigate' ? caches.match('index.html') : Response.error()));
  e.respondWith(
    redConTope(new Request(r.url, { cache: 'no-cache', credentials: 'same-origin' }), 4000).then((res) => {
      if (res.ok) { const copia = res.clone(); caches.open(VERSION).then((c) => c.put(r, copia)); }
      return res;
    }).catch(copiaGuardada),
  );
});
