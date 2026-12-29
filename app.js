// Página del viaje a California: un día por pantalla, lo confirmado arriba, lugares cercanos abajo.
// Plan inteligente: motor.js recorre lo movible según la hora y la ubicación; Claude (por el Worker)
// propone reacomodos más finos y contesta preguntas. Isra acepta los cambios con su PIN y todos los ven.
import { proyectar, aplicar, minutosViaje, metros, minutos, aHHMM } from './motor.js';

import { iniciarHechas, sincronizarHechas, claveHecha, estaHecha, marcarHecha } from './hechas.js';
import { confirmar } from './confirmar.js';
import { PERSONAS, sesion, puede, cabeceras, entrar, salir, actualizarPermisos } from './sesion.js';
import { iniciarGastos, gastosAbierto, cerrarGastos, respaldar } from './gastos.js';

// Esta página no debe abrirse dentro de otra (evita que la disfracen para robar toques).
if (window.top !== window.self) { document.documentElement.hidden = true; throw new Error('incrustada'); }

const WORKER_PROD = 'https://california-2027.nido-fiel-server.workers.dev'; // Worker california-2027 (Cloudflare)
const LOCAL = ['127.0.0.1', 'localhost'].includes(location.hostname);
const CONFIG = { worker: LOCAL ? 'http://127.0.0.1:8787' : WORKER_PROD };

const ZONA = 'America/Los_Angeles';
const INICIO = '2026-12-28';
const TIPOS = {
  comida: ['🍽️', 'Comida'],
  cafe: ['☕', 'Café'],
  parque: ['🌳', 'Parque'],
  bano: ['🚻', 'Baño'],
  ninos: ['🧸', 'Niños'],
  super: ['🛒', 'Súper y farmacia'],
};
const ES_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const $ = (s, el = document) => el.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let plan = { dias: [], antes: [], info: [] };
let sitios = {};
let lugares = [];
let vistas = [];
let actual = '';
let pos = null;
let filtro = 'todo';
let verTodos = false;
let vigia = null;
let propuesta = null; // lo último que propuso Claude para el día abierto
let ocupado = '';

// Modo prueba (solo para revisar la página): ?simular=2027-01-03T14:30&pos=33.50,-117.66
const PRUEBA = new URLSearchParams(location.search);
const SIMULAR = PRUEBA.get('simular');
if (PRUEBA.get('pos')) { const [lat, lng] = PRUEBA.get('pos').split(',').map(Number); pos = { lat, lng }; }

