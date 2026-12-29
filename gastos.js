// Gastos del viaje: solo un registro de quién pagó qué. No reparte ni calcula deudas.
// Se guardan en el Worker (KV `gastos`, con la contraseña de la familia) y una copia en el celular:
// sin señal se anota igual y se sube solo cuando vuelve.

const PAGAN = ['Isra', 'Ezequiel', 'Lupita', 'Carla', 'Fernando'];
const TODOS = ['Isra', 'Carla', 'Diego', 'Ezequiel', 'Fernando', 'Lupita'];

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
let cambioEd = null; // el cambio de efectivo que se está corrigiendo
let pestana = 'anotar';
let borrador = null;
let subiendo = false;
let reintentos = 0;

const nuevoBorrador = () => ({
  id: '', quien: localStorage.getItem('gastos-quien') || '', concepto: '', monto: '', moneda: 'USD', forma: 'tarjeta',
  para: [...TODOS], nota: '', mxn: '', fecha: cfg.hoy(),
});
const borrados = () => estado.gastos.filter((g) => g.borrado).sort((a, b) => b.mod - a.mod);
const vivos = () => estado.gastos.filter((g) => !g.borrado).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.mod - a.mod);
const paraTexto = (para) => (para.length === TODOS.length ? 'Todos' : para.join(', ') || 'Sin anotar');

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

function vistaAnotar() {
  const b = borrador;
  const conBanco = b.moneda === 'USD' && b.forma === 'tarjeta';
  return `
  <form id="form-gasto" class="form-g" novalidate>
    ${b.id ? '<p class="aviso-g">Corrigiendo un gasto ya anotado.</p>' : ''}
    <span class="rotulo-g" id="g-quien">¿Quién pagó?</span>
    <div class="chips-g" role="group" aria-labelledby="g-quien">${chips('quien', PAGAN, [b.quien])}</div>
    <label class="rotulo-g" for="g-concepto">¿En qué?</label>
    <input id="g-concepto" data-campo="concepto" type="text" maxlength="80" placeholder="Súper, gasolina, tacos…" value="${esc(b.concepto)}" autocomplete="off">
    <label class="rotulo-g" for="g-monto">¿Cuánto?</label>
    <input id="g-monto" data-campo="monto" class="monto-g" type="text" inputmode="decimal" placeholder="0.00" value="${esc(b.monto)}" autocomplete="off">
    <div class="par-g">
      <div><span class="rotulo-g">Moneda</span>${dos('moneda', [['USD', 'Dólares'], ['MXN', 'Pesos']], b.moneda)}</div>
      <div><span class="rotulo-g">Forma de pago</span>${dos('forma', [['efectivo', 'Efectivo'], ['tarjeta', 'Tarjeta']], b.forma)}</div>
    </div>
    ${conBanco ? `
    <label class="rotulo-g" for="g-mxn">¿Cuánto cobró el banco, en pesos? <small>(se puede llenar después)</small></label>
    <input id="g-mxn" data-campo="mxn" type="text" inputmode="decimal" placeholder="Pendiente" value="${esc(b.mxn)}" autocomplete="off">` : ''}
    <span class="rotulo-g" id="g-para">¿Para quién fue?</span>
    <div class="chips-g" role="group" aria-labelledby="g-para">
      <button type="button" class="chip-g" data-g="para-todos" aria-pressed="${b.para.length === TODOS.length}">Todos</button>${chips('para', TODOS, b.para.length === TODOS.length ? [] : b.para)}
    </div>
    <label class="rotulo-g" for="g-nota">Notas <small>(opcional)</small></label>
    <textarea id="g-nota" data-campo="nota" rows="2" maxlength="300" placeholder="Cualquier observación">${esc(b.nota)}</textarea>
    <p id="g-error" class="alerta" role="alert" hidden></p>
    <button class="boton ancho" type="submit">${b.id ? 'Guardar cambios' : 'Guardar gasto'}</button>
    ${b.id ? '<div class="par-g"><button class="boton claro" type="button" data-g="cancelar">Cancelar</button><button class="boton claro borrar-g" type="button" data-g="borrar">Borrar gasto</button></div>' : `<p class="sub centro-g">Se guarda con la fecha de hoy · ${esc(diaCorto(b.fecha))}</p>`}
  </form>`;
}

