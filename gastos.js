// Gastos del viaje: solo un registro de quién pagó qué. No reparte ni calcula deudas.
// Se guardan en el Worker (KV `gastos`, con la contraseña de la familia) y una copia en el celular:
// sin señal se anota igual y se sube solo cuando vuelve.

import { confirmar } from './confirmar.js';

const PAGAN = ['Isra', 'Ezequiel', 'Lupita', 'Carla', 'Fernando'];
const TODOS = ['Isra', 'Carla', 'Diego', 'Ezequiel', 'Fernando', 'Lupita'];
// Los dos grupos que al final se hacen cuentas. Lo que es «para Todos» les toca mitad y mitad (son 3 y 3).
const GRUPOS = [
  { id: 'a', nombre: 'Isra, Carla y Diego', gente: ['Isra', 'Carla', 'Diego'] },
  { id: 'b', nombre: 'Ezequiel, Fernando y Lupita', gente: ['Ezequiel', 'Fernando', 'Lupita'] },
];
const grupoDe = (persona) => GRUPOS.find((g) => g.gente.includes(persona));
const esGrupo = (para, g) => para.length === g.gente.length && g.gente.every((n) => para.includes(n));

const $ = (s, el = document) => el.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const leer = (clave, vacio) => { try { return JSON.parse(localStorage.getItem(clave) || 'null') ?? vacio; } catch { return vacio; } };
const escribir = (clave, v) => { try { localStorage.setItem(clave, JSON.stringify(v)); } catch { /* sin espacio: seguimos */ } };
const dinero = (n, moneda = 'MXN') => `${moneda === 'USD' ? 'US$' : '$'}${new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`;
const numero = (t) => { const n = parseFloat(String(t).replace(/,/g, '').trim()); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null; };
const diaCorto = (iso) => new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${iso}T12:00:00Z`)).replace(/\./g, '');

let cfg = null; // { worker, cabeceras, hoy, avisar }
let estado = leer('gastos', { gastos: [], cambios: [], tc: { valor: null, mod: 0 } });
estado.cambios ??= [];
let cola = leer('gastos-cola', { gastos: [] }); // lo que falta subir
cola.cambios ??= [];
let filtroGrupo = ''; // en «Cómo vamos»: al tocar un grupo, la lista de abajo muestra solo lo suyo
let cambioEd = null; // el cambio de efectivo que se está corrigiendo
let pestana = 'anotar';
let borrador = null;
let subiendo = false;
let reintentos = 0;

const nuevoBorrador = () => ({
  id: '', quien: localStorage.getItem('gastos-quien') || '', concepto: '', monto: '', moneda: 'USD', forma: 'tarjeta',
  para: [...TODOS], nota: '', mxn: '', tc: String(ultimoTc() ?? ''), fecha: cfg.hoy(),
});
const borrados = () => estado.gastos.filter((g) => g.borrado).sort((a, b) => b.mod - a.mod);
const vivos = () => estado.gastos.filter((g) => !g.borrado).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.mod - a.mod);
const paraTexto = (para) => (para.length === TODOS.length ? 'Todos' : GRUPOS.find((g) => esGrupo(para, g))?.nombre ?? (para.join(', ') || 'Sin anotar'));

/** Cambios de efectivo vigentes, del más viejo al más nuevo. Si aún no hay ninguno, sirve el dato único de antes. */
const cambiosVivos = () => {
  const lista = (estado.cambios ?? []).filter((c) => !c.borrado).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.mod - b.mod);
  return lista.length || !estado.tc?.valor ? lista : [{ id: '', fecha: '0000-00-00', valor: estado.tc.valor, mod: estado.tc.mod }];
};
/** A cómo estaba el dólar en efectivo ese día: el cambio más reciente hasta esa fecha; antes del primero, el primero. */
export function tcDe(fecha, lista = cambiosVivos()) {
  let tc = lista[0]?.valor ?? null;
  for (const c of lista) if (c.fecha <= fecha) tc = c.valor;
  return tc;
}

/** A cómo salió el dólar de ESTE gasto en efectivo: el suyo; si es de antes de que se guardara por gasto, el de su fecha. */
const tcGasto = (g) => g.tc ?? tcDe(g.fecha);
/** El último «a cómo cambiaron» que se usó: sale ya escrito al anotar el siguiente gasto en dólares en efectivo. */
function ultimoTc() {
  const conTc = estado.gastos.filter((g) => !g.borrado && g.moneda === 'USD' && g.forma === 'efectivo' && g.tc).sort((a, b) => b.mod - a.mod)[0];
  return conTc?.tc ?? tcDe(cfg?.hoy?.() ?? '9999-12-31');
}

/** En pesos: { mxn, pendiente }. `pendiente` = falta el tipo de cambio (mxn es un estimado o null). */
export function enPesos(g, tc) {
  if (g.moneda === 'MXN') return { mxn: g.monto, pendiente: false };
  if (g.forma === 'tarjeta') return g.mxn ? { mxn: g.mxn, pendiente: false } : { mxn: tc ? g.monto * tc : null, pendiente: true };
  return tc ? { mxn: g.monto * tc, pendiente: false } : { mxn: null, pendiente: true };
}

// ---------- Guardar y sincronizar ----------
const unir = (a = [], b = []) => {
  const porId = new Map(a.map((x) => [x.id, x]));
  for (const x of b) { const p = porId.get(x.id); if (!p || x.mod >= p.mod) porId.set(x.id, x); }
  return [...porId.values()];
};
const sinLos = (lista = [], nuevos = []) => lista.filter((x) => !nuevos.some((n) => n.id === x.id));
function mezclar(base, cambios) {
  const tc = cambios.tc && cambios.tc.mod >= base.tc.mod ? cambios.tc : base.tc;
  return { gastos: unir(base.gastos, cambios.gastos), cambios: unir(base.cambios, cambios.cambios), tc };
}
function aplicar(cambios) {
  estado = mezclar(estado, cambios);
  cola = { gastos: [...sinLos(cola.gastos, cambios.gastos), ...(cambios.gastos ?? [])], cambios: [...sinLos(cola.cambios, cambios.cambios), ...(cambios.cambios ?? [])], tc: cambios.tc ?? cola.tc };
  escribir('gastos', estado);
  escribir('gastos-cola', cola);
  sincronizar();
}
const faltaSubir = () => cola.gastos.length > 0 || (cola.cambios?.length ?? 0) > 0 || Boolean(cola.tc);

export async function sincronizar() {
  if (!cfg?.worker || subiendo) return;
  subiendo = true;
  const enviado = cola;
  try {
    const r = await fetch(`${cfg.worker}/gastos`, faltaSubir()
      ? { method: 'POST', headers: cfg.cabeceras(), body: JSON.stringify(enviado) }
      : { headers: cfg.cabeceras(), cache: 'no-store' });
    if (r.status === 401) cfg.sinSesion?.();
    if (!r.ok) throw new Error(`gastos: ${r.status}`);
    const remoto = await r.json();
    // Lo que se anotó mientras subía sigue en la cola.
    const yaSubio = (lista = [], env = []) => lista.filter((g) => !env.some((e) => e.id === g.id && e.mod === g.mod));
    cola = { gastos: yaSubio(cola.gastos, enviado.gastos), cambios: yaSubio(cola.cambios, enviado.cambios), tc: cola.tc && cola.tc !== enviado.tc ? cola.tc : undefined };
    // Nunca se pierde nada: lo del servidor se SUMA a lo de este celular (no lo reemplaza). Si al servidor le
    // falta algo que este celular sí tiene (o lo tiene más viejo), se vuelve a subir.
    const enRemoto = new Map((remoto.gastos ?? []).map((g) => [g.id, g.mod]));
    const faltan = estado.gastos.filter((g) => !(enRemoto.get(g.id) >= g.mod) && !cola.gastos.some((c) => c.id === g.id));
    const cRemoto = new Map((remoto.cambios ?? []).map((c) => [c.id, c.mod]));
    const cFaltan = (estado.cambios ?? []).filter((c) => !(cRemoto.get(c.id) >= c.mod) && !cola.cambios.some((x) => x.id === c.id));
    estado = mezclar(mezclar(estado, remoto), cola);
    if (faltan.length) cola = { ...cola, gastos: [...cola.gastos, ...faltan] };
    if (cFaltan.length && 'cambios' in remoto) cola = { ...cola, cambios: [...cola.cambios, ...cFaltan] };
    if (estado.tc.mod > (remoto.tc?.mod ?? 0) && !cola.tc) cola = { ...cola, tc: estado.tc };
    escribir('gastos', estado);
    escribir('gastos-cola', cola);
    if (faltan.length && reintentos < 2) { reintentos++; setTimeout(sincronizar, 1500); } else if (!faltan.length) reintentos = 0;
  } catch (e) {
    console.warn(e.message); // sin señal: se queda en la cola
  } finally {
    subiendo = false;
    if (!$('#capa-gastos').hidden && !escribiendo()) pintar();
  }
}
const escribiendo = () => ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && $('#capa-gastos').contains(document.activeElement);

// ---------- Pantallas ----------
const chips = (nombre, lista, elegidos) => lista.map((n) => `<button type="button" class="chip-g" data-g="${nombre}" data-v="${esc(n)}" aria-pressed="${elegidos.includes(n)}">${esc(n)}</button>`).join('');
const dos = (nombre, opciones, valor) => `<div class="seg-g">${opciones.map(([v, t]) => `<button type="button" data-g="${nombre}" data-v="${v}" aria-pressed="${v === valor}">${t}</button>`).join('')}</div>`;

/** Los gastos agrupados por día, del más reciente al más viejo: [[fecha, gastos], …]. */
function porDia(lista) {
  const dias = new Map();
  for (const g of lista) dias.set(g.fecha, [...(dias.get(g.fecha) ?? []), g]);
  return [...dias.entries()].sort((a, b) => b[0].localeCompare(a[0]));
}
const diaLargo = (iso) => { const t = new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${iso}T12:00:00Z`)); return t[0].toUpperCase() + t.slice(1); };
// Nombres cortos de los grupos para botones angostos.
const corto = (g) => g.gente.join(' · ');

