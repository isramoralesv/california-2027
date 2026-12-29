// Apartado privado: presupuestos personales y tickets divididos por persona.
// Solo se carga si la sesión tiene el permiso; el Worker no entrega estos datos a nadie más.
// Igual que en Gastos: nada se borra, solo se marca; todo queda en el celular y se sube al haber señal.
import { confirmar } from './confirmar.js';

const GENTE = ['Isra', 'Carla', 'Diego'];
const REGALO = 'Regalo';
const $ = (s, el = document) => el.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const numero = (t) => { const n = Number(String(t ?? '').replace(/[$,\s]/g, '')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0; };
const pesos = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const dinero = (n, moneda) => `${moneda === 'USD' ? 'US$' : '$'}${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const aFecha = (iso) => new Date(`${iso}T12:00:00Z`);
const diaLargo = (iso) => { const t = new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(aFecha(iso)); return t.charAt(0).toUpperCase() + t.slice(1); };
const nuevoId = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const leerLocal = (k, vacio) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? vacio; } catch { return vacio; } };

let cfg = null;
let estado = leerLocal('compras', { tickets: [], presupuestos: null });
let cola = leerLocal('compras-cola', { tickets: [] });
let vista = 'resumen'; // resumen | ticket | presupuestos
let borrador = null;
let filtro = '';
let subiendo = false;

const guardarLocal = () => { localStorage.setItem('compras', JSON.stringify(estado)); localStorage.setItem('compras-cola', JSON.stringify(cola)); };
const vivos = () => estado.tickets.filter((t) => !t.borrado);
const borrados = () => estado.tickets.filter((t) => t.borrado);
const faltaSubir = () => cola.tickets.length > 0 || Boolean(cola.presupuestos);

function mezclar(local, remoto) {
  const porId = new Map(local.tickets.map((t) => [t.id, t]));
  for (const t of remoto.tickets ?? []) { const a = porId.get(t.id); if (!a || t.mod >= a.mod) porId.set(t.id, t); }
  const pl = local.presupuestos, pr = remoto.presupuestos;
  return { tickets: [...porId.values()], presupuestos: pr && (!pl || pr.mod >= pl.mod) ? pr : pl };
}
function aplicar(cambios) {
  estado = mezclar(estado, { tickets: cambios.tickets ?? [], presupuestos: cambios.presupuestos ?? null });
  for (const t of cambios.tickets ?? []) cola.tickets = [...cola.tickets.filter((x) => x.id !== t.id), t];
  if (cambios.presupuestos) cola.presupuestos = cambios.presupuestos;
  guardarLocal();
  sincronizar();
}
async function sincronizar() {
  if (!cfg?.worker || subiendo) return;
  subiendo = true;
  const enviado = cola;
  try {
    const r = await fetch(`${cfg.worker}/compras`, faltaSubir()
      ? { method: 'POST', headers: cfg.cabeceras(), body: JSON.stringify(enviado), cache: 'no-store' }
      : { headers: cfg.cabeceras(), cache: 'no-store' });
    if (r.status === 401) return cfg.sinSesion?.();
    if (!r.ok) throw new Error(`compras: ${r.status}`);
    const remoto = await r.json();
    cola = {
      tickets: cola.tickets.filter((t) => !enviado.tickets.some((e) => e.id === t.id && e.mod === t.mod)),
      ...(cola.presupuestos && cola.presupuestos !== enviado.presupuestos ? { presupuestos: cola.presupuestos } : {}),
    };
    const antes = JSON.stringify(estado);
    estado = mezclar(estado, remoto);
    // Lo que este celular tiene y el servidor no (por si el servidor regresó a una copia vieja): se vuelve a subir.
    const faltan = estado.tickets.filter((t) => { const r2 = (remoto.tickets ?? []).find((x) => x.id === t.id); return !r2 || r2.mod < t.mod; });
    for (const t of faltan) if (!cola.tickets.some((x) => x.id === t.id)) cola.tickets.push(t);
    guardarLocal();
    if (abierto() && vista === 'resumen' && antes !== JSON.stringify(estado)) pintar();
  } catch { /* sin señal: queda en la cola */ } finally {
    subiendo = false;
  }
}

// ---------- Cuentas ----------
/** El último tipo de cambio que se conoce (de un ticket o, si no hay, de los gastos del viaje). */
function ultimoTc() {
  const conTc = vivos().filter((t) => t.moneda === 'USD' && (t.tc || t.mxn)).sort((a, b) => b.mod - a.mod)[0];
  if (conTc) return conTc.tc ?? Math.round((conTc.mxn / conTc.total) * 100) / 100;
  const g = leerLocal('gastos', null);
  const deGasto = (g?.gastos ?? []).filter((x) => !x.borrado && x.tc).sort((a, b) => b.mod - a.mod)[0];
  return deGasto?.tc ?? g?.tc?.valor ?? null;
}
/** El ticket en pesos. `pendiente`: es un estimado (falta lo que cobró el banco). `mxn` null si no hay con qué estimar. */
function enPesos(t, tcEst = ultimoTc()) {
  if (t.moneda === 'MXN') return { mxn: t.total, pendiente: false };
  if (t.forma === 'tarjeta') return t.mxn ? { mxn: t.mxn, pendiente: false } : { mxn: tcEst ? t.total * tcEst : null, pendiente: true };
  const tc = t.tc ?? tcEst;
  return { mxn: tc ? t.total * tc : null, pendiente: !t.tc };
}
const partePesos = (t, parte, total) => (total == null ? null : (parte.monto / t.total) * total);
function cuentas() {
  const tc = ultimoTc();
  const gastado = { Isra: 0, Carla: 0, Diego: 0, Regalo: 0 };
  let sinTc = 0, pendientes = 0;
  for (const t of vivos()) {
    const p = enPesos(t, tc);
    if (p.mxn == null) { sinTc++; continue; }
    if (p.pendiente) pendientes++;
    for (const parte of t.partes) gastado[parte.quien] += partePesos(t, parte, p.mxn);
  }
  return { gastado, sinTc, pendientes };
}

// ---------- Pantallas ----------
function barra(nombre, total, gastado) {
  if (!total) return `<div class="presu"><div class="presu-cab"><b>${nombre}</b><span>${pesos(gastado)}<small>gastado</small></span></div><p class="sub">Sin presupuesto. Tócalo abajo en «Cambiar presupuestos».</p></div>`;
  const queda = total - gastado, pct = Math.min(100, Math.round((gastado / total) * 100));
  return `<div class="presu${queda < 0 ? ' pasado' : ''}"><div class="presu-cab"><b>${nombre}</b><span>${queda < 0 ? `−${pesos(-queda)}` : pesos(queda)}<small>${queda < 0 ? 'se pasó' : 'le quedan'}</small></span></div>
    <div class="presu-barra"><i class="${queda < 0 ? 'mal' : pct > 75 ? 'poco' : ''}" style="width:${pct}%"></i></div>
    <div class="presu-pie"><span>Gastado ${pesos(gastado)}</span><span>de ${pesos(total)}</span></div></div>`;
}
function filaTicket(t) {
  const p = enPesos(t);
  const partes = t.partes.filter((x) => !filtro || x.quien === filtro).map((x) => {
    const m = partePesos(t, x, p.mxn);
    const quien = x.quien === REGALO ? `🎁 ${esc(x.para || 'Regalo')}` : x.quien;
    return `<em class="${x.quien === REGALO ? 'r' : ''}">${quien} ${m == null ? dinero(x.monto, t.moneda) : pesos(m)}</em>`;
  }).join('');
  return `<li><button type="button" data-k="editar" data-v="${esc(t.id)}">
    <span><b>${esc(t.tienda)}</b><small>${t.forma === 'tarjeta' ? 'Tarjeta' : `Efectivo${t.moneda === 'USD' && t.tc ? ` · dólar a ${t.tc}` : ''}`}${t.pago ? ` · pagó ${t.pago}` : ''}</small><span class="partes-k">${partes}</span></span>
    <span class="monto-lista"><b>${p.mxn == null ? dinero(t.total, 'USD') : pesos(p.mxn)}</b>${t.moneda === 'USD' && p.mxn != null ? `<small>${dinero(t.total, 'USD')}</small>` : ''}${p.pendiente ? '<span class="pend-g">TC pendiente</span>' : ''}</span></button></li>`;
}
function vistaResumen() {
  const c = cuentas();
  const pres = estado.presupuestos?.valores ?? {};
  const lista = vivos().filter((t) => !filtro || t.partes.some((x) => x.quien === filtro)).sort((a, b) => (b.fecha + b.mod).localeCompare(a.fecha + a.mod));
  const dias = [...new Set(lista.map((t) => t.fecha))];
  const chip = (v, texto) => `<button type="button" class="${filtro === v ? 'si' : ''}" data-k="filtro" data-v="${v}" aria-pressed="${filtro === v}">${texto}</button>`;
  const totalDia = (ts) => ts.reduce((s, t) => s + (enPesos(t).mxn ?? 0), 0);
  return `
  ${GENTE.map((n) => barra(n, pres[n] ?? 0, c.gastado[n])).join('')}
  <div class="presu regalo"><b>🎁 Regalos<small>Aparte · no baja ningún presupuesto</small></b><span>${pesos(c.gastado.Regalo)}</span></div>
  ${c.pendientes ? `<p class="aviso-g">${c.pendientes === 1 ? 'Hay 1 ticket' : `Hay ${c.pendientes} tickets`} con tipo de cambio pendiente: su monto en pesos es un estimado.</p>` : ''}
  ${c.sinTc ? `<p class="aviso-g">${c.sinTc === 1 ? 'Hay 1 ticket' : `Hay ${c.sinTc} tickets`} en dólares sin tipo de cambio: todavía no se descuentan. Ábrelos y pon lo que cobró el banco o a cómo estuvo el dólar.</p>` : ''}
  <h3 class="titulo-g">Tickets</h3>
  <div class="filtro-k">${chip('', 'Todos')}${GENTE.map((n) => chip(n, n)).join('')}${chip(REGALO, '🎁 Regalos')}</div>
  ${dias.length ? dias.map((f) => { const ts = lista.filter((t) => t.fecha === f); return `
    <h4 class="dia-g"><span>${esc(diaLargo(f))}</span><span>${pesos(totalDia(ts))}</span></h4>
    <ul class="lista-g gastos-g">${ts.map(filaTicket).join('')}</ul>`; }).join('')
    : `<p class="sub">${filtro ? 'No hay tickets con esa persona.' : 'Todavía no hay tickets. Toca «＋ Ticket» para anotar el primero.'}</p>`}
  ${borrados().length ? `<details class="mas-g"><summary>Borrados (${borrados().length}) · siguen guardados</summary>
    <ul class="lista-g gastos-g borrados-g">${borrados().map((t) => `<li><button type="button" data-k="recuperar" data-v="${esc(t.id)}"><span><b>${esc(t.tienda)}</b><small>${esc(diaLargo(t.fecha))}</small></span><span class="monto-lista"><b>${dinero(t.total, t.moneda)}</b><small>Recuperar</small></span></button></li>`).join('')}</ul></details>` : ''}
  <button class="boton claro ancho" type="button" data-k="presupuestos">Cambiar presupuestos</button>
  <button class="boton claro ancho respaldo-g" type="button" data-k="respaldo">📤 Guardar una copia</button>`;
}
const dos = (campo, ops, valor) => `<div class="dos-k" role="group">${ops.map(([v, t]) => `<button type="button" data-k="pon" data-campo="${campo}" data-v="${v}" aria-pressed="${valor === v}">${t}</button>`).join('')}</div>`;
function faltaPorRepartir(b) {
  const total = numero(b.total), suma = b.partes.reduce((s, p) => s + numero(p.monto), 0);
  return Math.round((total - suma) * 100) / 100;
}
function vistaTicket() {
  const b = borrador;
  const falta = faltaPorRepartir(b);
  const enDolares = b.moneda === 'USD';
  return `
  <form id="form-ticket" class="form-g simple" novalidate>
    <div class="tarjeta-k">
      <div class="fila-monto"><input id="k-total" data-campo="total" class="monto-g" type="text" inputmode="decimal" placeholder="0.00" value="${esc(b.total)}" autocomplete="off" aria-label="Total del ticket">${dos('moneda', [['USD', 'USD'], ['MXN', 'MXN']], b.moneda)}</div>
      <input id="k-tienda" data-campo="tienda" type="text" maxlength="80" placeholder="Tienda" value="${esc(b.tienda)}" autocomplete="off" aria-label="Tienda">
    </div>
    <label class="rotulo-g" for="k-fecha">Fecha</label>
    <input id="k-fecha" data-campo="fecha" class="campo-k" type="date" value="${esc(b.fecha)}" required>
    <span class="rotulo-g">Con</span>
    ${dos('forma', [['tarjeta', 'Tarjeta'], ['efectivo', 'Efectivo']], b.forma)}
    <span class="rotulo-g">Pagó</span>
    ${dos('pago', [['Isra', 'Isra'], ['Carla', 'Carla']], b.pago)}
    <span class="rotulo-g">¿Para quién fue? Divide el ticket</span>
    ${b.partes.map((p, i) => `<div class="parte-k">
      <select data-parte="${i}" data-campo="quien" aria-label="Para quién">${[...GENTE, REGALO].map((n) => `<option value="${n}" ${p.quien === n ? 'selected' : ''}>${n === REGALO ? '🎁 Regalo' : n}</option>`).join('')}</select>
      <input data-parte="${i}" data-campo="monto" type="text" inputmode="decimal" placeholder="0.00" value="${esc(p.monto)}" autocomplete="off" aria-label="Cuánto">
      ${b.partes.length > 1 ? `<button type="button" class="quita-k" data-k="quitar-parte" data-v="${i}" aria-label="Quitar esta parte">✕</button>` : '<span></span>'}
      ${p.quien === REGALO ? `<input class="para-k" data-parte="${i}" data-campo="para" type="text" maxlength="40" placeholder="¿Para quién es el regalo?" value="${esc(p.para ?? '')}" autocomplete="off" aria-label="Para quién es el regalo">` : ''}
    </div>`).join('')}
    <div class="fila-k"><button type="button" class="enlace-g" data-k="otra-parte">＋ Agregar otra parte</button>${falta > 0 && numero(b.total) ? '<button type="button" class="enlace-g" data-k="completar">Poner lo que falta en la última</button>' : ''}</div>
    <p id="k-falta" class="falta-k" ${falta === 0 || !numero(b.total) ? 'hidden' : ''}>${falta > 0 ? `Faltan ${dinero(falta, b.moneda)} por repartir` : `Sobran ${dinero(-falta, b.moneda)}: las partes suman más que el total`}</p>
    ${enDolares && b.forma === 'tarjeta' ? `<label class="rotulo-g" for="k-mxn">Lo que cobró el banco, en pesos <small>(se puede llenar después)</small></label>
      <input id="k-mxn" data-campo="mxn" class="campo-k" type="text" inputmode="decimal" placeholder="Pendiente" value="${esc(b.mxn ?? '')}" autocomplete="off">` : ''}
    ${enDolares && b.forma === 'efectivo' ? `<label class="rotulo-g" for="k-tc">Dólar a <small>(el último que usaron)</small></label>
      <input id="k-tc" data-campo="tc" class="campo-k" type="text" inputmode="decimal" placeholder="19.70" value="${esc(b.tc ?? '')}" autocomplete="off">` : ''}
    <details class="mas-g" ${b.nota ? 'open' : ''}><summary>Agregar una nota</summary>
      <textarea id="k-nota" data-campo="nota" rows="2" maxlength="300" aria-label="Nota">${esc(b.nota ?? '')}</textarea></details>
    <p id="k-error" class="alerta" role="alert" hidden></p>
    <button class="boton ancho" type="submit">${b.id ? 'Guardar cambios' : 'Guardar ticket'}</button>
    ${b.id ? '<button class="boton claro ancho borrar-g" type="button" data-k="borrar">Borrar ticket</button>' : ''}
  </form>`;
}
function vistaPresupuestos() {
  const v = estado.presupuestos?.valores ?? {};
  return `<form id="form-presu" class="form-g simple" novalidate>
    <p class="sub">En pesos. Solo ustedes dos los ven.</p>
    ${GENTE.map((n) => `<label class="rotulo-g" for="p-${n}">${n}</label><input id="p-${n}" class="campo-k" type="text" inputmode="decimal" placeholder="0" value="${v[n] ? esc(v[n]) : ''}" autocomplete="off">`).join('')}
    <button class="boton ancho" type="submit">Guardar presupuestos</button>
  </form>`;
}
function pintar() {
  const titulo = vista === 'ticket' ? (borrador?.id ? 'Corregir ticket' : 'Nuevo ticket') : vista === 'presupuestos' ? 'Presupuestos' : 'Compras';
  $('#compras-cuerpo').innerHTML = `
    ${vista !== 'resumen' ? '<button type="button" class="volver-g" data-k="volver">‹ Compras</button>' : ''}
    <h2 id="compras-titulo">${titulo}</h2>
    ${vista === 'resumen' ? '<span class="privado-k">🔒 Solo Isra y Carla</span>' : ''}
    ${faltaSubir() ? '<p class="aviso-g">Sin señal: está guardado en este celular y se sube solo al volver la señal.</p>' : ''}
    ${vista === 'ticket' ? vistaTicket() : vista === 'presupuestos' ? vistaPresupuestos() : vistaResumen()}`;
  $('#boton-ticket').hidden = !(abierto() && vista === 'resumen');
}

// ---------- Acciones ----------
function nuevoBorrador(t) {
  if (t) return { ...t, total: String(t.total), mxn: t.mxn ?? '', tc: t.tc ?? '', partes: t.partes.map((p) => ({ ...p, monto: String(p.monto) })) };
  return { fecha: cfg.hoy(), tienda: '', total: '', moneda: 'USD', forma: 'tarjeta', pago: cfg.quien === 'Carla' ? 'Carla' : 'Isra', partes: [{ quien: cfg.quien === 'Carla' ? 'Carla' : 'Isra', monto: '' }], mxn: '', tc: ultimoTc() ?? '', nota: '' };
}
function guardarTicket() {
  const b = borrador;
  const total = numero(b.total);
  if (b.partes.length === 1 && !numero(b.partes[0].monto)) b.partes[0].monto = String(total); // una sola parte: es todo el ticket
  const partes = b.partes.map((p) => ({ quien: p.quien, monto: numero(p.monto), ...(p.quien === REGALO && (p.para ?? '').trim() ? { para: p.para.trim() } : {}) })).filter((p) => p.monto > 0);
  const falta = Math.round((total - partes.reduce((s, p) => s + p.monto, 0)) * 100) / 100;
  const error = !total ? 'Escribe el total del ticket.' : !b.tienda.trim() ? 'Escribe la tienda.' : !/^\d{4}-\d{2}-\d{2}$/.test(b.fecha) ? 'Elige la fecha.'
    : !partes.length ? 'Reparte el ticket: ¿para quién fue?' : falta > 0 ? `Faltan ${dinero(falta, b.moneda)} por repartir.` : falta < 0 ? `Las partes suman ${dinero(-falta, b.moneda)} de más.` : '';
  if (error) { const p = $('#k-error'); p.textContent = error; p.hidden = false; return; }
  const usd = b.moneda === 'USD';
  const ticket = {
    id: b.id ?? nuevoId(), mod: Date.now(), fecha: b.fecha, tienda: b.tienda.trim(), total, moneda: b.moneda, forma: b.forma, pago: b.pago, partes,
    ...(b.nota?.trim() ? { nota: b.nota.trim() } : {}),
    mxn: usd && b.forma === 'tarjeta' && numero(b.mxn) ? numero(b.mxn) : null,
    tc: usd && b.forma === 'efectivo' && numero(b.tc) ? numero(b.tc) : null,
  };
  aplicar({ tickets: [ticket] });
  borrador = null; vista = 'resumen';
  pintar();
  cfg.avisar(`Ticket de ${ticket.tienda} guardado.`);
}
async function clic(e) {
  const b = e.target.closest('[data-k]');
  if (!b) return;
  const k = b.dataset.k, v = b.dataset.v;
  if (k === 'volver') { borrador = null; vista = 'resumen'; pintar(); }
  else if (k === 'filtro') { filtro = v; pintar(); }
  else if (k === 'presupuestos') { vista = 'presupuestos'; pintar(); }
  else if (k === 'editar') { const t = estado.tickets.find((x) => x.id === v); if (t) { borrador = nuevoBorrador(t); vista = 'ticket'; pintar(); } }
  else if (k === 'pon') { borrador[b.dataset.campo] = v; pintar(); }
  else if (k === 'otra-parte') { if (borrador.partes.length < 12) { const usados = borrador.partes.map((p) => p.quien); borrador.partes.push({ quien: GENTE.find((n) => !usados.includes(n)) ?? REGALO, monto: '' }); pintar(); } }
  else if (k === 'quitar-parte') { borrador.partes.splice(Number(v), 1); pintar(); }
  else if (k === 'completar') { const u = borrador.partes[borrador.partes.length - 1]; u.monto = String(Math.round((numero(u.monto) + faltaPorRepartir(borrador)) * 100) / 100); pintar(); }
  else if (k === 'recuperar') { const t = estado.tickets.find((x) => x.id === v); if (t) { aplicar({ tickets: [{ ...t, borrado: false, mod: Date.now() }] }); pintar(); cfg.avisar('Ticket recuperado.'); } }
  else if (k === 'respaldo') respaldar();
  else if (k === 'borrar') {
    const t = estado.tickets.find((x) => x.id === borrador?.id);
    if (!t || !(await confirmar({ titulo: `¿Borrar el ticket de «${t.tienda}»?`, texto: dinero(t.total, t.moneda), boton: 'Borrar', peligro: true }))) return;
    if (!(await confirmar({ titulo: '¿Seguro?', texto: 'Ya no contará en los presupuestos. Queda guardado en «Borrados» y se puede recuperar.', boton: 'Sí, borrar', peligro: true }))) return;
    aplicar({ tickets: [{ ...t, borrado: true, mod: Date.now() }] });
    borrador = null; vista = 'resumen'; pintar();
    cfg.avisar('Ticket quitado. Sigue en «Borrados».');
  }
}
function alEscribir(e) {
  const el = e.target, campo = el.dataset?.campo;
  if (!campo || !borrador) return;
  if (el.dataset.parte != null) {
    borrador.partes[Number(el.dataset.parte)][campo] = el.value;
    if (campo === 'quien') return pintar(); // aparece o se quita «¿para quién es el regalo?»
  } else borrador[campo] = el.value;
  if (campo === 'monto' || campo === 'total') { // el aviso de «faltan…» se actualiza sin repintar (no se pierde el teclado)
    const falta = faltaPorRepartir(borrador), p = $('#k-falta');
    if (p) { p.hidden = falta === 0 || !numero(borrador.total); p.textContent = falta > 0 ? `Faltan ${dinero(falta, borrador.moneda)} por repartir` : `Sobran ${dinero(-falta, borrador.moneda)}: las partes suman más que el total`; }
  }
}
function respaldar() {
  const celda = (t) => { let x = String(t ?? ''); if (/^[=+\-@\t\r]/.test(x)) x = `'${x}`; return `"${x.replace(/"/g, '""')}"`; }; // sin fórmulas al abrirlo en Excel
  const filas = [['Fecha', 'Tienda', 'Total', 'Moneda', 'Forma', 'Pagó', 'Para', 'Regalo para', 'Parte', 'Parte en pesos', 'Estimado', 'Borrado', 'Nota']];
  for (const t of [...estado.tickets].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
    const p = enPesos(t);
    for (const x of t.partes) { const m = partePesos(t, x, p.mxn); filas.push([t.fecha, t.tienda, t.total, t.moneda, t.forma, t.pago ?? '', x.quien, x.para ?? '', x.monto, m == null ? '' : Math.round(m * 100) / 100, p.pendiente ? 'sí' : '', t.borrado ? 'sí' : '', t.nota ?? '']); }
  }
  const v = estado.presupuestos?.valores ?? {};
  filas.push([], ['Presupuestos (pesos)'], ...GENTE.map((n) => [n, v[n] ?? '']));
  const archivo = new Blob([`\ufeff${filas.map((f) => f.map(celda).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(archivo), download: `compras-${cfg.hoy()}.csv` });
  document.body.append(a); a.click(); a.parentNode.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

const abierto = () => { const c = $('#capa-compras'); return Boolean(c && !c.hidden); };
function abrir(cual = 'resumen') {
  vista = cual;
  if (cual === 'ticket') borrador = nuevoBorrador();
  $('#capa-compras').hidden = false;
  document.body.classList.add('sin-scroll');
  pintar();
  $('#capa-compras .hoja').scrollTop = 0;
  sincronizar();
  cfg.alCambiar?.();
}
export function cerrar() {
  if (!abierto()) return;
  $('#capa-compras').hidden = true;
  $('#boton-ticket').hidden = true;
  borrador = null; vista = 'resumen';
  document.body.classList.remove('sin-scroll');
  cfg.alCambiar?.();
}

export function iniciar(opciones) {
  if (cfg) return;
  cfg = opciones;
  // Todo se crea aquí: en el HTML de la página no hay rastro de este apartado.
  const capa = document.createElement('section');
  capa.id = 'capa-compras'; capa.className = 'capa-hoja pantalla'; capa.hidden = true; capa.setAttribute('aria-labelledby', 'compras-titulo');
  capa.innerHTML = '<div class="hoja hoja-alta"><div id="compras-cuerpo" class="gastos-cuerpo"></div></div>';
  const fab = document.createElement('button');
  fab.id = 'boton-ticket'; fab.type = 'button'; fab.className = 'fab-gasto fab-ticket'; fab.hidden = true; fab.setAttribute('aria-label', 'Anotar un ticket');
  fab.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>Ticket</span>';
  const enBarra = document.createElement('button');
  enBarra.id = 'boton-compras'; enBarra.type = 'button'; enBarra.className = 'barra-it'; enBarra.setAttribute('aria-label', 'Compras');
  enBarra.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8h12l-1 11.500H7z"/><path d="M9 8V7a3 3 0 0 1 6 0v1"/></svg><small>Compras</small>';
  const banos = $('#boton-bano');
  banos.after(enBarra); // ocupa el lugar de Baños, que pasa al menú
  banos.hidden = true;
  const enMenu = $('#menu-banos'); if (enMenu) enMenu.hidden = false;
  $('.barra').before(capa, fab);
  enBarra.addEventListener('click', () => abrir('resumen'));
  fab.addEventListener('click', () => abrir('ticket'));
  capa.addEventListener('click', clic);
  capa.addEventListener('input', alEscribir);
  capa.addEventListener('change', alEscribir);
  capa.addEventListener('submit', (e) => {
    e.preventDefault();
    if (e.target.id === 'form-ticket') return guardarTicket();
    if (e.target.id === 'form-presu') {
      const valores = Object.fromEntries(GENTE.map((n) => [n, numero($(`#p-${n}`).value)]));
      aplicar({ presupuestos: { valores, mod: Date.now() } });
      vista = 'resumen'; pintar();
      cfg.avisar('Presupuestos guardados.');
    }
  });
  window.addEventListener('online', sincronizar);
  sincronizar();
}