// ---------- Fechas y horas ----------
const hoyISO = () => (SIMULAR ? SIMULAR.slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date()));
const ahoraMin = () => {
  if (SIMULAR) return minutos(SIMULAR.slice(11, 16));
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date()).split(':').map(Number);
  return h * 60 + m;
};
const aFecha = (iso) => new Date(`${iso}T12:00:00Z`);
const fmt = (iso, op) => new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', ...op }).format(aFecha(iso));
const diaCorto = (iso) => fmt(iso, { weekday: 'short' }).replace('.', '');
const diaLargo = (iso) => fmt(iso, { weekday: 'long', day: 'numeric', month: 'long' });
// Texto de Claude: se escapa primero y solo se permiten **negritas** y saltos de línea.
// Respuestas de Claude: negritas, saltos de línea y enlaces ([texto](url) o la URL suelta) que abren en otra pestaña.
const urlSegura = (u) => (/^https?:\/\//i.test(String(u ?? '')) ? esc(u) : '#');
const esRuta = (url) => /google\.[a-z.]+\/maps\/dir\//.test(url);
const iconoEnlace = (url) => (esRuta(url) ? '🚗' : /tiktok\.com/.test(url) ? '🎵' : /google\.[a-z.]+\/maps|maps\.apple|goo\.gl\/maps/.test(url) ? '📍' : /youtu\.?be/.test(url) ? '▶️' : '🔗');
const enlaceHTML = (url, texto) => `<a class="enlace-c${esRuta(url) ? ' ruta' : ''}" href="${url}" target="_blank" rel="noopener noreferrer">${iconoEnlace(url)} ${texto}</a>`;
const dominio = (url) => { try { return new URL(url.replace(/&amp;/g, '&')).hostname.replace(/^www\./, ''); } catch { return 'enlace'; } };
function textoClaude(t) {
  const enlaces = [];
  const guardar = (url, texto) => `\u0000${enlaces.push(enlaceHTML(url, texto)) - 1}\u0000`;
  return esc(t)
    .replace(/\[([^\]\n]{1,80})\]\((https?:\/\/[^\s)]+)\)/g, (_, texto, url) => guardar(url, texto))
    .replace(/https?:\/\/[^\s<)]+[^\s<).,;:!?]/g, (url) => guardar(url, dominio(url)))
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => enlaces[+i]);
}
const mayuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const hora12 = (hhmm) => {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`;
};
const horaHTML = (hhmm) => hora12(hhmm).replace(/ (.+)$/, '<small>$1</small>');
const diasEntre = (a, b) => Math.round((aFecha(b) - aFecha(a)) / 86400000);

// ---------- Mapas y distancias ----------
const destino = (s) => s.direccion || (s.lat != null ? `${s.lat},${s.lng}` : s.nombre);
const urlGoogle = (s) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino(s))}`;
const urlApple = (s) => `https://maps.apple.com/?daddr=${encodeURIComponent(destino(s))}`;
const botonesMapa = (s) => `
  <div class="acciones">
    <a class="boton" href="${urlGoogle(s)}" target="_blank" rel="noopener">Cómo llegar</a>
    ${ES_IOS ? `<a class="boton claro" href="${urlApple(s)}" target="_blank" rel="noopener">Apple Maps</a>` : ''}
  </div>`;
function textoDistancia(desde, l) {
  const v = minutosViaje(desde, l);
  const dist = v.m < 1000 ? `${Math.round(v.m / 10) * 10} m` : `${(v.m / 1000).toFixed(v.m < 10000 ? 1 : 0)} km`;
  return `${dist} · ${v.modo === 'pie' ? `${v.min} min a pie` : `~${v.min} min en auto`}`;
}

// ---------- Datos ----------
const conAcceso = cabeceras;
/** La sesión venció o se cerró desde el servidor: se vuelve a pedir la contraseña. Lo anotado sin subir se queda en el celular. */
function sesionCaida() { salir(); location.reload(); }

async function json(url, op) {
  const r = await fetch(url, { cache: 'no-cache', ...op });
  if (r.status === 401 && CONFIG.worker && String(url).startsWith(CONFIG.worker)) sesionCaida();
  if (!r.ok) {
    const e = new Error(`${url}: ${r.status}`);
    e.status = r.status;
    e.datos = await r.json().catch(() => null);
    throw e;
  }
  return r.json();
}
// El último plan que se vio queda en el celular: sin señal se usa ese (trae los cambios que hizo Isra).
let planDeCopia = false;
function guardarCopia(p) {
  try { localStorage.setItem('plan-guardado', JSON.stringify(p)); } catch { /* sin espacio: seguimos */ }
}
function copiaDelPlan() {
  try { return JSON.parse(localStorage.getItem('plan-guardado') || 'null'); } catch { return null; }
}
async function planDelWorker() {
  if (!CONFIG.worker) throw new Error('sin worker');
  // Con señal débil no esperamos más de 6 s
  const p = await json(`${CONFIG.worker}/plan`, { headers: conAcceso(), signal: AbortSignal.timeout?.(6000) });
  guardarCopia(p);
  return p;
}
async function planSinWorker() {
  const copia = copiaDelPlan();
  const base = await json('datos/plan.json').catch(() => null);
  planDeCopia = true;
  // La más nueva de las dos (la del archivo puede ser más nueva si Isra lo subió directo)
  const p = copia && (!base || (copia.actualizado ?? '') >= (base.actualizado ?? '')) ? copia : base;
  if (!p) throw new Error('sin plan');
  return p;
}
async function cargar() {
  const [p, s, l] = await Promise.allSettled([
    planDelWorker().catch(planSinWorker),
    json('datos/sitios.json'),
    json('datos/lugares.json'),
  ]);
  if (p.status !== 'fulfilled') throw p.reason;
  plan = p.value;
  sitios = s.status === 'fulfilled' ? s.value : {};
  lugares = l.status === 'fulfilled' ? l.value.filter((x) => typeof x.lat === 'number' && typeof x.lng === 'number') : [];
  vistas = ['antes', ...plan.dias.map((d) => d.fecha), 'info'];
}
const sitio = (id) => (id === 'casa' ? plan.casa : sitios[id]);

// La casa no lleva coordenadas en el repo: para estimar trayectos se usa el centro de los lugares de Chula Vista.
function centroCasa() {
  if (typeof plan.casa?.lat === 'number' && typeof plan.casa?.lng === 'number') return { lat: plan.casa.lat, lng: plan.casa.lng };
  const cv = lugares.filter((l) => l.zona === 'chula-vista');
  if (!cv.length) return null;
  return { lat: cv.reduce((a, l) => a + l.lat, 0) / cv.length, lng: cv.reduce((a, l) => a + l.lng, 0) / cv.length };
}
function coordsBloque(b) {
  if (!b.sitio && typeof b.lat === 'number') return { lat: b.lat, lng: b.lng }; // agregado desde «Cerca de ti»
  if (!b.sitio) return null;
  if (b.sitio === 'casa') return centroCasa();
  const s = sitios[b.sitio];
  return s && typeof s.lat === 'number' ? s : null;
}

// ---------- Navegación ----------
function inicial() {
  const hoy = hoyISO();
  if (vistas.includes(hoy)) return hoy;
  if (hoy < INICIO) return 'antes';
  return 'info';
}
function etiqueta(v) {
  if (v === 'antes') return ['Antes', '✓'];
  if (v === 'info') return ['Datos', 'ℹ︎'];
  return [diaCorto(v), String(aFecha(v).getUTCDate())];
}
function pintarDias() {
  const hoy = hoyISO();
  $('#dias').innerHTML = vistas.filter((v) => v !== 'antes' && v !== 'info').map((v) => {
    const [a, b] = etiqueta(v);
    return `<button class="dia${v === hoy ? ' hoy' : ''}" type="button" data-v="${v}" ${v === actual ? 'aria-current="page"' : ''}
      aria-label="${v === 'antes' ? 'Antes de salir' : v === 'info' ? 'Datos del viaje' : diaLargo(v)}"><small>${a}</small><b>${b}</b></button>`;
  }).join('');
  $('#dias [aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}
function ir(v, { empuja = true, arriba = true } = {}) {
  if (!vistas.includes(v)) v = inicial();
  if (v !== actual) { verTodos = false; propuesta = null; }
  actual = v;
  if (empuja && location.hash !== `#${v}`) history.replaceState(null, '', `${location.search}#${v}`);
  pintarDias();
  pintarPasos();
  const y = window.scrollY;
  $('#vista').innerHTML = v === 'antes' ? vistaAntes() : v === 'info' ? vistaInfo() : vistaDia(plan.dias.find((d) => d.fecha === v));
  if (v !== 'antes' && v !== 'info') pintarCerca();
  if (!$('#capa-mapa').hidden) pintarMapa(diaDelMapa());
  if (v === 'antes') conectarTareas();
  if (hoja) pintarHoja();
  window.scrollTo({ top: arriba ? 0 : y });
}
const refrescar = () => ir(actual, { empuja: false, arriba: false });
// Barra de abajo: siempre visible. Resalta dónde están: el mapa, los baños, los gastos o el día de hoy.
const vistaDeHoy = () => inicial();
function pintarPasos() {
  const abierta = (id) => !$(id).hidden;
  const donde = $('#capa-compras') && abierta('#capa-compras') ? 'boton-compras' : abierta('#capa-gastos') ? 'boton-gastos' : abierta('#capa-bano') ? 'boton-bano' : abierta('#capa-mapa') ? 'boton-mapa'
    : !abierta('#capa-ficha') && !abierta('#capa-auto') && actual === vistaDeHoy() ? 'ir-hoy' : '';
  document.querySelectorAll('.barra-it').forEach((b) => b.classList.toggle('activo', b.id === donde));
}
/** Al tocar la barra se cierra lo que esté abierto (mapa, hojas) antes de abrir lo que se pidió. */
let privado = null; // módulo del apartado privado; solo se carga si la sesión tiene ese permiso
function cerrarTodo() {
  if (hoja) cerrarHoja();
  if (gastosAbierto()) cerrarGastos();
  privado?.cerrar();
  if (!$('#capa-bano').hidden) $('#capa-bano').hidden = true;
  if (!$('#capa-auto').hidden) cerrarAuto();
  if (!$('#capa-mapa').hidden) { $('#capa-mapa').hidden = true; }
  menu(false);
  document.body.classList.remove('sin-scroll');
}
const mover = (paso) => { const v = vistas[vistas.indexOf(actual) + paso]; if (v) ir(v); };

// ---------- Vista de un día ----------
// Estados que ve la familia: fijo (vuelos y CBX), en el plan (ya decidido) y sugerencia (aún por decidir).
const ETQ = {
  fijo: ['fijo', '🔒 Fijo'], plan: ['plan', 'En el plan'], confirmado: ['plan', 'En el plan'],
  sugerencia: ['sug', 'Sugerencia'], opcional: ['sug', 'Opcional'], 'por-confirmar': ['sug', 'Por confirmar'],
};
const etiquetaDe = (b) => (b.fijo ? ETQ.fijo : ETQ[b.estado] ?? ETQ.sugerencia);
const tienePin = () => Boolean(CONFIG.worker && puede('plan')); // quien puede cambiar el plan (Isra)
const duracionTexto = (m) => (!m ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
const sinPrefijo = (t) => t.replace(/^(o bien|alternativa|opcional)\s*:\s*/i, '');
const diaNumero = (iso) => aFecha(iso).getUTCDate();
const diaSemana = (iso) => fmt(iso, { weekday: 'long' });

/** Junta las opciones alternativas: «o bien» bajo su bloque (misma hora) o en un grupo «elijan una». */
function agrupar(bloques) {
  const items = [];
  bloques.forEach((b, i) => {
    if (!b.alternativa) { items.push({ i, alts: [] }); return; }
    const prev = items[items.length - 1];
    if (prev && prev.i != null && b.hora && bloques[prev.i].hora === b.hora) { prev.alts.push(i); return; }
    if (prev && prev.grupo) { prev.grupo.push(i); return; }
    items.push({ grupo: [i] });
  });
  return items;
}

function vistaDia(d) {
  const n = plan.dias.indexOf(d) + 1;
  const esHoy = d.fecha === hoyISO();
  const pr = esHoy ? proyectar(d, ahoraMin(), pos, coordsBloque, lugares, (b) => estaHecha(claveHecha(d.fecha, b))) : null;
  const siguiente = esHoy
    ? d.bloques.findIndex((b, i) => i > pr.actual && !b.alternativa && b.hora && b.sitio !== 'casa' && coordsBloque(b))
    : -1;
  const cuenta = d.bloques.filter((b) => !b.fijo && !b.alternativa && !b.traslado);
  const enPlan = cuenta.filter((b) => etiquetaDe(b)[0] === 'plan').length;
  const items = agrupar(d.bloques)
    .map((it) => (it.grupo ? grupoHTML(d, it.grupo) : bloqueHTML(d, it.i, pr, it.alts, it.i === siguiente))).join('');
  return `
    <section class="portada">
      <div class="fecha">Día ${n} de ${plan.dias.length} · ${diaLargo(d.fecha)}${esHoy ? ' <span class="etiqueta-hoy">HOY</span>' : ''}</div>
      <h1>${esc(d.titulo)}</h1>
      ${d.resumen ? `<p>${esc(d.resumen)}</p>` : ''}
      ${d.llevar?.length ? `<div class="llevar"><b>Llevar:</b>${d.llevar.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
    </section>
    ${esHoy ? panelInteligente(d, pr) : ''}
    <section class="seccion">
      <h2 class="con-accion">El plan ${cuenta.length ? `<span class="cuenta-plan">${enPlan} de ${cuenta.length} ya en el plan</span>` : ''}</h2>
      <p class="ayuda">Toca una actividad para ver detalles. Toca su círculo cuando ya la hicieron.</p>
      <ol class="tiempo">${items}</ol>
      ${tienePin() ? '<button class="agregar" type="button" data-accion="agregar">＋ Agregar algo a este día</button>' : ''}
    </section>
    <section class="seccion" id="cerca"></section>
    <p class="pie">Plan actualizado el ${esc(fmt((plan.actualizado || '').slice(0, 10) || INICIO, { day: 'numeric', month: 'long' }))}.</p>`;
}

function bloqueHTML(d, i, pr, alts = [], esSiguiente = false) {
  const b = d.bloques[i];
  const f = pr?.filas[i];
  const esAhora = pr && i === pr.actual;
  const movido = f && !f.noAlcanza && !f.salta && f.retraso >= 10 && !b.fijo;
  const [cls, texto] = etiquetaDe(b);
  const hecha = estaHecha(claveHecha(d.fecha, b));
  const nodo = hecha ? '✓' : f?.noAlcanza ? '!' : b.fijo ? '🔒' : '';
  const hora = movido ? aHHMM(f.inicio) : b.hora;
  const meta = f?.noAlcanza ? '<span class="t-alerta">Ya no alcanza · Ver qué hacer ›</span>'
    : f && f.viaje > 0 && !b.traslado ? `🚗 ~${f.viaje} min`
      : !b.fijo && duracionTexto(b.dura) ? `⏱ ${duracionTexto(b.dura)}` : '';
  const destinoIr = b.sitio ? sitio(b.sitio) : b.direccion ? { direccion: b.direccion } : null;
  return `
    <li class="act ${cls}${esAhora ? ' ahora' : ''}${f?.noAlcanza ? ' no-alcanza' : ''}${hecha ? ' hecha' : ''}">
      <button class="nodo" type="button" data-hecha="${i}" aria-pressed="${hecha}" aria-label="${hecha ? 'Hecho' : 'Marcar como hecho'}: ${esc(b.titulo)}">${nodo}</button>
      ${b.fijo || !tienePin() ? '' : `<button class="quitar-act" type="button" data-quitar="${i}" tabindex="-1" aria-label="Quitar ${esc(b.titulo)} del día">Quitar</button>`}
      <button class="tarjeta" type="button" data-ficha="${i}">
        <span class="t-hora">${hora ? horaHTML(hora) : '<small>sin hora</small>'}${movido ? `<small class="antes">antes ${hora12(b.hora)}</small>` : ''}${b.zona_hora ? `<small class="antes">${esc(b.zona_hora)}</small>` : ''}</span>
        <span class="t-cuerpo">
          <span class="t-titulo">${esc(b.titulo)}</span>
          <span class="t-meta"><span class="etq ${cls}">${texto}</span>${esAhora ? '<span class="etq ahora">Ahora</span>' : ''}${esSiguiente ? '<span class="etq ahora">Próximo destino</span>' : ''}${meta ? `<span>${meta}</span>` : ''}</span>
        </span>
        <span class="chev" aria-hidden="true">›</span>
      </button>
      ${esSiguiente && destinoIr ? `<a class="boton ir" href="${urlGoogle(destinoIr)}" target="_blank" rel="noopener">🚗 Ir a ${esc(sinPrefijo(b.titulo))}</a>` : ''}
      ${alts.length ? `<div class="obien">o bien: ${alts.map((j) => `<button type="button" data-ficha="${j}">${esc(sinPrefijo(d.bloques[j].titulo))} ›</button>`).join('')}</div>` : ''}
    </li>`;
}

function grupoHTML(d, is) {
  return `
    <li class="act grupo">
      <span class="nodo" aria-hidden="true">?</span>
      <div class="opciones-grupo">
        <p class="g-titulo">${is.length > 1 ? 'Opciones · elijan una' : 'Otra opción'}</p>
        ${is.map((j) => {
          const b = d.bloques[j];
          return `<button class="opcion-fila" type="button" data-ficha="${j}">
            <span class="t-hora">${b.hora ? horaHTML(b.hora) : ''}</span><span class="t-titulo">${esc(sinPrefijo(b.titulo))}</span><span class="chev" aria-hidden="true">›</span></button>`;
        }).join('')}
      </div>
    </li>`;
}

// ---------- Plan inteligente: solo aparece si hay algo que avisar ----------
function panelInteligente(d, pr) {
  const avisos = pr.avisos.filter((a) => a.tipo !== 'atraso' || pr.atraso >= 15);
  if (!avisos.length) return '';
  return `
    <div class="inteligente" role="status">
      ${avisos.map((a) => `<p class="aviso-${a.tipo}">${esc(a.tipo === 'atraso' ? `Van ${pr.atraso} min tarde. Ya movimos los horarios.` : a.texto)}</p>`).join('')}
      ${tienePin()
        ? `<div class="acciones">
            ${pr.hayCambios ? '<button class="boton chico" type="button" data-accion="aceptar-reglas">Guardar horarios para todos</button>' : ''}
            <button class="boton claro chico" type="button" data-accion="replanear">✨ Replanear con Claude</button>
          </div>`
        : pr.hayCambios && CONFIG.worker ? '<p class="sub">Isra puede guardar estos horarios para todos.</p>' : ''}
    </div>`;
}

// ---------- Baños: siempre a la mano ----------
const banosCurados = () => lugares.filter((l) => l.tipo === 'bano');
// Además de la lista revisada a mano, se buscan en OpenStreetMap los baños públicos y los lugares que suelen tener
// baño (comida rápida, cafés, gasolineras, súper, plazas) cerca de donde están. Lo encontrado queda en el celular.
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const CON_BANO = { fast_food: 'comida rápida', cafe: 'café', fuel: 'gasolinera', library: 'biblioteca', supermarket: 'súper', mall: 'plaza comercial', department_store: 'tienda grande' };
let vivos = { lista: [], zonas: [] };
try { vivos = JSON.parse(localStorage.getItem('banos-vivos') || 'null') ?? vivos; } catch { /* copia dañada: se vuelve a buscar */ }
let buscandoBanos = false;
const banos = () => {
  const curados = banosCurados();
  return [...curados, ...vivos.lista.filter((v) => !curados.some((c) => metros(c, v) < 40))];
};
function banoDeOSM(e) {
  const t = e.tags ?? {};
  const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (t.access === 'private' || t.access === 'no') return null;
  const publico = t.amenity === 'toilets';
  const clase = CON_BANO[t.amenity] ?? CON_BANO[t.shop];
  if (!publico && (!clase || !t.name)) return null;
  const extras = [t.fee === 'yes' ? 'de paga' : '', t.access === 'customers' ? 'solo clientes' : '', t.wheelchair === 'yes' ? 'accesible' : '', t.changing_table === 'yes' ? 'con cambiador' : '', t.opening_hours ? `horario ${t.opening_hours}` : ''].filter(Boolean);
  return {
    id: `osm-${e.type}-${e.id}`, tipo: 'bano', vivo: true, publico, lat, lng,
    nombre: publico ? (t.name || 'Baño público') : t.name,
    nota: publico ? `Baño público${extras.length ? ` · ${extras.join(' · ')}` : ''} (OpenStreetMap, sin verificar).` : `${mayuscula(clase)}: suele tener baño para clientes (sin verificar).`,
  };
}
/** Busca alrededor de `c`. Devuelve true si encontró algo nuevo. No repite una zona ya buscada hoy. */
async function buscarBanos(c) {
  if (!c || buscandoBanos || !navigator.onLine) return false;
  if (vivos.zonas.some((z) => metros(z, c) < 500 && Date.now() - z.t < 12 * 3600e3)) return false;
  buscandoBanos = true;
  const en = (r) => `(around:${r},${c.lat.toFixed(5)},${c.lng.toFixed(5)})`;
  const q = `[out:json][timeout:12];(nwr${en(3000)}[amenity=toilets];nwr${en(1200)}[amenity~"^(fast_food|cafe|fuel|library)$"][name];nwr${en(1200)}[shop~"^(supermarket|mall|department_store)$"][name];);out center tags 200;`;
  try {
    let datos = null;
    for (const base of OVERPASS) {
      try {
        const r = await fetch(`${base}?data=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(15000) });
        if (r.ok) { datos = await r.json(); break; }
      } catch { /* se prueba el siguiente servidor */ }
    }
    if (!datos) return false;
    const nuevos = (datos.elements ?? []).map(banoDeOSM).filter(Boolean);
    const ids = new Set(nuevos.map((b) => b.id));
    const antes = vivos.lista.length;
    // Tope: se quedan los más cercanos a la última búsqueda.
    vivos.lista = [...vivos.lista.filter((b) => !ids.has(b.id)), ...nuevos].sort((x, y) => metros(c, x) - metros(c, y)).slice(0, 600);
    vivos.zonas = [...vivos.zonas.filter((z) => Date.now() - z.t < 12 * 3600e3).slice(-30), { lat: c.lat, lng: c.lng, t: Date.now() }];
    try { localStorage.setItem('banos-vivos', JSON.stringify(vivos)); } catch { /* sin espacio */ }
    return nuevos.length > 0 || vivos.lista.length !== antes;
  } finally {
    buscandoBanos = false;
  }
}
function banosCerca(desde, n = 3) {
  if (!desde) return [];
  return banos().map((l) => ({ ...l, viaje: minutosViaje(desde, l) })).sort((a, b) => a.viaje.m - b.viaje.m).slice(0, n);
}
// Desde dónde buscar: el celular; si no, la parada actual (o la siguiente) del día que ven; si no, la casa.
function puntoDeBusqueda(d) {
  if (pos) return pos;
  if (d) {
    const esHoy = d.fecha === hoyISO();
    const ahora = esHoy ? ahoraMin() : -1;
    const conCoords = d.bloques.map((b) => [b, coordsBloque(b)]).filter(([, c]) => c);
    const ya = conCoords.filter(([b]) => (minutos(b.hora) ?? -1) <= ahora).pop();
    const sig = conCoords.find(([b]) => (minutos(b.hora) ?? -1) > ahora);
    const c = (ya ?? sig)?.[1];
    if (c) return c;
  }
  return centroCasa();
}
const textoViaje = (v) => (v.modo === 'pie' ? `~${v.min} min a pie` : `~${v.min} min en auto`);

