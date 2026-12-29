/**
 * Worker california-2027: el plan del viaje en vivo y Claude.
 *
 * Todo pide sesión (Authorization: Bearer …), salvo POST /entrar. Cada persona entra con su propia contraseña.
 *
 *   POST /entrar          { quien, clave } → sesión firmada. Con freno de intentos por IP y por persona.
 *   GET  /sesion          quién es y qué puede hacer la sesión que llama.
 *   GET  /plan            plan vigente (KV). 404 si nunca se ha editado: la página usa datos/plan.json.
 *   PUT  /plan            guarda un plan nuevo. Solo quien tiene el permiso «plan». Guarda el anterior para deshacer.
 *   POST /plan/deshacer   regresa al plan anterior. Solo con permiso «plan».
 *   GET  /compras         apartado privado. Solo con permiso «compras»; a los demás les contesta 404.
 *   POST /compras         agrega o corrige tickets y presupuestos. Solo con permiso «compras».
 *   POST /editar          Claude propone cambios al plan: reacomodar el día según hora y ubicación (modo
 *                         «replanear») o agregar, cambiar o quitar lo que pida la familia (modo «editar»).
 *   POST /pregunta        «Pregúntale a Claude».
 *   GET  /gastos          registro de gastos del viaje (quién pagó qué). Solo la familia (X-ACCESO).
 *   GET  /hechas          actividades marcadas como hechas (la palomita). Solo la familia.
 *   POST /hechas          marca o desmarca actividades. Solo la familia.
 *   GET  /auto            dónde se estacionó el auto (para que cualquiera lo encuentre). Solo la familia.
 *   POST /auto            marca o borra el lugar del auto. Solo la familia.
 *   POST /gastos          agrega, corrige o borra gastos y guarda el dólar en efectivo. Solo la familia.
 *
 * Secretos (`wrangler secret put`): ANTHROPIC_API_KEY, USUARIOS (personas, huellas PBKDF2 y permisos), SESION_CLAVE.
 * Límite: LIMITE_DIARIO consultas a Claude por día (hora de California), entre todos.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

interface Env {
  DATOS: KVNamespace;
  ANTHROPIC_API_KEY: string;
  USUARIOS: string; // JSON: { "<id>": { nombre, sal, huella, permisos: ["plan","compras"] } } — nunca en el repo
  SESION_CLAVE: string; // con ella se firman las sesiones; cambiarla cierra la sesión de todos
  LIMITE_DIARIO: string;
  ORIGENES: string; // separados por coma
}

const MODELO = 'claude-opus-5-5';
const ZONA = 'America/Los_Angeles';

// ---------- Utilidades ----------
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date());

function cors(req: Request, env: Env): Record<string, string> {
  const origen = req.headers.get('Origin') ?? '';
  const permitidos = env.ORIGENES.split(',').map((s) => s.trim());
  return permitidos.includes(origen)
    ? {
        'Access-Control-Allow-Origin': origen,
        'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      }
    : { Vary: 'Origin' };
}
// Cabeceras de seguridad en toda respuesta: nada de aquí se debe incrustar, adivinar de tipo ni guardar.
const SEGURAS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
const json = (datos: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(datos), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEGURAS, ...extra },
  });

// ---------- Sesiones: cada persona entra con su contraseña ----------
type Permiso = 'plan' | 'compras';
type Usuario = { nombre: string; sal: string; huella: string; permisos: Permiso[] };
type Sesion = { id: string; nombre: string; permisos: Permiso[] };
const SIN_ACCESO = { error: 'acceso', mensaje: 'Vuelve a entrar con tu contraseña.' };
const DIAS_SESION = 30;
const enc = new TextEncoder();
const aHex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const deHex = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64u = (t: string) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

function usuarios(env: Env): Record<string, Usuario> {
  try { return JSON.parse(env.USUARIOS || '{}'); } catch { return {}; }
}
/** PBKDF2-SHA256, 100 000 vueltas: aunque alguien viera las huellas, probar contraseñas sale carísimo. */
async function huellaClave(clave: string, salHex: string): Promise<ArrayBuffer> {
  const llave = await crypto.subtle.importKey('raw', enc.encode(clave.trim().toLowerCase()), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: deHex(salHex), iterations: 100_000 }, llave, 256);
}
const llaveSesion = (env: Env) => crypto.subtle.importKey('raw', enc.encode(env.SESION_CLAVE), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
async function firmarSesion(env: Env, id: string): Promise<{ token: string; vence: number }> {
  const vence = Date.now() + DIAS_SESION * 86_400_000;
  const cuerpo = `v1.${id}.${vence}`;
  const firma = await crypto.subtle.sign('HMAC', await llaveSesion(env), enc.encode(cuerpo));
  return { token: `${cuerpo}.${b64u(firma)}`, vence };
}
/** Quién llama, según su sesión firmada. null si no trae, está vencida, alterada o la persona ya no existe. */
async function sesionDe(req: Request, env: Env): Promise<Sesion | null> {
  if (!env.SESION_CLAVE || env.SESION_CLAVE.length < 32) return null;
  const m = /^Bearer (v1\.([a-z]{2,20})\.(\d{13})\.([A-Za-z0-9_-]{43}))$/.exec(req.headers.get('Authorization') ?? '');
  if (!m) return null;
  const [, , id, vence, firma] = m;
  let ok = false;
  try { ok = await crypto.subtle.verify('HMAC', await llaveSesion(env), deB64u(firma), enc.encode(`v1.${id}.${vence}`)); } catch { ok = false; }
  if (!ok || Number(vence) < Date.now()) return null;
  const u = usuarios(env)[id];
  return u ? { id, nombre: u.nombre, permisos: u.permisos ?? [] } : null;
}

// Freno contra adivinar contraseñas: pocos intentos fallidos por IP y por persona; después, a esperar.
const TOPE_IP = 10, VENTANA_IP = 15 * 60, TOPE_PERSONA = 40, VENTANA_PERSONA = 60 * 60;
type Freno = { n: number; hasta: number };
async function frenado(env: Env, clave: string, tope: number): Promise<boolean> {
  const f = (await env.DATOS.get(clave, 'json')) as Freno | null;
  return Boolean(f && f.hasta > Date.now() && f.n >= tope);
}
async function anotarFallo(env: Env, clave: string, ventana: number): Promise<void> {
  const f = (await env.DATOS.get(clave, 'json')) as Freno | null;
  const vivo = f && f.hasta > Date.now();
  const nuevo: Freno = { n: (vivo ? f.n : 0) + 1, hasta: vivo ? f.hasta : Date.now() + ventana * 1000 };
  await env.DATOS.put(clave, JSON.stringify(nuevo), { expirationTtl: Math.max(60, Math.ceil((nuevo.hasta - Date.now()) / 1000)) });
}
const PedidoEntrar = z.object({ quien: z.string().regex(/^[a-z]{2,20}$/), clave: z.string().min(1).max(200) });
async function entrar(req: Request, env: Env): Promise<Response> {
  const ip = req.headers.get('CF-Connecting-IP') ?? 'sin-ip';
  const pedido = PedidoEntrar.parse(await leer(req, 2_000));
  const kIp = `freno:ip:${aHex(await crypto.subtle.digest('SHA-256', enc.encode(ip))).slice(0, 32)}`;
  const kPersona = `freno:quien:${pedido.quien}`;
  if ((await frenado(env, kIp, TOPE_IP)) || (await frenado(env, kPersona, TOPE_PERSONA))) {
    return json({ error: 'espera', mensaje: 'Demasiados intentos. Espera 15 minutos y vuelve a probar.' }, 429, { 'Retry-After': String(VENTANA_IP) });
  }
  const u = usuarios(env)[pedido.quien];
  // Si la persona no existe se hace el mismo trabajo, para que no se note la diferencia.
  const dada = await huellaClave(pedido.clave, u?.sal ?? '00000000000000000000000000000000');
  const buena = u ? deHex(u.huella) : new Uint8Array(32);
  const coincide = buena.byteLength === 32 && crypto.subtle.timingSafeEqual(dada, buena);
  if (!u || !coincide) {
    await Promise.all([anotarFallo(env, kIp, VENTANA_IP), anotarFallo(env, kPersona, VENTANA_PERSONA)]);
    console.warn(`entrada fallida: ${pedido.quien}`);
    return json({ error: 'clave', mensaje: 'Esa contraseña no es.' }, 401);
  }
  const { token, vence } = await firmarSesion(env, pedido.quien);
  return json({ token, vence, quien: u.nombre, permisos: u.permisos ?? [] });
}

/** Lee el cuerpo como JSON, con tope de tamaño: nadie debe poder mandar megas. */
async function leer(req: Request, tope = 300_000): Promise<unknown> {
  const largo = Number(req.headers.get('Content-Length') ?? 0);
  if (largo > tope) throw new Demasiado();
  const texto = await req.text();
  if (texto.length > tope) throw new Demasiado();
  try { return JSON.parse(texto); } catch { throw new z.ZodError([]); }
}
class Demasiado extends Error {}

/** Cuenta una consulta a Claude. Devuelve false si ya se llegó al límite del día. */
async function contar(env: Env): Promise<{ ok: boolean; usadas: number; limite: number }> {
  const limite = Number(env.LIMITE_DIARIO) || 40;
  const clave = `uso:${hoy()}`;
  const usadas = Number((await env.DATOS.get(clave)) ?? 0);
  if (usadas >= limite) return { ok: false, usadas, limite };
  await env.DATOS.put(clave, String(usadas + 1), { expirationTtl: 60 * 60 * 48 });
  return { ok: true, usadas: usadas + 1, limite };
}

// ---------- Validación de lo que manda la página ----------
const Punto = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const LugarCercano = z.object({
  nombre: z.string().max(120),
  tipo: z.string().max(20),
  minutos: z.number().max(600),
  direccion: z.string().max(200).optional(),
  nota: z.string().max(200).optional(),
});
const Contexto = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hora: z.string().regex(/^\d{2}:\d{2}$/),
  hoy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ubicacion: Punto.nullable(),
  cercanos: z.array(LugarCercano).max(25).default([]),
  avisos: z.array(z.string().max(300)).max(10).default([]),
  sitios: z.array(z.object({ id: z.string().max(40), nombre: z.string().max(120) })).max(60).default([]),
});
const PedidoEditar = Contexto.extend({
  modo: z.enum(['replanear', 'editar']),
  instruccion: z.string().max(800).default(''),
});
const LugarFicha = z.object({
  nombre: z.string().max(120),
  direccion: z.string().max(200).optional(),
  descripcion: z.string().max(600).optional(),
  nota: z.string().max(300).optional(),
  horario: z.string().max(200).optional(),
  costo: z.string().max(300).optional(),
});
const PedidoPregunta = Contexto.extend({
  pregunta: z.string().min(2).max(800),
  lugar: LugarFicha.optional(), // pregunta hecha desde la ficha de un lugar
  historial: z.array(z.object({ rol: z.enum(['familia', 'claude']), texto: z.string().max(3000) })).max(8).default([]),
});

