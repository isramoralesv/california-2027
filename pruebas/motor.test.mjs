// Pruebas del motor del plan inteligente. Correr: node --test pruebas/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proyectar, aplicar, minutosViaje, minutos } from '../motor.js';

// Lugares de prueba (coordenadas reales aproximadas del sur de California).
const MISION = { lat: 33.5017, lng: -117.6631 };
const LAGUNA = { lat: 33.5422, lng: -117.7854, cierra: '15:00' };
const CBX = { lat: 32.5521, lng: -116.9706 };
const LEJOS_DE_CBX = { lat: 32.7157, lng: -117.1611 }; // centro de San Diego

const sitios = { mision: MISION, laguna: LAGUNA, cbx: CBX };
const coords = (b) => sitios[b.sitio] ?? null;
const lugares = [
  { nombre: 'Parque cerca de la Misión', tipo: 'parque', lat: 33.5030, lng: -117.6620 },
  { nombre: 'Tacos cerca de la Misión', tipo: 'comida', lat: 33.5000, lng: -117.6650 },
  { nombre: 'Súper lejano', tipo: 'super', lat: 32.6, lng: -117.0 },
];

const dia = () => ({
  fecha: '2027-01-03',
  bloques: [
    { hora: '10:15', titulo: 'Misión', sitio: 'mision', dura: 120, estado: 'plan' },
    { hora: '12:30', titulo: 'Comida', dura: 60, estado: 'plan' },
    { hora: '14:00', titulo: 'Laguna Beach', sitio: 'laguna', dura: 120, estado: 'plan' },
    { hora: '', titulo: 'Alternativa sin hora', estado: 'opcional' },
    { hora: '19:32', titulo: 'Vuelo', sitio: 'cbx', dura: 0, fijo: true, estado: 'confirmado' },
  ],
});

test('a tiempo: no propone cambios', () => {
  const p = proyectar(dia(), minutos('09:00'), MISION, coords, lugares);
  assert.equal(p.hayCambios, false);
  assert.equal(p.filas[0].inicio, minutos('10:15'));
});

test('el viaje en auto se estima razonable (Misión → Laguna ~20–40 min)', () => {
  const v = minutosViaje(MISION, LAGUNA);
  assert.equal(v.modo, 'auto');
  assert.ok(v.min >= 15 && v.min <= 40, `${v.min} min`);
});

test('atrasados: recorre lo movible y Laguna todavía alcanza', () => {
  // 1:50 p. m. todavía en la Misión: a Laguna (2:00) llegan tarde, pero antes de que cierre.
  const p = proyectar(dia(), minutos('13:50'), MISION, coords, lugares);
  const f = p.filas[2];
  assert.ok(!f.noAlcanza);
  assert.ok(f.inicio > minutos('14:00'), 'Laguna se recorre');
  assert.equal(f.inicio % 5, 0, 'redondeado a 5 min');
});

test('ya no alcanza: marca Laguna y propone algo cercano', () => {
  const p = proyectar(dia(), minutos('14:30'), MISION, coords, lugares);
  const f = p.filas[2];
  assert.equal(f.noAlcanza, true);
  assert.ok(f.opciones.length >= 1);
  assert.ok(f.opciones.every((o) => o.tipo !== 'super'), 'solo cosas para pasar el rato');
  assert.equal(f.opciones[0].nombre.includes('Misión'), true, 'lo más cercano primero');
  assert.ok(p.avisos.some((a) => a.tipo === 'no-alcanza'));
  assert.equal(p.hayCambios, true);
});

test('el vuelo nunca se mueve, pero avisa si van tarde', () => {
  const p = proyectar(dia(), minutos('19:10'), LEJOS_DE_CBX, coords, lugares);
  assert.equal(p.filas[4].inicio, minutos('19:32'));
  assert.ok(p.avisos.some((a) => a.tipo === 'urgente'));
});

test('si no han llegado al lugar actual, también se recorre', () => {
  // 10:30, todavía en San Diego: la Misión (10:15) no ha empezado.
  const p = proyectar(dia(), minutos('10:30'), LEJOS_DE_CBX, coords, lugares);
  assert.ok(p.filas[0], 'la Misión entra en la proyección');
  assert.ok(p.filas[0].inicio > minutos('11:00'));
});