// ---------- Cambiar el plan con Claude (cualquiera propone, Isra acepta con PIN) ----------
function propuestaHTML(p) {
  if (p.error) return `<div class="propuesta"><p class="alerta">${esc(p.mensaje)}</p></div>`;
  const marca = { movido: 'Se movió', nuevo: 'Nuevo', editado: 'Cambió', igual: '' };
  return `
    <div class="propuesta">
      <h3>✨ Propuesta de Claude</h3>
      <p>${textoClaude(p.resumen)}</p>
      ${p.dias.map((d) => `
        <p class="dia-prop"><b>${esc(mayuscula(diaLargo(d.fecha)))}</b></p>
        <ol class="linea compacta">${d.bloques.map((b) => `
          <li class="${b.cambio !== 'igual' ? 'cambia' : ''}"><b>${b.hora ? hora12(b.hora) : '—'}</b> ${esc(b.titulo)}
            ${marca[b.cambio] ? `<span class="estado movido">${marca[b.cambio]}</span>` : ''}
            ${b.cambio !== 'igual' && b.detalle ? `<br><small>${textoClaude(b.detalle)}</small>` : ''}</li>`).join('')}</ol>`).join('')}
      ${p.quitados.length ? `<p><b>Se quita:</b></p><ul>${p.quitados.map((q) => `
        <li>${esc(q.titulo)} <small>(${esc(diaCorto(q.fecha))} ${aFecha(q.fecha).getUTCDate()}) · ${esc(q.motivo)}</small></li>`).join('')}</ul>` : ''}
      <div class="acciones">
        <button class="boton" type="button" data-accion="aceptar-claude">Guardar para todos</button>
        <button class="boton claro" type="button" data-accion="descartar">Descartar</button>
      </div>
      <p class="sub">Consultas a Claude hoy: ${p.usadas} de ${p.limite}.</p>
    </div>`;
}

function contextoClaude(d) {
  const esHoy = d.fecha === hoyISO();
  const pr = proyectar(d, ahoraMin(), esHoy ? pos : null, coordsBloque, lugares, (b) => estaHecha(claveHecha(d.fecha, b)));
  const desde = pos ?? coordsBloque(d.bloques[Math.max(0, pr.actual)] ?? {}) ?? centroCasa();
  const cercanos = desde
    ? lugares.map((l) => ({ l, v: minutosViaje(desde, l) })).sort((a, b) => a.v.min - b.v.min).slice(0, 15)
        .map(({ l, v }) => ({ nombre: l.nombre, tipo: l.tipo, minutos: v.min, direccion: l.direccion, nota: l.nota }))
    : [];
  for (const x of banosCerca(desde, 3)) {
    if (!cercanos.some((c) => c.nombre === x.nombre)) cercanos.push({ nombre: x.nombre, tipo: 'bano', minutos: x.viaje.min, direccion: x.direccion, nota: x.nota });
  }
  return {
    fecha: d.fecha,
    hora: aHHMM(ahoraMin()),
    hoy: hoyISO(),
    ubicacion: pos ? { lat: +pos.lat.toFixed(4), lng: +pos.lng.toFixed(4) } : null,
    cercanos,
    avisos: esHoy ? pr.avisos.map((a) => a.texto).slice(0, 10) : [],
    sitios: [{ id: 'casa', nombre: 'La casa (Chula Vista)' }, ...Object.entries(sitios).map(([id, v]) => ({ id, nombre: v.nombre }))].slice(0, 60),
  };
}