// ---------- Lo que devuelve Claude ----------
const Estado = z.enum(['confirmado', 'plan', 'sugerencia', 'por-confirmar']);
const BloqueNuevo = z.object({
  hora: z.string().describe('HH:MM en 24 h, hora de California. Vacío si no tiene hora fija.'),
  titulo: z.string(),
  detalle: z.string().describe('Breve y práctico. Si es un lugar nuevo, por qué sirve con Diego.'),
  sitio: z.string().nullable().describe('id de un sitio conocido si es ese lugar; null si es otro'),
  direccion: z.string().nullable().describe('Dirección real si es un lugar que no tiene id de sitio; null si no aplica o no la sabes'),
  estado: Estado.describe('Lo nuevo que propones va como «sugerencia»'),
  dura: z.number().int().describe('Minutos que dura, aproximado'),
  alternativa: z.boolean().describe('true si es una opción entre varias para el mismo hueco (no se hacen todas)'),
  cambio: z.enum(['igual', 'movido', 'nuevo', 'editado']).describe('Qué le pasó respecto al plan actual'),
});
const Edicion = z.object({
  resumen: z.string().describe('2 o 3 frases para la familia: qué cambia y por qué'),
  dias: z.array(z.object({
    fecha: z.string().describe('AAAA-MM-DD'),
    bloques: z.array(BloqueNuevo).describe('La lista COMPLETA de ese día ya con los cambios, en orden'),
  })).describe('Solo los días que cambian'),
  quitados: z.array(z.object({ fecha: z.string(), titulo: z.string(), motivo: z.string() })),
});