test('aplicar: horas nuevas y lo que no alcanzó va al final como opcional', () => {
  const d = dia();
  const p = proyectar(d, minutos('14:30'), MISION, coords, lugares);
  const nuevo = aplicar(d, p);
  assert.equal(nuevo.bloques.length, d.bloques.length);
  const ultimo = nuevo.bloques.at(-1);
  assert.equal(ultimo.titulo, 'Laguna Beach');
  assert.equal(ultimo.hora, '');
  assert.equal(ultimo.estado, 'opcional');
  assert.equal(nuevo.bloques.find((b) => b.titulo === 'Vuelo').hora, '19:32');
  assert.equal(d.bloques[2].hora, '14:00', 'no modifica el día original');
});

test('sin ubicación: supone que van donde dice el plan', () => {
  const p = proyectar(dia(), minutos('14:30'), null, coords, lugares);
  assert.equal(p.actual, 2, 'Laguna ya empezó');
  assert.equal(p.filas[2], undefined);
  assert.equal(p.filas[4].inicio, minutos('19:32'));
  assert.equal(p.hayCambios, false);
});

test('las alternativas (varias opciones para el mismo hueco) no empujan al resto', () => {
  const d = {
    fecha: '2026-12-31',
    bloques: [
      { hora: '18:00', titulo: 'Opción A', dura: 180, estado: 'sugerencia', alternativa: true },
      { hora: '18:30', titulo: 'Opción B', dura: 180, estado: 'sugerencia', alternativa: true },
      { hora: '19:00', titulo: 'Opción C', dura: 150, estado: 'sugerencia', alternativa: true },
      { hora: '21:00', titulo: 'Después', dura: 60, estado: 'sugerencia' },
    ],
  };
  const p = proyectar(d, minutos('17:00'), null, () => null, []);
  assert.equal(p.filas[3].inicio, minutos('21:00'));
  assert.equal(p.hayCambios, false);
  assert.equal(aplicar(d, p).bloques[1].hora, '18:30');
});

test('una alternativa a la misma hora sale del mismo punto que su bloque, no después de él', () => {
  const d = {
    fecha: '2027-01-03',
    bloques: [
      { hora: '15:00', titulo: 'Laguna', sitio: 'laguna', dura: 105, estado: 'sugerencia' },
      { hora: '15:00', titulo: 'O bien: parque cerca', sitio: 'mision', dura: 60, estado: 'sugerencia', alternativa: true },
      { hora: '16:45', titulo: 'Regreso', dura: 90, estado: 'sugerencia', traslado: true },
    ],
  };
  const p = proyectar(d, minutos('14:30'), MISION, coords, lugares);
  assert.equal(p.filas[1].inicio, minutos('15:00'), 'el parque está ahí mismo: a su hora');
  assert.ok(p.filas[0].inicio >= minutos('15:00'));
});

test('lo marcado como hecho no se recorre ni genera avisos', () => {
  const d = dia();
  const todas = () => true;
  // 10:07 p. m. con todo palomeado: nada que avisar.
  const pr = proyectar(d, minutos('22:07'), null, coords, lugares, todas);
  assert.deepEqual(pr.avisos, []);
  assert.equal(pr.hayCambios, false);
  assert.deepEqual(pr.filas, {});
  // 1:00 p. m., Misión y Comida hechas: Laguna sale a su hora, sin atraso heredado.
  const hechas = (b) => ['Misión', 'Comida'].includes(b.titulo);
  const pr2 = proyectar(d, minutos('13:00'), MISION, coords, lugares, hechas);
  assert.equal(pr2.filas[0], undefined);
  assert.equal(pr2.filas[1], undefined);
  assert.equal(pr2.filas[2].retraso, 0);
});

test('de noche, sin nada pendiente, no avisa que el día termina tarde', () => {
  const d = dia();
  const pr = proyectar(d, minutos('22:30'), null, coords, lugares);
  assert.equal(pr.avisos.some((a) => a.tipo === 'tarde'), false);
});
