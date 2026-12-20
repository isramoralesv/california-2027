#!/usr/bin/env node
// Sube la versión de la página del viaje (MAYOR.MEDIO.BAJO) y anota el cambio en CHANGELOG.md.
// Acuerdo de Isra (igual que en Nido y Balloons, 2026-12-20): cada commit sube la versión según el tipo de cambio.
//   mayor → 2.0.0  cambio grande (algo que cambia cómo se usa la página o sus datos)
//   medio → 1.4.0  función nueva o mejora visible
//   bajo  → 1.3.1  arreglo, ajuste chico, textos, documentación
// Uso: node scripts/version.mjs medio "Sugerencias por cercanía"
//      node scripts/version.mjs            (solo muestra la versión actual)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(raiz, 'package.json');
const lock = join(raiz, 'package-lock.json');
const bitacora = join(raiz, 'CHANGELOG.md');

const actual = JSON.parse(readFileSync(pkg, 'utf8')).version;
const [tipo, ...palabras] = process.argv.slice(2);
if (!tipo) {
  console.log(actual);
  process.exit(0);
}
const nota = palabras.join(' ').trim();
const partes = actual.split('.').map(Number);
if (partes.length !== 3 || partes.some((n) => !Number.isInteger(n) || n < 0)) {
  console.error(`La versión actual no es MAYOR.MEDIO.BAJO: ${actual}`);
  process.exit(1);
}
let [mayor, medio, bajo] = partes;
if (tipo === 'mayor') [mayor, medio, bajo] = [mayor + 1, 0, 0];
else if (tipo === 'medio') [medio, bajo] = [medio + 1, 0];
else if (tipo === 'bajo') bajo += 1;
else {
  console.error('Usa: node scripts/version.mjs mayor|medio|bajo "qué cambió"');
  process.exit(1);
}
if (!nota) {
  console.error('Escribe qué cambió, entre comillas.');
  process.exit(1);
}
const nueva = `${mayor}.${medio}.${bajo}`;

// Solo se cambia el texto de la versión (sin reformatear los archivos).
const cambiar = (ruta, cuantas) => {
  if (!existsSync(ruta)) return;
  let n = 0;
  const texto = readFileSync(ruta, 'utf8').replace(/"version": "[^"]+"/g, (m) => (n++ < cuantas ? `"version": "${nueva}"` : m));
  writeFileSync(ruta, texto);
};
cambiar(pkg, 1);
cambiar(lock, 2); // la raíz del lock y packages[""]

const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
const etiqueta = { mayor: 'Cambio grande', medio: 'Nuevo', bajo: 'Arreglo' }[tipo];
const cabeza = '# Novedades de la página del viaje\n\nVersión MAYOR.MEDIO.BAJO: mayor = cambio grande · medio = función nueva · bajo = arreglo o ajuste.\n';
const anterior = existsSync(bitacora) ? readFileSync(bitacora, 'utf8').replace(cabeza, '') : '';
writeFileSync(bitacora, `${cabeza}\n## ${nueva} · ${dia}\n- ${etiqueta}: ${nota}\n${anterior.startsWith('\n') ? anterior : '\n' + anterior}`.replace(/\n{3,}/g, '\n\n'));
console.log(`${actual} → ${nueva}`);