const REGLAS = `Eres el asistente de una familia mexicana de viaje en el sur de California (28 dic 2026 – 4 ene 2027).
Son 6: Isra, Carla, Diego (4 años), Ezequiel, Fernando y Guadalupe. Se hospedan en Chula Vista y se mueven en auto.
Hablas en español de México, cálido y muy breve. Todas las horas son de California salvo que diga «hora CDMX».

Reglas para cambiar el plan:
- Solo los vuelos y el cruce por CBX son fijos: nunca los muevas, edites ni quites. Todo lo demás se puede mover, cambiar o quitar.
- Devuelve cada día que cambie COMPLETO (también los bloques que se quedan igual), en orden por hora.
- Usa los ids de sitio conocidos cuando sea el mismo lugar. Para un lugar nuevo da su dirección real; si no la sabes con seguridad, deja direccion en null y pon «dirección por confirmar» en el detalle.
- Lo nuevo que propongas va con estado «sugerencia».
- Considera la hora actual, dónde están, el tiempo de manejo real aproximado en el sur de California y el horario de cierre de cada lugar.
- Si algo ya no alcanza, propone en su lugar algo cercano que sí quepa (prefiere los lugares cercanos que te manden) y, si vale la pena, sugiere pasarlo a otro día del viaje que tenga hueco.
- Piensa en Diego: baños, comida y descanso, aunque no son obligatorios.
- Baños: la familia SIEMPRE quiere saber dónde hay uno. En cada lugar nuevo o traslado largo menciona en el detalle el baño más cercano de la lista (tipo «bano») o di si el lugar tiene baño; en las respuestas a preguntas, nombra el baño más cercano cuando venga al caso. Si no sabes de uno, dilo, no lo inventes.
- No inventes horarios ni precios: si no lo sabes, di «por confirmar».`;