function vistaAnotar() {
  const b = borrador;
  const conBanco = b.moneda === 'USD' && b.forma === 'tarjeta';
  const conTc = b.moneda === 'USD' && b.forma === 'efectivo';
  if (!b.tc && !b.tcTocado) b.tc = String(ultimoTc() ?? ''); // el último que usaron, aunque haya llegado después del servidor
  const enGrupo = b.para.length === TODOS.length || GRUPOS.some((g) => esGrupo(b.para, g));
  return `
  <form id="form-gasto" class="form-g simple" novalidate>
    <div class="tarjeta-g">
      <label class="oculto" for="g-monto">¿Cuánto?</label>
      <div class="fila-monto"><input id="g-monto" data-campo="monto" class="monto-g" type="text" inputmode="decimal" placeholder="0.00" value="${esc(b.monto)}" autocomplete="off">${dos('moneda', [['USD', 'USD'], ['MXN', 'MXN']], b.moneda)}</div>
      <label class="oculto" for="g-concepto">¿En qué?</label>
      <input id="g-concepto" data-campo="concepto" type="text" maxlength="80" placeholder="¿En qué? Súper, gasolina, tacos…" value="${esc(b.concepto)}" autocomplete="off">
    </div>
    <span class="rotulo-g" id="g-quien">Pagó</span>
    <div class="chips-g" role="group" aria-labelledby="g-quien">${chips('quien', PAGAN, [b.quien])}</div>
    <span class="rotulo-g" id="g-para">Para</span>
    <div class="opciones-g" role="group" aria-labelledby="g-para">
      <button type="button" data-g="para-todos" aria-pressed="${b.para.length === TODOS.length}">Todos</button>
      ${GRUPOS.map((g) => `<button type="button" data-g="para-grupo" data-v="${g.id}" aria-pressed="${esGrupo(b.para, g)}">${esc(corto(g))}</button>`).join('')}
    </div>
    <details class="mas-g" ${enGrupo ? '' : 'open'}><summary>Solo algunas personas</summary>
      <div class="chips-g" role="group" aria-label="Personas">${chips('para', TODOS, enGrupo ? [] : b.para)}</div></details>
    <span class="rotulo-g">Con</span>
    ${dos('forma', [['tarjeta', 'Tarjeta'], ['efectivo', 'Efectivo']], b.forma)}
    ${conBanco ? `
    <label class="rotulo-g" for="g-mxn">Lo que cobró el banco, en pesos <small>(se puede llenar después)</small></label>
    <input id="g-mxn" data-campo="mxn" type="text" inputmode="decimal" placeholder="Pendiente" value="${esc(b.mxn)}" autocomplete="off">` : ''}
    ${conTc ? `
    <label class="rotulo-g" for="g-tc-gasto">Dólar a <small>(el último que usaron)</small></label>
    <input id="g-tc-gasto" data-campo="tc" type="text" inputmode="decimal" placeholder="Pendiente" value="${esc(b.tc)}" autocomplete="off">` : ''}
    <details class="mas-g" ${b.nota ? 'open' : ''}><summary>Agregar una nota</summary>
      <label class="oculto" for="g-nota">Nota</label>
      <textarea id="g-nota" data-campo="nota" rows="2" maxlength="300" placeholder="Cualquier observación">${esc(b.nota)}</textarea></details>
    <p id="g-error" class="alerta" role="alert" hidden></p>
    <button class="boton ancho" type="submit">${b.id ? 'Guardar cambios' : 'Guardar gasto'}</button>
    ${b.id ? '<button class="boton claro ancho borrar-g" type="button" data-g="borrar">Borrar gasto</button>' : `<p class="sub centro-g">Fecha: hoy, ${esc(diaCorto(b.fecha))}</p>`}
  </form>`;
}

