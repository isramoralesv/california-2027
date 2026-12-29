// Sesión de cada persona. La contraseña la revisa el Worker (nunca la página): aquí solo se guarda
// la sesión firmada que devuelve. Quién puede qué lo decide siempre el Worker en cada petición.
const CLAVE = 'sesion';
// Lo que dejaron versiones anteriores (contraseña compartida y PIN): ya no se usa y no debe quedarse en el celular.
['acceso', 'acceso-worker', 'pin'].forEach((k) => localStorage.removeItem(k));

export const PERSONAS = [['isra', 'Isra'], ['carla', 'Carla'], ['ezequiel', 'Ezequiel'], ['fernando', 'Fernando'], ['lupita', 'Lupita']];

export function sesion() {
  try {
    const s = JSON.parse(localStorage.getItem(CLAVE) || 'null');
    return s && typeof s.token === 'string' && s.vence > Date.now() ? s : null;
  } catch { return null; }
}
export const puede = (permiso) => Boolean(sesion()?.permisos?.includes(permiso));
export const cabeceras = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${sesion()?.token ?? ''}` });

/** Entra con la contraseña de esa persona. Lanza un error con `.mensaje` si no se pudo. */
export async function entrar(worker, quien, clave) {
  let r;
  try {
    r = await fetch(`${worker}/entrar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quien, clave }), cache: 'no-store' });
  } catch {
    throw Object.assign(new Error('red'), { mensaje: 'Sin señal. Para entrar la primera vez se necesita internet.' });
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.token) {
    throw Object.assign(new Error('clave'), { mensaje: r.status === 429 ? 'Demasiados intentos. Espera 15 minutos.' : r.status === 401 ? 'Esa contraseña no es. Revísala con Isra.' : 'No se pudo entrar. Intenta de nuevo.' });
  }
  guardar({ token: d.token, vence: d.vence, quien: d.quien, permisos: d.permisos ?? [] });
}
const guardar = (s) => localStorage.setItem(CLAVE, JSON.stringify(s));
/** Los permisos pueden cambiar en el servidor: se refrescan sin volver a pedir la contraseña. */
export function actualizarPermisos(permisos) {
  const s = sesion();
  if (s) guardar({ ...s, permisos });
}
/** Cierra la sesión en este celular y quita lo privado que estuviera guardado en él. */
export function salir() {
  ['sesion', 'compras', 'compras-cola'].forEach((k) => localStorage.removeItem(k));
}