const AL_CONTESTAR = `Cómo contestar preguntas:
- Máximo 150 palabras (sin contar enlaces), práctico, con nombres de lugares concretos.
- «Ubicación del celular» son las coordenadas reales de la familia EN ESTE MOMENTO. Cuando pregunten por comida, cafés, baños, tiendas o «qué hay cerca», contesta desde esas coordenadas (no desde la casa ni desde el plan): busca en internet lugares reales cerca de ahí, ordénalos del más cercano al más lejano y di la distancia o los minutos aproximados. Si la ubicación es «desconocida», dilo en una frase y contesta desde la parada del plan o la casa.
- Enlaces: por cada lugar que recomiendes pon una línea de enlaces en formato [texto](url), para que vean qué ofrece:
  [Mapa y fotos](https://www.google.com/maps/search/?api=1&query=NOMBRE+CIUDAD) · [TikTok](https://www.tiktok.com/search?q=NOMBRE+CIUDAD) · y, solo si lo encontraste en la búsqueda, [Menú] o [Sitio] con su URL exacta.
  En las dos primeras cambia NOMBRE+CIUDAD por el nombre del lugar y su ciudad, con + en vez de espacios y sin acentos. Nunca inventes otras URL: solo las que viste en los resultados de la búsqueda. No pongas imágenes.
- Comida: cuando pregunten qué hay de comer, dónde comer, desayunar o cenar, o pidan restaurantes, contesta SIEMPRE en dos partes con estos títulos en negritas, y aquí el máximo sube a 260 palabras:
  **🍔 Comida rápida** (cadenas y lugares de servicio rápido) y **🌮 Comida local** (restaurantes y puestos propios de la zona, no cadenas nacionales).
  En cada parte pon 2 o 3 lugares reales cerca de la ubicación del celular, numerados y ordenados del más barato al más caro. Cada lugar en este formato:
  «1. **Nombre** · $ · ~12 USD por persona · 5 min en auto: qué pedir, en una frase.» y debajo su línea de enlaces.
  Nivel de precio: $ = hasta 15 USD por persona, $$ = 15 a 30, $$$ = más de 30. El precio por persona sácalo del menú o de la búsqueda; si no lo encuentras, pon solo el nivel y «precio por confirmar». No recomiendes lugares que a esa hora ya estén cerrados; si no sabes el horario, dilo.
  Cierra con una línea: «Más barato: X · Mejor para Diego: Y».
- Rutas con paradas: cuando pidan que los lleves a un lugar pasando por otros («llévame a casa pasando por un Walmart y un KFC»), busca en internet las sucursales concretas que queden DE CAMINO entre la ubicación del celular y el destino (no las más cercanas a donde están si los regresan), ponlas en el orden en que conviene pasar y confirma que estén abiertas a esa hora si lo encuentras. Contesta con una lista numerada corta: nombre de cada parada, su dirección y cuánto desvía aproximadamente. NO escribas tú el enlace de la ruta: termina la respuesta con una sola línea, exactamente en este formato, con direcciones completas (calle, ciudad, estado) separadas por punto y coma, primero el destino final y luego las paradas en orden:
  [[RUTA: destino final; parada 1; parada 2]]
  Para «a casa» el destino final es la dirección de la casa que viene en el plan. La página convierte esa línea en el botón que abre la app de mapas con todas las paradas. Úsala también cuando pidan solo «llévame a X» (sin paradas: [[RUTA: destino]]).
- Si no hallas un dato (precio, horario, si está abierto hoy), di «por confirmar».`;

/** Convierte la línea [[RUTA: destino; parada 1; …]] de Claude en el enlace de Google Maps con paradas, desde donde están. */
function conRuta(texto: string, ubicacion: { lat: number; lng: number } | null): string {
  const cod = (t: string) => encodeURIComponent(t.trim()).replace(/[()']/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return texto.replace(/\[\[RUTA:([^\]]+)\]\]/g, (_, lista: string) => {
    const [destino, ...paradas] = lista.split(';').map((x) => x.trim()).filter(Boolean);
    if (!destino) return '';
    const url = 'https://www.google.com/maps/dir/?api=1' +
      (ubicacion ? `&origin=${ubicacion.lat},${ubicacion.lng}` : '') +
      `&destination=${cod(destino)}` +
      (paradas.length ? `&waypoints=${paradas.slice(0, 9).map(cod).join('%7C')}` : '') +
      '&travelmode=driving';
    return `[Abrir la ruta en Maps${paradas.length ? ` (${paradas.length} ${paradas.length === 1 ? 'parada' : 'paradas'})` : ''}](${url})`;
  });
}

function contexto(c: z.infer<typeof Contexto>) {
  const ubic = c.ubicacion ? `${c.ubicacion.lat.toFixed(4)}, ${c.ubicacion.lng.toFixed(4)}` : 'desconocida';
  const cerca = c.cercanos.length
    ? c.cercanos.map((l) => `- ${l.nombre} (${l.tipo}, ~${Math.round(l.minutos)} min)${l.nota ? `: ${l.nota}` : ''}`).join('\n')
    : '- (sin lista)';
  const avisos = c.avisos.length ? c.avisos.map((a) => `- ${a}`).join('\n') : '- (ninguno)';
  const ids = c.sitios.length ? c.sitios.map((x) => `${x.id} = ${x.nombre}`).join('; ') : '(ninguno)';
  const hoy = c.hoy ?? c.fecha;
  const cuando = hoy === c.fecha
    ? `Hoy es ${hoy} y están en ese día. Hora actual en California: ${c.hora}. Ubicación del celular: ${ubic}.`
    : `Hoy es ${hoy} (hora actual en California: ${c.hora}), pero están viendo el día ${c.fecha}: es un día ${c.fecha > hoy ? 'que todavía no llega' : 'que ya pasó'}. No supongas que ya están en ese día ni uses la hora actual para él; planea ese día desde su inicio. Ubicación del celular: ${ubic}.`;
  return `Sitios conocidos (id = nombre): ${ids}\n\n${cuando}\n\nLugares cercanos de nuestra lista (tiempo aproximado):\n${cerca}\n\nAvisos que calculó la página:\n${avisos}`;
}

