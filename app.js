// Página del viaje a California: un día por pantalla, lo confirmado arriba, lugares cercanos abajo.
// Plan inteligente: motor.js recorre lo movible según la hora y la ubicación; Claude (por el Worker)
// propone reacomodos más finos y contesta preguntas. Isra acepta los cambios con su PIN y todos los ven.
import { proyectar, aplicar, minutosViaje, metros, minutos, aHHMM } from './motor.js';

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
const ESTADOS = { confirmado: 'Confirmado', plan: 'Plan', sugerencia: 'Sugerencia', opcional: 'Opcional', 'por-confirmar': 'Por confirmar' };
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
let respuestaClaude = '';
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
const textoClaude = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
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
async function json(url, op) {
  const r = await fetch(url, { cache: 'no-cache', ...op });
  if (!r.ok) {
    const e = new Error(`${url}: ${r.status}`);
    e.status = r.status;
    e.datos = await r.json().catch(() => null);
    throw e;
  }
  return r.json();
}
async function planDelWorker() {
  if (!CONFIG.worker) throw new Error('sin worker');
  return json(`${CONFIG.worker}/plan`);
}
async function cargar() {
  const [p, s, l] = await Promise.allSettled([
    planDelWorker().catch(() => json('datos/plan.json')),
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
  const cv = lugares.filter((l) => l.zona === 'chula-vista');
  if (!cv.length) return null;
  return { lat: cv.reduce((a, l) => a + l.lat, 0) / cv.length, lng: cv.reduce((a, l) => a + l.lng, 0) / cv.length };
}
function coordsBloque(b) {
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
  if (v !== actual) { verTodos = false; propuesta = null; respuestaClaude = ''; }
  actual = v;
  if (empuja && location.hash !== `#${v}`) history.replaceState(null, '', `${location.search}#${v}`);
  pintarDias();
  pintarPasos();
  const y = window.scrollY;
  $('#vista').innerHTML = v === 'antes' ? vistaAntes() : v === 'info' ? vistaInfo() : vistaDia(plan.dias.find((d) => d.fecha === v));
  if (v !== 'antes' && v !== 'info') pintarCerca();
  if (!$('#capa-mapa').hidden) pintarMapa(diaDelMapa());
  if (v === 'antes') conectarTareas();
  window.scrollTo({ top: arriba ? 0 : y });
}
const refrescar = () => ir(actual, { empuja: false, arriba: false });
function pintarPasos() {
  const i = vistas.indexOf(actual);
  const [ant, sig] = [vistas[i - 1], vistas[i + 1]];
  const nombre = (v) => (v === 'antes' ? 'Antes' : v === 'info' ? 'Datos' : `${diaCorto(v)} ${aFecha(v).getUTCDate()}`);
  $('#anterior').disabled = !ant;
  $('#siguiente').disabled = !sig;
  $('#anterior span').textContent = ant ? nombre(ant) : '';
  $('#siguiente span').textContent = sig ? nombre(sig) : '';
}
const mover = (paso) => { const v = vistas[vistas.indexOf(actual) + paso]; if (v) ir(v); };

// ---------- Vista de un día ----------
function vistaDia(d) {
  const n = plan.dias.indexOf(d) + 1;
  const esHoy = d.fecha === hoyISO();
  const pr = esHoy ? proyectar(d, ahoraMin(), pos, coordsBloque, lugares) : null;
  const bloques = d.bloques.map((b, i) => bloqueHTML(b, i, pr)).join('');
  return `
    <section class="portada">
      <div class="fecha">Día ${n} de ${plan.dias.length} · ${diaLargo(d.fecha)}${esHoy ? '<span class="etiqueta-hoy">HOY</span>' : ''}</div>
      <h1>${esc(d.titulo)}</h1>
      <p>${esc(d.resumen)}</p>
    </section>
    <section class="seccion">
      <h2 class="con-accion">El plan ${CONFIG.worker ? '<button class="boton claro chico" type="button" data-accion="ir-cambio">✏️ Cambiar</button>' : ''}</h2>
      ${esHoy ? panelInteligente(d, pr) : ''}
      <ol class="linea">${bloques}</ol>
      ${CONFIG.worker ? '<button class="agregar" type="button" data-accion="agregar">＋ Agregar algo a este día</button>' : ''}
    </section>
    ${d.llevar?.length ? `<section class="seccion"><h2>Llevar hoy</h2><div class="llevar">${d.llevar.map((x) => `<span>${esc(x)}</span>`).join('')}</div></section>` : ''}
    ${CONFIG.worker ? seccionCambio() + seccionPregunta() : ''}
    <section class="seccion" id="cerca"></section>
    <p class="pie">Plan actualizado el ${esc(fmt((plan.actualizado || '').slice(0, 10) || INICIO, { day: 'numeric', month: 'long' }))}.</p>`;
}

// ---------- Baños: siempre a la mano ----------
const banos = () => lugares.filter((l) => l.tipo === 'bano');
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

function bloqueHTML(b, i, pr) {
  const s = b.sitio ? sitio(b.sitio) : b.direccion ? { nombre: '', direccion: b.direccion } : null;
  const f = pr?.filas[i];
  const esAhora = pr && i === pr.actual;
  const movido = f && !f.noAlcanza && !f.salta && f.retraso >= 10 && !b.fijo;
  const clases = ['bloque', esAhora && 'ahora', b.estado === 'opcional' && 'opcional', f?.noAlcanza && 'no-alcanza'].filter(Boolean).join(' ');
  return `
    <li class="${clases}">
      <div class="hora">${b.hora ? (movido ? `<s>${hora12(b.hora)}</s>${horaHTML(aHHMM(f.inicio))}` : horaHTML(b.hora)) : '—'}
        ${b.zona_hora ? `<small>${esc(b.zona_hora)}</small>` : ''}
        ${esAhora ? '<span class="ahora-texto">Ahora</span>' : ''}</div>
      <div>
        <span class="estado ${b.estado}">${ESTADOS[b.estado] ?? ''}</span>
        ${b.fijo ? '<span class="estado fijo">Fijo</span>' : ''}
        ${movido ? `<span class="estado movido">+${f.retraso} min</span>` : ''}
        ${f?.noAlcanza ? '<span class="estado no-alcanza">Ya no alcanza</span>' : ''}
        ${b.alternativa ? '<span class="estado alternativa">Una opción</span>' : ''}
        <h3>${esc(b.titulo)}</h3>
        ${b.detalle ? `<p>${textoClaude(b.detalle)}</p>` : ''}
        ${CONFIG.worker && !b.fijo ? `<button class="editar-b" type="button" data-editar="${i}" aria-label="Cambiar ${esc(b.titulo)} con Claude">✏️ Cambiar</button>` : ''}
        ${f?.noAlcanza ? `<p class="alerta">Cierra a las ${hora12(f.cierra)} y llegarían como a las ${hora12(aHHMM(f.inicio))}.</p>
          ${f.opciones.length ? `<div class="opciones"><b>En su lugar, cerca:</b>${f.opciones.map((o) => `
            <a class="opcion" href="${urlGoogle(o)}" target="_blank" rel="noopener">${TIPOS[o.tipo]?.[0] ?? '📍'} ${esc(o.nombre)} <span>~${o.viaje.min} min</span></a>`).join('')}</div>` : ''}` : ''}
        ${s ? `<div class="sitio">
          <div class="dir">${s.nombre ? `<b>${esc(s.nombre)}</b> · ` : ''}${esc(s.direccion ?? '')}</div>
          ${s.horario ? `<div class="horario">🕒 ${esc(s.horario)}</div>` : ''}
          ${f && f.viaje > 0 && !b.traslado ? `<div class="horario">🚗 ~${f.viaje} min desde donde van</div>` : ''}
          ${banoDeParada(b)}
          ${botonesMapa(s)}
        </div>` : ''}
      </div>
    </li>`;
}

function banoDeParada(b) {
  if (b.sitio === 'casa' || b.traslado) return ''; // en la casa hay baño 😄
  const c = coordsBloque(b);
  const [x] = c ? banosCerca(c, 1) : [];
  if (!x || x.viaje.m > 2500) return '';
  return `<div class="horario">🚻 Baño cerca: <a href="${urlGoogle(x)}" target="_blank" rel="noopener">${esc(x.nombre)}</a> · ${textoViaje(x.viaje)}</div>`;
}

// ---------- Plan inteligente: avisos, aceptar y Claude ----------
function panelInteligente(d, pr) {
  const avisos = pr.avisos.map((a) => `<p class="aviso-${a.tipo}">${esc(a.texto)}</p>`).join('');
  const puedeAceptar = CONFIG.worker && pr.hayCambios;
  return `
    <div class="inteligente">
      ${avisos || '<p>Van a tiempo. 👌</p>'}
      ${!pos ? '<p class="sub">Activa tu ubicación (abajo) para que el plan considere dónde están.</p>' : ''}
      <div class="acciones">
        ${puedeAceptar ? '<button class="boton" type="button" data-accion="aceptar-reglas">Aceptar para todos</button>' : ''}
        ${CONFIG.worker ? `<button class="boton claro" type="button" data-accion="replanear" ${ocupado ? 'disabled' : ''}>${ocupado === 'replanear' ? 'Pensando…' : '✨ Replanear con Claude'}</button>` : ''}
      </div>
    </div>`;
}

// ---------- Cambiar el plan con Claude (cualquiera propone, Isra acepta con PIN) ----------
function seccionCambio() {
  return `
    <section class="seccion" id="cambio">
      <h2>Cambiar el plan con Claude</h2>
      <form class="pregunta" id="form-cambio">
        <label class="sub" for="texto-cambio">Agrega, mueve o quita lo que quieran. Claude acomoda horas y lugares; Isra acepta con su PIN.</label>
        <textarea id="texto-cambio" rows="2" maxlength="800" placeholder="Ej.: agrega SeaWorld el viernes en la tarde · quita Coronado · el domingo queremos ir a la playa primero" required></textarea>
        <button class="boton" type="submit" ${ocupado ? 'disabled' : ''}>${ocupado === 'editar' ? 'Pensando…' : '✨ Proponer cambio'}</button>
      </form>
      ${propuesta ? propuestaHTML(propuesta) : ''}
      ${localStorage.getItem('pin') ? '<button class="boton claro chico deshacer" type="button" data-accion="deshacer">↩︎ Deshacer el último cambio</button>' : ''}
      <div id="pin-caja" class="pin-caja"></div>
    </section>`;
}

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
        <button class="boton" type="button" data-accion="aceptar-claude">Aceptar para todos</button>
        <button class="boton claro" type="button" data-accion="descartar">Descartar</button>
      </div>
      <p class="sub">Consultas a Claude hoy: ${p.usadas} de ${p.limite}.</p>
    </div>`;
}

function contextoClaude(d) {
  const esHoy = d.fecha === hoyISO();
  const pr = proyectar(d, ahoraMin(), esHoy ? pos : null, coordsBloque, lugares);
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
  const d = plan.dias.find((x) => x.fecha === actual);
  ocupado = modo;
  refrescar();
  try {
    propuesta = await json(`${CONFIG.worker}/editar`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...contextoClaude(d), modo, instruccion }),
    });
  } catch (e) {
    propuesta = { error: true, mensaje: e.datos?.mensaje ?? 'No hubo conexión con Claude. Revisa la señal.' };
  }
  ocupado = '';
  refrescar();
  $('#cambio .propuesta')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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

async function guardar(dias) {
  const pin = localStorage.getItem('pin');
  if (!pin) return pedirPin(() => guardar(dias));
  try {
    await json(`${CONFIG.worker}/plan`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-PIN': pin },
      body: JSON.stringify({ ...plan, dias }),
    });
    plan = await planDelWorker();
    propuesta = null;
    refrescar();
    avisar('Listo: el plan nuevo ya lo ve toda la familia.');
  } catch (e) {
    if (e.status === 401) { localStorage.removeItem('pin'); return pedirPin(() => guardar(dias), 'Ese PIN no es. Intenta otra vez.'); }
    avisar('No se pudo guardar. Revisa la señal e intenta de nuevo.');
  }
}

// Regresa el plan a como estaba antes del último cambio aceptado (solo en el celular que ya tiene el PIN).
async function deshacer() {
  const pin = localStorage.getItem('pin');
  if (!pin) return pedirPin(deshacer);
  try {
    await json(`${CONFIG.worker}/plan/deshacer`, { method: 'POST', headers: { 'X-PIN': pin } });
    plan = await planDelWorker();
    propuesta = null;
    refrescar();
    avisar('Listo: el plan regresó a como estaba antes del último cambio.');
  } catch (e) {
    if (e.status === 401) { localStorage.removeItem('pin'); return pedirPin(deshacer, 'Ese PIN no es. Intenta otra vez.'); }
    avisar(e.datos?.error === 'sin-anterior' ? 'No hay un cambio anterior que deshacer.' : 'No se pudo deshacer. Revisa la señal.');
  }
}

function pedirPin(despues, error = '') {
  const caja = $('#pin-caja');
  if (!caja) return;
  caja.innerHTML = `
    <form class="pin" id="form-pin">
      <label for="pin">Solo Isra puede cambiar el plan de todos. PIN:</label>
      <div class="acciones">
        <input id="pin" type="password" inputmode="numeric" autocomplete="off" required>
        <button class="boton" type="submit">Aceptar</button>
      </div>
      ${error ? `<p class="alerta">${esc(error)}</p>` : ''}
    </form>`;
  caja.scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('#pin').focus({ preventScroll: true });
  $('#form-pin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('#pin').value.trim();
    try {
      await json(`${CONFIG.worker}/pin`, { method: 'POST', headers: { 'X-PIN': pin } });
      localStorage.setItem('pin', pin);
      caja.innerHTML = '';
      despues();
    } catch {
      pedirPin(despues, 'Ese PIN no es. Intenta otra vez.');
    }
  });
}

function avisar(texto) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.textContent = texto;
  t.hidden = false;
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => (t.hidden = true), 4000);
}

// ---------- Pregúntale a Claude ----------
function seccionPregunta() {
  return `
    <section class="seccion">
      <h2>Pregúntale a Claude</h2>
      <form class="pregunta" id="form-pregunta">
        <label class="sub" for="texto-pregunta">Sabe el plan de hoy, la hora y dónde están.</label>
        <textarea id="texto-pregunta" rows="2" maxlength="800" placeholder="¿Dónde comemos algo rápido con Diego cerca de aquí?" required></textarea>
        <button class="boton" type="submit" ${ocupado ? 'disabled' : ''}>${ocupado === 'pregunta' ? 'Pensando…' : 'Preguntar'}</button>
      </form>
      ${respuestaClaude ? `<div class="respuesta">${textoClaude(respuestaClaude)}</div>` : ''}
    </section>`;
}
async function preguntar(texto) {
  const d = plan.dias.find((x) => x.fecha === actual);
  ocupado = 'pregunta';
  refrescar();
  try {
    const r = await json(`${CONFIG.worker}/pregunta`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...contextoClaude(d), pregunta: texto }),
    });
    respuestaClaude = r.respuesta;
  } catch (e) {
    respuestaClaude = e.datos?.mensaje ?? 'No hubo conexión con Claude. Revisa la señal.';
  }
  ocupado = '';
  refrescar();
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
    L.marker([l.lat, l.lng], { icon: icono(L, '🚻', 'lugar-m bano'), keyboard: false, zIndexOffset: mapa.soloBanos ? 1000 : 250 })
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
  if (pos) {
    puntos.push([pos.lat, pos.lng]);
    L.circleMarker([pos.lat, pos.lng], { radius: 9, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 })
      .bindPopup('Aquí están').addTo(mapa.capas);
  }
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
  setTimeout(() => mapa.obj.invalidateSize(), 0);
}

// ---------- Menú ☰ y mapa a pantalla completa ----------
const diaDelMapa = () => plan.dias.find((d) => d.fecha === actual) ?? plan.dias.find((d) => d.fecha === hoyISO()) ?? plan.dias[0];
function menu(abrir) {
  $('#menu').hidden = !abrir;
  $('#menu-fondo').hidden = !abrir;
  $('#menu-boton').setAttribute('aria-expanded', String(abrir));
  if (abrir) $('#menu button').focus();
}
function abrirMapa() {
  const d = diaDelMapa();
  $('#titulo-mapa').textContent = `Mapa · ${diaLargo(d.fecha)}`;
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
  $('#cerrar-mapa').focus();
}
function cerrarMapa() {
  $('#capa-mapa').hidden = true;
  document.body.classList.remove('sin-scroll');
  $('#menu-boton').focus();
}
// Lleva al cuadro «Cambiar el plan con Claude» (y si hace falta, al día de hoy o al primero).
function irACambio(texto) {
  if (!plan.dias.some((x) => x.fecha === actual)) ir(plan.dias.find((x) => x.fecha === hoyISO())?.fecha ?? plan.dias[0].fecha);
  const t = $('#texto-cambio');
  if (!t) return;
  if (texto) t.value = texto;
  t.scrollIntoView({ behavior: 'smooth', block: 'center' });
  t.focus({ preventScroll: true });
}
function soloBanos(si) {
  mapa.soloBanos = si;
  $('#solo-banos').setAttribute('aria-pressed', String(si));
  $('#solo-banos').textContent = si ? '🚻 Ver todo' : '🚻 Solo baños';
}
function abrirBanos() {
  const d = diaDelMapa();
  const desde = puntoDeBusqueda(d);
  const lista = banosCerca(desde, 4);
  const de = pos ? 'de donde están' : 'de la parada del día';
  $('#lista-bano').innerHTML = lista.length
    ? `<p class="sub">Los más cercanos ${de}${pos ? '' : ' (activen la ubicación para que sea desde ustedes)'}.</p>
      <ol class="banos">${lista.map((l) => `
        <li><div><b>${esc(l.nombre)}</b><span>${textoViaje(l.viaje)}</span>${l.nota ? `<small>${esc(l.nota)}</small>` : ''}</div>
          <a class="boton" href="${urlGoogle(l)}" target="_blank" rel="noopener">Ir</a></li>`).join('')}</ol>`
    : '<p class="sub">Aún no hay baños en la lista.</p>';
  $('#capa-bano').hidden = false;
  $('#cerrar-bano').focus();
}
function cerrarBanos() {
  $('#capa-bano').hidden = true;
  $('#boton-bano').focus();
}

// ---------- Cerca de ti ----------
function pintarCerca() {
  const caja = $('#cerca');
  if (!caja) return;
  const d = plan.dias.find((x) => x.fecha === actual);
  if (!lugares.length) {
    caja.innerHTML = '<h2>Cerca de ti</h2><div class="aviso">La lista de lugares cercanos llega muy pronto.</div>';
    return;
  }
  let lista = pos ? lugares.slice() : lugares.filter((l) => d.zonas.includes(l.zona));
  if (filtro !== 'todo') lista = lista.filter((l) => l.tipo === filtro);
  if (pos) lista.sort((a, b) => metros(pos, a) - metros(pos, b));
  else lista.sort((a, b) => d.zonas.indexOf(a.zona) - d.zonas.indexOf(b.zona));
  const total = lista.length;
  if (!verTodos) lista = lista.slice(0, 6);
  const tipos = ['todo', ...Object.keys(TIPOS)];
  caja.innerHTML = `
    <h2>${pos ? 'Cerca de ti' : 'Lugares para este día'} <span class="sub">${pos ? 'según tu ubicación' : ''}</span></h2>
    ${pos ? '' : `<div class="aviso">Para ver primero lo más cercano a donde estás, activa tu ubicación.
        <br><button class="boton" type="button" id="ubicar">📍 Usar mi ubicación</button>
        <span id="error-ubicacion"></span></div>`}
    <div class="filtros" role="group" aria-label="Filtrar lugares">
      ${tipos.map((t) => `<button class="filtro" type="button" data-t="${t}" aria-pressed="${t === filtro}">
        ${t === 'todo' ? 'Todo' : `${TIPOS[t][0]} ${TIPOS[t][1]}`}</button>`).join('')}
    </div>
    ${lista.length ? `<ul class="lugares">${lista.map((l) => `
      <li class="lugar">
        <div class="icono" aria-hidden="true">${TIPOS[l.tipo]?.[0] ?? '📍'}</div>
        <div>
          <h3>${esc(l.nombre)}</h3>
          <p>${pos ? `<span class="dist">${textoDistancia(pos, l)}</span> · ` : ''}${esc(l.nota)}</p>
        </div>
        <a class="boton claro" href="${urlGoogle(l)}" target="_blank" rel="noopener" aria-label="Cómo llegar a ${esc(l.nombre)}">Ir</a>
      </li>`).join('')}</ul>` : '<div class="aviso">No hay lugares de este tipo en la lista.</div>'}
    ${total > lista.length ? `<button class="boton claro mas" type="button" id="ver-mas">Ver ${total - lista.length} más</button>` : ''}`;
}

function ubicar() {
  if (!('geolocation' in navigator)) return mostrarErrorUbicacion('Este celular no permite compartir la ubicación.');
  if (vigia != null) return;
  vigia = navigator.geolocation.watchPosition(
    (p) => {
      const nueva = { lat: p.coords.latitude, lng: p.coords.longitude };
      const antes = pos;
      pos = nueva;
      localStorage.setItem('ubicacion', 'si');
      if (!antes || metros(antes, nueva) > 75) refrescar();
    },
    (e) => {
      if (vigia != null) navigator.geolocation.clearWatch(vigia);
      vigia = null;
      if (e.code === e.PERMISSION_DENIED) {
        localStorage.removeItem('ubicacion');
        mostrarErrorUbicacion(ES_IOS
          ? 'No hay permiso. En el iPhone: Ajustes › Privacidad y seguridad › Localización › Safari › «Al usar la app».'
          : 'No hay permiso. Toca el candado junto a la dirección de la página y permite la ubicación.');
      } else {
        mostrarErrorUbicacion('No pude leer la ubicación. Intenta de nuevo en un momento.');
      }
    },
    { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 },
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
          ${t.enlace ? `<p><a href="${esc(t.enlace)}" target="_blank" rel="noopener">${esc(t.enlace.replace('https://', ''))}</a></p>` : ''}</label>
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
  $('#dias').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) ir(b.dataset.v); });
  $('#menu-boton').addEventListener('click', () => menu($('#menu').hidden));
  $('#menu-fondo').addEventListener('click', () => menu(false));
  $('#menu').addEventListener('click', (e) => {
    const a = e.target.closest('[data-abrir]')?.dataset.abrir;
    if (!a) return;
    menu(false);
    if (a === 'mapa') abrirMapa(); else if (a === 'cambiar') irACambio(''); else ir(a);
  });
  $('#cerrar-mapa').addEventListener('click', cerrarMapa);
  $('#solo-banos').addEventListener('click', () => { soloBanos(!mapa.soloBanos); mapa.enfocar = mapa.soloBanos; pintarMapa(diaDelMapa()); });
  $('#boton-bano').addEventListener('click', abrirBanos);
  $('#cerrar-bano').addEventListener('click', cerrarBanos);
  $('#capa-bano').addEventListener('click', (e) => { if (e.target.id === 'capa-bano') cerrarBanos(); });
  $('#banos-mapa').addEventListener('click', () => { cerrarBanos(); soloBanos(true); mapa.enfocar = true; abrirMapa(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#capa-bano').hidden) cerrarBanos();
    else if (!$('#capa-mapa').hidden) cerrarMapa(); else if (!$('#menu').hidden) menu(false);
  });
  $('#anterior').addEventListener('click', () => mover(-1));
  $('#siguiente').addEventListener('click', () => mover(1));
  $('#vista').addEventListener('click', (e) => {
    const f = e.target.closest('.filtro');
    if (f) { filtro = f.dataset.t; verTodos = false; pintarCerca(); return; }
    if (e.target.closest('#ubicar')) { e.target.closest('#ubicar').textContent = 'Buscando…'; ubicar(); return; }
    if (e.target.closest('#ver-mas')) { verTodos = true; pintarCerca(); return; }
    const ed = e.target.closest('[data-editar]');
    if (ed) {
      const b = plan.dias.find((x) => x.fecha === actual).bloques[+ed.dataset.editar];
      const t = $('#texto-cambio');
      t.value = `Sobre «${b.titulo}»${b.hora ? ` (${hora12(b.hora)})` : ''}: `;
      t.scrollIntoView({ behavior: 'smooth', block: 'center' });
      t.focus({ preventScroll: true });
      return;
    }
    const a = e.target.closest('[data-accion]')?.dataset.accion;
    const d = plan.dias.find((x) => x.fecha === actual);
    if (a === 'ir-cambio') { irACambio(''); return; }
    if (a === 'deshacer') { deshacer(); return; }
    if (a === 'agregar') { irACambio(`Agrega el ${diaLargo(actual)}: `); return; }
    if (a === 'replanear') pedirCambio('replanear');
    if (a === 'descartar') { propuesta = null; refrescar(); }
    if (a === 'aceptar-claude' && propuesta && !propuesta.error) guardar(diasConPropuesta(propuesta));
    if (a === 'aceptar-reglas') {
      const nuevo = aplicar(d, proyectar(d, ahoraMin(), pos, coordsBloque, lugares));
      guardar(plan.dias.map((x) => (x.fecha === actual ? nuevo : x)));
    }
  });
  $('#vista').addEventListener('submit', (e) => {
    if (e.target.id === 'form-cambio') {
      e.preventDefault();
      const texto = $('#texto-cambio').value.trim();
      if (texto) pedirCambio('editar', texto);
      return;
    }
    if (e.target.id !== 'form-pregunta') return;
    e.preventDefault();
    const texto = $('#texto-pregunta').value.trim();
    if (texto) preguntar(texto);
  });
  window.addEventListener('hashchange', () => ir(location.hash.slice(1), { empuja: false }));
  // Deslizar a los lados cambia de día (menos sobre las filas que se desplazan solas).
  let x0 = null, y0 = null;
  $('#vista').addEventListener('touchstart', (e) => {
    if (e.target.closest('.filtros, textarea, input')) { x0 = null; return; }
    [x0, y0] = [e.touches[0].clientX, e.touches[0].clientY];
  }, { passive: true });
  $('#vista').addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 45) mover(dx < 0 ? 1 : -1);
    x0 = null;
  }, { passive: true });
  const red = () => ($('#sin-red').hidden = navigator.onLine);
  window.addEventListener('online', red);
  window.addEventListener('offline', red);
  red();
}

/** Cada minuto: si alguien (Isra) cambió el plan, se trae; si es hoy, se recalcula la hora. */
function enVivo() {
  setInterval(async () => {
    if (document.hidden || ocupado || document.activeElement?.matches('input, textarea')) return;
    try {
      const nuevo = await planDelWorker();
      if (nuevo.actualizado !== plan.actualizado) { plan = nuevo; avisar('El plan se actualizó.'); }
    } catch { /* sin Worker o sin señal: seguimos con lo que hay */ }
    if (actual === hoyISO()) refrescar();
  }, 60000);
}

async function arrancar() {
  eventos();
  try {
    await cargar();
  } catch (e) {
    console.error(e);
    $('#vista').innerHTML = '<div class="aviso">No pude cargar el plan. Revisa la señal y vuelve a abrir la página.</div>';
    return;
  }
  ir(location.hash.slice(1) || inicial());
  enVivo();
  if (!pos && localStorage.getItem('ubicacion') === 'si') {
    const p = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null);
    if (!p || p.state === 'granted') ubicar();
  }
  if ('serviceWorker' in navigator && !SIMULAR) navigator.serviceWorker.register('sw.js').catch(console.error);
}

arrancar();