function vistaVamos() {
  const lista = vivos();
  const hayTc = cambiosVivos().length > 0;
  let total = 0, pendientes = 0, usdSinTc = 0;
  const porPersona = Object.fromEntries(PAGAN.map((n) => [n, { mxn: 0, usd: 0 }]));
  for (const g of lista) {
    const p = enPesos(g, tcDe(g.fecha));
    if (p.pendiente) pendientes++;
    const quien = (porPersona[g.quien] ??= { mxn: 0, usd: 0 });
    if (p.mxn == null) { usdSinTc += g.monto; quien.usd += g.monto; } else { total += p.mxn; quien.mxn += p.mxn; }
  }
  const suma = (x) => [x.mxn || !x.usd ? dinero(x.mxn) : '', x.usd ? `${dinero(x.usd, 'USD')}` : ''].filter(Boolean).join(' + ');
  return `
  <div class="caja-g">
    <span class="sub">Total anotado, en pesos</span>
    <strong>${suma({ mxn: total, usd: usdSinTc })}</strong>
    ${pendientes ? `<span class="pend-g">${pendientes} con tipo de cambio pendiente${hayTc ? ' · estimado con el dólar en efectivo' : ''}</span>` : lista.length ? '<span class="sub">Todo con tipo de cambio confirmado.</span>' : ''}
  </div>
  <h3 class="titulo-g">Cambios de efectivo <small>(a cómo cambiaron pesos por dólares)</small></h3>
  ${cambiosVivos().length ? `<ul class="lista-g cambios-g">${cambiosVivos().map((c) => `<li><button type="button" data-g="cambio" data-v="${esc(c.id)}">
      <span><b>${c.id ? esc(diaCorto(c.fecha)) : 'Todo el viaje'}</b><small>${c.id ? 'Vale desde ese día hasta el siguiente cambio' : 'Dato anterior · tócalo para ponerle fecha'}</small></span>
      <span class="monto-lista"><b>$${c.valor.toFixed(2)}</b><small>por dólar</small></span></button></li>`).join('')}</ul>` : '<p class="sub">Aún no anotan a cómo cambiaron. Los gastos en dólares en efectivo quedan pendientes.</p>'}
  <form id="form-tc" class="tc-g cambio-form">
    <label for="g-tc-fecha">${cambioEd ? 'Corregir el cambio' : 'Anotar un cambio'}</label>
    <input id="g-tc-fecha" type="date" value="${esc(cambioEd?.fecha ?? cfg.hoy())}" aria-label="Día en que cambiaron">
    <input id="g-tc" type="text" inputmode="decimal" placeholder="19.70" value="${cambioEd?.valor ?? ''}" autocomplete="off" aria-label="Pesos por dólar">
    <button class="boton claro" type="submit">Guardar</button>
    ${cambioEd?.id ? '<button class="boton claro borrar-g" type="button" data-g="quitar-cambio">Quitar</button>' : ''}
    ${cambioEd ? '<button class="boton claro" type="button" data-g="cancelar-cambio">Cancelar</button>' : ''}
  </form>
  <h3 class="titulo-g">Cuánto ha pagado cada quien</h3>
  <ul class="lista-g">${Object.entries(porPersona).map(([n, x]) => `<li><span>${esc(n)}</span><b>${suma(x)}</b></li>`).join('')}</ul>
  <h3 class="titulo-g">Gastos anotados <small>(toca uno para corregirlo)</small></h3>
  ${lista.length ? `<ul class="lista-g gastos-g">${lista.map((g) => {
    const tc = tcDe(g.fecha);
    const p = enPesos(g, tc);
    return `<li><button type="button" data-g="editar" data-v="${esc(g.id)}">
      <span><b>${esc(g.concepto)}</b><small>${esc(g.quien)} · ${esc(diaCorto(g.fecha))} · ${g.forma} · para ${esc(paraTexto(g.para))}</small>${g.nota ? `<small class="nota-g">📝 ${esc(g.nota)}</small>` : ''}</span>
      <span class="monto-lista"><b>${dinero(g.monto, g.moneda)}</b>${g.moneda === 'USD' ? `<small>${p.mxn != null ? `${p.pendiente ? '≈ ' : ''}${dinero(p.mxn)}${g.forma === 'efectivo' && tc ? ` · a $${tc.toFixed(2)}` : ''}` : ''}</small>` : ''}${p.pendiente ? '<span class="pend-g">TC pendiente</span>' : ''}</span>
    </button></li>`;
  }).join('')}</ul>` : '<p class="sub">Todavía no hay gastos anotados.</p>'}
  ${borrados().length ? `<h3 class="titulo-g">Borrados <small>(siguen guardados; toca uno para recuperarlo)</small></h3>
  <ul class="lista-g gastos-g borrados-g">${borrados().map((g) => `<li><button type="button" data-g="recuperar" data-v="${esc(g.id)}">
      <span><b>${esc(g.concepto)}</b><small>${esc(g.quien)} · ${esc(diaCorto(g.fecha))} · ${g.forma}</small></span>
      <span class="monto-lista"><b>${dinero(g.monto, g.moneda)}</b><small>Recuperar</small></span></button></li>`).join('')}</ul>` : ''}
  <button class="boton claro ancho respaldo-g" type="button" data-g="respaldo">📤 Guardar una copia de los gastos</button>
  <p class="sub centro-g">Los gastos se guardan en este celular y en el servidor. Borrar solo los oculta: nunca se eliminan.</p>`;
}