async function pedirCambio(modo, instruccion = '') {
  const d = diaDelMapa();
  if (hoja?.tipo !== 'cambio') abrirHoja({ tipo: 'cambio', texto: instruccion });
  else hoja.texto = instruccion;
  ocupado = modo;
  refrescar();
  await ubicacionFresca();
  try {
    propuesta = await json(`${CONFIG.worker}/editar`, {
      method: 'POST', headers: conAcceso(),
      body: JSON.stringify({ ...contextoClaude(d), modo, instruccion }),
    });
  } catch (e) {
    propuesta = { error: true, mensaje: e.datos?.mensaje ?? 'No hubo conexión con Claude. Revisa la señal.' };
  }
  ocupado = '';
  refrescar();
  $('#ficha-cuerpo .propuesta')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Aplica la propuesta: reemplaza los días que cambian. Lo fijo (vuelos, CBX) se respeta tal cual. */
function diasConPropuesta(p) {
  const porFecha = Object.fromEntries(p.dias.map((d) => [d.fecha, d]));
  return plan.dias.map((x) => {
    const cambio = porFecha[x.fecha];
    if (!cambio) return x;
    const fijos = x.bloques.filter((b) => b.fijo);
    const nuevos = cambio.bloques
      .filter((b) => !fijos.some((f) => f.titulo === b.titulo))
      .map((b) => {
        const original = x.bloques.find((o) => o.titulo === b.titulo);
        const limpio = {
          hora: /^\d{2}:\d{2}$/.test(b.hora) ? b.hora : '',
          titulo: b.titulo,
          detalle: b.detalle,
          estado: b.estado,
          dura: b.dura || original?.dura || 60,
        };
        if (b.sitio && sitio(b.sitio)) limpio.sitio = b.sitio;
        else if (b.direccion) limpio.direccion = b.direccion;
        if (b.alternativa) limpio.alternativa = true;
        if (original?.traslado) limpio.traslado = true;
        if (original?.zona_hora) limpio.zona_hora = original.zona_hora;
        return limpio;
      });
    const todos = [...fijos, ...nuevos].sort((a, b) => (a.hora || '99:99').localeCompare(b.hora || '99:99'));
    return { ...x, bloques: todos };
  });
}

async function guardar(dias, mensaje = 'Listo: el plan nuevo ya lo ve toda la familia.') {
  if (!tienePin()) return avisar('Solo Isra puede cambiar el plan.');
  try {
    await json(`${CONFIG.worker}/plan`, {
      method: 'PUT',
      headers: conAcceso(),
      body: JSON.stringify({ ...plan, dias }),
    });
    plan = await planDelWorker();
    propuesta = null;
    cerrarHoja();
    refrescar();
    avisar(mensaje, { deshacer: true });
    return true;
  } catch (e) {
    if (e.status === 401) return;
    if (e.status === 403) return avisar('Solo Isra puede cambiar el plan.');
    avisar('No se pudo guardar. Revisa la señal e intenta de nuevo.');
  }
}

// ---------- Cambios directos al plan (sin Claude): aceptar, mover, quitar, agregar ----------
const ordenarBloques = (bs) => bs.slice().sort((a, b) => (minutos(a.hora) ?? 9999) - (minutos(b.hora) ?? 9999));
function conDia(fecha, fn) {
  return plan.dias.map((d) => (d.fecha === fecha ? { ...d, bloques: fn(d.bloques.map((b) => ({ ...b }))) } : d));
}
function aceptarBloque(fecha, i) {
  const b = plan.dias.find((d) => d.fecha === fecha)?.bloques[i];
  if (!b || b.fijo) return;
  const dias = conDia(fecha, (bs) => { bs[i].estado = 'plan'; delete bs[i].alternativa; return bs; });
  return guardar(dias, `Listo: «${b.titulo}» ya está en el plan.`);
}
function moverBloque(fecha, i, destino, hora = undefined) {
  const b = plan.dias.find((d) => d.fecha === fecha)?.bloques[i];
  if (!b || b.fijo || destino === fecha) return;
  const movido = { ...b, hora: hora ?? b.hora };
  delete movido.alternativa;
  let dias = conDia(fecha, (bs) => bs.filter((_, j) => j !== i));
  dias = dias.map((d) => (d.fecha === destino ? { ...d, bloques: ordenarBloques([...d.bloques, movido]) } : d));
  return guardar(dias, `Listo: «${sinPrefijo(b.titulo)}» pasó al ${diaSemana(destino)} ${diaNumero(destino)}${movido.hora ? ` a las ${hora12(movido.hora)}` : ''}.`);
}
function quitarBloque(fecha, i) {
  const b = plan.dias.find((d) => d.fecha === fecha)?.bloques[i];
  if (!b || b.fijo) return;
  return guardar(conDia(fecha, (bs) => bs.filter((_, j) => j !== i)), `Listo: se quitó «${b.titulo}». Puedes deshacerlo.`);
}
function agregarLugar(l, fecha, hora) {
  const nuevo = { hora, titulo: l.nombre, detalle: l.nota ?? '', direccion: l.direccion, lat: l.lat, lng: l.lng,
    lugar: l.id, estado: 'plan', dura: 60 };
  return guardar(conDia(fecha, (bs) => ordenarBloques([...bs, nuevo])), `Listo: «${l.nombre}» quedó el ${diaLargo(fecha)} a las ${hora12(hora)}.`);
}

// Regresa el plan a como estaba antes del último cambio aceptado (solo en el celular que ya tiene el PIN).
async function deshacer() {
  if (!tienePin()) return avisar('Solo Isra puede cambiar el plan.');
  try {
    await json(`${CONFIG.worker}/plan/deshacer`, { method: 'POST', headers: conAcceso() });
    plan = await planDelWorker();
    propuesta = null;
    cerrarHoja();
    refrescar();
    avisar('Listo: el plan regresó a como estaba antes del último cambio.');
  } catch (e) {
    if (e.status === 401) return;
    if (e.status === 403) return avisar('Solo Isra puede cambiar el plan.');
    avisar(e.datos?.error === 'sin-anterior' ? 'No hay un cambio anterior que deshacer.' : 'No se pudo deshacer. Revisa la señal.');
  }
}

// ---------- Hoja inferior: ficha del lugar, Claude y cambios ----------
// hoja = { tipo: 'bloque', fecha, i } | { tipo: 'lugar', id } | { tipo: 'claude' } | { tipo: 'cambio', texto }
let hoja = null;
let paso = 'info'; // info · dia · quitar · mas
let eleccion = { fecha: '', momento: '' };
const chats = {};
const MOMENTOS = { manana: '10:00', tarde: '15:00', noche: '19:00' };

function abrirHoja(h) {
  hoja = h;
  paso = 'info';
  eleccion = { fecha: '', momento: '' };
  pintarHoja();
  $('#capa-ficha').hidden = false;
  document.body.classList.add('sin-scroll');
  $('#ficha-cuerpo').scrollTop = 0;
  $('#cerrar-ficha').focus({ preventScroll: true });
}
function cerrarHoja() {
  if (!hoja) return;
  hoja = null;
  $('#capa-ficha').hidden = true;
  if ($('#capa-mapa').hidden) document.body.classList.remove('sin-scroll');
}

function pintarHoja() {
  if (!hoja) return;
  const escrito = $('#chat-texto')?.value ?? '';
  const r = hoja.tipo === 'claude' ? hojaClaude() : hoja.tipo === 'cambio' ? hojaCambio() : hojaLugar();
  if (!r) { cerrarHoja(); return; }
  $('#ficha-cuerpo').innerHTML = r.cuerpo;
  $('#ficha-acciones').innerHTML = r.acciones || '';
  $('#ficha-acciones').hidden = !r.acciones;
  if (escrito && $('#chat-texto')) $('#chat-texto').value = escrito;
}

/** Junta lo que se sabe de un bloque del plan o de un lugar de la lista. */
function fichaDe(h) {
  if (h.tipo === 'lugar') {
    const l = lugares.find((x) => x.id === h.id);
    return l ? { l, d: diaDelMapa(), titulo: l.nombre, info: l, coords: l } : null;
  }
  const d = plan.dias.find((x) => x.fecha === h.fecha);
  const b = d?.bloques[h.i];
  if (!b) return null;
  // b.ficha: el bloque se vive en otro lado (p. ej. el desfile por TV en la casa), pero se muestra la ficha de ese sitio
  const info = b.ficha ? sitio(b.ficha) ?? {}
    : b.sitio ? sitio(b.sitio) ?? {}
    : b.lugar ? lugares.find((x) => x.id === b.lugar) ?? { direccion: b.direccion }
      : b.direccion ? { direccion: b.direccion } : {};
  return { b, i: h.i, d, titulo: b.titulo, info, coords: coordsBloque(b) };
}

/** Desde dónde calcular la llegada: el celular (si es hoy), la parada anterior del día o la casa. */
function desdeDonde(F) {
  const esHoy = F.d?.fecha === hoyISO();
  if (pos && (esHoy || F.l)) return [pos, 'desde donde están'];
  if (F.b) {
    for (let j = F.i - 1; j >= 0; j--) {
      const p = F.d.bloques[j];
      const c = !p.alternativa && coordsBloque(p);
      if (c) return [c, p.sitio === 'casa' ? 'desde la casa' : `desde ${sinPrefijo(p.titulo)}`];
    }
    return [centroCasa(), 'desde la casa'];
  }
  return [puntoDeBusqueda(F.d), 'desde la parada del día'];
}

const idYoutube = (u) => u.match(/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/)?.[1];
function videosHTML(F) {
  const nombre = F.info.nombre || sinPrefijo(F.titulo);
  const ciudad = (F.info.direccion ?? '').split(',')[1]?.trim() || 'California';
  const q = encodeURIComponent(`${nombre} ${ciudad}`);
  const lista = (F.info.videos ?? []).filter((v) => /^https:\/\/(www\.)?(youtube\.com|youtu\.be|tiktok\.com)\//.test(v.url));
  return `
    <section class="f-seccion">
      <h3>🎬 Videos</h3>
      ${lista.length ? `<div class="videos">${lista.map((v) => {
        const id = idYoutube(v.url);
        return `<a class="video" href="${urlSegura(v.url)}" target="_blank" rel="noopener">
          ${id ? `<img src="https://i.ytimg.com/vi/${id}/mqdefault.jpg" alt="" loading="lazy">` : '<span class="v-sin" aria-hidden="true">▶</span>'}
          <span>${esc(v.titulo)}<small>${v.fuente === 'tiktok' || /tiktok/.test(v.url) ? 'TikTok' : 'YouTube'}</small></span></a>`;
      }).join('')}</div>` : ''}
      <div class="buscar-videos">
        <a class="boton claro" href="https://www.tiktok.com/search?q=${q}" target="_blank" rel="noopener">Buscar en TikTok</a>
        <a class="boton claro" href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">Buscar en YouTube</a>
      </div>
    </section>`;
}

function chatHTML(clave, rapidas, placeholder) {
  if (!CONFIG.worker) return '';
  const ms = chats[clave] ?? [];
  const pensando = ms.some((m) => m.pensando);
  return `
    <div class="chat" id="chat">
      ${ms.map((m) => `<div class="burbuja ${m.rol}${m.error ? ' error' : ''}">${m.pensando
        ? '<span class="pensando">Claude está pensando<i>.</i><i>.</i><i>.</i></span>'
        : m.rol === 'claude' ? textoClaude(m.texto) : esc(m.texto)}</div>`).join('')}
      ${typeof rapidas[0] === 'object'
        ? (ms.length
          ? `<div class="chips fila">${rapidas.map((r) => `<button type="button" class="chip" ${r.llenar ? `data-llenar="${esc(r.llenar)}"` : `data-pregunta="${esc(r.p)}"`}>${r.icono} ${esc(r.titulo)}</button>`).join('')}</div>`
          : `<p class="titulo-capaz">Qué puede hacer</p>
        <div class="capaces">${rapidas.map((r) => `<button type="button" class="capaz" ${r.llenar ? `data-llenar="${esc(r.llenar)}"` : `data-pregunta="${esc(r.p)}"`}>
          <span aria-hidden="true">${r.icono}</span><b>${esc(r.titulo)}<small>${esc(r.ej)}</small></b></button>`).join('')}</div>
        <p class="sub nota-capaz">Contesta desde donde están ahora y pone enlaces a Maps y TikTok de cada lugar. También pueden escribirle lo que sea.</p>`)
        : (ms.length ? '' : `<div class="chips">${rapidas.map((p) => `<button type="button" class="chip" data-pregunta="${esc(p)}">${esc(p)}</button>`).join('')}</div>`)}
      <form class="chat-form" id="form-chat">
        <input id="chat-texto" type="text" maxlength="500" placeholder="${esc(placeholder)}" autocomplete="off" enterkeyhint="send" aria-label="Tu pregunta">
        <button class="boton" type="submit" ${pensando ? 'disabled' : ''}>Preguntar</button>
      </form>
      ${navigator.onLine ? '' : '<p class="sub">Sin señal: Claude vuelve cuando haya internet.</p>'}
    </div>`;
}

function hojaLugar() {
  const F = fichaDe(hoja);
  if (!F) return null;
  if (paso === 'dia') return pasoDia(F);
  if (paso === 'quitar') return pasoQuitar(F);
  const { b, d, info, l } = F;
  const enCasa = b?.sitio === 'casa';
  const esLugar = Boolean(l || (b && !enCasa && (b.sitio || b.lugar || b.direccion)));
  const [cls, texto] = b ? etiquetaDe(b) : ['lugar', `${TIPOS[l.tipo]?.[0] ?? '📍'} ${TIPOS[l.tipo]?.[1] ?? 'Lugar'}`];

  // Datos rápidos (si falta uno, no se muestra)
  const chips = [];
  const [origen, desdeTexto] = desdeDonde(F);
  if (F.coords && !enCasa && origen) {
    const v = minutosViaje(origen, F.coords);
    if (v.m > 40) chips.push(`🚗 ${textoViaje(v)} ${desdeTexto}`);
  }
  if (info.costo) chips.push(info.costo.length <= 48 ? `💲 ${info.costo}` : '💲 Costos abajo');
  if (info.cierra) chips.push(`🕒 Abierto hasta ${hora12(info.cierra)}`);
  else if (info.horario && info.horario.length <= 42) chips.push(`🕒 ${info.horario}`);
  if (info.tiempo) chips.push(`⏱ ${info.tiempo}`);
  if (F.coords && !enCasa && l?.tipo !== 'bano') {
    const [x] = banosCerca(F.coords, 1);
    if (x && x.viaje.m <= 2500) chips.push(`🚻 Baño a ${x.viaje.min} min`);
  }

  // Si hoy ya no alcanza: qué hacer en su lugar
  const pr = b && d.fecha === hoyISO() ? proyectar(d, ahoraMin(), pos, coordsBloque, lugares, (b) => estaHecha(claveHecha(d.fecha, b))) : null;
  const f = pr?.filas[F.i];
  const noAlcanza = f?.noAlcanza ? `
    <div class="f-alerta"><b>Ya no alcanza:</b> cierra a las ${hora12(f.cierra)} y llegarían como a las ${hora12(aHHMM(f.inicio))}.
      ${f.opciones.length ? `<p>En su lugar, cerca:</p>${filasLugares(f.opciones)}` : ''}</div>` : '';

  // Para comida, súper o café sin lugar fijo: opciones cercanas de la lista
  const tipoCerca = b && !esLugar && !enCasa
    ? /súper|super/i.test(b.titulo) ? 'super' : /café|cafe/i.test(b.titulo) ? 'cafe' : /comida|desayuno|tacos|cena|comer/i.test(b.titulo) ? 'comida' : null
    : null;
  const cercanos = tipoCerca && origen
    ? lugares.filter((x) => x.tipo === tipoCerca).map((x) => ({ ...x, viaje: minutosViaje(origen, x) }))
        .sort((a, z) => a.viaje.m - z.viaje.m).slice(0, 3)
    : [];

  const destinoMapa = info.direccion || typeof info.lat === 'number' ? info : null;
  const cuando = b
    ? `${mayuscula(diaSemana(d.fecha))} ${diaNumero(d.fecha)} · ${b.hora ? hora12(b.hora) : 'sin hora'}${b.zona_hora ? ` (${esc(b.zona_hora)})` : ''}`
    : esc(info.direccion ?? '');
  const queHay = info.que_hay?.length ? `<ul class="que-hay">${info.que_hay.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const fuentes = [info.fuente, ...(info.fuentes_ficha ?? [])].filter((u) => /^https?:\/\//.test(u ?? ''));
  const rapidas = esLugar
    ? ['¿Dónde nos estacionamos?', '¿Cuánto cuesta?', '¿Qué llevamos para Diego?', '¿Hay dónde comer cerca?']
    : ['¿Qué opciones hay cerca?', '¿Cuánto tiempo nos toma?', '¿Qué llevamos para Diego?'];

  const cuerpo = `
    <span class="etq ${cls}">${texto}</span>
    <h2 id="ficha-titulo">${esc(F.titulo)}</h2>
    <p class="f-cuando">${cuando}</p>
    ${chips.length ? `<div class="chips-datos">${chips.map((c) => `<span>${esc(c)}</span>`).join('')}</div>` : ''}
    ${destinoMapa && !enCasa ? `<div class="f-ir"><a class="boton" href="${urlGoogle(destinoMapa)}" target="_blank" rel="noopener">🚗 Cómo llegar</a>
      ${ES_IOS ? `<a class="boton claro" href="${urlApple(destinoMapa)}" target="_blank" rel="noopener">Apple Maps</a>` : ''}</div>` : ''}
    ${noAlcanza}
    ${b?.detalle ? `<p class="f-detalle">${textoClaude(b.detalle)}</p>` : ''}
    ${info.descripcion || queHay || info.con_diego || (info.costo && info.costo.length > 48) ? `
      <section class="f-seccion">
        <h3>Qué hay</h3>
        ${info.descripcion ? `<p>${esc(info.descripcion)}</p>` : ''}
        ${queHay}
        ${info.con_diego ? `<p class="para-diego"><b>Para Diego:</b> ${esc(info.con_diego)}</p>` : ''}
        ${info.costo && info.costo.length > 48 ? `<p><b>Costos:</b> ${esc(info.costo)}</p>` : ''}
      </section>` : l?.nota ? `<p class="f-detalle">${esc(l.nota)}</p>` : ''}
    ${cercanos.length ? `<section class="f-seccion"><h3>Opciones cerca</h3>${filasLugares(cercanos)}</section>` : ''}
    ${esLugar || info.videos?.length ? videosHTML(F) : ''}
    ${CONFIG.worker ? `<section class="f-seccion"><h3>💬 Pregúntale a Claude ${esLugar ? 'sobre este lugar' : ''}</h3>
      ${chatHTML(claveChat(), rapidas, esLugar ? `Algo sobre ${sinPrefijo(F.titulo)}…` : 'Tu pregunta…')}</section>` : ''}
    ${info.direccion || info.horario || info.nota ? `<details class="f-mas"><summary>Dirección y horario completo</summary>
      ${info.direccion ? `<p>${esc(info.direccion)}</p>` : ''}${info.horario ? `<p>🕒 ${esc(info.horario)}</p>` : ''}${info.nota && !l ? `<p>${esc(info.nota)}</p>` : ''}</details>` : ''}
    ${fuentes.length || info.verificado != null ? `<details class="f-mas"><summary>De dónde sale esta info</summary>
      ${fuentes.map((u) => `<p><a href="${urlSegura(u)}" target="_blank" rel="noopener">${esc(u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60))}</a></p>`).join('')}
      <p class="sub">${info.verificado ? `Revisado: ${esc(String(info.verificado))}` : 'Sin confirmar en fuente oficial.'}</p></details>` : ''}`;
  return { cuerpo, acciones: accionesFicha(F) };
}

function filasLugares(lista) {
  return `<div class="lista-mini">${lista.map((o) => `<button class="mini" type="button" data-ficha-lugar="${esc(o.id)}">
    <span aria-hidden="true">${TIPOS[o.tipo]?.[0] ?? '📍'}</span><span>${esc(o.nombre)}<small>${o.viaje ? textoViaje(o.viaje) : ''}</small></span><span class="chev" aria-hidden="true">›</span></button>`).join('')}</div>`;
}

function accionesFicha(F) {
  if (!CONFIG.worker) return '';
  if (F.l) return '<button class="boton" type="button" data-hoja="agregar">＋ Agregar a un día</button>';
  if (F.b.fijo) return '';
  if (paso === 'mas') {
    return `<button class="boton claro peligro" type="button" data-hoja="quitar">Quitar del día</button>
      <button class="boton claro" type="button" data-hoja="claude-cambio">✏️ Pedir cambio</button>
      <button class="boton claro" type="button" data-hoja="volver">Cancelar</button>`;
  }
  if (etiquetaDe(F.b)[0] === 'plan') {
    return `<button class="boton claro" type="button" data-hoja="dia">📅 Otro día</button>
      <button class="boton claro peligro" type="button" data-hoja="quitar">Quitar</button>`;
  }
  return `<button class="boton" type="button" data-hoja="aceptar">✓ Agregar al plan</button>
    <button class="boton claro" type="button" data-hoja="dia">📅 Otro día</button>
    <button class="boton claro mas-b" type="button" data-hoja="mas" aria-label="Más opciones">⋯</button>`;
}

function pasoDia(F) {
  const agregar = Boolean(F.l);
  const origen = F.b ? F.d.fecha : null;
  const filas = plan.dias.map((d) => {
    const ref = d.bloques.filter((b) => b.sitio !== 'casa').map(coordsBloque).find(Boolean);
    const lejos = F.coords && ref && minutosViaje(F.coords, ref).min > 60;
    const este = d.fecha === origen;
    const cosas = d.bloques.filter((b) => !b.alternativa).length;
    return `<button class="dia-fila${eleccion.fecha === d.fecha ? ' elegido' : ''}" type="button" data-elegir-dia="${d.fecha}"
      ${este ? 'disabled' : ''} aria-pressed="${eleccion.fecha === d.fecha}">
      <b>${mayuscula(diaSemana(d.fecha))} ${diaNumero(d.fecha)}</b> · ${esc(d.titulo)}
      <small>${cosas} cosas${este ? ' · (este día)' : ''}${lejos ? ' · queda lejos' : ''}</small></button>`;
  }).join('');
  const momentos = [...(F.b?.hora ? [['misma', `Misma hora (${hora12(F.b.hora)})`]] : []), ['manana', 'Mañana'], ['tarde', 'Tarde'], ['noche', 'Noche']];
  const elegido = eleccion.momento || (F.b?.hora ? 'misma' : 'tarde');
  return {
    cuerpo: `
      <h2 id="ficha-titulo">${agregar ? 'Agregar' : 'Pasar'} «${esc(sinPrefijo(F.titulo))}»</h2>
      <p class="sub">¿A qué día?</p>
      <div class="dias-lista">${filas}</div>
      <p class="sub">¿A qué hora?</p>
      <div class="segmento">${momentos.map(([k, t]) => `<button type="button" class="seg${elegido === k ? ' activo' : ''}" data-momento="${k}" aria-pressed="${elegido === k}">${t}</button>`).join('')}</div>`,
    acciones: `<button class="boton claro" type="button" data-hoja="volver">← Volver</button>
      <button class="boton" type="button" data-hoja="confirmar-dia" ${eleccion.fecha ? '' : 'disabled'}>${eleccion.fecha
        ? `${agregar ? 'Agregar al' : 'Pasar al'} ${diaSemana(eleccion.fecha)} ${diaNumero(eleccion.fecha)}` : 'Elige un día'}</button>`,
  };
}

function pasoQuitar(F) {
  return {
    cuerpo: `<h2 id="ficha-titulo">¿Quitar «${esc(sinPrefijo(F.titulo))}» del ${diaSemana(F.d.fecha)}?</h2>
      <p>Se puede deshacer.</p>`,
    acciones: `<button class="boton claro" type="button" data-hoja="volver">Cancelar</button>
      <button class="boton peligro-lleno" type="button" data-hoja="confirmar-quitar">Quitar</button>`,
  };
}

// Lo que Claude sabe hacer, como menú: tocar manda la pregunta (o la deja escrita para completarla).
const PUEDE_CLAUDE = [
  { icono: '🍔', titulo: 'Dónde comer cerca', ej: 'Comida rápida y local, con precios', p: '¿Qué hay de comer cerca de donde estamos?' },
  { icono: '🚗', titulo: 'Ruta con paradas', ej: '«Llévame a casa pasando por un súper»', llenar: 'Llévame a casa pasando por ' },
  { icono: '⏱️', titulo: 'Cómo vamos de tiempo', ej: 'Si alcanza lo que falta del día', p: '¿Cómo vamos de tiempo hoy?' },
  { icono: '🧒', titulo: 'Algo para Diego', ej: 'Juegos y parques cerca para 4 años', p: '¿Qué hay cerca de donde estamos para un niño de 4 años?' },
  { icono: '🕒', titulo: 'Horarios y precios', ej: 'De lo que sigue en el plan', p: '¿A qué hora cierra y cuánto cuesta lo que sigue en el plan de hoy?' },
  { icono: '🌧️', titulo: 'Plan B', ej: 'Si llueve, hace frío o está lleno', p: '¿Qué hacemos si llueve o hace frío hoy?' },
  { icono: '🛒', titulo: 'Buscar una tienda', ej: '«¿Dónde hay una farmacia abierta?»', llenar: '¿Dónde hay cerca ' },
  { icono: '💡', titulo: 'Tips del lugar', ej: 'Estacionamiento, filas y qué no perderse', p: 'Dame tips del siguiente lugar del plan: estacionamiento, filas y qué no perderse.' },
];
function hojaClaude() {
  return {
    cuerpo: `<h2 id="ficha-titulo">💬 Pregúntale a Claude</h2>
      <p class="sub">Sabe el plan, la hora y dónde están.</p>
      ${chatHTML('claude', PUEDE_CLAUDE, 'Escríbele a Claude…')}`,
  };
}

function hojaCambio() {
  return {
    cuerpo: `<h2 id="ficha-titulo">✏️ Pedir un cambio a Claude</h2>
      <p class="sub">Escribe qué agregar, mover o quitar. Claude acomoda horas y lugares; tú lo guardas para todos.</p>
      <form class="pregunta" id="form-cambio">
        <textarea id="texto-cambio" rows="3" maxlength="800" placeholder="Ej.: agrega SeaWorld el viernes en la tarde · quita Coronado" required>${esc(hoja.texto ?? '')}</textarea>
        <button class="boton" type="submit" ${ocupado ? 'disabled' : ''}>${ocupado ? 'Claude está pensando…' : '✨ Proponer cambio'}</button>
      </form>
      ${propuesta ? propuestaHTML(propuesta) : ''}`,
  };
}

const claveChat = () => (hoja.tipo === 'claude' ? 'claude' : hoja.tipo === 'lugar' ? `l:${hoja.id}` : `b:${hoja.fecha}:${fichaDe(hoja)?.titulo}`);
function lugarParaClaude(F) {
  const r = (t, n) => (t ? String(t).slice(0, n) : undefined);
  const i = F.info;
  return {
    nombre: r(i.nombre || sinPrefijo(F.titulo), 120), direccion: r(i.direccion, 200),
    descripcion: r(i.descripcion || F.b?.detalle, 600), nota: r(i.nota, 300), horario: r(i.horario, 200), costo: r(i.costo, 300),
  };
}
async function enviarChat(texto) {
  texto = texto.trim();
  if (!hoja || !texto) return;
  const clave = claveChat();
  const lista = (chats[clave] ??= []);
  if (lista.some((m) => m.pensando)) return;
  const historial = lista.filter((m) => !m.error).slice(-8).map((m) => ({ rol: m.rol, texto: m.texto.slice(0, 3000) }));
  const resp = { rol: 'claude', texto: '', pensando: true };
  lista.push({ rol: 'familia', texto }, resp);
  if ($('#chat-texto')) $('#chat-texto').value = '';
  pintarHoja();
  bajarChat();
  const F = hoja.tipo === 'bloque' || hoja.tipo === 'lugar' ? fichaDe(hoja) : null;
  const d = F?.d ?? diaDelMapa();
  await ubicacionFresca(); // Claude siempre recibe dónde están en ese momento
  try {
    const r = await json(`${CONFIG.worker}/pregunta`, {
      method: 'POST', headers: conAcceso(),
      body: JSON.stringify({ ...contextoClaude(d), pregunta: texto, historial, ...(F ? { lugar: lugarParaClaude(F) } : {}) }),
    });
    resp.texto = r.respuesta;
  } catch (e) {
    resp.texto = e.datos?.mensaje ?? 'No hubo conexión con Claude. Revisa la señal.';
    resp.error = true;
  }
  delete resp.pensando;
  if (hoja && claveChat() === clave) { pintarHoja(); bajarChat(); }
}
const bajarChat = () => $('#chat .burbuja:last-of-type')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

/** Botones de la hoja (data-hoja). */
function accionHoja(a) {
  const F = hoja && (hoja.tipo === 'bloque' || hoja.tipo === 'lugar') ? fichaDe(hoja) : null;
  if (a === 'volver') { paso = 'info'; return pintarHoja(); }
  if (a === 'mas') { paso = 'mas'; return pintarHoja(); }
  if (a === 'quitar') { paso = 'quitar'; return pintarHoja(); }
  if (a === 'dia' || a === 'agregar') {
    paso = 'dia';
    eleccion = { fecha: a === 'agregar' && plan.dias.some((d) => d.fecha === actual) ? actual : '', momento: '' };
    pintarHoja();
    $('#ficha-cuerpo').scrollTop = 0;
    return;
  }
  if (!F) return;
  if (a === 'aceptar') return aceptarBloque(F.d.fecha, F.i);
  if (a === 'confirmar-quitar') return quitarBloque(F.d.fecha, F.i);
  if (a === 'claude-cambio') {
    return abrirHoja({ tipo: 'cambio', texto: `Sobre «${sinPrefijo(F.titulo)}» (${diaSemana(F.d.fecha)} ${diaNumero(F.d.fecha)}${F.b.hora ? `, ${hora12(F.b.hora)}` : ''}): ` });
  }
  if (a === 'confirmar-dia' && eleccion.fecha) {
    const m = eleccion.momento || (F.b?.hora ? 'misma' : 'tarde');
    const hora = m === 'misma' ? F.b.hora : MOMENTOS[m];
    return F.l ? agregarLugar(F.l, eleccion.fecha, hora) : moverBloque(F.d.fecha, F.i, eleccion.fecha, hora);
  }
}

// ---------- Avisos ----------
function avisar(texto, { deshacer: conDeshacer = false } = {}) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.innerHTML = `<span>${esc(texto.replace(/\.\.$/, '.'))}</span>${conDeshacer && tienePin() ? '<button type="button" data-accion="deshacer">Deshacer</button>' : ''}`;
  t.hidden = false;
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => (t.hidden = true), conDeshacer ? 7000 : 4000);
}

// ---------- Mapa (Leaflet + OpenStreetMap, se carga solo al abrir un día) ----------
const mapa = { L: null, obj: null, dia: '', capas: null, cargando: null, soloBanos: false, enfocar: false };
function cargarLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  mapa.cargando ??= new Promise((ok, mal) => {
    const css = Object.assign(document.createElement('link'), {
      rel: 'stylesheet', href: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
      integrity: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=', crossOrigin: '',
    });
    const js = Object.assign(document.createElement('script'), {
      src: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
      integrity: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=', crossOrigin: '',
    });
    js.onload = () => ok(window.L);
    js.onerror = () => { mapa.cargando = null; mal(new Error('Leaflet')); };
    document.head.append(css, js);
  });
  return mapa.cargando;
}
const icono = (L, html, clase) => L.divIcon({ html, className: `punto-mapa ${clase}`, iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -14] });

async function pintarMapa(d) {
  const caja = $('#mapa');
  if (!caja) return;
  let L;
  try { L = await cargarLeaflet(); } catch {
    caja.innerHTML = '<div class="aviso">El mapa necesita internet. Los botones «Cómo llegar» sí funcionan.</div>';
    return;
  }
  if (!caja.isConnected) return;
  if (!mapa.obj || mapa.obj.getContainer() !== caja) {
    mapa.obj?.remove();
    mapa.obj = L.map(caja, { zoomControl: true, attributionControl: true, tap: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(mapa.obj);
    mapa.capas = L.layerGroup().addTo(mapa.obj);
    mapa.yo = null;
    mapa.dia = '';
  }
  const nuevoDia = mapa.dia !== d.fecha;
  mapa.dia = d.fecha;
  mapa.capas.clearLayers();
  const puntos = [];
  // Lugares de la lista (atrás)
  const cerca = mapa.soloBanos ? [] : (pos ? lugares.filter((l) => metros(pos, l) < 15000) : lugares.filter((l) => d.zonas.includes(l.zona)))
    .filter((l) => l.tipo !== 'bano');
  const popup = (l) => `<b>${esc(l.nombre)}</b><br>${esc(l.nota)}<br><a href="${urlGoogle(l)}" target="_blank" rel="noopener">Cómo llegar</a>`;
  for (const l of cerca) {
    L.marker([l.lat, l.lng], { icon: icono(L, TIPOS[l.tipo]?.[0] ?? '📍', 'lugar-m'), keyboard: false })
      .bindPopup(popup(l)).addTo(mapa.capas);
  }
  // Los baños siempre están en el mapa, todos, y resaltados.
  for (const l of banos()) {
    L.marker([l.lat, l.lng], { icon: icono(L, '🚻', `lugar-m bano${l.vivo ? ' vivo' : ''}`), keyboard: false, zIndexOffset: (mapa.soloBanos ? 1000 : 250) - (l.vivo && !l.publico ? 100 : 0) })
      .bindPopup(popup(l)).addTo(mapa.capas);
  }
  // Paradas del plan, numeradas
  let n = 0;
  d.bloques.forEach((b) => {
    const s = b.sitio && b.sitio !== 'casa' ? sitios[b.sitio] : null;
    if (!s || typeof s.lat !== 'number') return;
    n += 1;
    puntos.push([s.lat, s.lng]);
    L.marker([s.lat, s.lng], { icon: icono(L, String(n), `parada ${b.estado}`), zIndexOffset: 500 })
      .bindPopup(`<b>${b.hora ? hora12(b.hora) + ' · ' : ''}${esc(b.titulo)}</b><br>${esc(s.nombre)}<br><a href="${urlGoogle(s)}" target="_blank" rel="noopener">Cómo llegar</a>`)
      .addTo(mapa.capas);
  });
  // La casa (si ya tiene coordenadas en el plan)
  const casa = plan.casa;
  if (typeof casa?.lat === 'number' && typeof casa?.lng === 'number') {
    puntos.push([casa.lat, casa.lng]);
    L.marker([casa.lat, casa.lng], { icon: icono(L, '🏠', 'casa-m'), zIndexOffset: 900 })
      .bindPopup(`<b>🏠 La casa</b><br>${esc(casa.direccion)}<br><a href="${urlGoogle(casa)}" target="_blank" rel="noopener">Cómo llegar</a>`)
      .addTo(mapa.capas);
  }
  const elAuto = autoMarcado();
  if (elAuto) {
    L.marker([elAuto.lat, elAuto.lng], { icon: icono(L, '🚗', 'casa-m'), zIndexOffset: 1500 })
      .bindPopup(`<b>🚗 El auto</b>${elAuto.nota ? `<br>${esc(elAuto.nota)}` : ''}<br><a href="https://www.google.com/maps/dir/?api=1&destination=${elAuto.lat},${elAuto.lng}&travelmode=walking" target="_blank" rel="noopener">Cómo volver</a>`)
      .addTo(mapa.capas);
  }
  if (pos) puntos.push([pos.lat, pos.lng]);
  if (!puntos.length) for (const l of cerca) puntos.push([l.lat, l.lng]);
  if (mapa.enfocar) {
    // «¿Dónde hay baño?»: acercar a ustedes (o la parada) y los baños más cercanos.
    mapa.enfocar = false;
    const desde = puntoDeBusqueda(d);
    const cercanos = banosCerca(desde, 3);
    const aMano = cercanos.filter((l) => l.viaje.m <= 5000);
    const marco = [[desde.lat, desde.lng], ...(aMano.length ? aMano : cercanos.slice(0, 1)).map((l) => [l.lat, l.lng])];
    mapa.obj.fitBounds(marco, { padding: [36, 36], maxZoom: 16 });
  } else if (nuevoDia) {
    if (puntos.length > 1) mapa.obj.fitBounds(puntos, { padding: [28, 28], maxZoom: 15 });
    else if (puntos.length) mapa.obj.setView(puntos[0], 14);
    else mapa.obj.setView([32.64, -117.08], 11); // Chula Vista
  }
  pintarYo();
  setTimeout(() => mapa.obj.invalidateSize(), 0);
}

// ---------- Dónde quedó el auto: lo marca quien se estacione y lo ve toda la familia ----------
let auto = null;
try { auto = JSON.parse(localStorage.getItem('auto') || 'null'); } catch { /* copia dañada */ }
const autoMarcado = () => (auto && !auto.borrado ? auto : null);
function guardarAuto(nuevo) {
  auto = nuevo;
  localStorage.setItem('auto', JSON.stringify(auto));
  localStorage.setItem('auto-cola', '1');
  sincronizarAuto();
}
async function sincronizarAuto() {
  if (!CONFIG.worker) return;
  try {
    const subir = localStorage.getItem('auto-cola') && auto;
    const r = await fetch(`${CONFIG.worker}/auto`, subir
      ? { method: 'POST', headers: conAcceso(), body: JSON.stringify(auto) }
      : { headers: conAcceso(), cache: 'no-store' });
    if (r.status === 401) return sesionCaida();
    if (!r.ok) return;
    const remoto = await r.json();
    if (subir) localStorage.removeItem('auto-cola');
    if (remoto && (!auto || remoto.mod > auto.mod)) {
      auto = remoto;
      localStorage.setItem('auto', JSON.stringify(auto));
      if (!$('#capa-auto').hidden) pintarAuto();
    }
  } catch { /* sin señal: se sube después */ }
}
const haceCuanto = (t) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m < 1 ? 'hace un momento' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.floor(m / 60)} h ${m % 60} min` : `hace ${Math.floor(m / 1440)} día(s)`;
};
function pintarAuto(mensaje = '') {
  const a = autoMarcado();
  const cuando = a ? new Intl.DateTimeFormat('es-MX', { timeZone: ZONA, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(a.mod)) : '';
  const lejos = a && pos ? minutosViaje(pos, a) : null;
  $('#cuerpo-auto').innerHTML = `
    ${mensaje ? `<p class="alerta" role="alert">${esc(mensaje)}</p>` : ''}
    ${a ? `
      <div class="auto-caja">
        <b>Marcado ${esc(cuando)} · ${haceCuanto(a.mod)}</b>
        ${a.nota ? `<span>📝 ${esc(a.nota)}</span>` : ''}
        ${lejos ? `<span>Están a ${lejos.m < 1000 ? `${Math.round(lejos.m / 10) * 10} m` : `${(lejos.m / 1000).toFixed(1)} km`} del auto</span>` : ''}
      </div>
      <a class="boton ancho" href="https://www.google.com/maps/dir/?api=1&destination=${a.lat},${a.lng}&travelmode=walking" target="_blank" rel="noopener">🚶 Cómo volver al auto</a>
      <button class="boton claro ancho" type="button" data-auto="mapa">🗺️ Verlo en el mapa</button>
      <button class="boton claro ancho" type="button" data-auto="borrar">Ya nos fuimos: quitar la marca</button>
      <p class="sub">¿Se movieron de lugar? Marca otra vez:</p>` : '<p class="sub">Al estacionarse, marquen el lugar. Lo ve toda la familia y sirve para volver caminando.</p>'}
    <label class="oculto" for="nota-auto">Nota</label>
    <input id="nota-auto" class="nota-auto" type="text" maxlength="120" placeholder="Nota opcional: nivel 3, fila B, junto a…" autocomplete="off">
    <button class="boton ancho" type="button" data-auto="marcar">📍 ${a ? 'Marcar aquí de nuevo' : 'Me estacioné aquí'}</button>`;
}
async function marcarAuto() {
  const boton = $('[data-auto="marcar"]');
  const nota = $('#nota-auto').value.trim();
  boton.textContent = 'Tomando la ubicación…';
  boton.disabled = true;
  const antes = pos;
  pos = null; // solo vale una ubicación tomada en este momento
  const p = await ubicacionFresca({ espera: 10000 });
  pos = p ?? antes;
  if (!p) return pintarAuto('No pude tomar la ubicación. Revisen el permiso de ubicación e intenten otra vez.');
  guardarAuto({ lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), nota: nota || undefined, mod: Date.now() });
  pintarAuto();
  avisar('Listo: quedó marcado dónde está el auto.');
}
function abrirAuto() {
  pintarAuto();
  $('#capa-auto').hidden = false;
  $('#cerrar-auto').focus();
  sincronizarAuto();
}
const cerrarAuto = () => { $('#capa-auto').hidden = true; };

/** El punto azul: se mueve solo cuando cambia la ubicación, aunque el mapa ya esté abierto. */
function pintarYo({ centrar = false } = {}) {
  const L = window.L, obj = mapa.obj;
  if (!L || !obj || !obj._loaded || !pos) return; // _loaded: el mapa ya tiene centro y zoom
  if (mapa.yo && !obj.hasLayer(mapa.yo)) mapa.yo = null;
  if (!mapa.yo) {
    mapa.yo = L.marker([pos.lat, pos.lng], { icon: L.divIcon({ html: '<span></span>', className: 'punto-yo', iconSize: [26, 26], iconAnchor: [13, 13] }), zIndexOffset: 2000, keyboard: false })
      .bindPopup('Aquí están').addTo(obj);
    if (!$('#capa-mapa').hidden && !obj.getBounds().contains([pos.lat, pos.lng])) centrar = true; // la ubicación llegó con el mapa abierto
  } else mapa.yo.setLatLng([pos.lat, pos.lng]);
  if (centrar) obj.setView([pos.lat, pos.lng], Math.max(obj.getZoom() ?? 0, 15));
}
function irAYo() {
  if (pos) return pintarYo({ centrar: true });
  avisar('Buscando su ubicación…');
  mapa.centrarAlLlegar = true;
  ubicar();
}

// ---------- Menú ☰ y mapa a pantalla completa ----------
const diaDelMapa = () => plan.dias.find((d) => d.fecha === actual) ?? plan.dias.find((d) => d.fecha === hoyISO()) ?? plan.dias[0];
function menu(abrir) {
  $('#menu').hidden = !abrir;
  $('#menu-fondo').hidden = !abrir;
  $('#menu-boton').setAttribute('aria-expanded', String(abrir));
  if (abrir) {
    $('#menu-respaldo').hidden = !CONFIG.worker;
    fetch('package.json').then((r) => r.json()).then((p) => { $('#menu-version').textContent = `Tienen la versión ${p.version}`; }).catch(() => {});
  }
}
function abrirMapa() {
  const d = diaDelMapa();
  $('#titulo-mapa').innerHTML = `Mapa <small>${esc(diaLargo(d.fecha))}</small>`;
  // Ruta a la casa desde donde estén (el celular abre Google Maps con la dirección).
  const casa = $('#ir-casa');
  casa.hidden = !plan.casa?.direccion;
  if (plan.casa?.direccion) {
    casa.href = urlGoogle({ direccion: plan.casa.direccion });
    casa.setAttribute('aria-label', `Cómo llegar a la casa: ${plan.casa.direccion}`);
  }
  $('#capa-mapa').hidden = false;
  document.body.classList.add('sin-scroll');
  pintarMapa(d);
  buscarBanos(puntoDeBusqueda(d)).then((hay) => { if (hay && !$('#capa-mapa').hidden) pintarMapa(diaDelMapa()); });
  $('#cerrar-mapa').focus();
}
function cerrarMapa() {
  $('#capa-mapa').hidden = true;
  document.body.classList.remove('sin-scroll');
  $('#menu-boton').focus();
}
// «Pedir un cambio a Claude»: hoja con el cuadro de texto y la propuesta.
function irACambio(texto = '') { abrirHoja({ tipo: 'cambio', texto }); setTimeout(() => $('#texto-cambio')?.focus(), 50); }
function soloBanos(si) {
  mapa.soloBanos = si;
  $('#solo-banos').setAttribute('aria-pressed', String(si));
  $('#solo-banos').textContent = si ? '🚻 Ver todo' : '🚻 Solo baños';
}
function pintarBanos(buscando = false) {
  const desde = puntoDeBusqueda(diaDelMapa());
  const lista = banosCerca(desde, 12);
  const de = pos ? 'de donde están' : 'de la parada del día';
  $('#lista-bano').innerHTML = `${lista.length
    ? `<p class="sub">Los más cercanos ${de}${pos ? '' : ' (activen la ubicación para que sea desde ustedes)'}.</p>
      <ol class="banos">${lista.map((l) => `
        <li><div><b>${esc(l.nombre)}</b><span>${textoViaje(l.viaje)}${l.vivo ? (l.publico ? ' · baño público' : ' · para clientes') : ' · revisado'}</span>${l.nota ? `<small>${esc(l.nota)}</small>` : ''}</div>
          <a class="boton" href="${urlGoogle(l)}" target="_blank" rel="noopener">Ir</a></li>`).join('')}</ol>`
    : '<p class="sub">Aún no hay baños en la lista.</p>'}
    ${buscando ? '<p class="sub" role="status">Buscando más baños cerca…</p>' : ''}`;
}
function abrirBanos() {
  const desde = puntoDeBusqueda(diaDelMapa());
  const pendiente = buscarBanos(desde);
  pintarBanos(buscandoBanos);
  pendiente.then(() => { if (!$('#capa-bano').hidden) pintarBanos(); });
  $('#capa-bano').hidden = false;
  $('#cerrar-bano').focus();
}
function cerrarBanos() {
  $('#capa-bano').hidden = true;
  if (!$('#boton-bano').hidden) $('#boton-bano').focus();
}

// ---------- Cerca de ti ----------
function pintarCerca() {
  const caja = $('#cerca');
  if (!caja) return;
  const d = plan.dias.find((x) => x.fecha === actual);
  if (!lugares.length) {
    caja.innerHTML = '<h2>Lugares cerca</h2><div class="aviso">La lista de lugares llega muy pronto.</div>';
    return;
  }
  let lista = pos ? lugares.slice() : lugares.filter((l) => d.zonas.includes(l.zona));
  if (filtro !== 'todo') lista = lista.filter((l) => l.tipo === filtro);
  if (pos) lista.sort((a, b) => metros(pos, a) - metros(pos, b));
  else lista.sort((a, b) => d.zonas.indexOf(a.zona) - d.zonas.indexOf(b.zona));
  const total = lista.length;
  if (!verTodos) lista = lista.slice(0, 3);
  const tipos = ['todo', ...Object.keys(TIPOS)];
  caja.innerHTML = `
    <h2>${pos ? 'Lugares cerca' : 'Lugares para este día'}</h2>
    ${pos ? '' : `<div class="aviso">Para ver primero lo más cercano a donde están, activen la ubicación.
        <br><button class="boton" type="button" id="ubicar">📍 Usar mi ubicación</button>
        <span id="error-ubicacion"></span></div>`}
    <div class="filtros" role="group" aria-label="Filtrar lugares">
      ${tipos.map((t) => `<button class="filtro" type="button" data-t="${t}" aria-pressed="${t === filtro}">
        ${t === 'todo' ? 'Todo' : `${TIPOS[t][0]} ${TIPOS[t][1]}`}</button>`).join('')}
    </div>
    ${lista.length ? `<ul class="lugares">${lista.map((l) => `
      <li><button class="lugar" type="button" data-ficha-lugar="${esc(l.id)}">
        <span class="icono" aria-hidden="true">${TIPOS[l.tipo]?.[0] ?? '📍'}</span>
        <span><h3>${esc(l.nombre)}</h3>
          <p>${pos ? `<span class="dist">${textoDistancia(pos, l)}</span> · ` : ''}${esc(l.nota)}</p></span>
        <span class="chev" aria-hidden="true">›</span>
      </button></li>`).join('')}</ul>` : '<div class="aviso">No hay lugares de este tipo en la lista.</div>'}
    ${total > lista.length ? `<button class="boton claro mas" type="button" id="ver-mas">Ver ${total - lista.length} más</button>` : ''}`;
}

/** La ubicación de este instante (para Claude). Si no llega en 4 s se usa la última que se tenga. */
function ubicacionFresca({ espera = 4000 } = {}) {
  if (PRUEBA.get('pos') || !navigator.geolocation) return Promise.resolve(pos);
  return new Promise((ok) => {
    navigator.geolocation.getCurrentPosition(
      (p) => { pos = { lat: p.coords.latitude, lng: p.coords.longitude }; ok(pos); },
      () => ok(pos),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: espera },
    );
  });
}
// La ubicación se pide sola cada vez que se abre la página o se vuelve a ella; si falla, se reintenta.
let reintento = null;
function ubicar({ fina = true } = {}) {
  if (!navigator.geolocation) return mostrarErrorUbicacion('Este navegador no da la ubicación.');
  if (vigia != null) navigator.geolocation.clearWatch(vigia);
  clearTimeout(reintento);
  vigia = navigator.geolocation.watchPosition(
    (p) => {
      const nueva = { lat: p.coords.latitude, lng: p.coords.longitude };
      const antes = pos;
      pos = nueva;
      localStorage.setItem('ubicacion', 'si');
      if (!antes || metros(antes, nueva) > 75) refrescar();
      pintarYo({ centrar: mapa.centrarAlLlegar });
      mapa.centrarAlLlegar = false;
    },
    (e) => {
      if (vigia != null) navigator.geolocation.clearWatch(vigia);
      vigia = null;
      if (e.code === e.PERMISSION_DENIED) {
        mostrarErrorUbicacion(ES_IOS
          ? 'No hay permiso. En el iPhone: Ajustes › Privacidad y seguridad › Localización › Safari (o «California», si la instalaron) › «Al usar la app».'
          : 'No hay permiso. Toca el candado junto a la dirección de la página y permite la ubicación.');
      } else {
        // Sin GPS a tiempo (adentro de un edificio, señal débil): se reintenta con la ubicación aproximada.
        if (!pos) mostrarErrorUbicacion('Buscando la ubicación… Se reintenta sola.');
        reintento = setTimeout(() => { if (!document.hidden) ubicar({ fina: false }); }, 8000);
      }
    },
    { enableHighAccuracy: fina, maximumAge: 15000, timeout: fina ? 20000 : 30000 },
  );
}
function mostrarErrorUbicacion(t) {
  const el = $('#error-ubicacion');
  if (el) el.innerHTML = `<p>${esc(t)}</p>`;
  const b = $('#ubicar');
  if (b) b.textContent = '📍 Usar mi ubicación';
}