function vistaVamos() {
  const lista = vivos();
  const grupoVisto = GRUPOS.find((g) => g.id === filtroGrupo);
  const visibles = grupoVisto ? lista.filter((g) => grupoVisto.gente.includes(g.quien)) : lista; // solo lo que pagó ese grupo
  let total = 0, pendientes = 0, usdSinTc = 0, sinGrupo = 0;
  const porPersona = Object.fromEntries(PAGAN.map((n) => [n, 0]));
  const cuenta = Object.fromEntries(GRUPOS.map((g) => [g.id, { pago: 0, toca: 0 }]));
  for (const g of lista) {
    const p = enPesos(g, tcGasto(g));
    if (p.pendiente) pendientes++;
    if (p.mxn == null) { usdSinTc += g.monto; continue; }
    total += p.mxn;
    porPersona[g.quien] = (porPersona[g.quien] ?? 0) + p.mxn;
    const paga = grupoDe(g.quien);
    const para = g.para.filter((n) => grupoDe(n));
    if (!paga || !para.length) { sinGrupo++; continue; }
    cuenta[paga.id].pago += p.mxn;
    for (const n of para) cuenta[grupoDe(n).id].toca += p.mxn / para.length;
  }
  const [a, b] = GRUPOS;
  const saldo = Math.round((cuenta[a.id].pago - cuenta[a.id].toca) * 100) / 100; // > 0: al grupo A le deben
  const debe = saldo > 0 ? b : a, cobra = saldo > 0 ? a : b;
  const avisos = [pendientes ? `Estimado: ${pendientes} con tipo de cambio pendiente` : '', usdSinTc ? `faltan ${dinero(usdSinTc, 'USD')} sin tipo de cambio` : '', sinGrupo ? `${sinGrupo} sin «para quién»` : ''].filter(Boolean).join(' · ');
  const ficha = (g) => `<button type="button" class="grupo-g" data-g="filtro-grupo" data-v="${g.id}" aria-pressed="${filtroGrupo === g.id}">
      <small>${esc(corto(g))}</small><b>${dinero(cuenta[g.id].pago)}</b><small>pagaron · les tocaba ${dinero(cuenta[g.id].toca)}</small>
      ${g.gente.filter((n) => PAGAN.includes(n)).map((n) => `<span><i>${esc(n)}</i>${dinero(porPersona[n] ?? 0)}</span>`).join('')}</button>`;
  return `
  <div class="saldo-g suave color">
    <span><small>Total del viaje</small><b>${dinero(total)}</b></span>
    <span><small>${Math.abs(saldo) < 0.005 ? 'Entre grupos' : `Para quedar parejos · a favor de ${esc(corto(cobra))}`}</small><b>${Math.abs(saldo) < 0.005 ? 'Van parejos' : dinero(Math.abs(saldo))}</b></span>
  </div>
  ${avisos ? `<p class="aviso-g">${avisos}.</p>` : ''}
  <div class="grupos-g2">${ficha(a)}${ficha(b)}</div>
  <h3 class="titulo-g" id="titulo-lista-g">${grupoVisto ? `Pagos de ${esc(corto(grupoVisto))}` : 'Todos los gastos'}${grupoVisto ? ' <button type="button" class="enlace-g" data-g="filtro-grupo" data-v="">Ver todos</button>' : ''}</h3>
  ${visibles.some((g) => { const gr = grupoDe(g.quien); return gr && g.para.length && g.para.every((n) => gr.gente.includes(n)); }) ? '<p class="sub nota-saldo"><em class="etq-propio">No se reparte</em> = lo pagó un grupo para sí mismo; no entra en las cuentas entre grupos.</p>' : ''}
  ${visibles.length ? porDia(visibles).map(([fecha, delDia]) => `
  <h4 class="dia-g"><span>${esc(diaLargo(fecha))}</span><span>${dinero(delDia.reduce((t, g) => t + (enPesos(g, tcGasto(g)).mxn ?? 0), 0))}</span></h4>
  <ul class="lista-g gastos-g">${delDia.map((g) => {
    const p = enPesos(g, tcGasto(g));
    const propio = p.mxn != null && grupoDe(g.quien) && g.para.length > 0 && g.para.every((n) => grupoDe(g.quien).gente.includes(n)); // lo pagó su grupo para su grupo: no entra en las cuentas
    const parte = '';
    return `<li class="${propio ? 'propio' : ''}"><button type="button" data-g="editar" data-v="${esc(g.id)}">
      <span><b>${esc(g.concepto)}</b>${propio ? '<em class="etq-propio">No se reparte</em>' : ''}<small>${esc(g.quien)} · para ${esc(g.para.length === TODOS.length ? 'todos' : GRUPOS.some((x) => esGrupo(g.para, x)) ? corto(GRUPOS.find((x) => esGrupo(g.para, x))) : g.para.join(', ') || '—')}</small>${parte ? `<small class="parte-g">${parte}</small>` : ''}${g.nota ? `<small class="nota-g">📝 ${esc(g.nota)}</small>` : ''}</span>
      <span class="monto-lista"><b>${p.mxn != null ? dinero(p.mxn) : dinero(g.monto, 'USD')}</b>${g.moneda === 'USD' && p.mxn != null ? `<small>${dinero(g.monto, 'USD')}</small>` : ''}${p.pendiente ? '<span class="pend-g">TC pendiente</span>' : ''}</span>
    </button></li>`;
  }).join('')}</ul>`).join('') : `<p class="sub">${grupoVisto ? 'Este grupo todavía no ha pagado nada.' : 'Todavía no hay gastos. Toca «＋ Gasto» para anotar el primero.'}</p>`}
  ${borrados().length ? `<details class="mas-g"><summary>Borrados (${borrados().length}) · siguen guardados</summary>
  <ul class="lista-g gastos-g borrados-g">${borrados().map((g) => `<li><button type="button" data-g="recuperar" data-v="${esc(g.id)}">
      <span><b>${esc(g.concepto)}</b><small>${esc(g.quien)} · ${esc(diaCorto(g.fecha))}</small></span>
      <span class="monto-lista"><b>${dinero(g.monto, g.moneda)}</b><small>Recuperar</small></span></button></li>`).join('')}</ul></details>` : ''}
  <button class="boton claro ancho respaldo-g" type="button" data-g="respaldo">📤 Guardar una copia</button>`;
}