/** Copia en un archivo (CSV, abre en Excel o Números) con TODO, también lo borrado. */
export function respaldar() {
  const celda = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const filas = [['Fecha', 'Quién pagó', 'En qué', 'Monto', 'Moneda', 'Forma', 'Cobró el banco (MXN)', 'Dólar usado', 'En pesos', 'TC pendiente', 'Para quién', 'Notas', 'Borrado', 'Id']];
  for (const g of [...estado.gastos].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.mod - b.mod)) {
    const tc = tcDe(g.fecha);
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
  $('#gastos-cuerpo').innerHTML = `
    <h2 id="gastos-titulo">Gastos</h2>
    <div class="tabs-g" role="tablist">
      <button type="button" role="tab" data-g="pestana" data-v="anotar" aria-selected="${pestana === 'anotar'}">Anotar</button>
      <button type="button" role="tab" data-g="pestana" data-v="vamos" aria-selected="${pestana === 'vamos'}">Cómo vamos</button>
    </div>
    ${faltaSubir() ? '<p class="aviso-g">Sin señal: lo anotado está guardado en este celular y se sube solo al volver la señal.</p>' : ''}
    ${pestana === 'anotar' ? vistaAnotar() : vistaVamos()}`;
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
  };
  localStorage.setItem('gastos-quien', b.quien);
  borrador = nuevoBorrador();
  pestana = 'vamos';
  aplicar({ gastos: [g] });
  pintar();
  cfg.avisar(b.id ? 'Gasto corregido.' : 'Gasto anotado.');
}

function clic(e) {
  if (e.target.closest('#cerrar-gastos')) return cerrar();
  const el = e.target.closest('[data-g]');
  if (!el) return;
  const { g: accion, v } = el.dataset;
  if (accion === 'pestana') { pestana = v; if (v === 'anotar' && !borrador) borrador = nuevoBorrador(); }
  else if (accion === 'quien' || accion === 'moneda' || accion === 'forma') borrador[accion] = v;
  else if (accion === 'para-todos') borrador.para = borrador.para.length === TODOS.length ? [] : [...TODOS];
  else if (accion === 'para') {
    const actual = borrador.para.length === TODOS.length ? [] : borrador.para; // de «Todos» se pasa a elegir personas
    borrador.para = TODOS.filter((n) => (n === v ? !actual.includes(n) : actual.includes(n)));
  } else if (accion === 'editar') {
    const g = estado.gastos.find((x) => x.id === v);
    if (!g) return;
    borrador = { ...g, monto: String(g.monto), mxn: g.mxn ? String(g.mxn) : '', nota: g.nota ?? '', para: [...g.para] };
    pestana = 'anotar';
  } else if (accion === 'respaldo') { respaldar(); return; }
  else if (accion === 'cambio') { const c = cambiosVivos().find((x) => x.id === v); cambioEd = c ? { ...c, fecha: c.id ? c.fecha : cfg.hoy() } : null; }
  else if (accion === 'cancelar-cambio') cambioEd = null;
  else if (accion === 'quitar-cambio') {
    const c = estado.cambios.find((x) => x.id === cambioEd?.id);
    if (!c || !confirm(`¿Quitar el cambio de ${diaCorto(c.fecha)} a $${c.valor}? Queda guardado en el historial.`)) return;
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
    if (!g || !confirm(`⚠️ Vas a quitar el gasto «${g.concepto}» de ${dinero(g.monto, g.moneda)}, que pagó ${g.quien}.\n\n¿Quitarlo de la lista?`)) return;
    if (!confirm(`¿Seguro? Confirma otra vez para quitar «${g.concepto}» (${dinero(g.monto, g.moneda)}).\n\nYa no contará en el total. Queda guardado en «Borrados» y se puede recuperar.`)) return;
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
  capa.addEventListener('input', (e) => { const c = e.target.dataset?.campo; if (c && borrador) borrador[c] = e.target.value; });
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