// ---------- Antes de salir ----------
function vistaAntes() {
  const faltan = diasEntre(hoyISO(), INICIO);
  const hechas = JSON.parse(localStorage.getItem('tareas') || '{}');
  return `
    <section class="portada">
      <div class="fecha">Antes de salir</div>
      <h1>${faltan > 0 ? `<span class="cuenta">${faltan}</span> ${faltan === 1 ? 'día' : 'días'} para el viaje` : '¡Ya estamos de viaje!'}</h1>
      <p>Del lunes 28 de diciembre al lunes 4 de enero. Somos 6: Isra, Carla, Diego, Ezequiel, Fernando y Guadalupe.</p>
    </section>
    <section class="seccion">
      <h2>Pendientes <span class="sub">las palomitas se guardan en este celular</span></h2>
      <ul class="tareas">${plan.antes.map((t) => {
        const hecha = t.listo || hechas[t.id];
        return `
        <li class="tarea${hecha ? ' hecha' : ''}">
          <input type="checkbox" id="t-${t.id}" data-id="${t.id}" ${hecha ? 'checked' : ''} ${t.listo ? 'disabled' : ''}>
          <label for="t-${t.id}"><h3>${esc(t.titulo)}${t.listo ? ' <span class="estado confirmado">Listo</span>' : ''}</h3><p>${esc(t.detalle)}</p>
          ${t.enlace ? `<p><a href="${urlSegura(t.enlace)}" target="_blank" rel="noopener">${esc(t.enlace.replace('https://', ''))}</a></p>` : ''}</label>
        </li>`;
      }).join('')}</ul>
    </section>`;
}
function conectarTareas() {
  document.querySelectorAll('.tarea input').forEach((c) => c.addEventListener('change', () => {
    const hechas = JSON.parse(localStorage.getItem('tareas') || '{}');
    hechas[c.dataset.id] = c.checked;
    localStorage.setItem('tareas', JSON.stringify(hechas));
    c.closest('.tarea').classList.toggle('hecha', c.checked);
  }));
}