async function planVigente(env: Env, origen: string): Promise<unknown> {
  const guardado = await env.DATOS.get('plan', 'json');
  if (guardado) return guardado;
  // Sin ediciones todavía: el plan publicado en GitHub Pages.
  const r = await fetch(new URL('/california-2027/datos/plan.json', 'https://isramoralesv.github.io'));
  if (r.ok) return r.json();
  throw new Error(`No pude leer el plan (${origen})`);
}

function cliente(env: Env) {
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
}

async function editar(req: Request, env: Env) {
  const pedido = PedidoEditar.parse(await leer(req));
  if (pedido.modo === 'editar' && pedido.instruccion.trim().length < 3) return json({ error: 'datos', mensaje: 'Escribe qué quieres cambiar.' }, 400);
  const uso = await contar(env);
  if (!uso.ok) return json({ error: 'limite', mensaje: `Ya se usaron las ${uso.limite} consultas de hoy. Mañana se reinicia.` }, 429);
  const plan = await planVigente(env, req.headers.get('Origin') ?? '');
  const tarea = pedido.modo === 'replanear'
    ? `Reacomoda lo que queda del día ${pedido.fecha} desde la hora actual, según dónde están y lo que ya no alcanza. Lo que ya pasó déjalo igual.${pedido.instruccion ? ` Además: ${pedido.instruccion}` : ''}`
    : `Lo que pide la familia: «${pedido.instruccion}». Aplícalo al plan (puede tocar otros días si hace falta) y acomoda horas y duraciones para que todo quepa.`;
  const respuesta = await cliente(env).beta.messages.parse({
    model: MODELO,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: betaZodOutputFormat(Edicion) },
    system: [
      { type: 'text', text: REGLAS },
      // El plan completo cambia poco: va en caché para que cada consulta salga más barata.
      { type: 'text', text: `Plan completo del viaje (JSON):\n${JSON.stringify(plan)}`, cache_control: { type: 'ephemeral' } },
    ],
    messages: [{ role: 'user', content: `${contexto(pedido)}\n\n${tarea}` }],
  });
  if (respuesta.stop_reason === 'refusal' || !respuesta.parsed_output) {
    return json({ error: 'sin-respuesta', mensaje: 'Claude no pudo proponer un cambio esta vez. Intenta de nuevo.' }, 502);
  }
  return json({ ...respuesta.parsed_output, usadas: uso.usadas, limite: uso.limite });
}

async function preguntar(req: Request, env: Env) {
  const pedido = PedidoPregunta.parse(await leer(req));
  const uso = await contar(env);
  if (!uso.ok) return json({ error: 'limite', mensaje: `Ya se usaron las ${uso.limite} consultas de hoy. Mañana se reinicia.` }, 429);
  const plan = await planVigente(env, req.headers.get('Origin') ?? '');
  const l = pedido.lugar;
  const sobreLugar = l
    ? `\n\nLa familia pregunta desde la ficha de este lugar: ${l.nombre}${l.direccion ? ` (${l.direccion})` : ''}.` +
      `${l.descripcion ? `\nLo que ya dice la ficha: ${l.descripcion}` : ''}${l.nota ? `\nNota: ${l.nota}` : ''}` +
      `${l.horario ? `\nHorario en la ficha: ${l.horario}` : ''}${l.costo ? `\nCosto en la ficha: ${l.costo}` : ''}` +
      `\nSi preguntan por precios, horarios, estacionamiento, boletos o eventos, BUSCA en internet antes de contestar (de preferencia el sitio oficial, para estas fechas) y di de dónde sale el dato (nombre del sitio). No digas «según la ficha». Si aun así no lo confirmas, di «por confirmar».`
    : '';
  const mensajes: Anthropic.Beta.Messages.BetaMessageParam[] = [];
  pedido.historial.forEach((h, i) => {
    const texto = i === 0 ? `${contexto(pedido)}\n\nPregunta: ${h.texto}` : h.texto;
    mensajes.push({ role: h.rol === 'familia' ? 'user' : 'assistant', content: texto });
  });
  mensajes.push({ role: 'user', content: mensajes.length ? pedido.pregunta : `${contexto(pedido)}\n\nPregunta: ${pedido.pregunta}` });
  const base = {
    model: MODELO,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default' as const,
    output_config: { effort: 'low' as const },
    system: [
      { type: 'text' as const, text: `${REGLAS}\n\n${AL_CONTESTAR}` },
      { type: 'text' as const, text: `Plan completo del viaje (JSON):\n${JSON.stringify(plan)}`, cache_control: { type: 'ephemeral' as const } },
      ...(sobreLugar ? [{ type: 'text' as const, text: sobreLugar }] : []),
    ],
    // Siempre puede buscar en internet: así recomienda lugares reales cerca de donde están y da enlaces que existen.
    tools: [{ type: 'web_search_20260318' as const, name: 'web_search' as const, max_uses: 4,
      user_location: { type: 'approximate' as const, region: 'California', country: 'US', timezone: 'America/Los_Angeles' } }],
  };
  let respuesta = await cliente(env).beta.messages.create({ ...base, messages: mensajes });
  // La búsqueda en internet puede pausar el turno: se continúa hasta 2 veces.
  for (let i = 0; i < 2 && respuesta.stop_reason === 'pause_turn'; i++) {
    mensajes.push({ role: 'assistant', content: respuesta.content });
    respuesta = await cliente(env).beta.messages.create({ ...base, messages: mensajes });
  }
  if (respuesta.stop_reason === 'refusal') {
    return json({ error: 'sin-respuesta', mensaje: 'Claude no pudo contestar esa pregunta.' }, 502);
  }
  const texto = respuesta.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('').trim();
  return json({ respuesta: conRuta(texto, pedido.ubicacion), usadas: uso.usadas, limite: uso.limite });
}