/** Copia en un archivo (CSV, abre en Excel o Números) con TODO, también lo borrado. */
export function respaldar() {
  const celda = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const filas = [['Fecha', 'Quién pagó', 'En qué', 'Monto', 'Moneda', 'Forma', 'Cobró el banco (MXN)', 'Dólar usado', 'En pesos', 'TC pendiente', 'Para quién', 'Notas', 'Borrado', 'Id']];
  for (const g of [...estado.gastos].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.mod - b.mod)) {
    const tc = tcGasto(g);
    const p = enPesos(g, tc);
    filas.push([g.fecha, g.quien, g.concepto, g.monto, g.moneda, g.forma, g.mxn ?? '', g.moneda === 'USD' && !g.mxn ? tc ?? '' : '', p.mxn != null ? p.mxn.toFixed(2) : '', p.pendiente ? 'sí' : 'no', paraTexto(g.para), g.nota ?? '', g.borrado ? 'sí' : 'no', g.id]);
  }
  filas.push([], ['Cambios de efectivo', 'Pesos por dólar', 'Quitado']);
  for (const c of [...(estado.cambios ?? [])].sort((a, b) => a.fecha.localeCompare(b.fecha))) filas.push([c.fecha, c.valor, c.borrado ? 'sí' : 'no']);
  if (!(estado.cambios ?? []).length) filas.push(['Todo el viaje', estado.tc.valor ?? 'pendiente']);
  const csv = `\ufeff${filas.map((f) => f.map(celda).join(',')).join('\r\n')}`;
  const nombre = `gastos-california-${cfg.hoy()}.csv`;
  const archivo = new File([csv], nombre, { type: 'text/csv' });
  if (navigator.canShare?.({ files: [archivo] })) return navigator.share({ files: [archivo], title: 'Gastos del viaje' }).catch(() => {});
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(archivo), download: nombre });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function pintar() {
  const anotando = pestana === 'anotar';
  $('#gastos-cuerpo').innerHTML = `
    ${anotando ? '<button type="button" class="volver-g" data-g="cancelar">‹ Gastos</button>' : ''}
    <h2 id="gastos-titulo">${anotando ? (borrador?.id ? 'Corregir gasto' : 'Nuevo gasto') : 'Gastos'}</h2>
    ${faltaSubir() ? '<p class="aviso-g">Sin señal: está guardado en este celular y se sube solo al volver la señal.</p>' : ''}
    ${anotando ? vistaAnotar() : vistaVamos()}`;
}