// ---------- Datos del viaje ----------
function vistaInfo() {
  return `
    <section class="portada">
      <div class="fecha">Datos del viaje</div>
      <h1>Lo que hay que tener a la mano</h1>
      <p>Vuelos, casa, cruce y teléfonos.</p>
    </section>
    <section class="seccion">
      <h2>La casa</h2>
      <div class="dato"><p><b>${esc(plan.casa.direccion)}</b></p><p>Del 28 de diciembre al 4 de enero.</p>${botonesMapa(plan.casa)}</div>
    </section>
    <section class="seccion">
      <h2>Vuelos y cruce</h2>
      <div class="datos">${plan.info.map((x) => `
        <div class="dato"><h3>${esc(x.titulo)}</h3>
          <p>${x.tel ? `<a href="tel:${esc(x.tel)}">${esc(x.texto)}</a>` : esc(x.texto)}</p></div>`).join('')}</div>
    </section>
    <section class="seccion">
      <h2>Tenerla en el celular</h2>
      <div class="dato"><p>${ES_IOS
        ? 'En Safari toca <b>Compartir</b> (el cuadro con la flecha) y luego <b>Agregar a inicio</b>.'
        : 'En el menú del navegador (⋮) toca <b>Agregar a la pantalla principal</b>.'}
        Así abre como app y funciona aunque no haya señal.</p></div>
    </section>`;
}