// Validación mínima del plan que guarda Isra: que no se rompa la página.
const PlanGuardado = z
  .object({
    actualizado: z.string(),
    casa: z.object({ nombre: z.string(), direccion: z.string() }).passthrough(),
    antes: z.array(z.unknown()),
    dias: z.array(z.object({ fecha: z.string(), titulo: z.string(), bloques: z.array(z.object({ titulo: z.string() }).passthrough()) }).passthrough()).min(1),
    info: z.array(z.unknown()),
  })
  .passthrough();

// ---------- Dónde quedó el auto (KV `auto`): gana la marca más reciente ----------
const Auto = z.object({
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  nota: z.string().max(120).optional(), mod: z.number().int().nonnegative(), borrado: z.boolean().optional(),
});
const leerAuto = async (env: Env) => JSON.parse((await env.DATOS.get('auto')) ?? 'null') as z.infer<typeof Auto> | null;
async function guardarAuto(req: Request, env: Env): Promise<Response> {
  const nuevo = Auto.parse(await leer(req));
  const previo = await leerAuto(env);
  if (previo && previo.mod > nuevo.mod) return json(previo);
  await env.DATOS.put('auto', JSON.stringify(nuevo));
  return json(nuevo);
}

// ---------- Gastos: solo un registro de quién pagó qué (KV `gastos`) ----------
const Gasto = z.object({
  id: z.string().min(6).max(40),
  mod: z.number().int().nonnegative(), // cuándo se tocó por última vez (ms): gana el más reciente
  borrado: z.boolean().optional(),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  quien: z.string().min(1).max(20),
  concepto: z.string().min(1).max(80),
  monto: z.number().positive().max(10_000_000),
  moneda: z.enum(['USD', 'MXN']),
  forma: z.enum(['efectivo', 'tarjeta']),
  para: z.array(z.string().min(1).max(20)).max(8),
  nota: z.string().max(300).optional(),
  mxn: z.number().positive().max(100_000_000).nullable().optional(), // lo que cobró el banco (tarjeta en dólares)
  tc: z.number().positive().max(1000).nullable().optional(), // a cómo cambiaron (dólares en efectivo), por gasto
});
const TipoCambio = z.object({ valor: z.number().positive().max(1000).nullable(), mod: z.number().int().nonnegative() });
/** Cada vez que cambian pesos por dólares en efectivo: vale desde su fecha hasta el siguiente cambio. */
const Cambio = z.object({
  id: z.string().min(4).max(40), fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), valor: z.number().positive().max(1000),
  mod: z.number().int().nonnegative(), borrado: z.boolean().optional(),
});
const CambiosGastos = z.object({ gastos: z.array(Gasto).max(200).default([]), cambios: z.array(Cambio).max(100).default([]), tc: TipoCambio.optional() });
type EstadoGastos = { gastos: z.infer<typeof Gasto>[]; cambios?: z.infer<typeof Cambio>[]; tc: z.infer<typeof TipoCambio> };

async function leerGastos(env: Env): Promise<EstadoGastos> {
  const t = await env.DATOS.get('gastos');
  const e: EstadoGastos = t ? JSON.parse(t) : { gastos: [], tc: { valor: null, mod: 0 } };
  e.cambios ??= [];
  return e;
}
/**
 * Los gastos son el único respaldo de la familia: aquí NUNCA se borra nada.
 * - «Borrar» en la página solo marca el gasto (borrado: true); el registro se queda.
 * - Cada cambio se guarda además aparte, en `gasto:<id>:<mod>` (historial que no se pisa).
 * - Antes del primer cambio de cada día se copia todo a `gastos:respaldo:<fecha>`.
 */
