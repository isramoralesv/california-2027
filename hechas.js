// Actividades hechas: la palomita de cada actividad. Se guarda en el Worker (KV `hechas`, con la contraseña
// de la familia) para que todos la vean, y en el celular para que funcione sin señal.
const leer = (clave, vacio) => { try { return JSON.parse(localStorage.getItem(clave) || 'null') ?? vacio; } catch { return vacio; } };
const escribir = (clave, v) => { try { localStorage.setItem(clave, JSON.stringify(v)); } catch { /* sin espacio */ } };

let cfg = null; // { worker, cabeceras, alCambiar }
let estado = leer('hechas', {}); // clave → { hecho, mod }
let cola = leer('hechas-cola', {}); // lo que falta subir
let subiendo = false;

/** La actividad se reconoce por día y título: los índices cambian cuando se mueve el plan. */
export const claveHecha = (fecha, b) => `${fecha}|${b.titulo}`.slice(0, 160);
export const estaHecha = (clave) => Boolean(estado[clave]?.hecho);

function mezclar(base, cambios) {
  const r = { ...base };
  for (const [k, v] of Object.entries(cambios)) if (!r[k] || v.mod >= r[k].mod) r[k] = v;
  return r;
}
export function marcarHecha(clave, hecho) {
  const cambio = { [clave]: { hecho, mod: Date.now() } };
  estado = mezclar(estado, cambio);
  cola = { ...cola, ...cambio };
  escribir('hechas', estado);
  escribir('hechas-cola', cola);
  sincronizarHechas();
}

export async function sincronizarHechas() {
  if (!cfg?.worker || subiendo) return;
  subiendo = true;
  const enviado = cola;
  const hayCola = Object.keys(enviado).length > 0;
  try {
    const r = await fetch(`${cfg.worker}/hechas`, hayCola
      ? { method: 'POST', headers: cfg.cabeceras(), body: JSON.stringify({ cambios: enviado }) }
      : { headers: cfg.cabeceras(), cache: 'no-store' });
    if (r.status === 401) cfg.sinSesion?.();
    if (!r.ok) throw new Error(`hechas: ${r.status}`);
    const remoto = await r.json();
    cola = Object.fromEntries(Object.entries(cola).filter(([k, v]) => enviado[k]?.mod !== v.mod));
    const antes = JSON.stringify(estado);
    estado = mezclar(remoto, cola);
    escribir('hechas', estado);
    escribir('hechas-cola', cola);
    if (JSON.stringify(estado) !== antes) cfg.alCambiar?.();
  } catch (e) {
    console.warn(e.message); // sin señal: se queda en la cola
  } finally {
    subiendo = false;
  }
}

export function iniciarHechas(opciones) {
  cfg = opciones;
  window.addEventListener('online', sincronizarHechas);
  sincronizarHechas();
}
