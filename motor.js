// Motor del plan inteligente (sin internet, sin Claude): compara la hora y la ubicación con el plan del día.
// - Recorre lo movible si van atrasados.
// - Marca lo que ya no alcanza (por la hora de cierre) y busca algo cercano que sí quepa.
// - Avisa si van tarde a algo fijo (solo vuelos y CBX, decisión de Isra 2026-12-20).
// Funciones puras: se prueban con `node pruebas/motor.test.mjs`.

export const minutos = (hhmm) => {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
export const aHHMM = (min) => {
  const m = Math.round(min);
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const redondear5 = (min) => Math.ceil(min / 5) * 5;

export function metros(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Minutos aproximados de un punto a otro: a pie si está cerca, en auto si no (con estacionarse). */
export function minutosViaje(a, b) {
  const m = metros(a, b);
  if (m < 1200) return { min: Math.max(1, Math.round(m / 65)), modo: 'pie', m };
  const km = (m / 1000) * 1.35; // las calles no van en línea recta
  const vel = km < 15 ? 35 : km < 60 ? 65 : 80; // ciudad · autopista con tráfico · carretera
  return { min: Math.round((km / vel) * 60 + 6), modo: 'auto', m };
}

const TIPOS_RELLENO = ['parque', 'ninos', 'comida', 'cafe'];

/**
 * Proyecta lo que queda del día.
 * @param dia      día del plan (con bloques: hora, dura, fijo, traslado, sitio, estado)
 * @param ahora    minutos desde medianoche (hora de California)
 * @param pos      {lat,lng} del celular o null
 * @param coords   (bloque) => {lat,lng,cierra?} | null — dónde queda el bloque y a qué hora cierra
 * @param hecha    (bloque) => boolean — ya la marcaron como hecha: no se recorre ni cuenta para los avisos
 * @param lugares  lista curada [{nombre,tipo,lat,lng,...}]
 */
export function proyectar(dia, ahora, pos, coords, lugares = [], hecha = () => false) {
  const bloques = dia.bloques;
  const conHora = bloques.map((b, i) => [i, minutos(b.hora)]).filter(([, h]) => h != null);
  const filas = {};
  const avisos = [];

  // ¿Dónde vamos? El último bloque que ya empezó según el reloj.
  let actual = -1;
  for (const [i, h] of conHora) if (h <= ahora) actual = i;

  let t = ahora;
  let aqui = pos;
  let primero = actual + 1;
  if (actual >= 0 && !hecha(bloques[actual])) {
    const b = bloques[actual];
    const c = coords(b);
    const lejos = pos && c && !b.traslado && metros(pos, c) > 1500;
    if (lejos && !b.fijo) {
      primero = actual; // ni han llegado: también se recorre
    } else {
      t = Math.max(ahora, minutos(b.hora) + (b.dura ?? 60));
      if (c && !lejos) aqui = c;
    }
  }

  let atraso = 0;
  let hueco = null; // dónde y cuándo empezaba el último bloque normal (para sus alternativas)
  for (let i = primero; i < bloques.length; i++) {
    const b = bloques[i];
    const plan = minutos(b.hora);
    if (plan == null) continue; // alternativas sin hora: no se mueven
    if (hecha(b)) continue; // ya la hicieron: ni se mueve ni ocupa tiempo
    const c = coords(b);
    // Una alternativa a la misma hora que el bloque anterior compite por el mismo hueco: sale del mismo punto.
    const base = b.alternativa && hueco && hueco.plan === plan ? hueco : { t, aqui };
    if (!b.alternativa) hueco = { plan, t, aqui };
    const viaje = !b.traslado && c && base.aqui ? minutosViaje(base.aqui, c).min : 0;
    const listo = base.t + viaje;

    if (b.fijo) {
      filas[i] = { inicio: plan, retraso: 0, viaje };
      if (listo > plan + 5) {
        avisos.push({ tipo: 'urgente', i, texto: `¡Van tarde para «${b.titulo}»! ${viaje ? `Les toma como ${viaje} min llegar y empieza` : 'Empieza'} a las ${b.hora}. Salgan ya.` });
      }
      t = plan + (b.dura ?? 0);
      if (c) aqui = c;
      continue;
    }
    if (b.alternativa) {
      // Opciones para el mismo hueco (no se hacen todas): se proyectan, pero no empujan al resto.
      const ini = redondear5(Math.max(plan, listo));
      const cierraAlt = minutos(c?.cierra);
      filas[i] = { inicio: ini, retraso: ini - plan, viaje, alternativa: true,
        ...(cierraAlt != null && ini + 30 > cierraAlt ? { noAlcanza: true, cierra: c.cierra, opciones: [] } : {}) };
      continue;
    }
    if (b.estado === 'opcional' && listo > plan + 20) {
      filas[i] = { inicio: listo, retraso: listo - plan, viaje, salta: true };
      continue; // lo opcional que ya no cabe a su hora no empuja al resto
    }

    const inicio = redondear5(Math.max(plan, listo));
    const dura = b.dura ?? 60;
    const cierra = minutos(c?.cierra);
    if (cierra != null && inicio + Math.min(dura, 45) > cierra) {
      const desde = c ?? aqui;
      const opciones = desde
        ? lugares
            .filter((l) => TIPOS_RELLENO.includes(l.tipo))
            .map((l) => ({ ...l, viaje: minutosViaje(aqui ?? desde, l) }))
            .filter((l) => l.viaje.min <= 25)
            .sort((a, b2) => a.viaje.min - b2.viaje.min)
            .slice(0, 3)
        : [];
      filas[i] = { inicio, retraso: inicio - plan, viaje, noAlcanza: true, cierra: c.cierra, opciones };
      avisos.push({ tipo: 'no-alcanza', i, texto: `«${b.titulo}» cierra a las ${c.cierra} y llegarían como a las ${aHHMM(inicio)}: ya no alcanza.` });
      continue; // no consume tiempo
    }
    filas[i] = { inicio, retraso: inicio - plan, viaje };
    atraso = Math.max(atraso, inicio - plan);
    t = inicio + dura;
    if (c) aqui = c;
  }

  if (atraso >= 15) avisos.unshift({ tipo: 'atraso', texto: `Van como ${atraso} min atrasados. Así queda el resto del día.` });
  if (t > 22 * 60 && t > ahora) avisos.push({ tipo: 'tarde', texto: `El día terminaría como a las ${aHHMM(t)}. Conviene quitar algo.` });
  const hayCambios = Object.values(filas).some((f) => !f.alternativa && (f.retraso >= 15 || f.noAlcanza)) || avisos.some((a) => a.tipo === 'urgente');
  return { actual, filas, avisos, atraso, hayCambios };
}

/** Día reacomodado listo para guardar: horas nuevas y lo que no alcanzó al final como opcional. */
export function aplicar(dia, proyeccion) {
  const quedan = [];
  const fuera = [];
  dia.bloques.forEach((b, i) => {
    const f = proyeccion.filas[i];
    if (!f) return quedan.push(b);
    if (f.alternativa) return quedan.push(b);
    if (f.noAlcanza || f.salta) {
      return fuera.push({ ...b, hora: '', estado: 'opcional', detalle: `Ya no alcanzó a su hora. ${b.detalle ?? ''}`.trim() });
    }
    quedan.push(f.retraso >= 5 && !b.fijo ? { ...b, hora: aHHMM(f.inicio) } : b);
  });
  return { ...dia, bloques: [...quedan, ...fuera] };
}