async function guardarGastos(req: Request, env: Env): Promise<Response> {
  const cambios = CambiosGastos.parse(await leer(req));
  const previo = await env.DATOS.get('gastos');
  const estado: EstadoGastos = previo ? JSON.parse(previo) : { gastos: [], tc: { valor: null, mod: 0 } };
  const respaldo = `gastos:respaldo:${hoy()}`;
  if (previo && !(await env.DATOS.get(respaldo))) await env.DATOS.put(respaldo, previo);
  await Promise.all(cambios.gastos.map((g) => env.DATOS.put(`gasto:${g.id}:${g.mod}`, JSON.stringify(g))));
  if (cambios.tc) await env.DATOS.put(`gasto:tc:${cambios.tc.mod}`, JSON.stringify(cambios.tc));
  await Promise.all(cambios.cambios.map((c) => env.DATOS.put(`gasto:cambio:${c.id}:${c.mod}`, JSON.stringify(c))));
  const cPorId = new Map((estado.cambios ?? []).map((c) => [c.id, c]));
  for (const c of cambios.cambios) { const antes = cPorId.get(c.id); if (!antes || c.mod >= antes.mod) cPorId.set(c.id, c); }
  if (cPorId.size < (estado.cambios ?? []).length) return json({ error: 'interno', mensaje: 'No se guardó: se habrían perdido cambios.' }, 500);
  estado.cambios = [...cPorId.values()];
  const porId = new Map(estado.gastos.map((g) => [g.id, g]));
  for (const g of cambios.gastos) {
    const antes = porId.get(g.id);
    if (!antes || g.mod >= antes.mod) porId.set(g.id, g);
  }
  if (porId.size < estado.gastos.length) return json({ error: 'interno', mensaje: 'No se guardó: se habrían perdido gastos.' }, 500);
  if (porId.size > 5000) return json({ error: 'lleno', mensaje: 'Ya hay demasiados gastos anotados.' }, 400);
  estado.gastos = [...porId.values()];
  if (cambios.tc && cambios.tc.mod >= estado.tc.mod) estado.tc = cambios.tc;
  await env.DATOS.put('gastos', JSON.stringify(estado));
  return json(estado);
}

// ---------- Actividades hechas (KV `hechas`): clave «fecha|título» → { hecho, mod } ----------
const Hecha = z.object({ hecho: z.boolean(), mod: z.number().int().nonnegative() });
const CambiosHechas = z.object({ cambios: z.record(z.string().min(3).max(160), Hecha) });
type Hechas = Record<string, z.infer<typeof Hecha>>;
const leerHechas = async (env: Env): Promise<Hechas> => JSON.parse((await env.DATOS.get('hechas')) ?? '{}');
async function guardarHechas(req: Request, env: Env): Promise<Response> {
  const { cambios } = CambiosHechas.parse(await leer(req));
  const estado = await leerHechas(env);
  for (const [clave, v] of Object.entries(cambios)) if (!estado[clave] || v.mod >= estado[clave].mod) estado[clave] = v;
  if (Object.keys(estado).length > 1000) return json({ error: 'lleno', mensaje: 'Demasiadas actividades marcadas.' }, 400);
  await env.DATOS.put('hechas', JSON.stringify(estado));
  return json(estado);
}