// ---------- Arranque ----------
function eventos() {
  document.querySelectorAll('.solo-con-claude').forEach((el) => { el.hidden = !CONFIG.worker; });
  document.querySelectorAll('.solo-plan').forEach((el) => { el.hidden = !tienePin(); });
  $('#menu-quien').textContent = `Entraste como ${sesion()?.quien ?? ''}`;
  $('#dias').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) ir(b.dataset.v); });
  $('#menu-boton').addEventListener('click', () => menu($('#menu').hidden));
  $('#menu-fondo').addEventListener('click', () => menu(false));
  $('#menu').addEventListener('click', (e) => {
    const a = e.target.closest('[data-abrir]')?.dataset.abrir;
    if (!a) return;
    menu(false);
    if (a === 'mapa') abrirMapa();
    else if (a === 'respaldo') respaldar();
    else if (a === 'actualizar') { avisar('Actualizando…'); (navigator.serviceWorker?.getRegistration() ?? Promise.resolve()).then((r) => r?.update()).catch(() => {}).finally(() => setTimeout(() => location.reload(), 800)); }
    else if (a === 'pedir-cambio') irACambio('');
    else if (a === 'deshacer') deshacer();
    else if (a === 'banos') abrirBanos();
    else if (a === 'salir') confirmar({ titulo: '¿Cerrar sesión?', texto: 'Para volver a entrar necesitas tu contraseña. Lo que anotaste se queda guardado.', boton: 'Cerrar sesión' }).then((si) => { if (si) sesionCaida(); });
    else ir(a);
  });
  $('#cerrar-mapa').addEventListener('click', cerrarMapa);
  $('#ir-yo').addEventListener('click', irAYo);
  $('#boton-auto').addEventListener('click', abrirAuto);
  $('#cerrar-auto').addEventListener('click', cerrarAuto);
  $('#capa-auto').addEventListener('click', (e) => {
    if (e.target.id === 'capa-auto') return cerrarAuto();
    const a = e.target.closest('[data-auto]')?.dataset.auto;
    if (a === 'marcar') marcarAuto();
    else if (a === 'borrar') { guardarAuto({ ...auto, borrado: true, mod: Date.now() }); pintarAuto(); avisar('Marca del auto quitada.'); }
    else if (a === 'mapa') {
      const m = autoMarcado();
      cerrarAuto();
      abrirMapa();
      pintarMapa(diaDelMapa()).then(() => mapa.obj?.setView([m.lat, m.lng], 17));
    }
  });
  sincronizarAuto();
  $('#solo-banos').addEventListener('click', () => { soloBanos(!mapa.soloBanos); mapa.enfocar = mapa.soloBanos; pintarMapa(diaDelMapa()); });
  $('#boton-bano').addEventListener('click', abrirBanos);
  $('#boton-claude').addEventListener('click', () => abrirHoja({ tipo: 'claude' }));
  iniciarHechas({ worker: CONFIG.worker, cabeceras: conAcceso, sinSesion: sesionCaida, alCambiar: () => { if (!hoja && !gastosAbierto()) refrescar(); } });
  iniciarGastos({ worker: CONFIG.worker, cabeceras: conAcceso, sinSesion: sesionCaida, hoy: hoyISO, avisar });
  $('#cerrar-bano').addEventListener('click', cerrarBanos);
  $('#capa-bano').addEventListener('click', (e) => { if (e.target.id === 'capa-bano') cerrarBanos(); });
  $('#banos-mapa').addEventListener('click', () => { cerrarBanos(); soloBanos(true); mapa.enfocar = true; abrirMapa(); });
  $('#cerrar-ficha').addEventListener('click', cerrarHoja);
  $('#capa-ficha').addEventListener('click', (e) => { if (e.target.id === 'capa-ficha') cerrarHoja(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    else if (gastosAbierto()) cerrarGastos();
    else if (hoja) cerrarHoja();
    else if (!$('#capa-auto').hidden) cerrarAuto();
    else if (!$('#capa-bano').hidden) cerrarBanos();
    else if (!$('#capa-mapa').hidden) cerrarMapa(); else if (!$('#menu').hidden) menu(false);
  });
  $('.barra').addEventListener('click', (e) => { if (e.target.closest('button')) cerrarTodo(); }, true); // antes que el botón
  ['#capa-mapa', '#capa-bano', '#capa-auto', '#capa-ficha', '#capa-gastos'].forEach((id) => new MutationObserver(pintarPasos).observe($(id), { attributes: true, attributeFilter: ['hidden'] }));
  $('#boton-actividad').addEventListener('click', () => irACambio(plan.dias.some((d) => d.fecha === actual) ? `Agrega el ${diaSemana(actual)} ${diaNumero(actual)}: ` : 'Agrega '));
  $('#ir-hoy').addEventListener('click', () => ir(vistaDeHoy()));
  $('#boton-mapa').addEventListener('click', abrirMapa);
  // Clics de la página, la hoja y los avisos.
  document.addEventListener('click', (e) => {
    const t = e.target;
    const f = t.closest('.filtro');
    if (f) { filtro = f.dataset.t; verTodos = false; pintarCerca(); return; }
    if (t.closest('#ubicar')) { t.closest('#ubicar').textContent = 'Buscando…'; ubicar(); return; }
    if (t.closest('#ver-mas')) { verTodos = true; pintarCerca(); return; }
    const he = t.closest('[data-hecha]');
    if (he) {
      const b = plan.dias.find((x) => x.fecha === actual)?.bloques[+he.dataset.hecha];
      if (b) { const clave = claveHecha(actual, b); marcarHecha(clave, !estaHecha(clave)); refrescar(); }
      return;
    }
    const fi = t.closest('[data-ficha]');
    if (fi) { abrirHoja({ tipo: 'bloque', fecha: actual, i: +fi.dataset.ficha }); return; }
    const fl = t.closest('[data-ficha-lugar]');
    if (fl) { abrirHoja({ tipo: 'lugar', id: fl.dataset.fichaLugar }); return; }
    const ac = t.closest('[data-hoja]');
    if (ac) { accionHoja(ac.dataset.hoja); return; }
    const dia = t.closest('[data-elegir-dia]');
    if (dia) { eleccion.fecha = dia.dataset.elegirDia; pintarHoja(); return; }
    const mo = t.closest('[data-momento]');
    if (mo) { eleccion.momento = mo.dataset.momento; pintarHoja(); return; }
    const pq = t.closest('[data-pregunta]');
    if (pq) { enviarChat(pq.dataset.pregunta); return; }
    const ll = t.closest('[data-llenar]');
    if (ll) { const c = $('#chat-texto'); c.value = ll.dataset.llenar; c.focus(); c.setSelectionRange(c.value.length, c.value.length); return; }
    const a = t.closest('[data-accion]')?.dataset.accion;
    if (!a) return;
    const d = plan.dias.find((x) => x.fecha === actual);
    if (a === 'deshacer') deshacer();
    if (a === 'agregar') irACambio(`Agrega el ${diaSemana(actual)} ${diaNumero(actual)}: `);
    if (a === 'replanear') pedirCambio('replanear');
    if (a === 'descartar') { propuesta = null; pintarHoja(); }
    if (a === 'aceptar-claude' && propuesta && !propuesta.error) guardar(diasConPropuesta(propuesta));
    if (a === 'aceptar-reglas' && d) {
      const nuevo = aplicar(d, proyectar(d, ahoraMin(), pos, coordsBloque, lugares, (b) => estaHecha(claveHecha(d.fecha, b))));
      guardar(plan.dias.map((x) => (x.fecha === actual ? nuevo : x)), 'Listo: los horarios nuevos ya los ve toda la familia.');
    }
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id === 'form-chat') { e.preventDefault(); enviarChat($('#chat-texto').value); return; }
    if (e.target.id === 'form-cambio') {
      e.preventDefault();
      const texto = $('#texto-cambio').value.trim();
      if (texto) pedirCambio('editar', texto);
    }
  });
  window.addEventListener('hashchange', () => ir(location.hash.slice(1), { empuja: false }));
  // Deslizar a los lados cambia de día (menos sobre las filas que se desplazan solas).
  // Sobre una actividad, deslizarla a la izquierda descubre «Quitar», como en las listas de iOS.
  const ANCHO_QUITAR = 92;
  let x0 = null, y0 = null, fila = null, base = 0, horizontal = false;
  const cerrarFilas = (menos = null) => document.querySelectorAll('.act.desliz').forEach((li) => { if (li !== menos) { li.classList.remove('desliz'); li.querySelector('.tarjeta').style.transform = ''; } });
  $('#vista').addEventListener('touchstart', (e) => {
    if (e.target.closest('.filtros, textarea, input')) { x0 = null; return; }
    [x0, y0] = [e.touches[0].clientX, e.touches[0].clientY];
    const li = e.target.closest('.act');
    fila = li?.querySelector('.quitar-act') ? li : null;
    base = fila?.classList.contains('desliz') ? -ANCHO_QUITAR : 0;
    horizontal = false;
    cerrarFilas(fila);
  }, { passive: true });
  $('#vista').addEventListener('touchmove', (e) => {
    if (x0 == null || !fila) return;
    const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
    if (!horizontal && (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy))) return;
    horizontal = true;
    fila.classList.add('arrastrando');
    fila.querySelector('.tarjeta').style.transform = `translateX(${Math.max(-ANCHO_QUITAR - 20, Math.min(0, base + dx))}px)`;
  }, { passive: true });
  $('#vista').addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    if (fila) {
      if (horizontal) {
        const abre = base + dx < -ANCHO_QUITAR / 2;
        fila.classList.remove('arrastrando');
        fila.classList.toggle('desliz', abre);
        fila.querySelector('.tarjeta').style.transform = abre ? `translateX(-${ANCHO_QUITAR}px)` : '';
        fila.dataset.recien = '1'; // el toque que termina el gesto no abre la ficha
        const f = fila; setTimeout(() => { delete f.dataset.recien; }, 350);
      }
    } else if (Math.abs(dx) > 70 && Math.abs(dy) < 45) mover(dx < 0 ? 1 : -1);
    x0 = null; fila = null;
  }, { passive: true });
  // Con «Quitar» a la vista: tocar la tarjeta la regresa; tocar «Quitar» pide confirmar.
  $('#vista').addEventListener('click', (e) => {
    const q = e.target.closest('[data-quitar]');
    const li = e.target.closest('.act');
    if (q) {
      e.stopPropagation();
      const d = plan.dias.find((x) => x.fecha === actual), b = d?.bloques[Number(q.dataset.quitar)];
      cerrarFilas();
      if (b) confirmar({ titulo: `¿Quitar «${sinPrefijo(b.titulo)}»?`, texto: `Se quita del ${diaSemana(d.fecha)} para toda la familia. Se puede deshacer justo después.`, boton: 'Quitar', peligro: true }).then((si) => { if (si) quitarBloque(d.fecha, Number(q.dataset.quitar)); });
      return;
    }
    if (li?.dataset.recien || li?.classList.contains('desliz')) { e.stopPropagation(); e.preventDefault(); if (!li.dataset.recien) cerrarFilas(); return; }
    cerrarFilas();
  }, true);
  window.addEventListener('online', estadoRed);
  window.addEventListener('offline', estadoRed);
  estadoRed();
}