function guardarGasto() {
  const b = borrador;
  const monto = numero(b.monto);
  const error = !b.quien ? 'Elige quién pagó.' : !b.concepto.trim() ? 'Escribe en qué se gastó.' : !monto ? 'Escribe cuánto fue.' : '';
  if (error) { const p = $('#g-error'); p.textContent = error; p.hidden = false; return; }
  const conBanco = b.moneda === 'USD' && b.forma === 'tarjeta';
  const g = {
    id: b.id || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, mod: Date.now(), fecha: b.fecha,
    quien: b.quien, concepto: b.concepto.trim(), monto, moneda: b.moneda, forma: b.forma, para: b.para,
    nota: b.nota.trim() || undefined, mxn: conBanco ? numero(b.mxn) : null,
    tc: b.moneda === 'USD' && b.forma === 'efectivo' ? numero(b.tc) : null,
  };
  localStorage.setItem('gastos-quien', b.quien);
  borrador = nuevoBorrador();
  pestana = 'vamos';
  aplicar({ gastos: [g] });
  pintar();
  cfg.avisar(b.id ? 'Gasto corregido.' : 'Gasto anotado.');
}

async function clic(e) {
  if (e.target.closest('#cerrar-gastos')) return cerrar();
  const el = e.target.closest('[data-g]');
  if (!el) return;
  const { g: accion, v } = el.dataset;
  if (accion === 'pestana') { pestana = v; if (v === 'anotar' && !borrador) borrador = nuevoBorrador(); }
  else if (accion === 'quien' || accion === 'moneda' || accion === 'forma') borrador[accion] = v;
  else if (accion === 'para-todos') borrador.para = borrador.para.length === TODOS.length ? [] : [...TODOS];
  else if (accion === 'filtro-grupo') {
    filtroGrupo = filtroGrupo === v ? '' : v;
    pintar();
    return;
  }
  else if (accion === 'para-grupo') { const g = GRUPOS.find((x) => x.id === v); borrador.para = esGrupo(borrador.para, g) ? [] : [...g.gente]; }
  else if (accion === 'para') {
    const actual = borrador.para.length === TODOS.length || GRUPOS.some((g) => esGrupo(borrador.para, g)) ? [] : borrador.para; // de «Todos» o de un grupo se pasa a elegir personas
    borrador.para = TODOS.filter((n) => (n === v ? !actual.includes(n) : actual.includes(n)));
  } else if (accion === 'editar') {
    const g = estado.gastos.find((x) => x.id === v);
    if (!g) return;
    borrador = { ...g, monto: String(g.monto), mxn: g.mxn ? String(g.mxn) : '', tc: String(g.tc ?? tcDe(g.fecha) ?? ''), nota: g.nota ?? '', para: [...g.para] };
    pestana = 'anotar';
  } else if (accion === 'respaldo') { respaldar(); return; }
  else if (accion === 'cambio') { const c = cambiosVivos().find((x) => x.id === v); cambioEd = c ? { ...c, fecha: c.id ? c.fecha : cfg.hoy() } : null; }
  else if (accion === 'cancelar-cambio') cambioEd = null;
  else if (accion === 'quitar-cambio') {
    const c = estado.cambios.find((x) => x.id === cambioEd?.id);
    if (!c || !(await confirmar({ titulo: '¿Quitar este cambio?', texto: `El del ${diaCorto(c.fecha)} a $${c.valor}. Queda guardado en el historial.`, boton: 'Quitar', peligro: true }))) return;
    cambioEd = null;
    aplicar({ cambios: [{ ...c, borrado: true, mod: Date.now() }] });
    cfg.avisar('Cambio quitado.');
  }
  else if (accion === 'recuperar') {
    const g = estado.gastos.find((x) => x.id === v);
    if (!g) return;
    aplicar({ gastos: [{ ...g, borrado: false, mod: Date.now() }] });
    cfg.avisar('Gasto recuperado.');
  } else if (accion === 'cancelar') { borrador = nuevoBorrador(); pestana = 'vamos'; }
  else if (accion === 'borrar') {
    const g = estado.gastos.find((x) => x.id === borrador.id);
    if (!g || !(await confirmar({ titulo: `¿Borrar «${g.concepto}»?`, texto: `${dinero(g.monto, g.moneda)}, lo pagó ${g.quien}.`, boton: 'Borrar', peligro: true }))) return;
    if (!(await confirmar({ titulo: '¿Seguro?', texto: `«${g.concepto}» ya no contará en el total. Queda guardado en «Borrados» y se puede recuperar.`, boton: 'Sí, borrar', peligro: true }))) return;
    borrador = nuevoBorrador(); pestana = 'vamos';
    aplicar({ gastos: [{ ...g, borrado: true, mod: Date.now() }] });
    cfg.avisar('Gasto quitado de la lista. Sigue guardado en «Borrados».');
  }
  pintar();
}