// ---------- Compras (privado: solo quien tiene el permiso «compras») ----------
// Presupuestos personales y tickets divididos por persona. Igual que los gastos: aquí nunca se borra nada.
const Parte = z.object({
  quien: z.enum(['Isra', 'Carla', 'Diego', 'Regalo']),
  monto: z.number().positive().max(10_000_000),
  para: z.string().max(40).optional(), // a quién fue el regalo
});
const Ticket = z.object({
  id: z.string().min(6).max(40),
  mod: z.number().int().nonnegative(),
  borrado: z.boolean().optional(),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tienda: z.string().min(1).max(80),
  total: z.number().positive().max(10_000_000),
  moneda: z.enum(['USD', 'MXN']),
  forma: z.enum(['efectivo', 'tarjeta']),
  pago: z.enum(['Isra', 'Carla']).optional(),
  partes: z.array(Parte).min(1).max(12),
  nota: z.string().max(300).optional(),
  mxn: z.number().positive().max(100_000_000).nullable().optional(), // lo que cobró el banco
  tc: z.number().positive().max(1000).nullable().optional(), // dólar en efectivo
});
const Presupuestos = z.object({
  valores: z.object({ Isra: z.number().min(0).max(100_000_000), Carla: z.number().min(0).max(100_000_000), Diego: z.number().min(0).max(100_000_000) }),
  mod: z.number().int().nonnegative(),
});
const CambiosCompras = z.object({ tickets: z.array(Ticket).max(200).default([]), presupuestos: Presupuestos.optional() });
type EstadoCompras = { tickets: z.infer<typeof Ticket>[]; presupuestos: z.infer<typeof Presupuestos> | null };
const COMPRAS_VACIO = (): EstadoCompras => ({ tickets: [], presupuestos: null });
async function leerCompras(env: Env): Promise<EstadoCompras> {
  const t = await env.DATOS.get('compras');
  return t ? JSON.parse(t) : COMPRAS_VACIO();
}
async function guardarCompras(req: Request, env: Env, quien: string): Promise<Response> {
  const cambios = CambiosCompras.parse(await leer(req));
  const previo = await env.DATOS.get('compras');
  const estado: EstadoCompras = previo ? JSON.parse(previo) : COMPRAS_VACIO();
  const respaldo = `compras:respaldo:${hoy()}`;
  if (previo && !(await env.DATOS.get(respaldo))) await env.DATOS.put(respaldo, previo);
  await Promise.all(cambios.tickets.map((t) => env.DATOS.put(`compra:${t.id}:${t.mod}`, JSON.stringify({ ...t, anoto: quien }))));
  if (cambios.presupuestos) await env.DATOS.put(`compra:presupuestos:${cambios.presupuestos.mod}`, JSON.stringify({ ...cambios.presupuestos, anoto: quien }));
  const porId = new Map(estado.tickets.map((t) => [t.id, t]));
  for (const t of cambios.tickets) { const antes = porId.get(t.id); if (!antes || t.mod >= antes.mod) porId.set(t.id, t); }
  if (porId.size < estado.tickets.length) return json({ error: 'interno', mensaje: 'No se guardó: se habrían perdido tickets.' }, 500);
  if (porId.size > 3000) return json({ error: 'lleno', mensaje: 'Ya hay demasiados tickets anotados.' }, 400);
  estado.tickets = [...porId.values()];
  if (cambios.presupuestos && cambios.presupuestos.mod >= (estado.presupuestos?.mod ?? 0)) estado.presupuestos = cambios.presupuestos;
  await env.DATOS.put('compras', JSON.stringify(estado));
  return json(estado);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const cabeceras = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cabeceras });
    const { pathname } = new URL(req.url);
    try {
      let r: Response;
      const metodo = req.method;
      if (!['GET', 'POST', 'PUT'].includes(metodo)) {
        r = json({ error: 'no-existe' }, 404);
      } else if (pathname === '/entrar' && metodo === 'POST') {
        r = await entrar(req, env);
      } else {
        const sesion = await sesionDe(req, env);
        const puede = (p: Permiso) => Boolean(sesion?.permisos.includes(p));
        if (!sesion) {
          r = json(SIN_ACCESO, 401);
        } else if (pathname === '/sesion' && metodo === 'GET') {
          r = json({ quien: sesion.nombre, permisos: sesion.permisos });
        } else if (pathname === '/plan' && metodo === 'GET') {
          const plan = await env.DATOS.get('plan');
          r = plan ? new Response(plan, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEGURAS } }) : json({ error: 'sin-plan' }, 404);
        } else if (pathname === '/plan' && metodo === 'PUT') {
          if (!puede('plan')) r = json({ error: 'permiso', mensaje: 'Solo Isra puede cambiar el plan.' }, 403);
          else {
            const nuevo = PlanGuardado.parse(await leer(req));
            const anterior = await env.DATOS.get('plan');
            if (anterior) await env.DATOS.put('plan:anterior', anterior);
            nuevo.actualizado = new Date().toISOString();
            await env.DATOS.put('plan', JSON.stringify(nuevo));
            r = json({ ok: true, actualizado: nuevo.actualizado });
          }
        } else if (pathname === '/plan/deshacer' && metodo === 'POST') {
          if (!puede('plan')) r = json({ error: 'permiso', mensaje: 'Solo Isra puede cambiar el plan.' }, 403);
          else {
            const anterior = await env.DATOS.get('plan:anterior');
            if (!anterior) r = json({ error: 'sin-anterior' }, 404);
            else {
              const vigente = await env.DATOS.get('plan');
              await env.DATOS.put('plan', anterior);
              // Nada se borra: lo que se deshizo queda como «anterior», así deshacer otra vez lo regresa.
              if (vigente) await env.DATOS.put('plan:anterior', vigente);
              r = json({ ok: true });
            }
          }
        } else if (pathname === '/compras' && (metodo === 'GET' || metodo === 'POST')) {
          // A quien no tiene permiso se le contesta como si la ruta no existiera.
          if (!puede('compras')) r = json({ error: 'no-existe' }, 404);
          else r = metodo === 'GET' ? json(await leerCompras(env)) : await guardarCompras(req, env, sesion.nombre);
        } else if (pathname === '/auto' && (metodo === 'GET' || metodo === 'POST')) {
          r = metodo === 'GET' ? json(await leerAuto(env)) : await guardarAuto(req, env);
        } else if (pathname === '/hechas' && (metodo === 'GET' || metodo === 'POST')) {
          r = metodo === 'GET' ? json(await leerHechas(env)) : await guardarHechas(req, env);
        } else if (pathname === '/gastos' && (metodo === 'GET' || metodo === 'POST')) {
          r = metodo === 'GET' ? json(await leerGastos(env)) : await guardarGastos(req, env);
        } else if (pathname === '/editar' && metodo === 'POST') {
          r = await editar(req, env);
        } else if (pathname === '/pregunta' && metodo === 'POST') {
          r = await preguntar(req, env);
        } else {
          r = json({ error: 'no-existe' }, 404);
        }
      }
      for (const [k, v] of Object.entries(cabeceras)) r.headers.set(k, v);
      return r;
    } catch (e) {
      if (e instanceof Demasiado) return json({ error: 'datos', mensaje: 'Eso es demasiado grande.' }, 413, cabeceras);
      const esValidacion = e instanceof z.ZodError;
      if (e instanceof Anthropic.RateLimitError) console.error('Claude: límite de la API', e.message);
      else if (e instanceof Anthropic.AuthenticationError) console.error('Claude: llave inválida');
      else if (e instanceof Anthropic.APIError) console.error(`Claude: error ${e.status}`, e.message);
      else console.error(e);
      return json(
        { error: esValidacion ? 'datos' : 'interno', mensaje: esValidacion ? 'Datos inválidos.' : 'Algo falló. Intenta de nuevo en un momento.' },
        esValidacion ? 400 : 500,
        cabeceras,
      );
    }
  },
} satisfies ExportedHandler<Env>;