// ---------- Sin internet ----------
function estadoRed() {
  const sin = !navigator.onLine || planDeCopia;
  $('#sin-red').hidden = !sin;
  if (sin && plan?.actualizado) {
    const f = new Date(plan.actualizado);
    $('#sin-red').textContent = `Sin señal · plan del ${f.getDate()}/${f.getMonth() + 1}`;
    $('#sin-red').title = `Plan guardado el ${f.toLocaleString('es-MX')}`;
  }
}


/** Cada minuto: si alguien (Isra) cambió el plan, se trae; si es hoy, se recalcula la hora. */
function enVivo() {
  setInterval(async () => {
    if (document.hidden || ocupado || hoja?.tipo === 'cambio' || document.activeElement?.matches('input, textarea')) return;
    try {
      const nuevo = await planDelWorker();
      if (planDeCopia) { planDeCopia = false; estadoRed(); }
      if (nuevo.actualizado !== plan.actualizado) {
        plan = nuevo;
        if (hoja?.tipo === 'bloque') cerrarHoja(); // los bloques pudieron cambiar de lugar
        avisar('El plan se actualizó.');
      }
    } catch { /* sin Worker o sin señal: seguimos con lo que hay */ }
    sincronizarHechas();
    sincronizarAuto();
    if (!PRUEBA.get('pos')) ubicar(); // por si el celular dejó de avisar que se movieron
    if (actual === hoyISO()) refrescar();
  }, 60000);
}

// ---------- Entrada: ¿quién eres? + tu contraseña (la revisa el Worker) ----------
function pedirAcceso() {
  return new Promise((listo) => {
    if (sesion()) return listo();
    const capa = $('#capa-acceso');
    $('#acceso-quien').innerHTML = PERSONAS.map(([id, nombre]) => `<label><input type="radio" name="quien" value="${id}" required><span>${esc(nombre)}</span></label>`).join('');
    capa.hidden = false;
    const error = (t) => { $('#acceso-error').textContent = t; $('#acceso-error').hidden = !t; };
    $('#acceso-quien').addEventListener('change', () => { error(''); $('#acceso').focus(); });
    $('#form-acceso').addEventListener('submit', async (e) => {
      e.preventDefault();
      const quien = new FormData(e.target).get('quien');
      const boton = $('#form-acceso button[type=submit]');
      if (!quien) return error('Elige quién eres.');
      boton.disabled = true; error('');
      try {
        await entrar(CONFIG.worker, quien, $('#acceso').value);
        $('#acceso').value = '';
        capa.hidden = true;
        listo();
      } catch (x) {
        error(x.mensaje ?? 'No se pudo entrar.');
        $('#acceso').select();
      } finally { boton.disabled = false; }
    });
  });
}
/** Al abrir: confirma con el servidor que la sesión sigue viva y qué puede hacer; después carga lo privado si toca. */
async function revisarSesion() {
  try {
    const d = await json(`${CONFIG.worker}/sesion`, { headers: conAcceso(), signal: AbortSignal.timeout?.(6000) });
    actualizarPermisos(d.permisos ?? []);
  } catch { /* sin señal: se sigue con lo que ya se sabía */ }
  document.querySelectorAll('.solo-plan').forEach((el) => { el.hidden = !tienePin(); });
  if (puede('compras') && !privado) {
    privado = await import('./compras.js').catch(() => null);
    privado?.iniciar({ quien: sesion()?.quien, worker: CONFIG.worker, cabeceras: conAcceso, hoy: hoyISO, avisar, alCambiar: pintarPasos, sinSesion: sesionCaida });
  }
}

async function arrancar() {
  await pedirAcceso();
  document.documentElement.classList.add('adentro');
  eventos();
  try {
    await cargar();
  } catch (e) {
    console.error(e);
    $('#vista').innerHTML = '<div class="aviso">No pude cargar el plan. Revisa la señal y vuelve a abrir la página.</div>';
    return;
  }
  ir(location.hash.slice(1) || inicial());
  revisarSesion();
  estadoRed();
  enVivo();
  // Cada vez que se abre (o se vuelve a la app) se toma la ubicación de ese momento.
  if (!PRUEBA.get('pos')) {
    ubicar();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) ubicar(); });
    window.addEventListener('pageshow', (e) => { if (e.persisted) ubicar(); });
  }
  if ('serviceWorker' in navigator && !SIMULAR) navigator.serviceWorker.register('sw.js').catch(console.error);
}

arrancar();