export function abrirGastos(cual = 'anotar') {
  pestana = cual === 'vamos' ? 'vamos' : 'anotar';
  borrador ??= nuevoBorrador();
  if (!borrador.id) borrador.fecha = cfg.hoy();
  pintar();
  $('#capa-gastos').hidden = false;
  document.body.classList.add('sin-scroll');
  sincronizar();
}
function cerrar() {
  $('#capa-gastos').hidden = true;
  document.body.classList.remove('sin-scroll');
}
export const gastosAbierto = () => !$('#capa-gastos').hidden;
export { cerrar as cerrarGastos };

export function iniciarGastos(opciones) {
  cfg = opciones;
  const capa = $('#capa-gastos');
  // En la barra: «Gastos» abre «Cómo vamos». El botón flotante «＋ Gasto» abre «Anotar».
  $('#boton-gastos').hidden = !cfg.worker;
  $('#boton-gastos').addEventListener('click', () => abrirGastos('vamos'));
  $('#boton-gasto-nuevo').hidden = !cfg.worker;
  $('#boton-gasto-nuevo').addEventListener('click', () => abrirGastos('anotar'));
  capa.addEventListener('click', clic);
  capa.addEventListener('input', (e) => { const c = e.target.dataset?.campo; if (c && borrador) { borrador[c] = e.target.value; if (c === 'tc') borrador.tcTocado = true; } });
  capa.addEventListener('submit', (e) => {
    e.preventDefault();
    if (e.target.id === 'form-gasto') return guardarGasto();
    const valor = numero($('#g-tc').value);
    const fecha = $('#g-tc-fecha').value;
    if (!valor || valor > 1000) return cfg.avisar('Escribe a cómo cambiaron, por ejemplo 19.70.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return cfg.avisar('Elige el día en que cambiaron.');
    const id = cambioEd?.id || `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    cambioEd = null;
    aplicar({ cambios: [{ id, fecha, valor, mod: Date.now() }] });
    pintar();
    cfg.avisar(`Cambio del ${diaCorto(fecha)}: $${valor.toFixed(2)} por dólar.`);
  });
  window.addEventListener('online', sincronizar);
  if (faltaSubir()) sincronizar();
}
